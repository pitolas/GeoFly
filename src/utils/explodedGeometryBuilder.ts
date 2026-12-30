import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  BuildingVolumetryMode,
  Exploded3DSettings,
  ExplodedDiscConfig,
  IdentifiedFeature3D,
} from '../types/geoarch';
import {
  resolveTreeAttributes,
  type AmenitySymbolKind,
  type DiscClippedDataset,
  type LocalLineData,
  type LocalMetricFrame,
  type LocalMetricPoint,
  type LocalPointData,
  type LocalPolygonData,
  type PickableFeatureMeta,
} from './explodedCoordinates';

export type TerrainDrapeFn = (x: number, z: number) => number;

export interface BuildDiscTerrainContext {
  referenceElevationM?: number | null;
  volumetryMode?: BuildingVolumetryMode;
}

export interface FacePickRange {
  startFace: number;
  endFace: number;
  pickMeta: PickableFeatureMeta;
}

export interface DiscMeshStats {
  renderedPolygons: number;
  renderedExtrudedBuildings: number;
  renderedFlatBuildings: number;
  renderedLines: number;
  renderedTrees: number;
  renderedAmenities: number;
  renderedCustomPoints: number;
}

export interface BuiltDiscObject {
  group: THREE.Group;
  highlightSlot: THREE.Group;
  stats: DiscMeshStats;
  /** Referência para materiais principais para atualização incremental de cor/opacidade sem reconstrução de geometria. */
  materials: {
    plateMaterial: THREE.MeshStandardMaterial;
    plateEdgeMaterial: THREE.LineBasicMaterial;
    featureFillMaterial: THREE.MeshStandardMaterial;
    featureLineMaterial: THREE.LineBasicMaterial;
    outlineGroup: THREE.Group;
    instancedColorMaterials: THREE.MeshStandardMaterial[];
  };
}

function normalizeForMerge(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!nonIdx.getAttribute('normal')) {
    nonIdx.computeVertexNormals();
  }
  // Remove UVs inconsistentes entre ExtrudeGeometry/ShapeGeometry/Primitives para garantir merge seguro
  if (nonIdx.getAttribute('uv')) {
    nonIdx.deleteAttribute('uv');
  }
  return nonIdx;
}

export function safeMergeBufferGeometries(
  geometries: THREE.BufferGeometry[],
): THREE.BufferGeometry | null {
  if (geometries.length === 0) return null;
  const normalized = geometries
    .filter((g) => {
      const pos = g.getAttribute('position');
      return Boolean(pos && pos.count >= 3);
    })
    .map(normalizeForMerge);

  if (normalized.length === 0) return null;
  if (normalized.length === 1) return normalized[0];

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (merged) {
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
  }
  return merged;
}

export function safeMergeLineGeometries(
  geometries: THREE.BufferGeometry[],
): THREE.BufferGeometry | null {
  if (geometries.length === 0) return null;
  const normalized = geometries
    .filter((g) => {
      const pos = g.getAttribute('position');
      return Boolean(pos && pos.count >= 2);
    })
    .map((g) => {
      const nonIdx = g.index ? g.toNonIndexed() : g.clone();
      if (nonIdx.getAttribute('normal')) nonIdx.deleteAttribute('normal');
      if (nonIdx.getAttribute('uv')) nonIdx.deleteAttribute('uv');
      return nonIdx;
    });

  if (normalized.length === 0) return null;
  if (normalized.length === 1) return normalized[0];

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (merged) {
    merged.computeBoundingSphere();
  }
  return merged;
}

function localRingToVector2(
  ring: LocalMetricPoint[],
  wantClockwise: boolean,
): THREE.Vector2[] | null {
  if (ring.length < 3) return null;
  const pts: THREE.Vector2[] = [];
  for (const p of ring) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    // Shape 2D usa (sx = x, sy = -z) para que rotateX(-PI/2) mapeie para (x, +extrudeY, z)
    const v = new THREE.Vector2(p.x, -p.z);
    if (pts.length === 0 || pts[pts.length - 1].distanceToSquared(v) > 1e-6) {
      pts.push(v);
    }
  }
  if (pts.length >= 2 && pts[0].distanceToSquared(pts[pts.length - 1]) < 1e-6) {
    pts.pop();
  }
  if (pts.length < 3) return null;

  const area = THREE.ShapeUtils.area(pts);
  if (Math.abs(area) < 0.01) return null;

  const isCw = THREE.ShapeUtils.isClockWise(pts);
  if (wantClockwise && !isCw) pts.reverse();
  if (!wantClockwise && isCw) pts.reverse();

  return pts;
}

export function localRingsToShape(rings: LocalMetricPoint[][]): THREE.Shape | null {
  if (rings.length === 0) return null;
  const outer = localRingToVector2(rings[0], false);
  if (!outer) return null;

  const shape = new THREE.Shape(outer);
  for (let i = 1; i < rings.length; i++) {
    const holePts = localRingToVector2(rings[i], true);
    if (holePts) {
      shape.holes.push(new THREE.Path(holePts));
    }
  }
  return shape;
}

function subdivideSegment(
  a: LocalMetricPoint,
  b: LocalMetricPoint,
  maxStepM = 14,
): LocalMetricPoint[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(len / maxStepM));
  const out: LocalMetricPoint[] = [a];
  for (let s = 1; s < steps; s += 1) {
    const t = s / steps;
    out.push({
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
    });
  }
  out.push(b);
  return out;
}

export function createPolygonBoundaryPositions(
  rings: LocalMetricPoint[][],
  yLevel: number,
  terrainDrape?: TerrainDrapeFn,
): number[] {
  const coords: number[] = [];
  for (const ring of rings) {
    if (ring.length < 2) continue;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!Number.isFinite(a.x) || !Number.isFinite(a.z) || !Number.isFinite(b.x) || !Number.isFinite(b.z)) {
        continue;
      }
      if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-4) continue;
      if (terrainDrape) {
        const subPts = subdivideSegment(a, b, 14);
        for (let k = 0; k < subPts.length - 1; k += 1) {
          const p0 = subPts[k];
          const p1 = subPts[k + 1];
          coords.push(
            p0.x,
            terrainDrape(p0.x, p0.z) + yLevel,
            p0.z,
            p1.x,
            terrainDrape(p1.x, p1.z) + yLevel,
            p1.z,
          );
        }
      } else {
        coords.push(a.x, yLevel, a.z, b.x, yLevel, b.z);
      }
    }
  }
  return coords;
}

