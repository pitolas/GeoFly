import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Box,
  Camera,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FileSpreadsheet,
  GitCompare,
  Layers,
  MousePointerClick,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  Annex15Over90mPolicy,
  BuildableEnvelopeGeometryMode,
  BuildableEnvelopeParams,
  BuildableEnvelopeResult,
  BuildableEnvelopeScenario,
  EnvelopeFrontMode,
  EnvelopeParamProvenance,
  LotBoundaryCategory,
  LotMdtTerrainStats,
  NativeTransectProfile,
  NativeZonalStats,
  ParcelCapacityResult,
  PlatformComparisonProfile,
  PlatformCutFillResult,
  PlatformDomainKind,
  PlatformElevationMode,
  PlatformGeotechParams,
  PlatformIntegrationMethod,
  PlatformLayerVisibility,
  SetbackAuditLabelMode,
  SetbackAuditResult,
} from '../types/geoarch';
import {ANNEX15_OVER90M_POLICY_OPTIONS} from '../constants/normativeBase';
import {ENVELOPE_DISCLAIMER} from '../utils/buildableEnvelope3D';
import {NORMATIVE_LOT_USE_SCENARIO_OPTIONS} from '../utils/normativeLotPreparation';
import {SetbackAuditSection} from './SetbackAuditSection';
import {PlatformCutFillSection} from './PlatformCutFillSection';
import {
  DEFAULT_PLATFORM_GEOTECH_PARAMS,
  DEFAULT_PLATFORM_LAYER_VISIBILITY,
} from '../utils/platformCutFill';

interface BuildableEnvelope3DSectionProps {
  selectedLot: ParcelCapacityResult | null;
  params: BuildableEnvelopeParams;
  onUpdateParams: (patch: Partial<BuildableEnvelopeParams>) => void;
  result: BuildableEnvelopeResult | null;
  visible: boolean;
  onToggleVisible: (next: boolean) => void;
  pickingFrontEdge: boolean;
  onTogglePickingFrontEdge: (next: boolean) => void;
  onToggleFrontEdgeIndex: (edgeIndex: number) => void;
  onFocusCameraPreset: (preset: 'top' | 'oblique') => void;
  scenarios: BuildableEnvelopeScenario[];
  onSaveScenario: (name: string) => void;
  onDeleteScenario: (id: string) => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  onExportGlb: () => void;
  onExportPng: () => void;
  exportingGlb?: boolean;
  exportStatusMessage?: string | null;
  lotMdtStats?: LotMdtTerrainStats | null;
  // Fase 9.2.7.2: Estatísticas zonais nativas (1 m), Horn 3×3 e perfil topográfico nativo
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
  // Fase 9.2.7.3: Auditoria geométrica dos afastamentos e testadas (EPSG:31984)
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
}

