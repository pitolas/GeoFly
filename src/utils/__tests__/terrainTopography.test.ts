import assert from 'node:assert/strict';
import test from 'node:test';
import {deflateSync} from 'node:zlib';
import * as THREE from 'three';
import type {Feature, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE, DEFAULT_TERRAIN_SETTINGS} from '../../constants/basemaps';
import {
  AWS_TERRARIUM_TILE_URL,
  clearDemTileCache,
  computeEffectiveResolutionMeters,
  getDemTileCacheStats,
  lngLatToTileFraction,
  mapboxRgbToMeters,
  queryPointElevationDem,
  resolveActiveDemSource,
  roundElevationForResolution,
  sampleElevationFromDecodedTile,
  terrariumRgbToMeters,
  validateDemTileTemplate,
} from '../../services/elevationDem';
import {
  buildTopographicProfileCsvContent,
  buildTopographicProfileGeoJsonPayload,
  buildTopographicProfileReportText,
} from '../../services/exporters';
import {generateTopographicProfileSvg} from '../../services/svgExporter';
import type {GeoLayer, TopographicProfileSample} from '../../types/geoarch';
import {
  buildExplodedDiscsAndDatasets,
  createLocalMetricFrame,
  DEFAULT_EXPLODED_SETTINGS,
} from '../explodedCoordinates';
import {
  buildExplodedDiscObject,
  buildStudyPlateGeometries,
  disposeObject3DResources,
} from '../explodedGeometryBuilder';
import {createCirclePolygon} from '../spatialAnalysis';
import {
  buildRealTerrainMeshObject,
  buildTerrainAlignmentGuides,
  computeTerrainTargetY,
  computeTerrainVertexRenderedY,
  isLocalPointInStudyArea,
  sampleElevationFromTerrainMeshGrid,
  sampleRealTerrainMeshForStudyArea,
} from '../terrainMeshBuilder';
import {
  computeTopographicStats,
  generateProfileSampleCoordinates,
  generateTopographicProfile,
} from '../topographicProfile';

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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const scanlines = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const dst = y * (1 + width * 4);
    scanlines[dst] = 0; // filter None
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

function makeConstantTerrariumPng(width: number, height: number, elevM: number): ArrayBuffer {
  const [r, g, b] = elevationToTerrariumRgb(elevM);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  return encodeRgbaPng(width, height, rgba);
}

test('decodificação Terrarium e Mapbox Terrain-RGB converte RGB para metros corretamente', () => {
  // Terrarium: (R*256 + G + B/256) - 32768
  assert.equal(terrariumRgbToMeters(128, 0, 0), 0);
  assert.ok(Math.abs(terrariumRgbToMeters(128, 45, 128) - 45.5) < 0.01);
  // Nível abaixo do mar (-10 m)
  assert.ok(Math.abs(terrariumRgbToMeters(127, 246, 0) - -10) < 0.01);

  // Mapbox Terrain-RGB: -10000 + ((R*65536 + G*256 + B) * 0.1)
  assert.ok(Math.abs(mapboxRgbToMeters(1, 134, 160) - 0) < 0.01); // 100000 * 0.1 - 10000 = 0
  assert.ok(Math.abs(mapboxRgbToMeters(1, 136, 144) - 49.6) < 0.05);
});

