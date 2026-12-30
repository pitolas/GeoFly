import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as THREE from 'three';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import {sirgasUtm24SToWgs84} from '../crs';
import {createSyntheticLocalMdtDataset} from '../localMdtRaster';
import {
  COTA_MDS_DISCLAIMER,
  DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
  buildCotaMdsThreeGroup,
  collectPolygonInteriorSamplePoints,
  computeCotaMdsVolumetryBatch,
  computePercentileSorted,
  computeTerrainRefStats,
  evaluateSingleBuildingCotaMds,
  exportCotaMdsCsv,
  exportCotaMdsGeoJson,
  exportCotaMdsGlb,
  exportCotaMdsJsonPayload,
  findExactCotaMdsFieldName,
} from '../cotaMdsVolumetry';
import {CotaMdsVolumetrySection} from '../../components/CotaMdsVolumetrySection';
import {Diagnostics3DPanel} from '../../components/Diagnostics3DPanel';
import type {LocalMdtLayerConfig} from '../../types/geoarch';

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

const BASE_E = 363500;
const BASE_N = 7753200;

function rectWgs84(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  props: Record<string, unknown> = {},
): Feature<Polygon> {
  const ring = [
    [BASE_E + x0, BASE_N + y0],
    [BASE_E + x1, BASE_N + y0],
    [BASE_E + x1, BASE_N + y1],
    [BASE_E + x0, BASE_N + y1],
    [BASE_E + x0, BASE_N + y0],
  ].map(([e, n]) => sirgasUtm24SToWgs84(e, n));
  return {
    type: 'Feature',
    geometry: {type: 'Polygon', coordinates: [ring]},
    properties: props,
  };
}

function makeMdt(opts?: {
  width?: number;
  height?: number;
  fillFn?: (col: number, row: number, w: number, h: number) => number;
  verticalDatum?: string;
  verticalDatumDeclared?: boolean;
}) {
  const W = opts?.width ?? 120;
  const H = opts?.height ?? 120;
  const vals = new Float32Array(W * H);
  for (let r = 0; r < H; r += 1) {
    for (let c = 0; c < W; c += 1) {
      vals[r * W + c] = opts?.fillFn ? opts.fillFn(c, r, W, H) : 5.0;
    }
  }
  return createSyntheticLocalMdtDataset({
    id: 'mdt-test-9292',
    fileName: 'SQL_mnt_clip.tif',
    width: W,
    height: H,
    bboxSource: [BASE_E, BASE_N, BASE_E + W, BASE_N + H],
    projCrs: 'EPSG:31984',
    values: vals,
    noDataValue: -9999,
    verticalDatum: opts?.verticalDatum ?? 'Não informado no GeoTIFF',
    verticalDatumDeclared: opts?.verticalDatumDeclared ?? false,
  });
}

test('1. Regra altimétrica fundamental: MDT=5 m e cotaMDS=25 m -> altura 20 m (JAMAIS 30 m)', async () => {
  const mdt = makeMdt({fillFn: () => 5.0});
  const bldg = rectWgs84(10, 10, 30, 20, {OBJECTID: 101, cotaMDS: 25.0}); // 20 x 10 = 200 m²

  const res = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'Dados Abertos PMV — Edificações (ID 20)',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'mean'},
  });

  assert.equal(res.buildings.length, 1);
  const rec = res.buildings[0];
  assert.equal(rec.cotaMdsOriginalM, 25.0);
  assert.equal(rec.cotaTerrenoReferenciaM, 5.0);
  assert.equal(rec.alturaEstimadaM, 20.0);
  assert.equal(rec.absoluteTopElevationM, 25.0);
  assert.notEqual(rec.absoluteTopElevationM, 30.0); // jamais MDT + cotaMDS!
  assert.ok(Math.abs((rec.volumeAproximadoM3 ?? 0) - 200 * 20) < 25);
  assert.equal(rec.statusEstimativa, 'exploratory');
  assert.equal(rec.compatibilidadeVertical, 'unproven');

  const mf = res.mapGeoJson.features[0];
  assert.equal(mf.properties?._rb_has_3d, true);
  assert.equal(mf.properties?._rb_base_m, 5.0);
  assert.equal(mf.properties?._rb_top_m, 25.0);
  assert.equal(mf.properties?._rb_height_m, 20.0);
});

