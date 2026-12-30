import React from 'react';
import {
  AlertTriangle,
  Compass,
  Download,
  FileCode2,
  FileSpreadsheet,
  Image as ImageIcon,
  Info,
  Layers,
  Moon,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sun,
  Sunrise,
  Sunset,
} from 'lucide-react';
import {SOLAR_TIMEZONE_OPTIONS} from '../constants/basemaps';
import type {
  DemSourceConfig,
  SolarAnalysisSettings,
  SolarBuildingShadowStats,
  SolarExplodedMode,
  SolarPositionInfo,
  SolarPreparedMetrics,
  SolarReferencePoint,
  SolarShadowDiagnostics,
  SolarShadowQuality,
  SolarTerrainSurfaceMode,
  ViewMode,
} from '../types/geoarch';
import {formatMinutesToHHMM} from '../utils/solarAnalysis';

interface SolarAnalysisPanelProps {
  solarSettings: SolarAnalysisSettings;
  solarPosition: SolarPositionInfo;
  referencePoint: SolarReferencePoint;
  buildingStats: SolarBuildingShadowStats;
  preparedMetrics: SolarPreparedMetrics;
  activeDemSource: DemSourceConfig | null;
  viewMode: ViewMode;
  shadowDiagnostics?: SolarShadowDiagnostics | null;
  explodedVerticalSeparationActive?: boolean;
  onUpdateSolarSettings: (patch: Partial<SolarAnalysisSettings>) => void;
  onActivateSolar: () => void;
  onDeactivateSolar: () => void;
  onSelectExplodedSolarMode?: (mode: SolarExplodedMode) => void;
  onExportPng: () => void;
  onExportCsv: () => void;
  onExportSvg: () => void;
}

