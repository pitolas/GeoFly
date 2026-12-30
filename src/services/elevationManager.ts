import type {
  DemModelKind,
  DemSourceConfig,
  ElevationSample,
  LocalMdtLayerConfig,
  Terrain3DSettings,
} from '../types/geoarch';
import {
  getLocalMdtDataset,
  buildDemSourceConfigForLocalMdt,
} from '../utils/localMdtProtocol';
import {
  sampleLocalMdtNativeBatch,
  sampleLocalMdtNativeCell,
  type LocalMdtRuntimeDataset,
} from '../utils/localMdtRaster';
import {
  queryBatchElevationsDem,
  queryPointElevationDem,
  resolveActiveDemSource,
  type BatchDemProgress,
  type BatchDemResult,
  type DemQueryOptions,
} from './elevationDem';

/**
 * Gerenciador central de fontes de elevação (Fase 9.2.7.1).
 * Unifica MDT GeoTIFF local (leitura nativa sob demanda) e DEM global (AWS Terrarium),
 * garantindo que nenhuma consulta seja atribuída silenciosamente à fonte errada.
 */

let registeredActiveLocalMdtId: string | null = null;

export function setActiveLocalMdtId(id: string | null): void {
  registeredActiveLocalMdtId = id;
}

export function getActiveLocalMdtId(): string | null {
  return registeredActiveLocalMdtId;
}

export function getActiveLocalMdtDataset(): LocalMdtRuntimeDataset | null {
  if (!registeredActiveLocalMdtId) return null;
  return getLocalMdtDataset(registeredActiveLocalMdtId) ?? null;
}

export interface ActiveElevationSourceDescriptor {
  kind: 'local-mdt' | 'global-dem' | 'none';
  id: string;
  name: string;
  modelKind: DemModelKind;
  nominalResolutionMeters: number | null;
  effectiveResolutionMeters: number | null;
  nativeReadAvailable: boolean;
  crsHorizontal: string;
  verticalDatum: string;
  verticalDatumDeclared: boolean;
  coverageBboxWgs84: [number, number, number, number] | null;
  noDataValue: number | null;
  demConfig: DemSourceConfig | null;
}

/**
 * Resolve a fonte ativa efetiva considerando o MDT local selecionado (useAsTerrain3d)
 * ou, caso contrário, o gerenciador DEM global existente (AWS Terrarium / custom).
 */
export function resolveActiveElevationSource(
  localMdtLayers: LocalMdtLayerConfig[],
  terrainSettings?: Partial<Terrain3DSettings>,
): ActiveElevationSourceDescriptor {
  const activeLayer = localMdtLayers.find((layer) => layer.useAsTerrain3d);
  if (activeLayer) {
    const ds = getLocalMdtDataset(activeLayer.id);
    if (ds) {
      const m = ds.metadata;
      const origRes = Number(Math.max(m.resolutionX, m.resolutionY).toFixed(2));
      const memRes = Number(
        Math.max(
          m.resolutionX * (m.originalWidth / Math.max(1, m.width)),
          m.resolutionY * (m.originalHeight / Math.max(1, m.height)),
        ).toFixed(2),
      );
      return {
        kind: 'local-mdt',
        id: `local-mdt-${ds.id}`,
        name: `MDT Local — ${m.fileName}`,
        modelKind: 'MDT',
        nominalResolutionMeters: origRes,
        effectiveResolutionMeters: ds.nativeSource ? origRes : memRes,
        nativeReadAvailable: Boolean(ds.nativeSource),
        crsHorizontal: m.horizontalCrsLabel,
        verticalDatum: m.verticalDatum,
        verticalDatumDeclared: m.verticalDatumDeclared,
        coverageBboxWgs84: m.bboxWgs84,
        noDataValue: m.noDataValue,
        demConfig: buildDemSourceConfigForLocalMdt(ds),
      };
    }
  }

  const globalDem = resolveActiveDemSource(terrainSettings);
  if (globalDem) {
    return {
      kind: 'global-dem',
      id: globalDem.id,
      name: globalDem.name,
      modelKind: globalDem.modelKind,
      nominalResolutionMeters: globalDem.nominalResolutionMeters,
      effectiveResolutionMeters: globalDem.nominalResolutionMeters,
      nativeReadAvailable: false,
      crsHorizontal: 'EPSG:3857 / WGS84 (tiles XYZ)',
      verticalDatum: globalDem.verticalDatum,
      verticalDatumDeclared: true,
      coverageBboxWgs84: null,
      noDataValue: null,
      demConfig: globalDem,
    };
  }

  return {
    kind: 'none',
    id: 'none',
    name: 'Nenhuma fonte altimétrica ativa',
    modelKind: 'DEM',
    nominalResolutionMeters: null,
    effectiveResolutionMeters: null,
    nativeReadAvailable: false,
    crsHorizontal: 'Indisponível',
    verticalDatum: 'Indisponível',
    verticalDatumDeclared: false,
    coverageBboxWgs84: null,
    noDataValue: null,
    demConfig: null,
  };
}

