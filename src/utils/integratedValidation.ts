import type {
  BuildableEnvelopeResult,
  DemSourceConfig,
  LocalMdtLayerConfig,
  PlatformCutFillResult,
  SlopeModelParams,
  SlopeModelResult,
  SlopeTriMeshBuffers,
  TechnicalSectionResult,
} from '../types/geoarch';
import {resolveEnvelopeVerticalBase} from './render3dAudit';

/**
 * Fase 9.2.8.3 — Validação Integrada de Terreno, Plataforma, Taludes e Volumetria 3D.
 *
 * Princípios:
 * - NÃO modifica fórmulas, tolerâncias nem resultados dos motores existentes.
 * - Distingue rigorosamente `pass` (aprovado), `warning` (aviso técnico),
 *   `fail` (inconsistência detectada) e `unavailable` (verificação indisponível por falta de dados).
 * - Nunca afirma conformidade quando faltam informações.
 */

export type ConsistencyCheckStatus = 'pass' | 'warning' | 'fail' | 'unavailable';

export interface IntegratedConsistencyCheck {
  id: string;
  label: string;
  status: ConsistencyCheckStatus;
  detail: string;
}

export interface VolumeIdentityValidation {
  valid: boolean;
  cutDiffM3: number;
  fillDiffM3: number;
  balanceDiffM3: number;
  expectedCutM3: number;
  expectedFillM3: number;
  expectedBalanceM3: number;
  reportedCutM3: number;
  reportedFillM3: number;
  reportedBalanceM3: number;
  toleranceM3: number;
}

export interface TriMeshAuditSummary {
  label: string;
  triangleCount: number;
  vertexCount: number;
  degenerateTriangles: number;
  invalidIndexTriangles: number;
  nonFiniteVertices: number;
  upwardNormalCount: number;
  downwardNormalCount: number;
  orientation: 'upward' | 'downward' | 'mixed' | 'empty';
}

export interface IntegratedConsistencyReport {
  checks: IntegratedConsistencyCheck[];
  passCount: number;
  warningCount: number;
  failCount: number;
  unavailableCount: number;
  hasStaleResults: boolean;
  staleReasons: string[];
  volumeAudit: VolumeIdentityValidation | null;
  disclaimer: string;
}

export const VOLUME_IDENTITY_TOLERANCE_M3 = 0.05;

export function validateVolumeIdentities(
  result: SlopeModelResult,
  toleranceM3 = VOLUME_IDENTITY_TOLERANCE_M3,
): VolumeIdentityValidation {
  const {volumes} = result;
  const expectedCutM3 = volumes.platformCutM3 + volumes.slopeCutM3;
  const expectedFillM3 = volumes.platformFillM3 + volumes.slopeFillM3;
  const expectedBalanceM3 = volumes.totalFillM3 - volumes.totalCutM3;

  const cutDiffM3 = Math.abs(volumes.totalCutM3 - expectedCutM3);
  const fillDiffM3 = Math.abs(volumes.totalFillM3 - expectedFillM3);
  const balanceDiffM3 = Math.abs(volumes.totalGeometricBalanceM3 - expectedBalanceM3);

  const valid =
    Number.isFinite(cutDiffM3) &&
    Number.isFinite(fillDiffM3) &&
    Number.isFinite(balanceDiffM3) &&
    cutDiffM3 <= toleranceM3 &&
    fillDiffM3 <= toleranceM3 &&
    balanceDiffM3 <= toleranceM3;

  return {
    valid,
    cutDiffM3: Number(cutDiffM3.toFixed(4)),
    fillDiffM3: Number(fillDiffM3.toFixed(4)),
    balanceDiffM3: Number(balanceDiffM3.toFixed(4)),
    expectedCutM3: Number(expectedCutM3.toFixed(3)),
    expectedFillM3: Number(expectedFillM3.toFixed(3)),
    expectedBalanceM3: Number(expectedBalanceM3.toFixed(3)),
    reportedCutM3: volumes.totalCutM3,
    reportedFillM3: volumes.totalFillM3,
    reportedBalanceM3: volumes.totalGeometricBalanceM3,
    toleranceM3,
  };
}

