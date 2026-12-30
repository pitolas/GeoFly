import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {Feature, Polygon} from 'geojson';
import type {ParcelCapacityResult} from '../../types/geoarch';
import {
  createSyntheticLocalMdtDataset,
  type LocalMdtRuntimeDataset,
} from '../localMdtRaster';
import {
  buildPlatformCutFillGrid,
  clearPlatformCutFillCache,
  evaluatePlatformCutFill,
} from '../platformCutFill';
import {
  DEFAULT_SLOPE_LAYER_VISIBILITY,
  DEFAULT_SLOPE_MODEL_PARAMS,
  SLOPE_SAFETY_DISCLAIMER,
  buildSlopeCsvText,
  buildSlopeGeoJson,
  buildSlopeJsonPayload,
  buildSlopeThreeGroup,
  buildTechnicalSectionCsv,
  buildTechnicalSectionGeoJson,
  buildTechnicalSectionSvg,
  clearSlopeModelingCache,
  computeSlopeModel,
  computeSlopeTechnicalSection,
  createSlopeScenarioSnapshot,
  exportSlopeGlb,
} from '../slopeModeling';
import {SlopeAndSectionsSection} from '../../components/SlopeAndSectionsSection';

// Polyfill mínimo de FileReader para Node.js (necessário para GLTFExporter binário)
if (typeof globalThis.FileReader === 'undefined') {
  class NodeFileReader {
    result: ArrayBuffer | string | null = null;
    onload: ((ev: unknown) => void) | null = null;
    onloadend: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onload?.({target: this});
          this.onloadend?.({target: this});
        })
        .catch((err) => this.onerror?.(err));
    }
    readAsDataURL(blob: Blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          this.onload?.({target: this});
          this.onloadend?.({target: this});
        })
        .catch((err) => this.onerror?.(err));
    }
  }
  (globalThis as unknown as {FileReader: unknown}).FileReader = NodeFileReader;
}

const ORIGIN_E = 360000;
const ORIGIN_N = 7750000;
const ORIG_W = 17000;
const ORIG_H = 12000;
const NO_DATA = -9999;

function utmToWgs(e: number, n: number): [number, number] {
  return proj4('EPSG:31984', 'EPSG:4326', [e, n]) as [number, number];
}

function makeUtmBox(
  e0: number,
  n0: number,
  e1: number,
  n1: number,
  holeUtm?: [number, number][],
): Feature<Polygon> {
  const outer: [number, number][] = [
    [e0, n0],
    [e1, n0],
    [e1, n1],
    [e0, n1],
    [e0, n0],
  ].map(([e, n]) => utmToWgs(e, n));
  if (holeUtm) {
    const hole = holeUtm.map(([e, n]) => utmToWgs(e, n));
    return turf.polygon([outer, hole]);
  }
  return turf.polygon([outer]);
}

function makeUtmPoly(ringUtm: [number, number][]): Feature<Polygon> {
  const closed = [...ringUtm, ringUtm[0]];
  return turf.polygon([closed.map(([e, n]) => utmToWgs(e, n))]);
}

function createVirtualMdt(
  id: string,
  valueAtUtm: (easting: number, northing: number) => number,
  opts?: {noDataValue?: number | null},
): LocalMdtRuntimeDataset {
  const noDataValue = opts?.noDataValue === undefined ? NO_DATA : opts.noDataValue;
  const preview = new Float32Array(16 * 16).fill(10);
  const ds = createSyntheticLocalMdtDataset({
    id,
    fileName: 'SQL_mnt_clip.tif',
    width: 16,
    height: 16,
    bboxSource: [ORIGIN_E, ORIGIN_N, ORIGIN_E + ORIG_W, ORIGIN_N + ORIG_H],
    projCrs: 'EPSG:31984',
    values: preview,
    noDataValue,
  });
  ds.metadata.originalWidth = ORIG_W;
  ds.metadata.originalHeight = ORIG_H;
  ds.metadata.resolutionX = 1;
  ds.metadata.resolutionY = 1;
  ds.metadata.downsampledForMemory = true;
  ds.metadata.verticalDatumDeclared = false;
  ds.metadata.verticalDatum = 'Não informado no GeoTIFF (não presumido como EGM96)';

  ds.nativeSource = {
    image: {
      getWidth: () => ORIG_W,
      getHeight: () => ORIG_H,
      getBoundingBox: () => [ORIGIN_E, ORIGIN_N, ORIGIN_E + ORIG_W, ORIGIN_N + ORIG_H],
      getGDALNoData: () => noDataValue,
      readRasters: async (readOpts) => {
        const [c0, r0, c1, r1] = readOpts.window ?? [0, 0, ORIG_W, ORIG_H];
        const winW = c1 - c0;
        const winH = r1 - r0;
        const arr = new Float32Array(winW * winH);
        const rMaxY = ORIGIN_N + ORIG_H;
        for (let dy = 0; dy < winH; dy++) {
          const n = rMaxY - (r0 + dy + 0.5);
          for (let dx = 0; dx < winW; dx++) {
            const e = ORIGIN_E + (c0 + dx + 0.5);
            arr[dy * winW + dx] = valueAtUtm(e, n);
          }
        }
        return [arr];
      },
    },
    cache: new Map(),
    maxCacheEntries: 4096,
  };
  return ds;
}

