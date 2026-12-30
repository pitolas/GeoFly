import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE} from '../../constants/basemaps';
import {OPEN_DEM_SOURCES} from '../../services/elevationDem';
import type {
  GeoLayer,
  IdentifiedFeature3D,
  TerrainMeshGridData,
} from '../../types/geoarch';
import {
  collectBuildingTerrainSamplePoints,
  computeBuildingVolumetryFromSamples,
  inspectBuildingVolumetry,
  resolveLayerBuildingVolumetry,
  summarizeBuildingVolumetry,
} from '../buildingVolumetry';
import {wgs84ToSirgasUtm24S} from '../crs';
import {
  buildExplodedDiscsAndDatasets,
  createLocalMetricFrame,
  DEFAULT_EXPLODED_SETTINGS,
} from '../explodedCoordinates';
import {
  buildExplodedDiscObject,
  disposeObject3DResources,
} from '../explodedGeometryBuilder';
import {resolveFeatureHeight} from '../geoprocessing';
import {evaluateBuildingShadowCoverage} from '../solarAnalysis';
import {createCirclePolygon} from '../spatialAnalysis';
import {sampleElevationFromTerrainMeshGrid} from '../terrainMeshBuilder';

const CENTER_LNG = -40.3128;
const CENTER_LAT = -20.3155;

function makeRectPolygon(
  dLngMin: number,
  dLatMin: number,
  dLngMax: number,
  dLatMax: number,
  props: Record<string, unknown>,
  id?: number,
): Feature<Polygon> {
  return {
    type: 'Feature',
    id,
    properties: props,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [CENTER_LNG + dLngMin, CENTER_LAT + dLatMin],
          [CENTER_LNG + dLngMax, CENTER_LAT + dLatMin],
          [CENTER_LNG + dLngMax, CENTER_LAT + dLatMax],
          [CENTER_LNG + dLngMin, CENTER_LAT + dLatMax],
          [CENTER_LNG + dLngMin, CENTER_LAT + dLatMin],
        ],
      ],
    },
  };
}

function createSyntheticTerrainGrid(
  studyAreaFeature: Feature<Polygon>,
  elevFn: (localX: number, localZ: number) => number,
): TerrainMeshGridData {
  const frame = createLocalMetricFrame(studyAreaFeature);
  const cols = 16;
  const rows = 16;
  const minX = frame.bboxMeters.minX - 20;
  const maxX = frame.bboxMeters.maxX + 20;
  const minZ = frame.bboxMeters.minZ - 20;
  const maxZ = frame.bboxMeters.maxZ + 20;

  const gridElevations: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const tz = r / rows;
    const z = minZ + (maxZ - minZ) * tz;
    for (let c = 0; c <= cols; c++) {
      const tx = c / cols;
      const x = minX + (maxX - minX) * tx;
      gridElevations.push(elevFn(x, z));
    }
  }

  const validElevs = gridElevsOnlyFinite(gridElevations);
  const minElev = Math.min(...validElevs);
  const maxElev = Math.max(...validElevs);
  const refElev = (minElev + maxElev) / 2;

  return {
    status: 'ok',
    source: OPEN_DEM_SOURCES[0],
    originUtm: frame.originUtm,
    cols,
    rows,
    bboxMeters: {
      minX,
      maxX,
      minZ,
      maxZ,
      width: maxX - minX,
      depth: maxZ - minZ,
    },
    gridElevations,
    triangles: [],
    minElevationMeters: minElev,
    maxElevationMeters: maxElev,
    referenceElevationMeters: refElev,
    validSampleCount: gridElevations.length,
    totalGridCount: gridElevations.length,
    effectiveResolutionMeters: 10,
  };
}

function gridElevsOnlyFinite(vals: number[]): number[] {
  return vals.filter(Number.isFinite);
}

function makeBuildingsLayer(
  features: Feature<Polygon | MultiPolygon>[],
  overrides?: Partial<GeoLayer>,
): GeoLayer {
  const style = {
    ...DEFAULT_LAYER_STYLE,
    fillColor: '#64748b',
    strokeColor: '#334155',
    extrude3D: true,
    heightField: 'cotaMDS',
  };
  return {
    id: 'mun-edificacoes',
    name: 'Edificações (PMV)',
    kind: 'vector',
    groupId: 'municipal',
    visible: true,
    isConnected: true,
    data: {type: 'FeatureCollection', features},
    style,
    defaultStyle: style,
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Edificações (DadosAbertos · ID 20)',
      sourceOrigin: 'vitoria-pmv',
      serviceId: 'DadosAbertos',
      arcgisLayerId: 20,
      serviceType: 'municipal',
      originalCrs: 'EPSG:31984',
      loadedAt: '2026-12-15T12:00:00.000Z',
    },
    ...overrides,
  };
}