test('interpolação bilinear DEM, arredondamento honesto e resolução efetiva', () => {
  // Tile 2x2: (0,0)=10m, (1,0)=20m, (0,1)=30m, (1,1)=40m -> centro (0.5,0.5)=25m
  const makePixel = (m: number) => elevationToTerrariumRgb(m);
  const p00 = makePixel(10);
  const p10 = makePixel(20);
  const p01 = makePixel(30);
  const p11 = makePixel(40);
  const rgba = new Uint8ClampedArray([
    ...p00, 255,
    ...p10, 255,
    ...p01, 255,
    ...p11, 255,
  ]);
  const centerElev = sampleElevationFromDecodedTile(
    {z: 14, x: 0, y: 0, width: 2, height: 2, rgba, byteLength: 16, fetchedAt: 0},
    0.5,
    0.5,
    'terrarium',
  );
  assert.ok(centerElev !== null && Math.abs(centerElev - 25) < 0.05);

  // Coordenada de Vitória no zoom 14
  const frac = lngLatToTileFraction(-40.3128, -20.3155, 14, 256);
  assert.equal(frac.tx, 6357);
  assert.equal(frac.ty, 9136);

  const openRes = computeEffectiveResolutionMeters(-20.3155, 14, {
    id: 'aws-terrarium',
    name: 'Terrarium',
    origin: 'open-terrarium',
    modelKind: 'DEM',
    encoding: 'terrarium',
    tileUrlTemplate: AWS_TERRARIUM_TILE_URL,
    tileSize: 256,
    minZoom: 0,
    maxZoom: 14,
    nominalResolutionMeters: 30,
    verticalDatum: 'EGM96',
    attribution: 'Mapzen',
    limitations: '',
    enabled: true,
  });
  assert.ok(openRes >= 20 && openRes <= 40);
  assert.equal(roundElevationForResolution(42.34, 30), 42);
  assert.equal(roundElevationForResolution(42.34, 2), 42.3);
});

test('gerenciador de fontes DEM aplica prioridade MDT Oficial PMV -> DEM Aberto -> Indisponível', () => {
  assert.equal(validateDemTileTemplate(AWS_TERRARIUM_TILE_URL), true);
  assert.equal(validateDemTileTemplate('https://invalid.local/dem.tif'), false);

  // Padrão sem MDT oficial -> retorna AWS Terrarium
  const defaultSrc = resolveActiveDemSource(DEFAULT_TERRAIN_SETTINGS);
  assert.equal(defaultSrc?.origin, 'open-terrarium');
  assert.equal(defaultSrc?.modelKind, 'DEM');

  // Com MDT oficial configurado e prioridade municipal-first -> prioriza MDT Vitória
  const mdtSrc = resolveActiveDemSource({
    ...DEFAULT_TERRAIN_SETTINGS,
    priorityMode: 'municipal-first',
    municipalMdtAvailable: true,
    municipalMdtUrl: 'https://gis.vitoria.es.gov.br/mdt/{z}/{x}/{y}.png',
  });
  assert.equal(mdtSrc?.origin, 'vitoria-mdt-oficial');
  assert.equal(mdtSrc?.modelKind, 'MDT');

  // Somente municipal sem URL configurada -> null (nunca inventa dados)
  const noneSrc = resolveActiveDemSource({
    ...DEFAULT_TERRAIN_SETTINGS,
    priorityMode: 'municipal-only',
    municipalMdtAvailable: false,
    municipalMdtUrl: '',
  });
  assert.equal(noneSrc, null);
});

test('queryPointElevationDem decodifica PNG real em cache e reporta Altitude indisponível em falha', async () => {
  clearDemTileCache();
  let fetchCalls = 0;
  const png83m = makeConstantTerrariumPng(256, 256, 83.4);

  const mockFetch = (async () => {
    fetchCalls += 1;
    return new Response(png83m, {status: 200, headers: {'content-type': 'image/png'}});
  }) as typeof fetch;

  const s1 = await queryPointElevationDem(-40.3128, -20.3155, {fetchFn: mockFetch});
  assert.equal(s1.status, 'ok');
  // Em resolução ~28 m (>= 15 m), o arredondamento honesto reporta cota inteira (83 m)
  assert.equal(s1.elevationMeters, 83);
  assert.ok((s1.resolutionMeters ?? 0) >= 15);
  assert.equal(fetchCalls, 1);

  // Segunda consulta no mesmo tile usa LRU cache sem nova requisição HTTP
  const s2 = await queryPointElevationDem(-40.3127, -20.3154, {fetchFn: mockFetch});
  assert.equal(s2.status, 'ok');
  assert.equal(fetchCalls, 1);
  assert.equal(getDemTileCacheStats().count, 1);

  // Falha de rede -> Altitude indisponível sem fallback fictício
  clearDemTileCache();
  const failFetch = (async () => new Response(null, {status: 503})) as typeof fetch;
  const sErr = await queryPointElevationDem(-40.3128, -20.3155, {fetchFn: failFetch});
  assert.equal(sErr.status, 'unavailable');
  assert.equal(sErr.elevationMeters, null);
  assert.match(sErr.error ?? '', /indisponível/i);
});

