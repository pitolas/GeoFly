import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type {Feature, Polygon} from 'geojson';
import {
  DEFAULT_LAYER_STYLE,
  DEFAULT_SOLAR_SETTINGS,
} from '../../constants/basemaps';
import {OPEN_DEM_SOURCES} from '../../services/elevationDem';
import {buildSolarPositionsCsvContent} from '../../services/exporters';
import {generateSolarTrajectorySvg} from '../../services/svgExporter';
import type {GeoLayer, TerrainMeshGridData} from '../../types/geoarch';
import {
  buildExplodedDiscsAndDatasets,
  createLocalMetricFrame,
  DEFAULT_EXPLODED_SETTINGS,
} from '../explodedCoordinates';
import {
  buildExplodedDiscObject,
  disposeObject3DResources,
} from '../explodedGeometryBuilder';
import {
  buildSolarOverlayScene,
  computeSolarLightParams,
  applySolarLightingToThreeScene,
  resolveSolarShadowMapSize,
  updateSolarOverlayInstantPosition,
} from '../solar3dScene';
import {
  buildSolarPreparedMetrics,
  computeDailySolarTrajectory,
  computeDemSolarShadowOverlay,
  computeSolarPosition,
  computeSolarPositionsTable,
  evaluateBuildingShadowCoverage,
  evaluateSolarShadowAtSamples,
  localDateTimeToUtcDate,
  resolveSolarReferencePoint,
  solarAnglesToThreeVector,
} from '../solarAnalysis';
import {createCirclePolygon} from '../spatialAnalysis';
import {
  applyTerrainSurfacePresentation,
  buildRealTerrainMeshObject,
} from '../terrainMeshBuilder';

/**
 * Implementação independente das equações solares da NOAA (Solar Calculation Details)
 * para validação cruzada independente do SunCalc em Vitória-ES.
 */
function noaaReferenceSolarPosition(utcDate: Date, latDeg: number, lngDeg: number) {
  const rad = Math.PI / 180;
  const deg = 180 / Math.PI;
  const jd = utcDate.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545.0) / 36525.0;

  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c =
    Math.sin(m * rad) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m * rad) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * m * rad) * 0.000289;
  const trueLong = l0 + c;
  const omega = 125.04 - 1934.136 * t;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * rad);

  const obliq0 =
    23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliqCorr = obliq0 + 0.00256 * Math.cos(omega * rad);

  const decl = Math.asin(Math.sin(obliqCorr * rad) * Math.sin(lambda * rad)) * deg;
  const y = Math.tan((obliqCorr / 2) * rad) ** 2;
  const eqTimeMin =
    4 *
    deg *
    (y * Math.sin(2 * l0 * rad) -
      2 * e * Math.sin(m * rad) +
      4 * e * y * Math.sin(m * rad) * Math.cos(2 * l0 * rad) -
      0.5 * y * y * Math.sin(4 * l0 * rad) -
      1.25 * e * e * Math.sin(2 * m * rad));

  const utcMin =
    utcDate.getUTCHours() * 60 +
    utcDate.getUTCMinutes() +
    utcDate.getUTCSeconds() / 60;
  const trueSolarMin = (((utcMin + eqTimeMin + 4 * lngDeg) % 1440) + 1440) % 1440;
  const hourAngle = trueSolarMin / 4 < 0 ? trueSolarMin / 4 + 180 : trueSolarMin / 4 - 180;

  const cosZenith =
    Math.sin(latDeg * rad) * Math.sin(decl * rad) +
    Math.cos(latDeg * rad) * Math.cos(decl * rad) * Math.cos(hourAngle * rad);
  const zenith = Math.acos(Math.max(-1, Math.min(1, cosZenith))) * deg;
  const altitudeDeg = 90 - zenith;

  let azimuthDeg: number;
  const denom = Math.cos(latDeg * rad) * Math.sin(zenith * rad);
  if (Math.abs(denom) < 1e-9) {
    azimuthDeg = 180;
  } else {
    const val =
      (Math.sin(latDeg * rad) * Math.cos(zenith * rad) - Math.sin(decl * rad)) / denom;
    const base = Math.acos(Math.max(-1, Math.min(1, val))) * deg;
    azimuthDeg = hourAngle > 0 ? (base + 180) % 360 : (540 - base) % 360;
  }

  return {azimuthDeg, altitudeDeg};
}

function circularAngleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

const VITORIA_LAT = -20.3155;
const VITORIA_LNG = -40.3128;

test('Conversão de fuso horário local (America/Sao_Paulo) nunca trata horário como UTC', () => {
  const utcFromVitoria = localDateTimeToUtcDate('2026-12-21', 600, 'America/Sao_Paulo');
  const utcDirect = localDateTimeToUtcDate('2026-12-21', 600, 'UTC');

  // America/Sao_Paulo é UTC-3: 10:00 local == 13:00 UTC
  assert.equal(utcFromVitoria.getUTCHours(), 13);
  assert.equal(utcFromVitoria.getUTCMinutes(), 0);
  assert.equal(utcDirect.getUTCHours(), 10);
  assert.notEqual(utcFromVitoria.getTime(), utcDirect.getTime());

  // America/Rio_Branco é UTC-5: 10:00 local == 15:00 UTC
  const utcFromAcre = localDateTimeToUtcDate('2026-12-21', 600, 'America/Rio_Branco');
  assert.equal(utcFromAcre.getUTCHours(), 15);
});

test('Validação astronômica cruzada (SunCalc vs NOAA) para Vitória-ES em solstícios e equinócio', () => {
  const dates = [
    {dateStr: '2026-12-21', label: 'Solstício de Verão Sul'},
    {dateStr: '2026-03-20', label: 'Equinócio de Outono Sul'},
    {dateStr: '2026-06-21', label: 'Solstício de Inverno Sul'},
  ];

  for (const {dateStr, label} of dates) {
    for (const min of [540, 720, 960]) {
      const utcDate = localDateTimeToUtcDate(dateStr, min, 'America/Sao_Paulo');
      const pos = computeSolarPosition(
        utcDate,
        VITORIA_LAT,
        VITORIA_LNG,
        'America/Sao_Paulo',
      );
      const noaa = noaaReferenceSolarPosition(utcDate, VITORIA_LAT, VITORIA_LNG);

      assert.ok(
        circularAngleDiff(pos.azimuthNorthDeg, noaa.azimuthDeg) < 0.8,
        `${label} ${min}min azimute divergente: ${pos.azimuthNorthDeg} vs ${noaa.azimuthDeg}`,
      );
      assert.ok(
        Math.abs(pos.altitudeDeg - noaa.altitudeDeg) < 0.6,
        `${label} ${min}min altura solar divergente: ${pos.altitudeDeg} vs ${noaa.altitudeDeg}`,
      );
    }
  }

  // No solstício de inverno Sul (21/06), ao meio-dia em Vitória (-20.3°), o Sol está bem ao Norte (azimute ~0°/360°)
  const winterNoon = computeSolarPosition(
    localDateTimeToUtcDate('2026-06-21', 720, 'America/Sao_Paulo'),
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );
  assert.ok(
    circularAngleDiff(winterNoon.azimuthNorthDeg, 0) < 25,
    `Sol de inverno ao meio-dia deve estar ao Norte, obtido ${winterNoon.azimuthNorthDeg}°`,
  );
  assert.ok(
    winterNoon.altitudeDeg > 40 && winterNoon.altitudeDeg < 50,
    `Altura máxima no inverno em Vitória ~46°, obtido ${winterNoon.altitudeDeg}°`,
  );
});

