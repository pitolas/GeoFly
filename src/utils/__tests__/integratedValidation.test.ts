import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as THREE from 'three';
import type {Feature, Polygon} from 'geojson';
import {sirgasUtm24SToWgs84} from '../crs';
import {createSyntheticLocalMdtDataset} from '../localMdtRaster';
import {
  buildPlatformCutFillCsvText,
  buildPlatformCutFillGeoJson,
  buildPlatformCutFillGrid,
  buildPlatformCutFillJsonPayload,
  buildPlatformCutFillThreeGroup,
  evaluatePlatformCutFill,
} from '../platformCutFill';
import {
  DEFAULT_SLOPE_MODEL_PARAMS,
  buildAutoSectionLineCoords,
  buildSlopeCsvText,
  buildSlopeGeoJson,
  buildSlopeJsonPayload,
  buildSlopeThreeGroup,
  buildTechnicalSectionCsv,
  buildTechnicalSectionGeoJson,
  computeSlopeModel,
  computeSlopeTechnicalSection,
} from '../slopeModeling';
import {
  buildIntegratedConsistencyReport,
  detectStaleScenarios,
  validateTriMeshGeometry,
  validateVolumeIdentities,
} from '../integratedValidation';
import {buildDiagnostic3DSnapshot} from '../render3dAudit';
import {Diagnostics3DPanel} from '../../components/Diagnostics3DPanel';
import type {BuildableEnvelopeResult, Terrain3DSettings} from '../../types/geoarch';

const BASE_UTM_E = 363400;
const BASE_UTM_N = 7753100;

function makeSlopedDataset() {
  // Grade 160x160 m em resolução nativa de 1 m (EPSG:31984)
  const W = 160;
  const H = 160;
  const vals = new Float32Array(W * H);
  for (let r = 0; r < H; r += 1) {
    // linha 0 = topo/Norte (y = BASE_UTM_N + 160), linha H-1 = Sul (y = BASE_UTM_N)
    const yLocal = H - 1 - r;
    for (let c = 0; c < W; c += 1) {
      // Inclinação suave para Leste/Norte + pequena área NoData no canto extremo
      if (r < 4 && c < 4) vals[r * W + c] = -9999;
      else vals[r * W + c] = 8 + c * 0.04 + yLocal * 0.05;
    }
  }
  return createSyntheticLocalMdtDataset({
    id: 'mdt-pmv-test-0143',
    fileName: 'SQL_mnt_clip.tif',
    width: W,
    height: H,
    bboxSource: [BASE_UTM_E, BASE_UTM_N, BASE_UTM_E + W, BASE_UTM_N + H],
    projCrs: 'EPSG:31984',
    values: vals,
    noDataValue: -9999,
    verticalDatum: 'Não informado no GeoTIFF (não presumido como EGM96)',
    verticalDatumDeclared: false,
  });
}

function makeAsymmetricLotWgs84(): Feature<Polygon> {
  // Lote ~9.938 m² com recorte assimétrico no Norte (para detectar espelhamento N↔S!)
  const ringUtm: Array<[number, number]> = [
    [BASE_UTM_E + 30, BASE_UTM_N + 30], // SW
    [BASE_UTM_E + 130, BASE_UTM_N + 30], // SE
    [BASE_UTM_E + 130, BASE_UTM_N + 120], // NE
    [BASE_UTM_E + 65, BASE_UTM_N + 145], // pico deslocado ao NORTE (+y)
    [BASE_UTM_E + 30, BASE_UTM_N + 105], // NW
    [BASE_UTM_E + 30, BASE_UTM_N + 30],
  ];
  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [ringUtm.map(([e, n]) => sirgasUtm24SToWgs84(e, n))],
    },
    properties: {lotId: 'LOT-03030180143', cadastralCode: '03.03.018.0143'},
  };
}

