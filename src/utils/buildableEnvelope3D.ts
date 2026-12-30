import * as turf from '@turf/turf';
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type {
  Annex15SetbackTable,
  BuildableEnvelopeAdjustedSummary,
  BuildableEnvelopeConstraintCheck,
  BuildableEnvelopeEdgeInfo,
  BuildableEnvelopeGeometryDiagnostics,
  BuildableEnvelopeGeometryMode,
  BuildableEnvelopeParams,
  BuildableEnvelopePermeabilityAudit,
  BuildableEnvelopeResult,
  BuildableEnvelopeScenario,
  BuildableEnvelopeTierResult,
  BuildableEnvelopeZoneResult,
  EnvelopeLimitingConstraintKind,
  LotPreliminarySimulationResult,
  ParcelCapacityResult,
} from '../types/geoarch';
import {
  computeVerticalSteppingTiers,
  lookupAnnex15Setback,
} from './annex15SetbackEngine';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from './crs';

export const ENVELOPE_DISCLAIMER =
  'Simulação Técnica — Não representa aprovação urbanística' as const;

const ENVELOPE_ZONE_PALETTE = [
  '#0284c7',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#e11d48',
  '#0891b2',
];

const AREA_EPSILON = 0.01;
const COORD_EPSILON = 1e-6;

type Pt2 = [number, number];

function roundNum(val: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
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

function stripClosingPoint(ring: Position[]): Position[] {
  if (ring.length < 2) return ring.slice();
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) < 1e-11 && Math.abs(first[1] - last[1]) < 1e-11) {
    return ring.slice(0, -1);
  }
  return ring.slice();
}

function closeRingPt2(ring: Pt2[]): Pt2[] {
  if (ring.length < 3) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < COORD_EPSILON) {
    return ring.slice();
  }
  return [...ring, [first[0], first[1]]];
}

function ensureCCW(ring: Pt2[]): Pt2[] {
  const open = ring.length > 1 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < COORD_EPSILON
    ? ring.slice(0, -1)
    : ring.slice();
  if (open.length < 3) return open;
  return signedArea2D(open) < 0 ? open.reverse() : open;
}

function isConvexCCW(ring: Pt2[]): boolean {
  if (ring.length < 3) return false;
  let sign = 0;
  const n = ring.length;
  for (let i = 0; i < n; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const c = ring[(i + 2) % n];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-4) {
      const s = Math.sign(cross);
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
  }
  return sign !== 0;
}

/**
 * Recorta um polígono 2D por um semiplano dot(p - origin, normal) >= 0 (Sutherland–Hodgman).
 */
function clipPolygonByHalfPlane(ring: Pt2[], origin: Pt2, normal: Pt2): Pt2[] {
  if (ring.length < 3) return [];
  const out: Pt2[] = [];
  const dist = (p: Pt2) => (p[0] - origin[0]) * normal[0] + (p[1] - origin[1]) * normal[1];
  const n = ring.length;

  for (let i = 0; i < n; i += 1) {
    const curr = ring[i];
    const next = ring[(i + 1) % n];
    const dc = dist(curr);
    const dn = dist(next);
    const cIn = dc >= -COORD_EPSILON;
    const nIn = dn >= -COORD_EPSILON;

    if (cIn && nIn) {
      out.push(next);
    } else if (cIn && !nIn) {
      const t = dc / (dc - dn);
      out.push([curr[0] + t * (next[0] - curr[0]), curr[1] + t * (next[1] - curr[1])]);
    } else if (!cIn && nIn) {
      const t = dc / (dc - dn);
      out.push([curr[0] + t * (next[0] - curr[0]), curr[1] + t * (next[1] - curr[1])]);
      out.push(next);
    }
  }

  return out;
}

function getExteriorRingWgs84(geom: Polygon | MultiPolygon): Position[] {
  if (geom.type === 'Polygon') {
    return geom.coordinates[0] ?? [];
  }
  // Para MultiPolygon, seleciona o maior polígono exterior
  let best: Position[] = [];
  let bestArea = -1;
  for (const poly of geom.coordinates) {
    if (!poly[0] || poly[0].length < 4) continue;
    const a = turf.area(turf.polygon([poly[0]]));
    if (a > bestArea) {
      bestArea = a;
      best = poly[0];
    }
  }
  return best;
}

export interface LocalLotProjection {
  originWgs84: [number, number];
  originUtm: {east: number; north: number; zone: string};
  wgs84ToLocal: (lng: number, lat: number) => Pt2;
  localToWgs84: (x: number, y: number) => [number, number];
}

/**
 * Cria projeção métrica exata baseada em SIRGAS 2000 / UTM Zona 24S (EPSG:31984),
 * centrada no centróide do lote para estabilidade numérica em WebGL/Three.js e GLB.
 */
export function createLotUtmProjection(
  feature: Feature<Polygon | MultiPolygon>,
): LocalLotProjection {
  const c = turf.centroid(feature).geometry.coordinates;
  const originWgs84: [number, number] = [c[0], c[1]];
  const utm = wgs84ToSirgasUtm24S(originWgs84[0], originWgs84[1]);
  const originUtm = {
    east: roundNum(utm.easting, 3),
    north: roundNum(utm.northing, 3),
    zone: utm.zone,
  };

  return {
    originWgs84,
    originUtm,
    wgs84ToLocal: (lng: number, lat: number): Pt2 => {
      const p = wgs84ToSirgasUtm24S(lng, lat);
      return [p.easting - utm.easting, p.northing - utm.northing];
    },
    localToWgs84: (x: number, y: number): [number, number] => {
      return sirgasUtm24SToWgs84(utm.easting + x, utm.northing + y);
    },
  };
}