test('1. Cálculo cotaMDS - altitude_terreno_base nunca usa cotaMDS direto e preserva atributos originais', async () => {
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 250);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 12.0);
  const feat = makeRectPolygon(
    -0.00015,
    -0.00015,
    0.00015,
    0.00015,
    {OBJECTID: 2045, cotaMDS: 38.5, bairro: 'Centro'},
    2045,
  );
  const layer = makeBuildingsLayer([feat]);

  // Proteção explícita mesmo se style.heightField apontar para 'cotaMDS'
  const directBlock = resolveFeatureHeight(feat.properties, 'cotaMDS', 'pavimentos', 3);
  assert.equal(directBlock.height, null);
  assert.equal(directBlock.source, 'missing');

  const {layer: resolvedLayer, summary} = await resolveLayerBuildingVolumetry(layer, {
    activeDemSource: OPEN_DEM_SOURCES[0],
    terrainMeshData: terrain,
    sampler: async (pts) => pts.map(() => 12.0),
  });

  const resolvedFeat = resolvedLayer.data.features[0];
  const props = resolvedFeat.properties as Record<string, unknown>;
  assert.equal(props.OBJECTID, 2045);
  assert.equal(props.cotaMDS, 38.5);
  assert.equal(props.bairro, 'Centro');
  assert.deepEqual(resolvedFeat.geometry, feat.geometry);

  assert.equal(props._geoarch_height, 26.5);
  assert.equal(props._geoarch_has_height, true);
  assert.equal(props._geoarch_terrain_elev_m, 12);
  // Open-Terrarium tem referencial EGM96 -> sinalizado como estimativa com aviso metodológico
  assert.equal(props._geoarch_volumetry_status, 'estimated-datum-unconfirmed');
  assert.equal(summary.estimatedDatumCount, 1);
  assert.ok(summary.datumWarning && summary.datumWarning.includes('Estimativa altimétrica'));

  // Em fonte institucional compatível (vitoria-mdt-oficial), status é 'valid-cotamds'
  const officialDem = {
    ...OPEN_DEM_SOURCES[0],
    id: 'vitoria-mdt-oficial',
    origin: 'vitoria-mdt-oficial' as const,
    verticalDatum: 'SIRGAS 2000 / Imbituba',
  };
  const {layer: officialResolved} = await resolveLayerBuildingVolumetry(layer, {
    activeDemSource: officialDem,
    sampler: async (pts) => pts.map(() => 12.0),
  });
  const officialInfo = inspectBuildingVolumetry(officialResolved.data.features[0], {
    activeDemSource: officialDem,
  });
  assert.equal(officialInfo.status, 'valid-cotamds');
  assert.equal(officialInfo.relativeHeightM, 26.5);
  assert.equal(officialInfo.isEstimate, false);

  const afterResolvedHeight = resolveFeatureHeight(
    officialResolved.data.features[0].properties as Record<string, unknown>,
    'cotaMDS',
    'pavimentos',
    3,
  );
  assert.equal(afterResolvedHeight.height, 26.5);
  assert.equal(afterResolvedHeight.source, 'registered');
});

test('2. cotaMDS ausente ou nula mantém edificação plana sem extrusão inventada', async () => {
  const layer = makeBuildingsLayer([
    makeRectPolygon(-0.0002, -0.0002, -0.00005, -0.00005, {OBJECTID: 1, cotaMDS: null}, 1),
    makeRectPolygon(0.00005, 0.00005, 0.0002, 0.0002, {OBJECTID: 2, cotaMDS: 'sem dado'}, 2),
  ]);

  const {layer: resolved, summary} = await resolveLayerBuildingVolumetry(layer, {
    activeDemSource: OPEN_DEM_SOURCES[0],
    sampler: async (pts) => pts.map(() => 10),
  });

  assert.equal(summary.missingCotaMdsCount, 2);
  for (const f of resolved.data.features) {
    assert.equal(f.properties?._geoarch_has_height, false);
    assert.equal(f.properties?._geoarch_height, 0);
    assert.equal(f.properties?._geoarch_volumetry_status, 'missing-cotamds');
    const info = inspectBuildingVolumetry(f, {activeDemSource: OPEN_DEM_SOURCES[0]});
    assert.equal(info.relativeHeightM, null);
    assert.equal(info.cotaMdsM, null);
  }
});

