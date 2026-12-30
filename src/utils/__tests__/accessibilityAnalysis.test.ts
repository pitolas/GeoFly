import assert from 'node:assert/strict';
import test, {afterEach, beforeEach} from 'node:test';
import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, Geometry, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE} from '../../constants/basemaps';
import {
  clearAccessibilitySourceCache,
  computeIsochroneUnion15Min,
  DEFAULT_ACCESSIBILITY_CATEGORIES,
  getAccessibilitySourceCacheSize,
  loadAccessibilitySourceData,
} from '../../services/accessibilityLoader';
import {
  buildAccessibilityCsvContent,
  buildAccessibilityGeoJsonPayload,
} from '../../services/exporters';
import {generateAccessibilitySvg} from '../../services/svgExporter';
import type {GeoLayer, IsochroneCalculationResult} from '../../types/geoarch';
import {analyzeIsochroneReachAreas} from '../isochroneGeometry';
import {
  buildAccessibilityHighlightLayer,
  buildAccessibilityPdfPrepPayload,
  classifyPublicEquipmentCategory,
  computeTerritorialAccessibilityAnalysis,
  deduplicateEquipmentsForAccessibility,
} from '../accessibilityAnalysis';

const originalFetch = globalThis.fetch;

function makeBox(
  minLon: number,
  minLat: number,
  maxLon: number,
  maxLat: number,
  props: Record<string, unknown> = {},
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: props,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLon, minLat],
          [maxLon, minLat],
          [maxLon, maxLat],
          [minLon, maxLat],
          [minLon, minLat],
        ],
      ],
    },
  };
}

function makeScenario(
  speed: 4.8 | 3.0,
  boxes: {5: Feature<Polygon>; 10: Feature<Polygon>; 15: Feature<Polygon>},
): IsochroneCalculationResult {
  const fc: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [
      {...boxes[15], properties: {contour: 15, metric: 'time', costing: 'pedestrian'}},
      {...boxes[10], properties: {contour: 10, metric: 'time', costing: 'pedestrian'}},
      {...boxes[5], properties: {contour: 5, metric: 'time', costing: 'pedestrian'}},
    ],
  };
  return {
    id: `iso-${speed}`,
    origin: [-40.3128, -20.3155],
    walkingSpeedKmh: speed,
    costing: 'pedestrian',
    contoursMinutes: [5, 10, 15],
    featureCollection: fc,
    bands: [],
    reachAnalysis: analyzeIsochroneReachAreas(fc),
    sourceEngine: 'Valhalla Mock',
    environmentMode: 'development',
    endpointUrl: 'https://valhalla1.openstreetmap.de/isochrone',
    computedAt: '2026-12-11T12:00:00.000Z',
    cached: false,
    fallbackUsed: false,
    requestDurationMs: 42,
    requestPayload: {},
  };
}

