import * as turf from '@turf/turf';
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type {
  BuildableEnvelopeResult,
  PlatformCutFillGrid,
  PlatformCutFillResult,
  PlatformGeotechParams,
  PlatformMassBalanceResult,
  SlopeCadastreInterference,
  SlopeDaylightStation,
  SlopeLayerVisibility,
  SlopeMethodMetadata,
  SlopeModelParams,
  SlopeModelResult,
  SlopeScenarioRecord,
  SlopeTolerancePreset,
  SlopeTriMeshBuffers,
  SlopeVolumeSummary,
  TechnicalSectionCrossing,
  TechnicalSectionKind,
  TechnicalSectionPoint,
  TechnicalSectionResult,
} from '../types/geoarch';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';
import {type LocalMdtRuntimeDataset} from './localMdtRaster';
import {
  NativeMdtHandleMissingError,
  PLATFORM_BALANCE_BAND_TOLERANCE_M,
  PlatformBudgetExceededError,
} from './platformCutFill';

/**
 * Fase 9.2.7.5 — Modelagem de Taludes, Seções Técnicas e Volumes de Terraplenagem
 *
 * Princípios rigorosos:
 * - Cálculos métricos exclusivamente em EPSG:31984.
 * - Não substitui a interseção real talude × MDT por buffer horizontal uniforme.
 * - Sem dupla contagem: integra exclusivamente fora do domínio da plataforma (célula - plataforma).
 * - Nunca interpola sobre NoData nem fabrica cota fora da extensão do MDT.
 * - Nunca presume estabilidade geotécnica, datum vertical ou autorização fora do lote.
 * - Exagero vertical é estritamente visual e nunca altera volumes ou seções.
 */

export const SLOPE_SAFETY_DISCLAIMER =
  'Simulação técnica preliminar de terraplenagem. Não substitui levantamento topográfico, investigação geotécnica, projeto executivo, dimensionamento de estabilidade ou aprovação municipal.' as const;

export const DEFAULT_SLOPE_MODEL_PARAMS: SlopeModelParams = {
  cutSlopeHPerV: 1.0, // Hipótese ilustrativa 1:1 H:V (não é recomendação geotécnica)
  fillSlopeHPerV: 1.5, // Hipótese ilustrativa 1,5:1 H:V (não é recomendação geotécnica)
  maxSearchDistanceM: 30,
  tolerancePreset: 'standard',
  isIllustrativeDefault: true,
};

export const DEFAULT_SLOPE_LAYER_VISIBILITY: SlopeLayerVisibility = {
  showNaturalMdt: true,
  showPlatform: true,
  showCutSlopes: true,
  showFillSlopes: true,
  showDaylightLines: true,
  showLotBoundary: true,
  showOutsideLotExceedance: true,
  slopeOpacity: 0.72,
  verticalExaggerationVisualOnly: 1.0,
};

export const DEFAULT_SLOPE_MAX_CELLS = 140_000;

export function getToleranceConfig(preset: SlopeTolerancePreset): {
  contourStepM: number;
  rayMarchStepM: number;
  bisectionIterations: number;
  label: string;
} {
  switch (preset) {
    case 'fine':
      return {contourStepM: 0.75, rayMarchStepM: 0.25, bisectionIterations: 14, label: 'Alta (0,25 m)'};
    case 'fast':
      return {contourStepM: 2.0, rayMarchStepM: 0.75, bisectionIterations: 10, label: 'Rápida (0,75 m)'};
    default:
      return {contourStepM: 1.25, rayMarchStepM: 0.5, bisectionIterations: 12, label: 'Padrão (0,50 m)'};
  }
}

function roundNum(val: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function isNoDataVal(val: number, noDataValue: number | null): boolean {
  if (!Number.isFinite(val)) return true;
  if (noDataValue === null) return false;
  if (Number.isNaN(noDataValue)) return Number.isNaN(val);
  const tol = Math.max(1e-5, Math.abs(noDataValue) * 1e-6);
  return Math.abs(val - noDataValue) <= tol;
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Operação de modelagem de taludes cancelada.');
    err.name = 'AbortError';
    throw err;
  }
}

// ============================================================================
// GEOMETRIA PLANAR EM EPSG:31984 (POLÍGONOS COM FUROS, MULTIPARTES E SEGMENTOS)
// ============================================================================

type Pt2 = [number, number];

interface UtmPolygonPart {
  outer: Pt2[]; // anel aberto
  holes: Pt2[][]; // anéis abertos
  bbox: [number, number, number, number];
}

interface UtmSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  edgeIndex: number;
  ringIndex: number;
  isHole: boolean;
}

function signedAreaRing(ring: Pt2[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function toOpenUtmRing(wgsRing: Position[]): Pt2[] {
  const out: Pt2[] = [];
  for (const pos of wgsRing) {
    const u = wgs84ToSirgasUtm24S(pos[0], pos[1]);
    out.push([u.easting, u.northing]);
  }
  if (out.length >= 2) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.abs(f[0] - l[0]) < 1e-7 && Math.abs(f[1] - l[1]) < 1e-7) {
      out.pop();
    }
  }
  return out;
}

function projectPolyToUtm(feature: Feature<Polygon | MultiPolygon>): {
  parts: UtmPolygonPart[];
  totalAreaM2: number;
  bbox: [number, number, number, number];
  segments: UtmSegment[];
} {
  const rawPolys =
    feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;

  const parts: UtmPolygonPart[] = [];
  const segments: UtmSegment[] = [];
  let totalAreaM2 = 0;
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;
  let ringIdx = 0;

  for (const polyCoords of rawPolys) {
    if (!polyCoords.length) continue;
    const outer = toOpenUtmRing(polyCoords[0]);
    if (outer.length < 3) continue;
    // Garante orientação CCW para anel externo
    if (signedAreaRing(outer) < 0) outer.reverse();

    const holes: Pt2[][] = [];
    for (let h = 1; h < polyCoords.length; h++) {
      const hr = toOpenUtmRing(polyCoords[h]);
      if (hr.length < 3) continue;
      // Garante orientação CW para furo
      if (signedAreaRing(hr) > 0) hr.reverse();
      holes.push(hr);
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of outer) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    if (minX < gMinX) gMinX = minX;
    if (minY < gMinY) gMinY = minY;
    if (maxX > gMaxX) gMaxX = maxX;
    if (maxY > gMaxY) gMaxY = maxY;

    let partArea = Math.abs(signedAreaRing(outer));
    for (const hr of holes) {
      partArea -= Math.abs(signedAreaRing(hr));
    }
    totalAreaM2 += Math.max(0, partArea);
    parts.push({outer, holes, bbox: [minX, minY, maxX, maxY]});

    const outerRingIdx = ringIdx++;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i];
      const b = outer[(i + 1) % outer.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6) {
        segments.push({ax: a[0], ay: a[1], bx: b[0], by: b[1], edgeIndex: i, ringIndex: outerRingIdx, isHole: false});
      }
    }
    for (const hr of holes) {
      const hRingIdx = ringIdx++;
      for (let i = 0; i < hr.length; i++) {
        const a = hr[i];
        const b = hr[(i + 1) % hr.length];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6) {
          segments.push({ax: a[0], ay: a[1], bx: b[0], by: b[1], edgeIndex: i, ringIndex: hRingIdx, isHole: true});
        }
      }
    }
  }

  return {
    parts,
    totalAreaM2: Math.max(0, totalAreaM2),
    bbox: [gMinX, gMinY, gMaxX, gMaxY],
    segments,
  };
}