test('3. Terreno inclinado, polígonos com furos e MultiPolygon: amostragem multiponto, saia no 3D Explodido e escala vertical 1:1', async () => {
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 260);
  // Terreno inclinado ao longo de X (0.25 m por metro em Leste-Oeste)
  const terrain = createSyntheticTerrainGrid(studyCircle, (x) => 20 + x * 0.25);
  terrain.originUtm = wgs84ToSirgasUtm24S(CENTER_LNG, CENTER_LAT);

  // Polígono extenso (> 20 m) com furo central (pátio interno)
  const polyWithHole: Feature<Polygon> = {
    type: 'Feature',
    id: 301,
    properties: {OBJECTID: 301, cotaMDS: 45.0},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [CENTER_LNG - 0.0004, CENTER_LAT - 0.0002],
          [CENTER_LNG + 0.0004, CENTER_LAT - 0.0002],
          [CENTER_LNG + 0.0004, CENTER_LAT + 0.0002],
          [CENTER_LNG - 0.0004, CENTER_LAT + 0.0002],
          [CENTER_LNG - 0.0004, CENTER_LAT - 0.0002],
        ],
        [
          [CENTER_LNG - 0.0001, CENTER_LAT - 0.0001],
          [CENTER_LNG + 0.0001, CENTER_LAT - 0.0001],
          [CENTER_LNG + 0.0001, CENTER_LAT + 0.0001],
          [CENTER_LNG - 0.0001, CENTER_LAT + 0.0001],
          [CENTER_LNG - 0.0001, CENTER_LAT - 0.0001],
        ],
      ],
    },
  };

  const samplePts = collectBuildingTerrainSamplePoints(polyWithHole);
  assert.ok(samplePts.length >= 6, 'Deve amostrar múltiplos pontos sobre a implantação extensa');

  const multiPoly: Feature<MultiPolygon> = {
    type: 'Feature',
    id: 302,
    properties: {OBJECTID: 302, cotaMDS: 40.0},
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [CENTER_LNG - 0.0008, CENTER_LAT - 0.0006],
            [CENTER_LNG - 0.0006, CENTER_LAT - 0.0006],
            [CENTER_LNG - 0.0006, CENTER_LAT - 0.0004],
            [CENTER_LNG - 0.0008, CENTER_LAT - 0.0004],
            [CENTER_LNG - 0.0008, CENTER_LAT - 0.0006],
          ],
        ],
        [
          [
            [CENTER_LNG - 0.0005, CENTER_LAT - 0.0006],
            [CENTER_LNG - 0.0003, CENTER_LAT - 0.0006],
            [CENTER_LNG - 0.0003, CENTER_LAT - 0.0004],
            [CENTER_LNG - 0.0005, CENTER_LAT - 0.0004],
            [CENTER_LNG - 0.0005, CENTER_LAT - 0.0006],
          ],
        ],
      ],
    },
  };

  const layer = makeBuildingsLayer([polyWithHole, multiPoly]);
  const infoHole = inspectBuildingVolumetry(polyWithHole, {
    layer,
    terrainMeshData: terrain,
    activeDemSource: OPEN_DEM_SOURCES[0],
  });
  assert.equal(infoHole.isSlopedTerrain, true);
  assert.ok((infoHole.terrainSlopeSpanM ?? 0) > 10);
  assert.ok(infoHole.relativeHeightM !== null && infoHole.relativeHeightM > 15);

  const buildAtExag = (exag: number) => {
    const built = buildExplodedDiscsAndDatasets(
      [layer],
      studyCircle,
      undefined,
      terrain,
    );
    const bDisc = built.discs.find((d) => d.domain === 'buildings')!;
    const bDs = built.datasetsByDiscId[bDisc.id];
    const refElev = terrain.referenceElevationMeters ?? 0;
    const terrainDrape = (x: number, z: number) => {
      const e = sampleElevationFromTerrainMeshGrid(terrain, x, z);
      return e !== null ? (e - refElev) * exag : 0;
    };
    const {group: obj} = buildExplodedDiscObject(
      bDisc,
      bDs,
      built.frame,
      DEFAULT_EXPLODED_SETTINGS,
      terrainDrape,
    );
    const meshes: THREE.Mesh[] = [];
    obj.traverse((c) => {
      if (c instanceof THREE.Mesh && c.userData.pickableFeature) {
        meshes.push(c);
      }
    });
    const holeMesh = meshes[0];
    const bbox = new THREE.Box3().setFromObject(holeMesh);
    disposeObject3DResources(obj);
    return {bbox, meshCount: meshes.length};
  };

  const res1x = buildAtExag(1.0);
  const res25x = buildAtExag(2.5);
  assert.ok(res1x.meshCount >= 1);

  // Altura vertical acima do centro não é distorcida pelo exagero do terreno (mantém escala métrica 1:1 no edifício)
  const expectedRelH = infoHole.relativeHeightM!;
  assert.ok(res1x.bbox.max.y > res1x.bbox.min.y + expectedRelH * 0.5);
  assert.ok(
    res25x.bbox.min.y !== res1x.bbox.min.y || res25x.bbox.max.y !== res1x.bbox.max.y,
    'Base acompanha a cota do terreno com exagero',
  );
});

