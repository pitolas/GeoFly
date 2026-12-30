import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import type {ParcelCapacityResult} from '../../types/geoarch';
import {
  createSyntheticLocalMdtDataset,
  type LocalMdtRuntimeDataset,
} from '../localMdtRaster';
import {
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
} from '../buildableEnvelope3D';
import {
  DEFAULT_PLATFORM_GEOTECH_PARAMS,
  DEFAULT_PLATFORM_LAYER_VISIBILITY,
  NativeMdtHandleMissingError,
  buildPlatformComparisonProfileCsv,
  buildPlatformComparisonProfileGeoJson,
  buildPlatformCutFillCsvText,
  buildPlatformCutFillGeoJson,
  buildPlatformCutFillGrid,
  buildPlatformCutFillJsonPayload,
  buildPlatformCutFillThreeGroup,
  clearPlatformCutFillCache,
  computePlatformComparisonProfile,
  evaluatePlatformCutFill,
  exportPlatformCutFillGlb,
  resolvePlatformDomainFeature,
  solveBalancedPlatformElevation,
} from '../platformCutFill';
import {PlatformCutFillSection} from '../../components/PlatformCutFillSection';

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
  valueAt: (col: number, row: number) => number,
  opts?: {noDataValue?: number | null; attachNative?: boolean},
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

  if (opts?.attachNative !== false) {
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
          for (let dy = 0; dy < winH; dy++) {
            for (let dx = 0; dx < winW; dx++) {
              arr[dy * winW + dx] = valueAt(c0 + dx, r0 + dy);
            }
          }
          return [arr];
        },
      },
      cache: new Map(),
      maxCacheEntries: 4096,
    };
  }
  return ds;
}

function makeLot03030180143(): ParcelCapacityResult {
  // ~99,69 m × 99,69 m ≈ 9.938,2 m² em ZOP 4
  const side = Math.sqrt(9938.2);
  const poly = makeUtmBox(ORIGIN_E + 500, ORIGIN_N + 500, ORIGIN_E + 500 + side, ORIGIN_N + 500 + side);
  const area = turf.area(poly);
  const bbox = turf.bbox(poly) as [number, number, number, number];
  return {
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
    builtAreaTotalM2: null,
    builtAreaComputableM2: null,
    builtAreaSource: 'unavailable',
    potentialRemainingM2: null,
    status: 'missing-params',
    issues: [],
    centroid: turf.centroid(poly).geometry.coordinates as [number, number],
    bbox,
    geometry: poly,
  } as unknown as ParcelCapacityResult;
}

test('terreno plano: corte/aterro zero na cota do terreno e conservação exata acima/abaixo', async () => {
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('flat-10', () => 10);
  const poly = makeUtmBox(ORIGIN_E + 100, ORIGIN_N + 100, ORIGIN_E + 120, ORIGIN_N + 115); // 20×15 = 300 m²

  const grid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
  });
  assert.ok(Math.abs(grid.coveredAreaM2 - 300) < 0.05);
  assert.equal(grid.minElevationM, 10);
  assert.equal(grid.maxElevationM, 10);

  // Na cota do terreno: zero corte e zero aterro
  const rFlat = evaluatePlatformCutFill({
    grid,
    lotId: 'flat',
    cadastralCode: null,
    elevationMode: 'manual',
    manualElevationM: 10,
    buildingHeightM: 15,
  });
  assert.equal(rFlat.summary.cutVolumeInSituM3, 0);
  assert.equal(rFlat.summary.fillVolumeCompactedM3, 0);
  assert.equal(rFlat.summary.balanceAreaM2, rFlat.summary.coveredAreaM2);
  assert.equal(rFlat.platformElevationM, 10);
  assert.equal(rFlat.absoluteTopElevationM, 25);

  // 2 m acima: 100% aterro = 600 m³
  const rFill = evaluatePlatformCutFill({
    grid,
    lotId: 'flat',
    cadastralCode: null,
    elevationMode: 'manual',
    manualElevationM: 12,
    buildingHeightM: 15,
  });
  assert.equal(rFill.summary.cutVolumeInSituM3, 0);
  assert.ok(Math.abs(rFill.summary.fillVolumeCompactedM3 - 600) < 0.5);
  assert.equal(rFill.absoluteTopElevationM, 27);
  assert.ok(rFill.warnings.some((w) => w.includes('aterro integral')));

  // 3 m abaixo: 100% corte = 900 m³
  const rCut = evaluatePlatformCutFill({
    grid,
    lotId: 'flat',
    cadastralCode: null,
    elevationMode: 'manual',
    manualElevationM: 7,
    buildingHeightM: 15,
  });
  assert.equal(rCut.summary.fillVolumeCompactedM3, 0);
  assert.ok(Math.abs(rCut.summary.cutVolumeInSituM3 - 900) < 0.5);
  assert.equal(rCut.absoluteTopElevationM, 22);
  assert.ok(rCut.warnings.some((w) => w.includes('escavação integral')));
});

