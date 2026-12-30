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
  viewMode,
  camera,
  toolMode,
  flyToTrigger,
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
      'data-view-mode': viewMode,
      'data-camera': camera ? camera.lng.toFixed(4) + ',' + camera.lat.toFixed(4) : '',
      'data-flyto': flyToTrigger ? flyToTrigger.lng.toFixed(4) + ',' + flyToTrigger.lat.toFixed(4) : '',
      'data-iso-origin': isochroneOrigin ? isochroneOrigin.join(',') : '',
    },
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'simulate-pick-iso-origin',
        onClick: () => {
          onPickIsochroneOrigin && onPickIsochroneOrigin(-40.3128, -20.3155);
          onToolModeChange && onToolModeChange('select');
        },
      },
      'Simular Clique Origem Isócrona',
    ),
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
const {clearValhallaCache, resetValhallaRateLimitState} = await import('../../services/valhalla');
const {default: App} = await import('../../App');

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function makeContourPoly(contour: 5 | 10 | 15, spanDeg: number) {
  const lon = -40.3128;
  const lat = -20.3155;
  return {
    type: 'Feature',
    properties: {contour, metric: 'time'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon - spanDeg, lat - spanDeg],
          [lon + spanDeg, lat - spanDeg],
          [lon + spanDeg, lat + spanDeg],
          [lon - spanDeg, lat + spanDeg],
          [lon - spanDeg, lat - spanDeg],
        ],
      ],
    },
  };
}

