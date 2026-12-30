import JSZip from 'jszip';
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import type {
  DemSourceConfig,
  Exploded3DSettings,
  ExplodedDiscConfig,
  Export3DFeatureMappingEntry,
  Export3DLayerSelectionItem,
  Export3DLayerSummary,
  Export3DModelMode,
  Export3DOptions,
  Export3DProgressState,
  Export3DResult,
  GeoLayer,
  Terrain3DSettings,
  TerrainMeshGridData,
} from '../types/geoarch';
import {computeDiscTargetY, buildExplodedDiscsAndDatasets, type DiscClippedDataset, type LocalMetricFrame, type LocalPolygonData} from './explodedCoordinates';
import {
  AMENITY_CATEGORY_COLORS,
  buildAmenityUnitGeometry,
  buildLineRibbonsGeometry,
  buildStudyPlateGeometries,
  createTreeCompositeUnitGeometries,
  disposeObject3DResources,
  localRingsToShape,
  resolvePolygonExtrusionSpan,
  safeMergeBufferGeometries,
  type TerrainDrapeFn,
} from './explodedGeometryBuilder';
import {
  buildBuildingFeatureMappingEntry,
  buildBuildingNodeExtras,
  buildExport3DFileBaseName,
  buildExport3DMetadata,
  buildSceneRootExtras,
  EXPORT_3D_INDIVIDUAL_NODE_THRESHOLD,
  EXPORT_3D_TERRAIN_LAYER_ID,
} from './export3DMetadata';
import {
  buildRealTerrainMeshObject,
  computeTerrainTargetY,
  decimateTerrainMeshGrid,
  sampleElevationFromTerrainMeshGrid,
} from './terrainMeshBuilder';

const INDIVIDUAL_GENERIC_POLYGON_THRESHOLD = 400;
const INDIVIDUAL_POINT_THRESHOLD = 800;

let activeExportInFlight = false;

export class Export3DCancelledError extends Error {
  constructor(message = 'Exportação 3D cancelada pelo usuário.') {
    super(message);
    this.name = 'Export3DCancelledError';
  }
}

export class Export3DConcurrencyError extends Error {
  constructor(
    message = 'Já existe uma exportação 3D em andamento. Aguarde a conclusão ou cancele antes de iniciar outra.',
  ) {
    super(message);
    this.name = 'Export3DConcurrencyError';
  }
}

export function isExport3DInFlight(): boolean {
  return activeExportInFlight;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Export3DCancelledError();
  }
}

function sanitizeNodeName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'objeto';
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface GeographicRealReadiness {
  demValid: boolean;
  demDatumCompatible: boolean;
  validVolumetricBuildingsCount: number;
  invalidOrMissingBuildingsCount: number;
  hasOtherVectorFeatures: boolean;
  canExportGeographicReal: boolean;
  warnings: string[];
  blockingReason: string | null;
}

export function evaluateGeographicRealReadiness(params: {
  terrainMeshData: TerrainMeshGridData | null;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
}): GeographicRealReadiness {
  const {terrainMeshData, discs, datasetsByDiscId} = params;
  const demValid = Boolean(
    terrainMeshData &&
      terrainMeshData.status !== 'unavailable' &&
      terrainMeshData.triangles.length > 0 &&
      terrainMeshData.minElevationMeters !== null,
  );
  const demDatumCompatible =
    demValid && terrainMeshData?.source.origin === 'vitoria-mdt-oficial';

  let validVolumetricBuildingsCount = 0;
  let invalidOrMissingBuildingsCount = 0;
  let hasOtherVectorFeatures = false;

  for (const disc of discs) {
    if (!disc.hasData) continue;
    const ds = datasetsByDiscId[disc.id];
    if (!ds) continue;
    if (disc.domain === 'buildings') {
      for (const poly of ds.polygons) {
        if (
          poly.volumetryStatus !== 'invalid-negative-or-zero' &&
          poly.heightM !== null &&
          poly.heightM > 0
        ) {
          validVolumetricBuildingsCount += 1;
        } else {
          invalidOrMissingBuildingsCount += 1;
        }
      }
    } else if (ds.totalFeatures > 0) {
      hasOtherVectorFeatures = true;
    }
  }

  const warnings: string[] = [];
  if (!demValid) {
    warnings.push(
      'DEM/MDT indisponível: o terreno não será exportado no Modelo geográfico real (não é gerado terreno plano sintético) e edificações baseadas em cotaMDS ficarão sem referência altimétrica de base.',
    );
  } else if (!demDatumCompatible && terrainMeshData) {
    warnings.push(
      `O DEM ativo (${terrainMeshData.source.name} · ${terrainMeshData.source.verticalDatum}) possui referencial vertical distinto da base municipal PMV. As cotas cotaMDS são preservadas, mas recomenda-se declarar essa limitação ao utilizar o modelo.`,
    );
  }

  if (invalidOrMissingBuildingsCount > 0) {
    warnings.push(
      `${invalidOrMissingBuildingsCount} edificação(ões) sem altura/cotaMDS válida ou com inconsistência altimétrica serão omitidas da volumetria no Modelo geográfico real e documentadas no JSON.`,
    );
  }

  const canExportGeographicReal =
    demValid || validVolumetricBuildingsCount > 0 || hasOtherVectorFeatures;

  const blockingReason = canExportGeographicReal
    ? null
    : 'Não existem dados geográficos 3D válidos suficientes (DEM/MDT ou feições geográficas carregadas) para gerar um Modelo geográfico real independente.';

  return {
    demValid,
    demDatumCompatible,
    validVolumetricBuildingsCount,
    invalidOrMissingBuildingsCount,
    hasOtherVectorFeatures,
    canExportGeographicReal,
    warnings,
    blockingReason,
  };
}