test('terreno inclinado e solver de equilíbrio: corte == aterro e conservação de volume', async () => {
  clearPlatformCutFillCache();
  // z(col) cresce linearmente de 10 m a 14 m em 20 m (inclinação 20%)
  const ds = createVirtualMdt('slope-1', (col) => 10 + 0.2 * (col - 100));
  const poly = makeUtmBox(ORIGIN_E + 100, ORIGIN_N + 100, ORIGIN_E + 120, ORIGIN_N + 110); // 200 m²

  const grid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
  });

  const balanced = solveBalancedPlatformElevation(
    grid.cells,
    grid.minElevationM,
    grid.maxElevationM,
  );
  assert.ok(balanced !== null);
  assert.ok(Math.abs(balanced - grid.meanElevationM) < 0.02);

  const rBal = evaluatePlatformCutFill({
    grid,
    lotId: 'slope',
    cadastralCode: null,
    elevationMode: 'balanced',
    manualElevationM: 0,
    buildingHeightM: 12,
  });
  assert.ok(
    Math.abs(rBal.summary.cutVolumeInSituM3 - rBal.summary.fillVolumeCompactedM3) < 0.5,
    `Corte=${rBal.summary.cutVolumeInSituM3} vs Aterro=${rBal.summary.fillVolumeCompactedM3}`,
  );
  // Verifica presença de segmentos de interseção corte ↔ aterro
  assert.ok(rBal.mapGeoJson.intersectionLines.features.length > 0);
});

test('células parciais de borda: exact-cell-polygon difere de pixel-center-approx e preserva área exata', async () => {
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('partial-edge', (col) => (col >= 105 ? 5 : 1));
  // Caixa com fração de pixel (0,3 m em cada borda)
  const poly = makeUtmBox(ORIGIN_E + 100.3, ORIGIN_N + 100.3, ORIGIN_E + 110.7, ORIGIN_N + 110.7);
  const expectedAreaM2 = 10.4 * 10.4;

  const exactGrid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
    integrationMethod: 'exact-cell-polygon',
  });
  const approxGrid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
    integrationMethod: 'pixel-center-approx',
  });

  assert.ok(exactGrid.partialBoundaryCellCount > 0);
  assert.ok(Math.abs(exactGrid.coveredAreaM2 - expectedAreaM2) < 0.25);
  assert.ok(Math.abs(exactGrid.coveredAreaM2 - approxGrid.coveredAreaM2) > 0.1);
});

test('células NoData são excluídas e nunca viram volume zero nem são interpoladas', async () => {
  clearPlatformCutFillCache();
  // Metade leste (col >= 105) é NoData
  const ds = createVirtualMdt('nodata-half', (col) => (col >= 105 ? NO_DATA : 4));
  const poly = makeUtmBox(ORIGIN_E + 100, ORIGIN_N + 100, ORIGIN_E + 110, ORIGIN_N + 110); // 100 m²

  const grid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
  });
  assert.ok(grid.noDataCellCount > 0);
  assert.ok(grid.noDataAreaM2 > 45 && grid.noDataAreaM2 < 55);
  assert.ok(grid.coveredAreaM2 > 45 && grid.coveredAreaM2 < 55);
  assert.ok(grid.coveragePct < 55);

  const res = evaluatePlatformCutFill({
    grid,
    lotId: 'nodata',
    cadastralCode: null,
    elevationMode: 'manual',
    manualElevationM: 6,
    buildingHeightM: 10,
  });
  // Volume de aterro deve refletir apenas os ~50 m² cobertos × 2 m = ~100 m³
  assert.ok(res.summary.fillVolumeCompactedM3 > 95 && res.summary.fillVolumeCompactedM3 < 105);
  assert.ok(res.warnings.some((w) => w.toLowerCase().includes('nodata')));
});

