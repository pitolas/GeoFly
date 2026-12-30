import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import type {Feature, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE} from '../../constants/basemaps';
import {generateAreaAnalysisSvg} from '../../services/svgExporter';
import type {GeoLayer} from '../../types/geoarch';
import {
  analyzeStudyArea,
  clipLineToStudyArea,
  clipPointsToStudyArea,
  clipPolygonToStudyArea,
  createCirclePolygon,
  evaluateLoadedDataCoverage,
  extractStudyCircleInfo,
} from '../spatialAnalysis';

function makeStudySquare(): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: {nome: 'Quadrado de Teste'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.314, -20.316],
          [-40.312, -20.316],
          [-40.312, -20.314],
          [-40.314, -20.314],
          [-40.314, -20.316],
        ],
      ],
    },
  };
}

function makeTestLayer(
  id: string,
  name: string,
  features: Feature[],
  sourceName = 'Fonte de Teste',
): GeoLayer {
  return {
    id,
    name,
    kind: 'vector',
    groupId: 'grp-osm',
    visible: true,
    isConnected: true,
    data: {type: 'FeatureCollection', features},
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName,
      loadedAt: '2026-06-01T12:00:00.000Z',
      originalCrs: 'EPSG:4326',
    },
  };
}

test('createCirclePolygon calcula área e perímetro coerentes com raio em metros', () => {
  const radiusM = 200;
  const circle = createCirclePolygon([-40.3128, -20.3155], radiusM, 64);

  assert.equal(circle.geometry.type, 'Polygon');
  assert.equal(circle.properties?.raio_metros, 200);

  const areaM2 = turf.area(circle);
  const expectedArea = Math.PI * radiusM * radiusM;
  assert.ok(
    Math.abs(areaM2 - expectedArea) / expectedArea < 0.02,
    `Área esperada ~${expectedArea.toFixed(0)} m², obtida ${areaM2.toFixed(0)} m²`,
  );

  const boundary = turf.polygonToLine(circle);
  const perimeterM = turf.length(boundary, {units: 'meters'});
  const expectedPerimeter = 2 * Math.PI * radiusM;
  assert.ok(
    Math.abs(perimeterM - expectedPerimeter) / expectedPerimeter < 0.02,
    `Perímetro esperado ~${expectedPerimeter.toFixed(0)} m, obtido ${perimeterM.toFixed(0)} m`,
  );
});

test('clipPolygonToStudyArea realiza interseção real, trata MultiPolygon e auto-interseções', () => {
  const study = makeStudySquare();

  // Polígono que atravessa a borda leste (-40.313 a -40.311): metade dentro, metade fora
  const crossingPoly: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.313, -20.3155],
          [-40.311, -20.3155],
          [-40.311, -20.3145],
          [-40.313, -20.3145],
          [-40.313, -20.3155],
        ],
      ],
    },
  };

  const clipped = clipPolygonToStudyArea(crossingPoly, study);
  assert.equal(clipped.length, 1);
  const origArea = turf.area(crossingPoly);
  const clippedArea = turf.area(clipped[0]);
  assert.ok(
    clippedArea > origArea * 0.45 && clippedArea < origArea * 0.55,
    `Área recortada deveria ser ~50% da original (orig=${origArea}, rec=${clippedArea})`,
  );

  // Polígono totalmente externo
  const outsidePoly: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.310, -20.310],
          [-40.309, -20.310],
          [-40.309, -20.309],
          [-40.310, -20.309],
          [-40.310, -20.310],
        ],
      ],
    },
  };
  assert.equal(clipPolygonToStudyArea(outsidePoly, study).length, 0);

  // MultiPolygon com 1 parte dentro e 1 fora
  const multiPoly: Feature<MultiPolygon> = {
    type: 'Feature',
    properties: {uso: 'residential'},
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-40.3135, -20.3155],
            [-40.3125, -20.3155],
            [-40.3125, -20.3145],
            [-40.3135, -20.3145],
            [-40.3135, -20.3155],
          ],
        ],
        outsidePoly.geometry.coordinates,
      ],
    },
  };
  const clippedMulti = clipPolygonToStudyArea(multiPoly, study);
  assert.equal(clippedMulti.length, 1);

  // Polígono auto-intersectante ("gravata-borboleta") parcialmente dentro
  const bowtiePoly: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3135, -20.3155],
          [-40.3125, -20.3145],
          [-40.3125, -20.3155],
          [-40.3135, -20.3145],
          [-40.3135, -20.3155],
        ],
      ],
    },
  };
  const clippedBowtie = clipPolygonToStudyArea(bowtiePoly, study);
  assert.ok(clippedBowtie.length >= 1, 'Polígono auto-intersectante deve ser tratado via unkink');
});

