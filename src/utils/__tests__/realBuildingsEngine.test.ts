import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from '../crs';
import {reprojectFeatureCollectionTo4326} from '../../services/urbanCapacityLoader';
import {createSyntheticLocalMdtDataset} from '../localMdtRaster';
import {
  DEFAULT_BDGIS_FUTURE_CONFIG,
  DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
  DEFAULT_REAL_BUILDING_FIELD_MAPPING,
  buildRealBuildingsDataset,
  clearRealBuildingsCache,
  computePolygonAreaEpsg31984,
  exportRealBuildingsCsv,
  exportRealBuildingsGeoJson,
  fetchPmvBuildingsArcGis,
  getRealBuildingsCacheStats,
  suggestRealBuildingFieldMapping,
  validateBdgisFutureConfig,
} from '../realBuildingsEngine';
import {RealBuildingsPanel} from '../../components/RealBuildingsPanel';

const BASE_E = 363500;
const BASE_N = 7753200;

function rectWgs84(x0: number, y0: number, x1: number, y1: number): Feature<Polygon> {
  const ring = [
    [BASE_E + x0, BASE_N + y0],
    [BASE_E + x1, BASE_N + y0],
    [BASE_E + x1, BASE_N + y1],
    [BASE_E + x0, BASE_N + y1],
    [BASE_E + x0, BASE_N + y0],
  ].map(([e, n]) => sirgasUtm24SToWgs84(e, n));
  return {type: 'Feature', geometry: {type: 'Polygon', coordinates: [ring]}, properties: {}};
}

function makeMdt() {
  const W = 120;
  const H = 120;
  const vals = new Float32Array(W * H);
  vals.fill(10.0); // terreno plano 10 m em EPSG:31984
  return createSyntheticLocalMdtDataset({
    id: 'mdt-test-9291',
    fileName: 'SQL_mnt_clip.tif',
    width: W,
    height: H,
    bboxSource: [BASE_E, BASE_N, BASE_E + W, BASE_N + H],
    projCrs: 'EPSG:31984',
    values: vals,
    noDataValue: -9999,
    verticalDatum: 'Não informado no GeoTIFF',
    verticalDatumDeclared: false,
  });
}

test('1. Polygon, MultiPolygon com furo, geometrias inválidas/não poligonais e área em EPSG:31984', () => {
  const poly = rectWgs84(10, 10, 30, 20); // 20 x 10 = 200 m²
  poly.properties = {COD: 'B-POLY', ALT: 12.5};

  // MultiPolygon: 20x10 (200 m²) com furo 4x5 (20 m²) + anexo 10x10 (100 m²) = 280 m²
  const outer1 = rectWgs84(40, 10, 60, 20).geometry.coordinates[0];
  const hole1 = rectWgs84(44, 12, 48, 17).geometry.coordinates[0];
  const outer2 = rectWgs84(65, 10, 75, 20).geometry.coordinates[0];
  const multi: Feature<MultiPolygon> = {
    type: 'Feature',
    geometry: {type: 'MultiPolygon', coordinates: [[outer1, hole1], [outer2]]},
    properties: {COD: 'B-MULTI', ALT: 800}, // testado em cm no próximo teste; aqui em m será > 600 -> inválido
  };

  const invalidLine: Feature<Geometry> = {
    type: 'Feature',
    geometry: {type: 'LineString', coordinates: [sirgasUtm24SToWgs84(BASE_E, BASE_N), sirgasUtm24SToWgs84(BASE_E + 10, BASE_N)]},
    properties: {COD: 'L-1'},
  };
  const invalidEmpty: Feature<Geometry> = {
    type: 'Feature',
    geometry: {type: 'Polygon', coordinates: []},
    properties: {COD: 'E-1'},
  };

  assert.ok(Math.abs(computePolygonAreaEpsg31984(poly.geometry) - 200) < 0.5);
  assert.ok(Math.abs(computePolygonAreaEpsg31984(multi.geometry) - 280) < 1.0);

  const ds = buildRealBuildingsDataset({
    sourceKind: 'local-file',
    sourceLabel: 'Teste Local',
    crsLabel: 'EPSG:31984 → EPSG:4326',
    rawFeatures: [poly, multi, invalidLine, invalidEmpty],
    availableFields: ['COD', 'ALT'],
    mapping: {...DEFAULT_REAL_BUILDING_FIELD_MAPPING, idField: 'COD', heightField: 'ALT', heightUnit: 'm'},
    displaySettings: DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
  });

  assert.equal(ds.summary.validBuildingCount, 2);
  assert.equal(ds.summary.polygonCount, 1);
  assert.equal(ds.summary.multiPolygonCount, 1);
  assert.equal(ds.summary.unsupportedGeometryCount, 1);
  assert.equal(ds.summary.invalidGeometryCount, 1);
  assert.equal(ds.records[0].heightOrigin, 'measured');
  assert.equal(ds.records[0].heightM, 12.5);
  // ALT=800 m excede faixa física 600 m -> mantida em 2D como desconhecida
  assert.equal(ds.records[1].heightOrigin, 'unknown');
  assert.equal(ds.records[1].heightM, null);
});

