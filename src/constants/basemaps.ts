import type {
  AnalysisSourcePriorities,
  AppSettings,
  BasemapOption,
  CameraState,
  DataSourceConfig,
  GeoArchProject,
  GeoLayer,
  LayerGroup,
  LayerStyle,
  Terrain3DSettings,
} from '../types/geoarch';

export const VITORIA_INITIAL_CAMERA: CameraState = {
  lng: -40.3128,
  lat: -20.3155,
  zoom: 12,
  pitch: 0,
  bearing: 0,
};

export const FONTE_GRANDE_CAMERA: CameraState = {
  lng: -40.3396,
  lat: -20.3088,
  zoom: 14.3,
  pitch: 58,
  bearing: -25,
};

export const DEFAULT_LAYER_STYLE: LayerStyle = {
  fillColor: '#0f766e',
  strokeColor: '#134e4a',
  strokeWidth: 1.5,
  pointRadius: 6,
  opacity: 0.72,
  symbologyMode: 'simple',
  classificationField: '',
  categoryRules: [],
  graduatedBreaks: [],
  extrude3D: true,
  heightField: 'height',
  levelsField: 'building:levels',
  defaultFloorHeight: 3.0,
};

export const OPEN_BASEMAPS: BasemapOption[] = [
  {
    id: 'openfreemap-positron',
    name: 'OpenFreeMap Positron (Claro)',
    description: 'Mapa vetorial neutro claro sem necessidade de chave de API.',
    type: 'vector-style',
    styleUrl: 'https://tiles.openfreemap.org/styles/positron',
    attribution: '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors',
    maxZoom: 19,
  },
  {
    id: 'openfreemap-liberty',
    name: 'OpenFreeMap Liberty (Vetorial 3D)',
    description: 'Mapa vetorial completo com edificações 3D nativas sem API key.',
    type: 'vector-style',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    attribution: '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors',
    maxZoom: 19,
  },
  {
    id: 'openfreemap-dark',
    name: 'OpenFreeMap Dark (Escuro)',
    description: 'Base vetorial escura gratuita para destaque de camadas temáticas.',
    type: 'vector-style',
    styleUrl: 'https://tiles.openfreemap.org/styles/dark',
    attribution: '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors',
    maxZoom: 19,
  },
  {
    id: 'osm-standard',
    name: 'OpenStreetMap Padrão',
    description: 'Mapa colaborativo aberto com vias, edificações e toponímia.',
    type: 'raster',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors (ODbL)',
    maxZoom: 19,
  },
  {
    id: 'opentopomap',
    name: 'OpenTopoMap (Relevo)',
    description: 'Carta topográfica aberta com curvas de nível e sombreamento.',
    type: 'raster',
    tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors · SRTM · OpenTopoMap (CC-BY-SA)',
    maxZoom: 17,
  },
  {
    id: 'maplibre-demotiles',
    name: 'MapLibre Demo Tiles',
    description: 'Mapa vetorial gratuito de referência do projeto MapLibre.',
    type: 'vector-style',
    styleUrl: 'https://demotiles.maplibre.org/style.json',
    attribution: '© MapLibre · Natural Earth',
    maxZoom: 14,
  },
];

export const VITORIA_OFFICIAL_SERVICES = {
  DadosAbertos: {
    id: 'DadosAbertos' as const,
    name: 'PMV — Dados Abertos (ArcGIS REST)',
    url: 'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/DadosAbertos/MapServer',
  },
  HubGeoweb: {
    id: 'HubGeoweb' as const,
    name: 'PMV — Hub Geoweb (ArcGIS REST)',
    url: 'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/HubGeoweb/MapServer',
  },
};

export const DEFAULT_DATA_SOURCES: DataSourceConfig = {
  vitoriaEnabled: true,
  osmEnabled: true,
  localEnabled: true,
  externalEnabled: true,
  vitoriaDadosAbertosUrl: VITORIA_OFFICIAL_SERVICES.DadosAbertos.url,
  vitoriaHubGeowebUrl: VITORIA_OFFICIAL_SERVICES.HubGeoweb.url,
};

export const DEFAULT_SOURCE_PRIORITIES: AnalysisSourcePriorities = {
  buildings: 'pmv-first',
  parcels: 'pmv-first',
  blocks: 'pmv-first',
  vegetation: 'pmv-first',
  roads: 'pmv-first',
  amenities: 'pmv-complement-osm',
  landuse: 'pmv-first',
};

