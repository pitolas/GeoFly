import type {
  BuildingDatumCompatibility,
  DemSourceConfig,
  ExplodedDiscConfig,
  Export3DComplexityEstimate,
  Export3DFeatureMappingEntry,
  Export3DFormat,
  Export3DGeoreferenceMetadata,
  Export3DLayerSummary,
  Export3DModelMode,
  Export3DOptions,
  TerrainMeshGridData,
} from '../types/geoarch';
import {
  checkVerticalDatumCompatibility,
  hasCotaMdsAttribute,
  inspectBuildingVolumetry,
} from './buildingVolumetry';
import type {DiscClippedDataset, LocalMetricFrame} from './explodedCoordinates';

export const EXPORT_3D_TERRAIN_LAYER_ID = 'layer-terrain-dem';
export const EXPORT_3D_INDIVIDUAL_NODE_THRESHOLD = 1500;
export const EXPORT_3D_HEAVY_TRIANGLE_THRESHOLD = 25000;
export const EXPORT_3D_HEAVY_OBJECT_THRESHOLD = 2500;

export function sanitizeExportFileName(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'geovix_modelo_3d';
}

export function buildExport3DFileBaseName(
  projectName: string,
  modelMode: Export3DModelMode,
): string {
  const base = sanitizeExportFileName(projectName || 'geovix');
  const suffix = modelMode === 'geographic-real' ? 'geografico_3d' : 'explodido_3d';
  return `${base}_${suffix}`;
}

export function estimateExport3DComplexity(params: {
  selectedLayerIds: string[];
  terrainMeshData: TerrainMeshGridData | null;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
  simplifyGeometry: boolean;
}): Export3DComplexityEstimate {
  const selectedSet = new Set(params.selectedLayerIds);
  let estimatedObjects = 0;
  let estimatedTriangles = 0;

  if (
    selectedSet.has(EXPORT_3D_TERRAIN_LAYER_ID) &&
    params.terrainMeshData &&
    params.terrainMeshData.triangles.length > 0
  ) {
    estimatedObjects += 1;
    const rawTris = params.terrainMeshData.triangles.length;
    estimatedTriangles += params.simplifyGeometry
      ? Math.max(200, Math.round(rawTris * 0.45))
      : rawTris;
  }

  for (const disc of params.discs) {
    if (!selectedSet.has(disc.id)) continue;
    const ds = params.datasetsByDiscId[disc.id];
    if (!ds) continue;

    const polyCount = ds.polygons.length;
    const lineCount = ds.lines.length;
    const ptCount = ds.points.length;

    estimatedObjects += polyCount + lineCount + ptCount;

    if (disc.domain === 'buildings') {
      // Média conservadora de ~24 triângulos por prisma edificado (reduzida se simplificada)
      estimatedTriangles += polyCount * (params.simplifyGeometry ? 14 : 24);
    } else {
      estimatedTriangles += polyCount * (params.simplifyGeometry ? 6 : 12);
    }

    for (const line of ds.lines) {
      const segs = Math.max(1, line.points.length - 1);
      estimatedTriangles += segs * 2;
    }

    if (disc.domain === 'trees') {
      // Tronco + duas copas dodecaédricas simplificadas
      estimatedTriangles += ptCount * 140;
    } else if (disc.domain === 'amenities') {
      estimatedTriangles += ptCount * 48;
    } else {
      estimatedTriangles += ptCount * 24;
    }
  }

  const heavyMemoryWarning =
    estimatedTriangles > EXPORT_3D_HEAVY_TRIANGLE_THRESHOLD ||
    estimatedObjects > EXPORT_3D_HEAVY_OBJECT_THRESHOLD;

  const warningMessage = heavyMemoryWarning
    ? `Modelo denso (~${estimatedObjects.toLocaleString('pt-BR')} objetos e ~${estimatedTriangles.toLocaleString('pt-BR')} triângulos). A serialização pode consumir memória elevada no navegador; recomenda-se manter o recorte pela Área de Estudo ou ativar a simplificação geométrica.`
    : null;

  return {
    estimatedObjects,
    estimatedTriangles,
    heavyMemoryWarning,
    warningMessage,
  };
}