export const SolarAnalysisPanel: React.FC<SolarAnalysisPanelProps> = ({
  solarSettings,
  solarPosition,
  referencePoint,
  buildingStats,
  preparedMetrics,
  activeDemSource,
  viewMode,
  shadowDiagnostics = null,
  explodedVerticalSeparationActive = false,
  onUpdateSolarSettings,
  onActivateSolar,
  onDeactivateSolar,
  onSelectExplodedSolarMode,
  onExportPng,
  onExportCsv,
  onExportSvg,
}) => {
  const surfaceMode: SolarTerrainSurfaceMode =
    solarSettings.terrainSurfaceMode ?? 'solid';
  const terrainOpacity = solarSettings.terrainOpacity ?? 1;
  const showTerrainWireframe = Boolean(solarSettings.showTerrainWireframe);
  const sunIntensity = solarSettings.sunIntensity ?? 2.6;
  const ambientIntensity = solarSettings.ambientIntensity ?? 0.24;
  const shadowQuality: SolarShadowQuality = solarSettings.shadowQuality ?? 'high';
  const showMapLibreCastShadows = solarSettings.showMapLibreCastShadows !== false;
  const timeInputValue = formatMinutesToHHMM(solarSettings.timeMinutes);
  const isExplodedView = viewMode === '3D-EXPLODED';
  const isExplodedPresentation =
    isExplodedView && solarSettings.explodedSolarMode === 'exploded-presentation';

  const handleTimeInputChange = (val: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(val);
    if (!m) return;
    const hh = Number.parseInt(m[1], 10);
    const mm = Number.parseInt(m[2], 10);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
    onUpdateSolarSettings({
      timeMinutes: Math.max(0, Math.min(1439, hh * 60 + mm)),
      animating: false,
    });
  };

  const handleStepMinutes = (delta: number) => {
    const next = (((solarSettings.timeMinutes + delta) % 1440) + 1440) % 1440;
    onUpdateSolarSettings({timeMinutes: next, animating: false});
  };

  const handleResetTime = () => {
    onUpdateSolarSettings({
      dateStr: '2026-12-21',
      timeMinutes: 600,
      animating: false,
      animationDirection: 1,
    });
  };

  return (
    <div
      data-testid="solar-analysis-panel"
      className="flex flex-col gap-3.5 text-xs text-slate-700 dark:text-slate-200"
    >
      {/* Cabeçalho e Ativação */}
      <section className="space-y-2.5 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sun className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-white">
              SOL E SOMBRAS
            </h3>
          </div>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              solarSettings.enabled
                ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
            }`}
          >
            {solarSettings.enabled ? 'Ativa' : 'Inativa'}
          </span>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          Simulação astronômica de trajetória aparente do Sol, direção solar e sombras 3D sobre terreno real (DEM/MDT) e edificações com altura conhecida.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onActivateSolar}
            className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
              solarSettings.enabled
                ? 'bg-amber-600 text-white hover:bg-amber-500'
                : 'bg-teal-700 text-white hover:bg-teal-600'
            }`}
          >
            ATIVAR ANÁLISE SOLAR
          </button>
          <button
            type="button"
            onClick={onDeactivateSolar}
            disabled={!solarSettings.enabled}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            DESATIVAR ANÁLISE SOLAR
          </button>
        </div>
      </section>

      {/* Modos do 3D Explodido: Análise Geográfica vs Apresentação Explodida */}
      <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          <Layers className="h-3.5 w-3.5 text-teal-600" />
          <span>Modo da Cena 3D</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (onSelectExplodedSolarMode) {
                onSelectExplodedSolarMode('geographic');
              } else {
                onUpdateSolarSettings({explodedSolarMode: 'geographic'});
              }
            }}
            className={`rounded-md border px-2 py-1.5 text-[10px] font-semibold transition-colors ${
              solarSettings.explodedSolarMode === 'geographic'
                ? 'border-teal-600 bg-teal-50 text-teal-900 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-200'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            ANÁLISE GEOGRÁFICA
          </button>
          <button
            type="button"
            onClick={() => {
              if (onSelectExplodedSolarMode) {
                onSelectExplodedSolarMode('exploded-presentation');
              } else {
                onUpdateSolarSettings({explodedSolarMode: 'exploded-presentation'});
              }
            }}
            className={`rounded-md border px-2 py-1.5 text-[10px] font-semibold transition-colors ${
              solarSettings.explodedSolarMode === 'exploded-presentation'
                ? 'border-amber-600 bg-amber-50 text-amber-950 dark:border-amber-500 dark:bg-amber-950/60 dark:text-amber-200'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            APRESENTAÇÃO EXPLODIDA
          </button>
        </div>

        {isExplodedPresentation || explodedVerticalSeparationActive ? (
          <div
            role="alert"
            className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-[10.5px] leading-snug text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Visualização não geográfica:</strong> discos com separação vertical ativa exibem iluminação apenas ilustrativa. Cálculos técnicos de exposição solar ficam bloqueados até retornar ao modo <strong>ANÁLISE GEOGRÁFICA</strong>.
            </span>
          </div>
        ) : (
          <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
            Modo geográfico: camadas e edificações posicionadas na elevação real do terreno (sem separação vertical entre discos).
          </p>
        )}

        {!isExplodedView && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-2 text-[10.5px] leading-snug text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
            {viewMode === '3D' ? (
              <>
                No mapa <strong>MapLibre 3D</strong>, a direção solar atualiza o sombreamento cartográfico (<em>hillshade</em>) e a luz direcional das extrusões. Sombras projetadas em tempo real sobre o relevo e edifícios ocorrem no visualizador <strong>3D EXPLODIDO</strong> (Three.js).
              </>
            ) : (
              <>
                Em vista <strong>2D</strong>, os parâmetros astronômicos permanecem sincronizados; alterne para <strong>3D</strong> (iluminação cartográfica) ou <strong>3D EXPLODIDO</strong> (sombras reais sobre terreno e edificações).
              </>
            )}
          </div>
        )}
      </section>

      {/* Data, Horário e Fuso Horário */}
      <section className="space-y-2.5 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Data
            </span>
            <input
              type="date"
              aria-label="Data da simulação solar"
              value={solarSettings.dateStr}
              onChange={(e) =>
                onUpdateSolarSettings({
                  dateStr: e.target.value || '2026-12-21',
                  animating: false,
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Horário local
            </span>
            <input
              type="time"
              aria-label="Horário local da simulação solar"
              value={timeInputValue}
              onChange={(e) => handleTimeInputChange(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Fuso horário do local
          </span>
          <select
            aria-label="Fuso horário da simulação solar"
            value={solarSettings.timeZone}
            onChange={(e) =>
              onUpdateSolarSettings({timeZone: e.target.value, animating: false})
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {SOLAR_TIMEZONE_OPTIONS.map((tz) => (
              <option key={tz.id} value={tz.id}>
                {tz.label}
              </option>
            ))}
          </select>
        </label>

        {/* Controle de hora com slider */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-600 dark:text-slate-300">
              Controle de hora (slider)
            </span>
            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
              {timeInputValue}
            </span>
          </div>
          <input
            type="range"
            aria-label="Slider de horário solar"
            min={0}
            max={1435}
            step={5}
            value={solarSettings.timeMinutes}
            onChange={(e) =>
              onUpdateSolarSettings({
                timeMinutes: Number.parseInt(e.target.value, 10),
                animating: false,
              })
            }
            className="w-full accent-amber-600"
          />
          <div className="flex flex-wrap gap-1 pt-0.5">
            {solarPosition.sunriseMinutes !== null && (
              <button
                type="button"
                onClick={() =>
                  onUpdateSolarSettings({
                    timeMinutes: solarPosition.sunriseMinutes!,
                    animating: false,
                  })
                }
                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
              >
                Nascer ({solarPosition.sunriseTimeStr})
              </button>
            )}
            {[
              {label: '09:00', min: 540},
              {label: '12:00', min: 720},
              {label: '15:00', min: 900},
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => onUpdateSolarSettings({timeMinutes: p.min, animating: false})}
                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-tabular text-[10px] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
              >
                {p.label}
              </button>
            ))}
            {solarPosition.sunsetMinutes !== null && (
              <button
                type="button"
                onClick={() =>
                  onUpdateSolarSettings({
                    timeMinutes: solarPosition.sunsetMinutes!,
                    animating: false,
                  })
                }
                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
              >
                Pôr ({solarPosition.sunsetTimeStr})
              </button>
            )}
          </div>
        </div>

        {/* Animação temporal */}
        <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800/40">
          <div className="flex items-center justify-between gap-1.5">
            {!solarSettings.animating ? (
              <button
                type="button"
                onClick={() =>
                  onUpdateSolarSettings({
                    enabled: true,
                    animating: true,
                  })
                }
                className="flex flex-1 items-center justify-center gap-1 rounded bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-500"
              >
                <Play className="h-3 w-3" />
                <span>ANIMAR DIA</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onUpdateSolarSettings({animating: false})}
                className="flex flex-1 items-center justify-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 dark:bg-slate-200 dark:text-slate-900"
              >
                <Pause className="h-3 w-3" />
                <span>PAUSAR</span>
              </button>
            )}

            <button
              type="button"
              title="Retroceder 30 minutos"
              aria-label="Retroceder 30 minutos"
              onClick={() => handleStepMinutes(-30)}
              className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <SkipBack className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Avançar 30 minutos"
              aria-label="Avançar 30 minutos"
              onClick={() => handleStepMinutes(30)}
              className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <SkipForward className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Reiniciar data e hora padrão"
              aria-label="Reiniciar horário solar"
              onClick={handleResetTime}
              className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[10.5px]">
            <label className="flex items-center justify-between gap-1">
              <span className="text-slate-600 dark:text-slate-300">Velocidade:</span>
              <select
                aria-label="Velocidade da animação solar"
                value={solarSettings.animationSpeedMinPerSec}
                onChange={(e) =>
                  onUpdateSolarSettings({
                    animationSpeedMinPerSec: Number.parseInt(e.target.value, 10),
                  })
                }
                className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono-tabular text-[10px] dark:border-slate-700 dark:bg-slate-800"
              >
                <option value={15}>15 min/s</option>
                <option value={30}>30 min/s</option>
                <option value={60}>60 min/s</option>
                <option value={120}>120 min/s</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-1">
              <span className="text-slate-600 dark:text-slate-300">Sentido:</span>
              <select
                aria-label="Sentido da animação solar"
                value={solarSettings.animationDirection}
                onChange={(e) =>
                  onUpdateSolarSettings({
                    animationDirection: e.target.value === '-1' ? -1 : 1,
                  })
                }
                className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="1">Avançar</option>
                <option value="-1">Retroceder</option>
              </select>
            </label>
          </div>
        </div>
      </section>

      {/* Camadas Visuais da Cena Solar */}
      <section className="space-y-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          Camadas de Visualização e Iluminação
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <input
              type="checkbox"
              checked={solarSettings.showTrajectory}
              onChange={(e) => onUpdateSolarSettings({showTrajectory: e.target.checked})}
              className="accent-amber-600"
            />
            <span>Trajetória solar</span>
          </label>
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <input
              type="checkbox"
              checked={solarSettings.showSunDirection}
              onChange={(e) => onUpdateSolarSettings({showSunDirection: e.target.checked})}
              className="accent-amber-600"
            />
            <span>Direção do Sol</span>
          </label>
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <input
              type="checkbox"
              checked={solarSettings.showShadows}
              onChange={(e) => onUpdateSolarSettings({showShadows: e.target.checked})}
              className="accent-amber-600"
            />
            <span>Sombras 3D</span>
          </label>
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <input
              type="checkbox"
              checked={solarSettings.showAmbientLight}
              onChange={(e) => onUpdateSolarSettings({showAmbientLight: e.target.checked})}
              className="accent-amber-600"
            />
            <span>Ilum. ambiente</span>
          </label>
        </div>
      </section>

      {/* Superfície do Terreno, Luzes e ShadowMap */}
      <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          Superfície do Terreno e Iluminação Real
        </div>

        <div className="grid grid-cols-3 gap-1">
          {(
            [
              {id: 'solid', label: 'Sólido'},
              {id: 'solid-wireframe', label: 'Malha visível'},
              {id: 'transparent', label: 'Transparente'},
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                if (opt.id === 'solid') {
                  onUpdateSolarSettings({
                    terrainSurfaceMode: 'solid',
                    showTerrainWireframe: false,
                    terrainOpacity: 1,
                  });
                } else if (opt.id === 'solid-wireframe') {
                  onUpdateSolarSettings({
                    terrainSurfaceMode: 'solid-wireframe',
                    showTerrainWireframe: true,
                    terrainOpacity: 1,
                  });
                } else {
                  onUpdateSolarSettings({
                    terrainSurfaceMode: 'transparent',
                    terrainOpacity: terrainOpacity >= 0.99 ? 0.55 : terrainOpacity,
                  });
                }
              }}
              className={`rounded border px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                surfaceMode === opt.id
                  ? 'border-teal-600 bg-teal-50 text-teal-900 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-200'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <input
              type="checkbox"
              checked={showTerrainWireframe}
              onChange={(e) => {
                const checked = e.target.checked;
                onUpdateSolarSettings({
                  showTerrainWireframe: checked,
                  terrainSurfaceMode:
                    surfaceMode === 'transparent'
                      ? 'transparent'
                      : checked
                        ? 'solid-wireframe'
                        : 'solid',
                });
              }}
              className="accent-amber-600"
            />
            <span>Exibir malha (wireframe)</span>
          </label>
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <input
              type="checkbox"
              checked={showMapLibreCastShadows}
              onChange={(e) =>
                onUpdateSolarSettings({showMapLibreCastShadows: e.target.checked})
              }
              className="accent-amber-600"
            />
            <span>Máscara DEM MapLibre</span>
          </label>
        </div>

        {surfaceMode === 'transparent' && (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-slate-600 dark:text-slate-300">
                Opacidade do terreno
              </span>
              <span className="font-mono-tabular font-semibold">
                {Math.round(terrainOpacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Opacidade do terreno na análise solar"
              min={0.15}
              max={1}
              step={0.05}
              value={terrainOpacity}
              onChange={(e) =>
                onUpdateSolarSettings({
                  terrainOpacity: Number.parseFloat(e.target.value),
                })
              }
              className="w-full accent-teal-600"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-slate-600 dark:text-slate-300">Luz solar</span>
              <span className="font-mono-tabular font-semibold">
                {sunIntensity.toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              aria-label="Intensidade da luz solar direta"
              min={0.2}
              max={5}
              step={0.1}
              value={sunIntensity}
              onChange={(e) =>
                onUpdateSolarSettings({
                  sunIntensity: Number.parseFloat(e.target.value),
                })
              }
              className="w-full accent-amber-600"
            />
          </div>

          <div className="space-y-0.5">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-slate-600 dark:text-slate-300">Luz ambiente</span>
              <span className="font-mono-tabular font-semibold">
                {solarSettings.showAmbientLight ? ambientIntensity.toFixed(2) : '0.00'}
              </span>
            </div>
            <input
              type="range"
              aria-label="Intensidade da luz ambiente"
              min={0}
              max={1}
              step={0.02}
              disabled={!solarSettings.showAmbientLight}
              value={ambientIntensity}
              onChange={(e) =>
                onUpdateSolarSettings({
                  ambientIntensity: Number.parseFloat(e.target.value),
                })
              }
              className="w-full accent-slate-600 disabled:opacity-40"
            />
          </div>
        </div>

        <label className="flex items-center justify-between gap-2 text-[10.5px]">
          <span className="text-slate-600 dark:text-slate-300">
            Qualidade das sombras (3D):
          </span>
          <select
            aria-label="Qualidade do shadow map"
            value={shadowQuality}
            onChange={(e) =>
              onUpdateSolarSettings({
                shadowQuality: e.target.value as SolarShadowQuality,
              })
            }
            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10.5px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="low">Baixa (1024px)</option>
            <option value="medium">Média (2048px)</option>
            <option value="high">Alta (4096px)</option>
          </select>
        </label>
      </section>

      {/* Painel de Indicadores Astronômicos */}
      <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
            <Compass className="h-3.5 w-3.5 text-amber-600" />
            <span>Indicadores Astronômicos</span>
          </div>
          {solarPosition.isAboveHorizon ? (
            <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <Sun className="h-3 w-3" />
              <span>Dia</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
              <Moon className="h-3 w-3" />
              <span>Abaixo do horizonte</span>
            </span>
          )}
        </div>

        {!solarPosition.isAboveHorizon && (
          <div className="rounded border border-slate-300 bg-slate-100 p-2 text-[10.5px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            Sol abaixo do horizonte ({solarPosition.altitudeDeg.toFixed(1)}°): luz solar direta desligada e sem projeção de sombras.
          </div>
        )}

        <div className="grid grid-cols-2 gap-y-1.5 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
          <span className="text-slate-600 dark:text-slate-400">Azimute (Norte):</span>
          <span
            data-testid="solar-azimuth-value"
            className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-white"
          >
            {solarPosition.azimuthNorthDeg.toFixed(1)}° ({solarPosition.azimuthCardinal})
          </span>

          <span className="text-slate-600 dark:text-slate-400">Altura solar:</span>
          <span
            data-testid="solar-altitude-value"
            className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-white"
          >
            {solarPosition.altitudeDeg.toFixed(1)}°
          </span>

          <span className="flex items-center gap-1 text-slate-600 dark:text-slate-400">
            <Sunrise className="h-3 w-3 text-amber-600" />
            <span>Nascer do Sol:</span>
          </span>
          <span
            data-testid="solar-sunrise-value"
            className="text-right font-mono-tabular font-medium"
          >
            {solarPosition.sunriseTimeStr ?? 'N/A'}
          </span>

          <span className="flex items-center gap-1 text-slate-600 dark:text-slate-400">
            <Sunset className="h-3 w-3 text-orange-600" />
            <span>Pôr do Sol:</span>
          </span>
          <span
            data-testid="solar-sunset-value"
            className="text-right font-mono-tabular font-medium"
          >
            {solarPosition.sunsetTimeStr ?? 'N/A'}
          </span>

          <span className="text-slate-600 dark:text-slate-400">Duração do dia:</span>
          <span className="text-right font-mono-tabular font-medium">
            {solarPosition.dayDurationStr ?? 'N/A'}
          </span>

          <span className="text-slate-600 dark:text-slate-400">Data e hora local:</span>
          <span className="text-right font-mono-tabular text-[10.5px]">
            {solarPosition.localDateStr} · {solarPosition.localTimeStr}
          </span>

          <span className="text-slate-600 dark:text-slate-400">Fuso horário:</span>
          <span className="text-right font-mono-tabular text-[10.5px]">
            {solarPosition.timeZone}
          </span>
        </div>

        {/* Referência espacial, terreno e edificações */}
        <div className="space-y-1.5 rounded-md border border-slate-200 bg-white p-2 text-[10.5px] dark:border-slate-700 dark:bg-slate-900">
          <div>
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Referência geográfica:
            </span>{' '}
            <span className="font-mono-tabular">
              {referencePoint.lat.toFixed(5)}°, {referencePoint.lng.toFixed(5)}°
            </span>{' '}
            <span className="text-slate-500">({referencePoint.label})</span>
          </div>
          <div>
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Fonte altimétrica:
            </span>{' '}
            <span>
              {activeDemSource
                ? `${activeDemSource.name} (${activeDemSource.modelKind}, ~${activeDemSource.nominalResolutionMeters} m)`
                : 'Nenhuma fonte DEM/MDT ativa (superfície plana)'}
            </span>
          </div>
          <div
            data-testid="solar-buildings-audit"
            className={`rounded p-1.5 ${
              buildingStats.totalBuildings > 0 && !buildingStats.hasSufficientHeights
                ? 'border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                : 'bg-slate-50 text-slate-600 dark:bg-slate-800/50 dark:text-slate-300'
            }`}
          >
            <div className="font-semibold">
              Edificações e alturas ({buildingStats.withReliableHeight}/{buildingStats.totalBuildings}):
            </div>
            <p className="mt-0.5 leading-snug">{buildingStats.note}</p>
            <p className="mt-0.5 text-[10px] opacity-80">{buildingStats.futureReadinessNote}</p>
          </div>
        </div>
      </section>

      {/* Diagnóstico de Sombras em Tempo Real */}
      {shadowDiagnostics && (
        <section
          data-testid="solar-shadow-diagnostics"
          className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
              Diagnóstico de Sombras
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                shadowDiagnostics.shadowMapEnabled ||
                shadowDiagnostics.mapLibreDemShadowOverlayActive
                  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {shadowDiagnostics.engine === 'threejs-exploded'
                ? 'Three.js ShadowMap'
                : 'MapLibre + DEM'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-y-1 rounded-md border border-slate-200 bg-slate-50 p-2 text-[10.5px] dark:border-slate-700 dark:bg-slate-800/40">
            <span className="text-slate-600 dark:text-slate-400">Motor ativo:</span>
            <span className="text-right font-medium text-slate-900 dark:text-white">
              {shadowDiagnostics.engineLabel}
            </span>

            <span className="text-slate-600 dark:text-slate-400">Luz solar direta:</span>
            <span className="text-right font-mono-tabular">
              {shadowDiagnostics.solarLightActive
                ? `Ativa (${shadowDiagnostics.directionalIntensity.toFixed(2)})`
                : shadowDiagnostics.isAboveHorizon
                  ? 'Inativa'
                  : 'Desligada (abaixo do horizonte)'}
            </span>

            <span className="text-slate-600 dark:text-slate-400">Direção (Three.js):</span>
            <span className="text-right font-mono-tabular text-[10px]">
              {shadowDiagnostics.lightDirectionSummary}
            </span>

            <span className="text-slate-600 dark:text-slate-400">Shadow map:</span>
            <span className="text-right font-mono-tabular">
              {shadowDiagnostics.shadowMapEnabled && shadowDiagnostics.shadowMapResolution
                ? `${shadowDiagnostics.shadowMapTypeLabel} (${shadowDiagnostics.shadowMapResolution}px)`
                : shadowDiagnostics.shadowMapTypeLabel}
            </span>

            <span className="text-slate-600 dark:text-slate-400">Terreno projeta/recebe:</span>
            <span className="text-right font-medium">
              {shadowDiagnostics.engine === 'threejs-exploded'
                ? `${shadowDiagnostics.terrainCastingShadows ? 'Projeta' : 'Não projeta'} / ${shadowDiagnostics.terrainReceivingShadows ? 'Recebe' : 'Não recebe'}`
                : shadowDiagnostics.mapLibreDemShadowOverlayActive
                  ? 'Máscara DEM sobre relevo'
                  : 'Apenas hillshade'}
            </span>

            <span className="text-slate-600 dark:text-slate-400">Superfície / Exagero:</span>
            <span className="text-right font-mono-tabular">
              {shadowDiagnostics.terrainSurfaceMode === 'solid'
                ? 'Sólido'
                : shadowDiagnostics.terrainSurfaceMode === 'solid-wireframe'
                  ? 'Malha visível'
                  : `Transp. ${Math.round(shadowDiagnostics.terrainOpacity * 100)}%`}{' '}
              · {shadowDiagnostics.terrainExaggeration.toFixed(1)}x
            </span>

            <span className="text-slate-600 dark:text-slate-400">Área sombreada (DEM):</span>
            <span
              data-testid="solar-shaded-area-pct"
              className="text-right font-mono-tabular font-semibold text-slate-900 dark:text-white"
            >
              {shadowDiagnostics.shadedAreaPct !== null
                ? `${shadowDiagnostics.shadedAreaPct.toFixed(1)}%`
                : 'Requer malha DEM ativa'}
            </span>
          </div>

          {shadowDiagnostics.webglErrors.length > 0 && (
            <div className="rounded border border-red-300 bg-red-50 p-1.5 text-[10px] text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200">
              Erros WebGL detectados: {shadowDiagnostics.webglErrors.join('; ')}
            </div>
          )}

          <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
            {shadowDiagnostics.honestNote}
          </p>
        </section>
      )}

      {/* Estrutura preparada e limitações honestas */}
      <section className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          <Info className="h-3.5 w-3.5 text-teal-600" />
          <span>Indicadores Preparados e Metodologia</span>
        </div>

        <div className="space-y-1 text-[10.5px]">
          <div className="flex items-center justify-between rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <span>{preparedMetrics.insolationHours.label}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Em preparação
            </span>
          </div>
          <div className="flex items-center justify-between rounded border border-slate-200 px-2 py-1 dark:border-slate-700">
            <span>{preparedMetrics.shadedAreaPct.label}</span>
            {shadowDiagnostics && shadowDiagnostics.shadedAreaPct !== null ? (
              <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono-tabular text-[9.5px] font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                {shadowDiagnostics.shadedAreaPct.toFixed(1)}% (DEM)
              </span>
            ) : (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Em preparação
              </span>
            )}
          </div>
          <div className="rounded border border-slate-200 bg-slate-50 p-1.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
            <strong>{preparedMetrics.solarRadiationKwhM2.label}:</strong> {preparedMetrics.solarRadiationKwhM2.note}
          </div>
        </div>

        <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
          Cálculo astronômico via biblioteca open source <strong>SunCalc</strong> (azimute horário a partir do Norte e elevação solar geodésica), integrado ao DEM/MDT ativo no referencial métrico local SIRGAS 2000 UTM 24S (+X Leste, +Y Elevação, -Z Norte).
        </p>
      </section>

      {/* Exportações */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          <Download className="h-3.5 w-3.5 text-teal-600" />
          <span>Exportar Análise Solar</span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={onExportPng}
            className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ImageIcon className="h-3 w-3 shrink-0" />
            <span>PNG</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FileSpreadsheet className="h-3 w-3 shrink-0" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={onExportSvg}
            className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FileCode2 className="h-3 w-3 shrink-0" />
            <span>SVG</span>
          </button>
        </div>
      </section>
    </div>
  );
};
