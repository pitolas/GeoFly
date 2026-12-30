import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileJson,
  FileSpreadsheet,
  MapPin,
  Ruler,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  BuildableEnvelopeGeometryMode,
  LotBoundaryCategory,
  SetbackAuditLabelMode,
  SetbackAuditResult,
} from '../types/geoarch';
import {
  getBoundaryCategoryLabel,
  getComplianceStatusLabel,
  suggestBoundaryClassificationsFromFronts,
} from '../utils/setbackAudit';
import {
  DEFAULT_SETBACK_AUDIT_LABEL_MODE,
  SETBACK_AUDIT_LABEL_MODE_OPTIONS,
} from '../utils/setbackAuditLabels';

interface SetbackAuditSectionProps {
  active: boolean;
  onToggleActive: (next: boolean) => void;
  visibleOnMap: boolean;
  onToggleVisibleOnMap: (next: boolean) => void;
  auditResult: SetbackAuditResult | null;
  selectedEdgeIndex: number | null;
  onSelectEdgeIndex: (edgeIndex: number | null) => void;
  labelMode?: SetbackAuditLabelMode;
  onChangeLabelMode?: (mode: SetbackAuditLabelMode) => void;
  activeGeometryMode: BuildableEnvelopeGeometryMode;
  onChangeGeometryMode: (mode: BuildableEnvelopeGeometryMode) => void;
  frontEdgeIndices: number[];
  onSetEdgeCategory: (edgeIndex: number, category: LotBoundaryCategory) => void;
  onApplyClassifications: (map: Record<number, LotBoundaryCategory>) => void;
  onClearClassifications: () => void;
  onExportCsv?: () => void;
  onExportJson?: () => void;
  onExportGeoJson?: () => void;
}

