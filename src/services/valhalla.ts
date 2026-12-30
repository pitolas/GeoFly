import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPoint,
  MultiPolygon,
  Point,
  Polygon,
} from 'geojson';
import {DEFAULT_LAYER_STYLE} from '../constants/basemaps';
import type {
  AppSettings,
  GeoLayer,
  IsochroneBandSummary,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  IsochroneLayerHitSummary,
  LayerStyle,
  ValhallaAvailabilityStatus,
  ValhallaEnvironment,
  ValhallaRuntimeConfig,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {filterFeatureCollection} from '../utils/geoprocessing';
import {
  analyzeIsochroneReachAreas,
  buildIsochroneSpeedComparison,
  validateAndNormalizePolygon,
} from '../utils/isochroneGeometry';
import {
  clipLineToStudyArea,
  clipPointsToStudyArea,
  clipPolygonToStudyArea,
  getSourceOriginLabel,
  resolveLayerSourceOrigin,
} from '../utils/spatialAnalysis';

export const FOSSGIS_PUBLIC_VALHALLA_URL = 'https://valhalla1.openstreetmap.de';
export const VALHALLA_DOCS_URL = 'https://valhalla.github.io/valhalla/';
export const DEFAULT_ISOCHRONE_CONTOURS: [5, 10, 15] = [5, 10, 15];
export const WALKING_SPEED_OPTIONS: Array<{
  speedKmh: WalkingSpeedKmh;
  label: string;
  description: string;
}> = [
  {
    speedKmh: 4.8,
    label: '4,8 km/h — Caminhada padrão',
    description: 'Velocidade média de deslocamento pedonal adulto em ambiente urbano.',
  },
  {
    speedKmh: 3.0,
    label: '3,0 km/h — Mobilidade reduzida',
    description: 'Caminhada moderada (idosos, crianças, pessoas com mobilidade reduzida).',
  },
];

export const ISOCHRONE_BAND_COLORS: Record<5 | 10 | 15, string> = {
  5: '#0f766e',
  10: '#0284c7',
  15: '#d97706',
};

export type ValhallaErrorCode =
  | 'CONFIG_ERROR'
  | 'VALIDATION_ERROR'
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'CORS_OR_NETWORK'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE';

export class ValhallaServiceError extends Error {
  code: ValhallaErrorCode;
  status?: number;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    code: ValhallaErrorCode,
    options?: {status?: number; retryAfterSeconds?: number},
  ) {
    super(message);
    this.name = 'ValhallaServiceError';
    this.code = code;
    this.status = options?.status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export interface ValhallaEnvInput {
  VITE_VALHALLA_ENV?: string;
  VITE_VALHALLA_URL?: string;
  VITE_VALHALLA_PUBLIC_URL?: string;
  VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK?: string;
  VITE_VALHALLA_TIMEOUT_MS?: string;
  VITE_VALHALLA_CLIENT_ID?: string;
}

function readRuntimeViteEnv(): ValhallaEnvInput {
  try {
    const metaEnv = (import.meta as unknown as {env?: Record<string, string | undefined>})?.env;
    if (metaEnv && typeof metaEnv === 'object') {
      return {
        VITE_VALHALLA_ENV: metaEnv.VITE_VALHALLA_ENV,
        VITE_VALHALLA_URL: metaEnv.VITE_VALHALLA_URL,
        VITE_VALHALLA_PUBLIC_URL: metaEnv.VITE_VALHALLA_PUBLIC_URL,
        VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK: metaEnv.VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK,
        VITE_VALHALLA_TIMEOUT_MS: metaEnv.VITE_VALHALLA_TIMEOUT_MS,
        VITE_VALHALLA_CLIENT_ID: metaEnv.VITE_VALHALLA_CLIENT_ID,
      };
    }
  } catch {
    // Ambiente fora de bundler Vite
  }
  return {};
}

function parseBoolEnv(raw?: string): boolean {
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes';
}

export function validateValhallaEndpointUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  error: string | null;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {valid: false, normalizedUrl: '', error: 'URL do serviço Valhalla não informada.'};
  }
  if (/^MY_/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'URL placeholder detectada. Configure uma URL HTTP/HTTPS real.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalizedUrl: '',
      error: `URL do serviço Valhalla inválida: "${trimmed}".`,
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedUrl: '',
      error: `Protocolo não suportado (${parsed.protocol}). Utilize https:// ou http://.`,
    };
  }
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Credenciais embutidas na URL não são permitidas por política de segurança.',
    };
  }
  const normalizedUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return {valid: true, normalizedUrl, error: null};
}