export function buildStudyPlateGeometries(
  frame: LocalMetricFrame,
  plateThickness = 0.45,
  terrainDrape?: TerrainDrapeFn,
): {
  plateGeometry: THREE.BufferGeometry;
  outlineGeometry: THREE.BufferGeometry;
} {
  const plateParts: THREE.BufferGeometry[] = [];
  const outlineCoords: number[] = [];

  for (const polyRings of frame.studyPolygonsLocal) {
    const shape = localRingsToShape(polyRings);
    if (shape) {
      try {
        const ext = new THREE.ExtrudeGeometry(shape, {
          depth: plateThickness,
          bevelEnabled: false,
          curveSegments: 1,
        });
        ext.rotateX(-Math.PI / 2);
        ext.translate(0, -plateThickness, 0);
        plateParts.push(ext);
      } catch {
        // Fallback para polígono degenerado
      }
    }
    outlineCoords.push(...createPolygonBoundaryPositions(polyRings, 0.03, terrainDrape));
  }

  let plateGeometry = safeMergeBufferGeometries(plateParts);
  for (const p of plateParts) p.dispose();

  if (!plateGeometry) {
    const r = Math.max(10, frame.radiusMeters);
    plateGeometry = new THREE.CylinderGeometry(r, r, plateThickness, 48);
    plateGeometry.translate(0, -plateThickness / 2, 0);
  }

  const outlineGeometry = new THREE.BufferGeometry();
  outlineGeometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(outlineCoords, 3),
  );
  outlineGeometry.computeBoundingSphere();

  return {plateGeometry, outlineGeometry};
}

export function buildLineRibbonsGeometry(
  lines: LocalLineData[],
  widthMeters: number,
  yLevel = 0.05,
  terrainDrape?: TerrainDrapeFn,
): {
  ribbonGeometry: THREE.BufferGeometry | null;
  centerlineGeometry: THREE.BufferGeometry | null;
  faceRanges: FacePickRange[];
} {
  const ribbonPositions: number[] = [];
  const ribbonNormals: number[] = [];
  const centerPositions: number[] = [];
  const faceRanges: FacePickRange[] = [];
  const halfW = Math.max(0.4, widthMeters / 2);
  let faceCursor = 0;

  for (const line of lines) {
    const pts = line.points;
    if (pts.length < 2) continue;
    const startFace = faceCursor;

    for (let i = 0; i < pts.length - 1; i++) {
      const segSub = terrainDrape ? subdivideSegment(pts[i], pts[i + 1], 14) : [pts[i], pts[i + 1]];
      for (let s = 0; s < segSub.length - 1; s++) {
        const a = segSub[s];
        const b = segSub[s + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.05) continue;

        const yACenter = (terrainDrape ? terrainDrape(a.x, a.z) : 0) + yLevel + 0.08;
        const yBCenter = (terrainDrape ? terrainDrape(b.x, b.z) : 0) + yLevel + 0.08;
        centerPositions.push(a.x, yACenter, a.z, b.x, yBCenter, b.z);

        // Normal perpendicular no plano XZ
        const nx = (-dz / len) * halfW;
        const nz = (dx / len) * halfW;

        const aLx = a.x + nx;
        const aLz = a.z + nz;
        const aRx = a.x - nx;
        const aRz = a.z - nz;
        const bLx = b.x + nx;
        const bLz = b.z + nz;
        const bRx = b.x - nx;
        const bRz = b.z - nz;

        const yaL = (terrainDrape ? terrainDrape(aLx, aLz) : 0) + yLevel;
        const yaR = (terrainDrape ? terrainDrape(aRx, aRz) : 0) + yLevel;
        const ybL = (terrainDrape ? terrainDrape(bLx, bLz) : 0) + yLevel;
        const ybR = (terrainDrape ? terrainDrape(bRx, bRz) : 0) + yLevel;

        // Triângulo 1 (aL, bL, bR) e Triângulo 2 (aL, bR, aR) voltados para +Y
        ribbonPositions.push(
          aLx, yaL, aLz,
          bLx, ybL, bLz,
          bRx, ybR, bRz,

          aLx, yaL, aLz,
          bRx, ybR, bRz,
          aRx, yaR, aRz,
        );
        for (let k = 0; k < 6; k++) {
          ribbonNormals.push(0, 1, 0);
        }
        faceCursor += 2;
      }
    }

    if (faceCursor > startFace) {
      faceRanges.push({
        startFace,
        endFace: faceCursor - 1,
        pickMeta: line.pickMeta,
      });
    }
  }

  let ribbonGeometry: THREE.BufferGeometry | null = null;
  if (ribbonPositions.length >= 9) {
    ribbonGeometry = new THREE.BufferGeometry();
    ribbonGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(ribbonPositions, 3),
    );
    ribbonGeometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(ribbonNormals, 3),
    );
    if (terrainDrape) {
      ribbonGeometry.computeVertexNormals();
    }
    ribbonGeometry.computeBoundingSphere();
  }

  let centerlineGeometry: THREE.BufferGeometry | null = null;
  if (centerPositions.length >= 6) {
    centerlineGeometry = new THREE.BufferGeometry();
    centerlineGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(centerPositions, 3),
    );
    centerlineGeometry.computeBoundingSphere();
  }

  return {ribbonGeometry, centerlineGeometry, faceRanges};
}

