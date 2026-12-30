import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  FileJson,
  Layers,
  Loader2,
  X,
} from 'lucide-react';
import type {
  DemSourceConfig,
  Exploded3DSettings,
  ExplodedDiscConfig,
  Export3DFormat,
  Export3DModelMode,
  Export3DProgressState,
  Export3DResult,
  GeoLayer,
  Terrain3DSettings,
  TerrainMeshGridData,
} from '../../types/geoarch';
import {buildExplodedDiscsAndDatasets, type DiscClippedDataset, type LocalMetricFrame} from '../../utils/explodedCoordinates';
import {
  buildExportableLayersList,
  evaluateGeographicRealReadiness,
  Export3DCancelledError,
  exportSceneTo3DModel,
  triggerBlobDownload,
} from '../../utils/export3D';
import {estimateExport3DComplexity} from '../../utils/export3DMetadata';

interface Export3DDialogProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  studyFeature: Feature<Polygon | MultiPolygon>;
  layers: GeoLayer[];
  frame: LocalMetricFrame;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
  settings: Exploded3DSettings;
  terrainSettings: Terrain3DSettings;
  terrainMeshData: TerrainMeshGridData | null;
  activeDemSource: DemSourceConfig | null;
  onStatusMessage: (msg: string, error?: string | null) => void;
}

