import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import {PMV_URBAN_CAPACITY_ENDPOINTS} from '../constants/urbanParameters';
import {importInstitutionalBuildingsFile} from '../services/urbanCapacityLoader';
import {
  fetchArcGisLayerMetadata,
  isAbortError,
  queryArcGisLayerWithPagination,
} from '../services/vitoriaArcgis';
import type {
  BdgisInstitutionalFutureConfig,
  DemSourceConfig,
  RealBuildingCollectionSummary,
  RealBuildingDataset,
  RealBuildingDisplaySettings,
  RealBuildingFieldMapping,
  RealBuildingHeightOrigin,
  RealBuildingHeightUnit,
  RealBuildingLotMatch,
  RealBuildingRecord,
  RealBuildingSourceKind,
  RealBuildingSourceMetadata,
} from '../types/geoarch';
import {
  collectBuildingTerrainSamplePoints,
  parseStrictCotaMdsMeters,
} from './buildingVolumetry';
import {wgs84ToSirgasUtm24S} from './crs';
import {
  sampleLocalMdtElevationWgs84,
  type LocalMdtRuntimeDataset,
} from './localMdtRaster';
import {ByteBudgetLruCache} from './perfCacheManager';

export const DEFAULT_REAL_BUILDING_FIELD_MAPPING: RealBuildingFieldMapping = {
  idField: '',
  cadastralLotCodeField: '',
  heightField: '',
  floorsField: '',
  baseElevationField: '',
  cotaMdsField: '',
  useField: '',
  heightUnit: 'm',
};

export const DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS: RealBuildingDisplaySettings = {
  viewMode: '3d',
  visible: true,
  opacity: 0.85,
  colorBy: 'height-origin',
  supportOnLocalMdt: true,
  estimateFromFloors: false,
  assumedFloorHeightM: 3.0,
  showVisualHypothesisForMissingHeight: false,
  visualHypothesisHeightM: 6.0,
};

export const DEFAULT_BDGIS_FUTURE_CONFIG: BdgisInstitutionalFutureConfig = {
  apiBaseUrl: '',
  layerEndpointPath: '/api/v1/bdgis/edificacoes',
  authScheme: 'windows-proxy-kerberos',
  readOnlyConfirmed: true,
  notes: '',
};

export const HEIGHT_ORIGIN_LABELS: Record<RealBuildingHeightOrigin, string> = {
  measured: 'Altura medida',
  'derived-cotamds-mdt': 'Altura derivada (cotaMDS − MDT local)',
  'derived-cotamds-dem': 'Altura derivada (cotaMDS − DEM externo)',
  'estimated-floors': 'Altura estimada por pavimentos',
  'visual-hypothesis': 'Hipótese visual (não cadastrada)',
  unknown: 'Altura desconhecida (mantida em 2D)',
};

export const HEIGHT_ORIGIN_COLORS: Record<RealBuildingHeightOrigin, string> = {
  measured: '#0f766e', // teal-700
  'derived-cotamds-mdt': '#0369a1', // sky-700
  'derived-cotamds-dem': '#d97706', // amber-600
  'estimated-floors': '#7c3aed', // violet-600
  'visual-hypothesis': '#94a3b8', // slate-400
  unknown: '#cbd5e1', // slate-300
};

export const SOURCE_KIND_LABELS: Record<RealBuildingSourceKind, string> = {
  'pmv-public': 'Fonte A — Dados Abertos PMV (ID 20)',
  'local-file': 'Fonte B — Importação local (sessão)',
  'bdgis-institutional': 'Fonte C — BDGIS institucional (futuro)',
};

export const REAL_BUILDING_AREA_DISCLAIMER =
  'Projeção horizontal (EPSG:31984) NÃO equivale à área construída total nem à área computável. Nenhum potencial construtivo residual é calculado sem área computável validada.';

// Cache LRU em memória para recortes ArcGIS REST (evita recarregar o mesmo recorte ao alternar abas)
interface CachedPmvBuildingsResult {
  rawFeatures: Feature<Geometry>[];
  availableFields: string[];
  sourceMetadata: RealBuildingSourceMetadata;
  truncatedByLimit: boolean;
  warnings: string[];
  fetchedAt: string;
  crsLabel: string;
}

const PMV_BUILDINGS_CACHE = new ByteBudgetLruCache<CachedPmvBuildingsResult>(
  'pmv-real-buildings',
  12,
  18 * 1024 * 1024,
);

export function clearRealBuildingsCache(): void {
  PMV_BUILDINGS_CACHE.clear();
}

export function getRealBuildingsCacheStats() {
  return PMV_BUILDINGS_CACHE.getStats();
}