test('perfil topográfico calcula distância acumulada, evita superamostragem e ignora lacunas sem falésias falsas', async () => {
  clearDemTileCache();
  const line: [number, number][] = [
    [-40.314, -20.316],
    [-40.312, -20.316], // ~208 m Leste-Oeste
  ];

  const guarded = generateProfileSampleCoordinates(line, 2, 10);
  assert.equal(guarded.oversamplingAdjusted, true);
  assert.equal(guarded.effectiveIntervalMeters, 10);
  assert.ok(guarded.totalDistanceMeters > 190 && guarded.totalDistanceMeters < 230);

  // Estatísticas ignorando amostra null no meio
  const rawSamples: TopographicProfileSample[] = [
    {
      index: 0,
      distanceMeters: 0,
      segmentDistanceMeters: 0,
      lng: -40.314,
      lat: -20.316,
      utmEasting: 0,
      utmNorthing: 0,
      elevationMeters: 10,
      segmentSlopePct: null,
      sourceId: 's',
      sourceName: 'S',
      modelKind: 'DEM',
      resolutionMeters: 30,
    },
    {
      index: 1,
      distanceMeters: 50,
      segmentDistanceMeters: 50,
      lng: -40.3135,
      lat: -20.316,
      utmEasting: 50,
      utmNorthing: 0,
      elevationMeters: 20,
      segmentSlopePct: null,
      sourceId: 's',
      sourceName: 'S',
      modelKind: 'DEM',
      resolutionMeters: 30,
    },
    {
      index: 2,
      distanceMeters: 100,
      segmentDistanceMeters: 50,
      lng: -40.313,
      lat: -20.316,
      utmEasting: 100,
      utmNorthing: 0,
      elevationMeters: null,
      segmentSlopePct: null,
      sourceId: 's',
      sourceName: 'S',
      modelKind: 'DEM',
      resolutionMeters: 30,
    },
    {
      index: 3,
      distanceMeters: 150,
      segmentDistanceMeters: 50,
      lng: -40.3125,
      lat: -20.316,
      utmEasting: 150,
      utmNorthing: 0,
      elevationMeters: 15,
      segmentSlopePct: null,
      sourceId: 's',
      sourceName: 'S',
      modelKind: 'DEM',
      resolutionMeters: 30,
    },
  ];
  const {stats} = computeTopographicStats(rawSamples, 150);
  assert.equal(stats.validSampleCount, 3);
  assert.equal(stats.missingSampleCount, 1);
  assert.equal(stats.minElevationMeters, 10);
  assert.equal(stats.maxElevationMeters, 20);
  assert.equal(stats.totalAscentMeters, 10);
  assert.equal(stats.totalDescentMeters, 0); // Transição adjacente à lacuna null não gera queda fictícia

  // Geração completa com edificação conectada sem inventar altura
  const bldgLayer: GeoLayer = {
    id: 'mun-edificacoes',
    name: 'Edificações',
    kind: 'vector',
    groupId: 'grp-municipal',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {id: 'ED-1'},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-40.3135, -20.3165],
                [-40.3125, -20.3165],
                [-40.3125, -20.3155],
                [-40.3135, -20.3155],
                [-40.3135, -20.3165],
              ],
            ],
          },
        },
      ],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:4326',
    },
  };

  const png45 = makeConstantTerrariumPng(256, 256, 45);
  const profile = await generateTopographicProfile({
    coordinates: line,
    sampleIntervalMeters: 25,
    layers: [bldgLayer],
    demOptions: {
      fetchFn: (async () =>
        new Response(png45, {status: 200, headers: {'content-type': 'image/png'}})) as typeof fetch,
    },
  });

  assert.equal(profile.elevationStatus, 'ok');
  assert.equal(profile.stats.minElevationMeters, 45);
  assert.equal(profile.buildingIntersectionPrep.status, 'prepared-no-heights-assumed');
  assert.ok(profile.buildingIntersectionPrep.segments.length >= 1);
  assert.equal(profile.buildingIntersectionPrep.segments[0].roofElevationM, null);

  // Exportadores CSV, GeoJSON, SVG e Relatório Altimétrico
  const csv = buildTopographicProfileCsvContent(profile, 'GeoVix Teste');
  assert.match(csv, /distancia_m;.*altitude_m/);
  const geo = buildTopographicProfileGeoJsonPayload(profile, 'GeoVix Teste');
  assert.equal(geo.features[0].geometry.type, 'LineString');
  assert.equal(geo.features[1].geometry.type, 'Point');
  assert.equal(geo.features[1].geometry.coordinates.length, 3);
  const svg = generateTopographicProfileSvg(profile, 'GeoVix Teste');
  assert.match(svg, /<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  const txt = buildTopographicProfileReportText(profile, 'GeoVix Teste');
  assert.match(txt, /GEOVIX — RELATÓRIO ESTATÍSTICO ALTIMÉTRICO/);
});