function fmtNum(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function ProvenanceBadge({provenance}: {provenance: EnvelopeParamProvenance}) {
  if (provenance === 'documented') {
    return (
      <span
        data-provenance="documented"
        className="rounded bg-teal-100 px-1 py-0.5 text-[7.5px] font-bold uppercase text-teal-800 dark:bg-teal-900/50 dark:text-teal-200"
      >
        Documentado*
      </span>
    );
  }
  if (provenance === 'default-assumption') {
    return (
      <span
        data-provenance="default-assumption"
        className="rounded bg-slate-200 px-1 py-0.5 text-[7.5px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300"
      >
        Padrão
      </span>
    );
  }
  if (provenance === 'unavailable') {
    return (
      <span
        data-provenance="unavailable"
        className="rounded bg-rose-100 px-1 py-0.5 text-[7.5px] font-bold uppercase text-rose-800 dark:bg-rose-900/40 dark:text-rose-200"
      >
        Indisp.
      </span>
    );
  }
  return (
    <span
      data-provenance="manual-hypothetical"
      className="rounded bg-amber-100 px-1 py-0.5 text-[7.5px] font-bold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
    >
      Hipotético
    </span>
  );
}

export const BuildableEnvelope3DSection: React.FC<BuildableEnvelope3DSectionProps> = ({
  selectedLot,
  params,
  onUpdateParams,
  result,
  visible,
  onToggleVisible,
  pickingFrontEdge,
  onTogglePickingFrontEdge,
  onToggleFrontEdgeIndex,
  onFocusCameraPreset,
  scenarios,
  onSaveScenario,
  onDeleteScenario,
  onExportJson,
  onExportCsv,
  onExportGlb,
  onExportPng,
  exportingGlb = false,
  exportStatusMessage = null,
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
  platformDomainKind = 'adjusted-to-tp',
  onChangePlatformDomainKind,
  platformHasCustomPolygon = false,
  onUseStudyPolygonAsPlatformCustom,
  platformElevationMode = 'mean',
  onChangePlatformElevationMode,
  platformManualElevationM = 0,
  onChangePlatformManualElevationM,
  platformIntegrationMethod = 'exact-cell-polygon',
  onChangePlatformIntegrationMethod,
  platformAllowResampledApprox = false,
  onTogglePlatformAllowResampledApprox,
  platformHasMdtDataset = false,
  platformHasNativeHandle = false,
  platformCutFillLoading = false,
  platformCutFillProgress = null,
  platformCutFillError = null,
  onCancelPlatformCutFill,
  onComputePlatformCutFill,
  platformCutFillResult = null,
  platformGeotechParams = DEFAULT_PLATFORM_GEOTECH_PARAMS,
  onUpdatePlatformGeotechParams,
  platformLayerVisibility = DEFAULT_PLATFORM_LAYER_VISIBILITY,
  onUpdatePlatformLayerVisibility,
  platformComparisonProfile = null,
  platformComparisonProfileLoading = false,
  onGeneratePlatformComparisonProfile,
  onExportPlatformProfileCsv,
  onExportPlatformProfileGeoJson,
  onExportPlatformJson,
  onExportPlatformCsv,
  onExportPlatformGeoJson,
  onExportPlatformGlb,
  exportingPlatformGlb = false,
  slopeSectionSlot,
}) => {
  const [scenarioName, setScenarioName] = useState('');
  const [baseId, setBaseId] = useState('');
  const [compId, setCompId] = useState('');
  const [transectSpacingM, setTransectSpacingM] = useState(1);
  const [transectInterpolateGaps, setTransectInterpolateGaps] = useState(false);
  const envelopeReattachRef = React.useRef<HTMLInputElement | null>(null);

  const baseScenario = useMemo(
    () => scenarios.find((s) => s.id === baseId) ?? scenarios[0] ?? null,
    [scenarios, baseId],
  );
  const compScenario = useMemo(
    () => scenarios.find((s) => s.id === compId) ?? scenarios[1] ?? null,
    [scenarios, compId],
  );

  const handleHeightChange = (raw: string) => {
    const h = Number(raw);
    if (!Number.isFinite(h) || h < 0) return;
    const avg = Math.max(1.8, params.avgFloorHeightM.value || 3.0);
    const floors = Math.max(0, Math.floor(h / avg + 1e-6));
    onUpdateParams({
      buildingHeightM: {
        value: h,
        provenance: 'manual-hypothetical',
        sourceRef: null,
        note: 'Altura informada manualmente pelo usuário.',
      },
      estimatedFloors: {
        value: floors,
        provenance: 'default-assumption',
        sourceRef: null,
        note: 'Estimado a partir da altura e pé-direito médio.',
      },
    });
  };

  const handleFloorsChange = (raw: string) => {
    const fl = Number(raw);
    if (!Number.isFinite(fl) || fl < 0) return;
    const avg = Math.max(1.8, params.avgFloorHeightM.value || 3.0);
    const h = Number((fl * avg).toFixed(2));
    onUpdateParams({
      estimatedFloors: {
        value: Math.floor(fl),
        provenance: 'manual-hypothetical',
        sourceRef: null,
        note: 'Número de pavimentos informado manualmente.',
      },
      buildingHeightM: {
        value: h,
        provenance: 'manual-hypothetical',
        sourceRef: null,
        note: 'Altura derivada de pavimentos × pé-direito médio.',
      },
    });
  };

  const handleFloorHeightChange = (raw: string) => {
    const avg = Number(raw);
    if (!Number.isFinite(avg) || avg < 1.8) return;
    const h = params.buildingHeightM.value || 0;
    onUpdateParams({
      avgFloorHeightM: {
        value: avg,
        provenance: 'manual-hypothetical',
        sourceRef: null,
        note: 'Pé-direito médio ajustado manualmente.',
      },
      estimatedFloors: {
        value: Math.max(0, Math.floor(h / avg + 1e-6)),
        provenance: 'default-assumption',
        sourceRef: null,
        note: 'Recalculado por altura ÷ pé-direito.',
      },
    });
  };

  return (
    <section
      id="envelope-3d-section"
      data-testid="envelope-3d-section"
      className="space-y-2.5 rounded-md border border-sky-200 bg-sky-50/40 p-2.5 dark:border-sky-900/60 dark:bg-sky-950/20"
    >
      {/* Cabeçalho e aviso obrigatório */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-sky-900 dark:text-sky-100">
            <Box className="h-3.5 w-3.5 text-sky-600" />
            <span>Envelope Edificável 3D</span>
          </div>
          <button
            type="button"
            onClick={() => onToggleVisible(!visible)}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
              visible
                ? 'bg-sky-700 text-white hover:bg-sky-600'
                : 'bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            {visible ? 'Visível' : 'Oculto'}
          </button>
        </div>

        <div
          data-testid="envelope-disclaimer-badge"
          className="flex items-center gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[9.5px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>{ENVELOPE_DISCLAIMER}</span>
        </div>
      </div>

      {/* Estado sem lote selecionado */}
      {!selectedLot && (
        <div className="rounded border border-dashed border-sky-300 bg-white/70 p-3 text-center text-[10px] text-slate-600 dark:border-sky-800 dark:bg-slate-900/40 dark:text-slate-300">
          Selecione um lote diretamente no mapa ou pela sub-aba <strong>A. Lotes</strong> para gerar o envelope edificável 3D preliminar (EPSG:31984).
        </div>
      )}

      {selectedLot && (
        <>
          {/* Identificação do lote selecionado + vistas de câmera */}
          <div className="rounded border border-slate-200 bg-white p-2 space-y-1.5 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="font-bold text-slate-900 dark:text-white truncate">
                    Lote: {selectedLot.cadastralCode || selectedLot.lotId}
                  </div>
                  {selectedLot.status === 'missing-params' && (
                    <span
                      data-testid="envelope-lot-missing-params-badge"
                      className="shrink-0 rounded bg-slate-200 px-1 py-0.5 text-[7.5px] font-bold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      Sem parâm.
                    </span>
                  )}
                </div>
                <div className="text-[9px] text-slate-500 truncate">
                  {selectedLot.zoneCodesSummary} · {fmtNum(selectedLot.effectiveAreaM2, 1)} m²
                  {selectedLot.hasMultipleZones ? ' · Multizona' : ''}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onFocusCameraPreset('top')}
                  title="Vista superior"
                  className="rounded border border-slate-200 px-1.5 py-0.5 text-[8.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Superior
                </button>
                <button
                  type="button"
                  onClick={() => onFocusCameraPreset('oblique')}
                  title="Vista oblíqua 3D"
                  className="rounded border border-sky-300 bg-sky-50 px-1.5 py-0.5 text-[8.5px] font-semibold text-sky-800 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
                >
                  Oblíqua 3D
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[9px] text-slate-600 dark:text-slate-400">
              <span>Opacidade:</span>
              <input
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={params.opacity}
                onChange={(e) => onUpdateParams({opacity: Number(e.target.value)})}
                className="flex-1 accent-sky-600"
              />
              <span className="font-mono-tabular w-7 text-right">
                {Math.round(params.opacity * 100)}%
              </span>
            </div>
          </div>

          {/* Fase 9.2.7 / 9.2.7.2: Superfície real do terreno (MDT nativo 1 m, Horn 3×3) e 4 níveis de altitude */}
          <div
            id="envelope-mdt-terrain-panel"
            data-testid="envelope-mdt-terrain-panel"
            className="rounded border border-emerald-200 bg-emerald-50/40 p-2 space-y-1.5 text-[9.5px] dark:border-emerald-900/60 dark:bg-emerald-950/20"
          >
            {(() => {
              const hasNative = Boolean(nativeZonalStats?.covered);
              const hasFallback = Boolean(!hasNative && lotMdtStats?.covered);
              const minElev = hasNative
                ? nativeZonalStats!.minElevationM
                : hasFallback
                  ? lotMdtStats!.minElevationM
                  : null;
              const meanElev = hasNative
                ? nativeZonalStats!.meanElevationM
                : hasFallback
                  ? lotMdtStats!.meanElevationM
                  : null;
              const maxElev = hasNative
                ? nativeZonalStats!.maxElevationM
                : hasFallback
                  ? lotMdtStats!.maxElevationM
                  : null;
              const amplitudeM = hasNative
                ? nativeZonalStats!.amplitudeM
                : hasFallback
                  ? lotMdtStats!.amplitudeM
                  : null;
              const isSloped = hasNative
                ? nativeZonalStats!.isSlopedTerrain
                : hasFallback
                  ? lotMdtStats!.isSlopedTerrain
                  : false;
              const activeModeBadge = nativeZonalStats
                ? nativeZonalStats.analysisMode === 'native-geotiff'
                  ? `Nativo ${fmtNum(nativeZonalStats.analysisResolutionM, 1)} m`
                  : nativeZonalStats.analysisMode === 'resampled-approx'
                    ? `Aprox. reamostrada (~${fmtNum(nativeZonalStats.analysisResolutionM, 1)} m)`
                    : `Grade memória (~${fmtNum(nativeZonalStats.analysisResolutionM, 1)} m)`
                : lotMdtStats?.covered
                  ? `Grade memória (~${fmtNum(lotMdtStats.spatialResolutionM, 1)} m)`
                  : 'Sem MDT no lote';
              const badgeTone =
                nativeZonalStats?.analysisMode === 'native-geotiff' && nativeZonalStats.covered
                  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200'
                  : nativeZonalStats?.analysisMode === 'resampled-approx'
                    ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300';

              return (
                <>
                  <div className="flex items-center justify-between gap-1 flex-wrap">
                    <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                      Superfície do Terreno e Altitudes
                    </span>
                    <span
                      data-testid="envelope-mdt-mode-badge"
                      className={`rounded px-1.5 py-0.5 font-mono-tabular text-[7.5px] font-bold ${badgeTone}`}
                    >
                      {activeModeBadge}
                    </span>
                  </div>

                  {/* Progresso assíncrono em blocos (thread principal com AbortSignal) */}
                  {nativeZonalLoading && (
                    <div
                      data-testid="envelope-native-zonal-loading"
                      className="rounded border border-sky-200 bg-white/90 p-1.5 space-y-1 text-[8.5px] dark:border-sky-800 dark:bg-slate-900/70"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="flex items-center gap-1 text-sky-800 dark:text-sky-200">
                          <RefreshCw className="h-3 w-3 animate-spin" />
                          {nativeZonalProgress?.stage ?? 'Lendo janelas do MDT...'}
                        </span>
                        {onCancelNativeZonal && (
                          <button
                            type="button"
                            onClick={onCancelNativeZonal}
                            className="inline-flex items-center gap-0.5 text-[8px] font-semibold text-rose-700 hover:underline dark:text-rose-300"
                          >
                            <XCircle className="h-2.5 w-2.5" />
                            Cancelar
                          </button>
                        )}
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200 dark:bg-slate-700">
                        <div
                          className="h-full bg-sky-600 transition-all"
                          style={{width: `${Math.max(4, nativeZonalProgress?.pct ?? 10)}%`}}
                        />
                      </div>
                      <div className="text-[7px] text-slate-500">
                        Execução assíncrona em blocos no navegador (thread principal).
                      </div>
                    </div>
                  )}

                  {nativeZonalError && (
                    <div className="rounded border border-rose-200 bg-rose-50 px-1.5 py-1 text-[8px] text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                      {nativeZonalError}
                    </div>
                  )}

                  {/* Reanexar .tif original quando apenas a grade em memória estiver disponível */}
                  {onReattachNativeMdtFile &&
                    nativeZonalStats?.analysisMode === 'memory-grid' && (
                      <div className="flex items-center justify-between gap-1.5 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[8px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                        <span>Handle nativo indisponível após recarga. Reanexe o .tif para 1 m real.</span>
                        <input
                          ref={envelopeReattachRef}
                          type="file"
                          accept=".tif,.tiff,image/tiff"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) onReattachNativeMdtFile(f);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => envelopeReattachRef.current?.click()}
                          className="shrink-0 rounded border border-amber-500 bg-white px-1.5 py-0.5 text-[7.5px] font-bold text-amber-900 hover:bg-amber-100"
                        >
                          Reanexar .tif
                        </button>
                      </div>
                    )}

                  {/* Limite de pixels nativos excedido — exige confirmação explícita para aproximação */}
                  {nativeZonalStats?.exceedsBudget && (
                    <div
                      data-testid="envelope-zonal-budget-warning"
                      className="rounded border border-amber-300 bg-amber-50 p-1.5 space-y-1 text-[8px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                      <div className="font-semibold">
                        Lote excede o orçamento de leitura nativa (250.000 px).
                      </div>
                      <div className="text-[7.5px]">
                        Para evitar bloqueio de memória, a análise aproximada em resolução reduzida não é executada automaticamente como se fosse nativa 1 m.
                      </div>
                      {onToggleAllowResampledZonalApprox && (
                        <button
                          type="button"
                          onClick={() => onToggleAllowResampledZonalApprox(true)}
                          className="rounded border border-amber-600 bg-amber-600 px-2 py-0.5 text-[8px] font-semibold text-white hover:bg-amber-700"
                        >
                          Executar análise aproximada (reamostrada)
                        </button>
                      )}
                    </div>
                  )}

                  {nativeZonalStats?.analysisMode === 'resampled-approx' &&
                    onToggleAllowResampledZonalApprox &&
                    allowResampledZonalApprox && (
                      <div className="flex items-center justify-between gap-1 rounded border border-amber-300 bg-amber-50/80 px-1.5 py-0.5 text-[7.5px] text-amber-900">
                        <span>Modo aproximado ativo (~{fmtNum(nativeZonalStats.analysisResolutionM, 1)} m/px, não nativo).</span>
                        <button
                          type="button"
                          onClick={() => onToggleAllowResampledZonalApprox(false)}
                          className="font-bold underline"
                        >
                          Desativar
                        </button>
                      </div>
                    )}

                  {!nativeZonalLoading &&
                    !nativeZonalError &&
                    !nativeZonalStats?.exceedsBudget &&
                    !hasNative &&
                    !hasFallback && (
                      <div
                        data-testid="envelope-no-mdt-notice"
                        className="rounded border border-dashed border-emerald-300 bg-white/80 px-2 py-1.5 text-[8px] text-slate-700 dark:border-emerald-800 dark:bg-slate-900/50 dark:text-slate-300"
                      >
                        {nativeZonalStats && !nativeZonalStats.covered ? (
                          <span>
                            A geometria cadastral deste lote não possui cobertura válida no MDT ativo ({nativeZonalStats.sourceName}). A análise topográfica independe de CA, TO ou outros parâmetros normativos.
                          </span>
                        ) : (
                          <span>
                            Nenhum MDT local ativo para este lote. Importe o GeoTIFF da PMV (<strong>EPSG:31984</strong>, 1 m) no gerenciador de camadas para calcular cotas, desnível, declividade Horn 3×3, cobertura e perfil — mesmo para lotes marcados como <strong>SEM PARÂM.</strong>.
                          </span>
                        )}
                      </div>
                    )}

                  {(hasNative || hasFallback) && (
                    <>
                      {/* Estatísticas altimétricas principais */}
                      <div
                        className={`grid ${hasNative ? 'grid-cols-5' : 'grid-cols-4'} gap-1 font-mono-tabular text-[8px]`}
                      >
                        <div className="rounded bg-white/80 p-1 text-center dark:bg-slate-900/60">
                          <div className="text-[7px] text-slate-500">Mín.</div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {fmtNum(minElev, 2)}
                          </div>
                        </div>
                        <div className="rounded bg-white/80 p-1 text-center dark:bg-slate-900/60">
                          <div className="text-[7px] text-slate-500">Média</div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {fmtNum(meanElev, 2)}
                          </div>
                        </div>
                        <div className="rounded bg-white/80 p-1 text-center dark:bg-slate-900/60">
                          <div className="text-[7px] text-slate-500">Máx.</div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {fmtNum(maxElev, 2)}
                          </div>
                        </div>
                        <div className="rounded bg-white/80 p-1 text-center dark:bg-slate-900/60">
                          <div className="text-[7px] text-slate-500">Desnív.</div>
                          <div className="font-bold text-emerald-800 dark:text-emerald-200">
                            {fmtNum(amplitudeM, 2)}
                          </div>
                        </div>
                        {hasNative && (
                          <div className="rounded bg-white/80 p-1 text-center dark:bg-slate-900/60">
                            <div className="text-[7px] text-slate-500">Desv.P</div>
                            <div
                              data-testid="envelope-native-stddev"
                              className="font-bold text-slate-800 dark:text-slate-100"
                            >
                              {fmtNum(nativeZonalStats!.stdDevM, 2)}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Cobertura real e contagem de pixels (nativo) */}
                      {hasNative ? (
                        <div
                          data-testid="envelope-native-coverage"
                          className="rounded border border-emerald-100 bg-white/80 px-1.5 py-1 space-y-0.5 text-[7.5px] text-slate-700 dark:border-emerald-900/40 dark:bg-slate-900/60 dark:text-slate-300"
                        >
                          <div className="flex items-center justify-between font-mono-tabular">
                            <span>
                              Cobertura real: <strong>{fmtNum(nativeZonalStats!.coveragePct, 1)}%</strong>
                              {nativeZonalStats!.outsideRasterPct > 0.1
                                ? ` · Fora raster: ${fmtNum(nativeZonalStats!.outsideRasterPct, 1)}%`
                                : ''}
                            </span>
                            <span>{nativeZonalStats!.sourceEpsg}</span>
                          </div>
                          <div className="flex items-center justify-between font-mono-tabular text-[7px] text-slate-500">
                            <span>
                              Válidos: {nativeZonalStats!.validPixelCount.toLocaleString('pt-BR')} px · NoData:{' '}
                              {nativeZonalStats!.noDataPixelCount.toLocaleString('pt-BR')} px
                            </span>
                            <span>Critério: centro da célula</span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between text-[8.5px] text-slate-700 dark:text-slate-300">
                          <span>
                            Declividade est.:{' '}
                            <strong className="font-mono-tabular">
                              {fmtNum(lotMdtStats!.estimatedSlopePct, 1)}% ({fmtNum(lotMdtStats!.estimatedSlopeDeg, 1)}°)
                            </strong>
                          </span>
                          <span className="font-mono-tabular text-[8px] text-slate-500">
                            Cob.: {fmtNum(lotMdtStats!.coveragePct, 0)}% · {fmtNum(lotMdtStats!.spatialResolutionM, 2)} m/px
                          </span>
                        </div>
                      )}

                      {/* Bloco Horn 3×3 e distribuição em 6 classes de declividade */}
                      {hasNative && (
                        <div
                          data-testid="envelope-horn-slope-panel"
                          className="rounded border border-slate-200 bg-white/85 p-1.5 space-y-1 text-[8px] dark:border-slate-800 dark:bg-slate-900/60"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              Declividade (Horn 3×3)
                            </span>
                            <span className="font-mono-tabular text-[7px] text-slate-500">
                              {nativeZonalStats!.slopeValidCellCount.toLocaleString('pt-BR')} cél. vál. ·{' '}
                              {nativeZonalStats!.slopeSkippedBoundaryCount.toLocaleString('pt-BR')} omit.
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-1 font-mono-tabular text-center text-[7.5px]">
                            <div className="rounded bg-slate-50 p-0.5 dark:bg-slate-800/60">
                              <span className="text-slate-500">Mín: </span>
                              <strong>
                                {fmtNum(nativeZonalStats!.slopeMinPct, 1)}% ({fmtNum(nativeZonalStats!.slopeMinDeg, 1)}°)
                              </strong>
                            </div>
                            <div className="rounded bg-slate-50 p-0.5 dark:bg-slate-800/60">
                              <span className="text-slate-500">Méd: </span>
                              <strong>
                                {fmtNum(nativeZonalStats!.slopeMeanPct, 1)}% ({fmtNum(nativeZonalStats!.slopeMeanDeg, 1)}°)
                              </strong>
                            </div>
                            <div className="rounded bg-slate-50 p-0.5 dark:bg-slate-800/60">
                              <span className="text-slate-500">Máx: </span>
                              <strong>
                                {fmtNum(nativeZonalStats!.slopeMaxPct, 1)}% ({fmtNum(nativeZonalStats!.slopeMaxDeg, 1)}°)
                              </strong>
                            </div>
                          </div>
                          <div className="space-y-0.5 pt-0.5">
                            {nativeZonalStats!.slopeClasses.map((cls, idx) => {
                              const barColors = [
                                'bg-emerald-500',
                                'bg-lime-500',
                                'bg-amber-400',
                                'bg-orange-500',
                                'bg-rose-500',
                                'bg-fuchsia-700',
                              ];
                              return (
                                <div
                                  key={cls.id}
                                  className="grid grid-cols-[78px_1fr_34px] items-center gap-1 text-[7px]"
                                >
                                  <span className="truncate text-slate-600 dark:text-slate-300">
                                    {cls.label}
                                  </span>
                                  <div className="h-1.5 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                                    <div
                                      className={`h-full ${barColors[idx % barColors.length]}`}
                                      style={{width: `${Math.min(100, Math.max(0, cls.percent))}%`}}
                                    />
                                  </div>
                                  <span className="font-mono-tabular text-right text-slate-700 dark:text-slate-200">
                                    {fmtNum(cls.percent, 1)}%
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Tabela por porção de zoneamento (lotes multizona sem dupla contagem) */}
                      {hasNative && nativeZonalStats!.zonePortionStats.length > 1 && (
                        <div
                          data-testid="envelope-multizone-mdt-table"
                          className="rounded border border-indigo-200 bg-indigo-50/40 p-1.5 space-y-1 text-[7.5px] dark:border-indigo-900/60 dark:bg-indigo-950/20"
                        >
                          <div className="flex items-center justify-between font-semibold text-indigo-900 dark:text-indigo-200">
                            <span>MDT por porção de zona (sem dupla contagem)</span>
                            {nativeZonalStats!.overlapPixelCount > 0 && (
                              <span className="font-mono-tabular text-[7px] text-amber-700">
                                {nativeZonalStats!.overlapPixelCount} px sobrep.
                              </span>
                            )}
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full font-mono-tabular text-[7px]">
                              <thead>
                                <tr className="border-b border-indigo-200 text-left text-indigo-800 dark:border-indigo-800 dark:text-indigo-300">
                                  <th className="py-0.5 pr-1">Zona</th>
                                  <th className="py-0.5 pr-1 text-right">Geom. m²</th>
                                  <th className="py-0.5 pr-1 text-right">Px m²</th>
                                  <th className="py-0.5 pr-1 text-right">Cota méd.</th>
                                  <th className="py-0.5 text-right">Decl. méd.</th>
                                </tr>
                              </thead>
                              <tbody>
                                {nativeZonalStats!.zonePortionStats.map((zp) => (
                                  <tr
                                    key={zp.zoneCode}
                                    className="border-b border-indigo-100 last:border-b-0 dark:border-indigo-900/40"
                                  >
                                    <td className="py-0.5 pr-1 font-sans font-semibold text-slate-800 dark:text-slate-100">
                                      {zp.zoneCode}
                                    </td>
                                    <td className="py-0.5 pr-1 text-right">
                                      {fmtNum(zp.geometricAreaM2, 1)}
                                    </td>
                                    <td className="py-0.5 pr-1 text-right">
                                      {fmtNum(zp.sampledAreaM2, 1)}
                                    </td>
                                    <td className="py-0.5 pr-1 text-right">
                                      {fmtNum(zp.meanElevationM, 2)} m
                                    </td>
                                    <td className="py-0.5 text-right">
                                      {fmtNum(zp.slopeMeanPct, 1)}%
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Mini perfil automático legado quando não há perfil nativo gerado */}
                      {!nativeTransectProfile &&
                        hasFallback &&
                        (() => {
                          const valid = lotMdtStats!.profileSamples.filter(
                            (s): s is typeof s & {elevationM: number} => s.elevationM !== null,
                          );
                          if (valid.length < 2) return null;
                          const minD = valid[0].distanceM;
                          const maxD = Math.max(minD + 0.1, valid[valid.length - 1].distanceM);
                          const minE = Math.min(...valid.map((s) => s.elevationM));
                          const maxE = Math.max(...valid.map((s) => s.elevationM));
                          const spanE = Math.max(0.5, maxE - minE);
                          const w = 240;
                          const h = 44;
                          const pts = valid
                            .map((s) => {
                              const x = ((s.distanceM - minD) / (maxD - minD)) * w;
                              const y = h - 4 - ((s.elevationM - minE) / spanE) * (h - 10);
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ');
                          const implantY =
                            h -
                            4 -
                            Math.max(
                              0,
                              Math.min(1, (params.groundElevationM - minE) / spanE),
                            ) *
                              (h - 10);
                          return (
                            <div className="rounded border border-emerald-100 bg-white/80 p-1 dark:border-emerald-900/40 dark:bg-slate-900/60">
                              <svg
                                viewBox={`0 0 ${w} ${h}`}
                                className="h-11 w-full overflow-visible"
                                aria-label="Perfil topográfico do lote no MDT"
                              >
                                <line
                                  x1={0}
                                  y1={implantY}
                                  x2={w}
                                  y2={implantY}
                                  stroke="#0284c7"
                                  strokeWidth="1"
                                  strokeDasharray="3 2"
                                />
                                <polyline
                                  fill="none"
                                  stroke="#059669"
                                  strokeWidth="1.8"
                                  points={pts}
                                />
                              </svg>
                              <div className="flex items-center justify-between text-[7.5px] text-slate-500">
                                <span>Perfil grade memória vs. implantação (azul)</span>
                                <span className="font-mono-tabular">
                                  {fmtNum(maxD - minD, 1)} m
                                </span>
                              </div>
                            </div>
                          );
                        })()}

                      {isSloped && (
                        <div
                          data-testid="envelope-sloped-terrain-warning"
                          className="flex items-start gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[8px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                        >
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                          <span>
                            Terreno inclinado (desnível de {fmtNum(amplitudeM, 2)} m). Uma única cota pontual não representa todo o lote — defina explicitamente a cota de implantação simulada abaixo (não assumimos a média como cota legal).
                          </span>
                        </div>
                      )}

                      <div className="text-[7px] italic text-slate-600 dark:text-slate-400">
                        {hasNative ? nativeZonalStats!.accuracyNote : lotMdtStats!.accuracyNote}{' '}
                        · Datum vertical: {hasNative ? nativeZonalStats!.verticalDatum : lotMdtStats!.verticalDatum}.
                      </div>

                      {hasNative && nativeZonalStats!.warnings.length > 0 && (
                        <div className="space-y-0.5 rounded bg-amber-50/70 px-1.5 py-1 text-[7px] text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                          {nativeZonalStats!.warnings.slice(0, 4).map((w, idx) => (
                            <div key={idx}>• {w}</div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {/* Perfil topográfico nativo (transecto do eixo principal do lote) */}
                  {onGenerateLotTransect && (hasNative || hasFallback) && (
                    <div
                      data-testid="envelope-native-transect-panel"
                      className="rounded border border-emerald-200 bg-white/90 p-1.5 space-y-1.5 text-[8px] dark:border-emerald-900/50 dark:bg-slate-900/60"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                          Perfil Topográfico Nativo
                        </span>
                        <div className="flex items-center gap-1">
                          <label className="flex items-center gap-0.5 text-[7px] text-slate-500">
                            Espaç.:
                            <input
                              type="number"
                              min={0.5}
                              max={50}
                              step={0.5}
                              value={transectSpacingM}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v) && v >= 0.5) setTransectSpacingM(v);
                              }}
                              className="w-10 rounded border border-slate-200 px-1 py-0.5 text-right font-mono-tabular text-[7.5px] dark:border-slate-700 dark:bg-slate-800"
                            />
                            m
                          </label>
                          <button
                            type="button"
                            disabled={nativeTransectLoading}
                            onClick={() =>
                              onGenerateLotTransect(transectSpacingM, transectInterpolateGaps)
                            }
                            className="rounded bg-emerald-700 px-1.5 py-0.5 text-[7.5px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            {nativeTransectLoading ? 'Lendo...' : 'Gerar transecto'}
                          </button>
                        </div>
                      </div>

                      <label className="flex items-center gap-1 text-[7px] text-slate-600 dark:text-slate-400">
                        <input
                          type="checkbox"
                          checked={transectInterpolateGaps}
                          onChange={(e) => setTransectInterpolateGaps(e.target.checked)}
                        />
                        <span>Interpolar lacunas NoData (apenas simulação)</span>
                      </label>

                      {nativeTransectProfile && (() => {
                        const pts = nativeTransectProfile.points;
                        const validElevs = pts
                          .map((p) => p.elevationM)
                          .filter((v): v is number => v !== null);
                        if (validElevs.length < 1) {
                          return (
                            <div className="text-[7.5px] text-amber-800">
                              Nenhum ponto válido encontrado ao longo do transecto.
                            </div>
                          );
                        }
                        const maxD = Math.max(0.1, nativeTransectProfile.totalHorizontalDistM);
                        const minE = Math.min(...validElevs);
                        const maxE = Math.max(...validElevs);
                        const spanE = Math.max(0.5, maxE - minE);
                        const w = 240;
                        const h = 58;
                        const xOf = (d: number) => (d / maxD) * w;
                        const yOf = (e: number) => h - 6 - ((e - minE) / spanE) * (h - 14);

                        const realSegments: string[] = [];
                        const interpSegments: string[] = [];
                        const gapZones: Array<{x0: number; x1: number}> = [];

                        let curReal: string[] = [];
                        let curInterp: string[] = [];
                        let gapStart: number | null = null;

                        for (const p of pts) {
                          const x = xOf(p.horizontalDistM);
                          if (p.elevationM === null) {
                            if (curReal.length > 1) realSegments.push(curReal.join(' '));
                            curReal = [];
                            if (curInterp.length > 1) interpSegments.push(curInterp.join(' '));
                            curInterp = [];
                            if (gapStart === null) gapStart = x;
                          } else {
                            if (gapStart !== null) {
                              gapZones.push({x0: gapStart, x1: x});
                              gapStart = null;
                            }
                            const coord = `${x.toFixed(1)},${yOf(p.elevationM).toFixed(1)}`;
                            if (p.isInterpolated) {
                              if (curReal.length > 1) realSegments.push(curReal.join(' '));
                              curReal = [];
                              curInterp.push(coord);
                            } else {
                              if (curInterp.length > 1) interpSegments.push(curInterp.join(' '));
                              curInterp = [];
                              curReal.push(coord);
                            }
                          }
                        }
                        if (curReal.length > 1) realSegments.push(curReal.join(' '));
                        if (curInterp.length > 1) interpSegments.push(curInterp.join(' '));
                        if (gapStart !== null) gapZones.push({x0: gapStart, x1: w});

                        const implantY =
                          h -
                          6 -
                          Math.max(0, Math.min(1, (params.groundElevationM - minE) / spanE)) *
                            (h - 14);

                        return (
                          <div className="space-y-1">
                            <svg
                              data-testid="envelope-native-transect-svg"
                              viewBox={`0 0 ${w} ${h}`}
                              className="h-14 w-full overflow-visible rounded bg-slate-50/70 dark:bg-slate-800/40"
                              aria-label="Perfil topográfico nativo distância por altitude"
                            >
                              {gapZones.map((g, gi) => (
                                <rect
                                  key={gi}
                                  x={g.x0}
                                  y={0}
                                  width={Math.max(2, g.x1 - g.x0)}
                                  height={h}
                                  fill="rgba(244,63,94,0.16)"
                                />
                              ))}
                              <line
                                x1={0}
                                y1={implantY}
                                x2={w}
                                y2={implantY}
                                stroke="#0284c7"
                                strokeWidth="1"
                                strokeDasharray="3 2"
                              />
                              {realSegments.map((seg, si) => (
                                <polyline
                                  key={`r-${si}`}
                                  fill="none"
                                  stroke="#059669"
                                  strokeWidth="1.8"
                                  points={seg}
                                />
                              ))}
                              {interpSegments.map((seg, si) => (
                                <polyline
                                  key={`i-${si}`}
                                  fill="none"
                                  stroke="#d97706"
                                  strokeWidth="1.5"
                                  strokeDasharray="3 2"
                                  points={seg}
                                />
                              ))}
                            </svg>

                            <div className="grid grid-cols-2 gap-1 font-mono-tabular text-[7.5px]">
                              <div>
                                <span className="text-slate-500">Dist. horiz.: </span>
                                <strong>{fmtNum(nativeTransectProfile.totalHorizontalDistM, 2)} m</strong>
                              </div>
                              <div className="text-right">
                                <span className="text-slate-500">Dist. 3D: </span>
                                <strong>
                                  {nativeTransectProfile.totalDist3dM !== null
                                    ? `${fmtNum(nativeTransectProfile.totalDist3dM, 2)} m`
                                    : 'Incompleta (lacuna)'}
                                </strong>
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-[7px] text-slate-500">
                              <span>
                                Vál.: {nativeTransectProfile.validCount} · NoData:{' '}
                                {nativeTransectProfile.noDataCount} · Res.:{' '}
                                {fmtNum(nativeTransectProfile.resolutionM, 2)} m
                              </span>
                              <div className="flex items-center gap-1">
                                {onExportTransectCsv && (
                                  <button
                                    type="button"
                                    onClick={onExportTransectCsv}
                                    className="rounded border border-slate-200 px-1 py-0.5 text-[7px] font-semibold text-slate-700 hover:bg-slate-100"
                                  >
                                    CSV
                                  </button>
                                )}
                                {onExportTransectGeoJson && (
                                  <button
                                    type="button"
                                    onClick={onExportTransectGeoJson}
                                    className="rounded border border-slate-200 px-1 py-0.5 text-[7px] font-semibold text-slate-700 hover:bg-slate-100"
                                  >
                                    GeoJSON
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Separação explícita das 4 altitudes (NUNCA seleciona a média automaticamente) */}
                  <div className="space-y-1 rounded border border-slate-200 bg-white/90 p-1.5 text-[8.5px] dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-400">
                        1. Altitude do MDT no lote:
                      </span>
                      <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        {minElev !== null && maxElev !== null
                          ? `${fmtNum(minElev, 2)} a ${fmtNum(maxElev, 2)} m`
                          : 'N/D'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="envelope-ground-elevation-input"
                        className="text-slate-700 dark:text-slate-300 font-medium"
                      >
                        2. Cota de implantação simulada (m):
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          id="envelope-ground-elevation-input"
                          type="number"
                          step={0.1}
                          value={params.groundElevationM}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val)) {
                              onUpdateParams({groundElevationM: val});
                            }
                          }}
                          className="w-16 rounded border border-sky-300 bg-white px-1 py-0.5 text-right font-mono-tabular text-[9px] dark:border-sky-800 dark:bg-slate-800"
                        />
                      </div>
                    </div>
                    {(hasNative || hasFallback) && (
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (minElev !== null) {
                              onUpdateParams({
                                groundElevationM: Number(minElev.toFixed(2)),
                              });
                            }
                          }}
                          className="rounded border border-slate-200 px-1.5 py-0.5 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                        >
                          Usar mín.
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (meanElev !== null) {
                              onUpdateParams({
                                groundElevationM: Number(meanElev.toFixed(2)),
                              });
                            }
                          }}
                          className="rounded border border-slate-200 px-1.5 py-0.5 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                        >
                          Usar média
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (maxElev !== null) {
                              onUpdateParams({
                                groundElevationM: Number(maxElev.toFixed(2)),
                              });
                            }
                          }}
                          className="rounded border border-slate-200 px-1.5 py-0.5 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                        >
                          Usar máx.
                        </button>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-400">
                        3. Altura relativa da edificação:
                      </span>
                      <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        {fmtNum(params.buildingHeightM.value, 2)} m
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-1 dark:border-slate-800">
                      <span className="font-semibold text-sky-900 dark:text-sky-200">
                        4. Altitude absoluta do topo:
                      </span>
                      <span
                        data-testid="envelope-absolute-top-elevation"
                        className="font-mono-tabular font-bold text-sky-900 dark:text-sky-100"
                      >
                        {fmtNum(params.groundElevationM + params.buildingHeightM.value, 2)} m
                      </span>
                    </div>
                    {minElev !== null &&
                      maxElev !== null &&
                      (() => {
                        const implant = params.groundElevationM;
                        const eps = 0.05;
                        if (implant < minElev - eps) {
                          return (
                            <div
                              data-testid="envelope-implant-below-mdt-warning"
                              className="mt-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[8px] leading-snug text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                            >
                              <div className="flex items-start gap-1">
                                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                                <span>
                                  <strong>Base abaixo do terreno (MDT):</strong> cota simulada (
                                  {fmtNum(implant, 2)} m) está{' '}
                                  <strong>{fmtNum(minElev - implant, 2)} m</strong> abaixo da cota
                                  mínima do MDT ({fmtNum(minElev, 2)} m). Pode indicar subsolo,
                                  escavação ou valor padrão não ajustado.
                                </span>
                              </div>
                            </div>
                          );
                        }
                        if (implant > maxElev + eps) {
                          return (
                            <div
                              data-testid="envelope-implant-above-mdt-warning"
                              className="mt-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[8px] leading-snug text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                            >
                              <div className="flex items-start gap-1">
                                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                                <span>
                                  <strong>Base acima do terreno (MDT):</strong> cota simulada (
                                  {fmtNum(implant, 2)} m) está{' '}
                                  <strong>{fmtNum(implant - maxElev, 2)} m</strong> acima da cota
                                  máxima do MDT ({fmtNum(maxElev, 2)} m). Pode indicar aterro,
                                  pilotis ou valor hipotético descolado do solo.
                                </span>
                              </div>
                            </div>
                          );
                        }
                        if (maxElev - minElev > eps) {
                          return (
                            <div
                              data-testid="envelope-implant-mixed-mdt-warning"
                              className="mt-1 rounded border border-sky-200 bg-sky-50 px-1.5 py-1 text-[8px] leading-snug text-sky-950 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
                            >
                              <div className="flex items-start gap-1">
                                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-sky-600" />
                                <span>
                                  <strong>Cruzamento com o terreno (corte/aterro):</strong> a cota
                                  simulada ({fmtNum(implant, 2)} m) fica entre a mínima (
                                  {fmtNum(minElev, 2)} m) e a máxima ({fmtNum(maxElev, 2)} m) do
                                  MDT. A base cruza a superfície do lote (parte em corte, parte em
                                  aterro).
                                </span>
                              </div>
                            </div>
                          );
                        }
                        return null;
                      })()}
                  </div>
                </>
              );
            })()}
          </div>

          {/* Identificação de Testada Frontal / Lote de Esquina */}
          <div className="rounded border border-slate-200 bg-white p-2 space-y-1.5 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Testada Frontal (não assumida)
              </span>
              <ProvenanceBadge
                provenance={
                  params.frontMode === 'manual-edge'
                    ? 'manual-hypothetical'
                    : params.frontMode === 'assumed-hypothesis'
                      ? 'default-assumption'
                      : 'unavailable'
                }
              />
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  {id: 'unidentified', label: 'Não identif.'},
                  {id: 'manual-edge', label: 'Manual/Esquina'},
                  {id: 'assumed-hypothesis', label: 'Hipótese (#1)'},
                ] as Array<{id: EnvelopeFrontMode; label: string}>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onUpdateParams({
                      frontMode: opt.id,
                      frontEdgeIndices:
                        opt.id === 'assumed-hypothesis'
                          ? params.frontEdgeIndices.length > 0
                            ? params.frontEdgeIndices
                            : [0]
                          : opt.id === 'unidentified'
                            ? []
                            : params.frontEdgeIndices,
                    });
                    if (opt.id !== 'manual-edge') onTogglePickingFrontEdge(false);
                  }}
                  className={`rounded border px-1.5 py-1 text-[8.5px] font-semibold ${
                    params.frontMode === opt.id
                      ? 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {params.frontMode === 'manual-edge' && (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => onTogglePickingFrontEdge(!pickingFrontEdge)}
                  className={`inline-flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[9px] font-semibold ${
                    pickingFrontEdge
                      ? 'border-sky-600 bg-sky-600 text-white'
                      : 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
                  }`}
                >
                  <MousePointerClick className="h-3 w-3" />
                  {pickingFrontEdge
                    ? 'Clique nas arestas do lote no mapa (ativo)'
                    : 'Selecionar aresta(s) frontal(is) no mapa'}
                </button>

                {result && result.edges.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {result.edges.map((edge) => (
                      <button
                        key={edge.index}
                        type="button"
                        onClick={() => onToggleFrontEdgeIndex(edge.index)}
                        className={`rounded border px-1.5 py-0.5 text-[8.5px] font-mono-tabular ${
                          edge.isSelectedFront
                            ? 'border-amber-500 bg-amber-100 font-bold text-amber-900'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        #{edge.index + 1} · {edge.lengthM.toFixed(1)}m {edge.cardinalLabel}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Parâmetros de simulação com distinção Documentado vs Hipotético */}
          <div className="rounded border border-slate-200 bg-white p-2 space-y-2 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Parâmetros da Simulação
              </span>
              <span className="text-[8px] text-slate-500">*Transcrição preliminar</span>
            </div>

            {selectedLot.status === 'missing-params' && (
              <div
                data-testid="envelope-missing-params-manual-notice"
                className="flex items-start gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[8px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                <span>
                  Lote sem parâmetros urbanísticos validados (<strong>SEM PARÂM.</strong>). A simulação abaixo utiliza apenas hipóteses manuais e não assume parâmetros legais ausentes.
                </span>
              </div>
            )}

            <label className="block space-y-0.5">
              <span className="text-[9px] text-slate-600 dark:text-slate-400">
                Categoria de uso
              </span>
              <select
                value={params.useCategory}
                onChange={(e) => onUpdateParams({useCategory: e.target.value})}
                className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
              >
                {NORMATIVE_LOT_USE_SCENARIO_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>Altura (m)</span>
                  <ProvenanceBadge provenance={params.buildingHeightM.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={250}
                  step={0.5}
                  value={params.buildingHeightM.value}
                  onChange={(e) => handleHeightChange(e.target.value)}
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>

              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>Pavim.</span>
                  <ProvenanceBadge provenance={params.estimatedFloors.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={80}
                  step={1}
                  value={params.estimatedFloors.value}
                  onChange={(e) => handleFloorsChange(e.target.value)}
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>

              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>Pé-dir. (m)</span>
                  <ProvenanceBadge provenance={params.avgFloorHeightM.provenance} />
                </span>
                <input
                  type="number"
                  min={2.2}
                  max={6}
                  step={0.1}
                  value={params.avgFloorHeightM.value}
                  onChange={(e) => handleFloorHeightChange(e.target.value)}
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>Frontal (m)</span>
                  <ProvenanceBadge provenance={params.frontalSetbackM.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={params.frontalSetbackM.value}
                  onChange={(e) =>
                    onUpdateParams({
                      frontalSetbackM: {
                        value: Math.max(0, Number(e.target.value) || 0),
                        provenance: 'manual-hypothetical',
                        sourceRef: null,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>

              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>Lateral (m)</span>
                  <ProvenanceBadge provenance={params.lateralSetbackM.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={params.lateralSetbackM.value}
                  onChange={(e) =>
                    onUpdateParams({
                      lateralSetbackM: {
                        value: Math.max(0, Number(e.target.value) || 0),
                        provenance: 'manual-hypothetical',
                        sourceRef: null,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>

              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>Fundos (m)</span>
                  <ProvenanceBadge provenance={params.rearSetbackM.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={params.rearSetbackM.value}
                  onChange={(e) =>
                    onUpdateParams({
                      rearSetbackM: {
                        value: Math.max(0, Number(e.target.value) || 0),
                        provenance: 'manual-hypothetical',
                        sourceRef: null,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>TO (%)</span>
                  <ProvenanceBadge provenance={params.occupancyRatePct.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={params.occupancyRatePct.value ?? ''}
                  placeholder="N/D"
                  onChange={(e) =>
                    onUpdateParams({
                      occupancyRatePct: {
                        value: e.target.value === '' ? null : Number(e.target.value),
                        provenance: e.target.value === '' ? 'unavailable' : 'manual-hypothetical',
                        sourceRef: null,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>

              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>TP (%)</span>
                  <ProvenanceBadge provenance={params.permeabilityRatePct.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={params.permeabilityRatePct.value ?? ''}
                  placeholder="N/D"
                  onChange={(e) =>
                    onUpdateParams({
                      permeabilityRatePct: {
                        value: e.target.value === '' ? null : Number(e.target.value),
                        provenance: e.target.value === '' ? 'unavailable' : 'manual-hypothetical',
                        sourceRef: null,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>

              <label className="space-y-0.5">
                <span className="flex items-center justify-between text-[8.5px] text-slate-600 dark:text-slate-400">
                  <span>CA máx.</span>
                  <ProvenanceBadge provenance={params.caMax.provenance} />
                </span>
                <input
                  type="number"
                  min={0}
                  max={15}
                  step={0.1}
                  value={params.caMax.value ?? ''}
                  placeholder="N/D"
                  onChange={(e) =>
                    onUpdateParams({
                      caMax: {
                        value: e.target.value === '' ? null : Number(e.target.value),
                        provenance: e.target.value === '' ? 'unavailable' : 'manual-hypothetical',
                        sourceRef: null,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5 font-mono-tabular text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
            </div>

            <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
              <label className="flex items-center gap-1.5 text-[9px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={params.applyAnnex15Setbacks}
                  onChange={(e) =>
                    onUpdateParams({
                      applyAnnex15Setbacks: e.target.checked,
                      enableVerticalStepping: e.target.checked
                        ? params.enableVerticalStepping
                        : false,
                    })
                  }
                />
                <span>Testar afastamentos do Anexo 15 (não automático)</span>
              </label>

              {params.applyAnnex15Setbacks && (
                <div className="pl-4 space-y-1">
                  <label className="flex items-center gap-1.5 text-[9px] text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={params.enableVerticalStepping}
                      onChange={(e) =>
                        onUpdateParams({enableVerticalStepping: e.target.checked})
                      }
                    />
                    <span>Escalonamento vertical por faixas de altura</span>
                  </label>
                  <label className="block space-y-0.5">
                    <span className="text-[8.5px] text-slate-500">
                      Política para intervalos incompletos &gt; 90 m
                    </span>
                    <select
                      value={params.over90mPolicy}
                      onChange={(e) =>
                        onUpdateParams({
                          over90mPolicy: e.target.value as Annex15Over90mPolicy,
                        })
                      }
                      className="w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-[9px] dark:border-slate-700 dark:bg-slate-800"
                    >
                      {ANNEX15_OVER90M_POLICY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {selectedLot.hasMultipleZones && (
                <label className="flex items-center gap-1.5 text-[9px] text-indigo-800 dark:text-indigo-200">
                  <input
                    type="checkbox"
                    checked={params.separateMultiZoneEnvelopes}
                    onChange={(e) =>
                      onUpdateParams({separateMultiZoneEnvelopes: e.target.checked})
                    }
                  />
                  <Layers className="h-3 w-3" />
                  <span>Separar envelopes por porção de zoneamento</span>
                </label>
              )}
            </div>
          </div>

          {/* Indicadores (m² vs m³ claramente separados) */}
          {result && (
            <div
              data-testid="envelope-indicators-panel"
              className="rounded border border-slate-200 bg-white p-2 space-y-2 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/60"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-slate-900 dark:text-white">
                  Indicadores do Envelope
                </span>
                <span className="font-mono-tabular text-[8.5px] text-slate-500">
                  {result.crsProjected} → {result.crsDisplay}
                </span>
              </div>

              {/* Alternância da geometria ativa no mapa 3D e na exportação GLB */}
              <div
                data-testid="envelope-geometry-mode-toggle"
                className="space-y-1 rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-slate-800/50"
              >
                <div className="text-[8px] font-semibold uppercase tracking-wide text-slate-500">
                  Geometria exibida no 3D e exportada em GLB
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      {id: 'adjusted-to-tp', label: 'Implantação TO/TP (ajustada)'},
                      {id: 'raw-setbacks', label: 'Envelope bruto (afastamentos)'},
                    ] as Array<{id: BuildableEnvelopeGeometryMode; label: string}>
                  ).map((opt) => {
                    const isActive = result.activeGeometryMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`envelope-mode-btn-${opt.id}`}
                        onClick={() => onUpdateParams({activeGeometryMode: opt.id})}
                        className={`rounded border px-1.5 py-1 text-[8px] font-semibold transition-colors ${
                          isActive
                            ? opt.id === 'adjusted-to-tp'
                              ? 'border-teal-600 bg-teal-600 text-white'
                              : 'border-amber-600 bg-amber-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/60">
                  <div className="text-[8px] text-slate-500">Área do terreno</div>
                  <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                    {fmtNum(result.terrainAreaM2, 1)} m²
                  </div>
                </div>
                <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/60">
                  <div className="text-[8px] text-slate-500">Altura / pavimentos</div>
                  <div className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                    {fmtNum(result.simulatedHeightM, 1)} m · {result.estimatedFloors} pav.
                  </div>
                </div>
              </div>

              {/* 1. Envelope Geométrico Bruto (após afastamentos, ANTES de TO/TP) */}
              <div
                data-testid="envelope-raw-panel"
                className="space-y-1 rounded border border-amber-200 bg-amber-50/50 p-1.5 dark:border-amber-900/60 dark:bg-amber-950/20"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[8.5px] font-bold text-amber-900 dark:text-amber-200">
                    1. Envelope geométrico bruto (após afastamentos)
                  </span>
                  <span className="font-mono-tabular text-[7.5px] text-amber-800 dark:text-amber-300">
                    Antes de TO/TP
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Projeção bruta disponível</div>
                    <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                      {fmtNum(result.estimatedFootprintAreaM2, 1)} m² ({fmtNum(result.rawFootprintPct, 1)}%)
                    </div>
                  </div>
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Área livre bruta</div>
                    <div className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                      {fmtNum(result.rawFreeAreaM2, 1)} m² ({fmtNum(result.rawFreeAreaPct, 1)}%)
                    </div>
                  </div>
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Soma bruta das lajes (teórica)</div>
                    <div className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                      {fmtNum(result.rawGrossFloorAreaM2, 1)} m²
                    </div>
                  </div>
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Volume geométrico bruto</div>
                    <div className="font-mono-tabular font-bold text-sky-900 dark:text-sky-100">
                      {fmtNum(result.geometricEnvelopeVolumeM3, 1)} m³
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Implantação Ajustada (compatível com TO/TP) */}
              <div
                data-testid="envelope-adjusted-panel"
                className="space-y-1 rounded border border-teal-200 bg-teal-50/50 p-1.5 dark:border-teal-900/60 dark:bg-teal-950/20"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[8.5px] font-bold text-teal-900 dark:text-teal-200">
                    2. Implantação ajustada (compatível com TO/TP)
                  </span>
                  <span className="font-mono-tabular text-[7.5px] text-teal-800 dark:text-teal-300">
                    {result.adjustedEnvelope.isAdjusted ? 'Recortada p/ TO/TP' : 'Dentro de TO/TP'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Teto efetivo (TO/TP)</div>
                    <div className="font-mono-tabular font-semibold text-teal-900 dark:text-teal-100">
                      {fmtNum(result.adjustedEnvelope.effectiveMaxFootprintM2, 1)} m² (
                      {fmtNum(result.adjustedEnvelope.effectiveMaxFootprintPct, 1)}%)
                    </div>
                  </div>
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Projeção ajustada</div>
                    <div className="font-mono-tabular font-bold text-teal-900 dark:text-teal-100">
                      {fmtNum(result.adjustedEnvelope.adjustedFootprintAreaM2, 1)} m² (
                      {fmtNum(result.adjustedEnvelope.adjustedFootprintPct, 1)}%)
                    </div>
                  </div>
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Área livre ajustada</div>
                    <div className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                      {fmtNum(result.adjustedEnvelope.adjustedFreeUnbuiltAreaM2, 1)} m² (
                      {fmtNum(result.adjustedEnvelope.adjustedFreeUnbuiltAreaPct, 1)}%)
                    </div>
                  </div>
                  <div className="rounded bg-white/80 p-1 dark:bg-slate-900/50">
                    <div className="text-[7.5px] text-slate-500">Volume geométrico ajustado</div>
                    <div className="font-mono-tabular font-bold text-sky-900 dark:text-sky-100">
                      {fmtNum(result.adjustedEnvelope.adjustedGeometricVolumeM3, 1)} m³
                    </div>
                  </div>
                  <div className="col-span-2 rounded bg-white/80 p-1 dark:bg-slate-900/50 flex items-center justify-between gap-2">
                    <span className="text-[7.5px] text-slate-500">
                      Soma ajustada das lajes (teórica — não é área computável legal)
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                      {fmtNum(result.adjustedEnvelope.adjustedGrossFloorAreaM2, 1)} m²
                    </span>
                  </div>
                </div>
                <div className="rounded bg-white/70 px-1.5 py-1 text-[7.5px] leading-snug text-slate-700 dark:bg-slate-900/40 dark:text-slate-300">
                  <strong>Método:</strong> {result.adjustedEnvelope.methodLabel}.{' '}
                  {result.adjustedEnvelope.methodNote}
                </div>
                {result.adjustedEnvelope.uniquenessStatus === 'non-unique-schematic-cut' && (
                  <div
                    data-testid="envelope-non-uniqueness-warning"
                    className="rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[7.5px] leading-snug text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <strong>Solução não única:</strong> existem múltiplas implantações possíveis
                    dentro dos afastamentos que atendem à TO/TP. Este recorte é esquemático até
                    definição arquitetônica.
                  </div>
                )}
              </div>

              {/* 3. Auditoria de Área Livre vs. Permeabilidade (TP) */}
              <div
                data-testid="envelope-permeability-panel"
                className="space-y-1 rounded border border-slate-200 bg-slate-50/80 p-1.5 dark:border-slate-700 dark:bg-slate-800/40"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[8.5px] font-bold text-slate-800 dark:text-slate-100">
                    3. Área livre vs. Permeabilidade (TP)
                  </span>
                  <span className="rounded border border-amber-300 bg-amber-100 px-1 py-0.2 text-[7px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    Não validada
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 text-[7.5px]">
                  <div className="rounded bg-white p-1 dark:bg-slate-900/50">
                    <div className="text-slate-500">TP mínima</div>
                    <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                      {result.permeabilityAudit.minPermeableAreaByTpM2 !== null
                        ? `${fmtNum(result.permeabilityAudit.minPermeableAreaByTpM2, 1)} m²`
                        : 'N/D'}
                    </div>
                  </div>
                  <div className="rounded bg-white p-1 dark:bg-slate-900/50">
                    <div className="text-slate-500">Livre (bruto)</div>
                    <div
                      className={`font-mono-tabular font-semibold ${
                        result.permeabilityAudit.rawFreeMeetsTpThreshold === false
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {fmtNum(result.permeabilityAudit.freeAreaAfterRawSetbacksM2, 1)} m²
                    </div>
                  </div>
                  <div className="rounded bg-white p-1 dark:bg-slate-900/50">
                    <div className="text-slate-500">Livre (ajust.)</div>
                    <div className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                      {fmtNum(result.permeabilityAudit.freeAreaAfterAdjustedFootprintM2, 1)} m²
                    </div>
                  </div>
                </div>
                <div className="text-[7.5px] leading-snug text-amber-900 dark:text-amber-200">
                  <strong>Área livre ≠ área permeável garantida.</strong>{' '}
                  {result.permeabilityAudit.note}
                </div>
              </div>

              {/* 4. Área Computável Hipotética */}
              <div
                data-testid="envelope-computable-panel"
                className={`space-y-1 rounded border p-1.5 ${
                  result.computableAreaStatus === 'no-ca-not-validated'
                    ? 'border-rose-200 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/20'
                    : 'border-teal-200 bg-teal-50/40 dark:border-teal-900/60 dark:bg-teal-950/20'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[8.5px] font-bold text-slate-900 dark:text-white">
                    4. Área computável hipotética (m²)
                  </span>
                  <span
                    data-testid="envelope-computable-value"
                    className={`font-mono-tabular font-bold ${
                      result.computableAreaStatus === 'no-ca-not-validated'
                        ? 'text-rose-800 dark:text-rose-200 text-[8.5px]'
                        : 'text-teal-900 dark:text-teal-100'
                    }`}
                  >
                    {result.estimatedComputableAreaM2 !== null
                      ? `${fmtNum(result.estimatedComputableAreaM2, 1)} m²`
                      : result.computableAreaStatus === 'zero-envelope'
                        ? '0,0 m² (envelope nulo)'
                        : 'Não validada (CA ausente)'}
                  </span>
                </div>
                <div className="text-[7.5px] leading-snug text-slate-700 dark:text-slate-300">
                  {result.computableAreaNote}
                </div>
                <div className="text-[7.5px] text-slate-500">
                  Potencial residual: <strong>Indisponível (sem área computável validada)</strong>.
                </div>
              </div>

              <div className="text-[8px] italic text-slate-500">
                Volume geométrico (m³) não equivale à área computável máxima (m²), e soma teórica
                de lajes não substitui verificação de CA.
              </div>

              {/* Parâmetro limitante predominante */}
              <div
                data-testid="envelope-limiting-constraint"
                className="rounded border border-indigo-200 bg-indigo-50/60 px-2 py-1 text-[9px] dark:border-indigo-900 dark:bg-indigo-950/30"
              >
                <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                  Parâmetro limitante:{' '}
                </span>
                <span className="text-indigo-800 dark:text-indigo-100">
                  {result.limitingConstraintLabel}
                </span>
              </div>

              {/* Checklist por restrição */}
              <div className="space-y-0.5">
                {result.constraintChecks.map((ck) => (
                  <div
                    key={ck.kind}
                    className="flex items-center justify-between gap-1.5 rounded border border-slate-100 px-1.5 py-0.5 text-[8.5px] dark:border-slate-800"
                  >
                    <span className="flex items-center gap-1 min-w-0 truncate">
                      {ck.status === 'ok' ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-teal-600" />
                      ) : ck.status === 'exceeded' ? (
                        <AlertTriangle className="h-3 w-3 shrink-0 text-rose-600" />
                      ) : (
                        <AlertTriangle className="h-3 w-3 shrink-0 text-amber-500" />
                      )}
                      <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                        {ck.label}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono-tabular text-[8px] text-slate-500">
                      {ck.simulatedValue}
                    </span>
                  </div>
                ))}
              </div>

              {/* Porções multizona */}
              {result.zoneResults.length > 1 && (
                <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-[8.5px] font-semibold text-slate-700 dark:text-slate-200">
                    Porções por zoneamento (sem transferência entre zonas)
                  </div>
                  {result.zoneResults.map((zr) => (
                    <div
                      key={zr.zoneCode}
                      className="flex items-center justify-between gap-1 text-[8.5px] font-mono-tabular"
                    >
                      <span className="flex items-center gap-1">
                        <span
                          className="inline-block h-2 w-2 rounded-xs"
                          style={{backgroundColor: zr.zoneColor}}
                        />
                        <span>
                          {zr.zoneCode} ({zr.percentOfLot.toFixed(0)}%)
                        </span>
                      </span>
                      <span>
                        {fmtNum(zr.footprintAreaM2, 0)} m² · {fmtNum(zr.geometricVolumeM3, 0)} m³
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Avisos e pendências */}
              {result.warnings.length > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-1.5 text-[8.5px] text-amber-900 space-y-0.5 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {result.warnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Fase 9.2.7.3: Auditoria Geométrica dos Afastamentos e Testadas */}
          {result && (
            <SetbackAuditSection
              active={setbackAuditActive}
              onToggleActive={(next) => onToggleSetbackAuditActive?.(next)}
              visibleOnMap={setbackAuditVisible}
              onToggleVisibleOnMap={(next) => onToggleSetbackAuditVisible?.(next)}
              auditResult={setbackAuditResult}
              selectedEdgeIndex={selectedSetbackAuditEdgeIndex}
              onSelectEdgeIndex={(idx) => onSelectSetbackAuditEdge?.(idx)}
              labelMode={setbackAuditLabelMode}
              onChangeLabelMode={onChangeSetbackAuditLabelMode}
              activeGeometryMode={result.activeGeometryMode}
              onChangeGeometryMode={(mode) => onUpdateParams({activeGeometryMode: mode})}
              frontEdgeIndices={params.frontEdgeIndices}
              onSetEdgeCategory={(edgeIndex, category) => {
                const nextMap = {
                  ...(params.boundaryClassifications ?? {}),
                  [edgeIndex]: category,
                };
                onUpdateParams({boundaryClassifications: nextMap});
              }}
              onApplyClassifications={(map) =>
                onUpdateParams({boundaryClassifications: map})
              }
              onClearClassifications={() => {
                onUpdateParams({boundaryClassifications: {}});
                onSelectSetbackAuditEdge?.(null);
              }}
              onExportCsv={onExportSetbackAuditCsv}
              onExportJson={onExportSetbackAuditJson}
              onExportGeoJson={onExportSetbackAuditGeoJson}
            />
          )}

          {/* Fase 9.2.7.4: Implantação Topográfica — MDT / Cortes e Aterros */}
          {selectedLot && onChangePlatformDomainKind && (
            <PlatformCutFillSection
              domainKind={platformDomainKind}
              onChangeDomainKind={onChangePlatformDomainKind}
              hasCustomPolygon={platformHasCustomPolygon}
              onUseStudyPolygonAsCustom={onUseStudyPolygonAsPlatformCustom}
              elevationMode={platformElevationMode}
              onChangeElevationMode={(mode) => onChangePlatformElevationMode?.(mode)}
              manualElevationM={platformManualElevationM}
              onChangeManualElevationM={(val) => onChangePlatformManualElevationM?.(val)}
              integrationMethod={platformIntegrationMethod}
              onChangeIntegrationMethod={(m) => onChangePlatformIntegrationMethod?.(m)}
              allowResampledApprox={platformAllowResampledApprox}
              onToggleAllowResampledApprox={(next) =>
                onTogglePlatformAllowResampledApprox?.(next)
              }
              hasMdtDataset={platformHasMdtDataset}
              hasNativeHandle={platformHasNativeHandle}
              onReattachNativeMdtFile={onReattachNativeMdtFile}
              loading={platformCutFillLoading}
              progress={platformCutFillProgress}
              error={platformCutFillError}
              onCancel={onCancelPlatformCutFill}
              onCompute={onComputePlatformCutFill}
              result={platformCutFillResult}
              geotechParams={platformGeotechParams}
              onUpdateGeotechParams={(patch) => onUpdatePlatformGeotechParams?.(patch)}
              layerVisibility={platformLayerVisibility}
              onUpdateLayerVisibility={(patch) => onUpdatePlatformLayerVisibility?.(patch)}
              comparisonProfile={platformComparisonProfile}
              comparisonProfileLoading={platformComparisonProfileLoading}
              onGenerateComparisonProfile={onGeneratePlatformComparisonProfile}
              onExportProfileCsv={onExportPlatformProfileCsv}
              onExportProfileGeoJson={onExportPlatformProfileGeoJson}
              onExportJson={onExportPlatformJson}
              onExportCsv={onExportPlatformCsv}
              onExportGeoJson={onExportPlatformGeoJson}
              onExportGlb={onExportPlatformGlb}
              onExportPng={onExportPng}
              exportingGlb={exportingPlatformGlb}
              slopeSectionSlot={slopeSectionSlot}
            />
          )}

          {/* Cenários de Envelope (salvar, comparar, remover) */}
          <div className="rounded border border-slate-200 bg-white p-2 space-y-1.5 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/60">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              Cenários de Envelope ({scenarios.length})
            </div>
            <div className="flex gap-1">
              <input
                type="text"
                value={scenarioName}
                onChange={(e) => setScenarioName(e.target.value)}
                placeholder="Nome (ex.: Torre 30 m · Anexo 15)"
                className="flex-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[9.5px] dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="button"
                disabled={!result}
                onClick={() => {
                  onSaveScenario(scenarioName.trim() || `Envelope ${result?.simulatedHeightM ?? 0} m`);
                  setScenarioName('');
                }}
                className="inline-flex items-center gap-0.5 rounded bg-sky-700 px-2 py-0.5 text-[9px] font-semibold text-white hover:bg-sky-600 disabled:opacity-45"
              >
                <Plus className="h-3 w-3" />
                Salvar
              </button>
            </div>

            {scenarios.length > 0 && (
              <div className="space-y-1">
                {scenarios.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between gap-1 rounded border border-slate-100 bg-slate-50 px-1.5 py-1 dark:border-slate-800 dark:bg-slate-800/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-800 dark:text-slate-100">
                        {sc.name}
                      </div>
                      <div className="font-mono-tabular text-[8.5px] text-slate-500">
                        {fmtNum(sc.result.simulatedHeightM, 1)} m ·{' '}
                        {fmtNum(sc.result.geometricEnvelopeVolumeM3, 0)} m³ ·{' '}
                        {sc.result.estimatedComputableAreaM2 !== null
                          ? `${fmtNum(sc.result.estimatedComputableAreaM2, 0)} m²`
                          : 'N/D'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteScenario(sc.id)}
                      title="Remover cenário de envelope"
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {baseScenario && compScenario && scenarios.length >= 2 && (
              <div className="rounded border border-sky-200 bg-sky-50/50 p-1.5 space-y-1 dark:border-sky-900 dark:bg-sky-950/30">
                <div className="flex items-center gap-1 text-[8.5px] font-semibold text-sky-900 dark:text-sky-200">
                  <GitCompare className="h-3 w-3" />
                  <span>Comparação de Envelopes</span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-[8.5px]">
                  <select
                    value={baseScenario.id}
                    onChange={(e) => setBaseId(e.target.value)}
                    className="rounded border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    {scenarios.map((s) => (
                      <option key={s.id} value={s.id}>
                        A: {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={compScenario.id}
                    onChange={(e) => setCompId(e.target.value)}
                    className="rounded border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    {scenarios.map((s) => (
                      <option key={s.id} value={s.id}>
                        B: {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <dl className="grid grid-cols-2 gap-y-0.5 font-mono-tabular text-[8.5px]">
                  <dt className="text-slate-600 dark:text-slate-400">Δ Altura (B−A):</dt>
                  <dd className="text-right">
                    {fmtNum(compScenario.result.simulatedHeightM - baseScenario.result.simulatedHeightM, 1)} m
                  </dd>
                  <dt className="text-slate-600 dark:text-slate-400">Δ Volume geom. (B−A):</dt>
                  <dd className="text-right font-semibold">
                    {fmtNum(
                      compScenario.result.geometricEnvelopeVolumeM3 -
                        baseScenario.result.geometricEnvelopeVolumeM3,
                      0,
                    )}{' '}
                    m³
                  </dd>
                  <dt className="text-slate-600 dark:text-slate-400">Δ Projeção (B−A):</dt>
                  <dd className="text-right">
                    {fmtNum(
                      compScenario.result.estimatedFootprintAreaM2 -
                        baseScenario.result.estimatedFootprintAreaM2,
                      1,
                    )}{' '}
                    m²
                  </dd>
                </dl>
              </div>
            )}
          </div>

          {/* Exportações (JSON, CSV, GLB, PNG) */}
          <div className="rounded border border-slate-200 bg-white p-2 space-y-1.5 text-[9px] dark:border-slate-800 dark:bg-slate-900/60">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              Exportações do Envelope
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                disabled={!result}
                onClick={onExportJson}
                className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 px-1.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200"
              >
                <FileJson className="h-3 w-3" />
                JSON (Diag.)
              </button>
              <button
                type="button"
                disabled={!result}
                onClick={onExportCsv}
                className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 px-1.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200"
              >
                <FileSpreadsheet className="h-3 w-3" />
                CSV (Indic.)
              </button>
              <button
                type="button"
                disabled={!result || exportingGlb}
                onClick={onExportGlb}
                className="inline-flex items-center justify-center gap-1 rounded border border-sky-300 bg-sky-50 px-1.5 py-1 font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-45 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
              >
                <Download className="h-3 w-3" />
                {exportingGlb ? 'Gerando...' : 'GLB 3D'}
              </button>
              <button
                type="button"
                disabled={!result}
                onClick={onExportPng}
                className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 px-1.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200"
              >
                <Camera className="h-3 w-3" />
                PNG Mapa
              </button>
            </div>
            {exportStatusMessage && (
              <div className="text-[8.5px] text-teal-700 dark:text-teal-300">
                {exportStatusMessage}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
