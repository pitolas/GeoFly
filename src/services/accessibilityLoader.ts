import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
} from 'geojson';
import {DEFAULT_DATA_SOURCES, VITORIA_OFFICIAL_SERVICES} from '../constants/basemaps';
import type {
  AccessibilityAnalysisCategory,
  AccessibilityLoadProgress,
  AccessibilitySourceQueryRecord,
  DataSourceConfig,
  DataSourceOrigin,
  DiscoveredArcGisService,
  GeoLayer,
  IsochroneCalculationResult,
} from '../types/geoarch';
import {safePolygonUnion} from '../utils/isochroneGeometry';
import {resolveLayerSourceOrigin} from '../utils/spatialAnalysis';
import {fetchOsmCategoryInBbox, type OsmCategory} from './openData';
import {
  classifyArcGisError,
  isAbortError,
  queryArcGisLayerWithPagination,
  runWithConcurrency,
} from './vitoriaArcgis';

export interface AccessibilityCategoryMeta {
  id: AccessibilityAnalysisCategory;
  label: string;
  shortLabel: string;
  description: string;
  defaultSelected: boolean;
}

export const ACCESSIBILITY_CATEGORY_DEFS: AccessibilityCategoryMeta[] = [
  {
    id: 'educacao',
    label: 'Educação',
    shortLabel: 'Educação',
    description: 'Escolas, CMEIs, faculdades, ensino infantil, fundamental e superior (PMV + OSM).',
    defaultSelected: true,
  },
  {
    id: 'saude',
    label: 'Saúde',
    shortLabel: 'Saúde',
    description: 'UBS, US, hospitais, clínicas, CAPS e farmácias/unidades de saúde (PMV + OSM).',
    defaultSelected: true,
  },
  {
    id: 'assistencia',
    label: 'Assistência social',
    shortLabel: 'Assistência',
    description: 'CRAS, CREAS, centros de convivência e rede socioassistencial (PMV + OSM).',
    defaultSelected: true,
  },
  {
    id: 'outros_equipamentos',
    label: 'Outros equipamentos públicos',
    shortLabel: 'Outros equip.',
    description: 'Cultura, esporte/lazer, praças, administração pública e segurança (PMV + OSM).',
    defaultSelected: true,
  },
  {
    id: 'pontos_onibus',
    label: 'Pontos de ônibus',
    shortLabel: 'Ônibus',
    description: 'Paradas e pontos de transporte coletivo municipal e OSM.',
    defaultSelected: true,
  },
  {
    id: 'edificacoes',
    label: 'Edificações',
    shortLabel: 'Edificações',
    description: 'Contagem e área de implantação recortada nas faixas alcançáveis.',
    defaultSelected: true,
  },
  {
    id: 'lotes',
    label: 'Lotes',
    shortLabel: 'Lotes',
    description: 'Parcelamento fundiário alcançado e área recortada.',
    defaultSelected: true,
  },
  {
    id: 'quadras',
    label: 'Quadras',
    shortLabel: 'Quadras',
    description: 'Quadras urbanas intersectadas pela caminhada.',
    defaultSelected: true,
  },
  {
    id: 'arborizacao',
    label: 'Arborização',
    shortLabel: 'Arborização',
    description: 'Árvores cadastradas (pontos) e projeção de copa quando disponível.',
    defaultSelected: true,
  },
  {
    id: 'areas_verdes',
    label: 'Áreas verdes',
    shortLabel: 'Áreas verdes',
    description: 'Parques, praças, jardins e áreas protegidas.',
    defaultSelected: true,
  },
  {
    id: 'sistema_viario',
    label: 'Sistema viário',
    shortLabel: 'Sistema viário',
    description: 'Extensão de vias e ciclovias dentro das isócronas (com nota metodológica).',
    defaultSelected: true,
  },
];

export const DEFAULT_ACCESSIBILITY_CATEGORIES: AccessibilityAnalysisCategory[] =
  ACCESSIBILITY_CATEGORY_DEFS.filter((c) => c.defaultSelected).map((c) => c.id);

