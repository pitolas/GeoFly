import React, {useEffect, useRef, useState} from 'react';
import {FileUp, FolderOpen, Globe, Landmark, Loader2, Trash2, X} from 'lucide-react';
import {OPEN_BASEMAPS} from '../constants/basemaps';
import type {OsmCategory} from '../services/openData';
import {
  fetchArcGisLayerMetadata,
  resolveMunicipalSlotOfficialSource,
  type ArcGisQueryProgress,
} from '../services/vitoriaArcgis';
import {
  checkValhallaAvailability,
  resolveValhallaConfig,
  VALHALLA_DOCS_URL,
} from '../services/valhalla';
import type {
  AppSettings,
  CoordinateSystem,
  DiscoveredArcGisLayer,
  DiscoveredArcGisService,
  GeoArchProject,
  GeoLayer,
  ValhallaAvailabilityStatus,
  ValhallaEnvironment,
} from '../types/geoarch';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

const ModalShell: React.FC<ModalShellProps> = ({title, onClose, children}) => (
  <div
    role="dialog"
    aria-modal="true"
    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
  >
    <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 gis-scroll">{children}</div>
    </div>
  </div>
);

/* 1. MODAL ABRIR PROJETO */
interface OpenProjectModalProps {
  projects: GeoArchProject[];
  currentProjectId: string;
  onClose: () => void;
  onLoadProject: (proj: GeoArchProject) => void;
  onDeleteProject: (id: string) => void;
  onImportProjectFile: (file: File) => void;
}

export const OpenProjectModal: React.FC<OpenProjectModalProps> = ({
  projects,
  currentProjectId,
  onClose,
  onLoadProject,
  onDeleteProject,
  onImportProjectFile,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  return (
    <ModalShell title="Abrir Projeto" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-md border border-dashed border-slate-300 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Carregar arquivo de projeto salvo em disco (<span className="font-mono-tabular">.geovix.json</span> ou <span className="font-mono-tabular">.geoarch.json</span>)
          </div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-700"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>Selecionar arquivo</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.geovix.json,.geoarch.json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportProjectFile(f);
              e.target.value = '';
            }}
            className="hidden"
          />
        </div>

        <div>
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Projetos Salvos Localmente (IndexedDB)
          </h3>
          {projects.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              Nenhum projeto salvo no navegador até o momento. Clique em "Salvar" na barra superior para gravar o projeto atual.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-white truncate">
                      {p.name}
                      {p.id === currentProjectId && (
                        <span className="ml-2 text-[11px] font-normal text-teal-700 dark:text-teal-400">
                          (Atual)
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                      Atualizado em {new Date(p.updatedAt).toLocaleString('pt-BR')} ·{' '}
                      {p.layers.filter((l) => l.isConnected || l.data.features.length > 0).length} camadas
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadProject(p)}
                      className="flex items-center gap-1 rounded bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-600"
                    >
                      <FolderOpen className="h-3 w-3" />
                      <span>Abrir</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(p.id)}
                      title="Excluir projeto salvo"
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
};

/* 2. MODAL IMPORTAR DADOS */
interface ImportModalProps {
  targetSlotName?: string | null;
  onClose: () => void;
  onImportFiles: (files: FileList) => Promise<void>;
  onLoadOsmViewport: (cats: OsmCategory[]) => Promise<void>;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  targetSlotName,
  onClose,
  onImportFiles,
  onLoadOsmViewport,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await onImportFiles(files);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar arquivo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={targetSlotName ? `Conectar fonte para: ${targetSlotName}` : 'Importar Dados Geoespaciais'}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }}
          className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-8 text-center dark:border-slate-700 dark:bg-slate-800/40"
        >
          <FileUp className="h-7 w-7 text-teal-600" />
          <div className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
            Arraste arquivos vetoriais ou selecione do computador
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Formatos suportados na Fase 1: GeoJSON (.geojson, .json), KML (.kml), KMZ (.kmz) e GPX (.gpx).
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="mt-4 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-600 disabled:opacity-50"
          >
            {busy ? 'Processando arquivo...' : 'Escolher Arquivos'}
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple={!targetSlotName}
            accept=".geojson,.json,.kml,.kmz,.gpx"
            onChange={(e) => handleFiles(e.target.files)}
            className="hidden"
          />
        </div>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </div>
        )}

        {!targetSlotName && (
          <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Ou carregar dados abertos da área visível (OpenStreetMap)
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Importa edificações e sistema viário reais via Overpass API para o recorte atual do mapa.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await onLoadOsmViewport(['buildings', 'roads']);
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Falha na consulta Overpass.');
                } finally {
                  setBusy(false);
                }
              }}
              className="mt-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              Carregar Edificações e Vias da Tela (OSM)
            </button>
          </div>
        )}
      </div>
    </ModalShell>
  );
};