test('clipLineToStudyArea recorta segmentos exatamente na fronteira e descarta trechos externos', () => {
  const study = makeStudySquare();

  // Linha horizontal de -40.315 até -40.311 (atravessa quadrado de -40.314 a -40.312: 50% dentro)
  const crossingLine: Feature<LineString> = {
    type: 'Feature',
    properties: {highway: 'residential'},
    geometry: {
      type: 'LineString',
      coordinates: [
        [-40.315, -20.315],
        [-40.311, -20.315],
      ],
    },
  };

  const clipped = clipLineToStudyArea(crossingLine, study);
  assert.equal(clipped.length, 1);

  const origLen = turf.length(crossingLine, {units: 'meters'});
  const clippedLen = turf.length(clipped[0], {units: 'meters'});
  assert.ok(
    clippedLen > origLen * 0.45 && clippedLen < origLen * 0.55,
    `Comprimento recortado esperado ~50% do total (orig=${origLen}, rec=${clippedLen})`,
  );

  // MultiLineString com 1 linha fora e 1 dentro
  const multiLine: Feature<MultiLineString> = {
    type: 'Feature',
    properties: {highway: 'secondary'},
    geometry: {
      type: 'MultiLineString',
      coordinates: [
        [
          [-40.310, -20.310],
          [-40.309, -20.310],
        ],
        [
          [-40.3135, -20.3152],
          [-40.3125, -20.3152],
        ],
      ],
    },
  };
  const clippedMulti = clipLineToStudyArea(multiLine, study);
  assert.equal(clippedMulti.length, 1);
});

test('clipPointsToStudyArea conta pontos internos e sobre a fronteira (ignoreBoundary: false) e exclui externos', () => {
  const study = makeStudySquare();

  const insidePt: Feature<Point> = {
    type: 'Feature',
    properties: {amenity: 'school'},
    geometry: {type: 'Point', coordinates: [-40.313, -20.315]},
  };
  const boundaryPt: Feature<Point> = {
    type: 'Feature',
    properties: {amenity: 'hospital'},
    geometry: {type: 'Point', coordinates: [-40.314, -20.315]},
  };
  const outsidePt: Feature<Point> = {
    type: 'Feature',
    properties: {amenity: 'school'},
    geometry: {type: 'Point', coordinates: [-40.310, -20.310]},
  };
  const mixedMultiPt: Feature<MultiPoint> = {
    type: 'Feature',
    properties: {natural: 'tree'},
    geometry: {
      type: 'MultiPoint',
      coordinates: [
        [-40.3132, -20.3151],
        [-40.308, -20.308],
      ],
    },
  };

  assert.equal(clipPointsToStudyArea(insidePt, study).length, 1);
  assert.equal(clipPointsToStudyArea(boundaryPt, study).length, 1);
  assert.equal(clipPointsToStudyArea(outsidePt, study).length, 0);
  assert.equal(clipPointsToStudyArea(mixedMultiPt, study).length, 1);
});

