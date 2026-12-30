import * as turf from '@turf/turf';
import type {
  Feature,
  Geometry,
  LineString,
  MultiLineString,
  MultiPoint,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
import type {
  BuildingVolumetryStatus,
  Exploded3DSettings,
  ExplodedDiscConfig,
  ExplodedLayerDomain,
  GeoLayer,
  IdentifiedFeature3D,
  LayerStyle,
  TerrainMeshGridData,
} from '../types/geoarch';
import {
  hasCotaMdsAttribute,
  inspectBuildingVolumetry,
} from './buildingVolumetry';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';
import {
  filterFeatureCollection,
  parseNumericHeight,
  resolveFeatureHeight,
} from './geoprocessing';
import {
  clipLineToStudyArea,
  clipPointsToStudyArea,
  clipPolygonToStudyArea,
  extractStudyCircleInfo,
  getSourceOriginLabel,
  resolveLayerSourceOrigin,
} from './spatialAnalysis';

export interface LocalMetricPoint {
  x: number;
  z: number;
}

export type PickableFeatureMeta = Omit<IdentifiedFeature3D, 'object3dId'>;

export interface LocalPolygonData {
  /** Primeiro anel = contorno externo [x, z][]; demais = furos (holes) [x, z][]. */
  rings: LocalMetricPoint[][];
  props: Record<string, unknown>;
  heightM: number | null;
  heightSource: 'registered' | 'estimated' | 'missing';
  cotaMdsM?: number | null;
  terrainBaseM?: number | null;
  terrainMinM?: number | null;
  terrainMaxM?: number | null;
  volumetryStatus?: BuildingVolumetryStatus;
  volumetryNote?: string;
  pickMeta: PickableFeatureMeta;
}

export interface LocalLineData {
  points: LocalMetricPoint[];
  props: Record<string, unknown>;
  pickMeta: PickableFeatureMeta;
}

export type AmenitySymbolKind =
  | 'education'
  | 'health'
  | 'transport'
  | 'leisure'
  | 'admin'
  | 'commercial'
  | 'other';

export interface LocalPointData {
  point: LocalMetricPoint;
  props: Record<string, unknown>;
  treeHeightM: number;
  treeCrownDiameterM: number;
  treeUsesStandardSymbol: boolean;
  treeSpecies: string | null;
  amenityKind: AmenitySymbolKind;
  pickMeta: PickableFeatureMeta;
}

export interface LocalMetricFrame {
  originWgs84: [number, number];
  originUtm: {
    easting: number;
    northing: number;
    zone: string;
  };
  isCircle: boolean;
  circleRadiusMeters: number | null;
  studyPolygonsLocal: LocalMetricPoint[][][];
  bboxMeters: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    width: number;
    depth: number;
  };
  radiusMeters: number;
  wgs84ToLocal: (lng: number, lat: number) => LocalMetricPoint;
  localToWgs84: (x: number, z: number) => [number, number];
}

export interface ExplodedSlotDefinition {
  id: string;
  domain: Exclude<ExplodedLayerDomain, 'custom'>;
  label: string;
  defaultColor: string;
  defaultOpacity: number;
  defaultOrder: number;
  lineWidthM: number;
}

export const EXPLODED_BASE_SLOTS: ExplodedSlotDefinition[] = [
  {
    id: 'slot-parcels',
    domain: 'parcels',
    label: 'Lotes',
    defaultColor: '#e7dcc6',
    defaultOpacity: 0.9,
    defaultOrder: 0,
    lineWidthM: 1.5,
  },
  {
    id: 'slot-blocks',
    domain: 'blocks',
    label: 'Quadras',
    defaultColor: '#cbd5e1',
    defaultOpacity: 0.88,
    defaultOrder: 1,
    lineWidthM: 2.0,
  },
  {
    id: 'slot-water',
    domain: 'water',
    label: 'Hidrografia',
    defaultColor: '#38bdf8',
    defaultOpacity: 0.85,
    defaultOrder: 2,
    lineWidthM: 4.5,
  },
  {
    id: 'slot-green',
    domain: 'green',
    label: 'Áreas verdes',
    defaultColor: '#86efac',
    defaultOpacity: 0.86,
    defaultOrder: 3,
    lineWidthM: 2.0,
  },
  {
    id: 'slot-roads',
    domain: 'roads',
    label: 'Sistema viário',
    defaultColor: '#94a3b8',
    defaultOpacity: 0.94,
    defaultOrder: 4,
    lineWidthM: 5.5,
  },
  {
    id: 'slot-trees',
    domain: 'trees',
    label: 'Arborização urbana',
    defaultColor: '#16a34a',
    defaultOpacity: 0.96,
    defaultOrder: 5,
    lineWidthM: 2.0,
  },
  {
    id: 'slot-amenities',
    domain: 'amenities',
    label: 'Equipamentos públicos',
    defaultColor: '#8b5cf6',
    defaultOpacity: 0.96,
    defaultOrder: 6,
    lineWidthM: 2.0,
  },
  {
    id: 'slot-buildings',
    domain: 'buildings',
    label: 'Edificações',
    defaultColor: '#64748b',
    defaultOpacity: 0.92,
    defaultOrder: 7,
    lineWidthM: 1.8,
  },
];

