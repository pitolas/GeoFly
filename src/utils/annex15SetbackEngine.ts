import type {
  Annex15AuditIssue,
  Annex15AuditReport,
  Annex15LookupResult,
  Annex15Over90mPolicy,
  Annex15SetbackBand,
  Annex15SetbackTable,
  Annex15TableComparison,
  DocumentaryDivergenceRecord,
  NormativeRuleValidationStatus,
  UrbanParameterMode,
  VerticalSteppingTier,
} from '../types/geoarch';
import {
  ANNEX15_CSV_TEMPLATE_HEADER,
  ANNEX15_SCHEMA_VERSION,
} from '../constants/normativeBase';

const HEIGHT_EPSILON = 1e-9;

function parseNullableNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s || /^(-|n\/d|null|na|pendente|\.\.)$/i.test(s)) return null;
  const normalized =
    s.includes(',') && !s.includes('.')
      ? s.replace(',', '.')
      : s.replace(/\.(?=\d{3}(?:,|$))/g, '').replace(',', '.');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function cleanStr(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  return s ? s : null;
}

function parseBool(raw: unknown, fallback = false): boolean {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return fallback;
  return s === 'true' || s === '1' || s === 'sim' || s === 'yes';
}

function normalizeStatus(
  raw: unknown,
  mode: UrbanParameterMode,
): NormativeRuleValidationStatus {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (mode === 'simulation' || s === 'simulation-hypothetical' || s === 'simulacao') {
    return 'simulation-hypothetical';
  }
  if (s === 'official-verified' || s === 'verificada' || s === 'homologada') {
    return 'official-verified';
  }
  if (s === 'superseded' || s === 'revogada' || s === 'substituida') {
    return 'superseded';
  }
  if (s === 'requires-normative-validation' || s === 'requer-validacao') {
    return 'requires-normative-validation';
  }
  return 'pending-document-validation';
}

