import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {Feature, Polygon} from 'geojson';
import type {ParcelZonePortion} from '../../types/geoarch';
import {
  createSyntheticLocalMdtDataset,
  type LocalMdtRuntimeDataset,
} from '../localMdtRaster';
import {
  buildLotMajorAxisTransect,
  buildNativeTransectCsv,
  buildNativeTransectGeoJson,
  clearNativeZonalWindowCache,
  computeNativeLotZonalStats,
  computeNativeMdtTransectProfile,
} from '../nativeMdtZonalAnalysis';

const ORIGIN_E = 360000;
const ORIGIN_N = 7750000;
const ORIG_W = 17000;
const ORIG_H = 12000;
const NO_DATA = -9999;

function makeUtmBoxPolygon(
  e0: number,
  n0: number,
  e1: number,
  n1: number,
  holeUtm?: [number, number][],
): Feature<Polygon> {
  const outerUtm: [number, number][] = [
    [e0, n0],
    [e1, n0],
    [e1, n1],
    [e0, n1],
    [e0, n0],
  ];
  const outerWgs = outerUtm.map(
    ([e, n]) => proj4('EPSG:31984', 'EPSG:4326', [e, n]) as [number, number],
  );
  if (holeUtm) {
    const holeWgs = holeUtm.map(
      ([e, n]) => proj4('EPSG:31984', 'EPSG:4326', [e, n]) as [number, number],
    );
    return turf.polygon([outerWgs, holeWgs]);
  }
  return turf.polygon([outerWgs]);
}

/**
 * Cria um dataset virtual 17.000×12.000 (1 m, EPSG:31984) sem alocar o raster completo na RAM.
 * A função valueAt(col, row) simula a leitura direta de janela do GeoTIFF original.
 */