export const DEFAULT_EXPLODED_SETTINGS: Exploded3DSettings = {
  isExploded: true,
  globalSeparation: 28,
  backgroundTheme: 'light',
  projectionMode: 'perspective',
  buildingsDemoExtrusion: false,
  buildingsDemoHeightM: 9.0,
  autoFrameOnExplode: true,
  showAxes: true,
  showReferenceBase: true,
  alignLayersToTerrain: false,
  isolateTerrainOnly: false,
  buildingVolumetryMode: 'absolute-cotamds',
};

export function createLocalMetricFrame(
  studyFeature: Feature<Polygon | MultiPolygon>,
): LocalMetricFrame {
  const centroidFeat = turf.centroid(studyFeature);
  const cLng = centroidFeat.geometry.coordinates[0];
  const cLat = centroidFeat.geometry.coordinates[1];
  const originUtm = wgs84ToSirgasUtm24S(cLng, cLat);

  const wgs84ToLocal = (lng: number, lat: number): LocalMetricPoint => {
    const utm = wgs84ToSirgasUtm24S(lng, lat);
    return {
      x: utm.easting - originUtm.easting,
      z: -(utm.northing - originUtm.northing),
    };
  };

  const localToWgs84 = (x: number, z: number): [number, number] => {
    return sirgasUtm24SToWgs84(originUtm.easting + x, originUtm.northing - z);
  };

  const circleInfo = extractStudyCircleInfo(studyFeature);
  const studyPolygonsLocal: LocalMetricPoint[][][] = [];
  const flattened = turf.flatten(studyFeature);

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const poly of flattened.features) {
    if (poly.geometry.type !== 'Polygon') continue;
    const ringsLocal: LocalMetricPoint[][] = [];
    for (const ring of poly.geometry.coordinates) {
      const localRing: LocalMetricPoint[] = [];
      for (const pos of ring) {
        if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) continue;
        const pt = wgs84ToLocal(pos[0], pos[1]);
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.z < minZ) minZ = pt.z;
        if (pt.z > maxZ) maxZ = pt.z;
        localRing.push(pt);
      }
      if (localRing.length >= 3) {
        ringsLocal.push(localRing);
      }
    }
    if (ringsLocal.length > 0) {
      studyPolygonsLocal.push(ringsLocal);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -100;
    maxX = 100;
    minZ = -100;
    maxZ = 100;
  }

  const width = Math.max(1, maxX - minX);
  const depth = Math.max(1, maxZ - minZ);
  const radiusMeters = Math.max(
    circleInfo?.radiusMeters ?? 0,
    Math.hypot(Math.max(Math.abs(minX), Math.abs(maxX)), Math.max(Math.abs(minZ), Math.abs(maxZ))),
  );

  return {
    originWgs84: [cLng, cLat],
    originUtm,
    isCircle: Boolean(circleInfo),
    circleRadiusMeters: circleInfo?.radiusMeters ?? null,
    studyPolygonsLocal,
    bboxMeters: {minX, maxX, minZ, maxZ, width, depth},
    radiusMeters,
    wgs84ToLocal,
    localToWgs84,
  };
}