async function buildPlatformAndEvaluate(params: {
  dataset: LocalMdtRuntimeDataset;
  platformFeature: Feature<Polygon>;
  lotId: string;
  cadastralCode: string;
  elevationM: number;
  domainKind?: 'whole-lot' | 'adjusted-to-tp' | 'raw-setbacks' | 'custom-polygon';
}) {
  const grid = await buildPlatformCutFillGrid({
    dataset: params.dataset,
    domainKind: params.domainKind ?? 'adjusted-to-tp',
    domainFeature: params.platformFeature,
    integrationMethod: 'exact-cell-polygon',
  });
  const result = evaluatePlatformCutFill({
    grid,
    lotId: params.lotId,
    cadastralCode: params.cadastralCode,
    elevationMode: 'manual',
    manualElevationM: params.elevationM,
    buildingHeightM: 15,
    geotechParams: {
      bulkingFactor: null,
      compactionFactor: null,
      lossPct: null,
      borrowMaterialM3: null,
    },
  });
  return {grid, result};
}

function makeLot03030180143(): {lot: ParcelCapacityResult; poly: Feature<Polygon>; side: number} {
  const side = Math.sqrt(9938.2);
  const poly = makeUtmBox(ORIGIN_E + 500, ORIGIN_N + 500, ORIGIN_E + 500 + side, ORIGIN_N + 500 + side);
  const area = turf.area(poly);
  const bbox = turf.bbox(poly) as [number, number, number, number];
  const lot: ParcelCapacityResult = {
    lotId: 'LOT-03030180143',
    objectId: 143,
    cadastralCode: '03.03.018.0143',
    officialAreaM2: 9938.2,
    geometricAreaM2: area,
    effectiveAreaM2: 9938.2,
    areaDivergencePct: 0,
    neighborhoodId: '1',
    neighborhoodName: 'Vitória',
    crossesNeighborhoodBoundary: false,
    blockId: '18',
    blockCode: '018',
    zonePortions: [
      {
        zoneCode: 'ZOP 4',
        zoneName: 'ZOP 4',
        effectiveAreaM2: 9938.2,
        percentOfLot: 100,
        caBasic: null,
        caMax: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceStatus: 'pending',
        notes: null,
      },
    ],
    zoneCodesSummary: 'ZOP 4',
    dominantZoneCode: 'ZOP 4',
    hasMultipleZones: false,
    uncoveredZoneAreaM2: 0,
    hasZoneOverlap: false,
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    builtAreaSource: 'unavailable',
    potentialRemainingM2: null,
    status: 'missing-params',
    issues: [],
    centroid: turf.centroid(poly).geometry.coordinates as [number, number],
    bbox,
    geometry: poly,
  } as unknown as ParcelCapacityResult;
  return {lot, poly, side};
}