function samplePolygonGroundBand(
  rings: LocalMetricPoint[][],
  terrainDrape: TerrainDrapeFn,
): {minY: number; centerY: number; maxY: number} {
  const outer = rings[0] ?? [];
  if (outer.length === 0) return {minY: 0, centerY: 0, maxY: 0};
  let sumX = 0;
  let sumZ = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of outer) {
    sumX += pt.x;
    sumZ += pt.z;
    const gy = terrainDrape(pt.x, pt.z);
    if (gy < minY) minY = gy;
    if (gy > maxY) maxY = gy;
  }
  const cx = sumX / outer.length;
  const cz = sumZ / outer.length;
  const centerY = terrainDrape(cx, cz);
  if (centerY < minY) minY = centerY;
  if (centerY > maxY) maxY = centerY;
  if (!Number.isFinite(minY)) minY = centerY;
  if (!Number.isFinite(maxY)) maxY = centerY;
  return {minY, centerY, maxY};
}

export function resolvePolygonExtrusionSpan(
  poly: LocalPolygonData,
  options: {
    extrude: boolean;
    demoExtrusion: boolean;
    demoHeightM: number;
    terrainDrape?: TerrainDrapeFn;
    volumetryMode: BuildingVolumetryMode;
    referenceElevationM: number | null;
  },
): {baseY: number; depth: number} | null {
  // Nunca gerar volume 3D inválido ou negativo quando cotaMDS <= terreno
  if (poly.volumetryStatus === 'invalid-negative-or-zero') {
    return null;
  }
  const hasRealHeight = poly.heightM !== null && poly.heightM > 0;
  const targetHeight =
    options.extrude && hasRealHeight
      ? Math.min(280, Math.max(0.6, poly.heightM as number))
      : options.extrude && options.demoExtrusion
        ? Math.min(120, Math.max(1.5, options.demoHeightM))
        : null;

  if (targetHeight === null) return null;

  if (!options.terrainDrape) {
    return {
      baseY: 0.03,
      depth: targetHeight,
    };
  }

  const groundBand = samplePolygonGroundBand(poly.rings, options.terrainDrape);

  // Modo A (preferencial): posiciona o topo exatamente em Y_topo = cotaMDS - cota_referencia_vertical
  if (
    options.volumetryMode === 'absolute-cotamds' &&
    hasRealHeight &&
    typeof poly.cotaMdsM === 'number' &&
    Number.isFinite(poly.cotaMdsM) &&
    typeof options.referenceElevationM === 'number' &&
    Number.isFinite(options.referenceElevationM)
  ) {
    const yTop = poly.cotaMdsM - options.referenceElevationM;
    const yBaseAnchor = groundBand.minY - 0.15;
    if (!Number.isFinite(yTop) || yTop <= groundBand.minY + 0.05) {
      // Se o relevo exagerado ou local ultrapassar Y_topo, não soma altitude do terreno sobre cotaMDS
      return null;
    }
    return {
      baseY: yBaseAnchor,
      depth: yTop - yBaseAnchor,
    };
  }

  // Modo B (altura relativa estimada cotaMDS - DEM ou fallback por altura cadastrada/pavimentos)
  const skirt = Math.max(0.15, groundBand.centerY - groundBand.minY + 0.15);
  const baseY = groundBand.centerY - skirt + 0.02;
  return {
    baseY,
    depth: targetHeight + skirt,
  };
}

function buildPolygonsGeometry(
  polygons: LocalPolygonData[],
  options: {
    extrude: boolean;
    demoExtrusion: boolean;
    demoHeightM: number;
    flatY: number;
    terrainDrape?: TerrainDrapeFn;
    volumetryMode: BuildingVolumetryMode;
    referenceElevationM: number | null;
  },
): {
  fillGeometry: THREE.BufferGeometry | null;
  outlineGeometry: THREE.BufferGeometry | null;
  faceRanges: FacePickRange[];
  extrudedCount: number;
  flatCount: number;
} {
  const fillParts: THREE.BufferGeometry[] = [];
  const edgeParts: THREE.BufferGeometry[] = [];
  const flatOutlineCoords: number[] = [];
  const faceRanges: FacePickRange[] = [];
  let extrudedCount = 0;
  let flatCount = 0;
  let faceCursor = 0;

  for (const poly of polygons) {
    const shape = localRingsToShape(poly.rings);
    if (!shape) continue;

    const span = resolvePolygonExtrusionSpan(poly, options);

    if (span !== null) {
      try {
        const ext = new THREE.ExtrudeGeometry(shape, {
          depth: span.depth,
          bevelEnabled: false,
          curveSegments: 1,
        });
        ext.rotateX(-Math.PI / 2);
        ext.translate(0, span.baseY, 0);
        const norm = normalizeForMerge(ext);
        ext.dispose();

        const pos = norm.getAttribute('position');
        const triCount = pos ? Math.floor(pos.count / 3) : 0;
        if (triCount > 0) {
          fillParts.push(norm);
          faceRanges.push({
            startFace: faceCursor,
            endFace: faceCursor + triCount - 1,
            pickMeta: poly.pickMeta,
          });
          faceCursor += triCount;
          extrudedCount += 1;

          if (polygons.length <= 1600) {
            edgeParts.push(new THREE.EdgesGeometry(norm, 24));
          }
        } else {
          norm.dispose();
        }
      } catch {
        // fallback para polígono degenerado
      }
    } else {
      try {
        const flat = new THREE.ShapeGeometry(shape, 1);
        flat.rotateX(-Math.PI / 2);
        if (options.terrainDrape) {
          const posAttr = flat.getAttribute('position');
          for (let v = 0; v < posAttr.count; v += 1) {
            const vx = posAttr.getX(v);
            const vz = posAttr.getZ(v);
            posAttr.setY(v, options.terrainDrape(vx, vz) + options.flatY);
          }
          posAttr.needsUpdate = true;
          flat.computeVertexNormals();
        } else {
          flat.translate(0, options.flatY, 0);
        }
        const norm = normalizeForMerge(flat);
        flat.dispose();

        const pos = norm.getAttribute('position');
        const triCount = pos ? Math.floor(pos.count / 3) : 0;
        if (triCount > 0) {
          fillParts.push(norm);
          faceRanges.push({
            startFace: faceCursor,
            endFace: faceCursor + triCount - 1,
            pickMeta: poly.pickMeta,
          });
          faceCursor += triCount;
          flatCount += 1;
          flatOutlineCoords.push(
            ...createPolygonBoundaryPositions(poly.rings, options.flatY + 0.04, options.terrainDrape),
          );
        } else {
          norm.dispose();
        }
      } catch {
        // ignore
      }
    }
  }

  let fillGeometry: THREE.BufferGeometry | null = null;
  if (fillParts.length === 1) {
    fillGeometry = fillParts[0];
    fillGeometry.computeBoundingSphere();
    fillGeometry.computeBoundingBox();
  } else if (fillParts.length > 1) {
    fillGeometry = mergeGeometries(fillParts, false);
    for (const p of fillParts) p.dispose();
    if (fillGeometry) {
      fillGeometry.computeBoundingSphere();
      fillGeometry.computeBoundingBox();
    }
  }

  const outlineSegs: THREE.BufferGeometry[] = [...edgeParts];
  if (flatOutlineCoords.length >= 6) {
    const flatLines = new THREE.BufferGeometry();
    flatLines.setAttribute('position', new THREE.Float32BufferAttribute(flatOutlineCoords, 3));
    outlineSegs.push(flatLines);
  }
  const outlineGeometry = safeMergeLineGeometries(outlineSegs);
  for (const e of outlineSegs) e.dispose();

  return {fillGeometry, outlineGeometry, faceRanges, extrudedCount, flatCount};
}

