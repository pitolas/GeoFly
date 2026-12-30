import * as turf from '@turf/turf';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import {
  queryBatchElevationsDem,
  resolveActiveDemSource,
} from '../services/elevationDem';
import type {
  BuildingDatumCompatibility,
  BuildingSceneAltimetryDiagnostics,
  BuildingVolumetryInfo,
  BuildingVolumetryMode,
  BuildingVolumetryStatus,
  BuildingVolumetrySummary,
  DemSourceConfig,
  GeoLayer,
  LayerMetadata,
  LayerStyle,
  Terrain3DSettings,
  TerrainMeshGridData,
} from '../types/geoarch';
import {wgs84ToSirgasUtm24S} from './crs';
import {parseNumericHeight} from './geoprocessing';
import {sampleElevationFromTerrainMeshGrid} from './terrainMeshBuilder';

export const BUILDING_SLOPE_SPAN_THRESHOLD_M = 1.2;

export type BatchTerrainSampler = (
  pointsLngLat: [number, number][],
) => Promise<(number | null)[]>;

function findCotaMdsKey(
  props: Record<string, unknown> | null | undefined,
): string | null {
  if (!props) return null;
  for (const key of Object.keys(props)) {
    const low = key.toLowerCase();
    if (low === 'cotamds' || low === 'cota_mds') {
      return key;
    }
  }
  return null;
}

export function hasCotaMdsAttribute(
  props: Record<string, unknown> | null | undefined,
): boolean {
  return findCotaMdsKey(props) !== null;
}

/**
 * Faz parsing rigoroso de `cotaMDS` (altitude absoluta em metros).
 * Retorna null quando ausente, nulo, vazio ou não numérico.
 * Nunca substitui ausência por valor arbitrário.
 */
export function parseStrictCotaMdsMeters(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= -50 && raw <= 5000 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || /^null|nan|undefined|sem\s*dado$/i.test(trimmed)) {
      return null;
    }
    const normalized = trimmed.replace(',', '.');
    if (!/^[-+]?\d+(?:\.\d+)?$/.test(normalized)) {
      return null;
    }
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) && parsed >= -50 && parsed <= 5000
      ? parsed
      : null;
  }
  return null;
}

export function extractCotaMdsValue(
  props: Record<string, unknown> | null | undefined,
): number | null {
  const key = findCotaMdsKey(props);
  if (!key || !props) return null;
  return parseStrictCotaMdsMeters(props[key]);
}

export function extractBuildingObjectId(
  feature: Pick<Feature<Geometry>, 'id' | 'properties'>,
): string | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    props.OBJECTID,
    props.objectid,
    props.FID,
    props.fid,
    feature.id,
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return null;
}

export function isCotaMdsCandidateLayer(layer: GeoLayer): boolean {
  if (layer.kind === 'wms' || layer.isStudyArea) return false;
  if (layer.id === 'mun-edificacoes') return true;
  if (
    layer.metadata.serviceId === 'DadosAbertos' &&
    layer.metadata.arcgisLayerId === 20
  ) {
    return true;
  }
  return layer.data.features.some((f) =>
    hasCotaMdsAttribute((f.properties ?? {}) as Record<string, unknown>),
  );
}

export function checkVerticalDatumCompatibility(
  demSource: DemSourceConfig | null | undefined,
): {
  compatibility: BuildingDatumCompatibility;
  isEstimate: boolean;
  note: string;
} {
  if (!demSource || !demSource.enabled || demSource.origin === 'none') {
    return {
      compatibility: 'unavailable',
      isEstimate: true,
      note: 'Nenhuma fonte altimétrica DEM/MDT ativa para obter a cota do terreno base.',
    };
  }
  if (demSource.origin === 'vitoria-mdt-oficial') {
    return {
      compatibility: 'compatible',
      isEstimate: false,
      note: `Referencial vertical institucional municipal (${demSource.verticalDatum}) alinhado à base PMV.`,
    };
  }
  return {
    compatibility: 'estimated-unconfirmed',
    isEstimate: true,
    note: `Estimativa altimétrica: compatibilidade de referencial vertical não confirmada entre cotaMDS (PMV) e o DEM ativo (${demSource.verticalDatum}; ${demSource.name}). Podem ocorrer desvios geoidais e suavização pela resolução do DEM (~${demSource.nominalResolutionMeters} m nominais).`,
  };
}

/**
 * Coleta pontos de amostragem do terreno sobre a implantação da edificação (sem mutar a geometria),
 * contemplando centroide/ponto interno, vértices do contorno externo e grade interna para polígonos extensos.
 */