/**
 * Consulta pontual centralizada.
 * Quando um MDT local está selecionado e `!forceGlobalFallback`:
 *   - lê diretamente a célula nativa do GeoTIFF original (ex.: 1 m em EPSG:31984);
 *   - se estiver fora da cobertura ou sobre NoData, retorna `elevationMeters: null`
 *     com `canFallbackToGlobal: true` — SEM substituição silenciosa pelo AWS Terrarium.
 */
export async function queryCentralElevationPoint(
  lng: number,
  lat: number,
  options: {
    activeMdtDataset?: LocalMdtRuntimeDataset | null;
    terrainSettings?: Partial<Terrain3DSettings>;
    forceGlobalFallback?: boolean;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
  } = {},
): Promise<ElevationSample> {
  const timestamp = new Date().toISOString();
  const activeMdt =
    options.activeMdtDataset !== undefined
      ? options.activeMdtDataset
      : getActiveLocalMdtDataset();

  if (activeMdt && !options.forceGlobalFallback) {
    const m = activeMdt.metadata;
    const sourceLabel = `MDT Local — ${m.fileName}`;
    const res = await sampleLocalMdtNativeCell(activeMdt, lng, lat, {
      signal: options.signal,
    });

    if (res.coverageStatus === 'covered' && res.elevationMeters !== null) {
      return {
        lng,
        lat,
        elevationMeters: Number(res.elevationMeters.toFixed(3)),
        source: sourceLabel,
        activeSourceName: sourceLabel,
        timestamp,
        status: 'ok',
        sourceId: `local-mdt-${activeMdt.id}`,
        modelKind: 'MDT',
        resolutionMeters: res.effectiveResolutionMeters,
        verticalDatum: m.verticalDatum,
        verticalDatumDeclared: m.verticalDatumDeclared,
        attribution: m.horizontalCrsLabel,
        coverageStatus: 'covered',
        samplingMode: res.samplingMode,
        nativeCell: res.nativeCell,
        isFallbackSource: false,
        canFallbackToGlobal: false,
        limitations:
          res.samplingMode === 'native-geotiff'
            ? `Célula nativa lida diretamente do GeoTIFF original (sem quantização Terrarium). Resolução espacial não equivale à acurácia altimétrica.${!m.verticalDatumDeclared ? ' Referencial vertical não informado (não presumido como EGM96).' : ''}`
            : res.warning ??
              'Amostrado da grade em memória. Reanexe o arquivo .tif original para leitura na célula nativa.',
      };
    }

    return {
      lng,
      lat,
      elevationMeters: null,
      source: sourceLabel,
      activeSourceName: sourceLabel,
      timestamp,
      status: 'unavailable',
      sourceId: `local-mdt-${activeMdt.id}`,
      modelKind: 'MDT',
      resolutionMeters: res.effectiveResolutionMeters,
      verticalDatum: m.verticalDatum,
      verticalDatumDeclared: m.verticalDatumDeclared,
      attribution: m.horizontalCrsLabel,
      coverageStatus: res.coverageStatus,
      samplingMode: res.samplingMode,
      nativeCell: res.nativeCell,
      isFallbackSource: false,
      canFallbackToGlobal: true,
      error:
        res.coverageStatus === 'outside-coverage'
          ? `Ponto fora da cobertura do MDT ${m.fileName}. Nenhuma substituição silenciosa foi aplicada.`
          : `Valor NoData na posição clicada (${m.fileName}). Nenhuma substituição silenciosa foi aplicada.`,
      limitations: res.warning,
    };
  }

  // Consulta DEM global (AWS Terrarium / custom) — seja como fonte ativa, seja como alternativa explícita
  const globalDem = resolveActiveDemSource(options.terrainSettings);
  const sample = await queryPointElevationDem(lng, lat, {
    terrainSettings: options.terrainSettings,
    explicitSource: globalDem,
    signal: options.signal,
    fetchFn: options.fetchFn,
  });

  const isFallback = Boolean(activeMdt && options.forceGlobalFallback);
  return {
    ...sample,
    activeSourceName: activeMdt
      ? `MDT Local — ${activeMdt.metadata.fileName}`
      : sample.source,
    coverageStatus: sample.elevationMeters !== null ? 'covered' : 'unavailable',
    samplingMode: 'global-dem-tile',
    nativeCell: null,
    isFallbackSource: isFallback,
    canFallbackToGlobal: false,
    verticalDatumDeclared: true,
    datumWarning: isFallback
      ? 'Atenção: alternativa DEM global consultada manualmente. Evite comparar diretamente estas cotas com o MDT municipal sem confirmar se os referenciais verticais são compatíveis (MDT municipal não é presumido como EGM96).'
      : undefined,
  };
}

