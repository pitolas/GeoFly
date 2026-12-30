import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  Info,
  Layers,
  MapPin,
  Plus,
  Radar,
  Route,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  CoordinateSystem,
  DemSourceConfig,
  IntervisibilityPoint,
  IntervisibilityResult,
  LineOfSightResult,
  LineOfSightSample,
  ToolMode,
  ViewshedResult,
  VisibilitySettings,
  VisibilityToolTab,
} from '../types/geoarch';
import {formatCoordinates} from '../utils/crs';
import {
  describeUrbanIsovistReadiness,
  parseWgs84CoordInputs,
} from '../utils/visibilityAnalysis';

interface VisibilityPanelProps {
  visibilitySettings: VisibilitySettings;
  activeDemSource: DemSourceConfig | null;
  toolMode: ToolMode;
  crs: CoordinateSystem;
  losResult: LineOfSightResult | null;
  losHoverSample: LineOfSightSample | null;
  viewshedResult: ViewshedResult | null;
  intervisibilityResult: IntervisibilityResult | null;
  loading: boolean;
  progressStage: string | null;
  progressPct: number;
  error: string | null;
  onUpdateVisibilitySettings: (patch: Partial<VisibilitySettings>) => void;
  onToolModeChange: (mode: ToolMode) => void;
  onRunLineOfSight: (overrideParams?: VisibilitySettings['losParams']) => void;
  onRunViewshed: (overrideParams?: VisibilitySettings['viewshedParams']) => void;
  onRunIntervisibility: (overridePoints?: IntervisibilityPoint[]) => void;
  onCancelComputation: () => void;
  onHoverLosSample: (sample: LineOfSightSample | null) => void;
  onRemoveLos: () => void;
  onRemoveViewshed: () => void;
  onRemoveAllVisibility: () => void;
  onExportGeoJson: () => void;
  onExportCsv: () => void;
  onExportLosSvg: () => void;
  onExportPng: () => void;
  onPrepareGdalGeoTiffInfo: () => void;
}

const VIEWSHED_RADIUS_PRESETS = [250, 500, 1000, 2000];