export const Export3DDialog: React.FC<Export3DDialogProps> = ({
  open,
  onClose,
  projectName,
  studyFeature,
  layers,
  frame,
  discs,
  datasetsByDiscId,
  settings,
  terrainSettings,
  terrainMeshData,
  activeDemSource,
  onStatusMessage,
}) => {
  const readiness = useMemo(
    () =>
      evaluateGeographicRealReadiness({
        terrainMeshData,
        discs,
        datasetsByDiscId,
      }),
    [terrainMeshData, discs, datasetsByDiscId],
  );

  const [format, setFormat] = useState<Export3DFormat>('glb');
  const [modelMode, setModelMode] = useState<Export3DModelMode>(() =>
    readiness.canExportGeographicReal ? 'geographic-real' : 'exploded-visual',
  );
  const [includeMaterialsAndColors, setIncludeMaterialsAndColors] = useState(true);
  const [includeGeographicMetadata, setIncludeGeographicMetadata] = useState(true);
  const [includeFeatureIds, setIncludeFeatureIds] = useState(true);
  const [clipToStudyAreaOnly, setClipToStudyAreaOnly] = useState(true);
  const [simplifyGeometry, setSimplifyGeometry] = useState(false);
  const [includeComplementaryJson, setIncludeComplementaryJson] = useState(true);

  const unclippedPreviewData = useMemo(() => {
    if (clipToStudyAreaOnly) {
      return {discs, datasetsByDiscId};
    }
    const rebuilt = buildExplodedDiscsAndDatasets(
      layers,
      studyFeature,
      discs,
      terrainMeshData,
      {clipToStudyArea: false},
    );
    return {
      discs: rebuilt.discs,
      datasetsByDiscId: rebuilt.datasetsByDiscId,
    };
  }, [clipToStudyAreaOnly, discs, datasetsByDiscId, layers, studyFeature, terrainMeshData]);

  const exportableLayers = useMemo(
    () =>
      buildExportableLayersList({
        modelMode,
        terrainMeshData,
        terrainSettings,
        discs: unclippedPreviewData.discs,
        datasetsByDiscId: unclippedPreviewData.datasetsByDiscId,
      }),
    [modelMode, terrainMeshData, terrainSettings, unclippedPreviewData],
  );

  const [selectedLayerIds, setSelectedLayerIds] = useState<string[]>(() =>
    exportableLayers.filter((l) => l.selected && !l.disabled).map((l) => l.id),
  );

  // Sincroniza seleção padrão quando o modal abre ou o modo muda
  useEffect(() => {
    if (!open) return;
    setSelectedLayerIds(
      exportableLayers.filter((l) => l.selected && !l.disabled).map((l) => l.id),
    );
  }, [open, modelMode, exportableLayers]);

  const complexity = useMemo(
    () =>
      estimateExport3DComplexity({
        selectedLayerIds,
        terrainMeshData,
        discs: unclippedPreviewData.discs,
        datasetsByDiscId: unclippedPreviewData.datasetsByDiscId,
        simplifyGeometry,
      }),
    [selectedLayerIds, terrainMeshData, unclippedPreviewData, simplifyGeometry],
  );

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<Export3DProgressState>({
    stage: 'idle',
    label: '',
    processedObjects: 0,
    totalObjects: 0,
    errorMessage: null,
  });
  const [lastResult, setLastResult] = useState<Export3DResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setIsExporting(false);
    }
  }, [open]);

  if (!open) return null;

  const isGeographicBlocked =
    modelMode === 'geographic-real' && !readiness.canExportGeographicReal;

  const toggleLayerSelection = (layerId: string) => {
    setSelectedLayerIds((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId],
    );
  };

  const handleSelectAll = () => {
    setSelectedLayerIds(
      exportableLayers.filter((l) => !l.disabled && l.hasData).map((l) => l.id),
    );
  };

  const handleClearLayers = () => {
    setSelectedLayerIds([]);
  };

  const handleCancelExport = () => {
    abortRef.current?.abort();
  };

  const handleRunExport = async () => {
    if (isExporting || isGeographicBlocked || selectedLayerIds.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setIsExporting(true);
    setLastResult(null);
    setProgress({
      stage: 'preparing',
      label: 'Preparando geometrias...',
      processedObjects: 0,
      totalObjects: Math.max(1, complexity.estimatedObjects),
      errorMessage: null,
    });

    try {
      const result = await exportSceneTo3DModel({
        projectName,
        options: {
          format,
          modelMode,
          selectedLayerIds,
          includeMaterialsAndColors,
          includeGeographicMetadata,
          includeFeatureIds,
          clipToStudyAreaOnly,
          simplifyGeometry,
          includeComplementaryJson,
        },
        studyFeature,
        layers,
        frame,
        discs,
        datasetsByDiscId,
        settings,
        terrainSettings,
        terrainMeshData,
        activeDemSource,
        signal: controller.signal,
        onProgress: setProgress,
      });

      setLastResult(result);
      triggerBlobDownload(result.primaryBlob, result.primaryFileName);
      if (format === 'glb' && result.jsonBlob && result.jsonFileName) {
        triggerBlobDownload(result.jsonBlob, result.jsonFileName);
      }

      onStatusMessage(
        `Modelo 3D exportado: ${result.primaryFileName} (${result.stats.exportedObjects} objetos, ${result.stats.exportedTriangles.toLocaleString('pt-BR')} triângulos)`,
      );
    } catch (err) {
      if (err instanceof Export3DCancelledError) {
        onStatusMessage('Exportação 3D cancelada pelo usuário');
      } else {
        const msg =
          err instanceof Error ? err.message : 'Falha na exportação do modelo 3D.';
        setProgress({
          stage: 'error',
          label: 'Falha ao exportar modelo 3D',
          processedObjects: 0,
          totalObjects: 0,
          errorMessage: msg,
        });
        onStatusMessage('Erro ao exportar modelo 3D', msg);
      }
    } finally {
      abortRef.current = null;
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-3d-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Box className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <div>
              <h2
                id="export-3d-dialog-title"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                Exportar Modelo 3D (GLB / glTF)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Processamento local no navegador · Compatível com Blender, Three.js e visualizadores glTF 2.0
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Fechar janela de exportação 3D"
            onClick={() => {
              if (isExporting) handleCancelExport();
              onClose();
            }}
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs gis-scroll">
          {/* 1. Formato */}
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              1. Formato de saída
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={format === 'glb'}
                disabled={isExporting}
                onClick={() => setFormat('glb')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  format === 'glb'
                    ? 'border-teal-600 bg-teal-50/80 text-teal-950 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-100'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60'
                }`}
              >
                <div className="font-bold">GLB binário (.glb)</div>
                <div className="mt-0.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                  Arquivo único recomendado para Blender, Three.js e gêmeos digitais.
                </div>
              </button>

              <button
                type="button"
                aria-pressed={format === 'gltf'}
                disabled={isExporting}
                onClick={() => setFormat('gltf')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  format === 'gltf'
                    ? 'border-teal-600 bg-teal-50/80 text-teal-950 dark:border-teal-500 dark:bg-teal-950/40 dark:text-teal-100'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60'
                }`}
              >
                <div className="font-bold">glTF em pacote (.zip)</div>
                <div className="mt-0.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                  Pacote com .gltf (JSON legível), buffer .bin e metadados JSON.
                </div>
              </button>
            </div>
          </div>

          {/* 2. Tipo de modelo */}
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              2. Tipo de modelo 3D
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={modelMode === 'geographic-real'}
                disabled={isExporting}
                onClick={() => setModelMode('geographic-real')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  modelMode === 'geographic-real'
                    ? 'border-emerald-600 bg-emerald-50/80 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-100'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-bold">
                  <span>Modelo geográfico real</span>
                  <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                    Preferencial
                  </span>
                </div>
                <p className="mt-1 text-[10.5px] leading-snug text-slate-600 dark:text-slate-300">
                  Posição horizontal real (EPSG:31984), escala métrica 1:1, exagero 1,0x, cotaMDS absoluta sem separações visuais artificiais nem extrusão demonstrativa.
                </p>
              </button>

              <button
                type="button"
                aria-pressed={modelMode === 'exploded-visual'}
                disabled={isExporting}
                onClick={() => setModelMode('exploded-visual')}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  modelMode === 'exploded-visual'
                    ? 'border-amber-600 bg-amber-50/80 text-amber-950 dark:border-amber-500 dark:bg-amber-950/40 dark:text-amber-100'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-bold">
                  <span>Modelo 3D Explodido</span>
                  <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                    Esquemático
                  </span>
                </div>
                <p className="mt-1 text-[10.5px] leading-snug text-slate-600 dark:text-slate-300">
                  Preserva a composição visual atual da cena explodida (separação vertical entre discos, offsets individuais, exagero do relevo e cores).
                </p>
              </button>
            </div>

            {modelMode === 'exploded-visual' && (
              <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                <div>
                  <strong>REPRESENTAÇÃO VISUAL ESQUEMÁTICA</strong> — não adequada para medições altimétricas ou análises técnicas. O arquivo e o JSON conterão essa identificação explícita.
                </div>
              </div>
            )}

            {modelMode === 'geographic-real' && readiness.warnings.length > 0 && (
              <div className="mt-2 space-y-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                {readiness.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {isGeographicBlocked && readiness.blockingReason && (
              <div className="mt-2 rounded-md border border-red-300 bg-red-50 px-2.5 py-2 text-[11px] font-medium text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                {readiness.blockingReason} Alterne para &quot;Modelo 3D Explodido&quot; ou carregue o terreno DEM / camadas com dados altimétricos válidos.
              </div>
            )}
          </div>

          {/* 3. Conteúdo (camadas) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                3. Conteúdo ({selectedLayerIds.length}/{exportableLayers.filter((l) => !l.disabled).length} selecionadas)
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleSelectAll}
                  className="font-semibold text-teal-700 hover:underline dark:text-teal-400"
                >
                  Selecionar todas
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleClearLayers}
                  className="font-medium text-slate-500 hover:underline dark:text-slate-400"
                >
                  Limpar
                </button>
              </div>
            </div>

            {exportableLayers.length === 0 ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                Nenhuma camada carregada disponível para exportação.
              </div>
            ) : (
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-800 gis-scroll">
                {exportableLayers.map((item) => {
                  const checked = selectedLayerIds.includes(item.id) && !item.disabled;
                  return (
                    <label
                      key={item.id}
                      className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 ${
                        item.disabled
                          ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-500'
                          : 'cursor-pointer border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={item.disabled || isExporting}
                        onChange={() => toggleLayerSelection(item.id)}
                        className="mt-0.5 rounded border-slate-300 text-teal-600"
                      />
                      <span
                        className="mt-1 h-2.5 w-2.5 shrink-0 rounded-xs border border-slate-300"
                        style={{backgroundColor: item.color}}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold">{item.label}</span>
                          <span className="font-mono-tabular shrink-0 text-[10.5px] text-slate-500 dark:text-slate-400">
                            {item.isTerrain
                              ? `${item.featureCount.toLocaleString('pt-BR')} triângulos`
                              : `${item.featureCount.toLocaleString('pt-BR')} feições`}
                          </span>
                        </div>
                        {item.disabledReason && (
                          <div className="mt-0.5 text-[10px] text-amber-700 dark:text-amber-400">
                            {item.disabledReason}
                          </div>
                        )}
                        {!item.disabled && item.warningNote && (
                          <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                            {item.warningNote}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4. Opções adicionais */}
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              4. Opções adicionais e georreferenciamento
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={includeMaterialsAndColors}
                  disabled={isExporting}
                  onChange={(e) => setIncludeMaterialsAndColors(e.target.checked)}
                />
                <span>Incluir materiais e cores</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={includeGeographicMetadata}
                  disabled={isExporting}
                  onChange={(e) => setIncludeGeographicMetadata(e.target.checked)}
                />
                <span>Incluir metadados geográficos (extras)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={includeFeatureIds}
                  disabled={isExporting}
                  onChange={(e) => setIncludeFeatureIds(e.target.checked)}
                />
                <span>Incluir identificadores (OBJECTID)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={clipToStudyAreaOnly}
                  disabled={isExporting}
                  onChange={(e) => setClipToStudyAreaOnly(e.target.checked)}
                />
                <span>Exportar somente a Área de Estudo</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={simplifyGeometry}
                  disabled={isExporting}
                  onChange={(e) => setSimplifyGeometry(e.target.checked)}
                />
                <span>Simplificar geometria (reduzir peso)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-1.5 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={includeComplementaryJson}
                  disabled={isExporting}
                  onChange={(e) => setIncludeComplementaryJson(e.target.checked)}
                />
                <span>Incluir JSON de georreferenciamento</span>
              </label>
            </div>
          </div>

          {/* 5. Estimativa de complexidade e aviso técnico */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <Layers className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                <span>Estimativa da exportação</span>
              </div>
              <div className="font-mono-tabular">
                ~{complexity.estimatedObjects.toLocaleString('pt-BR')} objetos · ~
                {complexity.estimatedTriangles.toLocaleString('pt-BR')} triângulos
              </div>
            </div>
            <p className="mt-1 text-[10.5px] leading-snug text-slate-600 dark:text-slate-400">
              Arquivos GLB/glTF não são georreferenciados nativamente. Origem local ({frame.originUtm.easting.toFixed(1)} E, {frame.originUtm.northing.toFixed(1)} N — SIRGAS 2000 / UTM 24S, eixo +X Leste, +Y Elevação, -Z Norte) e fórmulas de conversão são gravadas em <code className="font-mono">extras</code> e no JSON complementar.
            </p>
            {complexity.heavyMemoryWarning && complexity.warningMessage && (
              <div className="mt-1.5 flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[10.5px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{complexity.warningMessage}</span>
              </div>
            )}
          </div>

          {/* 6. Progresso ou Resultado */}
          {progress.stage !== 'idle' && (
            <div
              className={`rounded-lg border p-2.5 text-[11px] ${
                progress.stage === 'error'
                  ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200'
                  : progress.stage === 'ready'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100'
                    : 'border-teal-300 bg-teal-50 text-teal-950 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-semibold">
                <div className="flex items-center gap-1.5">
                  {isExporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : progress.stage === 'ready' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  ) : progress.stage === 'error' ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-red-700 dark:text-red-400" />
                  ) : null}
                  <span>{progress.label}</span>
                </div>
                {progress.totalObjects > 0 && (
                  <span className="font-mono-tabular text-[10.5px]">
                    Objetos processados: {progress.processedObjects}/{progress.totalObjects}
                  </span>
                )}
              </div>

              {progress.errorMessage && (
                <p className="mt-1 text-[10.5px]">{progress.errorMessage}</p>
              )}

              {lastResult && progress.stage === 'ready' && (
                <div className="mt-2 space-y-1.5 border-t border-emerald-200 pt-2 text-[10.5px] dark:border-emerald-800/70">
                  <div>
                    Arquivo gerado: <strong>{lastResult.primaryFileName}</strong> ·{' '}
                    {lastResult.stats.exportedObjects} objetos ·{' '}
                    {lastResult.stats.exportedTriangles.toLocaleString('pt-BR')} triângulos ·{' '}
                    {lastResult.stats.durationMs} ms
                  </div>
                  {lastResult.stats.omittedFeatures > 0 && (
                    <div className="text-amber-800 dark:text-amber-300">
                      {lastResult.stats.omittedFeatures} edificação(ões) sem volumetria válida omitida(s) e documentada(s) no JSON.
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(lastResult.primaryBlob, lastResult.primaryFileName)
                      }
                      className="inline-flex items-center gap-1 rounded border border-emerald-600 bg-white px-2 py-1 text-[10.5px] font-semibold text-emerald-900 hover:bg-emerald-100 dark:bg-slate-900 dark:text-emerald-200"
                    >
                      <Download className="h-3 w-3" />
                      <span>Baixar {lastResult.primaryFileName}</span>
                    </button>
                    {lastResult.jsonBlob && lastResult.jsonFileName && (
                      <button
                        type="button"
                        onClick={() =>
                          triggerBlobDownload(lastResult.jsonBlob!, lastResult.jsonFileName!)
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <FileJson className="h-3 w-3" />
                        <span>Baixar JSON de georreferenciamento</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
            SIRGAS 2000 / UTM 24S (EPSG:31984) · Unidades em metros
          </div>
          <div className="flex items-center gap-2">
            {isExporting ? (
              <button
                type="button"
                onClick={handleCancelExport}
                className="rounded-md border border-red-400 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 dark:border-red-700 dark:bg-red-950/50 dark:text-red-200"
              >
                Cancelar exportação
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Fechar
              </button>
            )}

            <button
              type="button"
              disabled={isExporting || isGeographicBlocked || selectedLayerIds.length === 0}
              onClick={handleRunExport}
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isExporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{format === 'glb' ? 'Gerar e baixar GLB' : 'Gerar e baixar glTF (.zip)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
