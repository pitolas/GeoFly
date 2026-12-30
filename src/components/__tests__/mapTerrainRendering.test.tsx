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
g.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);

type LayerSpec = {
  id: string;
  type: string;
  source?: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
};

const POSITRON_BASE_LAYERS: LayerSpec[] = [
  {id: 'background', type: 'background'},
  {id: 'park', type: 'fill'},
  {id: 'water', type: 'fill'},
  {id: 'landuse_residential', type: 'fill'},
  {id: 'landcover_wood', type: 'fill'},
  {id: 'waterway', type: 'line'},
  {id: 'building', type: 'fill'},
  {id: 'highway_major_inner', type: 'line'},
  {id: 'label_city', type: 'symbol'},
];

const RASTER_OSM_LAYERS: LayerSpec[] = [
  {id: 'basemap-raster-layer', type: 'raster', source: 'basemap-raster'},
];

class FakeMapLibreMap {
  style: {_loaded: boolean; _layers: LayerSpec[]; _sources: Record<string, Record<string, unknown>>};
  terrain: {source: string; exaggeration: number} | null = null;
  _tilesStillLoading = true;
  _loadedSources = new Set<string>();
  _listeners = new Map<string, Set<(ev?: unknown) => void>>();
  _center: {lng: number; lat: number};
  _zoom: number;
  _pitch: number;
  _bearing: number;
  _canvas = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  _failNextSetTerrain = false;

  constructor(opts: {
    style: unknown;
    center: [number, number];
    zoom: number;
    pitch?: number;
    bearing?: number;
  }) {
    this._center = {lng: opts.center[0], lat: opts.center[1]};
    this._zoom = opts.zoom;
    this._pitch = opts.pitch ?? 0;
    this._bearing = opts.bearing ?? 0;
    this.style = {
      _loaded: true,
      _layers: this._layersFromStyle(opts.style),
      _sources: {},
    };
    activeFakeMap = this;
    setTimeout(() => {
      this.fire('style.load', {});
      this.fire('load', {});
    }, 0);
  }

  _layersFromStyle(style: unknown): LayerSpec[] {
    if (typeof style === 'object' && style !== null && 'layers' in style) {
      const s = style as {layers?: LayerSpec[]};
      return (s.layers ?? []).map((l) => ({...l, layout: {...(l.layout ?? {})}, paint: {...(l.paint ?? {})}}));
    }
    return POSITRON_BASE_LAYERS.map((l) => ({...l, layout: {}, paint: {}}));
  }

  on(ev: string, fn: (e?: unknown) => void) {
    if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
    this._listeners.get(ev)!.add(fn);
  }

  off(ev: string, fn: (e?: unknown) => void) {
    this._listeners.get(ev)?.delete(fn);
  }

  fire(ev: string, payload: unknown = {}) {
    for (const fn of this._listeners.get(ev) ?? []) {
      fn(payload);
    }
  }

  getCanvas() {
    return this._canvas;
  }

  resize() {}
  remove() {
    this._listeners.clear();
  }

  getCenter() {
    return this._center;
  }
  getZoom() {
    return this._zoom;
  }
  getPitch() {
    return this._pitch;
  }
  getBearing() {
    return this._bearing;
  }

  getBounds() {
    return {
      getWest: () => -40.36,
      getSouth: () => -20.33,
      getEast: () => -40.3,
      getNorth: () => -20.29,
    };
  }

  easeTo(opts: {pitch?: number; bearing?: number}) {
    if (typeof opts.pitch === 'number') this._pitch = opts.pitch;
    if (typeof opts.bearing === 'number') this._bearing = opts.bearing;
    this.fire('pitchend', {});
    this.fire('moveend', {});
  }