export function resolveBuildingHeightInfo(
  props: Record<string, unknown> | null | undefined,
  style?: Partial<LayerStyle>,
  context?: {
    feature?: Feature<Geometry>;
    terrainMeshData?: TerrainMeshGridData | null;
  },
): {
  heightM: number | null;
  source: 'registered' | 'estimated' | 'missing';
  volumetryStatus?: BuildingVolumetryStatus;
  cotaMdsM?: number | null;
  terrainBaseM?: number | null;
  terrainMinM?: number | null;
  terrainMaxM?: number | null;
  volumetryNote?: string;
} {
  if (!props) return {heightM: null, source: 'missing'};

  if (typeof props._geoarch_volumetry_status === 'string') {
    const status = props._geoarch_volumetry_status as BuildingVolumetryStatus;
    const hasH =
      props._geoarch_has_height === true &&
      typeof props._geoarch_height === 'number' &&
      Number.isFinite(props._geoarch_height) &&
      props._geoarch_height > 0;
    return {
      heightM: hasH ? Number((props._geoarch_height as number).toFixed(2)) : null,
      source: hasH ? (props._geoarch_volumetry_is_estimate ? 'estimated' : 'registered') : 'missing',
      volumetryStatus: status,
      cotaMdsM:
        typeof props._geoarch_cota_mds === 'number' ? props._geoarch_cota_mds : null,
      terrainBaseM:
        typeof props._geoarch_terrain_elev_m === 'number'
          ? props._geoarch_terrain_elev_m
          : null,
      terrainMinM:
        typeof props._geoarch_terrain_min_m === 'number'
          ? props._geoarch_terrain_min_m
          : null,
      terrainMaxM:
        typeof props._geoarch_terrain_max_m === 'number'
          ? props._geoarch_terrain_max_m
          : null,
      volumetryNote:
        typeof props._geoarch_volumetry_note === 'string'
          ? props._geoarch_volumetry_note
          : undefined,
    };
  }

  if (hasCotaMdsAttribute(props)) {
    if (context?.feature && context?.terrainMeshData) {
      const info = inspectBuildingVolumetry(context.feature, {
        terrainMeshData: context.terrainMeshData,
      });
      return {
        heightM: info.relativeHeightM,
        source:
          info.relativeHeightM !== null
            ? info.isEstimate
              ? 'estimated'
              : 'registered'
            : 'missing',
        volumetryStatus: info.status,
        cotaMdsM: info.cotaMdsM,
        terrainBaseM: info.terrainBaseMeanM,
        terrainMinM: info.terrainBaseMinM,
        terrainMaxM: info.terrainBaseMaxM,
        volumetryNote: info.methodologicalNote,
      };
    }
    return {
      heightM: null,
      source: 'missing',
      volumetryStatus: 'terrain-unavailable',
    };
  }

  const primary = resolveFeatureHeight(
    props,
    style?.heightField || 'height',
    style?.levelsField || 'building:levels',
    style?.defaultFloorHeight || 3.0,
  );
  if (primary.height !== null) {
    return {heightM: primary.height, source: primary.source};
  }

  const extraHeightKeys = ['alt_med', 'altura', 'altura_m', 'ELEVATION', 'elevacao', 'alt_edif'];
  for (const key of extraHeightKeys) {
    const val = parseNumericHeight(props[key]);
    if (val !== null) return {heightM: val, source: 'registered'};
  }

  const extraLevelKeys = ['pavimentos', 'num_pavimentos', 'n_pavimentos', 'pavimento'];
  const floorH = style?.defaultFloorHeight || 3.0;
  for (const key of extraLevelKeys) {
    const lv = parseNumericHeight(props[key]);
    if (lv !== null) return {heightM: Number((lv * floorH).toFixed(2)), source: 'estimated'};
  }

  return {heightM: null, source: 'missing'};
}

export function resolveTreeAttributes(props: Record<string, unknown> | null | undefined): {
  heightM: number;
  crownDiameterM: number;
  usesStandardSymbol: boolean;
  species: string | null;
} {
  if (!props) {
    return {
      heightM: 7.2,
      crownDiameterM: 5.0,
      usesStandardSymbol: true,
      species: null,
    };
  }

  const realH =
    parseNumericHeight(props.height) ??
    parseNumericHeight(props.altura) ??
    parseNumericHeight(props.altura_m) ??
    parseNumericHeight(props.alt_arvore);

  const realCrown =
    parseNumericHeight(props.diametro_copa) ??
    parseNumericHeight(props.diam_copa) ??
    parseNumericHeight(props.copa) ??
    parseNumericHeight(props.crown) ??
    parseNumericHeight(props.crown_diameter);

  const rawSpecies =
    props.especieTexto ?? props.especie ?? props.species ?? props.nomePopular ?? props.nome;
  const species =
    rawSpecies !== undefined && rawSpecies !== null && String(rawSpecies).trim() !== ''
      ? String(rawSpecies).trim()
      : null;

  const heightM = realH !== null ? Math.min(45, Math.max(2, realH)) : 7.2;
  const crownDiameterM = realCrown !== null ? Math.min(28, Math.max(1.5, realCrown)) : 5.0;

  return {
    heightM,
    crownDiameterM,
    usesStandardSymbol: realH === null && realCrown === null,
    species,
  };
}

export function classifyAmenitySymbolKind(
  props: Record<string, unknown>,
  layerName = '',
): AmenitySymbolKind {
  const txt = `${props.amenity ?? ''} ${props.public_transport ?? ''} ${props.healthcare ?? ''} ${props.areaAtuacao ?? ''} ${props.tipo ?? ''} ${props.categoria ?? ''} ${layerName}`.toLowerCase();
  if (/school|university|college|kindergarten|library|educa|ensino|escola/.test(txt)) {
    return 'education';
  }
  if (/hospital|clinic|doctors|dentist|pharmacy|healthcare|saúd|saud|ubs/.test(txt)) {
    return 'health';
  }
  if (
    /bus_station|bus_stop|station|platform|stop_position|ferry_terminal|taxi|ônibus|onibus|transport/.test(
      txt,
    ) ||
    props.public_transport !== undefined
  ) {
    return 'transport';
  }
  if (/park|theatre|cinema|community_centre|arts_centre|social_facility|praça|praca|lazer|cultura|esporte/.test(txt)) {
    return 'leisure';
  }
  if (/police|fire_station|townhall|courthouse|post_office|admin|seguran/.test(txt)) {
    return 'admin';
  }
  if (/restaurant|cafe|fast_food|bar|bank|marketplace|fuel|parking|comérc|comerc/.test(txt)) {
    return 'commercial';
  }
  return 'other';
}

