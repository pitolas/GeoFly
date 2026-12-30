import * as THREE from 'three';
import type {
  IntervisibilityResult,
  LineOfSightResult,
  LineOfSightSample,
  TerrainMeshGridData,
  ViewshedResult,
} from '../types/geoarch';
import {sirgasUtm24SToWgs84} from './crs';
import type {LocalMetricFrame} from './explodedCoordinates';
import {disposeObject3DResources} from './explodedGeometryBuilder';
import {sampleElevationFromTerrainMeshGrid} from './terrainMeshBuilder';
import {sampleBilinearElevationGrid} from './viewshedKernel';
import {buildViewshedRgbaPixels} from './visibilityAnalysis';

export interface VisibilityScene3DContext {
  frame: LocalMetricFrame;
  terrainMeshData: TerrainMeshGridData | null;
  terrainBaseY: number;
  refElevM: number;
  safeExag: number;
}

function elevationToSceneY(elevM: number, ctx: VisibilityScene3DContext): number {
  return ctx.terrainBaseY + (elevM - ctx.refElevM) * ctx.safeExag;
}

function resolveGroundElevation(
  lng: number,
  lat: number,
  fallbackElevM: number | null,
  ctx: VisibilityScene3DContext,
): number {
  if (ctx.terrainMeshData) {
    const local = ctx.frame.wgs84ToLocal(lng, lat);
    const sampled = sampleElevationFromTerrainMeshGrid(ctx.terrainMeshData, local.x, local.z);
    if (sampled !== null && Number.isFinite(sampled)) {
      return sampled;
    }
  }
  return fallbackElevM ?? ctx.refElevM;
}

function createBeaconGroup(opts: {
  x: number;
  z: number;
  groundY: number;
  topY: number;
  color: string;
  radius: number;
  name: string;
}): THREE.Group {
  const {x, z, groundY, topY, color, radius, name} = opts;
  const g = new THREE.Group();
  g.name = name;

  const poleH = Math.max(1.2, topY - groundY);
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.25, radius * 0.35, poleH, 10),
    new THREE.MeshBasicMaterial({color}),
  );
  pole.position.set(x, groundY + poleH * 0.5, z);
  g.add(pole);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 14, 14),
    new THREE.MeshBasicMaterial({color}),
  );
  head.position.set(x, Math.max(groundY + 1.2, topY), z);
  g.add(head);

  const baseRing = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.9, radius * 1.45, 24),
    new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
    }),
  );
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.set(x, groundY + 0.35, z);
  g.add(baseRing);

  return g;
}