export function buildExport3DMetadata(params: {
  projectName: string;
  options: Export3DOptions;
  frame: LocalMetricFrame;
  terrainMeshData: TerrainMeshGridData | null;
  activeDemSource: DemSourceConfig | null;
  verticalReferenceElevationM: number;
  terrainExaggerationApplied: number;
  discs: ExplodedDiscConfig[];
  datasetsByDiscId: Record<string, DiscClippedDataset>;
  layerSummaries: Export3DLayerSummary[];
  featureMapping: Export3DFeatureMappingEntry[];
}): Export3DGeoreferenceMetadata {
  const {
    projectName,
    options,
    frame,
    terrainMeshData,
    activeDemSource,
    verticalReferenceElevationM,
    terrainExaggerationApplied,
    discs,
    datasetsByDiscId,
    layerSummaries,
    featureMapping,
  } = params;

  const isSchematic = options.modelMode === 'exploded-visual';
  const effectiveDem = terrainMeshData?.source ?? activeDemSource ?? null;
  const demAvailable = Boolean(
    terrainMeshData &&
      terrainMeshData.status !== 'unavailable' &&
      terrainMeshData.triangles.length > 0,
  );

  let hasCotaMdsBuildings = false;
  for (const disc of discs) {
    if (disc.domain !== 'buildings') continue;
    const ds = datasetsByDiscId[disc.id];
    if (!ds) continue;
    if (ds.polygons.some((p) => hasCotaMdsAttribute(p.props))) {
      hasCotaMdsBuildings = true;
      break;
    }
  }

  const datumCheck = checkVerticalDatumCompatibility(effectiveDem);
  let compatibilityStatus: BuildingDatumCompatibility = 'not-applicable';
  let cotaMdsWarning: string | null = null;
  if (hasCotaMdsBuildings) {
    compatibilityStatus = demAvailable ? datumCheck.compatibility : 'unavailable';
    if (compatibilityStatus !== 'compatible') {
      cotaMdsWarning = datumCheck.note;
    }
  }

  let buildingsWithoutVolumetry = 0;
  let buildingsInvalidAltimetry = 0;
  for (const entry of featureMapping) {
    if (entry.exportedRepresentation !== 'omitted-no-volumetry') continue;
    if (entry.volumetryStatus === 'invalid-negative-or-zero') {
      buildingsInvalidAltimetry += 1;
    } else {
      buildingsWithoutVolumetry += 1;
    }
  }

  const schematicDisclaimer = isSchematic
    ? 'REPRESENTAÇÃO VISUAL ESQUEMÁTICA — não adequada para medições altimétricas ou análises técnicas'
    : null;

  const elevationFormula = isSchematic
    ? 'Não aplicável para medição técnica direta (vista explodida com separação/exagero/deslocamentos visuais artificiais).'
    : 'verticalReferenceElevationM + localY (válido em escala 1,0x do Modelo geográfico real)';

  const modelModeLabel =
    options.modelMode === 'geographic-real'
      ? 'Modo A — Modelo geográfico real (1,0x, sem separação artificial)'
      : 'Modo B — Modelo 3D Explodido (representação visual esquemática)';

  const georeferencingNote =
    'Arquivos GLB/glTF NÃO possuem georreferenciamento geoespacial nativo embutido no padrão Khronos glTF 2.0. Para recuperar as coordenadas reais SIRGAS 2000 / UTM Zona 24S (EPSG:31984) em Blender, Three.js ou gêmeos digitais, aplique originUtm e as fórmulas inversas registradas neste metadado.';

  return {
    schema: 'geovix-3d-georef-v1',
    application: 'GeoVix',
    exportedAt: new Date().toISOString(),
    projectName,
    format: options.format,
    modelMode: options.modelMode,
    modelModeLabel,
    isSchematicVisualRepresentation: isSchematic,
    schematicDisclaimer,
    nativeGlbGeoreferenced: false,
    georeferencingNote,
    crsHorizontal: 'EPSG:31984',
    crsHorizontalName: 'SIRGAS 2000 / UTM zone 24S',
    units: 'meters',
    axisConvention: {
      xPlus: 'East (+Easting UTM)',
      yPlus: 'Elevation (+Altitude)',
      zPlus: 'South (-Northing UTM)',
      northDirection: '-Z',
    },
    originUtm: {
      easting: Number(frame.originUtm.easting.toFixed(4)),
      northing: Number(frame.originUtm.northing.toFixed(4)),
      zone: frame.originUtm.zone,
    },
    originWgs84: [
      Number(frame.originWgs84[0].toFixed(7)),
      Number(frame.originWgs84[1].toFixed(7)),
    ],
    verticalReferenceElevationM: Number(verticalReferenceElevationM.toFixed(3)),
    terrainExaggerationApplied: Number(terrainExaggerationApplied.toFixed(3)),
    inverseTransformFormulas: {
      utmEasting: 'originUtm.easting + localX',
      utmNorthing: 'originUtm.northing - localZ',
      elevationMeters: elevationFormula,
    },
    demInfo: {
      available: demAvailable,
      sourceId: effectiveDem?.id ?? null,
      sourceName: effectiveDem?.name ?? null,
      modelKind: effectiveDem?.modelKind ?? null,
      verticalDatum: effectiveDem?.verticalDatum ?? null,
      nominalResolutionMeters: effectiveDem?.nominalResolutionMeters ?? null,
      effectiveResolutionMeters: terrainMeshData?.effectiveResolutionMeters ?? null,
      limitations: effectiveDem?.limitations ?? null,
      minElevationMeters: terrainMeshData?.minElevationMeters ?? null,
      maxElevationMeters: terrainMeshData?.maxElevationMeters ?? null,
    },
    cotaMdsCompatibility: {
      hasCotaMdsBuildings,
      originLabel: hasCotaMdsBuildings
        ? 'Edificações PMV (DadosAbertos · camada ID 20 · atributo cotaMDS)'
        : 'Sem edificações com atributo cotaMDS identificadas na seleção',
      compatibilityStatus,
      warning: cotaMdsWarning,
    },
    studyArea: {
      clippedToStudyArea: options.clipToStudyAreaOnly,
      isCircle: frame.isCircle,
      radiusMeters: frame.circleRadiusMeters,
      bboxMeters: {
        minX: Number(frame.bboxMeters.minX.toFixed(3)),
        maxX: Number(frame.bboxMeters.maxX.toFixed(3)),
        minZ: Number(frame.bboxMeters.minZ.toFixed(3)),
        maxZ: Number(frame.bboxMeters.maxZ.toFixed(3)),
        width: Number(frame.bboxMeters.width.toFixed(3)),
        depth: Number(frame.bboxMeters.depth.toFixed(3)),
      },
    },
    omittedCounts: {
      buildingsWithoutVolumetry,
      buildingsInvalidAltimetry,
      totalOmitted: buildingsWithoutVolumetry + buildingsInvalidAltimetry,
    },
    layers: layerSummaries,
    featureMapping,
  };
}

