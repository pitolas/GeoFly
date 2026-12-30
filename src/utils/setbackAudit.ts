import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from 'geojson';
import type {
  BuildableEnvelopeGeometryMode,
  BuildableEnvelopeParams,
  BuildableEnvelopeResult,
  LotBoundaryCategory,
  ParcelCapacityResult,
  SetbackAuditEdgeClassificationMap,
  SetbackAuditEdgeResult,
  SetbackAuditResult,
  SetbackComplianceStatus,
} from '../types/geoarch';
import {ENVELOPE_DISCLAIMER} from './buildableEnvelope3D';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';

/**
 * Tolerância numérica padrão da auditoria geométrica em EPSG:31984 (1 cm).
 *
 * Justificativa: cobre ruídos de arredondamento de ponto flutuante e reprojeção
 * SIRGAS 2000 / UTM 24S ↔ WGS84 sem mascarar descumprimentos reais de afastamento
 * (ex.: 1,45 m para exigência de 1,50 m gera déficit de -0,05 m e status 'non-compliant').
 */
export const SETBACK_AUDIT_TOLERANCE_M = 0.01;

export const SETBACK_AUDIT_LEGAL_NOTE =
  'Conformidade geométrica aferida exclusivamente em relação aos parâmetros hipotéticos informados na simulação. Não constitui conformidade normativa oficialmente validada, aprovação urbanística ou aplicação automática do Anexo 15 do PDU.' as const;

type Pt2 = [number, number];

interface RingSegmentInfo {
  ringType: 'exterior' | 'hole';
  a: Pt2;
  b: Pt2;
}

interface ProjectedPolygon {
  /** rings[0] = exterior, rings[1..] = furos internos */
  rings: Pt2[][];
}

function roundNum(val: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function stripClosingPoint(ring: Position[]): Position[] {
  if (ring.length < 2) return ring.slice();
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) < 1e-11 && Math.abs(first[1] - last[1]) < 1e-11) {
    return ring.slice(0, -1);
  }
  return ring.slice();
}

