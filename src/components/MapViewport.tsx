import React, {useEffect, useMemo, useRef, useState} from 'react';
import * as maplibregl from 'maplibre-gl';
import type {MapGeoJSONFeature, MapMouseEvent, StyleSpecification} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type {Feature, FeatureCollection, Geometry, MultiPolygon, Polygon} from 'geojson';
import {
  AlertTriangle,
  Compass,
  Crosshair,
  Layers,
  LocateFixed,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {OPEN_BASEMAPS, VITORIA_INITIAL_CAMERA} from '../constants/basemaps';

// MapLibre GL JS v6 exige URL explícita do worker quando empacotado via Vite
maplibregl.setWorkerUrl(maplibreWorkerUrl);
import {searchLocationNominatim, type GeocodingResult} from '../services/openData';
import {
  DEFAULT_SETBACK_AUDIT_LABEL_MODE,
  buildSetbackAuditPopupElement,
  computeSmartSetbackAuditLabels,
  getSetbackAuditEdgeAnchor,
} from '../utils/setbackAuditLabels';
import {
  ENVELOPE_ANTI_ZFIGHT_OFFSET_M,
  computePlatformSlabVisualElevation,
  resolveEffectiveTerrainExaggeration,
  resolveEnvelopeVerticalBase,
} from '../utils/render3dAudit';
import {recordViewUpdateDurationMs} from '../utils/perfCacheManager';
import type {
  AppSettings,
  BuildableEnvelopeResult,
  CameraState,
  SetbackAuditLabelMode,
  SetbackAuditResult,
  DemographyClassificationResult,
  DemSourceConfig,
  ElevationSample,
  GeoLayer,
  IntervisibilityResult,
  LayerStyle,
  LineOfSightResult,
  LineOfSightSample,
  LocalMdtLayerConfig,
  MeasurementResult,
  PlatformCutFillResult,
  PlatformLayerVisibility,
  RealBuildingDataset,
  RealBuildingDisplaySettings,
  SelectedFeatureInfo,
  SlopeLayerVisibility,
  SlopeModelResult,
  TechnicalSectionResult,
  SolarAnalysisSettings,
  SolarPositionInfo,
  SolarShadowDiagnostics,
  Terrain3DSettings,
  TerrainDiagnosticsState,
  TerrainMeshGridData,
  ToolMode,
  TopographicProfileResult,
  TopographicProfileSample,
  UrbanCapacityClassificationResult,
  ViewMode,
  ViewshedResult,
  VisibilitySettings,
} from '../types/geoarch';
import {inspectBuildingVolumetry, hasCotaMdsAttribute} from '../utils/buildingVolumetry';
import {createLocalMetricFrame} from '../utils/explodedCoordinates';
import {
  computeDistanceMeters,
  computePolygonAreaAndPerimeter,
  filterFeatureCollection,
  resolveFeatureHeight,
} from '../utils/geoprocessing';
import {
  computeDemSolarShadowOverlay,
  renderSolarShadowOverlayToDataUrl,
} from '../utils/solarAnalysis';
import {createCirclePolygon} from '../utils/spatialAnalysis';
import {
  buildLocalMdtVisTileTemplate,
  ensureLocalMdtProtocolsRegistered,
} from '../utils/localMdtProtocol';
import {renderViewshedOverlayToDataUrl} from '../utils/visibilityAnalysis';

export const GEOVIX_TERRAIN_DEM_SOURCE_ID = 'geovix-dem-terrain';
export const GEOVIX_HILLSHADE_DEM_SOURCE_ID = 'geovix-dem-hillshade';
export const GEOVIX_HILLSHADE_LAYER_ID = 'geovix-terrain-hillshade';
export const GEOVIX_SOLAR_SHADOW_SOURCE_ID = 'geovix-src-solar-shadow-mask';
export const GEOVIX_SOLAR_SHADOW_LAYER_ID = 'geovix-solar-shadow-mask';

export function isMapStyleReady(
  map: Pick<maplibregl.Map, 'isStyleLoaded' | 'getStyle'>,
  styleLoadedFlag: boolean,
): boolean {
  const internalLoaded = (
    map as unknown as {style?: {_loaded?: boolean}}
  ).style?._loaded;
  if (internalLoaded === false) return false;
  if (styleLoadedFlag || internalLoaded === true) return true;
  try {
    return Boolean(map.isStyleLoaded());
  } catch {
    return false;
  }
}

export function resolveHillshadeBeforeLayerId(
  map: Pick<maplibregl.Map, 'getStyle' | 'getLayer'>,
  managedLayerIds: string[],
): string | undefined {
  const styleLayers = map.getStyle()?.layers ?? [];
  const isPureRasterBasemap = styleLayers.some(
    (l) => l.id === 'basemap-raster-layer' || l.id === 'basemap-custom-layer',
  );

  if (isPureRasterBasemap) {
    return managedLayerIds.find((id) => Boolean(map.getLayer(id)));
  }

  for (const sl of styleLayers) {
    if (sl.id === GEOVIX_HILLSHADE_LAYER_ID) continue;
    if (sl.id.startsWith('geoarch-')) return sl.id;
    if (sl.type === 'fill-extrusion' || sl.type === 'symbol') return sl.id;
    if (sl.type === 'line' && sl.id !== 'park_outline') return sl.id;
    const lowerId = sl.id.toLowerCase();
    if (
      lowerId.includes('building') ||
      lowerId.includes('waterway') ||
      lowerId.includes('highway') ||
      lowerId.includes('road') ||
      lowerId.includes('tunnel') ||
      lowerId.includes('bridge') ||
      lowerId.includes('aeroway') ||
      lowerId.includes('railway') ||
      lowerId.includes('boundary')
    ) {
      return sl.id;
    }
  }

  return managedLayerIds.find((id) => Boolean(map.getLayer(id)));
}

export function readTerrainDiagnosticsSnapshot(
  map: Pick<
    maplibregl.Map,
    'getTerrain' | 'getLayer' | 'getLayoutProperty' | 'getSource' | 'isSourceLoaded' | 'getPitch'
  > | null,
  activeDemSource: DemSourceConfig | null,
  errors: string[],
): TerrainDiagnosticsState {
  if (!map) {
    return {
      configuredSourceName: activeDemSource?.name ?? null,
      configuredSourceUrl: activeDemSource?.tileUrlTemplate ?? null,
      configuredEncoding: activeDemSource?.encoding ?? null,
      configuredMaxZoom: activeDemSource?.maxZoom ?? null,
      demSourcePresent: false,
      hillshadeSourcePresent: false,
      loadingState: 'inativo',
      terrainActive: false,
      appliedExaggeration: null,
      hillshadePresent: false,
      hillshadeVisible: false,
      cameraPitchDeg: 0,
      errors: [...errors],
      updatedAt: Date.now(),
    };
  }

  let curTerrain: ReturnType<maplibregl.Map['getTerrain']> = null;
  try {
    curTerrain = map.getTerrain?.() ?? null;
  } catch {
    curTerrain = null;
  }

  let demSourcePresent = false;
  let hillshadeSourcePresent = false;
  let hillshadePresent = false;
  let hillshadeVisible = false;
  let demLoaded = true;
  let hsLoaded = true;

  try {
    demSourcePresent = Boolean(map.getSource?.(GEOVIX_TERRAIN_DEM_SOURCE_ID));
    hillshadeSourcePresent = Boolean(map.getSource?.(GEOVIX_HILLSHADE_DEM_SOURCE_ID));
    hillshadePresent = Boolean(map.getLayer?.(GEOVIX_HILLSHADE_LAYER_ID));
    if (hillshadePresent) {
      const vis = map.getLayoutProperty?.(GEOVIX_HILLSHADE_LAYER_ID, 'visibility');
      hillshadeVisible = vis !== 'none';
    }
    if (demSourcePresent) {
      demLoaded = Boolean(map.isSourceLoaded?.(GEOVIX_TERRAIN_DEM_SOURCE_ID));
    }
    if (hillshadeSourcePresent) {
      hsLoaded = Boolean(map.isSourceLoaded?.(GEOVIX_HILLSHADE_DEM_SOURCE_ID));
    }
  } catch {
    // estilo em transição
  }

  let loadingState: TerrainDiagnosticsState['loadingState'] = 'inativo';
  if (errors.length > 0 && !demSourcePresent && !hillshadeSourcePresent) {
    loadingState = 'erro';
  } else if (demSourcePresent || hillshadeSourcePresent) {
    if (errors.length > 0 && (!demLoaded || !hsLoaded)) {
      loadingState = 'erro';
    } else if (demLoaded && hsLoaded) {
      loadingState = 'carregado';
    } else {
      loadingState = 'carregando';
    }
  }

  let pitch = 0;
  try {
    pitch = Number((map.getPitch?.() ?? 0).toFixed(1));
  } catch {
    pitch = 0;
  }

  const rawExag =
    curTerrain && typeof curTerrain.exaggeration === 'number'
      ? Number(curTerrain.exaggeration.toFixed(2))
      : curTerrain
        ? 1
        : null;

  return {
    configuredSourceName: activeDemSource?.name ?? null,
    configuredSourceUrl: activeDemSource?.tileUrlTemplate ?? null,
    configuredEncoding: activeDemSource?.encoding ?? null,
    configuredMaxZoom: activeDemSource?.maxZoom ?? null,
    demSourcePresent,
    hillshadeSourcePresent,
    loadingState,
    terrainActive: Boolean(curTerrain),
    appliedExaggeration: rawExag,
    hillshadePresent,
    hillshadeVisible,
    cameraPitchDeg: pitch,
    errors: [...errors],
    updatedAt: Date.now(),
  };
}

export interface SyncMapTerrainParams {
  map: maplibregl.Map;
  styleLoadedFlag: boolean;
  viewMode: ViewMode;
  terrainSettings?: Terrain3DSettings;
  activeDemSource: DemSourceConfig | null;
  managedLayerIds: string[];
  terrainSourceKeyRef: {current: string};
  hillshadeSourceKeyRef: {current: string};
}

export function syncMapTerrainAndHillshade({
  map,
  styleLoadedFlag,
  viewMode,
  terrainSettings,
  activeDemSource,
  managedLayerIds,
  terrainSourceKeyRef,
  hillshadeSourceKeyRef,
}: SyncMapTerrainParams): {skipped: boolean; error: string | null} {
  if (!isMapStyleReady(map, styleLoadedFlag)) {
    return {skipped: true, error: null};
  }

  const hasValidSource = Boolean(
    activeDemSource &&
      activeDemSource.enabled &&
      activeDemSource.tileUrlTemplate &&
      viewMode !== '3D-EXPLODED',
  );
  const wantTerrain = Boolean(terrainSettings?.enabled && hasValidSource);
  const wantHillshade = Boolean(terrainSettings?.hillshadeEnabled && hasValidSource);

  try {
    // 1. Camada hillshade com fonte DEM dedicada (evita conflito com setTerrain)
    if (!wantHillshade || !activeDemSource) {
      if (map.getLayer(GEOVIX_HILLSHADE_LAYER_ID)) {
        map.removeLayer(GEOVIX_HILLSHADE_LAYER_ID);
      }
      if (map.getSource(GEOVIX_HILLSHADE_DEM_SOURCE_ID)) {
        map.removeSource(GEOVIX_HILLSHADE_DEM_SOURCE_ID);
      }
      hillshadeSourceKeyRef.current = '';
    } else {
      const hsKey = `${activeDemSource.id}|${activeDemSource.encoding}|${activeDemSource.maxZoom}|${activeDemSource.tileUrlTemplate}`;
      if (
        hillshadeSourceKeyRef.current !== hsKey ||
        !map.getSource(GEOVIX_HILLSHADE_DEM_SOURCE_ID)
      ) {
        if (map.getLayer(GEOVIX_HILLSHADE_LAYER_ID)) {
          map.removeLayer(GEOVIX_HILLSHADE_LAYER_ID);
        }
        if (map.getSource(GEOVIX_HILLSHADE_DEM_SOURCE_ID)) {
          map.removeSource(GEOVIX_HILLSHADE_DEM_SOURCE_ID);
        }
        map.addSource(GEOVIX_HILLSHADE_DEM_SOURCE_ID, {
          type: 'raster-dem',
          tiles: [activeDemSource.tileUrlTemplate],
          tileSize: activeDemSource.tileSize,
          maxzoom: activeDemSource.maxZoom,
          encoding: activeDemSource.encoding,
          attribution: activeDemSource.attribution,
        });
        hillshadeSourceKeyRef.current = hsKey;
      }

      const beforeLayerId = resolveHillshadeBeforeLayerId(map, managedLayerIds);
      const hsExag = Math.max(
        0.1,
        Math.min(1, terrainSettings?.hillshadeExaggeration ?? 0.7),
      );

      if (!map.getLayer(GEOVIX_HILLSHADE_LAYER_ID)) {
        map.addLayer(
          {
            id: GEOVIX_HILLSHADE_LAYER_ID,
            type: 'hillshade',
            source: GEOVIX_HILLSHADE_DEM_SOURCE_ID,
            layout: {visibility: 'visible'},
            paint: {
              'hillshade-method': 'standard',
              'hillshade-exaggeration': hsExag,
              'hillshade-shadow-color': '#0f172a',
              'hillshade-highlight-color': '#ffffff',
              'hillshade-accent-color': '#334155',
              'hillshade-illumination-direction': 315,
              'hillshade-illumination-anchor': 'map',
            },
          },
          beforeLayerId,
        );
      } else {
        map.setLayoutProperty(GEOVIX_HILLSHADE_LAYER_ID, 'visibility', 'visible');
        map.setPaintProperty(GEOVIX_HILLSHADE_LAYER_ID, 'hillshade-exaggeration', hsExag);

        const styleLayers = map.getStyle()?.layers ?? [];
        const hsIdx = styleLayers.findIndex((l) => l.id === GEOVIX_HILLSHADE_LAYER_ID);
        const targetIdx = beforeLayerId
          ? styleLayers.findIndex((l) => l.id === beforeLayerId)
          : -1;
        if (
          (targetIdx >= 0 && hsIdx > targetIdx) ||
          (!beforeLayerId && hsIdx >= 0 && hsIdx < styleLayers.length - 1)
        ) {
          map.moveLayer(GEOVIX_HILLSHADE_LAYER_ID, beforeLayerId);
        }
      }
    }

    // 2. Terreno 3D real (map.setTerrain)
    if (!wantTerrain || !activeDemSource) {
      if (map.getTerrain()) {
        map.setTerrain(null);
      }
      if (map.getSource(GEOVIX_TERRAIN_DEM_SOURCE_ID)) {
        map.removeSource(GEOVIX_TERRAIN_DEM_SOURCE_ID);
      }
      terrainSourceKeyRef.current = '';
    } else {
      const tKey = `${activeDemSource.id}|${activeDemSource.encoding}|${activeDemSource.maxZoom}|${activeDemSource.tileUrlTemplate}`;
      if (
        terrainSourceKeyRef.current !== tKey ||
        !map.getSource(GEOVIX_TERRAIN_DEM_SOURCE_ID)
      ) {
        if (map.getTerrain()) {
          map.setTerrain(null);
        }
        if (map.getSource(GEOVIX_TERRAIN_DEM_SOURCE_ID)) {
          map.removeSource(GEOVIX_TERRAIN_DEM_SOURCE_ID);
        }
        map.addSource(GEOVIX_TERRAIN_DEM_SOURCE_ID, {
          type: 'raster-dem',
          tiles: [activeDemSource.tileUrlTemplate],
          tileSize: activeDemSource.tileSize,
          maxzoom: activeDemSource.maxZoom,
          encoding: activeDemSource.encoding,
          attribution: activeDemSource.attribution,
        });
        terrainSourceKeyRef.current = tKey;
      }

      const safeExag = Math.max(1, Math.min(5, terrainSettings?.exaggeration ?? 1.5));
      const curTerrain = map.getTerrain();
      if (
        !curTerrain ||
        curTerrain.source !== GEOVIX_TERRAIN_DEM_SOURCE_ID ||
        Math.abs((curTerrain.exaggeration ?? 1) - safeExag) > 1e-4
      ) {
        map.setTerrain({
          source: GEOVIX_TERRAIN_DEM_SOURCE_ID,
          exaggeration: safeExag,
        });
      }
    }

    return {skipped: false, error: null};
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[GeoVix / MapLibre Terrain]', err);
    return {skipped: false, error: msg};
  }
}

interface MapViewportProps {
  layers: GeoLayer[];
  viewMode: ViewMode;
  camera: CameraState;
  toolMode: ToolMode;
  settings: AppSettings;
  selectedFeature: SelectedFeatureInfo | null;
  elevationSample: ElevationSample | null;
  fitBoundsTrigger: {bbox: [number, number, number, number]; nonce: number} | null;
  flyToTrigger: {
    lng: number;
    lat: number;
    zoom?: number;
    pitch?: number;
    bearing?: number;
    nonce: number;
  } | null;
  onCameraChange: (cam: CameraState) => void;
  onSelectFeature: (info: SelectedFeatureInfo | null) => void;
  onAddDrawnFeature: (feature: Feature<Geometry>) => void;
  onMeasurementChange: (result: MeasurementResult | null) => void;
  onQueryElevation: (lng: number, lat: number) => void;
  onQueryElevationGlobalFallback?: (lng: number, lat: number) => void;
  onMapReady: (map: maplibregl.Map | null) => void;
  onCursorMove: (lng: number, lat: number) => void;
  onStatusError: (msg: string | null) => void;
  onToolModeChange: (mode: ToolMode) => void;
  onFallbackToOsm: () => void;
  sketchResetNonce?: number;
  isochroneOrigin?: [number, number] | null;
  onPickIsochroneOrigin?: (lng: number, lat: number) => void;
  terrainSettings?: Terrain3DSettings;
  activeDemSource?: DemSourceConfig | null;
  topographicProfile?: TopographicProfileResult | null;
  profileHoverSample?: TopographicProfileSample | null;
  profileSelectedSample?: TopographicProfileSample | null;
  onFinishProfileLine?: (coordinates: [number, number][]) => void;
  onCloseElevationSample?: () => void;
  onTerrainDiagnosticsChange?: (diag: TerrainDiagnosticsState) => void;
  solarSettings?: SolarAnalysisSettings;
  solarPosition?: SolarPositionInfo | null;
  studyFeature?: Feature<Geometry> | null;
  studyTerrainMeshData?: TerrainMeshGridData | null;
  onSolarDiagnosticsChange?: (diag: SolarShadowDiagnostics | null) => void;
  visibilitySettings?: VisibilitySettings;
  losResult?: LineOfSightResult | null;
  losHoverSample?: LineOfSightSample | null;
  viewshedResult?: ViewshedResult | null;
  intervisibilityResult?: IntervisibilityResult | null;
  onPickLosObserver?: (lng: number, lat: number) => void;
  onPickLosTarget?: (lng: number, lat: number) => void;
  onPickViewshedObserver?: (lng: number, lat: number) => void;
  onPickIntervisibilityPoint?: (lng: number, lat: number) => void;
  demographyThematicGeoJson?: FeatureCollection<Polygon | MultiPolygon> | null;
  demographyThematicOpacity?: number;
  demographyClassification?: DemographyClassificationResult | null;
  demographyThematicTitle?: string | null;
  demographyAuditGeoJson?: FeatureCollection<Polygon | MultiPolygon> | null;
  demographyAuditTitle?: string | null;
  urbanCapacityGeoJson?: FeatureCollection<Polygon | MultiPolygon> | null;
  urbanCapacityOpacity?: number;
  urbanCapacityClassification?: UrbanCapacityClassificationResult | null;
  urbanCapacityTitle?: string | null;
  urbanLotZonesGeoJson?: FeatureCollection<Polygon | MultiPolygon> | null;
  buildableEnvelopeResult?: BuildableEnvelopeResult | null;
  buildableEnvelopeVisible?: boolean;
  buildableEnvelopeOpacity?: number;
  pickingEnvelopeFrontEdge?: boolean;
  onPickEnvelopeFrontEdge?: (edgeIndex: number) => void;
  setbackAuditResult?: SetbackAuditResult | null;
  setbackAuditVisible?: boolean;
  selectedSetbackAuditEdgeIndex?: number | null;
  onSelectSetbackAuditEdge?: (edgeIndex: number | null) => void;
  setbackAuditLabelMode?: SetbackAuditLabelMode;
  buildableEnvelopeGroundElevationM?: number;
  envelopeLotMeanMdtElevationM?: number | null;
  platformCutFillResult?: PlatformCutFillResult | null;
  platformLayerVisibility?: PlatformLayerVisibility;
  slopeModelResult?: SlopeModelResult | null;
  slopeLayerVisibility?: SlopeLayerVisibility;
  activeSlopeSection?: TechnicalSectionResult | null;
  pickingFreeSlopeSection?: boolean;
  freeSlopeSectionDraftPts?: [number, number][];
  onPickFreeSlopeSectionPoint?: (lng: number, lat: number) => void;
  localMdtLayers?: LocalMdtLayerConfig[];
  localMdtRevision?: number;
  // Fase 9.2.9.1: Edificações reais (camada independente do envelope simulado)
  realBuildingsDataset?: RealBuildingDataset | null;
  realBuildingsSettings?: RealBuildingDisplaySettings;
  selectedRealBuildingId?: string | null;
  onSelectRealBuilding?: (id: string | null) => void;
}

function buildBasemapStyle(settings: AppSettings): string | StyleSpecification {
  if (settings.basemapId === 'custom' && settings.customBasemapUrl.trim()) {
    return {
      version: 8,
      sources: {
        'basemap-custom': {
          type: 'raster',
          tiles: [settings.customBasemapUrl.trim()],
          tileSize: 256,
          attribution: 'Fonte personalizada configurada pelo usuário',
        },
      },
      layers: [
        {
          id: 'basemap-custom-layer',
          type: 'raster',
          source: 'basemap-custom',
          minzoom: 0,
          maxzoom: 22,
        },
      ],
    };
  }

  const normalizedId =
    settings.basemapId === 'carto-positron'
      ? 'openfreemap-positron'
      : settings.basemapId === 'carto-dark'
        ? 'openfreemap-dark'
        : settings.basemapId;

  const chosen = OPEN_BASEMAPS.find((b) => b.id === normalizedId) ?? OPEN_BASEMAPS[0];
  if (chosen.type === 'vector-style' && chosen.styleUrl) {
    return chosen.styleUrl;
  }

  return {
    version: 8,
    sources: {
      'basemap-raster': {
        type: 'raster',
        tiles: chosen.tiles ?? ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: chosen.attribution,
        maxzoom: chosen.maxZoom,
      },
    },
    layers: [
      {
        id: 'basemap-raster-layer',
        type: 'raster',
        source: 'basemap-raster',
        minzoom: 0,
        maxzoom: 22,
      },
    ],
  };
}

function resolveFeatureColor(feature: Feature<Geometry>, layer: GeoLayer): string {
  const {style} = layer;
  const props = feature.properties ?? {};
  if (style.symbologyMode === 'categorized' && style.classificationField) {
    const val = props[style.classificationField];
    const strVal = val === undefined || val === null ? '' : String(val);
    const rule = style.categoryRules.find((r) => r.value === strVal);
    if (rule) return rule.color;
  }
  if (style.symbologyMode === 'graduated' && style.classificationField) {
    const raw = props[style.classificationField];
    const num = typeof raw === 'number' ? raw : Number.parseFloat(String(raw ?? ''));
    if (Number.isFinite(num)) {
      const brk = style.graduatedBreaks.find((b) => num >= b.min && num <= b.max);
      if (brk) return brk.color;
    }
  }
  return style.fillColor;
}

function prepareGeoJsonForMap(
  layer: GeoLayer,
  defaultFloorHeight: number,
  terrainMeshData?: TerrainMeshGridData | null,
  activeDemSource?: DemSourceConfig | null,
): FeatureCollection<Geometry> {
  const filtered = filterFeatureCollection(layer.data, layer.filter);
  const floorH = layer.style.defaultFloorHeight || defaultFloorHeight || 3.0;

  return {
    type: 'FeatureCollection',
    features: filtered.features.map((f, idx) => {
      const color = resolveFeatureColor(f, layer);
      const props = (f.properties ?? {}) as Record<string, unknown>;
      let heightM = 0;
      let hasHeight = false;

      if (typeof props._geoarch_volumetry_status === 'string') {
        hasHeight =
          props._geoarch_has_height === true &&
          typeof props._geoarch_height === 'number' &&
          Number.isFinite(props._geoarch_height) &&
          props._geoarch_height > 0;
        heightM = hasHeight ? Number((props._geoarch_height as number).toFixed(2)) : 0;
      } else if (hasCotaMdsAttribute(props)) {
        const info = inspectBuildingVolumetry(f, {
          layer,
          terrainMeshData,
          activeDemSource,
        });
        hasHeight = info.relativeHeightM !== null && info.relativeHeightM > 0;
        heightM = hasHeight && info.relativeHeightM !== null ? info.relativeHeightM : 0;
      } else {
        const hInfo = resolveFeatureHeight(
          props,
          layer.style.heightField,
          layer.style.levelsField,
          floorH,
        );
        hasHeight = hInfo.height !== null && hInfo.height > 0;
        heightM = hasHeight && hInfo.height !== null ? hInfo.height : 0;
      }

      return {
        ...f,
        properties: {
          ...props,
          _geoarch_idx: idx,
          _geoarch_layer_id: layer.id,
          _geoarch_color: color,
          _geoarch_height: heightM,
          _geoarch_has_height: hasHeight,
        },
      };
    }),
  };
}

export const MapViewport: React.FC<MapViewportProps> = ({
  layers,
  viewMode,
  camera,
  toolMode,
  settings,
  selectedFeature,
  elevationSample,
  fitBoundsTrigger,
  flyToTrigger,
  onCameraChange,
  onSelectFeature,
  onAddDrawnFeature,
  onMeasurementChange,
  onQueryElevation,
  onQueryElevationGlobalFallback,
  onMapReady,
  onCursorMove,
  onStatusError,
  onToolModeChange,
  onFallbackToOsm,
  sketchResetNonce = 0,
  isochroneOrigin = null,
  onPickIsochroneOrigin,
  terrainSettings,
  activeDemSource = null,
  topographicProfile = null,
  profileHoverSample = null,
  profileSelectedSample = null,
  onFinishProfileLine,
  onCloseElevationSample,
  onTerrainDiagnosticsChange,
  solarSettings,
  solarPosition = null,
  studyFeature = null,
  studyTerrainMeshData = null,
  onSolarDiagnosticsChange,
  visibilitySettings,
  losResult = null,
  losHoverSample = null,
  viewshedResult = null,
  intervisibilityResult = null,
  onPickLosObserver,
  onPickLosTarget,
  onPickViewshedObserver,
  onPickIntervisibilityPoint,
  demographyThematicGeoJson = null,
  demographyThematicOpacity = 0.65,
  demographyClassification = null,
  demographyThematicTitle = null,
  demographyAuditGeoJson = null,
  demographyAuditTitle = null,
  urbanCapacityGeoJson = null,
  urbanCapacityOpacity = 0.68,
  urbanCapacityClassification = null,
  urbanCapacityTitle = null,
  urbanLotZonesGeoJson = null,
  buildableEnvelopeResult = null,
  buildableEnvelopeVisible = true,
  buildableEnvelopeOpacity = 0.62,
  pickingEnvelopeFrontEdge = false,
  onPickEnvelopeFrontEdge,
  setbackAuditResult = null,
  setbackAuditVisible = true,
  selectedSetbackAuditEdgeIndex = null,
  onSelectSetbackAuditEdge,
  setbackAuditLabelMode = DEFAULT_SETBACK_AUDIT_LABEL_MODE,
  buildableEnvelopeGroundElevationM = 0,
  envelopeLotMeanMdtElevationM = null,
  platformCutFillResult = null,
  platformLayerVisibility,
  slopeModelResult = null,
  slopeLayerVisibility,
  activeSlopeSection = null,
  pickingFreeSlopeSection = false,
  freeSlopeSectionDraftPts = [],
  onPickFreeSlopeSectionPoint,
  localMdtLayers = [],
  localMdtRevision = 0,
  realBuildingsDataset = null,
  realBuildingsSettings,
  selectedRealBuildingId = null,
  onSelectRealBuilding,
}) => {
  ensureLocalMdtProtocolsRegistered();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleKeyRef = useRef<string>('');
  const styleLoadedRef = useRef<boolean>(false);
  const [styleRevision, setStyleRevision] = useState(0);
  const managedLayerIdsRef = useRef<string[]>([]);
  const managedSourceIdsRef = useRef<string[]>([]);
  const visibilityLayerIdsRef = useRef<string[]>([]);
  const visibilitySourceIdsRef = useRef<string[]>([]);
  const demographyLayerIdsRef = useRef<string[]>([]);
  const demographySourceIdsRef = useRef<string[]>([]);
  const urbanLayerIdsRef = useRef<string[]>([]);
  const urbanSourceIdsRef = useRef<string[]>([]);
  const envelopeLayerIdsRef = useRef<string[]>([]);
  const envelopeSourceIdsRef = useRef<string[]>([]);
  const localMdtLayerIdsRef = useRef<string[]>([]);
  const localMdtSourceIdsRef = useRef<string[]>([]);
  const terrainSourceKeyRef = useRef<string>('');
  const hillshadeSourceKeyRef = useRef<string>('');
  const terrainErrorsRef = useRef<string[]>([]);
  const prevTerrainEnabledRef = useRef<boolean>(Boolean(terrainSettings?.enabled));

  // Refs para evitar stale closures dentro dos handlers do mapa
  const toolModeRef = useRef<ToolMode>(toolMode);
  toolModeRef.current = toolMode;
  const layersRef = useRef<GeoLayer[]>(layers);
  layersRef.current = layers;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const activeDemSourceRef = useRef<DemSourceConfig | null>(activeDemSource);
  activeDemSourceRef.current = activeDemSource;
  const onPickIsochroneOriginRef = useRef(onPickIsochroneOrigin);
  onPickIsochroneOriginRef.current = onPickIsochroneOrigin;
  const onFinishProfileLineRef = useRef(onFinishProfileLine);
  onFinishProfileLineRef.current = onFinishProfileLine;
  const onTerrainDiagnosticsChangeRef = useRef(onTerrainDiagnosticsChange);
  onTerrainDiagnosticsChangeRef.current = onTerrainDiagnosticsChange;
  const onQueryElevationRef = useRef(onQueryElevation);
  onQueryElevationRef.current = onQueryElevation;
  const onSolarDiagnosticsChangeRef = useRef(onSolarDiagnosticsChange);
  onSolarDiagnosticsChangeRef.current = onSolarDiagnosticsChange;
  const onPickLosObserverRef = useRef(onPickLosObserver);
  onPickLosObserverRef.current = onPickLosObserver;
  const onPickLosTargetRef = useRef(onPickLosTarget);
  onPickLosTargetRef.current = onPickLosTarget;
  const onPickViewshedObserverRef = useRef(onPickViewshedObserver);
  onPickViewshedObserverRef.current = onPickViewshedObserver;
  const onPickIntervisibilityPointRef = useRef(onPickIntervisibilityPoint);
  onPickIntervisibilityPointRef.current = onPickIntervisibilityPoint;
  const pickingEnvelopeFrontEdgeRef = useRef<boolean>(pickingEnvelopeFrontEdge);
  pickingEnvelopeFrontEdgeRef.current = pickingEnvelopeFrontEdge;
  const onPickEnvelopeFrontEdgeRef = useRef(onPickEnvelopeFrontEdge);
  onPickEnvelopeFrontEdgeRef.current = onPickEnvelopeFrontEdge;
  const onSelectSetbackAuditEdgeRef = useRef(onSelectSetbackAuditEdge);
  onSelectSetbackAuditEdgeRef.current = onSelectSetbackAuditEdge;
  const setbackAuditResultRef = useRef(setbackAuditResult);
  setbackAuditResultRef.current = setbackAuditResult;
  const setbackAuditVisibleRef = useRef(setbackAuditVisible);
  setbackAuditVisibleRef.current = setbackAuditVisible;
  const selectedSetbackAuditEdgeIndexRef = useRef(selectedSetbackAuditEdgeIndex);
  selectedSetbackAuditEdgeIndexRef.current = selectedSetbackAuditEdgeIndex;
  const setbackAuditLabelModeRef = useRef<SetbackAuditLabelMode>(setbackAuditLabelMode);
  setbackAuditLabelModeRef.current = setbackAuditLabelMode;
  const auditPopupRef = useRef<maplibregl.Popup | null>(null);
  const auditRafRef = useRef<number | null>(null);
  const cursorRafRef = useRef<number | null>(null);
  const pendingCursorCoordRef = useRef<[number, number] | null>(null);
  const envSourceDataRef = useRef<Map<string, unknown>>(new Map());
  const localMdtLayerMetaRef = useRef<Map<string, {palette: string; opacity: number}>>(new Map());
  const lastLocalMdtRevisionRef = useRef<number>(localMdtRevision);
  const lastLocalMdtStyleRevRef = useRef<number>(0);
  const lastEnvStyleRevRef = useRef<number>(0);
  const onSelectRealBuildingRef = useRef(onSelectRealBuilding);
  onSelectRealBuildingRef.current = onSelectRealBuilding;
  const realBldSourceDataRef = useRef<unknown>(null);
  const realBldLayerIdsRef = useRef<string[]>([]);
  const realBldStyleRevRef = useRef<number>(0);

  const updateAuditLabelsInPlace = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;
    const src = map.getSource('geovix-src-audit-labels') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const res = setbackAuditResultRef.current;
    const visible = setbackAuditVisibleRef.current;
    if (!visible || !res) {
      src.setData({type: 'FeatureCollection', features: []});
      return;
    }
    const container = containerRef.current;
    const layout = computeSmartSetbackAuditLabels({
      auditResult: res,
      labelMode: setbackAuditLabelModeRef.current,
      selectedEdgeIndex: selectedSetbackAuditEdgeIndexRef.current,
      zoom: map.getZoom(),
      project: (lngLat) => map.project(lngLat),
      viewport: container
        ? {width: container.clientWidth || 800, height: container.clientHeight || 600}
        : undefined,
    });
    src.setData(layout.labelCollection);
  };

  const openAuditPopupForEdge = (edgeIndex: number | null) => {
    const map = mapRef.current;
    const res = setbackAuditResultRef.current;
    const visible = setbackAuditVisibleRef.current;
    if (!map || !visible || !res || edgeIndex === null) {
      auditPopupRef.current?.remove();
      auditPopupRef.current = null;
      return;
    }
    const edge = res.edges.find((e) => e.edgeIndex === edgeIndex);
    if (!edge) {
      auditPopupRef.current?.remove();
      auditPopupRef.current = null;
      return;
    }
    const anchor = getSetbackAuditEdgeAnchor(edge, res.hasFootprint);
    const contentEl = buildSetbackAuditPopupElement(edge, res);
    if (!auditPopupRef.current) {
      auditPopupRef.current = new maplibregl.Popup({
        closeButton: true,
        closeOnClick: false,
        maxWidth: '280px',
        offset: 18,
      });
    }
    auditPopupRef.current.setLngLat(anchor).setDOMContent(contentEl).addTo(map);
  };
  const pickingFreeSlopeSectionRef = useRef<boolean>(pickingFreeSlopeSection);
  pickingFreeSlopeSectionRef.current = pickingFreeSlopeSection;
  const onPickFreeSlopeSectionPointRef = useRef(onPickFreeSlopeSectionPoint);
  onPickFreeSlopeSectionPointRef.current = onPickFreeSlopeSectionPoint;

  const emitTerrainDiagnostics = () => {
    const cb = onTerrainDiagnosticsChangeRef.current;
    if (!cb) return;
    cb(
      readTerrainDiagnosticsSnapshot(
        mapRef.current,
        activeDemSourceRef.current,
        terrainErrorsRef.current,
      ),
    );
  };

  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);
  const [circleCenter, setCircleCenter] = useState<[number, number] | null>(null);
  const [circleRadiusInput, setCircleRadiusInput] = useState<string>('250');
  const [hoverCoord, setHoverCoord] = useState<[number, number] | null>(null);
  const [legendOpen, setLegendOpen] = useState(true);
  const [webglLost, setWebglLost] = useState(false);
  const [basemapError, setBasemapError] = useState<string | null>(null);

  // Busca de localização (Nominatim)
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodingResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const drawPointsRef = useRef<[number, number][]>(drawPoints);
  drawPointsRef.current = drawPoints;
  const circleCenterRef = useRef<[number, number] | null>(circleCenter);
  circleCenterRef.current = circleCenter;
  const onMeasurementChangeRef = useRef(onMeasurementChange);
  onMeasurementChangeRef.current = onMeasurementChange;

  // Limpar vértices ao trocar de ferramenta ou quando a Área de Estudo for removida/substituída
  useEffect(() => {
    setDrawPoints([]);
    setCircleCenter(null);
    setHoverCoord(null);
    if (toolMode !== 'measure-distance' && toolMode !== 'measure-area') {
      onMeasurementChangeRef.current(null);
    }
  }, [toolMode, sketchResetNonce]);

  // Inicializar MapLibre GL JS
  useEffect(() => {
    if (!containerRef.current) return;

    const initialStyle = buildBasemapStyle(settings);
    styleKeyRef.current = `${settings.basemapId}::${settings.customBasemapUrl}`;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: initialStyle,
      center: [camera.lng, camera.lat],
      zoom: camera.zoom,
      pitch: viewMode === '3D' ? Math.max(camera.pitch, 50) : 0,
      bearing: camera.bearing,
      maxPitch: 75,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
        antialias: true,
      },
      attributionControl: {compact: true},
    });

    mapRef.current = map;
    styleLoadedRef.current = false;
    onMapReady(map);

    const canvas = map.getCanvas();
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const handleContextRestored = () => {
      setWebglLost(false);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    map.on('style.load', () => {
      styleLoadedRef.current = true;
      setBasemapError(null);
      onStatusError(null);
      map.resize();
      setStyleRevision((r) => r + 1);
      emitTerrainDiagnostics();
    });

    map.on('load', () => {
      styleLoadedRef.current = true;
      emitTerrainDiagnostics();
    });

    map.on('terrain', () => {
      emitTerrainDiagnostics();
    });

    map.on('sourcedata', (ev: maplibregl.MapSourceDataEvent) => {
      if (
        ev.sourceId === GEOVIX_TERRAIN_DEM_SOURCE_ID ||
        ev.sourceId === GEOVIX_HILLSHADE_DEM_SOURCE_ID
      ) {
        emitTerrainDiagnostics();
      }
    });

    map.on('idle', () => {
      emitTerrainDiagnostics();
    });

    map.on('pitchend', () => {
      emitTerrainDiagnostics();
    });

    map.on('error', (e: maplibregl.ErrorEvent) => {
      const errEv = e as maplibregl.ErrorEvent & {sourceId?: string};
      const err = e.error as (Error & {status?: number; url?: string}) | undefined;
      const msg = err?.message ?? '';
      if (!msg || msg.includes('AbortError') || msg.includes('aborted')) {
        return;
      }

      const activeDemPrefix = activeDemSourceRef.current?.tileUrlTemplate
        ? activeDemSourceRef.current.tileUrlTemplate.split('{z}')[0]
        : '';
      const isDemError =
        errEv.sourceId === GEOVIX_TERRAIN_DEM_SOURCE_ID ||
        errEv.sourceId === GEOVIX_HILLSHADE_DEM_SOURCE_ID ||
        (Boolean(activeDemPrefix) &&
          ((typeof err?.url === 'string' && err.url.includes(activeDemPrefix)) ||
            msg.includes(activeDemPrefix))) ||
        msg.includes('elevation-tiles-prod');

      if (isDemError) {
        const detail = `${errEv.sourceId ?? 'DEM'}: ${msg}`;
        if (!terrainErrorsRef.current.includes(detail)) {
          terrainErrorsRef.current = [...terrainErrorsRef.current.slice(-4), detail];
        }
        console.warn('[GeoVix / MapLibre DEM]', err ?? e);
        emitTerrainDiagnostics();
        return;
      }

      console.error('[GeoVix / MapLibre]', err ?? e);

      if (msg.toLowerCase().includes('worker')) {
        const wMsg =
          'Erro ao carregar o processador cartográfico (Web Worker) do MapLibre. Recarregue ou utilize a base raster OpenStreetMap.';
        setBasemapError(wMsg);
        onStatusError(wMsg);
        return;
      }

      if (
        msg.toLowerCase().includes('style') ||
        msg.includes('Failed to fetch') ||
        msg.includes('AJAXError') ||
        (typeof err?.status === 'number' && err.status >= 400)
      ) {
        const sMsg = `Falha ao carregar o mapa-base (${msg}). Verifique a conexão ou alterne para o OpenStreetMap Padrão.`;
        setBasemapError(sMsg);
        onStatusError(sMsg);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(containerRef.current);

    map.on('moveend', () => {
      const center = map.getCenter();
      onCameraChange({
        lng: center.lng,
        lat: center.lat,
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });
      emitTerrainDiagnostics();
      updateAuditLabelsInPlace();
    });

    map.on('move', () => {
      if (!setbackAuditVisibleRef.current || !setbackAuditResultRef.current) return;
      if (setbackAuditLabelModeRef.current === 'hidden') return;
      if (auditRafRef.current !== null) return;
      auditRafRef.current = window.requestAnimationFrame(() => {
        auditRafRef.current = null;
        updateAuditLabelsInPlace();
      });
    });

    map.on('mousemove', (e: MapMouseEvent) => {
      pendingCursorCoordRef.current = [e.lngLat.lng, e.lngLat.lat];
      if (cursorRafRef.current !== null) return;
      cursorRafRef.current = window.requestAnimationFrame(() => {
        cursorRafRef.current = null;
        const coord = pendingCursorCoordRef.current;
        if (!coord) return;
        onCursorMove(coord[0], coord[1]);
        if (toolModeRef.current !== 'select') {
          setHoverCoord(coord);
        }
      });
    });

    map.on('click', (e: MapMouseEvent) => {
      const mode = toolModeRef.current;
      const coord: [number, number] = [e.lngLat.lng, e.lngLat.lat];

      if (mode === 'elevation-query') {
        onQueryElevationRef.current(coord[0], coord[1]);
        return;
      }

      if (pickingFreeSlopeSectionRef.current && onPickFreeSlopeSectionPointRef.current) {
        onPickFreeSlopeSectionPointRef.current(coord[0], coord[1]);
        return;
      }

      if (mode === 'isochrone-origin') {
        onPickIsochroneOriginRef.current?.(coord[0], coord[1]);
        onToolModeChange('select');
        return;
      }

      if (mode === 'los-observer') {
        onPickLosObserverRef.current?.(coord[0], coord[1]);
        onToolModeChange('select');
        return;
      }

      if (mode === 'los-target') {
        onPickLosTargetRef.current?.(coord[0], coord[1]);
        onToolModeChange('select');
        return;
      }

      if (mode === 'viewshed-observer') {
        onPickViewshedObserverRef.current?.(coord[0], coord[1]);
        onToolModeChange('select');
        return;
      }

      if (mode === 'intervis-point') {
        onPickIntervisibilityPointRef.current?.(coord[0], coord[1]);
        return;
      }

      if (mode === 'draw-circle') {
        setCircleCenter(coord);
        return;
      }

      if (mode === 'draw-point') {
        onAddDrawnFeature({
          type: 'Feature',
          properties: {
            nome: `Ponto ${new Date().toLocaleTimeString('pt-BR')}`,
            criado_em: new Date().toISOString(),
          },
          geometry: {type: 'Point', coordinates: coord},
        });
        return;
      }

      if (mode === 'draw-rectangle') {
        const pts = drawPointsRef.current;
        if (pts.length === 0) {
          setDrawPoints([coord]);
        } else {
          const [x1, y1] = pts[0];
          const [x2, y2] = coord;
          const minX = Math.min(x1, x2);
          const maxX = Math.max(x1, x2);
          const minY = Math.min(y1, y2);
          const maxY = Math.max(y1, y2);
          if (Math.abs(maxX - minX) > 1e-7 && Math.abs(maxY - minY) > 1e-7) {
            onAddDrawnFeature({
              type: 'Feature',
              properties: {
                nome: `Retângulo ${new Date().toLocaleTimeString('pt-BR')}`,
                criado_em: new Date().toISOString(),
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [minX, minY],
                    [maxX, minY],
                    [maxX, maxY],
                    [minX, maxY],
                    [minX, minY],
                  ],
                ],
              },
            });
          }
          setDrawPoints([]);
        }
        return;
      }

      if (
        mode === 'draw-polygon' ||
        mode === 'draw-line' ||
        mode === 'draw-profile' ||
        mode === 'measure-distance' ||
        mode === 'measure-area'
      ) {
        setDrawPoints((prev) => {
          const next = [...prev, coord];
          if (mode === 'measure-distance') {
            onMeasurementChange({
              mode: 'distance',
              coordinates: next,
              totalDistanceMeters: computeDistanceMeters(next),
              areaSquareMeters: 0,
              perimeterMeters: 0,
              completed: false,
            });
          } else if (mode === 'measure-area') {
            const {areaM2, perimeterM} = computePolygonAreaAndPerimeter(next);
            onMeasurementChange({
              mode: 'area',
              coordinates: next,
              totalDistanceMeters: 0,
              areaSquareMeters: areaM2,
              perimeterMeters: perimeterM,
              completed: false,
            });
          }
          return next;
        });
        return;
      }

      // Modo seleção
      const queryLayerIds = managedLayerIdsRef.current.filter((id) =>
        id.startsWith('geoarch-fill-') ||
        id.startsWith('geoarch-extrude-') ||
        id.startsWith('geoarch-line-') ||
        id.startsWith('geoarch-point-'),
      );

      let hits: MapGeoJSONFeature[] = [];
      if (queryLayerIds.length > 0) {
        const existingIds = queryLayerIds.filter((id) => Boolean(map.getLayer(id)));
        if (existingIds.length > 0) {
          hits = map.queryRenderedFeatures(e.point, {layers: existingIds});
        }
      }

      if (hits.length > 0) {
        const hit = hits[0];
        const layerId = String(hit.properties?._geoarch_layer_id ?? '');
        const idx = typeof hit.properties?._geoarch_idx === 'number' ? hit.properties._geoarch_idx : undefined;
        const targetLayer = layersRef.current.find((l) => l.id === layerId);

        const cleanProps: Record<string, unknown> = {};
        if (hit.properties) {
          for (const [k, v] of Object.entries(hit.properties)) {
            if (!k.startsWith('_geoarch')) cleanProps[k] = v;
          }
        }

        const originalFeature =
          targetLayer && idx !== undefined ? targetLayer.data.features[idx] : undefined;

        onSelectFeature({
          layerId: targetLayer?.id ?? layerId,
          layerName: targetLayer?.name ?? 'Camada Vetorial',
          featureIndex: idx,
          feature: originalFeature ?? {
            type: 'Feature',
            properties: cleanProps,
            geometry: hit.geometry as Geometry,
          },
          isBasemapFeature: false,
        });
        return;
      }

      // Fase 9.2.6: seleção manual de aresta frontal / clique em envelope 3D
      if (pickingEnvelopeFrontEdgeRef.current && map.getLayer('geovix-env-edges')) {
        const bbox: [[number, number], [number, number]] = [
          [e.point.x - 10, e.point.y - 10],
          [e.point.x + 10, e.point.y + 10],
        ];
        const edgeHits = map.queryRenderedFeatures(bbox, {layers: ['geovix-env-edges']});
        if (edgeHits.length > 0) {
          const idx = Number(edgeHits[0].properties?._env_edge_index);
          if (Number.isFinite(idx) && onPickEnvelopeFrontEdgeRef.current) {
            onPickEnvelopeFrontEdgeRef.current(idx);
            return;
          }
        }
      }

      // Fase 9.2.7.3 / 9.2.7.3.1: seleção de divisa, linha de medição ou rótulo da auditoria de afastamentos
      const auditHitLayers = [
        'geovix-audit-boundaries',
        'geovix-audit-lines',
        'geovix-audit-labels',
        'geovix-audit-labels-selected',
      ].filter((lid) => Boolean(map.getLayer(lid)));
      if (auditHitLayers.length > 0 && onSelectSetbackAuditEdgeRef.current) {
        const bbox: [[number, number], [number, number]] = [
          [e.point.x - 10, e.point.y - 10],
          [e.point.x + 10, e.point.y + 10],
        ];
        const auditHits = map.queryRenderedFeatures(bbox, {layers: auditHitLayers});
        if (auditHits.length > 0) {
          const idx = Number(auditHits[0].properties?._audit_edge_index);
          if (Number.isFinite(idx)) {
            openAuditPopupForEdge(idx);
            onSelectSetbackAuditEdgeRef.current(idx);
            return;
          }
        }
      }

      if (onSelectRealBuildingRef.current) {
        const rbLayers = ['geovix-real-bld-extrusions', 'geovix-real-bld-fill'].filter((lid) =>
          Boolean(map.getLayer(lid)),
        );
        if (rbLayers.length > 0) {
          const rbHits = map.queryRenderedFeatures(e.point, {layers: rbLayers});
          if (rbHits.length > 0) {
            const rbId = rbHits[0].properties?._rb_id;
            if (rbId !== undefined && rbId !== null && String(rbId).trim() !== '') {
              onSelectRealBuildingRef.current(String(rbId));
              return;
            }
          }
        }
      }

      if (map.getLayer('geovix-env-extrusions')) {
        const envHits = map.queryRenderedFeatures(e.point, {
          layers: ['geovix-env-extrusions'],
        });
        if (envHits.length > 0) {
          const hit = envHits[0];
          const cleanProps: Record<string, unknown> = {};
          if (hit.properties) {
            for (const [k, v] of Object.entries(hit.properties)) {
              cleanProps[k] = v;
            }
          }
          onSelectFeature({
            layerId: 'geovix-envelope-3d',
            layerName: `Envelope Edificável 3D — ${String(cleanProps._env_zone_code ?? 'Lote')}`,
            feature: {
              type: 'Feature',
              properties: cleanProps,
              geometry: hit.geometry as Geometry,
            },
            isBasemapFeature: false,
          });
          return;
        }
      }

      if (map.getLayer('geovix-demo-audit-fill')) {
        const auditHits = map.queryRenderedFeatures(e.point, {
          layers: ['geovix-demo-audit-fill'],
        });
        if (auditHits.length > 0) {
          const hit = auditHits[0];
          const cleanProps: Record<string, unknown> = {};
          if (hit.properties) {
            for (const [k, v] of Object.entries(hit.properties)) {
              if (!k.startsWith('_geoarch')) cleanProps[k] = v;
            }
          }
          onSelectFeature({
            layerId: 'geovix-demo-tracts',
            layerName: String(
              cleanProps._demo_audit_label ?? 'Auditoria Setor Censitário (IBGE 2022)',
            ),
            feature: {
              type: 'Feature',
              properties: cleanProps,
              geometry: hit.geometry as Geometry,
            },
            isBasemapFeature: false,
          });
          return;
        }
      }

      if (map.getLayer('geovix-demo-fill')) {
        const demoHits = map.queryRenderedFeatures(e.point, {layers: ['geovix-demo-fill']});
        if (demoHits.length > 0) {
          const hit = demoHits[0];
          const cleanProps: Record<string, unknown> = {};
          if (hit.properties) {
            for (const [k, v] of Object.entries(hit.properties)) {
              if (!k.startsWith('_geoarch')) cleanProps[k] = v;
            }
          }
          const isTract = cleanProps._demo_unit === 'tracts';
          onSelectFeature({
            layerId: isTract ? 'geovix-demo-tracts' : 'geovix-demo-neighborhoods',
            layerName: isTract
              ? 'Setor Censitário (IBGE 2022)'
              : 'Bairro Oficial (PMV · IBGE 2022)',
            feature: {
              type: 'Feature',
              properties: cleanProps,
              geometry: hit.geometry as Geometry,
            },
            isBasemapFeature: false,
          });
          return;
        }
      }

      if (map.getLayer('geovix-urban-fill')) {
        const urbanHits = map.queryRenderedFeatures(e.point, {layers: ['geovix-urban-fill']});
        if (urbanHits.length > 0) {
          const hit = urbanHits[0];
          const cleanProps: Record<string, unknown> = {};
          if (hit.properties) {
            for (const [k, v] of Object.entries(hit.properties)) {
              if (!k.startsWith('_geoarch')) cleanProps[k] = v;
            }
          }
          const unit = cleanProps._urban_unit;
          onSelectFeature({
            layerId:
              unit === 'blocks'
                ? 'geovix-urban-block'
                : unit === 'neighborhoods'
                  ? 'geovix-urban-neighborhood'
                  : 'geovix-urban-lot',
            layerName:
              unit === 'blocks'
                ? 'Quadra — Potencial Construtivo'
                : unit === 'neighborhoods'
                  ? 'Bairro — Capacidade Urbanística'
                  : 'Lote — Potencial Construtivo',
            feature: {
              type: 'Feature',
              properties: cleanProps,
              geometry: hit.geometry as Geometry,
            },
            isBasemapFeature: false,
          });
          return;
        }
      }

      // Se houver camada vetorial de mapa base (ex: OpenFreeMap)
      const baseHits = map.queryRenderedFeatures(e.point);
      if (baseHits.length > 0) {
        const hit = baseHits[0];
        onSelectFeature({
          layerId: hit.layer?.id ?? 'basemap',
          layerName: `Mapa base (${hit.sourceLayer || hit.layer?.id || 'OSM'})`,
          feature: {
            type: 'Feature',
            properties: hit.properties ?? {},
            geometry: hit.geometry as Geometry,
          },
          isBasemapFeature: true,
        });
      } else {
        onSelectFeature(null);
      }
    });

    map.on('dblclick', (e: MapMouseEvent) => {
      const mode = toolModeRef.current;
      if (
        mode === 'draw-polygon' ||
        mode === 'draw-line' ||
        mode === 'draw-profile' ||
        mode === 'measure-distance' ||
        mode === 'measure-area'
      ) {
        e.preventDefault();
        finishCurrentSketch();
      }
    });

    return () => {
      resizeObserver.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      onMapReady(null);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finishCurrentSketch = () => {
    const mode = toolModeRef.current;
    const pts = drawPointsRef.current;

    if (mode === 'draw-line' && pts.length >= 2) {
      onAddDrawnFeature({
        type: 'Feature',
        properties: {
          nome: `Linha ${new Date().toLocaleTimeString('pt-BR')}`,
          criado_em: new Date().toISOString(),
        },
        geometry: {type: 'LineString', coordinates: pts},
      });
      setDrawPoints([]);
      setHoverCoord(null);
      return;
    }

    if (mode === 'draw-profile' && pts.length >= 2) {
      onFinishProfileLineRef.current?.(pts);
      setDrawPoints([]);
      setHoverCoord(null);
      onToolModeChange('select');
      return;
    }

    if (mode === 'draw-polygon' && pts.length >= 3) {
      onAddDrawnFeature({
        type: 'Feature',
        properties: {
          nome: `Polígono ${new Date().toLocaleTimeString('pt-BR')}`,
          criado_em: new Date().toISOString(),
        },
        geometry: {type: 'Polygon', coordinates: [[...pts, pts[0]]]},
      });
      setDrawPoints([]);
      setHoverCoord(null);
      return;
    }

    if (mode === 'measure-distance' && pts.length >= 2) {
      onMeasurementChange({
        mode: 'distance',
        coordinates: pts,
        totalDistanceMeters: computeDistanceMeters(pts),
        areaSquareMeters: 0,
        perimeterMeters: 0,
        completed: true,
      });
      setDrawPoints([]);
      setHoverCoord(null);
      return;
    }

    if (mode === 'measure-area' && pts.length >= 3) {
      const {areaM2, perimeterM} = computePolygonAreaAndPerimeter(pts);
      onMeasurementChange({
        mode: 'area',
        coordinates: pts,
        totalDistanceMeters: 0,
        areaSquareMeters: areaM2,
        perimeterMeters: perimeterM,
        completed: true,
      });
      setDrawPoints([]);
      setHoverCoord(null);
    }
  };

  const confirmCircleSketch = () => {
    const center = circleCenterRef.current;
    if (!center) return;
    const radiusM = Number.parseFloat(circleRadiusInput);
    if (!Number.isFinite(radiusM) || radiusM < 5) return;
    const circlePoly = createCirclePolygon(center, radiusM);
    setCircleCenter(null);
    setDrawPoints([]);
    setHoverCoord(null);
    onAddDrawnFeature(circlePoly);
    onToolModeChange('select');
  };

  // Tecla Escape para cancelar desenho atual
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (drawPointsRef.current.length > 0 || circleCenterRef.current) {
          setDrawPoints([]);
          setCircleCenter(null);
          setHoverCoord(null);
        } else if (toolModeRef.current !== 'select') {
          onToolModeChange('select');
        }
      } else if (ev.key === 'Enter' && drawPointsRef.current.length >= 2) {
        finishCurrentSketch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Atualizar mapa base quando mudar configuração
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextKey = `${settings.basemapId}::${settings.customBasemapUrl}`;
    if (styleKeyRef.current === nextKey) return;
    styleKeyRef.current = nextKey;
    styleLoadedRef.current = false;
    setBasemapError(null);
    managedLayerIdsRef.current = [];
    managedSourceIdsRef.current = [];
    envSourceDataRef.current.clear();
    localMdtLayerMetaRef.current.clear();
    terrainSourceKeyRef.current = '';
    hillshadeSourceKeyRef.current = '';
    terrainErrorsRef.current = [];
    map.setStyle(buildBasemapStyle(settings));
  }, [settings.basemapId, settings.customBasemapUrl, settings]);

  // Alternar 2D / 3D suavemente (preserva estado do MapLibre ao entrar/sair do 3D Explodido)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (viewMode === '3D-EXPLODED') return;
    requestAnimationFrame(() => map.resize());
    if (viewMode === '3D') {
      map.easeTo({
        pitch: Math.max(map.getPitch(), 55),
        bearing: map.getBearing() === 0 ? -18 : map.getBearing(),
        duration: 450,
      });
    } else {
      map.easeTo({
        pitch: 0,
        bearing: 0,
        duration: 450,
      });
    }
  }, [viewMode]);

  // Enquadrar inclinação oblíqua inicial quando Relevo 3D passa de desativado -> ativado (sem travar navegação manual)
  useEffect(() => {
    const map = mapRef.current;
    const nowEnabled = Boolean(terrainSettings?.enabled);
    const wasEnabled = prevTerrainEnabledRef.current;
    prevTerrainEnabledRef.current = nowEnabled;
    if (!map || !nowEnabled || wasEnabled || viewMode === '3D-EXPLODED') return;
    if (map.getPitch() < 35) {
      map.easeTo({
        pitch: 55,
        bearing: map.getBearing() === 0 ? -18 : map.getBearing(),
        duration: 450,
      });
    }
  }, [terrainSettings?.enabled, viewMode]);

  // Enquadrar bounding box quando solicitado (ex: Zoom para Camada ou Localizar no Mapa 2D)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fitBoundsTrigger) return;
    const raf = requestAnimationFrame(() => {
      map.resize();
      const [w, s, e, n] = fitBoundsTrigger.bbox;
      if (w === e && s === n) {
        map.flyTo({center: [w, s], zoom: 17, duration: 700});
      } else {
        map.fitBounds(
          [
            [w, s],
            [e, n],
          ],
          {padding: 60, duration: 700, maxZoom: 18.5},
        );
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [fitBoundsTrigger]);

  // Voar para coordenada específica (preserva ou aplica pitch/bearing opcionais)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToTrigger) return;
    const raf = requestAnimationFrame(() => {
      map.resize();
      map.flyTo({
        center: [flyToTrigger.lng, flyToTrigger.lat],
        zoom: flyToTrigger.zoom ?? 16,
        ...(typeof flyToTrigger.pitch === 'number' ? {pitch: flyToTrigger.pitch} : {}),
        ...(typeof flyToTrigger.bearing === 'number' ? {bearing: flyToTrigger.bearing} : {}),
        duration: 800,
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [flyToTrigger]);

  // Sincronizar camadas do projeto + seleção + preview de desenho + ponto de altitude no MapLibre
  const syncLayersToMap = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    // Remover camadas e fontes gerenciadas anteriormente (e qualquer resíduo geoarch-* órfão)
    try {
      const style = map.getStyle();
      const existingLayerIds = new Set<string>(managedLayerIdsRef.current);
      for (const sl of style?.layers ?? []) {
        if (sl.id.startsWith('geoarch-')) {
          existingLayerIds.add(sl.id);
        }
      }
      for (const lid of existingLayerIds) {
        if (map.getLayer(lid)) map.removeLayer(lid);
      }

      const existingSourceIds = new Set<string>(managedSourceIdsRef.current);
      for (const sid of Object.keys(style?.sources ?? {})) {
        if (sid.startsWith('geoarch-src-')) {
          existingSourceIds.add(sid);
        }
      }
      for (const sid of existingSourceIds) {
        if (map.getSource(sid)) map.removeSource(sid);
      }
    } catch {
      for (const lid of managedLayerIdsRef.current) {
        if (map.getLayer(lid)) map.removeLayer(lid);
      }
      for (const sid of managedSourceIdsRef.current) {
        if (map.getSource(sid)) map.removeSource(sid);
      }
    }
    managedLayerIdsRef.current = [];
    managedSourceIdsRef.current = [];

    // Controlar extrusão 3D nativa se OpenFreeMap estiver ativo
    try {
      const styleLayers = map.getStyle()?.layers ?? [];
      for (const sl of styleLayers) {
        if (sl.type === 'fill-extrusion' && !sl.id.startsWith('geoarch-')) {
          map.setLayoutProperty(sl.id, 'visibility', viewMode === '3D' ? 'visible' : 'none');
        }
      }
    } catch {
      // ignora se estilo ainda estiver em transição
    }

    // Desenhar de baixo para cima (último item da lista fica por baixo; índice 0 fica no topo)
    const ordered = [...layers].reverse();

    for (const layer of ordered) {
      if (!layer.visible) continue;
      if (layer.kind === 'municipal-slot' && !layer.isConnected) continue;

      if (layer.kind === 'wms' && layer.metadata.serviceUrl) {
        const srcId = `geoarch-src-${layer.id}`;
        const lyrId = `geoarch-wms-${layer.id}`;
        map.addSource(srcId, {
          type: 'raster',
          tiles: [layer.metadata.serviceUrl],
          tileSize: 256,
        });
        map.addLayer({
          id: lyrId,
          type: 'raster',
          source: srcId,
          paint: {'raster-opacity': layer.style.opacity},
        });
        managedSourceIdsRef.current.push(srcId);
        managedLayerIdsRef.current.push(lyrId);
        continue;
      }

      const geojson = prepareGeoJsonForMap(
        layer,
        settings.defaultFloorHeight,
        studyTerrainMeshData,
        activeDemSource,
      );
      if (geojson.features.length === 0) continue;

      const srcId = `geoarch-src-${layer.id}`;
      map.addSource(srcId, {
        type: 'geojson',
        data: geojson,
      });
      managedSourceIdsRef.current.push(srcId);

      // 1. Preenchimento de polígonos
      const fillId = `geoarch-fill-${layer.id}`;
      map.addLayer({
        id: fillId,
        type: 'fill',
        source: srcId,
        filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
        paint: {
          'fill-color': ['get', '_geoarch_color'],
          'fill-opacity': layer.style.opacity,
        },
      });
      managedLayerIdsRef.current.push(fillId);

      // 2. Extrusão 3D apenas quando viewMode === '3D', extrude3D ativo e altura > 0 (sem inventar alturas)
      if (viewMode === '3D' && layer.style.extrude3D) {
        const extrudeId = `geoarch-extrude-${layer.id}`;
        map.addLayer({
          id: extrudeId,
          type: 'fill-extrusion',
          source: srcId,
          filter: [
            'all',
            ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
            ['==', ['get', '_geoarch_has_height'], true],
          ],
          paint: {
            'fill-extrusion-color': ['get', '_geoarch_color'],
            'fill-extrusion-height': ['get', '_geoarch_height'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': Math.min(0.92, layer.style.opacity + 0.15),
          },
        });
        managedLayerIdsRef.current.push(extrudeId);
      }

      // 3. Contorno de polígonos e linhas
      const lineId = `geoarch-line-${layer.id}`;
      map.addLayer({
        id: lineId,
        type: 'line',
        source: srcId,
        filter: [
          'in',
          ['geometry-type'],
          ['literal', ['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString']],
        ],
        paint: {
          'line-color': [
            'case',
            ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]],
            ['get', '_geoarch_color'],
            layer.style.strokeColor,
          ],
          'line-width': layer.style.strokeWidth,
          'line-opacity': Math.min(1, layer.style.opacity + 0.2),
        },
      });
      managedLayerIdsRef.current.push(lineId);

      // 4. Pontos
      const pointId = `geoarch-point-${layer.id}`;
      map.addLayer({
        id: pointId,
        type: 'circle',
        source: srcId,
        filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]],
        paint: {
          'circle-radius': layer.style.pointRadius,
          'circle-color': ['get', '_geoarch_color'],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
          'circle-opacity': Math.min(1, layer.style.opacity + 0.2),
        },
      });
      managedLayerIdsRef.current.push(pointId);
    }

    // Feição selecionada em destaque
    if (selectedFeature) {
      const selSrc = 'geoarch-src-selection';
      map.addSource(selSrc, {
        type: 'geojson',
        data: {type: 'FeatureCollection', features: [selectedFeature.feature]},
      });
      managedSourceIdsRef.current.push(selSrc);

      const selLine = 'geoarch-sel-line';
      map.addLayer({
        id: selLine,
        type: 'line',
        source: selSrc,
        paint: {'line-color': '#f59e0b', 'line-width': 3.5},
      });
      managedLayerIdsRef.current.push(selLine);

      const selPt = 'geoarch-sel-point';
      map.addLayer({
        id: selPt,
        type: 'circle',
        source: selSrc,
        filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]],
        paint: {
          'circle-radius': 8,
          'circle-color': '#f59e0b',
          'circle-stroke-color': '#0f172a',
          'circle-stroke-width': 2,
        },
      });
      managedLayerIdsRef.current.push(selPt);
    }

    // Rascunho de desenho / medição
    const draftFeatures: Feature<Geometry>[] = [];
    if (drawPoints.length > 0) {
      for (const pt of drawPoints) {
        draftFeatures.push({
          type: 'Feature',
          properties: {},
          geometry: {type: 'Point', coordinates: pt},
        });
      }

      if (toolMode === 'draw-rectangle' && drawPoints.length === 1 && hoverCoord) {
        const [x1, y1] = drawPoints[0];
        const [x2, y2] = hoverCoord;
        draftFeatures.push({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [x1, y1],
                [x2, y1],
                [x2, y2],
                [x1, y2],
                [x1, y1],
              ],
            ],
          },
        });
      } else {
        const previewCoords = hoverCoord ? [...drawPoints, hoverCoord] : drawPoints;
        if (previewCoords.length >= 2) {
          draftFeatures.push({
            type: 'Feature',
            properties: {},
            geometry: {type: 'LineString', coordinates: previewCoords},
          });
        }
        if (
          (toolMode === 'draw-polygon' || toolMode === 'measure-area') &&
          previewCoords.length >= 3
        ) {
          draftFeatures.push({
            type: 'Feature',
            properties: {},
            geometry: {type: 'Polygon', coordinates: [[...previewCoords, previewCoords[0]]]},
          });
        }
      }
    }

    if (toolMode === 'draw-circle' && circleCenter) {
      draftFeatures.push({
        type: 'Feature',
        properties: {},
        geometry: {type: 'Point', coordinates: circleCenter},
      });
      const radiusM = Number.parseFloat(circleRadiusInput);
      if (Number.isFinite(radiusM) && radiusM >= 5 && radiusM <= 100000) {
        draftFeatures.push(createCirclePolygon(circleCenter, radiusM));
      }
    }

    if (elevationSample) {
      draftFeatures.push({
        type: 'Feature',
        properties: {},
        geometry: {type: 'Point', coordinates: [elevationSample.lng, elevationSample.lat]},
      });
    }

    if (draftFeatures.length > 0) {
      const draftSrc = 'geoarch-src-draft';
      map.addSource(draftSrc, {
        type: 'geojson',
        data: {type: 'FeatureCollection', features: draftFeatures},
      });
      managedSourceIdsRef.current.push(draftSrc);

      map.addLayer({
        id: 'geoarch-draft-fill',
        type: 'fill',
        source: draftSrc,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: {'fill-color': '#0ea5e9', 'fill-opacity': 0.2},
      });
      map.addLayer({
        id: 'geoarch-draft-line',
        type: 'line',
        source: draftSrc,
        filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]],
        paint: {'line-color': '#0284c7', 'line-width': 2.5, 'line-dasharray': [2, 2]},
      });
      map.addLayer({
        id: 'geoarch-draft-pt',
        type: 'circle',
        source: draftSrc,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#ffffff',
          'circle-stroke-color': '#0284c7',
          'circle-stroke-width': 2.5,
        },
      });
      managedLayerIdsRef.current.push(
        'geoarch-draft-fill',
        'geoarch-draft-line',
        'geoarch-draft-pt',
      );
    }

    // Marcador de origem das isócronas de caminhada
    if (
      isochroneOrigin &&
      Number.isFinite(isochroneOrigin[0]) &&
      Number.isFinite(isochroneOrigin[1])
    ) {
      const isoOriginSrc = 'geoarch-src-iso-origin';
      map.addSource(isoOriginSrc, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {role: 'isochrone-origin'},
              geometry: {type: 'Point', coordinates: isochroneOrigin},
            },
          ],
        },
      });
      managedSourceIdsRef.current.push(isoOriginSrc);

      map.addLayer({
        id: 'geoarch-iso-origin-halo',
        type: 'circle',
        source: isoOriginSrc,
        paint: {
          'circle-radius': 10,
          'circle-color': '#0f766e',
          'circle-opacity': 0.25,
        },
      });
      map.addLayer({
        id: 'geoarch-iso-origin-pt',
        type: 'circle',
        source: isoOriginSrc,
        paint: {
          'circle-radius': 6,
          'circle-color': '#0f766e',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });
      managedLayerIdsRef.current.push('geoarch-iso-origin-halo', 'geoarch-iso-origin-pt');
    }

    // Perfil topográfico concluído + cursor sincronizado (hover e clique no gráfico)
    if (topographicProfile && topographicProfile.coordinates.length >= 2) {
      const profSrc = 'geoarch-src-profile';
      const profFeatures: Feature<Geometry>[] = [
        {
          type: 'Feature',
          properties: {role: 'profile-line'},
          geometry: {type: 'LineString', coordinates: topographicProfile.coordinates},
        },
        {
          type: 'Feature',
          properties: {role: 'profile-endpoint'},
          geometry: {type: 'Point', coordinates: topographicProfile.coordinates[0]},
        },
        {
          type: 'Feature',
          properties: {role: 'profile-endpoint'},
          geometry: {
            type: 'Point',
            coordinates:
              topographicProfile.coordinates[topographicProfile.coordinates.length - 1],
          },
        },
      ];

      if (profileHoverSample) {
        profFeatures.push({
          type: 'Feature',
          properties: {role: 'profile-hover'},
          geometry: {
            type: 'Point',
            coordinates: [profileHoverSample.lng, profileHoverSample.lat],
          },
        });
      }

      if (profileSelectedSample) {
        profFeatures.push({
          type: 'Feature',
          properties: {role: 'profile-selected'},
          geometry: {
            type: 'Point',
            coordinates: [profileSelectedSample.lng, profileSelectedSample.lat],
          },
        });
      }

      map.addSource(profSrc, {
        type: 'geojson',
        data: {type: 'FeatureCollection', features: profFeatures},
      });
      managedSourceIdsRef.current.push(profSrc);

      map.addLayer({
        id: 'geoarch-profile-casing',
        type: 'line',
        source: profSrc,
        filter: ['==', ['get', 'role'], 'profile-line'],
        paint: {'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.9},
      });
      map.addLayer({
        id: 'geoarch-profile-line',
        type: 'line',
        source: profSrc,
        filter: ['==', ['get', 'role'], 'profile-line'],
        paint: {'line-color': '#d97706', 'line-width': 3.5},
      });
      map.addLayer({
        id: 'geoarch-profile-endpoints',
        type: 'circle',
        source: profSrc,
        filter: ['==', ['get', 'role'], 'profile-endpoint'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#b45309',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: 'geoarch-profile-hover',
        type: 'circle',
        source: profSrc,
        filter: ['==', ['get', 'role'], 'profile-hover'],
        paint: {
          'circle-radius': 7,
          'circle-color': '#0284c7',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });
      map.addLayer({
        id: 'geoarch-profile-selected',
        type: 'circle',
        source: profSrc,
        filter: ['==', ['get', 'role'], 'profile-selected'],
        paint: {
          'circle-radius': 8,
          'circle-color': '#dc2626',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      });

      managedLayerIdsRef.current.push(
        'geoarch-profile-casing',
        'geoarch-profile-line',
        'geoarch-profile-endpoints',
        'geoarch-profile-hover',
        'geoarch-profile-selected',
      );
    }
  };

  // Sincronizar Terreno 3D real (raster-dem + setTerrain) e Sombreamento (hillshade)
  const syncTerrainToMap = () => {
    const map = mapRef.current;
    if (!map) return;

    const result = syncMapTerrainAndHillshade({
      map,
      styleLoadedFlag: styleLoadedRef.current,
      viewMode,
      terrainSettings,
      activeDemSource,
      managedLayerIds: managedLayerIdsRef.current,
      terrainSourceKeyRef,
      hillshadeSourceKeyRef,
    });

    if (result.error && !terrainErrorsRef.current.includes(result.error)) {
      terrainErrorsRef.current = [...terrainErrorsRef.current.slice(-4), result.error];
    }
    emitTerrainDiagnostics();
  };

  // Sincronizar camadas vetoriais e rascunhos quando o estilo estiver pronto
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncLayersToMap();
      syncTerrainToMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    styleRevision,
    layers,
    viewMode,
    selectedFeature,
    drawPoints,
    circleCenter,
    circleRadiusInput,
    hoverCoord,
    toolMode,
    elevationSample,
    isochroneOrigin,
    topographicProfile,
    profileHoverSample,
    profileSelectedSample,
    settings.defaultFloorHeight,
    sketchResetNonce,
    studyTerrainMeshData,
    activeDemSource,
  ]);

  // Sincronizar Terreno 3D real e Hillshade em efeito dedicado (evita recriação em mousemove)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    terrainErrorsRef.current = [];
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncTerrainToMap();
    } else {
      emitTerrainDiagnostics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    styleRevision,
    viewMode,
    terrainSettings?.enabled,
    terrainSettings?.exaggeration,
    terrainSettings?.hillshadeEnabled,
    terrainSettings?.hillshadeExaggeration,
    activeDemSource,
  ]);

  // Sincronizar camadas de Visibilidade (Linha de Visada, Viewshed e Intervisibilidade) com prefixo isolado geovix-vis-*
  const syncVisibilityToMap = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    for (const lid of visibilityLayerIdsRef.current) {
      if (map.getLayer(lid)) map.removeLayer(lid);
    }
    for (const sid of visibilitySourceIdsRef.current) {
      if (map.getSource(sid)) map.removeSource(sid);
    }
    visibilityLayerIdsRef.current = [];
    visibilitySourceIdsRef.current = [];

    // 1. Overlay raster do Viewshed (ImageSource + camada raster)
    if (viewshedResult) {
      const dataUrl = renderViewshedOverlayToDataUrl(viewshedResult);
      if (dataUrl) {
        const rasterSrcId = 'geovix-src-vis-viewshed-raster';
        const rasterLayerId = 'geovix-vis-viewshed-raster';
        map.addSource(rasterSrcId, {
          type: 'image',
          url: dataUrl,
          coordinates: viewshedResult.cornerCoordsWgs84,
        });
        const firstGeoarch = managedLayerIdsRef.current.find((id) => Boolean(map.getLayer(id)));
        map.addLayer(
          {
            id: rasterLayerId,
            type: 'raster',
            source: rasterSrcId,
            paint: {
              'raster-opacity': 0.84,
              'raster-resampling': 'nearest',
              'raster-fade-duration': 0,
            },
          },
          firstGeoarch,
        );
        visibilitySourceIdsRef.current.push(rasterSrcId);
        visibilityLayerIdsRef.current.push(rasterLayerId);
      }
    }

    // 2. Vetores de Linha de Visada, Viewshed (anel + observador) e Intervisibilidade
    const lineFeatures: Feature<Geometry>[] = [];
    const pointFeatures: Feature<Geometry>[] = [];

    if (viewshedResult && viewshedResult.domainRingWgs84.length >= 3) {
      lineFeatures.push({
        type: 'Feature',
        properties: {role: 'viewshed-ring'},
        geometry: {type: 'LineString', coordinates: viewshedResult.domainRingWgs84},
      });
    }

    const vsObs = viewshedResult?.observer ?? visibilitySettings?.viewshedParams.observer ?? null;
    if (vsObs) {
      pointFeatures.push({
        type: 'Feature',
        properties: {role: 'viewshed-observer', label: 'Obs. Viewshed'},
        geometry: {type: 'Point', coordinates: vsObs},
      });
    }

    // Linha de Visada
    const losObs = losResult?.observer ?? visibilitySettings?.losParams.observer ?? null;
    const losTgt = losResult?.target ?? visibilitySettings?.losParams.target ?? null;

    if (losResult) {
      for (const seg of losResult.segments) {
        if (seg.coordinates.length < 2) continue;
        lineFeatures.push({
          type: 'Feature',
          properties: {
            role: seg.indeterminate
              ? 'los-indeterminate'
              : seg.visible
                ? 'los-visible'
                : 'los-obstructed',
          },
          geometry: {type: 'LineString', coordinates: seg.coordinates},
        });
      }
      if (losResult.firstObstruction) {
        pointFeatures.push({
          type: 'Feature',
          properties: {role: 'los-obstruction', label: '1ª Obstrução'},
          geometry: {
            type: 'Point',
            coordinates: [losResult.firstObstruction.lng, losResult.firstObstruction.lat],
          },
        });
      }
      if (losHoverSample) {
        pointFeatures.push({
          type: 'Feature',
          properties: {role: 'los-hover'},
          geometry: {type: 'Point', coordinates: [losHoverSample.lng, losHoverSample.lat]},
        });
      }
    } else if (losObs && losTgt) {
      lineFeatures.push({
        type: 'Feature',
        properties: {role: 'los-preview'},
        geometry: {type: 'LineString', coordinates: [losObs, losTgt]},
      });
    }

    if (losObs) {
      pointFeatures.push({
        type: 'Feature',
        properties: {role: 'los-observer', label: 'Observador'},
        geometry: {type: 'Point', coordinates: losObs},
      });
    }
    if (losTgt) {
      pointFeatures.push({
        type: 'Feature',
        properties: {role: 'los-target', label: 'Alvo'},
        geometry: {type: 'Point', coordinates: losTgt},
      });
    }

    // Intervisibilidade
    if (intervisibilityResult) {
      for (const pair of intervisibilityResult.pairs) {
        const pCoords = pair.aToBResult.samples.map((s): [number, number] => [s.lng, s.lat]);
        if (pCoords.length < 2) continue;
        lineFeatures.push({
          type: 'Feature',
          properties: {
            role: pair.mutualVisible
              ? 'intervis-visible'
              : pair.aToBStatus === 'indeterminate' || pair.bToAStatus === 'indeterminate'
                ? 'intervis-indeterminate'
                : 'intervis-obstructed',
          },
          geometry: {type: 'LineString', coordinates: pCoords},
        });
      }
      for (const pt of intervisibilityResult.points) {
        pointFeatures.push({
          type: 'Feature',
          properties: {role: 'intervis-point', label: pt.label},
          geometry: {type: 'Point', coordinates: [pt.lng, pt.lat]},
        });
      }
    } else if (visibilitySettings?.intervisPoints && visibilitySettings.intervisPoints.length > 0) {
      for (const pt of visibilitySettings.intervisPoints) {
        pointFeatures.push({
          type: 'Feature',
          properties: {role: 'intervis-point', label: pt.label},
          geometry: {type: 'Point', coordinates: [pt.lng, pt.lat]},
        });
      }
    }

    if (lineFeatures.length > 0 || pointFeatures.length > 0) {
      const vecSrcId = 'geovix-src-vis-vectors';
      map.addSource(vecSrcId, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [...lineFeatures, ...pointFeatures],
        },
      });
      visibilitySourceIdsRef.current.push(vecSrcId);

      map.addLayer({
        id: 'geovix-vis-vs-ring',
        type: 'line',
        source: vecSrcId,
        filter: ['==', ['get', 'role'], 'viewshed-ring'],
        paint: {
          'line-color': '#0f766e',
          'line-width': 2,
          'line-dasharray': [4, 3],
          'line-opacity': 0.9,
        },
      });

      map.addLayer({
        id: 'geovix-vis-line-casing',
        type: 'line',
        source: vecSrcId,
        filter: [
          'in',
          ['get', 'role'],
          [
            'literal',
            [
              'los-visible',
              'los-obstructed',
              'los-indeterminate',
              'los-preview',
              'intervis-visible',
              'intervis-obstructed',
              'intervis-indeterminate',
            ],
          ],
        ],
        paint: {'line-color': '#ffffff', 'line-width': 5.5, 'line-opacity': 0.92},
      });

      map.addLayer({
        id: 'geovix-vis-line-visible',
        type: 'line',
        source: vecSrcId,
        filter: ['in', ['get', 'role'], ['literal', ['los-visible', 'intervis-visible']]],
        paint: {'line-color': '#16a34a', 'line-width': 3.2},
      });

      map.addLayer({
        id: 'geovix-vis-line-obstructed',
        type: 'line',
        source: vecSrcId,
        filter: ['in', ['get', 'role'], ['literal', ['los-obstructed', 'intervis-obstructed']]],
        paint: {'line-color': '#dc2626', 'line-width': 3.2},
      });

      map.addLayer({
        id: 'geovix-vis-line-indet',
        type: 'line',
        source: vecSrcId,
        filter: [
          'in',
          ['get', 'role'],
          ['literal', ['los-indeterminate', 'intervis-indeterminate', 'los-preview']],
        ],
        paint: {
          'line-color': '#64748b',
          'line-width': 2.5,
          'line-dasharray': [3, 3],
        },
      });

      map.addLayer({
        id: 'geovix-vis-pt-observer',
        type: 'circle',
        source: vecSrcId,
        filter: [
          'in',
          ['get', 'role'],
          ['literal', ['los-observer', 'viewshed-observer', 'intervis-point']],
        ],
        paint: {
          'circle-radius': 6.5,
          'circle-color': '#0f766e',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.2,
        },
      });

      map.addLayer({
        id: 'geovix-vis-pt-target',
        type: 'circle',
        source: vecSrcId,
        filter: ['==', ['get', 'role'], 'los-target'],
        paint: {
          'circle-radius': 6.5,
          'circle-color': '#0369a1',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.2,
        },
      });

      map.addLayer({
        id: 'geovix-vis-pt-obstruction',
        type: 'circle',
        source: vecSrcId,
        filter: ['==', ['get', 'role'], 'los-obstruction'],
        paint: {
          'circle-radius': 7.5,
          'circle-color': '#dc2626',
          'circle-stroke-color': '#fde047',
          'circle-stroke-width': 2.6,
        },
      });

      map.addLayer({
        id: 'geovix-vis-pt-hover',
        type: 'circle',
        source: vecSrcId,
        filter: ['==', ['get', 'role'], 'los-hover'],
        paint: {
          'circle-radius': 6.5,
          'circle-color': '#0284c7',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.2,
        },
      });

      visibilityLayerIdsRef.current.push(
        'geovix-vis-vs-ring',
        'geovix-vis-line-casing',
        'geovix-vis-line-visible',
        'geovix-vis-line-obstructed',
        'geovix-vis-line-indet',
        'geovix-vis-pt-observer',
        'geovix-vis-pt-target',
        'geovix-vis-pt-obstruction',
        'geovix-vis-pt-hover',
      );
    }
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncVisibilityToMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    styleRevision,
    visibilitySettings,
    losResult,
    losHoverSample,
    viewshedResult,
    intervisibilityResult,
  ]);

  // Sincronizar camada coroplética demográfica (Fase 9.1) com prefixo isolado geovix-demo-*
  const syncDemographyToMap = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    for (const lid of demographyLayerIdsRef.current) {
      if (map.getLayer(lid)) map.removeLayer(lid);
    }
    for (const sid of demographySourceIdsRef.current) {
      if (map.getSource(sid)) map.removeSource(sid);
    }
    demographyLayerIdsRef.current = [];
    demographySourceIdsRef.current = [];

    const beforeLayerId =
      managedLayerIdsRef.current.find((id) => Boolean(map.getLayer(id))) ??
      visibilityLayerIdsRef.current.find((id) => Boolean(map.getLayer(id)));

    if (demographyThematicGeoJson && demographyThematicGeoJson.features.length > 0) {
      const srcId = 'geovix-src-demo';
      map.addSource(srcId, {
        type: 'geojson',
        data: demographyThematicGeoJson,
      });
      demographySourceIdsRef.current.push(srcId);

      const fillOpacity = Math.max(0.1, Math.min(1, demographyThematicOpacity ?? 0.65));

      map.addLayer(
        {
          id: 'geovix-demo-fill',
          type: 'fill',
          source: srcId,
          paint: {
            'fill-color': ['coalesce', ['get', '_demo_color'], '#cbd5e1'],
            'fill-opacity': fillOpacity,
          },
        },
        beforeLayerId,
      );

      map.addLayer(
        {
          id: 'geovix-demo-line',
          type: 'line',
          source: srcId,
          paint: {
            'line-color': '#334155',
            'line-width': 1.15,
            'line-opacity': 0.8,
          },
        },
        beforeLayerId,
      );

      map.addLayer(
        {
          id: 'geovix-demo-highlight',
          type: 'line',
          source: srcId,
          filter: ['==', ['get', '_demo_is_highlighted'], true],
          paint: {
            'line-color': '#f59e0b',
            'line-width': 3.2,
            'line-opacity': 0.98,
          },
        },
        beforeLayerId,
      );

      demographyLayerIdsRef.current.push(
        'geovix-demo-fill',
        'geovix-demo-line',
        'geovix-demo-highlight',
      );
    }

    if (demographyAuditGeoJson && demographyAuditGeoJson.features.length > 0) {
      const auditSrcId = 'geovix-src-demo-audit';
      map.addSource(auditSrcId, {
        type: 'geojson',
        data: demographyAuditGeoJson,
      });
      demographySourceIdsRef.current.push(auditSrcId);

      map.addLayer(
        {
          id: 'geovix-demo-audit-fill',
          type: 'fill',
          source: auditSrcId,
          paint: {
            'fill-color': ['coalesce', ['get', '_demo_audit_color'], '#ea580c'],
            'fill-opacity': 0.34,
          },
        },
        beforeLayerId,
      );

      map.addLayer(
        {
          id: 'geovix-demo-audit-line',
          type: 'line',
          source: auditSrcId,
          paint: {
            'line-color': ['coalesce', ['get', '_demo_audit_color'], '#ea580c'],
            'line-width': 2.2,
            'line-opacity': 0.95,
          },
        },
        beforeLayerId,
      );

      demographyLayerIdsRef.current.push(
        'geovix-demo-audit-fill',
        'geovix-demo-audit-line',
      );
    }
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncDemographyToMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    styleRevision,
    layers,
    demographyThematicGeoJson,
    demographyThematicOpacity,
    demographyAuditGeoJson,
  ]);

  // Sincronizar camada coroplética de potencial construtivo e destaque de porções por zona (Fase 9.2)
  const syncUrbanCapacityToMap = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    for (const lid of urbanLayerIdsRef.current) {
      if (map.getLayer(lid)) map.removeLayer(lid);
    }
    for (const sid of urbanSourceIdsRef.current) {
      if (map.getSource(sid)) map.removeSource(sid);
    }
    urbanLayerIdsRef.current = [];
    urbanSourceIdsRef.current = [];

    const beforeLayerId =
      managedLayerIdsRef.current.find((id) => Boolean(map.getLayer(id))) ??
      visibilityLayerIdsRef.current.find((id) => Boolean(map.getLayer(id)));

    if (urbanCapacityGeoJson && urbanCapacityGeoJson.features.length > 0) {
      const srcId = 'geovix-src-urban';
      map.addSource(srcId, {
        type: 'geojson',
        data: urbanCapacityGeoJson,
      });
      urbanSourceIdsRef.current.push(srcId);

      const fillOpacity = Math.max(0.15, Math.min(0.95, urbanCapacityOpacity ?? 0.68));

      map.addLayer(
        {
          id: 'geovix-urban-fill',
          type: 'fill',
          source: srcId,
          paint: {
            'fill-color': ['coalesce', ['get', '_urban_color'], '#cbd5e1'],
            'fill-opacity': fillOpacity,
          },
        },
        beforeLayerId,
      );

      map.addLayer(
        {
          id: 'geovix-urban-line',
          type: 'line',
          source: srcId,
          paint: {
            'line-color': '#334155',
            'line-width': 0.9,
            'line-opacity': 0.78,
          },
        },
        beforeLayerId,
      );

      map.addLayer(
        {
          id: 'geovix-urban-highlight',
          type: 'line',
          source: srcId,
          filter: ['==', ['get', '_urban_is_highlighted'], true],
          paint: {
            'line-color': '#4f46e5',
            'line-width': 3.2,
            'line-opacity': 0.98,
          },
        },
        beforeLayerId,
      );

      urbanLayerIdsRef.current.push(
        'geovix-urban-fill',
        'geovix-urban-line',
        'geovix-urban-highlight',
      );
    }

    if (urbanLotZonesGeoJson && urbanLotZonesGeoJson.features.length > 0) {
      const zSrcId = 'geovix-src-urban-lot-zones';
      map.addSource(zSrcId, {
        type: 'geojson',
        data: urbanLotZonesGeoJson,
      });
      urbanSourceIdsRef.current.push(zSrcId);

      map.addLayer(
        {
          id: 'geovix-urban-lot-zones-fill',
          type: 'fill',
          source: zSrcId,
          paint: {
            'fill-color': ['coalesce', ['get', '_urban_zone_color'], '#6366f1'],
            'fill-opacity': 0.62,
          },
        },
        beforeLayerId,
      );

      map.addLayer(
        {
          id: 'geovix-urban-lot-zones-line',
          type: 'line',
          source: zSrcId,
          paint: {
            'line-color': '#0f172a',
            'line-width': 2.1,
            'line-opacity': 0.95,
          },
        },
        beforeLayerId,
      );

      urbanLayerIdsRef.current.push(
        'geovix-urban-lot-zones-fill',
        'geovix-urban-lot-zones-line',
      );
    }
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncUrbanCapacityToMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    styleRevision,
    layers,
    urbanCapacityGeoJson,
    urbanCapacityOpacity,
    urbanLotZonesGeoJson,
  ]);

  // Fase 9.2.6 / 9.2.8.2: Sincronização incremental de envelopes 3D, plataforma, taludes e auditoria
  // (reutiliza sources/layers existentes quando possível para evitar re-triangulação e uploads GPU redundantes)
  const syncBuildableEnvelopeToMap = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (lastEnvStyleRevRef.current !== styleRevision) {
      lastEnvStyleRevRef.current = styleRevision;
      envelopeLayerIdsRef.current = [];
      envelopeSourceIdsRef.current = [];
      envSourceDataRef.current.clear();
    }

    const activeLayerIds = new Set<string>();
    const activeSourceIds = new Set<string>();

    const upsertGeoJsonSource = (srcId: string, data: unknown) => {
      activeSourceIds.add(srcId);
      const existing = map.getSource(srcId) as maplibregl.GeoJSONSource | undefined;
      if (!existing) {
        map.addSource(srcId, {
          type: 'geojson',
          data: data as Parameters<maplibregl.GeoJSONSource['setData']>[0],
        });
        envSourceDataRef.current.set(srcId, data);
        return;
      }
      if (envSourceDataRef.current.get(srcId) !== data) {
        existing.setData(data as Parameters<maplibregl.GeoJSONSource['setData']>[0]);
        envSourceDataRef.current.set(srcId, data);
      }
    };

    const ensureLayer = (
      layerSpec: maplibregl.AddLayerObject,
      beforeId?: string,
    ) => {
      activeLayerIds.add(layerSpec.id);
      if (map.getLayer(layerSpec.id)) {
        if ('paint' in layerSpec && layerSpec.paint) {
          for (const [k, v] of Object.entries(layerSpec.paint)) {
            map.setPaintProperty(
              layerSpec.id,
              k as Parameters<maplibregl.Map['setPaintProperty']>[1],
              v,
            );
          }
        }
        if ('layout' in layerSpec && layerSpec.layout) {
          for (const [k, v] of Object.entries(layerSpec.layout)) {
            map.setLayoutProperty(
              layerSpec.id,
              k as Parameters<maplibregl.Map['setLayoutProperty']>[1],
              v,
            );
          }
        }
        if ('filter' in layerSpec && layerSpec.filter) {
          map.setFilter(
            layerSpec.id,
            layerSpec.filter as maplibregl.FilterSpecification,
          );
        }
        return;
      }
      map.addLayer(layerSpec, beforeId);
    };

    const cleanupUnused = () => {
      for (const lid of envelopeLayerIdsRef.current) {
        if (!activeLayerIds.has(lid) && map.getLayer(lid)) {
          map.removeLayer(lid);
        }
      }
      for (const sid of envelopeSourceIdsRef.current) {
        if (!activeSourceIds.has(sid)) {
          if (map.getSource(sid)) map.removeSource(sid);
          envSourceDataRef.current.delete(sid);
        }
      }
      envelopeLayerIdsRef.current = Array.from(activeLayerIds);
      envelopeSourceIdsRef.current = Array.from(activeSourceIds);
      const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      recordViewUpdateDurationMs(t1 - t0);
    };

    if (!buildableEnvelopeVisible || !buildableEnvelopeResult) {
      cleanupUnused();
      return;
    }

    const {lotBoundary, zoneBoundaries, edges, envelopes, rawSetbackEnvelopes} =
      buildableEnvelopeResult.mapGeoJson;

    if (lotBoundary.features.length > 0) {
      const lotSrc = 'geovix-src-env-lot';
      upsertGeoJsonSource(lotSrc, lotBoundary);
      ensureLayer({
        id: 'geovix-env-lot-boundary',
        type: 'line',
        source: lotSrc,
        paint: {
          'line-color': '#0f172a',
          'line-width': 2.2,
          'line-opacity': 0.95,
        },
      });
    }

    if (zoneBoundaries.features.length > 1) {
      const zoneSrc = 'geovix-src-env-zones';
      upsertGeoJsonSource(zoneSrc, zoneBoundaries);
      ensureLayer({
        id: 'geovix-env-zone-fill',
        type: 'fill',
        source: zoneSrc,
        paint: {
          'fill-color': ['coalesce', ['get', '_env_zone_color'], '#0284c7'],
          'fill-opacity': 0.22,
        },
      });
      ensureLayer({
        id: 'geovix-env-zone-line',
        type: 'line',
        source: zoneSrc,
        paint: {
          'line-color': ['coalesce', ['get', '_env_zone_color'], '#0284c7'],
          'line-width': 1.8,
          'line-dasharray': [2, 1.5],
          'line-opacity': 0.95,
        },
      });
    }

    if (
      buildableEnvelopeResult.activeGeometryMode === 'adjusted-to-tp' &&
      buildableEnvelopeResult.adjustedEnvelope?.isAdjusted &&
      rawSetbackEnvelopes &&
      rawSetbackEnvelopes.features.length > 0
    ) {
      const rawOutlineSrc = 'geovix-src-env-raw-outline';
      upsertGeoJsonSource(rawOutlineSrc, rawSetbackEnvelopes);
      ensureLayer({
        id: 'geovix-env-raw-outline',
        type: 'line',
        source: rawOutlineSrc,
        paint: {
          'line-color': '#d97706',
          'line-width': 2,
          'line-dasharray': [3, 2],
          'line-opacity': 0.9,
        },
      });
    }

    // Fase 9.2.8.1: Exagero vertical é exclusivamente visual; alinha base da plataforma/envelope
    // à malha DEM exagerada do MapLibre preservando a altura relativa 1× da edificação.
    const effectiveTerrainExag = resolveEffectiveTerrainExaggeration({
      terrainSettings,
      activeDemSource,
      viewMode,
    });
    const isPlatformSlabVisible = Boolean(
      platformCutFillResult &&
        platformLayerVisibility &&
        platformLayerVisibility.showPlatform &&
        platformCutFillResult.mapGeoJson.domainBoundary.features.length > 0,
    );

    const hideEnvelopeForPlatform = Boolean(
      platformCutFillResult && platformLayerVisibility && !platformLayerVisibility.showEnvelope,
    );

    if (envelopes.features.length > 0 && !hideEnvelopeForPlatform) {
      const envSrc = 'geovix-src-env-extrusions';
      upsertGeoJsonSource(envSrc, envelopes);
      const clampedOpacity = Math.min(0.95, Math.max(0.1, buildableEnvelopeOpacity));
      const resolvedBase = resolveEnvelopeVerticalBase({
        platformElevationM: platformCutFillResult?.platformElevationM ?? null,
        envelopeGroundElevationM: buildableEnvelopeGroundElevationM,
        lotMeanMdtElevationM: envelopeLotMeanMdtElevationM,
        terrainEnabled: Boolean(terrainSettings?.enabled && activeDemSource),
      });
      const antiZFight = isPlatformSlabVisible ? ENVELOPE_ANTI_ZFIGHT_OFFSET_M : 0;
      const visualOffsetM =
        resolvedBase.baseM * effectiveTerrainExag -
        buildableEnvelopeGroundElevationM +
        antiZFight;
      const baseExpr: maplibregl.ExpressionSpecification | number =
        Math.abs(visualOffsetM) > 1e-4
          ? ['max', 0, ['+', visualOffsetM, ['coalesce', ['get', '_env_base_height_m'], 0]]]
          : ['max', 0, ['coalesce', ['get', '_env_base_height_m'], 0]];
      const heightExpr: maplibregl.ExpressionSpecification | number =
        Math.abs(visualOffsetM) > 1e-4
          ? ['max', 0.05, ['+', visualOffsetM, ['coalesce', ['get', '_env_height_m'], 0]]]
          : ['max', 0.05, ['coalesce', ['get', '_env_height_m'], 0]];
      ensureLayer({
        id: 'geovix-env-extrusions',
        type: 'fill-extrusion',
        source: envSrc,
        paint: {
          'fill-extrusion-color': ['coalesce', ['get', '_env_color'], '#0284c7'],
          'fill-extrusion-base': baseExpr,
          'fill-extrusion-height': heightExpr,
          'fill-extrusion-opacity': clampedOpacity,
          'fill-extrusion-vertical-gradient': true,
        },
      });
    }

    if (edges.features.length > 0) {
      const edgeSrc = 'geovix-src-env-edges';
      upsertGeoJsonSource(edgeSrc, edges);
      ensureLayer({
        id: 'geovix-env-edges',
        type: 'line',
        source: edgeSrc,
        paint: {
          'line-color': [
            'case',
            ['==', ['get', '_env_is_front'], true],
            '#f59e0b',
            pickingEnvelopeFrontEdge ? '#0ea5e9' : '#334155',
          ],
          'line-width': [
            'case',
            ['==', ['get', '_env_is_front'], true],
            4.5,
            pickingEnvelopeFrontEdge ? 3.2 : 1.4,
          ],
          'line-opacity': 0.95,
        },
      });
    }

    // Fase 9.2.7.3: Auditoria geométrica de afastamentos (divisas, linhas de medição e rótulos)
    if (setbackAuditVisible && setbackAuditResult) {
      const {boundaries, measurementLines} = setbackAuditResult.mapGeoJson;
      const selIdx = selectedSetbackAuditEdgeIndex ?? -1;

      if (boundaries.features.length > 0) {
        const bSrc = 'geovix-src-audit-boundaries';
        upsertGeoJsonSource(bSrc, boundaries);
        ensureLayer({
          id: 'geovix-audit-boundaries-casing',
          type: 'line',
          source: bSrc,
          filter: ['==', ['get', '_audit_edge_index'], selIdx],
          paint: {
            'line-color': '#0ea5e9',
            'line-width': 8,
            'line-opacity': 0.55,
          },
        });
        ensureLayer({
          id: 'geovix-audit-boundaries',
          type: 'line',
          source: bSrc,
          paint: {
            'line-color': [
              'match',
              ['get', '_audit_status'],
              'non-compliant',
              '#e11d48',
              'compliant',
              '#059669',
              '#f59e0b',
            ],
            'line-width': [
              'case',
              ['==', ['get', '_audit_edge_index'], selIdx],
              5,
              ['==', ['get', '_audit_status'], 'non-compliant'],
              4,
              3,
            ],
            'line-opacity': 0.95,
          },
        });
      }

      if (measurementLines.features.length > 0) {
        const lSrc = 'geovix-src-audit-lines';
        upsertGeoJsonSource(lSrc, measurementLines);
        ensureLayer({
          id: 'geovix-audit-lines',
          type: 'line',
          source: lSrc,
          paint: {
            'line-color': [
              'case',
              ['==', ['get', '_audit_edge_index'], selIdx],
              '#0284c7',
              [
                'match',
                ['get', '_audit_status'],
                'non-compliant',
                '#e11d48',
                'compliant',
                '#059669',
                '#64748b',
              ],
            ],
            'line-width': [
              'case',
              ['==', ['get', '_audit_edge_index'], selIdx],
              3.5,
              ['==', ['get', '_audit_status'], 'non-compliant'],
              2.8,
              2,
            ],
            'line-dasharray': [2, 1.5],
            'line-opacity': 0.95,
          },
        });
      }

      // Fase 9.2.7.3.1: Rótulos inteligentes com detecção de colisões em tela + engine nativo MapLibre
      if (setbackAuditResult.edges.length > 0) {
        const container = containerRef.current;
        const smartLayout = computeSmartSetbackAuditLabels({
          auditResult: setbackAuditResult,
          labelMode: setbackAuditLabelMode,
          selectedEdgeIndex: selectedSetbackAuditEdgeIndex,
          zoom: map.getZoom(),
          project: (lngLat) => map.project(lngLat),
          viewport: container
            ? {width: container.clientWidth || 800, height: container.clientHeight || 600}
            : undefined,
        });
        const pSrc = 'geovix-src-audit-labels';
        upsertGeoJsonSource(pSrc, smartLayout.labelCollection);

        ensureLayer({
          id: 'geovix-audit-labels',
          type: 'symbol',
          source: pSrc,
          filter: ['!=', ['get', '_audit_selected'], true],
          layout: {
            'text-field': ['get', '_audit_display_label'],
            'text-size': 10.5,
            'text-anchor': 'center',
            'text-offset': ['get', '_audit_text_offset'],
            'text-padding': 4,
            'text-allow-overlap': false,
            'text-ignore-placement': false,
            'symbol-sort-key': ['get', '_audit_priority'],
          },
          paint: {
            'text-color': [
              'match',
              ['get', '_audit_status'],
              'non-compliant',
              '#be123c',
              'compliant',
              '#047857',
              '#92400e',
            ],
            'text-halo-color': '#ffffff',
            'text-halo-width': 2.0,
          },
        });

        ensureLayer({
          id: 'geovix-audit-labels-selected',
          type: 'symbol',
          source: pSrc,
          filter: ['==', ['get', '_audit_selected'], true],
          layout: {
            'text-field': ['get', '_audit_display_label'],
            'text-size': 12,
            'text-anchor': 'center',
            'text-offset': ['get', '_audit_text_offset'],
            'text-allow-overlap': true,
            'text-ignore-placement': false,
            'symbol-sort-key': 0,
          },
          paint: {
            'text-color': [
              'match',
              ['get', '_audit_status'],
              'non-compliant',
              '#9f1239',
              'compliant',
              '#065f46',
              '#78350f',
            ],
            'text-halo-color': '#ffffff',
            'text-halo-width': 2.6,
          },
        });
      }
    }

    // Fase 9.2.7.4: Plataforma horizontal, células de corte/aterro e linhas de interseção (zero-crossing)
    if (platformCutFillResult && platformLayerVisibility) {
      const {domainBoundary, cutCells, fillCells, intersectionLines} =
        platformCutFillResult.mapGeoJson;
      const cfOpacity = Math.min(0.95, Math.max(0.08, platformLayerVisibility.cutFillOpacity));
      const platOpacity = Math.min(0.95, Math.max(0.05, platformLayerVisibility.platformOpacity));
      const beforeEnv = map.getLayer('geovix-env-extrusions')
        ? 'geovix-env-extrusions'
        : undefined;

      if (platformLayerVisibility.showCut && cutCells.features.length > 0) {
        const cutSrc = 'geovix-src-plat-cut';
        upsertGeoJsonSource(cutSrc, cutCells);
        ensureLayer(
          {
            id: 'geovix-plat-cut',
            type: 'fill',
            source: cutSrc,
            paint: {
              'fill-color': '#e11d48',
              'fill-opacity': cfOpacity,
              'fill-outline-color': '#be123c',
            },
          },
          beforeEnv,
        );
      }

      if (platformLayerVisibility.showFill && fillCells.features.length > 0) {
        const fillSrc = 'geovix-src-plat-fill-cells';
        upsertGeoJsonSource(fillSrc, fillCells);
        ensureLayer(
          {
            id: 'geovix-plat-fill-cells',
            type: 'fill',
            source: fillSrc,
            paint: {
              'fill-color': '#0284c7',
              'fill-opacity': cfOpacity,
              'fill-outline-color': '#0369a1',
            },
          },
          beforeEnv,
        );
      }

      if (platformLayerVisibility.showPlatform && domainBoundary.features.length > 0) {
        const platSrc = 'geovix-src-plat-domain';
        upsertGeoJsonSource(platSrc, domainBoundary);
        const slabMapping = computePlatformSlabVisualElevation(
          platformCutFillResult.platformElevationM,
          effectiveTerrainExag,
        );
        ensureLayer(
          {
            id: 'geovix-plat-fill',
            type: 'fill-extrusion',
            source: platSrc,
            paint: {
              'fill-extrusion-color': '#0f766e',
              'fill-extrusion-base': slabMapping.visualBaseM,
              'fill-extrusion-height': slabMapping.visualTopM,
              'fill-extrusion-opacity': platOpacity,
            },
          },
          beforeEnv,
        );
        ensureLayer({
          id: 'geovix-plat-edge',
          type: 'line',
          source: platSrc,
          paint: {
            'line-color': '#0f766e',
            'line-width': 2.5,
            'line-opacity': 0.95,
          },
        });
      }

      if (platformLayerVisibility.showIntersection && intersectionLines.features.length > 0) {
        const intSrc = 'geovix-src-plat-intersection';
        upsertGeoJsonSource(intSrc, intersectionLines);
        ensureLayer({
          id: 'geovix-plat-intersection',
          type: 'line',
          source: intSrc,
          paint: {
            'line-color': '#0f172a',
            'line-width': 2.2,
            'line-dasharray': [2, 1.2],
            'line-opacity': 0.95,
          },
        });
      }
    }

    // Fase 9.2.7.5: Taludes de corte/aterro, linhas de encontro (daylight), limites e excedentes fora do lote
    if (slopeModelResult && slopeLayerVisibility) {
      const {cutSlopePolygons, fillSlopePolygons, daylightLines, lotBoundary, exceedancePolygons} =
        slopeModelResult.mapGeoJson;
      const slOpacity = Math.min(0.95, Math.max(0.1, slopeLayerVisibility.slopeOpacity));
      const beforeEnv = map.getLayer('geovix-plat-fill')
        ? 'geovix-plat-fill'
        : map.getLayer('geovix-env-extrusions')
          ? 'geovix-env-extrusions'
          : undefined;

      if (slopeLayerVisibility.showCutSlopes && cutSlopePolygons.features.length > 0) {
        const srcId = 'geovix-src-slope-cut';
        upsertGeoJsonSource(srcId, cutSlopePolygons);
        ensureLayer(
          {
            id: 'geovix-slope-cut',
            type: 'fill',
            source: srcId,
            paint: {'fill-color': '#e11d48', 'fill-opacity': slOpacity},
          },
          beforeEnv,
        );
      }

      if (slopeLayerVisibility.showFillSlopes && fillSlopePolygons.features.length > 0) {
        const srcId = 'geovix-src-slope-fill';
        upsertGeoJsonSource(srcId, fillSlopePolygons);
        ensureLayer(
          {
            id: 'geovix-slope-fill',
            type: 'fill',
            source: srcId,
            paint: {'fill-color': '#0284c7', 'fill-opacity': slOpacity},
          },
          beforeEnv,
        );
      }

      if (slopeLayerVisibility.showOutsideLotExceedance && exceedancePolygons.features.length > 0) {
        const srcId = 'geovix-src-slope-exceed';
        upsertGeoJsonSource(srcId, exceedancePolygons);
        ensureLayer(
          {
            id: 'geovix-slope-exceedance',
            type: 'fill',
            source: srcId,
            paint: {
              'fill-color': '#f59e0b',
              'fill-opacity': Math.min(0.95, slOpacity + 0.15),
              'fill-outline-color': '#b45309',
            },
          },
          beforeEnv,
        );
      }

      if (slopeLayerVisibility.showLotBoundary && lotBoundary.features.length > 0) {
        const srcId = 'geovix-src-slope-lot-boundary';
        upsertGeoJsonSource(srcId, lotBoundary);
        ensureLayer({
          id: 'geovix-slope-lot-boundary',
          type: 'line',
          source: srcId,
          paint: {
            'line-color': '#7c3aed',
            'line-width': 2.2,
            'line-dasharray': [4, 2],
            'line-opacity': 0.95,
          },
        });
      }

      if (slopeLayerVisibility.showDaylightLines && daylightLines.features.length > 0) {
        const srcId = 'geovix-src-slope-daylight';
        upsertGeoJsonSource(srcId, daylightLines);
        ensureLayer({
          id: 'geovix-slope-daylight',
          type: 'line',
          source: srcId,
          paint: {
            'line-color': '#0f172a',
            'line-width': 2.4,
            'line-opacity': 0.95,
          },
        });
      }
    }

    // Linha da seção técnica ativa (ou ponto inicial em desenho)
    if (activeSlopeSection && activeSlopeSection.lineCoordsWgs84.length >= 2) {
      const srcId = 'geovix-src-slope-section-line';
      upsertGeoJsonSource(srcId, {
        type: 'Feature',
        geometry: {type: 'LineString', coordinates: activeSlopeSection.lineCoordsWgs84},
        properties: {},
      });
      ensureLayer({
        id: 'geovix-slope-section-line',
        type: 'line',
        source: srcId,
        paint: {'line-color': '#be123c', 'line-width': 2.8, 'line-dasharray': [5, 2]},
      });
    } else if (freeSlopeSectionDraftPts.length > 0) {
      const srcId = 'geovix-src-slope-section-draft';
      upsertGeoJsonSource(srcId, {
        type: 'FeatureCollection',
        features: freeSlopeSectionDraftPts.map((pt) => ({
          type: 'Feature' as const,
          geometry: {type: 'Point' as const, coordinates: pt},
          properties: {},
        })),
      });
      ensureLayer({
        id: 'geovix-slope-section-draft',
        type: 'circle',
        source: srcId,
        paint: {'circle-radius': 6, 'circle-color': '#be123c', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2},
      });
    }

    cleanupUnused();
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncBuildableEnvelopeToMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    styleRevision,
    buildableEnvelopeResult,
    buildableEnvelopeVisible,
    buildableEnvelopeOpacity,
    buildableEnvelopeGroundElevationM,
    pickingEnvelopeFrontEdge,
    setbackAuditResult,
    setbackAuditVisible,
    selectedSetbackAuditEdgeIndex,
    setbackAuditLabelMode,
    platformCutFillResult,
    platformLayerVisibility,
    slopeModelResult,
    slopeLayerVisibility,
    activeSlopeSection,
    freeSlopeSectionDraftPts,
    envelopeLotMeanMdtElevationM,
    terrainSettings?.enabled,
    terrainSettings?.exaggeration,
    activeDemSource?.id,
    viewMode,
  ]);

  // Fase 9.2.7.3.1: Popup único reutilizado para inspeção individual sincronizada (mapa ↔ tabela)
  useEffect(() => {
    openAuditPopupForEdge(selectedSetbackAuditEdgeIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setbackAuditVisible, setbackAuditResult, selectedSetbackAuditEdgeIndex]);

  useEffect(() => {
    return () => {
      if (auditRafRef.current !== null) {
        window.cancelAnimationFrame(auditRafRef.current);
        auditRafRef.current = null;
      }
      if (cursorRafRef.current !== null) {
        window.cancelAnimationFrame(cursorRafRef.current);
        cursorRafRef.current = null;
      }
      auditPopupRef.current?.remove();
      auditPopupRef.current = null;
    };
  }, []);

  // Fase 9.2.9.1: Sincronização incremental das Edificações Reais (2D/3D)
  // Mantém sources/layers separados do envelope simulado e libera recursos ao remover dataset.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    const srcId = 'geovix-src-real-bld';
    const fillId = 'geovix-real-bld-fill';
    const outlineId = 'geovix-real-bld-outline';
    const selectedId = 'geovix-real-bld-selected';
    const extrId = 'geovix-real-bld-extrusions';
    const allIds = [extrId, selectedId, outlineId, fillId];

    if (realBldStyleRevRef.current !== styleRevision) {
      realBldStyleRevRef.current = styleRevision;
      realBldSourceDataRef.current = null;
      realBldLayerIdsRef.current = [];
    }

    const cleanupRealBuildings = () => {
      for (const lid of allIds) {
        if (map.getLayer(lid)) map.removeLayer(lid);
      }
      if (map.getSource(srcId)) map.removeSource(srcId);
      realBldSourceDataRef.current = null;
      realBldLayerIdsRef.current = [];
    };

    if (!realBuildingsDataset || !realBuildingsSettings) {
      cleanupRealBuildings();
      return;
    }

    const geoData = realBuildingsDataset.mapGeoJson;
    const existingSrc = map.getSource(srcId) as maplibregl.GeoJSONSource | undefined;
    if (!existingSrc) {
      map.addSource(srcId, {
        type: 'geojson',
        data: geoData as Parameters<maplibregl.GeoJSONSource['setData']>[0],
      });
      realBldSourceDataRef.current = geoData;
    } else if (realBldSourceDataRef.current !== geoData) {
      existingSrc.setData(geoData as Parameters<maplibregl.GeoJSONSource['setData']>[0]);
      realBldSourceDataRef.current = geoData;
    }

    const vis = realBuildingsSettings.visible ? 'visible' : 'none';
    const is3d = realBuildingsSettings.viewMode === '3d';
    const clampedOpacity = Math.max(0.15, Math.min(1, realBuildingsSettings.opacity));
    const beforeEnv = map.getLayer('geovix-env-extrusions')
      ? 'geovix-env-extrusions'
      : undefined;

    if (!map.getLayer(fillId)) {
      map.addLayer(
        {
          id: fillId,
          type: 'fill',
          source: srcId,
          layout: {visibility: vis},
          paint: {
            'fill-color': ['coalesce', ['get', '_rb_color'], '#0284c7'],
            'fill-opacity': is3d ? Math.max(0.18, clampedOpacity * 0.45) : Math.max(0.25, clampedOpacity * 0.8),
          },
        },
        beforeEnv,
      );
      realBldLayerIdsRef.current.push(fillId);
    } else {
      map.setLayoutProperty(fillId, 'visibility', vis);
      map.setPaintProperty(
        fillId,
        'fill-opacity',
        is3d ? Math.max(0.18, clampedOpacity * 0.45) : Math.max(0.25, clampedOpacity * 0.8),
      );
    }

    if (!map.getLayer(outlineId)) {
      map.addLayer(
        {
          id: outlineId,
          type: 'line',
          source: srcId,
          layout: {visibility: vis},
          paint: {
            'line-color': ['case', ['get', '_rb_multi_lot'], '#d97706', '#0f172a'],
            'line-width': ['case', ['get', '_rb_multi_lot'], 1.6, 0.9],
            'line-opacity': Math.min(0.95, clampedOpacity + 0.1),
          },
        },
        beforeEnv,
      );
      realBldLayerIdsRef.current.push(outlineId);
    } else {
      map.setLayoutProperty(outlineId, 'visibility', vis);
      map.setPaintProperty(outlineId, 'line-opacity', Math.min(0.95, clampedOpacity + 0.1));
    }

    const selFilter: maplibregl.FilterSpecification = selectedRealBuildingId
      ? ['==', ['get', '_rb_id'], selectedRealBuildingId]
      : ['==', ['get', '_rb_id'], '__none__'];

    if (!map.getLayer(selectedId)) {
      map.addLayer(
        {
          id: selectedId,
          type: 'line',
          source: srcId,
          filter: selFilter,
          layout: {visibility: vis},
          paint: {
            'line-color': '#facc15',
            'line-width': 3.2,
          },
        },
        beforeEnv,
      );
      realBldLayerIdsRef.current.push(selectedId);
    } else {
      map.setLayoutProperty(selectedId, 'visibility', vis);
      map.setFilter(selectedId, selFilter);
    }

    const extrVis = vis === 'visible' && is3d ? 'visible' : 'none';
    const extrOpacity = Math.max(0.2, Math.min(0.98, clampedOpacity));
    if (!map.getLayer(extrId)) {
      map.addLayer(
        {
          id: extrId,
          type: 'fill-extrusion',
          source: srcId,
          filter: ['==', ['get', '_rb_has_3d'], true],
          layout: {visibility: extrVis},
          paint: {
            'fill-extrusion-color': ['coalesce', ['get', '_rb_color'], '#0369a1'],
            'fill-extrusion-base': ['coalesce', ['get', '_rb_base_m'], 0],
            'fill-extrusion-height': ['coalesce', ['get', '_rb_top_m'], 0],
            'fill-extrusion-opacity': extrOpacity,
            'fill-extrusion-vertical-gradient': true,
          },
        },
        beforeEnv,
      );
      realBldLayerIdsRef.current.push(extrId);
    } else {
      map.setLayoutProperty(extrId, 'visibility', extrVis);
      map.setPaintProperty(extrId, 'fill-extrusion-opacity', extrOpacity);
    }
  }, [
    styleRevision,
    realBuildingsDataset,
    realBuildingsSettings?.visible,
    realBuildingsSettings?.viewMode,
    realBuildingsSettings?.opacity,
    selectedRealBuildingId,
  ]);

  // Fase 9.2.7 / 9.2.8.2: Sincronização incremental das camadas raster locais
  // (ajusta opacidade in-place sem recriar source nem re-solicitar tiles)
  const syncLocalMdtLayersToMap = () => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;

    const forceRebuild =
      lastLocalMdtRevisionRef.current !== localMdtRevision ||
      lastLocalMdtStyleRevRef.current !== styleRevision;
    lastLocalMdtRevisionRef.current = localMdtRevision;
    lastLocalMdtStyleRevRef.current = styleRevision;

    if (forceRebuild) {
      for (const lid of localMdtLayerIdsRef.current) {
        if (map.getLayer(lid)) map.removeLayer(lid);
      }
      for (const sid of localMdtSourceIdsRef.current) {
        if (map.getSource(sid)) map.removeSource(sid);
      }
      localMdtLayerIdsRef.current = [];
      localMdtSourceIdsRef.current = [];
      localMdtLayerMetaRef.current.clear();
    }

    const beforeLayerId = managedLayerIdsRef.current.find((id) => Boolean(map.getLayer(id)));
    const nextLayerIds: string[] = [];
    const nextSourceIds: string[] = [];
    const nextActiveSet = new Set<string>();

    for (const mdt of localMdtLayers) {
      if (!mdt.visible) continue;
      nextActiveSet.add(mdt.id);
      const srcId = `geovix-src-local-mdt-${mdt.id}`;
      const layId = `geovix-local-mdt-vis-${mdt.id}`;
      const clampedOpacity = Math.max(0.05, Math.min(1, mdt.opacity));
      const prevMeta = localMdtLayerMetaRef.current.get(mdt.id);

      if (!forceRebuild && prevMeta && prevMeta.palette === mdt.palette && map.getLayer(layId)) {
        if (Math.abs(prevMeta.opacity - clampedOpacity) > 1e-4) {
          map.setPaintProperty(layId, 'raster-opacity', clampedOpacity);
          localMdtLayerMetaRef.current.set(mdt.id, {palette: mdt.palette, opacity: clampedOpacity});
        }
        nextLayerIds.push(layId);
        nextSourceIds.push(srcId);
        continue;
      }

      if (map.getLayer(layId)) map.removeLayer(layId);
      if (map.getSource(srcId)) map.removeSource(srcId);

      const tileUrl = buildLocalMdtVisTileTemplate(mdt.id, mdt.palette);
      map.addSource(srcId, {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
        bounds: mdt.metadata.bboxWgs84,
      });
      map.addLayer(
        {
          id: layId,
          type: 'raster',
          source: srcId,
          paint: {
            'raster-opacity': clampedOpacity,
            'raster-fade-duration': 0,
          },
        },
        beforeLayerId,
      );
      localMdtLayerMetaRef.current.set(mdt.id, {palette: mdt.palette, opacity: clampedOpacity});
      nextLayerIds.push(layId);
      nextSourceIds.push(srcId);
    }

    // Remove camadas desativadas/excluídas
    for (const prevId of Array.from(localMdtLayerMetaRef.current.keys())) {
      if (!nextActiveSet.has(prevId)) {
        const layId = `geovix-local-mdt-vis-${prevId}`;
        const srcId = `geovix-src-local-mdt-${prevId}`;
        if (map.getLayer(layId)) map.removeLayer(layId);
        if (map.getSource(srcId)) map.removeSource(srcId);
        localMdtLayerMetaRef.current.delete(prevId);
      }
    }

    localMdtLayerIdsRef.current = nextLayerIds;
    localMdtSourceIdsRef.current = nextSourceIds;
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isMapStyleReady(map, styleLoadedRef.current)) {
      syncLocalMdtLayersToMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleRevision, localMdtLayers, localMdtRevision]);

  const solarStudyFrame = useMemo(() => {
    if (
      !studyFeature ||
      !studyFeature.geometry ||
      (studyFeature.geometry.type !== 'Polygon' &&
        studyFeature.geometry.type !== 'MultiPolygon')
    ) {
      return null;
    }
    try {
      return createLocalMetricFrame(studyFeature as Feature<Polygon | MultiPolygon>);
    } catch {
      return null;
    }
  }, [studyFeature]);

  const mapLibreTerrainExag =
    viewMode === '3D' && terrainSettings?.enabled
      ? Math.max(1, Math.min(5, terrainSettings.exaggeration ?? 1.5))
      : 1.0;

  const solarDemShadowOverlay = useMemo(() => {
    if (
      viewMode === '3D-EXPLODED' ||
      !solarSettings?.enabled ||
      solarSettings?.showShadows === false ||
      solarSettings?.showMapLibreCastShadows === false ||
      !solarPosition ||
      !solarStudyFrame ||
      !studyTerrainMeshData
    ) {
      return null;
    }
    return computeDemSolarShadowOverlay({
      meshData: studyTerrainMeshData,
      frame: solarStudyFrame,
      position: solarPosition,
      exaggeration: mapLibreTerrainExag,
      maxGridSize: 72,
    });
  }, [
    viewMode,
    solarSettings?.enabled,
    solarSettings?.showShadows,
    solarSettings?.showMapLibreCastShadows,
    solarPosition,
    solarStudyFrame,
    studyTerrainMeshData,
    mapLibreTerrainExag,
  ]);

  // Sincronizar iluminação solar cartográfica + máscara raster DEM de sombras no MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapStyleReady(map, styleLoadedRef.current)) return;
    if (viewMode === '3D-EXPLODED') return;

    const solarActive = Boolean(solarSettings?.enabled && solarPosition);
    const solarActive3D = Boolean(solarActive && viewMode === '3D');

    let lightIntensity = 0.35;

    try {
      if (solarActive3D && solarPosition) {
        const polar = solarPosition.isAboveHorizon
          ? Math.max(5, Math.min(89, 90 - solarPosition.altitudeDeg))
          : 88;
        lightIntensity = solarPosition.isAboveHorizon
          ? Math.min(
              0.85,
              0.3 + Math.sin((solarPosition.altitudeDeg * Math.PI) / 180) * 0.5,
            )
          : 0.05;
        const lightColor = !solarPosition.isAboveHorizon
          ? '#64748b'
          : solarPosition.altitudeDeg < 14
            ? '#fdba74'
            : '#ffffff';

        map.setLight?.({
          anchor: 'map',
          position: [1.5, solarPosition.azimuthNorthDeg, polar],
          color: lightColor,
          intensity: lightIntensity,
        });
      } else {
        map.setLight?.({
          anchor: 'viewport',
          position: [1.15, 210, 30],
          color: '#ffffff',
          intensity: 0.35,
        });
      }

      if (map.getLayer(GEOVIX_HILLSHADE_LAYER_ID)) {
        if (solarActive && solarPosition) {
          map.setPaintProperty(
            GEOVIX_HILLSHADE_LAYER_ID,
            'hillshade-illumination-direction',
            solarPosition.azimuthNorthDeg,
          );
          try {
            map.setPaintProperty(
              GEOVIX_HILLSHADE_LAYER_ID,
              'hillshade-illumination-altitude',
              solarPosition.isAboveHorizon
                ? Math.max(1, Math.min(89, solarPosition.altitudeDeg))
                : 2,
            );
          } catch {
            // propriedade opcional em estilos customizados
          }
          map.setPaintProperty(
            GEOVIX_HILLSHADE_LAYER_ID,
            'hillshade-exaggeration',
            solarPosition.isAboveHorizon
              ? Math.max(0.1, Math.min(1, terrainSettings?.hillshadeExaggeration ?? 0.7))
              : 0.05,
          );
        } else {
          map.setPaintProperty(
            GEOVIX_HILLSHADE_LAYER_ID,
            'hillshade-illumination-direction',
            315,
          );
          try {
            map.setPaintProperty(
              GEOVIX_HILLSHADE_LAYER_ID,
              'hillshade-illumination-altitude',
              45,
            );
          } catch {
            // ignora se estilo estiver em transição
          }
          map.setPaintProperty(
            GEOVIX_HILLSHADE_LAYER_ID,
            'hillshade-exaggeration',
            Math.max(0.1, Math.min(1, terrainSettings?.hillshadeExaggeration ?? 0.7)),
          );
        }
      }
    } catch {
      // ignora durante transição de estilo
    }

    // Drapear máscara raster DEM de sombra geométrica projetada sobre a Área de Estudo
    let overlayRendered = false;
    try {
      const dataUrl = solarDemShadowOverlay
        ? renderSolarShadowOverlayToDataUrl(solarDemShadowOverlay)
        : null;
      if (dataUrl && solarDemShadowOverlay) {
        const existingSrc = map.getSource(GEOVIX_SOLAR_SHADOW_SOURCE_ID) as
          | maplibregl.ImageSource
          | undefined;
        if (existingSrc && typeof existingSrc.updateImage === 'function') {
          existingSrc.updateImage({
            url: dataUrl,
            coordinates: solarDemShadowOverlay.cornerCoordsWgs84,
          });
          if (!map.getLayer(GEOVIX_SOLAR_SHADOW_LAYER_ID)) {
            const firstGeoarch = managedLayerIdsRef.current.find((id) =>
              Boolean(map.getLayer(id)),
            );
            map.addLayer(
              {
                id: GEOVIX_SOLAR_SHADOW_LAYER_ID,
                type: 'raster',
                source: GEOVIX_SOLAR_SHADOW_SOURCE_ID,
                paint: {
                  'raster-opacity': 0.85,
                  'raster-fade-duration': 0,
                },
              },
              firstGeoarch,
            );
          }
        } else {
          if (map.getLayer(GEOVIX_SOLAR_SHADOW_LAYER_ID)) {
            map.removeLayer(GEOVIX_SOLAR_SHADOW_LAYER_ID);
          }
          if (map.getSource(GEOVIX_SOLAR_SHADOW_SOURCE_ID)) {
            map.removeSource(GEOVIX_SOLAR_SHADOW_SOURCE_ID);
          }
          map.addSource(GEOVIX_SOLAR_SHADOW_SOURCE_ID, {
            type: 'image',
            url: dataUrl,
            coordinates: solarDemShadowOverlay.cornerCoordsWgs84,
          });
          const firstGeoarch = managedLayerIdsRef.current.find((id) =>
            Boolean(map.getLayer(id)),
          );
          map.addLayer(
            {
              id: GEOVIX_SOLAR_SHADOW_LAYER_ID,
              type: 'raster',
              source: GEOVIX_SOLAR_SHADOW_SOURCE_ID,
              paint: {
                'raster-opacity': 0.85,
                'raster-fade-duration': 0,
              },
            },
            firstGeoarch,
          );
        }
        overlayRendered = true;
      } else {
        if (map.getLayer(GEOVIX_SOLAR_SHADOW_LAYER_ID)) {
          map.removeLayer(GEOVIX_SOLAR_SHADOW_LAYER_ID);
        }
        if (map.getSource(GEOVIX_SOLAR_SHADOW_SOURCE_ID)) {
          map.removeSource(GEOVIX_SOLAR_SHADOW_SOURCE_ID);
        }
      }
    } catch {
      // ignora durante transição de estilo
    }

    const diagCb = onSolarDiagnosticsChangeRef.current;
    if (diagCb) {
      const sunVec = solarPosition?.sunVectorThree ?? {x: 0, y: 1, z: 0};
      diagCb({
        engine: viewMode === '3D' ? 'maplibre-3d' : 'maplibre-2d',
        engineLabel:
          viewMode === '3D'
            ? 'MapLibre GL JS (3D · Hillshade + Máscara DEM)'
            : 'MapLibre GL JS (2D · Máscara DEM)',
        solarLightActive: Boolean(
          solarSettings?.enabled && solarPosition?.isAboveHorizon,
        ),
        isAboveHorizon: Boolean(solarPosition?.isAboveHorizon),
        azimuthNorthDeg: solarPosition?.azimuthNorthDeg ?? 0,
        altitudeDeg: solarPosition?.altitudeDeg ?? 0,
        sunVectorThree: sunVec,
        lightDirectionSummary: solarPosition
          ? `X=${sunVec.x.toFixed(2)} Y=${sunVec.y.toFixed(2)} Z=${sunVec.z.toFixed(2)}`
          : '—',
        directionalIntensity: Number(
          (solarSettings?.enabled && solarPosition?.isAboveHorizon
            ? lightIntensity
            : 0
          ).toFixed(2),
        ),
        ambientIntensity: Number((solarSettings?.ambientIntensity ?? 0.24).toFixed(2)),
        shadowMapEnabled: false,
        shadowMapTypeLabel: 'Sem shadow map nativo (MapLibre GL JS v6)',
        shadowMapResolution: null,
        terrainCastingShadows: false,
        terrainReceivingShadows: overlayRendered,
        terrainSurfaceMode: solarSettings?.terrainSurfaceMode ?? 'solid',
        terrainOpacity: solarSettings?.terrainOpacity ?? 1,
        wireframeVisible: Boolean(solarSettings?.showTerrainWireframe),
        terrainExaggeration: mapLibreTerrainExag,
        mapLibreNativeCastShadowSupported: false,
        mapLibreDemShadowOverlayActive: overlayRendered,
        shadedAreaPct: solarDemShadowOverlay?.shadedAreaPct ?? null,
        webglErrors: [...terrainErrorsRef.current],
        honestNote:
          'O MapLibre GL JS v6 não possui shadow map geométrico nativo para terreno ou extrusões; esta vista aplica hillshade direcional, luz cartográfica e máscara raster de oclusão solar calculada diretamente sobre o DEM. Sombras 3D nativas em tempo real sobre terreno e edifícios ocorrem no modo 3D EXPLODIDO (Three.js).',
      });
    }
  }, [
    styleRevision,
    viewMode,
    solarSettings?.enabled,
    solarSettings?.showShadows,
    solarSettings?.showMapLibreCastShadows,
    solarSettings?.ambientIntensity,
    solarSettings?.terrainSurfaceMode,
    solarSettings?.terrainOpacity,
    solarSettings?.showTerrainWireframe,
    solarPosition,
    solarDemShadowOverlay,
    mapLibreTerrainExag,
    terrainSettings?.hillshadeEnabled,
    terrainSettings?.hillshadeExaggeration,
  ]);

  // Busca de localização via Nominatim
  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchText.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const results = await searchLocationNominatim(searchText, settings.nominatimEndpoint);
      setSearchResults(results);
      if (results.length === 0) {
        setSearchError('Nenhum local encontrado para a busca informada.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Erro ao consultar serviço de busca.');
    } finally {
      setSearching(false);
    }
  };

  const handleSelectSearchResult = (r: GeocodingResult) => {
    const map = mapRef.current;
    if (!map) return;
    if (r.boundingBox) {
      map.fitBounds(
        [
          [r.boundingBox[0], r.boundingBox[1]],
          [r.boundingBox[2], r.boundingBox[3]],
        ],
        {padding: 50, duration: 900, maxZoom: 17},
      );
    } else {
      map.flyTo({center: [r.lon, r.lat], zoom: 16, duration: 900});
    }
    setSearchResults([]);
  };

  // Camadas visíveis com dados para legenda
  const legendLayers = useMemo(
    () =>
      layers.filter(
        (l) =>
          l.visible &&
          (l.kind === 'wms' || (l.data.features.length > 0 && (l.kind === 'vector' || l.isConnected))),
      ),
    [layers],
  );

  const liveMeasureText = useMemo(() => {
    if (
      (toolMode === 'measure-distance' || toolMode === 'draw-profile') &&
      drawPoints.length >= 1
    ) {
      const pts = hoverCoord ? [...drawPoints, hoverCoord] : drawPoints;
      const dist = computeDistanceMeters(pts);
      return dist >= 1000 ? `${(dist / 1000).toFixed(3)} km` : `${dist.toFixed(1)} m`;
    }
    if (toolMode === 'measure-area' && drawPoints.length >= 2) {
      const pts = hoverCoord ? [...drawPoints, hoverCoord] : drawPoints;
      const {areaM2, perimeterM} = computePolygonAreaAndPerimeter(pts);
      const areaLabel = areaM2 >= 10000 ? `${(areaM2 / 10000).toFixed(3)} ha` : `${areaM2.toFixed(1)} m²`;
      return `Área: ${areaLabel} · Perímetro: ${perimeterM.toFixed(1)} m`;
    }
    return null;
  }, [toolMode, drawPoints, hoverCoord]);

  const cursorClass =
    toolMode === 'select' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair';

  const circlePreviewSummary = useMemo(() => {
    if (toolMode !== 'draw-circle' || !circleCenter) return null;
    const radiusM = Number.parseFloat(circleRadiusInput);
    if (!Number.isFinite(radiusM) || radiusM < 5) return null;
    const areaM2 = Math.PI * radiusM * radiusM;
    return areaM2 >= 10000
      ? `${(areaM2 / 10000).toFixed(2)} ha`
      : `${areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 0})} m²`;
  }, [toolMode, circleCenter, circleRadiusInput]);

  const toolHint = useMemo(() => {
    switch (toolMode) {
      case 'draw-circle':
        return circleCenter
          ? 'Centro marcado · Informe o raio (m) e confirme'
          : 'Clique no mapa para definir o centro do círculo · Esc para cancelar';
      case 'draw-polygon':
        return 'Clique no mapa para marcar vértices · Duplo-clique ou Enter para concluir polígono · Esc para cancelar';
      case 'draw-rectangle':
        return drawPoints.length === 0
          ? 'Clique no primeiro canto do retângulo · Esc para cancelar'
          : 'Clique no canto oposto para concluir o retângulo · Esc para cancelar';
      case 'draw-line':
        return 'Clique para traçar vértices da linha · Duplo-clique ou Enter para concluir · Esc para cancelar';
      case 'draw-profile':
        return 'Clique para traçar a linha do perfil topográfico · Duplo-clique ou Enter para gerar · Esc para cancelar';
      case 'draw-point':
        return 'Clique no mapa para inserir um ponto georreferenciado · Esc para voltar';
      case 'measure-distance':
        return 'Clique ao longo do trajeto para medir distância · Duplo-clique para fixar · Esc para limpar';
      case 'measure-area':
        return 'Clique nos vértices do perímetro para medir área · Duplo-clique para fixar · Esc para limpar';
      case 'elevation-query':
        return 'Clique em qualquer ponto do mapa para consultar a altitude real no DEM ativo';
      case 'isochrone-origin':
        return 'Clique no mapa para definir o ponto de origem da isócrona de caminhada · Esc para cancelar';
      case 'los-observer':
        return 'Clique no mapa para definir o ponto OBSERVADOR da Linha de Visada · Esc para cancelar';
      case 'los-target':
        return 'Clique no mapa para definir o ponto-ALVO da Linha de Visada · Esc para cancelar';
      case 'viewshed-observer':
        return 'Clique no mapa para definir o ponto OBSERVADOR do Viewshed · Esc para cancelar';
      case 'intervis-point':
        return 'Clique no mapa para adicionar pontos de observação para Intervisibilidade · Esc ou Sair para concluir';
      default:
        return null;
    }
  }, [toolMode, drawPoints.length, circleCenter]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-200 dark:bg-slate-900">
      {/* Container MapLibre GL */}
      <div ref={containerRef} className={`h-full w-full ${cursorClass}`} />

      {webglLost && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/80 p-6 text-center text-white">
          <div className="max-w-md rounded-lg border border-slate-700 bg-slate-900 p-6">
            <h3 className="text-base font-semibold">Contexto gráfico WebGL interrompido</h3>
            <p className="mt-2 text-sm text-slate-300">
              O navegador suspendeu temporariamente o acelerador gráfico 3D. Recarregue a visualização para continuar.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-md bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-500"
            >
              Recarregar mapa
            </button>
          </div>
        </div>
      )}

      {basemapError && !webglLost && (
        <div className="pointer-events-auto absolute top-16 right-14 left-3 z-20 mx-auto max-w-lg rounded-md border border-amber-300 bg-amber-50/95 p-3 text-xs text-amber-950 shadow-md backdrop-blur-sm dark:border-amber-800 dark:bg-amber-950/95 dark:text-amber-100">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="flex-1 space-y-2">
              <div className="font-semibold">Problema no carregamento do mapa-base</div>
              <p className="text-[11px] leading-relaxed">{basemapError}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBasemapError(null);
                    mapRef.current?.setStyle(buildBasemapStyle(settings));
                  }}
                  className="rounded bg-amber-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                >
                  Tentar novamente
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBasemapError(null);
                    onFallbackToOsm();
                  }}
                  className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900 dark:text-amber-100"
                >
                  Usar OpenStreetMap Padrão
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Barra de busca de localização (canto superior esquerdo) */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 w-80 max-w-[calc(100%-6rem)]">
        <form
          onSubmit={handleSearchSubmit}
          className="pointer-events-auto flex items-center rounded-md border border-slate-200 bg-white/95 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95"
        >
          <Search className="ml-2.5 h-4 w-4 shrink-0 text-slate-400" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Buscar endereço, bairro ou cidade..."
            aria-label="Buscar endereço ou localização"
            className="w-full bg-transparent px-2.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => {
                setSearchText('');
                setSearchResults([]);
                setSearchError(null);
              }}
              aria-label="Limpar busca"
              className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="submit"
            disabled={searching}
            className="mr-1 rounded bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            {searching ? 'Buscando...' : 'Ir'}
          </button>
        </form>

        {(searchResults.length > 0 || searchError) && (
          <div className="pointer-events-auto mt-1.5 max-h-60 overflow-y-auto rounded-md border border-slate-200 bg-white/98 shadow-md gis-scroll dark:border-slate-700 dark:bg-slate-900">
            {searchError ? (
              <div className="px-3 py-2 text-xs text-amber-700 dark:text-amber-400">{searchError}</div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {searchResults.map((res) => (
                  <li key={res.placeId}>
                    <button
                      type="button"
                      onClick={() => handleSelectSearchResult(res)}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-teal-50 dark:hover:bg-slate-800"
                    >
                      <div className="font-medium text-slate-800 line-clamp-2 dark:text-slate-100">
                        {res.displayName}
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                        {res.lat.toFixed(5)}, {res.lon.toFixed(5)} · {res.type}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Controles flutuantes de navegação e câmera (canto superior direito) */}
      <div className="pointer-events-auto absolute top-3 right-3 z-10 flex flex-col gap-1.5">
        <div className="flex flex-col overflow-hidden rounded-md border border-slate-200 bg-white/95 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
          <button
            type="button"
            title="Aproximar (Zoom +)"
            onClick={() => mapRef.current?.zoomIn({duration: 250})}
            className="flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
          </button>
          <div className="h-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            title="Afastar (Zoom -)"
            onClick={() => mapRef.current?.zoomOut({duration: 250})}
            className="flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col overflow-hidden rounded-md border border-slate-200 bg-white/95 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
          <button
            type="button"
            title="Orientar para o Norte"
            onClick={() => mapRef.current?.easeTo({bearing: 0, duration: 350})}
            className="flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Compass
              className="h-4 w-4 transition-transform"
              style={{transform: `rotate(${-camera.bearing}deg)`}}
            />
          </button>
          <div className="h-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            title="Centralizar em Vitória — ES"
            onClick={() =>
              mapRef.current?.flyTo({
                center: [VITORIA_INITIAL_CAMERA.lng, VITORIA_INITIAL_CAMERA.lat],
                zoom: VITORIA_INITIAL_CAMERA.zoom,
                pitch: viewMode === '3D' ? 55 : 0,
                bearing: 0,
                duration: 850,
              })
            }
            className="flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <LocateFixed className="h-4 w-4" />
          </button>
          <div className="h-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            title="Consultar altitude do ponto"
            onClick={() =>
              onToolModeChange(toolMode === 'elevation-query' ? 'select' : 'elevation-query')
            }
            className={`flex h-8 w-8 items-center justify-center transition-colors ${
              toolMode === 'elevation-query'
                ? 'bg-teal-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Crosshair className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Banner de instrução de desenho / medição ativa */}
      {toolHint && (
        <div className="pointer-events-none absolute top-14 left-1/2 z-10 -translate-x-1/2 max-w-[94%]">
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2.5 rounded-md border border-slate-700/20 bg-slate-900/92 px-3.5 py-1.5 text-xs text-white shadow-md backdrop-blur-sm">
            <span>{toolHint}</span>
            {toolMode === 'draw-circle' && circleCenter && (
              <div className="flex items-center gap-2 border-l border-white/20 pl-2.5">
                <label className="flex items-center gap-1 text-[11px] text-slate-200">
                  <span>Raio (m):</span>
                  <input
                    type="number"
                    min={5}
                    max={50000}
                    step={10}
                    value={circleRadiusInput}
                    onChange={(e) => setCircleRadiusInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        confirmCircleSketch();
                      }
                    }}
                    className="w-20 rounded border border-slate-600 bg-slate-800 px-2 py-0.5 font-mono-tabular text-xs text-white focus:border-teal-400 focus:outline-none"
                  />
                </label>
                {circlePreviewSummary && (
                  <span className="font-mono-tabular text-[11px] font-semibold text-teal-300">
                    ≈ {circlePreviewSummary}
                  </span>
                )}
                <button
                  type="button"
                  onClick={confirmCircleSketch}
                  className="rounded bg-teal-600 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-teal-500 whitespace-nowrap shrink-0"
                >
                  Confirmar Círculo
                </button>
                <button
                  type="button"
                  onClick={() => setCircleCenter(null)}
                  className="rounded bg-white/10 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/20 whitespace-nowrap shrink-0"
                >
                  Novo Centro
                </button>
              </div>
            )}
            {liveMeasureText && (
              <span className="border-l border-white/20 pl-3 font-mono-tabular font-semibold text-teal-300">
                {liveMeasureText}
              </span>
            )}
            {drawPoints.length >= 2 &&
              toolMode !== 'draw-rectangle' &&
              toolMode !== 'draw-point' &&
              toolMode !== 'draw-circle' && (
                <button
                  type="button"
                  onClick={finishCurrentSketch}
                  className="rounded bg-teal-600 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-teal-500 whitespace-nowrap shrink-0"
                >
                  Concluir
                </button>
              )}
            <button
              type="button"
              onClick={() => {
                setDrawPoints([]);
                setCircleCenter(null);
                setHoverCoord(null);
                onToolModeChange('select');
              }}
              className="rounded bg-white/10 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/20 whitespace-nowrap shrink-0"
            >
              Sair
            </button>
          </div>
        </div>
      )}

      {/* Card de resultado de altitude consultada no DEM */}
      {elevationSample && (
        <div
          data-testid="elevation-query-card"
          className="pointer-events-auto absolute right-3 bottom-3 z-10 w-72 rounded-md border border-slate-200 bg-white/95 p-3 text-xs shadow-md backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Consulta de Altitude
            </span>
            <div className="flex items-center gap-1.5">
              <span
                className={`font-mono-tabular font-semibold ${
                  elevationSample.elevationMeters !== null
                    ? 'text-teal-700 dark:text-teal-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {elevationSample.elevationMeters !== null
                  ? `${elevationSample.elevationMeters} m`
                  : 'Altitude indisponível'}
              </span>
              {onCloseElevationSample && (
                <button
                  type="button"
                  onClick={onCloseElevationSample}
                  aria-label="Fechar consulta de altitude"
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-1 font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
            <span>Lat: {elevationSample.lat.toFixed(5)}°</span>
            <span>Lon: {elevationSample.lng.toFixed(5)}°</span>
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
            {elevationSample.activeSourceName &&
              elevationSample.activeSourceName !== elevationSample.source && (
                <div>
                  <span className="font-medium">Fonte ativa:</span>{' '}
                  {elevationSample.activeSourceName}
                </div>
              )}
            <div>
              <span className="font-medium">Fonte consultada:</span> {elevationSample.source}
              {elevationSample.modelKind ? ` (${elevationSample.modelKind})` : ''}
              {elevationSample.isFallbackSource ? (
                <span className="ml-1 inline-block rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                  Alternativa global
                </span>
              ) : null}
            </div>
            <div>
              <span className="font-medium">Resolução da amostragem:</span>{' '}
              {elevationSample.resolutionMeters
                ? elevationSample.samplingMode === 'native-geotiff'
                  ? `${elevationSample.resolutionMeters} m (GeoTIFF original)`
                  : elevationSample.samplingMode === 'memory-grid'
                    ? `~${elevationSample.resolutionMeters} m (grade em memória)`
                    : `~${elevationSample.resolutionMeters} m`
                : 'Indisponível'}
            </div>
            {elevationSample.coverageStatus && (
              <div>
                <span className="font-medium">Cobertura:</span>{' '}
                {elevationSample.coverageStatus === 'covered'
                  ? 'Coberto'
                  : elevationSample.coverageStatus === 'nodata'
                    ? 'NoData neste pixel'
                    : elevationSample.coverageStatus === 'outside-coverage'
                      ? 'Fora da cobertura do MDT'
                      : 'Indisponível'}
              </div>
            )}
            {elevationSample.nativeCell && (
              <div className="font-mono-tabular text-[10px] text-slate-500 dark:text-slate-400">
                Célula ({elevationSample.nativeCell.col}, {elevationSample.nativeCell.row}) ·{' '}
                {elevationSample.nativeCell.epsg}
              </div>
            )}
            {elevationSample.verticalDatum && (
              <div>
                <span className="font-medium">Ref. vertical:</span>{' '}
                {elevationSample.verticalDatum}
              </div>
            )}
            {elevationSample.datumWarning && (
              <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-1 text-[10px] leading-snug text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                {elevationSample.datumWarning}
              </div>
            )}
            {elevationSample.limitations && (
              <div className="pt-0.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                {elevationSample.limitations}
              </div>
            )}
          </div>
          {elevationSample.error && (
            <div className="mt-1.5 rounded bg-red-50 px-2 py-1 text-[11px] text-red-700 dark:bg-red-950/50 dark:text-red-300">
              {elevationSample.error}
            </div>
          )}
          {elevationSample.canFallbackToGlobal && onQueryElevationGlobalFallback && (
            <button
              type="button"
              data-testid="elevation-fallback-global-btn"
              onClick={() =>
                onQueryElevationGlobalFallback(elevationSample.lng, elevationSample.lat)
              }
              className="mt-2 w-full rounded border border-amber-400 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
            >
              Consultar DEM global (alternativa)
            </button>
          )}
        </div>
      )}

      {/* Legenda cartográfica dinâmica (canto inferior esquerdo) */}
      {(legendLayers.length > 0 ||
        (demographyThematicGeoJson && demographyClassification) ||
        (demographyAuditGeoJson && demographyAuditGeoJson.features.length > 0) ||
        (urbanCapacityGeoJson && urbanCapacityClassification) ||
        (buildableEnvelopeVisible && buildableEnvelopeResult)) && (
        <div className="pointer-events-auto absolute bottom-3 left-3 z-10 max-w-64 rounded-md border border-slate-200 bg-white/95 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95">
          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-teal-600" />
              Legenda (
              {legendLayers.length +
                (demographyThematicGeoJson && demographyClassification ? 1 : 0) +
                (demographyAuditGeoJson && demographyAuditGeoJson.features.length > 0 ? 1 : 0) +
                (urbanCapacityGeoJson && urbanCapacityClassification ? 1 : 0) +
                (buildableEnvelopeVisible && buildableEnvelopeResult ? 1 : 0)}
              )
            </span>
            <span className="text-slate-400">{legendOpen ? '−' : '+'}</span>
          </button>
          {legendOpen && (
            <div className="max-h-60 overflow-y-auto border-t border-slate-100 px-2.5 py-2 space-y-2 gis-scroll dark:border-slate-800">
              {buildableEnvelopeVisible && buildableEnvelopeResult && (
                <div className="text-[11px] border-b border-slate-100 pb-2 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-sky-800 dark:text-sky-300 truncate">
                      Envelope Edificável 3D
                    </span>
                    <span className="shrink-0 rounded bg-amber-100 px-1 py-0.5 text-[8px] font-bold uppercase text-amber-800">
                      Simulação
                    </span>
                  </div>
                  <div className="mt-1 space-y-0.5 pl-1 text-[10px] text-slate-600 dark:text-slate-400">
                    {buildableEnvelopeResult.zoneResults.map((zr) => (
                      <div key={zr.zoneCode} className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-xs border border-black/10"
                          style={{backgroundColor: zr.zoneColor}}
                        />
                        <span className="truncate">{zr.zoneCode} ({zr.percentOfLot.toFixed(0)}%)</span>
                      </div>
                    ))}
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-0.5 w-3 shrink-0 bg-amber-500" />
                      <span>Testada frontal selecionada</span>
                    </div>
                    {setbackAuditVisible && setbackAuditResult && (
                      <div className="pt-1 mt-1 border-t border-slate-100 space-y-0.5 dark:border-slate-800">
                        <div className="font-semibold text-[9.5px] text-slate-700 dark:text-slate-300">
                          Auditoria de afastamentos (EPSG:31984)
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="inline-block h-0.5 w-3 shrink-0 bg-emerald-600" />
                          <span>Atende (hipotético)</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="inline-block h-0.5 w-3 shrink-0 bg-rose-600" />
                          <span>Conflito / não atende</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="inline-block h-0.5 w-3 shrink-0 bg-amber-500" />
                          <span>Pendente classificação</span>
                        </div>
                      </div>
                    )}
                    {platformCutFillResult && platformLayerVisibility && (
                      <div className="pt-1 mt-1 border-t border-slate-100 space-y-0.5 dark:border-slate-800">
                        <div className="font-semibold text-[9.5px] text-slate-700 dark:text-slate-300">
                          Terraplenagem ({platformCutFillResult.platformElevationM.toFixed(2)} m)
                        </div>
                        {platformLayerVisibility.showPlatform && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-3 shrink-0 rounded-xs bg-teal-700/60 border border-teal-700" />
                            <span>Plataforma simulada</span>
                          </div>
                        )}
                        {platformLayerVisibility.showCut && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-3 shrink-0 rounded-xs bg-rose-600/75" />
                            <span>Corte (ΔZ &lt; 0)</span>
                          </div>
                        )}
                        {platformLayerVisibility.showFill && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-3 shrink-0 rounded-xs bg-sky-600/75" />
                            <span>Aterro (ΔZ &gt; 0)</span>
                          </div>
                        )}
                        {platformLayerVisibility.showIntersection && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-0.5 w-3 shrink-0 border-t-2 border-dashed border-slate-900 dark:border-slate-200" />
                            <span>Interseção corte/aterro</span>
                          </div>
                        )}
                      </div>
                    )}
                    {slopeModelResult && slopeLayerVisibility && (
                      <div className="pt-1 mt-1 border-t border-slate-100 space-y-0.5 dark:border-slate-800">
                        <div className="font-semibold text-[9.5px] text-indigo-800 dark:text-indigo-300">
                          Taludes (C {slopeModelResult.params.cutSlopeHPerV}:1 / A {slopeModelResult.params.fillSlopeHPerV}:1)
                        </div>
                        {slopeLayerVisibility.showCutSlopes && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-3 shrink-0 rounded-xs bg-rose-600/80" />
                            <span>Talude de corte</span>
                          </div>
                        )}
                        {slopeLayerVisibility.showFillSlopes && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-3 shrink-0 rounded-xs bg-sky-600/80" />
                            <span>Talude de aterro</span>
                          </div>
                        )}
                        {slopeLayerVisibility.showOutsideLotExceedance && slopeModelResult.cadastre.exceedsLotBoundary && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-3 shrink-0 rounded-xs bg-amber-500 border border-amber-700" />
                            <span>Excedente fora do lote</span>
                          </div>
                        )}
                        {slopeLayerVisibility.showDaylightLines && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-0.5 w-3 shrink-0 bg-slate-900 dark:bg-slate-200" />
                            <span>Linha de encontro (daylight)</span>
                          </div>
                        )}
                        {slopeLayerVisibility.showLotBoundary && (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-0.5 w-3 shrink-0 border-t-2 border-dashed border-violet-600" />
                            <span>Limite cadastral do lote</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {urbanCapacityGeoJson && urbanCapacityClassification && (
                <div className="text-[11px] border-b border-slate-100 pb-2 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-indigo-800 dark:text-indigo-300 truncate">
                      {urbanCapacityTitle || 'Potencial Construtivo'}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-bold uppercase ${
                        urbanCapacityClassification.isSimulation
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-teal-100 text-teal-800'
                      }`}
                    >
                      {urbanCapacityClassification.isSimulation ? 'Simulação' : 'Normativo'}
                    </span>
                  </div>
                  <div className="mt-1 space-y-0.5 pl-1 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-400">
                    {urbanCapacityClassification.breaks.map((b) => (
                      <div key={b.index} className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-xs border border-black/10"
                          style={{backgroundColor: b.color}}
                        />
                        <span className="truncate">{b.label}</span>
                      </div>
                    ))}
                    {urbanCapacityClassification.zeroCount > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 shrink-0 rounded-xs border border-slate-400 bg-[#e2e8f0]" />
                        <span>Zero (0) ({urbanCapacityClassification.zeroCount})</span>
                      </div>
                    )}
                    {urbanCapacityClassification.negativeCount > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 shrink-0 rounded-xs border border-rose-500 bg-[#dc2626]" />
                        <span>Negativo ({urbanCapacityClassification.negativeCount})</span>
                      </div>
                    )}
                    {urbanCapacityClassification.notCalculableCount > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 shrink-0 rounded-xs border border-slate-400 bg-[#fde68a]" />
                        <span>Não calculável ({urbanCapacityClassification.notCalculableCount})</span>
                      </div>
                    )}
                    {urbanCapacityClassification.noDataCount > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 shrink-0 rounded-xs border border-slate-400 bg-[#cbd5e1]" />
                        <span>Sem dados ({urbanCapacityClassification.noDataCount})</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {demographyAuditGeoJson && demographyAuditGeoJson.features.length > 0 && (
                <div className="text-[11px] border-b border-slate-100 pb-2 dark:border-slate-800">
                  <div className="font-semibold text-amber-800 dark:text-amber-300 truncate">
                    {demographyAuditTitle ||
                      `Auditoria Setor × Bairro (${demographyAuditGeoJson.features.length})`}
                  </div>
                  <div className="mt-1 space-y-0.5 pl-1 text-[10px] text-slate-600 dark:text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 shrink-0 rounded-xs bg-[#dc2626]" />
                      <span>Sem correspondência (0%)</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 shrink-0 rounded-xs bg-[#ea580c]" />
                      <span>Borda / costa (&lt; 99,5%)</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 shrink-0 rounded-xs bg-[#eab308]" />
                      <span>Microdiferença (99,5%–99,99%)</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 shrink-0 rounded-xs bg-[#6366f1]" />
                      <span>Dividido entre bairros</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 shrink-0 rounded-xs bg-[#a855f7]" />
                      <span>Sobreposição &gt;100% normalizada</span>
                    </div>
                  </div>
                </div>
              )}
              {demographyThematicGeoJson && demographyClassification && (
                <div className="text-[11px] border-b border-slate-100 pb-2 dark:border-slate-800">
                  <div className="font-semibold text-teal-800 dark:text-teal-300 truncate">
                    {demographyThematicTitle || 'Coroplético Demográfico (IBGE 2022)'}
                  </div>
                  <div className="mt-1 space-y-0.5 pl-1 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-400">
                    {demographyClassification.breaks.map((b) => (
                      <div key={b.index} className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-xs border border-black/10"
                          style={{backgroundColor: b.color}}
                        />
                        <span className="truncate">{b.label}</span>
                      </div>
                    ))}
                    {demographyClassification.zeroCount > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-xs border border-slate-400"
                          style={{backgroundColor: demographyClassification.zeroColor}}
                        />
                        <span>Zero (0) ({demographyClassification.zeroCount})</span>
                      </div>
                    )}
                    {demographyClassification.noDataCount > 0 && (
                      <div className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-xs border border-slate-400"
                          style={{backgroundColor: demographyClassification.noDataColor}}
                        />
                        <span>Sem dados / Sigilo ({demographyClassification.noDataCount})</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {legendLayers.map((lyr) => (
                <div key={lyr.id} className="text-[11px]">
                  <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-xs border border-black/15"
                      style={{backgroundColor: lyr.style.fillColor}}
                    />
                    <span className="truncate">{lyr.name}</span>
                  </div>
                  {lyr.style.symbologyMode === 'categorized' && (
                    <>
                      {lyr.style.categoryRules.slice(0, 24).map((r) => (
                        <div key={r.value} className="mt-0.5 flex items-center gap-1.5 pl-3 text-[10px] text-slate-600 dark:text-slate-400">
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-xs border border-black/10"
                            style={{backgroundColor: r.color}}
                          />
                          <span className="truncate">{r.label}</span>
                        </div>
                      ))}
                      {lyr.style.categoryRules.length > 24 && (
                        <div className="mt-0.5 pl-3 text-[10px] text-slate-400">
                          +{lyr.style.categoryRules.length - 24} outras categorias
                        </div>
                      )}
                    </>
                  )}
                  {lyr.style.symbologyMode === 'graduated' &&
                    lyr.style.graduatedBreaks.map((b, i) => (
                      <div key={i} className="mt-0.5 flex items-center gap-1.5 pl-3 font-mono-tabular text-[10px] text-slate-600 dark:text-slate-400">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-xs"
                          style={{backgroundColor: b.color}}
                        />
                        <span>{b.label}</span>
                      </div>
                    ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
