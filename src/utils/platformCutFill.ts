import * as turf from '@turf/turf';
import proj4 from 'proj4';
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
  PlatformComparisonProfile,
  PlatformComparisonProfilePoint,
  PlatformCutFillCell,
  PlatformCutFillGrid,
  PlatformCutFillResult,
  PlatformDomainKind,
  PlatformElevationMode,
  PlatformGeotechParams,
  PlatformIntegrationMethod,
  PlatformLayerVisibility,
  PlatformMassBalanceResult,
} from '../types/geoarch';
import {ENVELOPE_DISCLAIMER} from './buildableEnvelope3D';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';
import {sampleLocalMdtNativeBatch, type LocalMdtRuntimeDataset} from './localMdtRaster';

/**
 * Fase 9.2.7.4 — Integração Topográfica da Volumetria 3D (Plataformas, Corte e Aterro)
 *
 * Princípios rigorosos:
 * - Todos os cálculos de área e volume são executados em metros no CRS métrico (EPSG:31984).
 * - Nunca presume datum vertical a partir de EPSG:31984.
 * - Nunca utiliza silenciosamente a grade reduzida como se fosse MDT nativo de 1 m.
 * - Células de fronteira utilizam interseção exata célula × polígono (área ponderada),
 *   com opção explícita de aproximação por centro de célula quando solicitado.
 * - Regiões NoData ou fora do raster nunca são interpoladas nem recebem volume zero.
 * - Exagero vertical permanece exclusivamente visual na câmera 3D, jamais nos volumes.
 */

export const PLATFORM_BALANCE_BAND_TOLERANCE_M = 0.02; // ±2 cm faixa de equilíbrio local
export const PLATFORM_EQUILIBRIUM_SOLVE_TOL_M = 0.005; // 5 mm precisão do solver
export const DEFAULT_PLATFORM_MAX_CELLS = 100_000;
export const PLATFORM_DISCLAIMER =
  'Simulação Técnica Preliminar — Não substitui projeto executivo de terraplenagem, sondagem geotécnica, levantamento cadastral ou aprovação urbanística.' as const;

export const DEFAULT_PLATFORM_GEOTECH_PARAMS: PlatformGeotechParams = {
  bulkingFactor: null,
  compactionFactor: null,
  lossPct: null,
  borrowMaterialM3: null,
};

export const DEFAULT_PLATFORM_LAYER_VISIBILITY: PlatformLayerVisibility = {
  showNaturalMdt: true,
  showPlatform: true,
  showEnvelope: true,
  showCut: true,
  showFill: true,
  showIntersection: true,
  cutFillOpacity: 0.68,
  platformOpacity: 0.42,
};

export class NativeMdtHandleMissingError extends Error {
  constructor(
    message = 'O handle nativo do arquivo GeoTIFF não está mais disponível nesta sessão. Reanexe o arquivo .tif original para calcular volumes na resolução nativa de 1 m (ou ative explicitamente a aproximação pela grade reduzida).',
  ) {
    super(message);
    this.name = 'NativeMdtHandleMissingError';
  }
}

export class PlatformBudgetExceededError extends Error {
  constructor(
    public estimatedCells: number,
    public maxCells: number,
    message = `O domínio exige ~${estimatedCells.toLocaleString('pt-BR')} células nativas (limite seguro: ${maxCells.toLocaleString('pt-BR')}). Ative a opção de resolução aproximada ou reduza o domínio.`,
  ) {
    super(message);
    this.name = 'PlatformBudgetExceededError';
  }
}

// Cache LRU enxuto de grades já recortadas (evita reler o GeoTIFF ao ajustar cota manual)
const gridCache = new Map<string, PlatformCutFillGrid>();
const MAX_GRID_CACHE = 8;

export function clearPlatformCutFillCache(): void {
  gridCache.clear();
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

export function getPlatformDomainLabel(kind: PlatformDomainKind): string {
  switch (kind) {
    case 'adjusted-to-tp':
      return 'Implantação TO/TP ajustada';
    case 'raw-setbacks':
      return 'Envelope geométrico bruto (afastamentos)';
    case 'custom-polygon':
      return 'Plataforma personalizada (polígono desenhado)';
    case 'whole-lot':
      return 'Lote cadastral inteiro (hipótese explícita)';
  }
}

// ============================================================================
// GEOMETRIA PLANAR EM EPSG:31984 (ÁREA EXATA CÉLULA × POLÍGONO COM FUROS)
// ============================================================================

type Pt2 = [number, number];

function signedArea2D(ring: Pt2[]): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function stripClosingPt(ring: Position[]): Pt2[] {
  const pts = ring.map((p) => [Number(p[0]), Number(p[1])] as Pt2);
  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-8) {
      pts.pop();
    }
  }
  return pts;
}

function closeRing(ring: Pt2[]): Pt2[] {
  if (ring.length < 3) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-8) {
    return ring.slice();
  }
  return [...ring, [first[0], first[1]]];
}

function computePolygonGeomAreaPlanar(geom: Polygon | MultiPolygon): number {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  let total = 0;
  for (const poly of polys) {
    if (!poly[0]) continue;
    let a = Math.abs(signedArea2D(stripClosingPt(poly[0])));
    for (let h = 1; h < poly.length; h += 1) {
      a -= Math.abs(signedArea2D(stripClosingPt(poly[h])));
    }
    total += Math.max(0, a);
  }
  return total;
}

function pointInRing2D(x: number, y: number, ring: Pt2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

interface PlanarPolygon {
  rings: Pt2[][];
  feature: Feature<Polygon>;
  bbox: [number, number, number, number];
}

function pointInPlanarPoly(x: number, y: number, poly: PlanarPolygon): boolean {
  if (poly.rings.length === 0) return false;
  if (!pointInRing2D(x, y, poly.rings[0])) return false;
  for (let h = 1; h < poly.rings.length; h += 1) {
    if (pointInRing2D(x, y, poly.rings[h])) return false;
  }
  return true;
}

function segmentIntersectsRect(
  a: Pt2,
  b: Pt2,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  // Fast reject via bbox
  if (
    Math.max(a[0], b[0]) < minX ||
    Math.min(a[0], b[0]) > maxX ||
    Math.max(a[1], b[1]) < minY ||
    Math.min(a[1], b[1]) > maxY
  ) {
    return false;
  }
  // Liang-Barsky clip
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - minX, maxX - a[0], a[1] - minY, maxY - a[1]];
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(p[i]) < 1e-15) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function cellIntersectsAnyBoundaryEdge(
  poly: PlanarPolygon,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  for (const ring of poly.rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (segmentIntersectsRect(a, b, minX, minY, maxX, maxY)) {
        return true;
      }
    }
  }
  return false;
}

function projectDomainToUtm24S(
  feature: Feature<Polygon | MultiPolygon>,
): {polygons: PlanarPolygon[]; totalAreaM2: number} {
  const geom = feature.geometry;
  const rawPolys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const polygons: PlanarPolygon[] = [];
  let totalAreaM2 = 0;

  for (const rawPoly of rawPolys) {
    const ringsOpen: Pt2[][] = [];
    const ringsClosed: Pt2[][] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const rawRing of rawPoly) {
      const open = stripClosingPt(rawRing).map(([lng, lat]) => {
        const utm = wgs84ToSirgasUtm24S(lng, lat);
        return [utm.easting, utm.northing] as Pt2;
      });
      if (open.length < 3) continue;
      for (const [x, y] of open) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      ringsOpen.push(open);
      ringsClosed.push(closeRing(open));
    }
    if (ringsOpen.length === 0) continue;

    let area = Math.abs(signedArea2D(ringsOpen[0]));
    for (let h = 1; h < ringsOpen.length; h += 1) {
      area -= Math.abs(signedArea2D(ringsOpen[h]));
    }
    totalAreaM2 += Math.max(0, area);

    polygons.push({
      rings: ringsOpen,
      feature: {
        type: 'Feature',
        geometry: {type: 'Polygon', coordinates: ringsClosed},
        properties: {},
      },
      bbox: [minX, minY, maxX, maxY],
    });
  }

  return {polygons, totalAreaM2};
}

