import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE} from '../../constants/basemaps';
import {prepareGlbScenePayload} from '../../services/explodedGlbPrep';
import type {GeoLayer} from '../../types/geoarch';
import {
  buildExplodedDiscsAndDatasets,
  computeDiscTargetY,
  createLocalMetricFrame,
  DEFAULT_EXPLODED_SETTINGS,
} from '../explodedCoordinates';
import {
  buildExplodedDiscObject,
  buildStudyPlateGeometries,
  collectPickableObjects,
  disposeObject3DResources,
  resolvePickFromIntersection,
  syncDiscHighlights,
} from '../explodedGeometryBuilder';
import {createCirclePolygon} from '../spatialAnalysis';

function makeVectorLayer(
  id: string,
  name: string,
  features: Feature[],
  sourceOrigin: GeoLayer['metadata']['sourceOrigin'] = 'vitoria-pmv',
): GeoLayer {
  return {
    id,
    name,
    kind: 'vector',
    groupId: sourceOrigin === 'osm' ? 'grp-osm' : 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {type: 'FeatureCollection', features},
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName:
        sourceOrigin === 'osm'
          ? 'OpenStreetMap via Overpass API'
          : sourceOrigin === 'local-file'
            ? 'Arquivo local teste.geojson'
            : 'Prefeitura de Vitória — DadosAbertos',
      sourceOrigin,
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:4326',
      serviceType: sourceOrigin === 'osm' ? 'osm-overpass' : 'arcgis-rest',
    },
  };
}

// Polígono de estudo em Vitória-ES (~220m x 220m em torno de -40.3128, -20.3155)
const STUDY_RECT: Feature<Polygon> = {
  type: 'Feature',
  properties: {nome: 'Área Teste Retangular', tipo_delimitacao: 'retangulo'},
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [-40.3138, -20.3165],
        [-40.3118, -20.3165],
        [-40.3118, -20.3145],
        [-40.3138, -20.3145],
        [-40.3138, -20.3165],
      ],
    ],
  },
};

test('conversão métrica SIRGAS 2000 UTM 24S mantém Norte (-Z), Leste (+X) e reversibilidade WGS84', () => {
  const frame = createLocalMetricFrame(STUDY_RECT);
  const [cLng, cLat] = frame.originWgs84;

  const centerLocal = frame.wgs84ToLocal(cLng, cLat);
  assert.ok(Math.abs(centerLocal.x) < 1e-3);
  assert.ok(Math.abs(centerLocal.z) < 1e-3);

  const eastPt = frame.wgs84ToLocal(cLng + 0.001, cLat);
  assert.ok(eastPt.x > 80 && eastPt.x < 130, `Leste esperado ~104m, obtido ${eastPt.x}`);

  const northPt = frame.wgs84ToLocal(cLng, cLat + 0.001);
  assert.ok(northPt.z < -80 && northPt.z > -130, `Norte (-Z) esperado ~-110m, obtido ${northPt.z}`);

  const diagPt = frame.wgs84ToLocal(cLng + 0.001, cLat + 0.001);
  const roundTrip = frame.localToWgs84(diagPt.x, diagPt.z);
  assert.ok(Math.abs(roundTrip[0] - (cLng + 0.001)) < 1e-6);
  assert.ok(Math.abs(roundTrip[1] - (cLat + 0.001)) < 1e-6);
});

