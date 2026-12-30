import * as turf from '@turf/turf';
import proj4 from 'proj4';
import {fromBlob, fromArrayBuffer} from 'geotiff';
import type {Feature, MultiPolygon, Polygon, Position} from 'geojson';
import type {
  LocalMdtImportProgress,
  LocalMdtMetadata,
  LocalMdtPalette,
  LotMdtProfileSample,
  LotMdtTerrainStats,
} from '../types/geoarch';
import {wgs84ToSirgasUtm24S} from './crs';
import {
  ByteBudgetLruCache,
  beginPerfTask,
  recordCancelledPerfTask,
  recordMdtLoadDurationMs,
} from './perfCacheManager';

// Garante definições proj4 padrão
if (!proj4.defs('EPSG:4326')) {
  proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs +type=crs');
}
if (!proj4.defs('EPSG:31984')) {
  proj4.defs(
    'EPSG:31984',
    '+proj=utm +zone=24 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
  );
}
if (!proj4.defs('EPSG:3857')) {
  proj4.defs(
    'EPSG:3857',
    '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs',
  );
}

export const LOCAL_MDT_MAX_GRID_DIM = 1536;
export const LOCAL_MDT_STRIP_ROWS = 128;
export const LOCAL_MDT_LARGE_FILE_WARN_BYTES = 80 * 1024 * 1024; // 80 MB
export const LOCAL_MDT_MAX_RECOMMENDED_BYTES = 1024 * 1024 * 1024; // 1 GB
export const LOCAL_MDT_NATIVE_WINDOW_MAX_BYTES = 16 * 1024 * 1024; // 16 MB
export const LOCAL_MDT_NATIVE_WINDOW_MAX_ENTRIES = 64;

interface CachedProjConverter {
  forward(coordinates: [number, number]): [number, number];
}

const projConverterCache = new Map<string, CachedProjConverter>();

function getProjConverter(from: string, to: string): CachedProjConverter {
  const key = `${from}->${to}`;
  let conv = projConverterCache.get(key);
  if (!conv) {
    conv = proj4(from, to) as unknown as CachedProjConverter;
    projConverterCache.set(key, conv);
  }
  return conv;
}

export interface NativeRasterWindow {
  cMin: number;
  rMin: number;
  width: number;
  height: number;
  /** Valores brutos do GeoTIFF (NaN = NoData), sem arredondamento nem interpolação. */
  data: Float32Array;
}

export interface NativeGeoTiffImageLike {
  getWidth(): number;
  getHeight(): number;
  getBoundingBox(): number[];
  getGDALNoData(): number | null | undefined;
  readRasters(options: {
    window?: [number, number, number, number];
    samples?: number[];
    width?: number;
    height?: number;
    interleave?: boolean;
    signal?: AbortSignal;
  }): Promise<ArrayLike<number> | Array<ArrayLike<number>>>;
}

export interface NativeGeoTiffHandle {
  image: NativeGeoTiffImageLike;
  file?: File;
  /** Cache LRU limitado de células já lidas no GeoTIFF original (chave: "col:row"). */
  cache: Map<string, number | null>;
  maxCacheEntries: number;
  /** Cache LRU com orçamento em bytes de janelas raster nativas já decodificadas. */
  windowCache?: ByteBudgetLruCache<NativeRasterWindow>;
}

export interface LocalMdtNativeSampleResult {
  elevationMeters: number | null;
  rawValue: number | null;
  coverageStatus: 'covered' | 'outside-coverage' | 'nodata';
  samplingMode: 'native-geotiff' | 'memory-grid';
  effectiveResolutionMeters: number;
  nativeCell: {
    col: number;
    row: number;
    epsg: string;
    x: number;
    y: number;
  } | null;
  warning?: string;
}

export interface LocalMdtRuntimeDataset {
  id: string;
  metadata: LocalMdtMetadata;
  /** Grade Float32 em ordem row-major (linha 0 = topo/norte). Usada para visualização e tiles 3D. */
  data: Float32Array;
  /** CRS normalizado suportado pelo proj4 ('EPSG:31984' | 'EPSG:4326' | 'EPSG:3857'). */
  projCrs: 'EPSG:31984' | 'EPSG:4326' | 'EPSG:3857';
  /** Handle leve para leitura sob demanda de células originais sem carregar o arquivo inteiro em RAM. */
  nativeSource?: NativeGeoTiffHandle;
}

export class LocalMdtCancelledError extends Error {
  constructor(message = 'Importação de MDT cancelada pelo usuário.') {
    super(message);
    this.name = 'LocalMdtCancelledError';
  }
}

function yieldUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function isNoData(val: number, noDataValue: number | null): boolean {
  if (!Number.isFinite(val)) return true;
  if (noDataValue === null) return false;
  if (Number.isNaN(noDataValue)) return Number.isNaN(val);
  const tol = Math.max(1e-5, Math.abs(noDataValue) * 1e-6);
  return Math.abs(val - noDataValue) <= tol;
}

function resolveLinearUnitLabel(geoKeys: Record<string, unknown>, isProjected: boolean): string {
  const unitCode = Number(geoKeys.ProjLinearUnitsGeoKey ?? geoKeys.GeogAngularUnitsGeoKey ?? NaN);
  if (!isProjected) {
    if (unitCode === 9102) return 'graus (°)';
    return 'graus (°)';
  }
  switch (unitCode) {
    case 9001:
      return 'm (metro)';
    case 9002:
      return 'ft (pé internacional)';
    case 9003:
      return 'ft (pé EUA)';
    default:
      return isProjected ? 'm (inferido — confirmar metadado)' : 'não declarado';
  }
}

function resolveVerticalMetadata(geoKeys: Record<string, unknown>): {
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  verticalUnit: string;
} {
  const citation =
    typeof geoKeys.VerticalCitationGeoKey === 'string' &&
    geoKeys.VerticalCitationGeoKey.trim().length > 0
      ? geoKeys.VerticalCitationGeoKey.trim()
      : null;
  const vertCode = Number(geoKeys.VerticalCSTypeGeoKey ?? NaN);
  const vertUnitCode = Number(geoKeys.VerticalUnitsGeoKey ?? NaN);

  const verticalUnit =
    vertUnitCode === 9001
      ? 'm (metro)'
      : vertUnitCode === 9002 || vertUnitCode === 9003
        ? 'ft (pé)'
        : 'não declarado';

  if (citation) {
    return {
      verticalDatum: citation,
      verticalDatumDeclared: true,
      verticalUnit,
    };
  }
  if (Number.isFinite(vertCode) && vertCode > 0 && vertCode !== 32767) {
    return {
      verticalDatum: `EPSG:${vertCode} (declarado no GeoTIFF)`,
      verticalDatumDeclared: true,
      verticalUnit,
    };
  }

  // Diretriz obrigatória: NÃO presumir referencial altimétrico (ex.: EGM96) a partir do EPSG:31984
  return {
    verticalDatum: 'Não informado no GeoTIFF (não presumido como EGM96)',
    verticalDatumDeclared: false,
    verticalUnit,
  };
}

