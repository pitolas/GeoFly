import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import {point} from '@turf/helpers';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import type {
  GeoLayer,
  Terrain3DSettings,
  TopographicProfileBuildingPrep,
  TopographicProfileResult,
  TopographicProfileSample,
  TopographicProfileStats,
} from '../types/geoarch';
import {wgs84ToSirgasUtm24S} from '../utils/crs';
import {
  computeEffectiveResolutionMeters,
  resolveActiveDemSource,
  type DemQueryOptions,
} from '../services/elevationDem';
import {
  getActiveLocalMdtDataset,
  queryCentralElevationBatch,
} from '../services/elevationManager';
import {buildDemSourceConfigForLocalMdt} from './localMdtProtocol';

export interface ProfileCoordinateSample {
  distanceMeters: number;
  lng: number;
  lat: number;
  utmEasting: number;
  utmNorthing: number;
  segmentDistanceMeters: number;
}

export interface SampleAlongLineResult {
  samples: ProfileCoordinateSample[];
  totalDistanceMeters: number;
  effectiveIntervalMeters: number;
  oversamplingAdjusted: boolean;
}

/**
 * Gera coordenadas e distâncias geodésicas reais ao longo de uma polilinha em WGS84,
 * ajustando o espaçamento se estiver mais fino do que a resolução prática suportada pelo DEM.
 */
export function generateProfileSampleCoordinates(
  coordinates: [number, number][],
  requestedIntervalMeters = 10,
  minPracticalIntervalMeters = 9,
): SampleAlongLineResult {
  if (coordinates.length < 2) {
    return {
      samples: [],
      totalDistanceMeters: 0,
      effectiveIntervalMeters: Math.max(1, requestedIntervalMeters),
      oversamplingAdjusted: false,
    };
  }

  const safeRequested = Math.max(1, Number.isFinite(requestedIntervalMeters) ? requestedIntervalMeters : 10);
  const effectiveInterval = Math.max(safeRequested, minPracticalIntervalMeters);
  const oversamplingAdjusted = safeRequested < minPracticalIntervalMeters;

  const segLengths: number[] = [];
  let totalDistance = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const len = distance(point(coordinates[i - 1]), point(coordinates[i]), {
      units: 'meters',
    });
    segLengths.push(len);
    totalDistance += len;
  }

  if (totalDistance <= 0.1) {
    const [lng, lat] = coordinates[0];
    const utm = wgs84ToSirgasUtm24S(lng, lat);
    return {
      samples: [
        {
          distanceMeters: 0,
          lng,
          lat,
          utmEasting: Math.round(utm.easting * 100) / 100,
          utmNorthing: Math.round(utm.northing * 100) / 100,
          segmentDistanceMeters: 0,
        },
      ],
      totalDistanceMeters: 0,
      effectiveIntervalMeters: effectiveInterval,
      oversamplingAdjusted,
    };
  }

  // Limita a um máximo seguro de amostras mantendo representatividade em linhas muito extensas
  const MAX_SAMPLES = 450;
  const step = Math.max(effectiveInterval, totalDistance / (MAX_SAMPLES - 1));
  const stepAdjusted = oversamplingAdjusted || step > safeRequested + 0.01;

  const sampleDistances: number[] = [0];
  let cursor = step;
  while (cursor < totalDistance - 0.25) {
    sampleDistances.push(cursor);
    cursor += step;
  }
  sampleDistances.push(totalDistance);

  const samples: ProfileCoordinateSample[] = [];
  let segIndex = 0;
  let segStartDist = 0;

  for (let i = 0; i < sampleDistances.length; i += 1) {
    const targetDist = sampleDistances[i];
    while (
      segIndex < segLengths.length - 1 &&
      targetDist > segStartDist + segLengths[segIndex] + 1e-6
    ) {
      segStartDist += segLengths[segIndex];
      segIndex += 1;
    }

    const segLen = Math.max(1e-9, segLengths[segIndex]);
    const t = Math.max(0, Math.min(1, (targetDist - segStartDist) / segLen));
    const [x0, y0] = coordinates[segIndex];
    const [x1, y1] = coordinates[segIndex + 1];
    const lng = x0 + (x1 - x0) * t;
    const lat = y0 + (y1 - y0) * t;
    const utm = wgs84ToSirgasUtm24S(lng, lat);
    const prevDist = i === 0 ? 0 : sampleDistances[i - 1];

    samples.push({
      distanceMeters: Math.round(targetDist * 100) / 100,
      lng,
      lat,
      utmEasting: Math.round(utm.easting * 100) / 100,
      utmNorthing: Math.round(utm.northing * 100) / 100,
      segmentDistanceMeters:
        i === 0 ? 0 : Math.round((targetDist - prevDist) * 100) / 100,
    });
  }

  return {
    samples,
    totalDistanceMeters: Math.round(totalDistance * 100) / 100,
    effectiveIntervalMeters: Math.round(step * 10) / 10,
    oversamplingAdjusted: stepAdjusted,
  };
}