export interface LoadedAccessibilitySourceDataset {
  record: AccessibilitySourceQueryRecord;
  features: Feature<Geometry>[];
  layerName: string;
  sourceOrigin: DataSourceOrigin;
  serviceId?: 'DadosAbertos' | 'HubGeoweb' | 'OSM' | 'Local';
  arcgisLayerId?: number;
  serviceUrl?: string;
}

export interface AccessibilityDataBundle {
  union15MinFeature: Feature<Polygon | MultiPolygon>;
  unionBbox: [number, number, number, number];
  datasets: LoadedAccessibilitySourceDataset[];
  records: AccessibilitySourceQueryRecord[];
}

interface PmvTargetLayerSpec {
  key: string;
  serviceId: 'DadosAbertos' | 'HubGeoweb';
  defaultLayerId: number;
  fallbackName: string;
  searchKeywords: string[];
  categories: AccessibilityAnalysisCategory[];
}

const PMV_TARGET_SPECS: PmvTargetLayerSpec[] = [
  {
    key: 'da-equipamentos',
    serviceId: 'DadosAbertos',
    defaultLayerId: 0,
    fallbackName: 'Equipamento Público (PMV)',
    searchKeywords: ['equipamento público', 'equipamento'],
    categories: ['educacao', 'saude', 'assistencia', 'outros_equipamentos'],
  },
  {
    key: 'hub-educacao',
    serviceId: 'HubGeoweb',
    defaultLayerId: 21,
    fallbackName: 'Educação (PMV)',
    searchKeywords: ['educação', 'educacao'],
    categories: ['educacao'],
  },
  {
    key: 'hub-saude',
    serviceId: 'HubGeoweb',
    defaultLayerId: 48,
    fallbackName: 'Saúde (PMV)',
    searchKeywords: ['saúde', 'saude'],
    categories: ['saude'],
  },
  {
    key: 'hub-assistencia',
    serviceId: 'HubGeoweb',
    defaultLayerId: 47,
    fallbackName: 'Rede Socioassistencial (PMV)',
    searchKeywords: ['socioassistencial', 'assistência'],
    categories: ['assistencia'],
  },
  {
    key: 'da-pracas',
    serviceId: 'DadosAbertos',
    defaultLayerId: 3,
    fallbackName: 'Praças (PMV)',
    searchKeywords: ['praça', 'praca'],
    categories: ['outros_equipamentos', 'areas_verdes'],
  },
  {
    key: 'da-onibus',
    serviceId: 'DadosAbertos',
    defaultLayerId: 1,
    fallbackName: 'Pontos de Ônibus (PMV)',
    searchKeywords: ['ponto de ônibus', 'onibus'],
    categories: ['pontos_onibus'],
  },
  {
    key: 'da-edificacoes',
    serviceId: 'DadosAbertos',
    defaultLayerId: 20,
    fallbackName: 'Edificações (PMV)',
    searchKeywords: ['edificações', 'edificacoes'],
    categories: ['edificacoes'],
  },
  {
    key: 'da-lotes',
    serviceId: 'DadosAbertos',
    defaultLayerId: 19,
    fallbackName: 'Lotes (PMV)',
    searchKeywords: ['lote'],
    categories: ['lotes'],
  },
  {
    key: 'da-quadras',
    serviceId: 'DadosAbertos',
    defaultLayerId: 21,
    fallbackName: 'Quadras (PMV)',
    searchKeywords: ['quadra'],
    categories: ['quadras'],
  },
  {
    key: 'hub-arvores',
    serviceId: 'HubGeoweb',
    defaultLayerId: 4,
    fallbackName: 'Árvores (PMV)',
    searchKeywords: ['árvore', 'arvore'],
    categories: ['arborizacao'],
  },
  {
    key: 'hub-parques',
    serviceId: 'HubGeoweb',
    defaultLayerId: 38,
    fallbackName: 'Parques e Áreas Protegidas (PMV)',
    searchKeywords: ['parque', 'área protegida'],
    categories: ['areas_verdes'],
  },
  {
    key: 'da-viario',
    serviceId: 'DadosAbertos',
    defaultLayerId: 4,
    fallbackName: 'Sistema Viário (PMV)',
    searchKeywords: ['rua', 'avenida', 'logradouro', 'viário'],
    categories: ['sistema_viario'],
  },
  {
    key: 'da-ciclovias',
    serviceId: 'DadosAbertos',
    defaultLayerId: 6,
    fallbackName: 'Ciclovias (PMV)',
    searchKeywords: ['ciclovia'],
    categories: ['sistema_viario'],
  },
];