export function createTreeCompositeUnitGeometries(): {
  trunkGeometry: THREE.BufferGeometry;
  canopyGeometry: THREE.BufferGeometry;
} {
  // Parte 1: tronco afilado com altura normalizada (0 -> 0.45 de altura unitária)
  const trunkGeometry = new THREE.CylinderGeometry(0.11, 0.17, 0.45, 7);
  trunkGeometry.translate(0, 0.225, 0);

  // Parte 2 + 3: copa composta por duas massas arbóreas orgânicas (sem esfera única isolada)
  const lowerCanopy = new THREE.DodecahedronGeometry(0.42, 1);
  lowerCanopy.scale(1.0, 0.78, 1.0);
  lowerCanopy.translate(0, 0.62, 0);

  const upperCanopy = new THREE.DodecahedronGeometry(0.29, 1);
  upperCanopy.scale(1.0, 0.85, 1.0);
  upperCanopy.translate(0.06, 0.88, -0.04);

  const mergedCanopy = safeMergeBufferGeometries([lowerCanopy, upperCanopy]) ?? lowerCanopy.clone();
  lowerCanopy.dispose();
  upperCanopy.dispose();

  return {trunkGeometry, canopyGeometry: mergedCanopy};
}

export function buildAmenityUnitGeometry(kind: AmenitySymbolKind): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Base comum (plinto cilíndrico ou octogonal)
  const base = new THREE.CylinderGeometry(1.4, 1.6, 0.8, 8);
  base.translate(0, 0.4, 0);
  parts.push(base);

  switch (kind) {
    case 'health': {
      const mast = new THREE.BoxGeometry(0.7, 4.2, 0.7);
      mast.translate(0, 2.5, 0);
      const crossH = new THREE.BoxGeometry(2.6, 0.85, 0.75);
      crossH.translate(0, 5.1, 0);
      const crossV = new THREE.BoxGeometry(0.85, 2.6, 0.75);
      crossV.translate(0, 5.1, 0);
      parts.push(mast, crossH, crossV);
      break;
    }
    case 'education': {
      const body = new THREE.BoxGeometry(2.4, 2.4, 2.4);
      body.translate(0, 2.0, 0);
      const roof = new THREE.ConeGeometry(2.0, 1.8, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(0, 4.1, 0);
      parts.push(body, roof);
      break;
    }
    case 'transport': {
      const post = new THREE.CylinderGeometry(0.32, 0.36, 4.5, 8);
      post.translate(0, 2.6, 0);
      const sign = new THREE.BoxGeometry(2.2, 1.4, 0.45);
      sign.translate(0, 5.0, 0);
      parts.push(post, sign);
      break;
    }
    case 'leisure': {
      const stem = new THREE.CylinderGeometry(0.45, 0.8, 2.6, 6);
      stem.translate(0, 2.0, 0);
      const gem = new THREE.OctahedronGeometry(1.45, 0);
      gem.translate(0, 4.4, 0);
      parts.push(stem, gem);
      break;
    }
    case 'admin': {
      const col = new THREE.CylinderGeometry(0.95, 1.15, 3.8, 6);
      col.translate(0, 2.7, 0);
      const cap = new THREE.ConeGeometry(1.3, 1.5, 6);
      cap.translate(0, 5.3, 0);
      parts.push(col, cap);
      break;
    }
    default: {
      const pinShaft = new THREE.CylinderGeometry(0.35, 0.55, 3.2, 8);
      pinShaft.translate(0, 2.4, 0);
      const pinHead = new THREE.DodecahedronGeometry(1.25, 0);
      pinHead.translate(0, 4.6, 0);
      parts.push(pinShaft, pinHead);
      break;
    }
  }

  const merged = safeMergeBufferGeometries(parts) ?? base.clone();
  for (const p of parts) p.dispose();
  return merged;
}

export const AMENITY_CATEGORY_COLORS: Record<AmenitySymbolKind, string> = {
  health: '#ef4444',
  education: '#6366f1',
  transport: '#f59e0b',
  leisure: '#10b981',
  admin: '#0284c7',
  commercial: '#ec4899',
  other: '#8b5cf6',
};

