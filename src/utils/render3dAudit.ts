import type {
  BuildableEnvelopeResult,
  DemSourceConfig,
  LocalMdtLayerConfig,
  PlatformCutFillResult,
  PlatformLayerVisibility,
  SlopeLayerVisibility,
  SlopeModelResult,
  Terrain3DSettings,
  TerrainDiagnosticsState,
  ViewMode,
} from '../types/geoarch';

/**
 * Fase 9.2.8.1 — Auditoria e Consistência Altimétrica da Renderização 3D.
 *
 * Princípios:
 * - NÃO modifica nenhum motor de cálculo (nativeMdtZonalAnalysis, platformCutFill,
 *   slopeModeling, setbackAudit, buildableEnvelope3D, normativeRuleEngine).
 * - Exagero vertical é EXCLUSIVAMENTE visual: multiplica a elevação da base do terreno/plataforma
 *   para manter aderência à malha DEM exagerada do MapLibre, preservando a altura relativa 1× da edificação
 *   e mantendo intactos todos os valores numéricos (cotas, áreas, declividades e volumes).
 * - Nunca exibe valores fictícios quando alguma informação está indisponível.
 */

export const PLATFORM_SLAB_THICKNESS_M = 0.15;
export const ENVELOPE_ANTI_ZFIGHT_OFFSET_M = 0.02;

export type VerticalBaseSourceKind =
  | 'platform'
  | 'manual-ground'
  | 'lot-mdt-mean-visual'
  | 'zero-default';

export interface ExtrusionRenderMapping {
  /** Base numérica real (em metros, sem exagero visual). */
  numericBaseM: number;
  /** Altura relativa real da edificação (em metros, sem exagero visual). */
  numericRelativeHeightM: number;
  /** Altitude absoluta real do topo (base + altura relativa, sem exagero visual). */
  numericTopM: number;
  /** Fator de exagero vertical aplicado exclusivamente à representação visual da base. */
  effectiveExaggeration: number;
  /** Base visual passada ao MapLibre (`fill-extrusion-base`). */
  visualBaseM: number;
  /** Topo visual passado ao MapLibre (`fill-extrusion-height`). */
  visualTopM: number;
  /** Origem da base vertical adotada. */
  baseSource: VerticalBaseSourceKind;
  /** Indica se houve clamp visual por cota negativa (MapLibre fill-extrusion não aceita z < 0). */
  clampedNegativeBase: boolean;
  /** Folga anti-z-fighting visual aplicada sobre a plataforma (0 ou 0.02 m). */
  antiZFightOffsetM: number;
}

export interface PlatformSlabRenderMapping {
  numericElevationM: number;
  effectiveExaggeration: number;
  visualBaseM: number;
  visualTopM: number;
  clampedNegativeElevation: boolean;
}

export function resolveEffectiveTerrainExaggeration(params: {
  terrainSettings: Pick<Terrain3DSettings, 'enabled' | 'exaggeration'> | null | undefined;
  activeDemSource: Pick<DemSourceConfig, 'tileUrlTemplate'> | null | undefined;
  viewMode: ViewMode;
}): number {
  const {terrainSettings, activeDemSource, viewMode} = params;
  const enabled = Boolean(
    terrainSettings?.enabled &&
      activeDemSource &&
      activeDemSource.tileUrlTemplate &&
      viewMode !== '3D-EXPLODED',
  );
  if (!enabled) return 1;
  const raw = Number(terrainSettings?.exaggeration ?? 1);
  if (!Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(5, raw));
}

/**
 * Calcula a base e topo visuais da laje horizontal da plataforma em MapLibre `fill-extrusion`,
 * mantendo aderência exata à malha DEM quando o exagero vertical visual está ativo.
 */
export function computePlatformSlabVisualElevation(
  numericPlatformElevationM: number,
  effectiveExaggeration: number,
): PlatformSlabRenderMapping {
  const safeExag = Number.isFinite(effectiveExaggeration) && effectiveExaggeration >= 1
    ? Math.min(5, effectiveExaggeration)
    : 1;
  const scaledTop = numericPlatformElevationM * safeExag;
  const clampedNegativeElevation = scaledTop < 0;
  const visualTopM = Math.max(0.05, scaledTop);
  const visualBaseM = Math.max(0, visualTopM - PLATFORM_SLAB_THICKNESS_M);
  return {
    numericElevationM: numericPlatformElevationM,
    effectiveExaggeration: safeExag,
    visualBaseM: Number(visualBaseM.toFixed(4)),
    visualTopM: Number(visualTopM.toFixed(4)),
    clampedNegativeElevation,
  };
}

