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

const MOCK_MAP_URL = new URL('./__mock-study-map-viewport__.mjs', import.meta.url).href;
const MOCK_ASSET_URL = new URL('./__mock-study-asset-url__.mjs', import.meta.url).href;

// Mock de MapViewport simulando desenho circular, desenho manual e exibição do banner do modo círculo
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
import {createCirclePolygon} from '../../utils/spatialAnalysis';

export const MapViewport = ({
  layers,
  toolMode,
  sketchResetNonce,
  onMapReady,
  onAddDrawnFeature,
}) => {
  useEffect(() => {
    onMapReady({
      getBounds: () => ({
        getWest: () => -40.320,
        getSouth: () => -20.322,
        getEast: () => -40.310,
        getNorth: () => -20.312,
      }),
      getCanvas: () => null,
    });
    return () => onMapReady(null);
  }, [onMapReady]);

  const activeLayers = (layers || []).filter((l) => l.visible && l.isConnected);
  const circleHint =
    toolMode === 'draw-circle'
      ? 'Clique no mapa para definir o centro do círculo'
      : null;

  return React.createElement(
    'div',
    {
      'data-testid': 'mock-map-viewport',
      'data-tool-mode': toolMode,
      'data-sketch-reset': String(sketchResetNonce || 0),
    },
    circleHint ? React.createElement('div', {'data-testid': 'circle-mode-hint'}, circleHint) : null,
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'simulate-draw-circle',
        onClick: () => {
          const poly = createCirclePolygon([-40.315, -20.317], 250);
          onAddDrawnFeature(poly);
        },
      },
      'Simular Círculo 250m',
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'simulate-draw-line',
        onClick: () => {
          onAddDrawnFeature({
            type: 'Feature',
            properties: {nome: 'Eixo Viário Manual'},
            geometry: {
              type: 'LineString',
              coordinates: [
                [-40.316, -20.317],
                [-40.314, -20.317],
              ],
            },
          });
        },
      },
      'Simular Linha Manual',
    ),
    activeLayers.map((l) =>
      React.createElement(
        'div',
        {key: l.id, 'data-testid': 'map-layer-' + l.id},
        l.name + '|' + (l.data?.features?.length || 0) + '|' + (l.metadata?.sourceOrigin || ''),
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
const {default: App} = await import('../../App');

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function installMultiSourceMockFetch() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/Opendata/DadosAbertos/MapServer?')) {
      return jsonResponse({
        serviceDescription: 'Dados Abertos PMV',
        layers: [
          {id: 19, name: 'Parcelamento - Lote', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          {id: 20, name: 'Edificações', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
        ],
      });
    }

    if (url.includes('/Opendata/HubGeoweb/MapServer?')) {
      return jsonResponse({
        serviceDescription: 'Hub Geoweb PMV',
        layers: [
          {id: 4, name: 'Árvore', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
        ],
      });
    }

    if (url.includes('/Opendata/DadosAbertos/MapServer/19?')) {
      return jsonResponse({
        id: 19,
        name: 'Parcelamento - Lote',
        type: 'Feature Layer',
        geometryType: 'esriGeometryPolygon',
        maxRecordCount: 1000,
        supportedQueryFormats: 'JSON, geoJSON',
        advancedQueryCapabilities: {supportsPagination: true},
        extent: {spatialReference: {wkid: 31984}},
      });
    }

    if (url.includes('/Opendata/DadosAbertos/MapServer/19/query?')) {
      if (url.includes('returnCountOnly=true')) return jsonResponse({count: 1});
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {OBJECTID: 1, inscricao: '0101001'},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.3155, -20.3175],
                  [-40.3145, -20.3175],
                  [-40.3145, -20.3165],
                  [-40.3155, -20.3165],
                  [-40.3155, -20.3175],
                ],
              ],
            },
          },
        ],
      });
    }

    if (url.includes('/Opendata/DadosAbertos/MapServer/20?')) {
      return jsonResponse({
        id: 20,
        name: 'Edificações',
        type: 'Feature Layer',
        geometryType: 'esriGeometryPolygon',
        maxRecordCount: 1000,
        supportedQueryFormats: 'JSON, geoJSON',
        advancedQueryCapabilities: {supportsPagination: true},
        extent: {spatialReference: {wkid: 31984}},
      });
    }

    if (url.includes('/Opendata/DadosAbertos/MapServer/20/query?')) {
      if (url.includes('returnCountOnly=true')) return jsonResponse({count: 1});
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {OBJECTID: 10, alt_med: 10},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.3153, -20.3173],
                  [-40.3148, -20.3173],
                  [-40.3148, -20.3168],
                  [-40.3153, -20.3168],
                  [-40.3153, -20.3173],
                ],
              ],
            },
          },
        ],
      });
    }

    // Overpass API (OpenStreetMap)
    if (url.includes('overpass-api')) {
      return jsonResponse({
        elements: [
          {
            type: 'node',
            id: 9001,
            lat: -20.317,
            lon: -40.315,
            tags: {natural: 'tree'},
          },
        ],
      });
    }

    return jsonResponse({error: {message: `URL não mapeada: ${url}`}}, 404);
  }) as typeof fetch;
}

