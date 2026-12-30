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
import type {
  AccessibilityAnalysisCategory,
  AccessibilityAnalysisResult,
  AccessibilityCategoryBandBreakdown,
  AccessibilityEquipmentItem,
  AccessibilityEquipmentSubtypeCount,
  AccessibilityMobilityBand,
  AccessibilityPdfExportPrep,
  AccessibilityPolygonMetricBand,
  AccessibilityScenarioMetrics,
  AccessibilitySourceQueryRecord,
  AccessibilitySpeedComparisonBand,
  AccessibilitySpeedComparisonCategoryRow,
  AccessibilityTraceabilityRecord,
  AccessibilityVegetationBand,
  DataSourceOrigin,
  GeoLayer,
  IndicatorReliabilityStatus,
  IsochroneCalculationResult,
  LayerStyle,
  PolygonCountCriterion,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {DEFAULT_LAYER_STYLE} from '../constants/basemaps';
import type {
  AccessibilityDataBundle,
  LoadedAccessibilitySourceDataset,
} from '../services/accessibilityLoader';
import {safePolygonDifference, safePolygonUnion} from './isochroneGeometry';
import {
  clipLineToStudyArea,
  clipPointsToStudyArea,
  clipPolygonToStudyArea,
  getSourceOriginLabel,
  unionPolygonsSafe,
} from './spatialAnalysis';

export const ACCESSIBILITY_HIGHLIGHT_COLORS: Record<
  AccessibilityEquipmentItem['category'],
  string
> = {
  educacao: '#4f46e5',
  saude: '#dc2626',
  assistencia: '#9333ea',
  outros_equipamentos: '#0f766e',
  pontos_onibus: '#d97706',
};

const SUBTYPE_PALETTE = [
  '#4f46e5',
  '#0284c7',
  '#0f766e',
  '#d97706',
  '#dc2626',
  '#9333ea',
  '#16a34a',
  '#475569',
];

export const RELIABILITY_STATUS_LABELS: Record<IndicatorReliabilityStatus, string> = {
  calculated: 'Calculado e validado',
  partial: 'Resultado parcial',
  'source-unavailable': 'Fonte indisponível',
  'no-features': 'Sem feições encontradas',
  'not-available': 'Informação não disponível',
};

const OSM_COMMERCIAL_EXCLUDE = new Set([
  'restaurant',
  'cafe',
  'fast_food',
  'bar',
  'pub',
  'biergarten',
  'ice_cream',
  'food_court',
  'bank',
  'atm',
  'bureau_de_change',
  'fuel',
  'car_wash',
  'car_rental',
  'parking',
  'parking_space',
  'bicycle_parking',
  'motorcycle_parking',
  'taxi',
  'bench',
  'waste_basket',
  'recycling',
  'vending_machine',
  'toilets',
  'drinking_water',
  'fountain',
  'shelter',
  'telephone',
  'post_box',
  'charging_station',
  'place_of_worship',
  'veterinary',
  'nightclub',
  'casino',
]);

function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizeEquipmentNameForMatch(raw: unknown): string {
  let s = normalizeText(raw);
  if (!s) return '';
  s = s
    .replace(/\b(emef|cmei|emei|eeefm|ue|ubs|us|cras|creas|caps|upa|pmv)\b/g, ' ')
    .replace(/\b(escola municipal|unidade de saude|centro de referencia)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

export function extractEquipmentDisplayName(props: Record<string, unknown>, fallback = 'Sem nome cadastrado'): string {
  const candidates = [
    props.nomeUnidade,
    props.nomeLocal,
    props.nome_equipamento,
    props.nomeFantasia,
    props.nome,
    props.name,
    props.descricao,
    props.tipo,
    props.areaAtuacao,
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && String(c).trim() !== '') {
      return String(c).trim();
    }
  }
  return fallback;
}

export function classifyPublicEquipmentCategory(
  props: Record<string, unknown>,
  layerName: string,
  serviceLayerId?: number,
  sourceOrigin: DataSourceOrigin = 'vitoria-pmv',
): {
  category: AccessibilityEquipmentItem['category'] | null;
  subtype: string;
} {
  const area = normalizeText(props.areaAtuacao ?? props.area_atuacao ?? props.categoria);
  const tipo = normalizeText(props.tipo ?? props.tipologia ?? props.subtipo);
  const nome = normalizeText(props.nomeUnidade ?? props.nomeLocal ?? props.nome ?? props.name);
  const amenity = normalizeText(props.amenity);
  const healthcare = normalizeText(props.healthcare);
  const publicTransport = normalizeText(props.public_transport);
  const highway = normalizeText(props.highway);
  const office = normalizeText(props.office);
  const leisure = normalizeText(props.leisure);
  const layerLow = normalizeText(layerName);

  // 1. Pontos de ônibus
  if (
    serviceLayerId === 1 ||
    layerLow.includes('onibus') ||
    highway === 'bus_stop' ||
    amenity === 'bus_station' ||
    publicTransport !== ''
  ) {
    const sub =
      props.tipo && String(props.tipo).trim()
        ? String(props.tipo).trim()
        : highway === 'bus_stop' || publicTransport
          ? 'Ponto de parada (OSM)'
          : 'Ponto de ônibus';
    return {category: 'pontos_onibus', subtype: sub};
  }

  // Filtrar ruído comercial privado do OSM (restaurantes, caixas eletrônicos, estacionamentos etc.)
  if (sourceOrigin === 'osm' && amenity && OSM_COMMERCIAL_EXCLUDE.has(amenity) && !healthcare && office !== 'government') {
    return {category: null, subtype: ''};
  }

  // 2. Educação
  if (
    serviceLayerId === 21 ||
    layerLow.includes('educacao') ||
    area.includes('educa') ||
    area.includes('ensino') ||
    ['school', 'kindergarten', 'college', 'university', 'library'].includes(amenity) ||
    /\b(cmei|emef|emei|escola|creche|faculdade|universidade|biblioteca|ensino)\b/.test(
      `${tipo} ${nome}`,
    )
  ) {
    let subtype = 'Educação';
    if (/\b(cmei|creche|infantil)\b/.test(`${tipo} ${nome}`) || amenity === 'kindergarten') {
      subtype = 'Educação Infantil / CMEI / Creche';
    } else if (/\b(emef|fundamental|escola)\b/.test(`${tipo} ${nome}`) || amenity === 'school') {
      subtype = 'Ensino Fundamental / Escola';
    } else if (
      /\b(faculdade|universidade|tecnic|superior|ifes|ufes)\b/.test(`${tipo} ${nome}`) ||
      amenity === 'college' ||
      amenity === 'university'
    ) {
      subtype = 'Ensino Técnico / Superior';
    } else if (amenity === 'library' || nome.includes('biblioteca')) {
      subtype = 'Biblioteca';
    } else if (props.tipo && String(props.tipo).trim()) {
      subtype = String(props.tipo).trim();
    }
    return {category: 'educacao', subtype};
  }

  // 3. Saúde
  if (
    serviceLayerId === 48 ||
    layerLow.includes('saude') ||
    area.includes('saud') ||
    healthcare !== '' ||
    ['hospital', 'clinic', 'doctors', 'dentist', 'pharmacy'].includes(amenity) ||
    /\b(ubs|us |unidade de saude|hospital|clinica|pronto atendimento|upa|caps|policlinica|farmacia)\b/.test(
      `${tipo} ${nome}`,
    )
  ) {
    let subtype = 'Saúde';
    if (amenity === 'hospital' || /\b(hospital|pronto atendimento|upa)\b/.test(`${tipo} ${nome}`)) {
      subtype = 'Hospital / Urgência';
    } else if (
      /\b(ubs|us |unidade de saude|unidade basica|clinica|policlinica|caps)\b/.test(`${tipo} ${nome}`) ||
      amenity === 'clinic' ||
      amenity === 'doctors' ||
      healthcare
    ) {
      subtype = 'Unidade de Saúde / Clínica';
    } else if (amenity === 'pharmacy' || nome.includes('farmacia')) {
      subtype = 'Farmácia / Assistência Farmacêutica';
    } else if (props.tipo && String(props.tipo).trim()) {
      subtype = String(props.tipo).trim();
    }
    return {category: 'saude', subtype};
  }

  // 4. Assistência Social
  if (
    serviceLayerId === 47 ||
    layerLow.includes('socioassistencial') ||
    layerLow.includes('assistencia') ||
    area.includes('assist') ||
    area.includes('socio') ||
    ['social_facility', 'social_centre'].includes(amenity) ||
    /\b(cras|creas|centro pop|assistencia|socioassist|convivencia|cajun|acolhimento|abrigo)\b/.test(
      `${tipo} ${nome}`,
    )
  ) {
    let subtype = 'Assistência Social';
    if (nome.includes('cras') || tipo.includes('cras')) subtype = 'CRAS';
    else if (nome.includes('creas') || tipo.includes('creas')) subtype = 'CREAS';
    else if (nome.includes('cajun') || tipo.includes('cajun')) subtype = 'CAJUN / Convivência';
    else if (props.tipo && String(props.tipo).trim()) subtype = String(props.tipo).trim();
    return {category: 'assistencia', subtype};
  }

  // 5. Outros equipamentos públicos (Cultura, Esporte/Lazer, Praças, Adm Pública, Segurança)
  if (
    serviceLayerId === 3 ||
    layerLow.includes('praca') ||
    leisure === 'park' ||
    leisure === 'sports_centre' ||
    leisure === 'playground'
  ) {
    return {
      category: 'outros_equipamentos',
      subtype: serviceLayerId === 3 || layerLow.includes('praca') ? 'Praça / Lazer' : 'Esporte e Lazer',
    };
  }

  if (
    ['arts_centre', 'theatre', 'cinema', 'museum', 'community_centre'].includes(amenity) ||
    area.includes('cultur') ||
    /\b(teatro|museu|centro cultural|casa de cultura)\b/.test(`${tipo} ${nome}`)
  ) {
    return {category: 'outros_equipamentos', subtype: 'Cultura'};
  }

  if (
    area.includes('esport') ||
    area.includes('lazer') ||
    /\b(ginasio|estadio|quadra poliesportiva|campo|esporte|lazer)\b/.test(`${tipo} ${nome}`)
  ) {
    return {category: 'outros_equipamentos', subtype: 'Esporte e Lazer'};
  }

  if (
    ['townhall', 'courthouse', 'police', 'fire_station', 'post_office'].includes(amenity) ||
    office === 'government' ||
    area.includes('admin') ||
    area.includes('seguran') ||
    area.includes('governo') ||
    /\b(prefeitura|delegacia|batalhao|bombeiro|guarda|tribunal|secretaria|correios)\b/.test(
      `${tipo} ${nome}`,
    )
  ) {
    return {
      category: 'outros_equipamentos',
      subtype:
        amenity === 'police' || amenity === 'fire_station' || area.includes('seguran')
          ? 'Segurança Pública'
          : 'Administração Pública',
    };
  }

  // Equipamentos genéricos da camada oficial PMV ID 0 ou camadas locais de equipamentos
  if (serviceLayerId === 0 || layerLow.includes('equipamento') || sourceOrigin === 'local-file') {
    const rawSub = String(props.areaAtuacao ?? props.tipo ?? 'Equipamento Público').trim();
    return {
      category: 'outros_equipamentos',
      subtype: rawSub || 'Equipamento Público',
    };
  }

  return {category: null, subtype: ''};
}

function getPointRep(feature: Feature<Geometry>): Feature<Point> | null {
  try {
    if (!feature.geometry) return null;
    if (feature.geometry.type === 'Point') return feature as Feature<Point>;
    return turf.centroid(feature);
  } catch {
    return null;
  }
}

function makeStableFeatureId(
  feature: Feature<Geometry>,
  sourceKey: string,
  index: number,
): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const explicitId =
    props.codUnidadeEquipamentoUrbano ??
    props.osm_id ??
    props.OBJECTID ??
    props.objectid ??
    props.FID ??
    props.id ??
    props.codArvore ??
    props.codPraca;
  if (explicitId !== undefined && explicitId !== null && String(explicitId).trim() !== '') {
    return `${sourceKey}::${String(explicitId).trim()}`;
  }
  const pt = getPointRep(feature);
  if (pt) {
    return `${sourceKey}::${pt.geometry.coordinates[0].toFixed(6)},${pt.geometry.coordinates[1].toFixed(6)}::${index}`;
  }
  return `${sourceKey}::idx-${index}`;
}

export interface RawEquipmentCandidate {
  stableId: string;
  domainId: string | null;
  name: string;
  normalizedName: string;
  category: AccessibilityEquipmentItem['category'];
  subtype: string;
  sourceOrigin: DataSourceOrigin;
  sourceLabel: string;
  layerName: string;
  point: Feature<Point> | null;
  centroid: [number, number] | null;
  feature: Feature<Geometry>;
  properties: Record<string, unknown>;
}

/**
 * Deduplicação inteligente de equipamentos:
 * - Nunca descarta equipamentos de categorias distintas só pela proximidade física.
 * - Só considera duplicado quando compartilha identificador único OU pertence à mesma categoria
 *   semântica com correspondência de nome/subtipo + proximidade espacial.
 */
export function deduplicateEquipmentsForAccessibility(
  candidates: RawEquipmentCandidate[],
): {
  kept: RawEquipmentCandidate[];
  pmvRawCount: number;
  osmRawCount: number;
  osmDiscardedDuplicates: number;
  osmAddedComplements: number;
} {
  // Ordenar: PMV primeiro (e dentro de PMV, camadas temáticas especializadas Educação/Saúde/Assistência
  // antes da camada geral ID 0 para manter atributos temáticos mais ricos), depois locais, depois OSM.
  const priorityWeight = (c: RawEquipmentCandidate): number => {
    if (c.sourceOrigin === 'vitoria-pmv') {
      const low = normalizeText(c.layerName);
      if (low.includes('educacao') || low.includes('saude') || low.includes('socioassistencial')) {
        return 0;
      }
      return 1;
    }
    if (c.sourceOrigin === 'local-file' || c.sourceOrigin === 'external-service') return 2;
    return 3;
  };

  const ordered = [...candidates].sort((a, b) => priorityWeight(a) - priorityWeight(b));
  const kept: RawEquipmentCandidate[] = [];
  let pmvRawCount = 0;
  let osmRawCount = 0;
  let osmDiscardedDuplicates = 0;
  let osmAddedComplements = 0;

  for (const cand of ordered) {
    if (cand.sourceOrigin === 'vitoria-pmv') pmvRawCount += 1;
    if (cand.sourceOrigin === 'osm') osmRawCount += 1;

    let duplicateOfExisting = false;
    for (const ref of kept) {
      // 1. Mesmo identificador institucional único (ex.: codUnidadeEquipamentoUrbano)
      if (cand.domainId && ref.domainId && cand.domainId === ref.domainId && cand.category === ref.category) {
        duplicateOfExisting = true;
        break;
      }

      // 2. Categorias distintas nunca são descartadas por proximidade
      if (cand.category !== ref.category) {
        continue;
      }

      if (!cand.point || !ref.point) continue;
      const distM = turf.distance(cand.point, ref.point, {units: 'meters'});

      const namesBothPresent = cand.normalizedName.length >= 3 && ref.normalizedName.length >= 3;
      const namesMatch =
        namesBothPresent &&
        (cand.normalizedName === ref.normalizedName ||
          cand.normalizedName.includes(ref.normalizedName) ||
          ref.normalizedName.includes(cand.normalizedName));

      const sameOrGenericName =
        namesMatch ||
        ((!cand.normalizedName || !ref.normalizedName) &&
          normalizeText(cand.subtype) === normalizeText(ref.subtype));

      // Mesma categoria + nomes compatíveis até 150m, ou mesma categoria + <= 25m sem divergência nominal explícita
      if (namesMatch && distM <= 150) {
        duplicateOfExisting = true;
        break;
      }
      if (!namesBothPresent && sameOrGenericName && distM <= 25) {
        duplicateOfExisting = true;
        break;
      }
      // Mesmo ponto muito próximo (<= 12m) entre PMV geral e PMV temática com subtipos compatíveis
      if (
        cand.sourceOrigin === 'vitoria-pmv' &&
        ref.sourceOrigin === 'vitoria-pmv' &&
        distM <= 15 &&
        (namesMatch || !namesBothPresent)
      ) {
        duplicateOfExisting = true;
        break;
      }
    }

    if (duplicateOfExisting) {
      if (cand.sourceOrigin === 'osm') osmDiscardedDuplicates += 1;
      continue;
    }

    kept.push(cand);
    if (cand.sourceOrigin === 'osm') osmAddedComplements += 1;
  }

  return {
    kept,
    pmvRawCount,
    osmRawCount,
    osmDiscardedDuplicates,
    osmAddedComplements,
  };
}

function boxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function getSafeBbox(f: Feature<Geometry>): [number, number, number, number] | null {
  try {
    const b = turf.bbox(f);
    return b.length === 4 && b.every(Number.isFinite) ? [b[0], b[1], b[2], b[3]] : null;
  } catch {
    return null;
  }
}

function featureMatchesCriterion(
  feat: Feature<Geometry>,
  bandPoly: Feature<Polygon | MultiPolygon>,
  bandBbox: [number, number, number, number],
  criterion: PolygonCountCriterion,
): {matched: boolean; clippedPolys: Feature<Polygon | MultiPolygon>[]; fullContained: boolean} {
  const fBox = getSafeBbox(feat);
  if (fBox && !boxesOverlap(fBox, bandBbox)) {
    return {matched: false, clippedPolys: [], fullContained: false};
  }

  if (feat.geometry.type === 'Point' || feat.geometry.type === 'MultiPoint') {
    const kept = clipPointsToStudyArea(
      feat as Feature<Point | MultiPoint>,
      bandPoly,
      bandBbox,
    );
    return {matched: kept.length > 0, clippedPolys: [], fullContained: kept.length > 0};
  }

  if (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon') {
    return {matched: false, clippedPolys: [], fullContained: false};
  }

  const polyFeat = feat as Feature<Polygon | MultiPolygon>;
  const clipped = clipPolygonToStudyArea(polyFeat, bandPoly, bandBbox);
  if (clipped.length === 0) {
    return {matched: false, clippedPolys: [], fullContained: false};
  }

  let origArea = 0;
  try {
    origArea = turf.area(polyFeat);
  } catch {
    origArea = 0;
  }
  const clippedArea = clipped.reduce((s, p) => {
    try {
      return s + turf.area(p);
    } catch {
      return s;
    }
  }, 0);
  const fullContained = origArea > 0 && clippedArea >= origArea * 0.99;

  if (criterion === 'within') {
    let withinOk = fullContained;
    try {
      if (polyFeat.geometry.type === 'Polygon') {
        withinOk = turf.booleanWithin(polyFeat, bandPoly) || fullContained;
      }
    } catch {
      withinOk = fullContained;
    }
    return {matched: withinOk, clippedPolys: withinOk ? clipped : [], fullContained};
  }

  if (criterion === 'centroid') {
    try {
      const c = turf.centroid(polyFeat);
      const inside = turf.booleanPointInPolygon(c, bandPoly, {ignoreBoundary: false});
      return {matched: inside, clippedPolys: inside ? clipped : [], fullContained};
    } catch {
      return {matched: false, clippedPolys: [], fullContained};
    }
  }

  // 'intersects' (padrão)
  return {matched: true, clippedPolys: clipped, fullContained};
}

function buildSubtypeList(items: AccessibilityEquipmentItem[]): AccessibilityEquipmentSubtypeCount[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = item.subtype || 'Não classificado';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([subtype, count], idx) => ({
      subtype,
      count,
      color: SUBTYPE_PALETTE[idx % SUBTYPE_PALETTE.length],
    }));
}