export function inferDomainForLayer(layer: GeoLayer): ExplodedLayerDomain {
  const idLow = layer.id.toLowerCase();
  const txt = `${layer.id} ${layer.name} ${layer.metadata.sourceName}`.toLowerCase();

  if (idLow === 'mun-edificacoes' || /edific|building|constru/.test(txt)) return 'buildings';
  if (idLow === 'mun-lotes' || /\blote/.test(txt)) return 'parcels';
  if (idLow === 'mun-quadras' || /quadra/.test(txt)) return 'blocks';
  if (idLow === 'mun-arborizacao' || /arbor|árvor|arvor|\btree/.test(txt)) return 'trees';
  if (
    idLow === 'mun-ucs' ||
    /verde|parque|conserva|vegeta|green/.test(txt)
  ) {
    return 'green';
  }
  if (idLow === 'mun-hidrografia' || /hidro|water|rio|lago|baía|baia/.test(txt)) return 'water';
  if (
    idLow === 'mun-viario' ||
    idLow === 'mun-ciclovias' ||
    idLow === 'mun-calcadas' ||
    /vi[aá]r|road|rua|ciclo|cal[cç]ad|street|logradouro/.test(txt)
  ) {
    return 'roads';
  }
  if (
    idLow === 'mun-equipamentos' ||
    idLow === 'mun-onibus' ||
    /equipament|onibus|ônibus|amenit|transporte|educa|saúd|saud|socioassist|praça|praca/.test(txt)
  ) {
    return 'amenities';
  }
  return 'custom';
}

function isCompatibleUserLayer(layer: GeoLayer): boolean {
  if (layer.isStudyArea) return false;
  if (layer.kind === 'wms') return false;
  if (!layer.isConnected && layer.kind === 'municipal-slot') return false;
  if (layer.data.features.length === 0) return false;

  const origin = resolveLayerSourceOrigin(layer);
  if (
    origin === 'local-file' ||
    origin === 'external-service' ||
    origin === 'user-draw' ||
    layer.id.startsWith('layer-buffer-')
  ) {
    return true;
  }

  // Camadas PMV adicionais que não são um dos 8 slots base (ex.: Zoneamento, Bairros, Limite)
  const domain = inferDomainForLayer(layer);
  return domain === 'custom';
}

export interface DiscClippedDataset {
  discId: string;
  domain: ExplodedLayerDomain;
  polygons: LocalPolygonData[];
  lines: LocalLineData[];
  points: LocalPointData[];
  totalFeatures: number;
  heightRealCount: number;
  heightMissingCount: number;
  cotaMdsInvalidCount?: number;
  cotaMdsTerrainUnavailableCount?: number;
  cotaMdsEstimateCount?: number;
  treeStandardSymbolCount: number;
  sourceLayerIds: string[];
  sourceLabel: string;
}

function positionRingToLocal(ring: Position[], frame: LocalMetricFrame): LocalMetricPoint[] {
  const pts: LocalMetricPoint[] = [];
  for (const pos of ring) {
    if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) continue;
    pts.push(frame.wgs84ToLocal(pos[0], pos[1]));
  }
  return pts;
}

function resolveStableFeatureId(
  feat: Feature<Geometry>,
  props: Record<string, unknown>,
  layerId: string,
  origIndex: number,
): string {
  const candidates: unknown[] = [
    feat.id,
    props.OBJECTID,
    props.objectid,
    props.FID,
    props.fid,
    props.codArvore,
    props.codUnidadeEquipamentoUrbano,
    props.inscricao,
    props.inscricaoImobiliaria,
    props['@id'],
    props.id,
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return `${layerId}#${origIndex + 1}`;
}

function stripInternalProps(props: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    if (!k.startsWith('_geoarch')) {
      clean[k] = v;
    }
  }
  return clean;
}

function safeTurfArea(feat: Feature<Geometry>): number | null {
  try {
    const a = turf.area(feat);
    return Number.isFinite(a) ? a : null;
  } catch {
    return null;
  }
}

function safeTurfCentroid(feat: Feature<Geometry>): [number, number] | null {
  try {
    const c = turf.centroid(feat);
    const coords = c.geometry.coordinates;
    if (Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
      return [coords[0], coords[1]];
    }
  } catch {
    // ignore
  }
  return null;
}

function maybeSimplifyFeature(
  feat: Feature<Geometry>,
  toleranceDeg?: number,
): Feature<Geometry> {
  if (!toleranceDeg || toleranceDeg <= 0) return feat;
  const gType = feat.geometry?.type;
  if (
    gType !== 'Polygon' &&
    gType !== 'MultiPolygon' &&
    gType !== 'LineString' &&
    gType !== 'MultiLineString'
  ) {
    return feat;
  }
  try {
    const simplified = turf.simplify(feat, {
      tolerance: toleranceDeg,
      highQuality: false,
      mutate: false,
    });
    if (simplified?.geometry) {
      return simplified;
    }
  } catch {
    // Fallback para geometria original em caso de degeneração na simplificação
  }
  return feat;
}