export function collectBuildingTerrainSamplePoints(
  feature: Feature<Polygon | MultiPolygon>,
): [number, number][] {
  const geom = feature.geometry;
  if (!geom) return [];

  const points: [number, number][] = [];
  const seen = new Set<string>();
  const pushPoint = (lng: number, lat: number) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const key = `${lng.toFixed(6)},${lat.toFixed(6)}`;
    if (!seen.has(key)) {
      seen.add(key);
      points.push([lng, lat]);
    }
  };

  // 1. Centroide (se cair dentro do polígono, evitando furos) ou pointOnFeature garantido interno
  try {
    const centroid = turf.centroid(feature);
    const [cLng, cLat] = centroid.geometry.coordinates;
    if (turf.booleanPointInPolygon(centroid, feature)) {
      pushPoint(cLng, cLat);
    } else {
      const inner = turf.pointOnFeature(feature);
      pushPoint(inner.geometry.coordinates[0], inner.geometry.coordinates[1]);
    }
  } catch {
    try {
      const inner = turf.pointOnFeature(feature);
      pushPoint(inner.geometry.coordinates[0], inner.geometry.coordinates[1]);
    } catch {
      // segue para vértices
    }
  }

  // 2. Vértices amostrados dos anéis externos (até 12 pontos por polígono)
  const polyCoordsList =
    geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const polyRings of polyCoordsList) {
    const outer = polyRings[0];
    if (!outer || outer.length === 0) continue;
    const count = outer.length > 1 ? outer.length - 1 : outer.length;
    const maxRingSamples = 12;
    const step = Math.max(1, Math.ceil(count / maxRingSamples));
    for (let i = 0; i < count; i += step) {
      const pt = outer[i];
      if (pt && pt.length >= 2) {
        pushPoint(pt[0], pt[1]);
      }
    }
  }

  // 3. Para edificações extensas (> 20 m) ou inclinadas, adiciona grade interna 3x3 filtrada pelo polígono (respeita furos)
  try {
    const bbox = turf.bbox(feature);
    if (bbox.every(Number.isFinite)) {
      const sw = wgs84ToSirgasUtm24S(bbox[0], bbox[1]);
      const ne = wgs84ToSirgasUtm24S(bbox[2], bbox[3]);
      const spanM = Math.max(
        Math.abs(ne.easting - sw.easting),
        Math.abs(ne.northing - sw.northing),
      );
      if (spanM > 20) {
        for (const fy of [0.25, 0.5, 0.75]) {
          for (const fx of [0.25, 0.5, 0.75]) {
            const lng = bbox[0] + (bbox[2] - bbox[0]) * fx;
            const lat = bbox[1] + (bbox[3] - bbox[1]) * fy;
            if (turf.booleanPointInPolygon([lng, lat], feature)) {
              pushPoint(lng, lat);
            }
          }
        }
      }
    }
  } catch {
    // ignora falha pontual de bbox
  }

  return points;
}

function safeFootprintAreaM2(feature: Feature<Geometry>): number | null {
  try {
    if (
      feature.geometry?.type !== 'Polygon' &&
      feature.geometry?.type !== 'MultiPolygon'
    ) {
      return null;
    }
    const a = turf.area(feature);
    return Number.isFinite(a) ? a : null;
  } catch {
    return null;
  }
}

function resolveNonCotaMdsFallback(
  props: Record<string, unknown>,
  style?: Partial<LayerStyle>,
): {
  heightM: number | null;
  sourceType: 'registered-relative' | 'levels-estimated' | 'none';
  status: BuildingVolumetryStatus;
} {
  const heightField = style?.heightField || 'height';
  // Proteção explícita: nunca interpretar cotaMDS diretamente como altura relativa
  if (
    heightField.toLowerCase() !== 'cotamds' &&
    heightField.toLowerCase() !== 'cota_mds'
  ) {
    const direct = parseNumericHeight(props[heightField]);
    if (direct !== null) {
      return {
        heightM: direct,
        sourceType: 'registered-relative',
        status: 'relative-height-registered',
      };
    }
  }

  const extraHeightKeys = [
    'alt_med',
    'altura',
    'altura_m',
    'ELEVATION',
    'elevacao',
    'alt_edif',
  ];
  for (const key of extraHeightKeys) {
    const val = parseNumericHeight(props[key]);
    if (val !== null) {
      return {
        heightM: val,
        sourceType: 'registered-relative',
        status: 'relative-height-registered',
      };
    }
  }

  const floorH = style?.defaultFloorHeight || 3.0;
  const levelsField = style?.levelsField || 'building:levels';
  const primaryLevels = parseNumericHeight(props[levelsField]);
  if (primaryLevels !== null) {
    return {
      heightM: Number((primaryLevels * floorH).toFixed(2)),
      sourceType: 'levels-estimated',
      status: 'relative-height-levels',
    };
  }

  const extraLevelKeys = [
    'pavimentos',
    'num_pavimentos',
    'n_pavimentos',
    'pavimento',
  ];
  for (const key of extraLevelKeys) {
    const lv = parseNumericHeight(props[key]);
    if (lv !== null) {
      return {
        heightM: Number((lv * floorH).toFixed(2)),
        sourceType: 'levels-estimated',
        status: 'relative-height-levels',
      };
    }
  }

  return {
    heightM: null,
    sourceType: 'none',
    status: 'missing-height',
  };
}

function buildSourceLabel(
  layerMeta?: Partial<LayerMetadata>,
  demSource?: DemSourceConfig | null,
): string {
  const vectorLabel =
    layerMeta?.sourceName?.trim() ||
    (layerMeta?.serviceId === 'DadosAbertos' && layerMeta?.arcgisLayerId === 20
      ? 'Edificações PMV (DadosAbertos ID 20 · cotaMDS)'
      : 'Camada de edificações');
  if (demSource && demSource.enabled && demSource.origin !== 'none') {
    return `${vectorLabel} + ${demSource.name}`;
  }
  return vectorLabel;
}

