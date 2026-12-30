import * as THREE from 'three';
import type {
  SolarAnalysisSettings,
  SolarDailyTrajectoryResult,
  SolarPositionInfo,
} from '../types/geoarch';
import type {LocalMetricFrame} from './explodedCoordinates';
import {disposeObject3DResources} from './explodedGeometryBuilder';

export interface SolarLightParams {
  enabled: boolean;
  isAboveHorizon: boolean;
  directionVector: THREE.Vector3;
  lightPosition: THREE.Vector3;
  targetPosition: THREE.Vector3;
  directionalColorHex: string;
  directionalIntensity: number;
  castShadow: boolean;
  shadowMapSize: number;
  shadowFrustumHalfExtent: number;
  shadowNear: number;
  shadowFar: number;
  shadowBias: number;
  shadowNormalBias: number;
  shadowRadius: number;
  ambientIntensity: number;
  environmentIntensity: number;
  rimIntensity: number;
  // Parâmetros para integração cartográfica MapLibre 3D
  mapLibreAzimuthDeg: number;
  mapLibrePolarDeg: number;
  mapLibreLightIntensity: number;
  hillshadeIlluminationDirectionDeg: number;
  hillshadeActiveFactor: number;
}

export function resolveSolarShadowMapSize(
  quality: SolarAnalysisSettings['shadowQuality'],
  isSoftwareGl: boolean,
): number {
  if (isSoftwareGl) {
    return quality === 'low' ? 512 : 1024;
  }
  if (quality === 'low') return 1024;
  if (quality === 'medium') return 2048;
  return 4096;
}

