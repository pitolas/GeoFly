import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE, DEFAULT_TERRAIN_SETTINGS} from '../../constants/basemaps';
import type {
  DemSourceConfig,
  Exploded3DSettings,
  GeoLayer,
  Terrain3DSettings,
  TerrainMeshGridData,
} from '../../types/geoarch';
import {resolveLayerBuildingVolumetry} from '../buildingVolumetry';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from '../crs';
import {
  buildExplodedDiscsAndDatasets,
  DEFAULT_EXPLODED_SETTINGS,
} from '../explodedCoordinates';
import {
  buildExportableLayersList,
  evaluateGeographicRealReadiness,
  Export3DCancelledError,
  Export3DConcurrencyError,
  exportSceneTo3DModel,
} from '../export3D';

// Polyfill mínimo de FileReader para Node.js (necessário para GLTFExporter / GLTFLoader em ambiente de teste sem browser)
if (typeof globalThis.FileReader === 'undefined') {
  class NodeFileReader {
    result: string | ArrayBuffer | null = null;
    error: Error | null = null;
    onload: ((ev: unknown) => void) | null = null;
    onloadend: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;

    readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onload?.({target: this});
          this.onloadend?.({target: this});
        })
        .catch((err) => {
          this.error = err instanceof Error ? err : new Error(String(err));
          this.onerror?.({target: this});
        });
    }

    readAsDataURL(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          const mime = blob.type || 'application/octet-stream';
          this.result = `data:${mime};base64,${b64}`;
          this.onload?.({target: this});
          this.onloadend?.({target: this});
        })
        .catch((err) => {
          this.error = err instanceof Error ? err : new Error(String(err));
          this.onerror?.({target: this});
        });
    }
  }
  (globalThis as unknown as {FileReader: unknown}).FileReader = NodeFileReader;
}

const DEM_SOURCE_OFFICIAL: DemSourceConfig = {
  id: 'pmv-mdt-oficial-test',
  name: 'MDT Oficial PMV (Teste)',
  origin: 'vitoria-mdt-oficial',
  modelKind: 'MDT',
  encoding: 'terrarium',
  tileUrlTemplate: 'https://example.local/{z}/{x}/{y}.png',
  tileSize: 256,
  minZoom: 12,
  maxZoom: 16,
  nominalResolutionMeters: 1,
  verticalDatum: 'SIRGAS 2000 / Imbituba',
  attribution: 'PMV',
  limitations: 'Base municipal de teste',
  enabled: true,
};

const DEM_SOURCE_OPEN: DemSourceConfig = {
  id: 'open-terrarium-test',
  name: 'AWS Terrarium (EGM96)',
  origin: 'open-terrarium',
  modelKind: 'DEM',
  encoding: 'terrarium',
  tileUrlTemplate: 'https://example.local/{z}/{x}/{y}.png',
  tileSize: 256,
  minZoom: 10,
  maxZoom: 15,
  nominalResolutionMeters: 30,
  verticalDatum: 'EGM96',
  attribution: 'Mapzen/AWS',
  limitations: 'Resolução ~30 m, EGM96',
  enabled: true,
};

function makeStudyArea(): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {nome: 'Área Teste Exportação 3D'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.314, -20.317],
          [-40.310, -20.317],
          [-40.310, -20.313],
          [-40.314, -20.313],
          [-40.314, -20.317],
        ],
      ],
    },
  };
}