test('2. Reprojeção EPSG:31984 ↔ EPSG:4326 e conversão de unidades (cm / ft)', () => {
  const e = BASE_E + 25;
  const n = BASE_N + 35;
  const [lng, lat] = sirgasUtm24SToWgs84(e, n);
  const back = wgs84ToSirgasUtm24S(lng, lat);
  assert.ok(Math.abs(back.easting - e) < 0.01);
  assert.ok(Math.abs(back.northing - n) < 0.01);

  const rawUtmFc = {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'Polygon' as const,
          coordinates: [[[BASE_E, BASE_N], [BASE_E + 10, BASE_N], [BASE_E + 10, BASE_N + 10], [BASE_E, BASE_N + 10], [BASE_E, BASE_N]]],
        },
        properties: {ID: 'U1', H_CM: '1500'},
      },
    ],
  };
  const reproj = reprojectFeatureCollectionTo4326(rawUtmFc, 'EPSG:31984');
  assert.equal(reproj.reprojected, true);

  const dsCm = buildRealBuildingsDataset({
    sourceKind: 'local-file',
    sourceLabel: 'Teste CM',
    crsLabel: reproj.crsLabel,
    rawFeatures: reproj.data.features,
    availableFields: ['ID', 'H_CM'],
    mapping: {...DEFAULT_REAL_BUILDING_FIELD_MAPPING, idField: 'ID', heightField: 'H_CM', heightUnit: 'cm'},
    displaySettings: DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
  });
  assert.equal(dsCm.records[0].heightM, 15);
  assert.equal(dsCm.records[0].heightOrigin, 'measured');
});

