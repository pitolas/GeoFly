import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, Geometry, Polygon, MultiPolygon} from 'geojson';
import type {
  ArcGisRendererInfo,
  AttributeFilter,
  CategoryRule,
  GraduatedBreak,
  IsochroneReachBandArea,
} from '../types/geoarch';
import {analyzeIsochroneReachAreas} from './isochroneGeometry';

export interface FeatureMetrics {
  geometryType: string;
  areaM2: number | null;
  areaHa: number | null;
  perimeterM: number | null;
  lengthM: number | null;
  centroid: [number, number] | null;
  bbox: [number, number, number, number] | null;
}

export interface LayerStats {
  totalFeatures: number;
  points: number;
  lines: number;
  polygons: number;
  totalAreaM2: number;
  totalAreaHa: number;
  totalAreaKm2: number;
  totalLengthM: number;
  heightRegisteredCount: number;
  heightEstimatedFromLevelsCount: number;
  heightMissingCount: number;
  maxHeightM: number | null;
  avgHeightM: number | null;
  attributeKeys: string[];
  topCategories: {label: string; count: number}[];
  isIsochroneAnalysis: boolean;
  geometryValid: boolean;
  geometryValidationWarnings: string[];
  reachableUnionAreaM2: number | null;
  reachableUnionAreaHa: number | null;
  reachableUnionAreaKm2: number | null;
  reachBands: IsochroneReachBandArea[];
  naiveSumAuditM2: number | null;
}

const CATEGORICAL_PALETTE = [
  '#0f766e',
  '#0284c7',
  '#d97706',
  '#7c3aed',
  '#dc2626',
  '#15803d',
  '#db2777',
  '#4f46e5',
  '#b45309',
  '#0891b2',
  '#65a30d',
  '#9333ea',
  '#e11d48',
  '#2563eb',
  '#ca8a04',
  '#059669',
  '#c026d3',
  '#ea580c',
  '#4338ca',
  '#475569',
];