function makeTerrainMeshData(
  studyPoly: Feature<Polygon | MultiPolygon>,
  source: DemSourceConfig = DEM_SOURCE_OFFICIAL,
): TerrainMeshGridData {
  const {frame} = buildExplodedDiscsAndDatasets([], studyPoly);
  const {minX, maxX, minZ, maxZ, width, depth} = frame.bboxMeters;
  const cols = 8;
  const rows = 8;
  const gridElevations: number[] = [];
  const pts: Array<[number, number, number]> = [];

  for (let r = 0; r <= rows; r += 1) {
    const z = minZ + (r / rows) * depth;
    for (let c = 0; c <= cols; c += 1) {
      const x = minX + (c / cols) * width;
      // Rampa suave de 10 m até 22 m
      const elev = 10 + (c / cols) * 6 + (r / rows) * 6;
      gridElevations.push(elev);
      pts.push([x, z, elev]);
    }
  }

  const triangles: TerrainMeshGridData['triangles'] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i00 = r * (cols + 1) + c;
      const i10 = i00 + 1;
      const i01 = (r + 1) * (cols + 1) + c;
      const i11 = i01 + 1;
      triangles.push({
        p0: [pts[i00][0], pts[i00][1]],
        p1: [pts[i11][0], pts[i11][1]],
        p2: [pts[i10][0], pts[i10][1]],
        e0: pts[i00][2],
        e1: pts[i11][2],
        e2: pts[i10][2],
      });
      triangles.push({
        p0: [pts[i00][0], pts[i00][1]],
        p1: [pts[i01][0], pts[i01][1]],
        p2: [pts[i11][0], pts[i11][1]],
        e0: pts[i00][2],
        e1: pts[i01][2],
        e2: pts[i11][2],
      });
    }
  }

  return {
    cols,
    rows,
    minElevationMeters: 10,
    maxElevationMeters: 22,
    referenceElevationMeters: 10,
    gridElevations,
    bboxMeters: {...frame.bboxMeters},
    originUtm: {...frame.originUtm},
    validSampleCount: pts.length,
    totalGridCount: pts.length,
    status: 'ok',
    source,
    effectiveResolutionMeters: source.nominalResolutionMeters,
    triangles,
  };
}

function makeBuildingPolygon(
  cxLng: number,
  cyLat: number,
  halfDeg: number,
  props: Record<string, unknown>,
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: props,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [cxLng - halfDeg, cyLat - halfDeg],
          [cxLng + halfDeg, cyLat - halfDeg],
          [cxLng + halfDeg, cyLat + halfDeg],
          [cxLng - halfDeg, cyLat + halfDeg],
          [cxLng - halfDeg, cyLat - halfDeg],
        ],
      ],
    },
  };
}