/* 2B. MODAL CONECTAR CAMADA MUNICIPAL (OPÇÃO A: SERVIÇO OFICIAL PMV | OPÇÃO B: ARQUIVO LOCAL) */
interface MunicipalConnectModalProps {
  slotLayer: GeoLayer;
  discoveredServices: Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>;
  hasStudyArea: boolean;
  customUrls?: {dadosAbertosUrl?: string; hubGeowebUrl?: string};
  onClose: () => void;
  onConnectOfficial: (params: {
    slotId: string;
    serviceId: 'DadosAbertos' | 'HubGeoweb';
    layerId: number;
    layerName: string;
    onProgress: (p: ArcGisQueryProgress) => void;
  }) => Promise<void>;
  onCancelOfficial: () => void;
  onChooseLocalFile: () => void;
}

export const MunicipalConnectModal: React.FC<MunicipalConnectModalProps> = ({
  slotLayer,
  discoveredServices,
  hasStudyArea,
  customUrls,
  onClose,
  onConnectOfficial,
  onCancelOfficial,
  onChooseLocalFile,
}) => {
  const defaultResolved = resolveMunicipalSlotOfficialSource(
    slotLayer.id,
    discoveredServices,
    customUrls,
  );

  const allDiscovered = [
    ...discoveredServices.DadosAbertos.layers,
    ...discoveredServices.HubGeoweb.layers,
  ];

  const [selectedChoice, setSelectedChoice] = useState<string>(() =>
    defaultResolved ? `${defaultResolved.serviceId}:${defaultResolved.layerId}` : '',
  );
  const [verifiedMeta, setVerifiedMeta] = useState<DiscoveredArcGisLayer | null>(null);
  const [checkingMeta, setCheckingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ArcGisQueryProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedTarget = (() => {
    if (!selectedChoice) return null;
    const [svcId, idStr] = selectedChoice.split(':');
    const layerId = Number.parseInt(idStr, 10);
    if ((svcId !== 'DadosAbertos' && svcId !== 'HubGeoweb') || !Number.isFinite(layerId)) {
      return null;
    }
    const serviceUrl =
      svcId === 'DadosAbertos'
        ? customUrls?.dadosAbertosUrl || discoveredServices.DadosAbertos.url
        : customUrls?.hubGeowebUrl || discoveredServices.HubGeoweb.url;
    const fromCatalog = allDiscovered.find(
      (l) => l.serviceId === svcId && l.layerId === layerId,
    );
    return {
      serviceId: svcId as 'DadosAbertos' | 'HubGeoweb',
      serviceUrl,
      layerId,
      layerName:
        fromCatalog?.name ??
        (defaultResolved &&
        defaultResolved.serviceId === svcId &&
        defaultResolved.layerId === layerId
          ? defaultResolved.layerName
          : `Camada ${layerId}`),
    };
  })();

  useEffect(() => {
    let cancelled = false;
    if (!parsedTarget) {
      setVerifiedMeta(null);
      setMetaError(null);
      return;
    }
    setCheckingMeta(true);
    setMetaError(null);
    void fetchArcGisLayerMetadata(
      parsedTarget.serviceUrl,
      parsedTarget.layerId,
      parsedTarget.serviceId,
    )
      .then((meta) => {
        if (!cancelled) {
          setVerifiedMeta(meta);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setVerifiedMeta(null);
          setMetaError(
            err instanceof Error
              ? err.message
              : 'Não foi possível validar os metadados da camada.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [parsedTarget?.serviceId, parsedTarget?.layerId, parsedTarget?.serviceUrl]);

  const handleConnectA = async () => {
    if (!parsedTarget) return;
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      await onConnectOfficial({
        slotId: slotLayer.id,
        serviceId: parsedTarget.serviceId,
        layerId: parsedTarget.layerId,
        layerName: verifiedMeta?.name ?? parsedTarget.layerName,
        onProgress: (p) => setProgress(p),
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Falha ao consultar o serviço oficial de Vitória.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`Conectar camada municipal: ${slotLayer.name}`} onClose={onClose}>
      <div className="space-y-4 text-xs">
        <p className="text-[11px] text-slate-600 dark:text-slate-300">
          Escolha como deseja alimentar a camada <strong>{slotLayer.name}</strong> da estrutura municipal de Vitória (ES):
        </p>

        {/* OPÇÃO A: CONECTAR AO SERVIÇO OFICIAL DA PREFEITURA */}
        <div className="space-y-3 rounded-lg border border-teal-600/40 bg-teal-50/40 p-3.5 dark:border-teal-500/40 dark:bg-teal-950/20">
          <div className="flex items-start gap-2.5">
            <Landmark className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900 dark:text-white">
                A) Conectar ao Serviço Oficial da Prefeitura de Vitória
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                Consulta direta via ArcGIS REST (DadosAbertos / HubGeoweb), sem necessidade de baixar arquivos manualmente.
              </p>
            </div>
          </div>

          {!defaultResolved && (
            <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              Não há camada padrão específica para "{slotLayer.name}" nos serviços Opendata de Vitória. Você pode selecionar outra camada descoberta abaixo ou importar um arquivo local na opção B.
            </div>
          )}

          {defaultResolved?.note && (
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              {defaultResolved.note}
            </div>
          )}

          {parsedTarget && (
            <div className="space-y-1 rounded border border-slate-200 bg-white p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-100">
                  {verifiedMeta?.name ?? parsedTarget.layerName}
                </span>
                <span className="font-mono-tabular text-[10px] text-teal-700 dark:text-teal-400">
                  {parsedTarget.serviceId} · ID {parsedTarget.layerId}
                </span>
              </div>
              <div className="font-mono-tabular text-[10px] text-slate-500 break-all">
                {parsedTarget.serviceUrl}/{parsedTarget.layerId}
              </div>
              <div className="font-mono-tabular text-[10px] text-slate-600 dark:text-slate-300">
                {checkingMeta ? (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Validando metadados da camada...
                  </span>
                ) : verifiedMeta ? (
                  <>
                    Metadados validados · Geometria: {verifiedMeta.geometryType} · CRS:{' '}
                    {verifiedMeta.spatialReferenceWkid
                      ? `EPSG:${verifiedMeta.spatialReferenceWkid} → 4326`
                      : 'EPSG:4326'}{' '}
                    · Limite/pág: {verifiedMeta.maxRecordCount}
                  </>
                ) : metaError ? (
                  <span className="text-red-600 dark:text-red-400">{metaError}</span>
                ) : (
                  'Aguardando validação...'
                )}
              </div>
              <div className="text-[10px] text-slate-500">
                {hasStudyArea
                  ? 'Escopo da consulta: interseção prioritária e recorte geométrico exato pela Área de Estudo delimitada.'
                  : 'Escopo da consulta: extensão atual visível no mapa (delimite uma Área de Estudo para recorte por perímetro).'}
              </div>
            </div>
          )}

          {allDiscovered.length > 0 && (
            <label className="block space-y-1 text-[11px]">
              <span className="text-slate-600 dark:text-slate-300">
                Camada oficial selecionada (catálogo descoberto):
              </span>
              <select
                value={selectedChoice}
                disabled={busy}
                onChange={(e) => setSelectedChoice(e.target.value)}
                className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
              >
                {!defaultResolved && <option value="">Selecione uma camada oficial...</option>}
                {discoveredServices.DadosAbertos.layers.map((l) => (
                  <option key={`DadosAbertos:${l.layerId}`} value={`DadosAbertos:${l.layerId}`}>
                    DadosAbertos · ID {l.layerId} — {l.name}
                  </option>
                ))}
                {discoveredServices.HubGeoweb.layers.map((l) => (
                  <option key={`HubGeoweb:${l.layerId}`} value={`HubGeoweb:${l.layerId}`}>
                    HubGeoweb · ID {l.layerId} — {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {busy && (
            <div className="space-y-1 rounded border border-teal-200 bg-white p-2 text-[11px] dark:border-teal-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="font-medium text-teal-800 dark:text-teal-300">
                  {progress
                    ? `Carregando ${progress.layerName}...`
                    : 'Consultando serviço oficial da Prefeitura...'}
                </span>
                <span className="font-mono-tabular text-[10px] text-slate-600 dark:text-slate-300">
                  {progress
                    ? `${progress.fetchedCount}${progress.totalCount !== null ? ` / ${progress.totalCount}` : ''} · pág. ${progress.page}`
                    : 'Iniciando...'}
                </span>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || !parsedTarget}
              onClick={handleConnectA}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-600 disabled:opacity-50 whitespace-nowrap"
            >
              <Globe className="h-3.5 w-3.5 shrink-0" />
              <span>
                {busy
                  ? 'Carregando feições oficiais...'
                  : 'Conectar ao Serviço Oficial da Prefeitura'}
              </span>
            </button>
            {busy && (
              <button
                type="button"
                onClick={onCancelOfficial}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                Cancelar
              </button>
            )}
          </div>
        </div>

        {/* OPÇÃO B: IMPORTAR ARQUIVO DO COMPUTADOR */}
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/40">
          <div className="flex items-start gap-2.5">
            <FileUp className="mt-0.5 h-4 w-4 shrink-0 text-slate-600 dark:text-slate-300" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900 dark:text-white">
                B) Importar Arquivo do Computador
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Alternativa manual caso você possua um arquivo local GeoJSON, KML, KMZ ou GPX para esta camada.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onChooseLocalFile}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
          >
            Importar arquivo do computador
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

/* 3. MODAL EXPORTAR */
interface ExportModalProps {
  projectName: string;
  layers: GeoLayer[];
  hasStudyAreaAnalysis: boolean;
  onClose: () => void;
  onExportPng: (title: string, includeHeader: boolean) => void;
  onExportGeoJson: (layerId: string) => void;
  onExportCsv: (layerId: string) => void;
  onExportProject: () => void;
  onExportAnalysisCsv: () => void;
  onExportClippedGeoJson: () => void;
  onExportAnalysisSvg: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  projectName,
  layers,
  hasStudyAreaAnalysis,
  onClose,
  onExportPng,
  onExportGeoJson,
  onExportCsv,
  onExportProject,
  onExportAnalysisCsv,
  onExportClippedGeoJson,
  onExportAnalysisSvg,
}) => {
  const vectorLayers = layers.filter((l) => l.kind !== 'wms' && l.data.features.length > 0);
  const [selectedLayerId, setSelectedLayerId] = useState(vectorLayers[0]?.id ?? '');
  const [pngTitle, setPngTitle] = useState(projectName);
  const [includeHeader, setIncludeHeader] = useState(true);

  return (
    <ModalShell title="Exportar Dados e Mapa" onClose={onClose}>
      <div className="space-y-5 text-xs">
        {/* Exportação da Análise Espacial da Área (Fase 2A) */}
        <div className="space-y-2 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="font-semibold text-slate-900 dark:text-white">
            Análise da Área Delimitada (CSV, GeoJSON Recortado e SVG Vetorial)
          </div>
          {!hasStudyAreaAnalysis ? (
            <p className="text-slate-500">
              Delimite uma Área de Estudo (círculo, retângulo ou polígono) para liberar o recorte espacial e os diagramas vetoriais.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onExportAnalysisCsv}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                Baixar CSV das Estatísticas
              </button>
              <button
                type="button"
                onClick={onExportClippedGeoJson}
                className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 dark:bg-slate-700"
              >
                Baixar GeoJSON Recortado
              </button>
              <button
                type="button"
                onClick={onExportAnalysisSvg}
                className="rounded-md bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-600"
              >
                Baixar SVG Vetorial (Diagrama + Gráficos)
              </button>
            </div>
          )}
        </div>

        {/* Exportação PNG */}
        <div className="space-y-2 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="font-semibold text-slate-900 dark:text-white">
            Imagem do Mapa (PNG)
          </div>
          <input
            type="text"
            value={pngTitle}
            onChange={(e) => setPngTitle(e.target.value)}
            placeholder="Título da prancha..."
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={includeHeader}
              onChange={(e) => setIncludeHeader(e.target.checked)}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>Incluir cabeçalho técnico, data, escala aproximada e créditos</span>
          </label>
          <button
            type="button"
            onClick={() => {
              onExportPng(pngTitle, includeHeader);
              onClose();
            }}
            className="rounded-md bg-teal-700 px-3.5 py-1.5 font-medium text-white hover:bg-teal-600"
          >
            Baixar PNG do Mapa
          </button>
        </div>

        {/* Exportação Vetorial e Tabular */}
        <div className="space-y-2 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="font-semibold text-slate-900 dark:text-white">
            Camada Vetorial Individual (GeoJSON) e Tabela (CSV)
          </div>
          {vectorLayers.length === 0 ? (
            <p className="text-slate-500">
              Nenhuma camada vetorial com feições carregadas no momento. Desenhe ou importe dados primeiro.
            </p>
          ) : (
            <>
              <select
                value={selectedLayerId}
                onChange={(e) => setSelectedLayerId(e.target.value)}
                className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                {vectorLayers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.data.features.length} feições)
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onExportGeoJson(selectedLayerId)}
                  className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 dark:bg-slate-700"
                >
                  Baixar GeoJSON
                </button>
                <button
                  type="button"
                  onClick={() => onExportCsv(selectedLayerId)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  Baixar CSV (Atributos + Métricas)
                </button>
              </div>
            </>
          )}
        </div>

        {/* Exportação de Projeto */}
        <div className="space-y-2">
          <div className="font-semibold text-slate-900 dark:text-white">
            Arquivo de Projeto GeoVix (.geovix.json)
          </div>
          <p className="text-[11px] text-slate-500">
            Salva todas as camadas, estilos, filtros e posição da câmera em um arquivo JSON portátil (compatível com projetos .geoarch.json anteriores).
          </p>
          <button
            type="button"
            onClick={onExportProject}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            Baixar Projeto (.geovix.json)
          </button>
        </div>

        <div className="rounded bg-slate-50 p-2.5 text-[11px] text-slate-500 dark:bg-slate-800/50">
          Relatórios A4 em PDF e modelos 3D GLB/glTF estão planejados para as próximas fases.
        </div>
      </div>
    </ModalShell>
  );
};

/* 4. MODAL CONFIGURAÇÕES */
interface SettingsModalProps {
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({settings, onUpdate, onClose}) => {
  const [statusCheck, setStatusCheck] = useState<ValhallaAvailabilityStatus | null>(null);
  const [checkingValhalla, setCheckingValhalla] = useState(false);

  const valhallaConfig = resolveValhallaConfig(undefined, settings.valhallaOverride);

  const handleCheckValhalla = async () => {
    setCheckingValhalla(true);
    try {
      const res = await checkValhallaAvailability(valhallaConfig);
      setStatusCheck(res);
    } finally {
      setCheckingValhalla(false);
    }
  };

  const updateValhallaOverride = (
    partial: Partial<NonNullable<AppSettings['valhallaOverride']>>,
  ) => {
    setStatusCheck(null);
    onUpdate({
      valhallaOverride: {
        ...(settings.valhallaOverride ?? {}),
        ...partial,
      },
    });
  };

  return (
    <ModalShell title="Configurações da Plataforma" onClose={onClose}>
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Sistema de Referência de Exibição
            </span>
            <select
              value={settings.crs}
              onChange={(e) => onUpdate({crs: e.target.value as CoordinateSystem})}
              className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="EPSG:4326">WGS 84 Geográfico (EPSG:4326)</option>
              <option value="EPSG:31984">SIRGAS 2000 / UTM Zona 24S (EPSG:31984)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Tema da Interface
            </span>
            <select
              value={settings.theme}
              onChange={(e) => onUpdate({theme: e.target.value as 'light' | 'dark'})}
              className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="light">Claro (Estúdio Cartográfico)</option>
              <option value="dark">Escuro</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Mapa Base Padrão
            </span>
            <select
              value={settings.basemapId}
              onChange={(e) => onUpdate({basemapId: e.target.value})}
              className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              {OPEN_BASEMAPS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              <option value="custom">URL XYZ Personalizada</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Pé-direito padrão para estimativa 3D (m)
            </span>
            <input
              type="number"
              min={2.2}
              max={6.0}
              step={0.1}
              value={settings.defaultFloorHeight}
              onChange={(e) =>
                onUpdate({defaultFloorHeight: Number.parseFloat(e.target.value) || 3.0})
              }
              className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
        </div>

        {/* Motor Híbrido Valhalla — Isócronas de Caminhada */}
        <div className="border-t border-slate-200 pt-3 space-y-2.5 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              Motor de Isócronas Valhalla (Híbrido: FOSSGIS / Institucional PMV)
            </div>
            <button
              type="button"
              onClick={() => {
                setStatusCheck(null);
                onUpdate({valhallaOverride: undefined});
              }}
              className="text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
            >
              Usar padrão (.env)
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            Em produção institucional, configure <span className="font-mono-tabular">VITE_VALHALLA_ENV</span> e{' '}
            <span className="font-mono-tabular">VITE_VALHALLA_URL</span> via variáveis de ambiente. Documentação:{' '}
            <span className="font-mono-tabular">{VALHALLA_DOCS_URL}</span>.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-400">Ambiente ativo</span>
              <select
                value={settings.valhallaOverride?.environment ?? valhallaConfig.environment}
                onChange={(e) =>
                  updateValhallaOverride({
                    environment: e.target.value as ValhallaEnvironment,
                  })
                }
                className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="development">Ambiente 1 · Desenvolvimento (FOSSGIS)</option>
                <option value="production">Ambiente 2 · Produção Institucional (PMV)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-600 dark:text-slate-400">
                URL Institucional PMV (VITE_VALHALLA_URL)
              </span>
              <input
                type="url"
                value={settings.valhallaOverride?.institutionalUrl ?? valhallaConfig.institutionalUrl}
                onChange={(e) => updateValhallaOverride({institutionalUrl: e.target.value})}
                placeholder="https://valhalla.vitoria.es.gov.br"
                className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={valhallaConfig.allowPublicFallback}
              disabled={valhallaConfig.environment === 'development'}
              onChange={(e) => updateValhallaOverride({allowPublicFallback: e.target.checked})}
              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 disabled:opacity-40"
            />
            <span>
              Permitir fallback explícito para FOSSGIS em produção (desativado por padrão por política institucional)
            </span>
          </label>

          <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800 dark:text-slate-100">
                {valhallaConfig.sourceEngineLabel}
              </span>
              <button
                type="button"
                disabled={checkingValhalla}
                onClick={handleCheckValhalla}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
              >
                {checkingValhalla ? 'Verificando...' : 'Verificar /status'}
              </button>
            </div>
            <div className="font-mono-tabular text-[10px] text-slate-500 break-all">
              Endpoint: {valhallaConfig.endpointUrl || 'Não configurado'} · Timeout:{' '}
              {Math.round(valhallaConfig.timeoutMs / 1000)}s
            </div>
            {valhallaConfig.configError && (
              <div className="text-[11px] text-red-600 dark:text-red-400">
                {valhallaConfig.configError}
              </div>
            )}
            {statusCheck && (
              <div
                className={`rounded border px-2 py-1.5 text-[11px] ${
                  statusCheck.ok
                    ? 'border-teal-200 bg-teal-50 text-teal-900 dark:border-teal-800 dark:bg-teal-950/30 dark:text-teal-200'
                    : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'
                }`}
              >
                {statusCheck.message}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-slate-200 pt-3 space-y-2.5 dark:border-slate-800">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            Endpoints de Serviços Abertos (substituíveis por instâncias próprias)
          </div>

          <label className="block space-y-1">
            <span className="text-slate-600 dark:text-slate-400">Overpass API (OpenStreetMap)</span>
            <input
              type="url"
              value={settings.overpassEndpoint}
              onChange={(e) => onUpdate({overpassEndpoint: e.target.value})}
              className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-slate-600 dark:text-slate-400">Nominatim (Geocodificação)</span>
            <input
              type="url"
              value={settings.nominatimEndpoint}
              onChange={(e) => onUpdate({nominatimEndpoint: e.target.value})}
              className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-slate-600 dark:text-slate-400">
              Endpoint DEM Padrão (Tiles XYZ Terrarium / MDT)
            </span>
            <input
              type="url"
              value={settings.elevationEndpoint}
              onChange={(e) => onUpdate({elevationEndpoint: e.target.value})}
              className="w-full rounded border border-slate-200 px-2.5 py-1.5 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
        </div>
      </div>
    </ModalShell>
  );
};

/* 5. MODAL AJUDA */
export const HelpModal: React.FC<{onClose: () => void}> = ({onClose}) => (
  <ModalShell title="Ajuda e Guia Rápido — GeoVix" onClose={onClose}>
    <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
      <div>
        <h3 className="font-semibold text-slate-900 dark:text-white">Sobre a Plataforma</h3>
        <p className="mt-1">
          O <strong>GeoVix</strong> é uma plataforma web open source (licença MIT) voltada à análise geoespacial, planejamento urbano, arquitetura, modelagem 3D e análise ambiental, construída sobre MapLibre GL JS, Turf.js, Proj4, serviços oficiais da Prefeitura de Vitória e OpenStreetMap.
        </p>
      </div>

      <div>
        <h3 className="font-semibold text-slate-900 dark:text-white">Fluxo Recomendado na Fase 1</h3>
        <ol className="mt-1 list-decimal space-y-1 pl-4">
          <li>Use a barra de busca superior esquerda do mapa para navegar a qualquer endereço ou mantenha o foco inicial em Vitória (ES).</li>
          <li>Na aba <strong>Desenho</strong>, desenhe um polígono/retângulo e clique em <strong>CARREGAR DADOS DA ÁREA</strong> para baixar edificações, vias, áreas verdes ou hidrografia reais do OpenStreetMap.</li>
          <li>Alternativamente, clique em <strong>Importar</strong> para carregar arquivos locais GeoJSON, KML, KMZ ou GPX, ou conecte URLs WMS/WFS/ArcGIS na aba <strong>Fontes</strong>.</li>
          <li>Alterne para <strong>3D</strong> no topo para visualizar extrusões reais onde houver altura ou número de pavimentos cadastrado.</li>
          <li>Clique em qualquer feição para inspecionar atributos, calcular área/perímetro, criar buffers ou exportá-la.</li>
        </ol>
      </div>

      <div>
        <h3 className="font-semibold text-slate-900 dark:text-white">Atalhos e Controles</h3>
        <ul className="mt-1 space-y-1 font-mono-tabular text-[11px]">
          <li>• Botão direito + arrastar ou Ctrl + arrastar: inclinar e rotacionar câmera 3D</li>
          <li>• Duplo-clique ou Enter: concluir desenho de polígono, linha ou medição</li>
          <li>• Esc: cancelar desenho atual e retornar ao modo Seleção</li>
        </ul>
      </div>
    </div>
  </ModalShell>
);