test('polígono côncavo (em L), com furo e MultiPolygon em EPSG:31984', async () => {
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('complex-geom', () => 3);

  // Polígono em L (10×10 menos canto 5×5 = 75 m²)
  const lShape = makeUtmPoly([
    [ORIGIN_E + 200, ORIGIN_N + 200],
    [ORIGIN_E + 210, ORIGIN_N + 200],
    [ORIGIN_E + 210, ORIGIN_N + 205],
    [ORIGIN_E + 205, ORIGIN_N + 205],
    [ORIGIN_E + 205, ORIGIN_N + 210],
    [ORIGIN_E + 200, ORIGIN_N + 210],
  ]);
  const gL = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'custom-polygon',
    domainFeature: lShape,
  });
  assert.ok(Math.abs(gL.coveredAreaM2 - 75) < 0.2);

  // Polígono com furo (10×10 com furo 4×4 = 84 m²)
  const holePoly = makeUtmBox(ORIGIN_E + 220, ORIGIN_N + 200, ORIGIN_E + 230, ORIGIN_N + 210, [
    [ORIGIN_E + 223, ORIGIN_N + 203],
    [ORIGIN_E + 227, ORIGIN_N + 203],
    [ORIGIN_E + 227, ORIGIN_N + 207],
    [ORIGIN_E + 223, ORIGIN_N + 207],
    [ORIGIN_E + 223, ORIGIN_N + 203],
  ]);
  const gHole = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'custom-polygon',
    domainFeature: holePoly,
  });
  assert.ok(Math.abs(gHole.coveredAreaM2 - 84) < 0.2);

  // MultiPolygon com 2 partes (5×5 + 4×4 = 41 m²)
  const p1 = makeUtmBox(ORIGIN_E + 240, ORIGIN_N + 200, ORIGIN_E + 245, ORIGIN_N + 205);
  const p2 = makeUtmBox(ORIGIN_E + 250, ORIGIN_N + 200, ORIGIN_E + 254, ORIGIN_N + 204);
  const mp: Feature<MultiPolygon> = {
    type: 'Feature',
    geometry: {
      type: 'MultiPolygon',
      coordinates: [p1.geometry.coordinates, p2.geometry.coordinates],
    },
    properties: {},
  };
  const gMp = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'custom-polygon',
    domainFeature: mp,
  });
  assert.ok(Math.abs(gMp.coveredAreaM2 - 41) < 0.2);
});

test('sem handle nativo após recarga: bloqueia cálculo por padrão e permite opt-in explícito', async () => {
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('no-handle', () => 5, {attachNative: false});
  const poly = makeUtmBox(ORIGIN_E + 100, ORIGIN_N + 100, ORIGIN_E + 110, ORIGIN_N + 110);

  await assert.rejects(
    () =>
      buildPlatformCutFillGrid({
        dataset: ds,
        domainKind: 'whole-lot',
        domainFeature: poly,
        allowResampledApprox: false,
      }),
    NativeMdtHandleMissingError,
  );

  const approx = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
    allowResampledApprox: true,
  });
  assert.equal(approx.isNativeResolution, false);
  assert.ok(approx.warnings.some((w) => w.toLowerCase().includes('grade reduzida') || w.toLowerCase().includes('reamostrada')));
});

test('cancelamento por AbortSignal interrompe buildPlatformCutFillGrid', async () => {
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('abort-test', () => 2);
  const poly = makeUtmBox(ORIGIN_E + 100, ORIGIN_N + 100, ORIGIN_E + 160, ORIGIN_N + 160);
  const ctrl = new AbortController();
  ctrl.abort();

  await assert.rejects(
    () =>
      buildPlatformCutFillGrid({
        dataset: ds,
        domainKind: 'whole-lot',
        domainFeature: poly,
        signal: ctrl.signal,
      }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});

test('fatores geotécnicos opcionais: nulos por padrão e calculados corretamente quando informados', async () => {
  clearPlatformCutFillCache();
  const ds = createVirtualMdt('geotech', (col) => (col < 110 ? 12 : 8));
  const poly = makeUtmBox(ORIGIN_E + 100, ORIGIN_N + 100, ORIGIN_E + 120, ORIGIN_N + 110);
  const grid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: poly,
  });

  const rBlank = evaluatePlatformCutFill({
    grid,
    lotId: 'geo',
    cadastralCode: null,
    elevationMode: 'manual',
    manualElevationM: 10,
    buildingHeightM: 15,
    geotechParams: DEFAULT_PLATFORM_GEOTECH_PARAMS,
  });
  assert.equal(rBlank.massBalance.hasGeotechParams, false);
  assert.equal(rBlank.massBalance.cutBulkedM3, null);
  assert.equal(rBlank.massBalance.fillRequiredBankM3, null);

  const rSet = evaluatePlatformCutFill({
    grid,
    lotId: 'geo',
    cadastralCode: null,
    elevationMode: 'manual',
    manualElevationM: 10,
    buildingHeightM: 15,
    geotechParams: {
      bulkingFactor: 1.25,
      compactionFactor: 0.9,
      lossPct: 5,
      borrowMaterialM3: 10,
    },
  });
  assert.equal(rSet.massBalance.hasGeotechParams, true);
  assert.ok(rSet.massBalance.cutBulkedM3 !== null && rSet.massBalance.cutBulkedM3 > rSet.summary.cutVolumeInSituM3);
  assert.ok(rSet.massBalance.fillRequiredBankM3 !== null && rSet.massBalance.fillRequiredBankM3 > rSet.summary.fillVolumeCompactedM3);
});