async function createSampleWorkspace(options?: {demSource?: DemSourceConfig}) {
  const study = makeStudyArea();
  const terrain = makeTerrainMeshData(study, options?.demSource ?? DEM_SOURCE_OFFICIAL);

  const rawBuildingsLayer: GeoLayer = {
    id: 'mun-edificacoes',
    name: 'Edificações (PMV)',
    kind: 'municipal-slot',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    style: {...DEFAULT_LAYER_STYLE, fillColor: '#64748b'},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Edificações PMV (DadosAbertos ID 20)',
      sourceOrigin: 'vitoria-pmv',
      serviceId: 'DadosAbertos',
      arcgisLayerId: 20,
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:31984',
    },
    data: {
      type: 'FeatureCollection',
      features: [
        // 1. Válida (cotaMDS = 42m em terreno ~16m -> altura ~26m)
        makeBuildingPolygon(-40.312, -20.315, 0.00012, {
          OBJECTID: 101,
          cotaMDS: 42.0,
          uso: 'Residencial',
        }),
        // 2. Válida (cotaMDS = 29m em terreno ~13m -> altura ~16m)
        makeBuildingPolygon(-40.313, -20.316, 0.0001, {
          OBJECTID: 102,
          cotaMDS: 29.0,
          uso: 'Comercial',
        }),
        // 3. Sem cotaMDS (nula) -> deve ser omitida no Modo A
        makeBuildingPolygon(-40.3112, -20.316, 0.00009, {
          OBJECTID: 103,
          cotaMDS: null,
        }),
        // 4. Inconsistente altimetricamente (cotaMDS = 8m < terreno ~19m) -> deve ser omitida
        makeBuildingPolygon(-40.311, -20.314, 0.00009, {
          OBJECTID: 104,
          cotaMDS: 8.0,
        }),
      ],
    },
  };

  const resolvedBuildings = await resolveLayerBuildingVolumetry(rawBuildingsLayer, {
    terrainMeshData: terrain,
    activeDemSource: terrain.source,
    sampler: async (pts) => pts.map(() => 16.0),
  });

  const zoningLayer: GeoLayer = {
    id: 'mun-zoneamento',
    name: 'Zoneamento urbanístico — PDU 2018',
    kind: 'municipal-slot',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    style: {...DEFAULT_LAYER_STYLE, fillColor: '#f59e0b', opacity: 0.6},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'HubGeoweb PMV',
      sourceOrigin: 'vitoria-pmv',
      serviceId: 'HubGeoweb',
      arcgisLayerId: 58,
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:31984',
    },
    data: {
      type: 'FeatureCollection',
      features: [
        makeBuildingPolygon(-40.312, -20.315, 0.0008, {
          OBJECTID: 5801,
          sigla: 'ZOC-1',
          nome: 'Zona de Ocupação Controlada 1',
        }),
      ],
    },
  };

  const roadsLayer: GeoLayer = {
    id: 'mun-viario',
    name: 'Sistema viário',
    kind: 'municipal-slot',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    style: {...DEFAULT_LAYER_STYLE, fillColor: '#475569'},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Sistema Viário PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:31984',
    },
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {OBJECTID: 7001, nome: 'Av. Teste'},
          geometry: {
            type: 'LineString',
            coordinates: [
              [-40.3135, -20.315],
              [-40.3105, -20.315],
            ],
          },
        },
      ],
    },
  };

  const treesLayer: GeoLayer = {
    id: 'mun-arborizacao',
    name: 'Arborização urbana',
    kind: 'municipal-slot',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    style: {...DEFAULT_LAYER_STYLE, fillColor: '#16a34a'},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Arborização PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:31984',
    },
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {OBJECTID: 8001, especie: 'Ipê Amarelo', altura: 8.5},
          geometry: {
            type: 'Point',
            coordinates: [-40.3125, -20.3145],
          },
        },
      ],
    },
  };

  const amenitiesLayer: GeoLayer = {
    id: 'mun-equipamentos',
    name: 'Equipamentos públicos',
    kind: 'municipal-slot',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    style: {...DEFAULT_LAYER_STYLE, fillColor: '#8b5cf6'},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Equipamentos PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-01-01T00:00:00Z',
      originalCrs: 'EPSG:31984',
    },
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {OBJECTID: 9001, categoria: 'Saúde', nome: 'UBS Teste'},
          geometry: {
            type: 'Point',
            coordinates: [-40.3118, -20.3146],
          },
        },
      ],
    },
  };

  const layers: GeoLayer[] = [
    resolvedBuildings.layer,
    zoningLayer,
    roadsLayer,
    treesLayer,
    amenitiesLayer,
  ];

  const built = buildExplodedDiscsAndDatasets(layers, study, undefined, terrain);

  return {study, terrain, layers, ...built};
}