export function resolveValhallaConfig(
  envInput?: ValhallaEnvInput,
  override?: AppSettings['valhallaOverride'],
): ValhallaRuntimeConfig {
  const env = envInput ?? readRuntimeViteEnv();
  const rawEnvMode = (override?.environment ?? env.VITE_VALHALLA_ENV ?? 'development')
    .trim()
    .toLowerCase();
  const environment: ValhallaEnvironment =
    rawEnvMode === 'production' || rawEnvMode === 'prod' || rawEnvMode === 'institutional'
      ? 'production'
      : 'development';

  const rawPublicUrl = env.VITE_VALHALLA_PUBLIC_URL?.trim() || FOSSGIS_PUBLIC_VALHALLA_URL;
  const publicCheck = validateValhallaEndpointUrl(rawPublicUrl);

  const rawInstitutionalUrl = (
    override?.institutionalUrl !== undefined ? override.institutionalUrl : env.VITE_VALHALLA_URL ?? ''
  ).trim();
  const institutionalCheck = validateValhallaEndpointUrl(rawInstitutionalUrl);

  const allowPublicFallback =
    override?.allowPublicFallback !== undefined
      ? Boolean(override.allowPublicFallback)
      : parseBoolEnv(env.VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK);

  const parsedTimeout = Number.parseInt(env.VITE_VALHALLA_TIMEOUT_MS ?? '', 10);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 2000 && parsedTimeout <= 120000
      ? parsedTimeout
      : 18000;

  const clientId = (env.VITE_VALHALLA_CLIENT_ID?.trim() || 'geovix-web').slice(0, 64);

  if (environment === 'development') {
    return {
      environment: 'development',
      endpointUrl: publicCheck.valid ? publicCheck.normalizedUrl : FOSSGIS_PUBLIC_VALHALLA_URL,
      publicUrl: publicCheck.valid ? publicCheck.normalizedUrl : FOSSGIS_PUBLIC_VALHALLA_URL,
      institutionalUrl: institutionalCheck.valid ? institutionalCheck.normalizedUrl : rawInstitutionalUrl,
      allowPublicFallback: true,
      timeoutMs,
      clientId,
      configValid: publicCheck.valid,
      configError: publicCheck.valid ? null : publicCheck.error,
      sourceEngineLabel: 'Valhalla FOSSGIS (Desenvolvimento/Testes)',
    };
  }

  // AMBIENTE 2: PRODUÇÃO INSTITUCIONAL (PMV)
  if (institutionalCheck.valid) {
    return {
      environment: 'production',
      endpointUrl: institutionalCheck.normalizedUrl,
      publicUrl: publicCheck.valid ? publicCheck.normalizedUrl : FOSSGIS_PUBLIC_VALHALLA_URL,
      institutionalUrl: institutionalCheck.normalizedUrl,
      allowPublicFallback,
      timeoutMs,
      clientId,
      configValid: true,
      configError: null,
      sourceEngineLabel: 'Valhalla Institucional (PMV Vitória)',
    };
  }

  if (allowPublicFallback && publicCheck.valid) {
    return {
      environment: 'production',
      endpointUrl: publicCheck.normalizedUrl,
      publicUrl: publicCheck.normalizedUrl,
      institutionalUrl: '',
      allowPublicFallback: true,
      timeoutMs,
      clientId,
      configValid: true,
      configError: null,
      sourceEngineLabel: 'Valhalla FOSSGIS (Fallback autorizado)',
    };
  }

  return {
    environment: 'production',
    endpointUrl: '',
    publicUrl: publicCheck.valid ? publicCheck.normalizedUrl : FOSSGIS_PUBLIC_VALHALLA_URL,
    institutionalUrl: rawInstitutionalUrl,
    allowPublicFallback: false,
    timeoutMs,
    clientId,
    configValid: false,
    configError: rawInstitutionalUrl
      ? `${institutionalCheck.error} O fallback automático para o servidor público FOSSGIS está bloqueado em produção.`
      : 'Modo produção institucional ativo, mas a variável VITE_VALHALLA_URL não foi configurada. O fallback automático para o servidor público FOSSGIS está bloqueado.',
    sourceEngineLabel: 'Valhalla Institucional (Não configurado)',
  };
}

// ============================================================================
// Cache em memória e controle de taxa (Rate-Limit + Cooldown HTTP 429)
// ============================================================================
interface CachedIsochroneEntry {
  createdAtMs: number;
  result: IsochroneCalculationResult;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 40;
const PUBLIC_MIN_INTERVAL_MS = 1100;

const isochroneCache = new Map<string, CachedIsochroneEntry>();
const rateLimitUntilByEndpoint = new Map<string, number>();
const lastRequestAtByEndpoint = new Map<string, number>();

export function clearValhallaCache(): void {
  isochroneCache.clear();
}

export function resetValhallaRateLimitState(): void {
  rateLimitUntilByEndpoint.clear();
  lastRequestAtByEndpoint.clear();
}

export function getIsochroneCacheSize(): number {
  return isochroneCache.size;
}

export function buildIsochroneCacheKey(params: {
  endpointUrl: string;
  origin: [number, number];
  walkingSpeedKmh: WalkingSpeedKmh;
  contoursMinutes: readonly number[];
}): string {
  const [lng, lat] = params.origin;
  return [
    params.endpointUrl,
    `${lng.toFixed(5)},${lat.toFixed(5)}`,
    params.contoursMinutes.join(','),
    params.walkingSpeedKmh.toFixed(1),
    'pedestrian',
    'polygons=1',
  ].join('|');
}

function cloneResultForCacheHit(entry: IsochroneCalculationResult): IsochroneCalculationResult {
  return {
    ...entry,
    cached: true,
    requestDurationMs: 0,
    origin: [...entry.origin] as [number, number],
    contoursMinutes: [...entry.contoursMinutes] as [5, 10, 15],
    featureCollection: {
      type: 'FeatureCollection',
      features: entry.featureCollection.features.map((f) => ({
        ...f,
        properties: {...(f.properties ?? {})},
      })),
    },
    bands: entry.bands.map((b) => ({
      ...b,
      layerHits: b.layerHits.map((h) => ({...h})),
    })),
    reachAnalysis: {
      ...entry.reachAnalysis,
      validation: {
        ...entry.reachAnalysis.validation,
        warnings: [...entry.reachAnalysis.validation.warnings],
      },
      bands: entry.reachAnalysis.bands.map((b) => ({...b})),
    },
  };
}

function setCachedIsochrone(key: string, result: IsochroneCalculationResult, nowMs: number): void {
  if (isochroneCache.has(key)) {
    isochroneCache.delete(key);
  } else if (isochroneCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = isochroneCache.keys().next().value;
    if (oldestKey !== undefined) {
      isochroneCache.delete(oldestKey);
    }
  }
  isochroneCache.set(key, {
    createdAtMs: nowMs,
    result: cloneResultForCacheHit({...result, cached: false}),
  });
}

// ============================================================================
// Construção do payload oficial Valhalla (API /isochrone)
// ============================================================================
export function buildValhallaIsochronePayload(params: {
  origin: [number, number];
  walkingSpeedKmh: WalkingSpeedKmh;
  contoursMinutes?: [5, 10, 15];
}): Record<string, unknown> {
  const [lng, lat] = params.origin;
  const contours = params.contoursMinutes ?? DEFAULT_ISOCHRONE_CONTOURS;

  return {
    locations: [
      {
        lat: Number(lat.toFixed(6)),
        lon: Number(lng.toFixed(6)),
      },
    ],
    costing: 'pedestrian',
    costing_options: {
      pedestrian: {
        walking_speed: params.walkingSpeedKmh,
      },
    },
    contours: contours.map((time) => ({time})),
    polygons: true,
    denoise: 0.3,
    generalize: 25,
  };
}

function parseRetryAfterSeconds(headerValue: string | null): number {
  if (!headerValue) return 30;
  const sec = Number.parseInt(headerValue.trim(), 10);
  if (Number.isFinite(sec) && sec > 0) return Math.min(sec, 300);
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000);
    if (diff > 0) return Math.min(diff, 300);
  }
  return 30;
}

