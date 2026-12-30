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

  return React.createElement(
    'div',
    {'data-testid': 'mock-map-viewport'},
    React.createElement(
      'div',
      {'data-testid': 'active-layers-summary'},
      activeLayers.map((l) => l.name).join(' | '),
    ),
    toolMode === 'draw-circle'
      ? React.createElement(
          'button',
          {
            type: 'button',
            onClick: () =>
              onAddDrawnFeature(createCirclePolygon([-40.3128, -20.3155], 180)),
          },
          'Simular Círculo 180m no Mapa',
        )
      : null,
  );
};
`,
      };
    }
    return nextLoad(url, context);
  },
});

const React = await import('react');
const {render, screen, fireEvent, cleanup, waitFor, within} = await import(
  '@testing-library/react'
);
const {default: App} = await import('../../App');

let origFetch: typeof globalThis.fetch;

beforeEach(() => {
  dom.window.document.body.innerHTML = '';
  origFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('DadosAbertos/MapServer?')) {
      return new Response(
        JSON.stringify({
          layers: [
            {id: 20, name: 'Edificacoes', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
            {id: 19, name: 'Lotes', type: 'Feature Layer', geometryType: 'esriGeometryPolygon'},
          ],
          spatialReference: {wkid: 31984},
          maxRecordCount: 1000,
          supportedQueryFormats: 'JSON,geoJSON',
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('HubGeoweb/MapServer?')) {
      return new Response(
        JSON.stringify({
          layers: [{id: 4, name: 'Arvores', type: 'Feature Layer', geometryType: 'esriGeometryPoint'}],
          spatialReference: {wkid: 31984},
          maxRecordCount: 2000,
          supportedQueryFormats: 'JSON,geoJSON',
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('DadosAbertos/MapServer/20?')) {
      return new Response(
        JSON.stringify({
          id: 20,
          name: 'Edificacoes',
          type: 'Feature Layer',
          geometryType: 'esriGeometryPolygon',
          maxRecordCount: 1000,
          supportedQueryFormats: 'JSON, geoJSON',
          advancedQueryCapabilities: {supportsPagination: true},
          extent: {spatialReference: {wkid: 31984}},
          fields: [{name: 'OBJECTID', type: 'esriFieldTypeOID'}],
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('DadosAbertos/MapServer/20/query')) {
      if (url.includes('returnCountOnly=true')) {
        return new Response(JSON.stringify({count: 1}), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {OBJECTID: 1, height: 21},
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [-40.3131, -20.3158],
                    [-40.3127, -20.3158],
                    [-40.3127, -20.3154],
                    [-40.3131, -20.3154],
                    [-40.3131, -20.3158],
                  ],
                ],
              },
            },
          ],
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    return new Response(JSON.stringify({}), {status: 200});
  };
});

afterEach(() => {
  cleanup();
  globalThis.fetch = origFetch;
});

test('fluxo completo do modo 3D EXPLODIDO: aviso sem área, criação da área, camadas 3D, controles e retorno ao 2D preservando dados', async () => {
  render(React.createElement(App));

  // 1. Sem Área de Estudo: ao clicar em 3D EXPLODIDO, orienta o usuário sem perder o mapa
  const btnExploded = screen.getByRole('button', {name: '3D EXPLODIDO'});
  fireEvent.click(btnExploded);

  assert.ok(
    screen.getByText(/Delimite uma Área de Estudo para abrir o 3D EXPLODIDO/i),
  );

  // Volta para 2D pelo botão dedicado
  fireEvent.click(screen.getByRole('button', {name: /Voltar ao Mapa 2D/i}));

  // 2. Expande Estrutura Municipal — Vitória (ES) e conecta Edificações (PMV)
  fireEvent.click(
    screen.getByRole('button', {name: /Estrutura Municipal — Vitória \(ES\)/i}),
  );
  const labelEl = screen.getByText('Edificações', {
    selector: 'div.truncate.font-medium',
  });
  const rowEl = labelEl.closest('div.group') as HTMLElement;
  fireEvent.click(within(rowEl).getByRole('button', {name: 'Conectar'}));

  const modal = await screen.findByRole('dialog');
  await within(modal).findByText('DadosAbertos · ID 20');
  await within(modal).findByText(/Metadados validados/i);
  fireEvent.click(
    within(modal).getByRole('button', {
      name: /Conectar ao Serviço Oficial da Prefeitura/i,
    }),
  );

  await waitFor(() => {
    assert.ok(
      screen
        .getByTestId('active-layers-summary')
        .textContent?.includes('Edificações'),
    );
  });

  // 3. Delimita Área Circular no Mapa
  const drawTab = screen.getByRole('button', {name: 'Desenho'});
  fireEvent.click(drawTab);
  fireEvent.click(screen.getByRole('button', {name: /^Círculo$/i}));
  fireEvent.click(
    await screen.findByRole('button', {name: 'Simular Círculo 180m no Mapa'}),
  );

  // 4. Alterna para 3D EXPLODIDO com Área de Estudo ativa
  fireEvent.click(screen.getByRole('button', {name: '3D EXPLODIDO'}));

  // Painel CAMADAS 3D e barra de controle devem estar visíveis
  assert.ok(screen.getByRole('heading', {name: 'CAMADAS 3D'}));
  assert.ok(screen.getByText(/Disco circular · Raio 180 m/i));
  assert.ok(screen.getByText(/Superfície de referência plana \(pré-MDT\)/i));

  // Slot de Edificações possui 1 feição; Lotes sem carregamento exibe "Sem dados"
  const edifDiscRow = screen.getByTestId('exploded-disc-row-slot-buildings');
  assert.ok(edifDiscRow.textContent?.includes('1 feições'));

  const lotesDiscRow = screen.getByTestId('exploded-disc-row-slot-parcels');
  assert.ok(lotesDiscRow.textContent?.includes('Sem dados'));

  // 5. Testa EMPILHAR CAMADAS, EXPLODIR CAMADAS, ALINHAR CAMADAS AO TERRENO, ISOLAR TERRENO + slider de separação
  fireEvent.click(screen.getByRole('button', {name: /EMPILHAR CAMADAS/i}));
  fireEvent.click(screen.getByRole('button', {name: /EXPLODIR CAMADAS/i}));

  const alignBtn = screen.getByRole('button', {name: 'ALINHAR CAMADAS AO TERRENO'});
  fireEvent.click(alignBtn);
  assert.equal(alignBtn.getAttribute('aria-pressed'), 'true');

  const isolateBtn = screen.getByRole('button', {name: 'ISOLAR TERRENO'});
  fireEvent.click(isolateBtn);
  assert.equal(isolateBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(alignBtn.getAttribute('aria-pressed'), 'false');
  const panelRestoreBtn = screen.getByRole('button', {name: 'Mostrar todas as camadas'});
  fireEvent.click(panelRestoreBtn);
  assert.equal(isolateBtn.getAttribute('aria-pressed'), 'false');
  assert.ok(screen.getByRole('button', {name: 'Isolar terreno'}));

  const sepSlider = screen.getByLabelText('Separação vertical global') as HTMLInputElement;
  fireEvent.change(sepSlider, {target: {value: '80'}});
  assert.equal(sepSlider.value, '80');

  // 6. Seleciona outro disco e volta para Edificações, ajustando offset individual sem afetar demais camadas
  fireEvent.click(within(lotesDiscRow).getByText('Lotes'));
  assert.ok(within(lotesDiscRow).getByLabelText('Deslocamento vertical de Lotes'));

  fireEvent.click(within(edifDiscRow).getByText('Edificações'));
  const offsetSlider = within(edifDiscRow).getByLabelText(
    'Deslocamento vertical de Edificações',
  ) as HTMLInputElement;
  fireEvent.change(offsetSlider, {target: {value: '30'}});
  assert.equal(offsetSlider.value, '30');

  // Reordena pilha e alterna visibilidade + projeção Ortográfica / Perspectiva
  fireEvent.click(screen.getByRole('button', {name: 'Descer Edificações na pilha'}));
  fireEvent.click(screen.getByRole('button', {name: 'Ocultar Edificações'}));
  fireEvent.click(screen.getByRole('button', {name: 'Exibir Edificações'}));
  fireEvent.click(screen.getByRole('button', {name: 'Ortográfica'}));
  fireEvent.click(screen.getByRole('button', {name: 'Perspectiva'}));

  // Botão IDENTIFICAR FEIÇÃO visível e alterna para aba INFORMAÇÕES DA FEIÇÃO
  const identifyBtn = screen.getByRole('button', {name: /IDENTIFICAR FEIÇÃO/i});
  fireEvent.click(identifyBtn);
  assert.equal(identifyBtn.getAttribute('aria-pressed'), 'true');
  assert.ok(screen.getByText(/Ferramenta IDENTIFICAR FEIÇÃO ativa/i));
  fireEvent.click(screen.getByRole('button', {name: /^Feição$/i}));
  assert.ok(screen.getByRole('heading', {name: 'INFORMAÇÕES DA FEIÇÃO'}));

  // Botão Exportar GLB ativo abre o diálogo de exportação 3D GLB/glTF
  const glbBtn = screen.getByRole('button', {name: /Exportar GLB/i}) as HTMLButtonElement;
  assert.equal(glbBtn.disabled, false);
  fireEvent.click(glbBtn);
  assert.ok(screen.getByRole('dialog'));
  assert.ok(screen.getByRole('heading', {name: /Exportar Modelo 3D \(GLB \/ glTF\)/i}));
  fireEvent.click(screen.getByRole('button', {name: 'Fechar janela de exportação 3D'}));

  // 7. Retorna para 2D e remove Área de Estudo: camadas carregadas permanecem intactas
  fireEvent.click(screen.getByRole('button', {name: '2D'}));
  assert.ok(
    screen.getByTestId('active-layers-summary').textContent?.includes('Edificações'),
  );

  const removeStudyBtns = screen.getAllByRole('button', {
    name: /REMOVER ÁREA DE ESTUDO/i,
  });
  fireEvent.click(removeStudyBtns[0]);

  // Ao voltar para 3D EXPLODIDO após remoção da Área de Estudo, exige nova delimitação
  fireEvent.click(screen.getByRole('button', {name: '3D EXPLODIDO'}));
  assert.ok(
    screen.getByText(/Delimite uma Área de Estudo para abrir o 3D EXPLODIDO/i),
  );
});

test('Fase 3.1 UI: painel INFORMAÇÕES DA FEIÇÃO exibe área original vs recortada, atributos resumidos/completos, multi-seleção, fallback Não informado e LOCALIZAR NO MAPA 2D', async () => {
  const {ExplodedFeaturePanel} = await import('../exploded/ExplodedFeaturePanel');
  const {buildExplodedDiscsAndDatasets} = await import('../../utils/explodedCoordinates');
  const {DEFAULT_LAYER_STYLE} = await import('../../constants/basemaps');

  const studyPoly = {
    type: 'Feature' as const,
    properties: {nome: 'Área Teste'},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [-40.3138, -20.3165],
          [-40.3118, -20.3165],
          [-40.3118, -20.3145],
          [-40.3138, -20.3145],
          [-40.3138, -20.3165],
        ],
      ],
    },
  };

  const lotLayer = {
    id: 'mun-lotes',
    name: 'Lotes',
    kind: 'vector' as const,
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          properties: {
            OBJECTID: 301,
            inscricao: '0123456',
            bairro: 'Praia do Suá',
            zoneamento: '',
            observacao_extra: 'Registro complementar',
          },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [-40.3149, -20.3161],
                [-40.3125, -20.3161],
                [-40.3125, -20.3155],
                [-40.3149, -20.3155],
                [-40.3149, -20.3161],
              ],
            ],
          },
        },
      ],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=' as const, value: ''},
    metadata: {
      sourceName: 'Prefeitura de Vitória — DadosAbertos',
      sourceOrigin: 'vitoria-pmv' as const,
      loadedAt: '2026-05-10T14:30:00Z',
      originalCrs: 'EPSG:4326',
      fieldAliases: {inscricao: 'Inscrição Municipal (PMV)'},
    },
  };

  const treeLayer = {
    id: 'mun-arborizacao',
    name: 'Arborização urbana',
    kind: 'vector' as const,
    groupId: 'grp-pmv',
    visible: true,
    isConnected: true,
    data: {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          properties: {codArvore: 'ARV-88'},
          geometry: {type: 'Point' as const, coordinates: [-40.3129, -20.3153]},
        },
      ],
    },
    style: {...DEFAULT_LAYER_STYLE},
    defaultStyle: {...DEFAULT_LAYER_STYLE},
    filter: {enabled: false, field: '', operator: '=' as const, value: ''},
    metadata: {
      sourceName: 'Prefeitura de Vitória — HubGeoweb',
      sourceOrigin: 'vitoria-pmv' as const,
      loadedAt: '2026-05-10T14:35:00Z',
      originalCrs: 'EPSG:4326',
    },
  };

  const built = buildExplodedDiscsAndDatasets([lotLayer, treeLayer], studyPoly);
  const pickedLot = {
    ...built.datasetsByDiscId['slot-parcels'].polygons[0].pickMeta,
    object3dId: 'mesh-parcels',
  };
  const pickedTree = {
    ...built.datasetsByDiscId['slot-trees'].points[0].pickMeta,
    object3dId: 'mesh-trees',
  };

  let locatedIn2D: unknown = null;
  let clearedCount = 0;

  const {rerender} = render(
    React.createElement(ExplodedFeaturePanel, {
      selectedFeatures: [pickedLot, pickedTree],
      activeIndex: 0,
      crs: 'EPSG:31984',
      onSelectActiveIndex: () => {},
      onRemoveFeatureFromSelection: () => {},
      onClearSelection: () => {
        clearedCount += 1;
      },
      onLocateIn2D: (feat: unknown) => {
        locatedIn2D = feat;
      },
      onExportCsv: () => {},
      onMergeFetchedProperties: () => {},
    }),
  );

  // Multi-seleção com contagem e camadas
  assert.ok(screen.getByText(/Seleção múltipla \(2 feições\)/i));
  assert.ok(screen.getByText(/Lotes, Arborização urbana/i));

  // Lote recortado diferencia área original vs área dentro da Área de Estudo
  assert.ok(screen.getByText(/Área original da feição/i));
  assert.ok(screen.getByText(/Área dentro da Área de Estudo/i));
  assert.ok(screen.getByText('Praia do Suá'));
  assert.ok(screen.getByText('Inscrição Municipal (PMV)'));

  // Alterna para Todos os atributos e valida campo vazio como "Não informado"
  fireEvent.click(screen.getByRole('button', {name: /Todos os atributos/i}));
  assert.ok(screen.getByText('observacao_extra'));
  assert.ok(screen.getByText('Registro complementar'));
  assert.ok(screen.getAllByText('Não informado').length >= 1);

  // Botão LOCALIZAR NO MAPA 2D dispara callback com a feição selecionada
  fireEvent.click(screen.getByRole('button', {name: /LOCALIZAR NO MAPA 2D/i}));
  assert.equal((locatedIn2D as {featureId?: string} | null)?.featureId, '301');

  // Árvore sem altura/copa informadas mostra aviso honesto e Não informado
  rerender(
    React.createElement(ExplodedFeaturePanel, {
      selectedFeatures: [pickedLot, pickedTree],
      activeIndex: 1,
      crs: 'EPSG:4326',
      onSelectActiveIndex: () => {},
      onRemoveFeatureFromSelection: () => {},
      onClearSelection: () => {
        clearedCount += 1;
      },
      onLocateIn2D: () => {},
      onExportCsv: () => {},
      onMergeFetchedProperties: () => {},
    }),
  );
  assert.ok(screen.getByText(/Simbologia 3D padronizada/i));
  assert.ok(screen.getAllByText('Não informado').length >= 2);

  fireEvent.click(screen.getByRole('button', {name: /LIMPAR SELEÇÃO/i}));
  assert.equal(clearedCount, 1);
});