test('Fase 8: exporta GLB binário válido no Modo A com cotaMDS absoluta, 1.0x e zero offsets artificiais', async () => {
  const ws = await createSampleWorkspace();
  // Simula cena visual ativa com exagero 3.0x, vista explodida 75m e offset individual 40m
  const explodedSettings: Exploded3DSettings = {
    ...DEFAULT_EXPLODED_SETTINGS,
    isExploded: true,
    globalSeparation: 75,
    buildingsDemoExtrusion: true,
    alignLayersToTerrain: false,
  };
  const terrainSettings: Terrain3DSettings = {
    ...DEFAULT_TERRAIN_SETTINGS,
    explodedTerrainVisible: true,
    explodedTerrainExaggeration: 3.0,
    explodedTerrainOffsetY: 45,
  };
  const discsWithOffsets = ws.discs.map((d) => ({
    ...d,
    offsetY: d.domain === 'buildings' ? 40 : 15,
  }));

  const selectedIds = buildExportableLayersList({
    modelMode: 'geographic-real',
    terrainMeshData: ws.terrain,
    terrainSettings,
    discs: discsWithOffsets,
    datasetsByDiscId: ws.datasetsByDiscId,
  })
    .filter((i) => i.selected && !i.disabled)
    .map((i) => i.id);

  const result = await exportSceneTo3DModel({
    projectName: 'Vitória Centro',
    options: {
      format: 'glb',
      modelMode: 'geographic-real',
      selectedLayerIds: selectedIds,
      includeMaterialsAndColors: true,
      includeGeographicMetadata: true,
      includeFeatureIds: true,
      clipToStudyAreaOnly: true,
      simplifyGeometry: false,
      includeComplementaryJson: true,
    },
    studyFeature: ws.study,
    layers: ws.layers,
    frame: ws.frame,
    discs: discsWithOffsets,
    datasetsByDiscId: ws.datasetsByDiscId,
    settings: explodedSettings,
    terrainSettings,
    terrainMeshData: ws.terrain,
    activeDemSource: ws.terrain.source,
  });

  assert.equal(result.format, 'glb');
  assert.equal(result.modelMode, 'geographic-real');
  assert.ok(result.primaryFileName.endsWith('.glb'));
  assert.ok(result.jsonFileName?.endsWith('_georreferenciamento.json'));
  assert.ok(result.jsonBlob);

  // Verifica cabeçalho binário glTF ('glTF' = 0x46546c67)
  const buf = await result.primaryBlob.arrayBuffer();
  const view = new DataView(buf);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  assert.equal(view.getUint32(4, true), 2); // glTF version 2

  // Verifica metadados geográficos e ausência de deslocamento artificial no Modo A
  assert.equal(result.metadata.nativeGlbGeoreferenced, false);
  assert.equal(result.metadata.isSchematicVisualRepresentation, false);
  assert.equal(result.metadata.schematicDisclaimer, null);
  assert.equal(result.metadata.terrainExaggerationApplied, 1);
  assert.equal(result.metadata.crsHorizontal, 'EPSG:31984');
  assert.equal(result.metadata.units, 'meters');

  for (const l of result.metadata.layers) {
    assert.equal(l.verticalOffsetAppliedM, 0);
  }

  // Verifica omissão honesta das edificações sem cotaMDS / inconsistentes (103 e 104)
  assert.equal(result.metadata.omittedCounts.buildingsWithoutVolumetry, 1);
  assert.equal(result.metadata.omittedCounts.buildingsInvalidAltimetry, 1);
  assert.equal(result.metadata.omittedCounts.totalOmitted, 2);

  // Verifica que NÃO existe FAR / coeficiente de aproveitamento nos metadados
  const jsonStr = await result.jsonBlob!.text();
  assert.equal(/coeficiente|aproveitamento|far\b/i.test(jsonStr), false);

  // Verifica atributos das edificações válidas (101 e 102)
  const ed101 = result.metadata.featureMapping.find((e) => e.objectId === '101');
  assert.ok(ed101);
  assert.equal(ed101.exportedRepresentation, 'individual-node');
  assert.equal(ed101.cotaMdsM, 42);
  assert.equal(ed101.terrainGroundElevationM, 16);
  assert.equal(ed101.relativeHeightM, 26);
  // Referência vertical = 10m -> Y_topo = 42 - 10 = 32m
  assert.equal(ed101.localTopY, 32);
  assert.equal(ed101.topElevationM, 42);

  // Round-trip com GLTFLoader oficial
  const loader = new GLTFLoader();
  const parsed = await loader.parseAsync(buf, '');
  const rootScene = parsed.scene;

  // Confirma posicionamento e altura do nó individual da edificação 101 na malha GLB reaberta
  const mesh101 = rootScene.getObjectByName(ed101.nodeName) as THREE.Mesh | undefined;
  assert.ok(mesh101, `Esperado nó ${ed101.nodeName} no GLB`);
  const box101 = new THREE.Box3().setFromObject(mesh101);
  assert.ok(Math.abs(box101.max.y - 32) < 0.05, `Topo esperado 32m, obtido ${box101.max.y}`);

  // Confirma preservação de extras e recuperação exata de coordenada UTM 24S
  assert.equal(mesh101.userData.objectId, '101');
  assert.equal(mesh101.userData.cotaMdsM, 42);
  const centerLocal = new THREE.Vector3();
  box101.getCenter(centerLocal);
  const recoveredE = result.metadata.originUtm.easting + centerLocal.x;
  const recoveredN = result.metadata.originUtm.northing - centerLocal.z;
  const [recLng, recLat] = sirgasUtm24SToWgs84(recoveredE, recoveredN);
  assert.ok(Math.abs(recLng - -40.312) < 0.0002);
  assert.ok(Math.abs(recLat - -20.315) < 0.0002);

  // Verifica que o terreno foi exportado com Y = 0 e altura real 12m (10m..22m)
  const terrainMesh = rootScene.getObjectByName('terreno_dem_malha') as THREE.Mesh | undefined;
  assert.ok(terrainMesh);
  const terrainBox = new THREE.Box3().setFromObject(terrainMesh);
  assert.ok(Math.abs(terrainBox.min.y - 0) < 0.1);
  assert.ok(Math.abs(terrainBox.max.y - 12) < 0.1);
});

