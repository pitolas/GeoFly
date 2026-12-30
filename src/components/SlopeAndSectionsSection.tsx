import React, {useState} from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  FileJson,
  FileSpreadsheet,
  Layers,
  MapPin,
  PenTool,
  Plus,
  RefreshCw,
  Ruler,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  SlopeLayerVisibility,
  SlopeModelParams,
  SlopeModelResult,
  SlopeScenarioRecord,
  SlopeTolerancePreset,
  TechnicalSectionKind,
  TechnicalSectionResult,
} from '../types/geoarch';
import {buildTechnicalSectionSvg, SLOPE_SAFETY_DISCLAIMER} from '../utils/slopeModeling';

interface SlopeAndSectionsSectionProps {
  hasPlatformResult: boolean;
  hasNativeHandle: boolean;
  params: SlopeModelParams;
  onUpdateParams: (patch: Partial<SlopeModelParams>) => void;
  loading: boolean;
  progress: {stage: string; pct: number} | null;
  error: string | null;
  onCompute?: () => void;
  onCancel?: () => void;
  result: SlopeModelResult | null;
  layerVisibility: SlopeLayerVisibility;
  onUpdateLayerVisibility: (patch: Partial<SlopeLayerVisibility>) => void;
  activeSection: TechnicalSectionResult | null;
  sectionLoading?: boolean;
  pickingFreeSection: boolean;
  onGenerateSection?: (kind: TechnicalSectionKind) => void;
  onTogglePickingFreeSection?: (next: boolean) => void;
  freeSectionDraftCount?: number;
  onExportSectionSvg?: () => void;
  onExportSectionPng?: () => void;
  onExportSectionCsv?: () => void;
  onExportSectionGeoJson?: () => void;
  scenarios: SlopeScenarioRecord[];
  onSaveScenario?: (name: string) => void;
  onDeleteScenario?: (id: string) => void;
  onSelectScenario?: (scenario: SlopeScenarioRecord) => void;
  onExportJson?: () => void;
  onExportCsv?: () => void;
  onExportGeoJson?: () => void;
  onExportGlb?: () => void;
  onExportPng?: () => void;
  exportingGlb?: boolean;
}