export function buildExportableLayersList(params: {
  modelMode: Export3DModelMode;
  terrainMeshData: TerrainMeshGridData | null;
  terrainSettings: Terrain3DSettings;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
}): Export3DLayerSelectionItem[] {
  const {modelMode, terrainMeshData, terrainSettings, discs, datasetsByDiscId} = params;
  const items: Export3DLayerSelectionItem[] = [];

  const demValid = Boolean(
    terrainMeshData &&
      terrainMeshData.status !== 'unavailable' &&
      terrainMeshData.triangles.length > 0 &&
      terrainMeshData.minElevationMeters !== null,
  );

  items.push({
    id: EXPORT_3D_TERRAIN_LAYER_ID,
    label: demValid && terrainMeshData
      ? `Terreno Real (${terrainMeshData.source.name})`
      : 'Terreno Real (DEM/MDT)',
    domain: 'terrain',
    isTerrain: true,
    hasData: demValid,
    featureCount: demValid && terrainMeshData ? terrainMeshData.triangles.length : 0,
    selected:
      demValid &&
      (modelMode === 'geographic-real' ||
        terrainSettings.explodedTerrainVisible !== false),
    disabled: !demValid,
    disabledReason: !demValid
      ? modelMode === 'geographic-real'
        ? 'DEM/MDT indisponível — o Modelo geográfico real não inventa superfície plana sintética.'
        : 'Terreno DEM/MDT ainda não carregado na cena.'
      : null,
    warningNote:
      demValid && terrainMeshData && terrainMeshData.source.origin !== 'vitoria-mdt-oficial'
        ? `Referencial ${terrainMeshData.source.verticalDatum} · Resolução ~${terrainMeshData.source.nominalResolutionMeters} m`
        : null,
    isUserLayer: false,
    color: '#9a7b4f',
    opacity: 1,
  });

  const orderedDiscs = [...discs].sort((a, b) => a.order - b.order);
  for (const disc of orderedDiscs) {
    if (!disc.hasData) continue;
    const ds = datasetsByDiscId[disc.id];
    const isBuildings = disc.domain === 'buildings';
    let validVolumetricCount = 0;
    let omittedCount = 0;

    if (isBuildings && ds) {
      for (const poly of ds.polygons) {
        if (
          poly.volumetryStatus !== 'invalid-negative-or-zero' &&
          poly.heightM !== null &&
          poly.heightM > 0
        ) {
          validVolumetricCount += 1;
        } else {
          omittedCount += 1;
        }
      }
    }

    const noValidBuildingsInGeoMode =
      modelMode === 'geographic-real' &&
      isBuildings &&
      validVolumetricCount === 0;

    const warningNote =
      modelMode === 'geographic-real' && isBuildings && omittedCount > 0
        ? validVolumetricCount > 0
          ? `${validVolumetricCount} volumétrica(s) válida(s) · ${omittedCount} sem cotaMDS/altura válida serão omitida(s)`
          : `Nenhuma edificação possui volumetria válida (cotaMDS/altura + terreno) — todas as ${omittedCount} seriam omitidas`
        : null;

    items.push({
      id: disc.id,
      label: disc.label,
      domain: disc.domain,
      isTerrain: false,
      hasData: disc.hasData,
      featureCount: disc.featureCount,
      selected: noValidBuildingsInGeoMode
        ? false
        : modelMode === 'geographic-real'
          ? true
          : disc.visible,
      disabled: noValidBuildingsInGeoMode,
      disabledReason: noValidBuildingsInGeoMode
        ? 'Sem altura ou cotaMDS+DEM válida para volumetria no Modelo geográfico real.'
        : null,
      warningNote,
      isUserLayer: disc.isUserLayer,
      color: disc.color,
      opacity: disc.opacity,
    });
  }

  return items;
}

function computeVisualDiscTargetYForExport(
  disc: ExplodedDiscConfig,
  allDiscs: ExplodedDiscConfig[],
  settings: Exploded3DSettings,
  terrainVisible: boolean,
  terrainTargetY: number,
): number {
  const isDraped = Boolean(
    settings.alignLayersToTerrain && terrainVisible && !settings.isolateTerrainOnly,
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
    return terrainTargetY + (effectiveRank + 1) * settings.globalSeparation + disc.offsetY;
  }
  const isVolumetricLayer =
    disc.domain === 'buildings' ||
    disc.domain === 'trees' ||
    disc.domain === 'amenities';
  const antiZFightingStep = isVolumetricLayer ? 0 : effectiveRank * 0.015;
  return terrainTargetY + antiZFightingStep + disc.offsetY;
}

function normalizeGeometryForExport(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!nonIdx.getAttribute('normal')) {
    nonIdx.computeVertexNormals();
  }
  if (nonIdx.getAttribute('uv')) {
    nonIdx.deleteAttribute('uv');
  }
  return nonIdx;
}