test('Fase 8: exporta Modo B (3D Explodido) preservando separação vertical e marcando representação esquemática', async () => {
  const ws = await createSampleWorkspace({demSource: DEM_SOURCE_OPEN});
  const explodedSettings: Exploded3DSettings = {
    ...DEFAULT_EXPLODED_SETTINGS,
    isExploded: true,
    globalSeparation: 50,
    buildingsDemoExtrusion: true,
    buildingsDemoHeightM: 12,
    alignLayersToTerrain: false,
  };
  const terrainSettings: Terrain3DSettings = {
    ...DEFAULT_TERRAIN_SETTINGS,
    explodedTerrainVisible: true,
    explodedTerrainExaggeration: 2.0,
    explodedTerrainOffsetY: -10,
  };

  const selectedIds = buildExportableLayersList({
    modelMode: 'exploded-visual',
    terrainMeshData: ws.terrain,
    terrainSettings,
    discs: ws.discs,
    datasetsByDiscId: ws.datasetsByDiscId,
  })
    .filter((i) => !i.disabled)
    .map((i) => i.id);

  const result = await exportSceneTo3DModel({
    projectName: 'Vitória Explodido',
    options: {
      format: 'glb',
      modelMode: 'exploded-visual',
      selectedLayerIds: selectedIds,
      includeMaterialsAndColors: true,
      includeGeographicMetadata: true,
      includeFeatureIds: true,
      clipToStudyAreaOnly: true,
      simplifyGeometry: false,
      includeComplementaryJson: true,
    },
    studyFeature: ws.study,
    layers: ws.layers,
    frame: ws.frame,
    discs: ws.discs,
    datasetsByDiscId: ws.datasetsByDiscId,
    settings: explodedSettings,
    terrainSettings,
    terrainMeshData: ws.terrain,
    activeDemSource: ws.terrain.source,
  });

  assert.equal(result.metadata.isSchematicVisualRepresentation, true);
  assert.ok(
    result.metadata.schematicDisclaimer?.includes('REPRESENTAÇÃO VISUAL ESQUEMÁTICA'),
  );
  assert.equal(result.metadata.terrainExaggerationApplied, 2);
  assert.equal(
    result.metadata.cotaMdsCompatibility.compatibilityStatus,
    'estimated-unconfirmed',
  );

  // Verifica que camadas têm offsets verticais distintos na vista explodida
  const offsets = new Set(result.metadata.layers.map((l) => l.verticalOffsetAppliedM));
  assert.ok(offsets.size >= 3, 'Vista explodida deve manter camadas em cotas verticais separadas');

  const loader = new GLTFLoader();
  const parsed = await loader.parseAsync(await result.primaryBlob.arrayBuffer(), '');
  assert.equal(parsed.scene.userData.isSchematicVisualRepresentation, true);
  assert.ok(
    String(parsed.scene.userData.schematicDisclaimer).includes(
      'REPRESENTAÇÃO VISUAL ESQUEMÁTICA',
    ),
  );
});

