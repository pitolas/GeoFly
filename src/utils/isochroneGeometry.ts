import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type {
  IsochroneBandComparisonMetrics,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  IsochroneGeometryValidation,
  IsochroneReachAreaAnalysis,
  IsochroneReachBandArea,
} from '../types/geoarch';

/** Tolerância métrica (1 m²) para absorver micro-artefatos numéricos em operações booleanas. */
export const AREA_NUMERIC_TOLERANCE_M2 = 1.0;

/** Tolerância mínima (0,05 m²) para aceitar uma peça poligonal resultante de interseção/diferença. */
const PIECE_MIN_AREA_M2 = 0.05;

export interface PolygonValidationResult {
  valid: boolean;
  repaired: boolean;
  hadSelfIntersection: boolean;
  isMultiPolygon: boolean;
  warnings: string[];
  feature: Feature<Polygon | MultiPolygon> | null;
  areaM2: number;
}

function isRingClosed(ring: Position[]): boolean {
  if (ring.length < 4) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return (
    Math.abs(first[0] - last[0]) <= 1e-11 &&
    Math.abs(first[1] - last[1]) <= 1e-11
  );
}

function hasValidWgs84Ring(ring: Position[]): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const [lon, lat] = pt;
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < -180 ||
      lon > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Valida, corrige orientação dos anéis (RFC 7946), remove vértices degenerados,
 * separa MultiPolygon e trata auto-interseções via Turf.js.
 */