function pointInRing(x: number, y: number, ring: Pt2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-20) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInUtmPoly(x: number, y: number, parts: UtmPolygonPart[]): boolean {
  for (const part of parts) {
    if (x < part.bbox[0] || x > part.bbox[2] || y < part.bbox[1] || y > part.bbox[3]) continue;
    if (!pointInRing(x, y, part.outer)) continue;
    let inHole = false;
    for (const h of part.holes) {
      if (pointInRing(x, y, h)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function closestDistToSegments(
  px: number,
  py: number,
  segments: UtmSegment[],
): {dist: number; cx: number; cy: number; edgeIndex: number; ringIndex: number} {
  let bestDistSq = Infinity;
  let bestCx = px;
  let bestCy = py;
  let bestEdge = -1;
  let bestRing = -1;

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const vx = s.bx - s.ax;
    const vy = s.by - s.ay;
    const lenSq = vx * vx + vy * vy;
    if (lenSq <= 1e-12) continue;
    let t = ((px - s.ax) * vx + (py - s.ay) * vy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = s.ax + t * vx;
    const cy = s.ay + t * vy;
    const dx = px - cx;
    const dy = py - cy;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestCx = cx;
      bestCy = cy;
      bestEdge = s.edgeIndex;
      bestRing = s.ringIndex;
    }
  }
  return {
    dist: Math.sqrt(bestDistSq),
    cx: bestCx,
    cy: bestCy,
    edgeIndex: bestEdge,
    ringIndex: bestRing,
  };
}

// Sutherland-Hodgman clipper rápido contra retângulo axis-aligned em EPSG:31984
function clipRingToRect(ring: Pt2[], minX: number, minY: number, maxX: number, maxY: number): Pt2[] {
  const clipEdge = (pts: Pt2[], inside: (p: Pt2) => boolean, intersect: (a: Pt2, b: Pt2) => Pt2): Pt2[] => {
    if (pts.length === 0) return [];
    const out: Pt2[] = [];
    let prev = pts[pts.length - 1];
    let prevIn = inside(prev);
    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      const currIn = inside(curr);
      if (currIn) {
        if (!prevIn) out.push(intersect(prev, curr));
        out.push(curr);
      } else if (prevIn) {
        out.push(intersect(prev, curr));
      }
      prev = curr;
      prevIn = currIn;
    }
    return out;
  };
  let r = clipEdge(ring, (p) => p[0] >= minX, (a, b) => [minX, a[1] + ((b[1] - a[1]) * (minX - a[0])) / (b[0] - a[0] + 1e-20)]);
  r = clipEdge(r, (p) => p[0] <= maxX, (a, b) => [maxX, a[1] + ((b[1] - a[1]) * (maxX - a[0])) / (b[0] - a[0] + 1e-20)]);
  r = clipEdge(r, (p) => p[1] >= minY, (a, b) => [a[0] + ((b[0] - a[0]) * (minY - a[1])) / (b[1] - a[1] + 1e-20), minY]);
  r = clipEdge(r, (p) => p[1] <= maxY, (a, b) => [a[0] + ((b[0] - a[0]) * (maxY - a[1])) / (b[1] - a[1] + 1e-20), maxY]);
  return r;
}

function rectPolygonOverlapAreaM2(
  parts: UtmPolygonPart[],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): number {
  let area = 0;
  for (const part of parts) {
    if (part.bbox[2] <= minX || part.bbox[0] >= maxX || part.bbox[3] <= minY || part.bbox[1] >= maxY) {
      continue;
    }
    const clippedOuter = clipRingToRect(part.outer, minX, minY, maxX, maxY);
    if (clippedOuter.length < 3) continue;
    let pArea = Math.abs(signedAreaRing(clippedOuter));
    for (const hole of part.holes) {
      const clippedHole = clipRingToRect(hole, minX, minY, maxX, maxY);
      if (clippedHole.length >= 3) {
        pArea -= Math.abs(signedAreaRing(clippedHole));
      }
    }
    area += Math.max(0, pArea);
  }
  const rectArea = (maxX - minX) * (maxY - minY);
  return Math.max(0, Math.min(rectArea, area));
}

function segmentIntersectParam(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number | null {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    return Math.max(0, Math.min(1, t));
  }
  return null;
}

// ============================================================================
// JANELA RASTER NATIVA EM CACHE (MDT OFICIAL 1 m — SEM MISTURAR COM TERRARIUM)
// ============================================================================

interface CachedSlopeRasterWindow {
  key: string;
  c0: number;
  r0: number;
  winW: number;
  winH: number;
  rMinX: number;
  rMaxY: number;
  pixelW: number;
  pixelH: number;
  noDataValue: number | null;
  isNativeResolution: boolean;
  nativeResolutionM: number;
  effectiveResolutionM: number;
  data: Float32Array;
}

const rasterWinCache = new Map<string, CachedSlopeRasterWindow>();
const MAX_RASTER_CACHE = 6;

export function clearSlopeModelingCache(): void {
  rasterWinCache.clear();
}

function sampleWindowValue(win: CachedSlopeRasterWindow, xUtm: number, yUtm: number): {
  status: 'valid' | 'nodata' | 'outside';
  elev: number | null;
} {
  const fCol = (xUtm - win.rMinX) / win.pixelW - 0.5 - win.c0;
  const fRow = (win.rMaxY - yUtm) / win.pixelH - 0.5 - win.r0;

  if (fCol < -0.5 || fRow < -0.5 || fCol > win.winW - 0.5 || fRow > win.winH - 0.5) {
    return {status: 'outside', elev: null};
  }

  // Bilinear estrito: só interpola se TODOS os 4 pixels vizinhos forem válidos (nunca cruza NoData!)
  const cLo = Math.floor(fCol);
  const rLo = Math.floor(fRow);
  const cHi = cLo + 1;
  const rHi = rLo + 1;

  const getCell = (c: number, r: number): {status: 'valid' | 'nodata' | 'outside'; v: number} => {
    if (c < 0 || r < 0 || c >= win.winW || r >= win.winH) return {status: 'outside', v: NaN};
    const v = win.data[r * win.winW + c];
    if (isNoDataVal(v, win.noDataValue)) return {status: 'nodata', v: NaN};
    return {status: 'valid', v};
  };

  // Quando exatamente próximo de um centro ou na borda da janela
  const cNearest = Math.max(0, Math.min(win.winW - 1, Math.round(fCol)));
  const rNearest = Math.max(0, Math.min(win.winH - 1, Math.round(fRow)));

  if (cLo < 0 || rLo < 0 || cHi >= win.winW || rHi >= win.winH) {
    const n = getCell(cNearest, rNearest);
    return n.status === 'valid' ? {status: 'valid', elev: n.v} : {status: n.status, elev: null};
  }

  const v00 = getCell(cLo, rLo);
  const v10 = getCell(cHi, rLo);
  const v01 = getCell(cLo, rHi);
  const v11 = getCell(cHi, rHi);

  if (v00.status !== 'valid' || v10.status !== 'valid' || v01.status !== 'valid' || v11.status !== 'valid') {
    const n = getCell(cNearest, rNearest);
    return n.status === 'valid' ? {status: 'valid', elev: n.v} : {status: n.status, elev: null};
  }

  const tx = Math.max(0, Math.min(1, fCol - cLo));
  const ty = Math.max(0, Math.min(1, fRow - rLo));
  const top = v00.v * (1 - tx) + v10.v * tx;
  const bot = v01.v * (1 - tx) + v11.v * tx;
  return {status: 'valid', elev: top * (1 - ty) + bot * ty};
}

async function loadSlopeRasterWindow(params: {
  dataset: LocalMdtRuntimeDataset;
  searchBboxUtm: [number, number, number, number];
  allowResampledApprox?: boolean;
  maxCells?: number;
  signal?: AbortSignal;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<CachedSlopeRasterWindow> {
  const {dataset, searchBboxUtm, allowResampledApprox = false, signal, onProgress} = params;
  const maxCells = params.maxCells ?? DEFAULT_SLOPE_MAX_CELLS;
  const {metadata, nativeSource} = dataset;
  const hasNative = Boolean(nativeSource);

  if (!hasNative && !allowResampledApprox) {
    throw new NativeMdtHandleMissingError();
  }

  const [rMinX, rMinY, rMaxX, rMaxY] = metadata.bboxSource;
  const srcW = hasNative ? metadata.originalWidth : metadata.width;
  const srcH = hasNative ? metadata.originalHeight : metadata.height;
  const pixelW = (rMaxX - rMinX) / srcW;
  const pixelH = (rMaxY - rMinY) / srcH;
  const nativeResolutionM = Math.max(
    (rMaxX - rMinX) / metadata.originalWidth,
    (rMaxY - rMinY) / metadata.originalHeight,
  );
  const effectiveResolutionM = Math.max(pixelW, pixelH);

  // Margem de 2 pixels para suportar interpolação bilinear nas bordas
  const c0 = Math.max(0, Math.floor((searchBboxUtm[0] - rMinX) / pixelW) - 2);
  const c1 = Math.min(srcW, Math.ceil((searchBboxUtm[2] - rMinX) / pixelW) + 2);
  const r0 = Math.max(0, Math.floor((rMaxY - searchBboxUtm[3]) / pixelH) - 2);
  const r1 = Math.min(srcH, Math.ceil((rMaxY - searchBboxUtm[1]) / pixelH) + 2);

  const winW = Math.max(0, c1 - c0);
  const winH = Math.max(0, r1 - r0);
  const estimatedCells = winW * winH;

  if (estimatedCells > maxCells) {
    throw new PlatformBudgetExceededError(estimatedCells, maxCells);
  }

  const cacheKey = `${dataset.id}|${hasNative ? 'n' : 'r'}|${c0}:${r0}:${c1}:${r1}`;
  const cached = rasterWinCache.get(cacheKey);
  if (cached) return cached;

  checkAbort(signal);
  onProgress?.(
    hasNative
      ? `Lendo janela nativa do MDT (${winW}×${winH} px @ ${effectiveResolutionM.toFixed(2)} m)...`
      : `Lendo janela da grade reduzida (${winW}×${winH} px @ ${effectiveResolutionM.toFixed(2)} m)...`,
    20,
  );

  let data: Float32Array;
  if (winW === 0 || winH === 0) {
    data = new Float32Array(0);
  } else if (hasNative && nativeSource) {
    const rasters = await nativeSource.image.readRasters({
      window: [c0, r0, c1, r1],
      samples: [0],
    });
    checkAbort(signal);
    const band = rasters[0] as Float32Array | Float64Array | Int16Array | Int32Array | Uint16Array | Uint8Array;
    data = band instanceof Float32Array ? band : Float32Array.from(band);
  } else {
    data = new Float32Array(winW * winH);
    const mem = dataset.data;
    for (let r = 0; r < winH; r++) {
      const sr = r0 + r;
      for (let c = 0; c < winW; c++) {
        const sc = c0 + c;
        data[r * winW + c] = mem[sr * metadata.width + sc];
      }
    }
  }

  const win: CachedSlopeRasterWindow = {
    key: cacheKey,
    c0,
    r0,
    winW,
    winH,
    rMinX,
    rMaxY,
    pixelW,
    pixelH,
    noDataValue: metadata.noDataValue,
    isNativeResolution: hasNative,
    nativeResolutionM: roundNum(nativeResolutionM, 3),
    effectiveResolutionM: roundNum(effectiveResolutionM, 3),
    data,
  };

  if (rasterWinCache.size >= MAX_RASTER_CACHE) {
    const oldest = rasterWinCache.keys().next().value;
    if (oldest) rasterWinCache.delete(oldest);
  }
  rasterWinCache.set(cacheKey, win);
  return win;
}

// ============================================================================
// CÁLCULO GEOMÉTRICO DE BALANÇO DE MASSAS OPCIONAL (NUNCA PRESUMIDO)
// ============================================================================

function computeOptionalMassBalance(
  totalCutM3: number,
  totalFillM3: number,
  geotech?: PlatformGeotechParams | null,
): PlatformMassBalanceResult {
  const b = geotech?.bulkingFactor ?? null;
  const c = geotech?.compactionFactor ?? null;
  const lossPct = geotech?.lossPct ?? null;
  const borrow = geotech?.borrowMaterialM3 ?? null;
  const hasAny = b !== null || c !== null || lossPct !== null || borrow !== null;

  if (!hasAny) {
    return {
      hasGeotechParams: false,
      cutInSituM3: roundNum(totalCutM3, 2),
      cutBulkedM3: null,
      fillCompactedGeomM3: roundNum(totalFillM3, 2),
      fillRequiredBankM3: null,
      lossM3: null,
      usableCutM3: null,
      surplusM3: null,
      borrowNeededM3: null,
      note: 'Fatores geotécnicos não informados: volumes reportados exclusivamente como geometria bruta (corte no estado natural e aterro no volume geométrico compactado — não presumir equivalência).',
    };
  }

  const cutBulkedM3 = b !== null && b > 0 ? totalCutM3 * b : null;
  const fillRequiredBankM3 = c !== null && c > 0 ? totalFillM3 / c : null;
  const lossFactor = lossPct !== null && lossPct >= 0 && lossPct < 100 ? lossPct / 100 : 0;
  const lossM3 = lossPct !== null ? totalCutM3 * lossFactor : null;
  const usableCutM3 = totalCutM3 * (1 - lossFactor) + (borrow ?? 0);
  const net = fillRequiredBankM3 !== null ? usableCutM3 - fillRequiredBankM3 : usableCutM3 - totalFillM3;

  return {
    hasGeotechParams: true,
    cutInSituM3: roundNum(totalCutM3, 2),
    cutBulkedM3: cutBulkedM3 !== null ? roundNum(cutBulkedM3, 2) : null,
    fillCompactedGeomM3: roundNum(totalFillM3, 2),
    fillRequiredBankM3: fillRequiredBankM3 !== null ? roundNum(fillRequiredBankM3, 2) : null,
    lossM3: lossM3 !== null ? roundNum(lossM3, 2) : null,
    usableCutM3: roundNum(usableCutM3, 2),
    surplusM3: net > 0 ? roundNum(net, 2) : 0,
    borrowNeededM3: net < 0 ? roundNum(-net, 2) : 0,
    note: 'Balanço ajustado com fatores informados manualmente pelo usuário (sem validação geotécnica de laboratório).',
  };
}

// ============================================================================
// CONSTRUÇÃO DE MALHAS TRIANGULADAS REAIS (BUFFER GEOMETRY — SEM INSTANCED)
// ============================================================================

function buildGridTriMesh(
  originX: number,
  originY: number,
  cols: number,
  rows: number,
  xs: Float64Array,
  ys: Float64Array,
  zs: Float64Array,
  mask: Uint8Array,
): SlopeTriMeshBuffers {
  const vertIndex = new Int32Array(cols * rows).fill(-1);
  const posArr: number[] = [];
  const idxArr: number[] = [];

  const getOrCreateVert = (k: number): number => {
    let vi = vertIndex[k];
    if (vi === -1) {
      vi = posArr.length / 3;
      vertIndex[k] = vi;
      posArr.push(xs[k] - originX, zs[k], -(ys[k] - originY));
    }
    return vi;
  };

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const k00 = r * cols + c;
      const k10 = k00 + 1;
      const k01 = k00 + cols;
      const k11 = k01 + 1;
      const m00 = mask[k00];
      const m10 = mask[k10];
      const m01 = mask[k01];
      const m11 = mask[k11];

      if (m00 && m10 && m01) {
        const i00 = getOrCreateVert(k00);
        const i10 = getOrCreateVert(k10);
        const i01 = getOrCreateVert(k01);
        idxArr.push(i00, i01, i10);
      }
      if (m10 && m11 && m01) {
        const i10 = getOrCreateVert(k10);
        const i11 = getOrCreateVert(k11);
        const i01 = getOrCreateVert(k01);
        idxArr.push(i10, i01, i11);
      }
    }
  }

  return {
    positions: new Float32Array(posArr),
    indices: new Uint32Array(idxArr),
    triangleCount: Math.floor(idxArr.length / 3),
  };
}

function emptyTriMesh(): SlopeTriMeshBuffers {
  return {positions: new Float32Array(0), indices: new Uint32Array(0), triangleCount: 0};
}

// ============================================================================
// MOTOR PRINCIPAL: MODELAGEM DE TALUDES E INTERSEÇÃO COM O MDT (FASE 9.2.7.5)
// ============================================================================

export async function computeSlopeModel(params: {
  dataset: LocalMdtRuntimeDataset;
  platformResult: PlatformCutFillResult;
  platformFeature: Feature<Polygon | MultiPolygon>;
  lotFeature: Feature<Polygon | MultiPolygon>;
  slopeParams: SlopeModelParams;
  geotechParams?: PlatformGeotechParams | null;
  allowResampledApprox?: boolean;
  maxCells?: number;
  signal?: AbortSignal;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<SlopeModelResult> {
  const {
    dataset,
    platformResult,
    platformFeature,
    lotFeature,
    geotechParams,
    allowResampledApprox = false,
    signal,
    onProgress,
  } = params;

  const slopeParams: SlopeModelParams = {
    cutSlopeHPerV: Math.max(0.1, Math.min(10, Number(params.slopeParams.cutSlopeHPerV) || 1)),
    fillSlopeHPerV: Math.max(0.1, Math.min(10, Number(params.slopeParams.fillSlopeHPerV) || 1.5)),
    maxSearchDistanceM: Math.max(2, Math.min(120, Number(params.slopeParams.maxSearchDistanceM) || 30)),
    tolerancePreset: params.slopeParams.tolerancePreset ?? 'standard',
    isIllustrativeDefault: Boolean(params.slopeParams.isIllustrativeDefault),
  };

  const tolCfg = getToleranceConfig(slopeParams.tolerancePreset);
  const zPlat = platformResult.platformElevationM;

  checkAbort(signal);
  onProgress?.('Projetando plataforma e lote em EPSG:31984...', 5);

  const platProj = projectPolyToUtm(platformFeature);
  const lotProj = projectPolyToUtm(lotFeature);
  if (platProj.parts.length === 0 || platProj.segments.length === 0) {
    throw new Error('A geometria da plataforma não possui contorno válido em EPSG:31984.');
  }

  const searchDist = slopeParams.maxSearchDistanceM;
  const searchBboxUtm: [number, number, number, number] = [
    Math.min(platProj.bbox[0], lotProj.bbox[0]) - searchDist,
    Math.min(platProj.bbox[1], lotProj.bbox[1]) - searchDist,
    Math.max(platProj.bbox[2], lotProj.bbox[2]) + searchDist,
    Math.max(platProj.bbox[3], lotProj.bbox[3]) + searchDist,
  ];

  // Carrega janela mínima do MDT nativo (respeitando handle ausente e orçamento de células)
  const win = await loadSlopeRasterWindow({
    dataset,
    searchBboxUtm,
    allowResampledApprox,
    maxCells: params.maxCells,
    signal,
    onProgress,
  });

  // Limite exato de avaliação de células para evitar trabalho desnecessário fora do alcance de busca
  const evalMinX = platProj.bbox[0] - searchDist;
  const evalMaxX = platProj.bbox[2] + searchDist;
  const evalMinY = platProj.bbox[1] - searchDist;
  const evalMaxY = platProj.bbox[3] + searchDist;

  const cellAreaM2 = win.pixelW * win.pixelH;
  const invCutSlope = 1 / slopeParams.cutSlopeHPerV;
  const invFillSlope = 1 / slopeParams.fillSlopeHPerV;

  // Coleta buffers da grade para malhas trianguladas consistentes e cálculos sem dupla contagem
  const cStart = Math.max(0, Math.floor((evalMinX - win.rMinX) / win.pixelW) - win.c0);
  const cEnd = Math.min(win.winW - 1, Math.ceil((evalMaxX - win.rMinX) / win.pixelW) - win.c0);
  const rStart = Math.max(0, Math.floor((win.rMaxY - evalMaxY) / win.pixelH) - win.r0);
  const rEnd = Math.min(win.winH - 1, Math.ceil((win.rMaxY - evalMinY) / win.pixelH) - win.r0);

  const gCols = Math.max(0, cEnd - cStart + 1);
  const gRows = Math.max(0, rEnd - rStart + 1);
  const gTotal = gCols * gRows;

  const xs = new Float64Array(gTotal);
  const ys = new Float64Array(gTotal);
  const zMdt = new Float64Array(gTotal);
  const zCutMesh = new Float64Array(gTotal);
  const zFillMesh = new Float64Array(gTotal);
  const zExceedMesh = new Float64Array(gTotal);

  const terrainMask = new Uint8Array(gTotal);
  const cutMask = new Uint8Array(gTotal);
  const fillMask = new Uint8Array(gTotal);
  const exceedMask = new Uint8Array(gTotal);

  let slopeCutM3 = 0;
  let slopeFillM3 = 0;
  let slopeCutAreaM2 = 0;
  let slopeFillAreaM2 = 0;
  let maxSlopeCutDepthM = 0;
  let maxSlopeFillHeightM = 0;

  let insideLotAreaM2 = 0;
  let outsideLotAreaM2 = 0;
  let maxExceedanceDistM = 0;
  const affectedBoundarySet = new Set<number>();

  let validTerrainCells = 0;
  let noDataCells = 0;
  let outsideRasterCells = 0;
  let noDataAreaM2 = 0;
  let outsideRasterAreaM2 = 0;

  const cutPolys: Feature<Polygon>[] = [];
  const fillPolys: Feature<Polygon>[] = [];
  const exceedPolys: Feature<Polygon>[] = [];
  const noDataPolys: Feature<Polygon>[] = [];

  const maxVectorCells = 2600;
  let cutPolyCount = 0;
  let fillPolyCount = 0;
  let noDataPolyCount = 0;

  onProgress?.('Calculando distância euclidiana e volumes de taludes...', 42);

  for (let lr = 0; lr < gRows; lr++) {
    if (lr % 20 === 0) {
      checkAbort(signal);
      if (lr > 0 && lr % 60 === 0) {
        await new Promise((res) => setTimeout(res, 0));
      }
      onProgress?.(
        'Interseccionando planos inclinados com o MDT...',
        42 + Math.round((lr / Math.max(1, gRows)) * 30),
      );
    }

    const wr = rStart + lr;
    const gr = win.r0 + wr;
    const cy = win.rMaxY - (gr + 0.5) * win.pixelH;
    const y0 = cy - win.pixelH * 0.5;
    const y1 = cy + win.pixelH * 0.5;

    for (let lc = 0; lc < gCols; lc++) {
      const wc = cStart + lc;
      const gc = win.c0 + wc;
      const cx = win.rMinX + (gc + 0.5) * win.pixelW;
      const x0 = cx - win.pixelW * 0.5;
      const x1 = cx + win.pixelW * 0.5;
      const k = lr * gCols + lc;

      xs[k] = cx;
      ys[k] = cy;

      const raw = wr < win.winH && wc < win.winW ? win.data[wr * win.winW + wc] : NaN;
      const outside = wr < 0 || wr >= win.winH || wc < 0 || wc >= win.winW;
      const nodata = !outside && isNoDataVal(raw, win.noDataValue);

      if (!outside && !nodata) {
        zMdt[k] = raw;
        terrainMask[k] = 1;
      }

      // Verifica área da célula já pertencente à plataforma (para proteção estrita contra dupla contagem)
      const nearPlatBbox =
        x1 > platProj.bbox[0] &&
        x0 < platProj.bbox[2] &&
        y1 > platProj.bbox[1] &&
        y0 < platProj.bbox[3];

      let platOverlapM2 = 0;
      if (nearPlatBbox) {
        const cIn = pointInUtmPoly(cx, cy, platProj.parts);
        const minDistObj = closestDistToSegments(cx, cy, platProj.segments);
        const halfDiag = Math.hypot(win.pixelW, win.pixelH) * 0.55;
        if (minDistObj.dist <= halfDiag) {
          platOverlapM2 = rectPolygonOverlapAreaM2(platProj.parts, x0, y0, x1, y1);
        } else if (cIn) {
          platOverlapM2 = cellAreaM2;
        }
      }

      const extAreaM2 = Math.max(0, cellAreaM2 - platOverlapM2);
      if (extAreaM2 <= 1e-4) continue; // célula 100% dentro da plataforma (já computada na Fase 9.2.7.4!)

      // Distância euclidiana real até o contorno mais próximo da plataforma
      const nearSeg = closestDistToSegments(cx, cy, platProj.segments);
      const distToEdge = nearSeg.dist;
      if (distToEdge > searchDist) continue;

      if (outside) {
        outsideRasterCells += 1;
        outsideRasterAreaM2 += extAreaM2;
        continue;
      }
      if (nodata) {
        noDataCells += 1;
        noDataAreaM2 += extAreaM2;
        if (noDataPolyCount < 600) {
          noDataPolyCount += 1;
          noDataPolys.push(makeUtmCellFeature(x0, y0, x1, y1, {_sl_kind: 'nodata'}));
        }
        continue;
      }

      validTerrainCells += 1;

      const zCutSurf = zPlat + distToEdge * invCutSlope;
      const zFillSurf = zPlat - distToEdge * invFillSlope;
      const hCut = raw - zCutSurf;
      const hFill = zFillSurf - raw;

      const isCut = hCut > PLATFORM_BALANCE_BAND_TOLERANCE_M;
      const isFill = !isCut && hFill > PLATFORM_BALANCE_BAND_TOLERANCE_M;

      if (!isCut && !isFill) continue;

      const depth = isCut ? hCut : hFill;
      if (isCut) {
        cutMask[k] = 1;
        zCutMesh[k] = zCutSurf;
        slopeCutAreaM2 += extAreaM2;
        slopeCutM3 += depth * extAreaM2;
        if (depth > maxSlopeCutDepthM) maxSlopeCutDepthM = depth;
        if (cutPolyCount < maxVectorCells) {
          cutPolyCount += 1;
          cutPolys.push(
            makeUtmCellFeature(x0, y0, x1, y1, {
              _sl_kind: 'cut',
              _sl_depth_m: roundNum(depth, 2),
              _sl_dist_m: roundNum(distToEdge, 2),
              _sl_elev_m: roundNum(zCutSurf, 2),
            }),
          );
        }
      } else {
        fillMask[k] = 1;
        zFillMesh[k] = zFillSurf;
        slopeFillAreaM2 += extAreaM2;
        slopeFillM3 += depth * extAreaM2;
        if (depth > maxSlopeFillHeightM) maxSlopeFillHeightM = depth;
        if (fillPolyCount < maxVectorCells) {
          fillPolyCount += 1;
          fillPolys.push(
            makeUtmCellFeature(x0, y0, x1, y1, {
              _sl_kind: 'fill',
              _sl_depth_m: roundNum(depth, 2),
              _sl_dist_m: roundNum(distToEdge, 2),
              _sl_elev_m: roundNum(zFillSurf, 2),
            }),
          );
        }
      }

      // Verifica limite cadastral do lote (com ou sem extrapolação)
      const insideLot = pointInUtmPoly(cx, cy, lotProj.parts);
      if (insideLot) {
        insideLotAreaM2 += extAreaM2;
      } else {
        outsideLotAreaM2 += extAreaM2;
        exceedMask[k] = 1;
        zExceedMesh[k] = isCut ? zCutSurf : zFillSurf;
        const lotDist = closestDistToSegments(cx, cy, lotProj.segments);
        if (lotDist.dist > maxExceedanceDistM) maxExceedanceDistM = lotDist.dist;
        if (lotDist.edgeIndex >= 0) affectedBoundarySet.add(lotDist.edgeIndex);
        if (exceedPolys.length < 1800) {
          exceedPolys.push(
            makeUtmCellFeature(x0, y0, x1, y1, {
              _sl_kind: isCut ? 'exceed-cut' : 'exceed-fill',
              _sl_dist_out_m: roundNum(lotDist.dist, 2),
            }),
          );
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Ray-marching no contorno da plataforma para traçar linhas de encontro exatas
  // --------------------------------------------------------------------------
  onProgress?.('Traçando linhas de encontro (daylight) com o MDT...', 76);

  const stations: SlopeDaylightStation[] = [];
  const daylightLines: Feature<LineString>[] = [];
  let maxCutRunM = 0;
  let maxFillRunM = 0;
  let unresolvedStationCount = 0;
  let noDataStationCount = 0;

  const marchRing = (ring: Pt2[], ringIndex: number, isHole: boolean) => {
    const n = ring.length;
    if (n < 3) return;
    let ringStationIdx = 0;
    let cumDist = 0;
    let currentLineUtm: [number, number][] = [];
    let currentLineType: 'cut' | 'fill' | null = null;

    const flushLine = () => {
      if (currentLineUtm.length >= 2 && currentLineType) {
        daylightLines.push({
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: currentLineUtm.map(([x, y]) => sirgasUtm24SToWgs84(x, y)),
          },
          properties: {
            _sl_kind: currentLineType === 'cut' ? 'daylight-cut' : 'daylight-fill',
            _sl_ring: ringIndex,
            _sl_is_hole: isHole,
          },
        });
      }
      currentLineUtm = [];
      currentLineType = null;
    };

    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      const edgeLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (edgeLen < 1e-4) continue;
      // Para anel externo CCW, normal para fora (direita do vetor A->B) = (dy, -dx)/len
      // Para furo CW, normal para dentro do furo (também fora da plataforma) = (dy, -dx)/len!
      const nx = (b[1] - a[1]) / edgeLen;
      const ny = -(b[0] - a[0]) / edgeLen;
      const subSteps = Math.max(1, Math.ceil(edgeLen / tolCfg.contourStepM));

      for (let s = 0; s < subSteps; s++) {
        const t = s / subSteps;
        const ex = a[0] + t * (b[0] - a[0]);
        const ey = a[1] + t * (b[1] - a[1]);
        const stDist = cumDist + t * edgeLen;

        const edgeSample = sampleWindowValue(win, ex, ey);
        if (edgeSample.status !== 'valid' || edgeSample.elev === null) {
          noDataStationCount += 1;
          flushLine();
          stations.push({
            ringIndex,
            stationIndex: ringStationIdx++,
            stationDistM: roundNum(stDist, 2),
            type: edgeSample.status === 'outside' ? 'outside' : 'nodata',
            edgeUtm: [ex, ey],
            edgeWgs84: sirgasUtm24SToWgs84(ex, ey),
            edgeTerrainElevM: null,
            daylightUtm: null,
            daylightWgs84: null,
            daylightElevM: null,
            runDistM: null,
            slopeHPerV: null,
            exceedsLot: false,
            exceedanceDistM: 0,
            note: edgeSample.status === 'outside' ? 'Borda fora da cobertura do MDT.' : 'Pixel NoData na borda da plataforma.',
          });
          continue;
        }

        const edgeDz = edgeSample.elev - zPlat;
        if (Math.abs(edgeDz) <= PLATFORM_BALANCE_BAND_TOLERANCE_M) {
          flushLine();
          stations.push({
            ringIndex,
            stationIndex: ringStationIdx++,
            stationDistM: roundNum(stDist, 2),
            type: 'balance',
            edgeUtm: [ex, ey],
            edgeWgs84: sirgasUtm24SToWgs84(ex, ey),
            edgeTerrainElevM: roundNum(edgeSample.elev, 3),
            daylightUtm: [ex, ey],
            daylightWgs84: sirgasUtm24SToWgs84(ex, ey),
            daylightElevM: roundNum(zPlat, 3),
            runDistM: 0,
            slopeHPerV: null,
            exceedsLot: false,
            exceedanceDistM: 0,
            note: null,
          });
          continue;
        }

        const isCut = edgeDz > 0;
        const slopeHPerV = isCut ? slopeParams.cutSlopeHPerV : slopeParams.fillSlopeHPerV;
        const fAt = (d: number): {ok: boolean; val: number; elev: number | null; status: 'valid' | 'nodata' | 'outside'} => {
          const sx = ex + nx * d;
          const sy = ey + ny * d;
          const samp = sampleWindowValue(win, sx, sy);
          if (samp.status !== 'valid' || samp.elev === null) {
            return {ok: false, val: 0, elev: null, status: samp.status};
          }
          const zSlope = isCut ? zPlat + d / slopeHPerV : zPlat - d / slopeHPerV;
          return {ok: true, val: samp.elev - zSlope, elev: samp.elev, status: 'valid'};
        };

        let prevD = 0;
        let prevVal = edgeDz;
        let foundD: number | null = null;
        let foundElev: number | null = null;
        let stoppedReason: 'nodata' | 'outside' | 'unresolved' | null = null;

        for (let d = tolCfg.rayMarchStepM; d <= searchDist + 1e-6; d += tolCfg.rayMarchStepM) {
          const clampedD = Math.min(d, searchDist);
          const cur = fAt(clampedD);
          if (!cur.ok) {
            stoppedReason = cur.status === 'outside' ? 'outside' : 'nodata';
            break;
          }
          if ((isCut && cur.val <= 0) || (!isCut && cur.val >= 0)) {
            // Refinamento por bisseção para máxima precisão na linha de encontro
            let lo = prevD;
            let hi = clampedD;
            let hiElev = cur.elev ?? zPlat;
            for (let it = 0; it < tolCfg.bisectionIterations; it++) {
              const mid = (lo + hi) * 0.5;
              const m = fAt(mid);
              if (!m.ok) break;
              if ((isCut && m.val <= 0) || (!isCut && m.val >= 0)) {
                hi = mid;
                hiElev = m.elev ?? hiElev;
              } else {
                lo = mid;
              }
            }
            foundD = (lo + hi) * 0.5;
            foundElev = hiElev;
            break;
          }
          prevD = clampedD;
          prevVal = cur.val;
          if (clampedD >= searchDist) break;
        }
        void prevVal;

        if (foundD !== null) {
          const dx = ex + nx * foundD;
          const dy = ey + ny * foundD;
          const outsideLot = !pointInUtmPoly(dx, dy, lotProj.parts);
          const lotDist = outsideLot ? closestDistToSegments(dx, dy, lotProj.segments).dist : 0;
          if (outsideLot && lotDist > maxExceedanceDistM) maxExceedanceDistM = lotDist;
          if (isCut && foundD > maxCutRunM) maxCutRunM = foundD;
          if (!isCut && foundD > maxFillRunM) maxFillRunM = foundD;

          const lineType: 'cut' | 'fill' = isCut ? 'cut' : 'fill';
          if (currentLineType && currentLineType !== lineType) {
            flushLine();
          }
          currentLineType = lineType;
          currentLineUtm.push([dx, dy]);

          stations.push({
            ringIndex,
            stationIndex: ringStationIdx++,
            stationDistM: roundNum(stDist, 2),
            type: lineType,
            edgeUtm: [ex, ey],
            edgeWgs84: sirgasUtm24SToWgs84(ex, ey),
            edgeTerrainElevM: roundNum(edgeSample.elev, 3),
            daylightUtm: [dx, dy],
            daylightWgs84: sirgasUtm24SToWgs84(dx, dy),
            daylightElevM: roundNum(foundElev ?? zPlat, 3),
            runDistM: roundNum(foundD, 3),
            slopeHPerV,
            exceedsLot: outsideLot,
            exceedanceDistM: roundNum(lotDist, 3),
            note: outsideLot ? 'Pé/crista do talude ultrapassa a divisa cadastral.' : null,
          });
        } else {
          flushLine();
          if (stoppedReason === 'nodata' || stoppedReason === 'outside') {
            noDataStationCount += 1;
          } else {
            unresolvedStationCount += 1;
          }
          stations.push({
            ringIndex,
            stationIndex: ringStationIdx++,
            stationDistM: roundNum(stDist, 2),
            type: stoppedReason ?? 'unresolved',
            edgeUtm: [ex, ey],
            edgeWgs84: sirgasUtm24SToWgs84(ex, ey),
            edgeTerrainElevM: roundNum(edgeSample.elev, 3),
            daylightUtm: null,
            daylightWgs84: null,
            daylightElevM: null,
            runDistM: null,
            slopeHPerV,
            exceedsLot: false,
            exceedanceDistM: 0,
            note:
              stoppedReason === 'nodata'
                ? 'Busca interrompida por NoData no MDT.'
                : stoppedReason === 'outside'
                  ? 'Busca interrompida na borda do MDT.'
                  : `Encontro não atingido em ${searchDist.toFixed(1)} m.`,
          });
        }
      }
      cumDist += edgeLen;
    }
    flushLine();
  };

  let rIdx = 0;
  for (const part of platProj.parts) {
    marchRing(part.outer, rIdx++, false);
    for (const h of part.holes) {
      marchRing(h, rIdx++, true);
    }
  }

  // Origem local para malhas 3D alinhada com Fase 9.2.7.4
  const originWgs84 = turf.centroid(platformFeature).geometry.coordinates as [number, number];
  const originUtm = wgs84ToSirgasUtm24S(originWgs84[0], originWgs84[1]);

  onProgress?.('Gerando malhas trianguladas 3D...', 90);

  const terrainMesh =
    gTotal > 0 && gTotal <= 250_000
      ? buildGridTriMesh(originUtm.easting, originUtm.northing, gCols, gRows, xs, ys, zMdt, terrainMask)
      : emptyTriMesh();
  const cutSlopesMesh =
    gTotal > 0 && gTotal <= 250_000
      ? buildGridTriMesh(originUtm.easting, originUtm.northing, gCols, gRows, xs, ys, zCutMesh, cutMask)
      : emptyTriMesh();
  const fillSlopesMesh =
    gTotal > 0 && gTotal <= 250_000
      ? buildGridTriMesh(originUtm.easting, originUtm.northing, gCols, gRows, xs, ys, zFillMesh, fillMask)
      : emptyTriMesh();
  const exceedanceMesh =
    gTotal > 0 && gTotal <= 250_000
      ? buildGridTriMesh(originUtm.easting, originUtm.northing, gCols, gRows, xs, ys, zExceedMesh, exceedMask)
      : emptyTriMesh();

  // Consolidação de volumes (protegido contra dupla contagem!)
  const platCutM3 = platformResult.summary.cutVolumeInSituM3;
  const platFillM3 = platformResult.summary.fillVolumeCompactedM3;
  const totalCutM3 = platCutM3 + slopeCutM3;
  const totalFillM3 = platFillM3 + slopeFillM3;
  const totalGeomBalance = totalFillM3 - totalCutM3;

  const totalSampled = validTerrainCells + noDataCells + outsideRasterCells;
  const coveragePct = totalSampled > 0 ? (validTerrainCells / totalSampled) * 100 : 100;

  const lotBoundaryLines: Feature<LineString>[] = [];
  for (const part of lotProj.parts) {
    const closed = [...part.outer, part.outer[0]];
    lotBoundaryLines.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: closed.map(([x, y]) => sirgasUtm24SToWgs84(x, y)),
      },
      properties: {_sl_kind: 'lot-boundary'},
    });
  }

  const warnings: string[] = [];
  if (!win.isNativeResolution) {
    warnings.push(
      `Modelagem executada sobre grade reduzida (${win.effectiveResolutionM.toFixed(2)} m) por opção explícita — não equivale à leitura nativa de 1 m.`,
    );
  }
  if (!dataset.metadata.verticalDatumDeclared) {
    warnings.push(
      'Referencial vertical não declarado nos metadados do GeoTIFF; não presumido como EGM96 ou altitude ortométrica oficial.',
    );
  }
  if (slopeParams.isIllustrativeDefault) {
    warnings.push(
      `Inclinações (${slopeParams.cutSlopeHPerV}:1 corte / ${slopeParams.fillSlopeHPerV}:1 aterro H:V) são hipóteses ilustrativas — não representam recomendação geotécnica.`,
    );
  }
  if (outsideLotAreaM2 > 0.05) {
    warnings.push(
      `Taludes ultrapassam a divisa cadastral em ${outsideLotAreaM2.toFixed(1)} m² (distância máxima ${maxExceedanceDistM.toFixed(2)} m, ${affectedBoundarySet.size} trecho(s) de divisa afetado(s)). Não se presume autorização para intervenção fora do lote.`,
    );
  }
  if (unresolvedStationCount > 0) {
    warnings.push(
      `${unresolvedStationCount} estação(ões) do contorno não atingiram o terreno natural dentro da distância máxima de busca (${searchDist.toFixed(1)} m).`,
    );
  }
  if (noDataCells > 0 || noDataStationCount > 0) {
    warnings.push(
      `${noDataAreaM2.toFixed(1)} m² com NoData na faixa externa dos taludes — excluídos sem interpolação e sem atribuição de volume zero.`,
    );
  }

  const methodMetadata: SlopeMethodMetadata = {
    methodName: 'Distância euclidiana exata ao contorno + ray-marching com bisseção (EPSG:31984)',
    description:
      'Para cada célula externa à plataforma em EPSG:31984, calcula a distância euclidiana mínima ao contorno exato (incluindo furos e multipartes), avalia as superfícies z_corte = z_plat + d/(H:V) e z_aterro = z_plat - d/(H:V) contra a cota real do MDT e rastreia as linhas de encontro (daylight) por ray-marching com bisseção.',
    contourStepM: tolCfg.contourStepM,
    rayMarchStepM: tolCfg.rayMarchStepM,
    bisectionIterations: tolCfg.bisectionIterations,
    gridCellWidthM: roundNum(win.pixelW, 3),
    gridCellHeightM: roundNum(win.pixelH, 3),
    integrationRule: 'Somatório métrico (Δz × área externa efetiva da célula)',
    doubleCountProtection:
      'Células sobrepostas à borda da plataforma têm a área interna exata subtraída (Sutherland-Hodgman) — interseção nula entre volumes da plataforma e volumes dos taludes.',
    limitations: [
      'Não substitui análise de estabilidade de taludes (equilíbrio limite, Bishop, Spencer ou elementos finitos).',
      'Não modela bermas intermediárias, drenagem superficial, muros de arrimo, solo grampeado ou cortinas atirantadas.',
      'Resolução espacial de 1 m do MDT não garante acurácia altimétrica de 1 m (nem datum vertical oficial).',
    ],
  };

  onProgress?.('Concluído.', 100);

  return {
    lotId: platformResult.lotId,
    cadastralCode: platformResult.cadastralCode,
    crs: 'EPSG:31984',
    displayCrs: 'EPSG:4326',
    domainKind: platformResult.domainKind,
    domainLabel: platformResult.domainLabel,
    platformElevationM: zPlat,
    params: slopeParams,
    sourceName: dataset.metadata.fileName,
    sourceEpsg: dataset.projCrs,
    verticalDatum: dataset.metadata.verticalDatum,
    verticalDatumDeclared: dataset.metadata.verticalDatumDeclared,
    isNativeResolution: win.isNativeResolution,
    nativeResolutionM: win.nativeResolutionM,
    effectiveResolutionM: win.effectiveResolutionM,
    originWgs84,
    volumes: {
      platformCutM3: roundNum(platCutM3, 2),
      platformFillM3: roundNum(platFillM3, 2),
      slopeCutM3: roundNum(slopeCutM3, 2),
      slopeFillM3: roundNum(slopeFillM3, 2),
      totalCutM3: roundNum(totalCutM3, 2),
      totalFillM3: roundNum(totalFillM3, 2),
      totalGeometricBalanceM3: roundNum(totalGeomBalance, 2),
      platformCutAreaM2: platformResult.summary.cutAreaM2,
      platformFillAreaM2: platformResult.summary.fillAreaM2,
      slopeCutAreaM2: roundNum(slopeCutAreaM2, 2),
      slopeFillAreaM2: roundNum(slopeFillAreaM2, 2),
      maxSlopeCutDepthM: roundNum(maxSlopeCutDepthM, 3),
      maxSlopeFillHeightM: roundNum(maxSlopeFillHeightM, 3),
      massBalance: computeOptionalMassBalance(totalCutM3, totalFillM3, geotechParams),
    },
    cadastre: {
      lotAreaM2: roundNum(lotProj.totalAreaM2, 2),
      insideLotAreaM2: roundNum(insideLotAreaM2, 2),
      outsideLotAreaM2: roundNum(outsideLotAreaM2, 2),
      exceedsLotBoundary: outsideLotAreaM2 > 0.05,
      maxExceedanceDistM: roundNum(maxExceedanceDistM, 3),
      affectedBoundaryIndices: Array.from(affectedBoundarySet).sort((a, b) => a - b),
      affectedBoundaryCount: affectedBoundarySet.size,
      noDataAreaM2: roundNum(noDataAreaM2, 2),
      outsideRasterAreaM2: roundNum(outsideRasterAreaM2, 2),
      validTerrainCells,
      noDataCells,
      outsideRasterCells,
      coveragePct: roundNum(coveragePct, 1),
    },
    stations,
    maxCutRunM: roundNum(maxCutRunM, 3),
    maxFillRunM: roundNum(maxFillRunM, 3),
    unresolvedStationCount,
    noDataStationCount,
    meshes: {
      terrain: terrainMesh,
      cutSlopes: cutSlopesMesh,
      fillSlopes: fillSlopesMesh,
      exceedanceSlopes: exceedanceMesh,
    },
    mapGeoJson: {
      platformBoundary: {type: 'FeatureCollection', features: [platformFeature]},
      lotBoundary: {type: 'FeatureCollection', features: lotBoundaryLines},
      cutSlopePolygons: {type: 'FeatureCollection', features: cutPolys},
      fillSlopePolygons: {type: 'FeatureCollection', features: fillPolys},
      daylightLines: {type: 'FeatureCollection', features: daylightLines},
      exceedancePolygons: {type: 'FeatureCollection', features: exceedPolys},
      noDataCells: {type: 'FeatureCollection', features: noDataPolys},
    },
    methodMetadata,
    warnings,
    disclaimer: SLOPE_SAFETY_DISCLAIMER,
    normativeValidationStatus: 'not-validated',
    computedAt: new Date().toISOString(),
  };
}

function makeUtmCellFeature(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  props: Record<string, unknown>,
): Feature<Polygon> {
  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          sirgasUtm24SToWgs84(x0, y0),
          sirgasUtm24SToWgs84(x1, y0),
          sirgasUtm24SToWgs84(x1, y1),
          sirgasUtm24SToWgs84(x0, y1),
          sirgasUtm24SToWgs84(x0, y0),
        ],
      ],
    },
    properties: props,
  };
}