function composeAbortSignal(
  timeoutMs: number,
  userSignal?: AbortSignal,
): {
  signal: AbortSignal;
  wasTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onUserAbort = () => {
    controller.abort(userSignal?.reason ?? new DOMException('Operação cancelada pelo usuário.', 'AbortError'));
  };

  if (userSignal) {
    if (userSignal.aborted) {
      onUserAbort();
    } else {
      userSignal.addEventListener('abort', onUserAbort, {once: true});
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Timeout ao consultar servidor Valhalla.', 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (userSignal) {
        userSignal.removeEventListener('abort', onUserAbort);
      }
    },
  };
}

async function parseValhallaErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return '';
    try {
      const json = JSON.parse(text) as {error?: string; status?: string; error_code?: number};
      return json.error || json.status || text.slice(0, 220);
    } catch {
      return text.slice(0, 220);
    }
  } catch {
    return '';
  }
}

// ============================================================================
// Verificação de disponibilidade (/status) sob demanda
// ============================================================================
export async function checkValhallaAvailability(
  config: ValhallaRuntimeConfig,
  options?: {
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    nowFn?: () => number;
  },
): Promise<ValhallaAvailabilityStatus> {
  const nowFn = options?.nowFn ?? (() => Date.now());
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const checkedAt = new Date(nowFn()).toISOString();

  if (!config.configValid || !config.endpointUrl) {
    return {
      ok: false,
      checkedAt,
      environment: config.environment,
      endpointUrl: config.endpointUrl,
      supportsIsochrone: false,
      latencyMs: 0,
      message: config.configError ?? 'Configuração do motor Valhalla inválida.',
      errorType: 'config',
    };
  }

  const blockedUntil = rateLimitUntilByEndpoint.get(config.endpointUrl) ?? 0;
  const nowMs = nowFn();
  if (blockedUntil > nowMs) {
    const waitSec = Math.max(1, Math.ceil((blockedUntil - nowMs) / 1000));
    return {
      ok: false,
      checkedAt,
      environment: config.environment,
      endpointUrl: config.endpointUrl,
      supportsIsochrone: false,
      latencyMs: 0,
      message: `Servidor Valhalla em cooldown após HTTP 429. Aguarde ${waitSec}s antes de nova verificação.`,
      errorType: 'rate-limit',
    };
  }

  const startedAt = nowFn();
  const {signal, wasTimedOut, cleanup} = composeAbortSignal(config.timeoutMs, options?.signal);

  try {
    const res = await fetchFn(`${config.endpointUrl}/status`, {
      method: 'GET',
      headers: {
        'X-Client-Id': config.clientId,
      },
      signal,
    });
    const latencyMs = Math.max(1, nowFn() - startedAt);

    if (res.status === 429) {
      const retryAfter = parseRetryAfterSeconds(res.headers.get('retry-after'));
      rateLimitUntilByEndpoint.set(config.endpointUrl, nowFn() + retryAfter * 1000);
      return {
        ok: false,
        checkedAt,
        environment: config.environment,
        endpointUrl: config.endpointUrl,
        supportsIsochrone: false,
        latencyMs,
        message: `Limite de requisições atingido (HTTP 429). Aguarde ${retryAfter}s.`,
        errorType: 'rate-limit',
      };
    }

    if (!res.ok) {
      const detail = await parseValhallaErrorBody(res);
      return {
        ok: false,
        checkedAt,
        environment: config.environment,
        endpointUrl: config.endpointUrl,
        supportsIsochrone: false,
        latencyMs,
        message: `Servidor respondeu HTTP ${res.status}${detail ? `: ${detail}` : '.'}`,
        errorType: 'http',
      };
    }

    const body = (await res.json()) as {
      version?: string;
      tileset_last_modified?: number;
      available_actions?: string[];
    };
    const actions = Array.isArray(body.available_actions) ? body.available_actions : [];
    const supportsIsochrone = actions.length === 0 || actions.includes('isochrone');

    return {
      ok: supportsIsochrone,
      checkedAt,
      environment: config.environment,
      endpointUrl: config.endpointUrl,
      version: body.version,
      tilesetLastModified: body.tileset_last_modified,
      supportsIsochrone,
      latencyMs,
      message: supportsIsochrone
        ? `Motor Valhalla v${body.version ?? 'desconhecida'} disponível (${latencyMs} ms).`
        : 'O servidor Valhalla respondeu, porém a ação "isochrone" não está habilitada.',
      errorType: supportsIsochrone ? undefined : 'http',
    };
  } catch (err) {
    const latencyMs = Math.max(0, nowFn() - startedAt);
    if (wasTimedOut()) {
      return {
        ok: false,
        checkedAt,
        environment: config.environment,
        endpointUrl: config.endpointUrl,
        supportsIsochrone: false,
        latencyMs,
        message: `Tempo limite (${Math.round(config.timeoutMs / 1000)}s) excedido ao verificar /status.`,
        errorType: 'timeout',
      };
    }
    if ((err as Error)?.name === 'AbortError') {
      return {
        ok: false,
        checkedAt,
        environment: config.environment,
        endpointUrl: config.endpointUrl,
        supportsIsochrone: false,
        latencyMs,
        message: 'Verificação de disponibilidade cancelada.',
        errorType: 'network',
      };
    }
    return {
      ok: false,
      checkedAt,
      environment: config.environment,
      endpointUrl: config.endpointUrl,
      supportsIsochrone: false,
      latencyMs,
      message:
        'Falha de rede ou bloqueio de CORS ao verificar o motor Valhalla. Verifique a conectividade e os cabeçalhos CORS do servidor.',
      errorType: 'cors',
    };
  } finally {
    cleanup();
  }
}

