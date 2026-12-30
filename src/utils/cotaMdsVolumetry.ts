import * as turf from '@turf/turf';
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type {
  CotaMdsAuditReport,
  CotaMdsBuildingRecord,
  CotaMdsEstimateStatus,
  CotaMdsHeightClassBucket,
  CotaMdsTerrainRefMethod,
  CotaMdsTerritorialAggregationRow,
  CotaMdsVerticalCompatibility,
  CotaMdsVolumetryParams,
  CotaMdsVolumetryResult,
  CotaMdsVolumetrySummary,
  RealBuildingFieldMapping,
  RealBuildingLotMatch,
} from '../types/geoarch';
import {parseStrictCotaMdsMeters} from './buildingVolumetry';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';
import {
  sampleLocalMdtNativeBatch,
  type LocalMdtRuntimeDataset,
} from './localMdtRaster';
import {
  associateBuildingWithLots,
  computePolygonAreaEpsg31984,
  validateBuildingGeometry,
} from './realBuildingsEngine';

export const DEFAULT_COTA_MDS_VOLUMETRY_PARAMS: CotaMdsVolumetryParams = {
  terrainRefMethod: 'mean',
  percentile: 25,
  manualElevationM: 0,
  minCoveragePct: 50,
  maxSamplesPerBuilding: 49,
  verticalDatumConfirmedByDoc: false,
  cotaMdsTopDefinitionConfirmed: false,
  visualExaggerationVisualOnly: 1,
};

export const COTA_MDS_METHOD_LABELS: Record<CotaMdsTerrainRefMethod, string> = {
  min: 'Cota mínima do MDT',
  mean: 'Cota média do MDT',
  median: 'Cota mediana do MDT',
  percentile: 'Percentil do MDT',
  manual: 'Cota manual de implantação',
};

export const COTA_MDS_STATUS_LABELS: Record<CotaMdsEstimateStatus, string> = {
  exploratory: 'Estimativa exploratória',
  'technically-consistent': 'Estimativa tecnicamente consistente',
  unavailable: 'Indisponível',
  inconsistent: 'Inconsistente',
};

export const COTA_MDS_COMPAT_LABELS: Record<CotaMdsVerticalCompatibility, string> = {
  proven: 'Comprovada documentalmente',
  unproven: 'Não comprovada',
  incompatible: 'Incompatível / inconsistente',
};

export const COTA_MDS_DISCLAIMER =
  'Estimativa altimétrica e volumétrica preliminar baseada em cotaMDS vetorial − MDT municipal. ' +
  'cotaMDS é tratada estritamente como altitude ortométrica absoluta (jamais somada ao MDT). ' +
  'Volume geométrico aproximado refere-se ao prisma simplificado (área de projeção × altura estimada) e NÃO equivale à área construída, área computável, volume cadastral ou regularidade legal.';

const HEIGHT_CLASS_DEFS: Array<{
  id: string;
  label: string;
  minM: number;
  maxM: number | null;
  color: string;
}> = [
  {id: 'h-0-4', label: '0 – 4 m (térreo)', minM: 0, maxM: 4, color: '#bae6fd'},
  {id: 'h-4-8', label: '4 – 8 m (~2 pav.)', minM: 4, maxM: 8, color: '#38bdf8'},
  {id: 'h-8-15', label: '8 – 15 m (~3–5 pav.)', minM: 8, maxM: 15, color: '#0284c7'},
  {id: 'h-15-30', label: '15 – 30 m (médio)', minM: 15, maxM: 30, color: '#0369a1'},
  {id: 'h-30-plus', label: '> 30 m (verticalizado)', minM: 30, maxM: null, color: '#1e3a8a'},
];

const COLOR_UNAVAILABLE = '#cbd5e1';
const COLOR_INCONSISTENT = '#e11d48';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Identifica a grafia exata do campo cotaMDS retornado pela API ou arquivo.
 */
export function findExactCotaMdsFieldName(
  availableFields: string[],
  mappedField?: string,
): string | null {
  if (mappedField && availableFields.includes(mappedField)) {
    return mappedField;
  }
  const exact = availableFields.find((f) => f === 'cotaMDS');
  if (exact) return exact;
  const ci = availableFields.find((f) => /^cota_?mds$/i.test(f));
  return ci ?? null;
}

/**
 * Calcula percentil linear sobre array ordenado crescente.
 */
export function computePercentileSorted(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const clamped = Math.max(0, Math.min(100, p));
  if (sorted.length === 1) return sorted[0];
  const rank = (clamped / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const frac = rank - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Amostra pontos internos em um polígono/multipolígono (respeitando furos e resolução em EPSG:31984).
 */
export function collectPolygonInteriorSamplePoints(
  feature: Feature<Polygon | MultiPolygon>,
  nativeResolutionM: number,
  maxSamples = 49,
): [number, number][] {
  const geom = feature.geometry;
  const safeMax = Math.max(5, Math.min(225, Math.round(maxSamples)));
  const points: [number, number][] = [];
  const seen = new Set<string>();
  const addPt = (lng: number, lat: number) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const key = `${lng.toFixed(6)},${lat.toFixed(6)}`;
    if (!seen.has(key)) {
      seen.add(key);
      points.push([lng, lat]);
    }
  };

  let bbox: [number, number, number, number];
  try {
    const b = turf.bbox(feature);
    if (!b.slice(0, 4).every(Number.isFinite)) return [];
    bbox = [b[0], b[1], b[2], b[3]];
  } catch {
    return [];
  }

  const sw = wgs84ToSirgasUtm24S(bbox[0], bbox[1]);
  const ne = wgs84ToSirgasUtm24S(bbox[2], bbox[3]);
  const spanE = Math.max(0, ne.easting - sw.easting);
  const spanN = Math.max(0, ne.northing - sw.northing);
  const baseStep = Math.max(1, nativeResolutionM || 1);

  // Calcula passo de grade regular dentro do bbox UTM de modo a respeitar o limite maxSamples
  const estCells = (spanE / baseStep + 1) * (spanN / baseStep + 1);
  const scaleFactor = estCells > safeMax * 2.2 ? Math.sqrt(estCells / (safeMax * 2.2)) : 1;
  const step = Math.max(baseStep, baseStep * scaleFactor);

  if (spanE > 0 && spanN > 0) {
    const cols = Math.max(1, Math.floor(spanE / step));
    const rows = Math.max(1, Math.floor(spanN / step));
    for (let r = 0; r <= rows && points.length < safeMax; r += 1) {
      const n = sw.northing + (rows === 0 ? spanN / 2 : (r + 0.5) * (spanN / (rows + 1)));
      for (let c = 0; c <= cols && points.length < safeMax; c += 1) {
        const e = sw.easting + (cols === 0 ? spanE / 2 : (c + 0.5) * (spanE / (cols + 1)));
        const [lng, lat] = sirgasUtm24SToWgs84(e, n);
        try {
          if (turf.booleanPointInPolygon([lng, lat], feature)) {
            addPt(lng, lat);
          }
        } catch {
          // segue para próximo ponto
        }
      }
    }
  }

  // Garante pelo menos ponto interno para edificações muito pequenas ou estreitas
  if (points.length === 0) {
    try {
      const p = turf.pointOnFeature(feature);
      addPt(p.geometry.coordinates[0], p.geometry.coordinates[1]);
    } catch {
      const outer = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0]?.[0];
      if (outer?.[0]) addPt(outer[0][0], outer[0][1]);
    }
  }

  return points;
}