function countGeometryTriangles(geom: THREE.BufferGeometry): number {
  if (geom.index) {
    return Math.floor(geom.index.count / 3);
  }
  const pos = geom.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

export interface AssembledExportScene {
  scene: THREE.Scene;
  metadata: ReturnType<typeof buildExport3DMetadata>;
  exportedObjects: number;
  exportedTriangles: number;
}

export async function assembleExport3DScene(params: {
  projectName: string;
  options: Export3DOptions;
  studyFeature: Feature<Polygon | MultiPolygon>;
  layers: GeoLayer[];
  frame: LocalMetricFrame;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
  settings: Exploded3DSettings;
  terrainSettings: Terrain3DSettings;
  terrainMeshData: TerrainMeshGridData | null;
  activeDemSource: DemSourceConfig | null;
  signal?: AbortSignal;
  onProgress?: (state: Export3DProgressState) => void;
}): Promise<AssembledExportScene> {
  const {
    projectName,
    options,
    studyFeature,
    layers,
    frame,
    discs,
    datasetsByDiscId,
    settings,
    terrainSettings,
    terrainMeshData,
    activeDemSource,
    signal,
    onProgress,
  } = params;

  throwIfAborted(signal);
  const selectedSet = new Set(options.selectedLayerIds);
  const isGeoReal = options.modelMode === 'geographic-real';

  // Se clipToStudyAreaOnly == false ou simplifyGeometry == true, reconstrói datasets isolados sem mutar os da cena
  let effectiveFrame = frame;
  let effectiveDiscs = discs;
  let effectiveDatasets = datasetsByDiscId;

  if (!options.clipToStudyAreaOnly || options.simplifyGeometry) {
    const rebuilt = buildExplodedDiscsAndDatasets(
      layers,
      studyFeature,
      discs,
      terrainMeshData,
      {
        clipToStudyArea: options.clipToStudyAreaOnly,
        // ~0.000006 deg ≈ 0.65 m em Vitória
        simplifyToleranceDeg: options.simplifyGeometry ? 0.000006 : undefined,
      },
    );
    effectiveFrame = rebuilt.frame;
    effectiveDiscs = rebuilt.discs;
    effectiveDatasets = rebuilt.datasetsByDiscId;
  }

  let effectiveTerrainData = terrainMeshData;
  if (
    options.simplifyGeometry &&
    terrainMeshData &&
    terrainMeshData.triangles.length > 800
  ) {
    effectiveTerrainData = decimateTerrainMeshGrid(
      terrainMeshData,
      effectiveFrame,
      studyFeature,
    );
  }

  const demAvailable = Boolean(
    effectiveTerrainData &&
      effectiveTerrainData.status !== 'unavailable' &&
      effectiveTerrainData.triangles.length > 0 &&
      effectiveTerrainData.minElevationMeters !== null,
  );

  // Calcula referência vertical única da cena exportada
  let refElevM = 0;
  if (effectiveTerrainData && effectiveTerrainData.triangles.length > 0) {
    refElevM =
      typeof effectiveTerrainData.referenceElevationMeters === 'number' &&
      Number.isFinite(effectiveTerrainData.referenceElevationMeters)
        ? effectiveTerrainData.referenceElevationMeters
        : (effectiveTerrainData.minElevationMeters ?? 0);
  }

  const terrainExaggeration = isGeoReal
    ? 1.0
    : Math.max(
        1,
        Math.min(
          5,
          Number.isFinite(terrainSettings.explodedTerrainExaggeration)
            ? terrainSettings.explodedTerrainExaggeration
            : 1,
        ),
      );

  // Calcula total estimado de objetos para progresso real
  let totalObjects = 0;
  if (selectedSet.has(EXPORT_3D_TERRAIN_LAYER_ID) && demAvailable) {
    totalObjects += 1;
  }
  for (const disc of effectiveDiscs) {
    if (!selectedSet.has(disc.id) || !disc.hasData) continue;
    const ds = effectiveDatasets[disc.id];
    if (ds) totalObjects += ds.totalFeatures;
  }
  totalObjects = Math.max(1, totalObjects);
  let processedObjects = 0;

  onProgress?.({
    stage: 'preparing',
    label: 'Preparando geometrias...',
    processedObjects: 0,
    totalObjects,
  });

  const tempScene = new THREE.Scene();
  tempScene.name = sanitizeNodeName(`${projectName}_${options.modelMode}`);

  const layerSummaries: Export3DLayerSummary[] = [];
  const featureMapping: Export3DFeatureMappingEntry[] = [];
  let exportedObjectsCount = 0;
  let exportedTrianglesCount = 0;

  const neutralMaterial = !options.includeMaterialsAndColors
    ? new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide,
      })
    : null;

  try {
    // 1. Terreno DEM/MDT
    const includeTerrain = selectedSet.has(EXPORT_3D_TERRAIN_LAYER_ID) && demAvailable;
    let terrainVisualHeightM = 0;
    let terrainTargetY = 0;

    if (effectiveTerrainData && demAvailable) {
      let minE = Infinity;
      let maxE = -Infinity;
      for (const t of effectiveTerrainData.triangles) {
        if (t.e0 < minE) minE = t.e0;
        if (t.e1 < minE) minE = t.e1;
        if (t.e2 < minE) minE = t.e2;
        if (t.e0 > maxE) maxE = t.e0;
        if (t.e1 > maxE) maxE = t.e1;
        if (t.e2 > maxE) maxE = t.e2;
      }
      terrainVisualHeightM = Math.max(0, (maxE - refElevM) * terrainExaggeration);
      terrainTargetY = isGeoReal
        ? 0
        : computeTerrainTargetY({
            terrainVisualHeightM,
            isExploded: settings.isExploded,
            globalSeparation: settings.globalSeparation,
            explodedTerrainOffsetY: terrainSettings.explodedTerrainOffsetY ?? 0,
            alignLayersToTerrain: Boolean(settings.alignLayersToTerrain),
            isolateTerrainOnly: Boolean(settings.isolateTerrainOnly),
          });
    }

    if (includeTerrain && effectiveTerrainData) {
      throwIfAborted(signal);
      const builtTerrain = buildRealTerrainMeshObject(
        effectiveTerrainData,
        terrainExaggeration,
        {
          surfaceMode: 'solid',
          opacity: 1,
          showWireframe: false,
        },
      );
      if (builtTerrain) {
        const terrainGroup = new THREE.Group();
        terrainGroup.name = 'camada_terreno_real';
        terrainGroup.position.set(0, terrainTargetY, 0);

        // Clona geometria para manter isolamento completo e aplica material conforme opção
        const geomClone = builtTerrain.surfaceMesh.geometry.clone();
        if (!options.includeMaterialsAndColors && geomClone.getAttribute('color')) {
          geomClone.deleteAttribute('color');
        }
        const mat = options.includeMaterialsAndColors
          ? builtTerrain.surfaceMaterial.clone()
          : neutralMaterial!.clone();

        const terrainMesh = new THREE.Mesh(geomClone, mat);
        terrainMesh.name = 'terreno_dem_malha';
        if (options.includeGeographicMetadata) {
          terrainMesh.userData = {
            domain: 'terrain',
            sourceName: effectiveTerrainData.source.name,
            verticalDatum: effectiveTerrainData.source.verticalDatum,
            referenceElevationM: refElevM,
            exaggeration: terrainExaggeration,
            minElevationMeters: effectiveTerrainData.minElevationMeters,
            maxElevationMeters: effectiveTerrainData.maxElevationMeters,
          };
        }

        terrainGroup.add(terrainMesh);
        tempScene.add(terrainGroup);

        const triCount = countGeometryTriangles(geomClone);
        exportedObjectsCount += 1;
        exportedTrianglesCount += triCount;

        // Descarta objeto auxiliar builtTerrain imediatamente
        disposeObject3DResources(builtTerrain.group);

        layerSummaries.push({
          layerId: EXPORT_3D_TERRAIN_LAYER_ID,
          label: `Terreno Real (${effectiveTerrainData.source.name})`,
          domain: 'terrain',
          included: true,
          featureCount: 1,
          exportedObjectCount: 1,
          omittedCount: 0,
          flatCount: 0,
          extrudedCount: 0,
          exportedRepresentation: 'terrain-mesh',
          verticalOffsetAppliedM: Number(terrainTargetY.toFixed(3)),
          warnings:
            effectiveTerrainData.source.origin !== 'vitoria-mdt-oficial'
              ? [
                  `DEM com referencial vertical ${effectiveTerrainData.source.verticalDatum} (~${effectiveTerrainData.source.nominalResolutionMeters} m nominais).`,
                ]
              : [],
        });

        processedObjects += 1;
        onProgress?.({
          stage: 'building-geometry',
          label: 'Construindo terreno e camadas...',
          processedObjects,
          totalObjects,
        });
      }
    }

    // Função de drape para geometrias que precisam apoiar no terreno
    const terrainDrapeForExport: TerrainDrapeFn | undefined =
      demAvailable && effectiveTerrainData && (isGeoReal || settings.alignLayersToTerrain)
        ? (x: number, z: number) => {
            const elev = sampleElevationFromTerrainMeshGrid(effectiveTerrainData, x, z);
            return ((elev ?? refElevM) - refElevM) * terrainExaggeration;
          }
        : undefined;

    const orderedDiscs = [...effectiveDiscs].sort((a, b) => a.order - b.order);

    for (const disc of orderedDiscs) {
      throwIfAborted(signal);
      if (!selectedSet.has(disc.id) || !disc.hasData) continue;
      const ds = effectiveDatasets[disc.id];
      if (!ds) continue;

      const discTargetY = isGeoReal
        ? 0
        : computeVisualDiscTargetYForExport(
            disc,
            orderedDiscs,
            settings,
            includeTerrain,
            terrainTargetY,
          );

      const layerGroup = new THREE.Group();
      layerGroup.name = sanitizeNodeName(`camada_${disc.domain}_${disc.label}`);
      layerGroup.position.set(0, discTargetY, 0);

      if (options.includeGeographicMetadata) {
        layerGroup.userData = {
          discId: disc.id,
          domain: disc.domain,
          label: disc.label,
          sourceLabel: disc.sourceLabel,
          verticalOffsetAppliedM: Number(discTargetY.toFixed(3)),
        };
      }

      const layerMat = options.includeMaterialsAndColors
        ? new THREE.MeshStandardMaterial({
            color: new THREE.Color(disc.color),
            roughness: disc.domain === 'water' ? 0.25 : 0.62,
            metalness: disc.domain === 'water' ? 0.15 : 0.06,
            transparent: !isGeoReal && disc.opacity < 0.99,
            opacity: isGeoReal ? 1 : disc.opacity,
            side: THREE.DoubleSide,
          })
        : neutralMaterial!.clone();

      let layerExportedCount = 0;
      let layerOmittedCount = 0;
      let layerFlatCount = 0;
      let layerExtrudedCount = 0;
      const layerWarnings: string[] = [];

      // Em Modo B (Vista Explodida), preserva a placa base de recorte do disco quando não drapeada no terreno
      if (!isGeoReal && !terrainDrapeForExport) {
        const {plateGeometry} = buildStudyPlateGeometries(effectiveFrame, 0.45);
        const plateMat = options.includeMaterialsAndColors
          ? new THREE.MeshStandardMaterial({
              color: new THREE.Color(disc.color),
              roughness: 0.78,
              metalness: 0.04,
              transparent: true,
              opacity: Math.max(0.08, disc.opacity * 0.28),
              side: THREE.DoubleSide,
            })
          : neutralMaterial!.clone();
        const plateMesh = new THREE.Mesh(plateGeometry, plateMat);
        plateMesh.name = sanitizeNodeName(`placa_${disc.id}`);
        layerGroup.add(plateMesh);
        exportedTrianglesCount += countGeometryTriangles(plateGeometry);
      }

      const isBuildings = disc.domain === 'buildings';
      const hasAnyCustomHeight =
        disc.domain === 'custom' && ds.polygons.some((p) => p.heightM !== null);

      const useIndividualPolygons = isBuildings
        ? ds.polygons.length <= EXPORT_3D_INDIVIDUAL_NODE_THRESHOLD
        : ds.polygons.length <= INDIVIDUAL_GENERIC_POLYGON_THRESHOLD;

      if (!useIndividualPolygons && ds.polygons.length > 0) {
        layerWarnings.push(
          `Camada com ${ds.polygons.length} polígonos agrupada em malha única para compatibilidade e memória; identificação individual disponível na tabela featureMapping do JSON.`,
        );
      }

      const mergedPolyParts: THREE.BufferGeometry[] = [];
      const mergedPolyEntries: Export3DFeatureMappingEntry[] = [];

      for (let pIdx = 0; pIdx < ds.polygons.length; pIdx += 1) {
        if (pIdx > 0 && pIdx % 40 === 0) {
          throwIfAborted(signal);
          onProgress?.({
            stage: 'building-geometry',
            label: `Processando ${disc.label}...`,
            processedObjects,
            totalObjects,
          });
          await yieldToUi();
        }

        const poly: LocalPolygonData = ds.polygons[pIdx];
        processedObjects += 1;

        const shape = localRingsToShape(poly.rings);
        if (!shape) {
          layerOmittedCount += 1;
          continue;
        }

        const span = resolvePolygonExtrusionSpan(poly, {
          extrude: isBuildings || hasAnyCustomHeight,
          demoExtrusion: !isGeoReal && isBuildings && settings.buildingsDemoExtrusion,
          demoHeightM: settings.buildingsDemoHeightM,
          terrainDrape: terrainDrapeForExport,
          volumetryMode: isGeoReal
            ? 'absolute-cotamds'
            : settings.buildingVolumetryMode ?? 'absolute-cotamds',
          referenceElevationM: refElevM,
        });

        // No Modo A (Modelo geográfico real), edificações sem altura/cotaMDS válida são omitidas da volumetria e documentadas
        if (isGeoReal && isBuildings && span === null) {
          layerOmittedCount += 1;
          const reason =
            poly.volumetryStatus === 'invalid-negative-or-zero'
              ? 'Inconsistência altimétrica: cotaMDS menor ou igual à cota base do terreno.'
              : poly.volumetryStatus === 'terrain-unavailable'
                ? 'cotaMDS presente, porém sem altitude DEM válida na posição da edificação.'
                : 'Edificação sem atributo de altura ou cotaMDS válida; altura não inventada no Modelo geográfico real.';
          featureMapping.push(
            buildBuildingFeatureMappingEntry({
              nodeName: sanitizeNodeName(
                `edificacao_omitida_${poly.pickMeta.featureId}`,
              ),
              disc,
              poly,
              localBaseY: null,
              localTopY: null,
              referenceElevationM: refElevM,
              exportedRepresentation: 'omitted-no-volumetry',
              omissionReason: reason,
              activeDemSource,
            }),
          );
          continue;
        }

        let builtGeom: THREE.BufferGeometry | null = null;
        let localBaseY: number | null = null;
        let localTopY: number | null = null;

        if (span !== null) {
          try {
            const ext = new THREE.ExtrudeGeometry(shape, {
              depth: span.depth,
              bevelEnabled: false,
              curveSegments: 1,
            });
            ext.rotateX(-Math.PI / 2);
            ext.translate(0, span.baseY, 0);
            builtGeom = normalizeGeometryForExport(ext);
            ext.dispose();
            localBaseY = span.baseY;
            localTopY = span.baseY + span.depth;
            layerExtrudedCount += 1;
          } catch {
            builtGeom = null;
          }
        } else {
          try {
            const flatY = disc.domain === 'parcels' ? 0.03 : 0.04;
            const flat = new THREE.ShapeGeometry(shape, 1);
            flat.rotateX(-Math.PI / 2);
            if (terrainDrapeForExport) {
              const posAttr = flat.getAttribute('position');
              for (let v = 0; v < posAttr.count; v += 1) {
                const vx = posAttr.getX(v);
                const vz = posAttr.getZ(v);
                posAttr.setY(v, terrainDrapeForExport(vx, vz) + flatY);
              }
              posAttr.needsUpdate = true;
              flat.computeVertexNormals();
            } else {
              flat.translate(0, flatY, 0);
            }
            builtGeom = normalizeGeometryForExport(flat);
            flat.dispose();
            layerFlatCount += 1;
          } catch {
            builtGeom = null;
          }
        }

        if (!builtGeom) {
          layerOmittedCount += 1;
          continue;
        }

        const triCount = countGeometryTriangles(builtGeom);
        if (triCount === 0) {
          builtGeom.dispose();
          layerOmittedCount += 1;
          continue;
        }

        const rawId =
          poly.props.OBJECTID ?? poly.props.objectid ?? poly.pickMeta.featureId;
        const prefix = isBuildings
          ? 'edificacao_OBJECTID'
          : sanitizeNodeName(disc.domain);
        const nodeName = sanitizeNodeName(`${prefix}_${String(rawId)}_${pIdx + 1}`);

        const entry = buildBuildingFeatureMappingEntry({
          nodeName: useIndividualPolygons
            ? nodeName
            : sanitizeNodeName(`${disc.id}_agrupado`),
          disc,
          poly,
          localBaseY,
          localTopY,
          referenceElevationM: refElevM,
          exportedRepresentation: useIndividualPolygons
            ? 'individual-node'
            : 'merged-mesh-mapping',
          activeDemSource,
        });

        if (useIndividualPolygons) {
          const mesh = new THREE.Mesh(builtGeom, layerMat);
          mesh.name = nodeName;
          if (options.includeFeatureIds || options.includeGeographicMetadata) {
            mesh.userData = buildBuildingNodeExtras({
              entry,
              includeFeatureIds: options.includeFeatureIds,
              includeGeographicMetadata: options.includeGeographicMetadata,
            });
          }
          layerGroup.add(mesh);
          layerExportedCount += 1;
          exportedObjectsCount += 1;
          exportedTrianglesCount += triCount;
          featureMapping.push(entry);
        } else {
          mergedPolyParts.push(builtGeom);
          mergedPolyEntries.push(entry);
        }
      }

      if (!useIndividualPolygons && mergedPolyParts.length > 0) {
        const mergedGeom = safeMergeBufferGeometries(mergedPolyParts);
        for (const p of mergedPolyParts) p.dispose();
        if (mergedGeom) {
          const mergedMesh = new THREE.Mesh(mergedGeom, layerMat);
          mergedMesh.name = sanitizeNodeName(`${disc.id}_agrupado`);
          if (options.includeGeographicMetadata) {
            mergedMesh.userData = {
              discId: disc.id,
              domain: disc.domain,
              exportedRepresentation: 'merged-mesh-mapping',
              featureCount: mergedPolyEntries.length,
            };
          }
          layerGroup.add(mergedMesh);
          layerExportedCount += 1;
          exportedObjectsCount += 1;
          exportedTrianglesCount += countGeometryTriangles(mergedGeom);
          featureMapping.push(...mergedPolyEntries);
        }
      }

      // Linhas (Sistema viário, Hidrografia linear, Custom)
      if (ds.lines.length > 0) {
        throwIfAborted(signal);
        const roadBuilt = buildLineRibbonsGeometry(
          ds.lines,
          disc.lineWidthM,
          terrainDrapeForExport ? 0.14 : 0.05,
          terrainDrapeForExport,
        );
        processedObjects += ds.lines.length;
        if (roadBuilt.centerlineGeometry) {
          roadBuilt.centerlineGeometry.dispose();
        }
        if (roadBuilt.ribbonGeometry) {
          const ribbonMesh = new THREE.Mesh(roadBuilt.ribbonGeometry, layerMat);
          ribbonMesh.name = sanitizeNodeName(`malha_linhas_${disc.id}`);
          if (options.includeGeographicMetadata) {
            ribbonMesh.userData = {
              discId: disc.id,
              domain: disc.domain,
              lineFeatureCount: ds.lines.length,
              lineWidthM: disc.lineWidthM,
            };
          }
          layerGroup.add(ribbonMesh);
          layerExportedCount += 1;
          exportedObjectsCount += 1;
          exportedTrianglesCount += countGeometryTriangles(roadBuilt.ribbonGeometry);
        }
      }

      // Pontos (Árvores, Equipamentos públicos, Pontos do usuário)
      // IMPORTANTE: Nunca usar THREE.InstancedMesh aqui, pois o GLTFExporter adiciona
      // 'EXT_mesh_gpu_instancing' em extensionsRequired e quebra viewers glTF 2.0 padrão.
      // Compartilhamos unit BufferGeometry + Material entre THREE.Mesh individuais (deduplicação nativa no glTF).
      if (ds.points.length > 0) {
        const useIndividualPoints = ds.points.length <= INDIVIDUAL_POINT_THRESHOLD;

        if (disc.domain === 'trees') {
          const {trunkGeometry, canopyGeometry} = createTreeCompositeUnitGeometries();
          const trunkMat = options.includeMaterialsAndColors
            ? new THREE.MeshStandardMaterial({
                color: '#6b4f3a',
                roughness: 0.9,
                metalness: 0.02,
              })
            : layerMat;

          const trunkParts: THREE.BufferGeometry[] = [];
          const canopyParts: THREE.BufferGeometry[] = [];

          for (let idx = 0; idx < ds.points.length; idx += 1) {
            if (idx > 0 && idx % 60 === 0) {
              throwIfAborted(signal);
              await yieldToUi();
            }
            const pt = ds.points[idx];
            processedObjects += 1;
            const groundY = terrainDrapeForExport
              ? terrainDrapeForExport(pt.point.x, pt.point.z)
              : 0;
            const rotY = ((idx * 137.5) % 360) * (Math.PI / 180);

            if (useIndividualPoints) {
              const treeGroup = new THREE.Group();
              treeGroup.name = sanitizeNodeName(`arvore_${pt.pickMeta.featureId}_${idx + 1}`);
              treeGroup.position.set(pt.point.x, groundY + 0.02, pt.point.z);
              treeGroup.rotation.set(0, rotY, 0);
              treeGroup.scale.set(pt.treeCrownDiameterM, pt.treeHeightM, pt.treeCrownDiameterM);

              if (options.includeFeatureIds || options.includeGeographicMetadata) {
                treeGroup.userData = {
                  domain: 'trees',
                  featureId: options.includeFeatureIds ? pt.pickMeta.featureId : undefined,
                  species: pt.treeSpecies,
                  heightM: pt.treeHeightM,
                  crownDiameterM: pt.treeCrownDiameterM,
                };
              }

              const trunkMesh = new THREE.Mesh(trunkGeometry, trunkMat);
              trunkMesh.name = `${treeGroup.name}_tronco`;
              const canopyMesh = new THREE.Mesh(canopyGeometry, layerMat);
              canopyMesh.name = `${treeGroup.name}_copa`;
              treeGroup.add(trunkMesh, canopyMesh);
              layerGroup.add(treeGroup);

              layerExportedCount += 1;
              exportedObjectsCount += 1;
              exportedTrianglesCount +=
                countGeometryTriangles(trunkGeometry) +
                countGeometryTriangles(canopyGeometry);
            } else {
              const m = new THREE.Matrix4().compose(
                new THREE.Vector3(pt.point.x, groundY + 0.02, pt.point.z),
                new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
                new THREE.Vector3(pt.treeCrownDiameterM, pt.treeHeightM, pt.treeCrownDiameterM),
              );
              const tClone = trunkGeometry.clone().applyMatrix4(m);
              const cClone = canopyGeometry.clone().applyMatrix4(m);
              trunkParts.push(tClone);
              canopyParts.push(cClone);
            }
          }

          if (!useIndividualPoints) {
            const mergedTrunks = safeMergeBufferGeometries(trunkParts);
            const mergedCanopies = safeMergeBufferGeometries(canopyParts);
            for (const g of trunkParts) g.dispose();
            for (const g of canopyParts) g.dispose();
            trunkGeometry.dispose();
            canopyGeometry.dispose();

            if (mergedTrunks) {
              const m = new THREE.Mesh(mergedTrunks, trunkMat);
              m.name = sanitizeNodeName(`${disc.id}_troncos_agrupados`);
              layerGroup.add(m);
              exportedTrianglesCount += countGeometryTriangles(mergedTrunks);
            }
            if (mergedCanopies) {
              const m = new THREE.Mesh(mergedCanopies, layerMat);
              m.name = sanitizeNodeName(`${disc.id}_copas_agrupadas`);
              layerGroup.add(m);
              exportedTrianglesCount += countGeometryTriangles(mergedCanopies);
            }
            layerExportedCount += 1;
            exportedObjectsCount += 1;
          }
        } else if (disc.domain === 'amenities') {
          const geomByKind = new Map<string, THREE.BufferGeometry>();
          const matByKind = new Map<string, THREE.Material>();

          for (let idx = 0; idx < ds.points.length; idx += 1) {
            if (idx > 0 && idx % 60 === 0) {
              throwIfAborted(signal);
              await yieldToUi();
            }
            const pt = ds.points[idx];
            processedObjects += 1;
            let unitGeom = geomByKind.get(pt.amenityKind);
            if (!unitGeom) {
              unitGeom = buildAmenityUnitGeometry(pt.amenityKind);
              geomByKind.set(pt.amenityKind, unitGeom);
            }
            let mat = matByKind.get(pt.amenityKind);
            if (!mat) {
              mat = options.includeMaterialsAndColors
                ? new THREE.MeshStandardMaterial({
                    color: AMENITY_CATEGORY_COLORS[pt.amenityKind] ?? disc.color,
                    roughness: 0.48,
                    metalness: 0.14,
                  })
                : layerMat;
              matByKind.set(pt.amenityKind, mat);
            }

            const groundY = terrainDrapeForExport
              ? terrainDrapeForExport(pt.point.x, pt.point.z)
              : 0;
            const mesh = new THREE.Mesh(unitGeom, mat);
            mesh.name = sanitizeNodeName(
              `equipamento_${pt.amenityKind}_${pt.pickMeta.featureId}_${idx + 1}`,
            );
            mesh.position.set(pt.point.x, groundY + 0.03, pt.point.z);
            mesh.scale.set(1.25, 1.25, 1.25);
            if (options.includeFeatureIds || options.includeGeographicMetadata) {
              mesh.userData = {
                domain: 'amenities',
                amenityKind: pt.amenityKind,
                featureId: options.includeFeatureIds ? pt.pickMeta.featureId : undefined,
              };
            }
            layerGroup.add(mesh);
            layerExportedCount += 1;
            exportedObjectsCount += 1;
            exportedTrianglesCount += countGeometryTriangles(unitGeom);
          }
        } else {
          const markerGeom = new THREE.CylinderGeometry(1.1, 0.25, 3.6, 8);
          markerGeom.translate(0, 1.8, 0);
          for (let idx = 0; idx < ds.points.length; idx += 1) {
            const pt = ds.points[idx];
            processedObjects += 1;
            const groundY = terrainDrapeForExport
              ? terrainDrapeForExport(pt.point.x, pt.point.z)
              : 0;
            const mesh = new THREE.Mesh(markerGeom, layerMat);
            mesh.name = sanitizeNodeName(`ponto_${pt.pickMeta.featureId}_${idx + 1}`);
            mesh.position.set(pt.point.x, groundY + 0.03, pt.point.z);
            if (options.includeFeatureIds || options.includeGeographicMetadata) {
              mesh.userData = {
                domain: disc.domain,
                featureId: options.includeFeatureIds ? pt.pickMeta.featureId : undefined,
              };
            }
            layerGroup.add(mesh);
            layerExportedCount += 1;
            exportedObjectsCount += 1;
            exportedTrianglesCount += countGeometryTriangles(markerGeom);
          }
        }
      }

      if (layerGroup.children.length > 0) {
        tempScene.add(layerGroup);
      } else {
        layerMat.dispose();
      }

      layerSummaries.push({
        layerId: disc.id,
        label: disc.label,
        domain: disc.domain,
        included: layerGroup.children.length > 0,
        featureCount: ds.totalFeatures,
        exportedObjectCount: layerExportedCount,
        omittedCount: layerOmittedCount,
        flatCount: layerFlatCount,
        extrudedCount: layerExtrudedCount,
        exportedRepresentation:
          useIndividualPolygons || ds.points.length <= INDIVIDUAL_POINT_THRESHOLD
            ? 'individual-nodes'
            : 'merged-mesh',
        verticalOffsetAppliedM: Number(discTargetY.toFixed(3)),
        warnings: layerWarnings,
      });

      onProgress?.({
        stage: 'building-geometry',
        label: `Camada concluída: ${disc.label}`,
        processedObjects: Math.min(processedObjects, totalObjects),
        totalObjects,
      });
    }

    const metadata = buildExport3DMetadata({
      projectName,
      options,
      frame: effectiveFrame,
      terrainMeshData: effectiveTerrainData,
      activeDemSource,
      verticalReferenceElevationM: refElevM,
      terrainExaggerationApplied: terrainExaggeration,
      discs: effectiveDiscs,
      datasetsByDiscId: effectiveDatasets,
      layerSummaries,
      featureMapping,
    });

    tempScene.userData = buildSceneRootExtras(
      metadata,
      options.includeGeographicMetadata,
    );

    if (neutralMaterial) {
      neutralMaterial.dispose();
    }

    return {
      scene: tempScene,
      metadata,
      exportedObjects: exportedObjectsCount,
      exportedTriangles: exportedTrianglesCount,
    };
  } catch (err) {
    if (neutralMaterial) neutralMaterial.dispose();
    disposeObject3DResources(tempScene);
    throw err;
  }
}

