import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Box,
  Building2,
  CheckCircle2,
  Crosshair,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  FlaskConical,
  GitCompare,
  Layers,
  Lock,
  Mountain,
  Play,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Annex15AuditReport,
  Annex15Over90mPolicy,
  Annex15SetbackTable,
  Annex15TableComparison,
  Annex9CellValue,
  Annex9IndicesConsolidationPackage,
  BdgisConnectorState,
  BuildingEnterpriseConnectionConfig,
  BuildingFieldMapping,
  BuildingSourceDatasetInfo,
  BuildingSourceType,
  BuildableEnvelopeParams,
  BuildableEnvelopeResult,
  BuildableEnvelopeScenario,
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
  NormativeMatrixAuditReport,
  NormativeMatrixComparison,
  NormativeMatrixLinkAudit,
  NormativeRulesMatrix,
  ParcelCapacityResult,
  PendingAnnex15TableReview,
  PendingNormativeMatrixReview,
  StudyAreaCapacityResult,
  UrbanCapacityAnalysisResult,
  UrbanCapacityClassificationResult,
  UrbanCapacityLoadProgress,
  UrbanCapacityMetric,
  UrbanCapacityPanelSubTab,
  UrbanCapacityScenario,
  UrbanCapacityThematicConfig,
  UrbanCapacityUnit,
  UrbanParameterMode,
  UrbanParameterTable,
  UrbanZoneParameter,
} from '../types/geoarch';
import {
  ANNEX15_OVER90M_POLICY_OPTIONS,
  ROAD_HIERARCHY_OPTIONS,
  URBAN_USE_CATEGORIES,
  VITORIA_NORMATIVE_DOCUMENTS_CATALOG,
} from '../constants/normativeBase';
import {
  formatBdgisAccessModelLabel,
  formatBdgisStatusLabel,
} from '../services/bdgisInstitutionalClient';
import {compareUrbanScenarios} from '../utils/urbanCapacityAnalysis';
import {NORMATIVE_LOT_USE_SCENARIO_OPTIONS} from '../utils/normativeLotPreparation';
import {BuildableEnvelope3DSection} from './BuildableEnvelope3DSection';

interface UrbanCapacityPanelProps {
  activeSubTab: UrbanCapacityPanelSubTab;
  onChangeSubTab: (tab: UrbanCapacityPanelSubTab) => void;
  // Dados de escopo carregados (PMV)
  scopeLoadedCount: {
    lots: number;
    blocks: number;
    neighborhoods: number;
    zoning: number;
    publicBuildings: number;
  };
  scopeLabel: string | null;
  loading: boolean;
  progress: UrbanCapacityLoadProgress | null;
  error: string | null;
  hasStudyArea: boolean;
  onLoadPmvScope: (mode: 'study-area' | 'viewport') => void;
  onCancelLoad: () => void;
  // Parâmetros urbanísticos
  parameterMode: UrbanParameterMode;
  onChangeParameterMode: (mode: UrbanParameterMode) => void;
  normativeTable: UrbanParameterTable;
  simulationTable: UrbanParameterTable;
  onImportParamsFile: (file: File, targetMode: UrbanParameterMode) => void;
  onUpdateSimulationZone: (
    zoneCode: string,
    patch: Partial<Pick<UrbanZoneParameter, 'caBasico' | 'caMaximo' | 'taxaOcupacao' | 'taxaPermeabilidade' | 'gabaritoMax'>>,
  ) => void;
  // Cálculo e resultados
  analysisResult: UrbanCapacityAnalysisResult | null;
  studyAreaCapacity: StudyAreaCapacityResult | null;
  onCalculate: () => void;
  calculating: boolean;
  selectedLotId: string | null;
  onLocateLot: (lotId: string) => void;
  onAnalyzeLotTerrain?: (lotId: string) => void;
  onSimulateLotEnvelope?: (lotId: string) => void;
  highlightedLotZonesId: string | null;
  onHighlightLotZones: (lotId: string | null) => void;
  // Cenários
  scenarios: UrbanCapacityScenario[];
  onSaveScenario: (name: string) => void;
  onDeleteScenario: (scenarioId: string) => void;
  // Mapa temático
  thematicConfig: UrbanCapacityThematicConfig;
  onUpdateThematicConfig: (patch: Partial<UrbanCapacityThematicConfig>) => void;
  classification: UrbanCapacityClassificationResult | null;
  // Fontes de edificações (A: PMV público, B: BDGIS arquivo, C: BDGIS Enterprise)
  publicBuildingSource: BuildingSourceDatasetInfo | null;
  institutionalBuildingSource: BuildingSourceDatasetInfo | null;
  activeBuildingSourceType: BuildingSourceType;
  onSelectActiveBuildingSource: (sourceType: BuildingSourceType) => void;
  onImportInstitutionalFile: (file: File) => void;
  onUpdateBuildingMapping: (patch: Partial<BuildingFieldMapping>) => void;
  onRemoveInstitutionalData: () => void;
  enterpriseConfig: BuildingEnterpriseConnectionConfig;
  enterpriseValidationMessage: string | null;
  enterpriseValidationOk: boolean;
  onUpdateEnterpriseConfig: (patch: Partial<BuildingEnterpriseConnectionConfig>) => void;
  onValidateEnterpriseConfig: () => void;
  // Fase 9.2.1: Conector Institucional BDGIS (SQL Server / Autenticação Windows)
  bdgisConnectorState?: BdgisConnectorState;
  bdgisSqlBuildingSource?: BuildingSourceDatasetInfo | null;
  onConnectBdgisWindows?: () => void;
  onDisconnectBdgis?: () => void;
  onSelectBdgisLayer?: (layerId: string) => void;
  onQueryBdgisBuildings?: () => void;
  onUpdateBdgisSqlMapping?: (patch: Partial<BuildingFieldMapping>) => void;
  // Fase 9.2.2: Motor de Regras Normativas, Revisão, Auditoria, 3D e ReAC
  normativeMatrix?: NormativeRulesMatrix;
  matrixAuditReport?: NormativeMatrixAuditReport | null;
  matrixComparison?: NormativeMatrixComparison | null;
  pendingMatrixReview?: PendingNormativeMatrixReview | null;
  selectedUseCategory?: string;
  onChangeUseCategory?: (val: string) => void;
  selectedRoadHierarchy?: string;
  onChangeRoadHierarchy?: (val: string) => void;
  normativeReferenceDate?: string;
  onChangeNormativeReferenceDate?: (val: string) => void;
  onImportNormativeMatrixFile?: (file: File) => void;
  onApprovePendingMatrix?: () => void;
  onDiscardPendingMatrix?: () => void;
  onExportNormativeMatrixJson?: () => void;
  onExportNormativeAuditJson?: () => void;
  onExportNormativeCsvTemplate?: () => void;
  // Fase 9.2.3: Anexo 15 (afastamentos por altura), revisão e política > 90 m
  annex15Table?: Annex15SetbackTable;
  annex15AuditReport?: Annex15AuditReport | null;
  annex15Comparison?: Annex15TableComparison | null;
  pendingAnnex15Review?: PendingAnnex15TableReview | null;
  consideredHeightM?: string;
  onChangeConsideredHeightM?: (val: string) => void;
  annex15Over90mPolicy?: Annex15Over90mPolicy;
  onChangeAnnex15Over90mPolicy?: (policy: Annex15Over90mPolicy) => void;
  onImportAnnex15File?: (file: File) => void;
  onApprovePendingAnnex15?: () => void;
  onDiscardPendingAnnex15?: () => void;
  onExportAnnex15Json?: () => void;
  onExportAnnex15Csv?: () => void;
  onExportAnnex15CsvTemplate?: () => void;
  onExportAnnex15AuditJson?: () => void;
  onLoadBundledPhase923Reviews?: () => void;
  // Fase 9.2.4: Consolidação preliminar dos índices do Anexo 9 (Tabelas 01 e 02)
  annex9Consolidation?: Annex9IndicesConsolidationPackage | null;
  onImportAnnex9Table01File?: (file: File) => void;
  onImportAnnex9Table02File?: (file: File) => void;
  onLoadBundledPhase924Annex9?: () => void;
  onExportAnnex9ConsolidationJson?: () => void;
  // Fase 9.2.5: Auditoria normativa e preparação dos cálculos por lote (simulação técnica)
  matrixLinkAudit?: NormativeMatrixLinkAudit | null;
  calcCoverageReport?: NormativeCalculationParameterCoverage | null;
  lotUseScenario?: NormativeLotUseScenario | '';
  onChangeLotUseScenario?: (val: NormativeLotUseScenario | '') => void;
  selectedLotPreliminarySim?: LotPreliminarySimulationResult | null;
  // Fase 9.2.6: Simulação urbanística e envelopes edificáveis 3D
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
  // Fase 9.2.7.3: Auditoria geométrica dos afastamentos e testadas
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
  // Fase 9.2.7.4: Implantação Topográfica — MDT / Cortes e Aterros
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
  // Exportações
  onExportLotsCsv: () => void;
  onExportBlocksCsv: () => void;
  onExportNeighborhoodsCsv: () => void;
  onExportLotZoneCsv: () => void;
  onExportLotsGeoJson: () => void;
  onExportParamsJson: () => void;
  onExportAuditJson: () => void;
}

function fmtM2(val: number | null | undefined, digits = 0): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Não calculável';
  return `${val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} m²`;
}

function renderAnnex9CellBadge(cell: Annex9CellValue): React.ReactNode {
  switch (cell.kind) {
    case 'numeric':
      return <span>{cell.numericValue?.toLocaleString('pt-BR', {maximumFractionDigits: 2})}</span>;
    case 'na':
      return (
        <span className="rounded bg-slate-200 px-1 text-[7.5px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          NA
        </span>
      );
    case 'annex-ref':
      return (
        <span className="rounded bg-amber-100 px-1 text-[7px] font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
          {cell.annexRef}
        </span>
      );
    case 'exempt':
      return <span className="text-[7.5px] font-semibold text-emerald-700 dark:text-emerald-400">ISENTO</span>;
    case 'conditional-text':
      return (
        <span
          title={String(cell.rawValue ?? '')}
          className="text-[7.5px] italic text-amber-800 dark:text-amber-300"
        >
          {String(cell.rawValue ?? '')}
        </span>
      );
    case 'null':
    default:
      return <span className="text-slate-400">nulo</span>;
  }
}