function azimuthToCardinal(az: number): string {
  const dirs = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round((((az % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

export function extractLotEdgesInfo(
  lotGeometry: Feature<Polygon | MultiPolygon>,
  proj: LocalLotProjection,
  frontEdgeIndices: number[],
): {edges: BuildableEnvelopeEdgeInfo[]; localRingCCW: Pt2[]} {
  const rawOpen = stripClosingPoint(getExteriorRingWgs84(lotGeometry.geometry));
  const localRaw = rawOpen.map((p) => proj.wgs84ToLocal(p[0], p[1]));
  const localRingCCW = ensureCCW(localRaw);

  const frontSet = new Set(frontEdgeIndices);
  const edges: BuildableEnvelopeEdgeInfo[] = [];

  for (let i = 0; i < localRingCCW.length; i += 1) {
    const a = localRingCCW[i];
    const b = localRingCCW[(i + 1) % localRingCCW.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthM = Math.hypot(dx, dy);
    // Azimute geográfico (0° = Norte, 90° = Leste)
    const azimuthDeg = (((Math.atan2(dx, dy) * 180) / Math.PI) % 360 + 360) % 360;
    const midLocal: Pt2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

    edges.push({
      index: i,
      startWgs84: proj.localToWgs84(a[0], a[1]),
      endWgs84: proj.localToWgs84(b[0], b[1]),
      midpointWgs84: proj.localToWgs84(midLocal[0], midLocal[1]),
      lengthM: roundNum(lengthM, 2),
      azimuthDeg: roundNum(azimuthDeg, 1),
      cardinalLabel: azimuthToCardinal(azimuthDeg),
      isSelectedFront: frontSet.has(i),
    });
  }

  return {edges, localRingCCW};
}

/**
 * Calcula diagnósticos geométricos do lote em metros reais (EPSG:31984).
 */
export function diagnoseLotGeometry(
  localRingCCW: Pt2[],
  isMultiZone: boolean,
  lotFeature: Feature<Polygon | MultiPolygon>,
): BuildableEnvelopeGeometryDiagnostics {
  const issues: string[] = [];
  if (localRingCCW.length < 3) {
    return {
      isValid: false,
      isIrregular: false,
      isNarrow: false,
      isCornerCandidate: false,
      isMultiZone,
      minWidthApproxM: 0,
      boundingWidthM: 0,
      boundingDepthM: 0,
      issues: ['Polígono do lote possui menos de 3 vértices válidos.'],
    };
  }

  const area = Math.abs(signedArea2D(localRingCCW));
  let isValid = area > AREA_EPSILON;
  if (!isValid) {
    issues.push('Área geométrica do lote é nula ou degenerada.');
  }

  try {
    const kinks = turf.kinks(lotFeature);
    if (kinks.features.length > 0) {
      isValid = false;
      issues.push(
        `Geometria apresenta ${kinks.features.length} auto-interseção(ões).`,
      );
    }
  } catch {
    issues.push('Não foi possível validar auto-interseções via Turf.');
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of localRingCCW) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const boundingWidthM = Math.max(0, maxX - minX);
  const boundingDepthM = Math.max(0, maxY - minY);
  const minWidthApproxM = Math.min(boundingWidthM, boundingDepthM);

  const bboxArea = boundingWidthM * boundingDepthM;
  const rectFillRatio = bboxArea > 0 ? area / bboxArea : 1;
  const isConvex = isConvexCCW(localRingCCW);
  const isIrregular = !isConvex || localRingCCW.length > 5 || rectFillRatio < 0.82;
  const isNarrow = minWidthApproxM > 0 && minWidthApproxM < 8.0;
  // Candidato a lote de esquina quando possui ângulos quase retos adjacentes e >=4 arestas (usuário confirma manualmente!)
  const isCornerCandidate = localRingCCW.length >= 4 && Math.max(boundingWidthM, boundingDepthM) / Math.max(1, minWidthApproxM) <= 3.5;

  if (isNarrow) {
    issues.push(`Lote estreito (dimensão mínima aproximada de ${roundNum(minWidthApproxM, 1)} m).`);
  }
  if (!isConvex) {
    issues.push('Polígono côncavo/irregular — recuo calculado por buffer métrico + semiplanos.');
  }

  return {
    isValid,
    isIrregular,
    isNarrow,
    isCornerCandidate,
    isMultiZone,
    minWidthApproxM: roundNum(minWidthApproxM, 2),
    boundingWidthM: roundNum(boundingWidthM, 2),
    boundingDepthM: roundNum(boundingDepthM, 2),
    issues,
  };
}

/**
 * Classifica cada aresta do lote em frontal, fundos ou lateral, sem jamais
 * assumir automaticamente a maior aresta ou a face norte como frente.
 */
function classifyEdges(
  ringCCW: Pt2[],
  frontEdgeIndices: number[],
): Array<'front' | 'rear' | 'lateral'> {
  const n = ringCCW.length;
  const roles: Array<'front' | 'rear' | 'lateral'> = Array.from({length: n}, () => 'lateral');
  const validFronts = frontEdgeIndices.filter((idx) => idx >= 0 && idx < n);
  if (validFronts.length === 0) return roles;

  const inwardNormal = (i: number): Pt2 => {
    const a = ringCCW[i];
    const b = ringCCW[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    // Em polígono CCW, normal interna é (-dy, dx)
    return [-dy / len, dx / len];
  };

  for (const fi of validFronts) {
    roles[fi] = 'front';
  }

  // Fundos: arestas opostas a uma frente (produto escalar das normais < -0.55)
  for (let i = 0; i < n; i += 1) {
    if (roles[i] === 'front') continue;
    const ni = inwardNormal(i);
    for (const fi of validFronts) {
      const nf = inwardNormal(fi);
      const dot = ni[0] * nf[0] + ni[1] * nf[1];
      if (dot < -0.55) {
        roles[i] = 'rear';
        break;
      }
    }
  }

  return roles;
}

/**
 * Calcula o polígono de implantação (footprint) em metros reais (EPSG:31984),
 * aplicando afastamentos frontal, laterais e de fundos conforme as arestas identificadas.
 * Retorna `null` quando os afastamentos excedem as dimensões disponíveis do lote.
 */
export function insetPolygonDirectionalMeters(params: {
  ringCCW: Pt2[];
  proj: LocalLotProjection;
  frontalSetbackM: number;
  lateralSetbackM: number;
  rearSetbackM: number;
  frontEdgeIndices: number[];
  frontIdentified: boolean;
}): {
  localRings: Pt2[][];
  wgs84Feature: Feature<Polygon | MultiPolygon> | null;
  areaM2: number;
  exceedsLot: boolean;
  methodUsed: 'half-plane-exact' | 'concave-buffer-hybrid' | 'collapsed';
} {
  const {
    ringCCW,
    proj,
    frontalSetbackM,
    lateralSetbackM,
    rearSetbackM,
    frontEdgeIndices,
    frontIdentified,
  } = params;

  const fSet = Math.max(0, Number.isFinite(frontalSetbackM) ? frontalSetbackM : 0);
  const lSet = Math.max(0, Number.isFinite(lateralSetbackM) ? lateralSetbackM : 0);
  const rSet = Math.max(0, Number.isFinite(rearSetbackM) ? rearSetbackM : 0);

  if (ringCCW.length < 3) {
    return {
      localRings: [],
      wgs84Feature: null,
      areaM2: 0,
      exceedsLot: true,
      methodUsed: 'collapsed',
    };
  }

  const roles = classifyEdges(ringCCW, frontIdentified ? frontEdgeIndices : []);
  const edgeDistances = ringCCW.map((_, idx) => {
    if (!frontIdentified) {
      // Sem testada identificada: não assume frente; aplica afastamento lateral base em todas as divisas
      // e emite aviso explícito ao usuário para seleção manual ou hipótese declarada.
      return lSet;
    }
    const role = roles[idx];
    if (role === 'front') return fSet;
    if (role === 'rear') return rSet;
    return lSet;
  });

  if (isConvexCCW(ringCCW)) {
    let clipped = ringCCW.slice();
    const n = ringCCW.length;
    for (let i = 0; i < n; i += 1) {
      const a = ringCCW[i];
      const b = ringCCW[(i + 1) % n];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < COORD_EPSILON) continue;
      const nx = -dy / len;
      const ny = dx / len;
      const d = edgeDistances[i];
      if (d <= 0) continue;
      const origin: Pt2 = [a[0] + nx * d, a[1] + ny * d];
      clipped = clipPolygonByHalfPlane(clipped, origin, [nx, ny]);
      if (clipped.length < 3) break;
    }

    const area = Math.abs(signedArea2D(clipped));
    if (clipped.length < 3 || area < AREA_EPSILON) {
      return {
        localRings: [],
        wgs84Feature: null,
        areaM2: 0,
        exceedsLot: true,
        methodUsed: 'collapsed',
      };
    }

    const closedWgs84 = closeRingPt2(clipped).map(([x, y]) => proj.localToWgs84(x, y));
    return {
      localRings: [closeRingPt2(clipped)],
      wgs84Feature: turf.polygon([closedWgs84]),
      areaM2: roundNum(area, 2),
      exceedsLot: false,
      methodUsed: 'half-plane-exact',
    };
  }

  // Polígono côncavo / irregular: usa Turf negative buffer em metros reais (base lateral/fundos)
  // seguido de corte pelos semiplanos das arestas frontais/fundos quando identificadas.
  try {
    const origWgs84 = closeRingPt2(ringCCW).map(([x, y]) => proj.localToWgs84(x, y));
    const poly = turf.polygon([origWgs84]);
    const baseBufferM = frontIdentified ? Math.min(fSet, lSet, rSet) : lSet;

    let current: Feature<Polygon | MultiPolygon> | null = poly;
    if (baseBufferM > 0) {
      const buffered = turf.buffer(poly, -baseBufferM, {units: 'meters'});
      if (!buffered || !buffered.geometry) {
        return {
          localRings: [],
          wgs84Feature: null,
          areaM2: 0,
          exceedsLot: true,
          methodUsed: 'collapsed',
        };
      }
      current = buffered as Feature<Polygon | MultiPolygon>;
    }

    // Aplica excessos direcionais (frontal/fundos/lateral > baseBufferM) por semiplano métrico
    if (frontIdentified && current) {
      const n = ringCCW.length;
      const clipperRing = closeRingPt2(ringCCW);
      let bboxPoly: Pt2[] = (() => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of clipperRing) {
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
        return [
          [minX - 10, minY - 10],
          [maxX + 10, minY - 10],
          [maxX + 10, maxY + 10],
          [minX - 10, maxY + 10],
        ];
      })();

      let appliedHalfPlane = false;
      for (let i = 0; i < n; i += 1) {
        const extra = edgeDistances[i] - baseBufferM;
        if (extra <= 1e-4) continue;
        if (roles[i] !== 'front' && roles[i] !== 'rear') continue;
        const a = ringCCW[i];
        const b = ringCCW[(i + 1) % n];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < COORD_EPSILON) continue;
        const nx = -dy / len;
        const ny = dx / len;
        const origin: Pt2 = [a[0] + nx * edgeDistances[i], a[1] + ny * edgeDistances[i]];
        bboxPoly = clipPolygonByHalfPlane(bboxPoly, origin, [nx, ny]);
        appliedHalfPlane = true;
        if (bboxPoly.length < 3) {
          return {
            localRings: [],
            wgs84Feature: null,
            areaM2: 0,
            exceedsLot: true,
            methodUsed: 'collapsed',
          };
        }
      }

      if (appliedHalfPlane && bboxPoly.length >= 3) {
        const mask = turf.polygon([closeRingPt2(bboxPoly).map(([x, y]) => proj.localToWgs84(x, y))]);
        const inter = turf.intersect(turf.featureCollection([current, mask]));
        current = inter as Feature<Polygon | MultiPolygon> | null;
      }
    }

    if (!current || !current.geometry) {
      return {
        localRings: [],
        wgs84Feature: null,
        areaM2: 0,
        exceedsLot: true,
        methodUsed: 'collapsed',
      };
    }

    const areaM2 = turf.area(current);
    if (!Number.isFinite(areaM2) || areaM2 < AREA_EPSILON) {
      return {
        localRings: [],
        wgs84Feature: null,
        areaM2: 0,
        exceedsLot: true,
        methodUsed: 'collapsed',
      };
    }

    const extLocal = ensureCCW(
      stripClosingPoint(getExteriorRingWgs84(current.geometry)).map((p) =>
        proj.wgs84ToLocal(p[0], p[1]),
      ),
    );

    return {
      localRings: [closeRingPt2(extLocal)],
      wgs84Feature: current,
      areaM2: roundNum(areaM2, 2),
      exceedsLot: false,
      methodUsed: 'concave-buffer-hybrid',
    };
  } catch {
    return {
      localRings: [],
      wgs84Feature: null,
      areaM2: 0,
      exceedsLot: true,
      methodUsed: 'collapsed',
    };
  }
}

/**
 * Cria parâmetros iniciais de simulação técnica para um lote, preservando a distinção
 * explícita entre parâmetros documentados (preliminares) e hipóteses manuais.
 */
export function createDefaultEnvelopeParams(params?: {
  lotSim?: LotPreliminarySimulationResult | null;
  lot?: ParcelCapacityResult | null;
}): BuildableEnvelopeParams {
  const sim = params?.lotSim ?? null;
  const firstTrace = sim?.zoneTraces[0] ?? null;
  const hasDocCa = firstTrace && firstTrace.caApplied !== null && Number.isFinite(firstTrace.caApplied);
  const hasDocTo = firstTrace && firstTrace.toPctApplied !== null && Number.isFinite(firstTrace.toPctApplied);
  const hasDocTp = firstTrace && firstTrace.tpPctApplied !== null && Number.isFinite(firstTrace.tpPctApplied);

  return {
    useCategory: sim?.useScenario ?? 'R2',
    buildingHeightM: {
      value: 15,
      provenance: 'manual-hypothetical',
      sourceRef: null,
      note: 'Altura hipotética de simulação técnica (não homologada).',
    },
    estimatedFloors: {
      value: 5,
      provenance: 'default-assumption',
      sourceRef: null,
      note: 'Estimativa de pavimentos = altura ÷ pé-direito médio.',
    },
    avgFloorHeightM: {
      value: 3.0,
      provenance: 'default-assumption',
      sourceRef: null,
      note: 'Pé-direito médio padrão de 3,00 m (ajustável manualmente).',
    },
    frontalSetbackM: {
      value: 3.0,
      provenance: 'manual-hypothetical',
      sourceRef: null,
      note: 'Afastamento frontal manual — confirmar recuo da via / Anexo 9.',
    },
    lateralSetbackM: {
      value: 1.5,
      provenance: 'manual-hypothetical',
      sourceRef: null,
      note: 'Afastamento lateral manual (ou Anexo 15 quando ativado).',
    },
    rearSetbackM: {
      value: 1.5,
      provenance: 'manual-hypothetical',
      sourceRef: null,
      note: 'Afastamento de fundos manual (ou Anexo 15 quando ativado).',
    },
    occupancyRatePct: hasDocTo
      ? {
          value: firstTrace!.toPctApplied,
          provenance: 'documented',
          sourceRef: firstTrace!.sourceDocument,
          note: 'Transcrição preliminar do Anexo 9 (não homologada).',
        }
      : {
          value: 60,
          provenance: 'manual-hypothetical',
          sourceRef: null,
          note: 'TO manual hipotética (ausência de índice consolidado único).',
        },
    permeabilityRatePct: hasDocTp
      ? {
          value: firstTrace!.tpPctApplied,
          provenance: 'documented',
          sourceRef: firstTrace!.sourceDocument,
          note: 'Transcrição preliminar do Anexo 9 (não homologada).',
        }
      : {
          value: 20,
          provenance: 'manual-hypothetical',
          sourceRef: null,
          note: 'TP manual hipotética.',
        },
    caMax: hasDocCa
      ? {
          value: firstTrace!.caApplied,
          provenance: 'documented',
          sourceRef: firstTrace!.sourceDocument,
          note: 'Transcrição preliminar do Anexo 9 (não homologada).',
        }
      : {
          value: null,
          provenance: 'unavailable',
          sourceRef: null,
          note: 'CA não informado/indisponível para a zona ou uso selecionado.',
        },
    maxGabaritoHeightM: {
      value: null,
      provenance: 'unavailable',
      sourceRef: null,
      note: 'Gabarito máximo não validado no Anexo 2.',
    },
    enableVerticalStepping: false,
    applyAnnex15Setbacks: false,
    over90mPolicy: 'requires-validation',
    frontMode: 'unidentified',
    frontEdgeIndices: [],
    separateMultiZoneEnvelopes: Boolean(params?.lot?.hasMultipleZones),
    groundElevationM: 0,
    opacity: 0.62,
    activeGeometryMode: 'adjusted-to-tp',
  };
}

function toOpenPt2Ring(ring: Position[]): Pt2[] {
  return stripClosingPoint(ring).map((p) => [Number(p[0]), Number(p[1])] as Pt2);
}

function computeLocalGeometryArea(geom: Polygon | MultiPolygon): number {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  let total = 0;
  for (const poly of polys) {
    if (!poly[0]) continue;
    let area = Math.abs(signedArea2D(toOpenPt2Ring(poly[0])));
    for (let h = 1; h < poly.length; h++) {
      area -= Math.abs(signedArea2D(toOpenPt2Ring(poly[h])));
    }
    total += Math.max(0, area);
  }
  return total;
}

/**
 * Gera um sub-polígono esquemático estritamente contido no envelope geométrico bruto
 * (após afastamentos), com área exata igual a `targetAreaM2`, via corte planar por
 * bisseção no eixo maior em metros (EPSG:31984).
 *
 * IMPORTANTE: quando `targetAreaM2 < rawAreaM2`, a solução NÃO é única — existem
 * múltiplas implantações igualmente válidas que atendem TO/TP.
 */
function clipLocalPolygonToTargetArea(
  localRings: Pt2[][],
  targetAreaM2: number,
  proj: ReturnType<typeof createLotUtmProjection>,
): {
  areaM2: number;
  localRings: Pt2[][];
  wgs84Feature: Feature<Polygon | MultiPolygon> | null;
} {
  if (localRings.length === 0 || localRings[0].length < 3 || targetAreaM2 <= AREA_EPSILON) {
    return {areaM2: 0, localRings: [], wgs84Feature: null};
  }
  const outer = toOpenPt2Ring(localRings[0]);
  const closedRings = localRings
    .map((r) => closeRingPt2(r))
    .filter((r) => r.length >= 4);
  const srcPoly: Feature<Polygon> = {
    type: 'Feature',
    geometry: {type: 'Polygon', coordinates: closedRings},
    properties: {},
  };

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const cutAlongX = maxX - minX >= maxY - minY;
  let lo = cutAlongX ? minX : minY;
  let hi = cutAlongX ? maxX : maxY;
  const pad = 1;

  let bestGeom: Polygon | MultiPolygon = srcPoly.geometry;
  let bestArea = computeLocalGeometryArea(srcPoly.geometry);

  for (let iter = 0; iter < 42; iter += 1) {
    const mid = (lo + hi) * 0.5;
    const bbox: [number, number, number, number] = cutAlongX
      ? [minX - pad, minY - pad, mid, maxY + pad]
      : [minX - pad, minY - pad, maxX + pad, mid];
    try {
      const clipped = turf.bboxClip(srcPoly, bbox);
      const geom = clipped.geometry;
      if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') {
        lo = mid;
        continue;
      }
      const area = computeLocalGeometryArea(geom);
      if (area > 0) {
        bestGeom = geom;
        bestArea = area;
      }
      if (Math.abs(area - targetAreaM2) <= 0.01) {
        break;
      }
      if (area < targetAreaM2) {
        lo = mid;
      } else {
        hi = mid;
      }
    } catch {
      hi = mid;
    }
  }

  if (bestArea <= AREA_EPSILON) {
    return {areaM2: 0, localRings: [], wgs84Feature: null};
  }

  // Seleciona o maior polígono para localRings (compatível com extrusão Three.js)
  const polys = bestGeom.type === 'Polygon' ? [bestGeom.coordinates] : bestGeom.coordinates;
  let largestPoly = polys[0];
  let largestArea = -1;
  for (const poly of polys) {
    if (!poly[0]) continue;
    const a = Math.abs(signedArea2D(toOpenPt2Ring(poly[0])));
    if (a > largestArea) {
      largestArea = a;
      largestPoly = poly;
    }
  }
  const outLocalRings: Pt2[][] = largestPoly
    ? largestPoly.map((r) => toOpenPt2Ring(r))
    : [];

  const toWgsRing = (ring: Position[]): Position[] =>
    ring.map((p) => proj.localToWgs84(Number(p[0]), Number(p[1])));

  const wgsGeom: Polygon | MultiPolygon =
    bestGeom.type === 'Polygon'
      ? {type: 'Polygon', coordinates: bestGeom.coordinates.map(toWgsRing)}
      : {
          type: 'MultiPolygon',
          coordinates: bestGeom.coordinates.map((poly) => poly.map(toWgsRing)),
        };

  return {
    areaM2: roundNum(bestArea, 2),
    localRings: outLocalRings,
    wgs84Feature: {
      type: 'Feature',
      geometry: wgsGeom,
      properties: {},
    },
  };
}

/**
 * Calcula o envelope edificável 3D preliminar completo para um lote (simples ou multizona).
 * - Nunca confunde volume geométrico (m³) com área computável estimada (m²).
 * - Nunca transfere potencial entre porções de zonas diferentes.
 * - Nunca calcula potencial residual sem área construída computável validada.
 */
export function computeBuildableEnvelope3D(input: {
  lot: ParcelCapacityResult;
  params: BuildableEnvelopeParams;
  zonePortionsGeoJson?: FeatureCollection<Polygon | MultiPolygon> | null;
  annex15Table?: Annex15SetbackTable | null;
}): BuildableEnvelopeResult {
  const {lot, params, zonePortionsGeoJson = null, annex15Table = null} = input;
  const proj = createLotUtmProjection(lot.geometry);
  const warnings: string[] = [];
  const pendingNormativeItems: string[] = [
    'Simulação técnica preliminar — valores não homologados como aprovação urbanística.',
    'Vigência e alterações legislativas da Lei nº 9.271/2018 (PDU Vitória) pendentes de conferência documental.',
  ];

  // Identificação de frente — nunca presume automaticamente sem marcação explícita
  const effectiveFrontIndices =
    params.frontMode === 'manual-edge'
      ? params.frontEdgeIndices
      : params.frontMode === 'assumed-hypothesis'
        ? params.frontEdgeIndices.length > 0
          ? params.frontEdgeIndices
          : [0]
        : [];
  const frontIdentified =
    params.frontMode === 'manual-edge' || params.frontMode === 'assumed-hypothesis';

  const {edges, localRingCCW} = extractLotEdgesInfo(
    lot.geometry,
    proj,
    effectiveFrontIndices,
  );
  const geometryDiagnostics = diagnoseLotGeometry(
    localRingCCW,
    lot.hasMultipleZones,
    lot.geometry,
  );

  if (params.frontMode === 'unidentified') {
    warnings.push(
      'Testada frontal não identificada: nenhuma aresta foi assumida como frente. Selecione manualmente a(s) aresta(s) frontal(is) ou declare hipótese explícita.',
    );
    pendingNormativeItems.push('Identificação oficial da testada frontal / lote de esquina.');
  } else if (params.frontMode === 'assumed-hypothesis') {
    warnings.push(
      `Hipótese explícita adotada: aresta(s) #${effectiveFrontIndices.map((i) => i + 1).join(', ')} tratada(s) como frente provisória (não validada no cadastro).`,
    );
  } else if (effectiveFrontIndices.length >= 2) {
    warnings.push(
      `Lote configurado como esquina (${effectiveFrontIndices.length} arestas frontais selecionadas: #${effectiveFrontIndices.map((i) => i + 1).join(', ')}).`,
    );
  }

  for (const issue of geometryDiagnostics.issues) {
    warnings.push(issue);
  }

  const terrainAreaM2 =
    lot.effectiveAreaM2 > 0
      ? roundNum(lot.effectiveAreaM2, 2)
      : roundNum(Math.abs(signedArea2D(localRingCCW)), 2);

  const avgFloorHeightM = Math.max(1.8, params.avgFloorHeightM.value || 3.0);
  const simulatedHeightM = Math.max(0, params.buildingHeightM.value || 0);
  const estimatedFloors = Math.max(
    0,
    Math.floor(simulatedHeightM / avgFloorHeightM + 1e-6),
  );

  const manualFrontal = Math.max(0, params.frontalSetbackM.value || 0);
  const manualLateral = Math.max(0, params.lateralSetbackM.value || 0);
  const manualRear = Math.max(0, params.rearSetbackM.value || 0);

  // Preparação de porções por zona (nunca transfere potencial entre zonas)
  interface ZoneGeomWork {
    zoneCode: string;
    zoneColor: string;
    landAreaM2: number;
    percentOfLot: number;
    ringCCW: Pt2[];
    wgs84Feature: Feature<Polygon | MultiPolygon>;
  }

  const zoneWorks: ZoneGeomWork[] = [];
  if (
    params.separateMultiZoneEnvelopes &&
    lot.hasMultipleZones &&
    zonePortionsGeoJson &&
    zonePortionsGeoJson.features.length > 0
  ) {
    zonePortionsGeoJson.features.forEach((feat, idx) => {
      const props = (feat.properties ?? {}) as Record<string, unknown>;
      const zCode = String(props._urban_zone_code ?? `ZONA-${idx + 1}`);
      const zColor = String(
        props._urban_zone_color ?? ENVELOPE_ZONE_PALETTE[idx % ENVELOPE_ZONE_PALETTE.length],
      );
      const ext = ensureCCW(
        stripClosingPoint(getExteriorRingWgs84(feat.geometry)).map((p) =>
          proj.wgs84ToLocal(p[0], p[1]),
        ),
      );
      if (ext.length < 3) return;
      const area = Math.abs(signedArea2D(ext));
      const pct = terrainAreaM2 > 0 ? roundNum((area / terrainAreaM2) * 100, 1) : 0;
      zoneWorks.push({
        zoneCode: zCode,
        zoneColor: zColor,
        landAreaM2: roundNum(area, 2),
        percentOfLot: pct,
        ringCCW: ext,
        wgs84Feature: feat,
      });
    });
  }

  if (zoneWorks.length === 0) {
    const primaryZone =
      lot.zonePortions.length > 0
        ? lot.zonePortions.map((z) => z.zoneCode).join(' / ')
        : 'SEM-ZONA';
    zoneWorks.push({
      zoneCode: primaryZone,
      zoneColor: ENVELOPE_ZONE_PALETTE[0],
      landAreaM2: terrainAreaM2,
      percentOfLot: 100,
      ringCCW: localRingCCW,
      wgs84Feature: lot.geometry,
    });
  }

  if (lot.hasMultipleZones) {
    pendingNormativeItems.push(
      'Lote multizona: não foi transferida capacidade entre porções sem regra normativa validada.',
    );
    if (!params.separateMultiZoneEnvelopes) {
      warnings.push(
        'Modo de envelope único selecionado para lote multizona — recomenda-se separar os envelopes por porção de zoneamento.',
      );
    }
  }

  // Função auxiliar para gerar pavimentos/escalonamento (Anexo 15 SOMENTE quando habilitado)
  const buildTierSpecs = (): Array<{
    fromM: number;
    toM: number;
    frontal: number;
    lateral: number;
    rear: number;
    source: BuildableEnvelopeTierResult['setbackSource'];
    validationStatus: BuildableEnvelopeTierResult['validationStatus'];
    notes: string;
  }> => {
    if (simulatedHeightM <= 0) return [];

    if (params.applyAnnex15Setbacks && annex15Table) {
      if (params.enableVerticalStepping) {
        const rawTiers = computeVerticalSteppingTiers({
          table: annex15Table,
          targetHeightM: simulatedHeightM,
          frontalSetbackM: manualFrontal,
          ruleRequiresAnnex15: true,
          allowsVerticalStepping: true,
          mode: 'simulation',
          over90mPolicyOverride: params.over90mPolicy,
        });

        if (rawTiers.length > 0) {
          return rawTiers.map((t) => {
            const hasPending = t.status === 'requires-normative-validation';
            if (hasPending) {
              pendingNormativeItems.push(
                `Anexo 15 trecho ${t.heightFromM}–${t.heightToM} m: ${t.notes}`,
              );
            }
            return {
              fromM: t.heightFromM,
              toM: t.heightToM,
              frontal: manualFrontal,
              lateral: t.lateralSetbackM ?? manualLateral,
              rear: t.rearSetbackM ?? manualRear,
              source: t.usedOver90mFormula ? 'annex15-over90m' : 'annex15-band',
              validationStatus:
                t.status === 'requires-normative-validation'
                  ? 'requires-normative-validation'
                  : t.status === 'missing-table-data'
                    ? 'missing-table-data'
                    : 'simulation-technical',
              notes: t.notes ?? '',
            };
          });
        }
      }

      const singleLookup = lookupAnnex15Setback({
        table: annex15Table,
        heightM: simulatedHeightM,
        ruleRequiresAnnex15: true,
        mode: 'simulation',
        over90mPolicyOverride: params.over90mPolicy,
      });

      if (singleLookup.status === 'requires-normative-validation') {
        pendingNormativeItems.push(`Anexo 15 (${simulatedHeightM} m): ${singleLookup.reason}`);
      }
      if (singleLookup.lateralSetbackM !== null || singleLookup.rearSetbackM !== null) {
        return [
          {
            fromM: 0,
            toM: simulatedHeightM,
            frontal: manualFrontal,
            lateral: singleLookup.lateralSetbackM ?? manualLateral,
            rear: singleLookup.rearSetbackM ?? manualRear,
            source: singleLookup.usedOver90mFormula ? 'annex15-over90m' : 'annex15-band',
            validationStatus:
              singleLookup.status === 'requires-normative-validation'
                ? 'requires-normative-validation'
                : 'simulation-technical',
            notes: singleLookup.reason,
          },
        ];
      }
      warnings.push(
        `Anexo 15 não retornou afastamento exato para ${simulatedHeightM} m (${singleLookup.decisionLabel}); mantidos afastamentos manuais.`,
      );
    }

    // Sem Anexo 15 (padrão seguro): usa afastamentos informados/documentados uniformes
    return [
      {
        fromM: 0,
        toM: simulatedHeightM,
        frontal: manualFrontal,
        lateral: manualLateral,
        rear: manualRear,
        source:
          params.frontalSetbackM.provenance === 'documented' &&
          params.lateralSetbackM.provenance === 'documented'
            ? 'documented'
            : 'manual-hypothetical',
        validationStatus: 'simulation-technical',
        notes: params.applyAnnex15Setbacks
          ? 'Tabela do Anexo 15 indisponível — afastamentos manuais aplicados.'
          : 'Afastamentos uniformes (Anexo 15 não aplicado automaticamente a esta zona).',
      },
    ];
  };

  const tierSpecs = buildTierSpecs();
  const zoneResults: BuildableEnvelopeZoneResult[] = [];
  const allTiers: BuildableEnvelopeTierResult[] = [];
  const rawEnvelopeFeatures: Feature<Polygon | MultiPolygon>[] = [];
  const adjustedEnvelopeFeatures: Feature<Polygon | MultiPolygon>[] = [];
  const zoneBoundaryFeatures: Feature<Polygon | MultiPolygon>[] = [];

  let anySetbacksExceedLot = false;
  let anyAdjustedByToOrTp = false;
  let totalAdjustedBaseFootprintM2 = 0;
  let totalAdjustedVolumeM3 = 0;
  let totalAdjustedGrossFloorAreaM2 = 0;

  for (const zw of zoneWorks) {
    zoneBoundaryFeatures.push({
      type: 'Feature',
      geometry: zw.wgs84Feature.geometry,
      properties: {
        _env_kind: 'zone-boundary',
        _env_zone_code: zw.zoneCode,
        _env_zone_color: zw.zoneColor,
        _env_area_m2: zw.landAreaM2,
        _env_pct: zw.percentOfLot,
      },
    });

    const zTiers: BuildableEnvelopeTierResult[] = [];
    let zExceeds = false;
    const zWarnings: string[] = [];

    // Limites de projeção desta porção pela TO e TP (sem transferir potencial entre zonas)
    const maxByTo =
      params.occupancyRatePct.value !== null && Number.isFinite(params.occupancyRatePct.value)
        ? roundNum((params.occupancyRatePct.value / 100) * zw.landAreaM2, 2)
        : null;
    const minPermByTp =
      params.permeabilityRatePct.value !== null && Number.isFinite(params.permeabilityRatePct.value)
        ? roundNum((params.permeabilityRatePct.value / 100) * zw.landAreaM2, 2)
        : null;
    const maxByTp =
      minPermByTp !== null ? roundNum(Math.max(0, zw.landAreaM2 - minPermByTp), 2) : null;
    const zoneMaxAllowedFootprintM2 = Math.min(
      zw.landAreaM2,
      maxByTo ?? Infinity,
      maxByTp ?? Infinity,
    );

    // Para porções secundárias (quando lote multizona foi recortado), usa recuo conservador
    const isClippedPortion = zoneWorks.length > 1;
    const portionFronts = isClippedPortion ? [] : effectiveFrontIndices;
    const portionFrontIdentified = isClippedPortion ? false : frontIdentified;

    if (isClippedPortion && frontIdentified) {
      zWarnings.push(
        `Porção ${zw.zoneCode}: afastamento lateral aplicado de forma conservadora (divisa interna entre zonas requer interpretação jurídica).`,
      );
    }

    tierSpecs.forEach((spec, idx) => {
      const inset = insetPolygonDirectionalMeters({
        ringCCW: zw.ringCCW,
        proj,
        frontalSetbackM: spec.frontal,
        lateralSetbackM: spec.lateral,
        rearSetbackM: spec.rear,
        frontEdgeIndices: portionFronts,
        frontIdentified: portionFrontIdentified,
      });

      const tierHeightM = roundNum(Math.max(0, spec.toM - spec.fromM), 2);
      if (inset.exceedsLot || !inset.wgs84Feature) {
        zExceeds = true;
        anySetbacksExceedLot = true;
        zWarnings.push(
          `Trecho ${spec.fromM}–${spec.toM} m (${zw.zoneCode}): afastamentos (${spec.frontal}/${spec.lateral}/${spec.rear} m) excedem as dimensões disponíveis.`,
        );
        zTiers.push({
          tierIndex: idx + 1,
          zoneCode: zw.zoneCode,
          zoneColor: zw.zoneColor,
          heightFromM: spec.fromM,
          heightToM: spec.toM,
          tierHeightM,
          frontalSetbackM: spec.frontal,
          lateralSetbackM: spec.lateral,
          rearSetbackM: spec.rear,
          setbackSource: spec.source,
          validationStatus: spec.validationStatus,
          footprintAreaM2: 0,
          geometricVolumeM3: 0,
          footprintWgs84: null,
          footprintLocalMeters: [],
          adjustedFootprintAreaM2: 0,
          adjustedGeometricVolumeM3: 0,
          adjustedFootprintWgs84: null,
          adjustedFootprintLocalMeters: [],
          notes: `${spec.notes} · Afastamentos excedem a geometria disponível.`,
        });
        return;
      }

      const rawVolM3 = roundNum(inset.areaM2 * tierHeightM, 2);

      // Ajuste esquemático compatível com TO/TP (NÃO sobrescreve o envelope bruto!)
      const needsClip = inset.areaM2 > zoneMaxAllowedFootprintM2 + 0.05;
      let adjAreaM2 = inset.areaM2;
      let adjLocalRings = inset.localRings;
      let adjWgs84: Feature<Polygon | MultiPolygon> | null = inset.wgs84Feature;

      if (needsClip) {
        anyAdjustedByToOrTp = true;
        const clipped = clipLocalPolygonToTargetArea(
          inset.localRings,
          zoneMaxAllowedFootprintM2,
          proj,
        );
        if (clipped.areaM2 > 0 && clipped.wgs84Feature) {
          adjAreaM2 = clipped.areaM2;
          adjLocalRings = clipped.localRings;
          adjWgs84 = clipped.wgs84Feature;
        } else {
          adjAreaM2 = roundNum(zoneMaxAllowedFootprintM2, 2);
        }
      }
      const adjVolM3 = roundNum(adjAreaM2 * tierHeightM, 2);

      const tierResult: BuildableEnvelopeTierResult = {
        tierIndex: idx + 1,
        zoneCode: zw.zoneCode,
        zoneColor: zw.zoneColor,
        heightFromM: spec.fromM,
        heightToM: spec.toM,
        tierHeightM,
        frontalSetbackM: spec.frontal,
        lateralSetbackM: spec.lateral,
        rearSetbackM: spec.rear,
        setbackSource: spec.source,
        validationStatus: spec.validationStatus,
        footprintAreaM2: inset.areaM2,
        geometricVolumeM3: rawVolM3,
        footprintWgs84: inset.wgs84Feature,
        footprintLocalMeters: inset.localRings,
        adjustedFootprintAreaM2: adjAreaM2,
        adjustedGeometricVolumeM3: adjVolM3,
        adjustedFootprintWgs84: adjWgs84,
        adjustedFootprintLocalMeters: adjLocalRings,
        notes: spec.notes,
      };
      zTiers.push(tierResult);
      allTiers.push(tierResult);

      rawEnvelopeFeatures.push({
        type: 'Feature',
        geometry: inset.wgs84Feature.geometry,
        properties: {
          _env_kind: 'envelope-tier',
          _env_geometry_role: 'raw-setbacks',
          _env_lot_id: lot.lotId,
          _env_cadastral: lot.cadastralCode ?? lot.lotId,
          _env_zone_code: zw.zoneCode,
          _env_color: zw.zoneColor,
          _env_tier_index: idx + 1,
          _env_base_height_m: roundNum(params.groundElevationM + spec.fromM, 2),
          _env_height_m: roundNum(params.groundElevationM + spec.toM, 2),
          _env_tier_height_m: tierHeightM,
          _env_footprint_m2: inset.areaM2,
          _env_volume_m3: rawVolM3,
          _env_setback_source: spec.source,
          _env_validation_status: spec.validationStatus,
          _env_disclaimer: ENVELOPE_DISCLAIMER,
        },
      });

      if (adjWgs84) {
        adjustedEnvelopeFeatures.push({
          type: 'Feature',
          geometry: adjWgs84.geometry,
          properties: {
            _env_kind: 'envelope-tier',
            _env_geometry_role: 'adjusted-to-tp',
            _env_lot_id: lot.lotId,
            _env_cadastral: lot.cadastralCode ?? lot.lotId,
            _env_zone_code: zw.zoneCode,
            _env_color: zw.zoneColor,
            _env_tier_index: idx + 1,
            _env_base_height_m: roundNum(params.groundElevationM + spec.fromM, 2),
            _env_height_m: roundNum(params.groundElevationM + spec.toM, 2),
            _env_tier_height_m: tierHeightM,
            _env_footprint_m2: adjAreaM2,
            _env_raw_footprint_m2: inset.areaM2,
            _env_volume_m3: adjVolM3,
            _env_setback_source: spec.source,
            _env_validation_status: spec.validationStatus,
            _env_uniqueness: needsClip ? 'non-unique-schematic-cut' : 'unique-matches-setbacks',
            _env_disclaimer: ENVELOPE_DISCLAIMER,
          },
        });
      }
    });

    const baseFootprintM2 = zTiers[0]?.footprintAreaM2 ?? 0;
    const baseAdjFootprintM2 = zTiers[0]?.adjustedFootprintAreaM2 ?? 0;
    const totalVolM3 = roundNum(
      zTiers.reduce((acc, t) => acc + t.geometricVolumeM3, 0),
      2,
    );
    const totalZoneAdjVolM3 = roundNum(
      zTiers.reduce((acc, t) => acc + (t.adjustedGeometricVolumeM3 ?? t.geometricVolumeM3), 0),
      2,
    );
    const totalZoneAdjGrossFloorM2 = roundNum(
      zTiers.reduce(
        (acc, t) =>
          acc + (t.adjustedFootprintAreaM2 ?? t.footprintAreaM2) * (t.tierHeightM / avgFloorHeightM),
        0,
      ),
      2,
    );

    totalAdjustedBaseFootprintM2 += baseAdjFootprintM2;
    totalAdjustedVolumeM3 += totalZoneAdjVolM3;
    totalAdjustedGrossFloorAreaM2 += totalZoneAdjGrossFloorM2;

    const maxByCa =
      params.caMax.value !== null && Number.isFinite(params.caMax.value)
        ? roundNum(params.caMax.value * zw.landAreaM2, 2)
        : null;
    const estCompByEnv =
      maxByCa !== null && estimatedFloors > 0 && baseAdjFootprintM2 > 0
        ? roundNum(Math.min(totalZoneAdjGrossFloorM2, maxByCa), 2)
        : null;

    zoneResults.push({
      zoneCode: zw.zoneCode,
      zoneColor: zw.zoneColor,
      landAreaM2: zw.landAreaM2,
      percentOfLot: zw.percentOfLot,
      footprintAreaM2: roundNum(baseFootprintM2, 2),
      geometricVolumeM3: totalVolM3,
      maxComputableAreaByCaM2: maxByCa,
      estimatedComputableAreaByEnvelopeM2: estCompByEnv,
      maxProjectionByToM2: maxByTo,
      minPermeableAreaByTpM2: minPermByTp,
      availableUnbuiltAreaM2: roundNum(Math.max(0, zw.landAreaM2 - baseFootprintM2), 2),
      tiers: zTiers,
      setbacksExceedLot: zExceeds,
      warnings: zWarnings,
    });
  }

  // =========================================================================
  // TOTAIS BRUTOS (após afastamentos, ANTES de TO/TP) — preservados para auditoria
  // =========================================================================
  const estimatedFootprintAreaM2 = roundNum(
    zoneResults.reduce((acc, z) => acc + z.footprintAreaM2, 0),
    2,
  );
  const rawFootprintPct =
    terrainAreaM2 > 0 ? roundNum((estimatedFootprintAreaM2 / terrainAreaM2) * 100, 1) : 0;
  const rawFreeAreaM2 = roundNum(Math.max(0, terrainAreaM2 - estimatedFootprintAreaM2), 2);
  const rawFreeAreaPct =
    terrainAreaM2 > 0 ? roundNum((rawFreeAreaM2 / terrainAreaM2) * 100, 1) : 0;
  const geometricEnvelopeVolumeM3 = roundNum(
    zoneResults.reduce((acc, z) => acc + z.geometricVolumeM3, 0),
    2,
  );
  const rawGrossFloorAreaM2 = roundNum(
    allTiers.reduce(
      (acc, t) => acc + t.footprintAreaM2 * (t.tierHeightM / avgFloorHeightM),
      0,
    ),
    2,
  );

  // =========================================================================
  // IMPLANTAÇÃO AJUSTADA COMPATÍVEL COM TO E TP (nunca excede TO/TP!)
  // =========================================================================
  const maxProjectionByToM2 =
    params.occupancyRatePct.value !== null && Number.isFinite(params.occupancyRatePct.value)
      ? roundNum((params.occupancyRatePct.value / 100) * terrainAreaM2, 2)
      : null;
  const minPermeableByTpM2 =
    params.permeabilityRatePct.value !== null && Number.isFinite(params.permeabilityRatePct.value)
      ? roundNum((params.permeabilityRatePct.value / 100) * terrainAreaM2, 2)
      : null;
  const maxFootprintByTpM2 =
    minPermeableByTpM2 !== null ? roundNum(Math.max(0, terrainAreaM2 - minPermeableByTpM2), 2) : null;

  const rawFootprintExceedsTo =
    maxProjectionByToM2 !== null && estimatedFootprintAreaM2 > maxProjectionByToM2 + 0.05;
  const rawFootprintExceedsTp =
    maxFootprintByTpM2 !== null && estimatedFootprintAreaM2 > maxFootprintByTpM2 + 0.05;

  const effectiveMaxFootprintM2 = roundNum(
    Math.min(
      estimatedFootprintAreaM2,
      maxProjectionByToM2 ?? Infinity,
      maxFootprintByTpM2 ?? Infinity,
    ),
    2,
  );
  const adjustedFootprintAreaM2 = roundNum(
    Math.min(totalAdjustedBaseFootprintM2, effectiveMaxFootprintM2),
    2,
  );
  const adjustedFootprintPct =
    terrainAreaM2 > 0 ? roundNum((adjustedFootprintAreaM2 / terrainAreaM2) * 100, 1) : 0;
  const adjustedFreeUnbuiltAreaM2 = roundNum(
    Math.max(0, terrainAreaM2 - adjustedFootprintAreaM2),
    2,
  );
  const adjustedFreeUnbuiltAreaPct =
    terrainAreaM2 > 0 ? roundNum((adjustedFreeUnbuiltAreaM2 / terrainAreaM2) * 100, 1) : 0;
  const adjustedGeometricVolumeM3 = roundNum(totalAdjustedVolumeM3, 2);
  const adjustedGrossFloorAreaM2 = roundNum(totalAdjustedGrossFloorAreaM2, 2);

  const uniquenessStatus: BuildableEnvelopeAdjustedSummary['uniquenessStatus'] =
    estimatedFootprintAreaM2 <= 0
      ? 'zero-envelope'
      : anyAdjustedByToOrTp
        ? 'non-unique-schematic-cut'
        : 'unique-matches-setbacks';

  const adjustedEnvelope: BuildableEnvelopeAdjustedSummary = {
    maxFootprintByToM2: maxProjectionByToM2,
    maxFootprintByTpM2,
    effectiveMaxFootprintM2,
    effectiveMaxFootprintPct:
      terrainAreaM2 > 0 ? roundNum((effectiveMaxFootprintM2 / terrainAreaM2) * 100, 1) : 0,
    rawFootprintExceedsTo,
    rawFootprintExceedsTp,
    isAdjusted: anyAdjustedByToOrTp,
    adjustedFootprintAreaM2,
    adjustedFootprintPct,
    adjustedFreeUnbuiltAreaM2,
    adjustedFreeUnbuiltAreaPct,
    adjustedGrossFloorAreaM2,
    adjustedGeometricVolumeM3,
    uniquenessStatus,
    methodLabel:
      uniquenessStatus === 'non-unique-schematic-cut'
        ? 'Corte planar esquemático (bisseção em EPSG:31984 — solução NÃO única)'
        : uniquenessStatus === 'zero-envelope'
          ? 'Envelope nulo (afastamentos excedem o lote)'
          : 'Integralmente contido nos afastamentos (compatível com TO/TP)',
    methodNote:
      uniquenessStatus === 'non-unique-schematic-cut'
        ? 'O polígono bruto após afastamentos excede a TO/TP. A implantação compatível foi gerada por corte planar em metros (EPSG:31984) preservando área exata <= limite. Múltiplas implantações arquitetônicas igualmente válidas existem — escolhas de projeto são necessárias.'
        : uniquenessStatus === 'zero-envelope'
          ? 'Os afastamentos informados consomem toda a área disponível.'
          : 'A projeção após afastamentos já é igual ou inferior ao limite de TO/TP.',
  };

  // =========================================================================
  // AUDITORIA DE ÁREA LIVRE VS PERMEABILIDADE (TP) — NUNCA assume livre = permeável!
  // =========================================================================
  const rawFreeMeetsTpThreshold =
    minPermeableByTpM2 !== null ? rawFreeAreaM2 + 0.05 >= minPermeableByTpM2 : null;
  const adjustedFreeMeetsTpThreshold =
    minPermeableByTpM2 !== null ? adjustedFreeUnbuiltAreaM2 + 0.05 >= minPermeableByTpM2 : null;
  const permeabilityAudit: BuildableEnvelopePermeabilityAudit = {
    minPermeableRatePct: params.permeabilityRatePct.value,
    minPermeableAreaByTpM2: minPermeableByTpM2,
    freeAreaAfterRawSetbacksM2: rawFreeAreaM2,
    freeAreaAfterRawSetbacksPct: rawFreeAreaPct,
    freeAreaAfterAdjustedFootprintM2: adjustedFreeUnbuiltAreaM2,
    freeAreaAfterAdjustedFootprintPct: adjustedFreeUnbuiltAreaPct,
    permeableAreaValidated: false,
    rawFreeMeetsTpThreshold,
    adjustedFreeMeetsTpThreshold,
    status:
      minPermeableByTpM2 === null
        ? 'unavailable'
        : rawFreeMeetsTpThreshold === false
          ? 'insufficient-raw-needs-adjustment-and-surface-check'
          : 'free-area-sufficient-unverified-surface',
    note:
      minPermeableByTpM2 === null
        ? 'Taxa de permeabilidade (TP) não informada.'
        : rawFreeMeetsTpThreshold === false
          ? `A área livre após afastamentos (${rawFreeAreaM2.toFixed(1)} m², ${rawFreeAreaPct}%) é insuficiente para a TP mínima de ${params.permeabilityRatePct.value}% (${minPermeableByTpM2.toFixed(1)} m²). Mesmo na implantação ajustada (${adjustedFreeUnbuiltAreaM2.toFixed(1)} m² livres), toda área livre NÃO é automaticamente permeável (pisos, garagens, rampas ou subsolo reduzem a permeabilidade efetiva).`
          : `Área livre não ocupada (${adjustedFreeUnbuiltAreaM2.toFixed(1)} m², ${adjustedFreeUnbuiltAreaPct}%) comporta numericamente a TP mínima (${minPermeableByTpM2.toFixed(1)} m²), porém a permeabilidade efetiva do solo não foi validada (área livre ≠ área permeável garantida).`,
  };

  // =========================================================================
  // ÁREA COMPUTÁVEL HIPOTÉTICA (sujeita ao CA — nunca multiplica bruto como válido!)
  // =========================================================================
  const maxComputableAreaByCaM2 =
    params.caMax.value !== null && Number.isFinite(params.caMax.value)
      ? roundNum(params.caMax.value * terrainAreaM2, 2)
      : null;

  const computableAreaStatus: BuildableEnvelopeResult['computableAreaStatus'] =
    estimatedFootprintAreaM2 <= 0
      ? 'zero-envelope'
      : maxComputableAreaByCaM2 !== null
        ? 'capped-by-ca-preliminary'
        : 'no-ca-not-validated';

  const estimatedComputableAreaM2 =
    computableAreaStatus === 'capped-by-ca-preliminary' && maxComputableAreaByCaM2 !== null
      ? roundNum(Math.min(adjustedGrossFloorAreaM2, maxComputableAreaByCaM2), 2)
      : null;

  const computableAreaNote =
    computableAreaStatus === 'zero-envelope'
      ? 'Sem área edificável após aplicação dos afastamentos.'
      : computableAreaStatus === 'capped-by-ca-preliminary'
        ? `Área computável preliminar limitada pelo CA (${params.caMax.value}) sobre a implantação ajustada à TO/TP — sujeita às regras de áreas não computáveis.`
        : `CA ausente/não validado: NÃO foi atribuída área computável válida. As somas de lajes (bruta ${rawGrossFloorAreaM2.toFixed(1)} m² / ajustada ${adjustedGrossFloorAreaM2.toFixed(1)} m²) são apenas multiplicações geométricas teóricas (${estimatedFloors} pav.).`;

  // Avisos de auditoria claros
  if (rawFootprintExceedsTo && maxProjectionByToM2 !== null) {
    warnings.push(
      `Envelope bruto após afastamentos (${estimatedFootprintAreaM2.toFixed(1)} m², ${rawFootprintPct}%) excede a TO de ${params.occupancyRatePct.value}% (${maxProjectionByToM2.toFixed(1)} m²). Implantação ajustada limitada a ${adjustedFootprintAreaM2.toFixed(1)} m² (${adjustedFootprintPct}%).`,
    );
  }
  if (rawFreeMeetsTpThreshold === false && minPermeableByTpM2 !== null) {
    warnings.push(
      `Área livre bruta após afastamentos (${rawFreeAreaM2.toFixed(1)} m², ${rawFreeAreaPct}%) não atinge a TP mínima de ${params.permeabilityRatePct.value}% (${minPermeableByTpM2.toFixed(1)} m²).`,
    );
  }

  // Modo de geometria ativa: usa explicitamente 'adjusted-to-tp' quando TO/TP restringe o bruto
  const activeGeometryMode: BuildableEnvelopeGeometryMode =
    params.activeGeometryMode ?? (anyAdjustedByToOrTp ? 'adjusted-to-tp' : 'raw-setbacks');
  const activeEnvelopeFeatures =
    activeGeometryMode === 'adjusted-to-tp' && adjustedEnvelopeFeatures.length > 0
      ? adjustedEnvelopeFeatures
      : rawEnvelopeFeatures;

  // Avaliação separada de limitações urbanísticas (CA, TO, TP, gabarito, afastamentos, multizona)
  const constraintChecks: BuildableEnvelopeConstraintCheck[] = [];

  // 1. Afastamentos
  constraintChecks.push({
    kind: 'setbacks',
    label: 'Afastamentos (Frontal/Lateral/Fundos)',
    status: anySetbacksExceedLot ? 'exceeded' : 'ok',
    limitValue: `${manualFrontal.toFixed(2)} / ${manualLateral.toFixed(2)} / ${manualRear.toFixed(2)} m`,
    simulatedValue: `Bruto ${estimatedFootprintAreaM2.toFixed(1)} m² (${rawFootprintPct}%)`,
    detail: anySetbacksExceedLot
      ? 'Os afastamentos informados excedem as dimensões disponíveis do lote/porção.'
      : params.applyAnnex15Setbacks
        ? 'Anexo 15 habilitado manualmente para teste técnico (não ativado automaticamente).'
        : 'Afastamentos manuais/hipotéticos aplicados em coordenadas métricas (EPSG:31984).',
  });

  // 2. TO
  constraintChecks.push({
    kind: 'to',
    label: 'Taxa de Ocupação (TO)',
    status:
      maxProjectionByToM2 === null
        ? 'unavailable'
        : rawFootprintExceedsTo
          ? 'exceeded'
          : Math.abs(estimatedFootprintAreaM2 - maxProjectionByToM2) <= maxProjectionByToM2 * 0.03
            ? 'limiting'
            : 'ok',
    limitValue:
      maxProjectionByToM2 !== null
        ? `${params.occupancyRatePct.value}% (${maxProjectionByToM2.toFixed(1)} m²)`
        : 'Indisponível',
    simulatedValue:
      terrainAreaM2 > 0
        ? rawFootprintExceedsTo
          ? `Bruto ${rawFootprintPct}% → Ajust. ${adjustedFootprintPct}% (${adjustedFootprintAreaM2.toFixed(1)} m²)`
          : `${rawFootprintPct}% (${estimatedFootprintAreaM2.toFixed(1)} m²)`
        : '0 m²',
    detail: rawFootprintExceedsTo
      ? 'Envelope bruto ultrapassa a TO. Implantação ajustada limitada a 100% do teto da TO (solução esquemática não única).'
      : 'Projeção dentro do limite simulado de TO.',
  });

  // 3. TP
  constraintChecks.push({
    kind: 'tp',
    label: 'Taxa de Permeabilidade (TP)',
    status:
      minPermeableByTpM2 === null
        ? 'unavailable'
        : rawFreeMeetsTpThreshold === false
          ? 'exceeded'
          : 'pending-validation',
    limitValue:
      minPermeableByTpM2 !== null
        ? `≥ ${params.permeabilityRatePct.value}% (${minPermeableByTpM2.toFixed(1)} m²)`
        : 'Indisponível',
    simulatedValue: `Livre bruto ${rawFreeAreaM2.toFixed(1)} m² (${rawFreeAreaPct}%) · Livre ajust. ${adjustedFreeUnbuiltAreaM2.toFixed(1)} m² (${adjustedFreeUnbuiltAreaPct}%)`,
    detail:
      rawFreeMeetsTpThreshold === false
        ? 'Área livre bruta insuficiente para a TP mínima. Além disso, área livre não equivale automaticamente a área permeável.'
        : 'Área livre comporta a TP numericamente, mas requer confirmação de solo/superfície permeável (não validada automaticamente).',
  });

  // 4. CA
  constraintChecks.push({
    kind: 'ca',
    label: 'Coeficiente de Aproveitamento (CA)',
    status:
      maxComputableAreaByCaM2 === null
        ? 'unavailable'
        : adjustedGrossFloorAreaM2 > maxComputableAreaByCaM2 + 0.1
          ? 'exceeded'
          : Math.abs(adjustedGrossFloorAreaM2 - maxComputableAreaByCaM2) <= maxComputableAreaByCaM2 * 0.05
            ? 'limiting'
            : 'ok',
    limitValue:
      maxComputableAreaByCaM2 !== null
        ? `CA ${params.caMax.value} (${maxComputableAreaByCaM2.toFixed(1)} m²)`
        : 'Indisponível',
    simulatedValue:
      maxComputableAreaByCaM2 !== null
        ? `Lajes ajust. ${adjustedGrossFloorAreaM2.toFixed(1)} m² (bruto ${rawGrossFloorAreaM2.toFixed(1)} m²)`
        : `Não validada (lajes teóricas: ${adjustedGrossFloorAreaM2.toFixed(1)} m² / bruto ${rawGrossFloorAreaM2.toFixed(1)} m²)`,
    detail:
      maxComputableAreaByCaM2 !== null && adjustedGrossFloorAreaM2 > maxComputableAreaByCaM2
        ? 'A soma teórica das lajes extrapolaria a área computável permitida pelo CA.'
        : maxComputableAreaByCaM2 === null
          ? 'CA indisponível — nenhuma área computável legal foi atribuída (soma de lajes ≠ área computável validada).'
          : 'Área estimada compatível com o CA simulado.',
  });

  // 5. Gabarito / altura
  const maxGab = params.maxGabaritoHeightM.value;
  constraintChecks.push({
    kind: 'height-gabarito',
    label: 'Altura / Gabarito',
    status:
      maxGab === null || !Number.isFinite(maxGab)
        ? 'pending-validation'
        : simulatedHeightM > maxGab + 0.01
          ? 'exceeded'
          : Math.abs(simulatedHeightM - maxGab) <= 0.1
            ? 'limiting'
            : 'ok',
    limitValue: maxGab !== null ? `≤ ${maxGab.toFixed(1)} m` : 'Pendente (Anexo 2)',
    simulatedValue: `${simulatedHeightM.toFixed(1)} m`,
    detail:
      maxGab !== null && simulatedHeightM > maxGab
        ? 'Altura simulada excede o gabarito máximo configurado.'
        : 'Altura controlada manualmente para simulação técnica.',
  });

  // 6. Multizona
  constraintChecks.push({
    kind: 'multi-zone',
    label: 'Restrição Multizona',
    status: lot.hasMultipleZones ? 'pending-validation' : 'ok',
    limitValue: lot.hasMultipleZones ? `${lot.zonePortions.length} zonas` : 'Zona única',
    simulatedValue: params.separateMultiZoneEnvelopes ? 'Envelopes separados' : 'Envelope único',
    detail: lot.hasMultipleZones
      ? 'Lote atravessa múltiplas zonas; proibida transferência automática de potencial entre porções.'
      : 'Lote integralmente contido em uma única porção de zoneamento.',
  });

  // Identifica o parâmetro limitante predominante
  let limitingConstraint: EnvelopeLimitingConstraintKind = 'none';
  const exceededPriority: EnvelopeLimitingConstraintKind[] = [
    'setbacks',
    'ca',
    'to',
    'tp',
    'height-gabarito',
  ];
  for (const kind of exceededPriority) {
    if (constraintChecks.some((c) => c.kind === kind && c.status === 'exceeded')) {
      limitingConstraint = kind;
      break;
    }
  }
  if (limitingConstraint === 'none') {
    for (const kind of exceededPriority) {
      if (constraintChecks.some((c) => c.kind === kind && c.status === 'limiting')) {
        limitingConstraint = kind;
        break;
      }
    }
  }
  if (limitingConstraint === 'none' && lot.hasMultipleZones) {
    limitingConstraint = 'multi-zone';
  }
  const limitingCheck = constraintChecks.find((c) => c.kind === limitingConstraint);
  const limitingConstraintLabel = limitingCheck
    ? limitingCheck.label
    : 'Nenhum limite excedido na simulação';

  // GeoJSON de arestas do lote (para visualização e identificação de frente/esquina)
  const edgeFeatures: Feature<LineString>[] = edges.map((edge) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: [edge.startWgs84, edge.endWgs84],
    },
    properties: {
      _env_kind: 'lot-edge',
      _env_edge_index: edge.index,
      _env_edge_label: `Aresta #${edge.index + 1} (${edge.lengthM.toFixed(1)} m · ${edge.cardinalLabel})`,
      _env_is_front: edge.isSelectedFront,
    },
  }));

  return {
    lotId: lot.lotId,
    cadastralCode: lot.cadastralCode,
    crsProjected: 'EPSG:31984',
    crsDisplay: 'EPSG:4326',
    originUtm: proj.originUtm,
    originWgs84: proj.originWgs84,
    labelDisclaimer: ENVELOPE_DISCLAIMER,
    normativeValidationStatus: 'not-validated',
    frontMode: params.frontMode,
    frontEdgeIndices: effectiveFrontIndices,
    edges,
    geometryDiagnostics,
    terrainAreaM2,
    estimatedFootprintAreaM2,
    rawFootprintPct,
    rawFreeAreaM2,
    rawFreeAreaPct,
    rawGrossFloorAreaM2,
    estimatedComputableAreaM2,
    computableAreaStatus,
    computableAreaNote,
    maxComputableAreaByCaM2,
    simulatedHeightM: roundNum(simulatedHeightM, 2),
    avgFloorHeightM: roundNum(avgFloorHeightM, 2),
    estimatedFloors,
    geometricEnvelopeVolumeM3,
    activeGeometryMode,
    adjustedEnvelope,
    permeabilityAudit,
    residualPotentialStatus: 'unavailable-no-validated-computable-area',
    residualPotentialM2: null,
    limitingConstraint,
    limitingConstraintLabel,
    constraintChecks,
    zoneResults,
    tiers: allTiers,
    setbacksExceedLot: anySetbacksExceedLot,
    pendingNormativeItems: Array.from(new Set(pendingNormativeItems)),
    warnings: Array.from(new Set(warnings)),
    mapGeoJson: {
      envelopes: {type: 'FeatureCollection', features: activeEnvelopeFeatures},
      rawSetbackEnvelopes: {type: 'FeatureCollection', features: rawEnvelopeFeatures},
      adjustedEnvelopes: {type: 'FeatureCollection', features: adjustedEnvelopeFeatures},
      lotBoundary: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: lot.geometry.geometry,
            properties: {
              _env_kind: 'lot-boundary',
              _env_lot_id: lot.lotId,
              _env_cadastral: lot.cadastralCode ?? lot.lotId,
            },
          },
        ],
      },
      zoneBoundaries: {type: 'FeatureCollection', features: zoneBoundaryFeatures},
      edges: {type: 'FeatureCollection', features: edgeFeatures},
    },
    computedAt: new Date().toISOString(),
  };
}

