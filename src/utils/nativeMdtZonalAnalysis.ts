import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {Feature, FeatureCollection, MultiPolygon, Point, Polygon, Position} from 'geojson';
import type {
  NativeTransectPoint,
  NativeTransectProfile,
  NativeZonalSlopeClassBucket,
  NativeZonalStats,
  NativeZonalZonePortionStats,
  ParcelZonePortion,
} from '../types/geoarch';
import {
  sampleLocalMdtNativeBatch,
  type LocalMdtRuntimeDataset,
} from './localMdtRaster';

/**
 * Motor de estatísticas zonais nativas (Fase 9.2.7.2) sobre MDT GeoTIFF original (ex.: 17000×12000, 1 m, EPSG:31984).
 *
 * Princípios obrigatórios:
 * - Lê apenas as janelas mínimas necessárias do GeoTIFF (em blocos de até 512×512 com halo de 1 px para Horn 3×3).
 * - Nunca carrega o arquivo de 781 MB inteiro em memória.
 * - Critério explícito de inclusão: CENTRO DA CÉLULA (distinto de área geométrica exata ponderada).
 * - Declividade calculada via Horn 3×3 sobre a superfície altimétrica (descarta bordas e vizinhança com NoData).
 * - Percentual de cobertura considera a parcela fora da extensão do raster (sem superestimar cobertura).
 * - Resolução espacial de 1 m NÃO equivale à acurácia altimétrica de 1 m.
 * - Nunca preenche lacunas NoData automaticamente.
 */

export const DEFAULT_NATIVE_ZONAL_MAX_PIXELS = 250_000;
const CHUNK_DIM = 512;
const MAX_WINDOW_CACHE_ENTRIES = 16;

const SLOPE_CLASSES_DEF: Array<{id: string; label: string; minPct: number; maxPct: number | null}> = [
  {id: 'plano', label: 'Plano (0–3%)', minPct: 0, maxPct: 3},
  {id: 'suave', label: 'Suave ond. (3–8%)', minPct: 3, maxPct: 8},
  {id: 'ondulado', label: 'Ondulado (8–20%)', minPct: 8, maxPct: 20},
  {id: 'forte', label: 'Forte ond. (20–45%)', minPct: 20, maxPct: 45},
  {id: 'montanhoso', label: 'Montanhoso (45–75%)', minPct: 45, maxPct: 75},
  {id: 'escarpado', label: 'Escarpado (>75%)', minPct: 75, maxPct: null},
];

// Cache LRU enxuto de janelas já lidas (chave: datasetId|c0:r0:c1:r1|w×h)
const windowCache = new Map<string, Float32Array>();

export function clearNativeZonalWindowCache(): void {
  windowCache.clear();
}

function getCachedWindow(key: string): Float32Array | undefined {
  const hit = windowCache.get(key);
  if (!hit) return undefined;
  windowCache.delete(key);
  windowCache.set(key, hit);
  return hit;
}

function setCachedWindow(key: string, data: Float32Array): void {
  if (windowCache.size >= MAX_WINDOW_CACHE_ENTRIES) {
    const oldest = windowCache.keys().next().value;
    if (oldest !== undefined) windowCache.delete(oldest);
  }
  windowCache.set(key, data);
}

function isNoDataVal(val: number, noDataValue: number | null): boolean {
  if (!Number.isFinite(val)) return true;
  if (noDataValue === null) return false;
  if (Number.isNaN(noDataValue)) return Number.isNaN(val);
  const tol = Math.max(1e-5, Math.abs(noDataValue) * 1e-6);
  return Math.abs(val - noDataValue) <= tol;
}

type Ring2D = Array<[number, number]>;
type PolyRings2D = Ring2D[]; // [outerRing, ...holes]

function reprojectFeatureToCrs(
  feature: Feature<Polygon | MultiPolygon>,
  targetCrs: 'EPSG:31984' | 'EPSG:4326' | 'EPSG:3857',
): {polygons: PolyRings2D[]; issues: string[]} {
  const issues: string[] = [];
  const toTarget = (coord: Position): [number, number] => {
    const lng = Number(coord[0]);
    const lat = Number(coord[1]);
    if (targetCrs === 'EPSG:4326') return [lng, lat];
    const [x, y] = proj4('EPSG:4326', targetCrs, [lng, lat]);
    return [x, y];
  };

  const normalizeRing = (ring: Position[], label: string): Ring2D | null => {
    if (!Array.isArray(ring) || ring.length < 3) {
      issues.push(`Anel inválido (${label}): menos de 3 vértices.`);
      return null;
    }
    const pts = ring.map(toTarget).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (pts.length < 3) {
      issues.push(`Anel inválido (${label}): coordenadas não finitas.`);
      return null;
    }
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 1e-6) {
      pts.push([first[0], first[1]]);
      issues.push(`Anel (${label}) fechado automaticamente para análise.`);
    }
    return pts.length >= 4 ? pts : null;
  };

  const polygons: PolyRings2D[] = [];
  const geom = feature.geometry;
  if (!geom) {
    issues.push('Geometria do lote ausente.');
    return {polygons, issues};
  }

  try {
    const kinks = turf.kinks(feature);
    if (kinks.features.length > 0) {
      issues.push(
        `Geometria apresenta ${kinks.features.length} auto-interseção(ões); resultados podem exigir revisão topológica.`,
      );
    }
  } catch {
    // ignora erro de validação auxiliar
  }

  const rawPolys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  rawPolys.forEach((rawPoly, pIdx) => {
    const rings: PolyRings2D = [];
    rawPoly.forEach((r, rIdx) => {
      const norm = normalizeRing(r, rIdx === 0 ? `externo #${pIdx + 1}` : `buraco #${rIdx} do pol. #${pIdx + 1}`);
      if (norm) rings.push(norm);
    });
    if (rings.length > 0) polygons.push(rings);
  });

  return {polygons, issues};
}