test('Eixos Three.js (+X Leste, +Y Elevação, -Z Norte) e projeção de sombras consistentes', () => {
  // Sol exatamente a Leste (azimute 90°, altura 30°): +X positivo, +Y positivo, Z ~ 0
  const eastVec = solarAnglesToThreeVector(90, 30);
  assert.ok(eastVec.x > 0.8, 'Sol a Leste deve ter X positivo');
  assert.ok(Math.abs(eastVec.z) < 1e-6, 'Sol a Leste deve ter Z ~ 0');
  assert.ok(Math.abs(eastVec.y - 0.5) < 1e-6, 'sin(30°) = 0.5');

  // Sol exatamente ao Norte (azimute 0°, altura 45°): Z negativo (-Z é Norte no GeoVix)
  const northVec = solarAnglesToThreeVector(0, 45);
  assert.ok(Math.abs(northVec.x) < 1e-6);
  assert.ok(northVec.z < -0.7, 'Sol ao Norte deve ter Z negativo (-Z)');

  // Sombra projetada é oposta ao azimute do Sol
  const morningVix = computeSolarPosition(
    localDateTimeToUtcDate('2026-03-20', 480, 'America/Sao_Paulo'), // 08:00 local
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );
  assert.ok(morningVix.isAboveHorizon);
  assert.ok(morningVix.sunVectorThree.x > 0, 'De manhã o Sol está a Leste (+X)');
  assert.ok(morningVix.shadowVectorThree.x < 0, 'De manhã a sombra aponta para Oeste (-X)');

  const afternoonVix = computeSolarPosition(
    localDateTimeToUtcDate('2026-03-20', 960, 'America/Sao_Paulo'), // 16:00 local
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );
  assert.ok(afternoonVix.sunVectorThree.x < 0, 'À tarde o Sol está a Oeste (-X)');
  assert.ok(afternoonVix.shadowVectorThree.x > 0, 'À tarde a sombra aponta para Leste (+X)');
});

test('Desligamento estrito da luz direta e sombras quando o Sol está abaixo do horizonte (noite)', () => {
  const nightPos = computeSolarPosition(
    localDateTimeToUtcDate('2026-06-21', 120, 'America/Sao_Paulo'), // 02:00 local
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );
  assert.equal(nightPos.isAboveHorizon, false);
  assert.ok(nightPos.altitudeDeg < 0);

  const params = computeSolarLightParams({
    solarSettings: {...DEFAULT_SOLAR_SETTINGS, enabled: true, showShadows: true},
    position: nightPos,
    frameRadiusMeters: 250,
    terrainVisualHeightM: 80,
    baseY: 0,
    backgroundTheme: 'light',
    isSoftwareGl: false,
  });

  assert.equal(params.directionalIntensity, 0);
  assert.equal(params.castShadow, false);
  assert.equal(params.isAboveHorizon, false);

  // Aplicação na cena Three.js deve zera directionalLight e desligar castShadow
  const scene = new THREE.Scene();
  const dirLight = new THREE.DirectionalLight('#ffffff', 1.5);
  const hemiLight = new THREE.HemisphereLight('#ffffff', '#333333', 0.6);
  scene.add(dirLight, hemiLight);
  applySolarLightingToThreeScene({scene, dirLight, hemiLight, rimLight: null, params});

  assert.equal(dirLight.intensity, 0);
  assert.equal(dirLight.castShadow, false);
});

test('Atualização temporal (09:00 -> 12:00 -> 16:00) atualiza luz e marcador sem reconstruir trajetória', () => {
  const studyCircle = createCirclePolygon([VITORIA_LNG, VITORIA_LAT], 200) as Feature<Polygon>;
  const frame = createLocalMetricFrame(studyCircle);
  const traj = computeDailySolarTrajectory(
    '2026-12-21',
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
    15,
  );
  const root = new THREE.Group();
  const p9 = computeSolarPosition(
    localDateTimeToUtcDate('2026-12-21', 540, 'America/Sao_Paulo'),
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );
  const p12 = computeSolarPosition(
    localDateTimeToUtcDate('2026-12-21', 720, 'America/Sao_Paulo'),
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );
  const p16 = computeSolarPosition(
    localDateTimeToUtcDate('2026-12-21', 960, 'America/Sao_Paulo'),
    VITORIA_LAT,
    VITORIA_LNG,
    'America/Sao_Paulo',
  );

  const handles = buildSolarOverlayScene({
    root,
    frame,
    trajectory: traj,
    position: p9,
    solarSettings: {...DEFAULT_SOLAR_SETTINGS, enabled: true},
    terrainBaseY: 0,
    terrainVisualHeightM: 40,
  });
  assert.ok(handles !== null);
  const initialSunPos = handles.sunSphere.position.clone();

  updateSolarOverlayInstantPosition(handles, p12, true);
  const noonSunPos = handles.sunSphere.position.clone();
  assert.ok(noonSunPos.y > initialSunPos.y, 'Sol ao meio-dia deve estar mais alto que às 09:00');

  updateSolarOverlayInstantPosition(handles, p16, true);
  const pmSunPos = handles.sunSphere.position.clone();
  assert.ok(pmSunPos.x < 0 && initialSunPos.x > 0, 'Sol move de Leste (+X) para Oeste (-X)');
});

