import assert from 'node:assert/strict';
import test from 'node:test';
import proj4 from 'proj4';
import {
  createSyntheticLocalMdtDataset,
  sampleLocalMdtNativeCell,
  type NativeGeoTiffImageLike,
} from '../localMdtRaster';
import {
  registerLocalMdtDataset,
  unregisterLocalMdtDataset,
} from '../localMdtProtocol';
import {
  queryCentralElevationBatch,
  queryCentralElevationPoint,
  resolveActiveElevationSource,
  setActiveLocalMdtId,
} from '../../services/elevationManager';
import {generateTopographicProfile} from '../topographicProfile';
import {computeLineOfSight} from '../visibilityAnalysis';
import {DEFAULT_TERRAIN_SETTINGS} from '../../constants/basemaps';
import type {LocalMdtLayerConfig} from '../../types/geoarch';

// Simula o MDT oficial PMV SQL_mnt_clip.tif: 17000 × 12000 px, 1 m, EPSG:31984 (~781,7 MB reais)
// NENHUMA matriz de 17000×12000 é alocada em RAM — valida leitura sob demanda de janela 1×1!
const ORIG_W = 17000;
const ORIG_H = 12000;
const MIN_E = 356000;
const MIN_N = 7748000;
const MAX_E = MIN_E + ORIG_W; // 373000
const MAX_N = MIN_N + ORIG_H; // 7760000
const NODATA_VAL = -9999;

function makeVirtualPmvDataset() {
  const reads: Array<[number, number, number, number]> = [];
  const virtualImage: NativeGeoTiffImageLike = {
    getWidth: () => ORIG_W,
    getHeight: () => ORIG_H,
    getBoundingBox: () => [MIN_E, MIN_N, MAX_E, MAX_N],
    getGDALNoData: () => NODATA_VAL,
    async readRasters(options) {
      const win = options.window ?? [0, 0, ORIG_W, ORIG_H];
      reads.push(win);
      const [c0, r0, c1, r1] = win;
      const w = options.width ?? c1 - c0;
      const h = options.height ?? r1 - r0;
      const out = new Float32Array(w * h);
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          const origC = c0 + c;
          const origR = r0 + r;
          // Faixa NoData intencional no canto noroeste (cols 100..150, rows 100..150)
          if (origC >= 100 && origC <= 150 && origR >= 100 && origR <= 150) {
            out[r * w + c] = NODATA_VAL;
          } else {
            // Valor float exato (não quantizado): depende da célula original de 1 m
            out[r * w + c] = 12.347 + (origC % 100) * 0.1 + (origR % 50) * 0.02;
          }
        }
      }
      return [out];
    },
  };

  // Grade reduzida em memória com valor propositalmente DIFERENTE (99.0 m) para provar
  // que a consulta nativa NÃO lê da grade reduzida!
  const smallValues = new Float32Array(16 * 16).fill(99.0);
  const ds = createSyntheticLocalMdtDataset({
    id: 'sql-mnt-clip-test',
    fileName: 'SQL_mnt_clip.tif',
    width: 16,
    height: 16,
    bboxSource: [MIN_E, MIN_N, MAX_E, MAX_N],
    projCrs: 'EPSG:31984',
    values: smallValues,
    noDataValue: NODATA_VAL,
    verticalDatumDeclared: false,
  });
  ds.metadata.originalWidth = ORIG_W;
  ds.metadata.originalHeight = ORIG_H;
  ds.metadata.resolutionX = 1;
  ds.metadata.resolutionY = 1;
  ds.metadata.downsampledForMemory = true;
  ds.metadata.fileSizeBytes = Math.round(781.7 * 1024 * 1024);
  ds.nativeSource = {
    image: virtualImage,
    cache: new Map(),
    maxCacheEntries: 4096,
  };
  return {ds, reads};
}