function createVirtualPmv1mDataset(
  id: string,
  valueAt: (col: number, row: number) => number,
  noDataValue: number | null = NO_DATA,
): LocalMdtRuntimeDataset {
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

  // Ajusta metadados originais para 17.000×12.000 @ 1 m/px sem alocar 781 MB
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
      readRasters: async (opts) => {
        const [c0, r0, c1, r1] = opts.window ?? [0, 0, ORIG_W, ORIG_H];
        const winW = c1 - c0;
        const winH = r1 - r0;
        const dstW = opts.width ?? winW;
        const dstH = opts.height ?? winH;
        const arr = new Float32Array(dstW * dstH);
        for (let dy = 0; dy < dstH; dy++) {
          const sr = Math.min(r1 - 1, r0 + Math.floor(((dy + 0.5) / dstH) * winH));
          for (let dx = 0; dx < dstW; dx++) {
            const sc = Math.min(c1 - 1, c0 + Math.floor(((dx + 0.5) / dstW) * winW));
            arr[dy * dstW + dx] = valueAt(sc, sr);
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

test('estatísticas zonais nativas 1 m (17000×12000 virtual): plano inclinado valida Horn 3×3, stdDev, classes e critério pixel-center', async () => {
  clearNativeZonalWindowCache();
  // Plano inclinado: z = 10 + 0.10*x + 0.05*y (declividade exata = sqrt(0.1^2 + 0.05^2)*100 = 11.1803%)
  // Como row cresce para o sul: y_m = (ORIG_H - 1 - row)
  const ds = createVirtualPmv1mDataset('virt-plane', (col, row) => {
    const x = col + 0.5;
    const y = ORIG_H - (row + 0.5);
    return 10 + 0.10 * x + 0.05 * y;
  });

  // Lote 20 m × 20 m no interior do raster
  const e0 = ORIGIN_E + 5000;
  const n0 = ORIGIN_N + 5000;
  const lot = makeUtmBoxPolygon(e0, n0, e0 + 20, n0 + 20);

  const stats = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-PLANE',
    lotFeature: lot,
    lotAreaM2: 400,
  });

  assert.equal(stats.analysisMode, 'native-geotiff');
  assert.equal(stats.isNativeResolution, true);
  assert.equal(stats.analysisResolutionM, 1);
  assert.equal(stats.inclusionCriterion, 'pixel-center');
  assert.equal(stats.verticalDatumDeclared, false);
  assert.equal(stats.slopeMethod, 'horn-3x3');
  assert.ok(stats.validPixelCount >= 380 && stats.validPixelCount <= 420);
  assert.equal(stats.noDataPixelCount, 0);
  assert.ok(stats.coveragePct > 95);
  assert.ok(stats.amplitudeM !== null && Math.abs(stats.amplitudeM - (19 * 0.1 + 19 * 0.05)) < 0.35);
  assert.ok(stats.stdDevM !== null && stats.stdDevM > 0.5);

  const expectedSlopePct = Math.hypot(0.10, 0.05) * 100; // 11.18%
  assert.ok(
    stats.slopeMeanPct !== null && Math.abs(stats.slopeMeanPct - expectedSlopePct) < 0.2,
    `esperado ~${expectedSlopePct.toFixed(2)}%, obtido ${stats.slopeMeanPct}`,
  );
  assert.ok(
    stats.slopeMinPct !== null && Math.abs(stats.slopeMinPct - expectedSlopePct) < 0.2,
  );
  assert.ok(
    stats.slopeMaxPct !== null && Math.abs(stats.slopeMaxPct - expectedSlopePct) < 0.2,
  );
  // Classe "ondulado" (8-20%) deve concentrar ~100%
  const ondulado = stats.slopeClasses.find((c) => c.id === 'ondulado');
  assert.ok(ondulado && ondulado.percent > 99);
  assert.equal(stats.isSlopedTerrain, true);
});

test('estatísticas zonais nativas respeitam buraco (hole) no polígono e descartam NoData/vizinhança Horn 3×3 sem interpolação', async () => {
  clearNativeZonalWindowCache();
  // Um único pixel NoData no centro do lote (e0+5, n0+5)
  const e0 = ORIGIN_E + 6000;
  const n0 = ORIGIN_N + 6000;
  const ndCol = 6005;
  const ndRow = ORIG_H - 6006;

  const ds = createVirtualPmv1mDataset('virt-hole-nd', (col, row) => {
    if (col === ndCol && row === ndRow) return NO_DATA;
    return 25 + col * 0.02;
  });

  // Lote 20×20 com buraco 6×6 no canto superior direito
  const holeUtm: [number, number][] = [
    [e0 + 12, n0 + 12],
    [e0 + 18, n0 + 12],
    [e0 + 18, n0 + 18],
    [e0 + 12, n0 + 18],
    [e0 + 12, n0 + 12],
  ];
  const lot = makeUtmBoxPolygon(e0, n0, e0 + 20, n0 + 20, holeUtm);

  const stats = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-HOLE',
    lotFeature: lot,
    lotAreaM2: 400 - 36,
  });

  assert.equal(stats.noDataPixelCount, 1);
  // 8 vizinhos ao redor do pixel NoData devem ter declividade Horn 3×3 omitida
  assert.ok(stats.slopeSkippedBoundaryCount >= 8);
  // Buraco 6×6 (36 px) excluído: validos ~ 400 - 36 - 1 = 363 px
  assert.ok(stats.validPixelCount <= 368 && stats.validPixelCount >= 355);
  assert.ok(stats.warnings.some((w) => /NoData/i.test(w)));
});

test('cobertura parcial contabiliza área fora da extensão do raster sem inflar cobertura para 100%', async () => {
  clearNativeZonalWindowCache();
  const ds = createVirtualPmv1mDataset('virt-partial', () => 12);
  // Lote atravessa a borda leste do raster (ORIGIN_E + ORIG_W)
  const eEdge = ORIGIN_E + ORIG_W;
  const lot = makeUtmBoxPolygon(eEdge - 10, ORIGIN_N + 1000, eEdge + 10, ORIGIN_N + 1020);

  const stats = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-PARTIAL',
    lotFeature: lot,
    lotAreaM2: 400,
  });

  assert.equal(stats.covered, true);
  assert.equal(stats.partialCoverage, true);
  assert.ok(stats.coveragePct > 40 && stats.coveragePct < 60, `cob=${stats.coveragePct}`);
  assert.ok(stats.outsideRasterPct > 40 && stats.outsideRasterPct < 60, `fora=${stats.outsideRasterPct}`);
});