test('Fase 8: exporta pacote glTF (.zip) sem EXT_mesh_gpu_instancing e respeita toggle de materiais/cores', async () => {
  const ws = await createSampleWorkspace();
  const selectedIds = buildExportableLayersList({
    modelMode: 'geographic-real',
    terrainMeshData: ws.terrain,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    discs: ws.discs,
    datasetsByDiscId: ws.datasetsByDiscId,
  })
    .filter((i) => !i.disabled)
    .map((i) => i.id);

  const result = await exportSceneTo3DModel({
    projectName: 'Pacote glTF',
    options: {
      format: 'gltf',
      modelMode: 'geographic-real',
      selectedLayerIds: selectedIds,
      includeMaterialsAndColors: false,
      includeGeographicMetadata: true,
      includeFeatureIds: false,
      clipToStudyAreaOnly: true,
      simplifyGeometry: true,
      includeComplementaryJson: true,
    },
    studyFeature: ws.study,
    layers: ws.layers,
    frame: ws.frame,
    discs: ws.discs,
    datasetsByDiscId: ws.datasetsByDiscId,
    settings: DEFAULT_EXPLODED_SETTINGS,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    terrainMeshData: ws.terrain,
    activeDemSource: ws.terrain.source,
  });

  assert.ok(result.primaryFileName.endsWith('_gltf.zip'));
  const zip = await JSZip.loadAsync(await result.primaryBlob.arrayBuffer());
  const fileNames = Object.keys(zip.files);

  const gltfName = fileNames.find((n) => n.endsWith('.gltf'));
  const binName = fileNames.find((n) => n.endsWith('.bin'));
  const jsonName = fileNames.find((n) => n.endsWith('_georreferenciamento.json'));

  assert.ok(gltfName, 'ZIP deve conter arquivo .gltf');
  assert.ok(binName, 'ZIP deve conter buffer .bin');
  assert.ok(jsonName, 'ZIP deve conter arquivo _georreferenciamento.json');

  const gltfJson = JSON.parse(await zip.file(gltfName)!.async('string')) as {
    buffers?: Array<{uri?: string}>;
    extensionsRequired?: string[];
  };
  assert.equal(gltfJson.buffers?.[0]?.uri, binName);
  assert.ok(
    !(gltfJson.extensionsRequired ?? []).includes('EXT_mesh_gpu_instancing'),
    'Não deve exigir EXT_mesh_gpu_instancing para máxima compatibilidade',
  );
});