export interface TerrainStatsEvaluation {
  mdtMinM: number | null;
  mdtMaxM: number | null;
  mdtMeanM: number | null;
  mdtMedianM: number | null;
  mdtPercentileM: number | null;
  mdtAmplitudeM: number | null;
  mdtCoveragePct: number;
  validSampleCount: number;
  noDataSampleCount: number;
  outsideSampleCount: number;
  totalSampleCount: number;
  cotaTerrenoReferenciaM: number | null;
}

export function computeTerrainRefStats(params: {
  elevations: Array<number | null>;
  noDataCount: number;
  outsideCount: number;
  method: CotaMdsTerrainRefMethod;
  percentile: number;
  manualElevationM: number;
}): TerrainStatsEvaluation {
  const {elevations, noDataCount, outsideCount, method, percentile, manualElevationM} = params;
  const totalSampleCount = elevations.length;
  const valid = elevations
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);
  const validSampleCount = valid.length;
  const mdtCoveragePct =
    totalSampleCount > 0 ? round2((validSampleCount / totalSampleCount) * 100) : 0;

  if (validSampleCount === 0) {
    return {
      mdtMinM: null,
      mdtMaxM: null,
      mdtMeanM: null,
      mdtMedianM: null,
      mdtPercentileM: null,
      mdtAmplitudeM: null,
      mdtCoveragePct: 0,
      validSampleCount: 0,
      noDataSampleCount: noDataCount,
      outsideSampleCount: outsideCount,
      totalSampleCount,
      cotaTerrenoReferenciaM:
        method === 'manual' && Number.isFinite(manualElevationM) ? round2(manualElevationM) : null,
    };
  }

  const min = valid[0];
  const max = valid[valid.length - 1];
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const median = computePercentileSorted(valid, 50)!;
  const pctVal = computePercentileSorted(valid, percentile)!;

  let refVal: number | null;
  switch (method) {
    case 'min':
      refVal = min;
      break;
    case 'mean':
      refVal = mean;
      break;
    case 'median':
      refVal = median;
      break;
    case 'percentile':
      refVal = pctVal;
      break;
    case 'manual':
      refVal = Number.isFinite(manualElevationM) ? manualElevationM : null;
      break;
  }

  return {
    mdtMinM: round2(min),
    mdtMaxM: round2(max),
    mdtMeanM: round2(mean),
    mdtMedianM: round2(median),
    mdtPercentileM: round2(pctVal),
    mdtAmplitudeM: round2(max - min),
    mdtCoveragePct,
    validSampleCount,
    noDataSampleCount: noDataCount,
    outsideSampleCount: outsideCount,
    totalSampleCount,
    cotaTerrenoReferenciaM: refVal !== null ? round2(refVal) : null,
  };
}

/**
 * Avalia UMA edificação aplicando estritamente a regra altimétrica fundamental:
 *   alturaEstimadaM = cotaMDS - cotaTerrenoReferenciaM
 *   absoluteTopElevationM = cotaMDS  (JAMAIS MDT + cotaMDS!)
 */
