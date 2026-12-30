import React, {useEffect, useMemo, useState} from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Circle,
  Compass,
  Crosshair,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  FileUp,
  FolderPlus,
  Footprints,
  GitCompare,
  Globe,
  Landmark,
  Layers,
  MapPin,
  Maximize2,
  MousePointer,
  PenTool,
  Plus,
  RefreshCw,
  Ruler,
  Square,
  Trash2,
  Waypoints,
  XCircle,
} from 'lucide-react';
import {DEFAULT_DATA_SOURCES, OPEN_BASEMAPS} from '../constants/basemaps';
import type {OsmCategory} from '../services/openData';
import {WALKING_SPEED_OPTIONS} from '../services/valhalla';
import {VITORIA_INITIAL_CATALOG} from '../services/vitoriaArcgis';
import type {
  AccessibilityAnalysisResult,
  AccessibilityLoadProgress,
  AppSettings,
  DataSourceConfig,
  DiscoveredArcGisLayer,
  DiscoveredArcGisService,
  GeoLayer,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  IsochroneComparisonVisualizationMode,
  LayerGroup,
  LocalMdtImportProgress,
  LocalMdtLayerConfig,
  LocalMdtPalette,
  StudyAreaCoverageStatus,
  ToolMode,
  ValhallaAvailabilityStatus,
  ValhallaRuntimeConfig,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {formatCoordinates} from '../utils/crs';
import {computeFeatureMetrics} from '../utils/geoprocessing';
import {parseAndValidateWgs84Origin} from '../utils/isochroneOrigin';
import {
  extractStudyCircleInfo,
  getSourceOriginLabel,
  resolveLayerSourceOrigin,
} from '../utils/spatialAnalysis';

export type AreaLoadSourceMode = 'pmv-only' | 'osm-only' | 'both' | 'custom';

export interface DataLoadProgressState {
  active: boolean;
  currentLayer: string;
  fetchedCount: number;
  totalCount: number | null;
  completedSteps: number;
  totalSteps: number;
  error: string | null;
}

interface LeftPanelProps {
  layers: GeoLayer[];
  groups: LayerGroup[];
  selectedLayerId: string | null;
  studyAreaLayerId: string | null;
  toolMode: ToolMode;
  settings: AppSettings;
  hasMapBounds: boolean;
  discoveredServices: Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>;
  dataLoadProgress: DataLoadProgressState | null;
  onSelectLayer: (id: string) => void;
  onToggleLayerVisible: (id: string) => void;
  onMoveLayer: (id: string, direction: 'up' | 'down') => void;
  onZoomToLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onToggleGroup: (groupId: string) => void;
  onAddGroup: (name: string) => void;
  onConnectMunicipalSlot: (layerId: string) => void;
  onChangeToolMode: (mode: ToolMode) => void;
  onOpenImport: () => void;
  onLoadOsmData: (categories: OsmCategory[], scope: 'study-area' | 'viewport') => void;
  onLoadMultiSourceArea: (params: {
    mode: AreaLoadSourceMode;
    pmvLayers: Array<{
      serviceId: 'DadosAbertos' | 'HubGeoweb';
      layerId: number;
      label: string;
    }>;
    osmCategories: OsmCategory[];
    scope: 'study-area' | 'viewport';
  }) => Promise<void>;
  onLoadVitoriaSingleLayer: (
    serviceId: 'DadosAbertos' | 'HubGeoweb',
    layerId: number,
    label: string,
    scope: 'study-area' | 'viewport',
  ) => Promise<void>;
  onRefreshVitoriaServices: () => void;
  onCancelDataLoad: () => void;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onConnectExternalService: (params: {
    name: string;
    serviceType: 'geojson' | 'wfs' | 'wms' | 'arcgis-rest';
    url: string;
    wmsLayers?: string;
  }) => Promise<void>;
  onCreateStudyAreaByCoords: (coords: {west: number; south: number; east: number; north: number}) => void;
  autoSetStudyArea: boolean;
  onToggleAutoSetStudyArea: (val: boolean) => void;
  onOpenAreaAnalysis: () => void;
  onClearStudyArea: () => void;
  studyAreaCoverage: StudyAreaCoverageStatus | null;
  onUpdateStudyCircleRadius: (radiusMeters: number) => void;
  valhallaConfig: ValhallaRuntimeConfig;
  valhallaAvailability: ValhallaAvailabilityStatus | null;
  valhallaCheckingStatus: boolean;
  isochroneOrigin: [number, number] | null;
  walkingSpeedKmh: WalkingSpeedKmh;
  isochroneLoading: boolean;
  isochroneError: string | null;
  isochroneResult: IsochroneCalculationResult | null;
  onSetIsochroneOrigin: (origin: [number, number]) => void;
  onClearIsochroneOrigin: () => void;
  onChangeWalkingSpeed: (speed: WalkingSpeedKmh) => void;
  onCalculateIsochrones: () => void;
  onCancelIsochrones: () => void;
  onClearIsochrones: () => void;
  onCheckValhallaStatus: () => void;
  onExportIsochronesGeoJson: () => void;
  onUseIsochroneBandAsStudyArea: (minutes: 5 | 10 | 15) => void;
  isochroneComparison: IsochroneComparisonResult | null;
  isochroneComparisonLoading: boolean;
  isochroneVizMode: IsochroneComparisonVisualizationMode;
  isochroneDiffContour: 5 | 10 | 15;
  onCompareSpeeds: () => void;
  onClearComparison: () => void;
  onChangeIsochroneVizMode: (mode: IsochroneComparisonVisualizationMode) => void;
  onChangeIsochroneDiffContour: (minutes: 5 | 10 | 15) => void;
  onExportComparisonCsv: () => void;
  onExportComparisonGeoJson: () => void;
  // Fase 4.2: Acessibilidade Territorial
  accessibilityAnalysis: AccessibilityAnalysisResult | null;
  accessibilityLoading: boolean;
  accessibilityProgress: AccessibilityLoadProgress | null;
  onRunAccessibilityAnalysis: () => void;
  onCancelAccessibilityAnalysis: () => void;
  onRemoveAccessibilityAnalysis: () => void;
  onOpenAccessibilityPanel: () => void;
  // Fase 9.2.7: Importação de MDT/MDE local (GeoTIFF)
  localMdtLayers?: LocalMdtLayerConfig[];
  localMdtImportProgress?: LocalMdtImportProgress | null;
  localMdtImportError?: string | null;
  onImportLocalMdtFile?: (file: File) => void;
  onCancelLocalMdtImport?: () => void;
  onUpdateLocalMdtLayer?: (
    id: string,
    patch: Partial<Pick<LocalMdtLayerConfig, 'visible' | 'opacity' | 'palette' | 'useAsTerrain3d'>>,
  ) => void;
  onZoomToLocalMdtLayer?: (id: string) => void;
  onRemoveLocalMdtLayer?: (id: string) => void;
  // Fase 9.2.7.2: Reanexação local do arquivo GeoTIFF original para leitura nativa (1 m)
  localMdtNativeIds?: string[];
  onReattachLocalMdtFile?: (id: string, file: File) => void;
}

type LeftTab = 'layers' | 'draw' | 'sources' | 'isochrones';

function catalogKey(serviceId: string, layerId: number): string {
  return `${serviceId}:${layerId}`;
}

export const LeftPanel: React.FC<LeftPanelProps> = ({
  layers,
  groups,
  selectedLayerId,
  studyAreaLayerId,
  toolMode,
  settings,
  discoveredServices,
  dataLoadProgress,
  onSelectLayer,
  onToggleLayerVisible,
  onMoveLayer,
  onZoomToLayer,
  onDeleteLayer,
  onToggleGroup,
  onAddGroup,
  onConnectMunicipalSlot,
  onChangeToolMode,
  onOpenImport,
  onLoadMultiSourceArea,
  onLoadVitoriaSingleLayer,
  onRefreshVitoriaServices,
  onCancelDataLoad,
  onUpdateSettings,
  onConnectExternalService,
  onCreateStudyAreaByCoords,
  autoSetStudyArea,
  onToggleAutoSetStudyArea,
  onOpenAreaAnalysis,
  onClearStudyArea,
  studyAreaCoverage,
  onUpdateStudyCircleRadius,
  valhallaConfig,
  valhallaAvailability,
  valhallaCheckingStatus,
  isochroneOrigin,
  walkingSpeedKmh,
  isochroneLoading,
  isochroneError,
  isochroneResult,
  onSetIsochroneOrigin,
  onClearIsochroneOrigin,
  onChangeWalkingSpeed,
  onCalculateIsochrones,
  onCancelIsochrones,
  onClearIsochrones,
  onCheckValhallaStatus,
  onExportIsochronesGeoJson,
  onUseIsochroneBandAsStudyArea,
  isochroneComparison,
  isochroneComparisonLoading,
  isochroneVizMode,
  isochroneDiffContour,
  onCompareSpeeds,
  onClearComparison,
  onChangeIsochroneVizMode,
  onChangeIsochroneDiffContour,
  onExportComparisonCsv,
  onExportComparisonGeoJson,
  accessibilityAnalysis,
  accessibilityLoading,
  accessibilityProgress,
  onRunAccessibilityAnalysis,
  onCancelAccessibilityAnalysis,
  onRemoveAccessibilityAnalysis,
  onOpenAccessibilityPanel,
  localMdtLayers = [],
  localMdtImportProgress = null,
  localMdtImportError = null,
  onImportLocalMdtFile,
  onCancelLocalMdtImport,
  onUpdateLocalMdtLayer,
  onZoomToLocalMdtLayer,
  onRemoveLocalMdtLayer,
  localMdtNativeIds = [],
  onReattachLocalMdtFile,
}) => {
  const [activeTab, setActiveTab] = useState<LeftTab>('layers');
  const [layerSearch, setLayerSearch] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [showNewGroupInput, setShowNewGroupInput] = useState(false);
  const [expandedMdtMetaId, setExpandedMdtMetaId] = useState<string | null>(null);
  const mdtFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const reattachTargetIdRef = React.useRef<string | null>(null);
  const mdtReattachInputRef = React.useRef<HTMLInputElement | null>(null);

  // Carregamento multi-fonte na área
  const [areaSourceMode, setAreaSourceMode] = useState<AreaLoadSourceMode>('both');
  const [osmSelectedCats, setOsmSelectedCats] = useState<OsmCategory[]>([
    'buildings',
    'roads',
    'green',
    'amenities',
  ]);
  const [pmvSelectedKeys, setPmvSelectedKeys] = useState<string[]>(() =>
    VITORIA_INITIAL_CATALOG.filter((c) => c.defaultSelected).map((c) =>
      catalogKey(c.serviceId, c.layerId),
    ),
  );

  // Filtro e descoberta de camadas no gerenciador de fontes
  const [vitoriaFilter, setVitoriaFilter] = useState('');
  const [showAllDiscovered, setShowAllDiscovered] = useState(false);
  const [loadingSingleKey, setLoadingSingleKey] = useState<string | null>(null);
  const [singleLayerMsg, setSingleLayerMsg] = useState<string | null>(null);

  // Estado para inserção manual de coordenadas de área de estudo
  const [coordFormOpen, setCoordFormOpen] = useState(false);
  const [bboxCoords, setBboxCoords] = useState({
    south: '-20.3220',
    west: '-40.3220',
    north: '-20.3100',
    east: '-40.3050',
  });

  // Estado para conector de serviço externo OGC / ArcGIS
  const [svcName, setSvcName] = useState('');
  const [svcType, setSvcType] = useState<'geojson' | 'wfs' | 'wms' | 'arcgis-rest'>('geojson');
  const [svcUrl, setSvcUrl] = useState('');
  const [svcWmsLayers, setSvcWmsLayers] = useState('');
  const [svcBusy, setSvcBusy] = useState(false);
  const [svcMsg, setSvcMsg] = useState<string | null>(null);

  const dataSources: DataSourceConfig = settings.dataSources ?? DEFAULT_DATA_SOURCES;

  const updateDataSources = (partial: Partial<DataSourceConfig>) => {
    onUpdateSettings({
      dataSources: {...dataSources, ...partial},
    });
  };

  const studyAreaLayer = useMemo(
    () => layers.find((l) => l.id === studyAreaLayerId) ?? null,
    [layers, studyAreaLayerId],
  );

  const studyAreaMetrics = useMemo(() => {
    const feat = studyAreaLayer?.data.features[0];
    if (!feat) return null;
    return computeFeatureMetrics(feat);
  }, [studyAreaLayer]);

  const studyCircleInfo = useMemo(
    () => extractStudyCircleInfo(studyAreaLayer?.data.features[0]),
    [studyAreaLayer],
  );

  const [circleRadiusInput, setCircleRadiusInput] = useState('');

  useEffect(() => {
    if (studyCircleInfo) {
      setCircleRadiusInput(String(Math.round(studyCircleInfo.radiusMeters)));
    } else {
      setCircleRadiusInput('');
    }
  }, [studyCircleInfo]);

  const [isoLatInput, setIsoLatInput] = useState(
    isochroneOrigin ? isochroneOrigin[1].toFixed(6) : '',
  );
  const [isoLonInput, setIsoLonInput] = useState(
    isochroneOrigin ? isochroneOrigin[0].toFixed(6) : '',
  );
  const [originInputError, setOriginInputError] = useState<string | null>(null);

  useEffect(() => {
    if (isochroneOrigin) {
      setIsoLatInput(isochroneOrigin[1].toFixed(6));
      setIsoLonInput(isochroneOrigin[0].toFixed(6));
    } else {
      setIsoLatInput('');
      setIsoLonInput('');
    }
    setOriginInputError(null);
  }, [isochroneOrigin]);

  const isOriginDraftEdited = useMemo(() => {
    if (!isochroneOrigin) {
      return isoLatInput.trim().length > 0 || isoLonInput.trim().length > 0;
    }
    return (
      isoLatInput.trim() !== isochroneOrigin[1].toFixed(6) ||
      isoLonInput.trim() !== isochroneOrigin[0].toFixed(6)
    );
  }, [isochroneOrigin, isoLatInput, isoLonInput]);

  const filteredLayers = useMemo(() => {
    const q = layerSearch.trim().toLowerCase();
    if (!q) return layers;
    return layers.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        getSourceOriginLabel(resolveLayerSourceOrigin(l)).toLowerCase().includes(q),
    );
  }, [layers, layerSearch]);

  const allDiscoveredVitoriaLayers = useMemo(() => {
    const list: DiscoveredArcGisLayer[] = [
      ...discoveredServices.DadosAbertos.layers,
      ...discoveredServices.HubGeoweb.layers,
    ];
    return list;
  }, [discoveredServices]);

  const filteredDiscoveredVitoria = useMemo(() => {
    const q = vitoriaFilter.trim().toLowerCase();
    if (!q) {
      return allDiscoveredVitoriaLayers;
    }
    return allDiscoveredVitoriaLayers.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.serviceId.toLowerCase().includes(q) ||
        String(l.layerId) === q,
    );
  }, [allDiscoveredVitoriaLayers, vitoriaFilter]);

  const filteredCatalogHighlights = useMemo(() => {
    const q = vitoriaFilter.trim().toLowerCase();
    if (!q) return VITORIA_INITIAL_CATALOG;
    return VITORIA_INITIAL_CATALOG.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.serviceId.toLowerCase().includes(q) ||
        String(c.layerId) === q,
    );
  }, [vitoriaFilter]);

  const toggleOsmCat = (cat: OsmCategory) => {
    setOsmSelectedCats((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  };

  const togglePmvKey = (key: string) => {
    setPmvSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleConnectService = async (e: React.FormEvent) => {
    e.preventDefault();
    setSvcMsg(null);
    setSvcBusy(true);
    try {
      await onConnectExternalService({
        name: svcName.trim() || 'Serviço Externo',
        serviceType: svcType,
        url: svcUrl.trim(),
        wmsLayers: svcWmsLayers.trim(),
      });
      setSvcName('');
      setSvcUrl('');
      setSvcWmsLayers('');
      setSvcMsg('Camada externa conectada com sucesso.');
    } catch (err) {
      setSvcMsg(err instanceof Error ? err.message : 'Erro ao conectar serviço.');
    } finally {
      setSvcBusy(false);
    }
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    onAddGroup(newGroupName.trim());
    setNewGroupName('');
    setShowNewGroupInput(false);
  };

  const handleTriggerAreaLoad = () => {
    const pmvCatalogMap = new Map(
      VITORIA_INITIAL_CATALOG.map((c) => [catalogKey(c.serviceId, c.layerId), c]),
    );
    const discoveredMap = new Map(
      allDiscoveredVitoriaLayers.map((d) => [catalogKey(d.serviceId, d.layerId), d]),
    );

    const pmvLayers = pmvSelectedKeys
      .map((k) => {
        const cat = pmvCatalogMap.get(k);
        if (cat) {
          return {serviceId: cat.serviceId, layerId: cat.layerId, label: cat.label};
        }
        const disc = discoveredMap.get(k);
        if (disc && (disc.serviceId === 'DadosAbertos' || disc.serviceId === 'HubGeoweb')) {
          return {
            serviceId: disc.serviceId,
            layerId: disc.layerId,
            label: `${disc.name} (PMV)`,
          };
        }
        return null;
      })
      .filter((x): x is {serviceId: 'DadosAbertos' | 'HubGeoweb'; layerId: number; label: string} =>
        Boolean(x),
      );

    void onLoadMultiSourceArea({
      mode: areaSourceMode,
      pmvLayers,
      osmCategories: osmSelectedCats,
      scope: studyAreaLayer ? 'study-area' : 'viewport',
    });
  };

  const handleLoadSingleVitoria = async (
    serviceId: 'DadosAbertos' | 'HubGeoweb',
    layerId: number,
    label: string,
  ) => {
    const key = catalogKey(serviceId, layerId);
    setLoadingSingleKey(key);
    setSingleLayerMsg(null);
    try {
      await onLoadVitoriaSingleLayer(
        serviceId,
        layerId,
        label,
        studyAreaLayer ? 'study-area' : 'viewport',
      );
      setSingleLayerMsg(`Camada "${label}" carregada com sucesso.`);
    } catch (err) {
      setSingleLayerMsg(err instanceof Error ? err.message : 'Falha ao consultar camada.');
    } finally {
      setLoadingSingleKey(null);
    }
  };

  const needsPmv = areaSourceMode === 'pmv-only' || areaSourceMode === 'both' || areaSourceMode === 'custom';
  const needsOsm = areaSourceMode === 'osm-only' || areaSourceMode === 'both' || areaSourceMode === 'custom';

  const loadButtonDisabled =
    Boolean(dataLoadProgress?.active) ||
    (needsPmv && !dataSources.vitoriaEnabled && !needsOsm) ||
    (needsOsm && !dataSources.osmEnabled && !needsPmv) ||
    (!dataSources.vitoriaEnabled && !dataSources.osmEnabled) ||
    (needsPmv && pmvSelectedKeys.length === 0 && (!needsOsm || osmSelectedCats.length === 0)) ||
    (needsOsm && osmSelectedCats.length === 0 && (!needsPmv || pmvSelectedKeys.length === 0));

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Abas superiores do painel esquerdo */}
      <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
        <button
          type="button"
          onClick={() => setActiveTab('layers')}
          className={`flex items-center justify-center gap-1 py-2.5 px-1 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'layers'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Layers className="h-3 w-3 shrink-0" />
          <span>Camadas</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('draw')}
          className={`flex items-center justify-center gap-1 py-2.5 px-1 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'draw'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <PenTool className="h-3 w-3 shrink-0" />
          <span>Desenho</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('sources')}
          className={`flex items-center justify-center gap-1 py-2.5 px-1 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'sources'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Database className="h-3 w-3 shrink-0" />
          <span>Fontes</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('isochrones')}
          className={`flex items-center justify-center gap-1 py-2.5 px-1 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'isochrones'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Footprints className="h-3 w-3 shrink-0" />
          <span>Isócronas</span>
        </button>
      </div>

      {/* Conteúdo rolável */}
      <div className="flex-1 overflow-y-auto p-3 gis-scroll">
        {/* ABA 1: CAMADAS */}
        {activeTab === 'layers' && (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={layerSearch}
                onChange={(e) => setLayerSearch(e.target.value)}
                placeholder="Filtrar camadas ou fonte..."
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <button
                type="button"
                title="Criar grupo de camadas"
                onClick={() => setShowNewGroupInput((v) => !v)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Importar arquivo local"
                onClick={onOpenImport}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-teal-700 text-white hover:bg-teal-600"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showNewGroupInput && (
              <form onSubmit={handleCreateGroupSubmit} className="flex gap-1.5">
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Nome do novo grupo..."
                  className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800"
                />
                <button
                  type="submit"
                  className="rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700 dark:bg-teal-700 whitespace-nowrap"
                >
                  Criar
                </button>
              </form>
            )}

            {/* Fase 9.2.7: Importar raster — MDT/MDE (GeoTIFF local no navegador) */}
            {onImportLocalMdtFile && (
              <div
                data-testid="local-mdt-manager-section"
                className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50/50 p-2 dark:border-emerald-900/60 dark:bg-emerald-950/20"
              >
                <input
                  ref={mdtFileInputRef}
                  type="file"
                  accept=".tif,.tiff"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onImportLocalMdtFile(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={Boolean(localMdtImportProgress?.active)}
                  onClick={() => mdtFileInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-1.5 rounded bg-emerald-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                >
                  <FileUp className="h-3.5 w-3.5 shrink-0" />
                  <span>Importar raster — MDT/MDE</span>
                </button>
                <div className="text-[9.5px] leading-tight text-slate-600 dark:text-slate-400">
                  Suporte inicial: GeoTIFF (.tif/.tiff) banda única · processamento 100% local (sem envio a servidores externos).
                </div>

                {localMdtImportProgress?.active && (
                  <div className="space-y-1 rounded border border-emerald-300 bg-white p-1.5 text-[10px] dark:border-emerald-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-emerald-900 dark:text-emerald-200">
                        {localMdtImportProgress.stage}
                      </span>
                      <span className="font-mono-tabular font-semibold">
                        {localMdtImportProgress.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded bg-emerald-100 dark:bg-emerald-950">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{width: `${localMdtImportProgress.percent}%`}}
                      />
                    </div>
                    {onCancelLocalMdtImport && (
                      <button
                        type="button"
                        onClick={onCancelLocalMdtImport}
                        className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-rose-700 hover:underline dark:text-rose-300"
                      >
                        <XCircle className="h-3 w-3" />
                        Cancelar importação
                      </button>
                    )}
                  </div>
                )}

                {localMdtImportError && (
                  <div className="rounded border border-rose-200 bg-rose-50 p-1.5 text-[10px] text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                    {localMdtImportError}
                  </div>
                )}

                {localMdtLayers.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {onReattachLocalMdtFile && (
                      <input
                        ref={mdtReattachInputRef}
                        type="file"
                        accept=".tif,.tiff,image/tiff"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          const targetId = reattachTargetIdRef.current;
                          e.target.value = '';
                          if (file && targetId) {
                            onReattachLocalMdtFile(targetId, file);
                          }
                        }}
                      />
                    )}
                    {localMdtLayers.map((mdt) => {
                      const meta = mdt.metadata;
                      const expanded = expandedMdtMetaId === mdt.id;
                      const hasNativeHandle = localMdtNativeIds.includes(mdt.id);
                      return (
                        <div
                          key={mdt.id}
                          className="rounded border border-slate-200 bg-white p-2 space-y-1.5 text-[10px] dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-slate-900 dark:text-white">
                                {meta.fileName}
                              </div>
                              <div className="font-mono-tabular text-[9px] text-slate-500">
                                {meta.horizontalEpsg ?? 'CRS n/d'} · {meta.resolutionX.toFixed(1)}×{meta.resolutionY.toFixed(1)} m
                                {meta.persistedInIndexedDb ? ' · IndexedDB' : ' · Sessão'}
                              </div>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                title={mdt.visible ? 'Ocultar raster' : 'Exibir raster'}
                                onClick={() =>
                                  onUpdateLocalMdtLayer?.(mdt.id, {visible: !mdt.visible})
                                }
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                {mdt.visible ? (
                                  <Eye className="h-3 w-3 text-emerald-700" />
                                ) : (
                                  <EyeOff className="h-3 w-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                title="Zoom para extensão do MDT"
                                onClick={() => onZoomToLocalMdtLayer?.(mdt.id)}
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Maximize2 className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="Remover MDT"
                                onClick={() => onRemoveLocalMdtLayer?.(mdt.id)}
                                className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 text-[9px] text-slate-600 dark:text-slate-400">
                            <span>Opac.:</span>
                            <input
                              type="range"
                              min={0.1}
                              max={1}
                              step={0.05}
                              value={mdt.opacity}
                              onChange={(e) =>
                                onUpdateLocalMdtLayer?.(mdt.id, {opacity: Number(e.target.value)})
                              }
                              className="flex-1 accent-emerald-600"
                            />
                            <span className="font-mono-tabular w-6 text-right">
                              {Math.round(mdt.opacity * 100)}%
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-1">
                            <select
                              value={mdt.palette}
                              onChange={(e) =>
                                onUpdateLocalMdtLayer?.(mdt.id, {
                                  palette: e.target.value as LocalMdtPalette,
                                })
                              }
                              className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[9px] dark:border-slate-700 dark:bg-slate-800"
                            >
                              <option value="hypsometric">Hipsométrica</option>
                              <option value="grayscale">Escala de cinza</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateLocalMdtLayer?.(mdt.id, {
                                  useAsTerrain3d: !mdt.useAsTerrain3d,
                                })
                              }
                              className={`rounded border px-1 py-0.5 text-[9px] font-semibold ${
                                mdt.useAsTerrain3d
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {mdt.useAsTerrain3d ? 'Terreno 3D ativo' : 'Usar no Terreno 3D'}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => setExpandedMdtMetaId(expanded ? null : mdt.id)}
                              className="text-[9px] font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
                            >
                              {expanded ? 'Ocultar metadados' : 'Ver metadados completos'}
                            </button>
                            {hasNativeHandle ? (
                              <span
                                data-testid={`mdt-native-status-${mdt.id}`}
                                className="rounded bg-emerald-100 px-1.5 py-0.5 text-[8px] font-bold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                              >
                                Handle nativo ({meta.resolutionX.toFixed(1)} m)
                              </span>
                            ) : (
                              onReattachLocalMdtFile && (
                                <button
                                  type="button"
                                  data-testid={`mdt-reattach-btn-${mdt.id}`}
                                  onClick={() => {
                                    reattachTargetIdRef.current = mdt.id;
                                    mdtReattachInputRef.current?.click();
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[8.5px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                                >
                                  <FileUp className="h-2.5 w-2.5" />
                                  Reanexar .tif ({meta.resolutionX.toFixed(0)} m)
                                </button>
                              )
                            )}
                          </div>

                          {expanded && (
                            <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded bg-slate-50 p-1.5 text-[8.5px] dark:bg-slate-800/60">
                              <dt className="text-slate-500">Arquivo:</dt>
                              <dd className="truncate font-medium">{meta.fileName}</dd>
                              <dt className="text-slate-500">CRS horiz.:</dt>
                              <dd className="truncate">{meta.horizontalCrsLabel}</dd>
                              <dt className="text-slate-500">Resolução:</dt>
                              <dd className="font-mono-tabular">
                                {meta.resolutionX.toFixed(2)} × {meta.resolutionY.toFixed(2)} ({meta.horizontalUnit})
                              </dd>
                              <dt className="text-slate-500">Dimensões:</dt>
                              <dd className="font-mono-tabular">
                                {meta.originalWidth}×{meta.originalHeight} px
                                {meta.downsampledForMemory
                                  ? ` (grade ${meta.width}×${meta.height})`
                                  : ''}
                              </dd>
                              <dt className="text-slate-500">Extensão:</dt>
                              <dd className="font-mono-tabular">
                                [{meta.bboxWgs84.map((v) => v.toFixed(4)).join(', ')}]
                              </dd>
                              <dt className="text-slate-500">Tipo dados:</dt>
                              <dd className="font-mono-tabular">
                                {meta.dataType} · {meta.bandCount} banda(s)
                              </dd>
                              <dt className="text-slate-500">NoData:</dt>
                              <dd className="font-mono-tabular">
                                {meta.noDataValue !== null ? meta.noDataValue : 'Não declarado'}
                              </dd>
                              <dt className="text-slate-500">Alt. mín/máx:</dt>
                              <dd className="font-mono-tabular">
                                {meta.minElevationM !== null ? `${meta.minElevationM.toFixed(2)} m` : '—'} /{' '}
                                {meta.maxElevationM !== null ? `${meta.maxElevationM.toFixed(2)} m` : '—'}
                              </dd>
                              <dt className="text-slate-500">Unid. H / V:</dt>
                              <dd>
                                {meta.horizontalUnit} / {meta.verticalUnit}
                              </dd>
                              <dt className="text-slate-500">Ref. altim.:</dt>
                              <dd>{meta.verticalDatum}</dd>
                            </dl>
                          )}

                          {meta.warnings.length > 0 && (
                            <div className="space-y-0.5 text-[8.5px] text-amber-800 dark:text-amber-200">
                              {meta.warnings.map((w, i) => (
                                <div key={i}>• {w}</div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div className="text-[8.5px] text-slate-500">
                      Persistência local (IndexedDB) sujeita aos limites de armazenamento do navegador. O raster nunca é enviado ao repositório GitHub.
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5">
              {groups.map((grp) => {
                const grpLayers = filteredLayers.filter((l) => l.groupId === grp.id);
                if (layerSearch.trim() && grpLayers.length === 0) return null;

                return (
                  <div
                    key={grp.id}
                    className="border-b border-slate-100 pb-2 last:border-b-0 dark:border-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleGroup(grp.id)}
                      className="flex w-full items-center justify-between py-1 text-left text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      <span className="flex items-center gap-1 truncate">
                        {grp.collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">{grp.name}</span>
                      </span>
                      <span className="font-mono-tabular text-[10px] text-slate-400">
                        {grpLayers.length}
                      </span>
                    </button>

                    {!grp.collapsed && (
                      <div className="mt-1 space-y-1">
                        {grpLayers.length === 0 ? (
                          <div className="px-2 py-1.5 text-[11px] text-slate-400">
                            Nenhuma camada neste grupo.
                          </div>
                        ) : (
                          grpLayers.map((layer) => {
                            const isSelected = layer.id === selectedLayerId;
                            const isSlotUnconnected =
                              layer.kind === 'municipal-slot' && !layer.isConnected;
                            const globalIdx = layers.findIndex((x) => x.id === layer.id);
                            const origin = resolveLayerSourceOrigin(layer);
                            const originLabel = getSourceOriginLabel(origin);
                            const originQualification =
                              origin === 'vitoria-pmv'
                                ? 'fonte oficial'
                                : origin === 'osm'
                                  ? 'fonte colaborativa'
                                  : origin === 'local-file'
                                    ? 'fonte do usuário'
                                    : '';

                            return (
                              <div
                                key={layer.id}
                                onClick={() => onSelectLayer(layer.id)}
                                className={`group flex items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 text-xs cursor-pointer transition-colors ${
                                  isSelected
                                    ? 'border-teal-600/50 bg-teal-50/70 dark:border-teal-500/40 dark:bg-teal-950/30'
                                    : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!isSlotUnconnected) onToggleLayerVisible(layer.id);
                                    }}
                                    disabled={isSlotUnconnected}
                                    title={
                                      isSlotUnconnected
                                        ? 'Conecte uma fonte real para ativar'
                                        : layer.visible
                                          ? 'Ocultar camada'
                                          : 'Exibir camada'
                                    }
                                    className="shrink-0 text-slate-500 hover:text-slate-800 disabled:opacity-30 dark:text-slate-400"
                                  >
                                    {layer.visible ? (
                                      <Eye className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                                    ) : (
                                      <EyeOff className="h-3.5 w-3.5" />
                                    )}
                                  </button>

                                  <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-xs border border-black/15"
                                    style={{backgroundColor: layer.style.fillColor}}
                                  />

                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                                      {layer.name}
                                    </div>
                                    <div className="truncate font-mono-tabular text-[10px] text-slate-500">
                                      {isSlotUnconnected
                                        ? 'Sem fonte conectada'
                                        : layer.kind === 'wms'
                                          ? `${originLabel} · WMS`
                                          : `${originLabel}${originQualification ? ` · ${originQualification}` : ''} · ${layer.data.features.length} feições`}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-0.5 shrink-0">
                                  {isSlotUnconnected ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onConnectMunicipalSlot(layer.id);
                                      }}
                                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 hover:bg-teal-50 dark:border-slate-700 dark:text-teal-400 dark:hover:bg-slate-800 whitespace-nowrap"
                                    >
                                      Conectar
                                    </button>
                                  ) : (
                                    <div className="hidden group-hover:flex items-center gap-0.5">
                                      <button
                                        type="button"
                                        title="Enquadrar camada"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onZoomToLayer(layer.id);
                                        }}
                                        className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:hover:bg-slate-700"
                                      >
                                        <Maximize2 className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Mover para cima (ordem de desenho)"
                                        disabled={globalIdx <= 0}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onMoveLayer(layer.id, 'up');
                                        }}
                                        className="rounded p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:hover:bg-slate-700"
                                      >
                                        <ArrowUp className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Mover para baixo (ordem de desenho)"
                                        disabled={globalIdx >= layers.length - 1}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onMoveLayer(layer.id, 'down');
                                        }}
                                        className="rounded p-1 text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:hover:bg-slate-700"
                                      >
                                        <ArrowDown className="h-3 w-3" />
                                      </button>
                                      {!layer.isSystem && (
                                        <button
                                          type="button"
                                          title="Remover camada"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onDeleteLayer(layer.id);
                                          }}
                                          className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ABA 2: DESENHO, MEDIÇÃO E CARREGAMENTO MULTI-FONTE POR ÁREA */}
        {activeTab === 'draw' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Ferramentas de Seleção e Desenho
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Selecione feições para inspeção ou desenhe geometrias no mapa.
              </p>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {[
                  {id: 'select' as ToolMode, label: 'Selecionar', Icon: MousePointer},
                  {id: 'draw-circle' as ToolMode, label: 'Círculo', Icon: Circle},
                  {id: 'draw-rectangle' as ToolMode, label: 'Retângulo', Icon: Square},
                  {id: 'draw-polygon' as ToolMode, label: 'Polígono', Icon: PenTool},
                  {id: 'draw-line' as ToolMode, label: 'Linha', Icon: Waypoints},
                  {id: 'draw-point' as ToolMode, label: 'Ponto', Icon: MapPin},
                  {id: 'measure-distance' as ToolMode, label: 'Medir Distância', Icon: Ruler},
                  {id: 'measure-area' as ToolMode, label: 'Medir Área', Icon: Maximize2},
                  {id: 'elevation-query' as ToolMode, label: 'Altitude Ponto', Icon: Crosshair},
                  {id: 'draw-profile' as ToolMode, label: 'Perfil Topogr.', Icon: Activity},
                ].map(({id, label, Icon}) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={toolMode === id}
                    onClick={() => onChangeToolMode(id)}
                    className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      toolMode === id
                        ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>

              <label className="mt-2.5 flex items-start gap-2 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoSetStudyArea}
                  onChange={(e) => onToggleAutoSetStudyArea(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>Definir círculo, retângulo ou polígono desenhado automaticamente como Área de Estudo</span>
              </label>
            </div>

            <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Delimitação da Área de Estudo
                </h3>
                <button
                  type="button"
                  onClick={() => setCoordFormOpen((v) => !v)}
                  className="text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
                >
                  {coordFormOpen ? 'Fechar coords.' : 'Por coordenadas'}
                </button>
              </div>

              {coordFormOpen && (
                <div className="mt-2 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <label className="space-y-0.5">
                      <span className="text-slate-500">Sul (Lat mín.)</span>
                      <input
                        type="text"
                        value={bboxCoords.south}
                        onChange={(e) => setBboxCoords({...bboxCoords, south: e.target.value})}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500">Norte (Lat máx.)</span>
                      <input
                        type="text"
                        value={bboxCoords.north}
                        onChange={(e) => setBboxCoords({...bboxCoords, north: e.target.value})}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500">Oeste (Lon mín.)</span>
                      <input
                        type="text"
                        value={bboxCoords.west}
                        onChange={(e) => setBboxCoords({...bboxCoords, west: e.target.value})}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-500">Leste (Lon máx.)</span>
                      <input
                        type="text"
                        value={bboxCoords.east}
                        onChange={(e) => setBboxCoords({...bboxCoords, east: e.target.value})}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const west = Number.parseFloat(bboxCoords.west);
                      const south = Number.parseFloat(bboxCoords.south);
                      const east = Number.parseFloat(bboxCoords.east);
                      const north = Number.parseFloat(bboxCoords.north);
                      if ([west, south, east, north].every(Number.isFinite)) {
                        onCreateStudyAreaByCoords({west, south, east, north});
                        setCoordFormOpen(false);
                      }
                    }}
                    className="w-full rounded bg-slate-900 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-600"
                  >
                    Definir Retângulo da Área
                  </button>
                </div>
              )}

              {studyAreaMetrics && studyAreaMetrics.areaM2 !== null ? (
                <div className="mt-2 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="font-medium text-slate-800 dark:text-slate-100">
                    {studyAreaLayer?.name}
                  </div>
                  <div className="grid grid-cols-2 gap-1 font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
                    <span>Área (m²):</span>
                    <span className="text-right font-semibold">
                      {studyAreaMetrics.areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²
                    </span>
                    <span>Área (ha):</span>
                    <span className="text-right font-semibold">
                      {(studyAreaMetrics.areaHa ?? 0).toFixed(3)} ha
                    </span>
                    <span>Área (km²):</span>
                    <span className="text-right">
                      {(studyAreaMetrics.areaM2 / 1_000_000).toFixed(4)} km²
                    </span>
                    <span>Perímetro:</span>
                    <span className="text-right">
                      {(studyAreaMetrics.perimeterM ?? 0).toLocaleString('pt-BR', {maximumFractionDigits: 1})} m
                    </span>
                    {studyAreaMetrics.centroid && (
                      <>
                        <span>Centroide:</span>
                        <span className="text-right text-[10px]">
                          {formatCoordinates(
                            studyAreaMetrics.centroid[0],
                            studyAreaMetrics.centroid[1],
                            settings.crs,
                          )}
                        </span>
                      </>
                    )}
                  </div>

                  {studyCircleInfo && (
                    <div className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-700">
                      <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200">
                        Editar raio do círculo (m)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={10}
                          max={50000}
                          step={10}
                          aria-label="Raio do círculo no painel de desenho (m)"
                          value={circleRadiusInput}
                          onChange={(e) => setCircleRadiusInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              const parsed = Number.parseFloat(circleRadiusInput);
                              if (Number.isFinite(parsed) && parsed >= 10) {
                                onUpdateStudyCircleRadius(parsed);
                              }
                            }
                          }}
                          className="w-24 rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-xs text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = Number.parseFloat(circleRadiusInput);
                            if (Number.isFinite(parsed) && parsed >= 10) {
                              onUpdateStudyCircleRadius(parsed);
                            }
                          }}
                          className="flex-1 rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-700 dark:bg-teal-700 dark:hover:bg-teal-600 whitespace-nowrap"
                        >
                          Atualizar raio
                        </button>
                      </div>
                    </div>
                  )}

                  {studyAreaCoverage && studyAreaCoverage.status !== 'no-loaded-layers' && (
                    <div
                      className={`rounded border px-2 py-1.5 text-[10px] leading-relaxed ${
                        studyAreaCoverage.status === 'sufficient'
                          ? 'border-teal-200 bg-teal-50/80 text-teal-900 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-200'
                          : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                      }`}
                    >
                      {studyAreaCoverage.message}
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={onOpenAreaAnalysis}
                      className="flex w-full items-center justify-center gap-1 rounded bg-teal-700 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-teal-600 whitespace-nowrap"
                    >
                      <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                      <span>Ver Análise da Área</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearStudyArea}
                      title="Remove apenas o perímetro da Área de Estudo e os indicadores derivados, preservando camadas carregadas e desenhos manuais"
                      className="flex w-full items-center justify-center gap-1 rounded border border-red-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      <span>REMOVER ÁREA DE ESTUDO</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Desenhe um círculo, retângulo ou polígono, ou selecione um polígono existente no mapa para defini-lo como Área de Estudo.
                </p>
              )}
            </div>

            {/* Carregar Dados na Área (Multi-Fonte: PMV Vitória + OpenStreetMap) */}
            <div className="border-t border-slate-200 pt-3 dark:border-slate-800 space-y-2.5">
              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Carregamento Multi-Fonte na Área
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Consulte dados oficiais da Prefeitura de Vitória, OpenStreetMap ou ambos simultaneamente.
                </p>
              </div>

              {/* Escolha do modo de origem */}
              <div className="space-y-1 text-[11px]">
                {[
                  {id: 'both' as AreaLoadSourceMode, label: 'Ambas as fontes (PMV + OpenStreetMap)'},
                  {id: 'pmv-only' as AreaLoadSourceMode, label: 'Somente Prefeitura de Vitória (ArcGIS)'},
                  {id: 'osm-only' as AreaLoadSourceMode, label: 'Somente OpenStreetMap (Overpass)'},
                  {id: 'custom' as AreaLoadSourceMode, label: 'Seleção personalizada de camadas'},
                ].map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2 rounded border px-2 py-1.5 cursor-pointer transition-colors ${
                      areaSourceMode === opt.id
                        ? 'border-teal-600 bg-teal-50/70 text-teal-900 dark:border-teal-500 dark:bg-teal-950/30 dark:text-teal-200'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="area-source-mode"
                      checked={areaSourceMode === opt.id}
                      onChange={() => setAreaSourceMode(opt.id)}
                      className="text-teal-600 focus:ring-teal-500"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>

              {/* Seleção de camadas da Prefeitura de Vitória */}
              {needsPmv && (
                <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Prefeitura de Vitória (Oficial)
                    </span>
                    <span className="font-mono-tabular text-[10px] text-slate-500">
                      {dataSources.vitoriaEnabled ? `${pmvSelectedKeys.length} sel.` : 'Desativada'}
                    </span>
                  </div>
                  {!dataSources.vitoriaEnabled ? (
                    <div className="text-[11px] text-slate-500">
                      Fonte desativada na aba Fontes.
                    </div>
                  ) : (
                    <div className="max-h-36 space-y-1 overflow-y-auto pr-1 gis-scroll text-[11px]">
                      {VITORIA_INITIAL_CATALOG.map((item) => {
                        const key = catalogKey(item.serviceId, item.layerId);
                        return (
                          <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={pmvSelectedKeys.includes(key)}
                              onChange={() => togglePmvKey(key)}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                            />
                            <span className="truncate text-slate-700 dark:text-slate-200">
                              {item.label.replace(' (PMV)', '')}
                            </span>
                            <span className="ml-auto shrink-0 font-mono-tabular text-[9px] text-slate-400">
                              {item.serviceId === 'DadosAbertos' ? 'DA' : 'HUB'}·{item.layerId}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Seleção de categorias OpenStreetMap */}
              {needsOsm && (
                <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      OpenStreetMap (Overpass ODbL)
                    </span>
                    <span className="font-mono-tabular text-[10px] text-slate-500">
                      {dataSources.osmEnabled ? `${osmSelectedCats.length} sel.` : 'Desativada'}
                    </span>
                  </div>
                  {!dataSources.osmEnabled ? (
                    <div className="text-[11px] text-slate-500">
                      Fonte desativada na aba Fontes.
                    </div>
                  ) : (
                    <div className="space-y-1 text-[11px]">
                      {[
                        {id: 'buildings' as OsmCategory, label: 'Edificações (pegadas e alturas)'},
                        {id: 'roads' as OsmCategory, label: 'Sistema viário (ruas e vias)'},
                        {id: 'green' as OsmCategory, label: 'Áreas verdes e arborização'},
                        {id: 'water' as OsmCategory, label: 'Hidrografia e corpos d’água'},
                        {id: 'amenities' as OsmCategory, label: 'Equipamentos e transporte'},
                      ].map((cat) => (
                        <label key={cat.id} className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={osmSelectedCats.includes(cat.id)}
                            onChange={() => toggleOsmCat(cat.id)}
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                          <span className="text-slate-700 dark:text-slate-200">{cat.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Progresso e cancelamento */}
              {dataLoadProgress && dataLoadProgress.active && (
                <div className="space-y-1.5 rounded-md border border-teal-200 bg-teal-50/70 p-2.5 text-[11px] dark:border-teal-800 dark:bg-teal-950/30">
                  <div className="flex items-center justify-between gap-2 font-medium text-teal-900 dark:text-teal-200">
                    <span className="truncate">{dataLoadProgress.currentLayer}</span>
                    <span className="shrink-0 font-mono-tabular text-[10px]">
                      {dataLoadProgress.completedSteps}/{dataLoadProgress.totalSteps}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-teal-100 dark:bg-teal-900">
                    <div
                      className="h-full bg-teal-600 transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((dataLoadProgress.completedSteps + 0.35) /
                              Math.max(1, dataLoadProgress.totalSteps)) *
                              100,
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono-tabular text-[10px] text-teal-800 dark:text-teal-300">
                    <span>
                      Obtidas: {dataLoadProgress.fetchedCount}
                      {dataLoadProgress.totalCount !== null
                        ? ` / ${dataLoadProgress.totalCount}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={onCancelDataLoad}
                      className="flex items-center gap-1 font-sans font-medium text-red-700 hover:underline dark:text-red-400 whitespace-nowrap"
                    >
                      <XCircle className="h-3 w-3" />
                      <span>Cancelar</span>
                    </button>
                  </div>
                </div>
              )}

              {dataLoadProgress?.error && !dataLoadProgress.active && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {dataLoadProgress.error}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  disabled={loadButtonDisabled}
                  onClick={handleTriggerAreaLoad}
                  className="w-full rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-600 disabled:opacity-50 whitespace-nowrap"
                >
                  {dataLoadProgress?.active ? 'CARREGANDO DADOS...' : 'CARREGAR DADOS DA ÁREA'}
                </button>
                <span className="text-[10px] text-slate-500">
                  {studyAreaLayer
                    ? 'Escopo: consulta espacial e recorte geométrico exato pelo perímetro da Área de Estudo.'
                    : 'Escopo: área atualmente visível na tela (delimite uma Área de Estudo para recorte preciso).'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* ABA 3: GERENCIADOR DE FONTES DE DADOS & MAPAS BASE */}
        {activeTab === 'sources' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 pb-2 dark:border-slate-800">
              <div className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                FONTES DE DADOS
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Ative uma ou várias fontes simultaneamente para sobreposição e análise comparativa.
              </p>
            </div>

            {/* 1. Dados abertos de Vitória */}
            <section className="space-y-2.5 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={dataSources.vitoriaEnabled}
                    onChange={(e) => updateDataSources({vitoriaEnabled: e.target.checked})}
                    className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <Landmark className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                  <span>Dados abertos de Vitória</span>
                </label>

                <button
                  type="button"
                  onClick={onRefreshVitoriaServices}
                  title="Redescobrir metadados dos serviços oficiais de Vitória"
                  className="flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Atualizar</span>
                </button>
              </div>

              {/* Status dos serviços ArcGIS REST de Vitória */}
              <div className="space-y-1.5 text-[11px]">
                {(['DadosAbertos', 'HubGeoweb'] as const).map((svcKey) => {
                  const svc = discoveredServices[svcKey];
                  return (
                    <div
                      key={svcKey}
                      className="rounded border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-700 dark:bg-slate-800/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                          {svc.name}
                        </span>
                        <span
                          className={`shrink-0 font-mono-tabular text-[10px] ${
                            svc.status === 'ready'
                              ? 'text-teal-700 dark:text-teal-400'
                              : svc.status === 'error'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {svc.status === 'ready'
                            ? `${svc.layers.length} camadas`
                            : svc.status === 'loading'
                              ? 'Consultando...'
                              : svc.status === 'error'
                                ? 'Indisponível'
                                : 'Aguardando'}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[10px] text-slate-500 truncate">
                        SR: {svc.spatialReferenceWkid ? `EPSG:${svc.spatialReferenceWkid} → 4326` : '—'} ·
                        Limite/pág: {svc.maxRecordCount}
                        {svc.lastCheckedAt
                          ? ` · ${new Date(svc.lastCheckedAt).toLocaleTimeString('pt-BR')}`
                          : ''}
                      </div>
                      {svc.status === 'error' && svc.errorMessage && (
                        <div className="mt-1 text-[10px] text-red-700 dark:text-red-300 leading-snug">
                          {svc.errorMessage}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Catálogo inicial e explorador completo de camadas descobertas */}
              {dataSources.vitoriaEnabled && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={vitoriaFilter}
                    onChange={(e) => setVitoriaFilter(e.target.value)}
                    placeholder="Buscar camada PMV por nome ou ID..."
                    className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                  />

                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>
                      {showAllDiscovered || vitoriaFilter.trim()
                        ? `Exibindo camadas descobertas (${filteredDiscoveredVitoria.length})`
                        : `Catálogo inicial verificado (${filteredCatalogHighlights.length})`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllDiscovered((v) => !v)}
                      className="font-medium text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
                    >
                      {showAllDiscovered
                        ? 'Ver catálogo principal'
                        : `Ver todas (${allDiscoveredVitoriaLayers.length})`}
                    </button>
                  </div>

                  <div className="max-h-52 space-y-1 overflow-y-auto rounded border border-slate-200 p-1.5 gis-scroll dark:border-slate-700">
                    {showAllDiscovered || vitoriaFilter.trim() ? (
                      filteredDiscoveredVitoria.length === 0 ? (
                        <div className="p-2 text-[11px] text-slate-400">
                          Nenhuma camada encontrada para este filtro.
                        </div>
                      ) : (
                        filteredDiscoveredVitoria.map((l) => {
                          const key = catalogKey(l.serviceId, l.layerId);
                          const isBusy = loadingSingleKey === key;
                          const svcId =
                            l.serviceId === 'DadosAbertos' ? 'DadosAbertos' : 'HubGeoweb';
                          return (
                            <div
                              key={key}
                              className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800/60"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {l.name}
                                </div>
                                <div className="font-mono-tabular text-[10px] text-slate-500">
                                  {svcId} · ID {l.layerId}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleLoadSingleVitoria(svcId, l.layerId, `${l.name} (PMV)`)
                                }
                                className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-teal-400 whitespace-nowrap"
                              >
                                {isBusy ? '...' : 'Carregar'}
                              </button>
                            </div>
                          );
                        })
                      )
                    ) : (
                      filteredCatalogHighlights.map((item) => {
                        const key = catalogKey(item.serviceId, item.layerId);
                        const isBusy = loadingSingleKey === key;
                        return (
                          <div
                            key={key}
                            className="flex items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800/60"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="h-2 w-2 shrink-0 rounded-xs"
                                style={{backgroundColor: item.color}}
                              />
                              <div className="min-w-0">
                                <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                                  {item.label.replace(' (PMV)', '')}
                                </div>
                                <div className="font-mono-tabular text-[10px] text-slate-500">
                                  {item.serviceId} · ID {item.layerId}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleLoadSingleVitoria(item.serviceId, item.layerId, item.label)
                              }
                              className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-teal-400 whitespace-nowrap"
                            >
                              {isBusy ? '...' : 'Carregar'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {singleLayerMsg && (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {singleLayerMsg}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 2. OpenStreetMap */}
            <section className="space-y-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={dataSources.osmEnabled}
                  onChange={(e) => updateDataSources({osmEnabled: e.target.checked})}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <Globe className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                <span>OpenStreetMap (Overpass API)</span>
              </label>
              <p className="text-[11px] text-slate-500">
                Fonte colaborativa aberta (ODbL). Consulta vias, edificações, áreas verdes, hidrografia e equipamentos via{' '}
                <span className="font-mono-tabular text-[10px]">{settings.overpassEndpoint}</span>.
              </p>
            </section>

            {/* 3. Arquivos locais (separados de serviços externos) */}
            <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={dataSources.localEnabled}
                  onChange={(e) => updateDataSources({localEnabled: e.target.checked})}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <FileUp className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                <span>Arquivos locais</span>
              </label>
              <p className="text-[11px] text-slate-500">
                Importação direta de arquivos do computador (GeoJSON, KML, KMZ, GPX), preservando identificação de origem local.
              </p>
              <button
                type="button"
                disabled={!dataSources.localEnabled}
                onClick={onOpenImport}
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                Importar Arquivo do Computador
              </button>
            </section>

            {/* 4. Adicionar serviço externo */}
            <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={dataSources.externalEnabled}
                  onChange={(e) => updateDataSources({externalEnabled: e.target.checked})}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>Adicionar serviço externo</span>
              </label>
              <p className="text-[11px] text-slate-500">
                Conecte endpoints externos WMS, WFS (GeoJSON), OGC API ou ArcGIS REST FeatureServer/MapServer.
              </p>

              {dataSources.externalEnabled && (
                <form onSubmit={handleConnectService} className="space-y-2 text-xs">
                  <input
                    type="text"
                    value={svcName}
                    onChange={(e) => setSvcName(e.target.value)}
                    placeholder="Nome da camada externa..."
                    className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />

                  <select
                    value={svcType}
                    onChange={(e) =>
                      setSvcType(e.target.value as 'geojson' | 'wfs' | 'wms' | 'arcgis-rest')
                    }
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="geojson">URL GeoJSON / OGC API Features</option>
                    <option value="wfs">OGC WFS (saída GeoJSON)</option>
                    <option value="wms">OGC WMS (imagem raster)</option>
                    <option value="arcgis-rest">ArcGIS REST FeatureServer / Layer</option>
                  </select>

                  <input
                    type="url"
                    required
                    value={svcUrl}
                    onChange={(e) => setSvcUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
                  />

                  {svcType === 'wms' && (
                    <input
                      type="text"
                      required
                      value={svcWmsLayers}
                      onChange={(e) => setSvcWmsLayers(e.target.value)}
                      placeholder="Parâmetro LAYERS do WMS (ex: pmv:bairros)"
                      className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
                    />
                  )}

                  <button
                    type="submit"
                    disabled={svcBusy}
                    className="w-full rounded-md bg-slate-900 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-700 dark:hover:bg-teal-600"
                  >
                    {svcBusy ? 'Consultando serviço...' : 'Conectar Serviço Externo'}
                  </button>

                  {svcMsg && (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {svcMsg}
                    </div>
                  )}
                </form>
              )}
            </section>

            {/* 5. Mapa Base Aberto */}
            <section>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Globe className="h-3.5 w-3.5 text-teal-600" />
                Mapa Base Aberto
              </h3>
              <div className="mt-2 space-y-1.5">
                {OPEN_BASEMAPS.map((bm) => (
                  <label
                    key={bm.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 text-xs transition-colors ${
                      settings.basemapId === bm.id
                        ? 'border-teal-600 bg-teal-50/70 dark:border-teal-500 dark:bg-teal-950/30'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                    }`}
                  >
                    <input
                      type="radio"
                      name="basemap"
                      checked={settings.basemapId === bm.id}
                      onChange={() => onUpdateSettings({basemapId: bm.id})}
                      className="mt-0.5 text-teal-600 focus:ring-teal-500"
                    />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-100">{bm.name}</div>
                      <div className="text-[11px] text-slate-500">{bm.description}</div>
                    </div>
                  </label>
                ))}

                <label
                  className={`flex cursor-pointer flex-col gap-1.5 rounded-md border p-2 text-xs ${
                    settings.basemapId === 'custom'
                      ? 'border-teal-600 bg-teal-50/70 dark:border-teal-500 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="basemap"
                      checked={settings.basemapId === 'custom'}
                      onChange={() => onUpdateSettings({basemapId: 'custom'})}
                      className="text-teal-600 focus:ring-teal-500"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-100">
                      URL XYZ / Tile Personalizada
                    </span>
                  </div>
                  <input
                    type="text"
                    value={settings.customBasemapUrl}
                    onChange={(e) =>
                      onUpdateSettings({
                        basemapId: 'custom',
                        customBasemapUrl: e.target.value,
                      })
                    }
                    placeholder="https://servidor/{z}/{x}/{y}.png"
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>
              </div>
            </section>
          </div>
        )}

        {/* ABA 4: ISÓCRONAS DE CAMINHADA (VALHALLA HÍBRIDO) */}
        {activeTab === 'isochrones' && (
          <div className="space-y-3.5">
            <div className="border-b border-slate-200 pb-2 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                  ISÓCRONAS DE CAMINHADA
                </h3>
                <span className="font-mono-tabular text-[10px] text-slate-500">
                  5 · 10 · 15 min
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Alcance pedonal real sobre a rede viária via motor Valhalla (perfil pedestrian).
              </p>
            </div>

            {/* Motor & Ambiente Ativo */}
            <section className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/80 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {valhallaConfig.environment === 'production'
                    ? 'Ambiente 2 · Produção (PMV)'
                    : 'Ambiente 1 · Desenvolvimento (FOSSGIS)'}
                </span>
                <button
                  type="button"
                  disabled={valhallaCheckingStatus}
                  onClick={onCheckValhallaStatus}
                  className="shrink-0 rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-teal-400 whitespace-nowrap"
                >
                  {valhallaCheckingStatus ? 'Testando...' : 'Testar /status'}
                </button>
              </div>
              <div className="font-mono-tabular text-[10px] text-slate-500 break-all">
                {valhallaConfig.endpointUrl || 'URL institucional não configurada'}
              </div>
              {valhallaConfig.configError && (
                <div className="rounded border border-red-200 bg-red-50 p-1.5 text-[10px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                  {valhallaConfig.configError}
                </div>
              )}
              {valhallaAvailability && (
                <div
                  className={`rounded border px-2 py-1 text-[10px] ${
                    valhallaAvailability.ok
                      ? 'border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-200'
                      : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'
                  }`}
                >
                  {valhallaAvailability.message}
                </div>
              )}
            </section>

            {/* 1. Ponto de Origem */}
            <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  1. Ponto de Origem
                </span>
                {studyAreaMetrics?.centroid && (
                  <button
                    type="button"
                    onClick={() => {
                      if (studyAreaMetrics.centroid) {
                        setOriginInputError(null);
                        onSetIsochroneOrigin([
                          studyAreaMetrics.centroid[0],
                          studyAreaMetrics.centroid[1],
                        ]);
                      }
                    }}
                    className="text-[10px] font-medium text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
                  >
                    Centro da Área
                  </button>
                )}
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Informe as coordenadas ou selecione um ponto no mapa.
              </p>

              <div
                className={`rounded border px-2 py-1.5 text-[10px] ${
                  isochroneOrigin
                    ? 'border-teal-200 bg-teal-50/70 text-teal-900 dark:border-teal-900/50 dark:bg-teal-950/30 dark:text-teal-200'
                    : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300'
                }`}
              >
                {isochroneOrigin ? (
                  <div className="space-y-0.5">
                    <div className="font-semibold">
                      Origem confirmada no mapa:{' '}
                      <span className="font-mono-tabular">
                        {isochroneOrigin[1].toFixed(6)}, {isochroneOrigin[0].toFixed(6)}
                      </span>
                    </div>
                    {isOriginDraftEdited && (
                      <div className="text-[10px] text-amber-700 dark:text-amber-300">
                        Valores em edição — clique em &quot;Aplicar coordenadas informadas&quot; para confirmar no mapa.
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    Nenhuma origem confirmada no mapa.
                    {isOriginDraftEdited && (
                      <span className="ml-1 text-amber-700 dark:text-amber-300">
                        (Edição pendente — não confirmada)
                      </span>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() =>
                  onChangeToolMode(
                    toolMode === 'isochrone-origin' ? 'select' : 'isochrone-origin',
                  )
                }
                className={`flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  toolMode === 'isochrone-origin'
                    ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {toolMode === 'isochrone-origin'
                    ? 'Clique no mapa para marcar origem...'
                    : 'Selecionar Origem no Mapa'}
                </span>
              </button>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <label className="space-y-0.5">
                  <span className="text-slate-500">Latitude (WGS84)</span>
                  <input
                    type="text"
                    aria-label="Latitude da origem da isócrona"
                    placeholder="-20.315570"
                    value={isoLatInput}
                    onChange={(e) => {
                      setIsoLatInput(e.target.value);
                      if (originInputError) setOriginInputError(null);
                    }}
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:placeholder:text-slate-500"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-500">Longitude (WGS84)</span>
                  <input
                    type="text"
                    aria-label="Longitude da origem da isócrona"
                    placeholder="-40.312880"
                    value={isoLonInput}
                    onChange={(e) => {
                      setIsoLonInput(e.target.value);
                      if (originInputError) setOriginInputError(null);
                    }}
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:placeholder:text-slate-500"
                  />
                </label>
              </div>

              {originInputError && (
                <div
                  role="alert"
                  className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-[10px] text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
                >
                  {originInputError}
                </div>
              )}

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const validation = parseAndValidateWgs84Origin(isoLatInput, isoLonInput);
                    if (!validation.ok) {
                      setOriginInputError(validation.error);
                      return;
                    }
                    setOriginInputError(null);
                    onSetIsochroneOrigin(validation.origin);
                  }}
                  className="flex-1 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Aplicar coordenadas informadas
                </button>
                <button
                  type="button"
                  disabled={
                    !isochroneOrigin &&
                    !isoLatInput.trim() &&
                    !isoLonInput.trim() &&
                    !isochroneResult &&
                    !isochroneComparison &&
                    !accessibilityAnalysis
                  }
                  onClick={() => {
                    setIsoLatInput('');
                    setIsoLonInput('');
                    setOriginInputError(null);
                    onClearIsochroneOrigin();
                  }}
                  className="rounded border border-red-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-45 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
                >
                  LIMPAR ORIGEM
                </button>
              </div>
            </section>

            {/* 2. Velocidade de Caminhada */}
            <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                2. Velocidade de Caminhada
              </div>
              <div className="space-y-1.5 text-[11px]">
                {WALKING_SPEED_OPTIONS.map((opt) => (
                  <label
                    key={opt.speedKmh}
                    className={`flex items-start gap-2 rounded border px-2.5 py-2 cursor-pointer transition-colors ${
                      walkingSpeedKmh === opt.speedKmh
                        ? 'border-teal-600 bg-teal-50/70 text-teal-900 dark:border-teal-500 dark:bg-teal-950/30 dark:text-teal-200'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="walking-speed"
                      checked={walkingSpeedKmh === opt.speedKmh}
                      onChange={() => onChangeWalkingSpeed(opt.speedKmh)}
                      className="mt-0.5 text-teal-600 focus:ring-teal-500"
                    />
                    <div className="min-w-0">
                      <div className="font-medium">{opt.label}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {opt.description}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </section>

            {/* 3. Ações de Cálculo */}
            <section className="space-y-2">
              <div className="flex flex-col gap-1.5">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={
                      isochroneLoading ||
                      isochroneComparisonLoading ||
                      !valhallaConfig.configValid ||
                      !isochroneOrigin
                    }
                    onClick={onCalculateIsochrones}
                    className="flex-1 rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-600 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isochroneLoading ? 'Calculando...' : 'Calcular Isócronas'}
                  </button>
                  {(isochroneLoading || isochroneComparisonLoading) && (
                    <button
                      type="button"
                      onClick={onCancelIsochrones}
                      className="rounded-md border border-red-200 bg-white px-2.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 whitespace-nowrap"
                    >
                      Cancelar
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={
                    isochroneLoading ||
                    isochroneComparisonLoading ||
                    !valhallaConfig.configValid ||
                    !isochroneOrigin
                  }
                  onClick={onCompareSpeeds}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-teal-700 bg-white px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50 dark:border-teal-500 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-950/30 whitespace-nowrap"
                >
                  <GitCompare className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isochroneComparisonLoading
                      ? 'Comparando 4,8 vs 3,0 km/h...'
                      : 'COMPARAR VELOCIDADES'}
                  </span>
                </button>
              </div>

              {!isochroneOrigin && (
                <div className="rounded border border-amber-200 bg-amber-50/80 p-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  Defina um ponto de origem no mapa ou informe as coordenadas para calcular as isócronas.
                </div>
              )}

              {isochroneError && (
                <div className="rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                  {isochroneError}
                </div>
              )}

              {/* Fase 4.2: Indicadores de Acessibilidade Territorial */}
              <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-700 dark:bg-slate-800/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                    <Compass className="h-3.5 w-3.5 text-teal-600" />
                    <span>Acessibilidade Territorial</span>
                  </span>
                  <button
                    type="button"
                    onClick={onOpenAccessibilityPanel}
                    className="text-[10px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                  >
                    Abrir painel
                  </button>
                </div>
                <p className="text-[10px] text-slate-500">
                  Consulta automática PMV + OSM sobre as isócronas até 15 min, sem exigir Área de Estudo.
                </p>

                {accessibilityLoading && accessibilityProgress && (
                  <div className="space-y-1 rounded border border-teal-200 bg-teal-50/70 p-1.5 text-[10px] dark:border-teal-900/50 dark:bg-teal-950/30">
                    <div className="flex items-center justify-between gap-2 font-medium text-teal-900 dark:text-teal-200">
                      <span className="truncate">{accessibilityProgress.currentStepLabel}</span>
                      <span className="font-mono-tabular shrink-0">
                        {accessibilityProgress.completedSteps}/{accessibilityProgress.totalSteps}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onCancelAccessibilityAnalysis}
                      className="text-[10px] font-semibold text-red-700 hover:underline dark:text-red-400"
                    >
                      Cancelar análise
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={!isochroneResult || accessibilityLoading}
                  onClick={onRunAccessibilityAnalysis}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-teal-800 dark:hover:bg-teal-700 whitespace-nowrap"
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {accessibilityLoading ? 'Analisando acessibilidade...' : 'ANALISAR ACESSIBILIDADE'}
                  </span>
                </button>

                {accessibilityAnalysis && (
                  <button
                    type="button"
                    onClick={onRemoveAccessibilityAnalysis}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 whitespace-nowrap"
                  >
                    <Trash2 className="h-3 w-3 shrink-0" />
                    <span>REMOVER ANÁLISE DE ACESSIBILIDADE</span>
                  </button>
                )}
              </div>
            </section>

            {/* 4. Resultados Individuais, Áreas de Alcance e Cruzamento com Camadas */}
            {isochroneResult && (
              <section className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    Resultado · Rede Pedonal Real
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={onExportIsochronesGeoJson}
                      title="Exportar isócronas em GeoJSON"
                      className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
                    >
                      <Download className="h-3 w-3 shrink-0" />
                      <span>GeoJSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearIsochrones}
                      title="Limpar isócronas"
                      className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Origem do Cálculo / Rastreabilidade */}
                <div className="rounded border border-slate-200 bg-slate-50 p-2 space-y-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
                  <div className="font-medium text-slate-800 dark:text-slate-100">
                    Motor: {isochroneResult.sourceEngine}
                  </div>
                  <div className="font-mono-tabular">
                    Velocidade: {isochroneResult.walkingSpeedKmh.toFixed(1).replace('.', ',')} km/h · Perfil:{' '}
                    {isochroneResult.costing}
                  </div>
                  <div className="font-mono-tabular">
                    Origem: {isochroneResult.origin[1].toFixed(5)}, {isochroneResult.origin[0].toFixed(5)}
                  </div>
                  <div className="font-mono-tabular">
                    Data: {new Date(isochroneResult.computedAt).toLocaleString('pt-BR')} · Cache:{' '}
                    {isochroneResult.cached ? 'Sim' : `Não (${isochroneResult.requestDurationMs} ms)`}
                    {isochroneResult.fallbackUsed ? ' · Fallback explícito' : ''}
                  </div>
                </div>

                {/* ÁREAS DE ALCANCE (Cumulativas vs Faixas Exclusivas sem dupla contagem) */}
                <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                      ÁREAS DE ALCANCE
                    </span>
                    <span className="text-[10px] font-mono-tabular text-teal-700 dark:text-teal-400">
                      {isochroneResult.walkingSpeedKmh.toFixed(1).replace('.', ',')} km/h
                    </span>
                  </div>

                  {!isochroneResult.reachAnalysis.geometryValid ? (
                    <div className="rounded border border-red-200 bg-red-50 p-2 text-[10px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                      Geometria inválida detectada — estatísticas de área omitidas para evitar valores imprecisos.
                      {isochroneResult.reachAnalysis.validation.warnings.length > 0 && (
                        <div className="mt-1">
                          {isochroneResult.reachAnalysis.validation.warnings[0]}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <p className="text-[10px] leading-relaxed text-slate-500">
                        Área acumulada considera todo o polígono até o tempo limite (sem somar 5+10+15 min); faixa exclusiva isola somente a expansão de cada intervalo.
                      </p>

                      <div className="rounded border border-teal-200 bg-teal-50/70 p-2 text-[10px] dark:border-teal-900/50 dark:bg-teal-950/30">
                        <div className="font-semibold text-teal-900 dark:text-teal-200">
                          Área total alcançável (união geométrica até 15 min)
                        </div>
                        <div className="mt-0.5 font-mono-tabular font-semibold text-teal-950 dark:text-teal-100">
                          {Math.round(isochroneResult.reachAnalysis.totalReachableAreaM2).toLocaleString('pt-BR')} m² ·{' '}
                          {isochroneResult.reachAnalysis.totalReachableAreaHa.toFixed(2)} ha ·{' '}
                          {isochroneResult.reachAnalysis.totalReachableAreaKm2.toFixed(4)} km²
                        </div>
                      </div>

                      {/* A) Áreas cumulativas */}
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                          A) Áreas cumulativas
                        </div>
                        {isochroneResult.reachAnalysis.bands.map((b) => (
                          <div
                            key={`reach-cum-${b.contourMinutes}`}
                            className="flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-slate-700 dark:text-slate-200"
                          >
                            <span className="shrink-0">Até {b.contourMinutes} minutos</span>
                            <span className="text-right">
                              {Math.round(b.cumulativeAreaM2).toLocaleString('pt-BR')} m² ·{' '}
                              {b.cumulativeAreaHa.toFixed(2)} ha · {b.cumulativeAreaKm2.toFixed(4)} km²
                            </span>
                          </div>
                        ))}
                      </div>

                      {/* B) Faixas exclusivas */}
                      <div className="space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
                        <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                          B) Faixas exclusivas
                        </div>
                        {isochroneResult.reachAnalysis.bands.map((b) => (
                          <div
                            key={`reach-exc-${b.contourMinutes}`}
                            className="flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-slate-700 dark:text-slate-200"
                          >
                            <span className="shrink-0">{b.rangeLabel}</span>
                            <span className="text-right">
                              {Math.round(b.exclusiveAreaM2).toLocaleString('pt-BR')} m² ·{' '}
                              {b.exclusiveAreaHa.toFixed(2)} ha · {b.exclusiveAreaKm2.toFixed(4)} km²
                            </span>
                          </div>
                        ))}
                      </div>

                      {isochroneResult.reachAnalysis.validation.warnings.length > 0 && (
                        <div className="rounded border border-amber-200 bg-amber-50 p-1.5 text-[10px] text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300">
                          {isochroneResult.reachAnalysis.validation.warnings[0]}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Cruzamento por banda com camadas PMV/OSM */}
                <div className="space-y-2">
                  {isochroneResult.bands.map((band) => (
                    <div
                      key={band.contourMinutes}
                      className="rounded-md border border-slate-200 bg-white p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-xs"
                            style={{backgroundColor: band.color}}
                          />
                          <span>Até {band.contourMinutes} min</span>
                        </div>
                        <span className="font-mono-tabular text-[10px] font-medium text-slate-700 dark:text-slate-200">
                          {band.areaHa.toFixed(2)} ha (faixa +{band.exclusiveAreaHa.toFixed(2)} ha)
                        </span>
                      </div>

                      {band.layerHits.length > 0 ? (
                        <div className="mt-1.5 space-y-1 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                          {band.layerHits.map((hit) => (
                            <div
                              key={hit.layerId}
                              className="flex items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-300"
                            >
                              <span className="truncate">
                                {hit.layerName}{' '}
                                <span className="text-slate-400">· {hit.sourceLabel}</span>
                              </span>
                              <span className="shrink-0 font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                                {hit.featureCount}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-1 text-[10px] text-slate-400">
                          Nenhuma camada oficial/OSM carregada intersecta esta banda ainda.
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => onUseIsochroneBandAsStudyArea(15)}
                  className="w-full rounded border border-teal-600/50 bg-teal-50/70 py-1.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100 dark:border-teal-500/40 dark:bg-teal-950/30 dark:text-teal-300 dark:hover:bg-teal-950/50 whitespace-nowrap"
                >
                  Definir banda de 15 min como Área de Estudo
                </button>
              </section>
            )}

            {/* 5. Comparação entre Velocidades (4,8 vs 3,0 km/h) */}
            {isochroneComparison && (
              <section className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                    PAINEL COMPARATIVO (4,8 vs 3,0 km/h)
                  </span>
                  <button
                    type="button"
                    onClick={onClearComparison}
                    className="rounded border border-red-200 bg-white px-2 py-0.5 text-[10px] font-medium text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 whitespace-nowrap"
                  >
                    Remover comparação
                  </button>
                </div>

                {/* Modos de Visualização (MODO A / MODO B / MODO C) */}
                <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/80 p-2 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                    Modos de Visualização no Mapa
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => onChangeIsochroneVizMode('single')}
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        isochroneVizMode === 'single'
                          ? 'border-teal-600 bg-teal-700 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      MODO A · Individual
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeIsochroneVizMode('overlay')}
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        isochroneVizMode === 'overlay'
                          ? 'border-teal-600 bg-teal-700 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      MODO B · Sobreposta
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeIsochroneVizMode('difference')}
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        isochroneVizMode === 'difference'
                          ? 'border-teal-600 bg-teal-700 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      MODO C · Diferença
                    </button>
                  </div>

                  {isochroneVizMode === 'overlay' && (
                    <div className="text-[10px] text-slate-600 dark:text-slate-300">
                      Azul/Verde-água: 4,8 km/h · Laranja/Âmbar: 3,0 km/h (exibição simultânea).
                    </div>
                  )}

                  {isochroneVizMode === 'difference' && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="text-slate-600 dark:text-slate-300">Intervalo da diferença:</span>
                        <div className="flex gap-1">
                          {([5, 10, 15] as const).map((min) => (
                            <button
                              key={`diff-min-${min}`}
                              type="button"
                              onClick={() => onChangeIsochroneDiffContour(min)}
                              className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                                isochroneDiffContour === min
                                  ? 'border-teal-600 bg-teal-600 text-white'
                                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {min} min
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-600 dark:text-slate-300">
                        <span>■ Azul: Área comum</span>
                        <span>■ Verde: Somente 4,8 km/h</span>
                        <span>■ Âmbar: Somente 3,0 km/h</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Exportações da Comparação */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onExportComparisonCsv}
                    className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                    <span>Exportar CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportComparisonGeoJson}
                    className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Exportar GeoJSON</span>
                  </button>
                </div>

                {/* Rastreabilidade da comparação */}
                <div className="rounded border border-slate-200 bg-slate-50 p-2 space-y-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
                  <div>
                    Origem única: {isochroneComparison.origin[1].toFixed(5)},{' '}
                    {isochroneComparison.origin[0].toFixed(5)} · Intervalos: 5, 10, 15 min
                  </div>
                  <div>
                    Motor: {isochroneComparison.fastResult.sourceEngine} ·{' '}
                    {new Date(isochroneComparison.computedAt).toLocaleString('pt-BR')}
                  </div>
                </div>

                {!isochroneComparison.geometryValid ? (
                  <div className="rounded border border-red-200 bg-red-50 p-2 text-[10px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                    Geometria inválida detectada na comparação — indicadores comparativos omitidos para evitar distorção.
                  </div>
                ) : (
                  <>
                    {/* Tabela comparativa detalhada */}
                    <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-700 gis-scroll">
                      <table className="w-full border-collapse text-[10px] font-mono-tabular">
                        <thead className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          <tr>
                            <th className="px-1.5 py-1 text-left">Tempo</th>
                            <th className="px-1.5 py-1 text-right">4,8 km/h</th>
                            <th className="px-1.5 py-1 text-right">3,0 km/h</th>
                            <th className="px-1.5 py-1 text-right">Dif. (ha)</th>
                            <th className="px-1.5 py-1 text-right">Dif. %*</th>
                            <th className="px-1.5 py-1 text-right">Comum</th>
                            <th className="px-1.5 py-1 text-right">Só 4,8</th>
                            <th className="px-1.5 py-1 text-right">Só 3,0</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {isochroneComparison.bandComparisons.map((row) => (
                            <tr
                              key={`cmp-row-${row.contourMinutes}`}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                            >
                              <td className="px-1.5 py-1.5 font-semibold whitespace-nowrap">
                                {row.contourMinutes} min
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                                {row.areaFastHa.toFixed(2)} ha
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                                {row.areaSlowHa.toFixed(2)} ha
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap font-semibold text-teal-700 dark:text-teal-300">
                                {row.diffAbsoluteHa >= 0 ? '+' : ''}
                                {row.diffAbsoluteHa.toFixed(2)}
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                                {row.diffPercentRefSlow !== null
                                  ? `${row.diffPercentRefSlow >= 0 ? '+' : ''}${row.diffPercentRefSlow.toFixed(1)}%`
                                  : 'N/A'}
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                                {row.commonAreaHa.toFixed(2)}
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                                {row.onlyFastAreaHa.toFixed(2)}
                              </td>
                              <td className="px-1.5 py-1.5 text-right whitespace-nowrap text-amber-700 dark:text-amber-400">
                                {row.onlySlowAreaHa.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="text-[10px] text-slate-500 leading-relaxed">
                      *Diferença percentual calculada usando <strong>3,0 km/h</strong> como referência (denominador): ((Área 4,8 − Área 3,0) / Área 3,0) × 100.
                    </div>

                    {/* Gráfico 1: Alcance Comparativo (ha) */}
                    <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                      <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                        Gráfico Comparativo de Alcance (ha) · 4,8 vs 3,0 km/h
                      </div>
                      {(() => {
                        const maxAreaHa = Math.max(
                          ...isochroneComparison.bandComparisons.map((b) =>
                            Math.max(b.areaFastHa, b.areaSlowHa),
                          ),
                          0.01,
                        );
                        return isochroneComparison.bandComparisons.map((b) => {
                          const wFast = Math.max(2, Math.round((b.areaFastHa / maxAreaHa) * 100));
                          const wSlow = Math.max(2, Math.round((b.areaSlowHa / maxAreaHa) * 100));
                          return (
                            <div key={`bar-${b.contourMinutes}`} className="space-y-1 text-[10px]">
                              <div className="flex justify-between font-mono-tabular text-slate-600 dark:text-slate-300">
                                <span>{b.contourMinutes} min</span>
                                <span>
                                  {b.areaFastHa.toFixed(2)} ha vs {b.areaSlowHa.toFixed(2)} ha
                                </span>
                              </div>
                              <div className="space-y-0.5">
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-teal-600"
                                    style={{width: `${wFast}%`}}
                                  />
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-amber-500"
                                    style={{width: `${wSlow}%`}}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>

                    {/* Gráfico 2: Composição da Diferença Espacial (Comum vs Exclusivas) */}
                    <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          Composição Espacial por Banda (ha)
                        </span>
                        <span className="text-[9px] text-slate-500">
                          Comum · Só 4,8 · Só 3,0
                        </span>
                      </div>
                      {isochroneComparison.bandComparisons.map((b) => {
                        const unionTotalHa = Math.max(
                          b.commonAreaHa + b.onlyFastAreaHa + b.onlySlowAreaHa,
                          0.0001,
                        );
                        const pctCommon = (b.commonAreaHa / unionTotalHa) * 100;
                        const pctOnlyFast = (b.onlyFastAreaHa / unionTotalHa) * 100;
                        const pctOnlySlow = (b.onlySlowAreaHa / unionTotalHa) * 100;
                        return (
                          <div key={`comp-bar-${b.contourMinutes}`} className="space-y-1 text-[10px]">
                            <div className="flex justify-between font-mono-tabular text-slate-600 dark:text-slate-300">
                              <span>{b.contourMinutes} min</span>
                              <span>
                                {b.commonAreaHa.toFixed(2)} + {b.onlyFastAreaHa.toFixed(2)} +{' '}
                                {b.onlySlowAreaHa.toFixed(2)} ha
                              </span>
                            </div>
                            <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              {pctCommon > 0 && (
                                <div
                                  className="h-full bg-sky-600"
                                  style={{width: `${pctCommon}%`}}
                                  title={`Comum: ${b.commonAreaHa.toFixed(2)} ha`}
                                />
                              )}
                              {pctOnlyFast > 0 && (
                                <div
                                  className="h-full bg-emerald-600"
                                  style={{width: `${pctOnlyFast}%`}}
                                  title={`Somente 4,8 km/h: ${b.onlyFastAreaHa.toFixed(2)} ha`}
                                />
                              )}
                              {pctOnlySlow > 0 && (
                                <div
                                  className="h-full bg-amber-500"
                                  style={{width: `${pctOnlySlow}%`}}
                                  title={`Somente 3,0 km/h: ${b.onlySlowAreaHa.toFixed(2)} ha`}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] text-slate-500">
                        <span className="flex items-center gap-1">
                          <span className="inline-block h-2 w-2 rounded-sm bg-sky-600" />
                          Comum
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="inline-block h-2 w-2 rounded-sm bg-emerald-600" />
                          Somente 4,8 km/h
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="inline-block h-2 w-2 rounded-sm bg-amber-500" />
                          Somente 3,0 km/h
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