function normalizePolicy(raw: unknown): Annex15Over90mPolicy {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (s === 'ceil' || s === 'up' || s === 'arredondar-cima') return 'ceil';
  if (s === 'floor' || s === 'down' || s === 'truncar') return 'floor';
  return 'requires-validation';
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function roundMeters(val: number): number {
  return Number(val.toFixed(4));
}

function sortBandsAscending(bands: Annex15SetbackBand[]): Annex15SetbackBand[] {
  return [...bands].sort((a, b) => {
    const aMin = a.minHeightExclusiveM ?? -Infinity;
    const bMin = b.minHeightExclusiveM ?? -Infinity;
    if (Math.abs(aMin - bMin) > HEIGHT_EPSILON) return aMin - bMin;
    const aMax = a.maxHeightInclusiveM ?? Infinity;
    const bMax = b.maxHeightInclusiveM ?? Infinity;
    return aMax - bMax;
  });
}

function formatBandLabel(band: Annex15SetbackBand): string {
  if (band.label && band.label.trim()) return band.label.trim();
  const minOp = band.minHeightInclusive ? '>=' : '>';
  const minPart =
    band.minHeightExclusiveM === null ? '0 m' : `${minOp} ${band.minHeightExclusiveM} m`;
  const maxPart =
    band.maxHeightInclusiveM === null ? 'sem limite' : `<= ${band.maxHeightInclusiveM} m`;
  return `${minPart} e ${maxPart}`;
}

/**
 * Testa se uma altura exata pertence à faixa, preservando limite inferior exclusivo
 * (quando `minHeightInclusive !== true`) e limite superior inclusivo, SEM interpolação.
 */
export function heightMatchesAnnex15Band(heightM: number, band: Annex15SetbackBand): boolean {
  if (!Number.isFinite(heightM) || heightM < 0) return false;
  if (band.minHeightExclusiveM !== null) {
    if (band.minHeightInclusive) {
      if (heightM + HEIGHT_EPSILON < band.minHeightExclusiveM) return false;
    } else if (heightM <= band.minHeightExclusiveM + HEIGHT_EPSILON) {
      return false;
    }
  }
  if (band.maxHeightInclusiveM !== null) {
    if (heightM > band.maxHeightInclusiveM + HEIGHT_EPSILON) return false;
  }
  return true;
}

/**
 * Consulta exata na tabela do Anexo 15 (sem interpolação).
 * - Só aplica quando `ruleRequiresAnnex15 === true`.
 * - Nunca usa valores hipotéticos no Modo Normativo.
 * - Acima de `thresholdHeightM` (padrão 90 m), aplica +0,30 m por 3,00 m respeitando
 *   a política explícita e configurável para intervalos incompletos.
 */
export function lookupAnnex15Setback(params: {
  table: Annex15SetbackTable | null | undefined;
  heightM: number | null | undefined;
  ruleRequiresAnnex15: boolean;
  mode?: UrbanParameterMode;
  over90mPolicyOverride?: Annex15Over90mPolicy | null;
}): Annex15LookupResult {
  const {
    table,
    heightM,
    ruleRequiresAnnex15,
    mode = table?.mode ?? 'normative',
    over90mPolicyOverride = null,
  } = params;

  const sourceRef = table?.sourceDocument || 'Anexo 15 (PDU Vitória)';

  if (!ruleRequiresAnnex15) {
    return {
      status: 'not-applicable',
      decisionLabel: 'Não aplicável (regra não exige Anexo 15)',
      heightM: heightM ?? null,
      matchedBandId: null,
      matchedBandLabel: null,
      lateralSetbackM: null,
      rearSetbackM: null,
      usedOver90mFormula: false,
      over90mDetails: null,
      sourceReference: sourceRef,
      reason: 'A regra urbanística incidente não exige explicitamente a tabela do Anexo 15.',
      warnings: [],
    };
  }

  if (heightM === null || heightM === undefined || !Number.isFinite(heightM) || heightM <= 0) {
    return {
      status: 'missing-height',
      decisionLabel: 'Altura considerada não informada',
      heightM: null,
      matchedBandId: null,
      matchedBandLabel: null,
      lateralSetbackM: null,
      rearSetbackM: null,
      usedOver90mFormula: false,
      over90mDetails: null,
      sourceReference: sourceRef,
      reason:
        'A regra exige o Anexo 15, mas não há altura considerada válida (> 0 m) para selecionar a faixa.',
      warnings: ['Informe a altura considerada (m) para consultar os afastamentos do Anexo 15.'],
    };
  }

  if (!table || (table.bands.length === 0 && !table.over90mRule.enabled)) {
    return {
      status: 'missing-table-data',
      decisionLabel: 'Tabela do Anexo 15 sem faixas carregadas',
      heightM,
      matchedBandId: null,
      matchedBandLabel: null,
      lateralSetbackM: null,
      rearSetbackM: null,
      usedOver90mFormula: false,
      over90mDetails: null,
      sourceReference: sourceRef,
      reason: 'Nenhuma faixa documental do Anexo 15 foi importada/validada até o momento.',
      warnings: ['Importe o arquivo do Anexo 15 e revise antes de ativar no Modo Normativo.'],
    };
  }

  const warnings: string[] = [];
  if (mode === 'normative' && !table.isActivatedInNormativeMode) {
    warnings.push(
      'Tabela do Anexo 15 ainda não ativada após revisão documental no Modo Normativo.',
    );
  }
  if (mode === 'normative' && table.validationStatus !== 'official-verified') {
    warnings.push('Vigência/homologação do Anexo 15 não confirmada para o Modo Normativo.');
  }

  const matchingBands = sortBandsAscending(table.bands).filter((b) =>
    heightMatchesAnnex15Band(heightM, b),
  );

  // Caso 1: altura dentro de faixa explícita da tabela (sem interpolação)
  if (matchingBands.length === 1) {
    const band = matchingBands[0];
    const hasMissing = band.lateralSetbackM === null || band.rearSetbackM === null;
    if (hasMissing) {
      return {
        status: 'missing-table-data',
        decisionLabel: 'Faixa sem valores completos',
        heightM,
        matchedBandId: band.id,
        matchedBandLabel: formatBandLabel(band),
        lateralSetbackM: band.lateralSetbackM,
        rearSetbackM: band.rearSetbackM,
        usedOver90mFormula: false,
        over90mDetails: null,
        sourceReference: band.sourceDocument || sourceRef,
        reason: `A faixa ${formatBandLabel(band)} possui afastamento lateral ou de fundos ausente.`,
        warnings: [...warnings, 'Não foi feita interpolação nem preenchimento presumido.'],
      };
    }

    const requiresValidation =
      mode === 'normative' &&
      (!table.isActivatedInNormativeMode ||
        table.validationStatus !== 'official-verified' ||
        band.validationStatus !== 'official-verified');

    return {
      status: requiresValidation ? 'requires-normative-validation' : 'resolved',
      decisionLabel: requiresValidation
        ? 'Requer validação normativa'
        : mode === 'simulation'
          ? 'Resolvido (simulação)'
          : 'Resolvido (Anexo 15 verificado)',
      heightM,
      matchedBandId: band.id,
      matchedBandLabel: formatBandLabel(band),
      lateralSetbackM: band.lateralSetbackM,
      rearSetbackM: band.rearSetbackM,
      usedOver90mFormula: false,
      over90mDetails: null,
      sourceReference: [band.sourceDocument || sourceRef, band.sourceTable || table.sourceTable]
        .filter(Boolean)
        .join(' · '),
      reason: `Faixa exata ${formatBandLabel(band)} aplicada sem interpolação.`,
      warnings,
    };
  }

  // Caso 2: múltiplas faixas sobrepostas -> conflito / requer validação
  if (matchingBands.length > 1) {
    return {
      status: 'requires-normative-validation',
      decisionLabel: 'Requer validação normativa (sobreposição)',
      heightM,
      matchedBandId: null,
      matchedBandLabel: null,
      lateralSetbackM: null,
      rearSetbackM: null,
      usedOver90mFormula: false,
      over90mDetails: null,
      sourceReference: sourceRef,
      reason: `Conflito: ${matchingBands.length} faixas sobrepostas atendem a altura ${heightM} m (${matchingBands.map((b) => b.id).join(', ')}).`,
      warnings: [...warnings, 'Corrija as faixas sobrepostas na auditoria do Anexo 15.'],
    };
  }

  // Caso 3: acima de 90 m (regra documental de +0,30 m a cada 3,00 m)
  const over = table.over90mRule;
  if (over.enabled && heightM > over.thresholdHeightM + HEIGHT_EPSILON) {
    const thresholdBand = table.bands.find((b) =>
      heightMatchesAnnex15Band(over.thresholdHeightM, b),
    );
    const baseLat =
      over.baseLateralSetbackAtThresholdM ?? thresholdBand?.lateralSetbackM ?? null;
    const baseRear = over.baseRearSetbackAtThresholdM ?? thresholdBand?.rearSetbackM ?? null;

    if (baseLat === null || baseRear === null) {
      return {
        status: 'missing-table-data',
        decisionLabel: 'Base em 90 m não documentada',
        heightM,
        matchedBandId: thresholdBand?.id ?? null,
        matchedBandLabel: thresholdBand ? formatBandLabel(thresholdBand) : null,
        lateralSetbackM: null,
        rearSetbackM: null,
        usedOver90mFormula: true,
        over90mDetails: null,
        sourceReference: over.legalReference || sourceRef,
        reason: `Altura ${heightM} m excede ${over.thresholdHeightM} m, mas o afastamento base em ${over.thresholdHeightM} m não está documentado na tabela.`,
        warnings: [
          ...warnings,
          'Informe baseLateralSetbackAtThresholdM / baseRearSetbackAtThresholdM ou a faixa que contém 90 m.',
        ],
      };
    }

    const step = over.stepHeightM > 0 ? over.stepHeightM : 3.0;
    const inc = over.incrementSetbackM;
    const excessHeightM = roundMeters(heightM - over.thresholdHeightM);
    const rawSteps = excessHeightM / step;
    const fullSteps = Math.floor(rawSteps + HEIGHT_EPSILON);
    const remainderM = Math.max(0, roundMeters(excessHeightM - fullSteps * step));
    const hasRemainder = remainderM > HEIGHT_EPSILON;
    const policyUsed = over90mPolicyOverride ?? over.incompleteIntervalPolicy;

    if (hasRemainder && policyUsed === 'requires-validation') {
      return {
        status: 'requires-normative-validation',
        decisionLabel: 'Requer validação normativa (> 90 m)',
        heightM,
        matchedBandId: thresholdBand?.id ?? null,
        matchedBandLabel: `Acima de ${over.thresholdHeightM} m (intervalo incompleto)`,
        lateralSetbackM: null,
        rearSetbackM: null,
        usedOver90mFormula: true,
        over90mDetails: {
          excessHeightM,
          fullSteps,
          remainderM,
          appliedSteps: fullSteps,
          incrementM: inc,
          policyUsed,
        },
        sourceReference: over.legalReference || sourceRef,
        reason: `Excesso de ${excessHeightM} m acima de ${over.thresholdHeightM} m resulta em ${fullSteps} bloco(s) completo(s) de ${step} m + fração de ${remainderM} m. A política configurada exige confirmação normativa para intervalos incompletos.`,
        warnings: [
          ...warnings,
          `Selecione explicitamente a interpretação de fração (ceil ou floor) apenas após validação documental.`,
        ],
      };
    }

    const appliedSteps = hasRemainder && policyUsed === 'ceil' ? fullSteps + 1 : fullSteps;
    const totalIncrement = roundMeters(appliedSteps * inc);
    const lat = roundMeters(baseLat + totalIncrement);
    const rear = roundMeters(baseRear + totalIncrement);
    const requiresValidation =
      mode === 'normative' &&
      (!table.isActivatedInNormativeMode || table.validationStatus !== 'official-verified');

    return {
      status: requiresValidation ? 'requires-normative-validation' : 'resolved',
      decisionLabel: requiresValidation
        ? 'Requer validação normativa (> 90 m)'
        : `Resolvido (> ${over.thresholdHeightM} m · ${policyUsed})`,
      heightM,
      matchedBandId: thresholdBand?.id ?? null,
      matchedBandLabel: `Acima de ${over.thresholdHeightM} m (+${inc.toFixed(2)} m / ${step.toFixed(2)} m)`,
      lateralSetbackM: lat,
      rearSetbackM: rear,
      usedOver90mFormula: true,
      over90mDetails: {
        excessHeightM,
        fullSteps,
        remainderM,
        appliedSteps,
        incrementM: inc,
        policyUsed,
      },
      sourceReference: over.legalReference || sourceRef,
      reason: `Excesso de ${excessHeightM} m acima de ${over.thresholdHeightM} m (${appliedSteps} passo(s) × ${inc.toFixed(2)} m = +${totalIncrement.toFixed(2)} m sobre base lat=${baseLat.toFixed(2)} m / fundos=${baseRear.toFixed(2)} m).`,
      warnings: hasRemainder
        ? [
            ...warnings,
            `Intervalo incompleto de ${remainderM} m interpretado via política explícita "${policyUsed}".`,
          ]
        : warnings,
    };
  }

  return {
    status: 'missing-table-data',
    decisionLabel: 'Lacuna na tabela do Anexo 15',
    heightM,
    matchedBandId: null,
    matchedBandLabel: null,
    lateralSetbackM: null,
    rearSetbackM: null,
    usedOver90mFormula: false,
    over90mDetails: null,
    sourceReference: sourceRef,
    reason: `Nenhuma faixa do Anexo 15 cobre exatamente a altura de ${heightM} m (sem interpolação).`,
    warnings,
  };
}

/**
 * Prepara os trechos verticais para escalonamento (vertical stepping) conforme Anexo 15.
 * Somente executa quando a regra exigir o Anexo 15 E permitir escalonamento vertical.
 * Nunca declara a geometria como legalmente aprovada.
 */
export function computeVerticalSteppingTiers(params: {
  table: Annex15SetbackTable | null | undefined;
  targetHeightM: number | null | undefined;
  frontalSetbackM?: number | string | null;
  ruleRequiresAnnex15: boolean;
  allowsVerticalStepping: boolean;
  mode?: UrbanParameterMode;
  over90mPolicyOverride?: Annex15Over90mPolicy | null;
}): VerticalSteppingTier[] {
  const {
    table,
    targetHeightM,
    frontalSetbackM = null,
    ruleRequiresAnnex15,
    allowsVerticalStepping,
    mode = table?.mode ?? 'normative',
    over90mPolicyOverride = null,
  } = params;

  if (
    !ruleRequiresAnnex15 ||
    !allowsVerticalStepping ||
    !table ||
    targetHeightM === null ||
    targetHeightM === undefined ||
    !Number.isFinite(targetHeightM) ||
    targetHeightM <= 0
  ) {
    return [];
  }

  const tiers: VerticalSteppingTier[] = [];
  const sorted = sortBandsAscending(table.bands);
  let idx = 1;

  for (const band of sorted) {
    const start = Math.max(0, band.minHeightExclusiveM ?? 0);
    if (start >= targetHeightM - HEIGHT_EPSILON) break;
    const bandTop = band.maxHeightInclusiveM ?? targetHeightM;
    const end = Math.min(bandTop, targetHeightM);
    if (end <= start + HEIGHT_EPSILON) continue;

    const lookup = lookupAnnex15Setback({
      table,
      heightM: end,
      ruleRequiresAnnex15: true,
      mode,
      over90mPolicyOverride,
    });

    tiers.push({
      tierIndex: idx,
      heightFromM: roundMeters(start),
      heightToM: roundMeters(end),
      lateralSetbackM: lookup.lateralSetbackM,
      rearSetbackM: lookup.rearSetbackM,
      frontalSetbackM,
      matchedBandId: band.id,
      status:
        lookup.status === 'resolved'
          ? 'resolved'
          : lookup.status === 'requires-normative-validation'
            ? 'requires-normative-validation'
            : 'missing-table-data',
      usedOver90mFormula: false,
      notes:
        lookup.status === 'resolved'
          ? `Trecho preliminar (${formatBandLabel(band)}). Sujeito à validação das demais condicionantes.`
          : lookup.reason,
    });
    idx += 1;
  }

  const over = table.over90mRule;
  if (over.enabled && targetHeightM > over.thresholdHeightM + HEIGHT_EPSILON) {
    const step = over.stepHeightM > 0 ? over.stepHeightM : 3.0;
    let cursor = over.thresholdHeightM;
    while (cursor < targetHeightM - HEIGHT_EPSILON) {
      const next = Math.min(roundMeters(cursor + step), targetHeightM);
      const lookup = lookupAnnex15Setback({
        table,
        heightM: next,
        ruleRequiresAnnex15: true,
        mode,
        over90mPolicyOverride,
      });
      tiers.push({
        tierIndex: idx,
        heightFromM: roundMeters(cursor),
        heightToM: roundMeters(next),
        lateralSetbackM: lookup.lateralSetbackM,
        rearSetbackM: lookup.rearSetbackM,
        frontalSetbackM,
        matchedBandId: lookup.matchedBandId,
        status:
          lookup.status === 'resolved'
            ? 'resolved'
            : lookup.status === 'requires-normative-validation'
              ? 'requires-normative-validation'
              : 'missing-table-data',
        usedOver90mFormula: true,
        notes: lookup.reason,
      });
      cursor = next;
      idx += 1;
    }
  }

  return tiers;
}

/**
 * Audita a tabela do Anexo 15 (lacunas, sobreposições, faixas invertidas, valores nulos,
 * negativos, vigência não confirmada, configuração > 90 m e divergências documentais abertas).
 */
export function auditAnnex15SetbackTable(table: Annex15SetbackTable): Annex15AuditReport {
  const issues: Annex15AuditIssue[] = [];
  const sorted = sortBandsAscending(table.bands);

  let verifiedBandsCount = 0;
  let pendingBandsCount = 0;
  let overlappingPairsCount = 0;
  let gapsCount = 0;
  let missingSetbacksCount = 0;

  if (sorted.length === 0) {
    issues.push({
      id: 'annex15-empty',
      severity: 'warning',
      kind: 'empty-table',
      bandIds: [],
      message:
        'Nenhuma faixa de afastamento do Anexo 15 carregada. Nenhuma distância foi inventada.',
    });
  }

  for (let i = 0; i < sorted.length; i += 1) {
    const b = sorted[i];
    if (b.validationStatus === 'official-verified') verifiedBandsCount += 1;
    else pendingBandsCount += 1;

    if (
      b.minHeightExclusiveM !== null &&
      b.maxHeightInclusiveM !== null &&
      b.minHeightExclusiveM >= b.maxHeightInclusiveM
    ) {
      issues.push({
        id: `inv-${b.id}`,
        severity: 'error',
        kind: 'inverted-range',
        bandIds: [b.id],
        message: `Faixa ${b.id}: limite inferior (${b.minHeightExclusiveM}) >= superior (${b.maxHeightInclusiveM}).`,
      });
    }

    if (b.lateralSetbackM === null || b.rearSetbackM === null) {
      missingSetbacksCount += 1;
      issues.push({
        id: `miss-${b.id}`,
        severity: 'warning',
        kind: 'missing-setback',
        bandIds: [b.id],
        message: `Faixa ${b.id}: afastamento lateral ou de fundos ausente.`,
      });
    }

    if (
      (b.lateralSetbackM !== null && b.lateralSetbackM < 0) ||
      (b.rearSetbackM !== null && b.rearSetbackM < 0)
    ) {
      issues.push({
        id: `neg-${b.id}`,
        severity: 'error',
        kind: 'negative-setback',
        bandIds: [b.id],
        message: `Faixa ${b.id}: afastamento negativo não é permitido.`,
      });
    }

    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.maxHeightInclusiveM !== null && b.minHeightExclusiveM !== null) {
        if (b.minHeightExclusiveM < prev.maxHeightInclusiveM - HEIGHT_EPSILON) {
          overlappingPairsCount += 1;
          issues.push({
            id: `ov-${prev.id}-${b.id}`,
            severity: 'error',
            kind: 'overlapping-band',
            bandIds: [prev.id, b.id],
            message: `Sobreposição entre ${prev.id} (até ${prev.maxHeightInclusiveM} m) e ${b.id} (a partir de ${b.minHeightExclusiveM} m).`,
          });
        } else if (b.minHeightExclusiveM > prev.maxHeightInclusiveM + HEIGHT_EPSILON) {
          gapsCount += 1;
          issues.push({
            id: `gap-${prev.id}-${b.id}`,
            severity: 'warning',
            kind: 'coverage-gap',
            bandIds: [prev.id, b.id],
            message: `Lacuna entre ${prev.id} (${prev.maxHeightInclusiveM} m) e ${b.id} (${b.minHeightExclusiveM} m).`,
          });
        } else if (b.minHeightInclusive) {
          overlappingPairsCount += 1;
          issues.push({
            id: `bnd-${prev.id}-${b.id}`,
            severity: 'error',
            kind: 'overlapping-band',
            bandIds: [prev.id, b.id],
            message: `Fronteira ambígua em ${b.minHeightExclusiveM} m: ambas as faixas ${prev.id} e ${b.id} incluem o limite.`,
          });
        }
      }
    }
  }

  if (!table.dataInicioVigencia && !table.dataFimVigencia) {
    issues.push({
      id: 'annex15-unconfirmed-validity',
      severity: 'warning',
      kind: 'unconfirmed-validity',
      bandIds: [],
      message: 'Vigência do Anexo 15 não confirmada para a data de referência.',
    });
  }

  const thresholdBand = sorted.find((b) =>
    heightMatchesAnnex15Band(table.over90mRule.thresholdHeightM, b),
  );
  const over90mConfigured =
    (table.over90mRule.baseLateralSetbackAtThresholdM !== null ||
      thresholdBand?.lateralSetbackM !== null) &&
    (table.over90mRule.baseRearSetbackAtThresholdM !== null ||
      thresholdBand?.rearSetbackM !== null);

  if (table.over90mRule.enabled && !over90mConfigured) {
    issues.push({
      id: 'annex15-over90-incomplete',
      severity: 'warning',
      kind: 'over90m-incomplete-config',
      bandIds: [],
      message: `Regra acima de ${table.over90mRule.thresholdHeightM} m habilitada, mas afastamentos base em ${table.over90mRule.thresholdHeightM} m ainda não estão documentados.`,
    });
  }

  const openDivergences = table.divergences.filter((d) => d.status === 'open');
  for (const div of openDivergences) {
    issues.push({
      id: `div-${div.id}`,
      severity: div.severity,
      kind: 'open-divergence',
      bandIds: [],
      message: `Divergência/pendência documental (${div.field}): ${div.notes}`,
    });
  }

  const warnings: string[] = [...table.warnings];
  if (overlappingPairsCount > 0) {
    warnings.push(`${overlappingPairsCount} sobreposição(ões) de faixas detectada(s).`);
  }
  if (gapsCount > 0) {
    warnings.push(`${gapsCount} lacuna(s) entre faixas de altura detectada(s).`);
  }
  if (openDivergences.length > 0) {
    warnings.push(`${openDivergences.length} divergência(s)/pendência(s) documental(is) aberta(s).`);
  }

  return {
    auditedAt: new Date().toISOString(),
    tableVersion: table.version,
    totalBands: sorted.length,
    verifiedBandsCount,
    pendingBandsCount,
    overlappingPairsCount,
    gapsCount,
    missingSetbacksCount,
    openDivergencesCount: openDivergences.length,
    over90mConfigured,
    issues,
    warnings: Array.from(new Set(warnings)),
  };
}

