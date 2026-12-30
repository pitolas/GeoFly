import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, Polygon} from 'geojson';
import {
  computeEffectiveResolutionMeters,
  resolveActiveDemSource,
} from '../services/elevationDem';
import {
  getActiveLocalMdtDataset,
  queryCentralElevationBatch,
} from '../services/elevationManager';
import {buildDemSourceConfigForLocalMdt} from './localMdtProtocol';
import type {
  DemSourceConfig,
  GdalViewshedBackendConfig,
  IntervisibilityPairResult,
  IntervisibilityPoint,
  IntervisibilityResult,
  LineOfSightObstruction,
  LineOfSightParams,
  LineOfSightResult,
  LineOfSightSample,
  LineOfSightSegment,
  Terrain3DSettings,
  UrbanIsovistPreparedConfig,
  ViewshedParams,
  ViewshedResult,
} from '../types/geoarch';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';
import {
  computeViewshedFromElevationsGrid,
  isAzimuthInsideSector,
  normalizeAzimuthDeg,
  VIEWSHED_EARTH_RADIUS_M,
  VIEWSHED_MAX_GRID_SIDE,
  type ViewshedKernelInput,
} from './viewshedKernel';
import type {
  ViewshedWorkerRequest,
  ViewshedWorkerResponse,
} from '../workers/viewshedWorker';

export const LOS_CLEARANCE_TOLERANCE_M = 0.15;
export const LOS_DEFAULT_REFRACTION_COEFF = 0.13;
export const LOS_MAX_NODATA_GAP_FRACTION = 0.2;
export const LOS_MAX_SAMPLES = 400;

export function isValidWgs84LatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Valida entrada textual manual de coordenadas WGS84 decimais sem preencher valores padrão ocultos.
 */
export function parseWgs84CoordInputs(
  latText: string,
  lngText: string,
): {
  valid: boolean;
  coord: [number, number] | null;
  error: string | null;
} {
  const latTrim = latText.trim().replace(',', '.');
  const lngTrim = lngText.trim().replace(',', '.');
  if (!latTrim && !lngTrim) {
    return {valid: false, coord: null, error: null};
  }
  if (!latTrim || !lngTrim) {
    return {
      valid: false,
      coord: null,
      error: 'Informe tanto a Latitude quanto a Longitude em formato decimal WGS84.',
    };
  }
  const lat = Number(latTrim);
  const lng = Number(lngTrim);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      valid: false,
      coord: null,
      error: 'Coordenadas inválidas. Utilize formato decimal (ex.: -20.315570 e -40.312880).',
    };
  }
  if (lat < -90 || lat > 90) {
    return {
      valid: false,
      coord: null,
      error: 'Latitude fora da faixa permitida (-90° a +90°).',
    };
  }
  if (lng < -180 || lng > 180) {
    return {
      valid: false,
      coord: null,
      error: 'Longitude fora da faixa permitida (-180° a +180°).',
    };
  }
  return {valid: true, coord: [lng, lat], error: null};
}

/**
 * Calcula a redução de folga da linha de visada no ponto d (de 0..totalD) causada pela
 * curvatura terrestre combinada à refração atmosférica padrão (k ≈ 0.13).
 *
 * Fórmula exata em corda simétrica:
 *   drop(d) = d * (totalD - d) * (1 - k) / (2 * R)
 * Garante simetria A->B === B->A e vale 0 nos extremos (d=0 e d=totalD).
 */
export function computeChordCurvatureDropMeters(
  distFromObsMeters: number,
  totalDistanceMeters: number,
  enabled: boolean,
  refractionCoefficient = LOS_DEFAULT_REFRACTION_COEFF,
): number {
  if (!enabled || totalDistanceMeters <= 0) return 0;
  const d = Math.max(0, Math.min(totalDistanceMeters, distFromObsMeters));
  const effFactor = Math.max(0, 1 - refractionCoefficient);
  return (d * (totalDistanceMeters - d) * effFactor) / (2 * VIEWSHED_EARTH_RADIUS_M);
}

/**
 * Calcula o rebaixamento aparente do terreno no plano tangente ao observador:
 *   drop_tan(d) = d^2 * (1 - k) / (2 * R)
 */
export function computeTangentCurvatureDropMeters(
  distFromObsMeters: number,
  enabled: boolean,
  refractionCoefficient = LOS_DEFAULT_REFRACTION_COEFF,
): number {
  if (!enabled || distFromObsMeters <= 0) return 0;
  const effFactor = Math.max(0, 1 - refractionCoefficient);
  return (distFromObsMeters * distFromObsMeters * effFactor) / (2 * VIEWSHED_EARTH_RADIUS_M);
}

export interface RawLosTerrainSample {
  lng: number;
  lat: number;
  distanceMeters: number;
  terrainElevationMeters: number | null;
}

/**
 * Avaliador geométrico puro da Linha de Visada (LOS) a partir de amostras altimétricas do DEM.
 * Não depende de Three.js nem de Raycaster visual, garantindo precisão geodésica e reprodutibilidade.
 */