/**
 * Constrói um THREE.Group em metros reais (Y-up, sem InstancedMesh — compatível com GLTFExporter)
 * representando os envelopes edificáveis e seus trechos escalonados.
 */
export function buildEnvelopeThreeGroup(
  result: BuildableEnvelopeResult,
  options?: {opacity?: number; mode?: BuildableEnvelopeGeometryMode},
): THREE.Group {
  const mode = options?.mode ?? result.activeGeometryMode;
  const group = new THREE.Group();
  group.name = `geovix_envelope_${result.lotId}_${mode}`;
  group.userData = {
    crsProjected: result.crsProjected,
    crsDisplay: result.crsDisplay,
    originUtm: result.originUtm,
    originWgs84: result.originWgs84,
    lotId: result.lotId,
    cadastralCode: result.cadastralCode,
    disclaimer: ENVELOPE_DISCLAIMER,
    geometryMode: mode,
    uniquenessStatus: result.adjustedEnvelope.uniquenessStatus,
    rawFootprintAreaM2: result.estimatedFootprintAreaM2,
    adjustedFootprintAreaM2: result.adjustedEnvelope.adjustedFootprintAreaM2,
    geometricEnvelopeVolumeM3: result.geometricEnvelopeVolumeM3,
    adjustedGeometricVolumeM3: result.adjustedEnvelope.adjustedGeometricVolumeM3,
    estimatedComputableAreaM2: result.estimatedComputableAreaM2,
    limitingConstraint: result.limitingConstraint,
  };

  const opacity = Math.min(1, Math.max(0.1, options?.opacity ?? 0.65));

  for (const tier of result.tiers) {
    const activeLocalRings =
      mode === 'adjusted-to-tp' &&
      tier.adjustedFootprintLocalMeters &&
      tier.adjustedFootprintLocalMeters.length > 0
        ? tier.adjustedFootprintLocalMeters
        : tier.footprintLocalMeters;
    const activeFootprintM2 =
      mode === 'adjusted-to-tp'
        ? (tier.adjustedFootprintAreaM2 ?? tier.footprintAreaM2)
        : tier.footprintAreaM2;
    const activeVolM3 =
      mode === 'adjusted-to-tp'
        ? (tier.adjustedGeometricVolumeM3 ?? tier.geometricVolumeM3)
        : tier.geometricVolumeM3;

    if (activeLocalRings.length === 0 || tier.tierHeightM <= 0) continue;
    const outer = activeLocalRings[0];
    if (!outer || outer.length < 3) continue;

    // Three.js Shape usa plano XY; após rotateX(-Math.PI/2), (x, y) -> (x, -y) no plano XZ.
    const shape = new THREE.Shape();
    outer.forEach(([east, north], idx) => {
      if (idx === 0) shape.moveTo(east, north);
      else shape.lineTo(east, north);
    });
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: tier.tierHeightM,
      bevelEnabled: false,
    });
    geom.rotateX(-Math.PI / 2);
    geom.translate(0, tier.heightFromM, 0);
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(tier.zoneColor),
      transparent: opacity < 0.99,
      opacity,
      roughness: 0.45,
      metalness: 0.05,
      depthWrite: opacity >= 0.95,
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = `envelope_${tier.zoneCode.replace(/\s+/g, '_')}_tier_${tier.tierIndex}_${mode}`;
    mesh.userData = {
      lotId: result.lotId,
      zoneCode: tier.zoneCode,
      tierIndex: tier.tierIndex,
      geometryMode: mode,
      heightFromM: tier.heightFromM,
      heightToM: tier.heightToM,
      footprintAreaM2: activeFootprintM2,
      rawFootprintAreaM2: tier.footprintAreaM2,
      geometricVolumeM3: activeVolM3,
      rawGeometricVolumeM3: tier.geometricVolumeM3,
      setbackSource: tier.setbackSource,
      validationStatus: tier.validationStatus,
    };
    group.add(mesh);
  }

  return group;
}

