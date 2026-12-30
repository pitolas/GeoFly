import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Layers,
  Mountain,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  Exploded3DSettings,
  ExplodedDiscConfig,
  Terrain3DSettings,
  TerrainMeshGridData,
} from '../../types/geoarch';
import {computeDiscTargetY} from '../../utils/explodedCoordinates';

interface ExplodedLayerPanelProps {
  discs: ExplodedDiscConfig[];
  settings: Exploded3DSettings;
  selectedDiscId: string | null;
  onSelectDisc: (discId: string | null) => void;
  onUpdateDisc: (discId: string, patch: Partial<ExplodedDiscConfig>) => void;
  onMoveDiscOrder: (discId: string, direction: 'up' | 'down') => void;
  onResetAllOffsets: () => void;
  terrainSettings?: Terrain3DSettings;
  terrainMeshData?: TerrainMeshGridData | null;
  terrainLoading?: boolean;
  terrainProgressPct?: number;
  terrainError?: string | null;
  onUpdateTerrainSettings?: (patch: Partial<Terrain3DSettings>) => void;
  onToggleIsolateTerrain?: () => void;
  onCancelTerrainLoad?: () => void;
  onRetryTerrainLoad?: () => void;
  onUpdateSettings?: (patch: Partial<Exploded3DSettings>) => void;
  onEnableTechnicalMode?: () => void;
  isTechnicalMode?: boolean;
}