function collectClippedGeometryForLayers(
  layers: GeoLayer[],
  studyPoly: Feature<Polygon | MultiPolygon>,
  frame: LocalMetricFrame,
  targetDomain: ExplodedLayerDomain,
  discId: string,
  discLabel: string,
  terrainMeshData?: TerrainMeshGridData | null,
  options?: {
    clipToStudyArea?: boolean;
    simplifyToleranceDeg?: number;
  },
): {
  polygons: LocalPolygonData[];
  lines: LocalLineData[];
  points: LocalPointData[];
  heightRealCount: number;
  heightMissingCount: number;
  cotaMdsInvalidCount: number;
  cotaMdsTerrainUnavailableCount: number;
  cotaMdsEstimateCount: number;
  treeStandardSymbolCount: number;
} {
  const polygons: LocalPolygonData[] = [];
  const lines: LocalLineData[] = [];
  const points: LocalPointData[] = [];
  let heightRealCount = 0;
  let heightMissingCount = 0;
  let cotaMdsInvalidCount = 0;
  let cotaMdsTerrainUnavailableCount = 0;
  let cotaMdsEstimateCount = 0;
  let treeStandardSymbolCount = 0;

  let studyBbox: [number, number, number, number] | null = null;
  try {
    const b = turf.bbox(studyPoly);
    if (b.length === 4 && b.every(Number.isFinite)) {
      studyBbox = [b[0], b[1], b[2], b[3]];
    }
  } catch {
    studyBbox = null;
  }

  for (const layer of layers) {
    const origIndexMap = new Map<Feature<Geometry>, number>();
    layer.data.features.forEach((f, idx) => origIndexMap.set(f, idx));

    const sourceOrigin = resolveLayerSourceOrigin(layer);
    const sourceLabel = getSourceOriginLabel(sourceOrigin);
    const filtered = filterFeatureCollection(layer.data, layer.filter);

    for (let fIdx = 0; fIdx < filtered.features.length; fIdx++) {
      const feat = filtered.features[fIdx];
      if (!feat.geometry) continue;
      const origFeatureIndex = origIndexMap.get(feat) ?? fIdx;
      const props = (feat.properties ?? {}) as Record<string, unknown>;
      const cleanProps = stripInternalProps(props);
      const gType = feat.geometry.type;

      // Em camadas combinadas do OSM ("Áreas Verdes e Árvores"), separa árvores pontuais das áreas poligonais
      if (targetDomain === 'trees' && gType !== 'Point' && gType !== 'MultiPoint') {
        continue;
      }
      if (targetDomain === 'green' && (gType === 'Point' || gType === 'MultiPoint')) {
        continue;
      }

      const featureId = resolveStableFeatureId(feat, props, layer.id, origFeatureIndex);
      const pickKey = `${discId}::${layer.id}::${origFeatureIndex}`;
      const baseMeta = {
        pickKey,
        discId,
        discLabel,
        domain: targetDomain,
        layerId: layer.id,
        layerName: layer.name,
        featureId,
        featureIndex: origFeatureIndex,
        sourceOrigin,
        sourceLabel,
        sourceName: layer.metadata.sourceName,
        loadedAt: layer.metadata.loadedAt || '',
        serviceUrl: layer.metadata.serviceUrl,
        arcgisLayerId: layer.metadata.arcgisLayerId,
        fieldAliases: layer.metadata.fieldAliases,
        properties: cleanProps,
        originalFeature: feat,
      };

      const processedFeat = maybeSimplifyFeature(feat, options?.simplifyToleranceDeg);
      const shouldClip = options?.clipToStudyArea !== false;

      if (gType === 'Polygon' || gType === 'MultiPolygon') {
        const preClippedOrigArea =
          typeof props._geoarch_orig_area_m2 === 'number' &&
          Number.isFinite(props._geoarch_orig_area_m2)
            ? props._geoarch_orig_area_m2
            : null;
        const originalAreaM2 = preClippedOrigArea ?? safeTurfArea(feat);
        const clippedPolys = shouldClip
          ? clipPolygonToStudyArea(
              processedFeat as Feature<Polygon | MultiPolygon>,
              studyPoly,
              studyBbox,
            )
          : [processedFeat as Feature<Polygon | MultiPolygon>];

        for (const cp of clippedPolys) {
          const cpAreaM2 = safeTurfArea(cp);
          const cpWasClipped =
            Boolean(props._geoarch_clipped) ||
            (originalAreaM2 !== null &&
              cpAreaM2 !== null &&
              cpAreaM2 < originalAreaM2 * 0.999);

          const flat = turf.flatten(cp);
          for (const piece of flat.features) {
            if (piece.geometry.type !== 'Polygon') continue;
            const localRings = piece.geometry.coordinates
              .map((r) => positionRingToLocal(r, frame))
              .filter((r) => r.length >= 3);
            if (localRings.length === 0) continue;

            const pieceAreaM2 = safeTurfArea(piece);
            const centroidWgs84 = safeTurfCentroid(piece);
            const pickMeta: PickableFeatureMeta = {
              ...baseMeta,
              clippedFeature: piece,
              wasClipped: cpWasClipped,
              originalAreaM2,
              clippedAreaM2: pieceAreaM2,
              lengthM: null,
              centroidWgs84,
            };

            let heightM: number | null = null;
            let heightSource: 'registered' | 'estimated' | 'missing' = 'missing';
            let volumetryStatus: BuildingVolumetryStatus | undefined;
            let cotaMdsM: number | null | undefined;
            let terrainBaseM: number | null | undefined;
            let terrainMinM: number | null | undefined;
            let terrainMaxM: number | null | undefined;
            let volumetryNote: string | undefined;

            if (targetDomain === 'buildings') {
              const hInfo = resolveBuildingHeightInfo(props, layer.style, {
                feature: feat,
                terrainMeshData,
              });
              heightM = hInfo.heightM;
              heightSource = hInfo.source;
              volumetryStatus = hInfo.volumetryStatus;
              cotaMdsM = hInfo.cotaMdsM;
              terrainBaseM = hInfo.terrainBaseM;
              terrainMinM = hInfo.terrainMinM;
              terrainMaxM = hInfo.terrainMaxM;
              volumetryNote = hInfo.volumetryNote;
              if (heightM !== null) {
                heightRealCount += 1;
                if (volumetryStatus === 'estimated-datum-unconfirmed') {
                  cotaMdsEstimateCount += 1;
                }
              } else {
                heightMissingCount += 1;
                if (volumetryStatus === 'invalid-negative-or-zero') {
                  cotaMdsInvalidCount += 1;
                } else if (volumetryStatus === 'terrain-unavailable') {
                  cotaMdsTerrainUnavailableCount += 1;
                }
              }
            } else if (targetDomain === 'amenities') {
              // Equipamento em polígono: converte centroide para símbolo 3D + mantém pegada
              if (centroidWgs84) {
                const ptLocal = frame.wgs84ToLocal(centroidWgs84[0], centroidWgs84[1]);
                points.push({
                  point: ptLocal,
                  props: cleanProps,
                  treeHeightM: 7.2,
                  treeCrownDiameterM: 5.0,
                  treeUsesStandardSymbol: false,
                  treeSpecies: null,
                  amenityKind: classifyAmenitySymbolKind(props, layer.name),
                  pickMeta,
                });
              }
            }

            polygons.push({
              rings: localRings,
              props: cleanProps,
              heightM,
              heightSource,
              cotaMdsM,
              terrainBaseM,
              terrainMinM,
              terrainMaxM,
              volumetryStatus,
              volumetryNote,
              pickMeta,
            });
          }
        }
      } else if (gType === 'LineString' || gType === 'MultiLineString') {
        let origLenM: number | null = null;
        try {
          origLenM = turf.length(feat as Feature<LineString | MultiLineString>, {
            units: 'kilometers',
          }) * 1000;
        } catch {
          origLenM = null;
        }
        const clippedLines: Feature<LineString>[] = shouldClip
          ? clipLineToStudyArea(
              processedFeat as Feature<LineString | MultiLineString>,
              studyPoly,
              studyBbox,
            )
          : processedFeat.geometry.type === 'LineString'
            ? [processedFeat as Feature<LineString>]
            : processedFeat.geometry.type === 'MultiLineString'
              ? processedFeat.geometry.coordinates.map((coords) => ({
                  type: 'Feature',
                  properties: processedFeat.properties,
                  geometry: {type: 'LineString', coordinates: coords},
                }))
              : [];
        for (const cl of clippedLines) {
          const pts = positionRingToLocal(cl.geometry.coordinates, frame);
          if (pts.length >= 2) {
            let clippedLenM: number | null = null;
            try {
              clippedLenM = turf.length(cl, {units: 'kilometers'}) * 1000;
            } catch {
              clippedLenM = null;
            }
            const wasClipped =
              origLenM !== null &&
              clippedLenM !== null &&
              clippedLenM < origLenM * 0.999;

            lines.push({
              points: pts,
              props: cleanProps,
              pickMeta: {
                ...baseMeta,
                clippedFeature: cl,
                wasClipped,
                originalAreaM2: null,
                clippedAreaM2: null,
                lengthM: clippedLenM,
                centroidWgs84: safeTurfCentroid(cl),
              },
            });
          }
        }
      } else if (gType === 'Point' || gType === 'MultiPoint') {
        const clippedPts: Feature<Point>[] = shouldClip
          ? clipPointsToStudyArea(
              processedFeat as Feature<Point | MultiPoint>,
              studyPoly,
              studyBbox,
            )
          : processedFeat.geometry.type === 'Point'
            ? [processedFeat as Feature<Point>]
            : processedFeat.geometry.type === 'MultiPoint'
              ? processedFeat.geometry.coordinates.map((coords) => ({
                  type: 'Feature',
                  properties: processedFeat.properties,
                  geometry: {type: 'Point', coordinates: coords},
                }))
              : [];
        for (const pt of clippedPts) {
          const [lng, lat] = pt.geometry.coordinates;
          const localPt = frame.wgs84ToLocal(lng, lat);
          const treeAttr = resolveTreeAttributes(props);
          if (targetDomain === 'trees' && treeAttr.usesStandardSymbol) {
            treeStandardSymbolCount += 1;
          }
          points.push({
            point: localPt,
            props: cleanProps,
            treeHeightM: treeAttr.heightM,
            treeCrownDiameterM: treeAttr.crownDiameterM,
            treeUsesStandardSymbol: treeAttr.usesStandardSymbol,
            treeSpecies: treeAttr.species,
            amenityKind: classifyAmenitySymbolKind(props, layer.name),
            pickMeta: {
              ...baseMeta,
              clippedFeature: pt,
              wasClipped: false,
              originalAreaM2: null,
              clippedAreaM2: null,
              lengthM: null,
              centroidWgs84: [lng, lat],
            },
          });
        }
      }
    }
  }

  return {
    polygons,
    lines,
    points,
    heightRealCount,
    heightMissingCount,
    cotaMdsInvalidCount,
    cotaMdsTerrainUnavailableCount,
    cotaMdsEstimateCount,
    treeStandardSymbolCount,
  };
}