test('disco de estudo circular e poligonal com furos preserva contorno e recortes', () => {
  const circle = createCirclePolygon([-40.3128, -20.3155], 150, 48);
  const circleFrame = createLocalMetricFrame(circle);
  assert.equal(circleFrame.isCircle, true);
  assert.equal(circleFrame.circleRadiusMeters, 150);

  const circlePlate = buildStudyPlateGeometries(circleFrame, 0.45);
  assert.ok(circlePlate.plateGeometry.getAttribute('position').count > 0);
  circlePlate.plateGeometry.dispose();
  circlePlate.outlineGeometry.dispose();

  // Polígono com furo interno (void)
  const polyWithHole: Feature<Polygon> = {
    type: 'Feature',
    properties: {nome: 'Polígono com Furo', tipo_delimitacao: 'poligono'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        STUDY_RECT.geometry.coordinates[0],
        [
          [-40.3131, -20.3158],
          [-40.3125, -20.3158],
          [-40.3125, -20.3152],
          [-40.3131, -20.3152],
          [-40.3131, -20.3158],
        ],
      ],
    },
  };
  const holeFrame = createLocalMetricFrame(polyWithHole);
  assert.equal(holeFrame.studyPolygonsLocal[0].length, 2, 'Deve preservar anel externo e furo');
  const holePlate = buildStudyPlateGeometries(holeFrame, 0.45);
  assert.ok(holePlate.plateGeometry.getAttribute('position').count > 0);
  holePlate.plateGeometry.dispose();
  holePlate.outlineGeometry.dispose();
});