function computeCellOverlapAreaM2(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  polygons: PlanarPolygon[],
  integrationMethod: PlatformIntegrationMethod,
): {areaM2: number; isPartial: boolean} {
  const cellArea = (maxX - minX) * (maxY - minY);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  if (integrationMethod === 'pixel-center-approx') {
    const inside = polygons.some(
      (p) =>
        cx >= p.bbox[0] &&
        cx <= p.bbox[2] &&
        cy >= p.bbox[1] &&
        cy <= p.bbox[3] &&
        pointInPlanarPoly(cx, cy, p),
    );
    return {areaM2: inside ? cellArea : 0, isPartial: false};
  }

  // Exact cell × polygon overlap in EPSG:31984
  let totalOverlap = 0;
  let anyBoundary = false;

  for (const poly of polygons) {
    if (
      maxX <= poly.bbox[0] ||
      minX >= poly.bbox[2] ||
      maxY <= poly.bbox[1] ||
      minY >= poly.bbox[3]
    ) {
      continue;
    }

    const edgeCrosses = cellIntersectsAnyBoundaryEdge(poly, minX, minY, maxX, maxY);
    if (!edgeCrosses) {
      // Nenhum segmento cruza a célula: ou está 100% dentro ou 100% fora
      if (pointInPlanarPoly(cx, cy, poly)) {
        return {areaM2: cellArea, isPartial: false};
      }
      continue;
    }

    anyBoundary = true;
    try {
      const clipped = turf.bboxClip(poly.feature, [minX, minY, maxX, maxY]);
      if (clipped.geometry.type === 'Polygon' || clipped.geometry.type === 'MultiPolygon') {
        totalOverlap += computePolygonGeomAreaPlanar(clipped.geometry);
      }
    } catch {
      // Fallback conservador se bboxClip falhar em vértice degenerado
      if (pointInPlanarPoly(cx, cy, poly)) {
        totalOverlap += cellArea;
      }
    }
  }

  const clamped = Math.min(cellArea, Math.max(0, totalOverlap));
  if (clamped <= 1e-6) return {areaM2: 0, isPartial: false};
  return {
    areaM2: clamped,
    isPartial: anyBoundary && clamped < cellArea - 1e-4,
  };
}

// ============================================================================
// LEITURA DO DOMÍNIO + CONSTRUÇÃO DA GRADE DE CÉLULAS PONDERADAS (CACHEÁVEL)
// ============================================================================

export function resolvePlatformDomainFeature(params: {
  domainKind: PlatformDomainKind;
  lotFeature: Feature<Polygon | MultiPolygon>;
  envelopeResult: BuildableEnvelopeResult | null;
  customPolygonFeature?: Feature<Polygon | MultiPolygon> | null;
}): Feature<Polygon | MultiPolygon> | null {
  const {domainKind, lotFeature, envelopeResult, customPolygonFeature} = params;
  if (domainKind === 'whole-lot') return lotFeature;
  if (domainKind === 'custom-polygon') return customPolygonFeature ?? null;

  if (!envelopeResult) return null;
  const srcFeatures =
    domainKind === 'adjusted-to-tp'
      ? envelopeResult.mapGeoJson.adjustedEnvelopes?.features?.length
        ? envelopeResult.mapGeoJson.adjustedEnvelopes.features
        : envelopeResult.mapGeoJson.envelopes.features
      : envelopeResult.mapGeoJson.rawSetbackEnvelopes?.features?.length
        ? envelopeResult.mapGeoJson.rawSetbackEnvelopes.features
        : envelopeResult.mapGeoJson.envelopes.features;

  if (!srcFeatures || srcFeatures.length === 0) return null;
  if (srcFeatures.length === 1) return srcFeatures[0];

  // Une múltiplas partes (ex.: lote multizona) em MultiPolygon sem omitir nenhuma parte
  const multiCoords: Position[][][] = [];
  for (const f of srcFeatures) {
    if (f.geometry.type === 'Polygon') {
      multiCoords.push(f.geometry.coordinates);
    } else if (f.geometry.type === 'MultiPolygon') {
      multiCoords.push(...f.geometry.coordinates);
    }
  }
  return {
    type: 'Feature',
    geometry: {type: 'MultiPolygon', coordinates: multiCoords},
    properties: {},
  };
}

