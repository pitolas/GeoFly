import React, {useState} from 'react';
import {
  AlertTriangle,
  Camera,
  Download,
  FileJson,
  FileSpreadsheet,
  Layers,
  MapPin,
  Mountain,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  PlatformComparisonProfile,
  PlatformCutFillResult,
  PlatformDomainKind,
  PlatformElevationMode,
  PlatformGeotechParams,
  PlatformIntegrationMethod,
  PlatformLayerVisibility,
} from '../types/geoarch';

interface PlatformCutFillSectionProps {
  domainKind: PlatformDomainKind;
  onChangeDomainKind: (kind: PlatformDomainKind) => void;
  hasCustomPolygon: boolean;
  onUseStudyPolygonAsCustom?: () => void;
  elevationMode: PlatformElevationMode;
  onChangeElevationMode: (mode: PlatformElevationMode) => void;
  manualElevationM: number;
  onChangeManualElevationM: (val: number) => void;
  integrationMethod: PlatformIntegrationMethod;
  onChangeIntegrationMethod: (method: PlatformIntegrationMethod) => void;
  allowResampledApprox: boolean;
  onToggleAllowResampledApprox: (next: boolean) => void;
  hasMdtDataset: boolean;
  hasNativeHandle: boolean;
  onReattachNativeMdtFile?: (file: File) => void;
  loading: boolean;
  progress: {stage: string; pct: number} | null;
  error: string | null;
  onCancel?: () => void;
  onCompute?: () => void;
  result: PlatformCutFillResult | null;
  geotechParams: PlatformGeotechParams;
  onUpdateGeotechParams: (patch: Partial<PlatformGeotechParams>) => void;
  layerVisibility: PlatformLayerVisibility;
  onUpdateLayerVisibility: (patch: Partial<PlatformLayerVisibility>) => void;
  comparisonProfile: PlatformComparisonProfile | null;
  comparisonProfileLoading?: boolean;
  onGenerateComparisonProfile?: () => void;
  onExportProfileCsv?: () => void;
  onExportProfileGeoJson?: () => void;
  onExportJson?: () => void;
  onExportCsv?: () => void;
  onExportGeoJson?: () => void;
  onExportGlb?: () => void;
  onExportPng?: () => void;
  exportingGlb?: boolean;
  /** Módulo expansível da Fase 9.2.7.5 (Taludes e Seções Técnicas de Terraplenagem). */
  slopeSectionSlot?: React.ReactNode;
}

