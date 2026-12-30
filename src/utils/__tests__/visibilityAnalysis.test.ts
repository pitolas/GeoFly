import assert from 'node:assert/strict';
import test from 'node:test';
import {deflateSync} from 'node:zlib';
import * as THREE from 'three';
import {
  DEFAULT_TERRAIN_SETTINGS,
  DEFAULT_VISIBILITY_SETTINGS,
} from '../../constants/basemaps';
import {
  clearDemTileCache,
} from '../../services/elevationDem';
import {
  buildVisibilityCsvContent,
  buildVisibilityGeoJsonPayload,
  prepareGdalViewshedGeoTiffSpec,
} from '../../services/exporters';
import {generateLosProfileSvg} from '../../services/svgExporter';
import type {
  DemSourceConfig,
  IntervisibilityPoint,
  LineOfSightResult,
  ViewshedResult,
} from '../../types/geoarch';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from '../crs';
import {createLocalMetricFrame} from '../explodedCoordinates';
import {createCirclePolygon} from '../spatialAnalysis';
import {
  buildGdalViewshedBackendPreview,
  buildViewshedRgbaPixels,
  buildViewshedVisiblePolygonsGeoJson,
  compareBrowserVsGdalReference,
  computeChordCurvatureDropMeters,
  computeGdalStyleDiscreteReferenceViewshed,
  computeIntervisibility,
  computeLineOfSight,
  computeTangentCurvatureDropMeters,
  computeViewshed,
  describeUrbanIsovistReadiness,
  evaluateLineOfSightFromSamples,
  prepareViewshedGridSpec,
  parseWgs84CoordInputs,
  type RawLosTerrainSample,
} from '../visibilityAnalysis';
import {
  buildVisibilityOverlayScene,
  clearVisibilitySceneGroup,
} from '../visibility3dScene';
import {computeViewshedFromElevationsGrid} from '../viewshedKernel';

// Utilitários locais de PNG Terrarium para testes reproduzíveis de DEM sem rede externa
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc);
  return chunk;
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): ArrayBuffer {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, width);
  ihdrDv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const scanlines = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const dst = y * (1 + width * 4);
    scanlines[dst] = 0;
    scanlines.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), dst + 1);
  }
  const compressed = deflateSync(scanlines);

  const chunks = [
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(compressed)),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

function elevationToTerrariumRgb(elevM: number): [number, number, number] {
  const v = elevM + 32768;
  const r = Math.floor(v / 256);
  const rem = v - r * 256;
  const g = Math.floor(rem);
  const b = Math.round((rem - g) * 256);
  return [
    Math.max(0, Math.min(255, r)),
    Math.max(0, Math.min(255, g)),
    Math.max(0, Math.min(255, b)),
  ];
}

function makeConstantTerrariumTilePng(elevM: number): ArrayBuffer {
  const width = 256;
  const height = 256;
  const rgba = new Uint8Array(width * height * 4);
  const [r, g, b] = elevationToTerrariumRgb(elevM);
  for (let i = 0; i < width * height; i += 1) {
    const off = i * 4;
    rgba[off] = r;
    rgba[off + 1] = g;
    rgba[off + 2] = b;
    rgba[off + 3] = 255;
  }
  return encodeRgbaPng(width, height, rgba);
}

/**
 * Tile Terrarium sintético que modela um espigão topográfico leste-oeste (Maciço / Fonte Grande)
 * quando amostrado em lat/lng ou pixels Y dentro do tile.
 */
function makeRidgeTerrariumTilePng(baseElevM: number, ridgePeakBoostM: number): ArrayBuffer {
  const width = 256;
  const height = 256;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const t = y / (height - 1);
    const ridge = ridgePeakBoostM * Math.exp(-Math.pow((t - 0.5) / 0.14, 2));
    const [r, g, b] = elevationToTerrariumRgb(baseElevM + ridge);
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      rgba[off] = r;
      rgba[off + 1] = g;
      rgba[off + 2] = b;
      rgba[off + 3] = 255;
    }
  }
  return encodeRgbaPng(width, height, rgba);
}