export function buildSceneRootExtras(
  metadata: Export3DGeoreferenceMetadata,
  includeGeographicMetadata: boolean,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    schema: metadata.schema,
    application: metadata.application,
    exportedAt: metadata.exportedAt,
    projectName: metadata.projectName,
    modelMode: metadata.modelMode,
    modelModeLabel: metadata.modelModeLabel,
    isSchematicVisualRepresentation: metadata.isSchematicVisualRepresentation,
    schematicDisclaimer: metadata.schematicDisclaimer,
    nativeGlbGeoreferenced: false,
    units: metadata.units,
  };

  if (!includeGeographicMetadata) {
    return base;
  }

  return {
    ...base,
    crsHorizontal: metadata.crsHorizontal,
    crsHorizontalName: metadata.crsHorizontalName,
    axisConvention: metadata.axisConvention,
    originUtm: metadata.originUtm,
    originWgs84: metadata.originWgs84,
    verticalReferenceElevationM: metadata.verticalReferenceElevationM,
    terrainExaggerationApplied: metadata.terrainExaggerationApplied,
    inverseTransformFormulas: metadata.inverseTransformFormulas,
    demInfo: metadata.demInfo,
    cotaMdsCompatibility: metadata.cotaMdsCompatibility,
    studyArea: metadata.studyArea,
    omittedCounts: metadata.omittedCounts,
  };
}

