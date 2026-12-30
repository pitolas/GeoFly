import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {Feature, Polygon} from 'geojson';
import {
  computeLotMdtTerrainStats,
  createSyntheticLocalMdtDataset,
  renderLocalMdtTileRgba,
  renderLocalMdtTileTerrarium,
  sampleLocalMdtElevationUtm24S,
  sampleLocalMdtElevationWgs84,
} from '../localMdtRaster';
import {
  buildDemSourceConfigForLocalMdt,
  buildLocalMdtDemTileTemplate,
  buildLocalMdtVisTileTemplate,
  LOCAL_MDT_DEM_PROTOCOL,
} from '../localMdtProtocol';
import {
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
} from '../buildableEnvelope3D';
import type {ParcelCapacityResult} from '../../types/geoarch';

// Coordenadas de teste dentro de Vitória (ES) em SIRGAS 2000 / UTM 24S (EPSG:31984)
const ORIGIN_E = 364000;
const ORIGIN_N = 7755000;
const COLS = 40;
const ROWS = 40;
const RES = 2; // 2 m/pixel -> área 80 m × 80 m

function lngLatToTileXY(lng: number, lat: number, zoom: number): {x: number; y: number} {
  const n = 2 ** zoom;
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {x, y};
}

function makeUtmBoxPolygon(e0: number, n0: number, e1: number, n1: number): Feature<Polygon> {
  const ringUtm: [number, number][] = [
    [e0, n0],
    [e1, n0],
    [e1, n1],
    [e0, n1],
    [e0, n0],
  ];
  const ringWgs = ringUtm.map(
    ([e, n]) => proj4('EPSG:31984', 'EPSG:4326', [e, n]) as [number, number],
  );
  return turf.polygon([ringWgs]);
}

function buildSlopedDataset(withNoDataCorner = false) {
  const values = new Float32Array(COLS * ROWS);
  // Plano inclinado subindo de oeste para leste: z = 10 + 0.15 * x_m (15% declividade)
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (withNoDataCorner && r < 6 && c < 6) {
        values[r * COLS + c] = Number.NaN;
      } else {
        values[r * COLS + c] = 10 + c * RES * 0.15;
      }
    }
  }
  return createSyntheticLocalMdtDataset({
    id: 'test-mdt-vitoria',
    fileName: 'mdt_sintetico_vitoria_2m.tif',
    width: COLS,
    height: ROWS,
    bboxSource: [ORIGIN_E, ORIGIN_N, ORIGIN_E + COLS * RES, ORIGIN_N + ROWS * RES],
    projCrs: 'EPSG:31984',
    values,
    noDataValue: withNoDataCorner ? -9999 : null,
  });
}

test('createSyntheticLocalMdtDataset preserva EPSG:31984, resolução, extensão e NÃO assume datum vertical', () => {
  const ds = buildSlopedDataset(true);
  assert.equal(ds.metadata.horizontalEpsg, 'EPSG:31984');
  assert.equal(ds.metadata.resolutionX, 2);
  assert.equal(ds.metadata.resolutionY, 2);
  assert.equal(ds.metadata.width, COLS);
  assert.equal(ds.metadata.height, ROWS);
  assert.equal(ds.metadata.verticalDatumDeclared, false);
  assert.match(ds.metadata.verticalDatum, /não informado/i);
  assert.equal(ds.metadata.noDataPixelCount, 36);
  assert.equal(ds.metadata.validPixelCount, COLS * ROWS - 36);
  const [w, s, e, n] = ds.metadata.bboxWgs84;
  assert.ok(w < e && s < n);
  assert.ok(w > -41 && e < -39 && s > -21 && n < -19);
});