beforeEach(() => {
  dom.window.document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

function clickConnectOnMunicipalLayer(layerName: string) {
  const labelEl = screen.getByText(layerName, {selector: 'div.truncate.font-medium'});
  const rowEl = labelEl.closest('div.group');
  assert.ok(rowEl, `Linha da camada "${layerName}" não encontrada`);
  const connectBtn = within(rowEl as HTMLElement).getByRole('button', {name: 'Conectar'});
  fireEvent.click(connectBtn);
}

test('Gerenciamento da Área de Estudo: remoção completa, remoção via Análise Estatística, edição de raio, confirmação e preservação de camadas PMV/OSM e desenhos manuais', async () => {
  installMultiSourceMockFetch();
  render(<App />);

  // 1. Ativar ferramenta Círculo na aba Desenho e simular desenho do círculo
  fireEvent.click(screen.getByRole('button', {name: 'Desenho'}));
  fireEvent.click(screen.getByRole('button', {name: 'Círculo'}));

  const mapBox = screen.getByTestId('mock-map-viewport');
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'draw-circle');
  assert.ok(screen.getByTestId('circle-mode-hint'));

  fireEvent.click(screen.getByTestId('simulate-draw-circle'));

  // Deve sair do modo círculo automaticamente (sem mensagem pendente) e exibir Análise da Área
  await screen.findByText('ANÁLISE DA ÁREA');
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'select');
  assert.equal(screen.queryByText(/Clique no mapa para definir o centro do círculo/i), null);
  assert.ok(screen.getByTestId('map-layer-layer-study-area'));

  // Círculo da Área de Estudo não deve duplicar em Feições Desenhadas
  assert.match(screen.getByTestId('map-layer-layer-user-drawings').textContent ?? '', /\|0\|/);

  // 2. Desenhar feição manual independente (Linha) -> deve ir para Feições Desenhadas e ser preservada
  fireEvent.click(screen.getByRole('button', {name: 'Linha'}));
  fireEvent.click(screen.getByTestId('simulate-draw-line'));
  assert.match(screen.getByTestId('map-layer-layer-user-drawings').textContent ?? '', /\|1\|/);
  fireEvent.click(screen.getByRole('button', {name: 'Selecionar'}));

  // 3. Conectar camadas municipais (Lotes PMV) e carregar OpenStreetMap (via Importar -> Carregar OSM)
  fireEvent.click(screen.getByRole('button', {name: 'Camadas'}));
  fireEvent.click(screen.getByRole('button', {name: /Estrutura Municipal — Vitória \(ES\)/i}));
  clickConnectOnMunicipalLayer('Lotes');

  const munModal = await screen.findByRole('dialog');
  await within(munModal).findByText('DadosAbertos · ID 19');
  fireEvent.click(
    within(munModal).getByRole('button', {name: /Conectar ao Serviço Oficial da Prefeitura/i}),
  );

  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-mun-lotes'));
  });

  // Carregar camada OSM (Edificações e Vias via ImportModal)
  fireEvent.click(screen.getByRole('button', {name: 'Importar'}));
  const importModal = await screen.findByRole('dialog');
  fireEvent.click(
    within(importModal).getByRole('button', {name: /Carregar Edificações e Vias da Tela \(OSM\)/i}),
  );
  await waitFor(() => {
    assert.ok(document.querySelector('[data-testid^="map-layer-layer-osm-"]'));
  });
  // Fechar modal caso permaneça aberto
  if (screen.queryByRole('dialog')) {
    const closeBtns = screen.getAllByRole('button');
    const xBtn = closeBtns.find((b) => within(screen.getByRole('dialog')).queryByText('') !== null && b.closest('[role="dialog"]'));
    if (xBtn) fireEvent.click(xBtn);
  }

  // 4. Editar raio da área circular para 150 m (dentro da extensão carregada -> reutiliza dados)
  const radiusInput = screen.getByLabelText('Raio da área circular (m)') as HTMLInputElement;
  fireEvent.change(radiusInput, {target: {value: '150'}});
  fireEvent.click(screen.getAllByRole('button', {name: 'Atualizar raio'})[0]);

  await screen.findByText(/^150\s*m$/);
  await screen.findByText(/cobrem integralmente o perímetro atual e foram reutilizados na análise/i);

  // Expandir raio para 2000 m -> deve alertar que novos dados precisam ser consultados
  fireEvent.change(screen.getByLabelText('Raio da área circular (m)'), {target: {value: '2000'}});
  fireEvent.click(screen.getAllByRole('button', {name: 'Atualizar raio'})[0]);
  await screen.findByText(/^2\.000\s*m$/);
  await screen.findByText(/excede a extensão consultada anteriormente/i);

  // 5. Tentar iniciar novo círculo no painel de desenho enquanto já existe Área de Estudo -> exige confirmação
  fireEvent.click(screen.getByRole('button', {name: 'Desenho'}));
  fireEvent.click(screen.getAllByRole('button', {name: 'Círculo'})[0]);
  const confirmReplaceDialog = await screen.findByRole('dialog');
  assert.ok(within(confirmReplaceDialog).getByText(/Substituir Área de Estudo existente\?/i));
  fireEvent.click(within(confirmReplaceDialog).getByRole('button', {name: 'Cancelar'}));
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'select');

  // 6. Clicar em "REMOVER ÁREA DE ESTUDO" -> remove círculo + limpa estatísticas + desativa modo circular, preservando Lotes, OSM e Linha manual
  const removeStudyBtn = screen.getAllByRole('button', {name: 'REMOVER ÁREA DE ESTUDO'})[0];
  fireEvent.click(removeStudyBtn);

  assert.equal(screen.queryByTestId('map-layer-layer-study-area'), null);
  assert.ok(screen.getByText('Nenhuma Área de Estudo delimitada'));
  assert.equal(screen.queryByText('1. Resumo territorial'), null);
  assert.equal(screen.queryByText(/Clique no mapa para definir o centro do círculo/i), null);
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'select');

  // Camadas carregadas e desenho manual preservados!
  assert.ok(screen.getByTestId('map-layer-mun-lotes'));
  assert.ok(document.querySelector('[data-testid^="map-layer-layer-osm-"]'));
  assert.match(screen.getByTestId('map-layer-layer-user-drawings').textContent ?? '', /\|1\|/);

  // 7. Desenhar nova Área de Estudo sem clicar em "Novo Projeto", depois usar "Remover Análise Estatística"
  fireEvent.click(screen.getAllByRole('button', {name: 'Círculo'})[0]);
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'draw-circle');
  fireEvent.click(screen.getByTestId('simulate-draw-circle'));
  await screen.findByText('1. Resumo territorial');
  assert.ok(screen.getByTestId('map-layer-layer-study-area'));

  // Remover Análise Estatística deve remover TAMBÉM a geometria da Área de Estudo e sair do modo círculo
  fireEvent.click(screen.getByRole('button', {name: 'Remover Análise Estatística'}));

  assert.equal(screen.queryByTestId('map-layer-layer-study-area'), null);
  assert.ok(screen.getByText('Nenhuma Área de Estudo delimitada'));
  assert.equal(screen.queryByText('1. Resumo territorial'), null);
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'select');

  // Camadas PMV, OSM e desenho manual seguem preservados
  assert.ok(screen.getByTestId('map-layer-mun-lotes'));
  assert.ok(document.querySelector('[data-testid^="map-layer-layer-osm-"]'));
  assert.match(screen.getByTestId('map-layer-layer-user-drawings').textContent ?? '', /\|1\|/);

  // 8. Testar "Limpar Projeto" (ação separada que limpa todas as camadas e desenhos)
  fireEvent.click(screen.getByRole('button', {name: 'Limpar Projeto'}));
  const clearDialog = await screen.findByRole('dialog');
  assert.ok(within(clearDialog).getByText(/Limpar Projeto\?/i));
  fireEvent.click(within(clearDialog).getByRole('button', {name: 'Limpar Projeto'}));

  await waitFor(() => {
    assert.equal(screen.queryByTestId('map-layer-mun-lotes'), null);
    assert.equal(document.querySelector('[data-testid^="map-layer-layer-osm-"]'), null);
    assert.match(screen.getByTestId('map-layer-layer-user-drawings').textContent ?? '', /\|0\|/);
  });
});