test('analyzeStudyArea calcula indicadores reais sem duplicidade, retorna Sem dados quando ausente e gera SVG vetorial', () => {
  const study = makeStudySquare();

  // Sem camadas temáticas carregadas -> deve reportar status no-data ('Sem dados')
  const emptyAnalysis = analyzeStudyArea(study, [], 'EPSG:4326');
  assert.equal(emptyAnalysis.buildings.status, 'no-data');
  assert.equal(emptyAnalysis.vegetation.status, 'no-data');
  assert.equal(emptyAnalysis.mobility.status, 'no-data');
  assert.equal(emptyAnalysis.amenities.status, 'no-data');
  assert.equal(emptyAnalysis.landUse.status, 'no-data');
  assert.ok(emptyAnalysis.territorialSummary.areaM2 > 40000);
  assert.ok(emptyAnalysis.territorialSummary.perimeterM > 800);

  // Duas edificações sobrepostas dentro da área para testar união sem duplicidade
  const bldg1: Feature<Polygon> = {
    type: 'Feature',
    properties: {building: 'residential'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3136, -20.3154],
          [-40.3130, -20.3154],
          [-40.3130, -20.3148],
          [-40.3136, -20.3148],
          [-40.3136, -20.3154],
        ],
      ],
    },
  };
  const bldg2Overlapping: Feature<Polygon> = {
    type: 'Feature',
    properties: {building: 'residential'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3133, -20.3154],
          [-40.3127, -20.3154],
          [-40.3127, -20.3148],
          [-40.3133, -20.3148],
          [-40.3133, -20.3154],
        ],
      ],
    },
  };

  const buildingsLayer = makeTestLayer(
    'layer-bldgs',
    'Edificações (OSM)',
    [bldg1, bldg2Overlapping],
    'OpenStreetMap via Overpass API',
  );

  const greenPoly: Feature<Polygon> = {
    type: 'Feature',
    properties: {leisure: 'park'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3126, -20.3156],
          [-40.3122, -20.3156],
          [-40.3122, -20.3152],
          [-40.3126, -20.3152],
          [-40.3126, -20.3156],
        ],
      ],
    },
  };
  const greenLayer = makeTestLayer('layer-green', 'Áreas Verdes (OSM)', [greenPoly]);

  const roadLine: Feature<LineString> = {
    type: 'Feature',
    properties: {highway: 'primary'},
    geometry: {
      type: 'LineString',
      coordinates: [
        [-40.315, -20.315],
        [-40.311, -20.315],
      ],
    },
  };
  const roadsLayer = makeTestLayer('layer-roads', 'Sistema Viário (OSM)', [roadLine]);

  const amenityIn: Feature<Point> = {
    type: 'Feature',
    properties: {amenity: 'school'},
    geometry: {type: 'Point', coordinates: [-40.313, -20.315]},
  };
  const amenityOut: Feature<Point> = {
    type: 'Feature',
    properties: {amenity: 'hospital'},
    geometry: {type: 'Point', coordinates: [-40.305, -20.305]},
  };
  const amenitiesLayer = makeTestLayer('layer-am', 'Equipamentos (OSM)', [amenityIn, amenityOut]);

  const analysis = analyzeStudyArea(
    study,
    [buildingsLayer, greenLayer, roadsLayer, amenitiesLayer],
    'EPSG:31984',
  );

  assert.equal(analysis.buildings.status, 'ok');
  assert.equal(analysis.buildings.count, 2);
  assert.ok(
    analysis.buildings.unionOccupiedM2 < analysis.buildings.footprintSumM2,
    'A união geométrica das edificações sobrepostas deve ser menor que a soma bruta',
  );
  assert.ok(
    analysis.buildings.occupancyPercent !== null &&
      analysis.buildings.occupancyPercent > 0 &&
      analysis.buildings.occupancyPercent < 100,
  );

  assert.equal(analysis.vegetation.status, 'ok');
  assert.ok(analysis.vegetation.greenAreaM2 > 0);
  assert.ok(analysis.vegetation.greenCoveragePercent !== null);

  assert.equal(analysis.mobility.status, 'ok');
  const fullRoadLen = turf.length(roadLine, {units: 'meters'});
  assert.ok(analysis.mobility.totalLengthM < fullRoadLen * 0.6);

  assert.equal(analysis.amenities.status, 'ok');
  assert.equal(analysis.amenities.totalCount, 1);
  assert.equal(analysis.amenities.byCategory[0]?.label, 'Educação e Cultura');

  assert.equal(analysis.landUse.status, 'ok');
  assert.ok(analysis.landUse.unclassifiedAreaM2 > 0);
  assert.equal(analysis.sourcesTrace.length, 4);
  assert.equal(analysis.sourcesTrace[0]?.sourceName, 'OpenStreetMap via Overpass API');

  // Validar geração SVG vetorial real (sem imagens raster embutidas)
  const svg = generateAreaAnalysisSvg(analysis, 'Projeto Teste Vitória', 'EPSG:4326');
  assert.ok(svg.includes('<svg ') && svg.includes('</svg>'));
  assert.ok(svg.includes('<path ') && svg.includes('<rect ') && svg.includes('<text '));
  assert.ok(!svg.includes('<image') && !svg.includes('data:image/'));
});

import {detectGeoJsonCoordSystem, validateAndNormalizeToWgs84} from '../crs';
import {DEFAULT_SOURCE_PRIORITIES} from '../../constants/basemaps';