function makeAsymmetricPlatformWgs84(): Feature<Polygon> {
  // Plataforma deslocada para o NORTE do centroide do lote (fácil checar sinal de Z no Three.js!)
  const ringUtm: Array<[number, number]> = [
    [BASE_UTM_E + 50, BASE_UTM_N + 70],
    [BASE_UTM_E + 110, BASE_UTM_N + 70],
    [BASE_UTM_E + 110, BASE_UTM_N + 120],
    [BASE_UTM_E + 60, BASE_UTM_N + 130], // extremidade NORTE
    [BASE_UTM_E + 50, BASE_UTM_N + 70],
  ];
  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [ringUtm.map(([e, n]) => sirgasUtm24SToWgs84(e, n))],
    },
    properties: {},
  };
}

function makeFakeEnvelopeAtNorth(): BuildableEnvelopeResult {
  const originWgs84 = sirgasUtm24SToWgs84(BASE_UTM_E + 80, BASE_UTM_N + 80);
  return {
    originWgs84,
    activeGeometryMode: 'adjusted-to-tp',
    tiers: [
      {
        tierIndex: 0,
        zoneCode: 'ZOP 4',
        zoneColor: '#0284c7',
        heightFromM: 0,
        tierHeightM: 15,
        // Coordenadas locais (east, north): deslocado +25 m para NORTE (+north -> -Z no Three.js!)
        footprintLocalMeters: [
          [
            [-10, 10],
            [10, 10],
            [10, 35],
            [-10, 35],
            [-10, 10],
          ],
        ],
        adjustedFootprintLocalMeters: [
          [
            [-10, 10],
            [10, 10],
            [10, 35],
            [-10, 35],
            [-10, 10],
          ],
        ],
      },
    ],
    mapGeoJson: {
      envelopes: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [[originWgs84, originWgs84, originWgs84, originWgs84]],
            },
            properties: {_env_base_height_m: 0, _env_height_m: 15},
          },
        ],
      },
    },
  } as unknown as BuildableEnvelopeResult;
}

test('1. Lote 03.03.018.0143: identidades de volume, malhas sem NaN/inválidos, seções e exportações em todos os modos de cota', async () => {
  const ds = makeSlopedDataset();
  const lot = makeAsymmetricLotWgs84();
  const platFeat = makeAsymmetricPlatformWgs84();
  const grid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainFeature: platFeat,
    domainKind: 'adjusted-to-tp',
    allowResampledApprox: true,
    maxCells: 10000,
  });

  // Testa modos min, mean, max, balanced e manual
  for (const mode of ['min', 'mean', 'max', 'balanced', 'manual'] as const) {
    const platRes = evaluatePlatformCutFill({
      grid,
      lotId: 'LOT-03030180143',
      cadastralCode: '03.03.018.0143',
      elevationMode: mode,
      manualElevationM: 14.5,
      buildingHeightM: 15,
    });
    assert.ok(Number.isFinite(platRes.platformElevationM));
    assert.ok(platRes.summary.cutVolumeInSituM3 >= 0 && platRes.summary.fillVolumeCompactedM3 >= 0);

    // Exportações plataforma
    assert.ok(buildPlatformCutFillJsonPayload(platRes).disclaimer.length > 10);
    assert.ok(buildPlatformCutFillCsvText(platRes).includes('cota_plataforma_m'));
    assert.ok(buildPlatformCutFillGeoJson(platRes).type === 'FeatureCollection');
  }

  // Modelagem de taludes no modo equilíbrio (corte + aterro simultâneos)
  const platBal = evaluatePlatformCutFill({
    grid,
    lotId: 'LOT-03030180143',
    cadastralCode: '03.03.018.0143',
    elevationMode: 'balanced',
    manualElevationM: 0,
    buildingHeightM: 15,
  });
  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platBal,
    platformFeature: platFeat,
    lotFeature: lot,
    slopeParams: {
      ...DEFAULT_SLOPE_MODEL_PARAMS,
      cutSlopeHPerV: 1.5,
      fillSlopeHPerV: 2.0,
      maxSearchDistanceM: 18,
    },
    allowResampledApprox: true,
  });

  // Identidades obrigatórias de volume
  const volCheck = validateVolumeIdentities(slopeRes);
  assert.equal(volCheck.valid, true, JSON.stringify(volCheck));

  // Integridade geométrica das malhas
  for (const [key, buf] of [
    ['terrain', slopeRes.meshes.terrain],
    ['cutSlopes', slopeRes.meshes.cutSlopes],
    ['fillSlopes', slopeRes.meshes.fillSlopes],
  ] as const) {
    const audit = validateTriMeshGeometry(buf, key);
    assert.equal(audit.invalidIndexTriangles, 0, `${key} invalid indices`);
    assert.equal(audit.nonFiniteVertices, 0, `${key} NaN vertices`);
  }

  // Seção técnica longitudinal e transversal
  const longLine = buildAutoSectionLineCoords(platFeat, 'longitudinal');
  const sec = await computeSlopeTechnicalSection({
    dataset: ds,
    platformFeature: platFeat,
    lotFeature: lot,
    lineCoordsWgs84: longLine,
    kind: 'longitudinal',
    label: 'Seção Longitudinal AA',
    platformElevationM: platBal.platformElevationM,
    slopeParams: slopeRes.params,
    allowResampledApprox: true,
  });
  assert.ok(sec.points.length >= 2);
  assert.equal(sec.platformElevationM, platBal.platformElevationM);
  assert.ok(buildTechnicalSectionCsv(sec).includes('distancia_h_m'));
  assert.ok(buildTechnicalSectionGeoJson(sec).features.length >= 1);

  // Exportações de taludes
  const jsonPayload = buildSlopeJsonPayload(slopeRes);
  assert.equal(jsonPayload.volumes.totalCutM3, slopeRes.volumes.totalCutM3);
  assert.ok(buildSlopeCsvText(slopeRes).includes('corte_total_m3'));
  assert.ok(buildSlopeGeoJson(slopeRes).type === 'FeatureCollection');
});