export function evaluateSingleBuildingCotaMds(params: {
  featureId: string;
  sourceLayerName: string;
  cotaMdsOriginalM: number | null;
  areaProjecaoM2: number;
  terrainStats: TerrainStatsEvaluation;
  mdtVerticalDatumDeclared: boolean;
  volParams: CotaMdsVolumetryParams;
  lotMatches?: RealBuildingLotMatch[];
}): CotaMdsBuildingRecord {
  const {
    featureId,
    sourceLayerName,
    cotaMdsOriginalM,
    areaProjecaoM2,
    terrainStats,
    mdtVerticalDatumDeclared,
    volParams,
    lotMatches = [],
  } = params;

  const avisos: string[] = [];
  const docProven =
    mdtVerticalDatumDeclared &&
    volParams.verticalDatumConfirmedByDoc &&
    volParams.cotaMdsTopDefinitionConfirmed;

  let compat: CotaMdsVerticalCompatibility = docProven ? 'proven' : 'unproven';
  let status: CotaMdsEstimateStatus = 'unavailable';
  let alturaEstimadaM: number | null = null;
  let volumeAproximadoM3: number | null = null;
  const isManual = volParams.terrainRefMethod === 'manual';

  if (cotaMdsOriginalM === null || !Number.isFinite(cotaMdsOriginalM)) {
    avisos.push('Atributo cotaMDS ausente, nulo ou inválido; altura não calculada.');
    status = 'unavailable';
  } else if (terrainStats.cotaTerrenoReferenciaM === null) {
    avisos.push('Sem cota de terreno de referência válida no MDT; cotaMDS nunca é usada diretamente como altura.');
    status = 'unavailable';
  } else if (!isManual && terrainStats.mdtCoveragePct < volParams.minCoveragePct) {
    avisos.push(
      `Cobertura do MDT (${terrainStats.mdtCoveragePct.toFixed(1)}%) abaixo do mínimo configurado (${volParams.minCoveragePct}%). Altura mantida como indisponível.`,
    );
    status = 'unavailable';
  } else {
    // REGRA FUNDAMENTAL: diferença estrita (nunca soma!)
    alturaEstimadaM = round2(cotaMdsOriginalM - terrainStats.cotaTerrenoReferenciaM);

    if (alturaEstimadaM <= 0) {
      status = 'inconsistent';
      compat = 'incompatible';
      avisos.push(
        `Inconsistência altimétrica: cotaMDS (${cotaMdsOriginalM.toFixed(2)} m) ≤ cota de terreno (${terrainStats.cotaTerrenoReferenciaM.toFixed(2)} m) → diferença bruta ${alturaEstimadaM.toFixed(2)} m preservada sem zerar; extrusão bloqueada.`,
      );
    } else {
      status = docProven ? 'technically-consistent' : 'exploratory';
      volumeAproximadoM3 = round2(areaProjecaoM2 * alturaEstimadaM);
      if (!docProven) {
        avisos.push(
          'Estimativa exploratória: compatibilidade do datum vertical entre cotaMDS (ortométrica) e MDT municipal e/ou definição de topo ainda não confirmadas documentalmente.',
        );
      }
      if (terrainStats.mdtAmplitudeM !== null && terrainStats.mdtAmplitudeM >= 1.5) {
        avisos.push(
          `Terreno inclinado sob o polígono (amplitude ${terrainStats.mdtAmplitudeM.toFixed(2)} m). A extrusão com base horizontal é uma abstração geométrica.`,
        );
      }
      if (terrainStats.noDataSampleCount > 0) {
        avisos.push(`${terrainStats.noDataSampleCount} amostra(s) NoData excluída(s) da estatística do MDT.`);
      }
      if (terrainStats.outsideSampleCount > 0) {
        avisos.push(`${terrainStats.outsideSampleCount} amostra(s) fora do recorte do MDT.`);
      }
      if (volParams.terrainRefMethod === 'mean') {
        avisos.push('A cota média do MDT não equivale necessariamente à cota real da fundação ou piso térreo.');
      }
    }
  }

  if (lotMatches.length > 1) {
    avisos.push(`Edificação cruza ${lotMatches.length} lotes (alocação proporcional por área de sobreposição).`);
  }

  return {
    featureId,
    sourceLayerName,
    cotaMdsOriginalM: cotaMdsOriginalM !== null ? round2(cotaMdsOriginalM) : null,
    mdtMinM: terrainStats.mdtMinM,
    mdtMaxM: terrainStats.mdtMaxM,
    mdtMeanM: terrainStats.mdtMeanM,
    mdtMedianM: terrainStats.mdtMedianM,
    mdtPercentileM: terrainStats.mdtPercentileM,
    mdtAmplitudeM: terrainStats.mdtAmplitudeM,
    mdtCoveragePct: terrainStats.mdtCoveragePct,
    validSampleCount: terrainStats.validSampleCount,
    noDataSampleCount: terrainStats.noDataSampleCount,
    outsideSampleCount: terrainStats.outsideSampleCount,
    totalSampleCount: terrainStats.totalSampleCount,
    cotaTerrenoReferenciaM: terrainStats.cotaTerrenoReferenciaM,
    metodoCotaReferencia: volParams.terrainRefMethod,
    alturaEstimadaM,
    // Altitude absoluta superior: ESTRITAMENTE cotaMDS original! Nunca MDT + cotaMDS!
    absoluteTopElevationM: cotaMdsOriginalM !== null ? round2(cotaMdsOriginalM) : null,
    origemAltura:
      status === 'technically-consistent'
        ? 'cotaMDS − MDT (verificado documentalmente)'
        : status === 'exploratory'
          ? 'cotaMDS − MDT (exploratório)'
          : status === 'inconsistent'
            ? 'cotaMDS − MDT (inconsistente)'
            : 'Indisponível',
    compatibilidadeVertical: compat,
    statusEstimativa: status,
    areaProjecaoM2: round2(areaProjecaoM2),
    volumeAproximadoM3,
    lotMatches,
    isMultiLot: lotMatches.length > 1,
    avisosMetodologicos: avisos,
  };
}

function classifyHeightColor(rec: CotaMdsBuildingRecord): string {
  if (rec.statusEstimativa === 'inconsistent') return COLOR_INCONSISTENT;
  if (rec.statusEstimativa === 'unavailable' || rec.alturaEstimadaM === null || rec.alturaEstimadaM <= 0) {
    return COLOR_UNAVAILABLE;
  }
  const h = rec.alturaEstimadaM;
  for (const def of HEIGHT_CLASS_DEFS) {
    if (h >= def.minM && (def.maxM === null || h < def.maxM)) return def.color;
  }
  return HEIGHT_CLASS_DEFS[HEIGHT_CLASS_DEFS.length - 1].color;
}

