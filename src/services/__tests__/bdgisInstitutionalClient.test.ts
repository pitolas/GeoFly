import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BdgisInstitutionalError,
  buildAuthorizedBdgisEndpointUrl,
  buildBdgisSqlBuildingSourceInfo,
  createBdgisInstitutionalClient,
  createInitialBdgisConnectorState,
  validateAuthorizedBdgisApiOrigin,
} from '../bdgisInstitutionalClient';
import {
  buildPublicPmvBuildingSourceInfo,
  importInstitutionalBuildingsFile,
} from '../urbanCapacityLoader';

const VALID_ORIGIN = 'https://bdgis-api.vitoria.es.gov.br';

function jsonResponse(body: unknown, status = 200, url = `${VALID_ORIGIN}/api/v1/auth/me`): Response {
  const res = new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
  Object.defineProperty(res, 'url', {value: url, configurable: true});
  return res;
}

test('1. Fonte C sem API configurada inicia aguardando configuração institucional', async () => {
  const state = createInitialBdgisConnectorState(null);
  assert.equal(state.status, 'awaiting-institutional-config');
  assert.equal(state.apiOriginConfigured, false);
  assert.equal(state.apiOrigin, null);

  const client = createBdgisInstitutionalClient({apiOrigin: null});
  await assert.rejects(
    () => client.checkAuthStatus(),
    (err: unknown) =>
      err instanceof BdgisInstitutionalError && err.status === 'awaiting-institutional-config',
  );
});

test('2. Fonte C com API indisponível (erro de rede e HTTP 503) retorna unavailable', async () => {
  const networkClient = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(
    () => networkClient.checkAuthStatus(),
    (err: unknown) => err instanceof BdgisInstitutionalError && err.status === 'unavailable',
  );

  const downClient = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async () => jsonResponse({detail: 'Serviço em manutenção'}, 503),
  });
  await assert.rejects(
    () => downClient.checkAuthStatus(),
    (err: unknown) =>
      err instanceof BdgisInstitutionalError &&
      err.status === 'unavailable' &&
      err.httpStatus === 503,
  );
});

test('3. Usuário não autenticado (HTTP 401) retorna unauthenticated', async () => {
  const client = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async () => jsonResponse({detail: 'Sem sessão Windows'}, 401),
  });
  await assert.rejects(
    () => client.checkAuthStatus(),
    (err: unknown) =>
      err instanceof BdgisInstitutionalError &&
      err.status === 'unauthenticated' &&
      err.httpStatus === 401,
  );
});

test('4. Usuário sem permissão (HTTP 403) retorna unauthorized', async () => {
  const client = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async () =>
      jsonResponse({detail: 'Sem permissão'}, 403, `${VALID_ORIGIN}/api/v1/layers`),
  });
  await assert.rejects(
    () => client.listAuthorizedLayers(),
    (err: unknown) =>
      err instanceof BdgisInstitutionalError &&
      err.status === 'unauthorized' &&
      err.httpStatus === 403,
  );
});

test('5. Usuário autorizado (HTTP 200) retorna sessão, modelo de acesso e camadas', async () => {
  let capturedInit: RequestInit | undefined;
  const client = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async (input, init) => {
      capturedInit = init;
      const url = String(input);
      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResponse({
          authenticated: true,
          userIdentity: 'DOMINIO\\servidor.teste',
          displayName: 'Servidor Teste',
          permissions: ['bdgis:buildings:read'],
          accessModel: 'delegated-windows-identity',
          authScheme: 'iis-windows-proxy',
        });
      }
      return jsonResponse(
        {
          layers: [
            {
              id: 'edificacoes-bdgis',
              label: 'Edificações BDGIS',
              geometryType: 'Polygon',
              crs: 'EPSG:4326',
              updatedAt: '2026-01-10T00:00:00Z',
              rowLimit: 500,
              fields: [{name: 'OBJECTID', dataType: 'integer', nullable: false}],
            },
          ],
        },
        200,
        `${VALID_ORIGIN}/api/v1/layers`,
      );
    },
  });

  const session = await client.checkAuthStatus();
  assert.equal(session.authenticated, true);
  assert.equal(session.userIdentity, 'DOMINIO\\servidor.teste');
  assert.deepEqual(session.permissions, ['bdgis:buildings:read']);
  assert.equal(capturedInit?.credentials, 'include');
  assert.equal(capturedInit?.redirect, 'error');

  const layers = await client.listAuthorizedLayers();
  assert.equal(layers.length, 1);
  assert.equal(layers[0].id, 'edificacoes-bdgis');
});