export function evaluateLineOfSightFromSamples(opts: {
  id?: string;
  observer: [number, number];
  target: [number, number];
  rawSamples: RawLosTerrainSample[];
  observerHeightM: number;
  targetHeightM: number;
  maxDistanceMeters: number;
  samplingIntervalMeters: number;
  effectiveSamplingIntervalMeters: number;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient?: number;
  clearanceToleranceMeters?: number;
  demSource: DemSourceConfig;
  effectiveResolutionMeters: number | null;
}): LineOfSightResult {
  const {
    id = `los-${Date.now()}`,
    observer,
    target,
    rawSamples,
    observerHeightM,
    targetHeightM,
    maxDistanceMeters,
    samplingIntervalMeters,
    effectiveSamplingIntervalMeters,
    earthCurvatureAndRefraction,
    refractionCoefficient = LOS_DEFAULT_REFRACTION_COEFF,
    clearanceToleranceMeters = LOS_CLEARANCE_TOLERANCE_M,
    demSource,
    effectiveResolutionMeters,
  } = opts;

  const totalDist =
    rawSamples.length > 0
      ? rawSamples[rawSamples.length - 1].distanceMeters
      : turf.distance(observer, target, {units: 'meters'});
  const exceededMaxDistance = totalDist > maxDistanceMeters + 1e-6;

  const firstSample = rawSamples[0];
  const lastSample = rawSamples[rawSamples.length - 1];
  const obsGround = firstSample?.terrainElevationMeters ?? null;
  const tgtGround = lastSample?.terrainElevationMeters ?? null;
  const obsEye = obsGround !== null ? Number((obsGround + observerHeightM).toFixed(2)) : null;
  const tgtPoint = tgtGround !== null ? Number((tgtGround + targetHeightM).toFixed(2)) : null;

  const limitations: string[] = [
    'Análise baseada no relevo do DEM/MDT ativo (arquitetura preparada para oclusão volumétrica com alturas relativas derivadas de cotaMDS - DEM e vegetação 3D em etapa futura).',
    `Tolerância numérica de interceptação configurada em ±${clearanceToleranceMeters.toFixed(2)} m.`,
  ];
  if (effectiveResolutionMeters && samplingIntervalMeters < effectiveResolutionMeters * 0.75) {
    limitations.push(
      `Espaçamento solicitado (${samplingIntervalMeters.toFixed(1)} m) inferior à resolução efetiva do DEM (~${effectiveResolutionMeters.toFixed(1)} m): interpolação adicional não acrescenta detalhe físico real.`,
    );
  }
  if (exceededMaxDistance) {
    limitations.push(
      `Distância horizontal (${totalDist.toFixed(1)} m) excedeu o alcance máximo configurado (${maxDistanceMeters.toFixed(0)} m).`,
    );
  }

  // Sem cota no observador ou no alvo -> impossível determinar visibilidade com honestidade
  if (obsGround === null || tgtGround === null || obsEye === null || tgtPoint === null || rawSamples.length < 2) {
    const samples: LineOfSightSample[] = rawSamples.map((rs, idx) => ({
      index: idx,
      lng: rs.lng,
      lat: rs.lat,
      distanceMeters: Number(rs.distanceMeters.toFixed(2)),
      terrainElevationMeters: rs.terrainElevationMeters,
      sightlineElevationMeters: 0,
      curvatureDropMeters: 0,
      clearanceMeters: null,
      obstructed: false,
      noData: rs.terrainElevationMeters === null,
    }));

    return {
      id,
      computedAt: new Date().toISOString(),
      observer,
      target,
      observerHeightM,
      targetHeightM,
      observerGroundElevationMeters: obsGround,
      observerEyeElevationMeters: obsEye,
      targetGroundElevationMeters: tgtGround,
      targetPointElevationMeters: tgtPoint,
      horizontalDistanceMeters: Number(totalDist.toFixed(2)),
      maxDistanceMeters,
      exceededMaxDistance,
      samplingIntervalMeters,
      effectiveSamplingIntervalMeters,
      earthCurvatureAndRefraction,
      refractionCoefficient,
      clearanceToleranceMeters,
      status: 'indeterminate',
      statusReason:
        obsGround === null && tgtGround === null
          ? 'Sem cobertura DEM válida no ponto observador e no ponto-alvo.'
          : obsGround === null
            ? 'Sem cobertura DEM válida na posição do observador.'
            : 'Sem cobertura DEM válida na posição do alvo.',
      firstObstruction: null,
      minClearanceMeters: null,
      visibleDistanceMeters: 0,
      obstructedDistanceMeters: 0,
      noDataDistanceMeters: Number(totalDist.toFixed(2)),
      validSampleCount: rawSamples.filter((s) => s.terrainElevationMeters !== null).length,
      noDataSampleCount: rawSamples.filter((s) => s.terrainElevationMeters === null).length,
      segments: [
        {
          visible: false,
          indeterminate: true,
          coordinates: rawSamples.map((s) => [s.lng, s.lat]),
          startDistanceMeters: 0,
          endDistanceMeters: Number(totalDist.toFixed(2)),
          lengthMeters: Number(totalDist.toFixed(2)),
        },
      ],
      samples,
      demSource,
      effectiveResolutionMeters,
      crsHorizontal: 'EPSG:4326 / SIRGAS 2000 UTM 24S',
      crsVertical: demSource.verticalDatum,
      limitations,
    };
  }

  let firstObstruction: LineOfSightObstruction | null = null;
  let firstObsSampleIdx = -1;
  let validCount = 0;
  let noDataCount = 0;

  const samples: LineOfSightSample[] = rawSamples.map((rs, idx) => {
    const t = totalDist > 0 ? rs.distanceMeters / totalDist : 0;
    const curvDrop = computeChordCurvatureDropMeters(
      rs.distanceMeters,
      totalDist,
      earthCurvatureAndRefraction,
      refractionCoefficient,
    );
    const sightElev = obsEye + t * (tgtPoint - obsEye) - curvDrop;
    const isInterior = idx > 0 && idx < rawSamples.length - 1;

    if (rs.terrainElevationMeters === null) {
      noDataCount += 1;
      return {
        index: idx,
        lng: rs.lng,
        lat: rs.lat,
        distanceMeters: Number(rs.distanceMeters.toFixed(2)),
        terrainElevationMeters: null,
        sightlineElevationMeters: Number(sightElev.toFixed(2)),
        curvatureDropMeters: Number(curvDrop.toFixed(4)),
        clearanceMeters: null,
        obstructed: false,
        noData: true,
      };
    }

    validCount += 1;
    const clearance = sightElev - rs.terrainElevationMeters;
    const isObstructed = isInterior && clearance < -clearanceToleranceMeters;

    if (isObstructed && firstObstruction === null) {
      firstObsSampleIdx = idx;
      firstObstruction = {
        lng: rs.lng,
        lat: rs.lat,
        distanceFromObserverMeters: Number(rs.distanceMeters.toFixed(2)),
        terrainElevationMeters: Number(rs.terrainElevationMeters.toFixed(2)),
        sightlineElevationMeters: Number(sightElev.toFixed(2)),
        verticalInterferenceMeters: Number((rs.terrainElevationMeters - sightElev).toFixed(2)),
      };
    }

    return {
      index: idx,
      lng: rs.lng,
      lat: rs.lat,
      distanceMeters: Number(rs.distanceMeters.toFixed(2)),
      terrainElevationMeters: Number(rs.terrainElevationMeters.toFixed(2)),
      sightlineElevationMeters: Number(sightElev.toFixed(2)),
      curvatureDropMeters: Number(curvDrop.toFixed(4)),
      clearanceMeters: Number(clearance.toFixed(2)),
      obstructed: isObstructed,
      noData: false,
    };
  });

  const interiorClearances = samples
    .slice(1, -1)
    .map((s) => s.clearanceMeters)
    .filter((v): v is number => v !== null);
  const minClearance: number | null =
    interiorClearances.length > 0 ? Math.min(...interiorClearances) : null;

  const interiorCount = Math.max(1, samples.length - 2);
  const interiorNoData = samples.slice(1, -1).filter((s) => s.noData).length;
  const noDataFraction = interiorNoData / interiorCount;
  const noDataDistanceMeters = Number(
    ((noDataCount / Math.max(1, samples.length)) * totalDist).toFixed(2),
  );

  // Determinação de status e segmentação
  if (firstObstruction !== null && firstObsSampleIdx >= 0) {
    const obsPt = firstObstruction as LineOfSightObstruction;
    const visCoords = samples
      .slice(0, firstObsSampleIdx + 1)
      .map((s): [number, number] => [s.lng, s.lat]);
    const obsCoords = samples
      .slice(firstObsSampleIdx)
      .map((s): [number, number] => [s.lng, s.lat]);

    const segments: LineOfSightSegment[] = [];
    if (visCoords.length >= 2) {
      segments.push({
        visible: true,
        coordinates: visCoords,
        startDistanceMeters: 0,
        endDistanceMeters: obsPt.distanceFromObserverMeters,
        lengthMeters: obsPt.distanceFromObserverMeters,
      });
    }
    if (obsCoords.length >= 2) {
      const rem = Math.max(0, totalDist - obsPt.distanceFromObserverMeters);
      segments.push({
        visible: false,
        coordinates: obsCoords,
        startDistanceMeters: obsPt.distanceFromObserverMeters,
        endDistanceMeters: Number(totalDist.toFixed(2)),
        lengthMeters: Number(rem.toFixed(2)),
      });
    }

    return {
      id,
      computedAt: new Date().toISOString(),
      observer,
      target,
      observerHeightM,
      targetHeightM,
      observerGroundElevationMeters: obsGround,
      observerEyeElevationMeters: obsEye,
      targetGroundElevationMeters: tgtGround,
      targetPointElevationMeters: tgtPoint,
      horizontalDistanceMeters: Number(totalDist.toFixed(2)),
      maxDistanceMeters,
      exceededMaxDistance,
      samplingIntervalMeters,
      effectiveSamplingIntervalMeters,
      earthCurvatureAndRefraction,
      refractionCoefficient,
      clearanceToleranceMeters,
      status: 'obstructed',
      statusReason: `Obstrução topográfica a ${obsPt.distanceFromObserverMeters.toFixed(1)} m do observador (+${obsPt.verticalInterferenceMeters.toFixed(2)} m acima da visada).`,
      firstObstruction: obsPt,
      minClearanceMeters: minClearance !== null ? Number(minClearance.toFixed(2)) : null,
      visibleDistanceMeters: obsPt.distanceFromObserverMeters,
      obstructedDistanceMeters: Number(Math.max(0, totalDist - obsPt.distanceFromObserverMeters).toFixed(2)),
      noDataDistanceMeters,
      validSampleCount: validCount,
      noDataSampleCount: noDataCount,
      segments,
      samples,
      demSource,
      effectiveResolutionMeters,
      crsHorizontal: 'EPSG:4326 / SIRGAS 2000 UTM 24S',
      crsVertical: demSource.verticalDatum,
      limitations,
    };
  }

  // Sem obstrução detectada, mas lacunas significativas de NoData impedem declarar visibilidade livre
  if (noDataCount > 0 && noDataFraction > LOS_MAX_NODATA_GAP_FRACTION) {
    return {
      id,
      computedAt: new Date().toISOString(),
      observer,
      target,
      observerHeightM,
      targetHeightM,
      observerGroundElevationMeters: obsGround,
      observerEyeElevationMeters: obsEye,
      targetGroundElevationMeters: tgtGround,
      targetPointElevationMeters: tgtPoint,
      horizontalDistanceMeters: Number(totalDist.toFixed(2)),
      maxDistanceMeters,
      exceededMaxDistance,
      samplingIntervalMeters,
      effectiveSamplingIntervalMeters,
      earthCurvatureAndRefraction,
      refractionCoefficient,
      clearanceToleranceMeters,
      status: 'indeterminate',
      statusReason: `Trecho intermediário possui ${interiorNoData} amostra(s) sem cobertura DEM (${Math.round(noDataFraction * 100)}%); impossível garantir visibilidade sem preencher dados.`,
      firstObstruction: null,
      minClearanceMeters: minClearance !== null ? Number(minClearance.toFixed(2)) : null,
      visibleDistanceMeters: 0,
      obstructedDistanceMeters: 0,
      noDataDistanceMeters,
      validSampleCount: validCount,
      noDataSampleCount: noDataCount,
      segments: [
        {
          visible: false,
          indeterminate: true,
          coordinates: samples.map((s) => [s.lng, s.lat]),
          startDistanceMeters: 0,
          endDistanceMeters: Number(totalDist.toFixed(2)),
          lengthMeters: Number(totalDist.toFixed(2)),
        },
      ],
      samples,
      demSource,
      effectiveResolutionMeters,
      crsHorizontal: 'EPSG:4326 / SIRGAS 2000 UTM 24S',
      crsVertical: demSource.verticalDatum,
      limitations,
    };
  }

  return {
    id,
    computedAt: new Date().toISOString(),
    observer,
    target,
    observerHeightM,
    targetHeightM,
    observerGroundElevationMeters: obsGround,
    observerEyeElevationMeters: obsEye,
    targetGroundElevationMeters: tgtGround,
    targetPointElevationMeters: tgtPoint,
    horizontalDistanceMeters: Number(totalDist.toFixed(2)),
    maxDistanceMeters,
    exceededMaxDistance,
    samplingIntervalMeters,
    effectiveSamplingIntervalMeters,
    earthCurvatureAndRefraction,
    refractionCoefficient,
    clearanceToleranceMeters,
    status: 'visible',
    statusReason:
      noDataCount > 0
        ? `Linha de visada livre nos trechos cobertos (atenção: ${noDataCount} ponto(s) intermediário(s) sem cobertura DEM).`
        : `Linha de visada livre em toda a extensão (${totalDist.toFixed(1)} m).`,
    firstObstruction: null,
    minClearanceMeters: minClearance !== null ? Number(minClearance.toFixed(2)) : null,
    visibleDistanceMeters: Number(totalDist.toFixed(2)),
    obstructedDistanceMeters: 0,
    noDataDistanceMeters,
    validSampleCount: validCount,
    noDataSampleCount: noDataCount,
    segments: [
      {
        visible: true,
        coordinates: samples.map((s) => [s.lng, s.lat]),
        startDistanceMeters: 0,
        endDistanceMeters: Number(totalDist.toFixed(2)),
        lengthMeters: Number(totalDist.toFixed(2)),
      },
    ],
    samples,
    demSource,
    effectiveResolutionMeters,
    crsHorizontal: 'EPSG:4326 / SIRGAS 2000 UTM 24S',
    crsVertical: demSource.verticalDatum,
    limitations,
  };
}