const TEST_DEM_SOURCE: DemSourceConfig = {
  id: 'aws-terrarium',
  name: 'Terrain Tiles (AWS Open Data · Terrarium)',
  origin: 'open-terrarium',
  modelKind: 'DEM',
  encoding: 'terrarium',
  tileUrlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  tileSize: 256,
  minZoom: 0,
  maxZoom: 15,
  nominalResolutionMeters: 30,
  verticalDatum: 'EGM96',
  attribution: 'Mapzen / AWS Open Data',
  limitations: 'DEM global aberto para teste controlado.',
  enabled: true,
};

function makeLinearRawSamples(
  obs: [number, number],
  tgt: [number, number],
  elevations: (number | null)[],
  totalDistMeters = 400,
): RawLosTerrainSample[] {
  const n = elevations.length;
  return elevations.map((elev, i) => {
    const t = i / (n - 1);
    return {
      lng: obs[0] + (tgt[0] - obs[0]) * t,
      lat: obs[1] + (tgt[1] - obs[1]) * t,
      distanceMeters: totalDistMeters * t,
      terrainElevationMeters: elev,
    };
  });
}

test('1. Estado inicial de visibilidade inicia vazio e validação manual WGS84 rejeita parciais/inválidos', () => {
  assert.equal(DEFAULT_VISIBILITY_SETTINGS.losParams.observer, null);
  assert.equal(DEFAULT_VISIBILITY_SETTINGS.losParams.target, null);
  assert.equal(DEFAULT_VISIBILITY_SETTINGS.viewshedParams.observer, null);
  assert.deepEqual(DEFAULT_VISIBILITY_SETTINGS.intervisPoints, []);

  const empty = parseWgs84CoordInputs('', '');
  assert.equal(empty.valid, false);
  assert.equal(empty.coord, null);
  assert.equal(empty.error, null);

  const partial = parseWgs84CoordInputs('-20.315570', '');
  assert.equal(partial.valid, false);
  assert.ok(partial.error);

  const outOfRange = parseWgs84CoordInputs('-95.0', '-40.312880');
  assert.equal(outOfRange.valid, false);
  assert.match(outOfRange.error ?? '', /Latitude fora/i);

  const valid = parseWgs84CoordInputs('-20.315570', '-40.312880');
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.coord, [-40.31288, -20.31557]);
});

test('2. Conversão altimétrica com altura do observador/alvo e fórmula de curvatura+refração (k=0,13)', () => {
  const dropStart = computeChordCurvatureDropMeters(0, 10000, true, 0.13);
  const dropEnd = computeChordCurvatureDropMeters(10000, 10000, true, 0.13);
  const dropMid = computeChordCurvatureDropMeters(5000, 10000, true, 0.13);
  const dropQ1 = computeChordCurvatureDropMeters(2500, 10000, true, 0.13);
  const dropQ3 = computeChordCurvatureDropMeters(7500, 10000, true, 0.13);

  assert.equal(dropStart, 0);
  assert.equal(dropEnd, 0);
  assert.ok(dropMid > 1.5 && dropMid < 2.0); // ~1.71 m em 10 km
  assert.ok(Math.abs(dropQ1 - dropQ3) < 1e-12); // estrita simetria física A->B = B->A

  const tangDrop = computeTangentCurvatureDropMeters(5000, true, 0.13);
  assert.ok(Math.abs(tangDrop - dropMid) < 1e-12);

  const obs: [number, number] = [-40.315, -20.318];
  const tgt: [number, number] = [-40.311, -20.318];
  const samples = makeLinearRawSamples(obs, tgt, [10, 10, 10, 10, 10], 400);
  const res = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: samples,
    observerHeightM: 2.0,
    targetHeightM: 5.0,
    maxDistanceMeters: 1000,
    samplingIntervalMeters: 100,
    effectiveSamplingIntervalMeters: 100,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });

  assert.equal(res.observerEyeElevationMeters, 12);
  assert.equal(res.targetPointElevationMeters, 15);
  assert.equal(res.samples[0].sightlineElevationMeters, 12);
  assert.equal(res.samples[res.samples.length - 1].sightlineElevationMeters, 15);
});