function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtPct(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

const SUB_TABS: Array<{id: UrbanCapacityPanelSubTab; label: string; title: string}> = [
  {id: 'lots', label: 'A. Lotes', title: 'Por lote (principal)'},
  {id: 'blocks', label: 'B. Quadras', title: 'Por quadra'},
  {id: 'neighborhoods', label: 'C. Bairros', title: 'Por bairro (com IBGE 2022)'},
  {id: 'study-area', label: 'D. Área', title: 'Por Área de Estudo'},
  {id: 'scenarios', label: 'E. Cenários', title: 'Comparação de cenários'},
  {id: 'params-audit', label: 'F. Parâm./Aud.', title: 'Parâmetros, fontes BDGIS e auditoria'},
];

const METRIC_OPTIONS: Array<{value: UrbanCapacityMetric; label: string}> = [
  {value: 'potentialMax', label: 'Potencial máximo teórico (m²)'},
  {value: 'potentialBasic', label: 'Potencial básico (m²)'},
  {value: 'potentialRemaining', label: 'Potencial remanescente (m²)'},
  {value: 'weightedCa', label: 'CA máximo ponderado'},
  {value: 'computableArea', label: 'Área construída computável (m²)'},
  {value: 'utilizationPct', label: 'Grau de aproveitamento (%)'},
  {value: 'missingParamsCount', label: 'Parâmetros pendentes (qtd.)'},
];

const MAPPING_FIELDS: Array<{key: keyof BuildingFieldMapping; label: string; critical?: boolean}> = [
  {key: 'computableAreaField', label: 'Área construída computável', critical: true},
  {key: 'totalBuiltAreaField', label: 'Área construída total'},
  {key: 'cadastralLotCodeField', label: 'Chave cadastral / inscrição lote', critical: true},
  {key: 'footprintAreaField', label: 'Área de projeção (footprint)'},
  {key: 'buildingIdField', label: 'Identificador da edificação'},
  {key: 'floorsField', label: 'Nº de pavimentos'},
  {key: 'useField', label: 'Uso / tipologia'},
  {key: 'heightField', label: 'Altura relativa (m)'},
  {key: 'cotaMdsField', label: 'cotaMDS (apenas altimetria)'},
];

export const UrbanCapacityPanel: React.FC<UrbanCapacityPanelProps> = ({
  activeSubTab,
  onChangeSubTab,
  scopeLoadedCount,
  scopeLabel,
  loading,
  progress,
  error,
  hasStudyArea,
  onLoadPmvScope,
  onCancelLoad,
  parameterMode,
  onChangeParameterMode,
  normativeTable,
  simulationTable,
  onImportParamsFile,
  onUpdateSimulationZone,
  analysisResult,
  studyAreaCapacity,
  onCalculate,
  calculating,
  selectedLotId,
  onLocateLot,
  onAnalyzeLotTerrain,
  onSimulateLotEnvelope,
  highlightedLotZonesId,
  onHighlightLotZones,
  scenarios,
  onSaveScenario,
  onDeleteScenario,
  thematicConfig,
  onUpdateThematicConfig,
  classification,
  publicBuildingSource,
  institutionalBuildingSource,
  activeBuildingSourceType,
  onSelectActiveBuildingSource,
  onImportInstitutionalFile,
  onUpdateBuildingMapping,
  onRemoveInstitutionalData,
  enterpriseConfig,
  enterpriseValidationMessage,
  enterpriseValidationOk,
  onUpdateEnterpriseConfig,
  onValidateEnterpriseConfig,
  bdgisConnectorState,
  bdgisSqlBuildingSource = null,
  onConnectBdgisWindows,
  onDisconnectBdgis,
  onSelectBdgisLayer,
  onQueryBdgisBuildings,
  onUpdateBdgisSqlMapping,
  normativeMatrix,
  matrixAuditReport = null,
  matrixComparison = null,
  pendingMatrixReview = null,
  selectedUseCategory = '',
  onChangeUseCategory,
  selectedRoadHierarchy = '',
  onChangeRoadHierarchy,
  normativeReferenceDate = '2026-12-23',
  onChangeNormativeReferenceDate,
  onImportNormativeMatrixFile,
  onApprovePendingMatrix,
  onDiscardPendingMatrix,
  onExportNormativeMatrixJson,
  onExportNormativeAuditJson,
  onExportNormativeCsvTemplate,
  annex15Table,
  annex15AuditReport = null,
  annex15Comparison = null,
  pendingAnnex15Review = null,
  consideredHeightM = '',
  onChangeConsideredHeightM,
  annex15Over90mPolicy = 'requires-validation',
  onChangeAnnex15Over90mPolicy,
  onImportAnnex15File,
  onApprovePendingAnnex15,
  onDiscardPendingAnnex15,
  onExportAnnex15Json,
  onExportAnnex15Csv,
  onExportAnnex15CsvTemplate,
  onExportAnnex15AuditJson,
  onLoadBundledPhase923Reviews,
  annex9Consolidation = null,
  onImportAnnex9Table01File,
  onImportAnnex9Table02File,
  onLoadBundledPhase924Annex9,
  onExportAnnex9ConsolidationJson,
  matrixLinkAudit = null,
  calcCoverageReport = null,
  lotUseScenario = '',
  onChangeLotUseScenario,
  selectedLotPreliminarySim = null,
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
  onExportLotsCsv,
  onExportBlocksCsv,
  onExportNeighborhoodsCsv,
  onExportLotZoneCsv,
  onExportLotsGeoJson,
  onExportParamsJson,
  onExportAuditJson,
}) => {
  const [lotSearch, setLotSearch] = useState('');
  const [lotFilterMultiZone, setLotFilterMultiZone] = useState(false);
  const [lotFilterMissing, setLotFilterMissing] = useState(false);
  const [scenarioNameInput, setScenarioNameInput] = useState('');
  const [baseScenarioId, setBaseScenarioId] = useState<string>('');
  const [compareScenarioId, setCompareScenarioId] = useState<string>('');
  const [showEnterprisePanel, setShowEnterprisePanel] = useState(false);
  const [zoneFilter, setZoneFilter] = useState('');
  const [ruleFilter, setRuleFilter] = useState('');

  const paramsFileRef = useRef<HTMLInputElement | null>(null);
  const matrixFileRef = useRef<HTMLInputElement | null>(null);
  const annex15FileRef = useRef<HTMLInputElement | null>(null);
  const annex9T1FileRef = useRef<HTMLInputElement | null>(null);
  const annex9T2FileRef = useRef<HTMLInputElement | null>(null);
  const buildingFileRef = useRef<HTMLInputElement | null>(null);

  const activeTable = parameterMode === 'simulation' ? simulationTable : normativeTable;

  const filteredLots = useMemo(() => {
    const list = analysisResult?.lots ?? [];
    const q = lotSearch.trim().toLowerCase();
    return list.filter((l) => {
      if (lotFilterMultiZone && !l.hasMultipleZones) return false;
      if (lotFilterMissing && !l.hasMissingParams) return false;
      if (!q) return true;
      return (
        (l.cadastralCode ?? '').toLowerCase().includes(q) ||
        l.lotId.toLowerCase().includes(q) ||
        (l.neighborhoodName ?? '').toLowerCase().includes(q) ||
        l.zoneCodesSummary.toLowerCase().includes(q)
      );
    });
  }, [analysisResult, lotSearch, lotFilterMultiZone, lotFilterMissing]);

  const scenarioComparison = useMemo(() => {
    if (scenarios.length < 2) return null;
    const base = scenarios.find((s) => s.id === baseScenarioId) ?? scenarios[0];
    const cmp =
      scenarios.find((s) => s.id === compareScenarioId) ??
      scenarios.find((s) => s.id !== base.id) ??
      scenarios[1];
    if (!base || !cmp || base.id === cmp.id) return null;
    return compareUrbanScenarios(base, cmp);
  }, [scenarios, baseScenarioId, compareScenarioId]);

  const pendingNormativeCount = useMemo(
    () =>
      normativeTable.zones.filter((z) => z.caBasico === null && z.caMaximo === null).length,
    [normativeTable],
  );

  const activeZonesForEditor = useMemo(() => {
    const q = zoneFilter.trim().toLowerCase();
    return activeTable.zones.filter((z) =>
      q
        ? z.zoneCode.toLowerCase().includes(q) || z.zoneName.toLowerCase().includes(q)
        : true,
    );
  }, [activeTable, zoneFilter]);

  const filteredMatrixRules = useMemo(() => {
    const list = normativeMatrix?.rules ?? [];
    const q = ruleFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        r.idRegra.toLowerCase().includes(q) ||
        r.zona.toLowerCase().includes(q) ||
        (r.categoriaUso ?? '').toLowerCase().includes(q) ||
        (r.referenciaLegal ?? '').toLowerCase().includes(q),
    );
  }, [normativeMatrix, ruleFilter]);

  return (
    <div className="space-y-3 text-[11px]" data-testid="urban-capacity-panel">
      {/* Cabeçalho e badge de modo */}
      <div className="rounded-md border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
              <Building2 className="h-3.5 w-3.5 text-indigo-600" />
              <span>Potencial Construtivo</span>
            </div>
            <div className="mt-0.5 text-[10px] text-slate-500">
              Capacidade urbanística PMV (Lote × Zoneamento PDU 2018) · BDGIS
            </div>
          </div>
          <span
            data-testid="urban-parameter-mode-badge"
            className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
              parameterMode === 'simulation'
                ? 'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800'
                : 'bg-teal-100 text-teal-900 border border-teal-300 dark:bg-teal-950/60 dark:text-teal-200 dark:border-teal-800'
            }`}
          >
            {parameterMode === 'simulation' ? (
              <>
                <FlaskConical className="h-2.5 w-2.5" /> Simulação
              </>
            ) : (
              <>
                <Scale className="h-2.5 w-2.5" /> Normativo
              </>
            )}
          </span>
        </div>

        {/* Alternador rápido Normativo / Simulação */}
        <div className="mt-2 grid grid-cols-2 gap-1 rounded bg-slate-200/70 p-0.5 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => onChangeParameterMode('normative')}
            className={`rounded py-1 text-[10px] font-semibold transition-colors ${
              parameterMode === 'normative'
                ? 'bg-white text-teal-800 shadow-xs dark:bg-slate-900 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            Modo normativo
          </button>
          <button
            type="button"
            onClick={() => onChangeParameterMode('simulation')}
            className={`rounded py-1 text-[10px] font-semibold transition-colors ${
              parameterMode === 'simulation'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            Modo simulação
          </button>
        </div>

        {parameterMode === 'normative' && pendingNormativeCount > 0 && (
          <div className="mt-2 flex items-start gap-1.5 rounded border border-amber-200 bg-amber-50 p-1.5 text-[9.5px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              <strong>{pendingNormativeCount}/{normativeTable.zones.length} zonas</strong> do PDU 2018 ainda sem CA/TO/TP oficial importado. Nenhum coeficiente foi inventado.
            </span>
          </div>
        )}

        {parameterMode === 'simulation' && (
          <div className="mt-2 flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 p-1.5 text-[9.5px] text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <FlaskConical className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              <strong>SIMULAÇÃO HIPOTÉTICA:</strong> valores editados aqui não alteram a tabela normativa oficial.
            </span>
          </div>
        )}

        {/* Contexto condicional do motor de regras (Fase 9.2.2) */}
        <div className="mt-2 grid grid-cols-1 gap-1 rounded border border-slate-200 bg-white/80 p-1.5 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/50">
          <div className="grid grid-cols-2 gap-1">
            <label className="space-y-0.5">
              <span className="text-[8.5px] font-semibold text-slate-500">Categoria de uso</span>
              <select
                value={selectedUseCategory}
                onChange={(e) => onChangeUseCategory?.(e.target.value)}
                className="w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-[9px] dark:border-slate-700 dark:bg-slate-800"
              >
                {URBAN_USE_CATEGORIES.map((u) => (
                  <option key={u.value || 'none'} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-0.5">
              <span className="text-[8.5px] font-semibold text-slate-500">Hierarquia viária</span>
              <select
                value={selectedRoadHierarchy}
                onChange={(e) => onChangeRoadHierarchy?.(e.target.value)}
                className="w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-[9px] dark:border-slate-700 dark:bg-slate-800"
              >
                {ROAD_HIERARCHY_OPTIONS.map((v) => (
                  <option key={v.value || 'none'} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <label className="flex flex-col gap-0.5 text-[9px]">
              <span className="text-[8.5px] font-semibold text-slate-500">Vigência ref.</span>
              <input
                type="date"
                value={normativeReferenceDate}
                onChange={(e) => onChangeNormativeReferenceDate?.(e.target.value)}
                className="rounded border border-slate-200 bg-white px-1 py-0.5 font-mono-tabular text-[9px] dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[9px]">
              <span className="text-[8.5px] font-semibold text-slate-500">Altura consid. (m)</span>
              <input
                type="number"
                min="0"
                step="0.5"
                value={consideredHeightM}
                onChange={(e) => onChangeConsideredHeightM?.(e.target.value)}
                placeholder="Ex.: 45 (opcional)"
                className="rounded border border-slate-200 bg-white px-1 py-0.5 font-mono-tabular text-[9px] dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
          </div>
        </div>

        {/* Carregamento sob demanda do recorte PMV */}
        <div className="mt-2 space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={loading || !hasStudyArea}
              title={
                hasStudyArea
                  ? 'Carregar Lotes, Quadras, Zoneamento, Bairros e Edificações dentro da Área de Estudo'
                  : 'Defina primeiro uma Área de Estudo'
              }
              onClick={() => onLoadPmvScope('study-area')}
              className="flex items-center justify-center gap-1 rounded bg-indigo-700 px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-3 w-3" />
              <span>Carregar Área</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => onLoadPmvScope('viewport')}
              className="flex items-center justify-center gap-1 rounded border border-indigo-300 bg-white px-2 py-1.5 text-[10px] font-semibold text-indigo-800 hover:bg-indigo-50 disabled:opacity-45 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Carregar Tela</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loading || calculating || scopeLoadedCount.lots === 0}
            onClick={onCalculate}
            className="flex w-full items-center justify-center gap-1.5 rounded bg-teal-700 px-2 py-1.5 text-[10.5px] font-semibold text-white hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play className="h-3 w-3" />
            <span>
              {calculating
                ? 'Calculando capacidade...'
                : 'Calcular potencial construtivo'}
            </span>
          </button>

          {loading && progress && (
            <div className="space-y-1 rounded border border-indigo-200 bg-indigo-50/70 p-1.5 dark:border-indigo-900 dark:bg-indigo-950/30">
              <div className="flex items-center justify-between text-[9.5px] text-indigo-900 dark:text-indigo-200">
                <span className="truncate">{progress.stage}</span>
                <button
                  type="button"
                  onClick={onCancelLoad}
                  className="inline-flex items-center gap-0.5 font-semibold text-rose-700 hover:underline dark:text-rose-400"
                >
                  <X className="h-2.5 w-2.5" /> Cancelar
                </button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-100 dark:bg-slate-800">
                <div
                  className="h-full bg-indigo-600 transition-all"
                  style={{width: `${Math.max(4, Math.min(100, progress.percent))}%`}}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded border border-rose-200 bg-rose-50 p-1.5 text-[9.5px] text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Resumo de feições carregadas */}
          <div className="grid grid-cols-5 gap-1 pt-0.5 text-center font-mono-tabular text-[9px] text-slate-600 dark:text-slate-400">
            <div className="rounded bg-white px-1 py-0.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {scopeLoadedCount.lots}
              </div>
              <div>Lotes</div>
            </div>
            <div className="rounded bg-white px-1 py-0.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {scopeLoadedCount.blocks}
              </div>
              <div>Quadras</div>
            </div>
            <div className="rounded bg-white px-1 py-0.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {scopeLoadedCount.zoning}
              </div>
              <div>Zonas</div>
            </div>
            <div className="rounded bg-white px-1 py-0.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {scopeLoadedCount.neighborhoods}
              </div>
              <div>Bairros</div>
            </div>
            <div className="rounded bg-white px-1 py-0.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {activeBuildingSourceType === 'pmv-public'
                  ? scopeLoadedCount.publicBuildings
                  : (institutionalBuildingSource?.featureCount ?? 0)}
              </div>
              <div>Edif.</div>
            </div>
          </div>
          {scopeLabel && (
            <div className="truncate text-[9px] text-slate-500">
              Recorte: {scopeLabel} · Fonte edif.:{' '}
              <span className="font-semibold">
                {activeBuildingSourceType === 'pmv-public'
                  ? 'A (Dados Abertos PMV)'
                  : activeBuildingSourceType === 'bdgis-file'
                    ? 'B (Arquivo BDGIS)'
                    : 'C (ArcGIS Enterprise)'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Sub-abas A–F */}
      <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950/60">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            title={t.title}
            onClick={() => onChangeSubTab(t.id)}
            className={`rounded px-1.5 py-1 text-[9.5px] font-semibold transition-colors whitespace-nowrap ${
              activeSubTab === t.id
                ? 'bg-white text-indigo-800 shadow-xs dark:bg-slate-800 dark:text-indigo-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Controles de Mapa Temático (compartilhados) */}
      {analysisResult && (
        <div className="rounded-md border border-slate-200 bg-white p-2 space-y-1.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={thematicConfig.enabled}
                onChange={(e) => onUpdateThematicConfig({enabled: e.target.checked})}
                className="accent-indigo-600"
              />
              <Layers className="h-3 w-3 text-indigo-600" />
              <span>Mapa temático coroplético</span>
            </label>
            {classification && (
              <span className="font-mono-tabular text-[9px] text-slate-500">
                {classification.validCount} vál.
              </span>
            )}
          </div>
          {thematicConfig.enabled && (
            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <select
                value={thematicConfig.unit}
                onChange={(e) =>
                  onUpdateThematicConfig({unit: e.target.value as UrbanCapacityUnit})
                }
                className="rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="lots">Unidade: Lotes</option>
                <option value="blocks">Unidade: Quadras</option>
                <option value="neighborhoods">Unidade: Bairros</option>
              </select>
              <select
                value={thematicConfig.classificationMethod}
                onChange={(e) =>
                  onUpdateThematicConfig({
                    classificationMethod: e.target.value as
                      | 'jenks'
                      | 'quantile'
                      | 'equal-interval',
                  })
                }
                className="rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="jenks">Quebras: Jenks</option>
                <option value="quantile">Quebras: Quantis</option>
                <option value="equal-interval">Quebras: Intervalos iguais</option>
              </select>
              <select
                value={thematicConfig.metric}
                onChange={(e) =>
                  onUpdateThematicConfig({metric: e.target.value as UrbanCapacityMetric})
                }
                className="col-span-2 rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-slate-700 dark:bg-slate-800"
              >
                {METRIC_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <div className="col-span-2 flex items-center gap-2 text-[9.5px] text-slate-500">
                <span>Opacidade</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.95}
                  step={0.05}
                  value={thematicConfig.opacity}
                  onChange={(e) =>
                    onUpdateThematicConfig({opacity: Number.parseFloat(e.target.value)})
                  }
                  className="flex-1 accent-indigo-600"
                />
                <span className="font-mono-tabular">
                  {Math.round(thematicConfig.opacity * 100)}%
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* A. POR LOTE (PRINCIPAL) */}
      {activeSubTab === 'lots' && (
        <div className="space-y-2">
          {!analysisResult ? (
            <div className="rounded border border-dashed border-slate-300 p-4 text-center text-[10.5px] text-slate-500 dark:border-slate-700">
              Carregue um recorte oficial da Prefeitura de Vitória (Área de Estudo ou Tela) e clique em{' '}
              <strong>Calcular potencial construtivo</strong>.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1.5 rounded border border-slate-200 bg-slate-50 p-2 font-mono-tabular text-[10px] dark:border-slate-800 dark:bg-slate-900/60">
                <div>
                  <div className="text-[9px] text-slate-500">Lotes analisados</div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {analysisResult.totals.lotCount}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">Área de terrenos</div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {fmtM2(analysisResult.totals.totalLandAreaM2)}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">Potencial básico</div>
                  <div className="font-semibold text-teal-800 dark:text-teal-300">
                    {fmtM2(analysisResult.totals.potentialBasicM2)}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-slate-500">Potencial máx. teórico</div>
                  <div className="font-semibold text-indigo-800 dark:text-indigo-300">
                    {fmtM2(analysisResult.totals.potentialMaxM2)}
                  </div>
                </div>
                <div className="col-span-2 border-t border-slate-200 pt-1 dark:border-slate-800 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">Remanescente:</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {analysisResult.totals.potentialRemainingM2 === null
                      ? 'Não calculável (sem área computável)'
                      : fmtM2(analysisResult.totals.potentialRemainingM2)}
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <input
                  type="text"
                  value={lotSearch}
                  onChange={(e) => setLotSearch(e.target.value)}
                  placeholder="Filtrar inscrição, bairro ou zona..."
                  className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[10.5px] dark:border-slate-700 dark:bg-slate-800"
                />
                <div className="flex flex-wrap gap-2 text-[9.5px] text-slate-600 dark:text-slate-400">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={lotFilterMultiZone}
                      onChange={(e) => setLotFilterMultiZone(e.target.checked)}
                    />
                    Múltiplas zonas ({analysisResult.audit.multiZoneLotsCount})
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={lotFilterMissing}
                      onChange={(e) => setLotFilterMissing(e.target.checked)}
                    />
                    Parâm. pendentes ({analysisResult.audit.missingParamsLotsCount})
                  </label>
                </div>
              </div>

              <div className="max-h-72 space-y-1.5 overflow-y-auto gis-scroll pr-0.5">
                {filteredLots.slice(0, 120).map((lot) => {
                  const isSel = selectedLotId === lot.lotId;
                  const isHighlighted = highlightedLotZonesId === lot.lotId;
                  return (
                    <div
                      key={lot.lotId}
                      className={`rounded border p-2 transition-colors ${
                        isSel
                          ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-500 dark:bg-indigo-950/40'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0">
                          <div className="truncate font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                            {lot.cadastralCode || lot.lotId}
                          </div>
                          <div className="truncate text-[9.5px] text-slate-500">
                            {lot.neighborhoodName || 'Bairro n/d'} · Q.{lot.blockCode || 'n/d'} ·{' '}
                            <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                              {lot.zoneCodesSummary || 'Sem zona'}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded px-1 py-0.5 text-[8.5px] font-bold uppercase ${
                            lot.status === 'negative'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                              : lot.status === 'simulation-valid'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : lot.status === 'normative-valid'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {lot.status === 'negative'
                            ? 'Negativo'
                            : lot.status === 'missing-params'
                              ? 'Sem parâm.'
                              : lot.status === 'not-calculable'
                                ? 'Não calc.'
                                : lot.status === 'simulation-valid'
                                  ? 'Simul.'
                                  : 'Norm.'}
                        </span>
                      </div>

                      <div className="mt-1 grid grid-cols-3 gap-1 font-mono-tabular text-[9.5px] text-slate-600 dark:text-slate-300">
                        <div>Ár: {fmtNum(lot.effectiveAreaM2, 0)} m²</div>
                        <div>Máx: {fmtNum(lot.potentialMaxM2, 0)}</div>
                        <div>
                          Rem:{' '}
                          {lot.potentialRemainingM2 === null
                            ? 'n/c'
                            : fmtNum(lot.potentialRemainingM2, 0)}
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onLocateLot(lot.lotId)}
                          className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 bg-white py-0.5 text-[9.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Crosshair className="h-2.5 w-2.5" /> Localizar
                        </button>
                        {lot.zonePortions.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onHighlightLotZones(isHighlighted ? null : lot.lotId)
                            }
                            className={`flex flex-1 items-center justify-center gap-1 rounded py-0.5 text-[9.5px] font-medium ${
                              isHighlighted
                                ? 'bg-indigo-700 text-white'
                                : 'border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200'
                            }`}
                          >
                            <Layers className="h-2.5 w-2.5" />{' '}
                            {isHighlighted ? 'Ocultar porções' : 'Porções por zona'}
                          </button>
                        )}
                      </div>

                      <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                        <button
                          type="button"
                          data-testid={`lot-analyze-terrain-btn-${lot.lotId}`}
                          onClick={() => onAnalyzeLotTerrain?.(lot.lotId)}
                          title="Seleciona a geometria cadastral oficial e analisa o terreno no MDT ativo (independe de CA/TO/parâmetros normativos)"
                          className="flex items-center justify-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-1 text-[9px] font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
                        >
                          <Mountain className="h-3 w-3 shrink-0" />
                          <span>Analisar terreno deste lote</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`lot-simulate-envelope-btn-${lot.lotId}`}
                          onClick={() => onSimulateLotEnvelope?.(lot.lotId)}
                          title="Seleciona o lote e abre a simulação hipotética de envelope 3D com parâmetros manuais (sem aprovação urbanística)"
                          className="flex items-center justify-center gap-1 rounded border border-sky-300 bg-sky-50 px-1.5 py-1 text-[9px] font-semibold text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200 dark:hover:bg-sky-900/50"
                        >
                          <Box className="h-3 w-3 shrink-0" />
                          <span>Simular envelope 3D deste lote</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredLots.length > 120 && (
                  <div className="text-center text-[9.5px] text-slate-500">
                    Exibindo 120 de {filteredLots.length} lotes. Use o filtro ou exporte CSV.
                  </div>
                )}
              </div>

              {/* FASE 9.2.5 — DIAGNÓSTICO NORMATIVO PRELIMINAR POR IMÓVEL (SIMULAÇÃO TÉCNICA) */}
              <section
                data-testid="lot-normative-diagnostic-panel"
                className="space-y-1.5 rounded-md border border-indigo-200 bg-indigo-50/40 p-2 text-[9px] dark:border-indigo-900/60 dark:bg-indigo-950/20"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div>
                    <div className="font-bold text-indigo-950 dark:text-indigo-200">
                      Diagnóstico Normativo por Imóvel
                    </div>
                    <div className="text-[8.5px] text-slate-600 dark:text-slate-400">
                      {selectedLotPreliminarySim
                        ? selectedLotPreliminarySim.cadastralCode || selectedLotPreliminarySim.lotId
                        : 'Selecione um lote para inspecionar'}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-0.5">
                    <span className="rounded bg-amber-200 px-1 py-0.5 text-[7.5px] font-bold uppercase text-amber-950">
                      Simulação Técnica
                    </span>
                    <span className="rounded bg-slate-200 px-1 py-0.5 text-[7px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Normativo: Não validado
                    </span>
                  </div>
                </div>

                {onChangeLotUseScenario && (
                  <label className="block space-y-0.5 text-[8.5px]">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      Categoria de uso pretendido:
                    </span>
                    <select
                      data-testid="lot-use-scenario-select"
                      value={lotUseScenario}
                      onChange={(e) =>
                        onChangeLotUseScenario(e.target.value as NormativeLotUseScenario | '')
                      }
                      className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[9px] dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="">Não informado (exige uso se CAs diferirem)</option>
                      {NORMATIVE_LOT_USE_SCENARIO_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {selectedLotPreliminarySim ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between rounded border border-slate-200 bg-white/85 px-1.5 py-1 font-mono-tabular dark:border-slate-800 dark:bg-slate-900/60">
                      <span className="text-slate-600 dark:text-slate-300">Situação do cálculo:</span>
                      <span
                        data-testid="lot-sim-calc-status"
                        className={`rounded px-1.5 py-0.5 text-[8px] font-bold uppercase ${
                          selectedLotPreliminarySim.calculationStatus === 'calculavel'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : selectedLotPreliminarySim.calculationStatus === 'condicionado'
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                              : selectedLotPreliminarySim.calculationStatus === 'incompleto'
                                ? 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-300'
                                : 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {selectedLotPreliminarySim.calculationStatus}
                      </span>
                    </div>

                    {selectedLotPreliminarySim.hasMultipleZones && (
                      <div className="rounded border border-amber-300 bg-amber-50/90 p-1 text-[8px] text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
                        {selectedLotPreliminarySim.proportionalityNotice}
                      </div>
                    )}

                    <dl className="grid grid-cols-2 gap-y-0.5 rounded border border-slate-200 bg-white/85 p-1.5 font-mono-tabular text-[8.5px] dark:border-slate-800 dark:bg-slate-900/50">
                      <dt className="text-slate-500">Área total do lote:</dt>
                      <dd className="text-right font-semibold">
                        {fmtM2(selectedLotPreliminarySim.totalLotAreaM2, 1)}
                      </dd>
                      <dt className="text-slate-500">Computável máx. est.:</dt>
                      <dd className="text-right font-semibold text-indigo-800 dark:text-indigo-300">
                        {selectedLotPreliminarySim.estimatedMaxComputableAreaM2 === null
                          ? 'Não calculável'
                          : fmtM2(selectedLotPreliminarySim.estimatedMaxComputableAreaM2, 1)}
                      </dd>
                      <dt className="text-slate-500">Projeção máx. (TO):</dt>
                      <dd className="text-right">
                        {selectedLotPreliminarySim.estimatedMaxProjectionM2 === null
                          ? 'Não calculável'
                          : fmtM2(selectedLotPreliminarySim.estimatedMaxProjectionM2, 1)}
                      </dd>
                      <dt className="text-slate-500">Permeável mín. (TP):</dt>
                      <dd className="text-right">
                        {selectedLotPreliminarySim.estimatedMinPermeableAreaM2 === null
                          ? 'Não calculável'
                          : fmtM2(selectedLotPreliminarySim.estimatedMinPermeableAreaM2, 1)}
                      </dd>
                      <dt className="text-slate-500">Potencial residual:</dt>
                      <dd className="text-right text-[8px] text-slate-600 dark:text-slate-400">
                        Bloqueado (sem área comput. validada)
                      </dd>
                    </dl>

                    {selectedLotPreliminarySim.zoneTraces.length > 0 && (
                      <details
                        open
                        data-testid="lot-normative-traceability"
                        className="rounded border border-slate-200 bg-white/80 p-1.5 text-[8px] dark:border-slate-800 dark:bg-slate-900/55"
                      >
                        <summary className="cursor-pointer font-semibold text-slate-800 dark:text-slate-200">
                          Rastreabilidade por zona ({selectedLotPreliminarySim.zoneTraces.length})
                        </summary>
                        <div className="mt-1 space-y-1">
                          {selectedLotPreliminarySim.zoneTraces.map((tr) => (
                            <div
                              key={tr.zoneCode}
                              className="rounded border border-slate-100 bg-slate-50/80 p-1 font-mono-tabular dark:border-slate-800 dark:bg-slate-950/40"
                            >
                              <div className="flex items-center justify-between font-bold text-slate-900 dark:text-white">
                                <span>
                                  {tr.zoneCode} ({tr.sharePct.toFixed(1)}% · {fmtM2(tr.effectiveAreaM2, 1)})
                                </span>
                                <span className="text-[7px] uppercase text-amber-800 dark:text-amber-300">
                                  {tr.status}
                                </span>
                              </div>
                              <div className="text-slate-600 dark:text-slate-300">
                                CA: {tr.caRawStatus} · TO: {tr.toRawStatus} · TP: {tr.tpRawStatus}
                              </div>
                              <div className="text-[7.5px] text-slate-500">
                                {tr.selectedRuleOrFaixa} · {tr.sourceDocument} · Vigência pendente
                              </div>
                              {tr.unappliedReasons.length > 0 && (
                                <div className="mt-0.5 text-[7.5px] text-rose-800 dark:text-rose-300">
                                  Não aplicado: {tr.unappliedReasons.join(' ')}
                                </div>
                              )}
                              {tr.preservedSpecialRuleIds.length > 0 && (
                                <div className="text-[7.5px] text-indigo-800 dark:text-indigo-300">
                                  Especiais preservadas: {tr.preservedSpecialRuleIds.join(', ')}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}

                    {selectedLotPreliminarySim.pendingDocumentaryRestrictions.length > 0 && (
                      <details className="rounded border border-amber-200 bg-amber-50/70 p-1 text-[7.5px] text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                        <summary className="cursor-pointer font-semibold">
                          Restrições documentais pendentes ({selectedLotPreliminarySim.pendingDocumentaryRestrictions.length})
                        </summary>
                        <ul className="mt-0.5 list-disc space-y-0.5 pl-3">
                          {selectedLotPreliminarySim.pendingDocumentaryRestrictions.map((r, idx) => (
                            <li key={idx}>{r}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ) : (
                  <div className="rounded border border-dashed border-indigo-200 bg-white/60 p-1.5 text-center text-[8.5px] text-slate-500 dark:border-indigo-900/40 dark:bg-slate-900/30">
                    Carregue as transcrições do Anexo 9 e selecione um lote para gerar o diagnóstico preliminar.
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* B. POR QUADRA */}
      {activeSubTab === 'blocks' && (
        <div className="space-y-2">
          {!analysisResult ? (
            <div className="rounded border border-dashed border-slate-300 p-4 text-center text-[10.5px] text-slate-500">
              Execute o cálculo para visualizar o consolidado por quadra.
            </div>
          ) : (
            <div className="max-h-80 space-y-1.5 overflow-y-auto gis-scroll">
              {analysisResult.blocks.map((b) => (
                <div
                  key={b.blockId}
                  className="rounded border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Quadra {b.blockCode}
                    </span>
                    <span className="font-mono-tabular text-[9.5px] text-slate-500">
                      {b.lotCount} lote(s) · {fmtPct(b.validLotsPct)} vál.
                    </span>
                  </div>
                  <div className="text-[9.5px] text-slate-500">
                    {b.neighborhoodName || 'Bairro n/d'} · Multi-zona: {b.multiZoneLotsCount}
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-1 font-mono-tabular text-[9.5px]">
                    <span>Terrenos: {fmtM2(b.totalLandAreaM2)}</span>
                    <span>CA máx.: {fmtNum(b.weightedCaMax, 2)}</span>
                    <span>Pot. máx.: {fmtM2(b.potentialMaxM2)}</span>
                    <span>Remanesc.: {fmtM2(b.potentialRemainingM2)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* C. POR BAIRRO (+ IBGE 2022) */}
      {activeSubTab === 'neighborhoods' && (
        <div className="space-y-2">
          <div className="rounded border border-teal-200 bg-teal-50/60 p-2 text-[9.5px] text-teal-900 dark:border-teal-900/50 dark:bg-teal-950/30 dark:text-teal-200">
            Cruzamento informativo com <strong>IBGE Censo 2022</strong>. O potencial construtivo{' '}
            <strong>não é convertido automaticamente</strong> em população adicional (hooks preparados para Fase 9.3).
          </div>
          {!analysisResult ? (
            <div className="rounded border border-dashed border-slate-300 p-4 text-center text-[10.5px] text-slate-500">
              Execute o cálculo para visualizar o consolidado por bairro.
            </div>
          ) : (
            <div className="max-h-80 space-y-1.5 overflow-y-auto gis-scroll">
              {analysisResult.neighborhoods.map((n) => (
                <div
                  key={n.neighborhoodId}
                  className="rounded border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-slate-900 dark:text-white">
                      {n.neighborhoodName}
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[9.5px] text-slate-500">
                      {n.lotCount} lote(s)
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-1 font-mono-tabular text-[9.5px]">
                    <span>Área lotes: {fmtM2(n.totalLandAreaM2)}</span>
                    <span>Pot. máx.: {fmtM2(n.potentialMaxM2)}</span>
                    <span>Computável: {fmtM2(n.computableBuiltAreaM2)}</span>
                    <span>Remanesc.: {fmtM2(n.potentialRemainingM2)}</span>
                  </div>
                  <div className="mt-1 border-t border-slate-100 pt-1 grid grid-cols-2 gap-1 font-mono-tabular text-[9px] text-teal-800 dark:border-slate-800 dark:text-teal-300">
                    <span>
                      Pop. IBGE: {fmtNum(n.ibgeEstimatedPopulation2022, 0)}
                    </span>
                    <span>
                      Dom.: {fmtNum(n.ibgeHouseholds2022, 0)}
                    </span>
                    <span>
                      Dens.: {fmtNum(n.ibgeDensityHabKm2, 0)} hab/km²
                    </span>
                    <span>
                      Hab/1.000m²: {fmtNum(n.populationPer1000m2PotentialMax, 2)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* D. POR ÁREA DE ESTUDO */}
      {activeSubTab === 'study-area' && (
        <div className="space-y-2">
          {!hasStudyArea ? (
            <div className="rounded border border-dashed border-slate-300 p-4 text-center text-[10.5px] text-slate-500">
              Defina uma Área de Estudo no mapa para comparar o modo <strong>lotes inteiros</strong> vs{' '}
              <strong>recorte proporcional</strong>.
            </div>
          ) : !studyAreaCapacity ? (
            <div className="rounded border border-dashed border-slate-300 p-4 text-center text-[10.5px] text-slate-500">
              Calcule o potencial construtivo para obter os totais da Área de Estudo.
            </div>
          ) : (
            <div className="space-y-2">
              <div className="rounded border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="text-[10px] font-bold text-slate-800 dark:text-slate-100">
                  Modo 1 — Lotes inteiros (que intersectam a área)
                </div>
                <dl className="mt-1.5 grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[10px]">
                  <dt className="text-slate-500">Lotes:</dt>
                  <dd className="text-right">{studyAreaCapacity.wholeLotsMode.lotCount}</dd>
                  <dt className="text-slate-500">Área terrenos:</dt>
                  <dd className="text-right">{fmtM2(studyAreaCapacity.wholeLotsMode.totalLandAreaM2)}</dd>
                  <dt className="text-slate-500">Potencial básico:</dt>
                  <dd className="text-right">{fmtM2(studyAreaCapacity.wholeLotsMode.potentialBasicM2)}</dd>
                  <dt className="text-slate-500">Potencial máx.:</dt>
                  <dd className="text-right font-semibold">{fmtM2(studyAreaCapacity.wholeLotsMode.potentialMaxM2)}</dd>
                  <dt className="text-slate-500">Remanescente:</dt>
                  <dd className="text-right">{fmtM2(studyAreaCapacity.wholeLotsMode.potentialRemainingM2)}</dd>
                </dl>
              </div>

              <div className="rounded border border-indigo-200 bg-indigo-50/40 p-2.5 dark:border-indigo-900/60 dark:bg-indigo-950/20">
                <div className="text-[10px] font-bold text-indigo-900 dark:text-indigo-200">
                  Modo 2 — Recorte proporcional
                </div>
                <dl className="mt-1.5 grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[10px]">
                  <dt className="text-slate-600 dark:text-slate-400">Lotes recortados:</dt>
                  <dd className="text-right">{studyAreaCapacity.clippedProportionalMode.lotCount}</dd>
                  <dt className="text-slate-600 dark:text-slate-400">Área recortada:</dt>
                  <dd className="text-right">{fmtM2(studyAreaCapacity.clippedProportionalMode.clippedLandAreaM2)}</dd>
                  <dt className="text-slate-600 dark:text-slate-400">Potencial básico:</dt>
                  <dd className="text-right">{fmtM2(studyAreaCapacity.clippedProportionalMode.potentialBasicM2)}</dd>
                  <dt className="text-slate-600 dark:text-slate-400">Potencial máx.:</dt>
                  <dd className="text-right font-semibold">{fmtM2(studyAreaCapacity.clippedProportionalMode.potentialMaxM2)}</dd>
                  <dt className="text-slate-600 dark:text-slate-400">Remanescente:</dt>
                  <dd className="text-right">{fmtM2(studyAreaCapacity.clippedProportionalMode.potentialRemainingM2)}</dd>
                </dl>
              </div>

              {studyAreaCapacity.warnings.length > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[9.5px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200 space-y-0.5">
                  {studyAreaCapacity.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* E. COMPARAÇÃO DE CENÁRIOS */}
      {activeSubTab === 'scenarios' && (
        <div className="space-y-2.5">
          <div className="flex gap-1.5">
            <input
              type="text"
              value={scenarioNameInput}
              onChange={(e) => setScenarioNameInput(e.target.value)}
              placeholder="Nome do cenário (ex.: Simulação CA 3,0)"
              className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              disabled={!analysisResult}
              onClick={() => {
                onSaveScenario(
                  scenarioNameInput.trim() ||
                    `${parameterMode === 'simulation' ? 'Simulação' : 'Normativo'} #${scenarios.length + 1}`,
                );
                setScenarioNameInput('');
              }}
              className="rounded bg-indigo-700 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-45"
            >
              Salvar
            </button>
          </div>

          {scenarios.length === 0 ? (
            <div className="rounded border border-dashed border-slate-300 p-3 text-center text-[10px] text-slate-500">
              Salve resultados normativos ou de simulação para comparar diferenças absolutas e percentuais.
            </div>
          ) : (
            <div className="space-y-1.5">
              {scenarios.map((sc) => (
                <div
                  key={sc.id}
                  className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-slate-900 dark:text-white">
                        {sc.name}
                      </span>
                      <span
                        className={`rounded px-1 py-0.5 text-[8px] font-bold uppercase ${
                          sc.mode === 'simulation'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-teal-100 text-teal-800'
                        }`}
                      >
                        {sc.mode === 'simulation' ? 'Simul.' : 'Norm.'}
                      </span>
                    </div>
                    <div className="font-mono-tabular text-[9px] text-slate-500">
                      Pot. máx.: {fmtM2(sc.result.totals.potentialMaxM2)} ·{' '}
                      {sc.result.totals.lotCount} lotes
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteScenario(sc.id)}
                    title="Remover cenário"
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {scenarios.length >= 2 && (
            <div className="rounded border border-indigo-200 bg-indigo-50/40 p-2 space-y-1.5 dark:border-indigo-900 dark:bg-indigo-950/20">
              <div className="flex items-center gap-1 font-semibold text-indigo-900 dark:text-indigo-200">
                <GitCompare className="h-3 w-3" />
                <span>Comparativo</span>
              </div>
              <div className="grid grid-cols-2 gap-1 text-[9.5px]">
                <select
                  value={baseScenarioId || scenarios[0].id}
                  onChange={(e) => setBaseScenarioId(e.target.value)}
                  className="rounded border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  {scenarios.map((s) => (
                    <option key={s.id} value={s.id}>
                      Base: {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={compareScenarioId || scenarios[1].id}
                  onChange={(e) => setCompareScenarioId(e.target.value)}
                  className="rounded border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  {scenarios.map((s) => (
                    <option key={s.id} value={s.id}>
                      Comp.: {s.name}
                    </option>
                  ))}
                </select>
              </div>
              {scenarioComparison && (
                <dl className="grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[9.5px]">
                  <dt className="text-slate-600 dark:text-slate-400">Δ Pot. básico:</dt>
                  <dd className="text-right">
                    {fmtM2(scenarioComparison.diffPotentialBasicM2)} (
                    {fmtPct(scenarioComparison.diffPotentialBasicPct)})
                  </dd>
                  <dt className="text-slate-600 dark:text-slate-400">Δ Pot. máx.:</dt>
                  <dd className="text-right font-semibold">
                    {fmtM2(scenarioComparison.diffPotentialMaxM2)} (
                    {fmtPct(scenarioComparison.diffPotentialMaxPct)})
                  </dd>
                  <dt className="text-slate-600 dark:text-slate-400">Δ Remanesc.:</dt>
                  <dd className="text-right">
                    {fmtM2(scenarioComparison.diffPotentialRemainingM2)} (
                    {fmtPct(scenarioComparison.diffPotentialRemainingPct)})
                  </dd>
                  <dt className="text-slate-600 dark:text-slate-400">Δ Sem parâm.:</dt>
                  <dd className="text-right">
                    {scenarioComparison.diffMissingParamsLots > 0 ? '+' : ''}
                    {scenarioComparison.diffMissingParamsLots} lote(s)
                  </dd>
                </dl>
              )}
            </div>
          )}

          {/* Fase 9.2.6: Envelope Edificável 3D (integrado à seleção de lotes em A. Lotes) */}
          {envelopeParams && onUpdateEnvelopeParams && (
            <BuildableEnvelope3DSection
              selectedLot={envelopeSelectedLot}
              params={envelopeParams}
              onUpdateParams={onUpdateEnvelopeParams}
              result={envelopeResult}
              visible={envelopeVisible}
              onToggleVisible={(next) => onToggleEnvelopeVisible?.(next)}
              pickingFrontEdge={pickingEnvelopeFrontEdge}
              onTogglePickingFrontEdge={(next) => onTogglePickingEnvelopeFrontEdge?.(next)}
              onToggleFrontEdgeIndex={(idx) => onToggleEnvelopeFrontEdgeIndex?.(idx)}
              onFocusCameraPreset={(preset) => onFocusEnvelopeCameraPreset?.(preset)}
              scenarios={envelopeScenarios}
              onSaveScenario={(name) => onSaveEnvelopeScenario?.(name)}
              onDeleteScenario={(id) => onDeleteEnvelopeScenario?.(id)}
              onExportJson={() => onExportEnvelopeJson?.()}
              onExportCsv={() => onExportEnvelopeCsv?.()}
              onExportGlb={() => onExportEnvelopeGlb?.()}
              onExportPng={() => onExportEnvelopePng?.()}
              exportingGlb={exportingEnvelopeGlb}
              exportStatusMessage={envelopeExportStatusMessage}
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
            />
          )}
        </div>
      )}

      {/* F. PARÂMETROS, FONTES DE EDIFICAÇÕES (BDGIS) E AUDITORIA */}
      {activeSubTab === 'params-audit' && (
        <div className="space-y-3">
          {/* FONTES DE EDIFICAÇÕES (A, B, C) */}
          <section
            data-testid="building-sources-section"
            className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/50"
          >
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-slate-800 dark:text-slate-100">
              <Database className="h-3.5 w-3.5 text-indigo-600" />
              <span>Fontes de Edificações</span>
            </div>

            {/* Fonte A — Dados Abertos PMV */}
            <label
              className={`block cursor-pointer rounded border p-2 text-[10px] ${
                activeBuildingSourceType === 'pmv-public'
                  ? 'border-teal-500 bg-white dark:bg-slate-900'
                  : 'border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/40'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                  <input
                    type="radio"
                    name="building-source"
                    checked={activeBuildingSourceType === 'pmv-public'}
                    onChange={() => onSelectActiveBuildingSource('pmv-public')}
                  />
                  Fonte A — Dados Abertos PMV (ID 20)
                </span>
                <span className="rounded bg-slate-200 px-1 py-0.5 text-[8px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  PÚBLICA
                </span>
              </div>
              <div className="mt-1 text-[9.5px] text-slate-500">
                {publicBuildingSource
                  ? `${publicBuildingSource.featureCount} feições · Sem área construída computável (cotaMDS é apenas altitude do topo).`
                  : 'Carregue um recorte PMV acima. Sem área construída computável.'}
              </div>
            </label>

            {/* Fonte B — Importação institucional BDGIS */}
            <div
              className={`rounded border p-2 text-[10px] space-y-1.5 ${
                activeBuildingSourceType === 'bdgis-file'
                  ? 'border-indigo-500 bg-white dark:bg-slate-900'
                  : 'border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/40'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                  <input
                    type="radio"
                    name="building-source"
                    disabled={!institutionalBuildingSource}
                    checked={activeBuildingSourceType === 'bdgis-file'}
                    onChange={() => onSelectActiveBuildingSource('bdgis-file')}
                  />
                  Fonte B — Arquivo institucional (BDGIS)
                </label>
                <span className="rounded bg-indigo-100 px-1 py-0.5 text-[8px] font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
                  SESSÃO
                </span>
              </div>
              <div className="text-[9.5px] text-slate-500">
                Aceita <strong>.geojson/.json</strong>, <strong>Shapefile .zip</strong> e{' '}
                <strong>GeoPackage .gpkg</strong>. Arquivos <code>.gdb</code> devem ser convertidos via QGIS/ogr2ogr.
              </div>
              <input
                ref={buildingFileRef}
                type="file"
                accept=".geojson,.json,.zip,.gpkg,.gdb"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportInstitutionalFile(f);
                  e.target.value = '';
                }}
              />
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => buildingFileRef.current?.click()}
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-indigo-300 bg-indigo-50 py-1 text-[10px] font-semibold text-indigo-900 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200"
                >
                  <Upload className="h-3 w-3" /> Importar BDGIS
                </button>
                {institutionalBuildingSource && (
                  <button
                    type="button"
                    onClick={onRemoveInstitutionalData}
                    className="flex items-center justify-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[9.5px] font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" /> Remover
                  </button>
                )}
              </div>

              {institutionalBuildingSource && (
                <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="flex items-center justify-between text-[9.5px]">
                    <span className="font-semibold truncate">
                      {institutionalBuildingSource.label}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-bold ${
                        institutionalBuildingSource.qualityLevel === 'high'
                          ? 'bg-emerald-100 text-emerald-800'
                          : institutionalBuildingSource.qualityLevel === 'partial'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {institutionalBuildingSource.hasReliableComputableArea
                        ? 'COMPUTÁVEL OK'
                        : 'INSUFICIENTE'}
                    </span>
                  </div>
                  <div className="text-[9px] text-slate-600 dark:text-slate-300">
                    {institutionalBuildingSource.featureCount} feições · {institutionalBuildingSource.crs} ·{' '}
                    {institutionalBuildingSource.qualityNote}
                  </div>
                  <div className="flex items-start gap-1 text-[9px] text-amber-800 dark:text-amber-300">
                    <Lock className="mt-0.5 h-2.5 w-2.5 shrink-0" />
                    <span>
                      Dados restritos mantidos apenas na memória desta sessão (não são gravados em IndexedDB ou localStorage).
                    </span>
                  </div>
                  <details className="text-[9.5px]">
                    <summary className="cursor-pointer font-semibold text-indigo-700 dark:text-indigo-300">
                      Mapear atributos ({institutionalBuildingSource.availableFields.length} campos)
                    </summary>
                    <div className="mt-1.5 space-y-1">
                      {MAPPING_FIELDS.map((mf) => (
                        <label
                          key={mf.key}
                          className="grid grid-cols-2 items-center gap-1 text-[9px]"
                        >
                          <span className="truncate text-slate-600 dark:text-slate-300">
                            {mf.label}
                            {mf.critical ? ' *' : ''}
                          </span>
                          <select
                            value={institutionalBuildingSource.mapping[mf.key] || ''}
                            onChange={(e) =>
                              onUpdateBuildingMapping({[mf.key]: e.target.value})
                            }
                            className="rounded border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="">(não mapeado)</option>
                            {institutionalBuildingSource.availableFields.map((fld) => (
                              <option key={fld} value={fld}>
                                {fld}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </details>
                </div>
              )}
            </div>

            {/* Fonte C — BDGIS Institucional (SQL Server com Autenticação Windows) */}
            <div
              data-testid="bdgis-sql-source-card"
              className={`rounded border p-2 text-[10px] space-y-2 ${
                activeBuildingSourceType === 'bdgis-enterprise'
                  ? 'border-indigo-500 bg-white dark:bg-slate-900'
                  : 'border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/40'
              }`}
            >
              <div className="flex items-start justify-between gap-1.5">
                <label className="flex cursor-pointer items-start gap-1.5 font-semibold text-slate-900 dark:text-white">
                  <input
                    type="radio"
                    name="building-source"
                    disabled={!bdgisSqlBuildingSource}
                    checked={activeBuildingSourceType === 'bdgis-enterprise'}
                    onChange={() => onSelectActiveBuildingSource('bdgis-enterprise')}
                    className="mt-0.5"
                  />
                  <span>Fonte C — BDGIS Institucional (SQL Server)</span>
                </label>
                {(() => {
                  const st = bdgisConnectorState?.status ?? 'awaiting-institutional-config';
                  const badgeClass =
                    st === 'connected'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                      : st === 'unauthenticated' || st === 'unauthorized' || st === 'unavailable'
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300';
                  return (
                    <span
                      data-testid="bdgis-sql-status-badge"
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[8px] font-bold uppercase ${badgeClass}`}
                    >
                      {st === 'connected'
                        ? 'CONECTADO'
                        : st === 'awaiting-institutional-config'
                          ? 'AGUARDANDO TI'
                          : st === 'connecting'
                            ? 'CONECTANDO'
                            : st === 'unauthenticated'
                              ? 'SEM AUTH'
                              : st === 'unauthorized'
                                ? 'SEM PERMISSÃO'
                                : 'INDISPONÍVEL'}
                    </span>
                  );
                })()}
              </div>

              {(() => {
                const st = bdgisConnectorState?.status ?? 'awaiting-institutional-config';
                const statusLabel = formatBdgisStatusLabel(st);
                const isConnected = st === 'connected';
                const isConfigured = Boolean(bdgisConnectorState?.apiOriginConfigured);
                const selectedLayer =
                  bdgisConnectorState?.authorizedLayers.find(
                    (l) => l.id === bdgisConnectorState.selectedLayerId,
                  ) ?? bdgisConnectorState?.authorizedLayers[0] ?? null;

                return (
                  <div className="space-y-1.5 text-[9.5px]">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <span>
                        Status: <strong className="text-slate-900 dark:text-white">{statusLabel}</strong>
                      </span>
                    </div>

                    <p className="text-[9px] text-slate-500">
                      Conexão institucional somente leitura via API intermediária segura (<strong>navegador → API institucional → SQL Server</strong>). Nenhuma senha Windows é solicitada no GeoVix e o acesso direto ao banco não é permitido.
                    </p>

                    <div className="flex gap-1.5">
                      {!isConnected ? (
                        <button
                          type="button"
                          disabled={st === 'connecting'}
                          onClick={() => onConnectBdgisWindows?.()}
                          className="flex flex-1 items-center justify-center gap-1 rounded border border-indigo-300 bg-indigo-50 py-1 text-[9.5px] font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
                        >
                          <ShieldCheck className="h-3 w-3" /> Conectar usando Windows
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={!selectedLayer}
                            onClick={() => onQueryBdgisBuildings?.()}
                            className="flex flex-1 items-center justify-center gap-1 rounded bg-indigo-700 py-1 text-[9.5px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-45"
                          >
                            <RefreshCw className="h-3 w-3" /> Consultar edificações
                          </button>
                          <button
                            type="button"
                            onClick={() => onDisconnectBdgis?.()}
                            className="flex items-center justify-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[9.5px] font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            Desconectar
                          </button>
                        </>
                      )}
                    </div>

                    {!isConfigured && (
                      <div className="rounded border border-amber-200 bg-amber-50/70 p-1.5 text-[9px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                        <strong>API institucional ainda não implantada.</strong> As Fontes A (PMV público) e B (arquivos locais BDGIS) permanecem totalmente operacionais.
                      </div>
                    )}

                    {bdgisConnectorState?.errorMessage && (
                      <div className="rounded border border-rose-200 bg-rose-50 p-1.5 text-[9px] text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
                        {bdgisConnectorState.errorMessage}
                      </div>
                    )}

                    <div className="rounded border border-slate-200 bg-slate-50/80 p-1.5 text-[9px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300 space-y-0.5">
                      <div>
                        Modelo previsto:{' '}
                        <strong>
                          {formatBdgisAccessModelLabel(
                            bdgisConnectorState?.session?.accessModel ??
                              bdgisConnectorState?.accessModel ??
                              'delegated-windows-identity',
                          )}
                        </strong>
                      </div>
                      {bdgisConnectorState?.session?.authenticated && (
                        <>
                          <div>
                            Identidade:{' '}
                            <strong className="font-mono-tabular">
                              {bdgisConnectorState.session.displayName ||
                                bdgisConnectorState.session.userIdentity ||
                                'Não informada'}
                            </strong>
                          </div>
                          <div>
                            Permissões:{' '}
                            <span className="font-mono-tabular">
                              {bdgisConnectorState.session.permissions.length > 0
                                ? bdgisConnectorState.session.permissions.join(', ')
                                : 'nenhuma explícita'}
                            </span>
                          </div>
                        </>
                      )}
                      {bdgisConnectorState?.lastUpdatedAt && (
                        <div>
                          Atualização:{' '}
                          <span className="font-mono-tabular">
                            {new Date(bdgisConnectorState.lastUpdatedAt).toLocaleString('pt-BR')}
                          </span>
                        </div>
                      )}
                      <div>
                        Registros consultados:{' '}
                        <strong className="font-mono-tabular">
                          {bdgisConnectorState?.lastQueriedCount ?? 0}
                        </strong>
                      </div>
                    </div>

                    {isConnected && bdgisConnectorState && bdgisConnectorState.authorizedLayers.length > 0 && (
                      <div className="space-y-1.5">
                        <label className="block space-y-0.5 text-[9px]">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Camadas autorizadas ({bdgisConnectorState.authorizedLayers.length})
                          </span>
                          <select
                            value={selectedLayer?.id ?? ''}
                            onChange={(e) => onSelectBdgisLayer?.(e.target.value)}
                            className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
                          >
                            {bdgisConnectorState.authorizedLayers.map((lyr) => (
                              <option key={lyr.id} value={lyr.id}>
                                {lyr.label} ({lyr.geometryType} · {lyr.crs})
                              </option>
                            ))}
                          </select>
                        </label>

                        {selectedLayer && selectedLayer.fields.length > 0 && (
                          <details className="rounded border border-slate-200 bg-slate-50 p-1.5 text-[9px] dark:border-slate-700 dark:bg-slate-800/40">
                            <summary className="cursor-pointer font-semibold text-indigo-700 dark:text-indigo-300">
                              Metadados dos campos ({selectedLayer.fields.length})
                            </summary>
                            <div className="mt-1 max-h-28 space-y-0.5 overflow-y-auto font-mono-tabular">
                              {selectedLayer.fields.map((fld) => (
                                <div key={fld.name} className="flex justify-between gap-2">
                                  <span className="truncate font-semibold">{fld.name}</span>
                                  <span className="shrink-0 text-slate-500">{fld.dataType}</span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    )}

                    {/* Reutiliza exatamente o mecanismo de mapeamento de atributos da Fonte B */}
                    {bdgisSqlBuildingSource && (
                      <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-slate-800/50">
                        <div className="flex items-center justify-between text-[9px]">
                          <span className="truncate font-semibold">
                            {bdgisSqlBuildingSource.label}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-bold ${
                              bdgisSqlBuildingSource.hasReliableComputableArea
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {bdgisSqlBuildingSource.hasReliableComputableArea
                              ? 'COMPUTÁVEL OK'
                              : 'REVISAR MAPEAM.'}
                          </span>
                        </div>
                        <div className="flex items-start gap-1 text-[9px] text-amber-800 dark:text-amber-300">
                          <Lock className="mt-0.5 h-2.5 w-2.5 shrink-0" />
                          <span>
                            Dados restritos mantidos apenas na memória desta sessão (não são gravados em IndexedDB ou localStorage).
                          </span>
                        </div>
                        <details className="text-[9.5px]">
                          <summary className="cursor-pointer font-semibold text-indigo-700 dark:text-indigo-300">
                            Mapear atributos ({bdgisSqlBuildingSource.availableFields.length} campos)
                          </summary>
                          <div className="mt-1.5 space-y-1">
                            {MAPPING_FIELDS.map((mf) => (
                              <label
                                key={mf.key}
                                className="grid grid-cols-2 items-center gap-1 text-[9px]"
                              >
                                <span className="truncate text-slate-600 dark:text-slate-300">
                                  {mf.label}
                                  {mf.critical ? ' *' : ''}
                                </span>
                                <select
                                  value={bdgisSqlBuildingSource.mapping[mf.key] || ''}
                                  onChange={(e) =>
                                    onUpdateBdgisSqlMapping?.({[mf.key]: e.target.value})
                                  }
                                  className="rounded border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-900"
                                >
                                  <option value="">(não mapeado)</option>
                                  {bdgisSqlBuildingSource.availableFields.map((fld) => (
                                    <option key={fld} value={fld}>
                                      {fld}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ))}
                          </div>
                        </details>
                      </div>
                    )}

                    {/* Compatibilidade opcional de validação ArcGIS Enterprise (legado Fase 9.2) */}
                    <details className="pt-1 text-[9px] text-slate-500">
                      <summary className="cursor-pointer hover:text-slate-700 dark:hover:text-slate-300">
                        Diagnóstico legado ArcGIS Enterprise ({showEnterprisePanel ? 'aberto' : 'recolhido'})
                      </summary>
                      <div className="mt-1.5 space-y-1">
                        <input
                          type="url"
                          value={enterpriseConfig.serviceUrl}
                          onChange={(e) => {
                            setShowEnterprisePanel(true);
                            onUpdateEnterpriseConfig({serviceUrl: e.target.value});
                          }}
                          placeholder="https://servidor-institucional/arcgis/rest/services/.../MapServer/0"
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[9px] dark:border-slate-700 dark:bg-slate-800"
                        />
                        <button
                          type="button"
                          onClick={onValidateEnterpriseConfig}
                          className="flex w-full items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <ShieldCheck className="h-3 w-3" /> Validar endpoint (HTTPS)
                        </button>
                        {enterpriseValidationMessage && (
                          <div
                            className={`rounded border p-1 text-[9px] ${
                              enterpriseValidationOk
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
                            }`}
                          >
                            {enterpriseValidationMessage}
                          </div>
                        )}
                      </div>
                    </details>
                  </div>
                );
              })()}
            </div>
          </section>

          {/* FASE 9.2.2 — MATRIZ NORMATIVA CONDICIONAL, REVISÃO E AUDITORIA */}
          <section
            data-testid="normative-rules-matrix-section"
            className="space-y-2 rounded-md border border-teal-200 bg-teal-50/40 p-2.5 dark:border-teal-900/60 dark:bg-teal-950/20"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 font-bold text-teal-950 dark:text-teal-200">
                  <Scale className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Matriz Normativa Condicional</span>
                </div>
                <div className="text-[9px] text-slate-600 dark:text-slate-400">
                  Lei nº 9.271/2018 · Anexos 2, 4, 9, 10–12 · Decreto nº 27.034/2026 (ReAC)
                </div>
              </div>
              <span className="shrink-0 rounded bg-teal-100 px-1 py-0.5 text-[8px] font-bold uppercase text-teal-900 dark:bg-teal-950 dark:text-teal-300">
                {normativeMatrix ? `${normativeMatrix.rules.length} regras` : 'Base'}
              </span>
            </div>

            <div className="rounded border border-amber-200 bg-amber-50/80 p-1.5 text-[9px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              Textos de 2018 não são presumidos como integralmente vigentes em 2026. Regras especiais não revogam regras gerais sem fundamento jurídico explícito.
            </div>

            <input
              ref={matrixFileRef}
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportNormativeMatrixFile?.(f);
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => matrixFileRef.current?.click()}
                className="flex items-center justify-center gap-1 rounded border border-teal-400 bg-teal-700 py-1 text-[9.5px] font-semibold text-white hover:bg-teal-600"
              >
                <Upload className="h-3 w-3" /> Importar Matriz
              </button>
              <button
                type="button"
                onClick={() => onExportNormativeCsvTemplate?.()}
                className="flex items-center justify-center gap-1 rounded border border-teal-300 bg-white py-1 text-[9.5px] font-semibold text-teal-900 hover:bg-teal-50 dark:border-teal-800 dark:bg-slate-900 dark:text-teal-200"
              >
                <FileSpreadsheet className="h-3 w-3" /> Modelo CSV
              </button>
              <button
                type="button"
                onClick={() => onExportNormativeMatrixJson?.()}
                className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <FileJson className="h-3 w-3" /> Exportar Matriz
              </button>
              <button
                type="button"
                onClick={() => onExportNormativeAuditJson?.()}
                className="flex items-center justify-center gap-1 rounded border border-indigo-200 bg-indigo-50 py-1 text-[9.5px] font-semibold text-indigo-900 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
              >
                <ShieldCheck className="h-3 w-3" /> Aud. Normativa
              </button>
            </div>
            {onLoadBundledPhase923Reviews && (
              <button
                type="button"
                data-testid="load-bundled-phase923-btn"
                onClick={() => onLoadBundledPhase923Reviews()}
                className="flex w-full items-center justify-center gap-1 rounded border border-amber-300 bg-amber-50 py-1 text-[9.5px] font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <RefreshCw className="h-3 w-3" /> Carregar revisão Anexos 9 e 15
              </button>
            )}

            {/* Área de revisão antes de ativar no Modo Normativo */}
            {pendingMatrixReview && (
              <div
                data-testid="normative-pending-review"
                className="space-y-1.5 rounded border border-indigo-300 bg-indigo-50/90 p-2 text-[9.5px] dark:border-indigo-800 dark:bg-indigo-950/40"
              >
                <div className="flex items-center justify-between gap-1 font-bold text-indigo-950 dark:text-indigo-200">
                  <span>Revisão pendente: {pendingMatrixReview.sourceFileName}</span>
                  <span className="rounded bg-indigo-200 px-1 py-0.5 text-[8px] uppercase text-indigo-950">
                    NÃO ATIVADA
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[9px] text-slate-700 dark:text-slate-300">
                  <dt>Regras importadas:</dt>
                  <dd className="text-right font-semibold">{pendingMatrixReview.audit.totalRules}</dd>
                  <dt>Cobertura (28 zonas):</dt>
                  <dd className="text-right">
                    {pendingMatrixReview.audit.zonesCoveredCount}/
                    {pendingMatrixReview.audit.zonesExpectedCount}
                  </dd>
                  <dt>Duplicatas / Conflitos:</dt>
                  <dd className="text-right text-rose-700 dark:text-rose-400">
                    {pendingMatrixReview.audit.duplicateIdsCount} /{' '}
                    {pendingMatrixReview.audit.conflictsCount}
                  </dd>
                  <dt>Vigência n/ confirmada:</dt>
                  <dd className="text-right">{pendingMatrixReview.audit.unconfirmedValidityCount}</dd>
                  <dt>Δ vs versão ativa:</dt>
                  <dd className="text-right">
                    +{pendingMatrixReview.comparisonWithActive.addedRuleIds.length} / ~
                    {pendingMatrixReview.comparisonWithActive.modifiedRuleIds.length} / -
                    {pendingMatrixReview.comparisonWithActive.removedRuleIds.length}
                  </dd>
                </dl>
                {pendingMatrixReview.hasLegacySimplifiedEntries && (
                  <div className="rounded border border-amber-300 bg-amber-50 p-1 text-[9px] text-amber-900">
                    Contém registros simplificados legados — não serão presumidos como normas condicionais completas.
                  </div>
                )}
                {(() => {
                  const specialRules = pendingMatrixReview.matrix.rules.filter(
                    (r) => r.ruleNature === 'special',
                  );
                  const numericNullCount = pendingMatrixReview.matrix.rules.filter(
                    (r) =>
                      r.caBasico === null &&
                      r.caMaximo === null &&
                      r.taxaOcupacao === null &&
                      r.taxaPermeabilidade === null,
                  ).length;
                  const divergences = pendingMatrixReview.matrix.documentaryDivergences ?? [];
                  return (
                    <>
                      <div className="rounded border border-amber-200 bg-amber-50/80 p-1 text-[8.5px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                        {numericNullCount}/{pendingMatrixReview.matrix.rules.length} regras sem índices numéricos preenchidos (CA/TO/TP permanecem nulos). Valores citados em observações são apenas referências documentais até conferência com o PDF oficial.
                      </div>
                      {specialRules.length > 0 && (
                        <details
                          open
                          data-testid="normative-pending-special-rules"
                          className="rounded border border-indigo-200 bg-white/80 p-1.5 text-[8.5px] dark:border-indigo-800 dark:bg-slate-900/60"
                        >
                          <summary className="cursor-pointer font-semibold text-indigo-900 dark:text-indigo-200">
                            Regras especiais preservadas ({specialRules.length}) — não generalizadas
                          </summary>
                          <div className="mt-1 max-h-40 space-y-1 overflow-y-auto gis-scroll">
                            {specialRules.map((r) => (
                              <div
                                key={r.idRegra}
                                className="rounded border border-indigo-100 bg-indigo-50/50 p-1 dark:border-indigo-900/60 dark:bg-indigo-950/30"
                              >
                                <div className="flex items-center justify-between gap-1 font-mono-tabular font-bold text-indigo-950 dark:text-indigo-100">
                                  <span>{r.zona} · {r.idRegra}</span>
                                  <span className="text-[7.5px] uppercase text-amber-800 dark:text-amber-300">
                                    Especial
                                  </span>
                                </div>
                                <div className="text-slate-700 dark:text-slate-300">
                                  {r.areaLoteMax !== null ? `Área máx. lote: ${r.areaLoteMax} m² · ` : ''}
                                  CA: {r.caBasico ?? 'nulo'}/{r.caMaximo ?? 'nulo'} · TO:{' '}
                                  {r.taxaOcupacao ?? 'nula'} · TP: {r.taxaPermeabilidade ?? 'nula'}
                                </div>
                                {r.condicoesEspaciais.specialConditions && (
                                  <div className="text-slate-600 dark:text-slate-400">
                                    Condições: {r.condicoesEspaciais.specialConditions}
                                  </div>
                                )}
                                {r.observacoes && (
                                  <div className="mt-0.5 text-[8px] italic text-slate-600 dark:text-slate-400">
                                    Ref. documental: {r.observacoes}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                      {divergences.length > 0 && (
                        <details
                          data-testid="normative-pending-divergences"
                          className="rounded border border-amber-200 bg-amber-50/75 p-1.5 text-[8.5px] dark:border-amber-900/50 dark:bg-amber-950/30"
                        >
                          <summary className="cursor-pointer font-semibold text-amber-900 dark:text-amber-200">
                            Pendências / divergências documentais ({divergences.length})
                          </summary>
                          <div className="mt-1 space-y-1">
                            {divergences.map((d) => (
                              <div key={d.id} className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                                <div className="font-semibold text-slate-800 dark:text-slate-100">
                                  {d.documentRef} · <span className="uppercase">{d.status}</span>
                                </div>
                                <div className="text-slate-600 dark:text-slate-300">{d.notes}</div>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </>
                  );
                })()}
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onApprovePendingMatrix?.()}
                    className="flex flex-1 items-center justify-center gap-1 rounded bg-teal-700 py-1 text-[9.5px] font-semibold text-white hover:bg-teal-600"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Ativar no Modo Normativo
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscardPendingMatrix?.()}
                    className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    Descartar
                  </button>
                </div>
              </div>
            )}

            {/* Resumo da auditoria da matriz ativa */}
            {matrixAuditReport && (
              <dl className="grid grid-cols-2 gap-y-0.5 rounded border border-slate-200 bg-white/80 p-1.5 font-mono-tabular text-[9px] dark:border-slate-800 dark:bg-slate-900/60">
                <dt className="text-slate-500">Cobertura zonas:</dt>
                <dd className="text-right">
                  {matrixAuditReport.zonesCoveredCount}/{matrixAuditReport.zonesExpectedCount}
                </dd>
                <dt className="text-slate-500">Zonas c/ múltiplas regras:</dt>
                <dd className="text-right">{matrixAuditReport.zonesWithMultipleRulesCount}</dd>
                <dt className="text-slate-500">Oficiais verificadas:</dt>
                <dd className="text-right text-emerald-700 dark:text-emerald-400">
                  {matrixAuditReport.verifiedRulesCount}
                </dd>
                <dt className="text-slate-500">Pendentes / Requer valid.:</dt>
                <dd className="text-right">
                  {matrixAuditReport.pendingValidationRulesCount} /{' '}
                  {matrixAuditReport.requiresValidationRulesCount}
                </dd>
                <dt className="text-slate-500">Conflitos / Duplicatas:</dt>
                <dd className="text-right font-semibold text-rose-700 dark:text-rose-400">
                  {matrixAuditReport.conflictsCount} / {matrixAuditReport.duplicateIdsCount}
                </dd>
                <dt className="text-slate-500">Vigência não confirmada:</dt>
                <dd className="text-right">{matrixAuditReport.unconfirmedValidityCount}</dd>
              </dl>
            )}

            {matrixComparison && (
              <div className="rounded border border-slate-200 bg-white/70 p-1.5 font-mono-tabular text-[9px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
                Comparação {matrixComparison.baseVersion} → {matrixComparison.nextVersion}: +
                {matrixComparison.addedRuleIds.length} adic., ~
                {matrixComparison.modifiedRuleIds.length} alt., -
                {matrixComparison.removedRuleIds.length} rem.
              </div>
            )}

            <details className="rounded border border-slate-200 bg-white/70 p-1.5 text-[9px] dark:border-slate-800 dark:bg-slate-900/50">
              <summary className="cursor-pointer font-semibold text-teal-800 dark:text-teal-300">
                Catálogo legal de referência ({VITORIA_NORMATIVE_DOCUMENTS_CATALOG.length} documentos)
              </summary>
              <div className="mt-1 space-y-1">
                {VITORIA_NORMATIVE_DOCUMENTS_CATALOG.map((doc) => (
                  <div
                    key={doc.id}
                    className="rounded border border-slate-100 bg-slate-50/70 p-1 dark:border-slate-800 dark:bg-slate-950/40"
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {doc.title}
                    </div>
                    <div className="text-[8.5px] text-slate-500">{doc.notes}</div>
                  </div>
                ))}
              </div>
            </details>

            {normativeMatrix && (
              <details className="rounded border border-slate-200 bg-white/70 p-1.5 text-[9px] dark:border-slate-800 dark:bg-slate-900/50">
                <summary className="cursor-pointer font-semibold text-indigo-800 dark:text-indigo-300">
                  Explorar regras condicionais ({filteredMatrixRules.length})
                </summary>
                <input
                  type="text"
                  value={ruleFilter}
                  onChange={(e) => setRuleFilter(e.target.value)}
                  placeholder="Filtrar id, zona, uso ou lei..."
                  className="mt-1 w-full rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] dark:border-slate-700 dark:bg-slate-800"
                />
                <div className="mt-1 max-h-40 space-y-1 overflow-y-auto gis-scroll">
                  {filteredMatrixRules.slice(0, 60).map((r) => (
                    <div
                      key={r.idRegra}
                      className="rounded border border-slate-200 bg-slate-50/80 p-1 font-mono-tabular dark:border-slate-800 dark:bg-slate-950/50"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {r.zona} · {r.idRegra}
                        </span>
                        <span className="text-[8px] uppercase text-amber-800 dark:text-amber-300">
                          {r.statusValidacao === 'official-verified'
                            ? 'Verificada'
                            : r.statusValidacao === 'simulation-hypothetical'
                              ? 'Simulação'
                              : 'Requer valid.'}
                        </span>
                      </div>
                      <div className="text-[8.5px] text-slate-600 dark:text-slate-400">
                        Uso: {r.categoriaUso || 'todos'} · Via: {r.hierarquiaViaria || 'qualquer'} ·
                        CA: {r.caBasico ?? 'pend.'}/{r.caMaximo ?? 'pend.'} · TO:{' '}
                        {r.taxaOcupacao ?? 'pend.'} · TP: {r.taxaPermeabilidade ?? 'pend.'}
                      </div>
                      <div className="truncate text-[8px] text-slate-500">
                        {r.referenciaLegal || 'Sem fonte'} {r.anexo ? `· ${r.anexo}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {normativeMatrix?.documentaryDivergences &&
              normativeMatrix.documentaryDivergences.length > 0 && (
                <details
                  data-testid="normative-active-divergences"
                  className="rounded border border-amber-200 bg-amber-50/70 p-1.5 text-[9px] dark:border-amber-900/50 dark:bg-amber-950/30"
                >
                  <summary className="cursor-pointer font-semibold text-amber-900 dark:text-amber-200">
                    Divergências / pendências documentais ({normativeMatrix.documentaryDivergences.length})
                  </summary>
                  <div className="mt-1 space-y-1">
                    {normativeMatrix.documentaryDivergences.map((d) => (
                      <div key={d.id} className="rounded bg-white/75 p-1 text-[8.5px] dark:bg-slate-900/50">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">
                          {d.field} · <span className="uppercase">{d.status}</span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300">{d.notes}</div>
                      </div>
                    ))}
                  </div>
                </details>
              )}

            <div className="rounded border border-slate-200 bg-white/70 p-1.5 text-[8.5px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
              <strong>Integração preparatória:</strong> saídas para <strong>Simulação 3D</strong> têm caráter de estudo preliminar (CA sozinho não define volume permitido) e o módulo <strong>ReAC</strong> mantém o potencial ordinário separado do transferível sem emitir certificados nem aplicar ZEIU 1 automaticamente.
            </div>
          </section>

          {/* FASE 9.2.4 — CONSOLIDAÇÃO PRELIMINAR DOS ÍNDICES DO ANEXO 9 (TABELAS 01 E 02) */}
          <section
            data-testid="annex9-indices-review-section"
            className="space-y-2 rounded-md border border-amber-300 bg-amber-50/40 p-2.5 dark:border-amber-900/60 dark:bg-amber-950/15"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 font-bold text-amber-950 dark:text-amber-200">
                  <Scale className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400" />
                  <span>Anexo 9 — Índices Preliminares (T1/T2)</span>
                </div>
                <div className="text-[9px] text-slate-600 dark:text-slate-400">
                  Consolidação auxiliar em revisão · não substitui regras especiais
                </div>
              </div>
              <span className="shrink-0 rounded bg-amber-200 px-1 py-0.5 text-[8px] font-bold uppercase text-amber-950 dark:bg-amber-900/70 dark:text-amber-100">
                NÃO ATIVADA
              </span>
            </div>

            <div className="rounded border border-amber-300 bg-amber-50/90 p-1.5 text-[8.5px] text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
              {annex9Consolidation?.validityWarning ??
                'Transcrições preliminares (Lei nº 9.271/2018 — Anexo 9). Vigência em 2026 e alterações legislativas posteriores não verificadas; não ativar automaticamente no Modo Normativo.'}
            </div>

            <input
              ref={annex9T1FileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportAnnex9Table01File?.(f);
                e.target.value = '';
              }}
            />
            <input
              ref={annex9T2FileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportAnnex9Table02File?.(f);
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => annex9T1FileRef.current?.click()}
                className="flex items-center justify-center gap-1 rounded border border-amber-400 bg-amber-700 py-1 text-[9.5px] font-semibold text-white hover:bg-amber-600"
              >
                <Upload className="h-3 w-3" /> Importar Tabela 01
              </button>
              <button
                type="button"
                onClick={() => annex9T2FileRef.current?.click()}
                className="flex items-center justify-center gap-1 rounded border border-amber-300 bg-white py-1 text-[9.5px] font-semibold text-amber-950 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
              >
                <Upload className="h-3 w-3" /> Importar T2 (ZEIS/ZOL)
              </button>
              {onLoadBundledPhase924Annex9 && (
                <button
                  type="button"
                  data-testid="load-bundled-phase924-btn"
                  onClick={() => onLoadBundledPhase924Annex9()}
                  className="flex items-center justify-center gap-1 rounded border border-amber-300 bg-amber-50 py-1 text-[9.5px] font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <RefreshCw className="h-3 w-3" /> Carregar T1/T2 v01
                </button>
              )}
              <button
                type="button"
                disabled={!annex9Consolidation}
                onClick={() => onExportAnnex9ConsolidationJson?.()}
                className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <FileJson className="h-3 w-3" /> Exportar Diagnóstico
              </button>
            </div>

            {annex9Consolidation ? (
              <div className="space-y-1.5 text-[9px]">
                {/* Diagnóstico de cobertura */}
                <div
                  data-testid="annex9-coverage-summary"
                  className="grid grid-cols-4 gap-1 font-mono-tabular text-center"
                >
                  <div className="rounded border border-emerald-200 bg-emerald-50 p-1 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                    <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                      {annex9Consolidation.coverageSummary.complete}
                    </div>
                    <div className="text-[7.5px] text-emerald-900 dark:text-emerald-200">Completas</div>
                  </div>
                  <div className="rounded border border-amber-200 bg-amber-50 p-1 dark:border-amber-900/60 dark:bg-amber-950/30">
                    <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      {annex9Consolidation.coverageSummary.conditional}
                    </div>
                    <div className="text-[7.5px] text-amber-900 dark:text-amber-200">Condicionais</div>
                  </div>
                  <div className="rounded border border-sky-200 bg-sky-50 p-1 dark:border-sky-900/60 dark:bg-sky-950/30">
                    <div className="text-[11px] font-bold text-sky-800 dark:text-sky-300">
                      {annex9Consolidation.coverageSummary.partial}
                    </div>
                    <div className="text-[7.5px] text-sky-900 dark:text-sky-200">Parciais</div>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/60">
                    <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      {annex9Consolidation.coverageSummary.unavailable}
                    </div>
                    <div className="text-[7.5px] text-slate-600 dark:text-slate-300">Indispon.</div>
                  </div>
                </div>

                {/* Contagem por tipo de célula */}
                <dl className="grid grid-cols-2 gap-y-0.5 rounded border border-slate-200 bg-white/80 p-1.5 font-mono-tabular text-[8.5px] dark:border-slate-800 dark:bg-slate-900/50">
                  <dt className="text-slate-500">Registros processados:</dt>
                  <dd className="text-right font-semibold">
                    {annex9Consolidation.totalRecordsProcessed} ({annex9Consolidation.uniqueZonesCovered}/
                    {annex9Consolidation.matrixTotalZones} zonas)
                  </dd>
                  <dt className="text-slate-500">Numéricos / NA:</dt>
                  <dd className="text-right">
                    {annex9Consolidation.parameterCounts.numeric} / {annex9Consolidation.parameterCounts.na}
                  </dd>
                  <dt className="text-slate-500">Remissões Anexo / Isento:</dt>
                  <dd className="text-right">
                    {annex9Consolidation.parameterCounts.annexRef} / {annex9Consolidation.parameterCounts.exempt}
                  </dd>
                  <dt className="text-slate-500">Condicionais / Nulos:</dt>
                  <dd className="text-right">
                    {annex9Consolidation.parameterCounts.conditionalText} / {annex9Consolidation.parameterCounts.null}
                  </dd>
                  <dt className="text-slate-500">Regras especiais preserv.:</dt>
                  <dd className="text-right font-semibold text-indigo-800 dark:text-indigo-300">
                    {annex9Consolidation.preservedSpecialRuleIds.length}
                  </dd>
                </dl>

                {/* Incompatibilidades e alertas */}
                {annex9Consolidation.incompatibilities.length > 0 && (
                  <details
                    open
                    data-testid="annex9-incompatibilities"
                    className="rounded border border-rose-200 bg-rose-50/70 p-1.5 text-[8.5px] dark:border-rose-900/50 dark:bg-rose-950/25"
                  >
                    <summary className="cursor-pointer font-semibold text-rose-900 dark:text-rose-200">
                      Incompatibilidades e alertas ({annex9Consolidation.incompatibilities.length})
                    </summary>
                    <div className="mt-1 max-h-36 space-y-1 overflow-y-auto gis-scroll">
                      {annex9Consolidation.incompatibilities.map((inc) => (
                        <div
                          key={inc.id}
                          className="rounded border border-rose-100 bg-white/85 p-1 dark:border-rose-900/40 dark:bg-slate-900/60"
                        >
                          <div className="flex items-center justify-between gap-1 font-semibold text-slate-900 dark:text-slate-100">
                            <span>{inc.zona ?? inc.sourceTable}</span>
                            <span
                              className={`text-[7.5px] uppercase ${
                                inc.severity === 'critical'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : inc.severity === 'warning'
                                    ? 'text-amber-800 dark:text-amber-300'
                                    : 'text-slate-500'
                              }`}
                            >
                              {inc.severity}
                            </span>
                          </div>
                          <div className="text-[8px] text-slate-700 dark:text-slate-300">
                            {inc.description}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {/* Prévia Tabela 01 */}
                {annex9Consolidation.table01 && (
                  <details
                    data-testid="annex9-table01-preview"
                    className="rounded border border-slate-200 bg-white/80 p-1.5 text-[8.5px] dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <summary className="cursor-pointer font-semibold text-slate-800 dark:text-slate-100">
                      Tabela 01 — Índices por zona e uso ({annex9Consolidation.table01.records.length})
                    </summary>
                    <div className="mt-1 max-h-48 overflow-auto rounded border border-slate-200 dark:border-slate-800 gis-scroll">
                      <table className="w-full whitespace-nowrap text-left font-mono-tabular text-[7.5px]">
                        <thead className="sticky top-0 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          <tr>
                            <th className="px-1 py-0.5">Zona</th>
                            <th className="px-1 py-0.5 text-right">R1-3</th>
                            <th className="px-1 py-0.5 text-right">Misto</th>
                            <th className="px-1 py-0.5 text-right">Hotel</th>
                            <th className="px-1 py-0.5 text-right">N.Res</th>
                            <th className="px-1 py-0.5 text-right">TO%</th>
                            <th className="px-1 py-0.5 text-right">TP%</th>
                            <th className="px-1 py-0.5">Frontal</th>
                            <th className="px-1 py-0.5">Lat/Fund</th>
                          </tr>
                        </thead>
                        <tbody>
                          {annex9Consolidation.table01.records.map((rec) => (
                            <tr
                              key={rec.zona}
                              className="border-t border-slate-100 dark:border-slate-800"
                            >
                              <td className="px-1 py-0.5 font-bold text-slate-900 dark:text-slate-100">
                                {rec.zona}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(rec.caResidencialR1R2R3)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(rec.caMistoR4)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(rec.caHotelAparthotel)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(rec.caNaoResidencial)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(rec.taxaOcupacaoMaximaPct)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(rec.taxaPermeabilidadeMinimaPct)}
                              </td>
                              <td className="px-1 py-0.5">
                                {renderAnnex9CellBadge(rec.afastamentoFrontal)}
                              </td>
                              <td className="px-1 py-0.5">
                                {renderAnnex9CellBadge(rec.afastamentoLateralFundos)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}

                {/* Prévia Tabela 02 ZEIS/ZOL */}
                {annex9Consolidation.table02 && (
                  <details
                    open
                    data-testid="annex9-table02-preview"
                    className="rounded border border-indigo-200 bg-white/80 p-1.5 text-[8.5px] dark:border-indigo-800 dark:bg-slate-900/60"
                  >
                    <summary className="cursor-pointer font-semibold text-indigo-900 dark:text-indigo-200">
                      Tabela 02 — ZEIS/ZOL ({annex9Consolidation.table02.rules.length} regras)
                    </summary>
                    <div className="mt-1 max-h-40 overflow-auto rounded border border-indigo-100 dark:border-indigo-900/60 gis-scroll">
                      <table className="w-full whitespace-nowrap text-left font-mono-tabular text-[7.5px]">
                        <thead className="sticky top-0 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200">
                          <tr>
                            <th className="px-1 py-0.5">Zona</th>
                            <th className="px-1 py-0.5">Faixa</th>
                            <th className="px-1 py-0.5 text-right">R1-3</th>
                            <th className="px-1 py-0.5 text-right">Misto</th>
                            <th className="px-1 py-0.5 text-right">N.Res</th>
                            <th className="px-1 py-0.5 text-right">TO%</th>
                            <th className="px-1 py-0.5 text-right">TP%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {annex9Consolidation.table02.rules.map((r, i) => (
                            <tr
                              key={`${r.zona}-${r.faixaLote}-${i}`}
                              className="border-t border-slate-100 dark:border-slate-800"
                            >
                              <td className="px-1 py-0.5 font-bold">{r.zona}</td>
                              <td className="px-1 py-0.5 text-slate-600 dark:text-slate-300">
                                {r.faixaLote}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(r.caR1R2R3)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(r.caMistoR4)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(r.caNaoResidencial)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(r.taxaOcupacaoPct)}
                              </td>
                              <td className="px-1 py-0.5 text-right">
                                {renderAnnex9CellBadge(r.taxaPermeabilidadePct)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}

                {/* Diagnóstico detalhado das 28 zonas */}
                <details
                  data-testid="annex9-coverage-list"
                  className="rounded border border-slate-200 bg-white/80 p-1.5 text-[8.5px] dark:border-slate-800 dark:bg-slate-900/60"
                >
                  <summary className="cursor-pointer font-semibold text-slate-800 dark:text-slate-100">
                    Diagnóstico por zona ({annex9Consolidation.coverageEntries.length} zonas)
                  </summary>
                  <div className="mt-1 max-h-44 space-y-1 overflow-y-auto gis-scroll">
                    {annex9Consolidation.coverageEntries.map((entry) => (
                      <div
                        key={entry.zona}
                        className="rounded border border-slate-100 bg-slate-50/70 p-1 dark:border-slate-800 dark:bg-slate-950/40"
                      >
                        <div className="flex items-center justify-between gap-1 font-mono-tabular font-bold">
                          <span>{entry.zona}</span>
                          <span className="text-[7.5px] uppercase text-slate-600 dark:text-slate-300">
                            {entry.coverageStatus === 'complete'
                              ? 'Completa'
                              : entry.coverageStatus === 'conditional'
                                ? 'Condicional'
                                : entry.coverageStatus === 'partial'
                                  ? 'Parcial'
                                  : 'Indisponível'}
                          </span>
                        </div>
                        <div className="text-[8px] text-slate-600 dark:text-slate-400">
                          {entry.reasons.join(' ')}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            ) : (
              <div className="rounded border border-dashed border-amber-300 bg-white/60 p-2 text-center text-[9px] text-slate-500 dark:border-amber-800 dark:bg-slate-900/30">
                Nenhuma transcrição de índices carregada. Importe a Tabela 01 e/ou Tabela 02 (ZEIS/ZOL).
              </div>
            )}
          </section>

          {/* FASE 9.2.5 — COBERTURA DE PARÂMETROS PARA CÁLCULO E AUDITORIA 26×31 */}
          <section
            data-testid="normative-calc-coverage-report"
            className="space-y-2 rounded-md border border-sky-200 bg-sky-50/35 p-2.5 dark:border-sky-900/60 dark:bg-sky-950/20"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-sky-950 dark:text-sky-200">
                  Cobertura para Cálculo & Auditoria (26×31)
                </div>
                <div className="text-[9px] text-slate-600 dark:text-slate-400">
                  Simulação Técnica preliminar · não homologa regras normativas
                </div>
              </div>
              <span className="shrink-0 rounded bg-sky-100 px-1 py-0.5 text-[7.5px] font-bold uppercase text-sky-900 dark:bg-sky-900/60 dark:text-sky-200">
                Fase 9.2.5
              </span>
            </div>

            {calcCoverageReport && calcCoverageReport.totalZones > 0 ? (
              <div className="grid grid-cols-4 gap-1 text-center font-mono-tabular text-[8px]">
                <div className="rounded border border-emerald-200 bg-emerald-50 p-1 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                  <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                    {calcCoverageReport.summary.calculavel}
                  </div>
                  <div>Calculável</div>
                </div>
                <div className="rounded border border-amber-200 bg-amber-50 p-1 dark:border-amber-900/60 dark:bg-amber-950/30">
                  <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                    {calcCoverageReport.summary.condicionado}
                  </div>
                  <div>Condicion.</div>
                </div>
                <div className="rounded border border-sky-200 bg-sky-50 p-1 dark:border-sky-900/60 dark:bg-sky-950/30">
                  <div className="text-[11px] font-bold text-sky-800 dark:text-sky-300">
                    {calcCoverageReport.summary.incompleto}
                  </div>
                  <div>Incompleto</div>
                </div>
                <div className="rounded border border-rose-200 bg-rose-50 p-1 dark:border-rose-900/60 dark:bg-rose-950/30">
                  <div className="text-[11px] font-bold text-rose-800 dark:text-rose-300">
                    {calcCoverageReport.summary.indisponivel}
                  </div>
                  <div>Indispon.</div>
                </div>
              </div>
            ) : (
              <div className="rounded border border-dashed border-sky-200 bg-white/60 p-1.5 text-center text-[8.5px] text-slate-500">
                Aguardando carregamento das transcrições do Anexo 9 (T1/T2).
              </div>
            )}

            {matrixLinkAudit && (
              <div className="space-y-1 text-[8.5px]">
                <dl className="grid grid-cols-2 gap-y-0.5 rounded border border-slate-200 bg-white/85 p-1.5 font-mono-tabular dark:border-slate-800 dark:bg-slate-900/50">
                  <dt className="text-slate-500">Correspondência (T1+T2 → Matriz):</dt>
                  <dd className="text-right font-semibold">
                    {matrixLinkAudit.linkedRecordsCount}/{matrixLinkAudit.totalTranscriptionRecords} →{' '}
                    {matrixLinkAudit.totalMatrixRules} regras
                  </dd>
                  <dt className="text-slate-500">Regras especiais preservadas:</dt>
                  <dd className="text-right font-semibold text-indigo-800 dark:text-indigo-300">
                    {matrixLinkAudit.preservedSpecialRuleIds.length}
                  </dd>
                  <dt className="text-slate-500">Conflitos / Duplicidades:</dt>
                  <dd className="text-right text-rose-700 dark:text-rose-400">
                    {matrixLinkAudit.conflicts.length} / {matrixLinkAudit.duplicates.length}
                  </dd>
                  <dt className="text-slate-500">Lacunas / Precedência pend.:</dt>
                  <dd className="text-right">
                    {matrixLinkAudit.gaps.length} / {matrixLinkAudit.unresolvedPrecedence.length}
                  </dd>
                </dl>

                {matrixLinkAudit.unresolvedPrecedence.length > 0 && (
                  <details className="rounded border border-amber-200 bg-amber-50/75 p-1.5 text-[8px] dark:border-amber-900/50 dark:bg-amber-950/30">
                    <summary className="cursor-pointer font-semibold text-amber-900 dark:text-amber-200">
                      Precedências não resolvidas ({matrixLinkAudit.unresolvedPrecedence.length})
                    </summary>
                    <ul className="mt-1 list-disc space-y-0.5 pl-3 text-slate-700 dark:text-slate-300">
                      {matrixLinkAudit.unresolvedPrecedence.map((p, idx) => (
                        <li key={idx}>{p}</li>
                      ))}
                    </ul>
                  </details>
                )}

                {matrixLinkAudit.gaps.length > 0 && (
                  <details className="rounded border border-slate-200 bg-white/75 p-1.5 text-[8px] dark:border-slate-800 dark:bg-slate-900/50">
                    <summary className="cursor-pointer font-semibold text-slate-800 dark:text-slate-200">
                      Lacunas identificadas ({matrixLinkAudit.gaps.length})
                    </summary>
                    <ul className="mt-1 list-disc space-y-0.5 pl-3 text-slate-600 dark:text-slate-300">
                      {matrixLinkAudit.gaps.map((g, idx) => (
                        <li key={idx}>{g}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </section>

          {/* FASE 9.2.3 — ANEXO 15: AFASTAMENTOS POR ALTURA E ESCALONAMENTO VERTICAL */}
          <section
            data-testid="annex15-setbacks-section"
            className="space-y-2 rounded-md border border-indigo-200 bg-indigo-50/35 p-2.5 dark:border-indigo-900/60 dark:bg-indigo-950/20"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 font-bold text-indigo-950 dark:text-indigo-200">
                  <Layers className="h-3.5 w-3.5 text-indigo-700 dark:text-indigo-400" />
                  <span>Anexo 15 — Afastamentos por Altura</span>
                </div>
                <div className="text-[9px] text-slate-600 dark:text-slate-400">
                  {annex15Table?.sourceDocument || 'Lei nº 9.271/2018 — Anexo 15 (pendente)'}
                </div>
              </div>
              <span className="shrink-0 rounded bg-indigo-100 px-1 py-0.5 text-[8px] font-bold uppercase text-indigo-900 dark:bg-indigo-950 dark:text-indigo-300">
                {annex15Table ? `${annex15Table.bands.length} faixas` : '0 faixas'}
              </span>
            </div>

            <div className="rounded border border-amber-200 bg-amber-50/80 p-1.5 text-[9px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              Aplicado <strong>somente</strong> quando a regra urbanística exigir o Anexo 15. Nenhum afastamento é interpolado nem preenchido sem confirmação documental contra o PDF oficial.
            </div>

            <input
              ref={annex15FileRef}
              type="file"
              accept=".json,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportAnnex15File?.(f);
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => annex15FileRef.current?.click()}
                className="flex items-center justify-center gap-1 rounded border border-indigo-400 bg-indigo-700 py-1 text-[9.5px] font-semibold text-white hover:bg-indigo-600"
              >
                <Upload className="h-3 w-3" /> Importar Anexo 15
              </button>
              <button
                type="button"
                onClick={() => onExportAnnex15CsvTemplate?.()}
                className="flex items-center justify-center gap-1 rounded border border-indigo-300 bg-white py-1 text-[9.5px] font-semibold text-indigo-900 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200"
              >
                <FileSpreadsheet className="h-3 w-3" /> Modelo CSV
              </button>
              <button
                type="button"
                onClick={() => onExportAnnex15Json?.()}
                className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <FileJson className="h-3 w-3" /> Exportar JSON
              </button>
              <button
                type="button"
                onClick={() => onExportAnnex15Csv?.()}
                className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Download className="h-3 w-3" /> Exportar CSV
              </button>
            </div>
            <button
              type="button"
              onClick={() => onExportAnnex15AuditJson?.()}
              className="flex w-full items-center justify-center gap-1 rounded border border-indigo-200 bg-indigo-50 py-1 text-[9.5px] font-semibold text-indigo-900 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
            >
              <ShieldCheck className="h-3 w-3" /> Auditoria Anexo 15 (JSON)
            </button>

            <label className="block space-y-0.5 text-[9px]">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Regra &gt; 90 m (+0,30 m / 3,00 m) — frações incompletas:
              </span>
              <select
                value={annex15Over90mPolicy}
                onChange={(e) =>
                  onChangeAnnex15Over90mPolicy?.(e.target.value as Annex15Over90mPolicy)
                }
                className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[9px] dark:border-slate-700 dark:bg-slate-900"
              >
                {ANNEX15_OVER90M_POLICY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {pendingAnnex15Review && (
              <div
                data-testid="annex15-pending-review"
                className="space-y-1.5 rounded border border-indigo-300 bg-indigo-50/90 p-2 text-[9.5px] dark:border-indigo-800 dark:bg-indigo-950/40"
              >
                <div className="flex items-center justify-between gap-1 font-bold text-indigo-950 dark:text-indigo-200">
                  <span>Revisão pendente: {pendingAnnex15Review.sourceFileName}</span>
                  <span className="rounded bg-indigo-200 px-1 py-0.5 text-[8px] uppercase text-indigo-950">
                    NÃO ATIVADA
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[9px] text-slate-700 dark:text-slate-300">
                  <dt>Faixas importadas:</dt>
                  <dd className="text-right font-semibold">{pendingAnnex15Review.audit.totalBands}</dd>
                  <dt>Sobreposições / Lacunas:</dt>
                  <dd className="text-right text-rose-700 dark:text-rose-400">
                    {pendingAnnex15Review.audit.overlappingPairsCount} /{' '}
                    {pendingAnnex15Review.audit.gapsCount}
                  </dd>
                  <dt>Divergências abertas:</dt>
                  <dd className="text-right">{pendingAnnex15Review.audit.openDivergencesCount}</dd>
                  <dt>Δ vs versão ativa:</dt>
                  <dd className="text-right">
                    +{pendingAnnex15Review.comparisonWithActive.addedBandIds.length} / ~
                    {pendingAnnex15Review.comparisonWithActive.modifiedBandIds.length} / -
                    {pendingAnnex15Review.comparisonWithActive.removedBandIds.length}
                  </dd>
                </dl>
                {(() => {
                  const over90 = pendingAnnex15Review.table.over90mRule;
                  return (
                    <details
                      open
                      data-testid="annex15-pending-preview"
                      className="space-y-1.5 rounded border border-indigo-200 bg-white/80 p-1.5 text-[8.5px] dark:border-indigo-800 dark:bg-slate-900/60"
                    >
                      <summary className="cursor-pointer font-semibold text-indigo-900 dark:text-indigo-200">
                        Prévia das {pendingAnnex15Review.table.bands.length} faixas e regra &gt; 90 m
                      </summary>
                      <div className="mt-1 max-h-44 overflow-y-auto rounded border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/50 gis-scroll">
                        <table className="w-full text-left font-mono-tabular text-[8px]">
                          <thead className="sticky top-0 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            <tr>
                              <th className="px-1 py-0.5">ID</th>
                              <th className="px-1 py-0.5">Faixa (m)</th>
                              <th className="px-1 py-0.5 text-right">Lat.</th>
                              <th className="px-1 py-0.5 text-right">Fund.</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pendingAnnex15Review.table.bands.map((b) => (
                              <tr key={b.id} className="border-t border-slate-100 dark:border-slate-800">
                                <td className="px-1 py-0.5 text-slate-500">{b.id}</td>
                                <td className="px-1 py-0.5">
                                  {b.minHeightExclusiveM === null
                                    ? '≤'
                                    : `${b.minHeightInclusive ? '>=' : '>'}${b.minHeightExclusiveM} a`}{' '}
                                  {b.maxHeightInclusiveM ?? '∞'}
                                </td>
                                <td className="px-1 py-0.5 text-right">
                                  {b.lateralSetbackM?.toFixed(2) ?? 'n/d'}
                                </td>
                                <td className="px-1 py-0.5 text-right">
                                  {b.rearSetbackM?.toFixed(2) ?? 'n/d'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div
                        data-testid="annex15-pending-over90m"
                        className="rounded border border-amber-200 bg-amber-50/80 p-1 text-[8.5px] text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
                      >
                        <div className="font-semibold">
                          Regra &gt; {over90.thresholdHeightM} m: +{over90.incrementSetbackM.toFixed(2)} m a cada{' '}
                          {over90.stepHeightM.toFixed(2)} m
                        </div>
                        <div className="font-mono-tabular">
                          Base {over90.thresholdHeightM} m: lat.{' '}
                          {over90.baseLateralSetbackAtThresholdM?.toFixed(2) ?? 'n/d'} m · fund.{' '}
                          {over90.baseRearSetbackAtThresholdM?.toFixed(2) ?? 'n/d'} m · política fração:{' '}
                          <span className="font-semibold">{over90.incompleteIntervalPolicy}</span>
                        </div>
                      </div>
                      {pendingAnnex15Review.table.warnings.length > 0 && (
                        <div className="space-y-0.5 rounded border border-slate-200 bg-slate-50/80 p-1 text-[8px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">
                            Observações documentais ({pendingAnnex15Review.table.warnings.length})
                          </div>
                          {pendingAnnex15Review.table.warnings.map((w, idx) => (
                            <div key={idx}>• {w}</div>
                          ))}
                        </div>
                      )}
                      {pendingAnnex15Review.table.divergences.length > 0 && (
                        <div
                          data-testid="annex15-pending-divergences"
                          className="space-y-0.5 rounded border border-amber-200 bg-amber-50/75 p-1 text-[8px] dark:border-amber-900/50 dark:bg-amber-950/30"
                        >
                          <div className="font-semibold text-amber-900 dark:text-amber-200">
                            Pendências / divergências documentais ({pendingAnnex15Review.table.divergences.length})
                          </div>
                          {pendingAnnex15Review.table.divergences.map((d) => (
                            <div key={d.id}>
                              <strong>{d.documentRef}</strong> ({d.status}): {d.notes}
                            </div>
                          ))}
                        </div>
                      )}
                    </details>
                  );
                })()}
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onApprovePendingAnnex15?.()}
                    className="flex flex-1 items-center justify-center gap-1 rounded bg-indigo-700 py-1 text-[9.5px] font-semibold text-white hover:bg-indigo-600"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Ativar Anexo 15
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscardPendingAnnex15?.()}
                    className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    Descartar
                  </button>
                </div>
              </div>
            )}

            {annex15AuditReport && (
              <dl className="grid grid-cols-2 gap-y-0.5 rounded border border-slate-200 bg-white/80 p-1.5 font-mono-tabular text-[9px] dark:border-slate-800 dark:bg-slate-900/60">
                <dt className="text-slate-500">Status tabela:</dt>
                <dd className="text-right font-semibold">
                  {annex15Table?.isActivatedInNormativeMode ? 'Ativada' : 'Pendente revisão'}
                </dd>
                <dt className="text-slate-500">Verificadas / Pendentes:</dt>
                <dd className="text-right">
                  {annex15AuditReport.verifiedBandsCount} / {annex15AuditReport.pendingBandsCount}
                </dd>
                <dt className="text-slate-500">Sobreposições / Lacunas:</dt>
                <dd className="text-right text-rose-700 dark:text-rose-400">
                  {annex15AuditReport.overlappingPairsCount} / {annex15AuditReport.gapsCount}
                </dd>
                <dt className="text-slate-500">Base &gt; 90 m config.:</dt>
                <dd className="text-right">
                  {annex15AuditReport.over90mConfigured ? 'Documentada' : 'Pendente'}
                </dd>
                <dt className="text-slate-500">Divergências abertas:</dt>
                <dd className="text-right font-semibold text-amber-800 dark:text-amber-300">
                  {annex15AuditReport.openDivergencesCount}
                </dd>
              </dl>
            )}

            {annex15Comparison && (
              <div className="rounded border border-slate-200 bg-white/70 p-1.5 font-mono-tabular text-[9px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
                Comparação {annex15Comparison.baseVersion} → {annex15Comparison.nextVersion}: +
                {annex15Comparison.addedBandIds.length} adic., ~
                {annex15Comparison.modifiedBandIds.length} alt., -
                {annex15Comparison.removedBandIds.length} rem.
              </div>
            )}

            {/* Tabela de faixas de afastamento */}
            {annex15Table && annex15Table.bands.length > 0 ? (
              <div className="max-h-40 overflow-y-auto rounded border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 gis-scroll">
                <table className="w-full text-left font-mono-tabular text-[8.5px]">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    <tr>
                      <th className="px-1.5 py-1">Faixa (m)</th>
                      <th className="px-1 py-1 text-right">Lat.</th>
                      <th className="px-1 py-1 text-right">Fund.</th>
                      <th className="px-1 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {annex15Table.bands.map((b) => (
                      <tr key={b.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="px-1.5 py-0.5">
                          {b.minHeightExclusiveM === null
                            ? '0'
                            : `${b.minHeightInclusive ? '>=' : '>'}${b.minHeightExclusiveM}`}{' '}
                          a {b.maxHeightInclusiveM ?? '∞'}
                        </td>
                        <td className="px-1 py-0.5 text-right">{b.lateralSetbackM ?? 'n/d'}</td>
                        <td className="px-1 py-0.5 text-right">{b.rearSetbackM ?? 'n/d'}</td>
                        <td className="px-1 py-0.5">
                          {b.validationStatus === 'official-verified'
                            ? 'Verif.'
                            : b.validationStatus === 'simulation-hypothetical'
                              ? 'Simul.'
                              : 'Pend.'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded border border-dashed border-slate-300 bg-white/60 p-2 text-center text-[9px] text-slate-500 dark:border-slate-700 dark:bg-slate-900/30">
                Nenhuma faixa carregada. Importe o JSON/CSV do Anexo 15 para visualizar e auditar.
              </div>
            )}

            {annex15Table && annex15Table.divergences.length > 0 && (
              <details className="rounded border border-amber-200 bg-amber-50/70 p-1.5 text-[9px] dark:border-amber-900/50 dark:bg-amber-950/30">
                <summary className="cursor-pointer font-semibold text-amber-900 dark:text-amber-200">
                  Divergências / pendências documentais ({annex15Table.divergences.length})
                </summary>
                <div className="mt-1 space-y-1">
                  {annex15Table.divergences.map((d) => (
                    <div key={d.id} className="rounded bg-white/75 p-1 text-[8.5px] dark:bg-slate-900/50">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {d.field} · <span className="uppercase">{d.status}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">{d.notes}</div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          {/* TABELA SIMPLIFICADA LEGADA DE PARÂMETROS URBANÍSTICOS (compatibilidade Fase 9.2) */}
          <section className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center justify-between gap-2">
              <div className="font-bold text-slate-800 dark:text-slate-100">
                Parâmetros PDU 2018 ({activeTable.zones.length} zonas)
              </div>
              <span className="text-[9px] font-semibold uppercase text-slate-500">
                {parameterMode === 'simulation' ? 'Simulação' : 'Compatib. simplif.'}
              </span>
            </div>

            <input
              ref={paramsFileRef}
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportParamsFile(f, parameterMode);
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => paramsFileRef.current?.click()}
                className="flex items-center justify-center gap-1 rounded border border-teal-300 bg-teal-50 py-1 text-[9.5px] font-semibold text-teal-900 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200"
              >
                <Upload className="h-3 w-3" /> Importar CSV/JSON
              </button>
              <button
                type="button"
                onClick={onExportParamsJson}
                className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <FileJson className="h-3 w-3" /> Exportar JSON
              </button>
            </div>

            <input
              type="text"
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              placeholder="Filtrar sigla (ex.: ZOC 1, ZOR 2)..."
              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
            />

            <div className="max-h-56 overflow-y-auto space-y-1 gis-scroll">
              {activeZonesForEditor.map((z) => (
                <div
                  key={z.zoneCode}
                  className="rounded border border-slate-200 bg-slate-50/60 p-1.5 text-[9.5px] dark:border-slate-800 dark:bg-slate-950/40"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {z.zoneCode}
                    </span>
                    <span className="truncate text-[9px] text-slate-500">
                      {z.zoneName}
                    </span>
                    {z.officialTableUrl && (
                      <a
                        href={z.officialTableUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 text-[8.5px] font-semibold text-teal-700 underline hover:text-teal-600 dark:text-teal-400"
                      >
                        Tabela
                      </a>
                    )}
                  </div>
                  {parameterMode === 'simulation' ? (
                    <div className="mt-1 grid grid-cols-2 gap-1 font-mono-tabular">
                      <label className="flex items-center justify-between gap-1">
                        <span className="text-[8.5px] text-slate-500">CA bás.</span>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={z.caBasico ?? ''}
                          onChange={(e) =>
                            onUpdateSimulationZone(z.zoneCode, {
                              caBasico:
                                e.target.value === ''
                                  ? null
                                  : Number.parseFloat(e.target.value),
                            })
                          }
                          className="w-14 rounded border border-amber-300 bg-white px-1 py-0.5 text-right text-[9px] dark:bg-slate-900"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-1">
                        <span className="text-[8.5px] text-slate-500">CA máx.</span>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={z.caMaximo ?? ''}
                          onChange={(e) =>
                            onUpdateSimulationZone(z.zoneCode, {
                              caMaximo:
                                e.target.value === ''
                                  ? null
                                  : Number.parseFloat(e.target.value),
                            })
                          }
                          className="w-14 rounded border border-amber-300 bg-white px-1 py-0.5 text-right text-[9px] dark:bg-slate-900"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="mt-0.5 flex justify-between font-mono-tabular text-[9px] text-slate-600 dark:text-slate-400">
                      <span>CA bás.: {z.caBasico ?? 'pend.'}</span>
                      <span>CA máx.: {z.caMaximo ?? 'pend.'}</span>
                      <span>
                        {z.validationStatus === 'official-validated'
                          ? 'Oficial'
                          : 'Pendente'}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* AUDITORIA E QUALIDADE GEOMÉTRICA */}
          {analysisResult && (
            <section className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/50">
              <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                <span>Auditoria Técnica</span>
              </div>
              <dl className="grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[9.5px]">
                <dt className="text-slate-500">Cálculo válido:</dt>
                <dd className="text-right">{analysisResult.audit.validCalculationLotsCount}</dd>
                <dt className="text-slate-500">Parâm. pendentes:</dt>
                <dd className="text-right">{analysisResult.audit.missingParamsLotsCount}</dd>
                <dt className="text-slate-500">Múltiplos zoneam.:</dt>
                <dd className="text-right">{analysisResult.audit.multiZoneLotsCount}</dd>
                <dt className="text-slate-500">Sobreposição zonas:</dt>
                <dd className="text-right">{analysisResult.audit.lotsWithOverlappingZonesCount}</dd>
                <dt className="text-slate-500">Área sem zoneam.:</dt>
                <dd className="text-right">{analysisResult.audit.lotsWithUncoveredZoningCount}</dd>
                <dt className="text-slate-500">Cruza limite bairro:</dt>
                <dd className="text-right">{analysisResult.audit.lotsCrossingNeighborhoodCount}</dd>
                <dt className="text-slate-500">Diverg. área of.×geom.:</dt>
                <dd className="text-right">{analysisResult.audit.lotsWithAreaDivergenceCount}</dd>
                <dt className="text-slate-500">Slivers excluídos:</dt>
                <dd className="text-right">{analysisResult.audit.residualSliversExcludedCount}</dd>
                <dt className="text-slate-500">Geom. inválida lote/zona:</dt>
                <dd className="text-right">
                  {analysisResult.audit.invalidLotGeometriesCount} /{' '}
                  {analysisResult.audit.invalidZoneGeometriesCount}
                </dd>
                <dt className="text-slate-500">Edif. multi-lote:</dt>
                <dd className="text-right">{analysisResult.audit.multiLotBuildingsCount}</dd>
                <dt className="text-slate-500">Conflitos A×B:</dt>
                <dd className="text-right">{analysisResult.audit.sourceConflictsCount}</dd>
                <dt className="text-slate-500">Remanescente negativo:</dt>
                <dd className="text-right font-semibold text-rose-700 dark:text-rose-400">
                  {analysisResult.audit.lotsWithNegativeRemainingCount}
                </dd>
              </dl>

              {analysisResult.audit.warnings.length > 0 && (
                <div className="space-y-0.5 rounded border border-amber-200 bg-amber-50 p-1.5 text-[9px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {analysisResult.audit.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {/* Exportações */}
              <div className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-800">
                <div className="flex items-center gap-1 text-[9.5px] font-bold text-slate-700 dark:text-slate-300">
                  <CheckCircle2 className="h-3 w-3 text-teal-600" />
                  <span>Exportações auditáveis</span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={onExportLotsCsv}
                    className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[9.5px] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <FileSpreadsheet className="h-2.5 w-2.5" /> CSV Lotes
                  </button>
                  <button
                    type="button"
                    onClick={onExportBlocksCsv}
                    className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[9.5px] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <FileSpreadsheet className="h-2.5 w-2.5" /> CSV Quadras
                  </button>
                  <button
                    type="button"
                    onClick={onExportNeighborhoodsCsv}
                    className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[9.5px] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <FileSpreadsheet className="h-2.5 w-2.5" /> CSV Bairros
                  </button>
                  <button
                    type="button"
                    onClick={onExportLotZoneCsv}
                    className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[9.5px] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <FileSpreadsheet className="h-2.5 w-2.5" /> CSV Lote×Zona
                  </button>
                  <button
                    type="button"
                    onClick={onExportLotsGeoJson}
                    className="flex items-center justify-center gap-1 rounded border border-indigo-200 bg-indigo-50 py-1 text-[9.5px] font-medium text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
                  >
                    <Download className="h-2.5 w-2.5" /> GeoJSON Lotes
                  </button>
                  <button
                    type="button"
                    onClick={onExportAuditJson}
                    className="flex items-center justify-center gap-1 rounded border border-teal-200 bg-teal-50 py-1 text-[9.5px] font-medium text-teal-800 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200"
                  >
                    <FileJson className="h-2.5 w-2.5" /> JSON Auditoria
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
