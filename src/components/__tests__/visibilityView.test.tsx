import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test, {afterEach, beforeEach} from 'node:test';
import {deflateSync} from 'node:zlib';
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
g.HTMLAnchorElement = dom.window.HTMLAnchorElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.CustomEvent = dom.window.CustomEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);

const MOCK_MAP_URL = new URL('./__mock-vis-map-viewport__.mjs', import.meta.url).href;
const MOCK_ASSET_URL = new URL('./__mock-vis-asset-url__.mjs', import.meta.url).href;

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
  toolMode,
  visibilitySettings,
  losResult,
  viewshedResult,
  intervisibilityResult,
  onPickLosObserver,
  onPickLosTarget,
  onPickViewshedObserver,
  onPickIntervisibilityPoint,
  onAddDrawnFeature,
  onToolModeChange,
  onMapReady,
}) => {
  useEffect(() => {
    const mockCanvas = document.createElement('canvas');
    mockCanvas.width = 400;
    mockCanvas.height = 300;
    mockCanvas.getContext = () => ({
      fillStyle: '#000',
      fillRect: () => {},
      font: '12px sans-serif',
      fillText: () => {},
      drawImage: () => {},
    });
    mockCanvas.toBlob = (cb) => cb(new Blob(['png'], {type: 'image/png'}));
    onMapReady({
      getBounds: () => ({
        getWest: () => -40.320,
        getSouth: () => -20.322,
        getEast: () => -40.310,
        getNorth: () => -20.312,
      }),
      getCanvas: () => mockCanvas,
    });
    return () => onMapReady(null);
  }, [onMapReady]);

  return React.createElement(
    'div',
    {'data-testid': 'mock-map-viewport'},
    React.createElement(
      'div',
      {'data-testid': 'visibility-map-summary'},
      JSON.stringify({
        toolMode,
        losObserver: visibilitySettings?.losParams?.observer ?? null,
        losTarget: visibilitySettings?.losParams?.target ?? null,
        viewshedObserver: visibilitySettings?.viewshedParams?.observer ?? null,
        intervisCount: visibilitySettings?.intervisPoints?.length ?? 0,
        hasLosResult: Boolean(losResult),
        losStatus: losResult?.status ?? null,
        hasViewshedResult: Boolean(viewshedResult),
        hasIntervisResult: Boolean(intervisibilityResult),
      }),
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'mock-pick-los-obs',
        onClick: () => {
          onPickLosObserver?.(-40.316, -20.316);
          onToolModeChange?.('select');
        },
      },
      'Mock Pick LOS Obs',
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'mock-pick-los-tgt',
        onClick: () => {
          onPickLosTarget?.(-40.312, -20.316);
          onToolModeChange?.('select');
        },
      },
      'Mock Pick LOS Tgt',
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'mock-pick-vs-obs',
        onClick: () => {
          onPickViewshedObserver?.(-40.314, -20.315);
          onToolModeChange?.('select');
        },
      },
      'Mock Pick VS Obs',
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'mock-pick-iv-pt',
        onClick: () => {
          onPickIntervisibilityPoint?.(-40.3145, -20.3155);
        },
      },
      'Mock Pick IV Pt',
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'mock-draw-study',
        onClick: () => {
          onAddDrawnFeature?.(
            {
              type: 'Feature',
              properties: {nome: 'Área Teste'},
              geometry: {
                type: 'Polygon',
                coordinates: [[
                  [-40.316, -20.317],
                  [-40.311, -20.317],
                  [-40.311, -20.313],
                  [-40.316, -20.313],
                  [-40.316, -20.317],
                ]],
              },
            },
            {asStudyArea: true},
          );
        },
      },
      'Mock Draw Study Area',
    ),
  );
};
`,
      };
    }
    return nextLoad(url, context);
  },
});

// Helper PNG Terrarium mínimo para mockar fetch
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}
function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  dv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}
function makeFlatTerrariumPng(elevM: number): ArrayBuffer {
  const w = 256;
  const h = 256;
  const rgba = new Uint8Array(w * h * 4);
  const v = elevM + 32768;
  const r = Math.floor(v / 256);
  const rem = v - r * 256;
  const gVal = Math.floor(rem);
  const bVal = Math.round((rem - gVal) * 256);
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4;
    rgba[o] = r;
    rgba[o + 1] = gVal;
    rgba[o + 2] = bVal;
    rgba[o + 3] = 255;
  }
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const scan = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y += 1) {
    const d = y * (1 + w * 4);
    scan[d] = 0;
    scan.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), d + 1);
  }
  const comp = deflateSync(scan);
  const parts = [
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(comp)),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out.buffer;
}

const React = await import('react');
const {cleanup, fireEvent, render, screen, waitFor} = await import('@testing-library/react');
const {default: App} = await import('../../App');
const {Exploded3DViewport} = await import('../exploded/Exploded3DViewport');
const {
  DEFAULT_TERRAIN_SETTINGS,
  DEFAULT_VISIBILITY_SETTINGS,
} = await import('../../constants/basemaps');
const {clearDemTileCache} = await import('../../services/elevationDem');
const {createCirclePolygon} = await import('../../utils/spatialAnalysis');

const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;
const originalFetch = globalThis.fetch;

let downloadedBlobs: Blob[] = [];

beforeEach(() => {
  downloadedBlobs = [];
  clearDemTileCache();
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    if (obj instanceof Blob) downloadedBlobs.push(obj);
    return 'blob:mock-vis-url';
  };
  URL.revokeObjectURL = () => {};
  HTMLAnchorElement.prototype.click = () => {};

  const tileBuf = makeFlatTerrariumPng(30);
  globalThis.fetch = (async () =>
    new Response(tileBuf.slice(0), {
      status: 200,
      headers: {'Content-Type': 'image/png'},
    })) as typeof fetch;
});

afterEach(() => {
  cleanup();
  clearDemTileCache();
  URL.createObjectURL = originalCreateObjectUrl;
  URL.revokeObjectURL = originalRevokeObjectUrl;
  HTMLAnchorElement.prototype.click = originalAnchorClick;
  globalThis.fetch = originalFetch;
});

test('Aba VISIBILIDADE inicia sem coordenadas definidas, calcula LOS e Viewshed e remove análises sem apagar Área de Estudo', async () => {
  render(React.createElement(App));

  // Cria uma Área de Estudo primeiro para verificar que remover visibilidade não a apaga
  fireEvent.click(screen.getByTestId('mock-draw-study'));

  const visTab = await screen.findByRole('button', {name: /^VISIBILIDADE$/i});
  fireEvent.click(visTab);

  // 1. Campos WGS84 devem iniciar vazios com placeholders ilustrativos e orientação explícita
  const obsLatInput = screen.getByLabelText('Latitude do Observador (LOS)') as HTMLInputElement;
  const obsLngInput = screen.getByLabelText('Longitude do Observador (LOS)') as HTMLInputElement;
  assert.equal(obsLatInput.value, '');
  assert.equal(obsLngInput.value, '');
  assert.equal(obsLatInput.placeholder, '-20.315570');
  assert.equal(obsLngInput.placeholder, '-40.312880');
  assert.ok(screen.getByText(/Informe as coordenadas ou selecione um ponto no mapa/i));

  let summary = JSON.parse(screen.getByTestId('visibility-map-summary').textContent || '{}');
  assert.equal(summary.losObserver, null);
  assert.equal(summary.losTarget, null);
  assert.equal(summary.viewshedObserver, null);

  // Mensagem honesta de preparação para Isovistas Urbanas 3D (Fase 7.4)
  assert.ok(screen.getByText(/Isovistas Urbanas 3D \(Preparado para Fase 7\.4\)/i));

  // 2. Seleciona observador e alvo via mapa e calcula Linha de Visada
  const pickButtons = screen.getAllByRole('button', {name: /Selecionar no Mapa/i});
  fireEvent.click(pickButtons[0]);
  summary = JSON.parse(screen.getByTestId('visibility-map-summary').textContent || '{}');
  assert.equal(summary.toolMode, 'los-observer');
  fireEvent.click(screen.getByTestId('mock-pick-los-obs'));

  fireEvent.click(screen.getAllByRole('button', {name: /Selecionar no Mapa/i})[1]);
  summary = JSON.parse(screen.getByTestId('visibility-map-summary').textContent || '{}');
  assert.equal(summary.toolMode, 'los-target');
  fireEvent.click(screen.getByTestId('mock-pick-los-tgt'));

  assert.equal(obsLatInput.value, '-20.316000');
  assert.equal(obsLngInput.value, '-40.316000');

  fireEvent.click(screen.getByRole('button', {name: /CALCULAR LINHA DE VISADA/i}));

  await waitFor(() => {
    const s = JSON.parse(screen.getByTestId('visibility-map-summary').textContent || '{}');
    assert.equal(s.hasLosResult, true);
    assert.equal(s.losStatus, 'visible');
  });

  // Perfil SVG da Linha de Visada aparece no painel
  assert.ok(screen.getByText(/Perfil da Linha de Visada/i));

  // Exportações GeoJSON, CSV e SVG funcionam
  fireEvent.click(screen.getByRole('button', {name: /^GeoJSON$/i}));
  fireEvent.click(screen.getByRole('button', {name: /^CSV$/i}));
  fireEvent.click(screen.getByRole('button', {name: /^SVG Perfil LOS$/i}));
  assert.equal(downloadedBlobs.length, 3);

  // 3. Alterna para Viewshed e calcula área visível
  fireEvent.click(screen.getByRole('button', {name: /^VIEWSHED$/i}));
  fireEvent.click(screen.getByRole('button', {name: /Selecionar no Mapa/i}));
  fireEvent.click(screen.getByTestId('mock-pick-vs-obs'));

  // Seleciona raio 250 m para execução rápida em teste
  fireEvent.click(screen.getByRole('button', {name: /^250$/i}));
  fireEvent.click(screen.getByRole('button', {name: /CALCULAR VIEWSHED/i}));

  await waitFor(() => {
    const s = JSON.parse(screen.getByTestId('visibility-map-summary').textContent || '{}');
    assert.equal(s.hasViewshedResult, true);
  });
  assert.ok(screen.getByText(/Área visível:/i));
  assert.ok(screen.getByText(/% Visível \(área válida\):/i));

  // 4. Remoção independente da visibilidade NÃO apaga a Área de Estudo
  fireEvent.click(screen.getByRole('button', {name: /REMOVER ANÁLISES DE VISIBILIDADE/i}));
  summary = JSON.parse(screen.getByTestId('visibility-map-summary').textContent || '{}');
  assert.equal(summary.hasLosResult, false);
  assert.equal(summary.hasViewshedResult, false);
  assert.equal(summary.losObserver, null);
  assert.equal(summary.viewshedObserver, null);

  // Verifica que a aba Área de Estudo continua com a área desenhada preservada
  fireEvent.click(screen.getByRole('button', {name: /^Área$/i}));
  assert.ok(
    screen.getByTitle(/Remove a geometria da Área de Estudo e sua análise estatística/i),
  );
});

test('Exploded3DViewport exibe aba Visib. com Análise Técnica (1,0x) e alerta não geográfico no modo explodido', async () => {
  const studyCircle = createCirclePolygon([-40.3128, -20.3155], 180);
  let latestVis = {...DEFAULT_VISIBILITY_SETTINGS};

  const Harness = () => {
    const [vis, setVis] = React.useState(latestVis);
    return React.createElement(Exploded3DViewport, {
      projectName: 'Vitória Visibilidade 3D',
      layers: [],
      studyFeature: studyCircle,
      crs: 'EPSG:31984',
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
      visibilitySettings: vis,
      onUpdateTerrainSettings: () => {},
      onUpdateVisibilitySettings: (patch) => {
        setVis((prev) => {
          const next = {...prev, ...patch};
          latestVis = next;
          return next;
        });
      },
      onBackTo2D: () => {},
      onStartDrawStudyArea: () => {},
      onLocateFeatureIn2D: () => {},
      onStatusMessage: () => {},
    });
  };

  render(React.createElement(Harness));

  const visTab3d = await screen.findByTitle('VISIBILIDADE');
  fireEvent.click(visTab3d);

  const techBtn = await screen.findByRole('button', {name: /Análise Técnica \(1,0x\)/i});
  const explBtn = screen.getByRole('button', {name: /Apresentação Explodida/i});
  assert.ok(techBtn);
  assert.ok(explBtn);

  fireEvent.click(explBtn);
  assert.equal(latestVis.explodedVisibilityMode, 'exploded-presentation');
  assert.ok(screen.getByText(/Modo visual com separação\/exagero ativo/i));
});