test('3. Linha de visada livre gera status visible, folga positiva e segmento verde único', () => {
  const obs: [number, number] = [-40.318, -20.316];
  const tgt: [number, number] = [-40.313, -20.316];
  const samples = makeLinearRawSamples(obs, tgt, [30, 20, 15, 18, 25], 500);
  const res = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: samples,
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 2000,
    samplingIntervalMeters: 125,
    effectiveSamplingIntervalMeters: 125,
    earthCurvatureAndRefraction: true,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });

  assert.equal(res.status, 'visible');
  assert.equal(res.firstObstruction, null);
  assert.equal(res.segments.length, 1);
  assert.equal(res.segments[0].visible, true);
  assert.equal(res.obstructedDistanceMeters, 0);
  assert.ok((res.minClearanceMeters ?? 0) > 5);
});

test('4. Linha de visada obstruída por morro identifica primeira obstrução, interferência e segmentos verde/vermelho', () => {
  const obs: [number, number] = [-40.318, -20.316];
  const tgt: [number, number] = [-40.312, -20.316];
  // Terreno abaixo da visada (11,7 m) em d=100 m (11 m), e sobe em d=200 m (24 m) e d=300 m (42 m)
  const samples = makeLinearRawSamples(obs, tgt, [10, 11, 24, 42, 22, 11, 10], 600);
  const res = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: samples,
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 2000,
    samplingIntervalMeters: 100,
    effectiveSamplingIntervalMeters: 100,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });

  assert.equal(res.status, 'obstructed');
  assert.ok(res.firstObstruction);
  assert.equal(res.firstObstruction.distanceFromObserverMeters, 200);
  assert.ok(res.firstObstruction.verticalInterferenceMeters > 10);
  assert.equal(res.segments.length, 2);
  assert.equal(res.segments[0].visible, true);
  assert.equal(res.segments[1].visible, false);
  assert.equal(res.visibleDistanceMeters, 200);
  assert.equal(res.obstructedDistanceMeters, 400);
});

test('5. Efeito da altura do observador/alvo converte visada obstruída em livre quando elevado acima do obstáculo', () => {
  const obs: [number, number] = [-40.318, -20.316];
  const tgt: [number, number] = [-40.314, -20.316];
  const samples = makeLinearRawSamples(obs, tgt, [10, 12, 26, 12, 10], 400);

  const low = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: samples,
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 1000,
    samplingIntervalMeters: 100,
    effectiveSamplingIntervalMeters: 100,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });
  assert.equal(low.status, 'obstructed');

  const high = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: samples,
    observerHeightM: 20,
    targetHeightM: 20,
    maxDistanceMeters: 1000,
    samplingIntervalMeters: 100,
    effectiveSamplingIntervalMeters: 100,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });
  assert.equal(high.status, 'visible');
});

test('6. Ausência de DEM nos extremos ou lacuna >20% retorna status indeterminate (nunca visível)', () => {
  const obs: [number, number] = [-40.318, -20.316];
  const tgt: [number, number] = [-40.314, -20.316];

  const missingEndpoint = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: makeLinearRawSamples(obs, tgt, [null, 12, 14, 12, 10], 400),
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 1000,
    samplingIntervalMeters: 100,
    effectiveSamplingIntervalMeters: 100,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });
  assert.equal(missingEndpoint.status, 'indeterminate');

  const largeGap = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: makeLinearRawSamples(obs, tgt, [20, null, null, null, 20], 400),
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 1000,
    samplingIntervalMeters: 100,
    effectiveSamplingIntervalMeters: 100,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });
  assert.equal(largeGap.status, 'indeterminate');
  assert.ok(largeGap.noDataSampleCount >= 3);
});

test('7. Viewshed em terreno plano retorna 100% visível dentro do raio de análise', () => {
  const cols = 41;
  const rows = 41;
  const cellSize = 10;
  const elevations = new Float32Array(cols * rows).fill(15);
  const out = computeViewshedFromElevationsGrid({
    cols,
    rows,
    minEasting: 0,
    minNorthing: 0,
    cellSizeMeters: cellSize,
    observerEasting: 200,
    observerNorthing: 200,
    observerGroundElev: 15,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 180,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  });

  assert.equal(out.stats.notVisibleCells, 0);
  assert.equal(out.stats.noDataCells, 0);
  assert.equal(out.stats.visibilityPercentOfEvaluated, 100);
  assert.ok(out.stats.visibleCells > 900);
});