function detectHorizontalCrs(
  geoKeys: Record<string, unknown>,
  bboxSource: [number, number, number, number],
): {
  horizontalEpsg: string | null;
  horizontalCrsLabel: string;
  projCrs: 'EPSG:31984' | 'EPSG:4326' | 'EPSG:3857';
  isProjected: boolean;
  warning: string | null;
} {
  const projectedCode = Number(geoKeys.ProjectedCSTypeGeoKey ?? NaN);
  const geographicCode = Number(geoKeys.GeographicTypeGeoKey ?? NaN);

  if (projectedCode === 31984) {
    return {
      horizontalEpsg: 'EPSG:31984',
      horizontalCrsLabel: 'SIRGAS 2000 / UTM zona 24S (EPSG:31984)',
      projCrs: 'EPSG:31984',
      isProjected: true,
      warning: null,
    };
  }
  if (projectedCode === 3857 || projectedCode === 102100) {
    return {
      horizontalEpsg: 'EPSG:3857',
      horizontalCrsLabel: 'Web Mercator (EPSG:3857)',
      projCrs: 'EPSG:3857',
      isProjected: true,
      warning: null,
    };
  }
  if (geographicCode === 4326 || geographicCode === 4674) {
    return {
      horizontalEpsg: `EPSG:${geographicCode}`,
      horizontalCrsLabel:
        geographicCode === 4674
          ? 'SIRGAS 2000 geográfico (EPSG:4674)'
          : 'WGS 84 geográfico (EPSG:4326)',
      projCrs: 'EPSG:4326',
      isProjected: false,
      warning: null,
    };
  }

  // Inferência cuidadosa apenas por faixa de coordenadas, sempre com aviso explícito
  const [minX, minY, maxX, maxY] = bboxSource;
  if (minX >= 100_000 && maxX <= 900_000 && minY >= 6_000_000 && maxY <= 10_000_000) {
    return {
      horizontalEpsg: Number.isFinite(projectedCode) && projectedCode > 0 ? `EPSG:${projectedCode}` : null,
      horizontalCrsLabel: 'Não declarado (faixa compatível com SIRGAS 2000 / UTM 24S — EPSG:31984)',
      projCrs: 'EPSG:31984',
      isProjected: true,
      warning:
        'CRS horizontal não declarado explicitamente nos GeoKeys. Tratado provisoriamente como EPSG:31984 pela faixa de coordenadas — confirme no arquivo original.',
    };
  }
  if (minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90) {
    return {
      horizontalEpsg: Number.isFinite(geographicCode) && geographicCode > 0 ? `EPSG:${geographicCode}` : null,
      horizontalCrsLabel: 'Não declarado (faixa geográfica compatível com WGS 84 — EPSG:4326)',
      projCrs: 'EPSG:4326',
      isProjected: false,
      warning:
        'CRS horizontal não declarado explicitamente nos GeoKeys. Tratado provisoriamente como EPSG:4326 — confirme no arquivo original.',
    };
  }

  return {
    horizontalEpsg: Number.isFinite(projectedCode) && projectedCode > 0 ? `EPSG:${projectedCode}` : null,
    horizontalCrsLabel: 'CRS não reconhecido — assumindo EPSG:31984 para inspeção',
    projCrs: 'EPSG:31984',
    isProjected: true,
    warning: `CRS horizontal do arquivo não reconhecido (ProjectedCSTypeGeoKey=${String(geoKeys.ProjectedCSTypeGeoKey ?? 'ausente')}). Confirme a projeção do GeoTIFF.`,
  };
}