export function disposeEnvelopeGroup(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m?.dispose());
    }
  });
}

export async function exportEnvelopeGlb(
  result: BuildableEnvelopeResult,
  options?: {opacity?: number; mode?: BuildableEnvelopeGeometryMode},
): Promise<{blob: Blob; fileName: string; byteLength: number}> {
  const mode = options?.mode ?? result.activeGeometryMode;
  const group = buildEnvelopeThreeGroup(result, {...options, mode});
  const exporter = new GLTFExporter();
  try {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        group,
        (out) => {
          if (out instanceof ArrayBuffer) {
            resolve(out);
          } else {
            const str = JSON.stringify(out);
            const enc = new TextEncoder().encode(str);
            resolve(enc.buffer);
          }
        },
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
        {binary: true},
      );
    });
    const safeId = (result.cadastralCode || result.lotId).replace(/[^a-zA-Z0-9_-]+/g, '_');
    const fileName = `geovix_envelope_3d_${safeId}_${mode}.glb`;
    return {
      blob: new Blob([buffer], {type: 'model/gltf-binary'}),
      fileName,
      byteLength: buffer.byteLength,
    };
  } finally {
    disposeEnvelopeGroup(group);
  }
}

export function buildEnvelopeJsonExportPayload(
  result: BuildableEnvelopeResult,
  params: BuildableEnvelopeParams,
  scenarios?: BuildableEnvelopeScenario[],
) {
  return {
    exportedAt: new Date().toISOString(),
    schemaVersion: 'geovix-envelope-3d-v2',
    disclaimer: ENVELOPE_DISCLAIMER,
    normativeValidationStatus: 'not-validated',
    activeGeometryMode: result.activeGeometryMode,
    crs: {
      projected: result.crsProjected,
      display: result.crsDisplay,
      originUtm: result.originUtm,
      originWgs84: result.originWgs84,
    },
    lot: {
      lotId: result.lotId,
      cadastralCode: result.cadastralCode,
      terrainAreaM2: result.terrainAreaM2,
      geometryDiagnostics: result.geometryDiagnostics,
    },
    parameters: params,
    beforeConstraints: {
      label: 'Envelope geométrico bruto após afastamentos (antes de TO/TP/CA)',
      footprintAreaM2: result.estimatedFootprintAreaM2,
      footprintPct: result.rawFootprintPct,
      freeAreaM2: result.rawFreeAreaM2,
      freeAreaPct: result.rawFreeAreaPct,
      grossFloorAreaSumM2: result.rawGrossFloorAreaM2,
      geometricVolumeM3: result.geometricEnvelopeVolumeM3,
    },
    afterConstraints: {
      label: 'Implantação esquemática compatível com TO/TP',
      ...result.adjustedEnvelope,
    },
    permeabilityAudit: result.permeabilityAudit,
    computableAreaAudit: {
      status: result.computableAreaStatus,
      estimatedComputableAreaM2: result.estimatedComputableAreaM2,
      maxComputableAreaByCaM2: result.maxComputableAreaByCaM2,
      rawGrossFloorAreaSumM2: result.rawGrossFloorAreaM2,
      adjustedGrossFloorAreaSumM2: result.adjustedEnvelope.adjustedGrossFloorAreaM2,
      note: result.computableAreaNote,
    },
    indicators: {
      terrainAreaM2: result.terrainAreaM2,
      estimatedFootprintAreaM2: result.estimatedFootprintAreaM2,
      adjustedFootprintAreaM2: result.adjustedEnvelope.adjustedFootprintAreaM2,
      estimatedComputableAreaM2: result.estimatedComputableAreaM2,
      maxComputableAreaByCaM2: result.maxComputableAreaByCaM2,
      simulatedHeightM: result.simulatedHeightM,
      avgFloorHeightM: result.avgFloorHeightM,
      estimatedFloors: result.estimatedFloors,
      geometricEnvelopeVolumeM3: result.geometricEnvelopeVolumeM3,
      adjustedGeometricVolumeM3: result.adjustedEnvelope.adjustedGeometricVolumeM3,
      unitClarification:
        'geometricEnvelopeVolumeM3 (m³) NÃO equivale a estimatedComputableAreaM2 (m²).',
      residualPotentialM2: null,
      residualPotentialStatus: result.residualPotentialStatus,
      limitingConstraint: result.limitingConstraint,
      limitingConstraintLabel: result.limitingConstraintLabel,
    },
    constraintChecks: result.constraintChecks,
    zoneResults: result.zoneResults,
    pendingNormativeItems: result.pendingNormativeItems,
    warnings: result.warnings,
    scenariosSummary: (scenarios ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      lotId: s.lotId,
      activeGeometryMode: s.result.activeGeometryMode,
      simulatedHeightM: s.result.simulatedHeightM,
      rawFootprintAreaM2: s.result.estimatedFootprintAreaM2,
      adjustedFootprintAreaM2: s.result.adjustedEnvelope.adjustedFootprintAreaM2,
      estimatedComputableAreaM2: s.result.estimatedComputableAreaM2,
      rawGeometricVolumeM3: s.result.geometricEnvelopeVolumeM3,
      adjustedGeometricVolumeM3: s.result.adjustedEnvelope.adjustedGeometricVolumeM3,
      limitingConstraint: s.result.limitingConstraintLabel,
    })),
  };
}