beforeEach(() => {
  dom.window.document.body.innerHTML = '';
  clearValhallaCache();
  resetValhallaRateLimitState();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

test('Módulo Isócronas no GeoVix: valida /status, calcula 4,8 km/h e 3,0 km/h com cruzamento PMV, cancela requisição e bloqueia produção sem URL', async () => {
  const recordedPayloads: Array<Record<string, unknown>> = [];
  let delayNextIsochrone = false;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/Opendata/DadosAbertos/MapServer?')) {
      return Promise.resolve(
        jsonResponse({
          serviceDescription: 'Dados Abertos PMV',
          layers: [
            {id: 19, name: 'Parcelamento - Lote', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          ],
        }),
      );
    }

    if (url.includes('/Opendata/HubGeoweb/MapServer?')) {
      return Promise.resolve(
        jsonResponse({
          serviceDescription: 'Hub Geoweb PMV',
          layers: [],
        }),
      );
    }

    if (url.includes('/Opendata/DadosAbertos/MapServer/19?')) {
      return Promise.resolve(
        jsonResponse({
          id: 19,
          name: 'Parcelamento - Lote',
          type: 'Feature Layer',
          geometryType: 'esriGeometryPolygon',
          maxRecordCount: 1000,
          supportedQueryFormats: 'JSON, geoJSON',
          advancedQueryCapabilities: {supportsPagination: true},
          extent: {spatialReference: {wkid: 31984}},
        }),
      );
    }

    if (url.includes('/Opendata/DadosAbertos/MapServer/19/query?')) {
      if (url.includes('returnCountOnly=true')) return Promise.resolve(jsonResponse({count: 1}));
      return Promise.resolve(
        jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {OBJECTID: 1, inscricao: '0101001'},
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

    if (url.endsWith('/status')) {
      return Promise.resolve(
        jsonResponse({
          version: '3.9.3-abbd278',
          tileset_last_modified: 1796328269,
          available_actions: ['isochrone', 'status'],
        }),
      );
    }

    if (url.endsWith('/isochrone')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      recordedPayloads.push(payload);
      const speed = (payload.costing_options as {pedestrian?: {walking_speed?: number}})?.pedestrian
        ?.walking_speed;
      const scale = speed === 3 ? 0.6 : 1;

      if (delayNextIsochrone) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }

      return Promise.resolve(
        jsonResponse({
          type: 'FeatureCollection',
          features: [
            makeContourPoly(15, 0.008 * scale),
            makeContourPoly(10, 0.005 * scale),
            makeContourPoly(5, 0.0025 * scale),
          ],
        }),
      );
    }

    return Promise.resolve(jsonResponse({error: `URL inesperada: ${url}`}, 404));
  }) as typeof fetch;

  render(<App />);

  // 1. Conectar uma camada oficial PMV (Lotes) para validar cruzamento nas isócronas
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
  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-mun-lotes'));
  });

  // 2. Abrir aba Isócronas e testar disponibilidade (/status)
  fireEvent.click(screen.getByRole('button', {name: 'Isócronas'}));
  await screen.findByText(/Ambiente 1 · Desenvolvimento \(FOSSGIS\)/i);

  fireEvent.click(screen.getByRole('button', {name: 'Testar /status'}));
  await screen.findByText(/Motor Valhalla v3\.9\.3-abbd278 disponível/i);

  // 3. Selecionar ponto de origem clicando no mapa simulado
  fireEvent.click(screen.getByRole('button', {name: 'Selecionar Origem no Mapa'}));
  assert.equal(screen.getByTestId('mock-map-viewport').getAttribute('data-tool-mode'), 'isochrone-origin');
  fireEvent.click(screen.getByTestId('simulate-pick-iso-origin'));
  assert.equal(screen.getByTestId('mock-map-viewport').getAttribute('data-tool-mode'), 'select');

  // 4. Calcular isócronas a 4,8 km/h (padrão)
  fireEvent.click(screen.getByRole('button', {name: 'Calcular Isócronas'}));
  await screen.findByText(/Resultado · Rede Pedonal Real/i);
  assert.ok(screen.getByTestId('map-layer-layer-isochrones'));
  assert.equal(recordedPayloads.length, 1);
  assert.equal(
    (recordedPayloads[0].costing_options as {pedestrian: {walking_speed: number}}).pedestrian.walking_speed,
    4.8,
  );
  // Cruzamento com Lotes PMV exibido na tabela das bandas
  assert.ok(screen.getAllByText(/Lotes/).length >= 1);

  // 5. Alterar velocidade para 3,0 km/h (Mobilidade reduzida) e recalcular sem estourar rate limit local
  resetValhallaRateLimitState();
  fireEvent.click(screen.getByLabelText(/3,0 km\/h — Mobilidade reduzida/i));
  fireEvent.click(screen.getByRole('button', {name: 'Calcular Isócronas'}));

  await waitFor(() => {
    assert.equal(recordedPayloads.length, 2);
  });
  assert.equal(
    (recordedPayloads[1].costing_options as {pedestrian: {walking_speed: number}}).pedestrian.walking_speed,
    3,
  );
  await screen.findByText(/Velocidade: 3,0 km\/h/i);

  // 6. Converter banda de 15 min em Área de Estudo preservando Lotes e Isócronas
  fireEvent.click(screen.getByRole('button', {name: 'Definir banda de 15 min como Área de Estudo'}));
  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-layer-study-area'));
    assert.ok(screen.getByTestId('map-layer-mun-lotes'));
    assert.ok(screen.getByTestId('map-layer-layer-isochrones'));
  });

  // 7. Testar botão Cancelar em requisição em andamento (limpando cache para garantir ida à rede)
  clearValhallaCache();
  resetValhallaRateLimitState();
  delayNextIsochrone = true;
  fireEvent.click(screen.getByLabelText(/4,8 km\/h — Caminhada padrão/i));
  fireEvent.click(screen.getByRole('button', {name: 'Calcular Isócronas'}));
  const cancelBtn = await screen.findByRole('button', {name: 'Cancelar'});
  fireEvent.click(cancelBtn);
  await screen.findByText(/Cálculo de isócronas cancelado pelo usuário/i);

  // 8. Testar bloqueio estrito do Ambiente 2 (Produção PMV) sem URL institucional
  fireEvent.click(screen.getByRole('button', {name: 'Configurações'}));
  const settingsDialog = await screen.findByRole('dialog');
  const envSelect = within(settingsDialog).getByLabelText(/Ambiente ativo/i) as HTMLSelectElement;
  fireEvent.change(envSelect, {target: {value: 'production'}});
  const closeHeaderBtn = settingsDialog.querySelector('h2')?.parentElement?.querySelector('button');
  assert.ok(closeHeaderBtn);
  fireEvent.click(closeHeaderBtn);

  await screen.findByText(/Ambiente 2 · Produção \(PMV\)/i);
  await screen.findByText(/fallback automático para o servidor público FOSSGIS está bloqueado/i);
  const calcBtn = screen.getByRole('button', {name: 'Calcular Isócronas'}) as HTMLButtonElement;
  assert.equal(calcBtn.disabled, true);
});