test('recorte por perímetro, alinhamento horizontal entre discos, edifícios com e sem altura, árvores e equipamentos', () => {
  const bldgWithHeight: Feature<Polygon> = {
    type: 'Feature',
    properties: {height: 18},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3132, -20.3158],
          [-40.3129, -20.3158],
          [-40.3129, -20.3155],
          [-40.3132, -20.3155],
          [-40.3132, -20.3158],
        ],
      ],
    },
  };
  const bldgWithoutHeight: Feature<Polygon> = {
    type: 'Feature',
    properties: {building: 'yes'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3126, -20.3156],
          [-40.3123, -20.3156],
          [-40.3123, -20.3153],
          [-40.3126, -20.3153],
          [-40.3126, -20.3156],
        ],
      ],
    },
  };
  const bldgOutside: Feature<Polygon> = {
    type: 'Feature',
    properties: {height: 25},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.305, -20.305],
          [-40.304, -20.305],
          [-40.304, -20.304],
          [-40.305, -20.304],
          [-40.305, -20.305],
        ],
      ],
    },
  };

  const bldgLayer = makeVectorLayer('mun-edificacoes', 'Edificações', [
    bldgWithHeight,
    bldgWithoutHeight,
    bldgOutside,
  ]);
  const parcelLayer = makeVectorLayer('mun-lotes', 'Lotes', [
    {
      type: 'Feature',
      properties: {inscricao: '001'},
      geometry: bldgWithHeight.geometry,
    },
  ]);
  const treeLayer = makeVectorLayer('mun-arborizacao', 'Arborização urbana', [
    {
      type: 'Feature',
      properties: {altura: 9.5, diametro_copa: 6.2, especieTexto: 'Ipê-amarelo'},
      geometry: {type: 'Point', coordinates: [-40.3128, -20.3155]},
    },
    {
      type: 'Feature',
      properties: {},
      geometry: {type: 'Point', coordinates: [-40.3127, -20.3154]},
    },
    {
      type: 'Feature',
      properties: {},
      geometry: {type: 'Point', coordinates: [-40.301, -20.301]}, // fora da área
    },
  ]);
  const roadLayer = makeVectorLayer(
    'layer-osm-roads',
    'Sistema Viário (OSM)',
    [
      {
        type: 'Feature',
        properties: {highway: 'residential'},
        geometry: {
          type: 'LineString',
          coordinates: [
            [-40.3145, -20.3155],
            [-40.311, -20.3155],
          ],
        },
      },
    ],
    'osm',
  );
  const amenityLayer = makeVectorLayer('mun-equipamentos', 'Equipamentos públicos', [
    {
      type: 'Feature',
      properties: {areaAtuacao: 'Saúde'},
      geometry: {type: 'Point', coordinates: [-40.313, -20.3152]},
    },
  ]);
  const customLayer = makeVectorLayer(
    'layer-imp-custom',
    'Setor Local Customizado',
    [
      {
        type: 'Feature',
        properties: {zona: 'ZOC'},
        geometry: bldgWithoutHeight.geometry,
      },
    ],
    'local-file',
  );

  const builtData = buildExplodedDiscsAndDatasets(
    [bldgLayer, parcelLayer, treeLayer, roadLayer, amenityLayer, customLayer],
    STUDY_RECT,
  );

  // Deve conter os 8 slots + 1 camada compatível do usuário
  assert.equal(builtData.discs.length, 9);

  const bldgDisc = builtData.discs.find((d) => d.id === 'slot-buildings')!;
  assert.equal(bldgDisc.featureCount, 2, 'Edificação fora da área deve ser descartada');
  assert.equal(bldgDisc.heightRealCount, 1);
  assert.equal(bldgDisc.heightMissingCount, 1);

  const blockDisc = builtData.discs.find((d) => d.id === 'slot-blocks')!;
  assert.equal(blockDisc.hasData, false);
  assert.equal(blockDisc.sourceLabel, 'Sem dados');

  // Edificações sem altura NÃO recebem extrusão sintética no modo padrão
  const bldgObjFlat = buildExplodedDiscObject(
    bldgDisc,
    builtData.datasetsByDiscId[bldgDisc.id],
    builtData.frame,
    {...DEFAULT_EXPLODED_SETTINGS, buildingsDemoExtrusion: false},
  );
  assert.equal(bldgObjFlat.stats.renderedExtrudedBuildings, 1);
  assert.equal(bldgObjFlat.stats.renderedFlatBuildings, 1);
  disposeObject3DResources(bldgObjFlat.group);

  // Modo demonstrativo explícito extruda as sem altura
  const bldgObjDemo = buildExplodedDiscObject(
    bldgDisc,
    builtData.datasetsByDiscId[bldgDisc.id],
    builtData.frame,
    {...DEFAULT_EXPLODED_SETTINGS, buildingsDemoExtrusion: true, buildingsDemoHeightM: 12},
  );
  assert.equal(bldgObjDemo.stats.renderedExtrudedBuildings, 2);
  assert.equal(bldgObjDemo.stats.renderedFlatBuildings, 0);
  disposeObject3DResources(bldgObjDemo.group);

  // Árvores e Equipamentos renderizados por InstancedMesh com contagem exata interna à área
  const treeDisc = builtData.discs.find((d) => d.id === 'slot-trees')!;
  assert.equal(treeDisc.featureCount, 2);
  const treeObj = buildExplodedDiscObject(
    treeDisc,
    builtData.datasetsByDiscId[treeDisc.id],
    builtData.frame,
    DEFAULT_EXPLODED_SETTINGS,
  );
  assert.equal(treeObj.stats.renderedTrees, 2);
  disposeObject3DResources(treeObj.group);

  const amenityDisc = builtData.discs.find((d) => d.id === 'slot-amenities')!;
  const amenityObj = buildExplodedDiscObject(
    amenityDisc,
    builtData.datasetsByDiscId[amenityDisc.id],
    builtData.frame,
    DEFAULT_EXPLODED_SETTINGS,
  );
  assert.equal(amenityObj.stats.renderedAmenities, 1);
  disposeObject3DResources(amenityObj.group);

  // Alinhamento horizontal X/Z idêntico entre disco de Lotes e disco de Edificações (mesma pegada)
  const parcelDisc = builtData.discs.find((d) => d.id === 'slot-parcels')!;
  const parcelObj = buildExplodedDiscObject(
    parcelDisc,
    builtData.datasetsByDiscId[parcelDisc.id],
    builtData.frame,
    DEFAULT_EXPLODED_SETTINGS,
  );
  const bldgBox = new THREE.Box3().setFromObject(bldgObjFlat.group);
  const parcelBox = new THREE.Box3().setFromObject(parcelObj.group);
  assert.ok(Math.abs(bldgBox.min.x - parcelBox.min.x) < 0.05);
  assert.ok(Math.abs(bldgBox.max.z - parcelBox.max.z) < 0.05);
  disposeObject3DResources(parcelObj.group);
});

