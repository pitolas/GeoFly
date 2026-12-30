import type {Feature, FeatureCollection, Geometry} from 'geojson';
import type {ElevationSample} from '../types/geoarch';

export interface GeocodingResult {
  placeId: string;
  displayName: string;
  lat: number;
  lon: number;
  type: string;
  boundingBox?: [number, number, number, number]; // [west, south, east, north]
}

export async function searchLocationNominatim(
  query: string,
  endpoint = 'https://nominatim.openstreetmap.org',
  viewboxBias?: [number, number, number, number],
): Promise<GeocodingResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const params = new URLSearchParams({
    q: trimmed,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '7',
    'accept-language': 'pt-BR,pt,en',
  });

  if (viewboxBias) {
    params.set('viewbox', `${viewboxBias[0]},${viewboxBias[3]},${viewboxBias[2]},${viewboxBias[1]}`);
  }

  const base = endpoint.replace(/\/$/, '');
  const res = await fetch(`${base}/search?${params.toString()}`, {
    headers: {
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw new Error(`Falha na consulta ao serviço de geocodificação (HTTP ${res.status}).`);
  }

  const rows = (await res.json()) as Array<{
    place_id: number | string;
    display_name: string;
    lat: string;
    lon: string;
    type?: string;
    boundingbox?: [string, string, string, string];
  }>;

  return rows.map((row) => ({
    placeId: String(row.place_id),
    displayName: row.display_name,
    lat: Number.parseFloat(row.lat),
    lon: Number.parseFloat(row.lon),
    type: row.type ?? 'local',
    boundingBox: row.boundingbox
      ? [
          Number.parseFloat(row.boundingbox[2]),
          Number.parseFloat(row.boundingbox[0]),
          Number.parseFloat(row.boundingbox[3]),
          Number.parseFloat(row.boundingbox[1]),
        ]
      : undefined,
  }));
}

export type OsmCategory = 'buildings' | 'roads' | 'green' | 'water' | 'amenities';

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: Array<{lat: number; lon: number}>;
}