test('amostragem em EPSG:31984 e EPSG:4326 retorna elevação exata e respeita NoData', () => {
  const ds = buildSlopedDataset(true);
  // Ponto no canto noroeste (r=1, c=1) é NoData
  const nodataVal = sampleLocalMdtElevationUtm24S(
    ds,
    ORIGIN_E + 1.5 * RES,
    ORIGIN_N + (ROWS - 1.5) * RES,
  );
  assert.equal(nodataVal, null);

  // Ponto no centro válido: c = 20 -> x = 40 m -> z esperado ≈ 16.0 m
  const testE = ORIGIN_E + 20.5 * RES;
  const testN = ORIGIN_N + 20.5 * RES;
  const elevUtm = sampleLocalMdtElevationUtm24S(ds, testE, testN);
  assert.ok(elevUtm !== null);
  assert.ok(Math.abs(elevUtm - 16.0) < 0.05, `Esperado ~16.0 m, obtido ${elevUtm}`);

  const [lng, lat] = proj4('EPSG:31984', 'EPSG:4326', [testE, testN]);
  const elevWgs = sampleLocalMdtElevationWgs84(ds, lng, lat);
  assert.ok(elevWgs !== null);
  assert.ok(Math.abs(elevWgs - elevUtm) < 0.05);

  // Ponto fora da extensão retorna null
  assert.equal(sampleLocalMdtElevationWgs84(ds, -40.0, -20.0), null);
});

test('renderLocalMdtTileRgba aplica paletas hipsométrica e escala de cinza com NoData transparente', () => {
  const ds = buildSlopedDataset(true);
  const [w, s, e, n] = ds.metadata.bboxWgs84;
  const zoom = 16;
  const {x, y} = lngLatToTileXY((w + e) / 2, (s + n) / 2, zoom);

  const rgbaHyp = renderLocalMdtTileRgba(ds, zoom, x, y, 'hypsometric', 64);
  const rgbaGray = renderLocalMdtTileRgba(ds, zoom, x, y, 'grayscale', 64);
  assert.ok(rgbaHyp !== null);
  assert.ok(rgbaGray !== null);
  assert.equal(rgbaHyp.length, 64 * 64 * 4);
  assert.equal(rgbaGray.length, 64 * 64 * 4);

  let opaqueHyp = 0;
  let grayEqualRgb = 0;
  for (let i = 0; i < rgbaHyp.length; i += 4) {
    if (rgbaHyp[i + 3] > 0) opaqueHyp++;
    if (
      rgbaGray[i + 3] > 0 &&
      rgbaGray[i] === rgbaGray[i + 1] &&
      rgbaGray[i + 1] === rgbaGray[i + 2]
    ) {
      grayEqualRgb++;
    }
  }
  assert.ok(opaqueHyp > 0, 'Deve renderizar pixels opacos válidos na paleta hipsométrica');
  assert.equal(grayEqualRgb, opaqueHyp, 'Na escala de cinza todos pixels válidos têm R=G=B');

  // Tile distante da área deve retornar null
  const emptyTile = renderLocalMdtTileRgba(ds, zoom, 0, 0, 'hypsometric', 32);
  assert.equal(emptyTile, null);
});

test('renderLocalMdtTileTerrarium codifica elevação corretamente sem picos artificiais de NoData', () => {
  const ds = buildSlopedDataset(true);
  const [w, s, e, n] = ds.metadata.bboxWgs84;
  const zoom = 17;
  const {x, y} = lngLatToTileXY((w + e) / 2, (s + n) / 2, zoom);

  const tile = renderLocalMdtTileTerrarium(ds, zoom, x, y, 64);
  assert.equal(tile.hasValidPixels, true);
  assert.equal(tile.rgba.length, 64 * 64 * 4);
  for (let i = 0; i < tile.rgba.length; i += 4) {
    const r = tile.rgba[i];
    const g = tile.rgba[i + 1];
    const b = tile.rgba[i + 2];
    const a = tile.rgba[i + 3];
    assert.equal(a, 255, 'Tiles raster-dem Terrarium devem ter alpha=255');
    const decoded = r * 256 + g + b / 256 - 32768;
    assert.ok(
      decoded >= 5 && decoded <= 30,
      `Elevação Terrarium fora da faixa esperada (sem picos NoData): ${decoded}`,
    );
  }
});