export function compareAnnex15Tables(
  base: Annex15SetbackTable,
  next: Annex15SetbackTable,
): Annex15TableComparison {
  const baseMap = new Map(base.bands.map((b) => [b.id, b]));
  const nextMap = new Map(next.bands.map((b) => [b.id, b]));
  const addedBandIds: string[] = [];
  const removedBandIds: string[] = [];
  const modifiedBandIds: string[] = [];

  for (const [id, nb] of nextMap.entries()) {
    const bb = baseMap.get(id);
    if (!bb) {
      addedBandIds.push(id);
    } else if (
      bb.minHeightExclusiveM !== nb.minHeightExclusiveM ||
      Boolean(bb.minHeightInclusive) !== Boolean(nb.minHeightInclusive) ||
      bb.maxHeightInclusiveM !== nb.maxHeightInclusiveM ||
      bb.lateralSetbackM !== nb.lateralSetbackM ||
      bb.rearSetbackM !== nb.rearSetbackM ||
      bb.validationStatus !== nb.validationStatus
    ) {
      modifiedBandIds.push(id);
    }
  }
  for (const id of baseMap.keys()) {
    if (!nextMap.has(id)) removedBandIds.push(id);
  }

  return {
    baseVersion: base.version,
    nextVersion: next.version,
    addedBandIds,
    removedBandIds,
    modifiedBandIds,
    policyChanged:
      base.over90mRule.incompleteIntervalPolicy !== next.over90mRule.incompleteIntervalPolicy,
    divergencesDelta:
      next.divergences.filter((d) => d.status === 'open').length -
      base.divergences.filter((d) => d.status === 'open').length,
  };
}