test('8. Viewshed bloqueado por crista/morro gera sombra de visibilidade real (não é buffer circular)', () => {
  const cols = 41;
  const rows = 41;
  const cellSize = 10;
  const elevations = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    // Linha 0 = Norte (maxNorthing = 400). Observador na linha 20 (y=200).
    // Colocamos um espigão de 80 m na linha 14 (60 m ao norte do observador)
    const z = r >= 13 && r <= 15 ? 80 : 10;
    for (let c = 0; c < cols; c += 1) {
      elevations[r * cols + c] = z;
    }
  }

  const out = computeViewshedFromElevationsGrid({
    cols,
    rows,
    minEasting: 0,
    minNorthing: 0,
    cellSizeMeters: cellSize,
    observerEasting: 200,
    observerNorthing: 200,
    observerGroundElev: 10,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 180,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  });

  // Célula ao sul (linha 26, coluna 20) deve permanecer visível (1)
  assert.equal(out.cells[26 * cols + 20], 1);
  // Célula atrás do espigão ao norte (linha 6, coluna 20) deve ser NÃO visível (2)
  assert.equal(out.cells[6 * cols + 20], 2);
  assert.ok(out.stats.notVisibleCells > 100);
  assert.ok((out.stats.visibilityPercentOfEvaluated ?? 100) < 85);
});

test('9. Viewshed respeita setor azimutal com cruzamento do Norte (315° a 45°) e limites verticais de pitch', () => {
  const cols = 41;
  const rows = 41;
  const cellSize = 10;
  const elevations = new Float32Array(cols * rows).fill(20);

  const sectorOut = computeViewshedFromElevationsGrid({
    cols,
    rows,
    minEasting: 0,
    minNorthing: 0,
    cellSizeMeters: cellSize,
    observerEasting: 200,
    observerNorthing: 200,
    observerGroundElev: 20,
    observerHeightM: 2,
    targetHeightM: 0,
    radiusMeters: 180,
    azimuthStartDeg: 315,
    azimuthEndDeg: 45,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  });

  // Norte (r=10, c=20) está dentro de 315°..45° -> visível (1)
  assert.equal(sectorOut.cells[10 * cols + 20], 1);
  // Sul (r=30, c=20) está fora do setor -> 0 (fora do domínio)
  assert.equal(sectorOut.cells[30 * cols + 20], 0);
  // Leste (r=20, c=30) está fora do setor -> 0
  assert.equal(sectorOut.cells[20 * cols + 30], 0);

  // Limite de pitch vertical: exige pitch positivo (>= +5°), logo terreno plano abaixo do olho fica não visível (2)
  const pitchOut = computeViewshedFromElevationsGrid({
    cols,
    rows,
    minEasting: 0,
    minNorthing: 0,
    cellSizeMeters: cellSize,
    observerEasting: 200,
    observerNorthing: 200,
    observerGroundElev: 20,
    observerHeightM: 5,
    targetHeightM: 0,
    radiusMeters: 180,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: 5,
    maxPitchDeg: 45,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  });

  assert.equal(pitchOut.cells[10 * cols + 20], 2);
});

test('10. Viewshed exclui rigorosamente células NoData do denominador do percentual visível', () => {
  const cols = 21;
  const rows = 21;
  const cellSize = 10;
  const elevations = new Float32Array(cols * rows).fill(10);
  // Metade leste (col > 10) sem cobertura DEM (NaN)
  for (let r = 0; r < rows; r += 1) {
    for (let c = 11; c < cols; c += 1) {
      elevations[r * cols + c] = Number.NaN;
    }
  }

  const out = computeViewshedFromElevationsGrid({
    cols,
    rows,
    minEasting: 0,
    minNorthing: 0,
    cellSizeMeters: cellSize,
    observerEasting: 100,
    observerNorthing: 100,
    observerGroundElev: 10,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 90,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  });

  assert.ok(out.stats.noDataCells > 80);
  assert.ok(out.stats.noDataAreaM2 > 0);
  // Toda a metade oeste avaliada é plana e visível, logo % sobre área VÁLIDA deve ser 100%
  assert.equal(out.stats.evaluatedValidAreaM2, out.stats.visibleAreaM2);
  assert.equal(out.stats.visibilityPercentOfEvaluated, 100);
  assert.ok(out.stats.totalAnalyzedAreaM2 > out.stats.evaluatedValidAreaM2);
});

