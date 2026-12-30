import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {
  ByteBudgetLruCache,
  beginPerfTask,
  getPerfTelemetrySnapshot,
  recordMdtLoadDurationMs,
  recordMeshGenDurationMs,
  recordRenderedGeometryStats,
  recordViewUpdateDurationMs,
  resetPerfTelemetry,
  type LruCacheStats,
} from '../perfCacheManager';
import {
  createSyntheticLocalMdtDataset,
  disposeLocalMdtNativeHandle,
  renderLocalMdtTileRgba,
  renderLocalMdtTileTerrarium,
  sampleLocalMdtNativeBatch,
  type NativeRasterWindow,
} from '../localMdtRaster';
import {sirgasUtm24SToWgs84} from '../crs';
import {Diagnostics3DPanel} from '../../components/Diagnostics3DPanel';
import {buildDiagnostic3DSnapshot} from '../render3dAudit';
import type {Terrain3DSettings} from '../../types/geoarch';

test('1. ByteBudgetLruCache aplica LRU real por limite de entradas, orçamento em bytes e prefixo', () => {
  const cache = new ByteBudgetLruCache<string>('teste', 3, 100);
  cache.set('ds1|a', 'A', 40);
  cache.set('ds1|b', 'B', 40);
  // Acessar 'ds1|a' torna-o mais recente que 'ds1|b'
  assert.equal(cache.get('ds1|a'), 'A');
  cache.set('ds2|c', 'C', 40); // total seria 120 > 100 -> despeja 'ds1|b' (LRU)
  assert.equal(cache.has('ds1|b'), false);
  assert.equal(cache.has('ds1|a'), true);
  assert.equal(cache.has('ds2|c'), true);
  assert.equal(cache.currentBytes, 80);

  // Item maior que o orçamento total é rejeitado sem poluir cache
  cache.set('ds2|huge', 'HUGE', 150);
  assert.equal(cache.has('ds2|huge'), false);

  // Remoção por prefixo libera apenas o dataset desejado
  const removed = cache.deleteByPrefix('ds1|');
  assert.equal(removed, 1);
  assert.equal(cache.currentBytes, 40);
  assert.equal(cache.has('ds2|c'), true);

  const stats: LruCacheStats = cache.getStats();
  assert.equal(stats.hits, 1);
  assert.ok(stats.evictions >= 2);
});

test('2. sampleLocalMdtNativeBatch reutiliza cache LRU de janelas nativas e células sem alterar valores', async () => {
  const W = 20;
  const H = 20;
  const rawGrid = new Float32Array(W * H);
  for (let r = 0; r < H; r += 1) {
    for (let c = 0; c < W; c += 1) {
      rawGrid[r * W + c] = r === 5 && c === 5 ? -9999 : 10 + r * 0.5 + c * 0.25;
    }
  }

  let readCalls = 0;
  const dataset = createSyntheticLocalMdtDataset({
    id: 'mdt-lru-test',
    fileName: 'SQL_mnt_clip_mock.tif',
    width: W,
    height: H,
    bboxSource: [363400, 7753100, 363420, 7753120],
    projCrs: 'EPSG:31984',
    values: rawGrid,
    noDataValue: -9999,
  });

  dataset.nativeSource = {
    image: {
      getWidth: () => W,
      getHeight: () => H,
      getBoundingBox: () => [363400, 7753100, 363420, 7753120],
      getGDALNoData: () => -9999,
      async readRasters(opts) {
        readCalls += 1;
        const [c0, r0, c1, r1] = opts.window ?? [0, 0, W, H];
        const ww = c1 - c0;
        const wh = r1 - r0;
        const out = new Float32Array(ww * wh);
        for (let dy = 0; dy < wh; dy += 1) {
          for (let dx = 0; dx < ww; dx += 1) {
            out[dy * ww + dx] = rawGrid[(r0 + dy) * W + (c0 + dx)];
          }
        }
        return [out];
      },
    },
    cache: new Map<string, number | null>(),
    maxCacheEntries: 128,
    windowCache: new ByteBudgetLruCache<NativeRasterWindow>('win-test', 8, 1024 * 1024),
  };

  const pts: Array<[number, number]> = [
    sirgasUtm24SToWgs84(363402.5, 7753117.5),
    sirgasUtm24SToWgs84(363405.5, 7753114.5), // NoData (c=5, r=5)
    sirgasUtm24SToWgs84(363410.5, 7753110.5),
  ];

  const first = await sampleLocalMdtNativeBatch(dataset, pts);
  assert.equal(readCalls, 1);
  assert.equal(first.validCount, 2);
  assert.equal(first.noDataCount, 1);
  assert.equal(first.elevations[1], null);

  // Segunda chamada sobre os mesmos pontos: 0 novas leituras de disco, resultados idênticos
  const second = await sampleLocalMdtNativeBatch(dataset, pts);
  assert.equal(readCalls, 1);
  assert.deepEqual(second.elevations, first.elevations);

  // Limpa cache de células, mantendo windowCache -> reutiliza janela nativa sem ler do disco
  dataset.nativeSource.cache.clear();
  const third = await sampleLocalMdtNativeBatch(dataset, pts);
  assert.equal(readCalls, 1);
  assert.deepEqual(third.elevations, first.elevations);
  assert.equal(dataset.nativeSource.windowCache?.getStats().hits, 1);

  // Liberação de recursos limpa cache, windowCache e handle
  disposeLocalMdtNativeHandle(dataset);
  assert.equal(dataset.nativeSource, undefined);
});

