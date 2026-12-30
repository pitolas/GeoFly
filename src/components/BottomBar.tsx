import React from 'react';
import {AlertCircle, Loader2, Ruler} from 'lucide-react';
import type {
  CameraState,
  CoordinateSystem,
  DataStatus,
  ElevationSample,
  MeasurementResult,
} from '../types/geoarch';
import {computeMapScaleRatio, formatCoordinates} from '../utils/crs';

interface BottomBarProps {
  cursorLng: number;
  cursorLat: number;
  camera: CameraState;
  crs: CoordinateSystem;
  measurement: MeasurementResult | null;
  elevationSample: ElevationSample | null;
  status: DataStatus;
  onToggleCrs: () => void;
  onActivateMeasureDistance: () => void;
  onDismissError: () => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  cursorLng,
  cursorLat,
  camera,
  crs,
  measurement,
  elevationSample,
  status,
  onToggleCrs,
  onActivateMeasureDistance,
  onDismissError,
}) => {
  const scale = computeMapScaleRatio(camera.lat, camera.zoom);

  const measureText = measurement
    ? measurement.mode === 'distance'
      ? `Distância: ${
          measurement.totalDistanceMeters >= 1000
            ? `${(measurement.totalDistanceMeters / 1000).toFixed(3)} km`
            : `${measurement.totalDistanceMeters.toFixed(1)} m`
        }`
      : `Área: ${
          measurement.areaSquareMeters >= 10000
            ? `${(measurement.areaSquareMeters / 10000).toFixed(3)} ha`
            : `${measurement.areaSquareMeters.toFixed(1)} m²`
        } · Perím.: ${measurement.perimeterMeters.toFixed(1)} m`
    : null;

  return (
    <footer className="flex h-8 shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-white px-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
      {/* Esquerda: Coordenadas e CRS */}
      <div className="flex items-center gap-3 min-w-0">
        <span
          className="font-mono-tabular truncate text-slate-800 dark:text-slate-200"
          title="Coordenadas geográficas do cursor"
        >
          {formatCoordinates(cursorLng, cursorLat, crs)}
        </span>

        <span className="hidden md:inline text-slate-300 dark:text-slate-700">|</span>

        <button
          type="button"
          onClick={onToggleCrs}
          title="Alternar sistema de referência (WGS 84 ↔ SIRGAS 2000 UTM 24S)"
          className="hidden sm:inline-flex items-center rounded px-1.5 py-0.5 font-mono-tabular font-medium text-teal-700 hover:bg-teal-50 whitespace-nowrap shrink-0 dark:text-teal-400 dark:hover:bg-slate-800"
        >
          {crs === 'EPSG:4326' ? 'WGS 84 (EPSG:4326)' : 'SIRGAS 2000 UTM 24S (EPSG:31984)'}
        </button>

        {/* Escala gráfica e numérica */}
        <div className="hidden lg:flex items-center gap-2 border-l border-slate-200 pl-3 dark:border-slate-800 shrink-0">
          <div className="flex flex-col items-center">
            <div
              className="h-1.5 border-x border-b border-slate-700 dark:border-slate-300"
              style={{width: `${scale.barWidthPx}px`}}
            />
          </div>
          <span className="font-mono-tabular whitespace-nowrap">
            {scale.barLabel} · 1:{scale.ratioDenominator.toLocaleString('pt-BR')}
          </span>
        </div>
      </div>

      {/* Centro/Direita: Medição, Altitude, Zoom e Status */}
      <div className="flex items-center gap-3 shrink-0">
        {measureText ? (
          <span className="font-mono-tabular font-medium text-teal-700 dark:text-teal-400 whitespace-nowrap">
            {measureText}
          </span>
        ) : (
          <button
            type="button"
            onClick={onActivateMeasureDistance}
            className="hidden md:flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-600 hover:bg-slate-100 whitespace-nowrap dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Ruler className="h-3 w-3" />
            <span>Medir</span>
          </button>
        )}

        {elevationSample && (
          <span className="hidden xl:inline font-mono-tabular text-slate-700 dark:text-slate-300 whitespace-nowrap">
            {elevationSample.elevationMeters !== null
              ? `Alt.: ${elevationSample.elevationMeters} m`
              : 'Altitude indisponível'}
          </span>
        )}

        <span className="hidden sm:inline font-mono-tabular text-slate-500 whitespace-nowrap">
          Zoom {camera.zoom.toFixed(1)}
        </span>

        {status.error ? (
          <div className="flex items-center gap-1.5 text-red-600 dark:text-red-400">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="max-w-60 truncate" title={status.error}>
              {status.error}
            </span>
            <button
              type="button"
              onClick={onDismissError}
              className="underline hover:no-underline"
            >
              Fechar
            </button>
          </div>
        ) : status.busy ? (
          <div className="flex items-center gap-1.5 text-teal-700 dark:text-teal-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            <span className="max-w-52 truncate">{status.message}</span>
          </div>
        ) : (
          <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {status.message || 'Pronto'}
          </span>
        )}
      </div>
    </footer>
  );
};
