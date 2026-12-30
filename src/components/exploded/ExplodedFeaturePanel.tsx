import React, {useMemo, useState} from 'react';
import {
  Download,
  Eraser,
  Info,
  Layers,
  MapPin,
  RefreshCw,
  TreePine,
  X,
} from 'lucide-react';
import {fetchArcGisFeatureByObjectId} from '../../services/vitoriaArcgis';
import type {
  BuildingVolumetryMode,
  CoordinateSystem,
  DemSourceConfig,
  IdentifiedFeature3D,
  TerrainMeshGridData,
} from '../../types/geoarch';
import {
  computeBuildingSceneAltimetry,
  hasCotaMdsAttribute,
  inspectBuildingVolumetry,
} from '../../utils/buildingVolumetry';
import {formatCoordinates} from '../../utils/crs';
import {
  resolveBuildingHeightInfo,
  resolveTreeAttributes,
} from '../../utils/explodedCoordinates';
import {parseNumericHeight} from '../../utils/geoprocessing';

interface ExplodedFeaturePanelProps {
  selectedFeatures: IdentifiedFeature3D[];
  activeIndex: number;
  crs: CoordinateSystem;
  activeDemSource?: DemSourceConfig | null;
  terrainMeshData?: TerrainMeshGridData | null;
  volumetryMode?: BuildingVolumetryMode;
  terrainExaggeration?: number;
  terrainOffsetY?: number;
  alignLayersToTerrain?: boolean;
  isExploded?: boolean;
  discOffsetY?: number;
  explodedSeparationY?: number;
  onSelectActiveIndex: (idx: number) => void;
  onRemoveFeatureFromSelection: (pickKey: string) => void;
  onClearSelection: () => void;
  onLocateIn2D: (feature: IdentifiedFeature3D) => void;
  onExportCsv: () => void;
  onMergeFetchedProperties: (
    pickKey: string,
    mergedProps: Record<string, unknown>,
  ) => void;
}

const FRIENDLY_ATTRIBUTE_ALIASES: Record<string, string> = {
  objectid: 'ID do Objeto (OBJECTID)',
  fid: 'ID da Feição (FID)',
  inscricao: 'Inscrição Cadastral',
  inscricaoimobiliaria: 'Inscrição Imobiliária',
  codarvore: 'Código da Árvore',
  especietexto: 'Espécie',
  especie: 'Espécie',
  species: 'Espécie',
  nomepopular: 'Nome Popular',
  nome: 'Nome',
  name: 'Nome',
  altura: 'Altura (m)',
  altura_m: 'Altura (m)',
  height: 'Altura (m)',
  cotamds: 'Cota MDS — Topo (m)',
  cota_mds: 'Cota MDS — Topo (m)',
  diametro_copa: 'Diâmetro da Copa (m)',
  diam_copa: 'Diâmetro da Copa (m)',
  copa: 'Copa (m)',
  crown: 'Copa (m)',
  crown_diameter: 'Diâmetro da Copa (m)',
  pavimentos: 'Pavimentos',
  num_pavimentos: 'Número de Pavimentos',
  'building:levels': 'Pavimentos (OSM)',
  building: 'Tipo de Edificação',
  areaatuacao: 'Área de Atuação / Categoria',
  categoria: 'Categoria',
  tipo: 'Tipo',
  amenity: 'Tipo de Equipamento (OSM)',
  public_transport: 'Transporte Público',
  healthcare: 'Saúde',
  logradouro: 'Logradouro',
  nomelogradouro: 'Logradouro',
  bairro: 'Bairro',
  nomebairro: 'Bairro',
  zoneamento: 'Zoneamento',
  zona: 'Zona',
  uso: 'Uso do Solo',
  usosolo: 'Uso do Solo',
  highway: 'Classificação Viária (OSM)',
  codunidadeequipamentourbano: 'Código do Equipamento',
  endereco: 'Endereço',
  numero: 'Número',
  cep: 'CEP',
  area_terreno: 'Área do Terreno (Cadastro)',
  areaconstruida: 'Área Construída (Cadastro)',
  area_edificada: 'Área Edificada (Cadastro)',
};

