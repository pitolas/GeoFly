import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPoint,
  MultiPolygon,
  Point,
  Polygon,
} from 'geojson';
import {DEFAULT_SOURCE_PRIORITIES} from '../constants/basemaps';
import type {
  AnalysisDomainRole,
  AnalysisSourcePriorities,
  AnalyzedLayerTrace,
  CategoryMetricRow,
  DataSourceOrigin,
  GeoLayer,
  LotZoningIntersectionRecord,
  LotZoningZoneHit,
  ParcelZoningIntersectionSummary,
  SourceDomainSummary,
  SourcePriorityMode,
  StudyAreaAnalysisResult,
  StudyAreaCoverageStatus,
  ZoningStudyAreaSummary,
  ZoningZoneMetricRow,
} from '../types/geoarch';
import {filterFeatureCollection} from './geoprocessing';

const PALETTE_LANDUSE = [
  '#0f766e',
  '#0284c7',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#4f46e5',
  '#b45309',
  '#475569',
];

const PALETTE_ROADS = ['#0f172a', '#334155', '#475569', '#64748b', '#0d9488', '#94a3b8'];
const PALETTE_AMENITIES = ['#7c3aed', '#0284c7', '#0f766e', '#d97706', '#dc2626', '#15803d'];

export function createCirclePolygon(
  centerLngLat: [number, number],
  radiusMeters: number,
  steps = 64,
  preserveCreatedAt?: string,
): Feature<Polygon> {
  const safeRadius = Math.max(1, radiusMeters);
  const circlePoly = turf.circle(centerLngLat, safeRadius / 1000, {
    units: 'kilometers',
    steps,
  });
  circlePoly.properties = {
    nome: `Área Circular (${safeRadius} m)`,
    tipo_delimitacao: 'circulo',
    raio_metros: safeRadius,
    centro_lng: centerLngLat[0],
    centro_lat: centerLngLat[1],
    criado_em: preserveCreatedAt ?? new Date().toISOString(),
  };
  return circlePoly;
}