test('computeLotMdtTerrainStats calcula mín/média/máx, desnível, declividade, perfil e diferencia terreno plano vs inclinado', () => {
  const ds = buildSlopedDataset(false);
  // Lote 30 m × 20 m no interior da grade inclinada (15%)
  const lotPoly = makeUtmBoxPolygon(ORIGIN_E + 10, ORIGIN_N + 20, ORIGIN_E + 40, ORIGIN_N + 40);
  const stats = computeLotMdtTerrainStats(ds, lotPoly);

  assert.equal(stats.covered, true);
  assert.ok(stats.coveragePct >= 95);
  assert.ok(
    stats.minElevationM !== null &&
      stats.maxElevationM !== null &&
      stats.meanElevationM !== null,
  );
  assert.ok(stats.amplitudeM !== null && stats.amplitudeM > 3.5);
  assert.ok(stats.estimatedSlopePct !== null && Math.abs(stats.estimatedSlopePct - 15) < 3);
  assert.equal(stats.isSlopedTerrain, true);
  assert.ok(stats.profileSamples.length >= 2);
  assert.match(stats.accuracyNote, /NÃO equivale à acurácia altimétrica/i);

  // Lote fora da cobertura do MDT retorna covered = false
  const outsideLot = makeUtmBoxPolygon(
    ORIGIN_E + 5000,
    ORIGIN_N + 5000,
    ORIGIN_E + 5020,
    ORIGIN_N + 5020,
  );
  const statsOut = computeLotMdtTerrainStats(ds, outsideLot);
  assert.equal(statsOut.covered, false);
  assert.equal(statsOut.minElevationM, null);
});

test('buildDemSourceConfigForLocalMdt usa protocolo local Terrarium e compatibiliza com envelope edificável 3D', () => {
  const ds = buildSlopedDataset(false);
  const demCfg = buildDemSourceConfigForLocalMdt(ds);
  assert.equal(demCfg.encoding, 'terrarium');
  assert.ok(demCfg.tileUrlTemplate.startsWith(`${LOCAL_MDT_DEM_PROTOCOL}://`));
  assert.ok(buildLocalMdtDemTileTemplate(ds.id).includes('{z}/{x}/{y}'));
  assert.ok(buildLocalMdtVisTileTemplate(ds.id, 'hypsometric').includes('/hypsometric/'));

  const lotPoly = makeUtmBoxPolygon(ORIGIN_E + 10, ORIGIN_N + 20, ORIGIN_E + 40, ORIGIN_N + 40);
  const lotStats = computeLotMdtTerrainStats(ds, lotPoly);
  assert.ok(lotStats.meanElevationM !== null);

  const mockLot: ParcelCapacityResult = {
    lotId: 'LOT-MDT-1',
    objectId: 1,
    cadastralCode: '01.02.003.0004',
    officialAreaM2: 600,
    geometricAreaM2: 600,
    effectiveAreaM2: 600,
    areaDivergencePct: 0,
    neighborhoodId: 'B1',
    neighborhoodName: 'Centro',
    crossesNeighborhoodBoundary: false,
    blockId: 'Q1',
    blockCode: '003',
    zonePortions: [
      {
        zoneCode: 'ZC',
        zoneName: 'Zona Central',
        intersectionAreaM2: 600,
        percentOfLot: 100,
        caBasico: null,
        caMaximo: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceLaw: 'PDU 9.271/2018',
        validationStatus: 'pending-official-params',
      },
    ],
    zoneCodesSummary: 'ZC',
    hasMultipleZones: false,
    hasZoneOverlap: false,
    zoneOverlapAreaM2: 0,
    uncoveredAreaM2: 0,
    uncoveredPct: 0,
    hasInvalidGeometry: false,
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    buildingSourceUsed: null,
    buildingCountMatched: 0,
    buildingFootprintAreaM2: null,
    totalBuiltAreaM2: null,
    computableBuiltAreaM2: null,
    computableAreaSourceNote: 'Indisponível',
    potentialRemainingM2: null,
    utilizationPct: null,
    parameterMode: 'normative',
    status: 'missing-params',
    sourceLawSummary: 'PDU 9.271/2018',
    hasMissingParams: true,
    hasSpecialRestrictions: false,
    warnings: [],
    geometry: lotPoly,
    bbox: turf.bbox(lotPoly) as [number, number, number, number],
  };

  const baseElevation = Number(lotStats.meanElevationM.toFixed(2));
  const params = {
    ...createDefaultEnvelopeParams(),
    groundElevationM: baseElevation,
    buildingHeightM: {
      value: 24,
      provenance: 'manual-hypothetical' as const,
      sourceRef: null,
    },
  };
  const env = computeBuildableEnvelope3D({lot: mockLot, params});
  assert.ok(env.tiers.length > 0);
  const featProps = env.mapGeoJson.envelopes.features[0].properties ?? {};
  assert.ok(Math.abs(Number(featProps._env_base_height_m) - baseElevation) < 0.05);
  assert.ok(Math.abs(Number(featProps._env_height_m) - (baseElevation + 24)) < 0.05);
});