// ============================================================================
// SEÇÕES TÉCNICAS (LONGITUDINAL, TRANSVERSAL E LIVRE)
// ============================================================================

export function buildAutoSectionLineCoords(
  feature: Feature<Polygon | MultiPolygon>,
  kind: 'longitudinal' | 'transversal',
  extendM = 25,
): [Position, Position] {
  const proj = projectPolyToUtm(feature);
  const pts: Pt2[] = [];
  for (const p of proj.parts) pts.push(...p.outer);
  if (pts.length < 2) {
    const c = turf.centroid(feature).geometry.coordinates as [number, number];
    return [c, c];
  }

  let meanX = 0;
  let meanY = 0;
  for (const [x, y] of pts) {
    meanX += x;
    meanY += y;
  }
  meanX /= pts.length;
  meanY /= pts.length;

  // Direção principal via covariância 2×2 (eixo longitudinal real em EPSG:31984)
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    const dx = x - meanX;
    const dy = y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dirAngle = kind === 'longitudinal' ? angle : angle + Math.PI / 2;
  const ux = Math.cos(dirAngle);
  const uy = Math.sin(dirAngle);

  let minProj = Infinity;
  let maxProj = -Infinity;
  for (const [x, y] of pts) {
    const p = (x - meanX) * ux + (y - meanY) * uy;
    if (p < minProj) minProj = p;
    if (p > maxProj) maxProj = p;
  }

  const pStart: Pt2 = [meanX + (minProj - extendM) * ux, meanY + (minProj - extendM) * uy];
  const pEnd: Pt2 = [meanX + (maxProj + extendM) * ux, meanY + (maxProj + extendM) * uy];
  return [sirgasUtm24SToWgs84(pStart[0], pStart[1]), sirgasUtm24SToWgs84(pEnd[0], pEnd[1])];
}