  flyTo(opts: {center?: [number, number]; zoom?: number; pitch?: number; bearing?: number}) {
    if (opts.center) this._center = {lng: opts.center[0], lat: opts.center[1]};
    if (typeof opts.zoom === 'number') this._zoom = opts.zoom;
    if (typeof opts.pitch === 'number') this._pitch = opts.pitch;
    if (typeof opts.bearing === 'number') this._bearing = opts.bearing;
    this.fire('pitchend', {});
    this.fire('moveend', {});
  }

  fitBounds() {}

  // Simula MapLibre real: isStyleLoaded() retorna false enquanto qualquer tile estiver carregando!
  isStyleLoaded() {
    return this.style._loaded && !this._tilesStillLoading;
  }

  setStyle(nextStyle: unknown) {
    this.style._loaded = false;
    this.terrain = null;
    this.style._sources = {};
    this.style._layers = this._layersFromStyle(nextStyle);
    setTimeout(() => {
      this.style._loaded = true;
      this.fire('style.load', {});
    }, 0);
  }

  getStyle() {
    if (!this.style._loaded) return undefined;
    return {
      layers: this.style._layers.map((l) => ({...l})),
      sources: {...this.style._sources},
    };
  }

  addSource(id: string, spec: Record<string, unknown>) {
    if (!this.style._loaded) throw new Error('Style is not done loading.');
    if (this.style._sources[id]) throw new Error(`Source ${id} already exists`);
    this.style._sources[id] = {...spec};
    if (spec.type === 'raster-dem') {
      this._loadedSources.add(id);
      this.fire('sourcedata', {sourceId: id, isSourceLoaded: true});
    }
  }

  getSource(id: string) {
    return this.style._sources[id];
  }

  removeSource(id: string) {
    delete this.style._sources[id];
    this._loadedSources.delete(id);
  }

  isSourceLoaded(id: string) {
    return this._loadedSources.has(id);
  }

  addLayer(spec: LayerSpec, beforeId?: string) {
    if (!this.style._loaded) throw new Error('Style is not done loading.');
    const copy: LayerSpec = {
      ...spec,
      layout: {...(spec.layout ?? {})},
      paint: {...(spec.paint ?? {})},
    };
    if (beforeId) {
      const idx = this.style._layers.findIndex((l) => l.id === beforeId);
      if (idx >= 0) {
        this.style._layers.splice(idx, 0, copy);
        return;
      }
    }
    this.style._layers.push(copy);
  }

  getLayer(id: string) {
    return this.style._layers.find((l) => l.id === id);
  }

  removeLayer(id: string) {
    this.style._layers = this.style._layers.filter((l) => l.id !== id);
  }

  moveLayer(id: string, beforeId?: string) {
    const idx = this.style._layers.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const [item] = this.style._layers.splice(idx, 1);
    if (beforeId) {
      const targetIdx = this.style._layers.findIndex((l) => l.id === beforeId);
      if (targetIdx >= 0) {
        this.style._layers.splice(targetIdx, 0, item);
        return;
      }
    }
    this.style._layers.push(item);
  }

  setLayoutProperty(id: string, prop: string, val: unknown) {
    const lyr = this.getLayer(id);
    if (lyr) {
      lyr.layout = {...(lyr.layout ?? {}), [prop]: val};
    }
  }

  getLayoutProperty(id: string, prop: string) {
    return this.getLayer(id)?.layout?.[prop];
  }

  setPaintProperty(id: string, prop: string, val: unknown) {
    const lyr = this.getLayer(id);
    if (lyr) {
      lyr.paint = {...(lyr.paint ?? {}), [prop]: val};
    }
  }

  getPaintProperty(id: string, prop: string) {
    return this.getLayer(id)?.paint?.[prop];
  }