export async function buildPlatformCutFillGrid(params: {
  dataset: LocalMdtRuntimeDataset;
  domainKind: PlatformDomainKind;
  domainFeature: Feature<Polygon | MultiPolygon>;
  allowResampledApprox?: boolean;
  integrationMethod?: PlatformIntegrationMethod;
  maxCells?: number;
  signal?: AbortSignal;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<PlatformCutFillGrid> {
  const {
    dataset,
    domainKind,
    domainFeature,
    allowResampledApprox = false,
    signal,
    onProgress,
  } = params;
  const maxCells = params.maxCells ?? DEFAULT_PLATFORM_MAX_CELLS;
  const requestedMethod: PlatformIntegrationMethod =
    params.integrationMethod ?? 'exact-cell-polygon';

  const {metadata, nativeSource, projCrs} = dataset;
  const hasNative = Boolean(nativeSource);

  // Regra estrita: NÃO calcular volumes usando silenciosamente a grade reduzida como 1 m nativo!
  if (!hasNative && !allowResampledApprox) {
    throw new NativeMdtHandleMissingError();
  }

  const cacheKey = [
    dataset.id,
    hasNative ? 'native' : 'resampled',
    domainKind,
    requestedMethod,
    JSON.stringify(domainFeature.geometry),
  ].join('|');
  const cached = gridCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  onProgress?.('Projetando domínio em EPSG:31984...', 10);
  const {polygons: domainPolys, totalAreaM2: domainAreaM2} = projectDomainToUtm24S(domainFeature);
  if (domainPolys.length === 0 || domainAreaM2 <= 0.01) {
    throw new Error('O domínio da plataforma não possui área válida em EPSG:31984.');
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of domainPolys) {
    if (p.bbox[0] < minX) minX = p.bbox[0];
    if (p.bbox[1] < minY) minY = p.bbox[1];
    if (p.bbox[2] > maxX) maxX = p.bbox[2];
    if (p.bbox[3] > maxY) maxY = p.bbox[3];
  }

  // Converte bbox do domínio (UTM 24S) para o CRS do raster caso seja diferente
  const [rMinX, rMinY, rMaxX, rMaxY] = metadata.bboxSource;
  const srcW = hasNative ? metadata.originalWidth : metadata.width;
  const srcH = hasNative ? metadata.originalHeight : metadata.height;
  const nativePixelW = (rMaxX - rMinX) / metadata.originalWidth;
  const nativePixelH = (rMaxY - rMinY) / metadata.originalHeight;
  const nativeResolutionM = Math.max(nativePixelW, nativePixelH);

  let dRMinX = minX;
  let dRMinY = minY;
  let dRMaxX = maxX;
  let dRMaxY = maxY;
  if (projCrs !== 'EPSG:31984') {
    const corners: [number, number][] = [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ];
    dRMinX = Infinity;
    dRMinY = Infinity;
    dRMaxX = -Infinity;
    dRMaxY = -Infinity;
    for (const [e, n] of corners) {
      const [x, y] = proj4('EPSG:31984', projCrs, [e, n]);
      if (x < dRMinX) dRMinX = x;
      if (x > dRMaxX) dRMaxX = x;
      if (y < dRMinY) dRMinY = y;
      if (y > dRMaxY) dRMaxY = y;
    }
  }

  const pxW = (rMaxX - rMinX) / srcW;
  const pxH = (rMaxY - rMinY) / srcH;

  // Janela em índices de pixel no raster (com clamping)
  const rawC0 = Math.floor((dRMinX - rMinX) / pxW);
  const rawC1 = Math.ceil((dRMaxX - rMinX) / pxW);
  const rawR0 = Math.floor((rMaxY - dRMaxY) / pxH);
  const rawR1 = Math.ceil((rMaxY - dRMinY) / pxH);

  const c0 = Math.max(0, Math.min(srcW, rawC0));
  const c1 = Math.max(0, Math.min(srcW, rawC1));
  const r0 = Math.max(0, Math.min(srcH, rawR0));
  const r1 = Math.max(0, Math.min(srcH, rawR1));

  const winW = Math.max(0, rawC1 - rawC0);
  const winH = Math.max(0, rawR1 - rawR0);
  const estCells = winW * winH;

  const warnings: string[] = [];
  if (rawC0 < 0 || rawC1 > srcW || rawR0 < 0 || rawR1 > srcH) {
    warnings.push(
      'Parte do domínio da plataforma extrapola a extensão do MDT importado. Áreas externas não recebem volume zero e são descontadas da cobertura.',
    );
  }

  // Orçamento seguro de memória/tempo
  let step = 1;
  if (estCells > maxCells) {
    if (!allowResampledApprox) {
      throw new PlatformBudgetExceededError(estCells, maxCells);
    }
    step = Math.ceil(Math.sqrt(estCells / maxCells));
    warnings.push(
      `Domínio excedeu o orçamento seguro (${estCells.toLocaleString('pt-BR')} células). Análise executada em resolução aproximada (fator ${step}×).`,
    );
  }

  const dstW = Math.max(0, Math.ceil((c1 - c0) / step));
  const dstH = Math.max(0, Math.ceil((r1 - r0) / step));
  let band = new Float32Array(0);

  if (dstW > 0 && dstH > 0) {
    onProgress?.('Lendo janela mínima do MDT...', 30);
    if (signal?.aborted) {
      throw new DOMException('Cálculo de plataforma cancelado.', 'AbortError');
    }
    if (hasNative && nativeSource) {
      const rasters = await nativeSource.image.readRasters({
        window: [c0, r0, c1, r1],
        samples: [0],
        width: dstW,
        height: dstH,
        interleave: false,
        signal,
      });
      const rawBand = (Array.isArray(rasters) ? rasters[0] : rasters) as ArrayLike<number>;
      band = new Float32Array(dstW * dstH);
      for (let i = 0; i < band.length; i += 1) {
        const val = Number(rawBand?.[i]);
        band[i] = isNoDataVal(val, metadata.noDataValue) ? Number.NaN : val;
      }
    } else {
      // Grade reduzida (fallback explicitamente autorizado)
      warnings.push(
        `Handle nativo ausente: análise executada sobre a grade reduzida em memória (${metadata.width}×${metadata.height}), NÃO equivale ao MDT nativo de ${nativeResolutionM.toFixed(2)} m.`,
      );
      band = new Float32Array(dstW * dstH);
      for (let dy = 0; dy < dstH; dy += 1) {
        const rr = Math.min(metadata.height - 1, r0 + Math.floor(dy * step));
        for (let dx = 0; dx < dstW; dx += 1) {
          const cc = Math.min(metadata.width - 1, c0 + Math.floor(dx * step));
          const val = dataset.data[rr * metadata.width + cc];
          band[dy * dstW + dx] = isNoDataVal(val, metadata.noDataValue) ? Number.NaN : val;
        }
      }
    }
  }

  onProgress?.('Integrando células e fronteiras em EPSG:31984...', 60);
  const cellW = pxW * step;
  const cellH = pxH * step;
  const effectiveResolutionM = Math.max(cellW, cellH);

  const cells: PlatformCutFillCell[] = [];
  let coveredAreaM2 = 0;
  let noDataAreaM2 = 0;
  let outsideRasterAreaM2 = 0;
  let partialBoundaryCellCount = 0;
  let noDataCellCount = 0;
  let outsideCellCount = 0;
  let totalCellsEvaluated = 0;

  let minElev = Infinity;
  let maxElev = -Infinity;
  let weightedElevSum = 0;

  // Iteração pela grade do domínio (inclui eventual área fora do raster para contabilidade fiel!)
  const iterC0 = Math.floor((dRMinX - rMinX) / cellW);
  const iterC1 = Math.ceil((dRMaxX - rMinX) / cellW);
  const iterR0 = Math.floor((rMaxY - dRMaxY) / cellH);
  const iterR1 = Math.ceil((rMaxY - dRMinY) / cellH);

  // Calcula passo de iteração para manter UI responsiva
  const totalIterRows = Math.max(1, iterR1 - iterR0);

  for (let ir = iterR0; ir < iterR1; ir += 1) {
    if (signal?.aborted) {
      throw new DOMException('Cálculo de plataforma cancelado.', 'AbortError');
    }
    if ((ir - iterR0) % 24 === 0 && ir > iterR0) {
      const pct = 60 + Math.round(((ir - iterR0) / totalIterRows) * 35);
      onProgress?.('Integrando células e fronteiras em EPSG:31984...', pct);
      await new Promise((res) => setTimeout(res, 0));
    }

    const cellMaxY = rMaxY - ir * cellH;
    const cellMinY = cellMaxY - cellH;

    for (let ic = iterC0; ic < iterC1; ic += 1) {
      const cellMinX = rMinX + ic * cellW;
      const cellMaxX = cellMinX + cellW;

      // Converte cantos para EPSG:31984 se raster estiver em outro CRS
      let uMinX = cellMinX;
      let uMaxX = cellMaxX;
      let uMinY = cellMinY;
      let uMaxY = cellMaxY;
      if (projCrs !== 'EPSG:31984') {
        const [x1, y1] = proj4(projCrs, 'EPSG:31984', [cellMinX, cellMinY]);
        const [x2, y2] = proj4(projCrs, 'EPSG:31984', [cellMaxX, cellMaxY]);
        uMinX = Math.min(x1, x2);
        uMaxX = Math.max(x1, x2);
        uMinY = Math.min(y1, y2);
        uMaxY = Math.max(y1, y2);
      }

      const overlap = computeCellOverlapAreaM2(
        uMinX,
        uMinY,
        uMaxX,
        uMaxY,
        domainPolys,
        requestedMethod,
      );
      if (overlap.areaM2 <= 1e-6) continue;

      totalCellsEvaluated += 1;
      if (overlap.isPartial) partialBoundaryCellCount += 1;

      const cx = (uMinX + uMaxX) * 0.5;
      const cy = (uMinY + uMaxY) * 0.5;

      // Mapeia o centro da célula para a janela lida do raster
      const rc = Math.floor(((cellMinX + cellMaxX) * 0.5 - rMinX) / pxW);
      const rr = Math.floor((rMaxY - (cellMinY + cellMaxY) * 0.5) / pxH);

      if (rc < c0 || rc >= c1 || rr < r0 || rr >= r1 || dstW === 0 || dstH === 0) {
        outsideCellCount += 1;
        outsideRasterAreaM2 += overlap.areaM2;
        continue;
      }

      const dx = Math.max(0, Math.min(dstW - 1, Math.floor((rc - c0) / step)));
      const dy = Math.max(0, Math.min(dstH - 1, Math.floor((rr - r0) / step)));
      const elev = band[dy * dstW + dx];

      if (!Number.isFinite(elev)) {
        noDataCellCount += 1;
        noDataAreaM2 += overlap.areaM2;
        continue;
      }

      coveredAreaM2 += overlap.areaM2;
      weightedElevSum += elev * overlap.areaM2;
      if (elev < minElev) minElev = elev;
      if (elev > maxElev) maxElev = elev;

      cells.push({
        col: ic,
        row: ir,
        centerX: cx,
        centerY: cy,
        cellWidthM: uMaxX - uMinX,
        cellHeightM: uMaxY - uMinY,
        areaM2: overlap.areaM2,
        elevationM: elev,
        isPartial: overlap.isPartial,
      });
    }
  }

  const coveragePct = domainAreaM2 > 0 ? Math.min(100, (coveredAreaM2 / domainAreaM2) * 100) : 0;
  if (noDataCellCount > 0) {
    warnings.push(
      `${noDataCellCount} célula(s) NoData (${roundNum(noDataAreaM2, 1)} m²) não foram interpoladas nem contabilizadas com volume zero.`,
    );
  }
  if (coveragePct < 99.5) {
    warnings.push(
      `Cobertura válida do MDT no domínio é de ${roundNum(coveragePct, 1)}% (${roundNum(coveredAreaM2, 1)} / ${roundNum(domainAreaM2, 1)} m²).`,
    );
  }
  if (!metadata.verticalDatumDeclared) {
    warnings.push(
      'Referencial vertical não declarado no GeoTIFF. Altitudes tratadas de forma relativa à fonte MDT municipal, sem mistura com AWS Terrarium.',
    );
  }
  if (requestedMethod === 'pixel-center-approx') {
    warnings.push(
      'Integração executada por aproximação de centro de célula (não ponderada nas bordas).',
    );
  }

  const minElevationM = Number.isFinite(minElev) ? roundNum(minElev, 3) : 0;
  const maxElevationM = Number.isFinite(maxElev) ? roundNum(maxElev, 3) : 0;
  const meanElevationM =
    coveredAreaM2 > 0 ? roundNum(weightedElevSum / coveredAreaM2, 3) : 0;

  const grid: PlatformCutFillGrid = {
    datasetId: dataset.id,
    sourceName: metadata.fileName,
    sourceEpsg: metadata.horizontalEpsg ?? projCrs,
    verticalDatum: metadata.verticalDatum,
    verticalDatumDeclared: metadata.verticalDatumDeclared,
    isNativeResolution: hasNative && step === 1,
    nativeResolutionM: roundNum(nativeResolutionM, 3),
    effectiveResolutionM: roundNum(effectiveResolutionM, 3),
    integrationMethod: requestedMethod,
    domainKind,
    domainLabel: getPlatformDomainLabel(domainKind),
    domainAreaM2: roundNum(domainAreaM2, 2),
    domainPartCount: domainPolys.length,
    domainFeatureWgs84: domainFeature,
    coveredAreaM2: roundNum(coveredAreaM2, 2),
    noDataAreaM2: roundNum(noDataAreaM2, 2),
    outsideRasterAreaM2: roundNum(outsideRasterAreaM2, 2),
    coveragePct: roundNum(coveragePct, 2),
    totalCellsEvaluated,
    partialBoundaryCellCount,
    noDataCellCount,
    outsideCellCount,
    minElevationM,
    meanElevationM,
    maxElevationM,
    rangeM: roundNum(maxElevationM - minElevationM, 3),
    cells,
    warnings,
    computedAt: new Date().toISOString(),
  };

  if (gridCache.size >= MAX_GRID_CACHE) {
    const oldest = gridCache.keys().next().value;
    if (oldest !== undefined) gridCache.delete(oldest);
  }
  gridCache.set(cacheKey, grid);

  onProgress?.('Concluído', 100);
  return grid;
}

// ============================================================================
// SOLVER NUMÉRICO DE EQUILÍBRIO CORTE = ATERRO E AVALIAÇÃO INSTANTÂNEA
// ============================================================================

/**
 * Resolve numericamente por bisseção a cota de plataforma `z*` tal que
 * o balanço volumétrico geométrico (Volume_aterro - Volume_corte) = 0,
 * utilizando a área de contribuição exata de cada célula válida.
 */
export function solveBalancedPlatformElevation(
  cells: PlatformCutFillCell[],
  minElev: number,
  maxElev: number,
  solveTolM = PLATFORM_EQUILIBRIUM_SOLVE_TOL_M,
): number | null {
  if (cells.length === 0) return null;
  if (Math.abs(maxElev - minElev) <= 1e-6) return roundNum(minElev, 3);

  let lo = minElev;
  let hi = maxElev;
  for (let iter = 0; iter < 48; iter += 1) {
    const mid = (lo + hi) * 0.5;
    let balance = 0;
    for (const c of cells) {
      balance += (mid - c.elevationM) * c.areaM2;
    }
    if (hi - lo <= solveTolM * 0.25 || Math.abs(balance) <= 1e-4) {
      return roundNum(mid, 3);
    }
    if (balance < 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return roundNum((lo + hi) * 0.5, 3);
}

function computeMassBalance(
  cutInSituM3: number,
  fillCompactedGeomM3: number,
  geotech?: PlatformGeotechParams | null,
): PlatformMassBalanceResult {
  const b = geotech?.bulkingFactor;
  const c = geotech?.compactionFactor;
  const lossPct = geotech?.lossPct;
  const borrow = geotech?.borrowMaterialM3;

  const hasAny =
    (b !== null && b !== undefined && Number.isFinite(b) && b > 0) ||
    (c !== null && c !== undefined && Number.isFinite(c) && c > 0) ||
    (lossPct !== null && lossPct !== undefined && Number.isFinite(lossPct) && lossPct >= 0) ||
    (borrow !== null && borrow !== undefined && Number.isFinite(borrow) && borrow >= 0);

  if (!hasAny) {
    return {
      hasGeotechParams: false,
      cutInSituM3: roundNum(cutInSituM3, 2),
      cutBulkedM3: null,
      fillCompactedGeomM3: roundNum(fillCompactedGeomM3, 2),
      fillRequiredBankM3: null,
      lossM3: null,
      usableCutM3: null,
      surplusM3: null,
      borrowNeededM3: null,
      note: 'Sem fatores geotécnicos informados: apenas volumes geométricos exibidos. Não se presume equivalência entre corte in situ e aterro compactado.',
    };
  }

  const bulking = b && b > 0 ? b : 1;
  const compaction = c && c > 0 ? c : 1;
  const lossRatio = lossPct && lossPct >= 0 ? Math.min(0.95, lossPct / 100) : 0;
  const borrowAdd = borrow && borrow >= 0 ? borrow : 0;

  const cutBulkedM3 = cutInSituM3 * bulking;
  const fillRequiredBankM3 = fillCompactedGeomM3 / compaction;
  const lossM3 = cutInSituM3 * lossRatio;
  const usableCutM3 = Math.max(0, cutInSituM3 - lossM3) + borrowAdd;
  const netBank = usableCutM3 - fillRequiredBankM3;

  return {
    hasGeotechParams: true,
    cutInSituM3: roundNum(cutInSituM3, 2),
    cutBulkedM3: roundNum(cutBulkedM3, 2),
    fillCompactedGeomM3: roundNum(fillCompactedGeomM3, 2),
    fillRequiredBankM3: roundNum(fillRequiredBankM3, 2),
    lossM3: roundNum(lossM3, 2),
    usableCutM3: roundNum(usableCutM3, 2),
    surplusM3: netBank > 0 ? roundNum(netBank, 2) : 0,
    borrowNeededM3: netBank < 0 ? roundNum(-netBank, 2) : 0,
    note: 'Estimativa geotécnica preliminar calculada exclusivamente com fatores informados manualmente pelo usuário.',
  };
}

function cellRectWgs84(cell: PlatformCutFillCell): Position[] {
  const hw = cell.cellWidthM * 0.5;
  const hh = cell.cellHeightM * 0.5;
  const c1 = sirgasUtm24SToWgs84(cell.centerX - hw, cell.centerY - hh);
  const c2 = sirgasUtm24SToWgs84(cell.centerX + hw, cell.centerY - hh);
  const c3 = sirgasUtm24SToWgs84(cell.centerX + hw, cell.centerY + hh);
  const c4 = sirgasUtm24SToWgs84(cell.centerX - hw, cell.centerY + hh);
  return [c1, c2, c3, c4, c1];
}

/**
 * Avalia instantaneamente volumes de corte, aterro, balanço geométrico, linhas de
 * interseção (corte ↔ aterro) e balanço opcional de massas sobre a grade em cache.
 */
export function evaluatePlatformCutFill(params: {
  grid: PlatformCutFillGrid;
  lotId: string;
  cadastralCode: string | null;
  elevationMode: PlatformElevationMode;
  manualElevationM: number;
  buildingHeightM: number;
  geotechParams?: PlatformGeotechParams | null;
  balanceBandToleranceM?: number;
  /** Limita quantidade de polígonos vetoriais gerados para renderização ágil no MapLibre. */
  maxRenderCellFeatures?: number;
}): PlatformCutFillResult {
  const {
    grid,
    lotId,
    cadastralCode,
    elevationMode,
    manualElevationM,
    buildingHeightM,
    geotechParams,
  } = params;
  const bandTol = params.balanceBandToleranceM ?? PLATFORM_BALANCE_BAND_TOLERANCE_M;
  const maxRender = params.maxRenderCellFeatures ?? 3500;

  const balancedElevationM = solveBalancedPlatformElevation(
    grid.cells,
    grid.minElevationM,
    grid.maxElevationM,
  );

  let platformElevationM = manualElevationM;
  if (elevationMode === 'min') platformElevationM = grid.minElevationM;
  else if (elevationMode === 'mean') platformElevationM = grid.meanElevationM;
  else if (elevationMode === 'max') platformElevationM = grid.maxElevationM;
  else if (elevationMode === 'balanced') {
    platformElevationM = balancedElevationM ?? grid.meanElevationM;
  }

  let cutAreaM2 = 0;
  let fillAreaM2 = 0;
  let balanceAreaM2 = 0;
  let cutVolumeInSituM3 = 0;
  let fillVolumeCompactedM3 = 0;
  let minDeltaZ = Infinity;
  let maxDeltaZ = -Infinity;
  let weightedDeltaSum = 0;

  const cellMap = new Map<string, {cell: PlatformCutFillCell; dz: number}>();
  const cutFeatures: Feature<Polygon>[] = [];
  const fillFeatures: Feature<Polygon>[] = [];
  const balanceFeatures: Feature<Polygon>[] = [];

  // Fator de amostragem visual para não travar o WebGL em lotes gigantes
  const renderStride =
    grid.cells.length > maxRender ? Math.ceil(grid.cells.length / maxRender) : 1;

  for (let i = 0; i < grid.cells.length; i += 1) {
    const cell = grid.cells[i];
    const dz = platformElevationM - cell.elevationM;
    cellMap.set(`${cell.col}:${cell.row}`, {cell, dz});

    if (dz < minDeltaZ) minDeltaZ = dz;
    if (dz > maxDeltaZ) maxDeltaZ = dz;
    weightedDeltaSum += dz * cell.areaM2;

    if (dz < -bandTol) {
      cutAreaM2 += cell.areaM2;
      cutVolumeInSituM3 += -dz * cell.areaM2;
      if (i % renderStride === 0) {
        cutFeatures.push({
          type: 'Feature',
          geometry: {type: 'Polygon', coordinates: [cellRectWgs84(cell)]},
          properties: {
            _cf_kind: 'cut',
            _cf_dz_m: roundNum(dz, 3),
            _cf_elev_m: roundNum(cell.elevationM, 3),
            _cf_area_m2: roundNum(cell.areaM2, 3),
          },
        });
      }
    } else if (dz > bandTol) {
      fillAreaM2 += cell.areaM2;
      fillVolumeCompactedM3 += dz * cell.areaM2;
      if (i % renderStride === 0) {
        fillFeatures.push({
          type: 'Feature',
          geometry: {type: 'Polygon', coordinates: [cellRectWgs84(cell)]},
          properties: {
            _cf_kind: 'fill',
            _cf_dz_m: roundNum(dz, 3),
            _cf_elev_m: roundNum(cell.elevationM, 3),
            _cf_area_m2: roundNum(cell.areaM2, 3),
          },
        });
      }
    } else {
      balanceAreaM2 += cell.areaM2;
      if (i % renderStride === 0) {
        balanceFeatures.push({
          type: 'Feature',
          geometry: {type: 'Polygon', coordinates: [cellRectWgs84(cell)]},
          properties: {
            _cf_kind: 'balance',
            _cf_dz_m: roundNum(dz, 3),
            _cf_elev_m: roundNum(cell.elevationM, 3),
            _cf_area_m2: roundNum(cell.areaM2, 3),
          },
        });
      }
    }
  }

  // Gera segmentos de interseção (cruzamento zero corte ↔ aterro) entre células vizinhas
  const intersectionLines: Feature<LineString>[] = [];
  for (const {cell, dz} of cellMap.values()) {
    const right = cellMap.get(`${cell.col + 1}:${cell.row}`);
    if (right && ((dz < 0 && right.dz > 0) || (dz > 0 && right.dz < 0))) {
      const t = Math.abs(dz) / (Math.abs(dz) + Math.abs(right.dz));
      const ix = cell.centerX + t * (right.cell.centerX - cell.centerX);
      const hh = cell.cellHeightM * 0.5;
      intersectionLines.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            sirgasUtm24SToWgs84(ix, cell.centerY - hh),
            sirgasUtm24SToWgs84(ix, cell.centerY + hh),
          ],
        },
        properties: {_cf_kind: 'intersection'},
      });
    }
    const below = cellMap.get(`${cell.col}:${cell.row + 1}`);
    if (below && ((dz < 0 && below.dz > 0) || (dz > 0 && below.dz < 0))) {
      const t = Math.abs(dz) / (Math.abs(dz) + Math.abs(below.dz));
      const iy = cell.centerY + t * (below.cell.centerY - cell.centerY);
      const hw = cell.cellWidthM * 0.5;
      intersectionLines.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            sirgasUtm24SToWgs84(cell.centerX - hw, iy),
            sirgasUtm24SToWgs84(cell.centerX + hw, iy),
          ],
        },
        properties: {_cf_kind: 'intersection'},
      });
    }
  }

  const maxCutDepthM = Number.isFinite(minDeltaZ) ? Math.max(0, -minDeltaZ) : 0;
  const maxFillHeightM = Number.isFinite(maxDeltaZ) ? Math.max(0, maxDeltaZ) : 0;
  const meanDeltaZM = grid.coveredAreaM2 > 0 ? weightedDeltaSum / grid.coveredAreaM2 : 0;
  const geometricBalanceM3 = fillVolumeCompactedM3 - cutVolumeInSituM3;

  const warnings = [...grid.warnings];
  warnings.push(
    'Estimativa volumétrica preliminar restrita ao domínio selecionado: não considera taludes, bermas, contenções, muros de arrimo ou restrições ambientais.',
  );
  if (grid.cells.length > 0 && platformElevationM < grid.minElevationM - 0.05) {
    warnings.push(
      `Plataforma (${platformElevationM.toFixed(2)} m) está ${(grid.minElevationM - platformElevationM).toFixed(2)} m abaixo da cota mínima do MDT (${grid.minElevationM.toFixed(2)} m) — escavação integral.`,
    );
  }
  if (grid.cells.length > 0 && platformElevationM > grid.maxElevationM + 0.05) {
    warnings.push(
      `Plataforma (${platformElevationM.toFixed(2)} m) está ${(platformElevationM - grid.maxElevationM).toFixed(2)} m acima da cota máxima do MDT (${grid.maxElevationM.toFixed(2)} m) — aterro integral.`,
    );
  }

  const massBalance = computeMassBalance(
    cutVolumeInSituM3,
    fillVolumeCompactedM3,
    geotechParams,
  );

  return {
    lotId,
    cadastralCode,
    crs: 'EPSG:31984',
    displayCrs: 'EPSG:4326',
    domainKind: grid.domainKind,
    domainLabel: grid.domainLabel,
    elevationMode,
    platformElevationM: roundNum(platformElevationM, 3),
    balancedElevationM,
    buildingHeightM: roundNum(buildingHeightM, 2),
    absoluteTopElevationM: roundNum(platformElevationM + buildingHeightM, 3),
    sourceName: grid.sourceName,
    sourceEpsg: grid.sourceEpsg,
    verticalDatum: grid.verticalDatum,
    verticalDatumDeclared: grid.verticalDatumDeclared,
    isNativeResolution: grid.isNativeResolution,
    nativeResolutionM: grid.nativeResolutionM,
    effectiveResolutionM: grid.effectiveResolutionM,
    integrationMethod: grid.integrationMethod,
    integrationMethodLabel:
      grid.integrationMethod === 'exact-cell-polygon'
        ? 'Interseção exata célula × polígono (ponderada por área)'
        : 'Aproximação por centro de célula',
    balanceBandToleranceM: bandTol,
    equilibriumSolveToleranceM: PLATFORM_EQUILIBRIUM_SOLVE_TOL_M,
    terrainStats: {
      minElevationM: grid.minElevationM,
      meanElevationM: grid.meanElevationM,
      maxElevationM: grid.maxElevationM,
      rangeM: grid.rangeM,
    },
    summary: {
      terrainAreaM2: grid.domainAreaM2,
      coveredAreaM2: grid.coveredAreaM2,
      noDataAreaM2: grid.noDataAreaM2,
      outsideRasterAreaM2: grid.outsideRasterAreaM2,
      coveragePct: grid.coveragePct,
      cutAreaM2: roundNum(cutAreaM2, 2),
      fillAreaM2: roundNum(fillAreaM2, 2),
      balanceAreaM2: roundNum(balanceAreaM2, 2),
      cutVolumeInSituM3: roundNum(cutVolumeInSituM3, 2),
      fillVolumeCompactedM3: roundNum(fillVolumeCompactedM3, 2),
      geometricBalanceM3: roundNum(geometricBalanceM3, 2),
      maxCutDepthM: roundNum(maxCutDepthM, 3),
      maxFillHeightM: roundNum(maxFillHeightM, 3),
      minDeltaZM: Number.isFinite(minDeltaZ) ? roundNum(minDeltaZ, 3) : 0,
      maxDeltaZM: Number.isFinite(maxDeltaZ) ? roundNum(maxDeltaZ, 3) : 0,
      meanDeltaZM: roundNum(meanDeltaZM, 3),
      totalCellsEvaluated: grid.totalCellsEvaluated,
      validCellCount: grid.cells.length,
      partialBoundaryCellCount: grid.partialBoundaryCellCount,
      noDataCellCount: grid.noDataCellCount,
      outsideCellCount: grid.outsideCellCount,
    },
    massBalance,
    mapGeoJson: {
      domainBoundary: {
        type: 'FeatureCollection',
        features: [grid.domainFeatureWgs84],
      },
      cutCells: {type: 'FeatureCollection', features: cutFeatures},
      fillCells: {type: 'FeatureCollection', features: fillFeatures},
      balanceCells: {type: 'FeatureCollection', features: balanceFeatures},
      intersectionLines: {type: 'FeatureCollection', features: intersectionLines},
    },
    warnings,
    disclaimer: PLATFORM_DISCLAIMER,
    normativeValidationStatus: 'not-validated',
    computedAt: new Date().toISOString(),
  };
}