test('Malha real do terreno DEM projeta e recebe sombras (castShadow e receiveShadow)', () => {
  const meshData: TerrainMeshGridData = {
    source: OPEN_DEM_SOURCES[0],
    cols: 3,
    rows: 3,
    minElevationMeters: 10,
    maxElevationMeters: 95,
    referenceElevationMeters: 10,
    validSampleCount: 9,
    totalGridCount: 9,
    status: 'ok',
    effectiveResolutionMeters: 5,
    triangles: [
      {p0: [-100, -100], p1: [-100, 0], p2: [0, -100], e0: 10, e1: 20, e2: 20},
    ],
  };

  const terrainObj = buildRealTerrainMeshObject(meshData, 1.5, 0.94);

  assert.ok(terrainObj !== null);
  assert.ok(terrainObj.surfaceMesh);
  assert.equal(terrainObj.surfaceMesh.castShadow, true);
  assert.equal(terrainObj.surfaceMesh.receiveShadow, true);
  terrainObj.surfaceMesh.geometry.dispose();
  terrainObj.surfaceMaterial.dispose();
  terrainObj.wireMaterial.dispose();
});

test('Edificações sem altura não recebem alturas falsas no modo geográfico e auditoria distingue fontes', () => {
  const studyCircle = createCirclePolygon([VITORIA_LNG, VITORIA_LAT], 250) as Feature<Polygon>;

  const buildingsLayer: GeoLayer = {
    id: 'layer-edificacoes',
    name: 'Edificações (PMV)',
    kind: 'vector',
    visible: true,
    groupId: 'grp-vitoria',
    isConnected: true,
    style: {...DEFAULT_LAYER_STYLE, extrude3D: true},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'PMV',
      sourceOrigin: 'vitoria-pmv',
      originalCrs: 'EPSG:4326',
      loadedAt: '2026-12-21T10:00:00Z',
    },
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: createCirclePolygon([VITORIA_LNG, VITORIA_LAT], 15).geometry,
          properties: {id: 'b1', height: 24},
        },
        {
          type: 'Feature',
          geometry: createCirclePolygon([VITORIA_LNG + 0.0004, VITORIA_LAT], 15).geometry,
          properties: {id: 'b2', pavimentos: 4},
        },
        {
          type: 'Feature',
          geometry: createCirclePolygon([VITORIA_LNG - 0.0004, VITORIA_LAT], 15).geometry,
          properties: {id: 'b3', nome: 'Galpão sem altura'},
        },
      ],
    },
  };

  const stats = evaluateBuildingShadowCoverage([buildingsLayer], studyCircle);
  assert.equal(stats.totalBuildings, 3);
  assert.equal(stats.withRegisteredHeight, 1);
  assert.equal(stats.withEstimatedLevelsHeight, 1);
  assert.equal(stats.withoutHeight, 1);

  // Com buildingsDemoExtrusion: false (padrão no modo Análise Geográfica), b3 fica plana
  const builtData = buildExplodedDiscsAndDatasets([buildingsLayer], studyCircle);
  const bldgDisc = builtData.discs.find((d) => d.id === 'slot-buildings');
  assert.ok(bldgDisc);
  assert.equal(bldgDisc.heightRealCount, 2); // b1 (height:24) e b2 (pavimentos:4 -> 12m)
  assert.equal(bldgDisc.heightMissingCount, 1); // b3 sem altura

  const bldgDataset = builtData.datasetsByDiscId[bldgDisc.id];
  const bldgObjFlat = buildExplodedDiscObject(
    bldgDisc,
    bldgDataset,
    builtData.frame,
    {...DEFAULT_EXPLODED_SETTINGS, buildingsDemoExtrusion: false},
  );
  assert.equal(bldgObjFlat.stats.renderedExtrudedBuildings, 2);
  assert.equal(bldgObjFlat.stats.renderedFlatBuildings, 1);
  disposeObject3DResources(bldgObjFlat.group);
});