test('11. Honestidade de resolução ajusta passo da grade quando excede limite seguro do navegador', () => {
  const spec = prepareViewshedGridSpec({
    observer: [-40.31288, -20.31557],
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 3000,
    analysisResolutionMeters: 5,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
  });

  assert.ok(spec.cols <= 181);
  assert.ok(spec.rows <= 181);
  assert.ok(spec.effectiveResolutionMeters > 5);
  assert.ok(spec.resolutionAdjustedReason);
  assert.equal(spec.cornerCoordsWgs84.length, 4);
  assert.ok(spec.domainRingWgs84.length >= 65);
});

test('12. Exportação vetorial scanline do Viewshed e codificação RGBA produzem feições GeoJSON válidas', () => {
  const cols = 11;
  const rows = 11;
  const cellSizeMeters = 10;
  const minEasting = 362800;
  const minNorthing = 7753000;
  const cells = new Uint8Array(cols * rows).fill(2);
  // Bloco 3x3 visível no centro e 1 célula NoData
  for (let r = 4; r <= 6; r += 1) {
    for (let c = 4; c <= 6; c += 1) {
      cells[r * cols + c] = 1;
    }
  }
  cells[0] = 0;
  cells[1] = 3;

  const fc = buildViewshedVisiblePolygonsGeoJson({
    cells,
    cols,
    rows,
    minEasting,
    minNorthing,
    cellSizeMeters,
  });
  assert.ok(fc.features.length >= 1);
  const totalArea = fc.features.reduce(
    (acc, f) => acc + Number(f.properties?.area_m2 ?? 0),
    0,
  );
  assert.equal(totalArea, 900); // 9 células * 100 m²

  const rgba = buildViewshedRgbaPixels(cells);
  assert.equal(rgba[0 * 4 + 3], 0); // fora: transparente
  assert.equal(rgba[1 * 4], 100); // NoData: cinza
  assert.equal(rgba[(5 * cols + 5) * 4 + 1], 163); // visível: verde
  assert.equal(rgba[(2 * cols + 2) * 4], 220); // não visível: vermelho
});

