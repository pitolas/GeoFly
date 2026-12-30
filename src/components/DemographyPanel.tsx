import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Compass,
  Crosshair,
  Download,
  FileJson,
  FileSpreadsheet,
  Filter,
  GitCompare,
  Layers,
  MapPin,
  Palette,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  CensusTractFeature,
  DemographyAuditFilterMode,
  DemographyAuditSummary,
  DemographyClassificationMethod,
  DemographyClassificationResult,
  DemographyDisplayUnit,
  DemographyIsochroneResult,
  DemographyLoadProgress,
  DemographyPanelMode,
  DemographyStudyAreaResult,
  DemographyThematicConfig,
  DemographyThematicMetric,
  GeoLayer,
  IbgeMunicipalBenchmark,
  IbgeTractDatasetMetadata,
  NeighborhoodComparisonResult,
  NeighborhoodDemographyIndicator,
  NeighborhoodFeature,
  TractBoundaryContactDiagnostic,
  TractNeighborhoodCorrespondence,
  UnmatchedTractAudit,
} from '../types/geoarch';
import {IBGE_CENSO_2022_ENDPOINTS} from '../services/ibgeCenso2022';
import {
  buildPmvVsIbgeComparisonSummary,
  formatIntersectionPercent,
} from '../utils/demographyAnalysis';

export interface DemographyPanelProps {
  neighborhoods: NeighborhoodFeature[];
  tracts: CensusTractFeature[];
  correspondences: TractNeighborhoodCorrespondence[];
  neighborhoodIndicators: NeighborhoodDemographyIndicator[];
  auditSummary: DemographyAuditSummary | null;
  ibgeBenchmark: IbgeMunicipalBenchmark | null;
  datasetMetadata?: IbgeTractDatasetMetadata | null;
  neighborhoodSourceLabel: string | null;
  tractSourceLabel: string | null;
  tabularSourceLabel: string | null;
  warnings: string[];
  loading: boolean;
  progress: DemographyLoadProgress | null;
  error: string | null;
  activeMode: DemographyPanelMode;
  onChangeMode: (mode: DemographyPanelMode) => void;
  thematicConfig: DemographyThematicConfig;
  onUpdateThematicConfig: (patch: Partial<DemographyThematicConfig>) => void;
  classification: DemographyClassificationResult | null;
  selectedNeighborhoodId: string | null;
  onSelectNeighborhood: (neighborhoodId: string | null) => void;
  compareNeighborhoodIds: string[];
  onToggleCompareNeighborhood: (neighborhoodId: string) => void;
  onClearCompareNeighborhoods: () => void;
  comparisonResult: NeighborhoodComparisonResult | null;
  filterTractsByNeighborhoodId: string | null;
  onChangeFilterTractsByNeighborhood: (neighborhoodId: string | null) => void;
  studyAreaDemography: DemographyStudyAreaResult | null;
  hasStudyArea: boolean;
  isochroneDemography: DemographyIsochroneResult | null;
  hasIsochrones: boolean;
  availableProjectNeighborhoodLayers: GeoLayer[];
  onLoadOfficialVitoriaAndBenchmark: () => void;
  onSyncLiveRemoteTracts?: () => void;
  onUseProjectNeighborhoodLayer: (layerId: string) => void;
  onImportTractsGeometryFile: (file: File, filterVitoriaOnly: boolean) => void;
  onImportTractsTabularFile: (file: File, filterVitoriaOnly: boolean) => void;
  onLoadTractsFromUrl: (url: string, filterVitoriaOnly: boolean) => void;
  onCancelLoading: () => void;
  onClearDemographyData: () => void;
  onLocateNeighborhood: (neighborhoodId: string) => void;
  onSetNeighborhoodAsStudyArea: (neighborhoodId: string) => void;
  onViewNeighborhoodTracts: (neighborhoodId: string) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  auditFilterMode?: DemographyAuditFilterMode;
  onChangeAuditFilterMode?: (mode: DemographyAuditFilterMode) => void;
  onLocateTract?: (tractId: string) => void;
  onExportAuditCsv?: () => void;
  onExportAuditJson?: () => void;
}

function StatusBadge({
  status,
  hasSplit,
}: {
  status: NeighborhoodDemographyIndicator['populationStatus'];
  hasSplit?: boolean;
}) {
  if (status === 'official') {
    return (
      <span className="inline-block rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
        Oficial PMV
      </span>
    );
  }
  if (status === 'estimated') {
    return (
      <span className="inline-block rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
        {hasSplit ? 'Estimado (rateio)' : 'Estimado'}
      </span>
    );
  }
  return (
    <span className="inline-block rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
      Sem dados
    </span>
  );
}