test('Centroide da Área de Estudo, preparação de métricas solares e exportações CSV/SVG geram saída válida', () => {
  const studyCircle = createCirclePolygon([VITORIA_LNG, VITORIA_LAT], 200) as Feature<Polygon>;
  const ref = resolveSolarReferencePoint(studyCircle, {lat: -10, lng: -50});
  assert.equal(ref.source, 'study-area-centroid');
  assert.ok(Math.abs(ref.lat - VITORIA_LAT) < 0.001);
  assert.ok(Math.abs(ref.lng - VITORIA_LNG) < 0.001);

  const prepared = buildSolarPreparedMetrics();
  assert.equal(prepared.insolationHours.status, 'prepared-not-implemented');
  assert.equal(prepared.shadedAreaPct.status, 'prepared-not-implemented');
  assert.equal(prepared.solarRadiationKwhM2.status, 'not-calculated-no-meteo');
  assert.equal(prepared.solarRadiationKwhM2.value, null);

  const pos = computeSolarPosition(
    localDateTimeToUtcDate('2026-12-21', 600, 'America/Sao_Paulo'),
    ref.lat,
    ref.lng,
    'America/Sao_Paulo',
  );
  const table = computeSolarPositionsTable(DEFAULT_SOLAR_SETTINGS, ref.lat, ref.lng, 30);
  const traj = computeDailySolarTrajectory(
    DEFAULT_SOLAR_SETTINGS.dateStr,
    ref.lat,
    ref.lng,
    DEFAULT_SOLAR_SETTINGS.timeZone,
    15,
  );

  const csv = buildSolarPositionsCsvContent({
    projectName: 'Projeto Vitória Teste',
    solarSettings: DEFAULT_SOLAR_SETTINGS,
    activePosition: pos,
    positionsTable: table,
    activeDemSource: null,
    referenceLabel: ref.label,
  });
  assert.ok(csv.includes('America/Sao_Paulo'));
  assert.ok(csv.includes('azimute_norte_graus'));
  assert.ok(csv.includes('kWh/m2'));

  const svg = generateSolarTrajectorySvg({
    projectName: 'Projeto Vitória Teste',
    solarSettings: DEFAULT_SOLAR_SETTINGS,
    position: pos,
    trajectory: traj,
    activeDemSource: null,
    referenceLabel: ref.label,
  });
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('Análise Solar e Trajetória Aparente do Sol'));
  assert.ok(svg.includes('America/Sao_Paulo'));
  assert.ok(svg.includes('<polyline'));
  assert.ok(svg.includes('<path'));
});

function createFonteGrandeRidgeMesh(): {
  studyCircle: Feature<Polygon>;
  frame: ReturnType<typeof createLocalMetricFrame>;
  meshData: TerrainMeshGridData;
} {
  const studyCircle = createCirclePolygon([-40.3396, -20.3088], 500) as Feature<Polygon>;
  const frame = createLocalMetricFrame(studyCircle);
  const cols = 40;
  const rows = 40;
  const minX = -500;
  const maxX = 500;
  const minZ = -500;
  const maxZ = 500;
  const width = 1000;
  const depth = 1000;
  const cellW = width / cols;
  const cellD = depth / rows;
  const gridElevations: number[] = [];

  // Crista Norte-Sul simétrica no centro (pico ~309 m em x=0, z=0) e vales a 40 m nos flancos Leste/Oeste
  const elevFn = (x: number, z: number) => {
    const ridgeX = Math.exp(-((x / 95) ** 2));
    const ridgeZ = Math.exp(-((z / 320) ** 2));
    return 40 + 269 * ridgeX * ridgeZ;
  };

  for (let r = 0; r <= rows; r += 1) {
    const z = minZ + r * cellD;
    for (let c = 0; c <= cols; c += 1) {
      const x = minX + c * cellW;
      gridElevations.push(elevFn(x, z));
    }
  }

  const triangles: TerrainMeshGridData['triangles'] = [];
  const stride = cols + 1;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x0 = minX + c * cellW;
      const x1 = x0 + cellW;
      const z0 = minZ + r * cellD;
      const z1 = z0 + cellD;
      const e00 = gridElevations[r * stride + c];
      const e10 = gridElevations[r * stride + c + 1];
      const e01 = gridElevations[(r + 1) * stride + c];
      const e11 = gridElevations[(r + 1) * stride + c + 1];
      triangles.push({p0: [x0, z0], p1: [x0, z1], p2: [x1, z0], e0: e00, e1: e01, e2: e10});
      triangles.push({p0: [x1, z0], p1: [x0, z1], p2: [x1, z1], e0: e10, e1: e01, e2: e11});
    }
  }

  return {
    studyCircle,
    frame,
    meshData: {
      source: OPEN_DEM_SOURCES[0],
      cols,
      rows,
      minElevationMeters: 40,
      maxElevationMeters: 309,
      referenceElevationMeters: 40,
      validSampleCount: gridElevations.length,
      totalGridCount: gridElevations.length,
      status: 'ok',
      effectiveResolutionMeters: 25,
      bboxMeters: {minX, maxX, minZ, maxZ, width, depth},
      gridElevations,
      triangles,
    },
  };
}