// ============================================================================
// PERFIL COMPARATIVO (TERRENO NATURAL VS PLATAFORMA)
// ============================================================================

export async function computePlatformComparisonProfile(params: {
  dataset: LocalMdtRuntimeDataset;
  lineCoordsWgs84: Position[];
  platformElevationM: number;
  label?: string;
  spacingM?: number;
  signal?: AbortSignal;
}): Promise<PlatformComparisonProfile> {
  const {dataset, lineCoordsWgs84, platformElevationM} = params;
  const spacingM = Math.max(0.5, params.spacingM ?? 1);

  if (lineCoordsWgs84.length < 2) {
    throw new Error('O perfil comparativo exige ao menos 2 vértices.');
  }

  const line = turf.lineString(lineCoordsWgs84);
  const totalLenM = turf.length(line, {units: 'meters'});
  const count = Math.max(2, Math.min(1000, Math.ceil(totalLenM / spacingM) + 1));

  const queryPts: Array<{lng: number; lat: number; dist: number; xUtm: number; yUtm: number}> = [];
  for (let i = 0; i < count; i += 1) {
    const dist = i === count - 1 ? totalLenM : (totalLenM * i) / (count - 1);
    const pt = turf.along(line, dist, {units: 'meters'}).geometry.coordinates;
    const utm = wgs84ToSirgasUtm24S(pt[0], pt[1]);
    queryPts.push({
      lng: pt[0],
      lat: pt[1],
      dist,
      xUtm: utm.easting,
      yUtm: utm.northing,
    });
  }

  const batch = await sampleLocalMdtNativeBatch(
    dataset,
    queryPts.map((p): [number, number] => [p.lng, p.lat]),
    {signal: params.signal},
  );
  const [srcMinX, srcMinY, srcMaxX, srcMaxY] = dataset.metadata.bboxSource;

  const points: PlatformComparisonProfilePoint[] = [];
  let accum3d = 0;
  let allValidFor3d = true;
  let cutLengthM = 0;
  let fillLengthM = 0;
  let intersectionCount = 0;

  for (let i = 0; i < queryPts.length; i += 1) {
    const qp = queryPts[i];
    const elev = batch.elevations[i] ?? null;
    const isInsideRaster =
      qp.xUtm >= srcMinX && qp.xUtm <= srcMaxX && qp.yUtm >= srcMinY && qp.yUtm <= srcMaxY;
    const dz = elev !== null ? platformElevationM - elev : null;
    let status: PlatformComparisonProfilePoint['status'] = 'outside';
    if (elev === null) {
      status = isInsideRaster ? 'nodata' : 'outside';
    } else if (dz !== null) {
      if (dz < -PLATFORM_BALANCE_BAND_TOLERANCE_M) status = 'cut';
      else if (dz > PLATFORM_BALANCE_BAND_TOLERANCE_M) status = 'fill';
      else status = 'balance';
    }

    if (i > 0) {
      const prev = points[i - 1];
      const segHoriz = qp.dist - prev.horizontalDistM;
      if (prev.terrainElevationM !== null && elev !== null) {
        accum3d += Math.hypot(segHoriz, elev - prev.terrainElevationM);
        if (prev.deltaZM !== null && dz !== null) {
          if ((prev.deltaZM < 0 && dz > 0) || (prev.deltaZM > 0 && dz < 0)) {
            intersectionCount += 1;
          }
          const avgDz = (prev.deltaZM + dz) * 0.5;
          if (avgDz < -PLATFORM_BALANCE_BAND_TOLERANCE_M) cutLengthM += segHoriz;
          else if (avgDz > PLATFORM_BALANCE_BAND_TOLERANCE_M) fillLengthM += segHoriz;
        }
      } else {
        allValidFor3d = false;
      }
    }

    points.push({
      index: i,
      horizontalDistM: roundNum(qp.dist, 2),
      dist3dM: allValidFor3d ? roundNum(accum3d, 2) : null,
      lng: qp.lng,
      lat: qp.lat,
      xUtm: roundNum(qp.xUtm, 2),
      yUtm: roundNum(qp.yUtm, 2),
      terrainElevationM: elev !== null ? roundNum(elev, 3) : null,
      platformElevationM: roundNum(platformElevationM, 3),
      deltaZM: dz !== null ? roundNum(dz, 3) : null,
      status,
    });
  }

  return {
    label: params.label ?? 'Perfil comparativo MDT × Plataforma',
    sourceName: dataset.metadata.fileName,
    sourceEpsg: dataset.metadata.horizontalEpsg ?? dataset.projCrs,
    verticalDatum: dataset.metadata.verticalDatum,
    verticalDatumDeclared: dataset.metadata.verticalDatumDeclared,
    isNativeResolution: Boolean(dataset.nativeSource),
    effectiveResolutionM: roundNum(
      (dataset.metadata.bboxSource[2] - dataset.metadata.bboxSource[0]) /
        (dataset.nativeSource ? dataset.metadata.originalWidth : dataset.metadata.width),
      3,
    ),
    platformElevationM: roundNum(platformElevationM, 3),
    totalHorizontalDistM: roundNum(totalLenM, 2),
    totalDist3dM: allValidFor3d ? roundNum(accum3d, 2) : null,
    cutLengthM: roundNum(cutLengthM, 2),
    fillLengthM: roundNum(fillLengthM, 2),
    intersectionCount,
    points,
    warnings: !dataset.nativeSource
      ? ['Perfil gerado sobre grade reduzida (handle nativo ausente).']
      : [],
    computedAt: new Date().toISOString(),
  };
}