test('3. Alturas nulas, cotaMDS com MDT local (sem usar cotaMDS como altura), pavimentos e hipótese visual', () => {
  const mdt = makeMdt(); // cota = 10.0 m
  const bValidCota = rectWgs84(10, 10, 20, 20);
  bValidCota.properties = {OBJECTID: 1, cotaMDS: 24.5};
  const bInvalidCota = rectWgs84(25, 10, 35, 20);
  bInvalidCota.properties = {OBJECTID: 2, cotaMDS: 8.0}; // <= MDT (10 m)
  const bNullCota = rectWgs84(40, 10, 50, 20);
  bNullCota.properties = {OBJECTID: 3, cotaMDS: null};
  const bFloors = rectWgs84(55, 10, 65, 20);
  bFloors.properties = {OBJECTID: 4, PAV: 5};
  const bEmpty = rectWgs84(70, 10, 80, 20);
  bEmpty.properties = {OBJECTID: 5};

  // Sem estimativa por pavimentos e sem hipótese visual (padrão honesto)
  const dsStrict = buildRealBuildingsDataset({
    sourceKind: 'pmv-public',
    sourceLabel: 'PMV ID 20',
    crsLabel: 'EPSG:31984 → EPSG:4326',
    rawFeatures: [bValidCota, bInvalidCota, bNullCota, bFloors, bEmpty],
    availableFields: ['OBJECTID', 'cotaMDS', 'PAV'],
    mapping: {...DEFAULT_REAL_BUILDING_FIELD_MAPPING, idField: 'OBJECTID', cotaMdsField: 'cotaMDS', floorsField: 'PAV'},
    displaySettings: DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
    localMdtDataset: mdt,
  });
  assert.equal(dsStrict.records[0].heightOrigin, 'derived-cotamds-mdt');
  assert.equal(dsStrict.records[0].heightM, 14.5); // 24.5 - 10.0
  assert.equal(dsStrict.records[0].baseElevationM, 10);
  assert.equal(dsStrict.records[0].topElevationM, 24.5);
  assert.equal(dsStrict.records[0].qualityLevel, 'partial'); // datum não declarado!
  assert.equal(dsStrict.records[1].heightOrigin, 'unknown');
  assert.equal(dsStrict.records[1].heightM, null);
  assert.equal(dsStrict.records[2].heightOrigin, 'unknown');
  assert.equal(dsStrict.records[3].floors, 5);
  assert.equal(dsStrict.records[3].floorsDocumented, true);
  assert.equal(dsStrict.records[3].heightOrigin, 'unknown'); // não inventa altura!
  assert.equal(dsStrict.mapGeoJson.features[3].properties?._rb_has_3d, false);
  assert.equal(dsStrict.records[4].heightOrigin, 'unknown');

  // Sem MDT local: cotaMDS NÃO pode virar altura!
  const dsNoMdt = buildRealBuildingsDataset({
    sourceKind: 'pmv-public',
    sourceLabel: 'PMV ID 20',
    crsLabel: 'EPSG:31984 → EPSG:4326',
    rawFeatures: [bValidCota],
    availableFields: ['OBJECTID', 'cotaMDS'],
    mapping: suggestRealBuildingFieldMapping(['OBJECTID', 'cotaMDS'], 'pmv-public'),
    displaySettings: {...DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS, supportOnLocalMdt: false},
  });
  assert.equal(dsNoMdt.records[0].heightOrigin, 'unknown');
  assert.equal(dsNoMdt.records[0].heightM, null);
  assert.equal(dsNoMdt.records[0].cotaMdsM, 24.5);

  // Com estimativa por pavimentos + hipótese visual explicitamente ativadas
  const dsOptIn = buildRealBuildingsDataset({
    sourceKind: 'local-file',
    sourceLabel: 'Local',
    crsLabel: 'EPSG:4326',
    rawFeatures: [bFloors, bEmpty],
    availableFields: ['OBJECTID', 'PAV'],
    mapping: {...DEFAULT_REAL_BUILDING_FIELD_MAPPING, idField: 'OBJECTID', floorsField: 'PAV'},
    displaySettings: {
      ...DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
      estimateFromFloors: true,
      assumedFloorHeightM: 3.2,
      showVisualHypothesisForMissingHeight: true,
      visualHypothesisHeightM: 6,
    },
  });
  assert.equal(dsOptIn.records[0].heightOrigin, 'estimated-floors');
  assert.equal(dsOptIn.records[0].heightM, 16);
  assert.equal(dsOptIn.records[1].heightOrigin, 'visual-hypothesis');
  assert.equal(dsOptIn.records[1].heightM, 6);
  assert.equal(dsOptIn.mapGeoJson.features[1].properties?._rb_is_hypothesis, true);

  // Para arquivo local, suggestRealBuildingFieldMapping NÃO presume nomes de campos
  const localMap = suggestRealBuildingFieldMapping(['OBJECTID', 'cotaMDS', 'altura'], 'local-file');
  assert.equal(localMap.idField, '');
  assert.equal(localMap.cotaMdsField, '');
  assert.equal(localMap.heightField, '');
});

test('4. Associação espacial edificação × lote (único, parcial, múltiplos lotes e sem lote)', () => {
  const lotA = rectWgs84(0, 0, 20, 20);
  lotA.properties = {lotId: 'LA', inscricao: '01.01.001.0001'};
  const lotB = rectWgs84(20, 0, 40, 20);
  lotB.properties = {lotId: 'LB', inscricao: '01.01.001.0002'};

  const bInsideA = rectWgs84(2, 2, 10, 10);
  bInsideA.properties = {ID: 'E1'};
  const bCrossAB = rectWgs84(15, 4, 25, 14); // 50 m² em LA + 50 m² em LB
  bCrossAB.properties = {ID: 'E2'};
  const bOutside = rectWgs84(80, 80, 90, 90);
  bOutside.properties = {ID: 'E3'};

  const ds = buildRealBuildingsDataset({
    sourceKind: 'local-file',
    sourceLabel: 'Teste Lotes',
    crsLabel: 'EPSG:4326',
    rawFeatures: [bInsideA, bCrossAB, bOutside],
    availableFields: ['ID'],
    mapping: {...DEFAULT_REAL_BUILDING_FIELD_MAPPING, idField: 'ID'},
    displaySettings: DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
    lotFeatures: [lotA, lotB],
  });

  assert.equal(ds.summary.withLotMatchCount, 2);
  assert.equal(ds.summary.multiLotCount, 1);
  assert.equal(ds.summary.unmatchedLotCount, 1);
  assert.equal(ds.records[0].lotMatches.length, 1);
  assert.equal(ds.records[0].lotMatches[0].cadastralCode, '01.01.001.0001');
  assert.equal(ds.records[1].isMultiLot, true);
  assert.equal(ds.records[1].lotMatches.length, 2);
  assert.ok(Math.abs(ds.records[1].lotMatches[0].overlapPctOfBuilding - 50) < 2);
  assert.equal(ds.records[2].lotMatches.length, 0);
});