test('Fonte Grande (2026-12-21, 1,0x): sombras físicas do relevo mudam nos flancos entre 08:00, 09:00, 12:00, 15:00 e 17:00', () => {
  const {frame, meshData} = createFonteGrandeRidgeMesh();
  const times = [
    {label: '08:00', min: 480},
    {label: '09:00', min: 540},
    {label: '12:00', min: 720},
    {label: '15:00', min: 900},
    {label: '17:00', min: 1020},
  ];

  const results: Record<
    string,
    {west: string; east: string; peak: string; shadedPct: number | null}
  > = {};

  for (const t of times) {
    const pos = computeSolarPosition(
      localDateTimeToUtcDate('2026-12-21', t.min, 'America/Sao_Paulo'),
      -20.3088,
      -40.3396,
      'America/Sao_Paulo',
    );
    assert.equal(pos.isAboveHorizon, true, `${t.label} deve estar acima do horizonte`);

    // Valida parâmetros de Three.js tanto com GPU quanto com WebGL Software
    for (const softGl of [false, true]) {
      const lp = computeSolarLightParams({
        solarSettings: {
          ...DEFAULT_SOLAR_SETTINGS,
          enabled: true,
          showShadows: true,
          shadowQuality: 'high',
        },
        position: pos,
        frameRadiusMeters: frame.radiusMeters,
        terrainVisualHeightM: 269,
        baseY: 0,
        backgroundTheme: 'light',
        isSoftwareGl: softGl,
      });
      assert.equal(
        lp.castShadow,
        true,
        `${t.label} (softGl=${softGl}) deve habilitar castShadow`,
      );
      assert.ok(lp.directionalIntensity > 0, `${t.label} deve ter luz solar direta > 0`);
      assert.ok(lp.ambientIntensity < 0.4, 'Luz ambiente contida preserva contraste de sombra');
      assert.ok(lp.shadowFar > lp.shadowNear && lp.shadowNear > 0);
      assert.equal(
        resolveSolarShadowMapSize('high', softGl),
        softGl ? 1024 : 4096,
      );
    }

    const checks = evaluateSolarShadowAtSamples({
      samples: [
        {id: 'west-flank', x: -120, z: 0},
        {id: 'peak', x: 0, z: 0},
        {id: 'east-flank', x: 120, z: 0},
      ],
      meshData,
      position: pos,
      exaggeration: 1.0,
    });
    const overlay = computeDemSolarShadowOverlay({
      meshData,
      frame,
      position: pos,
      exaggeration: 1.0,
      maxGridSize: 48,
    });
    assert.ok(overlay !== null);

    results[t.label] = {
      west: checks.find((c) => c.id === 'west-flank')!.status,
      east: checks.find((c) => c.id === 'east-flank')!.status,
      peak: checks.find((c) => c.id === 'peak')!.status,
      shadedPct: overlay.shadedAreaPct,
    };
  }

  // Manhã (Sol a Leste): flanco Oeste sombreado pela crista, flanco Leste iluminado
  assert.equal(results['08:00'].west, 'shaded');
  assert.equal(results['08:00'].east, 'lit');
  assert.equal(results['09:00'].west, 'shaded');
  assert.equal(results['09:00'].east, 'lit');

  // Meio-dia (Sol alto ~86°): ambos os flancos iluminados e fração sombreada muito menor
  assert.equal(results['12:00'].west, 'lit');
  assert.equal(results['12:00'].east, 'lit');
  assert.equal(results['12:00'].peak, 'lit');
  assert.ok((results['12:00'].shadedPct ?? 100) < (results['08:00'].shadedPct ?? 0));
  assert.ok((results['12:00'].shadedPct ?? 100) < (results['17:00'].shadedPct ?? 0));

  // Tarde (Sol a Oeste): flanco Leste sombreado pela crista, flanco Oeste iluminado
  assert.equal(results['15:00'].east, 'shaded');
  assert.equal(results['15:00'].west, 'lit');
  assert.equal(results['17:00'].east, 'shaded');
  assert.equal(results['17:00'].west, 'lit');

  // Sombra real é geométrica e independente da intensidade da luz ambiente
  const pos17 = computeSolarPosition(
    localDateTimeToUtcDate('2026-12-21', 1020, 'America/Sao_Paulo'),
    -20.3088,
    -40.3396,
    'America/Sao_Paulo',
  );
  const lpLowAmb = computeSolarLightParams({
    solarSettings: {...DEFAULT_SOLAR_SETTINGS, enabled: true, ambientIntensity: 0.05},
    position: pos17,
    frameRadiusMeters: frame.radiusMeters,
    terrainVisualHeightM: 269,
    baseY: 0,
    backgroundTheme: 'light',
    isSoftwareGl: false,
  });
  const lpHighAmb = computeSolarLightParams({
    solarSettings: {...DEFAULT_SOLAR_SETTINGS, enabled: true, ambientIntensity: 0.85},
    position: pos17,
    frameRadiusMeters: frame.radiusMeters,
    terrainVisualHeightM: 269,
    baseY: 0,
    backgroundTheme: 'light',
    isSoftwareGl: false,
  });
  assert.equal(lpLowAmb.castShadow, true);
  assert.equal(lpHighAmb.castShadow, true);
  assert.ok(lpLowAmb.directionVector.distanceTo(lpHighAmb.directionVector) < 1e-6);
});