/**
 * Calcula a volumetria 3D de uma edificação a partir de suas amostras altimétricas do terreno.
 * Regra principal: `altura_edificacao = cotaMDS - altitude_terreno_base`.
 * Nunca interpreta `cotaMDS` diretamente como altura relativa e nunca inventa valores.
 */
export function computeBuildingVolumetryFromSamples(params: {
  feature: Feature<Geometry>;
  groundElevations: (number | null)[];
  demSource?: DemSourceConfig | null;
  style?: Partial<LayerStyle>;
  layerMeta?: Partial<LayerMetadata>;
}): BuildingVolumetryInfo {
  const {feature, groundElevations, demSource = null, style, layerMeta} = params;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const objectId = extractBuildingObjectId(feature);
  const footprintAreaM2 = safeFootprintAreaM2(feature);
  const hasCotaKey = hasCotaMdsAttribute(props);
  const cotaMdsM = extractCotaMdsValue(props);
  const datumCheck = checkVerticalDatumCompatibility(demSource);

  const validElevs = groundElevations.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  const terrainSampleCount = validElevs.length;
  const terrainBaseMinM =
    terrainSampleCount > 0
      ? Number(Math.min(...validElevs).toFixed(2))
      : null;
  const terrainBaseMaxM =
    terrainSampleCount > 0
      ? Number(Math.max(...validElevs).toFixed(2))
      : null;
  const terrainBaseMeanM =
    terrainSampleCount > 0
      ? Number(
          (
            validElevs.reduce((acc, v) => acc + v, 0) / terrainSampleCount
          ).toFixed(2),
        )
      : null;
  const terrainSlopeSpanM =
    terrainBaseMinM !== null && terrainBaseMaxM !== null
      ? Number((terrainBaseMaxM - terrainBaseMinM).toFixed(2))
      : null;
  const isSlopedTerrain =
    terrainSlopeSpanM !== null &&
    terrainSlopeSpanM >= BUILDING_SLOPE_SPAN_THRESHOLD_M;

  const dataSourceLabel = buildSourceLabel(layerMeta, demSource);
  const demSourceName =
    demSource && demSource.enabled && demSource.origin !== 'none'
      ? demSource.name
      : null;
  const demVerticalDatum =
    demSource && demSource.enabled && demSource.origin !== 'none'
      ? demSource.verticalDatum
      : null;

  if (hasCotaKey) {
    if (cotaMdsM === null) {
      return {
        objectId,
        footprintAreaM2,
        cotaMdsM: null,
        terrainBaseMeanM,
        terrainBaseMinM,
        terrainBaseMaxM,
        terrainSlopeSpanM,
        terrainSampleCount,
        relativeHeightM: null,
        sourceType: 'none',
        dataSourceLabel,
        demSourceName,
        demVerticalDatum,
        datumCompatibility: datumCheck.compatibility,
        isEstimate: false,
        isSlopedTerrain,
        status: 'missing-cotamds',
        statusLabel: 'cotaMDS ausente/nula',
        methodologicalNote:
          'Atributo cotaMDS nulo ou ausente na fonte oficial; edificação mantida plana sem extrusão inventada.',
      };
    }

    if (terrainBaseMeanM === null) {
      return {
        objectId,
        footprintAreaM2,
        cotaMdsM: Number(cotaMdsM.toFixed(2)),
        terrainBaseMeanM: null,
        terrainBaseMinM: null,
        terrainBaseMaxM: null,
        terrainSlopeSpanM: null,
        terrainSampleCount: 0,
        relativeHeightM: null,
        sourceType: 'none',
        dataSourceLabel,
        demSourceName,
        demVerticalDatum,
        datumCompatibility: 'unavailable',
        isEstimate: false,
        isSlopedTerrain: false,
        status: 'terrain-unavailable',
        statusLabel: 'Terreno DEM indisponível',
        methodologicalNote:
          'cotaMDS disponível, porém não há altitude do terreno (DEM) válida nesta posição; cotaMDS nunca é usada diretamente como altura. Edificação mantida plana.',
      };
    }

    const rawHeight = cotaMdsM - terrainBaseMeanM;
    if (!Number.isFinite(rawHeight) || rawHeight <= 0) {
      return {
        objectId,
        footprintAreaM2,
        cotaMdsM: Number(cotaMdsM.toFixed(2)),
        terrainBaseMeanM,
        terrainBaseMinM,
        terrainBaseMaxM,
        terrainSlopeSpanM,
        terrainSampleCount,
        relativeHeightM: null,
        sourceType: 'none',
        dataSourceLabel,
        demSourceName,
        demVerticalDatum,
        datumCompatibility: datumCheck.compatibility,
        isEstimate: datumCheck.isEstimate,
        isSlopedTerrain,
        status: 'invalid-negative-or-zero',
        statusLabel: 'Inconsistência altimétrica (altura ≤ 0)',
        methodologicalNote: `Inconsistência altimétrica detectada: cotaMDS (${cotaMdsM.toFixed(2)} m) é menor ou igual à altitude base do terreno (${terrainBaseMeanM.toFixed(2)} m), resultando em ${rawHeight.toFixed(2)} m. Volume 3D inválido suprimido (mantida em planta plana).`,
      };
    }

    const relativeHeightM = Number(rawHeight.toFixed(2));
    const status: BuildingVolumetryStatus = datumCheck.isEstimate
      ? 'estimated-datum-unconfirmed'
      : 'valid-cotamds';

    const slopeNote = isSlopedTerrain
      ? ` Terreno inclinado (${terrainBaseMinM?.toFixed(2)}–${terrainBaseMaxM?.toFixed(2)} m, desnível ${terrainSlopeSpanM?.toFixed(2)} m em ${terrainSampleCount} amostras).`
      : '';

    return {
      objectId,
      footprintAreaM2,
      cotaMdsM: Number(cotaMdsM.toFixed(2)),
      terrainBaseMeanM,
      terrainBaseMinM,
      terrainBaseMaxM,
      terrainSlopeSpanM,
      terrainSampleCount,
      relativeHeightM,
      sourceType: 'cotamds-dem',
      dataSourceLabel,
      demSourceName,
      demVerticalDatum,
      datumCompatibility: datumCheck.compatibility,
      isEstimate: datumCheck.isEstimate,
      isSlopedTerrain,
      status,
      statusLabel: datumCheck.isEstimate
        ? 'Estimativa (referencial vertical não confirmado)'
        : 'Válida (cotaMDS - MDT)',
      methodologicalNote: `${datumCheck.note}${slopeNote}`,
    };
  }

  // Fallback exclusivo para camadas sem atributo `cotaMDS` (ex.: OSM `height`/`building:levels` ou `alt_med`)
  const fallback = resolveNonCotaMdsFallback(props, style);
  return {
    objectId,
    footprintAreaM2,
    cotaMdsM: null,
    terrainBaseMeanM,
    terrainBaseMinM,
    terrainBaseMaxM,
    terrainSlopeSpanM,
    terrainSampleCount,
    relativeHeightM: fallback.heightM,
    sourceType: fallback.sourceType,
    dataSourceLabel,
    demSourceName,
    demVerticalDatum,
    datumCompatibility: 'not-applicable',
    isEstimate: fallback.sourceType === 'levels-estimated',
    isSlopedTerrain,
    status: fallback.status,
    statusLabel:
      fallback.status === 'relative-height-registered'
        ? 'Altura relativa cadastrada'
        : fallback.status === 'relative-height-levels'
          ? 'Estimada por pavimentos'
          : 'Sem dado de altura',
    methodologicalNote:
      fallback.status === 'relative-height-registered'
        ? 'Camada sem atributo cotaMDS; altura relativa lida diretamente do cadastro.'
        : fallback.status === 'relative-height-levels'
          ? 'Camada sem cotaMDS/altura direta; altura estimada pelo número de pavimentos.'
          : 'Sem cotaMDS, altura ou número de pavimentos válidos; edificação mantida plana.',
  };
}