function parseDivergences(raw: unknown): DocumentaryDivergenceRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((d, idx) => ({
      id: cleanStr(d.id) ?? `DIV-${idx + 1}`,
      documentRef: cleanStr(d.documentRef ?? d.documento ?? d.referencia) ?? 'Não informado',
      field: cleanStr(d.field ?? d.campo) ?? 'geral',
      jsonValue: cleanStr(d.jsonValue ?? d.valorJson),
      pdfValue: cleanStr(d.pdfValue ?? d.valorPdf),
      severity:
        d.severity === 'error' || d.severity === 'info' ? d.severity : 'warning',
      status:
        d.status === 'verified' || d.status === 'resolved' ? d.status : 'open',
      notes: cleanStr(d.notes ?? d.observacao ?? d.descricao) ?? 'Divergência registrada.',
    }));
}

export function parseAnnex15JsonText(
  text: string,
  sourceLabel: string,
  mode: UrbanParameterMode = 'normative',
): Annex15SetbackTable {
  const parsed = JSON.parse(text);
  const rawBands: unknown[] | null = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.bands)
      ? parsed.bands
      : Array.isArray(parsed?.faixas)
        ? parsed.faixas
        : null;

  if (!rawBands) {
    throw new Error(
      'JSON do Anexo 15 inválido: esperado objeto com "bands" ou "faixas", ou array de faixas.',
    );
  }

  const meta = Array.isArray(parsed) ? null : (parsed as Record<string, unknown>);
  const overRaw = (meta?.over90mRule ??
    meta?.regraAcima90m ??
    meta?.acima_90_m ??
    {}) as Record<string, unknown>;
  const topSourceDoc =
    cleanStr(meta?.sourceDocument ?? meta?.documentoFonte ?? meta?.documento) ?? sourceLabel;

  const bands: Annex15SetbackBand[] = rawBands
    .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((b: Record<string, unknown>, idx: number): Annex15SetbackBand => ({
      id: cleanStr(b.id ?? b.faixaId ?? b.faixa_id ?? b.codigo) ?? `A15-${idx + 1}`,
      label: cleanStr(b.label ?? b.descricao ?? b.faixa),
      minHeightExclusiveM: parseNullableNumber(
        b.minHeightExclusiveM ??
          b.alturaMinExclusiva ??
          b.alturaMinExclusivaM ??
          b.altura_min_exclusiva_m ??
          b.alturaMin,
      ),
      minHeightInclusive: parseBool(
        b.minHeightInclusive ?? b.alturaMinInclusiva ?? b.altura_min_inclusiva,
        false,
      ),
      maxHeightInclusiveM: parseNullableNumber(
        b.maxHeightInclusiveM ??
          b.alturaMaxInclusiva ??
          b.alturaMaxInclusivaM ??
          b.altura_max_inclusiva_m ??
          b.alturaMax,
      ),
      lateralSetbackM: parseNullableNumber(
        b.lateralSetbackM ??
          b.afastamentoLateral ??
          b.afastamentoLateralM ??
          b.afastamento_lateral_m ??
          b.lateral,
      ),
      rearSetbackM: parseNullableNumber(
        b.rearSetbackM ??
          b.afastamentoFundos ??
          b.afastamentoFundosM ??
          b.afastamento_fundos_m ??
          b.fundos,
      ),
      sourceDocument: cleanStr(b.sourceDocument ?? b.documento ?? b.fonte) ?? topSourceDoc,
      sourceTable: cleanStr(b.sourceTable ?? b.tabela),
      validationStatus: normalizeStatus(
        b.validationStatus ?? b.statusValidacao ?? b.status_validacao ?? meta?.status,
        mode,
      ),
      notes: cleanStr(b.notes ?? b.observacoes ?? b.observacao),
    }));

  const rawWarnings = Array.isArray(meta?.warnings) ? (meta.warnings as unknown[]).map(String) : [];
  const rawObservacoes = Array.isArray(meta?.observacoes)
    ? (meta.observacoes as unknown[]).map(String)
    : [];
  const hasAutoActivateBlock =
    meta?.nao_ativar_automaticamente === true || meta?.nao_ativar_automaticamente === 'true';
  const mergedWarnings = Array.from(
    new Set([
      ...rawWarnings,
      ...rawObservacoes,
      ...(hasAutoActivateBlock
        ? ['Arquivo marcado com nao_ativar_automaticamente: true — mantido em revisão.']
        : []),
    ]),
  );

  const hasOver90mData = Object.keys(overRaw).length > 0;
  const overNotesParts = [
    cleanStr(overRaw.regra_textual),
    cleanStr(overRaw.notes ?? overRaw.observacoes ?? overRaw.observacao),
  ].filter(Boolean);

  return {
    schemaVersion: cleanStr(meta?.schemaVersion) ?? ANNEX15_SCHEMA_VERSION,
    tableId: cleanStr(meta?.tableId) ?? `anexo15-json-${Date.now()}`,
    label: cleanStr(meta?.label ?? meta?.documento) ?? sourceLabel,
    version:
      cleanStr(meta?.version ?? meta?.versao) ??
      `anexo15-revisao-${new Date().toISOString().slice(0, 10)}`,
    mode,
    sourceDocument: topSourceDoc,
    sourceTable: cleanStr(meta?.sourceTable ?? meta?.tabelaFonte ?? meta?.tipo),
    dataInicioVigencia: cleanStr(meta?.dataInicioVigencia ?? meta?.data_inicio_vigencia),
    dataFimVigencia: cleanStr(meta?.dataFimVigencia ?? meta?.data_fim_vigencia),
    validationStatus: normalizeStatus(
      meta?.validationStatus ?? meta?.statusValidacao ?? meta?.status_validacao ?? meta?.status,
      mode,
    ),
    isActivatedInNormativeMode: false,
    loadedAt: new Date().toISOString(),
    bands: sortBandsAscending(bands),
    over90mRule: {
      enabled: parseBool(overRaw.enabled ?? overRaw.habilitada, hasOver90mData || true),
      thresholdHeightM:
        parseNullableNumber(
          overRaw.thresholdHeightM ?? overRaw.alturaLimiteM ?? overRaw.base_altura_m,
        ) ?? 90,
      stepHeightM:
        parseNullableNumber(
          overRaw.stepHeightM ?? overRaw.passoAlturaM ?? overRaw.intervalo_altura_m,
        ) ?? 3.0,
      incrementSetbackM:
        parseNullableNumber(
          overRaw.incrementSetbackM ?? overRaw.acrescimoM ?? overRaw.acrescimo_m,
        ) ?? 0.3,
      baseLateralSetbackAtThresholdM: parseNullableNumber(
        overRaw.baseLateralSetbackAtThresholdM ?? overRaw.baseLateral90m ?? overRaw.base_lateral_m,
      ),
      baseRearSetbackAtThresholdM: parseNullableNumber(
        overRaw.baseRearSetbackAtThresholdM ?? overRaw.baseFundos90m ?? overRaw.base_fundos_m,
      ),
      incompleteIntervalPolicy: normalizePolicy(
        overRaw.incompleteIntervalPolicy ??
          overRaw.politicaIntervaloIncompleto ??
          overRaw.politica_intervalo_incompleto,
      ),
      legalReference:
        cleanStr(overRaw.legalReference ?? overRaw.referenciaLegal ?? overRaw.regra_textual) ??
        'Anexo 15 — regra acima de 90 m',
      notes: overNotesParts.length > 0 ? overNotesParts.join(' · ') : null,
    },
    divergences: parseDivergences(meta?.divergences ?? meta?.divergencias),
    warnings: mergedWarnings,
  };
}