test('2. Preservação da grafia exata cotaMDS e fallback case-insensitive', () => {
  assert.equal(findExactCotaMdsFieldName(['OBJECTID', 'cotaMDS', 'area']), 'cotaMDS');
  assert.equal(findExactCotaMdsFieldName(['OBJECTID', 'COTAMDS']), 'COTAMDS');
  assert.equal(findExactCotaMdsFieldName(['OBJECTID', 'cota_mds']), 'cota_mds');
  assert.equal(findExactCotaMdsFieldName(['OBJECTID', 'cotaMDS'], 'cotaMDS'), 'cotaMDS');
  assert.equal(findExactCotaMdsFieldName(['OBJECTID', 'altura']), null);
});

test('3. Terreno plano vs inclinado e todos os 5 métodos de cota de referência', async () => {
  // Terreno variando linearmente de 10 m (oeste) a 20 m (leste)
  const mdt = makeMdt({
    width: 100,
    height: 100,
    fillFn: (c) => 10 + (c / 100) * 10,
  });
  const bldg = rectWgs84(10, 10, 90, 90, {OBJECTID: 202, cotaMDS: 35.0});

  const statsSample = [10, 12, 14, 16, 18, 20];
  assert.equal(computePercentileSorted(statsSample, 50), 15);
  assert.equal(computePercentileSorted(statsSample, 25), 11.5 * 1 + 1); // 12.5

  const resMin = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'min'},
  });
  const resMean = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'mean'},
  });
  const resMedian = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'median'},
  });
  const resPct = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'percentile', percentile: 25},
  });
  const resManual = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'manual', manualElevationM: 12.0},
  });

  const rMin = resMin.buildings[0];
  const rMean = resMean.buildings[0];
  const rMedian = resMedian.buildings[0];
  const rPct = resPct.buildings[0];
  const rManual = resManual.buildings[0];

  assert.ok((rMin.mdtAmplitudeM ?? 0) >= 5.0);
  assert.ok(rMin.avisosMetodologicos.some((w) => w.includes('Terreno inclinado')));
  assert.ok((rMin.cotaTerrenoReferenciaM ?? 99) < (rPct.cotaTerrenoReferenciaM ?? 0));
  assert.ok((rPct.cotaTerrenoReferenciaM ?? 99) < (rMean.cotaTerrenoReferenciaM ?? 0));
  assert.ok(Math.abs((rMedian.cotaTerrenoReferenciaM ?? 0) - 15) < 1.5);
  assert.equal(rManual.cotaTerrenoReferenciaM, 12.0);
  assert.equal(rManual.alturaEstimadaM, 23.0);
});

test('4. cotaMDS ausente, nula ou inválida e cotaMDS <= terreno (negativa preservada sem zerar)', () => {
  const terrainStats = computeTerrainRefStats({
    elevations: [15, 15, 15, 15],
    noDataCount: 0,
    outsideCount: 0,
    method: 'mean',
    percentile: 50,
    manualElevationM: 0,
  });

  const missing = evaluateSingleBuildingCotaMds({
    featureId: 'B-NULL',
    sourceLayerName: 'PMV',
    cotaMdsOriginalM: null,
    areaProjecaoM2: 100,
    terrainStats,
    mdtVerticalDatumDeclared: false,
    volParams: DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
  });
  assert.equal(missing.statusEstimativa, 'unavailable');
  assert.equal(missing.alturaEstimadaM, null);
  assert.equal(missing.volumeAproximadoM3, null);

  const zeroDiff = evaluateSingleBuildingCotaMds({
    featureId: 'B-ZERO',
    sourceLayerName: 'PMV',
    cotaMdsOriginalM: 15.0,
    areaProjecaoM2: 100,
    terrainStats,
    mdtVerticalDatumDeclared: false,
    volParams: DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
  });
  assert.equal(zeroDiff.statusEstimativa, 'inconsistent');
  assert.equal(zeroDiff.compatibilidadeVertical, 'incompatible');
  assert.equal(zeroDiff.alturaEstimadaM, 0);
  assert.equal(zeroDiff.volumeAproximadoM3, null);

  const negative = evaluateSingleBuildingCotaMds({
    featureId: 'B-NEG',
    sourceLayerName: 'PMV',
    cotaMdsOriginalM: 11.5,
    areaProjecaoM2: 100,
    terrainStats,
    mdtVerticalDatumDeclared: false,
    volParams: DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
  });
  assert.equal(negative.statusEstimativa, 'inconsistent');
  assert.equal(negative.compatibilidadeVertical, 'incompatible');
  // Negativo preservado bruto (jamais clampeado para 0!)
  assert.equal(negative.alturaEstimadaM, -3.5);
  assert.equal(negative.volumeAproximadoM3, null);
});