test('1. Terreno plano coincidente com a plataforma produz volume e taludes nulos', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-flat', () => 12.0);
  const lot = makeUtmBox(ORIGIN_E + 200, ORIGIN_N + 200, ORIGIN_E + 260, ORIGIN_N + 260);
  const plat = makeUtmBox(ORIGIN_E + 215, ORIGIN_N + 215, ORIGIN_E + 245, ORIGIN_N + 245);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'flat',
    cadastralCode: 'FLAT-1',
    elevationM: 12.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  assert.ok(slopeRes.volumes.slopeCutM3 < 1e-2, `esperado corte adicional ~0, obtido ${slopeRes.volumes.slopeCutM3}`);
  assert.ok(slopeRes.volumes.slopeFillM3 < 1e-2, `esperado aterro adicional ~0, obtido ${slopeRes.volumes.slopeFillM3}`);
  assert.equal(slopeRes.volumes.totalCutM3, slopeRes.volumes.platformCutM3);
  assert.equal(slopeRes.volumes.totalFillM3, slopeRes.volumes.platformFillM3);
  assert.equal(slopeRes.cadastre.exceedsLotBoundary, false);
});

test('2. Terreno inclinado gera taludes de corte a montante e aterro a jusante', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  // z = 10 + 0.1 * (E - ORIGIN_E - 200) -> plano subindo para Leste
  const baseE = ORIGIN_E + 200;
  const ds = createVirtualMdt('slope-ramp', (e) => 10 + 0.1 * (e - baseE));
  const lot = makeUtmBox(baseE, ORIGIN_N + 200, baseE + 80, ORIGIN_N + 280);
  const plat = makeUtmBox(baseE + 25, ORIGIN_N + 225, baseE + 55, ORIGIN_N + 255);
  // No centro da plataforma (E=baseE+40), cota natural = 14 m
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'ramp',
    cadastralCode: 'RAMP-1',
    elevationM: 14.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, cutSlopeHPerV: 1.0, fillSlopeHPerV: 1.5, maxSearchDistanceM: 35},
  });
  assert.ok(slopeRes.volumes.slopeCutM3 > 5, 'deve haver volume de talude de corte');
  assert.ok(slopeRes.volumes.slopeFillM3 > 5, 'deve haver volume de talude de aterro');
  assert.ok(slopeRes.volumes.slopeCutAreaM2 > 10, 'deve haver área de talude de corte');
  assert.ok(slopeRes.volumes.slopeFillAreaM2 > 10, 'deve haver área de talude de aterro');
  assert.ok(slopeRes.meshes.cutSlopes.indices.length > 0, 'malha 3D de corte deve ter triângulos');
  assert.ok(slopeRes.meshes.fillSlopes.indices.length > 0, 'malha 3D de aterro deve ter triângulos');
  assert.equal(slopeRes.isNativeResolution, true);
  assert.equal(slopeRes.crs, 'EPSG:31984');
});

test('3. Cenário somente corte gera taludes exclusivamente de corte', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-cut-only', () => 20.0);
  const lot = makeUtmBox(ORIGIN_E + 300, ORIGIN_N + 300, ORIGIN_E + 360, ORIGIN_N + 360);
  const plat = makeUtmBox(ORIGIN_E + 315, ORIGIN_N + 315, ORIGIN_E + 345, ORIGIN_N + 345);
  // Plataforma 4 m abaixo do terreno natural (16 m vs 20 m) -> corte puro
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'cut-only',
    cadastralCode: 'CUT-1',
    elevationM: 16.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, cutSlopeHPerV: 1.0, fillSlopeHPerV: 1.5, maxSearchDistanceM: 25},
  });
  assert.ok(slopeRes.volumes.slopeCutM3 > 50);
  assert.equal(slopeRes.volumes.slopeFillM3, 0);
  // Com Δz = 4 m e talude 1:1 H:V, o afastamento horizontal até o daylight é ~4 m
  assert.ok(Math.abs(slopeRes.maxCutRunM - 4.0) < 1.2, `alcance de corte esperado ~4 m, obtido ${slopeRes.maxCutRunM}`);
});

