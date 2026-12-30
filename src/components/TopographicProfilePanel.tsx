import React, {useMemo, useRef, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Crosshair,
  Database,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mountain,
  RefreshCw,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  CoordinateSystem,
  DemEncoding,
  DemSourceConfig,
  DemSourcePriorityMode,
  ElevationSample,
  Terrain3DSettings,
  TerrainDiagnosticsState,
  ToolMode,
  TopographicProfileResult,
  TopographicProfileSample,
} from '../types/geoarch';
import {
  AWS_TERRARIUM_TILE_URL,
  buildTerrariumPreparationReport,
  validateDemTileTemplate,
} from '../services/elevationDem';
import {formatCoordinates} from '../utils/crs';
import {findNearestProfileSample} from '../utils/topographicProfile';

interface TopographicProfilePanelProps {
  terrainSettings: Terrain3DSettings;
  activeDemSource: DemSourceConfig | null;
  terrainDiagnostics?: TerrainDiagnosticsState | null;
  toolMode: ToolMode;
  crs: CoordinateSystem;
  elevationSample: ElevationSample | null;
  profile: TopographicProfileResult | null;
  profileLoading: boolean;
  profileProgressPct: number;
  profileError: string | null;
  profileSampleIntervalMeters: number;
  profileHoverSample: TopographicProfileSample | null;
  profileSelectedSample: TopographicProfileSample | null;
  onUpdateTerrainSettings: (patch: Partial<Terrain3DSettings>) => void;
  onActivateTerrain3D: () => void;
  onDeactivateTerrain3D: () => void;
  onFocusFonteGrande?: () => void;
  onStartElevationQuery: () => void;
  onQueryElevationGlobalFallback?: (lng: number, lat: number) => void;
  onStartDrawProfile: () => void;
  onRemoveProfile: () => void;
  onChangeSampleInterval: (meters: number) => void;
  onRecalculateProfile: () => void;
  onHoverProfileSample: (sample: TopographicProfileSample | null) => void;
  onSelectProfileSample: (sample: TopographicProfileSample | null) => void;
  onExportCsv: () => void;
  onExportGeoJson: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  onExportReport: () => void;
  diagnostics3dSlot?: React.ReactNode;
}