test('4. Inconsistência altimétrica (cotaMDS <= terreno) suprime extrusão mesmo com buildingsDemoExtrusion ativo', () => {
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 200);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 30.0);
  const invalidFeat = makeRectPolygon(
    -0.00015,
    -0.00015,
    0.00015,
    0.00015,
    {OBJECTID: 404, cotaMDS: 24.0},
    404,
  );
  const info = computeBuildingVolumetryFromSamples({
    feature: invalidFeat,
    groundElevations: [30.0, 31.0],
    demSource: OPEN_DEM_SOURCES[0],
  });
  assert.equal(info.status, 'invalid-negative-or-zero');
  assert.equal(info.relativeHeightM, null);

  const layer = makeBuildingsLayer([invalidFeat]);
  const built = buildExplodedDiscsAndDatasets(
    [layer],
    studyCircle,
    undefined,
    terrain,
  );
  const bDisc = built.discs.find((d) => d.domain === 'buildings')!;
  const bDs = built.datasetsByDiscId[bDisc.id];
  assert.equal(bDisc.cotaMdsInvalidCount, 1);
  assert.equal(bDs.polygons[0].volumetryStatus, 'invalid-negative-or-zero');
  assert.equal(bDs.polygons[0].heightM, null);

  const {group: obj} = buildExplodedDiscObject(
    bDisc,
    bDs,
    built.frame,
    {...DEFAULT_EXPLODED_SETTINGS, buildingsDemoExtrusion: true},
    () => 0,
  );
  const meshes: THREE.Mesh[] = [];
  obj.traverse((c) => {
    if (c instanceof THREE.Mesh && c.userData.pickableFeature) meshes.push(c);
  });
  const bbox = new THREE.Box3().setFromObject(meshes[0]);
  const thickness = bbox.max.y - bbox.min.y;
  disposeObject3DResources(obj);
  assert.ok(thickness < 1.0, `Esperava polígono plano sem extrusão demo, obteve espessura ${thickness}`);
});

test('5. Edificações vizinhas com cotaMDS distintas geram alturas proporcionais independentes e alimentam sombras solares', async () => {
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 250);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 10.0);
  const lowBldg = makeRectPolygon(-0.0004, -0.0001, -0.0001, 0.0001, {OBJECTID: 501, cotaMDS: 18.0}, 501);
  const tallBldg = makeRectPolygon(0.0001, -0.0001, 0.0004, 0.0001, {OBJECTID: 502, cotaMDS: 52.0}, 502);
  const invalidBldg = makeRectPolygon(-0.0001, 0.0002, 0.0001, 0.0004, {OBJECTID: 503, cotaMDS: 6.0}, 503);

  const layer = makeBuildingsLayer([lowBldg, tallBldg, invalidBldg]);
  const {layer: resolved} = await resolveLayerBuildingVolumetry(layer, {
    activeDemSource: OPEN_DEM_SOURCES[0],
    terrainMeshData: terrain,
    sampler: async (pts) => pts.map(() => 10.0),
  });

  const hLow = resolved.data.features[0].properties?._geoarch_height as number;
  const hTall = resolved.data.features[1].properties?._geoarch_height as number;
  const hInv = resolved.data.features[2].properties?._geoarch_height as number;
  assert.equal(hLow, 8);
  assert.equal(hTall, 42);
  assert.equal(hInv, 0);

  const solarStats = evaluateBuildingShadowCoverage([resolved], studyCircle, terrain);
  assert.equal(solarStats.totalBuildings, 3);
  assert.equal(solarStats.withReliableHeight, 2);
  assert.equal(solarStats.withEstimatedLevelsHeight, 2);
  assert.equal(solarStats.withoutHeight, 1);
  assert.equal(solarStats.hasSufficientHeights, true);
});

test('6. Visualização simultânea DEM + Edificações cotaMDS + Zoneamento PDU 2018 preserva dados sem calcular FAR', () => {
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 250);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 15.0);
  const bldgLayer = makeBuildingsLayer([
    makeRectPolygon(-0.0002, -0.0002, 0.0002, 0.0002, {OBJECTID: 601, cotaMDS: 35.0}, 601),
  ]);
  const zoningStyle = {...DEFAULT_LAYER_STYLE, fillColor: '#a855f7', extrude3D: false};
  const zoningLayer: GeoLayer = {
    id: 'mun-zoneamento',
    name: 'Zoneamento Urbanístico — PDU 2018',
    kind: 'vector',
    groupId: 'municipal',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: [
        makeRectPolygon(-0.001, -0.001, 0.001, 0.001, {
          OBJECTID: 12,
          sigla: 'ZOP 1',
          nome: 'Zona de Ocupação Preferencial 1',
          ano: 2018,
          IDZona: 12,
        }),
      ],
    },
    style: zoningStyle,
    defaultStyle: zoningStyle,
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Zoneamento urbanístico — PDU 2018',
      sourceOrigin: 'vitoria-pmv',
      serviceType: 'municipal',
      serviceId: 'HubGeoweb',
      arcgisLayerId: 58,
      originalCrs: 'EPSG:31984',
      loadedAt: '2026-12-15T12:00:00.000Z',
    },
  };

  const built = buildExplodedDiscsAndDatasets(
    [bldgLayer, zoningLayer],
    studyCircle,
    undefined,
    terrain,
  );
  const bDisc = built.discs.find((d) => d.domain === 'buildings');
  const zDisc = built.discs.find((d) =>
    d.sourceLayerIds.includes('mun-zoneamento'),
  );
  assert.ok(bDisc && bDisc.hasData);
  assert.ok(zDisc && zDisc.hasData);
  const bDs = built.datasetsByDiscId[bDisc!.id];
  assert.equal(bDs.polygons[0].heightM, 20);

  // Confirma ausência de cálculo de FAR / coeficiente de aproveitamento / área construída total
  const summary = summarizeBuildingVolumetry(bldgLayer.data.features, {
    demSource: OPEN_DEM_SOURCES[0],
    layer: bldgLayer,
    terrainMeshData: terrain,
  });
  assert.equal('far' in summary, false);
  assert.equal('coeficienteAproveitamento' in summary, false);
  assert.equal('totalBuiltArea' in summary, false);
});