function deterministicColorForKey(key: string, index: number): string {
  if (index < CATEGORICAL_PALETTE.length) {
    return CATEGORICAL_PALETTE[index];
  }
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue}, 65%, 45%)`;
}

const GRADUATED_PALETTE = ['#ccfbf1', '#5eead4', '#14b8a6', '#0f766e', '#134e4a'];

export function computeFeatureMetrics(feature: Feature<Geometry>): FeatureMetrics {
  const geomType = feature.geometry?.type ?? 'Desconhecido';
  let areaM2: number | null = null;
  let areaHa: number | null = null;
  let perimeterM: number | null = null;
  let lengthM: number | null = null;

  try {
    if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
      areaM2 = turf.area(feature);
      areaHa = areaM2 / 10000;
      const line = turf.polygonToLine(feature as Feature<Polygon | MultiPolygon>);
      perimeterM = turf.length(line, {units: 'meters'});
    } else if (geomType === 'LineString' || geomType === 'MultiLineString') {
      lengthM = turf.length(feature, {units: 'meters'});
    }
  } catch {
    // Geometria inválida ou degenerada
  }

  let centroid: [number, number] | null = null;
  try {
    const c = turf.centroid(feature);
    centroid = [c.geometry.coordinates[0], c.geometry.coordinates[1]];
  } catch {
    centroid = null;
  }

  let bbox: [number, number, number, number] | null = null;
  try {
    const b = turf.bbox(feature);
    if (b.every((n) => Number.isFinite(n))) {
      bbox = [b[0], b[1], b[2], b[3]];
    }
  } catch {
    bbox = null;
  }

  return {
    geometryType: geomType,
    areaM2,
    areaHa,
    perimeterM,
    lengthM,
    centroid,
    bbox,
  };
}

export function parseNumericHeight(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(',', '.').replace(/[^\d.]/g, '');
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export function resolveFeatureHeight(
  props: Record<string, unknown> | null | undefined,
  heightField: string,
  levelsField: string,
  floorHeight: number,
): {height: number | null; source: 'registered' | 'estimated' | 'missing'} {
  if (!props) return {height: null, source: 'missing'};

  // Se já passou pelo pipeline altimétrico (cotaMDS - terreno base DEM), respeitar validação rigorosa
  if (typeof props._geoarch_volumetry_status === 'string') {
    if (
      props._geoarch_has_height === true &&
      typeof props._geoarch_height === 'number' &&
      Number.isFinite(props._geoarch_height) &&
      props._geoarch_height > 0
    ) {
      return {
        height: Number(props._geoarch_height.toFixed(2)),
        source: props._geoarch_volumetry_is_estimate ? 'estimated' : 'registered',
      };
    }
    return {height: null, source: 'missing'};
  }

  // Nunca interpretar cotaMDS diretamente como altura relativa sem subtrair o terreno base
  const hasCotaMdsKey = Object.keys(props).some((k) => {
    const low = k.toLowerCase();
    return low === 'cotamds' || low === 'cota_mds';
  });
  if (hasCotaMdsKey) {
    return {height: null, source: 'missing'};
  }

  const normalizedHeightField = heightField.trim().toLowerCase();
  if (normalizedHeightField !== 'cotamds' && normalizedHeightField !== 'cota_mds') {
    const direct = parseNumericHeight(props[heightField]);
    if (direct !== null) {
      return {height: direct, source: 'registered'};
    }
  }

  const altMed = parseNumericHeight(props.alt_med);
  if (altMed !== null) {
    return {height: altMed, source: 'registered'};
  }

  const levels = parseNumericHeight(props[levelsField]);
  if (levels !== null) {
    return {height: Number((levels * floorHeight).toFixed(2)), source: 'estimated'};
  }
  return {height: null, source: 'missing'};
}

export function computeLayerStats(
  fc: FeatureCollection<Geometry>,
  heightField = 'height',
  levelsField = 'building:levels',
  floorHeight = 3.0,
  categoryField?: string,
  options?: {isIsochroneLayer?: boolean},
): LayerStats {
  let points = 0;
  let lines = 0;
  let polygons = 0;
  let totalAreaM2 = 0;
  let totalLengthM = 0;
  let heightRegisteredCount = 0;
  let heightEstimatedFromLevelsCount = 0;
  let heightMissingCount = 0;
  const heights: number[] = [];
  const keySet = new Set<string>();
  const categoryCounter = new Map<string, number>();

  const hasIsochroneProps = fc.features.some(
    (f) =>
      (typeof f.properties?.contour === 'number' ||
        typeof f.properties?.contour_minutes === 'number') &&
      (f.properties?.costing === 'pedestrian' ||
        f.properties?.metric === 'time' ||
        typeof f.properties?.diff_zone === 'string' ||
        typeof f.properties?.scenario_key === 'string'),
  );
  const isIsochroneAnalysis = Boolean(options?.isIsochroneLayer || hasIsochroneProps);

  for (const f of fc.features) {
    const g = f.geometry?.type;
    if (g === 'Point' || g === 'MultiPoint') points++;
    else if (g === 'LineString' || g === 'MultiLineString') {
      lines++;
      try {
        totalLengthM += turf.length(f, {units: 'meters'});
      } catch {
        // ignore
      }
    } else if (g === 'Polygon' || g === 'MultiPolygon') {
      polygons++;
      if (!isIsochroneAnalysis) {
        try {
          totalAreaM2 += turf.area(f);
        } catch {
          // ignore
        }
      }
    }

    const props = (f.properties ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(props)) {
      if (!k.startsWith('_geoarch')) {
        keySet.add(k);
      }
    }

    const hInfo = resolveFeatureHeight(props, heightField, levelsField, floorHeight);
    if (hInfo.source === 'registered' && hInfo.height !== null) {
      heightRegisteredCount++;
      heights.push(hInfo.height);
    } else if (hInfo.source === 'estimated' && hInfo.height !== null) {
      heightEstimatedFromLevelsCount++;
      heights.push(hInfo.height);
    } else {
      heightMissingCount++;
    }

    const catKey =
      categoryField && props[categoryField] !== undefined && props[categoryField] !== null
        ? String(props[categoryField])
        : props.building
          ? String(props.building)
          : props.highway
            ? String(props.highway)
            : props.leisure
              ? String(props.leisure)
              : props.amenity
                ? String(props.amenity)
                : '';

    if (catKey) {
      categoryCounter.set(catKey, (categoryCounter.get(catKey) ?? 0) + 1);
    }
  }

  let geometryValid = true;
  let geometryValidationWarnings: string[] = [];
  let reachableUnionAreaM2: number | null = null;
  let reachableUnionAreaHa: number | null = null;
  let reachableUnionAreaKm2: number | null = null;
  let reachBands: IsochroneReachBandArea[] = [];
  let naiveSumAuditM2: number | null = null;

  if (isIsochroneAnalysis && polygons > 0) {
    const reach = analyzeIsochroneReachAreas(fc);
    geometryValid = reach.geometryValid;
    geometryValidationWarnings = reach.validation.warnings;
    naiveSumAuditM2 = reach.naiveSumAuditM2;
    reachBands = reach.bands;
    if (reach.geometryValid) {
      totalAreaM2 = reach.totalReachableAreaM2;
      reachableUnionAreaM2 = reach.totalReachableAreaM2;
      reachableUnionAreaHa = reach.totalReachableAreaHa;
      reachableUnionAreaKm2 = reach.totalReachableAreaKm2;
    } else {
      totalAreaM2 = 0;
    }
  }

  const maxHeightM = heights.length > 0 ? Math.max(...heights) : null;
  const avgHeightM =
    heights.length > 0 ? Number((heights.reduce((a, b) => a + b, 0) / heights.length).toFixed(2)) : null;

  const topCategories = Array.from(categoryCounter.entries())
    .map(([label, count]) => ({label, count}))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    totalFeatures: fc.features.length,
    points,
    lines,
    polygons,
    totalAreaM2,
    totalAreaHa: totalAreaM2 / 10000,
    totalAreaKm2: totalAreaM2 / 1_000_000,
    totalLengthM,
    heightRegisteredCount,
    heightEstimatedFromLevelsCount,
    heightMissingCount,
    maxHeightM,
    avgHeightM,
    attributeKeys: Array.from(keySet).sort(),
    topCategories,
    isIsochroneAnalysis,
    geometryValid,
    geometryValidationWarnings,
    reachableUnionAreaM2,
    reachableUnionAreaHa,
    reachableUnionAreaKm2,
    reachBands,
    naiveSumAuditM2,
  };
}

export function filterFeatureCollection(
  fc: FeatureCollection<Geometry>,
  filter: AttributeFilter,
): FeatureCollection<Geometry> {
  if (!filter.enabled || !filter.field) return fc;

  const filtered = fc.features.filter((f) => {
    const raw = f.properties?.[filter.field];
    const strVal = raw === undefined || raw === null ? '' : String(raw);
    const target = filter.value;

    switch (filter.operator) {
      case '=':
        return strVal.toLowerCase() === target.toLowerCase();
      case '!=':
        return strVal.toLowerCase() !== target.toLowerCase();
      case 'contains':
        return strVal.toLowerCase().includes(target.toLowerCase());
      case '>': {
        const a = Number.parseFloat(strVal);
        const b = Number.parseFloat(target);
        return Number.isFinite(a) && Number.isFinite(b) && a > b;
      }
      case '<': {
        const a = Number.parseFloat(strVal);
        const b = Number.parseFloat(target);
        return Number.isFinite(a) && Number.isFinite(b) && a < b;
      }
      default:
        return true;
    }
  });

  return {
    type: 'FeatureCollection',
    features: filtered,
  };
}

export function generateCategoryRules(
  fc: FeatureCollection<Geometry>,
  field: string,
  maxRules = 24,
): CategoryRule[] {
  if (!field) return [];
  const counts = new Map<string, number>();
  for (const f of fc.features) {
    const val = f.properties?.[field];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      const key = String(val).trim();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const sorted = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxRules);

  return sorted.map(([value], index) => ({
    value,
    label: value,
    color: deterministicColorForKey(value, index),
  }));
}

/**
 * Gera regras categorizadas para camadas como Zoneamento Urbanístico (PDU 2018),
 * priorizando cores oficiais do drawingInfo.renderer do ArcGIS REST quando disponíveis
 * e preservando integralmente o código oficial (sigla).
 */
export function buildCategorizedRulesFromArcGis(
  fc: FeatureCollection<Geometry>,
  field: string,
  renderer?: ArcGisRendererInfo | null,
  labelField?: string,
): CategoryRule[] {
  if (!field) return [];
  const rendererMap = new Map<string, {color: string; label: string}>();
  if (renderer?.type === 'uniqueValue') {
    for (const rule of renderer.rules) {
      if (rule.value) {
        rendererMap.set(rule.value.trim(), {color: rule.color, label: rule.label});
      }
    }
  }

  const valueMeta = new Map<string, {count: number; extraLabel: string}>();
  for (const f of fc.features) {
    const rawVal = f.properties?.[field];
    if (rawVal === undefined || rawVal === null) continue;
    const key = String(rawVal).trim();
    if (!key) continue;
    const rawExtra = labelField ? f.properties?.[labelField] : undefined;
    const extraLabel =
      rawExtra !== undefined && rawExtra !== null ? String(rawExtra).trim() : '';
    const prev = valueMeta.get(key);
    valueMeta.set(key, {
      count: (prev?.count ?? 0) + 1,
      extraLabel: prev?.extraLabel || extraLabel,
    });
  }

  const entries = Array.from(valueMeta.entries()).sort((a, b) => b[1].count - a[1].count);
  const usedColors = new Set<string>();
  const rules: CategoryRule[] = [];

  for (let i = 0; i < entries.length; i++) {
    const [val, meta] = entries[i];
    const fromRenderer = rendererMap.get(val);
    let color = fromRenderer?.color;
    if (!color || usedColors.has(color)) {
      let candidateIdx = i;
      while (usedColors.has(deterministicColorForKey(val, candidateIdx))) {
        candidateIdx++;
      }
      color = fromRenderer?.color && !usedColors.has(fromRenderer.color)
        ? fromRenderer.color
        : deterministicColorForKey(val, candidateIdx);
    }
    usedColors.add(color);

    let label = val;
    if (meta.extraLabel && meta.extraLabel !== val) {
      label = `${val} — ${meta.extraLabel}`;
    } else if (fromRenderer?.label && fromRenderer.label !== val) {
      label = fromRenderer.label.includes(val)
        ? fromRenderer.label
        : `${val} — ${fromRenderer.label}`;
    }

    rules.push({
      value: val,
      label,
      color,
    });
  }

  return rules;
}

export function generateGraduatedBreaks(
  fc: FeatureCollection<Geometry>,
  field: string,
  classes = 5,
): GraduatedBreak[] {
  if (!field) return [];
  const nums: number[] = [];
  for (const f of fc.features) {
    const parsed = parseNumericHeight(f.properties?.[field]);
    if (parsed !== null) nums.push(parsed);
  }
  if (nums.length === 0) return [];

  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (min === max) {
    return [{min, max, color: GRADUATED_PALETTE[2], label: `${min.toFixed(1)}`}];
  }

  const step = (max - min) / classes;
  const breaks: GraduatedBreak[] = [];
  for (let i = 0; i < classes; i++) {
    const bMin = min + i * step;
    const bMax = i === classes - 1 ? max : min + (i + 1) * step;
    breaks.push({
      min: Number(bMin.toFixed(2)),
      max: Number(bMax.toFixed(2)),
      color: GRADUATED_PALETTE[i % GRADUATED_PALETTE.length],
      label: `${bMin.toFixed(1)} – ${bMax.toFixed(1)}`,
    });
  }
  return breaks;
}

export function createBufferFeature(
  feature: Feature<Geometry>,
  radiusMeters: number,
): Feature<Polygon | MultiPolygon> | null {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) return null;
  try {
    const buffered = turf.buffer(feature, radiusMeters, {units: 'meters'});
    if (!buffered) return null;
    buffered.properties = {
      ...(feature.properties ?? {}),
      _geoarch_kind: 'buffer',
      buffer_metros: radiusMeters,
    };
    return buffered as Feature<Polygon | MultiPolygon>;
  } catch {
    return null;
  }
}

export function computeBbox(fc: FeatureCollection<Geometry>): [number, number, number, number] | null {
  if (!fc.features.length) return null;
  try {
    const b = turf.bbox(fc);
    if (b.every((n) => Number.isFinite(n))) {
      return [b[0], b[1], b[2], b[3]];
    }
    return null;
  } catch {
    return null;
  }
}

export function computeDistanceMeters(coords: [number, number][]): number {
  if (coords.length < 2) return 0;
  try {
    const line = turf.lineString(coords);
    return turf.length(line, {units: 'meters'});
  } catch {
    return 0;
  }
}

export function computePolygonAreaAndPerimeter(coords: [number, number][]): {
  areaM2: number;
  perimeterM: number;
} {
  if (coords.length < 3) return {areaM2: 0, perimeterM: 0};
  try {
    const closed = [...coords, coords[0]];
    const poly = turf.polygon([closed]);
    const areaM2 = turf.area(poly);
    const perimeterM = turf.length(turf.lineString(closed), {units: 'meters'});
    return {areaM2, perimeterM};
  } catch {
    return {areaM2: 0, perimeterM: 0};
  }
}
