import assert from 'node:assert/strict';
import test from 'node:test';
import type {Feature, FeatureCollection, Polygon} from 'geojson';
import {
  createInitialLayers,
  DEFAULT_LAYER_STYLE,
  DEFAULT_SOURCE_PRIORITIES,
  VITORIA_MUNICIPAL_LAYER_SLOTS,
} from '../../constants/basemaps';
import {
  fetchArcGisLayerMetadata,
  MUNICIPAL_SLOT_SERVICE_MAP,
  queryArcGisLayerWithPagination,
} from '../../services/vitoriaArcgis';
import type {GeoLayer} from '../../types/geoarch';
import {wgs84ToSirgasUtm24S} from '../../utils/crs';
import {buildCategorizedRulesFromArcGis} from '../../utils/geoprocessing';
import {
  analyzeStudyArea,
  inspectFeatureZoningIntersection,
} from '../../utils/spatialAnalysis';

const originalFetch = globalThis.fetch;

function makeJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function makeRectWgs84(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  properties: Record<string, unknown> = {},
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

function toUtmRing(ring: number[][]): number[][] {
  return ring.map(([lng, lat]) => {
    const utm = wgs84ToSirgasUtm24S(lng, lat);
    return [utm.easting, utm.northing];
  });
}

test('Catálogo Estrutura Municipal possui 15 camadas, inclui Zoneamento PDU 2018 (HubGeoweb 58), sem Áreas verdes e mantém Unidades de conservação', () => {
  assert.equal(VITORIA_MUNICIPAL_LAYER_SLOTS.length, 15);
  assert.equal(
    VITORIA_MUNICIPAL_LAYER_SLOTS.some((s) => s.id === 'mun-areas-verdes'),
    false,
  );
  assert.ok(VITORIA_MUNICIPAL_LAYER_SLOTS.some((s) => s.id === 'mun-ucs'));
  const zoningSlot = VITORIA_MUNICIPAL_LAYER_SLOTS.find((s) => s.id === 'mun-zoneamento');
  assert.ok(zoningSlot);
  assert.equal(zoningSlot.name, 'Zoneamento Urbanístico — PDU 2018');

  const mapping = MUNICIPAL_SLOT_SERVICE_MAP['mun-zoneamento'];
  assert.ok(mapping);
  assert.equal(mapping.serviceId, 'HubGeoweb');
  assert.equal(mapping.layerId, 58);

  const initialLayers = createInitialLayers();
  const initialZoning = initialLayers.find((l) => l.id === 'mun-zoneamento');
  assert.ok(initialZoning);
  assert.equal(initialZoning.isConnected, false);
  assert.equal(initialZoning.visible, false);

  const ucMapping = MUNICIPAL_SLOT_SERVICE_MAP['mun-ucs'];
  assert.ok(ucMapping);
  assert.equal(ucMapping.serviceId, 'HubGeoweb');
  assert.equal(ucMapping.layerId, 38);
});

test('ArcGIS REST ID 58: lê drawingInfo.renderer, paginação completa, reprojeção EPSG:31984 -> EPSG:4326 e reparo de anel aberto', async () => {
  try {
    const poly1Wgs = makeRectWgs84(-40.318, -20.318, -40.316, -20.316);
    const poly2Wgs = makeRectWgs84(-40.316, -20.318, -40.314, -20.316);
    const utmRing1Unclosed = toUtmRing(poly1Wgs.geometry.coordinates[0]).slice(0, 4);
    const utmRing2 = toUtmRing(poly2Wgs.geometry.coordinates[0]);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/HubGeoweb/MapServer/58?')) {
        return makeJsonResponse({
          id: 58,
          name: 'Zoneamento urbanístico - PDU 2018',
          description: 'Lei nº 6.705/2006',
          geometryType: 'esriGeometryPolygon',
          maxRecordCount: 2000,
          supportedQueryFormats: 'JSON, geoJSON',
          advancedQueryCapabilities: {supportsPagination: true},
          extent: {spatialReference: {wkid: 31984}},
          drawingInfo: {
            renderer: {
              type: 'uniqueValue',
              field1: 'sigla',
              uniqueValueInfos: [
                {
                  value: 'ZOC 1',
                  label: 'ZOC 1',
                  symbol: {color: [245, 158, 11, 200], outline: {color: [15, 23, 42, 255], width: 1.5}},
                },
                {
                  value: 'ZPA 1',
                  label: 'ZPA 1',
                  symbol: {color: [22, 163, 74, 200], outline: {color: [15, 23, 42, 255], width: 1.5}},
                },
              ],
            },
          },
        });
      }
      if (url.includes('returnCountOnly=true')) {
        return makeJsonResponse({count: 2});
      }
      if (url.includes('resultOffset=0')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 1,
                sigla: 'ZOC 1',
                nome: 'Zona de Ocupação Controlada 1',
                ano: 2018,
                ZEIU: 'Não',
                IDZona: 10,
                linkTabela: 'https://gis.vitoria.es.gov.br/zoc1',
              },
              geometry: {type: 'Polygon', coordinates: [utmRing1Unclosed]},
            },
          ],
        });
      }
      return makeJsonResponse({
        type: 'FeatureCollection',
        exceededTransferLimit: false,
        features: [
          {
            type: 'Feature',
            properties: {
              OBJECTID: 2,
              sigla: 'ZPA 1',
              nome: 'Zona de Proteção Ambiental 1',
              ano: 2018,
              ZEIU: 'Não',
              IDZona: 20,
              linkTabela: 'https://gis.vitoria.es.gov.br/zpa1',
            },
            geometry: {type: 'Polygon', coordinates: [utmRing2]},
          },
        ],
      });
    }) as typeof fetch;

    const meta = await fetchArcGisLayerMetadata(
      'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/HubGeoweb/MapServer',
      58,
      'HubGeoweb',
    );
    assert.equal(meta.maxRecordCount, 2000);
    assert.equal(meta.renderer?.type, 'uniqueValue');
    assert.equal(meta.renderer?.field, 'sigla');
    assert.equal(meta.renderer?.rules.length, 2);

    const studyFeature = makeRectWgs84(-40.320, -20.320, -40.312, -20.312);
    const result = await queryArcGisLayerWithPagination({
      serviceUrl: 'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/HubGeoweb/MapServer',
      serviceId: 'HubGeoweb',
      layerId: 58,
      bbox: [-40.320, -20.320, -40.312, -20.312],
      studyFeature,
    });

    assert.equal(result.pagesFetched, 2);
    assert.equal(result.reprojectedFromCrs, 'EPSG:31984');
    assert.equal(result.data.features.length, 2);
    const firstRing = (result.data.features[0].geometry as Polygon).coordinates[0];
    assert.deepEqual(firstRing[0], firstRing[firstRing.length - 1]);

    const rules = buildCategorizedRulesFromArcGis(result.data, 'sigla', meta.renderer, 'nome');
    assert.equal(rules.length, 2);
    assert.notEqual(rules[0].color, rules[1].color);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Análise de Zoneamento na Área de Estudo detecta sobreposições sem dupla contagem, área sem cobertura e preserva múltiplas zonas por lote sem FAR', () => {
  const studyArea = makeRectWgs84(-40.318, -20.318, -40.314, -20.314);
  // ZOC 1 cobre metade oeste (-40.318..-40.3155); ZPA 1 sobrepõe faixa (-40.3165..-40.315); leste (-40.315..-40.314) fica sem cobertura!
  const z1 = makeRectWgs84(-40.318, -20.318, -40.3155, -20.314, {
    OBJECTID: 1,
    sigla: 'ZOC 1',
    nome: 'Zona de Ocupação Controlada 1',
    ano: 2018,
    ZEIU: 'Não',
    IDZona: 1,
    linkTabela: 'https://gis.vitoria.es.gov.br/zoc1',
  });
  const z2 = makeRectWgs84(-40.3165, -20.318, -40.315, -20.314, {
    OBJECTID: 2,
    sigla: 'ZPA 1',
    nome: 'Zona de Proteção Ambiental 1',
    ano: 2006,
    ZEIU: 'Sim',
    IDZona: 2,
    linkTabela: 'https://gis.vitoria.es.gov.br/zpa1',
  });

  // Lote A cruza ZOC 1 e ZPA 1 (-40.317..-40.3152)
  const lotMulti = makeRectWgs84(-40.317, -20.317, -40.3152, -20.3155, {
    OBJECTID: 101,
    inscricao: '0101001',
  });
  // Lote B apenas em ZOC 1 (-40.3178..-40.3172)
  const lotSingle = makeRectWgs84(-40.3178, -20.317, -40.3172, -20.316, {
    OBJECTID: 102,
    inscricao: '0101002',
  });

  const zoningLayer: GeoLayer = {
    id: 'mun-zoneamento',
    name: 'Zoneamento Urbanístico — PDU 2018',
    kind: 'municipal-slot',
    groupId: 'grp-municipal',
    visible: true,
    isConnected: true,
    data: {type: 'FeatureCollection', features: [z1, z2]} as FeatureCollection,
    style: {
      ...DEFAULT_LAYER_STYLE,
      symbologyMode: 'categorized',
      classificationField: 'sigla',
      categoryRules: [
        {value: 'ZOC 1', label: 'ZOC 1', color: '#f59e0b'},
        {value: 'ZPA 1', label: 'ZPA 1', color: '#16a34a'},
      ],
    },
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Prefeitura de Vitória — HubGeoweb (ID 58)',
      sourceOrigin: 'vitoria-pmv',
      serviceId: 'HubGeoweb',
      arcgisLayerId: 58,
      loadedAt: '2026-01-01T00:00:00.000Z',
      originalCrs: 'EPSG:31984 → EPSG:4326',
    },
  };

  const parcelsLayer: GeoLayer = {
    id: 'mun-lotes',
    name: 'Lotes',
    kind: 'municipal-slot',
    groupId: 'grp-municipal',
    visible: true,
    isConnected: true,
    data: {type: 'FeatureCollection', features: [lotMulti, lotSingle]} as FeatureCollection,
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Prefeitura de Vitória — DadosAbertos (ID 19)',
      sourceOrigin: 'vitoria-pmv',
      serviceId: 'DadosAbertos',
      arcgisLayerId: 19,
      loadedAt: '2026-01-01T00:00:00.000Z',
      originalCrs: 'EPSG:31984 → EPSG:4326',
    },
  };

  const analysis = analyzeStudyArea(
    studyArea,
    [zoningLayer, parcelsLayer],
    'EPSG:4326',
    DEFAULT_SOURCE_PRIORITIES,
  );

  assert.ok(analysis.zoning);
  assert.equal(analysis.zoning.status, 'ok');
  assert.equal(analysis.zoning.distinctZonesCount, 2);
  assert.equal(analysis.zoning.hasOverlaps, true);
  assert.ok(analysis.zoning.overlapPairCount >= 1);
  assert.ok(analysis.zoning.overlapAreaM2 > 1000);
  // Cobertura por união não deve ultrapassar a área de estudo nem somar sobreposição duas vezes
  assert.ok(analysis.zoning.coveredAreaM2 < analysis.territorialSummary.areaM2 * 0.85);
  assert.ok(analysis.zoning.uncoveredAreaM2 > analysis.territorialSummary.areaM2 * 0.15);
  assert.deepEqual(analysis.zoning.yearsDetected, ['2006', '2018']);
  assert.match(analysis.zoning.serviceDescriptionNote, /Lei nº 6\.705\/2006/i);

  assert.ok(analysis.parcelZoning);
  assert.equal(analysis.parcelZoning.status, 'ok');
  assert.equal(analysis.parcelZoning.totalLotsEvaluated, 2);
  assert.equal(analysis.parcelZoning.lotsWithMultipleZonesCount, 1);
  assert.equal(analysis.parcelZoning.lotsWithSingleZoneCount, 1);

  const multiLotResult = analysis.parcelZoning.multiZoneLots[0];
  assert.equal(multiLotResult.inscricao, '0101001');
  assert.equal(multiLotResult.zones.length, 2);
  assert.deepEqual(
    multiLotResult.zones.map((z) => z.sigla).sort(),
    ['ZOC 1', 'ZPA 1'],
  );
  assert.ok(multiLotResult.zones[0].areaM2 > 0);
  assert.ok(multiLotResult.zones[1].areaM2 > 0);
  assert.match(analysis.parcelZoning.note, /sem calcular coeficiente de aproveitamento/i);

  // Inspeção direta de um lote individual também preserva múltiplas zonas
  const singleInspect = inspectFeatureZoningIntersection(lotMulti, [zoningLayer, parcelsLayer]);
  assert.ok(singleInspect);
  assert.equal(singleInspect.hasMultipleZones, true);
  assert.equal(singleInspect.zones.length, 2);
});