test('7. Inspeção técnica exibe OBJECTID, área, cotaMDS, terreno, altura ou "Sem dado válido" sem erros', async () => {
  const g = globalThis as Record<string, unknown>;
  if (!g.document) {
    const {JSDOM} = await import('jsdom');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost:3000/',
    });
    g.window = dom.window;
    g.document = dom.window.document;
    Object.defineProperty(globalThis, 'navigator', {
      value: dom.window.navigator,
      configurable: true,
    });
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
  }

  const React = await import('react');
  const {render, screen, cleanup} = await import('@testing-library/react');
  const {ExplodedFeaturePanel} = await import(
    '../../components/exploded/ExplodedFeaturePanel'
  );

  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 200);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 14.0);
  const validBuilding = makeRectPolygon(
    -0.00015,
    -0.00015,
    0.00015,
    0.00015,
    {OBJECTID: 777, cotaMDS: 32.0},
    777,
  );
  const invalidBuilding = makeRectPolygon(
    -0.00015,
    -0.00015,
    0.00015,
    0.00015,
    {OBJECTID: 778, cotaMDS: null},
    778,
  );

  const makePicked = (feat: Feature<Polygon>, oid: number): IdentifiedFeature3D => ({
    pickKey: `pick-${oid}`,
    layerId: 'mun-edificacoes',
    layerName: 'Edificações (PMV)',
    discId: 'slot-buildings',
    discLabel: 'Edificações',
    domain: 'buildings',
    featureId: String(oid),
    featureIndex: 0,
    object3dId: `obj-${oid}`,
    sourceOrigin: 'vitoria-pmv',
    sourceLabel: 'Base Oficial PMV',
    sourceName: 'DadosAbertos ID 20',
    loadedAt: '2026-12-15T12:00:00.000Z',
    centroidWgs84: [CENTER_LNG, CENTER_LAT],
    originalAreaM2: 950,
    clippedAreaM2: 950,
    lengthM: null,
    wasClipped: false,
    properties: feat.properties as Record<string, unknown>,
    originalFeature: feat,
    clippedFeature: feat,
  });

  cleanup();
  try {
    render(
      React.createElement(ExplodedFeaturePanel, {
        selectedFeatures: [makePicked(validBuilding, 777)],
        activeIndex: 0,
        crs: 'EPSG:31984',
        activeDemSource: OPEN_DEM_SOURCES[0],
        terrainMeshData: terrain,
        volumetryMode: 'absolute-cotamds',
        terrainExaggeration: 1,
        terrainOffsetY: 0,
        alignLayersToTerrain: true,
        isExploded: false,
        discOffsetY: 0,
        explodedSeparationY: 0,
        onSelectActiveIndex: () => {},
        onRemoveFeatureFromSelection: () => {},
        onClearSelection: () => {},
        onLocateIn2D: () => {},
        onExportCsv: () => {},
        onMergeFetchedProperties: () => {},
      }),
    );

    const validCard = screen.getByTestId('exploded-building-volumetry-card');
    const validText = validCard.textContent ?? '';
    assert.match(validText, /777/);
    assert.match(validText, /32\.00 m/);
    assert.match(validText, /14\.00 m/);
    assert.match(validText, /Y_base 0\.00 m/);
    assert.match(validText, /Y_topo 18\.00 m/);
    assert.match(validText, /18\.00 m/);
    assert.match(validText, /cota_ref = 14\.00 m/);
    assert.match(validText, /0,00 m \(Modo Análise Técnica/);
    assert.match(validText, /Modo A/);
    assert.match(validText, /Referencial não confirmado/);
    assert.match(validText, /DadosAbertos/);
  } finally {
    cleanup();
  }

  try {
    render(
      React.createElement(ExplodedFeaturePanel, {
        selectedFeatures: [makePicked(invalidBuilding, 778)],
        activeIndex: 0,
        crs: 'EPSG:31984',
        activeDemSource: OPEN_DEM_SOURCES[0],
        terrainMeshData: terrain,
        volumetryMode: 'absolute-cotamds',
        terrainExaggeration: 1,
        terrainOffsetY: 0,
        alignLayersToTerrain: true,
        isExploded: false,
        discOffsetY: 0,
        explodedSeparationY: 0,
        onSelectActiveIndex: () => {},
        onRemoveFeatureFromSelection: () => {},
        onClearSelection: () => {},
        onLocateIn2D: () => {},
        onExportCsv: () => {},
        onMergeFetchedProperties: () => {},
      }),
    );
    const invalidCard = screen.getByTestId('exploded-building-volumetry-card');
    assert.match(invalidCard.textContent ?? '', /Sem dado válido/);
  } finally {
    cleanup();
  }
});

