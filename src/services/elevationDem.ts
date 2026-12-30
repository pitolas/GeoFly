import type {
  DemEncoding,
  DemSourceConfig,
  ElevationSample,
  Terrain3DSettings,
} from '../types/geoarch';
import {DEFAULT_TERRAIN_SETTINGS} from '../constants/basemaps';

export const AWS_TERRARIUM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const OPEN_DEM_SOURCES: DemSourceConfig[] = [
  {
    id: 'aws-terrarium',
    name: 'Terrain Tiles (AWS Open Data · Terrarium)',
    origin: 'open-terrarium',
    modelKind: 'DEM',
    encoding: 'terrarium',
    tileUrlTemplate: AWS_TERRARIUM_TILE_URL,
    tileSize: 256,
    minZoom: 0,
    maxZoom: 15,
    nominalResolutionMeters: 30,
    verticalDatum: 'EGM96 (Referência geoidal aproximada)',
    attribution:
      'Mapzen / Tilezen Terrain Tiles (AWS Open Data · SRTM, Copernicus, GMTED, ETOPO1)',
    limitations:
      'DEM global aberto (~30 m nominais; ~9 m/px em z=14 e ~4,5 m/px em z=15 em Vitória). Pode incluir reflexos parciais de edificações densas e dossel (comportamento próximo a MDS em áreas urbanas). Não substitui MDT oficial LiDAR para microdrenagem.',
    enabled: true,
    institutionalFormat: 'xyz-dem',
  },
];

export interface DecodedDemTile {
  z: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  byteLength: number;
  fetchedAt: number;
}

export type TilePngDecoder = (
  buffer: ArrayBuffer,
  contentType?: string,
) => Promise<{width: number; height: number; rgba: Uint8ClampedArray}>;

const MAX_CACHE_TILES = 96;
const tileCache = new Map<string, DecodedDemTile>();
const inFlightTiles = new Map<string, Promise<DecodedDemTile | null>>();

function makeTileCacheKey(sourceId: string, url: string): string {
  return `${sourceId}::${url}`;
}

export function clearDemTileCache(): void {
  tileCache.clear();
  inFlightTiles.clear();
}

export function getDemTileCacheStats(): {count: number; maxCount: number} {
  return {count: tileCache.size, maxCount: MAX_CACHE_TILES};
}

function putCachedTile(key: string, tile: DecodedDemTile): void {
  if (tileCache.has(key)) {
    tileCache.delete(key);
  }
  while (tileCache.size >= MAX_CACHE_TILES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey !== undefined) {
      tileCache.delete(oldestKey);
    } else {
      break;
    }
  }
  tileCache.set(key, tile);
}

/**
 * Decodifica elevação no formato Mapzen/Tilezen Terrarium (RGB):
 * altitude (m) = (R * 256 + G + B / 256) - 32768
 */
export function terrariumRgbToMeters(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Decodifica elevação no formato Terrain-RGB (Mapbox):
 * altitude (m) = -10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)
 */
export function mapboxRgbToMeters(r: number, g: number, b: number): number {
  return -10000 + (r * 65536 + g * 256 + b) * 0.1;
}

export function decodeRgbToElevationMeters(
  r: number,
  g: number,
  b: number,
  a: number,
  encoding: DemEncoding,
): number | null {
  if (a === 0) return null;
  const val =
    encoding === 'mapbox'
      ? mapboxRgbToMeters(r, g, b)
      : terrariumRgbToMeters(r, g, b);
  if (!Number.isFinite(val) || val < -500 || val > 9000) {
    return null;
  }
  return val;
}

