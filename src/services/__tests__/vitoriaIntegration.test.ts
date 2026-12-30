import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import {
  DEFAULT_LAYER_STYLE,
  DEFAULT_SOURCE_PRIORITIES,
  VITORIA_OFFICIAL_SERVICES,
} from '../../constants/basemaps';
import type {GeoLayer} from '../../types/geoarch';
import {analyzeStudyArea, createCirclePolygon} from '../../utils/spatialAnalysis';
import {fetchOsmCategoryInBbox} from '../openData';
import {
  discoverArcGisService,
  fetchArcGisLayerMetadata,
  queryArcGisLayerWithPagination,
} from '../vitoriaArcgis';

function makeLayer(
  id: string,
  name: string,
  data: GeoLayer['data'],
  origin: 'vitoria-pmv' | 'osm',
): GeoLayer {
  return {
    id,
    name,
    kind: 'vector',
    groupId: origin === 'vitoria-pmv' ? 'grp-pmv' : 'grp-osm',
    visible: true,
    isConnected: true,
    data,
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: origin === 'vitoria-pmv' ? 'Prefeitura de Vitória (Oficial)' : 'OpenStreetMap (Overpass)',
      sourceOrigin: origin,
      loadedAt: new Date().toISOString(),
      originalCrs: origin === 'vitoria-pmv' ? 'EPSG:31984 → EPSG:4326' : 'EPSG:4326',
      serviceType: origin === 'vitoria-pmv' ? 'arcgis-rest' : 'osm-overpass',
    },
  };
}