export async function computeSlopeTechnicalSection(params: {
  dataset: LocalMdtRuntimeDataset;
  kind: TechnicalSectionKind;
  lineCoordsWgs84?: Position[];
  platformFeature: Feature<Polygon | MultiPolygon>;
  lotFeature: Feature<Polygon | MultiPolygon>;
  platformElevationM: number;
  slopeParams: SlopeModelParams;
  label?: string;
  spacingM?: number;
  allowResampledApprox?: boolean;
  signal?: AbortSignal;
}): Promise<TechnicalSectionResult> {
  const {
    dataset,
    kind,
    platformFeature,
    lotFeature,
    platformElevationM,
    slopeParams,
    allowResampledApprox = false,
    signal,
  } = params;

  const lineCoords: Position[] =
    kind === 'free'
      ? params.lineCoordsWgs84 ?? []
      : buildAutoSectionLineCoords(
          platformFeature,
          kind,
          Math.max(10, Math.min(slopeParams.maxSearchDistanceM, 60)),
        );

  if (lineCoords.length < 2) {
    throw new Error('A seção técnica exige ao menos 2 pontos.');
  }

  const lineUtm: Pt2[] = lineCoords.map(([lng, lat]) => {
    const u = wgs84ToSirgasUtm24S(lng, lat);
    return [u.easting, u.northing];
  });

  // Comprimento horizontal exato em EPSG:31984
  const segCum: number[] = [0];
  let totalLenM = 0;
  let lMinX = Infinity;
  let lMinY = Infinity;
  let lMaxX = -Infinity;
  let lMaxY = -Infinity;
  for (let i = 0; i < lineUtm.length; i++) {
    const [x, y] = lineUtm[i];
    if (x < lMinX) lMinX = x;
    if (y < lMinY) lMinY = y;
    if (x > lMaxX) lMaxX = x;
    if (y > lMaxY) lMaxY = y;
    if (i > 0) {
      totalLenM += Math.hypot(x - lineUtm[i - 1][0], y - lineUtm[i - 1][1]);
      segCum.push(totalLenM);
    }
  }
  if (totalLenM <= 0.1) {
    throw new Error('A linha da seção técnica possui comprimento nulo.');
  }

  const win = await loadSlopeRasterWindow({
    dataset,
    searchBboxUtm: [lMinX - 4, lMinY - 4, lMaxX + 4, lMaxY + 4],
    allowResampledApprox,
    signal,
  });

  const platProj = projectPolyToUtm(platformFeature);
  const lotProj = projectPolyToUtm(lotFeature);

  const spacingM = Math.max(0.25, params.spacingM ?? 0.75);
  const sampleCount = Math.max(4, Math.min(800, Math.ceil(totalLenM / spacingM) + 1));

  const points: TechnicalSectionPoint[] = [];
  const crossings: TechnicalSectionCrossing[] = [];
  let accum3d = 0;
  let all3dValid = true;
  let minElev = platformElevationM;
  let maxElev = platformElevationM;

  let platformCutAreaM2 = 0;
  let platformFillAreaM2 = 0;
  let slopeCutAreaM2 = 0;
  let slopeFillAreaM2 = 0;

  const sampleLineUtm = (dist: number): Pt2 => {
    for (let i = 1; i < segCum.length; i++) {
      if (dist <= segCum[i] || i === segCum.length - 1) {
        const span = Math.max(1e-9, segCum[i] - segCum[i - 1]);
        const t = Math.max(0, Math.min(1, (dist - segCum[i - 1]) / span));
        return [
          lineUtm[i - 1][0] + t * (lineUtm[i][0] - lineUtm[i - 1][0]),
          lineUtm[i - 1][1] + t * (lineUtm[i][1] - lineUtm[i - 1][1]),
        ];
      }
    }
    return lineUtm[lineUtm.length - 1];
  };

  for (let i = 0; i < sampleCount; i++) {
    const dist = i === sampleCount - 1 ? totalLenM : (totalLenM * i) / (sampleCount - 1);
    const [x, y] = sampleLineUtm(dist);
    const [lng, lat] = sirgasUtm24SToWgs84(x, y);
    const samp = sampleWindowValue(win, x, y);
    const terrainElev = samp.elev;
    const insidePlatform = pointInUtmPoly(x, y, platProj.parts);
    const insideLot = pointInUtmPoly(x, y, lotProj.parts);

    let platElev: number | null = null;
    let slopeElev: number | null = null;
    let designElev: number | null = terrainElev;
    let zone: TechnicalSectionPoint['zone'] = samp.status === 'outside' ? 'outside' : 'nodata';

    if (insidePlatform) {
      platElev = platformElevationM;
      designElev = platformElevationM;
      if (terrainElev !== null) {
        const dz = platformElevationM - terrainElev;
        if (dz < -PLATFORM_BALANCE_BAND_TOLERANCE_M) zone = 'platform-cut';
        else if (dz > PLATFORM_BALANCE_BAND_TOLERANCE_M) zone = 'platform-fill';
        else zone = 'balance';
      }
    } else if (terrainElev !== null) {
      const d = closestDistToSegments(x, y, platProj.segments).dist;
      if (d <= slopeParams.maxSearchDistanceM) {
        const zCut = platformElevationM + d / slopeParams.cutSlopeHPerV;
        const zFill = platformElevationM - d / slopeParams.fillSlopeHPerV;
        if (terrainElev > zCut + PLATFORM_BALANCE_BAND_TOLERANCE_M) {
          slopeElev = zCut;
          designElev = zCut;
          zone = 'slope-cut';
        } else if (terrainElev < zFill - PLATFORM_BALANCE_BAND_TOLERANCE_M) {
          slopeElev = zFill;
          designElev = zFill;
          zone = 'slope-fill';
        } else {
          designElev = terrainElev;
          zone = 'natural';
        }
      } else {
        zone = 'natural';
      }
    }

    const deltaZ = terrainElev !== null && designElev !== null ? designElev - terrainElev : null;
    if (terrainElev !== null) {
      if (terrainElev < minElev) minElev = terrainElev;
      if (terrainElev > maxElev) maxElev = terrainElev;
    }
    if (designElev !== null) {
      if (designElev < minElev) minElev = designElev;
      if (designElev > maxElev) maxElev = designElev;
    }

    if (i > 0) {
      const prev = points[i - 1];
      const dx = dist - prev.horizontalDistM;
      if (prev.terrainElevationM !== null && terrainElev !== null) {
        accum3d += Math.hypot(dx, terrainElev - prev.terrainElevationM);
      } else {
        all3dValid = false;
      }

      // Integração trapezoidal das áreas de corte e aterro na seção
      if (prev.deltaZM !== null && deltaZ !== null) {
        const avgDz = 0.5 * (prev.deltaZM + deltaZ);
        if (avgDz < -PLATFORM_BALANCE_BAND_TOLERANCE_M) {
          const area = Math.abs(avgDz) * dx;
          if (zone === 'platform-cut' || prev.zone === 'platform-cut') platformCutAreaM2 += area;
          else slopeCutAreaM2 += area;
        } else if (avgDz > PLATFORM_BALANCE_BAND_TOLERANCE_M) {
          const area = avgDz * dx;
          if (zone === 'platform-fill' || prev.zone === 'platform-fill') platformFillAreaM2 += area;
          else slopeFillAreaM2 += area;
        }
      }

      // Detecta transições de encontro (daylight)
      const isSlopeCut = (z: TechnicalSectionPoint['zone']) => z === 'slope-cut';
      const isSlopeFill = (z: TechnicalSectionPoint['zone']) => z === 'slope-fill';
      if (
        (isSlopeCut(prev.zone) && zone === 'natural') ||
        (prev.zone === 'natural' && isSlopeCut(zone))
      ) {
        crossings.push({
          horizontalDistM: roundNum((prev.horizontalDistM + dist) * 0.5, 2),
          elevationM: terrainElev !== null ? roundNum(terrainElev, 2) : null,
          kind: 'daylight-cut',
          label: 'Crista corte',
          lng,
          lat,
        });
      } else if (
        (isSlopeFill(prev.zone) && zone === 'natural') ||
        (prev.zone === 'natural' && isSlopeFill(zone))
      ) {
        crossings.push({
          horizontalDistM: roundNum((prev.horizontalDistM + dist) * 0.5, 2),
          elevationM: terrainElev !== null ? roundNum(terrainElev, 2) : null,
          kind: 'daylight-fill',
          label: 'Pé aterro',
          lng,
          lat,
        });
      }
    }

    points.push({
      index: i,
      horizontalDistM: roundNum(dist, 2),
      dist3dM: all3dValid ? roundNum(accum3d, 2) : null,
      lng,
      lat,
      xUtm: roundNum(x, 2),
      yUtm: roundNum(y, 2),
      terrainElevationM: terrainElev !== null ? roundNum(terrainElev, 3) : null,
      platformElevationM: platElev !== null ? roundNum(platElev, 3) : null,
      slopeElevationM: slopeElev !== null ? roundNum(slopeElev, 3) : null,
      designElevationM: designElev !== null ? roundNum(designElev, 3) : null,
      deltaZM: deltaZ !== null ? roundNum(deltaZ, 3) : null,
      insidePlatform,
      insideLot,
      zone,
    });
  }

  // Cruzamentos exatos com borda da plataforma e divisa do lote
  for (let i = 1; i < lineUtm.length; i++) {
    const [ax, ay] = lineUtm[i - 1];
    const [bx, by] = lineUtm[i];
    const segLen = Math.hypot(bx - ax, by - ay);
    for (const s of platProj.segments) {
      const t = segmentIntersectParam(ax, ay, bx, by, s.ax, s.ay, s.bx, s.by);
      if (t !== null) {
        const d = segCum[i - 1] + t * segLen;
        const [lng, lat] = sirgasUtm24SToWgs84(ax + t * (bx - ax), ay + t * (by - ay));
        crossings.push({
          horizontalDistM: roundNum(d, 2),
          elevationM: roundNum(platformElevationM, 2),
          kind: 'platform-edge',
          label: 'Borda plat.',
          lng,
          lat,
        });
      }
    }
    for (const s of lotProj.segments) {
      const t = segmentIntersectParam(ax, ay, bx, by, s.ax, s.ay, s.bx, s.by);
      if (t !== null) {
        const d = segCum[i - 1] + t * segLen;
        const ix = ax + t * (bx - ax);
        const iy = ay + t * (by - ay);
        const [lng, lat] = sirgasUtm24SToWgs84(ix, iy);
        const z = sampleWindowValue(win, ix, iy).elev;
        crossings.push({
          horizontalDistM: roundNum(d, 2),
          elevationM: z !== null ? roundNum(z, 2) : null,
          kind: 'lot-boundary',
          label: 'Divisa lote',
          lng,
          lat,
        });
      }
    }
  }
  crossings.sort((a, b) => a.horizontalDistM - b.horizontalDistM);

  const label =
    params.label ??
    (kind === 'longitudinal'
      ? 'Seção Longitudinal (eixo principal)'
      : kind === 'transversal'
        ? 'Seção Transversal (perpendicular)'
        : 'Seção Livre (desenhada)');

  const warnings: string[] = [];
  if (!win.isNativeResolution) {
    warnings.push('Seção amostrada sobre grade reduzida (não nativa).');
  }
  if (!dataset.metadata.verticalDatumDeclared) {
    warnings.push('Datum vertical não declarado no GeoTIFF.');
  }

  return {
    id: `sec_${kind}_${Date.now()}`,
    kind,
    label,
    lineCoordsWgs84: lineCoords,
    crs: 'EPSG:31984',
    displayCrs: 'EPSG:4326',
    sourceName: dataset.metadata.fileName,
    sourceEpsg: dataset.projCrs,
    verticalDatum: dataset.metadata.verticalDatum,
    verticalDatumDeclared: dataset.metadata.verticalDatumDeclared,
    isNativeResolution: win.isNativeResolution,
    effectiveResolutionM: win.effectiveResolutionM,
    platformElevationM: roundNum(platformElevationM, 3),
    cutSlopeHPerV: slopeParams.cutSlopeHPerV,
    fillSlopeHPerV: slopeParams.fillSlopeHPerV,
    totalHorizontalDistM: roundNum(totalLenM, 2),
    totalDist3dM: all3dValid ? roundNum(accum3d, 2) : null,
    minElevationM: roundNum(minElev, 2),
    maxElevationM: roundNum(maxElev, 2),
    cutAreaM2: roundNum(platformCutAreaM2 + slopeCutAreaM2, 2),
    fillAreaM2: roundNum(platformFillAreaM2 + slopeFillAreaM2, 2),
    platformCutAreaM2: roundNum(platformCutAreaM2, 2),
    platformFillAreaM2: roundNum(platformFillAreaM2, 2),
    slopeCutAreaM2: roundNum(slopeCutAreaM2, 2),
    slopeFillAreaM2: roundNum(slopeFillAreaM2, 2),
    crossings,
    points,
    warnings,
    disclaimer: SLOPE_SAFETY_DISCLAIMER,
    computedAt: new Date().toISOString(),
  };
}