test('13 & 14. Cenário controlado Fonte Grande (Vitória-ES): LOS, Viewshed, Intervisibilidade e AbortSignal via tiles Terrarium', async () => {
  clearDemTileCache();
  const originalFetch = globalThis.fetch;

  // Tile com espigão E-W no meio para simular maciço central de Vitória (base 12 m + pico 160 m)
  const ridgeTile = makeRidgeTerrariumTilePng(12, 160);

  globalThis.fetch = (async () =>
    new Response(ridgeTile.slice(0), {
      status: 200,
      headers: {'Content-Type': 'image/png'},
    })) as typeof fetch;

  try {
    // Centro de Vitória / Parque Moscoso -> região norte atravessando faixa central do tile
    const obsCoord: [number, number] = [-40.315, -20.320];
    const tgtCoord: [number, number] = [-40.315, -20.305];

    const los = await computeLineOfSight({
      params: {
        observer: obsCoord,
        target: tgtCoord,
        observerHeightM: 1.7,
        targetHeightM: 1.7,
        maxDistanceMeters: 5000,
        samplingIntervalMeters: 50,
        earthCurvatureAndRefraction: true,
        refractionCoefficient: 0.13,
        clearanceToleranceMeters: 0.15,
      },
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    });

    assert.ok(los.samples.length >= 10);
    assert.ok(los.horizontalDistanceMeters > 1500);
    assert.equal(los.demSource.id, 'aws-terrarium');

    // Testa cancelamento por AbortSignal
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    await assert.rejects(
      computeViewshed({
        params: {
          observer: [-40.31288, -20.31557],
          observerHeightM: 1.7,
          targetHeightM: 0,
          radiusMeters: 300,
          analysisResolutionMeters: 30,
          azimuthStartDeg: null,
          azimuthEndDeg: null,
          minPitchDeg: null,
          maxPitchDeg: null,
          earthCurvatureAndRefraction: false,
          refractionCoefficient: 0.13,
          clearanceToleranceMeters: 0.15,
        },
        terrainSettings: DEFAULT_TERRAIN_SETTINGS,
        signal: abortCtrl.signal,
      }),
      (err: unknown) =>
        err instanceof DOMException && err.name === 'AbortError',
    );

    // Viewshed completo no Maciço Central
    const vs = await computeViewshed({
      params: {
        observer: [-40.31288, -20.31557],
        observerHeightM: 1.7,
        targetHeightM: 0,
        radiusMeters: 300,
        analysisResolutionMeters: 30,
        azimuthStartDeg: null,
        azimuthEndDeg: null,
        minPitchDeg: null,
        maxPitchDeg: null,
        earthCurvatureAndRefraction: false,
        refractionCoefficient: 0.13,
        clearanceToleranceMeters: 0.15,
      },
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    });

    assert.equal(vs.radiusMeters, 300);
    assert.ok(vs.stats.visibleCells + vs.stats.notVisibleCells > 50);
    assert.equal(vs.gdalPreparedSpec.algorithm, 'gdal_viewshed');
    assert.equal(vs.gdalPreparedSpec.compatibleParameters.outputFormat, 'GTiff');

    // Intervisibilidade simétrica e assimétrica
    clearDemTileCache();
    const flatTile = makeConstantTerrariumTilePng(25);
    globalThis.fetch = (async () =>
      new Response(flatTile.slice(0), {
        status: 200,
        headers: {'Content-Type': 'image/png'},
      })) as typeof fetch;

    const pts: IntervisibilityPoint[] = [
      {id: 'p1', label: 'P1', lng: -40.316, lat: -20.317, heightM: 1.7},
      {id: 'p2', label: 'P2', lng: -40.313, lat: -20.317, heightM: 1.7},
      {id: 'p3', label: 'P3', lng: -40.313, lat: -20.314, heightM: 15},
    ];
    const iv = await computeIntervisibility({
      points: pts,
      maxDistanceMeters: 5000,
      samplingIntervalMeters: 40,
      earthCurvatureAndRefraction: false,
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    });

    assert.equal(iv.pairs.length, 3);
    assert.equal(iv.visiblePairCount, 3);
    assert.equal(iv.pairs[0].symmetryConsistent, true);
    assert.equal(iv.pairs[0].mutualVisible, true);
  } finally {
    globalThis.fetch = originalFetch;
    clearDemTileCache();
  }
});

test('15. Comparação controlada com referência discreta estilo GDAL mede concordância e diferenças documentadas', () => {
  const cols = 41;
  const rows = 41;
  const cellSizeMeters = 15;
  const elevations = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      // Colina suave centrada a noroeste do observador
      const dr = r - 12;
      const dc = c - 15;
      elevations[r * cols + c] = 10 + 45 * Math.exp(-(dr * dr + dc * dc) / 18);
    }
  }

  const kernelInput = {
    cols,
    rows,
    minEasting: 0,
    minNorthing: 0,
    cellSizeMeters,
    observerEasting: 20 * cellSizeMeters,
    observerNorthing: 20 * cellSizeMeters,
    observerGroundElev: elevations[20 * cols + 20],
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 270,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  };

  const browser = computeViewshedFromElevationsGrid(kernelInput);
  const gdalRef = computeGdalStyleDiscreteReferenceViewshed(kernelInput);
  const cmp = compareBrowserVsGdalReference(browser.cells, gdalRef.cells);

  assert.ok(cmp.evaluatedCells > 800);
  assert.ok(cmp.agreementRatePct >= 88, `Taxa de concordância esperada >= 88%, obtida: ${cmp.agreementRatePct}%`);
  assert.ok(cmp.methodologicalDifferences.length >= 2);
});