const SUMMARY_PRIORITY_KEYS = new Set([
  'nome',
  'name',
  'nomepopular',
  'especietexto',
  'especie',
  'species',
  'altura',
  'altura_m',
  'height',
  'cotamds',
  'cota_mds',
  'diametro_copa',
  'diam_copa',
  'pavimentos',
  'num_pavimentos',
  'building:levels',
  'building',
  'inscricao',
  'inscricaoimobiliaria',
  'codarvore',
  'codunidadeequipamentourbano',
  'areaatuacao',
  'categoria',
  'tipo',
  'amenity',
  'public_transport',
  'healthcare',
  'logradouro',
  'nomelogradouro',
  'bairro',
  'nomebairro',
  'uso',
  'usosolo',
  'zoneamento',
  'zona',
  'highway',
  'objectid',
  'fid',
]);

function translateGeometryType(type: string): string {
  switch (type) {
    case 'Polygon':
      return 'Polígono';
    case 'MultiPolygon':
      return 'Multipolígono';
    case 'LineString':
      return 'Linha';
    case 'MultiLineString':
      return 'Multilinha';
    case 'Point':
      return 'Ponto';
    case 'MultiPoint':
      return 'Multiponto';
    default:
      return type || 'Não informado';
  }
}

function formatAreaValue(areaM2: number | null): string {
  if (areaM2 === null || !Number.isFinite(areaM2)) return 'Não informado';
  if (areaM2 >= 10000) {
    return `${areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 2})} m² (${(areaM2 / 10000).toFixed(4)} ha)`;
  }
  return `${areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 2})} m²`;
}

function formatLengthValue(lenM: number | null): string {
  if (lenM === null || !Number.isFinite(lenM)) return 'Não informado';
  if (lenM >= 1000) {
    return `${lenM.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m (${(lenM / 1000).toFixed(3)} km)`;
  }
  return `${lenM.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m`;
}

function formatAttributeValue(val: unknown): string {
  if (val === null || val === undefined) return 'Não informado';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed === '' ? 'Não informado' : trimmed;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val.toLocaleString('pt-BR') : 'Não informado';
  }
  if (typeof val === 'boolean') {
    return val ? 'Sim' : 'Não';
  }
  try {
    const s = JSON.stringify(val);
    return s && s !== '{}' ? s : 'Não informado';
  } catch {
    return String(val);
  }
}

function formatTimestampPtBr(iso: string): string {
  if (!iso || !iso.trim()) return 'Não informado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR');
}

function resolveFieldLabel(
  key: string,
  fieldAliases?: Record<string, string>,
): string {
  const fromLayer = fieldAliases?.[key];
  if (fromLayer && fromLayer.trim() && fromLayer.trim() !== key) {
    return fromLayer.trim();
  }
  const dict = FRIENDLY_ATTRIBUTE_ALIASES[key.toLowerCase()];
  if (dict) return dict;
  return key;
}

