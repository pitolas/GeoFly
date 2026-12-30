import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  FileUp,
  Info,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  BdgisInstitutionalFutureConfig,
  RealBuildingDataset,
  RealBuildingDisplaySettings,
  RealBuildingFieldMapping,
  RealBuildingHeightOrigin,
  RealBuildingRecord,
  RealBuildingSourceKind,
} from '../types/geoarch';
import {
  HEIGHT_ORIGIN_COLORS,
  HEIGHT_ORIGIN_LABELS,
  REAL_BUILDING_AREA_DISCLAIMER,
  validateBdgisFutureConfig,
} from '../utils/realBuildingsEngine';

interface RealBuildingsPanelProps {
  activeSourceKind: RealBuildingSourceKind;
  onChangeSourceKind: (kind: RealBuildingSourceKind) => void;
  dataset: RealBuildingDataset | null;
  loading: boolean;
  progress: {stage: string; pct: number} | null;
  error: string | null;
  hasStudyArea: boolean;
  hasLocalMdt: boolean;
  localMdtName: string | null;
  localMdtVerticalDatumDeclared: boolean;
  mapping: RealBuildingFieldMapping;
  onUpdateMapping: (patch: Partial<RealBuildingFieldMapping>) => void;
  displaySettings: RealBuildingDisplaySettings;
  onUpdateDisplaySettings: (patch: Partial<RealBuildingDisplaySettings>) => void;
  selectedBuildingId: string | null;
  onSelectBuilding: (id: string | null) => void;
  onLoadPmvViewport: (bypassCache?: boolean) => void;
  onImportLocalFile: (file: File) => void;
  onCancelLoad: () => void;
  onRemoveDataset: () => void;
  onExportGeoJson: () => void;
  onExportCsv: () => void;
  bdgisFutureConfig: BdgisInstitutionalFutureConfig;
  onUpdateBdgisFutureConfig: (patch: Partial<BdgisInstitutionalFutureConfig>) => void;
  // Separação visual explícita entre edificações reais e envelopes simulados
  envelopeAvailable: boolean;
  envelopeVisible: boolean;
  onToggleEnvelopeVisible?: (next: boolean) => void;
  envelopeOpacity?: number;
  onChangeEnvelopeOpacity?: (next: number) => void;
  // Fase 9.2.9.2: Seção Altimetria e Volumetria — cotaMDS × MDT
  cotaMdsSectionSlot?: React.ReactNode;
}

const ORIGIN_ORDER: RealBuildingHeightOrigin[] = [
  'measured',
  'derived-cotamds-mdt',
  'derived-cotamds-dem',
  'estimated-floors',
  'visual-hypothesis',
  'unknown',
];

const FIELD_MAPPERS: Array<{
  key: Exclude<keyof RealBuildingFieldMapping, 'heightUnit'>;
  label: string;
  hint: string;
}> = [
  {key: 'idField', label: 'Identificador da feição', hint: 'ex.: OBJECTID, COD_EDIF'},
  {key: 'cadastralLotCodeField', label: 'Inscrição cadastral / lote', hint: 'opcional'},
  {key: 'heightField', label: 'Altura relativa', hint: 'ex.: altura, height'},
  {key: 'floorsField', label: 'Nº de pavimentos', hint: 'não presumido'},
  {key: 'baseElevationField', label: 'Cota de implantação (base)', hint: 'opcional'},
  {key: 'cotaMdsField', label: 'cotaMDS (topo absoluto)', hint: 'nunca usada como altura'},
  {key: 'useField', label: 'Uso / tipologia', hint: 'opcional'},
];