test('3. Cancelamento de tarefa nativa atualiza contadores de telemetria sem vazar activeTasks', async () => {
  resetPerfTelemetry();
  const dataset = createSyntheticLocalMdtDataset({
    id: 'mdt-cancel-test',
    width: 10,
    height: 10,
    bboxSource: [363400, 7753100, 363410, 7753110],
    projCrs: 'EPSG:31984',
    values: new Float32Array(100).fill(15),
  });
  dataset.nativeSource = {
    image: {
      getWidth: () => 10,
      getHeight: () => 10,
      getBoundingBox: () => [363400, 7753100, 363410, 7753110],
      getGDALNoData: () => -9999,
      async readRasters() {
        return [new Float32Array(100).fill(15)];
      },
    },
    cache: new Map(),
    maxCacheEntries: 64,
  };

  const endManual = beginPerfTask();
  assert.equal(getPerfTelemetrySnapshot().activeTasks, 1);
  endManual();
  assert.equal(getPerfTelemetrySnapshot().activeTasks, 0);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    sampleLocalMdtNativeBatch(dataset, [sirgasUtm24SToWgs84(363405, 7753105)], {
      signal: ac.signal,
    }),
  );
  const snap = getPerfTelemetrySnapshot();
  assert.equal(snap.activeTasks, 0);
  assert.ok(snap.cancelledTasks >= 1);
});

test('4. Tiles Terrarium e RGBA otimizados preservam codificação exata e NoData transparente', () => {
  const W = 64;
  const H = 64;
  const values = new Float32Array(W * H);
  for (let i = 0; i < values.length; i += 1) {
    values[i] = i % 17 === 0 ? -9999 : 25.5;
  }
  const ds = createSyntheticLocalMdtDataset({
    id: 'mdt-tile-bench',
    width: W,
    height: H,
    bboxSource: [363000, 7752500, 364000, 7753500],
    projCrs: 'EPSG:31984',
    values,
    noDataValue: -9999,
  });

  // Descobre tile que intercepta o centro do dataset em z=15
  const [lng, lat] = sirgasUtm24SToWgs84(363500, 7753000);
  const z = 15;
  const n = 2 ** z;
  const tx = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const ty = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  );

  const t0 = performance.now();
  const terr = renderLocalMdtTileTerrarium(ds, z, tx, ty, 256);
  const rgba = renderLocalMdtTileRgba(ds, z, tx, ty, 'hypsometric', 256);
  const elapsedMs = performance.now() - t0;

  assert.equal(terr.hasValidPixels, true);
  assert.ok(rgba !== null);
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs < 5000);

  // Verifica que ao menos um pixel válido decodifica para ~25.5 m
  let foundValid = false;
  for (let i = 0; i < 256 * 256 * 4; i += 4) {
    if (rgba[i + 3] === 255) {
      const dec = terr.rgba[i] * 256 + terr.rgba[i + 1] + terr.rgba[i + 2] / 256 - 32768;
      if (Math.abs(dec - 25.5) < 0.05) {
        foundValid = true;
        break;
      }
    }
  }
  assert.equal(foundValid, true);
});

test('5. Painel Desempenho e Memória fica recolhido por padrão e exibe valores reais ou Indisponível', () => {
  resetPerfTelemetry();
  const settings: Terrain3DSettings = {
    enabled: false,
    exaggeration: 1,
    hillshadeEnabled: false,
    hillshadeExaggeration: 0.7,
    priorityMode: 'municipal-first',
    activeOpenSourceId: 'aws-terrarium',
    municipalMdtAvailable: false,
    municipalMdtUrl: '',
    municipalMdtEncoding: 'terrarium',
    customDemUrl: '',
    customDemEncoding: 'terrarium',
    explodedTerrainVisible: false,
    explodedTerrainOffsetY: 0,
    explodedTerrainExaggeration: 1,
  };
  const diag = buildDiagnostic3DSnapshot({
    viewMode: '3D',
    terrainSettings: settings,
    activeDemSource: null,
    terrainDiagnostics: null,
    preferredLocalMdtLayer: null,
    hasNativeMdtHandle: false,
    buildableEnvelopeResult: null,
    buildableEnvelopeVisible: false,
    envelopeGroundElevationM: 0,
    lotMeanMdtElevationM: null,
    platformCutFillResult: null,
    slopeModelResult: null,
  });

  // Fechado por padrão -> não renderiza body de desempenho
  const closedHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {snapshot: diag, defaultOpen: true, defaultPerfOpen: false}),
  );
  assert.ok(closedHtml.includes('Desempenho e Memória'));
  assert.equal(closedHtml.includes('diagnostics-perf-body'), false);

  // Aberto sem métricas -> exibe Indisponível (nunca valores fictícios)
  const emptyOpenHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {snapshot: diag, defaultOpen: true, defaultPerfOpen: true}),
  );
  assert.ok(emptyOpenHtml.includes('diagnostics-perf-body'));
  assert.ok(emptyOpenHtml.includes('Indisponível'));
  assert.equal(emptyOpenHtml.includes('NaN'), false);

  // Com métricas reais registradas
  recordMdtLoadDurationMs(1245.6);
  recordMeshGenDurationMs(82.4);
  recordViewUpdateDurationMs(6.2);
  recordRenderedGeometryStats(12000, 4000);
  const populatedHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {snapshot: diag, defaultOpen: true, defaultPerfOpen: true}),
  );
  assert.ok(populatedHtml.includes('1.245,6 ms'));
  assert.ok(populatedHtml.includes('82,4 ms'));
  assert.ok(populatedHtml.includes('6,2 ms'));
  assert.ok(populatedHtml.includes('12.000 / 4.000'));
});