export function lngLatToTileFraction(
  lng: number,
  lat: number,
  zoom: number,
  tileSize = 256,
): {
  z: number;
  tx: number;
  ty: number;
  px: number;
  py: number;
} {
  const z = Math.max(0, Math.floor(zoom));
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;
  const n = 2 ** z;
  const xFloat = ((wrappedLng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tx = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
  const ty = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
  const px = (xFloat - tx) * tileSize;
  const py = (yFloat - ty) * tileSize;

  return {z, tx, ty, px, py};
}

/**
 * Calcula espaçamento horizontal aproximado por pixel em metros para Web Mercator XYZ.
 */
export function computeTilePixelSpacingMeters(
  lat: number,
  zoom: number,
  tileSize = 256,
): number {
  const latRad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return (156543.03392 * Math.cos(latRad) * (256 / tileSize)) / 2 ** zoom;
}

export function computeEffectiveResolutionMeters(
  lat: number,
  zoom: number,
  source: DemSourceConfig,
): number {
  const pixelMeters = computeTilePixelSpacingMeters(lat, zoom, source.tileSize);
  return Math.max(1, Math.round(Math.max(pixelMeters, source.nominalResolutionMeters) * 10) / 10);
}

export function roundElevationForResolution(
  elevationMeters: number,
  effectiveResolutionMeters: number | null,
): number {
  if (!Number.isFinite(elevationMeters)) return elevationMeters;
  if (effectiveResolutionMeters !== null && effectiveResolutionMeters >= 15) {
    return Math.round(elevationMeters);
  }
  return Math.round(elevationMeters * 10) / 10;
}

export function formatTileUrl(
  template: string,
  z: number,
  x: number,
  y: number,
): string {
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

export function validateDemTileTemplate(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return trimmed.includes('{z}') && trimmed.includes('{x}') && trimmed.includes('{y}');
}

/**
 * Resolve a fonte altimétrica ativa conforme ordem de prioridade institucional:
 * 1. MDT Oficial da Prefeitura de Vitória (se configurado, válido e permitido)
 * 2. DEM Customizado (se configurado) ou DEM Aberto (Terrarium AWS)
 * 3. Nenhuma fonte válida -> retorna null (sem inventar elevação)
 */
export function resolveActiveDemSource(
  settings?: Partial<Terrain3DSettings>,
): DemSourceConfig | null {
  const merged: Terrain3DSettings = {
    ...DEFAULT_TERRAIN_SETTINGS,
    ...(settings ?? {}),
  };

  const municipalUrl = merged.municipalMdtUrl.trim();
  const hasMunicipal =
    merged.municipalMdtAvailable && validateDemTileTemplate(municipalUrl);

  const municipalConfig: DemSourceConfig | null = hasMunicipal
    ? {
        id: 'pmv-mdt-oficial',
        name: 'MDT Oficial — Prefeitura de Vitória',
        origin: 'vitoria-mdt-oficial',
        modelKind: 'MDT',
        encoding: merged.municipalMdtEncoding || 'terrarium',
        tileUrlTemplate: municipalUrl,
        tileSize: 256,
        minZoom: 0,
        maxZoom: 16,
        nominalResolutionMeters: 2,
        verticalDatum: 'SIRGAS 2000 / Datum Vertical Oficial PMV',
        attribution: 'Prefeitura Municipal de Vitória (PMV) — MDT Oficial',
        limitations:
          'Modelo Digital do Terreno institucional (representa superfície nua do terreno sem edificações ou vegetação).',
        enabled: true,
        institutionalFormat: 'xyz-dem',
        endpointUrl: municipalUrl,
      }
    : null;

  const customUrl = merged.customDemUrl.trim();
  const customConfig: DemSourceConfig | null = validateDemTileTemplate(customUrl)
    ? {
        id: 'custom-dem',
        name: 'DEM Configurado pelo Usuário',
        origin: 'custom-dem',
        modelKind: 'DEM',
        encoding: merged.customDemEncoding || 'terrarium',
        tileUrlTemplate: customUrl,
        tileSize: 256,
        minZoom: 0,
        maxZoom: 15,
        nominalResolutionMeters: 15,
        verticalDatum: 'Conforme provedor DEM configurado',
        attribution: `Provedor DEM customizado (${customUrl.split('/')[2] ?? 'URL'})`,
        limitations:
          'Resolução efetiva, acurácia e separação MDT/MDS dependem do serviço configurado.',
        enabled: true,
        institutionalFormat: 'xyz-dem',
        endpointUrl: customUrl,
      }
    : null;

  const openBase =
    OPEN_DEM_SOURCES.find((s) => s.id === merged.activeOpenSourceId) ??
    OPEN_DEM_SOURCES[0];

  if (merged.priorityMode === 'municipal-only') {
    return municipalConfig;
  }

  if (merged.priorityMode === 'open-only') {
    return customConfig ?? openBase;
  }

  // municipal-first
  return municipalConfig ?? customConfig ?? openBase;
}

export function buildTerrariumPreparationReport(settings?: Partial<Terrain3DSettings>) {
  const active = resolveActiveDemSource(settings);
  const institutionalReadiness = {
    supportsOfficialMdtTiles: true,
    geotiffClientDirectNote:
      'Arquivos GeoTIFF brutos locais sem suporte HTTP Range/COG ou serviço de pré-processamento (GDAL/Rasterio/TiTiler) não são renderizados diretamente no navegador para evitar conversão fictícia. Conecte tiles XYZ Terrarium/Terrain-RGB ou um serviço institucional compatível.',
    distinctionNote:
      'MDT (Modelo Digital do Terreno) representa a superfície nua do solo; MDS (Modelo Digital de Superfície) inclui coberturas de edificações e copas de árvores.',
  };
  return {active, institutionalReadiness};
}

/**
 * Decodificador PNG puro (8-bit RGB/RGBA/Gray/GrayAlpha, non-interlaced) usando node:zlib
 * quando executado em Node/testes onde createImageBitmap/Canvas 2D não estão presentes.
 */
async function decodePngViaNodeZlib(
  buffer: ArrayBuffer,
): Promise<{width: number; height: number; rgba: Uint8ClampedArray}> {
  const bytes = new Uint8Array(buffer);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== sig[i]) {
      throw new Error('Arquivo recebido não possui assinatura PNG válida.');
    }
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idatChunks: Uint8Array[] = [];

  const readUint32 = (pos: number): number =>
    ((bytes[pos] << 24) |
      (bytes[pos + 1] << 16) |
      (bytes[pos + 2] << 8) |
      bytes[pos + 3]) >>>
    0;

  while (offset + 8 <= bytes.length) {
    const length = readUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    if (type === 'IHDR') {
      width = readUint32(dataStart);
      height = readUint32(dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      const interlace = bytes[dataStart + 12];
      if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(
          `PNG DEM não suportado no decodificador Node (bitDepth=${bitDepth}, interlace=${interlace}).`,
        );
      }
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // pula CRC
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    throw new Error('PNG DEM incompleto ou inválido.');
  }

  const totalIdat = idatChunks.reduce((acc, c) => acc + c.length, 0);
  const compressed = new Uint8Array(totalIdat);
  let pos = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, pos);
    pos += chunk.length;
  }

  const zlibSpecifier = 'node:zlib';
  const zlibMod = (await import(/* @vite-ignore */ zlibSpecifier)) as {
    inflateSync: (buf: Uint8Array) => Uint8Array;
  };
  const inflated = zlibMod.inflateSync(compressed);

  const channels =
    colorType === 6
      ? 4
      : colorType === 2
        ? 3
        : colorType === 4
          ? 2
          : colorType === 0
            ? 1
            : 0;
  if (channels === 0) {
    throw new Error(`Tipo de cor PNG não suportado para DEM: ${colorType}`);
  }

  const stride = width * channels;
  const raw = new Uint8Array(height * stride);

  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y += 1) {
    const filterType = inflated[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = inflated[srcRow + x];
      const left = x >= channels ? raw[dstRow + x - channels] : 0;
      const up = y > 0 ? raw[dstRow - stride + x] : 0;
      const upLeft =
        y > 0 && x >= channels ? raw[dstRow - stride + x - channels] : 0;

      let decoded = val;
      if (filterType === 1) decoded = (val + left) & 0xff;
      else if (filterType === 2) decoded = (val + up) & 0xff;
      else if (filterType === 3) decoded = (val + ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) decoded = (val + paeth(left, up, upLeft)) & 0xff;

      raw[dstRow + x] = decoded;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i += 1, p += channels) {
    const o = i * 4;
    if (channels === 4) {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p + 1];
      rgba[o + 2] = raw[p + 2];
      rgba[o + 3] = raw[p + 3];
    } else if (channels === 3) {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p + 1];
      rgba[o + 2] = raw[p + 2];
      rgba[o + 3] = 255;
    } else if (channels === 2) {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p];
      rgba[o + 2] = raw[p];
      rgba[o + 3] = raw[p + 1];
    } else {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p];
      rgba[o + 2] = raw[p];
      rgba[o + 3] = 255;
    }
  }

  return {width, height, rgba};
}