export const TopographicProfilePanel: React.FC<TopographicProfilePanelProps> = ({
  terrainSettings,
  activeDemSource,
  terrainDiagnostics = null,
  toolMode,
  crs,
  elevationSample,
  profile,
  profileLoading,
  profileProgressPct,
  profileError,
  profileSampleIntervalMeters,
  profileHoverSample,
  profileSelectedSample,
  onUpdateTerrainSettings,
  onActivateTerrain3D,
  onDeactivateTerrain3D,
  onFocusFonteGrande,
  onStartElevationQuery,
  onQueryElevationGlobalFallback,
  onStartDrawProfile,
  onRemoveProfile,
  onChangeSampleInterval,
  onRecalculateProfile,
  onHoverProfileSample,
  onSelectProfileSample,
  onExportCsv,
  onExportGeoJson,
  onExportSvg,
  onExportPng,
  onExportReport,
  diagnostics3dSlot,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [demSectionOpen, setDemSectionOpen] = useState(false);

  const prepReport = useMemo(
    () => buildTerrariumPreparationReport(terrainSettings),
    [terrainSettings],
  );

  // Geometria do gráfico SVG interativo (400 x 175 viewBox)
  const chartGeom = useMemo(() => {
    if (!profile) return null;
    const width = 400;
    const height = 175;
    const padL = 42;
    const padR = 12;
    const padT = 14;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const totalDist = Math.max(1, profile.stats.totalDistanceMeters);

    const rawMin = profile.stats.minElevationMeters ?? 0;
    const rawMax = profile.stats.maxElevationMeters ?? 10;
    const pad = Math.max(2, (rawMax - rawMin) * 0.14);
    const minY = Math.floor(rawMin - pad);
    const maxY = Math.ceil(rawMax + pad);
    const spanY = Math.max(1, maxY - minY);

    const mapX = (d: number) => padL + (d / totalDist) * plotW;
    const mapY = (e: number) => padT + plotH - ((e - minY) / spanY) * plotH;

    const segments: TopographicProfileSample[][] = [];
    let cur: TopographicProfileSample[] = [];
    for (const s of profile.samples) {
      if (s.elevationMeters !== null) cur.push(s);
      else if (cur.length > 0) {
        segments.push(cur);
        cur = [];
      }
    }
    if (cur.length > 0) segments.push(cur);

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      totalDist,
      minY,
      maxY,
      spanY,
      mapX,
      mapY,
      segments,
    };
  }, [profile]);

  const resolveSampleFromPointerEvent = (
    clientX: number,
  ): TopographicProfileSample | null => {
    if (!profile || !chartGeom || !svgRef.current) return null;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const svgX = ((clientX - rect.left) / rect.width) * chartGeom.width;
    const ratio = Math.max(
      0,
      Math.min(1, (svgX - chartGeom.padL) / chartGeom.plotW),
    );
    const targetDist = ratio * chartGeom.totalDist;
    return findNearestProfileSample(profile.samples, targetDist);
  };

  const inspectedSample = profileSelectedSample ?? profileHoverSample;

  return (
    <div className="space-y-4">
      {/* 1. Controle do Terreno 3D Real no Mapa */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-900 dark:text-white uppercase">
            <Mountain className="h-3.5 w-3.5 text-amber-600" />
            <span>Terreno 3D Real</span>
          </h3>
          <span
            className={`font-mono-tabular text-[10px] font-semibold ${
              terrainSettings.enabled
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-400'
            }`}
          >
            {terrainSettings.enabled ? 'Ativo' : 'Desativado'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onActivateTerrain3D}
            disabled={!activeDemSource}
            className={`rounded-md px-2.5 py-2 text-[11px] font-bold tracking-wide transition-colors disabled:opacity-45 ${
              terrainSettings.enabled
                ? 'bg-teal-700 text-white'
                : 'border border-teal-600 bg-teal-50 text-teal-900 hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-200'
            }`}
          >
            ATIVAR RELEVO 3D
          </button>
          <button
            type="button"
            onClick={onDeactivateTerrain3D}
            className={`rounded-md px-2.5 py-2 text-[11px] font-bold tracking-wide transition-colors ${
              !terrainSettings.enabled
                ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            DESATIVAR RELEVO 3D
          </button>
        </div>

        {/* EXAGERO VERTICAL (apenas visual — nunca altera altitudes reportadas) */}
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-800/40">
          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <span>EXAGERO VERTICAL</span>
              <span className="font-mono-tabular text-amber-700 dark:text-amber-400">
                {terrainSettings.exaggeration.toFixed(1)}x
              </span>
            </div>
            <input
              type="range"
              aria-label="EXAGERO VERTICAL"
              min={1}
              max={5}
              step={0.5}
              value={terrainSettings.exaggeration}
              onChange={(e) =>
                onUpdateTerrainSettings({exaggeration: Number(e.target.value)})
              }
              className="w-full accent-amber-600"
            />
            <div className="flex justify-between font-mono-tabular text-[9px] text-slate-400">
              <span>1x (Real)</span>
              <span>3x</span>
              <span>5x</span>
            </div>
          </label>
          <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
            Fator apenas visual para leitura do relevo. Altitudes consultadas e perfis permanecem em cotas reais (m).
          </p>

          <label className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80 text-[11px] cursor-pointer dark:border-slate-700/80">
            <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
              <Sun className="h-3.5 w-3.5 text-amber-600" />
              <span>SOMBREAMENTO DO TERRENO</span>
            </span>
            <input
              type="checkbox"
              checked={terrainSettings.hillshadeEnabled}
              onChange={(e) =>
                onUpdateTerrainSettings({hillshadeEnabled: e.target.checked})
              }
              className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
            />
          </label>

          {terrainSettings.hillshadeEnabled && (
            <label className="block space-y-1 pt-1">
              <div className="flex items-center justify-between text-[10px] font-medium text-slate-600 dark:text-slate-300">
                <span>Intensidade do Hillshade</span>
                <span className="font-mono-tabular text-amber-700 dark:text-amber-400">
                  {Math.round((terrainSettings.hillshadeExaggeration ?? 0.7) * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Intensidade do Hillshade"
                min={0.2}
                max={1}
                step={0.05}
                value={terrainSettings.hillshadeExaggeration ?? 0.7}
                onChange={(e) =>
                  onUpdateTerrainSettings({
                    hillshadeExaggeration: Number(e.target.value),
                  })
                }
                className="w-full accent-amber-600"
              />
            </label>
          )}
        </div>

        {/* Botões diretos de Consulta de Altitude, Foco em Relevo e Perfil */}
        <div className="grid grid-cols-1 gap-1.5">
          {onFocusFonteGrande && (
            <button
              type="button"
              onClick={onFocusFonteGrande}
              className="flex items-center justify-center gap-1.5 rounded-md border border-amber-300 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <Mountain className="h-3.5 w-3.5" />
              <span>Focar Maciço Central / Fonte Grande (Vitória)</span>
            </button>
          )}

          <button
            type="button"
            onClick={onStartElevationQuery}
            className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-[11px] font-bold tracking-wide transition-colors ${
              toolMode === 'elevation-query'
                ? 'border-teal-600 bg-teal-600 text-white'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>CONSULTAR ALTITUDE</span>
          </button>

          <button
            type="button"
            onClick={onStartDrawProfile}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-[11px] font-bold tracking-wide transition-colors ${
              toolMode === 'draw-profile'
                ? 'bg-amber-600 text-white'
                : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-600'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>GERAR PERFIL TOPOGRÁFICO</span>
          </button>
        </div>

        {/* Diagnóstico Técnico em Tempo Real do MapLibre */}
        <div
          data-testid="terrain-diagnostics-panel"
          className="rounded-md border border-slate-200 bg-slate-50/90 p-2.5 text-[10px] space-y-1 dark:border-slate-800 dark:bg-slate-900/70"
        >
          <div className="font-bold tracking-wide text-slate-800 dark:text-slate-100 uppercase">
            DIAGNÓSTICO DO TERRENO
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 text-slate-600 dark:text-slate-300">
            <span>Fonte DEM configurada:</span>
            <span className="font-mono-tabular text-right font-semibold truncate max-w-[140px]">
              {terrainDiagnostics?.configuredSourceName ??
                activeDemSource?.name ??
                'Nenhuma'}
            </span>

            <span>Estado do carregamento:</span>
            <span className="font-mono-tabular text-right font-semibold">
              {terrainDiagnostics?.loadingState ?? 'inativo'}
            </span>

            <span>Terrain ativo:</span>
            <span
              data-testid="diag-terrain-active"
              className={`font-mono-tabular text-right font-bold ${
                terrainDiagnostics?.terrainActive
                  ? 'text-teal-700 dark:text-teal-400'
                  : 'text-slate-500'
              }`}
            >
              {terrainDiagnostics?.terrainActive ? 'sim' : 'não'}
            </span>

            <span>Exagero efetivamente aplicado:</span>
            <span
              data-testid="diag-terrain-exaggeration"
              className="font-mono-tabular text-right font-semibold"
            >
              {terrainDiagnostics?.appliedExaggeration !== null &&
              terrainDiagnostics?.appliedExaggeration !== undefined
                ? `${terrainDiagnostics.appliedExaggeration}x`
                : '—'}
            </span>

            <span>Hillshade presente:</span>
            <span
              data-testid="diag-hillshade-present"
              className="font-mono-tabular text-right font-semibold"
            >
              {terrainDiagnostics?.hillshadePresent ? 'sim' : 'não'}
            </span>

            <span>Hillshade visível:</span>
            <span
              data-testid="diag-hillshade-visible"
              className="font-mono-tabular text-right font-semibold"
            >
              {terrainDiagnostics?.hillshadeVisible ? 'sim' : 'não'}
            </span>

            <span>Inclinação atual da câmera:</span>
            <span
              data-testid="diag-camera-pitch"
              className="font-mono-tabular text-right font-semibold"
            >
              {terrainDiagnostics
                ? `${terrainDiagnostics.cameraPitchDeg.toFixed(1)}°`
                : '0.0°'}
            </span>
          </div>
          <div className="border-t border-slate-200/80 pt-1 text-slate-500 dark:border-slate-800">
            <span className="font-semibold">Erros identificados: </span>
            <span
              data-testid="diag-terrain-errors"
              className={
                terrainDiagnostics && terrainDiagnostics.errors.length > 0
                  ? 'text-red-600 dark:text-red-400'
                  : ''
              }
            >
              {terrainDiagnostics && terrainDiagnostics.errors.length > 0
                ? terrainDiagnostics.errors.join(' · ')
                : 'Nenhum erro identificado'}
            </span>
          </div>
        </div>
      </section>

      {/* Resultado resumido da última consulta pontual */}
      {elevationSample && (
        <section
          data-testid="last-queried-elevation-panel"
          className="rounded-md border border-slate-200 bg-white p-2.5 text-[11px] space-y-1 dark:border-slate-800 dark:bg-slate-900/60"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Último Ponto Consultado
            </span>
            <span
              className={`font-mono-tabular font-bold ${
                elevationSample.elevationMeters !== null
                  ? 'text-teal-700 dark:text-teal-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {elevationSample.elevationMeters !== null
                ? `${elevationSample.elevationMeters} m`
                : 'Altitude indisponível'}
            </span>
          </div>
          <div className="font-mono-tabular text-[10px] text-slate-500">
            {formatCoordinates(elevationSample.lng, elevationSample.lat, crs)}
          </div>
          {elevationSample.activeSourceName &&
            elevationSample.activeSourceName !== elevationSample.source && (
              <div className="text-[10px] text-slate-600 dark:text-slate-300">
                <span className="font-semibold">Fonte ativa:</span>{' '}
                {elevationSample.activeSourceName}
              </div>
            )}
          <div className="text-[10px] text-slate-600 dark:text-slate-300">
            <span className="font-semibold">Consultada:</span> {elevationSample.source}
            {elevationSample.isFallbackSource ? ' (Alternativa global)' : ''}
            {elevationSample.resolutionMeters
              ? elevationSample.samplingMode === 'native-geotiff'
                ? ` · ${elevationSample.resolutionMeters} m (original)`
                : ` · Res. aprox. ${elevationSample.resolutionMeters} m`
              : ''}
          </div>
          {elevationSample.coverageStatus && (
            <div className="text-[10px] text-slate-500">
              Cobertura:{' '}
              <strong>
                {elevationSample.coverageStatus === 'covered'
                  ? 'Coberto'
                  : elevationSample.coverageStatus === 'nodata'
                    ? 'NoData'
                    : elevationSample.coverageStatus === 'outside-coverage'
                      ? 'Fora da cobertura'
                      : 'Indisponível'}
              </strong>
              {elevationSample.verticalDatum
                ? ` · Ref. vertical: ${elevationSample.verticalDatum}`
                : ''}
            </div>
          )}
          {elevationSample.datumWarning && (
            <div className="rounded border border-amber-200 bg-amber-50 px-1.5 py-1 text-[9.5px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              {elevationSample.datumWarning}
            </div>
          )}
          {elevationSample.error && (
            <div className="rounded bg-red-50 px-1.5 py-1 text-[9.5px] text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {elevationSample.error}
            </div>
          )}
          {elevationSample.canFallbackToGlobal && onQueryElevationGlobalFallback && (
            <button
              type="button"
              onClick={() =>
                onQueryElevationGlobalFallback(elevationSample.lng, elevationSample.lat)
              }
              className="mt-1 w-full rounded border border-amber-400 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
            >
              Consultar DEM global (alternativa)
            </button>
          )}
        </section>
      )}

      {/* 2. Perfil Topográfico e Seção Transversal */}
      <section className="border-t border-slate-200 pt-3 space-y-2.5 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
            Perfil Topográfico e Corte
          </h4>
          {profile && (
            <button
              type="button"
              onClick={onRemoveProfile}
              className="flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-bold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <Trash2 className="h-3 w-3" />
              <span>REMOVER PERFIL</span>
            </button>
          )}
        </div>

        {/* Controle de espaçamento de amostragem */}
        <div className="flex items-end gap-2">
          <label className="flex-1 space-y-1 text-[11px]">
            <span className="text-slate-600 dark:text-slate-400">
              Espaçamento entre amostras (m)
            </span>
            <input
              type="number"
              min={2}
              max={500}
              step={1}
              aria-label="Espaçamento entre amostras do perfil (m)"
              value={profileSampleIntervalMeters}
              onChange={(e) =>
                onChangeSampleInterval(
                  Math.max(1, Number.parseInt(e.target.value, 10) || 10),
                )
              }
              className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono-tabular text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
          {profile && (
            <button
              type="button"
              onClick={onRecalculateProfile}
              disabled={profileLoading}
              className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Recalcular</span>
            </button>
          )}
        </div>

        {profileLoading && (
          <div className="flex items-center gap-2 rounded border border-teal-200 bg-teal-50 px-2.5 py-2 text-[11px] text-teal-800 dark:border-teal-900/50 dark:bg-teal-950/30 dark:text-teal-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            <span>Amostrando altitudes reais no DEM ({profileProgressPct}%)...</span>
          </div>
        )}

        {profileError && (
          <div className="flex items-start gap-2 rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{profileError}</span>
          </div>
        )}

        {!profile && !profileLoading && (
          <div className="rounded-md border border-dashed border-slate-200 p-3 text-center text-[11px] text-slate-500 dark:border-slate-700">
            Clique em <strong>GERAR PERFIL TOPOGRÁFICO</strong> e trace uma linha de dois ou mais vértices no mapa para obter o perfil longitudinal, seção transversal e estatísticas de declividade.
          </div>
        )}

        {profile && chartGeom && (
          <div className="space-y-2.5">
            {profile.oversamplingAdjusted && (
              <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                Passo ajustado para <strong>{profile.effectiveSampleIntervalMeters} m</strong> para respeitar a resolução real do DEM ativo ({profile.effectiveResolutionMeters ?? '~30'} m).
              </div>
            )}

            {profile.elevationStatus !== 'ok' && (
              <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                {profile.statusMessage}
              </div>
            )}

            {/* Gráfico SVG Interativo + Seção Transversal */}
            <div className="rounded-md border border-slate-200 bg-white p-1.5 dark:border-slate-700 dark:bg-slate-950">
              <svg
                ref={svgRef}
                data-testid="topographic-profile-svg"
                viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                className="w-full h-auto cursor-crosshair select-none"
                onMouseMove={(e) => {
                  const hit = resolveSampleFromPointerEvent(e.clientX);
                  onHoverProfileSample(hit);
                }}
                onMouseLeave={() => onHoverProfileSample(null)}
                onClick={(e) => {
                  const hit = resolveSampleFromPointerEvent(e.clientX);
                  onSelectProfileSample(hit);
                }}
              >
                <defs>
                  <linearGradient id="gvTerrainProfileGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#d97706" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#fef3c7" stopOpacity="0.16" />
                  </linearGradient>
                </defs>

                <rect
                  x={chartGeom.padL}
                  y={chartGeom.padT}
                  width={chartGeom.plotW}
                  height={chartGeom.plotH}
                  fill="#f8fafc"
                  stroke="#cbd5e1"
                />

                {/* Grade Y (altitude) */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const val = chartGeom.minY + chartGeom.spanY * t;
                  const py = chartGeom.mapY(val);
                  return (
                    <g key={t}>
                      <line
                        x1={chartGeom.padL}
                        y1={py}
                        x2={chartGeom.padL + chartGeom.plotW}
                        y2={py}
                        stroke="#e2e8f0"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={chartGeom.padL - 4}
                        y={py + 3}
                        textAnchor="end"
                        fontSize="8.5"
                        fontFamily="JetBrains Mono, monospace"
                        fill="#64748b"
                      >
                        {val.toFixed(0)}m
                      </text>
                    </g>
                  );
                })}

                {/* Grade X (distância) */}
                {[0, 0.5, 1].map((t) => {
                  const d = chartGeom.totalDist * t;
                  const px = chartGeom.mapX(d);
                  const lbl =
                    d >= 1000 ? `${(d / 1000).toFixed(2)}km` : `${Math.round(d)}m`;
                  return (
                    <text
                      key={t}
                      x={px}
                      y={chartGeom.padT + chartGeom.plotH + 14}
                      textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                      fill="#64748b"
                    >
                      {lbl}
                    </text>
                  );
                })}

                {/* Curva de corte do terreno */}
                {chartGeom.segments.length > 0 ? (
                  chartGeom.segments.map((seg, i) => {
                    const pts = seg
                      .map(
                        (s) =>
                          `${chartGeom.mapX(s.distanceMeters).toFixed(1)},${chartGeom.mapY(s.elevationMeters!).toFixed(1)}`,
                      )
                      .join(' ');
                    const firstX = chartGeom.mapX(seg[0].distanceMeters).toFixed(1);
                    const lastX = chartGeom
                      .mapX(seg[seg.length - 1].distanceMeters)
                      .toFixed(1);
                    const baseY = (chartGeom.padT + chartGeom.plotH).toFixed(1);
                    const areaD = `M ${firstX},${baseY} L ${pts.replace(/ /g, ' L ')} L ${lastX},${baseY} Z`;
                    return (
                      <g key={i}>
                        <path d={areaD} fill="url(#gvTerrainProfileGrad)" />
                        <polyline
                          points={pts}
                          fill="none"
                          stroke="#b45309"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </g>
                    );
                  })
                ) : (
                  <text
                    x={chartGeom.padL + chartGeom.plotW / 2}
                    y={chartGeom.padT + chartGeom.plotH / 2}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#b91c1c"
                  >
                    Altitude indisponível no DEM
                  </text>
                )}

                {/* Edificações em corte (se disponíveis com cota real) */}
                {profile.buildingIntersectionPrep.segments.map((b, idx) => {
                  if (b.groundElevationM === null || b.roofElevationM === null) return null;
                  const x1 = chartGeom.mapX(b.startDistanceM);
                  const x2 = Math.max(x1 + 2, chartGeom.mapX(b.endDistanceM));
                  const yBase = chartGeom.mapY(b.groundElevationM);
                  const yTop = chartGeom.mapY(b.roofElevationM);
                  return (
                    <rect
                      key={idx}
                      x={x1}
                      y={yTop}
                      width={x2 - x1}
                      height={Math.max(2, yBase - yTop)}
                      fill="#0f766e"
                      fillOpacity="0.35"
                      stroke="#0f766e"
                      strokeWidth="0.8"
                    />
                  );
                })}

                {/* Cursor hover */}
                {profileHoverSample && profileHoverSample.elevationMeters !== null && (
                  <g>
                    <line
                      x1={chartGeom.mapX(profileHoverSample.distanceMeters)}
                      y1={chartGeom.padT}
                      x2={chartGeom.mapX(profileHoverSample.distanceMeters)}
                      y2={chartGeom.padT + chartGeom.plotH}
                      stroke="#0284c7"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={chartGeom.mapX(profileHoverSample.distanceMeters)}
                      cy={chartGeom.mapY(profileHoverSample.elevationMeters)}
                      r="3.5"
                      fill="#0284c7"
                      stroke="#ffffff"
                      strokeWidth="1.2"
                    />
                  </g>
                )}

                {/* Ponto selecionado */}
                {profileSelectedSample &&
                  profileSelectedSample.elevationMeters !== null && (
                    <circle
                      cx={chartGeom.mapX(profileSelectedSample.distanceMeters)}
                      cy={chartGeom.mapY(profileSelectedSample.elevationMeters)}
                      r="4.2"
                      fill="#dc2626"
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                  )}
              </svg>

              {/* Inspeção do ponto no gráfico */}
              <div className="mt-1 border-t border-slate-100 pt-1.5 px-1 text-[10px] dark:border-slate-800">
                {inspectedSample ? (
                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono-tabular text-slate-700 dark:text-slate-300">
                    <span>
                      Dist.: <strong>{inspectedSample.distanceMeters.toFixed(1)} m</strong>
                    </span>
                    <span>
                      Alt.:{' '}
                      <strong>
                        {inspectedSample.elevationMeters !== null
                          ? `${inspectedSample.elevationMeters.toFixed(1)} m`
                          : 'Altitude indisponível'}
                      </strong>
                    </span>
                    <span>
                      Decliv.:{' '}
                      <strong>
                        {inspectedSample.segmentSlopePct !== null
                          ? `${inspectedSample.segmentSlopePct.toFixed(1)}%`
                          : '-'}
                      </strong>
                    </span>
                    <span className="w-full text-[9.5px] text-slate-500">
                      {formatCoordinates(inspectedSample.lng, inspectedSample.lat, crs)}
                    </span>
                  </div>
                ) : (
                  <span className="text-slate-400">
                    Passe o cursor ou clique no gráfico para sincronizar com o mapa.
                  </span>
                )}
              </div>
            </div>

            {/* Indicadores estatísticos do perfil */}
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="text-[10px] text-slate-500">Distância Total</div>
                <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                  {profile.stats.totalDistanceMeters >= 1000
                    ? `${(profile.stats.totalDistanceMeters / 1000).toFixed(2)} km`
                    : `${profile.stats.totalDistanceMeters.toFixed(1)} m`}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="text-[10px] text-slate-500">Mín / Máx</div>
                <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                  {profile.stats.minElevationMeters !== null &&
                  profile.stats.maxElevationMeters !== null
                    ? `${profile.stats.minElevationMeters.toFixed(1)} / ${profile.stats.maxElevationMeters.toFixed(1)} m`
                    : 'Indisponível'}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="text-[10px] text-slate-500">Subida / Descida Acum.</div>
                <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                  {profile.stats.totalAscentMeters !== null &&
                  profile.stats.totalDescentMeters !== null
                    ? `+${profile.stats.totalAscentMeters.toFixed(1)} / -${profile.stats.totalDescentMeters.toFixed(1)} m`
                    : 'Indisponível'}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="text-[10px] text-slate-500">Declividade Média / Máx.</div>
                <div className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                  {profile.stats.avgSlopePct !== null
                    ? `${profile.stats.avgSlopePct.toFixed(1)}% / ${(profile.stats.maxSlopePct ?? 0).toFixed(1)}%`
                    : 'Indisponível'}
                </div>
              </div>
            </div>

            <div className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
              {profile.buildingIntersectionPrep.note}
            </div>

            {/* Exportações do Perfil */}
            <div className="space-y-1.5 pt-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Exportar Perfil e Seção Transversal
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={onExportCsv}
                  className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <FileSpreadsheet className="h-3 w-3" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={onExportGeoJson}
                  className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <FileCode2 className="h-3 w-3" />
                  <span>GeoJSON</span>
                </button>
                <button
                  type="button"
                  onClick={onExportSvg}
                  className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Download className="h-3 w-3" />
                  <span>SVG</span>
                </button>
                <button
                  type="button"
                  onClick={onExportPng}
                  className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <ImageIcon className="h-3 w-3" />
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={onExportReport}
                  className="col-span-2 flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <FileText className="h-3 w-3" />
                  <span>Relatório Altimétrico (.txt)</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. Gerenciador de Fontes Altimétricas (DEM / MDT vs MDS) */}
      <section className="border-t border-slate-200 pt-3 space-y-2 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setDemSectionOpen((v) => !v)}
          className="flex w-full items-center justify-between text-left text-xs font-bold text-slate-800 hover:text-teal-700 dark:text-slate-100 dark:hover:text-teal-400"
        >
          <span className="flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-teal-600" />
            <span>Fontes Altimétricas (DEM / MDT)</span>
          </span>
          <span className="text-slate-400">{demSectionOpen ? '−' : '+'}</span>
        </button>

        {/* Resumo ativo sempre visível */}
        <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[10px] space-y-1 dark:border-slate-800 dark:bg-slate-800/40">
          <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
            <span className="truncate">
              {activeDemSource ? activeDemSource.name : 'Nenhuma fonte ativa'}
            </span>
            {activeDemSource && (
              <span className="font-mono-tabular shrink-0 text-amber-700 dark:text-amber-400">
                {activeDemSource.modelKind}
              </span>
            )}
          </div>
          {activeDemSource && (
            <>
              <div className="text-slate-500">
                Ref. vertical: {activeDemSource.verticalDatum} · Res. nominal ~
                {activeDemSource.nominalResolutionMeters} m
              </div>
              <div className="text-slate-400">{activeDemSource.attribution}</div>
            </>
          )}
        </div>

        {demSectionOpen && (
          <div className="space-y-2.5 rounded border border-slate-200 bg-white p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-900">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Prioridade das Fontes
              </span>
              <select
                aria-label="Prioridade das Fontes Altimétricas"
                value={terrainSettings.priorityMode}
                onChange={(e) =>
                  onUpdateTerrainSettings({
                    priorityMode: e.target.value as DemSourcePriorityMode,
                  })
                }
                className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="municipal-first">
                  1. MDT Oficial PMV → 2. DEM Aberto (Terrarium)
                </option>
                <option value="open-only">Somente DEM Aberto / Customizado</option>
                <option value="municipal-only">Somente MDT Oficial Vitória</option>
              </select>
            </label>

            <div className="space-y-1">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                MDT Oficial da Prefeitura de Vitória (Tiles XYZ DEM)
              </div>
              <input
                type="url"
                value={terrainSettings.municipalMdtUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateTerrainSettings({
                    municipalMdtUrl: val,
                    municipalMdtAvailable: validateDemTileTemplate(val),
                  });
                }}
                placeholder="https://.../mdt-vitoria/{z}/{x}/{y}.png"
                className="w-full rounded border border-slate-200 px-2 py-1 font-mono-tabular text-[10px] dark:border-slate-700 dark:bg-slate-800"
              />
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <select
                  aria-label="Codificação MDT Oficial"
                  value={terrainSettings.municipalMdtEncoding}
                  onChange={(e) =>
                    onUpdateTerrainSettings({
                      municipalMdtEncoding: e.target.value as DemEncoding,
                    })
                  }
                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="terrarium">Terrarium RGB</option>
                  <option value="mapbox">Terrain-RGB (Mapbox)</option>
                </select>
                <span className="text-slate-500">
                  {terrainSettings.municipalMdtAvailable
                    ? 'MDT configurado'
                    : 'Aguardando URL oficial'}
                </span>
              </div>
            </div>

            <div className="space-y-1 border-t border-slate-100 pt-2 dark:border-slate-800">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Fonte DEM Customizada (Opcional · Terrarium/Terrain-RGB)
              </div>
              <input
                type="url"
                value={terrainSettings.customDemUrl}
                onChange={(e) =>
                  onUpdateTerrainSettings({customDemUrl: e.target.value})
                }
                placeholder={AWS_TERRARIUM_TILE_URL}
                className="w-full rounded border border-slate-200 px-2 py-1 font-mono-tabular text-[10px] dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                aria-label="Codificação DEM Customizado"
                value={terrainSettings.customDemEncoding}
                onChange={(e) =>
                  onUpdateTerrainSettings({
                    customDemEncoding: e.target.value as DemEncoding,
                  })
                }
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="terrarium">Terrarium RGB</option>
                <option value="mapbox">Terrain-RGB (Mapbox)</option>
              </select>
            </div>

            <div className="rounded bg-slate-50 p-2 text-[10px] leading-relaxed text-slate-600 space-y-1 dark:bg-slate-800/50 dark:text-slate-300">
              <div>
                <strong>MDT vs MDS:</strong> {prepReport.institutionalReadiness.distinctionNote}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                {prepReport.institutionalReadiness.geotiffClientDirectNote}
              </div>
            </div>
          </div>
        )}
      </section>

      {diagnostics3dSlot}
    </div>
  );
};