function pointInRing(x: number, y: number, ring: Ring2D): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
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

function pointInMultiPolygon(x: number, y: number, polys: PolyRings2D[]): boolean {
  for (const rings of polys) {
    const outer = rings[0];
    if (!pointInRing(x, y, outer)) continue;
    let inHole = false;
    for (let h = 1; h < rings.length; h++) {
      if (pointInRing(x, y, rings[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function getPolygonsBbox(polys: PolyRings2D[]): [number, number, number, number] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rings of polys) {
    for (const ring of rings) {
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return [minX, minY, maxX, maxY];
}

function buildEmptySlopeClasses(): NativeZonalSlopeClassBucket[] {
  return SLOPE_CLASSES_DEF.map((d) => ({
    ...d,
    pixelCount: 0,
    percent: 0,
    areaM2: 0,
  }));
}

async function readWindowFloat32(
  dataset: LocalMdtRuntimeDataset,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  dstW: number,
  dstH: number,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const key = `${dataset.id}|${c0}:${r0}:${c1}:${r1}|${dstW}x${dstH}`;
  const cached = getCachedWindow(key);
  if (cached) return cached;

  const {nativeSource, metadata, data} = dataset;
  const out = new Float32Array(dstW * dstH);
  out.fill(Number.NaN);

  if (nativeSource) {
    if (signal?.aborted) {
      throw new DOMException('Leitura zonal MDT cancelada.', 'AbortError');
    }
    const rasters = await nativeSource.image.readRasters({
      window: [c0, r0, c1, r1],
      samples: [0],
      width: dstW,
      height: dstH,
      interleave: false,
      signal,
    });
    const band = (Array.isArray(rasters) ? rasters[0] : rasters) as ArrayLike<number>;
    for (let i = 0; i < out.length; i += 1) {
      const val = Number(band?.[i]);
      out[i] = isNoDataVal(val, metadata.noDataValue) ? Number.NaN : val;
    }
  } else {
    // Fallback explícito usando a grade em memória (quando o handle .tif foi perdido após reload)
    const {width, height, originalWidth, originalHeight} = metadata;
    const sx = width / originalWidth;
    const sy = height / originalHeight;
    for (let dy = 0; dy < dstH; dy += 1) {
      const srcR = r0 + ((dy + 0.5) / dstH) * (r1 - r0);
      const mr = Math.max(0, Math.min(height - 1, Math.floor(srcR * sy)));
      for (let dx = 0; dx < dstW; dx += 1) {
        const srcC = c0 + ((dx + 0.5) / dstW) * (c1 - c0);
        const mc = Math.max(0, Math.min(width - 1, Math.floor(srcC * sx)));
        const val = data[mr * width + mc];
        out[dy * dstW + dx] = Number.isFinite(val) ? val : Number.NaN;
      }
    }
  }

  setCachedWindow(key, out);
  return out;
}

/**
 * Calcula estatísticas zonais nativas de alta resolução (1 m quando handle GeoTIFF disponível)
 * usando Horn 3×3 para declividade e critério explícito de centro de célula.
 */
export async function computeNativeLotZonalStats(params: {
  dataset: LocalMdtRuntimeDataset;
  lotId: string;
  lotFeature: Feature<Polygon | MultiPolygon>;
  lotAreaM2?: number;
  zonePortions?: ParcelZonePortion[];
  maxPixels?: number;
  allowResampledApprox?: boolean;
  signal?: AbortSignal;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<NativeZonalStats> {
  const {
    dataset,
    lotId,
    lotFeature,
    zonePortions = [],
    maxPixels = DEFAULT_NATIVE_ZONAL_MAX_PIXELS,
    allowResampledApprox = false,
    signal,
    onProgress,
  } = params;
  const {metadata, projCrs, nativeSource} = dataset;
  const epsgLabel = metadata.horizontalEpsg || projCrs;
  const nativeResX = metadata.resolutionX;
  const nativeResY = metadata.resolutionY;
  const nativeResM = Number(Math.max(nativeResX, nativeResY).toFixed(2));
  const lotAreaM2 =
    params.lotAreaM2 && Number.isFinite(params.lotAreaM2) && params.lotAreaM2 > 0
      ? params.lotAreaM2
      : turf.area(lotFeature);

  const accuracyNote =
    `Critério: centro da célula (não ponderado por fração geométrica). ` +
    `Resolução espacial nativa: ${nativeResX.toFixed(2)}×${nativeResY.toFixed(2)} m — resolução espacial NÃO equivale à acurácia altimétrica.`;

  const warnings: string[] = [];
  if (!metadata.verticalDatumDeclared) {
    warnings.push(
      'Referencial vertical não informado no GeoTIFF (não presumido como EGM96).',
    );
  }

  onProgress?.('Validando e projetando geometria do lote...', 5);
  const {polygons, issues: geometryIssues} = reprojectFeatureToCrs(lotFeature, projCrs);
  const polyBbox = getPolygonsBbox(polygons);

  const baseEmpty = (
    analysisMode: NativeZonalStats['analysisMode'],
    analysisResM: number,
    extraWarnings: string[],
    exceedsBudget = false,
  ): NativeZonalStats => ({
    lotId,
    sourceLayerId: metadata.id,
    sourceName: metadata.fileName,
    sourceEpsg: epsgLabel,
    verticalDatum: metadata.verticalDatum,
    verticalDatumDeclared: metadata.verticalDatumDeclared,
    analysisMode,
    isNativeResolution: analysisMode === 'native-geotiff',
    nativeResolutionM: nativeResM,
    analysisResolutionM: analysisResM,
    inclusionCriterion: 'pixel-center',
    lotAreaM2: Number(lotAreaM2.toFixed(2)),
    sampledAreaM2: 0,
    outsideRasterAreaM2: Number(lotAreaM2.toFixed(2)),
    coveragePct: 0,
    outsideRasterPct: 100,
    covered: false,
    partialCoverage: false,
    totalLotCenterPixels: 0,
    validPixelCount: 0,
    noDataPixelCount: 0,
    overlapPixelCount: 0,
    minElevationM: null,
    maxElevationM: null,
    meanElevationM: null,
    amplitudeM: null,
    stdDevM: null,
    slopeMethod: 'horn-3x3',
    slopeValidCellCount: 0,
    slopeSkippedBoundaryCount: 0,
    slopeMinPct: null,
    slopeMeanPct: null,
    slopeMaxPct: null,
    slopeMinDeg: null,
    slopeMeanDeg: null,
    slopeMaxDeg: null,
    slopeClasses: buildEmptySlopeClasses(),
    isSlopedTerrain: false,
    zonePortionStats: [],
    exceedsBudget,
    geometryIssues,
    accuracyNote,
    warnings: [...warnings, ...extraWarnings],
    computedAt: new Date().toISOString(),
  });

  if (polygons.length === 0 || !polyBbox) {
    return baseEmpty(nativeSource ? 'native-geotiff' : 'memory-grid', nativeResM, [
      'Geometria do lote inválida ou vazia.',
    ]);
  }

  const [rMinX, rMinY, rMaxX, rMaxY] = metadata.bboxSource;
  const [lMinX, lMinY, lMaxX, lMaxY] = polyBbox;

  // Verifica se há sobreposição com a extensão do raster
  const iMinX = Math.max(rMinX, lMinX);
  const iMinY = Math.max(rMinY, lMinY);
  const iMaxX = Math.min(rMaxX, lMaxX);
  const iMaxY = Math.min(rMaxY, lMaxY);
  if (iMaxX <= iMinX || iMaxY <= iMinY) {
    return baseEmpty(nativeSource ? 'native-geotiff' : 'memory-grid', nativeResM, [
      `Lote totalmente fora da extensão do MDT ${metadata.fileName}.`,
    ]);
  }

  const origW = metadata.originalWidth;
  const origH = metadata.originalHeight;
  const pxW = (rMaxX - rMinX) / origW;
  const pxH = (rMaxY - rMinY) / origH;

  // Janela mínima de pixels do raster que cobre a interseção com o lote
  const c0 = Math.max(0, Math.floor((iMinX - rMinX) / pxW));
  const c1 = Math.min(origW, Math.ceil((iMaxX - rMinX) / pxW));
  const r0 = Math.max(0, Math.floor((rMaxY - iMaxY) / pxH));
  const r1 = Math.min(origH, Math.ceil((rMaxY - iMinY) / pxH));
  const winOrigW = Math.max(1, c1 - c0);
  const winOrigH = Math.max(1, r1 - r0);
  const totalWindowPixels = winOrigW * winOrigH;

  let analysisMode: NativeZonalStats['analysisMode'];
  let downsampleFactor = 1;

  if (!nativeSource) {
    analysisMode = 'memory-grid';
    const memScale = Math.max(origW / Math.max(1, metadata.width), origH / Math.max(1, metadata.height));
    downsampleFactor = Math.max(1, memScale);
    warnings.push(
      `Handle nativo do GeoTIFF não está ativo nesta sessão — utilizando grade em memória (~${(nativeResM * downsampleFactor).toFixed(2)} m). Reanexe o arquivo .tif original para estatísticas nativas de ${nativeResM} m.`,
    );
  } else if (totalWindowPixels > maxPixels) {
    if (!allowResampledApprox) {
      return baseEmpty('native-geotiff', nativeResM, [
        `A janela do lote possui ${totalWindowPixels.toLocaleString('pt-BR')} pixels (limite nativo configurado: ${maxPixels.toLocaleString('pt-BR')}). Ative a opção "Análise aproximada em resolução reduzida" para prosseguir sem travar o navegador.`,
      ], true);
    }
    analysisMode = 'resampled-approx';
    downsampleFactor = Math.sqrt(totalWindowPixels / maxPixels);
    warnings.push(
      `ANÁLISE APROXIMADA: janela de ${totalWindowPixels.toLocaleString('pt-BR')} px excedeu o limite nativo e foi reamostrada por fator ${downsampleFactor.toFixed(2)}× (resolução efetiva ~${(nativeResM * downsampleFactor).toFixed(2)} m). NÃO equivale à análise nativa de ${nativeResM} m.`,
    );
  } else {
    analysisMode = 'native-geotiff';
  }

  // Prepara porções de zoneamento reprojetadas (para análise multizona sem dupla contagem)
  const zoneGeoms = zonePortions
    .filter((zp): zp is ParcelZonePortion & {geometry: Feature<Polygon | MultiPolygon>} => Boolean(zp.geometry))
    .map((zp) => {
      const re = reprojectFeatureToCrs(zp.geometry, projCrs);
      return {
        zoneCode: zp.zoneCode,
        zoneName: zp.zoneName,
        geometricAreaM2: zp.intersectionAreaM2,
        polygons: re.polygons,
        validCount: 0,
        noDataCount: 0,
        minE: Infinity,
        maxE: -Infinity,
        sumE: 0,
        sumE2: 0,
        slopeSumPct: 0,
        slopeMaxPct: -Infinity,
        slopeCount: 0,
      };
    });

  // Dimensões efetivas da célula nesta análise
  const effResX = analysisMode === 'native-geotiff' ? pxW : pxW * downsampleFactor;
  const effResY = analysisMode === 'native-geotiff' ? pxH : pxH * downsampleFactor;
  const cellAreaM2 = effResX * effResY;
  const analysisResolutionM = Number(Math.max(effResX, effResY).toFixed(2));

  // Acumuladores globais (estatísticas de Welford / soma de quadrados estável)
  let minE = Infinity;
  let maxE = -Infinity;
  let sumE = 0;
  let meanW = 0;
  let m2W = 0;
  let validPixelCount = 0;
  let noDataPixelCount = 0;
  let totalLotCenterPixels = 0;
  let overlapPixelCount = 0;

  let slopeMinPct = Infinity;
  let slopeMaxPct = -Infinity;
  let slopeSumPct = 0;
  let slopeValidCellCount = 0;
  let slopeSkippedBoundaryCount = 0;
  const slopeBuckets = buildEmptySlopeClasses();

  const processPixelStats = (
    elev: number,
    slopePct: number | null,
    skippedBoundary: boolean,
    xCenter: number,
    yCenter: number,
  ) => {
    totalLotCenterPixels += 1;

    // Descobre quais porções de zoneamento contêm o centro do pixel (evita dupla contagem!)
    let assignedZoneIdx = -1;
    let zoneHitCount = 0;
    for (let z = 0; z < zoneGeoms.length; z++) {
      if (pointInMultiPolygon(xCenter, yCenter, zoneGeoms[z].polygons)) {
        zoneHitCount += 1;
        if (assignedZoneIdx === -1) assignedZoneIdx = z;
      }
    }
    if (zoneHitCount > 1) overlapPixelCount += 1;

    if (!Number.isFinite(elev)) {
      noDataPixelCount += 1;
      if (assignedZoneIdx >= 0) zoneGeoms[assignedZoneIdx].noDataCount += 1;
      return;
    }

    validPixelCount += 1;
    if (elev < minE) minE = elev;
    if (elev > maxE) maxE = elev;
    sumE += elev;
    const delta = elev - meanW;
    meanW += delta / validPixelCount;
    m2W += delta * (elev - meanW);

    if (slopePct !== null && Number.isFinite(slopePct)) {
      slopeValidCellCount += 1;
      if (slopePct < slopeMinPct) slopeMinPct = slopePct;
      if (slopePct > slopeMaxPct) slopeMaxPct = slopePct;
      slopeSumPct += slopePct;

      for (const bucket of slopeBuckets) {
        if (slopePct >= bucket.minPct && (bucket.maxPct === null || slopePct < bucket.maxPct)) {
          bucket.pixelCount += 1;
          break;
        }
      }
    } else if (skippedBoundary) {
      slopeSkippedBoundaryCount += 1;
    }

    if (assignedZoneIdx >= 0) {
      const zg = zoneGeoms[assignedZoneIdx];
      zg.validCount += 1;
      if (elev < zg.minE) zg.minE = elev;
      if (elev > zg.maxE) zg.maxE = elev;
      zg.sumE += elev;
      zg.sumE2 += elev * elev;
      if (slopePct !== null && Number.isFinite(slopePct)) {
        zg.slopeCount += 1;
        zg.slopeSumPct += slopePct;
        if (slopePct > zg.slopeMaxPct) zg.slopeMaxPct = slopePct;
      }
    }
  };

  if (analysisMode === 'native-geotiff') {
    // Leitura nativa por blocos de até 512×512 com halo de 1 px para Horn 3×3 sem falhas nas costuras
    const xChunks = Math.ceil(winOrigW / CHUNK_DIM);
    const yChunks = Math.ceil(winOrigH / CHUNK_DIM);
    const totalChunks = xChunks * yChunks;
    let doneChunks = 0;

    for (let cy = 0; cy < yChunks; cy += 1) {
      const cr0 = r0 + cy * CHUNK_DIM;
      const cr1 = Math.min(r1, cr0 + CHUNK_DIM);
      const readR0 = Math.max(0, cr0 - 1);
      const readR1 = Math.min(origH, cr1 + 1);

      for (let cx = 0; cx < xChunks; cx += 1) {
        if (signal?.aborted) {
          throw new DOMException('Análise zonal MDT cancelada.', 'AbortError');
        }
        const cc0 = c0 + cx * CHUNK_DIM;
        const cc1 = Math.min(c1, cc0 + CHUNK_DIM);
        const readC0 = Math.max(0, cc0 - 1);
        const readC1 = Math.min(origW, cc1 + 1);

        const bufW = readC1 - readC0;
        const bufH = readR1 - readR0;
        onProgress?.(
          `Lendo janela nativa (${doneChunks + 1}/${totalChunks})...`,
          Math.round(10 + (doneChunks / totalChunks) * 80),
        );
        const buf = await readWindowFloat32(dataset, readC0, readR0, readC1, readR1, bufW, bufH, signal);

        for (let r = cr0; r < cr1; r += 1) {
          const yCenter = rMaxY - (r + 0.5) * pxH;
          const lr = r - readR0;
          for (let c = cc0; c < cc1; c += 1) {
            const xCenter = rMinX + (c + 0.5) * pxW;
            if (!pointInMultiPolygon(xCenter, yCenter, polygons)) continue;

            const lc = c - readC0;
            const zE = buf[lr * bufW + lc];

            // Horn 3×3: exige vizinhança completa dentro do raster e sem NoData
            let slopePct: number | null = null;
            let skippedBoundary = false;
            if (Number.isFinite(zE)) {
              if (r === 0 || r === origH - 1 || c === 0 || c === origW - 1) {
                skippedBoundary = true;
              } else {
                const a = buf[(lr - 1) * bufW + (lc - 1)];
                const b = buf[(lr - 1) * bufW + lc];
                const ch = buf[(lr - 1) * bufW + (lc + 1)];
                const d = buf[lr * bufW + (lc - 1)];
                const f = buf[lr * bufW + (lc + 1)];
                const g = buf[(lr + 1) * bufW + (lc - 1)];
                const h = buf[(lr + 1) * bufW + lc];
                const ii = buf[(lr + 1) * bufW + (lc + 1)];
                if (
                  Number.isFinite(a) &&
                  Number.isFinite(b) &&
                  Number.isFinite(ch) &&
                  Number.isFinite(d) &&
                  Number.isFinite(f) &&
                  Number.isFinite(g) &&
                  Number.isFinite(h) &&
                  Number.isFinite(ii)
                ) {
                  const dzdx = (ch + 2 * f + ii - (a + 2 * d + g)) / (8 * pxW);
                  const dzdy = (g + 2 * h + ii - (a + 2 * b + ch)) / (8 * pxH);
                  slopePct = Math.hypot(dzdx, dzdy) * 100;
                } else {
                  skippedBoundary = true;
                }
              }
            }

            processPixelStats(zE, slopePct, skippedBoundary, xCenter, yCenter);
          }
        }
        doneChunks += 1;
      }
    }
  } else {
    // Modo aproximado (reamostrado) ou grade em memória
    const dstW = Math.max(1, Math.round(winOrigW / downsampleFactor));
    const dstH = Math.max(1, Math.round(winOrigH / downsampleFactor));
    onProgress?.(
      analysisMode === 'resampled-approx'
        ? `Lendo janela reamostrada (${dstW}×${dstH} px)...`
        : `Lendo grade em memória (${dstW}×${dstH} px)...`,
      40,
    );
    const buf = await readWindowFloat32(dataset, c0, r0, c1, r1, dstW, dstH, signal);
    const stepX = ((c1 - c0) * pxW) / dstW;
    const stepY = ((r1 - r0) * pxH) / dstH;
    const winMinX = rMinX + c0 * pxW;
    const winMaxY = rMaxY - r0 * pxH;

    for (let lr = 0; lr < dstH; lr += 1) {
      const yCenter = winMaxY - (lr + 0.5) * stepY;
      for (let lc = 0; lc < dstW; lc += 1) {
        const xCenter = winMinX + (lc + 0.5) * stepX;
        if (!pointInMultiPolygon(xCenter, yCenter, polygons)) continue;

        const zE = buf[lr * dstW + lc];
        let slopePct: number | null = null;
        let skippedBoundary = false;
        if (Number.isFinite(zE)) {
          if (lr === 0 || lr === dstH - 1 || lc === 0 || lc === dstW - 1) {
            skippedBoundary = true;
          } else {
            const a = buf[(lr - 1) * dstW + (lc - 1)];
            const b = buf[(lr - 1) * dstW + lc];
            const ch = buf[(lr - 1) * dstW + (lc + 1)];
            const d = buf[lr * dstW + (lc - 1)];
            const f = buf[lr * dstW + (lc + 1)];
            const g = buf[(lr + 1) * dstW + (lc - 1)];
            const h = buf[(lr + 1) * dstW + lc];
            const ii = buf[(lr + 1) * dstW + (lc + 1)];
            if (
              Number.isFinite(a) &&
              Number.isFinite(b) &&
              Number.isFinite(ch) &&
              Number.isFinite(d) &&
              Number.isFinite(f) &&
              Number.isFinite(g) &&
              Number.isFinite(h) &&
              Number.isFinite(ii)
            ) {
              const dzdx = (ch + 2 * f + ii - (a + 2 * d + g)) / (8 * stepX);
              const dzdy = (g + 2 * h + ii - (a + 2 * b + ch)) / (8 * stepY);
              slopePct = Math.hypot(dzdx, dzdy) * 100;
            } else {
              skippedBoundary = true;
            }
          }
        }

        processPixelStats(zE, slopePct, skippedBoundary, xCenter, yCenter);
      }
    }
  }

  onProgress?.('Consolidando indicadores e classes de declividade...', 95);

  const sampledAreaM2 = validPixelCount * cellAreaM2;
  // Usa área geométrica real do lote como denominador (inclui porção fora da extensão do raster!)
  const denomArea = Math.max(lotAreaM2, sampledAreaM2, 0.01);
  const coveragePct = Math.min(100, Number(((sampledAreaM2 / denomArea) * 100).toFixed(1)));
  const totalInRasterArea = totalLotCenterPixels * cellAreaM2;
  const outsideRasterAreaM2 = Math.max(0, Number((lotAreaM2 - totalInRasterArea).toFixed(2)));
  const outsideRasterPct = Math.min(100, Number(((outsideRasterAreaM2 / denomArea) * 100).toFixed(1)));

  const covered = validPixelCount > 0;
  const partialCoverage = covered && (noDataPixelCount > 0 || outsideRasterPct >= 1.5);
  const meanE = covered ? sumE / validPixelCount : null;
  const stdDevM =
    covered && validPixelCount > 1 ? Math.sqrt(m2W / (validPixelCount - 1)) : covered ? 0 : null;
  const amplitudeM = covered ? maxE - minE : null;

  const hasSlope = slopeValidCellCount > 0;
  const sMeanPct = hasSlope ? slopeSumPct / slopeValidCellCount : null;
  const pctToDeg = (p: number) => (Math.atan(p / 100) * 180) / Math.PI;

  for (const bucket of slopeBuckets) {
    bucket.areaM2 = Number((bucket.pixelCount * cellAreaM2).toFixed(2));
    bucket.percent = hasSlope
      ? Number(((bucket.pixelCount / slopeValidCellCount) * 100).toFixed(1))
      : 0;
  }

  if (overlapPixelCount > 0) {
    warnings.push(
      `${overlapPixelCount} pixel(is) em sobreposição de zoneamentos foram atribuídos à primeira porção encontrada para evitar dupla contagem.`,
    );
  }
  if (noDataPixelCount > 0) {
    warnings.push(
      `${noDataPixelCount} pixel(is) NoData descartados das estatísticas (sem interpolação automática).`,
    );
  }
  if (outsideRasterPct >= 1.5) {
    warnings.push(
      `Aproximadamente ${outsideRasterPct.toFixed(1)}% da área do lote está fora da extensão do MDT ${metadata.fileName}.`,
    );
  }
  if (slopeSkippedBoundaryCount > 0) {
    warnings.push(
      `${slopeSkippedBoundaryCount} célula(s) tiveram declividade Horn 3×3 omitida por borda do raster ou vizinhança NoData.`,
    );
  }

  const zonePortionStats: NativeZonalZonePortionStats[] = zoneGeoms.map((zg) => {
    const zMean = zg.validCount > 0 ? zg.sumE / zg.validCount : null;
    const zVar =
      zg.validCount > 1 && zMean !== null
        ? Math.max(0, (zg.sumE2 - zg.validCount * zMean * zMean) / (zg.validCount - 1))
        : 0;
    return {
      zoneCode: zg.zoneCode,
      zoneName: zg.zoneName,
      geometricAreaM2: Number(zg.geometricAreaM2.toFixed(2)),
      validPixelCount: zg.validCount,
      noDataPixelCount: zg.noDataCount,
      sampledAreaM2: Number((zg.validCount * cellAreaM2).toFixed(2)),
      minElevationM: zg.validCount > 0 ? Number(zg.minE.toFixed(3)) : null,
      maxElevationM: zg.validCount > 0 ? Number(zg.maxE.toFixed(3)) : null,
      meanElevationM: zMean !== null ? Number(zMean.toFixed(3)) : null,
      stdDevM: zg.validCount > 0 ? Number(Math.sqrt(zVar).toFixed(3)) : null,
      slopeMeanPct: zg.slopeCount > 0 ? Number((zg.slopeSumPct / zg.slopeCount).toFixed(1)) : null,
      slopeMaxPct: zg.slopeCount > 0 ? Number(zg.slopeMaxPct.toFixed(1)) : null,
    };
  });

  const isSlopedTerrain =
    (amplitudeM !== null && amplitudeM >= 1.5) || (sMeanPct !== null && sMeanPct >= 8);

  onProgress?.('Análise zonal concluída.', 100);

  return {
    lotId,
    sourceLayerId: metadata.id,
    sourceName: metadata.fileName,
    sourceEpsg: epsgLabel,
    verticalDatum: metadata.verticalDatum,
    verticalDatumDeclared: metadata.verticalDatumDeclared,
    analysisMode,
    isNativeResolution: analysisMode === 'native-geotiff',
    nativeResolutionM: nativeResM,
    analysisResolutionM,
    inclusionCriterion: 'pixel-center',
    lotAreaM2: Number(lotAreaM2.toFixed(2)),
    sampledAreaM2: Number(sampledAreaM2.toFixed(2)),
    outsideRasterAreaM2,
    coveragePct,
    outsideRasterPct,
    covered,
    partialCoverage,
    totalLotCenterPixels,
    validPixelCount,
    noDataPixelCount,
    overlapPixelCount,
    minElevationM: covered ? Number(minE.toFixed(3)) : null,
    maxElevationM: covered ? Number(maxE.toFixed(3)) : null,
    meanElevationM: meanE !== null ? Number(meanE.toFixed(3)) : null,
    amplitudeM: amplitudeM !== null ? Number(amplitudeM.toFixed(3)) : null,
    stdDevM: stdDevM !== null ? Number(stdDevM.toFixed(3)) : null,
    slopeMethod: 'horn-3x3',
    slopeValidCellCount,
    slopeSkippedBoundaryCount,
    slopeMinPct: hasSlope ? Number(slopeMinPct.toFixed(1)) : null,
    slopeMeanPct: sMeanPct !== null ? Number(sMeanPct.toFixed(1)) : null,
    slopeMaxPct: hasSlope ? Number(slopeMaxPct.toFixed(1)) : null,
    slopeMinDeg: hasSlope ? Number(pctToDeg(slopeMinPct).toFixed(1)) : null,
    slopeMeanDeg: sMeanPct !== null ? Number(pctToDeg(sMeanPct).toFixed(1)) : null,
    slopeMaxDeg: hasSlope ? Number(pctToDeg(slopeMaxPct).toFixed(1)) : null,
    slopeClasses: slopeBuckets,
    isSlopedTerrain,
    zonePortionStats,
    exceedsBudget: false,
    geometryIssues,
    accuracyNote,
    warnings,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Gera um transecto automático sobre o eixo mais longo do lote em EPSG:31984.
 */
export function buildLotMajorAxisTransect(
  lotFeature: Feature<Polygon | MultiPolygon>,
): Array<[number, number]> {
  const {polygons} = reprojectFeatureToCrs(lotFeature, 'EPSG:31984');
  if (polygons.length === 0) return [];
  const pts = polygons[0][0];
  let bestDist = -1;
  let pA: [number, number] = pts[0];
  let pB: [number, number] = pts[Math.min(1, pts.length - 1)];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      if (d > bestDist) {
        bestDist = d;
        pA = pts[i];
        pB = pts[j];
      }
    }
  }
  const wA = proj4('EPSG:31984', 'EPSG:4326', pA) as [number, number];
  const wB = proj4('EPSG:31984', 'EPSG:4326', pB) as [number, number];
  return [wA, wB];
}

/**
 * Calcula perfil topográfico diretamente no GeoTIFF nativo (sem interpolar NoData por padrão).
 * Mantém distância horizontal acumulada e distância 3D explicitamente separadas.
 */
export async function computeNativeMdtTransectProfile(params: {
  dataset: LocalMdtRuntimeDataset;
  lineCoordsWgs84: Array<[number, number]>;
  label?: string;
  spacingM?: number;
  interpolateGaps?: boolean;
  signal?: AbortSignal;
}): Promise<NativeTransectProfile> {
  const {
    dataset,
    lineCoordsWgs84,
    label = 'Transecto nativo do lote',
    interpolateGaps = false,
    signal,
  } = params;
  const spacingM = Math.max(0.5, Math.min(500, params.spacingM ?? 1));
  const {metadata, projCrs, nativeSource} = dataset;

  const utmVerts = lineCoordsWgs84.map(
    ([lng, lat]) => proj4('EPSG:4326', 'EPSG:31984', [lng, lat]) as [number, number],
  );

  // Gera pontos equidistantes em EPSG:31984 ao longo da polilinha
  const sampledCoordsWgs: Array<[number, number]> = [];
  const sampledUtm: Array<[number, number]> = [];
  const horizDists: number[] = [];

  if (utmVerts.length >= 2) {
    let cumD = 0;
    sampledUtm.push(utmVerts[0]);
    sampledCoordsWgs.push(lineCoordsWgs84[0]);
    horizDists.push(0);

    for (let s = 0; s < utmVerts.length - 1; s++) {
      const [x0, y0] = utmVerts[s];
      const [x1, y1] = utmVerts[s + 1];
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      if (segLen < 0.01) continue;
      const steps = Math.max(1, Math.min(500, Math.ceil(segLen / spacingM)));
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const ux = x0 + (x1 - x0) * t;
        const uy = y0 + (y1 - y0) * t;
        sampledUtm.push([ux, uy]);
        sampledCoordsWgs.push(proj4('EPSG:31984', 'EPSG:4326', [ux, uy]) as [number, number]);
        horizDists.push(cumD + segLen * t);
      }
      cumD += segLen;
    }
  }

  const batch = await sampleLocalMdtNativeBatch(dataset, sampledCoordsWgs, {signal});
  const [minX, minY, maxX, maxY] = metadata.bboxSource;

  const points: NativeTransectPoint[] = sampledCoordsWgs.map(([lng, lat], i) => {
    const elev = batch.elevations[i];
    const [sx, sy] =
      projCrs === 'EPSG:4326' ? [lng, lat] : proj4('EPSG:4326', projCrs, [lng, lat]);
    const outside = sx < minX || sx > maxX || sy < minY || sy > maxY;
    return {
      index: i,
      horizontalDistM: Number(horizDists[i].toFixed(2)),
      dist3dM: null,
      lng,
      lat,
      xUtm: Number(sampledUtm[i][0].toFixed(2)),
      yUtm: Number(sampledUtm[i][1].toFixed(2)),
      elevationM: elev !== null ? Number(elev.toFixed(3)) : null,
      isInterpolated: false,
      status: elev !== null ? 'valid' : outside ? 'outside-coverage' : 'nodata',
    };
  });

  const warnings: string[] = [];
  if (!metadata.verticalDatumDeclared) {
    warnings.push('Referencial vertical não informado no GeoTIFF (não presumido como EGM96).');
  }

  // Interpolação de lacunas SOMENTE quando explicitamente ativada pelo usuário
  if (interpolateGaps) {
    let filled = 0;
    let i = 0;
    while (i < points.length) {
      if (points[i].elevationM !== null) {
        i++;
        continue;
      }
      let j = i;
      while (j < points.length && points[j].elevationM === null) j++;
      if (i > 0 && j < points.length) {
        const left = points[i - 1];
        const right = points[j];
        const span = Math.max(0.001, right.horizontalDistM - left.horizontalDistM);
        for (let k = i; k < j; k++) {
          const t = (points[k].horizontalDistM - left.horizontalDistM) / span;
          const interp =
            (left.elevationM as number) +
            ((right.elevationM as number) - (left.elevationM as number)) * t;
          points[k].elevationM = Number(interp.toFixed(3));
          points[k].isInterpolated = true;
          filled++;
        }
      }
      i = j;
    }
    if (filled > 0) {
      warnings.push(
        `SIMULAÇÃO: ${filled} ponto(s) sem dados foram preenchidos por interpolação linear explícita.`,
      );
    }
  } else if (batch.noDataCount > 0 || batch.outsideCount > 0) {
    warnings.push(
      `Lacunas preservadas sem interpolação: ${batch.noDataCount} NoData, ${batch.outsideCount} fora da cobertura.`,
    );
  }

  // Calcula distância 3D acumulada separada da distância horizontal (apenas em segmentos válidos)
  let cum3d = 0;
  let allSegments3dValid = points.length >= 2;
  if (points.length > 0 && points[0].elevationM !== null) {
    points[0].dist3dM = 0;
  } else {
    allSegments3dValid = false;
  }
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (prev.elevationM !== null && cur.elevationM !== null) {
      const dh = cur.horizontalDistM - prev.horizontalDistM;
      const dz = cur.elevationM - prev.elevationM;
      cum3d += Math.hypot(dh, dz);
      cur.dist3dM = Number(cum3d.toFixed(2));
    } else {
      allSegments3dValid = false;
      cur.dist3dM = null;
    }
  }

  const totalHorizontalDistM =
    points.length > 0 ? points[points.length - 1].horizontalDistM : 0;

  return {
    id: `transect-${Date.now()}`,
    label,
    sourceName: metadata.fileName,
    sourceEpsg: metadata.horizontalEpsg || projCrs,
    verticalDatum: metadata.verticalDatum,
    analysisMode: nativeSource ? 'native-geotiff' : 'memory-grid',
    resolutionM: batch.effectiveResolutionMeters,
    spacingM,
    totalHorizontalDistM,
    totalDist3dM: allSegments3dValid ? Number(cum3d.toFixed(2)) : null,
    validCount: batch.validCount,
    noDataCount: batch.noDataCount,
    outsideCount: batch.outsideCount,
    gapInterpolationEnabled: interpolateGaps,
    points,
    warnings,
    computedAt: new Date().toISOString(),
  };
}

export function buildNativeTransectCsv(profile: NativeTransectProfile): string {
  const header = [
    'indice',
    'dist_horizontal_m',
    'dist_3d_m',
    'altitude_m',
    'status',
    'interpolado_simulacao',
    'easting_epsg31984',
    'northing_epsg31984',
    'lon_wgs84',
    'lat_wgs84',
    'fonte',
    'resolucao_m',
    'ref_vertical',
  ].join(';');
  const rows = profile.points.map((p) =>
    [
      p.index,
      p.horizontalDistM.toFixed(2),
      p.dist3dM !== null ? p.dist3dM.toFixed(2) : '',
      p.elevationM !== null ? p.elevationM.toFixed(3) : '',
      p.status,
      p.isInterpolated ? 'sim' : 'nao',
      p.xUtm.toFixed(2),
      p.yUtm.toFixed(2),
      p.lng.toFixed(7),
      p.lat.toFixed(7),
      profile.sourceName,
      profile.resolutionM.toFixed(2),
      profile.verticalDatum,
    ].join(';'),
  );
  return [header, ...rows].join('\n');
}

export function buildNativeTransectGeoJson(
  profile: NativeTransectProfile,
): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: profile.points.map((p) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: p.elevationM !== null ? [p.lng, p.lat, p.elevationM] : [p.lng, p.lat],
      },
      properties: {
        indice: p.index,
        dist_horizontal_m: p.horizontalDistM,
        dist_3d_m: p.dist3dM,
        altitude_m: p.elevationM,
        status: p.status,
        interpolado_simulacao: p.isInterpolated,
        easting_epsg31984: p.xUtm,
        northing_epsg31984: p.yUtm,
        fonte: profile.sourceName,
        modo_analise: profile.analysisMode,
        resolucao_m: profile.resolutionM,
        ref_vertical: profile.verticalDatum,
      },
    })),
  };
}