export function computeTopographicStats(
  samples: TopographicProfileSample[],
  totalDistanceMeters: number,
): {
  samplesWithSlopes: TopographicProfileSample[];
  stats: TopographicProfileStats;
} {
  let minElev: number | null = null;
  let maxElev: number | null = null;
  let validCount = 0;
  let missingCount = 0;
  let totalAscent = 0;
  let totalDescent = 0;
  let slopeWeightedSum = 0;
  let slopeWeightDist = 0;
  let maxSlope: number | null = null;
  let validTransitions = 0;

  const samplesWithSlopes: TopographicProfileSample[] = samples.map((s, idx) => {
    let segmentSlopePct: number | null = null;
    if (s.elevationMeters !== null) {
      validCount += 1;
      if (minElev === null || s.elevationMeters < minElev) minElev = s.elevationMeters;
      if (maxElev === null || s.elevationMeters > maxElev) maxElev = s.elevationMeters;
    } else {
      missingCount += 1;
    }

    if (idx > 0) {
      const prev = samples[idx - 1];
      if (
        prev.elevationMeters !== null &&
        s.elevationMeters !== null &&
        s.segmentDistanceMeters > 0.05
      ) {
        validTransitions += 1;
        const diff = s.elevationMeters - prev.elevationMeters;
        if (diff > 0) totalAscent += diff;
        else if (diff < 0) totalDescent += Math.abs(diff);

        const slope = (diff / s.segmentDistanceMeters) * 100;
        segmentSlopePct = Math.round(slope * 10) / 10;
        const absSlope = Math.abs(slope);
        slopeWeightedSum += absSlope * s.segmentDistanceMeters;
        slopeWeightDist += s.segmentDistanceMeters;
        if (maxSlope === null || absSlope > maxSlope) {
          maxSlope = Math.round(absSlope * 10) / 10;
        }
      }
    }

    return {
      ...s,
      segmentSlopePct,
    };
  });

  const stats: TopographicProfileStats = {
    totalDistanceMeters: Math.round(totalDistanceMeters * 100) / 100,
    validSampleCount: validCount,
    missingSampleCount: missingCount,
    minElevationMeters: minElev !== null ? Math.round(minElev * 10) / 10 : null,
    maxElevationMeters: maxElev !== null ? Math.round(maxElev * 10) / 10 : null,
    elevationRangeMeters:
      minElev !== null && maxElev !== null
        ? Math.round((maxElev - minElev) * 10) / 10
        : null,
    totalAscentMeters:
      validTransitions > 0 ? Math.round(totalAscent * 10) / 10 : null,
    totalDescentMeters:
      validTransitions > 0 ? Math.round(totalDescent * 10) / 10 : null,
    avgSlopePct:
      slopeWeightDist > 0
        ? Math.round((slopeWeightedSum / slopeWeightDist) * 10) / 10
        : null,
    maxSlopePct: maxSlope,
  };

  return {samplesWithSlopes, stats};
}