beforeEach(() => {
  clearAccessibilitySourceCache();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('1 & 2. Carregamento automático em união 15 min sem Área de Estudo, paginação PMV, cache e rejeição de camadas pré-recortadas', async () => {
  const scenario48 = makeScenario(4.8, {
    5: makeBox(-40.314, -20.317, -40.311, -20.314),
    10: makeBox(-40.316, -20.319, -40.309, -20.312),
    15: makeBox(-40.318, -20.321, -40.307, -20.310),
  });
  const scenario30 = makeScenario(3.0, {
    5: makeBox(-40.3135, -20.3165, -40.3115, -20.3145),
    10: makeBox(-40.315, -20.318, -40.310, -20.313),
    15: makeBox(-40.317, -20.320, -40.306, -20.311), // estende mais a leste (-40.306 > -40.307)
  });

  const {unionFeature, unionBbox} = computeIsochroneUnion15Min([scenario48, scenario30]);
  assert.ok(unionBbox[2] >= -40.306001, 'União 15 min deve englobar extensão leste de 3,0 km/h');
  assert.ok(turf.area(unionFeature) > turf.area(scenario48.featureCollection.features[0]));

  // Camada PMV pré-recortada NÃO pode ser reaproveitada (distorceria centroides e critério within)
  const clippedLoteLayer: GeoLayer = {
    id: 'layer-pmv-dadosabertos-19',
    name: 'Lotes (PMV)',
    kind: 'vector',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: [makeBox(-40.314, -20.317, -40.312, -20.315, {_geoarch_clipped: true})],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'PMV',
      sourceOrigin: 'vitoria-pmv',
      serviceId: 'DadosAbertos',
      arcgisLayerId: 19,
      loadedAt: '2026-12-11T12:00:00.000Z',
      originalCrs: 'EPSG:4326',
      queriedBbox: [-40.33, -20.33, -40.29, -20.29],
    },
  };

  let pmvLotesQueryPages = 0;
  let overpassCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/MapServer/19?')) {
      return new Response(
        JSON.stringify({
          id: 19,
          name: 'Parcelamento - Lote',
          type: 'Feature Layer',
          geometryType: 'esriGeometryPolygon',
          maxRecordCount: 1,
          supportedQueryFormats: 'JSON, geoJSON',
          advancedQueryCapabilities: {supportsPagination: true},
          extent: {spatialReference: {wkid: 4326}},
        }),
        {status: 200},
      );
    }
    if (url.includes('/MapServer/19/query?')) {
      if (url.includes('returnCountOnly=true')) {
        return new Response(JSON.stringify({count: 2}), {status: 200});
      }
      pmvLotesQueryPages += 1;
      const isSecondPage = url.includes('resultOffset=1');
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: !isSecondPage,
          features: [
            makeBox(
              isSecondPage ? -40.315 : -40.3135,
              -20.3165,
              isSecondPage ? -40.3142 : -40.3125,
              -20.3155,
              {OBJECTID: isSecondPage ? 2 : 1, inscricao: isSecondPage ? 'L-2' : 'L-1'},
            ),
          ],
        }),
        {status: 200},
      );
    }
    if (url.includes('overpass-api')) {
      overpassCalls += 1;
      return new Response(JSON.stringify({version: 0.6, elements: []}), {status: 200});
    }
    return new Response(JSON.stringify({error: 'not found'}), {status: 404});
  }) as typeof fetch;

  const bundle1 = await loadAccessibilitySourceData({
    scenarios: [scenario48, scenario30],
    selectedCategories: ['lotes'],
    existingProjectLayers: [clippedLoteLayer],
  });

  assert.equal(pmvLotesQueryPages, 2, 'Deve paginar Lotes PMV e ignorar camada pré-recortada');
  assert.equal(overpassCalls, 0, 'Categoria lotes não deve disparar consulta Overpass desnecessária');
  const lotesRec = bundle1.records.find((r) => r.arcgisLayerId === 19);
  assert.ok(lotesRec);
  assert.equal(lotesRec.rawFetchedCount, 2);
  assert.equal(lotesRec.cacheHit, false);
  assert.ok(getAccessibilitySourceCacheSize() >= 1);

  // Segunda chamada para a mesma área deve reutilizar o cache em memória sem bater na rede
  const bundle2 = await loadAccessibilitySourceData({
    scenarios: [scenario48],
    selectedCategories: ['lotes'],
  });
  assert.equal(pmvLotesQueryPages, 2, 'Segunda consulta coberta pelo cache não deve chamar API PMV');
  assert.equal(bundle2.records[0].cacheHit, true);

  // Cancelamento imediato via AbortController
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      loadAccessibilitySourceData({
        scenarios: [scenario48],
        selectedCategories: ['lotes'],
        signal: ac.signal,
      }),
    /cancelada/i,
  );
});