function roundBboxCoord(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function buildRealBuildingsScopeKey(
  bbox: [number, number, number, number],
  hasStudyArea: boolean,
): string {
  return `pmv-b20:${bbox.map(roundBboxCoord).join(',')}:sa=${hasStudyArea ? 1 : 0}`;
}

export function extractFieldsFromFeatures(features: Feature<Geometry>[]): string[] {
  const seen = new Set<string>();
  const sampleLimit = Math.min(features.length, 300);
  for (let i = 0; i < sampleLimit; i += 1) {
    const props = (features[i]?.properties ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(props)) {
      if (!k.startsWith('_geoarch_') && !k.startsWith('_rb_')) {
        seen.add(k);
      }
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/**
 * Sugere mapeamento de campos APENAS com base nos campos efetivamente presentes nos metadados.
 * Para arquivos locais, NÃO presume nomes de atributos (retorna vazio para configuração explícita).
 */
export function suggestRealBuildingFieldMapping(
  availableFields: string[],
  sourceKind: RealBuildingSourceKind,
): RealBuildingFieldMapping {
  if (sourceKind !== 'pmv-public') {
    return {...DEFAULT_REAL_BUILDING_FIELD_MAPPING};
  }
  const has = (name: string) => availableFields.includes(name);
  return {
    idField: has('OBJECTID') ? 'OBJECTID' : has('objectid') ? 'objectid' : '',
    cadastralLotCodeField: '',
    heightField: '',
    floorsField: '',
    baseElevationField: '',
    cotaMdsField: has('cotaMDS') ? 'cotaMDS' : has('cota_mds') ? 'cota_mds' : '',
    useField: '',
    heightUnit: 'm',
  };
}

/** Converte valor numérico bruto de altura para metros respeitando a unidade explícita. */
export function convertHeightUnitToMeters(
  value: number,
  unit: RealBuildingHeightUnit,
): number {
  if (unit === 'cm') return value / 100;
  if (unit === 'ft') return value * 0.3048;
  return value;
}

/** Parsing estrito de valor numérico (rejeita null, vazio, NaN, texto inválido, infinitos). */
export function parseStrictPositiveNumber(
  raw: unknown,
  options?: {min?: number; max?: number; allowZero?: boolean},
): number | null {
  if (raw === null || raw === undefined) return null;
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || /^(null|nan|undefined|sem\s*dado|n\/a|-)$/i.test(trimmed)) {
      return null;
    }
    const normalized = trimmed.replace(',', '.');
    if (!/^[-+]?\d+(?:\.\d+)?$/.test(normalized)) {
      return null;
    }
    num = Number.parseFloat(normalized);
  } else {
    return null;
  }
  if (!Number.isFinite(num)) return null;
  const allowZero = options?.allowZero ?? false;
  if (allowZero ? num < 0 : num <= 0) return null;
  if (options?.min !== undefined && num < options.min) return null;
  if (options?.max !== undefined && num > options.max) return null;
  return num;
}

export function parseStrictElevationMeters(raw: unknown): number | null {
  return parseStrictCotaMdsMeters(raw);
}

export function parseStrictFloorsCount(raw: unknown): number | null {
  const n = parseStrictPositiveNumber(raw, {min: 1, max: 200});
  if (n === null) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Calcula área horizontal de um anel fechado em EPSG:31984 (fórmula de Gauss / shoelace em metros).
 */
function computeRingAreaUtm24S(ring: Position[]): number {
  if (!ring || ring.length < 4) return 0;
  let sum = 0;
  let prev = wgs84ToSirgasUtm24S(ring[0][0], ring[0][1]);
  const x0 = prev.easting;
  const y0 = prev.northing;
  for (let i = 1; i < ring.length; i += 1) {
    const cur = wgs84ToSirgasUtm24S(ring[i][0], ring[i][1]);
    sum += (prev.easting - x0) * (cur.northing - y0) - (cur.easting - x0) * (prev.northing - y0);
    prev = cur;
  }
  return Math.abs(sum) / 2;
}

export function computePolygonAreaEpsg31984(geom: Polygon | MultiPolygon): number {
  if (geom.type === 'Polygon') {
    if (!geom.coordinates.length) return 0;
    let area = computeRingAreaUtm24S(geom.coordinates[0]);
    for (let h = 1; h < geom.coordinates.length; h += 1) {
      area -= computeRingAreaUtm24S(geom.coordinates[h]);
    }
    return Math.max(0, area);
  }
  let total = 0;
  for (const poly of geom.coordinates) {
    if (!poly.length) continue;
    let area = computeRingAreaUtm24S(poly[0]);
    for (let h = 1; h < poly.length; h += 1) {
      area -= computeRingAreaUtm24S(poly[h]);
    }
    total += Math.max(0, area);
  }
  return total;
}

function isValidRing(ring: Position[]): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pt of ring) {
    if (
      !Array.isArray(pt) ||
      pt.length < 2 ||
      typeof pt[0] !== 'number' ||
      typeof pt[1] !== 'number' ||
      !Number.isFinite(pt[0]) ||
      !Number.isFinite(pt[1])
    ) {
      return false;
    }
  }
  return true;
}

export function validateBuildingGeometry(
  geom: Geometry | null | undefined,
): {valid: true; type: 'Polygon' | 'MultiPolygon'} | {valid: false; reason: 'unsupported' | 'invalid'} {
  if (!geom) return {valid: false, reason: 'invalid'};
  if (geom.type === 'Polygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      return {valid: false, reason: 'invalid'};
    }
    if (!isValidRing(geom.coordinates[0])) return {valid: false, reason: 'invalid'};
    return {valid: true, type: 'Polygon'};
  }
  if (geom.type === 'MultiPolygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      return {valid: false, reason: 'invalid'};
    }
    const anyValid = geom.coordinates.some((poly) => Array.isArray(poly) && poly.length > 0 && isValidRing(poly[0]));
    if (!anyValid) return {valid: false, reason: 'invalid'};
    return {valid: true, type: 'MultiPolygon'};
  }
  return {valid: false, reason: 'unsupported'};
}

/**
 * Fonte A — Consulta metadados reais e depois carrega recorte paginado de Edificações (DadosAbertos ID 20).
 */