export async function defaultDecodePngToRgba(
  buffer: ArrayBuffer,
  contentType = 'image/png',
): Promise<{width: number; height: number; rgba: Uint8ClampedArray}> {
  if (typeof createImageBitmap === 'function') {
    const blob = new Blob([buffer], {type: contentType});
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(blob, {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      });
    } catch {
      bitmap = await createImageBitmap(blob);
    }
    try {
      const width = bitmap.width;
      const height = bitmap.height;
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0);
          return {
            width,
            height,
            rgba: ctx.getImageData(0, 0, width, height).data,
          };
        }
      }
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0);
          return {
            width,
            height,
            rgba: ctx.getImageData(0, 0, width, height).data,
          };
        }
      }
    } finally {
      bitmap.close?.();
    }
  }

  return decodePngViaNodeZlib(buffer);
}

/**
 * Amostragem bilinear dentro do tile DEM decodificado.
 */
export function sampleElevationFromDecodedTile(
  tile: DecodedDemTile,
  px: number,
  py: number,
  encoding: DemEncoding,
): number | null {
  const maxX = tile.width - 1;
  const maxY = tile.height - 1;
  const cx = Math.max(0, Math.min(maxX, px));
  const cy = Math.max(0, Math.min(maxY, py));

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(maxX, x0 + 1);
  const y1 = Math.min(maxY, y0 + 1);
  const dx = cx - x0;
  const dy = cy - y0;

  const sampleAt = (ix: number, iy: number): number | null => {
    const idx = (iy * tile.width + ix) * 4;
    return decodeRgbToElevationMeters(
      tile.rgba[idx],
      tile.rgba[idx + 1],
      tile.rgba[idx + 2],
      tile.rgba[idx + 3],
      encoding,
    );
  };

  const e00 = sampleAt(x0, y0);
  const e10 = sampleAt(x1, y0);
  const e01 = sampleAt(x0, y1);
  const e11 = sampleAt(x1, y1);

  if (e00 !== null && e10 !== null && e01 !== null && e11 !== null) {
    const top = e00 * (1 - dx) + e10 * dx;
    const bottom = e01 * (1 - dx) + e11 * dx;
    return top * (1 - dy) + bottom * dy;
  }

  const weighted: Array<[number | null, number]> = [
    [e00, (1 - dx) * (1 - dy)],
    [e10, dx * (1 - dy)],
    [e01, (1 - dx) * dy],
    [e11, dx * dy],
  ];
  let num = 0;
  let den = 0;
  let sum = 0;
  let cnt = 0;
  for (const [val, w] of weighted) {
    if (val !== null) {
      num += val * w;
      den += w;
      sum += val;
      cnt += 1;
    }
  }
  if (cnt === 0) return null;
  return den > 1e-6 ? num / den : sum / cnt;
}