test('3, 4 & 5. Critérios de polígonos (interseção vs centroide vs contida), área recortada sem dupla contagem, bandas cumulativas/exclusivas e deduplicação inteligente PMV+OSM', () => {
  const scenario48 = makeScenario(4.8, {
    5: makeBox(-40.314, -20.317, -40.311, -20.314),
    10: makeBox(-40.316, -20.319, -40.309, -20.312),
    15: makeBox(-40.318, -20.321, -40.307, -20.310),
  });

  // Lotes de teste:
  // L1 totalmente dentro da banda de 5 min
  const loteInside5 = makeBox(-40.3135, -20.3165, -40.3125, -20.3155, {OBJECTID: 101});
  // L2 cruzando a borda de 15 min (-40.307): centroide fora (-40.3065), mas intersecta parcialmente
  const loteCrossBorder15 = makeBox(-40.3078, -20.316, -40.3052, -20.314, {OBJECTID: 102});
  // L3 cruzando a borda de 15 min com centroide DENTRO (-40.3075), mas parte fora (-40.3065)
  const loteCentroidInBorder15 = makeBox(-40.309, -20.316, -40.3062, -20.314, {OBJECTID: 103});
  // L4 sobreposto parcialmente a L1 (para verificar que a união geométrica não soma a sobreposição duas vezes)
  const loteOverlapL1 = makeBox(-40.313, -20.316, -40.312, -20.315, {OBJECTID: 104});

  // Deduplicação PMV + OSM:
  // - Escola PMV + Escola OSM próxima (~8 m) => deduplica (mantém PMV, descarta OSM)
  // - Unidade de Saúde PMV a apenas ~15 m da Escola PMV => NÃO pode ser descartada!
  // - Farmácia OSM => mantida como complemento na Saúde
  // - Restaurante OSM => filtrado como ruído comercial
  const escolaPmv: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 1, nomeUnidade: 'EMEF Alberto de Almeida', areaAtuacao: 'Educação'},
    geometry: {type: 'Point', coordinates: [-40.3128, -20.3155]}, // <= 5 min
  };
  const saudeVizinhaPmv: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 2, nomeUnidade: 'UBS Centro Vitória', areaAtuacao: 'Saúde'},
    geometry: {type: 'Point', coordinates: [-40.31265, -20.3155]}, // ~15 m da escola, categoria Saúde!
  };
  const escolaOsmDup: Feature<Geometry> = {
    type: 'Feature',
    properties: {osm_id: 'node/99', name: 'Escola Municipal Alberto de Almeida', amenity: 'school'},
    geometry: {type: 'Point', coordinates: [-40.31278, -20.31552]}, // duplicata da escola PMV
  };
  const farmaciaOsm10min: Feature<Geometry> = {
    type: 'Feature',
    properties: {osm_id: 'node/100', name: 'Farmácia Popular Municipal', amenity: 'pharmacy'},
    geometry: {type: 'Point', coordinates: [-40.315, -20.3155]}, // faixa 5-10 min
  };
  const restauranteOsm: Feature<Geometry> = {
    type: 'Feature',
    properties: {osm_id: 'node/101', name: 'Restaurante Capixaba', amenity: 'restaurant'},
    geometry: {type: 'Point', coordinates: [-40.3129, -20.3154]},
  };

  const dedupCheck = deduplicateEquipmentsForAccessibility([
    {
      stableId: 'pmv-esc',
      domainId: '1',
      name: 'EMEF Alberto de Almeida',
      normalizedName: 'alberto de almeida',
      category: 'educacao',
      subtype: 'Ensino Fundamental / Escola',
      sourceOrigin: 'vitoria-pmv',
      sourceLabel: 'PMV',
      layerName: 'Educação (PMV)',
      point: escolaPmv as Feature<GeoJSON.Point>,
      centroid: [-40.3128, -20.3155],
      feature: escolaPmv,
      properties: escolaPmv.properties ?? {},
    },
    {
      stableId: 'pmv-sau',
      domainId: '2',
      name: 'UBS Centro Vitória',
      normalizedName: 'centro vitoria',
      category: 'saude',
      subtype: 'Unidade de Saúde / Clínica',
      sourceOrigin: 'vitoria-pmv',
      sourceLabel: 'PMV',
      layerName: 'Saúde (PMV)',
      point: saudeVizinhaPmv as Feature<GeoJSON.Point>,
      centroid: [-40.31265, -20.3155],
      feature: saudeVizinhaPmv,
      properties: saudeVizinhaPmv.properties ?? {},
    },
    {
      stableId: 'osm-esc',
      domainId: 'node/99',
      name: 'Escola Municipal Alberto de Almeida',
      normalizedName: 'alberto de almeida',
      category: 'educacao',
      subtype: 'Ensino Fundamental / Escola',
      sourceOrigin: 'osm',
      sourceLabel: 'OSM',
      layerName: 'OSM',
      point: escolaOsmDup as Feature<GeoJSON.Point>,
      centroid: [-40.31278, -20.31552],
      feature: escolaOsmDup,
      properties: escolaOsmDup.properties ?? {},
    },
  ]);

  assert.equal(dedupCheck.pmvRawCount, 2);
  assert.equal(dedupCheck.osmDiscardedDuplicates, 1);
  assert.equal(dedupCheck.kept.length, 2, 'Escola e Saúde vizinhas não podem ser mescladas');

  const clsRest = classifyPublicEquipmentCategory(
    restauranteOsm.properties ?? {},
    'Equipamentos (OSM)',
    undefined,
    'osm',
  );
  assert.equal(clsRest.category, null, 'Comércio/restaurante OSM deve ser filtrado');

  const {unionFeature, unionBbox} = computeIsochroneUnion15Min([scenario48]);
  const bundle = {
    union15MinFeature: unionFeature,
    unionBbox,
    records: [
      {
        sourceKey: 'pmv-lotes',
        sourceOrigin: 'vitoria-pmv' as const,
        sourceLabel: 'PMV',
        serviceId: 'DadosAbertos' as const,
        arcgisLayerId: 19,
        layerName: 'Lotes (PMV)',
        queriedAt: '2026-12-11T12:00:00.000Z',
        unionBbox,
        rawFetchedCount: 4,
        clippedCount: 4,
        pagesFetched: 1,
        truncatedByLimit: false,
        status: 'ok' as const,
        cacheHit: false,
        categoriesCovered: ['lotes' as const],
      },
      {
        sourceKey: 'pmv-eq',
        sourceOrigin: 'vitoria-pmv' as const,
        sourceLabel: 'PMV',
        serviceId: 'DadosAbertos' as const,
        arcgisLayerId: 0,
        layerName: 'Equipamento Público (PMV)',
        queriedAt: '2026-12-11T12:00:00.000Z',
        unionBbox,
        rawFetchedCount: 2,
        clippedCount: 2,
        pagesFetched: 1,
        truncatedByLimit: false,
        status: 'ok' as const,
        cacheHit: false,
        categoriesCovered: ['educacao' as const, 'saude' as const],
      },
      {
        sourceKey: 'osm-eq',
        sourceOrigin: 'osm' as const,
        sourceLabel: 'OSM',
        serviceId: 'OSM' as const,
        layerName: 'Equipamentos e Transporte (OSM)',
        queriedAt: '2026-12-11T12:00:00.000Z',
        unionBbox,
        rawFetchedCount: 3,
        clippedCount: 3,
        pagesFetched: 1,
        truncatedByLimit: false,
        status: 'ok' as const,
        cacheHit: false,
        categoriesCovered: ['educacao' as const, 'saude' as const],
      },
    ],
    datasets: [
      {
        record: {
          sourceKey: 'pmv-lotes',
          sourceOrigin: 'vitoria-pmv' as const,
          sourceLabel: 'PMV',
          serviceId: 'DadosAbertos' as const,
          arcgisLayerId: 19,
          layerName: 'Lotes (PMV)',
          queriedAt: '2026-12-11T12:00:00.000Z',
          unionBbox,
          rawFetchedCount: 4,
          clippedCount: 4,
          pagesFetched: 1,
          truncatedByLimit: false,
          status: 'ok' as const,
          cacheHit: false,
          categoriesCovered: ['lotes' as const],
        },
        features: [loteInside5, loteCrossBorder15, loteCentroidInBorder15, loteOverlapL1],
        layerName: 'Lotes (PMV)',
        sourceOrigin: 'vitoria-pmv' as const,
        serviceId: 'DadosAbertos' as const,
        arcgisLayerId: 19,
      },
      {
        record: {
          sourceKey: 'pmv-eq',
          sourceOrigin: 'vitoria-pmv' as const,
          sourceLabel: 'PMV',
          serviceId: 'DadosAbertos' as const,
          arcgisLayerId: 0,
          layerName: 'Equipamento Público (PMV)',
          queriedAt: '2026-12-11T12:00:00.000Z',
          unionBbox,
          rawFetchedCount: 2,
          clippedCount: 2,
          pagesFetched: 1,
          truncatedByLimit: false,
          status: 'ok' as const,
          cacheHit: false,
          categoriesCovered: ['educacao' as const, 'saude' as const],
        },
        features: [escolaPmv, saudeVizinhaPmv],
        layerName: 'Equipamento Público (PMV)',
        sourceOrigin: 'vitoria-pmv' as const,
        serviceId: 'DadosAbertos' as const,
        arcgisLayerId: 0,
      },
      {
        record: {
          sourceKey: 'osm-eq',
          sourceOrigin: 'osm' as const,
          sourceLabel: 'OSM',
          serviceId: 'OSM' as const,
          layerName: 'Equipamentos e Transporte (OSM)',
          queriedAt: '2026-12-11T12:00:00.000Z',
          unionBbox,
          rawFetchedCount: 3,
          clippedCount: 3,
          pagesFetched: 1,
          truncatedByLimit: false,
          status: 'ok' as const,
          cacheHit: false,
          categoriesCovered: ['educacao' as const, 'saude' as const],
        },
        features: [escolaOsmDup, farmaciaOsm10min, restauranteOsm],
        layerName: 'Equipamentos e Transporte (OSM)',
        sourceOrigin: 'osm' as const,
        serviceId: 'OSM' as const,
      },
    ],
  };

  const resIntersects = computeTerritorialAccessibilityAnalysis({
    scenarios: [scenario48],
    primarySpeedKmh: 4.8,
    selectedCategories: ['educacao', 'saude', 'lotes'],
    criterion: 'intersects',
    bundle,
  });
  const resCentroid = computeTerritorialAccessibilityAnalysis({
    scenarios: [scenario48],
    primarySpeedKmh: 4.8,
    selectedCategories: ['educacao', 'saude', 'lotes'],
    criterion: 'centroid',
    bundle,
  });
  const resWithin = computeTerritorialAccessibilityAnalysis({
    scenarios: [scenario48],
    primarySpeedKmh: 4.8,
    selectedCategories: ['educacao', 'saude', 'lotes'],
    criterion: 'within',
    bundle,
  });

  const scInt = resIntersects.scenarios[4.8]!;
  const scCent = resCentroid.scenarios[4.8]!;
  const scWith = resWithin.scenarios[4.8]!;

  assert.equal(scInt.lotes.cumulative[15].count, 4, 'Interseção captura todos os 4 lotes');
  assert.equal(scCent.lotes.cumulative[15].count, 3, 'Centroide exclui L2 cujo centroide está fora');
  assert.equal(scWith.lotes.cumulative[15].count, 2, 'Contida exclui ambos lotes que cruzam a borda');

  // Área recortada com união deve ser estritamente menor que a soma ingênua das áreas sobrepostas e externas
  assert.ok(scInt.lotes.cumulative[15].unionAreaM2 < scInt.lotes.cumulative[15].clippedAreaM2);

  // Equipamentos deduplicados: 1 Educação (PMV) + 2 Saúde (1 PMV + 1 Farmácia OSM)
  assert.equal(scInt.educacao.cumulative[15], 1);
  assert.equal(scInt.saude.cumulative[5], 1);
  assert.equal(scInt.saude.cumulative[10], 2);
  assert.equal(scInt.saude.exclusive['0-5'], 1);
  assert.equal(scInt.saude.exclusive['5-10'], 1);
  assert.equal(scInt.saude.exclusive['10-15'], 0);
});