test('caso real 03.03.018.0143 (ZOP 4, 9.938,2 m²): modos A–E, troca de domínio, perfil comparativo e exportações JSON/CSV/GeoJSON/GLB/SSR', async () => {
  clearPlatformCutFillCache();
  const lot = makeLot03030180143();
  const baseParams = createDefaultEnvelopeParams({lot});
  const envParams = {
    ...baseParams,
    frontalSetbackM: {value: 3, provenance: 'manual-hypothetical' as const},
    lateralSetbackM: {value: 1.5, provenance: 'manual-hypothetical' as const},
    rearSetbackM: {value: 1.5, provenance: 'manual-hypothetical' as const},
    occupancyRatePct: {value: 60, provenance: 'manual-hypothetical' as const},
    permeabilityRatePct: {value: 10, provenance: 'manual-hypothetical' as const},
    buildingHeightM: {value: 15, provenance: 'manual-hypothetical' as const},
    floors: {value: 5, provenance: 'manual-hypothetical' as const},
  };
  const envResult = computeBuildableEnvelope3D({lot, params: envParams});

  // Simula relevo próximo ao observado em 03.03.018.0143 (min≈1.59, max≈4.78)
  const ds = createVirtualMdt('pmv-03030180143', (col, row) => {
    const tx = Math.max(0, Math.min(1, (col - 500) / 100));
    const ty = Math.max(0, Math.min(1, (ORIG_H - 1 - row - 500) / 100));
    return 1.59 + (4.78 - 1.59) * (0.65 * tx + 0.35 * ty);
  });

  const domAdjusted = resolvePlatformDomainFeature({
    domainKind: 'adjusted-to-tp',
    lotFeature: lot.geometry,
    envelopeResult: envResult,
  });
  const domWhole = resolvePlatformDomainFeature({
    domainKind: 'whole-lot',
    lotFeature: lot.geometry,
    envelopeResult: envResult,
  });
  assert.ok(domAdjusted && domWhole);

  const gAdj = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'adjusted-to-tp',
    domainFeature: domAdjusted,
  });
  const gWhole = await buildPlatformCutFillGrid({
    dataset: ds,
    domainKind: 'whole-lot',
    domainFeature: domWhole,
  });
  // Domínio ajustado à TO 60% deve ter área menor que lote inteiro
  assert.ok(gAdj.coveredAreaM2 < gWhole.coveredAreaM2 * 0.7);

  // Modos A–E
  const rMin = evaluatePlatformCutFill({grid: gAdj, lotId: lot.lotId, cadastralCode: lot.cadastralCode, elevationMode: 'min', manualElevationM: 3, buildingHeightM: 15});
  const rMean = evaluatePlatformCutFill({grid: gAdj, lotId: lot.lotId, cadastralCode: lot.cadastralCode, elevationMode: 'mean', manualElevationM: 3, buildingHeightM: 15});
  const rMax = evaluatePlatformCutFill({grid: gAdj, lotId: lot.lotId, cadastralCode: lot.cadastralCode, elevationMode: 'max', manualElevationM: 3, buildingHeightM: 15});
  const rBal = evaluatePlatformCutFill({grid: gAdj, lotId: lot.lotId, cadastralCode: lot.cadastralCode, elevationMode: 'balanced', manualElevationM: 3, buildingHeightM: 15});
  const rMan = evaluatePlatformCutFill({grid: gAdj, lotId: lot.lotId, cadastralCode: lot.cadastralCode, elevationMode: 'manual', manualElevationM: 3.1, buildingHeightM: 15});

  assert.equal(rMin.summary.fillVolumeCompactedM3, 0);
  assert.equal(rMax.summary.cutVolumeInSituM3, 0);
  assert.ok(rMean.platformElevationM > rMin.platformElevationM && rMean.platformElevationM < rMax.platformElevationM);
  assert.ok(Math.abs(rBal.summary.cutVolumeInSituM3 - rBal.summary.fillVolumeCompactedM3) < 25);
  assert.equal(rMan.platformElevationM, 3.1);
  assert.equal(rMan.absoluteTopElevationM, 18.1);

  // Perfil comparativo e exportações
  const profile = await computePlatformComparisonProfile({
    dataset: ds,
    lineCoordsWgs84: [
      utmToWgs(ORIGIN_E + 505, ORIGIN_N + 505),
      utmToWgs(ORIGIN_E + 595, ORIGIN_N + 595),
    ],
    platformElevationM: rBal.platformElevationM,
    spacingM: 2,
  });
  assert.ok(profile.points.length > 20);
  assert.ok(profile.totalDist3dM !== null && profile.totalDist3dM >= profile.totalHorizontalDistM);
  assert.ok(buildPlatformComparisonProfileCsv(profile).includes('cota_plataforma_m'));
  assert.equal(buildPlatformComparisonProfileGeoJson(profile).type, 'FeatureCollection');

  // Exportações JSON / CSV / GeoJSON
  const jsonPayload = buildPlatformCutFillJsonPayload(rBal);
  assert.equal(jsonPayload.schemaVersion, 'geovix-platform-cutfill-v1');
  assert.equal(jsonPayload.crs.verticalDatumDeclared, false);
  assert.ok(buildPlatformCutFillCsvText(rBal).includes('03.03.018.0143'));
  assert.equal(buildPlatformCutFillGeoJson(rBal).type, 'FeatureCollection');

  // Grupo Three.js (sem InstancedMesh) + GLB binário válido
  const grp = buildPlatformCutFillThreeGroup({
    result: rBal,
    grid: gAdj,
    envelopeResult: envResult,
  });
  let meshCount = 0;
  let instancedCount = 0;
  grp.traverse((obj) => {
    if ((obj as {isInstancedMesh?: boolean}).isInstancedMesh) instancedCount += 1;
    if ((obj as {isMesh?: boolean}).isMesh) meshCount += 1;
  });
  assert.equal(instancedCount, 0);
  assert.ok(meshCount >= 2);

  const glb = await exportPlatformCutFillGlb({
    result: rBal,
    grid: gAdj,
    envelopeResult: envResult,
  });
  assert.ok(glb.byteLength > 100);
  const magic = new TextDecoder().decode(new Uint8Array(await glb.blob.arrayBuffer(), 0, 4));
  assert.equal(magic, 'glTF');

  // Render SSR do componente PlatformCutFillSection
  const html = renderToStaticMarkup(
    React.createElement(PlatformCutFillSection, {
      domainKind: 'adjusted-to-tp',
      onChangeDomainKind: () => undefined,
      hasCustomPolygon: false,
      elevationMode: 'balanced',
      onChangeElevationMode: () => undefined,
      manualElevationM: 3.1,
      onChangeManualElevationM: () => undefined,
      integrationMethod: 'exact-cell-polygon',
      onChangeIntegrationMethod: () => undefined,
      allowResampledApprox: false,
      onToggleAllowResampledApprox: () => undefined,
      hasMdtDataset: true,
      hasNativeHandle: true,
      loading: false,
      progress: null,
      error: null,
      result: rBal,
      geotechParams: DEFAULT_PLATFORM_GEOTECH_PARAMS,
      onUpdateGeotechParams: () => undefined,
      layerVisibility: DEFAULT_PLATFORM_LAYER_VISIBILITY,
      onUpdateLayerVisibility: () => undefined,
      comparisonProfile: profile,
    }),
  );
  assert.ok(html.includes('Implantação Topográfica — MDT / Cortes e Aterros'));
  assert.ok(html.includes('Terreno Natural'));
  assert.ok(html.includes('Plataforma'));
  assert.ok(html.includes('Terra (Geom.)'));
});