test('4. Cenário somente aterro gera taludes exclusivamente de aterro', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-fill-only', () => 10.0);
  const lot = makeUtmBox(ORIGIN_E + 400, ORIGIN_N + 400, ORIGIN_E + 460, ORIGIN_N + 460);
  const plat = makeUtmBox(ORIGIN_E + 415, ORIGIN_N + 415, ORIGIN_E + 445, ORIGIN_N + 445);
  // Plataforma 4 m acima do terreno natural (14 m vs 10 m) -> aterro puro
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'fill-only',
    cadastralCode: 'FILL-1',
    elevationM: 14.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, cutSlopeHPerV: 1.0, fillSlopeHPerV: 1.5, maxSearchDistanceM: 25},
  });
  assert.ok(slopeRes.volumes.slopeFillM3 > 50);
  assert.equal(slopeRes.volumes.slopeCutM3, 0);
  // Com Δz = 4 m e talude 1,5:1 H:V, alcance horizontal esperado ~6 m
  assert.ok(Math.abs(slopeRes.maxFillRunM - 6.0) < 1.5, `alcance de aterro esperado ~6 m, obtido ${slopeRes.maxFillRunM}`);
});

test('5. Polígono côncavo (em L) e com furo são processados sem erro', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-lshape', () => 10.0);
  const e0 = ORIGIN_E + 700;
  const n0 = ORIGIN_N + 700;
  const lLot = makeUtmPoly([
    [e0, n0],
    [e0 + 60, n0],
    [e0 + 60, n0 + 25],
    [e0 + 25, n0 + 25],
    [e0 + 25, n0 + 60],
    [e0, n0 + 60],
  ]);
  const holeUtm: [number, number][] = [
    [e0 + 10, n0 + 10],
    [e0 + 10, n0 + 18],
    [e0 + 18, n0 + 18],
    [e0 + 18, n0 + 10],
    [e0 + 10, n0 + 10],
  ];
  const platWithHole = makeUtmBox(e0 + 5, n0 + 5, e0 + 22, n0 + 22, holeUtm);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: platWithHole,
    lotId: 'lshape',
    cadastralCode: 'L-1',
    elevationM: 12.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: platWithHole,
    lotFeature: lLot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, fillSlopeHPerV: 1.5, maxSearchDistanceM: 20},
  });
  assert.ok(slopeRes.volumes.slopeFillM3 > 10);
  assert.ok(slopeRes.meshes.fillSlopes.indices.length > 0);
});

test('6. Interferência talude × divisa cadastral detecta excedente fora do lote', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-exceed', () => 10.0);
  const e0 = ORIGIN_E + 900;
  const n0 = ORIGIN_N + 900;
  // Lote com apenas 1 m de folga em relação à plataforma, mas talude precisa de 6 m (4 m × 1,5)
  const lot = makeUtmBox(e0, n0, e0 + 22, n0 + 22);
  const plat = makeUtmBox(e0 + 1, n0 + 1, e0 + 21, n0 + 21);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'exceed',
    cadastralCode: 'EXC-1',
    elevationM: 14.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, fillSlopeHPerV: 1.5, maxSearchDistanceM: 20},
  });
  assert.equal(slopeRes.cadastre.exceedsLotBoundary, true);
  assert.ok(slopeRes.cadastre.outsideLotAreaM2 > 100, `esperado excedente > 100 m², obtido ${slopeRes.cadastre.outsideLotAreaM2}`);
  assert.ok(slopeRes.cadastre.insideLotAreaM2 > 10);
  assert.ok(slopeRes.cadastre.maxExceedanceDistM > 3.5);
  assert.ok(slopeRes.cadastre.affectedBoundaryCount > 0);
  assert.ok(slopeRes.mapGeoJson.exceedancePolygons.features.length > 0);
});

test('7. Regiões NoData são excluídas sem interpolação nem atribuição de cota zero', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const e0 = ORIGIN_E + 1100;
  const n0 = ORIGIN_N + 1100;
  // Faixa a Leste da plataforma preenchida com NoData
  const ds = createVirtualMdt('slope-nodata', (e) => (e > e0 + 35 ? NO_DATA : 10.0));
  const lot = makeUtmBox(e0, n0, e0 + 60, n0 + 60);
  const plat = makeUtmBox(e0 + 15, n0 + 15, e0 + 35, n0 + 35);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'nodata',
    cadastralCode: 'ND-1',
    elevationM: 13.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, fillSlopeHPerV: 1.5, maxSearchDistanceM: 20},
  });
  assert.ok(slopeRes.cadastre.noDataAreaM2 > 0, 'deve contabilizar área afetada por NoData');
  assert.ok(slopeRes.warnings.some((w) => w.toLowerCase().includes('nodata')));
});