function overpassToGeoJson(elements: OverpassElement[], category: OsmCategory): FeatureCollection<Geometry> {
  const features: Feature<Geometry>[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const baseProps: Record<string, unknown> = {
      osm_id: `${el.type}/${el.id}`,
      ...tags,
    };

    // Converter altura se houver tag 'height'
    if (typeof tags.height === 'string') {
      const parsedH = Number.parseFloat(tags.height.replace(',', '.').replace(/[^\d.]/g, ''));
      if (Number.isFinite(parsedH) && parsedH > 0) {
        baseProps.height = parsedH;
      }
    }

    if (el.type === 'node' && typeof el.lat === 'number' && typeof el.lon === 'number') {
      features.push({
        type: 'Feature',
        properties: baseProps,
        geometry: {
          type: 'Point',
          coordinates: [el.lon, el.lat],
        },
      });
      continue;
    }

    if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      const coords = el.geometry.map((pt) => [pt.lon, pt.lat] as [number, number]);
      const first = coords[0];
      const last = coords[coords.length - 1];
      const isClosed =
        coords.length >= 4 && first[0] === last[0] && first[1] === last[1];

      if (category === 'roads' || (!isClosed && category !== 'buildings')) {
        features.push({
          type: 'Feature',
          properties: baseProps,
          geometry: {
            type: 'LineString',
            coordinates: coords,
          },
        });
      } else if (isClosed) {
        features.push({
          type: 'Feature',
          properties: baseProps,
          geometry: {
            type: 'Polygon',
            coordinates: [coords],
          },
        });
      }
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

export async function fetchOsmCategoryInBbox(
  bbox: [number, number, number, number], // [west, south, east, north]
  category: OsmCategory,
  endpoint = 'https://overpass-api.de/api/interpreter',
  signal?: AbortSignal,
): Promise<FeatureCollection<Geometry>> {
  if (signal?.aborted) {
    throw new DOMException('Consulta OpenStreetMap cancelada.', 'AbortError');
  }
  const [west, south, east, north] = bbox;
  // Limitar extensão excessiva para respeitar política justa da Overpass API
  const dLon = Math.abs(east - west);
  const dLat = Math.abs(north - south);
  if (dLon > 0.08 || dLat > 0.08) {
    throw new Error(
      'Área muito extensa para consulta direta ao OpenStreetMap. Aproxime o mapa ou delimite uma área menor (até ~8 km).',
    );
  }

  const sBbox = `${south.toFixed(6)},${west.toFixed(6)},${north.toFixed(6)},${east.toFixed(6)}`;
  let queryBody = '';

  switch (category) {
    case 'buildings':
      queryBody = `way["building"](${sBbox});`;
      break;
    case 'roads':
      queryBody = `way["highway"](${sBbox});`;
      break;
    case 'green':
      queryBody = `(
        way["leisure"~"park|garden|nature_reserve"](${sBbox});
        way["landuse"~"forest|grass|meadow|recreation_ground"](${sBbox});
        way["natural"~"wood|grassland|scrub"](${sBbox});
        node["natural"="tree"](${sBbox});
      );`;
      break;
    case 'water':
      queryBody = `(
        way["waterway"](${sBbox});
        way["natural"="water"](${sBbox});
      );`;
      break;
    case 'amenities':
      queryBody = `(
        node["amenity"](${sBbox});
        way["amenity"](${sBbox});
        node["healthcare"](${sBbox});
        way["healthcare"](${sBbox});
        node["public_transport"](${sBbox});
        node["highway"="bus_stop"](${sBbox});
        node["office"="government"](${sBbox});
        way["office"="government"](${sBbox});
      );`;
      break;
  }

  const ql = `[out:json][timeout:25];${queryBody}out geom;`;
  const endpoints = Array.from(
    new Set([endpoint, 'https://overpass.kumi.systems/api/interpreter']),
  );

  let lastStatus = 0;
  for (let i = 0; i < endpoints.length; i++) {
    if (signal?.aborted) {
      throw new DOMException('Consulta OpenStreetMap cancelada.', 'AbortError');
    }
    const res = await fetch(endpoints[i], {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'},
      body: `data=${encodeURIComponent(ql)}`,
      signal,
    });

    if (res.ok) {
      const json = (await res.json()) as {elements?: OverpassElement[]};
      return overpassToGeoJson(json.elements ?? [], category);
    }

    lastStatus = res.status;
    if (![406, 429, 502, 503, 504].includes(res.status) || i === endpoints.length - 1) {
      break;
    }
  }

  if (lastStatus === 429) {
    throw new Error(
      'Limite temporário de requisições da Overpass API atingido. Aguarde alguns segundos e tente novamente.',
    );
  }
  throw new Error(`Erro ao consultar OpenStreetMap Overpass API (HTTP ${lastStatus || 'rede'}).`);
}

export async function fetchPointElevation(
  lat: number,
  lon: number,
  endpoint = 'https://api.open-meteo.com/v1/elevation',
): Promise<ElevationSample> {
  const url = `${endpoint}?latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as {elevation?: number[]};
    const elev = Array.isArray(data.elevation) && typeof data.elevation[0] === 'number'
      ? Number(data.elevation[0].toFixed(1))
      : null;

    return {
      lat,
      lng: lon,
      elevationMeters: elev,
      source: 'Open-Meteo Elevation (Copernicus DEM 90m / SRTM)',
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    return {
      lat,
      lng: lon,
      elevationMeters: null,
      source: 'Open-Meteo Elevation',
      timestamp: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Falha na consulta de altitude',
    };
  }
}

export async function fetchExternalGeoJson(
  rawUrl: string,
  serviceType: 'geojson' | 'wfs' | 'arcgis-rest',
): Promise<{data: FeatureCollection<Geometry>; resolvedUrl: string}> {
  let resolvedUrl = rawUrl.trim();
  if (!resolvedUrl.startsWith('http://') && !resolvedUrl.startsWith('https://')) {
    throw new Error('Informe uma URL válida iniciando com http:// ou https://.');
  }

  if (serviceType === 'arcgis-rest') {
    const hasQuery = resolvedUrl.toLowerCase().includes('/query');
    const base = hasQuery ? resolvedUrl : `${resolvedUrl.replace(/\/$/, '')}/query`;
    const urlObj = new URL(base);
    if (!urlObj.searchParams.has('where')) urlObj.searchParams.set('where', '1=1');
    if (!urlObj.searchParams.has('outFields')) urlObj.searchParams.set('outFields', '*');
    urlObj.searchParams.set('outSR', '4326');
    urlObj.searchParams.set('f', 'geojson');
    resolvedUrl = urlObj.toString();
  }

  const res = await fetch(resolvedUrl);
  if (!res.ok) {
    throw new Error(`O serviço retornou erro HTTP ${res.status}. Verifique a URL e permissões de CORS.`);
  }

  const json = (await res.json()) as {
    type?: string;
    features?: Feature<Geometry>[];
    error?: {message?: string};
  };

  if (json.error) {
    throw new Error(`Erro do servidor GIS: ${json.error.message ?? 'Resposta inválida'}`);
  }

  if (json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
    throw new Error('A resposta do serviço não está em formato GeoJSON FeatureCollection.');
  }

  return {
    data: {
      type: 'FeatureCollection',
      features: json.features,
    },
    resolvedUrl,
  };
}

export function buildWmsTileUrlTemplate(baseUrl: string, layers: string, transparent = true): string {
  const clean = baseUrl.split('?')[0];
  const params = new URLSearchParams({
    service: 'WMS',
    request: 'GetMap',
    version: '1.1.1',
    layers,
    styles: '',
    format: 'image/png',
    transparent: transparent ? 'true' : 'false',
    srs: 'EPSG:3857',
    width: '256',
    height: '256',
  });
  return `${clean}?${params.toString()}&bbox={bbox-epsg-3857}`;
}
