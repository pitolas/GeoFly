import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';

export type CoordinateSystem = 'EPSG:4326' | 'EPSG:31984';

export type ViewMode = '2D' | '3D' | '3D-EXPLODED';

export type ToolMode =
  | 'select'
  | 'draw-circle'
  | 'draw-rectangle'
  | 'draw-polygon'
  | 'draw-line'
  | 'draw-point'
  | 'measure-distance'
  | 'measure-area'
  | 'elevation-query'
  | 'isochrone-origin'
  | 'draw-profile'
  | 'los-observer'
  | 'los-target'
  | 'viewshed-observer'
  | 'intervis-point';

export type SymbologyMode = 'simple' | 'categorized' | 'graduated';

export type FilterOperator = '=' | '!=' | '>' | '<' | 'contains';

export interface AttributeFilter {
  enabled: boolean;
  field: string;
  operator: FilterOperator;
  value: string;
}

export interface CategoryRule {
  value: string;
  color: string;
  label: string;
}

export interface GraduatedBreak {
  min: number;
  max: number;
  color: string;
  label: string;
}

export interface LayerStyle {
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  pointRadius: number;
  opacity: number;
  symbologyMode: SymbologyMode;
  classificationField: string;
  categoryRules: CategoryRule[];
  graduatedBreaks: GraduatedBreak[];
  extrude3D: boolean;
  heightField: string;
  levelsField: string;
  defaultFloorHeight: number;
}

export type DataSourceOrigin =
  | 'vitoria-pmv'
  | 'osm'
  | 'local-file'
  | 'external-service'
  | 'user-draw';

export type LayerKind = 'vector' | 'wms' | 'municipal-slot';

export interface LayerMetadata {
  sourceName: string;
  sourceOrigin?: DataSourceOrigin;
  serviceId?: string;
  arcgisLayerId?: number;
  loadedAt: string;
  originalCrs: string;
  license?: string;
  serviceUrl?: string;
  serviceType?: 'geojson' | 'kml' | 'kmz' | 'gpx' | 'osm-overpass' | 'wms' | 'wfs' | 'arcgis-rest' | 'user-draw' | 'municipal' | 'valhalla-isochrone';
  wmsLayers?: string;
  fetchedCount?: number;
  truncatedByLimit?: boolean;
  queriedBbox?: [number, number, number, number];
  fieldAliases?: Record<string, string>;
  serviceDescription?: string;
  disclaimerNote?: string;
  zoningYearsDetected?: string[];
}

export interface GeoLayer {
  id: string;
  name: string;
  kind: LayerKind;
  groupId: string;
  visible: boolean;
  data: FeatureCollection<Geometry>;
  style: LayerStyle;
  defaultStyle: LayerStyle;
  filter: AttributeFilter;
  metadata: LayerMetadata;
  isSystem?: boolean;
  isStudyArea?: boolean;
  isConnected?: boolean;
}