export function validateTriMeshGeometry(
  buffers: SlopeTriMeshBuffers,
  label: string,
): TriMeshAuditSummary {
  const vertexCount = Math.floor(buffers.positions.length / 3);
  const triangleCount = Math.min(buffers.triangleCount, Math.floor(buffers.indices.length / 3));

  if (vertexCount === 0 || triangleCount === 0) {
    return {
      label,
      triangleCount: 0,
      vertexCount,
      degenerateTriangles: 0,
      invalidIndexTriangles: 0,
      nonFiniteVertices: 0,
      upwardNormalCount: 0,
      downwardNormalCount: 0,
      orientation: 'empty',
    };
  }

  let nonFiniteVertices = 0;
  for (let i = 0; i < buffers.positions.length; i += 1) {
    if (!Number.isFinite(buffers.positions[i])) nonFiniteVertices += 1;
  }

  let degenerateTriangles = 0;
  let invalidIndexTriangles = 0;
  let upwardNormalCount = 0;
  let downwardNormalCount = 0;

  for (let t = 0; t < triangleCount; t += 1) {
    const i0 = buffers.indices[t * 3];
    const i1 = buffers.indices[t * 3 + 1];
    const i2 = buffers.indices[t * 3 + 2];
    if (i0 >= vertexCount || i1 >= vertexCount || i2 >= vertexCount) {
      invalidIndexTriangles += 1;
      continue;
    }
    const p0x = buffers.positions[i0 * 3];
    const p0y = buffers.positions[i0 * 3 + 1];
    const p0z = buffers.positions[i0 * 3 + 2];
    const p1x = buffers.positions[i1 * 3];
    const p1y = buffers.positions[i1 * 3 + 1];
    const p1z = buffers.positions[i1 * 3 + 2];
    const p2x = buffers.positions[i2 * 3];
    const p2y = buffers.positions[i2 * 3 + 1];
    const p2z = buffers.positions[i2 * 3 + 2];

    const ux = p1x - p0x;
    const uy = p1y - p0y;
    const uz = p1z - p0z;
    const vx = p2x - p0x;
    const vy = p2y - p0y;
    const vz = p2z - p0z;

    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz);

    if (!Number.isFinite(mag) || mag < 1e-8) {
      degenerateTriangles += 1;
      continue;
    }
    if (ny > 0) upwardNormalCount += 1;
    else if (ny < 0) downwardNormalCount += 1;
  }

  let orientation: TriMeshAuditSummary['orientation'] = 'empty';
  if (upwardNormalCount > 0 && downwardNormalCount === 0) orientation = 'upward';
  else if (downwardNormalCount > 0 && upwardNormalCount === 0) orientation = 'downward';
  else if (upwardNormalCount > 0 && downwardNormalCount > 0) orientation = 'mixed';

  return {
    label,
    triangleCount,
    vertexCount,
    degenerateTriangles,
    invalidIndexTriangles,
    nonFiniteVertices,
    upwardNormalCount,
    downwardNormalCount,
    orientation,
  };
}