// Cache em memória das fontes consultadas por BBOX / polígono de 15 min
interface CachedSourceDataset {
  createdAtMs: number;
  bbox: [number, number, number, number];
  dataset: LoadedAccessibilitySourceDataset;
}

const ACCESSIBILITY_CACHE_TTL_MS = 20 * 60 * 1000;
const accessibilitySourceCache = new Map<string, CachedSourceDataset>();

export function clearAccessibilitySourceCache(): void {
  accessibilitySourceCache.clear();
}

export function getAccessibilitySourceCacheSize(): number {
  return accessibilitySourceCache.size;
}

function bboxContains(
  outer: [number, number, number, number],
  inner: [number, number, number, number],
  tol = 1e-5,
): boolean {
  return (
    outer[0] <= inner[0] + tol &&
    outer[1] <= inner[1] + tol &&
    outer[2] >= inner[2] - tol &&
    outer[3] >= inner[3] - tol
  );
}

function makeBboxKey(bbox: [number, number, number, number]): string {
  return bbox.map((n) => n.toFixed(4)).join(',');
}

function findCoveredCachedDataset(
  cachePrefix: string,
  unionBbox: [number, number, number, number],
  nowMs: number,
): LoadedAccessibilitySourceDataset | null {
  for (const [k, entry] of accessibilitySourceCache.entries()) {
    if (!k.startsWith(cachePrefix)) continue;
    if (nowMs - entry.createdAtMs > ACCESSIBILITY_CACHE_TTL_MS) continue;
    if (entry.dataset.record.status === 'ok' && bboxContains(entry.bbox, unionBbox)) {
      return {
        ...entry.dataset,
        record: {
          ...entry.dataset.record,
          cacheHit: true,
        },
      };
    }
  }
  return null;
}

/**
 * Calcula a união geométrica real de todos os polígonos até 15 minutos disponíveis
 * nos cenários ativos (4,8 e/ou 3,0 km/h) e seu BBOX envolvente.
 */
export function computeIsochroneUnion15Min(
  scenarios: IsochroneCalculationResult[],
): {
  unionFeature: Feature<Polygon | MultiPolygon>;
  unionBbox: [number, number, number, number];
} {
  const candidates: Feature<Polygon | MultiPolygon>[] = [];
  for (const sc of scenarios) {
    const poly15 =
      sc.featureCollection.features.find((f) => Number(f.properties?.contour) === 15) ??
      sc.featureCollection.features[sc.featureCollection.features.length - 1];
    if (poly15 && (poly15.geometry.type === 'Polygon' || poly15.geometry.type === 'MultiPolygon')) {
      candidates.push(poly15);
    }
  }

  if (candidates.length === 0) {
    throw new Error('Nenhum polígono de isócrona disponível para delimitar a análise de acessibilidade.');
  }

  let unionFeat: Feature<Polygon | MultiPolygon> | null = candidates[0];
  if (candidates.length > 1) {
    unionFeat = safePolygonUnion(candidates) ?? candidates[0];
  }

  const rawBbox = turf.bbox(unionFeat);
  const unionBbox: [number, number, number, number] = [
    rawBbox[0],
    rawBbox[1],
    rawBbox[2],
    rawBbox[3],
  ];
  return {unionFeature: unionFeat, unionBbox};
}