export interface LayerGroup {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface BasemapOption {
  id: string;
  name: string;
  description: string;
  type: 'raster' | 'vector-style';
  tiles?: string[];
  styleUrl?: string;
  attribution: string;
  maxZoom: number;
}

export interface CameraState {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface SavedStylePreset {
  id: string;
  name: string;
  createdAt: string;
  style: LayerStyle;
}

export interface DataSourceConfig {
  vitoriaEnabled: boolean;
  osmEnabled: boolean;
  localEnabled: boolean;
  externalEnabled: boolean;
  vitoriaDadosAbertosUrl: string;
  vitoriaHubGeowebUrl: string;
}

export interface AppSettings {
  crs: CoordinateSystem;
  basemapId: string;
  customBasemapUrl: string;
  defaultFloorHeight: number;
  theme: 'light' | 'dark';
  overpassEndpoint: string;
  nominatimEndpoint: string;
  elevationEndpoint: string;
  dataSources?: DataSourceConfig;
  valhallaOverride?: {
    environment?: ValhallaEnvironment;
    institutionalUrl?: string;
    allowPublicFallback?: boolean;
  };
  terrain3d?: Terrain3DSettings;
  solar?: SolarAnalysisSettings;
}

export interface GeoArchProject {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  viewMode: ViewMode;
  camera: CameraState;
  groups: LayerGroup[];
  layers: GeoLayer[];
  studyAreaLayerId: string | null;
  isochroneOrigin?: [number, number] | null;
  settings: AppSettings;
}

export interface SelectedFeatureInfo {
  layerId: string;
  layerName: string;
  featureIndex?: number;
  feature: Feature<Geometry>;
  isBasemapFeature?: boolean;
}

export interface MeasurementResult {
  mode: 'distance' | 'area';
  coordinates: [number, number][];
  totalDistanceMeters: number;
  areaSquareMeters: number;
  perimeterMeters: number;
  completed: boolean;
}

export interface DataStatus {
  busy: boolean;
  message: string;
  progress?: number;
  error?: string | null;
}

export type DemModelKind = 'MDT' | 'MDS' | 'DEM';

export type DemEncoding = 'terrarium' | 'mapbox';

export type DemSourcePriorityMode = 'municipal-first' | 'open-only' | 'municipal-only';

export type DemSourceOrigin = 'vitoria-mdt-oficial' | 'open-terrarium' | 'custom-dem' | 'none';

export interface DemSourceConfig {
  id: string;
  name: string;
  origin: DemSourceOrigin;
  modelKind: DemModelKind;
  encoding: DemEncoding;
  tileUrlTemplate: string;
  tileSize: 256 | 512;
  minZoom: number;
  maxZoom: number;
  nominalResolutionMeters: number;
  verticalDatum: string;
  attribution: string;
  limitations: string;
  enabled: boolean;
  institutionalFormat?: 'xyz-dem' | 'cog' | 'geotiff-backend';
  endpointUrl?: string;
}

export interface Terrain3DSettings {
  enabled: boolean;
  exaggeration: number;
  hillshadeEnabled: boolean;
  hillshadeExaggeration: number;
  priorityMode: DemSourcePriorityMode;
  activeOpenSourceId: string;
  customDemUrl: string;
  customDemEncoding: DemEncoding;
  municipalMdtUrl: string;
  municipalMdtEncoding: DemEncoding;
  municipalMdtAvailable: boolean;
  explodedTerrainVisible: boolean;
  explodedTerrainOffsetY: number;
  explodedTerrainExaggeration: number;
}

export interface ElevationSample {
  lng: number;
  lat: number;
  elevationMeters: number | null;
  source: string;
  timestamp: string;
  error?: string;
  status?: 'ok' | 'unavailable';
  sourceId?: string;
  modelKind?: DemModelKind;
  resolutionMeters?: number | null;
  verticalDatum?: string;
  verticalDatumDeclared?: boolean;
  attribution?: string;
  limitations?: string;
  zoomUsed?: number;
  // Fase 9.2.7.1 — rastreabilidade unificada da fonte de elevação
  activeSourceName?: string;
  coverageStatus?: 'covered' | 'outside-coverage' | 'nodata' | 'unavailable';
  samplingMode?: 'native-geotiff' | 'memory-grid' | 'global-dem-tile';
  nativeCell?: {
    col: number;
    row: number;
    epsg: string;
    x: number;
    y: number;
  } | null;
  isFallbackSource?: boolean;
  canFallbackToGlobal?: boolean;
  datumWarning?: string;
}

export interface TopographicProfileSample {
  index: number;
  distanceMeters: number;
  lng: number;
  lat: number;
  utmEasting: number;
  utmNorthing: number;
  elevationMeters: number | null;
  segmentDistanceMeters: number;
  segmentSlopePct: number | null;
  sourceId: string;
  sourceName: string;
  modelKind: DemModelKind;
  resolutionMeters: number | null;
}

export interface TopographicProfileStats {
  totalDistanceMeters: number;
  validSampleCount: number;
  missingSampleCount: number;
  minElevationMeters: number | null;
  maxElevationMeters: number | null;
  elevationRangeMeters: number | null;
  totalAscentMeters: number | null;
  totalDescentMeters: number | null;
  avgSlopePct: number | null;
  maxSlopePct: number | null;
}

export interface TopographicProfileBuildingPrep {
  status: 'prepared-no-heights-assumed';
  buildingLayerConnected: boolean;
  note: string;
  segments: Array<{
    startDistanceM: number;
    endDistanceM: number;
    featureId?: string;
    groundElevationM: number | null;
    roofElevationM: number | null;
  }>;
}

export interface TopographicProfileResult {
  id: string;
  createdAt: string;
  coordinates: [number, number][];
  sampleIntervalMeters: number;
  effectiveSampleIntervalMeters: number;
  oversamplingAdjusted: boolean;
  samples: TopographicProfileSample[];
  stats: TopographicProfileStats;
  source: DemSourceConfig;
  effectiveResolutionMeters: number | null;
  crsHorizontal: string;
  crsVertical: string;
  elevationStatus: 'ok' | 'partial' | 'unavailable';
  statusMessage: string;
  buildingIntersectionPrep: TopographicProfileBuildingPrep;
}

export interface TerrainClippedTriangle {
  p0: [number, number];
  p1: [number, number];
  p2: [number, number];
  e0: number;
  e1: number;
  e2: number;
}

export interface TerrainMeshGridData {
  cols: number;
  rows: number;
  minElevationMeters: number | null;
  maxElevationMeters: number | null;
  /** Cota de referência local consistente da cena (m) usada em (alt - ref) * exag + offsetDisco. */
  referenceElevationMeters?: number | null;
  /** Grade regular de elevações reais amostradas (m, null = NoData) alinhada a bboxMeters. */
  gridElevations?: (number | null)[];
  bboxMeters?: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    width: number;
    depth: number;
  };
  originUtm?: {
    easting: number;
    northing: number;
    zone: string;
  };
  validSampleCount: number;
  totalGridCount: number;
  status: 'ok' | 'partial' | 'unavailable';
  source: DemSourceConfig;
  effectiveResolutionMeters: number | null;
  errorMessage?: string;
  triangles: TerrainClippedTriangle[];
}

export type DataAvailabilityStatus = 'ok' | 'no-data';

export type AnalysisDomainRole =
  | 'buildings'
  | 'parcels'
  | 'blocks'
  | 'vegetation'
  | 'roads'
  | 'amenities'
  | 'landuse'
  | 'topography'
  | 'other';

export type SourcePriorityMode = 'pmv-first' | 'osm-first' | 'pmv-only' | 'osm-only';

export interface AnalysisSourcePriorities {
  buildings: SourcePriorityMode;
  parcels: SourcePriorityMode;
  blocks: SourcePriorityMode;
  vegetation: SourcePriorityMode;
  roads: SourcePriorityMode;
  amenities: 'pmv-complement-osm' | SourcePriorityMode;
  landuse: SourcePriorityMode;
}

export interface DiscoveredArcGisField {
  name: string;
  type: string;
  alias?: string;
}

export interface ArcGisRendererRule {
  value: string;
  label: string;
  color: string;
  outlineColor?: string;
  outlineWidth?: number;
}

export interface ArcGisRendererInfo {
  type: 'uniqueValue' | 'simple' | 'other';
  field?: string;
  defaultColor?: string;
  defaultOutlineColor?: string;
  defaultOutlineWidth?: number;
  rules: ArcGisRendererRule[];
}

export interface DiscoveredArcGisLayer {
  serviceId: 'DadosAbertos' | 'HubGeoweb' | string;
  serviceUrl: string;
  layerId: number;
  name: string;
  geometryType: string;
  maxRecordCount: number;
  supportsPagination: boolean;
  supportedQueryFormats: string[];
  supportsGeoJson: boolean;
  spatialReferenceWkid: number | null;
  fields: DiscoveredArcGisField[];
  catalogDomain?: AnalysisDomainRole;
  isCatalogHighlight?: boolean;
  metadataLoadedAt?: string;
  description?: string;
  copyrightText?: string;
  renderer?: ArcGisRendererInfo | null;
}

export interface DiscoveredArcGisService {
  id: 'DadosAbertos' | 'HubGeoweb' | string;
  name: string;
  url: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
  errorMessage?: string;
  isCorsError?: boolean;
  spatialReferenceWkid: number | null;
  maxRecordCount: number;
  supportedQueryFormats: string[];
  lastCheckedAt?: string;
  layers: DiscoveredArcGisLayer[];
}

export interface CategoryMetricRow {
  key: string;
  label: string;
  count: number;
  areaM2?: number;
  lengthM?: number;
  percent?: number;
  color: string;
}

export interface AnalyzedLayerTrace {
  layerId: string;
  layerName: string;
  sourceName: string;
  sourceOrigin: DataSourceOrigin;
  loadedAt: string;
  clippedFeatureCount: number;
  role: AnalysisDomainRole;
}

export interface SourceDomainSummary {
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  layerCount: number;
  buildingsCount: number;
  buildingsUnionM2: number;
  buildingsOccupancyPct: number | null;
  parcelsCount: number;
  parcelsAreaM2: number;
  blocksCount: number;
  blocksAreaM2: number;
  greenAreaM2: number;
  greenCoveragePct: number | null;
  treeCount: number;
  roadLengthM: number;
  amenitiesCount: number;
  landUseCategoriesCount: number;
}

export interface ZoningZoneMetricRow {
  sigla: string;
  nome: string;
  years: string[];
  zeiuValues: string[];
  idZonas: string[];
  featureCount: number;
  areaM2: number;
  areaHa: number;
  percent: number;
  color: string;
}

export interface ZoningStudyAreaSummary {
  status: DataAvailabilityStatus;
  layerId?: string;
  layerName?: string;
  distinctZonesCount: number;
  featureCount: number;
  zones: ZoningZoneMetricRow[];
  coveredAreaM2: number;
  coveredAreaHa: number;
  coveredPercent: number;
  uncoveredAreaM2: number;
  uncoveredAreaHa: number;
  uncoveredPercent: number;
  hasOverlaps: boolean;
  overlapAreaM2: number;
  overlapPairCount: number;
  overlappingZones: string[];
  yearsDetected: string[];
  serviceDescriptionNote: string;
  note: string;
}

export interface LotZoningZoneHit {
  sigla: string;
  nome: string;
  ano: string;
  zeiu: string;
  idZona: string;
  linkTabela: string;
  areaM2: number;
  areaHa: number;
  percentOfLot: number;
  color: string;
}

export interface LotZoningIntersectionRecord {
  lotKey: string;
  lotLabel: string;
  inscricao: string;
  objectId: string;
  lotAreaM2: number;
  zones: LotZoningZoneHit[];
  coveredAreaM2: number;
  uncoveredAreaM2: number;
  hasMultipleZones: boolean;
}

export interface ParcelZoningIntersectionSummary {
  status: DataAvailabilityStatus;
  totalLotsEvaluated: number;
  lotsWithSingleZoneCount: number;
  lotsWithMultipleZonesCount: number;
  lotsWithoutZoningCount: number;
  lotResults: LotZoningIntersectionRecord[];
  multiZoneLots: LotZoningIntersectionRecord[];
  note: string;
}

export interface StudyAreaAnalysisResult {
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  territorialSummary: {
    areaM2: number;
    areaKm2: number;
    areaHa: number;
    perimeterM: number;
    centroid: [number, number];
    crsLabel: string;
    computedAt: string;
  };
  buildings: {
    status: DataAvailabilityStatus;
    count: number;
    footprintSumM2: number;
    unionOccupiedM2: number;
    occupancyPercent: number | null;
    sourceUsedLabel?: string;
    note: string;
  };
  parcels: {
    status: DataAvailabilityStatus;
    count: number;
    totalAreaM2: number;
    avgAreaM2: number | null;
    sourceUsedLabel?: string;
    note: string;
  };
  blocks: {
    status: DataAvailabilityStatus;
    count: number;
    totalAreaM2: number;
    sourceUsedLabel?: string;
    note: string;
  };
  landUse: {
    status: DataAvailabilityStatus;
    classifiedAreaM2: number;
    unclassifiedAreaM2: number;
    categories: CategoryMetricRow[];
    sourceUsedLabel?: string;
    note: string;
  };
  zoning?: ZoningStudyAreaSummary;
  parcelZoning?: ParcelZoningIntersectionSummary;
  vegetation: {
    status: DataAvailabilityStatus;
    greenPolygonCount: number;
    greenAreaM2: number;
    greenCoveragePercent: number | null;
    treePointCount: number;
    sourceUsedLabel?: string;
    note: string;
  };
  mobility: {
    status: DataAvailabilityStatus;
    roadSegmentCount: number;
    totalLengthM: number;
    totalLengthKm: number;
    byClass: CategoryMetricRow[];
    sourceUsedLabel?: string;
    note: string;
  };
  amenities: {
    status: DataAvailabilityStatus;
    totalCount: number;
    byCategory: CategoryMetricRow[];
    sourceUsedLabel?: string;
    note: string;
  };
  bySource: SourceDomainSummary[];
  prioritiesApplied: AnalysisSourcePriorities;
  clippedFeatures: FeatureCollection<Geometry>;
  sourcesTrace: AnalyzedLayerTrace[];
}

export interface StudyAreaCoverageStatus {
  status: 'no-loaded-layers' | 'sufficient' | 'partial' | 'outside';
  coveredLayerNames: string[];
  uncoveredLayerNames: string[];
  message: string;
}

export type ExplodedLayerDomain =
  | 'terrain'
  | 'buildings'
  | 'parcels'
  | 'blocks'
  | 'trees'
  | 'roads'
  | 'green'
  | 'water'
  | 'amenities'
  | 'custom';

export type ExplodedCameraPreset =
  | 'top'
  | 'front'
  | 'side'
  | 'isometric'
  | 'center'
  | 'reset';

export type ExplodedProjectionMode = 'perspective' | 'orthographic';

export type ExplodedBackgroundTheme = 'light' | 'dark';

export interface ExplodedDiscConfig {
  id: string;
  domain: ExplodedLayerDomain;
  label: string;
  sourceLayerId: string | null;
  sourceLayerIds: string[];
  sourceLabel: string;
  featureCount: number;
  hasData: boolean;
  visible: boolean;
  color: string;
  opacity: number;
  /** Deslocamento vertical individual manual adicional em metros (sobreposto ao empilhamento global). */
  offsetY: number;
  /** Ordem na pilha (0 = base inferior, N = topo). */
  order: number;
  showOutlines: boolean;
  lineWidthM: number;
  isUserLayer: boolean;
  heightMissingCount?: number;
  heightRealCount?: number;
  cotaMdsInvalidCount?: number;
  cotaMdsTerrainUnavailableCount?: number;
  cotaMdsEstimateCount?: number;
}

export type BuildingVolumetryMode = 'absolute-cotamds' | 'relative-estimated';

export interface Exploded3DSettings {
  isExploded: boolean;
  globalSeparation: number;
  backgroundTheme: ExplodedBackgroundTheme;
  projectionMode: ExplodedProjectionMode;
  buildingsDemoExtrusion: boolean;
  buildingsDemoHeightM: number;
  autoFrameOnExplode: boolean;
  showAxes: boolean;
  showReferenceBase: boolean;
  alignLayersToTerrain?: boolean;
  isolateTerrainOnly?: boolean;
  buildingVolumetryMode?: BuildingVolumetryMode;
}

export type GlbCoordinateMode = 'exploded-view' | 'geographic-original';

export interface GlbExportPrepNode {
  discId: string;
  name: string;
  domain: ExplodedLayerDomain;
  coordinateMode: GlbCoordinateMode;
  positionMeters: [number, number, number];
  featureCount: number;
  color: string;
  opacity: number;
  hasRealElevation: boolean;
}

export interface GlbExportPrepPayload {
  format: 'glb-prep-v1';
  status: 'prepared-not-exported';
  createdAt: string;
  coordinateMode: GlbCoordinateMode;
  crsOriginEpsg: 'EPSG:31984';
  originUtm: {
    easting: number;
    northing: number;
    zone: string;
  };
  originWgs84: [number, number];
  nodes: GlbExportPrepNode[];
}

export type ExplodedToolMode = 'navigate' | 'identify';

export interface IdentifiedFeature3D {
  /** Identificador único composto na cena 3D (discId + layerId + featureIndex). */
  pickKey: string;
  discId: string;
  discLabel: string;
  domain: ExplodedLayerDomain;
  layerId: string;
  layerName: string;
  featureId: string;
  featureIndex: number;
  object3dId: string;
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  sourceName: string;
  loadedAt: string;
  serviceUrl?: string;
  arcgisLayerId?: number;
  fieldAliases?: Record<string, string>;
  properties: Record<string, unknown>;
  originalFeature: Feature<Geometry>;
  clippedFeature: Feature<Geometry>;
  wasClipped: boolean;
  originalAreaM2: number | null;
  clippedAreaM2: number | null;
  lengthM: number | null;
  centroidWgs84: [number, number] | null;
}

export type ValhallaEnvironment = 'development' | 'production';

export type WalkingSpeedKmh = 4.8 | 3.0;

export interface ValhallaRuntimeConfig {
  environment: ValhallaEnvironment;
  endpointUrl: string;
  publicUrl: string;
  institutionalUrl: string;
  allowPublicFallback: boolean;
  timeoutMs: number;
  clientId: string;
  configValid: boolean;
  configError: string | null;
  sourceEngineLabel: string;
}

export interface ValhallaAvailabilityStatus {
  ok: boolean;
  checkedAt: string;
  environment: ValhallaEnvironment;
  endpointUrl: string;
  version?: string;
  tilesetLastModified?: number;
  supportsIsochrone: boolean;
  latencyMs: number;
  message: string;
  errorType?: 'config' | 'cors' | 'rate-limit' | 'timeout' | 'http' | 'network';
}

export interface IsochroneLayerHitSummary {
  layerId: string;
  layerName: string;
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  featureCount: number;
  areaM2?: number;
  lengthM?: number;
}

export interface IsochroneReachBandArea {
  contourMinutes: 5 | 10 | 15;
  rangeLabel: string;
  cumulativeLabel: string;
  cumulativeAreaM2: number;
  cumulativeAreaHa: number;
  cumulativeAreaKm2: number;
  exclusiveAreaM2: number;
  exclusiveAreaHa: number;
  exclusiveAreaKm2: number;
  perimeterM: number;
}

export interface IsochroneGeometryValidation {
  valid: boolean;
  repaired: boolean;
  isProperlyNested: boolean;
  hasMultiPolygon: boolean;
  hasSelfIntersectionsRepaired: boolean;
  sumExclusiveMatchesUnion: boolean;
  warnings: string[];
}

export interface IsochroneReachAreaAnalysis {
  geometryValid: boolean;
  validation: IsochroneGeometryValidation;
  totalReachableAreaM2: number;
  totalReachableAreaHa: number;
  totalReachableAreaKm2: number;
  /** Soma ingênua antiga mantida apenas para auditoria interna — nunca exibir como área territorial total. */
  naiveSumAuditM2: number;
  bands: IsochroneReachBandArea[];
}

export type IsochroneComparisonVisualizationMode = 'single' | 'overlay' | 'difference';

export interface IsochroneBandComparisonMetrics {
  contourMinutes: 5 | 10 | 15;
  areaFastM2: number;
  areaFastHa: number;
  areaFastKm2: number;
  areaSlowM2: number;
  areaSlowHa: number;
  areaSlowKm2: number;
  exclusiveFastBandM2: number;
  exclusiveFastBandHa: number;
  exclusiveSlowBandM2: number;
  exclusiveSlowBandHa: number;
  diffAbsoluteM2: number;
  diffAbsoluteHa: number;
  /** Diferença percentual tendo 3,0 km/h como denominador de referência: ((A_4.8 - A_3.0) / A_3.0) * 100. */
  diffPercentRefSlow: number | null;
  commonAreaM2: number;
  commonAreaHa: number;
  commonAreaKm2: number;
  onlyFastAreaM2: number;
  onlyFastAreaHa: number;
  onlyFastAreaKm2: number;
  onlySlowAreaM2: number;
  onlySlowAreaHa: number;
  onlySlowAreaKm2: number;
  geometryValid: boolean;
  warnings: string[];
  commonFeature: Feature<Polygon | MultiPolygon> | null;
  onlyFastFeature: Feature<Polygon | MultiPolygon> | null;
  onlySlowFeature: Feature<Polygon | MultiPolygon> | null;
}

export interface IsochroneComparisonResult {
  id: string;
  origin: [number, number];
  contoursMinutes: [5, 10, 15];
  computedAt: string;
  fastResult: IsochroneCalculationResult;
  slowResult: IsochroneCalculationResult;
  geometryValid: boolean;
  validationWarnings: string[];
  bandComparisons: IsochroneBandComparisonMetrics[];
  differenceFeatureCollection: FeatureCollection<Polygon | MultiPolygon>;
  overlayFeatureCollection: FeatureCollection<Polygon | MultiPolygon>;
}

export interface IsochroneBandSummary {
  contourMinutes: 5 | 10 | 15;
  color: string;
  areaM2: number;
  areaHa: number;
  areaKm2: number;
  exclusiveAreaM2: number;
  exclusiveAreaHa: number;
  exclusiveAreaKm2: number;
  perimeterM: number;
  layerHits: IsochroneLayerHitSummary[];
  totalReachedFeatures: number;
}

export interface IsochroneCalculationResult {
  id: string;
  origin: [number, number];
  walkingSpeedKmh: WalkingSpeedKmh;
  costing: 'pedestrian';
  contoursMinutes: [5, 10, 15];
  featureCollection: FeatureCollection<Polygon | MultiPolygon>;
  bands: IsochroneBandSummary[];
  reachAnalysis: IsochroneReachAreaAnalysis;
  sourceEngine: string;
  environmentMode: ValhallaEnvironment;
  endpointUrl: string;
  computedAt: string;
  cached: boolean;
  fallbackUsed: boolean;
  requestDurationMs: number;
  requestPayload: Record<string, unknown>;
}

// ============================================================================
// FASE 4.2: INDICADORES DE ACESSIBILIDADE TERRITORIAL
// ============================================================================

export type AccessibilityAnalysisCategory =
  | 'educacao'
  | 'saude'
  | 'assistencia'
  | 'outros_equipamentos'
  | 'edificacoes'
  | 'lotes'
  | 'quadras'
  | 'arborizacao'
  | 'areas_verdes'
  | 'sistema_viario'
  | 'pontos_onibus';

export type PolygonCountCriterion = 'intersects' | 'centroid' | 'within';

export type IndicatorReliabilityStatus =
  | 'calculated'
  | 'partial'
  | 'source-unavailable'
  | 'no-features'
  | 'not-available';

export interface AccessibilitySourceQueryRecord {
  sourceKey: string;
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  serviceId?: 'DadosAbertos' | 'HubGeoweb' | 'OSM' | 'Local';
  arcgisLayerId?: number;
  layerName: string;
  serviceUrl?: string;
  queriedAt: string;
  unionBbox: [number, number, number, number];
  rawFetchedCount: number;
  clippedCount: number;
  pagesFetched: number;
  truncatedByLimit: boolean;
  status: 'ok' | 'partial' | 'error' | 'cancelled';
  errorMessage?: string;
  cacheHit: boolean;
  categoriesCovered: AccessibilityAnalysisCategory[];
}

export interface AccessibilityLoadProgress {
  active: boolean;
  currentStepLabel: string;
  completedSteps: number;
  totalSteps: number;
  fetchedCount: number;
  totalCount: number | null;
  error: string | null;
}

export interface AccessibilityEquipmentSubtypeCount {
  subtype: string;
  count: number;
  color: string;
}

export interface AccessibilityEquipmentItem {
  stableId: string;
  name: string;
  category: 'educacao' | 'saude' | 'assistencia' | 'outros_equipamentos' | 'pontos_onibus';
  subtype: string;
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  layerName: string;
  minTimeFast: 5 | 10 | 15 | null;
  minTimeSlow: 5 | 10 | 15 | null;
  exclusiveBandFast: '0-5' | '5-10' | '10-15' | null;
  exclusiveBandSlow: '0-5' | '5-10' | '10-15' | null;
  centroid: [number, number] | null;
  feature: Feature<Geometry>;
  properties: Record<string, unknown>;
}

export interface AccessibilityCategoryBandBreakdown {
  status: IndicatorReliabilityStatus;
  statusNote: string;
  cumulative: Record<5 | 10 | 15, number>;
  exclusive: Record<'0-5' | '5-10' | '10-15', number>;
  subtypesCumulative: Record<5 | 10 | 15, AccessibilityEquipmentSubtypeCount[]>;
  subtypesExclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityEquipmentSubtypeCount[]>;
}

export interface AccessibilityPolygonMetricBand {
  count: number;
  clippedAreaM2: number;
  clippedAreaHa: number;
  unionAreaM2: number;
  unionAreaHa: number;
  partialIntersectionsCount: number;
  fullContainmentCount: number;
}

export interface AccessibilityVegetationBand {
  treePointCount: number;
  greenPolygonCount: number;
  greenAreaUnionM2: number;
  greenAreaUnionHa: number;
  canopyAreaM2: number | null;
  canopyStatus: IndicatorReliabilityStatus;
  canopyNote: string;
}

export interface AccessibilityMobilityBand {
  busStopsCount: number;
  roadSegmentCount: number;
  roadLengthM: number;
  roadLengthKm: number;
  cyclewaySegmentCount: number;
  cyclewayLengthM: number;
  cyclewayLengthKm: number;
}

export interface AccessibilityScenarioMetrics {
  speedKmh: WalkingSpeedKmh;
  isochroneComputedAt: string;
  reachableAreaHa: Record<5 | 10 | 15, number>;
  exclusiveAreaHa: Record<'0-5' | '5-10' | '10-15', number>;
  educacao: AccessibilityCategoryBandBreakdown;
  saude: AccessibilityCategoryBandBreakdown;
  assistencia: AccessibilityCategoryBandBreakdown;
  outrosEquipamentos: AccessibilityCategoryBandBreakdown;
  pontosOnibus: AccessibilityCategoryBandBreakdown;
  edificacoes: {
    status: IndicatorReliabilityStatus;
    statusNote: string;
    areaLabel: string;
    cumulative: Record<5 | 10 | 15, AccessibilityPolygonMetricBand>;
    exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityPolygonMetricBand>;
  };
  lotes: {
    status: IndicatorReliabilityStatus;
    statusNote: string;
    cumulative: Record<5 | 10 | 15, AccessibilityPolygonMetricBand>;
    exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityPolygonMetricBand>;
  };
  quadras: {
    status: IndicatorReliabilityStatus;
    statusNote: string;
    cumulative: Record<5 | 10 | 15, AccessibilityPolygonMetricBand>;
    exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityPolygonMetricBand>;
  };
  vegetacao: {
    status: IndicatorReliabilityStatus;
    treesStatus: IndicatorReliabilityStatus;
    greenAreasStatus: IndicatorReliabilityStatus;
    statusNote: string;
    cumulative: Record<5 | 10 | 15, AccessibilityVegetationBand>;
    exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityVegetationBand>;
  };
  mobilidade: {
    status: IndicatorReliabilityStatus;
    busStopsStatus: IndicatorReliabilityStatus;
    roadsStatus: IndicatorReliabilityStatus;
    statusNote: string;
    walkabilityWarning: string;
    cumulative: Record<5 | 10 | 15, AccessibilityMobilityBand>;
    exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityMobilityBand>;
  };
}

export interface AccessibilitySpeedComparisonCategoryRow {
  categoryKey:
    | 'educacao'
    | 'saude'
    | 'assistencia'
    | 'outros_equipamentos'
    | 'pontos_onibus'
    | 'edificacoes'
    | 'lotes'
    | 'quadras'
    | 'arvores';
  label: string;
  status: IndicatorReliabilityStatus;
  countFast: number;
  countSlow: number;
  inBoth: number;
  onlyFast: number;
  onlySlow: number;
  diffAbsolute: number;
  /** Denominador de referência: 3,0 km/h ((Q_4.8 - Q_3.0) / Q_3.0) * 100. */
  diffPercentRefSlow: number | null;
}

export interface AccessibilitySpeedComparisonBand {
  contourMinutes: 5 | 10 | 15;
  areaFastHa: number;
  areaSlowHa: number;
  diffAreaHa: number;
  diffAreaPercentRefSlow: number | null;
  categories: AccessibilitySpeedComparisonCategoryRow[];
  commonEquipmentIds: string[];
  onlyFastEquipmentIds: string[];
  onlySlowEquipmentIds: string[];
}

export interface PopulationReadinessMetadata {
  status: IndicatorReliabilityStatus;
  referenceSource: 'IBGE 2022 (Malha Censitária / Grade Estatística)';
  supportedMethods: Array<'areal-interpolation' | 'dasymetric-distribution'>;
  estimatedPopulation: null;
  note: string;
}

export interface AccessibilityTraceabilityRecord {
  layerName: string;
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  serviceUrl?: string;
  queriedAt: string;
  rawCount: number;
  retainedCount: number;
  status: 'ok' | 'partial' | 'error' | 'cancelled';
  errorMessage?: string;
}

export interface AccessibilityPdfExportPrep {
  format: 'pdf-prep-v1';
  status: 'prepared-not-exported';
  title: string;
  generatedAt: string;
  origin: [number, number];
  criterion: PolygonCountCriterion;
  sections: Array<{id: string; title: string; summary: string}>;
}

export interface AccessibilityAnalysisResult {
  id: string;
  computedAt: string;
  origin: [number, number];
  endpointUrl: string;
  sourceEngine: string;
  primarySpeedKmh: WalkingSpeedKmh;
  selectedCategories: AccessibilityAnalysisCategory[];
  criterion: PolygonCountCriterion;
  union15MinFeature: Feature<Polygon | MultiPolygon>;
  unionBbox: [number, number, number, number];
  scenarios: Partial<Record<WalkingSpeedKmh, AccessibilityScenarioMetrics>>;
  comparisonByBand: AccessibilitySpeedComparisonBand[] | null;
  equipments: AccessibilityEquipmentItem[];
  deduplicationNotes: {
    pmvRawEquipments: number;
    osmRawEquipments: number;
    osmDiscardedDuplicates: number;
    osmAddedComplements: number;
    ruleDescription: string;
  };
  sourceRecords: AccessibilitySourceQueryRecord[];
  traceability: AccessibilityTraceabilityRecord[];
  populationReadiness: PopulationReadinessMetadata;
  limitations: string[];
  overallStatus: IndicatorReliabilityStatus;
  staleReason: string | null;
}

export interface TerrainDiagnosticsState {
  configuredSourceName: string | null;
  configuredSourceUrl: string | null;
  configuredEncoding: DemEncoding | null;
  configuredMaxZoom: number | null;
  demSourcePresent: boolean;
  hillshadeSourcePresent: boolean;
  loadingState: 'inativo' | 'carregando' | 'carregado' | 'erro';
  terrainActive: boolean;
  appliedExaggeration: number | null;
  hillshadePresent: boolean;
  hillshadeVisible: boolean;
  cameraPitchDeg: number;
  errors: string[];
  updatedAt: number;
}

export type SolarExplodedMode = 'geographic' | 'exploded-presentation';

export type SolarTerrainSurfaceMode = 'solid' | 'solid-wireframe' | 'transparent';

export type SolarShadowQuality = 'low' | 'medium' | 'high';

export type SolarShadowClassification = 'lit' | 'shaded' | 'indeterminate';

export interface SolarAnalysisSettings {
  enabled: boolean;
  dateStr: string;
  /** Minutos desde 00:00 no fuso horário selecionado (0..1439). */
  timeMinutes: number;
  /** Identificador IANA do fuso horário local (padrão: America/Sao_Paulo). */
  timeZone: string;
  animating: boolean;
  animationDirection: 1 | -1;
  /** Velocidade temporal em minutos simulados por segundo real. */
  animationSpeedMinPerSec: number;
  showTrajectory: boolean;
  showSunDirection: boolean;
  showShadows: boolean;
  showAmbientLight: boolean;
  explodedSolarMode: SolarExplodedMode;
  /** Intensidade da luz ambiente/hemisférica (0..1). Valores menores aumentam o contraste real das sombras. */
  ambientIntensity?: number;
  /** Intensidade da luz solar direcional (0.2..5). */
  sunIntensity?: number;
  /** Modo de superfície da malha DEM no Three.js: sólido (padrão técnico), sólido com malha visível ou transparente. */
  terrainSurfaceMode?: SolarTerrainSurfaceMode;
  /** Opacidade do terreno no modo transparente (0.15..1). */
  terrainOpacity?: number;
  /** Exibir arestas da malha (wireframe) sobre o terreno. */
  showTerrainWireframe?: boolean;
  /** Qualidade do ShadowMap direcional no Three.js. */
  shadowQuality?: SolarShadowQuality;
  /** Exibir máscara raster de sombras projetadas pelo DEM sobre o MapLibre 2D/3D. */
  showMapLibreCastShadows?: boolean;
}

export interface ThreeVectorTuple {
  x: number;
  y: number;
  z: number;
}

export interface SolarPositionInfo {
  utcIso: string;
  localDateStr: string;
  localTimeStr: string;
  timeZone: string;
  lat: number;
  lng: number;
  /** Azimute geográfico em graus no sentido horário a partir do Norte (0°=N, 90°=L, 180°=S, 270°=O). */
  azimuthNorthDeg: number;
  azimuthCardinal: string;
  /** Altura solar em graus acima/abaixo do horizonte (-90°..+90°). */
  altitudeDeg: number;
  isAboveHorizon: boolean;
  /** Vetor unitário apontando para o Sol no referencial Three.js (+X Leste, +Y Elevação, -Z Norte). */
  sunVectorThree: ThreeVectorTuple;
  /** Direção horizontal unitária da sombra projetada no plano XZ (oposta ao Sol quando acima do horizonte). */
  shadowVectorThree: {x: number; z: number};
  sunriseTimeStr: string | null;
  sunsetTimeStr: string | null;
  solarNoonTimeStr: string | null;
  sunriseMinutes: number | null;
  sunsetMinutes: number | null;
  dayDurationMinutes: number | null;
  dayDurationStr: string | null;
  polarCondition: 'normal' | 'polar-day' | 'polar-night';
}

export interface SolarTrajectoryPoint {
  timeMinutes: number;
  timeStr: string;
  azimuthNorthDeg: number;
  altitudeDeg: number;
  isAboveHorizon: boolean;
  sunVectorThree: ThreeVectorTuple;
}

export interface SolarDailyTrajectoryResult {
  dateStr: string;
  timeZone: string;
  lat: number;
  lng: number;
  stepMinutes: number;
  points: SolarTrajectoryPoint[];
  sunrisePoint: SolarTrajectoryPoint | null;
  sunsetPoint: SolarTrajectoryPoint | null;
  solarNoonPoint: SolarTrajectoryPoint | null;
}

export interface SolarReferencePoint {
  lat: number;
  lng: number;
  source: 'study-area-centroid' | 'map-camera';
  label: string;
}

export interface SolarBuildingShadowStats {
  totalBuildings: number;
  withRegisteredHeight: number;
  withEstimatedLevelsHeight: number;
  withReliableHeight: number;
  withoutHeight: number;
  hasSufficientHeights: boolean;
  note: string;
  futureReadinessNote: string;
}

export interface SolarPreparedMetrics {
  insolationHours: {
    status: 'prepared-not-implemented';
    value: null;
    label: string;
    note: string;
  };
  shadedAreaPct: {
    status: 'prepared-not-implemented';
    value: null;
    label: string;
    note: string;
  };
  solarRadiationKwhM2: {
    status: 'not-calculated-no-meteo';
    value: null;
    label: string;
    note: string;
  };
}

export interface SolarPointShadowCheck {
  x: number;
  z: number;
  groundElevationM: number | null;
  status: SolarShadowClassification;
  blockingCrest: {
    x: number;
    z: number;
    distanceMeters: number;
    terrainElevationM: number;
    rayElevationM: number;
    obstructionHeightM: number;
  } | null;
}

export interface SolarDemShadowOverlay {
  cols: number;
  rows: number;
  cornerCoordsWgs84: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  /** 0 = fora da área de estudo, 1 = iluminado, 2 = sombreado pelo relevo, 3 = indeterminado (NoData). */
  classifications: Uint8Array;
  rgba: Uint8ClampedArray;
  validCellCount: number;
  shadedCellCount: number;
  litCellCount: number;
  indeterminateCellCount: number;
  shadedAreaPct: number | null;
  litAreaPct: number | null;
}

export interface SolarShadowDiagnostics {
  engine: 'threejs-exploded' | 'maplibre-3d' | 'maplibre-2d';
  engineLabel: string;
  solarLightActive: boolean;
  isAboveHorizon: boolean;
  azimuthNorthDeg: number;
  altitudeDeg: number;
  sunVectorThree: ThreeVectorTuple;
  lightDirectionSummary: string;
  directionalIntensity: number;
  ambientIntensity: number;
  shadowMapEnabled: boolean;
  shadowMapTypeLabel: string;
  shadowMapResolution: number | null;
  terrainCastingShadows: boolean;
  terrainReceivingShadows: boolean;
  terrainSurfaceMode: SolarTerrainSurfaceMode;
  terrainOpacity: number;
  wireframeVisible: boolean;
  terrainExaggeration: number;
  mapLibreNativeCastShadowSupported: boolean;
  mapLibreDemShadowOverlayActive: boolean;
  shadedAreaPct: number | null;
  webglErrors: string[];
  honestNote: string;
}

// ============================================================
// FASE 7: ANÁLISE DE VISIBILIDADE, LINHA DE VISADA E VIEWSHED
// ============================================================

export type VisibilityToolTab = 'los' | 'viewshed' | 'intervisibility';

export type VisibilityStatus = 'visible' | 'obstructed' | 'indeterminate';

export type VisibilityExplodedMode = 'geographic' | 'exploded-presentation';

export interface LineOfSightParams {
  observer: [number, number] | null;
  target: [number, number] | null;
  observerHeightM: number;
  targetHeightM: number;
  maxDistanceMeters: number;
  samplingIntervalMeters: number;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient: number;
  clearanceToleranceMeters: number;
}

export interface LineOfSightSample {
  index: number;
  lng: number;
  lat: number;
  distanceMeters: number;
  terrainElevationMeters: number | null;
  sightlineElevationMeters: number;
  curvatureDropMeters: number;
  clearanceMeters: number | null;
  obstructed: boolean;
  noData: boolean;
}

export interface LineOfSightObstruction {
  lng: number;
  lat: number;
  distanceFromObserverMeters: number;
  terrainElevationMeters: number;
  sightlineElevationMeters: number;
  verticalInterferenceMeters: number;
}

export interface LineOfSightSegment {
  visible: boolean;
  indeterminate?: boolean;
  coordinates: [number, number][];
  startDistanceMeters: number;
  endDistanceMeters: number;
  lengthMeters: number;
}

export interface LineOfSightResult {
  id: string;
  computedAt: string;
  observer: [number, number];
  target: [number, number];
  observerHeightM: number;
  targetHeightM: number;
  observerGroundElevationMeters: number | null;
  observerEyeElevationMeters: number | null;
  targetGroundElevationMeters: number | null;
  targetPointElevationMeters: number | null;
  horizontalDistanceMeters: number;
  maxDistanceMeters: number;
  exceededMaxDistance: boolean;
  samplingIntervalMeters: number;
  effectiveSamplingIntervalMeters: number;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient: number;
  clearanceToleranceMeters: number;
  status: VisibilityStatus;
  statusReason: string;
  firstObstruction: LineOfSightObstruction | null;
  minClearanceMeters: number | null;
  visibleDistanceMeters: number;
  obstructedDistanceMeters: number;
  noDataDistanceMeters: number;
  validSampleCount: number;
  noDataSampleCount: number;
  segments: LineOfSightSegment[];
  samples: LineOfSightSample[];
  demSource: DemSourceConfig;
  effectiveResolutionMeters: number | null;
  crsHorizontal: string;
  crsVertical: string;
  limitations: string[];
}

export interface ViewshedParams {
  observer: [number, number] | null;
  observerHeightM: number;
  targetHeightM: number;
  radiusMeters: number;
  analysisResolutionMeters: number;
  azimuthStartDeg: number | null;
  azimuthEndDeg: number | null;
  minPitchDeg: number | null;
  maxPitchDeg: number | null;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient: number;
  clearanceToleranceMeters: number;
}

/** 0 = fora do raio/setor; 1 = visível; 2 = não visível; 3 = sem dados DEM (NoData). */
export type ViewshedCellCode = 0 | 1 | 2 | 3;

export interface ViewshedStats {
  totalGridCells: number;
  cellsInDomain: number;
  visibleCells: number;
  notVisibleCells: number;
  noDataCells: number;
  outOfDomainCells: number;
  cellAreaM2: number;
  totalAnalyzedAreaM2: number;
  evaluatedValidAreaM2: number;
  visibleAreaM2: number;
  notVisibleAreaM2: number;
  noDataAreaM2: number;
  visibilityPercentOfEvaluated: number | null;
}

export interface GdalViewshedBackendConfig {
  status: 'prepared-not-connected';
  algorithm: 'gdal_viewshed';
  compatibleParameters: {
    ox: number;
    oy: number;
    oz: number;
    tz: number;
    md: number;
    cc: number;
    nodataValue: number;
    outputFormat: 'GTiff';
  };
  limitationsNote: string;
}

export interface ViewshedResult {
  id: string;
  computedAt: string;
  observer: [number, number];
  observerHeightM: number;
  targetHeightM: number;
  observerGroundElevationMeters: number | null;
  observerEyeElevationMeters: number | null;
  radiusMeters: number;
  requestedResolutionMeters: number;
  effectiveAnalysisResolutionMeters: number;
  resolutionAdjustedReason: string | null;
  cols: number;
  rows: number;
  utmZone: string;
  minEasting: number;
  maxEasting: number;
  minNorthing: number;
  maxNorthing: number;
  boundsWgs84: [number, number, number, number];
  cornerCoordsWgs84: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  cells: Uint8Array;
  elevations: Float32Array;
  stats: ViewshedStats;
  visiblePolygonsGeoJson: FeatureCollection<Polygon>;
  domainRingWgs84: [number, number][];
  azimuthStartDeg: number | null;
  azimuthEndDeg: number | null;
  minPitchDeg: number | null;
  maxPitchDeg: number | null;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient: number;
  clearanceToleranceMeters: number;
  demSource: DemSourceConfig;
  sourceEffectiveResolutionMeters: number | null;
  crsHorizontal: string;
  crsVertical: string;
  executionMode: 'web-worker' | 'async-chunked';
  durationMs: number;
  limitations: string[];
  gdalPreparedSpec: GdalViewshedBackendConfig;
}

export interface IntervisibilityPoint {
  id: string;
  label: string;
  lng: number;
  lat: number;
  heightM: number;
}

export interface IntervisibilityPairResult {
  fromId: string;
  fromLabel: string;
  toId: string;
  toLabel: string;
  distanceMeters: number;
  aToBStatus: VisibilityStatus;
  bToAStatus: VisibilityStatus;
  mutualVisible: boolean;
  symmetryConsistent: boolean;
  symmetryNote: string;
  aToBResult: LineOfSightResult;
  bToAResult: LineOfSightResult;
}

export interface IntervisibilityResult {
  id: string;
  computedAt: string;
  points: IntervisibilityPoint[];
  pairs: IntervisibilityPairResult[];
  matrixReady: boolean;
  visiblePairCount: number;
  obstructedPairCount: number;
  indeterminatePairCount: number;
  demSource: DemSourceConfig;
  limitations: string[];
}

export interface UrbanIsovistPreparedConfig {
  status: 'prepared-not-implemented';
  label: string;
  requiredInputs: string[];
  note: string;
}

export interface VisibilitySettings {
  activeTool: VisibilityToolTab;
  explodedVisibilityMode: VisibilityExplodedMode;
  losParams: LineOfSightParams;
  viewshedParams: ViewshedParams;
  intervisPoints: IntervisibilityPoint[];
}

// ============================================================
// VOLUMETRIA 3D DE EDIFICAÇÕES COM cotaMDS (PMV + DEM)
// ============================================================

export type BuildingVolumetryStatus =
  | 'valid-cotamds'
  | 'estimated-datum-unconfirmed'
  | 'missing-cotamds'
  | 'terrain-unavailable'
  | 'invalid-negative-or-zero'
  | 'relative-height-registered'
  | 'relative-height-levels'
  | 'missing-height';

export type BuildingDatumCompatibility =
  | 'compatible'
  | 'estimated-unconfirmed'
  | 'unavailable'
  | 'not-applicable';

export interface BuildingVolumetryInfo {
  objectId: string | null;
  footprintAreaM2: number | null;
  cotaMdsM: number | null;
  terrainBaseMeanM: number | null;
  terrainBaseMinM: number | null;
  terrainBaseMaxM: number | null;
  terrainSlopeSpanM: number | null;
  terrainSampleCount: number;
  relativeHeightM: number | null;
  sourceType: 'cotamds-dem' | 'registered-relative' | 'levels-estimated' | 'none';
  dataSourceLabel: string;
  demSourceName: string | null;
  demVerticalDatum: string | null;
  datumCompatibility: BuildingDatumCompatibility;
  isEstimate: boolean;
  isSlopedTerrain: boolean;
  status: BuildingVolumetryStatus;
  statusLabel: string;
  methodologicalNote: string;
}

export interface BuildingVolumetrySummary {
  totalBuildings: number;
  hasCotaMdsLayer: boolean;
  validConfirmedCount: number;
  estimatedDatumCount: number;
  missingCotaMdsCount: number;
  terrainUnavailableCount: number;
  invalidNegativeOrZeroCount: number;
  relativeFallbackCount: number;
  missingHeightCount: number;
  slopedBuildingsCount: number;
  demSourceId: string | null;
  demSourceName: string | null;
  demVerticalDatum: string | null;
  datumCompatibility: BuildingDatumCompatibility;
  datumWarning: string | null;
}

export interface BuildingSceneAltimetryDiagnostics {
  mode: BuildingVolumetryMode;
  modeLabel: string;
  referenceElevationM: number | null;
  terrainExaggeration: number;
  alignLayersToTerrain: boolean;
  isExploded: boolean;
  isTechnicalMode: boolean;
  baseElevationUsedM: number | null;
  topElevationUsedM: number | null;
  localBaseY: number | null;
  localTopY: number | null;
  resultingHeightM: number | null;
  appliedDisplacementY: number;
  displacementSummary: string;
}

// ============================================================
// FASE 8: EXPORTAÇÃO 3D GLB/glTF
// ============================================================

export type Export3DFormat = 'glb' | 'gltf';

export type Export3DModelMode = 'geographic-real' | 'exploded-visual';

export type Export3DProgressStage =
  | 'idle'
  | 'preparing'
  | 'building-geometry'
  | 'serializing'
  | 'generating-metadata'
  | 'ready'
  | 'error'
  | 'cancelled';

export interface Export3DProgressState {
  stage: Export3DProgressStage;
  label: string;
  processedObjects: number;
  totalObjects: number;
  errorMessage?: string | null;
}

export interface Export3DLayerSelectionItem {
  id: string;
  label: string;
  domain: ExplodedLayerDomain;
  isTerrain: boolean;
  hasData: boolean;
  featureCount: number;
  selected: boolean;
  disabled: boolean;
  disabledReason?: string | null;
  warningNote?: string | null;
  isUserLayer: boolean;
  color: string;
  opacity: number;
}

export interface Export3DOptions {
  format: Export3DFormat;
  modelMode: Export3DModelMode;
  selectedLayerIds: string[];
  includeMaterialsAndColors: boolean;
  includeGeographicMetadata: boolean;
  includeFeatureIds: boolean;
  clipToStudyAreaOnly: boolean;
  simplifyGeometry: boolean;
  includeComplementaryJson: boolean;
  fileBaseName?: string;
}

export interface Export3DFeatureMappingEntry {
  nodeName: string;
  layerId: string;
  layerName: string;
  domain: ExplodedLayerDomain;
  objectId: string | null;
  featureId: string;
  pickKey: string;
  dataSourceLabel: string;
  arcgisLayerId: number | null;
  cotaMdsM: number | null;
  terrainGroundElevationM: number | null;
  terrainBaseMinM: number | null;
  terrainBaseMaxM: number | null;
  baseElevationM: number | null;
  topElevationM: number | null;
  localBaseY: number | null;
  localTopY: number | null;
  relativeHeightM: number | null;
  volumetryStatus: BuildingVolumetryStatus | null;
  volumetryStatusLabel: string | null;
  footprintAreaM2: number | null;
  exportedRepresentation:
    | 'individual-node'
    | 'merged-mesh-mapping'
    | 'omitted-no-volumetry';
  omissionReason?: string;
}

export interface Export3DLayerSummary {
  layerId: string;
  label: string;
  domain: ExplodedLayerDomain;
  included: boolean;
  featureCount: number;
  exportedObjectCount: number;
  omittedCount: number;
  flatCount: number;
  extrudedCount: number;
  exportedRepresentation: 'individual-nodes' | 'merged-mesh' | 'terrain-mesh';
  verticalOffsetAppliedM: number;
  warnings: string[];
}

export interface Export3DGeoreferenceMetadata {
  schema: 'geovix-3d-georef-v1';
  application: 'GeoVix';
  exportedAt: string;
  projectName: string;
  format: Export3DFormat;
  modelMode: Export3DModelMode;
  modelModeLabel: string;
  isSchematicVisualRepresentation: boolean;
  schematicDisclaimer: string | null;
  nativeGlbGeoreferenced: false;
  georeferencingNote: string;
  crsHorizontal: 'EPSG:31984';
  crsHorizontalName: 'SIRGAS 2000 / UTM zone 24S';
  units: 'meters';
  axisConvention: {
    xPlus: 'East (+Easting UTM)';
    yPlus: 'Elevation (+Altitude)';
    zPlus: 'South (-Northing UTM)';
    northDirection: '-Z';
  };
  originUtm: {
    easting: number;
    northing: number;
    zone: string;
  };
  originWgs84: [number, number];
  verticalReferenceElevationM: number;
  terrainExaggerationApplied: number;
  inverseTransformFormulas: {
    utmEasting: 'originUtm.easting + localX';
    utmNorthing: 'originUtm.northing - localZ';
    elevationMeters: string;
  };
  demInfo: {
    available: boolean;
    sourceId: string | null;
    sourceName: string | null;
    modelKind: DemModelKind | null;
    verticalDatum: string | null;
    nominalResolutionMeters: number | null;
    effectiveResolutionMeters: number | null;
    limitations: string | null;
    minElevationMeters: number | null;
    maxElevationMeters: number | null;
  };
  cotaMdsCompatibility: {
    hasCotaMdsBuildings: boolean;
    originLabel: string;
    compatibilityStatus: BuildingDatumCompatibility;
    warning: string | null;
  };
  studyArea: {
    clippedToStudyArea: boolean;
    isCircle: boolean;
    radiusMeters: number | null;
    bboxMeters: {
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      width: number;
      depth: number;
    };
  };
  omittedCounts: {
    buildingsWithoutVolumetry: number;
    buildingsInvalidAltimetry: number;
    totalOmitted: number;
  };
  layers: Export3DLayerSummary[];
  featureMapping: Export3DFeatureMappingEntry[];
}

export interface Export3DComplexityEstimate {
  estimatedObjects: number;
  estimatedTriangles: number;
  heavyMemoryWarning: boolean;
  warningMessage: string | null;
}

export interface Export3DResult {
  format: Export3DFormat;
  modelMode: Export3DModelMode;
  primaryFileName: string;
  primaryBlob: Blob;
  jsonFileName: string | null;
  jsonBlob: Blob | null;
  metadata: Export3DGeoreferenceMetadata;
  stats: {
    exportedObjects: number;
    exportedTriangles: number;
    durationMs: number;
    omittedFeatures: number;
  };
}

// ============================================================
// FASE 9.1: CENSO 2022 IBGE E INDICADORES DEMOGRÁFICOS POR BAIRRO
// ============================================================

export type DemographyValueStatus = 'official' | 'estimated' | 'unavailable';

export type TractAllocationMethod =
  | 'contained-100pct'
  | 'area-weighted-intersection'
  | 'unmatched';

export type DemographyThematicMetric =
  | 'population'
  | 'population_pmv'
  | 'density'
  | 'households'
  | 'isochroneReachPopulation';

export type DemographyClassificationMethod =
  | 'equal-interval'
  | 'quantile'
  | 'jenks'
  | 'manual';

export type DemographyDisplayUnit = 'neighborhoods' | 'tracts';

export type DemographyPanelMode =
  | 'neighborhoods'
  | 'tracts'
  | 'study-area'
  | 'isochrone';

export interface CensusTractFeature {
  tractId: string;
  municipalityCode: string;
  municipalityName: string | null;
  districtCode: string | null;
  subdistrictCode: string | null;
  situation: string | null;
  population2022: number | null;
  households2022: number | null;
  occupiedHouseholds2022: number | null;
  areaM2: number;
  areaKm2: number;
  sourceName: string;
  referenceYear: 2022;
  geometry: Feature<Polygon | MultiPolygon>;
  bbox: [number, number, number, number] | null;
  rawProperties: Record<string, unknown>;
  /** Atributo tabular sem geometria ou geometria sem dados tabulares */
  statisticalStatus: DemographyValueStatus;
}

export interface IbgeVariableDictionaryEntry {
  code: string;
  theme: string;
  description: string;
}

export interface IbgeTractDatasetMetadata {
  schemaVersion: string;
  generatedAt: string;
  municipalityCode: string;
  municipalityName: string;
  referenceYear: number;
  sourceCrs: string;
  loadOrigin: 'preprocessed-official' | 'live-remote' | 'manual-file' | 'external-url';
  sources: {
    geometryMesh: {label: string; versionDate: string; url: string; sha256?: string};
    statisticalAggregates: {label: string; versionDate: string; url: string; sha256?: string};
    variableDictionary?: {label: string; versionDate: string; url: string; sha256?: string};
  };
  summary: {
    uniqueTractsCount: number;
    tractsWithPopulationCount: number;
    tractsSuppressedOrNullCount: number;
    totalPopulationV0001: number;
    totalHouseholdsV0002: number;
    totalOccupiedHouseholdsV0007: number;
  };
  variableDictionary: IbgeVariableDictionaryEntry[];
  processingNotes: string[];
}

export interface NeighborhoodFeature {
  neighborhoodId: string;
  name: string;
  normalizedName: string;
  officialCode: string | null;
  areaM2: number;
  areaHa: number;
  areaKm2: number;
  sourceName: string;
  serviceId?: string;
  layerId?: number;
  meshVersionOrYear: string | null;
  officialPmvPopulation2022: number | null;
  officialPmvHouseholds2022?: number | null;
  officialPmvPopulationSource?: string | null;
  geometry: Feature<Polygon | MultiPolygon>;
  bbox: [number, number, number, number] | null;
  rawProperties: Record<string, unknown>;
}

export type DemographyAuditFilterMode =
  | 'none'
  | 'all-divergences'
  | 'unmatched'
  | 'partial-boundary'
  | 'border-sliver'
  | 'split'
  | 'overlaps-gt100';

export interface TractBoundaryContactDiagnostic {
  tractId: string;
  neighborhoodId: string;
  neighborhoodName: string;
  contactAreaM2: number;
  contactType: 'zero-area-boundary-touch' | 'sub-threshold-sliver';
}

export interface NeighborhoodOverlapDiagnostic {
  neighborhoodAId: string;
  neighborhoodAName: string;
  neighborhoodBId: string;
  neighborhoodBName: string;
  overlapAreaM2: number;
}

export interface TractNeighborhoodCorrespondence {
  tractId: string;
  neighborhoodId: string;
  neighborhoodName: string;
  tractAreaM2: number;
  intersectionAreaM2: number;
  percentOfTractInNeighborhood: number;
  rawPercentOfTract?: number;
  normalizedFromOverlap?: boolean;
  attributedPopulation: number | null;
  attributedHouseholds: number | null;
  allocationMethod: TractAllocationMethod;
  isSplitTract: boolean;
  qualityNote: string;
}

export interface UnmatchedTractAudit {
  tractId: string;
  auditCategory: 'unmatched' | 'partial-boundary' | 'border-sliver';
  population2022: number | null;
  households2022: number | null;
  tractAreaM2: number;
  coveredAreaM2: number;
  uncoveredAreaM2: number;
  percentCovered: number;
  percentUncovered: number;
  unattributedPopulation: number | null;
  unattributedHouseholds: number | null;
  associatedNeighborhoods: string[];
  ibgeNeighborhoodHint?: string | null;
  centroid?: [number, number] | null;
  bbox?: [number, number, number, number] | null;
  reason: string;
}

export interface DemographyAuditSummary {
  totalTractsLoaded: number;
  tractsWithPopulationCount: number;
  tractsWithHouseholdsCount: number;
  totalCensusPopulation: number;
  totalAttributedPopulation: number;
  populationConservationDiff: number;
  totalCensusHouseholds: number;
  totalAttributedHouseholds: number;
  householdsConservationDiff: number;
  containedTractsCount: number;
  splitTractsCount: number;
  unmatchedTractsCount: number;
  partialBoundaryDiscrepancyTractsCount: number;
  borderSliverTractsCount: number;
  unmatchedPopulation: number;
  unmatchedHouseholds: number;
  unattributedPopulationFromUnmatched: number;
  unattributedPopulationFromPartialBoundary: number;
  unattributedPopulationFromBorderSlivers: number;
  totalUnattributedPopulation: number;
  totalUnattributedHouseholds: number;
  exactConservationResidual: number;
  tractsExceeding100PctRawCount: number;
  maxRawCoveragePct: number;
  zeroAreaBoundaryContactsCount: number;
  excludedSliverContactsCount: number;
  boundaryContacts: TractBoundaryContactDiagnostic[];
  invalidTractGeometriesCount: number;
  invalidNeighborhoodGeometriesCount: number;
  multipartTractsCount: number;
  multipartNeighborhoodsCount: number;
  neighborhoodOverlapsCount: number;
  neighborhoodOverlaps: NeighborhoodOverlapDiagnostic[];
  unmatchedTracts: UnmatchedTractAudit[];
  municipalOfficialBenchmarkPopulation2022: number | null;
  municipalOfficialBenchmarkHouseholds2022: number | null;
  municipalBenchmarkSource: string | null;
  limitations: string[];
}

export interface EnhancedDisaggregationHooks {
  status: 'prepared-not-implemented';
  supportsResidentialBuildingWeighting: boolean;
  supportsResidentialLandUseMask: boolean;
  supportsHousingUnitWeighting: boolean;
  supportsOfficialNeighborhoodControlTotal: boolean;
  note: string;
}

export interface Phase92UrbanCapacityHooks {
  status: 'prepared-not-implemented';
  /** Estruturas preparadas para a Fase 9.2 (sem cálculo de coeficiente de aproveitamento ou potencial construtivo na Fase 9.1). */
  neighborhoodId: string;
  neighborhoodName: string;
  zoningIntersectionReady: boolean;
  parcelInventoryReady: boolean;
  buildingVolumetryReady: boolean;
  demographicDemandBaseline2022: {
    population2022: number | null;
    households2022: number | null;
    densityHabKm2: number | null;
  };
  note: string;
}

export interface NeighborhoodDemographyIndicator {
  neighborhoodId: string;
  neighborhoodName: string;
  officialCode: string | null;
  referenceYear: 2022;
  areaM2: number;
  areaHa: number;
  areaKm2: number;
  estimatedPopulation: number | null;
  populationStatus: DemographyValueStatus;
  estimatedHouseholds: number | null;
  householdsStatus: DemographyValueStatus;
  demographicDensityHabKm2: number | null;
  municipalSharePct: number | null;
  associatedTractCount: number;
  containedTractCount: number;
  splitTractCount: number;
  averageTractCoveragePct: number | null;
  hasSplitTracts: boolean;
  officialPmvPopulation2022: number | null;
  officialPmvHouseholds2022: number | null;
  officialPmvPopulationSource: string | null;
  tractAggregatedPopulation2022: number | null;
  tractAggregatedHouseholds2022: number | null;
  pmvVsTractsDiffAbsolute: number | null;
  pmvVsTractsDiffPercent: number | null;
  isochroneReachPopulation: number | null;
  isochroneReachHouseholds: number | null;
  equipmentCount: number | null;
  sourceNeighborhood: string;
  sourceTracts: string;
  aggregationMethodLabel: string;
  methodologicalLimitations: string[];
  disaggregationHooks: EnhancedDisaggregationHooks;
  phase92Prep: Phase92UrbanCapacityHooks;
}

export interface DemographyClassBreak {
  index: number;
  min: number;
  max: number;
  color: string;
  label: string;
  count: number;
}

export interface DemographyThematicConfig {
  enabled: boolean;
  displayUnit: DemographyDisplayUnit;
  metric: DemographyThematicMetric;
  classificationMethod: DemographyClassificationMethod;
  classCount: number;
  manualBreaks: number[];
  paletteId: 'teal' | 'amber-red' | 'indigo' | 'viridis';
  zeroColor: string;
  noDataColor: string;
  opacity: number;
}

export interface DemographyClassificationResult {
  metric: DemographyThematicMetric;
  method: DemographyClassificationMethod;
  unitLabel: string;
  breaks: DemographyClassBreak[];
  zeroColor: string;
  noDataColor: string;
  zeroCount: number;
  noDataCount: number;
  validNonZeroCount: number;
  minValidValue: number | null;
  maxValidValue: number | null;
  featureColors: Record<string, string>;
}

export interface DemographyStudyAreaBreakdown {
  neighborhoodId: string;
  neighborhoodName: string;
  intersectionAreaM2: number;
  percentOfStudyArea: number;
  percentOfNeighborhood: number;
  estimatedPopulationContribution: number | null;
  estimatedHouseholdsContribution: number | null;
}

export interface DemographyStudyAreaResult {
  computedAt: string;
  studyAreaM2: number;
  studyAreaHa: number;
  studyAreaKm2: number;
  /** Soma por interseção direta de setores censitários (preferencial quando setores estão carregados). */
  estimatedPopulationFromTracts: number | null;
  estimatedHouseholdsFromTracts: number | null;
  /** Soma proporcional por bairros (fallback ou referência quando somente bairros com população estão disponíveis). */
  estimatedPopulationFromNeighborhoods: number | null;
  primaryEstimatedPopulation: number | null;
  primaryEstimatedHouseholds: number | null;
  primaryMethodLabel: string;
  interpolationMethodLabel: string;
  intersectedTractsCount: number;
  validTractsCount: number;
  suppressedOrNoDataTractsCount: number;
  status: DemographyValueStatus;
  intersectedNeighborhoods: DemographyStudyAreaBreakdown[];
  intersectedTractIds: string[];
  limitations: string[];
}

export interface DemographyIsochroneBandEstimate {
  contourMinutes: 5 | 10 | 15;
  cumulativeLabel: string;
  exclusiveLabel: string;
  cumulativeAreaHa: number;
  exclusiveAreaHa: number;
  cumulativePopulation: number | null;
  cumulativeHouseholds: number | null;
  exclusivePopulation: number | null;
  exclusiveHouseholds: number | null;
}

export interface DemographyIsochroneScenarioResult {
  speedKmh: WalkingSpeedKmh;
  totalArea15MinHa: number;
  totalPopulation15Min: number | null;
  totalHouseholds15Min: number | null;
  interpolationMethodLabel: string;
  intersectedTractsCount: number;
  validTractsCount: number;
  suppressedOrNoDataTractsCount: number;
  status: DemographyValueStatus;
  bands: DemographyIsochroneBandEstimate[];
  intersectedNeighborhoods: Array<{
    neighborhoodId: string;
    neighborhoodName: string;
    intersectionArea15MinHa: number;
    estimatedPopulation15Min: number | null;
  }>;
  neighborhoodIsochronePopMap: Record<string, number>;
  limitations: string[];
}

export interface DemographyIsochroneResult {
  computedAt: string;
  origin: [number, number];
  scenarios: Partial<Record<WalkingSpeedKmh, DemographyIsochroneScenarioResult>>;
  speedComparison: {
    fastPopulation15Min: number | null;
    slowPopulation15Min: number | null;
    diffPopulationAbsolute: number | null;
    diffPopulationPercentRefSlow: number | null;
    fastHouseholds15Min: number | null;
    slowHouseholds15Min: number | null;
  } | null;
  limitations: string[];
}

export interface NeighborhoodComparisonEntry {
  neighborhoodId: string;
  neighborhoodName: string;
  officialCode: string | null;
  estimatedPopulation: number | null;
  populationStatus: DemographyValueStatus;
  estimatedHouseholds: number | null;
  householdsStatus: DemographyValueStatus;
  areaKm2: number;
  areaHa: number;
  demographicDensityHabKm2: number | null;
  municipalSharePct: number | null;
  associatedTractCount: number;
  equipmentCount: number | null;
  isochroneReachPopulation: number | null;
  hasSplitTracts: boolean;
}

export interface NeighborhoodComparisonResult {
  generatedAt: string;
  referenceYear: 2022;
  items: NeighborhoodComparisonEntry[];
  totals: {
    populationSum: number | null;
    householdsSum: number | null;
    areaKm2Sum: number;
    weightedDensityHabKm2: number | null;
    equipmentCountSum: number | null;
  };
  limitations: string[];
}

export interface IbgeMunicipalBenchmark {
  municipalityCode: '3205309';
  municipalityName: 'Vitória';
  referenceYear: 2022;
  residentPopulation: number | null;
  occupiedHouseholds: number | null;
  averageResidentsPerHousehold: number | null;
  officialAreaKm2: number | null;
  officialDensityHabKm2: number | null;
  fetchedAt: string;
  sourceUrls: string[];
  tableReferences: string[];
  note: string;
}

export interface DemographyLoadProgress {
  active: boolean;
  stage: string;
  percent: number;
}

export interface DemographyDatasetState {
  neighborhoods: NeighborhoodFeature[];
  tracts: CensusTractFeature[];
  correspondences: TractNeighborhoodCorrespondence[];
  neighborhoodIndicators: NeighborhoodDemographyIndicator[];
  auditSummary: DemographyAuditSummary | null;
  ibgeBenchmark: IbgeMunicipalBenchmark | null;
  neighborhoodSourceLabel: string | null;
  tractSourceLabel: string | null;
  tabularSourceLabel: string | null;
  loadedAt: string | null;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// FASE 9.2 — CAPACIDADE URBANÍSTICA, POTENCIAL CONSTRUTIVO E INTEGRAÇÃO BDGIS
// ---------------------------------------------------------------------------

export type UrbanParameterMode = 'normative' | 'simulation';

export type UrbanParameterValidationStatus =
  | 'pending-official-params'
  | 'official-validated'
  | 'simulation-hypothetical';

export type UrbanCapacityPanelSubTab =
  | 'lots'
  | 'blocks'
  | 'neighborhoods'
  | 'study-area'
  | 'scenarios'
  | 'params-audit';

export type UrbanCapacityUnit = 'lots' | 'blocks' | 'neighborhoods';

export type UrbanCapacityMetric =
  | 'potentialMax'
  | 'potentialBasic'
  | 'potentialRemaining'
  | 'weightedCa'
  | 'computableArea'
  | 'utilizationPct'
  | 'missingParamsCount';

export type UrbanCapacityStatus =
  | 'normative-valid'
  | 'simulation-valid'
  | 'missing-params'
  | 'not-calculable'
  | 'zero'
  | 'negative';

export interface UrbanZoneParameter {
  zoneCode: string;
  zoneName: string;
  zeiu?: string | null;
  caBasico: number | null;
  caMaximo: number | null;
  taxaOcupacao: number | null;
  taxaPermeabilidade: number | null;
  gabaritoMax: string | number | null;
  recuos?: string | null;
  restrictions?: string | null;
  sourceLaw: string;
  officialTableUrl?: string | null;
  effectiveDate?: string | null;
  version: string;
  validationStatus: UrbanParameterValidationStatus;
}

export interface UrbanParameterTable {
  mode: UrbanParameterMode;
  label: string;
  version: string;
  sourceDescription: string;
  loadedAt: string;
  zones: UrbanZoneParameter[];
}

export type BuildingSourceType = 'pmv-public' | 'bdgis-file' | 'bdgis-enterprise';

export interface BuildingFieldMapping {
  buildingIdField: string;
  cadastralLotCodeField: string;
  footprintAreaField: string;
  totalBuiltAreaField: string;
  computableAreaField: string;
  floorsField: string;
  useField: string;
  heightField: string;
  cotaMdsField: string;
}

export type BuildingSourceAuthStatus =
  | 'public-no-auth'
  | 'local-session-file'
  | 'not-configured'
  | 'awaiting-oauth'
  | 'backend-required'
  | 'unauthorized'
  | 'connected-session';

export interface BuildingEnterpriseConnectionConfig {
  serviceUrl: string;
  portalUrl: string;
  authMode: 'oauth2-pkce' | 'institutional-backend-proxy';
  clientId?: string;
  layerId?: number;
  note?: string;
}

// ============================================================
// FASE 9.2.1: CONECTOR INSTITUCIONAL BDGIS (SQL SERVER / WINDOWS AUTH)
// ============================================================

export type BdgisSqlAccessModel =
  | 'delegated-windows-identity'
  | 'read-only-service-account';

export type BdgisConnectionStatus =
  | 'awaiting-institutional-config'
  | 'connecting'
  | 'unavailable'
  | 'unauthenticated'
  | 'unauthorized'
  | 'connected';

export interface BdgisFieldMetadata {
  name: string;
  dataType: string;
  nullable: boolean;
  description?: string | null;
}

export interface BdgisAuthorizedLayerInfo {
  id: string;
  label: string;
  geometryType: string;
  crs: string;
  updatedAt: string | null;
  rowLimit: number;
  fields: BdgisFieldMetadata[];
}

export interface BdgisAuthSessionInfo {
  authenticated: boolean;
  userIdentity: string | null;
  displayName: string | null;
  permissions: string[];
  accessModel: BdgisSqlAccessModel;
  authScheme: 'negotiate-kerberos' | 'iis-windows-proxy' | 'none';
  sessionExpiresAt?: string | null;
}

export interface BdgisQueryResponse {
  layerId: string;
  crs: string;
  page: number;
  pageSize: number;
  totalEstimate: number | null;
  hasMore: boolean;
  updatedAt: string | null;
  warnings: string[];
  featureCollection: FeatureCollection<Geometry>;
}

export interface BdgisConnectorState {
  status: BdgisConnectionStatus;
  apiOriginConfigured: boolean;
  apiOrigin: string | null;
  accessModel: BdgisSqlAccessModel;
  session: BdgisAuthSessionInfo | null;
  authorizedLayers: BdgisAuthorizedLayerInfo[];
  selectedLayerId: string | null;
  lastUpdatedAt: string | null;
  lastQueriedCount: number;
  errorMessage: string | null;
  warnings: string[];
}

export interface BuildingSourceDatasetInfo {
  id: string;
  sourceType: BuildingSourceType;
  label: string;
  connectionTypeLabel: string;
  featureCount: number;
  crs: string;
  availableFields: string[];
  missingRequiredFields: string[];
  referenceDate: string | null;
  authStatus: BuildingSourceAuthStatus;
  hasReliableComputableArea: boolean;
  hasTotalBuiltArea: boolean;
  hasFootprintArea: boolean;
  hasCadastralLotKey: boolean;
  qualityLevel: 'high' | 'partial' | 'insufficient-for-remaining';
  qualityNote: string;
  isRestrictedInstitutionalData: boolean;
  mapping: BuildingFieldMapping;
  warnings: string[];
  featureCollection: FeatureCollection<Geometry>;
}

export interface BuildingSourceConflictDiagnostic {
  cadastralLotCode: string;
  publicCount: number;
  institutionalCount: number;
  reason: string;
}

export interface BuildingMultiLotDiagnostic {
  buildingId: string;
  sourceType: BuildingSourceType;
  matchedLotIds: string[];
  computableAreaM2: number | null;
  note: string;
}

export interface ParcelZonePortion {
  zoneCode: string;
  zoneName: string;
  intersectionAreaM2: number;
  percentOfLot: number;
  caBasico: number | null;
  caMaximo: number | null;
  potentialBasicM2: number | null;
  potentialMaxM2: number | null;
  sourceLaw: string;
  validationStatus: UrbanParameterValidationStatus;
  geometry?: Feature<Polygon | MultiPolygon>;
  // Fase 9.2.2 — rastreabilidade da regra normativa aplicada (opcionais)
  ruleId?: string | null;
  normativeDecisionStatus?: NormativeEvaluationStatus;
  legalReference?: string | null;
  effectivePeriodLabel?: string | null;
}

export interface ParcelOverlapDiagnostic {
  lotId: string;
  cadastralCode: string | null;
  zonesInvolved: string[];
  overlapAreaM2: number;
}

export interface ParcelRecord {
  lotId: string;
  objectId: string | number | null;
  cadastralCode: string | null;
  officialAreaM2: number | null;
  geometricAreaM2: number;
  neighborhoodId: string | null;
  neighborhoodName: string | null;
  blockId: string | null;
  blockCode: string | null;
  geometry: Feature<Polygon | MultiPolygon>;
  bbox: [number, number, number, number] | null;
  rawProperties: Record<string, unknown>;
}

export interface ParcelCapacityResult {
  lotId: string;
  objectId: string | number | null;
  cadastralCode: string | null;
  officialAreaM2: number | null;
  geometricAreaM2: number;
  effectiveAreaM2: number;
  areaDivergencePct: number | null;
  neighborhoodId: string | null;
  neighborhoodName: string | null;
  crossesNeighborhoodBoundary: boolean;
  blockId: string | null;
  blockCode: string | null;
  zonePortions: ParcelZonePortion[];
  zoneCodesSummary: string;
  hasMultipleZones: boolean;
  hasZoneOverlap: boolean;
  zoneOverlapAreaM2: number;
  uncoveredAreaM2: number;
  uncoveredPct: number;
  hasInvalidGeometry: boolean;
  weightedCaBasic: number | null;
  weightedCaMax: number | null;
  potentialBasicM2: number | null;
  potentialMaxM2: number | null;
  buildingSourceUsed: BuildingSourceType | null;
  buildingCountMatched: number;
  buildingFootprintAreaM2: number | null;
  totalBuiltAreaM2: number | null;
  computableBuiltAreaM2: number | null;
  computableAreaSourceNote: string;
  potentialRemainingM2: number | null;
  utilizationPct: number | null;
  parameterMode: UrbanParameterMode;
  status: UrbanCapacityStatus;
  sourceLawSummary: string;
  hasMissingParams: boolean;
  hasSpecialRestrictions: boolean;
  warnings: string[];
  geometry: Feature<Polygon | MultiPolygon>;
  bbox: [number, number, number, number] | null;
  // Fase 9.2.2 — integração normativa, preparação 3D preliminar e ReAC (opcionais)
  normativeEvaluation?: LotNormativeEvaluation;
  volumetryPreparation?: UrbanVolumetryEnvelopeOutput;
  reacPreparation?: LotReacPreparation;
}

export interface BlockCapacityResult {
  blockId: string;
  blockCode: string;
  neighborhoodName: string | null;
  lotCount: number;
  totalLandAreaM2: number;
  areaByZoneM2: Record<string, number>;
  potentialBasicM2: number | null;
  potentialMaxM2: number | null;
  computableBuiltAreaM2: number | null;
  potentialRemainingM2: number | null;
  weightedCaMax: number | null;
  utilizationPct: number | null;
  validLotsCount: number;
  validLotsPct: number;
  missingParamsLotsCount: number;
  multiZoneLotsCount: number;
  status: UrbanCapacityStatus;
}

export interface NeighborhoodCapacityResult {
  neighborhoodId: string;
  neighborhoodName: string;
  lotCount: number;
  totalLandAreaM2: number;
  areaByZoneM2: Record<string, number>;
  potentialBasicM2: number | null;
  potentialMaxM2: number | null;
  computableBuiltAreaM2: number | null;
  potentialRemainingM2: number | null;
  weightedCaMax: number | null;
  utilizationPct: number | null;
  validLotsCount: number;
  validLotsPct: number;
  missingParamsLotsCount: number;
  multiZoneLotsCount: number;
  status: UrbanCapacityStatus;
  // Integração IBGE 2022 (sem conversão automática em população adicional)
  ibgeEstimatedPopulation2022: number | null;
  ibgeHouseholds2022: number | null;
  ibgeDensityHabKm2: number | null;
  populationPer1000m2PotentialMax: number | null;
  potentialMaxPerResidentM2: number | null;
  phase93DensificationReady: {
    status: 'prepared-not-implemented';
    requiresResidentialShareParam: true;
    requiresAvgUnitAreaParam: true;
    requiresAvgResidentsPerHouseholdParam: true;
  };
}

export interface StudyAreaCapacityResult {
  computedAt: string;
  studyAreaM2: number;
  wholeLotsMode: {
    lotCount: number;
    totalLandAreaM2: number;
    potentialBasicM2: number | null;
    potentialMaxM2: number | null;
    computableBuiltAreaM2: number | null;
    potentialRemainingM2: number | null;
    validLotsPct: number;
    missingParamsLotsCount: number;
    multiZoneLotsCount: number;
    areaByZoneM2: Record<string, number>;
  };
  clippedProportionalMode: {
    lotCount: number;
    clippedLandAreaM2: number;
    potentialBasicM2: number | null;
    potentialMaxM2: number | null;
    computableBuiltAreaM2: number | null;
    potentialRemainingM2: number | null;
  };
  warnings: string[];
}

export interface UrbanCapacityAuditSummary {
  computedAt: string;
  parameterMode: UrbanParameterMode;
  parameterTableLabel: string;
  parameterTableVersion: string;
  buildingSourceActive: BuildingSourceType;
  buildingSourceLabel: string;
  buildingDataRestricted: boolean;
  totalLotsAnalyzed: number;
  validCalculationLotsCount: number;
  missingParamsLotsCount: number;
  multiZoneLotsCount: number;
  lotsCrossingNeighborhoodCount: number;
  lotsWithUncoveredZoningCount: number;
  lotsWithOverlappingZonesCount: number;
  invalidLotGeometriesCount: number;
  invalidZoneGeometriesCount: number;
  lotsWithAreaDivergenceCount: number;
  residualSliversExcludedCount: number;
  lotsWithComputableAreaCount: number;
  lotsWithNegativeRemainingCount: number;
  multiLotBuildingsCount: number;
  sourceConflictsCount: number;
  overlaps: ParcelOverlapDiagnostic[];
  multiLotBuildings: BuildingMultiLotDiagnostic[];
  sourceConflicts: BuildingSourceConflictDiagnostic[];
  warnings: string[];
}

export interface UrbanCapacityAnalysisResult {
  lots: ParcelCapacityResult[];
  blocks: BlockCapacityResult[];
  neighborhoods: NeighborhoodCapacityResult[];
  audit: UrbanCapacityAuditSummary;
  totals: {
    lotCount: number;
    totalLandAreaM2: number;
    areaByZoneM2: Record<string, number>;
    potentialBasicM2: number | null;
    potentialMaxM2: number | null;
    computableBuiltAreaM2: number | null;
    potentialRemainingM2: number | null;
    weightedCaMax: number | null;
  };
}

export interface UrbanCapacityScenario {
  id: string;
  name: string;
  mode: UrbanParameterMode;
  createdAt: string;
  parameterTable: UrbanParameterTable;
  result: UrbanCapacityAnalysisResult;
  scopeLabel: string;
}

export interface UrbanScenarioComparison {
  baseScenarioId: string;
  compareScenarioId: string;
  baseName: string;
  compareName: string;
  diffLandAreaM2: number;
  diffPotentialBasicM2: number | null;
  diffPotentialBasicPct: number | null;
  diffPotentialMaxM2: number | null;
  diffPotentialMaxPct: number | null;
  diffPotentialRemainingM2: number | null;
  diffPotentialRemainingPct: number | null;
  diffMissingParamsLots: number;
}

export interface UrbanCapacityThematicConfig {
  enabled: boolean;
  unit: UrbanCapacityUnit;
  metric: UrbanCapacityMetric;
  classificationMethod: 'equal-interval' | 'quantile' | 'jenks';
  classCount: number;
  paletteId: 'teal' | 'amber-red' | 'indigo' | 'viridis';
  opacity: number;
  zeroColor: string;
  negativeColor: string;
  noDataColor: string;
  notCalculableColor: string;
}

export interface UrbanCapacityClassificationResult {
  unit: UrbanCapacityUnit;
  metric: UrbanCapacityMetric;
  method: 'equal-interval' | 'quantile' | 'jenks';
  unitLabel: string;
  isSimulation: boolean;
  breaks: DemographyClassBreak[];
  zeroCount: number;
  negativeCount: number;
  noDataCount: number;
  notCalculableCount: number;
  validCount: number;
  featureColors: Record<string, string>;
}

export interface UrbanCapacityLoadProgress {
  active: boolean;
  stage: string;
  percent: number;
}

// ===========================================================================
// FASE 9.2.2 — MOTOR DE REGRAS URBANÍSTICAS NORMATIVAS, 3D E REAC
// ===========================================================================

export type NormativeRuleValidationStatus =
  | 'pending-document-validation'
  | 'official-verified'
  | 'requires-normative-validation'
  | 'superseded'
  | 'simulation-hypothetical';

export type NormativeEvaluationStatus =
  | 'calculated'
  | 'requires-normative-validation'
  | 'missing-params'
  | 'conflict'
  | 'not-effective';

export type NormativeValidityCheck =
  | 'effective'
  | 'unconfirmed'
  | 'future'
  | 'expired';

export interface NormativeDocumentCatalogItem {
  id: string;
  title: string;
  shortReference: string;
  category: 'lei-principal' | 'anexo' | 'decreto-reac' | 'alteracao-posterior';
  publicationYear: number | null;
  officialScope: string;
  effectiveness2026Status: 'verify-before-use' | 'pending-verification';
  notes: string;
}

export interface NormativeRuleSetbacks {
  frontal?: string | number | null;
  lateral?: string | number | null;
  fundos?: string | number | null;
  rawText?: string | null;
  /** Somente true quando a regra urbanística exigir explicitamente a tabela do Anexo 15. */
  requiresAnnex15?: boolean;
  /** Somente true quando a regra permitir escalonamento vertical dos afastamentos. */
  allowsVerticalStepping?: boolean;
  /** Referência específica ao Anexo 15 / nota explicativa quando aplicável. */
  annex15Reference?: string | null;
}

export interface NormativeRuleSpatialConditions {
  territorialScope?: string | null;
  zeiu?: string | null;
  environmentalRestrictions?: string | null;
  heritageRestrictions?: string | null;
  specialConditions?: string | null;
}

export interface NormativeRuleException {
  id: string;
  description: string;
  legalBasis?: string | null;
  requiresManualReview: boolean;
  /** Somente true quando houver fundamento jurídico explícito de revogação da regra geral. */
  explicitlySupersedesGeneralRule?: boolean;
}

export interface NormativeRule {
  idRegra: string;
  zona: string;
  nomeZona?: string | null;
  categoriaUso: string | null;
  areaLoteMin: number | null;
  areaLoteMax: number | null;
  hierarquiaViaria: string | null;
  condicoesEspaciais: NormativeRuleSpatialConditions;
  caBasico: number | null;
  caMaximo: number | null;
  taxaOcupacao: number | null;
  taxaPermeabilidade: number | null;
  gabaritoMax: string | number | null;
  alturaMax: number | null;
  afastamentos: NormativeRuleSetbacks;
  excecoes: NormativeRuleException[];
  referenciaLegal: string | null;
  artigo: string | null;
  anexo: string | null;
  tabela?: string | null;
  dataInicioVigencia: string | null;
  dataFimVigencia: string | null;
  statusValidacao: NormativeRuleValidationStatus;
  observacoes: string | null;
  /** Origem simplificada (ex.: importação legada CSV/JSON) — nunca presumir como norma completa. */
  isSimplifiedLegacyImport?: boolean;
  /** Precedência explícita somente quando fundamentada em texto legal verificado. */
  explicitPrecedenceRank?: number | null;
  precedenceLegalBasis?: string | null;
  /** Marca se a regra é geral ou especial para checagem anti-revogação implícita. */
  ruleNature?: 'general' | 'special';
}

export interface NormativeRulesMatrix {
  schemaVersion: string;
  matrixId: string;
  label: string;
  version: string;
  mode: UrbanParameterMode;
  sourceDescription: string;
  referenceDocumentIds: string[];
  loadedAt: string;
  isActivatedInNormativeMode: boolean;
  rules: NormativeRule[];
  warnings: string[];
  documentaryDivergences?: DocumentaryDivergenceRecord[];
}

export interface NormativeRuleContextInput {
  lotId: string;
  zoneCode: string;
  lotAreaM2: number;
  useCategory?: string | null;
  roadHierarchy?: string | null;
  zeiu?: string | null;
  hasEnvironmentalRestriction?: boolean | null;
  hasHeritageRestriction?: boolean | null;
  territorialScope?: string | null;
  referenceDate?: string | null;
}

export interface NormativeRuleConditionEvaluation {
  ruleId: string;
  applicable: boolean;
  validityCheck: NormativeValidityCheck;
  satisfiedConditions: string[];
  unsatisfiedConditions: string[];
  unverifiedConditions: string[];
  triggeredExceptions: string[];
  conflictNotes: string[];
}

export interface NormativePortionEvaluation {
  zoneCode: string;
  intersectionAreaM2: number;
  percentOfLot: number;
  status: NormativeEvaluationStatus;
  decisionLabel: string;
  candidateRuleIds: string[];
  applicableRuleIds: string[];
  selectedRuleId: string | null;
  appliedRule: NormativeRule | null;
  caBasico: number | null;
  caMaximo: number | null;
  taxaOcupacao: number | null;
  taxaPermeabilidade: number | null;
  gabaritoMax: string | number | null;
  alturaMax: number | null;
  afastamentos: NormativeRuleSetbacks;
  potentialBasicM2: number | null;
  potentialMaxM2: number | null;
  satisfiedConditions: string[];
  unverifiedConditions: string[];
  exceptions: string[];
  conflicts: string[];
  pendingItems: string[];
  legalSourceSummary: string;
  effectivePeriodLabel: string;
  decisionTrace: string[];
  // Fase 9.2.3 — Anexo 15 condicional
  annex15Required?: boolean;
  allowsVerticalStepping?: boolean;
  annex15Lookup?: Annex15LookupResult | null;
}

export interface LotNormativeEvaluation {
  lotId: string;
  evaluatedAt: string;
  matrixVersion: string;
  parameterMode: UrbanParameterMode;
  useCategoryConsidered: string | null;
  roadHierarchyConsidered: string | null;
  referenceDateConsidered: string | null;
  overallStatus: NormativeEvaluationStatus;
  overallDecisionLabel: string;
  portions: NormativePortionEvaluation[];
  appliedParametersSummary: {
    weightedCaBasic: number | null;
    weightedCaMax: number | null;
    taxaOcupacaoValues: number[];
    taxaPermeabilidadeValues: number[];
    gabaritoValues: Array<string | number>;
    alturaMaxValues: number[];
    afastamentosList: NormativeRuleSetbacks[];
  };
  satisfiedConditions: string[];
  unverifiedConditions: string[];
  exceptions: string[];
  conflicts: string[];
  pendingItems: string[];
  legalSources: string[];
  decisionReport: string[];
  // Fase 9.2.3 — Altura considerada, Anexo 15 e escalonamento vertical
  consideredHeightM?: number | null;
  annex15TableVersion?: string | null;
  annex15Lookup?: Annex15LookupResult | null;
  verticalSteppingTiers?: VerticalSteppingTier[];
}

export type NormativeAuditIssueSeverity = 'error' | 'warning' | 'info';

export interface NormativeAuditIssue {
  id: string;
  severity: NormativeAuditIssueSeverity;
  kind:
    | 'duplicate-id'
    | 'duplicate-signature'
    | 'conflict'
    | 'coverage-gap'
    | 'missing-legal-ref'
    | 'unconfirmed-validity'
    | 'invalid-range'
    | 'simplified-legacy-import'
    | 'missing-params';
  zoneCode: string | null;
  ruleIds: string[];
  message: string;
}

export interface NormativeMatrixAuditReport {
  auditedAt: string;
  matrixVersion: string;
  totalRules: number;
  verifiedRulesCount: number;
  pendingValidationRulesCount: number;
  requiresValidationRulesCount: number;
  supersededRulesCount: number;
  simulationRulesCount: number;
  simplifiedLegacyRulesCount: number;
  zonesExpectedCount: number;
  zonesCoveredCount: number;
  zonesWithMultipleRulesCount: number;
  missingZones: string[];
  duplicateIdsCount: number;
  duplicateSignaturesCount: number;
  conflictsCount: number;
  unconfirmedValidityCount: number;
  issues: NormativeAuditIssue[];
  warnings: string[];
}

export interface NormativeMatrixComparison {
  baseVersion: string;
  nextVersion: string;
  addedRuleIds: string[];
  removedRuleIds: string[];
  modifiedRuleIds: string[];
  coverageDeltaZones: number;
  conflictsDelta: number;
}

export interface PendingNormativeMatrixReview {
  sourceFileName: string;
  importedAt: string;
  matrix: NormativeRulesMatrix;
  audit: NormativeMatrixAuditReport;
  comparisonWithActive: NormativeMatrixComparison;
  hasLegacySimplifiedEntries: boolean;
}

// --- Integração preparatória com Simulação 3D (estudo preliminar) ---

export interface UrbanVolumetryEnvelopeOutput {
  lotId: string;
  status: 'preliminary-study-only' | 'insufficient-geometric-params' | 'incomplete-envelope';
  legalDisclaimer: string;
  canRepresentLegallyPermittedVolume: false;
  landAreaM2: number;
  potentialMaxTheoreticalM2: number | null;
  taxaOcupacaoPct: number | null;
  maxFootprintByToM2: number | null;
  taxaPermeabilidadePct: number | null;
  minPermeableAreaM2: number | null;
  gabaritoMax: string | number | null;
  alturaMaxM: number | null;
  afastamentos: NormativeRuleSetbacks;
  missingGeometricConstraints: string[];
  ruleIdsReferenced: string[];
  // Fase 9.2.3 — Preparação enriquecida para envelope edificável e escalonamento vertical
  consideredHeightM?: number | null;
  lotGeometryRef?: string | null;
  zonePortionBoundsSummary?: Array<{
    zoneCode: string;
    areaM2: number;
    percentOfLot: number;
    requiresAnnex15: boolean;
  }>;
  annex15Applied?: boolean;
  annex15Setbacks?: Annex15LookupResult | null;
  verticalSteppingPermitted?: boolean;
  verticalSteppingTiers?: VerticalSteppingTier[];
  envelopeCompleteForPreliminaryStudy?: boolean;
}

// --- Integração preparatória com Programa ReAC (Decreto nº 27.034/2026) ---

export type ReacOperationStatus =
  | 'draft-preparatory'
  | 'pending-eligibility-verification'
  | 'pending-municipal-analysis'
  | 'not-eligible'
  | 'not-implemented';

export interface ReacEligibilityCondition {
  id: string;
  description: string;
  legalReference: string;
  verified: boolean | null;
  note: string | null;
}

export interface ReacCertificateRecord {
  certificateId: string;
  status: 'preparatory-not-issued';
  issuedBy: null;
  issuedAt: null;
  transferredPotentialM2: number | null;
  legalReferences: string[];
  note: string;
}

export interface ReacTransferOperation {
  operationId: string;
  cedingLotId: string;
  receivingLotId: string;
  transferablePotentialM2: number | null;
  receivedPotentialM2: number | null;
  status: ReacOperationStatus;
  legalReferences: string[];
  eligibilityConditions: ReacEligibilityCondition[];
  certificate: ReacCertificateRecord | null;
  nonBindingDisclaimer: string;
}

export interface LotReacPreparation {
  lotId: string;
  roleCandidate: 'undetermined' | 'ceding-candidate' | 'receiving-candidate';
  ordinaryPotentialMaxM2: number | null;
  ordinaryPotentialRemainingM2: number | null;
  transferablePotentialM2: number | null;
  receivedPotentialM2: number | null;
  zeiu1CoefficientAutoApplied: false;
  status: ReacOperationStatus;
  legalReferences: string[];
  eligibilityConditions: ReacEligibilityCondition[];
  certificatePlaceholder: ReacCertificateRecord | null;
  nonBindingDisclaimer: string;
}

// ============================================================
// FASE 9.2.3 — ANEXO 15 (AFASTAMENTOS POR ALTURA) E DIVERGÊNCIAS
// ============================================================

export type Annex15Over90mPolicy = 'requires-validation' | 'ceil' | 'floor';

export interface DocumentaryDivergenceRecord {
  id: string;
  documentRef: string;
  field: string;
  jsonValue: string | null;
  pdfValue: string | null;
  severity: 'error' | 'warning' | 'info';
  status: 'open' | 'verified' | 'resolved';
  notes: string;
}

export interface Annex15SetbackBand {
  id: string;
  label?: string | null;
  /** Limite inferior exclusivo por padrão (h > minHeightExclusiveM), exceto se minHeightInclusive=true. */
  minHeightExclusiveM: number | null;
  minHeightInclusive?: boolean;
  /** Limite superior inclusivo (h <= maxHeightInclusiveM). */
  maxHeightInclusiveM: number | null;
  lateralSetbackM: number | null;
  rearSetbackM: number | null;
  sourceDocument?: string | null;
  sourceTable?: string | null;
  validationStatus: NormativeRuleValidationStatus;
  notes?: string | null;
}

export interface Annex15Over90mRuleConfig {
  enabled: boolean;
  thresholdHeightM: number;
  stepHeightM: number;
  incrementSetbackM: number;
  baseLateralSetbackAtThresholdM: number | null;
  baseRearSetbackAtThresholdM: number | null;
  /** Política explícita e configurável para intervalos incompletos acima de 90 m. */
  incompleteIntervalPolicy: Annex15Over90mPolicy;
  legalReference?: string | null;
  notes?: string | null;
}

export interface Annex15SetbackTable {
  schemaVersion: string;
  tableId: string;
  label: string;
  version: string;
  mode: UrbanParameterMode;
  sourceDocument: string;
  sourceTable: string | null;
  dataInicioVigencia: string | null;
  dataFimVigencia: string | null;
  validationStatus: NormativeRuleValidationStatus;
  isActivatedInNormativeMode: boolean;
  loadedAt: string;
  bands: Annex15SetbackBand[];
  over90mRule: Annex15Over90mRuleConfig;
  divergences: DocumentaryDivergenceRecord[];
  warnings: string[];
}

export interface Annex15LookupResult {
  status:
    | 'resolved'
    | 'requires-normative-validation'
    | 'not-applicable'
    | 'missing-height'
    | 'missing-table-data';
  decisionLabel: string;
  heightM: number | null;
  matchedBandId: string | null;
  matchedBandLabel: string | null;
  lateralSetbackM: number | null;
  rearSetbackM: number | null;
  usedOver90mFormula: boolean;
  over90mDetails?: {
    excessHeightM: number;
    fullSteps: number;
    remainderM: number;
    appliedSteps: number;
    incrementM: number;
    policyUsed: Annex15Over90mPolicy;
  } | null;
  sourceReference: string;
  reason: string;
  warnings: string[];
}

export interface VerticalSteppingTier {
  tierIndex: number;
  heightFromM: number;
  heightToM: number;
  lateralSetbackM: number | null;
  rearSetbackM: number | null;
  frontalSetbackM: number | string | null;
  matchedBandId: string | null;
  status: 'resolved' | 'requires-normative-validation' | 'missing-table-data';
  usedOver90mFormula: boolean;
  notes: string | null;
}

export interface Annex15AuditIssue {
  id: string;
  severity: NormativeAuditIssueSeverity;
  kind:
    | 'empty-table'
    | 'inverted-range'
    | 'overlapping-band'
    | 'coverage-gap'
    | 'missing-setback'
    | 'negative-setback'
    | 'unconfirmed-validity'
    | 'over90m-incomplete-config'
    | 'open-divergence';
  bandIds: string[];
  message: string;
}

export interface Annex15AuditReport {
  auditedAt: string;
  tableVersion: string;
  totalBands: number;
  verifiedBandsCount: number;
  pendingBandsCount: number;
  overlappingPairsCount: number;
  gapsCount: number;
  missingSetbacksCount: number;
  openDivergencesCount: number;
  over90mConfigured: boolean;
  issues: Annex15AuditIssue[];
  warnings: string[];
}

export interface Annex15TableComparison {
  baseVersion: string;
  nextVersion: string;
  addedBandIds: string[];
  removedBandIds: string[];
  modifiedBandIds: string[];
  policyChanged: boolean;
  divergencesDelta: number;
}

export interface PendingAnnex15TableReview {
  sourceFileName: string;
  importedAt: string;
  table: Annex15SetbackTable;
  audit: Annex15AuditReport;
  comparisonWithActive: Annex15TableComparison;
}

// --- Fase 9.2.4: Consolidação preliminar dos índices do Anexo 9 (Tabelas 01 e 02) ---

export type Annex9CellKind =
  | 'numeric'
  | 'na'
  | 'annex-ref'
  | 'exempt'
  | 'conditional-text'
  | 'null';

export interface Annex9CellValue {
  kind: Annex9CellKind;
  rawValue: string | number | null;
  /** Preenchido apenas para células estritamente numéricas (nunca converte NA em 0). */
  numericValue: number | null;
  /** Ex.: "ANEXO 10", "ANEXO 11", "ANEXO 12" quando kind === 'annex-ref'. */
  annexRef: string | null;
  /** Altura de isenção extraída apenas para referência documental (ex.: 5.60 ou 8.40). */
  exemptUpToHeightM: number | null;
  /** Referências de observações detectadas na célula (ex.: ["12"], ["5"]). */
  noteRefs: string[];
  /** Falso para texto condicional, remissões a anexo, NA e null — impede uso como parâmetro universal. */
  isUniversalParameter: boolean;
}

export interface Annex9Table01Record {
  zona: string;
  caMinimo: Annex9CellValue;
  caResidencialR1R2R3: Annex9CellValue;
  caMistoR4: Annex9CellValue;
  caHotelAparthotel: Annex9CellValue;
  caNaoResidencial: Annex9CellValue;
  taxaOcupacaoMaximaPct: Annex9CellValue;
  taxaPermeabilidadeMinimaPct: Annex9CellValue;
  afastamentoFrontal: Annex9CellValue;
  afastamentoLateralFundos: Annex9CellValue;
  testadaMinimaM: Annex9CellValue;
  areaMinimaParcelamentoM2: Annex9CellValue;
  referenciasObservacoes: string[];
  remissoesECondicoes: string | null;
  annexRefs: string[];
  fonte: string;
  status: string;
  ativarModoNormativo: false;
  hasCriticalConditionalAlert: boolean;
}

export interface Annex9Table01Dataset {
  sourceFileName: string;
  documento: string;
  tabela: string;
  folha: string;
  fontePdf: string | null;
  totalZonasInformado: number | null;
  validacao: string | null;
  legenda: Record<string, string>;
  alertas: string[];
  ativarModoNormativo: false;
  records: Annex9Table01Record[];
}

export interface Annex9Table02Rule {
  zona: string;
  faixaLote: string;
  areaMinExclusivaM2: number | null;
  areaMaxInclusivaM2: number | null;
  caR1R2R3: Annex9CellValue;
  caMistoR4: Annex9CellValue;
  caNaoResidencial: Annex9CellValue;
  taxaOcupacaoPct: Annex9CellValue;
  taxaPermeabilidadePct: Annex9CellValue;
  fonte: string;
  status: string;
  ativarModoNormativo: false;
}

export interface Annex9Table02Dataset {
  sourceFileName: string;
  tipo: string;
  fonte: string;
  observacoes: string[];
  ativarModoNormativo: false;
  rules: Annex9Table02Rule[];
}

export type Annex9ZoneCoverageStatus =
  | 'complete'
  | 'conditional'
  | 'partial'
  | 'unavailable';

export interface Annex9IndicesIncompatibility {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  zona: string | null;
  field: string | null;
  sourceTable: 'tabela01' | 'tabela02' | 'matrix-link';
  description: string;
}

export interface Annex9ZoneCoverageEntry {
  zona: string;
  coverageStatus: Annex9ZoneCoverageStatus;
  sourceTables: Array<'tabela01' | 'tabela02'>;
  matchedMatrixRuleIds: string[];
  preservedSpecialRuleIds: string[];
  numericParametersCount: number;
  naParametersCount: number;
  nullParametersCount: number;
  annexRefParametersCount: number;
  exemptParametersCount: number;
  conditionalTextParametersCount: number;
  annexRefs: string[];
  noteRefs: string[];
  reasons: string[];
  validityPending: true;
}

export interface Annex9IndicesParameterCounts {
  numeric: number;
  na: number;
  annexRef: number;
  exempt: number;
  conditionalText: number;
  null: number;
  total: number;
}

export interface Annex9IndicesConsolidationPackage {
  schemaVersion: 'geovix-anexo9-indices-review-v1';
  loadedAt: string;
  isActivatedInNormativeMode: false;
  validityWarning: string;
  nonHomologationNotice: string;
  table01: Annex9Table01Dataset | null;
  table02: Annex9Table02Dataset | null;
  totalRecordsProcessed: number;
  uniqueZonesCovered: number;
  matrixTotalZones: number;
  zonesNotInMatrix: string[];
  preservedSpecialRuleIds: string[];
  parameterCounts: Annex9IndicesParameterCounts;
  coverageSummary: {
    complete: number;
    conditional: number;
    partial: number;
    unavailable: number;
  };
  coverageEntries: Annex9ZoneCoverageEntry[];
  incompatibilities: Annex9IndicesIncompatibility[];
  alerts: string[];
}

// --- Fase 9.2.5: Auditoria normativa e preparação dos cálculos por lote ---

export type NormativeLotUseScenario =
  | 'residencial-r1-r2-r3'
  | 'misto-r4'
  | 'hotel-aparthotel'
  | 'nao-residencial';

export type LotSimulationCalcStatus =
  | 'calculavel'
  | 'condicionado'
  | 'incompleto'
  | 'indisponivel';

export interface NormativeTranscriptionLinkDiagnostic {
  recordId: string;
  sourceTable: 'tabela01' | 'tabela02';
  zona: string;
  faixaLote: string | null;
  matchedMatrixRuleIds: string[];
  preservedSpecialRuleIds: string[];
  relationStatus:
    | 'linked-base'
    | 'linked-with-special'
    | 'partial-missing-fields'
    | 'unmatched';
  notes: string[];
  validityPending: true;
}

export interface NormativeMatrixLinkAudit {
  generatedAt: string;
  isActivatedInNormativeMode: false;
  totalTranscriptionRecords: number;
  totalMatrixRules: number;
  linkedRecordsCount: number;
  unmatchedRecordsCount: number;
  preservedSpecialRuleIds: string[];
  conflicts: string[];
  duplicates: string[];
  gaps: string[];
  unresolvedPrecedence: string[];
  entries: NormativeTranscriptionLinkDiagnostic[];
}

export interface NormativeCalcCoverageZoneItem {
  zona: string;
  calcStatus: LotSimulationCalcStatus;
  sourceTables: Array<'tabela01' | 'tabela02'>;
  hasCaByUse: boolean;
  hasTo: boolean;
  hasTp: boolean;
  hasSetbacks: boolean;
  preservedSpecialRuleIds: string[];
  reasons: string[];
}

export interface NormativeCalculationParameterCoverage {
  totalZones: number;
  summary: Record<LotSimulationCalcStatus, number>;
  zones: NormativeCalcCoverageZoneItem[];
  validityPendingNotice: string;
}

export interface LotZonePortionInput {
  zoneCode: string;
  effectiveAreaM2: number;
  sharePct?: number;
}

export interface LotPreliminaryZoneTrace {
  zoneCode: string;
  effectiveAreaM2: number;
  sharePct: number;
  sourceTable: 'tabela01' | 'tabela02' | 'unavailable';
  selectedRuleOrFaixa: string;
  useCategory: NormativeLotUseScenario | null;
  caApplied: number | null;
  caRawStatus: string;
  toPctApplied: number | null;
  toRawStatus: string;
  tpPctApplied: number | null;
  tpRawStatus: string;
  estimatedComputableMaxM2: number | null;
  estimatedMaxProjectionM2: number | null;
  estimatedMinPermeableM2: number | null;
  sourceDocument: string;
  specificConditions: string[];
  validityPending: true;
  calculationMethod: string;
  unappliedReasons: string[];
  preservedSpecialRuleIds: string[];
  status: LotSimulationCalcStatus;
}

export interface LotPreliminarySimulationResult {
  lotId: string;
  cadastralCode: string | null;
  analysisMode: 'technical-simulation';
  normativeValidationStatus: 'not-validated';
  totalLotAreaM2: number;
  useScenario: NormativeLotUseScenario | null;
  useRequiredMissing: boolean;
  hasMultipleZones: boolean;
  proportionalityStatus:
    | 'single-zone'
    | 'conditional-requires-legal-review'
    | 'not-authorized-missing-or-conflicting';
  proportionalityNotice: string;
  zoneTraces: LotPreliminaryZoneTrace[];
  applicableCoefficientsSummary: string;
  estimatedMaxComputableAreaM2: number | null;
  estimatedMaxProjectionM2: number | null;
  estimatedMinPermeableAreaM2: number | null;
  residualPotentialStatus: 'unavailable-no-validated-computable-area';
  residualPotentialM2: null;
  calculationStatus: LotSimulationCalcStatus;
  pendingDocumentaryRestrictions: string[];
  validityWarning: string;
  methodologySummary: string;
}

// ============================================================================
// FASE 9.2.6 — SIMULAÇÃO URBANÍSTICA E ENVELOPES EDIFICÁVEIS 3D
// ============================================================================

export type EnvelopeParamProvenance =
  | 'documented'
  | 'manual-hypothetical'
  | 'default-assumption'
  | 'unavailable';

export type EnvelopeFrontMode =
  | 'unidentified'
  | 'manual-edge'
  | 'assumed-hypothesis';

export type EnvelopeLimitingConstraintKind =
  | 'ca'
  | 'to'
  | 'tp'
  | 'height-gabarito'
  | 'setbacks'
  | 'multi-zone'
  | 'none';

export interface EnvelopeParamValue<T> {
  value: T;
  provenance: EnvelopeParamProvenance;
  sourceRef?: string | null;
  note?: string | null;
}

export interface BuildableEnvelopeEdgeInfo {
  index: number;
  startWgs84: [number, number];
  endWgs84: [number, number];
  midpointWgs84: [number, number];
  lengthM: number;
  azimuthDeg: number;
  cardinalLabel: string;
  isSelectedFront: boolean;
}

export interface BuildableEnvelopeParams {
  useCategory: string;
  buildingHeightM: EnvelopeParamValue<number>;
  estimatedFloors: EnvelopeParamValue<number>;
  avgFloorHeightM: EnvelopeParamValue<number>;
  frontalSetbackM: EnvelopeParamValue<number>;
  lateralSetbackM: EnvelopeParamValue<number>;
  rearSetbackM: EnvelopeParamValue<number>;
  occupancyRatePct: EnvelopeParamValue<number | null>;
  permeabilityRatePct: EnvelopeParamValue<number | null>;
  caMax: EnvelopeParamValue<number | null>;
  maxGabaritoHeightM: EnvelopeParamValue<number | null>;
  enableVerticalStepping: boolean;
  applyAnnex15Setbacks: boolean;
  over90mPolicy: Annex15Over90mPolicy;
  frontMode: EnvelopeFrontMode;
  frontEdgeIndices: number[];
  separateMultiZoneEnvelopes: boolean;
  groundElevationM: number;
  opacity: number;
  /** Modo de geometria ativa exibida no mapa 3D e exportada em GLB. Padrão: 'adjusted-to-tp' quando TO/TP restringe o envelope bruto. */
  activeGeometryMode?: BuildableEnvelopeGeometryMode;
  /** Classificações explícitas das divisas cadastrais para auditoria de afastamentos (Fase 9.2.7.3). */
  boundaryClassifications?: SetbackAuditEdgeClassificationMap;
}

export type BuildableEnvelopeGeometryMode = 'adjusted-to-tp' | 'raw-setbacks';

export interface BuildableEnvelopePermeabilityAudit {
  minPermeableRatePct: number | null;
  minPermeableAreaByTpM2: number | null;
  freeAreaAfterRawSetbacksM2: number;
  freeAreaAfterRawSetbacksPct: number;
  freeAreaAfterAdjustedFootprintM2: number;
  freeAreaAfterAdjustedFootprintPct: number;
  /** Nunca assume automaticamente que toda área livre é permeável (pode haver piso/subsolo). */
  permeableAreaValidated: false;
  rawFreeMeetsTpThreshold: boolean | null;
  adjustedFreeMeetsTpThreshold: boolean | null;
  status:
    | 'unavailable'
    | 'insufficient-raw-needs-adjustment-and-surface-check'
    | 'free-area-sufficient-unverified-surface';
  note: string;
}

export interface BuildableEnvelopeAdjustedSummary {
  maxFootprintByToM2: number | null;
  maxFootprintByTpM2: number | null;
  effectiveMaxFootprintM2: number;
  effectiveMaxFootprintPct: number;
  rawFootprintExceedsTo: boolean;
  rawFootprintExceedsTp: boolean;
  isAdjusted: boolean;
  adjustedFootprintAreaM2: number;
  adjustedFootprintPct: number;
  adjustedFreeUnbuiltAreaM2: number;
  adjustedFreeUnbuiltAreaPct: number;
  adjustedGrossFloorAreaM2: number;
  adjustedGeometricVolumeM3: number;
  uniquenessStatus: 'unique-matches-setbacks' | 'non-unique-schematic-cut' | 'zero-envelope';
  methodLabel: string;
  methodNote: string;
}

export interface BuildableEnvelopeTierResult {
  tierIndex: number;
  zoneCode: string;
  zoneColor: string;
  heightFromM: number;
  heightToM: number;
  tierHeightM: number;
  frontalSetbackM: number;
  lateralSetbackM: number;
  rearSetbackM: number;
  setbackSource: 'manual-hypothetical' | 'annex15-band' | 'annex15-over90m' | 'documented';
  validationStatus:
    | 'simulation-technical'
    | 'requires-normative-validation'
    | 'missing-table-data';
  footprintAreaM2: number;
  geometricVolumeM3: number;
  footprintWgs84: Feature<Polygon | MultiPolygon> | null;
  footprintLocalMeters: [number, number][][];
  /** Geometria ajustada à TO/TP quando a projeção bruta excede o limite (recorte esquemático não único). */
  adjustedFootprintAreaM2?: number;
  adjustedGeometricVolumeM3?: number;
  adjustedFootprintWgs84?: Feature<Polygon | MultiPolygon> | null;
  adjustedFootprintLocalMeters?: [number, number][][];
  notes: string;
}

export interface BuildableEnvelopeConstraintCheck {
  kind: EnvelopeLimitingConstraintKind;
  label: string;
  status: 'ok' | 'limiting' | 'exceeded' | 'unavailable' | 'pending-validation';
  limitValue: string;
  simulatedValue: string;
  detail: string;
}

export interface BuildableEnvelopeZoneResult {
  zoneCode: string;
  zoneColor: string;
  landAreaM2: number;
  percentOfLot: number;
  footprintAreaM2: number;
  geometricVolumeM3: number;
  maxComputableAreaByCaM2: number | null;
  estimatedComputableAreaByEnvelopeM2: number | null;
  maxProjectionByToM2: number | null;
  minPermeableAreaByTpM2: number | null;
  availableUnbuiltAreaM2: number;
  tiers: BuildableEnvelopeTierResult[];
  setbacksExceedLot: boolean;
  warnings: string[];
}

export interface BuildableEnvelopeGeometryDiagnostics {
  isValid: boolean;
  isIrregular: boolean;
  isNarrow: boolean;
  isCornerCandidate: boolean;
  isMultiZone: boolean;
  minWidthApproxM: number;
  boundingWidthM: number;
  boundingDepthM: number;
  issues: string[];
}

export interface BuildableEnvelopeMapGeoJson {
  envelopes: FeatureCollection<Polygon | MultiPolygon>;
  /** Envelope geométrico bruto após afastamentos (sempre preservado separadamente para auditoria). */
  rawSetbackEnvelopes?: FeatureCollection<Polygon | MultiPolygon>;
  /** Implantação esquemática compatível com TO/TP quando houver restrição. */
  adjustedEnvelopes?: FeatureCollection<Polygon | MultiPolygon>;
  lotBoundary: FeatureCollection<Polygon | MultiPolygon>;
  zoneBoundaries: FeatureCollection<Polygon | MultiPolygon>;
  edges: FeatureCollection<LineString>;
}

export interface BuildableEnvelopeResult {
  lotId: string;
  cadastralCode: string | null;
  crsProjected: 'EPSG:31984';
  crsDisplay: 'EPSG:4326';
  originUtm: {east: number; north: number; zone: string};
  originWgs84: [number, number];
  labelDisclaimer: 'Simulação Técnica — Não representa aprovação urbanística';
  normativeValidationStatus: 'not-validated';
  frontMode: EnvelopeFrontMode;
  frontEdgeIndices: number[];
  edges: BuildableEnvelopeEdgeInfo[];
  geometryDiagnostics: BuildableEnvelopeGeometryDiagnostics;
  terrainAreaM2: number;
  /** Área da projeção geométrica bruta após afastamentos (antes de TO/TP). */
  estimatedFootprintAreaM2: number;
  /** Percentual da projeção bruta após afastamentos sobre a área do terreno. */
  rawFootprintPct: number;
  /** Área livre bruta após afastamentos (antes de TO/TP). */
  rawFreeAreaM2: number;
  rawFreeAreaPct: number;
  /** Soma bruta teórica das lajes (projeção × pavimentos) — NÃO validada como área computável legal. */
  rawGrossFloorAreaM2: number;
  /** Área computável hipotética (limitada pelo CA quando informado; null se CA ausente — nunca multiplica bruto sem ressalva). */
  estimatedComputableAreaM2: number | null;
  computableAreaStatus: 'capped-by-ca-preliminary' | 'no-ca-not-validated' | 'zero-envelope';
  computableAreaNote: string;
  maxComputableAreaByCaM2: number | null;
  simulatedHeightM: number;
  avgFloorHeightM: number;
  estimatedFloors: number;
  /** Volume geométrico bruto após afastamentos (m³). */
  geometricEnvelopeVolumeM3: number;
  /** Modo de geometria ativa exibida em mapGeoJson.envelopes e exportada em GLB. */
  activeGeometryMode: BuildableEnvelopeGeometryMode;
  /** Implantação ajustada à TO/TP separada do envelope bruto. */
  adjustedEnvelope: BuildableEnvelopeAdjustedSummary;
  /** Auditoria explícita de área livre vs área permeável mínima (TP). */
  permeabilityAudit: BuildableEnvelopePermeabilityAudit;
  residualPotentialStatus: 'unavailable-no-validated-computable-area';
  residualPotentialM2: null;
  limitingConstraint: EnvelopeLimitingConstraintKind;
  limitingConstraintLabel: string;
  constraintChecks: BuildableEnvelopeConstraintCheck[];
  zoneResults: BuildableEnvelopeZoneResult[];
  tiers: BuildableEnvelopeTierResult[];
  setbacksExceedLot: boolean;
  pendingNormativeItems: string[];
  warnings: string[];
  mapGeoJson: BuildableEnvelopeMapGeoJson;
  computedAt: string;
}

export interface BuildableEnvelopeScenario {
  id: string;
  name: string;
  createdAt: string;
  lotId: string;
  cadastralCode: string | null;
  params: BuildableEnvelopeParams;
  result: BuildableEnvelopeResult;
}

// ============================================================================
// FASE 9.2.7.3 — AUDITORIA GEOMÉTRICA DOS AFASTAMENTOS E TESTADAS (EPSG:31984)
// ============================================================================

export type LotBoundaryCategory = 'frontal' | 'lateral' | 'rear' | 'unclassified';

export type SetbackComplianceStatus =
  | 'compliant'
  | 'non-compliant'
  | 'pending-classification';

export type SetbackAuditEdgeClassificationMap = Record<number, LotBoundaryCategory>;

export interface SetbackAuditEdgeResult {
  edgeIndex: number;
  edgeId: string;
  ringType: 'exterior' | 'hole';
  startWgs84: [number, number];
  endWgs84: [number, number];
  midpointWgs84: [number, number];
  lengthM: number;
  azimuthDeg: number;
  cardinalLabel: string;
  category: LotBoundaryCategory;
  categorySource:
    | 'manual-classification'
    | 'front-selection'
    | 'assumed-hypothesis'
    | 'unclassified';
  requiredSetbackM: number | null;
  measuredMinDistanceM: number;
  /** Diferença (distância medida - afastamento exigido). Negativo indica conflito. */
  deltaM: number | null;
  status: SetbackComplianceStatus;
  /** Verdadeiro quando a implantação toca ou ultrapassa a divisa (distância <= tolerância). */
  isTouchingOrOutside: boolean;
  closestBoundaryPointWgs84: [number, number];
  closestFootprintPointWgs84: [number, number];
  closestBoundaryPointUtm: [number, number];
  closestFootprintPointUtm: [number, number];
  notes: string;
}

export interface SetbackAuditSummary {
  totalEdges: number;
  verifiedCount: number;
  compliantCount: number;
  nonCompliantCount: number;
  pendingClassificationCount: number;
  touchingCount: number;
  minMeasuredDistanceM: number | null;
  minMeasuredEdgeId: string | null;
  worstDeficitM: number | null;
  worstDeficitEdgeId: string | null;
}

export interface SetbackAuditMapGeoJson {
  boundaries: FeatureCollection<LineString>;
  measurementLines: FeatureCollection<LineString>;
  labelPoints: FeatureCollection<Point>;
}

export interface SetbackAuditResult {
  lotId: string;
  cadastralCode: string | null;
  crs: 'EPSG:31984';
  displayCrs: 'EPSG:4326';
  geometryMode: BuildableEnvelopeGeometryMode;
  geometryModeLabel: string;
  toleranceM: number;
  methodLabel: string;
  methodNote: string;
  hasMultipleFronts: boolean;
  isCornerLike: boolean;
  frontSelectionMismatchWithAudit: boolean;
  footprintPartCount: number;
  hasFootprint: boolean;
  parametersUsed: {
    frontalSetbackM: number;
    lateralSetbackM: number;
    rearSetbackM: number;
    frontalProvenance: EnvelopeParamProvenance;
    lateralProvenance: EnvelopeParamProvenance;
    rearProvenance: EnvelopeParamProvenance;
    toPct: number | null;
    tpPct: number | null;
    heightM: number;
  };
  disclaimer: string;
  normativeValidationStatus: 'not-validated';
  legalNote: string;
  edges: SetbackAuditEdgeResult[];
  summary: SetbackAuditSummary;
  warnings: string[];
  mapGeoJson: SetbackAuditMapGeoJson;
  computedAt: string;
}

export type SetbackAuditLabelMode = 'hidden' | 'selected' | 'conflicts' | 'all';

// ============================================================================
// FASE 9.2.7.4 — INTEGRAÇÃO TOPOGRÁFICA DA VOLUMETRIA 3D (PLATAFORMAS / CORTE E ATERRO)
// ============================================================================

export type PlatformDomainKind =
  | 'adjusted-to-tp'
  | 'raw-setbacks'
  | 'custom-polygon'
  | 'whole-lot';

export type PlatformElevationMode = 'min' | 'mean' | 'max' | 'manual' | 'balanced';

export type PlatformIntegrationMethod = 'exact-cell-polygon' | 'pixel-center-approx';

export interface PlatformGeotechParams {
  bulkingFactor: number | null;
  compactionFactor: number | null;
  lossPct: number | null;
  borrowMaterialM3: number | null;
}

export interface PlatformMassBalanceResult {
  hasGeotechParams: boolean;
  cutInSituM3: number;
  cutBulkedM3: number | null;
  fillCompactedGeomM3: number;
  fillRequiredBankM3: number | null;
  lossM3: number | null;
  usableCutM3: number | null;
  surplusM3: number | null;
  borrowNeededM3: number | null;
  note: string;
}

export interface PlatformCutFillCell {
  col: number;
  row: number;
  centerX: number;
  centerY: number;
  cellWidthM: number;
  cellHeightM: number;
  /** Área de contribuição efetiva da célula dentro do domínio (m²), ponderada por interseção em bordas. */
  areaM2: number;
  elevationM: number;
  isPartial: boolean;
}

export interface PlatformCutFillGrid {
  datasetId: string;
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  isNativeResolution: boolean;
  nativeResolutionM: number;
  effectiveResolutionM: number;
  integrationMethod: PlatformIntegrationMethod;
  domainKind: PlatformDomainKind;
  domainLabel: string;
  domainAreaM2: number;
  domainPartCount: number;
  domainFeatureWgs84: Feature<Polygon | MultiPolygon>;
  coveredAreaM2: number;
  noDataAreaM2: number;
  outsideRasterAreaM2: number;
  coveragePct: number;
  totalCellsEvaluated: number;
  partialBoundaryCellCount: number;
  noDataCellCount: number;
  outsideCellCount: number;
  minElevationM: number;
  meanElevationM: number;
  maxElevationM: number;
  rangeM: number;
  cells: PlatformCutFillCell[];
  warnings: string[];
  computedAt: string;
}

export interface PlatformCutFillSummary {
  terrainAreaM2: number;
  coveredAreaM2: number;
  noDataAreaM2: number;
  outsideRasterAreaM2: number;
  coveragePct: number;
  cutAreaM2: number;
  fillAreaM2: number;
  balanceAreaM2: number;
  cutVolumeInSituM3: number;
  fillVolumeCompactedM3: number;
  /** fillVolumeCompactedM3 - cutVolumeInSituM3 (negativo = excedente de corte; positivo = déficit/aterro líquido). */
  geometricBalanceM3: number;
  maxCutDepthM: number;
  maxFillHeightM: number;
  minDeltaZM: number;
  maxDeltaZM: number;
  meanDeltaZM: number;
  totalCellsEvaluated: number;
  validCellCount: number;
  partialBoundaryCellCount: number;
  noDataCellCount: number;
  outsideCellCount: number;
}

export interface PlatformCutFillMapGeoJson {
  domainBoundary: FeatureCollection<Polygon | MultiPolygon>;
  cutCells: FeatureCollection<Polygon>;
  fillCells: FeatureCollection<Polygon>;
  balanceCells: FeatureCollection<Polygon>;
  intersectionLines: FeatureCollection<LineString>;
}

export interface PlatformCutFillResult {
  lotId: string;
  cadastralCode: string | null;
  crs: 'EPSG:31984';
  displayCrs: 'EPSG:4326';
  domainKind: PlatformDomainKind;
  domainLabel: string;
  elevationMode: PlatformElevationMode;
  platformElevationM: number;
  balancedElevationM: number | null;
  buildingHeightM: number;
  absoluteTopElevationM: number;
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  isNativeResolution: boolean;
  nativeResolutionM: number;
  effectiveResolutionM: number;
  integrationMethod: PlatformIntegrationMethod;
  integrationMethodLabel: string;
  balanceBandToleranceM: number;
  equilibriumSolveToleranceM: number;
  terrainStats: {
    minElevationM: number;
    meanElevationM: number;
    maxElevationM: number;
    rangeM: number;
  };
  summary: PlatformCutFillSummary;
  massBalance: PlatformMassBalanceResult;
  mapGeoJson: PlatformCutFillMapGeoJson;
  warnings: string[];
  disclaimer: string;
  normativeValidationStatus: 'not-validated';
  computedAt: string;
}

export interface PlatformComparisonProfilePoint {
  index: number;
  horizontalDistM: number;
  dist3dM: number | null;
  lng: number;
  lat: number;
  xUtm: number;
  yUtm: number;
  terrainElevationM: number | null;
  platformElevationM: number;
  deltaZM: number | null;
  status: 'cut' | 'fill' | 'balance' | 'nodata' | 'outside';
}

export interface PlatformComparisonProfile {
  label: string;
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  isNativeResolution: boolean;
  effectiveResolutionM: number;
  platformElevationM: number;
  totalHorizontalDistM: number;
  totalDist3dM: number | null;
  cutLengthM: number;
  fillLengthM: number;
  intersectionCount: number;
  points: PlatformComparisonProfilePoint[];
  warnings: string[];
  computedAt: string;
}

export interface PlatformLayerVisibility {
  showNaturalMdt: boolean;
  showPlatform: boolean;
  showEnvelope: boolean;
  showCut: boolean;
  showFill: boolean;
  showIntersection: boolean;
  cutFillOpacity: number;
  platformOpacity: number;
}

// ============================================================================
// FASE 9.2.7.5 — MODELAGEM DE TALUDES, SEÇÕES TÉCNICAS E VOLUMES
// ============================================================================

export type SlopeTolerancePreset = 'fine' | 'standard' | 'fast';

export interface SlopeModelParams {
  /** Inclinação do talude de corte em H:V (ex.: 1.0 = 1H:1V, 1.5 = 1.5H:1V). */
  cutSlopeHPerV: number;
  /** Inclinação do talude de aterro em H:V (ex.: 1.5 = 1.5H:1V, 2.0 = 2H:1V). */
  fillSlopeHPerV: number;
  /** Distância máxima horizontal de busca do encontro com o terreno natural (m). */
  maxSearchDistanceM: number;
  /** Precisão/espaçamento da malha de modelagem e amostragem do contorno. */
  tolerancePreset: SlopeTolerancePreset;
  /** Indica explicitamente que os valores atuais são hipóteses ilustrativas iniciais (nunca recomendação geotécnica). */
  isIllustrativeDefault: boolean;
}

export interface SlopeLayerVisibility {
  showNaturalMdt: boolean;
  showPlatform: boolean;
  showCutSlopes: boolean;
  showFillSlopes: boolean;
  showDaylightLines: boolean;
  showLotBoundary: boolean;
  showOutsideLotExceedance: boolean;
  slopeOpacity: number;
  /** Exagero vertical puramente visual (nunca altera volumes ou seções técnicas). */
  verticalExaggerationVisualOnly: number;
}

export interface SlopeVolumeSummary {
  platformCutM3: number;
  platformFillM3: number;
  slopeCutM3: number;
  slopeFillM3: number;
  totalCutM3: number;
  totalFillM3: number;
  /** totalFillM3 - totalCutM3 (negativo = excedente de corte; positivo = déficit/aterro líquido). */
  totalGeometricBalanceM3: number;
  platformCutAreaM2: number;
  platformFillAreaM2: number;
  slopeCutAreaM2: number;
  slopeFillAreaM2: number;
  maxSlopeCutDepthM: number;
  maxSlopeFillHeightM: number;
  massBalance: PlatformMassBalanceResult;
}

export interface SlopeCadastreInterference {
  lotAreaM2: number;
  insideLotAreaM2: number;
  outsideLotAreaM2: number;
  exceedsLotBoundary: boolean;
  maxExceedanceDistM: number;
  affectedBoundaryIndices: number[];
  affectedBoundaryCount: number;
  noDataAreaM2: number;
  outsideRasterAreaM2: number;
  validTerrainCells: number;
  noDataCells: number;
  outsideRasterCells: number;
  coveragePct: number;
}

export interface SlopeDaylightStation {
  ringIndex: number;
  stationIndex: number;
  stationDistM: number;
  type: 'cut' | 'fill' | 'balance' | 'nodata' | 'outside' | 'unresolved';
  edgeUtm: [number, number];
  edgeWgs84: [number, number];
  edgeTerrainElevM: number | null;
  daylightUtm: [number, number] | null;
  daylightWgs84: [number, number] | null;
  daylightElevM: number | null;
  runDistM: number | null;
  slopeHPerV: number | null;
  exceedsLot: boolean;
  exceedanceDistM: number;
  note: string | null;
}

export interface SlopeTriMeshBuffers {
  /** Posições planas XYZ em metros locais relativos a originWgs84 (X=leste, Y=cota, Z=-norte). */
  positions: Float32Array;
  indices: Uint32Array;
  triangleCount: number;
}

export interface SlopeMethodMetadata {
  methodName: string;
  description: string;
  contourStepM: number;
  rayMarchStepM: number;
  bisectionIterations: number;
  gridCellWidthM: number;
  gridCellHeightM: number;
  integrationRule: string;
  doubleCountProtection: string;
  limitations: string[];
}

export interface SlopeMapGeoJson {
  platformBoundary: FeatureCollection<Polygon | MultiPolygon>;
  lotBoundary: FeatureCollection<LineString>;
  cutSlopePolygons: FeatureCollection<Polygon>;
  fillSlopePolygons: FeatureCollection<Polygon>;
  daylightLines: FeatureCollection<LineString>;
  exceedancePolygons: FeatureCollection<Polygon | MultiPolygon>;
  noDataCells: FeatureCollection<Polygon>;
}

export interface SlopeModelResult {
  lotId: string;
  cadastralCode: string | null;
  crs: 'EPSG:31984';
  displayCrs: 'EPSG:4326';
  domainKind: PlatformDomainKind;
  domainLabel: string;
  platformElevationM: number;
  params: SlopeModelParams;
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  isNativeResolution: boolean;
  nativeResolutionM: number;
  effectiveResolutionM: number;
  originWgs84: [number, number];
  volumes: SlopeVolumeSummary;
  cadastre: SlopeCadastreInterference;
  stations: SlopeDaylightStation[];
  maxCutRunM: number;
  maxFillRunM: number;
  unresolvedStationCount: number;
  noDataStationCount: number;
  meshes: {
    terrain: SlopeTriMeshBuffers;
    cutSlopes: SlopeTriMeshBuffers;
    fillSlopes: SlopeTriMeshBuffers;
    exceedanceSlopes: SlopeTriMeshBuffers;
  };
  mapGeoJson: SlopeMapGeoJson;
  methodMetadata: SlopeMethodMetadata;
  warnings: string[];
  disclaimer: string;
  normativeValidationStatus: 'not-validated';
  computedAt: string;
}

export type TechnicalSectionKind = 'longitudinal' | 'transversal' | 'free';

export interface TechnicalSectionPoint {
  index: number;
  horizontalDistM: number;
  dist3dM: number | null;
  lng: number;
  lat: number;
  xUtm: number;
  yUtm: number;
  terrainElevationM: number | null;
  /** Cota da plataforma quando dentro do domínio, ou null fora dele. */
  platformElevationM: number | null;
  /** Cota da superfície de talude projetada quando fora da plataforma e dentro do alcance de corte/aterro. */
  slopeElevationM: number | null;
  /** Superfície final de projeto (plataforma ou talude, ou terreno natural fora do alcance). */
  designElevationM: number | null;
  deltaZM: number | null;
  insidePlatform: boolean;
  insideLot: boolean;
  zone: 'platform-cut' | 'platform-fill' | 'slope-cut' | 'slope-fill' | 'natural' | 'balance' | 'nodata' | 'outside';
}

export interface TechnicalSectionCrossing {
  horizontalDistM: number;
  elevationM: number | null;
  kind: 'daylight-cut' | 'daylight-fill' | 'platform-edge' | 'lot-boundary';
  label: string;
  lng: number;
  lat: number;
}

export interface TechnicalSectionResult {
  id: string;
  kind: TechnicalSectionKind;
  label: string;
  lineCoordsWgs84: Position[];
  crs: 'EPSG:31984';
  displayCrs: 'EPSG:4326';
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  isNativeResolution: boolean;
  effectiveResolutionM: number;
  platformElevationM: number;
  cutSlopeHPerV: number;
  fillSlopeHPerV: number;
  totalHorizontalDistM: number;
  totalDist3dM: number | null;
  minElevationM: number;
  maxElevationM: number;
  cutAreaM2: number;
  fillAreaM2: number;
  platformCutAreaM2: number;
  platformFillAreaM2: number;
  slopeCutAreaM2: number;
  slopeFillAreaM2: number;
  crossings: TechnicalSectionCrossing[];
  points: TechnicalSectionPoint[];
  warnings: string[];
  disclaimer: string;
  computedAt: string;
}

export interface SlopeScenarioRecord {
  id: string;
  name: string;
  createdAt: string;
  domainKind: PlatformDomainKind;
  platformElevationM: number;
  cutSlopeHPerV: number;
  fillSlopeHPerV: number;
  maxSearchDistanceM: number;
  tolerancePreset: SlopeTolerancePreset;
  volumes: SlopeVolumeSummary;
  insideLotAreaM2: number;
  outsideLotAreaM2: number;
  maxExceedanceDistM: number;
  exceedsLotBoundary: boolean;
  maxCutRunM: number;
  maxFillRunM: number;
  noDataAreaM2: number;
  isNativeResolution: boolean;
}

// ============================================================================
// FASE 9.2.7 — IMPORTAÇÃO DE MDT OFICIAL (GEOTIFF) E INTEGRAÇÃO AO TERRENO 3D
// ============================================================================

export type LocalMdtPalette = 'hypsometric' | 'grayscale';

export type LocalMdtSupportedFormat = 'GeoTIFF';

export interface LocalMdtImportProgress {
  active: boolean;
  stage: string;
  percent: number;
  fileName: string;
  cancelled?: boolean;
}

export interface LocalMdtMetadata {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  format: LocalMdtSupportedFormat;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  downsampledForMemory: boolean;
  bandCount: number;
  dataType: string;
  horizontalEpsg: string | null;
  horizontalCrsLabel: string;
  horizontalUnit: string;
  verticalUnit: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  resolutionX: number;
  resolutionY: number;
  bboxSource: [number, number, number, number];
  bboxWgs84: [number, number, number, number];
  noDataValue: number | null;
  minElevationM: number | null;
  maxElevationM: number | null;
  validPixelCount: number;
  noDataPixelCount: number;
  importedAt: string;
  persistedInIndexedDb: boolean;
  warnings: string[];
}

export interface LocalMdtLayerConfig {
  id: string;
  metadata: LocalMdtMetadata;
  visible: boolean;
  opacity: number;
  palette: LocalMdtPalette;
  useAsTerrain3d: boolean;
}

export interface LotMdtProfileSample {
  distanceM: number;
  elevationM: number | null;
  lng: number;
  lat: number;
}

export interface LotMdtTerrainStats {
  sourceLayerId: string;
  sourceName: string;
  sourceEpsg: string | null;
  verticalDatum: string;
  covered: boolean;
  partialCoverage: boolean;
  coveragePct: number;
  sampleCount: number;
  noDataSampleCount: number;
  minElevationM: number | null;
  maxElevationM: number | null;
  meanElevationM: number | null;
  amplitudeM: number | null;
  estimatedSlopePct: number | null;
  estimatedSlopeDeg: number | null;
  isSlopedTerrain: boolean;
  spatialResolutionM: number;
  accuracyNote: string;
  profileSamples: LotMdtProfileSample[];
  warnings: string[];
}

// ============================================================================
// FASE 9.2.7.2 — ESTATÍSTICAS ZONAIS NATIVAS (1 m), HORN 3×3 E PERFIL NATIVO
// ============================================================================

export interface NativeZonalSlopeClassBucket {
  id: string;
  label: string;
  minPct: number;
  maxPct: number | null;
  pixelCount: number;
  percent: number;
  areaM2: number;
}

export interface NativeZonalZonePortionStats {
  zoneCode: string;
  zoneName: string;
  geometricAreaM2: number;
  validPixelCount: number;
  noDataPixelCount: number;
  sampledAreaM2: number;
  minElevationM: number | null;
  maxElevationM: number | null;
  meanElevationM: number | null;
  stdDevM: number | null;
  slopeMeanPct: number | null;
  slopeMaxPct: number | null;
}

export interface NativeZonalStats {
  lotId: string;
  sourceLayerId: string;
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  analysisMode: 'native-geotiff' | 'resampled-approx' | 'memory-grid';
  isNativeResolution: boolean;
  nativeResolutionM: number;
  analysisResolutionM: number;
  inclusionCriterion: 'pixel-center';
  lotAreaM2: number;
  sampledAreaM2: number;
  outsideRasterAreaM2: number;
  coveragePct: number;
  outsideRasterPct: number;
  covered: boolean;
  partialCoverage: boolean;
  totalLotCenterPixels: number;
  validPixelCount: number;
  noDataPixelCount: number;
  overlapPixelCount: number;
  minElevationM: number | null;
  maxElevationM: number | null;
  meanElevationM: number | null;
  amplitudeM: number | null;
  stdDevM: number | null;
  slopeMethod: 'horn-3x3';
  slopeValidCellCount: number;
  slopeSkippedBoundaryCount: number;
  slopeMinPct: number | null;
  slopeMeanPct: number | null;
  slopeMaxPct: number | null;
  slopeMinDeg: number | null;
  slopeMeanDeg: number | null;
  slopeMaxDeg: number | null;
  slopeClasses: NativeZonalSlopeClassBucket[];
  isSlopedTerrain: boolean;
  zonePortionStats: NativeZonalZonePortionStats[];
  exceedsBudget?: boolean;
  geometryIssues: string[];
  accuracyNote: string;
  warnings: string[];
  computedAt: string;
}

export interface NativeTransectPoint {
  index: number;
  horizontalDistM: number;
  dist3dM: number | null;
  lng: number;
  lat: number;
  xUtm: number;
  yUtm: number;
  elevationM: number | null;
  isInterpolated: boolean;
  status: 'valid' | 'nodata' | 'outside-coverage';
}

export interface NativeTransectProfile {
  id: string;
  label: string;
  sourceName: string;
  sourceEpsg: string;
  verticalDatum: string;
  analysisMode: 'native-geotiff' | 'resampled-approx' | 'memory-grid';
  resolutionM: number;
  spacingM: number;
  totalHorizontalDistM: number;
  totalDist3dM: number | null;
  validCount: number;
  noDataCount: number;
  outsideCount: number;
  gapInterpolationEnabled: boolean;
  points: NativeTransectPoint[];
  warnings: string[];
  computedAt: string;
}

// ============================================================================
// FASE 9.2.9.1 — INTEGRAÇÃO DE EDIFICAÇÕES REAIS E VOLUMETRIA URBANA
// ============================================================================

export type RealBuildingSourceKind = 'pmv-public' | 'local-file' | 'bdgis-institutional';

export type RealBuildingHeightOrigin =
  | 'measured'
  | 'derived-cotamds-mdt'
  | 'derived-cotamds-dem'
  | 'estimated-floors'
  | 'visual-hypothesis'
  | 'unknown';

export type RealBuildingHeightUnit = 'm' | 'cm' | 'ft';

export interface RealBuildingFieldMapping {
  idField: string;
  cadastralLotCodeField: string;
  heightField: string;
  floorsField: string;
  baseElevationField: string;
  cotaMdsField: string;
  useField: string;
  heightUnit: RealBuildingHeightUnit;
}

export interface RealBuildingLotMatch {
  lotId: string;
  cadastralCode: string | null;
  intersectionAreaM2: number;
  overlapPctOfBuilding: number;
  overlapPctOfLot: number;
  isPrimary: boolean;
}

export interface RealBuildingRecord {
  featureId: string;
  sourceKind: RealBuildingSourceKind;
  sourceLayerName: string;
  crs: string;
  geometryType: 'Polygon' | 'MultiPolygon';
  footprintAreaM2: number;
  /** Altura relativa efetivamente utilizada (m), ou null se desconhecida. */
  heightM: number | null;
  heightOrigin: RealBuildingHeightOrigin;
  heightOriginLabel: string;
  rawHeightValue: number | string | null;
  floors: number | null;
  floorsDocumented: boolean;
  baseElevationM: number | null;
  topElevationM: number | null;
  cotaMdsM: number | null;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  usesLocalMdt: boolean;
  elevationSourceLabel: string | null;
  cadastralCode: string | null;
  useLabel: string | null;
  lotMatches: RealBuildingLotMatch[];
  isMultiLot: boolean;
  qualityLevel: 'high' | 'partial' | 'insufficient';
  qualityNotes: string[];
  attributes: Record<string, unknown>;
}

export interface RealBuildingSourceMetadata {
  serviceUrl: string | null;
  layerId: number | null;
  layerName: string;
  geometryType: string | null;
  spatialReferenceWkid: number | null;
  maxRecordCount: number | null;
  supportsPagination: boolean;
  copyrightText: string | null;
  description: string | null;
  fields: Array<{name: string; type?: string; alias?: string}>;
  loadedAt: string;
}

export interface RealBuildingCollectionSummary {
  totalFeatures: number;
  validBuildingCount: number;
  polygonCount: number;
  multiPolygonCount: number;
  invalidGeometryCount: number;
  unsupportedGeometryCount: number;
  heightOriginCounts: Record<RealBuildingHeightOrigin, number>;
  withBaseElevationCount: number;
  withFloorsDocumentedCount: number;
  withLotMatchCount: number;
  multiLotCount: number;
  unmatchedLotCount: number;
  totalFootprintAreaM2: number;
  crs: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  usesLocalMdt: boolean;
  truncatedByLimit: boolean;
  coverageNote: string;
  limitations: string[];
  sourceMetadata: RealBuildingSourceMetadata | null;
  fetchedAt: string;
}

export interface RealBuildingDisplaySettings {
  viewMode: '2d' | '3d';
  visible: boolean;
  opacity: number;
  colorBy: 'height-origin' | 'source';
  supportOnLocalMdt: boolean;
  estimateFromFloors: boolean;
  assumedFloorHeightM: number;
  showVisualHypothesisForMissingHeight: boolean;
  visualHypothesisHeightM: number;
}

export interface BdgisInstitutionalFutureConfig {
  apiBaseUrl: string;
  layerEndpointPath: string;
  authScheme: 'windows-proxy-kerberos' | 'oauth2-pkce' | 'api-gateway-mtls';
  readOnlyConfirmed: boolean;
  notes: string;
}

export interface RealBuildingDataset {
  id: string;
  sourceKind: RealBuildingSourceKind;
  sourceLabel: string;
  crs: string;
  availableFields: string[];
  mapping: RealBuildingFieldMapping;
  rawFeatures: Feature<Geometry>[];
  records: RealBuildingRecord[];
  summary: RealBuildingCollectionSummary;
  mapGeoJson: FeatureCollection<Polygon | MultiPolygon>;
  warnings: string[];
  sourceMetadata: RealBuildingSourceMetadata | null;
  truncatedByLimit: boolean;
  fetchedAt: string;
}

// ============================================================================
// FASE 9.2.9.2 — ALTIMETRIA E VOLUMETRIA cotaMDS × MDT MUNICIPAL
// ============================================================================

export type CotaMdsTerrainRefMethod = 'min' | 'mean' | 'median' | 'percentile' | 'manual';

export type CotaMdsEstimateStatus =
  | 'exploratory'
  | 'technically-consistent'
  | 'unavailable'
  | 'inconsistent';

export type CotaMdsVerticalCompatibility = 'proven' | 'unproven' | 'incompatible';

export interface CotaMdsVolumetryParams {
  terrainRefMethod: CotaMdsTerrainRefMethod;
  percentile: number;
  manualElevationM: number;
  minCoveragePct: number;
  maxSamplesPerBuilding: number;
  /** Somente verdadeiro quando o usuário confirmar documentalmente a compatibilidade de datum vertical. */
  verticalDatumConfirmedByDoc: boolean;
  /** Somente verdadeiro quando o usuário confirmar documentalmente que cotaMDS representa o topo da edificação. */
  cotaMdsTopDefinitionConfirmed: boolean;
  /** Exagero vertical puramente visual (nunca altera altura analítica ou volume). */
  visualExaggerationVisualOnly: number;
}

export interface CotaMdsBuildingRecord {
  featureId: string;
  sourceLayerName: string;
  cotaMdsOriginalM: number | null;
  mdtMinM: number | null;
  mdtMaxM: number | null;
  mdtMeanM: number | null;
  mdtMedianM: number | null;
  mdtPercentileM: number | null;
  mdtAmplitudeM: number | null;
  mdtCoveragePct: number;
  validSampleCount: number;
  noDataSampleCount: number;
  outsideSampleCount: number;
  totalSampleCount: number;
  cotaTerrenoReferenciaM: number | null;
  metodoCotaReferencia: CotaMdsTerrainRefMethod;
  /** Valor bruto (cotaMdsOriginalM - cotaTerrenoReferenciaM); negativos são preservados e nunca zerados. */
  alturaEstimadaM: number | null;
  /** Altitude absoluta superior (estritamente cotaMdsOriginalM; nunca MDT + cotaMDS). */
  absoluteTopElevationM: number | null;
  origemAltura: string;
  compatibilidadeVertical: CotaMdsVerticalCompatibility;
  statusEstimativa: CotaMdsEstimateStatus;
  areaProjecaoM2: number;
  /** Volume geométrico aproximado do prisma (areaProjecaoM2 × alturaEstimadaM), apenas se altura > 0. */
  volumeAproximadoM3: number | null;
  lotMatches: RealBuildingLotMatch[];
  isMultiLot: boolean;
  avisosMetodologicos: string[];
}

export interface CotaMdsHeightClassBucket {
  id: string;
  label: string;
  minM: number;
  maxM: number | null;
  color: string;
  count: number;
  totalFootprintAreaM2: number;
  totalApproxVolumeM3: number;
}

export interface CotaMdsTerritorialAggregationRow {
  groupId: string;
  groupLabel: string;
  groupKind: 'lot' | 'block' | 'neighborhood' | 'study-area';
  buildingCount: number;
  validHeightCount: number;
  sumFootprintAreaM2: number;
  sumApproxVolumeM3: number;
  allocationRule: string;
}

export interface CotaMdsAuditReport {
  vectorSourceLabel: string;
  cotaMdsFieldName: string | null;
  cotaMdsDefinitionStatus: string;
  mdtSourceName: string | null;
  mdtOriginalResolutionM: number | null;
  mdtIsNative: boolean;
  coverageAvgPct: number | null;
  horizontalCrs: string;
  cotaMdsVerticalRef: string;
  mdtVerticalRef: string;
  mdtVerticalRefDeclared: boolean;
  verticalCompatibility: CotaMdsVerticalCompatibility;
  terrainRefMethod: CotaMdsTerrainRefMethod;
  processedCount: number;
  validCount: number;
  exploratoryCount: number;
  unavailableCount: number;
  inconsistentCount: number;
}

export interface CotaMdsVolumetrySummary {
  totalAnalyzed: number;
  validEstimatedCount: number;
  exploratoryCount: number;
  technicallyConsistentCount: number;
  missingCotaMdsCount: number;
  insufficientMdtCoverageCount: number;
  inconsistentCount: number;
  heightMinM: number | null;
  heightMeanM: number | null;
  heightMaxM: number | null;
  sumFootprintAreaM2: number;
  sumValidFootprintAreaM2: number;
  sumApproxVolumeM3: number;
  avgMdtCoveragePct: number;
}

export interface CotaMdsVolumetryResult {
  id: string;
  vectorSourceLabel: string;
  cotaMdsFieldName: string | null;
  mdtId: string;
  mdtName: string;
  mdtEpsg: string;
  mdtResolutionM: number;
  mdtIsNative: boolean;
  mdtVerticalDatum: string;
  mdtVerticalDatumDeclared: boolean;
  params: CotaMdsVolumetryParams;
  originWgs84: [number, number];
  buildings: CotaMdsBuildingRecord[];
  heightClasses: CotaMdsHeightClassBucket[];
  summary: CotaMdsVolumetrySummary;
  aggregations: {
    lot: CotaMdsTerritorialAggregationRow[];
    block: CotaMdsTerritorialAggregationRow[];
    neighborhood: CotaMdsTerritorialAggregationRow[];
    studyArea: CotaMdsTerritorialAggregationRow[];
  };
  auditReport: CotaMdsAuditReport;
  mapGeoJson: FeatureCollection<Polygon | MultiPolygon>;
  warnings: string[];
  disclaimer: string;
  computedAt: string;
}