export function computeSolarLightParams(params: {
  solarSettings: SolarAnalysisSettings;
  position: SolarPositionInfo | null;
  frameRadiusMeters: number;
  terrainVisualHeightM: number;
  baseY: number;
  backgroundTheme: 'light' | 'dark';
  isSoftwareGl: boolean;
}): SolarLightParams {
  const {
    solarSettings,
    position,
    frameRadiusMeters,
    terrainVisualHeightM,
    baseY,
    backgroundTheme,
    isSoftwareGl,
  } = params;

  const r = Math.max(40, frameRadiusMeters);
  const midY = baseY + Math.max(0, terrainVisualHeightM * 0.45);
  const frustumHalf = Math.max(120, r * 1.32 + terrainVisualHeightM * 0.6);
  const lightDist = Math.max(500, r * 3.4 + terrainVisualHeightM * 2.0);
  const shadowNear = Math.max(8, lightDist - frustumHalf * 2.2);
  const shadowFar = lightDist + frustumHalf * 2.2;
  const shadowMapSize = resolveSolarShadowMapSize(solarSettings.shadowQuality, isSoftwareGl);
  const isLightTheme = backgroundTheme === 'light';

  const configuredSun =
    typeof solarSettings.sunIntensity === 'number' && Number.isFinite(solarSettings.sunIntensity)
      ? Math.max(0.2, Math.min(5, solarSettings.sunIntensity))
      : 2.6;
  const configuredAmbient =
    typeof solarSettings.ambientIntensity === 'number' &&
    Number.isFinite(solarSettings.ambientIntensity)
      ? Math.max(0, Math.min(1, solarSettings.ambientIntensity))
      : isLightTheme
        ? 0.24
        : 0.2;

  if (!solarSettings.enabled || !position) {
    return {
      enabled: false,
      isAboveHorizon: true,
      directionVector: new THREE.Vector3(260, 460, 220).normalize(),
      lightPosition: new THREE.Vector3(260, 460, 220),
      targetPosition: new THREE.Vector3(0, 0, 0),
      directionalColorHex: '#fff7ed',
      directionalIntensity: 1.6,
      castShadow: true,
      shadowMapSize: isSoftwareGl ? 1024 : 2048,
      shadowFrustumHalfExtent: Math.max(150, r * 1.6),
      shadowNear: 20,
      shadowFar: 2200,
      shadowBias: -0.0005,
      shadowNormalBias: 0.04,
      shadowRadius: 2,
      ambientIntensity: isLightTheme ? 0.65 : 0.45,
      environmentIntensity: isLightTheme ? 0.55 : 0.4,
      rimIntensity: 0.45,
      mapLibreAzimuthDeg: 315,
      mapLibrePolarDeg: 45,
      mapLibreLightIntensity: 0.35,
      hillshadeIlluminationDirectionDeg: 315,
      hillshadeActiveFactor: 1,
    };
  }

  const dirVec = new THREE.Vector3(
    position.sunVectorThree.x,
    position.sunVectorThree.y,
    position.sunVectorThree.z,
  );
  if (dirVec.lengthSq() < 1e-6) {
    dirVec.set(0, 1, 0);
  } else {
    dirVec.normalize();
  }

  const targetPosition = new THREE.Vector3(0, midY, 0);
  const lightPosition = targetPosition.clone().addScaledVector(dirVec, lightDist);

  // Sem luz solar direta e sem projeção de sombra quando o Sol estiver abaixo do horizonte
  if (!position.isAboveHorizon || position.altitudeDeg <= 0) {
    const nightAmb = solarSettings.showAmbientLight
      ? Math.min(0.24, Math.max(0.06, configuredAmbient * 0.55))
      : 0.04;
    return {
      enabled: true,
      isAboveHorizon: false,
      directionVector: dirVec,
      lightPosition,
      targetPosition,
      directionalColorHex: '#1e293b',
      directionalIntensity: 0,
      castShadow: false,
      shadowMapSize,
      shadowFrustumHalfExtent: frustumHalf,
      shadowNear,
      shadowFar,
      shadowBias: -0.00045,
      shadowNormalBias: Math.max(0.05, r * 0.0007),
      shadowRadius: 2,
      ambientIntensity: nightAmb,
      environmentIntensity: nightAmb * 0.7,
      rimIntensity: 0.03,
      mapLibreAzimuthDeg: position.azimuthNorthDeg,
      mapLibrePolarDeg: 85,
      mapLibreLightIntensity: 0.05,
      hillshadeIlluminationDirectionDeg: position.azimuthNorthDeg,
      hillshadeActiveFactor: 0,
    };
  }

  const lowSunGain =
    position.altitudeDeg < 12 ? 0.62 + (position.altitudeDeg / 12) * 0.38 : 1;
  const directionalIntensity = Number((configuredSun * lowSunGain).toFixed(3));
  const directionalColorHex =
    position.altitudeDeg < 12
      ? '#fdba74'
      : position.altitudeDeg < 28
        ? '#fde68a'
        : '#fffbeb';

  const effectiveAmbient = solarSettings.showAmbientLight ? configuredAmbient : 0.04;
  const effectiveEnv = solarSettings.showAmbientLight
    ? Math.min(0.32, configuredAmbient * 0.65)
    : 0.03;
  const effectiveRim = solarSettings.showAmbientLight
    ? Math.min(0.12, configuredAmbient * 0.22)
    : 0.01;

  return {
    enabled: true,
    isAboveHorizon: true,
    directionVector: dirVec,
    lightPosition,
    targetPosition,
    directionalColorHex,
    directionalIntensity,
    castShadow: Boolean(solarSettings.showShadows),
    shadowMapSize,
    shadowFrustumHalfExtent: frustumHalf,
    shadowNear,
    shadowFar,
    shadowBias: -0.00045,
    shadowNormalBias: Math.max(0.05, r * 0.0007),
    shadowRadius: 2,
    ambientIntensity: effectiveAmbient,
    environmentIntensity: effectiveEnv,
    rimIntensity: effectiveRim,
    mapLibreAzimuthDeg: position.azimuthNorthDeg,
    mapLibrePolarDeg: Math.max(5, Math.min(89, 90 - position.altitudeDeg)),
    mapLibreLightIntensity: Math.min(
      0.9,
      0.35 + Math.sin((position.altitudeDeg * Math.PI) / 180) * 0.5,
    ),
    hillshadeIlluminationDirectionDeg: position.azimuthNorthDeg,
    hillshadeActiveFactor: 1,
  };
}

export function applySolarLightingToThreeScene(opts: {
  scene: THREE.Scene;
  dirLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight?: THREE.DirectionalLight | null;
  params: SolarLightParams;
}): void {
  const {scene, dirLight, hemiLight, rimLight, params} = opts;

  dirLight.position.copy(params.lightPosition);
  dirLight.target.position.copy(params.targetPosition);
  dirLight.target.updateMatrixWorld();
  dirLight.color.set(params.directionalColorHex);
  dirLight.intensity = params.directionalIntensity;
  dirLight.castShadow = params.castShadow;

  if (
    dirLight.shadow.mapSize.x !== params.shadowMapSize ||
    dirLight.shadow.mapSize.y !== params.shadowMapSize
  ) {
    dirLight.shadow.mapSize.set(params.shadowMapSize, params.shadowMapSize);
    if (dirLight.shadow.map) {
      dirLight.shadow.map.dispose();
      dirLight.shadow.map = null;
    }
  }
  dirLight.shadow.bias = params.shadowBias;
  dirLight.shadow.normalBias = params.shadowNormalBias;
  dirLight.shadow.radius = params.shadowRadius;
  dirLight.shadow.camera.left = -params.shadowFrustumHalfExtent;
  dirLight.shadow.camera.right = params.shadowFrustumHalfExtent;
  dirLight.shadow.camera.top = params.shadowFrustumHalfExtent;
  dirLight.shadow.camera.bottom = -params.shadowFrustumHalfExtent;
  dirLight.shadow.camera.near = params.shadowNear;
  dirLight.shadow.camera.far = params.shadowFar;
  dirLight.shadow.camera.updateProjectionMatrix();

  hemiLight.intensity = params.ambientIntensity;
  scene.environmentIntensity = params.environmentIntensity;
  if (rimLight) {
    rimLight.intensity = params.rimIntensity;
  }
}

