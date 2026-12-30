import React, {useEffect, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Info,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {Diagnostic3DSnapshot} from '../utils/render3dAudit';
import type {
  ConsistencyCheckStatus,
  IntegratedConsistencyReport,
} from '../utils/integratedValidation';
import type {CotaMdsAuditReport} from '../types/geoarch';
import {COTA_MDS_COMPAT_LABELS, COTA_MDS_METHOD_LABELS} from '../utils/cotaMdsVolumetry';
import {
  clearAllManagedPerfCaches,
  formatBytesPtBr,
  getPerfTelemetrySnapshot,
  startFpsSampler,
  type PerfTelemetrySnapshot,
} from '../utils/perfCacheManager';

interface Diagnostics3DPanelProps {
  snapshot: Diagnostic3DSnapshot | null;
  consistencyReport?: IntegratedConsistencyReport | null;
  defaultOpen?: boolean;
  defaultPerfOpen?: boolean;
  defaultConsistencyOpen?: boolean;
  cotaMdsAuditReport?: CotaMdsAuditReport | null;
  defaultCotaMdsOpen?: boolean;
}

function fmtOptM(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Indisponível';
  return `${val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} m`;
}

function baseSourceLabel(src: Diagnostic3DSnapshot['envelopeBaseSource']): string {
  switch (src) {
    case 'platform':
      return 'Plataforma simulada';
    case 'manual-ground':
      return 'Cota manual do envelope';
    case 'lot-mdt-mean-visual':
      return 'Cota média do lote (MDT · visual)';
    case 'zero-default':
      return '0,00 m (padrão sem plataforma)';
    default:
      return 'Indisponível';
  }
}

function fmtOptMs(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Indisponível';
  return `${val.toLocaleString('pt-BR', {minimumFractionDigits: 1, maximumFractionDigits: 1})} ms`;
}

function fmtOptInt(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Indisponível';
  return val.toLocaleString('pt-BR');
}

function consistencyStatusStyle(status: ConsistencyCheckStatus): string {
  switch (status) {
    case 'pass':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200';
    case 'warning':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200';
    case 'fail':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200';
    default:
      return 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  }
}

function consistencyStatusLabel(status: ConsistencyCheckStatus): string {
  switch (status) {
    case 'pass':
      return 'OK';
    case 'warning':
      return 'Aviso';
    case 'fail':
      return 'Falha';
    default:
      return 'Indisp.';
  }
}

export const Diagnostics3DPanel: React.FC<Diagnostics3DPanelProps> = ({
  snapshot,
  consistencyReport = null,
  defaultOpen = false,
  defaultPerfOpen = false,
  defaultConsistencyOpen = false,
  cotaMdsAuditReport = null,
  defaultCotaMdsOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [perfOpen, setPerfOpen] = useState(defaultPerfOpen);
  const [consistencyOpen, setConsistencyOpen] = useState(defaultConsistencyOpen);
  const [cotaMdsOpen, setCotaMdsOpen] = useState(defaultCotaMdsOpen);
  const [perfSnap, setPerfSnap] = useState<PerfTelemetrySnapshot | null>(() =>
    defaultOpen && defaultPerfOpen ? getPerfTelemetrySnapshot() : null,
  );

  // Zero overhead quando fechado: loop de FPS e atualização periódica só rodam se ambas seções estiverem abertas
  useEffect(() => {
    if (!open || !perfOpen) return;
    const refresh = () => setPerfSnap(getPerfTelemetrySnapshot());
    refresh();
    const stopFps = startFpsSampler(() => refresh());
    const timer = window.setInterval(refresh, 750);
    return () => {
      stopFps();
      window.clearInterval(timer);
    };
  }, [open, perfOpen]);

  const errorCount = snapshot?.alerts.filter((a) => a.severity === 'error').length ?? 0;
  const warnCount = snapshot?.alerts.filter((a) => a.severity === 'warning').length ?? 0;

  return (
    <section
      id="diagnostics-3d-panel"
      data-testid="diagnostics-3d-panel"
      className="border-t border-slate-200 pt-3 space-y-2 dark:border-slate-800"
    >
      <button
        type="button"
        data-testid="diagnostics-3d-toggle-btn"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-left text-xs font-bold text-slate-800 hover:text-teal-700 dark:text-slate-100 dark:hover:text-teal-400"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-teal-600" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-teal-600" />
          )}
          <Activity className="h-3.5 w-3.5 text-teal-600" />
          <span>Diagnóstico 3D</span>
        </span>
        <span className="flex items-center gap-1 text-[9.5px] font-semibold">
          {errorCount > 0 ? (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {errorCount} erro{errorCount > 1 ? 's' : ''}
            </span>
          ) : warnCount > 0 ? (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              {warnCount} alerta{warnCount > 1 ? 's' : ''}
            </span>
          ) : (
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
              OK
            </span>
          )}
        </span>
      </button>

      {open && (snapshot || cotaMdsAuditReport) && (
        <div
          data-testid="diagnostics-3d-body"
          className="space-y-2 rounded border border-slate-200 bg-slate-50/80 p-2 text-[10px] dark:border-slate-700 dark:bg-slate-900/60"
        >
          {snapshot && (
            <>
          {/* Fonte e resoluções */}
          <div className="space-y-1">
            <div className="font-semibold uppercase tracking-wider text-[8.5px] text-slate-500">
              Fonte Altimétrica e Resoluções
            </div>
            <div className="grid grid-cols-1 gap-0.5 text-slate-700 dark:text-slate-200">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">MDT ativo</span>
                <span className="truncate font-semibold text-right">
                  {snapshot.activeMdtName ?? 'Indisponível'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Res. original</span>
                <span className="font-mono-tabular text-right">
                  {snapshot.originalResolutionText ?? 'Indisponível'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Res. visualização</span>
                <span className="font-mono-tabular text-right">
                  {snapshot.visualResolutionText ?? 'Indisponível'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">GeoTIFF nativo</span>
                <span
                  className={`font-semibold text-right ${
                    snapshot.nativeHandleStatus === 'attached'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : snapshot.nativeHandleStatus === 'missing-reattach'
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500'
                  }`}
                >
                  {snapshot.nativeHandleStatus === 'attached'
                    ? 'Anexado (leitura 1 m)'
                    : snapshot.nativeHandleStatus === 'missing-reattach'
                      ? 'Reanexação necessária'
                      : 'Não aplicável (fonte externa)'}
                </span>
              </div>
            </div>
          </div>

          {/* Referenciais */}
          <div className="border-t border-slate-200 pt-1.5 space-y-0.5 dark:border-slate-700">
            <div className="font-semibold uppercase tracking-wider text-[8.5px] text-slate-500">
              Referencial Horizontal e Vertical
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Horizontal</span>
              <span className="font-mono-tabular text-right font-medium text-slate-800 dark:text-slate-200">
                {snapshot.horizontalCrs ?? 'Indisponível'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Datum vertical</span>
              <span
                className={`text-right ${
                  snapshot.verticalDatumDeclared
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {snapshot.verticalDatumStatus}
              </span>
            </div>
          </div>

          {/* Consistência de altitudes e extrusão */}
          <div className="border-t border-slate-200 pt-1.5 space-y-0.5 dark:border-slate-700">
            <div className="font-semibold uppercase tracking-wider text-[8.5px] text-slate-500">
              Altitudes e Extrusão 3D
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Cota da plataforma</span>
              <span className="font-mono-tabular font-semibold text-teal-800 dark:text-teal-300">
                {fmtOptM(snapshot.platformElevationM)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Base do envelope</span>
              <span className="font-mono-tabular text-right">
                {fmtOptM(snapshot.envelopeBaseM)}
                {snapshot.envelopeBaseSource && (
                  <span className="block font-sans text-[8.5px] text-slate-400">
                    {baseSourceLabel(snapshot.envelopeBaseSource)}
                  </span>
                )}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Altura da extrusão</span>
              <span className="font-mono-tabular font-semibold">
                {fmtOptM(snapshot.envelopeHeightM)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Altitude do topo</span>
              <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                {fmtOptM(snapshot.envelopeTopAltitudeM)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Exagero vertical visual</span>
              <span className="font-mono-tabular font-bold text-indigo-700 dark:text-indigo-300">
                {snapshot.effectiveExaggeration.toFixed(1).replace('.', ',')}× (apenas visual)
              </span>
            </div>
          </div>

          {/* Estado das camadas 3D */}
          <div className="border-t border-slate-200 pt-1.5 space-y-1 dark:border-slate-700">
            <div className="font-semibold uppercase tracking-wider text-[8.5px] text-slate-500">
              Estado das Camadas 3D
            </div>
            <div className="grid grid-cols-1 gap-0.5">
              {snapshot.layersState.map((l) => (
                <div key={l.label} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1 text-slate-700 dark:text-slate-200">
                    {l.active ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                    ) : (
                      <span className="inline-block h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                    )}
                    <span>{l.label}</span>
                  </span>
                  <span className="text-[9px] text-slate-500">
                    {l.active ? l.detail ?? 'Ativa' : 'Inativa'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Alertas de inconsistência */}
          {snapshot.alerts.length > 0 && (
            <div
              data-testid="diagnostics-3d-alerts"
              className="border-t border-slate-200 pt-1.5 space-y-1 dark:border-slate-700"
            >
              <div className="font-semibold uppercase tracking-wider text-[8.5px] text-slate-500">
                Alertas Técnicos
              </div>
              {snapshot.alerts.map((al) => (
                <div
                  key={al.code}
                  className={`flex items-start gap-1.5 rounded border px-1.5 py-1 text-[9px] leading-snug ${
                    al.severity === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
                      : al.severity === 'warning'
                        ? 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                        : 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200'
                  }`}
                >
                  {al.severity === 'error' ? (
                    <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-600" />
                  ) : al.severity === 'warning' ? (
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                  ) : (
                    <Info className="mt-0.5 h-3 w-3 shrink-0 text-sky-600" />
                  )}
                  <span>{al.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Fase 9.2.8.2: Seção recolhível Desempenho e Memória (zero overhead quando fechada) */}
          <div className="border-t border-slate-200 pt-1.5 dark:border-slate-700">
            <button
              type="button"
              data-testid="diagnostics-perf-toggle-btn"
              onClick={() => setPerfOpen((v) => !v)}
              aria-expanded={perfOpen}
              className="flex w-full items-center justify-between text-left text-[10px] font-bold text-slate-700 hover:text-teal-700 dark:text-slate-200 dark:hover:text-teal-400"
            >
              <span className="flex items-center gap-1">
                {perfOpen ? (
                  <ChevronDown className="h-3 w-3 text-teal-600" />
                ) : (
                  <ChevronRight className="h-3 w-3 text-teal-600" />
                )}
                <Cpu className="h-3 w-3 text-teal-600" />
                <span>Desempenho e Memória</span>
              </span>
              {perfSnap && perfSnap.alerts.length > 0 && (
                <span className="rounded bg-amber-100 px-1 py-0.5 text-[8.5px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                  {perfSnap.alerts.length}
                </span>
              )}
            </button>

            {perfOpen && perfSnap && (
              <div
                data-testid="diagnostics-perf-body"
                className="mt-1.5 space-y-1 rounded border border-slate-200 bg-white/80 p-1.5 text-[9.5px] dark:border-slate-700 dark:bg-slate-950/40"
              >
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">FPS aproximado</span>
                  <span className="font-mono-tabular font-semibold">
                    {perfSnap.approxFps !== null ? `${perfSnap.approxFps} fps` : 'Indisponível'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Carregamento MDT</span>
                  <span className="font-mono-tabular">{fmtOptMs(perfSnap.lastMdtLoadMs)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Geração das malhas</span>
                  <span className="font-mono-tabular">{fmtOptMs(perfSnap.lastMeshGenMs)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Atualização visualização</span>
                  <span className="font-mono-tabular">{fmtOptMs(perfSnap.lastViewUpdateMs)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Vértices / Triângulos</span>
                  <span className="font-mono-tabular">
                    {perfSnap.renderedVertices !== null || perfSnap.renderedTriangles !== null
                      ? `${fmtOptInt(perfSnap.renderedVertices)} / ${fmtOptInt(perfSnap.renderedTriangles)}`
                      : 'Indisponível'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Blocos/tiles em cache</span>
                  <span className="font-mono-tabular">{fmtOptInt(perfSnap.cachedRasterBlocks)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Memória caches GeoVix</span>
                  <span className="font-mono-tabular font-semibold">
                    {formatBytesPtBr(perfSnap.estimatedCacheBytes)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Heap JS (navegador)</span>
                  <span className="font-mono-tabular">
                    {perfSnap.jsHeapUsedBytes !== null
                      ? `${formatBytesPtBr(perfSnap.jsHeapUsedBytes)}${
                          perfSnap.jsHeapLimitBytes !== null
                            ? ` / ${formatBytesPtBr(perfSnap.jsHeapLimitBytes)}`
                            : ''
                        }`
                      : 'Indisponível'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Tarefas ativas / canceladas</span>
                  <span className="font-mono-tabular">
                    {perfSnap.activeTasks} / {perfSnap.cancelledTasks}
                  </span>
                </div>

                {perfSnap.caches.length > 0 && (
                  <div className="border-t border-slate-200 pt-1 space-y-0.5 dark:border-slate-800">
                    {perfSnap.caches.map((c) => (
                      <div key={c.name} className="flex justify-between gap-1 text-[8.5px] text-slate-500">
                        <span className="truncate">{c.name}</span>
                        <span className="font-mono-tabular shrink-0">
                          {c.entries}/{c.maxEntries} · {formatBytesPtBr(c.bytesUsed)}
                          {c.hits + c.misses > 0 ? ` · ${c.hits}h/${c.misses}m` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {perfSnap.alerts.length > 0 && (
                  <div className="border-t border-slate-200 pt-1 space-y-0.5 dark:border-slate-800">
                    {perfSnap.alerts.map((al) => (
                      <div
                        key={al.code}
                        className="flex items-start gap-1 rounded border border-amber-200 bg-amber-50 px-1 py-0.5 text-[8.5px] text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
                      >
                        <AlertTriangle className="mt-0.5 h-2.5 w-2.5 shrink-0 text-amber-600" />
                        <span>{al.message}</span>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  data-testid="diagnostics-perf-clear-btn"
                  onClick={() => {
                    clearAllManagedPerfCaches();
                    setPerfSnap(getPerfTelemetrySnapshot());
                  }}
                  className="mt-1 flex w-full items-center justify-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[9px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  <span>Limpar caches de tiles e janelas</span>
                </button>
              </div>
            )}
          </div>

          {/* Fase 9.2.8.3: Subseção recolhível Consistência Geométrica e Altimétrica */}
          {consistencyReport && (
            <div className="border-t border-slate-200 pt-1.5 dark:border-slate-700">
              <button
                type="button"
                data-testid="diagnostics-consistency-toggle-btn"
                onClick={() => setConsistencyOpen((v) => !v)}
                aria-expanded={consistencyOpen}
                className="flex w-full items-center justify-between text-left text-[10px] font-bold text-slate-700 hover:text-teal-700 dark:text-slate-200 dark:hover:text-teal-400"
              >
                <span className="flex items-center gap-1">
                  {consistencyOpen ? (
                    <ChevronDown className="h-3 w-3 text-teal-600" />
                  ) : (
                    <ChevronRight className="h-3 w-3 text-teal-600" />
                  )}
                  <CheckCircle2 className="h-3 w-3 text-teal-600" />
                  <span>Consistência Geométrica e Altimétrica</span>
                </span>
                <span className="flex items-center gap-1 text-[8.5px] font-semibold">
                  {consistencyReport.failCount > 0 ? (
                    <span className="rounded bg-rose-100 px-1 py-0.5 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                      {consistencyReport.failCount} falha{consistencyReport.failCount > 1 ? 's' : ''}
                    </span>
                  ) : consistencyReport.warningCount > 0 ? (
                    <span className="rounded bg-amber-100 px-1 py-0.5 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                      {consistencyReport.warningCount} aviso{consistencyReport.warningCount > 1 ? 's' : ''}
                    </span>
                  ) : consistencyReport.passCount > 0 ? (
                    <span className="rounded bg-emerald-100 px-1 py-0.5 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                      {consistencyReport.passCount} OK
                    </span>
                  ) : (
                    <span className="rounded bg-slate-200 px-1 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      Indisp.
                    </span>
                  )}
                </span>
              </button>

              {consistencyOpen && (
                <div
                  data-testid="diagnostics-consistency-body"
                  className="mt-1.5 space-y-1 rounded border border-slate-200 bg-white/80 p-1.5 text-[9.5px] dark:border-slate-700 dark:bg-slate-950/40"
                >
                  {consistencyReport.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className="space-y-0.5 border-b border-slate-100 pb-1 last:border-b-0 last:pb-0 dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {chk.label}
                        </span>
                        <span
                          className={`rounded px-1 py-0.5 text-[8px] font-bold uppercase ${consistencyStatusStyle(chk.status)}`}
                        >
                          {consistencyStatusLabel(chk.status)}
                        </span>
                      </div>
                      <p className="text-[8.5px] leading-snug text-slate-600 dark:text-slate-300">
                        {chk.detail}
                      </p>
                    </div>
                  ))}
                  <p className="pt-1 text-[8px] leading-snug text-slate-500 italic">
                    {consistencyReport.disclaimer}
                  </p>
                </div>
              )}
            </div>
          )}
            </>
          )}

          {/* Fase 9.2.9.2: Qualidade das Alturas (cotaMDS × MDT) */}
          {cotaMdsAuditReport && (
            <div className="border-t border-slate-200 pt-1.5 dark:border-slate-700">
              <button
                type="button"
                data-testid="diagnostics-cotamds-toggle-btn"
                onClick={() => setCotaMdsOpen((v) => !v)}
                aria-expanded={cotaMdsOpen}
                className="flex w-full items-center justify-between text-left text-[10px] font-bold text-slate-700 hover:text-cyan-700 dark:text-slate-200 dark:hover:text-cyan-400"
              >
                <span className="flex items-center gap-1">
                  {cotaMdsOpen ? (
                    <ChevronDown className="h-3 w-3 text-cyan-600" />
                  ) : (
                    <ChevronRight className="h-3 w-3 text-cyan-600" />
                  )}
                  <Info className="h-3 w-3 text-cyan-600" />
                  <span>Qualidade das Alturas (cotaMDS × MDT)</span>
                </span>
                <span className="rounded bg-cyan-100 px-1 py-0.5 text-[8px] font-bold uppercase text-cyan-900 dark:bg-cyan-950/60 dark:text-cyan-200">
                  {cotaMdsAuditReport.verticalCompatibility === 'proven'
                    ? 'OK'
                    : cotaMdsAuditReport.verticalCompatibility === 'incompatible'
                      ? 'Incomp.'
                      : 'Explor.'}
                </span>
              </button>

              {cotaMdsOpen && (
                <div
                  data-testid="diagnostics-cotamds-body"
                  className="mt-1.5 space-y-0.5 rounded border border-slate-200 bg-white/80 p-1.5 text-[9px] dark:border-slate-700 dark:bg-slate-950/40"
                >
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Fonte vetorial</span>
                    <span className="truncate font-semibold text-right">{cotaMdsAuditReport.vectorSourceLabel}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Campo cotaMDS</span>
                    <span className="font-mono text-right">{cotaMdsAuditReport.cotaMdsFieldName ?? 'Não encontrado'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Fonte MDT</span>
                    <span className="truncate text-right">{cotaMdsAuditReport.mdtSourceName ?? 'Indisponível'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Res. original</span>
                    <span className="font-mono text-right">{fmtOptM(cotaMdsAuditReport.mdtOriginalResolutionM)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Cobertura média</span>
                    <span className="font-mono text-right">
                      {cotaMdsAuditReport.coverageAvgPct !== null
                        ? `${cotaMdsAuditReport.coverageAvgPct.toFixed(1)}%`
                        : 'Indisponível'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">CRS horizontal</span>
                    <span className="font-mono text-right">{cotaMdsAuditReport.horizontalCrs}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Ref. cotaMDS</span>
                    <span className="text-right">{cotaMdsAuditReport.cotaMdsVerticalRef}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Ref. MDT</span>
                    <span className="text-right">{cotaMdsAuditReport.mdtVerticalRef}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Compatibilidade</span>
                    <span className="font-semibold text-right">
                      {COTA_MDS_COMPAT_LABELS[cotaMdsAuditReport.verticalCompatibility]}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Método terreno</span>
                    <span className="text-right">{COTA_MDS_METHOD_LABELS[cotaMdsAuditReport.terrainRefMethod]}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Process. / Válidas</span>
                    <span className="font-mono text-right">
                      {cotaMdsAuditReport.processedCount} / {cotaMdsAuditReport.validCount}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Ausentes / Inconsist.</span>
                    <span className="font-mono text-right">
                      {cotaMdsAuditReport.unavailableCount} / {cotaMdsAuditReport.inconsistentCount}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {open && !snapshot && (
        <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[10px] text-slate-500 dark:border-slate-700 dark:bg-slate-900/60">
          Diagnóstico indisponível no momento.
        </div>
      )}
    </section>
  );
};