export function extractStudyCircleInfo(
  feature: Feature<Geometry> | null | undefined,
): {center: [number, number]; radiusMeters: number} | null {
  if (!feature || (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon')) {
    return null;
  }
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const rawRadius = Number(props.raio_metros);
  if (props.tipo_delimitacao !== 'circulo' || !Number.isFinite(rawRadius) || rawRadius <= 0) {
    return null;
  }

  const lng = Number(props.centro_lng);
  const lat = Number(props.centro_lat);
  if (Number.isFinite(lng) && Number.isFinite(lat)) {
    return {center: [lng, lat], radiusMeters: rawRadius};
  }

  try {
    const c = turf.centroid(feature);
    const coords = c.geometry.coordinates;
    if (coords.length >= 2 && Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
      return {center: [coords[0], coords[1]], radiusMeters: rawRadius};
    }
  } catch {
    return null;
  }
  return null;
}

function boxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function safeBbox(geom: Feature<Geometry>): [number, number, number, number] | null {
  try {
    const b = turf.bbox(geom);
    if (b.length === 4 && b.every(Number.isFinite)) {
      return [b[0], b[1], b[2], b[3]];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Sanitiza polígonos (limpa vértices repetidos, separa multipolígonos e corrige auto-interseções).
 */
export function sanitizePolygonPieces(
  feature: Feature<Polygon | MultiPolygon>,
): Feature<Polygon>[] {
  const result: Feature<Polygon>[] = [];
  try {
    const flattened = turf.flatten(feature);
    for (const piece of flattened.features) {
      if (!piece.geometry || piece.geometry.type !== 'Polygon') continue;
      const ring = piece.geometry.coordinates?.[0];
      if (!ring || ring.length < 4) continue;

      let cleaned: Feature<Polygon>;
      try {
        cleaned = turf.cleanCoords(piece) as Feature<Polygon>;
      } catch {
        cleaned = piece;
      }

      if (!cleaned.geometry.coordinates?.[0] || cleaned.geometry.coordinates[0].length < 4) {
        continue;
      }

      try {
        const kinks = turf.kinks(cleaned);
        if (kinks.features.length > 0) {
          const unkinked = turf.unkinkPolygon(cleaned);
          for (const u of unkinked.features) {
            if (u.geometry.coordinates?.[0]?.length >= 4) {
              result.push({
                ...u,
                properties: {...(feature.properties ?? {})},
              });
            }
          }
          continue;
        }
      } catch {
        // Se unkink falhar, tenta usar a geometria limpa mesmo assim
      }

      result.push({
        ...cleaned,
        properties: {...(feature.properties ?? {})},
      });
    }
  } catch {
    return [];
  }
  return result;
}

/**
 * Recorte geométrico real de polígonos pelo perímetro da área de estudo.
 */
export function clipPolygonToStudyArea(
  feature: Feature<Polygon | MultiPolygon>,
  studyPoly: Feature<Polygon | MultiPolygon>,
  studyBbox?: [number, number, number, number] | null,
): Feature<Polygon | MultiPolygon>[] {
  const fBox = safeBbox(feature);
  const sBox = studyBbox ?? safeBbox(studyPoly);
  if (fBox && sBox && !boxesOverlap(fBox, sBox)) {
    return [];
  }

  const subjectPieces = sanitizePolygonPieces(feature);
  const maskPieces = sanitizePolygonPieces(studyPoly);
  if (subjectPieces.length === 0 || maskPieces.length === 0) return [];

  const clipped: Feature<Polygon | MultiPolygon>[] = [];

  for (const subj of subjectPieces) {
    for (const mask of maskPieces) {
      try {
        const inter = turf.intersect(turf.featureCollection([subj, mask]));
        if (!inter) continue;

        const interFlattened = turf.flatten(inter);
        for (const piece of interFlattened.features) {
          if (piece.geometry.type === 'Polygon') {
            const area = turf.area(piece);
            if (area > 0.01) {
              clipped.push({
                type: 'Feature',
                properties: {...(feature.properties ?? {})},
                geometry: piece.geometry,
              });
            }
          }
        }
      } catch {
        // Geometria degenerada ignorada com segurança
      }
    }
  }

  return clipped;
}

/**
 * Recorte real de linhas pelo perímetro da área de estudo (split na fronteira + filtragem interna).
 */
export function clipLineToStudyArea(
  feature: Feature<LineString | MultiLineString>,
  studyPoly: Feature<Polygon | MultiPolygon>,
  studyBbox?: [number, number, number, number] | null,
): Feature<LineString>[] {
  const fBox = safeBbox(feature);
  const sBox = studyBbox ?? safeBbox(studyPoly);
  if (fBox && sBox && !boxesOverlap(fBox, sBox)) {
    return [];
  }

  const boundaryRaw = turf.polygonToLine(studyPoly);
  const boundaryLines: Feature<LineString>[] = [];
  if (boundaryRaw.type === 'FeatureCollection') {
    for (const f of boundaryRaw.features) {
      const flat = turf.flatten(f);
      for (const l of flat.features) {
        if (l.geometry.type === 'LineString') boundaryLines.push(l);
      }
    }
  } else {
    const flat = turf.flatten(boundaryRaw);
    for (const l of flat.features) {
      if (l.geometry.type === 'LineString') boundaryLines.push(l);
    }
  }

  const clippedSegments: Feature<LineString>[] = [];
  const flatLines = turf.flatten(feature);

  for (const rawLine of flatLines.features) {
    if (rawLine.geometry.type !== 'LineString' || rawLine.geometry.coordinates.length < 2) {
      continue;
    }

    let cleanLine: Feature<LineString>;
    try {
      cleanLine = turf.cleanCoords(rawLine) as Feature<LineString>;
    } catch {
      cleanLine = rawLine;
    }
    if (cleanLine.geometry.coordinates.length < 2) continue;

    let currentSegments: Feature<LineString>[] = [cleanLine];

    for (const bLine of boundaryLines) {
      const nextSegments: Feature<LineString>[] = [];
      for (const seg of currentSegments) {
        try {
          const splitRes = turf.lineSplit(seg, bLine);
          if (splitRes.features.length > 0) {
            nextSegments.push(...splitRes.features);
          } else {
            nextSegments.push(seg);
          }
        } catch {
          nextSegments.push(seg);
        }
      }
      currentSegments = nextSegments;
    }

    for (const seg of currentSegments) {
      try {
        const lenM = turf.length(seg, {units: 'meters'});
        if (!Number.isFinite(lenM) || lenM < 0.05) continue;

        const mid = turf.along(seg, lenM / 2, {units: 'meters'});
        const inside = turf.booleanPointInPolygon(mid, studyPoly, {ignoreBoundary: false});
        if (inside) {
          clippedSegments.push({
            type: 'Feature',
            properties: {...(feature.properties ?? {})},
            geometry: seg.geometry,
          });
        }
      } catch {
        // Segmento inválido ignorado
      }
    }
  }

  return clippedSegments;
}

/**
 * Contagem/filtragem de pontos internos ou sobre a fronteira (ignoreBoundary: false).
 */
export function clipPointsToStudyArea(
  feature: Feature<Point | MultiPoint>,
  studyPoly: Feature<Polygon | MultiPolygon>,
  studyBbox?: [number, number, number, number] | null,
): Feature<Point>[] {
  const fBox = safeBbox(feature);
  const sBox = studyBbox ?? safeBbox(studyPoly);
  if (fBox && sBox && !boxesOverlap(fBox, sBox)) {
    return [];
  }

  const kept: Feature<Point>[] = [];
  try {
    const flat = turf.flatten(feature);
    for (const pt of flat.features) {
      if (pt.geometry.type !== 'Point') continue;
      const [lng, lat] = pt.geometry.coordinates;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (turf.booleanPointInPolygon(pt, studyPoly, {ignoreBoundary: false})) {
        kept.push({
          type: 'Feature',
          properties: {...(feature.properties ?? {})},
          geometry: pt.geometry,
        });
      }
    }
  } catch {
    return [];
  }
  return kept;
}

/**
 * União geométrica segura de polígonos para eliminar duplicidades em taxas de ocupação/cobertura.
 */
export function unionPolygonsSafe(
  polygons: Feature<Polygon | MultiPolygon>[],
): Feature<Polygon | MultiPolygon> | null {
  const validPieces: Feature<Polygon>[] = [];
  for (const p of polygons) {
    validPieces.push(...sanitizePolygonPieces(p));
  }
  if (validPieces.length === 0) return null;
  if (validPieces.length === 1) return validPieces[0];

  try {
    const batch = turf.union(turf.featureCollection(validPieces));
    if (batch) return batch;
  } catch {
    // Fallback incremental
  }

  let acc: Feature<Polygon | MultiPolygon> = validPieces[0];
  for (let i = 1; i < validPieces.length; i++) {
    try {
      const merged = turf.union(turf.featureCollection([acc, validPieces[i]]));
      if (merged) acc = merged;
    } catch {
      // Ignora peça com falha topológica
    }
  }
  return acc;
}

export function resolveLayerSourceOrigin(layer: GeoLayer): DataSourceOrigin {
  if (layer.metadata.sourceOrigin) return layer.metadata.sourceOrigin;
  const st = layer.metadata.serviceType;
  const src = `${layer.id} ${layer.name} ${layer.metadata.sourceName}`.toLowerCase();
  if (st === 'osm-overpass' || src.includes('openstreetmap') || src.includes('overpass')) {
    return 'osm';
  }
  if (
    src.includes('prefeitura') ||
    src.includes('vitoria.es.gov.br') ||
    src.includes('(pmv)') ||
    src.includes('dadosabertos') ||
    src.includes('hubgeoweb')
  ) {
    return 'vitoria-pmv';
  }
  if (st === 'geojson' || st === 'kml' || st === 'kmz' || st === 'gpx') {
    return 'local-file';
  }
  if (st === 'user-draw') return 'user-draw';
  if (st === 'arcgis-rest' || st === 'wfs' || st === 'wms') return 'external-service';
  return 'local-file';
}

export function getSourceOriginLabel(origin: DataSourceOrigin): string {
  switch (origin) {
    case 'vitoria-pmv':
      return 'Prefeitura de Vitória';
    case 'osm':
      return 'OpenStreetMap';
    case 'local-file':
      return 'Arquivo local';
    case 'external-service':
      return 'Serviço externo';
    case 'user-draw':
      return 'Desenho do usuário';
  }
}

export function isZoningLayer(layer: GeoLayer): boolean {
  if (layer.id === 'mun-zoneamento') return true;
  if (layer.metadata.serviceId === 'HubGeoweb' && layer.metadata.arcgisLayerId === 58) {
    return true;
  }
  const txt = `${layer.id} ${layer.name} ${layer.metadata.sourceName}`.toLowerCase();
  return /zoneamento/.test(txt);
}

export function isZoningFeatureProps(
  props: Record<string, unknown>,
  layer?: GeoLayer,
): boolean {
  if (layer && isZoningLayer(layer)) return true;
  return (
    props.sigla !== undefined &&
    (props.IDZona !== undefined ||
      props.idzona !== undefined ||
      props.ZEIU !== undefined ||
      props.zeiu !== undefined ||
      props.linkTabela !== undefined)
  );
}

function inferLayerRole(layer: GeoLayer): AnalysisDomainRole {
  const txt = `${layer.id} ${layer.name} ${layer.metadata.sourceName}`.toLowerCase();
  if (/edific|building|constru/.test(txt)) return 'buildings';
  if (/\blote/.test(txt)) return 'parcels';
  if (/quadra/.test(txt)) return 'blocks';
  if (/verde|vegeta|arbor|árvor|arvor|parque|ucs|conserva|green|tree/.test(txt)) return 'vegetation';
  if (/vi[aá]r|road|rua|ciclo|cal[cç]ad|street|logradouro/.test(txt)) return 'roads';
  if (/equipament|onibus|ônibus|amenit|transporte|educa|saúd|saud|socioassist|praça|praca/.test(txt)) {
    return 'amenities';
  }
  if (/uso|landuse|zoneamento|ocupac|bairro/.test(txt)) return 'landuse';
  if (/curva|nível|nivel|altimet|mdt/.test(txt)) return 'topography';
  return 'other';
}

function classifyFeatureRole(
  props: Record<string, unknown>,
  geomType: string,
  layerRole: AnalysisDomainRole,
): AnalysisDomainRole {
  if (
    layerRole === 'buildings' ||
    layerRole === 'parcels' ||
    layerRole === 'blocks' ||
    layerRole === 'topography'
  ) {
    return layerRole;
  }
  if (props.building !== undefined && props.building !== null && props.building !== 'no') {
    return 'buildings';
  }
  if (
    props.natural === 'tree' ||
    props.codArvore !== undefined ||
    props.especieTexto !== undefined ||
    props.natural === 'wood' ||
    props.natural === 'grassland' ||
    props.natural === 'scrub' ||
    ['park', 'garden', 'nature_reserve'].includes(String(props.leisure ?? '')) ||
    ['forest', 'grass', 'meadow', 'recreation_ground', 'orchard'].includes(
      String(props.landuse ?? ''),
    )
  ) {
    return 'vegetation';
  }
  if (
    (props.highway !== undefined || props.hierarquia !== undefined || props.tipoDescricao !== undefined) &&
    (geomType === 'LineString' || geomType === 'MultiLineString')
  ) {
    return 'roads';
  }
  if (
    props.amenity !== undefined ||
    props.public_transport !== undefined ||
    props.healthcare !== undefined ||
    props.areaAtuacao !== undefined ||
    props.codUnidadeEquipamentoUrbano !== undefined ||
    props.codPraca !== undefined ||
    props.highway === 'bus_stop' ||
    props.railway === 'station'
  ) {
    return 'amenities';
  }
  if (
    props.landuse !== undefined ||
    props.uso !== undefined ||
    props.uso_solo !== undefined ||
    props.zoneamento !== undefined ||
    props.ocupacao !== undefined ||
    (props.sigla !== undefined && props.IDZona !== undefined)
  ) {
    return 'landuse';
  }
  return layerRole;
}

function translateRoadClass(props: Record<string, unknown>): string {
  const raw = String(
    props.highway ??
      props.tipoDescricao ??
      props.hierarquia2018 ??
      props.hierarquia ??
      props.arterial2018 ??
      props.tipo ??
      props.classe ??
      '',
  ).trim();

  if (!raw || raw === ' ') {
    if (props.nomeLogradouro || props.logradouroVitoria) {
      return 'Via Urbana (PMV sem classe hierárquica)';
    }
    return 'Via Não Classificada';
  }

  const low = raw.toLowerCase();
  const map: Record<string, string> = {
    motorway: 'Rodovia / Expressa',
    trunk: 'Via Troncal',
    primary: 'Via Arterial Primária',
    secondary: 'Via Secundária / Coletora',
    tertiary: 'Via Terciária',
    residential: 'Via Local / Residencial',
    living_street: 'Via Compartilhada',
    service: 'Via de Serviço',
    pedestrian: 'Calçadão / Pedestre',
    footway: 'Passeio / Calçada',
    cycleway: 'Ciclovia',
    path: 'Trilha / Caminho',
    steps: 'Escadaria',
    unclassified: 'Via Não Classificada',
  };
  return map[low] ?? raw;
}

function translateAmenityCategory(props: Record<string, unknown>, layerName = ''): string {
  const areaAtuacao = String(props.areaAtuacao ?? '').trim();
  const tipo = String(props.tipo ?? '').trim();
  const rawBase = String(
    props.amenity ??
      props.public_transport ??
      props.healthcare ??
      areaAtuacao ??
      tipo ??
      props.categoria ??
      '',
  )
    .trim()
    .toLowerCase();

  const lowLayer = layerName.toLowerCase();
  if (!rawBase) {
    if (lowLayer.includes('ônibus') || lowLayer.includes('onibus')) return 'Transporte Público';
    if (lowLayer.includes('praça') || lowLayer.includes('praca')) return 'Lazer, Cultura e Assistência';
    if (lowLayer.includes('educa')) return 'Educação e Cultura';
    if (lowLayer.includes('saúd') || lowLayer.includes('saud')) return 'Saúde';
    if (lowLayer.includes('socioassist')) return 'Lazer, Cultura e Assistência';
    return 'Sem categoria atribuída';
  }

  if (
    ['school', 'university', 'college', 'kindergarten', 'library'].includes(rawBase) ||
    rawBase.includes('educa') ||
    rawBase.includes('ensino') ||
    rawBase.includes('cultura')
  ) {
    return 'Educação e Cultura';
  }
  if (
    ['hospital', 'clinic', 'doctors', 'dentist', 'pharmacy', 'healthcare'].includes(rawBase) ||
    rawBase.includes('saúd') ||
    rawBase.includes('saud')
  ) {
    return 'Saúde';
  }
  if (
    ['bus_station', 'station', 'platform', 'stop_position', 'ferry_terminal', 'taxi'].includes(
      rawBase,
    ) ||
    props.public_transport !== undefined ||
    rawBase.includes('transport')
  ) {
    return 'Transporte Público';
  }
  if (
    ['park', 'theatre', 'cinema', 'community_centre', 'arts_centre', 'social_facility'].includes(
      rawBase,
    ) ||
    rawBase.includes('assist') ||
    rawBase.includes('lazer') ||
    rawBase.includes('esporte')
  ) {
    return 'Lazer, Cultura e Assistência';
  }
  if (
    ['police', 'fire_station', 'townhall', 'courthouse', 'post_office'].includes(rawBase) ||
    rawBase.includes('admin') ||
    rawBase.includes('seguran')
  ) {
    return 'Administração e Segurança';
  }
  if (
    ['restaurant', 'cafe', 'fast_food', 'bar', 'bank', 'marketplace', 'fuel', 'parking'].includes(
      rawBase,
    )
  ) {
    return 'Comércio e Serviços Urbanos';
  }
  return areaAtuacao || tipo || rawBase;
}

function extractLandUseCategory(
  props: Record<string, unknown>,
  role: AnalysisDomainRole,
  layerName = '',
): string | null {
  // Zoneamento PDU de Vitória (HubGeoweb ID 58)
  if (props.sigla && (props.IDZona !== undefined || layerName.toLowerCase().includes('zoneamento'))) {
    const sigla = String(props.sigla).trim();
    const nome = props.nome ? String(props.nome).trim() : '';
    return nome ? `${sigla} — ${nome}` : sigla;
  }

  const explicit =
    props.uso_solo ?? props.uso ?? props.zoneamento ?? props.ocupacao ?? props.landuse;
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
    const val = String(explicit).trim().toLowerCase();
    const dict: Record<string, string> = {
      residential: 'Residencial',
      commercial: 'Comercial',
      industrial: 'Industrial',
      retail: 'Comércio e Serviços',
      institutional: 'Institucional',
      forest: 'Floresta / Vegetação',
      grass: 'Cobertura Herbácea / Gramado',
      meadow: 'Campo / Vegetação',
      recreation_ground: 'Lazer / Recreação',
      cemetery: 'Cemitério',
      construction: 'Em Construção',
      port: 'Área Portuária',
      railway: 'Infraestrutura Ferroviária',
    };
    return dict[val] ?? String(explicit).trim();
  }

  if (props.leisure && ['park', 'garden', 'nature_reserve', 'pitch'].includes(String(props.leisure))) {
    return 'Área Verde / Lazer';
  }
  if (props.natural && ['wood', 'forest', 'grassland', 'scrub'].includes(String(props.natural))) {
    return 'Vegetação Natural';
  }
  if (layerName.toLowerCase().includes('parque') && props.nome) {
    return 'Parque / Área Protegida';
  }
  if (props.natural === 'water' || props.waterway) {
    return 'Corpo Hídrico';
  }
  if (role === 'buildings' || props.building) {
    const bVal = String(props.building ?? '').toLowerCase();
    if (bVal === 'residential' || bVal === 'apartments' || bVal === 'house') {
      return 'Área Edificada — Residencial';
    }
    if (bVal === 'commercial' || bVal === 'retail' || bVal === 'office') {
      return 'Área Edificada — Comercial/Serviços';
    }
    if (bVal === 'industrial' || bVal === 'warehouse') {
      return 'Área Edificada — Industrial';
    }
    if (bVal === 'school' || bVal === 'university' || bVal === 'hospital' || bVal === 'public') {
      return 'Área Edificada — Institucional';
    }
    if (bVal) {
      return 'Área Edificada (uso não detalhado)';
    }
  }
  return null;
}

interface ClippedLayerRecord {
  layer: GeoLayer;
  sourceOrigin: DataSourceOrigin;
  layerRole: AnalysisDomainRole;
  features: Array<{
    feature: Feature<Geometry>;
    role: AnalysisDomainRole;
    props: Record<string, unknown>;
    areaM2?: number;
    lengthM?: number;
  }>;
}

function selectRecordsForDomain(
  records: ClippedLayerRecord[],
  targetRoles: AnalysisDomainRole[],
  mode: SourcePriorityMode,
): {selected: ClippedLayerRecord[]; sourceUsedLabel: string} {
  const candidates = records.filter(
    (r) =>
      targetRoles.includes(r.layerRole) ||
      r.features.some((f) => targetRoles.includes(f.role)),
  );
  if (candidates.length === 0) {
    return {selected: [], sourceUsedLabel: 'Sem dados'};
  }

  const pmv = candidates.filter((c) => c.sourceOrigin === 'vitoria-pmv');
  const osm = candidates.filter((c) => c.sourceOrigin === 'osm');
  const others = candidates.filter(
    (c) => c.sourceOrigin !== 'vitoria-pmv' && c.sourceOrigin !== 'osm',
  );

  if (mode === 'pmv-only') {
    return {
      selected: pmv,
      sourceUsedLabel: pmv.length > 0 ? 'Prefeitura de Vitória' : 'Sem dados',
    };
  }
  if (mode === 'osm-only') {
    return {
      selected: osm,
      sourceUsedLabel: osm.length > 0 ? 'OpenStreetMap' : 'Sem dados',
    };
  }
  if (mode === 'pmv-first') {
    if (pmv.length > 0) {
      return {
        selected: [...pmv, ...others],
        sourceUsedLabel:
          others.length > 0 ? 'Prefeitura de Vitória + Arquivos locais' : 'Prefeitura de Vitória',
      };
    }
    return {
      selected: [...osm, ...others],
      sourceUsedLabel: osm.length > 0 ? 'OpenStreetMap (complemento)' : 'Arquivos locais',
    };
  }

  // osm-first
  if (osm.length > 0) {
    return {
      selected: [...osm, ...others],
      sourceUsedLabel: others.length > 0 ? 'OpenStreetMap + Arquivos locais' : 'OpenStreetMap',
    };
  }
  return {
    selected: [...pmv, ...others],
    sourceUsedLabel: pmv.length > 0 ? 'Prefeitura de Vitória (complemento)' : 'Arquivos locais',
  };
}

function extractFeatureName(props: Record<string, unknown>): string {
  return String(
    props.nomeUnidade ?? props.nomeLocal ?? props.nome ?? props.name ?? '',
  )
    .trim()
    .toLowerCase();
}

function getPointRepresentative(feature: Feature<Geometry>): Feature<Point> | null {
  try {
    if (feature.geometry.type === 'Point') {
      return feature as Feature<Point>;
    }
    return turf.centroid(feature);
  } catch {
    return null;
  }
}

const ZONING_SERVICE_DISCLAIMER =
  'Camada intitulada "PDU 2018", porém a descrição oficial do serviço ArcGIS REST (HubGeoweb ID 58) ainda faz referência à Lei nº 6.705/2006. Confira o campo "ano" das feições e os documentos normativos oficiais antes de presumir vigência legal única.';

function readZoningFields(props: Record<string, unknown>) {
  const siglaRaw = props.sigla ?? props.SIGLA ?? '';
  const sigla = String(siglaRaw).trim() || 'Sem sigla';
  const nome = String(props.nome ?? props.NOME ?? '').trim();
  const ano =
    props.ano !== undefined && props.ano !== null && String(props.ano).trim() !== ''
      ? String(props.ano).trim()
      : '';
  const zeiu =
    props.ZEIU !== undefined && props.ZEIU !== null && String(props.ZEIU).trim() !== ''
      ? String(props.ZEIU).trim()
      : props.zeiu !== undefined && props.zeiu !== null && String(props.zeiu).trim() !== ''
        ? String(props.zeiu).trim()
        : '';
  const idZona =
    props.IDZona !== undefined && props.IDZona !== null && String(props.IDZona).trim() !== ''
      ? String(props.IDZona).trim()
      : props.idzona !== undefined && props.idzona !== null
        ? String(props.idzona).trim()
        : '';
  const linkTabela =
    props.linkTabela !== undefined &&
    props.linkTabela !== null &&
    String(props.linkTabela).trim() !== ''
      ? String(props.linkTabela).trim()
      : '';
  return {sigla, nome, ano, zeiu, idZona, linkTabela};
}

function resolveZoningColor(
  sigla: string,
  layer: GeoLayer | undefined,
  fallbackIdx: number,
): string {
  const rule = layer?.style.categoryRules.find((r) => r.value === sigla);
  if (rule?.color) return rule.color;
  return PALETTE_LANDUSE[fallbackIdx % PALETTE_LANDUSE.length];
}

interface ClippedZoningItem {
  feature: Feature<Polygon | MultiPolygon>;
  props: Record<string, unknown>;
  sigla: string;
  nome: string;
  ano: string;
  zeiu: string;
  idZona: string;
  linkTabela: string;
  color: string;
  bbox: [number, number, number, number] | null;
}

function buildClippedZoningItems(records: ClippedLayerRecord[]): {
  zoningLayer: GeoLayer | undefined;
  items: ClippedZoningItem[];
} {
  const zoningRecs = records.filter(
    (r) =>
      isZoningLayer(r.layer) ||
      r.features.some(
        (f) =>
          (f.feature.geometry.type === 'Polygon' ||
            f.feature.geometry.type === 'MultiPolygon') &&
          isZoningFeatureProps(f.props, r.layer),
      ),
  );

  if (zoningRecs.length === 0) {
    return {zoningLayer: undefined, items: []};
  }

  const primaryLayer = zoningRecs[0].layer;
  const items: ClippedZoningItem[] = [];
  const siglaIdxMap = new Map<string, number>();

  for (const rec of zoningRecs) {
    for (const item of rec.features) {
      if (
        item.feature.geometry.type !== 'Polygon' &&
        item.feature.geometry.type !== 'MultiPolygon'
      ) {
        continue;
      }
      if (!isZoningFeatureProps(item.props, rec.layer)) continue;
      const fields = readZoningFields(item.props);
      if (!siglaIdxMap.has(fields.sigla)) {
        siglaIdxMap.set(fields.sigla, siglaIdxMap.size);
      }
      const color = resolveZoningColor(
        fields.sigla,
        rec.layer,
        siglaIdxMap.get(fields.sigla) ?? 0,
      );
      items.push({
        feature: item.feature as Feature<Polygon | MultiPolygon>,
        props: item.props,
        ...fields,
        color,
        bbox: safeBbox(item.feature),
      });
    }
  }

  return {zoningLayer: primaryLayer, items};
}

function analyzeZoningInStudyArea(
  records: ClippedLayerRecord[],
  studyAreaM2: number,
): {
  summary: ZoningStudyAreaSummary;
  zoningItems: ClippedZoningItem[];
} {
  const {zoningLayer, items} = buildClippedZoningItems(records);

  if (!zoningLayer) {
    return {
      zoningItems: [],
      summary: {
        status: 'no-data',
        distinctZonesCount: 0,
        featureCount: 0,
        zones: [],
        coveredAreaM2: 0,
        coveredAreaHa: 0,
        coveredPercent: 0,
        uncoveredAreaM2: studyAreaM2,
        uncoveredAreaHa: studyAreaM2 / 10_000,
        uncoveredPercent: studyAreaM2 > 0 ? 100 : 0,
        hasOverlaps: false,
        overlapAreaM2: 0,
        overlapPairCount: 0,
        overlappingZones: [],
        yearsDetected: [],
        serviceDescriptionNote: ZONING_SERVICE_DISCLAIMER,
        note: 'Conecte a camada Zoneamento Urbanístico — PDU 2018 (HubGeoweb ID 58) para analisar as zonas incidentes no perímetro.',
      },
    };
  }

  if (items.length === 0) {
    return {
      zoningItems: [],
      summary: {
        status: 'ok',
        layerId: zoningLayer.id,
        layerName: zoningLayer.name,
        distinctZonesCount: 0,
        featureCount: 0,
        zones: [],
        coveredAreaM2: 0,
        coveredAreaHa: 0,
        coveredPercent: 0,
        uncoveredAreaM2: studyAreaM2,
        uncoveredAreaHa: studyAreaM2 / 10_000,
        uncoveredPercent: studyAreaM2 > 0 ? 100 : 0,
        hasOverlaps: false,
        overlapAreaM2: 0,
        overlapPairCount: 0,
        overlappingZones: [],
        yearsDetected: [],
        serviceDescriptionNote: ZONING_SERVICE_DISCLAIMER,
        note: 'Camada de zoneamento conectada, porém nenhuma feição intersecta a Área de Estudo atual.',
      },
    };
  }

  const bySigla = new Map<
    string,
    {
      sigla: string;
      nome: string;
      years: Set<string>;
      zeiuValues: Set<string>;
      idZonas: Set<string>;
      color: string;
      polys: Feature<Polygon | MultiPolygon>[];
    }
  >();
  const allYears = new Set<string>();
  const allPolys: Feature<Polygon | MultiPolygon>[] = [];

  for (const it of items) {
    allPolys.push(it.feature);
    if (it.ano) allYears.add(it.ano);
    const existing = bySigla.get(it.sigla);
    if (existing) {
      if (!existing.nome && it.nome) existing.nome = it.nome;
      if (it.ano) existing.years.add(it.ano);
      if (it.zeiu) existing.zeiuValues.add(it.zeiu);
      if (it.idZona) existing.idZonas.add(it.idZona);
      existing.polys.push(it.feature);
    } else {
      bySigla.set(it.sigla, {
        sigla: it.sigla,
        nome: it.nome,
        years: new Set(it.ano ? [it.ano] : []),
        zeiuValues: new Set(it.zeiu ? [it.zeiu] : []),
        idZonas: new Set(it.idZona ? [it.idZona] : []),
        color: it.color,
        polys: [it.feature],
      });
    }
  }

  const zones: ZoningZoneMetricRow[] = [];
  let sumZonesAreaM2 = 0;
  for (const grp of bySigla.values()) {
    const unionZone = unionPolygonsSafe(grp.polys);
    const zoneAreaM2 = unionZone
      ? turf.area(unionZone)
      : grp.polys.reduce((s, p) => s + turf.area(p), 0);
    sumZonesAreaM2 += zoneAreaM2;
    zones.push({
      sigla: grp.sigla,
      nome: grp.nome,
      years: Array.from(grp.years).sort(),
      zeiuValues: Array.from(grp.zeiuValues).sort(),
      idZonas: Array.from(grp.idZonas).sort(),
      featureCount: grp.polys.length,
      areaM2: zoneAreaM2,
      areaHa: zoneAreaM2 / 10_000,
      percent: studyAreaM2 > 0 ? Number(Math.min(100, (zoneAreaM2 / studyAreaM2) * 100).toFixed(2)) : 0,
      color: grp.color,
    });
  }
  zones.sort((a, b) => b.areaM2 - a.areaM2);

  const unionAll = unionPolygonsSafe(allPolys);
  const coveredAreaM2 = unionAll ? Math.min(studyAreaM2, turf.area(unionAll)) : 0;
  const uncoveredAreaM2 = Math.max(0, studyAreaM2 - coveredAreaM2);

  // Detecção explícita de sobreposições entre polígonos de zoneamento (sem dupla contagem na cobertura total)
  const rawSumM2 = items.reduce((s, it) => s + turf.area(it.feature), 0);
  const overlapAreaM2 = Math.max(0, rawSumM2 - coveredAreaM2);
  let overlapPairCount = 0;
  const overlappingZonePairs = new Set<string>();

  if (items.length <= 160) {
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (a.bbox && b.bbox && !boxesOverlap(a.bbox, b.bbox)) continue;
        try {
          const inter = turf.intersect(turf.featureCollection([a.feature, b.feature]));
          if (inter && turf.area(inter) > 0.5) {
            overlapPairCount += 1;
            const pairLabel =
              a.sigla === b.sigla
                ? `${a.sigla} (polígonos internos)`
                : [a.sigla, b.sigla].sort().join(' × ');
            overlappingZonePairs.add(pairLabel);
          }
        } catch {
          // Ignora falha topológica pontual na verificação de sobreposição
        }
      }
    }
  } else if (overlapAreaM2 > 1.0) {
    overlapPairCount = Math.max(1, Math.round(sumZonesAreaM2 > coveredAreaM2 ? 1 : 0));
  }

  const hasOverlaps = overlapPairCount > 0 || overlapAreaM2 > 0.5;
  const yearsDetected = Array.from(allYears).sort();

  return {
    zoningItems: items,
    summary: {
      status: 'ok',
      layerId: zoningLayer.id,
      layerName: zoningLayer.name,
      distinctZonesCount: zones.length,
      featureCount: items.length,
      zones,
      coveredAreaM2,
      coveredAreaHa: coveredAreaM2 / 10_000,
      coveredPercent:
        studyAreaM2 > 0 ? Number(Math.min(100, (coveredAreaM2 / studyAreaM2) * 100).toFixed(2)) : 0,
      uncoveredAreaM2,
      uncoveredAreaHa: uncoveredAreaM2 / 10_000,
      uncoveredPercent:
        studyAreaM2 > 0 ? Number(Math.max(0, (uncoveredAreaM2 / studyAreaM2) * 100).toFixed(2)) : 0,
      hasOverlaps,
      overlapAreaM2,
      overlapPairCount,
      overlappingZones: Array.from(overlappingZonePairs).slice(0, 12),
      yearsDetected,
      serviceDescriptionNote: ZONING_SERVICE_DISCLAIMER,
      note: hasOverlaps
        ? `Detectadas ${overlapPairCount} sobreposição(ões) geométrica(s) entre polígonos (${overlapAreaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m²); área coberta total calculada via união geométrica para evitar dupla contagem.`
        : 'Cobertura calculada por recorte exato e união geométrica sem dupla contagem.',
    },
  };
}

export function computeLotZoningIntersection(
  lotFeature: Feature<Polygon | MultiPolygon>,
  zoningItems: ClippedZoningItem[],
  lotIndex = 0,
): LotZoningIntersectionRecord {
  const props = (lotFeature.properties ?? {}) as Record<string, unknown>;
  const lotAreaM2 = turf.area(lotFeature);
  const lotBbox = safeBbox(lotFeature);
  const lotPieces = sanitizePolygonPieces(lotFeature);

  const inscricao = String(
    props.inscricao ?? props.inscricaoImobiliaria ?? props.inscricao_imobiliaria ?? '',
  ).trim();
  const objectId = String(props.OBJECTID ?? props.objectid ?? props.FID ?? '').trim();
  const lotKey = inscricao || objectId || `lote-${lotIndex + 1}`;
  const lotLabel = inscricao
    ? `Lote ${inscricao}`
    : objectId
      ? `Lote #${objectId}`
      : `Lote ${lotIndex + 1}`;

  const bySigla = new Map<
    string,
    {
      sigla: string;
      nome: string;
      ano: string;
      zeiu: string;
      idZona: string;
      linkTabela: string;
      color: string;
      pieces: Feature<Polygon | MultiPolygon>[];
    }
  >();

  const allInterPieces: Feature<Polygon | MultiPolygon>[] = [];

  for (const z of zoningItems) {
    if (lotBbox && z.bbox && !boxesOverlap(lotBbox, z.bbox)) continue;
    const zPieces = sanitizePolygonPieces(z.feature);
    for (const lp of lotPieces) {
      for (const zp of zPieces) {
        try {
          const inter = turf.intersect(turf.featureCollection([lp, zp]));
          if (!inter) continue;
          const flat = turf.flatten(inter);
          for (const piece of flat.features) {
            if (piece.geometry.type !== 'Polygon' || turf.area(piece) <= 0.05) continue;
            allInterPieces.push(piece as Feature<Polygon>);
            const cur = bySigla.get(z.sigla);
            if (cur) {
              if (!cur.nome && z.nome) cur.nome = z.nome;
              if (!cur.ano && z.ano) cur.ano = z.ano;
              if (!cur.zeiu && z.zeiu) cur.zeiu = z.zeiu;
              if (!cur.idZona && z.idZona) cur.idZona = z.idZona;
              if (!cur.linkTabela && z.linkTabela) cur.linkTabela = z.linkTabela;
              cur.pieces.push(piece as Feature<Polygon>);
            } else {
              bySigla.set(z.sigla, {
                sigla: z.sigla,
                nome: z.nome,
                ano: z.ano,
                zeiu: z.zeiu,
                idZona: z.idZona,
                linkTabela: z.linkTabela,
                color: z.color,
                pieces: [piece as Feature<Polygon>],
              });
            }
          }
        } catch {
          // Ignora falha topológica pontual
        }
      }
    }
  }

  const zones: LotZoningZoneHit[] = [];
  for (const grp of bySigla.values()) {
    const unioned = unionPolygonsSafe(grp.pieces);
    const interAreaM2 = unioned
      ? turf.area(unioned)
      : grp.pieces.reduce((s, p) => s + turf.area(p), 0);
    if (interAreaM2 <= 0.05) continue;
    zones.push({
      sigla: grp.sigla,
      nome: grp.nome,
      ano: grp.ano,
      zeiu: grp.zeiu,
      idZona: grp.idZona,
      linkTabela: grp.linkTabela,
      areaM2: interAreaM2,
      areaHa: interAreaM2 / 10_000,
      percentOfLot:
        lotAreaM2 > 0 ? Number(Math.min(100, (interAreaM2 / lotAreaM2) * 100).toFixed(2)) : 0,
      color: grp.color,
    });
  }
  zones.sort((a, b) => b.areaM2 - a.areaM2);

  const unionCovered = allInterPieces.length > 0 ? unionPolygonsSafe(allInterPieces) : null;
  const coveredAreaM2 = unionCovered ? Math.min(lotAreaM2, turf.area(unionCovered)) : 0;
  const uncoveredAreaM2 = Math.max(0, lotAreaM2 - coveredAreaM2);

  return {
    lotKey,
    lotLabel,
    inscricao,
    objectId,
    lotAreaM2,
    zones,
    coveredAreaM2,
    uncoveredAreaM2,
    hasMultipleZones: zones.length > 1,
  };
}

/**
 * Calcula todas as zonas incidentes sobre um único lote selecionado (sem atribuir uma única zona ao lote inteiro e sem calcular coeficiente de aproveitamento).
 */
export function inspectFeatureZoningIntersection(
  lotFeature: Feature<Geometry>,
  layers: GeoLayer[],
): LotZoningIntersectionRecord | null {
  if (
    !lotFeature.geometry ||
    (lotFeature.geometry.type !== 'Polygon' && lotFeature.geometry.type !== 'MultiPolygon')
  ) {
    return null;
  }

  const zoningLayers = layers.filter(
    (l) =>
      l.visible &&
      !l.isStudyArea &&
      l.kind !== 'wms' &&
      (l.kind === 'vector' || l.isConnected) &&
      l.data.features.length > 0 &&
      (isZoningLayer(l) ||
        l.data.features.some((f) => isZoningFeatureProps((f.properties ?? {}) as Record<string, unknown>, l))),
  );
  if (zoningLayers.length === 0) return null;

  const zoningItems: ClippedZoningItem[] = [];
  const siglaIdxMap = new Map<string, number>();

  for (const layer of zoningLayers) {
    for (const f of layer.data.features) {
      if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
        continue;
      }
      const props = (f.properties ?? {}) as Record<string, unknown>;
      if (!isZoningFeatureProps(props, layer)) continue;
      const fields = readZoningFields(props);
      if (!siglaIdxMap.has(fields.sigla)) {
        siglaIdxMap.set(fields.sigla, siglaIdxMap.size);
      }
      zoningItems.push({
        feature: f as Feature<Polygon | MultiPolygon>,
        props,
        ...fields,
        color: resolveZoningColor(fields.sigla, layer, siglaIdxMap.get(fields.sigla) ?? 0),
        bbox: safeBbox(f),
      });
    }
  }

  if (zoningItems.length === 0) return null;
  return computeLotZoningIntersection(lotFeature as Feature<Polygon | MultiPolygon>, zoningItems, 0);
}

