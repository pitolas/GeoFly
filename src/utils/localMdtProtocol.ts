import * as maplibregl from 'maplibre-gl';
import type {DemSourceConfig, LocalMdtPalette} from '../types/geoarch';
import {
  disposeLocalMdtNativeHandle,
  renderLocalMdtTileRgba,
  renderLocalMdtTileTerrarium,
  type LocalMdtRuntimeDataset,
} from './localMdtRaster';
import {
  ByteBudgetLruCache,
  beginPerfTask,
  recordCancelledPerfTask,
  registerPerfCacheProvider,
  type LruCacheStats,
} from './perfCacheManager';

export const LOCAL_MDT_DEM_PROTOCOL = 'geovix-local-mdt-dem';
export const LOCAL_MDT_VIS_PROTOCOL = 'geovix-local-mdt-vis';

export const LOCAL_MDT_TILE_CACHE_MAX_ENTRIES = 320;
export const LOCAL_MDT_TILE_CACHE_MAX_BYTES = 24 * 1024 * 1024; // 24 MB

const runtimeDatasets = new Map<string, LocalMdtRuntimeDataset>();
const encodedTileCache = new ByteBudgetLruCache<ArrayBuffer>(
  'Tiles PNG MDT local',
  LOCAL_MDT_TILE_CACHE_MAX_ENTRIES,
  LOCAL_MDT_TILE_CACHE_MAX_BYTES,
);
const inFlightTilePromises = new Map<string, Promise<ArrayBuffer>>();

let protocolsRegistered = false;
let cacheProviderRegistered = false;
let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCanvasSize = 0;
let cachedEmptyTilePng: ArrayBuffer | null = null;

function ensureCacheProviderRegistered(): void {
  if (cacheProviderRegistered) return;
  cacheProviderRegistered = true;
  registerPerfCacheProvider(
    (): LruCacheStats[] => {
      const list: LruCacheStats[] = [encodedTileCache.getStats()];
      for (const ds of runtimeDatasets.values()) {
        if (ds.nativeSource) {
          if (ds.nativeSource.windowCache) {
            list.push(ds.nativeSource.windowCache.getStats());
          }
          list.push({
            name: `Células nativas (${ds.metadata.fileName})`,
            entries: ds.nativeSource.cache.size,
            maxEntries: ds.nativeSource.maxCacheEntries,
            bytesUsed: ds.nativeSource.cache.size * 32,
            maxBytes: ds.nativeSource.maxCacheEntries * 32,
            hits: 0,
            misses: 0,
            evictions: 0,
          });
        }
      }
      return list;
    },
    () => {
      encodedTileCache.clear();
      inFlightTilePromises.clear();
      for (const ds of runtimeDatasets.values()) {
        ds.nativeSource?.cache.clear();
        ds.nativeSource?.windowCache?.clear();
      }
    },
  );
}

export function getLocalMdtTileCacheStats(): LruCacheStats {
  return encodedTileCache.getStats();
}

export function clearLocalMdtTileCache(datasetId?: string): void {
  if (datasetId) {
    encodedTileCache.deleteByPrefix(`${datasetId}|`);
    for (const k of Array.from(inFlightTilePromises.keys())) {
      if (k.startsWith(`${datasetId}|`)) {
        inFlightTilePromises.delete(k);
      }
    }
  } else {
    encodedTileCache.clear();
    inFlightTilePromises.clear();
  }
}

export function registerLocalMdtDataset(dataset: LocalMdtRuntimeDataset): void {
  ensureCacheProviderRegistered();
  // Se já existia dataset com mesmo id, limpa tiles antigos para evitar mistura
  if (runtimeDatasets.has(dataset.id)) {
    clearLocalMdtTileCache(dataset.id);
  }
  runtimeDatasets.set(dataset.id, dataset);
}

export function unregisterLocalMdtDataset(id: string): void {
  const existing = runtimeDatasets.get(id);
  clearLocalMdtTileCache(id);
  if (existing) {
    disposeLocalMdtNativeHandle(existing);
  }
  runtimeDatasets.delete(id);
}

export function getLocalMdtDataset(id: string): LocalMdtRuntimeDataset | undefined {
  return runtimeDatasets.get(id);
}

export function getAllLocalMdtDatasets(): LocalMdtRuntimeDataset[] {
  return Array.from(runtimeDatasets.values());
}

export function buildLocalMdtDemTileTemplate(layerId: string): string {
  return `${LOCAL_MDT_DEM_PROTOCOL}://${encodeURIComponent(layerId)}/{z}/{x}/{y}`;
}

export function buildLocalMdtVisTileTemplate(
  layerId: string,
  palette: LocalMdtPalette,
): string {
  return `${LOCAL_MDT_VIS_PROTOCOL}://${encodeURIComponent(layerId)}/${palette}/{z}/{x}/{y}`;
}

export function buildDemSourceConfigForLocalMdt(
  dataset: LocalMdtRuntimeDataset,
): DemSourceConfig {
  const {metadata} = dataset;
  const maxResM = Math.max(metadata.resolutionX, metadata.resolutionY);
  const approxMaxZoom =
    maxResM <= 1 ? 18 : maxResM <= 2 ? 17 : maxResM <= 5 ? 16 : 15;
  return {
    id: `local-mdt-${metadata.id}`,
    name: `MDT Local Importado — ${metadata.fileName}`,
    origin: 'vitoria-mdt-oficial',
    modelKind: 'MDT',
    encoding: 'terrarium',
    tileUrlTemplate: buildLocalMdtDemTileTemplate(metadata.id),
    tileSize: 256,
    minZoom: 8,
    maxZoom: approxMaxZoom,
    nominalResolutionMeters: Number(maxResM.toFixed(2)),
    verticalDatum: metadata.verticalDatum,
    attribution: `GeoTIFF Local (${metadata.fileName}) · ${metadata.horizontalCrsLabel}`,
    limitations:
      'Processado localmente no navegador (sem envio a servidor). ' +
      `Resolução espacial: ${metadata.resolutionX.toFixed(2)}×${metadata.resolutionY.toFixed(2)} m (não equivale à acurácia altimétrica).`,
    enabled: true,
    institutionalFormat: 'xyz-dem',
  };
}