test('8. Alteração da inclinação H:V modifica alcance e volume adicional dos taludes', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-ratio', () => 10.0);
  const e0 = ORIGIN_E + 1300;
  const n0 = ORIGIN_N + 1300;
  const lot = makeUtmBox(e0, n0, e0 + 80, n0 + 80);
  const plat = makeUtmBox(e0 + 25, n0 + 25, e0 + 55, n0 + 55);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'ratio',
    cadastralCode: 'RAT-1',
    elevationM: 13.0,
  });
  const steep = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, fillSlopeHPerV: 1.0, maxSearchDistanceM: 25},
  });
  const gentle = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, fillSlopeHPerV: 2.5, maxSearchDistanceM: 25},
  });
  assert.ok(gentle.maxFillRunM > steep.maxFillRunM * 1.8, 'talude 2,5:1 deve ter alcance muito maior que 1:1');
  assert.ok(gentle.volumes.slopeFillM3 > steep.volumes.slopeFillM3 * 1.8, 'talude 2,5:1 deve ter volume adicional muito maior que 1:1');
});

test('9. Precisão analítica da linha de encontro (daylight) em plano inclinado', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  // Terreno: z_mdt(E) = 10 + 0.2 * (E - baseE).
  // Plataforma com aresta leste em E_edge = baseE + 20, z_plat = 14 (z_mdt(E_edge) = 14).
  // Se z_plat = 18: em E_edge, delta = 18 - 14 = 4 m (aterro).
  // Talude de aterro 1.5:1 desce a -1/1.5 m/m. Terreno sobe a +0.2 m/m.
  // Encontro exato: 18 - d/1.5 = 14 + 0.2*d => 4 = d*(1/1.5 + 0.2) = d*(0.8666667) => d* = 4.61538 m.
  const baseE = ORIGIN_E + 1500;
  const ds = createVirtualMdt('slope-daylight', (e) => 10 + 0.2 * (e - baseE));
  const lot = makeUtmBox(baseE, ORIGIN_N + 1500, baseE + 60, ORIGIN_N + 1540);
  const plat = makeUtmBox(baseE + 10, ORIGIN_N + 1510, baseE + 20, ORIGIN_N + 1530);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'daylight',
    cadastralCode: 'DL-1',
    elevationM: 18.0,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: {
      cutSlopeHPerV: 1.0,
      fillSlopeHPerV: 1.5,
      maxSearchDistanceM: 30,
      tolerancePreset: 'fine',
      isIllustrativeDefault: false,
    },
  });
  const expectedD = 4 / (1 / 1.5 + 0.2); // 4.615 m
  const eastEdgeStations = slopeRes.stations.filter(
    (s) => s.type === 'fill' && s.runDistM !== null && s.runDistM > 4.0 && s.runDistM < 5.3,
  );
  assert.ok(eastEdgeStations.length > 0, 'deve encontrar estações de encontro (daylight) na borda leste');
  const minErr = Math.min(...eastEdgeStations.map((s) => Math.abs((s.runDistM ?? 0) - expectedD)));
  assert.ok(minErr < 0.35, `erro analítico do daylight esperado < 0,35 m, obtido ${minErr.toFixed(3)} m`);
});

test('10. Conservação volumétrica e ausência de dupla contagem entre plataforma e taludes', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const baseE = ORIGIN_E + 1700;
  const ds = createVirtualMdt('slope-conservation', (e) => 10 + 0.12 * (e - baseE));
  const lot = makeUtmBox(baseE, ORIGIN_N + 1700, baseE + 70, ORIGIN_N + 1770);
  const plat = makeUtmBox(baseE + 20, ORIGIN_N + 1720, baseE + 50, ORIGIN_N + 1750);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'cons',
    cadastralCode: 'CON-1',
    elevationM: 14.5,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  assert.ok(
    Math.abs(slopeRes.volumes.totalCutM3 - (slopeRes.volumes.platformCutM3 + slopeRes.volumes.slopeCutM3)) < 0.05,
    'totalCutM3 deve ser exatamente platformCutM3 + slopeCutM3 sem dupla contagem',
  );
  assert.ok(
    Math.abs(slopeRes.volumes.totalFillM3 - (slopeRes.volumes.platformFillM3 + slopeRes.volumes.slopeFillM3)) < 0.05,
    'totalFillM3 deve ser exatamente platformFillM3 + slopeFillM3 sem dupla contagem',
  );
  assert.ok(
    Math.abs(slopeRes.volumes.totalGeometricBalanceM3 - (slopeRes.volumes.totalFillM3 - slopeRes.volumes.totalCutM3)) < 0.05,
    'balanço geométrico total deve ser aterro - corte (negativo = excedente de corte)',
  );
});