/**
 * Amostra a altitude do terreno para uma feição usando uma grade TerrainMeshGridData já carregada.
 */
export function sampleGroundElevationsFromTerrainMesh(
  feature: Feature<Geometry>,
  terrainMeshData: TerrainMeshGridData | null | undefined,
): (number | null)[] {
  if (
    !terrainMeshData ||
    terrainMeshData.status === 'unavailable' ||
    !terrainMeshData.originUtm ||
    !terrainMeshData.bboxMeters ||
    !feature.geometry ||
    (feature.geometry.type !== 'Polygon' &&
      feature.geometry.type !== 'MultiPolygon')
  ) {
    return [];
  }

  const origin = terrainMeshData.originUtm;
  const bbox = terrainMeshData.bboxMeters;
  const pts = collectBuildingTerrainSamplePoints(
    feature as Feature<Polygon | MultiPolygon>,
  );
  const elevs: (number | null)[] = [];

  for (const [lng, lat] of pts) {
    const utm = wgs84ToSirgasUtm24S(lng, lat);
    const x = utm.easting - origin.easting;
    const z = -(utm.northing - origin.northing);
    if (
      x < bbox.minX - 5 ||
      x > bbox.maxX + 5 ||
      z < bbox.minZ - 5 ||
      z > bbox.maxZ + 5
    ) {
      continue;
    }
    const elev = sampleElevationFromTerrainMeshGrid(terrainMeshData, x, z);
    if (elev !== null && Number.isFinite(elev)) {
      elevs.push(elev);
    }
  }
  return elevs;
}

/**
 * Lê os metadados de volumetria já resolvidos (_geoarch_*) ou avalia de forma síncrona
 * com a grade DEM disponível, sem nunca inventar alturas.
 */