export const ExplodedLayerPanel: React.FC<ExplodedLayerPanelProps> = ({
  discs,
  settings,
  selectedDiscId,
  onSelectDisc,
  onUpdateDisc,
  onMoveDiscOrder,
  onResetAllOffsets,
  terrainSettings,
  terrainMeshData = null,
  terrainLoading = false,
  terrainProgressPct = 0,
  terrainError = null,
  onUpdateTerrainSettings,
  onToggleIsolateTerrain,
  onCancelTerrainLoad,
  onRetryTerrainLoad,
  onUpdateSettings,
  onEnableTechnicalMode,
  isTechnicalMode = false,
}) => {
  const activeVolumetryMode = settings.buildingVolumetryMode ?? 'absolute-cotamds';
  const hasTerrainMesh = Boolean(
    terrainMeshData &&
      terrainMeshData.triangles.length > 0 &&
      terrainSettings?.explodedTerrainVisible !== false,
  );
  const sceneRefElevM =
    typeof terrainMeshData?.referenceElevationMeters === 'number' &&
    Number.isFinite(terrainMeshData.referenceElevationMeters)
      ? terrainMeshData.referenceElevationMeters
      : null;
  // Exibe da camada superior (maior order) até a base inferior (order 0)
  const displayOrder = [...discs].sort((a, b) => b.order - a.order);
  const loadedCount = discs.filter((d) => d.hasData).length;
  const visibleCount = discs.filter((d) => d.hasData && d.visible).length;

  return (
    <div
      aria-label="CAMADAS 3D"
      className="flex flex-1 min-h-0 flex-col bg-white text-slate-800 dark:bg-slate-900 dark:text-slate-100"
    >
      {/* Cabeçalho do Painel */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <div>
            <h2 className="text-xs font-bold tracking-wider uppercase text-slate-900 dark:text-white">
              CAMADAS 3D
            </h2>
            <p className="font-mono-tabular text-[10px] text-slate-500 dark:text-slate-400">
              {visibleCount} visíveis · {loadedCount}/{discs.length} com dados
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onResetAllOffsets}
          title="Zerar deslocamentos verticais individuais"
          className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Zerar offsets</span>
        </button>
      </div>

      {/* Lista de Discos */}
      <div className="gis-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
        {displayOrder.map((disc, idx) => {
          const isSelected = selectedDiscId === disc.id;
          const flatOrExplodedY = computeDiscTargetY(disc, discs, settings);
          const isDrapedAligned =
            Boolean(settings.alignLayersToTerrain) &&
            hasTerrainMesh &&
            !settings.isExploded &&
            !settings.isolateTerrainOnly;
          const effectiveY = isDrapedAligned
            ? (terrainSettings?.explodedTerrainOffsetY ?? 0) + disc.offsetY
            : flatOrExplodedY;
          const isTop = idx === 0;
          const isBottom = idx === displayOrder.length - 1;

          return (
            <div
              key={disc.id}
              data-testid={`exploded-disc-row-${disc.id}`}
              className={`p-3 transition-colors ${
                isSelected
                  ? 'bg-teal-50/70 dark:bg-teal-950/30'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              {/* Linha Principal do Disco */}
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  disabled={!disc.hasData}
                  aria-label={`${disc.visible ? 'Ocultar' : 'Exibir'} ${disc.label}`}
                  onClick={() => onUpdateDisc(disc.id, {visible: !disc.visible})}
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                    !disc.hasData
                      ? 'cursor-not-allowed border-slate-200 text-slate-300 dark:border-slate-800 dark:text-slate-700'
                      : disc.visible
                        ? 'border-teal-600 bg-teal-50 text-teal-700 dark:border-teal-500 dark:bg-teal-950/50 dark:text-teal-300'
                        : 'border-slate-300 text-slate-400 hover:text-slate-600 dark:border-slate-700 dark:text-slate-500'
                  }`}
                >
                  {disc.visible && disc.hasData ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onSelectDisc(isSelected ? null : disc.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-xs border border-slate-300 dark:border-slate-600"
                        style={{backgroundColor: disc.color}}
                      />
                      <span className="truncate">{disc.label}</span>
                    </span>
                    <span
                      className={`font-mono-tabular text-[10px] font-medium shrink-0 ${
                        disc.hasData
                          ? 'text-teal-700 dark:text-teal-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {disc.hasData ? `${disc.featureCount} feições` : 'Sem dados'}
                    </span>
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {disc.sourceLabel}
                      {disc.isUserLayer ? ' · Camada do usuário' : ''}
                    </span>
                    {disc.hasData && (
                      <span className="font-mono-tabular shrink-0 text-slate-600 dark:text-slate-300">
                        {isDrapedAligned && Math.abs(effectiveY) < 0.05
                          ? 'Alinhado ao MDT'
                          : `Y: ${effectiveY.toFixed(1)} m`}
                      </span>
                    )}
                  </div>
                </button>

                {/* Reordenação na pilha */}
                <div className="flex flex-col gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={isTop}
                    aria-label={`Subir ${disc.label} na pilha`}
                    title="Subir na pilha"
                    onClick={() => onMoveDiscOrder(disc.id, 'up')}
                    className="rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={isBottom}
                    aria-label={`Descer ${disc.label} na pilha`}
                    title="Descer na pilha"
                    onClick={() => onMoveDiscOrder(disc.id, 'down')}
                    className="rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Modo comparativo de posicionamento altimétrico + avisos cotaMDS */}
              {disc.hasData && disc.domain === 'buildings' && (
                <div className="mt-1.5 space-y-1.5 text-[10px] leading-snug">
                  {onUpdateSettings && (
                    <div
                      data-testid="exploded-volumetry-mode-toggle"
                      className="rounded border border-slate-200 bg-slate-50/80 p-1.5 dark:border-slate-700 dark:bg-slate-950/50"
                    >
                      <div className="flex items-center justify-between gap-1 text-[9.5px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        <span>Posicionamento altimétrico (cotaMDS)</span>
                        {sceneRefElevM !== null && (
                          <span className="font-mono-tabular text-teal-700 dark:text-teal-400">
                            Ref. {sceneRefElevM.toFixed(1)} m
                          </span>
                        )}
                      </div>
                      <div className="mt-1 grid grid-cols-1 gap-1">
                        <button
                          type="button"
                          aria-pressed={activeVolumetryMode === 'absolute-cotamds'}
                          onClick={() =>
                            onUpdateSettings({buildingVolumetryMode: 'absolute-cotamds'})
                          }
                          className={`rounded border px-2 py-1 text-left text-[10px] font-medium transition-colors ${
                            activeVolumetryMode === 'absolute-cotamds'
                              ? 'border-teal-600 bg-teal-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          Modo A · Topo por cotaMDS absoluta (preferencial)
                        </button>
                        <button
                          type="button"
                          aria-pressed={activeVolumetryMode === 'relative-estimated'}
                          onClick={() =>
                            onUpdateSettings({buildingVolumetryMode: 'relative-estimated'})
                          }
                          className={`rounded border px-2 py-1 text-left text-[10px] font-medium transition-colors ${
                            activeVolumetryMode === 'relative-estimated'
                              ? 'border-sky-600 bg-sky-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          Modo B · Altura relativa (cotaMDS − DEM)
                        </button>
                      </div>
                      {onEnableTechnicalMode && !isTechnicalMode && (
                        <button
                          type="button"
                          onClick={onEnableTechnicalMode}
                          className="mt-1.5 w-full rounded border border-teal-500/70 bg-white px-2 py-0.5 text-[9.5px] font-semibold text-teal-800 hover:bg-teal-50 dark:border-teal-700 dark:bg-slate-900 dark:text-teal-300"
                        >
                          Ativar Análise Técnica (1,0x · sem offsets)
                        </button>
                      )}
                    </div>
                  )}

                  {(disc.cotaMdsEstimateCount ?? 0) > 0 && (
                    <p className="text-sky-700 dark:text-sky-400">
                      {disc.cotaMdsEstimateCount} edif. por cotaMDS - DEM (estimativa: referencial vertical não confirmado).
                    </p>
                  )}
                  {(disc.cotaMdsTerrainUnavailableCount ?? 0) > 0 && (
                    <p className="text-amber-700 dark:text-amber-400">
                      {disc.cotaMdsTerrainUnavailableCount} edif. com cotaMDS sem DEM válido (mantidas planas).
                    </p>
                  )}
                  {(disc.cotaMdsInvalidCount ?? 0) > 0 && (
                    <p className="text-rose-700 dark:text-rose-400">
                      {disc.cotaMdsInvalidCount} edif. com inconsistência altimétrica (altura ≤ 0, volume suprimido).
                    </p>
                  )}
                  {(disc.heightMissingCount ?? 0) > 0 && (
                    <p className="text-amber-700 dark:text-amber-400">
                      {settings.buildingsDemoExtrusion
                        ? `${disc.heightMissingCount} edif. sem altura/cotaMDS válida (extrusão demonstrativa ${settings.buildingsDemoHeightM} m).`
                        : `${disc.heightMissingCount} edif. sem dado válido de altura/cotaMDS (exibidas em planta plana).`}
                    </p>
                  )}
                </div>
              )}

              {disc.hasData && disc.domain === 'trees' && (
                <p className="mt-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                  Simbologia arbórea 3D com uso de altura/copa reais quando disponíveis.
                </p>
              )}

              {/* Propriedades detalhadas quando selecionado ou com dados */}
              {isSelected && (
                <div className="mt-2.5 space-y-2.5 border-t border-slate-200/80 pt-2.5 text-[11px] dark:border-slate-700/80">
                  {/* Cor e Contornos */}
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                      <span>Cor</span>
                      <input
                        type="color"
                        aria-label={`Cor de ${disc.label}`}
                        value={disc.color}
                        onChange={(e) => onUpdateDisc(disc.id, {color: e.target.value})}
                        className="h-6 w-9 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-slate-600"
                      />
                    </label>

                    <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={disc.showOutlines}
                        onChange={(e) =>
                          onUpdateDisc(disc.id, {showOutlines: e.target.checked})
                        }
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                      <span>Contornos</span>
                    </label>
                  </div>

                  {/* Transparência */}
                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <span>Opacidade do disco</span>
                      <span className="font-mono-tabular font-medium">
                        {Math.round(disc.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label={`Opacidade de ${disc.label}`}
                      min={10}
                      max={100}
                      step={5}
                      value={Math.round(disc.opacity * 100)}
                      onChange={(e) =>
                        onUpdateDisc(disc.id, {opacity: Number(e.target.value) / 100})
                      }
                      className="w-full accent-teal-600"
                    />
                  </label>

                  {/* Deslocamento vertical individual */}
                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <span>Deslocamento vertical individual</span>
                      <span className="font-mono-tabular font-medium">
                        {disc.offsetY >= 0 ? `+${disc.offsetY}` : disc.offsetY} m
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        aria-label={`Deslocamento vertical de ${disc.label}`}
                        min={-120}
                        max={240}
                        step={2}
                        value={disc.offsetY}
                        onChange={(e) =>
                          onUpdateDisc(disc.id, {offsetY: Number(e.target.value)})
                        }
                        className="flex-1 accent-teal-600"
                      />
                      <button
                        type="button"
                        onClick={() => onUpdateDisc(disc.id, {offsetY: 0})}
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                      >
                        0 m
                      </button>
                    </div>
                  </label>

                  {/* Largura para camadas lineares */}
                  {(disc.domain === 'roads' || disc.domain === 'water') && (
                    <label className="block space-y-1">
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                        <span>Largura da faixa (m)</span>
                        <span className="font-mono-tabular font-medium">
                          {disc.lineWidthM.toFixed(1)} m
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label={`Largura da faixa de ${disc.label}`}
                        min={1}
                        max={16}
                        step={0.5}
                        value={disc.lineWidthM}
                        onChange={(e) =>
                          onUpdateDisc(disc.id, {lineWidthM: Number(e.target.value)})
                        }
                        className="w-full accent-teal-600"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Camada base de Terreno Real (Phase 5) */}
        <div
          data-testid="exploded-terrain-row"
          className="bg-amber-50/40 p-3 dark:bg-amber-950/15"
        >
          <div className="flex items-start gap-2">
            <button
              type="button"
              aria-label={
                terrainSettings?.explodedTerrainVisible !== false
                  ? 'Ocultar TERRENO REAL'
                  : 'Exibir TERRENO REAL'
              }
              onClick={() =>
                onUpdateTerrainSettings?.({
                  explodedTerrainVisible:
                    terrainSettings?.explodedTerrainVisible === false,
                })
              }
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                terrainSettings?.explodedTerrainVisible !== false
                  ? 'border-amber-600 bg-amber-100 text-amber-800 dark:border-amber-500 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'border-slate-300 text-slate-400 hover:text-slate-600 dark:border-slate-700 dark:text-slate-500'
              }`}
            >
              {terrainSettings?.explodedTerrainVisible !== false ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                  <Mountain className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span>TERRENO REAL</span>
                </span>
                <span className="font-mono-tabular text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                  {terrainLoading
                    ? `${terrainProgressPct}%`
                    : terrainMeshData?.status === 'ok' || terrainMeshData?.status === 'partial'
                      ? `${terrainMeshData.minElevationMeters?.toFixed(1)}–${terrainMeshData.maxElevationMeters?.toFixed(1)} m`
                      : 'Indisponível'}
                </span>
              </div>

              <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                {terrainLoading ? (
                  <div className="flex items-center justify-between gap-2">
                    <span>Carregando malha DEM ({terrainProgressPct}%)...</span>
                    {onCancelTerrainLoad && (
                      <button
                        type="button"
                        onClick={onCancelTerrainLoad}
                        className="inline-flex items-center gap-0.5 rounded border border-slate-300 px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-white dark:border-slate-700 dark:text-slate-200"
                      >
                        <X className="h-2.5 w-2.5" />
                        Cancelar
                      </button>
                    )}
                  </div>
                ) : terrainMeshData && terrainMeshData.triangles.length > 0 ? (
                  <span>
                    {terrainMeshData.source.name} ({terrainMeshData.source.modelKind}) ·{' '}
                    {terrainMeshData.triangles.length} triângulos
                    {typeof terrainMeshData.referenceElevationMeters === 'number'
                      ? ` · Cota ref.: ${terrainMeshData.referenceElevationMeters.toFixed(1)} m`
                      : ''}
                  </span>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-amber-800 dark:text-amber-300">
                    <span>
                      {terrainError ||
                        'Terreno real indisponível (verifique conexão DEM).'}
                    </span>
                    {onRetryTerrainLoad && (
                      <button
                        type="button"
                        onClick={onRetryTerrainLoad}
                        className="shrink-0 rounded border border-amber-400 px-1.5 py-0.5 text-[10px] font-medium hover:bg-amber-100 dark:border-amber-700"
                      >
                        Recarregar
                      </button>
                    )}
                  </div>
                )}
              </div>

              {terrainSettings && onUpdateTerrainSettings && (
                <div className="mt-2 space-y-2 border-t border-amber-200/70 pt-2 text-[11px] dark:border-amber-900/50">
                  {onToggleIsolateTerrain && (
                    <button
                      type="button"
                      aria-pressed={Boolean(settings.isolateTerrainOnly)}
                      onClick={onToggleIsolateTerrain}
                      className={`w-full rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                        settings.isolateTerrainOnly
                          ? 'border-amber-600 bg-amber-600 text-white hover:bg-amber-500'
                          : 'border-amber-400/70 bg-white text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200'
                      }`}
                    >
                      {settings.isolateTerrainOnly
                        ? 'Mostrar todas as camadas'
                        : 'Isolar terreno'}
                    </button>
                  )}

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-slate-700 dark:text-slate-300">
                      <span>EXAGERO VERTICAL</span>
                      <span className="font-mono-tabular font-semibold">
                        {terrainSettings.explodedTerrainExaggeration.toFixed(1)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Exagero vertical do Terreno Real"
                      min={1}
                      max={5}
                      step={0.5}
                      value={terrainSettings.explodedTerrainExaggeration}
                      onChange={(e) =>
                        onUpdateTerrainSettings({
                          explodedTerrainExaggeration: Number(e.target.value),
                        })
                      }
                      className="w-full accent-amber-600"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between text-slate-700 dark:text-slate-300">
                      <span>Deslocamento vertical</span>
                      <span className="font-mono-tabular font-semibold">
                        {terrainSettings.explodedTerrainOffsetY >= 0
                          ? `+${terrainSettings.explodedTerrainOffsetY}`
                          : terrainSettings.explodedTerrainOffsetY}{' '}
                        m
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        aria-label="Deslocamento vertical de TERRENO REAL"
                        min={-120}
                        max={240}
                        step={2}
                        value={terrainSettings.explodedTerrainOffsetY}
                        onChange={(e) =>
                          onUpdateTerrainSettings({
                            explodedTerrainOffsetY: Number(e.target.value),
                          })
                        }
                        className="flex-1 accent-amber-600"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateTerrainSettings({explodedTerrainOffsetY: 0})
                        }
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-white dark:border-slate-700 dark:text-slate-300"
                      >
                        0 m
                      </button>
                    </div>
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé informativo sobre referência altimétrica */}
      <div className="border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-[10px] leading-snug text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
        Separação vertical estritamente visual. Coordenadas planas em SIRGAS 2000 UTM 24S centradas no centroide da Área de Estudo. Exagero visual não altera altitudes reais.
      </div>
    </div>
  );
};