export function buildExplodedDiscObject(
  disc: ExplodedDiscConfig,
  dataset: DiscClippedDataset | undefined,
  frame: LocalMetricFrame,
  settings: Exploded3DSettings,
  terrainDrape?: TerrainDrapeFn,
  terrainContext?: BuildDiscTerrainContext,
): BuiltDiscObject {
  const group = new THREE.Group();
  group.name = disc.id;
  group.userData = {discId: disc.id, domain: disc.domain};

  const stats: DiscMeshStats = {
    renderedPolygons: 0,
    renderedExtrudedBuildings: 0,
    renderedFlatBuildings: 0,
    renderedLines: 0,
    renderedTrees: 0,
    renderedAmenities: 0,
    renderedCustomPoints: 0,
  };

  // 1. Placa base do disco respeitando exatamente o perímetro da Área de Estudo (círculo, retângulo ou polígono com furos)
  const {plateGeometry, outlineGeometry} = buildStudyPlateGeometries(frame, 0.45, terrainDrape);
  const plateMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(disc.color),
    roughness: 0.78,
    metalness: 0.04,
    transparent: true,
    opacity: Math.max(0.08, disc.opacity * 0.28),
    depthWrite: false,
  });
  const plateMesh = new THREE.Mesh(plateGeometry, plateMaterial);
  plateMesh.receiveShadow = true;
  plateMesh.visible = !terrainDrape;
  plateMesh.userData = {discId: disc.id, isDiscPlate: true};
  group.add(plateMesh);

  const plateEdgeMaterial = new THREE.LineBasicMaterial({
    color: new THREE.Color(disc.color).multiplyScalar(0.72),
    transparent: true,
    opacity: Math.min(1, disc.opacity * 0.9),
  });
  const plateOutline = new THREE.LineSegments(outlineGeometry, plateEdgeMaterial);
  plateOutline.userData = {discId: disc.id, isDiscPlate: true};
  group.add(plateOutline);

  const featureFillMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(disc.color),
    roughness: disc.domain === 'water' ? 0.25 : 0.62,
    metalness: disc.domain === 'water' ? 0.15 : 0.06,
    transparent: disc.opacity < 0.99,
    opacity: disc.opacity,
    side: THREE.DoubleSide,
  });

  const featureLineMaterial = new THREE.LineBasicMaterial({
    color: new THREE.Color(disc.color).multiplyScalar(0.55),
    transparent: true,
    opacity: Math.min(1, disc.opacity + 0.1),
  });

  const outlineGroup = new THREE.Group();
  outlineGroup.visible = disc.showOutlines;
  group.add(outlineGroup);

  const highlightSlot = new THREE.Group();
  highlightSlot.name = `${disc.id}-highlight-slot`;
  highlightSlot.userData = {discId: disc.id, isHighlightSlot: true};
  group.add(highlightSlot);

  const instancedColorMaterials: THREE.MeshStandardMaterial[] = [];

  if (dataset && disc.hasData) {
    // 2. Polígonos (Edificações, Lotes, Quadras, Áreas verdes, Hidrografia poligonal, Custom)
    if (dataset.polygons.length > 0) {
      const isBuilding = disc.domain === 'buildings';
      const hasAnyHeightInCustom =
        disc.domain === 'custom' && dataset.polygons.some((p) => p.heightM !== null);

      const volumetryMode: BuildingVolumetryMode =
        terrainContext?.volumetryMode ??
        settings.buildingVolumetryMode ??
        'absolute-cotamds';
      const referenceElevationM =
        terrainContext?.referenceElevationM !== undefined
          ? terrainContext.referenceElevationM
          : null;

      const polyBuilt = buildPolygonsGeometry(dataset.polygons, {
        extrude: isBuilding || hasAnyHeightInCustom,
        demoExtrusion: isBuilding && settings.buildingsDemoExtrusion,
        demoHeightM: settings.buildingsDemoHeightM,
        flatY: disc.domain === 'parcels' ? 0.03 : 0.04,
        terrainDrape,
        volumetryMode,
        referenceElevationM,
      });

      stats.renderedPolygons = dataset.polygons.length;
      stats.renderedExtrudedBuildings = polyBuilt.extrudedCount;
      stats.renderedFlatBuildings = polyBuilt.flatCount;

      if (polyBuilt.fillGeometry) {
        const mesh = new THREE.Mesh(polyBuilt.fillGeometry, featureFillMaterial);
        mesh.castShadow = polyBuilt.extrudedCount > 0;
        mesh.receiveShadow = true;
        mesh.userData = {
          discId: disc.id,
          pickableFeature: true,
          faceRanges: polyBuilt.faceRanges,
        };
        group.add(mesh);
      }

      if (polyBuilt.outlineGeometry) {
        const lines = new THREE.LineSegments(polyBuilt.outlineGeometry, featureLineMaterial);
        lines.userData = {discId: disc.id};
        outlineGroup.add(lines);
      }
    }

    // 3. Linhas (Sistema viário, Hidrografia linear, Custom)
    if (dataset.lines.length > 0) {
      const roadBuilt = buildLineRibbonsGeometry(
        dataset.lines,
        disc.lineWidthM,
        terrainDrape ? 0.14 : 0.05,
        terrainDrape,
      );
      stats.renderedLines = dataset.lines.length;

      if (roadBuilt.ribbonGeometry) {
        const roadMesh = new THREE.Mesh(roadBuilt.ribbonGeometry, featureFillMaterial);
        roadMesh.receiveShadow = true;
        roadMesh.userData = {
          discId: disc.id,
          pickableFeature: true,
          faceRanges: roadBuilt.faceRanges,
        };
        group.add(roadMesh);
      }
      if (roadBuilt.centerlineGeometry) {
        const centerLines = new THREE.LineSegments(roadBuilt.centerlineGeometry, featureLineMaterial);
        centerLines.userData = {discId: disc.id};
        outlineGroup.add(centerLines);
      }
    }

    // 4. Pontos: Árvores 3D compostas (InstancedMesh)
    if (dataset.points.length > 0 && disc.domain === 'trees') {
      const {trunkGeometry, canopyGeometry} = createTreeCompositeUnitGeometries();
      const count = dataset.points.length;

      const trunkMat = new THREE.MeshStandardMaterial({
        color: '#6b4f3a',
        roughness: 0.9,
        metalness: 0.02,
        transparent: disc.opacity < 0.99,
        opacity: disc.opacity,
      });
      const canopyMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(disc.color),
        roughness: 0.72,
        metalness: 0.02,
        transparent: disc.opacity < 0.99,
        opacity: disc.opacity,
      });
      instancedColorMaterials.push(canopyMat);

      const trunkMesh = new THREE.InstancedMesh(trunkGeometry, trunkMat, count);
      const canopyMesh = new THREE.InstancedMesh(canopyGeometry, canopyMat, count);
      trunkMesh.castShadow = true;
      canopyMesh.castShadow = true;
      canopyMesh.receiveShadow = true;

      const instanceRecords = dataset.points.map((pt) => pt.pickMeta);
      trunkMesh.userData = {
        discId: disc.id,
        pickableFeature: true,
        instanceRecords,
      };
      canopyMesh.userData = {
        discId: disc.id,
        pickableFeature: true,
        instanceRecords,
      };

      const dummy = new THREE.Object3D();
      dataset.points.forEach((pt: LocalPointData, idx: number) => {
        const h = pt.treeHeightM;
        const crown = pt.treeCrownDiameterM;
        const groundY = terrainDrape ? terrainDrape(pt.point.x, pt.point.z) : 0;
        dummy.position.set(pt.point.x, groundY + 0.02, pt.point.z);
        dummy.rotation.set(0, ((idx * 137.5) % 360) * (Math.PI / 180), 0);
        dummy.scale.set(crown, h, crown);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(idx, dummy.matrix);
        canopyMesh.setMatrixAt(idx, dummy.matrix);
      });

      trunkMesh.instanceMatrix.needsUpdate = true;
      canopyMesh.instanceMatrix.needsUpdate = true;
      trunkMesh.computeBoundingSphere();
      canopyMesh.computeBoundingSphere();

      group.add(trunkMesh, canopyMesh);
      stats.renderedTrees = count;
    }

    // 5. Pontos: Equipamentos públicos por categoria (InstancedMesh)
    if (dataset.points.length > 0 && disc.domain === 'amenities') {
      const byKind = new Map<AmenitySymbolKind, LocalPointData[]>();
      for (const pt of dataset.points) {
        const arr = byKind.get(pt.amenityKind) ?? [];
        arr.push(pt);
        byKind.set(pt.amenityKind, arr);
      }

      const dummy = new THREE.Object3D();
      for (const [kind, pts] of byKind.entries()) {
        const geom = buildAmenityUnitGeometry(kind);
        const mat = new THREE.MeshStandardMaterial({
          color: AMENITY_CATEGORY_COLORS[kind] ?? disc.color,
          roughness: 0.48,
          metalness: 0.14,
          transparent: disc.opacity < 0.99,
          opacity: disc.opacity,
        });
        const inst = new THREE.InstancedMesh(geom, mat, pts.length);
        inst.castShadow = true;
        inst.userData = {
          discId: disc.id,
          amenityKind: kind,
          pickableFeature: true,
          instanceRecords: pts.map((p) => p.pickMeta),
        };

        pts.forEach((pt, idx) => {
          const groundY = terrainDrape ? terrainDrape(pt.point.x, pt.point.z) : 0;
          dummy.position.set(pt.point.x, groundY + 0.03, pt.point.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1.25, 1.25, 1.25);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        group.add(inst);
      }
      stats.renderedAmenities = dataset.points.length;
    }

    // 6. Pontos genéricos de camadas do usuário
    if (
      dataset.points.length > 0 &&
      disc.domain !== 'trees' &&
      disc.domain !== 'amenities'
    ) {
      const markerGeom = new THREE.CylinderGeometry(1.1, 0.25, 3.6, 8);
      markerGeom.translate(0, 1.8, 0);
      const inst = new THREE.InstancedMesh(markerGeom, featureFillMaterial, dataset.points.length);
      inst.castShadow = true;
      inst.userData = {
        discId: disc.id,
        pickableFeature: true,
        instanceRecords: dataset.points.map((p) => p.pickMeta),
      };
      const dummy = new THREE.Object3D();
      dataset.points.forEach((pt, idx) => {
        const groundY = terrainDrape ? terrainDrape(pt.point.x, pt.point.z) : 0;
        dummy.position.set(pt.point.x, groundY + 0.03, pt.point.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      group.add(inst);
      stats.renderedCustomPoints = dataset.points.length;
    }
  }

  return {
    group,
    highlightSlot,
    stats,
    materials: {
      plateMaterial,
      plateEdgeMaterial,
      featureFillMaterial,
      featureLineMaterial,
      outlineGroup,
      instancedColorMaterials,
    },
  };
}

/**
 * Coleta apenas malhas/instâncias pertencentes às feições visíveis nos discos ativos,
 * ignorando placas de fundo dos discos (isDiscPlate) e slots de destaque.
 */
export function collectPickableObjects(discsRoot: THREE.Object3D): THREE.Object3D[] {
  if (!discsRoot.visible) return [];
  const targets: THREE.Object3D[] = [];
  for (const discGroup of discsRoot.children) {
    if (!discGroup.visible) continue;
    for (const child of discGroup.children) {
      if (!child.visible) continue;
      if (child.userData?.isDiscPlate || child.userData?.isHighlightSlot) continue;
      if (child.userData?.pickableFeature) {
        targets.push(child);
      }
    }
  }
  return targets;
}

/**
 * Resolve o objeto 3D atingido pelo Raycaster para os metadados exatos da feição original.
 */
export function resolvePickFromIntersection(
  hit: THREE.Intersection,
): IdentifiedFeature3D | null {
  const obj = hit.object;
  if (!obj || !obj.userData?.pickableFeature) return null;

  // Caso 1: InstancedMesh (árvores, equipamentos, pontos)
  const instRecords = obj.userData.instanceRecords as PickableFeatureMeta[] | undefined;
  if (
    instRecords &&
    typeof hit.instanceId === 'number' &&
    hit.instanceId >= 0 &&
    hit.instanceId < instRecords.length
  ) {
    return {
      ...instRecords[hit.instanceId],
      object3dId: obj.uuid,
    };
  }

  // Caso 2: BufferGeometry mesclada indexada por faixa de triângulos (faceRanges)
  const faceRanges = obj.userData.faceRanges as FacePickRange[] | undefined;
  if (faceRanges && faceRanges.length > 0 && typeof hit.faceIndex === 'number') {
    let lo = 0;
    let hi = faceRanges.length - 1;
    const f = hit.faceIndex;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = faceRanges[mid];
      if (f < r.startFace) {
        hi = mid - 1;
      } else if (f > r.endFace) {
        lo = mid + 1;
      } else {
        return {
          ...r.pickMeta,
          object3dId: obj.uuid,
        };
      }
    }
  }

  return null;
}

function buildPolygonHighlightNodes(
  poly: LocalPolygonData,
  disc: ExplodedDiscConfig,
  settings: Exploded3DSettings,
  fillMat: THREE.MeshBasicMaterial,
  lineMat: THREE.LineBasicMaterial,
  terrainDrape?: TerrainDrapeFn,
  terrainContext?: BuildDiscTerrainContext,
): THREE.Object3D[] {
  const nodes: THREE.Object3D[] = [];
  const shape = localRingsToShape(poly.rings);
  if (!shape) return nodes;

  const isBuilding = disc.domain === 'buildings';
  const extrudeEnabled = isBuilding || (disc.domain === 'custom' && poly.heightM !== null);
  const volumetryMode: BuildingVolumetryMode =
    terrainContext?.volumetryMode ??
    settings.buildingVolumetryMode ??
    'absolute-cotamds';
  const referenceElevationM =
    terrainContext?.referenceElevationM !== undefined
      ? terrainContext.referenceElevationM
      : null;

  const span = resolvePolygonExtrusionSpan(poly, {
    extrude: extrudeEnabled,
    demoExtrusion: isBuilding && settings.buildingsDemoExtrusion,
    demoHeightM: settings.buildingsDemoHeightM,
    terrainDrape,
    volumetryMode,
    referenceElevationM,
  });

  if (span !== null) {
    const ext = new THREE.ExtrudeGeometry(shape, {
      depth: span.depth + 0.15,
      bevelEnabled: false,
      curveSegments: 1,
    });
    ext.rotateX(-Math.PI / 2);
    ext.translate(0, span.baseY, 0);
    const fillMesh = new THREE.Mesh(ext, fillMat);
    fillMesh.renderOrder = 10;
    nodes.push(fillMesh);

    const edges = new THREE.EdgesGeometry(ext, 20);
    const edgeLines = new THREE.LineSegments(edges, lineMat);
    edgeLines.renderOrder = 11;
    nodes.push(edgeLines);
  } else {
    const flatY = disc.domain === 'parcels' ? 0.08 : 0.09;
    const flat = new THREE.ShapeGeometry(shape, 1);
    flat.rotateX(-Math.PI / 2);
    if (terrainDrape) {
      const posAttr = flat.getAttribute('position');
      for (let v = 0; v < posAttr.count; v += 1) {
        const vx = posAttr.getX(v);
        const vz = posAttr.getZ(v);
        posAttr.setY(v, terrainDrape(vx, vz) + flatY);
      }
      posAttr.needsUpdate = true;
    } else {
      flat.translate(0, flatY, 0);
    }
    const fillMesh = new THREE.Mesh(flat, fillMat);
    fillMesh.renderOrder = 10;
    nodes.push(fillMesh);

    const outlineCoords = createPolygonBoundaryPositions(poly.rings, flatY + 0.06, terrainDrape);
    if (outlineCoords.length >= 6) {
      const outlineGeom = new THREE.BufferGeometry();
      outlineGeom.setAttribute('position', new THREE.Float32BufferAttribute(outlineCoords, 3));
      const lines = new THREE.LineSegments(outlineGeom, lineMat);
      lines.renderOrder = 11;
      nodes.push(lines);
    }
  }

  return nodes;
}

/**
 * Atualiza os destaques visuais temporários das feições selecionadas no disco,
 * preservando as cores originais da camada e acompanhando o deslocamento vertical do grupo.
 */
export function syncDiscHighlights(
  built: BuiltDiscObject,
  disc: ExplodedDiscConfig,
  dataset: DiscClippedDataset | undefined,
  selectedFeatures: IdentifiedFeature3D[],
  settings: Exploded3DSettings,
  terrainDrape?: TerrainDrapeFn,
  terrainContext?: BuildDiscTerrainContext,
): void {
  const slot = built.highlightSlot;
  while (slot.children.length > 0) {
    const c = slot.children[0];
    slot.remove(c);
    disposeObject3DResources(c);
  }

  const discSelections = selectedFeatures.filter((f) => f.discId === disc.id);
  if (discSelections.length === 0 || !dataset || !disc.hasData) return;

  const selectedKeys = new Set(discSelections.map((s) => s.pickKey));

  const fillMat = new THREE.MeshBasicMaterial({
    color: '#facc15',
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const lineMat = new THREE.LineBasicMaterial({
    color: '#fef08a',
    transparent: true,
    opacity: 1.0,
  });

  // 1. Polígonos selecionados
  for (const poly of dataset.polygons) {
    if (!selectedKeys.has(poly.pickMeta.pickKey)) continue;
    const polyNodes = buildPolygonHighlightNodes(
      poly,
      disc,
      settings,
      fillMat,
      lineMat,
      terrainDrape,
      terrainContext,
    );
    for (const node of polyNodes) {
      node.userData = {discId: disc.id, isHighlight: true};
      slot.add(node);
    }
  }

  // 2. Linhas selecionadas
  const selectedLines = dataset.lines.filter((l) => selectedKeys.has(l.pickMeta.pickKey));
  if (selectedLines.length > 0) {
    const hlRoad = buildLineRibbonsGeometry(
      selectedLines,
      Math.max(2.6, disc.lineWidthM * 1.45),
      terrainDrape ? 0.2 : 0.11,
      terrainDrape,
    );
    if (hlRoad.ribbonGeometry) {
      const m = new THREE.Mesh(hlRoad.ribbonGeometry, fillMat);
      m.renderOrder = 10;
      m.userData = {discId: disc.id, isHighlight: true};
      slot.add(m);
    }
    if (hlRoad.centerlineGeometry) {
      const l = new THREE.LineSegments(hlRoad.centerlineGeometry, lineMat);
      l.renderOrder = 11;
      l.userData = {discId: disc.id, isHighlight: true};
      slot.add(l);
    }
  }

  // 3. Pontos / Árvores / Equipamentos selecionados
  for (let idx = 0; idx < dataset.points.length; idx++) {
    const pt = dataset.points[idx];
    if (!selectedKeys.has(pt.pickMeta.pickKey)) continue;
    const groundY = terrainDrape ? terrainDrape(pt.point.x, pt.point.z) : 0;

    if (disc.domain === 'trees') {
      const treeAttr = resolveTreeAttributes(pt.props);
      const {trunkGeometry, canopyGeometry} = createTreeCompositeUnitGeometries();
      const shellGeom =
        safeMergeBufferGeometries([trunkGeometry, canopyGeometry]) ?? canopyGeometry.clone();
      trunkGeometry.dispose();
      canopyGeometry.dispose();

      const hlMesh = new THREE.Mesh(shellGeom, fillMat);
      hlMesh.position.set(pt.point.x, groundY + 0.02, pt.point.z);
      hlMesh.rotation.set(0, ((idx * 137.5) % 360) * (Math.PI / 180), 0);
      hlMesh.scale.set(
        treeAttr.crownDiameterM * 1.12,
        treeAttr.heightM * 1.06,
        treeAttr.crownDiameterM * 1.12,
      );
      hlMesh.renderOrder = 10;
      hlMesh.userData = {discId: disc.id, isHighlight: true};
      slot.add(hlMesh);

      const ringGeom = new THREE.RingGeometry(
        Math.max(1.8, treeAttr.crownDiameterM * 0.55),
        Math.max(2.5, treeAttr.crownDiameterM * 0.72),
        24,
      );
      ringGeom.rotateX(-Math.PI / 2);
      const ringMesh = new THREE.Mesh(ringGeom, fillMat);
      ringMesh.position.set(pt.point.x, groundY + 0.11, pt.point.z);
      ringMesh.renderOrder = 11;
      ringMesh.userData = {discId: disc.id, isHighlight: true};
      slot.add(ringMesh);

      const ringOutline = new THREE.LineSegments(new THREE.EdgesGeometry(ringGeom, 1), lineMat);
      ringOutline.position.copy(ringMesh.position);
      ringOutline.renderOrder = 12;
      ringOutline.userData = {discId: disc.id, isHighlight: true};
      slot.add(ringOutline);
    } else if (disc.domain === 'amenities') {
      const geom = buildAmenityUnitGeometry(pt.amenityKind);
      const hlMesh = new THREE.Mesh(geom, fillMat);
      hlMesh.position.set(pt.point.x, groundY + 0.03, pt.point.z);
      hlMesh.scale.set(1.38, 1.32, 1.38);
      hlMesh.renderOrder = 10;
      hlMesh.userData = {discId: disc.id, isHighlight: true};
      slot.add(hlMesh);

      const ringGeom = new THREE.RingGeometry(2.2, 3.0, 24);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMesh = new THREE.Mesh(ringGeom, fillMat);
      ringMesh.position.set(pt.point.x, groundY + 0.11, pt.point.z);
      ringMesh.renderOrder = 11;
      ringMesh.userData = {discId: disc.id, isHighlight: true};
      slot.add(ringMesh);

      const ringOutline = new THREE.LineSegments(new THREE.EdgesGeometry(ringGeom, 1), lineMat);
      ringOutline.position.copy(ringMesh.position);
      ringOutline.renderOrder = 12;
      ringOutline.userData = {discId: disc.id, isHighlight: true};
      slot.add(ringOutline);
    } else {
      const markerGeom = new THREE.CylinderGeometry(1.3, 0.35, 3.9, 8);
      markerGeom.translate(0, 1.95, 0);
      const hlMesh = new THREE.Mesh(markerGeom, fillMat);
      hlMesh.position.set(pt.point.x, groundY + 0.03, pt.point.z);
      hlMesh.renderOrder = 10;
      hlMesh.userData = {discId: disc.id, isHighlight: true};
      slot.add(hlMesh);

      const ringGeom = new THREE.RingGeometry(1.7, 2.4, 24);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMesh = new THREE.Mesh(ringGeom, fillMat);
      ringMesh.position.set(pt.point.x, groundY + 0.11, pt.point.z);
      ringMesh.renderOrder = 11;
      ringMesh.userData = {discId: disc.id, isHighlight: true};
      slot.add(ringMesh);

      const ringOutline = new THREE.LineSegments(new THREE.EdgesGeometry(ringGeom, 1), lineMat);
      ringOutline.position.copy(ringMesh.position);
      ringOutline.renderOrder = 12;
      ringOutline.userData = {discId: disc.id, isHighlight: true};
      slot.add(ringOutline);
    }
  }

  if (slot.children.length === 0) {
    fillMat.dispose();
    lineMat.dispose();
  }
}

export function applyDiscVisualProps(
  built: BuiltDiscObject,
  disc: ExplodedDiscConfig,
): void {
  built.group.visible = disc.visible && disc.hasData;
  const baseColor = new THREE.Color(disc.color);

  built.materials.plateMaterial.color.copy(baseColor);
  built.materials.plateMaterial.opacity = Math.max(0.08, disc.opacity * 0.28);

  built.materials.plateEdgeMaterial.color.copy(baseColor).multiplyScalar(0.72);
  built.materials.plateEdgeMaterial.opacity = Math.min(1, disc.opacity * 0.9);

  built.materials.featureFillMaterial.color.copy(baseColor);
  built.materials.featureFillMaterial.opacity = disc.opacity;
  built.materials.featureFillMaterial.transparent = disc.opacity < 0.99;

  built.materials.featureLineMaterial.color.copy(baseColor).multiplyScalar(0.55);
  built.materials.featureLineMaterial.opacity = Math.min(1, disc.opacity + 0.1);

  built.materials.outlineGroup.visible = disc.showOutlines;

  for (const mat of built.materials.instancedColorMaterials) {
    mat.color.copy(baseColor);
    mat.opacity = disc.opacity;
    mat.transparent = disc.opacity < 0.99;
  }
}

export function disposeObject3DResources(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
      if (obj.geometry) obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) m.dispose();
      } else if (obj.material) {
        obj.material.dispose();
      }
    }
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
  });
}
