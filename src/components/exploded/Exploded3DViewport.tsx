import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {recordRenderedGeometryStats} from '../../utils/perfCacheManager';
import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import {AlertTriangle, Box, Compass, Eye, Info, Layers, Map as MapIcon, Sun} from 'lucide-react';
import type {
  CoordinateSystem,
  DemSourceConfig,
  Exploded3DSettings,
  ExplodedCameraPreset,
  ExplodedDiscConfig,
  ExplodedToolMode,
  GeoLayer,
  IdentifiedFeature3D,
  IntervisibilityResult,
  LineOfSightResult,
  LineOfSightSample,
  SolarAnalysisSettings,
  SolarExplodedMode,
  SolarShadowDiagnostics,
  Terrain3DSettings,
  TerrainMeshGridData,
  ViewshedResult,
  VisibilityExplodedMode,
  VisibilitySettings,
} from '../../types/geoarch';
import {
  DEFAULT_SOLAR_SETTINGS,
  DEFAULT_TERRAIN_SETTINGS,
  DEFAULT_VISIBILITY_SETTINGS,
} from '../../constants/basemaps';
import {
  exportIdentifiedFeaturesCsv,
  exportSolarPositionsCsv,
  exportSolarScenePng,
  exportSolarTrajectorySvg,
} from '../../services/exporters';
import {exportExplodedCanvasPng} from '../../services/explodedGlbPrep';
import {
  buildExplodedDiscsAndDatasets,
  computeDiscTargetY,
  DEFAULT_EXPLODED_SETTINGS,
  type DiscClippedDataset,
  type LocalMetricFrame,
} from '../../utils/explodedCoordinates';
import {
  buildSolarPreparedMetrics,
  computeDailySolarTrajectory,
  computeDemSolarShadowOverlay,
  computeSolarPosition,
  computeSolarPositionsTable,
  evaluateBuildingShadowCoverage,
  localDateTimeToUtcDate,
  resolveSolarReferencePoint,
} from '../../utils/solarAnalysis';
import {
  applySolarLightingToThreeScene,
  buildSolarOverlayScene,
  clearGroupResources,
  computeSolarLightParams,
  resolveSolarShadowMapSize,
  updateSolarOverlayInstantPosition,
  type SolarOverlayHandles,
} from '../../utils/solar3dScene';
import {
  applyDiscVisualProps,
  buildExplodedDiscObject,
  buildStudyPlateGeometries,
  collectPickableObjects,
  disposeObject3DResources,
  resolvePickFromIntersection,
  syncDiscHighlights,
  type BuiltDiscObject,
  type TerrainDrapeFn,
} from '../../utils/explodedGeometryBuilder';
import {
  applyTerrainSurfacePresentation,
  buildRealTerrainMeshObject,
  buildTerrainAlignmentGuides,
  computeTerrainTargetY,
  sampleElevationFromTerrainMeshGrid,
  sampleRealTerrainMeshForStudyArea,
  type BuiltTerrain3DObject,
} from '../../utils/terrainMeshBuilder';
import {ExplodedControlsDock} from './ExplodedControlsDock';
import {ExplodedFeaturePanel} from './ExplodedFeaturePanel';
import {ExplodedLayerPanel} from './ExplodedLayerPanel';
import {Export3DDialog} from './Export3DDialog';
import {SolarAnalysisPanel} from '../SolarAnalysisPanel';
import {
  buildVisibilityOverlayScene,
  clearVisibilitySceneGroup,
} from '../../utils/visibility3dScene';

interface Exploded3DViewportProps {
  projectName: string;
  layers: GeoLayer[];
  studyFeature: Feature<Geometry> | null;
  crs: CoordinateSystem;
  onBackTo2D: () => void;
  onStartDrawStudyArea: (mode: 'draw-circle' | 'draw-rectangle' | 'draw-polygon') => void;
  onLocateFeatureIn2D: (feature: IdentifiedFeature3D) => void;
  onStatusMessage: (msg: string, error?: string | null) => void;
  terrainSettings?: Terrain3DSettings;
  onUpdateTerrainSettings?: (patch: Partial<Terrain3DSettings>) => void;
  activeDemSource?: DemSourceConfig | null;
  onTerrainMeshDataChange?: (mesh: TerrainMeshGridData | null) => void;
  solarSettings?: SolarAnalysisSettings;
  onUpdateSolarSettings?: (patch: Partial<SolarAnalysisSettings>) => void;
  onExportSolarCsv?: () => void;
  onExportSolarSvg?: () => void;
  visibilitySettings?: VisibilitySettings;
  losResult?: LineOfSightResult | null;
  losHoverSample?: LineOfSightSample | null;
  viewshedResult?: ViewshedResult | null;
  intervisibilityResult?: IntervisibilityResult | null;
  onUpdateVisibilitySettings?: (patch: Partial<VisibilitySettings>) => void;
  onExportVisibilityPng?: (canvas: HTMLCanvasElement) => void;
}