test('8. Modo A (cotaMDS absoluta) posiciona Y_topo = cotaMDS - cota_ref sem somar relevo duas vezes e mantém (X, Z) invariante', async () => {
  const {computeBuildingSceneAltimetry} = await import('../buildingVolumetry');
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 260);
  // Terreno inclinado de 10 m a 30 m (cota_ref = média/min = 20 m aqui na grade sintética)
  const terrain = createSyntheticTerrainGrid(studyCircle, (x) => 20 + x * 0.08);
  const refElev = terrain.referenceElevationMeters!;

  const bldgHighHill = makeRectPolygon(
    0.0005,
    -0.00015,
    0.0008,
    0.00015,
    {OBJECTID: 801, cotaMDS: 55.0},
    801,
  );
  const bldgLowFlat = makeRectPolygon(
    -0.0008,
    -0.00015,
    -0.0005,
    0.00015,
    {OBJECTID: 802, cotaMDS: 32.0},
    802,
  );
  const layer = makeBuildingsLayer([bldgHighHill, bldgLowFlat]);

  const built = buildExplodedDiscsAndDatasets(
    [layer],
    studyCircle,
    undefined,
    terrain,
  );
  const bDisc = built.discs.find((d) => d.domain === 'buildings')!;
  const bDs = built.datasetsByDiscId[bDisc.id];

  const buildFlat = () => {
    const {group} = buildExplodedDiscObject(
      bDisc,
      bDs,
      built.frame,
      {...DEFAULT_EXPLODED_SETTINGS, alignLayersToTerrain: false},
      undefined,
      {referenceElevationM: null, volumetryMode: 'absolute-cotamds'},
    );
    const meshes: THREE.Mesh[] = [];
    group.traverse((c) => {
      if (c instanceof THREE.Mesh && c.userData.pickableFeature) meshes.push(c);
    });
    const box = new THREE.Box3().setFromObject(meshes[0]);
    disposeObject3DResources(group);
    return box;
  };

  const buildModeA = (exag: number) => {
    const terrainDrape = (x: number, z: number) => {
      const e = sampleElevationFromTerrainMeshGrid(terrain, x, z);
      return e !== null ? (e - refElev) * exag : 0;
    };
    const {group} = buildExplodedDiscObject(
      bDisc,
      bDs,
      built.frame,
      {...DEFAULT_EXPLODED_SETTINGS, alignLayersToTerrain: true},
      terrainDrape,
      {referenceElevationM: refElev, volumetryMode: 'absolute-cotamds'},
    );
    const meshes: THREE.Mesh[] = [];
    group.traverse((c) => {
      if (c instanceof THREE.Mesh && c.userData.pickableFeature) meshes.push(c);
    });
    const box = new THREE.Box3().setFromObject(meshes[0]);
    disposeObject3DResources(group);
    return box;
  };

  const flatBox = buildFlat();
  const modeA1x = buildModeA(1.0);
  const modeA15x = buildModeA(1.5);

  // Alinhamento horizontal (X, Z) idêntico entre disco plano e alinhado ao terreno
  assert.ok(Math.abs(modeA1x.min.x - flatBox.min.x) < 1e-4);
  assert.ok(Math.abs(modeA1x.max.x - flatBox.max.x) < 1e-4);
  assert.ok(Math.abs(modeA1x.min.z - flatBox.min.z) < 1e-4);
  assert.ok(Math.abs(modeA1x.max.z - flatBox.max.z) < 1e-4);

  // Topo máximo corresponde a max(cotaMDS) - refElev = 55.0 - refElev (não soma altitude do terreno!)
  const expectedMaxTopY = 55.0 - refElev;
  assert.ok(
    Math.abs(modeA1x.max.y - expectedMaxTopY) < 0.05,
    `Esperava Y_topo=${expectedMaxTopY.toFixed(2)}, obteve ${modeA1x.max.y.toFixed(2)}`,
  );
  // Mesmo com exagero 1.5x, o topo da edificação alta permanece fixado em cotaMDS - refElev
  assert.ok(
    Math.abs(modeA15x.max.y - expectedMaxTopY) < 0.05,
    `Topo em Modo A não deve subir com exagero do terreno`,
  );

  const infoHigh = inspectBuildingVolumetry(bldgHighHill, {
    layer,
    terrainMeshData: terrain,
    activeDemSource: OPEN_DEM_SOURCES[0],
  });
  const altDiag = computeBuildingSceneAltimetry(infoHigh, {
    mode: 'absolute-cotamds',
    terrainMeshData: terrain,
    terrainExaggeration: 1,
    alignLayersToTerrain: true,
    isExploded: false,
  });
  assert.equal(altDiag.isTechnicalMode, true);
  assert.equal(altDiag.appliedDisplacementY, 0);
  assert.equal(altDiag.localTopY, Number((55.0 - refElev).toFixed(2)));
});