test('6. Consulta espacial por bbox da Área de Estudo envia payload restrito e normaliza GeoJSON', async () => {
  const captured: {body: Record<string, unknown> | null} = {body: null};
  const client = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async (_input, init) => {
      captured.body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse(
        {
          layerId: 'edificacoes-bdgis',
          crs: 'EPSG:4326',
          page: 1,
          pageSize: 100,
          totalEstimate: 1,
          hasMore: false,
          updatedAt: '2026-01-10T00:00:00Z',
          warnings: [],
          featureCollection: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 10,
                  inscricao_lote: '04.02.045.0066',
                  area_construida_total: 420,
                  area_computavel: 350,
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [-40.31, -20.31],
                      [-40.309, -20.31],
                      [-40.309, -20.309],
                      [-40.31, -20.309],
                      [-40.31, -20.31],
                    ],
                  ],
                },
              },
            ],
          },
        },
        200,
        `${VALID_ORIGIN}/api/v1/buildings/query/spatial`,
      );
    },
  });

  const resp = await client.queryBuildingsByStudyArea({
    layerId: 'edificacoes-bdgis',
    bbox: [-40.32, -20.32, -40.3, -20.3],
    page: 1,
    pageSize: 100,
  });

  assert.equal(captured.body?.layerId, 'edificacoes-bdgis');
  assert.deepEqual(captured.body?.bbox, [-40.32, -20.32, -40.3, -20.3]);
  assert.equal(captured.body?.sql, undefined);
  assert.equal(resp.featureCollection.features.length, 1);
});

test('7. Paginação aplica limite máximo de 500 registros por página e preserva hasMore', async () => {
  const captured: {body: Record<string, unknown> | null} = {body: null};
  const client = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async (_input, init) => {
      captured.body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse(
        {
          layerId: 'edificacoes-bdgis',
          crs: 'EPSG:4326',
          page: 2,
          pageSize: 500,
          totalEstimate: 1200,
          hasMore: true,
          updatedAt: null,
          warnings: [],
          featureCollection: {type: 'FeatureCollection', features: []},
        },
        200,
        `${VALID_ORIGIN}/api/v1/buildings/query/spatial`,
      );
    },
  });

  const resp = await client.queryBuildingsByStudyArea({
    layerId: 'edificacoes-bdgis',
    bbox: [-40.32, -20.32, -40.3, -20.3],
    page: 2,
    pageSize: 9999,
  });

  assert.equal(captured.body?.page, 2);
  assert.equal(captured.body?.pageSize, 500);
  assert.equal(resp.hasMore, true);
  assert.equal(resp.totalEstimate, 1200);
});

test('8. Reaproveitamento do mapeamento de campos distingue área construída total de computável', () => {
  const source = buildBdgisSqlBuildingSourceInfo({
    layer: {
      id: 'edificacoes-bdgis',
      label: 'Edificações BDGIS',
      geometryType: 'Polygon',
      crs: 'EPSG:4326',
      updatedAt: '2026-01-10T00:00:00Z',
      rowLimit: 500,
      fields: [
        {name: 'OBJECTID', dataType: 'integer', nullable: false},
        {name: 'inscricao_lote', dataType: 'string', nullable: true},
        {name: 'area_construida_total', dataType: 'number', nullable: true},
        {name: 'area_computavel', dataType: 'number', nullable: true},
      ],
    },
    queryResponse: {
      layerId: 'edificacoes-bdgis',
      crs: 'EPSG:4326',
      page: 1,
      pageSize: 100,
      totalEstimate: 1,
      hasMore: false,
      updatedAt: '2026-01-10T00:00:00Z',
      warnings: [],
      featureCollection: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              OBJECTID: 1,
              inscricao_lote: '04.02.045.0066',
              area_construida_total: 500,
              area_computavel: 320,
            },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.31, -20.31],
                  [-40.309, -20.31],
                  [-40.309, -20.309],
                  [-40.31, -20.309],
                  [-40.31, -20.31],
                ],
              ],
            },
          },
        ],
      },
    },
  });

  assert.equal(source.sourceType, 'bdgis-enterprise');
  assert.equal(source.isRestrictedInstitutionalData, true);
  assert.equal(source.mapping.totalBuiltAreaField, 'area_construida_total');
  assert.equal(source.mapping.computableAreaField, 'area_computavel');
  assert.notEqual(source.mapping.totalBuiltAreaField, source.mapping.computableAreaField);
  assert.ok(source.warnings.some((w) => /memória desta sessão/i.test(w)));
});