export const DEFAULT_TERRAIN_SETTINGS: Terrain3DSettings = {
  enabled: false,
  exaggeration: 1.5,
  hillshadeEnabled: false,
  hillshadeExaggeration: 0.7,
  priorityMode: 'municipal-first',
  activeOpenSourceId: 'aws-terrarium',
  customDemUrl: '',
  customDemEncoding: 'terrarium',
  municipalMdtUrl: '',
  municipalMdtEncoding: 'terrarium',
  municipalMdtAvailable: false,
  explodedTerrainVisible: true,
  explodedTerrainOffsetY: 0,
  explodedTerrainExaggeration: 1.5,
};

export const DEFAULT_SOLAR_SETTINGS: import('../types/geoarch').SolarAnalysisSettings = {
  enabled: false,
  dateStr: '2026-12-21',
  timeMinutes: 600, // 10:00 local
  timeZone: 'America/Sao_Paulo',
  animating: false,
  animationDirection: 1,
  animationSpeedMinPerSec: 60,
  showTrajectory: true,
  showSunDirection: true,
  showShadows: true,
  showAmbientLight: true,
  explodedSolarMode: 'geographic',
  ambientIntensity: 0.24,
  sunIntensity: 2.6,
  terrainSurfaceMode: 'solid',
  terrainOpacity: 1.0,
  showTerrainWireframe: false,
  shadowQuality: 'high',
  showMapLibreCastShadows: true,
};

export const DEFAULT_VISIBILITY_SETTINGS: import('../types/geoarch').VisibilitySettings = {
  activeTool: 'los',
  explodedVisibilityMode: 'geographic',
  losParams: {
    observer: null,
    target: null,
    observerHeightM: 1.7,
    targetHeightM: 1.7,
    maxDistanceMeters: 5000,
    samplingIntervalMeters: 15,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
  },
  viewshedParams: {
    observer: null,
    observerHeightM: 1.7,
    targetHeightM: 0,
    radiusMeters: 500,
    analysisResolutionMeters: 15,
    azimuthStartDeg: null,
    azimuthEndDeg: null,
    minPitchDeg: null,
    maxPitchDeg: null,
    earthCurvatureAndRefraction: false,
    refractionCoefficient: 0.13,
    clearanceToleranceMeters: 0.15,
  },
  intervisPoints: [],
};

export const SOLAR_TIMEZONE_OPTIONS: Array<{id: string; label: string}> = [
  {id: 'America/Sao_Paulo', label: 'Vitória / Brasília (America/Sao_Paulo, UTC-3)'},
  {id: 'America/Manaus', label: 'Amazonas / Mato Grosso (America/Manaus, UTC-4)'},
  {id: 'America/Rio_Branco', label: 'Acre (America/Rio_Branco, UTC-5)'},
  {id: 'America/Noronha', label: 'Fernando de Noronha (America/Noronha, UTC-2)'},
  {id: 'UTC', label: 'Tempo Universal Coordenado (UTC)'},
  {id: 'Europe/Lisbon', label: 'Lisboa (Europe/Lisbon)'},
  {id: 'Europe/London', label: 'Londres (Europe/London)'},
];

export const DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG: import('../types/geoarch').DemographyThematicConfig = {
  enabled: true,
  displayUnit: 'neighborhoods',
  metric: 'population',
  classificationMethod: 'jenks',
  classCount: 5,
  manualBreaks: [],
  paletteId: 'teal',
  zeroColor: '#e2e8f0',
  noDataColor: '#cbd5e1',
  opacity: 0.72,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  crs: 'EPSG:4326',
  basemapId: 'openfreemap-positron',
  customBasemapUrl: '',
  defaultFloorHeight: 3.0,
  theme: 'light',
  overpassEndpoint: 'https://overpass-api.de/api/interpreter',
  nominatimEndpoint: 'https://nominatim.openstreetmap.org',
  elevationEndpoint: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  dataSources: {...DEFAULT_DATA_SOURCES},
  terrain3d: {...DEFAULT_TERRAIN_SETTINGS},
  solar: {...DEFAULT_SOLAR_SETTINGS},
};