function fmtM(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

const CATEGORY_OPTIONS: Array<{value: LotBoundaryCategory; label: string}> = [
  {value: 'unclassified', label: 'Não classificado'},
  {value: 'frontal', label: 'Frontal'},
  {value: 'lateral', label: 'Lateral'},
  {value: 'rear', label: 'Fundos'},
];

export const SetbackAuditSection: React.FC<SetbackAuditSectionProps> = ({
  active,
  onToggleActive,
  visibleOnMap,
  onToggleVisibleOnMap,
  auditResult,
  selectedEdgeIndex,
  onSelectEdgeIndex,
  labelMode = DEFAULT_SETBACK_AUDIT_LABEL_MODE,
  onChangeLabelMode,
  activeGeometryMode,
  onChangeGeometryMode,
  frontEdgeIndices,
  onSetEdgeCategory,
  onApplyClassifications,
  onClearClassifications,
  onExportCsv,
  onExportJson,
  onExportGeoJson,
}) => {
  const selectedEdge =
    auditResult && selectedEdgeIndex !== null
      ? auditResult.edges.find((e) => e.edgeIndex === selectedEdgeIndex) ?? null
      : null;

  const hasAnyFrontInAudit =
    auditResult?.edges.some((e) => e.category === 'frontal') ?? frontEdgeIndices.length > 0;

  return (
    <div
      id="setback-audit-section"
      data-testid="setback-audit-section"
      className="rounded border border-slate-200 bg-white p-2 space-y-2 text-[9.5px] dark:border-slate-800 dark:bg-slate-900/60"
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Ruler className="h-3.5 w-3.5 shrink-0 text-sky-700 dark:text-sky-400" />
          <span className="truncate font-bold text-slate-900 dark:text-white">
            Auditoria de Afastamentos (EPSG:31984)
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {active && (
            <button
              type="button"
              data-testid="setback-audit-visibility-btn"
              onClick={() => onToggleVisibleOnMap(!visibleOnMap)}
              title={visibleOnMap ? 'Ocultar medições no mapa' : 'Exibir medições no mapa'}
              className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
            >
              {visibleOnMap ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            </button>
          )}
          <button
            type="button"
            data-testid="setback-audit-toggle-btn"
            onClick={() => onToggleActive(!active)}
            className={`rounded border px-2 py-0.5 text-[8.5px] font-semibold transition-colors ${
              active
                ? 'border-sky-700 bg-sky-700 text-white hover:bg-sky-600'
                : 'border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200'
            }`}
          >
            {active ? 'Encerrar auditoria' : 'Auditar afastamentos'}
          </button>
        </div>
      </div>

      {!active && (
        <div className="text-[8.5px] leading-snug text-slate-500 dark:text-slate-400">
          Meça metricamente em SIRGAS 2000 / UTM 24S (EPSG:31984) a distância real entre cada
          divisa cadastral e a implantação selecionada (envelope bruto ou ajustado à TO/TP).
        </div>
      )}

      {active && auditResult && (
        <>
          {/* Limitação jurídica explícita */}
          <div
            data-testid="setback-audit-legal-disclaimer"
            className="rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-[8px] leading-snug text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <div className="flex items-start gap-1">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
              <span>
                <strong>Conformidade geométrica hipotética ≠ validação normativa.</strong>{' '}
                {auditResult.legalNote}
              </span>
            </div>
          </div>

          {/* Seletor de geometria auditada (sincronizado com o envelope) */}
          <div className="space-y-1 rounded border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-slate-800/50">
            <div className="flex items-center justify-between text-[7.5px] font-semibold uppercase tracking-wide text-slate-500">
              <span>Geometria auditada</span>
              <span className="font-mono-tabular normal-case">
                Tol.: ±{fmtM(auditResult.toleranceM, 2)} m
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  {id: 'adjusted-to-tp', label: 'Implantação TO/TP (ajustada)'},
                  {id: 'raw-setbacks', label: 'Envelope bruto (afast.)'},
                ] as Array<{id: BuildableEnvelopeGeometryMode; label: string}>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`setback-audit-mode-${opt.id}`}
                  onClick={() => onChangeGeometryMode(opt.id)}
                  className={`rounded border px-1.5 py-1 text-[8px] font-semibold transition-colors ${
                    activeGeometryMode === opt.id
                      ? opt.id === 'adjusted-to-tp'
                        ? 'border-teal-600 bg-teal-600 text-white'
                        : 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[7.5px] font-mono-tabular text-slate-600 dark:text-slate-300">
              <span>Frontal: {fmtM(auditResult.parametersUsed.frontalSetbackM, 2)} m</span>
              <span>Lateral: {fmtM(auditResult.parametersUsed.lateralSetbackM, 2)} m</span>
              <span>Fundos: {fmtM(auditResult.parametersUsed.rearSetbackM, 2)} m</span>
              {auditResult.hasMultipleFronts && (
                <span className="font-sans font-semibold text-indigo-700 dark:text-indigo-300">
                  • Múltiplas frentes / esquina
                </span>
              )}
            </div>
          </div>

          {/* Resumo quantitativo */}
          <div
            data-testid="setback-audit-summary"
            className="grid grid-cols-3 gap-1 text-[8px]"
          >
            <div className="rounded border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/60">
              <div className="text-[7px] text-slate-500">Verificadas / Total</div>
              <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                {auditResult.summary.verifiedCount} / {auditResult.summary.totalEdges}
              </div>
            </div>
            <div className="rounded border border-emerald-200 bg-emerald-50/70 p-1 dark:border-emerald-900 dark:bg-emerald-950/30">
              <div className="text-[7px] text-emerald-800 dark:text-emerald-300">
                Conformidades
              </div>
              <div className="font-mono-tabular font-bold text-emerald-900 dark:text-emerald-100">
                {auditResult.summary.compliantCount}
              </div>
            </div>
            <div className="rounded border border-rose-200 bg-rose-50/70 p-1 dark:border-rose-900 dark:bg-rose-950/30">
              <div className="text-[7px] text-rose-800 dark:text-rose-300">Conflitos</div>
              <div className="font-mono-tabular font-bold text-rose-900 dark:text-rose-100">
                {auditResult.summary.nonCompliantCount}
              </div>
            </div>
            <div className="rounded border border-amber-200 bg-amber-50/70 p-1 dark:border-amber-900 dark:bg-amber-950/30">
              <div className="text-[7px] text-amber-800 dark:text-amber-300">
                Pendentes classif.
              </div>
              <div className="font-mono-tabular font-bold text-amber-900 dark:text-amber-100">
                {auditResult.summary.pendingClassificationCount}
              </div>
            </div>
            <div className="col-span-2 rounded border border-sky-200 bg-sky-50/70 p-1 dark:border-sky-900 dark:bg-sky-950/30">
              <div className="text-[7px] text-sky-800 dark:text-sky-300">
                Menor afastamento medido
              </div>
              <div className="font-mono-tabular font-bold text-sky-900 dark:text-sky-100">
                {auditResult.summary.minMeasuredDistanceM !== null
                  ? `${fmtM(auditResult.summary.minMeasuredDistanceM, 2)} m (${auditResult.summary.minMeasuredEdgeId})`
                  : '—'}
                {auditResult.summary.worstDeficitM !== null && (
                  <span className="ml-1 text-rose-700 dark:text-rose-300">
                    · pior Δ {fmtM(auditResult.summary.worstDeficitM, 2)} m
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Fase 9.2.7.3.1: Controle inteligente de rótulos no mapa */}
          <div
            data-testid="setback-audit-label-mode-controls"
            className="rounded border border-slate-200 bg-slate-50 p-1.5 space-y-1 dark:border-slate-700 dark:bg-slate-800/50"
          >
            <div className="flex items-center justify-between gap-1 text-[7.5px]">
              <span className="font-semibold uppercase tracking-wide text-slate-500">
                Rótulos no mapa
              </span>
              <span className="text-[7px] text-slate-400">
                {labelMode === 'hidden'
                  ? 'Ocultos (tabela preservada)'
                  : labelMode === 'selected'
                    ? 'Apenas divisa selecionada'
                    : 'Sem colisão automática'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {SETBACK_AUDIT_LABEL_MODE_OPTIONS.map((opt) => {
                const isActive = labelMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`setback-audit-label-mode-${opt.id}`}
                    title={opt.title}
                    onClick={() => onChangeLabelMode?.(opt.id)}
                    aria-pressed={isActive}
                    className={`rounded border px-1.5 py-0.5 text-[7.5px] font-semibold transition-colors ${
                      isActive
                        ? 'border-sky-700 bg-sky-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ações explícitas de classificação (nunca automáticas) */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="setback-audit-suggest-btn"
              disabled={!hasAnyFrontInAudit}
              onClick={() => {
                const activeFronts = auditResult.edges
                  .filter((e) => e.category === 'frontal' && e.ringType === 'exterior')
                  .map((e) => e.edgeIndex);
                const fronts = activeFronts.length > 0 ? activeFronts : frontEdgeIndices;
                const suggested = suggestBoundaryClassificationsFromFronts(
                  auditResult.edges,
                  fronts,
                );
                onApplyClassifications(suggested);
              }}
              title="Hipótese manual: classifica divisa oposta como Fundos e demais como Lateral"
              className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[7.5px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Sparkles className="h-3 w-3" />
              Classificar restantes (hipótese)
            </button>
            <button
              type="button"
              data-testid="setback-audit-clear-btn"
              onClick={onClearClassifications}
              title="Limpar classificações manuais das divisas"
              className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 px-1.5 py-1 text-[7.5px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
            >
              <Trash2 className="h-3 w-3" />
              Limpar
            </button>
          </div>

          {/* Avisos da auditoria */}
          {auditResult.warnings.length > 0 && (
            <div className="rounded border border-amber-200 bg-amber-50/70 px-1.5 py-1 text-[7.5px] leading-snug text-amber-950 space-y-0.5 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              {auditResult.warnings.map((w, idx) => (
                <div key={idx}>• {w}</div>
              ))}
            </div>
          )}

          {/* Tabela interativa por divisa cadastral */}
          <div className="max-h-56 overflow-auto rounded border border-slate-200 dark:border-slate-700">
            <table
              data-testid="setback-audit-table"
              className="w-full border-collapse text-[8px]"
            >
              <thead className="sticky top-0 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <tr>
                  <th className="px-1 py-1 text-left font-semibold">Divisa</th>
                  <th className="px-1 py-1 text-right font-semibold">Comp.</th>
                  <th className="px-1 py-1 text-left font-semibold">Categoria</th>
                  <th className="px-1 py-1 text-right font-semibold">Exig.</th>
                  <th className="px-1 py-1 text-right font-semibold">Med.</th>
                  <th className="px-1 py-1 text-right font-semibold">Δ</th>
                  <th className="px-1 py-1 text-center font-semibold">Sit.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditResult.edges.map((edge) => {
                  const isSelected = selectedEdgeIndex === edge.edgeIndex;
                  const rowBg = isSelected
                    ? 'bg-sky-50 dark:bg-sky-950/50'
                    : edge.status === 'non-compliant'
                      ? 'bg-rose-50/40 dark:bg-rose-950/20'
                      : '';
                  return (
                    <tr
                      key={edge.edgeId}
                      data-testid={`setback-audit-row-${edge.edgeId}`}
                      onClick={() => onSelectEdgeIndex(edge.edgeIndex)}
                      className={`cursor-pointer hover:bg-sky-50/60 dark:hover:bg-slate-800/70 ${rowBg}`}
                    >
                      <td className="px-1 py-1 font-mono-tabular font-semibold whitespace-nowrap text-slate-900 dark:text-white">
                        {edge.edgeId}
                      </td>
                      <td className="px-1 py-1 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                        {fmtM(edge.lengthM, 1)}
                      </td>
                      <td
                        className="px-1 py-0.5"
                        onClick={(ev) => ev.stopPropagation()}
                      >
                        <select
                          aria-label={`Categoria da divisa ${edge.edgeId}`}
                          data-testid={`setback-audit-cat-${edge.edgeId}`}
                          value={edge.category}
                          onChange={(ev) =>
                            onSetEdgeCategory(
                              edge.edgeIndex,
                              ev.target.value as LotBoundaryCategory,
                            )
                          }
                          className="w-full rounded border border-slate-200 bg-white px-0.5 py-0.5 text-[7.5px] dark:border-slate-700 dark:bg-slate-900"
                        >
                          {CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-1 text-right font-mono-tabular text-slate-700 dark:text-slate-200">
                        {edge.requiredSetbackM !== null ? fmtM(edge.requiredSetbackM, 2) : '—'}
                      </td>
                      <td
                        className={`px-1 py-1 text-right font-mono-tabular font-semibold ${
                          edge.status === 'non-compliant'
                            ? 'text-rose-700 dark:text-rose-300'
                            : edge.status === 'compliant'
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {auditResult.hasFootprint ? fmtM(edge.measuredMinDistanceM, 2) : '—'}
                      </td>
                      <td
                        className={`px-1 py-1 text-right font-mono-tabular ${
                          edge.deltaM === null
                            ? 'text-slate-400'
                            : edge.deltaM < -auditResult.toleranceM
                              ? 'font-bold text-rose-700 dark:text-rose-300'
                              : 'text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {edge.deltaM !== null
                          ? `${edge.deltaM >= 0 ? '+' : ''}${fmtM(edge.deltaM, 2)}`
                          : '—'}
                      </td>
                      <td className="px-1 py-1 text-center">
                        {edge.status === 'compliant' ? (
                          <span title={getComplianceStatusLabel(edge.status)}>
                            <CheckCircle2 className="inline h-3 w-3 text-emerald-600" />
                          </span>
                        ) : edge.status === 'non-compliant' ? (
                          <span title={getComplianceStatusLabel(edge.status)}>
                            <AlertTriangle className="inline h-3 w-3 text-rose-600" />
                          </span>
                        ) : (
                          <span
                            title={getComplianceStatusLabel(edge.status)}
                            className="inline-block rounded bg-amber-100 px-1 text-[6.5px] font-semibold text-amber-800"
                          >
                            Pend.
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Detalhe da divisa selecionada */}
          {selectedEdge && (
            <div
              data-testid="setback-audit-selected-detail"
              className="rounded border border-sky-200 bg-sky-50/60 p-1.5 text-[8px] space-y-0.5 dark:border-sky-900 dark:bg-sky-950/30"
            >
              <div className="flex items-center justify-between font-semibold text-sky-950 dark:text-sky-100">
                <span>
                  {selectedEdge.edgeId} · {getBoundaryCategoryLabel(selectedEdge.category)} ({selectedEdge.cardinalLabel})
                </span>
                <span className="font-mono-tabular">
                  {fmtM(selectedEdge.lengthM, 2)} m · {selectedEdge.azimuthDeg.toFixed(1)}°
                </span>
              </div>
              <div className="text-slate-700 dark:text-slate-300">{selectedEdge.notes}</div>
              <div className="font-mono-tabular text-[7px] text-slate-500">
                Divisa (UTM): {selectedEdge.closestBoundaryPointUtm[0].toFixed(2)} E,{' '}
                {selectedEdge.closestBoundaryPointUtm[1].toFixed(2)} N · Implant. (UTM):{' '}
                {selectedEdge.closestFootprintPointUtm[0].toFixed(2)} E,{' '}
                {selectedEdge.closestFootprintPointUtm[1].toFixed(2)} N
              </div>
            </div>
          )}

          {/* Exportações da Auditoria */}
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              data-testid="setback-audit-export-csv"
              onClick={onExportCsv}
              disabled={!onExportCsv}
              className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 px-1.5 py-1 text-[8px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200"
            >
              <FileSpreadsheet className="h-3 w-3" />
              CSV
            </button>
            <button
              type="button"
              data-testid="setback-audit-export-json"
              onClick={onExportJson}
              disabled={!onExportJson}
              className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 px-1.5 py-1 text-[8px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:text-slate-200"
            >
              <FileJson className="h-3 w-3" />
              JSON
            </button>
            <button
              type="button"
              data-testid="setback-audit-export-geojson"
              onClick={onExportGeoJson}
              disabled={!onExportGeoJson}
              className="inline-flex items-center justify-center gap-1 rounded border border-sky-300 bg-sky-50 px-1.5 py-1 text-[8px] font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-45 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
            >
              <MapPin className="h-3 w-3" />
              GeoJSON
            </button>
          </div>
        </>
      )}
    </div>
  );
};