export const VisibilityPanel: React.FC<VisibilityPanelProps> = ({
  visibilitySettings,
  activeDemSource,
  toolMode,
  crs,
  losResult,
  losHoverSample,
  viewshedResult,
  intervisibilityResult,
  loading,
  progressStage,
  progressPct,
  error,
  onUpdateVisibilitySettings,
  onToolModeChange,
  onRunLineOfSight,
  onRunViewshed,
  onRunIntervisibility,
  onCancelComputation,
  onHoverLosSample,
  onRemoveLos,
  onRemoveViewshed,
  onRemoveAllVisibility,
  onExportGeoJson,
  onExportCsv,
  onExportLosSvg,
  onExportPng,
  onPrepareGdalGeoTiffInfo,
}) => {
  const {activeTool, losParams, viewshedParams, intervisPoints} = visibilitySettings;

  // Estados textuais para entrada manual WGS84 (iniciam sempre VAZIOS — sem ponto pré-definido)
  const [losObsLatText, setLosObsLatText] = useState<string>(() =>
    losParams.observer ? losParams.observer[1].toFixed(6) : '',
  );
  const [losObsLngText, setLosObsLngText] = useState<string>(() =>
    losParams.observer ? losParams.observer[0].toFixed(6) : '',
  );
  const [losTgtLatText, setLosTgtLatText] = useState<string>(() =>
    losParams.target ? losParams.target[1].toFixed(6) : '',
  );
  const [losTgtLngText, setLosTgtLngText] = useState<string>(() =>
    losParams.target ? losParams.target[0].toFixed(6) : '',
  );

  const [vsObsLatText, setVsObsLatText] = useState<string>(() =>
    viewshedParams.observer ? viewshedParams.observer[1].toFixed(6) : '',
  );
  const [vsObsLngText, setVsObsLngText] = useState<string>(() =>
    viewshedParams.observer ? viewshedParams.observer[0].toFixed(6) : '',
  );

  const [ivLatText, setIvLatText] = useState<string>('');
  const [ivLngText, setIvLngText] = useState<string>('');
  const [ivHeightText, setIvHeightText] = useState<string>('1.70');
  const [coordInputError, setCoordInputError] = useState<string | null>(null);
  const [showAdvancedVs, setShowAdvancedVs] = useState(false);

  // Sincroniza campos quando um ponto é clicado no mapa ou removido
  useEffect(() => {
    setLosObsLatText(losParams.observer ? losParams.observer[1].toFixed(6) : '');
    setLosObsLngText(losParams.observer ? losParams.observer[0].toFixed(6) : '');
  }, [losParams.observer]);

  useEffect(() => {
    setLosTgtLatText(losParams.target ? losParams.target[1].toFixed(6) : '');
    setLosTgtLngText(losParams.target ? losParams.target[0].toFixed(6) : '');
  }, [losParams.target]);

  useEffect(() => {
    setVsObsLatText(viewshedParams.observer ? viewshedParams.observer[1].toFixed(6) : '');
    setVsObsLngText(viewshedParams.observer ? viewshedParams.observer[0].toFixed(6) : '');
  }, [viewshedParams.observer]);

  const urbanIsovistInfo = useMemo(() => describeUrbanIsovistReadiness(), []);

  const setActiveTool = (tool: VisibilityToolTab) => {
    setCoordInputError(null);
    onUpdateVisibilitySettings({activeTool: tool});
  };

  const patchLos = (patch: Partial<VisibilitySettings['losParams']>) => {
    onUpdateVisibilitySettings({
      losParams: {...losParams, ...patch},
    });
  };

  const patchVs = (patch: Partial<VisibilitySettings['viewshedParams']>) => {
    onUpdateVisibilitySettings({
      viewshedParams: {...viewshedParams, ...patch},
    });
  };

  const handleCalculateLosClick = () => {
    setCoordInputError(null);
    const parsedObs = parseWgs84CoordInputs(losObsLatText, losObsLngText);
    if (parsedObs.error) {
      setCoordInputError(`Observador: ${parsedObs.error}`);
      return;
    }
    const parsedTgt = parseWgs84CoordInputs(losTgtLatText, losTgtLngText);
    if (parsedTgt.error) {
      setCoordInputError(`Alvo: ${parsedTgt.error}`);
      return;
    }
    const obsCoord = parsedObs.coord ?? losParams.observer;
    const tgtCoord = parsedTgt.coord ?? losParams.target;
    if (!obsCoord || !tgtCoord) {
      setCoordInputError(
        'Informe as coordenadas ou selecione o ponto observador e o ponto-alvo no mapa.',
      );
      return;
    }
    const nextParams = {
      ...losParams,
      observer: obsCoord,
      target: tgtCoord,
    };
    onUpdateVisibilitySettings({losParams: nextParams});
    onRunLineOfSight(nextParams);
  };

  const handleCalculateViewshedClick = () => {
    setCoordInputError(null);
    const parsedObs = parseWgs84CoordInputs(vsObsLatText, vsObsLngText);
    if (parsedObs.error) {
      setCoordInputError(`Observador: ${parsedObs.error}`);
      return;
    }
    const obsCoord = parsedObs.coord ?? viewshedParams.observer;
    if (!obsCoord) {
      setCoordInputError('Informe as coordenadas ou selecione o observador no mapa.');
      return;
    }
    const nextParams = {
      ...viewshedParams,
      observer: obsCoord,
    };
    onUpdateVisibilitySettings({viewshedParams: nextParams});
    onRunViewshed(nextParams);
  };

  const handleAddManualIntervisPoint = () => {
    setCoordInputError(null);
    const parsed = parseWgs84CoordInputs(ivLatText, ivLngText);
    if (parsed.error || !parsed.coord) {
      setCoordInputError(
        parsed.error ?? 'Informe latitude e longitude válidas para adicionar o ponto.',
      );
      return;
    }
    const hVal = Number.parseFloat(ivHeightText.replace(',', '.'));
    const safeH = Number.isFinite(hVal) && hVal >= 0 && hVal <= 500 ? hVal : 1.7;
    const idx = intervisPoints.length + 1;
    const nextPts: IntervisibilityPoint[] = [
      ...intervisPoints,
      {
        id: `iv-${Date.now()}-${idx}`,
        label: `P${idx}`,
        lng: parsed.coord[0],
        lat: parsed.coord[1],
        heightM: safeH,
      },
    ];
    onUpdateVisibilitySettings({intervisPoints: nextPts});
    setIvLatText('');
    setIvLngText('');
  };

  const hasAnyResult = Boolean(losResult || viewshedResult || intervisibilityResult);

  // Geometria SVG interativa do perfil da Linha de Visada
  const losSvgData = useMemo(() => {
    if (!losResult || losResult.samples.length < 2) return null;
    const W = 296;
    const H = 132;
    const padL = 32;
    const padR = 8;
    const padT = 10;
    const padB = 20;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const vals = [
      ...losResult.samples
        .map((s) => s.terrainElevationMeters)
        .filter((v): v is number => v !== null && Number.isFinite(v)),
      ...losResult.samples.map((s) => s.sightlineElevationMeters),
    ];
    const minV = vals.length > 0 ? Math.min(...vals) : 0;
    const maxV = vals.length > 0 ? Math.max(...vals) : 50;
    const margin = Math.max(2, (maxV - minV) * 0.14);
    const yMin = minV - margin;
    const yMax = maxV + margin;
    const ySpan = Math.max(1, yMax - yMin);
    const maxD = Math.max(1, losResult.horizontalDistanceMeters);

    const mx = (d: number) => padL + (d / maxD) * plotW;
    const my = (z: number) => padT + ((yMax - z) / ySpan) * plotH;

    const terrainPts = losResult.samples
      .filter((s) => s.terrainElevationMeters !== null)
      .map((s) => `${mx(s.distanceMeters).toFixed(1)},${my(s.terrainElevationMeters!).toFixed(1)}`)
      .join(' ');

    const areaPts =
      losResult.samples.filter((s) => s.terrainElevationMeters !== null).length >= 2
        ? (() => {
            const valid = losResult.samples.filter((s) => s.terrainElevationMeters !== null);
            const line = valid
              .map(
                (s) =>
                  `${mx(s.distanceMeters).toFixed(1)},${my(s.terrainElevationMeters!).toFixed(1)}`,
              )
              .join(' ');
            const firstX = mx(valid[0].distanceMeters).toFixed(1);
            const lastX = mx(valid[valid.length - 1].distanceMeters).toFixed(1);
            const baseY = (padT + plotH).toFixed(1);
            return `${line} ${lastX},${baseY} ${firstX},${baseY}`;
          })()
        : '';

    const obsDist = losResult.firstObstruction?.distanceFromObserverMeters ?? null;
    const rayVisPts =
      losResult.status === 'indeterminate'
        ? ''
        : (obsDist !== null
            ? losResult.samples.filter((s) => s.distanceMeters <= obsDist + 0.01)
            : losResult.samples
          )
            .map((s) => `${mx(s.distanceMeters).toFixed(1)},${my(s.sightlineElevationMeters).toFixed(1)}`)
            .join(' ');

    const rayObsPts =
      losResult.status === 'indeterminate'
        ? losResult.samples
            .map((s) => `${mx(s.distanceMeters).toFixed(1)},${my(s.sightlineElevationMeters).toFixed(1)}`)
            .join(' ')
        : obsDist !== null
          ? losResult.samples
              .filter((s) => s.distanceMeters >= obsDist - 0.01)
              .map(
                (s) =>
                  `${mx(s.distanceMeters).toFixed(1)},${my(s.sightlineElevationMeters).toFixed(1)}`,
              )
              .join(' ')
          : '';

    return {
      W,
      H,
      padL,
      padT,
      plotW,
      plotH,
      yMin,
      yMax,
      maxD,
      mx,
      my,
      terrainPts,
      areaPts,
      rayVisPts,
      rayObsPts,
    };
  }, [losResult]);

  const handleSvgPointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!losResult || !losSvgData || losResult.samples.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const xSvg = ((e.clientX - rect.left) / rect.width) * losSvgData.W;
    const ratio = Math.max(0, Math.min(1, (xSvg - losSvgData.padL) / losSvgData.plotW));
    const targetDist = ratio * losSvgData.maxD;
    let best = losResult.samples[0];
    let bestDiff = Math.abs(best.distanceMeters - targetDist);
    for (const s of losResult.samples) {
      const diff = Math.abs(s.distanceMeters - targetDist);
      if (diff < bestDiff) {
        best = s;
        bestDiff = diff;
      }
    }
    onHoverLosSample(best);
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Cabeçalho e fonte DEM ativa */}
      <div className="border-b border-slate-200 pb-2.5 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
            <Eye className="h-4 w-4 text-emerald-600" />
            Análise de Visibilidade (DEM)
          </span>
          {activeDemSource && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {activeDemSource.modelKind} ~{activeDemSource.nominalResolutionMeters} m
            </span>
          )}
        </div>
        <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          {activeDemSource
            ? `Terreno ativo: ${activeDemSource.name} (${activeDemSource.verticalDatum})`
            : 'Fonte DEM padrão Terrarium ativa.'}
        </p>
      </div>

      {/* Sub-abas das 3 ferramentas */}
      <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950/60">
        <button
          type="button"
          onClick={() => setActiveTool('los')}
          className={`rounded px-1.5 py-1.5 text-[10px] font-semibold transition-colors ${
            activeTool === 'los'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          LINHA DE VISADA
        </button>
        <button
          type="button"
          onClick={() => setActiveTool('viewshed')}
          className={`rounded px-1.5 py-1.5 text-[10px] font-semibold transition-colors ${
            activeTool === 'viewshed'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          VIEWSHED
        </button>
        <button
          type="button"
          onClick={() => setActiveTool('intervisibility')}
          className={`rounded px-1.5 py-1.5 text-[10px] font-semibold transition-colors ${
            activeTool === 'intervisibility'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          INTERVISIBIL.
        </button>
      </div>

      {/* Progresso / Erro global */}
      {loading && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/30">
          <div className="flex items-center justify-between text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
            <span>{progressStage ?? 'Calculando visibilidade...'}</span>
            <span className="font-mono-tabular">{progressPct}%</span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-emerald-200/80 dark:bg-emerald-900">
            <div
              className="h-full bg-emerald-600 transition-all duration-150"
              style={{width: `${Math.max(4, Math.min(100, progressPct))}%`}}
            />
          </div>
          <button
            type="button"
            onClick={onCancelComputation}
            className="mt-2 rounded border border-emerald-300 bg-white px-2 py-1 text-[10.5px] font-medium text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
          >
            Cancelar cálculo
          </button>
        </div>
      )}

      {(error || coordInputError) && (
        <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {coordInputError ?? error}
        </div>
      )}

      {/* ============================================================
          FERRAMENTA 1 — LINHA DE VISADA (LOS)
         ============================================================ */}
      {activeTool === 'los' && (
        <div className="space-y-3">
          <p className="rounded bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            Informe as coordenadas ou selecione um ponto no mapa para o observador e o alvo.
          </p>

          {/* Observador */}
          <div className="rounded-md border border-slate-200 p-2.5 space-y-2 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                1. Observador (A)
              </span>
              <button
                type="button"
                onClick={() =>
                  onToolModeChange(toolMode === 'los-observer' ? 'select' : 'los-observer')
                }
                className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] font-medium ${
                  toolMode === 'los-observer'
                    ? 'bg-teal-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Crosshair className="h-3 w-3" />
                <span>
                  {toolMode === 'los-observer' ? 'Clique no mapa...' : 'Selecionar no Mapa'}
                </span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Latitude (WGS84)</span>
                <input
                  type="text"
                  aria-label="Latitude do Observador (LOS)"
                  value={losObsLatText}
                  onChange={(e) => setLosObsLatText(e.target.value)}
                  placeholder="-20.315570"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Longitude (WGS84)</span>
                <input
                  type="text"
                  aria-label="Longitude do Observador (LOS)"
                  value={losObsLngText}
                  onChange={(e) => setLosObsLngText(e.target.value)}
                  placeholder="-40.312880"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
            </div>
            <label className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-600 dark:text-slate-300">
                Altura do observador (m)
              </span>
              <input
                type="number"
                min={0}
                max={500}
                step={0.1}
                value={losParams.observerHeightM}
                onChange={(e) =>
                  patchLos({observerHeightM: Math.max(0, Number(e.target.value) || 0)})
                }
                className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-right text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>

          {/* Alvo */}
          <div className="rounded-md border border-slate-200 p-2.5 space-y-2 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                2. Ponto-Alvo (B)
              </span>
              <button
                type="button"
                onClick={() =>
                  onToolModeChange(toolMode === 'los-target' ? 'select' : 'los-target')
                }
                className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] font-medium ${
                  toolMode === 'los-target'
                    ? 'bg-sky-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <MapPin className="h-3 w-3" />
                <span>
                  {toolMode === 'los-target' ? 'Clique no mapa...' : 'Selecionar no Mapa'}
                </span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Latitude (WGS84)</span>
                <input
                  type="text"
                  aria-label="Latitude do Alvo (LOS)"
                  value={losTgtLatText}
                  onChange={(e) => setLosTgtLatText(e.target.value)}
                  placeholder="-20.308800"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Longitude (WGS84)</span>
                <input
                  type="text"
                  aria-label="Longitude do Alvo (LOS)"
                  value={losTgtLngText}
                  onChange={(e) => setLosTgtLngText(e.target.value)}
                  placeholder="-40.339600"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
            </div>
            <label className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-600 dark:text-slate-300">Altura do alvo (m)</span>
              <input
                type="number"
                min={0}
                max={500}
                step={0.1}
                value={losParams.targetHeightM}
                onChange={(e) =>
                  patchLos({targetHeightM: Math.max(0, Number(e.target.value) || 0)})
                }
                className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-right text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>

          {/* Parâmetros de amostragem e física */}
          <div className="rounded-md border border-slate-200 p-2.5 space-y-2 dark:border-slate-800">
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Distância máx. (m)</span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  step={50}
                  value={losParams.maxDistanceMeters}
                  onChange={(e) =>
                    patchLos({maxDistanceMeters: Math.max(50, Number(e.target.value) || 5000)})
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Amostragem (m)</span>
                <input
                  type="number"
                  min={2}
                  max={500}
                  step={1}
                  value={losParams.samplingIntervalMeters}
                  onChange={(e) =>
                    patchLos({samplingIntervalMeters: Math.max(2, Number(e.target.value) || 15)})
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={losParams.earthCurvatureAndRefraction}
                onChange={(e) =>
                  patchLos({earthCurvatureAndRefraction: e.target.checked})
                }
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Considerar curvatura terrestre e refração atmosférica (k=0,13)</span>
            </label>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={handleCalculateLosClick}
              className="flex-1 rounded-md bg-emerald-700 px-3 py-2 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
            >
              CALCULAR LINHA DE VISADA
            </button>
            {losResult && (
              <button
                type="button"
                onClick={onRemoveLos}
                title="REMOVER LINHA DE VISADA"
                className="rounded-md border border-red-200 px-2.5 py-2 text-[11px] font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400"
              >
                REMOVER LINHA DE VISADA
              </button>
            )}
          </div>

          {/* Resultado LOS */}
          {losResult && (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Resultado da Visada
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] font-bold ${
                    losResult.status === 'visible'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                      : losResult.status === 'obstructed'
                        ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                        : 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  {losResult.status === 'visible' ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : losResult.status === 'obstructed' ? (
                    <XCircle className="h-3 w-3" />
                  ) : (
                    <AlertTriangle className="h-3 w-3" />
                  )}
                  {losResult.status === 'visible'
                    ? 'VISÍVEL'
                    : losResult.status === 'obstructed'
                      ? 'OBSTRUÍDA'
                      : 'INDETERMINADA'}
                </span>
              </div>

              <p className="text-[11px] leading-snug text-slate-700 dark:text-slate-300">
                {losResult.statusReason}
              </p>

              <div className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono-tabular text-[10.5px] text-slate-700 dark:text-slate-300">
                <span>Distância total:</span>
                <span className="text-right font-semibold">
                  {losResult.horizontalDistanceMeters.toFixed(1)} m
                </span>
                <span>Obs. terreno / olho:</span>
                <span className="text-right">
                  {losResult.observerGroundElevationMeters !== null
                    ? `${losResult.observerGroundElevationMeters.toFixed(1)} / ${losResult.observerEyeElevationMeters?.toFixed(1)} m`
                    : 'Indisponível'}
                </span>
                <span>Alvo terreno / topo:</span>
                <span className="text-right">
                  {losResult.targetGroundElevationMeters !== null
                    ? `${losResult.targetGroundElevationMeters.toFixed(1)} / ${losResult.targetPointElevationMeters?.toFixed(1)} m`
                    : 'Indisponível'}
                </span>
                <span>Trecho visível / obstr.:</span>
                <span className="text-right">
                  {losResult.visibleDistanceMeters.toFixed(1)} /{' '}
                  {losResult.obstructedDistanceMeters.toFixed(1)} m
                </span>
              </div>

              {losResult.firstObstruction && (
                <div className="rounded border border-red-200 bg-red-50/80 p-2 text-[10.5px] text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200 space-y-0.5">
                  <div className="font-semibold">Primeiro ponto de obstrução</div>
                  <div className="font-mono-tabular">
                    Distância: {losResult.firstObstruction.distanceFromObserverMeters.toFixed(1)} m · Coords:{' '}
                    {formatCoordinates(
                      losResult.firstObstruction.lng,
                      losResult.firstObstruction.lat,
                      crs,
                    )}
                  </div>
                  <div className="font-mono-tabular">
                    Terreno: {losResult.firstObstruction.terrainElevationMeters.toFixed(2)} m · Visada:{' '}
                    {losResult.firstObstruction.sightlineElevationMeters.toFixed(2)} m · Interferência:{' '}
                    +{losResult.firstObstruction.verticalInterferenceMeters.toFixed(2)} m
                  </div>
                </div>
              )}

              {/* Gráfico interativo da Linha de Visada */}
              {losSvgData && (
                <div className="rounded border border-slate-200 bg-white p-1.5 dark:border-slate-700 dark:bg-slate-950">
                  <div className="mb-1 flex items-center justify-between px-1 text-[10px] text-slate-500">
                    <span>Perfil da Linha de Visada (passe o cursor)</span>
                    {losHoverSample && (
                      <span className="font-mono-tabular font-semibold text-sky-700 dark:text-sky-400">
                        {losHoverSample.distanceMeters.toFixed(0)} m ·{' '}
                        {losHoverSample.terrainElevationMeters !== null
                          ? `${losHoverSample.terrainElevationMeters.toFixed(1)} m`
                          : 'NoData'}
                      </span>
                    )}
                  </div>
                  <svg
                    viewBox={`0 0 ${losSvgData.W} ${losSvgData.H}`}
                    className="h-32 w-full cursor-crosshair select-none"
                    onMouseMove={handleSvgPointerMove}
                    onMouseLeave={() => onHoverLosSample(null)}
                  >
                    <rect
                      x={losSvgData.padL}
                      y={losSvgData.padT}
                      width={losSvgData.plotW}
                      height={losSvgData.plotH}
                      fill="#f8fafc"
                      stroke="#cbd5e1"
                    />
                    {losSvgData.areaPts && (
                      <polygon
                        points={losSvgData.areaPts}
                        fill="#fde68a"
                        fillOpacity="0.55"
                      />
                    )}
                    {losSvgData.terrainPts && (
                      <polyline
                        points={losSvgData.terrainPts}
                        fill="none"
                        stroke="#92400e"
                        strokeWidth={1.8}
                      />
                    )}
                    {losSvgData.rayVisPts && (
                      <polyline
                        points={losSvgData.rayVisPts}
                        fill="none"
                        stroke="#16a34a"
                        strokeWidth={2}
                      />
                    )}
                    {losSvgData.rayObsPts && (
                      <polyline
                        points={losSvgData.rayObsPts}
                        fill="none"
                        stroke="#dc2626"
                        strokeWidth={2}
                        strokeDasharray="4 2"
                      />
                    )}
                    {losResult.firstObstruction && (
                      <circle
                        cx={losSvgData.mx(
                          losResult.firstObstruction.distanceFromObserverMeters,
                        )}
                        cy={losSvgData.my(
                          losResult.firstObstruction.sightlineElevationMeters,
                        )}
                        r={4}
                        fill="#dc2626"
                        stroke="#fde047"
                        strokeWidth={1.5}
                      />
                    )}
                    {losHoverSample && (
                      <line
                        x1={losSvgData.mx(losHoverSample.distanceMeters)}
                        y1={losSvgData.padT}
                        x2={losSvgData.mx(losHoverSample.distanceMeters)}
                        y2={losSvgData.padT + losSvgData.plotH}
                        stroke="#0284c7"
                        strokeWidth={1.2}
                        strokeDasharray="2 2"
                      />
                    )}
                    <text
                      x={losSvgData.padL - 3}
                      y={losSvgData.padT + 8}
                      textAnchor="end"
                      fontSize="8.5"
                      fill="#64748b"
                    >
                      {losSvgData.yMax.toFixed(0)}
                    </text>
                    <text
                      x={losSvgData.padL - 3}
                      y={losSvgData.padT + losSvgData.plotH}
                      textAnchor="end"
                      fontSize="8.5"
                      fill="#64748b"
                    >
                      {losSvgData.yMin.toFixed(0)}
                    </text>
                    <text
                      x={losSvgData.padL}
                      y={losSvgData.H - 4}
                      fontSize="8.5"
                      fill="#64748b"
                    >
                      0 m
                    </text>
                    <text
                      x={losSvgData.padL + losSvgData.plotW}
                      y={losSvgData.H - 4}
                      textAnchor="end"
                      fontSize="8.5"
                      fill="#64748b"
                    >
                      {losSvgData.maxD.toFixed(0)} m
                    </text>
                  </svg>
                </div>
              )}

              <div className="space-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                {losResult.limitations.map((lim, i) => (
                  <div key={i}>• {lim}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          FERRAMENTA 2 — VIEWSHED (ÁREA VISÍVEL)
         ============================================================ */}
      {activeTool === 'viewshed' && (
        <div className="space-y-3">
          <p className="rounded bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            Informe as coordenadas ou selecione o ponto observador no mapa para calcular a bacia visual real sobre o DEM.
          </p>

          <div className="rounded-md border border-slate-200 p-2.5 space-y-2 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Observador do Viewshed
              </span>
              <button
                type="button"
                onClick={() =>
                  onToolModeChange(
                    toolMode === 'viewshed-observer' ? 'select' : 'viewshed-observer',
                  )
                }
                className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] font-medium ${
                  toolMode === 'viewshed-observer'
                    ? 'bg-teal-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Radar className="h-3 w-3" />
                <span>
                  {toolMode === 'viewshed-observer' ? 'Clique no mapa...' : 'Selecionar no Mapa'}
                </span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Latitude (WGS84)</span>
                <input
                  type="text"
                  aria-label="Latitude do Observador (Viewshed)"
                  value={vsObsLatText}
                  onChange={(e) => setVsObsLatText(e.target.value)}
                  placeholder="-20.308800"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Longitude (WGS84)</span>
                <input
                  type="text"
                  aria-label="Longitude do Observador (Viewshed)"
                  value={vsObsLngText}
                  onChange={(e) => setVsObsLngText(e.target.value)}
                  placeholder="-40.339600"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
            </div>

            {/* Alturas e Raio */}
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Alt. observador (m)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  step={0.1}
                  value={viewshedParams.observerHeightM}
                  onChange={(e) =>
                    patchVs({observerHeightM: Math.max(0, Number(e.target.value) || 0)})
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Alt. alvo no terreno (m)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  step={0.1}
                  value={viewshedParams.targetHeightM}
                  onChange={(e) =>
                    patchVs({targetHeightM: Math.max(0, Number(e.target.value) || 0)})
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-slate-500">Raio de análise (m)</span>
                <div className="flex gap-1">
                  {VIEWSHED_RADIUS_PRESETS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => patchVs({radiusMeters: r})}
                      className={`rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                        viewshedParams.radiusMeters === r
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500">Raio manual (m)</span>
                  <input
                    type="number"
                    min={25}
                    max={20000}
                    step={50}
                    value={viewshedParams.radiusMeters}
                    onChange={(e) =>
                      patchVs({radiusMeters: Math.max(25, Number(e.target.value) || 500)})
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500">Grade de análise (m)</span>
                  <input
                    type="number"
                    min={2}
                    max={250}
                    step={1}
                    value={viewshedParams.analysisResolutionMeters}
                    onChange={(e) =>
                      patchVs({
                        analysisResolutionMeters: Math.max(2, Number(e.target.value) || 15),
                      })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                </label>
              </div>
              {activeDemSource &&
                viewshedParams.analysisResolutionMeters <
                  activeDemSource.nominalResolutionMeters && (
                  <p className="text-[10px] leading-snug text-amber-700 dark:text-amber-400">
                    Nota: a grade de análise ({viewshedParams.analysisResolutionMeters} m) é mais fina que o pixel nativo do DEM (~{activeDemSource.nominalResolutionMeters} m) e utiliza interpolação bilinear.
                  </p>
                )}
            </div>

            {/* Setor angular & ângulos verticais opcionais */}
            <div>
              <button
                type="button"
                onClick={() => setShowAdvancedVs((v) => !v)}
                className="text-[10.5px] font-medium text-teal-700 hover:underline dark:text-teal-400"
              >
                {showAdvancedVs
                  ? '− Ocultar setor angular e faixa vertical'
                  : '+ Configurar setor angular e limites verticais'}
              </button>
              {showAdvancedVs && (
                <div className="mt-2 space-y-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Azimute inicial (°)</span>
                      <input
                        type="number"
                        min={0}
                        max={360}
                        placeholder="0..360"
                        value={viewshedParams.azimuthStartDeg ?? ''}
                        onChange={(e) =>
                          patchVs({
                            azimuthStartDeg:
                              e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Azimute final (°)</span>
                      <input
                        type="number"
                        min={0}
                        max={360}
                        placeholder="0..360"
                        value={viewshedParams.azimuthEndDeg ?? ''}
                        onChange={(e) =>
                          patchVs({
                            azimuthEndDeg:
                              e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Ângulo mín. (°)</span>
                      <input
                        type="number"
                        min={-89}
                        max={89}
                        placeholder="-45"
                        value={viewshedParams.minPitchDeg ?? ''}
                        onChange={(e) =>
                          patchVs({
                            minPitchDeg: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Ângulo máx. (°)</span>
                      <input
                        type="number"
                        min={-89}
                        max={89}
                        placeholder="+45"
                        value={viewshedParams.maxPitchDeg ?? ''}
                        onChange={(e) =>
                          patchVs({
                            maxPitchDeg: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={viewshedParams.earthCurvatureAndRefraction}
                onChange={(e) =>
                  patchVs({earthCurvatureAndRefraction: e.target.checked})
                }
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Curvatura terrestre e refração atmosférica (k=0,13)</span>
            </label>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={handleCalculateViewshedClick}
              className="flex-1 rounded-md bg-emerald-700 px-3 py-2 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
            >
              CALCULAR VIEWSHED
            </button>
            {viewshedResult && (
              <button
                type="button"
                onClick={onRemoveViewshed}
                className="rounded-md border border-red-200 px-2.5 py-2 text-[11px] font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400"
              >
                REMOVER VIEWSHED
              </button>
            )}
          </div>

          {/* Indicadores do Viewshed */}
          {viewshedResult && (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Indicadores do Viewshed
                </span>
                <span className="font-mono-tabular text-[10px] text-slate-500">
                  {viewshedResult.cols}×{viewshedResult.rows} ({viewshedResult.executionMode === 'web-worker' ? 'Worker' : 'Assíncrono'})
                </span>
              </div>

              <div className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono-tabular text-[10.5px] text-slate-700 dark:text-slate-300">
                <span>% Visível (área válida):</span>
                <span className="text-right font-bold text-emerald-700 dark:text-emerald-400">
                  {viewshedResult.stats.visibilityPercentOfEvaluated !== null
                    ? `${viewshedResult.stats.visibilityPercentOfEvaluated.toFixed(1)}%`
                    : 'Indisponível'}
                </span>
                <span>Área visível:</span>
                <span className="text-right">
                  {(viewshedResult.stats.visibleAreaM2 / 10000).toFixed(2)} ha
                </span>
                <span>Área não visível:</span>
                <span className="text-right">
                  {(viewshedResult.stats.notVisibleAreaM2 / 10000).toFixed(2)} ha
                </span>
                <span>Área sem dados (NoData):</span>
                <span className="text-right">
                  {(viewshedResult.stats.noDataAreaM2 / 10000).toFixed(2)} ha
                </span>
                <span>Área total analisada:</span>
                <span className="text-right">
                  {(viewshedResult.stats.totalAnalyzedAreaM2 / 10000).toFixed(2)} ha
                </span>
                <span>Cota obs. (terreno/olho):</span>
                <span className="text-right">
                  {viewshedResult.observerGroundElevationMeters?.toFixed(1)} /{' '}
                  {viewshedResult.observerEyeElevationMeters?.toFixed(1)} m
                </span>
                <span>Grade / DEM efetivo:</span>
                <span className="text-right">
                  {viewshedResult.effectiveAnalysisResolutionMeters} m / ~
                  {viewshedResult.sourceEffectiveResolutionMeters ??
                    viewshedResult.demSource.nominalResolutionMeters}{' '}
                  m
                </span>
              </div>

              {/* Legenda visual das 3 classes */}
              <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-1.5 text-[10px] dark:border-slate-800">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-green-600/80" />
                  Visível
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-red-600/75" />
                  Não visível
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-slate-500/80" />
                  Sem dados DEM (NoData)
                </span>
              </div>

              <div className="space-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                {viewshedResult.limitations.map((lim, i) => (
                  <div key={i}>• {lim}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          FERRAMENTA 3 — INTERVISIBILIDADE (A <-> B e N x N)
         ============================================================ */}
      {activeTool === 'intervisibility' && (
        <div className="space-y-3">
          <p className="rounded bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            Adicione 2 ou mais pontos para testar visibilidade mútua (A ↔ B) e preparar a matriz N×N.
          </p>

          <div className="rounded-md border border-slate-200 p-2.5 space-y-2 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Pontos de Observação ({intervisPoints.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  onToolModeChange(
                    toolMode === 'intervis-point' ? 'select' : 'intervis-point',
                  )
                }
                className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] font-medium ${
                  toolMode === 'intervis-point'
                    ? 'bg-teal-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Plus className="h-3 w-3" />
                <span>
                  {toolMode === 'intervis-point' ? 'Clicando no mapa...' : 'Marcar no Mapa'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                aria-label="Latitude ponto intervisibilidade"
                value={ivLatText}
                onChange={(e) => setIvLatText(e.target.value)}
                placeholder="-20.315570"
                className="rounded border border-slate-300 bg-white px-1.5 py-1 font-mono-tabular text-[10.5px] dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                aria-label="Longitude ponto intervisibilidade"
                value={ivLngText}
                onChange={(e) => setIvLngText(e.target.value)}
                placeholder="-40.312880"
                className="rounded border border-slate-300 bg-white px-1.5 py-1 font-mono-tabular text-[10.5px] dark:border-slate-700 dark:bg-slate-900"
              />
              <div className="flex gap-1">
                <input
                  type="text"
                  aria-label="Altura ponto intervisibilidade (m)"
                  value={ivHeightText}
                  onChange={(e) => setIvHeightText(e.target.value)}
                  placeholder="1.70"
                  className="w-12 rounded border border-slate-300 bg-white px-1 py-1 font-mono-tabular text-[10.5px] dark:border-slate-700 dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={handleAddManualIntervisPoint}
                  className="flex-1 rounded bg-slate-800 px-1.5 py-1 text-[10px] font-semibold text-white hover:bg-slate-700"
                >
                  +Add
                </button>
              </div>
            </div>

            {intervisPoints.length > 0 && (
              <div className="max-h-36 space-y-1 overflow-y-auto pt-1 gis-scroll">
                {intervisPoints.map((pt) => (
                  <div
                    key={pt.id}
                    className="flex items-center justify-between gap-1.5 rounded border border-slate-100 bg-slate-50 px-2 py-1 text-[10.5px] dark:border-slate-800 dark:bg-slate-900/50"
                  >
                    <span className="font-semibold text-teal-800 dark:text-teal-300">
                      {pt.label}
                    </span>
                    <span className="truncate font-mono-tabular text-slate-600 dark:text-slate-300">
                      {pt.lat.toFixed(5)}, {pt.lng.toFixed(5)} (+{pt.heightM.toFixed(1)}m)
                    </span>
                    <button
                      type="button"
                      aria-label={`Remover ponto ${pt.label}`}
                      onClick={() =>
                        onUpdateVisibilitySettings({
                          intervisPoints: intervisPoints.filter((x) => x.id !== pt.id),
                        })
                      }
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={loading || intervisPoints.length < 2}
            onClick={() => onRunIntervisibility(intervisPoints)}
            className="w-full rounded-md bg-emerald-700 px-3 py-2 text-[11px] font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            CALCULAR INTERVISIBILIDADE
          </button>

          {intervisibilityResult && (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Pares Avaliados ({intervisibilityResult.pairs.length})
                </span>
                <span className="font-mono-tabular text-[10px] text-slate-500">
                  {intervisibilityResult.visiblePairCount} visíveis ·{' '}
                  {intervisibilityResult.obstructedPairCount} obstruídos
                </span>
              </div>

              <div className="space-y-1.5">
                {intervisibilityResult.pairs.map((pair) => (
                  <div
                    key={`${pair.fromId}-${pair.toId}`}
                    className="rounded border border-slate-200 bg-white p-2 text-[10.5px] dark:border-slate-700 dark:bg-slate-900"
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span>
                        {pair.fromLabel} ↔ {pair.toLabel} ({pair.distanceMeters.toFixed(0)} m)
                      </span>
                      <span
                        className={
                          pair.mutualVisible
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : pair.aToBStatus === 'indeterminate' ||
                                pair.bToAStatus === 'indeterminate'
                              ? 'text-slate-500'
                              : 'text-red-700 dark:text-red-400'
                        }
                      >
                        {pair.mutualVisible
                          ? 'MÚTUA VISÍVEL'
                          : pair.aToBStatus === 'indeterminate' ||
                              pair.bToAStatus === 'indeterminate'
                            ? 'INDETERMINADA'
                            : 'OBSTRUÍDA'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      A→B: {pair.aToBStatus} · B→A: {pair.bToAStatus} · {pair.symmetryNote}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Exportações e Remoção Independente */}
      {hasAnyResult && (
        <div className="rounded-md border border-slate-200 p-2.5 space-y-2 dark:border-slate-800">
          <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
            Exportação Técnica
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onExportGeoJson}
              className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>GeoJSON</span>
            </button>
            <button
              type="button"
              onClick={onExportCsv}
              className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>
            {losResult && (
              <button
                type="button"
                onClick={onExportLosSvg}
                className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Route className="h-3.5 w-3.5" />
                <span>SVG Perfil LOS</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExportPng}
              className="flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PNG Cena</span>
            </button>
          </div>
          {viewshedResult && (
            <button
              type="button"
              onClick={onPrepareGdalGeoTiffInfo}
              className="w-full rounded border border-dashed border-slate-300 bg-slate-50 px-2 py-1 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
            >
              GeoTIFF / GDAL Viewshed (integração backend futura preparada)
            </button>
          )}
          <button
            type="button"
            onClick={onRemoveAllVisibility}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-red-200 bg-red-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>REMOVER ANÁLISES DE VISIBILIDADE</span>
          </button>
        </div>
      )}

      {/* Arquitetura preparada para Fase 7.4 (não implementada ainda) */}
      <div className="rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-2.5 text-[10.5px] text-slate-600 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-400">
        <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
          <Layers className="h-3.5 w-3.5 text-slate-500" />
          <span>{urbanIsovistInfo.label}</span>
        </div>
        <p className="mt-1 leading-snug">{urbanIsovistInfo.note}</p>
        <div className="mt-1 flex items-start gap-1 text-[10px] text-slate-500">
          <Info className="mt-0.5 h-3 w-3 shrink-0" />
          <span>Status: preparado na arquitetura (não ativo nesta etapa).</span>
        </div>
      </div>
    </div>
  );
};