export async function fetchPmvBuildingsArcGis(params: {
  bbox: [number, number, number, number];
  studyFeature?: Feature<Polygon | MultiPolygon> | null;
  maxFeaturesSafetyCap?: number;
  signal?: AbortSignal;
  bypassCache?: boolean;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<CachedPmvBuildingsResult> {
  const {
    bbox,
    studyFeature = null,
    maxFeaturesSafetyCap = 12000,
    signal,
    bypassCache = false,
    onProgress,
  } = params;

  const cacheKey = buildRealBuildingsScopeKey(bbox, Boolean(studyFeature));
  if (!bypassCache) {
    const cached = PMV_BUILDINGS_CACHE.get(cacheKey);
    if (cached) {
      onProgress?.('Edificações públicas PMV recuperadas do cache da sessão.', 100);
      return cached;
    }
  }

  const serviceUrl = PMV_URBAN_CAPACITY_ENDPOINTS.dadosAbertosBase;
  const layerId = PMV_URBAN_CAPACITY_ENDPOINTS.layers.buildings.layerId;

  onProgress?.('Consultando metadados e campos reais de DadosAbertos/20...', 10);
  const meta = await fetchArcGisLayerMetadata(serviceUrl, layerId, 'DadosAbertos', signal);

  const metaFields = (meta.fields ?? []).map((f) => ({
    name: f.name,
    type: f.type,
    alias: f.alias,
  }));

  const warnings: string[] = [];
  if (metaFields.length === 0) {
    warnings.push(
      'O serviço REST não retornou lista de campos nos metadados; os atributos serão inferidos a partir das feições recebidas.',
    );
  }

  onProgress?.(`Carregando edificações de "${meta.name}" no recorte atual...`, 20);
  const queryRes = await queryArcGisLayerWithPagination({
    serviceUrl,
    serviceId: 'DadosAbertos',
    layerId,
    bbox,
    studyFeature,
    maxFeaturesSafetyCap,
    signal,
    onProgress: (p) => {
      const ratio = p.totalCount && p.totalCount > 0 ? Math.min(1, p.fetchedCount / p.totalCount) : 0.45;
      onProgress?.(
        `Paginação PMV ID 20: ${p.fetchedCount}${p.totalCount !== null ? `/${p.totalCount}` : ''} feições`,
        Math.min(96, Math.round(20 + ratio * 75)),
      );
    },
  });

  if (signal?.aborted) {
    throw new DOMException('Carregamento de edificações cancelado pelo usuário.', 'AbortError');
  }

  const rawFeatures = queryRes.data.features;
  const discoveredFields = Array.from(
    new Set([
      ...metaFields.map((f) => f.name),
      ...extractFieldsFromFeatures(rawFeatures),
    ]),
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  if (queryRes.truncatedByLimit) {
    warnings.push(
      `A consulta atingiu o limite de segurança (${maxFeaturesSafetyCap} feições). Aproxime o mapa ou desenhe uma Área de Estudo menor para cobertura integral.`,
    );
  }

  const hasCotaMds = discoveredFields.some((f) => /^cota_?mds$/i.test(f));
  const hasHeight = discoveredFields.some((f) => /^(altura|height|alt_edif|alt_med)/i.test(f));
  const hasFloors = discoveredFields.some((f) => /^(pavimentos|num_pav|n_pav|floors|levels)/i.test(f));
  if (hasCotaMds && !hasHeight) {
    warnings.push(
      'Base pública PMV (ID 20) possui cotaMDS (altitude absoluta do topo), mas não informa altura relativa direta nem número de pavimentos. cotaMDS nunca é usada diretamente como altura.',
    );
  }
  if (!hasFloors) {
    warnings.push(
      'Número de pavimentos ausente na base pública PMV ID 20 — mantido como não documentado.',
    );
  }
  warnings.push(
    'Base pública sem área construída computável oficial. Não utilize projeção horizontal como área computável ou potencial residual.',
  );

  const fetchedAt = new Date().toISOString();
  const sourceMetadata: RealBuildingSourceMetadata = {
    serviceUrl,
    layerId,
    layerName: meta.name || 'Edificações (PMV)',
    geometryType: meta.geometryType || null,
    spatialReferenceWkid: meta.spatialReferenceWkid ?? null,
    maxRecordCount: meta.maxRecordCount ?? null,
    supportsPagination: Boolean(meta.supportsPagination),
    copyrightText: meta.copyrightText ?? null,
    description: meta.description ?? null,
    fields: metaFields,
    loadedAt: fetchedAt,
  };

  const result: CachedPmvBuildingsResult = {
    rawFeatures,
    availableFields: discoveredFields,
    sourceMetadata,
    truncatedByLimit: Boolean(queryRes.truncatedByLimit),
    warnings,
    fetchedAt,
    crsLabel:
      meta.spatialReferenceWkid && meta.spatialReferenceWkid !== 4326
        ? `EPSG:${meta.spatialReferenceWkid} → EPSG:4326`
        : 'EPSG:4326',
  };

  // Estimativa leve de memória em bytes (JSON ~240 bytes/feição em média + campos)
  const approxBytes = Math.max(4096, rawFeatures.length * 480);
  PMV_BUILDINGS_CACHE.set(cacheKey, result, approxBytes);
  onProgress?.(`${rawFeatures.length} edificações públicas carregadas.`, 100);
  return result;
}

/**
 * Fonte B — Importa arquivo local (GeoJSON, Shapefile .zip, GeoPackage .gpkg)
 * reutilizando os decodificadores e reprojetores reais de urbanCapacityLoader.ts.
 * NÃO presume nomes de campos — inicia com mapeamento vazio para configuração explícita.
 */
export async function importLocalRealBuildingsFile(file: File): Promise<{
  sourceLabel: string;
  crsLabel: string;
  rawFeatures: Feature<Geometry>[];
  availableFields: string[];
  warnings: string[];
  fetchedAt: string;
}> {
  const imported = await importInstitutionalBuildingsFile(file);
  const rawFeatures = imported.featureCollection.features;
  const availableFields = extractFieldsFromFeatures(rawFeatures);
  const warnings = [
    ...imported.warnings,
    'Nenhum nome de atributo foi presumido automaticamente. Configure os campos desejados no painel antes de interpretar alturas, pavimentos ou cotas.',
  ];
  return {
    sourceLabel: imported.label.replace(/^BDGIS\s*/i, 'Arquivo local '),
    crsLabel: imported.crs,
    rawFeatures,
    availableFields,
    warnings,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Fonte C — Valida configuração futura de serviço institucional BDGIS.
 * Bloqueia explicitamente tentativas de acesso direto a SQL Server pelo navegador.
 */
export function validateBdgisFutureConfig(cfg: BdgisInstitutionalFutureConfig): {
  valid: boolean;
  message: string;
  warnings: string[];
} {
  const warnings: string[] = [];
  const rawUrl = cfg.apiBaseUrl.trim();
  if (!rawUrl) {
    return {
      valid: false,
      message: 'Informe a URL HTTPS futura da API institucional (ex.: https://api-bdgis.orgao.gov.br).',
      warnings,
    };
  }
  if (/sqlserver|mssql|tds:|tcp:|:1433\b|jdbc:/i.test(rawUrl)) {
    return {
      valid: false,
      message:
        'Acesso direto ao SQL Server pelo navegador é bloqueado por segurança. Utilize uma API HTTPS intermediária somente leitura autorizada pela TI.',
      warnings,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      valid: false,
      message: 'URL institucional inválida. Use o formato https://servidor-institucional.',
      warnings,
    };
  }
  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      message: 'A integração futura com o BDGIS exige protocolo HTTPS.',
      warnings,
    };
  }
  if (!cfg.readOnlyConfirmed) {
    warnings.push('Confirme que a futura API institucional operará exclusivamente em modo somente leitura.');
  }
  return {
    valid: true,
    message:
      'Configuração futura validada estruturalmente (nenhuma chamada de rede realizada — aguardando publicação pela TI).',
    warnings,
  };
}

function getBbox(feat: Feature<Polygon | MultiPolygon>): [number, number, number, number] | null {
  try {
    const b = turf.bbox(feat);
    if (b.length >= 4 && b.slice(0, 4).every(Number.isFinite)) {
      return [b[0], b[1], b[2], b[3]];
    }
    return null;
  } catch {
    return null;
  }
}

function bboxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function extractLotMeta(lotFeat: Feature<Geometry>, fallbackIndex: number): {
  lotId: string;
  cadastralCode: string | null;
} {
  const props = (lotFeat.properties ?? {}) as Record<string, unknown>;
  const lotId = String(
    props._urban_lot_id ??
      props.lotId ??
      props.OBJECTID ??
      props.objectid ??
      props.FID ??
      lotFeat.id ??
      `LOT-${fallbackIndex + 1}`,
  ).trim();
  const rawCode =
    props.inscricao ??
    props.inscricaoImobiliaria ??
    props.insc_imob ??
    props.inscricao_imobiliaria ??
    props.cadastralCode ??
    props.INSCRICAO ??
    null;
  const cadastralCode =
    rawCode !== null && rawCode !== undefined && String(rawCode).trim() !== ''
      ? String(rawCode).trim()
      : null;
  return {lotId, cadastralCode};
}

interface PreparedLot {
  feature: Feature<Polygon | MultiPolygon>;
  bbox: [number, number, number, number];
  areaM2: number;
  lotId: string;
  cadastralCode: string | null;
}

function prepareLots(lotFeatures: Feature<Geometry>[]): PreparedLot[] {
  const out: PreparedLot[] = [];
  for (let i = 0; i < lotFeatures.length; i += 1) {
    const f = lotFeatures[i];
    const check = validateBuildingGeometry(f.geometry);
    if (!check.valid) continue;
    const polyFeat = f as Feature<Polygon | MultiPolygon>;
    const bbox = getBbox(polyFeat);
    if (!bbox) continue;
    const areaM2 = computePolygonAreaEpsg31984(polyFeat.geometry);
    if (areaM2 <= 0) continue;
    const {lotId, cadastralCode} = extractLotMeta(f, i);
    out.push({feature: polyFeat, bbox, areaM2, lotId, cadastralCode});
  }
  return out;
}

/**
 * Calcula associação espacial edificação × lote com suporte a interseções parciais e múltiplos lotes.
 * Áreas métricas calculadas em EPSG:31984.
 */
export function associateBuildingWithLots(
  buildingFeature: Feature<Polygon | MultiPolygon>,
  buildingAreaM2: number,
  preparedLots: PreparedLot[],
): RealBuildingLotMatch[] {
  if (preparedLots.length === 0 || buildingAreaM2 <= 0) return [];
  const bBbox = getBbox(buildingFeature);
  if (!bBbox) return [];

  const matches: RealBuildingLotMatch[] = [];
  for (const lot of preparedLots) {
    if (!bboxesOverlap(bBbox, lot.bbox)) continue;
    let inter: Feature<Polygon | MultiPolygon> | null = null;
    try {
      inter = turf.intersect(
        turf.featureCollection([buildingFeature, lot.feature]),
      ) as Feature<Polygon | MultiPolygon> | null;
    } catch {
      // Ignora eventual erro topológico pontual sem travar o lote inteiro
      continue;
    }
    if (!inter || !inter.geometry) continue;
    const interArea = computePolygonAreaEpsg31984(inter.geometry);
    // Descarta apenas ruído de encosto de borda (< 0,25 m²)
    if (interArea < 0.25) continue;
    matches.push({
      lotId: lot.lotId,
      cadastralCode: lot.cadastralCode,
      intersectionAreaM2: Number(interArea.toFixed(2)),
      overlapPctOfBuilding: Number(Math.min(100, (interArea / buildingAreaM2) * 100).toFixed(1)),
      overlapPctOfLot: Number(Math.min(100, (interArea / lot.areaM2) * 100).toFixed(1)),
      isPrimary: false,
    });
  }

  matches.sort((a, b) => b.intersectionAreaM2 - a.intersectionAreaM2);
  if (matches.length > 0) {
    matches[0].isPrimary = true;
  }
  return matches;
}

/**
 * Constrói o dataset estruturado de Edificações Reais com rastreabilidade,
 * classificação estrita de origem da altura, apoio opcional no MDT local (sem misturar DEM externo)
 * e associação espacial com lotes cadastrados.
 */
export function buildRealBuildingsDataset(params: {
  id?: string;
  sourceKind: RealBuildingSourceKind;
  sourceLabel: string;
  crsLabel: string;
  rawFeatures: Feature<Geometry>[];
  availableFields: string[];
  mapping: RealBuildingFieldMapping;
  displaySettings: RealBuildingDisplaySettings;
  lotFeatures?: Feature<Geometry>[];
  localMdtDataset?: LocalMdtRuntimeDataset | null;
  activeDemSource?: DemSourceConfig | null;
  externalGroundElevationsByIndex?: (number | null)[];
  sourceMetadata?: RealBuildingSourceMetadata | null;
  truncatedByLimit?: boolean;
  warnings?: string[];
  fetchedAt?: string;
}): RealBuildingDataset {
  const {
    sourceKind,
    sourceLabel,
    crsLabel,
    rawFeatures,
    availableFields,
    mapping,
    displaySettings,
    lotFeatures = [],
    localMdtDataset = null,
    activeDemSource = null,
    externalGroundElevationsByIndex,
    sourceMetadata = null,
    truncatedByLimit = false,
    warnings: initialWarnings = [],
    fetchedAt = new Date().toISOString(),
  } = params;

  const warnings = [...initialWarnings];
  const preparedLots = prepareLots(lotFeatures);

  const hasLocalMdt = Boolean(localMdtDataset && displaySettings.supportOnLocalMdt);
  const localMdtMeta = localMdtDataset?.metadata ?? null;
  const verticalDatum = hasLocalMdt && localMdtMeta
    ? localMdtMeta.verticalDatum || 'Não informado no GeoTIFF (não presumido)'
    : activeDemSource && activeDemSource.enabled
      ? activeDemSource.verticalDatum
      : 'Não informado';
  const verticalDatumDeclared = hasLocalMdt && localMdtMeta
    ? Boolean(localMdtMeta.verticalDatumDeclared)
    : false;

  const heightOriginCounts: Record<RealBuildingHeightOrigin, number> = {
    measured: 0,
    'derived-cotamds-mdt': 0,
    'derived-cotamds-dem': 0,
    'estimated-floors': 0,
    'visual-hypothesis': 0,
    unknown: 0,
  };

  let polygonCount = 0;
  let multiPolygonCount = 0;
  let invalidGeometryCount = 0;
  let unsupportedGeometryCount = 0;
  let withBaseElevationCount = 0;
  let withFloorsDocumentedCount = 0;
  let withLotMatchCount = 0;
  let multiLotCount = 0;
  let unmatchedLotCount = 0;
  let totalFootprintAreaM2 = 0;

  const records: RealBuildingRecord[] = [];
  const mapFeatures: Feature<Polygon | MultiPolygon>[] = [];

  for (let i = 0; i < rawFeatures.length; i += 1) {
    const feat = rawFeatures[i];
    const geomCheck = validateBuildingGeometry(feat?.geometry);
    if (!geomCheck.valid) {
      if (geomCheck.reason === 'unsupported') unsupportedGeometryCount += 1;
      else invalidGeometryCount += 1;
      continue;
    }

    const polyFeat = feat as Feature<Polygon | MultiPolygon>;
    const areaM2 = computePolygonAreaEpsg31984(polyFeat.geometry);
    if (!Number.isFinite(areaM2) || areaM2 <= 0) {
      invalidGeometryCount += 1;
      continue;
    }

    if (geomCheck.type === 'Polygon') polygonCount += 1;
    else multiPolygonCount += 1;
    totalFootprintAreaM2 += areaM2;

    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const rawId =
      mapping.idField && props[mapping.idField] !== undefined && props[mapping.idField] !== null
        ? String(props[mapping.idField]).trim()
        : '';
    const featureId = rawId || String(feat.id ?? props.OBJECTID ?? props.FID ?? `EDIF-${i + 1}`).trim();

    const cadastralCode =
      mapping.cadastralLotCodeField && props[mapping.cadastralLotCodeField] != null
        ? String(props[mapping.cadastralLotCodeField]).trim() || null
        : null;

    const useLabel =
      mapping.useField && props[mapping.useField] != null
        ? String(props[mapping.useField]).trim() || null
        : null;

    const floors = mapping.floorsField ? parseStrictFloorsCount(props[mapping.floorsField]) : null;
    const floorsDocumented = floors !== null;
    if (floorsDocumented) withFloorsDocumentedCount += 1;

    const cotaMdsM = mapping.cotaMdsField ? parseStrictCotaMdsMeters(props[mapping.cotaMdsField]) : null;
    const attrBaseElevM = mapping.baseElevationField
      ? parseStrictElevationMeters(props[mapping.baseElevationField])
      : null;

    // Amostragem altimétrica da base: PRIORIDADE para atributo mapeado ou MDT local (sem misturar automaticamente DEM externo!)
    let baseElevationM: number | null = attrBaseElevM;
    let usesLocalMdt = false;
    let elevationSourceLabel: string | null =
      attrBaseElevM !== null ? `Atributo "${mapping.baseElevationField}"` : null;

    let sampledLocalMdtMean: number | null = null;
    if (hasLocalMdt && localMdtDataset) {
      const pts = collectBuildingTerrainSamplePoints(polyFeat);
      const valid: number[] = [];
      for (const [lng, lat] of pts) {
        const z = sampleLocalMdtElevationWgs84(localMdtDataset, lng, lat);
        if (z !== null && Number.isFinite(z)) valid.push(z);
      }
      if (valid.length > 0) {
        sampledLocalMdtMean = Number(
          (valid.reduce((acc, v) => acc + v, 0) / valid.length).toFixed(2),
        );
        if (baseElevationM === null) {
          baseElevationM = sampledLocalMdtMean;
          usesLocalMdt = true;
          elevationSourceLabel = `MDT local (${localMdtDataset.metadata.fileName})`;
        }
      }
    }

    const externalDemElev =
      !hasLocalMdt &&
      externalGroundElevationsByIndex &&
      typeof externalGroundElevationsByIndex[i] === 'number' &&
      Number.isFinite(externalGroundElevationsByIndex[i])
        ? Number(externalGroundElevationsByIndex[i]!.toFixed(2))
        : null;

    // Resolução estrita da altura e sua origem (nunca inventa valores!)
    const qualityNotes: string[] = [];
    let heightM: number | null = null;
    let heightOrigin: RealBuildingHeightOrigin = 'unknown';
    let rawHeightValue: number | string | null = null;

    const rawH = mapping.heightField ? props[mapping.heightField] : undefined;
    if (mapping.heightField && rawH !== undefined && rawH !== null && String(rawH).trim() !== '') {
      rawHeightValue = typeof rawH === 'number' || typeof rawH === 'string' ? rawH : String(rawH);
      const parsedH = parseStrictPositiveNumber(rawH);
      if (parsedH !== null) {
        const converted = convertHeightUnitToMeters(parsedH, mapping.heightUnit);
        if (converted >= 0.1 && converted <= 600) {
          heightM = Number(converted.toFixed(2));
          heightOrigin = 'measured';
        } else {
          qualityNotes.push(`Valor de altura fora da faixa física aceita (0,1–600 m) após conversão (${mapping.heightUnit}).`);
        }
      } else {
        qualityNotes.push(`Altura "${String(rawH)}" inválida, nula ou negativa — não utilizada.`);
      }
    }

    if (heightM === null && cotaMdsM !== null) {
      if (sampledLocalMdtMean !== null) {
        const diff = cotaMdsM - sampledLocalMdtMean;
        if (diff > 0) {
          heightM = Number(diff.toFixed(2));
          heightOrigin = 'derived-cotamds-mdt';
          rawHeightValue = cotaMdsM;
          if (!verticalDatumDeclared) {
            qualityNotes.push(
              'Datum vertical do GeoTIFF municipal não declarado — compatibilidade vertical com cotaMDS não presumida.',
            );
          }
        } else {
          qualityNotes.push(
            `Inconsistência: cotaMDS (${cotaMdsM.toFixed(2)} m) ≤ MDT local (${sampledLocalMdtMean.toFixed(2)} m). Edificação mantida em 2D.`,
          );
        }
      } else if (attrBaseElevM !== null) {
        const diff = cotaMdsM - attrBaseElevM;
        if (diff > 0) {
          heightM = Number(diff.toFixed(2));
          heightOrigin = 'derived-cotamds-mdt';
          rawHeightValue = cotaMdsM;
        } else {
          qualityNotes.push(
            `Inconsistência: cotaMDS (${cotaMdsM.toFixed(2)} m) ≤ cota de base (${attrBaseElevM.toFixed(2)} m).`,
          );
        }
      } else if (externalDemElev !== null) {
        const diff = cotaMdsM - externalDemElev;
        if (diff > 0) {
          heightM = Number(diff.toFixed(2));
          heightOrigin = 'derived-cotamds-dem';
          rawHeightValue = cotaMdsM;
          qualityNotes.push(
            'Altura derivada usando DEM externo (referencial vertical não confirmado; não misturado ao MDT municipal).',
          );
        } else {
          qualityNotes.push(
            `Inconsistência: cotaMDS (${cotaMdsM.toFixed(2)} m) ≤ DEM externo (${externalDemElev.toFixed(2)} m).`,
          );
        }
      } else {
        qualityNotes.push(
          'cotaMDS disponível, porém sem cota de base confiável (MDT local ou atributo mapeado). cotaMDS nunca é usada diretamente como altura.',
        );
      }
    }

    if (
      heightM === null &&
      floorsDocumented &&
      floors !== null &&
      displaySettings.estimateFromFloors &&
      displaySettings.assumedFloorHeightM > 0
    ) {
      heightM = Number((floors * displaySettings.assumedFloorHeightM).toFixed(2));
      heightOrigin = 'estimated-floors';
      qualityNotes.push(
        `Altura estimada multiplicando ${floors} pav. × ${displaySettings.assumedFloorHeightM.toFixed(2)} m (hipótese de pé-direito).`,
      );
    }

    if (
      heightM === null &&
      displaySettings.showVisualHypothesisForMissingHeight &&
      displaySettings.visualHypothesisHeightM > 0
    ) {
      heightM = Number(displaySettings.visualHypothesisHeightM.toFixed(2));
      heightOrigin = 'visual-hypothesis';
      qualityNotes.push(
        `Sem altura válida; extrusão de ${heightM.toFixed(2)} m aplicada apenas como hipótese visual.`,
      );
    }

    if (heightOrigin === 'unknown') {
      qualityNotes.push('Sem altura válida documentada — mantida em representação 2D.');
    }

    heightOriginCounts[heightOrigin] += 1;

    if (baseElevationM !== null) withBaseElevationCount += 1;

    const topElevationM =
      cotaMdsM !== null && heightOrigin !== 'visual-hypothesis'
        ? Number(cotaMdsM.toFixed(2))
        : baseElevationM !== null && heightM !== null && heightOrigin !== 'visual-hypothesis'
          ? Number((baseElevationM + heightM).toFixed(2))
          : null;

    // Associação espacial edificação × lote
    const lotMatches = associateBuildingWithLots(polyFeat, areaM2, preparedLots);
    const isMultiLot = lotMatches.length > 1;
    if (lotMatches.length > 0) withLotMatchCount += 1;
    else if (preparedLots.length > 0) unmatchedLotCount += 1;
    if (isMultiLot) multiLotCount += 1;
    if (isMultiLot) {
      qualityNotes.push(
        `Interseção com ${lotMatches.length} lotes cadastrados (verificar frações e vínculo cadastral).`,
      );
    }

    const qualityLevel: RealBuildingRecord['qualityLevel'] =
      heightOrigin === 'measured' || (heightOrigin === 'derived-cotamds-mdt' && verticalDatumDeclared)
        ? 'high'
        : heightOrigin === 'unknown' || heightOrigin === 'visual-hypothesis'
          ? 'insufficient'
          : 'partial';

    const record: RealBuildingRecord = {
      featureId,
      sourceKind,
      sourceLayerName: sourceMetadata?.layerName ?? sourceLabel,
      crs: crsLabel,
      geometryType: geomCheck.type,
      footprintAreaM2: Number(areaM2.toFixed(2)),
      heightM,
      heightOrigin,
      heightOriginLabel: HEIGHT_ORIGIN_LABELS[heightOrigin],
      rawHeightValue,
      floors,
      floorsDocumented,
      baseElevationM,
      topElevationM,
      cotaMdsM,
      verticalDatum,
      verticalDatumDeclared,
      usesLocalMdt,
      elevationSourceLabel,
      cadastralCode,
      useLabel,
      lotMatches,
      isMultiLot,
      qualityLevel,
      qualityNotes,
      attributes: {...props},
    };
    records.push(record);

    // Propriedades leves para renderização incremental no MapLibre (clamp visual >= 0 apenas no mapa!)
    const visualBaseM = baseElevationM !== null ? Math.max(0, baseElevationM) : 0;
    const has3d = heightM !== null && heightM > 0;
    const visualTopM = has3d ? visualBaseM + heightM! : visualBaseM;
    const color =
      displaySettings.colorBy === 'source'
        ? sourceKind === 'pmv-public'
          ? '#0284c7'
          : sourceKind === 'local-file'
            ? '#7c3aed'
            : '#0f766e'
        : HEIGHT_ORIGIN_COLORS[heightOrigin];

    mapFeatures.push({
      type: 'Feature',
      geometry: polyFeat.geometry,
      properties: {
        _rb_id: featureId,
        _rb_color: color,
        _rb_base_m: Number(visualBaseM.toFixed(2)),
        _rb_top_m: Number(visualTopM.toFixed(2)),
        _rb_height_m: has3d ? heightM : 0,
        _rb_has_3d: has3d,
        _rb_origin: heightOrigin,
        _rb_is_hypothesis: heightOrigin === 'visual-hypothesis',
        _rb_multi_lot: isMultiLot,
      },
    });
  }

  if (invalidGeometryCount > 0) {
    warnings.push(`${invalidGeometryCount} feição(ões) descartada(s) por geometria inválida ou degenerada.`);
  }
  if (unsupportedGeometryCount > 0) {
    warnings.push(
      `${unsupportedGeometryCount} feição(ões) ignorada(s) por tipo geométrico não suportado (apenas Polygon e MultiPolygon).`,
    );
  }
  if (hasLocalMdt && !verticalDatumDeclared) {
    warnings.push(
      'MDT local sem datum vertical declarado nos metadados do GeoTIFF — alturas derivadas de cotaMDS exibem alerta de compatibilidade.',
    );
  }
  if (records.length === 0) {
    warnings.push('Nenhuma edificação válida encontrada no recorte/arquivo atual.');
  }

  const limitations: string[] = [
    REAL_BUILDING_AREA_DISCLAIMER,
    'Edificações sem altura confiável permanecem em 2D salvo ativação explícita de hipótese visual.',
  ];
  if (sourceKind === 'pmv-public') {
    limitations.push(
      'Camada pública PMV ID 20 não fornece pavimentos nem área computável oficial; cobertura depende do recorte espacial consultado.',
    );
  }
  if (!hasLocalMdt) {
    limitations.push(
      'Sem MDT local ativo para apoio altimétrico da base (não há mistura automática com DEM externo).',
    );
  }

  const coverageNote =
    records.length === 0
      ? 'Sem edificações válidas carregadas.'
      : `${records.length} edificação(ões) válida(s) (${polygonCount} Polygon, ${multiPolygonCount} MultiPolygon)${truncatedByLimit ? ' — recorte truncado pelo limite de paginação' : ''}.`;

  const summary: RealBuildingCollectionSummary = {
    totalFeatures: rawFeatures.length,
    validBuildingCount: records.length,
    polygonCount,
    multiPolygonCount,
    invalidGeometryCount,
    unsupportedGeometryCount,
    heightOriginCounts,
    withBaseElevationCount,
    withFloorsDocumentedCount,
    withLotMatchCount,
    multiLotCount,
    unmatchedLotCount,
    totalFootprintAreaM2: Number(totalFootprintAreaM2.toFixed(2)),
    crs: crsLabel,
    verticalDatum,
    verticalDatumDeclared,
    usesLocalMdt: hasLocalMdt,
    truncatedByLimit,
    coverageNote,
    limitations,
    sourceMetadata,
    fetchedAt,
  };

  return {
    id: params.id ?? `real-bld-${sourceKind}-${Date.now()}`,
    sourceKind,
    sourceLabel,
    crs: crsLabel,
    availableFields,
    mapping: {...mapping},
    rawFeatures,
    records,
    summary,
    mapGeoJson: {type: 'FeatureCollection', features: mapFeatures},
    warnings,
    sourceMetadata,
    truncatedByLimit,
    fetchedAt,
  };
}

export function exportRealBuildingsGeoJson(dataset: RealBuildingDataset): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: dataset.records.map((rec, idx) => {
      const geomFeature = dataset.mapGeoJson.features[idx];
      const primaryLot = rec.lotMatches.find((m) => m.isPrimary) ?? null;
      return {
        type: 'Feature' as const,
        geometry: geomFeature?.geometry,
        properties: {
          id_edificacao: rec.featureId,
          fonte: rec.sourceKind,
          camada_origem: rec.sourceLayerName,
          crs: rec.crs,
          datum_vertical: rec.verticalDatum,
          datum_declarado: rec.verticalDatumDeclared,
          area_projecao_m2: rec.footprintAreaM2,
          altura_m: rec.heightM,
          origem_altura: rec.heightOrigin,
          origem_altura_label: rec.heightOriginLabel,
          pavimentos: rec.floors,
          cota_base_m: rec.baseElevationM,
          cota_topo_m: rec.topElevationM,
          cota_mds_m: rec.cotaMdsM,
          codigo_cadastral: rec.cadastralCode,
          lote_principal: primaryLot?.cadastralCode ?? primaryLot?.lotId ?? null,
          qtd_lotes_intersec: rec.lotMatches.length,
          multi_lote: rec.isMultiLot,
          qualidade: rec.qualityLevel,
          nota_qualidade: rec.qualityNotes.join(' | '),
          aviso_metodologico: REAL_BUILDING_AREA_DISCLAIMER,
        },
      };
    }),
  };
}

function csvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val).replace(/\r?\n/g, ' ');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportRealBuildingsCsv(dataset: RealBuildingDataset): string {
  const header = [
    'id_edificacao',
    'fonte',
    'camada_origem',
    'crs',
    'datum_vertical',
    'area_projecao_m2',
    'altura_m',
    'origem_altura',
    'pavimentos',
    'cota_base_m',
    'cota_topo_m',
    'cota_mds_m',
    'codigo_cadastral',
    'lote_principal',
    'qtd_lotes_intersec',
    'qualidade',
    'aviso_metodologico',
  ].join(';');

  const lines = dataset.records.map((rec) => {
    const primaryLot = rec.lotMatches.find((m) => m.isPrimary) ?? null;
    return [
      rec.featureId,
      rec.sourceKind,
      rec.sourceLayerName,
      rec.crs,
      rec.verticalDatum,
      rec.footprintAreaM2.toFixed(2),
      rec.heightM !== null ? rec.heightM.toFixed(2) : '',
      rec.heightOrigin,
      rec.floors !== null ? rec.floors : '',
      rec.baseElevationM !== null ? rec.baseElevationM.toFixed(2) : '',
      rec.topElevationM !== null ? rec.topElevationM.toFixed(2) : '',
      rec.cotaMdsM !== null ? rec.cotaMdsM.toFixed(2) : '',
      rec.cadastralCode ?? '',
      primaryLot?.cadastralCode ?? primaryLot?.lotId ?? '',
      rec.lotMatches.length,
      rec.qualityLevel,
      REAL_BUILDING_AREA_DISCLAIMER,
    ]
      .map(csvCell)
      .join(';');
  });

  return [header, ...lines].join('\n');
}