// ============================================================================
// EXPORTAÇÕES (JSON, CSV, GEOJSON, PERFIL E GLB 3D)
// ============================================================================

export function buildPlatformCutFillJsonPayload(
  result: PlatformCutFillResult,
  geotechParams?: PlatformGeotechParams | null,
) {
  return {
    schemaVersion: 'geovix-platform-cutfill-v1',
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
    lot: {
      lotId: result.lotId,
      cadastralCode: result.cadastralCode,
    },
    domain: {
      kind: result.domainKind,
      label: result.domainLabel,
    },
    platform: {
      elevationMode: result.elevationMode,
      platformElevationM: result.platformElevationM,
      balancedElevationM: result.balancedElevationM,
      buildingHeightM: result.buildingHeightM,
      absoluteTopElevationM: result.absoluteTopElevationM,
    },
    method: {
      integrationMethod: result.integrationMethod,
      label: result.integrationMethodLabel,
      balanceBandToleranceM: result.balanceBandToleranceM,
      equilibriumSolveToleranceM: result.equilibriumSolveToleranceM,
    },
    terrainStats: result.terrainStats,
    summary: result.summary,
    geotechInputs: geotechParams ?? DEFAULT_PLATFORM_GEOTECH_PARAMS,
    massBalance: result.massBalance,
    warnings: result.warnings,
  };
}