export function validateAndNormalizePolygon(
  rawFeature: Feature<Geometry> | null | undefined,
): PolygonValidationResult {
  if (
    !rawFeature ||
    !rawFeature.geometry ||
    (rawFeature.geometry.type !== 'Polygon' && rawFeature.geometry.type !== 'MultiPolygon')
  ) {
    return {
      valid: false,
      repaired: false,
      hadSelfIntersection: false,
      isMultiPolygon: false,
      warnings: ['Geometria ausente ou não poligonal.'],
      feature: null,
      areaM2: 0,
    };
  }

  const warnings: string[] = [];
  let repaired = false;
  let hadSelfIntersection = false;
  const isMultiPolygon = rawFeature.geometry.type === 'MultiPolygon';

  const polyList: Position[][][] =
    rawFeature.geometry.type === 'Polygon'
      ? [rawFeature.geometry.coordinates]
      : rawFeature.geometry.coordinates;

  if (!Array.isArray(polyList) || polyList.length === 0) {
    return {
      valid: false,
      repaired: false,
      hadSelfIntersection: false,
      isMultiPolygon,
      warnings: ['Polígono sem anéis coordenados.'],
      feature: null,
      areaM2: 0,
    };
  }

  const normalizedPieces: Feature<Polygon>[] = [];

  for (const polyCoords of polyList) {
    if (!Array.isArray(polyCoords) || polyCoords.length === 0) {
      warnings.push('Parte poligonal vazia detectada.');
      continue;
    }

    const fixedRings: Position[][] = [];
    let partCoordinateFailure = false;

    for (let rIdx = 0; rIdx < polyCoords.length; rIdx += 1) {
      const ring = polyCoords[rIdx];
      if (!hasValidWgs84Ring(ring)) {
        partCoordinateFailure = true;
        break;
      }
      if (!isRingClosed(ring)) {
        fixedRings.push([...ring, [...ring[0]]]);
        repaired = true;
        warnings.push('Anel poligonal não fechado foi fechado automaticamente.');
      } else {
        fixedRings.push(ring);
      }
    }

    if (partCoordinateFailure || fixedRings.length === 0) {
      return {
        valid: false,
        repaired: false,
        hadSelfIntersection: false,
        isMultiPolygon,
        warnings: ['Coordenadas inválidas ou fora da faixa WGS84 detectadas no polígono.'],
        feature: null,
        areaM2: 0,
      };
    }

    let candidate: Feature<Polygon> = {
      type: 'Feature',
      properties: {...(rawFeature.properties ?? {})},
      geometry: {
        type: 'Polygon',
        coordinates: fixedRings,
      },
    };

    try {
      const cleaned = turf.cleanCoords(candidate) as Feature<Polygon>;
      if (cleaned.geometry.coordinates?.[0]?.length >= 4) {
        candidate = cleaned;
      }
    } catch {
      // mantém candidato antes da limpeza se cleanCoords falhar
    }

    try {
      const kinks = turf.kinks(candidate);
      if (kinks.features.length > 0) {
        hadSelfIntersection = true;
        const unkinked = turf.unkinkPolygon(candidate);
        const validParts: Feature<Polygon>[] = [];
        for (const u of unkinked.features) {
          if (u.geometry.coordinates?.[0]?.length >= 4) {
            const rewound = turf.rewind(u, {reverse: false}) as Feature<Polygon>;
            const a = turf.area(rewound);
            if (Number.isFinite(a) && a > PIECE_MIN_AREA_M2) {
              validParts.push({
                ...rewound,
                properties: {...(rawFeature.properties ?? {})},
              });
            }
          }
        }
        if (validParts.length === 0) {
          return {
            valid: false,
            repaired: false,
            hadSelfIntersection: true,
            isMultiPolygon,
            warnings: ['Polígono com auto-interseção irreparável.'],
            feature: null,
            areaM2: 0,
          };
        }
        repaired = true;
        warnings.push('Auto-interseção detectada e reparada geometricamente.');
        normalizedPieces.push(...validParts);
        continue;
      }
    } catch {
      return {
        valid: false,
        repaired: false,
        hadSelfIntersection: true,
        isMultiPolygon,
        warnings: ['Falha ao verificar/reparar auto-interseções no polígono.'],
        feature: null,
        areaM2: 0,
      };
    }

    try {
      const rewound = turf.rewind(candidate, {reverse: false}) as Feature<Polygon>;
      // Verifica se houve alteração de orientação de vértices
      if (
        JSON.stringify(rewound.geometry.coordinates[0]?.[1]) !==
        JSON.stringify(candidate.geometry.coordinates[0]?.[1])
      ) {
        repaired = true;
      }
      const area = turf.area(rewound);
      if (!Number.isFinite(area) || area <= PIECE_MIN_AREA_M2) {
        warnings.push('Polígono com área nula ou degenerada.');
        continue;
      }
      normalizedPieces.push({
        ...rewound,
        properties: {...(rawFeature.properties ?? {})},
      });
    } catch {
      return {
        valid: false,
        repaired: false,
        hadSelfIntersection,
        isMultiPolygon,
        warnings: ['Falha ao normalizar orientação dos anéis do polígono.'],
        feature: null,
        areaM2: 0,
      };
    }
  }

  if (normalizedPieces.length === 0) {
    return {
      valid: false,
      repaired,
      hadSelfIntersection,
      isMultiPolygon,
      warnings: warnings.length > 0 ? warnings : ['Geometria sem área útil válida.'],
      feature: null,
      areaM2: 0,
    };
  }

  let combined: Feature<Polygon | MultiPolygon>;
  if (normalizedPieces.length === 1) {
    combined = normalizedPieces[0];
  } else {
    combined = {
      type: 'Feature',
      properties: {...(rawFeature.properties ?? {})},
      geometry: {
        type: 'MultiPolygon',
        coordinates: normalizedPieces.map((p) => p.geometry.coordinates),
      },
    };
  }

  const totalArea = turf.area(combined);
  if (!Number.isFinite(totalArea) || totalArea <= PIECE_MIN_AREA_M2) {
    return {
      valid: false,
      repaired,
      hadSelfIntersection,
      isMultiPolygon,
      warnings: ['Área resultante inválida ou nula após normalização.'],
      feature: null,
      areaM2: 0,
    };
  }

  return {
    valid: true,
    repaired,
    hadSelfIntersection,
    isMultiPolygon: isMultiPolygon || normalizedPieces.length > 1,
    warnings,
    feature: combined,
    areaM2: totalArea,
  };
}