test('5. Cobertura parcial, NoData e pontos fora do MDT bloqueiam estimativa abaixo do mínimo', async () => {
  const mdt = makeMdt({
    width: 100,
    height: 100,
    fillFn: (c) => (c < 30 ? 8.0 : -9999), // apenas 30% válido
  });
  const bldgInsideNoData = rectWgs84(10, 10, 90, 90, {OBJECTID: 301, cotaMDS: 20.0});
  const bldgOutside = rectWgs84(110, 10, 130, 30, {OBJECTID: 302, cotaMDS: 20.0});

  const res = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldgInsideNoData, bldgOutside],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'mean', minCoveragePct: 60},
  });

  const r1 = res.buildings[0];
  assert.equal(r1.statusEstimativa, 'unavailable');
  assert.ok(r1.mdtCoveragePct < 60);
  assert.ok(r1.noDataSampleCount > 0);
  assert.equal(r1.alturaEstimadaM, null);

  const r2 = res.buildings[1];
  assert.equal(r2.statusEstimativa, 'unavailable');
  assert.equal(r2.mdtCoveragePct, 0);
  assert.ok(r2.outsideSampleCount > 0);

  // Caso cobertura suficiente (minCoveragePct: 20)
  const resLowMin = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldgInsideNoData],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'mean', minCoveragePct: 20},
  });
  assert.equal(resLowMin.buildings[0].statusEstimativa, 'exploratory');
  assert.equal(resLowMin.buildings[0].alturaEstimadaM, 12.0);
});

test('6. MultiPolygon e Polygon com furo interno respeitam área líquida e amostragem', async () => {
  const mdt = makeMdt({
    width: 120,
    height: 120,
    fillFn: (c, r) => (c >= 20 && c <= 30 && r >= 20 && r <= 30 ? 999 : 6.0), // pico dentro do furo!
  });

  // Externa 20x20 (400 m²) com furo 10x10 (100 m²) = 300 m² + anexo 10x10 (100 m²) = 400 m²
  const outer1 = rectWgs84(15, 15, 35, 35).geometry.coordinates[0];
  const hole1 = rectWgs84(20, 20, 30, 30).geometry.coordinates[0];
  const outer2 = rectWgs84(45, 15, 55, 25).geometry.coordinates[0];
  const multi: Feature<MultiPolygon> = {
    type: 'Feature',
    geometry: {type: 'MultiPolygon', coordinates: [[outer1, hole1], [outer2]]},
    properties: {OBJECTID: 401, cotaMDS: 18.0},
  };

  const samplePts = collectPolygonInteriorSamplePoints(multi, 1, 64);
  assert.ok(samplePts.length > 0);

  const resMean = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [multi],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    volParams: {terrainRefMethod: 'mean'},
  });
  const rec = resMean.buildings[0];
  assert.ok(Math.abs(rec.areaProjecaoM2 - 400) < 2.0);
  // Nenhum ponto amostrado deve cair dentro do furo (999 m) -> média deve permanecer 6.0 m!
  assert.equal(rec.cotaTerrenoReferenciaM, 6.0);
  assert.equal(rec.alturaEstimadaM, 12.0);
  assert.ok(Math.abs((rec.volumeAproximadoM3 ?? 0) - 4800) < 30);
});

test('7. Agregações territoriais proporcionais (lote, quadra, bairro, área de estudo) sem dupla contagem', async () => {
  const mdt = makeMdt({fillFn: () => 5.0});
  // Edificação de 20x10 (200 m²) cruzando dois lotes ao meio (100 m² cada)
  const bldg = rectWgs84(20, 20, 40, 30, {OBJECTID: 501, cotaMDS: 15.0}); // h=10m, vol=2000 m³
  const lotA = rectWgs84(10, 10, 30, 40, {lotId: 'LA', inscricao: '01.01.001'});
  const lotB = rectWgs84(30, 10, 50, 40, {lotId: 'LB', inscricao: '01.01.002'});
  const block1 = rectWgs84(10, 10, 50, 40, {nome: 'Quadra 1'});
  const neigh1 = rectWgs84(0, 0, 80, 80, {nome: 'Bairro Centro'});
  const study1 = rectWgs84(0, 0, 80, 80, {nome: 'Área Teste'});

  const res = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
    lotFeatures: [lotA, lotB],
    blockFeatures: [block1],
    neighborhoodFeatures: [neigh1],
    studyAreaFeature: study1,
  });

  assert.equal(res.buildings[0].isMultiLot, true);
  assert.equal(res.aggregations.lot.length, 2);
  const sumLotArea = res.aggregations.lot.reduce((a, r) => a + r.sumFootprintAreaM2, 0);
  const sumLotVol = res.aggregations.lot.reduce((a, r) => a + r.sumApproxVolumeM3, 0);
  // Sem dupla contagem: soma dos lotes = edificação inteira (~200 m², ~2000 m³)
  assert.ok(Math.abs(sumLotArea - res.buildings[0].areaProjecaoM2) < 1.5);
  assert.ok(Math.abs(sumLotVol - (res.buildings[0].volumeAproximadoM3 ?? 0)) < 15);

  assert.equal(res.aggregations.block.length, 1);
  assert.equal(res.aggregations.neighborhood.length, 1);
  assert.equal(res.aggregations.studyArea.length, 1);
  assert.ok(
    Math.abs(res.aggregations.studyArea[0].sumApproxVolumeM3 - (res.buildings[0].volumeAproximadoM3 ?? 0)) < 15,
  );
});