export const ExplodedFeaturePanel: React.FC<ExplodedFeaturePanelProps> = ({
  selectedFeatures,
  activeIndex,
  crs,
  activeDemSource = null,
  terrainMeshData = null,
  volumetryMode = 'absolute-cotamds',
  terrainExaggeration = 1,
  terrainOffsetY = 0,
  alignLayersToTerrain = true,
  isExploded = false,
  discOffsetY = 0,
  explodedSeparationY = 0,
  onSelectActiveIndex,
  onRemoveFeatureFromSelection,
  onClearSelection,
  onLocateIn2D,
  onExportCsv,
  onMergeFetchedProperties,
}) => {
  const [attrMode, setAttrMode] = useState<'summary' | 'all'>('summary');
  const [enrichBusy, setEnrichBusy] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  const safeIndex =
    selectedFeatures.length === 0
      ? 0
      : Math.min(Math.max(0, activeIndex), selectedFeatures.length - 1);
  const activeFeature = selectedFeatures[safeIndex] ?? null;

  const uniqueOriginLayers = useMemo(() => {
    return Array.from(new Set(selectedFeatures.map((f) => f.layerName)));
  }, [selectedFeatures]);

  const attributeEntries = useMemo(() => {
    if (!activeFeature) return [];
    const entries = Object.entries(activeFeature.properties ?? {}).filter(
      ([k]) => !k.startsWith('_geoarch'),
    );
    if (attrMode === 'all') {
      return entries;
    }
    const prioritized = entries.filter(([k]) =>
      SUMMARY_PRIORITY_KEYS.has(k.toLowerCase()),
    );
    const nonEmpty = entries.filter(
      ([, v]) => v !== null && v !== undefined && String(v).trim() !== '',
    );
    if (prioritized.length > 0) {
      return prioritized.slice(0, 10);
    }
    return (nonEmpty.length > 0 ? nonEmpty : entries).slice(0, 8);
  }, [activeFeature, attrMode]);

  const arcgisObjectId = useMemo(() => {
    if (!activeFeature) return null;
    const raw =
      activeFeature.properties.OBJECTID ??
      activeFeature.properties.objectid ??
      activeFeature.properties.FID;
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(num) || num < 0) return null;
    if (!activeFeature.serviceUrl) return null;
    return num;
  }, [activeFeature]);

  const handleFetchComplementary = async () => {
    if (!activeFeature || arcgisObjectId === null || !activeFeature.serviceUrl) {
      return;
    }
    setEnrichBusy(true);
    setEnrichError(null);
    try {
      const baseSvc = activeFeature.serviceUrl.replace(/\/$/, '');
      const layerUrl =
        activeFeature.arcgisLayerId !== undefined &&
        !baseSvc.endsWith(`/${activeFeature.arcgisLayerId}`)
          ? `${baseSvc}/${activeFeature.arcgisLayerId}`
          : baseSvc;
      const fetched = await fetchArcGisFeatureByObjectId(layerUrl, arcgisObjectId);
      if (fetched) {
        onMergeFetchedProperties(activeFeature.pickKey, {
          ...activeFeature.properties,
          ...fetched,
        });
      } else {
        setEnrichError('Nenhum atributo adicional retornado para este OBJECTID.');
      }
    } catch (err) {
      setEnrichError(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar atributos complementares.',
      );
    } finally {
      setEnrichBusy(false);
    }
  };

  const buildingVolumetryInfo = useMemo(() => {
    if (!activeFeature) return null;
    const origProps = (activeFeature.originalFeature.properties ?? {}) as Record<
      string,
      unknown
    >;
    const curProps = (activeFeature.properties ?? {}) as Record<string, unknown>;
    const mergedProps = {...origProps, ...curProps};
    const showForBuilding =
      activeFeature.domain === 'buildings' || hasCotaMdsAttribute(mergedProps);
    if (!showForBuilding) return null;
    return inspectBuildingVolumetry(
      {
        ...activeFeature.originalFeature,
        properties: mergedProps,
      },
      {
        activeDemSource,
        terrainMeshData,
      },
    );
  }, [activeFeature, activeDemSource, terrainMeshData]);

  const sceneAltimetry = useMemo(() => {
    if (!buildingVolumetryInfo) return null;
    return computeBuildingSceneAltimetry(buildingVolumetryInfo, {
      mode: volumetryMode,
      terrainMeshData,
      terrainExaggeration,
      alignLayersToTerrain,
      isExploded,
      discOffsetY,
      explodedSeparationY,
      terrainOffsetY,
    });
  }, [
    buildingVolumetryInfo,
    volumetryMode,
    terrainMeshData,
    terrainExaggeration,
    alignLayersToTerrain,
    isExploded,
    discOffsetY,
    explodedSeparationY,
    terrainOffsetY,
  ]);

  if (!activeFeature) {
    return (
      <div
        aria-label="INFORMAÇÕES DA FEIÇÃO"
        className="flex flex-1 flex-col items-center justify-center p-5 text-center"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
          <Info className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-xs font-bold tracking-wider uppercase text-slate-900 dark:text-white">
          INFORMAÇÕES DA FEIÇÃO
        </h3>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
          Ative o botão <strong className="font-semibold text-slate-800 dark:text-slate-200">IDENTIFICAR FEIÇÃO</strong> na barra superior e clique em qualquer árvore, edificação, lote, quadra, equipamento público, via ou polígono nos discos 3D.
        </p>
        <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-500">
          Dica: mantenha <span className="font-mono-tabular font-semibold">Ctrl + clique</span> pressionado para selecionar múltiplas feições simultaneamente.
        </p>
      </div>
    );
  }

  const props = activeFeature.properties ?? {};
  const isPolygonDomain =
    activeFeature.originalFeature.geometry?.type === 'Polygon' ||
    activeFeature.originalFeature.geometry?.type === 'MultiPolygon';
  const isLineDomain =
    activeFeature.originalFeature.geometry?.type === 'LineString' ||
    activeFeature.originalFeature.geometry?.type === 'MultiLineString';

  const treeAttr =
    activeFeature.domain === 'trees' ? resolveTreeAttributes(props) : null;
  const rawTreeHeight =
    parseNumericHeight(props.height) ??
    parseNumericHeight(props.altura) ??
    parseNumericHeight(props.altura_m) ??
    parseNumericHeight(props.alt_arvore);
  const rawTreeCrown =
    parseNumericHeight(props.diametro_copa) ??
    parseNumericHeight(props.diam_copa) ??
    parseNumericHeight(props.copa) ??
    parseNumericHeight(props.crown) ??
    parseNumericHeight(props.crown_diameter);

  const buildingHeightInfo =
    activeFeature.domain === 'buildings'
      ? resolveBuildingHeightInfo(
          {
            ...((activeFeature.originalFeature.properties ?? {}) as Record<
              string,
              unknown
            >),
            ...props,
          },
          undefined,
          {
            feature: activeFeature.originalFeature,
            terrainMeshData,
          },
        )
      : null;

  const rawAmenityCategory =
    props.areaAtuacao ??
    props.categoria ??
    props.tipo ??
    props.amenity ??
    props.public_transport ??
    props.healthcare;

  const coordDisplay = activeFeature.centroidWgs84
    ? formatCoordinates(
        activeFeature.centroidWgs84[0],
        activeFeature.centroidWgs84[1],
        crs,
      )
    : 'Não informado';

  return (
    <div
      aria-label="INFORMAÇÕES DA FEIÇÃO"
      className="gis-scroll flex flex-1 flex-col overflow-y-auto"
    >
      {/* Cabeçalho e Ações Rápidas */}
      <div className="border-b border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-bold tracking-wider uppercase text-slate-900 dark:text-white">
            INFORMAÇÕES DA FEIÇÃO
          </h3>
          <button
            type="button"
            onClick={onClearSelection}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Eraser className="h-3 w-3" />
            <span>LIMPAR SELEÇÃO</span>
          </button>
        </div>

        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onLocateIn2D(activeFeature)}
            className="flex items-center justify-center gap-1.5 rounded bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-600"
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>LOCALIZAR NO MAPA 2D</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            className="flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* Painel de Seleção Múltipla (Ctrl + clique) */}
      {selectedFeatures.length > 1 && (
        <div className="border-b border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[11px] dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="flex items-center justify-between font-semibold text-amber-900 dark:text-amber-200">
            <span>Seleção múltipla ({selectedFeatures.length} feições)</span>
            <span className="font-mono-tabular text-[10px]">
              {uniqueOriginLayers.length}{' '}
              {uniqueOriginLayers.length === 1 ? 'camada' : 'camadas'}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-amber-800 dark:text-amber-300">
            Camadas de origem: {uniqueOriginLayers.join(', ')}
          </p>
          <div className="mt-2 max-h-28 space-y-1 overflow-y-auto pr-0.5">
            {selectedFeatures.map((item, idx) => {
              const isCurrent = idx === safeIndex;
              return (
                <div
                  key={item.pickKey}
                  className={`flex items-center justify-between gap-1.5 rounded border px-2 py-1 text-[10px] ${
                    isCurrent
                      ? 'border-amber-500 bg-white font-semibold text-slate-900 dark:border-amber-600 dark:bg-slate-900 dark:text-white'
                      : 'border-amber-200/80 bg-white/70 text-slate-700 hover:bg-white dark:border-amber-900/50 dark:bg-slate-900/60 dark:text-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectActiveIndex(idx)}
                    className="min-w-0 flex-1 truncate text-left"
                  >
                    {item.layerName} · #{item.featureId}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remover feição ${item.featureId} da seleção`}
                    onClick={() => onRemoveFeatureFromSelection(item.pickKey)}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Metadados da Feição */}
      <div className="space-y-3 p-3.5 text-[11px]">
        <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-800 dark:bg-slate-950/40">
          <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
            <Layers className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span className="truncate">{activeFeature.layerName}</span>
          </div>
          <dl className="mt-2 space-y-1.5 text-[10px]">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Fonte de dados</dt>
              <dd className="text-right font-medium text-slate-800 dark:text-slate-200">
                {activeFeature.sourceLabel}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Origem técnica</dt>
              <dd className="max-w-[175px] truncate text-right text-slate-700 dark:text-slate-300" title={activeFeature.sourceName}>
                {activeFeature.sourceName || 'Não informado'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Identificador</dt>
              <dd className="font-mono-tabular text-right font-semibold text-slate-900 dark:text-slate-100">
                {activeFeature.featureId}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Geometria</dt>
              <dd className="text-right text-slate-800 dark:text-slate-200">
                {translateGeometryType(
                  activeFeature.originalFeature.geometry?.type ?? '',
                )}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Coordenadas ({crs})</dt>
              <dd className="font-mono-tabular text-right text-slate-800 dark:text-slate-200">
                {coordDisplay}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Data da consulta</dt>
              <dd className="font-mono-tabular text-right text-slate-700 dark:text-slate-300">
                {formatTimestampPtBr(activeFeature.loadedAt)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Bloco Geométrico e Específico do Domínio (Preserva original vs recortada!) */}
        {(isPolygonDomain || isLineDomain || treeAttr || activeFeature.domain === 'amenities') && (
          <div className="rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[10px] font-bold tracking-wider uppercase text-slate-500 dark:text-slate-400">
              Métricas e Contexto Espacial
            </div>

            {isPolygonDomain && (
              <dl className="mt-1.5 space-y-1.5 text-[10px]">
                {activeFeature.wasClipped ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600 dark:text-slate-400">
                        Área original da feição
                      </dt>
                      <dd className="font-mono-tabular text-right font-semibold text-slate-900 dark:text-slate-100">
                        {formatAreaValue(activeFeature.originalAreaM2)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-amber-700 dark:text-amber-400 font-medium">
                        Área dentro da Área de Estudo
                      </dt>
                      <dd className="font-mono-tabular text-right font-semibold text-amber-800 dark:text-amber-300">
                        {formatAreaValue(activeFeature.clippedAreaM2)}
                      </dd>
                    </div>
                    <p className="rounded bg-amber-50 px-2 py-1 text-[10px] leading-snug text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      Feição recortada pelo perímetro da Área de Estudo. A área total da geometria original está preservada separadamente acima.
                    </p>
                  </>
                ) : (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      Área geométrica calculada
                    </dt>
                    <dd className="font-mono-tabular text-right font-semibold text-slate-900 dark:text-slate-100">
                      {formatAreaValue(
                        activeFeature.originalAreaM2 ?? activeFeature.clippedAreaM2,
                      )}
                    </dd>
                  </div>
                )}

                {buildingHeightInfo && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      Altura / gabarito
                    </dt>
                    <dd className="font-mono-tabular text-right text-slate-900 dark:text-slate-100">
                      {buildingHeightInfo.heightM !== null
                        ? `${buildingHeightInfo.heightM.toFixed(2)} m (${
                            buildingVolumetryInfo?.sourceType === 'cotamds-dem'
                              ? 'cotaMDS - terreno'
                              : buildingHeightInfo.source === 'registered'
                                ? 'cadastrada'
                                : 'estimada por pavimentos'
                          })`
                        : 'Sem dado válido'}
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {buildingVolumetryInfo && (
              <div
                data-testid="exploded-building-volumetry-card"
                className="mt-2.5 rounded border border-teal-200/80 bg-teal-50/40 p-2 dark:border-teal-900/60 dark:bg-teal-950/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-900 dark:text-teal-200">
                    Diagnóstico Altimétrico (cotaMDS)
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                      buildingVolumetryInfo.status === 'valid-cotamds'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                        : buildingVolumetryInfo.status === 'estimated-datum-unconfirmed'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                    }`}
                  >
                    {buildingVolumetryInfo.statusLabel}
                  </span>
                </div>
                <dl className="mt-1.5 space-y-1 text-[10px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">1. OBJECTID</dt>
                    <dd className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {buildingVolumetryInfo.objectId ?? 'Não informado'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      Área de implantação
                    </dt>
                    <dd className="font-mono-tabular text-slate-900 dark:text-slate-100">
                      {formatAreaValue(
                        buildingVolumetryInfo.footprintAreaM2 ??
                          activeFeature.originalAreaM2,
                      )}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      2. cotaMDS original (topo)
                    </dt>
                    <dd className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {buildingVolumetryInfo.cotaMdsM !== null
                        ? `${buildingVolumetryInfo.cotaMdsM.toFixed(2)} m`
                        : 'Sem dado válido'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      3. Altitude DEM na implantação
                    </dt>
                    <dd className="font-mono-tabular text-right text-slate-900 dark:text-slate-100">
                      {buildingVolumetryInfo.terrainBaseMeanM !== null
                        ? `${buildingVolumetryInfo.terrainBaseMeanM.toFixed(2)} m${
                            buildingVolumetryInfo.isSlopedTerrain &&
                            buildingVolumetryInfo.terrainBaseMinM !== null &&
                            buildingVolumetryInfo.terrainBaseMaxM !== null
                              ? ` (${buildingVolumetryInfo.terrainBaseMinM.toFixed(1)}–${buildingVolumetryInfo.terrainBaseMaxM.toFixed(1)} m)`
                              : ''
                          }`
                        : 'Sem dado válido'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      4. Cota da base utilizada
                    </dt>
                    <dd className="font-mono-tabular text-right text-slate-900 dark:text-slate-100">
                      {sceneAltimetry?.baseElevationUsedM !== null &&
                      sceneAltimetry?.baseElevationUsedM !== undefined
                        ? `${sceneAltimetry.baseElevationUsedM.toFixed(2)} m${
                            sceneAltimetry.localBaseY !== null
                              ? ` · Y_base ${sceneAltimetry.localBaseY.toFixed(2)} m`
                              : ''
                          }`
                        : 'Sem dado válido'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      5. Cota do topo utilizada
                    </dt>
                    <dd className="font-mono-tabular text-right font-semibold text-slate-900 dark:text-slate-100">
                      {sceneAltimetry?.topElevationUsedM !== null &&
                      sceneAltimetry?.topElevationUsedM !== undefined
                        ? `${sceneAltimetry.topElevationUsedM.toFixed(2)} m${
                            sceneAltimetry.localTopY !== null
                              ? ` · Y_topo ${sceneAltimetry.localTopY.toFixed(2)} m`
                              : ''
                          }`
                        : 'Sem dado válido'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      6. Altura relativa resultante
                    </dt>
                    <dd className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                      {sceneAltimetry?.resultingHeightM !== null &&
                      sceneAltimetry?.resultingHeightM !== undefined
                        ? `${sceneAltimetry.resultingHeightM.toFixed(2)} m`
                        : 'Sem dado válido'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      7. Referência vertical da cena
                    </dt>
                    <dd className="font-mono-tabular text-right text-slate-800 dark:text-slate-200">
                      {sceneAltimetry?.referenceElevationM !== null &&
                      sceneAltimetry?.referenceElevationM !== undefined
                        ? `cota_ref = ${sceneAltimetry.referenceElevationM.toFixed(2)} m`
                        : 'Cena plana sem MDT'}
                      {buildingVolumetryInfo.demVerticalDatum
                        ? ` · ${buildingVolumetryInfo.demVerticalDatum}`
                        : ''}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      8. Deslocamento aplicado
                    </dt>
                    <dd className="font-mono-tabular max-w-[175px] text-right text-slate-800 dark:text-slate-200">
                      {sceneAltimetry?.displacementSummary ?? '0,00 m'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      9. Modo / compatibilidade
                    </dt>
                    <dd className="max-w-[175px] text-right font-medium text-slate-800 dark:text-slate-200">
                      {sceneAltimetry?.modeLabel ?? 'Modo A'} ·{' '}
                      {buildingVolumetryInfo.datumCompatibility === 'compatible'
                        ? 'Compatível'
                        : buildingVolumetryInfo.datumCompatibility === 'estimated-unconfirmed'
                          ? 'Referencial não confirmado (estimativa)'
                          : 'Indisponível'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      Fonte dos dados
                    </dt>
                    <dd className="max-w-[170px] text-right text-slate-700 dark:text-slate-300">
                      {activeFeature.sourceName &&
                      !buildingVolumetryInfo.dataSourceLabel.includes(
                        activeFeature.sourceName,
                      )
                        ? `${activeFeature.sourceName}${
                            buildingVolumetryInfo.demSourceName
                              ? ` + ${buildingVolumetryInfo.demSourceName}`
                              : ''
                          }`
                        : buildingVolumetryInfo.dataSourceLabel}
                    </dd>
                  </div>
                </dl>
                <p className="mt-1.5 rounded bg-white/80 px-2 py-1 text-[9.5px] leading-snug text-slate-600 dark:bg-slate-900/70 dark:text-slate-300">
                  {buildingVolumetryInfo.methodologicalNote}
                </p>
              </div>
            )}

            {isLineDomain && (
              <dl className="mt-1.5 space-y-1 text-[10px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-600 dark:text-slate-400">
                    {activeFeature.wasClipped
                      ? 'Extensão na Área de Estudo'
                      : 'Extensão do trecho'}
                  </dt>
                  <dd className="font-mono-tabular text-right font-semibold text-slate-900 dark:text-slate-100">
                    {formatLengthValue(activeFeature.lengthM)}
                  </dd>
                </div>
              </dl>
            )}

            {treeAttr && (
              <div className="mt-1.5 space-y-1.5 text-[10px]">
                <div className="flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                  <TreePine className="h-3.5 w-3.5" />
                  <span>Dados da Árvore</span>
                </div>
                <dl className="space-y-1">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">Espécie</dt>
                    <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                      {treeAttr.species ?? 'Não informado'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      Altura real cadastrada
                    </dt>
                    <dd className="font-mono-tabular text-right text-slate-900 dark:text-slate-100">
                      {rawTreeHeight !== null ? `${rawTreeHeight} m` : 'Não informado'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      Diâmetro de copa cadastrado
                    </dt>
                    <dd className="font-mono-tabular text-right text-slate-900 dark:text-slate-100">
                      {rawTreeCrown !== null ? `${rawTreeCrown} m` : 'Não informado'}
                    </dd>
                  </div>
                </dl>
                {treeAttr.usesStandardSymbol && (
                  <p className="rounded bg-slate-100 px-2 py-1 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                    Sem altura ou diâmetro de copa nos atributos originais: exibida com simbologia 3D padronizada.
                  </p>
                )}
              </div>
            )}

            {activeFeature.domain === 'amenities' && (
              <dl className="mt-1.5 space-y-1 text-[10px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-600 dark:text-slate-400">
                    Categoria original
                  </dt>
                  <dd className="text-right font-medium text-slate-900 dark:text-slate-100">
                    {formatAttributeValue(rawAmenityCategory)}
                  </dd>
                </div>
              </dl>
            )}
          </div>
        )}

        {/* Tabela de Atributos Originais */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold tracking-wider uppercase text-slate-600 dark:text-slate-400">
              Atributos da Feição
            </span>
            <div
              role="group"
              aria-label="Modo de exibição de atributos"
              className="flex rounded border border-slate-200 bg-slate-100 p-0.5 text-[10px] dark:border-slate-700 dark:bg-slate-800"
            >
              <button
                type="button"
                onClick={() => setAttrMode('summary')}
                className={`rounded px-1.5 py-0.5 font-medium ${
                  attrMode === 'summary'
                    ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Atributos resumidos
              </button>
              <button
                type="button"
                onClick={() => setAttrMode('all')}
                className={`rounded px-1.5 py-0.5 font-medium ${
                  attrMode === 'all'
                    ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Todos os atributos
              </button>
            </div>
          </div>

          {attributeEntries.length === 0 ? (
            <div className="mt-2 rounded border border-dashed border-slate-300 p-3 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
              Esta feição não possui atributos tabulares adicionais na fonte original.
            </div>
          ) : (
            <div className="mt-2 overflow-hidden rounded-md border border-slate-200 dark:border-slate-800">
              <table className="w-full table-fixed border-collapse text-left text-[10px]">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {attributeEntries.map(([key, val]) => {
                    const label = resolveFieldLabel(
                      key,
                      activeFeature.fieldAliases,
                    );
                    const formatted = formatAttributeValue(val);
                    return (
                      <tr
                        key={key}
                        className="odd:bg-white even:bg-slate-50/70 dark:odd:bg-slate-900 dark:even:bg-slate-950/40"
                      >
                        <th
                          scope="row"
                          title={key}
                          className="w-[44%] px-2 py-1.5 align-top font-semibold text-slate-600 dark:text-slate-300 break-words"
                        >
                          {label}
                        </th>
                        <td
                          className={`px-2 py-1.5 align-top break-words ${
                            formatted === 'Não informado'
                              ? 'italic text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {formatted}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {arcgisObjectId !== null && activeFeature.serviceUrl && (
            <div className="mt-2">
              <button
                type="button"
                disabled={enrichBusy}
                onClick={handleFetchComplementary}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw
                  className={`h-3 w-3 ${enrichBusy ? 'animate-spin' : ''}`}
                />
                <span>
                  {enrichBusy
                    ? 'Consultando atributos na PMV...'
                    : `Consultar atributos completos na PMV (OBJECTID ${arcgisObjectId})`}
                </span>
              </button>
              {enrichError && (
                <p className="mt-1 text-[10px] text-rose-600 dark:text-rose-400">
                  {enrichError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