test('5. Fonte C (BDGIS bloqueio SQL direto), exportações, cache/cancelamento e renderização do painel', async () => {
  // Bloqueia acesso direto SQL Server pelo navegador
  const badSql = validateBdgisFutureConfig({
    ...DEFAULT_BDGIS_FUTURE_CONFIG,
    apiBaseUrl: 'mssql://servidor:1433/bdgis',
  });
  assert.equal(badSql.valid, false);
  const badHttp = validateBdgisFutureConfig({
    ...DEFAULT_BDGIS_FUTURE_CONFIG,
    apiBaseUrl: 'http://api-bdgis.orgao.gov.br',
  });
  assert.equal(badHttp.valid, false);
  const okHttps = validateBdgisFutureConfig({
    ...DEFAULT_BDGIS_FUTURE_CONFIG,
    apiBaseUrl: 'https://api-bdgis.orgao.gov.br',
  });
  assert.equal(okHttps.valid, true);

  // Cancelamento imediato e limpeza do cache
  clearRealBuildingsCache();
  assert.equal(getRealBuildingsCacheStats().entries, 0);
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(
    () =>
      fetchPmvBuildingsArcGis({
        bbox: [-40.32, -20.32, -40.31, -20.31],
        signal: ctrl.signal,
      }),
    (err: unknown) => err instanceof Error && /abort|cancel/i.test(`${err.name} ${err.message}`),
  );

  // Exportações GeoJSON/CSV com rastreabilidade e aviso metodológico
  const b1 = rectWgs84(10, 10, 20, 20);
  b1.properties = {COD: 'ED-01', ALT: 9.5};
  const ds = buildRealBuildingsDataset({
    sourceKind: 'local-file',
    sourceLabel: 'Cadastro Teste',
    crsLabel: 'EPSG:31984 → EPSG:4326',
    rawFeatures: [b1],
    availableFields: ['COD', 'ALT'],
    mapping: {...DEFAULT_REAL_BUILDING_FIELD_MAPPING, idField: 'COD', heightField: 'ALT'},
    displaySettings: DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
  });
  const gj = exportRealBuildingsGeoJson(ds);
  assert.equal(gj.features.length, 1);
  assert.equal(gj.features[0].properties?.origem_altura, 'measured');
  assert.ok(String(gj.features[0].properties?.aviso_metodologico).includes('NÃO equivale'));

  const csv = exportRealBuildingsCsv(ds);
  assert.ok(csv.includes('area_projecao_m2'));
  assert.ok(csv.includes('ED-01'));
  assert.ok(csv.includes('measured'));

  // Renderização SSR do painel Edificações Reais — Volumetria Urbana
  const html = renderToStaticMarkup(
    React.createElement(RealBuildingsPanel, {
      activeSourceKind: 'local-file',
      onChangeSourceKind: () => {},
      dataset: ds,
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      hasLocalMdt: true,
      localMdtName: 'SQL_mnt_clip.tif',
      localMdtVerticalDatumDeclared: false,
      mapping: ds.mapping,
      onUpdateMapping: () => {},
      displaySettings: DEFAULT_REAL_BUILDING_DISPLAY_SETTINGS,
      onUpdateDisplaySettings: () => {},
      selectedBuildingId: 'ED-01',
      onSelectBuilding: () => {},
      onLoadPmvViewport: () => {},
      onImportLocalFile: () => {},
      onCancelLoad: () => {},
      onRemoveDataset: () => {},
      onExportGeoJson: () => {},
      onExportCsv: () => {},
      bdgisFutureConfig: DEFAULT_BDGIS_FUTURE_CONFIG,
      onUpdateBdgisFutureConfig: () => {},
      envelopeAvailable: true,
      envelopeVisible: true,
      onToggleEnvelopeVisible: () => {},
      envelopeOpacity: 0.72,
      onChangeEnvelopeOpacity: () => {},
    }),
  );
  assert.ok(html.includes('Edificações Reais — Volumetria Urbana'));
  assert.ok(html.includes('REAL ≠ SIMUL.'));
  assert.ok(html.includes('real-building-inspector'));
  assert.ok(html.includes('Edificação ED-01'));
  assert.ok(html.includes('Envelope simulado 3D'));
});