function buildLosLineAndMarkers(
  root: THREE.Group,
  los: LineOfSightResult,
  ctx: VisibilityScene3DContext,
  hoveredSample: LineOfSightSample | null,
): void {
  const radius = Math.max(2.2, ctx.frame.radiusMeters * 0.015);
  const obsLocal = ctx.frame.wgs84ToLocal(los.observer[0], los.observer[1]);
  const tgtLocal = ctx.frame.wgs84ToLocal(los.target[0], los.target[1]);

  const obsGround = los.observerGroundElevationMeters ?? resolveGroundElevation(los.observer[0], los.observer[1], null, ctx);
  const tgtGround = los.targetGroundElevationMeters ?? resolveGroundElevation(los.target[0], los.target[1], null, ctx);
  const obsEye = los.observerEyeElevationMeters ?? obsGround + los.observerHeightM;
  const tgtTop = los.targetPointElevationMeters ?? tgtGround + los.targetHeightM;

  root.add(
    createBeaconGroup({
      x: obsLocal.x,
      z: obsLocal.z,
      groundY: elevationToSceneY(obsGround, ctx),
      topY: elevationToSceneY(obsEye, ctx),
      color: '#0f766e',
      radius,
      name: 'vis-los-observer',
    }),
  );

  root.add(
    createBeaconGroup({
      x: tgtLocal.x,
      z: tgtLocal.z,
      groundY: elevationToSceneY(tgtGround, ctx),
      topY: elevationToSceneY(tgtTop, ctx),
      color: '#0369a1',
      radius,
      name: 'vis-los-target',
    }),
  );

  if (los.samples.length >= 2) {
    // Separa trecho visível (verde) e trecho obstruído (vermelho) na linha de visada 3D
    const obsIdx = los.firstObstruction
      ? los.samples.findIndex(
          (s) => s.distanceMeters >= los.firstObstruction!.distanceFromObserverMeters - 0.01,
        )
      : -1;

    const toSampleVec = (s: LineOfSightSample) => {
      const l = ctx.frame.wgs84ToLocal(s.lng, s.lat);
      const y = elevationToSceneY(s.sightlineElevationMeters, ctx) + 0.25;
      return new THREE.Vector3(l.x, y, l.z);
    };

    if (los.status === 'indeterminate') {
      const pts = los.samples.map(toSampleVec);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({color: '#64748b'}),
      );
      line.name = 'vis-los-indeterminate-ray';
      root.add(line);
    } else if (obsIdx > 0) {
      const visPts = los.samples.slice(0, obsIdx + 1).map(toSampleVec);
      const obsPts = los.samples.slice(obsIdx).map(toSampleVec);
      if (visPts.length >= 2) {
        const gLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(visPts),
          new THREE.LineBasicMaterial({color: '#16a34a'}),
        );
        gLine.name = 'vis-los-visible-ray';
        root.add(gLine);
      }
      if (obsPts.length >= 2) {
        const rLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(obsPts),
          new THREE.LineBasicMaterial({color: '#dc2626'}),
        );
        rLine.name = 'vis-los-obstructed-ray';
        root.add(rLine);
      }
    } else {
      const pts = los.samples.map(toSampleVec);
      const gLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({color: '#16a34a'}),
      );
      gLine.name = 'vis-los-visible-ray';
      root.add(gLine);
    }
  }

  // Marcador destacado do primeiro ponto de obstrução
  if (los.firstObstruction) {
    const ob = los.firstObstruction;
    const obLocal = ctx.frame.wgs84ToLocal(ob.lng, ob.lat);
    const groundY = elevationToSceneY(ob.terrainElevationMeters, ctx);
    const rayY = elevationToSceneY(ob.sightlineElevationMeters, ctx);

    const obSphere = new THREE.Mesh(
      new THREE.OctahedronGeometry(radius * 1.15, 0),
      new THREE.MeshBasicMaterial({color: '#dc2626'}),
    );
    obSphere.position.set(obLocal.x, groundY + radius * 1.2, obLocal.z);
    obSphere.name = 'vis-los-first-obstruction';
    root.add(obSphere);

    const interLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(obLocal.x, rayY, obLocal.z),
        new THREE.Vector3(obLocal.x, groundY, obLocal.z),
      ]),
      new THREE.LineBasicMaterial({color: '#f59e0b'}),
    );
    interLine.name = 'vis-los-obstruction-interference';
    root.add(interLine);
  }

  // Cursor sincronizado com o gráfico de perfil da LOS
  if (hoveredSample) {
    const hl = ctx.frame.wgs84ToLocal(hoveredSample.lng, hoveredSample.lat);
    const elev = hoveredSample.terrainElevationMeters ?? hoveredSample.sightlineElevationMeters;
    const cursorMesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 0.85, 12, 12),
      new THREE.MeshBasicMaterial({color: '#0284c7'}),
    );
    cursorMesh.position.set(hl.x, elevationToSceneY(elev, ctx) + radius * 0.9, hl.z);
    cursorMesh.name = 'vis-los-hover-cursor';
    root.add(cursorMesh);
  }
}