function makeMockTerrariumFetch(fixedElevM: number): typeof fetch {
  return async () => {
    // Retorna 404 ou PNG? Usaremos um mock simples de erro apenas quando necessário,
    // ou PNG real via zlib para testar o caminho global Terrarium!
    const {deflateSync} = await import('node:zlib');
    const size = 256;
    const rawVal = Math.round((fixedElevM + 32768) * 256);
    const r = (rawVal >> 16) & 255;
    const g = (rawVal >> 8) & 255;
    const b = rawVal & 255;
    const scanlines = Buffer.alloc(size * (1 + size * 4));
    for (let y = 0; y < size; y++) {
      const rowOff = y * (1 + size * 4);
      scanlines[rowOff] = 0;
      for (let x = 0; x < size; x++) {
        const pxOff = rowOff + 1 + x * 4;
        scanlines[pxOff] = r;
        scanlines[pxOff + 1] = g;
        scanlines[pxOff + 2] = b;
        scanlines[pxOff + 3] = 255;
      }
    }
    const idat = deflateSync(scanlines);
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
    const crc32 = (buf: Buffer) => {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const t = Buffer.from(type, 'ascii');
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    return new Response(png, {status: 200, headers: {'Content-Type': 'image/png'}});
  };
}

test('consulta nativa em EPSG:31984 lê janela 1×1 do GeoTIFF 17000×12000 sem usar grade reduzida e com cache', async () => {
  const {ds, reads} = makeVirtualPmvDataset();
  const targetE = MIN_E + 5000.4;
  const targetN = MAX_N - 3000.6;
  const [lng, lat] = proj4('EPSG:31984', 'EPSG:4326', [targetE, targetN]);

  const res1 = await sampleLocalMdtNativeCell(ds, lng, lat);
  assert.equal(res1.coverageStatus, 'covered');
  assert.equal(res1.samplingMode, 'native-geotiff');
  assert.equal(res1.effectiveResolutionMeters, 1);
  assert.ok(res1.nativeCell !== null);
  assert.equal(res1.nativeCell.col, 5000);
  assert.equal(res1.nativeCell.row, 3000);
  assert.equal(res1.nativeCell.epsg, 'EPSG:31984');
  // Prova que NÃO retornou 99.0 m da grade reduzida em memória!
  assert.ok(res1.elevationMeters !== null && Math.abs(res1.elevationMeters - 12.347) < 0.005);
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0], [5000, 3000, 5001, 3001]);

  // Segunda consulta na mesma célula deve vir do cache (sem nova leitura I/O)
  const res2 = await sampleLocalMdtNativeCell(ds, lng, lat);
  assert.equal(res2.elevationMeters, res1.elevationMeters);
  assert.equal(reads.length, 1);
});

test('queryCentralElevationPoint identifica MDT Local — SQL_mnt_clip.tif, 1 m, sem presumir EGM96', async () => {
  const {ds} = makeVirtualPmvDataset();
  const [lng, lat] = proj4('EPSG:31984', 'EPSG:4326', [MIN_E + 2500.2, MAX_N - 4000.2]);

  const sample = await queryCentralElevationPoint(lng, lat, {
    activeMdtDataset: ds,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    fetchFn: makeMockTerrariumFetch(42.0),
  });

  assert.equal(sample.status, 'ok');
  assert.equal(sample.coverageStatus, 'covered');
  assert.equal(sample.source, 'MDT Local — SQL_mnt_clip.tif');
  assert.equal(sample.resolutionMeters, 1);
  assert.equal(sample.samplingMode, 'native-geotiff');
  assert.equal(sample.isFallbackSource, false);
  assert.equal(sample.canFallbackToGlobal, false);
  assert.equal(sample.verticalDatumDeclared, false);
  assert.match(sample.verticalDatum ?? '', /não presumido como EGM96/i);
  // Diferente do valor global (42.0 m)
  assert.ok(sample.elevationMeters !== null && Math.abs(sample.elevationMeters - 42.0) > 10);
});