function buildBuildingIntersectionPreparation(
  samples: TopographicProfileSample[],
  layers: GeoLayer[],
): TopographicProfileBuildingPrep {
  const bldgLayers = layers.filter(
    (l) =>
      l.visible &&
      !l.isStudyArea &&
      l.kind !== 'wms' &&
      l.data.features.length > 0 &&
      (l.id === 'mun-edificacoes' ||
        /edific|building/i.test(`${l.name} ${l.metadata.serviceId ?? ''}`)),
  );

  if (bldgLayers.length === 0) {
    return {
      status: 'prepared-no-heights-assumed',
      buildingLayerConnected: false,
      note: 'Estrutura preparada para integração futura de corte de edificações quando uma camada com cotas/alturas reais estiver conectada.',
      segments: [],
    };
  }

  // Verifica interseções amostrais sem inventar alturas caso a feição não informe altura real
  const polyFeatures: Array<Feature<Polygon | MultiPolygon>> = [];
  for (const layer of bldgLayers) {
    for (const f of layer.data.features as Feature<Geometry>[]) {
      if (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') {
        polyFeatures.push(f as Feature<Polygon | MultiPolygon>);
      }
    }
  }

  const segments: TopographicProfileBuildingPrep['segments'] = [];
  let activeSeg: TopographicProfileBuildingPrep['segments'][number] | null = null;

  for (const s of samples) {
    const pt = point([s.lng, s.lat]);
    const hit = polyFeatures.find((pf) => {
      try {
        return booleanPointInPolygon(pt, pf);
      } catch {
        return false;
      }
    });

    if (hit) {
      const props = (hit.properties ?? {}) as Record<string, unknown>;
      const rawH =
        typeof props.height === 'number'
          ? props.height
          : typeof props.altura === 'number'
            ? props.altura
            : null;
      const roofElevationM =
        rawH !== null && s.elevationMeters !== null
          ? Math.round((s.elevationMeters + rawH) * 10) / 10
          : null;
      const fid = String(props.OBJECTID ?? props.id ?? hit.id ?? '');
      if (activeSeg && activeSeg.featureId === fid) {
        activeSeg.endDistanceM = s.distanceMeters;
      } else {
        if (activeSeg) segments.push(activeSeg);
        activeSeg = {
          startDistanceM: s.distanceMeters,
          endDistanceM: s.distanceMeters,
          featureId: fid || undefined,
          groundElevationM: s.elevationMeters,
          roofElevationM,
        };
      }
    } else if (activeSeg) {
      segments.push(activeSeg);
      activeSeg = null;
    }
  }
  if (activeSeg) segments.push(activeSeg);

  return {
    status: 'prepared-no-heights-assumed',
    buildingLayerConnected: true,
    note:
      segments.length > 0
        ? `Identificadas ${segments.length} interseção(ões) com pegadas de edificações; alturas sem atributo explícito não são inventadas.`
        : 'Camada de edificações conectada sem interseção direta ao longo desta linha de corte.',
    segments,
  };
}