test('malha 3D real recorta polígono com furo e aplica exagero visual sem alterar cotas reais', async () => {
  clearDemTileCache();
  // Tile 256x256 com gradiente N-S e L-O para gerar relevo real (> 0 de amplitude)
  const w = 256;
  const h = 256;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = elevationToTerrariumRgb(12 + y * 0.6 + x * 0.4);
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  const pngBuf = encodeRgbaPng(w, h, rgba);
  const mockFetch = (async () =>
    new Response(pngBuf, {status: 200, headers: {'content-type': 'image/png'}})) as typeof fetch;

  // Polígono com furo central
  const polyWithHole: Feature<Polygon> = {
    type: 'Feature',
    properties: {nome: 'Área com Furo'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.314, -20.317],
          [-40.3115, -20.317],
          [-40.3115, -20.3145],
          [-40.314, -20.3145],
          [-40.314, -20.317],
        ],
        [
          [-40.313, -20.316],
          [-40.3125, -20.316],
          [-40.3125, -20.3155],
          [-40.313, -20.3155],
          [-40.313, -20.316],
        ],
      ],
    },
  };

  const frame = createLocalMetricFrame(polyWithHole);
  const studyPolysLocal = polyWithHole.geometry.coordinates.map((ring) =>
    ring.map(([lng, lat]) => frame.wgs84ToLocal(lng, lat)),
  );
  // Centro cai dentro do furo -> isLocalPointInStudyArea retorna false
  assert.equal(isLocalPointInStudyArea(0, 0, [studyPolysLocal]), false);

  const meshData = await sampleRealTerrainMeshForStudyArea({
    frame,
    studyAreaFeature: polyWithHole,
    gridSegments: 12,
    demOptions: {fetchFn: mockFetch},
  });
  assert.ok(meshData.triangles.length > 0);
  assert.ok(meshData.minElevationMeters !== null && meshData.maxElevationMeters !== null);

  // Nenhum centroide de triângulo gerado deve cair no furo central
  for (const tri of meshData.triangles) {
    const cx = (tri.p0[0] + tri.p1[0] + tri.p2[0]) / 3;
    const cz = (tri.p0[1] + tri.p1[1] + tri.p2[1]) / 3;
    assert.equal(isLocalPointInStudyArea(cx, cz, [studyPolysLocal]), true);
  }

  // Exagero visual 1x vs 3x altera altura geométrica sem alterar min/max real
  const built1x = buildRealTerrainMeshObject(meshData, 1);
  const built3x = buildRealTerrainMeshObject(meshData, 3);
  assert.ok(built1x && built3x);

  const box1 = new THREE.Box3().setFromObject(built1x.surfaceMesh);
  const box3 = new THREE.Box3().setFromObject(built3x.surfaceMesh);
  const span1 = box1.max.y - box1.min.y;
  const span3 = box3.max.y - box3.min.y;
  assert.ok(span1 > 0);
  assert.ok(Math.abs(span3 / span1 - 3) < 0.05);

  disposeObject3DResources(built1x.group);
  disposeObject3DResources(built3x.group);

  // Círculo também funciona normalmente
  const circle = createCirclePolygon([-40.3128, -20.3155], 150);
  const cFrame = createLocalMetricFrame(circle);
  const circleMesh = await sampleRealTerrainMeshForStudyArea({
    frame: cFrame,
    studyAreaFeature: circle,
    gridSegments: 10,
    demOptions: {fetchFn: mockFetch},
  });
  assert.ok(circleMesh.triangles.length > 0);
});

