import assert from 'node:assert/strict';
import test, {beforeEach} from 'node:test';
import type {FeatureCollection, Polygon} from 'geojson';
import {DEFAULT_LAYER_STYLE} from '../../constants/basemaps';
import type {GeoLayer} from '../../types/geoarch';
import {buildIsochroneGeoJsonPayload} from '../exporters';
import {
  analyzeLayersInsideIsochrones,
  buildIsochroneGeoLayer,
  buildValhallaIsochronePayload,
  checkValhallaAvailability,
  clearValhallaCache,
  fetchWalkingIsochrones,
  FOSSGIS_PUBLIC_VALHALLA_URL,
  getIsochroneCacheSize,
  resetValhallaRateLimitState,
  resolveValhallaConfig,
  ValhallaServiceError,
} from '../valhalla';

function makeContourPolygon(
  contour: 5 | 10 | 15,
  halfSpanDeg: number,
  center: [number, number] = [-40.3128, -20.3155],
) {
  const [lon, lat] = center;
  return {
    type: 'Feature' as const,
    properties: {contour, metric: 'time'},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [lon - halfSpanDeg, lat - halfSpanDeg],
          [lon + halfSpanDeg, lat - halfSpanDeg],
          [lon + halfSpanDeg, lat + halfSpanDeg],
          [lon - halfSpanDeg, lat + halfSpanDeg],
          [lon - halfSpanDeg, lat - halfSpanDeg],
        ],
      ],
    },
  };
}

function makeMockValhallaFc(speedKmh: 4.8 | 3.0): FeatureCollection<Polygon> {
  const scale = speedKmh === 4.8 ? 1 : 0.625;
  return {
    type: 'FeatureCollection',
    features: [
      makeContourPolygon(15, 0.009 * scale),
      makeContourPolygon(10, 0.006 * scale),
      makeContourPolygon(5, 0.003 * scale),
    ],
  };
}

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json', ...headers},
  });
}

beforeEach(() => {
  clearValhallaCache();
  resetValhallaRateLimitState();
});

test('resolveValhallaConfig alterna entre Ambiente 1 (FOSSGIS) e Ambiente 2 (PMV) sem fallback silencioso', () => {
  const devCfg = resolveValhallaConfig({VITE_VALHALLA_ENV: 'development'});
  assert.equal(devCfg.environment, 'development');
  assert.equal(devCfg.endpointUrl, FOSSGIS_PUBLIC_VALHALLA_URL);
  assert.equal(devCfg.configValid, true);

  const prodMissing = resolveValhallaConfig({
    VITE_VALHALLA_ENV: 'production',
    VITE_VALHALLA_URL: '',
  });
  assert.equal(prodMissing.environment, 'production');
  assert.equal(prodMissing.configValid, false);
  assert.equal(prodMissing.endpointUrl, '');
  assert.match(prodMissing.configError ?? '', /fallback automático.*bloqueado/i);

  const prodInvalidCreds = resolveValhallaConfig({
    VITE_VALHALLA_ENV: 'production',
    VITE_VALHALLA_URL: 'https://user:secret@valhalla.vitoria.es.gov.br',
  });
  assert.equal(prodInvalidCreds.configValid, false);
  assert.match(prodInvalidCreds.configError ?? '', /Credenciais embutidas/i);

  const prodValid = resolveValhallaConfig({
    VITE_VALHALLA_ENV: 'production',
    VITE_VALHALLA_URL: 'https://valhalla.vitoria.es.gov.br/',
  });
  assert.equal(prodValid.environment, 'production');
  assert.equal(prodValid.configValid, true);
  assert.equal(prodValid.endpointUrl, 'https://valhalla.vitoria.es.gov.br');
  assert.equal(prodValid.allowPublicFallback, false);

  const prodExplicitFallback = resolveValhallaConfig({
    VITE_VALHALLA_ENV: 'production',
    VITE_VALHALLA_URL: '',
    VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK: 'true',
  });
  assert.equal(prodExplicitFallback.configValid, true);
  assert.equal(prodExplicitFallback.endpointUrl, FOSSGIS_PUBLIC_VALHALLA_URL);
  assert.equal(prodExplicitFallback.allowPublicFallback, true);
});