// ============================================================================
// CENÁRIOS E EXPORTAÇÕES (JSON, CSV, GEOJSON, SVG, GLB)
// ============================================================================

export function createSlopeScenarioSnapshot(
  result: SlopeModelResult,
  name: string,
): SlopeScenarioRecord {
  return {
    id: `slope_scen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || `C ${result.params.cutSlopeHPerV}:1 / A ${result.params.fillSlopeHPerV}:1 @ ${result.platformElevationM.toFixed(2)} m`,
    createdAt: new Date().toISOString(),
    domainKind: result.domainKind,
    platformElevationM: result.platformElevationM,
    cutSlopeHPerV: result.params.cutSlopeHPerV,
    fillSlopeHPerV: result.params.fillSlopeHPerV,
    maxSearchDistanceM: result.params.maxSearchDistanceM,
    tolerancePreset: result.params.tolerancePreset,
    volumes: result.volumes,
    insideLotAreaM2: result.cadastre.insideLotAreaM2,
    outsideLotAreaM2: result.cadastre.outsideLotAreaM2,
    maxExceedanceDistM: result.cadastre.maxExceedanceDistM,
    exceedsLotBoundary: result.cadastre.exceedsLotBoundary,
    maxCutRunM: result.maxCutRunM,
    maxFillRunM: result.maxFillRunM,
    noDataAreaM2: result.cadastre.noDataAreaM2,
    isNativeResolution: result.isNativeResolution,
  };
}

export function buildSlopeJsonPayload(result: SlopeModelResult, scenarios: SlopeScenarioRecord[] = []) {
  return {
    schemaVersion: 'geovix-slope-modeling-v1',
    exportedAt: new Date().toISOString(),
    disclaimer: result.disclaimer,
    normativeValidationStatus: result.normativeValidationStatus,
    crs: {
      calculation: result.crs,
      displayGeoJson: result.displayCrs,
      verticalDatum: result.verticalDatum,
      verticalDatumDeclared: result.verticalDatumDeclared,
    },
    source: {
      name: result.sourceName,
      epsg: result.sourceEpsg,
      isNativeResolution: result.isNativeResolution,
      nativeResolutionM: result.nativeResolutionM,
      effectiveResolutionM: result.effectiveResolutionM,
    },
    lot: {lotId: result.lotId, cadastralCode: result.cadastralCode},
    domain: {kind: result.domainKind, label: result.domainLabel},
    configuration: {
      platformElevationM: result.platformElevationM,
      ...result.params,
    },
    volumes: result.volumes,
    cadastreInterference: result.cadastre,
    daylightStats: {
      maxCutRunM: result.maxCutRunM,
      maxFillRunM: result.maxFillRunM,
      stationCount: result.stations.length,
      unresolvedStationCount: result.unresolvedStationCount,
      noDataStationCount: result.noDataStationCount,
    },
    method: result.methodMetadata,
    warnings: result.warnings,
    scenarios,
  };
}

export function buildSlopeCsvText(result: SlopeModelResult): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return s.includes(';') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows: Array<[string, unknown, string]> = [
    ['lote_codigo', result.cadastralCode ?? result.lotId, ''],
    ['crs_calculo', result.crs, ''],
    ['fonte_mdt', result.sourceName, ''],
    ['resolucao_nativa', result.isNativeResolution ? 'sim' : 'nao', ''],
    ['resolucao_efetiva_m', result.effectiveResolutionM, 'm'],
    ['datum_vertical_declarado', result.verticalDatumDeclared ? 'sim' : 'nao', ''],
    ['cota_plataforma_m', result.platformElevationM, 'm'],
    ['talude_corte_H_V', result.params.cutSlopeHPerV, 'H:V'],
    ['talude_aterro_H_V', result.params.fillSlopeHPerV, 'H:V'],
    ['corte_plataforma_m3', result.volumes.platformCutM3, 'm3'],
    ['aterro_plataforma_m3', result.volumes.platformFillM3, 'm3'],
    ['corte_taludes_m3', result.volumes.slopeCutM3, 'm3'],
    ['aterro_taludes_m3', result.volumes.slopeFillM3, 'm3'],
    ['corte_total_m3', result.volumes.totalCutM3, 'm3'],
    ['aterro_total_m3', result.volumes.totalFillM3, 'm3'],
    ['saldo_geometrico_total_m3', result.volumes.totalGeometricBalanceM3, 'm3'],
    ['area_talude_interna_lote_m2', result.cadastre.insideLotAreaM2, 'm2'],
    ['area_talude_fora_lote_m2', result.cadastre.outsideLotAreaM2, 'm2'],
    ['extrapolacao_maxima_m', result.cadastre.maxExceedanceDistM, 'm'],
    ['trechos_divisa_afetados', result.cadastre.affectedBoundaryIndices.join(','), ''],
    ['area_nodata_taludes_m2', result.cadastre.noDataAreaM2, 'm2'],
    ['alcance_max_corte_m', result.maxCutRunM, 'm'],
    ['alcance_max_aterro_m', result.maxFillRunM, 'm'],
    ['aviso_seguranca', result.disclaimer, ''],
  ];
  return ['indicador;valor;unidade', ...rows.map((r) => r.map(esc).join(';'))].join('\n');
}

export function buildSlopeGeoJson(result: SlopeModelResult): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: [
      ...result.mapGeoJson.platformBoundary.features,
      ...result.mapGeoJson.lotBoundary.features,
      ...result.mapGeoJson.cutSlopePolygons.features,
      ...result.mapGeoJson.fillSlopePolygons.features,
      ...result.mapGeoJson.daylightLines.features,
      ...result.mapGeoJson.exceedancePolygons.features,
      ...result.mapGeoJson.noDataCells.features,
    ],
  };
}

export function buildTechnicalSectionCsv(section: TechnicalSectionResult): string {
  const header =
    'distancia_h_m;distancia_3d_m;cota_terreno_m;cota_plataforma_m;cota_talude_m;cota_projeto_m;delta_z_m;dentro_plataforma;dentro_lote;zona;x_utm_31984;y_utm_31984;lon;lat';
  const lines = section.points.map((p) =>
    [
      p.horizontalDistM,
      p.dist3dM ?? '',
      p.terrainElevationM ?? '',
      p.platformElevationM ?? '',
      p.slopeElevationM ?? '',
      p.designElevationM ?? '',
      p.deltaZM ?? '',
      p.insidePlatform ? 'sim' : 'nao',
      p.insideLot ? 'sim' : 'nao',
      p.zone,
      p.xUtm,
      p.yUtm,
      p.lng,
      p.lat,
    ].join(';'),
  );
  return [
    `# ${section.label} | ${section.crs} | ${section.sourceName} | ${section.disclaimer}`,
    header,
    ...lines,
  ].join('\n');
}