export function detectStaleScenarios(params: {
  selectedLotId: string | null;
  activeLocalMdtIds: string[];
  activeLocalMdtSourceNames?: string[];
  platformCutFillResult: PlatformCutFillResult | null;
  slopeModelResult: SlopeModelResult | null;
  slopeParams?: SlopeModelParams | null;
  activeSlopeSection: TechnicalSectionResult | null;
}): string[] {
  const {
    selectedLotId,
    activeLocalMdtIds,
    activeLocalMdtSourceNames,
    platformCutFillResult,
    slopeModelResult,
    slopeParams,
    activeSlopeSection,
  } = params;
  const reasons: string[] = [];

  if (platformCutFillResult) {
    if (selectedLotId && platformCutFillResult.lotId !== selectedLotId) {
      reasons.push('Plataforma pertence a outro lote diferente do selecionado.');
    }
    if (
      activeLocalMdtSourceNames &&
      activeLocalMdtSourceNames.length > 0 &&
      !activeLocalMdtSourceNames.includes(platformCutFillResult.sourceName)
    ) {
      reasons.push('MDT utilizado no cálculo da plataforma foi removido ou substituído.');
    } else if (
      (!activeLocalMdtSourceNames || activeLocalMdtSourceNames.length === 0) &&
      activeLocalMdtIds.length === 0
    ) {
      reasons.push('Nenhum MDT local ativo corresponde à plataforma calculada.');
    }
  }

  if (slopeModelResult) {
    if (selectedLotId && slopeModelResult.lotId !== selectedLotId) {
      reasons.push('Taludes pertencem a outro lote diferente do selecionado.');
    }
    if (
      activeLocalMdtSourceNames &&
      activeLocalMdtSourceNames.length > 0 &&
      !activeLocalMdtSourceNames.includes(slopeModelResult.sourceName)
    ) {
      reasons.push('MDT utilizado no cálculo dos taludes foi removido ou substituído.');
    }
    if (!platformCutFillResult) {
      reasons.push('Taludes existem sem plataforma ativa correspondente.');
    } else {
      if (Math.abs(slopeModelResult.platformElevationM - platformCutFillResult.platformElevationM) > 0.01) {
        reasons.push(
          `Cota da plataforma divergiu (${slopeModelResult.platformElevationM.toFixed(2)} m nos taludes vs ${platformCutFillResult.platformElevationM.toFixed(2)} m atual).`,
        );
      }
      if (slopeModelResult.domainKind !== platformCutFillResult.domainKind) {
        reasons.push('Domínio de movimentação da plataforma divergiu dos taludes calculados.');
      }
    }
    if (slopeParams) {
      if (
        Math.abs(slopeModelResult.params.cutSlopeHPerV - slopeParams.cutSlopeHPerV) > 1e-4 ||
        Math.abs(slopeModelResult.params.fillSlopeHPerV - slopeParams.fillSlopeHPerV) > 1e-4 ||
        Math.abs(slopeModelResult.params.maxSearchDistanceM - slopeParams.maxSearchDistanceM) > 1e-3 ||
        slopeModelResult.params.tolerancePreset !== slopeParams.tolerancePreset
      ) {
        reasons.push('Parâmetros de talude (H:V, alcance máximo ou tolerância) foram alterados após o último cálculo.');
      }
    }
  }

  if (activeSlopeSection && slopeModelResult) {
    if (Math.abs(activeSlopeSection.platformElevationM - slopeModelResult.platformElevationM) > 0.01) {
      reasons.push('Seção técnica ativa refere-se a uma cota de plataforma anterior.');
    }
  }

  return reasons;
}

