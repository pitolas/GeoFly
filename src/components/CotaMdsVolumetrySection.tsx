import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  Mountain,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  CotaMdsBuildingRecord,
  CotaMdsTerrainRefMethod,
  CotaMdsVolumetryParams,
  CotaMdsVolumetryResult,
  LocalMdtLayerConfig,
} from '../types/geoarch';
import {
  COTA_MDS_COMPAT_LABELS,
  COTA_MDS_DISCLAIMER,
  COTA_MDS_METHOD_LABELS,
  COTA_MDS_STATUS_LABELS,
} from '../utils/cotaMdsVolumetry';

interface CotaMdsVolumetrySectionProps {
  hasBuildings: boolean;
  localMdtLayers: LocalMdtLayerConfig[];
  selectedMdtId: string | null;
  onChangeSelectedMdtId: (id: string | null) => void;
  params: CotaMdsVolumetryParams;
  onUpdateParams: (patch: Partial<CotaMdsVolumetryParams>) => void;
  loading: boolean;
  progress: {stage: string; pct: number} | null;
  error: string | null;
  result: CotaMdsVolumetryResult | null;
  useThematicColors: boolean;
  onToggleUseThematicColors: (next: boolean) => void;
  selectedBuildingId: string | null;
  onCompute: () => void;
  onCancel: () => void;
  onExportGeoJson: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onExportGlb: () => void;
  exportingGlb: boolean;
  defaultOpen?: boolean;
}

type AggTab = 'lot' | 'block' | 'neighborhood' | 'studyArea';