function fmt(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const SlopeAndSectionsSection: React.FC<SlopeAndSectionsSectionProps> = ({
  hasPlatformResult,
  hasNativeHandle,
  params,
  onUpdateParams,
  loading,
  progress,
  error,
  onCompute,
  onCancel,
  result,
  layerVisibility,
  onUpdateLayerVisibility,
  activeSection,
  sectionLoading = false,
  pickingFreeSection,
  onGenerateSection,
  onTogglePickingFreeSection,
  freeSectionDraftCount = 0,
  onExportSectionSvg,
  onExportSectionPng,
  onExportSectionCsv,
  onExportSectionGeoJson,
  scenarios,
  onSaveScenario,
  onDeleteScenario,
  onSelectScenario,
  onExportJson,
  onExportCsv,
  onExportGeoJson,
  onExportGlb,
  onExportPng,
  exportingGlb = false,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [scenarioName, setScenarioName] = useState('');

  return (
    <div
      id="slope-sections-module"
      data-testid="slope-sections-module"
      className="mt-2 rounded border border-indigo-200 bg-white/90 text-[8.5px] dark:border-indigo-900 dark:bg-slate-900/70"
    >
      <button
        type="button"
        data-testid="slope-sections-toggle"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-1.5 px-2 py-1.5 text-left font-bold text-indigo-950 hover:bg-indigo-50/60 dark:text-indigo-100 dark:hover:bg-indigo-950/30"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {expanded ? (
            <ChevronDown className="h-3 w-3 shrink-0 text-indigo-700" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 text-indigo-700" />
          )}
          <Ruler className="h-3 w-3 shrink-0 text-indigo-700 dark:text-indigo-400" />
          <span className="truncate">Taludes e Seções Técnicas de Terraplenagem</span>
        </span>
        {result && (
          <span className="shrink-0 rounded bg-indigo-100 px-1 py-0.5 text-[7px] font-semibold text-indigo-900 dark:bg-indigo-900/60 dark:text-indigo-200">
            C {params.cutSlopeHPerV}:1 / A {params.fillSlopeHPerV}:1
          </span>
        )}
      </button>

      {expanded && (
        <div className="space-y-2 border-t border-indigo-100 p-2 dark:border-indigo-900/60">
          {/* Aviso obrigatório de segurança técnica */}
          <div
            data-testid="slope-safety-disclaimer"
            className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 p-1.5 text-[7.5px] leading-snug text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
            <span>
              <strong>{SLOPE_SAFETY_DISCLAIMER}</strong>
            </span>
          </div>

          {!hasPlatformResult && (
            <div className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[7.5px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
              Execute primeiro a análise da <strong>plataforma horizontal</strong> acima para
              modelar os taludes e gerar seções técnicas com a mesma cota e domínio.
            </div>
          )}

          {/* Parâmetros dos taludes (explicitamente identificados como hipóteses ilustrativas) */}
          <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50/40 p-1.5 dark:border-slate-800 dark:bg-slate-950/40">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[7.5px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Parâmetros geométricos (H:V)
              </span>
              {params.isIllustrativeDefault && (
                <span
                  data-testid="slope-illustrative-badge"
                  className="rounded bg-amber-100 px-1 py-0.5 text-[6.5px] font-bold uppercase text-amber-900 dark:bg-amber-900/50 dark:text-amber-200"
                >
                  Hipótese ilustrativa
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[7.5px]">
              <label className="space-y-0.5">
                <span className="text-slate-600 dark:text-slate-300">Talude corte (H:V)</span>
                <input
                  type="number"
                  data-testid="slope-cut-hv-input"
                  step={0.1}
                  min={0.1}
                  max={10}
                  value={params.cutSlopeHPerV}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0.1) {
                      onUpdateParams({cutSlopeHPerV: v, isIllustrativeDefault: false});
                    }
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-slate-600 dark:text-slate-300">Talude aterro (H:V)</span>
                <input
                  type="number"
                  data-testid="slope-fill-hv-input"
                  step={0.1}
                  min={0.1}
                  max={10}
                  value={params.fillSlopeHPerV}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0.1) {
                      onUpdateParams({fillSlopeHPerV: v, isIllustrativeDefault: false});
                    }
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-slate-600 dark:text-slate-300">Busca máxima (m)</span>
                <input
                  type="number"
                  data-testid="slope-max-dist-input"
                  step={5}
                  min={2}
                  max={120}
                  value={params.maxSearchDistanceM}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 2) {
                      onUpdateParams({maxSearchDistanceM: v});
                    }
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-slate-600 dark:text-slate-300">Precisão / passo</span>
                <select
                  aria-label="Precisão geométrica da modelagem de taludes"
                  value={params.tolerancePreset}
                  onChange={(e) =>
                    onUpdateParams({tolerancePreset: e.target.value as SlopeTolerancePreset})
                  }
                  className="w-full rounded border border-slate-300 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="fine">Alta (0,25 m)</option>
                  <option value="standard">Padrão (0,50 m)</option>
                  <option value="fast">Rápida (0,75 m)</option>
                </select>
              </label>
            </div>

            <div className="flex items-center justify-between gap-1 pt-0.5">
              <span className="text-[7px] text-slate-500">
                {hasNativeHandle ? 'MDT nativo disponível' : 'Sem handle nativo (.tif)'}
              </span>
              {onCompute && (
                <button
                  type="button"
                  data-testid="slope-compute-btn"
                  disabled={!hasPlatformResult || loading}
                  onClick={onCompute}
                  className="inline-flex items-center gap-1 rounded bg-indigo-700 px-2 py-1 text-[8px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-45"
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${loading ? 'animate-spin' : ''}`} />
                  {loading ? 'Modelando...' : result ? 'Atualizar taludes' : 'Modelar taludes'}
                </button>
              )}
            </div>
          </div>

          {/* Progresso e cancelamento */}
          {loading && progress && (
            <div className="space-y-1 rounded border border-indigo-200 bg-indigo-50 p-1.5 text-[7.5px] text-indigo-950">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate">{progress.stage}</span>
                <div className="flex items-center gap-1">
                  <span className="font-mono-tabular">{progress.pct}%</span>
                  {onCancel && (
                    <button
                      type="button"
                      data-testid="slope-cancel-btn"
                      onClick={onCancel}
                      title="Cancelar modelagem de taludes"
                      className="rounded p-0.5 text-rose-600 hover:bg-rose-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-indigo-200">
                <div
                  className="h-full bg-indigo-600 transition-all"
                  style={{width: `${Math.min(100, Math.max(5, progress.pct))}%`}}
                />
              </div>
            </div>
          )}

          {error && (
            <div
              data-testid="slope-error"
              className="rounded border border-rose-300 bg-rose-50 px-1.5 py-1 text-[7.5px] text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {/* Resultados: Volumes separados + Limites cadastrais */}
          {result && (
            <>
              <div
                data-testid="slope-volumes-summary"
                className="rounded border border-slate-200 bg-white p-1.5 space-y-1 dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div className="font-bold uppercase tracking-wide text-[7.5px] text-slate-600 dark:text-slate-300">
                  Volumes separados (sem dupla contagem)
                </div>
                <div className="grid grid-cols-3 gap-1 font-mono-tabular text-[7.5px]">
                  <div className="rounded bg-slate-50 p-1 dark:bg-slate-800/60">
                    <div className="text-[7px] text-slate-500">Plataforma</div>
                    <div className="text-rose-700 dark:text-rose-300">C: {fmt(result.volumes.platformCutM3)} m³</div>
                    <div className="text-sky-700 dark:text-sky-300">A: {fmt(result.volumes.platformFillM3)} m³</div>
                  </div>
                  <div className="rounded bg-indigo-50/70 p-1 dark:bg-indigo-950/40">
                    <div className="text-[7px] text-indigo-700 dark:text-indigo-300">Taludes (adic.)</div>
                    <div className="text-rose-700 dark:text-rose-300">C: {fmt(result.volumes.slopeCutM3)} m³</div>
                    <div className="text-sky-700 dark:text-sky-300">A: {fmt(result.volumes.slopeFillM3)} m³</div>
                  </div>
                  <div className="rounded bg-slate-900 p-1 text-white dark:bg-slate-950">
                    <div className="text-[7px] text-slate-300">Total geom.</div>
                    <div className="text-rose-300">C: {fmt(result.volumes.totalCutM3)} m³</div>
                    <div className="text-sky-300">A: {fmt(result.volumes.totalFillM3)} m³</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 text-[7.5px] font-mono-tabular">
                  <span>
                    Saldo total:{' '}
                    <strong>
                      {result.volumes.totalGeometricBalanceM3 >= 0 ? '+' : ''}
                      {fmt(result.volumes.totalGeometricBalanceM3)} m³
                    </strong>
                  </span>
                  <span className="text-slate-500">
                    Alcance máx.: C {fmt(result.maxCutRunM, 2)} m / A {fmt(result.maxFillRunM, 2)} m
                  </span>
                </div>
              </div>

              {/* Limites cadastrais e interferências */}
              <div
                data-testid="slope-cadastre-card"
                className={`rounded border p-1.5 space-y-0.5 text-[7.5px] ${
                  result.cadastre.exceedsLotBoundary
                    ? 'border-amber-400 bg-amber-50/70 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100'
                    : 'border-emerald-200 bg-emerald-50/50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-100'
                }`}
              >
                <div className="flex items-center justify-between font-bold">
                  <span>Limites cadastrais e interferências</span>
                  <span>
                    {result.cadastre.exceedsLotBoundary ? 'Ultrapassa divisa' : 'Interno ao lote'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 font-mono-tabular">
                  <div>Interna: {fmt(result.cadastre.insideLotAreaM2)} m²</div>
                  <div className={result.cadastre.exceedsLotBoundary ? 'font-bold text-rose-700 dark:text-rose-300' : ''}>
                    Excedente: {fmt(result.cadastre.outsideLotAreaM2)} m²
                  </div>
                  <div>Extrap. máx.: {fmt(result.cadastre.maxExceedanceDistM, 2)} m</div>
                  <div>Divisas afetadas: {result.cadastre.affectedBoundaryCount}</div>
                  <div>NoData faixa: {fmt(result.cadastre.noDataAreaM2)} m²</div>
                  <div>Cobertura MDT: {fmt(result.cadastre.coveragePct, 1)}%</div>
                </div>
              </div>

              {/* Controles de camadas 3D / Mapa */}
              <div className="rounded border border-slate-200 bg-white p-1.5 space-y-1 text-[7.5px] dark:border-slate-800 dark:bg-slate-900/60">
                <div className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
                  <Layers className="h-3 w-3" />
                  <span>Camadas 3D dos taludes</span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                  {(
                    [
                      {key: 'showNaturalMdt', label: 'Terreno natural'},
                      {key: 'showPlatform', label: 'Plataforma horiz.'},
                      {key: 'showCutSlopes', label: 'Taludes de corte'},
                      {key: 'showFillSlopes', label: 'Taludes de aterro'},
                      {key: 'showDaylightLines', label: 'Linhas de encontro'},
                      {key: 'showLotBoundary', label: 'Limites do lote'},
                      {key: 'showOutsideLotExceedance', label: 'Excedente fora lote'},
                    ] as Array<{key: keyof SlopeLayerVisibility; label: string}>
                  ).map((item) => (
                    <label key={item.key} className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(layerVisibility[item.key])}
                        onChange={(e) => onUpdateLayerVisibility({[item.key]: e.target.checked})}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <label className="flex items-center gap-1">
                    <span className="text-slate-500">Opac.</span>
                    <input
                      type="range"
                      min={0.15}
                      max={0.95}
                      step={0.05}
                      value={layerVisibility.slopeOpacity}
                      onChange={(e) =>
                        onUpdateLayerVisibility({slopeOpacity: Number(e.target.value)})
                      }
                      className="flex-1"
                    />
                  </label>
                  <label className="flex items-center gap-1" title="Afeta exclusivamente a visualização 3D/GLB — nunca os volumes">
                    <span className="text-slate-500">Exag. vis. {layerVisibility.verticalExaggerationVisualOnly.toFixed(1)}×</span>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.2}
                      value={layerVisibility.verticalExaggerationVisualOnly}
                      onChange={(e) =>
                        onUpdateLayerVisibility({
                          verticalExaggerationVisualOnly: Number(e.target.value),
                        })
                      }
                      className="flex-1"
                    />
                  </label>
                </div>
              </div>
            </>
          )}

          {/* Seções Técnicas */}
          <div className="space-y-1.5 rounded border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="text-[7.5px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Seções técnicas
            </div>
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                data-testid="slope-section-long-btn"
                disabled={!hasPlatformResult || sectionLoading}
                onClick={() => onGenerateSection?.('longitudinal')}
                className="rounded border border-indigo-200 bg-indigo-50 px-1 py-1 text-[7.5px] font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-45"
              >
                Longitudinal
              </button>
              <button
                type="button"
                data-testid="slope-section-trans-btn"
                disabled={!hasPlatformResult || sectionLoading}
                onClick={() => onGenerateSection?.('transversal')}
                className="rounded border border-indigo-200 bg-indigo-50 px-1 py-1 text-[7.5px] font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-45"
              >
                Transversal
              </button>
              <button
                type="button"
                data-testid="slope-section-free-btn"
                disabled={!hasPlatformResult || sectionLoading}
                onClick={() => onTogglePickingFreeSection?.(!pickingFreeSection)}
                className={`inline-flex items-center justify-center gap-0.5 rounded border px-1 py-1 text-[7.5px] font-semibold disabled:opacity-45 ${
                  pickingFreeSection
                    ? 'border-rose-600 bg-rose-600 text-white'
                    : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <PenTool className="h-2.5 w-2.5" />
                {pickingFreeSection ? `Cancelar (${freeSectionDraftCount}/2)` : 'Livre'}
              </button>
            </div>
            {pickingFreeSection && (
              <div className="rounded bg-rose-50 px-1.5 py-1 text-[7.5px] text-rose-900">
                Clique no mapa para marcar o <strong>ponto inicial</strong> e o{' '}
                <strong>ponto final</strong> da seção técnica livre.
              </div>
            )}

            {activeSection && (
              <div className="space-y-1">
                <div
                  data-testid="slope-section-svg-preview"
                  className="overflow-hidden rounded border border-slate-200 bg-white"
                  dangerouslySetInnerHTML={{__html: buildTechnicalSectionSvg(activeSection, 600, 245)}}
                />
                <div className="flex flex-wrap justify-between gap-1 font-mono-tabular text-[7px] text-slate-600 dark:text-slate-300">
                  <span>H: {fmt(activeSection.totalHorizontalDistM)} m</span>
                  <span>Área C: {fmt(activeSection.cutAreaM2)} m²</span>
                  <span>Área A: {fmt(activeSection.fillAreaM2)} m²</span>
                  <span>{activeSection.crossings.length} marc.</span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={onExportSectionSvg}
                    disabled={!onExportSectionSvg}
                    className="rounded border border-slate-200 py-0.5 text-[7px] font-semibold hover:bg-slate-50"
                  >
                    SVG
                  </button>
                  <button
                    type="button"
                    onClick={onExportSectionPng}
                    disabled={!onExportSectionPng}
                    className="rounded border border-slate-200 py-0.5 text-[7px] font-semibold hover:bg-slate-50"
                  >
                    PNG
                  </button>
                  <button
                    type="button"
                    onClick={onExportSectionCsv}
                    disabled={!onExportSectionCsv}
                    className="rounded border border-slate-200 py-0.5 text-[7px] font-semibold hover:bg-slate-50"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={onExportSectionGeoJson}
                    disabled={!onExportSectionGeoJson}
                    className="rounded border border-slate-200 py-0.5 text-[7px] font-semibold hover:bg-slate-50"
                  >
                    GeoJ.
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Cenários comparativos de taludes */}
          {result && (
            <div className="space-y-1.5 rounded border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="text-[7.5px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Cenários de taludes ({scenarios.length})
              </div>
              {onSaveScenario && (
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={scenarioName}
                    onChange={(e) => setScenarioName(e.target.value)}
                    placeholder={`Ex.: C ${params.cutSlopeHPerV}:1 / A ${params.fillSlopeHPerV}:1`}
                    className="flex-1 rounded border border-slate-200 bg-white px-1 py-0.5 text-[7.5px] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveScenario(scenarioName);
                      setScenarioName('');
                    }}
                    className="inline-flex items-center gap-0.5 rounded bg-indigo-700 px-1.5 py-0.5 text-[7.5px] font-semibold text-white hover:bg-indigo-600"
                  >
                    <Plus className="h-2.5 w-2.5" />
                    Salvar
                  </button>
                </div>
              )}
              {scenarios.length > 0 && (
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {scenarios.map((sc) => (
                    <div
                      key={sc.id}
                      className="flex items-center justify-between gap-1 rounded border border-slate-100 bg-slate-50/70 px-1.5 py-1 text-[7px] dark:border-slate-800 dark:bg-slate-800/40"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectScenario?.(sc)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate font-semibold text-slate-800 dark:text-slate-100">
                          {sc.name}
                        </div>
                        <div className="font-mono-tabular text-slate-500">
                          Plat {fmt(sc.platformElevationM, 2)} m · C {fmt(sc.volumes.totalCutM3, 0)} / A {fmt(sc.volumes.totalFillM3, 0)} m³
                          {sc.exceedsLotBoundary ? ` · Fora ${fmt(sc.outsideLotAreaM2, 0)} m²` : ''}
                        </div>
                      </button>
                      {onDeleteScenario && (
                        <button
                          type="button"
                          onClick={() => onDeleteScenario(sc.id)}
                          className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Avisos específicos da modelagem de taludes */}
          {result && result.warnings.length > 0 && (
            <div className="space-y-0.5 rounded border border-amber-200 bg-amber-50/60 px-1.5 py-1 text-[7px] leading-snug text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              {result.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {/* Exportações dos taludes */}
          {result && (
            <div className="grid grid-cols-5 gap-1">
              <button
                type="button"
                data-testid="slope-export-json"
                onClick={onExportJson}
                disabled={!onExportJson}
                className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 py-1 text-[7px] font-semibold hover:bg-slate-50 disabled:opacity-45"
              >
                <FileJson className="h-2.5 w-2.5" />
                JSON
              </button>
              <button
                type="button"
                data-testid="slope-export-csv"
                onClick={onExportCsv}
                disabled={!onExportCsv}
                className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 py-1 text-[7px] font-semibold hover:bg-slate-50 disabled:opacity-45"
              >
                <FileSpreadsheet className="h-2.5 w-2.5" />
                CSV
              </button>
              <button
                type="button"
                data-testid="slope-export-geojson"
                onClick={onExportGeoJson}
                disabled={!onExportGeoJson}
                className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 py-1 text-[7px] font-semibold hover:bg-slate-50 disabled:opacity-45"
              >
                <MapPin className="h-2.5 w-2.5" />
                GeoJ.
              </button>
              <button
                type="button"
                data-testid="slope-export-glb"
                onClick={onExportGlb}
                disabled={!onExportGlb || exportingGlb}
                className="inline-flex items-center justify-center gap-0.5 rounded border border-indigo-300 bg-indigo-50 py-1 text-[7px] font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-45"
              >
                <Download className="h-2.5 w-2.5" />
                GLB
              </button>
              <button
                type="button"
                data-testid="slope-export-png"
                onClick={onExportPng}
                disabled={!onExportPng}
                className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 py-1 text-[7px] font-semibold hover:bg-slate-50 disabled:opacity-45"
              >
                <Camera className="h-2.5 w-2.5" />
                PNG
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