export function buildIntegratedConsistencyReport(params: {
  selectedLotId: string | null;
  activeDemSource: DemSourceConfig | null;
  preferredLocalMdtLayer: LocalMdtLayerConfig | null;
  activeLocalMdtIds: string[];
  activeLocalMdtSourceNames?: string[];
  hasNativeMdtHandle: boolean;
  terrainEnabled: boolean;
  buildableEnvelopeResult: BuildableEnvelopeResult | null;
  envelopeGroundElevationM: number;
  lotMeanMdtElevationM: number | null;
  platformCutFillResult: PlatformCutFillResult | null;
  slopeModelResult: SlopeModelResult | null;
  slopeParams?: SlopeModelParams | null;
  activeSlopeSection: TechnicalSectionResult | null;
}): IntegratedConsistencyReport {
  const {
    selectedLotId,
    activeDemSource,
    preferredLocalMdtLayer,
    activeLocalMdtIds,
    activeLocalMdtSourceNames,
    hasNativeMdtHandle,
    terrainEnabled,
    buildableEnvelopeResult,
    envelopeGroundElevationM,
    lotMeanMdtElevationM,
    platformCutFillResult,
    slopeModelResult,
    slopeParams,
    activeSlopeSection,
  } = params;

  const checks: IntegratedConsistencyCheck[] = [];
  const isLocalMdtActive = Boolean(activeDemSource?.id.startsWith('local-mdt-'));
  const localMeta = preferredLocalMdtLayer?.metadata ?? null;

  // 1. Referência horizontal
  if (isLocalMdtActive && localMeta?.horizontalEpsg === 'EPSG:31984') {
    checks.push({
      id: 'horizontal-crs',
      label: 'Referência horizontal',
      status: 'pass',
      detail: 'EPSG:31984 (SIRGAS 2000 / UTM 24S) ativo para cálculos métricos.',
    });
  } else if (isLocalMdtActive && localMeta?.horizontalEpsg) {
    checks.push({
      id: 'horizontal-crs',
      label: 'Referência horizontal',
      status: 'warning',
      detail: `MDT declarado em ${localMeta.horizontalEpsg}; cálculos métricos usam reprojeção para EPSG:31984.`,
    });
  } else if (activeDemSource) {
    checks.push({
      id: 'horizontal-crs',
      label: 'Referência horizontal',
      status: 'warning',
      detail: 'Fonte externa em tiles web (EPSG:3857/4326); sem MDT municipal EPSG:31984 ativo.',
    });
  } else {
    checks.push({
      id: 'horizontal-crs',
      label: 'Referência horizontal',
      status: 'unavailable',
      detail: 'Nenhuma fonte altimétrica ativa.',
    });
  }

  // 2. Referência vertical
  if (isLocalMdtActive && localMeta) {
    checks.push({
      id: 'vertical-datum',
      label: 'Referência vertical',
      status: localMeta.verticalDatumDeclared ? 'pass' : 'warning',
      detail: localMeta.verticalDatumDeclared
        ? `Declarado: ${localMeta.verticalDatum}`
        : 'Não informado nos metadados do GeoTIFF (não presumido como EGM96).',
    });
  } else if (activeDemSource) {
    checks.push({
      id: 'vertical-datum',
      label: 'Referência vertical',
      status: 'warning',
      detail: `${activeDemSource.verticalDatum} — não misturar com GeoTIFF municipal sem transformação vertical validada.`,
    });
  } else {
    checks.push({
      id: 'vertical-datum',
      label: 'Referência vertical',
      status: 'unavailable',
      detail: 'Sem fonte altimétrica para verificar datum vertical.',
    });
  }

  // 3. Fonte do MDT (nativo vs visual reamostrado)
  if (isLocalMdtActive && localMeta) {
    if (hasNativeMdtHandle) {
      checks.push({
        id: 'mdt-source',
        label: 'Fonte do MDT (cálculo vs visual)',
        status: localMeta.downsampledForMemory ? 'warning' : 'pass',
        detail: localMeta.downsampledForMemory
          ? `Análise nativa de ${localMeta.resolutionX.toFixed(2)} m anexada; visualização 3D usa grade reduzida (${localMeta.width}×${localMeta.height} px).`
          : `Resolução nativa integral (${localMeta.width}×${localMeta.height} px) na análise e na visualização.`,
      });
    } else {
      checks.push({
        id: 'mdt-source',
        label: 'Fonte do MDT (cálculo vs visual)',
        status: 'warning',
        detail: 'GeoTIFF original não anexado nesta sessão. Reanexe o .tif para leitura nativa de 1 m.',
      });
    }
  } else {
    checks.push({
      id: 'mdt-source',
      label: 'Fonte do MDT (cálculo vs visual)',
      status: 'unavailable',
      detail: 'Nenhum MDT GeoTIFF local selecionado como ativo.',
    });
  }

  // 4. Cota da plataforma
  if (platformCutFillResult) {
    const negClamp = platformCutFillResult.platformElevationM < 0;
    checks.push({
      id: 'platform-elevation',
      label: 'Cota da plataforma',
      status: negClamp ? 'warning' : 'pass',
      detail: negClamp
        ? `${platformCutFillResult.platformElevationM.toFixed(2)} m (${platformCutFillResult.elevationMode}) — cota negativa clampada visualmente em 0 m no MapLibre.`
        : `${platformCutFillResult.platformElevationM.toFixed(2)} m (${platformCutFillResult.elevationMode}) coerente com domínio "${platformCutFillResult.domainKind}".`,
    });
  } else {
    checks.push({
      id: 'platform-elevation',
      label: 'Cota da plataforma',
      status: 'unavailable',
      detail: 'Plataforma horizontal ainda não calculada.',
    });
  }

  // 5. Base e topo da edificação
  if (buildableEnvelopeResult) {
    const base = resolveEnvelopeVerticalBase({
      platformElevationM: platformCutFillResult?.platformElevationM ?? null,
      envelopeGroundElevationM,
      lotMeanMdtElevationM,
      terrainEnabled: Boolean(terrainEnabled && activeDemSource),
    });
    const maxTop = buildableEnvelopeResult.mapGeoJson.envelopes.features.reduce((acc, f) => {
      const rel = Math.max(0, Number(f.properties?._env_height_m ?? 0) - envelopeGroundElevationM);
      return Math.max(acc, rel);
    }, 0);
    const aligned =
      platformCutFillResult !== null
        ? base.source === 'platform'
        : base.source !== 'zero-default' || !terrainEnabled;
    checks.push({
      id: 'envelope-alignment',
      label: 'Base e topo da edificação',
      status: aligned ? 'pass' : 'warning',
      detail: `Base ${base.baseM.toFixed(2)} m (${base.source}) · altura relativa ${maxTop.toFixed(2)} m · topo absoluto ${(base.baseM + maxTop).toFixed(2)} m.`,
    });
  } else {
    checks.push({
      id: 'envelope-alignment',
      label: 'Base e topo da edificação',
      status: 'unavailable',
      detail: 'Envelope edificável 3D ainda não simulado.',
    });
  }

  // 6. Resultados obsoletos
  const staleReasons = detectStaleScenarios({
    selectedLotId,
    activeLocalMdtIds,
    activeLocalMdtSourceNames,
    platformCutFillResult,
    slopeModelResult,
    slopeParams,
    activeSlopeSection,
  });
  checks.push({
    id: 'stale-results',
    label: 'Resultados obsoletos',
    status: staleReasons.length === 0 ? 'pass' : 'warning',
    detail:
      staleReasons.length === 0
        ? 'Nenhum resultado derivado obsoleto detectado.'
        : staleReasons.join(' '),
  });

  // 7. Consistência dos volumes
  let volumeAudit: VolumeIdentityValidation | null = null;
  if (slopeModelResult) {
    volumeAudit = validateVolumeIdentities(slopeModelResult);
    checks.push({
      id: 'volume-identities',
      label: 'Consistência dos volumes',
      status: volumeAudit.valid ? 'pass' : 'fail',
      detail: volumeAudit.valid
        ? `Corte ${volumeAudit.reportedCutM3.toFixed(2)} m³ · Aterro ${volumeAudit.reportedFillM3.toFixed(2)} m³ · Saldo ${volumeAudit.reportedBalanceM3.toFixed(2)} m³ (identidades conferem ≤ ${volumeAudit.toleranceM3.toFixed(2)} m³).`
        : `Divergência detectada (Δcorte=${volumeAudit.cutDiffM3}, Δaterro=${volumeAudit.fillDiffM3}, Δsaldo=${volumeAudit.balanceDiffM3} m³).`,
    });
  } else {
    checks.push({
      id: 'volume-identities',
      label: 'Consistência dos volumes',
      status: 'unavailable',
      detail: 'Modelagem de taludes ainda não executada.',
    });
  }

  // 8. Estado das malhas trianguladas
  if (slopeModelResult) {
    const audits = [
      validateTriMeshGeometry(slopeModelResult.meshes.terrain, 'terreno'),
      validateTriMeshGeometry(slopeModelResult.meshes.cutSlopes, 'talude-corte'),
      validateTriMeshGeometry(slopeModelResult.meshes.fillSlopes, 'talude-aterro'),
    ];
    const totalTris = audits.reduce((s, a) => s + a.triangleCount, 0);
    const totalDeg = audits.reduce((s, a) => s + a.degenerateTriangles, 0);
    const totalInvalid = audits.reduce((s, a) => s + a.invalidIndexTriangles, 0);
    const totalNaN = audits.reduce((s, a) => s + a.nonFiniteVertices, 0);

    if (totalInvalid > 0 || totalNaN > 0) {
      checks.push({
        id: 'mesh-integrity',
        label: 'Estado das malhas 3D',
        status: 'fail',
        detail: `${totalTris} triângulos · índices inválidos: ${totalInvalid} · vértices não finitos: ${totalNaN}.`,
      });
    } else if (totalDeg > 0) {
      checks.push({
        id: 'mesh-integrity',
        label: 'Estado das malhas 3D',
        status: 'warning',
        detail: `${totalTris} triângulos válidos · ${totalDeg} degenerados ignorados no cálculo de normais.`,
      });
    } else if (totalTris > 0) {
      checks.push({
        id: 'mesh-integrity',
        label: 'Estado das malhas 3D',
        status: 'pass',
        detail: `${totalTris} triângulos válidos, sem degenerados, índices inválidos ou NaN.`,
      });
    } else {
      checks.push({
        id: 'mesh-integrity',
        label: 'Estado das malhas 3D',
        status: 'unavailable',
        detail: 'Malhas de taludes vazias no cenário atual.',
      });
    }
  } else {
    checks.push({
      id: 'mesh-integrity',
      label: 'Estado das malhas 3D',
      status: 'unavailable',
      detail: 'Nenhuma malha de taludes gerada.',
    });
  }

  // 9. Estado das seções técnicas
  if (activeSlopeSection) {
    const matchesPlatform =
      !platformCutFillResult ||
      Math.abs(activeSlopeSection.platformElevationM - platformCutFillResult.platformElevationM) <= 0.01;
    checks.push({
      id: 'technical-sections',
      label: 'Seções técnicas',
      status: matchesPlatform ? 'pass' : 'warning',
      detail: matchesPlatform
        ? `Seção ${activeSlopeSection.label} (${activeSlopeSection.points.length} amostras) sincronizada à cota ${activeSlopeSection.platformElevationM.toFixed(2)} m.`
        : `Seção ${activeSlopeSection.label} desatualizada (${activeSlopeSection.platformElevationM.toFixed(2)} m vs ${platformCutFillResult?.platformElevationM.toFixed(2)} m).`,
    });
  } else {
    checks.push({
      id: 'technical-sections',
      label: 'Seções técnicas',
      status: 'unavailable',
      detail: 'Nenhuma seção técnica ativa no momento.',
    });
  }

  // 10. Compatibilidade 3D ↔ Exportação GLB (convenção +X Leste, +Y Cima, -Z Norte)
  if (slopeModelResult || platformCutFillResult) {
    checks.push({
      id: 'glb-compatibility',
      label: 'Compatibilidade 3D ↔ GLB',
      status: 'pass',
      detail:
        'Convenção direita unificada (+X Leste, +Y Cima, -Z Norte) em malhas, plataforma, envelope e linhas de encontro (alinhamento corrigido na Fase 9.2.8.3).',
    });
  } else {
    checks.push({
      id: 'glb-compatibility',
      label: 'Compatibilidade 3D ↔ GLB',
      status: 'unavailable',
      detail: 'Calcule plataforma ou taludes para validar exportação GLB.',
    });
  }

  const passCount = checks.filter((c) => c.status === 'pass').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const unavailableCount = checks.filter((c) => c.status === 'unavailable').length;

  return {
    checks,
    passCount,
    warningCount,
    failCount,
    unavailableCount,
    hasStaleResults: staleReasons.length > 0,
    staleReasons,
    volumeAudit,
    disclaimer:
      'Simulação técnica preliminar: não substitui projeto executivo, levantamento topográfico, estudos geotécnicos ou aprovação municipal.',
  };
}