test('9. Bloqueio de SQL arbitrário e caminhos de endpoint inseguros', () => {
  assert.throws(() => buildAuthorizedBdgisEndpointUrl(VALID_ORIGIN, '/api/v1/../admin'));
  assert.throws(() => buildAuthorizedBdgisEndpointUrl(VALID_ORIGIN, '/sql?query=SELECT+1'));
  assert.throws(() => buildAuthorizedBdgisEndpointUrl(VALID_ORIGIN, 'https://evil.example/api/v1/auth/me'));
  assert.equal(
    buildAuthorizedBdgisEndpointUrl(VALID_ORIGIN, '/api/v1/auth/me'),
    `${VALID_ORIGIN}/api/v1/auth/me`,
  );
});

test('10. Restrição estrita de origem (HTTPS, sem credenciais, sem hosts privados/loopback, sem redirect externo)', async () => {
  assert.equal(validateAuthorizedBdgisApiOrigin('http://bdgis-api.vitoria.es.gov.br').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://user:pass@bdgis-api.vitoria.es.gov.br').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://bdgis-api.vitoria.es.gov.br/extra').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://bdgis-api.vitoria.es.gov.br?foo=bar').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://localhost').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://127.0.0.1').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://10.1.2.3').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://192.168.1.5').valid, false);
  assert.equal(validateAuthorizedBdgisApiOrigin('https://172.16.0.10').valid, false);
  assert.equal(
    validateAuthorizedBdgisApiOrigin('https://outro.dominio.gov.br', [VALID_ORIGIN]).valid,
    false,
  );
  assert.equal(validateAuthorizedBdgisApiOrigin(VALID_ORIGIN, [VALID_ORIGIN]).valid, true);

  const mismatchClient = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async () =>
      jsonResponse({authenticated: true}, 200, 'https://origem-nao-autorizada.example/api/v1/auth/me'),
  });
  await assert.rejects(
    () => mismatchClient.checkAuthStatus(),
    (err: unknown) =>
      err instanceof BdgisInstitutionalError && /origem divergente/i.test(err.message),
  );
});

test('11. Cliente não injeta credenciais, senhas nem cabeçalhos de identidade forjados', async () => {
  let capturedHeaders: Record<string, string> = {};
  const client = createBdgisInstitutionalClient({
    apiOrigin: VALID_ORIGIN,
    fetchImpl: async (_input, init) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return jsonResponse({
        authenticated: true,
        userIdentity: 'DOMINIO\\usuario',
        permissions: [],
        accessModel: 'delegated-windows-identity',
      });
    },
  });

  await client.checkAuthStatus();
  const headerKeys = Object.keys(capturedHeaders).map((k) => k.toLowerCase());
  assert.equal(headerKeys.includes('authorization'), false);
  assert.equal(headerKeys.includes('x-authenticated-user'), false);
  assert.equal(headerKeys.includes('remote-user'), false);
  assert.equal(headerKeys.includes('x-forwarded-user'), false);
});

test('12. Compatibilidade preservada com Fontes A (PMV pública) e B (importação local)', () => {
  assert.equal(typeof buildPublicPmvBuildingSourceInfo, 'function');
  assert.equal(typeof importInstitutionalBuildingsFile, 'function');

  const sourceA = buildPublicPmvBuildingSourceInfo({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {OBJECTID: 1, cotaMDS: 18.5},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.31, -20.31],
              [-40.309, -20.31],
              [-40.309, -20.309],
              [-40.31, -20.309],
              [-40.31, -20.31],
            ],
          ],
        },
      },
    ],
  });
  assert.equal(sourceA.sourceType, 'pmv-public');
  assert.equal(sourceA.isRestrictedInstitutionalData, false);
});
