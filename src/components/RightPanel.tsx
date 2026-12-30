import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  BarChart3,
  Building2,
  Circle,
  Compass,
  Crosshair,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  Filter,
  GitCompare,
  Grid2x2,
  Info,
  Landmark,
  Layers,
  MapPin,
  Mountain,
  Palette,
  PenTool,
  RotateCcw,
  Route,
  Save,
  Scale,
  Sliders,
  Square,
  Sun,
  Trash2,
  Trees,
  Upload,
  Users,
} from 'lucide-react';
import {
  DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG,
  DEFAULT_SOLAR_SETTINGS,
  DEFAULT_TERRAIN_SETTINGS,
  DEFAULT_VISIBILITY_SETTINGS,
} from '../constants/basemaps';
import {AccessibilityPanel} from './AccessibilityPanel';
import {DemographyPanel} from './DemographyPanel';
import {SolarAnalysisPanel} from './SolarAnalysisPanel';
import {TopographicProfilePanel} from './TopographicProfilePanel';
import {UrbanCapacityPanel} from './UrbanCapacityPanel';
import {VisibilityPanel} from './VisibilityPanel';
import {exportStyleJson} from '../services/exporters';
import {importStyleFile} from '../services/importers';
import type {
  AccessibilityAnalysisCategory,
  AccessibilityAnalysisResult,
  AccessibilityEquipmentItem,
  AccessibilityLoadProgress,
  AnalysisSourcePriorities,
  AttributeFilter,
  BuildableEnvelopeParams,
  BuildableEnvelopeResult,
  BuildableEnvelopeScenario,
  CensusTractFeature,
  CoordinateSystem,
  DemographyAuditFilterMode,
  DemographyAuditSummary,
  DemographyClassificationResult,
  DemographyIsochroneResult,
  DemographyLoadProgress,
  DemographyPanelMode,
  DemographyStudyAreaResult,
  DemographyThematicConfig,
  DemSourceConfig,
  ElevationSample,
  FilterOperator,
  GeoLayer,
  IbgeMunicipalBenchmark,
  IbgeTractDatasetMetadata,
  IntervisibilityPoint,
  IntervisibilityResult,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  IsochroneComparisonVisualizationMode,
  LayerStyle,
  LineOfSightResult,
  LineOfSightSample,
  NeighborhoodComparisonResult,
  NeighborhoodDemographyIndicator,
  NeighborhoodFeature,
  PolygonCountCriterion,
  SavedStylePreset,
  SelectedFeatureInfo,
  SolarAnalysisSettings,
  SolarBuildingShadowStats,
  SolarExplodedMode,
  SolarPositionInfo,
  SolarPreparedMetrics,
  SolarReferencePoint,
  SolarShadowDiagnostics,
  SourcePriorityMode,
  StudyAreaAnalysisResult,
  StudyAreaCoverageStatus,
  SymbologyMode,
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
  NormativeMatrixAuditReport,
  NormativeMatrixComparison,
  NormativeRulesMatrix,
  Annex15AuditReport,
  Annex15Over90mPolicy,
  Annex15SetbackTable,
  Annex15TableComparison,
  Annex9IndicesConsolidationPackage,
  LotMdtTerrainStats,
  LotPreliminarySimulationResult,
  NativeTransectProfile,
  NativeZonalStats,
  PlatformComparisonProfile,
  PlatformCutFillResult,
  PlatformDomainKind,
  PlatformElevationMode,
  PlatformGeotechParams,
  PlatformIntegrationMethod,
  PlatformLayerVisibility,
  SetbackAuditLabelMode,
  SetbackAuditResult,
  NormativeCalculationParameterCoverage,
  NormativeLotUseScenario,
  NormativeMatrixLinkAudit,
  ParcelCapacityResult,
  PendingAnnex15TableReview,
  PendingNormativeMatrixReview,
  StudyAreaCapacityResult,
  UrbanCapacityAnalysisResult,
  UrbanCapacityClassificationResult,
  UrbanCapacityLoadProgress,
  UrbanCapacityPanelSubTab,
  UrbanCapacityScenario,
  UrbanCapacityThematicConfig,
  UrbanParameterMode,
  UrbanParameterTable,
  UrbanZoneParameter,
  ViewMode,
  ViewshedResult,
  VisibilitySettings,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {
  computeBuildingSceneAltimetry,
  hasCotaMdsAttribute,
  inspectBuildingVolumetry,
  summarizeBuildingVolumetry,
} from '../utils/buildingVolumetry';
import {formatCoordinates} from '../utils/crs';
import {
  computeFeatureMetrics,
  computeLayerStats,
  generateCategoryRules,
  generateGraduatedBreaks,
  resolveFeatureHeight,
} from '../utils/geoprocessing';
import {
  buildSolarPreparedMetrics,
  computeSolarPosition,
  localDateTimeToUtcDate,
} from '../utils/solarAnalysis';
import {
  extractStudyCircleInfo,
  getSourceOriginLabel,
  inspectFeatureZoningIntersection,
  isZoningFeatureProps,
  resolveLayerSourceOrigin,
} from '../utils/spatialAnalysis';

export type RightTab =
  | 'properties'
  | 'inspect'
  | 'area'
  | 'accessibility'
  | 'terrain'
  | 'solar'
  | 'visibility'
  | 'demography'
  | 'urban-capacity'
  | 'real-buildings';

interface RightPanelProps {
  activeTab: RightTab;
  onChangeTab: (tab: RightTab) => void;
  layers?: GeoLayer[];
  selectedLayer: GeoLayer | null;
  selectedFeature: SelectedFeatureInfo | null;
  studyAreaAnalysis: StudyAreaAnalysisResult | null;
  studyAreaCoverage: StudyAreaCoverageStatus | null;
  sourcePriorities: AnalysisSourcePriorities;
  onChangeSourcePriorities: (next: AnalysisSourcePriorities) => void;
  crs: CoordinateSystem;
  defaultFloorHeight: number;
  stylePresets: SavedStylePreset[];
  onUpdateLayerStyle: (layerId: string, style: LayerStyle) => void;
  onResetLayerStyle: (layerId: string) => void;
  onUpdateLayerFilter: (layerId: string, filter: AttributeFilter) => void;
  onSaveStylePreset: (name: string, style: LayerStyle) => void;
  onSetAsStudyArea: (feature: SelectedFeatureInfo) => void;
  onCreateBufferFromFeature: (feature: SelectedFeatureInfo, radiusMeters: number) => void;
  onExportAnalysisCsv: () => void;
  onExportClippedGeoJson: () => void;
  onExportAnalysisSvg: () => void;
  onStartStudyAreaDraw: (mode: 'draw-circle' | 'draw-rectangle' | 'draw-polygon') => void;
  onRemoveStudyArea: () => void;
  onRemoveStatisticalAnalysis: () => void;
  onUpdateStudyCircleRadius: (radiusMeters: number) => void;
  // Fase 4.2: Acessibilidade Territorial
  accessibilityAnalysis: AccessibilityAnalysisResult | null;
  accessibilityLoading: boolean;
  accessibilityProgress: AccessibilityLoadProgress | null;
  accessibilityError: string | null;
  hasIsochrones: boolean;
  isochroneResult: IsochroneCalculationResult | null;
  isochroneComparison: IsochroneComparisonResult | null;
  accessibilitySelectedCategories: AccessibilityAnalysisCategory[];
  onChangeAccessibilityCategories: (next: AccessibilityAnalysisCategory[]) => void;
  accessibilityCriterion: PolygonCountCriterion;
  onChangeAccessibilityCriterion: (next: PolygonCountCriterion) => void;
  accessibilityActiveInterval: 5 | 10 | 15;
  onChangeAccessibilityActiveInterval: (min: 5 | 10 | 15) => void;
  accessibilityActiveSpeed: WalkingSpeedKmh;
  onChangeAccessibilityActiveSpeed: (speed: WalkingSpeedKmh) => void;
  accessibilityHighlightCategory: AccessibilityEquipmentItem['category'] | 'all' | null;
  onShowAccessibilityEquipmentsOnMap: (
    category: AccessibilityEquipmentItem['category'] | 'all',
  ) => void;
  onHideAccessibilityEquipmentsOnMap: () => void;
  onRunAccessibilityAnalysis: () => void;
  onCancelAccessibilityAnalysis: () => void;
  onRemoveAccessibilityAnalysis: () => void;
  onInspectAccessibilityEquipment: (item: AccessibilityEquipmentItem) => void;
  onExportAccessibilityCsv: () => void;
  onExportAccessibilityGeoJson: () => void;
  onExportAccessibilitySvg: () => void;
  onExportAccessibilityPng: () => void;
  isochroneVizMode: IsochroneComparisonVisualizationMode;
  onChangeIsochroneVizMode: (mode: IsochroneComparisonVisualizationMode) => void;
  // Fase 5: Terreno 3D real e Perfil Topográfico
  terrainSettings?: Terrain3DSettings;
  activeDemSource?: DemSourceConfig | null;
  terrainMeshData?: TerrainMeshGridData | null;
  terrainDiagnostics?: TerrainDiagnosticsState | null;
  diagnostics3dSlot?: React.ReactNode;
  toolMode?: ToolMode;
  elevationSample?: ElevationSample | null;
  topographicProfile?: TopographicProfileResult | null;
  profileLoading?: boolean;
  profileProgressPct?: number;
  profileError?: string | null;
  profileSampleIntervalMeters?: number;
  profileHoverSample?: TopographicProfileSample | null;
  profileSelectedSample?: TopographicProfileSample | null;
  onUpdateTerrainSettings?: (patch: Partial<Terrain3DSettings>) => void;
  onActivateTerrain3D?: () => void;
  onDeactivateTerrain3D?: () => void;
  onFocusFonteGrande?: () => void;
  onStartElevationQuery?: () => void;
  onQueryElevationGlobalFallback?: (lng: number, lat: number) => void;
  onStartDrawProfile?: () => void;
  onRemoveProfile?: () => void;
  onChangeSampleInterval?: (meters: number) => void;
  onRecalculateProfile?: () => void;
  onHoverProfileSample?: (sample: TopographicProfileSample | null) => void;
  onSelectProfileSample?: (sample: TopographicProfileSample | null) => void;
  onExportProfileCsv?: () => void;
  onExportProfileGeoJson?: () => void;
  onExportProfileSvg?: () => void;
  onExportProfilePng?: () => void;
  onExportProfileReport?: () => void;
  // Fase 6: Análise Solar, Trajetória do Sol e Sombras 3D
  solarSettings?: SolarAnalysisSettings;
  solarPosition?: SolarPositionInfo;
  solarReferencePoint?: SolarReferencePoint;
  solarBuildingStats?: SolarBuildingShadowStats;
  solarPreparedMetrics?: SolarPreparedMetrics;
  solarShadowDiagnostics?: SolarShadowDiagnostics | null;
  viewMode?: ViewMode;
  onUpdateSolarSettings?: (patch: Partial<SolarAnalysisSettings>) => void;
  onActivateSolar?: () => void;
  onDeactivateSolar?: () => void;
  onSelectExplodedSolarMode?: (mode: SolarExplodedMode) => void;
  onExportSolarPng?: () => void;
  onExportSolarCsv?: () => void;
  onExportSolarSvg?: () => void;
  // Fase 7: Análise de Visibilidade, Linha de Visada e Viewshed
  visibilitySettings?: VisibilitySettings;
  losResult?: LineOfSightResult | null;
  losHoverSample?: LineOfSightSample | null;
  viewshedResult?: ViewshedResult | null;
  intervisibilityResult?: IntervisibilityResult | null;
  visibilityLoading?: boolean;
  visibilityProgressStage?: string | null;
  visibilityProgressPct?: number;
  visibilityError?: string | null;
  onUpdateVisibilitySettings?: (patch: Partial<VisibilitySettings>) => void;
  onToolModeChange?: (mode: ToolMode) => void;
  onRunLineOfSight?: (overrideParams?: VisibilitySettings['losParams']) => void;
  onRunViewshed?: (overrideParams?: VisibilitySettings['viewshedParams']) => void;
  onRunIntervisibility?: (overridePoints?: IntervisibilityPoint[]) => void;
  onCancelVisibility?: () => void;
  onHoverLosSample?: (sample: LineOfSightSample | null) => void;
  onRemoveVisibilityLos?: () => void;
  onRemoveVisibilityViewshed?: () => void;
  onRemoveAllVisibility?: () => void;
  onExportVisibilityGeoJson?: () => void;
  onExportVisibilityCsv?: () => void;
  onExportVisibilityLosSvg?: () => void;
  onExportVisibilityPng?: () => void;
  onPrepareGdalGeoTiffInfo?: () => void;
  // Fase 9.1: Inteligência Demográfica e Territorial (Censo IBGE 2022)
  demographyNeighborhoods?: NeighborhoodFeature[];
  demographyTracts?: CensusTractFeature[];
  demographyCorrespondences?: TractNeighborhoodCorrespondence[];
  demographyNeighborhoodIndicators?: NeighborhoodDemographyIndicator[];
  demographyAuditSummary?: DemographyAuditSummary | null;
  demographyIbgeBenchmark?: IbgeMunicipalBenchmark | null;
  demographyDatasetMetadata?: IbgeTractDatasetMetadata | null;
  demographyNeighborhoodSourceLabel?: string | null;
  demographyTractSourceLabel?: string | null;
  demographyTabularSourceLabel?: string | null;
  demographyWarnings?: string[];
  demographyLoading?: boolean;
  demographyProgress?: DemographyLoadProgress | null;
  demographyError?: string | null;
  demographyMode?: DemographyPanelMode;
  onChangeDemographyMode?: (mode: DemographyPanelMode) => void;
  demographyThematicConfig?: DemographyThematicConfig;
  onUpdateDemographyThematicConfig?: (patch: Partial<DemographyThematicConfig>) => void;
  demographyClassification?: DemographyClassificationResult | null;
  selectedDemographyNeighborhoodId?: string | null;
  onSelectDemographyNeighborhood?: (neighborhoodId: string | null) => void;
  compareNeighborhoodIds?: string[];
  onToggleCompareNeighborhood?: (neighborhoodId: string) => void;
  onClearCompareNeighborhoods?: () => void;
  neighborhoodComparisonResult?: NeighborhoodComparisonResult | null;
  filterTractsByNeighborhoodId?: string | null;
  onChangeFilterTractsByNeighborhood?: (neighborhoodId: string | null) => void;
  studyAreaDemography?: DemographyStudyAreaResult | null;
  hasStudyArea?: boolean;
  isochroneDemography?: DemographyIsochroneResult | null;
  availableProjectNeighborhoodLayers?: GeoLayer[];
  onLoadOfficialVitoriaAndBenchmark?: () => void;
  onSyncLiveRemoteTracts?: () => void;
  onUseProjectNeighborhoodLayer?: (layerId: string) => void;
  onImportTractsGeometryFile?: (file: File, filterVitoriaOnly: boolean) => void;
  onImportTractsTabularFile?: (file: File, filterVitoriaOnly: boolean) => void;
  onLoadTractsFromUrl?: (url: string, filterVitoriaOnly: boolean) => void;
  onCancelDemographyLoading?: () => void;
  onClearDemographyData?: () => void;
  onLocateNeighborhood?: (neighborhoodId: string) => void;
  onSetNeighborhoodAsStudyArea?: (neighborhoodId: string) => void;
  onViewNeighborhoodTracts?: (neighborhoodId: string) => void;
  onCompareNeighborhoodFromInspect?: (neighborhoodId: string) => void;
  onExportDemographyCsv?: () => void;
  onExportDemographyJson?: () => void;
  demographyAuditFilterMode?: DemographyAuditFilterMode;
  onChangeDemographyAuditFilterMode?: (mode: DemographyAuditFilterMode) => void;
  onLocateCensusTract?: (tractId: string) => void;
  onExportDemographyAuditCsv?: () => void;
  onExportDemographyAuditJson?: () => void;
  // Fase 9.2: Capacidade Urbanística, Potencial Construtivo e BDGIS
  urbanActiveSubTab?: UrbanCapacityPanelSubTab;
  onChangeUrbanActiveSubTab?: (tab: UrbanCapacityPanelSubTab) => void;
  urbanScopeLoadedCount?: {
    lots: number;
    blocks: number;
    neighborhoods: number;
    zoning: number;
    publicBuildings: number;
  };
  urbanScopeLabel?: string | null;
  urbanLoading?: boolean;
  urbanProgress?: UrbanCapacityLoadProgress | null;
  urbanError?: string | null;
  onLoadPmvUrbanScope?: (mode: 'study-area' | 'viewport') => void;
  onCancelUrbanLoad?: () => void;
  urbanParameterMode?: UrbanParameterMode;
  onChangeUrbanParameterMode?: (mode: UrbanParameterMode) => void;
  urbanNormativeTable?: UrbanParameterTable;
  urbanSimulationTable?: UrbanParameterTable;
  onImportUrbanParamsFile?: (file: File, targetMode: UrbanParameterMode) => void;
  onUpdateUrbanSimulationZone?: (
    zoneCode: string,
    patch: Partial<Pick<UrbanZoneParameter, 'caBasico' | 'caMaximo' | 'taxaOcupacao' | 'taxaPermeabilidade' | 'gabaritoMax'>>,
  ) => void;
  urbanAnalysisResult?: UrbanCapacityAnalysisResult | null;
  urbanStudyAreaCapacity?: StudyAreaCapacityResult | null;
  onRunUrbanCalculation?: () => void;
  urbanCalculating?: boolean;
  selectedUrbanLotId?: string | null;
  onLocateUrbanLot?: (lotId: string) => void;
  onAnalyzeUrbanLotTerrain?: (lotId: string) => void;
  onSimulateUrbanLotEnvelope?: (lotId: string) => void;
  highlightedUrbanLotZonesId?: string | null;
  onHighlightUrbanLotZones?: (lotId: string | null) => void;
  urbanScenarios?: UrbanCapacityScenario[];
  onSaveUrbanScenario?: (name: string) => void;
  onDeleteUrbanScenario?: (scenarioId: string) => void;
  urbanThematicConfig?: UrbanCapacityThematicConfig;
  onUpdateUrbanThematicConfig?: (patch: Partial<UrbanCapacityThematicConfig>) => void;
  urbanClassification?: UrbanCapacityClassificationResult | null;
  urbanPublicBuildingSource?: BuildingSourceDatasetInfo | null;
  urbanInstitutionalBuildingSource?: BuildingSourceDatasetInfo | null;
  urbanActiveBuildingSourceType?: BuildingSourceType;
  onSelectUrbanActiveBuildingSource?: (sourceType: BuildingSourceType) => void;
  onImportInstitutionalBuildingsFile?: (file: File) => void;
  onUpdateBuildingMapping?: (patch: Partial<BuildingFieldMapping>) => void;
  onRemoveInstitutionalBuildingData?: () => void;
  urbanEnterpriseConfig?: BuildingEnterpriseConnectionConfig;
  urbanEnterpriseValidationMessage?: string | null;
  urbanEnterpriseValidationOk?: boolean;
  onUpdateUrbanEnterpriseConfig?: (patch: Partial<BuildingEnterpriseConnectionConfig>) => void;
  onValidateUrbanEnterpriseConfig?: () => void;
  bdgisConnectorState?: BdgisConnectorState;
  bdgisSqlBuildingSource?: BuildingSourceDatasetInfo | null;
  onConnectBdgisWindows?: () => void;
  onDisconnectBdgis?: () => void;
  onSelectBdgisLayer?: (layerId: string) => void;
  onQueryBdgisBuildings?: () => void;
  onUpdateBdgisSqlMapping?: (patch: Partial<BuildingFieldMapping>) => void;
  onExportUrbanLotsCsv?: () => void;
  onExportUrbanBlocksCsv?: () => void;
  onExportUrbanNeighborhoodsCsv?: () => void;
  onExportUrbanLotZoneCsv?: () => void;
  onExportUrbanLotsGeoJson?: () => void;
  onExportUrbanParamsJson?: () => void;
  onExportUrbanAuditJson?: () => void;
  // Fase 9.2.2
  urbanNormativeMatrix?: NormativeRulesMatrix;
  urbanMatrixAuditReport?: NormativeMatrixAuditReport | null;
  urbanMatrixComparison?: NormativeMatrixComparison | null;
  urbanPendingMatrixReview?: PendingNormativeMatrixReview | null;
  urbanSelectedUseCategory?: string;
  onChangeUrbanUseCategory?: (val: string) => void;
  urbanSelectedRoadHierarchy?: string;
  onChangeUrbanRoadHierarchy?: (val: string) => void;
  urbanNormativeReferenceDate?: string;
  onChangeUrbanNormativeReferenceDate?: (val: string) => void;
  onImportNormativeMatrixFile?: (file: File) => void;
  onApprovePendingMatrix?: () => void;
  onDiscardPendingMatrix?: () => void;
  onExportNormativeMatrixJson?: () => void;
  onExportNormativeAuditJson?: () => void;
  onExportNormativeCsvTemplate?: () => void;
  // Fase 9.2.3 — Anexo 15
  urbanAnnex15Table?: Annex15SetbackTable;
  urbanAnnex15AuditReport?: Annex15AuditReport | null;
  urbanAnnex15Comparison?: Annex15TableComparison | null;
  urbanPendingAnnex15Review?: PendingAnnex15TableReview | null;
  urbanConsideredHeightM?: string;
  onChangeUrbanConsideredHeightM?: (val: string) => void;
  urbanAnnex15Over90mPolicy?: Annex15Over90mPolicy;
  onChangeUrbanAnnex15Over90mPolicy?: (policy: Annex15Over90mPolicy) => void;
  onImportAnnex15File?: (file: File) => void;
  onApprovePendingAnnex15?: () => void;
  onDiscardPendingAnnex15?: () => void;
  onExportAnnex15Json?: () => void;
  onExportAnnex15Csv?: () => void;
  onExportAnnex15CsvTemplate?: () => void;
  onExportAnnex15AuditJson?: () => void;
  onLoadBundledPhase923Reviews?: () => void;
  // Fase 9.2.4 — Consolidação preliminar Anexo 9 (Tabelas 01 e 02)
  urbanAnnex9Consolidation?: Annex9IndicesConsolidationPackage | null;
  onImportAnnex9Table01File?: (file: File) => void;
  onImportAnnex9Table02File?: (file: File) => void;
  onLoadBundledPhase924Annex9?: () => void;
  onExportAnnex9ConsolidationJson?: () => void;
  // Fase 9.2.5 — Auditoria normativa e diagnóstico por lote (simulação técnica)
  urbanMatrixLinkAudit?: NormativeMatrixLinkAudit | null;
  urbanCalcCoverageReport?: NormativeCalculationParameterCoverage | null;
  urbanLotUseScenario?: NormativeLotUseScenario | '';
  onChangeUrbanLotUseScenario?: (val: NormativeLotUseScenario | '') => void;
  urbanSelectedLotPreliminarySim?: LotPreliminarySimulationResult | null;
  // Fase 9.2.6 — Simulação urbanística e envelopes edificáveis 3D
  envelopeSelectedLot?: ParcelCapacityResult | null;
  envelopeParams?: BuildableEnvelopeParams | null;
  onUpdateEnvelopeParams?: (patch: Partial<BuildableEnvelopeParams>) => void;
  envelopeResult?: BuildableEnvelopeResult | null;
  envelopeVisible?: boolean;
  onToggleEnvelopeVisible?: (next: boolean) => void;
  pickingEnvelopeFrontEdge?: boolean;
  onTogglePickingEnvelopeFrontEdge?: (next: boolean) => void;
  onToggleEnvelopeFrontEdgeIndex?: (edgeIndex: number) => void;
  onFocusEnvelopeCameraPreset?: (preset: 'top' | 'oblique') => void;
  envelopeScenarios?: BuildableEnvelopeScenario[];
  onSaveEnvelopeScenario?: (name: string) => void;
  onDeleteEnvelopeScenario?: (id: string) => void;
  onExportEnvelopeJson?: () => void;
  onExportEnvelopeCsv?: () => void;
  onExportEnvelopeGlb?: () => void;
  onExportEnvelopePng?: () => void;
  exportingEnvelopeGlb?: boolean;
  envelopeExportStatusMessage?: string | null;
  lotMdtStats?: LotMdtTerrainStats | null;
  nativeZonalStats?: NativeZonalStats | null;
  nativeZonalLoading?: boolean;
  nativeZonalProgress?: {stage: string; pct: number} | null;
  nativeZonalError?: string | null;
  allowResampledZonalApprox?: boolean;
  onToggleAllowResampledZonalApprox?: (next: boolean) => void;
  onCancelNativeZonal?: () => void;
  onReattachNativeMdtFile?: (file: File) => void;
  nativeTransectProfile?: NativeTransectProfile | null;
  nativeTransectLoading?: boolean;
  onGenerateLotTransect?: (spacingM: number, interpolateGaps: boolean) => void;
  onExportTransectCsv?: () => void;
  onExportTransectGeoJson?: () => void;
  // Fase 9.2.7.3 — Auditoria geométrica dos afastamentos e testadas
  setbackAuditActive?: boolean;
  onToggleSetbackAuditActive?: (next: boolean) => void;
  setbackAuditVisible?: boolean;
  onToggleSetbackAuditVisible?: (next: boolean) => void;
  setbackAuditResult?: SetbackAuditResult | null;
  selectedSetbackAuditEdgeIndex?: number | null;
  onSelectSetbackAuditEdge?: (edgeIndex: number | null) => void;
  setbackAuditLabelMode?: SetbackAuditLabelMode;
  onChangeSetbackAuditLabelMode?: (mode: SetbackAuditLabelMode) => void;
  onExportSetbackAuditCsv?: () => void;
  onExportSetbackAuditJson?: () => void;
  onExportSetbackAuditGeoJson?: () => void;
  // Fase 9.2.7.4 — Implantação Topográfica — MDT / Cortes e Aterros
  platformDomainKind?: PlatformDomainKind;
  onChangePlatformDomainKind?: (kind: PlatformDomainKind) => void;
  platformHasCustomPolygon?: boolean;
  onUseStudyPolygonAsPlatformCustom?: () => void;
  platformElevationMode?: PlatformElevationMode;
  onChangePlatformElevationMode?: (mode: PlatformElevationMode) => void;
  platformManualElevationM?: number;
  onChangePlatformManualElevationM?: (val: number) => void;
  platformIntegrationMethod?: PlatformIntegrationMethod;
  onChangePlatformIntegrationMethod?: (method: PlatformIntegrationMethod) => void;
  platformAllowResampledApprox?: boolean;
  onTogglePlatformAllowResampledApprox?: (next: boolean) => void;
  platformHasMdtDataset?: boolean;
  platformHasNativeHandle?: boolean;
  platformCutFillLoading?: boolean;
  platformCutFillProgress?: {stage: string; pct: number} | null;
  platformCutFillError?: string | null;
  onCancelPlatformCutFill?: () => void;
  onComputePlatformCutFill?: () => void;
  platformCutFillResult?: PlatformCutFillResult | null;
  platformGeotechParams?: PlatformGeotechParams;
  onUpdatePlatformGeotechParams?: (patch: Partial<PlatformGeotechParams>) => void;
  platformLayerVisibility?: PlatformLayerVisibility;
  onUpdatePlatformLayerVisibility?: (patch: Partial<PlatformLayerVisibility>) => void;
  platformComparisonProfile?: PlatformComparisonProfile | null;
  platformComparisonProfileLoading?: boolean;
  onGeneratePlatformComparisonProfile?: () => void;
  onExportPlatformProfileCsv?: () => void;
  onExportPlatformProfileGeoJson?: () => void;
  onExportPlatformJson?: () => void;
  onExportPlatformCsv?: () => void;
  onExportPlatformGeoJson?: () => void;
  onExportPlatformGlb?: () => void;
  exportingPlatformGlb?: boolean;
  slopeSectionSlot?: React.ReactNode;
  realBuildingsPanelSlot?: React.ReactNode;
}

export const RightPanel: React.FC<RightPanelProps> = ({
  activeTab,
  onChangeTab,
  layers = [],
  selectedLayer,
  selectedFeature,
  studyAreaAnalysis,
  studyAreaCoverage,
  sourcePriorities,
  onChangeSourcePriorities,
  crs,
  defaultFloorHeight,
  stylePresets,
  onUpdateLayerStyle,
  onResetLayerStyle,
  onUpdateLayerFilter,
  onSaveStylePreset,
  onSetAsStudyArea,
  onCreateBufferFromFeature,
  onExportAnalysisCsv,
  onExportClippedGeoJson,
  onExportAnalysisSvg,
  onStartStudyAreaDraw,
  onRemoveStudyArea,
  onRemoveStatisticalAnalysis,
  onUpdateStudyCircleRadius,
  accessibilityAnalysis,
  accessibilityLoading,
  accessibilityProgress,
  accessibilityError,
  hasIsochrones,
  isochroneResult,
  isochroneComparison,
  accessibilitySelectedCategories,
  onChangeAccessibilityCategories,
  accessibilityCriterion,
  onChangeAccessibilityCriterion,
  accessibilityActiveInterval,
  onChangeAccessibilityActiveInterval,
  accessibilityActiveSpeed,
  onChangeAccessibilityActiveSpeed,
  accessibilityHighlightCategory,
  onShowAccessibilityEquipmentsOnMap,
  onHideAccessibilityEquipmentsOnMap,
  onRunAccessibilityAnalysis,
  onCancelAccessibilityAnalysis,
  onRemoveAccessibilityAnalysis,
  onInspectAccessibilityEquipment,
  onExportAccessibilityCsv,
  onExportAccessibilityGeoJson,
  onExportAccessibilitySvg,
  onExportAccessibilityPng,
  isochroneVizMode,
  onChangeIsochroneVizMode,
  terrainSettings = DEFAULT_TERRAIN_SETTINGS,
  activeDemSource = null,
  terrainMeshData = null,
  terrainDiagnostics = null,
  diagnostics3dSlot,
  toolMode = 'select',
  elevationSample = null,
  topographicProfile = null,
  profileLoading = false,
  profileProgressPct = 0,
  profileError = null,
  profileSampleIntervalMeters = 10,
  profileHoverSample = null,
  profileSelectedSample = null,
  onUpdateTerrainSettings = () => {},
  onActivateTerrain3D = () => {},
  onDeactivateTerrain3D = () => {},
  onFocusFonteGrande,
  onStartElevationQuery = () => {},
  onQueryElevationGlobalFallback,
  onStartDrawProfile = () => {},
  onRemoveProfile = () => {},
  onChangeSampleInterval = () => {},
  onRecalculateProfile = () => {},
  onHoverProfileSample = () => {},
  onSelectProfileSample = () => {},
  onExportProfileCsv = () => {},
  onExportProfileGeoJson = () => {},
  onExportProfileSvg = () => {},
  onExportProfilePng = () => {},
  onExportProfileReport = () => {},
  solarSettings = DEFAULT_SOLAR_SETTINGS,
  solarPosition,
  solarReferencePoint = {
    lat: -20.3155,
    lng: -40.3128,
    source: 'map-camera',
    label: 'Vitória — ES (padrão)',
  },
  solarBuildingStats = {
    totalBuildings: 0,
    withRegisteredHeight: 0,
    withEstimatedLevelsHeight: 0,
    withReliableHeight: 0,
    withoutHeight: 0,
    hasSufficientHeights: false,
    note: 'Nenhuma camada de edificações carregada na área ativa.',
    futureReadinessNote:
      'Arquitetura preparada para altura cadastral oficial, estimativa por pavimentos, modelos GLB e MDS municipal.',
  },
  solarPreparedMetrics,
  solarShadowDiagnostics = null,
  viewMode = '2D',
  onUpdateSolarSettings = () => {},
  onActivateSolar = () => {},
  onDeactivateSolar = () => {},
  onSelectExplodedSolarMode,
  onExportSolarPng = () => {},
  onExportSolarCsv = () => {},
  onExportSolarSvg = () => {},
  visibilitySettings = DEFAULT_VISIBILITY_SETTINGS,
  losResult = null,
  losHoverSample = null,
  viewshedResult = null,
  intervisibilityResult = null,
  visibilityLoading = false,
  visibilityProgressStage = null,
  visibilityProgressPct = 0,
  visibilityError = null,
  onUpdateVisibilitySettings = () => {},
  onToolModeChange = () => {},
  onRunLineOfSight = () => {},
  onRunViewshed = () => {},
  onRunIntervisibility = () => {},
  onCancelVisibility = () => {},
  onHoverLosSample = () => {},
  onRemoveVisibilityLos = () => {},
  onRemoveVisibilityViewshed = () => {},
  onRemoveAllVisibility = () => {},
  onExportVisibilityGeoJson = () => {},
  onExportVisibilityCsv = () => {},
  onExportVisibilityLosSvg = () => {},
  onExportVisibilityPng = () => {},
  onPrepareGdalGeoTiffInfo = () => {},
  demographyNeighborhoods = [],
  demographyTracts = [],
  demographyCorrespondences = [],
  demographyNeighborhoodIndicators = [],
  demographyAuditSummary = null,
  demographyIbgeBenchmark = null,
  demographyDatasetMetadata = null,
  demographyNeighborhoodSourceLabel = null,
  demographyTractSourceLabel = null,
  demographyTabularSourceLabel = null,
  demographyWarnings = [],
  demographyLoading = false,
  demographyProgress = null,
  demographyError = null,
  demographyMode = 'neighborhoods',
  onChangeDemographyMode = () => {},
  demographyThematicConfig = DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG,
  onUpdateDemographyThematicConfig = () => {},
  demographyClassification = null,
  selectedDemographyNeighborhoodId = null,
  onSelectDemographyNeighborhood = () => {},
  compareNeighborhoodIds = [],
  onToggleCompareNeighborhood = () => {},
  onClearCompareNeighborhoods = () => {},
  neighborhoodComparisonResult = null,
  filterTractsByNeighborhoodId = null,
  onChangeFilterTractsByNeighborhood = () => {},
  studyAreaDemography = null,
  hasStudyArea,
  isochroneDemography = null,
  availableProjectNeighborhoodLayers = [],
  onLoadOfficialVitoriaAndBenchmark = () => {},
  onSyncLiveRemoteTracts,
  onUseProjectNeighborhoodLayer = () => {},
  onImportTractsGeometryFile = () => {},
  onImportTractsTabularFile = () => {},
  onLoadTractsFromUrl = () => {},
  onCancelDemographyLoading = () => {},
  onClearDemographyData = () => {},
  onLocateNeighborhood = () => {},
  onSetNeighborhoodAsStudyArea = () => {},
  onViewNeighborhoodTracts = () => {},
  onCompareNeighborhoodFromInspect = () => {},
  onExportDemographyCsv = () => {},
  onExportDemographyJson = () => {},
  demographyAuditFilterMode = 'none',
  onChangeDemographyAuditFilterMode,
  onLocateCensusTract,
  onExportDemographyAuditCsv,
  onExportDemographyAuditJson,
  urbanActiveSubTab = 'lots',
  onChangeUrbanActiveSubTab = () => {},
  urbanScopeLoadedCount = {
    lots: 0,
    blocks: 0,
    neighborhoods: 0,
    zoning: 0,
    publicBuildings: 0,
  },
  urbanScopeLabel = null,
  urbanLoading = false,
  urbanProgress = null,
  urbanError = null,
  onLoadPmvUrbanScope = () => {},
  onCancelUrbanLoad = () => {},
  urbanParameterMode = 'normative',
  onChangeUrbanParameterMode = () => {},
  urbanNormativeTable,
  urbanSimulationTable,
  onImportUrbanParamsFile = () => {},
  onUpdateUrbanSimulationZone = () => {},
  urbanAnalysisResult = null,
  urbanStudyAreaCapacity = null,
  onRunUrbanCalculation = () => {},
  urbanCalculating = false,
  selectedUrbanLotId = null,
  onLocateUrbanLot = () => {},
  onAnalyzeUrbanLotTerrain,
  onSimulateUrbanLotEnvelope,
  highlightedUrbanLotZonesId = null,
  onHighlightUrbanLotZones = () => {},
  urbanScenarios = [],
  onSaveUrbanScenario = () => {},
  onDeleteUrbanScenario = () => {},
  urbanThematicConfig,
  onUpdateUrbanThematicConfig = () => {},
  urbanClassification = null,
  urbanPublicBuildingSource = null,
  urbanInstitutionalBuildingSource = null,
  urbanActiveBuildingSourceType = 'pmv-public',
  onSelectUrbanActiveBuildingSource = () => {},
  onImportInstitutionalBuildingsFile = () => {},
  onUpdateBuildingMapping = () => {},
  onRemoveInstitutionalBuildingData = () => {},
  urbanEnterpriseConfig = {
    serviceUrl: '',
    portalUrl: '',
    authMode: 'institutional-backend-proxy',
  },
  urbanEnterpriseValidationMessage = null,
  urbanEnterpriseValidationOk = false,
  onUpdateUrbanEnterpriseConfig = () => {},
  onValidateUrbanEnterpriseConfig = () => {},
  bdgisConnectorState,
  bdgisSqlBuildingSource = null,
  onConnectBdgisWindows,
  onDisconnectBdgis,
  onSelectBdgisLayer,
  onQueryBdgisBuildings,
  onUpdateBdgisSqlMapping,
  onExportUrbanLotsCsv = () => {},
  onExportUrbanBlocksCsv = () => {},
  onExportUrbanNeighborhoodsCsv = () => {},
  onExportUrbanLotZoneCsv = () => {},
  onExportUrbanLotsGeoJson = () => {},
  onExportUrbanParamsJson = () => {},
  onExportUrbanAuditJson = () => {},
  urbanNormativeMatrix,
  urbanMatrixAuditReport = null,
  urbanMatrixComparison = null,
  urbanPendingMatrixReview = null,
  urbanSelectedUseCategory = '',
  onChangeUrbanUseCategory,
  urbanSelectedRoadHierarchy = '',
  onChangeUrbanRoadHierarchy,
  urbanNormativeReferenceDate = '2026-12-23',
  onChangeUrbanNormativeReferenceDate,
  onImportNormativeMatrixFile,
  onApprovePendingMatrix,
  onDiscardPendingMatrix,
  onExportNormativeMatrixJson,
  onExportNormativeAuditJson,
  onExportNormativeCsvTemplate,
  urbanAnnex15Table,
  urbanAnnex15AuditReport = null,
  urbanAnnex15Comparison = null,
  urbanPendingAnnex15Review = null,
  urbanConsideredHeightM = '',
  onChangeUrbanConsideredHeightM,
  urbanAnnex15Over90mPolicy = 'requires-validation',
  onChangeUrbanAnnex15Over90mPolicy,
  onImportAnnex15File,
  onApprovePendingAnnex15,
  onDiscardPendingAnnex15,
  onExportAnnex15Json,
  onExportAnnex15Csv,
  onExportAnnex15CsvTemplate,
  onExportAnnex15AuditJson,
  onLoadBundledPhase923Reviews,
  urbanAnnex9Consolidation = null,
  onImportAnnex9Table01File,
  onImportAnnex9Table02File,
  onLoadBundledPhase924Annex9,
  onExportAnnex9ConsolidationJson,
  urbanMatrixLinkAudit = null,
  urbanCalcCoverageReport = null,
  urbanLotUseScenario = '',
  onChangeUrbanLotUseScenario,
  urbanSelectedLotPreliminarySim = null,
  envelopeSelectedLot = null,
  envelopeParams = null,
  onUpdateEnvelopeParams,
  envelopeResult = null,
  envelopeVisible = true,
  onToggleEnvelopeVisible,
  pickingEnvelopeFrontEdge = false,
  onTogglePickingEnvelopeFrontEdge,
  onToggleEnvelopeFrontEdgeIndex,
  onFocusEnvelopeCameraPreset,
  envelopeScenarios = [],
  onSaveEnvelopeScenario,
  onDeleteEnvelopeScenario,
  onExportEnvelopeJson,
  onExportEnvelopeCsv,
  onExportEnvelopeGlb,
  onExportEnvelopePng,
  exportingEnvelopeGlb = false,
  envelopeExportStatusMessage = null,
  lotMdtStats = null,
  nativeZonalStats = null,
  nativeZonalLoading = false,
  nativeZonalProgress = null,
  nativeZonalError = null,
  allowResampledZonalApprox = false,
  onToggleAllowResampledZonalApprox,
  onCancelNativeZonal,
  onReattachNativeMdtFile,
  nativeTransectProfile = null,
  nativeTransectLoading = false,
  onGenerateLotTransect,
  onExportTransectCsv,
  onExportTransectGeoJson,
  setbackAuditActive = false,
  onToggleSetbackAuditActive,
  setbackAuditVisible = true,
  onToggleSetbackAuditVisible,
  setbackAuditResult = null,
  selectedSetbackAuditEdgeIndex = null,
  onSelectSetbackAuditEdge,
  setbackAuditLabelMode = 'selected',
  onChangeSetbackAuditLabelMode,
  onExportSetbackAuditCsv,
  onExportSetbackAuditJson,
  onExportSetbackAuditGeoJson,
  platformDomainKind,
  onChangePlatformDomainKind,
  platformHasCustomPolygon,
  onUseStudyPolygonAsPlatformCustom,
  platformElevationMode,
  onChangePlatformElevationMode,
  platformManualElevationM,
  onChangePlatformManualElevationM,
  platformIntegrationMethod,
  onChangePlatformIntegrationMethod,
  platformAllowResampledApprox,
  onTogglePlatformAllowResampledApprox,
  platformHasMdtDataset,
  platformHasNativeHandle,
  platformCutFillLoading,
  platformCutFillProgress,
  platformCutFillError,
  onCancelPlatformCutFill,
  onComputePlatformCutFill,
  platformCutFillResult,
  platformGeotechParams,
  onUpdatePlatformGeotechParams,
  platformLayerVisibility,
  onUpdatePlatformLayerVisibility,
  platformComparisonProfile,
  platformComparisonProfileLoading,
  onGeneratePlatformComparisonProfile,
  onExportPlatformProfileCsv,
  onExportPlatformProfileGeoJson,
  onExportPlatformJson,
  onExportPlatformCsv,
  onExportPlatformGeoJson,
  onExportPlatformGlb,
  exportingPlatformGlb,
  slopeSectionSlot,
  realBuildingsPanelSlot,
}) => {
  const effectiveSolarPosition = useMemo(
    () =>
      solarPosition ??
      computeSolarPosition(
        localDateTimeToUtcDate(
          solarSettings.dateStr,
          solarSettings.timeMinutes,
          solarSettings.timeZone,
        ),
        solarReferencePoint.lat,
        solarReferencePoint.lng,
        solarSettings.timeZone,
      ),
    [solarPosition, solarSettings, solarReferencePoint],
  );
  const effectivePreparedMetrics = useMemo(
    () => solarPreparedMetrics ?? buildSolarPreparedMetrics(),
    [solarPreparedMetrics],
  );
  const [presetName, setPresetName] = useState('');
  const [bufferRadius, setBufferRadius] = useState('150');
  const [styleError, setStyleError] = useState<string | null>(null);
  const styleFileInputRef = useRef<HTMLInputElement | null>(null);

  const studyCircleInfo = useMemo(
    () => extractStudyCircleInfo(studyAreaAnalysis?.studyAreaFeature),
    [studyAreaAnalysis],
  );
  const [circleRadiusInput, setCircleRadiusInput] = useState('');

  useEffect(() => {
    if (studyCircleInfo) {
      setCircleRadiusInput(String(Math.round(studyCircleInfo.radiusMeters)));
    } else {
      setCircleRadiusInput('');
    }
  }, [studyCircleInfo]);

  const layerStats = useMemo(() => {
    if (!selectedLayer || selectedLayer.kind === 'wms') return null;
    const isIsochroneLayer =
      selectedLayer.metadata.serviceType === 'valhalla-isochrone' ||
      selectedLayer.id === 'layer-isochrones' ||
      selectedLayer.id === 'layer-isochrones-comparison';
    return computeLayerStats(
      selectedLayer.data,
      selectedLayer.style.heightField,
      selectedLayer.style.levelsField,
      selectedLayer.style.defaultFloorHeight || defaultFloorHeight,
      selectedLayer.style.classificationField || undefined,
      {isIsochroneLayer},
    );
  }, [selectedLayer, defaultFloorHeight]);

  const featureMetrics = useMemo(() => {
    if (!selectedFeature) return null;
    return computeFeatureMetrics(selectedFeature.feature);
  }, [selectedFeature]);

  const handleSymbologyModeChange = (mode: SymbologyMode) => {
    if (!selectedLayer) return;
    const field =
      selectedLayer.style.classificationField ||
      layerStats?.attributeKeys[0] ||
      '';

    let categoryRules = selectedLayer.style.categoryRules;
    let graduatedBreaks = selectedLayer.style.graduatedBreaks;

    if (mode === 'categorized' && field) {
      categoryRules = generateCategoryRules(selectedLayer.data, field);
    } else if (mode === 'graduated' && field) {
      graduatedBreaks = generateGraduatedBreaks(selectedLayer.data, field);
    }

    onUpdateLayerStyle(selectedLayer.id, {
      ...selectedLayer.style,
      symbologyMode: mode,
      classificationField: field,
      categoryRules,
      graduatedBreaks,
    });
  };

  const handleClassificationFieldChange = (field: string) => {
    if (!selectedLayer) return;
    const mode = selectedLayer.style.symbologyMode;
    const categoryRules =
      mode === 'categorized' ? generateCategoryRules(selectedLayer.data, field) : [];
    const graduatedBreaks =
      mode === 'graduated' ? generateGraduatedBreaks(selectedLayer.data, field) : [];

    onUpdateLayerStyle(selectedLayer.id, {
      ...selectedLayer.style,
      classificationField: field,
      categoryRules,
      graduatedBreaks,
    });
  };

  const handleImportStyle = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedLayer) return;
    setStyleError(null);
    try {
      const style = await importStyleFile(file);
      onUpdateLayerStyle(selectedLayer.id, style);
    } catch (err) {
      setStyleError(err instanceof Error ? err.message : 'Erro ao importar estilo JSON.');
    } finally {
      e.target.value = '';
    }
  };

  const featurePropsEntries = useMemo(() => {
    if (!selectedFeature?.feature.properties) return [];
    return Object.entries(selectedFeature.feature.properties).filter(
      ([k]) => !k.startsWith('_geoarch'),
    );
  }, [selectedFeature]);

  const selectedHeightResolution = useMemo(() => {
    if (!selectedFeature) return null;
    const hField = selectedLayer?.style.heightField ?? 'height';
    const lField = selectedLayer?.style.levelsField ?? 'building:levels';
    const fH = selectedLayer?.style.defaultFloorHeight ?? defaultFloorHeight;
    return resolveFeatureHeight(
      selectedFeature.feature.properties as Record<string, unknown> | undefined,
      hField,
      lField,
      fH,
    );
  }, [selectedFeature, selectedLayer, defaultFloorHeight]);

  const selectedBuildingVolumetry = useMemo(() => {
    if (!selectedFeature) return null;
    const gType = selectedFeature.feature.geometry?.type;
    if (gType !== 'Polygon' && gType !== 'MultiPolygon') return null;
    const props = (selectedFeature.feature.properties ?? {}) as Record<
      string,
      unknown
    >;
    const featureLayer =
      layers.find((l) => l.id === selectedFeature.layerId) ?? selectedLayer ?? undefined;
    const isBuildingCandidate =
      hasCotaMdsAttribute(props) ||
      selectedFeature.layerId === 'mun-edificacoes' ||
      (featureLayer?.metadata.serviceId === 'DadosAbertos' &&
        featureLayer?.metadata.arcgisLayerId === 20) ||
      /edifica|building/i.test(selectedFeature.layerName);
    if (!isBuildingCandidate) return null;
    return inspectBuildingVolumetry(selectedFeature.feature, {
      layer: featureLayer,
      terrainMeshData,
      activeDemSource,
    });
  }, [
    selectedFeature,
    layers,
    selectedLayer,
    terrainMeshData,
    activeDemSource,
  ]);

  const selectedBuildingSceneAltimetry = useMemo(() => {
    if (!selectedBuildingVolumetry) return null;
    return computeBuildingSceneAltimetry(selectedBuildingVolumetry, {
      mode: 'absolute-cotamds',
      terrainMeshData,
      terrainExaggeration: terrainSettings?.enabled
        ? (terrainSettings.exaggeration ?? 1)
        : 1,
      alignLayersToTerrain: true,
      isExploded: false,
      discOffsetY: 0,
      explodedSeparationY: 0,
      terrainOffsetY: 0,
    });
  }, [selectedBuildingVolumetry, terrainMeshData, terrainSettings]);

  const selectedLayerVolumetrySummary = useMemo(() => {
    if (!selectedLayer || selectedLayer.kind === 'wms') return null;
    const hasCota =
      selectedLayer.id === 'mun-edificacoes' ||
      (selectedLayer.metadata.serviceId === 'DadosAbertos' &&
        selectedLayer.metadata.arcgisLayerId === 20) ||
      selectedLayer.data.features.some((f) =>
        hasCotaMdsAttribute((f.properties ?? {}) as Record<string, unknown>),
      );
    if (!hasCota && !selectedLayer.style.extrude3D) return null;
    return summarizeBuildingVolumetry(selectedLayer.data.features, {
      demSource: activeDemSource,
      layer: selectedLayer,
      terrainMeshData,
    });
  }, [selectedLayer, activeDemSource, terrainMeshData]);

  const selectedFeatureIsZoning = useMemo(() => {
    if (!selectedFeature) return false;
    const props = (selectedFeature.feature.properties ?? {}) as Record<string, unknown>;
    return isZoningFeatureProps(props, selectedLayer ?? undefined);
  }, [selectedFeature, selectedLayer]);

  const selectedLotZoning = useMemo(() => {
    if (!selectedFeature) return null;
    const props = (selectedFeature.feature.properties ?? {}) as Record<string, unknown>;
    const looksLikeParcel =
      selectedFeature.layerId === 'mun-lotes' ||
      /\blote/i.test(selectedFeature.layerName) ||
      props.inscricao !== undefined ||
      props.inscricaoImobiliaria !== undefined;
    if (!looksLikeParcel) return null;
    return inspectFeatureZoningIntersection(selectedFeature.feature, layers);
  }, [selectedFeature, layers]);

  const selectedFeatureBairroIndicator = useMemo(() => {
    if (!selectedFeature || demographyNeighborhoodIndicators.length === 0) return null;
    const props = (selectedFeature.feature.properties ?? {}) as Record<string, unknown>;
    if (
      props._demo_unit === 'neighborhoods' ||
      selectedFeature.layerId === 'geovix-demo-neighborhoods'
    ) {
      const demoId = typeof props._demo_id === 'string' ? props._demo_id : '';
      if (demoId) {
        return (
          demographyNeighborhoodIndicators.find((i) => i.neighborhoodId === demoId) ?? null
        );
      }
    }
    const isBairroLayer =
      selectedFeature.layerId === 'mun-bairros' ||
      /\bbairro/i.test(selectedFeature.layerName);
    if (!isBairroLayer) return null;
    const rawName = String(
      props.nome_bairro ?? props.bairro ?? props.nm_bairro ?? props.nome ?? props.NOME ?? '',
    )
      .trim()
      .toUpperCase();
    if (!rawName) return null;
    return (
      demographyNeighborhoodIndicators.find(
        (i) => i.neighborhoodName.trim().toUpperCase() === rawName,
      ) ?? null
    );
  }, [selectedFeature, demographyNeighborhoodIndicators]);

  const selectedUrbanLotCapacity: ParcelCapacityResult | null = useMemo(() => {
    if (!selectedFeature || !urbanAnalysisResult) return null;
    const props = (selectedFeature.feature.properties ?? {}) as Record<string, unknown>;
    const lotId =
      typeof props._urban_lot_id === 'string'
        ? props._urban_lot_id
        : typeof props.lotId === 'string'
          ? props.lotId
          : null;
    if (selectedFeature.layerId === 'geovix-urban-lot' && lotId) {
      return urbanAnalysisResult.lots.find((l) => l.lotId === lotId) ?? null;
    }
    return null;
  }, [selectedFeature, urbanAnalysisResult]);

  return (
    <aside className="flex h-full w-86 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Abas superiores do painel direito */}
      <div className="flex flex-wrap border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
        <button
          type="button"
          onClick={() => onChangeTab('properties')}
          className={`flex flex-1 min-w-[24%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'properties'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Sliders className="h-3 w-3 shrink-0" />
          <span>Propr.</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab('inspect')}
          className={`flex flex-1 min-w-[24%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'inspect'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Info className="h-3 w-3 shrink-0" />
          <span>Inspeção</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab('area')}
          className={`flex flex-1 min-w-[24%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'area'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <BarChart3 className="h-3 w-3 shrink-0" />
          <span>Área</span>
        </button>

        <button
          type="button"
          title="TERRENO 3D REAL E PERFIL TOPOGRÁFICO"
          onClick={() => onChangeTab('terrain')}
          className={`flex flex-1 min-w-[24%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'terrain'
              ? 'border-amber-600 bg-white text-amber-800 dark:bg-slate-900 dark:text-amber-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Mountain className="h-3 w-3 shrink-0" />
          <span>Terreno</span>
        </button>

        <button
          type="button"
          title="ACESSIBILIDADE TERRITORIAL"
          onClick={() => onChangeTab('accessibility')}
          className={`flex flex-1 min-w-[28%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'accessibility'
              ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Compass className="h-3 w-3 shrink-0" />
          <span>Acessib.</span>
        </button>

        <button
          type="button"
          title="SOL E SOMBRAS"
          onClick={() => onChangeTab('solar')}
          className={`flex flex-1 min-w-[34%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'solar'
              ? 'border-amber-600 bg-white text-amber-900 dark:bg-slate-900 dark:text-amber-300'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Sun className="h-3 w-3 shrink-0 text-amber-600" />
          <span>SOL E SOMBRAS</span>
        </button>

        <button
          type="button"
          title="VISIBILIDADE — LINHA DE VISADA E VIEWSHED"
          onClick={() => onChangeTab('visibility')}
          className={`flex flex-1 min-w-[33%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'visibility'
              ? 'border-emerald-600 bg-white text-emerald-900 dark:bg-slate-900 dark:text-emerald-300'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Eye className="h-3 w-3 shrink-0 text-emerald-600" />
          <span>VISIBILIDADE</span>
        </button>

        <button
          type="button"
          title="DEMOGRAFIA — CENSO IBGE 2022"
          onClick={() => onChangeTab('demography')}
          className={`flex flex-1 min-w-[33%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'demography'
              ? 'border-teal-600 bg-white text-teal-900 dark:bg-slate-900 dark:text-teal-300'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Users className="h-3 w-3 shrink-0 text-teal-600" />
          <span>DEMOGRAFIA — IBGE</span>
        </button>

        <button
          type="button"
          title="CAPACIDADE URBANÍSTICA E POTENCIAL CONSTRUTIVO (FASE 9.2)"
          onClick={() => onChangeTab('urban-capacity')}
          className={`flex flex-1 min-w-[50%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'urban-capacity'
              ? 'border-indigo-600 bg-white text-indigo-900 dark:bg-slate-900 dark:text-indigo-300'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Building2 className="h-3 w-3 shrink-0 text-indigo-600" />
          <span>POTENCIAL CONSTRUTIVO</span>
        </button>

        <button
          type="button"
          title="EDIFICAÇÕES REAIS — VOLUMETRIA URBANA (FASE 9.2.9.1)"
          onClick={() => onChangeTab('real-buildings')}
          className={`flex flex-1 min-w-[50%] items-center justify-center gap-1 px-1.5 py-2 text-[10px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'real-buildings'
              ? 'border-sky-600 bg-white text-sky-900 dark:bg-slate-900 dark:text-sky-300'
              : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Building2 className="h-3 w-3 shrink-0 text-sky-600" />
          <span>EDIFICAÇÕES REAIS</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 gis-scroll">
        {/* ABA 1: PROPRIEDADES E SIMBOLOGIA DA CAMADA */}
        {activeTab === 'properties' && (
          <>
            {!selectedLayer ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Selecione uma camada no painel esquerdo para editar sua simbologia, extrusão 3D e filtros.
              </div>
            ) : (
              <div className="space-y-4">
                {/* Cabeçalho de metadados da camada */}
                <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {selectedLayer.name}
                  </div>
                  <div className="mt-1 space-y-0.5 text-[11px] text-slate-500">
                    <div>
                      Fonte: {getSourceOriginLabel(resolveLayerSourceOrigin(selectedLayer))} ·{' '}
                      {selectedLayer.metadata.sourceName}
                    </div>
                    <div className="font-mono-tabular">
                      CRS: {selectedLayer.metadata.originalCrs}
                      {selectedLayer.kind !== 'wms' && (
                        <> · {selectedLayer.data.features.length} feições</>
                      )}
                      {selectedLayer.metadata.loadedAt && (
                        <>
                          {' '}
                          · {new Date(selectedLayer.metadata.loadedAt).toLocaleTimeString('pt-BR')}
                        </>
                      )}
                    </div>
                    {selectedLayer.metadata.zoningYearsDetected &&
                      selectedLayer.metadata.zoningYearsDetected.length > 0 && (
                        <div className="font-mono-tabular text-[10px] text-slate-600 dark:text-slate-300">
                          Campo "ano" nas feições:{' '}
                          {selectedLayer.metadata.zoningYearsDetected.join(', ')}
                        </div>
                      )}
                    {selectedLayer.metadata.disclaimerNote && (
                      <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                        {selectedLayer.metadata.disclaimerNote}
                      </div>
                    )}
                  </div>
                </div>

                {/* Aparência Básica */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Palette className="h-3.5 w-3.5 text-teal-600" />
                      Aparência e Simbologia
                    </h4>
                    <button
                      type="button"
                      onClick={() => onResetLayerStyle(selectedLayer.id)}
                      title="Restaurar estilo original"
                      className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restaurar</span>
                    </button>
                  </div>

                  {/* Opacidade */}
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Opacidade</span>
                      <span className="font-mono-tabular">
                        {Math.round(selectedLayer.style.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedLayer.style.opacity}
                      onChange={(e) =>
                        onUpdateLayerStyle(selectedLayer.id, {
                          ...selectedLayer.style,
                          opacity: Number.parseFloat(e.target.value),
                        })
                      }
                      className="mt-1 w-full accent-teal-600"
                    />
                  </div>

                  {selectedLayer.kind !== 'wms' && (
                    <>
                      {/* Cores e Espessuras */}
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <label className="space-y-1">
                          <span className="text-slate-600 dark:text-slate-400">Preenchimento</span>
                          <div className="flex items-center gap-1.5 rounded border border-slate-200 p-1 dark:border-slate-700">
                            <input
                              type="color"
                              value={selectedLayer.style.fillColor}
                              onChange={(e) =>
                                onUpdateLayerStyle(selectedLayer.id, {
                                  ...selectedLayer.style,
                                  fillColor: e.target.value,
                                })
                              }
                              className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                            />
                            <span className="font-mono-tabular text-[10px]">
                              {selectedLayer.style.fillColor}
                            </span>
                          </div>
                        </label>

                        <label className="space-y-1">
                          <span className="text-slate-600 dark:text-slate-400">Contorno</span>
                          <div className="flex items-center gap-1.5 rounded border border-slate-200 p-1 dark:border-slate-700">
                            <input
                              type="color"
                              value={selectedLayer.style.strokeColor}
                              onChange={(e) =>
                                onUpdateLayerStyle(selectedLayer.id, {
                                  ...selectedLayer.style,
                                  strokeColor: e.target.value,
                                })
                              }
                              className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                            />
                            <span className="font-mono-tabular text-[10px]">
                              {selectedLayer.style.strokeColor}
                            </span>
                          </div>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <label className="space-y-1">
                          <span className="text-slate-600 dark:text-slate-400">
                            Espessura linha ({selectedLayer.style.strokeWidth}px)
                          </span>
                          <input
                            type="range"
                            min={0.5}
                            max={6}
                            step={0.5}
                            value={selectedLayer.style.strokeWidth}
                            onChange={(e) =>
                              onUpdateLayerStyle(selectedLayer.id, {
                                ...selectedLayer.style,
                                strokeWidth: Number.parseFloat(e.target.value),
                              })
                            }
                            className="w-full accent-teal-600"
                          />
                        </label>

                        <label className="space-y-1">
                          <span className="text-slate-600 dark:text-slate-400">
                            Raio ponto ({selectedLayer.style.pointRadius}px)
                          </span>
                          <input
                            type="range"
                            min={3}
                            max={14}
                            step={1}
                            value={selectedLayer.style.pointRadius}
                            onChange={(e) =>
                              onUpdateLayerStyle(selectedLayer.id, {
                                ...selectedLayer.style,
                                pointRadius: Number.parseFloat(e.target.value),
                              })
                            }
                            className="w-full accent-teal-600"
                          />
                        </label>
                      </div>

                      {/* Modo de Simbologia */}
                      <div className="border-t border-slate-100 pt-2.5 dark:border-slate-800">
                        <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                          Classificação Temática
                        </label>
                        <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                          {[
                            {id: 'simple' as SymbologyMode, label: 'Simples'},
                            {id: 'categorized' as SymbologyMode, label: 'Categorizada'},
                            {id: 'graduated' as SymbologyMode, label: 'Graduada'},
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleSymbologyModeChange(opt.id)}
                              className={`rounded py-1 text-[11px] font-medium transition-colors ${
                                selectedLayer.style.symbologyMode === opt.id
                                  ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {selectedLayer.style.symbologyMode !== 'simple' && (
                          <div className="mt-2 space-y-2">
                            <select
                              value={selectedLayer.style.classificationField}
                              onChange={(e) => handleClassificationFieldChange(e.target.value)}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                            >
                              <option value="">Escolha o atributo...</option>
                              {(layerStats?.attributeKeys ?? []).map((key) => (
                                <option key={key} value={key}>
                                  {key}
                                </option>
                              ))}
                            </select>

                            {selectedLayer.style.symbologyMode === 'categorized' && (
                              <div className="max-h-36 space-y-1 overflow-y-auto gis-scroll">
                                {selectedLayer.style.categoryRules.length === 0 ? (
                                  <div className="text-[11px] text-slate-400">
                                    Sem valores distintos encontrados neste atributo.
                                  </div>
                                ) : (
                                  selectedLayer.style.categoryRules.map((rule, idx) => (
                                    <div key={rule.value} className="flex items-center gap-2 text-[11px]">
                                      <input
                                        type="color"
                                        value={rule.color}
                                        onChange={(e) => {
                                          const next = [...selectedLayer.style.categoryRules];
                                          next[idx] = {...rule, color: e.target.value};
                                          onUpdateLayerStyle(selectedLayer.id, {
                                            ...selectedLayer.style,
                                            categoryRules: next,
                                          });
                                        }}
                                        className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                                      />
                                      <span className="truncate text-slate-700 dark:text-slate-200">
                                        {rule.label}
                                      </span>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}

                            {selectedLayer.style.symbologyMode === 'graduated' && (
                              <div className="space-y-1">
                                {selectedLayer.style.graduatedBreaks.length === 0 ? (
                                  <div className="text-[11px] text-slate-400">
                                    Selecione um atributo numérico para gerar classes.
                                  </div>
                                ) : (
                                  selectedLayer.style.graduatedBreaks.map((brk, idx) => (
                                    <div
                                      key={idx}
                                      className="flex items-center gap-2 font-mono-tabular text-[11px]"
                                    >
                                      <span
                                        className="h-3 w-3 shrink-0 rounded-xs"
                                        style={{backgroundColor: brk.color}}
                                      />
                                      <span>{brk.label}</span>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Extrusão 3D */}
                      <div className="border-t border-slate-100 pt-2.5 space-y-2 dark:border-slate-800">
                        <label className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
                          <span>Extrusão 3D (Edificações)</span>
                          <input
                            type="checkbox"
                            checked={selectedLayer.style.extrude3D}
                            onChange={(e) =>
                              onUpdateLayerStyle(selectedLayer.id, {
                                ...selectedLayer.style,
                                extrude3D: e.target.checked,
                              })
                            }
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                        </label>

                        {selectedLayer.style.extrude3D && (
                          <div className="space-y-1.5 text-[11px]">
                            <div className="grid grid-cols-2 gap-1.5">
                              <label className="space-y-0.5">
                                <span className="text-slate-500">Campo altura (m)</span>
                                <input
                                  type="text"
                                  value={selectedLayer.style.heightField}
                                  onChange={(e) =>
                                    onUpdateLayerStyle(selectedLayer.id, {
                                      ...selectedLayer.style,
                                      heightField: e.target.value,
                                    })
                                  }
                                  className="w-full rounded border border-slate-200 px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
                                />
                              </label>
                              <label className="space-y-0.5">
                                <span className="text-slate-500">Campo pavimentos</span>
                                <input
                                  type="text"
                                  value={selectedLayer.style.levelsField}
                                  onChange={(e) =>
                                    onUpdateLayerStyle(selectedLayer.id, {
                                      ...selectedLayer.style,
                                      levelsField: e.target.value,
                                    })
                                  }
                                  className="w-full rounded border border-slate-200 px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
                                />
                              </label>
                            </div>
                            <label className="flex items-center justify-between">
                              <span className="text-slate-500">Pé-direito estimado (m):</span>
                              <input
                                type="number"
                                min={2}
                                max={6}
                                step={0.1}
                                value={selectedLayer.style.defaultFloorHeight}
                                onChange={(e) =>
                                  onUpdateLayerStyle(selectedLayer.id, {
                                    ...selectedLayer.style,
                                    defaultFloorHeight: Number.parseFloat(e.target.value) || 3.0,
                                  })
                                }
                                className="w-16 rounded border border-slate-200 px-1.5 py-0.5 text-right font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                              />
                            </label>
                            {layerStats && layerStats.polygons > 0 && (
                              <div className="space-y-1.5 rounded bg-slate-50 p-2 text-[10px] text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                                {selectedLayerVolumetrySummary?.hasCotaMdsLayer ? (
                                  <>
                                    <div>
                                      <strong className="text-slate-800 dark:text-slate-100">
                                        Volumetria por cotaMDS − DEM:
                                      </strong>{' '}
                                      Válidas:{' '}
                                      <strong>
                                        {selectedLayerVolumetrySummary.validConfirmedCount +
                                          selectedLayerVolumetrySummary.estimatedDatumCount}
                                      </strong>{' '}
                                      · cotaMDS nula:{' '}
                                      <strong>{selectedLayerVolumetrySummary.missingCotaMdsCount}</strong>{' '}
                                      · Sem DEM:{' '}
                                      <strong>{selectedLayerVolumetrySummary.terrainUnavailableCount}</strong>{' '}
                                      · Inconsistentes (≤ 0):{' '}
                                      <strong>{selectedLayerVolumetrySummary.invalidNegativeOrZeroCount}</strong>
                                    </div>
                                    {selectedLayerVolumetrySummary.datumWarning && (
                                      <p className="rounded bg-amber-50 px-1.5 py-1 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                                        {selectedLayerVolumetrySummary.datumWarning}
                                      </p>
                                    )}
                                    <p className="text-[9.5px] leading-snug text-slate-500 dark:text-slate-400">
                                      Limitação MapLibre 3D: a extrusão cartográfica 2.5D não molda a base à declividade contínua nem projeta sombras próprias; use o modo 3D Explodido para apoio contínuo sobre a malha DEM e sombras solares físicas.
                                    </p>
                                  </>
                                ) : (
                                  <div>
                                    Altura real: <strong>{layerStats.heightRegisteredCount}</strong> ·
                                    Estimada p/ pavimentos:{' '}
                                    <strong>{layerStats.heightEstimatedFromLevelsCount}</strong> · Sem
                                    dado de altura: <strong>{layerStats.heightMissingCount}</strong>
                                  </div>
                                )}
                                {(selectedLayer.style.heightField.toLowerCase() === 'cotamds' ||
                                  selectedLayer.style.heightField.toLowerCase() === 'cota_mds') && (
                                  <p className="rounded bg-rose-50 px-1.5 py-1 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                                    cotaMDS é altitude absoluta do topo e nunca é usada diretamente como altura; o GeoVix aplica automaticamente (cotaMDS − altitude do terreno).
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Filtro por Atributos */}
                      <div className="border-t border-slate-100 pt-2.5 space-y-2 dark:border-slate-800">
                        <label className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
                          <span className="flex items-center gap-1.5">
                            <Filter className="h-3.5 w-3.5 text-teal-600" />
                            Filtro por Atributos
                          </span>
                          <input
                            type="checkbox"
                            checked={selectedLayer.filter.enabled}
                            onChange={(e) =>
                              onUpdateLayerFilter(selectedLayer.id, {
                                ...selectedLayer.filter,
                                enabled: e.target.checked,
                              })
                            }
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                        </label>

                        <div className="grid grid-cols-1 gap-1.5 text-xs">
                          <select
                            value={selectedLayer.filter.field}
                            onChange={(e) =>
                              onUpdateLayerFilter(selectedLayer.id, {
                                ...selectedLayer.filter,
                                field: e.target.value,
                              })
                            }
                            className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                          >
                            <option value="">Selecionar campo...</option>
                            {(layerStats?.attributeKeys ?? []).map((k) => (
                              <option key={k} value={k}>
                                {k}
                              </option>
                            ))}
                          </select>

                          <div className="flex gap-1.5">
                            <select
                              value={selectedLayer.filter.operator}
                              onChange={(e) =>
                                onUpdateLayerFilter(selectedLayer.id, {
                                  ...selectedLayer.filter,
                                  operator: e.target.value as FilterOperator,
                                })
                              }
                              className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                            >
                              <option value="=">=</option>
                              <option value="!=">!=</option>
                              <option value="contains">contém</option>
                              <option value=">">&gt;</option>
                              <option value="<">&lt;</option>
                            </select>
                            <input
                              type="text"
                              value={selectedLayer.filter.value}
                              onChange={(e) =>
                                onUpdateLayerFilter(selectedLayer.id, {
                                  ...selectedLayer.filter,
                                  value: e.target.value,
                                })
                              }
                              placeholder="Valor..."
                              className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Salvar / Exportar / Importar Estilos */}
                      <div className="border-t border-slate-100 pt-2.5 space-y-2 dark:border-slate-800">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          Estilos Personalizados
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={presetName}
                            onChange={(e) => setPresetName(e.target.value)}
                            placeholder="Nome do estilo..."
                            className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!presetName.trim()) return;
                              onSaveStylePreset(presetName.trim(), selectedLayer.style);
                              setPresetName('');
                            }}
                            className="flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700 dark:bg-teal-700"
                          >
                            <Save className="h-3 w-3" />
                            <span>Salvar</span>
                          </button>
                        </div>

                        {stylePresets.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {stylePresets.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => onUpdateLayerStyle(selectedLayer.id, p.style)}
                                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                {p.name}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => exportStyleJson(selectedLayer.style, selectedLayer.name)}
                            className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Download className="h-3 w-3" />
                            <span>Exportar JSON</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => styleFileInputRef.current?.click()}
                            className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Upload className="h-3 w-3" />
                            <span>Importar JSON</span>
                          </button>
                          <input
                            ref={styleFileInputRef}
                            type="file"
                            accept=".json"
                            onChange={handleImportStyle}
                            className="hidden"
                          />
                        </div>
                        {styleError && <div className="text-[11px] text-red-600">{styleError}</div>}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* ABA 2: INSPEÇÃO DE FEIÇÃO E ESTATÍSTICAS */}
        {activeTab === 'inspect' && (
          <div className="space-y-4">
            {/* Feição selecionada */}
            <div>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Info className="h-3.5 w-3.5 text-teal-600" />
                Feição Selecionada
              </h4>

              {!selectedFeature || !featureMetrics ? (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Clique sobre qualquer polígono, linha ou ponto no mapa para consultar seus atributos e métricas geoespaciais.
                </p>
              ) : (
                <div className="mt-2 space-y-2.5">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                    <div className="font-medium text-slate-900 dark:text-white">
                      {selectedFeature.layerName}
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-y-1 font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Geometria:</span>
                      <span className="text-right">{featureMetrics.geometryType}</span>

                      {featureMetrics.areaM2 !== null && (
                        <>
                          <span>Área:</span>
                          <span className="text-right font-semibold">
                            {featureMetrics.areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²
                          </span>
                          <span>Área (ha):</span>
                          <span className="text-right">
                            {featureMetrics.areaHa?.toFixed(4)} ha
                          </span>
                        </>
                      )}

                      {featureMetrics.perimeterM !== null && (
                        <>
                          <span>Perímetro:</span>
                          <span className="text-right">
                            {featureMetrics.perimeterM.toFixed(1)} m
                          </span>
                        </>
                      )}

                      {featureMetrics.lengthM !== null && (
                        <>
                          <span>Comprimento:</span>
                          <span className="text-right font-semibold">
                            {featureMetrics.lengthM.toFixed(1)} m
                          </span>
                        </>
                      )}

                      {featureMetrics.centroid && (
                        <>
                          <span>Centroide:</span>
                          <span className="text-right text-[10px]">
                            {formatCoordinates(
                              featureMetrics.centroid[0],
                              featureMetrics.centroid[1],
                              crs,
                            )}
                          </span>
                        </>
                      )}

                      {(selectedBuildingVolumetry || selectedHeightResolution) && (
                        <>
                          <span>Altura 3D:</span>
                          <span className="text-right">
                            {selectedBuildingVolumetry
                              ? selectedBuildingVolumetry.relativeHeightM !== null
                                ? `${selectedBuildingVolumetry.relativeHeightM.toFixed(2)} m (${
                                    selectedBuildingVolumetry.sourceType === 'cotamds-dem'
                                      ? selectedBuildingVolumetry.isEstimate
                                        ? 'estimativa cotaMDS − DEM'
                                        : 'cotaMDS − MDT'
                                      : selectedBuildingVolumetry.sourceType === 'registered-relative'
                                        ? 'cadastrada'
                                        : 'estimada'
                                  })`
                                : 'Sem dado válido'
                              : selectedHeightResolution?.source === 'registered'
                                ? `${selectedHeightResolution.height} m (cadastrada)`
                                : selectedHeightResolution?.source === 'estimated'
                                  ? `${selectedHeightResolution.height} m (estimada)`
                                  : 'Sem dado'}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Ações espaciais na feição selecionada */}
                    <div className="mt-2.5 flex flex-col gap-1.5 border-t border-slate-200 pt-2 dark:border-slate-700">
                      {(featureMetrics.geometryType === 'Polygon' ||
                        featureMetrics.geometryType === 'MultiPolygon') && (
                        <button
                          type="button"
                          onClick={() => onSetAsStudyArea(selectedFeature)}
                          className="w-full rounded bg-teal-700 py-1.5 text-[11px] font-medium text-white hover:bg-teal-600"
                        >
                          Definir como Área de Estudo
                        </button>
                      )}

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={5}
                          max={5000}
                          value={bufferRadius}
                          onChange={(e) => setBufferRadius(e.target.value)}
                          className="w-20 rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const r = Number.parseFloat(bufferRadius);
                            if (Number.isFinite(r) && r > 0) {
                              onCreateBufferFromFeature(selectedFeature, r);
                            }
                          }}
                          className="flex-1 rounded border border-slate-300 bg-white py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Criar Buffer (m)
                        </button>
                      </div>
                    </div>
                  </div>

                  {selectedFeatureBairroIndicator && (
                    <div
                      data-testid="bairro-demography-inspect-card"
                      className="space-y-2 rounded-md border border-teal-200 bg-teal-50/50 p-2.5 text-[11px] dark:border-teal-900/60 dark:bg-teal-950/20"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300">
                            Indicadores Demográficos do Bairro (IBGE 2022)
                          </div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {selectedFeatureBairroIndicator.neighborhoodName}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                            selectedFeatureBairroIndicator.populationStatus === 'official'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : selectedFeatureBairroIndicator.populationStatus === 'estimated'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {selectedFeatureBairroIndicator.populationStatus === 'official'
                            ? 'Oficial PMV'
                            : selectedFeatureBairroIndicator.populationStatus === 'estimated'
                              ? 'Estimado'
                              : 'Sem dados'}
                        </span>
                      </div>

                      <dl className="grid grid-cols-2 gap-y-1 text-[10.5px]">
                        <dt className="text-slate-600 dark:text-slate-400">População (2022):</dt>
                        <dd className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                          {selectedFeatureBairroIndicator.estimatedPopulation !== null
                            ? `${selectedFeatureBairroIndicator.estimatedPopulation.toLocaleString('pt-BR', {maximumFractionDigits: 1})} hab.`
                            : 'Sem dados'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Domicílios (2022):</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedFeatureBairroIndicator.estimatedHouseholds !== null
                            ? selectedFeatureBairroIndicator.estimatedHouseholds.toLocaleString('pt-BR', {maximumFractionDigits: 1})
                            : 'Sem dados'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Densidade demográfica:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedFeatureBairroIndicator.demographicDensityHabKm2 !== null
                            ? `${selectedFeatureBairroIndicator.demographicDensityHabKm2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} hab/km²`
                            : 'Sem dados'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Área oficial:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedFeatureBairroIndicator.areaKm2.toFixed(3)} km² (
                          {selectedFeatureBairroIndicator.areaHa.toFixed(1)} ha)
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Participação municipal:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedFeatureBairroIndicator.municipalSharePct !== null
                            ? `${selectedFeatureBairroIndicator.municipalSharePct.toFixed(2)}%`
                            : 'Sem dados'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Setores associados:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedFeatureBairroIndicator.associatedTractCount} (
                          {selectedFeatureBairroIndicator.containedTractCount} contidos ·{' '}
                          {selectedFeatureBairroIndicator.splitTractCount} divididos)
                        </dd>
                        {selectedFeatureBairroIndicator.officialPmvPopulation2022 !== null &&
                          selectedFeatureBairroIndicator.tractAggregatedPopulation2022 !== null && (
                            <>
                              <dt className="text-slate-600 dark:text-slate-400">
                                Publicado PMV (ID 44):
                              </dt>
                              <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                                {selectedFeatureBairroIndicator.officialPmvPopulation2022.toLocaleString(
                                  'pt-BR',
                                )}{' '}
                                hab.
                                {selectedFeatureBairroIndicator.officialPmvHouseholds2022 !== null
                                  ? ` · ${selectedFeatureBairroIndicator.officialPmvHouseholds2022.toLocaleString('pt-BR')} dom.`
                                  : ''}
                              </dd>
                              <dt className="text-slate-600 dark:text-slate-400">
                                Dif. Setores × PMV:
                              </dt>
                              <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                                {selectedFeatureBairroIndicator.pmvVsTractsDiffAbsolute !== null
                                  ? `${selectedFeatureBairroIndicator.pmvVsTractsDiffAbsolute >= 0 ? '+' : ''}${selectedFeatureBairroIndicator.pmvVsTractsDiffAbsolute.toLocaleString('pt-BR', {maximumFractionDigits: 1})} hab.${selectedFeatureBairroIndicator.pmvVsTractsDiffPercent !== null ? ` (${selectedFeatureBairroIndicator.pmvVsTractsDiffPercent >= 0 ? '+' : ''}${selectedFeatureBairroIndicator.pmvVsTractsDiffPercent.toFixed(2)}%)` : ''}`
                                  : 'Sem dados'}
                              </dd>
                            </>
                          )}
                      </dl>

                      <div className="text-[9.5px] leading-snug text-slate-600 dark:text-slate-400">
                        {selectedFeatureBairroIndicator.aggregationMethodLabel}
                      </div>

                      <div className="grid grid-cols-1 gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            onLocateNeighborhood(selectedFeatureBairroIndicator.neighborhoodId)
                          }
                          className="flex items-center justify-center gap-1.5 rounded border border-teal-300 bg-white py-1 text-[10.5px] font-medium text-teal-800 hover:bg-teal-50 dark:border-teal-800 dark:bg-slate-900 dark:text-teal-300"
                        >
                          <Crosshair className="h-3 w-3" />
                          <span>Localizar bairro</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSetNeighborhoodAsStudyArea(
                              selectedFeatureBairroIndicator.neighborhoodId,
                            )
                          }
                          className="flex items-center justify-center gap-1.5 rounded bg-teal-700 py-1 text-[10.5px] font-medium text-white hover:bg-teal-600"
                        >
                          <Compass className="h-3 w-3" />
                          <span>Definir bairro como Área de Estudo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCompareNeighborhoodFromInspect(
                              selectedFeatureBairroIndicator.neighborhoodId,
                            )
                          }
                          className="flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <GitCompare className="h-3 w-3" />
                          <span>Comparar com outro bairro</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onViewNeighborhoodTracts(selectedFeatureBairroIndicator.neighborhoodId)
                          }
                          className="flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <Layers className="h-3 w-3" />
                          <span>Visualizar setores do bairro</span>
                        </button>
                        <button
                          type="button"
                          onClick={onExportDemographyCsv}
                          className="flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <Download className="h-3 w-3" />
                          <span>Exportar indicadores</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedBuildingVolumetry && (
                    <div
                      data-testid="building-volumetry-card"
                      className="rounded-md border border-teal-200 bg-teal-50/40 p-2.5 text-[11px] dark:border-teal-900/60 dark:bg-teal-950/20"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-teal-900 dark:text-teal-200">
                          Diagnóstico Altimétrico (cotaMDS)
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            selectedBuildingVolumetry.status === 'valid-cotamds'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                              : selectedBuildingVolumetry.status === 'estimated-datum-unconfirmed'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                          }`}
                        >
                          {selectedBuildingVolumetry.statusLabel}
                        </span>
                      </div>
                      <dl className="mt-1.5 grid grid-cols-2 gap-y-1 text-[10px]">
                        <dt className="text-slate-600 dark:text-slate-400">1. OBJECTID:</dt>
                        <dd className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                          {selectedBuildingVolumetry.objectId ?? 'Não informado'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">Área de implantação:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedBuildingVolumetry.footprintAreaM2 !== null
                            ? `${selectedBuildingVolumetry.footprintAreaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²`
                            : 'Não informado'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">2. cotaMDS original (topo):</dt>
                        <dd className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                          {selectedBuildingVolumetry.cotaMdsM !== null
                            ? `${selectedBuildingVolumetry.cotaMdsM.toFixed(2)} m`
                            : 'Sem dado válido'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">3. Altitude DEM na implantação:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedBuildingVolumetry.terrainBaseMeanM !== null
                            ? `${selectedBuildingVolumetry.terrainBaseMeanM.toFixed(2)} m${
                                selectedBuildingVolumetry.isSlopedTerrain &&
                                selectedBuildingVolumetry.terrainBaseMinM !== null &&
                                selectedBuildingVolumetry.terrainBaseMaxM !== null
                                  ? ` (${selectedBuildingVolumetry.terrainBaseMinM.toFixed(1)}–${selectedBuildingVolumetry.terrainBaseMaxM.toFixed(1)} m)`
                                  : ''
                              }`
                            : 'Sem dado válido'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">4. Cota da base utilizada:</dt>
                        <dd className="text-right font-mono-tabular text-slate-900 dark:text-slate-100">
                          {selectedBuildingSceneAltimetry?.baseElevationUsedM !== null &&
                          selectedBuildingSceneAltimetry?.baseElevationUsedM !== undefined
                            ? `${selectedBuildingSceneAltimetry.baseElevationUsedM.toFixed(2)} m${
                                selectedBuildingSceneAltimetry.localBaseY !== null
                                  ? ` · Y_base ${selectedBuildingSceneAltimetry.localBaseY.toFixed(2)} m`
                                  : ''
                              }`
                            : 'Sem dado válido'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">5. Cota do topo utilizada:</dt>
                        <dd className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                          {selectedBuildingSceneAltimetry?.topElevationUsedM !== null &&
                          selectedBuildingSceneAltimetry?.topElevationUsedM !== undefined
                            ? `${selectedBuildingSceneAltimetry.topElevationUsedM.toFixed(2)} m${
                                selectedBuildingSceneAltimetry.localTopY !== null
                                  ? ` · Y_topo ${selectedBuildingSceneAltimetry.localTopY.toFixed(2)} m`
                                  : ''
                              }`
                            : 'Sem dado válido'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">6. Altura relativa resultante:</dt>
                        <dd className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                          {selectedBuildingVolumetry.relativeHeightM !== null
                            ? `${selectedBuildingVolumetry.relativeHeightM.toFixed(2)} m`
                            : 'Sem dado válido'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">7. Referência vertical da cena:</dt>
                        <dd className="text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                          {selectedBuildingSceneAltimetry?.referenceElevationM !== null &&
                          selectedBuildingSceneAltimetry?.referenceElevationM !== undefined
                            ? `cota_ref = ${selectedBuildingSceneAltimetry.referenceElevationM.toFixed(2)} m`
                            : 'Sem MDT na cena'}
                          {selectedBuildingVolumetry.demVerticalDatum
                            ? ` · ${selectedBuildingVolumetry.demVerticalDatum}`
                            : ''}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">8. Deslocamento aplicado:</dt>
                        <dd className="text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                          {selectedBuildingSceneAltimetry?.displacementSummary ?? '0,00 m'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">9. Compatibilidade altimétrica:</dt>
                        <dd className="text-right font-medium text-slate-800 dark:text-slate-200">
                          {selectedBuildingVolumetry.datumCompatibility === 'compatible'
                            ? 'Compatível'
                            : selectedBuildingVolumetry.datumCompatibility === 'estimated-unconfirmed'
                              ? 'Referencial não confirmado (estimativa)'
                              : 'Indisponível'}
                        </dd>

                        <dt className="text-slate-600 dark:text-slate-400">Fonte dos dados:</dt>
                        <dd className="text-right text-slate-700 dark:text-slate-300">
                          {selectedBuildingVolumetry.dataSourceLabel}
                        </dd>
                      </dl>
                      <p className="mt-1.5 rounded bg-white/80 px-2 py-1 text-[9.5px] leading-snug text-slate-600 dark:bg-slate-900/70 dark:text-slate-300">
                        {selectedBuildingVolumetry.methodologicalNote}
                      </p>
                      <p className="mt-1 text-[9.5px] leading-snug text-slate-500 dark:text-slate-400">
                        No Mapa 2D/3D (MapLibre) utiliza-se extrusão 2,5D relativa (cotaMDS − DEM); use o 3D Explodido para posicionar o topo absoluto em Y_topo = cotaMDS − cota_ref.
                      </p>
                    </div>
                  )}

                  {/* Tabela de atributos */}
                  <div className="max-h-56 overflow-y-auto rounded-md border border-slate-200 gis-scroll dark:border-slate-700">
                    {featurePropsEntries.length === 0 ? (
                      <div className="p-2.5 text-[11px] text-slate-400">
                        Nenhum atributo tabular associado a esta feição.
                      </div>
                    ) : (
                      <table className="w-full border-collapse text-[11px]">
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {featurePropsEntries.map(([k, v]) => {
                            const rawText = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
                            const isSafeHttpUrl =
                              typeof v === 'string' && /^https?:\/\/\S+$/i.test(v.trim());
                            return (
                              <tr key={k} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                <td className="px-2 py-1 font-medium text-slate-500 dark:text-slate-400">
                                  {k}
                                </td>
                                <td className="px-2 py-1 text-right font-mono-tabular text-slate-800 break-all dark:text-slate-200">
                                  {isSafeHttpUrl ? (
                                    <a
                                      href={rawText.trim()}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-teal-700 underline hover:text-teal-600 dark:text-teal-400"
                                    >
                                      {rawText.trim()}
                                    </a>
                                  ) : (
                                    rawText
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {selectedFeatureIsZoning && (
                    <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                      Nota de procedência: embora intitulada "PDU 2018", a descrição oficial do serviço ArcGIS REST (HubGeoweb ID 58) cita a Lei nº 6.705/2006. Confira o atributo <span className="font-mono-tabular font-semibold">ano</span> acima e a tabela oficial (<span className="font-mono-tabular">linkTabela</span>).
                    </div>
                  )}

                  {selectedUrbanLotCapacity && (
                    <div
                      data-testid="urban-lot-inspect-card"
                      className="space-y-2 rounded-md border border-indigo-200 bg-indigo-50/50 p-2.5 text-[11px] dark:border-indigo-900/60 dark:bg-indigo-950/25"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-900 dark:text-indigo-200">
                          Potencial Construtivo do Lote
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[8.5px] font-bold uppercase ${
                            selectedUrbanLotCapacity.parameterMode === 'simulation'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-teal-100 text-teal-900'
                          }`}
                        >
                          {selectedUrbanLotCapacity.parameterMode === 'simulation'
                            ? 'Simulação'
                            : 'Normativo'}
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[10px]">
                        <dt className="text-slate-600 dark:text-slate-400">Inscrição / ID:</dt>
                        <dd className="text-right font-semibold">
                          {selectedUrbanLotCapacity.cadastralCode || selectedUrbanLotCapacity.lotId}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Bairro / Quadra:</dt>
                        <dd className="text-right">
                          {selectedUrbanLotCapacity.neighborhoodName || 'n/d'} · Q.
                          {selectedUrbanLotCapacity.blockCode || 'n/d'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Área do terreno:</dt>
                        <dd className="text-right">
                          {selectedUrbanLotCapacity.effectiveAreaM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          m²
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">CA bás. / máx. pond.:</dt>
                        <dd className="text-right">
                          {selectedUrbanLotCapacity.weightedCaBasic?.toFixed(2) ?? 'pend.'} /{' '}
                          {selectedUrbanLotCapacity.weightedCaMax?.toFixed(2) ?? 'pend.'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Potencial básico:</dt>
                        <dd className="text-right">
                          {selectedUrbanLotCapacity.potentialBasicM2 !== null
                            ? `${selectedUrbanLotCapacity.potentialBasicM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²`
                            : 'Não calculável'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Potencial máx. teórico:</dt>
                        <dd className="text-right font-semibold">
                          {selectedUrbanLotCapacity.potentialMaxM2 !== null
                            ? `${selectedUrbanLotCapacity.potentialMaxM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²`
                            : 'Não calculável'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Área computável:</dt>
                        <dd className="text-right">
                          {selectedUrbanLotCapacity.computableBuiltAreaM2 !== null
                            ? `${selectedUrbanLotCapacity.computableBuiltAreaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²`
                            : 'Indisponível'}
                        </dd>
                        <dt className="text-slate-600 dark:text-slate-400">Remanescente:</dt>
                        <dd className="text-right font-bold">
                          {selectedUrbanLotCapacity.potentialRemainingM2 !== null
                            ? `${selectedUrbanLotCapacity.potentialRemainingM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²`
                            : 'Não calculável'}
                        </dd>
                      </dl>
                      {selectedUrbanLotCapacity.zonePortions.length > 0 && (
                        <div className="space-y-1 border-t border-indigo-200/70 pt-1.5 dark:border-indigo-900/60">
                          <div className="text-[9.5px] font-semibold text-indigo-950 dark:text-indigo-200">
                            Porções por zona ({selectedUrbanLotCapacity.zonePortions.length})
                          </div>
                          {selectedUrbanLotCapacity.zonePortions.map((zp) => (
                            <div
                              key={zp.zoneCode}
                              className="flex items-center justify-between rounded bg-white/80 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:bg-slate-900/60"
                            >
                              <span className="font-semibold">{zp.zoneCode}</span>
                              <span>
                                {zp.intersectionAreaM2.toFixed(1)} m² ({zp.percentOfLot.toFixed(1)}%)
                              </span>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              onHighlightUrbanLotZones(
                                highlightedUrbanLotZonesId === selectedUrbanLotCapacity.lotId
                                  ? null
                                  : selectedUrbanLotCapacity.lotId,
                              )
                            }
                            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded bg-indigo-700 py-1 text-[10px] font-semibold text-white hover:bg-indigo-600"
                          >
                            <Layers className="h-3 w-3" />
                            <span>
                              {highlightedUrbanLotZonesId === selectedUrbanLotCapacity.lotId
                                ? 'Ocultar porções por zona'
                                : 'Destacar porções por zona'}
                            </span>
                          </button>
                        </div>
                      )}
                      <div className="text-[9px] text-slate-600 dark:text-slate-400">
                        Base normativa: {selectedUrbanLotCapacity.sourceLawSummary}
                      </div>

                      {/* Fase 9.2.2 — Regras Urbanísticas Aplicadas */}
                      {selectedUrbanLotCapacity.normativeEvaluation && (
                        <div
                          data-testid="urban-lot-applied-rules"
                          className="space-y-1.5 rounded border border-teal-200 bg-white/85 p-2 text-[9.5px] dark:border-teal-900/60 dark:bg-slate-900/70"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-bold uppercase tracking-wide text-teal-900 dark:text-teal-200">
                              Regras Urbanísticas Aplicadas
                            </span>
                            <span
                              className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-bold uppercase ${
                                selectedUrbanLotCapacity.normativeEvaluation.overallStatus ===
                                'calculated'
                                  ? 'bg-emerald-100 text-emerald-900'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {selectedUrbanLotCapacity.normativeEvaluation.overallDecisionLabel}
                            </span>
                          </div>
                          <div className="text-[9px] text-slate-600 dark:text-slate-300">
                            Uso:{' '}
                            <strong>
                              {selectedUrbanLotCapacity.normativeEvaluation.useCategoryConsidered ||
                                'não informado'}
                            </strong>{' '}
                            · Via:{' '}
                            <strong>
                              {selectedUrbanLotCapacity.normativeEvaluation.roadHierarchyConsidered ||
                                'não verificada'}
                            </strong>
                          </div>
                          {selectedUrbanLotCapacity.normativeEvaluation.portions.map((p) => (
                            <div
                              key={p.zoneCode}
                              className="rounded border border-slate-200 bg-slate-50/70 p-1.5 font-mono-tabular text-[9px] dark:border-slate-800 dark:bg-slate-950/50"
                            >
                              <div className="flex justify-between gap-1 font-semibold text-slate-900 dark:text-white">
                                <span>
                                  {p.zoneCode} ({p.percentOfLot.toFixed(1)}%)
                                </span>
                                <span>{p.selectedRuleId || 'Sem regra única'}</span>
                              </div>
                              <div className="text-slate-600 dark:text-slate-400">
                                CA: {p.caBasico ?? 'pend.'}/{p.caMaximo ?? 'pend.'} · TO:{' '}
                                {p.taxaOcupacao ?? 'pend.'}% · TP:{' '}
                                {p.taxaPermeabilidade ?? 'pend.'}% · Gab.:{' '}
                                {p.gabaritoMax ?? 'pend.'} · Alt.:{' '}
                                {p.alturaMax !== null ? `${p.alturaMax}m` : 'pend.'}
                              </div>
                              <div className="text-[8.5px] text-slate-500">
                                Fonte: {p.legalSourceSummary} · {p.effectivePeriodLabel}
                              </div>
                            </div>
                          ))}
                          {selectedUrbanLotCapacity.normativeEvaluation.satisfiedConditions.length >
                            0 && (
                            <div className="text-[8.5px] text-emerald-800 dark:text-emerald-300">
                              <strong>Satisfeitas:</strong>{' '}
                              {selectedUrbanLotCapacity.normativeEvaluation.satisfiedConditions
                                .slice(0, 3)
                                .join(' • ')}
                            </div>
                          )}
                          {selectedUrbanLotCapacity.normativeEvaluation.unverifiedConditions
                            .length > 0 && (
                            <div className="text-[8.5px] text-amber-800 dark:text-amber-300">
                              <strong>Não verificadas:</strong>{' '}
                              {selectedUrbanLotCapacity.normativeEvaluation.unverifiedConditions
                                .slice(0, 3)
                                .join(' • ')}
                            </div>
                          )}
                          {selectedUrbanLotCapacity.normativeEvaluation.exceptions.length > 0 && (
                            <div className="text-[8.5px] text-indigo-800 dark:text-indigo-300">
                              <strong>Exceções:</strong>{' '}
                              {selectedUrbanLotCapacity.normativeEvaluation.exceptions.join(' • ')}
                            </div>
                          )}
                          {selectedUrbanLotCapacity.normativeEvaluation.pendingItems.length > 0 && (
                            <div className="text-[8.5px] text-rose-800 dark:text-rose-300">
                              <strong>Pendências:</strong>{' '}
                              {selectedUrbanLotCapacity.normativeEvaluation.pendingItems
                                .slice(0, 3)
                                .join(' • ')}
                            </div>
                          )}
                        </div>
                      )}

                      {selectedUrbanLotCapacity.volumetryPreparation && (
                        <details
                          data-testid="urban-lot-volumetry-envelope"
                          className="rounded border border-slate-200 bg-white/75 p-1.5 text-[9px] dark:border-slate-800 dark:bg-slate-900/60"
                        >
                          <summary className="cursor-pointer font-semibold text-indigo-800 dark:text-indigo-300">
                            Simulação 3D — Estudo preliminar (
                            {selectedUrbanLotCapacity.volumetryPreparation.status === 'preliminary-study-only'
                              ? 'parâmetros preliminares'
                              : 'envelope incompleto'}
                            )
                          </summary>
                          <div className="mt-1 space-y-0.5 text-slate-600 dark:text-slate-300">
                            <div>
                              TO: {selectedUrbanLotCapacity.volumetryPreparation.taxaOcupacaoPct ?? 'pend.'}% · TP:{' '}
                              {selectedUrbanLotCapacity.volumetryPreparation.taxaPermeabilidadePct ?? 'pend.'}% · Altura:{' '}
                              {selectedUrbanLotCapacity.volumetryPreparation.consideredHeightM !== null &&
                              selectedUrbanLotCapacity.volumetryPreparation.consideredHeightM !== undefined
                                ? `${selectedUrbanLotCapacity.volumetryPreparation.consideredHeightM} m`
                                : selectedUrbanLotCapacity.volumetryPreparation.alturaMaxM !== null
                                  ? `${selectedUrbanLotCapacity.volumetryPreparation.alturaMaxM} m`
                                  : 'pend.'}
                            </div>
                            {selectedUrbanLotCapacity.volumetryPreparation.annex15Setbacks &&
                              selectedUrbanLotCapacity.volumetryPreparation.annex15Setbacks.status !== 'not-applicable' && (
                                <div className="rounded bg-indigo-50/70 p-1 font-mono-tabular text-[8.5px] dark:bg-indigo-950/40">
                                  <strong>Anexo 15:</strong>{' '}
                                  {selectedUrbanLotCapacity.volumetryPreparation.annex15Setbacks.status === 'resolved'
                                    ? `Lat. ${selectedUrbanLotCapacity.volumetryPreparation.annex15Setbacks.lateralSetbackM} m · Fund. ${selectedUrbanLotCapacity.volumetryPreparation.annex15Setbacks.rearSetbackM} m`
                                    : selectedUrbanLotCapacity.volumetryPreparation.annex15Setbacks.decisionLabel}
                                </div>
                              )}
                            {selectedUrbanLotCapacity.volumetryPreparation.verticalSteppingTiers &&
                              selectedUrbanLotCapacity.volumetryPreparation.verticalSteppingTiers.length > 0 && (
                                <div className="text-[8.5px] text-indigo-800 dark:text-indigo-300">
                                  <strong>Escalonamento vertical:</strong>{' '}
                                  {selectedUrbanLotCapacity.volumetryPreparation.verticalSteppingTiers.length} trecho(s) preparado(s).
                                </div>
                              )}
                            {selectedUrbanLotCapacity.volumetryPreparation.missingGeometricConstraints.length > 0 && (
                              <div className="text-[8.5px] text-rose-700 dark:text-rose-300">
                                <strong>Faltam:</strong>{' '}
                                {selectedUrbanLotCapacity.volumetryPreparation.missingGeometricConstraints.join(', ')}
                              </div>
                            )}
                            <div className="text-[8.5px] text-amber-800 dark:text-amber-300">
                              {selectedUrbanLotCapacity.volumetryPreparation.legalDisclaimer}
                            </div>
                          </div>
                        </details>
                      )}

                      {selectedUrbanLotCapacity.reacPreparation && (
                        <details className="rounded border border-slate-200 bg-white/75 p-1.5 text-[9px] dark:border-slate-800 dark:bg-slate-900/60">
                          <summary className="cursor-pointer font-semibold text-teal-800 dark:text-teal-300">
                            ReAC — Decreto nº 27.034/2026 (preparatório)
                          </summary>
                          <div className="mt-1 space-y-0.5 text-slate-600 dark:text-slate-300">
                            <div>
                              Potencial ordinário máx.:{' '}
                              {selectedUrbanLotCapacity.reacPreparation.ordinaryPotentialMaxM2 ??
                                'não calculável'}{' '}
                              · Potencial transferível: <strong>n/d (separado)</strong>
                            </div>
                            <div className="text-[8.5px] text-amber-800 dark:text-amber-300">
                              {selectedUrbanLotCapacity.reacPreparation.nonBindingDisclaimer}
                            </div>
                          </div>
                        </details>
                      )}

                      {selectedUrbanLotCapacity.warnings.length > 0 && (
                        <div className="rounded bg-amber-50 p-1.5 text-[9px] text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                          {selectedUrbanLotCapacity.warnings.map((w, idx) => (
                            <div key={idx}>• {w}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedLotZoning && (
                    <div className="space-y-1.5 rounded-md border border-indigo-200 bg-indigo-50/50 p-2.5 text-[11px] dark:border-indigo-900/50 dark:bg-indigo-950/20">
                      <div className="flex items-center justify-between gap-2 font-semibold text-indigo-950 dark:text-indigo-200">
                        <span>Zoneamento Incidente neste Lote</span>
                        <span className="font-mono-tabular text-[10px]">
                          {selectedLotZoning.zones.length} zona(s)
                        </span>
                      </div>
                      {selectedLotZoning.zones.length === 0 ? (
                        <p className="text-[10px] text-slate-600 dark:text-slate-400">
                          Nenhuma zona da camada de zoneamento carregada intersecta este lote.
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {selectedLotZoning.zones.map((z) => (
                            <div
                              key={z.sigla}
                              className="flex items-center justify-between gap-2 rounded bg-white/80 px-2 py-1 text-[10px] dark:bg-slate-900/70"
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-xs border border-black/15"
                                  style={{backgroundColor: z.color}}
                                />
                                <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                                  {z.sigla}
                                  {z.nome ? ` — ${z.nome}` : ''}
                                  {z.ano ? ` (${z.ano})` : ''}
                                </span>
                              </div>
                              <span className="shrink-0 font-mono-tabular text-slate-700 dark:text-slate-300">
                                {z.areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m² ({z.percentOfLot.toFixed(1)}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Todas as zonas incidentes são preservadas separadamente (sem atribuir uma única zona ao lote inteiro e sem calcular coeficiente de aproveitamento).
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Estatísticas reais da camada ativa */}
            {selectedLayer && layerStats && selectedLayer.kind !== 'wms' && (
              <div className="border-t border-slate-200 pt-3 space-y-2 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Resumo Quantitativo — {selectedLayer.name}
                </h4>

                <div className="grid grid-cols-2 gap-1.5 rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800/60">
                  <span>Total de feições:</span>
                  <span className="text-right font-semibold">{layerStats.totalFeatures}</span>
                  <span>Polígonos / Linhas / Pontos:</span>
                  <span className="text-right">
                    {layerStats.polygons} / {layerStats.lines} / {layerStats.points}
                  </span>
                  {layerStats.isIsochroneAnalysis ? (
                    layerStats.geometryValid && layerStats.reachableUnionAreaM2 !== null ? (
                      <>
                        <span>Área total alcançável (união geométrica):</span>
                        <span className="text-right font-semibold text-teal-800 dark:text-teal-300">
                          {layerStats.reachableUnionAreaHa?.toFixed(2)} ha
                        </span>
                        <span className="text-slate-500">Em m² / km²:</span>
                        <span className="text-right text-[10px]">
                          {Math.round(layerStats.reachableUnionAreaM2).toLocaleString('pt-BR')} m² ·{' '}
                          {layerStats.reachableUnionAreaKm2?.toFixed(4)} km²
                        </span>
                      </>
                    ) : (
                      <div className="col-span-2 rounded border border-red-200 bg-red-50 p-2 text-[10px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                        Geometria de isócronas inválida ou não reparável — área omitida para evitar precisão enganosa.
                      </div>
                    )
                  ) : (
                    layerStats.totalAreaM2 > 0 && (
                      <>
                        <span>Área acumulada:</span>
                        <span className="text-right font-semibold">
                          {layerStats.totalAreaHa.toFixed(2)} ha
                        </span>
                      </>
                    )
                  )}
                  {layerStats.totalLengthM > 0 && (
                    <>
                      <span>Extensão total:</span>
                      <span className="text-right font-semibold">
                        {(layerStats.totalLengthM / 1000).toFixed(2)} km
                      </span>
                    </>
                  )}
                  {layerStats.maxHeightM !== null && (
                    <>
                      <span>Altura máx. / média:</span>
                      <span className="text-right">
                        {layerStats.maxHeightM} m / {layerStats.avgHeightM} m
                      </span>
                    </>
                  )}
                </div>

                {layerStats.isIsochroneAnalysis &&
                  layerStats.geometryValid &&
                  layerStats.reachBands.length > 0 && (
                    <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-2 text-[11px] dark:border-slate-700 dark:bg-slate-900">
                      <div className="font-semibold tracking-wide text-slate-800 dark:text-slate-100">
                        ÁREAS DE ALCANCE
                      </div>
                      <p className="text-[10px] text-slate-500 leading-relaxed">
                        Áreas cumulativas representam o total até o limite de tempo; faixas exclusivas isolam o ganho de cada intervalo sem dupla contagem.
                      </p>
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          A) Áreas cumulativas
                        </div>
                        {layerStats.reachBands.map((b) => (
                          <div
                            key={`cum-${b.contourMinutes}`}
                            className="flex items-center justify-between font-mono-tabular text-[10px] text-slate-700 dark:text-slate-200"
                          >
                            <span>{b.cumulativeLabel}</span>
                            <span>
                              {b.cumulativeAreaHa.toFixed(2)} ha ({Math.round(b.cumulativeAreaM2).toLocaleString('pt-BR')} m²)
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="space-y-1 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                        <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          B) Faixas exclusivas
                        </div>
                        {layerStats.reachBands.map((b) => (
                          <div
                            key={`exc-${b.contourMinutes}`}
                            className="flex items-center justify-between font-mono-tabular text-[10px] text-slate-700 dark:text-slate-200"
                          >
                            <span>{b.rangeLabel}</span>
                            <span>
                              {b.exclusiveAreaHa.toFixed(2)} ha ({Math.round(b.exclusiveAreaM2).toLocaleString('pt-BR')} m²)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                {/* Gráfico de barras limpo por categorias reais */}
                {layerStats.topCategories.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Distribuição por tipologia predominante
                    </div>
                    <div className="space-y-1.5">
                      {layerStats.topCategories.map((cat) => {
                        const maxCount = layerStats.topCategories[0]?.count || 1;
                        const pct = Math.round((cat.count / maxCount) * 100);
                        return (
                          <div key={cat.label} className="space-y-0.5 text-[11px]">
                            <div className="flex justify-between text-slate-700 dark:text-slate-300">
                              <span className="truncate">{cat.label}</span>
                              <span className="font-mono-tabular text-slate-500">{cat.count}</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full rounded-full bg-teal-600"
                                style={{width: `${pct}%`}}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ABA 3: ANÁLISE DA ÁREA DELIMITADA (FASE 2A) */}
        {activeTab === 'area' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 pb-2.5 dark:border-slate-800">
              <div className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
                ANÁLISE DA ÁREA
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Recorte geométrico e indicadores reais calculados sobre as camadas carregadas dentro do perímetro.
              </p>
            </div>

            {!studyAreaAnalysis ? (
              <div className="space-y-3 rounded-md border border-dashed border-slate-300 bg-slate-50 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-800/40">
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  Nenhuma Área de Estudo delimitada
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Delimite um perímetro no mapa utilizando círculo, retângulo ou polígono para calcular automaticamente os indicadores territoriais e urbanos.
                </p>
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <button
                    type="button"
                    aria-pressed={toolMode === 'draw-circle'}
                    onClick={() => onStartStudyAreaDraw('draw-circle')}
                    className={`flex flex-col items-center gap-1 rounded border py-2 text-[11px] font-medium transition-colors ${
                      toolMode === 'draw-circle'
                        ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    <Circle className="h-3.5 w-3.5" />
                    <span>Círculo</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={toolMode === 'draw-rectangle'}
                    onClick={() => onStartStudyAreaDraw('draw-rectangle')}
                    className={`flex flex-col items-center gap-1 rounded border py-2 text-[11px] font-medium transition-colors ${
                      toolMode === 'draw-rectangle'
                        ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>Retângulo</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={toolMode === 'draw-polygon'}
                    onClick={() => onStartStudyAreaDraw('draw-polygon')}
                    className={`flex flex-col items-center gap-1 rounded border py-2 text-[11px] font-medium transition-colors ${
                      toolMode === 'draw-polygon'
                        ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    <PenTool className="h-3.5 w-3.5" />
                    <span>Polígono</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Exportações rápidas da análise */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={onExportAnalysisCsv}
                    title="Exportar estatísticas em CSV"
                    className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-teal-50 hover:border-teal-500 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportClippedGeoJson}
                    title="Exportar feições recortadas em GeoJSON"
                    className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-teal-50 hover:border-teal-500 hover:text-teal-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                    <span>GeoJSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportAnalysisSvg}
                    title="Exportar diagrama e gráficos em SVG vetorial"
                    className="flex items-center justify-center gap-1 rounded bg-teal-700 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-teal-600 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span>SVG Vetor</span>
                  </button>
                </div>

                {/* Gerenciamento e substituição da Área de Estudo */}
                <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={onRemoveStudyArea}
                      title="Remove a geometria da Área de Estudo e sua análise estatística, preservando camadas carregadas e desenhos manuais"
                      className="flex w-full items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      <span>REMOVER ÁREA DE ESTUDO</span>
                    </button>
                    <button
                      type="button"
                      onClick={onRemoveStatisticalAnalysis}
                      title="Remove a análise estatística e também a geometria da Área de Estudo (círculo, retângulo ou polígono), sem apagar camadas carregadas"
                      className="flex w-full items-center justify-center gap-1.5 rounded border border-amber-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-amber-800 hover:bg-amber-50 dark:border-amber-900/50 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/30 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                      <span>Remover Análise Estatística</span>
                    </button>
                  </div>

                  <div className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-700">
                    <div className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      Substituir perímetro (preserva camadas carregadas):
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        aria-pressed={toolMode === 'draw-circle'}
                        onClick={() => onStartStudyAreaDraw('draw-circle')}
                        className={`flex items-center justify-center gap-1 rounded border py-1 text-[10px] font-medium transition-colors ${
                          toolMode === 'draw-circle'
                            ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                        }`}
                      >
                        <Circle className="h-3 w-3" />
                        <span>Círculo</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={toolMode === 'draw-rectangle'}
                        onClick={() => onStartStudyAreaDraw('draw-rectangle')}
                        className={`flex items-center justify-center gap-1 rounded border py-1 text-[10px] font-medium transition-colors ${
                          toolMode === 'draw-rectangle'
                            ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                        }`}
                      >
                        <Square className="h-3 w-3" />
                        <span>Retângulo</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={toolMode === 'draw-polygon'}
                        onClick={() => onStartStudyAreaDraw('draw-polygon')}
                        className={`flex items-center justify-center gap-1 rounded border py-1 text-[10px] font-medium transition-colors ${
                          toolMode === 'draw-polygon'
                            ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-300'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                        }`}
                      >
                        <PenTool className="h-3 w-3" />
                        <span>Polígono</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-[10px] leading-relaxed text-slate-500">
                    Remover Área de Estudo ou Análise Estatística limpa apenas o perímetro e os indicadores derivados. Para excluir uma camada temática use o ícone da camada; para reiniciar tudo use Limpar Projeto.
                  </p>
                </div>

                {studyAreaCoverage && studyAreaCoverage.status !== 'no-loaded-layers' && (
                  <div
                    className={`rounded-md border px-2.5 py-2 text-[11px] leading-relaxed ${
                      studyAreaCoverage.status === 'sufficient'
                        ? 'border-teal-200 bg-teal-50/80 text-teal-900 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-200'
                        : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                    }`}
                  >
                    {studyAreaCoverage.message}
                  </div>
                )}

                {/* 1. Resumo territorial */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <MapPin className="h-3.5 w-3.5 text-teal-600" />
                    <span>1. Resumo territorial</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-y-1 rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                    <span className="text-slate-600 dark:text-slate-400">Área total (m²):</span>
                    <span className="text-right font-semibold text-slate-900 dark:text-white">
                      {studyAreaAnalysis.territorialSummary.areaM2.toLocaleString('pt-BR', {
                        maximumFractionDigits: 1,
                      })}{' '}
                      m²
                    </span>
                    <span className="text-slate-600 dark:text-slate-400">Área (hectares):</span>
                    <span className="text-right font-semibold">
                      {studyAreaAnalysis.territorialSummary.areaHa.toFixed(4)} ha
                    </span>
                    <span className="text-slate-600 dark:text-slate-400">Área (km²):</span>
                    <span className="text-right">
                      {studyAreaAnalysis.territorialSummary.areaKm2.toFixed(5)} km²
                    </span>
                    <span className="text-slate-600 dark:text-slate-400">Perímetro:</span>
                    <span className="text-right">
                      {studyAreaAnalysis.territorialSummary.perimeterM.toLocaleString('pt-BR', {
                        maximumFractionDigits: 1,
                      })}{' '}
                      m
                    </span>
                    <span className="text-slate-600 dark:text-slate-400">Centroide:</span>
                    <span className="text-right text-[10px]">
                      {formatCoordinates(
                        studyAreaAnalysis.territorialSummary.centroid[0],
                        studyAreaAnalysis.territorialSummary.centroid[1],
                        crs,
                      )}
                    </span>
                    {studyCircleInfo && (
                      <>
                        <span className="text-slate-600 dark:text-slate-400">Raio do círculo:</span>
                        <span className="text-right font-semibold">
                          {Math.round(studyCircleInfo.radiusMeters).toLocaleString('pt-BR')} m
                        </span>
                      </>
                    )}
                  </div>

                  {studyCircleInfo && (
                    <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800/40">
                      <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-200">
                        Editar raio da área circular (m)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={10}
                          max={50000}
                          step={10}
                          aria-label="Raio da área circular (m)"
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
                          className="flex-1 rounded bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-700 dark:bg-teal-700 dark:hover:bg-teal-600 whitespace-nowrap"
                        >
                          Atualizar raio
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                {/* 2. Edificações */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Building2 className="h-3.5 w-3.5 text-teal-600" />
                      <span>2. Edificações</span>
                    </h4>
                    {studyAreaAnalysis.buildings.sourceUsedLabel && (
                      <span className="truncate text-[10px] text-slate-500">
                        {studyAreaAnalysis.buildings.sourceUsedLabel}
                      </span>
                    )}
                  </div>
                  {studyAreaAnalysis.buildings.status === 'no-data' ? (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">Sem dados</div>
                      <p className="mt-0.5 text-slate-500">{studyAreaAnalysis.buildings.note}</p>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                      <div className="grid grid-cols-2 gap-y-1 font-mono-tabular">
                        <span className="text-slate-600 dark:text-slate-400">Edificações recortadas:</span>
                        <span className="text-right font-semibold">{studyAreaAnalysis.buildings.count}</span>
                        <span className="text-slate-600 dark:text-slate-400">Soma das implantações:</span>
                        <span className="text-right">
                          {studyAreaAnalysis.buildings.footprintSumM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          m²
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">Projeção líquida (união):</span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.buildings.unionOccupiedM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          m²
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">Taxa de ocupação:</span>
                        <span className="text-right font-semibold text-teal-700 dark:text-teal-400">
                          {studyAreaAnalysis.buildings.occupancyPercent !== null
                            ? `${studyAreaAnalysis.buildings.occupancyPercent.toFixed(2)}%`
                            : 'Sem dados'}
                        </span>
                      </div>
                      {studyAreaAnalysis.buildings.occupancyPercent !== null && (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <div
                            className="h-full rounded-full bg-teal-600"
                            style={{
                              width: `${Math.min(100, studyAreaAnalysis.buildings.occupancyPercent)}%`,
                            }}
                          />
                        </div>
                      )}
                      <p className="text-[10px] text-slate-500">{studyAreaAnalysis.buildings.note}</p>
                    </div>
                  )}
                </section>

                {/* 3. Lotes e Quadras */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Grid2x2 className="h-3.5 w-3.5 text-teal-600" />
                      <span>3. Lotes e Quadras</span>
                    </h4>
                    {studyAreaAnalysis.parcels.sourceUsedLabel && (
                      <span className="truncate text-[10px] text-slate-500">
                        {studyAreaAnalysis.parcels.sourceUsedLabel}
                      </span>
                    )}
                  </div>
                  {studyAreaAnalysis.parcels.status === 'no-data' &&
                  studyAreaAnalysis.blocks.status === 'no-data' ? (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">Sem dados</div>
                      <p className="mt-0.5 text-slate-500">
                        Carregue as camadas oficiais Lotes ou Quadras da Prefeitura de Vitória para apurar a malha parcelária.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                      <div className="grid grid-cols-2 gap-y-1 font-mono-tabular">
                        <span className="text-slate-600 dark:text-slate-400">Lotes recortados:</span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.parcels.status === 'ok'
                            ? studyAreaAnalysis.parcels.count
                            : 'Sem dados'}
                        </span>
                        {studyAreaAnalysis.parcels.status === 'ok' && (
                          <>
                            <span className="text-slate-600 dark:text-slate-400">Área total de lotes:</span>
                            <span className="text-right">
                              {studyAreaAnalysis.parcels.totalAreaM2.toLocaleString('pt-BR', {
                                maximumFractionDigits: 1,
                              })}{' '}
                              m²
                            </span>
                            <span className="text-slate-600 dark:text-slate-400">Área média por lote:</span>
                            <span className="text-right">
                              {studyAreaAnalysis.parcels.avgAreaM2 !== null
                                ? `${studyAreaAnalysis.parcels.avgAreaM2.toLocaleString('pt-BR', {
                                    maximumFractionDigits: 1,
                                  })} m²`
                                : '—'}
                            </span>
                          </>
                        )}
                        <span className="text-slate-600 dark:text-slate-400">Quadras recortadas:</span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.blocks.status === 'ok'
                            ? studyAreaAnalysis.blocks.count
                            : 'Sem dados'}
                        </span>
                        {studyAreaAnalysis.blocks.status === 'ok' && (
                          <>
                            <span className="text-slate-600 dark:text-slate-400">Área total de quadras:</span>
                            <span className="text-right">
                              {studyAreaAnalysis.blocks.totalAreaM2.toLocaleString('pt-BR', {
                                maximumFractionDigits: 1,
                              })}{' '}
                              m²
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {studyAreaAnalysis.parcelZoning?.status === 'ok' && (
                    <div className="space-y-2 rounded-md border border-indigo-200 bg-indigo-50/40 p-2.5 text-[11px] dark:border-indigo-900/50 dark:bg-indigo-950/20">
                      <div className="flex items-center justify-between gap-2 font-semibold text-indigo-950 dark:text-indigo-200">
                        <span>Cruzamento Lotes × Zoneamento</span>
                        <span className="font-mono-tabular text-[10px]">
                          {studyAreaAnalysis.parcelZoning.totalLotsEvaluated} lotes
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-y-1 font-mono-tabular text-[10px]">
                        <span className="text-slate-600 dark:text-slate-400">Lotes com 1 zona:</span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.parcelZoning.lotsWithSingleZoneCount}
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">
                          Lotes com múltiplas zonas:
                        </span>
                        <span className="text-right font-semibold text-indigo-700 dark:text-indigo-300">
                          {studyAreaAnalysis.parcelZoning.lotsWithMultipleZonesCount}
                        </span>
                        {studyAreaAnalysis.parcelZoning.lotsWithoutZoningCount > 0 && (
                          <>
                            <span className="text-slate-600 dark:text-slate-400">
                              Lotes sem interseção:
                            </span>
                            <span className="text-right">
                              {studyAreaAnalysis.parcelZoning.lotsWithoutZoningCount}
                            </span>
                          </>
                        )}
                      </div>

                      {studyAreaAnalysis.parcelZoning.multiZoneLots.length > 0 && (
                        <div className="space-y-1.5 border-t border-indigo-200/70 pt-1.5 dark:border-indigo-900/50">
                          <div className="text-[10px] font-semibold text-indigo-900 dark:text-indigo-200">
                            Lotes em transição de zoneamento (múltiplas zonas):
                          </div>
                          {studyAreaAnalysis.parcelZoning.multiZoneLots.slice(0, 6).map((lot) => (
                            <div
                              key={lot.lotKey}
                              className="rounded border border-indigo-100 bg-white/80 p-1.5 text-[10px] dark:border-indigo-900/40 dark:bg-slate-900/60"
                            >
                              <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-100">
                                <span>{lot.lotLabel}</span>
                                <span className="font-mono-tabular">
                                  {lot.lotAreaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²
                                </span>
                              </div>
                              <div className="mt-1 space-y-0.5">
                                {lot.zones.map((z) => (
                                  <div
                                    key={z.sigla}
                                    className="flex items-center justify-between font-mono-tabular text-slate-600 dark:text-slate-300"
                                  >
                                    <span className="flex items-center gap-1 truncate">
                                      <span
                                        className="inline-block h-2 w-2 shrink-0 rounded-xs"
                                        style={{backgroundColor: z.color}}
                                      />
                                      <span className="truncate">{z.sigla}</span>
                                    </span>
                                    <span className="shrink-0">
                                      {z.areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m² ({z.percentOfLot.toFixed(1)}%)
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {studyAreaAnalysis.parcelZoning.note}
                      </p>
                    </div>
                  )}
                </section>

                {/* 4. Uso do solo */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Layers className="h-3.5 w-3.5 text-teal-600" />
                      <span>4. Uso do solo e Zoneamento</span>
                    </h4>
                    {studyAreaAnalysis.landUse.sourceUsedLabel && (
                      <span className="truncate text-[10px] text-slate-500">
                        {studyAreaAnalysis.landUse.sourceUsedLabel}
                      </span>
                    )}
                  </div>
                  {studyAreaAnalysis.landUse.status === 'no-data' ? (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">Sem dados</div>
                      <p className="mt-0.5 text-slate-500">{studyAreaAnalysis.landUse.note}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {studyAreaAnalysis.landUse.categories.map((cat) => (
                        <div key={cat.key} className="space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-slate-700 dark:text-slate-200">
                              {cat.label}
                            </span>
                            <span className="shrink-0 font-mono-tabular text-slate-600 dark:text-slate-300">
                              {(cat.areaM2 ?? 0).toLocaleString('pt-BR', {maximumFractionDigits: 0})}{' '}
                              m² ({cat.percent ?? 0}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, cat.percent ?? 0)}%`,
                                backgroundColor: cat.color,
                              }}
                            />
                          </div>
                        </div>
                      ))}

                      <div className="rounded bg-slate-50 p-2 text-[10px] text-slate-600 dark:bg-slate-800/50 dark:text-slate-300">
                        <div className="flex justify-between font-mono-tabular">
                          <span>Sem classificação nos dados:</span>
                          <span className="font-semibold">
                            {studyAreaAnalysis.landUse.unclassifiedAreaM2.toLocaleString('pt-BR', {
                              maximumFractionDigits: 0,
                            })}{' '}
                            m²
                          </span>
                        </div>
                        <p className="mt-1 text-slate-500">{studyAreaAnalysis.landUse.note}</p>
                      </div>
                    </div>
                  )}

                  {studyAreaAnalysis.zoning && studyAreaAnalysis.zoning.status === 'ok' && (
                    <div className="mt-2 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                      <div className="flex items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-100">
                        <span>Zoneamento Urbanístico — PDU 2018</span>
                        <span className="font-mono-tabular text-[10px] text-teal-700 dark:text-teal-300">
                          {studyAreaAnalysis.zoning.distinctZonesCount} zona(s)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-y-1 font-mono-tabular text-[10px]">
                        <span className="text-slate-600 dark:text-slate-400">
                          Área coberta (união):
                        </span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.zoning.coveredAreaM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 0,
                          })}{' '}
                          m² ({studyAreaAnalysis.zoning.coveredAreaHa.toFixed(2)} ha ·{' '}
                          {studyAreaAnalysis.zoning.coveredPercent.toFixed(1)}%)
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">
                          Sem cobertura válida:
                        </span>
                        <span className="text-right">
                          {studyAreaAnalysis.zoning.uncoveredAreaM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 0,
                          })}{' '}
                          m² ({studyAreaAnalysis.zoning.uncoveredAreaHa.toFixed(2)} ha ·{' '}
                          {studyAreaAnalysis.zoning.uncoveredPercent.toFixed(1)}%)
                        </span>
                      </div>

                      {studyAreaAnalysis.zoning.zones.length > 0 && (
                        <div className="space-y-1.5 border-t border-slate-200 pt-1.5 dark:border-slate-700">
                          {studyAreaAnalysis.zoning.zones.map((z) => (
                            <div key={z.sigla} className="space-y-0.5 text-[10px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-1.5 text-slate-700 dark:text-slate-200">
                                  <span
                                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-xs border border-black/15"
                                    style={{backgroundColor: z.color}}
                                  />
                                  <span className="truncate font-semibold">{z.sigla}</span>
                                  {z.nome && (
                                    <span className="truncate text-slate-500">· {z.nome}</span>
                                  )}
                                </span>
                                <span className="shrink-0 font-mono-tabular text-slate-700 dark:text-slate-300">
                                  {z.areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 0})}{' '}
                                  m² ({z.areaHa.toFixed(2)} ha · {z.percent.toFixed(1)}%)
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {studyAreaAnalysis.zoning.hasOverlaps && (
                        <div className="rounded border border-amber-200 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                          Sobreposição detectada ({studyAreaAnalysis.zoning.overlapPairCount} par(es),{' '}
                          {studyAreaAnalysis.zoning.overlapAreaM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          m²)
                          {studyAreaAnalysis.zoning.overlappingZones.length > 0
                            ? `: ${studyAreaAnalysis.zoning.overlappingZones.join('; ')}`
                            : ''}
                          . Total coberto apurado por união geométrica.
                        </div>
                      )}

                      <div className="rounded border border-slate-200 bg-white/80 p-1.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300">
                        {studyAreaAnalysis.zoning.yearsDetected.length > 0 && (
                          <div className="font-mono-tabular">
                            Anos encontrados no campo "ano":{' '}
                            <strong>{studyAreaAnalysis.zoning.yearsDetected.join(', ')}</strong>
                          </div>
                        )}
                        <p className="mt-0.5 text-slate-500">
                          {studyAreaAnalysis.zoning.serviceDescriptionNote}
                        </p>
                      </div>
                    </div>
                  )}
                </section>

                {/* 5. Vegetação */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Trees className="h-3.5 w-3.5 text-teal-600" />
                      <span>5. Vegetação e Arborização</span>
                    </h4>
                    {studyAreaAnalysis.vegetation.sourceUsedLabel && (
                      <span className="truncate text-[10px] text-slate-500">
                        {studyAreaAnalysis.vegetation.sourceUsedLabel}
                      </span>
                    )}
                  </div>
                  {studyAreaAnalysis.vegetation.status === 'no-data' ? (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">Sem dados</div>
                      <p className="mt-0.5 text-slate-500">{studyAreaAnalysis.vegetation.note}</p>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                      <div className="grid grid-cols-2 gap-y-1 font-mono-tabular">
                        <span className="text-slate-600 dark:text-slate-400">Cobertura verde:</span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.vegetation.greenAreaM2.toLocaleString('pt-BR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          m²
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">Percentual verde:</span>
                        <span className="text-right font-semibold text-emerald-700 dark:text-emerald-400">
                          {studyAreaAnalysis.vegetation.greenCoveragePercent !== null
                            ? `${studyAreaAnalysis.vegetation.greenCoveragePercent.toFixed(2)}%`
                            : 'Sem dados'}
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">Árvores pontuais:</span>
                        <span className="text-right">{studyAreaAnalysis.vegetation.treePointCount}</span>
                      </div>
                      {studyAreaAnalysis.vegetation.greenCoveragePercent !== null && (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                          <div
                            className="h-full rounded-full bg-emerald-600"
                            style={{
                              width: `${Math.min(100, studyAreaAnalysis.vegetation.greenCoveragePercent)}%`,
                            }}
                          />
                        </div>
                      )}
                      <p className="text-[10px] text-slate-500">{studyAreaAnalysis.vegetation.note}</p>
                    </div>
                  )}
                </section>

                {/* 6. Mobilidade e vias */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Route className="h-3.5 w-3.5 text-teal-600" />
                      <span>6. Mobilidade e vias</span>
                    </h4>
                    {studyAreaAnalysis.mobility.sourceUsedLabel && (
                      <span className="truncate text-[10px] text-slate-500">
                        {studyAreaAnalysis.mobility.sourceUsedLabel}
                      </span>
                    )}
                  </div>
                  {studyAreaAnalysis.mobility.status === 'no-data' ? (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">Sem dados</div>
                      <p className="mt-0.5 text-slate-500">{studyAreaAnalysis.mobility.note}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-y-1 rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                        <span className="text-slate-600 dark:text-slate-400">Extensão viária total:</span>
                        <span className="text-right font-semibold">
                          {studyAreaAnalysis.mobility.totalLengthM.toLocaleString('pt-BR', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          m ({studyAreaAnalysis.mobility.totalLengthKm.toFixed(2)} km)
                        </span>
                        <span className="text-slate-600 dark:text-slate-400">Segmentos recortados:</span>
                        <span className="text-right">{studyAreaAnalysis.mobility.roadSegmentCount}</span>
                      </div>

                      {studyAreaAnalysis.mobility.byClass.map((rd) => (
                        <div key={rd.key} className="space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-slate-700 dark:text-slate-200">
                              {rd.label}
                            </span>
                            <span className="shrink-0 font-mono-tabular text-slate-600 dark:text-slate-300">
                              {(rd.lengthM ?? 0).toLocaleString('pt-BR', {maximumFractionDigits: 0})}{' '}
                              m ({rd.percent ?? 0}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, rd.percent ?? 0)}%`,
                                backgroundColor: rd.color,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 7. Equipamentos públicos */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Landmark className="h-3.5 w-3.5 text-teal-600" />
                      <span>7. Equipamentos públicos</span>
                    </h4>
                    {studyAreaAnalysis.amenities.sourceUsedLabel && (
                      <span className="truncate text-[10px] text-slate-500">
                        {studyAreaAnalysis.amenities.sourceUsedLabel}
                      </span>
                    )}
                  </div>
                  {studyAreaAnalysis.amenities.status === 'no-data' ? (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">Sem dados</div>
                      <p className="mt-0.5 text-slate-500">{studyAreaAnalysis.amenities.note}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                        <span className="text-slate-600 dark:text-slate-400">Total na área:</span>
                        <span className="font-semibold">
                          {studyAreaAnalysis.amenities.totalCount} unid.
                        </span>
                      </div>

                      {studyAreaAnalysis.amenities.byCategory.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          Nenhum equipamento encontrado dentro ou sobre a fronteira da área delimitada.
                        </p>
                      ) : (
                        studyAreaAnalysis.amenities.byCategory.map((am) => (
                          <div key={am.key} className="space-y-0.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-slate-700 dark:text-slate-200">
                                {am.label}
                              </span>
                              <span className="shrink-0 font-mono-tabular text-slate-600 dark:text-slate-300">
                                {am.count} ({am.percent ?? 0}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.min(100, am.percent ?? 0)}%`,
                                  backgroundColor: am.color,
                                }}
                              />
                            </div>
                          </div>
                        ))
                      )}
                      <p className="text-[10px] text-slate-500">{studyAreaAnalysis.amenities.note}</p>
                    </div>
                  )}
                </section>

                {/* 8. Comparativo por Fonte (PMV vs OSM vs Local) */}
                {studyAreaAnalysis.bySource.length > 0 && (
                  <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <Scale className="h-3.5 w-3.5 text-teal-600" />
                      <span>Comparativo por Fonte</span>
                    </h4>
                    <p className="text-[10px] text-slate-500">
                      Indicadores apurados separadamente por provedor para evitar soma duplicada no consolidado.
                    </p>
                    <div className="space-y-1.5">
                      {studyAreaAnalysis.bySource.map((srcSum) => (
                        <div
                          key={srcSum.sourceOrigin}
                          className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] dark:border-slate-700 dark:bg-slate-800/40"
                        >
                          <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-100">
                            <span>{srcSum.sourceLabel}</span>
                            <span className="font-mono-tabular text-[10px] font-normal text-slate-500">
                              {srcSum.layerCount} camadas
                            </span>
                          </div>
                          <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-300">
                            <span>Edificações:</span>
                            <span className="text-right">
                              {srcSum.buildingsCount}
                              {srcSum.buildingsOccupancyPct !== null
                                ? ` (${srcSum.buildingsOccupancyPct.toFixed(1)}%)`
                                : ''}
                            </span>
                            <span>Árvores / Verde:</span>
                            <span className="text-right">
                              {srcSum.treeCount} árv. ·{' '}
                              {srcSum.greenCoveragePct !== null
                                ? `${srcSum.greenCoveragePct.toFixed(1)}%`
                                : '0%'}
                            </span>
                            <span>Vias / Equip.:</span>
                            <span className="text-right">
                              {(srcSum.roadLengthM / 1000).toFixed(2)} km · {srcSum.amenitiesCount} eq.
                            </span>
                            {(srcSum.parcelsCount > 0 || srcSum.landUseCategoriesCount > 0) && (
                              <>
                                <span>Lotes / Uso:</span>
                                <span className="text-right">
                                  {srcSum.parcelsCount} lotes · {srcSum.landUseCategoriesCount} classes
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* 9. Prioridade por Categoria */}
                <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Prioridade de Fontes no Consolidado
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                    {(
                      [
                        {key: 'buildings', label: 'Edificações'},
                        {key: 'vegetation', label: 'Arborização / Verde'},
                        {key: 'roads', label: 'Sistema viário'},
                        {key: 'landuse', label: 'Uso do solo / Zoneamento'},
                        {key: 'parcels', label: 'Lotes'},
                      ] as const
                    ).map((item) => (
                      <label key={item.key} className="flex items-center justify-between gap-2">
                        <span className="text-slate-600 dark:text-slate-400">{item.label}</span>
                        <select
                          value={sourcePriorities[item.key]}
                          onChange={(e) =>
                            onChangeSourcePriorities({
                              ...sourcePriorities,
                              [item.key]: e.target.value as SourcePriorityMode,
                            })
                          }
                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] dark:border-slate-700 dark:bg-slate-800"
                        >
                          <option value="pmv-first">PMV prioritária</option>
                          <option value="osm-first">OSM prioritário</option>
                          <option value="pmv-only">Somente PMV</option>
                          <option value="osm-only">Somente OSM</option>
                        </select>
                      </label>
                    ))}

                    <label className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-400">Equipamentos</span>
                      <select
                        value={sourcePriorities.amenities}
                        onChange={(e) =>
                          onChangeSourcePriorities({
                            ...sourcePriorities,
                            amenities: e.target.value as AnalysisSourcePriorities['amenities'],
                          })
                        }
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="pmv-complement-osm">PMV + OSM sem duplicar</option>
                        <option value="pmv-first">PMV prioritária</option>
                        <option value="osm-first">OSM prioritário</option>
                        <option value="pmv-only">Somente PMV</option>
                        <option value="osm-only">Somente OSM</option>
                      </select>
                    </label>
                  </div>
                </section>

                {/* Rastreabilidade de Fontes e Data de Consulta */}
                <section className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Origem dos Dados Analisados
                  </div>
                  {studyAreaAnalysis.sourcesTrace.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Nenhuma camada temática visível com feições carregadas. Carregue dados da Prefeitura de Vitória, OSM ou importe vetores para enriquecer a análise.
                    </p>
                  ) : (
                    <div className="space-y-1 text-[10px] text-slate-500">
                      {studyAreaAnalysis.sourcesTrace.map((src) => (
                        <div
                          key={src.layerId}
                          className="rounded border border-slate-100 bg-slate-50 px-2 py-1 dark:border-slate-800 dark:bg-slate-800/40"
                        >
                          <div className="flex justify-between font-medium text-slate-700 dark:text-slate-200">
                            <span className="truncate">{src.layerName}</span>
                            <span className="font-mono-tabular shrink-0">
                              {src.clippedFeatureCount} rec.
                            </span>
                          </div>
                          <div className="truncate">
                            {getSourceOriginLabel(src.sourceOrigin)} · {src.sourceName} ·{' '}
                            {src.loadedAt
                              ? new Date(src.loadedAt).toLocaleString('pt-BR')
                              : 'Data não informada'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        )}
        {/* ABA 4: ACESSIBILIDADE TERRITORIAL */}
        {activeTab === 'accessibility' && (
          <AccessibilityPanel
            analysis={accessibilityAnalysis}
            loading={accessibilityLoading}
            progress={accessibilityProgress}
            error={accessibilityError}
            hasIsochrones={hasIsochrones}
            isochroneResult={isochroneResult}
            isochroneComparison={isochroneComparison}
            selectedCategories={accessibilitySelectedCategories}
            onChangeSelectedCategories={onChangeAccessibilityCategories}
            criterion={accessibilityCriterion}
            onChangeCriterion={onChangeAccessibilityCriterion}
            activeInterval={accessibilityActiveInterval}
            onChangeActiveInterval={onChangeAccessibilityActiveInterval}
            activeSpeed={accessibilityActiveSpeed}
            onChangeActiveSpeed={onChangeAccessibilityActiveSpeed}
            highlightCategory={accessibilityHighlightCategory}
            onShowEquipmentsOnMap={onShowAccessibilityEquipmentsOnMap}
            onHideEquipmentsOnMap={onHideAccessibilityEquipmentsOnMap}
            onRunAnalysis={onRunAccessibilityAnalysis}
            onCancelAnalysis={onCancelAccessibilityAnalysis}
            onRemoveAnalysis={onRemoveAccessibilityAnalysis}
            onInspectEquipment={onInspectAccessibilityEquipment}
            onExportCsv={onExportAccessibilityCsv}
            onExportGeoJson={onExportAccessibilityGeoJson}
            onExportSvg={onExportAccessibilitySvg}
            onExportPng={onExportAccessibilityPng}
            crs={crs}
            isochroneVizMode={isochroneVizMode}
            onChangeIsochroneVizMode={onChangeIsochroneVizMode}
          />
        )}

        {/* ABA 5: TERRENO 3D REAL E PERFIL TOPOGRÁFICO */}
        {activeTab === 'terrain' && (
          <TopographicProfilePanel
            terrainSettings={terrainSettings}
            activeDemSource={activeDemSource}
            terrainDiagnostics={terrainDiagnostics}
            toolMode={toolMode}
            crs={crs}
            elevationSample={elevationSample}
            profile={topographicProfile}
            profileLoading={profileLoading}
            profileProgressPct={profileProgressPct}
            profileError={profileError}
            profileSampleIntervalMeters={profileSampleIntervalMeters}
            profileHoverSample={profileHoverSample}
            profileSelectedSample={profileSelectedSample}
            onUpdateTerrainSettings={onUpdateTerrainSettings}
            onActivateTerrain3D={onActivateTerrain3D}
            onDeactivateTerrain3D={onDeactivateTerrain3D}
            onFocusFonteGrande={onFocusFonteGrande}
            onStartElevationQuery={onStartElevationQuery}
            onQueryElevationGlobalFallback={onQueryElevationGlobalFallback}
            onStartDrawProfile={onStartDrawProfile}
            onRemoveProfile={onRemoveProfile}
            onChangeSampleInterval={onChangeSampleInterval}
            onRecalculateProfile={onRecalculateProfile}
            onHoverProfileSample={onHoverProfileSample}
            onSelectProfileSample={onSelectProfileSample}
            onExportCsv={onExportProfileCsv}
            onExportGeoJson={onExportProfileGeoJson}
            onExportSvg={onExportProfileSvg}
            onExportPng={onExportProfilePng}
            onExportReport={onExportProfileReport}
            diagnostics3dSlot={diagnostics3dSlot}
          />
        )}

        {/* ABA 6: ANÁLISE SOLAR E SOMBRAS */}
        {activeTab === 'solar' && (
          <SolarAnalysisPanel
            solarSettings={solarSettings}
            solarPosition={effectiveSolarPosition}
            referencePoint={solarReferencePoint}
            buildingStats={solarBuildingStats}
            preparedMetrics={effectivePreparedMetrics}
            activeDemSource={activeDemSource}
            viewMode={viewMode}
            shadowDiagnostics={solarShadowDiagnostics}
            onUpdateSolarSettings={onUpdateSolarSettings}
            onActivateSolar={onActivateSolar}
            onDeactivateSolar={onDeactivateSolar}
            onSelectExplodedSolarMode={onSelectExplodedSolarMode}
            onExportPng={onExportSolarPng}
            onExportCsv={onExportSolarCsv}
            onExportSvg={onExportSolarSvg}
          />
        )}

        {/* ABA 7: VISIBILIDADE, LINHA DE VISADA E VIEWSHED */}
        {activeTab === 'visibility' && (
          <VisibilityPanel
            visibilitySettings={visibilitySettings}
            activeDemSource={activeDemSource}
            toolMode={toolMode}
            crs={crs}
            losResult={losResult}
            losHoverSample={losHoverSample}
            viewshedResult={viewshedResult}
            intervisibilityResult={intervisibilityResult}
            loading={visibilityLoading}
            progressStage={visibilityProgressStage}
            progressPct={visibilityProgressPct}
            error={visibilityError}
            onUpdateVisibilitySettings={onUpdateVisibilitySettings}
            onToolModeChange={onToolModeChange}
            onRunLineOfSight={onRunLineOfSight}
            onRunViewshed={onRunViewshed}
            onRunIntervisibility={onRunIntervisibility}
            onCancelComputation={onCancelVisibility}
            onHoverLosSample={onHoverLosSample}
            onRemoveLos={onRemoveVisibilityLos}
            onRemoveViewshed={onRemoveVisibilityViewshed}
            onRemoveAllVisibility={onRemoveAllVisibility}
            onExportGeoJson={onExportVisibilityGeoJson}
            onExportCsv={onExportVisibilityCsv}
            onExportLosSvg={onExportVisibilityLosSvg}
            onExportPng={onExportVisibilityPng}
            onPrepareGdalGeoTiffInfo={onPrepareGdalGeoTiffInfo}
          />
        )}

        {/* ABA 8: INTELIGÊNCIA DEMOGRÁFICA E TERRITORIAL — CENSO IBGE 2022 */}
        {activeTab === 'demography' && (
          <DemographyPanel
            neighborhoods={demographyNeighborhoods}
            tracts={demographyTracts}
            correspondences={demographyCorrespondences}
            neighborhoodIndicators={demographyNeighborhoodIndicators}
            auditSummary={demographyAuditSummary}
            ibgeBenchmark={demographyIbgeBenchmark}
            datasetMetadata={demographyDatasetMetadata}
            neighborhoodSourceLabel={demographyNeighborhoodSourceLabel}
            tractSourceLabel={demographyTractSourceLabel}
            tabularSourceLabel={demographyTabularSourceLabel}
            warnings={demographyWarnings}
            loading={demographyLoading}
            progress={demographyProgress}
            error={demographyError}
            activeMode={demographyMode}
            onChangeMode={onChangeDemographyMode}
            thematicConfig={demographyThematicConfig}
            onUpdateThematicConfig={onUpdateDemographyThematicConfig}
            classification={demographyClassification}
            selectedNeighborhoodId={selectedDemographyNeighborhoodId}
            onSelectNeighborhood={onSelectDemographyNeighborhood}
            compareNeighborhoodIds={compareNeighborhoodIds}
            onToggleCompareNeighborhood={onToggleCompareNeighborhood}
            onClearCompareNeighborhoods={onClearCompareNeighborhoods}
            comparisonResult={neighborhoodComparisonResult}
            filterTractsByNeighborhoodId={filterTractsByNeighborhoodId}
            onChangeFilterTractsByNeighborhood={onChangeFilterTractsByNeighborhood}
            studyAreaDemography={studyAreaDemography}
            hasStudyArea={hasStudyArea ?? Boolean(studyAreaAnalysis)}
            isochroneDemography={isochroneDemography}
            hasIsochrones={hasIsochrones}
            availableProjectNeighborhoodLayers={availableProjectNeighborhoodLayers}
            onLoadOfficialVitoriaAndBenchmark={onLoadOfficialVitoriaAndBenchmark}
            onSyncLiveRemoteTracts={onSyncLiveRemoteTracts}
            onUseProjectNeighborhoodLayer={onUseProjectNeighborhoodLayer}
            onImportTractsGeometryFile={onImportTractsGeometryFile}
            onImportTractsTabularFile={onImportTractsTabularFile}
            onLoadTractsFromUrl={onLoadTractsFromUrl}
            onCancelLoading={onCancelDemographyLoading}
            onClearDemographyData={onClearDemographyData}
            onLocateNeighborhood={onLocateNeighborhood}
            onSetNeighborhoodAsStudyArea={onSetNeighborhoodAsStudyArea}
            onViewNeighborhoodTracts={onViewNeighborhoodTracts}
            onExportCsv={onExportDemographyCsv}
            onExportJson={onExportDemographyJson}
            auditFilterMode={demographyAuditFilterMode}
            onChangeAuditFilterMode={onChangeDemographyAuditFilterMode}
            onLocateTract={onLocateCensusTract}
            onExportAuditCsv={onExportDemographyAuditCsv}
            onExportAuditJson={onExportDemographyAuditJson}
          />
        )}

        {/* ABA 9: CAPACIDADE URBANÍSTICA E POTENCIAL CONSTRUTIVO (FASE 9.2) */}
        {activeTab === 'urban-capacity' &&
          urbanNormativeTable &&
          urbanSimulationTable &&
          urbanThematicConfig && (
            <UrbanCapacityPanel
              activeSubTab={urbanActiveSubTab}
              onChangeSubTab={onChangeUrbanActiveSubTab}
              scopeLoadedCount={urbanScopeLoadedCount}
              scopeLabel={urbanScopeLabel}
              loading={urbanLoading}
              progress={urbanProgress}
              error={urbanError}
              hasStudyArea={hasStudyArea ?? Boolean(studyAreaAnalysis)}
              onLoadPmvScope={onLoadPmvUrbanScope}
              onCancelLoad={onCancelUrbanLoad}
              parameterMode={urbanParameterMode}
              onChangeParameterMode={onChangeUrbanParameterMode}
              normativeTable={urbanNormativeTable}
              simulationTable={urbanSimulationTable}
              onImportParamsFile={onImportUrbanParamsFile}
              onUpdateSimulationZone={onUpdateUrbanSimulationZone}
              analysisResult={urbanAnalysisResult}
              studyAreaCapacity={urbanStudyAreaCapacity}
              onCalculate={onRunUrbanCalculation}
              calculating={urbanCalculating}
              selectedLotId={selectedUrbanLotId}
              onLocateLot={onLocateUrbanLot}
              onAnalyzeLotTerrain={onAnalyzeUrbanLotTerrain}
              onSimulateLotEnvelope={onSimulateUrbanLotEnvelope}
              highlightedLotZonesId={highlightedUrbanLotZonesId}
              onHighlightLotZones={onHighlightUrbanLotZones}
              scenarios={urbanScenarios}
              onSaveScenario={onSaveUrbanScenario}
              onDeleteScenario={onDeleteUrbanScenario}
              thematicConfig={urbanThematicConfig}
              onUpdateThematicConfig={onUpdateUrbanThematicConfig}
              classification={urbanClassification}
              publicBuildingSource={urbanPublicBuildingSource}
              institutionalBuildingSource={urbanInstitutionalBuildingSource}
              activeBuildingSourceType={urbanActiveBuildingSourceType}
              onSelectActiveBuildingSource={onSelectUrbanActiveBuildingSource}
              onImportInstitutionalFile={onImportInstitutionalBuildingsFile}
              onUpdateBuildingMapping={onUpdateBuildingMapping}
              onRemoveInstitutionalData={onRemoveInstitutionalBuildingData}
              enterpriseConfig={urbanEnterpriseConfig}
              enterpriseValidationMessage={urbanEnterpriseValidationMessage}
              enterpriseValidationOk={urbanEnterpriseValidationOk}
              onUpdateEnterpriseConfig={onUpdateUrbanEnterpriseConfig}
              onValidateEnterpriseConfig={onValidateUrbanEnterpriseConfig}
              bdgisConnectorState={bdgisConnectorState}
              bdgisSqlBuildingSource={bdgisSqlBuildingSource}
              onConnectBdgisWindows={onConnectBdgisWindows}
              onDisconnectBdgis={onDisconnectBdgis}
              onSelectBdgisLayer={onSelectBdgisLayer}
              onQueryBdgisBuildings={onQueryBdgisBuildings}
              onUpdateBdgisSqlMapping={onUpdateBdgisSqlMapping}
              normativeMatrix={urbanNormativeMatrix}
              matrixAuditReport={urbanMatrixAuditReport}
              matrixComparison={urbanMatrixComparison}
              pendingMatrixReview={urbanPendingMatrixReview}
              selectedUseCategory={urbanSelectedUseCategory}
              onChangeUseCategory={onChangeUrbanUseCategory}
              selectedRoadHierarchy={urbanSelectedRoadHierarchy}
              onChangeRoadHierarchy={onChangeUrbanRoadHierarchy}
              normativeReferenceDate={urbanNormativeReferenceDate}
              onChangeNormativeReferenceDate={onChangeUrbanNormativeReferenceDate}
              onImportNormativeMatrixFile={onImportNormativeMatrixFile}
              onApprovePendingMatrix={onApprovePendingMatrix}
              onDiscardPendingMatrix={onDiscardPendingMatrix}
              onExportNormativeMatrixJson={onExportNormativeMatrixJson}
              onExportNormativeAuditJson={onExportNormativeAuditJson}
              onExportNormativeCsvTemplate={onExportNormativeCsvTemplate}
              annex15Table={urbanAnnex15Table}
              annex15AuditReport={urbanAnnex15AuditReport}
              annex15Comparison={urbanAnnex15Comparison}
              pendingAnnex15Review={urbanPendingAnnex15Review}
              consideredHeightM={urbanConsideredHeightM}
              onChangeConsideredHeightM={onChangeUrbanConsideredHeightM}
              annex15Over90mPolicy={urbanAnnex15Over90mPolicy}
              onChangeAnnex15Over90mPolicy={onChangeUrbanAnnex15Over90mPolicy}
              onImportAnnex15File={onImportAnnex15File}
              onApprovePendingAnnex15={onApprovePendingAnnex15}
              onDiscardPendingAnnex15={onDiscardPendingAnnex15}
              onExportAnnex15Json={onExportAnnex15Json}
              onExportAnnex15Csv={onExportAnnex15Csv}
              onExportAnnex15CsvTemplate={onExportAnnex15CsvTemplate}
              onExportAnnex15AuditJson={onExportAnnex15AuditJson}
              onLoadBundledPhase923Reviews={onLoadBundledPhase923Reviews}
              annex9Consolidation={urbanAnnex9Consolidation}
              onImportAnnex9Table01File={onImportAnnex9Table01File}
              onImportAnnex9Table02File={onImportAnnex9Table02File}
              onLoadBundledPhase924Annex9={onLoadBundledPhase924Annex9}
              onExportAnnex9ConsolidationJson={onExportAnnex9ConsolidationJson}
              matrixLinkAudit={urbanMatrixLinkAudit}
              calcCoverageReport={urbanCalcCoverageReport}
              lotUseScenario={urbanLotUseScenario}
              onChangeLotUseScenario={onChangeUrbanLotUseScenario}
              selectedLotPreliminarySim={urbanSelectedLotPreliminarySim}
              envelopeSelectedLot={envelopeSelectedLot}
              envelopeParams={envelopeParams}
              onUpdateEnvelopeParams={onUpdateEnvelopeParams}
              envelopeResult={envelopeResult}
              envelopeVisible={envelopeVisible}
              onToggleEnvelopeVisible={onToggleEnvelopeVisible}
              pickingEnvelopeFrontEdge={pickingEnvelopeFrontEdge}
              onTogglePickingEnvelopeFrontEdge={onTogglePickingEnvelopeFrontEdge}
              onToggleEnvelopeFrontEdgeIndex={onToggleEnvelopeFrontEdgeIndex}
              onFocusEnvelopeCameraPreset={onFocusEnvelopeCameraPreset}
              envelopeScenarios={envelopeScenarios}
              onSaveEnvelopeScenario={onSaveEnvelopeScenario}
              onDeleteEnvelopeScenario={onDeleteEnvelopeScenario}
              onExportEnvelopeJson={onExportEnvelopeJson}
              onExportEnvelopeCsv={onExportEnvelopeCsv}
              onExportEnvelopeGlb={onExportEnvelopeGlb}
              onExportEnvelopePng={onExportEnvelopePng}
              exportingEnvelopeGlb={exportingEnvelopeGlb}
              envelopeExportStatusMessage={envelopeExportStatusMessage}
              lotMdtStats={lotMdtStats}
              nativeZonalStats={nativeZonalStats}
              nativeZonalLoading={nativeZonalLoading}
              nativeZonalProgress={nativeZonalProgress}
              nativeZonalError={nativeZonalError}
              allowResampledZonalApprox={allowResampledZonalApprox}
              onToggleAllowResampledZonalApprox={onToggleAllowResampledZonalApprox}
              onCancelNativeZonal={onCancelNativeZonal}
              onReattachNativeMdtFile={onReattachNativeMdtFile}
              nativeTransectProfile={nativeTransectProfile}
              nativeTransectLoading={nativeTransectLoading}
              onGenerateLotTransect={onGenerateLotTransect}
              onExportTransectCsv={onExportTransectCsv}
              onExportTransectGeoJson={onExportTransectGeoJson}
              setbackAuditActive={setbackAuditActive}
              onToggleSetbackAuditActive={onToggleSetbackAuditActive}
              setbackAuditVisible={setbackAuditVisible}
              onToggleSetbackAuditVisible={onToggleSetbackAuditVisible}
              setbackAuditResult={setbackAuditResult}
              selectedSetbackAuditEdgeIndex={selectedSetbackAuditEdgeIndex}
              onSelectSetbackAuditEdge={onSelectSetbackAuditEdge}
              setbackAuditLabelMode={setbackAuditLabelMode}
              onChangeSetbackAuditLabelMode={onChangeSetbackAuditLabelMode}
              onExportSetbackAuditCsv={onExportSetbackAuditCsv}
              onExportSetbackAuditJson={onExportSetbackAuditJson}
              onExportSetbackAuditGeoJson={onExportSetbackAuditGeoJson}
              platformDomainKind={platformDomainKind}
              onChangePlatformDomainKind={onChangePlatformDomainKind}
              platformHasCustomPolygon={platformHasCustomPolygon}
              onUseStudyPolygonAsPlatformCustom={onUseStudyPolygonAsPlatformCustom}
              platformElevationMode={platformElevationMode}
              onChangePlatformElevationMode={onChangePlatformElevationMode}
              platformManualElevationM={platformManualElevationM}
              onChangePlatformManualElevationM={onChangePlatformManualElevationM}
              platformIntegrationMethod={platformIntegrationMethod}
              onChangePlatformIntegrationMethod={onChangePlatformIntegrationMethod}
              platformAllowResampledApprox={platformAllowResampledApprox}
              onTogglePlatformAllowResampledApprox={onTogglePlatformAllowResampledApprox}
              platformHasMdtDataset={platformHasMdtDataset}
              platformHasNativeHandle={platformHasNativeHandle}
              platformCutFillLoading={platformCutFillLoading}
              platformCutFillProgress={platformCutFillProgress}
              platformCutFillError={platformCutFillError}
              onCancelPlatformCutFill={onCancelPlatformCutFill}
              onComputePlatformCutFill={onComputePlatformCutFill}
              platformCutFillResult={platformCutFillResult}
              platformGeotechParams={platformGeotechParams}
              onUpdatePlatformGeotechParams={onUpdatePlatformGeotechParams}
              platformLayerVisibility={platformLayerVisibility}
              onUpdatePlatformLayerVisibility={onUpdatePlatformLayerVisibility}
              platformComparisonProfile={platformComparisonProfile}
              platformComparisonProfileLoading={platformComparisonProfileLoading}
              onGeneratePlatformComparisonProfile={onGeneratePlatformComparisonProfile}
              onExportPlatformProfileCsv={onExportPlatformProfileCsv}
              onExportPlatformProfileGeoJson={onExportPlatformProfileGeoJson}
              onExportPlatformJson={onExportPlatformJson}
              onExportPlatformCsv={onExportPlatformCsv}
              onExportPlatformGeoJson={onExportPlatformGeoJson}
              onExportPlatformGlb={onExportPlatformGlb}
              exportingPlatformGlb={exportingPlatformGlb}
              slopeSectionSlot={slopeSectionSlot}
              onExportLotsCsv={onExportUrbanLotsCsv}
              onExportBlocksCsv={onExportUrbanBlocksCsv}
              onExportNeighborhoodsCsv={onExportUrbanNeighborhoodsCsv}
              onExportLotZoneCsv={onExportUrbanLotZoneCsv}
              onExportLotsGeoJson={onExportUrbanLotsGeoJson}
              onExportParamsJson={onExportUrbanParamsJson}
              onExportAuditJson={onExportUrbanAuditJson}
            />
          )}

        {/* ABA 10: EDIFICAÇÕES REAIS — VOLUMETRIA URBANA (FASE 9.2.9.1) */}
        {activeTab === 'real-buildings' && realBuildingsPanelSlot}
      </div>
    </aside>
  );
};