export const VITORIA_MUNICIPAL_LAYER_SLOTS: {id: string; name: string; color: string}[] = [
  {id: 'mun-limite', name: 'Limite municipal', color: '#334155'},
  {id: 'mun-bairros', name: 'Bairros', color: '#475569'},
  {id: 'mun-quadras', name: 'Quadras', color: '#64748b'},
  {id: 'mun-lotes', name: 'Lotes', color: '#94a3b8'},
  {id: 'mun-edificacoes', name: 'Edificações', color: '#0f766e'},
  {id: 'mun-mdt', name: 'Modelo digital do terreno', color: '#b45309'},
  {id: 'mun-arborizacao', name: 'Arborização urbana', color: '#15803d'},
  {id: 'mun-ucs', name: 'Unidades de conservação', color: '#047857'},
  {id: 'mun-hidrografia', name: 'Hidrografia', color: '#0284c7'},
  {id: 'mun-viario', name: 'Sistema viário', color: '#475569'},
  {id: 'mun-equipamentos', name: 'Equipamentos públicos', color: '#7c3aed'},
  {id: 'mun-onibus', name: 'Pontos de ônibus', color: '#d97706'},
  {id: 'mun-ciclovias', name: 'Ciclovias', color: '#0d9488'},
  {id: 'mun-calcadas', name: 'Calçadas', color: '#64748b'},
  {id: 'mun-zoneamento', name: 'Zoneamento Urbanístico — PDU 2018', color: '#8b5cf6'},
];

export function createInitialGroups(): LayerGroup[] {
  return [
    {id: 'grp-study', name: 'Área de Estudo e Desenhos', collapsed: false},
    {id: 'grp-osm', name: 'Dados Abertos (OSM / Importados)', collapsed: false},
    {id: 'grp-municipal', name: 'Estrutura Municipal — Vitória (ES)', collapsed: true},
  ];
}

export function createInitialLayers(): GeoLayer[] {
  const now = new Date().toISOString();

  const drawStyle: LayerStyle = {
    ...DEFAULT_LAYER_STYLE,
    fillColor: '#0d9488',
    strokeColor: '#0f766e',
    strokeWidth: 2,
    opacity: 0.35,
    extrude3D: false,
  };

  const drawingLayer: GeoLayer = {
    id: 'layer-user-drawings',
    name: 'Feições Desenhadas',
    kind: 'vector',
    groupId: 'grp-study',
    visible: true,
    data: {type: 'FeatureCollection', features: []},
    style: drawStyle,
    defaultStyle: {...drawStyle},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Desenho interativo do usuário',
      loadedAt: now,
      originalCrs: 'EPSG:4326',
      serviceType: 'user-draw',
    },
    isSystem: true,
    isConnected: true,
  };

  const municipalSlots: GeoLayer[] = VITORIA_MUNICIPAL_LAYER_SLOTS.map((slot) => {
    const slotStyle: LayerStyle = {
      ...DEFAULT_LAYER_STYLE,
      fillColor: slot.color,
      strokeColor: slot.color,
      opacity: 0.65,
    };
    return {
      id: slot.id,
      name: slot.name,
      kind: 'municipal-slot',
      groupId: 'grp-municipal',
      visible: false,
      data: {type: 'FeatureCollection', features: []},
      style: slotStyle,
      defaultStyle: {...slotStyle},
      filter: {enabled: false, field: '', operator: '=', value: ''},
      metadata: {
        sourceName: 'Aguardando conexão de fonte oficial (GeoJSON / WFS / WMS / ArcGIS)',
        loadedAt: '',
        originalCrs: 'EPSG:31984 / EPSG:4326',
        serviceType: 'municipal',
      },
      isConnected: false,
    };
  });

  return [drawingLayer, ...municipalSlots];
}

export function createDefaultProject(name = 'Vitória — Análise Inicial'): GeoArchProject {
  const now = new Date().toISOString();
  return {
    id: `proj-${Date.now()}`,
    name,
    description: 'Projeto espacial inicial centralizado em Vitória, Espírito Santo (Brasil).',
    createdAt: now,
    updatedAt: now,
    viewMode: '2D',
    camera: {...VITORIA_INITIAL_CAMERA},
    groups: createInitialGroups(),
    layers: createInitialLayers(),
    studyAreaLayerId: null,
    isochroneOrigin: null,
    settings: {...DEFAULT_APP_SETTINGS},
  };
}
