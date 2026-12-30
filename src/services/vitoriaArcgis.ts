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
import {VITORIA_OFFICIAL_SERVICES} from '../constants/basemaps';
import type {
  AnalysisDomainRole,
  ArcGisRendererInfo,
  ArcGisRendererRule,
  DiscoveredArcGisLayer,
  DiscoveredArcGisService,
} from '../types/geoarch';
import {validateAndNormalizeToWgs84} from '../utils/crs';
import {
  clipLineToStudyArea,
  clipPointsToStudyArea,
  clipPolygonToStudyArea,
} from '../utils/spatialAnalysis';

export interface CatalogEntryDef {
  serviceId: 'DadosAbertos' | 'HubGeoweb';
  layerId: number;
  label: string;
  domainRole: AnalysisDomainRole;
  color: string;
  extrude3D?: boolean;
  defaultSelected?: boolean;
}

export const VITORIA_INITIAL_CATALOG: CatalogEntryDef[] = [
  // DadosAbertos
  {
    serviceId: 'DadosAbertos',
    layerId: 20,
    label: 'Edificações (PMV)',
    domainRole: 'buildings',
    color: '#0f766e',
    extrude3D: true,
    defaultSelected: true,
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 19,
    label: 'Lotes (PMV)',
    domainRole: 'parcels',
    color: '#94a3b8',
    defaultSelected: true,
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 21,
    label: 'Quadras (PMV)',
    domainRole: 'blocks',
    color: '#64748b',
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 0,
    label: 'Equipamentos Públicos (PMV)',
    domainRole: 'amenities',
    color: '#7c3aed',
    defaultSelected: true,
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 1,
    label: 'Pontos de Ônibus (PMV)',
    domainRole: 'amenities',
    color: '#d97706',
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 3,
    label: 'Praças (PMV)',
    domainRole: 'amenities',
    color: '#16a34a',
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 5,
    label: 'Bairros (PMV)',
    domainRole: 'landuse',
    color: '#475569',
  },
  {
    serviceId: 'DadosAbertos',
    layerId: 6,
    label: 'Ciclovias (PMV)',
    domainRole: 'roads',
    color: '#0d9488',
  },

  // HubGeoweb
  {
    serviceId: 'HubGeoweb',
    layerId: 4,
    label: 'Árvores (PMV)',
    domainRole: 'vegetation',
    color: '#15803d',
    defaultSelected: true,
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 38,
    label: 'Parques e Áreas Protegidas (PMV)',
    domainRole: 'vegetation',
    color: '#047857',
    defaultSelected: true,
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 58,
    label: 'Zoneamento Urbanístico (PMV)',
    domainRole: 'landuse',
    color: '#0284c7',
    defaultSelected: true,
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 21,
    label: 'Educação (PMV)',
    domainRole: 'amenities',
    color: '#6366f1',
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 48,
    label: 'Saúde (PMV)',
    domainRole: 'amenities',
    color: '#dc2626',
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 47,
    label: 'Rede Socioassistencial (PMV)',
    domainRole: 'amenities',
    color: '#9333ea',
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 32,
    label: 'Limites dos Bairros — Lei 8611/13 (PMV)',
    domainRole: 'landuse',
    color: '#334155',
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 44,
    label: 'População por Bairro 2022 (PMV)',
    domainRole: 'other',
    color: '#4f46e5',
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 15,
    label: 'Curvas de Nível Mestras (PMV)',
    domainRole: 'topography',
    color: '#b45309',
  },
  {
    serviceId: 'HubGeoweb',
    layerId: 16,
    label: 'Curvas de Nível Intermediárias (PMV)',
    domainRole: 'topography',
    color: '#d97706',
  },
];

export interface ArcGisQueryProgress {
  layerName: string;
  fetchedCount: number;
  totalCount: number | null;
  page: number;
}