test('deslocamento vertical, ordenação da pilha e estrutura preparada para GLB (vista explodida vs geográfica)', () => {
  const l1 = makeVectorLayer('mun-lotes', 'Lotes', [
    {type: 'Feature', properties: {}, geometry: STUDY_RECT.geometry},
  ]);
  const l2 = makeVectorLayer('mun-edificacoes', 'Edificações', [
    {type: 'Feature', properties: {height: 15}, geometry: STUDY_RECT.geometry},
  ]);
  const data = buildExplodedDiscsAndDatasets([l1, l2], STUDY_RECT);

  const explodedY_lotes = computeDiscTargetY(
    data.discs.find((d) => d.id === 'slot-parcels')!,
    data.discs,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 40},
  );
  const explodedY_edif = computeDiscTargetY(
    data.discs.find((d) => d.id === 'slot-buildings')!,
    data.discs,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 40},
  );
  assert.equal(explodedY_lotes, 0);
  assert.equal(explodedY_edif, 40);

  // Deslocamento individual não desloca a outra camada
  const modifiedDiscs = data.discs.map((d) =>
    d.id === 'slot-buildings' ? {...d, offsetY: 25} : d,
  );
  const yLotesAfter = computeDiscTargetY(
    modifiedDiscs.find((d) => d.id === 'slot-parcels')!,
    modifiedDiscs,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 40},
  );
  const yEdifAfter = computeDiscTargetY(
    modifiedDiscs.find((d) => d.id === 'slot-buildings')!,
    modifiedDiscs,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 40},
  );
  assert.equal(yLotesAfter, 0);
  assert.equal(yEdifAfter, 65);

  // Empilhamento traz camadas de volta à base compacta
  const stackedY_edif = computeDiscTargetY(
    data.discs.find((d) => d.id === 'slot-buildings')!,
    data.discs,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: false, globalSeparation: 40},
  );
  assert.ok(stackedY_edif < 1);

  // Preparação GLB estrutural
  const prepExploded = prepareGlbScenePayload(
    modifiedDiscs,
    data.frame,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 40},
    {coordinateMode: 'exploded-view'},
  );
  assert.equal(prepExploded.status, 'prepared-not-exported');
  assert.equal(prepExploded.coordinateMode, 'exploded-view');
  assert.equal(prepExploded.nodes.length, 2);
  assert.equal(prepExploded.nodes[1].positionMeters[1], 65);

  const prepGeo = prepareGlbScenePayload(
    modifiedDiscs,
    data.frame,
    {...DEFAULT_EXPLODED_SETTINGS, isExploded: true, globalSeparation: 40},
    {coordinateMode: 'geographic-original'},
  );
  assert.equal(prepGeo.coordinateMode, 'geographic-original');
  assert.ok(prepGeo.nodes[0].positionMeters[0] > 300000);
  assert.ok(prepGeo.nodes[0].positionMeters[2] > 7000000);
});