test('16. Construtor 3D Explodido de visibilidade respeita modo técnico 1,0x e limpa recursos Three.js', () => {
  const obs: [number, number] = [-40.314, -20.316];
  const tgt: [number, number] = [-40.312, -20.316];
  const centerCircle = createCirclePolygon([-40.313, -20.316], 250);
  const frame = createLocalMetricFrame(centerCircle);

  const los = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: makeLinearRawSamples(obs, tgt, [10, 35, 10], 220),
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 1000,
    samplingIntervalMeters: 50,
    effectiveSamplingIntervalMeters: 50,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });

  const spec = prepareViewshedGridSpec({
    observer: [-40.313, -20.316],
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 150,
    analysisResolutionMeters: 15,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
  });
  const elevations = new Float32Array(spec.cols * spec.rows).fill(15);
  const gridOut = computeViewshedFromElevationsGrid({
    cols: spec.cols,
    rows: spec.rows,
    minEasting: spec.minEasting,
    minNorthing: spec.minNorthing,
    cellSizeMeters: spec.effectiveResolutionMeters,
    observerEasting: spec.observerEasting,
    observerNorthing: spec.observerNorthing,
    observerGroundElev: 15,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 150,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    elevations,
  });

  const vs: ViewshedResult = {
    id: 'vs-3d-test',
    computedAt: new Date().toISOString(),
    observer: [-40.313, -20.316],
    observerGroundElevationMeters: 15,
    observerEyeElevationMeters: 16.7,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 150,
    requestedResolutionMeters: 15,
    effectiveAnalysisResolutionMeters: spec.effectiveResolutionMeters,
    resolutionAdjustedReason: spec.resolutionAdjustedReason,
    sourceEffectiveResolutionMeters: 9,
    cols: spec.cols,
    rows: spec.rows,
    minEasting: spec.minEasting,
    maxEasting: spec.maxEasting,
    minNorthing: spec.minNorthing,
    maxNorthing: spec.maxNorthing,
    utmZone: spec.utmZone,
    boundsWgs84: spec.boundsWgs84,
    cornerCoordsWgs84: spec.cornerCoordsWgs84,
    domainRingWgs84: spec.domainRingWgs84,
    cells: gridOut.cells,
    elevations,
    stats: gridOut.stats,
    visiblePolygonsGeoJson: {type: 'FeatureCollection', features: []},
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    executionMode: 'async-chunked',
    durationMs: 12,
    demSource: TEST_DEM_SOURCE,
    crsHorizontal: 'EPSG:4326 / SIRGAS 2000 UTM 24S',
    crsVertical: 'EGM96',
    gdalPreparedSpec: buildGdalViewshedBackendPreview({
      observer: [-40.313, -20.316],
      observerHeightM: 1.7,
      targetHeightM: 0,
      radiusMeters: 150,
      earthCurvatureAndRefraction: false,
      refractionCoefficient: 0.13,
    }),
    limitations: [],
  };

  const group = new THREE.Group();
  const ctx = {
    frame,
    terrainMeshData: null,
    terrainBaseY: 0,
    refElevM: 15,
    safeExag: 1.0,
  };

  buildVisibilityOverlayScene({
    root: group,
    ctx,
    activeTool: 'los',
    losResult: los,
    hoveredLosSample: los.samples[1],
    viewshedResult: vs,
    intervisibilityResult: null,
  });
  assert.ok(group.children.length >= 4);
  assert.ok(group.children.some((c) => c.name === 'vis-los-hover-cursor'));
  assert.ok(group.children.some((c) => c.name === 'vis-los-first-obstruction'));

  buildVisibilityOverlayScene({
    root: group,
    ctx,
    activeTool: 'viewshed',
    losResult: los,
    hoveredLosSample: null,
    viewshedResult: vs,
    intervisibilityResult: null,
  });
  const viewshedMesh = group.children.find(
    (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name === 'vis-viewshed-surface',
  );
  assert.ok(viewshedMesh);
  const obsUtm = wgs84ToSirgasUtm24S(obs[0], obs[1]);
  assert.ok(Number.isFinite(obsUtm.easting));
  assert.ok(sirgasUtm24SToWgs84(obsUtm.easting, obsUtm.northing).length === 2);

  clearVisibilitySceneGroup(group);
  assert.equal(group.children.length, 0);
});