test('Morro da Fonte Grande (250 m): 100% das normais apontam para +Y, recorte exato do perímetro, zero slivers/NaN e base correta em 1x/3x', async () => {
  clearDemTileCache();
  // Modelo sintético realista do Morro da Fonte Grande: topo ~314 m a oeste-centro e encostas para sul/leste (~180 m)
  const centerLng = -40.3396;
  const centerLat = -20.3088;
  const circle = createCirclePolygon([centerLng, centerLat], 250);
  const frame = createLocalMetricFrame(circle);

  // Tile sintético com gradiente suave contínuo em função de x,y do pixel
  const w = 256;
  const h = 256;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const elev = 180 + Math.sin((x / w) * Math.PI) * 75 + Math.cos((y / h) * Math.PI) * 58;
      const [r, g, b] = elevationToTerrariumRgb(elev);
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  const pngBuf = encodeRgbaPng(w, h, rgba);
  const mockFetch = (async () =>
    new Response(pngBuf, {status: 200, headers: {'content-type': 'image/png'}})) as typeof fetch;

  const meshData = await sampleRealTerrainMeshForStudyArea({
    frame,
    studyAreaFeature: circle,
    gridSegments: 24,
    demOptions: {fetchFn: mockFetch},
  });

  assert.equal(meshData.status, 'ok');
  assert.ok(meshData.triangles.length > 400);
  assert.ok(meshData.minElevationMeters !== null && meshData.maxElevationMeters !== null);

  let upwardCount = 0;
  let downwardCount = 0;
  for (const tri of meshData.triangles) {
    const verts = [tri.p0, tri.p1, tri.p2];
    const elevs = [tri.e0, tri.e1, tri.e2];
    for (let i = 0; i < 3; i += 1) {
      assert.ok(Number.isFinite(verts[i][0]) && Number.isFinite(verts[i][1]));
      assert.ok(Number.isFinite(elevs[i]));
      // Todos os vértices devem respeitar o raio de 250 m da Área de Estudo (tolerância de projeção de 0,6 m)
      assert.ok(Math.hypot(verts[i][0], verts[i][1]) <= 250.6);
    }
    const crossXZ =
      (tri.p1[0] - tri.p0[0]) * (tri.p2[1] - tri.p0[1]) -
      (tri.p1[1] - tri.p0[1]) * (tri.p2[0] - tri.p0[0]);
    const area2d = Math.abs(crossXZ) * 0.5;
    assert.ok(area2d >= 0.0005, `Triângulo sliver não deveria existir (área=${area2d})`);
    if (crossXZ < 0) upwardCount += 1;
    else downwardCount += 1;
  }
  assert.equal(downwardCount, 0, 'Nenhuma face da malha pode ter normal invertida (-Y)');
  assert.equal(upwardCount, meshData.triangles.length);

  const built1x = buildRealTerrainMeshObject(meshData, 1);
  const built3x = buildRealTerrainMeshObject(meshData, 3);
  assert.ok(built1x && built3x);

  const normals1x = built1x.surfaceMesh.geometry.getAttribute('normal');
  assert.ok(normals1x && normals1x.count === meshData.triangles.length * 3);
  for (let i = 0; i < normals1x.count; i += 1) {
    const ny = normals1x.getY(i);
    assert.ok(Number.isFinite(ny) && ny > 0, `Normal de vértice deve apontar para +Y (ny=${ny})`);
  }

  const box1 = new THREE.Box3().setFromObject(built1x.surfaceMesh);
  const box3 = new THREE.Box3().setFromObject(built3x.surfaceMesh);
  assert.ok(Math.abs(box1.min.y) < 1e-4);
  assert.ok(Math.abs(box3.min.y) < 1e-4);
  assert.ok(Math.abs(box3.max.y / box1.max.y - 3) < 1e-3);

  // Verifica que o deslocamento base em modo explodido mantém o cume abaixo de y = 0 (disco inferior)
  const sep = 28;
  const minGap = Math.max(24, sep * 0.85);
  const baseY3x = -(box3.max.y + minGap);
  assert.ok(baseY3x + box3.max.y <= -24);

  disposeObject3DResources(built1x.group);
  disposeObject3DResources(built3x.group);
});