export function buildBuildingNodeExtras(params: {
  entry: Export3DFeatureMappingEntry;
  includeFeatureIds: boolean;
  includeGeographicMetadata: boolean;
}): Record<string, unknown> {
  const {entry, includeFeatureIds, includeGeographicMetadata} = params;
  const out: Record<string, unknown> = {
    domain: entry.domain,
    layerId: entry.layerId,
    layerName: entry.layerName,
    dataSourceLabel: entry.dataSourceLabel,
    arcgisLayerId: entry.arcgisLayerId,
    cotaMdsM: entry.cotaMdsM,
    terrainGroundElevationM: entry.terrainGroundElevationM,
    terrainBaseMinM: entry.terrainBaseMinM,
    terrainBaseMaxM: entry.terrainBaseMaxM,
    baseElevationM: entry.baseElevationM,
    topElevationM: entry.topElevationM,
    localBaseY: entry.localBaseY,
    localTopY: entry.localTopY,
    relativeHeightM: entry.relativeHeightM,
    volumetryStatus: entry.volumetryStatus,
    volumetryStatusLabel: entry.volumetryStatusLabel,
    footprintAreaM2: entry.footprintAreaM2,
  };

  if (includeFeatureIds) {
    out.objectId = entry.objectId;
    out.featureId = entry.featureId;
    out.pickKey = entry.pickKey;
  }

  if (includeGeographicMetadata) {
    out.crsHorizontal = 'EPSG:31984';
  }

  return out;
}

export function buildBuildingFeatureMappingEntry(params: {
  nodeName: string;
  disc: ExplodedDiscConfig;
  poly: DiscClippedDataset['polygons'][number];
  localBaseY: number | null;
  localTopY: number | null;
  referenceElevationM: number;
  exportedRepresentation: Export3DFeatureMappingEntry['exportedRepresentation'];
  omissionReason?: string;
  activeDemSource?: DemSourceConfig | null;
}): Export3DFeatureMappingEntry {
  const {
    nodeName,
    disc,
    poly,
    localBaseY,
    localTopY,
    referenceElevationM,
    exportedRepresentation,
    omissionReason,
    activeDemSource,
  } = params;

  const info = inspectBuildingVolumetry(poly.pickMeta.originalFeature, {
    activeDemSource,
  });

  const objectId =
    info.objectId ??
    (poly.props.OBJECTID !== undefined && poly.props.OBJECTID !== null
      ? String(poly.props.OBJECTID)
      : null);

  const terrainGround =
    poly.terrainBaseM ?? info.terrainBaseMeanM ?? null;
  const cotaMds = poly.cotaMdsM ?? info.cotaMdsM ?? null;
  const relH = poly.heightM ?? info.relativeHeightM ?? null;

  const baseElevationM =
    localBaseY !== null
      ? Number((referenceElevationM + localBaseY).toFixed(2))
      : terrainGround;
  const topElevationM =
    localTopY !== null
      ? Number((referenceElevationM + localTopY).toFixed(2))
      : cotaMds ?? (terrainGround !== null && relH !== null ? Number((terrainGround + relH).toFixed(2)) : null);

  return {
    nodeName,
    layerId: poly.pickMeta.layerId,
    layerName: poly.pickMeta.layerName,
    domain: disc.domain,
    objectId,
    featureId: poly.pickMeta.featureId,
    pickKey: poly.pickMeta.pickKey,
    dataSourceLabel: info.dataSourceLabel || poly.pickMeta.sourceName || disc.sourceLabel,
    arcgisLayerId:
      typeof poly.pickMeta.arcgisLayerId === 'number'
        ? poly.pickMeta.arcgisLayerId
        : null,
    cotaMdsM: cotaMds !== null ? Number(cotaMds.toFixed(2)) : null,
    terrainGroundElevationM:
      terrainGround !== null ? Number(terrainGround.toFixed(2)) : null,
    terrainBaseMinM:
      poly.terrainMinM !== undefined && poly.terrainMinM !== null
        ? Number(poly.terrainMinM.toFixed(2))
        : info.terrainBaseMinM,
    terrainBaseMaxM:
      poly.terrainMaxM !== undefined && poly.terrainMaxM !== null
        ? Number(poly.terrainMaxM.toFixed(2))
        : info.terrainBaseMaxM,
    baseElevationM,
    topElevationM,
    localBaseY: localBaseY !== null ? Number(localBaseY.toFixed(3)) : null,
    localTopY: localTopY !== null ? Number(localTopY.toFixed(3)) : null,
    relativeHeightM: relH !== null ? Number(relH.toFixed(2)) : null,
    volumetryStatus: poly.volumetryStatus ?? info.status ?? null,
    volumetryStatusLabel: info.statusLabel ?? null,
    footprintAreaM2:
      poly.pickMeta.originalAreaM2 !== null
        ? Number(poly.pickMeta.originalAreaM2.toFixed(2))
        : info.footprintAreaM2 !== null
          ? Number(info.footprintAreaM2.toFixed(2))
          : null,
    exportedRepresentation,
    omissionReason,
  };
}