export function analyzeStudyArea(
  studyFeature: Feature<Geometry>,
  layers: GeoLayer[],
  crsLabel = 'EPSG:4326',
  priorities: AnalysisSourcePriorities = DEFAULT_SOURCE_PRIORITIES,
): StudyAreaAnalysisResult {
  if (
    !studyFeature.geometry ||
    (studyFeature.geometry.type !== 'Polygon' && studyFeature.geometry.type !== 'MultiPolygon')
  ) {
    throw new Error('A Área de Estudo deve ser uma geometria poligonal válida.');
  }

  const studyPoly = studyFeature as Feature<Polygon | MultiPolygon>;
  const studyBbox = safeBbox(studyPoly);
  const areaM2 = turf.area(studyPoly);
  const areaKm2 = areaM2 / 1_000_000;
  const areaHa = areaM2 / 10_000;

  let perimeterM = 0;
  try {
    const boundary = turf.polygonToLine(studyPoly);
    perimeterM = turf.length(boundary, {units: 'meters'});
  } catch {
    perimeterM = 0;
  }

  let centroid: [number, number] = [0, 0];
  try {
    const c = turf.centroid(studyPoly);
    centroid = [c.geometry.coordinates[0], c.geometry.coordinates[1]];
  } catch {
    centroid = [0, 0];
  }

  const dataLayers = layers.filter(
    (l) =>
      l.visible &&
      !l.isStudyArea &&
      l.kind !== 'wms' &&
      (l.kind === 'vector' || l.isConnected) &&
      l.data.features.length > 0 &&
      !l.id.startsWith('layer-buffer-') &&
      l.id !== 'layer-isochrones' &&
      l.id !== 'layer-isochrones-comparison' &&
      l.id !== 'layer-accessibility-highlight',
  );

  const clippedAll: Feature<Geometry>[] = [];
  const sourcesTrace: AnalyzedLayerTrace[] = [];
  const layerRecords: ClippedLayerRecord[] = [];

  for (const layer of dataLayers) {
    const filtered = filterFeatureCollection(layer.data, layer.filter);
    const layerRole = inferLayerRole(layer);
    const sourceOrigin = resolveLayerSourceOrigin(layer);
    const recFeatures: ClippedLayerRecord['features'] = [];
    let layerClippedCount = 0;

    for (const feat of filtered.features) {
      if (!feat.geometry) continue;
      const props = (feat.properties ?? {}) as Record<string, unknown>;
      const role = classifyFeatureRole(props, feat.geometry.type, layerRole);

      if (feat.geometry.type === 'Polygon' || feat.geometry.type === 'MultiPolygon') {
        const clippedPolys = clipPolygonToStudyArea(
          feat as Feature<Polygon | MultiPolygon>,
          studyPoly,
          studyBbox,
        );
        if (clippedPolys.length === 0) continue;

        layerClippedCount += clippedPolys.length;
        for (const cp of clippedPolys) {
          cp.properties = {
            ...props,
            _camada_origem: layer.name,
            _fonte: layer.metadata.sourceName,
            _origem_provedor: getSourceOriginLabel(sourceOrigin),
            _data_consulta: layer.metadata.loadedAt || '',
            _dominio_analise: role,
          };
          clippedAll.push(cp);
          recFeatures.push({
            feature: cp,
            role,
            props,
            areaM2: turf.area(cp),
          });
        }
      } else if (feat.geometry.type === 'LineString' || feat.geometry.type === 'MultiLineString') {
        const clippedLines = clipLineToStudyArea(
          feat as Feature<LineString | MultiLineString>,
          studyPoly,
          studyBbox,
        );
        if (clippedLines.length === 0) continue;

        layerClippedCount += clippedLines.length;
        for (const cl of clippedLines) {
          cl.properties = {
            ...props,
            _camada_origem: layer.name,
            _fonte: layer.metadata.sourceName,
            _origem_provedor: getSourceOriginLabel(sourceOrigin),
            _data_consulta: layer.metadata.loadedAt || '',
            _dominio_analise: role,
          };
          clippedAll.push(cl);
          recFeatures.push({
            feature: cl,
            role,
            props,
            lengthM: turf.length(cl, {units: 'meters'}),
          });
        }
      } else if (feat.geometry.type === 'Point' || feat.geometry.type === 'MultiPoint') {
        const keptPts = clipPointsToStudyArea(
          feat as Feature<Point | MultiPoint>,
          studyPoly,
          studyBbox,
        );
        if (keptPts.length === 0) continue;

        layerClippedCount += keptPts.length;
        for (const kp of keptPts) {
          kp.properties = {
            ...props,
            _camada_origem: layer.name,
            _fonte: layer.metadata.sourceName,
            _origem_provedor: getSourceOriginLabel(sourceOrigin),
            _data_consulta: layer.metadata.loadedAt || '',
            _dominio_analise: role,
          };
          clippedAll.push(kp);
          recFeatures.push({
            feature: kp,
            role,
            props,
          });
        }
      }
    }

    layerRecords.push({
      layer,
      sourceOrigin,
      layerRole,
      features: recFeatures,
    });

    sourcesTrace.push({
      layerId: layer.id,
      layerName: layer.name,
      sourceName: layer.metadata.sourceName,
      sourceOrigin,
      loadedAt: layer.metadata.loadedAt,
      clippedFeatureCount: layerClippedCount,
      role: layerRole,
    });
  }

  // --- 1. EDIFICAÇÕES (com prioridade de fonte para evitar duplicidade PMV + OSM) ---
  const bldgSel = selectRecordsForDomain(layerRecords, ['buildings'], priorities.buildings);
  const bldgPolys: Feature<Polygon | MultiPolygon>[] = [];
  let bldgFootprintSum = 0;
  let bldgCount = 0;

  for (const rec of bldgSel.selected) {
    for (const item of rec.features) {
      if (
        item.role === 'buildings' &&
        (item.feature.geometry.type === 'Polygon' || item.feature.geometry.type === 'MultiPolygon')
      ) {
        bldgPolys.push(item.feature as Feature<Polygon | MultiPolygon>);
        bldgFootprintSum += item.areaM2 ?? 0;
        bldgCount += 1;
      }
    }
  }

  let unionOccupiedM2 = 0;
  if (bldgPolys.length > 0) {
    const unioned = unionPolygonsSafe(bldgPolys);
    unionOccupiedM2 = unioned ? turf.area(unioned) : bldgFootprintSum;
  }
  const hasBldgSource = bldgSel.selected.length > 0;
  const occupancyPercent =
    hasBldgSource && areaM2 > 0
      ? Number(Math.min(100, (unionOccupiedM2 / areaM2) * 100).toFixed(2))
      : null;

  // --- 2. LOTES E QUADRAS (PMV / Usuários) ---
  const parcelSel = selectRecordsForDomain(layerRecords, ['parcels'], priorities.parcels);
  let parcelCount = 0;
  let parcelTotalAreaM2 = 0;
  for (const rec of parcelSel.selected) {
    for (const item of rec.features) {
      if (
        item.role === 'parcels' &&
        (item.feature.geometry.type === 'Polygon' || item.feature.geometry.type === 'MultiPolygon')
      ) {
        parcelCount += 1;
        parcelTotalAreaM2 += item.areaM2 ?? 0;
      }
    }
  }
  const hasParcelSource = parcelSel.selected.length > 0;

  const blockSel = selectRecordsForDomain(layerRecords, ['blocks'], priorities.blocks);
  let blockCount = 0;
  let blockTotalAreaM2 = 0;
  for (const rec of blockSel.selected) {
    for (const item of rec.features) {
      if (
        item.role === 'blocks' &&
        (item.feature.geometry.type === 'Polygon' || item.feature.geometry.type === 'MultiPolygon')
      ) {
        blockCount += 1;
        blockTotalAreaM2 += item.areaM2 ?? 0;
      }
    }
  }
  const hasBlockSource = blockSel.selected.length > 0;

  // --- 3. VEGETAÇÃO / ARBORIZAÇÃO ---
  const vegSel = selectRecordsForDomain(layerRecords, ['vegetation'], priorities.vegetation);
  const greenPolys: Feature<Polygon | MultiPolygon>[] = [];
  let treePointCount = 0;
  for (const rec of vegSel.selected) {
    for (const item of rec.features) {
      if (item.role !== 'vegetation') continue;
      if (item.feature.geometry.type === 'Polygon' || item.feature.geometry.type === 'MultiPolygon') {
        greenPolys.push(item.feature as Feature<Polygon | MultiPolygon>);
      } else if (item.feature.geometry.type === 'Point') {
        treePointCount += 1;
      }
    }
  }
  let greenAreaM2 = 0;
  if (greenPolys.length > 0) {
    const unionGreen = unionPolygonsSafe(greenPolys);
    greenAreaM2 = unionGreen ? turf.area(unionGreen) : 0;
  }
  const hasVegSource = vegSel.selected.length > 0;
  const greenCoveragePercent =
    hasVegSource && areaM2 > 0
      ? Number(Math.min(100, (greenAreaM2 / areaM2) * 100).toFixed(2))
      : null;

  // --- 4. MOBILIDADE E VIAS ---
  const roadSel = selectRecordsForDomain(layerRecords, ['roads'], priorities.roads);
  const roadByClassMap = new Map<string, {count: number; lengthM: number}>();
  let roadSegmentCount = 0;
  let roadTotalLengthM = 0;
  for (const rec of roadSel.selected) {
    for (const item of rec.features) {
      if (
        (item.role === 'roads' || item.props.highway !== undefined) &&
        (item.feature.geometry.type === 'LineString' || item.feature.geometry.type === 'MultiLineString')
      ) {
        const lenM = item.lengthM ?? 0;
        roadSegmentCount += 1;
        roadTotalLengthM += lenM;
        const label = translateRoadClass(item.props);
        const cur = roadByClassMap.get(label) ?? {count: 0, lengthM: 0};
        roadByClassMap.set(label, {count: cur.count + 1, lengthM: cur.lengthM + lenM});
      }
    }
  }
  const hasRoadSource = roadSel.selected.length > 0;
  const roadRows: CategoryMetricRow[] = Array.from(roadByClassMap.entries())
    .map(([label, val], idx) => ({
      key: label,
      label,
      count: val.count,
      lengthM: val.lengthM,
      percent:
        roadTotalLengthM > 0 ? Number(((val.lengthM / roadTotalLengthM) * 100).toFixed(1)) : 0,
      color: PALETTE_ROADS[idx % PALETTE_ROADS.length],
    }))
    .sort((a, b) => (b.lengthM ?? 0) - (a.lengthM ?? 0));

  // --- 5. EQUIPAMENTOS PÚBLICOS (com complemento sem duplicidade PMV + OSM) ---
  const amenityCandidates = layerRecords.filter(
    (r) => r.layerRole === 'amenities' || r.features.some((f) => f.role === 'amenities'),
  );
  const amenityByCatMap = new Map<string, number>();
  let amenityTotalCount = 0;
  let amenitySourceUsedLabel = 'Sem dados';
  let hasAmenitySource = amenityCandidates.length > 0;

  if (priorities.amenities === 'pmv-complement-osm') {
    const pmvAm = amenityCandidates.filter((r) => r.sourceOrigin === 'vitoria-pmv');
    const osmAm = amenityCandidates.filter((r) => r.sourceOrigin === 'osm');
    const otherAm = amenityCandidates.filter(
      (r) => r.sourceOrigin !== 'vitoria-pmv' && r.sourceOrigin !== 'osm',
    );

    const pmvPoints: Array<{pt: Feature<Point>; name: string}> = [];

    for (const rec of [...pmvAm, ...otherAm]) {
      for (const item of rec.features) {
        if (item.role !== 'amenities') continue;
        amenityTotalCount += 1;
        const cat = translateAmenityCategory(item.props, rec.layer.name);
        amenityByCatMap.set(cat, (amenityByCatMap.get(cat) ?? 0) + 1);
        const pt = getPointRepresentative(item.feature);
        if (pt && rec.sourceOrigin === 'vitoria-pmv') {
          pmvPoints.push({pt, name: extractFeatureName(item.props)});
        }
      }
    }

    let osmAddedCount = 0;
    for (const rec of osmAm) {
      for (const item of rec.features) {
        if (item.role !== 'amenities') continue;
        const pt = getPointRepresentative(item.feature);
        const osmName = extractFeatureName(item.props);
        let isDuplicate = false;

        if (pt && pmvPoints.length > 0) {
          for (const ref of pmvPoints) {
            const distM = turf.distance(pt, ref.pt, {units: 'meters'});
            if (distM <= 35 || (osmName && ref.name && osmName === ref.name && distM <= 150)) {
              isDuplicate = true;
              break;
            }
          }
        }

        if (!isDuplicate) {
          amenityTotalCount += 1;
          osmAddedCount += 1;
          const cat = translateAmenityCategory(item.props, rec.layer.name);
          amenityByCatMap.set(cat, (amenityByCatMap.get(cat) ?? 0) + 1);
        }
      }
    }

    if (pmvAm.length > 0 && osmAm.length > 0) {
      amenitySourceUsedLabel = `Prefeitura de Vitória + ${osmAddedCount} complementares OSM`;
    } else if (pmvAm.length > 0) {
      amenitySourceUsedLabel = 'Prefeitura de Vitória';
    } else if (osmAm.length > 0) {
      amenitySourceUsedLabel = 'OpenStreetMap';
    } else if (otherAm.length > 0) {
      amenitySourceUsedLabel = 'Arquivos locais';
    }
  } else {
    const amSel = selectRecordsForDomain(layerRecords, ['amenities'], priorities.amenities);
    hasAmenitySource = amSel.selected.length > 0;
    amenitySourceUsedLabel = amSel.sourceUsedLabel;
    for (const rec of amSel.selected) {
      for (const item of rec.features) {
        if (item.role !== 'amenities') continue;
        amenityTotalCount += 1;
        const cat = translateAmenityCategory(item.props, rec.layer.name);
        amenityByCatMap.set(cat, (amenityByCatMap.get(cat) ?? 0) + 1);
      }
    }
  }

  const amenityRows: CategoryMetricRow[] = Array.from(amenityByCatMap.entries())
    .map(([label, count], idx) => ({
      key: label,
      label,
      count,
      percent: amenityTotalCount > 0 ? Number(((count / amenityTotalCount) * 100).toFixed(1)) : 0,
      color: PALETTE_AMENITIES[idx % PALETTE_AMENITIES.length],
    }))
    .sort((a, b) => b.count - a.count);

  // --- 6. USO DO SOLO / ZONEAMENTO ---
  const luSel = selectRecordsForDomain(
    layerRecords,
    ['landuse', 'buildings', 'vegetation'],
    priorities.landuse,
  );
  const landUsePolygonsByCat = new Map<string, Feature<Polygon | MultiPolygon>[]>();
  let hasAnyLandUseAttribute = false;

  for (const rec of luSel.selected) {
    for (const item of rec.features) {
      if (item.feature.geometry.type !== 'Polygon' && item.feature.geometry.type !== 'MultiPolygon') {
        continue;
      }
      const luCat = extractLandUseCategory(item.props, item.role, rec.layer.name);
      if (luCat) {
        hasAnyLandUseAttribute = true;
        const arr = landUsePolygonsByCat.get(luCat) ?? [];
        arr.push(item.feature as Feature<Polygon | MultiPolygon>);
        landUsePolygonsByCat.set(luCat, arr);
      }
    }
  }

  const landUseCategories: CategoryMetricRow[] = [];
  const allClassifiedPolys: Feature<Polygon | MultiPolygon>[] = [];
  let idxLu = 0;
  for (const [label, polys] of landUsePolygonsByCat.entries()) {
    const unionCat = unionPolygonsSafe(polys);
    const catArea = unionCat ? turf.area(unionCat) : polys.reduce((s, p) => s + turf.area(p), 0);
    allClassifiedPolys.push(...polys);
    landUseCategories.push({
      key: label,
      label,
      count: polys.length,
      areaM2: catArea,
      percent: areaM2 > 0 ? Number(Math.min(100, (catArea / areaM2) * 100).toFixed(2)) : 0,
      color: PALETTE_LANDUSE[idxLu % PALETTE_LANDUSE.length],
    });
    idxLu += 1;
  }
  landUseCategories.sort((a, b) => (b.areaM2 ?? 0) - (a.areaM2 ?? 0));

  let classifiedAreaM2 = 0;
  if (allClassifiedPolys.length > 0) {
    const unionAllLu = unionPolygonsSafe(allClassifiedPolys);
    classifiedAreaM2 = unionAllLu ? Math.min(areaM2, turf.area(unionAllLu)) : 0;
  }
  const unclassifiedAreaM2 = Math.max(0, areaM2 - classifiedAreaM2);

  // --- 6B. ZONEAMENTO URBANÍSTICO (PDU 2018) E INTERSEÇÃO COM LOTES ---
  const zoningAnalysis = analyzeZoningInStudyArea(layerRecords, areaM2);
  const clippedParcelFeatures: Feature<Polygon | MultiPolygon>[] = [];
  for (const rec of parcelSel.selected) {
    for (const item of rec.features) {
      if (
        item.role === 'parcels' &&
        (item.feature.geometry.type === 'Polygon' || item.feature.geometry.type === 'MultiPolygon')
      ) {
        clippedParcelFeatures.push(item.feature as Feature<Polygon | MultiPolygon>);
      }
    }
  }

  let parcelZoning: ParcelZoningIntersectionSummary;
  if (
    zoningAnalysis.summary.status === 'ok' &&
    zoningAnalysis.zoningItems.length > 0 &&
    clippedParcelFeatures.length > 0
  ) {
    const lotResults = clippedParcelFeatures.map((lotFeat, idx) =>
      computeLotZoningIntersection(lotFeat, zoningAnalysis.zoningItems, idx),
    );
    const multiZoneLots = lotResults.filter((r) => r.hasMultipleZones);
    const lotsWithSingleZoneCount = lotResults.filter((r) => r.zones.length === 1).length;
    const lotsWithoutZoningCount = lotResults.filter((r) => r.zones.length === 0).length;

    parcelZoning = {
      status: 'ok',
      totalLotsEvaluated: lotResults.length,
      lotsWithSingleZoneCount,
      lotsWithMultipleZonesCount: multiZoneLots.length,
      lotsWithoutZoningCount,
      lotResults,
      multiZoneLots,
      note: 'Cada lote preserva todas as zonas incidentes com áreas e percentuais individuais, sem atribuir uma única zona ao lote inteiro e sem calcular coeficiente de aproveitamento nesta fase.',
    };
  } else {
    parcelZoning = {
      status: 'no-data',
      totalLotsEvaluated: clippedParcelFeatures.length,
      lotsWithSingleZoneCount: 0,
      lotsWithMultipleZonesCount: 0,
      lotsWithoutZoningCount: 0,
      lotResults: [],
      multiZoneLots: [],
      note:
        zoningAnalysis.summary.status !== 'ok'
          ? 'Carregue as camadas Lotes e Zoneamento Urbanístico — PDU 2018 para cruzar lotes e zonas.'
          : 'Nenhum lote recortado na Área de Estudo para cruzar com o zoneamento.',
    };
  }

  // --- 7. RESUMO SEPARADO POR FONTE (Prefeitura vs OSM vs Locais/Externos) ---
  const originBuckets: DataSourceOrigin[] = ['vitoria-pmv', 'osm', 'local-file', 'external-service', 'user-draw'];
  const bySource: SourceDomainSummary[] = [];

  for (const origin of originBuckets) {
    const recs = layerRecords.filter((r) => r.sourceOrigin === origin);
    if (recs.length === 0) continue;

    const srcBldgPolys: Feature<Polygon | MultiPolygon>[] = [];
    let srcBldgCount = 0;
    let srcParcelsCount = 0;
    let srcParcelsArea = 0;
    let srcBlocksCount = 0;
    let srcBlocksArea = 0;
    const srcGreenPolys: Feature<Polygon | MultiPolygon>[] = [];
    let srcTreeCount = 0;
    let srcRoadLen = 0;
    let srcAmenCount = 0;
    const srcLuCats = new Set<string>();

    for (const rec of recs) {
      for (const item of rec.features) {
        const isPoly =
          item.feature.geometry.type === 'Polygon' || item.feature.geometry.type === 'MultiPolygon';
        const isLine =
          item.feature.geometry.type === 'LineString' || item.feature.geometry.type === 'MultiLineString';

        if (item.role === 'buildings' && isPoly) {
          srcBldgCount += 1;
          srcBldgPolys.push(item.feature as Feature<Polygon | MultiPolygon>);
        } else if (item.role === 'parcels' && isPoly) {
          srcParcelsCount += 1;
          srcParcelsArea += item.areaM2 ?? 0;
        } else if (item.role === 'blocks' && isPoly) {
          srcBlocksCount += 1;
          srcBlocksArea += item.areaM2 ?? 0;
        } else if (item.role === 'vegetation') {
          if (isPoly) srcGreenPolys.push(item.feature as Feature<Polygon | MultiPolygon>);
          else if (item.feature.geometry.type === 'Point') srcTreeCount += 1;
        } else if (item.role === 'roads' && isLine) {
          srcRoadLen += item.lengthM ?? 0;
        } else if (item.role === 'amenities') {
          srcAmenCount += 1;
        }

        if (isPoly) {
          const lu = extractLandUseCategory(item.props, item.role, rec.layer.name);
          if (lu) srcLuCats.add(lu);
        }
      }
    }

    const srcUnionBldg = srcBldgPolys.length > 0 ? unionPolygonsSafe(srcBldgPolys) : null;
    const srcBldgArea = srcUnionBldg ? turf.area(srcUnionBldg) : 0;
    const srcUnionGreen = srcGreenPolys.length > 0 ? unionPolygonsSafe(srcGreenPolys) : null;
    const srcGreenArea = srcUnionGreen ? turf.area(srcUnionGreen) : 0;

    bySource.push({
      sourceOrigin: origin,
      sourceLabel: getSourceOriginLabel(origin),
      layerCount: recs.length,
      buildingsCount: srcBldgCount,
      buildingsUnionM2: srcBldgArea,
      buildingsOccupancyPct:
        srcBldgPolys.length > 0 && areaM2 > 0
          ? Number(Math.min(100, (srcBldgArea / areaM2) * 100).toFixed(2))
          : null,
      parcelsCount: srcParcelsCount,
      parcelsAreaM2: srcParcelsArea,
      blocksCount: srcBlocksCount,
      blocksAreaM2: srcBlocksArea,
      greenAreaM2: srcGreenArea,
      greenCoveragePct:
        srcGreenPolys.length > 0 && areaM2 > 0
          ? Number(Math.min(100, (srcGreenArea / areaM2) * 100).toFixed(2))
          : null,
      treeCount: srcTreeCount,
      roadLengthM: srcRoadLen,
      amenitiesCount: srcAmenCount,
      landUseCategoriesCount: srcLuCats.size,
    });
  }

  return {
    studyAreaFeature: studyPoly,
    territorialSummary: {
      areaM2,
      areaKm2,
      areaHa,
      perimeterM,
      centroid,
      crsLabel,
      computedAt: new Date().toISOString(),
    },
    buildings: {
      status: hasBldgSource ? 'ok' : 'no-data',
      count: bldgCount,
      footprintSumM2: bldgFootprintSum,
      unionOccupiedM2,
      occupancyPercent,
      sourceUsedLabel: bldgSel.sourceUsedLabel,
      note: hasBldgSource
        ? `Taxa de ocupação calculada por união geométrica (${bldgSel.sourceUsedLabel}).`
        : 'Nenhuma camada de edificações carregada para a fonte selecionada.',
    },
    parcels: {
      status: hasParcelSource ? 'ok' : 'no-data',
      count: parcelCount,
      totalAreaM2: parcelTotalAreaM2,
      avgAreaM2: parcelCount > 0 ? parcelTotalAreaM2 / parcelCount : null,
      sourceUsedLabel: parcelSel.sourceUsedLabel,
      note: hasParcelSource
        ? `Lotes recortados pelo perímetro (${parcelSel.sourceUsedLabel}).`
        : 'Nenhuma camada de lotes carregada para esta análise.',
    },
    blocks: {
      status: hasBlockSource ? 'ok' : 'no-data',
      count: blockCount,
      totalAreaM2: blockTotalAreaM2,
      sourceUsedLabel: blockSel.sourceUsedLabel,
      note: hasBlockSource
        ? `Quadras recortadas pelo perímetro (${blockSel.sourceUsedLabel}).`
        : 'Nenhuma camada de quadras carregada para esta análise.',
    },
    landUse: {
      status: hasAnyLandUseAttribute ? 'ok' : 'no-data',
      classifiedAreaM2,
      unclassifiedAreaM2,
      categories: landUseCategories,
      sourceUsedLabel: luSel.sourceUsedLabel,
      note: hasAnyLandUseAttribute
        ? 'Parcelas sem atributos de uso nos dados carregados não são presumidas como impermeáveis ou devolutas.'
        : 'Não há camadas poligonais com atributos de uso ou zoneamento carregadas.',
    },
    zoning: zoningAnalysis.summary,
    parcelZoning,
    vegetation: {
      status: hasVegSource ? 'ok' : 'no-data',
      greenPolygonCount: greenPolys.length,
      greenAreaM2,
      greenCoveragePercent,
      treePointCount,
      sourceUsedLabel: vegSel.sourceUsedLabel,
      note: hasVegSource
        ? `Cobertura calculada apenas sobre áreas verdes/árvores mapeadas (${vegSel.sourceUsedLabel}).`
        : 'Nenhuma camada de áreas verdes ou arborização carregada.',
    },
    mobility: {
      status: hasRoadSource ? 'ok' : 'no-data',
      roadSegmentCount,
      totalLengthM: roadTotalLengthM,
      totalLengthKm: roadTotalLengthM / 1000,
      byClass: roadRows,
      sourceUsedLabel: roadSel.sourceUsedLabel,
      note: hasRoadSource
        ? `Extensão calculada sobre trechos recortados (${roadSel.sourceUsedLabel}).`
        : 'Nenhuma camada de sistema viário carregada.',
    },
    amenities: {
      status: hasAmenitySource ? 'ok' : 'no-data',
      totalCount: amenityTotalCount,
      byCategory: amenityRows,
      sourceUsedLabel: amenitySourceUsedLabel,
      note: hasAmenitySource
        ? 'Contabiliza pontos internos/fronteira e polígonos intersectados, evitando duplicidades entre PMV e OSM.'
        : 'Nenhuma camada de equipamentos públicos ou transporte carregada.',
    },
    bySource,
    prioritiesApplied: priorities,
    clippedFeatures: {
      type: 'FeatureCollection',
      features: clippedAll,
    },
    sourcesTrace,
  };
}

