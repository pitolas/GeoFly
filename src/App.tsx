import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type * as maplibregl from 'maplibre-gl';
import type {Feature, Geometry} from 'geojson';
import {BottomBar} from './components/BottomBar';
import {LeftPanel, type AreaLoadSourceMode, type DataLoadProgressState} from './components/LeftPanel';
import {MapViewport} from './components/MapViewport';
import {
  ExportModal,
  HelpModal,
  ImportModal,
  MunicipalConnectModal,
  OpenProjectModal,
  SettingsModal,
} from './components/Modals';
import {Diagnostics3DPanel} from './components/Diagnostics3DPanel';
import {RealBuildingsPanel} from './components/RealBuildingsPanel';
import {CotaMdsVolumetrySection} from './components/CotaMdsVolumetrySection';
import {RightPanel, type RightTab} from './components/RightPanel';
import {SlopeAndSectionsSection} from './components/SlopeAndSectionsSection';
import {
  DEFAULT_BDGIS_FUTURE_CONFIG,
  DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
  DEFAULT_REAL_BUILDING_FIELD_MAPPING,
  buildRealBuildingsDataset,
  clearRealBuildingsCache,
  exportRealBuildingsCsv,
  exportRealBuildingsGeoJson,
  fetchPmvBuildingsArcGis,
  importLocalRealBuildingsFile,
  suggestRealBuildingFieldMapping,
} from './utils/realBuildingsEngine';
import {
  DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
  computeCotaMdsVolumetryBatch,
  exportCotaMdsCsv,
  exportCotaMdsGeoJson,
  exportCotaMdsGlb,
  exportCotaMdsJsonPayload,
} from './utils/cotaMdsVolumetry';
import {TopBar} from './components/TopBar';
import {Exploded3DViewport} from './components/exploded/Exploded3DViewport';
import {
  createDefaultProject,
  createInitialLayers,
  DEFAULT_DATA_SOURCES,
  DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG,
  DEFAULT_LAYER_STYLE,
  DEFAULT_SOLAR_SETTINGS,
  DEFAULT_SOURCE_PRIORITIES,
  DEFAULT_TERRAIN_SETTINGS,
  DEFAULT_VISIBILITY_SETTINGS,
  FONTE_GRANDE_CAMERA,
  OPEN_BASEMAPS,
  VITORIA_INITIAL_CAMERA,
  VITORIA_OFFICIAL_SERVICES,
} from './constants/basemaps';
import {
  createInitialNormativeParameterTable,
  createInitialSimulationParameterTable,
  DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG,
} from './constants/urbanParameters';
import {
  buildPublicPmvBuildingSourceInfo,
  evaluateBuildingSourceInfo,
  fetchPmvUrbanCapacityScopeBundle,
  importInstitutionalBuildingsFile,
  importUrbanParametersFile,
  mergeWithPendingVitoriaZones,
  validateEnterpriseConnectionConfig,
  type UrbanScopeBundle,
} from './services/urbanCapacityLoader';
import {
  BdgisInstitutionalError,
  buildBdgisSqlBuildingSourceInfo,
  createBdgisInstitutionalClient,
  createInitialBdgisConnectorState,
} from './services/bdgisInstitutionalClient';
import {
  buildLotZonePortionsGeoJson,
  buildUrbanCapacityThematicGeoJson,
  classifyUrbanCapacity,
  computeStudyAreaCapacity,
  computeUrbanCapacityAnalysisAsync,
  extractParcelRecords,
  getUrbanMetricUnitLabel,
} from './utils/urbanCapacityAnalysis';
import {
  PHASE_923_ANEXO15_ASSET_URL,
  PHASE_923_ANEXO9_ASSET_URL,
  PHASE_923_PDF_PENDING_DIVERGENCES,
  PHASE_924_ANEXO9_TABELA01_ASSET_URL,
  PHASE_924_ANEXO9_TABELA02_ASSET_URL,
  createInitialAnnex15SetbackTable,
  createInitialNormativeRulesMatrix,
} from './constants/normativeBase';
import {
  auditAnnex15SetbackTable,
  compareAnnex15Tables,
  importAnnex15File,
  parseAnnex15JsonText,
} from './utils/annex15SetbackEngine';
import {
  consolidateAnnex9IndicesWithMatrix,
  parseAnnex9Table01JsonText,
  parseAnnex9Table02JsonText,
} from './utils/annex9IndicesEngine';
import {
  buildEnvelopeCsvExportText,
  buildEnvelopeJsonExportPayload,
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
  createEnvelopeScenario,
  exportEnvelopeGlb,
} from './utils/buildableEnvelope3D';
import {
  buildSetbackAuditCsvText,
  buildSetbackAuditGeoJson,
  buildSetbackAuditJsonPayload,
  computeSetbackAudit,
} from './utils/setbackAudit';
import {
  buildPlatformComparisonProfileCsv,
  buildPlatformComparisonProfileGeoJson,
  buildPlatformCutFillCsvText,
  buildPlatformCutFillGeoJson,
  buildPlatformCutFillGrid,
  buildPlatformCutFillJsonPayload,
  clearPlatformCutFillCache,
  computePlatformComparisonProfile,
  DEFAULT_PLATFORM_GEOTECH_PARAMS,
  DEFAULT_PLATFORM_LAYER_VISIBILITY,
  evaluatePlatformCutFill,
  exportPlatformCutFillGlb,
  resolvePlatformDomainFeature,
} from './utils/platformCutFill';
import {
  DEFAULT_SLOPE_LAYER_VISIBILITY,
  DEFAULT_SLOPE_MODEL_PARAMS,
  buildSlopeCsvText,
  buildSlopeGeoJson,
  buildSlopeJsonPayload,
  buildTechnicalSectionCsv,
  buildTechnicalSectionGeoJson,
  buildTechnicalSectionSvg,
  clearSlopeModelingCache,
  computeSlopeModel,
  computeSlopeTechnicalSection,
  createSlopeScenarioSnapshot,
  exportSlopeGlb,
} from './utils/slopeModeling';
import {buildDiagnostic3DSnapshot} from './utils/render3dAudit';
import {buildIntegratedConsistencyReport} from './utils/integratedValidation';
import {
  computeLotMdtTerrainStats,
  importGeoTiffMdtFile,
  reattachLocalMdtNativeFile,
} from './utils/localMdtRaster';
import {
  buildLotMajorAxisTransect,
  buildNativeTransectCsv,
  buildNativeTransectGeoJson,
  clearNativeZonalWindowCache,
  computeNativeLotZonalStats,
  computeNativeMdtTransectProfile,
} from './utils/nativeMdtZonalAnalysis';
import {
  queryCentralElevationPoint,
  setActiveLocalMdtId,
} from './services/elevationManager';
import {
  buildDemSourceConfigForLocalMdt,
  ensureLocalMdtProtocolsRegistered,
  getLocalMdtDataset,
  registerLocalMdtDataset,
  unregisterLocalMdtDataset,
} from './utils/localMdtProtocol';
import {
  deleteLocalMdtFromIdb,
  loadAllLocalMdtsFromIdb,
  saveLocalMdtToIdb,
  updateLocalMdtConfigInIdb,
} from './utils/localMdtStorage';
import {
  beginPerfTask,
  recordCancelledPerfTask,
  recordMeshGenDurationMs,
} from './utils/perfCacheManager';
import {
  auditTranscriptionToMatrixLinks,
  buildCalculationParameterCoverageReport,
  prepareLotPreliminarySimulation,
} from './utils/normativeLotPreparation';
import {
  auditNormativeRulesMatrix,
  compareNormativeMatrices,
  importNormativeMatrixFile,
  parseNormativeMatrixJsonText,
} from './utils/normativeRuleEngine';
import {
  exportAccessibilityCsv,
  exportAccessibilityGeoJson,
  exportAccessibilitySvg,
  exportAnalysisCsv,
  exportAnalysisSvg,
  exportAnnex15AuditJson,
  exportAnnex15CsvTemplate,
  exportAnnex15TableCsv,
  exportAnnex15TableJson,
  exportAnnex9ConsolidationJson,
  exportClippedGeoJson,
  exportDemographyAuditCsv,
  exportDemographyAuditJson,
  exportDemographyCsv,
  exportDemographyJson,
  exportNormativeAuditJson,
  exportNormativeCsvTemplate,
  exportNormativeMatrixJson,
  exportUrbanAuditJson,
  exportUrbanBlocksCsv,
  exportUrbanLotsCsv,
  exportUrbanLotsGeoJson,
  exportUrbanLotZoneCsv,
  exportUrbanNeighborhoodsCsv,
  exportUrbanParamsJson,
  exportIsochroneComparisonCsv,
  exportIsochroneComparisonGeoJson,
  exportIsochroneGeoJson,
  exportLayerCsv,
  exportLayerGeoJson,
  exportLosProfileSvg,
  exportMapCanvasToPng,
  exportProjectJson,
  exportSolarPositionsCsv,
  exportSolarScenePng,
  exportSolarTrajectorySvg,
  exportTopographicProfileCsv,
  exportTopographicProfileGeoJson,
  exportTopographicProfilePng,
  exportTopographicProfileReport,
  exportTopographicProfileSvg,
  exportVisibilityCsv,
  exportVisibilityGeoJson,
  exportVisibilityPng,
  prepareGdalViewshedGeoTiffSpec,
} from './services/exporters';
import {
  applyTabularJoinToCensusTracts,
  buildCensusTractsFromGeoJson,
  extractNeighborhoodsFromLayer,
  fetchCensusTractsFromUrl,
  fetchIbgeMunicipalBenchmark2022,
  fetchOfficialVitoriaCensusTracts2022,
  fetchOfficialVitoriaNeighborhoods,
  importCensusTractsGeometryFile,
  importIbgeTabularFile,
  VITORIA_IBGE_MUNICIPALITY_CODE,
  type ParsedIbgeCsvResult,
} from './services/ibgeCenso2022';
import {
  DEFAULT_ACCESSIBILITY_CATEGORIES,
  loadAccessibilitySourceData,
} from './services/accessibilityLoader';
import {
  resolveActiveDemSource,
} from './services/elevationDem';
import {importProjectFile, importVectorFile} from './services/importers';
import {
  buildWmsTileUrlTemplate,
  fetchExternalGeoJson,
  fetchOsmCategoryInBbox,
  type OsmCategory,
} from './services/openData';
import {
  analyzeLayersInsideIsochrones,
  buildIsochroneComparisonGeoLayer,
  buildIsochroneGeoLayer,
  checkValhallaAvailability,
  compareWalkingSpeeds,
  fetchWalkingIsochrones,
  resolveValhallaConfig,
  ValhallaServiceError,
} from './services/valhalla';
import {
  classifyArcGisError,
  discoverArcGisService,
  isAbortError,
  queryArcGisLayerWithPagination,
  runWithConcurrency,
  VITORIA_INITIAL_CATALOG,
  type ArcGisQueryProgress,
} from './services/vitoriaArcgis';
import {
  deleteProjectFromDb,
  getLastProjectId,
  listProjectsFromDb,
  listStylePresetsFromDb,
  loadProjectFromDb,
  saveProjectToDb,
  saveStylePresetToDb,
} from './services/storage';
import type {
  AccessibilityAnalysisCategory,
  AccessibilityAnalysisResult,
  AccessibilityEquipmentItem,
  AccessibilityLoadProgress,
  AnalysisSourcePriorities,
  AppSettings,
  AttributeFilter,
  CameraState,
  CensusTractFeature,
  DataStatus,
  DemographyAuditFilterMode,
  DemographyAuditSummary,
  DemographyLoadProgress,
  DemographyPanelMode,
  DemographyThematicConfig,
  DiscoveredArcGisService,
  ElevationSample,
  GeoArchProject,
  GeoLayer,
  IbgeMunicipalBenchmark,
  IbgeTractDatasetMetadata,
  IdentifiedFeature3D,
  IntervisibilityPoint,
  IntervisibilityResult,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  IsochroneComparisonVisualizationMode,
  LayerStyle,
  LineOfSightResult,
  LineOfSightSample,
  MeasurementResult,
  NeighborhoodFeature,
  PolygonCountCriterion,
  SavedStylePreset,
  SelectedFeatureInfo,
  SolarAnalysisSettings,
  SolarExplodedMode,
  SolarShadowDiagnostics,
  Terrain3DSettings,
  TerrainDiagnosticsState,
  TerrainMeshGridData,
  ToolMode,
  TopographicProfileResult,
  TopographicProfileSample,
  TractNeighborhoodCorrespondence,
  BdgisConnectorState,
  BuildingEnterpriseConnectionConfig,
  BuildingFieldMapping,
  BuildingSourceDatasetInfo,
  BuildingSourceType,
  UrbanCapacityAnalysisResult,
  UrbanCapacityLoadProgress,
  UrbanCapacityPanelSubTab,
  UrbanCapacityScenario,
  BuildableEnvelopeParams,
  BuildableEnvelopeScenario,
  LocalMdtImportProgress,
  LocalMdtLayerConfig,
  LotMdtTerrainStats,
  NativeTransectProfile,
  NativeZonalStats,
  PlatformComparisonProfile,
  PlatformCutFillGrid,
  PlatformDomainKind,
  PlatformElevationMode,
  PlatformGeotechParams,
  BdgisInstitutionalFutureConfig,
  CotaMdsVolumetryParams,
  CotaMdsVolumetryResult,
  RealBuildingDisplaySettings,
  RealBuildingFieldMapping,
  RealBuildingSourceKind,
  RealBuildingSourceMetadata,
  PlatformIntegrationMethod,
  PlatformLayerVisibility,
  SetbackAuditLabelMode,
  SlopeLayerVisibility,
  SlopeModelParams,
  SlopeModelResult,
  SlopeScenarioRecord,
  TechnicalSectionKind,
  TechnicalSectionResult,
  UrbanCapacityThematicConfig,
  UrbanParameterMode,
  UrbanParameterTable,
  UrbanZoneParameter,
  ValhallaAvailabilityStatus,
  ViewMode,
  ViewshedResult,
  VisibilitySettings,
  WalkingSpeedKmh,
} from './types/geoarch';
import {
  buildAccessibilityHighlightLayer,
  computeTerritorialAccessibilityAnalysis,
} from './utils/accessibilityAnalysis';
import {
  isCotaMdsCandidateLayer,
  resolveLayerBuildingVolumetry,
} from './utils/buildingVolumetry';
import {computeMapScaleRatio, formatCoordinates} from './utils/crs';
import {
  analyzeDemographyInIsochrones,
  analyzeDemographyInStudyArea,
  buildDemographyAuditMapFeatureCollection,
  buildDemographyThematicFeatureCollection,
  buildNeighborhoodComparison,
  buildNeighborhoodIndicators,
  classifyDemographyIndicator,
  computeTractNeighborhoodCorrespondencesAsync,
  extractNeighborhoodMetricValue,
  extractTractMetricValue,
} from './utils/demographyAnalysis';
import {createLocalMetricFrame} from './utils/explodedCoordinates';
import {
  buildCategorizedRulesFromArcGis,
  computeBbox,
  createBufferFeature,
} from './utils/geoprocessing';
import {sanitizeSavedIsochroneOrigin} from './utils/isochroneOrigin';
import {
  buildSolarPreparedMetrics,
  computeDailySolarTrajectory,
  computeSolarPosition,
  computeSolarPositionsTable,
  evaluateBuildingShadowCoverage,
  localDateTimeToUtcDate,
  resolveSolarReferencePoint,
} from './utils/solarAnalysis';
import {
  analyzeStudyArea,
  createCirclePolygon,
  evaluateLoadedDataCoverage,
  extractStudyCircleInfo,
} from './utils/spatialAnalysis';
import {sampleRealTerrainMeshForStudyArea} from './utils/terrainMeshBuilder';
import {generateTopographicProfile} from './utils/topographicProfile';
import {
  computeIntervisibility,
  computeLineOfSight,
  computeViewshed,
} from './utils/visibilityAnalysis';
import type {MultiPolygon, Polygon} from 'geojson';

type PendingStudyAreaAction =
  | {type: 'tool'; mode: 'draw-circle' | 'draw-rectangle' | 'draw-polygon'}
  | {type: 'coords'; coords: {west: number; south: number; east: number; north: number}}
  | {type: 'feature'; info: SelectedFeatureInfo};

const OSM_CATEGORY_CONFIG: Record<
  OsmCategory,
  {label: string; fillColor: string; strokeColor: string; extrude3D: boolean; opacity: number}
> = {
  buildings: {
    label: 'Edificações (OSM)',
    fillColor: '#0f766e',
    strokeColor: '#134e4a',
    extrude3D: true,
    opacity: 0.78,
  },
  roads: {
    label: 'Sistema Viário (OSM)',
    fillColor: '#475569',
    strokeColor: '#334155',
    extrude3D: false,
    opacity: 0.85,
  },
  green: {
    label: 'Áreas Verdes e Árvores (OSM)',
    fillColor: '#16a34a',
    strokeColor: '#15803d',
    extrude3D: false,
    opacity: 0.55,
  },
  water: {
    label: 'Hidrografia (OSM)',
    fillColor: '#0284c7',
    strokeColor: '#0369a1',
    extrude3D: false,
    opacity: 0.65,
  },
  amenities: {
    label: 'Equipamentos e Transporte (OSM)',
    fillColor: '#7c3aed',
    strokeColor: '#5b21b6',
    extrude3D: false,
    opacity: 0.85,
  },
};

function migrateProjectLayers(rawLayers: GeoLayer[]): GeoLayer[] {
  const filtered = rawLayers.filter(
    (l) => !(l.id === 'mun-areas-verdes' && l.kind === 'municipal-slot' && !l.isConnected),
  );
  const hasZoneamento = filtered.some((l) => l.id === 'mun-zoneamento');
  if (hasZoneamento) return filtered;

  const zoneamentoSlot = createInitialLayers().find((l) => l.id === 'mun-zoneamento');
  if (!zoneamentoSlot) return filtered;
  return [...filtered, zoneamentoSlot];
}

function buildArcGisZoningStyleAndMeta(
  res: Awaited<ReturnType<typeof queryArcGisLayerWithPagination>>,
  baseStyle: LayerStyle,
  opts: {
    slotId?: string;
    serviceId: string;
    layerId: number;
    isBuilding: boolean;
    isLine: boolean;
    isPoint: boolean;
  },
): {
  style: LayerStyle;
  zoningYearsDetected?: string[];
  disclaimerNote?: string;
  serviceDescription?: string;
} {
  const isZoning =
    opts.slotId === 'mun-zoneamento' ||
    (opts.serviceId === 'HubGeoweb' && opts.layerId === 58) ||
    /zoneamento/i.test(res.layerMeta.name);
  const renderer = res.layerMeta.renderer;
  const shouldCategorize =
    isZoning || (renderer?.type === 'uniqueValue' && renderer.rules.length > 0);

  let style: LayerStyle = {
    ...baseStyle,
    strokeWidth: opts.isLine ? 2.2 : baseStyle.strokeWidth,
    pointRadius: opts.isPoint ? 5 : baseStyle.pointRadius,
    opacity: opts.isBuilding ? 0.78 : baseStyle.opacity,
    extrude3D: opts.isBuilding,
  };

  let zoningYearsDetected: string[] | undefined;
  let disclaimerNote: string | undefined;

  if (shouldCategorize) {
    const classField = renderer?.field || (isZoning ? 'sigla' : '');
    const rules = classField
      ? buildCategorizedRulesFromArcGis(
          res.data,
          classField,
          renderer,
          classField === 'sigla' ? 'nome' : undefined,
        )
      : [];

    if (rules.length > 0) {
      style = {
        ...style,
        fillColor: rules[0].color || style.fillColor,
        strokeColor: renderer?.defaultOutlineColor || (isZoning ? '#1e293b' : style.strokeColor),
        strokeWidth: Math.max(
          1.2,
          renderer?.defaultOutlineWidth ?? (isZoning ? 1.4 : style.strokeWidth),
        ),
        opacity: isZoning ? 0.62 : style.opacity,
        symbologyMode: 'categorized',
        classificationField: classField,
        categoryRules: rules,
      };
    }
  }

  if (isZoning) {
    const yearsSet = new Set<string>();
    for (const f of res.data.features) {
      const yr = f.properties?.ano;
      if (yr !== undefined && yr !== null && String(yr).trim() !== '') {
        yearsSet.add(String(yr).trim());
      }
    }
    if (yearsSet.size > 0) {
      zoningYearsDetected = Array.from(yearsSet).sort();
    }
    disclaimerNote =
      'Camada intitulada "Zoneamento Urbanístico — PDU 2018" (HubGeoweb ID 58), porém a descrição REST oficial ainda cita a Lei nº 6.705/2006. Confira sempre o campo "ano" e os documentos normativos oficiais da PMV.';
  }

  return {
    style,
    zoningYearsDetected,
    disclaimerNote,
    serviceDescription: res.layerMeta.description || undefined,
  };
}

export default function App() {
  const [project, setProject] = useState<GeoArchProject>(() => createDefaultProject());
  const [savedProjects, setSavedProjects] = useState<GeoArchProject[]>([]);
  const [stylePresets, setStylePresets] = useState<SavedStylePreset[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>('properties');
  const [autoSetStudyArea, setAutoSetStudyArea] = useState(true);

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>('layer-user-drawings');
  const [selectedFeature, setSelectedFeature] = useState<SelectedFeatureInfo | null>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [sketchResetNonce, setSketchResetNonce] = useState(0);
  const [measurement, setMeasurement] = useState<MeasurementResult | null>(null);
  const [elevationSample, setElevationSample] = useState<ElevationSample | null>(null);

  const [cursorCoords, setCursorCoords] = useState<[number, number]>([
    VITORIA_INITIAL_CAMERA.lng,
    VITORIA_INITIAL_CAMERA.lat,
  ]);
  const [status, setStatus] = useState<DataStatus>({busy: false, message: 'Pronto', error: null});

  const [fitBoundsTrigger, setFitBoundsTrigger] = useState<{
    bbox: [number, number, number, number];
    nonce: number;
  } | null>(null);
  const [flyToTrigger, setFlyToTrigger] = useState<{
    lng: number;
    lat: number;
    zoom?: number;
    pitch?: number;
    bearing?: number;
    nonce: number;
  } | null>(null);

  // Modais
  const [activeModal, setActiveModal] = useState<
    | null
    | 'open'
    | 'import'
    | 'connect-municipal'
    | 'export'
    | 'settings'
    | 'help'
    | 'confirm-new'
    | 'confirm-replace-study-area'
    | 'confirm-clear-project'
  >(null);
  const [pendingStudyAreaAction, setPendingStudyAreaAction] =
    useState<PendingStudyAreaAction | null>(null);
  const [targetMunicipalSlotId, setTargetMunicipalSlotId] = useState<string | null>(null);

  // Integração Multi-Fonte (PMV Vitória + OSM)
  const [sourcePriorities, setSourcePriorities] = useState<AnalysisSourcePriorities>(() => ({
    ...DEFAULT_SOURCE_PRIORITIES,
  }));
  const [discoveredServices, setDiscoveredServices] = useState<
    Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>
  >(() => ({
    DadosAbertos: {
      id: 'DadosAbertos',
      name: VITORIA_OFFICIAL_SERVICES.DadosAbertos.name,
      url: VITORIA_OFFICIAL_SERVICES.DadosAbertos.url,
      status: 'idle',
      spatialReferenceWkid: 31984,
      maxRecordCount: 1000,
      supportedQueryFormats: ['JSON', 'geoJSON'],
      layers: [],
    },
    HubGeoweb: {
      id: 'HubGeoweb',
      name: VITORIA_OFFICIAL_SERVICES.HubGeoweb.name,
      url: VITORIA_OFFICIAL_SERVICES.HubGeoweb.url,
      status: 'idle',
      spatialReferenceWkid: 31984,
      maxRecordCount: 2000,
      supportedQueryFormats: ['JSON', 'geoJSON'],
      layers: [],
    },
  }));
  const [dataLoadProgress, setDataLoadProgress] = useState<DataLoadProgressState | null>(null);

  // Fase 4: Isócronas de Caminhada & Motor Valhalla Híbrido (FOSSGIS / PMV Produção)
  const isochroneOrigin = useMemo(
    () => sanitizeSavedIsochroneOrigin(project.isochroneOrigin),
    [project.isochroneOrigin],
  );
  const [walkingSpeedKmh, setWalkingSpeedKmh] = useState<WalkingSpeedKmh>(4.8);
  const [rawIsochroneResult, setRawIsochroneResult] = useState<IsochroneCalculationResult | null>(
    null,
  );
  const [isochroneScenarios, setIsochroneScenarios] = useState<
    Partial<Record<WalkingSpeedKmh, IsochroneCalculationResult>>
  >({});
  const [isochroneComparison, setIsochroneComparison] =
    useState<IsochroneComparisonResult | null>(null);
  const [isochroneComparisonLoading, setIsochroneComparisonLoading] = useState(false);
  const [isochroneVizMode, setIsochroneVizMode] =
    useState<IsochroneComparisonVisualizationMode>('single');
  const [isochroneDiffContour, setIsochroneDiffContour] = useState<5 | 10 | 15>(15);
  const [isochroneLoading, setIsochroneLoading] = useState(false);
  const [isochroneError, setIsochroneError] = useState<string | null>(null);
  const [valhallaAvailability, setValhallaAvailability] =
    useState<ValhallaAvailabilityStatus | null>(null);
  const [valhallaCheckingStatus, setValhallaCheckingStatus] = useState(false);

  // Fase 4.2: Indicadores de Acessibilidade Territorial
  const [accessibilitySelectedCategories, setAccessibilitySelectedCategories] =
    useState<AccessibilityAnalysisCategory[]>(() => [...DEFAULT_ACCESSIBILITY_CATEGORIES]);
  const [accessibilityCriterion, setAccessibilityCriterion] =
    useState<PolygonCountCriterion>('intersects');
  const [accessibilityAnalysis, setAccessibilityAnalysis] =
    useState<AccessibilityAnalysisResult | null>(null);
  const [accessibilityLoading, setAccessibilityLoading] = useState(false);
  const [accessibilityProgress, setAccessibilityProgress] =
    useState<AccessibilityLoadProgress | null>(null);
  const [accessibilityError, setAccessibilityError] = useState<string | null>(null);
  const [accessibilityInterval, setAccessibilityInterval] = useState<5 | 10 | 15>(15);
  const [accessibilityActiveSpeed, setAccessibilityActiveSpeed] = useState<WalkingSpeedKmh>(4.8);
  const [accessibilityHighlightCategory, setAccessibilityHighlightCategory] = useState<
    AccessibilityEquipmentItem['category'] | 'all' | null
  >(null);

  // Fase 5: Terreno 3D real, consulta DEM e perfis topográficos
  const [topographicProfile, setTopographicProfile] =
    useState<TopographicProfileResult | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileProgressPct, setProfileProgressPct] = useState(0);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSampleIntervalMeters, setProfileSampleIntervalMeters] = useState(10);
  const [profileHoverSample, setProfileHoverSample] =
    useState<TopographicProfileSample | null>(null);
  const [profileSelectedSample, setProfileSelectedSample] =
    useState<TopographicProfileSample | null>(null);
  const [terrainDiagnostics, setTerrainDiagnostics] =
    useState<TerrainDiagnosticsState | null>(null);
  const [studyTerrainMeshData, setStudyTerrainMeshData] =
    useState<TerrainMeshGridData | null>(null);
  const [mapLibreSolarDiagnostics, setMapLibreSolarDiagnostics] =
    useState<SolarShadowDiagnostics | null>(null);
  const studyDemCacheKeyRef = useRef<string>('');
  const cotaMdsResolvedSigRef = useRef<Map<string, string>>(new Map());

  // Fase 7: Análise de Visibilidade (Linha de Visada, Viewshed e Intervisibilidade)
  const [visibilitySettings, setVisibilitySettings] = useState<VisibilitySettings>(() => ({
    ...DEFAULT_VISIBILITY_SETTINGS,
    losParams: {...DEFAULT_VISIBILITY_SETTINGS.losParams},
    viewshedParams: {...DEFAULT_VISIBILITY_SETTINGS.viewshedParams},
    intervisPoints: [],
  }));
  const [losResult, setLosResult] = useState<LineOfSightResult | null>(null);
  const [losHoverSample, setLosHoverSample] = useState<LineOfSightSample | null>(null);
  const [viewshedResult, setViewshedResult] = useState<ViewshedResult | null>(null);
  const [intervisibilityResult, setIntervisibilityResult] =
    useState<IntervisibilityResult | null>(null);
  const [visibilityLoading, setVisibilityLoading] = useState(false);
  const [visibilityProgressStage, setVisibilityProgressStage] = useState<string | null>(null);
  const [visibilityProgressPct, setVisibilityProgressPct] = useState(0);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);

  // Fase 9.1: Inteligência Demográfica e Territorial — Censo IBGE 2022 + Bairros PMV
  const [demographyNeighborhoods, setDemographyNeighborhoods] = useState<NeighborhoodFeature[]>(
    [],
  );
  const [demographyTracts, setDemographyTracts] = useState<CensusTractFeature[]>([]);
  const [demographyCorrespondences, setDemographyCorrespondences] = useState<
    TractNeighborhoodCorrespondence[]
  >([]);
  const [demographyAuditSummary, setDemographyAuditSummary] =
    useState<DemographyAuditSummary | null>(null);
  const [demographyIbgeBenchmark, setDemographyIbgeBenchmark] =
    useState<IbgeMunicipalBenchmark | null>(null);
  const [demographyDatasetMetadata, setDemographyDatasetMetadata] =
    useState<IbgeTractDatasetMetadata | null>(null);
  const [demographyNeighborhoodSource, setDemographyNeighborhoodSource] = useState<string | null>(
    null,
  );
  const [demographyTractSource, setDemographyTractSource] = useState<string | null>(null);
  const [demographyTabularSource, setDemographyTabularSource] = useState<string | null>(null);
  const [demographyWarnings, setDemographyWarnings] = useState<string[]>([]);
  const [demographyLoading, setDemographyLoading] = useState(false);
  const [demographyProgress, setDemographyProgress] = useState<DemographyLoadProgress | null>(null);
  const [demographyError, setDemographyError] = useState<string | null>(null);
  const [demographyMode, setDemographyMode] = useState<DemographyPanelMode>('neighborhoods');
  const [demographyThematicConfig, setDemographyThematicConfig] =
    useState<DemographyThematicConfig>(() => ({...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG}));
  const [selectedDemographyNeighborhoodId, setSelectedDemographyNeighborhoodId] = useState<
    string | null
  >(null);
  const [compareNeighborhoodIds, setCompareNeighborhoodIds] = useState<string[]>([]);
  const [filterTractsByNeighborhoodId, setFilterTractsByNeighborhoodId] = useState<string | null>(
    null,
  );
  const [demographyAuditFilterMode, setDemographyAuditFilterMode] =
    useState<DemographyAuditFilterMode>('none');

  // Fase 9.2: Capacidade Urbanística, Potencial Construtivo e BDGIS (dados restritos APENAS em memória de sessão)
  const [urbanActiveSubTab, setUrbanActiveSubTab] =
    useState<UrbanCapacityPanelSubTab>('lots');
  const [urbanScopeBundle, setUrbanScopeBundle] = useState<UrbanScopeBundle | null>(null);
  const [urbanScopeLabel, setUrbanScopeLabel] = useState<string | null>(null);
  const [urbanLoading, setUrbanLoading] = useState(false);
  const [urbanProgress, setUrbanProgress] = useState<UrbanCapacityLoadProgress | null>(null);
  const [urbanError, setUrbanError] = useState<string | null>(null);
  const [urbanCalculating, setUrbanCalculating] = useState(false);
  const [urbanParameterMode, setUrbanParameterMode] =
    useState<UrbanParameterMode>('normative');
  const [urbanNormativeTable, setUrbanNormativeTable] = useState<UrbanParameterTable>(() =>
    createInitialNormativeParameterTable(),
  );
  const [urbanSimulationTable, setUrbanSimulationTable] = useState<UrbanParameterTable>(() =>
    createInitialSimulationParameterTable(),
  );
  // Fase 9.2.2 — matriz normativa condicional e revisão antes de ativação
  const [urbanNormativeMatrix, setUrbanNormativeMatrix] = useState(() =>
    createInitialNormativeRulesMatrix(),
  );
  const [urbanPreviousMatrix, setUrbanPreviousMatrix] = useState<
    ReturnType<typeof createInitialNormativeRulesMatrix> | null
  >(null);
  const [urbanPendingMatrixReview, setUrbanPendingMatrixReview] = useState<{
    sourceFileName: string;
    importedAt: string;
    matrix: ReturnType<typeof createInitialNormativeRulesMatrix>;
    audit: ReturnType<typeof auditNormativeRulesMatrix>;
    comparisonWithActive: ReturnType<typeof compareNormativeMatrices>;
    hasLegacySimplifiedEntries: boolean;
  } | null>(null);
  const [urbanSelectedUseCategory, setUrbanSelectedUseCategory] = useState('');
  const [urbanSelectedRoadHierarchy, setUrbanSelectedRoadHierarchy] = useState('');
  // Fase 9.2.3 — Anexo 15 (afastamentos por altura), revisão e política > 90 m
  const [urbanAnnex15Table, setUrbanAnnex15Table] = useState(() =>
    createInitialAnnex15SetbackTable(),
  );
  const [urbanPreviousAnnex15Table, setUrbanPreviousAnnex15Table] = useState<
    ReturnType<typeof createInitialAnnex15SetbackTable> | null
  >(null);
  const [urbanPendingAnnex15Review, setUrbanPendingAnnex15Review] = useState<{
    sourceFileName: string;
    importedAt: string;
    table: ReturnType<typeof createInitialAnnex15SetbackTable>;
    audit: ReturnType<typeof auditAnnex15SetbackTable>;
    comparisonWithActive: ReturnType<typeof compareAnnex15Tables>;
  } | null>(null);
  const [urbanConsideredHeightM, setUrbanConsideredHeightM] = useState('');
  // Fase 9.2.4 — transcrições preliminares dos índices do Anexo 9 (Tabelas 01 e 02)
  const [urbanAnnex9Table01, setUrbanAnnex9Table01] = useState<
    ReturnType<typeof parseAnnex9Table01JsonText> | null
  >(null);
  const [urbanAnnex9Table02, setUrbanAnnex9Table02] = useState<
    ReturnType<typeof parseAnnex9Table02JsonText> | null
  >(null);
  // Fase 9.2.5 — categoria de uso pretendido p/ simulação técnica preliminar por lote
  const [urbanLotUseScenario, setUrbanLotUseScenario] = useState<
    '' | 'residencial-r1-r2-r3' | 'misto-r4' | 'hotel-aparthotel' | 'nao-residencial'
  >('');
  const [urbanAnnex15Over90mPolicy, setUrbanAnnex15Over90mPolicy] = useState<
    'requires-validation' | 'ceil' | 'floor'
  >('requires-validation');
  const [urbanNormativeReferenceDate, setUrbanNormativeReferenceDate] = useState('2026-12-23');
  const [urbanAnalysisResult, setUrbanAnalysisResult] =
    useState<UrbanCapacityAnalysisResult | null>(null);
  const [urbanScenarios, setUrbanScenarios] = useState<UrbanCapacityScenario[]>([]);
  // Fase 9.2.6: Simulação urbanística e envelopes edificáveis 3D
  const [envelopeParams, setEnvelopeParams] = useState<BuildableEnvelopeParams>(() =>
    createDefaultEnvelopeParams(),
  );
  const [envelopeVisible, setEnvelopeVisible] = useState(true);
  const [pickingEnvelopeFrontEdge, setPickingEnvelopeFrontEdge] = useState(false);
  const [envelopeScenarios, setEnvelopeScenarios] = useState<BuildableEnvelopeScenario[]>([]);
  const [exportingEnvelopeGlb, setExportingEnvelopeGlb] = useState(false);
  const [envelopeExportStatusMessage, setEnvelopeExportStatusMessage] = useState<string | null>(
    null,
  );
  // Fase 9.2.7.3: Auditoria geométrica dos afastamentos e testadas (EPSG:31984)
  const [setbackAuditActive, setSetbackAuditActive] = useState(false);
  const [setbackAuditVisible, setSetbackAuditVisible] = useState(true);
  const [selectedSetbackAuditEdgeIndex, setSelectedSetbackAuditEdgeIndex] = useState<number | null>(
    null,
  );
  const [setbackAuditLabelMode, setSetbackAuditLabelMode] =
    useState<SetbackAuditLabelMode>('selected');
  // Fase 9.2.7.4: Integração topográfica da volumetria 3D — plataformas, corte e aterro
  const [platformDomainKind, setPlatformDomainKind] =
    useState<PlatformDomainKind>('adjusted-to-tp');
  const [platformElevationMode, setPlatformElevationMode] =
    useState<PlatformElevationMode>('mean');
  const [platformManualElevationM, setPlatformManualElevationM] = useState(0);
  const [platformManualInitialized, setPlatformManualInitialized] = useState(false);
  const [platformIntegrationMethod, setPlatformIntegrationMethod] =
    useState<PlatformIntegrationMethod>('exact-cell-polygon');
  const [platformAllowResampledApprox, setPlatformAllowResampledApprox] = useState(false);
  const [platformCustomPolygon, setPlatformCustomPolygon] =
    useState<Feature<Polygon | MultiPolygon> | null>(null);
  const [platformGeotechParams, setPlatformGeotechParams] = useState<PlatformGeotechParams>(() => ({
    ...DEFAULT_PLATFORM_GEOTECH_PARAMS,
  }));
  const [platformLayerVisibility, setPlatformLayerVisibility] = useState<PlatformLayerVisibility>(
    () => ({
      ...DEFAULT_PLATFORM_LAYER_VISIBILITY,
    }),
  );
  const [platformCutFillGrid, setPlatformCutFillGrid] = useState<PlatformCutFillGrid | null>(null);
  const [platformCutFillLoading, setPlatformCutFillLoading] = useState(false);
  const [platformCutFillProgress, setPlatformCutFillProgress] = useState<{
    stage: string;
    pct: number;
  } | null>(null);
  const [platformCutFillError, setPlatformCutFillError] = useState<string | null>(null);
  const [platformComparisonProfile, setPlatformComparisonProfile] =
    useState<PlatformComparisonProfile | null>(null);
  const [platformComparisonProfileLoading, setPlatformComparisonProfileLoading] = useState(false);
  const [exportingPlatformGlb, setExportingPlatformGlb] = useState(false);
  const platformAbortRef = useRef<AbortController | null>(null);
  const platformProfileAbortRef = useRef<AbortController | null>(null);
  // Fase 9.2.7.5: Modelagem de taludes, seções técnicas e volumes de terraplenagem
  const [slopeParams, setSlopeParams] = useState<SlopeModelParams>(() => ({
    ...DEFAULT_SLOPE_MODEL_PARAMS,
  }));
  const [slopeLayerVisibility, setSlopeLayerVisibility] = useState<SlopeLayerVisibility>(() => ({
    ...DEFAULT_SLOPE_LAYER_VISIBILITY,
  }));
  const [slopeModelResult, setSlopeModelResult] = useState<SlopeModelResult | null>(null);
  const [slopeLoading, setSlopeLoading] = useState(false);
  const [slopeProgress, setSlopeProgress] = useState<{stage: string; pct: number} | null>(null);
  const [slopeError, setSlopeError] = useState<string | null>(null);
  const [slopeActiveSection, setSlopeActiveSection] = useState<TechnicalSectionResult | null>(null);
  const [slopeSectionLoading, setSlopeSectionLoading] = useState(false);
  const [pickingFreeSlopeSection, setPickingFreeSlopeSection] = useState(false);
  const [freeSlopeSectionDraftPts, setFreeSlopeSectionDraftPts] = useState<[number, number][]>([]);
  const [slopeScenarios, setSlopeScenarios] = useState<SlopeScenarioRecord[]>([]);
  const [exportingSlopeGlb, setExportingSlopeGlb] = useState(false);
  const slopeAbortRef = useRef<AbortController | null>(null);
  const slopeSectionAbortRef = useRef<AbortController | null>(null);
  // Fase 9.2.9.1: Edificações reais (estado independente de simulações e envelopes)
  const [realBldSourceKind, setRealBldSourceKind] =
    useState<RealBuildingSourceKind>('pmv-public');
  const [realBldRaw, setRealBldRaw] = useState<{
    id: string;
    sourceKind: RealBuildingSourceKind;
    sourceLabel: string;
    crsLabel: string;
    rawFeatures: Feature<Geometry>[];
    availableFields: string[];
    sourceMetadata: RealBuildingSourceMetadata | null;
    truncatedByLimit: boolean;
    warnings: string[];
    fetchedAt: string;
  } | null>(null);
  const [realBldMapping, setRealBldMapping] = useState<RealBuildingFieldMapping>(() => ({
    ...DEFAULT_REAL_BUILDING_FIELD_MAPPING,
  }));
  const [realBldSettings, setRealBldSettings] = useState<RealBuildingDisplaySettings>(() => ({
    ...DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
  }));
  const [realBldLoading, setRealBldLoading] = useState(false);
  const [realBldProgress, setRealBldProgress] = useState<{stage: string; pct: number} | null>(null);
  const [realBldError, setRealBldError] = useState<string | null>(null);
  const [selectedRealBldId, setSelectedRealBldId] = useState<string | null>(null);
  const [bdgisFutureConfig, setBdgisFutureConfig] = useState<BdgisInstitutionalFutureConfig>(() => ({
    ...DEFAULT_BDGIS_FUTURE_CONFIG,
  }));
  const realBldAbortRef = useRef<AbortController | null>(null);
  // Fase 9.2.9.2: Integração cotaMDS vetorial × MDT municipal
  const [cotaMdsSelectedMdtId, setCotaMdsSelectedMdtId] = useState<string | null>(null);
  const [cotaMdsParams, setCotaMdsParams] = useState<CotaMdsVolumetryParams>(() => ({
    ...DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
  }));
  const [cotaMdsResult, setCotaMdsResult] = useState<CotaMdsVolumetryResult | null>(null);
  const [cotaMdsLoading, setCotaMdsLoading] = useState(false);
  const [cotaMdsProgress, setCotaMdsProgress] = useState<{stage: string; pct: number} | null>(null);
  const [cotaMdsError, setCotaMdsError] = useState<string | null>(null);
  const [cotaMdsUseThematicColors, setCotaMdsUseThematicColors] = useState(true);
  const [exportingCotaMdsGlb, setExportingCotaMdsGlb] = useState(false);
  const cotaMdsAbortRef = useRef<AbortController | null>(null);
  const [urbanThematicConfig, setUrbanThematicConfig] =
    useState<UrbanCapacityThematicConfig>(() => ({
      ...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG,
    }));
  const [selectedUrbanLotId, setSelectedUrbanLotId] = useState<string | null>(null);
  const [highlightedUrbanLotZonesId, setHighlightedUrbanLotZonesId] = useState<string | null>(
    null,
  );
  // NUNCA persistir fontes institucionais BDGIS em IndexedDB ou localStorage
  const [urbanInstitutionalBuildingSource, setUrbanInstitutionalBuildingSource] =
    useState<BuildingSourceDatasetInfo | null>(null);
  const [urbanActiveBuildingSourceType, setUrbanActiveBuildingSourceType] =
    useState<BuildingSourceType>('pmv-public');
  const [urbanEnterpriseConfig, setUrbanEnterpriseConfig] =
    useState<BuildingEnterpriseConnectionConfig>({
      serviceUrl: '',
      portalUrl: '',
      authMode: 'institutional-backend-proxy',
      clientId: '',
    });
  const [urbanEnterpriseValidationMessage, setUrbanEnterpriseValidationMessage] = useState<
    string | null
  >(null);
  const [urbanEnterpriseValidationOk, setUrbanEnterpriseValidationOk] = useState(false);
  // Fase 9.2.1: Conector institucional BDGIS (SQL Server) — estado estritamente em memória de sessão
  const [bdgisConnectorState, setBdgisConnectorState] = useState<BdgisConnectorState>(() =>
    createInitialBdgisConnectorState(),
  );
  const [bdgisSqlBuildingSource, setBdgisSqlBuildingSource] =
    useState<BuildingSourceDatasetInfo | null>(null);
  // Fase 9.2.7: Camadas MDT/MDE locais importadas no navegador (GeoTIFF)
  const [localMdtLayers, setLocalMdtLayers] = useState<LocalMdtLayerConfig[]>([]);
  const [localMdtRevision, setLocalMdtRevision] = useState(0);
  const [localMdtImportProgress, setLocalMdtImportProgress] =
    useState<LocalMdtImportProgress | null>(null);
  const [localMdtImportError, setLocalMdtImportError] = useState<string | null>(null);
  // Fase 9.2.7.2: Estatísticas zonais nativas (1 m), Horn 3×3 e perfil topográfico nativo
  const [nativeZonalStats, setNativeZonalStats] = useState<NativeZonalStats | null>(null);
  const [nativeZonalLoading, setNativeZonalLoading] = useState(false);
  const [nativeZonalProgress, setNativeZonalProgress] = useState<{
    stage: string;
    pct: number;
  } | null>(null);
  const [nativeZonalError, setNativeZonalError] = useState<string | null>(null);
  const [allowResampledZonalApprox, setAllowResampledZonalApprox] = useState(false);
  const [nativeTransectProfile, setNativeTransectProfile] =
    useState<NativeTransectProfile | null>(null);
  const [nativeTransectLoading, setNativeTransectLoading] = useState(false);
  const [nativeZonalRefreshNonce, setNativeZonalRefreshNonce] = useState(0);

  const mapInstanceRef = useRef<maplibregl.Map | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isochroneAbortRef = useRef<AbortController | null>(null);
  const accessibilityAbortRef = useRef<AbortController | null>(null);
  const elevationAbortRef = useRef<AbortController | null>(null);
  const profileAbortRef = useRef<AbortController | null>(null);
  const visibilityAbortRef = useRef<AbortController | null>(null);
  const demographyAbortRef = useRef<AbortController | null>(null);
  const urbanAbortRef = useRef<AbortController | null>(null);
  const localMdtAbortRef = useRef<AbortController | null>(null);
  const nativeZonalAbortRef = useRef<AbortController | null>(null);
  const nativeTransectAbortRef = useRef<AbortController | null>(null);
  const autoTransectTargetRef = useRef<string | null>(null);
  const parsedTabularCacheRef = useRef<ParsedIbgeCsvResult | null>(null);
  const valhallaConfigKeyRef = useRef<string | null>(null);

  const activeTerrainSettings = useMemo<Terrain3DSettings>(
    () => ({
      ...DEFAULT_TERRAIN_SETTINGS,
      ...(project.settings.terrain3d ?? {}),
    }),
    [project.settings.terrain3d],
  );

  const activeLocalMdtLayer = useMemo(
    () => localMdtLayers.find((layer) => layer.useAsTerrain3d) ?? null,
    [localMdtLayers],
  );

  // Mantém o gerenciador central de elevação sincronizado com o MDT local ativo
  useEffect(() => {
    setActiveLocalMdtId(activeLocalMdtLayer?.id ?? null);
  }, [activeLocalMdtLayer?.id, localMdtRevision]);

  const activeDemSource = useMemo(() => {
    if (activeLocalMdtLayer) {
      const ds = getLocalMdtDataset(activeLocalMdtLayer.id);
      if (ds) {
        return buildDemSourceConfigForLocalMdt(ds);
      }
    }
    return resolveActiveDemSource(activeTerrainSettings);
  }, [activeTerrainSettings, activeLocalMdtLayer, localMdtRevision]);

  const activeSolarSettings = useMemo<SolarAnalysisSettings>(
    () => ({
      ...DEFAULT_SOLAR_SETTINGS,
      ...(project.settings.solar ?? {}),
    }),
    [project.settings.solar],
  );

  // Descoberta automática dos metadados oficiais da Prefeitura de Vitória
  const refreshVitoriaServices = useCallback(async () => {
    const ds = project.settings.dataSources ?? DEFAULT_DATA_SOURCES;
    const daUrl = ds.vitoriaDadosAbertosUrl || VITORIA_OFFICIAL_SERVICES.DadosAbertos.url;
    const hubUrl = ds.vitoriaHubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;

    setDiscoveredServices((prev) => ({
      DadosAbertos: {...prev.DadosAbertos, url: daUrl, status: 'loading', errorMessage: undefined},
      HubGeoweb: {...prev.HubGeoweb, url: hubUrl, status: 'loading', errorMessage: undefined},
    }));

    const [daRes, hubRes] = await Promise.all([
      discoverArcGisService('DadosAbertos', daUrl, VITORIA_OFFICIAL_SERVICES.DadosAbertos.name),
      discoverArcGisService('HubGeoweb', hubUrl, VITORIA_OFFICIAL_SERVICES.HubGeoweb.name),
    ]);

    setDiscoveredServices({
      DadosAbertos: daRes,
      HubGeoweb: hubRes,
    });
  }, [project.settings.dataSources]);

  useEffect(() => {
    if (project.settings.dataSources?.vitoriaEnabled === false) return;
    void refreshVitoriaServices();
  }, [
    project.settings.dataSources?.vitoriaEnabled,
    project.settings.dataSources?.vitoriaDadosAbertosUrl,
    project.settings.dataSources?.vitoriaHubGeowebUrl,
    refreshVitoriaServices,
  ]);

  // Carregar último projeto e presets do IndexedDB ao iniciar
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [projects, presets, lastId] = await Promise.all([
          listProjectsFromDb(),
          listStylePresetsFromDb(),
          getLastProjectId(),
        ]);
        if (!mounted) return;
        setSavedProjects(projects);
        setStylePresets(presets);
        if (lastId) {
          const last = await loadProjectFromDb(lastId);
          if (last && mounted) {
            const migratedBasemap =
              last.settings.basemapId === 'carto-positron'
                ? 'openfreemap-positron'
                : last.settings.basemapId === 'carto-dark'
                  ? 'openfreemap-dark'
                  : last.settings.basemapId;
            const migratedLayers = migrateProjectLayers(last.layers);
            setProject({
              ...last,
              layers: migratedLayers,
              isochroneOrigin: sanitizeSavedIsochroneOrigin(last.isochroneOrigin),
              settings: {
                ...last.settings,
                basemapId: migratedBasemap,
                dataSources: last.settings.dataSources ?? {...DEFAULT_DATA_SOURCES},
                terrain3d: {
                  ...DEFAULT_TERRAIN_SETTINGS,
                  ...(last.settings.terrain3d ?? {}),
                },
                solar: {
                  ...DEFAULT_SOLAR_SETTINGS,
                  ...(last.settings.solar ?? {}),
                },
              },
            });
            setSelectedLayerId(migratedLayers[0]?.id ?? null);
          }
        }
      } catch {
        // IndexedDB indisponível em modo restrito; segue com estado em memória
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Aplicar tema claro/escuro na raiz HTML
  useEffect(() => {
    document.documentElement.classList.toggle('dark', project.settings.theme === 'dark');
  }, [project.settings.theme]);

  const mutateProject = useCallback((updater: (prev: GeoArchProject) => GeoArchProject) => {
    setProject((prev) => updater(prev));
    setHasUnsavedChanges(true);
  }, []);

  const selectedLayer = useMemo(
    () => project.layers.find((l) => l.id === selectedLayerId) ?? null,
    [project.layers, selectedLayerId],
  );

  const studyAreaLayer = useMemo(
    () => project.layers.find((l) => l.id === project.studyAreaLayerId) ?? null,
    [project.layers, project.studyAreaLayerId],
  );

  const studyAreaAnalysis = useMemo(() => {
    const feat = studyAreaLayer?.data.features[0];
    if (!feat) return null;
    try {
      return analyzeStudyArea(feat, project.layers, project.settings.crs, sourcePriorities);
    } catch {
      return null;
    }
  }, [studyAreaLayer, project.layers, project.settings.crs, sourcePriorities]);

  const studyAreaCoverage = useMemo(
    () => evaluateLoadedDataCoverage(studyAreaLayer?.data.features[0], project.layers),
    [studyAreaLayer, project.layers],
  );

  const solarReferencePoint = useMemo(
    () =>
      resolveSolarReferencePoint(
        studyAreaLayer?.data.features[0] ?? null,
        project.camera,
      ),
    [studyAreaLayer, project.camera],
  );

  const solarUtcDate = useMemo(
    () =>
      localDateTimeToUtcDate(
        activeSolarSettings.dateStr,
        activeSolarSettings.timeMinutes,
        activeSolarSettings.timeZone,
      ),
    [
      activeSolarSettings.dateStr,
      activeSolarSettings.timeMinutes,
      activeSolarSettings.timeZone,
    ],
  );

  const solarPosition = useMemo(
    () =>
      computeSolarPosition(
        solarUtcDate,
        solarReferencePoint.lat,
        solarReferencePoint.lng,
        activeSolarSettings.timeZone,
      ),
    [
      solarUtcDate,
      solarReferencePoint.lat,
      solarReferencePoint.lng,
      activeSolarSettings.timeZone,
    ],
  );

  const solarDailyTrajectory = useMemo(
    () =>
      computeDailySolarTrajectory(
        activeSolarSettings.dateStr,
        solarReferencePoint.lat,
        solarReferencePoint.lng,
        activeSolarSettings.timeZone,
        15,
      ),
    [
      activeSolarSettings.dateStr,
      solarReferencePoint.lat,
      solarReferencePoint.lng,
      activeSolarSettings.timeZone,
    ],
  );

  const solarBuildingStats = useMemo(
    () =>
      evaluateBuildingShadowCoverage(
        project.layers,
        studyAreaLayer?.data.features[0] ?? null,
        studyTerrainMeshData,
      ),
    [project.layers, studyAreaLayer, studyTerrainMeshData],
  );

  const solarPreparedMetrics = useMemo(() => buildSolarPreparedMetrics(), []);

  // Amostra automaticamente a grade DEM da Área de Estudo quando a análise solar está ativa no MapLibre 2D/3D
  useEffect(() => {
    const feat = studyAreaLayer?.data.features[0];
    if (
      !feat ||
      !feat.geometry ||
      (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon') ||
      !activeDemSource?.enabled
    ) {
      studyDemCacheKeyRef.current = '';
      setStudyTerrainMeshData(null);
      return;
    }

    const geomKey = `${JSON.stringify(feat.geometry)}|${activeDemSource.id}|${activeDemSource.tileUrlTemplate}|${activeDemSource.encoding}|${activeDemSource.maxZoom}`;
    if (studyDemCacheKeyRef.current !== geomKey && studyTerrainMeshData !== null) {
      setStudyTerrainMeshData(null);
    }

    if (
      !activeSolarSettings.enabled ||
      project.viewMode === '3D-EXPLODED' ||
      studyDemCacheKeyRef.current === geomKey
    ) {
      return;
    }

    const ctrl = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const poly = feat as Feature<Polygon | MultiPolygon>;
        const frame = createLocalMetricFrame(poly);
        const mesh = await sampleRealTerrainMeshForStudyArea({
          frame,
          studyAreaFeature: poly,
          terrainSettings: activeTerrainSettings,
          gridSegments: 48,
          demOptions: {signal: ctrl.signal},
        });
        if (cancelled || ctrl.signal.aborted) return;
        studyDemCacheKeyRef.current = geomKey;
        setStudyTerrainMeshData(mesh);
      } catch {
        // se falhar em ambiente offline/abortado, mantém null sem travar UI
      }
    })();

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [
    studyAreaLayer,
    activeDemSource,
    activeSolarSettings.enabled,
    project.viewMode,
    activeTerrainSettings,
    studyTerrainMeshData,
  ]);

  // Calcula volumetria 3D (altura = cotaMDS - altitude_terreno_base) para camadas de edificações compatíveis
  const cotaMdsLayerSyncKey = useMemo(() => {
    const demKey =
      activeDemSource && activeDemSource.enabled && activeDemSource.origin !== 'none'
        ? `${activeDemSource.id}|${activeDemSource.tileUrlTemplate}|${activeDemSource.encoding}|${activeDemSource.maxZoom}`
        : 'none';
    const meshKey = studyTerrainMeshData ? `${studyTerrainMeshData.status}:${studyTerrainMeshData.triangles.length}` : 'no-mesh';
    const layerKeys = project.layers
      .filter((l) => l.visible && l.data.features.length > 0 && isCotaMdsCandidateLayer(l))
      .map((l) => `${l.id}:${l.data.features.length}:${l.metadata.loadedAt ?? ''}`)
      .join(';');
    return `${demKey}::${meshKey}::${layerKeys}`;
  }, [project.layers, activeDemSource, studyTerrainMeshData]);

  useEffect(() => {
    const candidates = project.layers.filter(
      (l) => l.visible && l.data.features.length > 0 && isCotaMdsCandidateLayer(l),
    );
    if (candidates.length === 0) return;

    const demKey =
      activeDemSource && activeDemSource.enabled && activeDemSource.origin !== 'none'
        ? `${activeDemSource.id}|${activeDemSource.tileUrlTemplate}|${activeDemSource.encoding}|${activeDemSource.maxZoom}`
        : 'none';

    const toResolve = candidates.filter((layer) => {
      const hasTerrainUnavail = layer.data.features.some(
        (f) => f.properties?._geoarch_volumetry_status === 'terrain-unavailable',
      );
      const meshSuffix =
        hasTerrainUnavail && studyTerrainMeshData?.status === 'ok'
          ? `:mesh-${studyTerrainMeshData.triangles.length}`
          : '';
      const targetSig = `${layer.data.features.length}|${layer.metadata.loadedAt ?? ''}|${demKey}${meshSuffix}`;
      if (cotaMdsResolvedSigRef.current.get(layer.id) === targetSig) {
        return false;
      }
      const firstStatus = layer.data.features[0]?.properties?._geoarch_volumetry_status;
      const stampedDemId = layer.data.features[0]?.properties?._geoarch_dem_source_id;
      const expectedDemId =
        activeDemSource && activeDemSource.enabled && activeDemSource.origin !== 'none'
          ? activeDemSource.id
          : 'none';
      if (firstStatus && stampedDemId === expectedDemId && !hasTerrainUnavail) {
        cotaMdsResolvedSigRef.current.set(layer.id, targetSig);
        return false;
      }
      return true;
    });

    if (toResolve.length === 0) return;

    const ctrl = new AbortController();
    let cancelled = false;

    (async () => {
      for (const targetLayer of toResolve) {
        if (cancelled || ctrl.signal.aborted) break;
        try {
          const {layer: updatedLayer} = await resolveLayerBuildingVolumetry(
            targetLayer,
            {
              terrainSettings: activeTerrainSettings,
              terrainMeshData: studyTerrainMeshData,
              activeDemSource,
              signal: ctrl.signal,
            },
          );
          if (cancelled || ctrl.signal.aborted) break;

          const hasTerrainUnavailAfter = updatedLayer.data.features.some(
            (f) => f.properties?._geoarch_volumetry_status === 'terrain-unavailable',
          );
          const meshSuffix =
            !hasTerrainUnavailAfter && studyTerrainMeshData?.status === 'ok'
              ? `:mesh-${studyTerrainMeshData.triangles.length}`
              : '';
          const resolvedSig = `${targetLayer.data.features.length}|${targetLayer.metadata.loadedAt ?? ''}|${demKey}${meshSuffix}`;
          cotaMdsResolvedSigRef.current.set(targetLayer.id, resolvedSig);

          setProject((prev) => ({
            ...prev,
            layers: prev.layers.map((l) =>
              l.id === updatedLayer.id && l.data === targetLayer.data ? updatedLayer : l,
            ),
          }));

          setSelectedFeature((prevSel) => {
            if (!prevSel || prevSel.layerId !== updatedLayer.id) return prevSel;
            const idx = targetLayer.data.features.indexOf(prevSel.feature);
            const matched =
              idx >= 0
                ? updatedLayer.data.features[idx]
                : updatedLayer.data.features.find(
                    (f) =>
                      f.id !== undefined &&
                      prevSel.feature.id !== undefined &&
                      f.id === prevSel.feature.id,
                  );
            return matched ? {...prevSel, feature: matched} : prevSel;
          });
        } catch {
          // em abort/falha pontual, preserva geometria plana sem inventar altura
        }
      }
    })();

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [cotaMdsLayerSyncKey, project.layers, activeDemSource, activeTerrainSettings, studyTerrainMeshData]);

  const valhallaConfig = useMemo(
    () => resolveValhallaConfig(undefined, project.settings.valhallaOverride),
    [project.settings.valhallaOverride],
  );

  // Sincronização das camadas de isócronas no mapa (individual / sobreposta / diferença)
  const syncIsochroneMapLayers = useCallback(
    (
      layers: GeoLayer[],
      opts: {
        singleResult: IsochroneCalculationResult | null;
        comparison: IsochroneComparisonResult | null;
        vizMode: IsochroneComparisonVisualizationMode;
        diffContour: 5 | 10 | 15;
      },
    ): GeoLayer[] => {
      const base = layers.filter(
        (l) => l.id !== 'layer-isochrones' && l.id !== 'layer-isochrones-comparison',
      );
      const next: GeoLayer[] = [];

      const hasComparisonOverlay =
        Boolean(opts.comparison) && (opts.vizMode === 'overlay' || opts.vizMode === 'difference');

      if (hasComparisonOverlay && opts.comparison && opts.vizMode !== 'single') {
        next.push(
          buildIsochroneComparisonGeoLayer(opts.comparison, opts.vizMode, opts.diffContour),
        );
      }

      if (opts.singleResult) {
        const singleLayer = buildIsochroneGeoLayer(opts.singleResult);
        next.push({
          ...singleLayer,
          visible: !hasComparisonOverlay,
        });
      }

      return [...next, ...base];
    },
    [],
  );

  useEffect(() => {
    setValhallaAvailability(null);
    const nextConfigKey = `${valhallaConfig.environment}|${valhallaConfig.endpointUrl}|${valhallaConfig.allowPublicFallback}`;
    if (valhallaConfigKeyRef.current !== null && valhallaConfigKeyRef.current !== nextConfigKey) {
      // Invalidação automática caso o ambiente/servidor do motor Valhalla mude
      isochroneAbortRef.current?.abort();
      isochroneAbortRef.current = null;
      accessibilityAbortRef.current?.abort();
      accessibilityAbortRef.current = null;
      setIsochroneLoading(false);
      setIsochroneComparisonLoading(false);
      setAccessibilityLoading(false);
      setRawIsochroneResult(null);
      setIsochroneScenarios({});
      setIsochroneComparison(null);
      setIsochroneVizMode('single');
      setAccessibilityHighlightCategory(null);
      setAccessibilityAnalysis((prev) =>
        prev
          ? {
              ...prev,
              staleReason:
                'A configuração da rede/motor Valhalla foi alterada — recalcule as isócronas e clique em ANALISAR ACESSIBILIDADE.',
            }
          : null,
      );
      setProject((prev) => {
        const hasIsoLayers = prev.layers.some(
          (l) =>
            l.id === 'layer-isochrones' ||
            l.id === 'layer-isochrones-comparison' ||
            l.id === 'layer-accessibility-highlight',
        );
        if (!hasIsoLayers) return prev;
        return {
          ...prev,
          layers: prev.layers.filter(
            (l) =>
              l.id !== 'layer-isochrones' &&
              l.id !== 'layer-isochrones-comparison' &&
              l.id !== 'layer-accessibility-highlight',
          ),
        };
      });
    }
    valhallaConfigKeyRef.current = nextConfigKey;
  }, [
    valhallaConfig.environment,
    valhallaConfig.endpointUrl,
    valhallaConfig.allowPublicFallback,
  ]);

  // Recalcular dinamicamente os cruzamentos com camadas oficiais/OSM quando novas camadas forem carregadas
  const isochroneResult = useMemo<IsochroneCalculationResult | null>(() => {
    if (!rawIsochroneResult) return null;
    return {
      ...rawIsochroneResult,
      bands: analyzeLayersInsideIsochrones(
        rawIsochroneResult.featureCollection,
        project.layers,
      ),
    };
  }, [rawIsochroneResult, project.layers]);

  // Ações de Projeto
  const resetDemographyState = useCallback(() => {
    demographyAbortRef.current?.abort();
    demographyAbortRef.current = null;
    parsedTabularCacheRef.current = null;
    setDemographyNeighborhoods([]);
    setDemographyTracts([]);
    setDemographyCorrespondences([]);
    setDemographyAuditSummary(null);
    setDemographyIbgeBenchmark(null);
    setDemographyDatasetMetadata(null);
    setDemographyNeighborhoodSource(null);
    setDemographyTractSource(null);
    setDemographyTabularSource(null);
    setDemographyWarnings([]);
    setDemographyLoading(false);
    setDemographyProgress(null);
    setDemographyError(null);
    setDemographyMode('neighborhoods');
    setDemographyThematicConfig({...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG});
    setSelectedDemographyNeighborhoodId(null);
    setCompareNeighborhoodIds([]);
    setFilterTractsByNeighborhoodId(null);
    setDemographyAuditFilterMode('none');
  }, []);

  const resetUrbanCapacityState = useCallback(() => {
    urbanAbortRef.current?.abort();
    urbanAbortRef.current = null;
    setUrbanScopeBundle(null);
    setUrbanScopeLabel(null);
    setUrbanLoading(false);
    setUrbanProgress(null);
    setUrbanError(null);
    setUrbanCalculating(false);
    setUrbanAnalysisResult(null);
    setUrbanScenarios([]);
    setSelectedUrbanLotId(null);
    setHighlightedUrbanLotZonesId(null);
    setUrbanInstitutionalBuildingSource(null);
    setUrbanActiveBuildingSourceType('pmv-public');
    setUrbanEnterpriseValidationMessage(null);
    setUrbanEnterpriseValidationOk(false);
    setBdgisSqlBuildingSource(null);
    setBdgisConnectorState(createInitialBdgisConnectorState());
    setUrbanPendingMatrixReview(null);
    setUrbanPendingAnnex15Review(null);
  }, []);

  const createFreshProject = () => {
    isochroneAbortRef.current?.abort();
    isochroneAbortRef.current = null;
    accessibilityAbortRef.current?.abort();
    accessibilityAbortRef.current = null;
    elevationAbortRef.current?.abort();
    elevationAbortRef.current = null;
    profileAbortRef.current?.abort();
    profileAbortRef.current = null;
    visibilityAbortRef.current?.abort();
    visibilityAbortRef.current = null;
    resetDemographyState();
    resetUrbanCapacityState();
    const fresh = createDefaultProject();
    setProject(fresh);
    setSelectedLayerId('layer-user-drawings');
    setSelectedFeature(null);
    setToolMode('select');
    setSketchResetNonce((n) => n + 1);
    setMeasurement(null);
    setElevationSample(null);
    setTopographicProfile(null);
    setProfileLoading(false);
    setProfileProgressPct(0);
    setProfileError(null);
    setProfileHoverSample(null);
    setProfileSelectedSample(null);
    setDataLoadProgress(null);
    setPendingStudyAreaAction(null);
    setRawIsochroneResult(null);
    setIsochroneScenarios({});
    setIsochroneComparison(null);
    setIsochroneComparisonLoading(false);
    setIsochroneVizMode('single');
    setIsochroneError(null);
    setIsochroneLoading(false);
    setAccessibilityAnalysis(null);
    setAccessibilityLoading(false);
    setAccessibilityProgress(null);
    setAccessibilityError(null);
    setAccessibilityHighlightCategory(null);
    setVisibilitySettings({
      ...DEFAULT_VISIBILITY_SETTINGS,
      losParams: {...DEFAULT_VISIBILITY_SETTINGS.losParams},
      viewshedParams: {...DEFAULT_VISIBILITY_SETTINGS.viewshedParams},
      intervisPoints: [],
    });
    setLosResult(null);
    setLosHoverSample(null);
    setViewshedResult(null);
    setIntervisibilityResult(null);
    setVisibilityLoading(false);
    setVisibilityProgressStage(null);
    setVisibilityProgressPct(0);
    setVisibilityError(null);
    setHasUnsavedChanges(false);
    setFlyToTrigger({
      lng: fresh.camera.lng,
      lat: fresh.camera.lat,
      zoom: fresh.camera.zoom,
      nonce: Date.now(),
    });
    setActiveModal(null);
    setStatus({busy: false, message: 'Novo projeto criado em Vitória (ES)', error: null});
  };

  const handleNewProject = () => {
    if (hasUnsavedChanges) {
      setActiveModal('confirm-new');
    } else {
      createFreshProject();
    }
  };

  const executeClearProject = () => {
    isochroneAbortRef.current?.abort();
    isochroneAbortRef.current = null;
    accessibilityAbortRef.current?.abort();
    accessibilityAbortRef.current = null;
    elevationAbortRef.current?.abort();
    elevationAbortRef.current = null;
    profileAbortRef.current?.abort();
    profileAbortRef.current = null;
    visibilityAbortRef.current?.abort();
    visibilityAbortRef.current = null;
    resetDemographyState();
    resetUrbanCapacityState();
    const fresh = createDefaultProject();
    setProject(fresh);
    setSelectedLayerId('layer-user-drawings');
    setSelectedFeature(null);
    setToolMode('select');
    setSketchResetNonce((n) => n + 1);
    setMeasurement(null);
    setElevationSample(null);
    setTopographicProfile(null);
    setProfileLoading(false);
    setProfileProgressPct(0);
    setProfileError(null);
    setProfileHoverSample(null);
    setProfileSelectedSample(null);
    setDataLoadProgress(null);
    setPendingStudyAreaAction(null);
    setRawIsochroneResult(null);
    setIsochroneScenarios({});
    setIsochroneComparison(null);
    setIsochroneComparisonLoading(false);
    setIsochroneVizMode('single');
    setIsochroneError(null);
    setIsochroneLoading(false);
    setAccessibilityAnalysis(null);
    setAccessibilityLoading(false);
    setAccessibilityProgress(null);
    setAccessibilityError(null);
    setAccessibilityHighlightCategory(null);
    setVisibilitySettings({
      ...DEFAULT_VISIBILITY_SETTINGS,
      losParams: {...DEFAULT_VISIBILITY_SETTINGS.losParams},
      viewshedParams: {...DEFAULT_VISIBILITY_SETTINGS.viewshedParams},
      intervisPoints: [],
    });
    setLosResult(null);
    setLosHoverSample(null);
    setViewshedResult(null);
    setIntervisibilityResult(null);
    setVisibilityLoading(false);
    setVisibilityProgressStage(null);
    setVisibilityProgressPct(0);
    setVisibilityError(null);
    setHasUnsavedChanges(false);
    setActiveModal(null);
    setStatus({
      busy: false,
      message: 'Projeto limpo: todas as camadas, desenhos e Área de Estudo foram removidos',
      error: null,
    });
  };

  const handleClearProject = () => {
    setActiveModal('confirm-clear-project');
  };

  const handleSaveProject = async () => {
    try {
      setStatus({busy: true, message: 'Salvando projeto no IndexedDB...', error: null});
      const saved = await saveProjectToDb(project);
      setProject(saved);
      setHasUnsavedChanges(false);
      const list = await listProjectsFromDb();
      setSavedProjects(list);
      setStatus({busy: false, message: 'Projeto salvo localmente', error: null});
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Erro ao salvar',
        error: err instanceof Error ? err.message : 'Falha ao gravar no IndexedDB.',
      });
    }
  };

  const handleLoadProject = (proj: GeoArchProject) => {
    isochroneAbortRef.current?.abort();
    isochroneAbortRef.current = null;
    accessibilityAbortRef.current?.abort();
    accessibilityAbortRef.current = null;
    elevationAbortRef.current?.abort();
    elevationAbortRef.current = null;
    profileAbortRef.current?.abort();
    profileAbortRef.current = null;
    visibilityAbortRef.current?.abort();
    visibilityAbortRef.current = null;
    resetDemographyState();
    resetUrbanCapacityState();
    const migratedBasemap =
      proj.settings.basemapId === 'carto-positron'
        ? 'openfreemap-positron'
        : proj.settings.basemapId === 'carto-dark'
          ? 'openfreemap-dark'
          : proj.settings.basemapId;
    const migratedLayers = migrateProjectLayers(proj.layers);
    const normalized: GeoArchProject = {
      ...proj,
      layers: migratedLayers,
      isochroneOrigin: sanitizeSavedIsochroneOrigin(proj.isochroneOrigin),
      settings: {
        ...proj.settings,
        basemapId: migratedBasemap,
        dataSources: proj.settings.dataSources ?? {...DEFAULT_DATA_SOURCES},
        terrain3d: {
          ...DEFAULT_TERRAIN_SETTINGS,
          ...(proj.settings.terrain3d ?? {}),
        },
        solar: {
          ...DEFAULT_SOLAR_SETTINGS,
          ...(proj.settings.solar ?? {}),
        },
      },
    };
    setProject(normalized);
    setSelectedLayerId(normalized.layers[0]?.id ?? null);
    setSelectedFeature(null);
    setToolMode('select');
    setElevationSample(null);
    setTopographicProfile(null);
    setProfileLoading(false);
    setProfileProgressPct(0);
    setProfileError(null);
    setProfileHoverSample(null);
    setProfileSelectedSample(null);
    setRawIsochroneResult(null);
    setIsochroneScenarios({});
    setIsochroneComparison(null);
    setIsochroneComparisonLoading(false);
    setIsochroneVizMode('single');
    setIsochroneError(null);
    setIsochroneLoading(false);
    setAccessibilityAnalysis(null);
    setAccessibilityLoading(false);
    setAccessibilityProgress(null);
    setAccessibilityError(null);
    setAccessibilityHighlightCategory(null);
    setVisibilitySettings({
      ...DEFAULT_VISIBILITY_SETTINGS,
      losParams: {...DEFAULT_VISIBILITY_SETTINGS.losParams},
      viewshedParams: {...DEFAULT_VISIBILITY_SETTINGS.viewshedParams},
      intervisPoints: [],
    });
    setLosResult(null);
    setLosHoverSample(null);
    setViewshedResult(null);
    setIntervisibilityResult(null);
    setVisibilityLoading(false);
    setVisibilityProgressStage(null);
    setVisibilityProgressPct(0);
    setVisibilityError(null);
    setHasUnsavedChanges(false);
    setFlyToTrigger({
      lng: normalized.camera.lng,
      lat: normalized.camera.lat,
      zoom: normalized.camera.zoom,
      nonce: Date.now(),
    });
    setActiveModal(null);
    setStatus({busy: false, message: `Projeto "${normalized.name}" carregado`, error: null});
  };

  const handleDeleteSavedProject = async (id: string) => {
    await deleteProjectFromDb(id);
    const list = await listProjectsFromDb();
    setSavedProjects(list);
  };

  const handleImportProjectFile = async (file: File) => {
    try {
      const loaded = await importProjectFile(file);
      handleLoadProject(loaded);
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Erro ao abrir arquivo',
        error: err instanceof Error ? err.message : 'Arquivo de projeto inválido.',
      });
    }
  };

  // Gerenciamento de Camadas
  const handleToggleLayerVisible = (id: string) => {
    mutateProject((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === id ? {...l, visible: !l.visible} : l)),
    }));
  };

  const handleMoveLayer = (id: string, direction: 'up' | 'down') => {
    mutateProject((prev) => {
      const idx = prev.layers.findIndex((l) => l.id === id);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.layers.length) return prev;
      const next = [...prev.layers];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return {...prev, layers: next};
    });
  };

  const handleZoomToLayer = (id: string) => {
    const layer = project.layers.find((l) => l.id === id);
    if (!layer || layer.data.features.length === 0) return;
    const bbox = computeBbox(layer.data);
    if (bbox) {
      setFitBoundsTrigger({bbox, nonce: Date.now()});
    }
  };

  const clearStudyAreaAndSketchState = useCallback(
    (statusMessage = 'Área de Estudo e análise estatística removidas') => {
      const removedStudyFeat = studyAreaLayer?.data.features[0];
      const removedCreatedAt = removedStudyFeat?.properties?.criado_em;
      const removedKind = removedStudyFeat?.properties?.tipo_delimitacao;
      const removedGeomSig =
        removedStudyFeat && removedKind === 'circulo'
          ? JSON.stringify(removedStudyFeat.geometry)
          : null;

      const matchesRemovedStudyCopy = (f: Feature<Geometry>) => {
        const props = (f.properties ?? {}) as Record<string, unknown>;
        if (props._geoarch_study_source === true) return true;
        if (
          removedCreatedAt &&
          props.criado_em === removedCreatedAt &&
          props.tipo_delimitacao === removedKind
        ) {
          return true;
        }
        if (
          removedGeomSig &&
          props.tipo_delimitacao === 'circulo' &&
          JSON.stringify(f.geometry) === removedGeomSig
        ) {
          return true;
        }
        return false;
      };

      mutateProject((prev) => ({
        ...prev,
        studyAreaLayerId: null,
        layers: prev.layers
          .filter(
            (l) =>
              l.id !== 'layer-study-area' &&
              l.id !== prev.studyAreaLayerId &&
              !l.isStudyArea,
          )
          .map((l) =>
            l.id === 'layer-user-drawings'
              ? {
                  ...l,
                  data: {
                    type: 'FeatureCollection' as const,
                    features: l.data.features.filter((f) => !matchesRemovedStudyCopy(f)),
                  },
                }
              : l,
          ),
      }));

      setToolMode('select');
      setSketchResetNonce((n) => n + 1);
      setMeasurement(null);
      setDataLoadProgress((prev) => (prev?.active ? prev : null));
      if (selectedLayerId === 'layer-study-area' || selectedLayerId === project.studyAreaLayerId) {
        setSelectedLayerId('layer-user-drawings');
      }
      if (
        selectedFeature &&
        (selectedFeature.layerId === 'layer-study-area' ||
          selectedFeature.layerId === project.studyAreaLayerId ||
          matchesRemovedStudyCopy(selectedFeature.feature))
      ) {
        setSelectedFeature(null);
      }
      setStatus({busy: false, message: statusMessage, error: null});
    },
    [mutateProject, project.studyAreaLayerId, selectedFeature, selectedLayerId, studyAreaLayer],
  );

  const handleDeleteLayer = (id: string) => {
    if (id === 'layer-study-area' || id === project.studyAreaLayerId) {
      clearStudyAreaAndSketchState('Camada Área de Estudo removida');
      return;
    }
    mutateProject((prev) => ({
      ...prev,
      layers: prev.layers.filter((l) => l.id !== id),
      studyAreaLayerId: prev.studyAreaLayerId === id ? null : prev.studyAreaLayerId,
    }));
    if (selectedLayerId === id) setSelectedLayerId('layer-user-drawings');
    if (selectedFeature?.layerId === id) setSelectedFeature(null);
  };

  const handleToggleGroup = (groupId: string) => {
    mutateProject((prev) => ({
      ...prev,
      groups: prev.groups.map((g) => (g.id === groupId ? {...g, collapsed: !g.collapsed} : g)),
    }));
  };

  const handleAddGroup = (name: string) => {
    const id = `grp-${Date.now()}`;
    mutateProject((prev) => ({
      ...prev,
      groups: [{id, name, collapsed: false}, ...prev.groups],
    }));
  };

  // Estilos e Filtros
  const handleUpdateLayerStyle = (layerId: string, style: LayerStyle) => {
    mutateProject((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === layerId ? {...l, style} : l)),
    }));
  };

  const handleResetLayerStyle = (layerId: string) => {
    mutateProject((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === layerId ? {...l, style: {...l.defaultStyle}} : l,
      ),
    }));
  };

  const handleUpdateLayerFilter = (layerId: string, filter: AttributeFilter) => {
    mutateProject((prev) => ({
      ...prev,
      layers: prev.layers.map((l) => (l.id === layerId ? {...l, filter} : l)),
    }));
  };

  const handleSaveStylePreset = async (name: string, style: LayerStyle) => {
    const preset: SavedStylePreset = {
      id: `style-${Date.now()}`,
      name,
      createdAt: new Date().toISOString(),
      style,
    };
    await saveStylePresetToDb(preset);
    const list = await listStylePresetsFromDb();
    setStylePresets(list);
    setStatus({busy: false, message: `Estilo "${name}" salvo`, error: null});
  };

  // Aplicar ou atualizar a Área de Estudo preservando camadas carregadas e desenhos independentes
  const applyStudyAreaFeature = useCallback(
    (feature: Feature<Geometry>, sourceName: string, actionLabel = 'Área de Estudo atualizada') => {
      const studyId = 'layer-study-area';
      const studyStyle: LayerStyle = {
        ...DEFAULT_LAYER_STYLE,
        fillColor: '#0284c7',
        strokeColor: '#0369a1',
        strokeWidth: 2.5,
        opacity: 0.18,
        extrude3D: false,
      };

      const prevStudyFeat = studyAreaLayer?.data.features[0];
      const prevCreatedAt = prevStudyFeat?.properties?.criado_em;
      const prevKind = prevStudyFeat?.properties?.tipo_delimitacao;
      const prevGeomSig =
        prevStudyFeat && prevKind === 'circulo'
          ? JSON.stringify(prevStudyFeat.geometry)
          : null;

      const buildNextStudyLayer = (existing: GeoLayer | undefined): GeoLayer =>
        existing
          ? {
              ...existing,
              visible: true,
              isStudyArea: true,
              data: {type: 'FeatureCollection', features: [feature]},
              metadata: {
                ...existing.metadata,
                sourceName,
                loadedAt: new Date().toISOString(),
              },
            }
          : {
              id: studyId,
              name: 'Área de Estudo',
              kind: 'vector',
              groupId: 'grp-study',
              visible: true,
              isStudyArea: true,
              isConnected: true,
              data: {type: 'FeatureCollection', features: [feature]},
              style: studyStyle,
              defaultStyle: {...studyStyle},
              filter: {enabled: false, field: '', operator: '=', value: ''},
              metadata: {
                sourceName,
                loadedAt: new Date().toISOString(),
                originalCrs: 'EPSG:4326',
                serviceType: 'user-draw',
              },
            };

      mutateProject((prev) => {
        const existing = prev.layers.find((l) => l.id === studyId);
        const nextLayer = buildNextStudyLayer(existing);
        const others = prev.layers
          .filter(
            (l) =>
              l.id !== studyId &&
              l.id !== prev.studyAreaLayerId &&
              !l.isStudyArea,
          )
          .map((l) =>
            l.id === 'layer-user-drawings'
              ? {
                  ...l,
                  data: {
                    type: 'FeatureCollection' as const,
                    features: l.data.features.filter((f) => {
                      const props = (f.properties ?? {}) as Record<string, unknown>;
                      if (props._geoarch_study_source === true) return false;
                      if (
                        prevCreatedAt &&
                        props.criado_em === prevCreatedAt &&
                        (!prevKind || props.tipo_delimitacao === prevKind)
                      ) {
                        return false;
                      }
                      if (
                        prevGeomSig &&
                        props.tipo_delimitacao === 'circulo' &&
                        JSON.stringify(f.geometry) === prevGeomSig
                      ) {
                        return false;
                      }
                      return true;
                    }),
                  },
                }
              : l,
          );
        return {
          ...prev,
          studyAreaLayerId: studyId,
          layers: [nextLayer, ...others],
        };
      });

      const coverage = evaluateLoadedDataCoverage(feature, project.layers);
      const coverageSuffix =
        coverage.status === 'sufficient'
          ? ' — dados carregados reaproveitados'
          : coverage.status === 'partial' || coverage.status === 'outside'
            ? ' — atenção: consulte novos dados para cobrir todo o perímetro'
            : '';

      setSketchResetNonce((n) => n + 1);
      setSelectedLayerId(studyId);
      setSelectedFeature({
        layerId: studyId,
        layerName: 'Área de Estudo',
        feature,
      });
      setRightOpen(true);
      setRightTab('area');
      setStatus({busy: false, message: `${actionLabel}${coverageSuffix}`, error: null});
    },
    [mutateProject, project.layers, studyAreaLayer],
  );

  // Desenho e Área de Estudo
  const handleAddDrawnFeature = useCallback(
    (feature: Feature<Geometry>) => {
      const isPolygonal =
        feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon';
      const shouldUpdateStudyArea =
        isPolygonal && (autoSetStudyArea || feature.properties?.tipo_delimitacao === 'circulo');

      if (shouldUpdateStudyArea) {
        applyStudyAreaFeature(feature, 'Perímetro delimitado pelo usuário', 'Área de Estudo definida');
        setToolMode('select');
        setSketchResetNonce((n) => n + 1);
        return;
      }

      mutateProject((prev) => ({
        ...prev,
        layers: prev.layers.map((l) =>
          l.id === 'layer-user-drawings'
            ? {
                ...l,
                visible: true,
                data: {
                  type: 'FeatureCollection' as const,
                  features: [...l.data.features, feature],
                },
              }
            : l,
        ),
      }));

      setSelectedLayerId('layer-user-drawings');
      setSelectedFeature({
        layerId: 'layer-user-drawings',
        layerName: 'Feições Desenhadas',
        feature,
      });
      setStatus({busy: false, message: 'Feição manual adicionada em Feições Desenhadas', error: null});
    },
    [applyStudyAreaFeature, autoSetStudyArea, mutateProject],
  );

  const applyStudyAreaByCoords = useCallback(
    (coords: {west: number; south: number; east: number; north: number}) => {
      const minX = Math.min(coords.west, coords.east);
      const maxX = Math.max(coords.west, coords.east);
      const minY = Math.min(coords.south, coords.north);
      const maxY = Math.max(coords.south, coords.north);

      const poly: Feature<Geometry> = {
        type: 'Feature',
        properties: {nome: 'Área de Estudo (Coordenadas)', tipo_delimitacao: 'retangulo'},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [minX, minY],
              [maxX, minY],
              [maxX, maxY],
              [minX, maxY],
              [minX, minY],
            ],
          ],
        },
      };
      applyStudyAreaFeature(poly, 'Definida a partir de "Coordenadas informadas"', 'Área de Estudo atualizada');
      setFitBoundsTrigger({bbox: [minX, minY, maxX, maxY], nonce: Date.now()});
    },
    [applyStudyAreaFeature],
  );

  const isStudyAreaDrawMode = (
    mode: ToolMode,
  ): mode is 'draw-circle' | 'draw-rectangle' | 'draw-polygon' =>
    mode === 'draw-circle' ||
    (autoSetStudyArea && (mode === 'draw-rectangle' || mode === 'draw-polygon'));

  const handleRequestToolModeChange = (mode: ToolMode) => {
    if (studyAreaLayer && isStudyAreaDrawMode(mode) && toolMode !== mode) {
      setPendingStudyAreaAction({type: 'tool', mode});
      setActiveModal('confirm-replace-study-area');
      return;
    }
    setToolMode(mode);
  };

  const handleStartStudyAreaDrawFromPanel = (
    mode: 'draw-circle' | 'draw-rectangle' | 'draw-polygon',
  ) => {
    if (toolMode === mode) {
      return;
    }
    if (studyAreaLayer) {
      setPendingStudyAreaAction({type: 'tool', mode});
      setActiveModal('confirm-replace-study-area');
      return;
    }
    setAutoSetStudyArea(true);
    setToolMode(mode);
  };

  const handleSetAsStudyArea = (info: SelectedFeatureInfo) => {
    if (studyAreaLayer && info.layerId !== 'layer-study-area') {
      setPendingStudyAreaAction({type: 'feature', info});
      setActiveModal('confirm-replace-study-area');
      return;
    }
    applyStudyAreaFeature(info.feature, `Definida a partir de "${info.layerName}"`, 'Área de Estudo atualizada');
  };

  const handleClearStudyArea = () => {
    clearStudyAreaAndSketchState('Área de Estudo removida');
  };

  const handleRemoveStatisticalAnalysis = () => {
    clearStudyAreaAndSketchState('Análise estatística e geometria da Área de Estudo removidas');
  };

  const handleCreateStudyAreaByCoords = (coords: {
    west: number;
    south: number;
    east: number;
    north: number;
  }) => {
    if (studyAreaLayer) {
      setPendingStudyAreaAction({type: 'coords', coords});
      setActiveModal('confirm-replace-study-area');
      return;
    }
    applyStudyAreaByCoords(coords);
  };

  const handleConfirmReplaceStudyArea = () => {
    const action = pendingStudyAreaAction;
    setPendingStudyAreaAction(null);
    setActiveModal(null);
    if (!action) return;

    if (action.type === 'tool') {
      setAutoSetStudyArea(true);
      setToolMode(action.mode);
      setSketchResetNonce((n) => n + 1);
      setStatus({
        busy: false,
        message: 'Desenhe o novo perímetro no mapa (camadas carregadas preservadas)',
        error: null,
      });
      return;
    }
    if (action.type === 'coords') {
      applyStudyAreaByCoords(action.coords);
      return;
    }
    if (action.type === 'feature') {
      applyStudyAreaFeature(
        action.info.feature,
        `Definida a partir de "${action.info.layerName}"`,
        'Área de Estudo substituída',
      );
    }
  };

  const handleUpdateStudyCircleRadius = (radiusMeters: number) => {
    const currentFeat = studyAreaLayer?.data.features[0];
    const circleInfo = extractStudyCircleInfo(currentFeat);
    if (!circleInfo) return;
    if (!Number.isFinite(radiusMeters) || radiusMeters < 10 || radiusMeters > 50000) {
      setStatus({
        busy: false,
        message: 'Raio inválido',
        error: 'Informe um raio entre 10 m e 50.000 m.',
      });
      return;
    }

    const prevCreatedAt =
      typeof currentFeat?.properties?.criado_em === 'string'
        ? currentFeat.properties.criado_em
        : undefined;
    const updatedCircle = createCirclePolygon(circleInfo.center, radiusMeters, 64, prevCreatedAt);
    applyStudyAreaFeature(
      updatedCircle,
      'Perímetro delimitado pelo usuário',
      `Raio atualizado para ${Math.round(radiusMeters)} m`,
    );
    const bbox = computeBbox({type: 'FeatureCollection', features: [updatedCircle]});
    if (bbox) {
      setFitBoundsTrigger({bbox, nonce: Date.now()});
    }
  };

  const handleCreateBufferFromFeature = (info: SelectedFeatureInfo, radiusMeters: number) => {
    const buffered = createBufferFeature(info.feature, radiusMeters);
    if (!buffered) {
      setStatus({
        busy: false,
        message: 'Erro no buffer',
        error: 'Não foi possível gerar o buffer para a geometria selecionada.',
      });
      return;
    }

    const layerId = `layer-buffer-${Date.now()}`;
    const bufStyle: LayerStyle = {
      ...DEFAULT_LAYER_STYLE,
      fillColor: '#d97706',
      strokeColor: '#b45309',
      strokeWidth: 2,
      opacity: 0.25,
      extrude3D: false,
    };

    const newLayer: GeoLayer = {
      id: layerId,
      name: `Buffer ${radiusMeters} m`,
      kind: 'vector',
      groupId: 'grp-study',
      visible: true,
      isConnected: true,
      data: {type: 'FeatureCollection', features: [buffered]},
      style: bufStyle,
      defaultStyle: {...bufStyle},
      filter: {enabled: false, field: '', operator: '=', value: ''},
      metadata: {
        sourceName: `Geoprocessamento Turf.js (Buffer ${radiusMeters} m)`,
        loadedAt: new Date().toISOString(),
        originalCrs: 'EPSG:4326',
        serviceType: 'user-draw',
      },
    };

    mutateProject((prev) => ({
      ...prev,
      layers: [newLayer, ...prev.layers],
    }));
    setSelectedLayerId(layerId);
    setStatus({busy: false, message: `Buffer de ${radiusMeters} m gerado`, error: null});
  };

  // Importação de arquivos vetoriais
  const handleImportFiles = async (files: FileList) => {
    for (const file of Array.from(files)) {
      const res = await importVectorFile(file);

      if (targetMunicipalSlotId) {
        mutateProject((prev) => ({
          ...prev,
          layers: prev.layers.map((l) =>
            l.id === targetMunicipalSlotId
              ? {
                  ...l,
                  visible: true,
                  isConnected: true,
                  data: res.data,
                  metadata: {
                    ...l.metadata,
                    sourceName: `Arquivo local: ${file.name} (${res.format.toUpperCase()})`,
                    sourceOrigin: 'local-file',
                    loadedAt: new Date().toISOString(),
                    originalCrs: 'EPSG:4326',
                    serviceType: res.format,
                  },
                }
              : l,
          ),
        }));
        const bbox = computeBbox(res.data);
        if (bbox) setFitBoundsTrigger({bbox, nonce: Date.now()});
        setSelectedLayerId(targetMunicipalSlotId);
        setTargetMunicipalSlotId(null);
        setStatus({
          busy: false,
          message: `Camada municipal conectada (${res.data.features.length} feições)`,
          error: null,
        });
        return;
      }

      const newId = `layer-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const impStyle: LayerStyle = {
        ...DEFAULT_LAYER_STYLE,
        defaultFloorHeight: project.settings.defaultFloorHeight,
      };
      const newLayer: GeoLayer = {
        id: newId,
        name: res.name,
        kind: 'vector',
        groupId: 'grp-osm',
        visible: true,
        isConnected: true,
        data: res.data,
        style: impStyle,
        defaultStyle: {...impStyle},
        filter: {enabled: false, field: '', operator: '=', value: ''},
        metadata: {
          sourceName: `Arquivo ${file.name} (${res.format.toUpperCase()})`,
          sourceOrigin: 'local-file',
          loadedAt: new Date().toISOString(),
          originalCrs: 'EPSG:4326',
          serviceType: res.format,
        },
      };

      mutateProject((prev) => ({
        ...prev,
        layers: [newLayer, ...prev.layers],
      }));
      setSelectedLayerId(newId);

      const bbox = computeBbox(res.data);
      if (bbox) {
        setFitBoundsTrigger({bbox, nonce: Date.now()});
      }
      setStatus({
        busy: false,
        message: `${res.name}: ${res.data.features.length} feições carregadas`,
        error: res.warnings[0] ?? null,
      });
    }
  };

  // Carregar dados reais do OpenStreetMap via Overpass API
  const handleLoadOsmData = async (
    categories: OsmCategory[],
    scope: 'study-area' | 'viewport',
  ) => {
    let bbox: [number, number, number, number] | null = null;

    if (scope === 'study-area' && project.studyAreaLayerId) {
      const studyLyr = project.layers.find((l) => l.id === project.studyAreaLayerId);
      if (studyLyr) {
        bbox = computeBbox(studyLyr.data);
      }
    }

    if (!bbox && mapInstanceRef.current) {
      const b = mapInstanceRef.current.getBounds();
      bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    }

    if (!bbox) {
      setStatus({
        busy: false,
        message: 'Área indefinida',
        error: 'Não foi possível determinar a extensão geográfica para consulta.',
      });
      return;
    }

    setStatus({
      busy: true,
      message: 'Consultando OpenStreetMap (Overpass API)...',
      error: null,
    });

    try {
      const newLayers: GeoLayer[] = [];
      let totalLoaded = 0;

      for (let i = 0; i < categories.length; i++) {
        const cat = categories[i];
        const cfg = OSM_CATEGORY_CONFIG[cat];
        setStatus({
          busy: true,
          message: `Carregando ${cfg.label} (${i + 1}/${categories.length})...`,
          error: null,
        });
        const fc = await fetchOsmCategoryInBbox(bbox, cat, project.settings.overpassEndpoint);
        totalLoaded += fc.features.length;

        const style: LayerStyle = {
          ...DEFAULT_LAYER_STYLE,
          fillColor: cfg.fillColor,
          strokeColor: cfg.strokeColor,
          opacity: cfg.opacity,
          extrude3D: cfg.extrude3D,
          defaultFloorHeight: project.settings.defaultFloorHeight,
        };

        newLayers.push({
          id: `layer-osm-${cat}-${Date.now()}`,
          name: cfg.label,
          kind: 'vector',
          groupId: 'grp-osm',
          visible: true,
          isConnected: true,
          data: fc,
          style,
          defaultStyle: {...style},
          filter: {enabled: false, field: '', operator: '=', value: ''},
          metadata: {
            sourceName: 'OpenStreetMap via Overpass API',
            sourceOrigin: 'osm',
            loadedAt: new Date().toISOString(),
            originalCrs: 'EPSG:4326',
            license: 'ODbL (OpenStreetMap contributors)',
            serviceType: 'osm-overpass',
            queriedBbox: [...bbox] as [number, number, number, number],
          },
        });
      }

      mutateProject((prev) => ({
        ...prev,
        layers: [...newLayers, ...prev.layers],
      }));

      if (newLayers[0]) {
        setSelectedLayerId(newLayers[0].id);
      }

      setStatus({
        busy: false,
        message: `${totalLoaded} feições reais carregadas do OpenStreetMap`,
        error: null,
      });
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Falha na consulta OSM',
        error: err instanceof Error ? err.message : 'Erro ao consultar Overpass API.',
      });
      throw err;
    }
  };

  // Resolver BBOX e polígono de recorte da área ativa
  const resolveScopeBounds = (scope: 'study-area' | 'viewport'): {
    bbox: [number, number, number, number] | null;
    studyFeature: Feature<Polygon | MultiPolygon> | null;
  } => {
    let bbox: [number, number, number, number] | null = null;
    let studyFeature: Feature<Polygon | MultiPolygon> | null = null;

    if (scope === 'study-area' && project.studyAreaLayerId) {
      const studyLyr = project.layers.find((l) => l.id === project.studyAreaLayerId);
      const feat = studyLyr?.data.features[0];
      if (feat && (feat.geometry.type === 'Polygon' || feat.geometry.type === 'MultiPolygon')) {
        studyFeature = feat as Feature<Polygon | MultiPolygon>;
        bbox = computeBbox(studyLyr.data);
      }
    }

    if (!bbox && mapInstanceRef.current) {
      const b = mapInstanceRef.current.getBounds();
      bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    }

    return {bbox, studyFeature};
  };

  const buildPmvGeoLayer = (
    serviceId: 'DadosAbertos' | 'HubGeoweb',
    layerId: number,
    label: string,
    res: Awaited<ReturnType<typeof queryArcGisLayerWithPagination>>,
    queriedBbox?: [number, number, number, number],
  ): GeoLayer => {
    const catDef = VITORIA_INITIAL_CATALOG.find(
      (c) => c.serviceId === serviceId && c.layerId === layerId,
    );
    const fillColor = catDef?.color ?? '#0284c7';
    const isBuilding = catDef?.domainRole === 'buildings' || /edifica/i.test(label);
    const isLine = /LineString/i.test(res.layerMeta.geometryType);
    const isPoint = /Point/i.test(res.layerMeta.geometryType);
    const baseStyle: LayerStyle = {
      ...DEFAULT_LAYER_STYLE,
      fillColor,
      strokeColor: fillColor,
      strokeWidth: isLine ? 2.2 : 1.3,
      pointRadius: isPoint ? 5 : 6,
      opacity: isBuilding ? 0.78 : 0.68,
      extrude3D: Boolean(catDef?.extrude3D),
      defaultFloorHeight: project.settings.defaultFloorHeight,
    };

    const resolvedMetaStyle = buildArcGisZoningStyleAndMeta(res, baseStyle, {
      serviceId,
      layerId,
      isBuilding: Boolean(isBuilding || catDef?.extrude3D),
      isLine,
      isPoint,
    });
    const style = resolvedMetaStyle.style;

    const fieldAliases: Record<string, string> = {};
    for (const fld of res.layerMeta.fields ?? []) {
      if (fld.name && fld.alias && fld.alias !== fld.name) {
        fieldAliases[fld.name] = fld.alias;
      }
    }

    const id = `layer-pmv-${serviceId.toLowerCase()}-${layerId}`;
    return {
      id,
      name: label,
      kind: 'vector',
      groupId: 'grp-pmv',
      visible: true,
      isConnected: true,
      data: res.data,
      style,
      defaultStyle: {...style},
      filter: {enabled: false, field: '', operator: '=', value: ''},
      metadata: {
        sourceName: `Prefeitura de Vitória — ${serviceId} (ID ${layerId})`,
        sourceOrigin: 'vitoria-pmv',
        serviceId,
        arcgisLayerId: layerId,
        loadedAt: res.queriedAt,
        originalCrs: res.reprojectedFromCrs ? `${res.reprojectedFromCrs} → EPSG:4326` : 'EPSG:4326',
        license: 'Dados Abertos PMV',
        serviceUrl: `${res.layerMeta.serviceUrl}/${layerId}`,
        serviceType: 'arcgis-rest',
        fetchedCount: res.clippedCount,
        truncatedByLimit: res.truncatedByLimit,
        queriedBbox: queriedBbox ? ([...queriedBbox] as [number, number, number, number]) : undefined,
        ...(Object.keys(fieldAliases).length > 0 ? {fieldAliases} : {}),
        ...(resolvedMetaStyle.serviceDescription
          ? {serviceDescription: resolvedMetaStyle.serviceDescription}
          : {}),
        ...(resolvedMetaStyle.disclaimerNote
          ? {disclaimerNote: resolvedMetaStyle.disclaimerNote}
          : {}),
        ...(resolvedMetaStyle.zoningYearsDetected
          ? {zoningYearsDetected: resolvedMetaStyle.zoningYearsDetected}
          : {}),
      },
    };
  };

  const upsertProjectLayers = (incoming: GeoLayer[]) => {
    if (incoming.length === 0) return;
    mutateProject((prev) => {
      const hasPmvGroup = prev.groups.some((g) => g.id === 'grp-pmv');
      const nextGroups = hasPmvGroup
        ? prev.groups
        : [{id: 'grp-pmv', name: 'Prefeitura de Vitória (Oficial)', collapsed: false}, ...prev.groups];

      const incomingPmvIds = new Set(
        incoming
          .filter((l) => l.metadata.sourceOrigin === 'vitoria-pmv')
          .map((l) => l.id),
      );
      const filteredExisting = prev.layers.filter((l) => !incomingPmvIds.has(l.id));
      return {
        ...prev,
        groups: nextGroups,
        layers: [...incoming, ...filteredExisting],
      };
    });
    setSelectedLayerId(incoming[0].id);
  };

  const handleCancelDataLoad = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setDataLoadProgress({
      active: false,
      currentLayer: 'Consulta cancelada',
      fetchedCount: 0,
      totalCount: null,
      completedSteps: 0,
      totalSteps: 0,
      error: 'Consulta cancelada pelo usuário.',
    });
    setStatus({busy: false, message: 'Consulta cancelada pelo usuário', error: null});
  };

  // Carregar camada individual da Prefeitura de Vitória (via aba Fontes)
  const handleLoadVitoriaSingleLayer = async (
    serviceId: 'DadosAbertos' | 'HubGeoweb',
    layerId: number,
    label: string,
    scope: 'study-area' | 'viewport',
  ) => {
    const {bbox, studyFeature} = resolveScopeBounds(scope);
    if (!bbox) {
      throw new Error('Não foi possível determinar a extensão geográfica para consulta.');
    }

    const ds = project.settings.dataSources ?? DEFAULT_DATA_SOURCES;
    const serviceUrl =
      serviceId === 'DadosAbertos'
        ? ds.vitoriaDadosAbertosUrl || VITORIA_OFFICIAL_SERVICES.DadosAbertos.url
        : ds.vitoriaHubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStatus({busy: true, message: `Consultando ${label}...`, error: null});

    try {
      const res = await queryArcGisLayerWithPagination({
        serviceUrl,
        serviceId,
        layerId,
        bbox,
        studyFeature,
        signal: controller.signal,
        onProgress: (p) => {
          setStatus({
            busy: true,
            message: `${label}: ${p.fetchedCount}${p.totalCount !== null ? `/${p.totalCount}` : ''} feições (pág. ${p.page})`,
            error: null,
          });
        },
      });
      const layer = buildPmvGeoLayer(serviceId, layerId, label, res, bbox);
      upsertProjectLayers([layer]);
      setStatus({
        busy: false,
        message: `${label}: ${res.clippedCount} feições carregadas (${res.pagesFetched} pág.)`,
        error: null,
      });
    } catch (err) {
      const diag = classifyArcGisError(err, serviceUrl);
      setStatus({busy: false, message: 'Falha na consulta PMV', error: diag.message});
      throw new Error(diag.message);
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Conectar camada da Estrutura Municipal diretamente ao Serviço Oficial da Prefeitura de Vitória
  const handleConnectMunicipalOfficial = async (params: {
    slotId: string;
    serviceId: 'DadosAbertos' | 'HubGeoweb';
    layerId: number;
    layerName: string;
    onProgress: (p: ArcGisQueryProgress) => void;
  }) => {
    const scope: 'study-area' | 'viewport' = project.studyAreaLayerId ? 'study-area' : 'viewport';
    let {bbox, studyFeature} = resolveScopeBounds(scope);
    if (!bbox) {
      // Fallback para recorte urbano central de Vitória caso o mapa ainda não tenha bounds calculados
      bbox = [-40.325, -20.325, -40.300, -20.305];
    }

    const ds = project.settings.dataSources ?? DEFAULT_DATA_SOURCES;
    const serviceUrl =
      params.serviceId === 'DadosAbertos'
        ? ds.vitoriaDadosAbertosUrl || VITORIA_OFFICIAL_SERVICES.DadosAbertos.url
        : ds.vitoriaHubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStatus({
      busy: true,
      message: `Conectando ${params.layerName} ao serviço oficial (${params.serviceId})...`,
      error: null,
    });

    try {
      const res = await queryArcGisLayerWithPagination({
        serviceUrl,
        serviceId: params.serviceId,
        layerId: params.layerId,
        bbox,
        studyFeature,
        signal: controller.signal,
        onProgress: (p) => {
          params.onProgress(p);
          setStatus({
            busy: true,
            message: `${params.layerName}: ${p.fetchedCount}${p.totalCount !== null ? `/${p.totalCount}` : ''} feições (pág. ${p.page})`,
            error: null,
          });
        },
      });

      const isBuilding =
        params.slotId === 'mun-edificacoes' || /edifica/i.test(res.layerMeta.name);
      const isLine = /LineString|Polyline/i.test(res.layerMeta.geometryType);
      const isPoint = /Point/i.test(res.layerMeta.geometryType);

      const fieldAliases: Record<string, string> = {};
      for (const fld of res.layerMeta.fields ?? []) {
        if (fld.name && fld.alias && fld.alias !== fld.name) {
          fieldAliases[fld.name] = fld.alias;
        }
      }

      mutateProject((prev) => ({
        ...prev,
        groups: prev.groups.map((g) =>
          g.id === 'grp-municipal' ? {...g, collapsed: false} : g,
        ),
        layers: prev.layers.map((l) => {
          if (l.id !== params.slotId) return l;
          const resolvedMetaStyle = buildArcGisZoningStyleAndMeta(res, l.style, {
            slotId: params.slotId,
            serviceId: params.serviceId,
            layerId: params.layerId,
            isBuilding,
            isLine,
            isPoint,
          });
          return {
            ...l,
            visible: true,
            isConnected: true,
            data: res.data,
            style: resolvedMetaStyle.style,
            defaultStyle: {...resolvedMetaStyle.style},
            metadata: {
              ...l.metadata,
              sourceName: `Prefeitura de Vitória — ${params.serviceId} (ID ${params.layerId}: ${res.layerMeta.name})`,
              sourceOrigin: 'vitoria-pmv',
              serviceId: params.serviceId,
              arcgisLayerId: params.layerId,
              loadedAt: res.queriedAt,
              originalCrs: res.reprojectedFromCrs
                ? `${res.reprojectedFromCrs} → EPSG:4326`
                : 'EPSG:4326',
              license: 'Dados Abertos PMV',
              serviceUrl: `${res.layerMeta.serviceUrl}/${params.layerId}`,
              serviceType: 'arcgis-rest',
              fetchedCount: res.clippedCount,
              truncatedByLimit: res.truncatedByLimit,
              queriedBbox: [...bbox] as [number, number, number, number],
              ...(Object.keys(fieldAliases).length > 0 ? {fieldAliases} : {}),
              ...(resolvedMetaStyle.serviceDescription
                ? {serviceDescription: resolvedMetaStyle.serviceDescription}
                : {}),
              ...(resolvedMetaStyle.disclaimerNote
                ? {disclaimerNote: resolvedMetaStyle.disclaimerNote}
                : {}),
              ...(resolvedMetaStyle.zoningYearsDetected
                ? {zoningYearsDetected: resolvedMetaStyle.zoningYearsDetected}
                : {}),
            },
          };
        }),
      }));

      setSelectedLayerId(params.slotId);
      setTargetMunicipalSlotId(null);

      if (res.data.features.length > 0 && !studyFeature) {
        const layerBbox = computeBbox(res.data);
        if (layerBbox) setFitBoundsTrigger({bbox: layerBbox, nonce: Date.now()});
      }

      if (studyFeature) {
        setRightOpen(true);
        setRightTab('area');
      }

      setStatus({
        busy: false,
        message: `${res.layerMeta.name}: ${res.clippedCount} feições oficiais carregadas (${res.pagesFetched} pág.)`,
        error: null,
      });
    } catch (err) {
      const diag = classifyArcGisError(err, serviceUrl);
      setStatus({busy: false, message: 'Falha ao conectar camada municipal', error: diag.message});
      throw new Error(diag.message);
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Carregamento simultâneo Multi-Fonte na Área (PMV Vitória + OpenStreetMap)
  const handleLoadMultiSourceArea = async (params: {
    mode: AreaLoadSourceMode;
    pmvLayers: Array<{
      serviceId: 'DadosAbertos' | 'HubGeoweb';
      layerId: number;
      label: string;
    }>;
    osmCategories: OsmCategory[];
    scope: 'study-area' | 'viewport';
  }) => {
    const {bbox, studyFeature} = resolveScopeBounds(params.scope);
    if (!bbox) {
      setStatus({
        busy: false,
        message: 'Área indefinida',
        error: 'Não foi possível determinar a extensão geográfica para consulta.',
      });
      return;
    }

    const ds = project.settings.dataSources ?? DEFAULT_DATA_SOURCES;
    const runPmv =
      ds.vitoriaEnabled &&
      (params.mode === 'pmv-only' || params.mode === 'both' || params.mode === 'custom') &&
      params.pmvLayers.length > 0;
    const runOsm =
      ds.osmEnabled &&
      (params.mode === 'osm-only' || params.mode === 'both' || params.mode === 'custom') &&
      params.osmCategories.length > 0;

    const totalSteps = (runPmv ? params.pmvLayers.length : 0) + (runOsm ? params.osmCategories.length : 0);
    if (totalSteps === 0) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let completedSteps = 0;
    const errors: string[] = [];
    const collectedLayers: GeoLayer[] = [];

    setDataLoadProgress({
      active: true,
      currentLayer: 'Iniciando consultas...',
      fetchedCount: 0,
      totalCount: null,
      completedSteps: 0,
      totalSteps,
      error: null,
    });
    setStatus({busy: true, message: 'Carregando dados da área...', error: null});

    try {
      // 1. Consultas oficiais da Prefeitura de Vitória (concorrência controlada = 2)
      if (runPmv) {
        const pmvTasks = params.pmvLayers.map((target) => async () => {
          if (controller.signal.aborted) return;
          const serviceUrl =
            target.serviceId === 'DadosAbertos'
              ? ds.vitoriaDadosAbertosUrl || VITORIA_OFFICIAL_SERVICES.DadosAbertos.url
              : ds.vitoriaHubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;
          try {
            setDataLoadProgress((prev) =>
              prev
                ? {
                    ...prev,
                    currentLayer: target.label,
                    fetchedCount: 0,
                    totalCount: null,
                  }
                : null,
            );
            const res = await queryArcGisLayerWithPagination({
              serviceUrl,
              serviceId: target.serviceId,
              layerId: target.layerId,
              bbox,
              studyFeature,
              signal: controller.signal,
              onProgress: (p) => {
                setDataLoadProgress((prev) =>
                  prev
                    ? {
                        ...prev,
                        currentLayer: target.label,
                        fetchedCount: p.fetchedCount,
                        totalCount: p.totalCount,
                      }
                    : null,
                );
              },
            });
            collectedLayers.push(
              buildPmvGeoLayer(target.serviceId, target.layerId, target.label, res, bbox),
            );
          } catch (err) {
            if (isAbortError(err)) throw err;
            const diag = classifyArcGisError(err, serviceUrl);
            errors.push(`${target.label}: ${diag.message}`);
          } finally {
            completedSteps += 1;
            setDataLoadProgress((prev) =>
              prev ? {...prev, completedSteps} : null,
            );
          }
        });

        await runWithConcurrency(pmvTasks, 2);
      }

      // 2. Consultas OpenStreetMap (Overpass API)
      if (runOsm && !controller.signal.aborted) {
        for (const cat of params.osmCategories) {
          if (controller.signal.aborted) break;
          const cfg = OSM_CATEGORY_CONFIG[cat];
          setDataLoadProgress((prev) =>
            prev
              ? {
                  ...prev,
                  currentLayer: cfg.label,
                  fetchedCount: 0,
                  totalCount: null,
                }
              : null,
          );
          try {
            const fc = await fetchOsmCategoryInBbox(bbox, cat, project.settings.overpassEndpoint);
            const style: LayerStyle = {
              ...DEFAULT_LAYER_STYLE,
              fillColor: cfg.fillColor,
              strokeColor: cfg.strokeColor,
              opacity: cfg.opacity,
              extrude3D: cfg.extrude3D,
              defaultFloorHeight: project.settings.defaultFloorHeight,
            };
            collectedLayers.push({
              id: `layer-osm-${cat}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              name: cfg.label,
              kind: 'vector',
              groupId: 'grp-osm',
              visible: true,
              isConnected: true,
              data: fc,
              style,
              defaultStyle: {...style},
              filter: {enabled: false, field: '', operator: '=', value: ''},
              metadata: {
                sourceName: 'OpenStreetMap via Overpass API',
                sourceOrigin: 'osm',
                loadedAt: new Date().toISOString(),
                originalCrs: 'EPSG:4326',
                license: 'ODbL (OpenStreetMap contributors)',
                serviceType: 'osm-overpass',
                fetchedCount: fc.features.length,
                queriedBbox: [...bbox] as [number, number, number, number],
              },
            });
          } catch (err) {
            if (isAbortError(err)) throw err;
            errors.push(
              `${cfg.label}: ${err instanceof Error ? err.message : 'Falha na consulta Overpass.'}`,
            );
          } finally {
            completedSteps += 1;
            setDataLoadProgress((prev) =>
              prev ? {...prev, completedSteps} : null,
            );
          }
        }
      }

      if (collectedLayers.length > 0) {
        upsertProjectLayers(collectedLayers);
      }

      const totalFeatures = collectedLayers.reduce(
        (acc, l) => acc + l.data.features.length,
        0,
      );
      const errSummary = errors.length > 0 ? errors.join(' | ') : null;

      setDataLoadProgress({
        active: false,
        currentLayer: 'Concluído',
        fetchedCount: totalFeatures,
        totalCount: totalFeatures,
        completedSteps: totalSteps,
        totalSteps,
        error: errSummary,
      });
      setStatus({
        busy: false,
        message: `${collectedLayers.length} camadas (${totalFeatures} feições) carregadas na área`,
        error: errSummary,
      });
    } catch (err) {
      if (isAbortError(err)) {
        if (collectedLayers.length > 0) {
          upsertProjectLayers(collectedLayers);
        }
        return;
      }
      const msg = err instanceof Error ? err.message : 'Falha no carregamento multi-fonte.';
      setDataLoadProgress((prev) => (prev ? {...prev, active: false, error: msg} : null));
      setStatus({busy: false, message: 'Erro no carregamento', error: msg});
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Conectar serviço externo OGC / ArcGIS
  const handleConnectExternalService = async (params: {
    name: string;
    serviceType: 'geojson' | 'wfs' | 'wms' | 'arcgis-rest';
    url: string;
    wmsLayers?: string;
  }) => {
    if (params.serviceType === 'wms') {
      if (!params.wmsLayers) {
        throw new Error('Informe o nome da camada (parâmetro LAYERS) do serviço WMS.');
      }
      const tileUrl = buildWmsTileUrlTemplate(params.url, params.wmsLayers);
      const wmsStyle: LayerStyle = {
        ...DEFAULT_LAYER_STYLE,
        opacity: 0.75,
        extrude3D: false,
      };
      const newLayer: GeoLayer = {
        id: `layer-wms-${Date.now()}`,
        name: params.name,
        kind: 'wms',
        groupId: 'grp-osm',
        visible: true,
        isConnected: true,
        data: {type: 'FeatureCollection', features: []},
        style: wmsStyle,
        defaultStyle: {...wmsStyle},
        filter: {enabled: false, field: '', operator: '=', value: ''},
        metadata: {
          sourceName: `Serviço OGC WMS (${params.wmsLayers})`,
          sourceOrigin: 'external-service',
          loadedAt: new Date().toISOString(),
          originalCrs: 'EPSG:3857',
          serviceUrl: tileUrl,
          serviceType: 'wms',
          wmsLayers: params.wmsLayers,
        },
      };
      mutateProject((prev) => ({...prev, layers: [newLayer, ...prev.layers]}));
      setSelectedLayerId(newLayer.id);
      setStatus({busy: false, message: `Camada WMS "${params.name}" adicionada`, error: null});
      return;
    }

    setStatus({busy: true, message: `Consultando ${params.name}...`, error: null});
    try {
      const {data, resolvedUrl} = await fetchExternalGeoJson(params.url, params.serviceType);
      const style: LayerStyle = {
        ...DEFAULT_LAYER_STYLE,
        fillColor: '#4f46e5',
        strokeColor: '#3730a3',
        defaultFloorHeight: project.settings.defaultFloorHeight,
      };
      const newLayer: GeoLayer = {
        id: `layer-svc-${Date.now()}`,
        name: params.name,
        kind: 'vector',
        groupId: 'grp-osm',
        visible: true,
        isConnected: true,
        data,
        style,
        defaultStyle: {...style},
        filter: {enabled: false, field: '', operator: '=', value: ''},
        metadata: {
          sourceName: `Serviço externo (${params.serviceType.toUpperCase()})`,
          sourceOrigin: 'external-service',
          loadedAt: new Date().toISOString(),
          originalCrs: 'EPSG:4326',
          serviceUrl: resolvedUrl,
          serviceType: params.serviceType,
        },
      };
      mutateProject((prev) => ({...prev, layers: [newLayer, ...prev.layers]}));
      setSelectedLayerId(newLayer.id);
      const bbox = computeBbox(data);
      if (bbox) setFitBoundsTrigger({bbox, nonce: Date.now()});
      setStatus({
        busy: false,
        message: `${params.name}: ${data.features.length} feições carregadas`,
        error: null,
      });
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Erro ao conectar serviço',
        error: err instanceof Error ? err.message : 'Falha na requisição ao serviço GIS.',
      });
      throw err;
    }
  };

  // Consulta de altitude unificada via gerenciador central (MDT nativo prioritário, sem fallback silencioso)
  const handleQueryElevation = useCallback(
    async (lng: number, lat: number, forceGlobalFallback = false) => {
      elevationAbortRef.current?.abort();
      const controller = new AbortController();
      elevationAbortRef.current = controller;

      const selectedMdtLayer = localMdtLayers.find((l) => l.useAsTerrain3d) ?? null;
      const activeMdtDataset = selectedMdtLayer
        ? getLocalMdtDataset(selectedMdtLayer.id) ?? null
        : null;

      setStatus({
        busy: true,
        message:
          activeMdtDataset && !forceGlobalFallback
            ? `Consultando célula nativa do MDT (${activeMdtDataset.metadata.fileName})...`
            : 'Consultando altitude no DEM global...',
        error: null,
      });

      try {
        const sample = await queryCentralElevationPoint(lng, lat, {
          activeMdtDataset,
          terrainSettings: activeTerrainSettings,
          forceGlobalFallback,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        setElevationSample(sample);
        setStatus({
          busy: false,
          message:
            sample.elevationMeters !== null
              ? `Altitude: ${sample.elevationMeters} m — ${sample.source}`
              : sample.error ?? 'Altitude indisponível neste ponto',
          error: sample.error ?? null,
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Erro ao consultar altitude.';
        setStatus({busy: false, message: 'Falha na consulta de altitude', error: msg});
      }
    },
    [activeTerrainSettings, localMdtLayers, localMdtRevision],
  );

  const handleQueryElevationGlobalFallback = useCallback(
    (lng: number, lat: number) => {
      void handleQueryElevation(lng, lat, true);
    },
    [handleQueryElevation],
  );

  const handleUpdateTerrainSettings = useCallback(
    (patch: Partial<Terrain3DSettings>) => {
      mutateProject((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          terrain3d: {
            ...DEFAULT_TERRAIN_SETTINGS,
            ...(prev.settings.terrain3d ?? {}),
            ...patch,
          },
        },
      }));
    },
    [mutateProject],
  );

  const handleActivateTerrain3D = () => {
    if (!activeDemSource) {
      setStatus({
        busy: false,
        message: 'Terreno 3D indisponível',
        error: 'Nenhuma fonte DEM/MDT ativa para o modo de prioridade configurado.',
      });
      return;
    }
    mutateProject((prev) => ({
      ...prev,
      viewMode: prev.viewMode === '2D' ? '3D' : prev.viewMode,
      settings: {
        ...prev.settings,
        terrain3d: {
          ...DEFAULT_TERRAIN_SETTINGS,
          ...(prev.settings.terrain3d ?? {}),
          enabled: true,
        },
      },
    }));
    setStatus({
      busy: false,
      message: `Relevo 3D ativado (${activeDemSource.name} · exagero visual ${activeTerrainSettings.exaggeration.toFixed(1)}x)`,
      error: null,
    });
  };

  const handleDeactivateTerrain3D = () => {
    handleUpdateTerrainSettings({enabled: false});
    setStatus({
      busy: false,
      message: 'Relevo 3D desativado no mapa',
      error: null,
    });
  };

  const handleFocusFonteGrande = () => {
    mutateProject((prev) => ({
      ...prev,
      viewMode: prev.viewMode === '2D' ? '3D' : prev.viewMode,
    }));
    setFlyToTrigger({
      lng: FONTE_GRANDE_CAMERA.lng,
      lat: FONTE_GRANDE_CAMERA.lat,
      zoom: FONTE_GRANDE_CAMERA.zoom,
      pitch: FONTE_GRANDE_CAMERA.pitch,
      bearing: FONTE_GRANDE_CAMERA.bearing,
      nonce: Date.now(),
    });
    setStatus({
      busy: false,
      message: 'Câmera enquadrada no Maciço Central / Morro da Fonte Grande (Vitória–ES)',
      error: null,
    });
  };

  const runProfileGeneration = useCallback(
    async (coordinates: [number, number][], intervalMeters: number) => {
      if (coordinates.length < 2) return;
      profileAbortRef.current?.abort();
      const controller = new AbortController();
      profileAbortRef.current = controller;

      setRightOpen(true);
      setRightTab('terrain');
      setProfileLoading(true);
      setProfileProgressPct(0);
      setProfileError(null);
      setProfileHoverSample(null);
      setProfileSelectedSample(null);
      setStatus({
        busy: true,
        message: 'Amostrando perfil topográfico no DEM...',
        error: null,
      });

      try {
        const result = await generateTopographicProfile({
          coordinates,
          sampleIntervalMeters: intervalMeters,
          terrainSettings: activeTerrainSettings,
          layers: project.layers,
          demOptions: {signal: controller.signal},
          onProgress: (pct) => setProfileProgressPct(pct),
        });
        if (controller.signal.aborted) return;
        setTopographicProfile(result);
        setToolMode('select');
        setStatus({
          busy: false,
          message: result.statusMessage,
          error: result.elevationStatus === 'unavailable' ? result.statusMessage : null,
        });
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Falha ao amostrar altitudes reais para o perfil topográfico.';
        setProfileError(msg);
        setStatus({busy: false, message: 'Erro ao gerar perfil topográfico', error: msg});
      } finally {
        if (profileAbortRef.current === controller) {
          profileAbortRef.current = null;
        }
        setProfileLoading(false);
      }
    },
    [activeTerrainSettings, project.layers],
  );

  const handleFinishProfileLine = useCallback(
    (coordinates: [number, number][]) => {
      void runProfileGeneration(coordinates, profileSampleIntervalMeters);
    },
    [profileSampleIntervalMeters, runProfileGeneration],
  );

  const handleRecalculateProfile = () => {
    if (!topographicProfile || topographicProfile.coordinates.length < 2) return;
    void runProfileGeneration(topographicProfile.coordinates, profileSampleIntervalMeters);
  };

  const handleRemoveProfile = () => {
    profileAbortRef.current?.abort();
    profileAbortRef.current = null;
    setTopographicProfile(null);
    setProfileLoading(false);
    setProfileProgressPct(0);
    setProfileError(null);
    setProfileHoverSample(null);
    setProfileSelectedSample(null);
    if (toolMode === 'draw-profile') {
      setToolMode('select');
    }
    setStatus({
      busy: false,
      message: 'Perfil topográfico removido (Área de Estudo e camadas preservadas)',
      error: null,
    });
  };

  const handleExportProfileCsv = () => {
    if (!topographicProfile) return;
    exportTopographicProfileCsv(topographicProfile, project.name);
    setStatus({busy: false, message: 'Perfil topográfico exportado em CSV', error: null});
  };

  const handleExportProfileGeoJson = () => {
    if (!topographicProfile) return;
    exportTopographicProfileGeoJson(topographicProfile, project.name);
    setStatus({busy: false, message: 'Perfil topográfico exportado em GeoJSON', error: null});
  };

  const handleExportProfileSvg = () => {
    if (!topographicProfile) return;
    exportTopographicProfileSvg(topographicProfile, project.name);
    setStatus({busy: false, message: 'Gráfico do perfil exportado em SVG', error: null});
  };

  const handleExportProfilePng = () => {
    if (!topographicProfile) return;
    void exportTopographicProfilePng(topographicProfile, project.name)
      .then(() => {
        setStatus({busy: false, message: 'Gráfico do perfil exportado em PNG', error: null});
      })
      .catch((err) => {
        setStatus({
          busy: false,
          message: 'Erro ao exportar PNG do perfil',
          error: err instanceof Error ? err.message : 'Falha na rasterização PNG.',
        });
      });
  };

  const handleExportProfileReport = () => {
    if (!topographicProfile) return;
    exportTopographicProfileReport(topographicProfile, project.name);
    setStatus({busy: false, message: 'Relatório altimétrico exportado (.txt)', error: null});
  };

  // Fase 6: Análise Solar, Trajetória do Sol e Sombras 3D
  const handleUpdateSolarSettings = useCallback(
    (patch: Partial<SolarAnalysisSettings>) => {
      mutateProject((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          solar: {
            ...DEFAULT_SOLAR_SETTINGS,
            ...(prev.settings.solar ?? {}),
            ...patch,
          },
        },
      }));
    },
    [mutateProject],
  );

  useEffect(() => {
    if (!activeSolarSettings.enabled || !activeSolarSettings.animating) return;

    let last = performance.now();
    let accum = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      const dtSec = Math.min(0.25, (now - last) / 1000);
      last = now;
      accum +=
        dtSec *
        activeSolarSettings.animationSpeedMinPerSec *
        activeSolarSettings.animationDirection;
      if (Math.abs(accum) >= 1) {
        const step = Math.trunc(accum);
        accum -= step;
        setProject((prev) => {
          const cur = {
            ...DEFAULT_SOLAR_SETTINGS,
            ...(prev.settings.solar ?? {}),
          };
          const nextMin = (((cur.timeMinutes + step) % 1440) + 1440) % 1440;
          return {
            ...prev,
            settings: {
              ...prev.settings,
              solar: {
                ...cur,
                timeMinutes: nextMin,
              },
            },
          };
        });
      }
    }, 60);

    return () => window.clearInterval(id);
  }, [
    activeSolarSettings.enabled,
    activeSolarSettings.animating,
    activeSolarSettings.animationSpeedMinPerSec,
    activeSolarSettings.animationDirection,
  ]);

  const handleActivateSolar = () => {
    setRightOpen(true);
    setRightTab('solar');
    handleUpdateSolarSettings({enabled: true});
    setStatus({
      busy: false,
      message: `Análise solar ativada (${activeSolarSettings.dateStr} · ${solarPosition.localTimeStr} · ${activeSolarSettings.timeZone})`,
      error: null,
    });
  };

  const handleDeactivateSolar = () => {
    handleUpdateSolarSettings({enabled: false, animating: false});
    setStatus({
      busy: false,
      message: 'Análise solar desativada (iluminação cartográfica padrão restaurada)',
      error: null,
    });
  };

  const handleSelectExplodedSolarMode = (mode: SolarExplodedMode) => {
    mutateProject((prev) => {
      const nextSolar: SolarAnalysisSettings = {
        ...DEFAULT_SOLAR_SETTINGS,
        ...(prev.settings.solar ?? {}),
        explodedSolarMode: mode,
      };
      const nextTerrain3d: Terrain3DSettings =
        mode === 'geographic'
          ? {
              ...DEFAULT_TERRAIN_SETTINGS,
              ...(prev.settings.terrain3d ?? {}),
              explodedTerrainVisible: true,
              explodedTerrainExaggeration: 1.0,
              explodedTerrainOffsetY: 0,
            }
          : {
              ...DEFAULT_TERRAIN_SETTINGS,
              ...(prev.settings.terrain3d ?? {}),
            };
      return {
        ...prev,
        settings: {
          ...prev.settings,
          solar: nextSolar,
          terrain3d: nextTerrain3d,
        },
      };
    });
    setStatus({
      busy: false,
      message:
        mode === 'geographic'
          ? 'Modo ANÁLISE GEOGRÁFICA selecionado (exagero 1,0x, sem separação vertical entre discos)'
          : 'Modo APRESENTAÇÃO EXPLODIDA selecionado (ilustrativo, não geográfico)',
      error: null,
    });
  };

  const handleExportSolarPng = () => {
    const map = mapInstanceRef.current;
    if (!map) {
      setStatus({
        busy: false,
        message: 'Exportação PNG solar indisponível',
        error: 'O canvas do mapa não está ativo no momento.',
      });
      return;
    }
    try {
      exportSolarScenePng(map.getCanvas(), {
        projectName: project.name,
        position: solarPosition,
        solarSettings: activeSolarSettings,
        activeDemSource,
        sceneLabel: project.viewMode === '3D' ? 'Mapa 3D Cartográfico' : 'Mapa 2D',
      });
      setStatus({
        busy: false,
        message: 'Cena da análise solar exportada em PNG',
        error: null,
      });
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Erro na exportação PNG solar',
        error: err instanceof Error ? err.message : 'Falha ao capturar a cena solar.',
      });
    }
  };

  const handleExportSolarCsv = () => {
    const table = computeSolarPositionsTable(
      activeSolarSettings,
      solarReferencePoint.lat,
      solarReferencePoint.lng,
      30,
    );
    exportSolarPositionsCsv({
      projectName: project.name,
      solarSettings: activeSolarSettings,
      activePosition: solarPosition,
      positionsTable: table,
      activeDemSource,
      referenceLabel: solarReferencePoint.label,
    });
    setStatus({
      busy: false,
      message: 'Tabela de posições solares do dia exportada em CSV',
      error: null,
    });
  };

  const handleExportSolarSvg = () => {
    exportSolarTrajectorySvg({
      projectName: project.name,
      solarSettings: activeSolarSettings,
      position: solarPosition,
      trajectory: solarDailyTrajectory,
      activeDemSource,
      referenceLabel: solarReferencePoint.label,
    });
    setStatus({
      busy: false,
      message: 'Diagrama solar vetorial exportado em SVG',
      error: null,
    });
  };

  // Fase 7: Análise de Visibilidade (Linha de Visada, Viewshed e Intervisibilidade)
  const handleUpdateVisibilitySettings = useCallback((patch: Partial<VisibilitySettings>) => {
    setVisibilitySettings((prev) => ({
      ...prev,
      ...patch,
    }));
  }, []);

  const handlePickLosObserver = useCallback((lng: number, lat: number) => {
    setVisibilitySettings((prev) => ({
      ...prev,
      activeTool: 'los',
      losParams: {
        ...prev.losParams,
        observer: [lng, lat],
      },
    }));
    setRightOpen(true);
    setRightTab('visibility');
    setVisibilityError(null);
    setStatus({
      busy: false,
      message: `Observador da Linha de Visada selecionado (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      error: null,
    });
  }, []);

  const handlePickLosTarget = useCallback((lng: number, lat: number) => {
    setVisibilitySettings((prev) => ({
      ...prev,
      activeTool: 'los',
      losParams: {
        ...prev.losParams,
        target: [lng, lat],
      },
    }));
    setRightOpen(true);
    setRightTab('visibility');
    setVisibilityError(null);
    setStatus({
      busy: false,
      message: `Alvo da Linha de Visada selecionado (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      error: null,
    });
  }, []);

  const handlePickViewshedObserver = useCallback((lng: number, lat: number) => {
    setVisibilitySettings((prev) => ({
      ...prev,
      activeTool: 'viewshed',
      viewshedParams: {
        ...prev.viewshedParams,
        observer: [lng, lat],
      },
    }));
    setRightOpen(true);
    setRightTab('visibility');
    setVisibilityError(null);
    setStatus({
      busy: false,
      message: `Observador do Viewshed selecionado (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      error: null,
    });
  }, []);

  const handlePickIntervisibilityPoint = useCallback((lng: number, lat: number) => {
    let addedLabel = '';
    setVisibilitySettings((prev) => {
      const idx = prev.intervisPoints.length + 1;
      addedLabel = `P${idx}`;
      const nextPt: IntervisibilityPoint = {
        id: `iv-${Date.now()}-${idx}`,
        label: addedLabel,
        lng,
        lat,
        heightM: 1.7,
      };
      return {
        ...prev,
        activeTool: 'intervisibility',
        intervisPoints: [...prev.intervisPoints, nextPt],
      };
    });
    setRightOpen(true);
    setRightTab('visibility');
    setVisibilityError(null);
    setStatus({
      busy: false,
      message: `Ponto ${addedLabel || ''} adicionado à intervisibilidade (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      error: null,
    });
  }, []);

  const handleCancelVisibility = useCallback(() => {
    visibilityAbortRef.current?.abort();
    visibilityAbortRef.current = null;
    setVisibilityLoading(false);
    setVisibilityProgressStage(null);
    setVisibilityProgressPct(0);
    setStatus({
      busy: false,
      message: 'Cálculo de visibilidade cancelado pelo usuário',
      error: null,
    });
  }, []);

  const handleRunLineOfSight = async (overrideParams?: VisibilitySettings['losParams']) => {
    const params = overrideParams ?? visibilitySettings.losParams;
    visibilityAbortRef.current?.abort();
    const ctrl = new AbortController();
    visibilityAbortRef.current = ctrl;

    setVisibilityLoading(true);
    setVisibilityProgressStage('Consultando DEM para Linha de Visada...');
    setVisibilityProgressPct(10);
    setVisibilityError(null);
    setLosHoverSample(null);

    try {
      const result = await computeLineOfSight({
        params,
        terrainSettings: activeTerrainSettings,
        signal: ctrl.signal,
        onProgress: (pct) => {
          setVisibilityProgressPct(pct);
        },
      });
      if (ctrl.signal.aborted) return;
      setLosResult(result);
      setStatus({
        busy: false,
        message: `Linha de Visada concluída (${result.status === 'visible' ? 'Visível' : result.status === 'obstructed' ? 'Obstruída' : 'Indeterminada'} · ${result.horizontalDistanceMeters.toFixed(1)} m)`,
        error: null,
      });
    } catch (err) {
      if (isAbortError(err) || ctrl.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Falha ao calcular Linha de Visada.';
      setVisibilityError(msg);
      setStatus({
        busy: false,
        message: 'Erro na Linha de Visada',
        error: msg,
      });
    } finally {
      if (visibilityAbortRef.current === ctrl) {
        visibilityAbortRef.current = null;
        setVisibilityLoading(false);
        setVisibilityProgressStage(null);
        setVisibilityProgressPct(0);
      }
    }
  };

  const handleRunViewshed = async (overrideParams?: VisibilitySettings['viewshedParams']) => {
    const params = overrideParams ?? visibilitySettings.viewshedParams;
    visibilityAbortRef.current?.abort();
    const ctrl = new AbortController();
    visibilityAbortRef.current = ctrl;

    setVisibilityLoading(true);
    setVisibilityProgressStage('Preparando grade métrica do Viewshed...');
    setVisibilityProgressPct(2);
    setVisibilityError(null);

    try {
      const result = await computeViewshed({
        params,
        terrainSettings: activeTerrainSettings,
        signal: ctrl.signal,
        onProgress: (stageLabel, pct) => {
          setVisibilityProgressStage(stageLabel);
          setVisibilityProgressPct(pct);
        },
      });
      if (ctrl.signal.aborted) return;
      setViewshedResult(result);
      const pctText =
        result.stats.visibilityPercentOfEvaluated !== null
          ? `${result.stats.visibilityPercentOfEvaluated.toFixed(1)}% visível`
          : 'Sem área válida';
      setStatus({
        busy: false,
        message: `Viewshed concluído (raio ${result.radiusMeters} m · ${pctText})`,
        error: null,
      });
    } catch (err) {
      if (isAbortError(err) || ctrl.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Falha ao calcular Viewshed.';
      setVisibilityError(msg);
      setStatus({
        busy: false,
        message: 'Erro no Viewshed',
        error: msg,
      });
    } finally {
      if (visibilityAbortRef.current === ctrl) {
        visibilityAbortRef.current = null;
        setVisibilityLoading(false);
        setVisibilityProgressStage(null);
        setVisibilityProgressPct(0);
      }
    }
  };

  const handleRunIntervisibility = async (overridePoints?: IntervisibilityPoint[]) => {
    const points = overridePoints ?? visibilitySettings.intervisPoints;
    visibilityAbortRef.current?.abort();
    const ctrl = new AbortController();
    visibilityAbortRef.current = ctrl;

    setVisibilityLoading(true);
    setVisibilityProgressStage('Avaliando pares de intervisibilidade...');
    setVisibilityProgressPct(5);
    setVisibilityError(null);

    try {
      const result = await computeIntervisibility({
        points,
        maxDistanceMeters: visibilitySettings.losParams.maxDistanceMeters,
        samplingIntervalMeters: visibilitySettings.losParams.samplingIntervalMeters,
        earthCurvatureAndRefraction: visibilitySettings.losParams.earthCurvatureAndRefraction,
        refractionCoefficient: visibilitySettings.losParams.refractionCoefficient,
        clearanceToleranceMeters: visibilitySettings.losParams.clearanceToleranceMeters,
        terrainSettings: activeTerrainSettings,
        signal: ctrl.signal,
        onProgress: (pct) => {
          setVisibilityProgressPct(pct);
        },
      });
      if (ctrl.signal.aborted) return;
      setIntervisibilityResult(result);
      setStatus({
        busy: false,
        message: `Intervisibilidade concluída (${result.pairs.length} pares · ${result.visiblePairCount} visíveis)`,
        error: null,
      });
    } catch (err) {
      if (isAbortError(err) || ctrl.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Falha ao calcular intervisibilidade.';
      setVisibilityError(msg);
      setStatus({
        busy: false,
        message: 'Erro na Intervisibilidade',
        error: msg,
      });
    } finally {
      if (visibilityAbortRef.current === ctrl) {
        visibilityAbortRef.current = null;
        setVisibilityLoading(false);
        setVisibilityProgressStage(null);
        setVisibilityProgressPct(0);
      }
    }
  };

  const handleRemoveVisibilityLos = useCallback(() => {
    setLosResult(null);
    setLosHoverSample(null);
    setVisibilityError(null);
    setVisibilitySettings((prev) => ({
      ...prev,
      losParams: {
        ...prev.losParams,
        observer: null,
        target: null,
      },
    }));
    setStatus({
      busy: false,
      message: 'Linha de Visada removida (demais camadas e Área de Estudo preservadas)',
      error: null,
    });
  }, []);

  const handleRemoveVisibilityViewshed = useCallback(() => {
    setViewshedResult(null);
    setVisibilityError(null);
    setVisibilitySettings((prev) => ({
      ...prev,
      viewshedParams: {
        ...prev.viewshedParams,
        observer: null,
      },
    }));
    setStatus({
      busy: false,
      message: 'Viewshed removido (demais camadas e Área de Estudo preservadas)',
      error: null,
    });
  }, []);

  const handleRemoveAllVisibility = useCallback(() => {
    visibilityAbortRef.current?.abort();
    visibilityAbortRef.current = null;
    setVisibilityLoading(false);
    setVisibilityProgressStage(null);
    setVisibilityProgressPct(0);
    setVisibilityError(null);
    setLosResult(null);
    setLosHoverSample(null);
    setViewshedResult(null);
    setIntervisibilityResult(null);
    setVisibilitySettings((prev) => ({
      ...DEFAULT_VISIBILITY_SETTINGS,
      activeTool: prev.activeTool,
      losParams: {...DEFAULT_VISIBILITY_SETTINGS.losParams},
      viewshedParams: {...DEFAULT_VISIBILITY_SETTINGS.viewshedParams},
      intervisPoints: [],
    }));
    setToolMode((prev) =>
      prev === 'los-observer' ||
      prev === 'los-target' ||
      prev === 'viewshed-observer' ||
      prev === 'intervis-point'
        ? 'select'
        : prev,
    );
    setStatus({
      busy: false,
      message: 'Todas as análises de visibilidade foram removidas (demais dados preservados)',
      error: null,
    });
  }, []);

  const handleExportVisibilityGeoJson = () => {
    exportVisibilityGeoJson({
      projectName: project.name,
      losResult,
      viewshedResult,
      intervisibilityResult,
    });
    setStatus({
      busy: false,
      message: 'Análise de visibilidade exportada em GeoJSON',
      error: null,
    });
  };

  const handleExportVisibilityCsv = () => {
    exportVisibilityCsv({
      projectName: project.name,
      losResult,
      viewshedResult,
      intervisibilityResult,
    });
    setStatus({
      busy: false,
      message: 'Relatório numérico de visibilidade exportado em CSV',
      error: null,
    });
  };

  const handleExportVisibilityLosSvg = () => {
    if (!losResult) return;
    exportLosProfileSvg(losResult, project.name);
    setStatus({
      busy: false,
      message: 'Perfil da Linha de Visada exportado em SVG',
      error: null,
    });
  };

  const handleExportVisibilityPng = (canvasOverride?: HTMLCanvasElement) => {
    const canvas = canvasOverride ?? mapInstanceRef.current?.getCanvas() ?? null;
    if (!canvas) {
      setStatus({
        busy: false,
        message: 'Exportação PNG de visibilidade indisponível',
        error: 'O canvas da cena não está ativo no momento.',
      });
      return;
    }
    const parts: string[] = [];
    if (losResult) parts.push(`LOS ${losResult.horizontalDistanceMeters.toFixed(0)} m`);
    if (viewshedResult) {
      const pct =
        viewshedResult.stats.visibilityPercentOfEvaluated !== null
          ? `${viewshedResult.stats.visibilityPercentOfEvaluated.toFixed(1)}% visível`
          : 'Viewshed';
      parts.push(`Viewshed r=${viewshedResult.radiusMeters} m (${pct})`);
    }
    if (intervisibilityResult) {
      parts.push(`Intervisibilidade (${intervisibilityResult.pairs.length} pares)`);
    }
    try {
      exportVisibilityPng(canvas, {
        projectName: project.name,
        subtitle: parts.join(' · ') || 'Análise de Visibilidade DEM',
        demSourceLabel: activeDemSource?.name ?? 'DEM ativo',
      });
      setStatus({
        busy: false,
        message: 'Cena de visibilidade exportada em PNG',
        error: null,
      });
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Erro ao exportar PNG de visibilidade',
        error: err instanceof Error ? err.message : 'Falha ao capturar imagem da cena.',
      });
    }
  };

  const handlePrepareGdalGeoTiffInfo = () => {
    if (!viewshedResult) return;
    const prep = prepareGdalViewshedGeoTiffSpec(viewshedResult);
    setStatus({
      busy: false,
      message: prep.message,
      error: null,
    });
  };

  // Exportações Fase 1
  const handleExportPng = (title: string, includeHeader: boolean) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    try {
      const canvas = map.getCanvas();
      const scale = computeMapScaleRatio(project.camera.lat, project.camera.zoom);
      const bm = OPEN_BASEMAPS.find((b) => b.id === project.settings.basemapId);
      exportMapCanvasToPng(canvas, {
        title,
        includeHeader,
        scaleLabel: `1:${scale.ratioDenominator.toLocaleString('pt-BR')} (${scale.barLabel})`,
        coordsLabel: formatCoordinates(
          project.camera.lng,
          project.camera.lat,
          project.settings.crs,
        ),
        credits: bm?.attribution ?? 'GeoVix',
      });
      setStatus({busy: false, message: 'Mapa exportado em PNG', error: null});
    } catch (err) {
      setStatus({
        busy: false,
        message: 'Erro na exportação PNG',
        error: err instanceof Error ? err.message : 'Falha ao capturar tela do mapa.',
      });
    }
  };

  const handleUpdateSettings = (partial: Partial<AppSettings>) => {
    mutateProject((prev) => ({
      ...prev,
      settings: {...prev.settings, ...partial},
    }));
  };

  // Exportações da Análise da Área (Fase 2A)
  const handleExportAnalysisCsv = () => {
    if (!studyAreaAnalysis) return;
    exportAnalysisCsv(studyAreaAnalysis, project.name);
    setStatus({busy: false, message: 'Estatísticas da área exportadas em CSV', error: null});
  };

  const handleExportClippedGeoJson = () => {
    if (!studyAreaAnalysis) return;
    exportClippedGeoJson(studyAreaAnalysis, project.name);
    setStatus({busy: false, message: 'Feições recortadas exportadas em GeoJSON', error: null});
  };

  const handleExportAnalysisSvg = () => {
    if (!studyAreaAnalysis) return;
    exportAnalysisSvg(studyAreaAnalysis, project.name, project.settings.crs);
    setStatus({busy: false, message: 'Diagrama vetorial exportado em SVG', error: null});
  };

  // Fase 4: Isócronas de Caminhada (Valhalla Híbrido: FOSSGIS Dev / PMV Produção)
  const handleCheckValhallaStatus = async () => {
    setValhallaCheckingStatus(true);
    try {
      const res = await checkValhallaAvailability(valhallaConfig);
      setValhallaAvailability(res);
      setStatus({
        busy: false,
        message: res.ok
          ? `Valhalla disponível (${res.latencyMs} ms)`
          : 'Motor Valhalla indisponível no momento',
        error: res.ok ? null : res.message,
      });
    } finally {
      setValhallaCheckingStatus(false);
    }
  };

  const handleCancelIsochrones = () => {
    isochroneAbortRef.current?.abort();
    isochroneAbortRef.current = null;
    setIsochroneLoading(false);
    setIsochroneComparisonLoading(false);
    setIsochroneError('Cálculo de isócronas cancelado pelo usuário.');
    setStatus({busy: false, message: 'Cálculo de isócronas cancelado', error: null});
  };

  const handleCalculateIsochrones = async () => {
    if (!isochroneOrigin) {
      setIsochroneError(
        'Defina um ponto de origem no mapa ou informe coordenadas válidas antes de calcular as isócronas.',
      );
      return;
    }

    isochroneAbortRef.current?.abort();
    const controller = new AbortController();
    isochroneAbortRef.current = controller;

    setIsochroneLoading(true);
    setIsochroneError(null);
    setStatus({
      busy: true,
      message: `Calculando isócronas de 5, 10 e 15 min (${walkingSpeedKmh.toFixed(1).replace('.', ',')} km/h)...`,
      error: null,
    });

    try {
      const result = await fetchWalkingIsochrones(
        {
          origin: isochroneOrigin,
          walkingSpeedKmh,
          layers: project.layers,
        },
        {
          config: valhallaConfig,
          signal: controller.signal,
        },
      );

      setRawIsochroneResult(result);
      setIsochroneScenarios((prev) => ({...prev, [walkingSpeedKmh]: result}));
      setAccessibilityAnalysis((prev) =>
        prev
          ? {
              ...prev,
              staleReason:
                'As isócronas de caminhada foram recalculadas — clique em ANALISAR ACESSIBILIDADE para atualizar os indicadores.',
            }
          : null,
      );

      // Se a comparação já estiver ativa e pertencer à mesma origem/motor, atualizar ou invalidar se inconsistente
      let nextComparison: IsochroneComparisonResult | null = isochroneComparison;
      let nextVizMode: IsochroneComparisonVisualizationMode = isochroneVizMode;
      if (
        isochroneComparison &&
        (Math.abs(isochroneComparison.origin[0] - isochroneOrigin[0]) > 1e-6 ||
          Math.abs(isochroneComparison.origin[1] - isochroneOrigin[1]) > 1e-6 ||
          isochroneComparison.fastResult.endpointUrl !== result.endpointUrl)
      ) {
        nextComparison = null;
        nextVizMode = 'single';
        setIsochroneComparison(null);
        setIsochroneVizMode('single');
      }

      mutateProject((prev) => ({
        ...prev,
        layers: syncIsochroneMapLayers(prev.layers, {
          singleResult: result,
          comparison: nextComparison,
          vizMode: nextVizMode,
          diffContour: isochroneDiffContour,
        }),
      }));
      setSelectedLayerId(
        nextComparison && nextVizMode !== 'single'
          ? 'layer-isochrones-comparison'
          : 'layer-isochrones',
      );

      const bbox = computeBbox(result.featureCollection);
      if (bbox) {
        setFitBoundsTrigger({bbox, nonce: Date.now()});
      }

      const speedText = result.walkingSpeedKmh.toFixed(1).replace('.', ',');
      setStatus({
        busy: false,
        message: `Isócronas (${speedText} km/h) geradas via ${result.sourceEngine}${result.cached ? ' (cache)' : ''}`,
        error: null,
      });
    } catch (err) {
      const msg =
        err instanceof ValhallaServiceError || err instanceof Error
          ? err.message
          : 'Erro desconhecido ao calcular isócronas no Valhalla.';
      setIsochroneError(msg);
      setStatus({
        busy: false,
        message:
          err instanceof ValhallaServiceError && err.code === 'CANCELLED'
            ? 'Cálculo de isócronas cancelado'
            : 'Falha no cálculo de isócronas',
        error: err instanceof ValhallaServiceError && err.code === 'CANCELLED' ? null : msg,
      });
    } finally {
      if (isochroneAbortRef.current === controller) {
        isochroneAbortRef.current = null;
      }
      setIsochroneLoading(false);
    }
  };

  const runSpeedComparison = useCallback(
    async (originOverride?: [number, number]) => {
      const targetOrigin = originOverride ?? isochroneOrigin;
      if (!targetOrigin) {
        setIsochroneError(
          'Defina um ponto de origem no mapa ou informe coordenadas válidas antes de comparar velocidades.',
        );
        return;
      }

      isochroneAbortRef.current?.abort();
      const controller = new AbortController();
      isochroneAbortRef.current = controller;

      setIsochroneComparisonLoading(true);
      setIsochroneError(null);
      setStatus({
        busy: true,
        message: 'Comparando velocidades 4,8 km/h e 3,0 km/h para a mesma origem...',
        error: null,
      });

      try {
        const cmp = await compareWalkingSpeeds(
          {
            origin: targetOrigin,
            layers: project.layers,
            existingFast: originOverride ? null : (isochroneScenarios[4.8] ?? null),
            existingSlow: originOverride ? null : (isochroneScenarios[3.0] ?? null),
          },
          {
            config: valhallaConfig,
            signal: controller.signal,
          },
        );

        const activeSingle = walkingSpeedKmh === 3.0 ? cmp.slowResult : cmp.fastResult;
        const nextViz: IsochroneComparisonVisualizationMode =
          isochroneVizMode === 'difference' ? 'difference' : 'overlay';

        setIsochroneScenarios({
          4.8: cmp.fastResult,
          3.0: cmp.slowResult,
        });
        setRawIsochroneResult(activeSingle);
        setIsochroneComparison(cmp);
        setIsochroneVizMode(nextViz);
        setAccessibilityAnalysis((prev) =>
          prev
            ? {
                ...prev,
                staleReason:
                  'Comparação 4,8 vs 3,0 km/h atualizada — clique em ANALISAR ACESSIBILIDADE para atualizar os indicadores.',
              }
            : null,
        );

        mutateProject((prev) => ({
          ...prev,
          layers: syncIsochroneMapLayers(prev.layers, {
            singleResult: activeSingle,
            comparison: cmp,
            vizMode: nextViz,
            diffContour: isochroneDiffContour,
          }),
        }));
        setSelectedLayerId('layer-isochrones-comparison');

        const bbox = computeBbox(cmp.overlayFeatureCollection);
        if (bbox) {
          setFitBoundsTrigger({bbox, nonce: Date.now()});
        }

        setStatus({
          busy: false,
          message: 'Comparação 4,8 vs 3,0 km/h concluída para a mesma origem',
          error: null,
        });
      } catch (err) {
        const msg =
          err instanceof ValhallaServiceError || err instanceof Error
            ? err.message
            : 'Erro ao comparar velocidades de caminhada no motor Valhalla.';
        setIsochroneError(msg);
        setStatus({
          busy: false,
          message:
            err instanceof ValhallaServiceError && err.code === 'CANCELLED'
              ? 'Comparação cancelada'
              : 'Falha na comparação de velocidades',
          error: err instanceof ValhallaServiceError && err.code === 'CANCELLED' ? null : msg,
        });
      } finally {
        if (isochroneAbortRef.current === controller) {
          isochroneAbortRef.current = null;
        }
        setIsochroneComparisonLoading(false);
      }
    },
    [
      isochroneDiffContour,
      isochroneOrigin,
      isochroneScenarios,
      isochroneVizMode,
      mutateProject,
      project.layers,
      syncIsochroneMapLayers,
      valhallaConfig,
      walkingSpeedKmh,
    ],
  );

  const handleSetIsochroneOrigin = useCallback(
    (
      nextOrigin: [number, number],
      sourceLabel = 'definida',
      opts?: {centerMap?: boolean},
    ) => {
      const validOrigin = sanitizeSavedIsochroneOrigin(nextOrigin);
      if (!validOrigin) {
        setIsochroneError('Coordenadas inválidas para definir a origem das isócronas.');
        return;
      }

      setIsochroneError(null);
      const originChanged =
        !isochroneOrigin ||
        Math.abs(validOrigin[0] - isochroneOrigin[0]) > 1e-6 ||
        Math.abs(validOrigin[1] - isochroneOrigin[1]) > 1e-6;

      if (opts?.centerMap) {
        setFlyToTrigger({
          lng: validOrigin[0],
          lat: validOrigin[1],
          zoom: Math.max(project.camera.zoom, 15),
          nonce: Date.now(),
        });
      }

      if (!originChanged) {
        mutateProject((prev) => ({
          ...prev,
          isochroneOrigin: validOrigin,
        }));
        setStatus({
          busy: false,
          message: `Origem da isócrona ${sourceLabel} em ${validOrigin[1].toFixed(5)}, ${validOrigin[0].toFixed(5)}`,
          error: null,
        });
        return;
      }

      setAccessibilityAnalysis((prev) =>
        prev
          ? {
              ...prev,
              staleReason:
                'A origem da caminhada foi alterada — recalcule as isócronas e clique em ANALISAR ACESSIBILIDADE para atualizar os indicadores.',
            }
          : null,
      );

      isochroneAbortRef.current?.abort();
      isochroneAbortRef.current = null;

      const hadComparison = Boolean(isochroneComparison);
      const hadSingle = Boolean(
        rawIsochroneResult || isochroneScenarios[4.8] || isochroneScenarios[3.0],
      );

      if (hadComparison) {
        setRawIsochroneResult(null);
        setIsochroneScenarios({});
        setIsochroneComparison(null);
        mutateProject((prev) => ({
          ...prev,
          isochroneOrigin: validOrigin,
          layers: syncIsochroneMapLayers(prev.layers, {
            singleResult: null,
            comparison: null,
            vizMode: 'single',
            diffContour: isochroneDiffContour,
          }),
        }));
        void runSpeedComparison(validOrigin);
        return;
      }

      if (hadSingle) {
        setRawIsochroneResult(null);
        setIsochroneScenarios({});
        setIsochroneComparison(null);
        setIsochroneVizMode('single');
        mutateProject((prev) => ({
          ...prev,
          isochroneOrigin: validOrigin,
          layers: syncIsochroneMapLayers(prev.layers, {
            singleResult: null,
            comparison: null,
            vizMode: 'single',
            diffContour: isochroneDiffContour,
          }),
        }));
        if (selectedLayerId === 'layer-isochrones' || selectedLayerId === 'layer-isochrones-comparison') {
          setSelectedLayerId('layer-user-drawings');
        }
        setStatus({
          busy: false,
          message: `Origem alterada (${validOrigin[1].toFixed(5)}, ${validOrigin[0].toFixed(5)}) — resultados anteriores invalidados. Calcule novamente.`,
          error: null,
        });
        return;
      }

      mutateProject((prev) => ({
        ...prev,
        isochroneOrigin: validOrigin,
      }));
      setStatus({
        busy: false,
        message: `Origem da isócrona ${sourceLabel} em ${validOrigin[1].toFixed(5)}, ${validOrigin[0].toFixed(5)}`,
        error: null,
      });
    },
    [
      isochroneComparison,
      isochroneDiffContour,
      isochroneOrigin,
      isochroneScenarios,
      mutateProject,
      project.camera.zoom,
      rawIsochroneResult,
      runSpeedComparison,
      selectedLayerId,
      syncIsochroneMapLayers,
    ],
  );

  const handleClearIsochroneOrigin = useCallback(() => {
    isochroneAbortRef.current?.abort();
    isochroneAbortRef.current = null;
    accessibilityAbortRef.current?.abort();
    accessibilityAbortRef.current = null;

    setIsochroneLoading(false);
    setIsochroneComparisonLoading(false);
    setAccessibilityLoading(false);
    setAccessibilityProgress(null);
    setAccessibilityError(null);
    setAccessibilityHighlightCategory(null);
    setAccessibilityAnalysis(null);

    setRawIsochroneResult(null);
    setIsochroneScenarios({});
    setIsochroneComparison(null);
    setIsochroneVizMode('single');
    setIsochroneError(null);

    if (toolMode === 'isochrone-origin') {
      setToolMode('select');
    }

    mutateProject((prev) => ({
      ...prev,
      isochroneOrigin: null,
      layers: prev.layers.filter(
        (l) =>
          l.id !== 'layer-isochrones' &&
          l.id !== 'layer-isochrones-comparison' &&
          l.id !== 'layer-accessibility-highlight',
      ),
    }));

    if (
      selectedLayerId === 'layer-isochrones' ||
      selectedLayerId === 'layer-isochrones-comparison' ||
      selectedLayerId === 'layer-accessibility-highlight'
    ) {
      setSelectedLayerId('layer-user-drawings');
    }
    if (
      selectedFeature &&
      (selectedFeature.layerId === 'layer-isochrones' ||
        selectedFeature.layerId === 'layer-isochrones-comparison' ||
        selectedFeature.layerId === 'layer-accessibility-highlight')
    ) {
      setSelectedFeature(null);
    }

    setStatus({
      busy: false,
      message: 'Origem da isócrona, marcador e resultados dependentes removidos (Área de Estudo e camadas preservadas)',
      error: null,
    });
  }, [mutateProject, selectedFeature, selectedLayerId, toolMode]);

  const handleChangeWalkingSpeed = (nextSpeed: WalkingSpeedKmh) => {
    setWalkingSpeedKmh(nextSpeed);
    const matchingScenario =
      isochroneScenarios[nextSpeed] ??
      (isochroneComparison
        ? nextSpeed === 3.0
          ? isochroneComparison.slowResult
          : isochroneComparison.fastResult
        : undefined);

    if (
      matchingScenario &&
      isochroneOrigin &&
      Math.abs(matchingScenario.origin[0] - isochroneOrigin[0]) < 1e-6 &&
      Math.abs(matchingScenario.origin[1] - isochroneOrigin[1]) < 1e-6 &&
      matchingScenario.endpointUrl === valhallaConfig.endpointUrl
    ) {
      setRawIsochroneResult(matchingScenario);
      mutateProject((prev) => ({
        ...prev,
        layers: syncIsochroneMapLayers(prev.layers, {
          singleResult: matchingScenario,
          comparison: isochroneComparison,
          vizMode: isochroneVizMode,
          diffContour: isochroneDiffContour,
        }),
      }));
    }
  };

  const handleClearComparison = () => {
    setIsochroneComparison(null);
    setIsochroneVizMode('single');
    setAccessibilityAnalysis((prev) =>
      prev && prev.comparisonByBand
        ? {
            ...prev,
            staleReason:
              'A comparação de velocidades foi removida — clique em ANALISAR ACESSIBILIDADE para atualizar.',
          }
        : prev,
    );
    const keptSingle =
      rawIsochroneResult ??
      (walkingSpeedKmh === 3.0 ? isochroneScenarios[3.0] : isochroneScenarios[4.8]) ??
      null;
    if (keptSingle) {
      setRawIsochroneResult(keptSingle);
    }
    mutateProject((prev) => ({
      ...prev,
      layers: syncIsochroneMapLayers(prev.layers, {
        singleResult: keptSingle,
        comparison: null,
        vizMode: 'single',
        diffContour: isochroneDiffContour,
      }),
    }));
    if (selectedLayerId === 'layer-isochrones-comparison') {
      setSelectedLayerId(keptSingle ? 'layer-isochrones' : 'layer-user-drawings');
    }
    setStatus({
      busy: false,
      message: 'Comparação de velocidades removida (cenários individuais, Área de Estudo e camadas preservados)',
      error: null,
    });
  };

  const handleChangeIsochroneVizMode = (mode: IsochroneComparisonVisualizationMode) => {
    setIsochroneVizMode(mode);
    const activeSingle =
      mode === 'single' && isochroneComparison
        ? walkingSpeedKmh === 3.0
          ? isochroneComparison.slowResult
          : isochroneComparison.fastResult
        : rawIsochroneResult;
    if (activeSingle) {
      setRawIsochroneResult(activeSingle);
    }
    mutateProject((prev) => ({
      ...prev,
      layers: syncIsochroneMapLayers(prev.layers, {
        singleResult: activeSingle,
        comparison: isochroneComparison,
        vizMode: mode,
        diffContour: isochroneDiffContour,
      }),
    }));
    setSelectedLayerId(
      mode === 'single'
        ? activeSingle
          ? 'layer-isochrones'
          : 'layer-user-drawings'
        : 'layer-isochrones-comparison',
    );
  };

  const handleChangeIsochroneDiffContour = (minutes: 5 | 10 | 15) => {
    setIsochroneDiffContour(minutes);
    if (isochroneComparison && isochroneVizMode === 'difference') {
      mutateProject((prev) => ({
        ...prev,
        layers: syncIsochroneMapLayers(prev.layers, {
          singleResult: rawIsochroneResult,
          comparison: isochroneComparison,
          vizMode: 'difference',
          diffContour: minutes,
        }),
      }));
    }
  };

  const handleClearIsochrones = () => {
    isochroneAbortRef.current?.abort();
    isochroneAbortRef.current = null;
    setIsochroneLoading(false);
    setIsochroneComparisonLoading(false);
    setRawIsochroneResult(null);
    setIsochroneScenarios({});
    setIsochroneComparison(null);
    setIsochroneVizMode('single');
    setIsochroneError(null);
    setAccessibilityAnalysis((prev) =>
      prev
        ? {
            ...prev,
            staleReason:
              'As isócronas foram removidas do mapa — calcule novas isócronas e execute ANALISAR ACESSIBILIDADE para atualizar.',
          }
        : null,
    );
    mutateProject((prev) => ({
      ...prev,
      layers: prev.layers.filter(
        (l) => l.id !== 'layer-isochrones' && l.id !== 'layer-isochrones-comparison',
      ),
    }));
    if (
      selectedLayerId === 'layer-isochrones' ||
      selectedLayerId === 'layer-isochrones-comparison'
    ) {
      setSelectedLayerId('layer-user-drawings');
    }
    setStatus({busy: false, message: 'Camada de isócronas removida', error: null});
  };

  const handleExportIsochronesGeoJson = () => {
    if (!isochroneResult) return;
    exportIsochroneGeoJson(isochroneResult, project.name);
    setStatus({busy: false, message: 'Isócronas exportadas em GeoJSON', error: null});
  };

  const handleExportComparisonCsv = () => {
    if (!isochroneComparison) return;
    exportIsochroneComparisonCsv(isochroneComparison, project.name);
    setStatus({busy: false, message: 'Comparação de isócronas exportada em CSV', error: null});
  };

  const handleExportComparisonGeoJson = () => {
    if (!isochroneComparison) return;
    exportIsochroneComparisonGeoJson(isochroneComparison, project.name);
    setStatus({busy: false, message: 'Diferença espacial exportada em GeoJSON', error: null});
  };

  const handleUseIsochroneBandAsStudyArea = (minutes: 5 | 10 | 15) => {
    const bandFeat = rawIsochroneResult?.featureCollection.features.find(
      (f) => Number(f.properties?.contour) === minutes,
    );
    if (!bandFeat) return;

    const clonedFeat: Feature<Geometry> = {
      type: 'Feature',
      geometry: bandFeat.geometry,
      properties: {
        ...(bandFeat.properties ?? {}),
        nome: `Área de Estudo (Isócrona ${minutes} min)`,
        tipo_delimitacao: 'poligono',
      },
    };
    handleSetAsStudyArea({
      layerId: 'layer-isochrones',
      layerName: `Isócrona ${minutes} min`,
      feature: clonedFeat,
    });
  };

  // Fase 4.2: Indicadores de Acessibilidade Territorial
  const syncAccessibilityHighlightOnMap = useCallback(
    (
      analysis: AccessibilityAnalysisResult,
      category: AccessibilityEquipmentItem['category'] | 'all',
      maxMinutes: 5 | 10 | 15,
      speedKmh: WalkingSpeedKmh,
    ) => {
      const highlightLayer = buildAccessibilityHighlightLayer(analysis, {
        speedKmh,
        intervalMinutes: maxMinutes,
        categoryFilter: category,
      });
      setProject((prev) => ({
        ...prev,
        layers: [
          highlightLayer,
          ...prev.layers.filter((l) => l.id !== 'layer-accessibility-highlight'),
        ],
      }));
    },
    [],
  );

  const handleShowAccessibilityEquipmentsOnMap = useCallback(
    (category: AccessibilityEquipmentItem['category'] | 'all') => {
      if (!accessibilityAnalysis) return;
      setAccessibilityHighlightCategory(category);
      syncAccessibilityHighlightOnMap(
        accessibilityAnalysis,
        category,
        accessibilityInterval,
        accessibilityActiveSpeed,
      );
      setStatus({
        busy: false,
        message: `Equipamentos alcançados até ${accessibilityInterval} min destacados no mapa (clique sobre um ponto para inspecionar)`,
        error: null,
      });
    },
    [
      accessibilityActiveSpeed,
      accessibilityAnalysis,
      accessibilityInterval,
      syncAccessibilityHighlightOnMap,
    ],
  );

  const handleHideAccessibilityEquipmentsOnMap = useCallback(() => {
    setAccessibilityHighlightCategory(null);
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.filter((l) => l.id !== 'layer-accessibility-highlight'),
    }));
    if (selectedLayerId === 'layer-accessibility-highlight') {
      setSelectedLayerId('layer-user-drawings');
    }
    if (selectedFeature?.layerId === 'layer-accessibility-highlight') {
      setSelectedFeature(null);
    }
    setStatus({
      busy: false,
      message: 'Destaque de equipamentos removido do mapa',
      error: null,
    });
  }, [selectedFeature?.layerId, selectedLayerId]);

  const handleChangeAccessibilityInterval = (min: 5 | 10 | 15) => {
    setAccessibilityInterval(min);
    if (accessibilityAnalysis && accessibilityHighlightCategory) {
      syncAccessibilityHighlightOnMap(
        accessibilityAnalysis,
        accessibilityHighlightCategory,
        min,
        accessibilityActiveSpeed,
      );
    }
  };

  const handleChangeAccessibilityActiveSpeed = (spd: WalkingSpeedKmh) => {
    setAccessibilityActiveSpeed(spd);
    if (accessibilityAnalysis && accessibilityHighlightCategory) {
      syncAccessibilityHighlightOnMap(
        accessibilityAnalysis,
        accessibilityHighlightCategory,
        accessibilityInterval,
        spd,
      );
    }
  };

  const handleChangeAccessibilityCategories = (next: AccessibilityAnalysisCategory[]) => {
    setAccessibilitySelectedCategories(next);
    setAccessibilityAnalysis((prev) =>
      prev
        ? {
            ...prev,
            staleReason:
              'A seleção de categorias foi alterada — clique em ANALISAR ACESSIBILIDADE para atualizar os indicadores.',
          }
        : null,
    );
  };

  const handleChangeAccessibilityCriterion = (next: PolygonCountCriterion) => {
    setAccessibilityCriterion(next);
    setAccessibilityAnalysis((prev) =>
      prev
        ? {
            ...prev,
            staleReason:
              'O critério de contagem para lotes e edificações foi alterado — clique em ANALISAR ACESSIBILIDADE para recalcular (dados em cache serão reaproveitados).',
          }
        : null,
    );
  };

  const handleCancelAccessibilityAnalysis = () => {
    accessibilityAbortRef.current?.abort();
    accessibilityAbortRef.current = null;
    setAccessibilityLoading(false);
    setAccessibilityError('Análise de acessibilidade cancelada pelo usuário.');
    setStatus({busy: false, message: 'Análise de acessibilidade cancelada', error: null});
  };

  const handleRemoveAccessibilityAnalysis = () => {
    accessibilityAbortRef.current?.abort();
    accessibilityAbortRef.current = null;
    setAccessibilityLoading(false);
    setAccessibilityProgress(null);
    setAccessibilityError(null);
    setAccessibilityAnalysis(null);
    setAccessibilityHighlightCategory(null);
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.filter((l) => l.id !== 'layer-accessibility-highlight'),
    }));
    if (selectedLayerId === 'layer-accessibility-highlight') {
      setSelectedLayerId('layer-user-drawings');
    }
    if (selectedFeature?.layerId === 'layer-accessibility-highlight') {
      setSelectedFeature(null);
    }
    setStatus({
      busy: false,
      message:
        'Análise de acessibilidade removida (isócronas, camadas PMV/OSM e Área de Estudo preservadas)',
      error: null,
    });
  };

  const handleRunAccessibilityAnalysis = async () => {
    const scenariosToAnalyze: IsochroneCalculationResult[] = [];
    if (isochroneComparison) {
      scenariosToAnalyze.push(isochroneComparison.fastResult, isochroneComparison.slowResult);
    } else {
      const fastScen = isochroneScenarios[4.8];
      const slowScen = isochroneScenarios[3.0];
      if (fastScen) scenariosToAnalyze.push(fastScen);
      if (slowScen) scenariosToAnalyze.push(slowScen);
      if (scenariosToAnalyze.length === 0 && rawIsochroneResult) {
        scenariosToAnalyze.push(rawIsochroneResult);
      }
    }

    if (scenariosToAnalyze.length === 0) {
      setAccessibilityError(
        'Calcule primeiro as isócronas de caminhada para executar a análise de acessibilidade territorial.',
      );
      setRightOpen(true);
      setRightTab('accessibility');
      return;
    }

    accessibilityAbortRef.current?.abort();
    const controller = new AbortController();
    accessibilityAbortRef.current = controller;

    setRightOpen(true);
    setRightTab('accessibility');
    setAccessibilityLoading(true);
    setAccessibilityError(null);
    setAccessibilityProgress({
      active: true,
      currentStepLabel: 'Preparando união geométrica das isócronas até 15 min...',
      completedSteps: 0,
      totalSteps: 1,
      fetchedCount: 0,
      totalCount: null,
      error: null,
    });
    setStatus({
      busy: true,
      message: 'Analisando acessibilidade territorial (PMV + OpenStreetMap)...',
      error: null,
    });

    try {
      const bundle = await loadAccessibilitySourceData({
        scenarios: scenariosToAnalyze,
        selectedCategories: accessibilitySelectedCategories,
        dataSources: project.settings.dataSources,
        overpassEndpoint: project.settings.overpassEndpoint,
        discoveredServices,
        existingProjectLayers: project.layers,
        signal: controller.signal,
        onProgress: (p) => setAccessibilityProgress(p),
      });

      const computed = computeTerritorialAccessibilityAnalysis({
        scenarios: scenariosToAnalyze,
        primarySpeedKmh: walkingSpeedKmh,
        selectedCategories: accessibilitySelectedCategories,
        criterion: accessibilityCriterion,
        bundle,
      });

      const preferredSpeed: WalkingSpeedKmh = computed.scenarios[walkingSpeedKmh]
        ? walkingSpeedKmh
        : computed.primarySpeedKmh;

      setAccessibilityAnalysis(computed);
      setAccessibilityActiveSpeed(preferredSpeed);
      setAccessibilityProgress(null);

      if (accessibilityHighlightCategory) {
        syncAccessibilityHighlightOnMap(
          computed,
          accessibilityHighlightCategory,
          accessibilityInterval,
          preferredSpeed,
        );
      }

      setStatus({
        busy: false,
        message: `Acessibilidade territorial calculada (${computed.equipments.length} equipamentos deduplicados)`,
        error: null,
      });
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        setAccessibilityError('Análise de acessibilidade cancelada pelo usuário.');
        setStatus({busy: false, message: 'Análise de acessibilidade cancelada', error: null});
      } else {
        const msg =
          err instanceof Error ? err.message : 'Erro ao calcular acessibilidade territorial.';
        setAccessibilityError(msg);
        setStatus({busy: false, message: 'Falha na análise de acessibilidade', error: msg});
      }
      setAccessibilityProgress(null);
    } finally {
      if (accessibilityAbortRef.current === controller) {
        accessibilityAbortRef.current = null;
      }
      setAccessibilityLoading(false);
    }
  };

  const handleInspectAccessibilityEquipment = (item: AccessibilityEquipmentItem) => {
    setSelectedFeature({
      layerId: 'layer-accessibility-highlight',
      layerName: `Acessibilidade — ${item.subtype}`,
      feature: item.feature,
    });
    setRightOpen(true);
    setRightTab('inspect');
    if (item.centroid) {
      setFlyToTrigger({
        lng: item.centroid[0],
        lat: item.centroid[1],
        zoom: Math.max(project.camera.zoom, 17.5),
        nonce: Date.now(),
      });
    }
    setStatus({
      busy: false,
      message: `Inspecionando equipamento: ${item.name}`,
      error: null,
    });
  };

  const handleExportAccessibilityCsv = () => {
    if (!accessibilityAnalysis) return;
    exportAccessibilityCsv(accessibilityAnalysis, project.name);
    setStatus({busy: false, message: 'Indicadores de acessibilidade exportados em CSV', error: null});
  };

  const handleExportAccessibilityGeoJson = () => {
    if (!accessibilityAnalysis) return;
    exportAccessibilityGeoJson(accessibilityAnalysis, project.name);
    setStatus({
      busy: false,
      message: 'Feições de acessibilidade exportadas em GeoJSON',
      error: null,
    });
  };

  const handleExportAccessibilitySvg = () => {
    if (!accessibilityAnalysis) return;
    exportAccessibilitySvg(accessibilityAnalysis, project.name, project.settings.crs);
    setStatus({
      busy: false,
      message: 'Gráficos de acessibilidade exportados em SVG',
      error: null,
    });
  };

  const handleExportAccessibilityPng = () => {
    handleExportPng(`${project.name || 'GeoVix'} — Acessibilidade Territorial`, true);
  };

  // ============================================================================
  // FASE 9.1 — INTELIGÊNCIA DEMOGRÁFICA E TERRITORIAL (CENSO IBGE 2022)
  // ============================================================================
  const availableProjectNeighborhoodLayers = useMemo(
    () =>
      project.layers.filter((l) => {
        if (l.kind === 'wms' || l.data.features.length === 0) return false;
        if (
          l.id === 'layer-study-area' ||
          l.id === 'layer-isochrones' ||
          l.id === 'layer-isochrones-comparison' ||
          l.id === 'layer-accessibility-highlight'
        ) {
          return false;
        }
        const hasPolygon = l.data.features.some(
          (f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon',
        );
        if (!hasPolygon) return false;
        return (
          l.id === 'mun-bairros' ||
          /bairro/i.test(l.name) ||
          l.data.features.some((f) => {
            const p = (f.properties ?? {}) as Record<string, unknown>;
            return p.nome_bairro !== undefined || p.nm_bairro !== undefined || p.bairro !== undefined;
          })
        );
      }),
    [project.layers],
  );

  const effectiveIsochroneScenarios = useMemo(() => {
    if (Object.keys(isochroneScenarios).length > 0) return isochroneScenarios;
    if (rawIsochroneResult) {
      return {[rawIsochroneResult.walkingSpeedKmh]: rawIsochroneResult};
    }
    return {};
  }, [isochroneScenarios, rawIsochroneResult]);

  const baseDemographyNeighborhoodIndicators = useMemo(
    () =>
      buildNeighborhoodIndicators(demographyNeighborhoods, demographyCorrespondences, {
        layers: project.layers,
        tractSourceLabel: demographyTractSource,
      }),
    [demographyNeighborhoods, demographyCorrespondences, project.layers, demographyTractSource],
  );

  const isochroneDemography = useMemo(
    () =>
      analyzeDemographyInIsochrones(
        effectiveIsochroneScenarios,
        demographyTracts,
        demographyNeighborhoods,
        baseDemographyNeighborhoodIndicators,
      ),
    [
      effectiveIsochroneScenarios,
      demographyTracts,
      demographyNeighborhoods,
      baseDemographyNeighborhoodIndicators,
    ],
  );

  const demographyNeighborhoodIndicators = useMemo(() => {
    if (!isochroneDemography) return baseDemographyNeighborhoodIndicators;
    const activeScen =
      isochroneDemography.scenarios[walkingSpeedKmh] ??
      isochroneDemography.scenarios[4.8] ??
      isochroneDemography.scenarios[3.0];
    if (!activeScen) return baseDemographyNeighborhoodIndicators;

    return baseDemographyNeighborhoodIndicators.map((ind) => {
      const reachPop = activeScen.neighborhoodIsochronePopMap[ind.neighborhoodId];
      return reachPop !== undefined
        ? {...ind, isochroneReachPopulation: Number(reachPop.toFixed(1))}
        : ind;
    });
  }, [baseDemographyNeighborhoodIndicators, isochroneDemography, walkingSpeedKmh]);

  const studyAreaDemography = useMemo(() => {
    const feat = studyAreaLayer?.data.features[0];
    if (
      !feat?.geometry ||
      (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon')
    ) {
      return null;
    }
    if (demographyNeighborhoods.length === 0 && demographyTracts.length === 0) {
      return null;
    }
    return analyzeDemographyInStudyArea(
      feat as Feature<Polygon | MultiPolygon>,
      demographyTracts,
      demographyNeighborhoods,
      demographyNeighborhoodIndicators,
    );
  }, [
    studyAreaLayer,
    demographyTracts,
    demographyNeighborhoods,
    demographyNeighborhoodIndicators,
  ]);

  const neighborhoodComparisonResult = useMemo(
    () => buildNeighborhoodComparison(compareNeighborhoodIds, demographyNeighborhoodIndicators),
    [compareNeighborhoodIds, demographyNeighborhoodIndicators],
  );

  const demographyClassification = useMemo(() => {
    if (demographyThematicConfig.displayUnit === 'tracts' && demographyTracts.length > 0) {
      let tractsList = demographyTracts;
      if (filterTractsByNeighborhoodId) {
        const allowed = new Set(
          demographyCorrespondences
            .filter((c) => c.neighborhoodId === filterTractsByNeighborhoodId)
            .map((c) => c.tractId),
        );
        tractsList = tractsList.filter((t) => allowed.has(t.tractId));
      }
      return classifyDemographyIndicator(
        tractsList.map((t) => ({
          id: t.tractId,
          value: extractTractMetricValue(t, demographyThematicConfig.metric),
        })),
        demographyThematicConfig,
      );
    }

    if (demographyNeighborhoodIndicators.length === 0) return null;
    return classifyDemographyIndicator(
      demographyNeighborhoodIndicators.map((ind) => ({
        id: ind.neighborhoodId,
        value: extractNeighborhoodMetricValue(ind, demographyThematicConfig.metric),
      })),
      demographyThematicConfig,
    );
  }, [
    demographyThematicConfig,
    demographyTracts,
    demographyCorrespondences,
    filterTractsByNeighborhoodId,
    demographyNeighborhoodIndicators,
  ]);

  const demographyThematicGeoJson = useMemo(() => {
    if (!demographyThematicConfig.enabled || !demographyClassification) return null;
    if (demographyThematicConfig.displayUnit === 'tracts' && demographyTracts.length === 0) {
      return null;
    }
    if (
      demographyThematicConfig.displayUnit === 'neighborhoods' &&
      demographyNeighborhoods.length === 0
    ) {
      return null;
    }
    return buildDemographyThematicFeatureCollection({
      displayUnit: demographyThematicConfig.displayUnit,
      neighborhoods: demographyNeighborhoods,
      indicators: demographyNeighborhoodIndicators,
      tracts: demographyTracts,
      correspondences: demographyCorrespondences,
      classification: demographyClassification,
      metric: demographyThematicConfig.metric,
      highlightedBairroId: selectedDemographyNeighborhoodId,
      filterTractsByNeighborhoodId,
    });
  }, [
    demographyThematicConfig,
    demographyClassification,
    demographyNeighborhoods,
    demographyNeighborhoodIndicators,
    demographyTracts,
    demographyCorrespondences,
    selectedDemographyNeighborhoodId,
    filterTractsByNeighborhoodId,
  ]);

  const demographyAuditGeoJson = useMemo(
    () =>
      buildDemographyAuditMapFeatureCollection({
        filterMode: demographyAuditFilterMode,
        tracts: demographyTracts,
        correspondences: demographyCorrespondences,
        auditSummary: demographyAuditSummary,
      }),
    [
      demographyAuditFilterMode,
      demographyTracts,
      demographyCorrespondences,
      demographyAuditSummary,
    ],
  );

  const runTractNeighborhoodSpatialJoin = useCallback(
    async (
      tracts: CensusTractFeature[],
      neighborhoods: NeighborhoodFeature[],
      benchmark: IbgeMunicipalBenchmark | null,
      signal: AbortSignal,
    ) => {
      if (tracts.length === 0 || neighborhoods.length === 0) {
        setDemographyCorrespondences([]);
        setDemographyAuditSummary(null);
        return;
      }
      const res = await computeTractNeighborhoodCorrespondencesAsync(tracts, neighborhoods, {
        signal,
        onProgress: setDemographyProgress,
        ibgeBenchmark: benchmark,
      });
      if (signal.aborted) return;
      setDemographyCorrespondences(res.correspondences);
      setDemographyAuditSummary(res.auditSummary);
    },
    [],
  );

  const handleLoadOfficialVitoriaAndBenchmark = async () => {
    demographyAbortRef.current?.abort();
    const ctrl = new AbortController();
    demographyAbortRef.current = ctrl;

    setDemographyLoading(true);
    setDemographyError(null);
    setDemographyProgress({
      active: true,
      stage:
        'Consultando Bairros (PMV), setores censitários IBGE 2022 e totais municipais...',
      percent: 15,
    });
    setStatus({
      busy: true,
      message: 'Carregando Bairros Oficiais (PMV) e Setores Censitários IBGE Censo 2022...',
      error: null,
    });

    try {
      const ds = project.settings.dataSources ?? DEFAULT_DATA_SOURCES;
      const [pmvRes, ibgeBenchRes, tractsRes] = await Promise.allSettled([
        fetchOfficialVitoriaNeighborhoods({
          dadosAbertosUrl: ds.vitoriaDadosAbertosUrl,
          hubGeowebUrl: ds.vitoriaHubGeowebUrl,
          discoveredServices,
          signal: ctrl.signal,
        }),
        fetchIbgeMunicipalBenchmark2022(ctrl.signal),
        fetchOfficialVitoriaCensusTracts2022({
          hubGeowebUrl: ds.vitoriaHubGeowebUrl,
          signal: ctrl.signal,
        }),
      ]);

      if (ctrl.signal.aborted) return;

      if (pmvRes.status === 'rejected') {
        throw pmvRes.reason;
      }

      const pmvData = pmvRes.value;
      const nextWarnings = [...pmvData.warnings];
      let nextBenchmark = demographyIbgeBenchmark;
      if (ibgeBenchRes.status === 'fulfilled') {
        nextBenchmark = ibgeBenchRes.value;
        setDemographyIbgeBenchmark(nextBenchmark);
      } else {
        nextWarnings.push(
          `Referência municipal IBGE Agregados indisponível no momento (${ibgeBenchRes.reason instanceof Error ? ibgeBenchRes.reason.message : 'erro de rede'}).`,
        );
      }

      let effectiveTracts = demographyTracts;
      if (tractsRes.status === 'fulfilled') {
        const tractsData = tractsRes.value;
        effectiveTracts = tractsData.tracts;
        setDemographyTracts(tractsData.tracts);
        setDemographyTractSource(tractsData.sourceLabel);
        setDemographyTabularSource(tractsData.tabularSourceLabel);
        setDemographyDatasetMetadata(tractsData.metadata);
        nextWarnings.push(...tractsData.warnings);
      } else {
        const reasonMsg =
          tractsRes.reason instanceof Error ? tractsRes.reason.message : 'erro de rede';
        nextWarnings.push(
          `Falha ao carregar automaticamente os setores censitários IBGE 2022 (${reasonMsg}). Você ainda pode importar GeoJSON/CSV manualmente.`,
        );
      }

      setDemographyNeighborhoods(pmvData.neighborhoods);
      setDemographyNeighborhoodSource(pmvData.sourceLabel);
      setDemographyWarnings(nextWarnings);

      if (effectiveTracts.length > 0) {
        await runTractNeighborhoodSpatialJoin(
          effectiveTracts,
          pmvData.neighborhoods,
          nextBenchmark,
          ctrl.signal,
        );
      }

      const bbox = computeBbox(pmvData.featureCollection);
      if (bbox) setFitBoundsTrigger({bbox, nonce: Date.now()});

      setStatus({
        busy: false,
        message: `${pmvData.neighborhoods.length} bairros oficiais da PMV e ${effectiveTracts.length} setores IBGE 2022 carregados`,
        error: null,
      });
    } catch (err) {
      if (isAbortError(err) || ctrl.signal.aborted) {
        setDemographyError('Carregamento demográfico cancelado pelo usuário.');
        setStatus({busy: false, message: 'Carregamento demográfico cancelado', error: null});
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Falha ao consultar bairros oficiais da PMV ou setores IBGE.';
        setDemographyError(msg);
        setStatus({busy: false, message: 'Falha na carga demográfica', error: msg});
      }
    } finally {
      if (demographyAbortRef.current === ctrl) {
        demographyAbortRef.current = null;
      }
      setDemographyLoading(false);
      setDemographyProgress(null);
    }
  };

  const handleSyncLiveRemoteTracts = async () => {
    demographyAbortRef.current?.abort();
    const ctrl = new AbortController();
    demographyAbortRef.current = ctrl;

    setDemographyLoading(true);
    setDemographyError(null);
    setDemographyProgress({
      active: true,
      stage: 'Sincronizando setores (PMV HubGeoweb ID 56) + Agregados FTP IBGE...',
      percent: 20,
    });
    setStatus({
      busy: true,
      message: 'Sincronizando base remota ao vivo (PMV ID 56 + FTP IBGE 2022)...',
      error: null,
    });

    try {
      const ds = project.settings.dataSources ?? DEFAULT_DATA_SOURCES;
      const tractsData = await fetchOfficialVitoriaCensusTracts2022({
        hubGeowebUrl: ds.vitoriaHubGeowebUrl,
        preferLiveRemote: true,
        signal: ctrl.signal,
      });

      if (ctrl.signal.aborted) return;

      setDemographyTracts(tractsData.tracts);
      setDemographyTractSource(tractsData.sourceLabel);
      setDemographyTabularSource(tractsData.tabularSourceLabel);
      setDemographyDatasetMetadata(tractsData.metadata);
      setDemographyWarnings(tractsData.warnings);

      if (demographyNeighborhoods.length > 0) {
        await runTractNeighborhoodSpatialJoin(
          tractsData.tracts,
          demographyNeighborhoods,
          demographyIbgeBenchmark,
          ctrl.signal,
        );
      }

      setStatus({
        busy: false,
        message: `${tractsData.tracts.length} setores sincronizados ao vivo (PMV ID 56 + FTP IBGE 2022)`,
        error: null,
      });
    } catch (err) {
      if (isAbortError(err) || ctrl.signal.aborted) {
        setDemographyError('Sincronização remota cancelada pelo usuário.');
        setStatus({busy: false, message: 'Sincronização remota cancelada', error: null});
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Falha ao sincronizar setores remotos (PMV ID 56 + FTP IBGE).';
        setDemographyError(msg);
        setStatus({busy: false, message: 'Falha na sincronização remota IBGE', error: msg});
      }
    } finally {
      if (demographyAbortRef.current === ctrl) {
        demographyAbortRef.current = null;
      }
      setDemographyLoading(false);
      setDemographyProgress(null);
    }
  };

  const handleUseProjectNeighborhoodLayer = async (layerId: string) => {
    const layer = project.layers.find((l) => l.id === layerId);
    if (!layer) return;

    demographyAbortRef.current?.abort();
    const ctrl = new AbortController();
    demographyAbortRef.current = ctrl;

    setDemographyLoading(true);
    setDemographyError(null);
    try {
      const neighborhoods = extractNeighborhoodsFromLayer(layer);
      if (neighborhoods.length === 0) {
        throw new Error('A camada selecionada não possui polígonos válidos de bairros.');
      }
      setDemographyNeighborhoods(neighborhoods);
      setDemographyNeighborhoodSource(`${layer.name} (Camada do projeto)`);
      setDemographyWarnings([]);

      if (demographyTracts.length > 0) {
        await runTractNeighborhoodSpatialJoin(
          demographyTracts,
          neighborhoods,
          demographyIbgeBenchmark,
          ctrl.signal,
        );
      }

      const bbox = computeBbox(layer.data);
      if (bbox) setFitBoundsTrigger({bbox, nonce: Date.now()});

      setStatus({
        busy: false,
        message: `${neighborhoods.length} bairros extraídos da camada "${layer.name}"`,
        error: null,
      });
    } catch (err) {
      if (!isAbortError(err)) {
        const msg =
          err instanceof Error ? err.message : 'Erro ao extrair bairros da camada do projeto.';
        setDemographyError(msg);
      }
    } finally {
      if (demographyAbortRef.current === ctrl) {
        demographyAbortRef.current = null;
      }
      setDemographyLoading(false);
      setDemographyProgress(null);
    }
  };

  const handleImportTractsGeometryFile = async (file: File, filterVitoriaOnly: boolean) => {
    demographyAbortRef.current?.abort();
    const ctrl = new AbortController();
    demographyAbortRef.current = ctrl;

    setDemographyLoading(true);
    setDemographyError(null);
    setDemographyProgress({
      active: true,
      stage: `Lendo malha de setores (${file.name})...`,
      percent: 10,
    });

    try {
      const rawGeo = await importCensusTractsGeometryFile(file);
      if (ctrl.signal.aborted) return;

      const built = buildCensusTractsFromGeoJson(rawGeo.data, {
        sourceName: rawGeo.sourceName,
        tabularJoin: parsedTabularCacheRef.current,
        filterMunicipalityCode: filterVitoriaOnly ? VITORIA_IBGE_MUNICIPALITY_CODE : null,
      });

      if (built.tracts.length === 0) {
        throw new Error(
          filterVitoriaOnly
            ? 'Nenhum setor censitário de Vitória (CD_MUN 3205309) encontrado no arquivo.'
            : 'Nenhum polígono de setor censitário válido encontrado no arquivo.',
        );
      }

      setDemographyTracts(built.tracts);
      setDemographyTractSource(rawGeo.sourceName);
      setDemographyDatasetMetadata(null);
      const allWarnings = [...rawGeo.warnings, ...built.warnings];
      if (demographyNeighborhoods.length === 0) {
        allWarnings.push(
          'Malha oficial de Bairros (PMV) ainda não carregada — clique em "Carregar Bairros Oficiais PMV + IBGE 2022" para consolidar os indicadores por bairro.',
        );
      }
      setDemographyWarnings(allWarnings);

      if (demographyNeighborhoods.length > 0) {
        await runTractNeighborhoodSpatialJoin(
          built.tracts,
          demographyNeighborhoods,
          demographyIbgeBenchmark,
          ctrl.signal,
        );
      }

      setStatus({
        busy: false,
        message: `${built.tracts.length} setores censitários carregados (${rawGeo.sourceName})`,
        error: null,
      });
    } catch (err) {
      if (!isAbortError(err)) {
        const msg =
          err instanceof Error ? err.message : 'Falha ao importar malha de setores censitários.';
        setDemographyError(msg);
        setStatus({busy: false, message: 'Erro nos setores censitários', error: msg});
      }
    } finally {
      if (demographyAbortRef.current === ctrl) {
        demographyAbortRef.current = null;
      }
      setDemographyLoading(false);
      setDemographyProgress(null);
    }
  };

  const handleLoadTractsFromUrl = async (url: string, filterVitoriaOnly: boolean) => {
    demographyAbortRef.current?.abort();
    const ctrl = new AbortController();
    demographyAbortRef.current = ctrl;

    setDemographyLoading(true);
    setDemographyError(null);
    setDemographyProgress({
      active: true,
      stage: 'Consultando endpoint GeoJSON de setores censitários...',
      percent: 15,
    });

    try {
      const built = await fetchCensusTractsFromUrl(url, {
        tabularJoin: parsedTabularCacheRef.current,
        filterMunicipalityCode: filterVitoriaOnly ? VITORIA_IBGE_MUNICIPALITY_CODE : null,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;

      if (built.tracts.length === 0) {
        throw new Error('Nenhum setor censitário válido retornado pelo endpoint informado.');
      }

      setDemographyTracts(built.tracts);
      setDemographyTractSource(`Endpoint externo (${url.trim()})`);
      setDemographyDatasetMetadata(null);
      setDemographyWarnings(built.warnings);

      if (demographyNeighborhoods.length > 0) {
        await runTractNeighborhoodSpatialJoin(
          built.tracts,
          demographyNeighborhoods,
          demographyIbgeBenchmark,
          ctrl.signal,
        );
      }

      setStatus({
        busy: false,
        message: `${built.tracts.length} setores censitários carregados do endpoint`,
        error: null,
      });
    } catch (err) {
      if (!isAbortError(err)) {
        const msg =
          err instanceof Error ? err.message : 'Falha ao consultar endpoint de setores.';
        setDemographyError(msg);
      }
    } finally {
      if (demographyAbortRef.current === ctrl) {
        demographyAbortRef.current = null;
      }
      setDemographyLoading(false);
      setDemographyProgress(null);
    }
  };

  const handleImportTractsTabularFile = async (file: File, filterVitoriaOnly: boolean) => {
    demographyAbortRef.current?.abort();
    const ctrl = new AbortController();
    demographyAbortRef.current = ctrl;

    setDemographyLoading(true);
    setDemographyError(null);
    setDemographyProgress({
      active: true,
      stage: `Processando tabela IBGE (${file.name})...`,
      percent: 15,
    });

    try {
      const parsed = await importIbgeTabularFile(file, {
        filterMunicipalityCode: filterVitoriaOnly ? VITORIA_IBGE_MUNICIPALITY_CODE : null,
      });
      if (ctrl.signal.aborted) return;

      parsedTabularCacheRef.current = parsed;
      setDemographyTabularSource(parsed.sourceName);
      const nextWarnings = [...parsed.warnings];
      if (parsed.suppressedCellsCount > 0) {
        nextWarnings.push(
          `${parsed.suppressedCellsCount} célula(s) com sigilo estatístico IBGE (X / .. / -) preservadas como "Sem dados" (nunca convertidas em zero).`,
        );
      }

      if (demographyTracts.length > 0) {
        const joined = applyTabularJoinToCensusTracts(demographyTracts, parsed);
        setDemographyTracts(joined.tracts);
        setDemographyDatasetMetadata(null);
        if (joined.unmatchedCount > 0) {
          nextWarnings.push(
            `${joined.unmatchedCount} setor(es) da malha não encontraram correspondência por CD_SETOR na tabela.`,
          );
        }
        setDemographyWarnings(nextWarnings);

        if (demographyNeighborhoods.length > 0) {
          await runTractNeighborhoodSpatialJoin(
            joined.tracts,
            demographyNeighborhoods,
            demographyIbgeBenchmark,
            ctrl.signal,
          );
        }

        setStatus({
          busy: false,
          message: `Tabela IBGE vinculada a ${joined.matchedCount} setor(es) censitário(s)`,
          error: null,
        });
      } else {
        nextWarnings.push(
          `Tabela carregada (${parsed.rows.length} registros). Importe agora a malha geométrica de setores (.geojson/.zip) para espacializar os dados.`,
        );
        setDemographyWarnings(nextWarnings);
        setStatus({
          busy: false,
          message: `Tabela IBGE carregada (${parsed.rows.length} setores) — aguardando malha geométrica`,
          error: null,
        });
      }
    } catch (err) {
      if (!isAbortError(err)) {
        const msg =
          err instanceof Error ? err.message : 'Falha ao importar tabela IBGE Censo 2022.';
        setDemographyError(msg);
      }
    } finally {
      if (demographyAbortRef.current === ctrl) {
        demographyAbortRef.current = null;
      }
      setDemographyLoading(false);
      setDemographyProgress(null);
    }
  };

  const handleCancelDemographyLoading = () => {
    demographyAbortRef.current?.abort();
    demographyAbortRef.current = null;
    setDemographyLoading(false);
    setDemographyProgress(null);
    setDemographyError('Processamento demográfico cancelado pelo usuário.');
  };

  const handleLocateNeighborhood = (neighborhoodId: string) => {
    const nb = demographyNeighborhoods.find((n) => n.neighborhoodId === neighborhoodId);
    if (!nb) return;
    setSelectedDemographyNeighborhoodId(neighborhoodId);
    setDemographyThematicConfig((prev) =>
      prev.enabled ? prev : {...prev, enabled: true, displayUnit: 'neighborhoods'},
    );
    const bbox =
      nb.bbox ??
      computeBbox({
        type: 'FeatureCollection',
        features: [nb.geometry],
      });
    if (bbox) {
      setFitBoundsTrigger({bbox, nonce: Date.now()});
    }
    setStatus({
      busy: false,
      message: `Bairro "${nb.name}" localizado no mapa`,
      error: null,
    });
  };

  const handleSetNeighborhoodAsStudyArea = (neighborhoodId: string) => {
    const nb = demographyNeighborhoods.find((n) => n.neighborhoodId === neighborhoodId);
    if (!nb) return;
    handleSetAsStudyArea({
      layerId: 'geovix-demo-neighborhoods',
      layerName: `Bairro ${nb.name}`,
      feature: {
        ...nb.geometry,
        properties: {
          ...(nb.geometry.properties ?? {}),
          nome: `Bairro ${nb.name}`,
          nome_bairro: nb.name,
          tipo_delimitacao: 'poligono',
        },
      },
    });
  };

  const handleViewNeighborhoodTracts = (neighborhoodId: string) => {
    setSelectedDemographyNeighborhoodId(neighborhoodId);
    setFilterTractsByNeighborhoodId(neighborhoodId);
    setDemographyMode('tracts');
    if (demographyTracts.length > 0) {
      setDemographyThematicConfig((prev) => ({
        ...prev,
        enabled: true,
        displayUnit: 'tracts',
      }));
    }
    setRightOpen(true);
    setRightTab('demography');
  };

  const handleToggleCompareNeighborhood = (neighborhoodId: string) => {
    setCompareNeighborhoodIds((prev) =>
      prev.includes(neighborhoodId)
        ? prev.filter((id) => id !== neighborhoodId)
        : [...prev, neighborhoodId],
    );
  };

  const handleCompareNeighborhoodFromInspect = (neighborhoodId: string) => {
    setSelectedDemographyNeighborhoodId(neighborhoodId);
    setCompareNeighborhoodIds((prev) =>
      prev.includes(neighborhoodId) ? prev : [...prev, neighborhoodId],
    );
    setDemographyMode('neighborhoods');
    setRightOpen(true);
    setRightTab('demography');
  };

  const handleExportDemographyCsv = () => {
    if (demographyNeighborhoodIndicators.length === 0) return;
    exportDemographyCsv({
      projectName: project.name,
      indicators: demographyNeighborhoodIndicators,
      auditSummary: demographyAuditSummary,
      ibgeBenchmark: demographyIbgeBenchmark,
      datasetMetadata: demographyDatasetMetadata,
      comparison: neighborhoodComparisonResult,
      studyAreaDemography,
      isochroneDemography,
      neighborhoodSourceLabel: demographyNeighborhoodSource,
      tractSourceLabel: demographyTractSource,
      tabularSourceLabel: demographyTabularSource,
    });
    setStatus({
      busy: false,
      message: 'Indicadores demográficos por bairro (IBGE 2022) exportados em CSV',
      error: null,
    });
  };

  const handleExportDemographyJson = () => {
    if (demographyNeighborhoodIndicators.length === 0) return;
    exportDemographyJson({
      projectName: project.name,
      indicators: demographyNeighborhoodIndicators,
      auditSummary: demographyAuditSummary,
      ibgeBenchmark: demographyIbgeBenchmark,
      datasetMetadata: demographyDatasetMetadata,
      comparison: neighborhoodComparisonResult,
      studyAreaDemography,
      isochroneDemography,
      neighborhoodSourceLabel: demographyNeighborhoodSource,
      tractSourceLabel: demographyTractSource,
      tabularSourceLabel: demographyTabularSource,
    });
    setStatus({
      busy: false,
      message: 'Base demográfica e auditoria IBGE 2022 exportadas em JSON',
      error: null,
    });
  };

  const handleLocateCensusTract = (tractId: string) => {
    const tract = demographyTracts.find((t) => t.tractId === tractId);
    if (!tract) return;
    if (demographyAuditFilterMode === 'none') {
      setDemographyAuditFilterMode('all-divergences');
    }
    const bbox =
      tract.bbox ??
      computeBbox({
        type: 'FeatureCollection',
        features: [tract.geometry],
      });
    if (bbox) {
      setFitBoundsTrigger({bbox, nonce: Date.now()});
    }
    setStatus({
      busy: false,
      message: `Setor censitário ${tract.tractId} localizado no mapa`,
      error: null,
    });
  };

  const handleExportDemographyAuditCsv = () => {
    if (!demographyAuditSummary || demographyTracts.length === 0) return;
    exportDemographyAuditCsv({
      projectName: project.name,
      tracts: demographyTracts,
      correspondences: demographyCorrespondences,
      auditSummary: demographyAuditSummary,
      neighborhoodSourceLabel: demographyNeighborhoodSource,
      tractSourceLabel: demographyTractSource,
    });
    setStatus({
      busy: false,
      message: 'Relatório de auditoria espacial Setor × Bairro exportado em CSV',
      error: null,
    });
  };

  const handleExportDemographyAuditJson = () => {
    if (!demographyAuditSummary || demographyTracts.length === 0) return;
    exportDemographyAuditJson({
      projectName: project.name,
      tracts: demographyTracts,
      correspondences: demographyCorrespondences,
      auditSummary: demographyAuditSummary,
      neighborhoodSourceLabel: demographyNeighborhoodSource,
      tractSourceLabel: demographyTractSource,
    });
    setStatus({
      busy: false,
      message: 'Relatório completo de auditoria espacial Setor × Bairro exportado em JSON',
      error: null,
    });
  };

  // ============================================================
  // FASE 9.2: HANDLERS E MEMOS DE CAPACIDADE URBANÍSTICA & BDGIS
  // ============================================================

  const urbanPublicBuildingSource = useMemo<BuildingSourceDatasetInfo | null>(() => {
    if (!urbanScopeBundle) return null;
    return buildPublicPmvBuildingSourceInfo(
      urbanScopeBundle.buildingsPublic,
      urbanScopeBundle.fetchedAt,
    );
  }, [urbanScopeBundle]);

  const urbanActiveBuildingSource = useMemo<BuildingSourceDatasetInfo | null>(() => {
    if (urbanActiveBuildingSourceType === 'bdgis-file' && urbanInstitutionalBuildingSource) {
      return urbanInstitutionalBuildingSource;
    }
    if (urbanActiveBuildingSourceType === 'bdgis-enterprise' && bdgisSqlBuildingSource) {
      return bdgisSqlBuildingSource;
    }
    return urbanPublicBuildingSource;
  }, [
    urbanActiveBuildingSourceType,
    urbanInstitutionalBuildingSource,
    bdgisSqlBuildingSource,
    urbanPublicBuildingSource,
  ]);

  const urbanStudyAreaCapacity = useMemo(() => {
    const sf = studyAreaLayer?.data.features[0] ?? null;
    if (!sf || !urbanAnalysisResult) return null;
    return computeStudyAreaCapacity(sf, urbanAnalysisResult);
  }, [studyAreaLayer, urbanAnalysisResult]);

  const urbanClassification = useMemo(() => {
    if (!urbanAnalysisResult) return null;
    return classifyUrbanCapacity(urbanAnalysisResult, urbanThematicConfig);
  }, [urbanAnalysisResult, urbanThematicConfig]);

  const urbanThematicGeoJson = useMemo(() => {
    if (!urbanThematicConfig.enabled || !urbanAnalysisResult || !urbanClassification) {
      return null;
    }
    return buildUrbanCapacityThematicGeoJson({
      analysis: urbanAnalysisResult,
      classification: urbanClassification,
      selectedLotId: selectedUrbanLotId,
    });
  }, [
    urbanThematicConfig.enabled,
    urbanAnalysisResult,
    urbanClassification,
    selectedUrbanLotId,
  ]);

  const urbanLotZonesGeoJson = useMemo(() => {
    if (!highlightedUrbanLotZonesId || !urbanAnalysisResult || !urbanScopeBundle) {
      return null;
    }
    const lot = urbanAnalysisResult.lots.find((l) => l.lotId === highlightedUrbanLotZonesId) ?? null;
    return buildLotZonePortionsGeoJson(lot, urbanScopeBundle.zoning);
  }, [highlightedUrbanLotZonesId, urbanAnalysisResult, urbanScopeBundle]);

  const handleLoadPmvUrbanScope = async (mode: 'study-area' | 'viewport') => {
    let bbox: [number, number, number, number] | null = null;
    let studyFeature: Feature<Geometry> | null = null;
    let label = '';

    if (mode === 'study-area') {
      const sf = studyAreaLayer?.data.features[0] ?? null;
      if (!sf) {
        setUrbanError('Defina uma Área de Estudo antes de carregar o recorte.');
        return;
      }
      studyFeature = sf;
      bbox = computeBbox(studyAreaLayer!.data);
      label = 'Área de Estudo ativa';
    } else {
      const map = mapInstanceRef.current;
      if (map) {
        const b = map.getBounds();
        bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
        label = 'Extensão visível do mapa';
      } else {
        bbox = [-40.33, -20.33, -40.29, -20.29];
        label = 'Vitória — recorte inicial';
      }
    }

    if (!bbox) {
      setUrbanError('Não foi possível determinar a extensão geográfica para consulta.');
      return;
    }

    urbanAbortRef.current?.abort();
    const controller = new AbortController();
    urbanAbortRef.current = controller;
    setUrbanLoading(true);
    setUrbanError(null);
    setUrbanProgress({active: true, stage: 'Consultando bases oficiais da PMV...', percent: 5});

    try {
      const bundle = await fetchPmvUrbanCapacityScopeBundle({
        bbox,
        studyFeature,
        signal: controller.signal,
        onProgress: setUrbanProgress,
      });
      setUrbanScopeBundle(bundle);
      setUrbanScopeLabel(label);
      setUrbanAnalysisResult(null);
      setHighlightedUrbanLotZonesId(null);
      setSelectedUrbanLotId(null);
      setUrbanProgress({active: false, stage: 'Recorte PMV carregado.', percent: 100});
      setStatus({
        busy: false,
        message: `Fase 9.2: ${bundle.lots.features.length} lotes, ${bundle.blocks.features.length} quadras e ${bundle.zoning.features.length} zonas carregadas`,
        error: null,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setUrbanProgress(null);
        return;
      }
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao consultar serviços oficiais PMV.',
      );
      setUrbanProgress(null);
    } finally {
      setUrbanLoading(false);
    }
  };

  const handleCancelUrbanLoad = () => {
    urbanAbortRef.current?.abort();
    urbanAbortRef.current = null;
    setUrbanLoading(false);
    setUrbanCalculating(false);
    setUrbanProgress(null);
  };

  const handleRunUrbanCalculation = async () => {
    if (!urbanScopeBundle || urbanScopeBundle.lots.features.length === 0) {
      setUrbanError('Carregue primeiro o recorte de lotes oficiais da PMV.');
      return;
    }
    const activeTable =
      urbanParameterMode === 'simulation' ? urbanSimulationTable : urbanNormativeTable;

    urbanAbortRef.current?.abort();
    const controller = new AbortController();
    urbanAbortRef.current = controller;
    setUrbanCalculating(true);
    setUrbanError(null);
    setUrbanProgress({active: true, stage: 'Preparando lotes e quadras...', percent: 10});

    try {
      const parcels = extractParcelRecords(
        urbanScopeBundle.lots,
        urbanScopeBundle.blocks,
        urbanScopeBundle.neighborhoods,
      );
      const result = await computeUrbanCapacityAnalysisAsync({
        parcels,
        zoningFc: urbanScopeBundle.zoning,
        neighborhoodsFc: urbanScopeBundle.neighborhoods,
        parameterTable: activeTable,
        activeBuildingSource: urbanActiveBuildingSource,
        secondaryPublicBuildingSource:
          urbanActiveBuildingSourceType === 'bdgis-file' ? urbanPublicBuildingSource : null,
        demographyIndicators: demographyNeighborhoodIndicators,
        includePortionGeometries: false,
        normativeRulesMatrix: urbanNormativeMatrix,
        useCategory: urbanSelectedUseCategory || null,
        roadHierarchy: urbanSelectedRoadHierarchy || null,
        normativeReferenceDate: urbanNormativeReferenceDate || null,
        annex15Table: urbanAnnex15Table,
        consideredHeightM:
          urbanConsideredHeightM.trim() !== '' && Number.isFinite(Number(urbanConsideredHeightM))
            ? Number(urbanConsideredHeightM)
            : null,
        over90mPolicyOverride: urbanAnnex15Over90mPolicy,
        signal: controller.signal,
        onProgress: setUrbanProgress,
      });
      setUrbanAnalysisResult(result);
      setUrbanThematicConfig((prev) => ({...prev, enabled: true}));
      setStatus({
        busy: false,
        message: `Potencial construtivo calculado para ${result.lots.length} lote(s) (${urbanParameterMode === 'simulation' ? 'Simulação' : 'Normativo'})`,
        error: null,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao calcular potencial construtivo.',
      );
    } finally {
      setUrbanCalculating(false);
      setUrbanProgress(null);
    }
  };

  const handleImportInstitutionalBuildingsFile = async (file: File) => {
    setUrbanError(null);
    try {
      const info = await importInstitutionalBuildingsFile(file);
      setUrbanInstitutionalBuildingSource(info);
      setUrbanActiveBuildingSourceType('bdgis-file');
      setStatus({
        busy: false,
        message: `Fonte institucional BDGIS carregada em sessão (${info.featureCount} feições)`,
        error: null,
      });
    } catch (err) {
      setUrbanError(
        err instanceof Error
          ? err.message
          : 'Não foi possível importar o arquivo institucional BDGIS.',
      );
    }
  };

  const handleUpdateBuildingMapping = (patch: Partial<BuildingFieldMapping>) => {
    setUrbanInstitutionalBuildingSource((prev) => {
      if (!prev) return null;
      const nextMapping: BuildingFieldMapping = {...prev.mapping, ...patch};
      return evaluateBuildingSourceInfo({
        id: prev.id,
        sourceType: prev.sourceType,
        label: prev.label,
        connectionTypeLabel: prev.connectionTypeLabel,
        crs: prev.crs,
        authStatus: prev.authStatus,
        referenceDate: prev.referenceDate,
        isRestrictedInstitutionalData: prev.isRestrictedInstitutionalData,
        featureCollection: prev.featureCollection,
        mapping: nextMapping,
        warnings: prev.warnings,
      });
    });
  };

  const handleRemoveInstitutionalBuildingData = () => {
    setUrbanInstitutionalBuildingSource(null);
    setUrbanActiveBuildingSourceType('pmv-public');
    setUrbanAnalysisResult(null);
    setStatus({
      busy: false,
      message: 'Dados institucionais BDGIS removidos da sessão atual',
      error: null,
    });
  };

  const handleValidateUrbanEnterpriseConfig = () => {
    const res = validateEnterpriseConnectionConfig(urbanEnterpriseConfig);
    setUrbanEnterpriseValidationOk(res.valid);
    setUrbanEnterpriseValidationMessage(
      res.valid
        ? 'Endpoint HTTPS validado sintaticamente. A conexão autenticada depende de backend proxy institucional ou OAuth 2.0 PKCE aprovado pelo gestor do BDGIS (sem senhas no navegador).'
        : res.errors.join(' '),
    );
  };

  const handleConnectBdgisWindows = async () => {
    if (!bdgisConnectorState.apiOriginConfigured || !bdgisConnectorState.apiOrigin) {
      setBdgisConnectorState((prev) => ({
        ...prev,
        status: 'awaiting-institutional-config',
        errorMessage:
          'API institucional ainda não configurada pela TI (variável VITE_BDGIS_API_ORIGIN ausente). Use Fonte A ou Fonte B enquanto isso.',
      }));
      return;
    }

    const client = createBdgisInstitutionalClient({
      apiOrigin: bdgisConnectorState.apiOrigin,
      allowlistOrigins: [bdgisConnectorState.apiOrigin],
    });
    setBdgisConnectorState((prev) => ({...prev, status: 'connecting', errorMessage: null}));

    try {
      const session = await client.checkAuthStatus();
      const layers = await client.listAuthorizedLayers();
      setBdgisConnectorState((prev) => ({
        ...prev,
        status: 'connected',
        accessModel: session.accessModel,
        session,
        authorizedLayers: layers,
        selectedLayerId: layers[0]?.id ?? null,
        errorMessage: null,
      }));
      setStatus({
        busy: false,
        message: `BDGIS Institucional conectado (${layers.length} camada(s) autorizada(s))`,
        error: null,
      });
    } catch (err) {
      const isBdgis = err instanceof BdgisInstitutionalError;
      setBdgisConnectorState((prev) => ({
        ...prev,
        status: isBdgis ? err.status : 'unavailable',
        session: null,
        authorizedLayers: [],
        selectedLayerId: null,
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Falha ao verificar autenticação Windows na API institucional.',
      }));
    }
  };

  const handleDisconnectBdgis = async () => {
    if (bdgisConnectorState.apiOrigin) {
      const client = createBdgisInstitutionalClient({
        apiOrigin: bdgisConnectorState.apiOrigin,
        allowlistOrigins: [bdgisConnectorState.apiOrigin],
      });
      await client.disconnect();
    }
    setBdgisSqlBuildingSource(null);
    setBdgisConnectorState(createInitialBdgisConnectorState());
    if (urbanActiveBuildingSourceType === 'bdgis-enterprise') {
      setUrbanActiveBuildingSourceType('pmv-public');
    }
    setStatus({
      busy: false,
      message: 'Sessão institucional BDGIS encerrada e dados removidos da memória',
      error: null,
    });
  };

  const handleQueryBdgisBuildings = async () => {
    if (!bdgisConnectorState.apiOrigin || bdgisConnectorState.status !== 'connected') return;
    const layer =
      bdgisConnectorState.authorizedLayers.find(
        (l) => l.id === bdgisConnectorState.selectedLayerId,
      ) ?? bdgisConnectorState.authorizedLayers[0];
    if (!layer) return;

    const sf = studyAreaLayer?.data.features[0] ?? null;
    const bbox = sf
      ? computeBbox(studyAreaLayer!.data)
      : mapInstanceRef.current
        ? ([
            mapInstanceRef.current.getBounds().getWest(),
            mapInstanceRef.current.getBounds().getSouth(),
            mapInstanceRef.current.getBounds().getEast(),
            mapInstanceRef.current.getBounds().getNorth(),
          ] as [number, number, number, number])
        : ([-40.33, -20.33, -40.29, -20.29] as [number, number, number, number]);
    if (!bbox) return;

    const client = createBdgisInstitutionalClient({
      apiOrigin: bdgisConnectorState.apiOrigin,
      allowlistOrigins: [bdgisConnectorState.apiOrigin],
    });
    setUrbanError(null);
    try {
      const resp = await client.queryBuildingsByStudyArea({
        layerId: layer.id,
        bbox,
        page: 1,
        pageSize: Math.min(250, layer.rowLimit || 250),
      });
      const sourceInfo = buildBdgisSqlBuildingSourceInfo({
        layer,
        queryResponse: resp,
        existingMapping:
          bdgisSqlBuildingSource?.id === `source-bdgis-sql-${layer.id}`
            ? bdgisSqlBuildingSource.mapping
            : undefined,
      });
      setBdgisSqlBuildingSource(sourceInfo);
      setUrbanActiveBuildingSourceType('bdgis-enterprise');
      setBdgisConnectorState((prev) => ({
        ...prev,
        lastUpdatedAt: resp.updatedAt ?? layer.updatedAt ?? new Date().toISOString(),
        lastQueriedCount: resp.featureCollection.features.length,
        warnings: resp.warnings,
        errorMessage: null,
      }));
    } catch (err) {
      const isBdgis = err instanceof BdgisInstitutionalError;
      setBdgisConnectorState((prev) => ({
        ...prev,
        status: isBdgis ? err.status : prev.status,
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Falha ao consultar edificações no BDGIS institucional.',
      }));
    }
  };

  const handleUpdateBdgisSqlMapping = (patch: Partial<BuildingFieldMapping>) => {
    setBdgisSqlBuildingSource((prev) => {
      if (!prev) return null;
      return evaluateBuildingSourceInfo({
        id: prev.id,
        sourceType: prev.sourceType,
        label: prev.label,
        connectionTypeLabel: prev.connectionTypeLabel,
        crs: prev.crs,
        authStatus: prev.authStatus,
        referenceDate: prev.referenceDate,
        isRestrictedInstitutionalData: prev.isRestrictedInstitutionalData,
        featureCollection: prev.featureCollection,
        mapping: {...prev.mapping, ...patch},
        warnings: prev.warnings,
      });
    });
  };

  const handleImportUrbanParamsFile = async (file: File, targetMode: UrbanParameterMode) => {
    setUrbanError(null);
    try {
      const imported = await importUrbanParametersFile(file, targetMode);
      const nextTable = mergeWithPendingVitoriaZones(imported);
      if (targetMode === 'simulation') {
        setUrbanSimulationTable(nextTable);
      } else {
        setUrbanNormativeTable(nextTable);
      }
      setStatus({
        busy: false,
        message: `Tabela de parâmetros (${targetMode === 'simulation' ? 'Simulação' : 'Normativo'}) atualizada a partir de ${file.name}`,
        error: null,
      });
    } catch (err) {
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao importar tabela de parâmetros CSV/JSON.',
      );
    }
  };

  const urbanMatrixAuditReport = useMemo(
    () => auditNormativeRulesMatrix(urbanNormativeMatrix),
    [urbanNormativeMatrix],
  );

  const urbanMatrixComparison = useMemo(
    () =>
      urbanPreviousMatrix
        ? compareNormativeMatrices(urbanPreviousMatrix, urbanNormativeMatrix)
        : null,
    [urbanPreviousMatrix, urbanNormativeMatrix],
  );

  const handleImportNormativeMatrixFile = async (file: File) => {
    setUrbanError(null);
    try {
      const imported = await importNormativeMatrixFile(file, 'normative');
      const audit = auditNormativeRulesMatrix(imported);
      const comparisonWithActive = compareNormativeMatrices(urbanNormativeMatrix, imported);
      setUrbanPendingMatrixReview({
        sourceFileName: file.name,
        importedAt: new Date().toISOString(),
        matrix: imported,
        audit,
        comparisonWithActive,
        hasLegacySimplifiedEntries: imported.rules.some((r) => Boolean(r.isSimplifiedLegacyImport)),
      });
      setStatus({
        busy: false,
        message: `Matriz normativa importada para revisão (${imported.rules.length} regras, ${audit.conflictsCount} conflito(s)). Revise antes de ativar.`,
        error: null,
      });
    } catch (err) {
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao importar matriz normativa CSV/JSON.',
      );
    }
  };

  const handleApprovePendingMatrix = () => {
    if (!urbanPendingMatrixReview) return;
    setUrbanPreviousMatrix(urbanNormativeMatrix);
    setUrbanNormativeMatrix({
      ...urbanPendingMatrixReview.matrix,
      isActivatedInNormativeMode: true,
    });
    setUrbanPendingMatrixReview(null);
    setUrbanAnalysisResult(null);
    setStatus({
      busy: false,
      message: `Matriz normativa "${urbanPendingMatrixReview.sourceFileName}" ativada no Modo Normativo. Recalcule o potencial para aplicar.`,
      error: null,
    });
  };

  const urbanAnnex15AuditReport = useMemo(
    () => auditAnnex15SetbackTable(urbanAnnex15Table),
    [urbanAnnex15Table],
  );

  const urbanAnnex15Comparison = useMemo(
    () =>
      urbanPreviousAnnex15Table
        ? compareAnnex15Tables(urbanPreviousAnnex15Table, urbanAnnex15Table)
        : null,
    [urbanPreviousAnnex15Table, urbanAnnex15Table],
  );

  const handleImportAnnex15File = async (file: File) => {
    setUrbanError(null);
    try {
      const imported = await importAnnex15File(file, 'normative');
      const audit = auditAnnex15SetbackTable(imported);
      const comparisonWithActive = compareAnnex15Tables(urbanAnnex15Table, imported);
      setUrbanPendingAnnex15Review({
        sourceFileName: file.name,
        importedAt: new Date().toISOString(),
        table: imported,
        audit,
        comparisonWithActive,
      });
      setStatus({
        busy: false,
        message: `Anexo 15 importado para revisão (${imported.bands.length} faixas, ${audit.overlappingPairsCount} sobreposição(ões)). Revise antes de ativar.`,
        error: null,
      });
    } catch (err) {
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao importar tabela do Anexo 15 (JSON/CSV).',
      );
    }
  };

  const handleApprovePendingAnnex15 = () => {
    if (!urbanPendingAnnex15Review) return;
    setUrbanPreviousAnnex15Table(urbanAnnex15Table);
    setUrbanAnnex15Table({
      ...urbanPendingAnnex15Review.table,
      isActivatedInNormativeMode: true,
    });
    setUrbanPendingAnnex15Review(null);
    setUrbanAnalysisResult(null);
    setStatus({
      busy: false,
      message: `Tabela Anexo 15 "${urbanPendingAnnex15Review.sourceFileName}" ativada no Modo Normativo. Recalcule o potencial para aplicar.`,
      error: null,
    });
  };

  const phase923AutoLoadedRef = useRef(false);

  const handleLoadBundledPhase923Reviews = useCallback(
    async (silent = false) => {
      if (typeof fetch !== 'function') return;
      if (!silent) {
        setUrbanError(null);
      }

      const [a9Settled, a15Settled] = await Promise.allSettled([
        fetch(PHASE_923_ANEXO9_ASSET_URL).then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status} ao carregar Anexo 9`);
          return res.text();
        }),
        fetch(PHASE_923_ANEXO15_ASSET_URL).then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status} ao carregar Anexo 15`);
          return res.text();
        }),
      ]);

      const loadedNotes: string[] = [];
      const errors: string[] = [];

      if (a9Settled.status === 'fulfilled') {
        try {
          const parsedMatrix = parseNormativeMatrixJsonText(
            a9Settled.value,
            'geovix_matriz_normativa_anexo9_revisao_v01.json',
            'normative',
          );
          const existingDivs = parsedMatrix.documentaryDivergences ?? [];
          const hasPdfDiv = existingDivs.some(
            (d) => d.id === PHASE_923_PDF_PENDING_DIVERGENCES.anexo9.id,
          );
          const reviewMatrix = {
            ...parsedMatrix,
            isActivatedInNormativeMode: false,
            documentaryDivergences: hasPdfDiv
              ? existingDivs
              : [...existingDivs, PHASE_923_PDF_PENDING_DIVERGENCES.anexo9],
          };
          const audit = auditNormativeRulesMatrix(reviewMatrix);
          const comparisonWithActive = compareNormativeMatrices(
            urbanNormativeMatrix,
            reviewMatrix,
          );
          setUrbanPendingMatrixReview({
            sourceFileName: 'geovix_matriz_normativa_anexo9_revisao_v01.json',
            importedAt: new Date().toISOString(),
            matrix: reviewMatrix,
            audit,
            comparisonWithActive,
            hasLegacySimplifiedEntries: reviewMatrix.rules.some((r) =>
              Boolean(r.isSimplifiedLegacyImport),
            ),
          });
          loadedNotes.push(`Anexo 9 (${reviewMatrix.rules.length} regras em revisão)`);
        } catch (err) {
          errors.push(
            err instanceof Error ? err.message : 'Falha ao interpretar JSON do Anexo 9.',
          );
        }
      } else if (!silent) {
        errors.push(
          a9Settled.reason instanceof Error
            ? a9Settled.reason.message
            : 'Falha ao carregar JSON do Anexo 9.',
        );
      }

      if (a15Settled.status === 'fulfilled') {
        try {
          const parsedTable = parseAnnex15JsonText(
            a15Settled.value,
            'geovix_anexo15_afastamentos_revisao_v01.json',
            'normative',
          );
          const hasPdfDiv = parsedTable.divergences.some(
            (d) => d.id === PHASE_923_PDF_PENDING_DIVERGENCES.anexo15.id,
          );
          const reviewTable = {
            ...parsedTable,
            isActivatedInNormativeMode: false,
            divergences: hasPdfDiv
              ? parsedTable.divergences
              : [...parsedTable.divergences, PHASE_923_PDF_PENDING_DIVERGENCES.anexo15],
          };
          const audit = auditAnnex15SetbackTable(reviewTable);
          const comparisonWithActive = compareAnnex15Tables(urbanAnnex15Table, reviewTable);
          setUrbanPendingAnnex15Review({
            sourceFileName: 'geovix_anexo15_afastamentos_revisao_v01.json',
            importedAt: new Date().toISOString(),
            table: reviewTable,
            audit,
            comparisonWithActive,
          });
          loadedNotes.push(`Anexo 15 (${reviewTable.bands.length} faixas em revisão)`);
        } catch (err) {
          errors.push(
            err instanceof Error ? err.message : 'Falha ao interpretar JSON do Anexo 15.',
          );
        }
      } else if (!silent) {
        errors.push(
          a15Settled.reason instanceof Error
            ? a15Settled.reason.message
            : 'Falha ao carregar JSON do Anexo 15.',
        );
      }

      if (!silent && errors.length > 0) {
        setUrbanError(errors.join(' | '));
      }
      if (!silent && loadedNotes.length > 0) {
        setStatus({
          busy: false,
          message: `Pacote carregado na Área de Revisão (não ativado): ${loadedNotes.join(' e ')}.`,
          error: null,
        });
      }
    },
    [urbanAnnex15Table, urbanNormativeMatrix],
  );

  const urbanAnnex9Consolidation = useMemo(() => {
    if (!urbanAnnex9Table01 && !urbanAnnex9Table02) return null;
    const referenceMatrix = urbanPendingMatrixReview?.matrix ?? urbanNormativeMatrix;
    return consolidateAnnex9IndicesWithMatrix({
      matrix: referenceMatrix,
      table01: urbanAnnex9Table01,
      table02: urbanAnnex9Table02,
    });
  }, [urbanAnnex9Table01, urbanAnnex9Table02, urbanPendingMatrixReview, urbanNormativeMatrix]);

  const urbanMatrixLinkAudit = useMemo(() => {
    if (!urbanAnnex9Consolidation) return null;
    const referenceMatrix = urbanPendingMatrixReview?.matrix ?? urbanNormativeMatrix;
    return auditTranscriptionToMatrixLinks({
      matrix: referenceMatrix,
      consolidation: urbanAnnex9Consolidation,
    });
  }, [urbanAnnex9Consolidation, urbanPendingMatrixReview, urbanNormativeMatrix]);

  const urbanCalcCoverageReport = useMemo(
    () => buildCalculationParameterCoverageReport(urbanAnnex9Consolidation),
    [urbanAnnex9Consolidation],
  );

  const urbanSelectedLotPreliminarySim = useMemo(() => {
    if (!urbanAnalysisResult || urbanAnalysisResult.lots.length === 0) return null;
    const targetLot =
      (selectedUrbanLotId
        ? urbanAnalysisResult.lots.find((l) => l.lotId === selectedUrbanLotId)
        : null) ?? urbanAnalysisResult.lots[0];
    if (!targetLot) return null;
    const referenceMatrix = urbanPendingMatrixReview?.matrix ?? urbanNormativeMatrix;
    return prepareLotPreliminarySimulation({
      lotId: targetLot.lotId,
      cadastralCode: targetLot.cadastralCode,
      totalLotAreaM2: targetLot.effectiveAreaM2,
      zonePortions: targetLot.zonePortions.map((zp) => ({
        zoneCode: zp.zoneCode,
        effectiveAreaM2: zp.intersectionAreaM2,
        sharePct: zp.percentOfLot,
      })),
      useScenario: urbanLotUseScenario || null,
      matrix: referenceMatrix,
      consolidation: urbanAnnex9Consolidation,
    });
  }, [
    urbanAnalysisResult,
    selectedUrbanLotId,
    urbanLotUseScenario,
    urbanPendingMatrixReview,
    urbanNormativeMatrix,
    urbanAnnex9Consolidation,
  ]);

  // Fase 9.2.6: Lote selecionado e cálculo do Envelope Edificável 3D
  const envelopeSelectedLot = useMemo(() => {
    if (!urbanAnalysisResult || urbanAnalysisResult.lots.length === 0) return null;
    if (!selectedUrbanLotId) return null;
    return urbanAnalysisResult.lots.find((l) => l.lotId === selectedUrbanLotId) ?? null;
  }, [urbanAnalysisResult, selectedUrbanLotId]);

  const envelopeLotZonesGeoJson = useMemo(() => {
    if (!envelopeSelectedLot || !envelopeSelectedLot.hasMultipleZones || !urbanScopeBundle) {
      return null;
    }
    return buildLotZonePortionsGeoJson(envelopeSelectedLot, urbanScopeBundle.zoning);
  }, [envelopeSelectedLot, urbanScopeBundle]);

  // Ao trocar de lote, limpa seleção de aresta frontal anterior para evitar aplicar frente de outro lote
  const prevEnvelopeLotIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextId = envelopeSelectedLot?.lotId ?? null;
    if (prevEnvelopeLotIdRef.current !== nextId) {
      prevEnvelopeLotIdRef.current = nextId;
      setPickingEnvelopeFrontEdge(false);
      setSelectedSetbackAuditEdgeIndex(null);
      platformAbortRef.current?.abort();
      platformProfileAbortRef.current?.abort();
      setPlatformCutFillGrid(null);
      setPlatformCutFillLoading(false);
      setPlatformCutFillProgress(null);
      setPlatformCutFillError(null);
      setPlatformComparisonProfile(null);
      setPlatformComparisonProfileLoading(false);
      setPlatformCustomPolygon(null);
      setPlatformManualInitialized(false);
      slopeAbortRef.current?.abort();
      slopeSectionAbortRef.current?.abort();
      setSlopeModelResult(null);
      setSlopeLoading(false);
      setSlopeProgress(null);
      setSlopeError(null);
      setSlopeActiveSection(null);
      setSlopeSectionLoading(false);
      setPickingFreeSlopeSection(false);
      setFreeSlopeSectionDraftPts([]);
      setSlopeScenarios([]);
      if (envelopeSelectedLot) {
        setEnvelopeParams(
          createDefaultEnvelopeParams({
            lotSim: urbanSelectedLotPreliminarySim,
            lot: envelopeSelectedLot,
          }),
        );
      }
    }
  }, [envelopeSelectedLot, urbanSelectedLotPreliminarySim]);

  const envelopeResult = useMemo(() => {
    if (!envelopeSelectedLot) return null;
    return computeBuildableEnvelope3D({
      lot: envelopeSelectedLot,
      params: envelopeParams,
      zonePortionsGeoJson: envelopeLotZonesGeoJson,
      annex15Table: urbanPendingAnnex15Review?.table ?? urbanAnnex15Table,
    });
  }, [
    envelopeSelectedLot,
    envelopeParams,
    envelopeLotZonesGeoJson,
    urbanPendingAnnex15Review,
    urbanAnnex15Table,
  ]);

  const setbackAuditResult = useMemo(() => {
    if (!setbackAuditActive || !envelopeSelectedLot || !envelopeResult) return null;
    return computeSetbackAudit({
      lot: envelopeSelectedLot,
      envelopeResult,
      params: envelopeParams,
    });
  }, [setbackAuditActive, envelopeSelectedLot, envelopeResult, envelopeParams]);

  const handleExportSetbackAuditCsv = () => {
    if (!setbackAuditResult) return;
    const csv = buildSetbackAuditCsvText(setbackAuditResult);
    const safeId = (setbackAuditResult.cadastralCode || setbackAuditResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_auditoria_afastamentos_${safeId}_${setbackAuditResult.geometryMode}.csv`,
    );
    setEnvelopeExportStatusMessage('CSV da auditoria de afastamentos exportado.');
  };

  const handleExportSetbackAuditJson = () => {
    if (!setbackAuditResult) return;
    const payload = buildSetbackAuditJsonPayload(setbackAuditResult);
    const safeId = (setbackAuditResult.cadastralCode || setbackAuditResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'}),
      `geovix_auditoria_afastamentos_${safeId}_${setbackAuditResult.geometryMode}.json`,
    );
    setEnvelopeExportStatusMessage('JSON da auditoria de afastamentos exportado.');
  };

  const handleExportSetbackAuditGeoJson = () => {
    if (!setbackAuditResult) return;
    const fc = buildSetbackAuditGeoJson(setbackAuditResult);
    const safeId = (setbackAuditResult.cadastralCode || setbackAuditResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json'}),
      `geovix_auditoria_afastamentos_${safeId}_${setbackAuditResult.geometryMode}.geojson`,
    );
    setEnvelopeExportStatusMessage('GeoJSON da auditoria de afastamentos exportado.');
  };

  // Fase 9.2.7.4: Cálculo instantâneo de corte/aterro sobre a grade nativa em memória (sem reler GeoTIFF ao variar cota/modo/parâmetros geotécnicos)
  const platformCutFillResult = useMemo(() => {
    if (!platformCutFillGrid || !envelopeSelectedLot) return null;
    return evaluatePlatformCutFill({
      grid: platformCutFillGrid,
      lotId: envelopeSelectedLot.lotId,
      cadastralCode: envelopeSelectedLot.cadastralCode ?? null,
      elevationMode: platformElevationMode,
      manualElevationM: platformManualElevationM,
      buildingHeightM: envelopeParams.buildingHeightM.value ?? 0,
      geotechParams: platformGeotechParams,
    });
  }, [
    platformCutFillGrid,
    envelopeSelectedLot,
    platformElevationMode,
    platformManualElevationM,
    envelopeParams.buildingHeightM.value,
    platformGeotechParams,
  ]);

  const handleUpdateEnvelopeParams = (patch: Partial<BuildableEnvelopeParams>) => {
    setEnvelopeParams((prev) => ({...prev, ...patch}));
  };

  const handleToggleEnvelopeFrontEdgeIndex = (edgeIndex: number) => {
    setEnvelopeParams((prev) => {
      const exists = prev.frontEdgeIndices.includes(edgeIndex);
      const next = exists
        ? prev.frontEdgeIndices.filter((i) => i !== edgeIndex)
        : [...prev.frontEdgeIndices, edgeIndex].sort((a, b) => a - b);
      return {
        ...prev,
        frontMode: next.length > 0 ? 'manual-edge' : 'unidentified',
        frontEdgeIndices: next,
      };
    });
  };

  const handleFocusEnvelopeCameraPreset = (preset: 'top' | 'oblique') => {
    if (!envelopeResult) return;
    const [lng, lat] = envelopeResult.originWgs84;
    setEnvelopeVisible(true);
    setFlyToTrigger({
      lng,
      lat,
      zoom: preset === 'top' ? 19 : 19.3,
      pitch: preset === 'top' ? 0 : 58,
      bearing: preset === 'top' ? 0 : -32,
      nonce: Date.now(),
    });
  };

  const handleSaveEnvelopeScenario = (name: string) => {
    if (!envelopeResult) return;
    const sc = createEnvelopeScenario(name, envelopeParams, envelopeResult);
    setEnvelopeScenarios((prev) => [...prev, sc]);
    setEnvelopeExportStatusMessage(`Cenário "${sc.name}" salvo.`);
  };

  const handleDeleteEnvelopeScenario = (id: string) => {
    setEnvelopeScenarios((prev) => prev.filter((s) => s.id !== id));
  };

  const triggerEnvelopeDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportEnvelopeJson = () => {
    if (!envelopeResult) return;
    const payload = buildEnvelopeJsonExportPayload(
      envelopeResult,
      envelopeParams,
      envelopeScenarios,
    );
    const safeId = (envelopeResult.cadastralCode || envelopeResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'}),
      `geovix_envelope_3d_${safeId}.json`,
    );
    setEnvelopeExportStatusMessage('JSON de diagnóstico e CRS exportado.');
  };

  const handleExportEnvelopeCsv = () => {
    if (!envelopeResult) return;
    const csv = buildEnvelopeCsvExportText(envelopeResult, envelopeScenarios);
    const safeId = (envelopeResult.cadastralCode || envelopeResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_envelope_3d_${safeId}.csv`,
    );
    setEnvelopeExportStatusMessage('CSV de indicadores exportado.');
  };

  const handleExportEnvelopeGlb = async () => {
    if (!envelopeResult) return;
    setExportingEnvelopeGlb(true);
    setEnvelopeExportStatusMessage(null);
    try {
      const {blob, fileName} = await exportEnvelopeGlb(envelopeResult, {
        opacity: envelopeParams.opacity,
      });
      triggerEnvelopeDownload(blob, fileName);
      setEnvelopeExportStatusMessage(`GLB 3D exportado (${fileName}).`);
    } catch (err) {
      setEnvelopeExportStatusMessage(
        err instanceof Error ? `Erro GLB: ${err.message}` : 'Falha ao gerar GLB.',
      );
    } finally {
      setExportingEnvelopeGlb(false);
    }
  };

  const handleExportEnvelopePng = () => {
    const map = mapInstanceRef.current;
    if (!map || !envelopeResult) {
      setEnvelopeExportStatusMessage('Mapa não disponível para captura PNG.');
      return;
    }
    try {
      exportMapCanvasToPng(map.getCanvas(), {
        title: `Envelope Edificável 3D — ${envelopeResult.cadastralCode || envelopeResult.lotId}`,
        includeHeader: true,
        scaleLabel: `${envelopeResult.crsProjected} → ${envelopeResult.crsDisplay}`,
        coordsLabel: `${envelopeResult.originWgs84[1].toFixed(5)}, ${envelopeResult.originWgs84[0].toFixed(5)}`,
        credits: `${envelopeResult.labelDisclaimer} · GeoVix GIS 3D`,
      });
      setEnvelopeExportStatusMessage('Captura PNG do mapa exportada.');
    } catch {
      setEnvelopeExportStatusMessage('Falha ao capturar PNG do mapa.');
    }
  };

  // =========================================================================
  // FASE 9.2.7: IMPORTAÇÃO, PERSISTÊNCIA (INDEXEDDB) E CONTROLE DE MDT LOCAL
  // =========================================================================

  useEffect(() => {
    let cancelled = false;
    ensureLocalMdtProtocolsRegistered();
    void loadAllLocalMdtsFromIdb().then((records) => {
      if (cancelled || records.length === 0) return;
      for (const rec of records) {
        registerLocalMdtDataset(rec.dataset);
      }
      setLocalMdtLayers(records.map((r) => r.config));
      setLocalMdtRevision((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleZoomToLocalMdtLayer = useCallback(
    (id: string) => {
      const target = localMdtLayers.find((l) => l.id === id);
      if (!target) return;
      const [w, s, e, n] = target.metadata.bboxWgs84;
      setFitBoundsTrigger({
        bbox: [w, s, e, n],
        nonce: Date.now(),
      });
    },
    [localMdtLayers],
  );

  const handleImportLocalMdtFile = useCallback(async (file: File) => {
    localMdtAbortRef.current?.abort();
    const controller = new AbortController();
    localMdtAbortRef.current = controller;
    setLocalMdtImportError(null);
    setLocalMdtImportProgress({
      active: true,
      stage: 'Preparando leitura do GeoTIFF...',
      percent: 2,
      fileName: file.name,
    });

    try {
      ensureLocalMdtProtocolsRegistered();
      const dataset = await importGeoTiffMdtFile(file, {
        signal: controller.signal,
        onProgress: (prog) => setLocalMdtImportProgress(prog),
      });

      const newConfig: LocalMdtLayerConfig = {
        id: dataset.id,
        metadata: dataset.metadata,
        visible: true,
        opacity: 0.72,
        palette: 'hypsometric',
        useAsTerrain3d: false,
      };

      const idbResult = await saveLocalMdtToIdb(dataset, newConfig);
      dataset.metadata.persistedInIndexedDb = idbResult.saved;
      newConfig.metadata.persistedInIndexedDb = idbResult.saved;
      if (idbResult.warning) {
        dataset.metadata.warnings.push(idbResult.warning);
        newConfig.metadata.warnings = [...dataset.metadata.warnings];
      }

      registerLocalMdtDataset(dataset);
      setLocalMdtLayers((prev) => [...prev, newConfig]);
      setLocalMdtRevision((v) => v + 1);
      setLocalMdtImportProgress(null);

      const [w, s, e, n] = dataset.metadata.bboxWgs84;
      setFitBoundsTrigger({
        bbox: [w, s, e, n],
        nonce: Date.now(),
      });

      setStatus({
        busy: false,
        message: `MDT importado localmente: ${dataset.metadata.fileName} (${dataset.metadata.horizontalEpsg || 'CRS local'} · ${dataset.metadata.width}×${dataset.metadata.height} px).`,
        error: null,
      });
    } catch (err) {
      setLocalMdtImportProgress(null);
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLocalMdtImportError('Importação cancelada pelo usuário.');
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Falha ao importar arquivo GeoTIFF.';
      setLocalMdtImportError(msg);
      setStatus({
        busy: false,
        message: 'Falha na importação do MDT local',
        error: msg,
      });
    }
  }, []);

  const handleCancelLocalMdtImport = useCallback(() => {
    localMdtAbortRef.current?.abort();
    setLocalMdtImportProgress(null);
  }, []);

  const handleUpdateLocalMdtLayer = useCallback(
    (id: string, patch: Partial<Omit<LocalMdtLayerConfig, 'id' | 'metadata'>>) => {
      setLocalMdtLayers((prev) => {
        const next = prev.map((layer) => {
          if (patch.useAsTerrain3d === true && layer.id !== id) {
            const updated = {...layer, useAsTerrain3d: false};
            void updateLocalMdtConfigInIdb(updated);
            return updated;
          }
          if (layer.id !== id) return layer;
          const updated = {...layer, ...patch};
          void updateLocalMdtConfigInIdb(updated);
          return updated;
        });
        return next;
      });
      if (patch.useAsTerrain3d === true) {
        setActiveLocalMdtId(id);
        mutateProject((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            terrain3d: {
              ...DEFAULT_TERRAIN_SETTINGS,
              ...(prev.settings.terrain3d ?? {}),
              enabled: true,
            },
          },
        }));
      } else if (patch.useAsTerrain3d === false) {
        setActiveLocalMdtId(null);
      }
      setLocalMdtRevision((v) => v + 1);
    },
    [mutateProject],
  );

  const handleRemoveLocalMdtLayer = useCallback((id: string) => {
    const removedFileName = getLocalMdtDataset(id)?.metadata?.fileName ?? null;
    unregisterLocalMdtDataset(id);
    clearNativeZonalWindowCache();
    clearPlatformCutFillCache();
    clearSlopeModelingCache();
    setPlatformCutFillGrid((prev) => (prev?.datasetId === id ? null : prev));
    setPlatformComparisonProfile((prev) =>
      prev && (!removedFileName || prev.sourceName === removedFileName) ? null : prev,
    );
    setSlopeModelResult((prev) =>
      prev && (!removedFileName || prev.sourceName === removedFileName) ? null : prev,
    );
    setSlopeActiveSection((prev) =>
      prev && (!removedFileName || prev.sourceName === removedFileName) ? null : prev,
    );
    setLocalMdtLayers((prev) => {
      const next = prev.filter((l) => l.id !== id);
      const nextActive = next.find((l) => l.useAsTerrain3d);
      setActiveLocalMdtId(nextActive?.id ?? null);
      return next;
    });
    setLocalMdtRevision((v) => v + 1);
    void deleteLocalMdtFromIdb(id);
  }, []);

  const localMdtNativeIds = useMemo(
    () =>
      localMdtLayers
        .filter((l) => Boolean(getLocalMdtDataset(l.id)?.nativeSource))
        .map((l) => l.id),
    [localMdtLayers, localMdtRevision],
  );

  const handleReattachLocalMdtFile = useCallback(async (id: string, file: File) => {
    const ds = getLocalMdtDataset(id);
    if (!ds) {
      setLocalMdtImportError('Camada MDT não encontrada em memória para reanexação.');
      return;
    }
    setLocalMdtImportError(null);
    try {
      await reattachLocalMdtNativeFile(ds, file);
      clearNativeZonalWindowCache();
      setLocalMdtRevision((v) => v + 1);
    } catch (err) {
      setLocalMdtImportError(
        err instanceof Error
          ? err.message
          : 'Falha ao reanexar o arquivo GeoTIFF original.',
      );
    }
  }, []);

  const resolvePreferredLocalMdtLayer = useCallback(() => {
    if (localMdtLayers.length === 0) return null;
    const ordered = [
      ...localMdtLayers.filter((l) => l.useAsTerrain3d),
      ...localMdtLayers.filter((l) => !l.useAsTerrain3d && l.visible),
      ...localMdtLayers.filter((l) => !l.useAsTerrain3d && !l.visible),
    ];
    for (const layer of ordered) {
      if (getLocalMdtDataset(layer.id)) return layer;
    }
    return null;
  }, [localMdtLayers, localMdtRevision]);

  const selectedLotMdtStats = useMemo<LotMdtTerrainStats | null>(() => {
    if (!envelopeSelectedLot || localMdtLayers.length === 0) return null;
    const ordered = [
      ...localMdtLayers.filter((l) => l.useAsTerrain3d),
      ...localMdtLayers.filter((l) => !l.useAsTerrain3d && l.visible),
      ...localMdtLayers.filter((l) => !l.useAsTerrain3d && !l.visible),
    ];
    for (const layer of ordered) {
      const ds = getLocalMdtDataset(layer.id);
      if (!ds) continue;
      const stats = computeLotMdtTerrainStats(ds, envelopeSelectedLot.geometry);
      if (stats.covered) return stats;
    }
    return null;
  }, [envelopeSelectedLot, localMdtLayers, localMdtRevision]);

  const preferredLocalMdtLayer = useMemo(
    () => resolvePreferredLocalMdtLayer(),
    [resolvePreferredLocalMdtLayer],
  );
  const preferredLocalMdtDataset = useMemo(
    () => (preferredLocalMdtLayer ? getLocalMdtDataset(preferredLocalMdtLayer.id) : null),
    [preferredLocalMdtLayer, localMdtRevision],
  );
  const platformHasMdtDataset = Boolean(preferredLocalMdtDataset);
  const platformHasNativeHandle = Boolean(preferredLocalMdtDataset?.nativeSource);

  const handleUseStudyPolygonAsPlatformCustom = useCallback(() => {
    const feat = studyAreaLayer?.data.features[0];
    if (!feat || (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon')) {
      setPlatformCutFillError('Desenhe ou defina um polígono como Área de Estudo primeiro.');
      return;
    }
    setPlatformCustomPolygon(feat as Feature<Polygon | MultiPolygon>);
    setPlatformDomainKind('custom-polygon');
    setPlatformCutFillError(null);
  }, [studyAreaLayer]);

  const handleCancelPlatformCutFill = useCallback(() => {
    platformAbortRef.current?.abort();
    setPlatformCutFillLoading(false);
    setPlatformCutFillProgress(null);
  }, []);

  const handleComputePlatformCutFill = useCallback(async () => {
    if (!envelopeSelectedLot) return;
    const layer = resolvePreferredLocalMdtLayer();
    const ds = layer ? getLocalMdtDataset(layer.id) : null;
    if (!ds) {
      setPlatformCutFillError('Importe um arquivo MDT GeoTIFF local antes de calcular corte/aterro.');
      return;
    }

    const domainFeature = resolvePlatformDomainFeature({
      domainKind: platformDomainKind,
      lotFeature: envelopeSelectedLot.geometry,
      envelopeResult,
      customPolygonFeature: platformCustomPolygon,
    });
    if (!domainFeature) {
      setPlatformCutFillError(
        platformDomainKind === 'custom-polygon'
          ? 'Selecione ou utilize um polígono da Área de Estudo para este domínio.'
          : 'Não foi possível resolver a geometria do domínio selecionado.',
      );
      return;
    }

    platformAbortRef.current?.abort();
    const ctrl = new AbortController();
    platformAbortRef.current = ctrl;
    setPlatformCutFillLoading(true);
    setPlatformCutFillError(null);
    setPlatformCutFillProgress({stage: 'Preparando janela nativa do MDT...', pct: 5});
    setPlatformComparisonProfile(null);

    try {
      const grid = await buildPlatformCutFillGrid({
        dataset: ds,
        domainKind: platformDomainKind,
        domainFeature,
        allowResampledApprox: platformAllowResampledApprox,
        integrationMethod: platformIntegrationMethod,
        signal: ctrl.signal,
        onProgress: (stage, pct) => {
          if (!ctrl.signal.aborted) {
            setPlatformCutFillProgress({stage, pct});
          }
        },
      });
      if (!ctrl.signal.aborted) {
        setPlatformCutFillGrid(grid);
        if (!platformManualInitialized) {
          setPlatformManualElevationM(grid.meanElevationM);
          setPlatformManualInitialized(true);
        }
        setEnvelopeVisible(true);
        setPlatformCutFillLoading(false);
        setPlatformCutFillProgress(null);
      }
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err)) return;
      setPlatformCutFillError(
        err instanceof Error
          ? err.message
          : 'Falha ao processar a grade altimétrica da plataforma.',
      );
      setPlatformCutFillLoading(false);
      setPlatformCutFillProgress(null);
    }
  }, [
    envelopeSelectedLot,
    resolvePreferredLocalMdtLayer,
    platformDomainKind,
    envelopeResult,
    platformCustomPolygon,
    platformAllowResampledApprox,
    platformIntegrationMethod,
    platformManualInitialized,
  ]);

  const handleUpdatePlatformLayerVisibility = useCallback(
    (patch: Partial<PlatformLayerVisibility>) => {
      setPlatformLayerVisibility((prev) => ({...prev, ...patch}));
      if (patch.showNaturalMdt !== undefined && preferredLocalMdtLayer) {
        const nextVis = patch.showNaturalMdt;
        setLocalMdtLayers((prev) =>
          prev.map((l) =>
            l.id === preferredLocalMdtLayer.id ? {...l, visible: nextVis} : l,
          ),
        );
      }
    },
    [preferredLocalMdtLayer],
  );

  const handleGeneratePlatformComparisonProfile = useCallback(async () => {
    if (!envelopeSelectedLot || !platformCutFillResult) return;
    const layer = resolvePreferredLocalMdtLayer();
    const ds = layer ? getLocalMdtDataset(layer.id) : null;
    if (!ds) return;

    const domainFeature = resolvePlatformDomainFeature({
      domainKind: platformDomainKind,
      lotFeature: envelopeSelectedLot.geometry,
      envelopeResult,
      customPolygonFeature: platformCustomPolygon,
    });
    const axisCoords =
      nativeTransectProfile && nativeTransectProfile.points.length >= 2
        ? [
            [nativeTransectProfile.points[0].lng, nativeTransectProfile.points[0].lat],
            [
              nativeTransectProfile.points[nativeTransectProfile.points.length - 1].lng,
              nativeTransectProfile.points[nativeTransectProfile.points.length - 1].lat,
            ],
          ]
        : buildLotMajorAxisTransect(domainFeature ?? envelopeSelectedLot.geometry);
    if (axisCoords.length < 2) return;

    platformProfileAbortRef.current?.abort();
    const ctrl = new AbortController();
    platformProfileAbortRef.current = ctrl;
    setPlatformComparisonProfileLoading(true);
    try {
      const profile = await computePlatformComparisonProfile({
        dataset: ds,
        lineCoordsWgs84: axisCoords,
        platformElevationM: platformCutFillResult.platformElevationM,
        label: `Perfil plataforma × MDT — ${envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId}`,
        spacingM: 1,
        signal: ctrl.signal,
      });
      if (!ctrl.signal.aborted) {
        setPlatformComparisonProfile(profile);
      }
    } catch (err) {
      if (!ctrl.signal.aborted && !isAbortError(err)) {
        setPlatformCutFillError(
          err instanceof Error
            ? err.message
            : 'Falha ao gerar perfil comparativo terreno × plataforma.',
        );
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setPlatformComparisonProfileLoading(false);
      }
    }
  }, [
    envelopeSelectedLot,
    platformCutFillResult,
    resolvePreferredLocalMdtLayer,
    platformDomainKind,
    envelopeResult,
    platformCustomPolygon,
    nativeTransectProfile,
  ]);

  const handleExportPlatformJson = useCallback(() => {
    if (!platformCutFillResult) return;
    const payload = buildPlatformCutFillJsonPayload(platformCutFillResult, platformGeotechParams);
    const safeId = (platformCutFillResult.cadastralCode || platformCutFillResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'}),
      `geovix_terraplenagem_${safeId}_${platformCutFillResult.domainKind}.json`,
    );
    setEnvelopeExportStatusMessage('JSON da análise de terraplenagem exportado.');
  }, [platformCutFillResult, platformGeotechParams]);

  const handleExportPlatformCsv = useCallback(() => {
    if (!platformCutFillResult) return;
    const csv = buildPlatformCutFillCsvText(platformCutFillResult);
    const safeId = (platformCutFillResult.cadastralCode || platformCutFillResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_terraplenagem_${safeId}_${platformCutFillResult.domainKind}.csv`,
    );
    setEnvelopeExportStatusMessage('CSV da análise de terraplenagem exportado.');
  }, [platformCutFillResult]);

  const handleExportPlatformGeoJson = useCallback(() => {
    if (!platformCutFillResult) return;
    const fc = buildPlatformCutFillGeoJson(platformCutFillResult);
    const safeId = (platformCutFillResult.cadastralCode || platformCutFillResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json'}),
      `geovix_terraplenagem_${safeId}_${platformCutFillResult.domainKind}.geojson`,
    );
    setEnvelopeExportStatusMessage('GeoJSON da análise de terraplenagem exportado.');
  }, [platformCutFillResult]);

  const handleExportPlatformProfileCsv = useCallback(() => {
    if (!platformComparisonProfile || !envelopeSelectedLot) return;
    const csv = buildPlatformComparisonProfileCsv(platformComparisonProfile);
    const safeId = (envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_perfil_plataforma_${safeId}.csv`,
    );
    setEnvelopeExportStatusMessage('CSV do perfil comparativo exportado.');
  }, [platformComparisonProfile, envelopeSelectedLot]);

  const handleExportPlatformProfileGeoJson = useCallback(() => {
    if (!platformComparisonProfile || !envelopeSelectedLot) return;
    const fc = buildPlatformComparisonProfileGeoJson(platformComparisonProfile);
    const safeId = (envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json'}),
      `geovix_perfil_plataforma_${safeId}.geojson`,
    );
    setEnvelopeExportStatusMessage('GeoJSON do perfil comparativo exportado.');
  }, [platformComparisonProfile, envelopeSelectedLot]);

  const handleExportPlatformGlb = useCallback(async () => {
    if (!platformCutFillResult || !platformCutFillGrid) return;
    setExportingPlatformGlb(true);
    try {
      const {blob, fileName} = await exportPlatformCutFillGlb({
        result: platformCutFillResult,
        grid: platformCutFillGrid,
        envelopeResult,
        visibility: platformLayerVisibility,
      });
      triggerEnvelopeDownload(blob, fileName);
      setEnvelopeExportStatusMessage(`Modelo 3D GLB exportado: ${fileName}`);
    } catch (err) {
      setPlatformCutFillError(
        err instanceof Error ? err.message : 'Falha ao exportar modelo GLB da plataforma.',
      );
    } finally {
      setExportingPlatformGlb(false);
    }
  }, [platformCutFillResult, platformCutFillGrid, envelopeResult, platformLayerVisibility]);

  // Fase 9.2.7.5: Handlers de modelagem de taludes, seções técnicas, cenários e exportações
  const handleCancelSlopeModel = useCallback(() => {
    slopeAbortRef.current?.abort();
    setSlopeLoading(false);
    setSlopeProgress(null);
  }, []);

  const handleUpdateSlopeLayerVisibility = useCallback(
    (patch: Partial<SlopeLayerVisibility>) => {
      setSlopeLayerVisibility((prev) => ({...prev, ...patch}));
      if (patch.showNaturalMdt !== undefined && preferredLocalMdtLayer) {
        const nextVis = patch.showNaturalMdt;
        setLocalMdtLayers((prev) =>
          prev.map((l) =>
            l.id === preferredLocalMdtLayer.id ? {...l, visible: nextVis} : l,
          ),
        );
      }
    },
    [preferredLocalMdtLayer],
  );

  const handleComputeSlopeModel = useCallback(async () => {
    if (!envelopeSelectedLot || !platformCutFillResult) {
      setSlopeError('Calcule primeiro a plataforma de implantação e corte/aterro.');
      return;
    }
    const layer = resolvePreferredLocalMdtLayer();
    const ds = layer ? getLocalMdtDataset(layer.id) : null;
    if (!ds) {
      setSlopeError('Importe um arquivo MDT GeoTIFF local antes de modelar os taludes.');
      return;
    }
    const platformFeature = resolvePlatformDomainFeature({
      domainKind: platformDomainKind,
      lotFeature: envelopeSelectedLot.geometry,
      envelopeResult,
      customPolygonFeature: platformCustomPolygon,
    });
    if (!platformFeature) {
      setSlopeError('Não foi possível resolver a geometria da plataforma selecionada.');
      return;
    }

    slopeAbortRef.current?.abort();
    const ctrl = new AbortController();
    slopeAbortRef.current = ctrl;
    setSlopeLoading(true);
    setSlopeError(null);
    setSlopeProgress({stage: 'Preparando cálculo dos taludes...', pct: 4});

    const endSlopeTask = beginPerfTask();
    const slopeStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const res = await computeSlopeModel({
        dataset: ds,
        platformResult: platformCutFillResult,
        platformFeature,
        lotFeature: envelopeSelectedLot.geometry,
        slopeParams,
        geotechParams: platformGeotechParams,
        allowResampledApprox: platformAllowResampledApprox,
        signal: ctrl.signal,
        onProgress: (stage, pct) => {
          if (!ctrl.signal.aborted) {
            setSlopeProgress({stage, pct});
          }
        },
      });
      if (!ctrl.signal.aborted) {
        const slopeEndMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        recordMeshGenDurationMs(slopeEndMs - slopeStartMs);
        setSlopeModelResult(res);
        setEnvelopeVisible(true);
        setSlopeLoading(false);
        setSlopeProgress(null);
      } else {
        recordCancelledPerfTask();
      }
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err)) {
        recordCancelledPerfTask();
        return;
      }
      setSlopeError(
        err instanceof Error ? err.message : 'Falha ao modelar os taludes de corte e aterro.',
      );
      setSlopeLoading(false);
      setSlopeProgress(null);
    } finally {
      endSlopeTask();
    }
  }, [
    envelopeSelectedLot,
    platformCutFillResult,
    resolvePreferredLocalMdtLayer,
    platformDomainKind,
    envelopeResult,
    platformCustomPolygon,
    slopeParams,
    platformGeotechParams,
    platformAllowResampledApprox,
  ]);

  const handleGenerateSlopeSection = useCallback(
    async (kind: TechnicalSectionKind, customLineCoords?: [number, number][]) => {
      if (!envelopeSelectedLot || !platformCutFillResult) {
        setSlopeError('Calcule primeiro a plataforma para gerar seções técnicas.');
        return;
      }
      const layer = resolvePreferredLocalMdtLayer();
      const ds = layer ? getLocalMdtDataset(layer.id) : null;
      if (!ds) {
        setSlopeError('MDT local indisponível para gerar a seção técnica.');
        return;
      }
      const platformFeature = resolvePlatformDomainFeature({
        domainKind: platformDomainKind,
        lotFeature: envelopeSelectedLot.geometry,
        envelopeResult,
        customPolygonFeature: platformCustomPolygon,
      });
      if (!platformFeature) return;

      slopeSectionAbortRef.current?.abort();
      const ctrl = new AbortController();
      slopeSectionAbortRef.current = ctrl;
      setSlopeSectionLoading(true);
      setSlopeError(null);

      try {
        const sec = await computeSlopeTechnicalSection({
          dataset: ds,
          kind,
          lineCoordsWgs84: customLineCoords,
          platformFeature,
          lotFeature: envelopeSelectedLot.geometry,
          platformElevationM: platformCutFillResult.platformElevationM,
          slopeParams,
          allowResampledApprox: platformAllowResampledApprox,
          signal: ctrl.signal,
        });
        if (!ctrl.signal.aborted) {
          setSlopeActiveSection(sec);
        }
      } catch (err) {
        if (!ctrl.signal.aborted && !isAbortError(err)) {
          setSlopeError(
            err instanceof Error ? err.message : 'Falha ao gerar seção técnica de terraplenagem.',
          );
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setSlopeSectionLoading(false);
        }
      }
    },
    [
      envelopeSelectedLot,
      platformCutFillResult,
      resolvePreferredLocalMdtLayer,
      platformDomainKind,
      envelopeResult,
      platformCustomPolygon,
      slopeParams,
      platformAllowResampledApprox,
    ],
  );

  const handleTogglePickingFreeSlopeSection = useCallback((next: boolean) => {
    setPickingFreeSlopeSection(next);
    if (!next) {
      setFreeSlopeSectionDraftPts([]);
    } else {
      setFreeSlopeSectionDraftPts([]);
      setPickingEnvelopeFrontEdge(false);
    }
  }, []);

  const handlePickFreeSlopeSectionPoint = useCallback(
    (lng: number, lat: number) => {
      if (!pickingFreeSlopeSection) return;
      setFreeSlopeSectionDraftPts((prev) => {
        if (prev.length === 0) {
          return [[lng, lat]];
        }
        const pair: [number, number][] = [prev[0], [lng, lat]];
        setPickingFreeSlopeSection(false);
        void handleGenerateSlopeSection('free', pair);
        return pair;
      });
    },
    [pickingFreeSlopeSection, handleGenerateSlopeSection],
  );

  const handleSaveSlopeScenario = useCallback(
    (name: string) => {
      if (!slopeModelResult) return;
      const snap = createSlopeScenarioSnapshot(slopeModelResult, name);
      setSlopeScenarios((prev) => [snap, ...prev]);
      setEnvelopeExportStatusMessage(`Cenário de taludes salvo: ${snap.name}`);
    },
    [slopeModelResult],
  );

  const handleDeleteSlopeScenario = useCallback((id: string) => {
    setSlopeScenarios((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleSelectSlopeScenario = useCallback((scenario: SlopeScenarioRecord) => {
    setSlopeParams({
      cutSlopeHPerV: scenario.cutSlopeHPerV,
      fillSlopeHPerV: scenario.fillSlopeHPerV,
      maxSearchDistanceM: scenario.maxSearchDistanceM,
      tolerancePreset: scenario.tolerancePreset,
      isIllustrativeDefault: false,
    });
    setPlatformElevationMode('manual');
    setPlatformManualElevationM(scenario.platformElevationM);
    setPlatformManualInitialized(true);
    setEnvelopeExportStatusMessage(
      `Parâmetros do cenário "${scenario.name}" carregados. Clique em Calcular/Atualizar taludes.`,
    );
  }, []);

  const handleExportSlopeJson = useCallback(() => {
    if (!slopeModelResult) return;
    const payload = buildSlopeJsonPayload(slopeModelResult, slopeScenarios);
    const safeId = (slopeModelResult.cadastralCode || slopeModelResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'}),
      `geovix_taludes_${safeId}_${slopeModelResult.domainKind}.json`,
    );
    setEnvelopeExportStatusMessage('JSON da modelagem de taludes exportado.');
  }, [slopeModelResult, slopeScenarios]);

  const handleExportSlopeCsv = useCallback(() => {
    if (!slopeModelResult) return;
    const csv = buildSlopeCsvText(slopeModelResult);
    const safeId = (slopeModelResult.cadastralCode || slopeModelResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_taludes_${safeId}_${slopeModelResult.domainKind}.csv`,
    );
    setEnvelopeExportStatusMessage('CSV da modelagem de taludes exportado.');
  }, [slopeModelResult]);

  const handleExportSlopeGeoJson = useCallback(() => {
    if (!slopeModelResult) return;
    const fc = buildSlopeGeoJson(slopeModelResult);
    const safeId = (slopeModelResult.cadastralCode || slopeModelResult.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json'}),
      `geovix_taludes_${safeId}_${slopeModelResult.domainKind}.geojson`,
    );
    setEnvelopeExportStatusMessage('GeoJSON da modelagem de taludes exportado.');
  }, [slopeModelResult]);

  const handleExportSlopeGlb = useCallback(async () => {
    if (!slopeModelResult) return;
    setExportingSlopeGlb(true);
    try {
      const {blob, fileName} = await exportSlopeGlb({
        result: slopeModelResult,
        platformGrid: platformCutFillGrid,
        envelopeResult,
        visibility: slopeLayerVisibility,
      });
      triggerEnvelopeDownload(blob, fileName);
      setEnvelopeExportStatusMessage(`Modelo 3D GLB de taludes exportado: ${fileName}`);
    } catch (err) {
      setSlopeError(
        err instanceof Error ? err.message : 'Falha ao exportar modelo 3D GLB dos taludes.',
      );
    } finally {
      setExportingSlopeGlb(false);
    }
  }, [slopeModelResult, platformCutFillGrid, envelopeResult, slopeLayerVisibility]);

  const handleExportSlopeSectionSvg = useCallback(() => {
    if (!slopeActiveSection || !envelopeSelectedLot) return;
    const svg = buildTechnicalSectionSvg(slopeActiveSection);
    const safeId = (envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([svg], {type: 'image/svg+xml;charset=utf-8'}),
      `geovix_secao_${slopeActiveSection.kind}_${safeId}.svg`,
    );
    setEnvelopeExportStatusMessage('SVG da seção técnica exportado.');
  }, [slopeActiveSection, envelopeSelectedLot]);

  const handleExportSlopeSectionPng = useCallback(() => {
    if (!slopeActiveSection || !envelopeSelectedLot) return;
    const svg = buildTechnicalSectionSvg(slopeActiveSection);
    const safeId = (envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    const svgBlob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(760, img.naturalWidth || 760) * scale;
        canvas.height = Math.max(310, img.naturalHeight || 310) * scale;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            if (blob) {
              triggerEnvelopeDownload(blob, `geovix_secao_${slopeActiveSection.kind}_${safeId}.png`);
              setEnvelopeExportStatusMessage('PNG da seção técnica exportado.');
            }
          }, 'image/png');
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setSlopeError('Não foi possível converter a seção técnica SVG para PNG.');
    };
    img.src = url;
  }, [slopeActiveSection, envelopeSelectedLot]);

  const handleExportSlopeSectionCsv = useCallback(() => {
    if (!slopeActiveSection || !envelopeSelectedLot) return;
    const csv = buildTechnicalSectionCsv(slopeActiveSection);
    const safeId = (envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_secao_${slopeActiveSection.kind}_${safeId}.csv`,
    );
    setEnvelopeExportStatusMessage('CSV da seção técnica exportado.');
  }, [slopeActiveSection, envelopeSelectedLot]);

  const handleExportSlopeSectionGeoJson = useCallback(() => {
    if (!slopeActiveSection || !envelopeSelectedLot) return;
    const fc = buildTechnicalSectionGeoJson(slopeActiveSection);
    const safeId = (envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json'}),
      `geovix_secao_${slopeActiveSection.kind}_${safeId}.geojson`,
    );
    setEnvelopeExportStatusMessage('GeoJSON da seção técnica exportado.');
  }, [slopeActiveSection, envelopeSelectedLot]);

  // Fase 9.2.7.2: Estatísticas zonais nativas (1 m) sob demanda com AbortController e progresso
  useEffect(() => {
    nativeZonalAbortRef.current?.abort();
    nativeTransectAbortRef.current?.abort();
    setNativeTransectProfile(null);

    if (!envelopeSelectedLot || localMdtLayers.length === 0) {
      setNativeZonalStats(null);
      setNativeZonalLoading(false);
      setNativeZonalProgress(null);
      setNativeZonalError(null);
      return;
    }

    const layer = resolvePreferredLocalMdtLayer();
    const ds = layer ? getLocalMdtDataset(layer.id) : null;
    if (!ds) {
      setNativeZonalStats(null);
      setNativeZonalLoading(false);
      setNativeZonalProgress(null);
      setNativeZonalError(null);
      return;
    }

    const ctrl = new AbortController();
    nativeZonalAbortRef.current = ctrl;
    setNativeZonalLoading(true);
    setNativeZonalError(null);
    setNativeZonalProgress({stage: 'Preparando janela nativa do MDT...', pct: 5});

    void computeNativeLotZonalStats({
      dataset: ds,
      lotId: envelopeSelectedLot.lotId,
      lotFeature: envelopeSelectedLot.geometry,
      lotAreaM2: envelopeSelectedLot.geometricAreaM2 || envelopeSelectedLot.effectiveAreaM2,
      zonePortions: envelopeSelectedLot.zonePortions,
      allowResampledApprox: allowResampledZonalApprox,
      signal: ctrl.signal,
      onProgress: (stage, pct) => {
        if (!ctrl.signal.aborted) {
          setNativeZonalProgress({stage, pct});
        }
      },
    })
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setNativeZonalStats(res);
          setNativeZonalLoading(false);
          setNativeZonalProgress(null);
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted || isAbortError(err)) return;
        setNativeZonalError(
          err instanceof Error
            ? err.message
            : 'Falha ao calcular estatísticas zonais nativas do MDT.',
        );
        setNativeZonalLoading(false);
        setNativeZonalProgress(null);
      });

    const shouldAutoTransect =
      autoTransectTargetRef.current === envelopeSelectedLot.lotId;
    if (shouldAutoTransect) {
      autoTransectTargetRef.current = null;
      const coords = buildLotMajorAxisTransect(envelopeSelectedLot.geometry);
      if (coords.length >= 2) {
        const tCtrl = new AbortController();
        nativeTransectAbortRef.current = tCtrl;
        setNativeTransectLoading(true);
        void computeNativeMdtTransectProfile({
          dataset: ds,
          lineCoordsWgs84: coords,
          label: `Transecto eixo principal — ${envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId}`,
          spacingM: 1,
          interpolateGaps: false,
          signal: tCtrl.signal,
        })
          .then((profile) => {
            if (!tCtrl.signal.aborted && !ctrl.signal.aborted) {
              setNativeTransectProfile(profile);
            }
          })
          .catch((err) => {
            if (!tCtrl.signal.aborted && !ctrl.signal.aborted && !isAbortError(err)) {
              setNativeZonalError(
                err instanceof Error
                  ? err.message
                  : 'Falha ao gerar perfil topográfico nativo do lote.',
              );
            }
          })
          .finally(() => {
            if (!tCtrl.signal.aborted) {
              setNativeTransectLoading(false);
            }
          });
      }
    }

    return () => {
      ctrl.abort();
      if (shouldAutoTransect) {
        nativeTransectAbortRef.current?.abort();
      }
    };
  }, [
    envelopeSelectedLot,
    localMdtLayers,
    localMdtRevision,
    allowResampledZonalApprox,
    nativeZonalRefreshNonce,
    resolvePreferredLocalMdtLayer,
  ]);

  const handleCancelNativeZonal = useCallback(() => {
    nativeZonalAbortRef.current?.abort();
    setNativeZonalLoading(false);
    setNativeZonalProgress(null);
  }, []);

  const handleReattachActiveMdtFile = useCallback(
    (file: File) => {
      const targetLayer =
        (nativeZonalStats
          ? localMdtLayers.find((l) => l.id === nativeZonalStats.sourceLayerId)
          : null) ?? resolvePreferredLocalMdtLayer();
      if (!targetLayer) {
        setLocalMdtImportError('Nenhuma camada MDT selecionada para reanexação.');
        return;
      }
      void handleReattachLocalMdtFile(targetLayer.id, file);
    },
    [
      nativeZonalStats,
      localMdtLayers,
      resolvePreferredLocalMdtLayer,
      handleReattachLocalMdtFile,
    ],
  );

  // Fase 9.2.8.1: Cota média real do lote no MDT (fallback visual quando sem plataforma) e snapshot de Diagnóstico 3D
  const lotMeanMdtElevationM = useMemo<number | null>(() => {
    if (
      nativeZonalStats &&
      typeof nativeZonalStats.meanElevationM === 'number' &&
      Number.isFinite(nativeZonalStats.meanElevationM)
    ) {
      return nativeZonalStats.meanElevationM;
    }
    if (
      selectedLotMdtStats &&
      typeof selectedLotMdtStats.meanElevationM === 'number' &&
      Number.isFinite(selectedLotMdtStats.meanElevationM)
    ) {
      return selectedLotMdtStats.meanElevationM;
    }
    return null;
  }, [nativeZonalStats, selectedLotMdtStats]);

  const diagnostic3DSnapshot = useMemo(
    () =>
      buildDiagnostic3DSnapshot({
        viewMode: project.viewMode,
        terrainSettings: activeTerrainSettings,
        activeDemSource,
        terrainDiagnostics,
        preferredLocalMdtLayer,
        hasNativeMdtHandle: platformHasNativeHandle,
        buildableEnvelopeResult: envelopeResult,
        buildableEnvelopeVisible: envelopeVisible,
        envelopeGroundElevationM: envelopeParams.groundElevationM,
        lotMeanMdtElevationM,
        platformCutFillResult,
        platformLayerVisibility,
        slopeModelResult,
        slopeLayerVisibility,
        setbackAuditActive,
        setbackAuditVisible,
      }),
    [
      project.viewMode,
      activeTerrainSettings,
      activeDemSource,
      terrainDiagnostics,
      preferredLocalMdtLayer,
      platformHasNativeHandle,
      envelopeResult,
      envelopeVisible,
      envelopeParams.groundElevationM,
      lotMeanMdtElevationM,
      platformCutFillResult,
      platformLayerVisibility,
      slopeModelResult,
      slopeLayerVisibility,
      setbackAuditActive,
      setbackAuditVisible,
    ],
  );

  // Fase 9.2.8.3: Invalidação automática de resultados derivados obsoletos
  // (evita exibir taludes, seções ou perfis de uma cota/domínio/parâmetro anterior)
  useEffect(() => {
    if (!platformCutFillResult) {
      if (slopeModelResult) {
        slopeAbortRef.current?.abort();
        setSlopeModelResult(null);
      }
      if (slopeActiveSection) {
        slopeSectionAbortRef.current?.abort();
        setSlopeActiveSection(null);
      }
      if (platformComparisonProfile) {
        platformProfileAbortRef.current?.abort();
        setPlatformComparisonProfile(null);
      }
      return;
    }

    if (
      platformComparisonProfile &&
      Math.abs(platformComparisonProfile.platformElevationM - platformCutFillResult.platformElevationM) > 0.01
    ) {
      platformProfileAbortRef.current?.abort();
      setPlatformComparisonProfile(null);
    }

    if (slopeModelResult) {
      const elevChanged =
        Math.abs(slopeModelResult.platformElevationM - platformCutFillResult.platformElevationM) > 0.01;
      const domainChanged = slopeModelResult.domainKind !== platformCutFillResult.domainKind;
      const paramsChanged =
        Math.abs(slopeModelResult.params.cutSlopeHPerV - slopeParams.cutSlopeHPerV) > 1e-4 ||
        Math.abs(slopeModelResult.params.fillSlopeHPerV - slopeParams.fillSlopeHPerV) > 1e-4 ||
        Math.abs(slopeModelResult.params.maxSearchDistanceM - slopeParams.maxSearchDistanceM) > 1e-3 ||
        slopeModelResult.params.tolerancePreset !== slopeParams.tolerancePreset;
      if (elevChanged || domainChanged || paramsChanged) {
        slopeAbortRef.current?.abort();
        slopeSectionAbortRef.current?.abort();
        setSlopeModelResult(null);
        setSlopeActiveSection(null);
      }
    } else if (
      slopeActiveSection &&
      Math.abs(slopeActiveSection.platformElevationM - platformCutFillResult.platformElevationM) > 0.01
    ) {
      slopeSectionAbortRef.current?.abort();
      setSlopeActiveSection(null);
    }
  }, [platformCutFillResult, platformComparisonProfile, slopeModelResult, slopeActiveSection, slopeParams]);

  const activeLocalMdtIds = useMemo(() => localMdtLayers.map((l) => l.id), [localMdtLayers]);
  const activeLocalMdtSourceNames = useMemo(
    () => localMdtLayers.map((l) => l.metadata.fileName),
    [localMdtLayers],
  );

  const integratedConsistencyReport = useMemo(
    () =>
      buildIntegratedConsistencyReport({
        selectedLotId: envelopeSelectedLot?.lotId ?? null,
        activeDemSource,
        preferredLocalMdtLayer,
        activeLocalMdtIds,
        activeLocalMdtSourceNames,
        hasNativeMdtHandle: platformHasNativeHandle,
        terrainEnabled: Boolean(activeTerrainSettings?.enabled),
        buildableEnvelopeResult: envelopeResult,
        envelopeGroundElevationM: envelopeParams.groundElevationM,
        lotMeanMdtElevationM,
        platformCutFillResult,
        slopeModelResult,
        slopeParams,
        activeSlopeSection: slopeActiveSection,
      }),
    [
      envelopeSelectedLot?.lotId,
      activeDemSource,
      preferredLocalMdtLayer,
      activeLocalMdtIds,
      activeLocalMdtSourceNames,
      platformHasNativeHandle,
      activeTerrainSettings?.enabled,
      envelopeResult,
      envelopeParams.groundElevationM,
      lotMeanMdtElevationM,
      platformCutFillResult,
      slopeModelResult,
      slopeParams,
      slopeActiveSection,
    ],
  );

  // Fase 9.2.9.1: Lotes disponíveis para associação espacial edificação × lote
  const availableLotFeaturesForBuildings = useMemo(() => {
    if (urbanScopeBundle && urbanScopeBundle.lots.features.length > 0) {
      return urbanScopeBundle.lots.features;
    }
    const munLots = project.layers.find((l) => l.id === 'mun-lotes');
    return munLots ? munLots.data.features : [];
  }, [urbanScopeBundle, project.layers]);

  // Dataset derivado: NÃO inclui opacity/visible/viewMode nas dependências para evitar recálculos em ajustes visuais!
  const realBuildingsDataset = useMemo(() => {
    if (!realBldRaw) return null;
    return buildRealBuildingsDataset({
      id: realBldRaw.id,
      sourceKind: realBldRaw.sourceKind,
      sourceLabel: realBldRaw.sourceLabel,
      crsLabel: realBldRaw.crsLabel,
      rawFeatures: realBldRaw.rawFeatures,
      availableFields: realBldRaw.availableFields,
      mapping: realBldMapping,
      displaySettings: {
        ...realBldSettings,
        // Valores puramente visuais fixos no dataset; MapViewport aplica opacity/visible/viewMode in-place!
        visible: true,
        viewMode: '3d',
        opacity: 0.85,
      },
      lotFeatures: availableLotFeaturesForBuildings,
      localMdtDataset: preferredLocalMdtDataset,
      activeDemSource,
      sourceMetadata: realBldRaw.sourceMetadata,
      truncatedByLimit: realBldRaw.truncatedByLimit,
      warnings: realBldRaw.warnings,
      fetchedAt: realBldRaw.fetchedAt,
    });
  }, [
    realBldRaw,
    realBldMapping,
    realBldSettings.colorBy,
    realBldSettings.supportOnLocalMdt,
    realBldSettings.estimateFromFloors,
    realBldSettings.assumedFloorHeightM,
    realBldSettings.showVisualHypothesisForMissingHeight,
    realBldSettings.visualHypothesisHeightM,
    availableLotFeaturesForBuildings,
    preferredLocalMdtDataset,
    activeDemSource,
  ]);

  const handleLoadRealPmvBuildings = useCallback(
    async (bypassCache = false) => {
      realBldAbortRef.current?.abort();
      const ctrl = new AbortController();
      realBldAbortRef.current = ctrl;
      setRealBldLoading(true);
      setRealBldError(null);
      setRealBldProgress({stage: 'Preparando recorte espacial...', pct: 5});

      try {
        const studyFeat = studyAreaLayer?.data.features[0];
        let bbox: [number, number, number, number] | null = null;
        let studyPoly: Feature<import('geojson').Polygon | import('geojson').MultiPolygon> | null =
          null;
        if (
          studyFeat?.geometry &&
          (studyFeat.geometry.type === 'Polygon' || studyFeat.geometry.type === 'MultiPolygon')
        ) {
          studyPoly = studyFeat as Feature<
            import('geojson').Polygon | import('geojson').MultiPolygon
          >;
          const coords =
            studyFeat.geometry.type === 'Polygon'
              ? studyFeat.geometry.coordinates.flat()
              : studyFeat.geometry.coordinates.flat(2);
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const pt of coords) {
            if (pt[0] < minX) minX = pt[0];
            if (pt[1] < minY) minY = pt[1];
            if (pt[0] > maxX) maxX = pt[0];
            if (pt[1] > maxY) maxY = pt[1];
          }
          if ([minX, minY, maxX, maxY].every(Number.isFinite)) {
            bbox = [minX, minY, maxX, maxY];
          }
        }
        if (!bbox && mapInstanceRef.current) {
          const b = mapInstanceRef.current.getBounds();
          bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
        }
        if (!bbox) {
          throw new Error('Defina uma Área de Estudo ou aguarde o mapa carregar para consultar a PMV.');
        }

        const res = await fetchPmvBuildingsArcGis({
          bbox,
          studyFeature: studyPoly,
          signal: ctrl.signal,
          bypassCache,
          onProgress: (stage, pct) => setRealBldProgress({stage, pct}),
        });
        if (ctrl.signal.aborted) return;

        setRealBldSourceKind('pmv-public');
        setRealBldMapping(suggestRealBuildingFieldMapping(res.availableFields, 'pmv-public'));
        setRealBldRaw({
          id: `real-bld-pmv-${Date.now()}`,
          sourceKind: 'pmv-public',
          sourceLabel: 'Dados Abertos PMV — Edificações (ID 20)',
          crsLabel: res.crsLabel,
          rawFeatures: res.rawFeatures,
          availableFields: res.availableFields,
          sourceMetadata: res.sourceMetadata,
          truncatedByLimit: res.truncatedByLimit,
          warnings: res.warnings,
          fetchedAt: res.fetchedAt,
        });
        setSelectedRealBldId(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setRealBldError(
          err instanceof Error ? err.message : 'Erro desconhecido ao consultar ArcGIS REST PMV ID 20.',
        );
      } finally {
        if (realBldAbortRef.current === ctrl) {
          setRealBldLoading(false);
          setRealBldProgress(null);
        }
      }
    },
    [studyAreaLayer],
  );

  const handleImportRealLocalBuildings = useCallback(async (file: File) => {
    realBldAbortRef.current?.abort();
    setRealBldLoading(true);
    setRealBldError(null);
    setRealBldProgress({stage: `Validando e importando ${file.name}...`, pct: 25});
    try {
      const res = await importLocalRealBuildingsFile(file);
      setRealBldSourceKind('local-file');
      // Não presume nomes de campos para arquivos locais!
      setRealBldMapping({...DEFAULT_REAL_BUILDING_FIELD_MAPPING});
      setRealBldRaw({
        id: `real-bld-local-${Date.now()}`,
        sourceKind: 'local-file',
        sourceLabel: res.sourceLabel,
        crsLabel: res.crsLabel,
        rawFeatures: res.rawFeatures,
        availableFields: res.availableFields,
        sourceMetadata: null,
        truncatedByLimit: false,
        warnings: res.warnings,
        fetchedAt: res.fetchedAt,
      });
      setSelectedRealBldId(null);
    } catch (err) {
      setRealBldError(
        err instanceof Error ? err.message : 'Falha ao importar arquivo local de edificações.',
      );
    } finally {
      setRealBldLoading(false);
      setRealBldProgress(null);
    }
  }, []);

  const handleCancelRealBuildingsLoad = useCallback(() => {
    realBldAbortRef.current?.abort();
    setRealBldLoading(false);
    setRealBldProgress(null);
  }, []);

  const handleRemoveRealBuildingsDataset = useCallback(() => {
    realBldAbortRef.current?.abort();
    cotaMdsAbortRef.current?.abort();
    clearRealBuildingsCache();
    setRealBldRaw(null);
    setSelectedRealBldId(null);
    setRealBldError(null);
    setRealBldMapping({...DEFAULT_REAL_BUILDING_FIELD_MAPPING});
    setCotaMdsResult(null);
    setCotaMdsError(null);
    setCotaMdsLoading(false);
    setCotaMdsProgress(null);
  }, []);

  const handleSelectRealBuilding = useCallback((id: string | null) => {
    setSelectedRealBldId(id);
    if (id) setRightTab('real-buildings');
  }, []);

  const handleExportRealBuildingsGeoJson = useCallback(() => {
    if (!realBuildingsDataset) return;
    const fc = exportRealBuildingsGeoJson(realBuildingsDataset);
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json;charset=utf-8'}),
      `geovix_edificacoes_reais_${realBuildingsDataset.sourceKind}.geojson`,
    );
  }, [realBuildingsDataset]);

  const handleExportRealBuildingsCsv = useCallback(() => {
    if (!realBuildingsDataset) return;
    const csv = exportRealBuildingsCsv(realBuildingsDataset);
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_edificacoes_reais_${realBuildingsDataset.sourceKind}.csv`,
    );
  }, [realBuildingsDataset]);

  // Fase 9.2.9.2: Mantém MDT selecionado sincronizado e invalida resultado ao trocar fontes
  useEffect(() => {
    if (localMdtLayers.length === 0) {
      if (cotaMdsSelectedMdtId !== null) setCotaMdsSelectedMdtId(null);
      return;
    }
    const stillExists =
      cotaMdsSelectedMdtId !== null && localMdtLayers.some((l) => l.id === cotaMdsSelectedMdtId);
    if (!stillExists) {
      setCotaMdsSelectedMdtId(preferredLocalMdtLayer?.id ?? localMdtLayers[0].id);
    }
  }, [localMdtLayers, preferredLocalMdtLayer?.id, cotaMdsSelectedMdtId]);

  useEffect(() => {
    cotaMdsAbortRef.current?.abort();
    setCotaMdsResult(null);
    setCotaMdsError(null);
    setCotaMdsLoading(false);
    setCotaMdsProgress(null);
  }, [realBldRaw?.id, cotaMdsSelectedMdtId]);

  const mapRealBuildingsDataset = useMemo(() => {
    if (!realBuildingsDataset) return null;
    if (!cotaMdsResult || !cotaMdsUseThematicColors) return realBuildingsDataset;
    const exag = Math.max(1, Math.min(5, cotaMdsParams.visualExaggerationVisualOnly ?? 1));
    const needsRescale =
      Math.abs(exag - cotaMdsResult.params.visualExaggerationVisualOnly) > 1e-6;
    const mapGeoJson = needsRescale
      ? {
          ...cotaMdsResult.mapGeoJson,
          features: cotaMdsResult.mapGeoJson.features.map((f, idx) => {
            const rec = cotaMdsResult.buildings[idx];
            const has3d = Boolean(f.properties?._rb_has_3d);
            const base =
              rec?.cotaTerrenoReferenciaM !== null && rec?.cotaTerrenoReferenciaM !== undefined
                ? Math.max(0, rec.cotaTerrenoReferenciaM * exag)
                : 0;
            const top =
              has3d && rec?.alturaEstimadaM !== null && rec?.alturaEstimadaM !== undefined
                ? base + rec.alturaEstimadaM * exag
                : base;
            return {
              ...f,
              properties: {
                ...f.properties,
                _rb_base_m: Math.round(base * 100) / 100,
                _rb_top_m: Math.round(top * 100) / 100,
              },
            };
          }),
        }
      : cotaMdsResult.mapGeoJson;
    return {
      ...realBuildingsDataset,
      mapGeoJson,
    };
  }, [
    realBuildingsDataset,
    cotaMdsResult,
    cotaMdsUseThematicColors,
    cotaMdsParams.visualExaggerationVisualOnly,
  ]);

  const handleComputeCotaMdsVolumetry = useCallback(async () => {
    if (!realBldRaw || realBldRaw.rawFeatures.length === 0) {
      setCotaMdsError('Carregue primeiro uma base vetorial de edificações com cotaMDS.');
      return;
    }
    const targetMdtId = cotaMdsSelectedMdtId ?? preferredLocalMdtLayer?.id ?? null;
    const mdtDataset = targetMdtId ? getLocalMdtDataset(targetMdtId) : null;
    if (!mdtDataset) {
      setCotaMdsError('Selecione ou importe um MDT GeoTIFF municipal válido antes de calcular.');
      return;
    }

    cotaMdsAbortRef.current?.abort();
    const ctrl = new AbortController();
    cotaMdsAbortRef.current = ctrl;
    setCotaMdsLoading(true);
    setCotaMdsError(null);
    setCotaMdsProgress({stage: 'Iniciando integração cotaMDS × MDT...', pct: 2});

    try {
      const res = await computeCotaMdsVolumetryBatch({
        vectorSourceLabel: realBldRaw.sourceLabel,
        rawFeatures: realBldRaw.rawFeatures,
        availableFields: realBldRaw.availableFields,
        mapping: realBldMapping,
        localMdtDataset: mdtDataset,
        volParams: cotaMdsParams,
        lotFeatures: availableLotFeaturesForBuildings,
        blockFeatures: urbanScopeBundle?.blocks.features ?? [],
        neighborhoodFeatures: urbanScopeBundle?.neighborhoods.features ?? [],
        studyAreaFeature: studyAreaLayer?.data.features[0] ?? null,
        signal: ctrl.signal,
        onProgress: (stage, pct) => setCotaMdsProgress({stage, pct}),
      });
      if (ctrl.signal.aborted) return;
      setCotaMdsResult(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setCotaMdsError(
        err instanceof Error
          ? err.message
          : 'Erro desconhecido ao calcular alturas e volumetria cotaMDS × MDT.',
      );
    } finally {
      if (cotaMdsAbortRef.current === ctrl) {
        setCotaMdsLoading(false);
        setCotaMdsProgress(null);
      }
    }
  }, [
    realBldRaw,
    cotaMdsSelectedMdtId,
    preferredLocalMdtLayer?.id,
    realBldMapping,
    cotaMdsParams,
    availableLotFeaturesForBuildings,
    urbanScopeBundle,
    studyAreaLayer,
  ]);

  const handleCancelCotaMdsVolumetry = useCallback(() => {
    cotaMdsAbortRef.current?.abort();
    setCotaMdsLoading(false);
    setCotaMdsProgress(null);
  }, []);

  const handleExportCotaMdsGeoJson = useCallback(() => {
    if (!cotaMdsResult) return;
    const fc = exportCotaMdsGeoJson(cotaMdsResult);
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json;charset=utf-8'}),
      `geovix_edificacoes_cotamds_mdt_${cotaMdsResult.params.terrainRefMethod}.geojson`,
    );
  }, [cotaMdsResult]);

  const handleExportCotaMdsCsv = useCallback(() => {
    if (!cotaMdsResult) return;
    const csv = exportCotaMdsCsv(cotaMdsResult);
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_edificacoes_cotamds_mdt_${cotaMdsResult.params.terrainRefMethod}.csv`,
    );
  }, [cotaMdsResult]);

  const handleExportCotaMdsJson = useCallback(() => {
    if (!cotaMdsResult) return;
    const payload = exportCotaMdsJsonPayload(cotaMdsResult);
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json;charset=utf-8'}),
      `geovix_edificacoes_cotamds_mdt_${cotaMdsResult.params.terrainRefMethod}.json`,
    );
  }, [cotaMdsResult]);

  const handleExportCotaMdsGlb = useCallback(async () => {
    if (!cotaMdsResult) return;
    setExportingCotaMdsGlb(true);
    try {
      const {blob, fileName} = await exportCotaMdsGlb({
        result: cotaMdsResult,
        // Por padrão escala técnica 1,0× no arquivo GLB exportado
        verticalExaggerationVisualOnly: 1,
      });
      triggerEnvelopeDownload(blob, fileName);
    } catch (err) {
      setCotaMdsError(
        err instanceof Error ? err.message : 'Falha ao exportar GLB das edificações cotaMDS × MDT.',
      );
    } finally {
      setExportingCotaMdsGlb(false);
    }
  }, [cotaMdsResult]);

  const handleGenerateLotTransect = useCallback(
    async (spacingM: number, interpolateGaps: boolean) => {
      if (!envelopeSelectedLot) return;
      const layer = resolvePreferredLocalMdtLayer();
      const ds = layer ? getLocalMdtDataset(layer.id) : null;
      if (!ds) return;

      const coords = buildLotMajorAxisTransect(envelopeSelectedLot.geometry);
      if (coords.length < 2) return;

      nativeTransectAbortRef.current?.abort();
      const ctrl = new AbortController();
      nativeTransectAbortRef.current = ctrl;
      setNativeTransectLoading(true);
      setNativeZonalError(null);
      try {
        const profile = await computeNativeMdtTransectProfile({
          dataset: ds,
          lineCoordsWgs84: coords,
          label: `Transecto eixo principal — ${envelopeSelectedLot.cadastralCode || envelopeSelectedLot.lotId}`,
          spacingM,
          interpolateGaps,
          signal: ctrl.signal,
        });
        if (!ctrl.signal.aborted) {
          setNativeTransectProfile(profile);
        }
      } catch (err) {
        if (!ctrl.signal.aborted && !isAbortError(err)) {
          setNativeZonalError(
            err instanceof Error
              ? err.message
              : 'Falha ao gerar perfil topográfico nativo do lote.',
          );
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setNativeTransectLoading(false);
        }
      }
    },
    [envelopeSelectedLot, resolvePreferredLocalMdtLayer],
  );

  const handleExportTransectCsv = useCallback(() => {
    if (!nativeTransectProfile) return;
    const csv = buildNativeTransectCsv(nativeTransectProfile);
    const safeId = (
      envelopeSelectedLot?.cadastralCode ||
      envelopeSelectedLot?.lotId ||
      'lote'
    ).replace(/[^a-zA-Z0-9_-]+/g, '_');
    triggerEnvelopeDownload(
      new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'}),
      `geovix_perfil_nativo_${safeId}.csv`,
    );
  }, [nativeTransectProfile, envelopeSelectedLot]);

  const handleExportTransectGeoJson = useCallback(() => {
    if (!nativeTransectProfile) return;
    const fc = buildNativeTransectGeoJson(nativeTransectProfile);
    const safeId = (
      envelopeSelectedLot?.cadastralCode ||
      envelopeSelectedLot?.lotId ||
      'lote'
    ).replace(/[^a-zA-Z0-9_-]+/g, '_');
    triggerEnvelopeDownload(
      new Blob([JSON.stringify(fc, null, 2)], {type: 'application/geo+json'}),
      `geovix_perfil_nativo_${safeId}.geojson`,
    );
  }, [nativeTransectProfile, envelopeSelectedLot]);

  const handleLoadBundledPhase924Annex9 = useCallback(async (silent = false) => {
    if (typeof fetch !== 'function') return;
    if (!silent) {
      setUrbanError(null);
    }
    const [t1Settled, t2Settled] = await Promise.allSettled([
      fetch(PHASE_924_ANEXO9_TABELA01_ASSET_URL).then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} ao carregar Tabela 01 do Anexo 9`);
        return res.text();
      }),
      fetch(PHASE_924_ANEXO9_TABELA02_ASSET_URL).then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} ao carregar Tabela 02 do Anexo 9`);
        return res.text();
      }),
    ]);

    const loadedNotes: string[] = [];
    const errors: string[] = [];

    if (t1Settled.status === 'fulfilled') {
      try {
        const parsedT1 = parseAnnex9Table01JsonText(
          t1Settled.value,
          'geovix_anexo9_tabela01_transcricao_preliminar_v01.json',
        );
        setUrbanAnnex9Table01(parsedT1);
        loadedNotes.push(`Tabela 01 (${parsedT1.records.length} zonas)`);
      } catch (err) {
        errors.push(
          err instanceof Error ? err.message : 'Falha ao interpretar Tabela 01 do Anexo 9.',
        );
      }
    } else if (!silent) {
      errors.push(
        t1Settled.reason instanceof Error
          ? t1Settled.reason.message
          : 'Falha ao carregar Tabela 01 do Anexo 9.',
      );
    }

    if (t2Settled.status === 'fulfilled') {
      try {
        const parsedT2 = parseAnnex9Table02JsonText(
          t2Settled.value,
          'geovix_anexo9_zeis_zol_transcricao_preliminar_v01.json',
        );
        setUrbanAnnex9Table02(parsedT2);
        loadedNotes.push(`Tabela 02 ZEIS/ZOL (${parsedT2.rules.length} regras)`);
      } catch (err) {
        errors.push(
          err instanceof Error ? err.message : 'Falha ao interpretar Tabela 02 do Anexo 9.',
        );
      }
    } else if (!silent) {
      errors.push(
        t2Settled.reason instanceof Error
          ? t2Settled.reason.message
          : 'Falha ao carregar Tabela 02 do Anexo 9.',
      );
    }

    if (!silent && errors.length > 0) {
      setUrbanError(errors.join(' | '));
    }
    if (!silent && loadedNotes.length > 0) {
      setStatus({
        busy: false,
        message: `Transcrições preliminares carregadas em revisão (não ativadas): ${loadedNotes.join(' e ')}.`,
        error: null,
      });
    }
  }, []);

  const handleImportAnnex9Table01File = async (file: File) => {
    setUrbanError(null);
    try {
      const text = await file.text();
      const parsed = parseAnnex9Table01JsonText(text, file.name);
      setUrbanAnnex9Table01(parsed);
      setStatus({
        busy: false,
        message: `Tabela 01 "${file.name}" carregada na Área de Revisão (${parsed.records.length} zonas, não ativada).`,
        error: null,
      });
    } catch (err) {
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao importar JSON da Tabela 01 do Anexo 9.',
      );
    }
  };

  const handleImportAnnex9Table02File = async (file: File) => {
    setUrbanError(null);
    try {
      const text = await file.text();
      const parsed = parseAnnex9Table02JsonText(text, file.name);
      setUrbanAnnex9Table02(parsed);
      setStatus({
        busy: false,
        message: `Tabela 02 "${file.name}" carregada na Área de Revisão (${parsed.rules.length} regras ZEIS/ZOL, não ativada).`,
        error: null,
      });
    } catch (err) {
      setUrbanError(
        err instanceof Error ? err.message : 'Erro ao importar JSON da Tabela 02 do Anexo 9.',
      );
    }
  };

  useEffect(() => {
    if (phase923AutoLoadedRef.current) return;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    phase923AutoLoadedRef.current = true;
    void handleLoadBundledPhase923Reviews(true);
    void handleLoadBundledPhase924Annex9(true);
  }, [handleLoadBundledPhase923Reviews, handleLoadBundledPhase924Annex9]);

  const handleUpdateUrbanSimulationZone = (
    zoneCode: string,
    patch: Partial<
      Pick<
        UrbanZoneParameter,
        'caBasico' | 'caMaximo' | 'taxaOcupacao' | 'taxaPermeabilidade' | 'gabaritoMax'
      >
    >,
  ) => {
    setUrbanSimulationTable((prev) => ({
      ...prev,
      loadedAt: new Date().toISOString(),
      zones: prev.zones.map((z) =>
        z.zoneCode === zoneCode
          ? {
              ...z,
              ...patch,
              validationStatus: 'simulation-hypothetical',
            }
          : z,
      ),
    }));
  };

  const handleSaveUrbanScenario = (name: string) => {
    if (!urbanAnalysisResult) return;
    const activeTable =
      urbanParameterMode === 'simulation' ? urbanSimulationTable : urbanNormativeTable;
    const scenario: UrbanCapacityScenario = {
      id: `scn-${Date.now()}`,
      name,
      mode: urbanParameterMode,
      createdAt: new Date().toISOString(),
      parameterTable: activeTable,
      result: urbanAnalysisResult,
      scopeLabel: urbanScopeLabel || 'Recorte atual',
    };
    setUrbanScenarios((prev) => [...prev, scenario]);
  };

  const handleLocateUrbanLot = (lotId: string) => {
    const lot = urbanAnalysisResult?.lots.find((l) => l.lotId === lotId);
    if (!lot) return;
    setSelectedUrbanLotId(lotId);
    const map = mapInstanceRef.current;
    if (map && lot.bbox) {
      map.fitBounds(
        [
          [lot.bbox[0], lot.bbox[1]],
          [lot.bbox[2], lot.bbox[3]],
        ],
        {padding: 80, maxZoom: 20, duration: 700},
      );
    }
    setSelectedFeature({
      layerId: 'geovix-urban-lot',
      layerName: 'Lote — Potencial Construtivo',
      feature: {
        type: 'Feature',
        geometry: lot.geometry.geometry,
        properties: {
          _urban_lot_id: lot.lotId,
          lotId: lot.lotId,
          codigo_lote: lot.cadastralCode ?? lot.lotId,
          bairro: lot.neighborhoodName ?? 'Sem bairro',
          quadra: lot.blockCode ?? 'Sem quadra',
          area_terreno_m2: lot.effectiveAreaM2,
          zonas: lot.zoneCodesSummary,
          potencial_maximo_m2: lot.potentialMaxM2,
          potencial_remanescente_m2: lot.potentialRemainingM2,
          fonte_normativa: lot.sourceLawSummary,
        },
      },
      isBasemapFeature: false,
    });
    setRightOpen(true);
    setRightTab('inspect');
  };

  const handleAnalyzeUrbanLotTerrain = (lotId: string) => {
    const lot = urbanAnalysisResult?.lots.find((l) => l.lotId === lotId);
    if (!lot) return;
    // Mantém a Área de Estudo independente do lote selecionado
    autoTransectTargetRef.current = lotId;
    setSelectedUrbanLotId(lotId);
    setNativeZonalRefreshNonce((n) => n + 1);
    setRightOpen(true);
    setRightTab('urban-capacity');
    setUrbanActiveSubTab('scenarios');
    const map = mapInstanceRef.current;
    if (map && lot.bbox) {
      map.fitBounds(
        [
          [lot.bbox[0], lot.bbox[1]],
          [lot.bbox[2], lot.bbox[3]],
        ],
        {padding: 80, maxZoom: 20, duration: 700},
      );
    }
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        document
          .getElementById('envelope-mdt-terrain-panel')
          ?.scrollIntoView({behavior: 'smooth', block: 'start'});
      }, 60);
    }
  };

  const handleSimulateUrbanLotEnvelope = (lotId: string) => {
    const lot = urbanAnalysisResult?.lots.find((l) => l.lotId === lotId);
    if (!lot) return;
    // Mantém a Área de Estudo independente do lote selecionado
    setSelectedUrbanLotId(lotId);
    setEnvelopeVisible(true);
    setRightOpen(true);
    setRightTab('urban-capacity');
    setUrbanActiveSubTab('scenarios');
    const map = mapInstanceRef.current;
    if (map && lot.bbox) {
      map.fitBounds(
        [
          [lot.bbox[0], lot.bbox[1]],
          [lot.bbox[2], lot.bbox[3]],
        ],
        {padding: 80, maxZoom: 20, duration: 700},
      );
    }
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        document
          .getElementById('envelope-3d-section')
          ?.scrollIntoView({behavior: 'smooth', block: 'start'});
      }, 60);
    }
  };

  const activeUrbanTableForExport =
    urbanParameterMode === 'simulation' ? urbanSimulationTable : urbanNormativeTable;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Barra Superior */}
      <TopBar
        projectName={project.name}
        viewMode={project.viewMode}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        hasUnsavedChanges={hasUnsavedChanges}
        onRenameProject={(name) => mutateProject((p) => ({...p, name}))}
        onNewProject={handleNewProject}
        onClearProject={handleClearProject}
        onOpenProject={() => setActiveModal('open')}
        onSaveProject={handleSaveProject}
        onOpenImport={() => {
          setTargetMunicipalSlotId(null);
          setActiveModal('import');
        }}
        onOpenExport={() => setActiveModal('export')}
        onOpenSettings={() => setActiveModal('settings')}
        onOpenHelp={() => setActiveModal('help')}
        onChangeViewMode={(mode: ViewMode) =>
          mutateProject((p) => ({...p, viewMode: mode}))
        }
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
      />

      {/* Área Principal: Painel Esquerdo + Mapa Central + Painel Direito */}
      <main className="relative flex flex-1 min-h-0 overflow-hidden">
        {leftOpen && (
          <LeftPanel
            layers={project.layers}
            groups={project.groups}
            selectedLayerId={selectedLayerId}
            studyAreaLayerId={project.studyAreaLayerId}
            toolMode={toolMode}
            settings={project.settings}
            hasMapBounds={Boolean(mapInstanceRef.current)}
            discoveredServices={discoveredServices}
            dataLoadProgress={dataLoadProgress}
            onSelectLayer={setSelectedLayerId}
            onToggleLayerVisible={handleToggleLayerVisible}
            onMoveLayer={handleMoveLayer}
            onZoomToLayer={handleZoomToLayer}
            onDeleteLayer={handleDeleteLayer}
            onToggleGroup={handleToggleGroup}
            onAddGroup={handleAddGroup}
            onConnectMunicipalSlot={(slotId) => {
              setTargetMunicipalSlotId(slotId);
              setActiveModal('connect-municipal');
            }}
            onChangeToolMode={handleRequestToolModeChange}
            onOpenImport={() => {
              setTargetMunicipalSlotId(null);
              setActiveModal('import');
            }}
            onLoadOsmData={handleLoadOsmData}
            onLoadMultiSourceArea={handleLoadMultiSourceArea}
            onLoadVitoriaSingleLayer={handleLoadVitoriaSingleLayer}
            onRefreshVitoriaServices={() => void refreshVitoriaServices()}
            onCancelDataLoad={handleCancelDataLoad}
            onUpdateSettings={handleUpdateSettings}
            onConnectExternalService={handleConnectExternalService}
            onCreateStudyAreaByCoords={handleCreateStudyAreaByCoords}
            autoSetStudyArea={autoSetStudyArea}
            onToggleAutoSetStudyArea={setAutoSetStudyArea}
            onOpenAreaAnalysis={() => {
              setRightOpen(true);
              setRightTab('area');
            }}
            onClearStudyArea={handleClearStudyArea}
            studyAreaCoverage={studyAreaCoverage}
            onUpdateStudyCircleRadius={handleUpdateStudyCircleRadius}
            valhallaConfig={valhallaConfig}
            valhallaAvailability={valhallaAvailability}
            valhallaCheckingStatus={valhallaCheckingStatus}
            isochroneOrigin={isochroneOrigin}
            walkingSpeedKmh={walkingSpeedKmh}
            isochroneLoading={isochroneLoading}
            isochroneError={isochroneError}
            isochroneResult={isochroneResult}
            isochroneComparison={isochroneComparison}
            isochroneComparisonLoading={isochroneComparisonLoading}
            isochroneVizMode={isochroneVizMode}
            isochroneDiffContour={isochroneDiffContour}
            onSetIsochroneOrigin={(origin) =>
              handleSetIsochroneOrigin(origin, 'aplicada pelas coordenadas', {centerMap: true})
            }
            onClearIsochroneOrigin={handleClearIsochroneOrigin}
            onChangeWalkingSpeed={handleChangeWalkingSpeed}
            onCalculateIsochrones={() => void handleCalculateIsochrones()}
            onCompareSpeeds={() => void runSpeedComparison()}
            onClearComparison={handleClearComparison}
            onChangeIsochroneVizMode={handleChangeIsochroneVizMode}
            onChangeIsochroneDiffContour={handleChangeIsochroneDiffContour}
            onExportComparisonCsv={handleExportComparisonCsv}
            onExportComparisonGeoJson={handleExportComparisonGeoJson}
            onCancelIsochrones={handleCancelIsochrones}
            onClearIsochrones={handleClearIsochrones}
            onCheckValhallaStatus={() => void handleCheckValhallaStatus()}
            onExportIsochronesGeoJson={handleExportIsochronesGeoJson}
            onUseIsochroneBandAsStudyArea={handleUseIsochroneBandAsStudyArea}
            accessibilityAnalysis={accessibilityAnalysis}
            accessibilityLoading={accessibilityLoading}
            accessibilityProgress={accessibilityProgress}
            onRunAccessibilityAnalysis={() => void handleRunAccessibilityAnalysis()}
            onCancelAccessibilityAnalysis={handleCancelAccessibilityAnalysis}
            onRemoveAccessibilityAnalysis={handleRemoveAccessibilityAnalysis}
            onOpenAccessibilityPanel={() => {
              setRightOpen(true);
              setRightTab('accessibility');
            }}
            localMdtLayers={localMdtLayers}
            localMdtImportProgress={localMdtImportProgress}
            localMdtImportError={localMdtImportError}
            onImportLocalMdtFile={(file) => void handleImportLocalMdtFile(file)}
            onCancelLocalMdtImport={handleCancelLocalMdtImport}
            onUpdateLocalMdtLayer={handleUpdateLocalMdtLayer}
            onZoomToLocalMdtLayer={handleZoomToLocalMdtLayer}
            onRemoveLocalMdtLayer={handleRemoveLocalMdtLayer}
            localMdtNativeIds={localMdtNativeIds}
            onReattachLocalMdtFile={(id, file) => void handleReattachLocalMdtFile(id, file)}
          />
        )}

        <div
          className={
            project.viewMode === '3D-EXPLODED'
              ? 'hidden'
              : 'relative flex-1 min-w-0 h-full'
          }
        >
          <MapViewport
            layers={project.layers}
            viewMode={project.viewMode}
            camera={project.camera}
            toolMode={toolMode}
            sketchResetNonce={sketchResetNonce}
            settings={project.settings}
            selectedFeature={selectedFeature}
            elevationSample={elevationSample}
            fitBoundsTrigger={fitBoundsTrigger}
            flyToTrigger={flyToTrigger}
            isochroneOrigin={isochroneOrigin}
            terrainSettings={activeTerrainSettings}
            activeDemSource={activeDemSource}
            topographicProfile={topographicProfile}
            profileHoverSample={profileHoverSample}
            profileSelectedSample={profileSelectedSample}
            onFinishProfileLine={handleFinishProfileLine}
            onCloseElevationSample={() => setElevationSample(null)}
            onPickIsochroneOrigin={(lng, lat) =>
              handleSetIsochroneOrigin([lng, lat], 'marcada no mapa', {centerMap: false})
            }
            onCameraChange={(cam: CameraState) =>
              setProject((p) => ({...p, camera: cam}))
            }
            onSelectFeature={(info) => {
              setSelectedFeature(info);
              if (
                info?.layerId === 'geovix-demo-neighborhoods' &&
                typeof info.feature.properties?._demo_id === 'string'
              ) {
                setSelectedDemographyNeighborhoodId(info.feature.properties._demo_id);
                setRightOpen(true);
                setRightTab('inspect');
                return;
              }
              if (
                info?.layerId === 'geovix-urban-lot' &&
                typeof info.feature.properties?._urban_lot_id === 'string'
              ) {
                setSelectedUrbanLotId(info.feature.properties._urban_lot_id);
                setRightOpen(true);
                setRightTab('inspect');
                return;
              }
              if (
                info &&
                (rightTab === 'properties' ||
                  info.layerId === 'layer-accessibility-highlight' ||
                  info.layerId === 'geovix-demo-tracts')
              ) {
                setRightOpen(true);
                setRightTab('inspect');
              }
            }}
            onAddDrawnFeature={handleAddDrawnFeature}
            onMeasurementChange={setMeasurement}
            onQueryElevation={(lng, lat) => void handleQueryElevation(lng, lat, false)}
            onQueryElevationGlobalFallback={handleQueryElevationGlobalFallback}
            onMapReady={(m) => {
              mapInstanceRef.current = m;
            }}
            onCursorMove={(lng, lat) => setCursorCoords([lng, lat])}
            onStatusError={(err) =>
              setStatus((prev) => ({...prev, error: err}))
            }
            onToolModeChange={setToolMode}
            onFallbackToOsm={() => handleUpdateSettings({basemapId: 'osm-standard'})}
            onTerrainDiagnosticsChange={setTerrainDiagnostics}
            solarSettings={activeSolarSettings}
            solarPosition={solarPosition}
            studyFeature={studyAreaLayer?.data.features[0] ?? null}
            studyTerrainMeshData={studyTerrainMeshData}
            onSolarDiagnosticsChange={setMapLibreSolarDiagnostics}
            visibilitySettings={visibilitySettings}
            losResult={losResult}
            losHoverSample={losHoverSample}
            viewshedResult={viewshedResult}
            intervisibilityResult={intervisibilityResult}
            onPickLosObserver={handlePickLosObserver}
            onPickLosTarget={handlePickLosTarget}
            onPickViewshedObserver={handlePickViewshedObserver}
            onPickIntervisibilityPoint={handlePickIntervisibilityPoint}
            demographyThematicGeoJson={demographyThematicGeoJson}
            demographyThematicOpacity={demographyThematicConfig.opacity}
            demographyClassification={demographyClassification}
            demographyThematicTitle={
              demographyThematicConfig.displayUnit === 'tracts'
                ? 'Setores Censitários (IBGE 2022)'
                : 'Bairros Oficiais PMV (IBGE 2022)'
            }
            demographyAuditGeoJson={demographyAuditGeoJson}
            demographyAuditTitle={
              demographyAuditGeoJson
                ? `Auditoria Setor × Bairro (${demographyAuditGeoJson.features.length})`
                : null
            }
            urbanCapacityGeoJson={urbanThematicGeoJson}
            urbanCapacityOpacity={urbanThematicConfig.opacity}
            urbanCapacityClassification={urbanClassification}
            urbanCapacityTitle={`Potencial Construtivo — ${getUrbanMetricUnitLabel(urbanThematicConfig.metric)}`}
            urbanLotZonesGeoJson={urbanLotZonesGeoJson}
            buildableEnvelopeResult={envelopeResult}
            buildableEnvelopeVisible={envelopeVisible}
            buildableEnvelopeOpacity={envelopeParams.opacity}
            pickingEnvelopeFrontEdge={pickingEnvelopeFrontEdge}
            onPickEnvelopeFrontEdge={handleToggleEnvelopeFrontEdgeIndex}
            setbackAuditResult={setbackAuditResult}
            setbackAuditVisible={setbackAuditActive && setbackAuditVisible}
            selectedSetbackAuditEdgeIndex={selectedSetbackAuditEdgeIndex}
            onSelectSetbackAuditEdge={setSelectedSetbackAuditEdgeIndex}
            setbackAuditLabelMode={setbackAuditLabelMode}
            buildableEnvelopeGroundElevationM={envelopeParams.groundElevationM}
            envelopeLotMeanMdtElevationM={lotMeanMdtElevationM}
            platformCutFillResult={platformCutFillResult}
            platformLayerVisibility={platformLayerVisibility}
            slopeModelResult={slopeModelResult}
            slopeLayerVisibility={slopeLayerVisibility}
            activeSlopeSection={slopeActiveSection}
            pickingFreeSlopeSection={pickingFreeSlopeSection}
            freeSlopeSectionDraftPts={freeSlopeSectionDraftPts}
            onPickFreeSlopeSectionPoint={handlePickFreeSlopeSectionPoint}
            localMdtLayers={localMdtLayers}
            localMdtRevision={localMdtRevision}
            realBuildingsDataset={mapRealBuildingsDataset}
            realBuildingsSettings={realBldSettings}
            selectedRealBuildingId={selectedRealBldId}
            onSelectRealBuilding={handleSelectRealBuilding}
          />
        </div>

        {project.viewMode === '3D-EXPLODED' && (
          <Exploded3DViewport
            projectName={project.name}
            layers={project.layers}
            studyFeature={studyAreaLayer?.data.features[0] ?? null}
            crs={project.settings.crs}
            terrainSettings={activeTerrainSettings}
            activeDemSource={activeDemSource}
            solarSettings={activeSolarSettings}
            onUpdateTerrainSettings={handleUpdateTerrainSettings}
            onUpdateSolarSettings={handleUpdateSolarSettings}
            onTerrainMeshDataChange={(mesh) => {
              if (mesh) {
                const feat = studyAreaLayer?.data.features[0];
                if (feat?.geometry && activeDemSource) {
                  studyDemCacheKeyRef.current = `${JSON.stringify(feat.geometry)}|${activeDemSource.id}|${activeDemSource.tileUrlTemplate}|${activeDemSource.encoding}|${activeDemSource.maxZoom}`;
                }
                setStudyTerrainMeshData(mesh);
              }
            }}
            onExportSolarCsv={handleExportSolarCsv}
            onExportSolarSvg={handleExportSolarSvg}
            visibilitySettings={visibilitySettings}
            losResult={losResult}
            losHoverSample={losHoverSample}
            viewshedResult={viewshedResult}
            intervisibilityResult={intervisibilityResult}
            onUpdateVisibilitySettings={handleUpdateVisibilitySettings}
            onExportVisibilityPng={(canvas) => handleExportVisibilityPng(canvas)}
            onBackTo2D={() => mutateProject((p) => ({...p, viewMode: '2D'}))}
            onStartDrawStudyArea={(mode) => {
              mutateProject((p) => ({...p, viewMode: '2D'}));
              setAutoSetStudyArea(true);
              setToolMode(mode);
            }}
            onLocateFeatureIn2D={(picked: IdentifiedFeature3D) => {
              mutateProject((p) => ({
                ...p,
                viewMode: '2D',
                camera: {
                  ...p.camera,
                  pitch: 0,
                },
                layers: p.layers.map((l) =>
                  l.id === picked.layerId ? {...l, visible: true} : l,
                ),
              }));
              setSelectedLayerId(picked.layerId);
              setSelectedFeature({
                layerId: picked.layerId,
                layerName: picked.layerName,
                featureIndex: picked.featureIndex,
                feature: picked.originalFeature,
              });
              setRightOpen(true);
              setRightTab('inspect');

              const geom = picked.originalFeature.geometry;
              if (geom && geom.type === 'Point' && Array.isArray(geom.coordinates)) {
                const [lng, lat] = geom.coordinates as [number, number];
                if (Number.isFinite(lng) && Number.isFinite(lat)) {
                  setFlyToTrigger({lng, lat, zoom: 18.5, nonce: Date.now()});
                }
              } else {
                const bbox = computeBbox({
                  type: 'FeatureCollection',
                  features: [picked.originalFeature],
                });
                if (bbox && bbox[0] === bbox[2] && bbox[1] === bbox[3]) {
                  setFlyToTrigger({lng: bbox[0], lat: bbox[1], zoom: 18.5, nonce: Date.now()});
                } else if (bbox) {
                  setFitBoundsTrigger({bbox, nonce: Date.now()});
                } else if (picked.centroidWgs84) {
                  setFlyToTrigger({
                    lng: picked.centroidWgs84[0],
                    lat: picked.centroidWgs84[1],
                    zoom: 18.5,
                    nonce: Date.now(),
                  });
                }
              }

              setStatus({
                busy: false,
                message: `Feição localizada no mapa 2D: ${picked.layerName} (#${picked.featureId})`,
                error: null,
              });
            }}
            onStatusMessage={(msg, err) =>
              setStatus({busy: false, message: msg, error: err ?? null})
            }
          />
        )}

        {rightOpen && project.viewMode !== '3D-EXPLODED' && (
          <RightPanel
            activeTab={rightTab}
            onChangeTab={setRightTab}
            layers={project.layers}
            selectedLayer={selectedLayer}
            selectedFeature={selectedFeature}
            studyAreaAnalysis={studyAreaAnalysis}
            studyAreaCoverage={studyAreaCoverage}
            sourcePriorities={sourcePriorities}
            onChangeSourcePriorities={setSourcePriorities}
            crs={project.settings.crs}
            defaultFloorHeight={project.settings.defaultFloorHeight}
            stylePresets={stylePresets}
            onUpdateLayerStyle={handleUpdateLayerStyle}
            onResetLayerStyle={handleResetLayerStyle}
            onUpdateLayerFilter={handleUpdateLayerFilter}
            onSaveStylePreset={handleSaveStylePreset}
            onSetAsStudyArea={handleSetAsStudyArea}
            onCreateBufferFromFeature={handleCreateBufferFromFeature}
            onExportAnalysisCsv={handleExportAnalysisCsv}
            onExportClippedGeoJson={handleExportClippedGeoJson}
            onExportAnalysisSvg={handleExportAnalysisSvg}
            onStartStudyAreaDraw={handleStartStudyAreaDrawFromPanel}
            onRemoveStudyArea={handleClearStudyArea}
            onRemoveStatisticalAnalysis={handleRemoveStatisticalAnalysis}
            onUpdateStudyCircleRadius={handleUpdateStudyCircleRadius}
            accessibilityAnalysis={accessibilityAnalysis}
            accessibilityLoading={accessibilityLoading}
            accessibilityProgress={accessibilityProgress}
            accessibilityError={accessibilityError}
            hasIsochrones={Boolean(rawIsochroneResult)}
            isochroneResult={isochroneResult}
            isochroneComparison={isochroneComparison}
            accessibilitySelectedCategories={accessibilitySelectedCategories}
            onChangeAccessibilityCategories={handleChangeAccessibilityCategories}
            accessibilityCriterion={accessibilityCriterion}
            onChangeAccessibilityCriterion={handleChangeAccessibilityCriterion}
            accessibilityActiveInterval={accessibilityInterval}
            onChangeAccessibilityActiveInterval={handleChangeAccessibilityInterval}
            accessibilityActiveSpeed={accessibilityActiveSpeed}
            onChangeAccessibilityActiveSpeed={handleChangeAccessibilityActiveSpeed}
            accessibilityHighlightCategory={accessibilityHighlightCategory}
            onShowAccessibilityEquipmentsOnMap={handleShowAccessibilityEquipmentsOnMap}
            onHideAccessibilityEquipmentsOnMap={handleHideAccessibilityEquipmentsOnMap}
            onRunAccessibilityAnalysis={() => void handleRunAccessibilityAnalysis()}
            onCancelAccessibilityAnalysis={handleCancelAccessibilityAnalysis}
            onRemoveAccessibilityAnalysis={handleRemoveAccessibilityAnalysis}
            onInspectAccessibilityEquipment={handleInspectAccessibilityEquipment}
            onExportAccessibilityCsv={handleExportAccessibilityCsv}
            onExportAccessibilityGeoJson={handleExportAccessibilityGeoJson}
            onExportAccessibilitySvg={handleExportAccessibilitySvg}
            onExportAccessibilityPng={handleExportAccessibilityPng}
            isochroneVizMode={isochroneVizMode}
            onChangeIsochroneVizMode={handleChangeIsochroneVizMode}
            terrainSettings={activeTerrainSettings}
            activeDemSource={activeDemSource}
            terrainMeshData={studyTerrainMeshData}
            terrainDiagnostics={terrainDiagnostics}
            toolMode={toolMode}
            elevationSample={elevationSample}
            topographicProfile={topographicProfile}
            profileLoading={profileLoading}
            profileProgressPct={profileProgressPct}
            profileError={profileError}
            profileSampleIntervalMeters={profileSampleIntervalMeters}
            profileHoverSample={profileHoverSample}
            profileSelectedSample={profileSelectedSample}
            onUpdateTerrainSettings={handleUpdateTerrainSettings}
            onActivateTerrain3D={handleActivateTerrain3D}
            onDeactivateTerrain3D={handleDeactivateTerrain3D}
            onFocusFonteGrande={handleFocusFonteGrande}
            onStartElevationQuery={() => {
              setRightOpen(true);
              setRightTab('terrain');
              setToolMode('elevation-query');
              setStatus({
                busy: false,
                message: activeLocalMdtLayer
                  ? `Clique no mapa para consultar a célula nativa do MDT (${activeLocalMdtLayer.metadata.fileName}).`
                  : 'Clique no mapa para consultar a altitude no DEM ativo.',
                error: null,
              });
            }}
            onQueryElevationGlobalFallback={handleQueryElevationGlobalFallback}
            onStartDrawProfile={() => {
              setRightOpen(true);
              setRightTab('terrain');
              setToolMode('draw-profile');
            }}
            onRemoveProfile={handleRemoveProfile}
            onChangeSampleInterval={setProfileSampleIntervalMeters}
            onRecalculateProfile={handleRecalculateProfile}
            onHoverProfileSample={setProfileHoverSample}
            onSelectProfileSample={setProfileSelectedSample}
            onExportProfileCsv={handleExportProfileCsv}
            onExportProfileGeoJson={handleExportProfileGeoJson}
            onExportProfileSvg={handleExportProfileSvg}
            onExportProfilePng={handleExportProfilePng}
            onExportProfileReport={handleExportProfileReport}
            solarSettings={activeSolarSettings}
            solarPosition={solarPosition}
            solarReferencePoint={solarReferencePoint}
            solarBuildingStats={solarBuildingStats}
            solarPreparedMetrics={solarPreparedMetrics}
            solarShadowDiagnostics={mapLibreSolarDiagnostics}
            viewMode={project.viewMode}
            onUpdateSolarSettings={handleUpdateSolarSettings}
            onActivateSolar={handleActivateSolar}
            onDeactivateSolar={handleDeactivateSolar}
            onSelectExplodedSolarMode={handleSelectExplodedSolarMode}
            onExportSolarPng={handleExportSolarPng}
            onExportSolarCsv={handleExportSolarCsv}
            onExportSolarSvg={handleExportSolarSvg}
            visibilitySettings={visibilitySettings}
            losResult={losResult}
            losHoverSample={losHoverSample}
            viewshedResult={viewshedResult}
            intervisibilityResult={intervisibilityResult}
            visibilityLoading={visibilityLoading}
            visibilityProgressStage={visibilityProgressStage}
            visibilityProgressPct={visibilityProgressPct}
            visibilityError={visibilityError}
            onUpdateVisibilitySettings={handleUpdateVisibilitySettings}
            onToolModeChange={setToolMode}
            onRunLineOfSight={(overrideParams) => void handleRunLineOfSight(overrideParams)}
            onRunViewshed={(overrideParams) => void handleRunViewshed(overrideParams)}
            onRunIntervisibility={(overridePoints) => void handleRunIntervisibility(overridePoints)}
            onCancelVisibility={handleCancelVisibility}
            onHoverLosSample={setLosHoverSample}
            onRemoveVisibilityLos={handleRemoveVisibilityLos}
            onRemoveVisibilityViewshed={handleRemoveVisibilityViewshed}
            onRemoveAllVisibility={handleRemoveAllVisibility}
            onExportVisibilityGeoJson={handleExportVisibilityGeoJson}
            onExportVisibilityCsv={handleExportVisibilityCsv}
            onExportVisibilityLosSvg={handleExportVisibilityLosSvg}
            onExportVisibilityPng={() => handleExportVisibilityPng()}
            onPrepareGdalGeoTiffInfo={handlePrepareGdalGeoTiffInfo}
            demographyNeighborhoods={demographyNeighborhoods}
            demographyTracts={demographyTracts}
            demographyCorrespondences={demographyCorrespondences}
            demographyNeighborhoodIndicators={demographyNeighborhoodIndicators}
            demographyAuditSummary={demographyAuditSummary}
            demographyIbgeBenchmark={demographyIbgeBenchmark}
            demographyDatasetMetadata={demographyDatasetMetadata}
            demographyNeighborhoodSourceLabel={demographyNeighborhoodSource}
            demographyTractSourceLabel={demographyTractSource}
            demographyTabularSourceLabel={demographyTabularSource}
            demographyWarnings={demographyWarnings}
            demographyLoading={demographyLoading}
            demographyProgress={demographyProgress}
            demographyError={demographyError}
            demographyMode={demographyMode}
            onChangeDemographyMode={setDemographyMode}
            demographyThematicConfig={demographyThematicConfig}
            onUpdateDemographyThematicConfig={(patch) =>
              setDemographyThematicConfig((prev) => ({...prev, ...patch}))
            }
            demographyClassification={demographyClassification}
            selectedDemographyNeighborhoodId={selectedDemographyNeighborhoodId}
            onSelectDemographyNeighborhood={setSelectedDemographyNeighborhoodId}
            compareNeighborhoodIds={compareNeighborhoodIds}
            onToggleCompareNeighborhood={handleToggleCompareNeighborhood}
            onClearCompareNeighborhoods={() => setCompareNeighborhoodIds([])}
            neighborhoodComparisonResult={neighborhoodComparisonResult}
            filterTractsByNeighborhoodId={filterTractsByNeighborhoodId}
            onChangeFilterTractsByNeighborhood={setFilterTractsByNeighborhoodId}
            studyAreaDemography={studyAreaDemography}
            hasStudyArea={Boolean(studyAreaLayer?.data.features[0])}
            isochroneDemography={isochroneDemography}
            availableProjectNeighborhoodLayers={availableProjectNeighborhoodLayers}
            onLoadOfficialVitoriaAndBenchmark={() => void handleLoadOfficialVitoriaAndBenchmark()}
            onSyncLiveRemoteTracts={() => void handleSyncLiveRemoteTracts()}
            onUseProjectNeighborhoodLayer={(layerId) =>
              void handleUseProjectNeighborhoodLayer(layerId)
            }
            onImportTractsGeometryFile={(file, vitoriaOnly) =>
              void handleImportTractsGeometryFile(file, vitoriaOnly)
            }
            onImportTractsTabularFile={(file, vitoriaOnly) =>
              void handleImportTractsTabularFile(file, vitoriaOnly)
            }
            onLoadTractsFromUrl={(url, vitoriaOnly) =>
              void handleLoadTractsFromUrl(url, vitoriaOnly)
            }
            onCancelDemographyLoading={handleCancelDemographyLoading}
            onClearDemographyData={resetDemographyState}
            onLocateNeighborhood={handleLocateNeighborhood}
            onSetNeighborhoodAsStudyArea={handleSetNeighborhoodAsStudyArea}
            onViewNeighborhoodTracts={handleViewNeighborhoodTracts}
            onCompareNeighborhoodFromInspect={handleCompareNeighborhoodFromInspect}
            onExportDemographyCsv={handleExportDemographyCsv}
            onExportDemographyJson={handleExportDemographyJson}
            demographyAuditFilterMode={demographyAuditFilterMode}
            onChangeDemographyAuditFilterMode={setDemographyAuditFilterMode}
            onLocateCensusTract={handleLocateCensusTract}
            onExportDemographyAuditCsv={handleExportDemographyAuditCsv}
            onExportDemographyAuditJson={handleExportDemographyAuditJson}
            urbanActiveSubTab={urbanActiveSubTab}
            onChangeUrbanActiveSubTab={setUrbanActiveSubTab}
            urbanScopeLoadedCount={{
              lots: urbanScopeBundle?.lots.features.length ?? 0,
              blocks: urbanScopeBundle?.blocks.features.length ?? 0,
              neighborhoods: urbanScopeBundle?.neighborhoods.features.length ?? 0,
              zoning: urbanScopeBundle?.zoning.features.length ?? 0,
              publicBuildings: urbanScopeBundle?.buildingsPublic.features.length ?? 0,
            }}
            urbanScopeLabel={urbanScopeLabel}
            urbanLoading={urbanLoading}
            urbanProgress={urbanProgress}
            urbanError={urbanError}
            onLoadPmvUrbanScope={(mode) => void handleLoadPmvUrbanScope(mode)}
            onCancelUrbanLoad={handleCancelUrbanLoad}
            urbanParameterMode={urbanParameterMode}
            onChangeUrbanParameterMode={(mode) => {
              setUrbanParameterMode(mode);
              setUrbanAnalysisResult(null);
            }}
            urbanNormativeTable={urbanNormativeTable}
            urbanSimulationTable={urbanSimulationTable}
            onImportUrbanParamsFile={(file, targetMode) =>
              void handleImportUrbanParamsFile(file, targetMode)
            }
            onUpdateUrbanSimulationZone={handleUpdateUrbanSimulationZone}
            urbanAnalysisResult={urbanAnalysisResult}
            urbanStudyAreaCapacity={urbanStudyAreaCapacity}
            onRunUrbanCalculation={() => void handleRunUrbanCalculation()}
            urbanCalculating={urbanCalculating}
            selectedUrbanLotId={selectedUrbanLotId}
            onLocateUrbanLot={handleLocateUrbanLot}
            onAnalyzeUrbanLotTerrain={handleAnalyzeUrbanLotTerrain}
            onSimulateUrbanLotEnvelope={handleSimulateUrbanLotEnvelope}
            highlightedUrbanLotZonesId={highlightedUrbanLotZonesId}
            onHighlightUrbanLotZones={setHighlightedUrbanLotZonesId}
            urbanScenarios={urbanScenarios}
            onSaveUrbanScenario={handleSaveUrbanScenario}
            onDeleteUrbanScenario={(id) =>
              setUrbanScenarios((prev) => prev.filter((s) => s.id !== id))
            }
            urbanThematicConfig={urbanThematicConfig}
            onUpdateUrbanThematicConfig={(patch) =>
              setUrbanThematicConfig((prev) => ({...prev, ...patch}))
            }
            urbanClassification={urbanClassification}
            urbanPublicBuildingSource={urbanPublicBuildingSource}
            urbanInstitutionalBuildingSource={urbanInstitutionalBuildingSource}
            urbanActiveBuildingSourceType={urbanActiveBuildingSourceType}
            onSelectUrbanActiveBuildingSource={setUrbanActiveBuildingSourceType}
            onImportInstitutionalBuildingsFile={(file) =>
              void handleImportInstitutionalBuildingsFile(file)
            }
            onUpdateBuildingMapping={handleUpdateBuildingMapping}
            onRemoveInstitutionalBuildingData={handleRemoveInstitutionalBuildingData}
            urbanEnterpriseConfig={urbanEnterpriseConfig}
            urbanEnterpriseValidationMessage={urbanEnterpriseValidationMessage}
            urbanEnterpriseValidationOk={urbanEnterpriseValidationOk}
            onUpdateUrbanEnterpriseConfig={(patch) => {
              setUrbanEnterpriseConfig((prev) => ({...prev, ...patch}));
              setUrbanEnterpriseValidationMessage(null);
            }}
            onValidateUrbanEnterpriseConfig={handleValidateUrbanEnterpriseConfig}
            bdgisConnectorState={bdgisConnectorState}
            bdgisSqlBuildingSource={bdgisSqlBuildingSource}
            onConnectBdgisWindows={() => void handleConnectBdgisWindows()}
            onDisconnectBdgis={() => void handleDisconnectBdgis()}
            onSelectBdgisLayer={(layerId) =>
              setBdgisConnectorState((prev) => ({...prev, selectedLayerId: layerId}))
            }
            onQueryBdgisBuildings={() => void handleQueryBdgisBuildings()}
            onUpdateBdgisSqlMapping={handleUpdateBdgisSqlMapping}
            urbanNormativeMatrix={urbanNormativeMatrix}
            urbanMatrixAuditReport={urbanMatrixAuditReport}
            urbanMatrixComparison={urbanMatrixComparison}
            urbanPendingMatrixReview={urbanPendingMatrixReview}
            urbanSelectedUseCategory={urbanSelectedUseCategory}
            onChangeUrbanUseCategory={setUrbanSelectedUseCategory}
            urbanSelectedRoadHierarchy={urbanSelectedRoadHierarchy}
            onChangeUrbanRoadHierarchy={setUrbanSelectedRoadHierarchy}
            urbanNormativeReferenceDate={urbanNormativeReferenceDate}
            onChangeUrbanNormativeReferenceDate={setUrbanNormativeReferenceDate}
            onImportNormativeMatrixFile={(file) => void handleImportNormativeMatrixFile(file)}
            onApprovePendingMatrix={handleApprovePendingMatrix}
            onDiscardPendingMatrix={() => setUrbanPendingMatrixReview(null)}
            onExportNormativeMatrixJson={() =>
              exportNormativeMatrixJson(urbanNormativeMatrix, project.name)
            }
            onExportNormativeAuditJson={() =>
              exportNormativeAuditJson({
                matrix: urbanNormativeMatrix,
                audit: urbanMatrixAuditReport,
                comparison: urbanMatrixComparison,
                projectName: project.name,
              })
            }
            onExportNormativeCsvTemplate={() => exportNormativeCsvTemplate(project.name)}
            urbanAnnex15Table={urbanAnnex15Table}
            urbanAnnex15AuditReport={urbanAnnex15AuditReport}
            urbanAnnex15Comparison={urbanAnnex15Comparison}
            urbanPendingAnnex15Review={urbanPendingAnnex15Review}
            urbanConsideredHeightM={urbanConsideredHeightM}
            onChangeUrbanConsideredHeightM={setUrbanConsideredHeightM}
            urbanAnnex15Over90mPolicy={urbanAnnex15Over90mPolicy}
            onChangeUrbanAnnex15Over90mPolicy={setUrbanAnnex15Over90mPolicy}
            onImportAnnex15File={(file) => void handleImportAnnex15File(file)}
            onApprovePendingAnnex15={handleApprovePendingAnnex15}
            onDiscardPendingAnnex15={() => setUrbanPendingAnnex15Review(null)}
            onExportAnnex15Json={() => exportAnnex15TableJson(urbanAnnex15Table, project.name)}
            onExportAnnex15Csv={() => exportAnnex15TableCsv(urbanAnnex15Table, project.name)}
            onExportAnnex15CsvTemplate={() => exportAnnex15CsvTemplate(project.name)}
            onExportAnnex15AuditJson={() =>
              exportAnnex15AuditJson({
                table: urbanAnnex15Table,
                audit: urbanAnnex15AuditReport,
                comparison: urbanAnnex15Comparison,
                projectName: project.name,
              })
            }
            onLoadBundledPhase923Reviews={() => void handleLoadBundledPhase923Reviews(false)}
            urbanAnnex9Consolidation={urbanAnnex9Consolidation}
            onImportAnnex9Table01File={(file) => void handleImportAnnex9Table01File(file)}
            onImportAnnex9Table02File={(file) => void handleImportAnnex9Table02File(file)}
            onLoadBundledPhase924Annex9={() => void handleLoadBundledPhase924Annex9(false)}
            onExportAnnex9ConsolidationJson={() =>
              urbanAnnex9Consolidation &&
              exportAnnex9ConsolidationJson(urbanAnnex9Consolidation, project.name)
            }
            urbanMatrixLinkAudit={urbanMatrixLinkAudit}
            urbanCalcCoverageReport={urbanCalcCoverageReport}
            urbanLotUseScenario={urbanLotUseScenario}
            onChangeUrbanLotUseScenario={setUrbanLotUseScenario}
            urbanSelectedLotPreliminarySim={urbanSelectedLotPreliminarySim}
            envelopeSelectedLot={envelopeSelectedLot}
            envelopeParams={envelopeParams}
            onUpdateEnvelopeParams={handleUpdateEnvelopeParams}
            envelopeResult={envelopeResult}
            envelopeVisible={envelopeVisible}
            onToggleEnvelopeVisible={setEnvelopeVisible}
            pickingEnvelopeFrontEdge={pickingEnvelopeFrontEdge}
            onTogglePickingEnvelopeFrontEdge={setPickingEnvelopeFrontEdge}
            onToggleEnvelopeFrontEdgeIndex={handleToggleEnvelopeFrontEdgeIndex}
            onFocusEnvelopeCameraPreset={handleFocusEnvelopeCameraPreset}
            envelopeScenarios={envelopeScenarios}
            onSaveEnvelopeScenario={handleSaveEnvelopeScenario}
            onDeleteEnvelopeScenario={handleDeleteEnvelopeScenario}
            onExportEnvelopeJson={handleExportEnvelopeJson}
            onExportEnvelopeCsv={handleExportEnvelopeCsv}
            onExportEnvelopeGlb={() => void handleExportEnvelopeGlb()}
            onExportEnvelopePng={handleExportEnvelopePng}
            exportingEnvelopeGlb={exportingEnvelopeGlb}
            envelopeExportStatusMessage={envelopeExportStatusMessage}
            lotMdtStats={selectedLotMdtStats}
            nativeZonalStats={nativeZonalStats}
            nativeZonalLoading={nativeZonalLoading}
            nativeZonalProgress={nativeZonalProgress}
            nativeZonalError={nativeZonalError}
            allowResampledZonalApprox={allowResampledZonalApprox}
            onToggleAllowResampledZonalApprox={setAllowResampledZonalApprox}
            onCancelNativeZonal={handleCancelNativeZonal}
            onReattachNativeMdtFile={handleReattachActiveMdtFile}
            nativeTransectProfile={nativeTransectProfile}
            nativeTransectLoading={nativeTransectLoading}
            onGenerateLotTransect={(spacingM, interpolateGaps) =>
              void handleGenerateLotTransect(spacingM, interpolateGaps)
            }
            onExportTransectCsv={handleExportTransectCsv}
            onExportTransectGeoJson={handleExportTransectGeoJson}
            setbackAuditActive={setbackAuditActive}
            onToggleSetbackAuditActive={(next) => {
              setSetbackAuditActive(next);
              if (next) {
                setSetbackAuditVisible(true);
                setEnvelopeVisible(true);
              }
            }}
            setbackAuditVisible={setbackAuditVisible}
            onToggleSetbackAuditVisible={setSetbackAuditVisible}
            setbackAuditResult={setbackAuditResult}
            selectedSetbackAuditEdgeIndex={selectedSetbackAuditEdgeIndex}
            onSelectSetbackAuditEdge={setSelectedSetbackAuditEdgeIndex}
            setbackAuditLabelMode={setbackAuditLabelMode}
            onChangeSetbackAuditLabelMode={setSetbackAuditLabelMode}
            diagnostics3dSlot={
              <Diagnostics3DPanel
                snapshot={diagnostic3DSnapshot}
                consistencyReport={integratedConsistencyReport}
                cotaMdsAuditReport={cotaMdsResult?.auditReport ?? null}
              />
            }
            onExportSetbackAuditCsv={handleExportSetbackAuditCsv}
            onExportSetbackAuditJson={handleExportSetbackAuditJson}
            onExportSetbackAuditGeoJson={handleExportSetbackAuditGeoJson}
            platformDomainKind={platformDomainKind}
            onChangePlatformDomainKind={(kind) => {
              setPlatformDomainKind(kind);
              setPlatformCutFillGrid(null);
              setPlatformComparisonProfile(null);
              setPlatformCutFillError(null);
            }}
            platformHasCustomPolygon={Boolean(platformCustomPolygon)}
            onUseStudyPolygonAsPlatformCustom={handleUseStudyPolygonAsPlatformCustom}
            platformElevationMode={platformElevationMode}
            onChangePlatformElevationMode={setPlatformElevationMode}
            platformManualElevationM={platformManualElevationM}
            onChangePlatformManualElevationM={(val) => {
              setPlatformManualInitialized(true);
              setPlatformManualElevationM(val);
            }}
            platformIntegrationMethod={platformIntegrationMethod}
            onChangePlatformIntegrationMethod={(method) => {
              setPlatformIntegrationMethod(method);
              setPlatformCutFillGrid(null);
            }}
            platformAllowResampledApprox={platformAllowResampledApprox}
            onTogglePlatformAllowResampledApprox={(next) => {
              setPlatformAllowResampledApprox(next);
              setPlatformCutFillGrid(null);
            }}
            platformHasMdtDataset={platformHasMdtDataset}
            platformHasNativeHandle={platformHasNativeHandle}
            platformCutFillLoading={platformCutFillLoading}
            platformCutFillProgress={platformCutFillProgress}
            platformCutFillError={platformCutFillError}
            onCancelPlatformCutFill={handleCancelPlatformCutFill}
            onComputePlatformCutFill={() => void handleComputePlatformCutFill()}
            platformCutFillResult={platformCutFillResult}
            platformGeotechParams={platformGeotechParams}
            onUpdatePlatformGeotechParams={(patch) =>
              setPlatformGeotechParams((prev) => ({...prev, ...patch}))
            }
            platformLayerVisibility={platformLayerVisibility}
            onUpdatePlatformLayerVisibility={handleUpdatePlatformLayerVisibility}
            platformComparisonProfile={platformComparisonProfile}
            platformComparisonProfileLoading={platformComparisonProfileLoading}
            onGeneratePlatformComparisonProfile={() =>
              void handleGeneratePlatformComparisonProfile()
            }
            onExportPlatformProfileCsv={handleExportPlatformProfileCsv}
            onExportPlatformProfileGeoJson={handleExportPlatformProfileGeoJson}
            onExportPlatformJson={handleExportPlatformJson}
            onExportPlatformCsv={handleExportPlatformCsv}
            onExportPlatformGeoJson={handleExportPlatformGeoJson}
            onExportPlatformGlb={() => void handleExportPlatformGlb()}
            exportingPlatformGlb={exportingPlatformGlb}
            slopeSectionSlot={
              <SlopeAndSectionsSection
                hasPlatformResult={Boolean(platformCutFillResult)}
                hasNativeHandle={platformHasNativeHandle}
                params={slopeParams}
                onUpdateParams={(patch) =>
                  setSlopeParams((prev) => ({
                    ...prev,
                    ...patch,
                    isIllustrativeDefault:
                      patch.cutSlopeHPerV !== undefined || patch.fillSlopeHPerV !== undefined
                        ? false
                        : prev.isIllustrativeDefault,
                  }))
                }
                loading={slopeLoading}
                progress={slopeProgress}
                error={slopeError}
                onCompute={() => void handleComputeSlopeModel()}
                onCancel={handleCancelSlopeModel}
                result={slopeModelResult}
                layerVisibility={slopeLayerVisibility}
                onUpdateLayerVisibility={handleUpdateSlopeLayerVisibility}
                activeSection={slopeActiveSection}
                sectionLoading={slopeSectionLoading}
                pickingFreeSection={pickingFreeSlopeSection}
                onGenerateSection={(kind) => void handleGenerateSlopeSection(kind)}
                onTogglePickingFreeSection={handleTogglePickingFreeSlopeSection}
                freeSectionDraftCount={freeSlopeSectionDraftPts.length}
                onExportSectionSvg={handleExportSlopeSectionSvg}
                onExportSectionPng={handleExportSlopeSectionPng}
                onExportSectionCsv={handleExportSlopeSectionCsv}
                onExportSectionGeoJson={handleExportSlopeSectionGeoJson}
                scenarios={slopeScenarios}
                onSaveScenario={handleSaveSlopeScenario}
                onDeleteScenario={handleDeleteSlopeScenario}
                onSelectScenario={handleSelectSlopeScenario}
                onExportJson={handleExportSlopeJson}
                onExportCsv={handleExportSlopeCsv}
                onExportGeoJson={handleExportSlopeGeoJson}
                onExportGlb={() => void handleExportSlopeGlb()}
                onExportPng={handleExportEnvelopePng}
                exportingGlb={exportingSlopeGlb}
              />
            }
            realBuildingsPanelSlot={
              <RealBuildingsPanel
                activeSourceKind={realBldSourceKind}
                onChangeSourceKind={setRealBldSourceKind}
                dataset={realBuildingsDataset}
                loading={realBldLoading}
                progress={realBldProgress}
                error={realBldError}
                hasStudyArea={Boolean(studyAreaLayer?.data.features[0])}
                hasLocalMdt={platformHasMdtDataset}
                localMdtName={preferredLocalMdtLayer?.metadata.fileName ?? null}
                localMdtVerticalDatumDeclared={Boolean(
                  preferredLocalMdtLayer?.metadata.verticalDatumDeclared,
                )}
                mapping={realBldMapping}
                onUpdateMapping={(patch) => setRealBldMapping((prev) => ({...prev, ...patch}))}
                displaySettings={realBldSettings}
                onUpdateDisplaySettings={(patch) =>
                  setRealBldSettings((prev) => ({...prev, ...patch}))
                }
                selectedBuildingId={selectedRealBldId}
                onSelectBuilding={setSelectedRealBldId}
                onLoadPmvViewport={(bypass) => void handleLoadRealPmvBuildings(bypass)}
                onImportLocalFile={(file) => void handleImportRealLocalBuildings(file)}
                onCancelLoad={handleCancelRealBuildingsLoad}
                onRemoveDataset={handleRemoveRealBuildingsDataset}
                onExportGeoJson={handleExportRealBuildingsGeoJson}
                onExportCsv={handleExportRealBuildingsCsv}
                bdgisFutureConfig={bdgisFutureConfig}
                onUpdateBdgisFutureConfig={(patch) =>
                  setBdgisFutureConfig((prev) => ({...prev, ...patch}))
                }
                envelopeAvailable={Boolean(envelopeResult)}
                envelopeVisible={envelopeVisible}
                onToggleEnvelopeVisible={setEnvelopeVisible}
                envelopeOpacity={envelopeParams.opacity}
                onChangeEnvelopeOpacity={(val) => handleUpdateEnvelopeParams({opacity: val})}
                cotaMdsSectionSlot={
                  <CotaMdsVolumetrySection
                    hasBuildings={Boolean(realBldRaw && realBldRaw.rawFeatures.length > 0)}
                    localMdtLayers={localMdtLayers}
                    selectedMdtId={cotaMdsSelectedMdtId}
                    onChangeSelectedMdtId={setCotaMdsSelectedMdtId}
                    params={cotaMdsParams}
                    onUpdateParams={(patch) => setCotaMdsParams((prev) => ({...prev, ...patch}))}
                    loading={cotaMdsLoading}
                    progress={cotaMdsProgress}
                    error={cotaMdsError}
                    result={cotaMdsResult}
                    useThematicColors={cotaMdsUseThematicColors}
                    onToggleUseThematicColors={setCotaMdsUseThematicColors}
                    selectedBuildingId={selectedRealBldId}
                    onCompute={() => void handleComputeCotaMdsVolumetry()}
                    onCancel={handleCancelCotaMdsVolumetry}
                    onExportGeoJson={handleExportCotaMdsGeoJson}
                    onExportCsv={handleExportCotaMdsCsv}
                    onExportJson={handleExportCotaMdsJson}
                    onExportGlb={() => void handleExportCotaMdsGlb()}
                    exportingGlb={exportingCotaMdsGlb}
                  />
                }
              />
            }
            onExportUrbanLotsCsv={() =>
              urbanAnalysisResult &&
              exportUrbanLotsCsv({
                projectName: project.name,
                result: urbanAnalysisResult,
                parameterTable: activeUrbanTableForExport,
                scenarios: urbanScenarios,
              })
            }
            onExportUrbanBlocksCsv={() =>
              urbanAnalysisResult &&
              exportUrbanBlocksCsv({
                projectName: project.name,
                result: urbanAnalysisResult,
                parameterTable: activeUrbanTableForExport,
                scenarios: urbanScenarios,
              })
            }
            onExportUrbanNeighborhoodsCsv={() =>
              urbanAnalysisResult &&
              exportUrbanNeighborhoodsCsv({
                projectName: project.name,
                result: urbanAnalysisResult,
                parameterTable: activeUrbanTableForExport,
                scenarios: urbanScenarios,
              })
            }
            onExportUrbanLotZoneCsv={() =>
              urbanAnalysisResult &&
              exportUrbanLotZoneCsv({
                projectName: project.name,
                result: urbanAnalysisResult,
                parameterTable: activeUrbanTableForExport,
                scenarios: urbanScenarios,
              })
            }
            onExportUrbanLotsGeoJson={() =>
              urbanAnalysisResult &&
              exportUrbanLotsGeoJson({
                projectName: project.name,
                result: urbanAnalysisResult,
                parameterTable: activeUrbanTableForExport,
                scenarios: urbanScenarios,
              })
            }
            onExportUrbanParamsJson={() =>
              exportUrbanParamsJson(activeUrbanTableForExport, project.name)
            }
            onExportUrbanAuditJson={() =>
              urbanAnalysisResult &&
              exportUrbanAuditJson({
                projectName: project.name,
                result: urbanAnalysisResult,
                parameterTable: activeUrbanTableForExport,
                scenarios: urbanScenarios,
              })
            }
          />
        )}
      </main>

      {/* Barra Inferior */}
      <BottomBar
        cursorLng={cursorCoords[0]}
        cursorLat={cursorCoords[1]}
        camera={project.camera}
        crs={project.settings.crs}
        measurement={measurement}
        elevationSample={elevationSample}
        status={status}
        onToggleCrs={() =>
          handleUpdateSettings({
            crs: project.settings.crs === 'EPSG:4326' ? 'EPSG:31984' : 'EPSG:4326',
          })
        }
        onActivateMeasureDistance={() =>
          setToolMode((m) => (m === 'measure-distance' ? 'select' : 'measure-distance'))
        }
        onDismissError={() => setStatus((s) => ({...s, error: null}))}
      />

      {/* Modais */}
      {activeModal === 'open' && (
        <OpenProjectModal
          projects={savedProjects}
          currentProjectId={project.id}
          onClose={() => setActiveModal(null)}
          onLoadProject={handleLoadProject}
          onDeleteProject={handleDeleteSavedProject}
          onImportProjectFile={handleImportProjectFile}
        />
      )}

      {activeModal === 'connect-municipal' && targetMunicipalSlotId && (
        (() => {
          const slotLayer = project.layers.find((l) => l.id === targetMunicipalSlotId);
          if (!slotLayer) return null;
          return (
            <MunicipalConnectModal
              slotLayer={slotLayer}
              discoveredServices={discoveredServices}
              hasStudyArea={Boolean(studyAreaLayer)}
              customUrls={{
                dadosAbertosUrl: project.settings.dataSources?.vitoriaDadosAbertosUrl,
                hubGeowebUrl: project.settings.dataSources?.vitoriaHubGeowebUrl,
              }}
              onClose={() => {
                abortControllerRef.current?.abort();
                setTargetMunicipalSlotId(null);
                setActiveModal(null);
              }}
              onConnectOfficial={handleConnectMunicipalOfficial}
              onCancelOfficial={() => {
                abortControllerRef.current?.abort();
              }}
              onChooseLocalFile={() => {
                setActiveModal('import');
              }}
            />
          );
        })()
      )}

      {activeModal === 'import' && (
        <ImportModal
          targetSlotName={
            targetMunicipalSlotId
              ? project.layers.find((l) => l.id === targetMunicipalSlotId)?.name
              : null
          }
          onClose={() => {
            setTargetMunicipalSlotId(null);
            setActiveModal(null);
          }}
          onImportFiles={handleImportFiles}
          onLoadOsmViewport={(cats) => handleLoadOsmData(cats, 'viewport')}
        />
      )}

      {activeModal === 'export' && (
        <ExportModal
          projectName={project.name}
          layers={project.layers}
          hasStudyAreaAnalysis={Boolean(studyAreaAnalysis)}
          onClose={() => setActiveModal(null)}
          onExportPng={handleExportPng}
          onExportGeoJson={(layerId) => {
            const l = project.layers.find((x) => x.id === layerId);
            if (l) exportLayerGeoJson(l);
          }}
          onExportCsv={(layerId) => {
            const l = project.layers.find((x) => x.id === layerId);
            if (l) exportLayerCsv(l);
          }}
          onExportProject={() => exportProjectJson(project)}
          onExportAnalysisCsv={handleExportAnalysisCsv}
          onExportClippedGeoJson={handleExportClippedGeoJson}
          onExportAnalysisSvg={handleExportAnalysisSvg}
        />
      )}

      {activeModal === 'settings' && (
        <SettingsModal
          settings={project.settings}
          onUpdate={handleUpdateSettings}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'help' && <HelpModal onClose={() => setActiveModal(null)} />}

      {activeModal === 'confirm-new' && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Criar novo projeto?
            </h2>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
              Existem alterações não salvas no projeto atual. Deseja salvar antes de iniciar um novo projeto em Vitória (ES)?
            </p>
            <div className="mt-4 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-md border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={createFreshProject}
                className="rounded-md border border-red-200 px-3 py-1.5 font-medium text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
              >
                Descartar e Criar
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleSaveProject();
                  createFreshProject();
                }}
                className="rounded-md bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-600"
              >
                Salvar e Criar
              </button>
            </div>
          </div>
        </div>
      )}
      {activeModal === 'confirm-replace-study-area' && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Substituir Área de Estudo existente?
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Já existe uma Área de Estudo delimitada. Ao substituí-la, os indicadores anteriores serão recalculados para o novo perímetro, mas todas as camadas carregadas (Prefeitura de Vitória, OpenStreetMap, arquivos locais) e desenhos manuais serão preservados.
            </p>
            <div className="mt-4 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setPendingStudyAreaAction(null);
                  setActiveModal(null);
                }}
                className="rounded-md border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmReplaceStudyArea}
                className="rounded-md bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-600"
              >
                Substituir Área de Estudo
              </button>
            </div>
          </div>
        </div>
      )}

      {activeModal === 'confirm-clear-project' && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Limpar Projeto?
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Esta ação limpa integralmente o projeto atual: remove todas as camadas carregadas, feições desenhadas manualmente, Área de Estudo e indicadores. Se quiser apagar apenas o perímetro analisado, use &quot;REMOVER ÁREA DE ESTUDO&quot;.
            </p>
            <div className="mt-4 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-md border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeClearProject}
                className="rounded-md bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-500"
              >
                Limpar Projeto
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