export function buildTechnicalSectionGeoJson(section: TechnicalSectionResult): FeatureCollection {
  const lineFeat: Feature<LineString> = {
    type: 'Feature',
    geometry: {type: 'LineString', coordinates: section.lineCoordsWgs84},
    properties: {
      kind: section.kind,
      label: section.label,
      crs: section.crs,
      sourceName: section.sourceName,
      platformElevationM: section.platformElevationM,
      cutSlopeHPerV: section.cutSlopeHPerV,
      fillSlopeHPerV: section.fillSlopeHPerV,
      cutAreaM2: section.cutAreaM2,
      fillAreaM2: section.fillAreaM2,
      disclaimer: section.disclaimer,
    },
  };
  const crossingFeats = section.crossings.map((c) => ({
    type: 'Feature' as const,
    geometry: {type: 'Point' as const, coordinates: [c.lng, c.lat]},
    properties: {
      kind: c.kind,
      label: c.label,
      horizontalDistM: c.horizontalDistM,
      elevationM: c.elevationM,
    },
  }));
  return {type: 'FeatureCollection', features: [lineFeat, ...crossingFeats]};
}

export function buildTechnicalSectionSvg(section: TechnicalSectionResult, width = 760, height = 310): string {
  const padL = 56;
  const padR = 24;
  const padT = 38;
  const padB = 56;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minZ = Math.floor(section.minElevationM - 1);
  const maxZ = Math.ceil(section.maxElevationM + 1);
  const maxX = Math.max(1, section.totalHorizontalDistM);

  const sx = (d: number) => padL + (d / maxX) * plotW;
  const sy = (z: number) => padT + plotH - ((z - minZ) / Math.max(0.5, maxZ - minZ)) * plotH;

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const terrainSegs: string[] = [];
  let inSeg = false;
  for (const p of section.points) {
    if (p.terrainElevationM === null) {
      inSeg = false;
      continue;
    }
    terrainSegs.push(`${inSeg ? 'L' : 'M'}${sx(p.horizontalDistM).toFixed(1)},${sy(p.terrainElevationM).toFixed(1)}`);
    inSeg = true;
  }

  const designSegs: string[] = [];
  inSeg = false;
  for (const p of section.points) {
    if (p.designElevationM === null) {
      inSeg = false;
      continue;
    }
    designSegs.push(`${inSeg ? 'L' : 'M'}${sx(p.horizontalDistM).toFixed(1)},${sy(p.designElevationM).toFixed(1)}`);
    inSeg = true;
  }

  const fillRects = section.points
    .map((p) => {
      if (p.terrainElevationM === null || p.designElevationM === null) return '';
      const dz = p.designElevationM - p.terrainElevationM;
      if (Math.abs(dz) <= 0.03) return '';
      const x = sx(p.horizontalDistM);
      const y1 = sy(p.terrainElevationM);
      const y2 = sy(p.designElevationM);
      const color = dz < 0 ? '#e11d48' : '#0284c7';
      return `<line x1="${x.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2" opacity="0.38" />`;
    })
    .join('');

  const zTicks = 5;
  const gridY = Array.from({length: zTicks + 1}, (_, i) => {
    const z = minZ + ((maxZ - minZ) * i) / zTicks;
    const y = sy(z);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" /><text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#475569">${z.toFixed(1)} m</text>`;
  }).join('');

  const xTicks = 6;
  const gridX = Array.from({length: xTicks + 1}, (_, i) => {
    const d = (maxX * i) / xTicks;
    const x = sx(d);
    return `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="#f1f5f9" stroke-width="1" /><text x="${x.toFixed(1)}" y="${padT + plotH + 14}" text-anchor="middle" font-size="9" fill="#475569">${d.toFixed(0)} m</text>`;
  }).join('');

  const crossingMarks = section.crossings
    .map((c) => {
      const x = sx(c.horizontalDistM);
      const color =
        c.kind === 'lot-boundary'
          ? '#7c3aed'
          : c.kind === 'platform-edge'
            ? '#334155'
            : c.kind === 'daylight-cut'
              ? '#be123c'
              : '#0369a1';
      return `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="${color}" stroke-width="1.1" stroke-dasharray="${c.kind === 'lot-boundary' ? '4,2' : '2,2'}" />`;
    })
    .join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:Inter,Arial,sans-serif;background:#ffffff">`,
    `<rect width="${width}" height="${height}" fill="#ffffff" />`,
    `<text x="${padL}" y="18" font-size="12" font-weight="700" fill="#0f172a">${esc(section.label)}</text>`,
    `<text x="${padL}" y="30" font-size="9" fill="#475569">Plat.: ${section.platformElevationM.toFixed(2)} m · Corte ${section.cutSlopeHPerV}:1 / Aterro ${section.fillSlopeHPerV}:1 (H:V) · Área C: ${section.cutAreaM2.toFixed(1)} m² / A: ${section.fillAreaM2.toFixed(1)} m² · ${esc(section.crs)}</text>`,
    gridY,
    gridX,
    fillRects,
    crossingMarks,
    `<path d="${terrainSegs.join(' ')}" fill="none" stroke="#0f766e" stroke-width="2" />`,
    `<path d="${designSegs.join(' ')}" fill="none" stroke="#312e81" stroke-width="2" stroke-dasharray="5,2" />`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1" />`,
    `<text x="${padL}" y="${height - 26}" font-size="8.5" fill="#334155">— Terreno natural (MDT)   -- Plataforma/Taludes   | Divisa lote (roxo) · Corte (verm.) · Aterro (azul)</text>`,
    `<text x="${padL}" y="${height - 12}" font-size="7.5" fill="#64748b">${esc(section.disclaimer)}</text>`,
    `</svg>`,
  ].join('');
}

// ============================================================================
// EXPORTAÇÃO 3D GLB (MALHAS TRIANGULADAS REAIS, SEM INSTANCED MESH)
// ============================================================================

function makeMeshFromBuffers(
  name: string,
  buffers: SlopeTriMeshBuffers,
  color: string,
  opacity: number,
  roughness: number,
  yScale: number,
): THREE.Mesh | null {
  if (buffers.triangleCount === 0 || buffers.positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  const scaled = yScale === 1 ? buffers.positions.slice() : new Float32Array(buffers.positions.length);
  if (yScale !== 1) {
    for (let i = 0; i < buffers.positions.length; i += 3) {
      scaled[i] = buffers.positions[i];
      scaled[i + 1] = buffers.positions[i + 1] * yScale;
      scaled[i + 2] = buffers.positions[i + 2];
    }
  }
  geom.setAttribute('position', new THREE.BufferAttribute(scaled, 3));
  geom.setIndex(new THREE.BufferAttribute(buffers.indices.slice(), 1));
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.05,
    side: THREE.DoubleSide,
    transparent: opacity < 0.99,
    opacity,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = name;
  return mesh;
}

export function buildSlopeThreeGroup(params: {
  result: SlopeModelResult;
  platformGrid?: PlatformCutFillGrid | null;
  envelopeResult?: BuildableEnvelopeResult | null;
  visibility?: Partial<SlopeLayerVisibility>;
}): THREE.Group {
  const {result, platformGrid, envelopeResult} = params;
  const vis = {...DEFAULT_SLOPE_LAYER_VISIBILITY, ...params.visibility};
  const yScale = Math.max(0.5, Math.min(5, vis.verticalExaggerationVisualOnly || 1));

  const group = new THREE.Group();
  group.name = `GeoVix_Slopes_3D_${result.cadastralCode || result.lotId}`;
  group.userData = {
    crsProjected: result.crs,
    sourceName: result.sourceName,
    verticalDatumDeclared: result.verticalDatumDeclared,
    platformElevationM: result.platformElevationM,
    cutSlopeHPerV: result.params.cutSlopeHPerV,
    fillSlopeHPerV: result.params.fillSlopeHPerV,
    verticalExaggerationVisualOnly: yScale,
    volumes: result.volumes,
    disclaimer: result.disclaimer,
  };

  if (vis.showNaturalMdt) {
    const m = makeMeshFromBuffers('natural_terrain_mesh', result.meshes.terrain, '#64748b', 0.55, 0.92, yScale);
    if (m) group.add(m);
  }
  if (vis.showCutSlopes) {
    const m = makeMeshFromBuffers('cut_slopes_mesh', result.meshes.cutSlopes, '#e11d48', vis.slopeOpacity, 0.78, yScale);
    if (m) group.add(m);
  }
  if (vis.showFillSlopes) {
    const m = makeMeshFromBuffers('fill_slopes_mesh', result.meshes.fillSlopes, '#0284c7', vis.slopeOpacity, 0.78, yScale);
    if (m) group.add(m);
  }
  if (vis.showOutsideLotExceedance) {
    const m = makeMeshFromBuffers('exceedance_slopes_mesh', result.meshes.exceedanceSlopes, '#f59e0b', 0.85, 0.7, yScale);
    if (m) group.add(m);
  }

  const originUtm = wgs84ToSirgasUtm24S(result.originWgs84[0], result.originWgs84[1]);

  // Convenção Three.js: shape (east, north) -> rotateX(-Math.PI/2) -> (east, depth, -north)
  if (vis.showPlatform && platformGrid) {
    const domRings =
      platformGrid.domainFeatureWgs84.geometry.type === 'Polygon'
        ? platformGrid.domainFeatureWgs84.geometry.coordinates
        : platformGrid.domainFeatureWgs84.geometry.coordinates[0];
    const domPoly = domRings?.[0];
    if (domPoly && domPoly.length >= 4) {
      const shape = new THREE.Shape();
      domPoly.forEach(([lng, lat], idx) => {
        const u = wgs84ToSirgasUtm24S(lng, lat);
        const east = u.easting - originUtm.easting;
        const north = u.northing - originUtm.northing;
        if (idx === 0) shape.moveTo(east, north);
        else shape.lineTo(east, north);
      });
      shape.closePath();
      for (let h = 1; h < domRings.length; h += 1) {
        const holeRing = domRings[h];
        if (!holeRing || holeRing.length < 4) continue;
        const holePath = new THREE.Path();
        holeRing.forEach(([lng, lat], idx) => {
          const u = wgs84ToSirgasUtm24S(lng, lat);
          const east = u.easting - originUtm.easting;
          const north = u.northing - originUtm.northing;
          if (idx === 0) holePath.moveTo(east, north);
          else holePath.lineTo(east, north);
        });
        holePath.closePath();
        shape.holes.push(holePath);
      }
      const geom = new THREE.ExtrudeGeometry(shape, {depth: 0.15, bevelEnabled: false});
      geom.rotateX(-Math.PI / 2);
      geom.translate(0, result.platformElevationM * yScale - 0.15, 0);
      const mat = new THREE.MeshStandardMaterial({
        color: '#0f766e',
        roughness: 0.6,
        metalness: 0.08,
        transparent: true,
        opacity: 0.7,
      });
      const slab = new THREE.Mesh(geom, mat);
      slab.name = 'platform_slab';
      group.add(slab);
    }
  }

  if (vis.showDaylightLines) {
    const lineMat = new THREE.LineBasicMaterial({color: '#0f172a'});
    result.mapGeoJson.daylightLines.features.forEach((f, idx) => {
      const pts: THREE.Vector3[] = [];
      for (const [lng, lat] of f.geometry.coordinates) {
        const u = wgs84ToSirgasUtm24S(lng, lat);
        pts.push(
          new THREE.Vector3(
            u.easting - originUtm.easting,
            result.platformElevationM * yScale + 0.05,
            -(u.northing - originUtm.northing),
          ),
        );
      }
      if (pts.length >= 2) {
        const lg = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(lg, lineMat);
        line.name = `daylight_line_${idx}`;
        group.add(line);
      }
    });
  }

  if (envelopeResult) {
    const mode = envelopeResult.activeGeometryMode;
    for (const tier of envelopeResult.tiers) {
      const rings =
        mode === 'adjusted-to-tp' && tier.adjustedFootprintLocalMeters?.length
          ? tier.adjustedFootprintLocalMeters
          : tier.footprintLocalMeters;
      if (!rings.length || rings[0].length < 3) continue;
      // Alinhado com buildableEnvelope3D.ts: (east, north) -> rotateX(-Math.PI/2) -> (east, depth, -north)
      const shape = new THREE.Shape();
      rings[0].forEach(([east, north], idx) => {
        if (idx === 0) shape.moveTo(east, north);
        else shape.lineTo(east, north);
      });
      shape.closePath();
      for (let h = 1; h < rings.length; h += 1) {
        const hole = rings[h];
        if (!hole || hole.length < 3) continue;
        const holePath = new THREE.Path();
        hole.forEach(([east, north], idx) => {
          if (idx === 0) holePath.moveTo(east, north);
          else holePath.lineTo(east, north);
        });
        holePath.closePath();
        shape.holes.push(holePath);
      }
      const geom = new THREE.ExtrudeGeometry(shape, {depth: tier.tierHeightM * yScale, bevelEnabled: false});
      geom.rotateX(-Math.PI / 2);
      geom.translate(0, (result.platformElevationM + tier.heightFromM) * yScale, 0);
      const mat = new THREE.MeshStandardMaterial({
        color: tier.zoneColor || '#0284c7',
        roughness: 0.4,
        metalness: 0.1,
        transparent: true,
        opacity: 0.35,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = `envelope_${tier.zoneCode}_t${tier.tierIndex}`;
      group.add(mesh);
    }
  }

  return group;
}

export async function exportSlopeGlb(params: {
  result: SlopeModelResult;
  platformGrid?: PlatformCutFillGrid | null;
  envelopeResult?: BuildableEnvelopeResult | null;
  visibility?: Partial<SlopeLayerVisibility>;
}): Promise<{blob: Blob; fileName: string; byteLength: number}> {
  const group = buildSlopeThreeGroup(params);
  try {
    const exporter = new GLTFExporter();
    const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        group,
        (output) => {
          if (output instanceof ArrayBuffer) {
            resolve(output);
          } else {
            resolve(new TextEncoder().encode(JSON.stringify(output)).buffer as ArrayBuffer);
          }
        },
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
        {binary: true},
      );
    });
    const safeId = (params.result.cadastralCode || params.result.lotId).replace(/[^a-zA-Z0-9_-]+/g, '_');
    const blob = new Blob([arrayBuffer], {type: 'model/gltf-binary'});
    return {
      blob,
      fileName: `geovix_taludes_3d_${safeId}_c${params.result.params.cutSlopeHPerV}_a${params.result.params.fillSlopeHPerV}.glb`,
      byteLength: arrayBuffer.byteLength,
    };
  } finally {
    const mats = new Set<THREE.Material>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
        else mats.add(obj.material);
      }
    });
    mats.forEach((m) => m.dispose());
  }
}