  setTerrain(spec: {source: string; exaggeration?: number} | null) {
    if (!this.style._loaded) throw new Error('Style is not done loading.');
    if (this._failNextSetTerrain) {
      this._failNextSetTerrain = false;
      throw new Error('Falha simulada WebGL RTT ao aplicar terrain');
    }
    if (!spec) {
      this.terrain = null;
      this.fire('terrain', {terrain: null});
      return;
    }
    if (!this.style._sources[spec.source]) {
      throw new Error(`cannot load terrain, source missing: ${spec.source}`);
    }
    for (const lyr of this.style._layers) {
      if (lyr.type === 'hillshade' && lyr.source === spec.source) {
        throw new Error('Same source used for hillshade and terrain');
      }
    }
    this.terrain = {
      source: spec.source,
      exaggeration: spec.exaggeration ?? 1,
    };
    this.fire('terrain', {terrain: this.terrain});
  }

  getTerrain() {
    return this.terrain;
  }

  queryRenderedFeatures() {
    return [];
  }
}

let activeFakeMap: FakeMapLibreMap | null = null;
(g as Record<string, unknown>).__FakeMapLibreMap = FakeMapLibreMap;

const MOCK_MAPLIBRE_URL = new URL('./__mock-maplibre-gl-stateful__.mjs', import.meta.url).href;
const MOCK_WORKER_ASSET_URL = new URL('./__mock-worker-url__.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'maplibre-gl') {
      return {url: MOCK_MAPLIBRE_URL, shortCircuit: true};
    }
    if (specifier.endsWith('?url')) {
      return {url: MOCK_WORKER_ASSET_URL, shortCircuit: true};
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === MOCK_WORKER_ASSET_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export default "/mock-worker.js";',
      };
    }
    if (url === MOCK_MAPLIBRE_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
export const setWorkerUrl = () => {};
export class Map {
  constructor(opts) {
    return new globalThis.__FakeMapLibreMap(opts);
  }
}
export default { setWorkerUrl, Map };
`,
      };
    }
    return nextLoad(url, context);
  },
});

const React = await import('react');
const {render, screen, fireEvent, cleanup, waitFor} = await import('@testing-library/react');
const {
  DEFAULT_APP_SETTINGS,
  DEFAULT_TERRAIN_SETTINGS,
  FONTE_GRANDE_CAMERA,
  createInitialLayers,
} = await import('../../constants/basemaps');
const {resolveActiveDemSource} = await import('../../services/elevationDem');
const {
  GEOVIX_HILLSHADE_DEM_SOURCE_ID,
  GEOVIX_HILLSHADE_LAYER_ID,
  GEOVIX_TERRAIN_DEM_SOURCE_ID,
  MapViewport,
  isMapStyleReady,
  readTerrainDiagnosticsSnapshot,
  resolveHillshadeBeforeLayerId,
  syncMapTerrainAndHillshade,
} = await import('../MapViewport');
const {TopographicProfilePanel} = await import('../TopographicProfilePanel');
import type {TerrainDiagnosticsState} from '../../types/geoarch';

beforeEach(() => {
  dom.window.document.body.innerHTML = '';
  activeFakeMap = null;
});

afterEach(() => {
  cleanup();
});

test('MapViewport: syncMapTerrainAndHillshade ativa terreno 3D e hillshade mesmo quando map.isStyleLoaded() é false por tiles carregando', () => {
  const fakeMap = new FakeMapLibreMap({
    style: {layers: POSITRON_BASE_LAYERS},
    center: [FONTE_GRANDE_CAMERA.lng, FONTE_GRANDE_CAMERA.lat],
    zoom: FONTE_GRANDE_CAMERA.zoom,
    pitch: 58,
    bearing: -25,
  });
  // Estado real do MapLibre ao inclinar para 3D: style._loaded = true, isStyleLoaded() = false!
  fakeMap.style._loaded = true;
  fakeMap._tilesStillLoading = true;
  assert.equal(fakeMap.isStyleLoaded(), false);
  assert.equal(isMapStyleReady(fakeMap as never, true), true);

  const activeDem = resolveActiveDemSource(DEFAULT_TERRAIN_SETTINGS)!;
  assert.equal(activeDem.encoding, 'terrarium');
  assert.equal(activeDem.maxZoom, 15);

  const terrainKeyRef = {current: ''};
  const hillshadeKeyRef = {current: ''};

  // Cenário B/D: terreno 1x + hillshade ativo com camada GeoVix acima do mapa-base
  fakeMap.addLayer({id: 'geoarch-fill-layer-study-area', type: 'fill'});
  const res = syncMapTerrainAndHillshade({
    map: fakeMap as never,
    styleLoadedFlag: true,
    viewMode: '3D',
    terrainSettings: {
      ...DEFAULT_TERRAIN_SETTINGS,
      enabled: true,
      exaggeration: 1,
      hillshadeEnabled: true,
      hillshadeExaggeration: 0.75,
    },
    activeDemSource: activeDem,
    managedLayerIds: ['geoarch-fill-layer-study-area'],
    terrainSourceKeyRef: terrainKeyRef,
    hillshadeSourceKeyRef: hillshadeKeyRef,
  });

  assert.equal(res.skipped, false);
  assert.equal(res.error, null);
  assert.deepEqual(fakeMap.getTerrain(), {
    source: GEOVIX_TERRAIN_DEM_SOURCE_ID,
    exaggeration: 1,
  });

  const terrainSrc = fakeMap.getSource(GEOVIX_TERRAIN_DEM_SOURCE_ID);
  assert.equal(terrainSrc?.type, 'raster-dem');
  assert.equal(terrainSrc?.encoding, 'terrarium');
  assert.equal(terrainSrc?.maxzoom, 15);
  assert.equal(terrainSrc?.tileSize, 256);

  // Hillshade usa fonte separada e fica acima de landcover_wood e abaixo de waterway/building/labels/geoarch
  const hsLayer = fakeMap.getLayer(GEOVIX_HILLSHADE_LAYER_ID);
  assert.ok(hsLayer);
  assert.equal(hsLayer.source, GEOVIX_HILLSHADE_DEM_SOURCE_ID);
  assert.equal(fakeMap.getLayoutProperty(GEOVIX_HILLSHADE_LAYER_ID, 'visibility'), 'visible');

  const layerIds = fakeMap.getStyle()!.layers.map((l) => l.id);
  assert.ok(layerIds.indexOf(GEOVIX_HILLSHADE_LAYER_ID) > layerIds.indexOf('landcover_wood'));
  assert.ok(layerIds.indexOf(GEOVIX_HILLSHADE_LAYER_ID) < layerIds.indexOf('waterway'));
  assert.ok(layerIds.indexOf(GEOVIX_HILLSHADE_LAYER_ID) < layerIds.indexOf('building'));
  assert.ok(layerIds.indexOf(GEOVIX_HILLSHADE_LAYER_ID) < layerIds.indexOf('label_city'));
  assert.ok(
    layerIds.indexOf(GEOVIX_HILLSHADE_LAYER_ID) <
      layerIds.indexOf('geoarch-fill-layer-study-area'),
  );

  // Em mapa raster OSM, hillshade deve ficar ACIMA do basemap-raster-layer e ABAIXO das camadas GeoVix
  fakeMap.style._layers = [
    ...RASTER_OSM_LAYERS.map((l) => ({...l, layout: {}, paint: {}})),
    {id: 'geoarch-fill-layer-study-area', type: 'fill', layout: {}, paint: {}},
  ];
  const beforeRaster = resolveHillshadeBeforeLayerId(fakeMap as never, [
    'geoarch-fill-layer-study-area',
  ]);
  assert.equal(beforeRaster, 'geoarch-fill-layer-study-area');
});

test('MapViewport cenários controlados A-E no Maciço Central / Fonte Grande + troca de mapa-base + erros DEM sem falso erro de mapa-base', async () => {
  const activeDem = resolveActiveDemSource(DEFAULT_TERRAIN_SETTINGS)!;
  let latestDiag: TerrainDiagnosticsState | null = null;
  let statusError: string | null = null;

  const baseProps = {
    layers: createInitialLayers(),
    viewMode: '2D' as const,
    camera: {lng: FONTE_GRANDE_CAMERA.lng, lat: FONTE_GRANDE_CAMERA.lat, zoom: 14.3, pitch: 0, bearing: 0},
    toolMode: 'select' as const,
    settings: DEFAULT_APP_SETTINGS,
    selectedFeature: null,
    elevationSample: null,
    fitBoundsTrigger: null,
    flyToTrigger: null,
    onCameraChange: () => {},
    onSelectFeature: () => {},
    onAddDrawnFeature: () => {},
    onMeasurementChange: () => {},
    onQueryElevation: () => {},
    onMapReady: () => {},
    onCursorMove: () => {},
    onStatusError: (err: string | null) => {
      statusError = err;
    },
    onToolModeChange: () => {},
    onFallbackToOsm: () => {},
    activeDemSource: activeDem,
    onTerrainDiagnosticsChange: (diag: TerrainDiagnosticsState) => {
      latestDiag = diag;
    },
  };

  // Cenário A: Mapa 2D com terreno desativado
  const view = render(
    React.createElement(MapViewport, {
      ...baseProps,
      viewMode: '2D',
      terrainSettings: {...DEFAULT_TERRAIN_SETTINGS, enabled: false, hillshadeEnabled: false},
    }),
  );

  await waitFor(() => {
    assert.ok(activeFakeMap);
    assert.ok(latestDiag);
    assert.equal(latestDiag.terrainActive, false);
    assert.equal(latestDiag.appliedExaggeration, null);
    assert.equal(latestDiag.hillshadePresent, false);
    assert.equal(latestDiag.cameraPitchDeg, 0);
  });

  // Cenário B: Mapa 3D com exagero 1x e tiles carregando (isStyleLoaded() === false!)
  view.rerender(
    React.createElement(MapViewport, {
      ...baseProps,
      viewMode: '3D',
      terrainSettings: {
        ...DEFAULT_TERRAIN_SETTINGS,
        enabled: true,
        exaggeration: 1,
        hillshadeEnabled: false,
      },
    }),
  );

  await waitFor(() => {
    assert.equal(latestDiag?.terrainActive, true);
    assert.equal(latestDiag?.appliedExaggeration, 1);
    assert.equal(latestDiag?.hillshadePresent, false);
    assert.ok((latestDiag?.cameraPitchDeg ?? 0) >= 50);
  });

  // Cenário C & D: Mapa 3D com exagero 3x e hillshade ativado
  view.rerender(
    React.createElement(MapViewport, {
      ...baseProps,
      viewMode: '3D',
      terrainSettings: {
        ...DEFAULT_TERRAIN_SETTINGS,
        enabled: true,
        exaggeration: 3,
        hillshadeEnabled: true,
        hillshadeExaggeration: 0.75,
      },
    }),
  );

  await waitFor(() => {
    assert.equal(latestDiag?.terrainActive, true);
    assert.equal(latestDiag?.appliedExaggeration, 3);
    assert.equal(latestDiag?.hillshadePresent, true);
    assert.equal(latestDiag?.hillshadeVisible, true);
  });

  // Alternância de mapa-base para OSM Raster deve reaplicar terreno e hillshade após style.load
  view.rerender(
    React.createElement(MapViewport, {
      ...baseProps,
      viewMode: '3D',
      settings: {...DEFAULT_APP_SETTINGS, basemapId: 'osm-standard'},
      terrainSettings: {
        ...DEFAULT_TERRAIN_SETTINGS,
        enabled: true,
        exaggeration: 3,
        hillshadeEnabled: true,
        hillshadeExaggeration: 0.75,
      },
    }),
  );

  await waitFor(() => {
    assert.equal(latestDiag?.terrainActive, true);
    assert.equal(latestDiag?.appliedExaggeration, 3);
    assert.equal(latestDiag?.hillshadePresent, true);
  });

  // Cenário E: Mapa 3D com hillshade desativado mantém terrain 3x ativo
  view.rerender(
    React.createElement(MapViewport, {
      ...baseProps,
      viewMode: '3D',
      settings: {...DEFAULT_APP_SETTINGS, basemapId: 'osm-standard'},
      terrainSettings: {
        ...DEFAULT_TERRAIN_SETTINGS,
        enabled: true,
        exaggeration: 3,
        hillshadeEnabled: false,
      },
    }),
  );

  await waitFor(() => {
    assert.equal(latestDiag?.terrainActive, true);
    assert.equal(latestDiag?.appliedExaggeration, 3);
    assert.equal(latestDiag?.hillshadePresent, false);
    assert.equal(latestDiag?.hillshadeVisible, false);
  });

  // Erro de tile DEM não deve disparar erro de mapa-base e deve aparecer em Diagnóstico do Terreno
  activeFakeMap!.fire('error', {
    sourceId: GEOVIX_TERRAIN_DEM_SOURCE_ID,
    error: Object.assign(new Error('AJAXError: 404 Not Found'), {status: 404}),
  });

  await waitFor(() => {
    assert.equal(statusError, null);
    assert.equal(screen.queryByText(/Problema no carregamento do mapa-base/i), null);
    assert.ok((latestDiag?.errors.length ?? 0) >= 1);
    assert.match(latestDiag?.errors[0] ?? '', /geovix-dem-terrain/);
  });

  // Diagnóstico nunca simula estado positivo: se map.setTerrain falhar/limpar externamente, snapshot reporta não
  activeFakeMap!.setTerrain(null);
  const honestSnap = readTerrainDiagnosticsSnapshot(activeFakeMap as never, activeDem, []);
  assert.equal(honestSnap.terrainActive, false);
  assert.equal(honestSnap.appliedExaggeration, null);
});

test('TopographicProfilePanel renderiza DIAGNÓSTICO DO TERRENO real e botão Morro da Fonte Grande', () => {
  const activeDem = resolveActiveDemSource(DEFAULT_TERRAIN_SETTINGS)!;
  let focused = false;

  render(
    React.createElement(TopographicProfilePanel, {
      terrainSettings: {
        ...DEFAULT_TERRAIN_SETTINGS,
        enabled: true,
        exaggeration: 3,
        hillshadeEnabled: true,
        hillshadeExaggeration: 0.75,
      },
      activeDemSource: activeDem,
      terrainDiagnostics: {
        configuredSourceName: activeDem.name,
        configuredSourceUrl: activeDem.tileUrlTemplate,
        configuredEncoding: 'terrarium',
        configuredMaxZoom: 15,
        demSourcePresent: true,
        hillshadeSourcePresent: true,
        loadingState: 'carregado',
        terrainActive: true,
        appliedExaggeration: 3,
        hillshadePresent: true,
        hillshadeVisible: true,
        cameraPitchDeg: 58,
        errors: [],
        updatedAt: Date.now(),
      },
      toolMode: 'select',
      crs: 'EPSG:4326',
      elevationSample: null,
      profile: null,
      profileLoading: false,
      profileProgressPct: 0,
      profileError: null,
      profileSampleIntervalMeters: 10,
      profileHoverSample: null,
      profileSelectedSample: null,
      onUpdateTerrainSettings: () => {},
      onActivateTerrain3D: () => {},
      onDeactivateTerrain3D: () => {},
      onFocusFonteGrande: () => {
        focused = true;
      },
      onStartElevationQuery: () => {},
      onStartDrawProfile: () => {},
      onRemoveProfile: () => {},
      onChangeSampleInterval: () => {},
      onRecalculateProfile: () => {},
      onHoverProfileSample: () => {},
      onSelectProfileSample: () => {},
      onExportCsv: () => {},
      onExportGeoJson: () => {},
      onExportSvg: () => {},
      onExportPng: () => {},
      onExportReport: () => {},
    }),
  );

  assert.ok(screen.getByTestId('terrain-diagnostics-panel'));
  assert.equal(screen.getByTestId('diag-terrain-active').textContent, 'sim');
  assert.equal(screen.getByTestId('diag-terrain-exaggeration').textContent, '3x');
  assert.equal(screen.getByTestId('diag-hillshade-present').textContent, 'sim');
  assert.equal(screen.getByTestId('diag-hillshade-visible').textContent, 'sim');
  assert.equal(screen.getByTestId('diag-camera-pitch').textContent, '58.0°');
  assert.equal(screen.getByTestId('diag-terrain-errors').textContent, 'Nenhum erro identificado');

  fireEvent.click(screen.getByRole('button', {name: /Fonte Grande/i}));
  assert.equal(focused, true);
});

test('MapViewport remove camadas geoarch-* e fontes geoarch-src-* residuais órfãs ao atualizar Área de Estudo', async () => {
  const activeDem = resolveActiveDemSource(DEFAULT_TERRAIN_SETTINGS)!;
  const view = render(
    React.createElement(MapViewport, {
      layers: createInitialLayers(),
      viewMode: '2D',
      camera: {lng: FONTE_GRANDE_CAMERA.lng, lat: FONTE_GRANDE_CAMERA.lat, zoom: 14.3, pitch: 0, bearing: 0},
      toolMode: 'select',
      settings: DEFAULT_APP_SETTINGS,
      selectedFeature: null,
      elevationSample: null,
      fitBoundsTrigger: null,
      flyToTrigger: null,
      onCameraChange: () => {},
      onSelectFeature: () => {},
      onAddDrawnFeature: () => {},
      onMeasurementChange: () => {},
      onQueryElevation: () => {},
      onMapReady: () => {},
      onCursorMove: () => {},
      onStatusError: () => {},
      onToolModeChange: () => {},
      onFallbackToOsm: () => {},
      activeDemSource: activeDem,
    }),
  );

  await waitFor(() => {
    assert.ok(activeFakeMap);
  });

  // Injeta camada/fonte residual simulando um círculo antigo órfão
  activeFakeMap!.addSource('geoarch-src-orphan-circle', {type: 'geojson', data: {}});
  activeFakeMap!.addLayer({id: 'geoarch-fill-orphan-circle', type: 'fill', source: 'geoarch-src-orphan-circle'});
  activeFakeMap!.addLayer({id: 'geoarch-draft-line', type: 'line', source: 'geoarch-src-orphan-circle'});

  // Re-sincroniza ao trocar sketchResetNonce
  view.rerender(
    React.createElement(MapViewport, {
      layers: createInitialLayers(),
      viewMode: '2D',
      camera: {lng: FONTE_GRANDE_CAMERA.lng, lat: FONTE_GRANDE_CAMERA.lat, zoom: 14.3, pitch: 0, bearing: 0},
      toolMode: 'select',
      sketchResetNonce: 1,
      settings: DEFAULT_APP_SETTINGS,
      selectedFeature: null,
      elevationSample: null,
      fitBoundsTrigger: null,
      flyToTrigger: null,
      onCameraChange: () => {},
      onSelectFeature: () => {},
      onAddDrawnFeature: () => {},
      onMeasurementChange: () => {},
      onQueryElevation: () => {},
      onMapReady: () => {},
      onCursorMove: () => {},
      onStatusError: () => {},
      onToolModeChange: () => {},
      onFallbackToOsm: () => {},
      activeDemSource: activeDem,
    }),
  );

  await waitFor(() => {
    assert.equal(activeFakeMap!.getLayer('geoarch-fill-orphan-circle'), undefined);
    assert.equal(activeFakeMap!.getLayer('geoarch-draft-line'), undefined);
    assert.equal(activeFakeMap!.getSource('geoarch-src-orphan-circle'), undefined);
  });
});