test('validateAndNormalizeToWgs84 detecta e reprojeta SIRGAS 2000 UTM 24S (EPSG:31984) para WGS84 sem tratar metros como graus', () => {
  // Coordenadas aproximadas de Vitória-ES em UTM Zona 24S (EPSG:31984)
  const utmFc = {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {nome: 'Ponto PMV UTM'},
        geometry: {
          type: 'Point' as const,
          coordinates: [362880, 7752650],
        },
      },
      {
        type: 'Feature' as const,
        properties: {nome: 'Polígono PMV UTM'},
        geometry: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [362800, 7752600],
              [362900, 7752600],
              [362900, 7752700],
              [362800, 7752700],
              [362800, 7752600],
            ],
          ],
        },
      },
    ],
  };

  assert.equal(detectGeoJsonCoordSystem(utmFc, 31984), 'EPSG:31984');
  const norm = validateAndNormalizeToWgs84(utmFc, 31984);
  assert.equal(norm.reprojected, true);
  assert.equal(norm.discardedInvalidCount, 0);

  const pt = norm.data.features[0];
  assert.equal(pt.geometry.type, 'Point');
  if (pt.geometry.type === 'Point') {
    const [lng, lat] = pt.geometry.coordinates;
    assert.ok(lng > -41 && lng < -39.5, `Longitude esperada ~ -40.3, obtida ${lng}`);
    assert.ok(lat > -21 && lat < -19.5, `Latitude esperada ~ -20.3, obtida ${lat}`);
  }
});

test('analyzeStudyArea evita soma duplicada entre PMV e OSM, aplica prioridades, calcula Lotes/Quadras e deduplica equipamentos', () => {
  const study = makeStudySquare();

  const pmvBuilding: Feature<Polygon> = {
    type: 'Feature',
    properties: {cotaMDS: 18.5},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3135, -20.3155],
          [-40.3131, -20.3155],
          [-40.3131, -20.3151],
          [-40.3135, -20.3151],
          [-40.3135, -20.3155],
        ],
      ],
    },
  };
  const osmBuilding: Feature<Polygon> = {
    type: 'Feature',
    properties: {building: 'yes'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3135, -20.3155],
          [-40.3131, -20.3155],
          [-40.3131, -20.3151],
          [-40.3135, -20.3151],
          [-40.3135, -20.3155],
        ],
      ],
    },
  };
  const osmExtraBuilding: Feature<Polygon> = {
    type: 'Feature',
    properties: {building: 'yes'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.3128, -20.3152],
          [-40.3125, -20.3152],
          [-40.3125, -20.3149],
          [-40.3128, -20.3149],
          [-40.3128, -20.3152],
        ],
      ],
    },
  };

  const pmvBldgsLayer: GeoLayer = {
    ...makeTestLayer('layer-pmv-bldgs', 'Edificações (PMV)', [pmvBuilding], 'Prefeitura de Vitória'),
    metadata: {
      sourceName: 'Prefeitura de Vitória — DadosAbertos (ID 20)',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-06-01T12:00:00.000Z',
      originalCrs: 'EPSG:31984 → EPSG:4326',
      serviceType: 'arcgis-rest',
    },
  };

  const osmBldgsLayer: GeoLayer = {
    ...makeTestLayer(
      'layer-osm-bldgs',
      'Edificações (OSM)',
      [osmBuilding, osmExtraBuilding],
      'OpenStreetMap via Overpass API',
    ),
    metadata: {
      sourceName: 'OpenStreetMap via Overpass API',
      sourceOrigin: 'osm',
      loadedAt: '2026-06-01T12:00:00.000Z',
      originalCrs: 'EPSG:4326',
      serviceType: 'osm-overpass',
    },
  };

  const pmvLotesLayer: GeoLayer = {
    ...makeTestLayer(
      'layer-pmv-lotes',
      'Lotes (PMV)',
      [
        {
          type: 'Feature',
          properties: {inscricaoImobiliaria: '01010101'},
          geometry: pmvBuilding.geometry,
        },
      ],
      'Prefeitura de Vitória',
    ),
    metadata: {
      sourceName: 'Prefeitura de Vitória — DadosAbertos (ID 19)',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-06-01T12:00:00.000Z',
      originalCrs: 'EPSG:31984 → EPSG:4326',
      serviceType: 'arcgis-rest',
    },
  };

  const pmvAmenity: Feature<Point> = {
    type: 'Feature',
    properties: {nomeUnidade: 'EMEF Teste', areaAtuacao: 'Educação'},
    geometry: {type: 'Point', coordinates: [-40.313, -20.315]},
  };
  const osmDupAmenity: Feature<Point> = {
    type: 'Feature',
    properties: {name: 'EMEF Teste', amenity: 'school'},
    geometry: {type: 'Point', coordinates: [-40.31305, -20.31502]},
  };
  const osmUniqueAmenity: Feature<Point> = {
    type: 'Feature',
    properties: {name: 'UBS Centro', amenity: 'clinic'},
    geometry: {type: 'Point', coordinates: [-40.3125, -20.3145]},
  };

  const pmvAmLayer: GeoLayer = {
    ...makeTestLayer('layer-pmv-am', 'Equipamentos Públicos (PMV)', [pmvAmenity]),
    metadata: {
      sourceName: 'Prefeitura de Vitória — DadosAbertos (ID 0)',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-06-01T12:00:00.000Z',
      originalCrs: 'EPSG:31984 → EPSG:4326',
      serviceType: 'arcgis-rest',
    },
  };
  const osmAmLayer: GeoLayer = {
    ...makeTestLayer('layer-osm-am', 'Equipamentos e Transporte (OSM)', [osmDupAmenity, osmUniqueAmenity]),
    metadata: {
      sourceName: 'OpenStreetMap via Overpass API',
      sourceOrigin: 'osm',
      loadedAt: '2026-06-01T12:00:00.000Z',
      originalCrs: 'EPSG:4326',
      serviceType: 'osm-overpass',
    },
  };

  const allLayers = [pmvBldgsLayer, osmBldgsLayer, pmvLotesLayer, pmvAmLayer, osmAmLayer];

  // Padrão: PMV prioritária para edificações (não soma 1 + 2 = 3!), PMV+OSM sem duplicar para equipamentos (1 + 1 único = 2!)
  const resPmvFirst = analyzeStudyArea(study, allLayers, 'EPSG:4326', DEFAULT_SOURCE_PRIORITIES);
  assert.equal(resPmvFirst.buildings.count, 1);
  assert.equal(resPmvFirst.parcels.status, 'ok');
  assert.equal(resPmvFirst.parcels.count, 1);
  assert.equal(resPmvFirst.amenities.totalCount, 2);
  assert.equal(resPmvFirst.bySource.length, 2);

  const pmvSum = resPmvFirst.bySource.find((s) => s.sourceOrigin === 'vitoria-pmv');
  const osmSum = resPmvFirst.bySource.find((s) => s.sourceOrigin === 'osm');
  assert.equal(pmvSum?.buildingsCount, 1);
  assert.equal(osmSum?.buildingsCount, 2);

  // Trocar prioridade de edificações para OSM prioritário -> consolidado passa a 2 edificações
  const resOsmFirst = analyzeStudyArea(study, allLayers, 'EPSG:4326', {
    ...DEFAULT_SOURCE_PRIORITIES,
    buildings: 'osm-first',
  });
  assert.equal(resOsmFirst.buildings.count, 2);
});