export interface ArcGisLayerQueryResult {
  layerMeta: DiscoveredArcGisLayer;
  data: FeatureCollection<Geometry>;
  rawFetchedCount: number;
  clippedCount: number;
  truncatedByLimit: boolean;
  reprojectedFromCrs: string | null;
  discardedInvalidCount: number;
  pagesFetched: number;
  queriedAt: string;
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function classifyArcGisError(err: unknown, url?: string): {
  message: string;
  isCorsError: boolean;
} {
  if (isAbortError(err)) {
    return {message: 'Operação cancelada pelo usuário.', isCorsError: false};
  }
  const raw = err instanceof Error ? err.message : String(err ?? 'Erro desconhecido');
  const lower = raw.toLowerCase();
  const isCors =
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('cors');

  if (isCors) {
    return {
      isCorsError: true,
      message:
        `Bloqueio de rede ou CORS ao acessar ${url || 'o servidor ArcGIS de Vitória'}. ` +
        'O navegador impediu a resposta direta sem cabeçalho Access-Control-Allow-Origin ou houve queda de conexão. ' +
        'As demais fontes (OpenStreetMap e arquivos locais) seguem operacionais; para ambientes com restrição CORS, utilize o proxy FastAPI opcional documentado em optional_backend/fastapi_arcgis_proxy.py.',
    };
  }
  return {message: raw, isCorsError: false};
}

async function fetchJsonWithRetry<T>(
  url: string,
  signal?: AbortSignal,
  retries = 2,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Consulta cancelada.', 'AbortError');
    }
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort, {once: true});

      try {
        const res = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
        });
        if (!res.ok) {
          if ((res.status === 429 || res.status >= 500) && attempt < retries) {
            throw new Error(`HTTP ${res.status}`);
          }
          throw new Error(`Servidor ArcGIS retornou HTTP ${res.status}.`);
        }
        const json = (await res.json()) as T & {error?: {code?: number; message?: string}};
        if (json && typeof json === 'object' && 'error' in json && json.error) {
          throw new Error(json.error.message || `Erro ArcGIS (${json.error.code ?? 'desconhecido'})`);
        }
        return json;
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onParentAbort);
      }
    } catch (err) {
      lastError = err;
      if (signal?.aborted || isAbortError(err)) {
        throw new DOMException('Consulta cancelada.', 'AbortError');
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

function inferCatalogDomainFromName(name: string, serviceId: string, layerId: number): AnalysisDomainRole {
  const catalogMatch = VITORIA_INITIAL_CATALOG.find(
    (c) => c.serviceId === serviceId && c.layerId === layerId,
  );
  if (catalogMatch) return catalogMatch.domainRole;

  const low = name.toLowerCase();
  if (/edifica|constru/.test(low)) return 'buildings';
  if (/\blote/.test(low)) return 'parcels';
  if (/quadra/.test(low)) return 'blocks';
  if (/árvor|arvor|parque|vegeta|verde|mata|app|conserva/.test(low)) return 'vegetation';
  if (/rua|viári|viari|ciclov|logradouro|estrada|trilha|passeio/.test(low)) return 'roads';
  if (/equipament|escola|educa|saúd|saud|ônibus|onibus|táxi|taxi|hospital|social|praça|praca/.test(low)) {
    return 'amenities';
  }
  if (/zoneamento|bairro|uso/.test(low)) return 'landuse';
  if (/curva|nível|nivel|altimet|relevo/.test(low)) return 'topography';
  return 'other';
}

export async function discoverArcGisService(
  serviceId: 'DadosAbertos' | 'HubGeoweb' | string,
  serviceUrl: string,
  serviceName?: string,
  signal?: AbortSignal,
): Promise<DiscoveredArcGisService> {
  const cleanUrl = serviceUrl.trim().replace(/\/$/, '');
  const now = new Date().toISOString();

  try {
    const raw = await fetchJsonWithRetry<{
      serviceDescription?: string;
      mapName?: string;
      spatialReference?: {wkid?: number; latestWkid?: number};
      maxRecordCount?: number;
      supportedQueryFormats?: string;
      layers?: Array<{
        id: number;
        name: string;
        subLayerIds?: number[] | null;
      }>;
    }>(`${cleanUrl}?f=json`, signal, 2);

    const formats = (raw.supportedQueryFormats ?? 'JSON')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const supportsGeoJson = formats.some((f) => f.toLowerCase() === 'geojson');
    const maxRec = Number(raw.maxRecordCount) || 1000;
    const srWkid = raw.spatialReference?.latestWkid ?? raw.spatialReference?.wkid ?? null;

    const layers: DiscoveredArcGisLayer[] = (raw.layers ?? [])
      .filter((l) => !Array.isArray(l.subLayerIds) || l.subLayerIds.length === 0)
      .map((l) => {
        const highlight = VITORIA_INITIAL_CATALOG.find(
          (c) => c.serviceId === serviceId && c.layerId === l.id,
        );
        return {
          serviceId,
          serviceUrl: cleanUrl,
          layerId: l.id,
          name: l.name,
          geometryType: 'Desconhecido',
          maxRecordCount: maxRec,
          supportsPagination: true,
          supportedQueryFormats: formats,
          supportsGeoJson,
          spatialReferenceWkid: srWkid,
          fields: [],
          catalogDomain: inferCatalogDomainFromName(l.name, serviceId, l.id),
          isCatalogHighlight: Boolean(highlight),
        };
      });

    return {
      id: serviceId,
      name: serviceName || raw.mapName || serviceId,
      url: cleanUrl,
      status: 'ready',
      spatialReferenceWkid: srWkid,
      maxRecordCount: maxRec,
      supportedQueryFormats: formats,
      lastCheckedAt: now,
      layers,
    };
  } catch (err) {
    const diag = classifyArcGisError(err, cleanUrl);
    return {
      id: serviceId,
      name: serviceName || serviceId,
      url: cleanUrl,
      status: 'error',
      errorMessage: diag.message,
      isCorsError: diag.isCorsError,
      spatialReferenceWkid: null,
      maxRecordCount: 1000,
      supportedQueryFormats: [],
      lastCheckedAt: now,
      layers: [],
    };
  }
}

interface EsriSymbolJson {
  color?: number[];
  outline?: {
    color?: number[];
    width?: number;
  };
}

interface EsriRendererJson {
  type?: string;
  field1?: string;
  field2?: string;
  defaultSymbol?: EsriSymbolJson;
  symbol?: EsriSymbolJson;
  uniqueValueInfos?: Array<{
    value?: string | number;
    label?: string;
    symbol?: EsriSymbolJson;
  }>;
}

function esriColorToHex(rgba?: number[]): string | undefined {
  if (!Array.isArray(rgba) || rgba.length < 3) return undefined;
  const r = Math.max(0, Math.min(255, Math.round(Number(rgba[0]) || 0)));
  const g = Math.max(0, Math.min(255, Math.round(Number(rgba[1]) || 0)));
  const b = Math.max(0, Math.min(255, Math.round(Number(rgba[2]) || 0)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function parseEsriRenderer(rawRenderer?: EsriRendererJson | null): ArcGisRendererInfo | null {
  if (!rawRenderer || !rawRenderer.type) return null;
  if (rawRenderer.type === 'uniqueValue') {
    const rules: ArcGisRendererRule[] = [];
    for (const info of rawRenderer.uniqueValueInfos ?? []) {
      const val = info.value !== undefined && info.value !== null ? String(info.value).trim() : '';
      const color = esriColorToHex(info.symbol?.color);
      if (!val || !color) continue;
      rules.push({
        value: val,
        label: info.label ? String(info.label).trim() : val,
        color,
        outlineColor: esriColorToHex(info.symbol?.outline?.color),
        outlineWidth:
          typeof info.symbol?.outline?.width === 'number' ? info.symbol.outline.width : undefined,
      });
    }
    return {
      type: 'uniqueValue',
      field: rawRenderer.field1 || rawRenderer.field2 || undefined,
      defaultColor: esriColorToHex(rawRenderer.defaultSymbol?.color),
      defaultOutlineColor: esriColorToHex(rawRenderer.defaultSymbol?.outline?.color),
      defaultOutlineWidth:
        typeof rawRenderer.defaultSymbol?.outline?.width === 'number'
          ? rawRenderer.defaultSymbol.outline.width
          : undefined,
      rules,
    };
  }
  if (rawRenderer.type === 'simple') {
    return {
      type: 'simple',
      defaultColor: esriColorToHex(rawRenderer.symbol?.color),
      defaultOutlineColor: esriColorToHex(rawRenderer.symbol?.outline?.color),
      defaultOutlineWidth:
        typeof rawRenderer.symbol?.outline?.width === 'number'
          ? rawRenderer.symbol.outline.width
          : undefined,
      rules: [],
    };
  }
  return {
    type: 'other',
    rules: [],
  };
}

export async function fetchArcGisLayerMetadata(
  serviceUrl: string,
  layerId: number,
  serviceId = 'ArcGIS',
  signal?: AbortSignal,
): Promise<DiscoveredArcGisLayer> {
  const cleanUrl = serviceUrl.trim().replace(/\/$/, '');
  const raw = await fetchJsonWithRetry<{
    id: number;
    name: string;
    type?: string;
    description?: string;
    copyrightText?: string;
    geometryType?: string;
    maxRecordCount?: number;
    supportedQueryFormats?: string;
    extent?: {spatialReference?: {wkid?: number; latestWkid?: number}};
    advancedQueryCapabilities?: {
      supportsPagination?: boolean;
      supportsOrderBy?: boolean;
    };
    drawingInfo?: {
      renderer?: EsriRendererJson;
    };
    fields?: Array<{name: string; type: string; alias?: string}>;
  }>(`${cleanUrl}/${layerId}?f=json`, signal, 2);

  if (raw.type === 'Group Layer') {
    throw new Error(`A camada "${raw.name}" (ID ${layerId}) é um grupo contêiner e não possui feições consultáveis.`);
  }

  const formats = (raw.supportedQueryFormats ?? 'JSON')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const supportsGeoJson = formats.some((f) => f.toLowerCase() === 'geojson');
  const srWkid =
    raw.extent?.spatialReference?.latestWkid ?? raw.extent?.spatialReference?.wkid ?? null;

  const highlight = VITORIA_INITIAL_CATALOG.find(
    (c) => c.serviceId === serviceId && c.layerId === layerId,
  );

  return {
    serviceId,
    serviceUrl: cleanUrl,
    layerId: raw.id ?? layerId,
    name: raw.name ?? `Camada ${layerId}`,
    geometryType: raw.geometryType ?? 'esriGeometryPolygon',
    maxRecordCount: Number(raw.maxRecordCount) || 1000,
    supportsPagination: raw.advancedQueryCapabilities?.supportsPagination ?? false,
    supportedQueryFormats: formats,
    supportsGeoJson,
    spatialReferenceWkid: srWkid,
    fields: raw.fields ?? [],
    catalogDomain: inferCatalogDomainFromName(raw.name ?? '', serviceId, layerId),
    isCatalogHighlight: Boolean(highlight),
    metadataLoadedAt: new Date().toISOString(),
    description: typeof raw.description === 'string' ? raw.description.trim() : undefined,
    copyrightText: typeof raw.copyrightText === 'string' ? raw.copyrightText.trim() : undefined,
    renderer: parseEsriRenderer(raw.drawingInfo?.renderer),
  };
}

/**
 * Converte geometrias Esri JSON (rings / paths / x,y / points) para GeoJSON padrão caso f=geojson não esteja disponível.
 */
function esriFeaturesToGeoJson(
  esriFeatures: Array<{
    attributes?: Record<string, unknown>;
    geometry?: {
      x?: number;
      y?: number;
      points?: number[][];
      paths?: number[][][];
      rings?: number[][][];
    };
  }>,
): FeatureCollection<Geometry> {
  const out: Feature<Geometry>[] = [];

  for (const ef of esriFeatures) {
    const g = ef.geometry;
    if (!g) continue;
    let geometry: Geometry | null = null;

    if (typeof g.x === 'number' && typeof g.y === 'number') {
      geometry = {type: 'Point', coordinates: [g.x, g.y]};
    } else if (Array.isArray(g.points)) {
      geometry = {type: 'MultiPoint', coordinates: g.points};
    } else if (Array.isArray(g.paths)) {
      geometry =
        g.paths.length === 1
          ? {type: 'LineString', coordinates: g.paths[0]}
          : {type: 'MultiLineString', coordinates: g.paths};
    } else if (Array.isArray(g.rings)) {
      geometry = {type: 'Polygon', coordinates: g.rings};
    }

    if (geometry) {
      out.push({
        type: 'Feature',
        properties: ef.attributes ?? {},
        geometry,
      });
    }
  }

  return {type: 'FeatureCollection', features: out};
}

function buildSpatialQueryGeometryParams(
  bbox: [number, number, number, number],
  _studyPolygon?: Feature<Polygon | MultiPolygon> | null,
): {geometry: string; geometryType: string} {
  // Usar envelope compacto (BBOX) na requisição GET para não exceder limites de WAF/URL
  // (ex: círculos com 64 vértices geram HTTP 406), aplicando o recorte geométrico exato via Turf.js em seguida.
  return {
    geometryType: 'esriGeometryEnvelope',
    geometry: JSON.stringify({
      xmin: Number(bbox[0].toFixed(6)),
      ymin: Number(bbox[1].toFixed(6)),
      xmax: Number(bbox[2].toFixed(6)),
      ymax: Number(bbox[3].toFixed(6)),
      spatialReference: {wkid: 4326},
    }),
  };
}

export interface QueryArcGisLayerOptions {
  serviceUrl: string;
  layerId: number;
  serviceId?: string;
  bbox: [number, number, number, number];
  studyFeature?: Feature<Polygon | MultiPolygon> | null;
  maxFeaturesSafetyCap?: number;
  signal?: AbortSignal;
  onProgress?: (progress: ArcGisQueryProgress) => void;
}

export async function queryArcGisLayerWithPagination(
  options: QueryArcGisLayerOptions,
): Promise<ArcGisLayerQueryResult> {
  const {
    serviceUrl,
    layerId,
    serviceId = 'ArcGIS',
    bbox,
    studyFeature = null,
    maxFeaturesSafetyCap = 25000,
    signal,
    onProgress,
  } = options;

  const cleanUrl = serviceUrl.trim().replace(/\/$/, '');
  const layerMeta = await fetchArcGisLayerMetadata(cleanUrl, layerId, serviceId, signal);
  const queryUrl = `${cleanUrl}/${layerId}/query`;
  const spatialParams = buildSpatialQueryGeometryParams(bbox, studyFeature);
  const pageSize = Math.min(Math.max(layerMeta.maxRecordCount, 200), 2000);
  const useGeoJson = layerMeta.supportsGeoJson;

  // Consultar contagem total prévia para exibir progresso real
  let totalCount: number | null = null;
  try {
    const countParams = new URLSearchParams({
      where: '1=1',
      geometry: spatialParams.geometry,
      geometryType: spatialParams.geometryType,
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '4326',
      returnCountOnly: 'true',
      f: 'json',
    });
    const countJson = await fetchJsonWithRetry<{count?: number}>(
      `${queryUrl}?${countParams.toString()}`,
      signal,
      1,
    );
    if (typeof countJson.count === 'number') {
      totalCount = countJson.count;
    }
  } catch {
    // Alguns servidores não habilitam returnCountOnly; segue normalmente por exceededTransferLimit
  }

  const collected: Feature<Geometry>[] = [];
  let pagesFetched = 0;
  let truncatedByLimit = false;

  if (totalCount === 0) {
    onProgress?.({
      layerName: layerMeta.name,
      fetchedCount: 0,
      totalCount: 0,
      page: 1,
    });
  } else if (layerMeta.supportsPagination) {
    let offset = 0;
    while (collected.length < maxFeaturesSafetyCap) {
      if (signal?.aborted) {
        throw new DOMException('Consulta cancelada.', 'AbortError');
      }
      pagesFetched += 1;
      const params = new URLSearchParams({
        where: '1=1',
        geometry: spatialParams.geometry,
        geometryType: spatialParams.geometryType,
        spatialRel: 'esriSpatialRelIntersects',
        inSR: '4326',
        outSR: '4326',
        outFields: '*',
        returnGeometry: 'true',
        resultOffset: String(offset),
        resultRecordCount: String(pageSize),
        f: useGeoJson ? 'geojson' : 'json',
      });

      const resp = await fetchJsonWithRetry<{
        type?: string;
        features?: Array<Feature<Geometry> | Record<string, unknown>>;
        exceededTransferLimit?: boolean;
        properties?: {exceededTransferLimit?: boolean};
      }>(`${queryUrl}?${params.toString()}`, signal, 2);

      const pageFc: FeatureCollection<Geometry> = useGeoJson
        ? {
            type: 'FeatureCollection',
            features: (resp.features ?? []) as Feature<Geometry>[],
          }
        : esriFeaturesToGeoJson((resp.features ?? []) as never[]);

      if (pageFc.features.length === 0) {
        break;
      }

      collected.push(...pageFc.features);
      onProgress?.({
        layerName: layerMeta.name,
        fetchedCount: collected.length,
        totalCount,
        page: pagesFetched,
      });

      const exceeded =
        resp.exceededTransferLimit === true || resp.properties?.exceededTransferLimit === true;

      if (totalCount !== null && collected.length >= totalCount) {
        break;
      }
      if (!exceeded && pageFc.features.length < pageSize) {
        break;
      }
      if (!exceeded && totalCount === null) {
        break;
      }

      offset += pageFc.features.length;
      if (collected.length >= maxFeaturesSafetyCap) {
        truncatedByLimit = true;
        break;
      }
    }
  } else {
    // Fallback por OBJECTIDs quando o servidor ArcGIS não suporta paginação por resultOffset
    const idParams = new URLSearchParams({
      where: '1=1',
      geometry: spatialParams.geometry,
      geometryType: spatialParams.geometryType,
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '4326',
      returnIdsOnly: 'true',
      f: 'json',
    });
    const idRes = await fetchJsonWithRetry<{objectIds?: number[]}>(
      `${queryUrl}?${idParams.toString()}`,
      signal,
      2,
    );
    const objectIds = idRes.objectIds ?? [];
    totalCount = objectIds.length;

    for (let i = 0; i < objectIds.length; i += pageSize) {
      if (collected.length >= maxFeaturesSafetyCap) {
        truncatedByLimit = true;
        break;
      }
      pagesFetched += 1;
      const chunk = objectIds.slice(i, i + pageSize);
      const chunkParams = new URLSearchParams({
        objectIds: chunk.join(','),
        outSR: '4326',
        outFields: '*',
        returnGeometry: 'true',
        f: useGeoJson ? 'geojson' : 'json',
      });
      const resp = await fetchJsonWithRetry<{
        features?: Array<Feature<Geometry> | Record<string, unknown>>;
      }>(`${queryUrl}?${chunkParams.toString()}`, signal, 2);

      const pageFc: FeatureCollection<Geometry> = useGeoJson
        ? {
            type: 'FeatureCollection',
            features: (resp.features ?? []) as Feature<Geometry>[],
          }
        : esriFeaturesToGeoJson((resp.features ?? []) as never[]);

      collected.push(...pageFc.features);
      onProgress?.({
        layerName: layerMeta.name,
        fetchedCount: collected.length,
        totalCount,
        page: pagesFetched,
      });
    }
  }

  // Validar explicitamente coordenadas e reprojetar caso o servidor retorne SIRGAS 2000 UTM 24S ou 3857
  const normalized = validateAndNormalizeToWgs84(
    {type: 'FeatureCollection', features: collected},
    layerMeta.spatialReferenceWkid,
  );

  // Recorte geométrico real pelo perímetro exato da área de estudo (não apenas BBOX)
  let finalFeatures = normalized.data.features;
  if (studyFeature) {
    const studyBbox = turf.bbox(studyFeature) as [number, number, number, number];
    const clipped: Feature<Geometry>[] = [];

    for (const f of normalized.data.features) {
      if (!f.geometry) continue;
      if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') {
        let origAreaM2: number | null = null;
        try {
          origAreaM2 = turf.area(f);
        } catch {
          origAreaM2 = null;
        }
        const pieces = clipPolygonToStudyArea(
          f as Feature<Polygon | MultiPolygon>,
          studyFeature,
          studyBbox,
        );
        for (const p of pieces) {
          let clippedAreaM2: number | null = null;
          try {
            clippedAreaM2 = turf.area(p);
          } catch {
            clippedAreaM2 = null;
          }
          const isClipped =
            origAreaM2 !== null &&
            clippedAreaM2 !== null &&
            clippedAreaM2 < origAreaM2 * 0.999;
          p.properties = {
            ...(p.properties ?? {}),
            ...(origAreaM2 !== null ? {_geoarch_orig_area_m2: origAreaM2} : {}),
            ...(isClipped ? {_geoarch_clipped: true} : {}),
          };
          clipped.push(p);
        }
      } else if (f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString') {
        clipped.push(
          ...clipLineToStudyArea(
            f as Feature<LineString | MultiLineString>,
            studyFeature,
            studyBbox,
          ),
        );
      } else if (f.geometry.type === 'Point' || f.geometry.type === 'MultiPoint') {
        clipped.push(
          ...clipPointsToStudyArea(
            f as Feature<Point | MultiPoint>,
            studyFeature,
            studyBbox,
          ),
        );
      }
    }
    finalFeatures = clipped;
  }

  return {
    layerMeta,
    data: {type: 'FeatureCollection', features: finalFeatures},
    rawFetchedCount: collected.length,
    clippedCount: finalFeatures.length,
    truncatedByLimit,
    reprojectedFromCrs: normalized.reprojected ? normalized.detectedSourceCrs : null,
    discardedInvalidCount: normalized.discardedInvalidCount,
    pagesFetched,
    queriedAt: new Date().toISOString(),
  };
}

const singleFeatureCache = new Map<string, Record<string, unknown>>();

/**
 * Consulta complementar sob demanda de atributos completos para um OBJECTID específico validado,
 * com cache em memória para evitar requisições repetidas ao servidor ArcGIS REST.
 */
export async function fetchArcGisFeatureByObjectId(
  layerServiceUrl: string,
  objectId: number,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  if (!Number.isInteger(objectId) || objectId < 0) {
    throw new Error('Identificador OBJECTID inválido para consulta complementar.');
  }
  const cleanLayerUrl = layerServiceUrl.trim().replace(/\/$/, '');
  const cacheKey = `${cleanLayerUrl}::${objectId}`;
  const cached = singleFeatureCache.get(cacheKey);
  if (cached) return {...cached};

  const params = new URLSearchParams({
    objectIds: String(objectId),
    outFields: '*',
    returnGeometry: 'false',
    f: 'json',
  });
  const resp = await fetchJsonWithRetry<{
    features?: Array<{attributes?: Record<string, unknown>}>;
  }>(`${cleanLayerUrl}/query?${params.toString()}`, signal, 1);

  const attrs = resp.features?.[0]?.attributes ?? null;
  if (attrs) {
    singleFeatureCache.set(cacheKey, attrs);
    return {...attrs};
  }
  return null;
}

/**
 * Executa tarefas assíncronas com limite de concorrência para não sobrecarregar o servidor GIS municipal.
 */
export async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 2,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      const idx = nextIdx++;
      results[idx] = await tasks[idx]();
    }
  }

  const workers = Array.from({length: Math.min(concurrency, tasks.length)}, () => worker());
  await Promise.all(workers);
  return results;
}

export interface MunicipalSlotMapping {
  slotId: string;
  serviceId: 'DadosAbertos' | 'HubGeoweb';
  layerId: number;
  expectedName: string;
  searchKeywords: string[];
  domainRole: AnalysisDomainRole;
  extrude3D?: boolean;
  note?: string;
}

export const MUNICIPAL_SLOT_SERVICE_MAP: Record<string, MunicipalSlotMapping | null> = {
  'mun-limite': {
    slotId: 'mun-limite',
    serviceId: 'HubGeoweb',
    layerId: 57,
    expectedName: 'Região administrativa - Lei 8611-13',
    searchKeywords: ['região administrativa', 'limite'],
    domainRole: 'landuse',
    note: 'Equivalente oficial às Regiões Administrativas do município de Vitória (Lei 8611/13).',
  },
  'mun-bairros': {
    slotId: 'mun-bairros',
    serviceId: 'DadosAbertos',
    layerId: 5,
    expectedName: 'Bairro',
    searchKeywords: ['bairro'],
    domainRole: 'landuse',
  },
  'mun-quadras': {
    slotId: 'mun-quadras',
    serviceId: 'DadosAbertos',
    layerId: 21,
    expectedName: 'Parcelamento - Quadra',
    searchKeywords: ['quadra'],
    domainRole: 'blocks',
  },
  'mun-lotes': {
    slotId: 'mun-lotes',
    serviceId: 'DadosAbertos',
    layerId: 19,
    expectedName: 'Parcelamento - Lote',
    searchKeywords: ['lote'],
    domainRole: 'parcels',
  },
  'mun-edificacoes': {
    slotId: 'mun-edificacoes',
    serviceId: 'DadosAbertos',
    layerId: 20,
    expectedName: 'Edificações',
    searchKeywords: ['edifica'],
    domainRole: 'buildings',
    extrude3D: true,
  },
  'mun-mdt': {
    slotId: 'mun-mdt',
    serviceId: 'HubGeoweb',
    layerId: 15,
    expectedName: 'Curva de Nível Mestra (5x5)',
    searchKeywords: ['curva de nível mestra', 'curva'],
    domainRole: 'topography',
    note: 'Curvas de nível mestras vetoriais oficiais do Hub Geoweb.',
  },
  'mun-arborizacao': {
    slotId: 'mun-arborizacao',
    serviceId: 'HubGeoweb',
    layerId: 4,
    expectedName: 'Árvore',
    searchKeywords: ['árvore', 'arvore'],
    domainRole: 'vegetation',
  },
  'mun-ucs': {
    slotId: 'mun-ucs',
    serviceId: 'HubGeoweb',
    layerId: 38,
    expectedName: 'Parque e área protegida',
    searchKeywords: ['parque', 'área protegida', 'monumentos naturais'],
    domainRole: 'vegetation',
  },
  'mun-hidrografia': {
    slotId: 'mun-hidrografia',
    serviceId: 'HubGeoweb',
    layerId: 18,
    expectedName: 'Drenagem - Trecho de Rede',
    searchKeywords: ['drenagem', 'nascente'],
    domainRole: 'other',
  },
  'mun-viario': {
    slotId: 'mun-viario',
    serviceId: 'DadosAbertos',
    layerId: 4,
    expectedName: 'Rua, Avenida, Beco, etc.',
    searchKeywords: ['rua', 'estrutura viária', 'logradouro'],
    domainRole: 'roads',
  },
  'mun-equipamentos': {
    slotId: 'mun-equipamentos',
    serviceId: 'DadosAbertos',
    layerId: 0,
    expectedName: 'Equipamento Público',
    searchKeywords: ['equipamento público', 'equipamento'],
    domainRole: 'amenities',
  },
  'mun-onibus': {
    slotId: 'mun-onibus',
    serviceId: 'DadosAbertos',
    layerId: 1,
    expectedName: 'Ponto de ônibus',
    searchKeywords: ['ponto de ônibus', 'ônibus'],
    domainRole: 'amenities',
  },
  'mun-ciclovias': {
    slotId: 'mun-ciclovias',
    serviceId: 'DadosAbertos',
    layerId: 6,
    expectedName: 'Ciclovia (Existente)',
    searchKeywords: ['ciclovia'],
    domainRole: 'roads',
  },
  'mun-calcadas': null,
  'mun-zoneamento': {
    slotId: 'mun-zoneamento',
    serviceId: 'HubGeoweb',
    layerId: 58,
    expectedName: 'Zoneamento urbanístico - PDU 2018',
    searchKeywords: ['zoneamento', 'pdu'],
    domainRole: 'landuse',
    note: 'Zoneamento Urbanístico — PDU 2018 (HubGeoweb ID 58). Nota de procedência: a descrição REST deste serviço menciona a Lei nº 6.705/2006; confira o campo "ano" das feições e os documentos legais oficiais da PMV.',
  },
};

export interface ResolvedMunicipalTarget {
  slotId: string;
  serviceId: 'DadosAbertos' | 'HubGeoweb';
  serviceUrl: string;
  layerId: number;
  layerName: string;
  domainRole: AnalysisDomainRole;
  extrude3D?: boolean;
  verifiedInServiceCatalog: boolean;
  note?: string;
}

/**
 * Resolve e valida o serviço oficial e o ID da camada para um slot da Estrutura Municipal de Vitória,
 * conferindo contra os metadados descobertos do MapServer antes de executar a consulta.
 */
export function resolveMunicipalSlotOfficialSource(
  slotId: string,
  discoveredServices?: Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>,
  customUrls?: {dadosAbertosUrl?: string; hubGeowebUrl?: string},
): ResolvedMunicipalTarget | null {
  const mapping = MUNICIPAL_SLOT_SERVICE_MAP[slotId];
  if (!mapping) return null;

  const defaultSvc = VITORIA_OFFICIAL_SERVICES[mapping.serviceId];
  const serviceUrl =
    mapping.serviceId === 'DadosAbertos'
      ? customUrls?.dadosAbertosUrl || defaultSvc.url
      : customUrls?.hubGeowebUrl || defaultSvc.url;

  const svcMeta = discoveredServices?.[mapping.serviceId];
  if (svcMeta && svcMeta.status === 'ready' && svcMeta.layers.length > 0) {
    const byId = svcMeta.layers.find((l) => l.layerId === mapping.layerId);
    if (byId) {
      return {
        slotId,
        serviceId: mapping.serviceId,
        serviceUrl,
        layerId: byId.layerId,
        layerName: byId.name,
        domainRole: mapping.domainRole,
        extrude3D: mapping.extrude3D,
        verifiedInServiceCatalog: true,
        note: mapping.note,
      };
    }

    const byKeyword = svcMeta.layers.find((l) => {
      const low = l.name.toLowerCase();
      return mapping.searchKeywords.some((kw) => low.includes(kw));
    });
    if (byKeyword) {
      return {
        slotId,
        serviceId: mapping.serviceId,
        serviceUrl,
        layerId: byKeyword.layerId,
        layerName: byKeyword.name,
        domainRole: mapping.domainRole,
        extrude3D: mapping.extrude3D,
        verifiedInServiceCatalog: true,
        note: mapping.note,
      };
    }
  }

  return {
    slotId,
    serviceId: mapping.serviceId,
    serviceUrl,
    layerId: mapping.layerId,
    layerName: mapping.expectedName,
    domainRole: mapping.domainRole,
    extrude3D: mapping.extrude3D,
    verifiedInServiceCatalog: false,
    note: mapping.note,
  };
}