test('fetchWalkingIsochrones envia payload oficial Valhalla, diferencia velocidades (4.8 vs 3.0) e utiliza cache em memória', async () => {
  const capturedCalls: Array<{url: string; headers: HeadersInit | undefined; payload: Record<string, unknown>}> = [];
  let nowCursor = 1_700_000_000_000;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    capturedCalls.push({url, headers: init?.headers, payload});
    const speed = ((payload.costing_options as {pedestrian?: {walking_speed?: number}})?.pedestrian
      ?.walking_speed ?? 4.8) as 4.8 | 3.0;
    return jsonRes(makeMockValhallaFc(speed));
  }) as typeof fetch;

  const devCfg = resolveValhallaConfig({VITE_VALHALLA_ENV: 'development', VITE_VALHALLA_CLIENT_ID: 'geovix-test'});

  const resFast = await fetchWalkingIsochrones(
    {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8},
    {config: devCfg, fetchFn: mockFetch, nowFn: () => nowCursor, minIntervalMs: 0},
  );

  assert.equal(resFast.cached, false);
  assert.equal(resFast.walkingSpeedKmh, 4.8);
  assert.equal(resFast.bands.length, 3);
  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].url, `${FOSSGIS_PUBLIC_VALHALLA_URL}/isochrone`);
  assert.deepEqual(
    capturedCalls[0].payload,
    buildValhallaIsochronePayload({origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8}),
  );

  // Segunda chamada idêntica deve responder do cache sem ir à rede
  nowCursor += 200;
  const resFastCached = await fetchWalkingIsochrones(
    {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8},
    {config: devCfg, fetchFn: mockFetch, nowFn: () => nowCursor, minIntervalMs: 0},
  );
  assert.equal(resFastCached.cached, true);
  assert.equal(capturedCalls.length, 1);
  assert.equal(getIsochroneCacheSize(), 1);

  // Chamada para 3.0 km/h deve gerar chave de cache separada e nova requisição
  nowCursor += 1500;
  const resSlow = await fetchWalkingIsochrones(
    {origin: [-40.3128, -20.3155], walkingSpeedKmh: 3.0},
    {config: devCfg, fetchFn: mockFetch, nowFn: () => nowCursor, minIntervalMs: 0},
  );
  assert.equal(resSlow.cached, false);
  assert.equal(resSlow.walkingSpeedKmh, 3.0);
  assert.equal(capturedCalls.length, 2);
  assert.equal(getIsochroneCacheSize(), 2);

  // Área a 4,8 km/h deve ser estritamente maior que a 3,0 km/h em todas as bandas
  for (let i = 0; i < 3; i += 1) {
    assert.ok(
      resFast.bands[i].areaM2 > resSlow.bands[i].areaM2,
      `Banda ${resFast.bands[i].contourMinutes} min deveria ter área maior a 4,8 km/h`,
    );
  }
});

test('fetchWalkingIsochrones respeita HTTP 429 (cooldown) e bloqueia fallback automático em produção quando servidor PMV falha', async () => {
  let nowCursor = 1_700_000_050_000;
  let fetchCount = 0;

  const rateLimitedFetch = (async () => {
    fetchCount += 1;
    return jsonRes({error: 'Rate limit exceeded'}, 429, {'Retry-After': '45'});
  }) as typeof fetch;

  const devCfg = resolveValhallaConfig({VITE_VALHALLA_ENV: 'development'});

  await assert.rejects(
    () =>
      fetchWalkingIsochrones(
        {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8},
        {config: devCfg, fetchFn: rateLimitedFetch, nowFn: () => nowCursor, minIntervalMs: 0},
      ),
    (err: unknown) => err instanceof ValhallaServiceError && err.code === 'RATE_LIMITED' && err.retryAfterSeconds === 45,
  );
  assert.equal(fetchCount, 1);

  // Chamada imediata dentro do cooldown de 45s deve falhar localmente sem sequer chamar fetch
  nowCursor += 5_000;
  await assert.rejects(
    () =>
      fetchWalkingIsochrones(
        {origin: [-40.315, -20.318], walkingSpeedKmh: 3.0},
        {config: devCfg, fetchFn: rateLimitedFetch, nowFn: () => nowCursor, minIntervalMs: 0},
      ),
    (err: unknown) => err instanceof ValhallaServiceError && err.code === 'RATE_LIMITED',
  );
  assert.equal(fetchCount, 1);

  // Em produção institucional sem fallback autorizado, erro 503 no servidor PMV NÃO cai no servidor FOSSGIS
  const visitedUrls: string[] = [];
  const prodFailingFetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    visitedUrls.push(url);
    if (url.includes('valhalla.vitoria.es.gov.br')) {
      return jsonRes({error: 'Service unavailable'}, 503);
    }
    return jsonRes(makeMockValhallaFc(4.8));
  }) as typeof fetch;

  const prodStrict = resolveValhallaConfig({
    VITE_VALHALLA_ENV: 'production',
    VITE_VALHALLA_URL: 'https://valhalla.vitoria.es.gov.br',
    VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK: 'false',
  });

  await assert.rejects(
    () =>
      fetchWalkingIsochrones(
        {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8},
        {config: prodStrict, fetchFn: prodFailingFetch, nowFn: () => nowCursor},
      ),
    (err: unknown) => err instanceof ValhallaServiceError && err.code === 'HTTP_ERROR',
  );
  assert.deepEqual(visitedUrls, ['https://valhalla.vitoria.es.gov.br/isochrone']);

  // Com fallback explicitamente autorizado, recorre ao FOSSGIS e registra fallbackUsed=true
  resetValhallaRateLimitState();
  visitedUrls.length = 0;
  const prodWithFallback = resolveValhallaConfig({
    VITE_VALHALLA_ENV: 'production',
    VITE_VALHALLA_URL: 'https://valhalla.vitoria.es.gov.br',
    VITE_VALHALLA_ALLOW_PUBLIC_FALLBACK: 'true',
  });
  const fallbackRes = await fetchWalkingIsochrones(
    {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8},
    {config: prodWithFallback, fetchFn: prodFailingFetch, nowFn: () => nowCursor, minIntervalMs: 0},
  );
  assert.equal(fallbackRes.fallbackUsed, true);
  assert.equal(fallbackRes.endpointUrl, FOSSGIS_PUBLIC_VALHALLA_URL);
  assert.equal(visitedUrls.length, 2);
});