export interface SolarOverlayHandles {
  root: THREE.Group;
  sunSphere: THREE.Mesh;
  sunRayLine: THREE.Line;
  domeRadius: number;
  domeBaseY: number;
  centerTargetY: number;
}

export function clearGroupResources(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeObject3DResources(child);
  }
}

/**
 * Constrói a abóbada celeste 3D de trajetória solar sobre a Área de Estudo,
 * com arco diurno, marcadores de nascer/pôr/meio-dia solar, direção do Sol e orientação Norte (-Z).
 */
export function buildSolarOverlayScene(opts: {
  root: THREE.Group;
  frame: LocalMetricFrame;
  trajectory: SolarDailyTrajectoryResult;
  position: SolarPositionInfo;
  solarSettings: SolarAnalysisSettings;
  terrainBaseY: number;
  terrainVisualHeightM: number;
}): SolarOverlayHandles | null {
  const {
    root,
    frame,
    trajectory,
    position,
    solarSettings,
    terrainBaseY,
    terrainVisualHeightM,
  } = opts;

  clearGroupResources(root);

  if (!solarSettings.enabled) {
    root.visible = false;
    return null;
  }

  root.visible = true;
  const r = Math.max(40, frame.radiusMeters);
  const domeBaseY = terrainBaseY + Math.max(0, terrainVisualHeightM * 0.18);
  const domeRadius = Math.max(r * 1.18, terrainVisualHeightM * 1.35 + 45);
  const centerTargetY = terrainBaseY + terrainVisualHeightM * 0.35;

  const toDomePoint = (vec: {x: number; y: number; z: number}, clampZero = false) =>
    new THREE.Vector3(
      vec.x * domeRadius,
      domeBaseY + (clampZero ? Math.max(0, vec.y) : vec.y) * domeRadius,
      vec.z * domeRadius,
    );

  // 1. Anel discreto do horizonte local + marcas cardeais N (-Z) / L (+X) / S (+Z) / O (-X)
  if (solarSettings.showTrajectory) {
    const ringPts: THREE.Vector3[] = [];
    const segs = 72;
    for (let i = 0; i <= segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      ringPts.push(
        new THREE.Vector3(
          Math.cos(a) * domeRadius,
          domeBaseY + 0.15,
          Math.sin(a) * domeRadius,
        ),
      );
    }
    const ringGeom = new THREE.BufferGeometry().setFromPoints(ringPts);
    const ringLine = new THREE.Line(
      ringGeom,
      new THREE.LineBasicMaterial({
        color: '#64748b',
        transparent: true,
        opacity: 0.38,
      }),
    );
    ringLine.name = 'solar-horizon-ring';
    root.add(ringLine);

    // Marcador de Norte (-Z) no anel solar
    const northMarker = new THREE.Mesh(
      new THREE.ConeGeometry(Math.max(2.5, domeRadius * 0.025), Math.max(6, domeRadius * 0.06), 6),
      new THREE.MeshBasicMaterial({color: '#0f766e'}),
    );
    northMarker.rotation.x = -Math.PI / 2;
    northMarker.position.set(0, domeBaseY + 0.3, -domeRadius * 1.03);
    northMarker.name = 'solar-north-indicator';
    root.add(northMarker);

    // Arco diurno (altitude > 0)
    const daySegments: THREE.Vector3[][] = [];
    let currentDaySeg: THREE.Vector3[] = [];
    for (const pt of trajectory.points) {
      if (pt.isAboveHorizon) {
        currentDaySeg.push(toDomePoint(pt.sunVectorThree, false));
      } else if (currentDaySeg.length > 0) {
        daySegments.push(currentDaySeg);
        currentDaySeg = [];
      }
    }
    if (currentDaySeg.length > 0) daySegments.push(currentDaySeg);

    // Conecta nascer e pôr do sol nas pontas do arco diurno quando disponíveis
    for (const seg of daySegments) {
      if (seg.length < 2) continue;
      const g = new THREE.BufferGeometry().setFromPoints(seg);
      const dayLine = new THREE.Line(
        g,
        new THREE.LineBasicMaterial({
          color: '#f59e0b',
          transparent: true,
          opacity: 0.92,
        }),
      );
      dayLine.name = 'solar-daylight-trajectory';
      root.add(dayLine);
    }

    // Marcadores de Nascer, Pôr do Sol e Meio-Dia Solar
    const markerRadius = Math.max(2.6, domeRadius * 0.024);
    if (trajectory.sunrisePoint) {
      const srMesh = new THREE.Mesh(
        new THREE.SphereGeometry(markerRadius, 12, 12),
        new THREE.MeshBasicMaterial({color: '#fb923c'}),
      );
      srMesh.position.copy(toDomePoint(trajectory.sunrisePoint.sunVectorThree, true));
      srMesh.name = 'solar-sunrise-marker';
      root.add(srMesh);
    }
    if (trajectory.sunsetPoint) {
      const ssMesh = new THREE.Mesh(
        new THREE.SphereGeometry(markerRadius, 12, 12),
        new THREE.MeshBasicMaterial({color: '#ea580c'}),
      );
      ssMesh.position.copy(toDomePoint(trajectory.sunsetPoint.sunVectorThree, true));
      ssMesh.name = 'solar-sunset-marker';
      root.add(ssMesh);
    }
    if (trajectory.solarNoonPoint && trajectory.solarNoonPoint.isAboveHorizon) {
      const noonMesh = new THREE.Mesh(
        new THREE.SphereGeometry(markerRadius * 0.9, 12, 12),
        new THREE.MeshBasicMaterial({color: '#eab308'}),
      );
      noonMesh.position.copy(toDomePoint(trajectory.solarNoonPoint.sunVectorThree, true));
      noonMesh.name = 'solar-noon-marker';
      root.add(noonMesh);
    }
  }

  // 2. Esfera representando a posição instantânea do Sol + vetor de direção solar
  const sunPosVec = toDomePoint(position.sunVectorThree, false);
  const sunSphere = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(4.5, domeRadius * 0.042), 18, 18),
    new THREE.MeshBasicMaterial({
      color: position.isAboveHorizon ? '#facc15' : '#64748b',
      transparent: !position.isAboveHorizon,
      opacity: position.isAboveHorizon ? 1 : 0.55,
    }),
  );
  sunSphere.position.copy(sunPosVec);
  sunSphere.name = 'solar-sun-sphere';
  root.add(sunSphere);

  const rayGeom = new THREE.BufferGeometry().setFromPoints([
    sunPosVec,
    new THREE.Vector3(0, centerTargetY, 0),
  ]);
  const sunRayLine = new THREE.Line(
    rayGeom,
    new THREE.LineBasicMaterial({
      color: position.isAboveHorizon ? '#f59e0b' : '#64748b',
      transparent: true,
      opacity: position.isAboveHorizon ? 0.78 : 0.25,
    }),
  );
  sunRayLine.visible = Boolean(solarSettings.showSunDirection && position.isAboveHorizon);
  sunRayLine.name = 'solar-direction-ray';
  root.add(sunRayLine);

  return {
    root,
    sunSphere,
    sunRayLine,
    domeRadius,
    domeBaseY,
    centerTargetY,
  };
}