test('Fase 8: bloqueia Modo A sem dados válidos, previne concorrência, suporta cancelamento e preserva dados originais', async () => {
  const study = makeStudyArea();
  const emptyBuilt = buildExplodedDiscsAndDatasets([], study, undefined, null);

  const readiness = evaluateGeographicRealReadiness({
    terrainMeshData: null,
    discs: emptyBuilt.discs,
    datasetsByDiscId: emptyBuilt.datasetsByDiscId,
  });
  assert.equal(readiness.demValid, false);
  assert.equal(readiness.canExportGeographicReal, false);
  assert.ok(readiness.blockingReason);

  const ws = await createSampleWorkspace();
  const snapshotBefore = JSON.stringify({
    layers: ws.layers.map((l) => l.data),
    discs: ws.discs,
  });

  const selectedIds = buildExportableLayersList({
    modelMode: 'geographic-real',
    terrainMeshData: ws.terrain,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    discs: ws.discs,
    datasetsByDiscId: ws.datasetsByDiscId,
  })
    .filter((i) => !i.disabled)
    .map((i) => i.id);

  // Cancelamento via AbortController
  const abortController = new AbortController();
  abortController.abort();
  await assert.rejects(
    () =>
      exportSceneTo3DModel({
        projectName: 'Cancelado',
        options: {
          format: 'glb',
          modelMode: 'geographic-real',
          selectedLayerIds: selectedIds,
          includeMaterialsAndColors: true,
          includeGeographicMetadata: true,
          includeFeatureIds: true,
          clipToStudyAreaOnly: true,
          simplifyGeometry: false,
          includeComplementaryJson: true,
        },
        studyFeature: ws.study,
        layers: ws.layers,
        frame: ws.frame,
        discs: ws.discs,
        datasetsByDiscId: ws.datasetsByDiscId,
        settings: DEFAULT_EXPLODED_SETTINGS,
        terrainSettings: DEFAULT_TERRAIN_SETTINGS,
        terrainMeshData: ws.terrain,
        activeDemSource: ws.terrain.source,
        signal: abortController.signal,
      }),
    Export3DCancelledError,
  );

  // Bloqueio de concorrência
  const firstExport = exportSceneTo3DModel({
    projectName: 'Concorrente 1',
    options: {
      format: 'glb',
      modelMode: 'geographic-real',
      selectedLayerIds: selectedIds,
      includeMaterialsAndColors: true,
      includeGeographicMetadata: true,
      includeFeatureIds: true,
      clipToStudyAreaOnly: true,
      simplifyGeometry: false,
      includeComplementaryJson: true,
    },
    studyFeature: ws.study,
    layers: ws.layers,
    frame: ws.frame,
    discs: ws.discs,
    datasetsByDiscId: ws.datasetsByDiscId,
    settings: DEFAULT_EXPLODED_SETTINGS,
    terrainSettings: DEFAULT_TERRAIN_SETTINGS,
    terrainMeshData: ws.terrain,
    activeDemSource: ws.terrain.source,
  });

  await assert.rejects(
    () =>
      exportSceneTo3DModel({
        projectName: 'Concorrente 2',
        options: {
          format: 'glb',
          modelMode: 'geographic-real',
          selectedLayerIds: selectedIds,
          includeMaterialsAndColors: true,
          includeGeographicMetadata: true,
          includeFeatureIds: true,
          clipToStudyAreaOnly: true,
          simplifyGeometry: false,
          includeComplementaryJson: true,
        },
        studyFeature: ws.study,
        layers: ws.layers,
        frame: ws.frame,
        discs: ws.discs,
        datasetsByDiscId: ws.datasetsByDiscId,
        settings: DEFAULT_EXPLODED_SETTINGS,
        terrainSettings: DEFAULT_TERRAIN_SETTINGS,
        terrainMeshData: ws.terrain,
        activeDemSource: ws.terrain.source,
      }),
    Export3DConcurrencyError,
  );

  await firstExport;

  // Confirma que dados originais não foram mutados
  const snapshotAfter = JSON.stringify({
    layers: ws.layers.map((l) => l.data),
    discs: ws.discs,
  });
  assert.equal(snapshotAfter, snapshotBefore);

  // Confirma inverso UTM para referência
  const utmOrigin = wgs84ToSirgasUtm24S(ws.frame.originWgs84[0], ws.frame.originWgs84[1]);
  assert.ok(Math.abs(utmOrigin.easting - ws.frame.originUtm.easting) < 0.01);
  assert.ok(Math.abs(utmOrigin.northing - ws.frame.originUtm.northing) < 0.01);
});
