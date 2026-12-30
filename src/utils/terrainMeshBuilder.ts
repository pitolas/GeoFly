import * as turf from '@turf/turf';
import * as THREE from 'three';
import type {Feature, MultiPolygon, Polygon, Position} from 'geojson';
import type {
  DemSourceConfig,
  SolarTerrainSurfaceMode,
  Terrain3DSettings,
  TerrainClippedTriangle,
  TerrainMeshGridData,
} from '../types/geoarch';
import {
  queryBatchElevationsDem,
  resolveActiveDemSource,
  type BatchDemProgress,
  type DemQueryOptions,
} from '../services/elevationDem';
import type {LocalMetricFrame, LocalMetricPoint} from './explodedCoordinates';

function pointInRing2D(x: number, z: number, ring: LocalMetricPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x;
    const zi = ring[i].z;
    const xj = ring[j].x;
    const zj = ring[j].z;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isLocalPointInStudyArea(
  x: number,
  z: number,
  studyPolygonsLocal: LocalMetricPoint[][][],
): boolean {
  for (const poly of studyPolygonsLocal) {
    if (poly.length === 0) continue;
    if (!pointInRing2D(x, z, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h += 1) {
      if (pointInRing2D(x, z, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function segmentsIntersect2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const ccw = (p1x: number, p1z: number, p2x: number, p2z: number, p3x: number, p3z: number) =>
    (p3z - p1z) * (p2x - p1x) > (p2z - p1z) * (p3x - p1x);
  return (
    ccw(ax, az, cx, cz, dx, dz) !== ccw(bx, bz, cx, cz, dx, dz) &&
    ccw(ax, az, bx, bz, cx, cz) !== ccw(ax, az, bx, bz, dx, dz)
  );
}

function triangleIntersectsAnyStudyEdge(
  p0: LocalMetricPoint,
  p1: LocalMetricPoint,
  p2: LocalMetricPoint,
  studyPolygonsLocal: LocalMetricPoint[][][],
): boolean {
  const minTx = Math.min(p0.x, p1.x, p2.x);
  const maxTx = Math.max(p0.x, p1.x, p2.x);
  const minTz = Math.min(p0.z, p1.z, p2.z);
  const maxTz = Math.max(p0.z, p1.z, p2.z);

  const triEdges: Array<[LocalMetricPoint, LocalMetricPoint]> = [
    [p0, p1],
    [p1, p2],
    [p2, p0],
  ];

  for (const poly of studyPolygonsLocal) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if (
          Math.max(a.x, b.x) < minTx ||
          Math.min(a.x, b.x) > maxTx ||
          Math.max(a.z, b.z) < minTz ||
          Math.min(a.z, b.z) > maxTz
        ) {
          continue;
        }
        for (const [ta, tb] of triEdges) {
          if (segmentsIntersect2D(ta.x, ta.z, tb.x, tb.z, a.x, a.z, b.x, b.z)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function pushOrientedTriangle(
  outTriangles: TerrainClippedTriangle[],
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  e0: number,
  e1: number,
  e2: number,
): void {
  if (
    !Number.isFinite(p0[0]) ||
    !Number.isFinite(p0[1]) ||
    !Number.isFinite(p1[0]) ||
    !Number.isFinite(p1[1]) ||
    !Number.isFinite(p2[0]) ||
    !Number.isFinite(p2[1]) ||
    !Number.isFinite(e0) ||
    !Number.isFinite(e1) ||
    !Number.isFinite(e2)
  ) {
    return;
  }

  // Em Three.js (+X Leste, +Y Cima, +Z Sul), normal.y = -crossXZ.
  // Exigimos crossXZ < 0 para garantir 100% das normais apontando para +Y.
  const crossXZ =
    (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
  if (Math.abs(crossXZ) < 1e-3) {
    // Descarta triângulo degenerado/sliver com área < 0,0005 m²
    return;
  }

  if (crossXZ > 0) {
    outTriangles.push({p0, p1: p2, p2: p1, e0, e1: e2, e2: e1});
  } else {
    outTriangles.push({p0, p1, p2, e0, e1, e2});
  }
}

function triangulateClippedLocalRings(
  rings: LocalMetricPoint[][],
  sampleElevAt: (x: number, z: number) => number | null,
  studyPolygonsLocal: LocalMetricPoint[][][],
  outTriangles: TerrainClippedTriangle[],
): void {
  if (rings.length === 0 || rings[0].length < 3) return;
  const toVec2List = (ring: LocalMetricPoint[]): THREE.Vector2[] => {
    const arr: THREE.Vector2[] = [];
    for (const pt of ring) {
      const v = new THREE.Vector2(pt.x, -pt.z);
      if (arr.length === 0 || arr[arr.length - 1].distanceToSquared(v) > 1e-6) {
        arr.push(v);
      }
    }
    if (arr.length >= 2 && arr[0].distanceToSquared(arr[arr.length - 1]) < 1e-6) {
      arr.pop();
    }
    return arr;
  };

  const contour = toVec2List(rings[0]);
  if (contour.length < 3 || Math.abs(THREE.ShapeUtils.area(contour)) < 1e-3) return;
  if (THREE.ShapeUtils.isClockWise(contour)) {
    contour.reverse();
  }

  const holes: THREE.Vector2[][] = [];
  for (let h = 1; h < rings.length; h += 1) {
    const hole = toVec2List(rings[h]);
    if (hole.length >= 3 && Math.abs(THREE.ShapeUtils.area(hole)) >= 1e-3) {
      if (!THREE.ShapeUtils.isClockWise(hole)) {
        hole.reverse();
      }
      holes.push(hole);
    }
  }

  const flatVerts: THREE.Vector2[] = [...contour, ...holes.flat()];
  const faces = THREE.ShapeUtils.triangulateShape(contour, holes);

  for (const [ia, ib, ic] of faces) {
    const va = flatVerts[ia];
    const vb = flatVerts[ib];
    const vc = flatVerts[ic];
    if (!va || !vb || !vc) continue;

    const p0: [number, number] = [va.x, -va.y];
    const p1: [number, number] = [vb.x, -vb.y];
    const p2: [number, number] = [vc.x, -vc.y];

    const cx = (p0[0] + p1[0] + p2[0]) / 3;
    const cz = (p0[1] + p1[1] + p2[1]) / 3;
    if (!isLocalPointInStudyArea(cx, cz, studyPolygonsLocal)) continue;

    const e0 = sampleElevAt(p0[0], p0[1]);
    const e1 = sampleElevAt(p1[0], p1[1]);
    const e2 = sampleElevAt(p2[0], p2[1]);
    if (e0 === null || e1 === null || e2 === null) continue;

    pushOrientedTriangle(outTriangles, p0, p1, p2, e0, e1, e2);
  }
}

function getStudyPolygonFeature(
  studyFeature: Feature<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon> {
  return studyFeature;
}

/**
 * Fórmula única e auditável de altura renderizada do terreno:
 * Y_render = (altitudeReal - cotaReferencia) * exageroVertical + deslocamentoDisco
 */
export function computeTerrainVertexRenderedY(
  realElevationMeters: number,
  referenceElevationMeters: number,
  exaggeration = 1,
  terrainDiscOffsetY = 0,
): number {
  const safeExag = Math.max(1, Math.min(5, Number.isFinite(exaggeration) ? exaggeration : 1));
  const safeOff = Number.isFinite(terrainDiscOffsetY) ? terrainDiscOffsetY : 0;
  return (realElevationMeters - referenceElevationMeters) * safeExag + safeOff;
}

/**
 * Calcula a posição vertical (Y em metros virtuais) do grupo TERRENO REAL na cena 3D.
 * Transformação estritamente visual que não altera altitudes reais nem coordenadas X/Z.
 */
export function computeTerrainTargetY(params: {
  terrainVisualHeightM: number;
  isExploded: boolean;
  globalSeparation: number;
  explodedTerrainOffsetY: number;
  alignLayersToTerrain?: boolean;
  isolateTerrainOnly?: boolean;
}): number {
  const {
    terrainVisualHeightM,
    isExploded,
    globalSeparation,
    explodedTerrainOffsetY,
    alignLayersToTerrain = false,
    isolateTerrainOnly = false,
  } = params;
  const safeOff = Number.isFinite(explodedTerrainOffsetY) ? explodedTerrainOffsetY : 0;
  if (alignLayersToTerrain || isolateTerrainOnly) {
    return safeOff;
  }
  const minGapBelowDisc0 = isExploded ? Math.max(24, globalSeparation * 0.85) : 4;
  return -(Math.max(0, terrainVisualHeightM) + minGapBelowDisc0) + safeOff;
}

/**
 * Amostra a altitude real (em metros) em qualquer ponto (x, z) do frame métrico local
 * usando a grade DEM regular armazenada em TerrainMeshGridData.
 */
export function sampleElevationFromTerrainMeshGrid(
  meshData: TerrainMeshGridData | null | undefined,
  x: number,
  z: number,
): number | null {
  if (!meshData) return null;
  const {gridElevations, bboxMeters, cols, rows} = meshData;
  if (gridElevations && bboxMeters && cols > 0 && rows > 0) {
    const cellWidth = Math.max(1e-6, bboxMeters.width / cols);
    const cellDepth = Math.max(1e-6, bboxMeters.depth / rows);
    const fx = Math.max(0, Math.min(cols, (x - bboxMeters.minX) / cellWidth));
    const fz = Math.max(0, Math.min(rows, (z - bboxMeters.minZ) / cellDepth));
    const c0 = Math.min(cols - 1, Math.floor(fx));
    const r0 = Math.min(rows - 1, Math.floor(fz));
    const c1 = c0 + 1;
    const r1 = r0 + 1;
    const tx = Math.max(0, Math.min(1, fx - c0));
    const tz = Math.max(0, Math.min(1, fz - r0));

    const stride = cols + 1;
    const weighted: Array<[number | null | undefined, number]> = [
      [gridElevations[r0 * stride + c0], (1 - tx) * (1 - tz)],
      [gridElevations[r0 * stride + c1], tx * (1 - tz)],
      [gridElevations[r1 * stride + c0], (1 - tx) * tz],
      [gridElevations[r1 * stride + c1], tx * tz],
    ];
    let num = 0;
    let den = 0;
    let sum = 0;
    let cnt = 0;
    for (const [val, w] of weighted) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        num += val * w;
        den += w;
        sum += val;
        cnt += 1;
      }
    }
    if (cnt > 0) {
      return den > 1e-6 ? num / den : sum / cnt;
    }
  }
  return meshData.referenceElevationMeters ?? meshData.minElevationMeters ?? null;
}

function barycentricTriangleElevation(
  x: number,
  z: number,
  pA: LocalMetricPoint,
  pB: LocalMetricPoint,
  pC: LocalMetricPoint,
  eA: number,
  eB: number,
  eC: number,
): number | null {
  const denom = (pB.z - pC.z) * (pA.x - pC.x) + (pC.x - pB.x) * (pA.z - pC.z);
  if (Math.abs(denom) < 1e-8) return null;
  let wA = ((pB.z - pC.z) * (x - pC.x) + (pC.x - pB.x) * (z - pC.z)) / denom;
  let wB = ((pC.z - pA.z) * (x - pC.x) + (pA.x - pC.x) * (z - pC.z)) / denom;
  let wC = 1 - wA - wB;
  if (wA < -0.05 || wB < -0.05 || wC < -0.05) {
    return null;
  }
  wA = Math.max(0, wA);
  wB = Math.max(0, wB);
  wC = Math.max(0, wC);
  const wSum = wA + wB + wC;
  if (wSum <= 1e-8) return null;
  return (wA * eA + wB * eB + wC * eC) / wSum;
}

export async function sampleRealTerrainMeshForStudyArea(params: {
  frame: LocalMetricFrame;
  studyAreaFeature: Feature<Polygon | MultiPolygon>;
  terrainSettings?: Partial<Terrain3DSettings>;
  gridSegments?: number;
  demOptions?: DemQueryOptions;
  onProgress?: (progress: BatchDemProgress) => void;
}): Promise<TerrainMeshGridData> {
  const {
    frame,
    studyAreaFeature,
    terrainSettings,
    gridSegments = 30,
    demOptions = {},
    onProgress,
  } = params;

  const source: DemSourceConfig =
    (demOptions.explicitSource !== undefined
      ? demOptions.explicitSource
      : resolveActiveDemSource(terrainSettings)) ?? {
      id: 'none',
      name: 'Nenhuma fonte altimétrica ativa',
      origin: 'none',
      modelKind: 'DEM',
      encoding: 'terrarium',
      tileUrlTemplate: '',
      tileSize: 256,
      minZoom: 0,
      maxZoom: 14,
      nominalResolutionMeters: 30,
      verticalDatum: 'Indisponível',
      attribution: 'Sem fonte altimétrica',
      limitations: 'Nenhuma fonte DEM ativa.',
      enabled: false,
    };

  if (source.origin === 'none' || !source.enabled) {
    return {
      cols: 0,
      rows: 0,
      minElevationMeters: null,
      maxElevationMeters: null,
      referenceElevationMeters: null,
      gridElevations: [],
      bboxMeters: {...frame.bboxMeters},
      originUtm: {...frame.originUtm},
      validSampleCount: 0,
      totalGridCount: 0,
      status: 'unavailable',
      source,
      effectiveResolutionMeters: null,
      errorMessage: 'Nenhuma fonte altimétrica ativa para gerar o terreno real.',
      triangles: [],
    };
  }

  const {minX, maxX, minZ, maxZ, width, depth} = frame.bboxMeters;
  const maxDim = Math.max(width, depth, 1);
  const clampedCap = Math.max(10, Math.min(64, Math.round(gridSegments)));
  const cols = Math.max(8, Math.round((width / maxDim) * clampedCap));
  const rows = Math.max(8, Math.round((depth / maxDim) * clampedCap));

  const gridLngLat: Array<[number, number]> = [];
  const gridLocal: LocalMetricPoint[] = [];
  const gridInside: boolean[] = [];

  for (let r = 0; r <= rows; r += 1) {
    const z = minZ + (r / rows) * depth;
    for (let c = 0; c <= cols; c += 1) {
      const x = minX + (c / cols) * width;
      gridLocal.push({x, z});
      gridLngLat.push(frame.localToWgs84(x, z));
      gridInside.push(isLocalPointInStudyArea(x, z, frame.studyPolygonsLocal));
    }
  }

  const batch = await queryBatchElevationsDem(gridLngLat, {
    ...demOptions,
    terrainSettings,
    explicitSource: source,
    preserveSubmeterForInterpolation: true,
    onProgress,
  });

  if (batch.validCount === 0) {
    return {
      cols,
      rows,
      minElevationMeters: null,
      maxElevationMeters: null,
      referenceElevationMeters: null,
      gridElevations: batch.elevations,
      bboxMeters: {...frame.bboxMeters},
      originUtm: {...frame.originUtm},
      validSampleCount: 0,
      totalGridCount: gridLocal.length,
      status: 'unavailable',
      source,
      effectiveResolutionMeters: batch.effectiveResolutionMeters,
      errorMessage:
        batch.errorMessage ??
        'Terreno 3D real indisponível: não foi possível carregar dados altimétricos do DEM.',
      triangles: [],
    };
  }

  const cellWidth = width / cols;
  const cellDepth = depth / rows;

  const bilinearElevation = (x: number, z: number): number | null => {
    const fx = Math.max(0, Math.min(cols, (x - minX) / Math.max(1e-6, cellWidth)));
    const fz = Math.max(0, Math.min(rows, (z - minZ) / Math.max(1e-6, cellDepth)));
    const c0 = Math.min(cols - 1, Math.floor(fx));
    const r0 = Math.min(rows - 1, Math.floor(fz));
    const c1 = c0 + 1;
    const r1 = r0 + 1;
    const tx = Math.max(0, Math.min(1, fx - c0));
    const tz = Math.max(0, Math.min(1, fz - r0));

    const e00 = batch.elevations[r0 * (cols + 1) + c0];
    const e10 = batch.elevations[r0 * (cols + 1) + c1];
    const e01 = batch.elevations[r1 * (cols + 1) + c0];
    const e11 = batch.elevations[r1 * (cols + 1) + c1];

    const weightedCorners: Array<[number | null, number]> = [
      [e00, (1 - tx) * (1 - tz)],
      [e10, tx * (1 - tz)],
      [e01, (1 - tx) * tz],
      [e11, tx * tz],
    ];

    let num = 0;
    let den = 0;
    let validSum = 0;
    let validCnt = 0;
    for (const [val, w] of weightedCorners) {
      if (val !== null && Number.isFinite(val)) {
        num += val * w;
        den += w;
        validSum += val;
        validCnt += 1;
      }
    }
    if (validCnt === 0) return null;
    if (den > 1e-6) return num / den;
    return validSum / validCnt;
  };

  const triangles: TerrainClippedTriangle[] = [];
  const studyTarget = getStudyPolygonFeature(studyAreaFeature);

  const emitOrClipTriangle = (idxA: number, idxB: number, idxC: number) => {
    const eA = batch.elevations[idxA];
    const eB = batch.elevations[idxB];
    const eC = batch.elevations[idxC];
    if (
      eA === null ||
      eB === null ||
      eC === null ||
      !Number.isFinite(eA) ||
      !Number.isFinite(eB) ||
      !Number.isFinite(eC)
    ) {
      return;
    }

    const pA = gridLocal[idxA];
    const pB = gridLocal[idxB];
    const pC = gridLocal[idxC];
    const inA = gridInside[idxA];
    const inB = gridInside[idxB];
    const inC = gridInside[idxC];

    if (
      inA &&
      inB &&
      inC &&
      !triangleIntersectsAnyStudyEdge(pA, pB, pC, frame.studyPolygonsLocal)
    ) {
      pushOrientedTriangle(triangles, [pA.x, pA.z], [pB.x, pB.z], [pC.x, pC.z], eA, eB, eC);
      return;
    }

    const crossesBoundary =
      inA ||
      inB ||
      inC ||
      triangleIntersectsAnyStudyEdge(pA, pB, pC, frame.studyPolygonsLocal);

    if (!crossesBoundary) {
      return;
    }

    const triWgs = turf.polygon([
      [gridLngLat[idxA], gridLngLat[idxB], gridLngLat[idxC], gridLngLat[idxA]],
    ]);

    try {
      const clipped = turf.intersect(turf.featureCollection([triWgs, studyTarget]));
      if (!clipped) return;

      const polygons: Position[][][] =
        clipped.geometry.type === 'Polygon'
          ? [clipped.geometry.coordinates]
          : clipped.geometry.type === 'MultiPolygon'
            ? clipped.geometry.coordinates
            : [];

      const triElevAt = (x: number, z: number): number | null => {
        const bary = barycentricTriangleElevation(x, z, pA, pB, pC, eA, eB, eC);
        return bary !== null ? bary : bilinearElevation(x, z);
      };

      for (const polyCoords of polygons) {
        const localRings: LocalMetricPoint[][] = polyCoords.map((ring) =>
          ring.map(([lng, lat]) => frame.wgs84ToLocal(lng, lat)),
        );
        triangulateClippedLocalRings(
          localRings,
          triElevAt,
          frame.studyPolygonsLocal,
          triangles,
        );
      }
    } catch {
      // Caso degenerado geométrico pontual no recorte: ignora sem inventar faces externas
    }
  };

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i00 = r * (cols + 1) + c;
      const i10 = i00 + 1;
      const i01 = (r + 1) * (cols + 1) + c;
      const i11 = i01 + 1;
      // Winding orientado para normal apontar exclusivamente para +Y (cima)
      emitOrClipTriangle(i00, i11, i10);
      emitOrClipTriangle(i00, i01, i11);
    }
  }

  let minElev: number | null = null;
  let maxElev: number | null = null;
  for (const t of triangles) {
    for (const e of [t.e0, t.e1, t.e2]) {
      if (minElev === null || e < minElev) minElev = e;
      if (maxElev === null || e > maxElev) maxElev = e;
    }
  }

  const validSampleCount = triangles.length > 0 ? batch.validCount : 0;
  const status: TerrainMeshGridData['status'] =
    triangles.length === 0
      ? 'unavailable'
      : batch.failedTiles > 0
        ? 'partial'
        : 'ok';

  return {
    cols,
    rows,
    minElevationMeters: minElev !== null ? Math.round(minElev * 10) / 10 : null,
    maxElevationMeters: maxElev !== null ? Math.round(maxElev * 10) / 10 : null,
    referenceElevationMeters: minElev,
    gridElevations: batch.elevations,
    bboxMeters: {...frame.bboxMeters},
    originUtm: {...frame.originUtm},
    validSampleCount,
    totalGridCount: gridLocal.length,
    status,
    source,
    effectiveResolutionMeters: batch.effectiveResolutionMeters,
    errorMessage:
      triangles.length === 0
        ? batch.errorMessage ?? 'Nenhuma elevação DEM válida dentro da Área de Estudo.'
        : batch.errorMessage,
    triangles,
  };
}

function getHypsometricColor(t: number, out: THREE.Color): THREE.Color {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.35) {
    const k = clamped / 0.35;
    out.setRGB(
      THREE.MathUtils.lerp(0.45, 0.72, k),
      THREE.MathUtils.lerp(0.62, 0.77, k),
      THREE.MathUtils.lerp(0.47, 0.55, k),
    );
  } else if (clamped < 0.7) {
    const k = (clamped - 0.35) / 0.35;
    out.setRGB(
      THREE.MathUtils.lerp(0.72, 0.79, k),
      THREE.MathUtils.lerp(0.77, 0.61, k),
      THREE.MathUtils.lerp(0.55, 0.42, k),
    );
  } else {
    const k = (clamped - 0.7) / 0.3;
    out.setRGB(
      THREE.MathUtils.lerp(0.79, 0.55, k),
      THREE.MathUtils.lerp(0.61, 0.32, k),
      THREE.MathUtils.lerp(0.42, 0.24, k),
    );
  }
  return out;
}

export interface TerrainSurfacePresentationOptions {
  surfaceMode?: SolarTerrainSurfaceMode;
  opacity?: number;
  showWireframe?: boolean;
}

export interface BuiltTerrain3DObject {
  group: THREE.Group;
  surfaceMesh: THREE.Mesh;
  wireOverlay: THREE.LineSegments;
  surfaceMaterial: THREE.MeshStandardMaterial;
  wireMaterial: THREE.LineBasicMaterial;
  referenceElevationMeters: number;
  visualHeightMeters: number;
  surfaceMode: SolarTerrainSurfaceMode;
  opacity: number;
  wireframeVisible: boolean;
}

export function applyTerrainSurfacePresentation(
  built: BuiltTerrain3DObject | null | undefined,
  options?: TerrainSurfacePresentationOptions,
): void {
  if (!built) return;
  const surfaceMode: SolarTerrainSurfaceMode = options?.surfaceMode ?? 'solid';
  const rawOpacity =
    typeof options?.opacity === 'number' && Number.isFinite(options.opacity)
      ? Math.max(0.15, Math.min(1, options.opacity))
      : 1;
  const isTransparentMode = surfaceMode === 'transparent';
  const effectiveOpacity = isTransparentMode ? rawOpacity : 1;
  const showWire =
    surfaceMode === 'solid-wireframe' || Boolean(options?.showWireframe);

  const mat = built.surfaceMaterial;
  mat.transparent = isTransparentMode && effectiveOpacity < 0.99;
  mat.opacity = effectiveOpacity;
  mat.depthWrite = !mat.transparent || effectiveOpacity >= 0.85;
  mat.side = isTransparentMode ? THREE.DoubleSide : THREE.FrontSide;
  mat.shadowSide = THREE.DoubleSide;
  mat.needsUpdate = true;

  built.wireOverlay.visible = showWire;
  built.wireMaterial.opacity = surfaceMode === 'solid-wireframe' ? 0.2 : 0.14;
  built.wireMaterial.needsUpdate = true;

  built.surfaceMesh.castShadow = true;
  built.surfaceMesh.receiveShadow = true;

  built.surfaceMode = surfaceMode;
  built.opacity = effectiveOpacity;
  built.wireframeVisible = showWire;
}

function smoothSharedVertexNormals(geometry: THREE.BufferGeometry): void {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  if (!posAttr || !normAttr) return;

  const accum = new Map<string, [number, number, number]>();
  for (let i = 0; i < posAttr.count; i += 1) {
    const key = `${posAttr.getX(i).toFixed(2)}_${posAttr.getZ(i).toFixed(2)}`;
    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);
    const cur = accum.get(key);
    if (cur) {
      cur[0] += nx;
      cur[1] += ny;
      cur[2] += nz;
    } else {
      accum.set(key, [nx, ny, nz]);
    }
  }

  for (let i = 0; i < posAttr.count; i += 1) {
    const key = `${posAttr.getX(i).toFixed(2)}_${posAttr.getZ(i).toFixed(2)}`;
    const sum = accum.get(key);
    if (!sum) continue;
    const len = Math.hypot(sum[0], sum[1], sum[2]);
    if (len > 1e-6) {
      normAttr.setXYZ(i, sum[0] / len, sum[1] / len, sum[2] / len);
    }
  }
  normAttr.needsUpdate = true;
}

/**
 * Constrói a malha 3D real no frame métrico mantendo:
 * - elevação real intacta (meshData.minElevationMeters..maxElevationMeters)
 * - cota de referência local consistente (meshData.referenceElevationMeters)
 * - exagero vertical aplicado apenas na coordenada Y visual: (elevM - refElevM) * exaggeration
 * - separação explodida aplicada separadamente em group.position.y pelo visualizador
 */
export function buildRealTerrainMeshObject(
  meshData: TerrainMeshGridData,
  exaggeration = 1.5,
  optionsOrOpacity?: number | TerrainSurfacePresentationOptions,
): BuiltTerrain3DObject | null {
  if (meshData.triangles.length === 0 || meshData.minElevationMeters === null) {
    return null;
  }

  const presentationOpts: TerrainSurfacePresentationOptions =
    typeof optionsOrOpacity === 'number'
      ? {
          surfaceMode: optionsOrOpacity < 0.99 ? 'transparent' : 'solid',
          opacity: optionsOrOpacity,
          showWireframe: false,
        }
      : {
          surfaceMode: optionsOrOpacity?.surfaceMode ?? 'solid',
          opacity: optionsOrOpacity?.opacity ?? 1,
          showWireframe: optionsOrOpacity?.showWireframe ?? false,
        };

  const safeExag = Math.max(1, Math.min(5, Number.isFinite(exaggeration) ? exaggeration : 1));
  let actualMin = Infinity;
  let actualMax = -Infinity;
  for (const tri of meshData.triangles) {
    for (const e of [tri.e0, tri.e1, tri.e2]) {
      if (e < actualMin) actualMin = e;
      if (e > actualMax) actualMax = e;
    }
  }
  const refElev =
    typeof meshData.referenceElevationMeters === 'number' &&
    Number.isFinite(meshData.referenceElevationMeters)
      ? meshData.referenceElevationMeters
      : Number.isFinite(actualMin)
        ? actualMin
        : meshData.minElevationMeters;
  const refMax = Number.isFinite(actualMax) ? actualMax : (meshData.maxElevationMeters ?? refElev);
  const elevSpan = Math.max(1, refMax - refElev);
  const visualHeightMeters = Math.max(0, (refMax - refElev) * safeExag);

  const triCount = meshData.triangles.length;
  const positions = new Float32Array(triCount * 9);
  const colors = new Float32Array(triCount * 9);
  const linePositions = new Float32Array(triCount * 18);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < triCount; i += 1) {
    const tri = meshData.triangles[i];
    const verts: Array<{pt: [number, number]; e: number}> = [
      {pt: tri.p0, e: tri.e0},
      {pt: tri.p1, e: tri.e1},
      {pt: tri.p2, e: tri.e2},
    ];

    const yVals = verts.map((v) => computeTerrainVertexRenderedY(v.e, refElev, safeExag, 0));

    for (let v = 0; v < 3; v += 1) {
      const pIdx = i * 9 + v * 3;
      positions[pIdx] = verts[v].pt[0];
      positions[pIdx + 1] = yVals[v];
      positions[pIdx + 2] = verts[v].pt[1];

      const t = (verts[v].e - refElev) / elevSpan;
      getHypsometricColor(t, tmpColor);
      colors[pIdx] = tmpColor.r;
      colors[pIdx + 1] = tmpColor.g;
      colors[pIdx + 2] = tmpColor.b;
    }

    // Arestas sutis opcionais para leitura topológica da triangulação
    const edges = [
      [0, 1],
      [1, 2],
      [2, 0],
    ];
    for (let e = 0; e < 3; e += 1) {
      const [a, b] = edges[e];
      const lIdx = i * 18 + e * 6;
      linePositions[lIdx] = verts[a].pt[0];
      linePositions[lIdx + 1] = yVals[a] + 0.08;
      linePositions[lIdx + 2] = verts[a].pt[1];
      linePositions[lIdx + 3] = verts[b].pt[0];
      linePositions[lIdx + 4] = yVals[b] + 0.08;
      linePositions[lIdx + 5] = verts[b].pt[1];
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  smoothSharedVertexNormals(geometry);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const surfaceMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
    transparent: false,
    opacity: 1,
    side: THREE.FrontSide,
    shadowSide: THREE.DoubleSide,
  });

  const surfaceMesh = new THREE.Mesh(geometry, surfaceMaterial);
  surfaceMesh.name = 'terrain-real-surface';
  surfaceMesh.castShadow = true;
  surfaceMesh.receiveShadow = true;
  surfaceMesh.userData = {
    isTerrainSurface: true,
    isDiscPlate: true,
  };

  const wireGeom = new THREE.BufferGeometry();
  wireGeom.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  wireGeom.computeBoundingSphere();

  const wireMaterial = new THREE.LineBasicMaterial({
    color: '#78350f',
    transparent: true,
    opacity: 0.14,
  });
  const wireOverlay = new THREE.LineSegments(wireGeom, wireMaterial);
  wireOverlay.name = 'terrain-real-wire';
  wireOverlay.visible = false;
  wireOverlay.userData = {isDiscPlate: true};

  const group = new THREE.Group();
  group.name = 'exploded-disc-slot-terrain';
  group.add(surfaceMesh, wireOverlay);

  const built: BuiltTerrain3DObject = {
    group,
    surfaceMesh,
    wireOverlay,
    surfaceMaterial,
    wireMaterial,
    referenceElevationMeters: refElev,
    visualHeightMeters,
    surfaceMode: 'solid',
    opacity: 1,
    wireframeVisible: false,
  };

  applyTerrainSurfacePresentation(built, presentationOpts);
  return built;
}

/**
 * Gera uma versão simplificada (passo 2x) da grade DEM para exportações 3D mais leves,
 * preservando a cota de referência original e os limites exatos da Área de Estudo.
 */
export function decimateTerrainMeshGrid(
  meshData: TerrainMeshGridData,
  frame: LocalMetricFrame,
  studyAreaFeature: Feature<Polygon | MultiPolygon>,
): TerrainMeshGridData {
  if (
    !meshData.gridElevations ||
    !meshData.bboxMeters ||
    meshData.cols < 8 ||
    meshData.rows < 8 ||
    meshData.triangles.length <= 800
  ) {
    return meshData;
  }

  const nextCols = Math.max(4, Math.floor(meshData.cols / 2));
  const nextRows = Math.max(4, Math.floor(meshData.rows / 2));
  const {minX, minZ, width, depth} = meshData.bboxMeters;

  const gridLocal: LocalMetricPoint[] = [];
  const gridLngLat: Array<[number, number]> = [];
  const gridInside: boolean[] = [];
  const gridElevations: (number | null)[] = [];

  for (let r = 0; r <= nextRows; r += 1) {
    const z = minZ + (r / nextRows) * depth;
    for (let c = 0; c <= nextCols; c += 1) {
      const x = minX + (c / nextCols) * width;
      gridLocal.push({x, z});
      gridLngLat.push(frame.localToWgs84(x, z));
      gridInside.push(isLocalPointInStudyArea(x, z, frame.studyPolygonsLocal));
      gridElevations.push(sampleElevationFromTerrainMeshGrid(meshData, x, z));
    }
  }

  const triangles: TerrainClippedTriangle[] = [];
  const sampleAt = (x: number, z: number) => sampleElevationFromTerrainMeshGrid(meshData, x, z);

  for (let r = 0; r < nextRows; r += 1) {
    for (let c = 0; c < nextCols; c += 1) {
      const i00 = r * (nextCols + 1) + c;
      const i10 = i00 + 1;
      const i01 = (r + 1) * (nextCols + 1) + c;
      const i11 = i01 + 1;

      for (const [idxA, idxB, idxC] of [
        [i00, i11, i10],
        [i00, i01, i11],
      ] as const) {
        const eA = gridElevations[idxA];
        const eB = gridElevations[idxB];
        const eC = gridElevations[idxC];
        if (eA === null || eB === null || eC === null) continue;
        const pA = gridLocal[idxA];
        const pB = gridLocal[idxB];
        const pC = gridLocal[idxC];
        const inA = gridInside[idxA];
        const inB = gridInside[idxB];
        const inC = gridInside[idxC];
        if (inA && inB && inC && !triangleIntersectsAnyStudyEdge(pA, pB, pC, frame.studyPolygonsLocal)) {
          pushOrientedTriangle(triangles, [pA.x, pA.z], [pB.x, pB.z], [pC.x, pC.z], eA, eB, eC);
          continue;
        }
        if (!(inA || inB || inC || triangleIntersectsAnyStudyEdge(pA, pB, pC, frame.studyPolygonsLocal))) {
          continue;
        }
        try {
          const triWgs = turf.polygon([[gridLngLat[idxA], gridLngLat[idxB], gridLngLat[idxC], gridLngLat[idxA]]]);
          const clipped = turf.intersect(turf.featureCollection([triWgs, studyAreaFeature]));
          if (!clipped) continue;
          const polys: Position[][][] =
            clipped.geometry.type === 'Polygon'
              ? [clipped.geometry.coordinates]
              : clipped.geometry.type === 'MultiPolygon'
                ? clipped.geometry.coordinates
                : [];
          for (const polyCoords of polys) {
            const localRings = polyCoords.map((ring) =>
              ring.map(([lng, lat]) => frame.wgs84ToLocal(lng, lat)),
            );
            triangulateClippedLocalRings(localRings, sampleAt, frame.studyPolygonsLocal, triangles);
          }
        } catch {
          // ignora recorte degenerado pontual
        }
      }
    }
  }

  if (triangles.length === 0) return meshData;
  return {
    ...meshData,
    cols: nextCols,
    rows: nextRows,
    gridElevations,
    triangles,
  };
}

/**
 * Cria guias verticais discretas ao longo do perímetro da Área de Estudo conectando a cota
 * de referência do terreno ao topo dos discos, evidenciando o alinhamento horizontal X/Z exato.
 */
export function buildTerrainAlignmentGuides(
  frame: LocalMetricFrame,
  meshData: TerrainMeshGridData,
  exaggeration: number,
  terrainTargetY: number,
  topDiscY: number,
): THREE.LineSegments | null {
  const outerRing = frame.studyPolygonsLocal[0]?.[0];
  if (!outerRing || outerRing.length < 3) return null;

  const refElev = meshData.referenceElevationMeters ?? meshData.minElevationMeters ?? 0;
  const guideCount = Math.min(8, outerRing.length);
  const positions: number[] = [];

  for (let i = 0; i < guideCount; i += 1) {
    const idx = Math.floor((i * outerRing.length) / guideCount) % outerRing.length;
    const pt = outerRing[idx];
    const elev = sampleElevationFromTerrainMeshGrid(meshData, pt.x, pt.z) ?? refElev;
    const bottomY = computeTerrainVertexRenderedY(elev, refElev, exaggeration, terrainTargetY);
    const upperY = Math.max(bottomY + 1, topDiscY);
    positions.push(pt.x, bottomY, pt.z, pt.x, upperY, pt.z);
  }

  if (positions.length < 6) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeBoundingSphere();

  const mat = new THREE.LineBasicMaterial({
    color: '#0284c7',
    transparent: true,
    opacity: 0.38,
  });
  const lines = new THREE.LineSegments(geom, mat);
  lines.name = 'terrain-alignment-guides';
  return lines;
}