function fmt(val: number | null | undefined, digits = 2, suffix = ''): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}${suffix}`;
}

export const CotaMdsVolumetrySection: React.FC<CotaMdsVolumetrySectionProps> = ({
  hasBuildings,
  localMdtLayers,
  selectedMdtId,
  onChangeSelectedMdtId,
  params,
  onUpdateParams,
  loading,
  progress,
  error,
  result,
  useThematicColors,
  onToggleUseThematicColors,
  selectedBuildingId,
  onCompute,
  onCancel,
  onExportGeoJson,
  onExportCsv,
  onExportJson,
  onExportGlb,
  exportingGlb,
  defaultOpen = true,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [aggTab, setAggTab] = useState<AggTab>('lot');

  const selectedRecord: CotaMdsBuildingRecord | null = useMemo(() => {
    if (!result || !selectedBuildingId) return null;
    return result.buildings.find((b) => b.featureId === selectedBuildingId) ?? null;
  }, [result, selectedBuildingId]);

  const aggRows = result ? result.aggregations[aggTab] : [];

  return (
    <section
      data-testid="cotamds-volumetry-section"
      className="rounded-md border border-cyan-300 bg-cyan-50/40 p-2.5 text-[10px] dark:border-cyan-900/70 dark:bg-cyan-950/20"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left font-bold text-cyan-950 dark:text-cyan-100"
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-cyan-700" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-cyan-700" />
          )}
          <Mountain className="h-3.5 w-3.5 text-cyan-700 dark:text-cyan-400" />
          <span>Altimetria e Volumetria — cotaMDS × MDT</span>
        </span>
        <span className="shrink-0 rounded bg-cyan-200/80 px-1 py-0.5 text-[8px] font-bold uppercase text-cyan-950 dark:bg-cyan-900 dark:text-cyan-200">
          {result
            ? result.auditReport.verticalCompatibility === 'proven'
              ? 'CONSIST.'
              : 'EXPLOR.'
            : '9.2.9.2'}
        </span>
      </button>

      {open && (
        <div className="mt-2 space-y-2">
          <div className="rounded border border-cyan-200 bg-white/80 p-1.5 text-[9px] leading-snug text-slate-700 dark:border-cyan-900/50 dark:bg-slate-900/60 dark:text-slate-200">
            <strong>Regra altimétrica:</strong>{' '}
            <code className="font-mono font-semibold text-cyan-900 dark:text-cyan-300">
              altura = cotaMDS − cota_terreno_MDT
            </code>
            . <code>cotaMDS</code> é tratada estritamente como altitude ortométrica absoluta (jamais
            somada ao MDT).
          </div>

          {/* Seletor de MDT carregado */}
          <label className="block space-y-0.5 text-[9.5px]">
            <span className="font-semibold">MDT municipal carregado</span>
            <select
              value={selectedMdtId ?? ''}
              onChange={(e) => onChangeSelectedMdtId(e.target.value || null)}
              className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="">(selecione um MDT local GeoTIFF)</option>
              {localMdtLayers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.metadata.fileName} ({l.metadata.horizontalEpsg || 'CRS n/d'} ·{' '}
                  {Math.max(l.metadata.resolutionX, l.metadata.resolutionY).toFixed(1)} m)
                </option>
              ))}
            </select>
          </label>

          {/* Método de cota de referência do terreno */}
          <div className="grid grid-cols-2 gap-1.5 text-[9.5px]">
            <label className="space-y-0.5">
              <span className="font-semibold">Cota de referência</span>
              <select
                value={params.terrainRefMethod}
                onChange={(e) =>
                  onUpdateParams({terrainRefMethod: e.target.value as CotaMdsTerrainRefMethod})
                }
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="min">Cota mínima</option>
                <option value="mean">Cota média</option>
                <option value="median">Cota mediana</option>
                <option value="percentile">Percentil configurável</option>
                <option value="manual">Cota manual</option>
              </select>
            </label>

            <label className="space-y-0.5">
              <span className="font-semibold">Cobertura mín. MDT (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                step={5}
                value={params.minCoveragePct}
                onChange={(e) =>
                  onUpdateParams({
                    minCoveragePct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                  })
                }
                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>

          {params.terrainRefMethod === 'percentile' && (
            <label className="flex items-center justify-between text-[9.5px]">
              <span>Percentil (0–100):</span>
              <input
                type="number"
                min={1}
                max={99}
                value={params.percentile}
                onChange={(e) =>
                  onUpdateParams({
                    percentile: Math.max(1, Math.min(99, Number(e.target.value) || 25)),
                  })
                }
                className="w-20 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          )}

          {params.terrainRefMethod === 'manual' && (
            <label className="flex items-center justify-between text-[9.5px]">
              <span>Cota manual de implantação (m):</span>
              <input
                type="number"
                step={0.5}
                value={params.manualElevationM}
                onChange={(e) =>
                  onUpdateParams({manualElevationM: Number(e.target.value) || 0})
                }
                className="w-24 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          )}

          {/* Exagero vertical puramente visual */}
          <label className="flex items-center justify-between text-[9.5px]">
            <span>Exagero vertical (apenas visual):</span>
            <select
              value={params.visualExaggerationVisualOnly}
              onChange={(e) =>
                onUpdateParams({visualExaggerationVisualOnly: Number(e.target.value) || 1})
              }
              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
            >
              <option value={1}>1,0× (técnico)</option>
              <option value={2}>2,0× (visual)</option>
              <option value={3}>3,0× (visual)</option>
            </select>
          </label>

          {/* Confirmações documentais (recolhíveis, padrão desmarcado = exploratório!) */}
          <details className="rounded border border-amber-200 bg-amber-50/70 p-1.5 text-[9px] dark:border-amber-900/50 dark:bg-amber-950/25">
            <summary className="cursor-pointer font-semibold text-amber-950 dark:text-amber-200">
              Verificação documental de datum vertical
            </summary>
            <div className="mt-1 space-y-1 text-amber-950 dark:text-amber-100">
              <label className="flex items-start gap-1.5">
                <input
                  type="checkbox"
                  checked={params.verticalDatumConfirmedByDoc}
                  onChange={(e) =>
                    onUpdateParams({verticalDatumConfirmedByDoc: e.target.checked})
                  }
                  className="mt-0.5"
                />
                <span>Compatibilidade do datum vertical (cotaMDS × MDT) comprovada em documento</span>
              </label>
              <label className="flex items-start gap-1.5">
                <input
                  type="checkbox"
                  checked={params.cotaMdsTopDefinitionConfirmed}
                  onChange={(e) =>
                    onUpdateParams({cotaMdsTopDefinitionConfirmed: e.target.checked})
                  }
                  className="mt-0.5"
                />
                <span>Definição de cotaMDS como superfície superior confirmada documentalmente</span>
              </label>
            </div>
          </details>

          {/* Ação calcular / cancelar */}
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={loading || !hasBuildings || !selectedMdtId}
              onClick={onCompute}
              className="flex flex-1 items-center justify-center gap-1 rounded bg-cyan-700 px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-cyan-800 disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>{result ? 'Recalcular cotaMDS × MDT' : 'Calcular cotaMDS × MDT'}</span>
            </button>
            {loading && (
              <button
                type="button"
                onClick={onCancel}
                className="rounded border border-rose-300 bg-rose-50 px-2 py-1.5 text-[9.5px] font-semibold text-rose-800"
              >
                Cancelar
              </button>
            )}
          </div>

          {!hasBuildings && (
            <div className="text-[9px] text-slate-500">
              Carregue edificações na Fonte A ou B acima para habilitar o cálculo.
            </div>
          )}
          {hasBuildings && !selectedMdtId && (
            <div className="text-[9px] text-amber-800 dark:text-amber-300">
              Importe/selecione um MDT municipal GeoTIFF para calcular a diferença altimétrica.
            </div>
          )}

          {loading && progress && (
            <div className="space-y-1 rounded border border-cyan-200 bg-white p-1.5 text-[9px] dark:border-cyan-900 dark:bg-slate-900">
              <div className="flex justify-between gap-2">
                <span className="truncate">{progress.stage}</span>
                <span className="font-mono font-bold">{Math.round(progress.pct)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-cyan-100 dark:bg-cyan-950">
                <div
                  className="h-full bg-cyan-600 transition-all"
                  style={{width: `${Math.min(100, Math.max(2, progress.pct))}%`}}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded border border-rose-200 bg-rose-50 p-1.5 text-[9px] text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-2 border-t border-cyan-200 pt-2 dark:border-cyan-900/60">
              {/* Badge de compatibilidade vertical */}
              <div
                className={`flex items-center gap-1.5 rounded border p-1.5 text-[9px] font-semibold ${
                  result.auditReport.verticalCompatibility === 'proven'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : result.auditReport.verticalCompatibility === 'incompatible'
                      ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
                      : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200'
                }`}
              >
                {result.auditReport.verticalCompatibility === 'proven' ? (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  Compatibilidade vertical: {COTA_MDS_COMPAT_LABELS[result.auditReport.verticalCompatibility]}
                  {' · '}
                  {COTA_MDS_METHOD_LABELS[result.params.terrainRefMethod]}
                </span>
              </div>

              <label className="flex items-center gap-1.5 text-[9.5px]">
                <input
                  type="checkbox"
                  checked={useThematicColors}
                  onChange={(e) => onToggleUseThematicColors(e.target.checked)}
                />
                <span>Exibir classificação temática por altura estimada no mapa 2D/3D</span>
              </label>

              {/* KPIs consolidados */}
              <div className="grid grid-cols-2 gap-1 text-[9px]">
                <div className="rounded bg-white/90 p-1.5 dark:bg-slate-900/70">
                  <div className="text-[8px] text-slate-500">Válidas / Inconsist. / Indisp.</div>
                  <div className="font-mono font-bold">
                    {result.summary.validEstimatedCount} / {result.summary.inconsistentCount} /{' '}
                    {result.summary.missingCotaMdsCount + result.summary.insufficientMdtCoverageCount}
                  </div>
                </div>
                <div className="rounded bg-white/90 p-1.5 dark:bg-slate-900/70">
                  <div className="text-[8px] text-slate-500">Vol. geom. aprox. (prismas)</div>
                  <div className="font-mono font-bold">
                    {fmt(result.summary.sumApproxVolumeM3, 0, ' m³')}
                  </div>
                </div>
                <div className="rounded bg-white/90 p-1.5 dark:bg-slate-900/70">
                  <div className="text-[8px] text-slate-500">Alturas (mín / méd / máx)</div>
                  <div className="font-mono font-semibold">
                    {fmt(result.summary.heightMinM, 1)} / {fmt(result.summary.heightMeanM, 1)} /{' '}
                    {fmt(result.summary.heightMaxM, 1, ' m')}
                  </div>
                </div>
                <div className="rounded bg-white/90 p-1.5 dark:bg-slate-900/70">
                  <div className="text-[8px] text-slate-500">Cobertura MDT média</div>
                  <div className="font-mono font-semibold">
                    {fmt(result.summary.avgMdtCoveragePct, 1, '%')}
                  </div>
                </div>
              </div>

              {/* Classes temáticas de altura */}
              <div className="space-y-0.5 text-[9px]">
                {result.heightClasses.map((hc) => (
                  <div key={hc.id} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-sm border border-black/15"
                        style={{backgroundColor: hc.color}}
                      />
                      <span>{hc.label}</span>
                    </span>
                    <span className="font-mono font-semibold">{hc.count}</span>
                  </div>
                ))}
              </div>

              {/* Ficha da edificação selecionada (cotaMDS × MDT) */}
              {selectedRecord && (
                <div
                  data-testid="cotamds-building-detail"
                  className="space-y-1 rounded border border-cyan-400 bg-white p-2 text-[9px] dark:border-cyan-700 dark:bg-slate-900"
                >
                  <div className="font-bold text-cyan-950 dark:text-cyan-200">
                    Altimetria — Edificação {selectedRecord.featureId}
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
                    <dt className="text-slate-500">cotaMDS original:</dt>
                    <dd className="font-mono font-semibold">{fmt(selectedRecord.cotaMdsOriginalM, 2, ' m')}</dd>
                    <dt className="text-slate-500">MDT mín / méd / med / máx:</dt>
                    <dd className="font-mono">
                      {fmt(selectedRecord.mdtMinM, 2)} / {fmt(selectedRecord.mdtMeanM, 2)} /{' '}
                      {fmt(selectedRecord.mdtMedianM, 2)} / {fmt(selectedRecord.mdtMaxM, 2, ' m')}
                    </dd>
                    <dt className="text-slate-500">Terreno de ref. ({selectedRecord.metodoCotaReferencia}):</dt>
                    <dd className="font-mono font-semibold">{fmt(selectedRecord.cotaTerrenoReferenciaM, 2, ' m')}</dd>
                    <dt className="text-slate-500">Altura estimada:</dt>
                    <dd
                      className={`font-mono font-bold ${
                        selectedRecord.statusEstimativa === 'inconsistent'
                          ? 'text-rose-700'
                          : 'text-cyan-800 dark:text-cyan-300'
                      }`}
                    >
                      {fmt(selectedRecord.alturaEstimadaM, 2, ' m')}
                    </dd>
                    <dt className="text-slate-500">Projeção / Vol. prisma:</dt>
                    <dd className="font-mono">
                      {fmt(selectedRecord.areaProjecaoM2, 1, ' m²')} ·{' '}
                      {fmt(selectedRecord.volumeAproximadoM3, 1, ' m³')}
                    </dd>
                    <dt className="text-slate-500">Status:</dt>
                    <dd className="font-semibold">
                      {COTA_MDS_STATUS_LABELS[selectedRecord.statusEstimativa]}
                    </dd>
                  </dl>
                  {selectedRecord.avisosMetodologicos.map((a, idx) => (
                    <div key={idx} className="flex items-start gap-1 text-[8.5px] text-amber-900 dark:text-amber-300">
                      <AlertTriangle className="mt-0.5 h-2.5 w-2.5 shrink-0" />
                      <span>{a}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Indicadores territoriais (sem dupla contagem) */}
              <details className="rounded border border-slate-200 bg-white/80 p-1.5 text-[9px] dark:border-slate-700 dark:bg-slate-900/60">
                <summary className="cursor-pointer font-semibold">
                  Indicadores territoriais (sem dupla contagem)
                </summary>
                <div className="mt-1.5 space-y-1.5">
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        {id: 'lot', label: 'Lote'},
                        {id: 'block', label: 'Quadra'},
                        {id: 'neighborhood', label: 'Bairro'},
                        {id: 'studyArea', label: 'Área'},
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setAggTab(t.id)}
                        className={`rounded border px-1 py-0.5 text-[8.5px] font-semibold ${
                          aggTab === t.id
                            ? 'border-cyan-600 bg-cyan-600 text-white'
                            : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto">
                    {aggRows.length === 0 ? (
                      <div className="py-1 text-center text-slate-400">
                        Sem feições carregadas para este agrupamento.
                      </div>
                    ) : (
                      aggRows.slice(0, 20).map((row) => (
                        <div
                          key={row.groupId}
                          className="flex items-center justify-between gap-2 border-b border-slate-100 pb-0.5 font-mono text-[8.5px] dark:border-slate-800"
                        >
                          <span className="truncate font-sans">{row.groupLabel}</span>
                          <span className="shrink-0">
                            {row.buildingCount}ed · {fmt(row.sumApproxVolumeM3, 0, ' m³')}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                  {aggRows[0] && (
                    <div className="text-[8px] italic text-slate-500">{aggRows[0].allocationRule}</div>
                  )}
                </div>
              </details>

              {/* Exportações rastreáveis: GeoJSON, CSV, JSON, GLB */}
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={onExportGeoJson}
                  className="flex items-center justify-center gap-0.5 rounded border border-slate-300 bg-white py-1 text-[9px] font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                >
                  <Download className="h-2.5 w-2.5" /> GeoJSON
                </button>
                <button
                  type="button"
                  onClick={onExportCsv}
                  className="flex items-center justify-center gap-0.5 rounded border border-slate-300 bg-white py-1 text-[9px] font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                >
                  <Download className="h-2.5 w-2.5" /> CSV
                </button>
                <button
                  type="button"
                  onClick={onExportJson}
                  className="flex items-center justify-center gap-0.5 rounded border border-slate-300 bg-white py-1 text-[9px] font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                >
                  <Download className="h-2.5 w-2.5" /> JSON
                </button>
                <button
                  type="button"
                  disabled={exportingGlb || result.summary.validEstimatedCount === 0}
                  onClick={onExportGlb}
                  className="flex items-center justify-center gap-0.5 rounded border border-cyan-400 bg-cyan-50 py-1 text-[9px] font-semibold text-cyan-900 hover:bg-cyan-100 disabled:opacity-50 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200"
                >
                  {exportingGlb ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Box className="h-2.5 w-2.5" />}
                  GLB
                </button>
              </div>

              <p className="text-[8px] italic leading-snug text-slate-500">{COTA_MDS_DISCLAIMER}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