function buildGroupAggregation(params: {
  groupKind: 'block' | 'neighborhood' | 'study-area';
  groupFeatures: Feature<Geometry>[];
  validBuildings: Array<{feature: Feature<Polygon | MultiPolygon>; rec: CotaMdsBuildingRecord}>;
}): CotaMdsTerritorialAggregationRow[] {
  const {groupKind, groupFeatures, validBuildings} = params;
  const rows: CotaMdsTerritorialAggregationRow[] = [];
  if (groupFeatures.length === 0 || validBuildings.length === 0) return rows;

  const allocRule =
    groupKind === 'study-area'
      ? 'Recorte integral da Área de Estudo (soma direta das interseções proporcionais, sem dupla contagem).'
      : 'Rateio proporcional pela fração de área da projeção da edificação contida na unidade (evita dupla contagem).';

  for (let i = 0; i < groupFeatures.length; i += 1) {
    const gf = groupFeatures[i];
    if (!gf.geometry || (gf.geometry.type !== 'Polygon' && gf.geometry.type !== 'MultiPolygon')) continue;
    const gPoly = gf as Feature<Polygon | MultiPolygon>;
    let gBbox: number[];
    try {
      gBbox = turf.bbox(gPoly);
    } catch {
      continue;
    }
    const props = (gf.properties ?? {}) as Record<string, unknown>;
    const groupId = String(props.OBJECTID ?? props.id ?? gf.id ?? `${groupKind}-${i + 1}`);
    const groupLabel = String(
      props.nome ??
        props.NOME ??
        props.bairro ??
        props.nome_bairro ??
        props.quadra ??
        props.codigo ??
        (groupKind === 'study-area' ? 'Área de Estudo' : groupId),
    );

    let bCount = 0;
    let validCount = 0;
    let sumArea = 0;
    let sumVol = 0;

    for (const item of validBuildings) {
      if (item.rec.areaProjecaoM2 <= 0) continue;
      let bBbox: number[];
      try {
        bBbox = turf.bbox(item.feature);
      } catch {
        continue;
      }
      if (bBbox[2] < gBbox[0] || bBbox[0] > gBbox[2] || bBbox[3] < gBbox[1] || bBbox[1] > gBbox[3]) {
        continue;
      }
      let inter: Feature<Polygon | MultiPolygon> | null = null;
      try {
        inter = turf.intersect(
          turf.featureCollection([item.feature, gPoly]),
        ) as Feature<Polygon | MultiPolygon> | null;
      } catch {
        continue;
      }
      if (!inter?.geometry) continue;
      const interArea = computePolygonAreaEpsg31984(inter.geometry);
      if (interArea < 0.25) continue;
      const frac = Math.min(1, interArea / item.rec.areaProjecaoM2);
      bCount += 1;
      sumArea += interArea;
      if (item.rec.alturaEstimadaM !== null && item.rec.alturaEstimadaM > 0 && item.rec.volumeAproximadoM3 !== null) {
        validCount += 1;
        sumVol += item.rec.volumeAproximadoM3 * frac;
      }
    }

    if (bCount > 0) {
      rows.push({
        groupId,
        groupLabel,
        groupKind,
        buildingCount: bCount,
        validHeightCount: validCount,
        sumFootprintAreaM2: round2(sumArea),
        sumApproxVolumeM3: round2(sumVol),
        allocationRule: allocRule,
      });
    }
  }
  return rows.sort((a, b) => b.sumApproxVolumeM3 - a.sumApproxVolumeM3);
}

/**
 * Executa o processamento em lote cotaMDS × MDT reutilizando sampleLocalMdtNativeBatch
 * (cache LRU de blocos + AbortSignal + progresso real + zero carga integral do GeoTIFF).
 */