function fmt(val: number | null | undefined, digits = 2, suffix = ''): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val.toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}${suffix}`;
}

export const RealBuildingsPanel: React.FC<RealBuildingsPanelProps> = ({
  activeSourceKind,
  onChangeSourceKind,
  dataset,
  loading,
  progress,
  error,
  hasStudyArea,
  hasLocalMdt,
  localMdtName,
  localMdtVerticalDatumDeclared,
  mapping,
  onUpdateMapping,
  displaySettings,
  onUpdateDisplaySettings,
  selectedBuildingId,
  onSelectBuilding,
  onLoadPmvViewport,
  onImportLocalFile,
  onCancelLoad,
  onRemoveDataset,
  onExportGeoJson,
  onExportCsv,
  bdgisFutureConfig,
  onUpdateBdgisFutureConfig,
  envelopeAvailable,
  envelopeVisible,
  onToggleEnvelopeVisible,
  envelopeOpacity = 0.72,
  onChangeEnvelopeOpacity,
  cotaMdsSectionSlot,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [bdgisCheck, setBdgisCheck] = useState<{
    valid: boolean;
    message: string;
    warnings: string[];
  } | null>(null);

  const selectedRecord: RealBuildingRecord | null = useMemo(() => {
    if (!dataset || !selectedBuildingId) return null;
    return dataset.records.find((r) => r.featureId === selectedBuildingId) ?? null;
  }, [dataset, selectedBuildingId]);

  const filteredRecords = useMemo(() => {
    if (!dataset) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? dataset.records.filter(
          (r) =>
            r.featureId.toLowerCase().includes(q) ||
            (r.cadastralCode ?? '').toLowerCase().includes(q) ||
            (r.useLabel ?? '').toLowerCase().includes(q) ||
            r.lotMatches.some((m) => (m.cadastralCode ?? m.lotId).toLowerCase().includes(q)),
        )
      : dataset.records;
    return list.slice(0, 60);
  }, [dataset, searchQuery]);

  const handleValidateBdgis = () => {
    setBdgisCheck(validateBdgisFutureConfig(bdgisFutureConfig));
  };

  return (
    <div
      data-testid="real-buildings-panel"
      className="space-y-3 text-[10.5px] text-slate-800 dark:text-slate-100"
    >
      {/* Cabeçalho identificável */}
      <header className="rounded-md border border-sky-200 bg-sky-50/70 p-2.5 dark:border-sky-900/60 dark:bg-sky-950/30">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-sky-950 dark:text-sky-200">
            <Building2 className="h-4 w-4 shrink-0 text-sky-700 dark:text-sky-400" />
            <span>Edificações Reais — Volumetria Urbana</span>
          </div>
          <span className="shrink-0 rounded bg-sky-200/80 px-1.5 py-0.5 text-[8.5px] font-bold uppercase text-sky-950 dark:bg-sky-900 dark:text-sky-200">
            REAL ≠ SIMUL.
          </span>
        </div>
        <p className="mt-1 text-[9.5px] leading-snug text-slate-600 dark:text-slate-300">
          Representação volumétrica rastreável de edificações existentes. Não equipara área de
          projeção horizontal à área computável nem ativa índices urbanísticos pendentes.
        </p>
      </header>

      {/* 1. Seleção da fonte (A, B, C) */}
      <section className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
          <Database className="h-3.5 w-3.5 text-sky-600" />
          <span>1. Fonte de dados</span>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {(
            [
              {id: 'pmv-public', label: 'A. PMV Pública'},
              {id: 'local-file', label: 'B. Arquivo Local'},
              {id: 'bdgis-institutional', label: 'C. BDGIS'},
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeSourceKind(item.id)}
              className={`rounded border px-1.5 py-1.5 text-[9.5px] font-semibold transition-colors ${
                activeSourceKind === item.id
                  ? 'border-sky-600 bg-sky-600 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Fonte A — Dados Abertos PMV */}
        {activeSourceKind === 'pmv-public' && (
          <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/40">
            <div className="text-[9.5px] text-slate-600 dark:text-slate-300">
              ArcGIS REST público da PMV (<code>DadosAbertos/MapServer/20</code>). Consulta
              metadados e campos reais antes da paginação com recorte{' '}
              <strong>{hasStudyArea ? 'da Área de Estudo' : 'da janela visível do mapa'}</strong>.
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={loading}
                onClick={() => onLoadPmvViewport(false)}
                className="flex flex-1 items-center justify-center gap-1 rounded bg-sky-700 px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{dataset?.sourceKind === 'pmv-public' ? 'Atualizar recorte' : 'Carregar PMV ID 20'}</span>
              </button>
              {loading && (
                <button
                  type="button"
                  onClick={onCancelLoad}
                  className="rounded border border-rose-300 bg-rose-50 px-2 py-1.5 text-[9.5px] font-semibold text-rose-800 hover:bg-rose-100"
                >
                  Cancelar
                </button>
              )}
              {dataset?.sourceKind === 'pmv-public' && !loading && (
                <button
                  type="button"
                  title="Ignorar cache e consultar novamente o serviço"
                  onClick={() => onLoadPmvViewport(true)}
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-[9.5px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Sem cache
                </button>
              )}
            </div>
            <div className="text-[9px] text-amber-800 dark:text-amber-300">
              Limitação conhecida: a base pública ID 20 não fornece área construída computável nem
              número de pavimentos. <code>cotaMDS</code> é altitude absoluta do topo (nunca altura).
            </div>
          </div>
        )}

        {/* Fonte B — Importação de dados locais */}
        {activeSourceKind === 'local-file' && (
          <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/40">
            <div className="text-[9.5px] text-slate-600 dark:text-slate-300">
              Importa <strong>GeoJSON</strong> (<code>.geojson/.json</code>),{' '}
              <strong>Shapefile (.zip)</strong> ou <strong>GeoPackage (.gpkg)</strong> com
              geometrias <code>Polygon</code> / <code>MultiPolygon</code>. Valida CRS, reprojeta
              para EPSG:4326 e mantém tudo apenas em memória na sessão.
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".geojson,.json,.zip,.gpkg,.gdb"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportLocalFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-1.5 rounded border border-violet-400 bg-violet-600 px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>Importar arquivo local (Polygon / MultiPolygon)</span>
            </button>
            <div className="text-[9px] text-slate-500">
              Arquivos <code>.gdb</code> devem ser convertidos via QGIS ou{' '}
              <code>ogr2ogr -f GPKG saida.gpkg entrada.gdb</code>. Nenhum nome de campo é
              presumido automaticamente.
            </div>
          </div>
        )}

        {/* Fonte C — BDGIS institucional (apenas configuração futura) */}
        {activeSourceKind === 'bdgis-institutional' && (
          <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/40">
            <div className="rounded border border-amber-200 bg-amber-50 p-1.5 text-[9px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <strong>Modo preparação (sem conexão ativa):</strong> o navegador não acessa SQL
              Server diretamente. Esta tela apenas prepara os parâmetros para futura API HTTPS
              somente leitura autorizada pela TI.
            </div>
            <label className="block space-y-0.5 text-[9.5px]">
              <span className="font-semibold">URL base futura da API institucional (HTTPS)</span>
              <input
                type="url"
                value={bdgisFutureConfig.apiBaseUrl}
                onChange={(e) => onUpdateBdgisFutureConfig({apiBaseUrl: e.target.value})}
                placeholder="https://api-bdgis.instituicao.gov.br"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-0.5 text-[9.5px]">
              <span className="font-semibold">Caminho do recurso</span>
              <input
                type="text"
                value={bdgisFutureConfig.layerEndpointPath}
                onChange={(e) => onUpdateBdgisFutureConfig({layerEndpointPath: e.target.value})}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="block space-y-0.5 text-[9.5px]">
              <span className="font-semibold">Modelo de autenticação previsto</span>
              <select
                value={bdgisFutureConfig.authScheme}
                onChange={(e) =>
                  onUpdateBdgisFutureConfig({
                    authScheme: e.target.value as BdgisInstitutionalFutureConfig['authScheme'],
                  })
                }
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="windows-proxy-kerberos">Proxy HTTPS interno (Windows/Kerberos)</option>
                <option value="oauth2-pkce">OAuth 2.0 / PKCE institucional</option>
                <option value="api-gateway-mtls">API Gateway com mTLS</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[9.5px]">
              <input
                type="checkbox"
                checked={bdgisFutureConfig.readOnlyConfirmed}
                onChange={(e) => onUpdateBdgisFutureConfig({readOnlyConfirmed: e.target.checked})}
              />
              <span>Confirmar acesso exclusivamente somente leitura</span>
            </label>
            <button
              type="button"
              onClick={handleValidateBdgis}
              className="flex w-full items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-teal-600" />
              <span>Validar configuração futura</span>
            </button>
            {bdgisCheck && (
              <div
                className={`rounded border p-1.5 text-[9px] ${
                  bdgisCheck.valid
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
                }`}
              >
                <div className="flex items-center gap-1 font-semibold">
                  {bdgisCheck.valid ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : (
                    <XCircle className="h-3 w-3 shrink-0" />
                  )}
                  <span>{bdgisCheck.message}</span>
                </div>
                {bdgisCheck.warnings.map((w, idx) => (
                  <div key={idx} className="mt-0.5 text-[8.5px]">
                    • {w}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Progresso / erro */}
        {loading && progress && (
          <div className="space-y-1 rounded border border-sky-200 bg-sky-50 p-2 text-[9.5px] text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">{progress.stage}</span>
              <span className="font-mono font-semibold">{Math.round(progress.pct)}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-sky-200 dark:bg-sky-900">
              <div
                className="h-full bg-sky-600 transition-all"
                style={{width: `${Math.min(100, Math.max(2, progress.pct))}%`}}
              />
            </div>
          </div>
        )}
        {error && (
          <div className="rounded border border-rose-200 bg-rose-50 p-2 text-[9.5px] text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
            <div className="flex items-center gap-1 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Falha ao carregar edificações</span>
            </div>
            <p className="mt-0.5">{error}</p>
          </div>
        )}
      </section>

      {/* 2. Associação configurável de atributos (disponível após carregar dataset) */}
      {dataset && (
        <details className="rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
          <summary className="cursor-pointer text-[10px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
            2. Configuração de atributos ({dataset.availableFields.length} campos reais)
          </summary>
          <div className="mt-2 space-y-1.5">
            {FIELD_MAPPERS.map((fm) => (
              <label key={fm.key} className="grid grid-cols-[1fr_1fr] items-center gap-1.5 text-[9.5px]">
                <div>
                  <div className="font-medium leading-tight">{fm.label}</div>
                  <div className="text-[8.5px] text-slate-400">{fm.hint}</div>
                </div>
                <select
                  value={mapping[fm.key]}
                  onChange={(e) => onUpdateMapping({[fm.key]: e.target.value})}
                  className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="">(não mapeado)</option>
                  {dataset.availableFields.map((fld) => (
                    <option key={fld} value={fld}>
                      {fld}
                    </option>
                  ))}
                </select>
              </label>
            ))}

            <label className="grid grid-cols-[1fr_1fr] items-center gap-1.5 text-[9.5px]">
              <span className="font-medium">Unidade do campo de altura</span>
              <select
                value={mapping.heightUnit}
                onChange={(e) =>
                  onUpdateMapping({
                    heightUnit: e.target.value as RealBuildingFieldMapping['heightUnit'],
                  })
                }
                className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="m">Metros (m)</option>
                <option value="cm">Centímetros (cm → m)</option>
                <option value="ft">Pés (ft → m)</option>
              </select>
            </label>
          </div>
        </details>
      )}

      {/* 3. Representação 2D/3D, opacidade, MDT e separação do envelope simulado */}
      <section className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
            <Layers className="h-3.5 w-3.5 text-sky-600" />
            <span>3. Representação 2D / 3D</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onUpdateDisplaySettings({visible: !displaySettings.visible})}
              title={displaySettings.visible ? 'Ocultar edificações reais' : 'Mostrar edificações reais'}
              className="rounded border border-slate-300 p-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {displaySettings.visible ? (
                <Eye className="h-3 w-3 text-sky-700" />
              ) : (
                <EyeOff className="h-3 w-3 text-slate-400" />
              )}
            </button>
            <div className="flex overflow-hidden rounded border border-slate-300 dark:border-slate-700">
              {(['2d', '3d'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onUpdateDisplaySettings({viewMode: m})}
                  className={`px-2 py-0.5 text-[9.5px] font-bold uppercase ${
                    displaySettings.viewMode === m
                      ? 'bg-sky-700 text-white'
                      : 'bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="block space-y-0.5 text-[9.5px]">
          <div className="flex justify-between">
            <span>Opacidade das edificações reais</span>
            <span className="font-mono">{Math.round(displaySettings.opacity * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.15}
            max={1}
            step={0.05}
            value={displaySettings.opacity}
            onChange={(e) => onUpdateDisplaySettings({opacity: Number(e.target.value)})}
            className="w-full accent-sky-700"
          />
        </label>

        <label className="grid grid-cols-[1fr_1fr] items-center gap-1.5 text-[9.5px]">
          <span>Coloração</span>
          <select
            value={displaySettings.colorBy}
            onChange={(e) =>
              onUpdateDisplaySettings({
                colorBy: e.target.value as RealBuildingDisplaySettings['colorBy'],
              })
            }
            className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="height-origin">Por origem da altura</option>
            <option value="source">Por fonte de dados</option>
          </select>
        </label>

        <label className="flex items-start gap-1.5 text-[9.5px]">
          <input
            type="checkbox"
            checked={displaySettings.supportOnLocalMdt}
            onChange={(e) => onUpdateDisplaySettings({supportOnLocalMdt: e.target.checked})}
            className="mt-0.5"
          />
          <span>
            Apoiar base no MDT local{' '}
            {hasLocalMdt ? (
              <span className="text-emerald-700 dark:text-emerald-400">
                ({localMdtName ?? 'ativo'}
                {!localMdtVerticalDatumDeclared ? ' · datum não declarado' : ''})
              </span>
            ) : (
              <span className="text-slate-400">(sem MDT local carregado)</span>
            )}
          </span>
        </label>

        {/* Controles explícitos para altura ausente (nunca inventados silenciosamente) */}
        <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/40">
          <label className="flex items-start gap-1.5 text-[9.5px]">
            <input
              type="checkbox"
              checked={displaySettings.estimateFromFloors}
              onChange={(e) => onUpdateDisplaySettings({estimateFromFloors: e.target.checked})}
              className="mt-0.5"
            />
            <span>Estimar por pavimentos documentados (opcional)</span>
          </label>
          {displaySettings.estimateFromFloors && (
            <label className="flex items-center justify-between pl-4 text-[9px]">
              <span>Pé-direito hipotético (m/pav.):</span>
              <input
                type="number"
                min={2}
                max={8}
                step={0.1}
                value={displaySettings.assumedFloorHeightM}
                onChange={(e) =>
                  onUpdateDisplaySettings({
                    assumedFloorHeightM: Math.max(2, Math.min(8, Number(e.target.value) || 3)),
                  })
                }
                className="w-16 rounded border border-slate-300 bg-white px-1 py-0.5 text-right font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          )}

          <label className="flex items-start gap-1.5 text-[9.5px]">
            <input
              type="checkbox"
              checked={displaySettings.showVisualHypothesisForMissingHeight}
              onChange={(e) =>
                onUpdateDisplaySettings({
                  showVisualHypothesisForMissingHeight: e.target.checked,
                })
              }
              className="mt-0.5"
            />
            <span>Exibir hipótese visual para edificações sem altura</span>
          </label>
          {displaySettings.showVisualHypothesisForMissingHeight && (
            <label className="flex items-center justify-between pl-4 text-[9px]">
              <span>Altura visual hipotética (m):</span>
              <input
                type="number"
                min={1}
                max={60}
                step={0.5}
                value={displaySettings.visualHypothesisHeightM}
                onChange={(e) =>
                  onUpdateDisplaySettings({
                    visualHypothesisHeightM: Math.max(
                      1,
                      Math.min(60, Number(e.target.value) || 6),
                    ),
                  })
                }
                className="w-16 rounded border border-slate-300 bg-white px-1 py-0.5 text-right font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          )}
        </div>

        {/* Separação explícita: Edificações reais vs Envelope simulado 3D */}
        <div className="space-y-1 rounded border border-indigo-200 bg-indigo-50/50 p-2 text-[9.5px] dark:border-indigo-900/60 dark:bg-indigo-950/20">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-indigo-950 dark:text-indigo-200">
              Envelope simulado 3D (camada separada)
            </span>
            {envelopeAvailable && onToggleEnvelopeVisible ? (
              <button
                type="button"
                onClick={() => onToggleEnvelopeVisible(!envelopeVisible)}
                className="rounded border border-indigo-300 bg-white px-1.5 py-0.5 text-[9px] font-semibold text-indigo-900 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200"
              >
                {envelopeVisible ? 'Ocultar' : 'Mostrar'}
              </button>
            ) : (
              <span className="text-[8.5px] text-slate-400">não simulado</span>
            )}
          </div>
          {envelopeAvailable && onChangeEnvelopeOpacity && (
            <label className="block space-y-0.5 text-[9px]">
              <div className="flex justify-between">
                <span>Transparência do envelope simulado</span>
                <span className="font-mono">{Math.round(envelopeOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={envelopeOpacity}
                onChange={(e) => onChangeEnvelopeOpacity(Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </label>
          )}
        </div>
      </section>

      {/* Fase 9.2.9.2: Altimetria e Volumetria — cotaMDS × MDT */}
      {cotaMdsSectionSlot}

      {/* 4. Indicadores de cobertura e qualidade */}
      {!dataset ? (
        <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-[10px] text-slate-500 dark:border-slate-700">
          Nenhuma camada de edificações reais carregada. Escolha a Fonte A ou B acima para
          iniciar.
        </div>
      ) : (
        <>
          <section className="space-y-2 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                4. Cobertura e qualidade
              </div>
              <button
                type="button"
                onClick={onRemoveDataset}
                className="flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[9px] font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"
              >
                <Trash2 className="h-3 w-3" /> Remover
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[9.5px]">
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/60">
                <div className="text-[8.5px] text-slate-500">Edificações válidas</div>
                <div className="font-mono text-xs font-bold">{dataset.summary.validBuildingCount}</div>
              </div>
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/60">
                <div className="text-[8.5px] text-slate-500">Projeção total (EPSG:31984)</div>
                <div className="font-mono text-xs font-bold">
                  {fmt(dataset.summary.totalFootprintAreaM2, 0, ' m²')}
                </div>
              </div>
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/60">
                <div className="text-[8.5px] text-slate-500">Polígonos / MultiPol.</div>
                <div className="font-mono font-semibold">
                  {dataset.summary.polygonCount} / {dataset.summary.multiPolygonCount}
                </div>
              </div>
              <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/60">
                <div className="text-[8.5px] text-slate-500">Vínculo com lotes</div>
                <div className="font-mono font-semibold">
                  {dataset.summary.withLotMatchCount} ok · {dataset.summary.multiLotCount} multi
                </div>
              </div>
            </div>

            {/* Legenda & contagem por origem da altura */}
            <div className="space-y-1 text-[9.5px]">
              {ORIGIN_ORDER.map((origin) => {
                const count = dataset.summary.heightOriginCounts[origin];
                return (
                  <div key={origin} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 truncate">
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm border border-black/15"
                        style={{backgroundColor: HEIGHT_ORIGIN_COLORS[origin]}}
                      />
                      <span className="truncate">{HEIGHT_ORIGIN_LABELS[origin]}</span>
                    </span>
                    <span className="font-mono font-semibold">{count}</span>
                  </div>
                );
              })}
            </div>

            {/* Datum vertical e alertas */}
            <div className="space-y-1 rounded border border-amber-200 bg-amber-50/70 p-1.5 text-[9px] text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-200">
              <div>
                <strong>CRS:</strong> {dataset.crs} · <strong>Datum vertical:</strong>{' '}
                {dataset.summary.verticalDatum}
              </div>
              {dataset.summary.invalidGeometryCount > 0 && (
                <div>
                  • {dataset.summary.invalidGeometryCount} geometria(s) inválida(s) descartada(s).
                </div>
              )}
              {dataset.summary.unsupportedGeometryCount > 0 && (
                <div>
                  • {dataset.summary.unsupportedGeometryCount} feição(ões) não poligonal(is) ignorada(s).
                </div>
              )}
              {dataset.warnings.slice(0, 4).map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>

            {/* Exportações */}
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={onExportGeoJson}
                className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
              >
                <Download className="h-3 w-3" /> GeoJSON
              </button>
              <button
                type="button"
                onClick={onExportCsv}
                className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-300 bg-white py-1 text-[9.5px] font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
              >
                <Download className="h-3 w-3" /> CSV
              </button>
            </div>
          </section>

          {/* 5. Inspeção individual */}
          {selectedRecord && (
            <section
              data-testid="real-building-inspector"
              className="space-y-2 rounded-md border border-teal-300 bg-teal-50/40 p-2.5 dark:border-teal-800 dark:bg-teal-950/25"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-teal-950 dark:text-teal-200">
                  <Info className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                  <span>Edificação {selectedRecord.featureId}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectBuilding(null)}
                  className="text-[9px] font-semibold text-slate-500 hover:text-slate-800"
                >
                  Fechar
                </button>
              </div>

              <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-[9.5px]">
                <dt className="text-slate-500">Fonte / camada:</dt>
                <dd className="truncate font-medium">{selectedRecord.sourceLayerName}</dd>
                <dt className="text-slate-500">Projeção horizontal:</dt>
                <dd className="font-mono font-semibold">
                  {fmt(selectedRecord.footprintAreaM2, 2, ' m²')}
                </dd>
                <dt className="text-slate-500">Altura:</dt>
                <dd className="font-mono font-semibold">
                  {selectedRecord.heightM !== null ? fmt(selectedRecord.heightM, 2, ' m') : 'Desconhecida'}
                </dd>
                <dt className="text-slate-500">Origem da altura:</dt>
                <dd className="font-medium">{selectedRecord.heightOriginLabel}</dd>
                <dt className="text-slate-500">Pavimentos:</dt>
                <dd className="font-mono">
                  {selectedRecord.floorsDocumented ? selectedRecord.floors : 'Não documentado'}
                </dd>
                <dt className="text-slate-500">Cota base:</dt>
                <dd className="font-mono">
                  {fmt(selectedRecord.baseElevationM, 2, ' m')}
                  {selectedRecord.elevationSourceLabel ? ` (${selectedRecord.elevationSourceLabel})` : ''}
                </dd>
                <dt className="text-slate-500">Cota topo:</dt>
                <dd className="font-mono">{fmt(selectedRecord.topElevationM, 2, ' m')}</dd>
                {selectedRecord.cotaMdsM !== null && (
                  <>
                    <dt className="text-slate-500">cotaMDS (topo abs.):</dt>
                    <dd className="font-mono">{fmt(selectedRecord.cotaMdsM, 2, ' m')}</dd>
                  </>
                )}
              </dl>

              {/* Associação espacial edificação × lote */}
              <div className="space-y-1 rounded border border-slate-200 bg-white/80 p-1.5 text-[9px] dark:border-slate-700 dark:bg-slate-900/60">
                <div className="font-semibold">Associação espacial com lotes</div>
                {selectedRecord.lotMatches.length === 0 ? (
                  <div className="text-slate-500">Nenhum lote sobreposto no escopo carregado.</div>
                ) : (
                  selectedRecord.lotMatches.map((m) => (
                    <div key={m.lotId} className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono">
                        {m.cadastralCode ?? m.lotId}
                        {m.isPrimary ? ' ★' : ''}
                      </span>
                      <span className="shrink-0 font-mono text-slate-600 dark:text-slate-300">
                        {fmt(m.intersectionAreaM2, 1, ' m²')} ({m.overlapPctOfBuilding}%)
                      </span>
                    </div>
                  ))
                )}
              </div>

              {selectedRecord.qualityNotes.length > 0 && (
                <div className="space-y-0.5 text-[9px] text-amber-900 dark:text-amber-300">
                  {selectedRecord.qualityNotes.map((n, idx) => (
                    <div key={idx}>• {n}</div>
                  ))}
                </div>
              )}

              <details className="text-[9px]">
                <summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">
                  Atributos cadastrais disponíveis ({Object.keys(selectedRecord.attributes).length})
                </summary>
                <div className="mt-1 max-h-32 space-y-0.5 overflow-y-auto rounded border border-slate-200 bg-white p-1.5 font-mono text-[8.5px] dark:border-slate-700 dark:bg-slate-900">
                  {Object.entries(selectedRecord.attributes).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 border-b border-slate-100 pb-0.5 dark:border-slate-800">
                      <span className="text-slate-500">{k}</span>
                      <span className="truncate text-right">{v === null || v === undefined ? 'null' : String(v)}</span>
                    </div>
                  ))}
                </div>
              </details>

              <div className="text-[8.5px] italic text-slate-500">{REAL_BUILDING_AREA_DISCLAIMER}</div>
            </section>
          )}

          {/* 6. Busca e lista compacta para consulta individual */}
          <section className="space-y-1.5 rounded-md border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por ID, lote ou uso..."
                className="w-full rounded border border-slate-300 bg-slate-50 py-1 pl-6 pr-2 text-[9.5px] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {filteredRecords.map((rec) => {
                const isSel = rec.featureId === selectedBuildingId;
                return (
                  <button
                    key={rec.featureId}
                    type="button"
                    onClick={() => onSelectBuilding(rec.featureId)}
                    className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[9.5px] transition-colors ${
                      isSel
                        ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 font-semibold">
                        <MapPin className="h-2.5 w-2.5 shrink-0 text-sky-600" />
                        <span className="truncate">{rec.featureId}</span>
                        {rec.isMultiLot && (
                          <span className="rounded bg-amber-100 px-1 text-[8px] font-bold text-amber-900">
                            {rec.lotMatches.length}L
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[8.5px] text-slate-500">
                        {fmt(rec.footprintAreaM2, 0, ' m²')} ·{' '}
                        {rec.heightM !== null ? fmt(rec.heightM, 1, ' m') : '2D'}
                      </div>
                    </div>
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm border border-black/15"
                      style={{backgroundColor: HEIGHT_ORIGIN_COLORS[rec.heightOrigin]}}
                      title={rec.heightOriginLabel}
                    />
                  </button>
                );
              })}
              {filteredRecords.length === 0 && (
                <div className="py-2 text-center text-[9.5px] text-slate-400">
                  Nenhuma edificação corresponde à busca.
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