test('6, 7, 8 & 9. Arborização vs Áreas Verdes vs Copa, Comparação 4,8 vs 3,0 (onlySlow > 0), falha sem zero enganoso, IBGE 2022 e exportações', () => {
  const scenario48 = makeScenario(4.8, {
    5: makeBox(-40.314, -20.317, -40.311, -20.314),
    10: makeBox(-40.316, -20.319, -40.309, -20.312),
    15: makeBox(-40.318, -20.321, -40.308, -20.310),
  });
  // Cenário 3,0 alcança trecho leste (-40.3065) fora da poligonal de 4,8 (-40.308)
  const scenario30 = makeScenario(3.0, {
    5: makeBox(-40.3135, -20.3165, -40.3115, -20.3145),
    10: makeBox(-40.315, -20.318, -40.310, -20.313),
    15: makeBox(-40.317, -20.320, -40.306, -20.311),
  });

  const {unionFeature, unionBbox} = computeIsochroneUnion15Min([scenario48, scenario30]);

  const treeNoCanopy: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 1, especie: 'Ipê-amarelo'},
    geometry: {type: 'Point', coordinates: [-40.3128, -20.3155]},
  };
  const parquePoly = makeBox(-40.314, -20.317, -40.311, -20.314, {OBJECTID: 10, nome: 'Parque Central'});
  const schoolOnlyFast: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 11, nomeUnidade: 'EMEF Oeste', areaAtuacao: 'Educação'},
    geometry: {type: 'Point', coordinates: [-40.3175, -20.3155]}, // dentro de 4.8 (15 min), fora de 3.0
  };
  const schoolOnlySlow: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 12, nomeUnidade: 'CMEI Leste', areaAtuacao: 'Educação'},
    geometry: {type: 'Point', coordinates: [-40.3065, -20.3155]}, // dentro de 3.0 (15 min), fora de 4.8!
  };
  const schoolBoth: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 13, nomeUnidade: 'EMEF Centro', areaAtuacao: 'Educação'},
    geometry: {type: 'Point', coordinates: [-40.3128, -20.3155]}, // dentro de ambos (<=5 min)
  };
  const roadLine: Feature<Geometry> = {
    type: 'Feature',
    properties: {OBJECTID: 21, nome: 'Av. Central'},
    geometry: {
      type: 'LineString',
      coordinates: [
        [-40.319, -20.3155],
        [-40.307, -20.3155],
      ],
    },
  };

  const makeRec = (
    key: string,
    origin: 'vitoria-pmv' | 'osm',
    layerName: string,
    cats: typeof DEFAULT_ACCESSIBILITY_CATEGORIES,
    status: 'ok' | 'error',
    layerId?: number,
    errMsg?: string,
  ) => ({
    sourceKey: key,
    sourceOrigin: origin,
    sourceLabel: origin === 'vitoria-pmv' ? 'PMV' : 'OSM',
    serviceId: origin === 'vitoria-pmv' ? ('DadosAbertos' as const) : ('OSM' as const),
    arcgisLayerId: layerId,
    layerName,
    queriedAt: '2026-12-11T12:00:00.000Z',
    unionBbox,
    rawFetchedCount: status === 'error' ? 0 : 1,
    clippedCount: status === 'error' ? 0 : 1,
    pagesFetched: status === 'error' ? 0 : 1,
    truncatedByLimit: false,
    status,
    errorMessage: errMsg,
    cacheHit: false,
    categoriesCovered: cats,
  });

  const recEd = makeRec('pmv-ed', 'vitoria-pmv', 'Educação (PMV)', ['educacao'], 'ok', 21);
  const recArv = makeRec('pmv-arv', 'vitoria-pmv', 'Árvores (PMV)', ['arborizacao'], 'ok', 4);
  const recVerde = makeRec('pmv-park', 'vitoria-pmv', 'Parques (PMV)', ['areas_verdes'], 'ok', 38);
  const recVia = makeRec('pmv-via', 'vitoria-pmv', 'Sistema Viário (PMV)', ['sistema_viario'], 'ok', 4);
  // Simular falha explícita da fonte de Lotes (PMV e OSM falham => status 'source-unavailable', nunca 0!)
  const recLotesErr = makeRec(
    'pmv-lotes-err',
    'vitoria-pmv',
    'Lotes (PMV)',
    ['lotes'],
    'error',
    19,
    'HTTP 503 Timeout PMV',
  );

  const analysis = computeTerritorialAccessibilityAnalysis({
    scenarios: [scenario48, scenario30],
    primarySpeedKmh: 4.8,
    selectedCategories: ['educacao', 'arborizacao', 'areas_verdes', 'sistema_viario', 'lotes'],
    criterion: 'intersects',
    bundle: {
      union15MinFeature: unionFeature,
      unionBbox,
      records: [recEd, recArv, recVerde, recVia, recLotesErr],
      datasets: [
        {
          record: recEd,
          features: [schoolOnlyFast, schoolOnlySlow, schoolBoth],
          layerName: recEd.layerName,
          sourceOrigin: 'vitoria-pmv',
          serviceId: 'DadosAbertos',
          arcgisLayerId: 21,
        },
        {
          record: recArv,
          features: [treeNoCanopy],
          layerName: recArv.layerName,
          sourceOrigin: 'vitoria-pmv',
          serviceId: 'HubGeoweb',
          arcgisLayerId: 4,
        },
        {
          record: recVerde,
          features: [parquePoly],
          layerName: recVerde.layerName,
          sourceOrigin: 'vitoria-pmv',
          serviceId: 'HubGeoweb',
          arcgisLayerId: 38,
        },
        {
          record: recVia,
          features: [roadLine],
          layerName: recVia.layerName,
          sourceOrigin: 'vitoria-pmv',
          serviceId: 'DadosAbertos',
          arcgisLayerId: 4,
        },
      ],
    },
  });

  const sc48 = analysis.scenarios[4.8]!;
  // Arborização separada de Áreas Verdes e copa não inventada
  assert.equal(sc48.vegetacao.cumulative[15].treePointCount, 1);
  assert.equal(sc48.vegetacao.cumulative[15].greenPolygonCount, 1);
  assert.ok(sc48.vegetacao.cumulative[15].greenAreaUnionHa > 1);
  assert.equal(sc48.vegetacao.cumulative[15].canopyAreaM2, null);
  assert.equal(sc48.vegetacao.cumulative[15].canopyStatus, 'not-available');

  // Lotes com fonte indisponível NÃO deve ser reportado como calculado=0
  assert.equal(sc48.lotes.status, 'source-unavailable');
  assert.equal(analysis.overallStatus, 'partial');

  // Comparação real 4,8 vs 3,0 km/h: deve detectar ambos, exclusivo 4,8 e exclusivo 3,0!
  const cmp15 = analysis.comparisonByBand?.find((b) => b.contourMinutes === 15);
  assert.ok(cmp15);
  const eduCmp = cmp15.categories.find((c) => c.categoryKey === 'educacao');
  assert.ok(eduCmp);
  assert.equal(eduCmp.countFast, 2);
  assert.equal(eduCmp.countSlow, 2);
  assert.equal(eduCmp.inBoth, 1);
  assert.equal(eduCmp.onlyFast, 1);
  assert.equal(eduCmp.onlySlow, 1, 'Comparação não pode presumir 3,0 contido em 4,8');
  assert.equal(eduCmp.diffPercentRefSlow, 0);

  // Prontidão IBGE 2022 e PDF prep
  assert.equal(analysis.populationReadiness.status, 'not-available');
  assert.equal(analysis.populationReadiness.estimatedPopulation, null);
  const pdfPrep = buildAccessibilityPdfPrepPayload(analysis, 'GeoVix Teste');
  assert.equal(pdfPrep.sections.length, 10);

  // Camada de destaque no mapa
  const hl = buildAccessibilityHighlightLayer(analysis, {
    speedKmh: 4.8,
    intervalMinutes: 15,
    categoryFilter: 'all',
  });
  assert.equal(hl.id, 'layer-accessibility-highlight');
  assert.equal(hl.data.features.length, 2);

  // Exportações CSV, GeoJSON e SVG
  const csv = buildAccessibilityCsvContent(analysis, 'GeoVix Teste');
  assert.match(csv, /Fonte indisponível/);
  assert.match(csv, /Educação/);

  const gj = buildAccessibilityGeoJsonPayload(analysis, 'GeoVix Teste');
  assert.equal(gj.type, 'FeatureCollection');
  assert.equal(gj.features.length, 4); // 1 união 15 min + 3 equipamentos deduplicados

  const svg = generateAccessibilitySvg(analysis, 'GeoVix Teste', 'EPSG:4326', 4.8);
  assert.match(svg, /^<\?xml version="1\.0"/);
  assert.match(svg, /Acessibilidade Territorial/);
});