/**
 * União booleana segura de múltiplos polígonos validados (suporta Polygon e MultiPolygon).
 */
export function safePolygonUnion(
  features: Array<Feature<Polygon | MultiPolygon>>,
  properties: Record<string, unknown> = {},
): Feature<Polygon | MultiPolygon> | null {
  const validPieces: Feature<Polygon>[] = [];
  for (const f of features) {
    const check = validateAndNormalizePolygon(f);
    if (!check.valid || !check.feature) continue;
    const flat = turf.flatten(check.feature);
    for (const piece of flat.features) {
      if (piece.geometry.type === 'Polygon' && turf.area(piece) > PIECE_MIN_AREA_M2) {
        validPieces.push(piece);
      }
    }
  }

  if (validPieces.length === 0) return null;
  if (validPieces.length === 1) {
    return {
      ...validPieces[0],
      properties: {...properties},
    };
  }

  try {
    const merged = turf.union(turf.featureCollection(validPieces));
    if (merged && (merged.geometry.type === 'Polygon' || merged.geometry.type === 'MultiPolygon')) {
      const normalized = validateAndNormalizePolygon({
        ...merged,
        properties: {...properties},
      });
      if (normalized.valid && normalized.feature) return normalized.feature;
    }
  } catch {
    // Fallback incremental abaixo
  }

  let acc: Feature<Polygon | MultiPolygon> = validPieces[0];
  for (let i = 1; i < validPieces.length; i += 1) {
    try {
      const step = turf.union(turf.featureCollection([acc, validPieces[i]]));
      if (step && (step.geometry.type === 'Polygon' || step.geometry.type === 'MultiPolygon')) {
        acc = step;
      }
    } catch {
      // ignora peça problemática no passo incremental
    }
  }
  return {
    ...acc,
    properties: {...properties},
  };
}

/**
 * Interseção booleana segura entre dois polígonos (Polygon ou MultiPolygon).
 */
export function safePolygonIntersection(
  a: Feature<Polygon | MultiPolygon> | null,
  b: Feature<Polygon | MultiPolygon> | null,
  properties: Record<string, unknown> = {},
): Feature<Polygon | MultiPolygon> | null {
  if (!a || !b) return null;
  const va = validateAndNormalizePolygon(a);
  const vb = validateAndNormalizePolygon(b);
  if (!va.valid || !vb.valid || !va.feature || !vb.feature) return null;

  try {
    const inter = turf.intersect(turf.featureCollection([va.feature, vb.feature]));
    if (!inter) return null;
    if (inter.geometry.type !== 'Polygon' && inter.geometry.type !== 'MultiPolygon') {
      return null;
    }
    const norm = validateAndNormalizePolygon({
      ...inter,
      properties: {...properties},
    });
    if (!norm.valid || !norm.feature || norm.areaM2 <= AREA_NUMERIC_TOLERANCE_M2 * 0.05) {
      return null;
    }
    return norm.feature;
  } catch {
    // Fallback peça a peça caso algum MultiPolygon tenha anéis tangentes
    const flatA = turf.flatten(va.feature).features;
    const flatB = turf.flatten(vb.feature).features;
    const hits: Feature<Polygon | MultiPolygon>[] = [];
    for (const pa of flatA) {
      for (const pb of flatB) {
        try {
          const piece = turf.intersect(turf.featureCollection([pa, pb]));
          if (piece && (piece.geometry.type === 'Polygon' || piece.geometry.type === 'MultiPolygon')) {
            if (turf.area(piece) > PIECE_MIN_AREA_M2) {
              hits.push(piece);
            }
          }
        } catch {
          // ignora par degenerado
        }
      }
    }
    return hits.length > 0 ? safePolygonUnion(hits, properties) : null;
  }
}

/**
 * Diferença booleana segura (A \ B) sem resultados negativos ou micro-artefatos degenerados.
 */