// ============================================================================
// Análise espacial das camadas carregadas dentro de cada banda isócrona
// ============================================================================
export function analyzeLayersInsideIsochrones(
  featureCollection: FeatureCollection<Polygon | MultiPolygon>,
  layers: GeoLayer[],
): IsochroneBandSummary[] {
  const thematicLayers = layers.filter(
    (l) =>
      l.visible &&
      !l.isStudyArea &&
      l.id !== 'layer-isochrones' &&
      l.id !== 'layer-isochrones-comparison' &&
      l.id !== 'layer-accessibility-highlight' &&
      !l.id.startsWith('layer-buffer-') &&
      l.kind !== 'wms' &&
      (l.kind === 'vector' || l.isConnected) &&
      l.data.features.length > 0,
  );

  const reachAnalysis = analyzeIsochroneReachAreas(featureCollection);
  const summaries: IsochroneBandSummary[] = [];

  // Ordenar em [5, 10, 15] para leitura tabular crescente
  const sortedBands = [...featureCollection.features].sort(
    (a, b) => Number(a.properties?.contour ?? 0) - Number(b.properties?.contour ?? 0),
  );

  for (const band of sortedBands) {
    const contourMinutes = (Number(band.properties?.contour) || 5) as 5 | 10 | 15;
    const color = ISOCHRONE_BAND_COLORS[contourMinutes] ?? '#0284c7';
    const reachBand = reachAnalysis.bands.find((rb) => rb.contourMinutes === contourMinutes);
    const areaM2 = reachBand ? reachBand.cumulativeAreaM2 : turf.area(band);
    const areaHa = areaM2 / 10_000;
    const areaKm2 = areaM2 / 1_000_000;
    const exclusiveAreaM2 = reachBand ? reachBand.exclusiveAreaM2 : areaM2;
    const exclusiveAreaHa = exclusiveAreaM2 / 10_000;
    const exclusiveAreaKm2 = exclusiveAreaM2 / 1_000_000;
    let perimeterM = 0;
    try {
      perimeterM = turf.length(turf.polygonToLine(band), {units: 'meters'});
    } catch {
      perimeterM = 0;
    }

    let bandBbox: [number, number, number, number] | null = null;
    try {
      const b = turf.bbox(band);
      if (b.length === 4 && b.every(Number.isFinite)) {
        bandBbox = [b[0], b[1], b[2], b[3]];
      }
    } catch {
      bandBbox = null;
    }

    const layerHits: IsochroneLayerHitSummary[] = [];
    let totalReachedFeatures = 0;

    for (const layer of thematicLayers) {
      const filtered = filterFeatureCollection(layer.data, layer.filter);
      if (filtered.features.length === 0) continue;

      let count = 0;
      let hitAreaM2 = 0;
      let hitLengthM = 0;

      for (const feat of filtered.features) {
        if (!feat.geometry) continue;
        const gType = feat.geometry.type;
        if (gType === 'Point' || gType === 'MultiPoint') {
          const pts = clipPointsToStudyArea(
            feat as Feature<Point | MultiPoint>,
            band,
            bandBbox,
          );
          count += pts.length;
        } else if (gType === 'Polygon' || gType === 'MultiPolygon') {
          const polys = clipPolygonToStudyArea(
            feat as Feature<Polygon | MultiPolygon>,
            band,
            bandBbox,
          );
          if (polys.length > 0) {
            count += 1;
            for (const p of polys) {
              hitAreaM2 += turf.area(p);
            }
          }
        } else if (gType === 'LineString' || gType === 'MultiLineString') {
          const lines = clipLineToStudyArea(
            feat as Feature<LineString | MultiLineString>,
            band,
            bandBbox,
          );
          if (lines.length > 0) {
            count += lines.length;
            for (const ln of lines) {
              hitLengthM += turf.length(ln, {units: 'meters'});
            }
          }
        }
      }

      if (count > 0) {
        const origin = resolveLayerSourceOrigin(layer);
        totalReachedFeatures += count;
        layerHits.push({
          layerId: layer.id,
          layerName: layer.name,
          sourceOrigin: origin,
          sourceLabel: getSourceOriginLabel(origin),
          featureCount: count,
          ...(hitAreaM2 > 0 ? {areaM2: hitAreaM2} : {}),
          ...(hitLengthM > 0 ? {lengthM: hitLengthM} : {}),
        });
      }
    }

    layerHits.sort((a, b) => b.featureCount - a.featureCount);

    summaries.push({
      contourMinutes,
      color,
      areaM2,
      areaHa,
      areaKm2,
      exclusiveAreaM2,
      exclusiveAreaHa,
      exclusiveAreaKm2,
      perimeterM,
      layerHits,
      totalReachedFeatures,
    });
  }

  return summaries;
}