export function buildPlatformCutFillCsvText(result: PlatformCutFillResult): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const header = [
    'lote_id',
    'inscricao',
    'dominio',
    'modo_cota',
    'crs_calculo',
    'fonte_mdt',
    'resolucao_nativa_m',
    'resolucao_efetiva_m',
    'metodo_integracao',
    'cota_min_mdt_m',
    'cota_media_mdt_m',
    'cota_max_mdt_m',
    'cota_equilibrio_m',
    'cota_plataforma_m',
    'altura_edificacao_m',
    'cota_topo_absoluta_m',
    'area_dominio_m2',
    'area_coberta_m2',
    'cobertura_pct',
    'area_corte_m2',
    'area_aterro_m2',
    'area_equilibrio_m2',
    'volume_corte_insitu_m3',
    'volume_aterro_geom_m3',
    'balanco_geometrico_m3',
    'corte_max_m',
    'aterro_max_m',
    'celulas_validas',
    'celulas_parciais_borda',
    'celulas_nodata',
    'aviso_legal',
  ].join(';');

  const row = [
    result.lotId,
    result.cadastralCode ?? '',
    result.domainLabel,
    result.elevationMode,
    result.crs,
    result.sourceName,
    result.nativeResolutionM,
    result.effectiveResolutionM,
    result.integrationMethod,
    result.terrainStats.minElevationM,
    result.terrainStats.meanElevationM,
    result.terrainStats.maxElevationM,
    result.balancedElevationM ?? '',
    result.platformElevationM,
    result.buildingHeightM,
    result.absoluteTopElevationM,
    result.summary.terrainAreaM2,
    result.summary.coveredAreaM2,
    result.summary.coveragePct,
    result.summary.cutAreaM2,
    result.summary.fillAreaM2,
    result.summary.balanceAreaM2,
    result.summary.cutVolumeInSituM3,
    result.summary.fillVolumeCompactedM3,
    result.summary.geometricBalanceM3,
    result.summary.maxCutDepthM,
    result.summary.maxFillHeightM,
    result.summary.validCellCount,
    result.summary.partialBoundaryCellCount,
    result.summary.noDataCellCount,
    result.disclaimer,
  ]
    .map(esc)
    .join(';');

  return [header, row].join('\n');
}