test('Botão Círculo permanece visualmente selecionado (aria-pressed) no LeftPanel e RightPanel e substituição sucessiva mantém apenas 1 feição na Área de Estudo', async () => {
  installMultiSourceMockFetch();
  render(<App />);

  // 1. Abrir aba Área (RightPanel vazio) e selecionar Círculo
  fireEvent.click(screen.getByRole('button', {name: 'Área'}));
  const rightCircleBtn = screen.getByRole('button', {name: 'Círculo'});
  assert.equal(rightCircleBtn.getAttribute('aria-pressed'), 'false');
  fireEvent.click(rightCircleBtn);

  const mapBox = screen.getByTestId('mock-map-viewport');
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'draw-circle');
  assert.equal(screen.getByRole('button', {name: 'Círculo'}).getAttribute('aria-pressed'), 'true');
  assert.match(
    screen.getByRole('button', {name: 'Círculo'}).className,
    /border-teal-600/,
  );

  // Alternar para aba Desenho no LeftPanel mantém estado visual selecionado sincronizado
  fireEvent.click(screen.getByRole('button', {name: 'Desenho'}));
  const leftCircleBtn = screen.getAllByRole('button', {name: 'Círculo'})[0];
  assert.equal(leftCircleBtn.getAttribute('aria-pressed'), 'true');
  assert.match(leftCircleBtn.className, /border-teal-600/);

  // Confirmar primeiro círculo
  fireEvent.click(screen.getByTestId('simulate-draw-circle'));
  await screen.findByText('1. Resumo territorial');
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'select');
  assert.match(screen.getByTestId('map-layer-layer-study-area').textContent ?? '', /\|1\|/);

  // 2. Iniciar substituição pelo botão "Círculo" do painel Análise da Área (RightPanel)
  const replaceCircleBtns = screen.getAllByRole('button', {name: 'Círculo'});
  const rightReplaceCircleBtn = replaceCircleBtns[replaceCircleBtns.length - 1];
  fireEvent.click(rightReplaceCircleBtn);

  const confirmDialog = await screen.findByRole('dialog');
  assert.ok(within(confirmDialog).getByText(/Substituir Área de Estudo existente\?/i));
  fireEvent.click(within(confirmDialog).getByRole('button', {name: /Substituir/i}));

  // Modo draw-circle ativo e botão Círculo visualmente selecionado em ambos os painéis
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'draw-circle');
  for (const btn of screen.getAllByRole('button', {name: 'Círculo'})) {
    assert.equal(btn.getAttribute('aria-pressed'), 'true');
  }

  // Confirmar segundo círculo -> deve manter estritamente 1 feição na camada oficial Área de Estudo
  fireEvent.click(screen.getByTestId('simulate-draw-circle'));
  await screen.findByText('1. Resumo territorial');
  assert.match(screen.getByTestId('map-layer-layer-study-area').textContent ?? '', /^Área de Estudo\|1\|/);
  assert.match(screen.getByTestId('map-layer-layer-user-drawings').textContent ?? '', /\|0\|/);

  // 3. Remover Área de Estudo limpa geometria e volta para select com botões desmarcados
  fireEvent.click(screen.getAllByRole('button', {name: 'REMOVER ÁREA DE ESTUDO'})[0]);
  assert.equal(screen.queryByTestId('map-layer-layer-study-area'), null);
  assert.equal(mapBox.getAttribute('data-tool-mode'), 'select');
  for (const btn of screen.getAllByRole('button', {name: 'Círculo'})) {
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
  }
});