/**
 * Consulta em lote centralizada para Perfil Topográfico, Linha de Visada, Viewshed e Intervisibilidade.
 * Usa amostragem nativa sob demanda do MDT local quando ativo, preservando `null` em NoData/fora da cobertura
 * sem misturar silenciosamente dados do DEM global.
 */
export async function queryCentralElevationBatch(
  points: Array<[number, number]>,
  options: DemQueryOptions & {
    activeMdtDataset?: LocalMdtRuntimeDataset | null;
    forceGlobal?: boolean;
    onProgress?: (progress: BatchDemProgress) => void;
    preserveSubmeterForInterpolation?: boolean;
  } = {},
): Promise<BatchDemResult> {
  const activeMdt =
    options.forceGlobal
      ? null
      : options.activeMdtDataset !== undefined
        ? options.activeMdtDataset
        : getActiveLocalMdtDataset();

  if (activeMdt) {
    const batch = await sampleLocalMdtNativeBatch(activeMdt, points, {
      signal: options.signal,
      onProgress: (loaded, total) => {
        options.onProgress?.({
          loadedTiles: loaded,
          totalTiles: Math.max(1, total),
          sampledPoints: loaded,
          totalPoints: points.length,
        });
      },
    });
    const demCfg = buildDemSourceConfigForLocalMdt(activeMdt);
    return {
      elevations: batch.elevations,
      source: {
        ...demCfg,
        nominalResolutionMeters: batch.effectiveResolutionMeters,
      },
      zoomUsed: 0,
      effectiveResolutionMeters: batch.effectiveResolutionMeters,
      validCount: batch.validCount,
      failedTiles: 0,
      errorMessage:
        batch.validCount === 0
          ? `Nenhum ponto válido encontrado no MDT ${activeMdt.metadata.fileName} (${batch.noDataCount} NoData, ${batch.outsideCount} fora da cobertura).`
          : undefined,
    };
  }

  return queryBatchElevationsDem(points, options);
}