test('Fase 4.1 no GeoVix: Inspeção sem dupla contagem, ÁREAS DE ALCANCE, Comparar Velocidades, MODO A/B/C, remoção independente e invalidação por origem', async () => {
  const isoOriginsCalled: Array<{speed: number; lon: number; lat: number}> = [];

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/Opendata/DadosAbertos/MapServer?')) {
      return Promise.resolve(
        jsonResponse({
          serviceDescription: 'Dados Abertos PMV',
          layers: [
            {id: 19, name: 'Parcelamento - Lote', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          ],
        }),
      );
    }
    if (url.includes('/Opendata/HubGeoweb/MapServer?')) {
      return Promise.resolve(jsonResponse({serviceDescription: 'Hub', layers: []}));
    }
    if (url.includes('/Opendata/DadosAbertos/MapServer/19?')) {
      return Promise.resolve(
        jsonResponse({
          id: 19,
          name: 'Parcelamento - Lote',
          type: 'Feature Layer',
          geometryType: 'esriGeometryPolygon',
          maxRecordCount: 1000,
          supportedQueryFormats: 'JSON, geoJSON',
          advancedQueryCapabilities: {supportsPagination: true},
          extent: {spatialReference: {wkid: 31984}},
        }),
      );
    }
    if (url.includes('/Opendata/DadosAbertos/MapServer/19/query?')) {
      if (url.includes('returnCountOnly=true')) return Promise.resolve(jsonResponse({count: 1}));
      return Promise.resolve(
        jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {OBJECTID: 1, inscricao: '0101001'},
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

    if (url.endsWith('/isochrone')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        locations?: Array<{lon: number; lat: number}>;
        costing_options?: {pedestrian?: {walking_speed?: number}};
      };
      const lon = payload.locations?.[0]?.lon ?? -40.3128;
      const lat = payload.locations?.[0]?.lat ?? -20.3155;
      const speed = payload.costing_options?.pedestrian?.walking_speed ?? 4.8;
      isoOriginsCalled.push({speed, lon, lat});

      const scale = speed === 3 ? 0.65 : 1;
      const makeBox = (contour: 5 | 10 | 15, span: number) => ({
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
      });

      return Promise.resolve(
        jsonResponse({
          type: 'FeatureCollection',
          features: [
            makeBox(15, 0.008 * scale),
            makeBox(10, 0.005 * scale),
            makeBox(5, 0.0025 * scale),
          ],
        }),
      );
    }

    return Promise.resolve(jsonResponse({error: `URL inesperada: ${url}`}, 404));
  }) as typeof fetch;

  render(<App />);

  // 1. Conectar Lotes PMV e validar que a aba Inspeção para Lotes continua exibindo "Área acumulada:"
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

  fireEvent.click(screen.getByRole('button', {name: 'Inspeção'}));
  await screen.findByText('Área acumulada:');

  // 2. Definir origem, calcular isócrona individual e verificar que Inspeção troca para união geométrica (sem dupla contagem)
  fireEvent.click(screen.getByRole('button', {name: 'Isócronas'}));
  fireEvent.click(screen.getByRole('button', {name: 'Selecionar Origem no Mapa'}));
  fireEvent.click(screen.getByTestId('simulate-pick-iso-origin'));
  fireEvent.click(screen.getByRole('button', {name: 'Calcular Isócronas'}));
  await screen.findAllByText(/ÁREAS DE ALCANCE/i);
  await screen.findAllByText(/A\) Áreas cumulativas/i);
  await screen.findAllByText(/B\) Faixas exclusivas/i);

  // Aba Inspeção (com Isócronas selecionadas automaticamente)
  await screen.findByText(/Área total alcançável \(união geométrica\):/i);
  assert.equal(screen.queryByText('Área acumulada:'), null);

  // Definir banda 15 min como Área de Estudo para conferir preservação futura
  fireEvent.click(screen.getByRole('button', {name: 'Definir banda de 15 min como Área de Estudo'}));
  await waitFor(() => assert.ok(screen.getByTestId('map-layer-layer-study-area')));

  // 3. Executar Comparar Velocidades (4,8 vs 3,0 km/h) com a mesma origem (reutilizando 4,8 em cache)
  resetValhallaRateLimitState();
  fireEvent.click(screen.getByRole('button', {name: 'COMPARAR VELOCIDADES'}));
  await screen.findByText(/PAINEL COMPARATIVO \(4,8 vs 3,0 km\/h\)/i, {}, {timeout: 3500});
  await screen.findByText(/Gráfico Comparativo de Alcance \(ha\)/i);
  await screen.findByText(/Composição Espacial por Banda \(ha\)/i);

  // Ambas as velocidades devem ter a mesma origem no Valhalla
  assert.equal(isoOriginsCalled.length, 2);
  assert.equal(isoOriginsCalled[0].speed, 4.8);
  assert.equal(isoOriginsCalled[1].speed, 3);
  assert.equal(isoOriginsCalled[0].lon, isoOriginsCalled[1].lon);
  assert.equal(isoOriginsCalled[0].lat, isoOriginsCalled[1].lat);

  // MODO B ativo por padrão mostrando camada de comparação sobreposta
  assert.ok(screen.getByTestId('map-layer-layer-isochrones-comparison'));

  // Alternar MODO C · Diferença e selecionar intervalo 10 min
  fireEvent.click(screen.getByRole('button', {name: /MODO C · Diferença/i}));
  const diff10Btn = screen.getAllByRole('button', {name: '10 min'})[0];
  fireEvent.click(diff10Btn);
  await screen.findAllByText(/Diferença Espacial \(10 min\)/i);

  // Alternar MODO A · Individual
  fireEvent.click(screen.getByRole('button', {name: /MODO A · Individual/i}));
  await waitFor(() => {
    assert.equal(screen.queryByTestId('map-layer-layer-isochrones-comparison'), null);
    assert.ok(screen.getByTestId('map-layer-layer-isochrones'));
  });

  // Voltar para MODO B e remover apenas a comparação
  fireEvent.click(screen.getByRole('button', {name: /MODO B · Sobreposta/i}));
  await waitFor(() => assert.ok(screen.getByTestId('map-layer-layer-isochrones-comparison')));

  fireEvent.click(screen.getByRole('button', {name: 'Remover comparação'}));
  await waitFor(() => {
    assert.equal(screen.queryByText(/PAINEL COMPARATIVO \(4,8 vs 3,0 km\/h\)/i), null);
    assert.equal(screen.queryByTestId('map-layer-layer-isochrones-comparison'), null);
  });
  // Cenário individual, Lotes PMV e Área de Estudo permanecem intactos!
  assert.ok(screen.getByTestId('map-layer-layer-isochrones'));
  assert.ok(screen.getByTestId('map-layer-mun-lotes'));
  assert.ok(screen.getByTestId('map-layer-layer-study-area'));

  // 4. Alterar ponto de origem invalida cenário individual antigo e recalcula comparação se ativa
  const latInput = screen.getByLabelText('Latitude da origem da isócrona') as HTMLInputElement;
  const lonInput = screen.getByLabelText('Longitude da origem da isócrona') as HTMLInputElement;
  fireEvent.change(latInput, {target: {value: '-20.32000'}});
  fireEvent.change(lonInput, {target: {value: '-40.32000'}});
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));

  // Como comparação havia sido removida, o resultado individual anterior é invalidado explicitamente
  await waitFor(() => {
    assert.equal(screen.queryByTestId('map-layer-layer-isochrones'), null);
  });

  // Agora calcular comparação e depois mudar origem novamente: ambos cenários devem recalcular para nova origem
  resetValhallaRateLimitState();
  fireEvent.click(screen.getByRole('button', {name: 'COMPARAR VELOCIDADES'}));
  await screen.findByText(/PAINEL COMPARATIVO \(4,8 vs 3,0 km\/h\)/i, {}, {timeout: 3500});

  resetValhallaRateLimitState();
  fireEvent.change(latInput, {target: {value: '-20.31100'}});
  fireEvent.change(lonInput, {target: {value: '-40.31100'}});
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));

  await waitFor(
    () => {
      assert.ok(
        isoOriginsCalled.some((c) => Math.abs(c.lat - -20.311) < 1e-4 && c.speed === 4.8),
      );
      assert.ok(
        isoOriginsCalled.some((c) => Math.abs(c.lat - -20.311) < 1e-4 && c.speed === 3),
      );
    },
    {timeout: 3500},
  );
});