test('8. Exagero visual (1x/2x/3x), orientação Norte-Sul (+X Leste, +Y Cima, -Z Norte) e furos em Three.js/GLB', async () => {
  const mdt = makeMdt({fillFn: () => 5.0});
  // Edificação ao NORTE da origem (y: 40..60) e ao LESTE (x: 40..50) com furo
  const outer = rectWgs84(40, 40, 60, 60).geometry.coordinates[0];
  const hole = rectWgs84(46, 46, 54, 54).geometry.coordinates[0];
  const bldgNorth: Feature<Polygon> = {
    type: 'Feature',
    geometry: {type: 'Polygon', coordinates: [outer, hole]},
    properties: {OBJECTID: 601, cotaMDS: 25.0},
  };
  const bldgSouth = rectWgs84(10, 10, 20, 20, {OBJECTID: 602, cotaMDS: 15.0});

  const res = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldgNorth, bldgSouth],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
  });

  const g1 = buildCotaMdsThreeGroup({result: res, verticalExaggerationVisualOnly: 1});
  const g2 = buildCotaMdsThreeGroup({result: res, verticalExaggerationVisualOnly: 2});
  const g3 = buildCotaMdsThreeGroup({result: res, verticalExaggerationVisualOnly: 3});

  const mNorth1 = g1.children.find((c) => c.name === 'bldg_601') as THREE.Mesh;
  const mSouth1 = g1.children.find((c) => c.name === 'bldg_602') as THREE.Mesh;
  const mNorth2 = g2.children.find((c) => c.name === 'bldg_601') as THREE.Mesh;
  const mNorth3 = g3.children.find((c) => c.name === 'bldg_601') as THREE.Mesh;

  assert.ok(mNorth1 && mSouth1 && mNorth2 && mNorth3);
  const boxN1 = new THREE.Box3().setFromObject(mNorth1);
  const boxS1 = new THREE.Box3().setFromObject(mSouth1);
  const boxN2 = new THREE.Box3().setFromObject(mNorth2);
  const boxN3 = new THREE.Box3().setFromObject(mNorth3);

  // Convenção +X Leste, +Y Cima, -Z Norte (sem espelhamento N↔S!)
  assert.ok(boxN1.max.x > boxS1.max.x, 'Edificação leste deve ter +X maior');
  assert.ok(boxN1.min.z < boxS1.min.z, 'Edificação norte deve ter Z mais negativo (-Z Norte)');

  // Exagero visual altera apenas Y geométrico, jamais userData analítico!
  assert.ok(Math.abs((boxN1.max.y - boxN1.min.y) - 20) < 0.05);
  assert.ok(Math.abs((boxN2.max.y - boxN2.min.y) - 40) < 0.05);
  assert.ok(Math.abs((boxN3.max.y - boxN3.min.y) - 60) < 0.05);
  assert.equal(mNorth3.userData.alturaEstimadaAnalyticalM, 20);
  assert.equal(mNorth3.userData.absoluteTopAnalyticalM, 25);

  // Exportação GLB válida (header magic 'glTF' = 0x46546c67) em escala técnica 1.0x
  const glb = await exportCotaMdsGlb({result: res});
  assert.ok(glb.byteLength > 100);
  const buf = new DataView(await glb.blob.arrayBuffer());
  assert.equal(buf.getUint32(0, true), 0x46546c67);
});

