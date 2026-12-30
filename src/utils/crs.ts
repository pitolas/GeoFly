import proj4 from 'proj4';
import type {Feature, FeatureCollection, Geometry, Position} from 'geojson';
import type {CoordinateSystem} from '../types/geoarch';

// Definição oficial SIRGAS 2000 / UTM zona 24S (EPSG:31984), Web Mercator (EPSG:3857) e WGS 84 (EPSG:4326)
const EPSG_4326 = 'EPSG:4326';
const EPSG_31984 = '+proj=utm +zone=24 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs';
const EPSG_3857 = '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs';

proj4.defs(EPSG_4326, '+proj=longlat +datum=WGS84 +no_defs +type=crs');
proj4.defs('EPSG:31984', EPSG_31984);
proj4.defs('EPSG:3857', EPSG_3857);

export interface UtmCoords {
  easting: number;
  northing: number;
  zone: string;
}

export function wgs84ToSirgasUtm24S(lng: number, lat: number): UtmCoords {
  const [easting, northing] = proj4(EPSG_4326, 'EPSG:31984', [lng, lat]);
  return {
    easting,
    northing,
    zone: '24S',
  };
}

export function sirgasUtm24SToWgs84(easting: number, northing: number): [number, number] {
  const [lng, lat] = proj4('EPSG:31984', EPSG_4326, [easting, northing]);
  return [lng, lat];
}

export function isGeographicWgs84Coord(lng: number, lat: number): boolean {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function extractFirstPosition(geom: Geometry | null | undefined): Position | null {
  if (!geom) return null;
  switch (geom.type) {
    case 'Point':
      return geom.coordinates;
    case 'MultiPoint':
    case 'LineString':
      return geom.coordinates[0] ?? null;
    case 'MultiLineString':
    case 'Polygon':
      return geom.coordinates[0]?.[0] ?? null;
    case 'MultiPolygon':
      return geom.coordinates[0]?.[0]?.[0] ?? null;
    case 'GeometryCollection':
      for (const g of geom.geometries) {
        const p = extractFirstPosition(g);
        if (p) return p;
      }
      return null;
    default:
      return null;
  }
}

export type DetectedCrs = 'EPSG:4326' | 'EPSG:31984' | 'EPSG:3857' | 'unknown';

/**
 * Detecta se um GeoJSON está em coordenadas geográficas (WGS84) ou métricas (SIRGAS 2000 UTM 24S / WebMercator),
 * evitando interpretar coordenadas UTM (~360.000 E, ~7.750.000 N) como latitude/longitude.
 */
export function detectGeoJsonCoordSystem(
  fc: FeatureCollection<Geometry>,
  declaredWkid?: number | null,
): DetectedCrs {
  for (const f of fc.features) {
    const pt = extractFirstPosition(f.geometry);
    if (!pt || pt.length < 2) continue;
    const [x, y] = pt;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    if (isGeographicWgs84Coord(x, y)) {
      return 'EPSG:4326';
    }
    // Faixa típica SIRGAS 2000 UTM 24S (Espírito Santo: E ~250k-450k, N ~7.6M-7.9M)
    if (x >= 100_000 && x <= 900_000 && y >= 6_000_000 && y <= 10_000_000) {
      return 'EPSG:31984';
    }
    if (declaredWkid === 3857 || declaredWkid === 102100) {
      return 'EPSG:3857';
    }
    if (Math.abs(x) > 180 || Math.abs(y) > 90) {
      return declaredWkid === 31984 ? 'EPSG:31984' : 'EPSG:3857';
    }
  }

  if (declaredWkid === 31984) return 'EPSG:31984';
  if (declaredWkid === 3857 || declaredWkid === 102100) return 'EPSG:3857';
  if (declaredWkid === 4326 || declaredWkid === 4674) return 'EPSG:4326';
  return 'unknown';
}

function transformPos(pos: Position, fromEpsg: string, toEpsg: string): Position {
  const [x, y, ...rest] = pos;
  const [tx, ty] = proj4(fromEpsg, toEpsg, [x, y]);
  return rest.length > 0 ? [tx, ty, ...rest] : [tx, ty];
}

function transformGeometry(geom: Geometry, fromEpsg: string, toEpsg: string): Geometry {
  switch (geom.type) {
    case 'Point':
      return {type: 'Point', coordinates: transformPos(geom.coordinates, fromEpsg, toEpsg)};
    case 'MultiPoint':
      return {
        type: 'MultiPoint',
        coordinates: geom.coordinates.map((p) => transformPos(p, fromEpsg, toEpsg)),
      };
    case 'LineString':
      return {
        type: 'LineString',
        coordinates: geom.coordinates.map((p) => transformPos(p, fromEpsg, toEpsg)),
      };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) =>
          line.map((p) => transformPos(p, fromEpsg, toEpsg)),
        ),
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) =>
          ring.map((p) => transformPos(p, fromEpsg, toEpsg)),
        ),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) =>
          poly.map((ring) => ring.map((p) => transformPos(p, fromEpsg, toEpsg))),
        ),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geom.geometries.map((g) => transformGeometry(g, fromEpsg, toEpsg)),
      };
  }
}

export function reprojectFeatureCollection(
  fc: FeatureCollection<Geometry>,
  fromEpsg: 'EPSG:31984' | 'EPSG:3857' | 'EPSG:4326',
  toEpsg: 'EPSG:31984' | 'EPSG:3857' | 'EPSG:4326' = 'EPSG:4326',
): FeatureCollection<Geometry> {
  if (fromEpsg === toEpsg) return fc;
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) =>
      f.geometry
        ? {
            ...f,
            geometry: transformGeometry(f.geometry, fromEpsg, toEpsg),
          }
        : f,
    ),
  };
}