/**
 * Atualiza em tempo real apenas a posição do Sol e do raio direcional dentro da cena existente,
 * sem recriar geometrias nem reconstruir a curva do dia durante a animação temporal.
 */
export function updateSolarOverlayInstantPosition(
  handles: SolarOverlayHandles | null,
  position: SolarPositionInfo,
  showSunDirection: boolean,
): void {
  if (!handles) return;
  const sunPos = new THREE.Vector3(
    position.sunVectorThree.x * handles.domeRadius,
    handles.domeBaseY + position.sunVectorThree.y * handles.domeRadius,
    position.sunVectorThree.z * handles.domeRadius,
  );
  handles.sunSphere.position.copy(sunPos);
  const sunMat = handles.sunSphere.material as THREE.MeshBasicMaterial;
  sunMat.color.set(position.isAboveHorizon ? '#facc15' : '#64748b');
  sunMat.transparent = !position.isAboveHorizon;
  sunMat.opacity = position.isAboveHorizon ? 1 : 0.55;

  const posAttr = handles.sunRayLine.geometry.getAttribute('position') as
    | THREE.BufferAttribute
    | undefined;
  if (posAttr && posAttr.count >= 2) {
    posAttr.setXYZ(0, sunPos.x, sunPos.y, sunPos.z);
    posAttr.setXYZ(1, 0, handles.centerTargetY, 0);
    posAttr.needsUpdate = true;
    handles.sunRayLine.geometry.computeBoundingSphere();
  }
  handles.sunRayLine.visible = Boolean(showSunDirection && position.isAboveHorizon);
}