test('Modos de apresentação do terreno (Sólido, Malha visível, Transparente) atualizam material sem reconstruir malha', () => {
  const {meshData} = createFonteGrandeRidgeMesh();
  const built = buildRealTerrainMeshObject(meshData, 1.0, {
    surfaceMode: 'solid',
    opacity: 1,
    showWireframe: false,
  });
  assert.ok(built !== null);
  const initialGeom = built.surfaceMesh.geometry;

  // Padrão sólido opaco sem wireframe e projetando/recebendo sombras
  assert.equal(built.surfaceMaterial.transparent, false);
  assert.equal(built.surfaceMaterial.opacity, 1);
  assert.equal(built.surfaceMaterial.side, THREE.FrontSide);
  assert.equal(built.surfaceMaterial.shadowSide, THREE.DoubleSide);
  assert.equal(built.wireOverlay.visible, false);
  assert.equal(built.surfaceMesh.castShadow, true);
  assert.equal(built.surfaceMesh.receiveShadow, true);

  // Alterna para Malha visível
  applyTerrainSurfacePresentation(built, {
    surfaceMode: 'solid-wireframe',
    opacity: 1,
    showWireframe: true,
  });
  assert.equal(built.surfaceMesh.geometry, initialGeom);
  assert.equal(built.surfaceMaterial.transparent, false);
  assert.equal(built.wireOverlay.visible, true);

  // Alterna para Transparente 55%
  applyTerrainSurfacePresentation(built, {
    surfaceMode: 'transparent',
    opacity: 0.55,
    showWireframe: false,
  });
  assert.equal(built.surfaceMesh.geometry, initialGeom);
  assert.equal(built.surfaceMaterial.transparent, true);
  assert.ok(Math.abs(built.surfaceMaterial.opacity - 0.55) < 1e-6);
  assert.equal(built.wireOverlay.visible, false);

  // Retorna para Sólido opaco
  applyTerrainSurfacePresentation(built, {
    surfaceMode: 'solid',
    opacity: 1,
    showWireframe: false,
  });
  assert.equal(built.surfaceMesh.geometry, initialGeom);
  assert.equal(built.surfaceMaterial.transparent, false);
  assert.equal(built.surfaceMaterial.opacity, 1);
  assert.equal(built.wireOverlay.visible, false);

  disposeObject3DResources(built.group);
});