export async function generateTopographicProfile(params: {
  coordinates: [number, number][];
  sampleIntervalMeters?: number;
  terrainSettings?: Partial<Terrain3DSettings>;
  layers?: GeoLayer[];
  demOptions?: DemQueryOptions;
  onProgress?: (pct: number) => void;
}): Promise<TopographicProfileResult> {
  const {
    coordinates,
    sampleIntervalMeters = 10,
    terrainSettings,
    layers = [],
    demOptions = {},
    onProgress,
  } = params;

  const activeLocalMdt =
    demOptions.explicitSource === undefined ? getActiveLocalMdtDataset() : null;
  const source =
    demOptions.explicitSource !== undefined
      ? demOptions.explicitSource
      : activeLocalMdt
        ? buildDemSourceConfigForLocalMdt(activeLocalMdt)
        : resolveActiveDemSource(terrainSettings);

  const avgLat =
    coordinates.length > 0
      ? coordinates.reduce((acc, c) => acc + c[1], 0) / coordinates.length
      : -20.3155;

  const minPracticalInterval = source
    ? source.origin === 'vitoria-mdt-oficial'
      ? Math.max(1, source.nominalResolutionMeters)
      : Math.max(8, Math.floor(computeEffectiveResolutionMeters(avgLat, source.maxZoom, source) / 3))
    : 10;

  const lineSamples = generateProfileSampleCoordinates(
    coordinates,
    sampleIntervalMeters,
    minPracticalInterval,
  );

  if (!source) {
    const emptySource = {
      id: 'none',
      name: 'Nenhuma fonte altimétrica ativa',
      origin: 'none' as const,
      modelKind: 'DEM' as const,
      encoding: 'terrarium' as const,
      tileUrlTemplate: '',
      tileSize: 256 as const,
      minZoom: 0,
      maxZoom: 14,
      nominalResolutionMeters: 30,
      verticalDatum: 'Indisponível',
      attribution: 'Sem fonte altimétrica',
      limitations: 'Ative o DEM aberto ou configure o MDT oficial de Vitória.',
      enabled: false,
    };
    const rawSamples: TopographicProfileSample[] = lineSamples.samples.map((s, idx) => ({
      index: idx,
      ...s,
      elevationMeters: null,
      segmentSlopePct: null,
      sourceId: 'none',
      sourceName: emptySource.name,
      modelKind: 'DEM',
      resolutionMeters: null,
    }));
    const {samplesWithSlopes, stats} = computeTopographicStats(
      rawSamples,
      lineSamples.totalDistanceMeters,
    );
    return {
      id: `prof-${Date.now()}`,
      createdAt: new Date().toISOString(),
      coordinates,
      sampleIntervalMeters,
      effectiveSampleIntervalMeters: lineSamples.effectiveIntervalMeters,
      oversamplingAdjusted: lineSamples.oversamplingAdjusted,
      samples: samplesWithSlopes,
      stats,
      source: emptySource,
      effectiveResolutionMeters: null,
      crsHorizontal: 'EPSG:4326 / EPSG:31984 (SIRGAS 2000 UTM 24S)',
      crsVertical: 'Indisponível',
      elevationStatus: 'unavailable',
      statusMessage: 'Altitude indisponível: nenhuma fonte DEM configurada.',
      buildingIntersectionPrep: buildBuildingIntersectionPreparation(samplesWithSlopes, layers),
    };
  }

  const batch = await queryCentralElevationBatch(
    lineSamples.samples.map((s) => [s.lng, s.lat]),
    {
      ...demOptions,
      terrainSettings,
      explicitSource: demOptions.explicitSource,
      activeMdtDataset: demOptions.explicitSource !== undefined ? null : activeLocalMdt,
      preserveSubmeterForInterpolation: true,
      onProgress: (p) => {
        const pct = p.totalTiles > 0 ? Math.round((p.loadedTiles / p.totalTiles) * 100) : 100;
        onProgress?.(pct);
      },
    },
  );

  const effectiveSource = batch.source ?? source;
  const rawSamples: TopographicProfileSample[] = lineSamples.samples.map((s, idx) => ({
    index: idx,
    ...s,
    elevationMeters: batch.elevations[idx],
    segmentSlopePct: null,
    sourceId: effectiveSource.id,
    sourceName: effectiveSource.name,
    modelKind: effectiveSource.modelKind,
    resolutionMeters: batch.effectiveResolutionMeters,
  }));

  const {samplesWithSlopes, stats} = computeTopographicStats(
    rawSamples,
    lineSamples.totalDistanceMeters,
  );

  const elevationStatus: TopographicProfileResult['elevationStatus'] =
    stats.validSampleCount === 0
      ? 'unavailable'
      : stats.missingSampleCount > 0
        ? 'partial'
        : 'ok';

  const statusMessage =
    elevationStatus === 'unavailable'
      ? batch.errorMessage ?? 'Altitude indisponível na fonte DEM para este traçado.'
      : elevationStatus === 'partial'
        ? `Perfil parcialmente amostrado (${stats.validSampleCount}/${samplesWithSlopes.length} pontos válidos).`
        : lineSamples.oversamplingAdjusted
          ? `Espaçamento ajustado para ${lineSamples.effectiveIntervalMeters} m conforme resolução do DEM (${source.name}).`
          : `Perfil topográfico gerado com ${stats.validSampleCount} amostras via ${source.name}.`;

  return {
    id: `prof-${Date.now()}`,
    createdAt: new Date().toISOString(),
    coordinates,
    sampleIntervalMeters,
    effectiveSampleIntervalMeters: lineSamples.effectiveIntervalMeters,
    oversamplingAdjusted: lineSamples.oversamplingAdjusted,
    samples: samplesWithSlopes,
    stats,
    source,
    effectiveResolutionMeters: batch.effectiveResolutionMeters,
    crsHorizontal: 'EPSG:4326 / EPSG:31984 (SIRGAS 2000 UTM 24S)',
    crsVertical: source.verticalDatum,
    elevationStatus,
    statusMessage,
    buildingIntersectionPrep: buildBuildingIntersectionPreparation(samplesWithSlopes, layers),
  };
}

export function findNearestProfileSample(
  samples: TopographicProfileSample[],
  targetDistanceMeters: number,
): TopographicProfileSample | null {
  if (samples.length === 0) return null;
  let best = samples[0];
  let bestDiff = Math.abs(best.distanceMeters - targetDistanceMeters);
  for (let i = 1; i < samples.length; i += 1) {
    const diff = Math.abs(samples[i].distanceMeters - targetDistanceMeters);
    if (diff < bestDiff) {
      best = samples[i];
      bestDiff = diff;
    }
  }
  return best;
}