function fmtNum(val: number | null | undefined, digits = 0): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Sem dados';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export const DemographyPanel: React.FC<DemographyPanelProps> = ({
  neighborhoods,
  tracts,
  correspondences,
  neighborhoodIndicators,
  auditSummary,
  ibgeBenchmark,
  datasetMetadata = null,
  neighborhoodSourceLabel,
  tractSourceLabel,
  tabularSourceLabel,
  warnings,
  loading,
  progress,
  error,
  activeMode,
  onChangeMode,
  thematicConfig,
  onUpdateThematicConfig,
  classification,
  selectedNeighborhoodId,
  onSelectNeighborhood,
  compareNeighborhoodIds,
  onToggleCompareNeighborhood,
  onClearCompareNeighborhoods,
  comparisonResult,
  filterTractsByNeighborhoodId,
  onChangeFilterTractsByNeighborhood,
  studyAreaDemography,
  hasStudyArea,
  isochroneDemography,
  hasIsochrones,
  availableProjectNeighborhoodLayers,
  onLoadOfficialVitoriaAndBenchmark,
  onSyncLiveRemoteTracts,
  onUseProjectNeighborhoodLayer,
  onImportTractsGeometryFile,
  onImportTractsTabularFile,
  onLoadTractsFromUrl,
  onCancelLoading,
  onClearDemographyData,
  onLocateNeighborhood,
  onSetNeighborhoodAsStudyArea,
  onViewNeighborhoodTracts,
  onExportCsv,
  onExportJson,
  auditFilterMode = 'none',
  onChangeAuditFilterMode,
  onLocateTract,
  onExportAuditCsv,
  onExportAuditJson,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<'population' | 'density' | 'name' | 'area'>('population');
  const [filterVitoriaOnly, setFilterVitoriaOnly] = useState(true);
  const [remoteTractsUrl, setRemoteTractsUrl] = useState('');
  const [showSourcesDrawer, setShowSourcesDrawer] = useState(true);
  const [showAuditDetails, setShowAuditDetails] = useState(false);
  const [showVariableDictionary, setShowVariableDictionary] = useState(false);
  const [showPmvComparisonTable, setShowPmvComparisonTable] = useState(false);
  const [manualBreaksInput, setManualBreaksInput] = useState('');

  const tractGeoInputRef = useRef<HTMLInputElement | null>(null);
  const tractCsvInputRef = useRef<HTMLInputElement | null>(null);

  const tractsWithPopCount = useMemo(
    () => tracts.filter((t) => t.population2022 !== null).length,
    [tracts],
  );

  const integrationStatus: 'Completa' | 'Parcial' | 'Não carregada' = useMemo(() => {
    if (
      neighborhoods.length > 0 &&
      tracts.length > 0 &&
      tractsWithPopCount > 0 &&
      correspondences.length > 0
    ) {
      return 'Completa';
    }
    if (neighborhoods.length > 0 || tracts.length > 0) {
      return 'Parcial';
    }
    return 'Não carregada';
  }, [neighborhoods.length, tracts.length, tractsWithPopCount, correspondences.length]);

  const pmvComparison = useMemo(
    () => buildPmvVsIbgeComparisonSummary(neighborhoodIndicators, auditSummary),
    [neighborhoodIndicators, auditSummary],
  );

  const selectedIndicator = useMemo(
    () =>
      neighborhoodIndicators.find((i) => i.neighborhoodId === selectedNeighborhoodId) ?? null,
    [neighborhoodIndicators, selectedNeighborhoodId],
  );

  const filteredIndicators = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? neighborhoodIndicators.filter(
          (i) =>
            i.neighborhoodName.toLowerCase().includes(q) ||
            (i.officialCode ?? '').toLowerCase().includes(q),
        )
      : [...neighborhoodIndicators];

    list.sort((a, b) => {
      if (sortKey === 'name') {
        return a.neighborhoodName.localeCompare(b.neighborhoodName, 'pt-BR');
      }
      if (sortKey === 'area') {
        return b.areaKm2 - a.areaKm2;
      }
      if (sortKey === 'density') {
        return (b.demographicDensityHabKm2 ?? -1) - (a.demographicDensityHabKm2 ?? -1);
      }
      return (b.estimatedPopulation ?? -1) - (a.estimatedPopulation ?? -1);
    });
    return list;
  }, [neighborhoodIndicators, searchQuery, sortKey]);

  const corrByTractId = useMemo(() => {
    const map = new Map<string, TractNeighborhoodCorrespondence[]>();
    for (const c of correspondences) {
      const arr = map.get(c.tractId) ?? [];
      arr.push(c);
      map.set(c.tractId, arr);
    }
    return map;
  }, [correspondences]);

  const unmatchedByTractId = useMemo(() => {
    const map = new Map<string, UnmatchedTractAudit>();
    for (const u of auditSummary?.unmatchedTracts ?? []) {
      map.set(u.tractId, u);
    }
    return map;
  }, [auditSummary]);

  const boundaryContactsByTractId = useMemo(() => {
    const map = new Map<string, TractBoundaryContactDiagnostic[]>();
    for (const bc of auditSummary?.boundaryContacts ?? []) {
      const arr = map.get(bc.tractId) ?? [];
      arr.push(bc);
      map.set(bc.tractId, arr);
    }
    return map;
  }, [auditSummary]);

  const filteredTracts = useMemo(() => {
    let list = tracts;
    if (filterTractsByNeighborhoodId) {
      const allowed = new Set(
        correspondences
          .filter((c) => c.neighborhoodId === filterTractsByNeighborhoodId)
          .map((c) => c.tractId),
      );
      list = list.filter((t) => allowed.has(t.tractId));
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((t) => t.tractId.toLowerCase().includes(q));
    }
    return list;
  }, [tracts, correspondences, filterTractsByNeighborhoodId, searchQuery]);

  const filteredNeighborhoodName = useMemo(
    () =>
      neighborhoods.find((n) => n.neighborhoodId === filterTractsByNeighborhoodId)?.name ??
      null,
    [neighborhoods, filterTractsByNeighborhoodId],
  );

  const zoningReady = selectedIndicator?.phase92Prep.zoningIntersectionReady ?? false;
  const parcelReady = selectedIndicator?.phase92Prep.parcelInventoryReady ?? false;
  const buildingReady = selectedIndicator?.phase92Prep.buildingVolumetryReady ?? false;

  const handleApplyManualBreaks = () => {
    const parsed = manualBreaksInput
      .split(/[,;]+/)
      .map((s) => Number.parseFloat(s.trim().replace(',', '.')))
      .filter((n) => Number.isFinite(n) && n >= 0);
    if (parsed.length >= 2) {
      onUpdateThematicConfig({
        classificationMethod: 'manual',
        manualBreaks: parsed,
      });
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Cabeçalho */}
      <div className="rounded-md border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-800 dark:bg-slate-800/40">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-900 dark:text-white">
              <Users className="h-3.5 w-3.5 text-teal-600" />
              <span>Demografia — IBGE 2022</span>
            </h3>
            <p className="mt-1 text-[10.5px] leading-snug text-slate-600 dark:text-slate-300">
              Unidade principal: <strong>Bairros Oficiais de Vitória (PMV)</strong>. Setores
              censitários do Censo 2022 atuam como base estatística de origem e detalhamento
              técnico.
            </p>
          </div>
          {(neighborhoods.length > 0 || tracts.length > 0) && (
            <button
              type="button"
              onClick={onClearDemographyData}
              title="Limpar base demográfica carregada"
              className="shrink-0 rounded border border-slate-200 p-1 text-slate-500 hover:border-red-300 hover:text-red-600 dark:border-slate-700 dark:text-slate-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progresso e Erro */}
      {loading && progress && (
        <div className="rounded-md border border-teal-200 bg-teal-50/70 p-2.5 dark:border-teal-900/60 dark:bg-teal-950/30">
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-teal-900 dark:text-teal-200">
            <span className="truncate">{progress.stage}</span>
            <span className="font-mono-tabular shrink-0">{progress.percent}%</span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-teal-100 dark:bg-teal-900">
            <div
              className="h-full bg-teal-600 transition-all"
              style={{width: `${Math.max(4, Math.min(100, progress.percent))}%`}}
            />
          </div>
          <button
            type="button"
            onClick={onCancelLoading}
            className="mt-2 inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2 py-0.5 text-[10px] font-medium text-teal-800 hover:bg-teal-50 dark:border-teal-800 dark:bg-slate-900 dark:text-teal-200"
          >
            <XCircle className="h-3 w-3" />
            <span>Cancelar processamento</span>
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        </div>
      )}

      {/* Conexão de Fontes Oficiais PMV + IBGE 2022 */}
      <div className="rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        <button
          type="button"
          onClick={() => setShowSourcesDrawer((v) => !v)}
          className="flex w-full items-center justify-between text-left text-[11px] font-semibold text-slate-800 dark:text-slate-100"
        >
          <span className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-teal-600" />
            <span>Fontes Oficiais (PMV + Censo IBGE 2022)</span>
          </span>
          <span className="font-mono-tabular text-[10px] text-slate-500">
            {neighborhoods.length} bairros · {tracts.length} setores
          </span>
        </button>

        {showSourcesDrawer && (
          <div className="mt-2.5 space-y-2.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
            {/* Passo 1: Carregamento Automático PMV + Setores IBGE 2022 */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold text-slate-700 dark:text-slate-200">
                1. Bairros Oficiais (PMV) + Setores IBGE 2022 (Vitória — 3205309)
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={onLoadOfficialVitoriaAndBenchmark}
                className="flex w-full items-center justify-center gap-1.5 rounded bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-600 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Carregar Bairros (PMV) + Setores IBGE 2022</span>
              </button>

              {onSyncLiveRemoteTracts && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={onSyncLiveRemoteTracts}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RefreshCw className="h-3 w-3 text-teal-600" />
                  <span>Sincronizar remoto ao vivo (PMV ID 56 + FTP IBGE)</span>
                </button>
              )}

              {availableProjectNeighborhoodLayers.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {availableProjectNeighborhoodLayers.map((lyr) => (
                    <button
                      key={lyr.id}
                      type="button"
                      disabled={loading}
                      onClick={() => onUseProjectNeighborhoodLayer(lyr.id)}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Usar camada: {lyr.name} ({lyr.data.features.length})
                    </button>
                  ))}
                </div>
              )}

              {neighborhoodSourceLabel && (
                <div className="flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  <span className="truncate">{neighborhoodSourceLabel}</span>
                </div>
              )}
            </div>

            {/* Passo 2: Importação complementar ou personalizada de Setores IBGE 2022 */}
            <div className="space-y-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold text-slate-700 dark:text-slate-200">
                  2. Importação manual complementar (Setores / CSV)
                </span>
                <label className="flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={filterVitoriaOnly}
                    onChange={(e) => setFilterVitoriaOnly(e.target.checked)}
                    className="rounded border-slate-300 text-teal-600"
                  />
                  <span>Filtrar 3205309</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => tractGeoInputRef.current?.click()}
                  className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Upload className="h-3 w-3 shrink-0 text-teal-600" />
                  <span>Malha GeoJSON/ZIP</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => tractCsvInputRef.current?.click()}
                  className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <FileSpreadsheet className="h-3 w-3 shrink-0 text-teal-600" />
                  <span>CSV Agregados IBGE</span>
                </button>
              </div>

              <input
                ref={tractGeoInputRef}
                type="file"
                accept=".geojson,.json,.zip,.gpkg,.shp"
                className="hidden"
                aria-label="Importar malha de setores censitários GeoJSON ou ZIP"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportTractsGeometryFile(file, filterVitoriaOnly);
                  e.target.value = '';
                }}
              />
              <input
                ref={tractCsvInputRef}
                type="file"
                accept=".csv,.txt,.zip"
                className="hidden"
                aria-label="Importar tabela CSV de agregados do IBGE"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportTractsTabularFile(file, filterVitoriaOnly);
                  e.target.value = '';
                }}
              />

              <div className="flex gap-1">
                <input
                  type="url"
                  value={remoteTractsUrl}
                  onChange={(e) => setRemoteTractsUrl(e.target.value)}
                  placeholder="URL GeoJSON de setores censitários (CORS)..."
                  className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10.5px] dark:border-slate-700 dark:bg-slate-800"
                />
                <button
                  type="button"
                  disabled={loading || !remoteTractsUrl.trim()}
                  onClick={() => onLoadTractsFromUrl(remoteTractsUrl, filterVitoriaOnly)}
                  className="rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Carregar
                </button>
              </div>

              <p className="text-[9.5px] leading-snug text-slate-500 dark:text-slate-400">
                Fontes oficiais IBGE:{' '}
                <a
                  href={IBGE_CENSO_2022_ENDPOINTS.portalMalhasSetoresUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-teal-700 underline dark:text-teal-400"
                >
                  Malhas Setores 2022
                </a>{' '}
                ·{' '}
                <a
                  href={IBGE_CENSO_2022_ENDPOINTS.portalAgregadosSetoresUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-teal-700 underline dark:text-teal-400"
                >
                  Agregados CSV (CD_SETOR, v0001, v0002)
                </a>
                .
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Diagnóstico da Integração IBGE 2022 (SEMPRE VISÍVEL PARA TRANSPARÊNCIA TÉCNICA) */}
      <div
        data-testid="ibge-integration-diagnostics"
        className="rounded-md border border-slate-200 bg-white p-2.5 text-[10.5px] dark:border-slate-800 dark:bg-slate-900/60"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-slate-800 dark:text-slate-100">
            Diagnóstico da Integração IBGE 2022
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${
              integrationStatus === 'Completa'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
                : integrationStatus === 'Parcial'
                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300'
                  : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
            }`}
          >
            {integrationStatus === 'Completa' ? (
              <CheckCircle2 className="h-3 w-3 shrink-0" />
            ) : integrationStatus === 'Parcial' ? (
              <AlertTriangle className="h-3 w-3 shrink-0" />
            ) : (
              <XCircle className="h-3 w-3 shrink-0" />
            )}
            <span>{integrationStatus}</span>
          </span>
        </div>

        <div className="mt-2 grid grid-cols-4 gap-1 font-mono-tabular text-center">
          <div className="rounded border border-slate-100 bg-slate-50/70 px-1 py-1 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="text-[9px] text-slate-500">Bairros</div>
            <div className="text-[11px] font-bold text-slate-900 dark:text-white">
              {neighborhoods.length}
            </div>
          </div>
          <div className="rounded border border-slate-100 bg-slate-50/70 px-1 py-1 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="text-[9px] text-slate-500">Setores</div>
            <div className="text-[11px] font-bold text-slate-900 dark:text-white">
              {tracts.length}
            </div>
          </div>
          <div className="rounded border border-slate-100 bg-slate-50/70 px-1 py-1 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="text-[9px] text-slate-500">C/ Pop.</div>
            <div className="text-[11px] font-bold text-slate-900 dark:text-white">
              {tractsWithPopCount}
            </div>
          </div>
          <div className="rounded border border-slate-100 bg-slate-50/70 px-1 py-1 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="text-[9px] text-slate-500">S/ Bairro</div>
            <div className="text-[11px] font-bold text-slate-900 dark:text-white">
              {auditSummary ? auditSummary.unmatchedTractsCount : tracts.length > 0 ? '—' : 0}
            </div>
          </div>
        </div>

        {(tractSourceLabel || tabularSourceLabel || datasetMetadata) && (
          <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-1.5 text-[9.5px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
            {datasetMetadata ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    Malha: <strong>{datasetMetadata.sources.geometryMesh.label}</strong>
                  </span>
                  <span className="font-mono-tabular shrink-0 text-slate-500">
                    v.{datasetMetadata.sources.geometryMesh.versionDate}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    Tabela: <strong>{datasetMetadata.sources.statisticalAggregates.label}</strong>
                  </span>
                  <span className="font-mono-tabular shrink-0 text-slate-500">
                    v.{datasetMetadata.sources.statisticalAggregates.versionDate}
                  </span>
                </div>
              </>
            ) : (
              <>
                {tractSourceLabel && (
                  <div className="truncate">
                    Setores: <strong>{tractSourceLabel}</strong>
                  </div>
                )}
                {tabularSourceLabel && (
                  <div className="truncate">
                    Agregados: <strong>{tabularSourceLabel}</strong>
                  </div>
                )}
              </>
            )}

            {datasetMetadata && datasetMetadata.variableDictionary.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowVariableDictionary((v) => !v)}
                  className="text-[9.5px] font-medium text-teal-700 underline dark:text-teal-400"
                >
                  {showVariableDictionary
                    ? 'Ocultar dicionário de variáveis IBGE'
                    : `Ver dicionário oficial IBGE (${datasetMetadata.variableDictionary.length} variáveis)`}
                </button>
                {showVariableDictionary && (
                  <div className="mt-1 max-h-28 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-1.5 gis-scroll dark:border-slate-700 dark:bg-slate-800/50">
                    <table className="w-full text-[9.5px]">
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                        {datasetMetadata.variableDictionary.map((vd) => (
                          <tr key={vd.code}>
                            <td className="py-0.5 pr-1.5 font-mono-tabular font-semibold text-teal-800 dark:text-teal-300">
                              {vd.code}
                            </td>
                            <td className="py-0.5 text-slate-600 dark:text-slate-300">
                              {vd.description}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Referência Oficial IBGE Município 3205309 & Auditoria de Conservação */}
      {(ibgeBenchmark || auditSummary) && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[10.5px] dark:border-slate-800 dark:bg-slate-800/50">
          {ibgeBenchmark && (
            <div className="space-y-1">
              <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-100">
                <span>Referência Oficial IBGE — Vitória (3205309)</span>
                <span className="font-mono-tabular text-[10px] text-teal-700 dark:text-teal-400">
                  Censo 2022
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[10px]">
                <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                  <div className="text-[9px] text-slate-500">População IBGE</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {fmtNum(ibgeBenchmark.residentPopulation)}
                  </div>
                </div>
                <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                  <div className="text-[9px] text-slate-500">Domicílios Ocup.</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {fmtNum(ibgeBenchmark.occupiedHouseholds)}
                  </div>
                </div>
                <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                  <div className="text-[9px] text-slate-500">Densidade IBGE</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {ibgeBenchmark.officialDensityHabKm2 !== null
                      ? `${fmtNum(ibgeBenchmark.officialDensityHabKm2, 1)}/km²`
                      : 'N/D'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {auditSummary && (
            <div
              className={`${ibgeBenchmark ? 'mt-2 border-t border-slate-200 pt-2 dark:border-slate-700' : ''}`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Auditoria Espacial (Setores × Bairros)
                </span>
                <button
                  type="button"
                  onClick={() => setShowAuditDetails((v) => !v)}
                  className="text-[10px] font-medium text-teal-700 underline dark:text-teal-400"
                >
                  {showAuditDetails ? 'Ocultar detalhes' : 'Ver auditoria'}
                </button>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-300">
                <span>Censo (setores):</span>
                <span className="text-right font-semibold">
                  {fmtNum(auditSummary.totalCensusPopulation, 0)} hab.
                </span>
                <span>Atribuído aos bairros:</span>
                <span className="text-right font-semibold">
                  {fmtNum(auditSummary.totalAttributedPopulation, 2)} hab.
                </span>
                <span>Não atribuído explícito:</span>
                <span className="text-right font-semibold text-amber-800 dark:text-amber-300">
                  {fmtNum(
                    auditSummary.totalUnattributedPopulation ?? auditSummary.unmatchedPopulation,
                    2,
                  )}{' '}
                  hab.
                </span>
                <span>Resíduo de conservação:</span>
                <span className="text-right font-semibold text-emerald-700 dark:text-emerald-400">
                  {fmtNum(auditSummary.exactConservationResidual ?? 0, 4)} hab.
                </span>
                <span>Setores 100% / Divididos:</span>
                <span className="text-right">
                  {auditSummary.containedTractsCount} / {auditSummary.splitTractsCount}
                </span>
                <span>Sem corresp. / Borda / Microdif.:</span>
                <span className="text-right">
                  {auditSummary.unmatchedTractsCount} /{' '}
                  {auditSummary.partialBoundaryDiscrepancyTractsCount} /{' '}
                  {auditSummary.borderSliverTractsCount ?? 0}
                </span>
              </div>

              {showAuditDetails && (
                <div
                  data-testid="demography-audit-details"
                  className="mt-2 space-y-2 rounded border border-slate-200 bg-white p-2 text-[10px] dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="space-y-0.5 font-mono-tabular">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      Decomposição da população não atribuída (sem redistribuição)
                    </div>
                    <div className="grid grid-cols-2 gap-x-2 text-[9.5px] text-slate-600 dark:text-slate-300">
                      <span>Sem correspondência (0%):</span>
                      <span className="text-right">
                        {fmtNum(auditSummary.unattributedPopulationFromUnmatched ?? 0, 2)} hab.
                      </span>
                      <span>Borda / costa (&lt; 99,5%):</span>
                      <span className="text-right">
                        {fmtNum(auditSummary.unattributedPopulationFromPartialBoundary ?? 0, 2)} hab.
                      </span>
                      <span>Microdiferenças (99,5%–99,99%):</span>
                      <span className="text-right">
                        {fmtNum(auditSummary.unattributedPopulationFromBorderSlivers ?? 0, 2)} hab.
                      </span>
                    </div>
                  </div>

                  <div className="space-y-0.5 border-t border-slate-100 pt-1.5 font-mono-tabular text-[9.5px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      Diagnóstico topológico e interseções
                    </div>
                    <div className="grid grid-cols-2 gap-x-2">
                      <span>Contatos área nula (0 m²) excl.:</span>
                      <span className="text-right">
                        {auditSummary.zeroAreaBoundaryContactsCount ?? 0}
                      </span>
                      <span>Microinterseções (&lt; 1 m²) excl.:</span>
                      <span className="text-right">
                        {auditSummary.excludedSliverContactsCount ?? 0}
                      </span>
                      <span>Soma &gt; 100% normalizada:</span>
                      <span className="text-right">
                        {auditSummary.tractsExceeding100PctRawCount ?? 0} (máx:{' '}
                        {formatIntersectionPercent(auditSummary.maxRawCoveragePct ?? 100)})
                      </span>
                      <span>Sobreposições entre bairros:</span>
                      <span className="text-right">
                        {auditSummary.neighborhoodOverlapsCount ?? 0}
                      </span>
                      <span>Geometrias inválidas (S / B):</span>
                      <span className="text-right">
                        {auditSummary.invalidTractGeometriesCount ?? 0} /{' '}
                        {auditSummary.invalidNeighborhoodGeometriesCount ?? 0}
                      </span>
                      <span>Multipartes (S / B):</span>
                      <span className="text-right">
                        {auditSummary.multipartTractsCount ?? 0} /{' '}
                        {auditSummary.multipartNeighborhoodsCount ?? 0}
                      </span>
                    </div>
                  </div>

                  {onChangeAuditFilterMode && (
                    <div className="space-y-1 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                      <div className="text-[9.5px] font-semibold text-slate-700 dark:text-slate-200">
                        Destacar no mapa setores auditados:
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(
                          [
                            {id: 'none' as const, label: 'Ocultar'},
                            {id: 'all-divergences' as const, label: 'Todas divergências'},
                            {id: 'unmatched' as const, label: 'Sem corresp.'},
                            {id: 'partial-boundary' as const, label: 'Borda/costa'},
                            {id: 'border-sliver' as const, label: 'Microdiferenças'},
                            {id: 'split' as const, label: 'Divididos'},
                            {id: 'overlaps-gt100' as const, label: '>100%'},
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onChangeAuditFilterMode(opt.id)}
                            className={`rounded border px-1.5 py-0.5 text-[9.5px] font-medium transition-colors ${
                              auditFilterMode === opt.id
                                ? 'border-amber-600 bg-amber-600 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {auditSummary.unmatchedTracts.length > 0 && (
                    <div className="space-y-1 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                      <div className="text-[9.5px] font-semibold text-slate-700 dark:text-slate-200">
                        Setores com população ou área não atribuída ({auditSummary.unmatchedTracts.length})
                      </div>
                      <div className="max-h-44 overflow-y-auto gis-scroll space-y-1 pr-0.5">
                        {auditSummary.unmatchedTracts.map((u) => {
                          const catLabel =
                            u.auditCategory === 'unmatched'
                              ? 'Sem correspondência'
                              : u.auditCategory === 'partial-boundary'
                                ? 'Borda / costa'
                                : 'Microdiferença';
                          return (
                            <div
                              key={u.tractId}
                              className="rounded border border-amber-200/70 bg-amber-50/60 px-1.5 py-1 text-[9.5px] text-amber-950 dark:border-amber-900/40 dark:bg-amber-950/25 dark:text-amber-200"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono-tabular font-semibold">{u.tractId}</span>
                                <div className="flex items-center gap-1">
                                  <span className="rounded bg-white/80 px-1 py-0.5 text-[8.5px] font-semibold text-amber-900 dark:bg-slate-900/70 dark:text-amber-300">
                                    {catLabel}
                                  </span>
                                  {onLocateTract && (
                                    <button
                                      type="button"
                                      onClick={() => onLocateTract(u.tractId)}
                                      className="rounded bg-amber-700 px-1.5 py-0.5 text-[8.5px] font-semibold text-white hover:bg-amber-800"
                                    >
                                      Localizar
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="mt-0.5 font-mono-tabular text-[9px]">
                                Coberto: {formatIntersectionPercent(u.percentCovered ?? 100 - u.percentUncovered)}{' '}
                                · Externo: {formatIntersectionPercent(u.percentUncovered)} · Censo:{' '}
                                {fmtNum(u.population2022)} hab. · Não atrib.:{' '}
                                <strong>{fmtNum(u.unattributedPopulation ?? 0, 2)} hab.</strong>
                              </div>
                              {(u.associatedNeighborhoods?.length || u.ibgeNeighborhoodHint) && (
                                <div className="mt-0.5 truncate text-[9px] text-amber-900/80 dark:text-amber-200/80">
                                  {u.associatedNeighborhoods && u.associatedNeighborhoods.length > 0
                                    ? `Bairros: ${u.associatedNeighborhoods.join(', ')}`
                                    : `Ref. IBGE: ${u.ibgeNeighborhoodHint}`}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {(onExportAuditCsv || onExportAuditJson) && (
                    <div className="flex gap-1.5 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                      {onExportAuditCsv && (
                        <button
                          type="button"
                          onClick={onExportAuditCsv}
                          className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <FileSpreadsheet className="h-3 w-3" />
                          Auditoria CSV
                        </button>
                      )}
                      {onExportAuditJson && (
                        <button
                          type="button"
                          onClick={onExportAuditJson}
                          className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <FileJson className="h-3 w-3" />
                          Auditoria JSON
                        </button>
                      )}
                    </div>
                  )}

                  <ul className="list-disc space-y-0.5 pl-4 text-[9.5px] text-slate-500">
                    {auditSummary.limitations.map((lim, idx) => (
                      <li key={idx}>{lim}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="space-y-1 rounded border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {warnings.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}

      {/* Seletor dos 4 Modos de Análise Demográfica */}
      <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
        {(
          [
            {id: 'neighborhoods' as const, label: 'A. Por bairro (Principal)'},
            {id: 'tracts' as const, label: 'B. Por setor (Técnico)'},
            {id: 'study-area' as const, label: 'C. Área de Estudo'},
            {id: 'isochrone' as const, label: 'D. Por isócrona'},
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onChangeMode(m.id)}
            className={`rounded px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
              activeMode === m.id
                ? 'bg-white text-teal-800 shadow-xs dark:bg-slate-900 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* MODO A: POR BAIRRO (PRINCIPAL) */}
      {activeMode === 'neighborhoods' && (
        <div className="space-y-2.5">
          {neighborhoodIndicators.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700">
              Clique em <strong>Carregar Bairros Oficiais (PMV) + IBGE 2022</strong> acima para
              iniciar a consulta demográfica por bairro de Vitória.
            </div>
          ) : (
            <>
              {/* Busca e Ordenação */}
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar bairro por nome ou código..."
                    className="w-full rounded border border-slate-200 bg-white py-1 pl-7 pr-2 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <select
                  aria-label="Ordenar bairros"
                  value={sortKey}
                  onChange={(e) =>
                    setSortKey(e.target.value as 'population' | 'density' | 'name' | 'area')
                  }
                  className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="population">Maior pop.</option>
                  <option value="density">Maior dens.</option>
                  <option value="area">Maior área</option>
                  <option value="name">A–Z</option>
                </select>
              </div>

              {/* Lista de Bairros */}
              <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5 gis-scroll">
                {filteredIndicators.map((ind) => {
                  const isSel = selectedNeighborhoodId === ind.neighborhoodId;
                  const isCmp = compareNeighborhoodIds.includes(ind.neighborhoodId);
                  return (
                    <div
                      key={ind.neighborhoodId}
                      className={`rounded border p-2 transition-colors ${
                        isSel
                          ? 'border-teal-500 bg-teal-50/60 dark:border-teal-600 dark:bg-teal-950/30'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-1.5">
                          <input
                            type="checkbox"
                            checked={isCmp}
                            onChange={() => onToggleCompareNeighborhood(ind.neighborhoodId)}
                            title="Selecionar para comparativo de bairros"
                            aria-label={`Comparar ${ind.neighborhoodName}`}
                            className="mt-0.5 rounded border-slate-300 text-teal-600"
                          />
                          <button
                            type="button"
                            onClick={() => onSelectNeighborhood(ind.neighborhoodId)}
                            className="min-w-0 text-left"
                          >
                            <div className="truncate font-semibold text-slate-900 dark:text-white">
                              {ind.neighborhoodName}
                            </div>
                            <div className="font-mono-tabular text-[10px] text-slate-500">
                              {ind.areaKm2.toFixed(2)} km² ({ind.areaHa.toFixed(1)} ha) ·{' '}
                              {ind.associatedTractCount} setor(es)
                            </div>
                          </button>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono-tabular text-[11px] font-bold text-slate-900 dark:text-white">
                            {ind.estimatedPopulation !== null
                              ? `${fmtNum(ind.estimatedPopulation, ind.hasSplitTracts ? 1 : 0)} hab.`
                              : 'Sem dados'}
                          </div>
                          <StatusBadge
                            status={ind.populationStatus}
                            hasSplit={ind.hasSplitTracts}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Card detalhado do Bairro Selecionado */}
              {selectedIndicator && (
                <div className="space-y-2 rounded-md border border-teal-200 bg-teal-50/40 p-2.5 dark:border-teal-900/60 dark:bg-teal-950/20">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold text-slate-900 dark:text-white">
                        {selectedIndicator.neighborhoodName}
                      </div>
                      <div className="text-[9.5px] text-slate-500">
                        Cód. {selectedIndicator.officialCode ?? 'N/D'} · Ref. IBGE{' '}
                        {selectedIndicator.referenceYear}
                      </div>
                    </div>
                    <StatusBadge
                      status={selectedIndicator.populationStatus}
                      hasSplit={selectedIndicator.hasSplitTracts}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-[10.5px]">
                    <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                      <div className="text-[9px] text-slate-500">População</div>
                      <div className="font-bold">
                        {fmtNum(
                          selectedIndicator.estimatedPopulation,
                          selectedIndicator.hasSplitTracts ? 1 : 0,
                        )}{' '}
                        hab.
                      </div>
                    </div>
                    <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                      <div className="text-[9px] text-slate-500">Densidade Demog.</div>
                      <div className="font-bold">
                        {selectedIndicator.demographicDensityHabKm2 !== null
                          ? `${fmtNum(selectedIndicator.demographicDensityHabKm2, 1)} hab/km²`
                          : 'Sem dados'}
                      </div>
                    </div>
                    <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                      <div className="text-[9px] text-slate-500">Domicílios</div>
                      <div className="font-bold">
                        {fmtNum(
                          selectedIndicator.estimatedHouseholds,
                          selectedIndicator.hasSplitTracts ? 1 : 0,
                        )}
                      </div>
                    </div>
                    <div className="rounded bg-white p-1.5 dark:bg-slate-900">
                      <div className="text-[9px] text-slate-500">% Municipal</div>
                      <div className="font-bold">
                        {selectedIndicator.municipalSharePct !== null
                          ? `${selectedIndicator.municipalSharePct.toFixed(2)}%`
                          : 'Sem dados'}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                    <div>
                      <strong>Setores:</strong> {selectedIndicator.associatedTractCount} assoc. (
                      {selectedIndicator.containedTractCount} contidos ·{' '}
                      {selectedIndicator.splitTractCount} divididos)
                    </div>
                    {selectedIndicator.officialPmvPopulation2022 !== null && (
                      <div>
                        <strong>Publicado PMV (ID 44):</strong>{' '}
                        {fmtNum(selectedIndicator.officialPmvPopulation2022)} hab.
                        {selectedIndicator.officialPmvHouseholds2022 !== null &&
                          ` · ${fmtNum(selectedIndicator.officialPmvHouseholds2022)} dom.`}
                        {selectedIndicator.pmvVsTractsDiffAbsolute !== null && (
                          <span className="font-mono-tabular text-slate-500">
                            {' '}
                            (Dif. setores:{' '}
                            {selectedIndicator.pmvVsTractsDiffAbsolute >= 0 ? '+' : ''}
                            {fmtNum(selectedIndicator.pmvVsTractsDiffAbsolute, 1)} hab.)
                          </span>
                        )}
                      </div>
                    )}
                    {selectedIndicator.equipmentCount !== null && (
                      <div>
                        <strong>Equipamentos públicos no bairro:</strong>{' '}
                        {selectedIndicator.equipmentCount} unid.
                      </div>
                    )}
                    <div className="text-[9.5px] text-slate-500">
                      Método: {selectedIndicator.aggregationMethodLabel}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => onLocateNeighborhood(selectedIndicator.neighborhoodId)}
                      className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <MapPin className="h-3 w-3 text-teal-600" />
                      <span>Localizar bairro</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onSetNeighborhoodAsStudyArea(selectedIndicator.neighborhoodId)
                      }
                      className="flex items-center justify-center gap-1 rounded bg-teal-700 px-2 py-1 text-[10px] font-medium text-white hover:bg-teal-600"
                    >
                      <Crosshair className="h-3 w-3" />
                      <span>Área de Estudo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onViewNeighborhoodTracts(selectedIndicator.neighborhoodId)}
                      className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Filter className="h-3 w-3 text-teal-600" />
                      <span>Ver setores do bairro</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleCompareNeighborhood(selectedIndicator.neighborhoodId)}
                      className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <GitCompare className="h-3 w-3 text-teal-600" />
                      <span>
                        {compareNeighborhoodIds.includes(selectedIndicator.neighborhoodId)
                          ? 'Remover comparação'
                          : 'Comparar bairro'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Comparativo de Bairros + Gráfico SVG */}
              {comparisonResult && comparisonResult.items.length > 0 && (
                <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                      <BarChart3 className="h-3.5 w-3.5 text-teal-600" />
                      <span>Comparativo de Bairros ({comparisonResult.items.length})</span>
                    </h4>
                    <button
                      type="button"
                      onClick={onClearCompareNeighborhoods}
                      className="text-[10px] text-slate-500 hover:text-red-600"
                    >
                      Limpar seleção
                    </button>
                  </div>

                  {/* Gráfico horizontal SVG comparando população */}
                  {(() => {
                    const maxPop = Math.max(
                      1,
                      ...comparisonResult.items.map((it) => it.estimatedPopulation ?? 0),
                    );
                    const barHeight = 20;
                    const svgH = comparisonResult.items.length * barHeight + 8;
                    return (
                      <svg
                        viewBox={`0 0 280 ${svgH}`}
                        className="w-full overflow-visible"
                        aria-label="Gráfico comparativo de população por bairro"
                      >
                        {comparisonResult.items.map((item, idx) => {
                          const y = idx * barHeight + 4;
                          const pop = item.estimatedPopulation ?? 0;
                          const barW = Math.max(2, (pop / maxPop) * 145);
                          return (
                            <g key={item.neighborhoodId} transform={`translate(0, ${y})`}>
                              <text
                                x={0}
                                y={11}
                                fontSize={9}
                                className="fill-slate-700 dark:fill-slate-300"
                              >
                                {item.neighborhoodName.slice(0, 14)}
                              </text>
                              <rect
                                x={88}
                                y={2}
                                width={barW}
                                height={12}
                                rx={2}
                                fill="#0f766e"
                              />
                              <text
                                x={276}
                                y={11}
                                textAnchor="end"
                                fontSize={8.5}
                                className="fill-slate-700 font-mono-tabular dark:fill-slate-200"
                              >
                                {item.estimatedPopulation !== null
                                  ? fmtNum(item.estimatedPopulation, 0)
                                  : 'N/D'}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    );
                  })()}

                  <div className="max-h-36 overflow-x-auto gis-scroll">
                    <table className="w-full border-collapse text-[10px]">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                          <th className="py-1 text-left">Bairro</th>
                          <th className="py-1 text-right">Pop.</th>
                          <th className="py-1 text-right">Dom.</th>
                          <th className="py-1 text-right">Dens.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono-tabular dark:divide-slate-800">
                        {comparisonResult.items.map((it) => (
                          <tr key={it.neighborhoodId}>
                            <td className="py-1 pr-1 font-sans font-medium text-slate-800 dark:text-slate-200">
                              {it.neighborhoodName}
                            </td>
                            <td className="py-1 text-right">{fmtNum(it.estimatedPopulation)}</td>
                            <td className="py-1 text-right">{fmtNum(it.estimatedHouseholds)}</td>
                            <td className="py-1 text-right">
                              {fmtNum(it.demographicDensityHabKm2, 0)}
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t border-slate-300 font-semibold dark:border-slate-700">
                          <td className="py-1 font-sans">Total / Pond.</td>
                          <td className="py-1 text-right">
                            {fmtNum(comparisonResult.totals.populationSum)}
                          </td>
                          <td className="py-1 text-right">
                            {fmtNum(comparisonResult.totals.householdsSum)}
                          </td>
                          <td className="py-1 text-right">
                            {fmtNum(comparisonResult.totals.weightedDensityHabKm2, 0)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Comparativo explícito: População publicada PMV × Agregação Setores IBGE 2022 */}
              {pmvComparison &&
                pmvComparison.totalPmvPopulation !== null &&
                pmvComparison.totalTractAggregatedInNeighborhoods !== null && (
                  <div
                    data-testid="pmv-vs-ibge-comparison"
                    className="space-y-1.5 rounded-md border border-slate-200 bg-white p-2.5 text-[10px] dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        Comparativo: PMV Publicada × Setores IBGE
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowPmvComparisonTable((v) => !v)}
                        className="text-[10px] font-medium text-teal-700 underline dark:text-teal-400"
                      >
                        {showPmvComparisonTable ? 'Ocultar tabela' : 'Ver diferenças'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono-tabular text-slate-600 dark:text-slate-300">
                      <span>PMV publicada (ID 44):</span>
                      <span className="text-right font-semibold text-slate-900 dark:text-white">
                        {fmtNum(pmvComparison.totalPmvPopulation)} hab.
                      </span>
                      <span>Setores agregados nos bairros:</span>
                      <span className="text-right font-semibold text-slate-900 dark:text-white">
                        {fmtNum(pmvComparison.totalTractAggregatedInNeighborhoods, 1)} hab.
                      </span>
                      <span>Diferença agregação × PMV:</span>
                      <span className="text-right">
                        {pmvComparison.pmvVsNeighborhoodAggDiffAbsolute !== null
                          ? `${pmvComparison.pmvVsNeighborhoodAggDiffAbsolute >= 0 ? '+' : ''}${fmtNum(pmvComparison.pmvVsNeighborhoodAggDiffAbsolute, 1)} hab. (${pmvComparison.pmvVsNeighborhoodAggDiffPercent?.toFixed(2)}%)`
                          : '—'}
                      </span>
                      <span>Fração externa/costa (fora PMV):</span>
                      <span className="text-right">
                        {fmtNum(pmvComparison.unmatchedBorderPopulation, 1)} hab.
                      </span>
                    </div>
                    {showPmvComparisonTable && (
                      <div className="mt-1 space-y-1.5 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                        <p className="text-[9.5px] leading-snug text-slate-500">
                          Diferenças decorrem de setores divididos entre bairros e de feições
                          costeiras/manguezais da malha IBGE além do limite terrestre PMV (ID 5).
                          Valores publicados pela PMV permanecem intactos.
                        </p>
                        <div className="max-h-36 overflow-y-auto gis-scroll">
                          <table className="w-full border-collapse text-[9.5px]">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                                <th className="py-0.5 text-left">Bairro</th>
                                <th className="py-0.5 text-right">PMV</th>
                                <th className="py-0.5 text-right">Setores</th>
                                <th className="py-0.5 text-right">Dif.</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono-tabular dark:divide-slate-800">
                              {pmvComparison.topDivergences.map((row) => (
                                <tr key={row.neighborhoodId}>
                                  <td className="py-0.5 pr-1 font-sans font-medium text-slate-800 dark:text-slate-200">
                                    {row.neighborhoodName}
                                  </td>
                                  <td className="py-0.5 text-right">
                                    {fmtNum(row.pmvPopulation)}
                                  </td>
                                  <td className="py-0.5 text-right">
                                    {fmtNum(row.tractPopulation, 1)}
                                  </td>
                                  <td className="py-0.5 text-right">
                                    {row.diffAbsolute !== null
                                      ? `${row.diffAbsolute >= 0 ? '+' : ''}${fmtNum(row.diffAbsolute, 1)}`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {/* Exportação */}
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={onExportCsv}
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Download className="h-3 w-3 text-teal-600" />
                  <span>Exportar CSV</span>
                </button>
                <button
                  type="button"
                  onClick={onExportJson}
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <FileJson className="h-3 w-3 text-teal-600" />
                  <span>Exportar JSON</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* MODO B: POR SETOR CENSITÁRIO (TÉCNICO) */}
      {activeMode === 'tracts' && (
        <div className="space-y-2">
          {tracts.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700">
              Importe a malha de setores censitários (GeoJSON/ZIP) e a tabela de agregados IBGE
              2022 na seção de fontes acima para inspecionar os setores individualmente.
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar por CD_SETOR..."
                  className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
                />
                {filterTractsByNeighborhoodId && (
                  <button
                    type="button"
                    onClick={() => onChangeFilterTractsByNeighborhood(null)}
                    className="rounded border border-teal-300 bg-teal-50 px-2 py-1 text-[10px] font-medium text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300"
                  >
                    Bairro: {filteredNeighborhoodName} ×
                  </button>
                )}
              </div>

              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-0.5 gis-scroll">
                {filteredTracts.slice(0, 150).map((t) => {
                  const corrs = corrByTractId.get(t.tractId) ?? [];
                  const unm = unmatchedByTractId.get(t.tractId);
                  const excludedContacts = boundaryContactsByTractId.get(t.tractId) ?? [];
                  return (
                    <div
                      key={t.tractId}
                      className="rounded border border-slate-200 bg-white p-2 text-[10.5px] dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                          {t.tractId}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-tabular text-[10px] text-slate-500">
                            {(t.areaM2 / 10_000).toFixed(2)} ha
                          </span>
                          {onLocateTract && (
                            <button
                              type="button"
                              onClick={() => onLocateTract(t.tractId)}
                              className="rounded border border-slate-200 px-1.5 py-0.5 text-[9px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              Localizar
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 grid grid-cols-2 gap-1 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-300">
                        <span>Pop. (v0001): {fmtNum(t.population2022)}</span>
                        <span className="text-right">
                          Dom. (v0002): {fmtNum(t.households2022)}
                        </span>
                      </div>
                      <div className="mt-1 space-y-0.5 text-[9.5px] text-slate-500">
                        {corrs.length === 0 ? (
                          <span className="text-amber-700 dark:text-amber-400">
                            Sem correspondência com bairros carregados
                          </span>
                        ) : (
                          corrs.map((c) => (
                            <div key={`${c.tractId}-${c.neighborhoodId}`}>
                              → {c.neighborhoodName} (
                              {formatIntersectionPercent(c.percentOfTractInNeighborhood)} ·{' '}
                              {c.allocationMethod === 'contained-100pct'
                                ? '100% contido'
                                : 'Ponderado por área'}
                              {c.normalizedFromOverlap && c.rawPercentOfTract !== undefined
                                ? ` · bruto ${formatIntersectionPercent(c.rawPercentOfTract)} normalizado`
                                : ''}
                              )
                            </div>
                          ))
                        )}
                        {unm &&
                          unm.unattributedPopulation !== null &&
                          unm.unattributedPopulation > 0 && (
                            <div className="text-amber-800 dark:text-amber-300">
                              Não atribuída ({formatIntersectionPercent(unm.percentUncovered)}{' '}
                              externo): {fmtNum(unm.unattributedPopulation, 2)} hab.
                            </div>
                          )}
                        {excludedContacts.length > 0 && (
                          <div className="text-slate-400">
                            Excluídos do rateio ({excludedContacts.length}):{' '}
                            {excludedContacts
                              .map(
                                (bc) =>
                                  `${bc.neighborhoodName} (${bc.contactType === 'zero-area-boundary-touch' ? '0 m²' : `${bc.contactAreaM2.toFixed(2)} m²`})`,
                              )
                              .join(', ')}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {filteredTracts.length > 150 && (
                  <div className="py-1 text-center text-[10px] text-slate-500">
                    Exibindo os 150 primeiros setores de {filteredTracts.length} filtrados.
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* MODO C: POR ÁREA DE ESTUDO */}
      {activeMode === 'study-area' && (
        <div className="space-y-2.5">
          {!hasStudyArea || !studyAreaDemography ? (
            <div className="rounded-md border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700">
              Nenhuma Área de Estudo delimitada. Desenhe uma Área de Estudo no painel esquerdo ou
              clique em <strong>Área de Estudo</strong> em qualquer bairro na aba Por bairro.
            </div>
          ) : (
            <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-900 dark:text-white">
                  Demografia na Área de Estudo
                </span>
                <StatusBadge status={studyAreaDemography.status} />
              </div>

              <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-[10.5px]">
                <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800">
                  <div className="text-[9px] text-slate-500">População estimada</div>
                  <div className="font-bold">
                    {fmtNum(studyAreaDemography.primaryEstimatedPopulation, 1)} hab.
                  </div>
                </div>
                <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800">
                  <div className="text-[9px] text-slate-500">Domicílios estimados</div>
                  <div className="font-bold">
                    {fmtNum(studyAreaDemography.primaryEstimatedHouseholds, 1)}
                  </div>
                </div>
              </div>

              <div className="space-y-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                <div>
                  <strong>Área:</strong> {studyAreaDemography.studyAreaHa.toFixed(2)} ha (
                  {studyAreaDemography.studyAreaKm2.toFixed(4)} km²)
                </div>
                <div>
                  <strong>Setores intersectados:</strong>{' '}
                  {studyAreaDemography.intersectedTractsCount} ({studyAreaDemography.validTractsCount}{' '}
                  válidos
                  {studyAreaDemography.suppressedOrNoDataTractsCount > 0
                    ? ` · ${studyAreaDemography.suppressedOrNoDataTractsCount} sigilo/sem dado`
                    : ''}
                  )
                </div>
                <div className="text-[9.5px] text-slate-500">
                  Método: {studyAreaDemography.interpolationMethodLabel}
                </div>
              </div>

              {studyAreaDemography.intersectedNeighborhoods.length > 0 && (
                <div className="space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                    Bairros intersectados ({studyAreaDemography.intersectedNeighborhoods.length})
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto gis-scroll">
                    {studyAreaDemography.intersectedNeighborhoods.map((nb) => (
                      <div
                        key={nb.neighborhoodId}
                        className="flex items-center justify-between text-[10px]"
                      >
                        <span className="truncate font-medium">{nb.neighborhoodName}</span>
                        <span className="font-mono-tabular shrink-0 text-slate-600 dark:text-slate-300">
                          {nb.percentOfStudyArea.toFixed(1)}% área ·{' '}
                          {fmtNum(nb.estimatedPopulationContribution, 1)} hab.
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODO D: POR ISÓCRONA */}
      {activeMode === 'isochrone' && (
        <div className="space-y-2.5">
          {!hasIsochrones || !isochroneDemography ? (
            <div className="rounded-md border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500 dark:border-slate-700">
              Calcule primeiro as isócronas de caminhada (5, 10 e 15 min) no módulo{' '}
              <strong>Acessibilidade / Isócronas</strong> para estimar a população alcançável.
            </div>
          ) : (
            <div className="space-y-2.5">
              {tracts.length === 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  {neighborhoods.length > 0
                    ? 'Setores censitários IBGE 2022 ainda não carregados: estimativa provisória por rateio de área na malha de bairros PMV.'
                    : 'Setores censitários IBGE 2022 ainda não carregados. Clique em "Carregar Bairros (PMV) + Setores IBGE 2022" acima para habilitar o cálculo por setor.'}
                </div>
              )}

              {([4.8, 3.0] as const).map((spd) => {
                const sc = isochroneDemography.scenarios[spd];
                if (!sc) return null;
                return (
                  <div
                    key={spd}
                    className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1 text-[11px] font-bold text-slate-900 dark:text-white">
                        <Compass className="h-3.5 w-3.5 text-teal-600" />
                        <span>Caminhada {spd.toFixed(1).replace('.', ',')} km/h</span>
                      </span>
                      <StatusBadge status={sc.status} />
                    </div>

                    <table className="w-full border-collapse text-[10px]">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700">
                          <th className="py-1 text-left">Faixa</th>
                          <th className="py-1 text-right">Pop. acum.</th>
                          <th className="py-1 text-right">Pop. excl.</th>
                          <th className="py-1 text-right">Dom. acum.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono-tabular dark:divide-slate-800">
                        {sc.bands.map((b) => (
                          <tr key={b.contourMinutes}>
                            <td className="py-1 font-sans">{b.cumulativeLabel}</td>
                            <td className="py-1 text-right font-semibold">
                              {fmtNum(b.cumulativePopulation, 1)}
                            </td>
                            <td className="py-1 text-right">{fmtNum(b.exclusivePopulation, 1)}</td>
                            <td className="py-1 text-right">
                              {fmtNum(b.cumulativeHouseholds, 1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="space-y-0.5 border-t border-slate-100 pt-1.5 text-[9.5px] text-slate-500 dark:border-slate-800">
                      <div>
                        <strong>Método:</strong> {sc.interpolationMethodLabel}
                      </div>
                      {tracts.length > 0 && (
                        <div className="font-mono-tabular">
                          Setores alcançados: {sc.intersectedTractsCount} ({sc.validTractsCount}{' '}
                          válidos
                          {sc.suppressedOrNoDataTractsCount > 0
                            ? ` · ${sc.suppressedOrNoDataTractsCount} sigilo/sem dado`
                            : ''}
                          )
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {isochroneDemography.speedComparison && (
                <div className="rounded border border-teal-200 bg-teal-50/50 p-2 text-[10px] dark:border-teal-900/60 dark:bg-teal-950/20">
                  <div className="font-semibold text-teal-900 dark:text-teal-200">
                    Comparativo 4,8 vs 3,0 km/h (15 min)
                  </div>
                  <div className="mt-1 font-mono-tabular">
                    4,8 km/h:{' '}
                    <strong>{fmtNum(isochroneDemography.speedComparison.fastPopulation15Min, 1)}</strong>{' '}
                    hab. · 3,0 km/h:{' '}
                    <strong>{fmtNum(isochroneDemography.speedComparison.slowPopulation15Min, 1)}</strong>{' '}
                    hab.
                    {isochroneDemography.speedComparison.diffPopulationPercentRefSlow !== null && (
                      <span>
                        {' '}
                        (
                        {isochroneDemography.speedComparison.diffPopulationPercentRefSlow >= 0
                          ? '+'
                          : ''}
                        {isochroneDemography.speedComparison.diffPopulationPercentRefSlow.toFixed(1)}
                        %)
                      </span>
                    )}
                  </div>
                </div>
              )}

              <p className="text-[9.5px] text-slate-500">
                Faixas calculadas por união/diferença geométrica sem dupla contagem entre
                isócronas concêntricas.
              </p>
            </div>
          )}
        </div>
      )}

      {/* MAPA TEMÁTICO COROPLÉTICO E LEGENDA DINÂMICA */}
      <div className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
            <Palette className="h-3.5 w-3.5 text-teal-600" />
            <span>Mapa Temático Coroplético</span>
          </h4>
          <label className="flex items-center gap-1.5 text-[10.5px] font-medium">
            <input
              type="checkbox"
              checked={thematicConfig.enabled}
              onChange={(e) => onUpdateThematicConfig({enabled: e.target.checked})}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>Exibir no mapa</span>
          </label>
        </div>

        {/* Alternância Bairros x Setores Censitários */}
        <div className="grid grid-cols-2 gap-1 rounded bg-slate-100 p-0.5 dark:bg-slate-800">
          {(
            [
              {id: 'neighborhoods' as DemographyDisplayUnit, label: 'Bairros (Principal)'},
              {id: 'tracts' as DemographyDisplayUnit, label: 'Setores Censitários'},
            ] as const
          ).map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => onUpdateThematicConfig({displayUnit: u.id})}
              className={`rounded py-1 text-[10px] font-medium transition-colors ${
                thematicConfig.displayUnit === u.id
                  ? 'bg-white text-teal-800 shadow-xs dark:bg-slate-900 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {u.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
          <label className="space-y-0.5">
            <span className="text-[10px] text-slate-500">Indicador</span>
            <select
              aria-label="Indicador temático"
              value={thematicConfig.metric}
              onChange={(e) =>
                onUpdateThematicConfig({metric: e.target.value as DemographyThematicMetric})
              }
              className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="population">População (Setores IBGE 2022)</option>
              <option value="population_pmv">População publicada (PMV 2022)</option>
              <option value="density">Densidade (hab/km²)</option>
              <option value="households">Domicílios (2022)</option>
              <option value="isochroneReachPopulation">Pop. em isócrona 15 min</option>
            </select>
          </label>

          <label className="space-y-0.5">
            <span className="text-[10px] text-slate-500">Classificação</span>
            <select
              aria-label="Método de classificação"
              value={thematicConfig.classificationMethod}
              onChange={(e) =>
                onUpdateThematicConfig({
                  classificationMethod: e.target.value as DemographyClassificationMethod,
                })
              }
              className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="jenks">Quebras Naturais (Jenks)</option>
              <option value="quantile">Quantis</option>
              <option value="equal-interval">Intervalos Iguais</option>
              <option value="manual">Manual</option>
            </select>
          </label>
        </div>

        {thematicConfig.classificationMethod === 'manual' && (
          <div className="flex gap-1">
            <input
              type="text"
              value={manualBreaksInput}
              onChange={(e) => setManualBreaksInput(e.target.value)}
              placeholder="Limites manuais (ex: 0, 2000, 5000, 15000)"
              className="flex-1 rounded border border-slate-200 px-2 py-1 font-mono-tabular text-[10px] dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={handleApplyManualBreaks}
              className="rounded bg-slate-800 px-2 py-1 text-[10px] font-medium text-white dark:bg-teal-700"
            >
              Aplicar
            </button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 text-[10px]">
          <label className="space-y-0.5">
            <span className="text-slate-500">Classes</span>
            <select
              aria-label="Número de classes"
              value={thematicConfig.classCount}
              onChange={(e) =>
                onUpdateThematicConfig({classCount: Number.parseInt(e.target.value, 10)})
              }
              className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-slate-700 dark:bg-slate-800"
            >
              {[3, 4, 5, 6, 7].map((c) => (
                <option key={c} value={c}>
                  {c} classes
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-0.5">
            <span className="text-slate-500">Paleta</span>
            <select
              aria-label="Paleta de cores"
              value={thematicConfig.paletteId}
              onChange={(e) =>
                onUpdateThematicConfig({
                  paletteId: e.target.value as DemographyThematicConfig['paletteId'],
                })
              }
              className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="teal">Verde-Petróleo</option>
              <option value="amber-red">Âmbar–Terracota</option>
              <option value="indigo">Índigo</option>
              <option value="viridis">Viridis</option>
            </select>
          </label>

          <label className="space-y-0.5">
            <span className="text-slate-500">
              Opacidade ({Math.round(thematicConfig.opacity * 100)}%)
            </span>
            <input
              type="range"
              min={0.15}
              max={0.95}
              step={0.05}
              value={thematicConfig.opacity}
              onChange={(e) =>
                onUpdateThematicConfig({opacity: Number.parseFloat(e.target.value)})
              }
              className="mt-1.5 w-full accent-teal-600"
            />
          </label>
        </div>

        {/* Legenda Dinâmica */}
        {classification && (
          <div className="space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
            <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
              Legenda ({classification.unitLabel})
            </div>
            {classification.breaks.map((brk) => (
              <div
                key={brk.index}
                className="flex items-center justify-between gap-2 font-mono-tabular text-[10px]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-xs border border-black/15"
                    style={{backgroundColor: brk.color}}
                  />
                  <span className="truncate">{brk.label}</span>
                </div>
                <span className="shrink-0 text-slate-500">({brk.count})</span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-1.5">
                <span
                  className="h-3 w-3 shrink-0 rounded-xs border border-black/15"
                  style={{backgroundColor: classification.zeroColor}}
                />
                <span>Valor Zero (0)</span>
              </div>
              <span>({classification.zeroCount})</span>
            </div>
            <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-1.5">
                <span
                  className="h-3 w-3 shrink-0 rounded-xs border border-dashed border-slate-500"
                  style={{backgroundColor: classification.noDataColor}}
                />
                <span>Sem dados / Sigilo</span>
              </div>
              <span>({classification.noDataCount})</span>
            </div>
          </div>
        )}
      </div>

      {/* Preparação estrutural Fase 9.2 */}
      <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2 text-[9.5px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
        <div className="font-semibold text-slate-700 dark:text-slate-300">
          Integração preparada — Fase 9.2 (Capacidade Urbana)
        </div>
        <div className="mt-0.5">
          Ganchos estruturais: Zoneamento ({zoningReady ? 'pronto' : 'aguardando'}) · Lotes (
          {parcelReady ? 'pronto' : 'aguardando'}) · Edificações (
          {buildingReady ? 'pronto' : 'aguardando'}). Sem cálculo de coeficiente de aproveitamento
          ou potencial construtivo nesta fase.
        </div>
      </div>
    </div>
  );
};