function signedArea2D(ring: Pt2[]): number {
  if (ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function ensureCCW(ring: Pt2[]): Pt2[] {
  if (ring.length < 3) return ring.slice();
  return signedArea2D(ring) < 0 ? ring.slice().reverse() : ring.slice();
}

function ensureCW(ring: Pt2[]): Pt2[] {
  if (ring.length < 3) return ring.slice();
  return signedArea2D(ring) > 0 ? ring.slice().reverse() : ring.slice();
}

function azimuthToCardinal(az: number): string {
  const dirs = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round((((az % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

function projectRingToUtm24S(ring: Position[]): Pt2[] {
  return stripClosingPoint(ring).map((p) => {
    const utm = wgs84ToSirgasUtm24S(p[0], p[1]);
    return [utm.easting, utm.northing] as Pt2;
  });
}

function extractLargestExteriorPolyRingsWgs84(geom: Polygon | MultiPolygon): Position[][] {
  if (geom.type === 'Polygon') {
    return geom.coordinates;
  }
  let best: Position[][] = [];
  let bestArea = -1;
  for (const poly of geom.coordinates) {
    if (!poly[0] || poly[0].length < 4) continue;
    const area = Math.abs(signedArea2D(projectRingToUtm24S(poly[0])));
    if (area > bestArea) {
      bestArea = area;
      best = poly;
    }
  }
  return best;
}

function collectProjectedPolygons(
  features: Array<Feature<Polygon | MultiPolygon>>,
): ProjectedPolygon[] {
  const out: ProjectedPolygon[] = [];
  for (const feat of features) {
    const geom = feat.geometry;
    if (!geom) continue;
    const polyList = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (const polyCoords of polyList) {
      const rings: Pt2[][] = [];
      for (const rawRing of polyCoords) {
        const proj = projectRingToUtm24S(rawRing);
        if (proj.length >= 3) {
          rings.push(proj);
        }
      }
      if (rings.length > 0) {
        out.push({rings});
      }
    }
  }
  return out;
}

// ============================================================================
// GEOMETRIA EUCLIDIANA EXATA 2D EM EPSG:31984 (SEGMENTO ↔ POLÍGONO COM FUROS)
// ============================================================================

function dot2(ax: number, ay: number, bx: number, by: number): number {
  return ax * bx + ay * by;
}

function cross2(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function clamp01(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t;
}

/**
 * Distância mínima exata entre um ponto `p` e um segmento `[a, b]`.
 */
export function pointToSegmentClosestUtm(
  p: Pt2,
  a: Pt2,
  b: Pt2,
): {distance: number; closestPoint: Pt2} {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-18) {
    return {
      distance: Math.hypot(p[0] - a[0], p[1] - a[1]),
      closestPoint: [a[0], a[1]],
    };
  }
  const t = clamp01(dot2(p[0] - a[0], p[1] - a[1], abx, aby) / lenSq);
  const qx = a[0] + t * abx;
  const qy = a[1] + t * aby;
  return {
    distance: Math.hypot(p[0] - qx, p[1] - qy),
    closestPoint: [qx, qy],
  };
}

function pointOnSegmentCheck(p: Pt2, a: Pt2, b: Pt2, eps = 1e-9): boolean {
  const minX = Math.min(a[0], b[0]) - eps;
  const maxX = Math.max(a[0], b[0]) + eps;
  const minY = Math.min(a[1], b[1]) - eps;
  const maxY = Math.max(a[1], b[1]) + eps;
  if (p[0] < minX || p[0] > maxX || p[1] < minY || p[1] > maxY) return false;
  const c = Math.abs(cross2(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]));
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return c <= eps * Math.max(1, len);
}

/**
 * Distância mínima exata entre dois segmentos `[a, b]` e `[c, d]` no plano métrico.
 * Trata interseções próprias, toques em vértices e sobreposições colineares.
 */
export function segmentToSegmentClosestUtm(
  a: Pt2,
  b: Pt2,
  c: Pt2,
  d: Pt2,
): {distance: number; pOnAB: Pt2; pOnCD: Pt2} {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const denom = cross2(rx, ry, sx, sy);
  const qpx = c[0] - a[0];
  const qpy = c[1] - a[1];

  // Caso não paralelo: verifica interseção exata
  if (Math.abs(denom) > 1e-12) {
    const t = cross2(qpx, qpy, sx, sy) / denom;
    const u = cross2(qpx, qpy, rx, ry) / denom;
    if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
      const tc = clamp01(t);
      const ix = a[0] + tc * rx;
      const iy = a[1] + tc * ry;
      return {distance: 0, pOnAB: [ix, iy], pOnCD: [ix, iy]};
    }
  } else {
    // Paralelos/colineares: verifica sobreposição
    if (pointOnSegmentCheck(a, c, d)) return {distance: 0, pOnAB: [a[0], a[1]], pOnCD: [a[0], a[1]]};
    if (pointOnSegmentCheck(b, c, d)) return {distance: 0, pOnAB: [b[0], b[1]], pOnCD: [b[0], b[1]]};
    if (pointOnSegmentCheck(c, a, b)) return {distance: 0, pOnAB: [c[0], c[1]], pOnCD: [c[0], c[1]]};
    if (pointOnSegmentCheck(d, a, b)) return {distance: 0, pOnAB: [d[0], d[1]], pOnCD: [d[0], d[1]]};
  }

  // Caso disjunto: o mínimo sempre ocorre em uma das 4 projeções extremidade→segmento oposto
  const c1 = pointToSegmentClosestUtm(a, c, d);
  let best = {distance: c1.distance, pOnAB: [a[0], a[1]] as Pt2, pOnCD: c1.closestPoint};

  const c2 = pointToSegmentClosestUtm(b, c, d);
  if (c2.distance < best.distance) {
    best = {distance: c2.distance, pOnAB: [b[0], b[1]], pOnCD: c2.closestPoint};
  }

  const c3 = pointToSegmentClosestUtm(c, a, b);
  if (c3.distance < best.distance) {
    best = {distance: c3.distance, pOnAB: c3.closestPoint, pOnCD: [c[0], c[1]]};
  }

  const c4 = pointToSegmentClosestUtm(d, a, b);
  if (c4.distance < best.distance) {
    best = {distance: c4.distance, pOnAB: c4.closestPoint, pOnCD: [d[0], d[1]]};
  }

  return best;
}

function pointInRing2D(p: Pt2, ring: Pt2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygonWithHoles2D(p: Pt2, rings: Pt2[][]): boolean {
  if (rings.length === 0) return false;
  if (!pointInRing2D(p, rings[0])) return false;
  for (let h = 1; h < rings.length; h += 1) {
    if (pointInRing2D(p, rings[h])) return false;
  }
  return true;
}

/**
 * Calcula a distância mínima exata entre um segmento cadastral `[a, b]` e um conjunto
 * de polígonos (suportando furos internos, concavidades e multiparte) em EPSG:31984.
 */
export function segmentToFootprintsClosestUtm(
  a: Pt2,
  b: Pt2,
  polygons: ProjectedPolygon[],
): {distance: number; boundaryPoint: Pt2; footprintPoint: Pt2} | null {
  if (polygons.length === 0) return null;

  // Se uma extremidade da divisa estiver estritamente dentro da implantação (invasão)
  for (const poly of polygons) {
    if (pointInPolygonWithHoles2D(a, poly.rings)) {
      return {distance: 0, boundaryPoint: [a[0], a[1]], footprintPoint: [a[0], a[1]]};
    }
    if (pointInPolygonWithHoles2D(b, poly.rings)) {
      return {distance: 0, boundaryPoint: [b[0], b[1]], footprintPoint: [b[0], b[1]]};
    }
  }

  let best: {distance: number; boundaryPoint: Pt2; footprintPoint: Pt2} | null = null;
  for (const poly of polygons) {
    for (const ring of poly.rings) {
      for (let i = 0; i < ring.length; i += 1) {
        const c = ring[i];
        const d = ring[(i + 1) % ring.length];
        const hit = segmentToSegmentClosestUtm(a, b, c, d);
        if (!best || hit.distance < best.distance) {
          best = {
            distance: hit.distance,
            boundaryPoint: hit.pOnAB,
            footprintPoint: hit.pOnCD,
          };
          if (best.distance === 0) {
            return best;
          }
        }
      }
    }
  }
  return best;
}

// ============================================================================
// CLASSIFICAÇÃO E RESOLUÇÃO DE CATEGORIAS DAS DIVISAS
// ============================================================================

export function getBoundaryCategoryLabel(category: LotBoundaryCategory): string {
  switch (category) {
    case 'frontal':
      return 'Frontal';
    case 'lateral':
      return 'Lateral';
    case 'rear':
      return 'Fundos';
    default:
      return 'Não classificado';
  }
}

export function getComplianceStatusLabel(status: SetbackComplianceStatus): string {
  switch (status) {
    case 'compliant':
      return 'Atende (hipotético)';
    case 'non-compliant':
      return 'Não atende';
    default:
      return 'Pendente classif.';
  }
}

/**
 * Helper EXPLÍCITO (acionado apenas por comando do usuário): a partir das arestas
 * frontais marcadas, sugere 'rear' para a divisa mais aproximadamente oposta ao azimute
 * médio da frente e 'lateral' para as demais divisas externas não classificadas.
 * Nunca é executado automaticamente.
 */
export function suggestBoundaryClassificationsFromFronts(
  edges: Array<{edgeIndex: number; azimuthDeg: number; ringType?: 'exterior' | 'hole'}>,
  frontEdgeIndices: number[],
): SetbackAuditEdgeClassificationMap {
  const result: SetbackAuditEdgeClassificationMap = {};
  const extEdges = edges.filter((e) => (e.ringType ?? 'exterior') === 'exterior');
  const frontSet = new Set(frontEdgeIndices);

  let sumSin = 0;
  let sumCos = 0;
  let frontCount = 0;
  for (const e of extEdges) {
    if (frontSet.has(e.edgeIndex)) {
      result[e.edgeIndex] = 'frontal';
      const rad = (e.azimuthDeg * Math.PI) / 180;
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
      frontCount += 1;
    }
  }
  if (frontCount === 0) {
    for (const e of extEdges) {
      result[e.edgeIndex] = 'unclassified';
    }
    return result;
  }

  // Direção oposta às frentes selecionadas
  const avgFrontAz = ((Math.atan2(sumSin, sumCos) * 180) / Math.PI + 360) % 360;
  const oppAz = (avgFrontAz + 180) % 360;

  let bestRearIdx: number | null = null;
  let bestOppDiff = 999;

  for (const e of extEdges) {
    if (frontSet.has(e.edgeIndex)) continue;
    const rawDiff = Math.abs(e.azimuthDeg - oppAz);
    const angDiff = Math.min(rawDiff, 360 - rawDiff);
    if (angDiff < bestOppDiff) {
      bestOppDiff = angDiff;
      bestRearIdx = e.edgeIndex;
    }
  }

  for (const e of extEdges) {
    if (frontSet.has(e.edgeIndex)) continue;
    if (bestRearIdx !== null && e.edgeIndex === bestRearIdx && bestOppDiff <= 55) {
      result[e.edgeIndex] = 'rear';
    } else {
      result[e.edgeIndex] = 'lateral';
    }
  }

  return result;
}

// ============================================================================
// MOTOR PRINCIPAL DE AUDITORIA DOS AFASTAMENTOS
// ============================================================================

export interface ComputeSetbackAuditInput {
  lot: ParcelCapacityResult;
  envelopeResult: BuildableEnvelopeResult;
  params: BuildableEnvelopeParams;
  /** Permite auditar explicitamente 'raw-setbacks' ou 'adjusted-to-tp'. Padrão: activeGeometryMode do envelope. */
  geometryMode?: BuildableEnvelopeGeometryMode;
  /** Tolerância numérica documentada em metros. Padrão: 0,01 m (1 cm). */
  toleranceM?: number;
}

export function computeSetbackAudit(input: ComputeSetbackAuditInput): SetbackAuditResult {
  const {lot, envelopeResult, params} = input;
  const toleranceM = input.toleranceM ?? SETBACK_AUDIT_TOLERANCE_M;
  const geometryMode: BuildableEnvelopeGeometryMode =
    input.geometryMode ?? envelopeResult.activeGeometryMode;
  const geometryModeLabel =
    geometryMode === 'adjusted-to-tp'
      ? 'Implantação ajustada (compatível com TO/TP)'
      : 'Envelope geométrico bruto (após afastamentos)';

  // 1. Extrai todas as divisas cadastrais (anel exterior CCW + eventuais furos CW) em EPSG:31984
  const lotRingsWgs = extractLargestExteriorPolyRingsWgs84(lot.geometry.geometry);
  const boundarySegments: RingSegmentInfo[] = [];

  if (lotRingsWgs.length > 0 && lotRingsWgs[0]) {
    const extUtm = ensureCCW(projectRingToUtm24S(lotRingsWgs[0]));
    for (let i = 0; i < extUtm.length; i += 1) {
      boundarySegments.push({
        ringType: 'exterior',
        a: extUtm[i],
        b: extUtm[(i + 1) % extUtm.length],
      });
    }
    for (let h = 1; h < lotRingsWgs.length; h += 1) {
      const holeUtm = ensureCW(projectRingToUtm24S(lotRingsWgs[h]));
      for (let i = 0; i < holeUtm.length; i += 1) {
        boundarySegments.push({
          ringType: 'hole',
          a: holeUtm[i],
          b: holeUtm[(i + 1) % holeUtm.length],
        });
      }
    }
  }

  // 2. Extrai os polígonos da implantação selecionada (suportando multiparte e furos)
  const rawFeatures = envelopeResult.mapGeoJson.rawSetbackEnvelopes?.features ?? [];
  const adjFeatures = envelopeResult.mapGeoJson.adjustedEnvelopes?.features ?? [];
  const targetFeatures =
    geometryMode === 'adjusted-to-tp'
      ? adjFeatures.length > 0
        ? adjFeatures
        : envelopeResult.mapGeoJson.envelopes.features
      : rawFeatures.length > 0
        ? rawFeatures
        : envelopeResult.mapGeoJson.envelopes.features;

  const footprintPolygons = collectProjectedPolygons(targetFeatures);
  const hasFootprint = footprintPolygons.length > 0;

  // 3. Resolve classificações sem presumir que arestas não marcadas são lateral/fundos
  const explicitMap = params.boundaryClassifications ?? {};
  const frontSet = new Set(params.frontEdgeIndices);

  const frontalReq = Math.max(0, Number(params.frontalSetbackM.value) || 0);
  const lateralReq = Math.max(0, Number(params.lateralSetbackM.value) || 0);
  const rearReq = Math.max(0, Number(params.rearSetbackM.value) || 0);

  const reqForCategory = (cat: LotBoundaryCategory): number | null => {
    if (cat === 'frontal') return frontalReq;
    if (cat === 'lateral') return lateralReq;
    if (cat === 'rear') return rearReq;
    return null;
  };

  const warnings: string[] = [];
  if (!hasFootprint) {
    warnings.push(
      'Nenhuma implantação válida encontrada para a geometria selecionada (os afastamentos podem ter excedido as dimensões do lote).',
    );
  }
  if (lot.geometry.geometry.type === 'MultiPolygon' && lot.geometry.geometry.coordinates.length > 1) {
    warnings.push(
      'O lote é multiparte (MultiPolygon). A auditoria das divisas utiliza a parte de maior área; todas as partes da implantação são consideradas no cálculo de distância.',
    );
  }

  const edges: SetbackAuditEdgeResult[] = [];
  let verifiedCount = 0;
  let compliantCount = 0;
  let nonCompliantCount = 0;
  let pendingClassificationCount = 0;
  let touchingCount = 0;
  let minMeasuredDistanceM: number | null = null;
  let minMeasuredEdgeId: string | null = null;
  let worstDeficitM: number | null = null;
  let worstDeficitEdgeId: string | null = null;
  let frontalCount = 0;
  let frontSelectionMismatchWithAudit = false;

  for (let i = 0; i < boundarySegments.length; i += 1) {
    const seg = boundarySegments[i];
    const dx = seg.b[0] - seg.a[0];
    const dy = seg.b[1] - seg.a[1];
    const lengthM = Math.hypot(dx, dy);
    const azimuthDeg = (((Math.atan2(dx, dy) * 180) / Math.PI) % 360 + 360) % 360;
    const midUtm: Pt2 = [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2];

    const startWgs84 = sirgasUtm24SToWgs84(seg.a[0], seg.a[1]);
    const endWgs84 = sirgasUtm24SToWgs84(seg.b[0], seg.b[1]);
    const midpointWgs84 = sirgasUtm24SToWgs84(midUtm[0], midUtm[1]);

    const edgeId =
      seg.ringType === 'exterior'
        ? `DIV-${String(i + 1).padStart(2, '0')}`
        : `INT-${String(i + 1).padStart(2, '0')}`;

    let category: LotBoundaryCategory = 'unclassified';
    let categorySource: SetbackAuditEdgeResult['categorySource'] = 'unclassified';

    if (explicitMap[i] !== undefined) {
      category = explicitMap[i];
      categorySource = 'manual-classification';
      if (
        seg.ringType === 'exterior' &&
        ((category === 'frontal' && !frontSet.has(i)) ||
          (category !== 'frontal' && frontSet.has(i)))
      ) {
        frontSelectionMismatchWithAudit = true;
      }
    } else if (seg.ringType === 'exterior' && frontSet.has(i)) {
      category = 'frontal';
      categorySource =
        params.frontMode === 'manual-edge' ? 'front-selection' : 'assumed-hypothesis';
    }

    if (category === 'frontal') {
      frontalCount += 1;
    }

    const requiredSetbackM = reqForCategory(category);
    const closest = hasFootprint
      ? segmentToFootprintsClosestUtm(seg.a, seg.b, footprintPolygons)
      : null;

    const measuredRaw = closest ? closest.distance : Number.NaN;
    const measuredMinDistanceM = closest ? roundNum(measuredRaw, 3) : 0;
    const isTouchingOrOutside = closest ? measuredRaw <= toleranceM : false;

    const closestBoundaryUtm: Pt2 = closest ? closest.boundaryPoint : midUtm;
    const closestFootprintUtm: Pt2 = closest ? closest.footprintPoint : midUtm;
    const closestBoundaryPointWgs84 = sirgasUtm24SToWgs84(
      closestBoundaryUtm[0],
      closestBoundaryUtm[1],
    );
    const closestFootprintPointWgs84 = sirgasUtm24SToWgs84(
      closestFootprintUtm[0],
      closestFootprintUtm[1],
    );

    let deltaM: number | null = null;
    let status: SetbackComplianceStatus = 'pending-classification';
    let notes = '';

    if (category === 'unclassified' || requiredSetbackM === null) {
      status = 'pending-classification';
      pendingClassificationCount += 1;
      notes =
        'Divisa não classificada. Atribua frontal, lateral ou fundos para verificar o afastamento hipotético.';
    } else if (!closest) {
      status = 'pending-classification';
      pendingClassificationCount += 1;
      notes = 'Sem implantação geométrica disponível para medir distância.';
    } else {
      verifiedCount += 1;
      const rawDelta = measuredRaw - requiredSetbackM;
      deltaM = roundNum(rawDelta, 3);
      if (rawDelta >= -toleranceM) {
        status = 'compliant';
        compliantCount += 1;
        notes =
          Math.abs(rawDelta) <= toleranceM
            ? `No limite exato exigido (tolerância ±${toleranceM.toFixed(2)} m).`
            : `Atende ao afastamento hipotético com folga de +${deltaM.toFixed(2)} m.`;
      } else {
        status = 'non-compliant';
        nonCompliantCount += 1;
        notes = isTouchingOrOutside
          ? `Implantação encostada/sobreposta à divisa (déficit de ${deltaM.toFixed(2)} m).`
          : `Déficit de ${deltaM.toFixed(2)} m abaixo do afastamento hipotético exigido (${requiredSetbackM.toFixed(2)} m).`;
        if (worstDeficitM === null || rawDelta < worstDeficitM) {
          worstDeficitM = roundNum(rawDelta, 3);
          worstDeficitEdgeId = edgeId;
        }
      }
    }

    if (closest) {
      if (isTouchingOrOutside) touchingCount += 1;
      if (minMeasuredDistanceM === null || measuredRaw < minMeasuredDistanceM) {
        minMeasuredDistanceM = roundNum(measuredRaw, 3);
        minMeasuredEdgeId = edgeId;
      }
    }

    edges.push({
      edgeIndex: i,
      edgeId,
      ringType: seg.ringType,
      startWgs84,
      endWgs84,
      midpointWgs84,
      lengthM: roundNum(lengthM, 2),
      azimuthDeg: roundNum(azimuthDeg, 1),
      cardinalLabel: azimuthToCardinal(azimuthDeg),
      category,
      categorySource,
      requiredSetbackM,
      measuredMinDistanceM,
      deltaM,
      status,
      isTouchingOrOutside,
      closestBoundaryPointWgs84,
      closestFootprintPointWgs84,
      closestBoundaryPointUtm: [
        roundNum(closestBoundaryUtm[0], 3),
        roundNum(closestBoundaryUtm[1], 3),
      ],
      closestFootprintPointUtm: [
        roundNum(closestFootprintUtm[0], 3),
        roundNum(closestFootprintUtm[1], 3),
      ],
      notes,
    });
  }

  const hasMultipleFronts = frontalCount >= 2;
  const isCornerLike = hasMultipleFronts || envelopeResult.geometryDiagnostics.isCornerCandidate;

  if (pendingClassificationCount > 0) {
    warnings.push(
      `${pendingClassificationCount} divisa(s) pendente(s) de classificação (não presumidas automaticamente como frente, lateral ou fundos).`,
    );
  }
  if (nonCompliantCount > 0) {
    warnings.push(
      `${nonCompliantCount} conflito(s) de afastamento detectado(s) em relação aos parâmetros hipotéticos informados.`,
    );
  }
  if (touchingCount > 0) {
    warnings.push(
      `${touchingCount} trecho(s) com implantação encostada ou a ≤ ${toleranceM.toFixed(2)} m da divisa.`,
    );
  }
  if (frontSelectionMismatchWithAudit) {
    warnings.push(
      'A classificação frontal da auditoria diverge das frentes usadas para gerar o envelope atual. Atualize as frentes do envelope se desejar regenerar o recuo.',
    );
  }

  // 4. GeoJSONs georreferenciados para visualização no mapa e exportação
  const boundaryFeatures: Feature<LineString>[] = edges.map((e) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: [e.startWgs84, e.endWgs84],
    },
    properties: {
      _audit_edge_index: e.edgeIndex,
      _audit_edge_id: e.edgeId,
      _audit_category: e.category,
      _audit_category_label: getBoundaryCategoryLabel(e.category),
      _audit_status: e.status,
      _audit_status_label: getComplianceStatusLabel(e.status),
      _audit_length_m: e.lengthM,
      _audit_required_m: e.requiredSetbackM,
      _audit_measured_m: hasFootprint ? e.measuredMinDistanceM : null,
      _audit_delta_m: e.deltaM,
      _audit_ring_type: e.ringType,
    },
  }));

  const measurementLineFeatures: Feature<LineString>[] = hasFootprint
    ? edges.map((e) => ({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [e.closestBoundaryPointWgs84, e.closestFootprintPointWgs84],
        },
        properties: {
          _audit_edge_index: e.edgeIndex,
          _audit_edge_id: e.edgeId,
          _audit_category: e.category,
          _audit_status: e.status,
          _audit_required_m: e.requiredSetbackM,
          _audit_measured_m: e.measuredMinDistanceM,
          _audit_delta_m: e.deltaM,
          _audit_touching: e.isTouchingOrOutside,
        },
      }))
    : [];

  const labelPointFeatures: Feature<Point>[] = edges.map((e) => {
    const midLng =
      hasFootprint && !e.isTouchingOrOutside
        ? (e.closestBoundaryPointWgs84[0] + e.closestFootprintPointWgs84[0]) / 2
        : e.midpointWgs84[0];
    const midLat =
      hasFootprint && !e.isTouchingOrOutside
        ? (e.closestBoundaryPointWgs84[1] + e.closestFootprintPointWgs84[1]) / 2
        : e.midpointWgs84[1];
    const distTxt = hasFootprint
      ? `${e.measuredMinDistanceM.toFixed(2).replace('.', ',')} m`
      : '—';
    const labelSuffix =
      e.status === 'non-compliant'
        ? ' (!)'
        : e.status === 'pending-classification'
          ? ' (?)'
          : '';
    return {
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [midLng, midLat],
      },
      properties: {
        _audit_edge_index: e.edgeIndex,
        _audit_edge_id: e.edgeId,
        _audit_status: e.status,
        _audit_label: `${e.edgeId} · ${distTxt}${labelSuffix}`,
        _audit_measured_m: hasFootprint ? e.measuredMinDistanceM : null,
        _audit_required_m: e.requiredSetbackM,
      },
    };
  });

  return {
    lotId: lot.lotId,
    cadastralCode: lot.cadastralCode,
    crs: 'EPSG:31984',
    displayCrs: 'EPSG:4326',
    geometryMode,
    geometryModeLabel,
    toleranceM,
    methodLabel: 'Distância euclidiana exata segmento ↔ polígono (com furos e multiparte)',
    methodNote:
      'Todos os vértices da divisa cadastral e da implantação são projetados em SIRGAS 2000 / UTM 24S (EPSG:31984). Nenhum cálculo de distância utiliza graus de longitude/latitude, centroides ou caixas envolventes.',
    hasMultipleFronts,
    isCornerLike,
    frontSelectionMismatchWithAudit,
    footprintPartCount: footprintPolygons.length,
    hasFootprint,
    parametersUsed: {
      frontalSetbackM: frontalReq,
      lateralSetbackM: lateralReq,
      rearSetbackM: rearReq,
      frontalProvenance: params.frontalSetbackM.provenance,
      lateralProvenance: params.lateralSetbackM.provenance,
      rearProvenance: params.rearSetbackM.provenance,
      toPct: params.occupancyRatePct.value,
      tpPct: params.permeabilityRatePct.value,
      heightM: params.buildingHeightM.value,
    },
    disclaimer: ENVELOPE_DISCLAIMER,
    normativeValidationStatus: 'not-validated',
    legalNote: SETBACK_AUDIT_LEGAL_NOTE,
    edges,
    summary: {
      totalEdges: edges.length,
      verifiedCount,
      compliantCount,
      nonCompliantCount,
      pendingClassificationCount,
      touchingCount,
      minMeasuredDistanceM,
      minMeasuredEdgeId,
      worstDeficitM,
      worstDeficitEdgeId,
    },
    warnings,
    mapGeoJson: {
      boundaries: {type: 'FeatureCollection', features: boundaryFeatures},
      measurementLines: {type: 'FeatureCollection', features: measurementLineFeatures},
      labelPoints: {type: 'FeatureCollection', features: labelPointFeatures},
    },
    computedAt: new Date().toISOString(),
  };
}

// ============================================================================
// EXPORTAÇÕES (JSON, CSV, GEOJSON)
// ============================================================================

export function buildSetbackAuditJsonPayload(audit: SetbackAuditResult) {
  return {
    schemaVersion: 'geovix-setback-audit-v1',
    exportedAt: new Date().toISOString(),
    disclaimer: audit.disclaimer,
    normativeValidationStatus: audit.normativeValidationStatus,
    legalNote: audit.legalNote,
    crs: {
      calculation: audit.crs,
      exportGeoJson: audit.displayCrs,
    },
    lot: {
      lotId: audit.lotId,
      cadastralCode: audit.cadastralCode,
      hasMultipleFronts: audit.hasMultipleFronts,
      isCornerLike: audit.isCornerLike,
    },
    geometryAnalyzed: {
      mode: audit.geometryMode,
      label: audit.geometryModeLabel,
      footprintPartCount: audit.footprintPartCount,
      hasFootprint: audit.hasFootprint,
    },
    method: {
      label: audit.methodLabel,
      note: audit.methodNote,
      toleranceM: audit.toleranceM,
    },
    parametersUsed: audit.parametersUsed,
    summary: audit.summary,
    warnings: audit.warnings,
    edges: audit.edges,
  };
}

export function buildSetbackAuditCsvText(audit: SetbackAuditResult): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const header = [
    'divisa_id',
    'indice_aresta',
    'anel',
    'lote_id',
    'inscricao',
    'geometria_analisada',
    'crs_calculo',
    'comprimento_m',
    'azimute_graus',
    'categoria',
    'origem_categoria',
    'afastamento_exigido_m',
    'distancia_minima_medida_m',
    'diferenca_delta_m',
    'tolerancia_m',
    'encostada_ou_externa',
    'situacao',
    'divisa_utm_e',
    'divisa_utm_n',
    'implantacao_utm_e',
    'implantacao_utm_n',
    'status_validacao_normativa',
    'observacoes',
    'aviso_legal',
  ].join(';');

  const rows = audit.edges.map((e) =>
    [
      e.edgeId,
      e.edgeIndex,
      e.ringType,
      audit.lotId,
      audit.cadastralCode ?? '',
      audit.geometryMode,
      audit.crs,
      e.lengthM,
      e.azimuthDeg,
      getBoundaryCategoryLabel(e.category),
      e.categorySource,
      e.requiredSetbackM ?? '',
      audit.hasFootprint ? e.measuredMinDistanceM : '',
      e.deltaM ?? '',
      audit.toleranceM,
      e.isTouchingOrOutside ? 'sim' : 'nao',
      getComplianceStatusLabel(e.status),
      e.closestBoundaryPointUtm[0],
      e.closestBoundaryPointUtm[1],
      e.closestFootprintPointUtm[0],
      e.closestFootprintPointUtm[1],
      audit.normativeValidationStatus,
      e.notes,
      audit.legalNote,
    ]
      .map(esc)
      .join(';'),
  );

  return [header, ...rows].join('\n');
}