export function buildEnvelopeCsvExportText(
  result: BuildableEnvelopeResult,
  scenarios?: BuildableEnvelopeScenario[],
): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const header = [
    'tipo',
    'cenario',
    'lote_id',
    'inscricao',
    'zona',
    'crs_projetado',
    'modo_geometria_ativa',
    'area_terreno_m2',
    'projecao_bruta_afast_m2',
    'projecao_bruta_pct',
    'area_livre_bruta_m2',
    'projecao_ajustada_to_tp_m2',
    'projecao_ajustada_pct',
    'area_livre_ajustada_m2',
    'tp_minima_exigida_m2',
    'area_permeavel_confirmada',
    'soma_lajes_bruta_m2',
    'soma_lajes_ajustada_m2',
    'area_computavel_estimada_m2',
    'potencial_max_ca_m2',
    'altura_simulada_m',
    'pavimentos_estimados',
    'volume_bruto_m3',
    'volume_ajustado_m3',
    'unicidade_implantacao',
    'limitante',
    'status_validacao',
    'aviso',
  ].join(';');

  const toRow = (tipo: string, nome: string, r: BuildableEnvelopeResult) =>
    [
      tipo,
      nome,
      r.lotId,
      r.cadastralCode ?? '',
      r.zoneResults.map((z) => z.zoneCode).join(' / '),
      r.crsProjected,
      r.activeGeometryMode,
      r.terrainAreaM2,
      r.estimatedFootprintAreaM2,
      r.rawFootprintPct,
      r.rawFreeAreaM2,
      r.adjustedEnvelope.adjustedFootprintAreaM2,
      r.adjustedEnvelope.adjustedFootprintPct,
      r.adjustedEnvelope.adjustedFreeUnbuiltAreaM2,
      r.permeabilityAudit.minPermeableAreaByTpM2 ?? '',
      'nao_validada',
      r.rawGrossFloorAreaM2,
      r.adjustedEnvelope.adjustedGrossFloorAreaM2,
      r.estimatedComputableAreaM2 ?? '',
      r.maxComputableAreaByCaM2 ?? '',
      r.simulatedHeightM,
      r.estimatedFloors,
      r.geometricEnvelopeVolumeM3,
      r.adjustedEnvelope.adjustedGeometricVolumeM3,
      r.adjustedEnvelope.uniquenessStatus,
      r.limitingConstraintLabel,
      r.normativeValidationStatus,
      ENVELOPE_DISCLAIMER,
    ]
      .map(esc)
      .join(';');

  const rows: string[] = [header, toRow('ativo', 'Simulação atual', result)];
  for (const sc of scenarios ?? []) {
    rows.push(toRow('cenario_salvo', sc.name, sc.result));
  }
  return rows.join('\n');
}

export function createEnvelopeScenario(
  name: string,
  params: BuildableEnvelopeParams,
  result: BuildableEnvelopeResult,
): BuildableEnvelopeScenario {
  return {
    id: `env-sc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || `Envelope ${result.simulatedHeightM} m`,
    createdAt: new Date().toISOString(),
    lotId: result.lotId,
    cadastralCode: result.cadastralCode,
    params: JSON.parse(JSON.stringify(params)) as BuildableEnvelopeParams,
    result,
  };
}