export interface DemQueryOptions {
  terrainSettings?: Partial<Terrain3DSettings>;
  explicitSource?: DemSourceConfig | null;
  zoom?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  decodePngFn?: TilePngDecoder;
}

async function fetchOrGetTile(
  source: DemSourceConfig,
  z: number,
  x: number,
  y: number,
  options: DemQueryOptions,
): Promise<DecodedDemTile | null> {
  const url = formatTileUrl(source.tileUrlTemplate, z, x, y);
  const cacheKey = makeTileCacheKey(source.id, url);
  const cached = tileCache.get(cacheKey);
  if (cached) {
    // Atualiza ordem LRU
    tileCache.delete(cacheKey);
    tileCache.set(cacheKey, cached);
    return cached;
  }

  const pending = inFlightTiles.get(cacheKey);
  if (pending) {
    return pending;
  }

  const fetchImpl = options.fetchFn ?? fetch;
  const decodeImpl = options.decodePngFn ?? defaultDecodePngToRgba;

  const task = (async (): Promise<DecodedDemTile | null> => {
    const response = await fetchImpl(url, {signal: options.signal});
    if (response.status === 404 || response.status === 204) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ao obter tile DEM (${source.name})`);
    }
    const buf = await response.arrayBuffer();
    const decoded = await decodeImpl(buf, response.headers.get('content-type') ?? 'image/png');
    const tile: DecodedDemTile = {
      z,
      x,
      y,
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
      byteLength: buf.byteLength,
      fetchedAt: Date.now(),
    };
    putCachedTile(cacheKey, tile);
    return tile;
  })();

  inFlightTiles.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightTiles.delete(cacheKey);
  }
}

async function loadTileWithZoomFallback(
  source: DemSourceConfig,
  lng: number,
  lat: number,
  preferredZoom: number,
  options: DemQueryOptions,
): Promise<{
  tile: DecodedDemTile | null;
  zoomUsed: number;
  px: number;
  py: number;
}> {
  const startZoom = Math.max(
    source.minZoom,
    Math.min(source.maxZoom, Math.floor(preferredZoom)),
  );
  const minTry = Math.max(source.minZoom, startZoom - 2);

  for (let z = startZoom; z >= minTry; z -= 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Consulta DEM cancelada.', 'AbortError');
    }
    const frac = lngLatToTileFraction(lng, lat, z, source.tileSize);
    const tile = await fetchOrGetTile(source, z, frac.tx, frac.ty, options);
    if (tile) {
      return {tile, zoomUsed: z, px: frac.px, py: frac.py};
    }
  }

  return {tile: null, zoomUsed: startZoom, px: 0, py: 0};
}

/**
 * Consulta altitude real para um ponto único usando o gerenciador DEM.
 * Se não houver fonte válida ou ocorrer erro/indisponibilidade, retorna elevationMeters: null
 * e status: 'unavailable' sem jamais fabricar altitude.
 */
export async function queryPointElevationDem(
  lng: number,
  lat: number,
  options: DemQueryOptions = {},
): Promise<ElevationSample> {
  const timestamp = new Date().toISOString();
  const source =
    options.explicitSource !== undefined
      ? options.explicitSource
      : resolveActiveDemSource(options.terrainSettings);

  if (!source) {
    return {
      lng,
      lat,
      elevationMeters: null,
      status: 'unavailable',
      source: 'Nenhuma fonte altimétrica configurada',
      timestamp,
      error: 'Altitude indisponível: nenhuma fonte DEM/MDT ativa para o modo de prioridade selecionado.',
    };
  }

  const targetZoom = options.zoom ?? source.maxZoom;

  try {
    const loaded = await loadTileWithZoomFallback(
      source,
      lng,
      lat,
      targetZoom,
      options,
    );
    if (!loaded.tile) {
      return {
        lng,
        lat,
        elevationMeters: null,
        status: 'unavailable',
        sourceId: source.id,
        source: source.name,
        modelKind: source.modelKind,
        resolutionMeters: null,
        verticalDatum: source.verticalDatum,
        attribution: source.attribution,
        limitations: source.limitations,
        timestamp,
        error: 'Altitude indisponível para esta coordenada (tile DEM não encontrado).',
      };
    }

    const rawElev = sampleElevationFromDecodedTile(
      loaded.tile,
      loaded.px,
      loaded.py,
      source.encoding,
    );
    if (rawElev === null) {
      return {
        lng,
        lat,
        elevationMeters: null,
        status: 'unavailable',
        sourceId: source.id,
        source: source.name,
        modelKind: source.modelKind,
        resolutionMeters: null,
        verticalDatum: source.verticalDatum,
        attribution: source.attribution,
        limitations: source.limitations,
        timestamp,
        error: 'Altitude indisponível (pixel sem dado altimétrico válido).',
      };
    }

    const effectiveRes = computeEffectiveResolutionMeters(lat, loaded.zoomUsed, source);
    return {
      lng,
      lat,
      elevationMeters: roundElevationForResolution(rawElev, effectiveRes),
      status: 'ok',
      sourceId: source.id,
      source: source.name,
      modelKind: source.modelKind,
      resolutionMeters: effectiveRes,
      verticalDatum: source.verticalDatum,
      attribution: source.attribution,
      limitations: source.limitations,
      zoomUsed: loaded.zoomUsed,
      timestamp,
    };
  } catch (err) {
    return {
      lng,
      lat,
      elevationMeters: null,
      status: 'unavailable',
      sourceId: source.id,
      source: source.name,
      modelKind: source.modelKind,
      resolutionMeters: null,
      verticalDatum: source.verticalDatum,
      attribution: source.attribution,
      limitations: source.limitations,
      timestamp,
      error:
        err instanceof Error
          ? `Altitude indisponível (${err.message})`
          : 'Altitude indisponível devido a falha de rede ou decodificação DEM.',
    };
  }
}

export interface BatchDemProgress {
  loadedTiles: number;
  totalTiles: number;
  sampledPoints: number;
  totalPoints: number;
}

export interface BatchDemResult {
  elevations: (number | null)[];
  source: DemSourceConfig | null;
  zoomUsed: number;
  effectiveResolutionMeters: number | null;
  validCount: number;
  failedTiles: number;
  errorMessage?: string;
}

/**
 * Consulta em lote para perfis topográficos e malha 3D, agrupando requisições por tile XYZ
 * para evitar downloads redundantes e suportar progresso + cancelamento.
 */
export async function queryBatchElevationsDem(
  points: Array<[number, number]>,
  options: DemQueryOptions & {
    onProgress?: (progress: BatchDemProgress) => void;
    preserveSubmeterForInterpolation?: boolean;
  } = {},
): Promise<BatchDemResult> {
  const source =
    options.explicitSource !== undefined
      ? options.explicitSource
      : resolveActiveDemSource(options.terrainSettings);

  if (!source || points.length === 0) {
    return {
      elevations: points.map(() => null),
      source,
      zoomUsed: source?.maxZoom ?? 0,
      effectiveResolutionMeters: null,
      validCount: 0,
      failedTiles: 0,
      errorMessage: !source
        ? 'Nenhuma fonte altimétrica ativa para consultar o terreno.'
        : undefined,
    };
  }

  const zoom = Math.max(
    source.minZoom,
    Math.min(source.maxZoom, Math.floor(options.zoom ?? source.maxZoom)),
  );

  // Agrupa pontos por chave de tile XYZ no zoom alvo
  const tileGroups = new Map<
    string,
    {
      tx: number;
      ty: number;
      items: Array<{pointIndex: number; lng: number; lat: number; px: number; py: number}>;
    }
  >();

  points.forEach(([lng, lat], idx) => {
    const frac = lngLatToTileFraction(lng, lat, zoom, source.tileSize);
    const key = `${zoom}/${frac.tx}/${frac.ty}`;
    const existing = tileGroups.get(key);
    if (existing) {
      existing.items.push({pointIndex: idx, lng, lat, px: frac.px, py: frac.py});
    } else {
      tileGroups.set(key, {
        tx: frac.tx,
        ty: frac.ty,
        items: [{pointIndex: idx, lng, lat, px: frac.px, py: frac.py}],
      });
    }
  });

  const totalTiles = tileGroups.size;
  let loadedTiles = 0;
  let sampledPoints = 0;
  let failedTiles = 0;
  let lastError: string | undefined;
  const elevations: (number | null)[] = new Array(points.length).fill(null);

  const avgLat =
    points.reduce((acc, p) => acc + p[1], 0) / Math.max(1, points.length);
  const effectiveResolutionMeters = computeEffectiveResolutionMeters(
    avgLat,
    zoom,
    source,
  );

  for (const group of tileGroups.values()) {
    if (options.signal?.aborted) {
      throw new DOMException('Carregamento DEM cancelado.', 'AbortError');
    }

    let tile: DecodedDemTile | null = null;
    try {
      tile = await fetchOrGetTile(source, zoom, group.tx, group.ty, options);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      failedTiles += 1;
      lastError = err instanceof Error ? err.message : 'Erro de leitura do tile DEM';
    }

    if (tile) {
      for (const item of group.items) {
        const raw = sampleElevationFromDecodedTile(
          tile,
          item.px,
          item.py,
          source.encoding,
        );
        if (raw !== null) {
          elevations[item.pointIndex] = options.preserveSubmeterForInterpolation
            ? Math.round(raw * 100) / 100
            : roundElevationForResolution(raw, effectiveResolutionMeters);
        }
      }
    } else if (!lastError) {
      failedTiles += 1;
    }

    loadedTiles += 1;
    sampledPoints += group.items.length;
    options.onProgress?.({
      loadedTiles,
      totalTiles,
      sampledPoints,
      totalPoints: points.length,
    });
  }

  const validCount = elevations.filter((v) => v !== null).length;
  return {
    elevations,
    source,
    zoomUsed: zoom,
    effectiveResolutionMeters,
    validCount,
    failedTiles,
    errorMessage:
      validCount === 0
        ? lastError ?? 'Dados altimétricos indisponíveis na fonte DEM selecionada.'
        : failedTiles > 0
          ? `Amostragem parcial: ${failedTiles} tile(s) indisponível(is).`
          : undefined,
  };
}