/**
 * Valida se o GeoJSON retornado está em WGS84 (EPSG:4326).
 * Se detectar coordenadas métricas UTM (EPSG:31984) ou WebMercator (EPSG:3857), reprojeta explicitamente para EPSG:4326.
 * Descarta geometrias corrompidas/fora da faixa geográfica após reprojeção.
 */
function normalizeRingCoords(ring: Position[]): Position[] {
  const validPts: Position[] = [];
  for (const pos of ring) {
    if (
      Array.isArray(pos) &&
      pos.length >= 2 &&
      isGeographicWgs84Coord(pos[0], pos[1])
    ) {
      validPts.push(pos);
    }
  }
  if (validPts.length < 3) return [];
  const first = validPts[0];
  const last = validPts[validPts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    validPts.push([...first]);
  }
  return validPts.length >= 4 ? validPts : [];
}

function sanitizeGeographicGeometry(geom: Geometry | null | undefined): Geometry | null {
  if (!geom) return null;
  switch (geom.type) {
    case 'Polygon': {
      const rings = geom.coordinates
        .map(normalizeRingCoords)
        .filter((r) => r.length >= 4);
      if (rings.length === 0) return null;
      return {type: 'Polygon', coordinates: rings};
    }
    case 'MultiPolygon': {
      const polys = geom.coordinates
        .map((poly) => poly.map(normalizeRingCoords).filter((r) => r.length >= 4))
        .filter((poly) => poly.length > 0);
      if (polys.length === 0) return null;
      return {type: 'MultiPolygon', coordinates: polys};
    }
    default:
      return geom;
  }
}

export function validateAndNormalizeToWgs84(
  fc: FeatureCollection<Geometry>,
  declaredWkid?: number | null,
): {
  data: FeatureCollection<Geometry>;
  detectedSourceCrs: DetectedCrs;
  reprojected: boolean;
  discardedInvalidCount: number;
} {
  const detected = detectGeoJsonCoordSystem(fc, declaredWkid);
  let normalized = fc;
  let reprojected = false;

  if (detected === 'EPSG:31984' || detected === 'EPSG:3857') {
    normalized = reprojectFeatureCollection(fc, detected, 'EPSG:4326');
    reprojected = true;
  }

  const validFeatures: Feature<Geometry>[] = [];
  let discardedInvalidCount = 0;

  for (const f of normalized.features) {
    const first = extractFirstPosition(f.geometry);
    if (!first || !isGeographicWgs84Coord(first[0], first[1])) {
      discardedInvalidCount += 1;
      continue;
    }
    const sanitizedGeom = sanitizeGeographicGeometry(f.geometry);
    if (!sanitizedGeom) {
      discardedInvalidCount += 1;
      continue;
    }
    validFeatures.push(
      sanitizedGeom === f.geometry ? f : {...f, geometry: sanitizedGeom},
    );
  }

  return {
    data: {type: 'FeatureCollection', features: validFeatures},
    detectedSourceCrs: detected,
    reprojected,
    discardedInvalidCount,
  };
}

/**
 * Calcula área planar em m² projetando os anéis para SIRGAS 2000 / UTM Zona 24S (EPSG:31984).
 */
export function computeUtm24SAreaM2(ringLngLat: Position[]): number {
  if (ringLngLat.length < 3) return 0;
  const utmPts = ringLngLat.map((p) => wgs84ToSirgasUtm24S(p[0], p[1]));
  let sum = 0;
  for (let i = 0; i < utmPts.length - 1; i++) {
    sum += utmPts[i].easting * utmPts[i + 1].northing - utmPts[i + 1].easting * utmPts[i].northing;
  }
  return Math.abs(sum) / 2;
}

export function formatCoordinates(lng: number, lat: number, crs: CoordinateSystem): string {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return '—';
  if (crs === 'EPSG:31984') {
    const utm = wgs84ToSirgasUtm24S(lng, lat);
    return `${utm.easting.toFixed(1)} E · ${utm.northing.toFixed(1)} N (UTM 24S)`;
  }
  return `${lat.toFixed(5)}°, ${lng.toFixed(5)}°`;
}

/**
 * Calcula resolução em metros/pixel e razão de escala cartográfica aproximada (96 DPI).
 */
export function computeMapScaleRatio(lat: number, zoom: number): {
  metersPerPixel: number;
  ratioDenominator: number;
  barMeters: number;
  barLabel: string;
  barWidthPx: number;
} {
  const earthCircumference = 40075016.686;
  const latRad = (lat * Math.PI) / 180;
  const metersPerPixel = (earthCircumference * Math.cos(latRad)) / (512 * Math.pow(2, zoom));

  // 1 pixel a 96 DPI ≈ 0.000264583 metros
  const ratioDenominator = Math.max(100, Math.round(metersPerPixel / 0.000264583));

  const targetBarPx = 90;
  const rawMeters = metersPerPixel * targetBarPx;
  const steps = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  let barMeters = steps[0];
  for (const s of steps) {
    if (s <= rawMeters * 1.35) {
      barMeters = s;
    }
  }
  const barWidthPx = Math.max(40, Math.min(130, Math.round(barMeters / metersPerPixel)));
  const barLabel = barMeters >= 1000 ? `${barMeters / 1000} km` : `${barMeters} m`;

  return {
    metersPerPixel,
    ratioDenominator,
    barMeters,
    barLabel,
    barWidthPx,
  };
}