function resolveCategoryReliability(
  category: AccessibilityAnalysisCategory,
  selectedCategories: Set<AccessibilityAnalysisCategory>,
  records: AccessibilitySourceQueryRecord[],
  usedFallbackNotice?: string,
  totalFound?: number,
): {status: IndicatorReliabilityStatus; note: string} {
  if (!selectedCategories.has(category)) {
    return {
      status: 'not-available',
      note: 'Categoria não selecionada para esta execução.',
    };
  }

  const relevant = records.filter((r) => r.categoriesCovered.includes(category));
  if (relevant.length === 0) {
    return {
      status: 'source-unavailable',
      note: 'Nenhuma fonte ativa configurada para esta categoria.',
    };
  }

  const okRecs = relevant.filter((r) => r.status === 'ok');
  const partialRecs = relevant.filter((r) => r.status === 'partial');
  const errRecs = relevant.filter((r) => r.status === 'error' || r.status === 'cancelled');

  if (okRecs.length === 0 && partialRecs.length === 0) {
    const firstErr = errRecs[0]?.errorMessage || 'Falha de conectividade ao consultar os serviços.';
    return {
      status: 'source-unavailable',
      note: `Fonte indisponível (${firstErr}). Valor numérico omitido para não confundir falha com ausência real.`,
    };
  }

  if (partialRecs.length > 0 || errRecs.length > 0 || usedFallbackNotice) {
    const errSources = errRecs.map((e) => e.layerName).join(', ');
    const note = [
      usedFallbackNotice,
      partialRecs.length > 0 ? 'Consulta truncada pelo limite máximo de segurança.' : '',
      errRecs.length > 0 ? `Fontes indisponíveis: ${errSources}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      status: 'partial',
      note: note || 'Resultado parcial com fontes complementares.',
    };
  }

  if (totalFound !== undefined && totalFound === 0) {
    return {
      status: 'no-features',
      note: 'Fontes consultadas com sucesso, sem feições encontradas dentro das isócronas.',
    };
  }

  return {
    status: 'calculated',
    note: `Calculado sobre ${okRecs.map((r) => r.layerName).join(', ')}.`,
  };
}

function selectPrimaryVectorDatasets(
  datasets: LoadedAccessibilitySourceDataset[],
  records: AccessibilitySourceQueryRecord[],
  category: AccessibilityAnalysisCategory,
): {
  selected: LoadedAccessibilitySourceDataset[];
  fallbackNotice?: string;
} {
  const matching = datasets.filter((d) => d.record.categoriesCovered.includes(category));
  const pmvDatasets = matching.filter((d) => d.sourceOrigin === 'vitoria-pmv');
  const localDatasets = matching.filter(
    (d) => d.sourceOrigin === 'local-file' || d.sourceOrigin === 'external-service',
  );
  const osmDatasets = matching.filter((d) => d.sourceOrigin === 'osm');

  const pmvErrors = records.filter(
    (r) =>
      r.categoriesCovered.includes(category) &&
      r.sourceOrigin === 'vitoria-pmv' &&
      r.status === 'error',
  );

  if (pmvDatasets.length > 0) {
    // Caso especial para Áreas Verdes e Sistema Viário: PMV tem múltiplas camadas complementares (ex.: Parques + Praças; Viário + Ciclovias)
    if (category === 'areas_verdes' || category === 'sistema_viario') {
      const hasAnyPmvFeatures = pmvDatasets.some((d) => d.features.length > 0);
      if (hasAnyPmvFeatures || osmDatasets.length === 0) {
        return {
          selected: [...pmvDatasets, ...localDatasets],
          fallbackNotice:
            pmvErrors.length > 0
              ? `Parte das camadas PMV falhou (${pmvErrors.map((e) => e.layerName).join(', ')}).`
              : undefined,
        };
      }
    } else {
      return {
        selected: [...pmvDatasets, ...localDatasets],
        fallbackNotice:
          pmvErrors.length > 0
            ? `Parte das camadas PMV falhou (${pmvErrors.map((e) => e.layerName).join(', ')}).`
            : undefined,
      };
    }
  }

  if (osmDatasets.length > 0 || localDatasets.length > 0) {
    return {
      selected: [...osmDatasets, ...localDatasets],
      fallbackNotice:
        pmvErrors.length > 0
          ? `Fonte oficial PMV indisponível (${pmvErrors[0].layerName}); utilizando complemento OpenStreetMap/local.`
          : undefined,
    };
  }

  return {selected: []};
}

function emptyPolygonMetricBand(): AccessibilityPolygonMetricBand {
  return {
    count: 0,
    clippedAreaM2: 0,
    clippedAreaHa: 0,
    unionAreaM2: 0,
    unionAreaHa: 0,
    partialIntersectionsCount: 0,
    fullContainmentCount: 0,
  };
}

function emptyVegetationBand(): AccessibilityVegetationBand {
  return {
    treePointCount: 0,
    greenPolygonCount: 0,
    greenAreaUnionM2: 0,
    greenAreaUnionHa: 0,
    canopyAreaM2: null,
    canopyStatus: 'not-available',
    canopyNote: 'Informação não disponível: sem atributo de copa nas feições.',
  };
}

function emptyMobilityBand(): AccessibilityMobilityBand {
  return {
    busStopsCount: 0,
    roadSegmentCount: 0,
    roadLengthM: 0,
    roadLengthKm: 0,
    cyclewaySegmentCount: 0,
    cyclewayLengthM: 0,
    cyclewayLengthKm: 0,
  };
}

function extractCanopyAreaM2(props: Record<string, unknown>): number | null {
  const areaVal = Number(props.area_copa ?? props.copa_m2 ?? props.canopy_area);
  if (Number.isFinite(areaVal) && areaVal > 0) return areaVal;

  const diamVal = Number(
    props.diametro_copa ?? props.diam_copa ?? props.copa ?? props.crown_diameter ?? props.crown,
  );
  if (Number.isFinite(diamVal) && diamVal > 0) {
    const r = diamVal / 2;
    return Math.PI * r * r;
  }
  return null;
}

function isCyclewayFeature(props: Record<string, unknown>, layerName: string): boolean {
  const layerLow = normalizeText(layerName);
  const hw = normalizeText(props.highway);
  const cw = normalizeText(props.cycleway);
  const tipo = normalizeText(props.tipo ?? props.tipologia ?? props.nome);
  return (
    layerLow.includes('ciclovia') ||
    hw === 'cycleway' ||
    cw === 'track' ||
    cw === 'lane' ||
    tipo.includes('ciclovia') ||
    tipo.includes('ciclofaixa')
  );
}

/**
 * Executa o motor espacial de Acessibilidade Territorial sobre os cenários de isócrona ativos
 * (4,8 km/h e/ou 3,0 km/h) e os dados geográficos carregados.
 */
export function computeTerritorialAccessibilityAnalysis(params: {
  scenarios: IsochroneCalculationResult[];
  primarySpeedKmh: WalkingSpeedKmh;
  selectedCategories: AccessibilityAnalysisCategory[];
  criterion: PolygonCountCriterion;
  bundle: AccessibilityDataBundle;
}): AccessibilityAnalysisResult {
  const {scenarios, primarySpeedKmh, selectedCategories, criterion, bundle} = params;
  const selectedSet = new Set(selectedCategories);
  const primaryScenario =
    scenarios.find((s) => s.walkingSpeedKmh === primarySpeedKmh) ?? scenarios[0];

  // 1. Extrair e deduplicar todos os equipamentos públicos + pontos de ônibus
  const equipmentCategories: AccessibilityAnalysisCategory[] = [
    'educacao',
    'saude',
    'assistencia',
    'outros_equipamentos',
    'pontos_onibus',
  ];

  const rawEquipCandidates: RawEquipmentCandidate[] = [];
  for (const ds of bundle.datasets) {
    if (!ds.record.categoriesCovered.some((c) => equipmentCategories.includes(c))) {
      continue;
    }
    for (let i = 0; i < ds.features.length; i++) {
      const feat = ds.features[i];
      if (!feat?.geometry) continue;
      const props = (feat.properties ?? {}) as Record<string, unknown>;
      const classified = classifyPublicEquipmentCategory(
        props,
        ds.layerName,
        ds.arcgisLayerId,
        ds.sourceOrigin,
      );
      if (!classified.category) continue;
      if (!selectedSet.has(classified.category)) continue;
      // Para Praças (ID 3), evitar contar feições da camada de Parques se vierem apenas como áreas verdes
      if (ds.arcgisLayerId === 38 && classified.category === 'outros_equipamentos') continue;

      const pt = getPointRep(feat);
      const name = extractEquipmentDisplayName(props);
      const rawDomId = props.codUnidadeEquipamentoUrbano ?? props.codPraca ?? props.osm_id;
      rawEquipCandidates.push({
        stableId: makeStableFeatureId(feat, ds.record.sourceKey, i),
        domainId: rawDomId !== undefined && rawDomId !== null ? String(rawDomId).trim() : null,
        name,
        normalizedName: normalizeEquipmentNameForMatch(name),
        category: classified.category,
        subtype: classified.subtype,
        sourceOrigin: ds.sourceOrigin,
        sourceLabel: ds.record.sourceLabel,
        layerName: ds.layerName,
        point: pt,
        centroid: pt ? [pt.geometry.coordinates[0], pt.geometry.coordinates[1]] : null,
        feature: feat,
        properties: props,
      });
    }
  }

  const deduped = deduplicateEquipmentsForAccessibility(rawEquipCandidates);

  // Preparar conjuntos de polígonos por cenário (5, 10, 15 cumulativos + 0-5, 5-10, 10-15 exclusivos)
  type BandPolys = {
    cum: Record<5 | 10 | 15, Feature<Polygon | MultiPolygon> | null>;
    cumBbox: Record<5 | 10 | 15, [number, number, number, number] | null>;
    exc: Record<'0-5' | '5-10' | '10-15', Feature<Polygon | MultiPolygon> | null>;
    excBbox: Record<'0-5' | '5-10' | '10-15', [number, number, number, number] | null>;
  };

  const scenarioPolysMap = new Map<WalkingSpeedKmh, BandPolys>();
  for (const sc of scenarios) {
    const p5 = sc.featureCollection.features.find((f) => Number(f.properties?.contour) === 5) ?? null;
    const p10 = sc.featureCollection.features.find((f) => Number(f.properties?.contour) === 10) ?? null;
    const p15 = sc.featureCollection.features.find((f) => Number(f.properties?.contour) === 15) ?? null;

    const ring0_5 = p5;
    const ring5_10 = p10 && p5 ? safePolygonDifference(p10, p5) : p10;
    const union10 = p5 && p10 ? safePolygonUnion([p5, p10]) : p10 ?? p5;
    const ring10_15 = p15 && union10 ? safePolygonDifference(p15, union10) : p15;

    scenarioPolysMap.set(sc.walkingSpeedKmh, {
      cum: {5: p5, 10: p10, 15: p15},
      cumBbox: {
        5: p5 ? getSafeBbox(p5) : null,
        10: p10 ? getSafeBbox(p10) : null,
        15: p15 ? getSafeBbox(p15) : null,
      },
      exc: {'0-5': ring0_5, '5-10': ring5_10, '10-15': ring10_15},
      excBbox: {
        '0-5': ring0_5 ? getSafeBbox(ring0_5) : null,
        '5-10': ring5_10 ? getSafeBbox(ring5_10) : null,
        '10-15': ring10_15 ? getSafeBbox(ring10_15) : null,
      },
    });
  }

  // Avaliar alcance por equipamento em 4,8 km/h e 3,0 km/h (bandas reais de cada cenário)
  const fastPolys = scenarioPolysMap.get(4.8);
  const slowPolys = scenarioPolysMap.get(3.0);

  const checkEquipmentInScenario = (
    cand: RawEquipmentCandidate,
    bp: BandPolys | undefined,
  ): {in5: boolean; in10: boolean; in15: boolean; minTime: 5 | 10 | 15 | null; excBand: '0-5' | '5-10' | '10-15' | null} => {
    if (!bp) return {in5: false, in10: false, in15: false, minTime: null, excBand: null};
    const testBand = (min: 5 | 10 | 15): boolean => {
      const poly = bp.cum[min];
      const box = bp.cumBbox[min];
      if (!poly || !box) return false;
      if (cand.feature.geometry.type === 'Point' || cand.feature.geometry.type === 'MultiPoint') {
        return featureMatchesCriterion(cand.feature, poly, box, 'intersects').matched;
      }
      return featureMatchesCriterion(cand.feature, poly, box, criterion).matched;
    };
    const raw5 = testBand(5);
    const raw10 = testBand(10);
    const raw15 = testBand(15);
    const minTime: 5 | 10 | 15 | null = raw5 ? 5 : raw10 ? 10 : raw15 ? 15 : null;
    const excBand: '0-5' | '5-10' | '10-15' | null =
      minTime === 5 ? '0-5' : minTime === 10 ? '5-10' : minTime === 15 ? '10-15' : null;
    return {
      in5: raw5,
      in10: raw5 || raw10,
      in15: raw5 || raw10 || raw15,
      minTime,
      excBand,
    };
  };

  // Rastrear quais itens pertencem a cada banda real em 4,8 e 3,0 para comparação exata
  const equipMembership = new Map<
    string,
    {
      item: AccessibilityEquipmentItem;
      fast: {in5: boolean; in10: boolean; in15: boolean};
      slow: {in5: boolean; in10: boolean; in15: boolean};
    }
  >();

  const equipments: AccessibilityEquipmentItem[] = [];

  for (const cand of deduped.kept) {
    const fRes = checkEquipmentInScenario(cand, fastPolys);
    const sRes = checkEquipmentInScenario(cand, slowPolys);
    if (fRes.minTime === null && sRes.minTime === null) continue;

    const item: AccessibilityEquipmentItem = {
      stableId: cand.stableId,
      name: cand.name,
      category: cand.category,
      subtype: cand.subtype,
      sourceOrigin: cand.sourceOrigin,
      sourceLabel: cand.sourceLabel,
      layerName: cand.layerName,
      minTimeFast: fRes.minTime,
      minTimeSlow: sRes.minTime,
      exclusiveBandFast: fRes.excBand,
      exclusiveBandSlow: sRes.excBand,
      centroid: cand.centroid,
      feature: cand.feature,
      properties: cand.properties,
    };
    equipments.push(item);
    equipMembership.set(item.stableId, {
      item,
      fast: {in5: fRes.in5, in10: fRes.in10, in15: fRes.in15},
      slow: {in5: sRes.in5, in10: sRes.in10, in15: sRes.in15},
    });
  }

  // Função auxiliar para métricas de polígonos (Edificações, Lotes, Quadras) por cenário
  const polygonIdSetsByScenarioBand = new Map<
    WalkingSpeedKmh,
    Record<'edificacoes' | 'lotes' | 'quadras' | 'arvores', Record<5 | 10 | 15, Set<string>>>
  >();

  const scenariosMetrics: Partial<Record<WalkingSpeedKmh, AccessibilityScenarioMetrics>> = {};

  for (const sc of scenarios) {
    const bp = scenarioPolysMap.get(sc.walkingSpeedKmh)!;
    const isFast = sc.walkingSpeedKmh === 4.8;

    const idSets: Record<
      'edificacoes' | 'lotes' | 'quadras' | 'arvores',
      Record<5 | 10 | 15, Set<string>>
    > = {
      edificacoes: {5: new Set(), 10: new Set(), 15: new Set()},
      lotes: {5: new Set(), 10: new Set(), 15: new Set()},
      quadras: {5: new Set(), 10: new Set(), 15: new Set()},
      arvores: {5: new Set(), 10: new Set(), 15: new Set()},
    };
    polygonIdSetsByScenarioBand.set(sc.walkingSpeedKmh, idSets);

    // A) Equipamentos por categoria
    const buildEquipBreakdown = (
      cat: AccessibilityEquipmentItem['category'],
    ): AccessibilityCategoryBandBreakdown => {
      const catItems = equipments.filter((e) => {
        if (e.category !== cat) return false;
        const m = isFast ? e.minTimeFast : e.minTimeSlow;
        return m !== null;
      });
      const inBand5 = catItems.filter((e) => (isFast ? e.minTimeFast : e.minTimeSlow) === 5);
      const inBand10 = catItems.filter((e) => {
        const m = isFast ? e.minTimeFast : e.minTimeSlow;
        return m === 5 || m === 10;
      });
      const inBand15 = catItems;

      const exc5 = inBand5;
      const exc10 = catItems.filter((e) => (isFast ? e.minTimeFast : e.minTimeSlow) === 10);
      const exc15 = catItems.filter((e) => (isFast ? e.minTimeFast : e.minTimeSlow) === 15);

      const rel = resolveCategoryReliability(cat, selectedSet, bundle.records, undefined, catItems.length);
      return {
        status: rel.status,
        statusNote: rel.note,
        cumulative: {5: inBand5.length, 10: inBand10.length, 15: inBand15.length},
        exclusive: {'0-5': exc5.length, '5-10': exc10.length, '10-15': exc15.length},
        subtypesCumulative: {
          5: buildSubtypeList(inBand5),
          10: buildSubtypeList(inBand10),
          15: buildSubtypeList(inBand15),
        },
        subtypesExclusive: {
          '0-5': buildSubtypeList(exc5),
          '5-10': buildSubtypeList(exc10),
          '10-15': buildSubtypeList(exc15),
        },
      };
    };

    // B) Polígonos (Edificações, Lotes, Quadras)
    const computePolygonDomain = (
      cat: 'edificacoes' | 'lotes' | 'quadras',
    ): {
      status: IndicatorReliabilityStatus;
      statusNote: string;
      cumulative: Record<5 | 10 | 15, AccessibilityPolygonMetricBand>;
      exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityPolygonMetricBand>;
    } => {
      const {selected: dsList, fallbackNotice} = selectPrimaryVectorDatasets(
        bundle.datasets,
        bundle.records,
        cat,
      );

      const cumulative: Record<5 | 10 | 15, AccessibilityPolygonMetricBand> = {
        5: emptyPolygonMetricBand(),
        10: emptyPolygonMetricBand(),
        15: emptyPolygonMetricBand(),
      };
      const exclusive: Record<'0-5' | '5-10' | '10-15', AccessibilityPolygonMetricBand> = {
        '0-5': emptyPolygonMetricBand(),
        '5-10': emptyPolygonMetricBand(),
        '10-15': emptyPolygonMetricBand(),
      };

      if (!selectedSet.has(cat) || dsList.length === 0) {
        const rel = resolveCategoryReliability(cat, selectedSet, bundle.records, fallbackNotice);
        return {status: rel.status, statusNote: rel.note, cumulative, exclusive};
      }

      const uniqueFeats: Array<{id: string; feature: Feature<Polygon | MultiPolygon>}> = [];
      const seenFeatIds = new Set<string>();
      for (const ds of dsList) {
        for (let i = 0; i < ds.features.length; i++) {
          const f = ds.features[i];
          if (!f?.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
            continue;
          }
          const sid = makeStableFeatureId(f, ds.record.sourceKey, i);
          if (seenFeatIds.has(sid)) continue;
          seenFeatIds.add(sid);
          uniqueFeats.push({id: sid, feature: f as Feature<Polygon | MultiPolygon>});
        }
      }

      const firstReachedByFeat = new Map<string, 5 | 10 | 15>();

      for (const min of [5, 10, 15] as const) {
        const bandPoly = bp.cum[min];
        const bandBox = bp.cumBbox[min];
        if (!bandPoly || !bandBox) continue;

        const clippedPiecesForUnion: Feature<Polygon | MultiPolygon>[] = [];
        let sumClippedArea = 0;
        let partialCount = 0;
        let fullCount = 0;

        for (const uf of uniqueFeats) {
          const match = featureMatchesCriterion(uf.feature, bandPoly, bandBox, criterion);
          if (!match.matched) continue;
          idSets[cat][min].add(uf.id);
          if (!firstReachedByFeat.has(uf.id)) {
            firstReachedByFeat.set(uf.id, min);
          }
          if (match.fullContained) fullCount += 1;
          else partialCount += 1;

          for (const cp of match.clippedPolys) {
            clippedPiecesForUnion.push(cp);
            try {
              sumClippedArea += turf.area(cp);
            } catch {
              // ignore
            }
          }
        }

        const unioned =
          clippedPiecesForUnion.length > 0 ? unionPolygonsSafe(clippedPiecesForUnion) : null;
        const unionAreaM2 = unioned ? turf.area(unioned) : sumClippedArea;

        cumulative[min] = {
          count: idSets[cat][min].size,
          clippedAreaM2: sumClippedArea,
          clippedAreaHa: sumClippedArea / 10_000,
          unionAreaM2,
          unionAreaHa: unionAreaM2 / 10_000,
          partialIntersectionsCount: partialCount,
          fullContainmentCount: fullCount,
        };
      }

      // Faixas exclusivas (área recortada exata nos anéis 0-5, 5-10, 10-15; contagem pela banda de primeiro alcance)
      const bandMapping: Array<{excKey: '0-5' | '5-10' | '10-15'; min: 5 | 10 | 15}> = [
        {excKey: '0-5', min: 5},
        {excKey: '5-10', min: 10},
        {excKey: '10-15', min: 15},
      ];

      for (const {excKey, min} of bandMapping) {
        const ringPoly = bp.exc[excKey];
        const ringBox = bp.excBbox[excKey];
        const newCount = Array.from(firstReachedByFeat.values()).filter((m) => m === min).length;

        if (!ringPoly || !ringBox) {
          exclusive[excKey] = {
            ...emptyPolygonMetricBand(),
            count: newCount,
          };
          continue;
        }

        const ringPieces: Feature<Polygon | MultiPolygon>[] = [];
        let ringSumArea = 0;
        let partialCount = 0;
        let fullCount = 0;

        for (const uf of uniqueFeats) {
          if (!idSets[cat][15].has(uf.id)) continue;
          const match = featureMatchesCriterion(uf.feature, ringPoly, ringBox, 'intersects');
          if (!match.matched) continue;
          if (match.fullContained) fullCount += 1;
          else partialCount += 1;
          for (const cp of match.clippedPolys) {
            ringPieces.push(cp);
            try {
              ringSumArea += turf.area(cp);
            } catch {
              // ignore
            }
          }
        }

        const ringUnion = ringPieces.length > 0 ? unionPolygonsSafe(ringPieces) : null;
        const ringUnionAreaM2 = ringUnion ? turf.area(ringUnion) : ringSumArea;

        exclusive[excKey] = {
          count: newCount,
          clippedAreaM2: ringSumArea,
          clippedAreaHa: ringSumArea / 10_000,
          unionAreaM2: ringUnionAreaM2,
          unionAreaHa: ringUnionAreaM2 / 10_000,
          partialIntersectionsCount: partialCount,
          fullContainmentCount: fullCount,
        };
      }

      const rel = resolveCategoryReliability(
        cat,
        selectedSet,
        bundle.records,
        fallbackNotice,
        cumulative[15].count,
      );
      return {status: rel.status, statusNote: rel.note, cumulative, exclusive};
    };

    const edifMetrics = computePolygonDomain('edificacoes');
    const lotesMetrics = computePolygonDomain('lotes');
    const quadrasMetrics = computePolygonDomain('quadras');

    // C) Arborização e Áreas Verdes
    const treeDatasetSel = selectPrimaryVectorDatasets(
      bundle.datasets,
      bundle.records,
      'arborizacao',
    );
    const greenDatasetSel = selectPrimaryVectorDatasets(
      bundle.datasets,
      bundle.records,
      'areas_verdes',
    );

    const treePoints: Array<{id: string; feature: Feature<Point>; canopyM2: number | null}> = [];
    const seenTreeIds = new Set<string>();
    for (const ds of treeDatasetSel.selected) {
      for (let i = 0; i < ds.features.length; i++) {
        const f = ds.features[i];
        if (!f?.geometry || (f.geometry.type !== 'Point' && f.geometry.type !== 'MultiPoint')) {
          continue;
        }
        const sid = makeStableFeatureId(f, ds.record.sourceKey, i);
        if (seenTreeIds.has(sid)) continue;
        seenTreeIds.add(sid);
        const pt = getPointRep(f);
        if (!pt) continue;
        const props = (f.properties ?? {}) as Record<string, unknown>;
        treePoints.push({id: sid, feature: pt, canopyM2: extractCanopyAreaM2(props)});
      }
    }

    const greenPolys: Array<{id: string; feature: Feature<Polygon | MultiPolygon>}> = [];
    const seenGreenIds = new Set<string>();
    for (const ds of greenDatasetSel.selected) {
      for (let i = 0; i < ds.features.length; i++) {
        const f = ds.features[i];
        if (!f?.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
          continue;
        }
        const sid = makeStableFeatureId(f, ds.record.sourceKey, i);
        if (seenGreenIds.has(sid)) continue;
        seenGreenIds.add(sid);
        greenPolys.push({id: sid, feature: f as Feature<Polygon | MultiPolygon>});
      }
    }

    const vegCum: Record<5 | 10 | 15, AccessibilityVegetationBand> = {
      5: emptyVegetationBand(),
      10: emptyVegetationBand(),
      15: emptyVegetationBand(),
    };
    const vegExc: Record<'0-5' | '5-10' | '10-15', AccessibilityVegetationBand> = {
      '0-5': emptyVegetationBand(),
      '5-10': emptyVegetationBand(),
      '10-15': emptyVegetationBand(),
    };

    const evalVegBand = (
      bandPoly: Feature<Polygon | MultiPolygon> | null,
      bandBox: [number, number, number, number] | null,
      trackTreeBandMin?: 5 | 10 | 15,
    ): AccessibilityVegetationBand => {
      if (!bandPoly || !bandBox) return emptyVegetationBand();
      let treeCount = 0;
      let canopySum = 0;
      let canopyPresentCount = 0;
      for (const tp of treePoints) {
        if (featureMatchesCriterion(tp.feature, bandPoly, bandBox, 'intersects').matched) {
          treeCount += 1;
          if (trackTreeBandMin) idSets.arvores[trackTreeBandMin].add(tp.id);
          if (tp.canopyM2 !== null) {
            canopySum += tp.canopyM2;
            canopyPresentCount += 1;
          }
        }
      }

      const clippedGreen: Feature<Polygon | MultiPolygon>[] = [];
      const greenMatchedIds = new Set<string>();
      for (const gp of greenPolys) {
        const m = featureMatchesCriterion(gp.feature, bandPoly, bandBox, 'intersects');
        if (!m.matched) continue;
        greenMatchedIds.add(gp.id);
        clippedGreen.push(...m.clippedPolys);
      }

      const greenUnion = clippedGreen.length > 0 ? unionPolygonsSafe(clippedGreen) : null;
      const greenAreaM2 = greenUnion
        ? turf.area(greenUnion)
        : clippedGreen.reduce((s, p) => s + turf.area(p), 0);

      const canopyStatus: IndicatorReliabilityStatus =
        canopyPresentCount === 0
          ? 'not-available'
          : canopyPresentCount < treeCount
            ? 'partial'
            : 'calculated';

      return {
        treePointCount: treeCount,
        greenPolygonCount: greenMatchedIds.size,
        greenAreaUnionM2: greenAreaM2,
        greenAreaUnionHa: greenAreaM2 / 10_000,
        canopyAreaM2: canopyPresentCount > 0 ? canopySum : null,
        canopyStatus,
        canopyNote:
          canopyPresentCount === 0
            ? 'Informação não disponível: as camadas de arborização consultadas não possuem atributo de diâmetro ou projeção de copa.'
            : canopyPresentCount < treeCount
              ? `Calculado parcialmente sobre ${canopyPresentCount} de ${treeCount} árvores com diâmetro/área de copa informados.`
              : 'Calculado com base no diâmetro/área de copa registrado nas árvores.',
      };
    };

    for (const min of [5, 10, 15] as const) {
      vegCum[min] = evalVegBand(bp.cum[min], bp.cumBbox[min], min);
    }
    vegExc['0-5'] = evalVegBand(bp.exc['0-5'], bp.excBbox['0-5']);
    vegExc['5-10'] = evalVegBand(bp.exc['5-10'], bp.excBbox['5-10']);
    vegExc['10-15'] = evalVegBand(bp.exc['10-15'], bp.excBbox['10-15']);

    const vegRelArb = resolveCategoryReliability(
      'arborizacao',
      selectedSet,
      bundle.records,
      treeDatasetSel.fallbackNotice,
      vegCum[15].treePointCount,
    );
    const vegRelGreen = resolveCategoryReliability(
      'areas_verdes',
      selectedSet,
      bundle.records,
      greenDatasetSel.fallbackNotice,
      vegCum[15].greenPolygonCount,
    );
    const vegStatus: IndicatorReliabilityStatus =
      vegRelArb.status === 'source-unavailable' && vegRelGreen.status === 'source-unavailable'
        ? 'source-unavailable'
        : vegRelArb.status === 'partial' ||
            vegRelGreen.status === 'partial' ||
            (vegRelArb.status === 'source-unavailable' && vegRelGreen.status === 'calculated') ||
            (vegRelGreen.status === 'source-unavailable' && vegRelArb.status === 'calculated')
          ? 'partial'
          : vegCum[15].treePointCount === 0 && vegCum[15].greenPolygonCount === 0
            ? 'no-features'
            : 'calculated';

    // D) Mobilidade e Transporte
    const roadSel = selectPrimaryVectorDatasets(bundle.datasets, bundle.records, 'sistema_viario');
    const roadLines: Array<{feature: Feature<LineString | MultiLineString>; isCycle: boolean}> = [];
    for (const ds of roadSel.selected) {
      for (const f of ds.features) {
        if (!f?.geometry || (f.geometry.type !== 'LineString' && f.geometry.type !== 'MultiLineString')) {
          continue;
        }
        const props = (f.properties ?? {}) as Record<string, unknown>;
        roadLines.push({
          feature: f as Feature<LineString | MultiLineString>,
          isCycle: isCyclewayFeature(props, ds.layerName),
        });
      }
    }

    const mobCum: Record<5 | 10 | 15, AccessibilityMobilityBand> = {
      5: emptyMobilityBand(),
      10: emptyMobilityBand(),
      15: emptyMobilityBand(),
    };
    const mobExc: Record<'0-5' | '5-10' | '10-15', AccessibilityMobilityBand> = {
      '0-5': emptyMobilityBand(),
      '5-10': emptyMobilityBand(),
      '10-15': emptyMobilityBand(),
    };

    const pontosBreakdown = buildEquipBreakdown('pontos_onibus');

    const evalMobilityBand = (
      bandPoly: Feature<Polygon | MultiPolygon> | null,
      bandBox: [number, number, number, number] | null,
      busCount: number,
    ): AccessibilityMobilityBand => {
      if (!bandPoly || !bandBox) {
        return {...emptyMobilityBand(), busStopsCount: busCount};
      }
      let roadSegments = 0;
      let roadLenM = 0;
      let cycleSegments = 0;
      let cycleLenM = 0;

      for (const rl of roadLines) {
        const clipped = clipLineToStudyArea(rl.feature, bandPoly, bandBox);
        if (clipped.length === 0) continue;
        let segLen = 0;
        for (const seg of clipped) {
          try {
            segLen += turf.length(seg, {units: 'meters'});
          } catch {
            // ignore
          }
        }
        if (rl.isCycle) {
          cycleSegments += clipped.length;
          cycleLenM += segLen;
        } else {
          roadSegments += clipped.length;
          roadLenM += segLen;
        }
      }

      return {
        busStopsCount: busCount,
        roadSegmentCount: roadSegments,
        roadLengthM: roadLenM,
        roadLengthKm: roadLenM / 1000,
        cyclewaySegmentCount: cycleSegments,
        cyclewayLengthM: cycleLenM,
        cyclewayLengthKm: cycleLenM / 1000,
      };
    };

    for (const min of [5, 10, 15] as const) {
      mobCum[min] = evalMobilityBand(
        bp.cum[min],
        bp.cumBbox[min],
        pontosBreakdown.cumulative[min],
      );
    }
    mobExc['0-5'] = evalMobilityBand(bp.exc['0-5'], bp.excBbox['0-5'], pontosBreakdown.exclusive['0-5']);
    mobExc['5-10'] = evalMobilityBand(bp.exc['5-10'], bp.excBbox['5-10'], pontosBreakdown.exclusive['5-10']);
    mobExc['10-15'] = evalMobilityBand(bp.exc['10-15'], bp.excBbox['10-15'], pontosBreakdown.exclusive['10-15']);

    const roadRel = resolveCategoryReliability(
      'sistema_viario',
      selectedSet,
      bundle.records,
      roadSel.fallbackNotice,
      mobCum[15].roadSegmentCount + mobCum[15].cyclewaySegmentCount,
    );

    const reachBands = sc.reachAnalysis.bands;
    const areaHaMap: Record<5 | 10 | 15, number> = {
      5: reachBands.find((b) => b.contourMinutes === 5)?.cumulativeAreaHa ?? 0,
      10: reachBands.find((b) => b.contourMinutes === 10)?.cumulativeAreaHa ?? 0,
      15: reachBands.find((b) => b.contourMinutes === 15)?.cumulativeAreaHa ?? 0,
    };
    const excAreaHaMap: Record<'0-5' | '5-10' | '10-15', number> = {
      '0-5': reachBands.find((b) => b.contourMinutes === 5)?.exclusiveAreaHa ?? 0,
      '5-10': reachBands.find((b) => b.contourMinutes === 10)?.exclusiveAreaHa ?? 0,
      '10-15': reachBands.find((b) => b.contourMinutes === 15)?.exclusiveAreaHa ?? 0,
    };

    scenariosMetrics[sc.walkingSpeedKmh] = {
      speedKmh: sc.walkingSpeedKmh,
      isochroneComputedAt: sc.computedAt,
      reachableAreaHa: areaHaMap,
      exclusiveAreaHa: excAreaHaMap,
      educacao: buildEquipBreakdown('educacao'),
      saude: buildEquipBreakdown('saude'),
      assistencia: buildEquipBreakdown('assistencia'),
      outrosEquipamentos: buildEquipBreakdown('outros_equipamentos'),
      pontosOnibus: pontosBreakdown,
      edificacoes: {
        status: edifMetrics.status,
        statusNote: edifMetrics.statusNote,
        areaLabel: 'Área de implantação recortada (projeção em planta — não equivale a área construída total)',
        cumulative: edifMetrics.cumulative,
        exclusive: edifMetrics.exclusive,
      },
      lotes: {
        status: lotesMetrics.status,
        statusNote: lotesMetrics.statusNote,
        cumulative: lotesMetrics.cumulative,
        exclusive: lotesMetrics.exclusive,
      },
      quadras: {
        status: quadrasMetrics.status,
        statusNote: quadrasMetrics.statusNote,
        cumulative: quadrasMetrics.cumulative,
        exclusive: quadrasMetrics.exclusive,
      },
      vegetacao: {
        status: vegStatus,
        treesStatus: vegRelArb.status,
        greenAreasStatus: vegRelGreen.status,
        statusNote: `${vegRelArb.note} ${vegRelGreen.note}`.trim(),
        cumulative: vegCum,
        exclusive: vegExc,
      },
      mobilidade: {
        status:
          roadRel.status === 'source-unavailable' && pontosBreakdown.status === 'source-unavailable'
            ? 'source-unavailable'
            : roadRel.status === 'partial' ||
                pontosBreakdown.status === 'partial' ||
                (roadRel.status === 'source-unavailable' && pontosBreakdown.status !== 'source-unavailable') ||
                (pontosBreakdown.status === 'source-unavailable' && roadRel.status !== 'source-unavailable')
              ? 'partial'
              : roadRel.status,
        busStopsStatus: pontosBreakdown.status,
        roadsStatus: roadRel.status,
        statusNote: `${roadRel.note} ${pontosBreakdown.statusNote}`.trim(),
        walkabilityWarning:
          'A interseção geométrica com vias e ciclovias indica apenas extensão espacial alcançável na rede; não comprova existência de calçadas contínuas, travessias seguras, inclinação adequada ou acessibilidade universal.',
        cumulative: mobCum,
        exclusive: mobExc,
      },
    };
  }

  // 2. Comparação detalhada entre velocidades (4,8 vs 3,0 km/h) quando ambos os cenários existem
  let comparisonByBand: AccessibilitySpeedComparisonBand[] | null = null;
  const fastMetrics = scenariosMetrics[4.8];
  const slowMetrics = scenariosMetrics[3.0];

  if (fastMetrics && slowMetrics) {
    const fastIdSets = polygonIdSetsByScenarioBand.get(4.8)!;
    const slowIdSets = polygonIdSetsByScenarioBand.get(3.0)!;

    comparisonByBand = ([5, 10, 15] as const).map((min) => {
      const bandKey = min === 5 ? 'in5' : min === 10 ? 'in10' : 'in15';

      const compareEquipCat = (
        cat: AccessibilityEquipmentItem['category'],
        label: string,
        status: IndicatorReliabilityStatus,
      ): AccessibilitySpeedComparisonCategoryRow => {
        let countFast = 0;
        let countSlow = 0;
        let inBoth = 0;
        let onlyFast = 0;
        let onlySlow = 0;

        for (const entry of equipMembership.values()) {
          if (entry.item.category !== cat) continue;
          const fIn = entry.fast[bandKey];
          const sIn = entry.slow[bandKey];
          if (fIn) countFast += 1;
          if (sIn) countSlow += 1;
          if (fIn && sIn) inBoth += 1;
          else if (fIn && !sIn) onlyFast += 1;
          else if (!fIn && sIn) onlySlow += 1;
        }

        const diffAbsolute = countFast - countSlow;
        const diffPercentRefSlow =
          countSlow > 0 ? Number(((diffAbsolute / countSlow) * 100).toFixed(1)) : null;

        return {
          categoryKey: cat,
          label,
          status,
          countFast,
          countSlow,
          inBoth,
          onlyFast,
          onlySlow,
          diffAbsolute,
          diffPercentRefSlow,
        };
      };

      const compareIdSetCat = (
        key: 'edificacoes' | 'lotes' | 'quadras' | 'arvores',
        label: string,
        status: IndicatorReliabilityStatus,
      ): AccessibilitySpeedComparisonCategoryRow => {
        const fSet = fastIdSets[key][min];
        const sSet = slowIdSets[key][min];
        let inBoth = 0;
        let onlyFast = 0;
        let onlySlow = 0;
        for (const id of fSet) {
          if (sSet.has(id)) inBoth += 1;
          else onlyFast += 1;
        }
        for (const id of sSet) {
          if (!fSet.has(id)) onlySlow += 1;
        }
        const diffAbsolute = fSet.size - sSet.size;
        const diffPercentRefSlow =
          sSet.size > 0 ? Number(((diffAbsolute / sSet.size) * 100).toFixed(1)) : null;

        return {
          categoryKey: key,
          label,
          status,
          countFast: fSet.size,
          countSlow: sSet.size,
          inBoth,
          onlyFast,
          onlySlow,
          diffAbsolute,
          diffPercentRefSlow,
        };
      };

      const commonEquipmentIds: string[] = [];
      const onlyFastEquipmentIds: string[] = [];
      const onlySlowEquipmentIds: string[] = [];

      for (const entry of equipMembership.values()) {
        const fIn = entry.fast[bandKey];
        const sIn = entry.slow[bandKey];
        if (fIn && sIn) commonEquipmentIds.push(entry.item.stableId);
        else if (fIn) onlyFastEquipmentIds.push(entry.item.stableId);
        else if (sIn) onlySlowEquipmentIds.push(entry.item.stableId);
      }

      const areaFastHa = fastMetrics.reachableAreaHa[min];
      const areaSlowHa = slowMetrics.reachableAreaHa[min];
      const diffAreaHa = areaFastHa - areaSlowHa;
      const diffAreaPercentRefSlow =
        areaSlowHa > 0 ? Number(((diffAreaHa / areaSlowHa) * 100).toFixed(1)) : null;

      return {
        contourMinutes: min,
        areaFastHa,
        areaSlowHa,
        diffAreaHa,
        diffAreaPercentRefSlow,
        categories: [
          compareEquipCat('educacao', 'Educação', fastMetrics.educacao.status),
          compareEquipCat('saude', 'Saúde', fastMetrics.saude.status),
          compareEquipCat('assistencia', 'Assistência social', fastMetrics.assistencia.status),
          compareEquipCat('outros_equipamentos', 'Outros equipamentos', fastMetrics.outrosEquipamentos.status),
          compareEquipCat('pontos_onibus', 'Pontos de ônibus', fastMetrics.pontosOnibus.status),
          compareIdSetCat('edificacoes', 'Edificações', fastMetrics.edificacoes.status),
          compareIdSetCat('lotes', 'Lotes', fastMetrics.lotes.status),
          compareIdSetCat('quadras', 'Quadras', fastMetrics.quadras.status),
          compareIdSetCat('arvores', 'Árvores pontuais', fastMetrics.vegetacao.status),
        ],
        commonEquipmentIds,
        onlyFastEquipmentIds,
        onlySlowEquipmentIds,
      };
    });
  }

  // 3. Rastreabilidade, Status Geral e Metadados IBGE 2022
  const traceability: AccessibilityTraceabilityRecord[] = bundle.records.map((r) => ({
    layerName: r.layerName,
    sourceOrigin: r.sourceOrigin,
    sourceLabel: r.sourceLabel,
    serviceUrl: r.serviceUrl,
    queriedAt: r.queriedAt,
    rawCount: r.rawFetchedCount,
    retainedCount: r.clippedCount,
    status: r.status,
    errorMessage: r.errorMessage,
  }));

  const anyError = bundle.records.some((r) => r.status === 'error');
  const anyOk = bundle.records.some((r) => r.status === 'ok' || r.status === 'partial');
  const anyPartial = bundle.records.some((r) => r.status === 'partial');

  const overallStatus: IndicatorReliabilityStatus =
    !anyOk && anyError
      ? 'source-unavailable'
      : anyError || anyPartial
        ? 'partial'
        : 'calculated';

  return {
    id: `acc-${Date.now()}`,
    computedAt: new Date().toISOString(),
    origin: primaryScenario.origin,
    endpointUrl: primaryScenario.endpointUrl,
    sourceEngine: primaryScenario.sourceEngine,
    primarySpeedKmh: primaryScenario.walkingSpeedKmh,
    selectedCategories,
    criterion,
    union15MinFeature: bundle.union15MinFeature,
    unionBbox: bundle.unionBbox,
    scenarios: scenariosMetrics,
    comparisonByBand,
    equipments,
    deduplicationNotes: {
      pmvRawEquipments: deduped.pmvRawCount,
      osmRawEquipments: deduped.osmRawCount,
      osmDiscardedDuplicates: deduped.osmDiscardedDuplicates,
      osmAddedComplements: deduped.osmAddedComplements,
      ruleDescription:
        'Deduplicação por identificador oficial + mesma categoria semântica + correspondência nominal/proximidade. Equipamentos distintos próximos (ex.: escola e unidade de saúde vizinhas) são preservados integralmente.',
    },
    sourceRecords: bundle.records,
    traceability,
    populationReadiness: {
      status: 'not-available',
      referenceSource: 'IBGE 2022 (Malha Censitária / Grade Estatística)',
      supportedMethods: ['areal-interpolation', 'dasymetric-distribution'],
      estimatedPopulation: null,
      note: 'Informação não disponível nesta execução: não há grade censitária ou setores censitários do IBGE 2022 acoplados para interpolação areal ou distribuição dasimétrica por área edificada residencial. Estrutura preparada para integração direta sem estimativas inventadas.',
    },
    limitations: [
      'A área das edificações refere-se à área de implantação recortada (projeção em planta), não representando área construída total multi-pavimentos.',
      'A interseção geométrica com vias e ciclovias não comprova qualidade de calçadas, iluminação, topografia micro-viária ou acessibilidade universal.',
      'Polígonos de lotes, quadras, edificações e áreas verdes que cruzam o limite da isócrona têm apenas a fração interna contabilizada na área recortada, utilizando união geométrica para evitar dupla contagem de sobreposições.',
      'Consultas preliminares em BBOX dependem da cobertura atualizada dos serviços da Prefeitura de Vitória (ArcGIS REST) e OpenStreetMap (Overpass API).',
    ],
    overallStatus,
    staleReason: null,
  };
}

export function buildAccessibilityHighlightLayer(
  analysis: AccessibilityAnalysisResult,
  options: {
    speedKmh: WalkingSpeedKmh;
    intervalMinutes: 5 | 10 | 15;
    categoryFilter?: AccessibilityEquipmentItem['category'] | 'all';
  },
): GeoLayer {
  const {speedKmh, intervalMinutes, categoryFilter = 'all'} = options;
  const activeSpeed: WalkingSpeedKmh = analysis.scenarios[speedKmh]
    ? speedKmh
    : analysis.primarySpeedKmh;

  const filteredItems = analysis.equipments.filter((eq) => {
    if (categoryFilter !== 'all' && eq.category !== categoryFilter) return false;
    const minTime = activeSpeed === 4.8 ? eq.minTimeFast : eq.minTimeSlow;
    return minTime !== null && minTime <= intervalMinutes;
  });

  const features: Feature<Geometry>[] = filteredItems.map((eq) => {
    const minTime = activeSpeed === 4.8 ? eq.minTimeFast : eq.minTimeSlow;
    const excBand = activeSpeed === 4.8 ? eq.exclusiveBandFast : eq.exclusiveBandSlow;
    const color = ACCESSIBILITY_HIGHLIGHT_COLORS[eq.category];
    return {
      type: 'Feature',
      geometry: eq.feature.geometry,
      properties: {
        ...eq.properties,
        nome_exibicao: eq.name,
        categoria_acessibilidade: eq.category,
        subtipo_acessibilidade: eq.subtype,
        tempo_minimo_caminhada_min: minTime,
        faixa_exclusiva: excBand,
        velocidade_kmh: activeSpeed,
        fonte_origem: getSourceOriginLabel(eq.sourceOrigin),
        camada_origem: eq.layerName,
        _geoarch_color: color,
      },
    };
  });

  const fc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features,
  };

  const style: LayerStyle = {
    ...DEFAULT_LAYER_STYLE,
    fillColor: '#4f46e5',
    strokeColor: '#ffffff',
    strokeWidth: 1.5,
    pointRadius: 7,
    opacity: 0.92,
    extrude3D: false,
  };

  return {
    id: 'layer-accessibility-highlight',
    name: `Equipamentos Alcançados (≤ ${intervalMinutes} min · ${activeSpeed.toFixed(1).replace('.', ',')} km/h)`,
    kind: 'vector',
    groupId: 'grp-municipal',
    visible: true,
    isConnected: true,
    isSystem: true,
    data: fc,
    style,
    defaultStyle: {...style},
    filter: {enabled: false, field: '', operator: '=', value: ''},
    metadata: {
      sourceName: 'Análise de Acessibilidade Territorial (GeoVix)',
      sourceOrigin: 'vitoria-pmv',
      loadedAt: analysis.computedAt,
      originalCrs: 'EPSG:4326',
      serviceType: 'valhalla-isochrone',
      fetchedCount: features.length,
    },
  };
}

export function buildAccessibilityPdfPrepPayload(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
): AccessibilityPdfExportPrep {
  const sc = analysis.scenarios[analysis.primarySpeedKmh];
  return {
    format: 'pdf-prep-v1',
    status: 'prepared-not-exported',
    title: `${projectName || 'GeoVix'} — Relatório de Acessibilidade Territorial`,
    generatedAt: analysis.computedAt,
    origin: analysis.origin,
    criterion: analysis.criterion,
    sections: [
      {
        id: 'sec-1-resumo',
        title: '1. Resumo geral',
        summary: sc
          ? `Área 15 min: ${sc.reachableAreaHa[15].toFixed(2)} ha · Equipamentos: ${analysis.equipments.length}`
          : 'Sem cenário ativo',
      },
      {
        id: 'sec-2-educacao',
        title: '2. Educação',
        summary: sc ? `15 min: ${sc.educacao.cumulative[15]} (${sc.educacao.status})` : '-',
      },
      {
        id: 'sec-3-saude',
        title: '3. Saúde',
        summary: sc ? `15 min: ${sc.saude.cumulative[15]} (${sc.saude.status})` : '-',
      },
      {
        id: 'sec-4-assistencia',
        title: '4. Assistência social',
        summary: sc ? `15 min: ${sc.assistencia.cumulative[15]} (${sc.assistencia.status})` : '-',
      },
      {
        id: 'sec-5-outros',
        title: '5. Outros equipamentos',
        summary: sc
          ? `15 min: ${sc.outrosEquipamentos.cumulative[15]} (${sc.outrosEquipamentos.status})`
          : '-',
      },
      {
        id: 'sec-6-lotes-edificacoes',
        title: '6. Lotes e edificações',
        summary: sc
          ? `Edificações 15 min: ${sc.edificacoes.cumulative[15].count} · Lotes 15 min: ${sc.lotes.cumulative[15].count}`
          : '-',
      },
      {
        id: 'sec-7-arborizacao-verde',
        title: '7. Arborização e áreas verdes',
        summary: sc
          ? `Árvores 15 min: ${sc.vegetacao.cumulative[15].treePointCount} · Verde: ${sc.vegetacao.cumulative[15].greenAreaUnionHa.toFixed(2)} ha`
          : '-',
      },
      {
        id: 'sec-8-mobilidade',
        title: '8. Mobilidade e transporte',
        summary: sc
          ? `Ônibus 15 min: ${sc.mobilidade.cumulative[15].busStopsCount} · Vias: ${sc.mobilidade.cumulative[15].roadLengthKm.toFixed(2)} km`
          : '-',
      },
      {
        id: 'sec-9-comparacao',
        title: '9. Comparação entre velocidades',
        summary: analysis.comparisonByBand ? 'Comparativo 4,8 vs 3,0 km/h calculado' : 'Cenário único ativo',
      },
      {
        id: 'sec-10-fontes',
        title: '10. Fontes, metodologia e limitações',
        summary: `${analysis.traceability.length} camadas rastreadas · IBGE 2022: ${analysis.populationReadiness.status}`,
      },
    ],
  };
}