export function buildPlatformCutFillGeoJson(
  result: PlatformCutFillResult,
): FeatureCollection<Polygon | MultiPolygon | LineString> {
  const features: Array<Feature<Polygon | MultiPolygon | LineString>> = [];

  for (const f of result.mapGeoJson.domainBoundary.features) {
    features.push({
      ...f,
      properties: {
        feature_role: 'platform_domain_boundary',
        lot_id: result.lotId,
        cadastral_code: result.cadastralCode,
        domain_kind: result.domainKind,
        platform_elevation_m: result.platformElevationM,
        crs_calc: result.crs,
        disclaimer: result.disclaimer,
      },
    });
  }
  for (const f of result.mapGeoJson.cutCells.features) {
    features.push({...f, properties: {...f.properties, feature_role: 'cut_cell'}});
  }
  for (const f of result.mapGeoJson.fillCells.features) {
    features.push({...f, properties: {...f.properties, feature_role: 'fill_cell'}});
  }
  for (const f of result.mapGeoJson.intersectionLines.features) {
    features.push({...f, properties: {...f.properties, feature_role: 'cut_fill_intersection'}});
  }
  return {type: 'FeatureCollection', features};
}

export function buildPlatformComparisonProfileCsv(profile: PlatformComparisonProfile): string {
  const header = [
    'indice',
    'dist_horiz_m',
    'dist_3d_m',
    'utm_e',
    'utm_n',
    'cota_mdt_m',
    'cota_plataforma_m',
    'delta_z_m',
    'situacao',
    'fonte_mdt',
  ].join(';');
  const rows = profile.points.map((p) =>
    [
      p.index,
      p.horizontalDistM,
      p.dist3dM ?? '',
      p.xUtm,
      p.yUtm,
      p.terrainElevationM ?? '',
      p.platformElevationM,
      p.deltaZM ?? '',
      p.status,
      profile.sourceName,
    ].join(';'),
  );
  return [header, ...rows].join('\n');
}