export async function exportSceneTo3DModel(params: {
  projectName: string;
  options: Export3DOptions;
  studyFeature: Feature<Polygon | MultiPolygon>;
  layers: GeoLayer[];
  frame: LocalMetricFrame;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
  settings: Exploded3DSettings;
  terrainSettings: Terrain3DSettings;
  terrainMeshData: TerrainMeshGridData | null;
  activeDemSource: DemSourceConfig | null;
  signal?: AbortSignal;
  onProgress?: (state: Export3DProgressState) => void;
}): Promise<Export3DResult> {
  if (activeExportInFlight) {
    throw new Export3DConcurrencyError();
  }

  activeExportInFlight = true;
  const startedAt = Date.now();
  let assembledScene: THREE.Scene | null = null;

  try {
    throwIfAborted(params.signal);

    const assembled = await assembleExport3DScene(params);
    assembledScene = assembled.scene;

    if (assembled.exportedObjects === 0) {
      throw new Error(
        params.options.modelMode === 'geographic-real'
          ? 'Nenhuma geometria válida pôde ser construída para o Modelo geográfico real com as camadas selecionadas.'
          : 'Nenhuma geometria válida foi encontrada nas camadas selecionadas para exportação.',
      );
    }

    throwIfAborted(params.signal);
    params.onProgress?.({
      stage: 'serializing',
      label:
        params.options.format === 'glb'
          ? 'Serializando modelo binário GLB...'
          : 'Serializando modelo glTF + buffer .bin...',
      processedObjects: assembled.exportedObjects,
      totalObjects: assembled.exportedObjects,
    });
    await yieldToUi();

    const exporter = new GLTFExporter();
    const isBinary = params.options.format === 'glb';
    const rawExport = await exporter.parseAsync(assembled.scene, {
      binary: isBinary,
      trs: true,
      onlyVisible: false,
    });

    throwIfAborted(params.signal);
    params.onProgress?.({
      stage: 'generating-metadata',
      label: 'Gerando metadados de georreferenciamento e rastreabilidade...',
      processedObjects: assembled.exportedObjects,
      totalObjects: assembled.exportedObjects,
    });
    await yieldToUi();

    const baseName =
      params.options.fileBaseName ||
      buildExport3DFileBaseName(params.projectName, params.options.modelMode);

    const jsonText = JSON.stringify(assembled.metadata, null, 2);
    const jsonFileName = params.options.includeComplementaryJson
      ? `${baseName}_georreferenciamento.json`
      : null;
    const jsonBlob = params.options.includeComplementaryJson
      ? new Blob([jsonText], {type: 'application/json;charset=utf-8'})
      : null;

    let primaryFileName: string;
    let primaryBlob: Blob;

    if (isBinary) {
      if (!(rawExport instanceof ArrayBuffer)) {
        throw new Error('Falha na serialização binária GLB: saída inesperada do GLTFExporter.');
      }
      primaryFileName = `${baseName}.glb`;
      primaryBlob = new Blob([rawExport], {type: 'model/gltf-binary'});
    } else {
      const gltfJson = rawExport as Record<string, unknown>;
      const zip = new JSZip();
      let binBytes: Uint8Array | null = null;

      const buffers = gltfJson.buffers as Array<{uri?: string; byteLength?: number}> | undefined;
      if (Array.isArray(buffers) && buffers.length > 0 && typeof buffers[0]?.uri === 'string') {
        const uri = buffers[0].uri;
        const commaIdx = uri.indexOf(',');
        if (uri.startsWith('data:') && commaIdx >= 0) {
          const b64 = uri.slice(commaIdx + 1);
          binBytes = decodeBase64ToUint8Array(b64);
          buffers[0].uri = `${baseName}.bin`;
        }
      }

      zip.file(`${baseName}.gltf`, JSON.stringify(gltfJson, null, 2));
      if (binBytes) {
        zip.file(`${baseName}.bin`, binBytes);
      }
      if (jsonFileName) {
        zip.file(jsonFileName, jsonText);
      }

      primaryFileName = `${baseName}_gltf.zip`;
      primaryBlob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: {level: 6},
      });
    }

    throwIfAborted(params.signal);
    params.onProgress?.({
      stage: 'ready',
      label: 'Arquivo pronto para salvar.',
      processedObjects: assembled.exportedObjects,
      totalObjects: assembled.exportedObjects,
    });

    return {
      format: params.options.format,
      modelMode: params.options.modelMode,
      primaryFileName,
      primaryBlob,
      jsonFileName,
      jsonBlob,
      metadata: assembled.metadata,
      stats: {
        exportedObjects: assembled.exportedObjects,
        exportedTriangles: assembled.exportedTriangles,
        durationMs: Date.now() - startedAt,
        omittedFeatures: assembled.metadata.omittedCounts.totalOmitted,
      },
    };
  } catch (err) {
    if (err instanceof Export3DCancelledError || params.signal?.aborted) {
      params.onProgress?.({
        stage: 'cancelled',
        label: 'Exportação cancelada.',
        processedObjects: 0,
        totalObjects: 0,
      });
      throw err instanceof Export3DCancelledError ? err : new Export3DCancelledError();
    }
    const msg =
      err instanceof Error ? err.message : 'Erro desconhecido ao exportar o modelo 3D.';
    params.onProgress?.({
      stage: 'error',
      label: 'Erro durante a exportação 3D',
      processedObjects: 0,
      totalObjects: 0,
      errorMessage: msg,
    });
    throw err;
  } finally {
    if (assembledScene) {
      disposeObject3DResources(assembledScene);
    }
    activeExportInFlight = false;
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