export function parseAnnex15CsvText(
  text: string,
  sourceLabel: string,
  mode: UrbanParameterMode = 'normative',
): Annex15SetbackTable {
  const cleanText = text.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('CSV do Anexo 15 inválido: informe cabeçalho e ao menos uma linha de faixa.');
  }
  const sep = lines[0].includes(';') ? ';' : ',';
  const headers = splitCsvLine(lines[0], sep).map((h) => h.toLowerCase());
  const idxOf = (...keys: string[]) => headers.findIndex((h) => keys.includes(h.toLowerCase()));

  const iId = idxOf('id', 'faixaid', 'codigo');
  const iLabel = idxOf('label', 'descricao', 'faixa');
  const iMin = idxOf('minheightexclusivem', 'alturaminexclusiva', 'alturamin');
  const iMinInc = idxOf('minheightinclusive', 'alturamininclusiva');
  const iMax = idxOf('maxheightinclusivem', 'alturamaxinclusiva', 'alturamax');
  const iLat = idxOf('lateralsetbackm', 'afastamentolateral', 'lateral');
  const iRear = idxOf('rearsetbackm', 'afastamentofundos', 'fundos');
  const iDoc = idxOf('sourcedocument', 'documento', 'fonte');
  const iTab = idxOf('sourcetable', 'tabela');
  const iStatus = idxOf('validationstatus', 'statusvalidacao');
  const iNotes = idxOf('notes', 'observacoes', 'observacao');

  const bands: Annex15SetbackBand[] = lines.slice(1).map((line, idx) => {
    const cols = splitCsvLine(line, sep);
    const get = (i: number) => (i >= 0 ? cols[i] ?? '' : '');
    return {
      id: cleanStr(get(iId)) ?? `A15-${idx + 1}`,
      label: cleanStr(get(iLabel)),
      minHeightExclusiveM: parseNullableNumber(get(iMin)),
      minHeightInclusive: parseBool(get(iMinInc), false),
      maxHeightInclusiveM: parseNullableNumber(get(iMax)),
      lateralSetbackM: parseNullableNumber(get(iLat)),
      rearSetbackM: parseNullableNumber(get(iRear)),
      sourceDocument: cleanStr(get(iDoc)) ?? sourceLabel,
      sourceTable: cleanStr(get(iTab)),
      validationStatus: normalizeStatus(get(iStatus), mode),
      notes: cleanStr(get(iNotes)),
    };
  });

  return {
    schemaVersion: ANNEX15_SCHEMA_VERSION,
    tableId: `anexo15-csv-${Date.now()}`,
    label: sourceLabel,
    version: `anexo15-csv-${new Date().toISOString().slice(0, 10)}`,
    mode,
    sourceDocument: sourceLabel,
    sourceTable: null,
    dataInicioVigencia: null,
    dataFimVigencia: null,
    validationStatus: mode === 'simulation' ? 'simulation-hypothetical' : 'pending-document-validation',
    isActivatedInNormativeMode: false,
    loadedAt: new Date().toISOString(),
    bands: sortBandsAscending(bands),
    over90mRule: {
      enabled: true,
      thresholdHeightM: 90,
      stepHeightM: 3.0,
      incrementSetbackM: 0.3,
      baseLateralSetbackAtThresholdM: null,
      baseRearSetbackAtThresholdM: null,
      incompleteIntervalPolicy: 'requires-validation',
      legalReference: 'Anexo 15 — regra acima de 90 m (confirmar base e fração no PDF)',
      notes: null,
    },
    divergences: [],
    warnings: [
      'Tabela importada via CSV — revise os limites e confirme vigência contra o PDF oficial antes de ativar.',
    ],
  };
}

