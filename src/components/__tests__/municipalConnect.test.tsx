import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test, {afterEach, beforeEach} from 'node:test';
import {JSDOM} from 'jsdom';

// Configurar JSDOM antes de importar @testing-library/react e App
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

const MOCK_MAP_URL = new URL('./__mock-map-viewport__.mjs', import.meta.url).href;
const MOCK_ASSET_URL = new URL('./__mock-asset-url__.mjs', import.meta.url).href;

// Substituir MapViewport (WebGL/MapLibre) por stub DOM que expõe as camadas ativas e bounds de Vitória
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
export const MapViewport = ({layers, onMapReady}) => {
  useEffect(() => {
    onMapReady({
      getBounds: () => ({
        getWest: () => -40.325,
        getSouth: () => -20.325,
        getEast: () => -40.300,
        getNorth: () => -20.305,
      }),
      getCanvas: () => null,
    });
    return () => onMapReady(null);
  }, [onMapReady]);

  const activeLayers = (layers || []).filter((l) => l.visible && l.isConnected);
  return React.createElement(
    'div',
    {'data-testid': 'mock-map-viewport'},
    activeLayers.map((l) =>
      React.createElement(
        'div',
        {
          key: l.id,
          'data-testid': 'map-layer-' + l.id,
          'data-symbology': l.style?.symbologyMode || 'simple',
          'data-class-field': l.style?.classificationField || '',
          'data-category-rules': String(l.style?.categoryRules?.length || 0),
        },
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

function installVitoriaArcGisMockFetch() {
  const requests: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    requests.push(url);

    // 1. Service discovery DadosAbertos
    if (url.includes('/Opendata/DadosAbertos/MapServer?')) {
      return jsonResponse({
        serviceDescription: 'Dados Abertos PMV',
        layers: [
          {id: 0, name: 'Equipamento Público', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
          {id: 1, name: 'Ponto de ônibus', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
          {id: 5, name: 'Bairro', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          {id: 19, name: 'Parcelamento - Lote', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          {id: 20, name: 'Edificações', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          {id: 21, name: 'Parcelamento - Quadra', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
        ],
      });
    }

    // 2. Service discovery HubGeoweb
    if (url.includes('/Opendata/HubGeoweb/MapServer?')) {
      return jsonResponse({
        serviceDescription: 'Hub Geoweb PMV',
        layers: [
          {id: 4, name: 'Árvore', type: 'Feature Layer', geometryType: 'esriGeometryPoint'},
          {id: 38, name: 'Parque e área protegida', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          {id: 57, name: 'Região administrativa - Lei 8611-13', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          {id: 58, name: 'Zoneamento urbanístico - PDU 2018', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
        ],
      });
    }

    // 3. Layer metadata: DadosAbertos ID 19 (Lotes)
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

    // 4. Layer query: DadosAbertos ID 19 (Lotes)
    if (url.includes('/Opendata/DadosAbertos/MapServer/19/query?')) {
      if (url.includes('returnCountOnly=true')) {
        return jsonResponse({count: 2});
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {OBJECTID: 101, inscricao: '0101001', bairro: 'Centro'},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.318, -20.319],
                  [-40.316, -20.319],
                  [-40.316, -20.317],
                  [-40.318, -20.317],
                  [-40.318, -20.319],
                ],
              ],
            },
          },
          {
            type: 'Feature',
            properties: {OBJECTID: 102, inscricao: '0101002', bairro: 'Centro'},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.315, -20.318],
                  [-40.313, -20.318],
                  [-40.313, -20.316],
                  [-40.315, -20.316],
                  [-40.315, -20.318],
                ],
              ],
            },
          },
        ],
      });
    }

    // 5. Layer metadata: DadosAbertos ID 20 (Edificações)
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

    // 6. Layer query: DadosAbertos ID 20 (Edificações)
    if (url.includes('/Opendata/DadosAbertos/MapServer/20/query?')) {
      if (url.includes('returnCountOnly=true')) {
        return jsonResponse({count: 2});
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {OBJECTID: 201, alt_med: 12.5, uso: 'residential'},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.3175, -20.3185],
                  [-40.3165, -20.3185],
                  [-40.3165, -20.3175],
                  [-40.3175, -20.3175],
                  [-40.3175, -20.3185],
                ],
              ],
            },
          },
          {
            type: 'Feature',
            properties: {OBJECTID: 202, alt_med: 9.0, uso: 'commercial'},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.3145, -20.3175],
                  [-40.3135, -20.3175],
                  [-40.3135, -20.3165],
                  [-40.3145, -20.3165],
                  [-40.3145, -20.3175],
                ],
              ],
            },
          },
        ],
      });
    }

    // 7. Layer metadata: DadosAbertos ID 5 (Bairros)
    if (url.includes('/Opendata/DadosAbertos/MapServer/5?')) {
      return jsonResponse({
        id: 5,
        name: 'Bairro',
        type: 'Feature Layer',
        geometryType: 'esriGeometryPolygon',
        maxRecordCount: 1000,
        supportedQueryFormats: 'JSON, geoJSON',
        advancedQueryCapabilities: {supportsPagination: true},
        extent: {spatialReference: {wkid: 31984}},
      });
    }

    // 8. Layer query: DadosAbertos ID 5 (Bairros)
    if (url.includes('/Opendata/DadosAbertos/MapServer/5/query?')) {
      if (url.includes('returnCountOnly=true')) {
        return jsonResponse({count: 1});
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {OBJECTID: 501, nome: 'Centro'},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.322, -20.322],
                  [-40.305, -20.322],
                  [-40.305, -20.310],
                  [-40.322, -20.310],
                  [-40.322, -20.322],
                ],
              ],
            },
          },
        ],
      });
    }

    // 9. Layer metadata: DadosAbertos ID 21 (Quadras)
    if (url.includes('/Opendata/DadosAbertos/MapServer/21?')) {
      return jsonResponse({
        id: 21,
        name: 'Parcelamento - Quadra',
        type: 'Feature Layer',
        geometryType: 'esriGeometryPolygon',
        maxRecordCount: 1000,
        supportedQueryFormats: 'JSON, geoJSON',
        advancedQueryCapabilities: {supportsPagination: true},
        extent: {spatialReference: {wkid: 31984}},
      });
    }

    // 10. Layer metadata: HubGeoweb ID 38 (Unidades de conservação)
    if (url.includes('/Opendata/HubGeoweb/MapServer/38?')) {
      return jsonResponse({
        id: 38,
        name: 'Parque e área protegida',
        type: 'Feature Layer',
        geometryType: 'esriGeometryPolygon',
        maxRecordCount: 2000,
        supportedQueryFormats: 'JSON, geoJSON',
        advancedQueryCapabilities: {supportsPagination: true},
        extent: {spatialReference: {wkid: 31984}},
      });
    }

    // 11. Layer metadata: HubGeoweb ID 58 (Zoneamento Urbanístico — PDU 2018)
    if (url.includes('/Opendata/HubGeoweb/MapServer/58?')) {
      return jsonResponse({
        id: 58,
        name: 'Zoneamento urbanístico - PDU 2018',
        description: 'Zoneamento conforme Lei nº 6.705/2006 e atualizações cadastrais.',
        type: 'Feature Layer',
        geometryType: 'esriGeometryPolygon',
        maxRecordCount: 2000,
        supportedQueryFormats: 'JSON, geoJSON',
        advancedQueryCapabilities: {supportsPagination: true},
        extent: {spatialReference: {wkid: 31984}},
        fields: [
          {name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID'},
          {name: 'sigla', type: 'esriFieldTypeString', alias: 'Sigla da Zona'},
          {name: 'nome', type: 'esriFieldTypeString', alias: 'Denominação'},
          {name: 'ano', type: 'esriFieldTypeInteger', alias: 'Ano'},
          {name: 'ZEIU', type: 'esriFieldTypeString', alias: 'ZEIU'},
          {name: 'IDZona', type: 'esriFieldTypeInteger', alias: 'ID da Zona'},
          {name: 'linkTabela', type: 'esriFieldTypeString', alias: 'Tabela Oficial'},
        ],
        drawingInfo: {
          renderer: {
            type: 'uniqueValue',
            field1: 'sigla',
            uniqueValueInfos: [
              {
                value: 'ZOC 1',
                label: 'ZOC 1 — Zona de Ocupação Controlada',
                symbol: {
                  color: [245, 158, 11, 180],
                  outline: {color: [30, 41, 59, 255], width: 1.5},
                },
              },
              {
                value: 'ZPA 1',
                label: 'ZPA 1 — Zona de Proteção Ambiental',
                symbol: {
                  color: [22, 163, 74, 180],
                  outline: {color: [30, 41, 59, 255], width: 1.5},
                },
              },
            ],
          },
        },
      });
    }

    // 12. Layer query: HubGeoweb ID 58 (paginada: página 1 -> exceededTransferLimit, página 2 -> final)
    if (url.includes('/Opendata/HubGeoweb/MapServer/58/query?')) {
      if (url.includes('returnCountOnly=true')) {
        return jsonResponse({count: 2});
      }
      if (url.includes('resultOffset=0')) {
        return jsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 5801,
                sigla: 'ZOC 1',
                nome: 'Zona de Ocupação Controlada 1',
                ano: 2018,
                ZEIU: 'Não',
                IDZona: 12,
                linkTabela: 'https://gis.vitoria.es.gov.br/tabelas/zoc1.pdf',
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [-40.322, -20.322],
                    [-40.317, -20.322],
                    [-40.317, -20.310],
                    [-40.322, -20.310],
                    [-40.322, -20.322],
                  ],
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({
        type: 'FeatureCollection',
        exceededTransferLimit: false,
        features: [
          {
            type: 'Feature',
            properties: {
              OBJECTID: 5802,
              sigla: 'ZPA 1',
              nome: 'Zona de Proteção Ambiental 1',
              ano: 2018,
              ZEIU: 'Não',
              IDZona: 25,
              linkTabela: 'https://gis.vitoria.es.gov.br/tabelas/zpa1.pdf',
            },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-40.317, -20.322],
                  [-40.305, -20.322],
                  [-40.305, -20.310],
                  [-40.317, -20.310],
                  [-40.317, -20.322],
                ],
              ],
            },
          },
        ],
      });
    }

    return jsonResponse({error: {message: `URL não mapeada no mock: ${url}`}}, 404);
  }) as typeof fetch;

  return requests;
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