function buildViewshedDrapedMesh(
  root: THREE.Group,
  vs: ViewshedResult,
  ctx: VisibilityScene3DContext,
): void {
  const {cols, rows, minEasting, minNorthing, effectiveAnalysisResolutionMeters: cellSize} = vs;
  if (cols < 2 || rows < 2) return;

  const maxNorthing = minNorthing + (rows - 1) * cellSize;
  const rgba = buildViewshedRgbaPixels(vs.cells);
  const texture = new THREE.DataTexture(
    new Uint8Array(rgba.buffer),
    cols,
    rows,
    THREE.RGBAFormat,
  );
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.flipY = false; // row 0 = Norte -> v = 0
  texture.needsUpdate = true;

  // Subamostra a malha 3D caso a grade seja muito densa, mantendo precisão altimétrica e fluidez WebGL
  const step = Math.max(1, Math.ceil(Math.max(cols, rows) / 72));
  const meshCols = Math.ceil((cols - 1) / step) + 1;
  const meshRows = Math.ceil((rows - 1) / step) + 1;

  const positions = new Float32Array(meshCols * meshRows * 3);
  const uvs = new Float32Array(meshCols * meshRows * 2);
  const indices: number[] = [];

  for (let mr = 0; mr < meshRows; mr += 1) {
    const r = Math.min(rows - 1, mr * step);
    const northing = maxNorthing - r * cellSize;
    for (let mc = 0; mc < meshCols; mc += 1) {
      const c = Math.min(cols - 1, mc * step);
      const easting = minEasting + c * cellSize;
      const [lng, lat] = sirgasUtm24SToWgs84(easting, northing);
      const local = ctx.frame.wgs84ToLocal(lng, lat);

      const gridElev = sampleBilinearElevationGrid(vs.elevations, cols, rows, c, r);
      const elev = Number.isFinite(gridElev)
        ? gridElev
        : resolveGroundElevation(lng, lat, vs.observerGroundElevationMeters, ctx);
      const y = elevationToSceneY(elev, ctx) + 0.55;

      const vIdx = mr * meshCols + mc;
      positions[vIdx * 3] = local.x;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = local.z;
      uvs[vIdx * 2] = c / (cols - 1);
      uvs[vIdx * 2 + 1] = r / (rows - 1);
    }
  }

  for (let mr = 0; mr < meshRows - 1; mr += 1) {
    for (let mc = 0; mc < meshCols - 1; mc += 1) {
      const a = mr * meshCols + mc;
      const b = mr * meshCols + (mc + 1);
      const c = (mr + 1) * meshCols + mc;
      const d = (mr + 1) * meshCols + (mc + 1);
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'vis-viewshed-surface';
  root.add(mesh);

  // Marcador do observador no Viewshed
  const obsLocal = ctx.frame.wgs84ToLocal(vs.observer[0], vs.observer[1]);
  const obsGround = vs.observerGroundElevationMeters ?? ctx.refElevM;
  const obsEye = vs.observerEyeElevationMeters ?? obsGround + vs.observerHeightM;
  root.add(
    createBeaconGroup({
      x: obsLocal.x,
      z: obsLocal.z,
      groundY: elevationToSceneY(obsGround, ctx),
      topY: elevationToSceneY(obsEye, ctx),
      color: '#0f766e',
      radius: Math.max(2.4, ctx.frame.radiusMeters * 0.016),
      name: 'vis-viewshed-observer',
    }),
  );
}

function buildIntervisibilityGroup(
  root: THREE.Group,
  intervis: IntervisibilityResult,
  ctx: VisibilityScene3DContext,
): void {
  const radius = Math.max(2.0, ctx.frame.radiusMeters * 0.014);

  for (const pt of intervis.points) {
    const local = ctx.frame.wgs84ToLocal(pt.lng, pt.lat);
    const ground = resolveGroundElevation(pt.lng, pt.lat, null, ctx);
    root.add(
      createBeaconGroup({
        x: local.x,
        z: local.z,
        groundY: elevationToSceneY(ground, ctx),
        topY: elevationToSceneY(ground + pt.heightM, ctx),
        color: '#0f766e',
        radius,
        name: `vis-intervis-pt-${pt.id}`,
      }),
    );
  }

  for (const pair of intervis.pairs) {
    const los = pair.aToBResult;
    if (los.samples.length < 2) continue;
    const pts = los.samples.map((s) => {
      const l = ctx.frame.wgs84ToLocal(s.lng, s.lat);
      return new THREE.Vector3(l.x, elevationToSceneY(s.sightlineElevationMeters, ctx) + 0.3, l.z);
    });
    const color = pair.mutualVisible
      ? '#16a34a'
      : pair.aToBStatus === 'indeterminate' || pair.bToAStatus === 'indeterminate'
        ? '#64748b'
        : '#dc2626';
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({color}),
    );
    line.name = `vis-intervis-pair-${pair.fromId}-${pair.toId}`;
    root.add(line);
  }
}

export function clearVisibilitySceneGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeObject3DResources(child);
  }
}

export function buildVisibilityOverlayScene(opts: {
  root: THREE.Group;
  ctx: VisibilityScene3DContext;
  activeTool: 'los' | 'viewshed' | 'intervisibility';
  losResult: LineOfSightResult | null;
  hoveredLosSample: LineOfSightSample | null;
  viewshedResult: ViewshedResult | null;
  intervisibilityResult: IntervisibilityResult | null;
}): void {
  const {
    root,
    ctx,
    activeTool,
    losResult,
    hoveredLosSample,
    viewshedResult,
    intervisibilityResult,
  } = opts;

  clearVisibilitySceneGroup(root);

  if (viewshedResult && activeTool === 'viewshed') {
    buildViewshedDrapedMesh(root, viewshedResult, ctx);
  }
  if (losResult && activeTool === 'los') {
    buildLosLineAndMarkers(root, losResult, ctx, hoveredLosSample);
  }
  if (intervisibilityResult && activeTool === 'intervisibility') {
    buildIntervisibilityGroup(root, intervisibilityResult, ctx);
  }

  // Se outra análise existe e a ferramenta ativa ainda não tem resultado, ainda mostra os resultados ativos discretamente
  if (!losResult && !viewshedResult && !intervisibilityResult) {
    root.visible = false;
    return;
  }
  if (root.children.length === 0) {
    // Mostra resultados disponíveis de outras sub-abas caso a aba atual esteja vazia
    if (viewshedResult) buildViewshedDrapedMesh(root, viewshedResult, ctx);
    if (losResult) buildLosLineAndMarkers(root, losResult, ctx, hoveredLosSample);
    if (intervisibilityResult) buildIntervisibilityGroup(root, intervisibilityResult, ctx);
  }

  root.visible = root.children.length > 0;
}
