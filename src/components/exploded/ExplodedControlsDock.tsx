import React from 'react';
import {
  Box,
  Camera,
  Compass,
  Crosshair,
  Eraser,
  Layers,
  Moon,
  Mountain,
  MousePointerClick,
  RotateCcw,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type {
  Exploded3DSettings,
  ExplodedCameraPreset,
  ExplodedToolMode,
} from '../../types/geoarch';

interface ExplodedControlsDockProps {
  settings: Exploded3DSettings;
  toolMode: ExplodedToolMode;
  selectedFeatureCount: number;
  hasMissingBuildingHeights: boolean;
  isTechnicalMode?: boolean;
  onUpdateSettings: (patch: Partial<Exploded3DSettings>) => void;
  onEnableTechnicalMode?: () => void;
  onToggleIdentifyMode: () => void;
  onClearSelection: () => void;
  onExplode: () => void;
  onStack: () => void;
  onCameraPreset: (preset: ExplodedCameraPreset) => void;
  onExportPng: () => void;
  onOpenExport3D?: () => void;
}

const CAMERA_PRESETS: Array<{id: ExplodedCameraPreset; label: string}> = [
  {id: 'top', label: 'Superior'},
  {id: 'front', label: 'Frontal'},
  {id: 'side', label: 'Lateral'},
  {id: 'isometric', label: 'Isométrica'},
];

export const ExplodedControlsDock: React.FC<ExplodedControlsDockProps> = ({
  settings,
  toolMode,
  selectedFeatureCount,
  hasMissingBuildingHeights,
  isTechnicalMode = false,
  onUpdateSettings,
  onEnableTechnicalMode,
  onToggleIdentifyMode,
  onClearSelection,
  onExplode,
  onStack,
  onCameraPreset,
  onExportPng,
  onOpenExport3D,
}) => {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
      {/* Grupo 1: Explodir / Empilhar, Alinhamento ao Terreno, Identificar e Separação Vertical */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onExplode}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-bold tracking-wide transition-colors ${
              settings.isExploded
                ? 'bg-teal-700 text-white hover:bg-teal-600'
                : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>EXPLODIR CAMADAS</span>
          </button>

          <button
            type="button"
            onClick={onStack}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-bold tracking-wide transition-colors ${
              !settings.isExploded
                ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <Box className="h-3.5 w-3.5" />
            <span>EMPILHAR CAMADAS</span>
          </button>
        </div>

        {/* Ferramentas de Alinhamento e Isolamento do Terreno Real */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={Boolean(settings.alignLayersToTerrain && !settings.isolateTerrainOnly)}
            title="Projeta e acomoda edificações, lotes, vias, árvores e equipamentos diretamente sobre o relevo do Terreno Real na mesma origem métrica UTM 24S"
            onClick={() =>
              onUpdateSettings({
                alignLayersToTerrain: !settings.alignLayersToTerrain,
                isolateTerrainOnly: false,
              })
            }
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-bold tracking-wide transition-colors ${
              settings.alignLayersToTerrain && !settings.isolateTerrainOnly
                ? 'bg-emerald-700 text-white ring-2 ring-emerald-300 hover:bg-emerald-600'
                : 'border border-emerald-600/50 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-200 dark:hover:bg-emerald-950/60'
            }`}
          >
            <Mountain className="h-3.5 w-3.5" />
            <span>ALINHAR CAMADAS AO TERRENO</span>
          </button>

          {onEnableTechnicalMode && (
            <button
              type="button"
              aria-pressed={isTechnicalMode}
              title="Ativa o Modo Análise Técnica: exagero vertical 1,0x, deslocamentos artificiais zerados, camadas alinhadas ao terreno real e sem extrusão demonstrativa"
              onClick={onEnableTechnicalMode}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-bold tracking-wide transition-colors ${
                isTechnicalMode
                  ? 'bg-teal-800 text-white ring-2 ring-teal-300 hover:bg-teal-700'
                  : 'border border-teal-600/50 bg-teal-50/70 text-teal-900 hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/30 dark:text-teal-200 dark:hover:bg-teal-950/60'
              }`}
            >
              <span>ANÁLISE TÉCNICA (1:1)</span>
            </button>
          )}

          <button
            type="button"
            aria-pressed={Boolean(settings.isolateTerrainOnly)}
            title="Exibe apenas a malha do Terreno Real recortada pela Área de Estudo, ocultando temporariamente os demais discos"
            onClick={() =>
              onUpdateSettings({
                isolateTerrainOnly: !settings.isolateTerrainOnly,
              })
            }
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-bold tracking-wide transition-colors ${
              settings.isolateTerrainOnly
                ? 'bg-amber-700 text-white ring-2 ring-amber-300 hover:bg-amber-600'
                : 'border border-amber-500/60 bg-amber-50/60 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200 dark:hover:bg-amber-950/60'
            }`}
          >
            <Mountain className="h-3.5 w-3.5" />
            <span>ISOLAR TERRENO</span>
          </button>
        </div>

        {/* Ferramenta de Identificação de Feições 3D */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={toolMode === 'identify'}
            title="Clique sobre qualquer feição nos discos 3D para consultar seus atributos originais (Ctrl + clique para seleção múltipla)"
            onClick={onToggleIdentifyMode}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-bold tracking-wide transition-colors ${
              toolMode === 'identify'
                ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-300 hover:bg-amber-400'
                : 'border border-amber-400/70 bg-amber-50/70 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200 dark:hover:bg-amber-950/60'
            }`}
          >
            <MousePointerClick className="h-3.5 w-3.5" />
            <span>IDENTIFICAR FEIÇÃO</span>
          </button>

          {selectedFeatureCount > 0 && (
            <button
              type="button"
              onClick={onClearSelection}
              title="Limpar seleção e destaque visual"
              className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Eraser className="h-3.5 w-3.5" />
              <span>LIMPAR SELEÇÃO ({selectedFeatureCount})</span>
            </button>
          )}
        </div>

        <label className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800/70">
          <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
            Separação:
          </span>
          <input
            type="range"
            aria-label="Separação vertical global"
            min={0}
            max={200}
            step={2}
            value={settings.globalSeparation}
            onChange={(e) =>
              onUpdateSettings({
                globalSeparation: Number(e.target.value),
                isExploded: Number(e.target.value) > 0,
              })
            }
            className="w-24 accent-teal-600"
          />
          <span className="font-mono-tabular w-11 text-right text-[11px] font-semibold text-slate-800 dark:text-slate-100">
            {settings.globalSeparation} m
          </span>
        </label>
      </div>

      {/* Grupo 2: Câmera, Presets e Projeção */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          role="group"
          aria-label="Tipo de projeção da câmera 3D"
          className="flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
        >
          <button
            type="button"
            onClick={() => onUpdateSettings({projectionMode: 'perspective'})}
            className={`rounded px-2 py-1 text-[11px] font-medium ${
              settings.projectionMode === 'perspective'
                ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            Perspectiva
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({projectionMode: 'orthographic'})}
            className={`rounded px-2 py-1 text-[11px] font-medium ${
              settings.projectionMode === 'orthographic'
                ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            Ortográfica
          </button>
        </div>

        <div className="flex items-center gap-0.5 rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800/70">
          {CAMERA_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onCameraPreset(p.id)}
              className="rounded px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-white hover:text-teal-700 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              {p.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onCameraPreset('center')}
          title="Centralizar e enquadrar todos os discos da Área de Estudo"
          className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Crosshair className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Centralizar</span>
        </button>

        <button
          type="button"
          onClick={() => onCameraPreset('reset')}
          title="Restaurar câmera padrão"
          className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Restaurar</span>
        </button>
      </div>

      {/* Grupo 3: Opções Visuais, Extrusão Demonstrativa e Exportação */}
      <div className="flex flex-wrap items-center gap-1.5">
        {hasMissingBuildingHeights && (
          <label
            title="Ativa extrusão padronizada apenas para visualização demonstrativa de edificações sem atributo real de altura"
            className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${
              settings.buildingsDemoExtrusion
                ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <input
              type="checkbox"
              checked={settings.buildingsDemoExtrusion}
              onChange={(e) =>
                onUpdateSettings({buildingsDemoExtrusion: e.target.checked})
              }
              className="rounded border-slate-300 text-amber-600"
            />
            <span>Modo demonstrativo de extrusão</span>
          </label>
        )}

        <button
          type="button"
          onClick={() => onUpdateSettings({showAxes: !settings.showAxes})}
          title="Alternar eixos X/Y/Z e indicador de Norte"
          className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
            settings.showAxes
              ? 'border-teal-600/40 bg-teal-50 text-teal-800 dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-300'
              : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
          }`}
        >
          <Compass className="h-3.5 w-3.5" />
          <span className="hidden 2xl:inline">Eixos / Norte</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdateSettings({
              backgroundTheme: settings.backgroundTheme === 'light' ? 'dark' : 'light',
            })
          }
          title="Alternar fundo claro/escuro da cena 3D"
          className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {settings.backgroundTheme === 'light' ? (
            <Moon className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5" />
          )}
          <span className="hidden 2xl:inline">
            {settings.backgroundTheme === 'light' ? 'Fundo Escuro' : 'Fundo Claro'}
          </span>
        </button>

        <button
          type="button"
          onClick={onExportPng}
          className="flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 dark:bg-teal-700 dark:hover:bg-teal-600"
        >
          <Camera className="h-3.5 w-3.5" />
          <span>Exportar PNG</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport3D}
          disabled={!onOpenExport3D}
          title="Exportar modelo 3D em formato GLB binário ou glTF (.zip) com georreferenciamento recuperável em UTM 24S"
          className="flex items-center gap-1 rounded-md border border-teal-600 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-teal-500 dark:bg-teal-950/50 dark:text-teal-200 dark:hover:bg-teal-900/60"
        >
          <Box className="h-3.5 w-3.5" />
          <span>Exportar GLB</span>
        </button>
      </div>
    </div>
  );
};