test('Botão Conectar de Lotes, Edificações e Bairros abre modal oficial vs local, carrega feições do ArcGIS REST de Vitória e atualiza mapa e Análise da Área', async () => {
  const requests = installVitoriaArcGisMockFetch();

  render(<App />);

  assert.ok(screen.getByText('GeoVix'));
  assert.equal(screen.queryByText(/GeoArch Open/i), null);

  // Aguardar descoberta automática dos serviços de Vitória
  await waitFor(() => {
    assert.ok(requests.some((u) => u.includes('/Opendata/DadosAbertos/MapServer?')));
  });

  // 1. Delimitar uma Área de Estudo em Vitória pela aba Desenho -> Por coordenadas
  fireEvent.click(screen.getByRole('button', {name: 'Desenho'}));
  fireEvent.click(screen.getByRole('button', {name: 'Por coordenadas'}));
  fireEvent.click(screen.getByRole('button', {name: 'Definir Retângulo da Área'}));

  await screen.findByText('ANÁLISE DA ÁREA');

  // 2. Voltar à aba Camadas e expandir Estrutura Municipal — Vitória (ES)
  fireEvent.click(screen.getByRole('button', {name: 'Camadas'}));
  const municipalGroupBtn = screen.getByRole('button', {
    name: /Estrutura Municipal — Vitória \(ES\)/i,
  });
  fireEvent.click(municipalGroupBtn);

  // 3. Clicar em "Conectar" na camada Lotes
  clickConnectOnMunicipalLayer('Lotes');

  const modal = await screen.findByRole('dialog');
  // Deve exibir as duas opções (A e B) e NÃO abrir o ImportModal direto
  assert.ok(
    within(modal).getByText(/A\) Conectar ao Serviço Oficial da Prefeitura de Vitória/i),
  );
  assert.ok(within(modal).getByText(/B\) Importar Arquivo do Computador/i));
  assert.equal(
    screen.queryByText(/Arraste arquivos vetoriais ou selecione do computador/i),
    null,
  );

  // Confirmar validação automática do ID 19 (Parcelamento - Lote)
  await within(modal).findByText('DadosAbertos · ID 19');
  await within(modal).findByText(/Metadados validados/i);

  // Conectar Lotes via serviço oficial
  fireEvent.click(
    within(modal).getByRole('button', {name: /Conectar ao Serviço Oficial da Prefeitura/i}),
  );

  // Aguardar camada Lotes aparecer conectada no mapa e na Análise da Área
  await waitFor(() => {
    const mapLayer = screen.getByTestId('map-layer-mun-lotes');
    assert.match(mapLayer.textContent ?? '', /^Lotes\|2\|vitoria-pmv$/);
  });

  await waitFor(() => {
    assert.ok(screen.getByText(/Prefeitura de Vitória · fonte oficial · 2 feições/i));
  });

  // Confirmar que 3. Lotes e Quadras foi atualizado na Análise da Área
  const lotesSection = screen.getByText('Lotes recortados:').parentElement;
  assert.ok(lotesSection);
  assert.ok(within(lotesSection).getByText('2'));

  // 4. Testar Edificações (DadosAbertos ID 20)
  clickConnectOnMunicipalLayer('Edificações');
  const edifModal = await screen.findByRole('dialog');
  await within(edifModal).findByText('DadosAbertos · ID 20');
  await within(edifModal).findByText(/Metadados validados/i);
  fireEvent.click(
    within(edifModal).getByRole('button', {name: /Conectar ao Serviço Oficial da Prefeitura/i}),
  );

  await waitFor(() => {
    const mapLayer = screen.getByTestId('map-layer-mun-edificacoes');
    assert.match(mapLayer.textContent ?? '', /^Edificações\|2\|vitoria-pmv$/);
  });

  const edifSection = screen.getByText('Edificações recortadas:').parentElement;
  assert.ok(edifSection);
  assert.ok(within(edifSection).getByText('2'));

  // 5. Testar Bairros (DadosAbertos ID 5)
  clickConnectOnMunicipalLayer('Bairros');
  const bairrosModal = await screen.findByRole('dialog');
  await within(bairrosModal).findByText('DadosAbertos · ID 5');
  await within(bairrosModal).findByText(/Metadados validados/i);
  fireEvent.click(
    within(bairrosModal).getByRole('button', {
      name: /Conectar ao Serviço Oficial da Prefeitura/i,
    }),
  );

  await waitFor(() => {
    const mapLayer = screen.getByTestId('map-layer-mun-bairros');
    assert.match(mapLayer.textContent ?? '', /^Bairros\|1\|vitoria-pmv$/);
  });

  // Confirmar rastreabilidade em Origem dos Dados Analisados
  await waitFor(() => {
    const originHeader = screen.getByText('Origem dos Dados Analisados');
    const originSection = originHeader.closest('section');
    assert.ok(originSection);
    assert.ok(within(originSection).getByText('Lotes'));
    assert.ok(within(originSection).getByText('Edificações'));
    assert.ok(within(originSection).getByText('Bairros'));
  });

  // 6. Testar Opção B (Importar arquivo do computador) em Quadras
  clickConnectOnMunicipalLayer('Quadras');
  const quadrasModal = await screen.findByRole('dialog');
  await within(quadrasModal).findByText('DadosAbertos · ID 21');
  fireEvent.click(within(quadrasModal).getByRole('button', {name: 'Importar arquivo do computador'}));

  // Agora sim deve abrir o ImportModal preservado como alternativa manual
  await screen.findByText(/Arraste arquivos vetoriais ou selecione do computador/i);
});