function resolvePmvLayerIdAndName(
  spec: PmvTargetLayerSpec,
  discoveredServices?: Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>,
): {layerId: number; layerName: string} {
  const svc = discoveredServices?.[spec.serviceId];
  if (svc && svc.status === 'ready' && svc.layers.length > 0) {
    const byId = svc.layers.find((l) => l.layerId === spec.defaultLayerId);
    if (byId) {
      return {layerId: byId.layerId, layerName: byId.name};
    }
    const byKw = svc.layers.find((l) => {
      const low = l.name.toLowerCase();
      return spec.searchKeywords.some((kw) => low.includes(kw));
    });
    if (byKw) {
      return {layerId: byKw.layerId, layerName: byKw.name};
    }
  }
  return {layerId: spec.defaultLayerId, layerName: spec.fallbackName};
}

function getNeededOsmCategories(
  selected: AccessibilityAnalysisCategory[],
): Array<{osmCat: OsmCategory; label: string; categories: AccessibilityAnalysisCategory[]}> {
  const out: Array<{
    osmCat: OsmCategory;
    label: string;
    categories: AccessibilityAnalysisCategory[];
  }> = [];

  const equipCats = selected.filter((c) =>
    ['educacao', 'saude', 'assistencia', 'outros_equipamentos', 'pontos_onibus'].includes(c),
  );
  if (equipCats.length > 0) {
    out.push({
      osmCat: 'amenities',
      label: 'Equipamentos e Transporte (OSM)',
      categories: equipCats,
    });
  }

  if (selected.includes('edificacoes')) {
    out.push({
      osmCat: 'buildings',
      label: 'Edificações (OSM)',
      categories: ['edificacoes'],
    });
  }

  const greenCats = selected.filter((c) => c === 'arborizacao' || c === 'areas_verdes');
  if (greenCats.length > 0) {
    out.push({
      osmCat: 'green',
      label: 'Áreas Verdes e Árvores (OSM)',
      categories: greenCats,
    });
  }

  if (selected.includes('sistema_viario')) {
    out.push({
      osmCat: 'roads',
      label: 'Sistema Viário (OSM)',
      categories: ['sistema_viario'],
    });
  }

  return out;
}