test('11. Seções técnicas (longitudinal, transversal, livre) atualizam ao alterar a cota da plataforma', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const baseE = ORIGIN_E + 1900;
  const ds = createVirtualMdt('slope-sections', (e) => 10 + 0.08 * (e - baseE));
  const lot = makeUtmBox(baseE, ORIGIN_N + 1900, baseE + 80, ORIGIN_N + 1960);
  const plat = makeUtmBox(baseE + 20, ORIGIN_N + 1915, baseE + 60, ORIGIN_N + 1945);

  const secLongLow = await computeSlopeTechnicalSection({
    dataset: ds,
    kind: 'longitudinal',
    platformFeature: plat,
    lotFeature: lot,
    platformElevationM: 11.0,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  const secLongHigh = await computeSlopeTechnicalSection({
    dataset: ds,
    kind: 'longitudinal',
    platformFeature: plat,
    lotFeature: lot,
    platformElevationM: 16.0,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  assert.ok(secLongLow.cutAreaM2 > secLongHigh.cutAreaM2, 'cota mais baixa deve gerar mais área de corte na seção');
  assert.ok(secLongHigh.fillAreaM2 > secLongLow.fillAreaM2, 'cota mais alta deve gerar mais área de aterro na seção');

  const secTrans = await computeSlopeTechnicalSection({
    dataset: ds,
    kind: 'transversal',
    platformFeature: plat,
    lotFeature: lot,
    platformElevationM: 13.5,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  assert.equal(secTrans.kind, 'transversal');
  assert.ok(secTrans.points.length > 20);

  const secFree = await computeSlopeTechnicalSection({
    dataset: ds,
    kind: 'free',
    lineCoordsWgs84: [utmToWgs(baseE + 5, ORIGIN_N + 1905), utmToWgs(baseE + 75, ORIGIN_N + 1955)],
    platformFeature: plat,
    lotFeature: lot,
    platformElevationM: 13.5,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  assert.equal(secFree.kind, 'free');
  assert.ok(secFree.crossings.length > 0);

  const svg = buildTechnicalSectionSvg(secLongHigh);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('Seção'));
  const csv = buildTechnicalSectionCsv(secLongHigh);
  assert.ok(csv.includes('distancia_h_m'));
  const gj = buildTechnicalSectionGeoJson(secLongHigh);
  assert.equal(gj.type, 'FeatureCollection');
  assert.ok(gj.features.length > 0);
});

test('12. Integridade da exportação 3D GLB (BufferGeometry real, sem InstancedMesh)', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const baseE = ORIGIN_E + 2100;
  const ds = createVirtualMdt('slope-glb', (e) => 10 + 0.1 * (e - baseE));
  const lot = makeUtmBox(baseE, ORIGIN_N + 2100, baseE + 70, ORIGIN_N + 2170);
  const plat = makeUtmBox(baseE + 20, ORIGIN_N + 2120, baseE + 50, ORIGIN_N + 2150);
  const {grid, result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'glb',
    cadastralCode: 'GLB-1',
    elevationM: 13.5,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: lot,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  const group = buildSlopeThreeGroup({
    result: slopeRes,
    platformGrid: grid,
    visibility: DEFAULT_SLOPE_LAYER_VISIBILITY,
  });
  let meshCount = 0;
  let instancedCount = 0;
  group.traverse((obj) => {
    if ((obj as {isInstancedMesh?: boolean}).isInstancedMesh) instancedCount++;
    if ((obj as {isMesh?: boolean}).isMesh) meshCount++;
  });
  assert.equal(instancedCount, 0, 'não deve usar InstancedMesh');
  assert.ok(meshCount >= 2, 'deve conter malhas trianguladas reais de corte/aterro/plataforma');

  const glb = await exportSlopeGlb({
    result: slopeRes,
    platformGrid: grid,
    visibility: DEFAULT_SLOPE_LAYER_VISIBILITY,
  });
  assert.ok(glb.byteLength > 100);
  const header = new Uint8Array(await glb.blob.slice(0, 4).arrayBuffer());
  assert.equal(String.fromCharCode(...header), 'glTF', 'cabeçalho GLB v2 inválido');
});

test('13. Cancelamento cooperativo via AbortSignal interrompe a execução', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('slope-abort', () => 12.0);
  const lot = makeUtmBox(ORIGIN_E + 2300, ORIGIN_N + 2300, ORIGIN_E + 2380, ORIGIN_N + 2380);
  const plat = makeUtmBox(ORIGIN_E + 2320, ORIGIN_N + 2320, ORIGIN_E + 2360, ORIGIN_N + 2360);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: 'abort',
    cadastralCode: 'ABT-1',
    elevationM: 14.0,
  });
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(
    () =>
      computeSlopeModel({
        dataset: ds,
        platformResult: platRes,
        platformFeature: plat,
        lotFeature: lot,
        slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
        signal: ctrl.signal,
      }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});

test('14. Caso integrado: lote cadastral 03.03.018.0143 (ZOP 4 — 9.938,2 m²), cenários e exportações', async () => {
  clearSlopeModelingCache();
  clearPlatformCutFillCache();
  const {lot, poly, side} = makeLot03030180143();
  const e0 = ORIGIN_E + 500;
  const n0 = ORIGIN_N + 500;
  // Relevo sintético inclinado sobre o lote de validação
  const ds = createVirtualMdt('slope-0143', (e, n) => 8 + 0.06 * (e - e0) + 0.03 * (n - n0));
  // Implantação recuada dentro do lote
  const plat = makeUtmBox(e0 + 10, n0 + 10, e0 + side - 10, n0 + side - 10);
  const {result: platRes} = await buildPlatformAndEvaluate({
    dataset: ds,
    platformFeature: plat,
    lotId: lot.lotId,
    cadastralCode: lot.cadastralCode!,
    elevationM: 12.5,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: plat,
    lotFeature: poly,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
  });
  assert.equal(slopeRes.cadastralCode, '03.03.018.0143');
  assert.equal(slopeRes.crs, 'EPSG:31984');
  assert.equal(slopeRes.disclaimer, SLOPE_SAFETY_DISCLAIMER);
  assert.equal(slopeRes.verticalDatumDeclared, false);
  assert.ok(slopeRes.volumes.totalCutM3 > 0);
  assert.ok(slopeRes.volumes.totalFillM3 > 0);

  const snap = createSlopeScenarioSnapshot(slopeRes, 'Cenário Base 0143');
  const jsonPayload = buildSlopeJsonPayload(slopeRes, [snap]);
  assert.equal(jsonPayload.schemaVersion, 'geovix-slope-modeling-v1');
  assert.equal(jsonPayload.disclaimer, SLOPE_SAFETY_DISCLAIMER);
  assert.equal(jsonPayload.scenarios.length, 1);

  const csv = buildSlopeCsvText(slopeRes);
  assert.ok(csv.includes('03.03.018.0143'));
  assert.ok(csv.includes('EPSG:31984'));

  const gj = buildSlopeGeoJson(slopeRes);
  assert.equal(gj.type, 'FeatureCollection');
  assert.ok(gj.features.length > 0);

  // Renderização SSR do componente exibindo aviso obrigatório
  const html = renderToStaticMarkup(
    React.createElement(SlopeAndSectionsSection, {
      hasPlatformResult: true,
      hasNativeHandle: true,
      params: DEFAULT_SLOPE_MODEL_PARAMS,
      onUpdateParams: () => {},
      loading: false,
      progress: null,
      error: null,
      result: slopeRes,
      layerVisibility: DEFAULT_SLOPE_LAYER_VISIBILITY,
      onUpdateLayerVisibility: () => {},
      activeSection: null,
      pickingFreeSection: false,
      scenarios: [snap],
    }),
  );
  assert.ok(html.includes('Taludes e Seções Técnicas de Terraplenagem'));
  assert.ok(html.includes(SLOPE_SAFETY_DISCLAIMER));
});