test('lote multizona com sobreposição evita dupla contagem e distingue área geométrica vs pixel-center', async () => {
  clearNativeZonalWindowCache();
  const ds = createVirtualPmv1mDataset('virt-mz', (col) => 10 + (col - 4000) * 0.1);
  const e0 = ORIGIN_E + 4000;
  const n0 = ORIGIN_N + 4000;
  const lot = makeUtmBoxPolygon(e0, n0, e0 + 20, n0 + 20);
  const z1 = makeUtmBoxPolygon(e0, n0, e0 + 12, n0 + 20);
  const z2 = makeUtmBoxPolygon(e0 + 8, n0, e0 + 20, n0 + 20); // 4×20 m de sobreposição

  const portions: ParcelZonePortion[] = [
    {
      zoneCode: 'ZOC 1',
      zoneName: 'Zona de Ocupação Controlada 1',
      intersectionAreaM2: 240,
      percentOfLot: 60,
      caBasico: null,
      caMaximo: null,
      potentialBasicM2: null,
      potentialMaxM2: null,
      sourceLaw: 'Lei 9.271/2018 (teste)',
      validationStatus: 'pending-official-params',
      geometry: z1,
    },
    {
      zoneCode: 'ZUR 2',
      zoneName: 'Zona de Urbanização Restrita 2',
      intersectionAreaM2: 160,
      percentOfLot: 40,
      caBasico: null,
      caMaximo: null,
      potentialBasicM2: null,
      potentialMaxM2: null,
      sourceLaw: 'Lei 9.271/2018 (teste)',
      validationStatus: 'pending-official-params',
      geometry: z2,
    },
  ];

  const stats = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-MZ',
    lotFeature: lot,
    lotAreaM2: 400,
    zonePortions: portions,
  });

  assert.equal(stats.zonePortionStats.length, 2);
  assert.ok(stats.overlapPixelCount > 0, 'deve detectar pixels sobrepostos entre zonas');
  const sumAssignedValid =
    stats.zonePortionStats[0].validPixelCount + stats.zonePortionStats[1].validPixelCount;
  assert.equal(
    sumAssignedValid,
    stats.validPixelCount,
    'soma de pixels atribuídos às zonas não pode ultrapassar o total (sem dupla contagem)',
  );
  assert.equal(stats.zonePortionStats[0].geometricAreaM2, 240);
  assert.equal(stats.zonePortionStats[1].geometricAreaM2, 160);
});

test('orçamento de leitura nativa bloqueia leitura automática excessiva e rotula modo aproximado honestamente', async () => {
  clearNativeZonalWindowCache();
  const ds = createVirtualPmv1mDataset('virt-budget', () => 30);
  const e0 = ORIGIN_E + 2000;
  const n0 = ORIGIN_N + 2000;
  const lot = makeUtmBoxPolygon(e0, n0, e0 + 50, n0 + 50); // 2500 px

  const blocked = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-BIG',
    lotFeature: lot,
    maxPixels: 500,
    allowResampledApprox: false,
  });
  assert.equal(blocked.exceedsBudget, true);
  assert.equal(blocked.covered, false);

  const approx = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-BIG',
    lotFeature: lot,
    maxPixels: 500,
    allowResampledApprox: true,
  });
  assert.equal(approx.analysisMode, 'resampled-approx');
  assert.equal(approx.isNativeResolution, false);
  assert.ok(approx.analysisResolutionM > 1);
  assert.ok(approx.warnings.some((w) => /APROXIMADA/i.test(w)));
});