test('fetchWalkingIsochrones suporta cancelamento via AbortSignal e checkValhallaAvailability valida /status', async () => {
  const devCfg = resolveValhallaConfig({VITE_VALHALLA_ENV: 'development'});

  const controller = new AbortController();
  const slowFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    })) as typeof fetch;

  const pending = fetchWalkingIsochrones(
    {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8},
    {config: devCfg, fetchFn: slowFetch, signal: controller.signal, minIntervalMs: 0},
  );
  controller.abort();

  await assert.rejects(
    () => pending,
    (err: unknown) => err instanceof ValhallaServiceError && err.code === 'CANCELLED',
  );

  const statusFetch = (async () =>
    jsonRes({
      version: '3.9.3-abbd278',
      tileset_last_modified: 1796328269,
      available_actions: ['locate', 'route', 'isochrone', 'status'],
    })) as typeof fetch;

  const availability = await checkValhallaAvailability(devCfg, {fetchFn: statusFetch});
  assert.equal(availability.ok, true);
  assert.equal(availability.supportsIsochrone, true);
  assert.equal(availability.version, '3.9.3-abbd278');
});

test('analyzeLayersInsideIsochrones, buildIsochroneGeoLayer e exportação GeoJSON cruzam corretamente camadas PMV/OSM', async () => {
  const pmvAmenitiesLayer: GeoLayer = {
    id: 'layer-pmv-dadosabertos-52',
    name: 'Equipamento Urbano (PMV)',
    kind: 'vector',
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {nome: 'UBS Centro'},
          geometry: {type: 'Point', coordinates: [-40.312, -20.315]}, // dentro de 5 min
        },
        {
          type: 'Feature',
          properties: {nome: 'Escola Parque'},
          geometry: {type: 'Point', coordinates: [-40.308, -20.315]}, // dentro de 10 min
        },
        {
          type: 'Feature',
          properties: {nome: 'Fora da zona'},
          geometry: {type: 'Point', coordinates: [-40.39, -20.39]}, // fora
        },
      ],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Prefeitura de Vitória — DadosAbertos',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: '2026-12-08T10:00:00Z',
      originalCrs: 'EPSG:4326',
      serviceType: 'arcgis-rest',
    },
  };

  const devCfg = resolveValhallaConfig({VITE_VALHALLA_ENV: 'development'});
  const result = await fetchWalkingIsochrones(
    {origin: [-40.3128, -20.3155], walkingSpeedKmh: 4.8, layers: [pmvAmenitiesLayer]},
    {
      config: devCfg,
      fetchFn: (async () => jsonRes(makeMockValhallaFc(4.8))) as typeof fetch,
      minIntervalMs: 0,
    },
  );

  assert.equal(result.bands[0].contourMinutes, 5);
  assert.equal(result.bands[0].totalReachedFeatures, 1);
  assert.equal(result.bands[1].contourMinutes, 10);
  assert.equal(result.bands[1].totalReachedFeatures, 2);
  assert.equal(result.bands[2].contourMinutes, 15);
  assert.equal(result.bands[2].totalReachedFeatures, 2);

  // layer-isochrones construída não deve se auto-intersectar se reanalisada
  const isoLayer = buildIsochroneGeoLayer(result);
  const reanalyzed = analyzeLayersInsideIsochrones(result.featureCollection, [
    isoLayer,
    pmvAmenitiesLayer,
  ]);
  assert.equal(reanalyzed[0].layerHits.length, 1);
  assert.equal(reanalyzed[0].layerHits[0].layerId, pmvAmenitiesLayer.id);

  const exported = buildIsochroneGeoJsonPayload(result, 'Vitória Centro');
  assert.equal(exported.valhalla_metadata.walking_speed_kmh, 4.8);
  assert.equal(exported.features.length, 4); // 3 polígonos + 1 ponto de origem
});