test('extractStudyCircleInfo extrai centro e raio e evaluateLoadedDataCoverage distingue cobertura suficiente vs insuficiente', () => {
  const center: [number, number] = [-40.315, -20.317];
  const initialCircle = createCirclePolygon(center, 300, 64, '2026-06-01T10:00:00.000Z');
  const info = extractStudyCircleInfo(initialCircle);
  assert.ok(info);
  assert.equal(info.radiusMeters, 300);
  assert.deepEqual(info.center, center);

  const initialBbox = turf.bbox(initialCircle) as [number, number, number, number];
  const pmvLayer: GeoLayer = {
    ...makeTestLayer('mun-lotes', 'Lotes', []),
    metadata: {
      sourceName: 'PMV',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-06-01T10:01:00.000Z',
      originalCrs: 'EPSG:4326',
      queriedBbox: initialBbox,
    },
  };

  // Reduzir o raio para 150 m mantendo o mesmo centro -> dados existentes cobrem integralmente
  const smallerCircle = createCirclePolygon(info.center, 150, 64, '2026-06-01T10:00:00.000Z');
  const covSmaller = evaluateLoadedDataCoverage(smallerCircle, [pmvLayer]);
  assert.equal(covSmaller.status, 'sufficient');
  assert.deepEqual(covSmaller.coveredLayerNames, ['Lotes']);

  // Aumentar o raio para 1500 m -> excede a extensão consultada anteriormente
  const largerCircle = createCirclePolygon(info.center, 1500, 64, '2026-06-01T10:00:00.000Z');
  const covLarger = evaluateLoadedDataCoverage(largerCircle, [pmvLayer]);
  assert.equal(covLarger.status, 'partial');
  assert.deepEqual(covLarger.uncoveredLayerNames, ['Lotes']);

  // Deslocar a área para outra região de Vitória -> fora da extensão consultada
  const distantCircle = createCirclePolygon([-40.29, -20.28], 200, 64);
  const covDistant = evaluateLoadedDataCoverage(distantCircle, [pmvLayer]);
  assert.equal(covDistant.status, 'outside');
});