/**
 * Gera os pontos amostrais ao longo da reta métrica UTM 24S entre observador e alvo
 * e consulta o DEM real configurado no GeoVix.
 */
export async function computeLineOfSight(opts: {
  params: LineOfSightParams;
  terrainSettings: Terrain3DSettings;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<LineOfSightResult> {
  const {params, terrainSettings, onProgress, signal} = opts;
  if (!params.observer || !params.target) {
    throw new Error('Defina o ponto observador e o ponto-alvo antes de calcular a Linha de Visada.');
  }

  const activeLocalMdt = getActiveLocalMdtDataset();
  const demSource = activeLocalMdt
    ? buildDemSourceConfigForLocalMdt(activeLocalMdt)
    : resolveActiveDemSource(terrainSettings);
  if (!demSource) {
    throw new Error('Nenhuma fonte altimétrica DEM/MDT ativa configurada para Linha de Visada.');
  }
  const obsUtm = wgs84ToSirgasUtm24S(params.observer[0], params.observer[1]);
  const tgtUtm = wgs84ToSirgasUtm24S(params.target[0], params.target[1]);
  const totalDist = Math.hypot(tgtUtm.easting - obsUtm.easting, tgtUtm.northing - obsUtm.northing);

  if (totalDist < 0.5) {
    throw new Error('O observador e o ponto-alvo devem estar separados por pelo menos 0,5 m.');
  }

  const requestedStep = Math.max(1, params.samplingIntervalMeters || 15);
  const countSteps = Math.max(2, Math.min(LOS_MAX_SAMPLES - 1, Math.ceil(totalDist / requestedStep)));
  const effectiveStep = Number((totalDist / countSteps).toFixed(2));

  const coords: [number, number][] = [];
  const distances: number[] = [];
  for (let i = 0; i <= countSteps; i += 1) {
    const t = i / countSteps;
    const e = obsUtm.easting + (tgtUtm.easting - obsUtm.easting) * t;
    const n = obsUtm.northing + (tgtUtm.northing - obsUtm.northing) * t;
    const [lng, lat] = sirgasUtm24SToWgs84(e, n);
    coords.push([lng, lat]);
    distances.push(totalDist * t);
  }

  const batch = await queryCentralElevationBatch(coords, {
    terrainSettings,
    activeMdtDataset: activeLocalMdt,
    signal,
    preserveSubmeterForInterpolation: true,
    onProgress: (p) => {
      if (onProgress && p.totalTiles > 0) {
        onProgress(Math.round((p.loadedTiles / p.totalTiles) * 100));
      }
    },
  });

  const midLat = (params.observer[1] + params.target[1]) / 2;
  const effectiveResolutionMeters =
    batch.effectiveResolutionMeters ??
    computeEffectiveResolutionMeters(midLat, batch.zoomUsed || demSource.maxZoom, demSource);

  const rawSamples: RawLosTerrainSample[] = coords.map(([lng, lat], i) => ({
    lng,
    lat,
    distanceMeters: distances[i],
    terrainElevationMeters: batch.elevations[i] ?? null,
  }));

  return evaluateLineOfSightFromSamples({
    observer: params.observer,
    target: params.target,
    rawSamples,
    observerHeightM: params.observerHeightM,
    targetHeightM: params.targetHeightM,
    maxDistanceMeters: params.maxDistanceMeters,
    samplingIntervalMeters: requestedStep,
    effectiveSamplingIntervalMeters: effectiveStep,
    earthCurvatureAndRefraction: params.earthCurvatureAndRefraction,
    refractionCoefficient: params.refractionCoefficient,
    clearanceToleranceMeters: params.clearanceToleranceMeters,
    demSource: batch.source ?? demSource,
    effectiveResolutionMeters,
  });
}

// ============================================================
// FASE 7.2 — VIEWSHED (ÁREA VISÍVEL)
// ============================================================

export interface PreparedViewshedGridSpec {
  cols: number;
  rows: number;
  minEasting: number;
  maxEasting: number;
  minNorthing: number;
  maxNorthing: number;
  observerEasting: number;
  observerNorthing: number;
  effectiveResolutionMeters: number;
  resolutionAdjustedReason: string | null;
  utmZone: string;
  boundsWgs84: [number, number, number, number];
  cornerCoordsWgs84: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  domainRingWgs84: [number, number][];
}

export function prepareViewshedGridSpec(params: ViewshedParams): PreparedViewshedGridSpec {
  if (!params.observer) {
    throw new Error('Defina o ponto observador para o cálculo de Viewshed.');
  }
  const radius = Math.max(25, Math.min(20000, params.radiusMeters));
  const requestedRes = Math.max(2, params.analysisResolutionMeters || 15);
  let effRes = requestedRes;
  let adjustedReason: string | null = null;

  const minResForCap = (2 * radius) / (VIEWSHED_MAX_GRID_SIDE - 1);
  if (effRes < minResForCap) {
    effRes = Number(Math.ceil(minResForCap * 10) / 10);
    adjustedReason = `Resolução ajustada automaticamente de ${requestedRes.toFixed(1)} m para ${effRes.toFixed(1)} m para manter a grade dentro do limite interativo (${VIEWSHED_MAX_GRID_SIDE}×${VIEWSHED_MAX_GRID_SIDE} células).`;
  }

  const obsUtm = wgs84ToSirgasUtm24S(params.observer[0], params.observer[1]);
  const halfSpanCells = Math.max(2, Math.ceil(radius / effRes));
  const side = halfSpanCells * 2 + 1;
  const minEasting = obsUtm.easting - halfSpanCells * effRes;
  const maxEasting = obsUtm.easting + halfSpanCells * effRes;
  const minNorthing = obsUtm.northing - halfSpanCells * effRes;
  const maxNorthing = obsUtm.northing + halfSpanCells * effRes;

  const halfCell = effRes * 0.5;
  const tl = sirgasUtm24SToWgs84(minEasting - halfCell, maxNorthing + halfCell);
  const tr = sirgasUtm24SToWgs84(maxEasting + halfCell, maxNorthing + halfCell);
  const br = sirgasUtm24SToWgs84(maxEasting + halfCell, minNorthing - halfCell);
  const bl = sirgasUtm24SToWgs84(minEasting - halfCell, minNorthing - halfCell);

  const boundsWgs84: [number, number, number, number] = [
    Math.min(tl[0], bl[0]),
    Math.min(bl[1], br[1]),
    Math.max(tr[0], br[0]),
    Math.max(tl[1], tr[1]),
  ];

  // Contorno do domínio (círculo completo ou cunha setorial em UTM 24S)
  const domainRingWgs84: [number, number][] = [];
  const hasSector = params.azimuthStartDeg !== null && params.azimuthEndDeg !== null;
  if (!hasSector) {
    const segs = 72;
    for (let i = 0; i <= segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const e = obsUtm.easting + Math.sin(a) * radius;
      const n = obsUtm.northing + Math.cos(a) * radius;
      domainRingWgs84.push(sirgasUtm24SToWgs84(e, n));
    }
  } else {
    const sDeg = normalizeAzimuthDeg(params.azimuthStartDeg as number);
    let eDeg = normalizeAzimuthDeg(params.azimuthEndDeg as number);
    if (eDeg <= sDeg) eDeg += 360;
    const span = eDeg - sDeg;
    const arcSteps = Math.max(16, Math.ceil(span / 4));
    domainRingWgs84.push(params.observer);
    for (let i = 0; i <= arcSteps; i += 1) {
      const az = ((sDeg + (span * i) / arcSteps) * Math.PI) / 180;
      const e = obsUtm.easting + Math.sin(az) * radius;
      const n = obsUtm.northing + Math.cos(az) * radius;
      domainRingWgs84.push(sirgasUtm24SToWgs84(e, n));
    }
    domainRingWgs84.push(params.observer);
  }

  return {
    cols: side,
    rows: side,
    minEasting,
    maxEasting,
    minNorthing,
    maxNorthing,
    observerEasting: obsUtm.easting,
    observerNorthing: obsUtm.northing,
    effectiveResolutionMeters: effRes,
    resolutionAdjustedReason: adjustedReason,
    utmZone: obsUtm.zone,
    boundsWgs84,
    cornerCoordsWgs84: [tl, tr, br, bl],
    domainRingWgs84,
  };
}

/**
 * Mescla células visíveis (código 1) contíguas por linha (scanline merge) em polígonos válidos WGS84
 * para exportação GeoJSON limpa sem gerar dezenas de milhares de micro-polígonos individuais.
 */
export function buildViewshedVisiblePolygonsGeoJson(opts: {
  cells: Uint8Array;
  cols: number;
  rows: number;
  minEasting: number;
  minNorthing: number;
  cellSizeMeters: number;
}): FeatureCollection<Polygon> {
  const {cells, cols, rows, minEasting, minNorthing, cellSizeMeters} = opts;
  const maxNorthing = minNorthing + (rows - 1) * cellSizeMeters;
  const half = cellSizeMeters * 0.5;

  interface RunRect {
    c0: number;
    c1: number;
    r0: number;
    r1: number;
  }

  // Primeiro: gera corridas horizontais por linha; depois funde retângulos adjacentes verticalmente com mesmos [c0, c1]
  let activeRuns = new Map<string, RunRect>();
  const completedRuns: RunRect[] = [];

  for (let r = 0; r < rows; r += 1) {
    const rowRuns = new Map<string, RunRect>();
    let c = 0;
    while (c < cols) {
      if (cells[r * cols + c] !== 1) {
        c += 1;
        continue;
      }
      const startC = c;
      while (c + 1 < cols && cells[r * cols + (c + 1)] === 1) {
        c += 1;
      }
      const endC = c;
      const key = `${startC}:${endC}`;
      const prev = activeRuns.get(key);
      if (prev) {
        rowRuns.set(key, {...prev, r1: r});
        activeRuns.delete(key);
      } else {
        rowRuns.set(key, {c0: startC, c1: endC, r0: r, r1: r});
      }
      c += 1;
    }

    for (const leftover of activeRuns.values()) {
      completedRuns.push(leftover);
    }
    activeRuns = rowRuns;
  }
  for (const leftover of activeRuns.values()) {
    completedRuns.push(leftover);
  }

  const features: Feature<Polygon>[] = completedRuns.map((rect, idx) => {
    const wE = minEasting + rect.c0 * cellSizeMeters - half;
    const eE = minEasting + rect.c1 * cellSizeMeters + half;
    const nN = maxNorthing - rect.r0 * cellSizeMeters + half;
    const sN = maxNorthing - rect.r1 * cellSizeMeters - half;

    const sw = sirgasUtm24SToWgs84(wE, sN);
    const se = sirgasUtm24SToWgs84(eE, sN);
    const ne = sirgasUtm24SToWgs84(eE, nN);
    const nw = sirgasUtm24SToWgs84(wE, nN);

    const areaM2 =
      (rect.c1 - rect.c0 + 1) * (rect.r1 - rect.r0 + 1) * cellSizeMeters * cellSizeMeters;

    return {
      type: 'Feature',
      properties: {
        id: idx + 1,
        visibilidade: 'visivel',
        area_m2: Number(areaM2.toFixed(1)),
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[sw, se, ne, nw, sw]],
      },
    };
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * Gera buffer RGBA pronto para ImageData / Canvas / Texture2D no MapLibre e Three.js.
 *  0 (fora): transparente
 *  1 (visível): verde esmeralda translúcido
 *  2 (não visível): vermelho discreto
 *  3 (NoData): cinza-ardósia distinto
 */
export function buildViewshedRgbaPixels(cells: Uint8Array): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(cells.length * 4);
  for (let i = 0; i < cells.length; i += 1) {
    const code = cells[i];
    const off = i * 4;
    if (code === 1) {
      rgba[off] = 22;
      rgba[off + 1] = 163;
      rgba[off + 2] = 74;
      rgba[off + 3] = 158;
    } else if (code === 2) {
      rgba[off] = 220;
      rgba[off + 1] = 38;
      rgba[off + 2] = 38;
      rgba[off + 3] = 115;
    } else if (code === 3) {
      rgba[off] = 100;
      rgba[off + 1] = 116;
      rgba[off + 2] = 139;
      rgba[off + 3] = 140;
    } else {
      rgba[off] = 0;
      rgba[off + 1] = 0;
      rgba[off + 2] = 0;
      rgba[off + 3] = 0;
    }
  }
  return rgba;
}

export function renderViewshedOverlayToDataUrl(result: ViewshedResult): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = result.cols;
  canvas.height = result.rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const rgba = buildViewshedRgbaPixels(result.cells);
  const imgData = new ImageData(new Uint8ClampedArray(rgba), result.cols, result.rows);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

async function runViewshedKernel(
  input: ViewshedKernelInput,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
): Promise<{
  cells: Uint8Array;
  stats: ReturnType<typeof computeViewshedFromElevationsGrid>['stats'];
  executionMode: 'web-worker' | 'async-chunked';
}> {
  if (signal?.aborted) {
    throw new DOMException('Cálculo de viewshed cancelado.', 'AbortError');
  }

  if (typeof Worker !== 'undefined') {
    try {
      const workerResult = await new Promise<{
        cells: Uint8Array;
        stats: ReturnType<typeof computeViewshedFromElevationsGrid>['stats'];
      }>((resolve, reject) => {
        const worker = new Worker(
          new URL('../workers/viewshedWorker.ts', import.meta.url),
          {type: 'module'},
        );
        const requestId = `vs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        let settled = false;

        const cleanup = () => {
          signal?.removeEventListener('abort', handleAbort);
          worker.terminate();
        };

        const handleAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new DOMException('Cálculo de viewshed cancelado.', 'AbortError'));
        };

        signal?.addEventListener('abort', handleAbort, {once: true});

        worker.onmessage = (ev: MessageEvent<ViewshedWorkerResponse>) => {
          const msg = ev.data;
          if (!msg || msg.requestId !== requestId) return;
          if (msg.type === 'progress') {
            onProgress?.(msg.percent);
          } else if (msg.type === 'done') {
            if (settled) return;
            settled = true;
            cleanup();
            resolve({
              cells: new Uint8Array(msg.cellsBuffer),
              stats: msg.stats,
            });
          } else if (msg.type === 'error') {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(msg.message));
          }
        };

        worker.onerror = (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(err.message || 'Falha no Web Worker do Viewshed.'));
        };

        const req: ViewshedWorkerRequest = {requestId, input};
        worker.postMessage(req);
      });

      return {...workerResult, executionMode: 'web-worker'};
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      // Fallback seguro caso o ambiente de execução não suporte Worker ESM (ex.: alguns bundles)
    }
  }

  const out = computeViewshedFromElevationsGrid(
    input,
    onProgress,
    () => Boolean(signal?.aborted),
  );
  return {...out, executionMode: 'async-chunked'};
}

export function buildGdalViewshedBackendPreview(opts: {
  observer: [number, number];
  observerHeightM: number;
  targetHeightM: number;
  radiusMeters: number;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient: number;
}): GdalViewshedBackendConfig {
  const obsUtm = wgs84ToSirgasUtm24S(opts.observer[0], opts.observer[1]);
  return {
    status: 'prepared-not-connected',
    algorithm: 'gdal_viewshed',
    compatibleParameters: {
      ox: Number(obsUtm.easting.toFixed(3)),
      oy: Number(obsUtm.northing.toFixed(3)),
      oz: opts.observerHeightM,
      tz: opts.targetHeightM,
      md: opts.radiusMeters,
      cc: opts.earthCurvatureAndRefraction
        ? Number((1 - opts.refractionCoefficient).toFixed(4))
        : 0,
      nodataValue: 255,
      outputFormat: 'GTiff',
    },
    limitationsNote:
      'Integração preparada para futuro backend institucional GDAL (gdal_viewshed / GeoTIFF). O cálculo atual executa integralmente no navegador sobre os tiles DEM ativos.',
  };
}

/**
 * Executa Viewshed completo usando grade métrica UTM + amostragem DEM real (não usa buffer circular!).
 */
export async function computeViewshed(opts: {
  params: ViewshedParams;
  terrainSettings: Terrain3DSettings;
  onProgress?: (stageLabel: string, pct: number) => void;
  signal?: AbortSignal;
}): Promise<ViewshedResult> {
  const {params, terrainSettings, onProgress, signal} = opts;
  if (!params.observer) {
    throw new Error('Defina o ponto observador para calcular o Viewshed.');
  }

  const startedAt = Date.now();
  const activeLocalMdt = getActiveLocalMdtDataset();
  const demSource = activeLocalMdt
    ? buildDemSourceConfigForLocalMdt(activeLocalMdt)
    : resolveActiveDemSource(terrainSettings);
  if (!demSource) {
    throw new Error('Nenhuma fonte altimétrica DEM/MDT ativa configurada para Viewshed.');
  }
  const spec = prepareViewshedGridSpec(params);
  const {cols, rows, minEasting, minNorthing, effectiveResolutionMeters} = spec;
  const maxNorthing = minNorthing + (rows - 1) * effectiveResolutionMeters;

  // Coleta apenas as células dentro do domínio (raio + setor) + ponto exato do observador
  const sampleCoords: [number, number][] = [params.observer];
  const sampleCellIndices: number[] = [];

  for (let r = 0; r < rows; r += 1) {
    const northing = maxNorthing - r * effectiveResolutionMeters;
    const dN = northing - spec.observerNorthing;
    for (let c = 0; c < cols; c += 1) {
      const easting = minEasting + c * effectiveResolutionMeters;
      const dE = easting - spec.observerEasting;
      const dist = Math.hypot(dE, dN);
      if (dist > params.radiusMeters + effectiveResolutionMeters * 0.25) continue;

      if (dist > 1e-3 && (params.azimuthStartDeg !== null || params.azimuthEndDeg !== null)) {
        const azDeg = normalizeAzimuthDeg((Math.atan2(dE, dN) * 180) / Math.PI);
        if (!isAzimuthInsideSector(azDeg, params.azimuthStartDeg, params.azimuthEndDeg)) {
          continue;
        }
      }

      sampleCoords.push(sirgasUtm24SToWgs84(easting, northing));
      sampleCellIndices.push(r * cols + c);
    }
  }

  onProgress?.(activeLocalMdt ? 'Amostrando MDT local...' : 'Consultando tiles DEM...', 5);
  const batch = await queryCentralElevationBatch(sampleCoords, {
    terrainSettings,
    activeMdtDataset: activeLocalMdt,
    signal,
    preserveSubmeterForInterpolation: true,
    onProgress: (p) => {
      if (p.totalTiles > 0) {
        onProgress?.(
          activeLocalMdt ? 'Carregando altimetria MDT local...' : 'Carregando altimetria DEM...',
          Math.round(5 + (p.loadedTiles / p.totalTiles) * 55),
        );
      }
    },
  });

  const obsGroundElev = batch.elevations[0];
  if (obsGroundElev === null || !Number.isFinite(obsGroundElev)) {
    throw new Error(
      'Altitude do terreno indisponível (NoData) na posição do observador. Escolha um local coberto pelo DEM ativo.',
    );
  }

  const elevations = new Float32Array(rows * cols);
  elevations.fill(Number.NaN);
  for (let i = 0; i < sampleCellIndices.length; i += 1) {
    const e = batch.elevations[i + 1];
    if (e !== null && Number.isFinite(e)) {
      elevations[sampleCellIndices[i]] = e;
    }
  }

  const sourceEffectiveResolutionMeters =
    batch.effectiveResolutionMeters ??
    computeEffectiveResolutionMeters(
      params.observer[1],
      batch.zoomUsed || demSource.maxZoom,
      demSource,
    );

  onProgress?.('Processando raios de visibilidade...', 62);
  const kernelOut = await runViewshedKernel(
    {
      cols,
      rows,
      minEasting,
      minNorthing,
      cellSizeMeters: effectiveResolutionMeters,
      observerEasting: spec.observerEasting,
      observerNorthing: spec.observerNorthing,
      observerGroundElev: obsGroundElev,
      observerHeightM: params.observerHeightM,
      targetHeightM: params.targetHeightM,
      radiusMeters: params.radiusMeters,
      azimuthStartDeg: params.azimuthStartDeg,
      azimuthEndDeg: params.azimuthEndDeg,
      minPitchDeg: params.minPitchDeg,
      maxPitchDeg: params.maxPitchDeg,
      earthCurvatureAndRefraction: params.earthCurvatureAndRefraction,
      refractionCoefficient: params.refractionCoefficient,
      clearanceToleranceMeters: params.clearanceToleranceMeters,
      elevations,
    },
    (pct) => {
      onProgress?.('Processando raios de visibilidade...', Math.round(62 + pct * 0.33));
    },
    signal,
  );

  onProgress?.('Gerando geometria de resposta...', 96);
  const visiblePolygonsGeoJson = buildViewshedVisiblePolygonsGeoJson({
    cells: kernelOut.cells,
    cols,
    rows,
    minEasting,
    minNorthing,
    cellSizeMeters: effectiveResolutionMeters,
  });

  const limitations: string[] = [
    'Viewshed calculado exclusivamente sobre o relevo do DEM/MDT ativo (terreno nu), sem incluir oclusão por edificações 3D ou dossel arbóreo.',
    'Polígonos ou lotes bidimensionais sem altimetria volumétrica não atuam como obstáculos verticais.',
  ];
  if (
    sourceEffectiveResolutionMeters &&
    effectiveResolutionMeters < sourceEffectiveResolutionMeters * 0.85
  ) {
    limitations.push(
      `Grade de análise (${effectiveResolutionMeters.toFixed(1)} m) mais fina que a resolução efetiva do DEM (~${sourceEffectiveResolutionMeters.toFixed(1)} m): valores entre pixels nativos resultam de interpolação bilinear do DEM.`,
    );
  }
  if (spec.resolutionAdjustedReason) {
    limitations.push(spec.resolutionAdjustedReason);
  }
  if (kernelOut.stats.noDataCells > 0) {
    limitations.push(
      `${kernelOut.stats.noDataCells} células sem cobertura DEM (NoData) foram mantidas separadas e excluídas do denominador de % visível.`,
    );
  }

  onProgress?.('Concluído', 100);

  return {
    id: `viewshed-${Date.now()}`,
    computedAt: new Date().toISOString(),
    observer: params.observer,
    observerHeightM: params.observerHeightM,
    targetHeightM: params.targetHeightM,
    observerGroundElevationMeters: Number(obsGroundElev.toFixed(2)),
    observerEyeElevationMeters: Number((obsGroundElev + params.observerHeightM).toFixed(2)),
    radiusMeters: params.radiusMeters,
    requestedResolutionMeters: params.analysisResolutionMeters,
    effectiveAnalysisResolutionMeters: effectiveResolutionMeters,
    resolutionAdjustedReason: spec.resolutionAdjustedReason,
    cols,
    rows,
    utmZone: spec.utmZone,
    minEasting,
    maxEasting: spec.maxEasting,
    minNorthing,
    maxNorthing: spec.maxNorthing,
    boundsWgs84: spec.boundsWgs84,
    cornerCoordsWgs84: spec.cornerCoordsWgs84,
    cells: kernelOut.cells,
    elevations,
    stats: kernelOut.stats,
    visiblePolygonsGeoJson,
    domainRingWgs84: spec.domainRingWgs84,
    azimuthStartDeg: params.azimuthStartDeg,
    azimuthEndDeg: params.azimuthEndDeg,
    minPitchDeg: params.minPitchDeg,
    maxPitchDeg: params.maxPitchDeg,
    earthCurvatureAndRefraction: params.earthCurvatureAndRefraction,
    refractionCoefficient: params.refractionCoefficient,
    clearanceToleranceMeters: params.clearanceToleranceMeters,
    demSource,
    sourceEffectiveResolutionMeters,
    crsHorizontal: 'EPSG:4326 / SIRGAS 2000 UTM 24S',
    crsVertical: demSource.verticalDatum,
    executionMode: kernelOut.executionMode,
    durationMs: Date.now() - startedAt,
    limitations,
    gdalPreparedSpec: buildGdalViewshedBackendPreview({
      observer: params.observer,
      observerHeightM: params.observerHeightM,
      targetHeightM: params.targetHeightM,
      radiusMeters: params.radiusMeters,
      earthCurvatureAndRefraction: params.earthCurvatureAndRefraction,
      refractionCoefficient: params.refractionCoefficient,
    }),
  };
}

// ============================================================
// COMPARAÇÃO CONTROLADA COM REFERÊNCIA ESTILO GDAL VIEWSHED
// ============================================================

/**
 * Implementação sintética de referência estilo `gdal_viewshed` (amostragem por centro de célula
 * discreto ao longo de passos de grade ortogonais, sem interpolação bilinear contínua) para
 * validação comparativa e auditoria de concordância em testes automatizados.
 */
export function computeGdalStyleDiscreteReferenceViewshed(
  input: ViewshedKernelInput,
): {cells: Uint8Array} {
  const {
    cols,
    rows,
    minEasting,
    minNorthing,
    cellSizeMeters,
    observerEasting,
    observerNorthing,
    observerGroundElev,
    observerHeightM,
    targetHeightM,
    radiusMeters,
    azimuthStartDeg,
    azimuthEndDeg,
    minPitchDeg,
    maxPitchDeg,
    earthCurvatureAndRefraction,
    refractionCoefficient,
    clearanceToleranceMeters,
    elevations,
  } = input;

  const cells = new Uint8Array(rows * cols);
  const obsEye = observerGroundElev + observerHeightM;
  const maxNorthing = minNorthing + (rows - 1) * cellSizeMeters;
  const obsCol = Math.round((observerEasting - minEasting) / cellSizeMeters);
  const obsRow = Math.round((maxNorthing - observerNorthing) / cellSizeMeters);
  const curvFactor = earthCurvatureAndRefraction
    ? (1 - refractionCoefficient) / (2 * VIEWSHED_EARTH_RADIUS_M)
    : 0;

  for (let r = 0; r < rows; r += 1) {
    const northing = maxNorthing - r * cellSizeMeters;
    const dN = northing - observerNorthing;
    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      const easting = minEasting + c * cellSizeMeters;
      const dE = easting - observerEasting;
      const dist = Math.hypot(dE, dN);

      if (dist > radiusMeters + cellSizeMeters * 0.25) {
        cells[idx] = 0;
        continue;
      }
      if (dist > 1e-3 && (azimuthStartDeg !== null || azimuthEndDeg !== null)) {
        const azDeg = normalizeAzimuthDeg((Math.atan2(dE, dN) * 180) / Math.PI);
        if (!isAzimuthInsideSector(azDeg, azimuthStartDeg, azimuthEndDeg)) {
          cells[idx] = 0;
          continue;
        }
      }

      const tgtGround = elevations[idx];
      if (!Number.isFinite(tgtGround)) {
        cells[idx] = 3;
        continue;
      }

      const dCol = c - obsCol;
      const dRow = r - obsRow;
      const chebyshev = Math.max(Math.abs(dCol), Math.abs(dRow));
      if (chebyshev === 0) {
        cells[idx] = 1;
        continue;
      }

      const tgtEff = tgtGround + targetHeightM - dist * dist * curvFactor;
      if (minPitchDeg !== null || maxPitchDeg !== null) {
        const pitch = (Math.atan2(tgtEff - obsEye, dist) * 180) / Math.PI;
        if (
          (minPitchDeg !== null && pitch < minPitchDeg) ||
          (maxPitchDeg !== null && pitch > maxPitchDeg)
        ) {
          cells[idx] = 2;
          continue;
        }
      }

      let obstructed = false;
      let missing = false;
      for (let s = 1; s < chebyshev; s += 1) {
        const t = s / chebyshev;
        const sc = Math.round(obsCol + dCol * t);
        const sr = Math.round(obsRow + dRow * t);
        const zRaw = elevations[sr * cols + sc];
        if (!Number.isFinite(zRaw)) {
          missing = true;
          continue;
        }
        const sDist = dist * t;
        const zEff = zRaw - sDist * sDist * curvFactor;
        const sight = obsEye + t * (tgtEff - obsEye);
        if (zEff - sight > clearanceToleranceMeters) {
          obstructed = true;
          break;
        }
      }

      cells[idx] = obstructed ? 2 : missing ? 3 : 1;
    }
  }

  return {cells};
}

export function compareBrowserVsGdalReference(
  browserCells: Uint8Array,
  gdalRefCells: Uint8Array,
): {
  evaluatedCells: number;
  agreementCells: number;
  agreementRatePct: number;
  methodologicalDifferences: string[];
} {
  let evaluatedCells = 0;
  let agreementCells = 0;
  for (let i = 0; i < browserCells.length && i < gdalRefCells.length; i += 1) {
    if (browserCells[i] === 0 && gdalRefCells[i] === 0) continue;
    if (browserCells[i] === 3 || gdalRefCells[i] === 3) continue;
    evaluatedCells += 1;
    if (browserCells[i] === gdalRefCells[i]) {
      agreementCells += 1;
    }
  }

  return {
    evaluatedCells,
    agreementCells,
    agreementRatePct:
      evaluatedCells > 0 ? Number(((agreementCells / evaluatedCells) * 100).toFixed(2)) : 100,
    methodologicalDifferences: [
      'O motor do navegador interpola o DEM bilinearmente ao longo de raios contínuos a passo sub-célula (0,5× resolução), enquanto a referência discreta estilo GDAL testa o centro exato de células vizinhas.',
      'Em bordas diagonais de colinas suaves ou cristas estreitas, a interpolação bilinear pode diferir em 1 célula de transição em comparação com o vizinho mais próximo.',
    ],
  };
}

// ============================================================
// FASE 7.3 — INTERVISIBILIDADE ENTRE PONTOS (A <-> B e N x N)
// ============================================================

export async function computeIntervisibility(opts: {
  points: IntervisibilityPoint[];
  maxDistanceMeters: number;
  samplingIntervalMeters: number;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient?: number;
  clearanceToleranceMeters?: number;
  terrainSettings: Terrain3DSettings;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<IntervisibilityResult> {
  const {
    points,
    maxDistanceMeters,
    samplingIntervalMeters,
    earthCurvatureAndRefraction,
    refractionCoefficient = LOS_DEFAULT_REFRACTION_COEFF,
    clearanceToleranceMeters = LOS_CLEARANCE_TOLERANCE_M,
    terrainSettings,
    onProgress,
    signal,
  } = opts;

  if (points.length < 2) {
    throw new Error('Adicione pelo menos 2 pontos de observação para calcular a intervisibilidade.');
  }

  const activeLocalMdt = getActiveLocalMdtDataset();
  const demSource = activeLocalMdt
    ? buildDemSourceConfigForLocalMdt(activeLocalMdt)
    : resolveActiveDemSource(terrainSettings);
  if (!demSource) {
    throw new Error('Nenhuma fonte altimétrica DEM/MDT ativa configurada para Intervisibilidade.');
  }
  const pairs: IntervisibilityPairResult[] = [];
  const totalPairs = (points.length * (points.length - 1)) / 2;
  let donePairs = 0;
  let visiblePairCount = 0;
  let obstructedPairCount = 0;
  let indeterminatePairCount = 0;

  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      if (signal?.aborted) {
        throw new DOMException('Cálculo de intervisibilidade cancelado.', 'AbortError');
      }
      const pA = points[i];
      const pB = points[j];

      const aToB = await computeLineOfSight({
        params: {
          observer: [pA.lng, pA.lat],
          target: [pB.lng, pB.lat],
          observerHeightM: pA.heightM,
          targetHeightM: pB.heightM,
          maxDistanceMeters,
          samplingIntervalMeters,
          earthCurvatureAndRefraction,
          refractionCoefficient,
          clearanceToleranceMeters,
        },
        terrainSettings,
        signal,
      });

      const bToA = await computeLineOfSight({
        params: {
          observer: [pB.lng, pB.lat],
          target: [pA.lng, pA.lat],
          observerHeightM: pB.heightM,
          targetHeightM: pA.heightM,
          maxDistanceMeters,
          samplingIntervalMeters,
          earthCurvatureAndRefraction,
          refractionCoefficient,
          clearanceToleranceMeters,
        },
        terrainSettings,
        signal,
      });

      const sameStatus = aToB.status === bToA.status;
      const mutualVisible = aToB.status === 'visible' && bToA.status === 'visible';
      const sameHeight = Math.abs(pA.heightM - pB.heightM) < 1e-6;

      let symmetryNote: string;
      if (sameStatus && mutualVisible) {
        symmetryNote = 'Reciprocidade física confirmada: visível mutuamente (A ↔ B).';
      } else if (sameStatus && aToB.status === 'obstructed') {
        symmetryNote = 'Reciprocidade física confirmada: obstruído nos dois sentidos (A ↔ B).';
      } else if (sameStatus && aToB.status === 'indeterminate') {
        symmetryNote = 'Indeterminado em ambos os sentidos por ausência de dados DEM.';
      } else if (!sameHeight) {
        symmetryNote = `Alturas distintas (${pA.heightM.toFixed(2)} m vs ${pB.heightM.toFixed(2)} m): divergência direcional esperada.`;
      } else {
        symmetryNote =
          'Atenção: pequena divergência numérica/amostral nos extremos entre A → B e B → A.';
      }

      if (aToB.status === 'indeterminate' || bToA.status === 'indeterminate') {
        indeterminatePairCount += 1;
      } else if (mutualVisible) {
        visiblePairCount += 1;
      } else {
        obstructedPairCount += 1;
      }

      pairs.push({
        fromId: pA.id,
        fromLabel: pA.label,
        toId: pB.id,
        toLabel: pB.label,
        distanceMeters: aToB.horizontalDistanceMeters,
        aToBStatus: aToB.status,
        bToAStatus: bToA.status,
        mutualVisible,
        symmetryConsistent: sameStatus,
        symmetryNote,
        aToBResult: aToB,
        bToAResult: bToA,
      });

      donePairs += 1;
      onProgress?.(Math.round((donePairs / Math.max(1, totalPairs)) * 100));
    }
  }

  return {
    id: `intervis-${Date.now()}`,
    computedAt: new Date().toISOString(),
    points,
    pairs,
    matrixReady: points.length >= 2,
    visiblePairCount,
    obstructedPairCount,
    indeterminatePairCount,
    demSource,
    limitations: [
      'Intervisibilidade calculada sobre o relevo DEM/MDT ativo (terreno nu), considerando alturas configuradas em cada ponto.',
      'Estrutura preparada para matriz N×N de múltiplos observadores.',
    ],
  };
}

// ============================================================
// FASE 7.4 (PREPARADA) — ISOVISTAS URBANAS COM OBSTÁCULOS 3D
// ============================================================

export function describeUrbanIsovistReadiness(): UrbanIsovistPreparedConfig {
  return {
    status: 'prepared-not-implemented',
    label: 'Isovistas Urbanas 3D (Preparado para Fase 7.4)',
    requiredInputs: [
      'Edificações 3D com altura/cota de cumeeira confiável',
      'Modelo Digital de Superfície (MDS) ou malhas 3D / GLB urbanas',
      'Dossel arbóreo com altura e diâmetro de copa parametrizados',
    ],
    note: 'Arquitetura preparada para incorporar oclusão por volumes edificados e obstáculos 3D na próxima etapa. Nesta fase, apenas o relevo DEM/MDT atua como obstrução física.',
  };
}