test('perfil topográfico nativo preserva lacunas NoData, interpola só em simulação, separa dist. horiz. vs 3D e exporta CSV/GeoJSON', async () => {
  clearNativeZonalWindowCache();
  const e0 = ORIGIN_E + 3000;
  const n0 = ORIGIN_N + 3000;
  // Rampa de oeste para leste (z = 10 + 0.5*dx -> inclinação forte -> dist 3D > dist horizontal)
  // Faixa central de NoData entre col 3004..3006
  const ds = createVirtualPmv1mDataset('virt-transect', (col) => {
    if (col >= 3004 && col <= 3006) return NO_DATA;
    return 10 + (col - 3000) * 0.5;
  });

  const lineWgs = buildLotMajorAxisTransect(makeUtmBoxPolygon(e0, n0, e0 + 10, n0 + 2));
  assert.equal(lineWgs.length, 2);

  // Sem interpolação: lacuna preservada, dist 3D total = null (incompleta)
  const raw = await computeNativeMdtTransectProfile({
    dataset: ds,
    lineCoordsWgs84: lineWgs,
    spacingM: 1,
    interpolateGaps: false,
  });
  assert.equal(raw.analysisMode, 'native-geotiff');
  assert.ok(raw.noDataCount > 0);
  assert.equal(raw.gapInterpolationEnabled, false);
  assert.equal(raw.totalDist3dM, null);
  assert.ok(raw.points.every((p) => !p.isInterpolated));

  // Com interpolação explícita: lacunas marcadas isInterpolated=true e dist 3D > dist horizontal
  const sim = await computeNativeMdtTransectProfile({
    dataset: ds,
    lineCoordsWgs84: lineWgs,
    spacingM: 1,
    interpolateGaps: true,
  });
  assert.equal(sim.gapInterpolationEnabled, true);
  assert.ok(sim.points.some((p) => p.isInterpolated));
  assert.ok(
    sim.totalDist3dM !== null && sim.totalDist3dM > sim.totalHorizontalDistM,
    `dist3D=${sim.totalDist3dM} deve superar horiz=${sim.totalHorizontalDistM}`,
  );
  assert.ok(sim.warnings.some((w) => /SIMULAÇÃO/i.test(w)));

  const csv = buildNativeTransectCsv(sim);
  assert.match(csv, /^indice;dist_horizontal_m;dist_3d_m;altitude_m;/);
  assert.match(csv, /;sim;/);

  const geo = buildNativeTransectGeoJson(sim);
  assert.equal(geo.type, 'FeatureCollection');
  assert.equal(geo.features.length, sim.points.length);
  assert.equal(geo.features[0].geometry.type, 'Point');
  assert.equal(geo.features[0].properties?.modo_analise, 'native-geotiff');
});

test('lote ZOP 4 de 9.938,2 m² SEM PARÂM. (03.03.018.0143) executa análise topográfica nativa 1 m e perfil independentemente de CA/TO', async () => {
  clearNativeZonalWindowCache();
  const ds = createVirtualPmv1mDataset('virt-zop4-0143', (col, row) => {
    const x = col - 8000;
    const y = ORIG_H - 8000 - row;
    return 14 + 0.04 * x + 0.06 * y;
  });

  // Geometria cadastral aproximada de 9.938,2 m² (100 m × 99,382 m) em EPSG:31984
  const e0 = ORIGIN_E + 8000;
  const n0 = ORIGIN_N + 8000;
  const lot = makeUtmBoxPolygon(e0, n0, e0 + 100, n0 + 99.382);

  const stats = await computeNativeLotZonalStats({
    dataset: ds,
    lotId: 'LOT-ZOP4-0143',
    lotFeature: lot,
    lotAreaM2: 9938.2,
    zonePortions: [
      {
        zoneCode: 'ZOP 4',
        zoneName: 'Zona de Ocupação Preferencial 4',
        intersectionAreaM2: 9938.2,
        percentOfLot: 100,
        caBasico: null,
        caMaximo: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceLaw: 'Lei 9.271/2018 (pendente)',
        validationStatus: 'pending-official-params',
        geometry: lot,
      },
    ],
  });

  assert.equal(stats.covered, true);
  assert.equal(stats.analysisMode, 'native-geotiff');
  assert.equal(stats.isNativeResolution, true);
  assert.equal(stats.analysisResolutionM, 1);
  assert.equal(stats.sourceEpsg, 'EPSG:31984');
  assert.ok(stats.validPixelCount >= 9800 && stats.validPixelCount <= 10050);
  assert.ok(stats.coveragePct > 98);
  assert.ok(stats.minElevationM !== null && stats.maxElevationM !== null && stats.meanElevationM !== null);
  assert.ok(stats.amplitudeM !== null && stats.amplitudeM > 9);
  const expectedSlope = Math.hypot(0.04, 0.06) * 100; // ~7.21%
  assert.ok(stats.slopeMeanPct !== null && Math.abs(stats.slopeMeanPct - expectedSlope) < 0.25);

  const transectCoords = buildLotMajorAxisTransect(lot);
  const profile = await computeNativeMdtTransectProfile({
    dataset: ds,
    lineCoordsWgs84: transectCoords,
    spacingM: 1,
    interpolateGaps: false,
  });
  assert.equal(profile.analysisMode, 'native-geotiff');
  assert.equal(profile.resolutionM, 1);
  assert.ok(profile.validCount > 100);
  assert.ok(profile.totalHorizontalDistM > 135);
  assert.ok(profile.totalDist3dM !== null && profile.totalDist3dM > profile.totalHorizontalDistM);
});