test('Fase 5.2 (Maciço Central 250 m): mesma origem local UTM 24S, escala 1:1, separação cota/exagero/offset, drapeamento e substituição da Área de Estudo', async () => {
  clearDemTileCache();
  const centerLng = -40.3396;
  const centerLat = -20.3088;
  const circle250 = createCirclePolygon([centerLng, centerLat], 250);

  // Tile sintético suave representativo de encosta no Maciço Central
  const w = 256;
  const h = 256;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const elev = 120 + (x / w) * 90 + Math.sin((y / h) * Math.PI) * 80;
      const [r, g, b] = elevationToTerrariumRgb(elev);
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  const pngBuf = encodeRgbaPng(w, h, rgba);
  const mockFetch = (async () =>
    new Response(pngBuf, {status: 200, headers: {'content-type': 'image/png'}})) as typeof fetch;

  const buildingsLayer: GeoLayer = {
    id: 'pmv-edif-macico',
    name: 'Edificações',
    kind: 'vector',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {OBJECTID: 501, height: 12},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-40.3401, -20.3091],
                [-40.3393, -20.3091],
                [-40.3393, -20.3085],
                [-40.3401, -20.3085],
                [-40.3401, -20.3091],
              ],
            ],
          },
        },
      ],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-06-01T10:00:00Z',
      originalCrs: 'EPSG:4326',
    },
  };

  const amenitiesLayer: GeoLayer = {
    id: 'pmv-equip-macico',
    name: 'Equipamentos Públicos',
    kind: 'vector',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {OBJECTID: 601, nome: 'Mirante Teste', tipo: 'Lazer'},
          geometry: {type: 'Point', coordinates: [-40.3388, -20.3082]},
        },
      ],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-06-01T10:00:00Z',
      originalCrs: 'EPSG:4326',
    },
  };

  const sceneBuilt = buildExplodedDiscsAndDatasets(
    [buildingsLayer, amenitiesLayer],
    circle250,
  );
  const frame = sceneBuilt.frame;

  const meshData = await sampleRealTerrainMeshForStudyArea({
    frame,
    studyAreaFeature: circle250,
    gridSegments: 24,
    demOptions: {fetchFn: mockFetch},
  });

  // 1. Mesma origem local SIRGAS 2000 UTM 24S e coincidência com o centro geográfico
  assert.ok(meshData.originUtm);
  assert.ok(meshData.bboxMeters);
  assert.equal(meshData.originUtm.zone, frame.originUtm.zone);
  assert.equal(meshData.originUtm.easting, frame.originUtm.easting);
  assert.equal(meshData.originUtm.northing, frame.originUtm.northing);
  assert.ok(Math.abs(frame.originWgs84[0] - centerLng) < 1e-4);
  assert.ok(Math.abs(frame.originWgs84[1] - centerLat) < 1e-4);

  // 2. Escala horizontal e limites correspondentes ao perímetro (250 m) e ao disco vetorial
  const builtTerrain1x = buildRealTerrainMeshObject(meshData, 1);
  assert.ok(builtTerrain1x);
  const terrainBox = new THREE.Box3().setFromObject(builtTerrain1x.surfaceMesh);
  const plateGeom = buildStudyPlateGeometries(frame, 0.1);
  plateGeom.plateGeometry.computeBoundingBox();
  const plateBox = plateGeom.plateGeometry.boundingBox!;

  const terrainCenterX = (terrainBox.min.x + terrainBox.max.x) / 2;
  const terrainCenterZ = (terrainBox.min.z + terrainBox.max.z) / 2;
  assert.ok(Math.abs(terrainCenterX) < 1.5, `Centro X do terreno deve estar em 0 (${terrainCenterX})`);
  assert.ok(Math.abs(terrainCenterZ) < 1.5, `Centro Z do terreno deve estar em 0 (${terrainCenterZ})`);
  assert.ok(Math.abs(terrainBox.min.x - plateBox.min.x) < 1.5);
  assert.ok(Math.abs(terrainBox.max.x - plateBox.max.x) < 1.5);
  assert.ok(Math.abs(terrainBox.min.z - plateBox.min.z) < 1.5);
  assert.ok(Math.abs(terrainBox.max.z - plateBox.max.z) < 1.5);
  plateGeom.plateGeometry.dispose();
  plateGeom.outlineGeometry.dispose();

  // 3. Separação estrita entre altitude real, cota de referência, exagero (1x vs 3x) e offset vertical
  const refElev = meshData.referenceElevationMeters!;
  const origMinElev = meshData.minElevationMeters!;
  const origMaxElev = meshData.maxElevationMeters!;
  const sampleFirstTriE0 = meshData.triangles[0].e0;

  assert.equal(computeTerrainVertexRenderedY(refElev, refElev, 1, 0), 0);
  assert.equal(computeTerrainVertexRenderedY(refElev + 50, refElev, 1, 0), 50);
  assert.equal(computeTerrainVertexRenderedY(refElev + 50, refElev, 3, 0), 150);
  assert.equal(computeTerrainVertexRenderedY(refElev + 50, refElev, 3, 20), 170);

  const builtTerrain3x = buildRealTerrainMeshObject(meshData, 3);
  assert.ok(builtTerrain3x);
  // Altitudes reais preservadas sem mutação
  assert.equal(meshData.minElevationMeters, origMinElev);
  assert.equal(meshData.maxElevationMeters, origMaxElev);
  assert.equal(meshData.triangles[0].e0, sampleFirstTriE0);

  // Sem transformação duplicada: targetY isolado/alinhado usa apenas offset (sem -219m)
  assert.equal(
    computeTerrainTargetY({
      terrainVisualHeightM: builtTerrain3x.visualHeightMeters,
      isExploded: true,
      globalSeparation: 40,
      explodedTerrainOffsetY: 12,
      isolateTerrainOnly: true,
    }),
    12,
  );
  assert.equal(
    computeTerrainTargetY({
      terrainVisualHeightM: builtTerrain3x.visualHeightMeters,
      isExploded: false,
      globalSeparation: 40,
      explodedTerrainOffsetY: 0,
      alignLayersToTerrain: true,
    }),
    0,
  );

  // 4. Alinhamento horizontal X/Z e drapeamento de edificações e equipamentos sobre o relevo
  const exag = 1.5;
  const drape = (x: number, z: number) => {
    const elev = sampleElevationFromTerrainMeshGrid(meshData, x, z);
    return ((elev ?? refElev) - refElev) * exag;
  };

  const bldDisc = sceneBuilt.discs.find((d) => d.id === 'slot-buildings')!;
  const amnDisc = sceneBuilt.discs.find((d) => d.id === 'slot-amenities')!;
  const builtBldDraped = buildExplodedDiscObject(
    bldDisc,
    sceneBuilt.datasetsByDiscId['slot-buildings'],
    frame,
    {...DEFAULT_EXPLODED_SETTINGS, alignLayersToTerrain: true, isExploded: false},
    drape,
  );
  const builtAmnDraped = buildExplodedDiscObject(
    amnDisc,
    sceneBuilt.datasetsByDiscId['slot-amenities'],
    frame,
    {...DEFAULT_EXPLODED_SETTINGS, alignLayersToTerrain: true, isExploded: false},
    drape,
  );

  // Verifica que o equipamento público em Empilhar + Alinhar mantém exatamente (X, Z) e repousa em Y = drape(X, Z)
  const amnPt = sceneBuilt.datasetsByDiscId['slot-amenities'].points[0].point;
  const amnInst = builtAmnDraped.group.children.find(
    (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh,
  );
  assert.ok(amnInst);
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  amnInst.getMatrixAt(0, m);
  pos.setFromMatrixPosition(m);
  assert.ok(Math.abs(pos.x - amnPt.x) < 1e-4);
  assert.ok(Math.abs(pos.z - amnPt.z) < 1e-4);
  const expectedGroundY = drape(amnPt.x, amnPt.z);
  assert.ok(
    Math.abs(pos.y - (expectedGroundY + 0.03)) < 1e-3,
    `Equipamento deve repousar exatamente na elevação do relevo (${pos.y} vs ${expectedGroundY})`,
  );

  // Verifica que a edificação drapeada possui saia inferior acompanhando o menor declive sem flutuar e caixa no mesmo X/Z
  const bldBox = new THREE.Box3().setFromObject(builtBldDraped.group);
  const bldExpectedCenter = sceneBuilt.datasetsByDiscId['slot-buildings'].polygons[0].rings[0][0];
  assert.ok(
    bldBox.min.x <= bldExpectedCenter.x && bldBox.max.x >= bldExpectedCenter.x,
  );
  assert.ok(
    bldBox.min.z <= bldExpectedCenter.z && bldBox.max.z >= bldExpectedCenter.z,
  );

  // Guias de alinhamento compartilham exatamente o perímetro local da Área de Estudo
  const guides = buildTerrainAlignmentGuides(frame, meshData, 1.5, -180, 40);
  assert.ok(guides);
  const gAttr = guides.geometry.getAttribute('position');
  assert.ok(gAttr && gAttr.count >= 6);
  for (let i = 0; i < gAttr.count; i += 2) {
    assert.equal(gAttr.getX(i), gAttr.getX(i + 1));
    assert.equal(gAttr.getZ(i), gAttr.getZ(i + 1));
    assert.ok(Math.abs(Math.hypot(gAttr.getX(i), gAttr.getZ(i)) - 250) < 1.5);
  }
  guides.geometry.dispose();
  (guides.material as THREE.Material).dispose();

  // 5. Substituição da Área de Estudo recalcula origem, limites e alinha novo terreno sem offset residual
  const circle2 = createCirclePolygon([-40.3128, -20.3155], 120);
  const frame2 = createLocalMetricFrame(circle2);
  const meshData2 = await sampleRealTerrainMeshForStudyArea({
    frame: frame2,
    studyAreaFeature: circle2,
    gridSegments: 16,
    demOptions: {fetchFn: mockFetch},
  });
  assert.notEqual(meshData2.originUtm?.easting, meshData.originUtm?.easting);
  const built2 = buildRealTerrainMeshObject(meshData2, 1);
  assert.ok(built2);
  const box2 = new THREE.Box3().setFromObject(built2.surfaceMesh);
  assert.ok(Math.abs((box2.min.x + box2.max.x) / 2) < 1.5);
  assert.ok(Math.abs(box2.max.x - 120) < 2.5);

  disposeObject3DResources(builtTerrain1x.group);
  disposeObject3DResources(builtTerrain3x.group);
  disposeObject3DResources(builtBldDraped.group);
  disposeObject3DResources(builtAmnDraped.group);
  disposeObject3DResources(built2.group);
});