export function safePolygonDifference(
  minuend: Feature<Polygon | MultiPolygon> | null,
  subtrahend: Feature<Polygon | MultiPolygon> | null,
  properties: Record<string, unknown> = {},
): Feature<Polygon | MultiPolygon> | null {
  if (!minuend) return null;
  const vmin = validateAndNormalizePolygon(minuend);
  if (!vmin.valid || !vmin.feature) return null;
  if (!subtrahend) {
    return {
      ...vmin.feature,
      properties: {...properties},
    };
  }
  const vsub = validateAndNormalizePolygon(subtrahend);
  if (!vsub.valid || !vsub.feature) {
    return {
      ...vmin.feature,
      properties: {...properties},
    };
  }

  try {
    const diff = turf.difference(turf.featureCollection([vmin.feature, vsub.feature]));
    if (!diff) return null;
    if (diff.geometry.type !== 'Polygon' && diff.geometry.type !== 'MultiPolygon') {
      return null;
    }
    const norm = validateAndNormalizePolygon({
      ...diff,
      properties: {...properties},
    });
    if (!norm.valid || !norm.feature || norm.areaM2 <= AREA_NUMERIC_TOLERANCE_M2 * 0.05) {
      return null;
    }
    return norm.feature;
  } catch {
    return null;
  }
}

function safePerimeterMeters(geom: Feature<Polygon | MultiPolygon> | null): number {
  if (!geom) return 0;
  try {
    return turf.length(turf.polygonToLine(geom), {units: 'meters'});
  } catch {
    return 0;
  }
}

/**
 * Calcula áreas cumulativas (A5, A10, A15), faixas exclusivas (0-5, 5-10, 10-15)
 * e área territorial total alcançável (união geométrica até 15 min), evitando dupla contagem.
 */