export function inspectBuildingVolumetry(
  feature: Feature<Geometry>,
  options?: {
    layer?: GeoLayer;
    terrainMeshData?: TerrainMeshGridData | null;
    activeDemSource?: DemSourceConfig | null;
  },
): BuildingVolumetryInfo {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const cachedStatus = props._geoarch_volumetry_status as
    | BuildingVolumetryStatus
    | undefined;

  if (cachedStatus) {
    const objectId = extractBuildingObjectId(feature);
    const footprintAreaM2 = safeFootprintAreaM2(feature);
    const cotaMdsM =
      typeof props._geoarch_cota_mds === 'number' &&
      Number.isFinite(props._geoarch_cota_mds)
        ? props._geoarch_cota_mds
        : extractCotaMdsValue(props);
    const terrainBaseMeanM =
      typeof props._geoarch_terrain_elev_m === 'number' &&
      Number.isFinite(props._geoarch_terrain_elev_m)
        ? props._geoarch_terrain_elev_m
        : null;
    const terrainBaseMinM =
      typeof props._geoarch_terrain_min_m === 'number' &&
      Number.isFinite(props._geoarch_terrain_min_m)
        ? props._geoarch_terrain_min_m
        : terrainBaseMeanM;
    const terrainBaseMaxM =
      typeof props._geoarch_terrain_max_m === 'number' &&
      Number.isFinite(props._geoarch_terrain_max_m)
        ? props._geoarch_terrain_max_m
        : terrainBaseMeanM;
    const terrainSlopeSpanM =
      terrainBaseMinM !== null && terrainBaseMaxM !== null
        ? Number((terrainBaseMaxM - terrainBaseMinM).toFixed(2))
        : null;
    const terrainSampleCount =
      typeof props._geoarch_terrain_samples === 'number' &&
      Number.isFinite(props._geoarch_terrain_samples)
        ? props._geoarch_terrain_samples
        : 0;
    const hasHeight = Boolean(props._geoarch_has_height);
    const relativeHeightM =
      hasHeight &&
      typeof props._geoarch_height === 'number' &&
      Number.isFinite(props._geoarch_height) &&
      props._geoarch_height > 0
        ? props._geoarch_height
        : null;
    const demSource =
      options?.activeDemSource ?? options?.terrainMeshData?.source ?? null;
    const datumCheck = checkVerticalDatumCompatibility(demSource);

    const statusLabelMap: Record<BuildingVolumetryStatus, string> = {
      'valid-cotamds': 'Válida (cotaMDS - MDT)',
      'estimated-datum-unconfirmed':
        'Estimativa (referencial vertical não confirmado)',
      'missing-cotamds': 'cotaMDS ausente/nula',
      'terrain-unavailable': 'Terreno DEM indisponível',
      'invalid-negative-or-zero': 'Inconsistência altimétrica (altura ≤ 0)',
      'relative-height-registered': 'Altura relativa cadastrada',
      'relative-height-levels': 'Estimada por pavimentos',
      'missing-height': 'Sem dado de altura',
    };

    return {
      objectId,
      footprintAreaM2,
      cotaMdsM,
      terrainBaseMeanM,
      terrainBaseMinM,
      terrainBaseMaxM,
      terrainSlopeSpanM,
      terrainSampleCount,
      relativeHeightM,
      sourceType:
        cachedStatus === 'valid-cotamds' ||
        cachedStatus === 'estimated-datum-unconfirmed'
          ? 'cotamds-dem'
          : cachedStatus === 'relative-height-registered'
            ? 'registered-relative'
            : cachedStatus === 'relative-height-levels'
              ? 'levels-estimated'
              : 'none',
      dataSourceLabel:
        typeof props._geoarch_volumetry_source === 'string' &&
        props._geoarch_volumetry_source
          ? props._geoarch_volumetry_source
          : buildSourceLabel(options?.layer?.metadata, demSource),
      demSourceName:
        typeof props._geoarch_dem_source_name === 'string' &&
        props._geoarch_dem_source_name
          ? props._geoarch_dem_source_name
          : demSource?.name ?? null,
      demVerticalDatum:
        typeof props._geoarch_volumetry_datum === 'string' &&
        props._geoarch_volumetry_datum
          ? props._geoarch_volumetry_datum
          : demSource?.verticalDatum ?? null,
      datumCompatibility: hasCotaMdsAttribute(props)
        ? terrainBaseMeanM === null
          ? 'unavailable'
          : datumCheck.compatibility
        : 'not-applicable',
      isEstimate: Boolean(props._geoarch_volumetry_is_estimate),
      isSlopedTerrain:
        terrainSlopeSpanM !== null &&
        terrainSlopeSpanM >= BUILDING_SLOPE_SPAN_THRESHOLD_M,
      status: cachedStatus,
      statusLabel: statusLabelMap[cachedStatus],
      methodologicalNote:
        typeof props._geoarch_volumetry_note === 'string' &&
        props._geoarch_volumetry_note
          ? props._geoarch_volumetry_note
          : datumCheck.note,
    };
  }

  const demSource =
    options?.activeDemSource ?? options?.terrainMeshData?.source ?? null;
  const groundElevs = sampleGroundElevationsFromTerrainMesh(
    feature,
    options?.terrainMeshData,
  );
  return computeBuildingVolumetryFromSamples({
    feature,
    groundElevations: groundElevs,
    demSource,
    style: options?.layer?.style,
    layerMeta: options?.layer?.metadata,
  });
}

export function stampVolumetryProps(
  feature: Feature<Geometry>,
  info: BuildingVolumetryInfo,
  demSourceId: string | null,
): Feature<Geometry> {
  const prevProps = (feature.properties ?? {}) as Record<string, unknown>;
  const hasHeight = info.relativeHeightM !== null && info.relativeHeightM > 0;
  return {
    ...feature,
    properties: {
      ...prevProps,
      _geoarch_cota_mds: info.cotaMdsM,
      _geoarch_terrain_elev_m: info.terrainBaseMeanM,
      _geoarch_terrain_min_m: info.terrainBaseMinM,
      _geoarch_terrain_max_m: info.terrainBaseMaxM,
      _geoarch_terrain_samples: info.terrainSampleCount,
      _geoarch_height: hasHeight ? info.relativeHeightM : 0,
      _geoarch_has_height: hasHeight,
      _geoarch_volumetry_status: info.status,
      _geoarch_volumetry_source: info.dataSourceLabel,
      _geoarch_volumetry_datum: info.demVerticalDatum ?? '',
      _geoarch_volumetry_note: info.methodologicalNote,
      _geoarch_volumetry_is_estimate: info.isEstimate,
      _geoarch_dem_source_id: demSourceId ?? 'none',
      _geoarch_dem_source_name: info.demSourceName ?? '',
    },
  };
}