test('9. Alternância entre Modo A (cotaMDS absoluta) e Modo B (cotaMDS - DEM) preserva planta e suprime cotaMDS inválida', async () => {
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 240);
  const terrain = createSyntheticTerrainGrid(studyCircle, (x) => 15 + x * 0.05);
  const refElev = terrain.referenceElevationMeters!;

  const validBldg = makeRectPolygon(
    0.0002,
    -0.0001,
    0.0004,
    0.0001,
    {OBJECTID: 901, cotaMDS: 42.0},
    901,
  );
  const nullBldg = makeRectPolygon(
    -0.0004,
    -0.0001,
    -0.0002,
    0.0001,
    {OBJECTID: 902, cotaMDS: null},
    902,
  );
  const layer = makeBuildingsLayer([validBldg, nullBldg]);
  const built = buildExplodedDiscsAndDatasets(
    [layer],
    studyCircle,
    undefined,
    terrain,
  );
  const bDisc = built.discs.find((d) => d.domain === 'buildings')!;
  const bDs = built.datasetsByDiscId[bDisc.id];

  const terrainDrape = (x: number, z: number) => {
    const e = sampleElevationFromTerrainMeshGrid(terrain, x, z);
    return e !== null ? (e - refElev) * 2.0 : 0;
  };

  const buildMode = (volumetryMode: 'absolute-cotamds' | 'relative-estimated') => {
    const {group} = buildExplodedDiscObject(
      bDisc,
      bDs,
      built.frame,
      {...DEFAULT_EXPLODED_SETTINGS, alignLayersToTerrain: true, buildingVolumetryMode: volumetryMode},
      terrainDrape,
      {referenceElevationM: refElev, volumetryMode},
    );
    const meshes: THREE.Mesh[] = [];
    group.traverse((c) => {
      if (c instanceof THREE.Mesh && c.userData.pickableFeature) meshes.push(c);
    });
    const box = new THREE.Box3().setFromObject(meshes[0]);
    disposeObject3DResources(group);
    return box;
  };

  const boxA = buildMode('absolute-cotamds');
  const boxB = buildMode('relative-estimated');

  // Planta horizontal idêntica nos dois modos
  assert.ok(Math.abs(boxA.min.x - boxB.min.x) < 1e-4);
  assert.ok(Math.abs(boxA.max.x - boxB.max.x) < 1e-4);
  assert.ok(Math.abs(boxA.min.z - boxB.min.z) < 1e-4);
  assert.ok(Math.abs(boxA.max.z - boxB.max.z) < 1e-4);

  // Modo A fixa topo em cotaMDS - refElev; Modo B aplica altura relativa sobre terreno com exagero 2.0x -> topos diferem
  assert.ok(Math.abs(boxA.max.y - (42.0 - refElev)) < 0.05);
  assert.ok(boxB.max.y > boxA.max.y + 0.5);
});

test('10. Separação visual de discos (offsetY / isExploded) não altera altura relativa nem Y_topo técnico', async () => {
  const {computeBuildingSceneAltimetry} = await import('../buildingVolumetry');
  const {computeDiscTargetY} = await import('../explodedCoordinates');
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 200);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 12.0);
  const feat = makeRectPolygon(
    -0.00015,
    -0.00015,
    0.00015,
    0.00015,
    {OBJECTID: 1001, cotaMDS: 36.0},
    1001,
  );
  const layer = makeBuildingsLayer([feat]);
  const built = buildExplodedDiscsAndDatasets([layer], studyCircle, undefined, terrain);
  const bDisc = built.discs.find((d) => d.domain === 'buildings')!;
  const bDs = built.datasetsByDiscId[bDisc.id];

  const info = inspectBuildingVolumetry(feat, {
    layer,
    terrainMeshData: terrain,
    activeDemSource: OPEN_DEM_SOURCES[0],
  });

  // Dados técnicos idênticos antes e depois de deslocamento visual do disco
  const diagTech = computeBuildingSceneAltimetry(info, {
    mode: 'absolute-cotamds',
    terrainMeshData: terrain,
    terrainExaggeration: 1,
    alignLayersToTerrain: true,
    isExploded: false,
    discOffsetY: 0,
    explodedSeparationY: 0,
  });
  const diagExploded = computeBuildingSceneAltimetry(info, {
    mode: 'absolute-cotamds',
    terrainMeshData: terrain,
    terrainExaggeration: 1,
    alignLayersToTerrain: false,
    isExploded: true,
    discOffsetY: 24,
    explodedSeparationY: 36,
  });

  assert.equal(diagTech.resultingHeightM, diagExploded.resultingHeightM);
  assert.equal(diagTech.localTopY, diagExploded.localTopY);
  assert.equal(diagTech.appliedDisplacementY, 0);
  assert.equal(diagExploded.appliedDisplacementY, 60);
  assert.equal(diagExploded.isTechnicalMode, false);

  const explodedY = computeDiscTargetY(
    {...bDisc, offsetY: 24},
    built.discs,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 36},
  );
  assert.ok(explodedY >= 24);
  assert.equal(bDs.polygons[0].heightM, 24);
});