// ============================================================================
// Execução principal do cálculo de Isócronas de Caminhada (5, 10 e 15 min)
// ============================================================================
export async function fetchWalkingIsochrones(
  params: {
    origin: [number, number];
    walkingSpeedKmh: WalkingSpeedKmh;
    contoursMinutes?: [5, 10, 15];
    layers?: GeoLayer[];
    bypassCache?: boolean;
  },
  options?: {
    config?: ValhallaRuntimeConfig;
    env?: ValhallaEnvInput;
    valhallaOverride?: AppSettings['valhallaOverride'];
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    nowFn?: () => number;
    minIntervalMs?: number;
  },
): Promise<IsochroneCalculationResult> {
  const nowFn = options?.nowFn ?? (() => Date.now());
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const config =
    options?.config ?? resolveValhallaConfig(options?.env, options?.valhallaOverride);

  if (!config.configValid || !config.endpointUrl) {
    throw new ValhallaServiceError(
      config.configError ?? 'Configuração do motor Valhalla inválida.',
      'CONFIG_ERROR',
    );
  }

  const [lng, lat] = params.origin;
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lng < -180 ||
    lng > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    throw new ValhallaServiceError(
      'Coordenadas de origem inválidas. Informe longitude [-180, 180] e latitude [-90, 90] válidas.',
      'VALIDATION_ERROR',
    );
  }

  if (
    !Number.isFinite(params.walkingSpeedKmh) ||
    params.walkingSpeedKmh < 0.5 ||
    params.walkingSpeedKmh > 25
  ) {
    throw new ValhallaServiceError(
      'Velocidade de caminhada inválida para cálculo pedonal.',
      'VALIDATION_ERROR',
    );
  }

  const contours = params.contoursMinutes ?? DEFAULT_ISOCHRONE_CONTOURS;
  const cacheKey = buildIsochroneCacheKey({
    endpointUrl: config.endpointUrl,
    origin: [lng, lat],
    walkingSpeedKmh: params.walkingSpeedKmh,
    contoursMinutes: contours,
  });

  const nowMs = nowFn();
  if (!params.bypassCache) {
    const cached = isochroneCache.get(cacheKey);
    if (cached && nowMs - cached.createdAtMs <= CACHE_TTL_MS) {
      const hit = cloneResultForCacheHit(cached.result);
      if (params.layers) {
        hit.bands = analyzeLayersInsideIsochrones(hit.featureCollection, params.layers);
      }
      return hit;
    }
  }

  const requestIsochronesFromEndpoint = async (
    targetUrl: string,
    sourceEngine: string,
    fallbackUsed: boolean,
  ): Promise<IsochroneCalculationResult> => {
    const blockedUntil = rateLimitUntilByEndpoint.get(targetUrl) ?? 0;
    const currentMs = nowFn();
    if (blockedUntil > currentMs) {
      const waitSec = Math.max(1, Math.ceil((blockedUntil - currentMs) / 1000));
      throw new ValhallaServiceError(
        `Limite temporário do servidor Valhalla (HTTP 429). Aguarde ${waitSec}s antes de calcular novamente.`,
        'RATE_LIMITED',
        {status: 429, retryAfterSeconds: waitSec},
      );
    }

    const isPublicEndpoint =
      targetUrl === config.publicUrl || targetUrl.includes('openstreetmap.de');
    const minInterval =
      options?.minIntervalMs !== undefined
        ? options.minIntervalMs
        : isPublicEndpoint
          ? PUBLIC_MIN_INTERVAL_MS
          : 0;
    const lastReq = lastRequestAtByEndpoint.get(targetUrl) ?? 0;
    if (minInterval > 0 && lastReq > 0 && currentMs - lastReq < minInterval) {
      const waitSec = Math.max(1, Math.ceil((minInterval - (currentMs - lastReq)) / 1000));
      throw new ValhallaServiceError(
        `Controle de taxa ativo para preservar o servidor Valhalla. Aguarde ${waitSec}s e tente novamente.`,
        'RATE_LIMITED',
        {retryAfterSeconds: waitSec},
      );
    }

    lastRequestAtByEndpoint.set(targetUrl, currentMs);
    const payload = buildValhallaIsochronePayload({
      origin: [lng, lat],
      walkingSpeedKmh: params.walkingSpeedKmh,
      contoursMinutes: contours,
    });

    const startedAt = nowFn();
    const {signal, wasTimedOut, cleanup} = composeAbortSignal(config.timeoutMs, options?.signal);

    try {
      const res = await fetchFn(`${targetUrl}/isochrone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Id': config.clientId,
        },
        body: JSON.stringify(payload),
        signal,
      });

      if (res.status === 429) {
        const retryAfter = parseRetryAfterSeconds(res.headers.get('retry-after'));
        rateLimitUntilByEndpoint.set(targetUrl, nowFn() + retryAfter * 1000);
        throw new ValhallaServiceError(
          `Limite de requisições atingido no servidor Valhalla (HTTP 429). Aguarde ${retryAfter}s antes de tentar novamente.`,
          'RATE_LIMITED',
          {status: 429, retryAfterSeconds: retryAfter},
        );
      }

      if (!res.ok) {
        const detail = await parseValhallaErrorBody(res);
        if (res.status === 400) {
          throw new ValhallaServiceError(
            `Origem fora da rede viária mapeada ou parâmetros inválidos (HTTP 400)${detail ? `: ${detail}` : '.'}`,
            'HTTP_ERROR',
            {status: 400},
          );
        }
        if (res.status === 401 || res.status === 403) {
          throw new ValhallaServiceError(
            `Acesso negado ao motor Valhalla institucional (HTTP ${res.status}). Verifique o controle de acesso.`,
            'HTTP_ERROR',
            {status: res.status},
          );
        }
        throw new ValhallaServiceError(
          `Erro no servidor Valhalla (HTTP ${res.status})${detail ? `: ${detail}` : '.'}`,
          'HTTP_ERROR',
          {status: res.status},
        );
      }

      const rawJson = (await res.json()) as {
        type?: string;
        features?: Feature<Geometry>[];
      };

      if (rawJson.type !== 'FeatureCollection' || !Array.isArray(rawJson.features)) {
        throw new ValhallaServiceError(
          'Resposta inesperada do motor Valhalla: GeoJSON FeatureCollection ausente.',
          'INVALID_RESPONSE',
        );
      }

      const computedAt = new Date(nowFn()).toISOString();
      const requestDurationMs = Math.max(1, nowFn() - startedAt);

      const polygonFeatures = rawJson.features
        .filter(
          (f): f is Feature<Polygon | MultiPolygon> =>
            Boolean(f?.geometry) &&
            (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'),
        )
        .map((f) => {
          const check = validateAndNormalizePolygon(f);
          if (!check.valid || !check.feature) return null;
          const validGeom = check.feature;
          const rawContour = Number(f.properties?.contour);
          const contourMin = (rawContour === 5 || rawContour === 10 || rawContour === 15
            ? rawContour
            : 5) as 5 | 10 | 15;
          const areaM2 = check.areaM2;
          let perimeterM = 0;
          try {
            perimeterM = turf.length(turf.polygonToLine(validGeom), {units: 'meters'});
          } catch {
            perimeterM = 0;
          }

          return {
            ...validGeom,
            properties: {
              ...(f.properties ?? {}),
              contour: contourMin,
              contour_minutes: contourMin,
              contour_label: `${contourMin} min`,
              metric: 'time',
              costing: 'pedestrian',
              walking_speed_kmh: params.walkingSpeedKmh,
              origin_lon: Number(lng.toFixed(6)),
              origin_lat: Number(lat.toFixed(6)),
              area_m2: Number(areaM2.toFixed(2)),
              area_ha: Number((areaM2 / 10_000).toFixed(4)),
              perimeter_m: Number(perimeterM.toFixed(1)),
              geometry_repaired: check.repaired,
              source_engine: sourceEngine,
              environment_mode: config.environment,
              endpoint_url: targetUrl,
              computed_at: computedAt,
              fallback_used: fallbackUsed,
              _isochrone_color: ISOCHRONE_BAND_COLORS[contourMin],
            },
          };
        })
        .filter((f): f is NonNullable<typeof f> => f !== null)
        // Renderizar 15 min no fundo -> 10 min no meio -> 5 min por cima
        .sort(
          (a, b) =>
            Number(b.properties?.contour ?? 0) - Number(a.properties?.contour ?? 0),
        );

      if (polygonFeatures.length === 0) {
        throw new ValhallaServiceError(
          'O motor Valhalla não retornou polígonos válidos de isócrona para o ponto informado.',
          'INVALID_RESPONSE',
        );
      }

      const fc: FeatureCollection<Polygon | MultiPolygon> = {
        type: 'FeatureCollection',
        features: polygonFeatures,
      };

      const reachAnalysis = analyzeIsochroneReachAreas(fc);
      const bands = analyzeLayersInsideIsochrones(fc, params.layers ?? []);

      return {
        id: `iso-${nowFn()}`,
        origin: [lng, lat],
        walkingSpeedKmh: params.walkingSpeedKmh,
        costing: 'pedestrian',
        contoursMinutes: [...contours] as [5, 10, 15],
        featureCollection: fc,
        bands,
        reachAnalysis,
        sourceEngine,
        environmentMode: config.environment,
        endpointUrl: targetUrl,
        computedAt,
        cached: false,
        fallbackUsed,
        requestDurationMs,
        requestPayload: payload,
      };
    } catch (err) {
      if (err instanceof ValhallaServiceError) {
        throw err;
      }
      if (wasTimedOut()) {
        throw new ValhallaServiceError(
          `Tempo limite (${Math.round(config.timeoutMs / 1000)}s) excedido ao calcular isócronas no motor Valhalla.`,
          'TIMEOUT',
        );
      }
      if ((err as Error)?.name === 'AbortError') {
        throw new ValhallaServiceError('Cálculo de isócronas cancelado pelo usuário.', 'CANCELLED');
      }
      throw new ValhallaServiceError(
        'Não foi possível conectar ao servidor Valhalla. Verifique conexão, HTTPS ou permissões de CORS.',
        'CORS_OR_NETWORK',
      );
    } finally {
      cleanup();
    }
  };

  try {
    const res = await requestIsochronesFromEndpoint(
      config.endpointUrl,
      config.sourceEngineLabel,
      config.environment === 'production' && config.endpointUrl === config.publicUrl && !config.institutionalUrl,
    );
    setCachedIsochrone(cacheKey, res, nowFn());
    return res;
  } catch (err) {
    // Política estrita de produção: NÃO fazer fallback silencioso para servidor público,
    // exceto quando explicitamente autorizado (allowPublicFallback === true) e falha transitória/rede no servidor institucional.
    const canFallbackToPublic =
      config.environment === 'production' &&
      config.allowPublicFallback === true &&
      config.endpointUrl !== config.publicUrl &&
      Boolean(config.publicUrl) &&
      err instanceof ValhallaServiceError &&
      err.code !== 'CANCELLED' &&
      err.code !== 'VALIDATION_ERROR';

    if (canFallbackToPublic) {
      const fallbackRes = await requestIsochronesFromEndpoint(
        config.publicUrl,
        'Valhalla FOSSGIS (Fallback autorizado)',
        true,
      );
      const fallbackCacheKey = buildIsochroneCacheKey({
        endpointUrl: config.publicUrl,
        origin: [lng, lat],
        walkingSpeedKmh: params.walkingSpeedKmh,
        contoursMinutes: contours,
      });
      setCachedIsochrone(fallbackCacheKey, fallbackRes, nowFn());
      return fallbackRes;
    }

    throw err;
  }
}

// ============================================================================
// Construção da camada GeoLayer para exibição no MapLibre
// ============================================================================
export function buildIsochroneGeoLayer(result: IsochroneCalculationResult): GeoLayer {
  const speedText = result.walkingSpeedKmh === 4.8 ? '4,8 km/h' : '3,0 km/h';
  const style: LayerStyle = {
    ...DEFAULT_LAYER_STYLE,
    fillColor: ISOCHRONE_BAND_COLORS[10],
    strokeColor: '#0f172a',
    strokeWidth: 1.8,
    opacity: 0.28,
    symbologyMode: 'categorized',
    classificationField: 'contour_label',
    categoryRules: [
      {value: '5 min', color: ISOCHRONE_BAND_COLORS[5], label: '5 minutos'},
      {value: '10 min', color: ISOCHRONE_BAND_COLORS[10], label: '10 minutos'},
      {value: '15 min', color: ISOCHRONE_BAND_COLORS[15], label: '15 minutos'},
    ],
    extrude3D: false,
  };

  return {
    id: 'layer-isochrones',
    name: `Isócronas (${speedText})`,
    kind: 'vector',
    groupId: 'grp-study',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: result.featureCollection.features,
    },
    style,
    defaultStyle: {...style},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: `${result.sourceEngine} · ${result.environmentMode === 'production' ? 'Produção Institucional' : 'Desenvolvimento'}`,
      sourceOrigin: 'external-service',
      loadedAt: result.computedAt,
      originalCrs: 'EPSG:4326',
      license: 'OpenStreetMap road network · Valhalla Routing Engine',
      serviceUrl: result.endpointUrl,
      serviceType: 'valhalla-isochrone',
      fetchedCount: result.featureCollection.features.length,
    },
  };
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ValhallaServiceError('Comparação de velocidades cancelada pelo usuário.', 'CANCELLED'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ValhallaServiceError('Comparação de velocidades cancelada pelo usuário.', 'CANCELLED'));
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

// ============================================================================
// Comparação entre velocidades (4,8 km/h vs 3,0 km/h) com mesma origem e intervalos
// ============================================================================
export async function compareWalkingSpeeds(
  params: {
    origin: [number, number];
    contoursMinutes?: [5, 10, 15];
    layers?: GeoLayer[];
    existingFast?: IsochroneCalculationResult | null;
    existingSlow?: IsochroneCalculationResult | null;
  },
  options?: {
    config?: ValhallaRuntimeConfig;
    env?: ValhallaEnvInput;
    valhallaOverride?: AppSettings['valhallaOverride'];
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    nowFn?: () => number;
    minIntervalMs?: number;
  },
): Promise<IsochroneComparisonResult> {
  const config =
    options?.config ?? resolveValhallaConfig(options?.env, options?.valhallaOverride);
  const contours = params.contoursMinutes ?? DEFAULT_ISOCHRONE_CONTOURS;

  const matchesParams = (res: IsochroneCalculationResult | null | undefined, speed: WalkingSpeedKmh) =>
    Boolean(
      res &&
        res.walkingSpeedKmh === speed &&
        Math.abs(res.origin[0] - params.origin[0]) < 1e-6 &&
        Math.abs(res.origin[1] - params.origin[1]) < 1e-6 &&
        res.endpointUrl === config.endpointUrl &&
        res.contoursMinutes.join(',') === contours.join(','),
    );

  const fastReusedFromExisting = matchesParams(params.existingFast, 4.8);
  const fastResult = fastReusedFromExisting
    ? params.existingFast!
    : await fetchWalkingIsochrones(
        {
          origin: params.origin,
          walkingSpeedKmh: 4.8,
          contoursMinutes: contours,
          layers: params.layers,
        },
        options,
      );

  const slowCachedLocally = matchesParams(params.existingSlow, 3.0)
    ? params.existingSlow!
    : null;

  const isPublicEndpoint =
    config.endpointUrl === config.publicUrl || config.endpointUrl.includes('openstreetmap.de');
  const effectiveDelay =
    options?.minIntervalMs !== undefined
      ? options.minIntervalMs
      : isPublicEndpoint
        ? PUBLIC_MIN_INTERVAL_MS + 150
        : 0;

  if (!slowCachedLocally && !fastReusedFromExisting && !fastResult.cached && effectiveDelay > 0) {
    await waitWithAbort(effectiveDelay, options?.signal);
  }

  const slowResult =
    slowCachedLocally ??
    (await fetchWalkingIsochrones(
      {
        origin: params.origin,
        walkingSpeedKmh: 3.0,
        contoursMinutes: contours,
        layers: params.layers,
      },
      options,
    ));

  return buildIsochroneSpeedComparison(fastResult, slowResult);
}

/**
 * Gera camada GeoLayer de visualização comparativa para MODO B (sobreposição) ou MODO C (diferença espacial).
 */
export function buildIsochroneComparisonGeoLayer(
  comparison: IsochroneComparisonResult,
  mode: 'overlay' | 'difference',
  diffContourMinutes: 5 | 10 | 15 = 15,
): GeoLayer {
  if (mode === 'overlay') {
    const style: LayerStyle = {
      ...DEFAULT_LAYER_STYLE,
      fillColor: '#0f766e',
      strokeColor: '#0f172a',
      strokeWidth: 1.8,
      opacity: 0.24,
      symbologyMode: 'categorized',
      classificationField: 'overlay_label',
      categoryRules: [
        {value: '4,8 km/h · 15 min', color: '#0d9488', label: '4,8 km/h · 15 min'},
        {value: '4,8 km/h · 10 min', color: '#0284c7', label: '4,8 km/h · 10 min'},
        {value: '4,8 km/h · 5 min', color: '#0369a1', label: '4,8 km/h · 5 min'},
        {value: '3,0 km/h · 15 min', color: '#d97706', label: '3,0 km/h · 15 min'},
        {value: '3,0 km/h · 10 min', color: '#ea580c', label: '3,0 km/h · 10 min'},
        {value: '3,0 km/h · 5 min', color: '#b45309', label: '3,0 km/h · 5 min'},
      ],
      extrude3D: false,
    };

    return {
      id: 'layer-isochrones-comparison',
      name: 'Comparação Sobreposta (4,8 vs 3,0 km/h)',
      kind: 'vector',
      groupId: 'grp-study',
      visible: true,
      isConnected: true,
      data: comparison.overlayFeatureCollection,
      style,
      defaultStyle: {...style},
      filter: {enabled: false, field: '', operator: '=', value: ''},
      metadata: {
        sourceName: `${comparison.fastResult.sourceEngine} · Comparação Sobreposta`,
        sourceOrigin: 'external-service',
        loadedAt: comparison.computedAt,
        originalCrs: 'EPSG:4326',
        license: 'OpenStreetMap road network · Valhalla Routing Engine',
        serviceUrl: comparison.fastResult.endpointUrl,
        serviceType: 'valhalla-isochrone',
        fetchedCount: comparison.overlayFeatureCollection.features.length,
      },
    };
  }

  const filteredFeatures = comparison.differenceFeatureCollection.features.filter(
    (f) => Number(f.properties?.contour_minutes ?? f.properties?.contour) === diffContourMinutes,
  );

  const style: LayerStyle = {
    ...DEFAULT_LAYER_STYLE,
    fillColor: '#0284c7',
    strokeColor: '#0f172a',
    strokeWidth: 1.8,
    opacity: 0.42,
    symbologyMode: 'categorized',
    classificationField: 'diff_zone',
    categoryRules: [
      {value: 'comum', color: '#0284c7', label: 'Área comum (4,8 e 3,0 km/h)'},
      {value: 'somente_4_8', color: '#16a34a', label: 'Alcançável somente a 4,8 km/h'},
      {value: 'somente_3_0', color: '#d97706', label: 'Alcançável somente a 3,0 km/h'},
    ],
    extrude3D: false,
  };

  return {
    id: 'layer-isochrones-comparison',
    name: `Diferença Espacial (${diffContourMinutes} min)`,
    kind: 'vector',
    groupId: 'grp-study',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: filteredFeatures,
    },
    style,
    defaultStyle: {...style},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: `${comparison.fastResult.sourceEngine} · Diferença Espacial (${diffContourMinutes} min)`,
      sourceOrigin: 'external-service',
      loadedAt: comparison.computedAt,
      originalCrs: 'EPSG:4326',
      license: 'OpenStreetMap road network · Valhalla Routing Engine',
      serviceUrl: comparison.fastResult.endpointUrl,
      serviceType: 'valhalla-isochrone',
      fetchedCount: filteredFeatures.length,
    },
  };
}