export async function computeCotaMdsVolumetryBatch(params: {
  id?: string;
  vectorSourceLabel: string;
  rawFeatures: Feature<Geometry>[];
  availableFields: string[];
  mapping?: Partial<RealBuildingFieldMapping>;
  localMdtDataset: LocalMdtRuntimeDataset;
  volParams?: Partial<CotaMdsVolumetryParams>;
  lotFeatures?: Feature<Geometry>[];
  blockFeatures?: Feature<Geometry>[];
  neighborhoodFeatures?: Feature<Geometry>[];
  studyAreaFeature?: Feature<Geometry> | null;
  signal?: AbortSignal;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<CotaMdsVolumetryResult> {
  const {
    vectorSourceLabel,
    rawFeatures,
    availableFields,
    mapping,
    localMdtDataset,
    lotFeatures = [],
    blockFeatures = [],
    neighborhoodFeatures = [],
    studyAreaFeature = null,
    signal,
    onProgress,
  } = params;

  const volParams: CotaMdsVolumetryParams = {
    ...DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
    ...params.volParams,
    visualExaggerationVisualOnly: Math.max(
      1,
      Math.min(5, params.volParams?.visualExaggerationVisualOnly ?? 1),
    ),
  };

  const cotaField = findExactCotaMdsFieldName(availableFields, mapping?.cotaMdsField);
  const mdtMeta = localMdtDataset.metadata;
  const nativeResM = Math.max(mdtMeta.resolutionX || 1, mdtMeta.resolutionY || 1);
  const warnings: string[] = [];

  if (!cotaField) {
    warnings.push('Campo cotaMDS não localizado nos metadados ou atributos da camada vetorial.');
  }
  if (!mdtMeta.verticalDatumDeclared) {
    warnings.push('Datum vertical do GeoTIFF municipal não informado — compatibilidade tratada como não comprovada.');
  }
  if (localMdtDataset.nativeSource === null && mdtMeta.downsampledForMemory) {
    warnings.push('GeoTIFF nativo não anexado nesta sessão — amostragem realizada na grade reduzida em memória.');
  }

  onProgress?.('Coletando pontos internos nos polígonos de edificações...', 8);

  interface PreparedBld {
    feature: Feature<Polygon | MultiPolygon>;
    featureId: string;
    cotaMdsOriginalM: number | null;
    areaProjecaoM2: number;
    samplePts: [number, number][];
    startIdx: number;
  }

  const prepared: PreparedBld[] = [];
  const allPoints: [number, number][] = [];

  let sumOriginE = 0;
  let sumOriginN = 0;
  let originCount = 0;

  for (let i = 0; i < rawFeatures.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Processamento cotaMDS × MDT cancelado.', 'AbortError');
    const feat = rawFeatures[i];
    const check = validateBuildingGeometry(feat?.geometry);
    if (!check.valid) continue;
    const polyFeat = feat as Feature<Polygon | MultiPolygon>;
    const areaM2 = computePolygonAreaEpsg31984(polyFeat.geometry);
    if (!Number.isFinite(areaM2) || areaM2 <= 0) continue;

    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const rawId =
      mapping?.idField && props[mapping.idField] !== undefined && props[mapping.idField] !== null
        ? String(props[mapping.idField]).trim()
        : '';
    const featureId = rawId || String(props.OBJECTID ?? props.objectid ?? feat.id ?? `EDIF-${i + 1}`).trim();
    const cotaMdsOriginalM = cotaField ? parseStrictCotaMdsMeters(props[cotaField]) : null;
    const samplePts = collectPolygonInteriorSamplePoints(polyFeat, nativeResM, volParams.maxSamplesPerBuilding);

    const startIdx = allPoints.length;
    for (const pt of samplePts) {
      allPoints.push(pt);
    }
    if (samplePts[0]) {
      const utm = wgs84ToSirgasUtm24S(samplePts[0][0], samplePts[0][1]);
      sumOriginE += utm.easting;
      sumOriginN += utm.northing;
      originCount += 1;
    }

    prepared.push({
      feature: polyFeat,
      featureId,
      cotaMdsOriginalM,
      areaProjecaoM2: areaM2,
      samplePts,
      startIdx,
    });
  }

  // Amostragem progressiva em lotes sobre o MDT nativo (cache LRU + AbortSignal)
  const sampledElevs: Array<number | null> = new Array(allPoints.length).fill(null);
  const CHUNK_SIZE = 2000;
  for (let offset = 0; offset < allPoints.length; offset += CHUNK_SIZE) {
    if (signal?.aborted) throw new DOMException('Processamento cotaMDS × MDT cancelado.', 'AbortError');
    const slice = allPoints.slice(offset, offset + CHUNK_SIZE);
    const batchRes = await sampleLocalMdtNativeBatch(localMdtDataset, slice, {signal});
    for (let k = 0; k < slice.length; k += 1) {
      sampledElevs[offset + k] = batchRes.elevations[k];
    }
    const pct = 15 + Math.round(((offset + slice.length) / Math.max(1, allPoints.length)) * 65);
    onProgress?.(
      `Amostrando MDT nativo: ${Math.min(offset + slice.length, allPoints.length)}/${allPoints.length} pontos`,
      pct,
    );
  }

  onProgress?.('Calculando alturas estimadas, volumes e vínculos territoriais...', 84);

  // Prepara lotes uma única vez
  const preparedLots: Array<{
    feature: Feature<Polygon | MultiPolygon>;
    bbox: [number, number, number, number];
    areaM2: number;
    lotId: string;
    cadastralCode: string | null;
  }> = [];
  for (let i = 0; i < lotFeatures.length; i += 1) {
    const f = lotFeatures[i];
    const check = validateBuildingGeometry(f?.geometry);
    if (!check.valid) continue;
    const pf = f as Feature<Polygon | MultiPolygon>;
    const areaM2 = computePolygonAreaEpsg31984(pf.geometry);
    if (areaM2 <= 0) continue;
    try {
      const b = turf.bbox(pf);
      const props = (f.properties ?? {}) as Record<string, unknown>;
      preparedLots.push({
        feature: pf,
        bbox: [b[0], b[1], b[2], b[3]],
        areaM2,
        lotId: String(props._urban_lot_id ?? props.lotId ?? props.OBJECTID ?? f.id ?? `LOT-${i + 1}`),
        cadastralCode:
          props.inscricao ?? props.inscricaoImobiliaria ?? props.insc_imob
            ? String(props.inscricao ?? props.inscricaoImobiliaria ?? props.insc_imob).trim()
            : null,
      });
    } catch {
      // ignora lote inválido
    }
  }

  const [minX, minY, maxX, maxY] = mdtMeta.bboxSource;
  const buildings: CotaMdsBuildingRecord[] = [];
  const mapFeatures: Feature<Polygon | MultiPolygon>[] = [];
  const validForAgg: Array<{feature: Feature<Polygon | MultiPolygon>; rec: CotaMdsBuildingRecord}> = [];

  const lotAggMap = new Map<string, CotaMdsTerritorialAggregationRow>();

  const buckets: CotaMdsHeightClassBucket[] = HEIGHT_CLASS_DEFS.map((d) => ({
    ...d,
    count: 0,
    totalFootprintAreaM2: 0,
    totalApproxVolumeM3: 0,
  }));

  let validEstimatedCount = 0;
  let exploratoryCount = 0;
  let technicallyConsistentCount = 0;
  let missingCotaMdsCount = 0;
  let insufficientMdtCoverageCount = 0;
  let inconsistentCount = 0;
  let sumFootprintAreaM2 = 0;
  let sumValidFootprintAreaM2 = 0;
  let sumApproxVolumeM3 = 0;
  let sumCoveragePct = 0;
  const validHeights: number[] = [];

  const exag = volParams.visualExaggerationVisualOnly;

  for (let i = 0; i < prepared.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Processamento cotaMDS × MDT cancelado.', 'AbortError');
    const item = prepared[i];
    const elevs = sampledElevs.slice(item.startIdx, item.startIdx + item.samplePts.length);

    let noDataCount = 0;
    let outsideCount = 0;
    for (let k = 0; k < item.samplePts.length; k += 1) {
      if (elevs[k] !== null) continue;
      const [lng, lat] = item.samplePts[k];
      let sx = lng;
      let sy = lat;
      if (localMdtDataset.projCrs !== 'EPSG:4326') {
        const u = wgs84ToSirgasUtm24S(lng, lat);
        sx = u.easting;
        sy = u.northing;
      }
      if (sx < minX || sx > maxX || sy < minY || sy > maxY) outsideCount += 1;
      else noDataCount += 1;
    }

    const terrainStats = computeTerrainRefStats({
      elevations: elevs,
      noDataCount,
      outsideCount,
      method: volParams.terrainRefMethod,
      percentile: volParams.percentile,
      manualElevationM: volParams.manualElevationM,
    });

    const lotMatches =
      preparedLots.length > 0
        ? associateBuildingWithLots(item.feature, item.areaProjecaoM2, preparedLots)
        : [];

    const rec = evaluateSingleBuildingCotaMds({
      featureId: item.featureId,
      sourceLayerName: vectorSourceLabel,
      cotaMdsOriginalM: item.cotaMdsOriginalM,
      areaProjecaoM2: item.areaProjecaoM2,
      terrainStats,
      mdtVerticalDatumDeclared: Boolean(mdtMeta.verticalDatumDeclared),
      volParams,
      lotMatches,
    });

    buildings.push(rec);
    validForAgg.push({feature: item.feature, rec});
    sumFootprintAreaM2 += rec.areaProjecaoM2;
    sumCoveragePct += rec.mdtCoveragePct;

    if (rec.cotaMdsOriginalM === null) missingCotaMdsCount += 1;
    if (rec.statusEstimativa === 'inconsistent') inconsistentCount += 1;
    else if (rec.statusEstimativa === 'unavailable' && rec.cotaMdsOriginalM !== null) {
      insufficientMdtCoverageCount += 1;
    } else if (rec.statusEstimativa === 'exploratory' || rec.statusEstimativa === 'technically-consistent') {
      validEstimatedCount += 1;
      if (rec.statusEstimativa === 'exploratory') exploratoryCount += 1;
      else technicallyConsistentCount += 1;
      if (rec.alturaEstimadaM !== null && rec.alturaEstimadaM > 0) {
        validHeights.push(rec.alturaEstimadaM);
        sumValidFootprintAreaM2 += rec.areaProjecaoM2;
        sumApproxVolumeM3 += rec.volumeAproximadoM3 ?? 0;
        const b = buckets.find(
          (bk) => rec.alturaEstimadaM! >= bk.minM && (bk.maxM === null || rec.alturaEstimadaM! < bk.maxM),
        );
        if (b) {
          b.count += 1;
          b.totalFootprintAreaM2 = round2(b.totalFootprintAreaM2 + rec.areaProjecaoM2);
          b.totalApproxVolumeM3 = round2(b.totalApproxVolumeM3 + (rec.volumeAproximadoM3 ?? 0));
        }
      }
    }

    // Agregação proporcional por lote (sem dupla contagem)
    for (const lm of lotMatches) {
      const frac = Math.min(1, lm.intersectionAreaM2 / Math.max(0.01, rec.areaProjecaoM2));
      const key = lm.cadastralCode ?? lm.lotId;
      const cur = lotAggMap.get(key) ?? {
        groupId: lm.lotId,
        groupLabel: key,
        groupKind: 'lot' as const,
        buildingCount: 0,
        validHeightCount: 0,
        sumFootprintAreaM2: 0,
        sumApproxVolumeM3: 0,
        allocationRule: 'Rateio proporcional por área de sobreposição no lote (evita dupla contagem).',
      };
      cur.buildingCount += 1;
      cur.sumFootprintAreaM2 = round2(cur.sumFootprintAreaM2 + lm.intersectionAreaM2);
      if (rec.volumeAproximadoM3 !== null && rec.volumeAproximadoM3 > 0) {
        cur.validHeightCount += 1;
        cur.sumApproxVolumeM3 = round2(cur.sumApproxVolumeM3 + rec.volumeAproximadoM3 * frac);
      }
      lotAggMap.set(key, cur);
    }

    // Render MapLibre: base = cota terreno (>=0 apenas clamp visual), topo = base + altura estimada (ou * exag visual!)
    // JAMAIS MDT + cotaMDS!
    const has3d =
      (rec.statusEstimativa === 'exploratory' || rec.statusEstimativa === 'technically-consistent') &&
      rec.alturaEstimadaM !== null &&
      rec.alturaEstimadaM > 0 &&
      rec.cotaTerrenoReferenciaM !== null;
    const visualBaseM = rec.cotaTerrenoReferenciaM !== null ? Math.max(0, rec.cotaTerrenoReferenciaM * exag) : 0;
    const visualTopM = has3d ? visualBaseM + rec.alturaEstimadaM! * exag : visualBaseM;

    mapFeatures.push({
      type: 'Feature',
      geometry: item.feature.geometry,
      properties: {
        _rb_id: rec.featureId,
        _rb_color: classifyHeightColor(rec),
        _rb_base_m: round2(visualBaseM),
        _rb_top_m: round2(visualTopM),
        _rb_height_m: has3d ? rec.alturaEstimadaM : 0,
        _rb_has_3d: has3d,
        _rb_origin:
          rec.statusEstimativa === 'technically-consistent'
            ? 'derived-cotamds-mdt'
            : rec.statusEstimativa === 'exploratory'
              ? 'derived-cotamds-mdt'
              : 'unknown',
        _rb_is_hypothesis: rec.statusEstimativa === 'exploratory',
        _rb_multi_lot: rec.isMultiLot,
        _cm_status: rec.statusEstimativa,
        _cm_compat: rec.compatibilidadeVertical,
      },
    });
  }

  validHeights.sort((a, b) => a - b);
  const avgMdtCoveragePct = prepared.length > 0 ? round2(sumCoveragePct / prepared.length) : 0;

  const summary: CotaMdsVolumetrySummary = {
    totalAnalyzed: buildings.length,
    validEstimatedCount,
    exploratoryCount,
    technicallyConsistentCount,
    missingCotaMdsCount,
    insufficientMdtCoverageCount,
    inconsistentCount,
    heightMinM: validHeights.length > 0 ? round2(validHeights[0]) : null,
    heightMeanM:
      validHeights.length > 0
        ? round2(validHeights.reduce((a, b) => a + b, 0) / validHeights.length)
        : null,
    heightMaxM: validHeights.length > 0 ? round2(validHeights[validHeights.length - 1]) : null,
    sumFootprintAreaM2: round2(sumFootprintAreaM2),
    sumValidFootprintAreaM2: round2(sumValidFootprintAreaM2),
    sumApproxVolumeM3: round2(sumApproxVolumeM3),
    avgMdtCoveragePct,
  };

  const overallCompat: CotaMdsVerticalCompatibility =
    inconsistentCount > 0 && validEstimatedCount === 0
      ? 'incompatible'
      : mdtMeta.verticalDatumDeclared &&
          volParams.verticalDatumConfirmedByDoc &&
          volParams.cotaMdsTopDefinitionConfirmed
        ? 'proven'
        : 'unproven';

  const auditReport: CotaMdsAuditReport = {
    vectorSourceLabel,
    cotaMdsFieldName: cotaField,
    cotaMdsDefinitionStatus: volParams.cotaMdsTopDefinitionConfirmed
      ? 'Confirmada documentalmente como topo da edificação'
      : 'Classificada como altitude ortométrica absoluta (definição de topo não confirmada documentalmente)',
    mdtSourceName: mdtMeta.fileName,
    mdtOriginalResolutionM: round2(nativeResM),
    mdtIsNative: Boolean(localMdtDataset.nativeSource),
    coverageAvgPct: avgMdtCoveragePct,
    horizontalCrs: 'EPSG:31984 (SIRGAS 2000 / UTM 24S)',
    cotaMdsVerticalRef: 'Altitude ortométrica absoluta (datum específico não confirmado nos metadados REST)',
    mdtVerticalRef: mdtMeta.verticalDatumDeclared
      ? mdtMeta.verticalDatum
      : 'Não informado no GeoTIFF (não presumido)',
    mdtVerticalRefDeclared: Boolean(mdtMeta.verticalDatumDeclared),
    verticalCompatibility: overallCompat,
    terrainRefMethod: volParams.terrainRefMethod,
    processedCount: buildings.length,
    validCount: validEstimatedCount,
    exploratoryCount,
    unavailableCount: missingCotaMdsCount + insufficientMdtCoverageCount,
    inconsistentCount,
  };

  const originWgs84: [number, number] =
    originCount > 0
      ? sirgasUtm24SToWgs84(sumOriginE / originCount, sumOriginN / originCount)
      : [-40.3128, -20.3155];

  onProgress?.('Consolidando indicadores territoriais...', 96);

  const aggregations = {
    lot: Array.from(lotAggMap.values()).sort((a, b) => b.sumApproxVolumeM3 - a.sumApproxVolumeM3),
    block: buildGroupAggregation({
      groupKind: 'block',
      groupFeatures: blockFeatures,
      validBuildings: validForAgg,
    }),
    neighborhood: buildGroupAggregation({
      groupKind: 'neighborhood',
      groupFeatures: neighborhoodFeatures,
      validBuildings: validForAgg,
    }),
    studyArea: studyAreaFeature
      ? buildGroupAggregation({
          groupKind: 'study-area',
          groupFeatures: [studyAreaFeature],
          validBuildings: validForAgg,
        })
      : [],
  };

  onProgress?.(`Concluído: ${buildings.length} edificações analisadas.`, 100);

  return {
    id: params.id ?? `cotamds-vol-${Date.now()}`,
    vectorSourceLabel,
    cotaMdsFieldName: cotaField,
    mdtId: mdtMeta.id,
    mdtName: mdtMeta.fileName,
    mdtEpsg: localMdtDataset.projCrs,
    mdtResolutionM: round2(nativeResM),
    mdtIsNative: Boolean(localMdtDataset.nativeSource),
    mdtVerticalDatum: mdtMeta.verticalDatum || 'Não informado',
    mdtVerticalDatumDeclared: Boolean(mdtMeta.verticalDatumDeclared),
    params: volParams,
    originWgs84,
    buildings,
    heightClasses: buckets,
    summary,
    aggregations,
    auditReport,
    mapGeoJson: {type: 'FeatureCollection', features: mapFeatures},
    warnings,
    disclaimer: COTA_MDS_DISCLAIMER,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Constrói grupo Three.js em convenção direita unificada (+X Leste, +Y Cima, -Z Norte),
 * preservando furos internos e MultiPolygon, sem espelhamento Norte↔Sul.
 * Exagero visual escala apenas o eixo Y de visualização — jamais altera os metadados analíticos em userData.
 */
export function buildCotaMdsThreeGroup(params: {
  result: CotaMdsVolumetryResult;
  verticalExaggerationVisualOnly?: number;
}): THREE.Group {
  const {result} = params;
  const exag = Math.max(1, Math.min(5, params.verticalExaggerationVisualOnly ?? 1));
  const originUtm = wgs84ToSirgasUtm24S(result.originWgs84[0], result.originWgs84[1]);

  const group = new THREE.Group();
  group.name = 'geovix_cotamds_buildings';
  group.userData = {
    crs: 'EPSG:31984',
    verticalDatumMdt: result.mdtVerticalDatum,
    verticalCompatibility: result.auditReport.verticalCompatibility,
    visualExaggerationVisualOnly: exag,
    disclaimer: result.disclaimer,
    formula: 'altura_estimada_m = cotaMDS - cota_terreno_referencia_m',
  };

  const toShape = (rings: Position[][]): THREE.Shape | null => {
    if (!rings || rings.length === 0 || rings[0].length < 4) return null;
    const shape = new THREE.Shape();
    rings[0].forEach(([lng, lat], idx) => {
      const utm = wgs84ToSirgasUtm24S(lng, lat);
      const east = utm.easting - originUtm.easting;
      const north = utm.northing - originUtm.northing;
      // Sem sinal negativo em north: rotateX(-PI/2) mapeia (east, north, depth) -> (east, depth, -north)!
      if (idx === 0) shape.moveTo(east, north);
      else shape.lineTo(east, north);
    });
    for (let h = 1; h < rings.length; h += 1) {
      const holeRing = rings[h];
      if (!holeRing || holeRing.length < 4) continue;
      const hole = new THREE.Path();
      holeRing.forEach(([lng, lat], idx) => {
        const utm = wgs84ToSirgasUtm24S(lng, lat);
        const east = utm.easting - originUtm.easting;
        const north = utm.northing - originUtm.northing;
        if (idx === 0) hole.moveTo(east, north);
        else hole.lineTo(east, north);
      });
      shape.holes.push(hole);
    }
    return shape;
  };

  for (let i = 0; i < result.buildings.length; i += 1) {
    const rec = result.buildings[i];
    const feat = result.mapGeoJson.features[i];
    if (
      !feat?.geometry ||
      (rec.statusEstimativa !== 'exploratory' && rec.statusEstimativa !== 'technically-consistent') ||
      rec.alturaEstimadaM === null ||
      rec.alturaEstimadaM <= 0 ||
      rec.cotaTerrenoReferenciaM === null
    ) {
      continue;
    }

    const polyList =
      feat.geometry.type === 'Polygon' ? [feat.geometry.coordinates] : feat.geometry.coordinates;
    const baseY = rec.cotaTerrenoReferenciaM * exag;
    const heightY = rec.alturaEstimadaM * exag;
    const color = new THREE.Color(classifyHeightColor(rec));

    for (let p = 0; p < polyList.length; p += 1) {
      const shape = toShape(polyList[p]);
      if (!shape) continue;
      const geom = new THREE.ExtrudeGeometry(shape, {depth: heightY, bevelEnabled: false});
      geom.rotateX(-Math.PI / 2);
      geom.translate(0, baseY, 0);
      geom.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.75,
        metalness: 0.05,
        transparent: rec.statusEstimativa === 'exploratory',
        opacity: rec.statusEstimativa === 'exploratory' ? 0.85 : 0.95,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = polyList.length > 1 ? `bldg_${rec.featureId}_p${p}` : `bldg_${rec.featureId}`;
      mesh.userData = {
        featureId: rec.featureId,
        cotaMdsOriginalM: rec.cotaMdsOriginalM,
        cotaTerrenoReferenciaM: rec.cotaTerrenoReferenciaM,
        alturaEstimadaAnalyticalM: rec.alturaEstimadaM,
        absoluteTopAnalyticalM: rec.absoluteTopElevationM,
        volumeAproximadoM3: rec.volumeAproximadoM3,
        statusEstimativa: rec.statusEstimativa,
        compatibilidadeVertical: rec.compatibilidadeVertical,
      };
      group.add(mesh);
    }
  }

  return group;
}

export async function exportCotaMdsGlb(params: {
  result: CotaMdsVolumetryResult;
  verticalExaggerationVisualOnly?: number;
}): Promise<{blob: Blob; fileName: string; byteLength: number}> {
  // Por padrão 1,0× técnico no GLB para não distorcer altimetria
  const exag = params.verticalExaggerationVisualOnly ?? 1;
  const group = buildCotaMdsThreeGroup({result: params.result, verticalExaggerationVisualOnly: exag});
  try {
    const exporter = new GLTFExporter();
    const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        group,
        (output) => {
          if (output instanceof ArrayBuffer) resolve(output);
          else resolve(new TextEncoder().encode(JSON.stringify(output)).buffer as ArrayBuffer);
        },
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
        {binary: true},
      );
    });
    const blob = new Blob([arrayBuffer], {type: 'model/gltf-binary'});
    return {
      blob,
      fileName: `geovix_edificacoes_cotamds_mdt_${params.result.params.terrainRefMethod}.glb`,
      byteLength: arrayBuffer.byteLength,
    };
  } finally {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}

export function exportCotaMdsGeoJson(result: CotaMdsVolumetryResult): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: result.buildings.map((rec, idx) => ({
      type: 'Feature' as const,
      geometry: result.mapGeoJson.features[idx]?.geometry,
      properties: {
        id_edificacao: rec.featureId,
        fonte_vetorial: rec.sourceLayerName,
        fonte_mdt: result.mdtName,
        cota_mds_original_m: rec.cotaMdsOriginalM,
        mdt_min_m: rec.mdtMinM,
        mdt_max_m: rec.mdtMaxM,
        mdt_media_m: rec.mdtMeanM,
        mdt_mediana_m: rec.mdtMedianM,
        mdt_amplitude_m: rec.mdtAmplitudeM,
        mdt_cobertura_pct: rec.mdtCoveragePct,
        metodo_cota_referencia: rec.metodoCotaReferencia,
        cota_terreno_referencia_m: rec.cotaTerrenoReferenciaM,
        altura_estimada_m: rec.alturaEstimadaM,
        altitude_topo_absoluta_m: rec.absoluteTopElevationM,
        area_projecao_m2: rec.areaProjecaoM2,
        volume_aproximado_m3: rec.volumeAproximadoM3,
        compatibilidade_vertical: rec.compatibilidadeVertical,
        status_estimativa: rec.statusEstimativa,
        avisos_metodologicos: rec.avisosMetodologicos.join(' | '),
        aviso_geral: result.disclaimer,
      },
    })),
  };
}