test('Fase 3.1: Raycaster identifica feições distintas em BufferGeometry mesclada, InstancedMesh de árvores/equipamentos e discos separados sem bloqueio da placa base', () => {
  const bldg1: Feature<Polygon> = {
    type: 'Feature',
    id: 101,
    properties: {OBJECTID: 101, nome: 'Edifício Atlântico', height: 22},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3135, -20.3160],
          [-40.3132, -20.3160],
          [-40.3132, -20.3157],
          [-40.3135, -20.3157],
          [-40.3135, -20.3160],
        ],
      ],
    },
  };
  const bldg2: Feature<Polygon> = {
    type: 'Feature',
    id: 102,
    properties: {OBJECTID: 102, nome: 'Casa Térrea Sul', height: 5},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3123, -20.3152],
          [-40.3120, -20.3152],
          [-40.3120, -20.3149],
          [-40.3123, -20.3149],
          [-40.3123, -20.3152],
        ],
      ],
    },
  };
  // Lote que ultrapassa o perímetro oeste da Área de Estudo para validar recorte vs área original
  const parcelClipped: Feature<Polygon> = {
    type: 'Feature',
    properties: {OBJECTID: 501, inscricao: 'LOTE-EXP-501', uso: null},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3148, -20.3161],
          [-40.3125, -20.3161],
          [-40.3125, -20.3156],
          [-40.3148, -20.3156],
          [-40.3148, -20.3161],
        ],
      ],
    },
  };
  const treeLayer = makeVectorLayer('mun-arborizacao', 'Arborização urbana', [
    {
      type: 'Feature',
      properties: {codArvore: 'ARV-01', especieTexto: 'Ipê-roxo', altura: 11, diametro_copa: 7},
      geometry: {type: 'Point', coordinates: [-40.3130, -20.3154]},
    },
    {
      type: 'Feature',
      properties: {codArvore: 'ARV-02'},
      geometry: {type: 'Point', coordinates: [-40.3122, -20.3161]},
    },
  ]);
  const amenityLayer = makeVectorLayer('mun-equipamentos', 'Equipamentos públicos', [
    {
      type: 'Feature',
      properties: {codUnidadeEquipamentoUrbano: 'EQ-09', nome: 'EMEF Teste', areaAtuacao: 'Educação'},
      geometry: {type: 'Point', coordinates: [-40.3128, -20.3159]},
    },
  ]);

  const bldgLayer = makeVectorLayer('mun-edificacoes', 'Edificações', [bldg1, bldg2]);
  bldgLayer.metadata.fieldAliases = {nome: 'Denominação do Imóvel', height: 'Altura Cadastrada (m)'};
  const parcelLayer = makeVectorLayer('mun-lotes', 'Lotes', [parcelClipped]);

  const sceneData = buildExplodedDiscsAndDatasets(
    [bldgLayer, parcelLayer, treeLayer, amenityLayer],
    STUDY_RECT,
  );

  const root = new THREE.Group();
  const builtMap = new Map<string, ReturnType<typeof buildExplodedDiscObject>>();
  for (const disc of sceneData.discs) {
    if (!disc.hasData) continue;
    const built = buildExplodedDiscObject(
      disc,
      sceneData.datasetsByDiscId[disc.id],
      sceneData.frame,
      DEFAULT_EXPLODED_SETTINGS,
    );
    built.group.position.y = computeDiscTargetY(disc, sceneData.discs, {
      ...DEFAULT_EXPLODED_SETTINGS,
      isExploded: true,
      globalSeparation: 50,
    });
    builtMap.set(disc.id, built);
    root.add(built.group);
  }
  root.updateMatrixWorld(true);

  const pickables = collectPickableObjects(root);
  assert.ok(pickables.length >= 4);
  // Nenhuma placa base de disco (isDiscPlate) entra na lista de picking
  assert.equal(pickables.some((o) => o.userData?.isDiscPlate === true), false);

  const raycaster = new THREE.Raycaster();

  // 1. Picking individual em edificações mescladas
  const p1 = sceneData.frame.wgs84ToLocal(-40.31335, -20.31585);
  raycaster.set(new THREE.Vector3(p1.x, 400, p1.z), new THREE.Vector3(0, -1, 0));
  const hitB1 = raycaster.intersectObjects(pickables, false);
  assert.ok(hitB1.length > 0);
  const pickedB1 = resolvePickFromIntersection(hitB1[0]);
  assert.ok(pickedB1);
  assert.equal(pickedB1.featureId, '101');
  assert.equal(pickedB1.properties.nome, 'Edifício Atlântico');
  assert.equal(pickedB1.fieldAliases?.nome, 'Denominação do Imóvel');

  const p2 = sceneData.frame.wgs84ToLocal(-40.31215, -20.31505);
  raycaster.set(new THREE.Vector3(p2.x, 400, p2.z), new THREE.Vector3(0, -1, 0));
  const hitB2 = raycaster.intersectObjects(pickables, false);
  const pickedB2 = resolvePickFromIntersection(hitB2[0]);
  assert.ok(pickedB2);
  assert.equal(pickedB2.featureId, '102');
  assert.equal(pickedB2.properties.nome, 'Casa Térrea Sul');

  // 2. Picking em lote recortado em disco inferior separado (sem obstrução pela placa superior)
  const pLot = sceneData.frame.wgs84ToLocal(-40.3136, -20.31585);
  raycaster.set(new THREE.Vector3(pLot.x, 400, pLot.z), new THREE.Vector3(0, -1, 0));
  const hitLot = raycaster.intersectObjects(pickables, false);
  const pickedLot = resolvePickFromIntersection(hitLot[0]);
  assert.ok(pickedLot);
  assert.equal(pickedLot.discId, 'slot-parcels');
  assert.equal(pickedLot.featureId, '501');
  assert.equal(pickedLot.wasClipped, true);
  assert.ok(
    pickedLot.originalAreaM2 !== null &&
      pickedLot.clippedAreaM2 !== null &&
      pickedLot.originalAreaM2 > pickedLot.clippedAreaM2 * 1.3,
    'Deve distinguir área original do lote da área recortada na Área de Estudo',
  );
  assert.equal(pickedLot.properties.uso, null);

  // 3. Picking individual em InstancedMesh de árvores (sem misturar atributos entre instâncias)
  const t1Pt = sceneData.frame.wgs84ToLocal(-40.3130, -20.3154);
  const treeY = builtMap.get('slot-trees')!.group.position.y;
  raycaster.set(new THREE.Vector3(t1Pt.x, treeY + 25, t1Pt.z), new THREE.Vector3(0, -1, 0));
  const hitT1 = raycaster.intersectObjects(pickables, false);
  const pickedT1 = resolvePickFromIntersection(hitT1[0]);
  assert.ok(pickedT1);
  assert.equal(pickedT1.featureId, 'ARV-01');
  assert.equal(pickedT1.properties.especieTexto, 'Ipê-roxo');

  const t2Pt = sceneData.frame.wgs84ToLocal(-40.3122, -20.3161);
  raycaster.set(new THREE.Vector3(t2Pt.x, treeY + 25, t2Pt.z), new THREE.Vector3(0, -1, 0));
  const hitT2 = raycaster.intersectObjects(pickables, false);
  const pickedT2 = resolvePickFromIntersection(hitT2[0]);
  assert.ok(pickedT2);
  assert.equal(pickedT2.featureId, 'ARV-02');
  assert.equal(pickedT2.properties.especieTexto, undefined);

  // 4. Picking individual em equipamento público (InstancedMesh)
  const eqPt = sceneData.frame.wgs84ToLocal(-40.3128, -20.3159);
  const eqY = builtMap.get('slot-amenities')!.group.position.y;
  raycaster.set(new THREE.Vector3(eqPt.x, eqY + 25, eqPt.z), new THREE.Vector3(0, -1, 0));
  const hitEq = raycaster.intersectObjects(pickables, false);
  const pickedEq = resolvePickFromIntersection(hitEq[0]);
  assert.ok(pickedEq);
  assert.equal(pickedEq.featureId, 'EQ-09');
  assert.equal(pickedEq.properties.areaAtuacao, 'Educação');

  // 5. Destaque visual temporário preserva cor original da camada e limpa corretamente
  const bldgBuilt = builtMap.get('slot-buildings')!;
  const bldgDisc = sceneData.discs.find((d) => d.id === 'slot-buildings')!;
  const origColorHex = bldgBuilt.materials.featureFillMaterial.color.getHexString();

  syncDiscHighlights(
    bldgBuilt,
    bldgDisc,
    sceneData.datasetsByDiscId['slot-buildings'],
    [pickedB1],
    DEFAULT_EXPLODED_SETTINGS,
  );
  assert.ok(bldgBuilt.highlightSlot.children.length > 0);
  assert.equal(
    bldgBuilt.materials.featureFillMaterial.color.getHexString(),
    origColorHex,
    'Destaque não deve alterar a cor original da camada',
  );

  // Limpeza remove destaque sem alterar geometria da camada
  syncDiscHighlights(
    bldgBuilt,
    bldgDisc,
    sceneData.datasetsByDiscId['slot-buildings'],
    [],
    DEFAULT_EXPLODED_SETTINGS,
  );
  assert.equal(bldgBuilt.highlightSlot.children.length, 0);

  disposeObject3DResources(root);
});