test('2. Alinhamento 3D/GLB sem espelhamento Norte↔Sul em platform_slab e envelope_* (1×, 2× e 3×)', async () => {
  const ds = makeSlopedDataset();
  const lot = makeAsymmetricLotWgs84();
  const platFeat = makeAsymmetricPlatformWgs84();
  const envRes = makeFakeEnvelopeAtNorth();

  const grid = await buildPlatformCutFillGrid({
    dataset: ds,
    domainFeature: platFeat,
    domainKind: 'adjusted-to-tp',
    allowResampledApprox: true,
    maxCells: 10000,
  });
  const platRes = evaluatePlatformCutFill({
    grid,
    lotId: 'LOT-03030180143',
    cadastralCode: '03.03.018.0143',
    elevationMode: 'balanced',
    manualElevationM: 0,
    buildingHeightM: 15,
  });

  // Plataforma tem pico em north = +50 m relativo a origin (BASE_UTM_N + 80) -> DEVE estar em Z < 0 (Norte)!
  const platGroup = buildPlatformCutFillThreeGroup({
    result: platRes,
    grid,
    envelopeResult: envRes,
  });
  const platSlab = platGroup.getObjectByName('platform_slab') as THREE.Mesh;
  const platEnv = platGroup.getObjectByName('envelope_ZOP 4_t0') as THREE.Mesh;
  assert.ok(platSlab);
  assert.ok(platEnv);

  const platBox = new THREE.Box3().setFromObject(platSlab);
  const envBox = new THREE.Box3().setFromObject(platEnv);
  // Envelope foi definido em north ∈ [10, 35] -> em Three.js (-Z Norte), Z DEVE estar em [-35, -10]!
  assert.ok(Math.abs(envBox.min.z - -35) < 0.05, `envBox.min.z esperado -35, obtido ${envBox.min.z}`);
  assert.ok(Math.abs(envBox.max.z - -10) < 0.05, `envBox.max.z esperado -10, obtido ${envBox.max.z}`);
  // Plataforma tem extremidade norte em BASE_UTM_N + 130 (origin = +80) -> Z min ≈ -50!
  assert.ok(platBox.min.z < -40, `platBox.min.z esperado < -40 (Norte), obtido ${platBox.min.z}`);
  assert.ok(Math.abs(envBox.min.y - platRes.platformElevationM) < 0.05);

  const slopeRes = await computeSlopeModel({
    dataset: ds,
    platformResult: platRes,
    platformFeature: platFeat,
    lotFeature: lot,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
    allowResampledApprox: true,
  });

  // Testa exagero visual 1×, 2× e 3×: escala Y sem alterar volumes numéricos nem inverter Z!
  const baseCut = slopeRes.volumes.totalCutM3;
  for (const exag of [1, 2, 3]) {
    const sg = buildSlopeThreeGroup({
      result: slopeRes,
      platformGrid: grid,
      envelopeResult: envRes,
      visibility: {verticalExaggerationVisualOnly: exag},
    });
    const slab = sg.getObjectByName('platform_slab') as THREE.Mesh;
    const envMesh = sg.getObjectByName('envelope_ZOP 4_t0') as THREE.Mesh;
    const sBox = new THREE.Box3().setFromObject(slab);
    const eBox = new THREE.Box3().setFromObject(envMesh);
    assert.ok(Math.abs(sBox.max.y - platRes.platformElevationM * exag) < 0.05);
    assert.ok(Math.abs(eBox.min.z - -35) < 0.05);
    assert.ok(Math.abs(eBox.max.z - -10) < 0.05);
    assert.equal(slopeRes.volumes.totalCutM3, baseCut);
  }
});