export function exportCotaMdsJsonPayload(result: CotaMdsVolumetryResult) {
  return {
    generatedAt: result.computedAt,
    formula: 'altura_estimada_m = cotaMDS - cota_terreno_referencia_m',
    rejectedWrongFormula: 'MDT + cotaMDS (explicitamente rejeitada)',
    crs: 'EPSG:31984',
    auditReport: result.auditReport,
    summary: result.summary,
    heightClasses: result.heightClasses,
    aggregations: result.aggregations,
    warnings: result.warnings,
    disclaimer: result.disclaimer,
    buildings: result.buildings,
  };
}

function csvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val).replace(/\r?\n/g, ' ');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCotaMdsCsv(result: CotaMdsVolumetryResult): string {
  const header = [
    'id_edificacao',
    'fonte_vetorial',
    'fonte_mdt',
    'cota_mds_original_m',
    'metodo_cota_referencia',
    'cota_terreno_referencia_m',
    'mdt_min_m',
    'mdt_media_m',
    'mdt_mediana_m',
    'mdt_max_m',
    'mdt_cobertura_pct',
    'altura_estimada_m',
    'altitude_topo_absoluta_m',
    'area_projecao_m2',
    'volume_aproximado_m3',
    'compatibilidade_vertical',
    'status_estimativa',
    'avisos_metodologicos',
    'aviso_geral',
  ].join(';');

  const lines = result.buildings.map((rec) =>
    [
      rec.featureId,
      rec.sourceLayerName,
      result.mdtName,
      rec.cotaMdsOriginalM !== null ? rec.cotaMdsOriginalM.toFixed(2) : '',
      rec.metodoCotaReferencia,
      rec.cotaTerrenoReferenciaM !== null ? rec.cotaTerrenoReferenciaM.toFixed(2) : '',
      rec.mdtMinM !== null ? rec.mdtMinM.toFixed(2) : '',
      rec.mdtMeanM !== null ? rec.mdtMeanM.toFixed(2) : '',
      rec.mdtMedianM !== null ? rec.mdtMedianM.toFixed(2) : '',
      rec.mdtMaxM !== null ? rec.mdtMaxM.toFixed(2) : '',
      rec.mdtCoveragePct.toFixed(1),
      rec.alturaEstimadaM !== null ? rec.alturaEstimadaM.toFixed(2) : '',
      rec.absoluteTopElevationM !== null ? rec.absoluteTopElevationM.toFixed(2) : '',
      rec.areaProjecaoM2.toFixed(2),
      rec.volumeAproximadoM3 !== null ? rec.volumeAproximadoM3.toFixed(2) : '',
      rec.compatibilidadeVertical,
      rec.statusEstimativa,
      rec.avisosMetodologicos.join(' | '),
      result.disclaimer,
    ]
      .map(csvCell)
      .join(';'),
  );

  return [header, ...lines].join('\n');
}
