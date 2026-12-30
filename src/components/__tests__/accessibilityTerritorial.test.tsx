import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test, {afterEach, beforeEach} from 'node:test';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:3000/',
});

const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});
g.HTMLElement = dom.window.HTMLElement;
g.HTMLInputElement = dom.window.HTMLInputElement;
g.HTMLSelectElement = dom.window.HTMLSelectElement;
g.HTMLButtonElement = dom.window.HTMLButtonElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.CustomEvent = dom.window.CustomEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);

if (!URL.createObjectURL) {
  URL.createObjectURL = () => 'blob:mock-url';
}
if (!URL.revokeObjectURL) {
  URL.revokeObjectURL = () => {};
}

const MOCK_MAP_URL = new URL('./__mock-valhalla-map-viewport__.mjs', import.meta.url).href;
const MOCK_ASSET_URL = new URL('./__mock-valhalla-asset-url__.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === './components/MapViewport' ||
      specifier.endsWith('/MapViewport') ||
      specifier.endsWith('/MapViewport.tsx')
    ) {
      return {url: MOCK_MAP_URL, shortCircuit: true};
    }
    if (specifier.endsWith('?url')) {
      return {url: MOCK_ASSET_URL, shortCircuit: true};
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === MOCK_ASSET_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export default "/mock-worker.js";',
      };
    }
    if (url === MOCK_MAP_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
import React, {useEffect} from 'react';

export const MapViewport = ({
  layers,
  toolMode,
  isochroneOrigin,
  onPickIsochroneOrigin,
  onToolModeChange,
  onMapReady,
}) => {
  useEffect(() => {
    onMapReady({
      getBounds: () => ({
        getWest: () => -40.33,
        getSouth: () => -20.33,
        getEast: () => -40.30,
        getNorth: () => -20.30,
      }),
      getCanvas: () => null,
    });
    return () => onMapReady(null);
  }, [onMapReady]);

  const activeLayers = (layers || []).filter((l) => l.visible && l.isConnected);

  return React.createElement(
    'div',
    {
      'data-testid': 'mock-map-viewport',
      'data-tool-mode': toolMode,
      'data-iso-origin': isochroneOrigin ? isochroneOrigin.join(',') : '',
    },
    activeLayers.map((l) =>
      React.createElement(
        'div',
        {key: l.id, 'data-testid': 'map-layer-' + l.id},
        l.name + '|' + (l.data?.features?.length || 0),
      ),
    ),
  );
};
`,
      };
    }
    return nextLoad(url, context);
  },
});

const {cleanup, fireEvent, render, screen, waitFor, within} = await import(
  '@testing-library/react'
);
const {clearAccessibilitySourceCache} = await import('../../services/accessibilityLoader');
const {clearValhallaCache, resetValhallaRateLimitState} = await import('../../services/valhalla');
const {default: App} = await import('../../App');

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function makeIsoBox(lon: number, lat: number, contour: 5 | 10 | 15, span: number) {
  return {
    type: 'Feature',
    properties: {contour, metric: 'time'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon - span, lat - span],
          [lon + span, lat - span],
          [lon + span, lat + span],
          [lon - span, lat + span],
          [lon - span, lat - span],
        ],
      ],
    },
  };
}

beforeEach(() => {
  dom.window.document.body.innerHTML = '';
  clearValhallaCache();
  resetValhallaRateLimitState();
  clearAccessibilitySourceCache();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

test('Fase 4.2 no GeoVix: ANALISAR ACESSIBILIDADE sem Área de Estudo, 10 seções, intervalos 5/10/15, VER EQUIPAMENTOS NO MAPA, remoção independente e sinalização de desatualização', async () => {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    // Descoberta dos serviços oficiais PMV
    if (url.includes('/Opendata/DadosAbertos/MapServer?')) {
      return Promise.resolve(
        jsonResponse({
          serviceDescription: 'Dados Abertos PMV',
          layers: [
            {id: 0, name: 'Equipamento Público', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
            {id: 1, name: 'Ponto de Ônibus', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
            {id: 3, name: 'Praça', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
            {id: 4, name: 'Sistema Viário', type: 'Feature Layer', geometryType: 'esriGeometryPolyline'},
            {id: 6, name: 'Ciclovia', type: 'Feature Layer', geometryType: 'esriGeometryPolyline'},
            {id: 19, name: 'Parcelamento - Lote', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
            {id: 20, name: 'Edificação', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
            {id: 21, name: 'Quadra', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          ],
        }),
      );
    }

    if (url.includes('/Opendata/HubGeoweb/MapServer?')) {
      return Promise.resolve(
        jsonResponse({
          serviceDescription: 'Hub Geoweb PMV',
          layers: [
            {id: 4, name: 'Árvore Urbana', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
            {id: 21, name: 'Educação', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
            {id: 38, name: 'Parques e Áreas Protegidas', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
            {id: 47, name: 'Rede Socioassistencial', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
            {id: 48, name: 'Saúde', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
          ],
        }),
      );
    }

    // Metadados individuais de camada ArcGIS
    const metaMatch = url.match(/\/MapServer\/(\d+)\?/);
    if (metaMatch) {
      const id = Number(metaMatch[1]);
      const isLine = url.includes('DadosAbertos') && (id === 4 || id === 6);
      const isPoly = url.includes('DadosAbertos') ? [3, 19, 20, 21].includes(id) : id === 38;
      return Promise.resolve(
        jsonResponse({
          id,
          name: `Camada ${id}`,
          type: 'Feature Layer',
          geometryType: isLine
            ? 'esriGeometryPolyline'
            : isPoly
              ? 'esriGeometryPolygon'
              : 'esriGeometryPoint',
          maxRecordCount: 1000,
          supportedQueryFormats: 'JSON, geoJSON',
          advancedQueryCapabilities: {supportsPagination: true},
          extent: {spatialReference: {wkid: 4326}},
        }),
      );
    }

    // Consultas ArcGIS /query
    if (url.includes('/query?')) {
      if (url.includes('returnCountOnly=true')) {
        return Promise.resolve(jsonResponse({count: 1}));
      }
      if (url.includes('DadosAbertos/MapServer/0/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 10, nomeUnidade: 'EMEF São Vicente', areaAtuacao: 'Educação'},
                geometry: {type: 'Point', coordinates: [-40.3128, -20.3155]}, // <= 5 min
              },
            ],
          }),
        );
      }
      if (url.includes('DadosAbertos/MapServer/1/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 11, nome: 'Ponto Beira-Mar', tipo: 'Abrigo'},
                geometry: {type: 'Point', coordinates: [-40.3127, -20.3154]}, // <= 5 min
              },
            ],
          }),
        );
      }
      if (url.includes('DadosAbertos/MapServer/19/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 190, inscricao: '0101001'},
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [-40.3135, -20.316],
                      [-40.3122, -20.316],
                      [-40.3122, -20.315],
                      [-40.3135, -20.315],
                      [-40.3135, -20.316],
                    ],
                  ],
                },
              },
            ],
          }),
        );
      }
      if (url.includes('DadosAbertos/MapServer/20/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 200, nome: 'Edifício Alpha'},
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [-40.3131, -20.3158],
                      [-40.3126, -20.3158],
                      [-40.3126, -20.3153],
                      [-40.3131, -20.3153],
                      [-40.3131, -20.3158],
                    ],
                  ],
                },
              },
            ],
          }),
        );
      }
      if (url.includes('HubGeoweb/MapServer/48/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 480, nomeUnidade: 'UBS Centro Integrado', areaAtuacao: 'Saúde'},
                geometry: {type: 'Point', coordinates: [-40.317, -20.3155]}, // 5-10 min (~0.0042 deg)
              },
            ],
          }),
        );
      }
      if (url.includes('HubGeoweb/MapServer/4/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 400, especie: 'Pau-brasil'},
                geometry: {type: 'Point', coordinates: [-40.3128, -20.3156]},
              },
            ],
          }),
        );
      }
      if (url.includes('DadosAbertos/MapServer/4/')) {
        return Promise.resolve(
          jsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {OBJECTID: 40, nome: 'Av. Vitória'},
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [-40.316, -20.3155],
                    [-40.310, -20.3155],
                  ],
                },
              },
            ],
          }),
        );
      }
      return Promise.resolve(jsonResponse({type: 'FeatureCollection', features: []}));
    }

    if (url.includes('overpass-api')) {
      return Promise.resolve(
        jsonResponse({
          version: 0.6,
          elements: [
            {
              type: 'node',
              id: 777,
              lat: -20.3155,
              lon: -40.3128, // duplicata de EMEF São Vicente ou complemento
              tags: {name: 'CRAS Centro', amenity: 'social_facility'},
            },
          ],
        }),
      );
    }

    if (url.endsWith('/isochrone')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        locations?: Array<{lon: number; lat: number}>;
        costing_options?: {pedestrian?: {walking_speed?: number}};
      };
      const lon = payload.locations?.[0]?.lon ?? -40.3128;
      const lat = payload.locations?.[0]?.lat ?? -20.3155;
      const speed = payload.costing_options?.pedestrian?.walking_speed ?? 4.8;
      const scale = speed === 3 ? 0.65 : 1;

      return Promise.resolve(
        jsonResponse({
          type: 'FeatureCollection',
          features: [
            makeIsoBox(lon, lat, 15, 0.008 * scale),
            makeIsoBox(lon, lat, 10, 0.005 * scale),
            makeIsoBox(lon, lat, 5, 0.0025 * scale),
          ],
        }),
      );
    }

    return Promise.resolve(jsonResponse({error: `URL inesperada: ${url}`}, 404));
  }) as typeof fetch;

  render(<App />);

  // 1. Conectar Lotes PMV previamente para confirmar preservação na remoção posterior
  fireEvent.click(screen.getByRole('button', {name: /Estrutura Municipal — Vitória \(ES\)/i}));
  const lotesLabel = screen.getByText('Lotes', {selector: 'div.truncate.font-medium'});
  const lotesRow = lotesLabel.closest('div.group');
  assert.ok(lotesRow);
  fireEvent.click(within(lotesRow as HTMLElement).getByRole('button', {name: 'Conectar'}));
  const munModal = await screen.findByRole('dialog');
  await within(munModal).findByText('DadosAbertos · ID 19');
  fireEvent.click(
    within(munModal).getByRole('button', {name: /Conectar ao Serviço Oficial da Prefeitura/i}),
  );
  await waitFor(() => assert.ok(screen.getByTestId('map-layer-mun-lotes')));

  // 2. Sem desenhar Área de Estudo, definir origem, calcular isócronas (comparação 4,8 vs 3,0) e rodar ANALISAR ACESSIBILIDADE
  fireEvent.click(screen.getByRole('button', {name: 'Isócronas'}));
  fireEvent.change(screen.getByLabelText('Latitude da origem da isócrona'), {
    target: {value: '-20.315500'},
  });
  fireEvent.change(screen.getByLabelText('Longitude da origem da isócrona'), {
    target: {value: '-40.312800'},
  });
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  fireEvent.click(screen.getByRole('button', {name: 'COMPARAR VELOCIDADES'}));
  await screen.findByText(/PAINEL COMPARATIVO \(4,8 vs 3,0 km\/h\)/i, {}, {timeout: 3500});

  assert.equal(screen.queryByTestId('map-layer-layer-study-area'), null);

  const analyzeBtn = screen.getAllByRole('button', {name: /ANALISAR ACESSIBILIDADE/i})[0];
  fireEvent.click(analyzeBtn);

  // 3. Conferir abertura da aba ACESSIBILIDADE TERRITORIAL e presença das 10 seções
  await screen.findByText('ACESSIBILIDADE TERRITORIAL', {}, {timeout: 5000});
  await screen.findByText(/1\. Resumo geral/i);
  await screen.findByText(/2\. Educação/i);
  await screen.findByText(/3\. Saúde/i);
  await screen.findByText(/4\. Assistência social/i);
  await screen.findByText(/5\. Outros equipamentos/i);
  await screen.findByText(/6\. Lotes e edificações/i);
  await screen.findByText(/7\. Arborização e áreas verdes/i);
  await screen.findByText(/8\. Mobilidade e transporte/i);
  await screen.findByText(/9\. Comparação entre velocidades/i);
  await screen.findByText(/10\. Fontes, metodologia e limitações/i);

  // IBGE 2022 explicitamente marcado como não disponível (sem inventar números)
  assert.ok(screen.getAllByText(/Informação não disponível/i).length >= 1);

  // 4. Alternar faixa 5 min vs 15 min: UBS Centro Integrado está na faixa 5-10 min, então não aparece em 5 min!
  assert.ok(screen.getByText('UBS Centro Integrado'));
  fireEvent.click(screen.getByRole('button', {name: '5 min'}));
  await waitFor(() => {
    assert.equal(screen.queryByText('UBS Centro Integrado'), null);
  });
  fireEvent.click(screen.getByRole('button', {name: '15 min'}));
  await screen.findByText('UBS Centro Integrado');

  // 5. VER EQUIPAMENTOS NO MAPA destaca feições no mapa + clicar em item abre Inspeção
  fireEvent.click(screen.getByRole('button', {name: 'VER EQUIPAMENTOS NO MAPA'}));
  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-layer-accessibility-highlight'));
  });

  fireEvent.click(screen.getByRole('button', {name: /EMEF São Vicente/i}));
  await screen.findByText(/Feição Selecionada/i);
  await screen.findByText('EMEF São Vicente');

  // Voltar para aba Acessibilidade e testar exportações CSV, GeoJSON, SVG
  fireEvent.click(screen.getByRole('button', {name: /Acessib\./i}));
  fireEvent.click(screen.getByTitle('Exportar indicadores em CSV'));
  fireEvent.click(screen.getByTitle('Exportar feições alcançadas em GeoJSON'));
  fireEvent.click(screen.getByTitle('Exportar gráficos e diagrama vetorial em SVG'));

  // 6. Alterar critério de contagem sinaliza desatualização no painel
  const criterionSelect = screen.getByLabelText('Critério espacial para lotes e edificações');
  fireEvent.change(criterionSelect, {target: {value: 'within'}});
  await screen.findByText(/Indicadores potencialmente desatualizados/i);

  // 7. REMOVER ANÁLISE DE ACESSIBILIDADE limpa derivados e destaque, mantendo isócronas e Lotes PMV!
  const removeBtn = screen.getAllByRole('button', {name: /REMOVER ANÁLISE DE ACESSIBILIDADE/i})[0];
  fireEvent.click(removeBtn);

  await waitFor(() => {
    assert.equal(screen.queryByText(/1\. Resumo geral/i), null);
    assert.equal(screen.queryByTestId('map-layer-layer-accessibility-highlight'), null);
  });
  // Isócronas e Lotes PMV preservados
  assert.ok(screen.getByTestId('map-layer-layer-isochrones-comparison'));
  assert.ok(screen.getByTestId('map-layer-mun-lotes'));
});