export function buildSetbackAuditGeoJson(
  audit: SetbackAuditResult,
): FeatureCollection<LineString | Point> {
  const features: Array<Feature<LineString | Point>> = [];

  for (const f of audit.mapGeoJson.boundaries.features) {
    features.push({
      ...f,
      properties: {
        ...f.properties,
        feature_role: 'cadastral_boundary',
        lot_id: audit.lotId,
        cadastral_code: audit.cadastralCode,
        geometry_mode: audit.geometryMode,
        calc_crs: audit.crs,
        tolerance_m: audit.toleranceM,
        normative_validation_status: audit.normativeValidationStatus,
        legal_note: audit.legalNote,
      },
    });
  }

  for (const f of audit.mapGeoJson.measurementLines.features) {
    const idx = Number(f.properties?._audit_edge_index);
    const edge = audit.edges.find((e) => e.edgeIndex === idx);
    features.push({
      ...f,
      properties: {
        ...f.properties,
        feature_role: 'setback_measurement_line',
        lot_id: audit.lotId,
        cadastral_code: audit.cadastralCode,
        geometry_mode: audit.geometryMode,
        calc_crs: audit.crs,
        tolerance_m: audit.toleranceM,
        boundary_utm_e: edge?.closestBoundaryPointUtm[0] ?? null,
        boundary_utm_n: edge?.closestBoundaryPointUtm[1] ?? null,
        footprint_utm_e: edge?.closestFootprintPointUtm[0] ?? null,
        footprint_utm_n: edge?.closestFootprintPointUtm[1] ?? null,
        normative_validation_status: audit.normativeValidationStatus,
        legal_note: audit.legalNote,
      },
    });
  }

  for (const f of audit.mapGeoJson.labelPoints.features) {
    features.push({
      ...f,
      properties: {
        ...f.properties,
        feature_role: 'setback_measurement_label',
        lot_id: audit.lotId,
        cadastral_code: audit.cadastralCode,
        geometry_mode: audit.geometryMode,
        calc_crs: audit.crs,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}