/**
 * Resolve a base vertical de referência para a extrusão 3D do envelope edificável.
 * Prioridade transparente:
 * 1. Plataforma horizontal simulada (`platformCutFillResult.platformElevationM`)
 * 2. Cota manual do terreno informada nos parâmetros do envelope (`groundElevationM !== 0`)
 * 3. Cota média real do lote no MDT ativo (apenas fallback visual quando Terreno 3D está ligado)
 * 4. 0 m (padrão plano quando não há plataforma nem MDT ativo)
 */
export function resolveEnvelopeVerticalBase(params: {
  platformElevationM: number | null | undefined;
  envelopeGroundElevationM: number;
  lotMeanMdtElevationM: number | null | undefined;
  terrainEnabled: boolean;
}): {baseM: number; source: VerticalBaseSourceKind} {
  const {platformElevationM, envelopeGroundElevationM, lotMeanMdtElevationM, terrainEnabled} = params;
  if (typeof platformElevationM === 'number' && Number.isFinite(platformElevationM)) {
    return {baseM: platformElevationM, source: 'platform'};
  }
  if (Number.isFinite(envelopeGroundElevationM) && Math.abs(envelopeGroundElevationM) > 1e-4) {
    return {baseM: envelopeGroundElevationM, source: 'manual-ground'};
  }
  if (
    terrainEnabled &&
    typeof lotMeanMdtElevationM === 'number' &&
    Number.isFinite(lotMeanMdtElevationM)
  ) {
    return {baseM: lotMeanMdtElevationM, source: 'lot-mdt-mean-visual'};
  }
  return {baseM: 0, source: 'zero-default'};
}

/**
 * Mapeia numericamente e visualmente a extrusão 3D do envelope:
 * - A base acompanha a superfície do terreno/plataforma exagerada (`baseM × E`)
 * - A altura relativa da edificação é mantida em escala `1×` (não distorce proporções do edifício!)
 * - Aplica micro-folga visual (+0.02 m) quando apoiada sobre a laje da plataforma para eliminar z-fighting.
 */
export function computeEnvelopeExtrusionVisualMapping(params: {
  numericBaseM: number;
  baseSource: VerticalBaseSourceKind;
  relativeFromM: number;
  relativeToM: number;
  effectiveExaggeration: number;
  onPlatformSlab: boolean;
}): ExtrusionRenderMapping {
  const safeExag = Number.isFinite(params.effectiveExaggeration) && params.effectiveExaggeration >= 1
    ? Math.min(5, params.effectiveExaggeration)
    : 1;
  const relHeight = Math.max(0, params.relativeToM - params.relativeFromM);
  const numericBaseM = params.numericBaseM + params.relativeFromM;
  const numericTopM = params.numericBaseM + params.relativeToM;

  const rawVisualBase = params.numericBaseM * safeExag + params.relativeFromM;
  const antiZFightOffsetM = params.onPlatformSlab ? ENVELOPE_ANTI_ZFIGHT_OFFSET_M : 0;
  const clampedNegativeBase = rawVisualBase + antiZFightOffsetM < 0;
  const visualBaseM = Math.max(0, rawVisualBase + antiZFightOffsetM);
  const visualTopM = Math.max(visualBaseM + 0.01, visualBaseM + relHeight);

  return {
    numericBaseM: Number(numericBaseM.toFixed(3)),
    numericRelativeHeightM: Number(relHeight.toFixed(3)),
    numericTopM: Number(numericTopM.toFixed(3)),
    effectiveExaggeration: safeExag,
    visualBaseM: Number(visualBaseM.toFixed(4)),
    visualTopM: Number(visualTopM.toFixed(4)),
    baseSource: params.baseSource,
    clampedNegativeBase,
    antiZFightOffsetM,
  };
}