export function summarizeBuildingVolumetry(
  features: Feature<Geometry>[],
  options?: {
    demSource?: DemSourceConfig | null;
    layer?: GeoLayer;
    terrainMeshData?: TerrainMeshGridData | null;
  },
): BuildingVolumetrySummary {
  const demSource =
    options?.demSource ?? options?.terrainMeshData?.source ?? null;
  const datumCheck = checkVerticalDatumCompatibility(demSource);

  let validConfirmedCount = 0;
  let estimatedDatumCount = 0;
  let missingCotaMdsCount = 0;
  let terrainUnavailableCount = 0;
  let invalidNegativeOrZeroCount = 0;
  let relativeFallbackCount = 0;
  let missingHeightCount = 0;
  let slopedBuildingsCount = 0;
  let hasCotaMdsLayer = false;

  for (const feat of features) {
    if (
      !feat.geometry ||
      (feat.geometry.type !== 'Polygon' &&
        feat.geometry.type !== 'MultiPolygon')
    ) {
      continue;
    }
    const props = (feat.properties ?? {}) as Record<string, unknown>;
    if (hasCotaMdsAttribute(props)) hasCotaMdsLayer = true;
    const info = inspectBuildingVolumetry(feat, {
      layer: options?.layer,
      terrainMeshData: options?.terrainMeshData,
      activeDemSource: demSource,
    });
    if (info.isSlopedTerrain) slopedBuildingsCount += 1;
    switch (info.status) {
      case 'valid-cotamds':
        validConfirmedCount += 1;
        break;
      case 'estimated-datum-unconfirmed':
        estimatedDatumCount += 1;
        break;
      case 'missing-cotamds':
        missingCotaMdsCount += 1;
        break;
      case 'terrain-unavailable':
        terrainUnavailableCount += 1;
        break;
      case 'invalid-negative-or-zero':
        invalidNegativeOrZeroCount += 1;
        break;
      case 'relative-height-registered':
      case 'relative-height-levels':
        relativeFallbackCount += 1;
        break;
      case 'missing-height':
        missingHeightCount += 1;
        break;
    }
  }

  const totalBuildings =
    validConfirmedCount +
    estimatedDatumCount +
    missingCotaMdsCount +
    terrainUnavailableCount +
    invalidNegativeOrZeroCount +
    relativeFallbackCount +
    missingHeightCount;

  const datumWarning =
    hasCotaMdsLayer && datumCheck.compatibility !== 'compatible'
      ? datumCheck.note
      : null;

  return {
    totalBuildings,
    hasCotaMdsLayer,
    validConfirmedCount,
    estimatedDatumCount,
    missingCotaMdsCount,
    terrainUnavailableCount,
    invalidNegativeOrZeroCount,
    relativeFallbackCount,
    missingHeightCount,
    slopedBuildingsCount,
    demSourceId: demSource?.id ?? null,
    demSourceName: demSource?.name ?? null,
    demVerticalDatum: demSource?.verticalDatum ?? null,
    datumCompatibility: hasCotaMdsLayer ? datumCheck.compatibility : 'not-applicable',
    datumWarning,
  };
}

/**
 * Resolve altimetricamente todas as edificações de uma camada usando cotaMDS e amostragem DEM em lote.
 * Preserva integralmente OBJECTID, cotaMDS, demais atributos oficiais e a geometria original.
 */