test('9. Compatibilidade vertical documental, exportações GeoJSON/CSV/JSON e separação de disclaimer', async () => {
  const mdtUnproven = makeMdt({verticalDatumDeclared: false});
  const mdtDeclared = makeMdt({
    verticalDatum: 'Imbituba / EPSG:5710 (confirmado)',
    verticalDatumDeclared: true,
  });
  const bldg = rectWgs84(10, 10, 20, 20, {OBJECTID: 701, cotaMDS: 22.0});

  const resExpl = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdtUnproven,
    volParams: {
      verticalDatumConfirmedByDoc: true,
      cotaMdsTopDefinitionConfirmed: true,
    },
  });
  // Mesmo se checkboxes estiverem marcados, se o GeoTIFF não declara datum vertical, permanece exploratory!
  assert.equal(resExpl.buildings[0].statusEstimativa, 'exploratory');
  assert.equal(resExpl.auditReport.verticalCompatibility, 'unproven');

  const resProven = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'PMV',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdtDeclared,
    volParams: {
      verticalDatumConfirmedByDoc: true,
      cotaMdsTopDefinitionConfirmed: true,
    },
  });
  assert.equal(resProven.buildings[0].statusEstimativa, 'technically-consistent');
  assert.equal(resProven.auditReport.verticalCompatibility, 'proven');

  const gj = exportCotaMdsGeoJson(resExpl);
  assert.equal(gj.features.length, 1);
  assert.equal(gj.features[0].properties?.cota_mds_original_m, 22);
  assert.equal(gj.features[0].properties?.altura_estimada_m, 17);
  assert.equal(gj.features[0].properties?.altitude_topo_absoluta_m, 22);

  const csv = exportCotaMdsCsv(resExpl);
  assert.ok(csv.includes('cota_mds_original_m;metodo_cota_referencia'));
  assert.ok(csv.includes('701;PMV;SQL_mnt_clip.tif;22.00;mean;5.00'));

  const json = exportCotaMdsJsonPayload(resExpl);
  assert.equal(json.formula, 'altura_estimada_m = cotaMDS - cota_terreno_referencia_m');
  assert.ok(json.rejectedWrongFormula.includes('rejeitada'));
  assert.equal(json.disclaimer, COTA_MDS_DISCLAIMER);
});

test('10. Cancelamento via AbortSignal e renderização SSR de CotaMdsVolumetrySection + Diagnostics3DPanel', async () => {
  const mdt = makeMdt();
  const bldg = rectWgs84(10, 10, 20, 20, {OBJECTID: 801, cotaMDS: 20.0});
  const aborted = new AbortController();
  aborted.abort();

  await assert.rejects(
    () =>
      computeCotaMdsVolumetryBatch({
        vectorSourceLabel: 'PMV',
        rawFeatures: [bldg],
        availableFields: ['OBJECTID', 'cotaMDS'],
        localMdtDataset: mdt,
        signal: aborted.signal,
      }),
    (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
  );

  const res = await computeCotaMdsVolumetryBatch({
    vectorSourceLabel: 'Dados Abertos PMV — ID 20',
    rawFeatures: [bldg],
    availableFields: ['OBJECTID', 'cotaMDS'],
    localMdtDataset: mdt,
  });

  const dummyMdtLayer: LocalMdtLayerConfig = {
    id: 'mdt-test-9292',
    metadata: mdt.metadata,
    visible: true,
    opacity: 0.9,
    palette: 'hypsometric',
    useAsTerrain3d: true,
  };

  const sectionHtml = renderToStaticMarkup(
    React.createElement(CotaMdsVolumetrySection, {
      hasBuildings: true,
      localMdtLayers: [dummyMdtLayer],
      selectedMdtId: dummyMdtLayer.id,
      onChangeSelectedMdtId: () => undefined,
      params: DEFAULT_COTA_MDS_VOLUMETRY_PARAMS,
      onUpdateParams: () => undefined,
      loading: false,
      progress: null,
      error: null,
      result: res,
      useThematicColors: true,
      onToggleUseThematicColors: () => undefined,
      selectedBuildingId: '801',
      onCompute: () => undefined,
      onCancel: () => undefined,
      onExportGeoJson: () => undefined,
      onExportCsv: () => undefined,
      onExportJson: () => undefined,
      onExportGlb: () => undefined,
      exportingGlb: false,
      defaultOpen: true,
    }),
  );

  assert.ok(sectionHtml.includes('Altimetria e Volumetria — cotaMDS × MDT'));
  assert.ok(sectionHtml.includes('Estimativa exploratória'));
  assert.ok(sectionHtml.includes('Volume geométrico aproximado'));

  const diagHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {
      snapshot: null,
      cotaMdsAuditReport: res.auditReport,
      defaultOpen: true,
      defaultCotaMdsOpen: true,
    }),
  );
  assert.ok(diagHtml.includes('Qualidade das Alturas (cotaMDS × MDT)'));
  assert.ok(diagHtml.includes('SQL_mnt_clip.tif'));
  assert.ok(diagHtml.includes('EPSG:31984'));
  assert.ok(diagHtml.includes('Não comprovada'));
});