function fmt(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

const DOMAIN_OPTIONS: Array<{id: PlatformDomainKind; label: string}> = [
  {id: 'adjusted-to-tp', label: 'Implantação TO/TP'},
  {id: 'raw-setbacks', label: 'Envelope bruto'},
  {id: 'whole-lot', label: 'Lote inteiro (hip.)'},
  {id: 'custom-polygon', label: 'Polígono usuário'},
];

const ELEV_MODES: Array<{id: PlatformElevationMode; label: string}> = [
  {id: 'min', label: 'Mínima'},
  {id: 'mean', label: 'Média'},
  {id: 'max', label: 'Máxima'},
  {id: 'balanced', label: 'Equilíbrio'},
  {id: 'manual', label: 'Manual'},
];

export const PlatformCutFillSection: React.FC<PlatformCutFillSectionProps> = ({
  domainKind,
  onChangeDomainKind,
  hasCustomPolygon,
  onUseStudyPolygonAsCustom,
  elevationMode,
  onChangeElevationMode,
  manualElevationM,
  onChangeManualElevationM,
  integrationMethod,
  onChangeIntegrationMethod,
  allowResampledApprox,
  onToggleAllowResampledApprox,
  hasMdtDataset,
  hasNativeHandle,
  onReattachNativeMdtFile,
  loading,
  progress,
  error,
  onCancel,
  onCompute,
  result,
  geotechParams,
  onUpdateGeotechParams,
  layerVisibility,
  onUpdateLayerVisibility,
  comparisonProfile,
  comparisonProfileLoading = false,
  onGenerateComparisonProfile,
  onExportProfileCsv,
  onExportProfileGeoJson,
  onExportJson,
  onExportCsv,
  onExportGeoJson,
  onExportGlb,
  onExportPng,
  exportingGlb = false,
  slopeSectionSlot,
}) => {
  const [showGeotech, setShowGeotech] = useState(false);

  const sliderMin = result ? result.terrainStats.minElevationM - 3 : -5;
  const sliderMax = result ? result.terrainStats.maxElevationM + 3 : 20;

  return (
    <div
      id="platform-cutfill-section"
      data-testid="platform-cutfill-section"
      className="rounded border border-sky-200 bg-sky-50/30 p-2 space-y-2 text-[9.5px] dark:border-sky-900 dark:bg-sky-950/20"
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Mountain className="h-3.5 w-3.5 shrink-0 text-sky-700 dark:text-sky-400" />
          <span className="truncate font-bold text-sky-950 dark:text-sky-100">
            Implantação Topográfica — MDT / Cortes e Aterros
          </span>
        </div>
        {hasMdtDataset && onCompute && (
          <button
            type="button"
            data-testid="platform-cutfill-compute-btn"
            disabled={loading}
            onClick={onCompute}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-sky-700 bg-sky-700 px-2 py-0.5 text-[8px] font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-2.5 w-2.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Calculando...' : result ? 'Recalcular' : 'Analisar'}
          </button>
        )}
      </div>

      {/* Sem MDT importado */}
      {!hasMdtDataset && (
        <div
          data-testid="platform-no-mdt-notice"
          className="rounded border border-amber-300 bg-amber-50 p-1.5 text-[8px] text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          Importe o GeoTIFF oficial (ex.: <strong>SQL_mnt_clip.tif</strong>, EPSG:31984) em{' '}
          <strong>Camadas</strong> para habilitar o cálculo volumétrico de corte e aterro sobre a
          superfície real do terreno.
        </div>
      )}

      {/* Handle nativo perdido após recarga */}
      {hasMdtDataset && !hasNativeHandle && (
        <div
          data-testid="platform-missing-handle-warning"
          className="space-y-1 rounded border border-rose-300 bg-rose-50 p-1.5 text-[8px] text-rose-950 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <div className="flex items-start gap-1">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-rose-600" />
            <span>
              <strong>Handle nativo indisponível após recarga.</strong> Reanexe o arquivo{' '}
              <code>.tif</code> original para calcular volumes na resolução nativa de 1 m (não
              utilizamos silenciosamente a grade reduzida).
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {onReattachNativeMdtFile && (
              <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-rose-400 bg-white px-1.5 py-0.5 text-[8px] font-semibold text-rose-900 hover:bg-rose-100 dark:bg-slate-900 dark:text-rose-200">
                <Upload className="h-2.5 w-2.5" />
                Reanexar .tif original
                <input
                  type="file"
                  accept=".tif,.tiff"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onReattachNativeMdtFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            <label className="inline-flex items-center gap-1 text-[7.5px] text-rose-900 dark:text-rose-200">
              <input
                type="checkbox"
                checked={allowResampledApprox}
                onChange={(e) => onToggleAllowResampledApprox(e.target.checked)}
              />
              Permitir aproximação pela grade reduzida (não nativo)
            </label>
          </div>
        </div>
      )}

      {/* Seleção do domínio da plataforma */}
      {hasMdtDataset && (
        <div className="space-y-1 rounded border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex items-center justify-between text-[7.5px] font-semibold uppercase tracking-wide text-slate-500">
            <span>Domínio de movimentação de terra</span>
            <select
              aria-label="Método de integração volumétrica"
              value={integrationMethod}
              onChange={(e) =>
                onChangeIntegrationMethod(e.target.value as PlatformIntegrationMethod)
              }
              className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[7.5px] normal-case font-normal text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="exact-cell-polygon">Célula × polígono (exato)</option>
              <option value="pixel-center-approx">Centro da célula (aprox.)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {DOMAIN_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`platform-domain-btn-${opt.id}`}
                onClick={() => onChangeDomainKind(opt.id)}
                className={`rounded border px-1.5 py-1 text-[8px] font-semibold transition-colors ${
                  domainKind === opt.id
                    ? 'border-sky-600 bg-sky-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {domainKind === 'custom-polygon' && !hasCustomPolygon && (
            <div className="flex items-center justify-between gap-1 rounded bg-amber-50 px-1.5 py-1 text-[7.5px] text-amber-900">
              <span>Desenhe um polígono no mapa ou use a área desenhada atual.</span>
              {onUseStudyPolygonAsCustom && (
                <button
                  type="button"
                  onClick={onUseStudyPolygonAsCustom}
                  className="shrink-0 rounded border border-amber-400 bg-white px-1.5 py-0.5 font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Usar desenho
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Barra de progresso e cancelamento */}
      {loading && progress && (
        <div
          data-testid="platform-cutfill-loading"
          className="space-y-1 rounded border border-sky-200 bg-sky-50 p-1.5 text-[8px] text-sky-900"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="truncate font-medium">{progress.stage}</span>
            <div className="flex items-center gap-1">
              <span className="font-mono-tabular">{progress.pct}%</span>
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="rounded p-0.5 text-rose-600 hover:bg-rose-100"
                  title="Cancelar análise"
                >
                  <XCircle className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded bg-sky-200">
            <div
              className="h-full bg-sky-600 transition-all"
              style={{width: `${Math.min(100, Math.max(5, progress.pct))}%`}}
            />
          </div>
        </div>
      )}

      {error && (
        <div
          data-testid="platform-cutfill-error"
          className="rounded border border-rose-300 bg-rose-50 px-1.5 py-1 text-[8px] text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {/* Definição da cota da plataforma */}
      {hasMdtDataset && (
        <div className="space-y-1.5 rounded border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="text-[7.5px] font-semibold uppercase tracking-wide text-slate-500">
            Cota da plataforma horizontal
          </div>
          <div className="grid grid-cols-5 gap-1">
            {ELEV_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                data-testid={`platform-elev-mode-${m.id}`}
                onClick={() => onChangeElevationMode(m.id)}
                className={`rounded border px-1 py-0.5 text-[7.5px] font-semibold ${
                  elevationMode === m.id
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="range"
              aria-label="Ajustar cota manual da plataforma (m)"
              min={sliderMin}
              max={sliderMax}
              step={0.05}
              value={result ? result.platformElevationM : manualElevationM}
              onChange={(e) => {
                onChangeElevationMode('manual');
                onChangeManualElevationM(Number(e.target.value));
              }}
              className="flex-1"
            />
            <input
              type="number"
              aria-label="Cota manual da plataforma em metros"
              data-testid="platform-manual-elev-input"
              step={0.05}
              value={
                elevationMode === 'manual'
                  ? manualElevationM
                  : result
                    ? result.platformElevationM
                    : manualElevationM
              }
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onChangeElevationMode('manual');
                  onChangeManualElevationM(v);
                }
              }}
              className="w-16 rounded border border-sky-300 bg-white px-1 py-0.5 text-right font-mono-tabular text-[9px] dark:border-sky-800 dark:bg-slate-800"
            />
            <span className="text-[8px] text-slate-500">m</span>
          </div>
          {result?.balancedElevationM !== null && result?.balancedElevationM !== undefined && (
            <div className="flex items-center justify-between text-[7.5px] text-slate-600 dark:text-slate-300">
              <span>
                Equilíbrio numérico (corte = aterro):{' '}
                <strong className="font-mono-tabular">
                  {fmt(result.balancedElevationM, 3)} m
                </strong>
              </span>
              <span className="text-slate-400">
                (Média: {fmt(result.terrainStats.meanElevationM, 2)} m)
              </span>
            </div>
          )}
        </div>
      )}

      {/* Resultados lado a lado: Terreno Natural / Plataforma / Movimentação de Terra */}
      {result && (
        <>
          <div
            data-testid="platform-cutfill-results"
            className="grid grid-cols-3 gap-1 text-[7.5px]"
          >
            <div className="rounded border border-slate-200 bg-white p-1.5 space-y-0.5 dark:border-slate-700 dark:bg-slate-900/60">
              <div className="font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Terreno Natural
              </div>
              <div className="font-mono-tabular">Mín: {fmt(result.terrainStats.minElevationM, 2)} m</div>
              <div className="font-mono-tabular">Méd: {fmt(result.terrainStats.meanElevationM, 2)} m</div>
              <div className="font-mono-tabular">Máx: {fmt(result.terrainStats.maxElevationM, 2)} m</div>
              <div className="font-mono-tabular text-slate-500">
                Δh: {fmt(result.terrainStats.rangeM, 2)} m
              </div>
              <div className="font-mono-tabular text-slate-500">
                Cob.: {fmt(result.summary.coveragePct, 1)}%
              </div>
            </div>

            <div className="rounded border border-indigo-200 bg-indigo-50/50 p-1.5 space-y-0.5 dark:border-indigo-900 dark:bg-indigo-950/30">
              <div className="font-bold uppercase tracking-wide text-indigo-800 dark:text-indigo-200">
                Plataforma
              </div>
              <div className="font-mono-tabular font-bold text-indigo-950 dark:text-indigo-100">
                Cota: {fmt(result.platformElevationM, 2)} m
              </div>
              <div className="font-mono-tabular">Área: {fmt(result.summary.terrainAreaM2, 1)} m²</div>
              <div className="font-mono-tabular">Edif.: +{fmt(result.buildingHeightM, 1)} m</div>
              <div className="font-mono-tabular font-semibold text-sky-900 dark:text-sky-200">
                Topo: {fmt(result.absoluteTopElevationM, 2)} m
              </div>
              <div className="text-[7px] text-slate-500 truncate" title={result.sourceEpsg}>
                {result.isNativeResolution
                  ? `Nativo ${fmt(result.effectiveResolutionM, 2)} m`
                  : `Aprox. ${fmt(result.effectiveResolutionM, 2)} m`}
              </div>
            </div>

            <div className="rounded border border-rose-200 bg-rose-50/40 p-1.5 space-y-0.5 dark:border-rose-900 dark:bg-rose-950/20">
              <div className="font-bold uppercase tracking-wide text-rose-800 dark:text-rose-200">
                Terra (Geom.)
              </div>
              <div className="font-mono-tabular font-semibold text-rose-700 dark:text-rose-300">
                Corte: {fmt(result.summary.cutVolumeInSituM3, 1)} m³
              </div>
              <div className="font-mono-tabular font-semibold text-sky-700 dark:text-sky-300">
                Aterro: {fmt(result.summary.fillVolumeCompactedM3, 1)} m³
              </div>
              <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                Bal.: {result.summary.geometricBalanceM3 >= 0 ? '+' : ''}
                {fmt(result.summary.geometricBalanceM3, 1)} m³
              </div>
              <div className="font-mono-tabular text-[7px] text-slate-500">
                C:{fmt(result.summary.cutAreaM2, 0)} / A:{fmt(result.summary.fillAreaM2, 0)} m²
              </div>
              <div className="font-mono-tabular text-[7px] text-slate-500">
                Máx C:{fmt(result.summary.maxCutDepthM, 2)} / A:{fmt(result.summary.maxFillHeightM, 2)} m
              </div>
            </div>
          </div>

          <div className="text-[7px] leading-snug text-slate-500 dark:text-slate-400">
            <strong>Domínio:</strong> {result.domainLabel} · <strong>Método:</strong>{' '}
            {result.integrationMethodLabel} ({result.summary.partialBoundaryCellCount} px parciais
            de borda, {result.summary.noDataCellCount} NoData).
          </div>

          {/* Balanço geotécnico opcional (nunca presumido) */}
          <div className="rounded border border-slate-200 bg-white p-1.5 space-y-1 dark:border-slate-800 dark:bg-slate-900/60">
            <button
              type="button"
              onClick={() => setShowGeotech((v) => !v)}
              className="flex w-full items-center justify-between text-[8px] font-semibold text-slate-700 dark:text-slate-200"
            >
              <span>Balanço de materiais (fatores geotécnicos opcionais)</span>
              <span>{showGeotech ? '−' : '+'}</span>
            </button>
            {!showGeotech && (
              <div className="text-[7.5px] text-slate-500">{result.massBalance.note}</div>
            )}
            {showGeotech && (
              <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                <div className="grid grid-cols-2 gap-1 text-[7.5px]">
                  <label className="space-y-0.5">
                    <span className="text-slate-500">Empolamento (ex.: 1,25)</span>
                    <input
                      type="number"
                      step={0.05}
                      min={1}
                      value={geotechParams.bulkingFactor ?? ''}
                      placeholder="Não inf."
                      onChange={(e) =>
                        onUpdateGeotechParams({
                          bulkingFactor: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-slate-200 px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-slate-500">Compactação (ex.: 0,85)</span>
                    <input
                      type="number"
                      step={0.05}
                      min={0.1}
                      max={1.5}
                      value={geotechParams.compactionFactor ?? ''}
                      placeholder="Não inf."
                      onChange={(e) =>
                        onUpdateGeotechParams({
                          compactionFactor: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-slate-200 px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-slate-500">Perdas (%)</span>
                    <input
                      type="number"
                      step={1}
                      min={0}
                      max={95}
                      value={geotechParams.lossPct ?? ''}
                      placeholder="Não inf."
                      onChange={(e) =>
                        onUpdateGeotechParams({
                          lossPct: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-slate-200 px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-slate-500">Empréstimo (m³)</span>
                    <input
                      type="number"
                      step={10}
                      min={0}
                      value={geotechParams.borrowMaterialM3 ?? ''}
                      placeholder="Não inf."
                      onChange={(e) =>
                        onUpdateGeotechParams({
                          borrowMaterialM3: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-slate-200 px-1 py-0.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                    />
                  </label>
                </div>
                {result.massBalance.hasGeotechParams && (
                  <div className="grid grid-cols-2 gap-1 rounded bg-slate-50 p-1 text-[7.5px] font-mono-tabular dark:bg-slate-800/60">
                    <div>Corte empolado: {fmt(result.massBalance.cutBulkedM3, 1)} m³</div>
                    <div>Aterro (in situ): {fmt(result.massBalance.fillRequiredBankM3, 1)} m³</div>
                    <div>Excedente: {fmt(result.massBalance.surplusM3, 1)} m³</div>
                    <div>Empréstimo nec.: {fmt(result.massBalance.borrowNeededM3, 1)} m³</div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Controles de visibilidade 3D / Mapa */}
          <div className="rounded border border-slate-200 bg-white p-1.5 space-y-1 text-[7.5px] dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
              <Layers className="h-3 w-3" />
              <span>Camadas no mapa 3D / GLB</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  {key: 'showPlatform', label: 'Plataforma'},
                  {key: 'showCut', label: 'Corte (verm.)'},
                  {key: 'showFill', label: 'Aterro (azul)'},
                  {key: 'showIntersection', label: 'Interseção'},
                  {key: 'showEnvelope', label: 'Envelope'},
                  {key: 'showNaturalMdt', label: 'MDT natural'},
                ] as Array<{key: keyof PlatformLayerVisibility; label: string}>
              ).map((item) => (
                <label key={item.key} className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={Boolean(layerVisibility[item.key])}
                    onChange={(e) => onUpdateLayerVisibility({[item.key]: e.target.checked})}
                  />
                  <span className="truncate">{item.label}</span>
                </label>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-0.5">
              <span className="text-slate-500">Opac. corte/aterro</span>
              <input
                type="range"
                min={0.1}
                max={0.95}
                step={0.05}
                value={layerVisibility.cutFillOpacity}
                onChange={(e) =>
                  onUpdateLayerVisibility({cutFillOpacity: Number(e.target.value)})
                }
                className="flex-1"
              />
            </div>
          </div>

          {/* Perfil Comparativo (Terreno Natural × Plataforma) */}
          <div className="rounded border border-slate-200 bg-white p-1.5 space-y-1 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[8px] font-semibold text-slate-800 dark:text-slate-100">
                Perfil comparativo (Terreno × Plataforma)
              </span>
              {onGenerateComparisonProfile && (
                <button
                  type="button"
                  data-testid="platform-profile-generate-btn"
                  disabled={comparisonProfileLoading}
                  onClick={onGenerateComparisonProfile}
                  className="rounded border border-sky-300 bg-sky-50 px-1.5 py-0.5 text-[7.5px] font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                >
                  {comparisonProfileLoading ? 'Gerando...' : 'Gerar perfil'}
                </button>
              )}
            </div>
            {comparisonProfile && comparisonProfile.points.length >= 2 && (() => {
              const pts = comparisonProfile.points;
              const validElevs = pts
                .map((p) => p.terrainElevationM)
                .filter((v): v is number => v !== null && Number.isFinite(v));
              const minY = Math.min(...validElevs, comparisonProfile.platformElevationM) - 0.5;
              const maxY = Math.max(...validElevs, comparisonProfile.platformElevationM) + 0.5;
              const maxX = Math.max(0.1, comparisonProfile.totalHorizontalDistM);
              const W = 280;
              const H = 82;
              const pad = 8;
              const sx = (d: number) => pad + (d / maxX) * (W - pad * 2);
              const sy = (z: number) => H - pad - ((z - minY) / Math.max(0.1, maxY - minY)) * (H - pad * 2);

              const terrainPath = pts
                .filter((p) => p.terrainElevationM !== null)
                .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${sx(p.horizontalDistM).toFixed(1)},${sy(p.terrainElevationM!).toFixed(1)}`)
                .join(' ');
              const platY = sy(comparisonProfile.platformElevationM);

              return (
                <div className="space-y-1">
                  <svg
                    data-testid="platform-comparison-profile-svg"
                    viewBox={`0 0 ${W} ${H}`}
                    className="w-full rounded border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60"
                  >
                    <line
                      x1={pad}
                      y1={platY}
                      x2={W - pad}
                      y2={platY}
                      stroke="#4338ca"
                      strokeWidth={1.6}
                      strokeDasharray="4,2"
                    />
                    <path d={terrainPath} fill="none" stroke="#0f766e" strokeWidth={1.6} />
                    {pts.map((p) =>
                      p.terrainElevationM !== null && p.status !== 'balance' ? (
                        <line
                          key={p.index}
                          x1={sx(p.horizontalDistM)}
                          y1={sy(p.terrainElevationM)}
                          x2={sx(p.horizontalDistM)}
                          y2={platY}
                          stroke={p.status === 'cut' ? '#e11d48' : '#0284c7'}
                          strokeWidth={1.1}
                          opacity={0.45}
                        />
                      ) : null,
                    )}
                  </svg>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[7px] font-mono-tabular text-slate-600 dark:text-slate-300">
                    <span>Horiz.: {fmt(comparisonProfile.totalHorizontalDistM, 1)} m</span>
                    <span>
                      3D: {comparisonProfile.totalDist3dM !== null ? `${fmt(comparisonProfile.totalDist3dM, 1)} m` : 'N/D'}
                    </span>
                    <span>C:{fmt(comparisonProfile.cutLengthM, 1)} m / A:{fmt(comparisonProfile.fillLengthM, 1)} m</span>
                    <span>{comparisonProfile.intersectionCount} cruz.</span>
                  </div>
                  <div className="flex gap-1">
                    {onExportProfileCsv && (
                      <button
                        type="button"
                        onClick={onExportProfileCsv}
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[7px] font-semibold hover:bg-slate-50"
                      >
                        CSV Perfil
                      </button>
                    )}
                    {onExportProfileGeoJson && (
                      <button
                        type="button"
                        onClick={onExportProfileGeoJson}
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[7px] font-semibold hover:bg-slate-50"
                      >
                        GeoJSON Perfil
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Avisos técnicos e geotécnicos */}
          {result.warnings.length > 0 && (
            <div className="rounded border border-amber-200 bg-amber-50/70 px-1.5 py-1 text-[7.5px] leading-snug text-amber-950 space-y-0.5 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              {result.warnings.map((w, idx) => (
                <div key={idx}>• {w}</div>
              ))}
            </div>
          )}

          {/* Exportações da plataforma */}
          <div className="grid grid-cols-5 gap-1">
            <button
              type="button"
              data-testid="platform-export-json"
              onClick={onExportJson}
              disabled={!onExportJson}
              className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 px-1 py-1 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <FileJson className="h-2.5 w-2.5" />
              JSON
            </button>
            <button
              type="button"
              data-testid="platform-export-csv"
              onClick={onExportCsv}
              disabled={!onExportCsv}
              className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 px-1 py-1 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <FileSpreadsheet className="h-2.5 w-2.5" />
              CSV
            </button>
            <button
              type="button"
              data-testid="platform-export-geojson"
              onClick={onExportGeoJson}
              disabled={!onExportGeoJson}
              className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 px-1 py-1 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <MapPin className="h-2.5 w-2.5" />
              GeoJ.
            </button>
            <button
              type="button"
              data-testid="platform-export-glb"
              onClick={onExportGlb}
              disabled={!onExportGlb || exportingGlb}
              className="inline-flex items-center justify-center gap-0.5 rounded border border-sky-300 bg-sky-50 px-1 py-1 text-[7.5px] font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-45"
            >
              <Download className="h-2.5 w-2.5" />
              GLB
            </button>
            <button
              type="button"
              data-testid="platform-export-png"
              onClick={onExportPng}
              disabled={!onExportPng}
              className="inline-flex items-center justify-center gap-0.5 rounded border border-slate-200 px-1 py-1 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <Camera className="h-2.5 w-2.5" />
              PNG
            </button>
          </div>
        </>
      )}

      {slopeSectionSlot}

      <div className="text-[7px] italic leading-snug text-slate-500">
        Simulação técnica preliminar — não representa projeto executivo de terraplenagem nem
        aprovação urbanística.
      </div>
    </div>
  );
};