test('Integração ao vivo PMV Vitória: descoberta de serviços, metadados, pontos, polígonos, paginação e análise em círculo de 500m', async () => {
  // 1. Descoberta automática dos dois serviços oficiais
  const [daSvc, hubSvc] = await Promise.all([
    discoverArcGisService('DadosAbertos', VITORIA_OFFICIAL_SERVICES.DadosAbertos.url),
    discoverArcGisService('HubGeoweb', VITORIA_OFFICIAL_SERVICES.HubGeoweb.url),
  ]);

  assert.equal(daSvc.status, 'ready', `DadosAbertos falhou: ${daSvc.errorMessage}`);
  assert.equal(hubSvc.status, 'ready', `HubGeoweb falhou: ${hubSvc.errorMessage}`);
  assert.ok(daSvc.layers.length >= 20, `Esperado >= 20 camadas em DadosAbertos, obtido ${daSvc.layers.length}`);
  assert.ok(hubSvc.layers.length >= 50, `Esperado >= 50 camadas em HubGeoweb, obtido ${hubSvc.layers.length}`);

  // 2. Validação explícita de metadados por camada antes da consulta
  const eqMeta = await fetchArcGisLayerMetadata(VITORIA_OFFICIAL_SERVICES.DadosAbertos.url, 0, 'DadosAbertos');
  assert.equal(eqMeta.geometryType, 'esriGeometryPoint');
  assert.equal(eqMeta.supportsGeoJson, true);

  // 3. Círculo de 500m no centro de Vitória (-40.3128, -20.3155)
  const circle500m = createCirclePolygon([-40.3128, -20.3155], 500, 48);
  const circleBbox = turf.bbox(circle500m) as [number, number, number, number];

  // Consultar camadas de pontos (Equipamentos ID 0, Árvores ID 4) e polígonos (Edificações ID 20, Lotes ID 19, Zoneamento ID 58)
  const [eqRes, treesRes, bldgRes, lotesRes, zonRes] = await Promise.all([
    queryArcGisLayerWithPagination({
      serviceUrl: VITORIA_OFFICIAL_SERVICES.DadosAbertos.url,
      serviceId: 'DadosAbertos',
      layerId: 0,
      bbox: circleBbox,
      studyFeature: circle500m,
    }),
    queryArcGisLayerWithPagination({
      serviceUrl: VITORIA_OFFICIAL_SERVICES.HubGeoweb.url,
      serviceId: 'HubGeoweb',
      layerId: 4,
      bbox: circleBbox,
      studyFeature: circle500m,
    }),
    queryArcGisLayerWithPagination({
      serviceUrl: VITORIA_OFFICIAL_SERVICES.DadosAbertos.url,
      serviceId: 'DadosAbertos',
      layerId: 20,
      bbox: circleBbox,
      studyFeature: circle500m,
    }),
    queryArcGisLayerWithPagination({
      serviceUrl: VITORIA_OFFICIAL_SERVICES.DadosAbertos.url,
      serviceId: 'DadosAbertos',
      layerId: 19,
      bbox: circleBbox,
      studyFeature: circle500m,
    }),
    queryArcGisLayerWithPagination({
      serviceUrl: VITORIA_OFFICIAL_SERVICES.HubGeoweb.url,
      serviceId: 'HubGeoweb',
      layerId: 58,
      bbox: circleBbox,
      studyFeature: circle500m,
    }),
  ]);

  assert.ok(bldgRes.clippedCount > 0, 'Deveria retornar edificações reais PMV no círculo de 500m');
  assert.ok(lotesRes.clippedCount > 0, 'Deveria retornar lotes reais PMV no círculo de 500m');
  assert.ok(zonRes.clippedCount > 0, 'Deveria retornar zoneamento PMV no círculo de 500m');

  // Garantir que nenhuma coordenada retornada permaneceu em UTM metros (>180)
  for (const feat of bldgRes.data.features.slice(0, 10)) {
    const [xmin, ymin, xmax, ymax] = turf.bbox(feat);
    assert.ok(xmin >= -41 && xmax <= -40 && ymin >= -21 && ymax <= -20, 'Coordenada fora de Vitória WGS84');
  }

  // 4. Teste real de paginação (> 1000 feições) em janela ampliada de Edificações (maxRecordCount = 1000)
  const bigCircle = createCirclePolygon([-40.3128, -20.3155], 1200, 32);
  const bigBbox = turf.bbox(bigCircle) as [number, number, number, number];
  const pagedRes = await queryArcGisLayerWithPagination({
    serviceUrl: VITORIA_OFFICIAL_SERVICES.DadosAbertos.url,
    serviceId: 'DadosAbertos',
    layerId: 20,
    bbox: bigBbox,
    studyFeature: null,
    maxFeaturesSafetyCap: 2500,
  });
  assert.ok(
    pagedRes.pagesFetched >= 2 && pagedRes.rawFetchedCount > 1000,
    `Paginação esperada >=2 páginas e >1000 feições; obtido pages=${pagedRes.pagesFetched}, count=${pagedRes.rawFetchedCount}`,
  );

  // 5. Consulta simultânea ao OpenStreetMap na mesma área de 500m + cálculo consolidado multi-fonte
  let osmRoadsLayer: GeoLayer | null = null;
  let osmBldgsLayer: GeoLayer | null = null;
  try {
    const [osmRoads, osmBldgs] = await Promise.all([
      fetchOsmCategoryInBbox(circleBbox, 'roads'),
      fetchOsmCategoryInBbox(circleBbox, 'buildings'),
    ]);
    osmRoadsLayer = makeLayer('osm-roads', 'Sistema Viário (OSM)', osmRoads, 'osm');
    osmBldgsLayer = makeLayer('osm-bldgs', 'Edificações (OSM)', osmBldgs, 'osm');
  } catch (err) {
    console.warn('Overpass indisponível temporariamente no teste ao vivo:', err);
  }

  const layers: GeoLayer[] = [
    makeLayer('pmv-bldgs', 'Edificações (PMV)', bldgRes.data, 'vitoria-pmv'),
    makeLayer('pmv-lotes', 'Lotes (PMV)', lotesRes.data, 'vitoria-pmv'),
    makeLayer('pmv-eq', 'Equipamentos Públicos (PMV)', eqRes.data, 'vitoria-pmv'),
    makeLayer('pmv-trees', 'Árvores (PMV)', treesRes.data, 'vitoria-pmv'),
    makeLayer('pmv-zon', 'Zoneamento Urbanístico (PMV)', zonRes.data, 'vitoria-pmv'),
    ...(osmRoadsLayer ? [osmRoadsLayer] : []),
    ...(osmBldgsLayer ? [osmBldgsLayer] : []),
  ];

  const analysis = analyzeStudyArea(circle500m, layers, 'EPSG:4326', DEFAULT_SOURCE_PRIORITIES);
  assert.equal(analysis.buildings.status, 'ok');
  assert.equal(analysis.parcels.status, 'ok');
  assert.equal(analysis.landUse.status, 'ok');
  assert.ok(analysis.bySource.length >= 1);

  console.log('RESUMO TESTE AO VIVO 500m:', {
    dadosAbertosCamadas: daSvc.layers.length,
    hubGeowebCamadas: hubSvc.layers.length,
    edificacoesPmv500m: bldgRes.clippedCount,
    lotesPmv500m: lotesRes.clippedCount,
    equipamentosPmv500m: eqRes.clippedCount,
    arvoresPmv500m: treesRes.clippedCount,
    zoneamentoPmv500m: zonRes.clippedCount,
    paginacaoTeste: {pages: pagedRes.pagesFetched, rawCount: pagedRes.rawFetchedCount},
    taxaOcupacaoConsolidadaPct: analysis.buildings.occupancyPercent,
    fontesAnalisadas: analysis.bySource.map((s) => ({
      fonte: s.sourceLabel,
      edificacoes: s.buildingsCount,
      lotes: s.parcelsCount,
      viasKm: Number((s.roadLengthM / 1000).toFixed(2)),
    })),
  });
});