test('3. Detecção de resultados obsoletos e renderização do painel Consistência Geométrica e Altimétrica', () => {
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

  // Detecta stale quando talude tem cota/lote/MDT divergentes
  const reasons = detectStaleScenarios({
    selectedLotId: 'LOT-B',
    activeLocalMdtIds: ['mdt-novo'],
    activeLocalMdtSourceNames: ['SQL_mnt_clip_novo.tif'],
    platformCutFillResult: {
      lotId: 'LOT-A',
      sourceName: 'SQL_mnt_clip_antigo.tif',
      platformElevationM: 12.0,
      domainKind: 'adjusted-to-tp',
    } as never,
    slopeModelResult: {
      lotId: 'LOT-A',
      sourceName: 'SQL_mnt_clip_antigo.tif',
      platformElevationM: 10.0,
      domainKind: 'lot',
      params: {...DEFAULT_SLOPE_MODEL_PARAMS, cutSlopeHPerV: 1.0},
    } as never,
    slopeParams: {...DEFAULT_SLOPE_MODEL_PARAMS, cutSlopeHPerV: 2.0},
    activeSlopeSection: {platformElevationM: 9.0} as never,
  });
  assert.ok(reasons.length >= 4, `esperado >=4 motivos stale, obtido ${reasons.length}`);

  const report = buildIntegratedConsistencyReport({
    selectedLotId: 'LOT-03030180143',
    activeDemSource: null,
    preferredLocalMdtLayer: null,
    activeLocalMdtIds: [],
    hasNativeMdtHandle: false,
    terrainEnabled: false,
    buildableEnvelopeResult: null,
    envelopeGroundElevationM: 0,
    lotMeanMdtElevationM: null,
    platformCutFillResult: null,
    slopeModelResult: null,
    slopeParams: DEFAULT_SLOPE_MODEL_PARAMS,
    activeSlopeSection: null,
  });
  assert.ok(report.unavailableCount >= 5);
  assert.ok(report.disclaimer.includes('não substitui projeto executivo'));

  const snap = buildDiagnostic3DSnapshot({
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

  const closedHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {
      snapshot: snap,
      consistencyReport: report,
      defaultOpen: true,
      defaultConsistencyOpen: false,
    }),
  );
  assert.ok(closedHtml.includes('Consistência Geométrica e Altimétrica'));
  assert.equal(closedHtml.includes('diagnostics-consistency-body'), false);

  const openHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {
      snapshot: snap,
      consistencyReport: report,
      defaultOpen: true,
      defaultConsistencyOpen: true,
    }),
  );
  assert.ok(openHtml.includes('diagnostics-consistency-body'));
  assert.ok(openHtml.includes('Indisp.'));
  assert.ok(openHtml.includes('não substitui projeto executivo'));
});