test('11. Análises Solar e de Visibilidade ignoram buildingsDemoExtrusion e offsets visuais', async () => {
  const {evaluateLineOfSightFromSamples} = await import('../visibilityAnalysis');
  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 200);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 10.0);
  const featNoHeight = makeRectPolygon(
    -0.0001,
    -0.0001,
    0.0001,
    0.0001,
    {OBJECTID: 1101, cotaMDS: null},
    1101,
  );
  const layer = makeBuildingsLayer([featNoHeight]);

  // Mesmo sem altura real, evaluateBuildingShadowCoverage contabiliza 0 com altura confiável (não usa demo extrusion)
  const solar = evaluateBuildingShadowCoverage([layer], studyCircle, terrain);
  assert.equal(solar.totalBuildings, 1);
  assert.equal(solar.withReliableHeight, 0);
  assert.equal(solar.withoutHeight, 1);

  const los = evaluateLineOfSightFromSamples({
    observer: [CENTER_LNG - 0.001, CENTER_LAT],
    target: [CENTER_LNG + 0.001, CENTER_LAT],
    rawSamples: [
      {lng: CENTER_LNG - 0.001, lat: CENTER_LAT, distanceMeters: 0, terrainElevationMeters: 10},
      {lng: CENTER_LNG, lat: CENTER_LAT, distanceMeters: 100, terrainElevationMeters: 12},
      {lng: CENTER_LNG + 0.001, lat: CENTER_LAT, distanceMeters: 200, terrainElevationMeters: 10},
    ],
    observerHeightM: 1.7,
    targetHeightM: 1.5,
    maxDistanceMeters: 500,
    samplingIntervalMeters: 10,
    effectiveSamplingIntervalMeters: 10,
    earthCurvatureAndRefraction: false,
    demSource: OPEN_DEM_SOURCES[0],
    effectiveResolutionMeters: 10,
  });
  assert.equal(los.status, 'obstructed');
});

test('12. ExplodedLayerPanel exibe seletor comparativo Modo A vs Modo B e dispara alteração', async () => {
  const g = globalThis as Record<string, unknown>;
  if (!g.document) {
    const {JSDOM} = await import('jsdom');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost:3000/',
    });
    g.window = dom.window;
    g.document = dom.window.document;
    Object.defineProperty(globalThis, 'navigator', {
      value: dom.window.navigator,
      configurable: true,
    });
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
  }

  const React = await import('react');
  const {render, screen, fireEvent, cleanup} = await import('@testing-library/react');
  const {ExplodedLayerPanel} = await import(
    '../../components/exploded/ExplodedLayerPanel'
  );

  const studyCircle = createCirclePolygon([CENTER_LNG, CENTER_LAT], 200);
  const terrain = createSyntheticTerrainGrid(studyCircle, () => 14.0);
  const bldgLayer = makeBuildingsLayer([
    makeRectPolygon(-0.0001, -0.0001, 0.0001, 0.0001, {OBJECTID: 1201, cotaMDS: 32.0}, 1201),
  ]);
  const built = buildExplodedDiscsAndDatasets([bldgLayer], studyCircle, undefined, terrain);

  const patches: Array<Record<string, unknown>> = [];
  cleanup();
  try {
    render(
      React.createElement(ExplodedLayerPanel, {
        discs: built.discs,
        settings: {...DEFAULT_EXPLODED_SETTINGS, buildingVolumetryMode: 'absolute-cotamds'},
        selectedDiscId: null,
        onSelectDisc: () => {},
        onUpdateDisc: () => {},
        onMoveDiscOrder: () => {},
        onResetAllOffsets: () => {},
        onUpdateSettings: (p) => patches.push(p as Record<string, unknown>),
        onEnableTechnicalMode: () => {},
        isTechnicalMode: true,
        terrainMeshData: terrain,
      }),
    );

    const toggleBox = screen.getByTestId('exploded-volumetry-mode-toggle');
    assert.match(toggleBox.textContent ?? '', /Modo A/);
    assert.match(toggleBox.textContent ?? '', /Modo B/);
    assert.match(toggleBox.textContent ?? '', /Ref\. 14\.0 m/);

    fireEvent.click(screen.getByText(/Modo B/));
    assert.deepEqual(patches[0], {buildingVolumetryMode: 'relative-estimated'});
  } finally {
    cleanup();
  }
});