export async function importAnnex15File(
  file: File,
  mode: UrbanParameterMode = 'normative',
): Promise<Annex15SetbackTable> {
  const text = await file.text();
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) return parseAnnex15JsonText(text, file.name, mode);
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseAnnex15CsvText(text, file.name, mode);
  }
  throw new Error('Formato não suportado para Anexo 15. Utilize .json ou .csv.');
}

export function buildAnnex15CsvTemplateText(): string {
  return `${ANNEX15_CSV_TEMPLATE_HEADER}\n`;
}

export function buildAnnex15CsvExportText(table: Annex15SetbackTable): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  const rows = [
    ANNEX15_CSV_TEMPLATE_HEADER,
    ...table.bands.map((b) =>
      [
        b.id,
        b.label ?? '',
        b.minHeightExclusiveM ?? '',
        b.minHeightInclusive ? 'true' : 'false',
        b.maxHeightInclusiveM ?? '',
        b.lateralSetbackM ?? '',
        b.rearSetbackM ?? '',
        b.sourceDocument ?? '',
        b.sourceTable ?? '',
        b.validationStatus,
        b.notes ?? '',
      ]
        .map(esc)
        .join(';'),
    ),
  ];
  return rows.join('\n');
}

export function buildAnnex15AuditJsonPayload(params: {
  table: Annex15SetbackTable;
  audit: Annex15AuditReport;
  comparison?: Annex15TableComparison | null;
}) {
  return {
    exportedAt: new Date().toISOString(),
    schemaVersion: params.table.schemaVersion,
    tableVersion: params.table.version,
    sourceDocument: params.table.sourceDocument,
    isActivatedInNormativeMode: params.table.isActivatedInNormativeMode,
    audit: params.audit,
    over90mRule: params.table.over90mRule,
    divergences: params.table.divergences,
    comparison: params.comparison ?? null,
    nonHomologationNotice:
      'A transcrição documental não constitui homologação jurídica. Confirme vigência e eventuais alterações legislativas posteriores antes de uso normativo vinculante.',
  };
}