interface CameraAnimationTarget {
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

interface ComputedTerrainSceneMetrics {
  visible: boolean;
  visualHeightM: number;
  targetY: number;
  refElevM: number;
  safeExag: number;
}

function computeTerrainSceneMetrics(
  meshData: TerrainMeshGridData | null,
  tSettings: Terrain3DSettings,
  eSettings: Exploded3DSettings,
): ComputedTerrainSceneMetrics {
  const canShow =
    Boolean(meshData && meshData.triangles.length > 0) &&
    (tSettings.explodedTerrainVisible !== false || Boolean(eSettings.isolateTerrainOnly));
  if (!canShow || !meshData) {
    return {
      visible: false,
      visualHeightM: 0,
      targetY: 0,
      refElevM: 0,
      safeExag: 1,
    };
  }

  const safeExag = Math.max(
    1,
    Math.min(
      5,
      Number.isFinite(tSettings.explodedTerrainExaggeration)
        ? tSettings.explodedTerrainExaggeration
        : 1,
    ),
  );

  let actualMin = Infinity;
  let actualMax = -Infinity;
  for (const tri of meshData.triangles) {
    if (tri.e0 < actualMin) actualMin = tri.e0;
    if (tri.e1 < actualMin) actualMin = tri.e1;
    if (tri.e2 < actualMin) actualMin = tri.e2;
    if (tri.e0 > actualMax) actualMax = tri.e0;
    if (tri.e1 > actualMax) actualMax = tri.e1;
    if (tri.e2 > actualMax) actualMax = tri.e2;
  }

  const refElevM =
    typeof meshData.referenceElevationMeters === 'number' &&
    Number.isFinite(meshData.referenceElevationMeters)
      ? meshData.referenceElevationMeters
      : Number.isFinite(actualMin)
        ? actualMin
        : (meshData.minElevationMeters ?? 0);
  const maxElevM = Number.isFinite(actualMax)
    ? actualMax
    : (meshData.maxElevationMeters ?? refElevM);
  const visualHeightM = Math.max(0, (maxElevM - refElevM) * safeExag);

  const targetY = computeTerrainTargetY({
    terrainVisualHeightM: visualHeightM,
    isExploded: eSettings.isExploded,
    globalSeparation: eSettings.globalSeparation,
    explodedTerrainOffsetY: tSettings.explodedTerrainOffsetY ?? 0,
    alignLayersToTerrain: Boolean(eSettings.alignLayersToTerrain),
    isolateTerrainOnly: Boolean(eSettings.isolateTerrainOnly),
  });

  return {
    visible: true,
    visualHeightM,
    targetY,
    refElevM,
    safeExag,
  };
}

function computeDrapedOrFlatDiscTargetY(
  disc: ExplodedDiscConfig,
  allDiscs: ExplodedDiscConfig[],
  settings: Exploded3DSettings,
  terrainMetrics: ComputedTerrainSceneMetrics,
): number {
  const isDraped = Boolean(
    settings.alignLayersToTerrain &&
      terrainMetrics.visible &&
      !settings.isolateTerrainOnly,
  );
  if (!isDraped) {
    return computeDiscTargetY(disc, allDiscs, settings);
  }
  const activeOrdered = allDiscs
    .filter((d) => d.hasData && d.visible)
    .sort((a, b) => a.order - b.order);
  const rank = activeOrdered.findIndex((d) => d.id === disc.id);
  const effectiveRank = rank >= 0 ? rank : Math.max(0, disc.order);
  if (settings.isExploded) {
    return terrainMetrics.targetY + (effectiveRank + 1) * settings.globalSeparation + disc.offsetY;
  }
  // Sem separação artificial em camadas volumétricas (edificações, árvores, equipamentos) para preservar Y_topo = cotaMDS - refElevM;
  // camadas planas sobrepostas recebem apenas micro-folga (1,5 cm) para evitar z-fighting.
  const isVolumetricLayer =
    disc.domain === 'buildings' ||
    disc.domain === 'trees' ||
    disc.domain === 'amenities';
  const antiZFightingStep = isVolumetricLayer ? 0 : effectiveRank * 0.015;
  return terrainMetrics.targetY + antiZFightingStep + disc.offsetY;
}

function createTerrainDrapeCallback(
  meshData: TerrainMeshGridData | null,
  terrainMetrics: ComputedTerrainSceneMetrics,
): TerrainDrapeFn | undefined {
  if (!meshData || !terrainMetrics.visible) return undefined;
  const {refElevM, safeExag} = terrainMetrics;
  return (x: number, z: number) => {
    const elev = sampleElevationFromTerrainMeshGrid(meshData, x, z);
    return ((elev ?? refElevM) - refElevM) * safeExag;
  };
}

function detectSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

export const Exploded3DViewport: React.FC<Exploded3DViewportProps> = ({
  projectName,
  layers,
  studyFeature,
  crs,
  onBackTo2D,
  onStartDrawStudyArea,
  onLocateFeatureIn2D,
  onStatusMessage,
  terrainSettings: propTerrainSettings,
  onUpdateTerrainSettings,
  activeDemSource = null,
  onTerrainMeshDataChange,
  solarSettings: propSolarSettings,
  onUpdateSolarSettings,
  onExportSolarCsv,
  onExportSolarSvg,
  visibilitySettings: propVisibilitySettings,
  losResult = null,
  losHoverSample = null,
  viewshedResult = null,
  intervisibilityResult = null,
  onUpdateVisibilitySettings,
  onExportVisibilityPng,
}) => {
  const validStudyPoly = useMemo(() => {
    if (
      !studyFeature ||
      !studyFeature.geometry ||
      (studyFeature.geometry.type !== 'Polygon' &&
        studyFeature.geometry.type !== 'MultiPolygon')
    ) {
      return null;
    }
    return studyFeature as Feature<Polygon | MultiPolygon>;
  }, [studyFeature]);

  const [settings, setSettings] = useState<Exploded3DSettings>(() => ({
    ...DEFAULT_EXPLODED_SETTINGS,
  }));
  const [discConfigs, setDiscConfigs] = useState<ExplodedDiscConfig[]>([]);
  const [selectedDiscId, setSelectedDiscId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<ExplodedToolMode>('navigate');
  const [identifiedFeatures, setIdentifiedFeatures] = useState<IdentifiedFeature3D[]>([]);
  const [activeFeatureIdx, setActiveFeatureIdx] = useState<number>(0);
  const [rightTab, setRightTab] = useState<'layers' | 'feature' | 'solar' | 'visibility'>('layers');
  const [webglError, setWebglError] = useState<string | null>(null);
  const [webglRuntimeErrors, setWebglRuntimeErrors] = useState<string[]>([]);
  const [shadowSnapshotNonce, setShadowSnapshotNonce] = useState(0);
  const [azimuthDeg, setAzimuthDeg] = useState<number>(0);
  const [export3DOpen, setExport3DOpen] = useState(false);

  const [localTerrainSettings, setLocalTerrainSettings] = useState<Terrain3DSettings>(
    () => ({...DEFAULT_TERRAIN_SETTINGS}),
  );
  const effectiveTerrainSettings = propTerrainSettings ?? localTerrainSettings;
  const handleTerrainSettingsPatch = useCallback(
    (patch: Partial<Terrain3DSettings>) => {
      if (onUpdateTerrainSettings) {
        onUpdateTerrainSettings(patch);
      } else {
        setLocalTerrainSettings((prev) => ({...prev, ...patch}));
      }
    },
    [onUpdateTerrainSettings],
  );

  const [localSolarSettings, setLocalSolarSettings] = useState<SolarAnalysisSettings>(
    () => ({...DEFAULT_SOLAR_SETTINGS}),
  );
  const effectiveSolarSettings = propSolarSettings ?? localSolarSettings;
  const handleSolarSettingsPatch = useCallback(
    (patch: Partial<SolarAnalysisSettings>) => {
      if (onUpdateSolarSettings) {
        onUpdateSolarSettings(patch);
      } else {
        setLocalSolarSettings((prev) => ({...prev, ...patch}));
      }
    },
    [onUpdateSolarSettings],
  );

  const [localVisibilitySettings, setLocalVisibilitySettings] = useState<VisibilitySettings>(
    () => ({...DEFAULT_VISIBILITY_SETTINGS}),
  );
  const effectiveVisibilitySettings = propVisibilitySettings ?? localVisibilitySettings;
  const handleVisibilitySettingsPatch = useCallback(
    (patch: Partial<VisibilitySettings>) => {
      if (onUpdateVisibilitySettings) {
        onUpdateVisibilitySettings(patch);
      } else {
        setLocalVisibilitySettings((prev) => ({...prev, ...patch}));
      }
    },
    [onUpdateVisibilitySettings],
  );

  const [terrainMeshData, setTerrainMeshData] = useState<TerrainMeshGridData | null>(null);
  const [terrainLoading, setTerrainLoading] = useState(false);
  const [terrainProgressPct, setTerrainProgressPct] = useState(0);
  const [terrainError, setTerrainError] = useState<string | null>(null);
  const [terrainRetryNonce, setTerrainRetryNonce] = useState(0);
  const terrainAbortRef = useRef<AbortController | null>(null);

  // Recalcula discos, projeção local SIRGAS 2000 UTM 24S e feições recortadas quando Área de Estudo ou camadas mudarem
  const computedSceneData = useMemo<{
    frame: LocalMetricFrame;
    discs: ExplodedDiscConfig[];
    datasetsByDiscId: Record<string, DiscClippedDataset>;
    studySignature: string;
  } | null>(() => {
    if (!validStudyPoly) return null;
    const built = buildExplodedDiscsAndDatasets(
      layers,
      validStudyPoly,
      discConfigs,
      terrainMeshData,
    );
    const studySignature = JSON.stringify(validStudyPoly.geometry);
    return {
      ...built,
      studySignature,
    };
    // discConfigs é lido intencionalmente para preservar cor/opacidade/offset/ordem ao atualizar camadas;
    // mudanças visuais puras não devem disparar re-recorte geométrico.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validStudyPoly, layers, terrainMeshData]);

  useEffect(() => {
    if (!computedSceneData) {
      setDiscConfigs([]);
      setSelectedDiscId(null);
      setIdentifiedFeatures([]);
      setActiveFeatureIdx(0);
      return;
    }
    setDiscConfigs(computedSceneData.discs);
    setSelectedDiscId((prev) => {
      if (prev && computedSceneData.discs.some((d) => d.id === prev)) return prev;
      const firstActive = computedSceneData.discs.find((d) => d.hasData);
      return firstActive?.id ?? computedSceneData.discs[0]?.id ?? null;
    });
    // Mantém apenas feições selecionadas ainda presentes na cena atualizada
    setIdentifiedFeatures((prev) => {
      if (prev.length === 0) return prev;
      const validKeys = new Set<string>();
      for (const ds of Object.values(computedSceneData.datasetsByDiscId)) {
        for (const p of ds.polygons) validKeys.add(p.pickMeta.pickKey);
        for (const l of ds.lines) validKeys.add(l.pickMeta.pickKey);
        for (const pt of ds.points) validKeys.add(pt.pickMeta.pickKey);
      }
      return prev.filter((item) => validKeys.has(item.pickKey));
    });
  }, [computedSceneData]);

  // Refs Three.js isolados para evitar destruição do contexto WebGL durante atualizações React
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.Camera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const discsRootRef = useRef<THREE.Group | null>(null);
  const refBaseGroupRef = useRef<THREE.Group | null>(null);
  const axesGroupRef = useRef<THREE.Group | null>(null);
  const alignmentGuidesGroupRef = useRef<THREE.Group | null>(null);
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const solarRootRef = useRef<THREE.Group | null>(null);
  const solarOverlayHandlesRef = useRef<SolarOverlayHandles | null>(null);
  const visibilityRootRef = useRef<THREE.Group | null>(null);
  const terrainRootRef = useRef<THREE.Group | null>(null);
  const builtTerrainRef = useRef<BuiltTerrain3DObject | null>(null);
  const terrainTargetYRef = useRef<number>(0);
  const terrainVisualHeightRef = useRef<number>(0);
  const terrainVisibleRef = useRef<boolean>(false);
  const hasUserOrbitedRef = useRef<boolean>(false);
  const lastFramedTerrainSigRef = useRef<string>('');
  const lastStudySigForCameraRef = useRef<string>('');
  const isSoftwareGlRef = useRef(false);

  const discCacheRef = useRef<
    Map<string, {sig: string; built: BuiltDiscObject; targetY: number}>
  >(new Map());
  const cameraAnimRef = useRef<CameraAnimationTarget | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const discsRef = useRef(discConfigs);
  discsRef.current = discConfigs;
  const terrainMeshDataRef = useRef<TerrainMeshGridData | null>(null);
  terrainMeshDataRef.current = terrainMeshData;
  const terrainSettingsRef = useRef<Terrain3DSettings>(effectiveTerrainSettings);
  terrainSettingsRef.current = effectiveTerrainSettings;
  const frameRef = useRef<LocalMetricFrame | null>(null);
  frameRef.current = computedSceneData?.frame ?? null;
  const toolModeRef = useRef<ExplodedToolMode>(toolMode);
  toolModeRef.current = toolMode;
  const identifiedRef = useRef<IdentifiedFeature3D[]>(identifiedFeatures);
  identifiedRef.current = identifiedFeatures;
  const activeFeatureIdxRef = useRef<number>(activeFeatureIdx);
  activeFeatureIdxRef.current = activeFeatureIdx;
  const statusMsgRef = useRef(onStatusMessage);
  statusMsgRef.current = onStatusMessage;

  const scheduleRender = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(function tick(now) {
      rafIdRef.current = null;
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const cam = activeCamRef.current;
      const controls = controlsRef.current;
      if (!renderer || !scene || !cam || !controls) return;

      const dt =
        lastFrameTimeRef.current > 0
          ? Math.min(0.05, (now - lastFrameTimeRef.current) / 1000)
          : 0.016;
      lastFrameTimeRef.current = now;

      let needsMore = false;
      const soft = isSoftwareGlRef.current;

      // Damping vertical suave dos discos
      for (const entry of discCacheRef.current.values()) {
        const curY = entry.built.group.position.y;
        const delta = entry.targetY - curY;
        if (Math.abs(delta) > 0.02) {
          if (soft) {
            entry.built.group.position.y = entry.targetY;
          } else {
            entry.built.group.position.y = THREE.MathUtils.damp(
              curY,
              entry.targetY,
              9.5,
              dt,
            );
            needsMore = true;
          }
        } else if (curY !== entry.targetY) {
          entry.built.group.position.y = entry.targetY;
        }
      }

      // Damping vertical independente do Terreno Real + base de referência sincronizada
      const terrainRoot = terrainRootRef.current;
      if (terrainRoot) {
        const tCurY = terrainRoot.position.y;
        const tTargetY = terrainTargetYRef.current;
        if (Math.abs(tTargetY - tCurY) > 0.02) {
          if (soft) {
            terrainRoot.position.y = tTargetY;
          } else {
            terrainRoot.position.y = THREE.MathUtils.damp(tCurY, tTargetY, 9.5, dt);
            needsMore = true;
          }
        } else if (tCurY !== tTargetY) {
          terrainRoot.position.y = tTargetY;
        }
        const datumY = terrainVisibleRef.current ? terrainRoot.position.y : 0;
        if (refBaseGroupRef.current) {
          refBaseGroupRef.current.position.y = datumY;
        }
        if (axesGroupRef.current) {
          axesGroupRef.current.position.y = datumY;
        }
      }

      // Transição suave de preset de câmera
      const anim = cameraAnimRef.current;
      if (anim) {
        if (soft) {
          cam.position.copy(anim.pos);
          controls.target.copy(anim.target);
          cameraAnimRef.current = null;
        } else {
          cam.position.x = THREE.MathUtils.damp(cam.position.x, anim.pos.x, 8, dt);
          cam.position.y = THREE.MathUtils.damp(cam.position.y, anim.pos.y, 8, dt);
          cam.position.z = THREE.MathUtils.damp(cam.position.z, anim.pos.z, 8, dt);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, anim.target.x, 8, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, anim.target.y, 8, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, anim.target.z, 8, dt);

          const distPos = cam.position.distanceTo(anim.pos);
          const distTgt = controls.target.distanceTo(anim.target);
          if (distPos < 0.08 && distTgt < 0.08) {
            cam.position.copy(anim.pos);
            controls.target.copy(anim.target);
            cameraAnimRef.current = null;
          } else {
            needsMore = true;
          }
        }
      }

      if (controls.update()) {
        needsMore = true;
      }

      // Atualiza bússola de Norte sincronizada
      const vec = new THREE.Vector3();
      cam.getWorldDirection(vec);
      const deg = Math.round((Math.atan2(vec.x, -vec.z) * 180) / Math.PI);
      setAzimuthDeg((prev) => (prev !== deg ? deg : prev));

      renderer.render(scene, cam);

      if (needsMore) {
        scheduleRender();
      } else {
        lastFrameTimeRef.current = 0;
        let vertexCount = 0;
        scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.visible && mesh.geometry && mesh.geometry.attributes?.position) {
            vertexCount += mesh.geometry.attributes.position.count;
          }
        });
        recordRenderedGeometryStats(vertexCount, renderer.info.render.triangles);
      }
    });
  }, []);

  const computeFramingTarget = useCallback(
    (
      preset: ExplodedCameraPreset,
      overrideSettings?: Exploded3DSettings,
      overrideDiscs?: ExplodedDiscConfig[],
      overrideTerrainSettings?: Terrain3DSettings,
      overrideMeshData?: TerrainMeshGridData | null,
    ): CameraAnimationTarget | null => {
      const f = frameRef.current;
      if (!f) return null;
      const curSettings = overrideSettings ?? settingsRef.current;
      const curDiscs = overrideDiscs ?? discsRef.current;
      const curTerrainSettings = overrideTerrainSettings ?? terrainSettingsRef.current;
      const curMeshData =
        overrideMeshData !== undefined ? overrideMeshData : terrainMeshDataRef.current;

      const tMetrics = computeTerrainSceneMetrics(
        curMeshData,
        curTerrainSettings,
        curSettings,
      );

      let minY = 0;
      let maxY = 15;

      if (curSettings.isolateTerrainOnly && tMetrics.visible) {
        minY = tMetrics.targetY;
        maxY = tMetrics.targetY + Math.max(15, tMetrics.visualHeightM);
      } else {
        const activeDiscs = curDiscs.filter((d) => d.hasData && d.visible);
        const isDraped = Boolean(curSettings.alignLayersToTerrain && tMetrics.visible);
        const yValues =
          activeDiscs.length > 0
            ? activeDiscs.map((d) =>
                computeDrapedOrFlatDiscTargetY(d, curDiscs, curSettings, tMetrics),
              )
            : [tMetrics.visible && isDraped ? tMetrics.targetY : 0];
        minY = Math.min(...yValues);
        maxY = Math.max(
          ...yValues.map((y) => y + (isDraped ? tMetrics.visualHeightM + 18 : 18)),
        );
        if (tMetrics.visible) {
          minY = Math.min(minY, tMetrics.targetY);
          maxY = Math.max(maxY, tMetrics.targetY + tMetrics.visualHeightM);
        }
      }
      const midY = (minY + maxY) * 0.5;
      const vertSpan = Math.max(30, maxY - minY);
      const horizSpan = Math.max(40, f.radiusMeters * 2);
      const boundingRadius = Math.hypot(horizSpan * 0.52, vertSpan * 0.55);

      const fovRad = THREE.MathUtils.degToRad(42);
      const dist = Math.max(65, (boundingRadius * 1.48) / Math.tan(fovRad / 2));

      const target = new THREE.Vector3(0, midY, 0);
      let dir = new THREE.Vector3(0.82, 0.68, 0.92).normalize();

      if (preset === 'top') {
        dir = new THREE.Vector3(0, 1, 0.015).normalize();
      } else if (preset === 'front') {
        dir = new THREE.Vector3(0, 0.14, 1).normalize();
      } else if (preset === 'side') {
        dir = new THREE.Vector3(1, 0.14, 0).normalize();
      } else if (preset === 'isometric' || preset === 'reset') {
        dir = new THREE.Vector3(0.82, 0.68, 0.92).normalize();
      } else if (preset === 'center' && activeCamRef.current && controlsRef.current) {
        const curDir = activeCamRef.current.position
          .clone()
          .sub(controlsRef.current.target);
        if (curDir.lengthSq() > 0.01) {
          dir = curDir.normalize();
        }
      }

      // Atualiza escala ortográfica se ativa
      if (orthoCamRef.current && mountRef.current) {
        const w = Math.max(1, mountRef.current.clientWidth);
        const h = Math.max(1, mountRef.current.clientHeight);
        const aspect = w / h;
        const halfH = Math.max(35, boundingRadius * 1.15);
        orthoCamRef.current.left = -halfH * aspect;
        orthoCamRef.current.right = halfH * aspect;
        orthoCamRef.current.top = halfH;
        orthoCamRef.current.bottom = -halfH;
        orthoCamRef.current.updateProjectionMatrix();
      }

      return {
        target,
        pos: target.clone().addScaledVector(dir, dist),
      };
    },
    [],
  );

  // Inicialização única do WebGLRenderer, Cena, Câmeras, Luzes e OrbitControls
  useEffect(() => {
    if (!validStudyPoly) return;
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(
        'Contexto WebGL indisponível neste ambiente. Os controles de camadas continuam acessíveis.',
      );
      return;
    }

    setWebglError(null);
    setWebglRuntimeErrors([]);
    const softGl = detectSoftwareWebGL(renderer);
    isSoftwareGlRef.current = softGl;

    renderer.setPixelRatio(softGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    const width = Math.max(300, container.clientWidth);
    const height = Math.max(240, container.clientHeight);
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const handleWebglLost = (ev: Event) => {
      ev.preventDefault();
      setWebglRuntimeErrors((prev) =>
        prev.includes('webglcontextlost') ? prev : [...prev, 'webglcontextlost'],
      );
      setWebglError('Contexto WebGL perdido temporariamente.');
    };
    const handleWebglRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleWebglLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleWebglRestored);

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f1f5f9');
    scene.fog = new THREE.Fog('#f1f5f9', 1800, 7500);
    sceneRef.current = scene;

    // Ambiente IBL procedural (sem downloads externos)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.5;
    roomEnv.dispose();
    pmrem.dispose();

    // Câmeras Perspectiva e Ortográfica
    const aspect = width / height;
    const perspCam = new THREE.PerspectiveCamera(42, aspect, 0.5, 25000);
    perspCam.position.set(220, 190, 250);
    perspCamRef.current = perspCam;

    const halfH = 180;
    const orthoCam = new THREE.OrthographicCamera(
      -halfH * aspect,
      halfH * aspect,
      halfH,
      -halfH,
      -5000,
      25000,
    );
    orthoCam.position.copy(perspCam.position);
    orthoCamRef.current = orthoCam;

    const initialCam =
      settingsRef.current.projectionMode === 'orthographic' ? orthoCam : perspCam;
    activeCamRef.current = initialCam;

    // OrbitControls com rotação, inclinação, zoom e pan
    const controls = new OrbitControls(initialCam, renderer.domElement);
    controls.enableDamping = !softGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 15;
    controls.maxDistance = 12000;
    controls.addEventListener('change', scheduleRender);
    controls.addEventListener('start', () => {
      cameraAnimRef.current = null;
      hasUserOrbitedRef.current = true;
    });
    controlsRef.current = controls;

    // Iluminação de estúdio arquitetônico (Key + Fill Hemisférico + Rim)
    const hemi = new THREE.HemisphereLight('#dbeafe', '#94a3b8', 0.65);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const keyLight = new THREE.DirectionalLight('#fff7ed', 1.6);
    keyLight.position.set(260, 460, 220);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(softGl ? 1024 : 2048, softGl ? 1024 : 2048);
    keyLight.shadow.bias = -0.00045;
    keyLight.shadow.normalBias = 0.04;
    keyLight.shadow.radius = 2;
    const sc = 450;
    keyLight.shadow.camera.left = -sc;
    keyLight.shadow.camera.right = sc;
    keyLight.shadow.camera.top = sc;
    keyLight.shadow.camera.bottom = -sc;
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 2000;
    scene.add(keyLight);
    dirLightRef.current = keyLight;

    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.45);
    rimLight.position.set(-220, 200, -240);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // Grupos raiz
    const refBaseGroup = new THREE.Group();
    refBaseGroup.name = 'planar-reference-base';
    scene.add(refBaseGroup);
    refBaseGroupRef.current = refBaseGroup;

    const axesGroup = new THREE.Group();
    axesGroup.name = 'metric-axes-north';
    scene.add(axesGroup);
    axesGroupRef.current = axesGroup;

    const discsRoot = new THREE.Group();
    discsRoot.name = 'exploded-discs-root';
    scene.add(discsRoot);
    discsRootRef.current = discsRoot;

    const terrainRoot = new THREE.Group();
    terrainRoot.name = 'exploded-terrain-root';
    scene.add(terrainRoot);
    terrainRootRef.current = terrainRoot;

    const alignmentGuidesGroup = new THREE.Group();
    alignmentGuidesGroup.name = 'terrain-alignment-guides-root';
    scene.add(alignmentGuidesGroup);
    alignmentGuidesGroupRef.current = alignmentGuidesGroup;

    const solarRoot = new THREE.Group();
    solarRoot.name = 'geovix-solar-overlay-root';
    scene.add(solarRoot);
    solarRootRef.current = solarRoot;

    const visibilityRoot = new THREE.Group();
    visibilityRoot.name = 'geovix-visibility-overlay-root';
    scene.add(visibilityRoot);
    visibilityRootRef.current = visibilityRoot;

    // Seleção de feição 3D (modo identificar) ou seleção de disco (modo navegação) por clique sem arrasto
    const raycaster = new THREE.Raycaster();
    const pointerDownPos = {x: 0, y: 0};
    const onPointerDown = (ev: PointerEvent) => {
      pointerDownPos.x = ev.clientX;
      pointerDownPos.y = ev.clientY;
    };
    const onPointerUp = (ev: PointerEvent) => {
      const moved = Math.hypot(
        ev.clientX - pointerDownPos.x,
        ev.clientY - pointerDownPos.y,
      );
      if (moved > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const cam = activeCamRef.current;
      if (!cam) return;
      raycaster.setFromCamera(ndc, cam);

      if (toolModeRef.current === 'identify') {
        const pickables = collectPickableObjects(discsRoot);
        const hits = raycaster.intersectObjects(pickables, false);
        let picked: IdentifiedFeature3D | null = null;
        for (const h of hits) {
          picked = resolvePickFromIntersection(h);
          if (picked) break;
        }
        if (picked) {
          const pickedItem = picked;
          const isMulti = ev.ctrlKey || ev.metaKey;
          const curList = identifiedRef.current;
          let nextList: IdentifiedFeature3D[];
          let nextIdx = 0;

          if (!isMulti) {
            nextList = [pickedItem];
            nextIdx = 0;
          } else {
            const existingIdx = curList.findIndex(
              (f) => f.pickKey === pickedItem.pickKey,
            );
            if (existingIdx >= 0) {
              nextList = curList.filter((f) => f.pickKey !== pickedItem.pickKey);
              nextIdx =
                nextList.length === 0
                  ? 0
                  : Math.min(activeFeatureIdxRef.current, nextList.length - 1);
            } else {
              nextList = [...curList, pickedItem];
              nextIdx = nextList.length - 1;
            }
          }

          setIdentifiedFeatures(nextList);
          setActiveFeatureIdx(nextIdx);
          setSelectedDiscId(pickedItem.discId);
          setRightTab('feature');
          statusMsgRef.current(
            `Feição identificada: ${pickedItem.layerName} (#${pickedItem.featureId})`,
          );
        }
        return;
      }

      const hits = raycaster.intersectObjects(discsRoot.children, true);
      const hitDisc = hits.find((h) => typeof h.object.userData?.discId === 'string');
      if (hitDisc) {
        setSelectedDiscId(hitDisc.object.userData.discId as string);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver responsivo
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(200, Math.floor(entry.contentRect.width));
        const h = Math.max(200, Math.floor(entry.contentRect.height));
        const asp = w / h;
        perspCam.aspect = asp;
        perspCam.updateProjectionMatrix();

        const curHalfH = (orthoCam.top - orthoCam.bottom) / 2 || 180;
        orthoCam.left = -curHalfH * asp;
        orthoCam.right = curHalfH * asp;
        orthoCam.updateProjectionMatrix();

        renderer.setSize(w, h);
        scheduleRender();
      });
      ro.observe(container);
    }

    const cacheMap = discCacheRef.current;

    return () => {
      ro?.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleWebglLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleWebglRestored);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      controls.dispose();
      for (const entry of cacheMap.values()) {
        disposeObject3DResources(entry.built.group);
      }
      cacheMap.clear();
      disposeObject3DResources(refBaseGroup);
      disposeObject3DResources(axesGroup);
      disposeObject3DResources(alignmentGuidesGroup);
      clearGroupResources(solarRoot);
      solarOverlayHandlesRef.current = null;
      clearVisibilitySceneGroup(visibilityRoot);
      if (terrainRootRef.current) {
        disposeObject3DResources(terrainRootRef.current);
      }
      builtTerrainRef.current = null;
      envRT.dispose();
      renderer.dispose();
      recordRenderedGeometryStats(null, null);
      container.innerHTML = '';

      rendererRef.current = null;
      sceneRef.current = null;
      perspCamRef.current = null;
      orthoCamRef.current = null;
      activeCamRef.current = null;
      controlsRef.current = null;
      discsRootRef.current = null;
      terrainRootRef.current = null;
      refBaseGroupRef.current = null;
      axesGroupRef.current = null;
      alignmentGuidesGroupRef.current = null;
      solarRootRef.current = null;
      visibilityRootRef.current = null;
      rimLightRef.current = null;
    };
  }, [Boolean(validStudyPoly), scheduleRender]);

  // Atualiza tema de fundo (Claro/Escuro), Neblina e IBL
  useEffect(() => {
    const scene = sceneRef.current;
    const hemi = hemiLightRef.current;
    if (!scene) return;
    const isLight = settings.backgroundTheme === 'light';
    const bgHex = isLight ? '#f1f5f9' : '#0f172a';
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 1800, 7800);
    if (!effectiveSolarSettings.enabled) {
      scene.environmentIntensity = isLight ? 0.55 : 0.4;
      if (hemi) {
        hemi.intensity = isLight ? 0.65 : 0.45;
      }
    }
    scheduleRender();
  }, [settings.backgroundTheme, effectiveSolarSettings.enabled, scheduleRender]);

  // Alterna entre PerspectiveCamera e OrthographicCamera mantendo posição e alvo
  useEffect(() => {
    const persp = perspCamRef.current;
    const ortho = orthoCamRef.current;
    const controls = controlsRef.current;
    if (!persp || !ortho || !controls) return;

    const prevCam = activeCamRef.current;
    const nextCam = settings.projectionMode === 'orthographic' ? ortho : persp;
    if (prevCam && prevCam !== nextCam) {
      nextCam.position.copy(prevCam.position);
      nextCam.quaternion.copy(prevCam.quaternion);
      if (nextCam === ortho && frameRef.current && mountRef.current) {
        const w = Math.max(1, mountRef.current.clientWidth);
        const h = Math.max(1, mountRef.current.clientHeight);
        const asp = w / h;
        const dist = prevCam.position.distanceTo(controls.target);
        const halfH = Math.max(30, dist * Math.tan(THREE.MathUtils.degToRad(42 / 2)));
        ortho.left = -halfH * asp;
        ortho.right = halfH * asp;
        ortho.top = halfH;
        ortho.bottom = -halfH;
        ortho.updateProjectionMatrix();
      }
      activeCamRef.current = nextCam;
      controls.object = nextCam;
      controls.update();
      scheduleRender();
    }
  }, [settings.projectionMode, scheduleRender]);

  // Atualiza superfície de referência plana (pré-MDT) e eixos/Norte quando frame/settings mudam
  useEffect(() => {
    const refBase = refBaseGroupRef.current;
    const axesGroup = axesGroupRef.current;
    const f = computedSceneData?.frame;
    if (!refBase || !axesGroup || !f) return;

    // Limpa referência anterior
    while (refBase.children.length > 0) {
      const c = refBase.children[0];
      refBase.remove(c);
      disposeObject3DResources(c);
    }
    while (axesGroup.children.length > 0) {
      const c = axesGroup.children[0];
      axesGroup.remove(c);
      disposeObject3DResources(c);
    }

    const r = Math.max(25, f.radiusMeters);
    const gridSpan = Math.ceil(r * 2.8);
    const divisions = Math.min(40, Math.max(10, Math.round(gridSpan / 25)));
    const isLight = settings.backgroundTheme === 'light';

    if (settings.showReferenceBase) {
      const grid = new THREE.GridHelper(
        gridSpan,
        divisions,
        isLight ? '#94a3b8' : '#475569',
        isLight ? '#cbd5e1' : '#1e293b',
      );
      grid.position.y = -0.12;
      refBase.add(grid);

      const {outlineGeometry} = buildStudyPlateGeometries(f, 0.1);
      const basePerim = new THREE.LineSegments(
        outlineGeometry,
        new THREE.LineBasicMaterial({
          color: '#0284c7',
          transparent: true,
          opacity: 0.75,
        }),
      );
      basePerim.position.y = -0.04;
      refBase.add(basePerim);
    }

    if (settings.showAxes) {
      const axisLen = Math.max(25, r * 0.45);
      const cornerX = -r * 1.18;
      const cornerZ = r * 1.18;

      const makeAxisLine = (to: [number, number, number], hex: string) => {
        const g = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(cornerX, 0.2, cornerZ),
          new THREE.Vector3(cornerX + to[0], 0.2 + to[1], cornerZ + to[2]),
        ]);
        return new THREE.Line(g, new THREE.LineBasicMaterial({color: hex}));
      };

      // +X Leste (vermelho), +Y Vertical (azul), -Z Norte (esmeralda)
      axesGroup.add(makeAxisLine([axisLen, 0, 0], '#ef4444'));
      axesGroup.add(makeAxisLine([0, axisLen * 0.85, 0], '#3b82f6'));
      axesGroup.add(makeAxisLine([0, 0, -axisLen], '#10b981'));

      // Seta 3D de Norte (-Z) na borda da Área de Estudo
      const northShape = new THREE.Shape();
      const s = Math.max(5, r * 0.08);
      northShape.moveTo(0, s * 1.8);
      northShape.lineTo(s * 0.65, -s * 0.5);
      northShape.lineTo(0, 0);
      northShape.lineTo(-s * 0.65, -s * 0.5);
      northShape.closePath();
      const northGeom = new THREE.ShapeGeometry(northShape);
      northGeom.rotateX(-Math.PI / 2);
      const northMesh = new THREE.Mesh(
        northGeom,
        new THREE.MeshBasicMaterial({color: '#0f766e', side: THREE.DoubleSide}),
      );
      northMesh.position.set(0, 0.15, -r * 1.18);
      axesGroup.add(northMesh);
    }

    // Ajusta frustum de sombra à extensão real quando análise solar não estiver controlando a luz
    if (
      dirLightRef.current &&
      dirLightRef.current.castShadow &&
      !effectiveSolarSettings.enabled
    ) {
      const sc = Math.max(150, r * 1.6);
      dirLightRef.current.shadow.camera.left = -sc;
      dirLightRef.current.shadow.camera.right = sc;
      dirLightRef.current.shadow.camera.top = sc;
      dirLightRef.current.shadow.camera.bottom = -sc;
      dirLightRef.current.shadow.camera.updateProjectionMatrix();
    }

    // Reseta referência vertical e enquadra câmera apenas quando a Área de Estudo muda (evita salto de câmera ao resolver alturas/DEM)
    if (lastStudySigForCameraRef.current !== computedSceneData.studySignature) {
      lastStudySigForCameraRef.current = computedSceneData.studySignature;
      hasUserOrbitedRef.current = false;
      lastFramedTerrainSigRef.current = '';
      terrainTargetYRef.current = 0;
      terrainVisualHeightRef.current = 0;
      if (terrainRootRef.current) {
        terrainRootRef.current.position.y = 0;
      }
      refBase.position.y = 0;
      axesGroup.position.y = 0;

      const camTarget = computeFramingTarget('isometric');
      if (camTarget && activeCamRef.current && controlsRef.current) {
        activeCamRef.current.position.copy(camTarget.pos);
        controlsRef.current.target.copy(camTarget.target);
        controlsRef.current.update();
      }
    }

    scheduleRender();
  }, [
    computedSceneData,
    settings.backgroundTheme,
    settings.showAxes,
    settings.showReferenceBase,
    computeFramingTarget,
    scheduleRender,
  ]);

  // Sincronização incremental dos discos 3D (cache de geometria + materiais + deslocamento vertical + drapeamento no relevo)
  useEffect(() => {
    const discsRoot = discsRootRef.current;
    if (!discsRoot || !computedSceneData) return;

    discsRoot.visible = !settings.isolateTerrainOnly;

    const {frame, datasetsByDiscId, studySignature} = computedSceneData;
    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );
    const isDraped = Boolean(
      settings.alignLayersToTerrain &&
        terrainMetrics.visible &&
        !settings.isolateTerrainOnly,
    );
    const terrainSig =
      isDraped && terrainMeshData
        ? `drape:${terrainMeshData.validSampleCount}:${terrainMeshData.triangles.length}:${terrainMetrics.refElevM.toFixed(2)}:${terrainMetrics.safeExag.toFixed(2)}`
        : 'flat';
    const terrainDrape = isDraped
      ? createTerrainDrapeCallback(terrainMeshData, terrainMetrics)
      : undefined;

    const cache = discCacheRef.current;
    const activeIds = new Set(discConfigs.map((d) => d.id));

    // Remove discos obsoletos
    for (const [id, entry] of cache.entries()) {
      if (!activeIds.has(id)) {
        discsRoot.remove(entry.built.group);
        disposeObject3DResources(entry.built.group);
        cache.delete(id);
      }
    }

    const volumetryMode = settings.buildingVolumetryMode ?? 'absolute-cotamds';

    for (const disc of discConfigs) {
      const ds = datasetsByDiscId[disc.id];
      const polyHeightDigest = ds
        ? ds.polygons.reduce(
            (acc, p) => acc + (p.heightM ?? 0) + (p.cotaMdsM ?? 0) * 0.01,
            0,
          )
        : 0;
      const dsDigest = ds
        ? `${ds.heightRealCount}:${ds.cotaMdsInvalidCount}:${ds.cotaMdsTerrainUnavailableCount}:${polyHeightDigest.toFixed(2)}`
        : 'empty';
      const sig = `${studySignature}|${disc.id}|${disc.domain}|${disc.featureCount}|${disc.lineWidthM}|${settings.buildingsDemoExtrusion}|${settings.buildingsDemoHeightM}|${volumetryMode}|${dsDigest}|${terrainSig}`;
      const existing = cache.get(disc.id);
      const targetY = computeDrapedOrFlatDiscTargetY(
        disc,
        discConfigs,
        settings,
        terrainMetrics,
      );

      if (existing && existing.sig === sig) {
        applyDiscVisualProps(existing.built, disc);
        existing.targetY = targetY;
      } else {
        if (existing) {
          discsRoot.remove(existing.built.group);
          disposeObject3DResources(existing.built.group);
        }
        const built = buildExplodedDiscObject(
          disc,
          ds,
          frame,
          settings,
          terrainDrape,
          {
            referenceElevationM: isDraped ? terrainMetrics.refElevM : null,
            volumetryMode,
          },
        );
        applyDiscVisualProps(built, disc);
        built.group.position.y = existing ? existing.built.group.position.y : targetY;
        discsRoot.add(built.group);
        cache.set(disc.id, {sig, built, targetY});
      }
    }

    scheduleRender();
  }, [
    computedSceneData,
    discConfigs,
    settings,
    terrainMeshData,
    effectiveTerrainSettings,
    scheduleRender,
  ]);

  // Carrega malha real DEM recortada pela Área de Estudo
  useEffect(() => {
    terrainAbortRef.current?.abort();
    if (!validStudyPoly || !computedSceneData) {
      setTerrainMeshData(null);
      setTerrainLoading(false);
      setTerrainError(null);
      return;
    }

    const controller = new AbortController();
    terrainAbortRef.current = controller;
    setTerrainMeshData(null);
    setTerrainLoading(true);
    setTerrainProgressPct(0);
    setTerrainError(null);

    sampleRealTerrainMeshForStudyArea({
      frame: computedSceneData.frame,
      studyAreaFeature: validStudyPoly,
      terrainSettings: effectiveTerrainSettings,
      gridSegments: 48,
      demOptions: {signal: controller.signal},
      onProgress: (p) => {
        const pct = p.totalTiles > 0 ? Math.round((p.loadedTiles / p.totalTiles) * 100) : 100;
        setTerrainProgressPct(pct);
      },
    })
      .then((mesh) => {
        if (controller.signal.aborted) return;
        setTerrainMeshData(mesh);
        onTerrainMeshDataChange?.(mesh);
        setTerrainLoading(false);
        setTerrainError(mesh.status === 'unavailable' ? mesh.errorMessage ?? 'Terreno real indisponível.' : null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setTerrainLoading(false);
        setTerrainMeshData(null);
        onTerrainMeshDataChange?.(null);
        setTerrainError(
          err instanceof Error ? err.message : 'Falha ao carregar terreno real.',
        );
      });

    return () => {
      controller.abort();
    };
  }, [
    validStudyPoly,
    computedSceneData?.studySignature,
    effectiveTerrainSettings.priorityMode,
    effectiveTerrainSettings.activeOpenSourceId,
    effectiveTerrainSettings.customDemUrl,
    effectiveTerrainSettings.customDemEncoding,
    effectiveTerrainSettings.municipalMdtUrl,
    effectiveTerrainSettings.municipalMdtAvailable,
    effectiveTerrainSettings.municipalMdtEncoding,
    terrainRetryNonce,
  ]);

  // Reconstrói malha 3D de TERRENO REAL, guias verticais de alinhamento e enquadramento consistente
  useEffect(() => {
    const terrainRoot = terrainRootRef.current;
    const guidesGroup = alignmentGuidesGroupRef.current;
    if (!terrainRoot) return;

    const hadTerrainBefore = terrainRoot.children.length > 0;
    while (terrainRoot.children.length > 0) {
      const c = terrainRoot.children[0];
      terrainRoot.remove(c);
      disposeObject3DResources(c);
    }
    if (guidesGroup) {
      while (guidesGroup.children.length > 0) {
        const c = guidesGroup.children[0];
        guidesGroup.remove(c);
        disposeObject3DResources(c);
      }
    }

    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );
    terrainVisibleRef.current = terrainMetrics.visible;

    builtTerrainRef.current = null;
    if (!terrainMetrics.visible || !terrainMeshData) {
      terrainVisualHeightRef.current = 0;
      terrainTargetYRef.current = 0;
      if (refBaseGroupRef.current) refBaseGroupRef.current.position.y = 0;
      if (axesGroupRef.current) axesGroupRef.current.position.y = 0;
      setShadowSnapshotNonce((n) => n + 1);
      scheduleRender();
      return;
    }

    const built = buildRealTerrainMeshObject(
      terrainMeshData,
      terrainMetrics.safeExag,
      {
        surfaceMode: effectiveSolarSettings.terrainSurfaceMode ?? 'solid',
        opacity: effectiveSolarSettings.terrainOpacity ?? 1,
        showWireframe: Boolean(effectiveSolarSettings.showTerrainWireframe),
      },
    );
    builtTerrainRef.current = built;
    if (built) {
      terrainRoot.add(built.group);
      terrainVisualHeightRef.current = built.visualHeightMeters;
      const targetY = terrainMetrics.targetY;
      terrainTargetYRef.current = targetY;
      setShadowSnapshotNonce((n) => n + 1);

      const tSig = `${computedSceneData?.studySignature ?? ''}:${terrainMeshData.validSampleCount}:${terrainMeshData.triangles.length}`;
      const isInitialTerrainForStudy = tSig !== lastFramedTerrainSigRef.current;

      if (!hadTerrainBefore || isInitialTerrainForStudy) {
        terrainRoot.position.y = targetY;
        if (refBaseGroupRef.current) refBaseGroupRef.current.position.y = targetY;
        if (axesGroupRef.current) axesGroupRef.current.position.y = targetY;
      }

      // Guias verticais discretas nos limites da Área de Estudo quando discos estão separados acima do relevo
      if (
        guidesGroup &&
        computedSceneData &&
        !settings.isolateTerrainOnly &&
        !settings.alignLayersToTerrain
      ) {
        const activeDiscYs = discConfigs
          .filter((d) => d.hasData && d.visible)
          .map((d) => computeDiscTargetY(d, discConfigs, settings));
        const topDiscY = activeDiscYs.length > 0 ? Math.max(...activeDiscYs) : 0;
        const guides = buildTerrainAlignmentGuides(
          computedSceneData.frame,
          terrainMeshData,
          terrainMetrics.safeExag,
          targetY,
          topDiscY,
        );
        if (guides) {
          guidesGroup.add(guides);
        }
      }

      if (isInitialTerrainForStudy) {
        lastFramedTerrainSigRef.current = tSig;
        const framed = computeFramingTarget(
          hasUserOrbitedRef.current ? 'center' : 'isometric',
        );
        if (framed && activeCamRef.current && controlsRef.current) {
          if (!hasUserOrbitedRef.current) {
            activeCamRef.current.position.copy(framed.pos);
            controlsRef.current.target.copy(framed.target);
            controlsRef.current.update();
            cameraAnimRef.current = null;
          } else if (settingsRef.current.autoFrameOnExplode) {
            cameraAnimRef.current = framed;
          }
        }
      } else if (settingsRef.current.autoFrameOnExplode) {
        const framed = computeFramingTarget('center');
        if (framed) {
          cameraAnimRef.current = framed;
        }
      }
    }

    scheduleRender();
  }, [
    terrainMeshData,
    computedSceneData,
    discConfigs,
    effectiveTerrainSettings,
    settings,
    computeFramingTarget,
    scheduleRender,
  ]);

  // Sincronização de destaques visuais temporários das feições selecionadas em cada disco
  useEffect(() => {
    if (!computedSceneData) return;
    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );
    const isDraped = Boolean(
      settings.alignLayersToTerrain &&
        terrainMetrics.visible &&
        !settings.isolateTerrainOnly,
    );
    const terrainDrape = isDraped
      ? createTerrainDrapeCallback(terrainMeshData, terrainMetrics)
      : undefined;

    const cache = discCacheRef.current;
    const volumetryMode = settings.buildingVolumetryMode ?? 'absolute-cotamds';
    for (const [discId, entry] of cache.entries()) {
      const disc = discConfigs.find((d) => d.id === discId);
      if (!disc) continue;
      syncDiscHighlights(
        entry.built,
        disc,
        computedSceneData.datasetsByDiscId[discId],
        identifiedFeatures,
        settings,
        terrainDrape,
        {
          referenceElevationM: isDraped ? terrainMetrics.refElevM : null,
          volumetryMode,
        },
      );
    }
    scheduleRender();
  }, [
    identifiedFeatures,
    computedSceneData,
    discConfigs,
    settings,
    terrainMeshData,
    effectiveTerrainSettings,
    scheduleRender,
  ]);

  // Cálculos astronômicos solares derivados para a Área de Estudo ativa
  const solarReferencePoint = useMemo(() => {
    const f = computedSceneData?.frame;
    return resolveSolarReferencePoint(validStudyPoly, {
      lng: f?.originWgs84[0] ?? -40.3128,
      lat: f?.originWgs84[1] ?? -20.3155,
    });
  }, [validStudyPoly, computedSceneData?.frame]);

  const solarDailyTrajectory = useMemo(
    () =>
      computeDailySolarTrajectory(
        effectiveSolarSettings.dateStr,
        solarReferencePoint.lat,
        solarReferencePoint.lng,
        effectiveSolarSettings.timeZone,
        15,
      ),
    [
      effectiveSolarSettings.dateStr,
      effectiveSolarSettings.timeZone,
      solarReferencePoint.lat,
      solarReferencePoint.lng,
    ],
  );

  const solarPosition = useMemo(
    () =>
      computeSolarPosition(
        localDateTimeToUtcDate(
          effectiveSolarSettings.dateStr,
          effectiveSolarSettings.timeMinutes,
          effectiveSolarSettings.timeZone,
        ),
        solarReferencePoint.lat,
        solarReferencePoint.lng,
        effectiveSolarSettings.timeZone,
      ),
    [
      effectiveSolarSettings.dateStr,
      effectiveSolarSettings.timeMinutes,
      effectiveSolarSettings.timeZone,
      solarReferencePoint.lat,
      solarReferencePoint.lng,
    ],
  );

  const solarBuildingStats = useMemo(
    () => evaluateBuildingShadowCoverage(layers, validStudyPoly, terrainMeshData),
    [layers, validStudyPoly, terrainMeshData],
  );

  const solarPreparedMetrics = useMemo(() => buildSolarPreparedMetrics(), []);

  const solarDemOverlay = useMemo(() => {
    if (!effectiveSolarSettings.enabled || !terrainMeshData || !computedSceneData?.frame) {
      return null;
    }
    const exag = effectiveTerrainSettings.explodedTerrainExaggeration ?? 1.0;
    return computeDemSolarShadowOverlay({
      meshData: terrainMeshData,
      frame: computedSceneData.frame,
      position: solarPosition,
      exaggeration: exag,
      maxGridSize: 56,
    });
  }, [
    effectiveSolarSettings.enabled,
    terrainMeshData,
    computedSceneData?.frame,
    solarPosition,
    effectiveTerrainSettings.explodedTerrainExaggeration,
  ]);

  const solarShadowDiagnostics = useMemo<SolarShadowDiagnostics>(() => {
    void shadowSnapshotNonce;
    const renderer = rendererRef.current;
    const dirLight = dirLightRef.current;
    const hemiLight = hemiLightRef.current;
    const builtTerrain = builtTerrainRef.current;
    const frameRadius = computedSceneData?.frame.radiusMeters ?? 200;
    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );
    const computedLight = computeSolarLightParams({
      solarSettings: effectiveSolarSettings,
      position: solarPosition,
      frameRadiusMeters: frameRadius,
      terrainVisualHeightM: terrainMetrics.visible ? terrainMetrics.visualHeightM : 0,
      baseY: terrainMetrics.visible ? terrainMetrics.targetY : 0,
      backgroundTheme: settings.backgroundTheme,
      isSoftwareGl: isSoftwareGlRef.current,
    });

    const shadowMapEnabled = renderer ? Boolean(renderer.shadowMap.enabled) : true;
    const dirIntensity = dirLight ? dirLight.intensity : computedLight.directionalIntensity;
    const ambIntensity = hemiLight ? hemiLight.intensity : computedLight.ambientIntensity;
    const castActive = dirLight ? dirLight.castShadow : computedLight.castShadow;
    const mapRes = dirLight
      ? dirLight.shadow.mapSize.x
      : resolveSolarShadowMapSize(
          effectiveSolarSettings.shadowQuality,
          isSoftwareGlRef.current,
        );

    const surfaceMode =
      builtTerrain?.surfaceMode ?? effectiveSolarSettings.terrainSurfaceMode ?? 'solid';
    const terrainOpacity = builtTerrain
      ? builtTerrain.opacity
      : surfaceMode === 'transparent'
        ? (effectiveSolarSettings.terrainOpacity ?? 1)
        : 1;
    const wireframeVisible = builtTerrain
      ? builtTerrain.wireframeVisible
      : surfaceMode === 'solid-wireframe' ||
        Boolean(effectiveSolarSettings.showTerrainWireframe);

    const allWebglErrors = [...webglRuntimeErrors];
    if (webglError && !allWebglErrors.includes(webglError)) {
      allWebglErrors.push(webglError);
    }

    return {
      engine: 'threejs-exploded',
      engineLabel: isSoftwareGlRef.current
        ? 'Three.js (WebGL Software · PCFSoftShadowMap)'
        : 'Three.js (WebGL · PCFSoftShadowMap)',
      solarLightActive:
        effectiveSolarSettings.enabled && solarPosition.isAboveHorizon && dirIntensity > 0,
      isAboveHorizon: solarPosition.isAboveHorizon,
      azimuthNorthDeg: solarPosition.azimuthNorthDeg,
      altitudeDeg: solarPosition.altitudeDeg,
      sunVectorThree: solarPosition.sunVectorThree,
      lightDirectionSummary: `X=${solarPosition.sunVectorThree.x.toFixed(2)} Y=${solarPosition.sunVectorThree.y.toFixed(2)} Z=${solarPosition.sunVectorThree.z.toFixed(2)}`,
      directionalIntensity: Number(dirIntensity.toFixed(2)),
      ambientIntensity: Number(ambIntensity.toFixed(2)),
      shadowMapEnabled: shadowMapEnabled && castActive,
      shadowMapTypeLabel: 'PCFSoftShadowMap',
      shadowMapResolution: mapRes,
      terrainCastingShadows: builtTerrain ? builtTerrain.surfaceMesh.castShadow : Boolean(terrainMeshData),
      terrainReceivingShadows: builtTerrain ? builtTerrain.surfaceMesh.receiveShadow : Boolean(terrainMeshData),
      terrainSurfaceMode: surfaceMode,
      terrainOpacity,
      wireframeVisible,
      terrainExaggeration: terrainMetrics.safeExag,
      mapLibreNativeCastShadowSupported: false,
      mapLibreDemShadowOverlayActive: false,
      shadedAreaPct: solarDemOverlay?.shadedAreaPct ?? null,
      webglErrors: allWebglErrors,
      honestNote:
        'Sombras geométricas reais calculadas por DirectionalLight + ShadowMap na malha DEM (Three.js). O percentual sombreado é verificado independentemente por oclusão de raio sobre o DEM.',
    };
  }, [
    shadowSnapshotNonce,
    computedSceneData?.frame.radiusMeters,
    terrainMeshData,
    effectiveTerrainSettings,
    settings,
    effectiveSolarSettings,
    solarPosition,
    solarDemOverlay?.shadedAreaPct,
    webglRuntimeErrors,
    webglError,
  ]);

  // Reconstrói a abóbada da trajetória diária apenas quando data, fuso, relevo ou visibilidade mudam (não a cada minuto)
  useEffect(() => {
    const solarRoot = solarRootRef.current;
    const f = computedSceneData?.frame;
    if (!solarRoot || !f) return;

    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );
    const handles = buildSolarOverlayScene({
      root: solarRoot,
      frame: f,
      trajectory: solarDailyTrajectory,
      position: solarPosition,
      solarSettings: effectiveSolarSettings,
      terrainBaseY: terrainMetrics.visible ? terrainMetrics.targetY : 0,
      terrainVisualHeightM: terrainMetrics.visible ? terrainMetrics.visualHeightM : 0,
    });
    solarOverlayHandlesRef.current = handles;
    scheduleRender();
    // solarPosition e timeMinutes são atualizados incrementalmente no efeito abaixo sem reconstruir a curva
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    computedSceneData?.frame,
    solarDailyTrajectory,
    effectiveSolarSettings.enabled,
    effectiveSolarSettings.showTrajectory,
    effectiveSolarSettings.showSunDirection,
    terrainMeshData,
    effectiveTerrainSettings,
    settings.isExploded,
    settings.globalSeparation,
    settings.alignLayersToTerrain,
    settings.isolateTerrainOnly,
    scheduleRender,
  ]);

  // Atualiza posição instantânea do Sol, luz direcional e sombras em tempo real sem reconstruir malhas
  useEffect(() => {
    const scene = sceneRef.current;
    const dirLight = dirLightRef.current;
    const hemiLight = hemiLightRef.current;
    const f = computedSceneData?.frame;
    if (!scene || !dirLight || !hemiLight || !f) return;

    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );

    updateSolarOverlayInstantPosition(
      solarOverlayHandlesRef.current,
      solarPosition,
      effectiveSolarSettings.showSunDirection,
    );

    const lightParams = computeSolarLightParams({
      solarSettings: effectiveSolarSettings,
      position: solarPosition,
      frameRadiusMeters: f.radiusMeters,
      terrainVisualHeightM: terrainMetrics.visible ? terrainMetrics.visualHeightM : 0,
      baseY: terrainMetrics.visible ? terrainMetrics.targetY : 0,
      backgroundTheme: settings.backgroundTheme,
      isSoftwareGl: isSoftwareGlRef.current,
    });

    applySolarLightingToThreeScene({
      scene,
      dirLight,
      hemiLight,
      rimLight: rimLightRef.current,
      params: lightParams,
    });

    setShadowSnapshotNonce((n) => n + 1);
    scheduleRender();
  }, [
    computedSceneData?.frame,
    solarPosition,
    effectiveSolarSettings,
    terrainMeshData,
    effectiveTerrainSettings,
    settings,
    scheduleRender,
  ]);

  // Atualiza modo de superfície (sólido / malha / transparente) sem reconstruir malha nem resetar câmera
  useEffect(() => {
    if (!builtTerrainRef.current) return;
    applyTerrainSurfacePresentation(builtTerrainRef.current, {
      surfaceMode: effectiveSolarSettings.terrainSurfaceMode ?? 'solid',
      opacity: effectiveSolarSettings.terrainOpacity ?? 1,
      showWireframe: Boolean(effectiveSolarSettings.showTerrainWireframe),
    });
    setShadowSnapshotNonce((n) => n + 1);
    scheduleRender();
  }, [
    effectiveSolarSettings.terrainSurfaceMode,
    effectiveSolarSettings.terrainOpacity,
    effectiveSolarSettings.showTerrainWireframe,
    scheduleRender,
  ]);

  // Sincroniza geometria 3D de Visibilidade (LOS, Viewshed e Intervisibilidade) com o referencial UTM 24S e DEM real
  useEffect(() => {
    const visRoot = visibilityRootRef.current;
    const f = computedSceneData?.frame;
    if (!visRoot || !f) return;

    const terrainMetrics = computeTerrainSceneMetrics(
      terrainMeshData,
      effectiveTerrainSettings,
      settings,
    );

    const refElevM = terrainMetrics.visible
      ? terrainMetrics.refElevM
      : (losResult?.observerGroundElevationMeters ??
          viewshedResult?.observerGroundElevationMeters ??
          0);

    buildVisibilityOverlayScene({
      root: visRoot,
      ctx: {
        frame: f,
        terrainMeshData,
        terrainBaseY: terrainMetrics.visible ? terrainMetrics.targetY : 0,
        refElevM,
        safeExag: terrainMetrics.visible ? terrainMetrics.safeExag : 1,
      },
      activeTool: effectiveVisibilitySettings.activeTool,
      losResult,
      hoveredLosSample: losHoverSample,
      viewshedResult,
      intervisibilityResult,
    });

    scheduleRender();
  }, [
    computedSceneData?.frame,
    terrainMeshData,
    effectiveTerrainSettings,
    settings,
    effectiveVisibilitySettings.activeTool,
    losResult,
    losHoverSample,
    viewshedResult,
    intervisibilityResult,
    scheduleRender,
  ]);

  // Loop temporal de animação do dia quando rodado isoladamente sem handler externo
  useEffect(() => {
    if (propSolarSettings) return;
    if (!effectiveSolarSettings.enabled || !effectiveSolarSettings.animating) return;

    let last = performance.now();
    let accum = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      const dtSec = Math.min(0.25, (now - last) / 1000);
      last = now;
      accum += dtSec * effectiveSolarSettings.animationSpeedMinPerSec * effectiveSolarSettings.animationDirection;
      if (Math.abs(accum) >= 1) {
        const step = Math.trunc(accum);
        accum -= step;
        setLocalSolarSettings((prev) => ({
          ...prev,
          timeMinutes: (((prev.timeMinutes + step) % 1440) + 1440) % 1440,
        }));
      }
    }, 60);

    return () => window.clearInterval(id);
  }, [
    propSolarSettings,
    effectiveSolarSettings.enabled,
    effectiveSolarSettings.animating,
    effectiveSolarSettings.animationSpeedMinPerSec,
    effectiveSolarSettings.animationDirection,
  ]);

  // Ações de UI
  const handleToggleIdentifyMode = () => {
    const next: ExplodedToolMode = toolMode === 'identify' ? 'navigate' : 'identify';
    setToolMode(next);
    onStatusMessage(
      next === 'identify'
        ? 'Modo Identificar Feição ativado: clique sobre qualquer feição nos discos 3D'
        : 'Modo Navegação 3D restaurado',
    );
  };

  const handleClearSelection = () => {
    setIdentifiedFeatures([]);
    setActiveFeatureIdx(0);
    onStatusMessage('Seleção de feições 3D limpa');
  };

  const handleRemoveFeatureFromSelection = (pickKey: string) => {
    const next = identifiedFeatures.filter((item) => item.pickKey !== pickKey);
    setIdentifiedFeatures(next);
    setActiveFeatureIdx((cur) =>
      next.length === 0 ? 0 : Math.min(cur, next.length - 1),
    );
  };

  const handleMergeFetchedProperties = (
    pickKey: string,
    mergedProps: Record<string, unknown>,
  ) => {
    setIdentifiedFeatures((prev) =>
      prev.map((item) =>
        item.pickKey === pickKey ? {...item, properties: mergedProps} : item,
      ),
    );
    onStatusMessage('Atributos complementares atualizados via serviço oficial da PMV');
  };

  const handleExportSelectedCsv = () => {
    if (identifiedFeatures.length === 0) return;
    exportIdentifiedFeaturesCsv(identifiedFeatures, projectName);
    onStatusMessage(
      `CSV exportado com ${identifiedFeatures.length} ${
        identifiedFeatures.length === 1 ? 'feição selecionada' : 'feições selecionadas'
      }`,
    );
  };
  const handleUpdateSettings = (patch: Partial<Exploded3DSettings>) => {
    let nextTerrain = effectiveTerrainSettings;
    if (
      (patch.isolateTerrainOnly === true || patch.alignLayersToTerrain === true) &&
      effectiveTerrainSettings.explodedTerrainVisible === false
    ) {
      nextTerrain = {...effectiveTerrainSettings, explodedTerrainVisible: true};
      handleTerrainSettingsPatch({explodedTerrainVisible: true});
    }

    const effectivePatch: Partial<Exploded3DSettings> =
      patch.alignLayersToTerrain === true && patch.isExploded === undefined
        ? {...patch, isExploded: false}
        : patch;

    setSettings((prev) => {
      const next = {...prev, ...effectivePatch};
      if (
        next.autoFrameOnExplode &&
        (effectivePatch.isExploded !== undefined ||
          effectivePatch.globalSeparation !== undefined ||
          effectivePatch.alignLayersToTerrain !== undefined ||
          effectivePatch.isolateTerrainOnly !== undefined)
      ) {
        const tgt = computeFramingTarget(
          'center',
          next,
          discsRef.current,
          nextTerrain,
          terrainMeshDataRef.current,
        );
        if (tgt) cameraAnimRef.current = tgt;
      }
      return next;
    });

    if (effectivePatch.alignLayersToTerrain !== undefined) {
      onStatusMessage(
        effectivePatch.alignLayersToTerrain
          ? 'Camadas alinhadas e projetadas sobre o relevo real (mesma origem UTM 24S)'
          : 'Modo discos planos restaurado',
      );
    } else if (effectivePatch.isolateTerrainOnly !== undefined) {
      onStatusMessage(
        effectivePatch.isolateTerrainOnly
          ? 'Terreno Real isolado na cena 3D (demais camadas ocultas temporariamente)'
          : 'Camadas vetoriais restauradas na cena 3D',
      );
    } else if (effectivePatch.buildingVolumetryMode !== undefined) {
      onStatusMessage(
        effectivePatch.buildingVolumetryMode === 'absolute-cotamds'
          ? 'Modo A ativo: topo das edificações posicionado em Y_topo = cotaMDS − cota_referencia_vertical'
          : 'Modo B ativo: altura relativa estimada (cotaMDS − DEM) aplicada sobre a base do terreno',
      );
    }
  };

  const handleEnableTechnicalMode = () => {
    const nextTerrain: Terrain3DSettings = {
      ...effectiveTerrainSettings,
      explodedTerrainVisible: true,
      explodedTerrainExaggeration: 1.0,
      explodedTerrainOffsetY: 0,
    };
    handleTerrainSettingsPatch({
      explodedTerrainVisible: true,
      explodedTerrainExaggeration: 1.0,
      explodedTerrainOffsetY: 0,
    });
    const zeroedDiscs = discConfigs.map((d) => ({...d, offsetY: 0}));
    setDiscConfigs(zeroedDiscs);
    const nextSettings: Exploded3DSettings = {
      ...settings,
      isExploded: false,
      alignLayersToTerrain: true,
      isolateTerrainOnly: false,
      buildingsDemoExtrusion: false,
    };
    setSettings(nextSettings);
    const tgt = computeFramingTarget(
      'center',
      nextSettings,
      zeroedDiscs,
      nextTerrain,
      terrainMeshDataRef.current,
    );
    if (tgt) {
      cameraAnimRef.current = tgt;
      scheduleRender();
    }
    onStatusMessage(
      'Modo Análise Técnica ativado: exagero 1,0x, deslocamentos zerados e camadas alinhadas à cota real',
    );
  };

  const handleToggleIsolateTerrain = () => {
    handleUpdateSettings({isolateTerrainOnly: !settings.isolateTerrainOnly});
  };

  const handleExplode = () => {
    const nextSep = settings.globalSeparation > 0 ? settings.globalSeparation : 28;
    const next = {
      ...settings,
      isExploded: true,
      globalSeparation: nextSep,
      isolateTerrainOnly: false,
    };
    setSettings(next);
    const tgt = computeFramingTarget('center', next, discConfigs);
    if (tgt) {
      cameraAnimRef.current = tgt;
      scheduleRender();
    }
    onStatusMessage(`Camadas explodidas (separação ${nextSep} m)`);
  };

  const handleStack = () => {
    const next = {...settings, isExploded: false, isolateTerrainOnly: false};
    setSettings(next);
    const tgt = computeFramingTarget('center', next, discConfigs);
    if (tgt) {
      cameraAnimRef.current = tgt;
      scheduleRender();
    }
    onStatusMessage(
      next.alignLayersToTerrain
        ? 'Camadas empilhadas diretamente sobre o relevo do Terreno Real'
        : 'Camadas empilhadas sobre a Área de Estudo',
    );
  };

  const handleCameraPreset = (preset: ExplodedCameraPreset) => {
    const tgt = computeFramingTarget(preset);
    if (!tgt) return;
    cameraAnimRef.current = tgt;
    scheduleRender();
  };

  const handleUpdateDisc = (discId: string, patch: Partial<ExplodedDiscConfig>) => {
    setDiscConfigs((prev) =>
      prev.map((d) => (d.id === discId ? {...d, ...patch} : d)),
    );
  };

  const handleMoveDiscOrder = (discId: string, direction: 'up' | 'down') => {
    setDiscConfigs((prev) => {
      const sorted = [...prev].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((d) => d.id === discId);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= sorted.length) return prev;
      const a = sorted[idx];
      const b = sorted[targetIdx];
      return prev.map((d) => {
        if (d.id === a.id) return {...d, order: b.order};
        if (d.id === b.id) return {...d, order: a.order};
        return d;
      });
    });
  };

  const handleResetAllOffsets = () => {
    setDiscConfigs((prev) => prev.map((d) => ({...d, offsetY: 0})));
    onStatusMessage('Deslocamentos verticais individuais zerados');
  };

  const handleSelectExplodedSolarMode = (mode: SolarExplodedMode) => {
    handleSolarSettingsPatch({explodedSolarMode: mode});
    if (mode === 'geographic') {
      handleTerrainSettingsPatch({
        explodedTerrainVisible: true,
        explodedTerrainExaggeration: 1.0,
        explodedTerrainOffsetY: 0,
      });
      setDiscConfigs((prev) => prev.map((d) => ({...d, offsetY: 0})));
      setSettings((prev) => ({
        ...prev,
        isExploded: false,
        alignLayersToTerrain: true,
        isolateTerrainOnly: false,
        buildingsDemoExtrusion: false,
      }));
      onStatusMessage(
        'Modo ANÁLISE GEOGRÁFICA: terreno real (exagero 1,0x) e camadas na elevação real para sombras válidas',
      );
    } else {
      onStatusMessage(
        'Modo APRESENTAÇÃO EXPLODIDA: visualização ilustrativa com discos separados (não geográfica)',
      );
    }
  };

  const handleActivateSolarIn3D = () => {
    handleSolarSettingsPatch({enabled: true});
    if (effectiveSolarSettings.explodedSolarMode === 'geographic') {
      handleSelectExplodedSolarMode('geographic');
    } else {
      onStatusMessage('Análise solar ativada na cena 3D');
    }
  };

  const handleDeactivateSolarIn3D = () => {
    handleSolarSettingsPatch({enabled: false, animating: false});
    onStatusMessage('Análise solar desativada (iluminação padrão restaurada)');
  };

  const handleSelectExplodedVisibilityMode = (mode: VisibilityExplodedMode) => {
    handleVisibilitySettingsPatch({explodedVisibilityMode: mode});
    if (mode === 'geographic') {
      handleTerrainSettingsPatch({
        explodedTerrainVisible: true,
        explodedTerrainExaggeration: 1.0,
        explodedTerrainOffsetY: 0,
      });
      setDiscConfigs((prev) => prev.map((d) => ({...d, offsetY: 0})));
      setSettings((prev) => ({
        ...prev,
        isExploded: false,
        alignLayersToTerrain: true,
        isolateTerrainOnly: false,
        buildingsDemoExtrusion: false,
      }));
      onStatusMessage(
        'Modo ANÁLISE TÉCNICA: exagero 1,0x, sem separação vertical entre camadas e terreno real',
      );
    } else {
      onStatusMessage(
        'Modo APRESENTAÇÃO EXPLODIDA: visualização ilustrativa (cálculos de visibilidade permanecem baseados no relevo real)',
      );
    }
  };

  const handleExportPng = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const cam = activeCamRef.current;
    if (!renderer || !scene || !cam) {
      onStatusMessage(
        'Exportação PNG indisponível',
        'O renderizador WebGL não está ativo neste dispositivo.',
      );
      return;
    }
    try {
      renderer.render(scene, cam);
      const studyTitle = String(
        validStudyPoly?.properties?.nome ?? 'Área de Estudo',
      );
      exportExplodedCanvasPng(renderer.domElement, {
        projectName,
        studyAreaTitle: studyTitle,
        activeDiscCount: discConfigs.filter((d) => d.hasData && d.visible).length,
        globalSeparation: settings.globalSeparation,
        isExploded: settings.isExploded,
      });
      onStatusMessage('Imagem PNG do 3D Explodido exportada');
    } catch (err) {
      onStatusMessage(
        'Erro ao exportar PNG 3D',
        err instanceof Error ? err.message : 'Falha ao capturar imagem 3D.',
      );
    }
  };

  const handleExportSolarPngIn3D = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const cam = activeCamRef.current;
    if (!renderer || !scene || !cam) {
      onStatusMessage(
        'Exportação PNG indisponível',
        'O renderizador WebGL não está ativo neste dispositivo.',
      );
      return;
    }
    try {
      renderer.render(scene, cam);
      exportSolarScenePng(renderer.domElement, {
        projectName,
        position: solarPosition,
        solarSettings: effectiveSolarSettings,
        activeDemSource,
        sceneLabel:
          effectiveSolarSettings.explodedSolarMode === 'geographic'
            ? '3D Geográfico com Sombras'
            : '3D Apresentação Explodida',
      });
      onStatusMessage('Imagem PNG da Análise Solar com sombras exportada');
    } catch (err) {
      onStatusMessage(
        'Erro ao exportar PNG Solar',
        err instanceof Error ? err.message : 'Falha ao capturar cena solar.',
      );
    }
  };

  const handleExportSolarCsvIn3D = () => {
    if (onExportSolarCsv) {
      onExportSolarCsv();
      return;
    }
    exportSolarPositionsCsv({
      projectName,
      solarSettings: effectiveSolarSettings,
      activePosition: solarPosition,
      positionsTable: computeSolarPositionsTable(
        effectiveSolarSettings,
        solarReferencePoint.lat,
        solarReferencePoint.lng,
        30,
      ),
      activeDemSource,
      referenceLabel: solarReferencePoint.label,
    });
    onStatusMessage('CSV de posições solares exportado');
  };

  const handleExportSolarSvgIn3D = () => {
    if (onExportSolarSvg) {
      onExportSolarSvg();
      return;
    }
    exportSolarTrajectorySvg({
      projectName,
      solarSettings: effectiveSolarSettings,
      position: solarPosition,
      trajectory: solarDailyTrajectory,
      activeDemSource,
      referenceLabel: solarReferencePoint.label,
    });
    onStatusMessage('Diagrama SVG da trajetória solar exportado');
  };

  const hasMissingBuildingHeights = useMemo(
    () =>
      discConfigs.some(
        (d) => d.domain === 'buildings' && d.hasData && (d.heightMissingCount ?? 0) > 0,
      ),
    [discConfigs],
  );

  // Estado sem Área de Estudo delimitada
  if (!validStudyPoly || !computedSceneData) {
    return (
      <section
        aria-label="Visualizador 3D Explodido"
        className="flex flex-1 items-center justify-center bg-slate-100 p-6 dark:bg-slate-950"
      >
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
            <Layers className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-sm font-bold text-slate-900 dark:text-white">
            Delimite uma Área de Estudo para abrir o 3D EXPLODIDO
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            O visualizador 3D Explodido recorta todas as camadas carregadas (Prefeitura de Vitória, OpenStreetMap e arquivos locais) pelo perímetro exato da Área de Estudo em coordenadas métricas locais (SIRGAS 2000 UTM 24S).
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => onStartDrawStudyArea('draw-circle')}
              className="flex items-center justify-center gap-2 rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-600"
            >
              <Box className="h-4 w-4" />
              <span>Delimitar Área Circular no Mapa</span>
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onStartDrawStudyArea('draw-rectangle')}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Retângulo
              </button>
              <button
                type="button"
                onClick={() => onStartDrawStudyArea('draw-polygon')}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Polígono
              </button>
            </div>
            <button
              type="button"
              onClick={onBackTo2D}
              className="mt-1 flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <MapIcon className="h-3.5 w-3.5" />
              <span>Voltar ao Mapa 2D</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const {frame} = computedSceneData;

  const activeTerrainMetrics = computeTerrainSceneMetrics(
    terrainMeshData,
    effectiveTerrainSettings,
    settings,
  );
  const isTechnicalMode = Boolean(
    settings.alignLayersToTerrain &&
      !settings.isExploded &&
      !settings.isolateTerrainOnly &&
      !settings.buildingsDemoExtrusion &&
      Math.abs((effectiveTerrainSettings.explodedTerrainExaggeration ?? 1) - 1) < 0.01 &&
      Math.abs(effectiveTerrainSettings.explodedTerrainOffsetY ?? 0) < 0.01 &&
      discConfigs.every((d) => Math.abs(d.offsetY) < 0.01),
  );
  const activePickedFeature = identifiedFeatures[
    Math.min(Math.max(0, activeFeatureIdx), Math.max(0, identifiedFeatures.length - 1))
  ];
  const activeFeatureDisc = activePickedFeature
    ? discConfigs.find((d) => d.id === activePickedFeature.discId)
    : undefined;
  const activeFeatureDiscOffsetY = activeFeatureDisc?.offsetY ?? 0;
  const activeFeatureExplodedSeparationY = useMemo(() => {
    if (!activeFeatureDisc || !settings.isExploded) return 0;
    const isDraped = Boolean(
      settings.alignLayersToTerrain &&
        activeTerrainMetrics.visible &&
        !settings.isolateTerrainOnly,
    );
    const targetY = computeDrapedOrFlatDiscTargetY(
      activeFeatureDisc,
      discConfigs,
      settings,
      activeTerrainMetrics,
    );
    return isDraped
      ? targetY - activeTerrainMetrics.targetY - activeFeatureDiscOffsetY
      : targetY - activeFeatureDiscOffsetY;
  }, [activeFeatureDisc, activeFeatureDiscOffsetY, activeTerrainMetrics, discConfigs, settings]);

  return (
    <section
      aria-label="Visualizador 3D Explodido"
      className="flex flex-1 min-w-0 h-full flex-col overflow-hidden bg-slate-100 dark:bg-slate-950"
    >
      {/* Barra superior de controle 3D Explodido */}
      <ExplodedControlsDock
        settings={settings}
        toolMode={toolMode}
        selectedFeatureCount={identifiedFeatures.length}
        hasMissingBuildingHeights={hasMissingBuildingHeights}
        isTechnicalMode={isTechnicalMode}
        onUpdateSettings={handleUpdateSettings}
        onEnableTechnicalMode={handleEnableTechnicalMode}
        onToggleIdentifyMode={handleToggleIdentifyMode}
        onClearSelection={handleClearSelection}
        onExplode={handleExplode}
        onStack={handleStack}
        onCameraPreset={handleCameraPreset}
        onExportPng={handleExportPng}
        onOpenExport3D={() => setExport3DOpen(true)}
      />

      {/* Área central: Viewport WebGL + Painel lateral CAMADAS 3D / INFORMAÇÕES DA FEIÇÃO */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="relative flex-1 min-w-0 h-full overflow-hidden">
          {/* Montagem WebGL isolada */}
          <div
            ref={mountRef}
            data-testid="exploded-webgl-mount"
            className={`absolute inset-0 h-full w-full ${
              toolMode === 'identify' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
            }`}
          />

          {/* Fallback limpo se WebGL não estiver disponível */}
          {webglError && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-100 p-6 dark:bg-slate-900">
              <div className="max-w-sm rounded-lg border border-amber-300 bg-white p-4 text-xs text-slate-700 shadow-sm dark:border-amber-800 dark:bg-slate-950 dark:text-slate-200">
                <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4" />
                  <span>Renderização WebGL indisponível</span>
                </div>
                <p className="mt-1.5 leading-relaxed">{webglError}</p>
              </div>
            </div>
          )}

          {/* HUD canto superior esquerdo: Identificação métrica & plano pré-MDT (sem backdrop-blur!) */}
          <div
            className={`pointer-events-none absolute top-3 left-3 max-w-xs rounded-md border px-2.5 py-2 text-[10px] shadow-xs ${
              settings.backgroundTheme === 'light'
                ? 'border-slate-200 bg-white text-slate-700'
                : 'border-slate-700 bg-slate-900 text-slate-200'
            }`}
          >
            <div className="font-semibold">
              {frame.isCircle && frame.circleRadiusMeters
                ? `Disco circular · Raio ${Math.round(frame.circleRadiusMeters)} m`
                : 'Disco poligonal exato da Área de Estudo'}
            </div>
            <div className="font-mono-tabular mt-0.5 text-slate-500 dark:text-slate-400">
              Origem local (0,0): {frame.originUtm.easting.toFixed(1)} E ·{' '}
              {frame.originUtm.northing.toFixed(1)} N (UTM 24S)
            </div>
            <div className="mt-0.5 text-slate-500 dark:text-slate-400">
              {terrainMeshData &&
              terrainMeshData.triangles.length > 0 &&
              (effectiveTerrainSettings.explodedTerrainVisible !== false ||
                settings.isolateTerrainOnly) ? (
                <>
                  <div>
                    TERRENO REAL · {terrainMeshData.source.name} (
                    {terrainMeshData.minElevationMeters?.toFixed(1)}–
                    {terrainMeshData.maxElevationMeters?.toFixed(1)} m)
                  </div>
                  <div className="font-mono-tabular text-[9.5px] text-slate-500 dark:text-slate-400">
                    Ref. vertical:{' '}
                    {(
                      terrainMeshData.referenceElevationMeters ??
                      terrainMeshData.minElevationMeters ??
                      0
                    ).toFixed(1)}{' '}
                    m · Exagero {effectiveTerrainSettings.explodedTerrainExaggeration.toFixed(1)}x
                    {settings.isolateTerrainOnly
                      ? ' · Terreno isolado'
                      : settings.alignLayersToTerrain
                        ? ' · Camadas alinhadas ao relevo'
                        : ''}
                  </div>
                </>
              ) : (
                'Superfície de referência plana (pré-MDT)'
              )}
            </div>
          </div>

          {/* HUD canto superior direito: Bússola Norte + Legenda de Eixos */}
          {settings.showAxes && (
            <div
              className={`pointer-events-none absolute top-3 right-3 flex items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-[10px] shadow-xs ${
                settings.backgroundTheme === 'light'
                  ? 'border-slate-200 bg-white text-slate-700'
                  : 'border-slate-700 bg-slate-900 text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1 font-semibold">
                <Compass
                  className="h-4 w-4 text-teal-700 dark:text-teal-400"
                  style={{transform: `rotate(${-azimuthDeg}deg)`}}
                />
                <span>Norte (-Z)</span>
              </div>
              <span className="font-mono-tabular text-red-600 dark:text-red-400">X+ Leste</span>
              <span className="font-mono-tabular text-blue-600 dark:text-blue-400">Y+ Elev.</span>
            </div>
          )}

          {/* Indicador de ferramenta ativa ou extrusão demonstrativa */}
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1.5">
            {toolMode === 'identify' && (
              <div className="rounded-md border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-950 shadow-xs dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                Ferramenta IDENTIFICAR FEIÇÃO ativa · Clique em qualquer objeto 3D (Ctrl + clique para multi-seleção)
              </div>
            )}
            {settings.buildingsDemoExtrusion && hasMissingBuildingHeights && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 shadow-xs dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                Modo demonstrativo ativo: edificações sem altura real exibidas com altura simulada de{' '}
                {settings.buildingsDemoHeightM} m.
              </div>
            )}
            {settings.alignLayersToTerrain &&
              !settings.isolateTerrainOnly &&
              !isTechnicalMode && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10.5px] font-medium text-amber-900 shadow-xs dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  Exagero ou separação visual ativos ({effectiveTerrainSettings.explodedTerrainExaggeration.toFixed(1)}x) — ative &quot;ANÁLISE TÉCNICA (1:1)&quot; para fidelidade altimétrica 1:1.
                </div>
              )}
          </div>
        </div>

        {/* Barra lateral direita com abas CAMADAS 3D, FEIÇÃO, SOL E SOMBRAS e VISIBILIDADE */}
        <aside className="flex h-full w-86 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
            <button
              type="button"
              onClick={() => setRightTab('layers')}
              className={`flex items-center justify-center gap-1 py-2.5 text-[10px] font-semibold border-b-2 transition-colors ${
                rightTab === 'layers'
                  ? 'border-teal-600 bg-white text-teal-700 dark:bg-slate-900 dark:text-teal-400'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="h-3 w-3 shrink-0" />
              <span>Camadas</span>
            </button>
            <button
              type="button"
              onClick={() => setRightTab('feature')}
              className={`flex items-center justify-center gap-1 py-2.5 text-[10px] font-semibold border-b-2 transition-colors ${
                rightTab === 'feature'
                  ? 'border-amber-500 bg-white text-amber-800 dark:bg-slate-900 dark:text-amber-300'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Info className="h-3 w-3 shrink-0" />
              <span>
                Feição{identifiedFeatures.length > 0 ? ` (${identifiedFeatures.length})` : ''}
              </span>
            </button>
            <button
              type="button"
              title="SOL E SOMBRAS"
              aria-label="Sol e Sombras"
              onClick={() => setRightTab('solar')}
              className={`flex items-center justify-center gap-1 py-2.5 text-[10px] font-semibold border-b-2 transition-colors ${
                rightTab === 'solar'
                  ? 'border-amber-600 bg-white text-amber-900 dark:bg-slate-900 dark:text-amber-300'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Sun className="h-3 w-3 shrink-0 text-amber-600" />
              <span>Sol</span>
            </button>
            <button
              type="button"
              title="VISIBILIDADE"
              onClick={() => setRightTab('visibility')}
              className={`flex items-center justify-center gap-1 py-2.5 text-[10px] font-semibold border-b-2 transition-colors ${
                rightTab === 'visibility'
                  ? 'border-emerald-600 bg-white text-emerald-900 dark:bg-slate-900 dark:text-emerald-300'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="h-3 w-3 shrink-0 text-emerald-600" />
              <span>Visib.</span>
            </button>
          </div>

          {rightTab === 'layers' ? (
            <ExplodedLayerPanel
              discs={discConfigs}
              settings={settings}
              selectedDiscId={selectedDiscId}
              onSelectDisc={setSelectedDiscId}
              onUpdateDisc={handleUpdateDisc}
              onMoveDiscOrder={handleMoveDiscOrder}
              onResetAllOffsets={handleResetAllOffsets}
              onUpdateSettings={handleUpdateSettings}
              onEnableTechnicalMode={handleEnableTechnicalMode}
              isTechnicalMode={isTechnicalMode}
              terrainSettings={effectiveTerrainSettings}
              terrainMeshData={terrainMeshData}
              terrainLoading={terrainLoading}
              terrainProgressPct={terrainProgressPct}
              terrainError={terrainError}
              onUpdateTerrainSettings={handleTerrainSettingsPatch}
              onToggleIsolateTerrain={handleToggleIsolateTerrain}
              onCancelTerrainLoad={() => {
                terrainAbortRef.current?.abort();
                setTerrainLoading(false);
              }}
              onRetryTerrainLoad={() => setTerrainRetryNonce((n) => n + 1)}
            />
          ) : rightTab === 'feature' ? (
            <ExplodedFeaturePanel
              selectedFeatures={identifiedFeatures}
              activeIndex={activeFeatureIdx}
              crs={crs}
              activeDemSource={activeDemSource}
              terrainMeshData={terrainMeshData}
              volumetryMode={settings.buildingVolumetryMode ?? 'absolute-cotamds'}
              terrainExaggeration={effectiveTerrainSettings.explodedTerrainExaggeration ?? 1}
              terrainOffsetY={effectiveTerrainSettings.explodedTerrainOffsetY ?? 0}
              alignLayersToTerrain={Boolean(settings.alignLayersToTerrain)}
              isExploded={Boolean(settings.isExploded)}
              discOffsetY={activeFeatureDiscOffsetY}
              explodedSeparationY={activeFeatureExplodedSeparationY}
              onSelectActiveIndex={setActiveFeatureIdx}
              onRemoveFeatureFromSelection={handleRemoveFeatureFromSelection}
              onClearSelection={handleClearSelection}
              onLocateIn2D={onLocateFeatureIn2D}
              onExportCsv={handleExportSelectedCsv}
              onMergeFetchedProperties={handleMergeFetchedProperties}
            />
          ) : rightTab === 'solar' ? (
            <div className="flex-1 overflow-y-auto p-3 gis-scroll">
              <SolarAnalysisPanel
                solarSettings={effectiveSolarSettings}
                solarPosition={solarPosition}
                referencePoint={solarReferencePoint}
                buildingStats={solarBuildingStats}
                preparedMetrics={solarPreparedMetrics}
                activeDemSource={activeDemSource}
                viewMode="3D-EXPLODED"
                shadowDiagnostics={solarShadowDiagnostics}
                explodedVerticalSeparationActive={
                  settings.isExploded ||
                  discConfigs.some((d) => Math.abs(d.offsetY) > 0.01) ||
                  Math.abs(effectiveTerrainSettings.explodedTerrainOffsetY ?? 0) > 0.01
                }
                onUpdateSolarSettings={handleSolarSettingsPatch}
                onActivateSolar={handleActivateSolarIn3D}
                onDeactivateSolar={handleDeactivateSolarIn3D}
                onSelectExplodedSolarMode={handleSelectExplodedSolarMode}
                onExportPng={handleExportSolarPngIn3D}
                onExportCsv={handleExportSolarCsvIn3D}
                onExportSvg={handleExportSolarSvgIn3D}
              />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 gis-scroll space-y-3 text-xs">
              <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                  Visibilidade na Cena 3D
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-emerald-800 dark:text-emerald-300">
                  A avaliação de visibilidade utiliza exclusivamente o DEM/MDT real com coordenadas métricas UTM 24S, sem distorção por separação vertical de discos.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSelectExplodedVisibilityMode('geographic')}
                    className={`rounded border px-2 py-1 text-[10.5px] font-semibold ${
                      effectiveVisibilitySettings.explodedVisibilityMode === 'geographic'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    Análise Técnica (1,0x)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectExplodedVisibilityMode('exploded-presentation')}
                    className={`rounded border px-2 py-1 text-[10.5px] font-semibold ${
                      effectiveVisibilitySettings.explodedVisibilityMode === 'exploded-presentation'
                        ? 'border-amber-600 bg-amber-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    Apresentação Explodida
                  </button>
                </div>
              </div>

              {(settings.isExploded ||
                (effectiveTerrainSettings.explodedTerrainExaggeration ?? 1) > 1.05 ||
                Math.abs(effectiveTerrainSettings.explodedTerrainOffsetY ?? 0) > 0.05) && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="font-semibold">Modo visual com separação/exagero ativo</div>
                  <p className="mt-0.5 leading-snug">
                    Para inspeção técnica fiel sem exagero vertical nem deslocamento entre discos, clique em &quot;Análise Técnica (1,0x)&quot;.
                  </p>
                </div>
              )}

              {losResult && (
                <div className="rounded-md border border-slate-200 p-2.5 dark:border-slate-800 space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Linha de Visada ativa
                  </div>
                  <div className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
                    Situação: {losResult.status === 'visible' ? 'VISÍVEL' : losResult.status === 'obstructed' ? 'OBSTRUÍDA' : 'INDETERMINADA'} · {losResult.horizontalDistanceMeters.toFixed(1)} m
                  </div>
                  {losResult.firstObstruction && (
                    <div className="text-[11px] text-red-700 dark:text-red-400">
                      1ª obstrução a {losResult.firstObstruction.distanceFromObserverMeters.toFixed(1)} m (+{losResult.firstObstruction.verticalInterferenceMeters.toFixed(2)} m)
                    </div>
                  )}
                </div>
              )}

              {viewshedResult && (
                <div className="rounded-md border border-slate-200 p-2.5 dark:border-slate-800 space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Viewshed ativo
                  </div>
                  <div className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
                    Raio {viewshedResult.radiusMeters} m · Visível:{' '}
                    {viewshedResult.stats.visibilityPercentOfEvaluated !== null
                      ? `${viewshedResult.stats.visibilityPercentOfEvaluated.toFixed(1)}%`
                      : 'Indisponível'}
                  </div>
                </div>
              )}

              {intervisibilityResult && (
                <div className="rounded-md border border-slate-200 p-2.5 dark:border-slate-800 space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Intervisibilidade ativa
                  </div>
                  <div className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300">
                    {intervisibilityResult.points.length} pontos · {intervisibilityResult.visiblePairCount} visíveis / {intervisibilityResult.obstructedPairCount} obstruídos
                  </div>
                </div>
              )}

              {!losResult && !viewshedResult && !intervisibilityResult && (
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Nenhuma análise de visibilidade calculada ainda. Volte ao Mapa 2D/3D na aba VISIBILIDADE para definir observador, alvo ou raio e gerar o cálculo.
                </p>
              )}

              <div className="flex flex-col gap-1.5 pt-1">
                {onExportVisibilityPng && (losResult || viewshedResult || intervisibilityResult) && (
                  <button
                    type="button"
                    onClick={() => {
                      const renderer = rendererRef.current;
                      const scene = sceneRef.current;
                      const cam = activeCamRef.current;
                      if (!renderer || !scene || !cam) return;
                      renderer.render(scene, cam);
                      onExportVisibilityPng(renderer.domElement);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Exportar PNG da Cena 3D
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBackTo2D}
                  className="rounded-md bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-600"
                >
                  Configurar Pontos no Mapa 2D/3D
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      <Export3DDialog
        open={export3DOpen}
        onClose={() => setExport3DOpen(false)}
        projectName={projectName}
        studyFeature={validStudyPoly}
        layers={layers}
        frame={frame}
        discs={discConfigs}
        datasetsByDiscId={computedSceneData.datasetsByDiscId}
        settings={settings}
        terrainSettings={effectiveTerrainSettings}
        terrainMeshData={terrainMeshData}
        activeDemSource={activeDemSource}
        onStatusMessage={onStatusMessage}
      />
    </section>
  );
};
