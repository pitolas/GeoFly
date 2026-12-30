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
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.CustomEvent = dom.window.CustomEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);

const MOCK_MAP_URL = new URL('./__mock-terrain-map-viewport__.mjs', import.meta.url).href;
const MOCK_ASSET_URL = new URL('./__mock-terrain-asset-url__.mjs', import.meta.url).href;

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
  viewMode,
  toolMode,
  terrainSettings,
  elevationSample,
  topographicProfile,
  profileHoverSample,
  profileSelectedSample,
  onMapReady,
  onAddDrawnFeature,
  onQueryElevation,
  onFinishProfileLine,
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
      {'data-testid': 'terrain-state-summary'},
      JSON.stringify({
        viewMode,
        enabled: Boolean(terrainSettings?.enabled),
        exaggeration: terrainSettings?.exaggeration,
        hillshadeEnabled: Boolean(terrainSettings?.hillshadeEnabled),
        profileId: topographicProfile?.id ?? null,
        hoverDist: profileHoverSample?.distanceMeters ?? null,
        selectedDist: profileSelectedSample?.distanceMeters ?? null,
        activeLayerIds: activeLayers.map((l) => l.id),
      }),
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
    toolMode === 'elevation-query'
      ? React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => onQueryElevation(-40.3128, -20.3155),
          },
          'Simular Clique Altitude',
        )
      : null,
    toolMode === 'draw-profile'
      ? React.createElement(
          'button',
          {
            type: 'button',
            onClick: () =>
              onFinishProfileLine([
                [-40.314, -20.316],
                [-40.312, -20.316],
              ]),
          },
          'Simular Traçado Perfil',
        )
      : null,
    elevationSample
      ? React.createElement(
          'div',
          {'data-testid': 'elevation-query-card'},
          elevationSample.elevationMeters !== null
            ? String(elevationSample.elevationMeters) + ' m'
            : 'Altitude indisponível',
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

function makeConstantTerrariumPng(elevM: number): ArrayBuffer {
  const v = elevM + 32768;
  const r = Math.floor(v / 256);
  const rem = v - r * 256;
  const g = Math.floor(rem);
  const b = Math.round((rem - g) * 256);
  const w = 256;
  const h = 256;
  const scanlines = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y += 1) {
    const row = y * (1 + w * 4);
    scanlines[row] = 0;
    for (let x = 0; x < w; x += 1) {
      const p = row + 1 + x * 4;
      scanlines[p] = r;
      scanlines[p + 1] = g;
      scanlines[p + 2] = b;
      scanlines[p + 3] = 255;
    }
  }
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(deflateSync(scanlines))),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

const React = await import('react');
const {render, screen, fireEvent, cleanup, waitFor} = await import('@testing-library/react');
const {clearDemTileCache} = await import('../../services/elevationDem');
const {default: App} = await import('../../App');
const {ExplodedLayerPanel} = await import('../exploded/ExplodedLayerPanel');
const {DEFAULT_TERRAIN_SETTINGS} = await import('../../constants/basemaps');
const {DEFAULT_EXPLODED_SETTINGS, buildExplodedDiscsAndDatasets} = await import(
  '../../utils/explodedCoordinates'
);

let origFetch: typeof globalThis.fetch;
let failDemRequests = false;