function getCollectionBbox(fc: FeatureCollection<Geometry>): [number, number, number, number] | null {
  if (!fc.features.length) return null;
  try {
    const b = turf.bbox(fc);
    if (b.length === 4 && b.every(Number.isFinite)) {
      return [b[0], b[1], b[2], b[3]];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Avalia se as camadas de dados já carregadas no projeto possuem extensão geográfica
 * suficiente para cobrir a Área de Estudo atual (ou se será necessário consultar novos dados).
 */
export function evaluateLoadedDataCoverage(
  studyFeature: Feature<Geometry> | null | undefined,
  layers: GeoLayer[],
): StudyAreaCoverageStatus {
  if (!studyFeature) {
    return {
      status: 'no-loaded-layers',
      coveredLayerNames: [],
      uncoveredLayerNames: [],
      message: '',
    };
  }

  const thematicLayers = layers.filter(
    (l) =>
      !l.isStudyArea &&
      l.id !== 'layer-user-drawings' &&
      !l.id.startsWith('layer-buffer-') &&
      l.id !== 'layer-isochrones' &&
      l.id !== 'layer-isochrones-comparison' &&
      l.id !== 'layer-accessibility-highlight' &&
      l.kind !== 'wms' &&
      l.isConnected &&
      (l.data.features.length > 0 || Boolean(l.metadata.queriedBbox)),
  );

  if (thematicLayers.length === 0) {
    return {
      status: 'no-loaded-layers',
      coveredLayerNames: [],
      uncoveredLayerNames: [],
      message: '',
    };
  }

  const studyBbox = safeBbox(studyFeature);
  if (!studyBbox) {
    return {
      status: 'no-loaded-layers',
      coveredLayerNames: [],
      uncoveredLayerNames: [],
      message: '',
    };
  }

  const tol = 1e-5;
  const coveredLayerNames: string[] = [];
  const uncoveredLayerNames: string[] = [];
  let anyOverlap = false;

  for (const layer of thematicLayers) {
    const layerExtent = layer.metadata.queriedBbox ?? getCollectionBbox(layer.data);
    if (!layerExtent) {
      uncoveredLayerNames.push(layer.name);
      continue;
    }

    const coversStudy =
      layerExtent[0] <= studyBbox[0] + tol &&
      layerExtent[1] <= studyBbox[1] + tol &&
      layerExtent[2] >= studyBbox[2] - tol &&
      layerExtent[3] >= studyBbox[3] - tol;

    if (coversStudy) {
      coveredLayerNames.push(layer.name);
      anyOverlap = true;
    } else {
      uncoveredLayerNames.push(layer.name);
      if (boxesOverlap(layerExtent, studyBbox)) {
        anyOverlap = true;
      }
    }
  }

  if (uncoveredLayerNames.length === 0) {
    return {
      status: 'sufficient',
      coveredLayerNames,
      uncoveredLayerNames: [],
      message: `Os dados já carregados (${coveredLayerNames.length} camada(s)) cobrem integralmente o perímetro atual e foram reutilizados na análise.`,
    };
  }

  if (!anyOverlap && coveredLayerNames.length === 0) {
    return {
      status: 'outside',
      coveredLayerNames,
      uncoveredLayerNames,
      message: `A nova Área de Estudo está fora da extensão consultada anteriormente (${uncoveredLayerNames.join(', ')}). Consulte novos dados para atualizar os indicadores desta área.`,
    };
  }

  return {
    status: 'partial',
    coveredLayerNames,
    uncoveredLayerNames,
    message: `O perímetro atual excede a extensão consultada anteriormente para: ${uncoveredLayerNames.join(', ')}. Reaproveitando dados existentes onde há cobertura; consulte novos dados para completar a análise.`,
  };
}