test('Grupo Estrutura Municipal possui 15 camadas (inclui Zoneamento PDU 2018, sem Áreas verdes) e preserva Unidades de conservação', async () => {
  const requests = installVitoriaArcGisMockFetch();

  render(<App />);

  await waitFor(() => {
    assert.ok(requests.some((u) => u.includes('/Opendata/HubGeoweb/MapServer?')));
  });

  const municipalGroupBtn = screen.getByRole('button', {
    name: /Estrutura Municipal — Vitória \(ES\)/i,
  });
  assert.ok(within(municipalGroupBtn).getByText('15'));

  fireEvent.click(municipalGroupBtn);

  assert.equal(
    screen.queryByText('Áreas verdes', {selector: 'div.truncate.font-medium'}),
    null,
  );
  assert.ok(
    screen.getByText('Unidades de conservação', {selector: 'div.truncate.font-medium'}),
  );
  assert.ok(
    screen.getByText('Zoneamento Urbanístico — PDU 2018', {selector: 'div.truncate.font-medium'}),
  );

  clickConnectOnMunicipalLayer('Unidades de conservação');
  const modal = await screen.findByRole('dialog');
  await within(modal).findByText('HubGeoweb · ID 38');
  await within(modal).findByText(/Metadados validados/i);
});

test('Conecta Zoneamento Urbanístico — PDU 2018 (HubGeoweb ID 58), aplica simbologia categorizada por sigla e cruza lote em 2 zonas', async () => {
  const requests = installVitoriaArcGisMockFetch();

  render(<App />);

  await waitFor(() => {
    assert.ok(requests.some((u) => u.includes('/Opendata/HubGeoweb/MapServer?')));
  });

  // 1. Delimitar Área de Estudo padrão (-40.322..-40.305, -20.322..-20.310)
  fireEvent.click(screen.getByRole('button', {name: 'Desenho'}));
  fireEvent.click(screen.getByRole('button', {name: 'Por coordenadas'}));
  fireEvent.click(screen.getByRole('button', {name: 'Definir Retângulo da Área'}));
  await screen.findByText('ANÁLISE DA ÁREA');

  // 2. Conectar Lotes (o lote 0101001 vai de -40.318 a -40.316, cruzando a divisa -40.317 entre ZOC 1 e ZPA 1)
  fireEvent.click(screen.getByRole('button', {name: 'Camadas'}));
  fireEvent.click(
    screen.getByRole('button', {name: /Estrutura Municipal — Vitória \(ES\)/i}),
  );
  clickConnectOnMunicipalLayer('Lotes');
  const lotesModal = await screen.findByRole('dialog');
  await within(lotesModal).findByText('DadosAbertos · ID 19');
  fireEvent.click(
    within(lotesModal).getByRole('button', {name: /Conectar ao Serviço Oficial da Prefeitura/i}),
  );
  await waitFor(() => {
    assert.ok(screen.getByTestId('map-layer-mun-lotes'));
  });

  // 3. Conectar Zoneamento Urbanístico — PDU 2018 (HubGeoweb ID 58, paginado)
  clickConnectOnMunicipalLayer('Zoneamento Urbanístico — PDU 2018');
  const zonModal = await screen.findByRole('dialog');
  await within(zonModal).findByText('HubGeoweb · ID 58');
  await within(zonModal).findByText(/Metadados validados/i);
  fireEvent.click(
    within(zonModal).getByRole('button', {name: /Conectar ao Serviço Oficial da Prefeitura/i}),
  );

  await waitFor(() => {
    const zonMapLayer = screen.getByTestId('map-layer-mun-zoneamento');
    assert.match(
      zonMapLayer.textContent ?? '',
      /^Zoneamento Urbanístico — PDU 2018\|2\|vitoria-pmv$/,
    );
    assert.equal(zonMapLayer.getAttribute('data-symbology'), 'categorized');
    assert.equal(zonMapLayer.getAttribute('data-class-field'), 'sigla');
    assert.equal(zonMapLayer.getAttribute('data-category-rules'), '2');
  });

  // 4. Confirmar análise de zoneamento e cruzamento multi-zona do lote 0101001 no painel direito
  await waitFor(() => {
    assert.ok(screen.getByText('2 zona(s)'));
    assert.ok(screen.getAllByText('ZOC 1').length >= 2);
    assert.ok(screen.getAllByText('ZPA 1').length >= 2);
    const parcelZoningTitle = screen.getByText('Cruzamento Lotes × Zoneamento');
    const parcelZoningCard = parcelZoningTitle.parentElement?.parentElement;
    assert.ok(parcelZoningCard);
    assert.ok(within(parcelZoningCard as HTMLElement).getByText('Lote 0101001'));
    assert.ok(within(parcelZoningCard as HTMLElement).getByText('ZOC 1'));
    assert.ok(within(parcelZoningCard as HTMLElement).getByText('ZPA 1'));
    assert.ok(screen.getByText(/Lei nº 6\.705\/2006/i));
  });
});