test('NoData e ponto fora da cobertura NÃO fazem substituição silenciosa pelo AWS Terrarium', async () => {
  const {ds} = makeVirtualPmvDataset();
  const mockFetch = makeMockTerrariumFetch(31.5);

  // 1. Pixel NoData (col 120, row 120)
  const [ndLng, ndLat] = proj4('EPSG:31984', 'EPSG:4326', [MIN_E + 120.5, MAX_N - 120.5]);
  const ndSample = await queryCentralElevationPoint(ndLng, ndLat, {
    activeMdtDataset: ds,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    fetchFn: mockFetch,
  });
  assert.equal(ndSample.elevationMeters, null);
  assert.equal(ndSample.coverageStatus, 'nodata');
  assert.equal(ndSample.canFallbackToGlobal, true);
  assert.equal(ndSample.source, 'MDT Local — SQL_mnt_clip.tif');
  assert.match(ndSample.error ?? '', /NoData/i);

  // 2. Ponto fora da extensão
  const [outLng, outLat] = proj4('EPSG:31984', 'EPSG:4326', [MAX_E + 2500, MAX_N + 2500]);
  const outSample = await queryCentralElevationPoint(outLng, outLat, {
    activeMdtDataset: ds,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    fetchFn: mockFetch,
  });
  assert.equal(outSample.elevationMeters, null);
  assert.equal(outSample.coverageStatus, 'outside-coverage');
  assert.equal(outSample.canFallbackToGlobal, true);
  assert.match(outSample.error ?? '', /fora da cobertura/i);

  // 3. Fallback explícito para DEM global deve avisar sobre alternativa e datum vertical
  const fbSample = await queryCentralElevationPoint(outLng, outLat, {
    activeMdtDataset: ds,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    forceGlobalFallback: true,
    fetchFn: mockFetch,
  });
  assert.equal(fbSample.isFallbackSource, true);
  assert.equal(fbSample.samplingMode, 'global-dem-tile');
  assert.equal(fbSample.activeSourceName, 'MDT Local — SQL_mnt_clip.tif');
  assert.match(fbSample.datumWarning ?? '', /EGM96/i);
  // Em resolução ~28 m (>= 15 m), o DEM global arredonda honestamente 31.5 m -> 32 m
  assert.ok(fbSample.elevationMeters !== null && Math.abs(fbSample.elevationMeters - 31.5) <= 0.6);
});

test('troca de fonte ativa, perfil topográfico e LOS usam o MDT local quando registrado no gerenciador central', async () => {
  const {ds} = makeVirtualPmvDataset();
  registerLocalMdtDataset(ds);
  setActiveLocalMdtId(ds.id);

  try {
    const layers: LocalMdtLayerConfig[] = [
      {
        id: ds.id,
        metadata: ds.metadata,
        visible: true,
        opacity: 0.7,
        palette: 'hypsometric',
        useAsTerrain3d: true,
      },
    ];
    const activeDesc = resolveActiveElevationSource(layers, DEFAULT_TERRAIN_SETTINGS);
    assert.equal(activeDesc.kind, 'local-mdt');
    assert.equal(activeDesc.name, 'MDT Local — SQL_mnt_clip.tif');
    assert.equal(activeDesc.effectiveResolutionMeters, 1);
    assert.equal(activeDesc.nativeReadAvailable, true);

    const p1 = proj4('EPSG:31984', 'EPSG:4326', [MIN_E + 2000, MAX_N - 2000]) as [number, number];
    const p2 = proj4('EPSG:31984', 'EPSG:4326', [MIN_E + 2100, MAX_N - 2000]) as [number, number];

    const batch = await queryCentralElevationBatch([p1, p2], {
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    });
    assert.equal(batch.validCount, 2);
    assert.equal(batch.effectiveResolutionMeters, 1);
    assert.match(batch.source?.name ?? '', /SQL_mnt_clip\.tif/);

    const profile = await generateTopographicProfile({
      coordinates: [p1, p2],
      sampleIntervalMeters: 25,
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    });
    assert.equal(profile.elevationStatus, 'ok');
    assert.match(profile.source.name, /SQL_mnt_clip\.tif/);
    assert.equal(profile.effectiveResolutionMeters, 1);

    const los = await computeLineOfSight({
      params: {
        observer: p1,
        target: p2,
        observerHeightM: 2,
        targetHeightM: 2,
        maxDistanceMeters: 500,
        samplingIntervalMeters: 25,
        earthCurvatureAndRefraction: true,
        refractionCoefficient: 0.13,
        clearanceToleranceMeters: 0.1,
      },
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    });
    assert.match(los.demSource.name, /SQL_mnt_clip\.tif/);
    assert.equal(los.effectiveResolutionMeters, 1);

    // Desativar MDT local volta imediatamente para o DEM global
    const globalDesc = resolveActiveElevationSource(
      [{...layers[0], useAsTerrain3d: false}],
      DEFAULT_TERRAIN_SETTINGS,
    );
    assert.equal(globalDesc.kind, 'global-dem');
  } finally {
    setActiveLocalMdtId(null);
    unregisterLocalMdtDataset(ds.id);
  }
});