export async function resolveLayerBuildingVolumetry(
  layer: GeoLayer,
  options?: {
    terrainSettings?: Partial<Terrain3DSettings>;
    terrainMeshData?: TerrainMeshGridData | null;
    activeDemSource?: DemSourceConfig | null;
    sampler?: BatchTerrainSampler;
    signal?: AbortSignal;
  },
): Promise<{layer: GeoLayer; summary: BuildingVolumetrySummary}> {
  const demSource =
    options?.activeDemSource !== undefined
      ? options.activeDemSource
      : resolveActiveDemSource(options?.terrainSettings);
  const demSourceId =
    demSource && demSource.enabled && demSource.origin !== 'none'
      ? demSource.id
      : 'none';

  const features = layer.data.features;
  const pointCoordList: [number, number][] = [];
  const featureSampleSlices: Array<{start: number; count: number}> = [];

  for (const feat of features) {
    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const hasCota = hasCotaMdsAttribute(props);
    const cotaVal = hasCota ? extractCotaMdsValue(props) : null;

    if (
      hasCota &&
      cotaVal !== null &&
      feat.geometry &&
      (feat.geometry.type === 'Polygon' ||
        feat.geometry.type === 'MultiPolygon')
    ) {
      const pts = collectBuildingTerrainSamplePoints(
        feat as Feature<Polygon | MultiPolygon>,
      );
      const start = pointCoordList.length;
      for (const pt of pts) pointCoordList.push(pt);
      featureSampleSlices.push({start, count: pts.length});
    } else {
      featureSampleSlices.push({start: 0, count: 0});
    }
  }

  let sampledElevations: (number | null)[] = new Array(
    pointCoordList.length,
  ).fill(null);

  if (pointCoordList.length > 0 && demSourceId !== 'none') {
    if (options?.sampler) {
      sampledElevations = await options.sampler(pointCoordList);
    } else {
      const batch = await queryBatchElevationsDem(pointCoordList, {
        terrainSettings: options?.terrainSettings,
        explicitSource: demSource,
        preserveSubmeterForInterpolation: true,
        signal: options?.signal,
      });
      sampledElevations = batch.elevations;
    }
  }

  const nextFeatures = features.map((feat, idx) => {
    if (
      !feat.geometry ||
      (feat.geometry.type !== 'Polygon' &&
        feat.geometry.type !== 'MultiPolygon')
    ) {
      return feat;
    }
    const slice = featureSampleSlices[idx];
    let groundElevs: (number | null)[] =
      slice.count > 0
        ? sampledElevations.slice(slice.start, slice.start + slice.count)
        : [];

    // Fallback local se batch DEM externo estiver indisponível mas terrainMeshData cobrir o ponto
    if (
      slice.count > 0 &&
      groundElevs.every((v) => v === null || !Number.isFinite(v)) &&
      options?.terrainMeshData
    ) {
      groundElevs = sampleGroundElevationsFromTerrainMesh(
        feat,
        options.terrainMeshData,
      );
    }

    const info = computeBuildingVolumetryFromSamples({
      feature: feat,
      groundElevations: groundElevs,
      demSource,
      style: layer.style,
      layerMeta: layer.metadata,
    });
    return stampVolumetryProps(feat, info, demSourceId);
  });

  const updatedLayer: GeoLayer = {
    ...layer,
    data: {
      ...layer.data,
      features: nextFeatures,
    },
  };

  const summary = summarizeBuildingVolumetry(nextFeatures, {
    demSource,
    layer: updatedLayer,
    terrainMeshData: options?.terrainMeshData,
  });

  return {layer: updatedLayer, summary};
}

/**
 * Calcula o posicionamento altimétrico unificado de uma edificação no referencial vertical da cena 3D.
 * Fonte única de verdade compartilhada entre geometria Three.js e painel de diagnóstico.
 *
 * Referencial único:
 * - `Y_topo = cotaMDS - cota_referencia_vertical` (Modo A: Topo por cotaMDS absoluta, preferencial)
 * - `Y_base = altitude_terreno_base - cota_referencia_vertical`
 * - Nunca soma novamente a altitude do terreno sobre `cotaMDS`.
 */
