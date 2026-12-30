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
g.HTMLAnchorElement = dom.window.HTMLAnchorElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.CustomEvent = dom.window.CustomEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);

const MOCK_MAP_URL = new URL('./__mock-solar-map-viewport__.mjs', import.meta.url).href;
const MOCK_ASSET_URL = new URL('./__mock-solar-asset-url__.mjs', import.meta.url).href;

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
  viewMode,
  solarSettings,
  solarPosition,
  onMapReady,
}) => {
  useEffect(() => {
    const mockCanvas = document.createElement('canvas');
    mockCanvas.width = 400;
    mockCanvas.height = 300;
    mockCanvas.getContext = () => null;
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
      {'data-testid': 'solar-map-summary'},
      JSON.stringify({
        viewMode,
        enabled: Boolean(solarSettings?.enabled),
        dateStr: solarSettings?.dateStr,
        timeMinutes: solarSettings?.timeMinutes,
        timeZone: solarSettings?.timeZone,
        azimuthNorthDeg: solarPosition?.azimuthNorthDeg ?? null,
        altitudeDeg: solarPosition?.altitudeDeg ?? null,
      }),
    ),
  );
};
`,
      };
    }
    return nextLoad(url, context);
  },
});

const React = await import('react');
const {cleanup, fireEvent, render, screen} = await import('@testing-library/react');
const {default: App} = await import('../../App');
const {Exploded3DViewport} = await import('../exploded/Exploded3DViewport');
const {DEFAULT_SOLAR_SETTINGS, DEFAULT_TERRAIN_SETTINGS} = await import('../../constants/basemaps');
const {createCirclePolygon} = await import('../../utils/spatialAnalysis');

const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;

let downloadedBlobs: Blob[] = [];

beforeEach(() => {
  downloadedBlobs = [];
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    if (obj instanceof Blob) downloadedBlobs.push(obj);
    return 'blob:mock-solar-url';
  };
  URL.revokeObjectURL = () => {};
  HTMLAnchorElement.prototype.click = () => {};
});

afterEach(() => {
  cleanup();
  URL.createObjectURL = originalCreateObjectUrl;
  URL.revokeObjectURL = originalRevokeObjectUrl;
  HTMLAnchorElement.prototype.click = originalAnchorClick;
});

test('Aba SOL E SOMBRAS no App permite ativar, ajustar data/hora/fuso, animar, pausar e preservar estado entre 2D/3D', async () => {
  render(React.createElement(App));

  const solarTab = await screen.findByRole('button', {name: /SOL E SOMBRAS/i});
  fireEvent.click(solarTab);

  // Verifica fuso padrão local (não UTC) e controles obrigatórios
  const tzSelect = screen.getByLabelText('Fuso horário da simulação solar') as HTMLSelectElement;
  assert.equal(tzSelect.value, 'America/Sao_Paulo');

  const activateBtn = screen.getByRole('button', {name: /^ATIVAR ANÁLISE SOLAR$/i});
  fireEvent.click(activateBtn);

  let summary = JSON.parse(screen.getByTestId('solar-map-summary').textContent || '{}');
  assert.equal(summary.enabled, true);
  assert.equal(summary.timeZone, 'America/Sao_Paulo');

  // Altera data para solstício de inverno e horário para 14:00 (840 min)
  const dateInput = screen.getByLabelText('Data da simulação solar') as HTMLInputElement;
  fireEvent.change(dateInput, {target: {value: '2026-06-21'}});

  const timeInput = screen.getByLabelText('Horário local da simulação solar') as HTMLInputElement;
  fireEvent.change(timeInput, {target: {value: '14:00'}});

  summary = JSON.parse(screen.getByTestId('solar-map-summary').textContent || '{}');
  assert.equal(summary.dateStr, '2026-06-21');
  assert.equal(summary.timeMinutes, 840);

  // Botão ANIMAR DIA e PAUSAR
  const animateBtn = screen.getByRole('button', {name: /ANIMAR DIA/i});
  fireEvent.click(animateBtn);
  const pauseBtn = await screen.findByRole('button', {name: /PAUSAR/i});
  fireEvent.click(pauseBtn);

  // Alternar para 3D preserva análise solar ativa
  const btn3d = screen.getByRole('button', {name: /^3D$/i});
  fireEvent.click(btn3d);
  summary = JSON.parse(screen.getByTestId('solar-map-summary').textContent || '{}');
  assert.equal(summary.viewMode, '3D');
  assert.equal(summary.enabled, true);
  assert.equal(summary.dateStr, '2026-06-21');

  // Exportações CSV e SVG disparam downloads válidos
  fireEvent.click(screen.getByRole('button', {name: /^CSV$/i}));
  fireEvent.click(screen.getByRole('button', {name: /^SVG$/i}));
  assert.equal(downloadedBlobs.length, 2);

  // Desativar análise solar
  fireEvent.click(screen.getByRole('button', {name: /^DESATIVAR ANÁLISE SOLAR$/i}));
  summary = JSON.parse(screen.getByTestId('solar-map-summary').textContent || '{}');
  assert.equal(summary.enabled, false);
});

test('Exploded3DViewport exibe aba Sol e Sombras e distingue Análise Geográfica vs Apresentação Explodida', async () => {
  const studyCircle = createCirclePolygon([-40.3128, -20.3155], 180);
  let latestSolar = {...DEFAULT_SOLAR_SETTINGS, enabled: true};

  const Harness = () => {
    const [solar, setSolar] = React.useState(latestSolar);
    return React.createElement(Exploded3DViewport, {
      projectName: 'Vitória Solar Teste',
      layers: [],
      studyFeature: studyCircle,
      crs: 'EPSG:31984',
      terrainSettings: DEFAULT_TERRAIN_SETTINGS,
      solarSettings: solar,
      onUpdateTerrainSettings: () => {},
      onUpdateSolarSettings: (patch) => {
        setSolar((prev) => {
          const next = {...prev, ...patch};
          latestSolar = next;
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

  const solarTabIn3D = await screen.findByRole('button', {name: /Sol e Sombras/i});
  fireEvent.click(solarTabIn3D);

  // Deve exibir botões de modo Análise Geográfica vs Apresentação Explodida
  const geoBtn = await screen.findByRole('button', {name: /ANÁLISE GEOGRÁFICA/i});
  const explBtn = screen.getByRole('button', {name: /APRESENTAÇÃO EXPLODIDA/i});
  assert.ok(geoBtn);
  assert.ok(explBtn);

  // Ao clicar em Apresentação Explodida, alerta explícito de visualização não geográfica aparece
  fireEvent.click(explBtn);
  assert.equal(latestSolar.explodedSolarMode, 'exploded-presentation');
  assert.ok(screen.getByText(/Visualização não geográfica:/i));

  // Volta ao modo Análise Geográfica e verifica novos controles de superfície, iluminação e diagnóstico
  fireEvent.click(geoBtn);
  assert.equal(latestSolar.explodedSolarMode, 'geographic');

  const diagCard = screen.getByTestId('solar-shadow-diagnostics');
  assert.ok(diagCard.textContent?.includes('Three.js'));
  assert.ok(diagCard.textContent?.includes('PCFSoftShadowMap'));

  fireEvent.click(screen.getByRole('button', {name: /^Malha visível$/i}));
  assert.equal(latestSolar.terrainSurfaceMode, 'solid-wireframe');
  assert.equal(latestSolar.showTerrainWireframe, true);

  fireEvent.click(screen.getByRole('button', {name: /^Transparente$/i}));
  assert.equal(latestSolar.terrainSurfaceMode, 'transparent');
  const opacitySlider = screen.getByLabelText(
    'Opacidade do terreno na análise solar',
  ) as HTMLInputElement;
  fireEvent.change(opacitySlider, {target: {value: '0.45'}});
  assert.ok(Math.abs((latestSolar.terrainOpacity ?? 0) - 0.45) < 1e-4);

  fireEvent.click(screen.getByRole('button', {name: /^Sólido$/i}));
  assert.equal(latestSolar.terrainSurfaceMode, 'solid');
  assert.equal(latestSolar.showTerrainWireframe, false);
  assert.equal(latestSolar.terrainOpacity, 1);

  const qualitySelect = screen.getByLabelText(
    'Qualidade do shadow map',
  ) as HTMLSelectElement;
  fireEvent.change(qualitySelect, {target: {value: 'medium'}});
  assert.equal(latestSolar.shadowQuality, 'medium');

  const sunSlider = screen.getByLabelText(
    'Intensidade da luz solar direta',
  ) as HTMLInputElement;
  fireEvent.change(sunSlider, {target: {value: '3.2'}});
  assert.ok(Math.abs((latestSolar.sunIntensity ?? 0) - 3.2) < 1e-4);

  const ambSlider = screen.getByLabelText(
    'Intensidade da luz ambiente',
  ) as HTMLInputElement;
  fireEvent.change(ambSlider, {target: {value: '0.16'}});
  assert.ok(Math.abs((latestSolar.ambientIntensity ?? 0) - 0.16) < 1e-4);
});