export function analyzeIsochroneReachAreas(
  featureCollection: FeatureCollection<Geometry>,
): IsochroneReachAreaAnalysis {
  const polygonFeatures = featureCollection.features.filter(
    (f): f is Feature<Polygon | MultiPolygon> =>
      Boolean(f?.geometry) &&
      (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'),
  );

  let naiveSumAuditM2 = 0;
  const warnings: string[] = [];
  let repaired = false;
  let hasMultiPolygon = false;
  let hasSelfIntersectionsRepaired = false;
  let allValid = polygonFeatures.length > 0;

  if (polygonFeatures.length === 0) {
    warnings.push('Nenhuma geometria poligonal encontrada na camada de isócronas.');
  }

  const byContour = new Map<5 | 10 | 15, Feature<Polygon | MultiPolygon>[]>();
  const ungroupedValid: Feature<Polygon | MultiPolygon>[] = [];

  for (const feat of polygonFeatures) {
    const check = validateAndNormalizePolygon(feat);
    if (!check.valid || !check.feature) {
      allValid = false;
      warnings.push(...check.warnings);
      continue;
    }
    naiveSumAuditM2 += check.areaM2;
    if (check.repaired) repaired = true;
    if (check.isMultiPolygon) hasMultiPolygon = true;
    if (check.hadSelfIntersection) hasSelfIntersectionsRepaired = true;
    if (check.warnings.length > 0) warnings.push(...check.warnings);

    const rawContour = Number(feat.properties?.contour ?? feat.properties?.contour_minutes);
    if (rawContour === 5 || rawContour === 10 || rawContour === 15) {
      const list = byContour.get(rawContour) ?? [];
      list.push(check.feature);
      byContour.set(rawContour, list);
    } else {
      ungroupedValid.push(check.feature);
    }
  }

  if (!allValid) {
    return {
      geometryValid: false,
      validation: {
        valid: false,
        repaired,
        isProperlyNested: false,
        hasMultiPolygon,
        hasSelfIntersectionsRepaired,
        sumExclusiveMatchesUnion: false,
        warnings: Array.from(new Set(warnings)),
      },
      totalReachableAreaM2: 0,
      totalReachableAreaHa: 0,
      totalReachableAreaKm2: 0,
      naiveSumAuditM2,
      bands: [],
    };
  }

  // Se não houver contorno padronizado (5/10/15), calcular apenas união geométrica direta
  if (byContour.size === 0) {
    const totalUnion = safePolygonUnion(ungroupedValid);
    const totalAreaM2 = totalUnion ? turf.area(totalUnion) : 0;
    return {
      geometryValid: Boolean(totalUnion),
      validation: {
        valid: Boolean(totalUnion),
        repaired,
        isProperlyNested: true,
        hasMultiPolygon,
        hasSelfIntersectionsRepaired,
        sumExclusiveMatchesUnion: true,
        warnings: Array.from(new Set(warnings)),
      },
      totalReachableAreaM2: totalAreaM2,
      totalReachableAreaHa: totalAreaM2 / 10_000,
      totalReachableAreaKm2: totalAreaM2 / 1_000_000,
      naiveSumAuditM2,
      bands: [],
    };
  }

  const raw5 = byContour.get(5) ? safePolygonUnion(byContour.get(5)!) : null;
  const raw10 = byContour.get(10) ? safePolygonUnion(byContour.get(10)!) : null;
  const raw15 = byContour.get(15) ? safePolygonUnion(byContour.get(15)!) : null;

  // Verificar aninhamento rigoroso antes de assumir subtração aritmética direta
  const spill5Outside10 =
    raw5 && raw10 ? safePolygonDifference(raw5, raw10) : null;
  const spill10Outside15 =
    raw10 && raw15 ? safePolygonDifference(raw10, raw15) : null;
  const spill5Outside15 =
    raw5 && raw15 ? safePolygonDifference(raw5, raw15) : null;

  const isProperlyNested =
    (!spill5Outside10 || turf.area(spill5Outside10) <= AREA_NUMERIC_TOLERANCE_M2) &&
    (!spill10Outside15 || turf.area(spill10Outside15) <= AREA_NUMERIC_TOLERANCE_M2) &&
    (!spill5Outside15 || turf.area(spill5Outside15) <= AREA_NUMERIC_TOLERANCE_M2);

  if (!isProperlyNested) {
    warnings.push(
      'Pequenas divergências de aninhamento entre contornos detectadas; faixas exclusivas calculadas por união e diferença geométrica.',
    );
  }

  // Regiões cumulativas garantidas por união progressiva (A5 ⊆ A10_cum ⊆ A15_cum)
  const cum5 = raw5;
  const cum10 = safePolygonUnion([cum5, raw10].filter(Boolean) as Feature<Polygon | MultiPolygon>[]);
  const cum15 = safePolygonUnion(
    [cum10, raw15].filter(Boolean) as Feature<Polygon | MultiPolygon>[],
  );

  const areaCum5M2 = cum5 ? turf.area(cum5) : 0;
  const areaCum10M2 = cum10 ? turf.area(cum10) : areaCum5M2;
  const areaCum15M2 = cum15 ? turf.area(cum15) : areaCum10M2;

  // Faixas exclusivas não sobrepostas:
  // 0–5 = A5; 5–10 = A10 \ A5; 10–15 = A15 \ A10
  let exc0to5M2 = areaCum5M2;
  let exc5to10M2 = 0;
  let exc10to15M2 = 0;

  if (isProperlyNested) {
    exc0to5M2 = Math.max(0, areaCum5M2);
    exc5to10M2 = Math.max(0, areaCum10M2 - areaCum5M2);
    exc10to15M2 = Math.max(0, areaCum15M2 - areaCum10M2);
  } else {
    const ring5to10 = cum10 ? safePolygonDifference(cum10, cum5) : null;
    const ring10to15 = cum15 ? safePolygonDifference(cum15, cum10) : null;
    exc0to5M2 = Math.max(0, areaCum5M2);
    exc5to10M2 = ring5to10 ? Math.max(0, turf.area(ring5to10)) : Math.max(0, areaCum10M2 - areaCum5M2);
    exc10to15M2 = ring10to15 ? Math.max(0, turf.area(ring10to15)) : Math.max(0, areaCum15M2 - areaCum10M2);
  }

  const totalReachableAreaM2 = areaCum15M2;
  const exclusiveSum = exc0to5M2 + exc5to10M2 + exc10to15M2;
  const sumExclusiveMatchesUnion =
    Math.abs(exclusiveSum - totalReachableAreaM2) <= Math.max(AREA_NUMERIC_TOLERANCE_M2, totalReachableAreaM2 * 0.0005);

  const bands: IsochroneReachBandArea[] = [];

  if (byContour.has(5) || areaCum5M2 > 0) {
    bands.push({
      contourMinutes: 5,
      rangeLabel: '0–5 min',
      cumulativeLabel: 'Até 5 min',
      cumulativeAreaM2: areaCum5M2,
      cumulativeAreaHa: areaCum5M2 / 10_000,
      cumulativeAreaKm2: areaCum5M2 / 1_000_000,
      exclusiveAreaM2: exc0to5M2,
      exclusiveAreaHa: exc0to5M2 / 10_000,
      exclusiveAreaKm2: exc0to5M2 / 1_000_000,
      perimeterM: safePerimeterMeters(cum5),
    });
  }

  if (byContour.has(10) || areaCum10M2 > areaCum5M2) {
    bands.push({
      contourMinutes: 10,
      rangeLabel: '5–10 min',
      cumulativeLabel: 'Até 10 min',
      cumulativeAreaM2: areaCum10M2,
      cumulativeAreaHa: areaCum10M2 / 10_000,
      cumulativeAreaKm2: areaCum10M2 / 1_000_000,
      exclusiveAreaM2: exc5to10M2,
      exclusiveAreaHa: exc5to10M2 / 10_000,
      exclusiveAreaKm2: exc5to10M2 / 1_000_000,
      perimeterM: safePerimeterMeters(cum10),
    });
  }

  if (byContour.has(15) || areaCum15M2 > areaCum10M2) {
    bands.push({
      contourMinutes: 15,
      rangeLabel: '10–15 min',
      cumulativeLabel: 'Até 15 min',
      cumulativeAreaM2: areaCum15M2,
      cumulativeAreaHa: areaCum15M2 / 10_000,
      cumulativeAreaKm2: areaCum15M2 / 1_000_000,
      exclusiveAreaM2: exc10to15M2,
      exclusiveAreaHa: exc10to15M2 / 10_000,
      exclusiveAreaKm2: exc10to15M2 / 1_000_000,
      perimeterM: safePerimeterMeters(cum15),
    });
  }

  const validation: IsochroneGeometryValidation = {
    valid: true,
    repaired,
    isProperlyNested,
    hasMultiPolygon,
    hasSelfIntersectionsRepaired,
    sumExclusiveMatchesUnion,
    warnings: Array.from(new Set(warnings)),
  };

  return {
    geometryValid: true,
    validation,
    totalReachableAreaM2,
    totalReachableAreaHa: totalReachableAreaM2 / 10_000,
    totalReachableAreaKm2: totalReachableAreaM2 / 1_000_000,
    naiveSumAuditM2,
    bands,
  };
}

function getCumulativeContourGeom(
  fc: FeatureCollection<Polygon | MultiPolygon>,
  contour: 5 | 10 | 15,
): Feature<Polygon | MultiPolygon> | null {
  const eligible = fc.features.filter((f) => {
    const c = Number(f.properties?.contour ?? f.properties?.contour_minutes);
    return c === contour || (contour === 10 && c === 5) || (contour === 15 && (c === 5 || c === 10));
  });
  return eligible.length > 0 ? safePolygonUnion(eligible) : null;
}

/**
 * Executa comparação geométrica completa entre 4,8 km/h e 3,0 km/h nos intervalos de 5, 10 e 15 min,
 * utilizando interseção e diferença real sem pressupor contenção automática de 3,0 km/h em 4,8 km/h.
 */
export function buildIsochroneSpeedComparison(
  fastResult: IsochroneCalculationResult,
  slowResult: IsochroneCalculationResult,
): IsochroneComparisonResult {
  const contours: Array<5 | 10 | 15> = [5, 10, 15];
  const validationWarnings: string[] = [];
  let overallValid = fastResult.reachAnalysis.geometryValid && slowResult.reachAnalysis.geometryValid;

  if (!fastResult.reachAnalysis.geometryValid) {
    validationWarnings.push('Geometria inválida no cenário de 4,8 km/h.');
  }
  if (!slowResult.reachAnalysis.geometryValid) {
    validationWarnings.push('Geometria inválida no cenário de 3,0 km/h.');
  }

  const bandComparisons: IsochroneBandComparisonMetrics[] = [];
  const diffFeatures: Feature<Polygon | MultiPolygon>[] = [];

  for (const contourMinutes of contours) {
    const fastReachBand = fastResult.reachAnalysis.bands.find(
      (b) => b.contourMinutes === contourMinutes,
    );
    const slowReachBand = slowResult.reachAnalysis.bands.find(
      (b) => b.contourMinutes === contourMinutes,
    );

    const polyFast = getCumulativeContourGeom(fastResult.featureCollection, contourMinutes);
    const polySlow = getCumulativeContourGeom(slowResult.featureCollection, contourMinutes);

    const fastCheck = validateAndNormalizePolygon(polyFast);
    const slowCheck = validateAndNormalizePolygon(polySlow);
    const bandValid =
      fastCheck.valid && slowCheck.valid && overallValid;

    if (!fastCheck.valid) validationWarnings.push(...fastCheck.warnings);
    if (!slowCheck.valid) validationWarnings.push(...slowCheck.warnings);
    if (!bandValid) overallValid = false;

    const areaFastM2 = fastCheck.valid ? fastCheck.areaM2 : 0;
    const areaSlowM2 = slowCheck.valid ? slowCheck.areaM2 : 0;

    const commonFeature = bandValid
      ? safePolygonIntersection(fastCheck.feature, slowCheck.feature, {
          contour: contourMinutes,
          contour_minutes: contourMinutes,
          contour_label: `${contourMinutes} min`,
          diff_zone: 'comum',
          diff_label: `Comum (4,8 e 3,0 km/h) · ${contourMinutes} min`,
          _isochrone_color: '#0284c7',
        })
      : null;

    const onlyFastFeature = bandValid
      ? safePolygonDifference(fastCheck.feature, slowCheck.feature, {
          contour: contourMinutes,
          contour_minutes: contourMinutes,
          contour_label: `${contourMinutes} min`,
          diff_zone: 'somente_4_8',
          diff_label: `Somente 4,8 km/h · ${contourMinutes} min`,
          _isochrone_color: '#16a34a',
        })
      : null;

    const onlySlowFeature = bandValid
      ? safePolygonDifference(slowCheck.feature, fastCheck.feature, {
          contour: contourMinutes,
          contour_minutes: contourMinutes,
          contour_label: `${contourMinutes} min`,
          diff_zone: 'somente_3_0',
          diff_label: `Somente 3,0 km/h · ${contourMinutes} min`,
          _isochrone_color: '#d97706',
        })
      : null;

    const commonAreaM2 = commonFeature ? turf.area(commonFeature) : 0;
    const onlyFastAreaM2 = onlyFastFeature ? turf.area(onlyFastFeature) : 0;
    const onlySlowAreaM2 = onlySlowFeature ? turf.area(onlySlowFeature) : 0;

    if (commonFeature) {
      commonFeature.properties = {
        ...commonFeature.properties,
        area_m2: Number(commonAreaM2.toFixed(2)),
        area_ha: Number((commonAreaM2 / 10_000).toFixed(4)),
      };
      diffFeatures.push(commonFeature);
    }
    if (onlyFastFeature) {
      onlyFastFeature.properties = {
        ...onlyFastFeature.properties,
        area_m2: Number(onlyFastAreaM2.toFixed(2)),
        area_ha: Number((onlyFastAreaM2 / 10_000).toFixed(4)),
      };
      diffFeatures.push(onlyFastFeature);
    }
    if (onlySlowFeature) {
      onlySlowFeature.properties = {
        ...onlySlowFeature.properties,
        area_m2: Number(onlySlowAreaM2.toFixed(2)),
        area_ha: Number((onlySlowAreaM2 / 10_000).toFixed(4)),
      };
      diffFeatures.push(onlySlowFeature);
    }

    const diffAbsoluteM2 = areaFastM2 - areaSlowM2;
    const diffAbsoluteHa = diffAbsoluteM2 / 10_000;
    const diffPercentRefSlow =
      bandValid && areaSlowM2 > AREA_NUMERIC_TOLERANCE_M2
        ? ((areaFastM2 - areaSlowM2) / areaSlowM2) * 100
        : null;

    bandComparisons.push({
      contourMinutes,
      areaFastM2,
      areaFastHa: areaFastM2 / 10_000,
      areaFastKm2: areaFastM2 / 1_000_000,
      areaSlowM2,
      areaSlowHa: areaSlowM2 / 10_000,
      areaSlowKm2: areaSlowM2 / 1_000_000,
      exclusiveFastBandM2: fastReachBand?.exclusiveAreaM2 ?? 0,
      exclusiveFastBandHa: fastReachBand?.exclusiveAreaHa ?? 0,
      exclusiveSlowBandM2: slowReachBand?.exclusiveAreaM2 ?? 0,
      exclusiveSlowBandHa: slowReachBand?.exclusiveAreaHa ?? 0,
      diffAbsoluteM2,
      diffAbsoluteHa,
      diffPercentRefSlow,
      commonAreaM2,
      commonAreaHa: commonAreaM2 / 10_000,
      commonAreaKm2: commonAreaM2 / 1_000_000,
      onlyFastAreaM2,
      onlyFastAreaHa: onlyFastAreaM2 / 10_000,
      onlyFastAreaKm2: onlyFastAreaM2 / 1_000_000,
      onlySlowAreaM2,
      onlySlowAreaHa: onlySlowAreaM2 / 10_000,
      onlySlowAreaKm2: onlySlowAreaM2 / 1_000_000,
      geometryValid: bandValid,
      warnings: Array.from(new Set([...fastCheck.warnings, ...slowCheck.warnings])),
      commonFeature,
      onlyFastFeature,
      onlySlowFeature,
    });
  }

  const overlayFeatures: Feature<Polygon | MultiPolygon>[] = [
    ...fastResult.featureCollection.features.map((f) => ({
      ...f,
      properties: {
        ...(f.properties ?? {}),
        scenario_key: '4.8',
        overlay_label: `4,8 km/h · ${f.properties?.contour ?? ''} min`,
      },
    })),
    ...slowResult.featureCollection.features.map((f) => ({
      ...f,
      properties: {
        ...(f.properties ?? {}),
        scenario_key: '3.0',
        overlay_label: `3,0 km/h · ${f.properties?.contour ?? ''} min`,
      },
    })),
  ];

  return {
    id: `cmp-${Date.now()}`,
    origin: [...fastResult.origin] as [number, number],
    contoursMinutes: [5, 10, 15],
    computedAt: new Date().toISOString(),
    fastResult,
    slowResult,
    geometryValid: overallValid,
    validationWarnings: Array.from(new Set(validationWarnings)),
    bandComparisons,
    differenceFeatureCollection: {
      type: 'FeatureCollection',
      features: diffFeatures,
    },
    overlayFeatureCollection: {
      type: 'FeatureCollection',
      features: overlayFeatures,
    },
  };
}