export function buildPlatformComparisonProfileGeoJson(
  profile: PlatformComparisonProfile,
): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: profile.points.map((p) => [p.lng, p.lat]),
        },
        properties: {
          label: profile.label,
          source_name: profile.sourceName,
          source_epsg: profile.sourceEpsg,
          platform_elevation_m: profile.platformElevationM,
          total_horiz_dist_m: profile.totalHorizontalDistM,
          total_dist_3d_m: profile.totalDist3dM,
          cut_length_m: profile.cutLengthM,
          fill_length_m: profile.fillLengthM,
          intersection_count: profile.intersectionCount,
        },
      },
    ],
  };
}

/**
 * Constrói cena Three.js (sem InstancedMesh) em metros reais (EPSG:31984 local)
 * contendo plataforma horizontal, envelope edificável apoiado na plataforma e
 * prismas de corte/aterro alinhados à mesma origem e referência altimétrica.
 */
export function buildPlatformCutFillThreeGroup(params: {
  result: PlatformCutFillResult;
  grid: PlatformCutFillGrid;
  envelopeResult: BuildableEnvelopeResult | null;
  visibility?: Partial<PlatformLayerVisibility>;
}): THREE.Group {
  const {result, grid, envelopeResult} = params;
  const vis = {...DEFAULT_PLATFORM_LAYER_VISIBILITY, ...params.visibility};

  const group = new THREE.Group();
  group.name = `GeoVix_Platform_CutFill_${result.cadastralCode || result.lotId}`;
  group.userData = {
    crsProjected: result.crs,
    platformElevationM: result.platformElevationM,
    buildingHeightM: result.buildingHeightM,
    absoluteTopElevationM: result.absoluteTopElevationM,
    cutVolumeInSituM3: result.summary.cutVolumeInSituM3,
    fillVolumeCompactedM3: result.summary.fillVolumeCompactedM3,
    disclaimer: result.disclaimer,
  };

  // Origem local: centroide do envelope ou do domínio
  const originWgs =
    envelopeResult?.originWgs84 ??
    (turf.centroid(grid.domainFeatureWgs84).geometry.coordinates as [number, number]);
  const originUtm = wgs84ToSirgasUtm24S(originWgs[0], originWgs[1]);

  // 1. Plataforma horizontal (laje delgada de 0,15 m no nível platformElevationM)
  // Convenção Three.js: shape (east, north) -> rotateX(-Math.PI/2) -> (east, depth, -north)
  if (vis.showPlatform) {
    const domRings =
      grid.domainFeatureWgs84.geometry.type === 'Polygon'
        ? grid.domainFeatureWgs84.geometry.coordinates
        : grid.domainFeatureWgs84.geometry.coordinates[0];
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
      geom.translate(0, result.platformElevationM - 0.15, 0);
      const mat = new THREE.MeshStandardMaterial({
        color: '#475569',
        transparent: true,
        opacity: Math.max(0.15, Math.min(0.95, vis.platformOpacity)),
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = 'platform_slab';
      group.add(mesh);
    }
  }

  // 2. Envelope edificável apoiado diretamente sobre platformElevationM
  if (vis.showEnvelope && envelopeResult) {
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
      const geom = new THREE.ExtrudeGeometry(shape, {
        depth: tier.tierHeightM,
        bevelEnabled: false,
      });
      geom.rotateX(-Math.PI / 2);
      geom.translate(0, result.platformElevationM + tier.heightFromM, 0);
      const mat = new THREE.MeshStandardMaterial({
        color: tier.zoneColor || '#0284c7',
        transparent: true,
        opacity: 0.58,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = `envelope_${tier.zoneCode}_t${tier.tierIndex}`;
      group.add(mesh);
    }
  }

  // 3. Células de corte e aterro (sub-amostradas se necessário para manter GLB leve)
  const stride = grid.cells.length > 600 ? Math.ceil(grid.cells.length / 600) : 1;
  const cutMat = new THREE.MeshStandardMaterial({
    color: '#e11d48',
    transparent: true,
    opacity: vis.cutFillOpacity,
  });
  const fillMat = new THREE.MeshStandardMaterial({
    color: '#0284c7',
    transparent: true,
    opacity: vis.cutFillOpacity,
  });

  for (let i = 0; i < grid.cells.length; i += stride) {
    const cell = grid.cells[i];
    const dz = result.platformElevationM - cell.elevationM;
    if (Math.abs(dz) <= result.balanceBandToleranceM) continue;
    const isCut = dz < 0;
    if (isCut && !vis.showCut) continue;
    if (!isCut && !vis.showFill) continue;

    const h = Math.max(0.05, Math.abs(dz));
    const geom = new THREE.BoxGeometry(
      cell.cellWidthM * stride * 0.96,
      h,
      cell.cellHeightM * stride * 0.96,
    );
    const x = cell.centerX - originUtm.easting;
    const z = -(cell.centerY - originUtm.northing);
    const yBottom = isCut ? result.platformElevationM : cell.elevationM;
    geom.translate(x, yBottom + h * 0.5, z);
    const mesh = new THREE.Mesh(geom, isCut ? cutMat : fillMat);
    mesh.name = `${isCut ? 'cut' : 'fill'}_${cell.col}_${cell.row}`;
    group.add(mesh);
  }

  return group;
}

export async function exportPlatformCutFillGlb(params: {
  result: PlatformCutFillResult;
  grid: PlatformCutFillGrid;
  envelopeResult: BuildableEnvelopeResult | null;
  visibility?: Partial<PlatformLayerVisibility>;
}): Promise<{blob: Blob; fileName: string; byteLength: number}> {
  const group = buildPlatformCutFillThreeGroup(params);
  try {
    const exporter = new GLTFExporter();
    const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        group,
        (output) => {
          if (output instanceof ArrayBuffer) {
            resolve(output);
          } else {
            const jsonStr = JSON.stringify(output);
            resolve(new TextEncoder().encode(jsonStr).buffer as ArrayBuffer);
          }
        },
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
        {binary: true},
      );
    });
    const safeId = (params.result.cadastralCode || params.result.lotId).replace(
      /[^a-zA-Z0-9_-]+/g,
      '_',
    );
    const blob = new Blob([arrayBuffer], {type: 'model/gltf-binary'});
    return {
      blob,
      fileName: `geovix_plataforma_corte_aterro_${safeId}_${params.result.domainKind}.glb`,
      byteLength: arrayBuffer.byteLength,
    };
  } finally {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}

export {ENVELOPE_DISCLAIMER};
