import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Bus,
  Building2,
  CheckCircle2,
  Compass,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  GitCompare,
  GraduationCap,
  HeartPulse,
  Image as ImageIcon,
  Info,
  Landmark,
  Layers,
  MapPin,
  Route,
  SlidersHorizontal,
  Trash2,
  Trees,
  Users,
  XCircle,
} from 'lucide-react';
import {ACCESSIBILITY_CATEGORY_DEFS} from '../services/accessibilityLoader';
import type {
  AccessibilityAnalysisCategory,
  AccessibilityAnalysisResult,
  AccessibilityCategoryBandBreakdown,
  AccessibilityEquipmentItem,
  AccessibilityLoadProgress,
  AccessibilityScenarioMetrics,
  CoordinateSystem,
  IndicatorReliabilityStatus,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  IsochroneComparisonVisualizationMode,
  PolygonCountCriterion,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {
  ACCESSIBILITY_HIGHLIGHT_COLORS,
  RELIABILITY_STATUS_LABELS,
} from '../utils/accessibilityAnalysis';
import {formatCoordinates} from '../utils/crs';

interface AccessibilityPanelProps {
  analysis: AccessibilityAnalysisResult | null;
  loading: boolean;
  progress: AccessibilityLoadProgress | null;
  error: string | null;
  hasIsochrones: boolean;
  isochroneResult: IsochroneCalculationResult | null;
  isochroneComparison: IsochroneComparisonResult | null;
  selectedCategories: AccessibilityAnalysisCategory[];
  onChangeSelectedCategories: (next: AccessibilityAnalysisCategory[]) => void;
  criterion: PolygonCountCriterion;
  onChangeCriterion: (next: PolygonCountCriterion) => void;
  activeInterval: 5 | 10 | 15;
  onChangeActiveInterval: (min: 5 | 10 | 15) => void;
  activeSpeed: WalkingSpeedKmh;
  onChangeActiveSpeed: (speed: WalkingSpeedKmh) => void;
  highlightCategory: AccessibilityEquipmentItem['category'] | 'all' | null;
  onShowEquipmentsOnMap: (category: AccessibilityEquipmentItem['category'] | 'all') => void;
  onHideEquipmentsOnMap: () => void;
  onRunAnalysis: () => void;
  onCancelAnalysis: () => void;
  onRemoveAnalysis: () => void;
  onInspectEquipment: (item: AccessibilityEquipmentItem) => void;
  onExportCsv: () => void;
  onExportGeoJson: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  crs: CoordinateSystem;
  isochroneVizMode?: IsochroneComparisonVisualizationMode;
  onChangeIsochroneVizMode?: (mode: IsochroneComparisonVisualizationMode) => void;
}

function StatusBadge({status}: {status: IndicatorReliabilityStatus}) {
  const styles: Record<IndicatorReliabilityStatus, string> = {
    calculated:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300',
    partial:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300',
    'source-unavailable':
      'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300',
    'no-features':
      'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    'not-available':
      'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400',
  };

  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${styles[status]}`}
    >
      {RELIABILITY_STATUS_LABELS[status]}
    </span>
  );
}

function formatCountValue(status: IndicatorReliabilityStatus, val: number): string {
  if (status === 'source-unavailable') return 'Fonte indisponível';
  if (status === 'not-available') return 'Não disponível';
  return String(val);
}

export const AccessibilityPanel: React.FC<AccessibilityPanelProps> = ({
  analysis,
  loading,
  progress,
  error,
  hasIsochrones,
  isochroneComparison,
  selectedCategories,
  onChangeSelectedCategories,
  criterion,
  onChangeCriterion,
  activeInterval,
  onChangeActiveInterval,
  activeSpeed,
  onChangeActiveSpeed,
  highlightCategory,
  onShowEquipmentsOnMap,
  onHideEquipmentsOnMap,
  onRunAnalysis,
  onCancelAnalysis,
  onRemoveAnalysis,
  onInspectEquipment,
  onExportCsv,
  onExportGeoJson,
  onExportSvg,
  onExportPng,
  crs,
  isochroneVizMode,
  onChangeIsochroneVizMode,
}) => {
  const [showConfigFilters, setShowConfigFilters] = useState(true);

  const toggleCategory = (cat: AccessibilityAnalysisCategory) => {
    if (selectedCategories.includes(cat)) {
      if (selectedCategories.length <= 1) return;
      onChangeSelectedCategories(selectedCategories.filter((c) => c !== cat));
    } else {
      onChangeSelectedCategories([...selectedCategories, cat]);
    }
  };

  const scenario: AccessibilityScenarioMetrics | null = useMemo(() => {
    if (!analysis) return null;
    return (
      analysis.scenarios[activeSpeed] ??
      analysis.scenarios[analysis.primarySpeedKmh] ??
      Object.values(analysis.scenarios)[0] ??
      null
    );
  }, [analysis, activeSpeed]);

  const effectiveSpeed: WalkingSpeedKmh = scenario?.speedKmh ?? activeSpeed;
  const hasBothScenarios = Boolean(analysis?.scenarios[4.8] && analysis?.scenarios[3.0]);

  const getEquipmentsForCategory = (
    cat: AccessibilityEquipmentItem['category'],
  ): AccessibilityEquipmentItem[] => {
    if (!analysis) return [];
    return analysis.equipments.filter((eq) => {
      if (eq.category !== cat) return false;
      const minTime = effectiveSpeed === 4.8 ? eq.minTimeFast : eq.minTimeSlow;
      return minTime !== null && minTime <= activeInterval;
    });
  };

  const renderEquipmentSection = (params: {
    sectionTitle: string;
    icon: React.ReactNode;
    category: AccessibilityEquipmentItem['category'];
    breakdown: AccessibilityCategoryBandBreakdown;
  }) => {
    const {sectionTitle, icon, category, breakdown} = params;
    const reachedList = getEquipmentsForCategory(category);
    const isHighlighted = highlightCategory === category || highlightCategory === 'all';
    const subtypes = breakdown.subtypesCumulative[activeInterval];
    const maxSub = Math.max(1, ...subtypes.map((s) => s.count));

    return (
      <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            {icon}
            <span>{sectionTitle}</span>
          </h4>
          <StatusBadge status={breakdown.status} />
        </div>

        {breakdown.status === 'source-unavailable' || breakdown.status === 'not-available' ? (
          <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              {RELIABILITY_STATUS_LABELS[breakdown.status]}
            </div>
            <p className="mt-0.5 text-[10px]">{breakdown.statusNote}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {/* Tabela Cumulativa vs Faixa Exclusiva */}
            <div className="overflow-hidden rounded border border-slate-200 dark:border-slate-700">
              <table className="w-full border-collapse text-[10px] font-mono-tabular">
                <thead className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <tr>
                    <th className="px-2 py-1 text-left font-sans">Faixa</th>
                    <th className="px-2 py-1 text-right">5 min / 0–5</th>
                    <th className="px-2 py-1 text-right">10 min / 5–10</th>
                    <th className="px-2 py-1 text-right">15 min / 10–15</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  <tr>
                    <td className="px-2 py-1 font-sans text-slate-600 dark:text-slate-400">
                      Cumulativo
                    </td>
                    <td className="px-2 py-1 text-right font-semibold">{breakdown.cumulative[5]}</td>
                    <td className="px-2 py-1 text-right font-semibold">{breakdown.cumulative[10]}</td>
                    <td className="px-2 py-1 text-right font-semibold">{breakdown.cumulative[15]}</td>
                  </tr>
                  <tr>
                    <td className="px-2 py-1 font-sans text-slate-600 dark:text-slate-400">
                      Faixa excl.
                    </td>
                    <td className="px-2 py-1 text-right">{breakdown.exclusive['0-5']}</td>
                    <td className="px-2 py-1 text-right">{breakdown.exclusive['5-10']}</td>
                    <td className="px-2 py-1 text-right">{breakdown.exclusive['10-15']}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Subtipos na faixa selecionada */}
            {subtypes.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-medium text-slate-600 dark:text-slate-400">
                  Subtipos até {activeInterval} min:
                </div>
                {subtypes.map((sub) => (
                  <div key={`${category}-${sub.subtype}`} className="space-y-0.5 text-[10px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-700 dark:text-slate-200">{sub.subtype}</span>
                      <span className="shrink-0 font-mono-tabular font-semibold">{sub.count}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(4, Math.round((sub.count / maxSub) * 100))}%`,
                          backgroundColor: sub.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Botão VER EQUIPAMENTOS NO MAPA por categoria */}
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() =>
                  highlightCategory === category
                    ? onHideEquipmentsOnMap()
                    : onShowEquipmentsOnMap(category)
                }
                disabled={reachedList.length === 0}
                className={`flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-semibold transition-colors disabled:opacity-40 whitespace-nowrap ${
                  isHighlighted && highlightCategory === category
                    ? 'border-teal-600 bg-teal-700 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
                }`}
              >
                <Eye className="h-3 w-3 shrink-0" />
                <span>
                  {highlightCategory === category
                    ? 'OCULTAR NO MAPA'
                    : `VER NO MAPA (${reachedList.length})`}
                </span>
              </button>
            </div>

            {/* Lista individual clicável para inspeção */}
            {reachedList.length > 0 ? (
              <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-slate-200 bg-slate-50/70 p-1.5 gis-scroll dark:border-slate-700 dark:bg-slate-800/40">
                {reachedList.slice(0, 60).map((eq) => {
                  const minT = effectiveSpeed === 4.8 ? eq.minTimeFast : eq.minTimeSlow;
                  return (
                    <button
                      key={eq.stableId}
                      type="button"
                      onClick={() => onInspectEquipment(eq)}
                      className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-[10px] hover:bg-white dark:hover:bg-slate-800"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {eq.name}
                      </span>
                      <span className="shrink-0 font-mono-tabular text-[9px] text-slate-500">
                        ≤ {minT} min · {eq.sourceOrigin === 'vitoria-pmv' ? 'PMV' : eq.sourceOrigin === 'osm' ? 'OSM' : 'Local'}
                      </span>
                    </button>
                  );
                })}
                {reachedList.length > 60 && (
                  <div className="px-1.5 py-0.5 text-[9px] text-slate-500">
                    Exibindo 60 de {reachedList.length} equipamentos (exporte em GeoJSON/CSV para lista completa).
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[10px] text-slate-500">
                Nenhum equipamento desta categoria alcançado até {activeInterval} minutos.
              </p>
            )}
            <p className="text-[10px] text-slate-500">{breakdown.statusNote}</p>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-4">
      {/* Cabeçalho do módulo */}
      <div className="border-b border-slate-200 pb-2.5 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-white">
            ACESSIBILIDADE TERRITORIAL
          </h3>
          {analysis && <StatusBadge status={analysis.overallStatus} />}
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          Cruza automaticamente as isócronas reais de caminhada com equipamentos públicos, lotes, edificações, arborização e sistema viário (PMV + OpenStreetMap + camadas locais), sem exigir Área de Estudo adicional.
        </p>
      </div>

      {/* Configuração & Gatilho */}
      <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-700 dark:bg-slate-800/40">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
            <SlidersHorizontal className="h-3.5 w-3.5 text-teal-600" />
            <span>Categorias e critério espacial</span>
          </span>
          <button
            type="button"
            onClick={() => setShowConfigFilters((v) => !v)}
            className="text-[10px] font-medium text-teal-700 hover:underline dark:text-teal-400"
          >
            {showConfigFilters ? 'Recolher' : 'Configurar'}
          </button>
        </div>

        {showConfigFilters && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1 text-[10px]">
              {ACCESSIBILITY_CATEGORY_DEFS.map((cat) => (
                <label
                  key={cat.id}
                  title={cat.description}
                  className="flex items-center gap-1.5 cursor-pointer rounded px-1 py-0.5 hover:bg-white dark:hover:bg-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={selectedCategories.includes(cat.id)}
                    onChange={() => toggleCategory(cat.id)}
                    className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span className="truncate text-slate-700 dark:text-slate-200">{cat.shortLabel}</span>
                </label>
              ))}
            </div>

            <label className="block space-y-1 text-[10px]">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Critério para lotes e edificações:
              </span>
              <select
                aria-label="Critério espacial para lotes e edificações"
                value={criterion}
                onChange={(e) => onChangeCriterion(e.target.value as PolygonCountCriterion)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="intersects">Interseção geométrica (padrão)</option>
                <option value="centroid">Centroide dentro da área</option>
                <option value="within">Integralmente contida</option>
              </select>
            </label>
          </div>
        )}

        {/* Progresso */}
        {loading && progress && (
          <div className="space-y-1.5 rounded border border-teal-200 bg-teal-50/80 p-2 text-[10px] dark:border-teal-900/50 dark:bg-teal-950/30">
            <div className="flex items-center justify-between gap-2 font-medium text-teal-900 dark:text-teal-200">
              <span className="truncate">{progress.currentStepLabel}</span>
              <span className="shrink-0 font-mono-tabular">
                {progress.completedSteps}/{progress.totalSteps}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-teal-100 dark:bg-teal-900">
              <div
                className="h-full bg-teal-600 transition-all"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      ((progress.completedSteps + 0.3) / Math.max(1, progress.totalSteps)) * 100,
                    ),
                  )}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-teal-800 dark:text-teal-300 font-mono-tabular">
              <span>Feições obtidas: {progress.fetchedCount}</span>
              <button
                type="button"
                onClick={onCancelAnalysis}
                className="flex items-center gap-1 font-sans font-semibold text-red-700 hover:underline dark:text-red-400"
              >
                <XCircle className="h-3 w-3" />
                <span>Cancelar</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            disabled={!hasIsochrones || loading}
            onClick={onRunAnalysis}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-600 disabled:opacity-50 whitespace-nowrap"
          >
            <Compass className="h-3.5 w-3.5 shrink-0" />
            <span>{loading ? 'ANALISANDO ACESSIBILIDADE...' : 'ANALISAR ACESSIBILIDADE'}</span>
          </button>

          {analysis && (
            <button
              type="button"
              onClick={onRemoveAnalysis}
              title="Remove apenas os indicadores e destaques derivados de acessibilidade, preservando isócronas, camadas PMV/OSM e Área de Estudo"
              className="flex w-full items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>REMOVER ANÁLISE DE ACESSIBILIDADE</span>
            </button>
          )}
        </div>

        {!hasIsochrones && (
          <p className="text-[10px] text-amber-700 dark:text-amber-300">
            Calcule primeiro as isócronas de caminhada (aba Isócronas no painel esquerdo) para habilitar a análise territorial.
          </p>
        )}

        {error && (
          <div className="rounded border border-red-200 bg-red-50 p-2 text-[10px] text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Aviso de desatualização */}
      {analysis?.staleReason && (
        <div className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <div className="font-semibold">Indicadores potencialmente desatualizados</div>
            <p className="text-[10px] leading-relaxed">{analysis.staleReason}</p>
          </div>
        </div>
      )}

      {/* Resultados das 10 Seções */}
      {analysis && scenario && (
        <div className="space-y-4">
          {/* Controles interativos de visualização: Intervalo (5/10/15), Velocidade, Mapa e Exportações */}
          <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Faixa de leitura:
              </span>
              <div className="flex gap-1">
                {([5, 10, 15] as const).map((min) => (
                  <button
                    key={`acc-int-${min}`}
                    type="button"
                    onClick={() => onChangeActiveInterval(min)}
                    className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                      activeInterval === min
                        ? 'border-teal-600 bg-teal-700 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {min} min
                  </button>
                ))}
              </div>
            </div>

            {hasBothScenarios && (
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Cenário ativo:</span>
                <div className="flex gap-1">
                  {([4.8, 3.0] as const).map((spd) => (
                    <button
                      key={`acc-spd-${spd}`}
                      type="button"
                      onClick={() => onChangeActiveSpeed(spd)}
                      className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                        effectiveSpeed === spd
                          ? 'border-teal-600 bg-teal-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {spd.toFixed(1).replace('.', ',')} km/h
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                highlightCategory === 'all' ? onHideEquipmentsOnMap() : onShowEquipmentsOnMap('all')
              }
              className={`flex w-full items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                highlightCategory === 'all'
                  ? 'border-teal-600 bg-teal-700 text-white'
                  : 'border-teal-700 bg-teal-50/70 text-teal-900 hover:bg-teal-100 dark:border-teal-500 dark:bg-teal-950/30 dark:text-teal-200'
              }`}
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span>
                {highlightCategory === 'all'
                  ? 'OCULTAR EQUIPAMENTOS NO MAPA'
                  : 'VER EQUIPAMENTOS NO MAPA'}
              </span>
            </button>

            {/* Exportações */}
            <div className="grid grid-cols-4 gap-1 pt-0.5">
              <button
                type="button"
                onClick={onExportCsv}
                title="Exportar indicadores em CSV"
                className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <FileSpreadsheet className="h-3 w-3 shrink-0" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={onExportGeoJson}
                title="Exportar feições alcançadas em GeoJSON"
                className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <FileCode2 className="h-3 w-3 shrink-0" />
                <span>GeoJSON</span>
              </button>
              <button
                type="button"
                onClick={onExportSvg}
                title="Exportar gráficos e diagrama vetorial em SVG"
                className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Download className="h-3 w-3 shrink-0" />
                <span>SVG</span>
              </button>
              <button
                type="button"
                onClick={onExportPng}
                title="Exportar captura do mapa em PNG"
                className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ImageIcon className="h-3 w-3 shrink-0" />
                <span>PNG</span>
              </button>
            </div>
          </div>

          {/* 1. RESUMO GERAL */}
          <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <MapPin className="h-3.5 w-3.5 text-teal-600" />
              <span>1. Resumo geral ({activeInterval} min · {effectiveSpeed.toFixed(1).replace('.', ',')} km/h)</span>
            </h4>
            <div className="grid grid-cols-2 gap-y-1 rounded border border-slate-200 bg-slate-50 p-2.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
              <span className="font-sans text-slate-600 dark:text-slate-400">Origem da caminhada:</span>
              <span className="text-right text-[10px]">
                {formatCoordinates(analysis.origin[0], analysis.origin[1], crs)}
              </span>
              <span className="font-sans text-slate-600 dark:text-slate-400">Área alcançável ({activeInterval} min):</span>
              <span className="text-right font-semibold text-teal-700 dark:text-teal-300">
                {scenario.reachableAreaHa[activeInterval].toFixed(2)} ha
              </span>
              <span className="font-sans text-slate-600 dark:text-slate-400">Educação / Saúde / Assist.:</span>
              <span className="text-right font-semibold">
                {formatCountValue(scenario.educacao.status, scenario.educacao.cumulative[activeInterval])} /{' '}
                {formatCountValue(scenario.saude.status, scenario.saude.cumulative[activeInterval])} /{' '}
                {formatCountValue(scenario.assistencia.status, scenario.assistencia.cumulative[activeInterval])}
              </span>
              <span className="font-sans text-slate-600 dark:text-slate-400">Ônibus / Outros equip.:</span>
              <span className="text-right font-semibold">
                {formatCountValue(scenario.pontosOnibus.status, scenario.pontosOnibus.cumulative[activeInterval])} /{' '}
                {formatCountValue(scenario.outrosEquipamentos.status, scenario.outrosEquipamentos.cumulative[activeInterval])}
              </span>
              <span className="font-sans text-slate-600 dark:text-slate-400">Edificações / Lotes:</span>
              <span className="text-right">
                {formatCountValue(scenario.edificacoes.status, scenario.edificacoes.cumulative[activeInterval].count)} /{' '}
                {formatCountValue(scenario.lotes.status, scenario.lotes.cumulative[activeInterval].count)}
              </span>
            </div>

            {/* Gráfico de barras síntese */}
            {(() => {
              const rows = [
                {
                  label: 'Educação',
                  val: scenario.educacao.cumulative[activeInterval],
                  status: scenario.educacao.status,
                  color: ACCESSIBILITY_HIGHLIGHT_COLORS.educacao,
                },
                {
                  label: 'Saúde',
                  val: scenario.saude.cumulative[activeInterval],
                  status: scenario.saude.status,
                  color: ACCESSIBILITY_HIGHLIGHT_COLORS.saude,
                },
                {
                  label: 'Assistência social',
                  val: scenario.assistencia.cumulative[activeInterval],
                  status: scenario.assistencia.status,
                  color: ACCESSIBILITY_HIGHLIGHT_COLORS.assistencia,
                },
                {
                  label: 'Outros equipamentos',
                  val: scenario.outrosEquipamentos.cumulative[activeInterval],
                  status: scenario.outrosEquipamentos.status,
                  color: ACCESSIBILITY_HIGHLIGHT_COLORS.outros_equipamentos,
                },
                {
                  label: 'Pontos de ônibus',
                  val: scenario.pontosOnibus.cumulative[activeInterval],
                  status: scenario.pontosOnibus.status,
                  color: ACCESSIBILITY_HIGHLIGHT_COLORS.pontos_onibus,
                },
              ];
              const maxVal = Math.max(1, ...rows.map((r) => r.val));
              return (
                <div className="space-y-1 rounded border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
                  <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                    Equipamentos por categoria até {activeInterval} min
                  </div>
                  {rows.map((r) => (
                    <div key={`sum-bar-${r.label}`} className="space-y-0.5 text-[10px]">
                      <div className="flex justify-between">
                        <span className="text-slate-600 dark:text-slate-300">{r.label}</span>
                        <span className="font-mono-tabular font-semibold">
                          {formatCountValue(r.status, r.val)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${r.status === 'source-unavailable' ? 0 : Math.round((r.val / maxVal) * 100)}%`,
                            backgroundColor: r.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* População Atendida — IBGE 2022 */}
            <div className="rounded border border-slate-200 bg-slate-50/70 p-2 text-[10px] dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-100">
                  <Users className="h-3 w-3 text-teal-600" />
                  <span>População atendida ({analysis.populationReadiness.referenceSource})</span>
                </span>
                <StatusBadge status={analysis.populationReadiness.status} />
              </div>
              <p className="mt-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                {analysis.populationReadiness.note}
              </p>
            </div>
          </section>

          {/* 2. EDUCAÇÃO */}
          {renderEquipmentSection({
            sectionTitle: '2. Educação',
            icon: <GraduationCap className="h-3.5 w-3.5 text-indigo-600" />,
            category: 'educacao',
            breakdown: scenario.educacao,
          })}

          {/* 3. SAÚDE */}
          {renderEquipmentSection({
            sectionTitle: '3. Saúde',
            icon: <HeartPulse className="h-3.5 w-3.5 text-red-600" />,
            category: 'saude',
            breakdown: scenario.saude,
          })}

          {/* 4. ASSISTÊNCIA SOCIAL */}
          {renderEquipmentSection({
            sectionTitle: '4. Assistência social',
            icon: <Users className="h-3.5 w-3.5 text-purple-600" />,
            category: 'assistencia',
            breakdown: scenario.assistencia,
          })}

          {/* 5. OUTROS EQUIPAMENTOS */}
          {renderEquipmentSection({
            sectionTitle: '5. Outros equipamentos',
            icon: <Landmark className="h-3.5 w-3.5 text-teal-600" />,
            category: 'outros_equipamentos',
            breakdown: scenario.outrosEquipamentos,
          })}

          {/* 6. LOTES E EDIFICAÇÕES */}
          <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Building2 className="h-3.5 w-3.5 text-teal-600" />
                <span>6. Lotes e edificações</span>
              </h4>
              <span className="text-[10px] text-slate-500">
                Critério:{' '}
                {analysis.criterion === 'intersects'
                  ? 'Interseção'
                  : analysis.criterion === 'centroid'
                    ? 'Centroide'
                    : 'Contida'}
              </span>
            </div>

            {/* Edificações */}
            <div className="rounded border border-slate-200 bg-slate-50 p-2 space-y-1.5 text-[10px] dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">Edificações</span>
                <StatusBadge status={scenario.edificacoes.status} />
              </div>
              {scenario.edificacoes.status === 'source-unavailable' ? (
                <p className="text-slate-600 dark:text-slate-300">{scenario.edificacoes.statusNote}</p>
              ) : (
                <>
                  <div className="overflow-hidden rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                    <table className="w-full border-collapse font-mono-tabular text-[10px]">
                      <thead className="bg-slate-100 dark:bg-slate-800">
                        <tr>
                          <th className="px-1.5 py-1 text-left font-sans">Faixa</th>
                          <th className="px-1.5 py-1 text-right">Qtd.</th>
                          <th className="px-1.5 py-1 text-right">Implantação (união)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {([5, 10, 15] as const).map((m) => (
                          <tr key={`edif-${m}`}>
                            <td className="px-1.5 py-1 font-sans">Até {m} min</td>
                            <td className="px-1.5 py-1 text-right font-semibold">
                              {scenario.edificacoes.cumulative[m].count}
                            </td>
                            <td className="px-1.5 py-1 text-right">
                              {Math.round(scenario.edificacoes.cumulative[m].unionAreaM2).toLocaleString('pt-BR')} m² (
                              {scenario.edificacoes.cumulative[m].unionAreaHa.toFixed(2)} ha)
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[9px] text-slate-500 leading-relaxed">
                    Nota: {scenario.edificacoes.areaLabel}. Recorte exato na fronteira da isócrona.
                  </p>
                </>
              )}
            </div>

            {/* Lotes */}
            <div className="rounded border border-slate-200 bg-slate-50 p-2 space-y-1.5 text-[10px] dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">Lotes</span>
                <StatusBadge status={scenario.lotes.status} />
              </div>
              {scenario.lotes.status === 'source-unavailable' ? (
                <p className="text-slate-600 dark:text-slate-300">{scenario.lotes.statusNote}</p>
              ) : (
                <div className="overflow-hidden rounded border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                  <table className="w-full border-collapse font-mono-tabular text-[10px]">
                    <thead className="bg-slate-100 dark:bg-slate-800">
                      <tr>
                        <th className="px-1.5 py-1 text-left font-sans">Faixa</th>
                        <th className="px-1.5 py-1 text-right">Lotes</th>
                        <th className="px-1.5 py-1 text-right">Área recortada</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {([5, 10, 15] as const).map((m) => (
                        <tr key={`lotes-${m}`}>
                          <td className="px-1.5 py-1 font-sans">Até {m} min</td>
                          <td className="px-1.5 py-1 text-right font-semibold">
                            {scenario.lotes.cumulative[m].count}
                          </td>
                          <td className="px-1.5 py-1 text-right">
                            {Math.round(scenario.lotes.cumulative[m].unionAreaM2).toLocaleString('pt-BR')} m² (
                            {scenario.lotes.cumulative[m].unionAreaHa.toFixed(2)} ha)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Quadras */}
            <div className="rounded border border-slate-200 bg-slate-50 p-2 space-y-1 text-[10px] dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">Quadras ({activeInterval} min)</span>
                <StatusBadge status={scenario.quadras.status} />
              </div>
              {scenario.quadras.status === 'source-unavailable' ? (
                <p className="text-slate-600 dark:text-slate-300">{scenario.quadras.statusNote}</p>
              ) : (
                <div className="flex justify-between font-mono-tabular">
                  <span>{scenario.quadras.cumulative[activeInterval].count} quadras alcançadas</span>
                  <span>{scenario.quadras.cumulative[activeInterval].unionAreaHa.toFixed(2)} ha recortados</span>
                </div>
              )}
            </div>
          </section>

          {/* 7. ARBORIZAÇÃO E ÁREAS VERDES */}
          <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Trees className="h-3.5 w-3.5 text-emerald-600" />
                <span>7. Arborização e áreas verdes</span>
              </h4>
              <StatusBadge status={scenario.vegetacao.status} />
            </div>
            <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2 text-[10px] dark:border-slate-700 dark:bg-slate-800/40">
              <div className="grid grid-cols-2 gap-y-1 font-mono-tabular">
                <span className="font-sans text-slate-600 dark:text-slate-400">
                  Árvores pontuais ({activeInterval} min):
                </span>
                <span className="text-right font-semibold">
                  {scenario.vegetacao.treesStatus === 'source-unavailable'
                    ? 'Fonte indisponível'
                    : `${scenario.vegetacao.cumulative[activeInterval].treePointCount} árv.`}
                </span>
                <span className="font-sans text-slate-600 dark:text-slate-400">
                  Áreas verdes poligonais ({activeInterval} min):
                </span>
                <span className="text-right font-semibold">
                  {scenario.vegetacao.greenAreasStatus === 'source-unavailable'
                    ? 'Fonte indisponível'
                    : `${scenario.vegetacao.cumulative[activeInterval].greenPolygonCount} unid. · ${scenario.vegetacao.cumulative[activeInterval].greenAreaUnionHa.toFixed(2)} ha`}
                </span>
                <span className="font-sans text-slate-600 dark:text-slate-400">Projeção de copa:</span>
                <span className="text-right font-semibold">
                  {scenario.vegetacao.cumulative[activeInterval].canopyAreaM2 !== null
                    ? `${Math.round(scenario.vegetacao.cumulative[activeInterval].canopyAreaM2).toLocaleString('pt-BR')} m²`
                    : 'Informação não disponível'}
                </span>
              </div>
              <p className="text-[9px] text-slate-500">
                {scenario.vegetacao.cumulative[activeInterval].canopyNote} Contagem de árvores pontuais é mantida separada da área verde poligonal (união sem dupla contagem).
              </p>
            </div>
          </section>

          {/* 8. MOBILIDADE E TRANSPORTE */}
          <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Route className="h-3.5 w-3.5 text-amber-600" />
                <span>8. Mobilidade e transporte</span>
              </h4>
              <StatusBadge status={scenario.mobilidade.status} />
            </div>

            <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2 text-[10px] dark:border-slate-700 dark:bg-slate-800/40">
              <div className="grid grid-cols-2 gap-y-1 font-mono-tabular">
                <span className="font-sans text-slate-600 dark:text-slate-400">
                  Pontos de ônibus ({activeInterval} min):
                </span>
                <span className="text-right font-semibold">
                  {formatCountValue(
                    scenario.mobilidade.busStopsStatus,
                    scenario.mobilidade.cumulative[activeInterval].busStopsCount,
                  )}
                </span>
                <span className="font-sans text-slate-600 dark:text-slate-400">
                  Sistema viário recortado ({activeInterval} min):
                </span>
                <span className="text-right font-semibold">
                  {scenario.mobilidade.roadsStatus === 'source-unavailable'
                    ? 'Fonte indisponível'
                    : `${scenario.mobilidade.cumulative[activeInterval].roadLengthKm.toFixed(2)} km`}
                </span>
                <span className="font-sans text-slate-600 dark:text-slate-400">
                  Ciclovias recortadas ({activeInterval} min):
                </span>
                <span className="text-right font-semibold">
                  {scenario.mobilidade.roadsStatus === 'source-unavailable'
                    ? 'Fonte indisponível'
                    : `${scenario.mobilidade.cumulative[activeInterval].cyclewayLengthKm.toFixed(2)} km`}
                </span>
              </div>

              {scenario.mobilidade.busStopsStatus !== 'source-unavailable' && (
                <button
                  type="button"
                  onClick={() =>
                    highlightCategory === 'pontos_onibus'
                      ? onHideEquipmentsOnMap()
                      : onShowEquipmentsOnMap('pontos_onibus')
                  }
                  disabled={getEquipmentsForCategory('pontos_onibus').length === 0}
                  className="flex w-full items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Bus className="h-3 w-3 shrink-0" />
                  <span>
                    VER PONTOS DE ÔNIBUS NO MAPA ({getEquipmentsForCategory('pontos_onibus').length})
                  </span>
                </button>
              )}

              <div className="rounded border border-amber-200 bg-amber-50/80 p-1.5 text-[9px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <strong>Limitação metodológica:</strong> {scenario.mobilidade.walkabilityWarning}
              </div>
            </div>
          </section>

          {/* 9. COMPARAÇÃO ENTRE VELOCIDADES */}
          <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <GitCompare className="h-3.5 w-3.5 text-teal-600" />
                <span>9. Comparação entre velocidades (4,8 vs 3,0 km/h)</span>
              </h4>
            </div>

            {!analysis.comparisonByBand ? (
              <p className="rounded border border-slate-200 bg-slate-50 p-2 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
                Apenas uma velocidade foi calculada até o momento. Execute &quot;COMPARAR VELOCIDADES&quot; na aba Isócronas e reanalise para comparar 4,8 vs 3,0 km/h com ambos, exclusivo 4,8 e exclusivo 3,0.
              </p>
            ) : (
              (() => {
                const cmpBand =
                  analysis.comparisonByBand.find((b) => b.contourMinutes === activeInterval) ??
                  analysis.comparisonByBand[analysis.comparisonByBand.length - 1];
                return (
                  <div className="space-y-2">
                    {isochroneComparison && onChangeIsochroneVizMode && (
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            {id: 'single', label: 'Individual'},
                            {id: 'overlay', label: 'Sobreposta'},
                            {id: 'difference', label: 'Diferença'},
                          ] as const
                        ).map((m) => (
                          <button
                            key={`acc-cmp-mode-${m.id}`}
                            type="button"
                            onClick={() => onChangeIsochroneVizMode(m.id)}
                            className={`rounded border px-1.5 py-1 text-[10px] font-medium ${
                              isochroneVizMode === m.id
                                ? 'border-teal-600 bg-teal-700 text-white'
                                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="overflow-x-auto rounded border border-slate-200 dark:border-slate-700 gis-scroll">
                      <table className="w-full border-collapse font-mono-tabular text-[10px]">
                        <thead className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          <tr>
                            <th className="px-1.5 py-1 text-left font-sans">Categoria ({cmpBand.contourMinutes}m)</th>
                            <th className="px-1.5 py-1 text-right">4,8</th>
                            <th className="px-1.5 py-1 text-right">3,0</th>
                            <th className="px-1.5 py-1 text-right">Ambos</th>
                            <th className="px-1.5 py-1 text-right">Só 4,8</th>
                            <th className="px-1.5 py-1 text-right">Só 3,0</th>
                            <th className="px-1.5 py-1 text-right">Dif.%*</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {cmpBand.categories.map((row) => (
                            <tr key={`cmp-acc-${row.categoryKey}`}>
                              <td className="px-1.5 py-1 font-sans whitespace-nowrap">{row.label}</td>
                              <td className="px-1.5 py-1 text-right font-semibold">
                                {row.status === 'source-unavailable' ? 'Indisp.' : row.countFast}
                              </td>
                              <td className="px-1.5 py-1 text-right font-semibold">
                                {row.status === 'source-unavailable' ? 'Indisp.' : row.countSlow}
                              </td>
                              <td className="px-1.5 py-1 text-right">{row.inBoth}</td>
                              <td className="px-1.5 py-1 text-right text-emerald-700 dark:text-emerald-400">
                                {row.onlyFast}
                              </td>
                              <td className="px-1.5 py-1 text-right text-amber-700 dark:text-amber-400">
                                {row.onlySlow}
                              </td>
                              <td className="px-1.5 py-1 text-right">
                                {row.diffPercentRefSlow !== null
                                  ? `${row.diffPercentRefSlow >= 0 ? '+' : ''}${row.diffPercentRefSlow.toFixed(1)}%`
                                  : 'N/A'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-[9px] text-slate-500">
                      *Diferença percentual calculada usando <strong>3,0 km/h</strong> como denominador, verificando interseções reais por feição (sem pressupor 3,0 ⊆ 4,8).
                    </p>
                  </div>
                );
              })()
            )}
          </section>

          {/* 10. FONTES, METODOLOGIA E LIMITAÇÕES */}
          <section className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <Info className="h-3.5 w-3.5 text-teal-600" />
              <span>10. Fontes, metodologia e limitações</span>
            </h4>

            <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[10px] space-y-1 dark:border-slate-700 dark:bg-slate-800/40">
              <div className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-teal-600" />
                <span>Deduplicação PMV + OpenStreetMap</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {analysis.deduplicationNotes.ruleDescription} (PMV brutos: {analysis.deduplicationNotes.pmvRawEquipments} · OSM brutos: {analysis.deduplicationNotes.osmRawEquipments} · Duplicatas OSM descartadas: {analysis.deduplicationNotes.osmDiscardedDuplicates} · Complementos OSM adicionados: {analysis.deduplicationNotes.osmAddedComplements}).
              </p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                <Layers className="h-3 w-3 text-teal-600" />
                <span>Rastreabilidade das fontes consultadas ({analysis.traceability.length})</span>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto gis-scroll">
                {analysis.traceability.map((tr, idx) => (
                  <div
                    key={`${tr.layerName}-${idx}`}
                    className="rounded border border-slate-200 bg-slate-50/70 px-2 py-1 text-[10px] dark:border-slate-700 dark:bg-slate-800/40"
                  >
                    <div className="flex items-center justify-between gap-2 font-medium text-slate-800 dark:text-slate-100">
                      <span className="truncate">{tr.layerName}</span>
                      <span className="shrink-0 font-mono-tabular">
                        {tr.status === 'error' ? 'Erro' : `${tr.retainedCount} feições`}
                      </span>
                    </div>
                    <div className="truncate text-[9px] text-slate-500">
                      {tr.sourceLabel} · {new Date(tr.queriedAt).toLocaleString('pt-BR')}
                      {tr.errorMessage ? ` · ${tr.errorMessage}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1 rounded border border-slate-200 bg-white p-2 text-[9px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              <div className="font-semibold text-slate-800 dark:text-slate-100 text-[10px]">
                Limitações declaradas
              </div>
              <ul className="list-disc pl-3.5 space-y-0.5">
                {analysis.limitations.map((lim, i) => (
                  <li key={`lim-${i}`}>{lim}</li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