function inferUserLayerCategories(layer: GeoLayer): AccessibilityAnalysisCategory[] {
  const txt = `${layer.name} ${layer.metadata.sourceName}`.toLowerCase();
  const cats: AccessibilityAnalysisCategory[] = [];
  if (/educa|escola|cmei|ensino|creche/.test(txt)) cats.push('educacao');
  if (/saúd|saud|hospital|ubs|clínic|clinic/.test(txt)) cats.push('saude');
  if (/assist|cras|creas|socio/.test(txt)) cats.push('assistencia');
  if (/ônibus|onibus|bus|parada|transporte/.test(txt)) cats.push('pontos_onibus');
  if (/equip|amenit|cultura|praça|praca|lazer|esporte/.test(txt)) cats.push('outros_equipamentos');
  if (/edifica|building|prédio|predio/.test(txt)) cats.push('edificacoes');
  if (/lote|parcel/.test(txt)) cats.push('lotes');
  if (/quadra|block/.test(txt)) cats.push('quadras');
  if (/árvore|arvore|arbor/.test(txt)) cats.push('arborizacao');
  if (/verde|parque|vegeta|praça|praca/.test(txt)) cats.push('areas_verdes');
  if (/via|rua|ciclovia|road|highway|logradouro/.test(txt)) cats.push('sistema_viario');

  if (cats.length > 0) return Array.from(new Set(cats));

  // Se camada importada não tem palavra-chave óbvia no nome, inferir pelas geometrias
  const hasPoints = layer.data.features.some((f) => f.geometry?.type === 'Point');
  const hasLines = layer.data.features.some(
    (f) => f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString',
  );
  const hasPolys = layer.data.features.some(
    (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon',
  );
  if (hasPoints) cats.push('outros_equipamentos');
  if (hasLines) cats.push('sistema_viario');
  if (hasPolys) cats.push('edificacoes');
  return cats;
}

/**
 * Carrega ou reaproveita em cache todas as fontes configuradas (PMV ArcGIS REST,
 * OpenStreetMap Overpass e camadas locais/externas já presentes no projeto) para a
 * união geométrica das isócronas até 15 minutos.
 */
export async function loadAccessibilitySourceData(params: {
  scenarios: IsochroneCalculationResult[];
  selectedCategories: AccessibilityAnalysisCategory[];
  dataSources?: DataSourceConfig;
  overpassEndpoint?: string;
  discoveredServices?: Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>;
  existingProjectLayers?: GeoLayer[];
  signal?: AbortSignal;
  onProgress?: (progress: AccessibilityLoadProgress) => void;
  nowFn?: () => number;
}): Promise<AccessibilityDataBundle> {
  const {
    scenarios,
    selectedCategories,
    dataSources = DEFAULT_DATA_SOURCES,
    overpassEndpoint = 'https://overpass-api.de/api/interpreter',
    discoveredServices,
    existingProjectLayers = [],
    signal,
    onProgress,
    nowFn = () => Date.now(),
  } = params;

  if (signal?.aborted) {
    throw new DOMException('Análise de acessibilidade cancelada.', 'AbortError');
  }

  const {unionFeature, unionBbox} = computeIsochroneUnion15Min(scenarios);
  const selectedSet = new Set(selectedCategories);

  const pmvSpecs = dataSources.vitoriaEnabled
    ? PMV_TARGET_SPECS.filter((s) => s.categories.some((c) => selectedSet.has(c)))
    : [];

  const osmSpecs = dataSources.osmEnabled ? getNeededOsmCategories(selectedCategories) : [];

  // Camadas compatíveis importadas pelo usuário ou conectadas de serviços externos
  const localAndExternalLayers = existingProjectLayers.filter((l) => {
    if (
      !l.visible ||
      l.isStudyArea ||
      l.kind === 'wms' ||
      l.data.features.length === 0 ||
      l.id === 'layer-isochrones' ||
      l.id === 'layer-isochrones-comparison' ||
      l.id === 'layer-accessibility-highlight' ||
      l.id.startsWith('layer-buffer-')
    ) {
      return false;
    }
    const origin = resolveLayerSourceOrigin(l);
    return origin === 'local-file' || origin === 'external-service' || origin === 'user-draw';
  });

  const totalSteps = pmvSpecs.length + osmSpecs.length;
  let completedSteps = 0;
  let totalFetchedRunning = 0;

  const emitProgress = (label: string, fetched = totalFetchedRunning, total: number | null = null) => {
    onProgress?.({
      active: true,
      currentStepLabel: label,
      completedSteps,
      totalSteps: Math.max(1, totalSteps),
      fetchedCount: fetched,
      totalCount: total,
      error: null,
    });
  };

  emitProgress('Preparando consulta espacial na união das isócronas...');

  const datasets: LoadedAccessibilitySourceDataset[] = [];
  const records: AccessibilitySourceQueryRecord[] = [];

  // Reaproveitar camadas importadas pelo usuário imediatamente
  for (const layer of localAndExternalLayers) {
    const cats = inferUserLayerCategories(layer).filter((c) => selectedSet.has(c));
    if (cats.length === 0) continue;
    const origin = resolveLayerSourceOrigin(layer);
    const rec: AccessibilitySourceQueryRecord = {
      sourceKey: `local:${layer.id}`,
      sourceOrigin: origin,
      sourceLabel: layer.metadata.sourceName || 'Camada do Projeto',
      serviceId: 'Local',
      layerName: layer.name,
      serviceUrl: layer.metadata.serviceUrl,
      queriedAt: layer.metadata.loadedAt || new Date(nowFn()).toISOString(),
      unionBbox,
      rawFetchedCount: layer.data.features.length,
      clippedCount: layer.data.features.length,
      pagesFetched: 1,
      truncatedByLimit: false,
      status: 'ok',
      cacheHit: true,
      categoriesCovered: cats,
    };
    records.push(rec);
    datasets.push({
      record: rec,
      features: layer.data.features,
      layerName: layer.name,
      sourceOrigin: origin,
      serviceId: 'Local',
      serviceUrl: layer.metadata.serviceUrl,
    });
  }

  // 1. Consultar / reaproveitar camadas oficiais PMV
  const daUrl = dataSources.vitoriaDadosAbertosUrl || VITORIA_OFFICIAL_SERVICES.DadosAbertos.url;
  const hubUrl = dataSources.vitoriaHubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;

  const pmvTasks = pmvSpecs.map((spec) => async () => {
    if (signal?.aborted) {
      throw new DOMException('Análise de acessibilidade cancelada.', 'AbortError');
    }

    const serviceUrl = spec.serviceId === 'DadosAbertos' ? daUrl : hubUrl;
    const resolved = resolvePmvLayerIdAndName(spec, discoveredServices);
    const cachePrefix = `pmv::${serviceUrl}::${resolved.layerId}::`;
    const catsCovered = spec.categories.filter((c) => selectedSet.has(c));

    // a) Verificar se já existe camada PMV inteira (não pré-recortada) carregada no projeto cobrindo a união
    const projectCandidate = existingProjectLayers.find(
      (l) =>
        l.metadata.sourceOrigin === 'vitoria-pmv' &&
        l.metadata.serviceId === spec.serviceId &&
        l.metadata.arcgisLayerId === resolved.layerId &&
        l.metadata.queriedBbox &&
        bboxContains(l.metadata.queriedBbox, unionBbox) &&
        !l.metadata.truncatedByLimit &&
        !l.data.features.some((f) => f.properties?._geoarch_clipped === true),
    );

    if (projectCandidate) {
      const rec: AccessibilitySourceQueryRecord = {
        sourceKey: `${cachePrefix}project`,
        sourceOrigin: 'vitoria-pmv',
        sourceLabel: `Prefeitura de Vitória (${spec.serviceId})`,
        serviceId: spec.serviceId,
        arcgisLayerId: resolved.layerId,
        layerName: projectCandidate.name || resolved.layerName,
        serviceUrl: `${serviceUrl.replace(/\/$/, '')}/${resolved.layerId}`,
        queriedAt: projectCandidate.metadata.loadedAt || new Date(nowFn()).toISOString(),
        unionBbox,
        rawFetchedCount: projectCandidate.data.features.length,
        clippedCount: projectCandidate.data.features.length,
        pagesFetched: 1,
        truncatedByLimit: false,
        status: 'ok',
        cacheHit: true,
        categoriesCovered: catsCovered,
      };
      records.push(rec);
      datasets.push({
        record: rec,
        features: projectCandidate.data.features,
        layerName: rec.layerName,
        sourceOrigin: 'vitoria-pmv',
        serviceId: spec.serviceId,
        arcgisLayerId: resolved.layerId,
        serviceUrl: rec.serviceUrl,
      });
      completedSteps += 1;
      totalFetchedRunning += projectCandidate.data.features.length;
      emitProgress(`Reaproveitado do projeto: ${rec.layerName}`);
      return;
    }

    // b) Verificar cache em memória de acessibilidade
    const cached = findCoveredCachedDataset(cachePrefix, unionBbox, nowFn());
    if (cached) {
      const rec: AccessibilitySourceQueryRecord = {
        ...cached.record,
        unionBbox,
        categoriesCovered: catsCovered,
      };
      records.push(rec);
      datasets.push({
        ...cached,
        record: rec,
      });
      completedSteps += 1;
      totalFetchedRunning += rec.rawFetchedCount;
      emitProgress(`Reaproveitado do cache: ${rec.layerName}`);
      return;
    }

    // c) Consultar serviço ArcGIS REST oficial com paginação / fallback OBJECTID (sem pré-recorte destrutivo)
    emitProgress(`Consultando PMV: ${resolved.layerName}...`);
    try {
      const res = await queryArcGisLayerWithPagination({
        serviceUrl,
        serviceId: spec.serviceId,
        layerId: resolved.layerId,
        bbox: unionBbox,
        studyFeature: null,
        signal,
        onProgress: (p) => {
          emitProgress(
            `PMV · ${resolved.layerName} (pág. ${p.page})`,
            totalFetchedRunning + p.fetchedCount,
            p.totalCount,
          );
        },
      });

      const status: AccessibilitySourceQueryRecord['status'] = res.truncatedByLimit ? 'partial' : 'ok';
      const rec: AccessibilitySourceQueryRecord = {
        sourceKey: `${cachePrefix}${makeBboxKey(unionBbox)}`,
        sourceOrigin: 'vitoria-pmv',
        sourceLabel: `Prefeitura de Vitória (${spec.serviceId})`,
        serviceId: spec.serviceId,
        arcgisLayerId: resolved.layerId,
        layerName: res.layerMeta.name || resolved.layerName,
        serviceUrl: `${serviceUrl.replace(/\/$/, '')}/${resolved.layerId}`,
        queriedAt: res.queriedAt,
        unionBbox,
        rawFetchedCount: res.rawFetchedCount,
        clippedCount: res.data.features.length,
        pagesFetched: res.pagesFetched,
        truncatedByLimit: res.truncatedByLimit,
        status,
        ...(res.truncatedByLimit
          ? {
              errorMessage:
                'Consulta truncada pelo limite máximo de segurança de feições. Indicadores marcados como parciais.',
            }
          : {}),
        cacheHit: false,
        categoriesCovered: catsCovered,
      };

      const ds: LoadedAccessibilitySourceDataset = {
        record: rec,
        features: res.data.features,
        layerName: rec.layerName,
        sourceOrigin: 'vitoria-pmv',
        serviceId: spec.serviceId,
        arcgisLayerId: resolved.layerId,
        serviceUrl: rec.serviceUrl,
      };

      if (rec.status === 'ok') {
        accessibilitySourceCache.set(rec.sourceKey, {
          createdAtMs: nowFn(),
          bbox: unionBbox,
          dataset: ds,
        });
      }

      records.push(rec);
      datasets.push(ds);
      totalFetchedRunning += res.rawFetchedCount;
    } catch (err) {
      if (isAbortError(err)) throw err;
      const diag = classifyArcGisError(err, serviceUrl);
      const errRec: AccessibilitySourceQueryRecord = {
        sourceKey: `${cachePrefix}${makeBboxKey(unionBbox)}`,
        sourceOrigin: 'vitoria-pmv',
        sourceLabel: `Prefeitura de Vitória (${spec.serviceId})`,
        serviceId: spec.serviceId,
        arcgisLayerId: resolved.layerId,
        layerName: resolved.layerName,
        serviceUrl: `${serviceUrl.replace(/\/$/, '')}/${resolved.layerId}`,
        queriedAt: new Date(nowFn()).toISOString(),
        unionBbox,
        rawFetchedCount: 0,
        clippedCount: 0,
        pagesFetched: 0,
        truncatedByLimit: false,
        status: 'error',
        errorMessage: diag.message,
        cacheHit: false,
        categoriesCovered: catsCovered,
      };
      records.push(errRec);
    } finally {
      completedSteps += 1;
      emitProgress(`Concluído: ${resolved.layerName}`);
    }
  });

  if (pmvTasks.length > 0) {
    await runWithConcurrency(pmvTasks, 2);
  }

  // 2. Consultar / reaproveitar OpenStreetMap (Overpass API)
  for (const osmSpec of osmSpecs) {
    if (signal?.aborted) {
      throw new DOMException('Análise de acessibilidade cancelada.', 'AbortError');
    }

    const cachePrefix = `osm::${overpassEndpoint}::${osmSpec.osmCat}::`;
    const projectCandidate = existingProjectLayers.find(
      (l) =>
        l.metadata.sourceOrigin === 'osm' &&
        l.id.includes(`layer-osm-${osmSpec.osmCat}`) &&
        l.metadata.queriedBbox &&
        bboxContains(l.metadata.queriedBbox, unionBbox) &&
        !l.data.features.some((f) => f.properties?._geoarch_clipped === true),
    );

    if (projectCandidate) {
      const rec: AccessibilitySourceQueryRecord = {
        sourceKey: `${cachePrefix}project`,
        sourceOrigin: 'osm',
        sourceLabel: 'OpenStreetMap (Overpass API)',
        serviceId: 'OSM',
        layerName: osmSpec.label,
        serviceUrl: overpassEndpoint,
        queriedAt: projectCandidate.metadata.loadedAt || new Date(nowFn()).toISOString(),
        unionBbox,
        rawFetchedCount: projectCandidate.data.features.length,
        clippedCount: projectCandidate.data.features.length,
        pagesFetched: 1,
        truncatedByLimit: false,
        status: 'ok',
        cacheHit: true,
        categoriesCovered: osmSpec.categories,
      };
      records.push(rec);
      datasets.push({
        record: rec,
        features: projectCandidate.data.features,
        layerName: osmSpec.label,
        sourceOrigin: 'osm',
        serviceId: 'OSM',
        serviceUrl: overpassEndpoint,
      });
      completedSteps += 1;
      totalFetchedRunning += projectCandidate.data.features.length;
      emitProgress(`Reaproveitado OSM do projeto: ${osmSpec.label}`);
      continue;
    }

    const cached = findCoveredCachedDataset(cachePrefix, unionBbox, nowFn());
    if (cached) {
      const rec: AccessibilitySourceQueryRecord = {
        ...cached.record,
        unionBbox,
        categoriesCovered: osmSpec.categories,
      };
      records.push(rec);
      datasets.push({
        ...cached,
        record: rec,
      });
      completedSteps += 1;
      totalFetchedRunning += rec.rawFetchedCount;
      emitProgress(`Reaproveitado OSM do cache: ${osmSpec.label}`);
      continue;
    }

    emitProgress(`Consultando OpenStreetMap: ${osmSpec.label}...`);
    try {
      const fc: FeatureCollection<Geometry> = await fetchOsmCategoryInBbox(
        unionBbox,
        osmSpec.osmCat,
        overpassEndpoint,
        signal,
      );
      const rec: AccessibilitySourceQueryRecord = {
        sourceKey: `${cachePrefix}${makeBboxKey(unionBbox)}`,
        sourceOrigin: 'osm',
        sourceLabel: 'OpenStreetMap (Overpass API)',
        serviceId: 'OSM',
        layerName: osmSpec.label,
        serviceUrl: overpassEndpoint,
        queriedAt: new Date(nowFn()).toISOString(),
        unionBbox,
        rawFetchedCount: fc.features.length,
        clippedCount: fc.features.length,
        pagesFetched: 1,
        truncatedByLimit: false,
        status: 'ok',
        cacheHit: false,
        categoriesCovered: osmSpec.categories,
      };
      const ds: LoadedAccessibilitySourceDataset = {
        record: rec,
        features: fc.features,
        layerName: osmSpec.label,
        sourceOrigin: 'osm',
        serviceId: 'OSM',
        serviceUrl: overpassEndpoint,
      };
      accessibilitySourceCache.set(rec.sourceKey, {
        createdAtMs: nowFn(),
        bbox: unionBbox,
        dataset: ds,
      });
      records.push(rec);
      datasets.push(ds);
      totalFetchedRunning += fc.features.length;
    } catch (err) {
      if (isAbortError(err)) throw err;
      records.push({
        sourceKey: `${cachePrefix}${makeBboxKey(unionBbox)}`,
        sourceOrigin: 'osm',
        sourceLabel: 'OpenStreetMap (Overpass API)',
        serviceId: 'OSM',
        layerName: osmSpec.label,
        serviceUrl: overpassEndpoint,
        queriedAt: new Date(nowFn()).toISOString(),
        unionBbox,
        rawFetchedCount: 0,
        clippedCount: 0,
        pagesFetched: 0,
        truncatedByLimit: false,
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Falha na consulta OpenStreetMap Overpass API.',
        cacheHit: false,
        categoriesCovered: osmSpec.categories,
      });
    } finally {
      completedSteps += 1;
      emitProgress(`Concluído: ${osmSpec.label}`);
    }
  }

  return {
    union15MinFeature: unionFeature,
    unionBbox,
    datasets,
    records,
  };
}