test('17. Exportadores GeoJSON, CSV, SVG, preparo GDAL GeoTIFF e Isovistas Urbanas 7.4 mantêm integridade e transparência', () => {
  const obs: [number, number] = [-40.318, -20.316];
  const tgt: [number, number] = [-40.312, -20.316];
  const los: LineOfSightResult = evaluateLineOfSightFromSamples({
    observer: obs,
    target: tgt,
    rawSamples: makeLinearRawSamples(obs, tgt, [10, 42, 10], 600),
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 2000,
    samplingIntervalMeters: 150,
    effectiveSamplingIntervalMeters: 300,
    earthCurvatureAndRefraction: true,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    demSource: TEST_DEM_SOURCE,
    effectiveResolutionMeters: 9,
  });

  const geojson = buildVisibilityGeoJsonPayload({
    losResult: los,
    viewshedResult: null,
    intervisibilityResult: null,
  });
  assert.equal(geojson.type, 'FeatureCollection');
  assert.ok(geojson.features.some((f) => f.properties?.tipo === 'los_primeira_obstrucao'));
  assert.ok(geojson.features.some((f) => f.properties?.tipo === 'los_trecho_visivel'));

  const csv = buildVisibilityCsvContent({
    projectName: 'Vitória Teste',
    losResult: los,
    viewshedResult: null,
    intervisibilityResult: null,
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('## LINHA_DE_VISADA'));
  assert.ok(csv.includes('cota_terreno_m'));

  const svg = generateLosProfileSvg(los, 'Vitória Teste');
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('Perfil da Linha de Visada'));
  assert.ok(svg.includes('1ª Obstrução'));

  const gdalStub = prepareGdalViewshedGeoTiffSpec({
    id: 'vs-1',
    computedAt: new Date().toISOString(),
    observer: obs,
    observerGroundElevationMeters: 10,
    observerEyeElevationMeters: 11.7,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 500,
    requestedResolutionMeters: 15,
    effectiveAnalysisResolutionMeters: 15,
    resolutionAdjustedReason: null,
    sourceEffectiveResolutionMeters: 9,
    cols: 11,
    rows: 11,
    minEasting: 362800,
    maxEasting: 362950,
    minNorthing: 7753000,
    maxNorthing: 7753150,
    utmZone: 'EPSG:31984',
    boundsWgs84: [-40.32, -20.32, -40.31, -20.31],
    cornerCoordsWgs84: [
      [-40.32, -20.31],
      [-40.31, -20.31],
      [-40.31, -20.32],
      [-40.32, -20.32],
    ],
    domainRingWgs84: [],
    cells: new Uint8Array(121),
    elevations: new Float32Array(121).fill(10),
    stats: {
      totalGridCells: 121,
      cellsInDomain: 81,
      visibleCells: 40,
      notVisibleCells: 41,
      noDataCells: 0,
      outOfDomainCells: 40,
      cellAreaM2: 225,
      totalAnalyzedAreaM2: 18225,
      evaluatedValidAreaM2: 18225,
      visibleAreaM2: 9000,
      notVisibleAreaM2: 9225,
      noDataAreaM2: 0,
      visibilityPercentOfEvaluated: 49.38,
    },
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
    visiblePolygonsGeoJson: {type: 'FeatureCollection', features: []},
    executionMode: 'async-chunked',
    durationMs: 10,
    demSource: TEST_DEM_SOURCE,
    crsHorizontal: 'EPSG:4326',
    crsVertical: 'EGM96',
    gdalPreparedSpec: buildGdalViewshedBackendPreview({
      observer: obs,
      observerHeightM: 1.7,
      targetHeightM: 0,
      radiusMeters: 500,
      earthCurvatureAndRefraction: false,
      refractionCoefficient: 0.13,
    }),
    limitations: [],
  });
  assert.equal(gdalStub.status, 'prepared-not-implemented');
  assert.equal(gdalStub.gdalPreview.algorithm, 'gdal_viewshed');
  assert.equal(gdalStub.gdalPreview.status, 'prepared-not-connected');

  const isovistPrep = describeUrbanIsovistReadiness();
  assert.equal(isovistPrep.status, 'prepared-not-implemented');
  assert.ok(isovistPrep.requiredInputs.length >= 3);
});