function getReusableCanvas(size: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!sharedCanvas || sharedCanvasSize !== size) {
    sharedCanvas = document.createElement('canvas');
    sharedCanvas.width = size;
    sharedCanvas.height = size;
    sharedCanvasSize = size;
  }
  return sharedCanvas;
}

async function rgbaToPngArrayBuffer(
  rgba: Uint8ClampedArray,
  size: number,
): Promise<ArrayBuffer> {
  const canvas = getReusableCanvas(size);
  if (!canvas) return new ArrayBuffer(0);
  const ctx = canvas.getContext('2d');
  if (!ctx) return new ArrayBuffer(0);
  const imgData = ctx.createImageData(size, size);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);

  return new Promise<ArrayBuffer>((resolve) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        resolve(new ArrayBuffer(0));
        return;
      }
      resolve(await blob.arrayBuffer());
    }, 'image/png');
  });
}

async function getEmptyTransparentTilePng(): Promise<ArrayBuffer> {
  if (cachedEmptyTilePng) return cachedEmptyTilePng.slice(0);
  const buf = await rgbaToPngArrayBuffer(new Uint8ClampedArray(256 * 256 * 4), 256);
  if (buf.byteLength > 0) cachedEmptyTilePng = buf;
  return buf.slice(0);
}

async function getOrRenderEncodedTile(
  cacheKey: string,
  renderFn: () => Uint8ClampedArray | null,
  emptyWhenNull: boolean,
  abortSignal?: AbortSignal,
): Promise<ArrayBuffer> {
  if (abortSignal?.aborted) {
    recordCancelledPerfTask();
    return new ArrayBuffer(0);
  }

  const cached = encodedTileCache.get(cacheKey);
  if (cached) {
    return cached.slice(0);
  }

  const inflight = inFlightTilePromises.get(cacheKey);
  if (inflight) {
    const res = await inflight;
    return abortSignal?.aborted ? new ArrayBuffer(0) : res.slice(0);
  }

  const endTask = beginPerfTask();
  const promise = (async () => {
    try {
      const rgba = renderFn();
      if (!rgba) {
        return emptyWhenNull ? getEmptyTransparentTilePng() : new ArrayBuffer(0);
      }
      const png = await rgbaToPngArrayBuffer(rgba, 256);
      if (png.byteLength > 0) {
        encodedTileCache.set(cacheKey, png, png.byteLength);
      }
      return png;
    } finally {
      inFlightTilePromises.delete(cacheKey);
      endTask();
    }
  })();

  inFlightTilePromises.set(cacheKey, promise);
  const out = await promise;
  if (abortSignal?.aborted) {
    recordCancelledPerfTask();
    return new ArrayBuffer(0);
  }
  return out.slice(0);
}

/**
 * Registra os protocolos locais do MapLibre para servir tiles Terrarium (3D/hillshade)
 * e RGBA (hipsométrica/cinza) com cache LRU limitado (24 MB), deduplicação, canvas
 * reutilizável e suporte a cancelamento (AbortController).
 */
export function ensureLocalMdtProtocolsRegistered(): void {
  ensureCacheProviderRegistered();
  if (protocolsRegistered || typeof maplibregl.addProtocol !== 'function') {
    return;
  }
  protocolsRegistered = true;

  maplibregl.addProtocol(LOCAL_MDT_DEM_PROTOCOL, async (params, abortController) => {
    const raw = params.url.replace(`${LOCAL_MDT_DEM_PROTOCOL}://`, '');
    const parts = raw.split('/');
    const id = decodeURIComponent(parts[0] ?? '');
    const z = Number(parts[1]);
    const x = Number(parts[2]);
    const y = Number(parts[3]);

    const dataset = runtimeDatasets.get(id);
    if (!dataset || !Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      return {data: new ArrayBuffer(0)};
    }

    const cacheKey = `${id}|dem|${z}|${x}|${y}`;
    const png = await getOrRenderEncodedTile(
      cacheKey,
      () => renderLocalMdtTileTerrarium(dataset, z, x, y, 256).rgba,
      false,
      abortController?.signal,
    );
    return {data: png};
  });

  maplibregl.addProtocol(LOCAL_MDT_VIS_PROTOCOL, async (params, abortController) => {
    const raw = params.url.replace(`${LOCAL_MDT_VIS_PROTOCOL}://`, '');
    const parts = raw.split('/');
    const id = decodeURIComponent(parts[0] ?? '');
    const palette: LocalMdtPalette =
      parts[1] === 'grayscale' ? 'grayscale' : 'hypsometric';
    const z = Number(parts[2]);
    const x = Number(parts[3]);
    const y = Number(parts[4]);

    const dataset = runtimeDatasets.get(id);
    if (!dataset || !Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      return {data: new ArrayBuffer(0)};
    }

    const cacheKey = `${id}|vis:${palette}|${z}|${x}|${y}`;
    const png = await getOrRenderEncodedTile(
      cacheKey,
      () => renderLocalMdtTileRgba(dataset, z, x, y, palette, 256),
      true,
      abortController?.signal,
    );
    return {data: png};
  });
}