export function computeBuildingSceneAltimetry(
  info: BuildingVolumetryInfo,
  options?: {
    mode?: BuildingVolumetryMode;
    referenceElevationM?: number | null;
    terrainMeshData?: TerrainMeshGridData | null;
    terrainExaggeration?: number;
    alignLayersToTerrain?: boolean;
    isExploded?: boolean;
    discOffsetY?: number;
    terrainOffsetY?: number;
    explodedSeparationY?: number;
  },
): BuildingSceneAltimetryDiagnostics {
  const mode: BuildingVolumetryMode = options?.mode ?? 'absolute-cotamds';
  const modeLabel =
    mode === 'absolute-cotamds'
      ? 'Modo A — Topo por cotaMDS absoluta (preferencial)'
      : 'Modo B — Altura relativa estimada (cotaMDS − DEM)';

  const rawRef =
    options?.referenceElevationM !== undefined
      ? options.referenceElevationM
      : options?.terrainMeshData?.referenceElevationMeters ??
        options?.terrainMeshData?.minElevationMeters ??
        null;
  const referenceElevationM =
    typeof rawRef === 'number' && Number.isFinite(rawRef)
      ? Number(rawRef.toFixed(2))
      : null;

  const safeExag = Math.max(
    1,
    Math.min(
      5,
      typeof options?.terrainExaggeration === 'number' &&
        Number.isFinite(options.terrainExaggeration)
        ? options.terrainExaggeration
        : 1,
    ),
  );
  const alignLayersToTerrain = Boolean(options?.alignLayersToTerrain);
  const isExploded = Boolean(options?.isExploded);
  const discOffsetY =
    typeof options?.discOffsetY === 'number' && Number.isFinite(options.discOffsetY)
      ? options.discOffsetY
      : 0;
  const terrainOffsetY =
    typeof options?.terrainOffsetY === 'number' &&
    Number.isFinite(options.terrainOffsetY)
      ? options.terrainOffsetY
      : 0;
  const explodedSeparationY =
    typeof options?.explodedSeparationY === 'number' &&
    Number.isFinite(options.explodedSeparationY)
      ? options.explodedSeparationY
      : 0;

  const appliedDisplacementY = Number(
    (discOffsetY + terrainOffsetY + explodedSeparationY).toFixed(2),
  );
  const isTechnicalMode =
    alignLayersToTerrain &&
    !isExploded &&
    Math.abs(safeExag - 1) < 1e-4 &&
    Math.abs(appliedDisplacementY) < 1e-4;

  const dispParts: string[] = [];
  if (Math.abs(explodedSeparationY) >= 0.01) {
    dispParts.push(`separação explodida ${explodedSeparationY >= 0 ? '+' : ''}${explodedSeparationY.toFixed(2)} m`);
  }
  if (Math.abs(discOffsetY) >= 0.01) {
    dispParts.push(`disco ${discOffsetY >= 0 ? '+' : ''}${discOffsetY.toFixed(2)} m`);
  }
  if (Math.abs(terrainOffsetY) >= 0.01) {
    dispParts.push(`terreno ${terrainOffsetY >= 0 ? '+' : ''}${terrainOffsetY.toFixed(2)} m`);
  }
  if (Math.abs(safeExag - 1) >= 0.01) {
    dispParts.push(`exagero relevo ${safeExag.toFixed(1)}x`);
  }

  const displacementSummary = isTechnicalMode
    ? '0,00 m (Modo Análise Técnica · 1,0x sem separação)'
    : dispParts.length > 0
      ? `${appliedDisplacementY >= 0 ? '+' : ''}${appliedDisplacementY.toFixed(2)} m (${dispParts.join(' · ')})`
      : alignLayersToTerrain
        ? '0,00 m (alinhado ao terreno)'
        : '0,00 m (disco plano)';

  const hasValidHeight =
    info.relativeHeightM !== null &&
    Number.isFinite(info.relativeHeightM) &&
    info.relativeHeightM > 0 &&
    info.status !== 'invalid-negative-or-zero';

  const baseElevationUsedM =
    info.terrainBaseMeanM !== null && Number.isFinite(info.terrainBaseMeanM)
      ? Number(info.terrainBaseMeanM.toFixed(2))
      : null;

  if (!hasValidHeight) {
    const localBaseY =
      referenceElevationM !== null && baseElevationUsedM !== null
        ? Number(
            (
              (baseElevationUsedM - referenceElevationM) *
              (mode === 'relative-estimated' ? safeExag : 1)
            ).toFixed(2),
          )
        : null;
    return {
      mode,
      modeLabel,
      referenceElevationM,
      terrainExaggeration: safeExag,
      alignLayersToTerrain,
      isExploded,
      isTechnicalMode,
      baseElevationUsedM,
      topElevationUsedM: null,
      localBaseY,
      localTopY: null,
      resultingHeightM: null,
      appliedDisplacementY,
      displacementSummary,
    };
  }

  if (
    info.sourceType === 'cotamds-dem' &&
    info.cotaMdsM !== null &&
    baseElevationUsedM !== null
  ) {
    const resultingHeightM = Number(
      (info.cotaMdsM - baseElevationUsedM).toFixed(2),
    );
    const topElevationUsedM = Number(info.cotaMdsM.toFixed(2));
    if (referenceElevationM !== null) {
      if (mode === 'absolute-cotamds') {
        const localBaseY = Number(
          (baseElevationUsedM - referenceElevationM).toFixed(2),
        );
        const localTopY = Number(
          (topElevationUsedM - referenceElevationM).toFixed(2),
        );
        return {
          mode,
          modeLabel,
          referenceElevationM,
          terrainExaggeration: safeExag,
          alignLayersToTerrain,
          isExploded,
          isTechnicalMode,
          baseElevationUsedM,
          topElevationUsedM,
          localBaseY,
          localTopY,
          resultingHeightM,
          appliedDisplacementY,
          displacementSummary,
        };
      }

      // Modo B: altura relativa aplicada sobre o terreno da cena (com eventual exagero visual do relevo)
      const localBaseY = Number(
        ((baseElevationUsedM - referenceElevationM) * safeExag).toFixed(2),
      );
      const localTopY = Number((localBaseY + resultingHeightM).toFixed(2));
      return {
        mode,
        modeLabel,
        referenceElevationM,
        terrainExaggeration: safeExag,
        alignLayersToTerrain,
        isExploded,
        isTechnicalMode,
        baseElevationUsedM,
        topElevationUsedM,
        localBaseY,
        localTopY,
        resultingHeightM,
        appliedDisplacementY,
        displacementSummary,
      };
    }

    return {
      mode,
      modeLabel,
      referenceElevationM: null,
      terrainExaggeration: safeExag,
      alignLayersToTerrain,
      isExploded,
      isTechnicalMode,
      baseElevationUsedM,
      topElevationUsedM,
      localBaseY: null,
      localTopY: null,
      resultingHeightM,
      appliedDisplacementY,
      displacementSummary,
    };
  }

  // Fallback para camadas sem atributo cotaMDS (altura cadastrada ou por pavimentos)
  const resultingHeightM =
    info.relativeHeightM !== null ? Number(info.relativeHeightM.toFixed(2)) : null;
  const topElevationUsedM =
    baseElevationUsedM !== null && resultingHeightM !== null
      ? Number((baseElevationUsedM + resultingHeightM).toFixed(2))
      : null;
  const localBaseY =
    referenceElevationM !== null && baseElevationUsedM !== null
      ? Number(((baseElevationUsedM - referenceElevationM) * safeExag).toFixed(2))
      : null;
  const localTopY =
    localBaseY !== null && resultingHeightM !== null
      ? Number((localBaseY + resultingHeightM).toFixed(2))
      : null;

  return {
    mode,
    modeLabel,
    referenceElevationM,
    terrainExaggeration: safeExag,
    alignLayersToTerrain,
    isExploded,
    isTechnicalMode,
    baseElevationUsedM,
    topElevationUsedM,
    localBaseY,
    localTopY,
    resultingHeightM,
    appliedDisplacementY,
    displacementSummary,
  };
}