function summarizeSourcesLabel(layers: GeoLayer[]): string {
  if (layers.length === 0) return 'Sem dados';
  const labels = Array.from(
    new Set(layers.map((l) => getSourceOriginLabel(resolveLayerSourceOrigin(l)))),
  );
  return labels.join(' + ');
}

export function buildExplodedDiscsAndDatasets(
  layers: GeoLayer[],
  studyFeature: Feature<Polygon | MultiPolygon>,
  existingDiscs?: ExplodedDiscConfig[],
  terrainMeshData?: TerrainMeshGridData | null,
  options?: {
    clipToStudyArea?: boolean;
    simplifyToleranceDeg?: number;
  },
): {
  frame: LocalMetricFrame;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
} {
  const frame = createLocalMetricFrame(studyFeature);
  const existingMap = new Map<string, ExplodedDiscConfig>(
    (existingDiscs ?? []).map((d) => [d.id, d]),
  );

  const loadedVectorLayers = layers.filter(
    (l) =>
      !l.isStudyArea &&
      l.kind !== 'wms' &&
      l.id !== 'layer-isochrones' &&
      l.id !== 'layer-isochrones-comparison' &&
      l.id !== 'layer-accessibility-highlight' &&
      (l.kind === 'vector' || l.isConnected) &&
      l.data.features.length > 0,
  );

  const discs: ExplodedDiscConfig[] = [];
  const datasetsByDiscId: Record<string, DiscClippedDataset> = {};

  // 1. Os 8 slots arquitetônicos principais
  for (const slot of EXPLODED_BASE_SLOTS) {
    const matchingLayers = loadedVectorLayers.filter((l) => {
      if (isCompatibleUserLayer(l)) return false;
      const d = inferDomainForLayer(l);
      if (slot.domain === 'trees' && d === 'green') {
        // Áreas Verdes e Árvores (OSM) contém pontos de árvores
        return l.data.features.some(
          (f) => f.geometry?.type === 'Point' || f.geometry?.type === 'MultiPoint',
        );
      }
      return d === slot.domain;
    });

    const clipped = collectClippedGeometryForLayers(
      matchingLayers,
      studyFeature,
      frame,
      slot.domain,
      slot.id,
      slot.label,
      terrainMeshData,
      options,
    );

    const featureCount =
      clipped.polygons.length + clipped.lines.length + clipped.points.length;
    const hasData = matchingLayers.length > 0 && featureCount > 0;
    const prev = existingMap.get(slot.id);
    const sourceLabel = summarizeSourcesLabel(matchingLayers);

    const disc: ExplodedDiscConfig = {
      id: slot.id,
      domain: slot.domain,
      label: slot.label,
      sourceLayerId: matchingLayers[0]?.id ?? null,
      sourceLayerIds: matchingLayers.map((l) => l.id),
      sourceLabel: hasData
        ? sourceLabel
        : matchingLayers.length > 0
          ? `${sourceLabel} (0 na área)`
          : 'Sem dados',
      featureCount,
      hasData,
      visible: prev ? prev.visible : hasData,
      color: prev ? prev.color : slot.defaultColor,
      opacity: prev ? prev.opacity : slot.defaultOpacity,
      offsetY: prev ? prev.offsetY : 0,
      order: prev ? prev.order : slot.defaultOrder,
      showOutlines: prev ? prev.showOutlines : true,
      lineWidthM: prev ? prev.lineWidthM : slot.lineWidthM,
      isUserLayer: false,
      heightMissingCount: clipped.heightMissingCount,
      heightRealCount: clipped.heightRealCount,
      cotaMdsInvalidCount: clipped.cotaMdsInvalidCount,
      cotaMdsTerrainUnavailableCount: clipped.cotaMdsTerrainUnavailableCount,
      cotaMdsEstimateCount: clipped.cotaMdsEstimateCount,
    };

    discs.push(disc);
    datasetsByDiscId[slot.id] = {
      discId: slot.id,
      domain: slot.domain,
      polygons: clipped.polygons,
      lines: clipped.lines,
      points: clipped.points,
      totalFeatures: featureCount,
      heightRealCount: clipped.heightRealCount,
      heightMissingCount: clipped.heightMissingCount,
      cotaMdsInvalidCount: clipped.cotaMdsInvalidCount,
      cotaMdsTerrainUnavailableCount: clipped.cotaMdsTerrainUnavailableCount,
      cotaMdsEstimateCount: clipped.cotaMdsEstimateCount,
      treeStandardSymbolCount: clipped.treeStandardSymbolCount,
      sourceLayerIds: matchingLayers.map((l) => l.id),
      sourceLabel: disc.sourceLabel,
    };
  }

  // 2. Camadas compatíveis carregadas pelo usuário (arquivos locais, desenhos, zoneamento, buffers)
  const userLayers = loadedVectorLayers.filter(isCompatibleUserLayer);
  userLayers.forEach((layer, idx) => {
    const discId = `user-${layer.id}`;
    const inferredDomain = inferDomainForLayer(layer);
    const clipped = collectClippedGeometryForLayers(
      [layer],
      studyFeature,
      frame,
      inferredDomain,
      discId,
      layer.name,
      terrainMeshData,
      options,
    );
    const featureCount =
      clipped.polygons.length + clipped.lines.length + clipped.points.length;
    const hasData = featureCount > 0;
    const prev = existingMap.get(discId);
    const sourceLabel = getSourceOriginLabel(resolveLayerSourceOrigin(layer));

    const disc: ExplodedDiscConfig = {
      id: discId,
      domain: inferredDomain,
      label: layer.name,
      sourceLayerId: layer.id,
      sourceLayerIds: [layer.id],
      sourceLabel: hasData ? sourceLabel : `${sourceLabel} (0 na área)`,
      featureCount,
      hasData,
      visible: prev ? prev.visible : hasData && layer.visible,
      color: prev ? prev.color : layer.style.fillColor || '#0f766e',
      opacity: prev ? prev.opacity : Math.max(0.35, layer.style.opacity),
      offsetY: prev ? prev.offsetY : 0,
      order: prev ? prev.order : EXPLODED_BASE_SLOTS.length + idx,
      showOutlines: prev ? prev.showOutlines : true,
      lineWidthM: prev ? prev.lineWidthM : 2.2,
      isUserLayer: true,
      heightMissingCount: clipped.heightMissingCount,
      heightRealCount: clipped.heightRealCount,
      cotaMdsInvalidCount: clipped.cotaMdsInvalidCount,
      cotaMdsTerrainUnavailableCount: clipped.cotaMdsTerrainUnavailableCount,
      cotaMdsEstimateCount: clipped.cotaMdsEstimateCount,
    };

    discs.push(disc);
    datasetsByDiscId[discId] = {
      discId,
      domain: inferredDomain,
      polygons: clipped.polygons,
      lines: clipped.lines,
      points: clipped.points,
      totalFeatures: featureCount,
      heightRealCount: clipped.heightRealCount,
      heightMissingCount: clipped.heightMissingCount,
      cotaMdsInvalidCount: clipped.cotaMdsInvalidCount,
      cotaMdsTerrainUnavailableCount: clipped.cotaMdsTerrainUnavailableCount,
      cotaMdsEstimateCount: clipped.cotaMdsEstimateCount,
      treeStandardSymbolCount: clipped.treeStandardSymbolCount,
      sourceLayerIds: [layer.id],
      sourceLabel: disc.sourceLabel,
    };
  });

  discs.sort((a, b) => a.order - b.order);

  return {frame, discs, datasetsByDiscId};
}

/**
 * Calcula a elevação vertical (Y em metros virtuais) de cada disco na cena 3D.
 * Transformação estritamente visual que não altera os metadados reais de altitude.
 */
export function computeDiscTargetY(
  disc: ExplodedDiscConfig,
  allDiscs: ExplodedDiscConfig[],
  settings: Exploded3DSettings,
): number {
  const orderedWithData = [...allDiscs]
    .filter((d) => d.hasData)
    .sort((a, b) => a.order - b.order);
  const rank = orderedWithData.findIndex((d) => d.id === disc.id);
  const effectiveRank = rank >= 0 ? rank : disc.order;

  if (!settings.isExploded) {
    // Empilhamento compacto com 0.35 m por camada para evitar z-fighting mantendo aparência unificada
    return effectiveRank * 0.35 + disc.offsetY;
  }

  return effectiveRank * settings.globalSeparation + disc.offsetY;
}