export interface Diagnostic3DAlert {
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

export interface Diagnostic3DSnapshot {
  activeMdtName: string | null;
  activeMdtOrigin: string | null;
  isLocalMdtActive: boolean;
  originalResolutionText: string | null;
  visualResolutionText: string | null;
  nativeHandleStatus: 'attached' | 'missing-reattach' | 'not-applicable';
  horizontalCrs: string | null;
  verticalDatumStatus: string;
  verticalDatumDeclared: boolean;
  platformElevationM: number | null;
  envelopeHeightM: number | null;
  envelopeBaseM: number | null;
  envelopeBaseSource: VerticalBaseSourceKind | null;
  envelopeTopAltitudeM: number | null;
  envelopeGeometryMode: string | null;
  effectiveExaggeration: number;
  terrainEnabled: boolean;
  layersState: Array<{label: string; active: boolean; detail?: string}>;
  alerts: Diagnostic3DAlert[];
}

export function buildDiagnostic3DSnapshot(params: {
  viewMode: ViewMode;
  terrainSettings: Terrain3DSettings;
  activeDemSource: DemSourceConfig | null;
  terrainDiagnostics: TerrainDiagnosticsState | null;
  preferredLocalMdtLayer: LocalMdtLayerConfig | null;
  hasNativeMdtHandle: boolean;
  buildableEnvelopeResult: BuildableEnvelopeResult | null;
  buildableEnvelopeVisible: boolean;
  envelopeGroundElevationM: number;
  lotMeanMdtElevationM: number | null;
  platformCutFillResult: PlatformCutFillResult | null;
  platformLayerVisibility?: PlatformLayerVisibility;
  slopeModelResult: SlopeModelResult | null;
  slopeLayerVisibility?: SlopeLayerVisibility;
  setbackAuditActive?: boolean;
  setbackAuditVisible?: boolean;
}): Diagnostic3DSnapshot {
  const {
    viewMode,
    terrainSettings,
    activeDemSource,
    terrainDiagnostics,
    preferredLocalMdtLayer,
    hasNativeMdtHandle,
    buildableEnvelopeResult,
    buildableEnvelopeVisible,
    envelopeGroundElevationM,
    lotMeanMdtElevationM,
    platformCutFillResult,
    platformLayerVisibility,
    slopeModelResult,
    slopeLayerVisibility,
    setbackAuditActive = false,
    setbackAuditVisible = false,
  } = params;

  const isLocalMdtActive = Boolean(activeDemSource?.id.startsWith('local-mdt-'));
  const localMeta = preferredLocalMdtLayer?.metadata ?? null;
  const effectiveExag = resolveEffectiveTerrainExaggeration({
    terrainSettings,
    activeDemSource,
    viewMode,
  });

  const alerts: Diagnostic3DAlert[] = [];

  // Resolução espacial original vs visualização
  let originalResolutionText: string | null = null;
  let visualResolutionText: string | null = null;
  if (isLocalMdtActive && localMeta) {
    originalResolutionText = `${localMeta.resolutionX.toFixed(2)} × ${localMeta.resolutionY.toFixed(2)} m (${localMeta.originalWidth.toLocaleString('pt-BR')} × ${localMeta.originalHeight.toLocaleString('pt-BR')} px)`;
    const approxVisX =
      localMeta.width > 0
        ? (localMeta.resolutionX * localMeta.originalWidth) / localMeta.width
        : localMeta.resolutionX;
    const approxVisY =
      localMeta.height > 0
        ? (localMeta.resolutionY * localMeta.originalHeight) / localMeta.height
        : localMeta.resolutionY;
    visualResolutionText = `${approxVisX.toFixed(2)} × ${approxVisY.toFixed(2)} m (${localMeta.width.toLocaleString('pt-BR')} × ${localMeta.height.toLocaleString('pt-BR')} px${localMeta.downsampledForMemory ? ' · grade reduzida' : ''})`;
  } else if (activeDemSource) {
    originalResolutionText = `~${activeDemSource.nominalResolutionMeters} m (nominal da fonte)`;
    visualResolutionText = `Tiles raster-dem (maxzoom ${activeDemSource.maxZoom})`;
  }

  // Handle nativo GeoTIFF
  const nativeHandleStatus: Diagnostic3DSnapshot['nativeHandleStatus'] = !isLocalMdtActive
    ? 'not-applicable'
    : hasNativeMdtHandle
      ? 'attached'
      : 'missing-reattach';

  if (nativeHandleStatus === 'missing-reattach') {
    alerts.push({
      severity: 'warning',
      code: 'NATIVE_HANDLE_MISSING',
      message:
        'O GeoTIFF original não está anexado nesta sessão (reanexe o arquivo após recarregar a página para análises nativas de 1 m). A visualização 3D usa a grade reduzida em memória.',
    });
  }

  // Referencial horizontal e vertical
  const horizontalCrs = isLocalMdtActive
    ? (localMeta?.horizontalCrsLabel ?? localMeta?.horizontalEpsg ?? 'Não informado')
    : activeDemSource
      ? 'EPSG:3857 / EPSG:4326 (tiles web)'
      : null;

  const verticalDatumDeclared = isLocalMdtActive
    ? Boolean(localMeta?.verticalDatumDeclared)
    : Boolean(activeDemSource?.verticalDatum && !activeDemSource.verticalDatum.toLowerCase().includes('não informado'));

  const verticalDatumStatus = isLocalMdtActive
    ? localMeta?.verticalDatum ?? 'Não informado no GeoTIFF (não presumido)'
    : activeDemSource?.verticalDatum ?? 'Indisponível';

  if (isLocalMdtActive && !verticalDatumDeclared) {
    alerts.push({
      severity: 'info',
      code: 'VERTICAL_DATUM_UNDECLARED',
      message:
        'Datum vertical não informado nos metadados do GeoTIFF municipal. Não misture estas cotas com fontes externas (ex.: AWS Terrarium) sem transformação vertical documentada.',
    });
  }

  // Alerta explícito de mistura potencial de fontes (plataforma/taludes em MDT local vs terreno 3D em DEM externo)
  if (
    platformCutFillResult &&
    activeDemSource &&
    !isLocalMdtActive &&
    terrainSettings.enabled
  ) {
    alerts.push({
      severity: 'warning',
      code: 'MIXED_ELEVATION_SOURCES',
      message:
        'A plataforma foi calculada com MDT local, mas o Terreno 3D ativo usa uma fonte externa. As cotas podem divergir por ausência de transformação vertical comum.',
    });
  }

  // Base vertical, altura e topo absoluto do envelope
  const platformElevationM = platformCutFillResult ? platformCutFillResult.platformElevationM : null;
  let envelopeBaseM: number | null = null;
  let envelopeBaseSource: VerticalBaseSourceKind | null = null;
  let envelopeHeightM: number | null = null;
  let envelopeTopAltitudeM: number | null = null;
  let envelopeGeometryMode: string | null = null;

  if (buildableEnvelopeResult) {
    const resolvedBase = resolveEnvelopeVerticalBase({
      platformElevationM,
      envelopeGroundElevationM,
      lotMeanMdtElevationM,
      terrainEnabled: Boolean(terrainSettings.enabled && activeDemSource),
    });
    envelopeBaseM = Number(resolvedBase.baseM.toFixed(2));
    envelopeBaseSource = resolvedBase.source;
    envelopeGeometryMode =
      buildableEnvelopeResult.activeGeometryMode === 'adjusted-to-tp'
        ? 'Implantação ajustada à TO/TP'
        : 'Envelope geométrico bruto (afastamentos)';

    // Extrai a altura relativa real a partir da geometria ativa renderizada
    const feats = buildableEnvelopeResult.mapGeoJson.envelopes.features;
    if (feats.length > 0) {
      let maxRelTop = 0;
      for (const f of feats) {
        const rawTop = Number(f.properties?._env_height_m ?? 0);
        const relTop = Math.max(0, rawTop - envelopeGroundElevationM);
        if (relTop > maxRelTop) maxRelTop = relTop;
      }
      envelopeHeightM = Number(maxRelTop.toFixed(2));
      envelopeTopAltitudeM = Number((envelopeBaseM + envelopeHeightM).toFixed(2));
    }

    if (resolvedBase.source === 'zero-default' && terrainSettings.enabled && activeDemSource) {
      alerts.push({
        severity: 'warning',
        code: 'ENVELOPE_BASE_ZERO_ON_TERRAIN',
        message:
          'O Terreno 3D está ativo, mas o envelope não possui plataforma nem cota base do lote definida (usando 0 m). Calcule a plataforma ou defina a cota de terreno.',
      });
    }
    if (resolvedBase.source === 'lot-mdt-mean-visual') {
      alerts.push({
        severity: 'info',
        code: 'ENVELOPE_VISUAL_MDT_BASE',
        message: `Sem plataforma definida: envelope apoiado visualmente na cota média do lote no MDT (${envelopeBaseM.toFixed(2)} m). Calcule a plataforma para modelar corte/aterro.`,
      });
    }
  }

  // Cota negativa clampada visualmente pelo MapLibre
  if (platformElevationM !== null && platformElevationM * effectiveExag < 0) {
    alerts.push({
      severity: 'warning',
      code: 'NEGATIVE_PLATFORM_CLAMPED',
      message: `Cota da plataforma (${platformElevationM.toFixed(2)} m) é negativa. O MapLibre limita fill-extrusion a z ≥ 0 m na visualização; os cálculos numéricos permanecem preservados.`,
    });
  }

  // Exagero vertical visual > 1x
  if (effectiveExag > 1.01) {
    alerts.push({
      severity: 'info',
      code: 'VISUAL_EXAGGERATION_ACTIVE',
      message: `Exagero vertical visual de ${effectiveExag.toFixed(1)}× ativo. Aplicado ao relevo DEM e à base da plataforma/envelope (mantendo altura relativa 1× da edificação). Não altera cotas, áreas, declividades ou volumes.`,
    });
  }

  // NoData visual nos tiles Terrarium locais
  if (isLocalMdtActive && localMeta && localMeta.noDataPixelCount > 0) {
    alerts.push({
      severity: 'info',
      code: 'NODATA_VISUAL_FILL',
      message: `O MDT possui ${localMeta.noDataPixelCount.toLocaleString('pt-BR')} px NoData na grade de visualização (preenchidos apenas visualmente no tile Terrarium para evitar picos no WebGL). Nas análises numéricas, NoData nunca é interpolado.`,
    });
  }

  if (terrainDiagnostics && terrainDiagnostics.errors.length > 0) {
    alerts.push({
      severity: 'error',
      code: 'TERRAIN_RUNTIME_ERROR',
      message: `Erro do MapLibre Terrain: ${terrainDiagnostics.errors.join(' | ')}`,
    });
  }

  const layersState: Diagnostic3DSnapshot['layersState'] = [
    {
      label: 'Terreno 3D (DEM)',
      active: Boolean(terrainSettings.enabled && activeDemSource),
      detail: activeDemSource ? `${effectiveExag.toFixed(1)}×` : 'Sem fonte',
    },
    {
      label: 'Envelope 3D',
      active: Boolean(buildableEnvelopeVisible && buildableEnvelopeResult),
      detail: envelopeGeometryMode ?? undefined,
    },
    {
      label: 'Plataforma horizontal',
      active: Boolean(platformCutFillResult && (platformLayerVisibility?.showPlatform ?? true)),
      detail: platformElevationM !== null ? `${platformElevationM.toFixed(2)} m` : undefined,
    },
    {
      label: 'Corte e aterro (plataforma)',
      active: Boolean(
        platformCutFillResult &&
          ((platformLayerVisibility?.showCut ?? false) ||
            (platformLayerVisibility?.showFill ?? false)),
      ),
    },
    {
      label: 'Taludes e daylight',
      active: Boolean(
        slopeModelResult &&
          ((slopeLayerVisibility?.showCutSlopes ?? false) ||
            (slopeLayerVisibility?.showFillSlopes ?? false)),
      ),
      detail: slopeModelResult?.cadastre.exceedsLotBoundary ? 'Excedente no lote' : undefined,
    },
    {
      label: 'Auditoria de afastamentos',
      active: Boolean(setbackAuditActive && setbackAuditVisible),
    },
  ];

  return {
    activeMdtName: activeDemSource?.name ?? null,
    activeMdtOrigin: activeDemSource
      ? isLocalMdtActive
        ? 'MDT GeoTIFF local (navegador)'
        : activeDemSource.origin
      : null,
    isLocalMdtActive,
    originalResolutionText,
    visualResolutionText,
    nativeHandleStatus,
    horizontalCrs,
    verticalDatumStatus,
    verticalDatumDeclared,
    platformElevationM,
    envelopeHeightM,
    envelopeBaseM,
    envelopeBaseSource,
    envelopeTopAltitudeM,
    envelopeGeometryMode,
    effectiveExaggeration: effectiveExag,
    terrainEnabled: Boolean(terrainSettings.enabled && activeDemSource),
    layersState,
    alerts,
  };
}