test('Correção do Ponto de Origem: inicia vazio com placeholders, valida entrada manual, limpa origem, respeita Novo/Limpar/Abrir Projeto e sincroniza 2D/3D/3D Explodido', async () => {
  let isoRequestsCount = 0;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/Opendata/DadosAbertos/MapServer?') || url.includes('/Opendata/HubGeoweb/MapServer?')) {
      return Promise.resolve(jsonResponse({serviceDescription: 'PMV', layers: []}));
    }
    if (url.endsWith('/isochrone')) {
      isoRequestsCount += 1;
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        locations?: Array<{lon: number; lat: number}>;
      };
      const lon = payload.locations?.[0]?.lon ?? -40.31288;
      const lat = payload.locations?.[0]?.lat ?? -20.31557;
      const makeBox = (contour: 5 | 10 | 15, span: number) => ({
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
      });
      return Promise.resolve(
        jsonResponse({
          type: 'FeatureCollection',
          features: [makeBox(15, 0.006), makeBox(10, 0.004), makeBox(5, 0.002)],
        }),
      );
    }
    return Promise.resolve(jsonResponse({error: `URL inesperada: ${url}`}, 404));
  }) as typeof fetch;

  render(<App />);

  // 1. Estado inicial sem origem, câmera em Vitória e sem marcador no mapa
  const mapEl = screen.getByTestId('mock-map-viewport');
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');
  assert.equal(mapEl.getAttribute('data-camera'), '-40.3128,-20.3155');

  fireEvent.click(screen.getByRole('button', {name: 'Isócronas'}));
  await screen.findByText('Informe as coordenadas ou selecione um ponto no mapa.');
  await screen.findByText(/Nenhuma origem confirmada no mapa/i);

  const latInput = screen.getByLabelText('Latitude da origem da isócrona') as HTMLInputElement;
  const lonInput = screen.getByLabelText('Longitude da origem da isócrona') as HTMLInputElement;
  assert.equal(latInput.value, '');
  assert.equal(lonInput.value, '');
  assert.equal(latInput.placeholder, '-20.315570');
  assert.equal(lonInput.placeholder, '-40.312880');

  const calcBtn = screen.getByRole('button', {name: 'Calcular Isócronas'}) as HTMLButtonElement;
  const cmpBtn = screen.getByRole('button', {name: 'COMPARAR VELOCIDADES'}) as HTMLButtonElement;
  assert.equal(calcBtn.disabled, true);
  assert.equal(cmpBtn.disabled, true);
  await screen.findByText(/Defina um ponto de origem no mapa ou informe as coordenadas/i);

  // Placeholders não devem habilitar cálculo nem criar marcador
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  await screen.findByRole('alert');
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');
  assert.equal(isoRequestsCount, 0);

  // 2. Validação manual: digitação parcial/inválida não cria marcador no mapa
  fireEvent.change(latInput, {target: {value: '-20.315570'}});
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  await screen.findByText(/Informe ambos os campos/i);
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');

  fireEvent.change(latInput, {target: {value: '-95.0'}});
  fireEvent.change(lonInput, {target: {value: '-40.312880'}});
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  await screen.findByText(/Latitude fora do intervalo permitido/i);
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');

  fireEvent.change(latInput, {target: {value: '-20.315570'}});
  fireEvent.change(lonInput, {target: {value: 'abc'}});
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  await screen.findByText(/Formato inválido/i);
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');

  // Digitar coordenadas válidas sem clicar em Aplicar ainda mantém marcador ausente
  fireEvent.change(latInput, {target: {value: '-20.319900'}});
  fireEvent.change(lonInput, {target: {value: '-40.318800'}});
  assert.equal(mapEl.getAttribute('data-iso-origin'), '');

  // 3. Aplicar coordenadas válidas confirma origem, centraliza mapa e habilita cálculo
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.3188,-20.3199');
  });
  assert.equal(mapEl.getAttribute('data-flyto'), '-40.3188,-20.3199');
  assert.equal(calcBtn.disabled, false);
  assert.equal(cmpBtn.disabled, false);

  // Calcular isócrona e definir banda como Área de Estudo para conferir preservação ao limpar origem
  fireEvent.click(calcBtn);
  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-layer-isochrones'));
  });
  assert.equal(isoRequestsCount, 1);
  fireEvent.click(screen.getByRole('button', {name: 'Definir banda de 15 min como Área de Estudo'}));
  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-layer-study-area'));
  });

  // 4. LIMPAR ORIGEM remove marcador, campos e isócronas, preservando Área de Estudo
  fireEvent.click(screen.getByRole('button', {name: 'LIMPAR ORIGEM'}));
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '');
    assert.equal(screen.queryByTestId('map-layer-layer-isochrones'), null);
  });
  assert.equal(latInput.value, '');
  assert.equal(lonInput.value, '');
  assert.equal(calcBtn.disabled, true);
  assert.ok(screen.getByTestId('map-layer-layer-study-area'));

  // 5. Selecionar Origem no Mapa preenche ambos os campos e cria marcador
  fireEvent.click(screen.getByRole('button', {name: 'Selecionar Origem no Mapa'}));
  fireEvent.click(screen.getByTestId('simulate-pick-iso-origin'));
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.3128,-20.3155');
  });
  assert.equal(latInput.value, '-20.315500');
  assert.equal(lonInput.value, '-40.312800');

  // Sincronização 2D -> 3D -> 3D Explodido -> 2D mantém origem confirmada
  fireEvent.click(screen.getByRole('button', {name: '3D'}));
  assert.equal(mapEl.getAttribute('data-view-mode'), '3D');
  assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.3128,-20.3155');
  fireEvent.click(screen.getByRole('button', {name: /3D EXPLODIDO/i}));
  assert.equal(mapEl.getAttribute('data-view-mode'), '3D-EXPLODED');
  assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.3128,-20.3155');
  fireEvent.click(screen.getByRole('button', {name: '2D'}));
  assert.equal(mapEl.getAttribute('data-view-mode'), '2D');
  assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.3128,-20.3155');

  // 6. Novo Projeto limpa origem, marcador e resultados preservando câmera de Vitória
  fireEvent.click(screen.getByRole('button', {name: 'Novo'}));
  const newDialog = await screen.findByRole('dialog');
  fireEvent.click(within(newDialog).getByRole('button', {name: 'Descartar e Criar'}));
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '');
  });
  assert.equal(latInput.value, '');
  assert.equal(lonInput.value, '');
  assert.equal(mapEl.getAttribute('data-camera'), '-40.3128,-20.3155');

  // Definir origem novamente e testar Limpar Projeto
  fireEvent.change(latInput, {target: {value: '-20.314000'}});
  fireEvent.change(lonInput, {target: {value: '-40.315000'}});
  fireEvent.click(screen.getByRole('button', {name: 'Aplicar coordenadas informadas'}));
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.315,-20.314');
  });

  fireEvent.click(screen.getByRole('button', {name: 'Limpar Projeto'}));
  const clearDialog = await screen.findByRole('dialog');
  fireEvent.click(within(clearDialog).getByRole('button', {name: 'Limpar Projeto'}));
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '');
  });
  assert.equal(latInput.value, '');
  assert.equal(lonInput.value, '');

  // 7. Abrir projeto salvo: restaura origem somente se salva explicitamente
  fireEvent.click(screen.getByRole('button', {name: 'Abrir'}));
  const openDialog1 = await screen.findByRole('dialog');
  const fileInput1 = openDialog1.querySelector('input[type="file"]') as HTMLInputElement;
  const savedWithOrigin = new File(
    [
      JSON.stringify({
        id: 'proj-com-origem',
        name: 'Projeto Com Origem',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        viewMode: '2D',
        camera: {lng: -40.3128, lat: -20.3155, zoom: 13.5, pitch: 0, bearing: 0},
        isochroneOrigin: [-40.3177, -20.3166],
        settings: {
          basemapId: 'osm-standard',
          customBasemapUrl: '',
          nominatimEndpoint: 'https://nominatim.openstreetmap.org',
          crs: 'EPSG:4326',
          defaultFloorHeight: 3,
          theme: 'light',
          showCoordinatesBar: true,
        },
        groups: [{id: 'grp-base', name: 'Base', expanded: true}],
        layers: [],
        studyAreaLayerId: 'layer-study-area',
      }),
    ],
    'com-origem.geovix.json',
    {type: 'application/json'},
  );
  fireEvent.change(fileInput1, {target: {files: [savedWithOrigin]}});
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '-40.3177,-20.3166');
    assert.equal(latInput.value, '-20.316600');
    assert.equal(lonInput.value, '-40.317700');
  });

  // Abrir projeto salvo SEM origem deve manter vazio (sem usar Vitória padrão)
  fireEvent.click(screen.getByRole('button', {name: 'Abrir'}));
  const openDialog2 = await screen.findByRole('dialog');
  const fileInput2 = openDialog2.querySelector('input[type="file"]') as HTMLInputElement;
  const savedWithoutOrigin = new File(
    [
      JSON.stringify({
        id: 'proj-sem-origem',
        name: 'Projeto Sem Origem',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        viewMode: '2D',
        camera: {lng: -40.3128, lat: -20.3155, zoom: 13.5, pitch: 0, bearing: 0},
        settings: {
          basemapId: 'osm-standard',
          customBasemapUrl: '',
          nominatimEndpoint: 'https://nominatim.openstreetmap.org',
          crs: 'EPSG:4326',
          defaultFloorHeight: 3,
          theme: 'light',
          showCoordinatesBar: true,
        },
        groups: [{id: 'grp-base', name: 'Base', expanded: true}],
        layers: [],
        studyAreaLayerId: 'layer-study-area',
      }),
    ],
    'sem-origem.geovix.json',
    {type: 'application/json'},
  );
  fireEvent.change(fileInput2, {target: {files: [savedWithoutOrigin]}});
  await waitFor(() => {
    assert.equal(mapEl.getAttribute('data-iso-origin'), '');
    assert.equal(latInput.value, '');
    assert.equal(lonInput.value, '');
  });
});