beforeEach(() => {
  dom.window.document.body.innerHTML = '';
  clearDemTileCache();
  failDemRequests = false;
  origFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('elevation-tiles-prod/terrarium')) {
      if (failDemRequests) {
        return new Response(null, {status: 500});
      }
      return new Response(makeConstantTerrariumPng(54.2), {
        status: 200,
        headers: {'content-type': 'image/png'},
      });
    }
    if (url.includes('DadosAbertos/MapServer?')) {
      return new Response(
        JSON.stringify({layers: [], spatialReference: {wkid: 31984}, maxRecordCount: 1000}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('HubGeoweb/MapServer?')) {
      return new Response(
        JSON.stringify({layers: [], spatialReference: {wkid: 31984}, maxRecordCount: 2000}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    return new Response('{}', {status: 404});
  };
});

afterEach(() => {
  cleanup();
  globalThis.fetch = origFetch;
});

test('Fase 5 UI: ativar/desativar Relevo 3D, consulta pontual DEM + indisponibilidade, perfil interativo e REMOVER PERFIL preservando Área de Estudo', async () => {
  render(React.createElement(App));

  // Desenhar Área de Estudo para garantir que REMOVER PERFIL a preserva depois
  fireEvent.click(screen.getByRole('button', {name: 'Desenho'}));
  fireEvent.click(screen.getByRole('button', {name: /Círculo/i}));
  fireEvent.click(screen.getByRole('button', {name: /Simular Círculo 180m no Mapa/i}));
  await waitFor(() => {
    const summary = JSON.parse(screen.getByTestId('terrain-state-summary').textContent || '{}');
    assert.ok(summary.activeLayerIds.includes('layer-study-area'));
  });

  // Abrir aba Terreno no painel direito
  fireEvent.click(screen.getByRole('button', {name: 'Terreno'}));

  // 1) ATIVAR RELEVO 3D, EXAGERO VERTICAL, SOMBREAMENTO e DESATIVAR RELEVO 3D
  fireEvent.click(screen.getByRole('button', {name: 'ATIVAR RELEVO 3D'}));
  await waitFor(() => {
    const summary = JSON.parse(screen.getByTestId('terrain-state-summary').textContent || '{}');
    assert.equal(summary.enabled, true);
    assert.equal(summary.viewMode, '3D');
  });

  const exagSlider = screen.getByLabelText('EXAGERO VERTICAL') as HTMLInputElement;
  fireEvent.change(exagSlider, {target: {value: '3.5'}});
  const hillshadeCheck = screen.getByLabelText(/SOMBREAMENTO DO TERRENO/i) as HTMLInputElement;
  fireEvent.click(hillshadeCheck);

  await waitFor(() => {
    const summary = JSON.parse(screen.getByTestId('terrain-state-summary').textContent || '{}');
    assert.equal(summary.exaggeration, 3.5);
    assert.equal(summary.hillshadeEnabled, true);
  });

  fireEvent.click(screen.getByRole('button', {name: 'DESATIVAR RELEVO 3D'}));
  await waitFor(() => {
    const summary = JSON.parse(screen.getByTestId('terrain-state-summary').textContent || '{}');
    assert.equal(summary.enabled, false);
  });

  // 2) CONSULTAR ALTITUDE (sucesso DEM + erro -> Altitude indisponível)
  fireEvent.click(screen.getByRole('button', {name: 'CONSULTAR ALTITUDE'}));
  fireEvent.click(screen.getByRole('button', {name: 'Simular Clique Altitude'}));

  await waitFor(() => {
    assert.match(screen.getByTestId('elevation-query-card').textContent || '', /54 m/);
  });

  clearDemTileCache();
  failDemRequests = true;
  fireEvent.click(screen.getByRole('button', {name: 'CONSULTAR ALTITUDE'}));
  fireEvent.click(screen.getByRole('button', {name: 'Simular Clique Altitude'}));
  await waitFor(() => {
    assert.match(
      screen.getByTestId('elevation-query-card').textContent || '',
      /Altitude indisponível/i,
    );
  });

  // 3) GERAR PERFIL TOPOGRÁFICO + gráfico SVG + hover/click + REMOVER PERFIL
  failDemRequests = false;
  clearDemTileCache();
  fireEvent.click(screen.getByRole('button', {name: 'GERAR PERFIL TOPOGRÁFICO'}));
  fireEvent.click(screen.getByRole('button', {name: 'Simular Traçado Perfil'}));

  const svg = await waitFor(() => screen.getByTestId('topographic-profile-svg'));
  Object.defineProperty(svg, 'getBoundingClientRect', {
    value: () => ({left: 0, top: 0, width: 400, height: 175}),
  });

  fireEvent.mouseMove(svg, {clientX: 200, clientY: 80});
  fireEvent.click(svg, {clientX: 200, clientY: 80});

  await waitFor(() => {
    const summary = JSON.parse(screen.getByTestId('terrain-state-summary').textContent || '{}');
    assert.ok(summary.profileId);
    assert.ok(typeof summary.hoverDist === 'number');
    assert.ok(typeof summary.selectedDist === 'number');
  });

  // Recalcular espaçamento
  const spacingInput = screen.getByLabelText(
    'Espaçamento entre amostras do perfil (m)',
  ) as HTMLInputElement;
  fireEvent.change(spacingInput, {target: {value: '25'}});
  fireEvent.click(screen.getByRole('button', {name: 'Recalcular'}));
  await waitFor(() => {
    assert.ok(screen.getByText(/54\.2 \/ 54\.2 m/));
  });

  // REMOVER PERFIL remove somente o perfil e preserva a Área de Estudo
  fireEvent.click(screen.getByRole('button', {name: 'REMOVER PERFIL'}));
  await waitFor(() => {
    assert.equal(screen.queryByTestId('topographic-profile-svg'), null);
    const summary = JSON.parse(screen.getByTestId('terrain-state-summary').textContent || '{}');
    assert.equal(summary.profileId, null);
    assert.ok(summary.activeLayerIds.includes('layer-study-area'));
  });
});

test('Fase 5 UI (3D Explodido): camada TERRENO REAL permite visibilidade, exagero visual e deslocamento vertical', async () => {
  const {createCirclePolygon} = await import('../../utils/spatialAnalysis');
  const built = buildExplodedDiscsAndDatasets([], createCirclePolygon([-40.3128, -20.3155], 180));
  const updates: Array<Record<string, unknown>> = [];

  render(
    React.createElement(ExplodedLayerPanel, {
      discs: built.discs,
      selectedDiscId: null,
      settings: DEFAULT_EXPLODED_SETTINGS,
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
      terrainMeshData: {
        cols: 4,
        rows: 4,
        minElevationMeters: 10,
        maxElevationMeters: 62,
        validSampleCount: 16,
        totalGridCount: 16,
        status: 'ok',
        source: {
          id: 'aws-terrarium',
          name: 'AWS Terrain Tiles (Terrarium)',
          origin: 'open-terrarium',
          modelKind: 'DEM',
          encoding: 'terrarium',
          tileUrlTemplate: '',
          tileSize: 256,
          minZoom: 0,
          maxZoom: 14,
          nominalResolutionMeters: 30,
          verticalDatum: 'EGM96',
          attribution: 'Mapzen',
          limitations: '',
          enabled: true,
        },
        effectiveResolutionMeters: 28,
        triangles: [
          {p0: [0, 0], p1: [10, 0], p2: [0, 10], e0: 10, e1: 30, e2: 62},
        ],
      },
      terrainLoading: false,
      terrainProgressPct: 100,
      terrainError: null,
      onSelectDisc: () => {},
      onUpdateDisc: () => {},
      onMoveDiscOrder: () => {},
      onResetAllOffsets: () => {},
      onUpdateTerrainSettings: (patch: Record<string, unknown>) => updates.push(patch),
    }),
  );

  const row = screen.getByTestId('exploded-terrain-row');
  assert.ok(row.textContent?.includes('TERRENO REAL'));
  assert.ok(row.textContent?.includes('10.0–62.0 m'));

  fireEvent.click(screen.getByLabelText('Ocultar TERRENO REAL'));
  fireEvent.change(screen.getByLabelText('Exagero vertical do Terreno Real'), {
    target: {value: '3'},
  });
  fireEvent.change(screen.getByLabelText('Deslocamento vertical de TERRENO REAL'), {
    target: {value: '-24'},
  });

  assert.equal(updates.length, 3);
  assert.equal(updates[0].explodedTerrainVisible, false);
  assert.equal(updates[1].explodedTerrainExaggeration, 3);
  assert.equal(updates[2].explodedTerrainOffsetY, -24);
});