function computeWgs84Bbox(
  bboxSource: [number, number, number, number],
  projCrs: 'EPSG:31984' | 'EPSG:4326' | 'EPSG:3857',
): [number, number, number, number] {
  if (projCrs === 'EPSG:4326') {
    return bboxSource;
  }
  const [minX, minY, maxX, maxY] = bboxSource;
  const corners: Array<[number, number]> = [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
    [(minX + maxX) / 2, minY],
    [(minX + maxX) / 2, maxY],
  ];
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const pt of corners) {
    const [lng, lat] = proj4(projCrs, 'EPSG:4326', pt);
    if (lng < w) w = lng;
    if (lng > e) e = lng;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

function detectTypedArrayName(arr: ArrayLike<number> | unknown): string {
  if (arr instanceof Float32Array) return 'Float32';
  if (arr instanceof Float64Array) return 'Float64';
  if (arr instanceof Int16Array) return 'Int16';
  if (arr instanceof Uint16Array) return 'UInt16';
  if (arr instanceof Int32Array) return 'Int32';
  if (arr instanceof Uint32Array) return 'UInt32';
  if (arr instanceof Uint8Array) return 'UInt8';
  if (arr instanceof Int8Array) return 'Int8';
  return 'Numérico';
}

/**
 * Cria um dataset de MDT sintético em memória (útil para testes unitários e validação sem arquivo externo).
 */
export function createSyntheticLocalMdtDataset(params: {
  id?: string;
  fileName?: string;
  width: number;
  height: number;
  bboxSource: [number, number, number, number];
  projCrs: 'EPSG:31984' | 'EPSG:4326' | 'EPSG:3857';
  values: Float32Array;
  noDataValue?: number | null;
  verticalDatum?: string;
  verticalDatumDeclared?: boolean;
}): LocalMdtRuntimeDataset {
  const {
    id = `mdt-synth-${Date.now()}`,
    fileName = 'mdt_sintetico.tif',
    width,
    height,
    bboxSource,
    projCrs,
    values,
    noDataValue = -9999,
    verticalDatum = 'Não informado no GeoTIFF (não presumido como EGM96)',
    verticalDatumDeclared = false,
  } = params;

  const cleaned = new Float32Array(width * height);
  let minE = Infinity;
  let maxE = -Infinity;
  let valid = 0;
  let nodata = 0;

  for (let i = 0; i < width * height; i += 1) {
    const v = values[i];
    if (isNoData(v, noDataValue)) {
      cleaned[i] = NaN;
      nodata += 1;
    } else {
      cleaned[i] = v;
      valid += 1;
      if (v < minE) minE = v;
      if (v > maxE) maxE = v;
    }
  }

  const resX = (bboxSource[2] - bboxSource[0]) / Math.max(1, width);
  const resY = (bboxSource[3] - bboxSource[1]) / Math.max(1, height);
  const bboxWgs84 = computeWgs84Bbox(bboxSource, projCrs);

  return {
    id,
    projCrs,
    data: cleaned,
    metadata: {
      id,
      fileName,
      fileSizeBytes: cleaned.byteLength,
      format: 'GeoTIFF',
      width,
      height,
      originalWidth: width,
      originalHeight: height,
      downsampledForMemory: false,
      bandCount: 1,
      dataType: 'Float32',
      horizontalEpsg: projCrs,
      horizontalCrsLabel:
        projCrs === 'EPSG:31984'
          ? 'SIRGAS 2000 / UTM zona 24S (EPSG:31984)'
          : projCrs,
      horizontalUnit: projCrs === 'EPSG:4326' ? 'graus (°)' : 'm (metro)',
      verticalUnit: 'm (metro)',
      verticalDatum,
      verticalDatumDeclared,
      resolutionX: Number(resX.toFixed(4)),
      resolutionY: Number(resY.toFixed(4)),
      bboxSource,
      bboxWgs84,
      noDataValue,
      minElevationM: valid > 0 ? Number(minE.toFixed(3)) : null,
      maxElevationM: valid > 0 ? Number(maxE.toFixed(3)) : null,
      validPixelCount: valid,
      noDataPixelCount: nodata,
      importedAt: new Date().toISOString(),
      persistedInIndexedDb: false,
      warnings: verticalDatumDeclared
        ? []
        : ['Referencial altimétrico não declarado no arquivo.'],
    },
  };
}

/**
 * Importa um arquivo GeoTIFF (.tif/.tiff) localmente no navegador via leitura progressiva por faixas (strips),
 * sem enviar o arquivo para nenhum servidor externo e respeitando limite seguro de memória.
 */
export async function importGeoTiffMdtFile(
  source: File | ArrayBuffer,
  options?: {
    fileName?: string;
    fileSizeBytes?: number;
    maxGridDim?: number;
    signal?: AbortSignal;
    onProgress?: (p: LocalMdtImportProgress) => void;
  },
): Promise<LocalMdtRuntimeDataset> {
  const fileName =
    options?.fileName ?? (source instanceof File ? source.name : 'mdt_importado.tif');
  const fileSizeBytes =
    options?.fileSizeBytes ?? (source instanceof File ? source.size : source.byteLength);
  const maxGridDim = Math.max(64, Math.min(2048, options?.maxGridDim ?? LOCAL_MDT_MAX_GRID_DIM));
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  const importStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const endImportTask = beginPerfTask();

  const checkAbort = () => {
    if (signal?.aborted) {
      recordCancelledPerfTask();
      endImportTask();
      throw new LocalMdtCancelledError();
    }
  };

  const warnings: string[] = [];
  if (fileSizeBytes > LOCAL_MDT_LARGE_FILE_WARN_BYTES) {
    warnings.push(
      `Arquivo grande (${(fileSizeBytes / (1024 * 1024)).toFixed(1)} MB): leitura progressiva por faixas com reamostragem controlada para proteger a memória do navegador.`,
    );
  }
  if (fileSizeBytes > LOCAL_MDT_MAX_RECOMMENDED_BYTES) {
    warnings.push(
      'Arquivo acima de 1 GB: recomenda-se recortar a área de interesse em QGIS/GDAL (ex.: COG ou GeoTIFF recortado) caso o navegador apresente limitação de memória.',
    );
  }

  onProgress?.({
    active: true,
    stage: 'Lendo cabeçalho e metadados GeoTIFF...',
    percent: 5,
    fileName,
  });

  const tiff =
    source instanceof ArrayBuffer ? await fromArrayBuffer(source) : await fromBlob(source);
  checkAbort();

  const image = await tiff.getImage();
  const originalWidth = image.getWidth();
  const originalHeight = image.getHeight();
  const bandCount = image.getSamplesPerPixel();
  const geoKeys = (image.getGeoKeys?.() ?? {}) as Record<string, unknown>;
  const rawBbox = image.getBoundingBox();
  const bboxSource: [number, number, number, number] = [
    rawBbox[0],
    rawBbox[1],
    rawBbox[2],
    rawBbox[3],
  ];

  if (!Number.isFinite(originalWidth) || !Number.isFinite(originalHeight) || originalWidth < 1 || originalHeight < 1) {
    throw new Error('GeoTIFF inválido: dimensões em pixels não reconhecidas.');
  }
  if (bandCount > 1) {
    warnings.push(
      `O arquivo possui ${bandCount} bandas; apenas a banda 1 foi lida como elevação.`,
    );
  }

  const rawNoData = image.getGDALNoData();
  const noDataValue =
    rawNoData !== null && rawNoData !== undefined && Number.isFinite(Number(rawNoData))
      ? Number(rawNoData)
      : null;

  const crsInfo = detectHorizontalCrs(geoKeys, bboxSource);
  if (crsInfo.warning) warnings.push(crsInfo.warning);

  const vertInfo = resolveVerticalMetadata(geoKeys);
  if (!vertInfo.verticalDatumDeclared) {
    warnings.push(
      'Referencial altimétrico não declarado no GeoTIFF (não presumido a partir do EPSG:31984).',
    );
  }

  const horizontalUnit = resolveLinearUnitLabel(geoKeys, crsInfo.isProjected);
  const bboxWgs84 = computeWgs84Bbox(bboxSource, crsInfo.projCrs);

  // Calcula dimensões de trabalho respeitando orçamento de memória
  const scale = Math.min(1, maxGridDim / Math.max(originalWidth, originalHeight));
  const targetWidth = Math.max(1, Math.round(originalWidth * scale));
  const targetHeight = Math.max(1, Math.round(originalHeight * scale));
  const downsampledForMemory = targetWidth < originalWidth || targetHeight < originalHeight;

  if (downsampledForMemory) {
    warnings.push(
      `Reamostragem controlada aplicada em memória: ${originalWidth}×${originalHeight} px → ${targetWidth}×${targetHeight} px (leitura por faixas).`,
    );
  }

  const grid = new Float32Array(targetWidth * targetHeight);
  grid.fill(NaN);

  let minElev = Infinity;
  let maxElev = -Infinity;
  let validPixelCount = 0;
  let noDataPixelCount = 0;
  let dataType = 'Float32';

  const stripRows = Math.max(16, Math.min(LOCAL_MDT_STRIP_ROWS, targetHeight));
  for (let dstY = 0; dstY < targetHeight; dstY += stripRows) {
    checkAbort();
    const dstYEnd = Math.min(targetHeight, dstY + stripRows);
    const dstH = dstYEnd - dstY;

    const srcY0 = Math.floor((dstY / targetHeight) * originalHeight);
    const srcY1 = Math.min(originalHeight, Math.max(srcY0 + 1, Math.ceil((dstYEnd / targetHeight) * originalHeight)));

    const rasters = await image.readRasters({
      window: [0, srcY0, originalWidth, srcY1],
      samples: [0],
      width: targetWidth,
      height: dstH,
      interleave: false,
    });
    checkAbort();

    const band = (Array.isArray(rasters) ? rasters[0] : rasters) as ArrayLike<number>;
    if (dstY === 0) {
      dataType = detectTypedArrayName(band);
    }

    const offset = dstY * targetWidth;
    const count = targetWidth * dstH;
    for (let i = 0; i < count; i += 1) {
      const val = Number(band[i]);
      if (isNoData(val, noDataValue)) {
        grid[offset + i] = NaN;
        noDataPixelCount += 1;
      } else {
        grid[offset + i] = val;
        validPixelCount += 1;
        if (val < minElev) minElev = val;
        if (val > maxElev) maxElev = val;
      }
    }

    const pct = Math.min(98, Math.round(10 + (dstYEnd / targetHeight) * 88));
    onProgress?.({
      active: true,
      stage: `Lendo faixas de elevação (${dstYEnd}/${targetHeight} linhas)...`,
      percent: pct,
      fileName,
    });
    await yieldUi();
  }

  const origResX = Math.abs(bboxSource[2] - bboxSource[0]) / originalWidth;
  const origResY = Math.abs(bboxSource[3] - bboxSource[1]) / originalHeight;
  const id = `mdt-local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  onProgress?.({
    active: false,
    stage: 'MDT importado localmente com sucesso.',
    percent: 100,
    fileName,
  });

  const importEndMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  recordMdtLoadDurationMs(importEndMs - importStartMs);
  endImportTask();

  return {
    id,
    projCrs: crsInfo.projCrs,
    data: grid,
    nativeSource: {
      image: image as unknown as NativeGeoTiffImageLike,
      file: source instanceof File ? source : undefined,
      cache: new Map<string, number | null>(),
      maxCacheEntries: 4096,
      windowCache: new ByteBudgetLruCache<NativeRasterWindow>(
        `MDT nativo (${fileName})`,
        LOCAL_MDT_NATIVE_WINDOW_MAX_ENTRIES,
        LOCAL_MDT_NATIVE_WINDOW_MAX_BYTES,
      ),
    },
    metadata: {
      id,
      fileName,
      fileSizeBytes,
      format: 'GeoTIFF',
      width: targetWidth,
      height: targetHeight,
      originalWidth,
      originalHeight,
      downsampledForMemory,
      bandCount,
      dataType,
      horizontalEpsg: crsInfo.horizontalEpsg,
      horizontalCrsLabel: crsInfo.horizontalCrsLabel,
      horizontalUnit,
      verticalUnit: vertInfo.verticalUnit,
      verticalDatum: vertInfo.verticalDatum,
      verticalDatumDeclared: vertInfo.verticalDatumDeclared,
      resolutionX: Number(origResX.toFixed(4)),
      resolutionY: Number(origResY.toFixed(4)),
      bboxSource,
      bboxWgs84,
      noDataValue,
      minElevationM: validPixelCount > 0 ? Number(minElev.toFixed(3)) : null,
      maxElevationM: validPixelCount > 0 ? Number(maxElev.toFixed(3)) : null,
      validPixelCount,
      noDataPixelCount,
      importedAt: new Date().toISOString(),
      persistedInIndexedDb: false,
      warnings,
    },
  };
}

function getEffectiveMemoryGridResolutionM(dataset: LocalMdtRuntimeDataset): number {
  const {originalWidth, originalHeight, width, height, resolutionX, resolutionY} = dataset.metadata;
  const rx = resolutionX * (originalWidth / Math.max(1, width));
  const ry = resolutionY * (originalHeight / Math.max(1, height));
  return Number(Math.max(rx, ry).toFixed(2));
}

function getBoundedNativeCache(handle: NativeGeoTiffHandle, key: string): number | null | undefined {
  if (!handle.cache.has(key)) return undefined;
  const val = handle.cache.get(key) ?? null;
  // Refresh LRU recency
  handle.cache.delete(key);
  handle.cache.set(key, val);
  return val;
}

function setBoundedNativeCache(handle: NativeGeoTiffHandle, key: string, value: number | null): void {
  if (handle.cache.has(key)) {
    handle.cache.delete(key);
  } else if (handle.cache.size >= handle.maxCacheEntries) {
    const oldestKey = handle.cache.keys().next().value;
    if (oldestKey !== undefined) {
      handle.cache.delete(oldestKey);
    }
  }
  handle.cache.set(key, value);
}

/**
 * Libera caches e referência de arquivo associados ao handle nativo do GeoTIFF.
 */
export function disposeLocalMdtNativeHandle(dataset: LocalMdtRuntimeDataset): void {
  const ns = dataset.nativeSource;
  if (!ns) return;
  ns.cache.clear();
  ns.windowCache?.clear();
  ns.file = undefined;
  dataset.nativeSource = undefined;
}

/**
 * Reanexa um arquivo GeoTIFF (.tif/.tiff) local a uma camada MDT restaurada do IndexedDB,
 * reativando a amostragem nativa em resolução original (ex.: 1 m) sem reimportar a grade inteira.
 */
export async function reattachLocalMdtNativeFile(
  dataset: LocalMdtRuntimeDataset,
  file: File,
): Promise<LocalMdtRuntimeDataset> {
  const tiff = await fromBlob(file);
  const image = await tiff.getImage();
  const w = image.getWidth();
  const h = image.getHeight();
  if (w !== dataset.metadata.originalWidth || h !== dataset.metadata.originalHeight) {
    throw new Error(
      `Dimensões incompatíveis (${w}×${h} px vs ${dataset.metadata.originalWidth}×${dataset.metadata.originalHeight} px esperados para ${dataset.metadata.fileName}).`,
    );
  }
  dataset.nativeSource?.cache.clear();
  dataset.nativeSource?.windowCache?.clear();
  dataset.nativeSource = {
    image: image as unknown as NativeGeoTiffImageLike,
    file,
    cache: new Map<string, number | null>(),
    maxCacheEntries: 4096,
    windowCache: new ByteBudgetLruCache<NativeRasterWindow>(
      `MDT nativo (${dataset.metadata.fileName})`,
      LOCAL_MDT_NATIVE_WINDOW_MAX_ENTRIES,
      LOCAL_MDT_NATIVE_WINDOW_MAX_BYTES,
    ),
  };
  return dataset;
}

/**
 * Consulta nativa sob demanda no GeoTIFF original (janela 1×1) para uma coordenada WGS84.
 * Reprojeta para o CRS nativo (ex.: EPSG:31984), preserva o valor bruto sem quantização Terrarium
 * e distingue explicitamente fora da cobertura vs NoData (sem fallback silencioso).
 */
export async function sampleLocalMdtNativeCell(
  dataset: LocalMdtRuntimeDataset,
  lng: number,
  lat: number,
  options?: {signal?: AbortSignal},
): Promise<LocalMdtNativeSampleResult> {
  const {metadata, projCrs, nativeSource} = dataset;
  const [minX, minY, maxX, maxY] = metadata.bboxSource;
  const [srcX, srcY] =
    projCrs === 'EPSG:4326' ? [lng, lat] : proj4('EPSG:4326', projCrs, [lng, lat]);
  const epsgLabel = metadata.horizontalEpsg || projCrs;

  if (
    !Number.isFinite(srcX) ||
    !Number.isFinite(srcY) ||
    srcX < minX ||
    srcX > maxX ||
    srcY < minY ||
    srcY > maxY
  ) {
    return {
      elevationMeters: null,
      rawValue: null,
      coverageStatus: 'outside-coverage',
      samplingMode: nativeSource ? 'native-geotiff' : 'memory-grid',
      effectiveResolutionMeters: nativeSource
        ? Number(Math.max(metadata.resolutionX, metadata.resolutionY).toFixed(2))
        : getEffectiveMemoryGridResolutionM(dataset),
      nativeCell: null,
      warning: `Ponto fora da extensão do MDT ${metadata.fileName}.`,
    };
  }

  const origW = metadata.originalWidth;
  const origH = metadata.originalHeight;
  const col = Math.max(0, Math.min(origW - 1, Math.floor(((srcX - minX) / (maxX - minX)) * origW)));
  const row = Math.max(0, Math.min(origH - 1, Math.floor(((maxY - srcY) / (maxY - minY)) * origH)));
  const nativeCell = {
    col,
    row,
    epsg: epsgLabel,
    x: Number(srcX.toFixed(2)),
    y: Number(srcY.toFixed(2)),
  };

  if (nativeSource) {
    if (options?.signal?.aborted) {
      throw new DOMException('Consulta nativa MDT cancelada.', 'AbortError');
    }
    const cacheKey = `${col}:${row}`;
    const cachedVal = getBoundedNativeCache(nativeSource, cacheKey);
    let raw: number | null;
    if (cachedVal !== undefined) {
      raw = cachedVal;
    } else {
      const rasters = await nativeSource.image.readRasters({
        window: [col, row, col + 1, row + 1],
        samples: [0],
        interleave: false,
        signal: options?.signal,
      });
      if (options?.signal?.aborted) {
        recordCancelledPerfTask();
        throw new DOMException('Consulta nativa MDT cancelada.', 'AbortError');
      }
      const band = (Array.isArray(rasters) ? rasters[0] : rasters) as ArrayLike<number>;
      const val = Number(band?.[0]);
      raw = isNoData(val, metadata.noDataValue) ? null : val;
      setBoundedNativeCache(nativeSource, cacheKey, raw);
    }

    const origRes = Number(Math.max(metadata.resolutionX, metadata.resolutionY).toFixed(2));
    if (raw === null) {
      return {
        elevationMeters: null,
        rawValue: null,
        coverageStatus: 'nodata',
        samplingMode: 'native-geotiff',
        effectiveResolutionMeters: origRes,
        nativeCell,
        warning: `Pixel NoData na célula original (${col}, ${row}) do MDT ${metadata.fileName}.`,
      };
    }

    return {
      elevationMeters: raw,
      rawValue: raw,
      coverageStatus: 'covered',
      samplingMode: 'native-geotiff',
      effectiveResolutionMeters: origRes,
      nativeCell,
    };
  }

  // Fallback honesto quando o handle do GeoTIFF original não está mais disponível (ex.: recarregado do IndexedDB)
  const memElev = sampleLocalMdtNative(dataset, srcX, srcY);
  const memRes = getEffectiveMemoryGridResolutionM(dataset);
  if (memElev === null) {
    return {
      elevationMeters: null,
      rawValue: null,
      coverageStatus: 'nodata',
      samplingMode: 'memory-grid',
      effectiveResolutionMeters: memRes,
      nativeCell,
      warning: `Pixel NoData na grade em memória (resolução efetiva ~${memRes} m). Reanexe o arquivo .tif original para ler a célula nativa de ${Math.max(metadata.resolutionX, metadata.resolutionY).toFixed(2)} m.`,
    };
  }

  return {
    elevationMeters: memElev,
    rawValue: memElev,
    coverageStatus: 'covered',
    samplingMode: 'memory-grid',
    effectiveResolutionMeters: memRes,
    nativeCell,
    warning: metadata.downsampledForMemory
      ? `Leitura na grade reduzida em memória (~${memRes} m). Reanexe o arquivo .tif para consultar o pixel original de ${Math.max(metadata.resolutionX, metadata.resolutionY).toFixed(2)} m.`
      : undefined,
  };
}

/**
 * Amostragem em lote para perfil topográfico, linha de visada, viewshed e intervisibilidade.
 * Quando o handle nativo GeoTIFF está ativo, agrupa células próximas em janelas enxutas
 * e preserva o cache/cancelamento sem carregar o arquivo inteiro em memória.
 */
export async function sampleLocalMdtNativeBatch(
  dataset: LocalMdtRuntimeDataset,
  pointsWgs84: Array<[number, number]>,
  options?: {
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number) => void;
  },
): Promise<{
  elevations: Array<number | null>;
  validCount: number;
  noDataCount: number;
  outsideCount: number;
  samplingMode: 'native-geotiff' | 'memory-grid';
  effectiveResolutionMeters: number;
}> {
  const total = pointsWgs84.length;
  const elevations: Array<number | null> = new Array(total).fill(null);
  let validCount = 0;
  let noDataCount = 0;
  let outsideCount = 0;

  const {nativeSource, metadata} = dataset;
  const samplingMode: 'native-geotiff' | 'memory-grid' = nativeSource
    ? 'native-geotiff'
    : 'memory-grid';
  const effectiveResolutionMeters = nativeSource
    ? Number(Math.max(metadata.resolutionX, metadata.resolutionY).toFixed(2))
    : getEffectiveMemoryGridResolutionM(dataset);

  if (total === 0) {
    return {elevations, validCount, noDataCount, outsideCount, samplingMode, effectiveResolutionMeters};
  }

  // Caminho rápido em memória se não houver handle nativo
  if (!nativeSource) {
    for (let i = 0; i < total; i += 1) {
      if (options?.signal?.aborted) {
        throw new DOMException('Amostragem MDT cancelada.', 'AbortError');
      }
      const [lng, lat] = pointsWgs84[i];
      const [minX, minY, maxX, maxY] = metadata.bboxSource;
      const [srcX, srcY] =
        dataset.projCrs === 'EPSG:4326'
          ? [lng, lat]
          : proj4('EPSG:4326', dataset.projCrs, [lng, lat]);
      if (srcX < minX || srcX > maxX || srcY < minY || srcY > maxY) {
        outsideCount += 1;
        elevations[i] = null;
      } else {
        const val = sampleLocalMdtNative(dataset, srcX, srcY);
        elevations[i] = val;
        if (val === null) noDataCount += 1;
        else validCount += 1;
      }
    }
    options?.onProgress?.(total, total);
    return {elevations, validCount, noDataCount, outsideCount, samplingMode, effectiveResolutionMeters};
  }

  // Caminho nativo: mapeia cada ponto para célula original e agrupa leituras em blocos (evita milhares de reads)
  const [minX, minY, maxX, maxY] = metadata.bboxSource;
  const origW = metadata.originalWidth;
  const origH = metadata.originalHeight;
  const BLOCK = 256;

  interface CellRef {
    idx: number;
    col: number;
    row: number;
    key: string;
  }
  const blockGroups = new Map<string, CellRef[]>();
  const toNativeConv =
    dataset.projCrs === 'EPSG:4326' ? null : getProjConverter('EPSG:4326', dataset.projCrs);

  for (let i = 0; i < total; i += 1) {
    const [lng, lat] = pointsWgs84[i];
    const [srcX, srcY] = toNativeConv ? toNativeConv.forward([lng, lat]) : [lng, lat];
    if (
      !Number.isFinite(srcX) ||
      !Number.isFinite(srcY) ||
      srcX < minX ||
      srcX > maxX ||
      srcY < minY ||
      srcY > maxY
    ) {
      outsideCount += 1;
      elevations[i] = null;
      continue;
    }
    const col = Math.max(0, Math.min(origW - 1, Math.floor(((srcX - minX) / (maxX - minX)) * origW)));
    const row = Math.max(0, Math.min(origH - 1, Math.floor(((maxY - srcY) / (maxY - minY)) * origH)));
    const key = `${col}:${row}`;
    const cached = getBoundedNativeCache(nativeSource, key);
    if (cached !== undefined) {
      elevations[i] = cached;
      if (cached === null) noDataCount += 1;
      else validCount += 1;
      continue;
    }
    const blockKey = `${Math.floor(col / BLOCK)}:${Math.floor(row / BLOCK)}`;
    const group = blockGroups.get(blockKey);
    if (group) group.push({idx: i, col, row, key});
    else blockGroups.set(blockKey, [{idx: i, col, row, key}]);
  }

  const endBatchTask = beginPerfTask();
  try {
    const groups = Array.from(blockGroups.values());
    let doneGroups = 0;
    for (const group of groups) {
      if (options?.signal?.aborted) {
        recordCancelledPerfTask();
        throw new DOMException('Amostragem MDT nativa cancelada.', 'AbortError');
      }

      if (group.length === 1) {
        const item = group[0];
        const rasters = await nativeSource.image.readRasters({
          window: [item.col, item.row, item.col + 1, item.row + 1],
          samples: [0],
          interleave: false,
          signal: options?.signal,
        });
        const band = (Array.isArray(rasters) ? rasters[0] : rasters) as ArrayLike<number>;
        const val = Number(band?.[0]);
        const raw = isNoData(val, metadata.noDataValue) ? null : val;
        setBoundedNativeCache(nativeSource, item.key, raw);
        elevations[item.idx] = raw;
        if (raw === null) noDataCount += 1;
        else validCount += 1;
      } else {
        let cMin = Infinity;
        let cMax = -Infinity;
        let rMin = Infinity;
        let rMax = -Infinity;
        for (const item of group) {
          if (item.col < cMin) cMin = item.col;
          if (item.col > cMax) cMax = item.col;
          if (item.row < rMin) rMin = item.row;
          if (item.row > rMax) rMax = item.row;
        }
        const winW = cMax - cMin + 1;
        const winH = rMax - rMin + 1;
        const winKey = `${cMin}:${rMin}:${winW}:${winH}`;
        let winEntry = nativeSource.windowCache?.get(winKey);
        if (!winEntry) {
          const rasters = await nativeSource.image.readRasters({
            window: [cMin, rMin, cMax + 1, rMax + 1],
            samples: [0],
            width: winW,
            height: winH,
            interleave: false,
            signal: options?.signal,
          });
          const band = (Array.isArray(rasters) ? rasters[0] : rasters) as ArrayLike<number>;
          const floatBuf = new Float32Array(winW * winH);
          for (let k = 0; k < floatBuf.length; k += 1) {
            const v = Number(band?.[k]);
            floatBuf[k] = isNoData(v, metadata.noDataValue) ? NaN : v;
          }
          winEntry = {cMin, rMin, width: winW, height: winH, data: floatBuf};
          nativeSource.windowCache?.set(winKey, winEntry, floatBuf.byteLength);
        }
        for (const item of group) {
          const localIdx = (item.row - winEntry.rMin) * winEntry.width + (item.col - winEntry.cMin);
          const v = winEntry.data[localIdx];
          const raw = Number.isFinite(v) ? v : null;
          setBoundedNativeCache(nativeSource, item.key, raw);
          elevations[item.idx] = raw;
          if (raw === null) noDataCount += 1;
          else validCount += 1;
        }
      }

      doneGroups += 1;
      options?.onProgress?.(doneGroups, groups.length);
    }
  } finally {
    endBatchTask();
  }

  return {elevations, validCount, noDataCount, outsideCount, samplingMode, effectiveResolutionMeters};
}

/**
 * Amostragem bilinear no sistema nativo do raster, SEM interpolar sobre pixels NoData.
 */
export function sampleLocalMdtNative(
  dataset: LocalMdtRuntimeDataset,
  srcX: number,
  srcY: number,
): number | null {
  const {width, height, bboxSource} = dataset.metadata;
  const [minX, minY, maxX, maxY] = bboxSource;
  if (srcX < minX || srcX > maxX || srcY < minY || srcY > maxY) return null;

  const u = ((srcX - minX) / (maxX - minX)) * (width - 1);
  const v = ((maxY - srcY) / (maxY - minY)) * (height - 1);

  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);

  const fx = u - x0;
  const fy = v - y0;

  const z00 = dataset.data[y0 * width + x0];
  const z10 = dataset.data[y0 * width + x1];
  const z01 = dataset.data[y1 * width + x0];
  const z11 = dataset.data[y1 * width + x1];

  const valid =
    Number.isFinite(z00) &&
    Number.isFinite(z10) &&
    Number.isFinite(z01) &&
    Number.isFinite(z11);

  if (valid) {
    const top = z00 * (1 - fx) + z10 * fx;
    const bot = z01 * (1 - fx) + z11 * fx;
    return top * (1 - fy) + bot * fy;
  }

  // Sem interpolação sobre NoData: fallback apenas para o vizinho mais próximo SE ele for válido
  const nx = Math.round(u);
  const ny = Math.round(v);
  const nearest = dataset.data[ny * width + nx];
  return Number.isFinite(nearest) ? nearest : null;
}

export function sampleLocalMdtElevationWgs84(
  dataset: LocalMdtRuntimeDataset,
  lng: number,
  lat: number,
): number | null {
  const [w, s, e, n] = dataset.metadata.bboxWgs84;
  if (lng < w || lng > e || lat < s || lat > n) return null;
  if (dataset.projCrs === 'EPSG:4326') {
    return sampleLocalMdtNative(dataset, lng, lat);
  }
  const [srcX, srcY] = proj4('EPSG:4326', dataset.projCrs, [lng, lat]);
  return sampleLocalMdtNative(dataset, srcX, srcY);
}

export function sampleLocalMdtElevationUtm24S(
  dataset: LocalMdtRuntimeDataset,
  easting: number,
  northing: number,
): number | null {
  if (dataset.projCrs === 'EPSG:31984') {
    return sampleLocalMdtNative(dataset, easting, northing);
  }
  const [lng, lat] = proj4('EPSG:31984', 'EPSG:4326', [easting, northing]);
  return sampleLocalMdtElevationWgs84(dataset, lng, lat);
}

/**
 * Converte elevação para cor hipsométrica (azul costeiro -> verde planície -> ocre -> terracota -> claro)
 * ou escala de cinza.
 */
function samplePaletteRgb(
  t: number,
  palette: LocalMdtPalette,
): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  if (palette === 'grayscale') {
    const v = Math.round(c * 255);
    return [v, v, v];
  }
  const stops: Array<{p: number; rgb: [number, number, number]}> = [
    {p: 0.0, rgb: [44, 123, 182]},
    {p: 0.2, rgb: [127, 191, 123]},
    {p: 0.45, rgb: [217, 239, 139]},
    {p: 0.65, rgb: [253, 174, 97]},
    {p: 0.85, rgb: [215, 48, 39]},
    {p: 1.0, rgb: [245, 240, 235]},
  ];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (c >= a.p && c <= b.p) {
      const f = (c - a.p) / Math.max(1e-6, b.p - a.p);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}

function tilePixelToLngLat(
  z: number,
  tx: number,
  ty: number,
  px: number,
  py: number,
  tileSize: number,
): [number, number] {
  const n = 2 ** z;
  const xNorm = (tx + (px + 0.5) / tileSize) / n;
  const yNorm = (ty + (py + 0.5) / tileSize) / n;
  const lng = xNorm * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * yNorm)));
  const lat = (latRad * 180) / Math.PI;
  return [lng, lat];
}

function tileBboxIntersectsDataset(
  dataset: LocalMdtRuntimeDataset,
  z: number,
  tx: number,
  ty: number,
): boolean {
  const [tlLng, tlLat] = tilePixelToLngLat(z, tx, ty, -1, -1, 1);
  const [brLng, brLat] = tilePixelToLngLat(z, tx, ty, 1, 1, 1);
  const [w, s, e, n] = dataset.metadata.bboxWgs84;
  return !(brLng < w || tlLng > e || tlLat < s || brLat > n);
}

function buildTileLngLatAxes(
  z: number,
  tx: number,
  ty: number,
  tileSize: number,
): {lngs: Float64Array; lats: Float64Array} {
  const n = 2 ** z;
  const lngs = new Float64Array(tileSize);
  const lats = new Float64Array(tileSize);
  for (let px = 0; px < tileSize; px += 1) {
    lngs[px] = ((tx + (px + 0.5) / tileSize) / n) * 360 - 180;
  }
  for (let py = 0; py < tileSize; py += 1) {
    const yNorm = (ty + (py + 0.5) / tileSize) / n;
    lats[py] = (Math.atan(Math.sinh(Math.PI * (1 - 2 * yNorm))) * 180) / Math.PI;
  }
  return {lngs, lats};
}

/**
 * Renderiza um tile RGBA reprojetado para visualização raster no MapLibre (hipsométrica ou escala de cinza).
 * Pixels NoData ou fora do MDT ficam transparentes (alpha = 0).
 * Otimizado com pré-cálculo de eixos lng/lat (256× menos chamadas trigonométricas) e proj4 compilado.
 */
export function renderLocalMdtTileRgba(
  dataset: LocalMdtRuntimeDataset,
  z: number,
  tx: number,
  ty: number,
  palette: LocalMdtPalette,
  tileSize = 256,
): Uint8ClampedArray | null {
  if (!tileBboxIntersectsDataset(dataset, z, tx, ty)) return null;

  const minE = dataset.metadata.minElevationM ?? 0;
  const maxE = dataset.metadata.maxElevationM ?? minE + 1;
  const span = Math.max(0.01, maxE - minE);
  const [mw, ms, me, mn] = dataset.metadata.bboxWgs84;
  const toNative =
    dataset.projCrs === 'EPSG:4326' ? null : getProjConverter('EPSG:4326', dataset.projCrs);
  const {lngs, lats} = buildTileLngLatAxes(z, tx, ty, tileSize);

  const rgba = new Uint8ClampedArray(tileSize * tileSize * 4);
  let hasValid = false;

  for (let py = 0; py < tileSize; py += 1) {
    const lat = lats[py];
    if (lat < ms || lat > mn) continue;
    const rowOff = py * tileSize;
    for (let px = 0; px < tileSize; px += 1) {
      const lng = lngs[px];
      if (lng < mw || lng > me) continue;
      let elev: number | null;
      if (toNative) {
        const pt = toNative.forward([lng, lat]);
        elev = sampleLocalMdtNative(dataset, pt[0], pt[1]);
      } else {
        elev = sampleLocalMdtNative(dataset, lng, lat);
      }
      if (elev === null) continue;
      const i = (rowOff + px) * 4;
      hasValid = true;
      const [r, g, b] = samplePaletteRgb((elev - minE) / span, palette);
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }

  return hasValid ? rgba : null;
}

/**
 * Codifica um tile Terrarium RGB (256x256) compatível com MapLibre `raster-dem` e `hillshade`.
 * Pixels NoData/externos usam cota mínima válida da borda (fallback seguro = 0 m apenas se tile vazio)
 * para evitar superfícies artificiais (-32768 m) nas bordas do MDT.
 * Otimizado com pré-cálculo de eixos lng/lat e conversor proj4 compilado.
 */
export function renderLocalMdtTileTerrarium(
  dataset: LocalMdtRuntimeDataset,
  z: number,
  tx: number,
  ty: number,
  tileSize = 256,
): {rgba: Uint8ClampedArray; hasValidPixels: boolean} {
  const rgba = new Uint8ClampedArray(tileSize * tileSize * 4);
  const elevs = new Float32Array(tileSize * tileSize);
  elevs.fill(NaN);

  const intersects = tileBboxIntersectsDataset(dataset, z, tx, ty);
  let sumValid = 0;
  let validCount = 0;

  if (intersects) {
    const [mw, ms, me, mn] = dataset.metadata.bboxWgs84;
    const toNative =
      dataset.projCrs === 'EPSG:4326' ? null : getProjConverter('EPSG:4326', dataset.projCrs);
    const {lngs, lats} = buildTileLngLatAxes(z, tx, ty, tileSize);

    for (let py = 0; py < tileSize; py += 1) {
      const lat = lats[py];
      if (lat < ms || lat > mn) continue;
      const rowOff = py * tileSize;
      for (let px = 0; px < tileSize; px += 1) {
        const lng = lngs[px];
        if (lng < mw || lng > me) continue;
        let e: number | null;
        if (toNative) {
          const pt = toNative.forward([lng, lat]);
          e = sampleLocalMdtNative(dataset, pt[0], pt[1]);
        } else {
          e = sampleLocalMdtNative(dataset, lng, lat);
        }
        if (e !== null) {
          elevs[rowOff + px] = e;
          sumValid += e;
          validCount += 1;
        }
      }
    }
  }

  const fallbackElev =
    validCount > 0
      ? sumValid / validCount
      : (dataset.metadata.minElevationM ?? 0);

  for (let i = 0; i < tileSize * tileSize; i += 1) {
    const raw = Number.isFinite(elevs[i]) ? elevs[i] : fallbackElev;
    const enc = Math.max(0, Math.min(256 * 256 - 0.001, raw + 32768));
    const r = Math.floor(enc / 256);
    const g = Math.floor(enc - r * 256);
    const b = Math.floor((enc - Math.floor(enc)) * 256);
    const o = i * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
  }

  return {rgba, hasValidPixels: validCount > 0};
}

/**
 * Calcula estatísticas topográficas reais do lote sobre o MDT importado no referencial métrico EPSG:31984:
 * cota mínima, máxima, média, amplitude, declividade estimada e perfil topográfico.
 */
export function computeLotMdtTerrainStats(
  dataset: LocalMdtRuntimeDataset,
  lotFeature: Feature<Polygon | MultiPolygon>,
): LotMdtTerrainStats {
  const {metadata} = dataset;
  const accuracyNote =
    `Resolução espacial original: ${metadata.resolutionX.toFixed(2)}×${metadata.resolutionY.toFixed(2)} m. ` +
    'Resolução espacial NÃO equivale à acurácia altimétrica (verifique o laudo/metadata oficial do levantamento).';

  const bbox = turf.bbox(lotFeature) as [number, number, number, number];
  const [lw, ls, le, ln] = bbox;
  const [mw, ms, me, mn] = metadata.bboxWgs84;
  if (le < mw || lw > me || ln < ms || ls > mn) {
    return {
      sourceLayerId: metadata.id,
      sourceName: metadata.fileName,
      sourceEpsg: metadata.horizontalEpsg,
      verticalDatum: metadata.verticalDatum,
      covered: false,
      partialCoverage: false,
      coveragePct: 0,
      sampleCount: 0,
      noDataSampleCount: 0,
      minElevationM: null,
      maxElevationM: null,
      meanElevationM: null,
      amplitudeM: null,
      estimatedSlopePct: null,
      estimatedSlopeDeg: null,
      isSlopedTerrain: false,
      spatialResolutionM: Math.max(metadata.resolutionX, metadata.resolutionY),
      accuracyNote,
      profileSamples: [],
      warnings: ['Lote fora da extensão geográfica do MDT importado.'],
    };
  }

  // Amostragem regular em metros reais (EPSG:31984) dentro do lote
  const sw = wgs84ToSirgasUtm24S(lw, ls);
  const ne = wgs84ToSirgasUtm24S(le, ln);
  const widthM = Math.max(1, ne.easting - sw.easting);
  const depthM = Math.max(1, ne.northing - sw.northing);
  const gridN = 9; // até 81 pontos internos no lote

  let minE = Infinity;
  let maxE = -Infinity;
  let sumE = 0;
  let validCount = 0;
  let noDataCount = 0;
  let totalInside = 0;

  // Para ajuste planar simples (z = a + b*x + c*y) para estimar declividade média em %
  const pts: Array<{x: number; y: number; z: number}> = [];

  for (let iy = 0; iy < gridN; iy += 1) {
    for (let ix = 0; ix < gridN; ix += 1) {
      const fx = (ix + 0.5) / gridN;
      const fy = (iy + 0.5) / gridN;
      const lng = lw + fx * (le - lw);
      const lat = ls + fy * (ln - ls);
      const pt = turf.point([lng, lat]);
      if (!turf.booleanPointInPolygon(pt, lotFeature)) continue;
      totalInside += 1;

      const elev = sampleLocalMdtElevationWgs84(dataset, lng, lat);
      if (elev === null) {
        noDataCount += 1;
        continue;
      }
      validCount += 1;
      sumE += elev;
      if (elev < minE) minE = elev;
      if (elev > maxE) maxE = elev;
      const utm = wgs84ToSirgasUtm24S(lng, lat);
      pts.push({x: utm.easting - sw.easting, y: utm.northing - sw.northing, z: elev});
    }
  }

  // Perfil topográfico ao longo do eixo mais longo do bbox do lote
  const profileSamples: LotMdtProfileSample[] = [];
  const profileSteps = 12;
  const alongX = widthM >= depthM;
  const totalLenM = alongX ? widthM : depthM;
  const midLng = (lw + le) / 2;
  const midLat = (ls + ln) / 2;
  for (let i = 0; i <= profileSteps; i += 1) {
    const t = i / profileSteps;
    const lng = alongX ? lw + t * (le - lw) : midLng;
    const lat = alongX ? midLat : ls + t * (ln - ls);
    const elev = sampleLocalMdtElevationWgs84(dataset, lng, lat);
    profileSamples.push({
      distanceM: Number((t * totalLenM).toFixed(2)),
      elevationM: elev !== null ? Number(elev.toFixed(2)) : null,
      lng,
      lat,
    });
  }

  const coveragePct =
    totalInside > 0 ? Number(((validCount / totalInside) * 100).toFixed(1)) : 0;

  if (validCount === 0) {
    return {
      sourceLayerId: metadata.id,
      sourceName: metadata.fileName,
      sourceEpsg: metadata.horizontalEpsg,
      verticalDatum: metadata.verticalDatum,
      covered: false,
      partialCoverage: false,
      coveragePct: 0,
      sampleCount: 0,
      noDataSampleCount: noDataCount,
      minElevationM: null,
      maxElevationM: null,
      meanElevationM: null,
      amplitudeM: null,
      estimatedSlopePct: null,
      estimatedSlopeDeg: null,
      isSlopedTerrain: false,
      spatialResolutionM: Math.max(metadata.resolutionX, metadata.resolutionY),
      accuracyNote,
      profileSamples,
      warnings: ['Todos os pontos amostrados dentro do lote retornaram NoData no MDT.'],
    };
  }

  const meanE = sumE / validCount;
  const amplitudeM = maxE - minE;

  // Estimativa robusta de declividade por gradiente planar (mínimos quadrados) em metros
  let estimatedSlopePct: number | null = null;
  let estimatedSlopeDeg: number | null = null;
  if (pts.length >= 3) {
    let sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
    const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    for (const p of pts) {
      const dx = p.x - mx;
      const dy = p.y - my;
      const dz = p.z - meanE;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
      sxz += dx * dz;
      syz += dy * dz;
    }
    const det = sxx * syy - sxy * sxy;
    if (Math.abs(det) > 1e-6) {
      const bx = (syy * sxz - sxy * syz) / det;
      const by = (sxx * syz - sxy * sxz) / det;
      const grad = Math.hypot(bx, by);
      estimatedSlopePct = Number((grad * 100).toFixed(1));
      estimatedSlopeDeg = Number(((Math.atan(grad) * 180) / Math.PI).toFixed(1));
    }
  }
  if (estimatedSlopePct === null && totalLenM > 0) {
    const grad = amplitudeM / totalLenM;
    estimatedSlopePct = Number((grad * 100).toFixed(1));
    estimatedSlopeDeg = Number(((Math.atan(grad) * 180) / Math.PI).toFixed(1));
  }

  const isSlopedTerrain = amplitudeM >= 1.0 || (estimatedSlopePct ?? 0) >= 5.0;
  const warnings: string[] = [];
  if (coveragePct < 100) {
    warnings.push(`Cobertura parcial do MDT sobre o lote (${coveragePct.toFixed(1)}% dos pontos válidos).`);
  }
  if (isSlopedTerrain) {
    warnings.push(
      'Terreno inclinado detectado: não utilize automaticamente uma única amostra/cota como representação de todo o terreno.',
    );
  }
  if (!metadata.verticalDatumDeclared) {
    warnings.push('Referencial altimétrico do MDT não declarado no arquivo.');
  }

  return {
    sourceLayerId: metadata.id,
    sourceName: metadata.fileName,
    sourceEpsg: metadata.horizontalEpsg,
    verticalDatum: metadata.verticalDatum,
    covered: true,
    partialCoverage: coveragePct < 100,
    coveragePct,
    sampleCount: validCount,
    noDataSampleCount: noDataCount,
    minElevationM: Number(minE.toFixed(2)),
    maxElevationM: Number(maxE.toFixed(2)),
    meanElevationM: Number(meanE.toFixed(2)),
    amplitudeM: Number(amplitudeM.toFixed(2)),
    estimatedSlopePct,
    estimatedSlopeDeg,
    isSlopedTerrain,
    spatialResolutionM: Number(Math.max(metadata.resolutionX, metadata.resolutionY).toFixed(2)),
    accuracyNote,
    profileSamples,
    warnings,
  };
}

export function getSamplePositionsFromRing(ring: Position[]): [number, number][] {
  return ring.map((p) => [p[0], p[1]]);
}
