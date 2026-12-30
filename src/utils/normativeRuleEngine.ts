import type {
  Annex15LookupResult,
  Annex15Over90mPolicy,
  Annex15SetbackTable,
  DocumentaryDivergenceRecord,
  LotNormativeEvaluation,
  LotReacPreparation,
  NormativeAuditIssue,
  NormativeEvaluationStatus,
  NormativeMatrixAuditReport,
  NormativeMatrixComparison,
  NormativePortionEvaluation,
  NormativeRule,
  NormativeRuleConditionEvaluation,
  NormativeRuleContextInput,
  NormativeRuleException,
  NormativeRuleSetbacks,
  NormativeRulesMatrix,
  NormativeRuleValidationStatus,
  NormativeValidityCheck,
  UrbanParameterMode,
  UrbanParameterTable,
  UrbanVolumetryEnvelopeOutput,
  VerticalSteppingTier,
} from '../types/geoarch';
import {
  NORMATIVE_CSV_TEMPLATE_HEADER,
  NORMATIVE_MATRIX_SCHEMA_VERSION,
  VITORIA_NORMATIVE_DOCUMENTS_CATALOG,
} from '../constants/normativeBase';
import {VITORIA_PDU_2018_PENDING_ZONES} from '../constants/urbanParameters';
import {
  computeVerticalSteppingTiers,
  lookupAnnex15Setback,
} from './annex15SetbackEngine';

const REQUIRES_VALIDATION_LABEL = 'Requer validação normativa';

function normText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseIsoDateMs(raw: string | null | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const parsed = Date.parse(raw.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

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

function formatEffectivePeriod(rule: NormativeRule): string {
  if (!rule.dataInicioVigencia && !rule.dataFimVigencia) {
    return 'Vigência não confirmada';
  }
  const start = rule.dataInicioVigencia || 'início n/i';
  const end = rule.dataFimVigencia || 'em aberto';
  return `${start} a ${end}`;
}

function formatRuleLegalSource(rule: NormativeRule): string {
  const parts: string[] = [];
  if (rule.referenciaLegal) parts.push(rule.referenciaLegal);
  if (rule.anexo) parts.push(rule.anexo);
  if (rule.artigo) parts.push(rule.artigo);
  if (rule.tabela && !rule.tabela.startsWith('http')) parts.push(`Tabela ${rule.tabela}`);
  return parts.length > 0 ? parts.join(' · ') : 'Referência legal não informada';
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

function hasAnyIndexParams(rule: NormativeRule): boolean {
  return rule.caBasico !== null || rule.caMaximo !== null;
}

function isRuleParametersDivergent(a: NormativeRule, b: NormativeRule): boolean {
  return (
    a.caBasico !== b.caBasico ||
    a.caMaximo !== b.caMaximo ||
    a.taxaOcupacao !== b.taxaOcupacao ||
    a.taxaPermeabilidade !== b.taxaPermeabilidade ||
    String(a.gabaritoMax ?? '') !== String(b.gabaritoMax ?? '') ||
    a.alturaMax !== b.alturaMax
  );
}

/**
 * Avalia se a regra possui vigência confirmada na data de referência.
 * Nunca presume que textos originais de 2018 estejam vigentes em 2026 sem data de vigência.
 */
export function checkRuleValidityAtDate(
  rule: NormativeRule,
  referenceDateIso?: string | null,
): NormativeValidityCheck {
  if (rule.statusValidacao === 'superseded') return 'expired';
  const startMs = parseIsoDateMs(rule.dataInicioVigencia);
  const endMs = parseIsoDateMs(rule.dataFimVigencia);
  if (startMs === null && endMs === null) {
    return 'unconfirmed';
  }
  const refMs = parseIsoDateMs(referenceDateIso) ?? Date.now();
  if (startMs !== null && refMs < startMs) return 'future';
  if (endMs !== null && refMs > endMs) return 'expired';
  if (startMs === null) return 'unconfirmed';
  return 'effective';
}

/**
 * Avalia todas as condições de uma regra normativa frente ao contexto do lote/porção.
 */
export function evaluateNormativeRuleConditions(
  rule: NormativeRule,
  ctx: NormativeRuleContextInput,
): NormativeRuleConditionEvaluation {
  const satisfiedConditions: string[] = [];
  const unsatisfiedConditions: string[] = [];
  const unverifiedConditions: string[] = [];
  const triggeredExceptions: string[] = [];
  const conflictNotes: string[] = [];

  // 1. Zona
  if (normText(rule.zona) !== normText(ctx.zoneCode)) {
    unsatisfiedConditions.push(`Zona divergente (regra: ${rule.zona}, porção: ${ctx.zoneCode}).`);
  } else {
    satisfiedConditions.push(`Zona compatível (${rule.zona}).`);
  }

  // 2. Vigência
  const validityCheck = checkRuleValidityAtDate(rule, ctx.referenceDate);
  if (validityCheck === 'effective') {
    satisfiedConditions.push(`Vigência confirmada (${formatEffectivePeriod(rule)}).`);
  } else if (validityCheck === 'unconfirmed') {
    unverifiedConditions.push(
      `Vigência não confirmada para ${ctx.referenceDate || 'a data de referência'} (não presumir validade integral de texto de 2018).`,
    );
  } else if (validityCheck === 'future') {
    unsatisfiedConditions.push(
      `Regra com início futuro (${rule.dataInicioVigencia}) em relação à data de referência.`,
    );
  } else {
    unsatisfiedConditions.push(`Regra fora de vigência / substituída (${formatEffectivePeriod(rule)}).`);
  }

  // 3. Categoria de uso
  if (rule.categoriaUso) {
    if (!ctx.useCategory) {
      unverifiedConditions.push(
        `Categoria de uso exigida pela regra (${rule.categoriaUso}), mas não informada na análise.`,
      );
    } else if (normText(rule.categoriaUso) === normText(ctx.useCategory)) {
      satisfiedConditions.push(`Categoria de uso atendida (${rule.categoriaUso}).`);
    } else {
      unsatisfiedConditions.push(
        `Categoria de uso não atendida (exigido: ${rule.categoriaUso}; informado: ${ctx.useCategory}).`,
      );
    }
  } else {
    satisfiedConditions.push('Independe de categoria de uso específica.');
  }

  // 4. Faixa de área do lote
  if (rule.areaLoteMin !== null || rule.areaLoteMax !== null) {
    if (!Number.isFinite(ctx.lotAreaM2) || ctx.lotAreaM2 <= 0) {
      unverifiedConditions.push('Área do lote indisponível para validar faixa mínima/máxima.');
    } else {
      const minOk = rule.areaLoteMin === null || ctx.lotAreaM2 >= rule.areaLoteMin;
      const maxOk = rule.areaLoteMax === null || ctx.lotAreaM2 <= rule.areaLoteMax;
      if (minOk && maxOk) {
        satisfiedConditions.push(
          `Área do lote (${ctx.lotAreaM2.toFixed(1)} m²) dentro da faixa [${rule.areaLoteMin ?? 0} – ${rule.areaLoteMax ?? '∞'} m²].`,
        );
      } else {
        unsatisfiedConditions.push(
          `Área do lote (${ctx.lotAreaM2.toFixed(1)} m²) fora da faixa [${rule.areaLoteMin ?? 0} – ${rule.areaLoteMax ?? '∞'} m²].`,
        );
      }
    }
  }

  // 5. Hierarquia viária
  if (rule.hierarquiaViaria) {
    if (!ctx.roadHierarchy) {
      unverifiedConditions.push(
        `Hierarquia viária exigida pela regra (${rule.hierarquiaViaria}), mas não verificada para o lote.`,
      );
    } else if (normText(rule.hierarquiaViaria) === normText(ctx.roadHierarchy)) {
      satisfiedConditions.push(`Hierarquia viária atendida (${rule.hierarquiaViaria}).`);
    } else {
      unsatisfiedConditions.push(
        `Hierarquia viária divergente (exigida: ${rule.hierarquiaViaria}; informada: ${ctx.roadHierarchy}).`,
      );
    }
  }

  // 6. Condições espaciais / territoriais / ZEIU / ambientais / patrimoniais
  const sc = rule.condicoesEspaciais;
  if (sc.zeiu) {
    if (!ctx.zeiu) {
      unverifiedConditions.push(
        `Condição territorial especial ${sc.zeiu} exige confirmação cadastral explícita.`,
      );
    } else if (normText(sc.zeiu) === normText(ctx.zeiu)) {
      satisfiedConditions.push(`Condição territorial atendida (${sc.zeiu}).`);
    } else {
      unsatisfiedConditions.push(
        `Condição territorial divergente (regra: ${sc.zeiu}; lote: ${ctx.zeiu}).`,
      );
    }
  }
  if (sc.territorialScope) {
    if (!ctx.territorialScope) {
      unverifiedConditions.push(`Escopo territorial "${sc.territorialScope}" requer verificação espacial.`);
    } else if (normText(sc.territorialScope) === normText(ctx.territorialScope)) {
      satisfiedConditions.push(`Escopo territorial atendido (${sc.territorialScope}).`);
    } else {
      unsatisfiedConditions.push(
        `Escopo territorial divergente (regra: ${sc.territorialScope}; lote: ${ctx.territorialScope}).`,
      );
    }
  }
  if (sc.environmentalRestrictions) {
    if (ctx.hasEnvironmentalRestriction === null || ctx.hasEnvironmentalRestriction === undefined) {
      unverifiedConditions.push(`Restrição ambiental registrada: ${sc.environmentalRestrictions}`);
    } else if (ctx.hasEnvironmentalRestriction) {
      triggeredExceptions.push(`Incidência ambiental: ${sc.environmentalRestrictions}`);
    }
  }
  if (sc.heritageRestrictions) {
    if (ctx.hasHeritageRestriction === null || ctx.hasHeritageRestriction === undefined) {
      unverifiedConditions.push(`Restrição patrimonial registrada: ${sc.heritageRestrictions}`);
    } else if (ctx.hasHeritageRestriction) {
      triggeredExceptions.push(`Incidência patrimonial: ${sc.heritageRestrictions}`);
    }
  }
  if (sc.specialConditions) {
    unverifiedConditions.push(`Condição especial: ${sc.specialConditions}`);
  }

  // 7. Exceções e natureza da regra
  for (const ex of rule.excecoes) {
    triggeredExceptions.push(
      `${ex.description}${ex.legalBasis ? ` (${ex.legalBasis})` : ''}`,
    );
    if (ex.requiresManualReview) {
      conflictNotes.push(`Exceção exige revisão técnica/jurídica: ${ex.description}`);
    }
  }

  // 8. Importação simplificada legada
  if (rule.isSimplifiedLegacyImport) {
    unverifiedConditions.push(
      'Regra proveniente de importador simplificado legado (não substitui matriz normativa condicional completa).',
    );
  }

  const applicable = unsatisfiedConditions.length === 0;
  return {
    ruleId: rule.idRegra,
    applicable,
    validityCheck,
    satisfiedConditions,
    unsatisfiedConditions,
    unverifiedConditions,
    triggeredExceptions,
    conflictNotes,
  };
}

/**
 * Resolve e avalia as regras aplicáveis a uma única porção de zoneamento do lote.
 * - Não revoga automaticamente regras gerais por regras especiais sem fundamento jurídico explícito.
 * - Em caso de conflito, vigência não confirmada (no Modo Normativo) ou condição obrigatória
 *   não verificada, retorna `"Requer validação normativa"`.
 */
export function evaluatePortionNormativeRules(params: {
  context: NormativeRuleContextInput;
  intersectionAreaM2: number;
  percentOfLot: number;
  rules: NormativeRule[];
  mode: UrbanParameterMode;
  annex15Table?: Annex15SetbackTable | null;
  consideredHeightM?: number | null;
  over90mPolicyOverride?: Annex15Over90mPolicy | null;
}): NormativePortionEvaluation {
  const {
    context,
    intersectionAreaM2,
    percentOfLot,
    rules,
    mode,
    annex15Table = null,
    consideredHeightM = null,
    over90mPolicyOverride = null,
  } = params;
  const targetZoneNorm = normText(context.zoneCode);
  const candidates = rules.filter((r) => normText(r.zona) === targetZoneNorm);
  const trace: string[] = [
    `Porção ${context.zoneCode}: ${intersectionAreaM2.toFixed(1)} m² (${percentOfLot.toFixed(1)}% do lote).`,
    `Regras candidatas localizadas para ${context.zoneCode}: ${candidates.length}.`,
  ];

  const emptySetbacks: NormativeRuleSetbacks = {frontal: null, lateral: null, fundos: null, rawText: null};

  if (candidates.length === 0) {
    trace.push('Nenhuma regra encontrada para esta zona na matriz normativa ativa.');
    return {
      zoneCode: context.zoneCode,
      intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
      percentOfLot: Number(percentOfLot.toFixed(2)),
      status: 'missing-params',
      decisionLabel: REQUIRES_VALIDATION_LABEL,
      candidateRuleIds: [],
      applicableRuleIds: [],
      selectedRuleId: null,
      appliedRule: null,
      caBasico: null,
      caMaximo: null,
      taxaOcupacao: null,
      taxaPermeabilidade: null,
      gabaritoMax: null,
      alturaMax: null,
      afastamentos: emptySetbacks,
      potentialBasicM2: null,
      potentialMaxM2: null,
      satisfiedConditions: [],
      unverifiedConditions: [],
      exceptions: [],
      conflicts: [],
      pendingItems: [`Cadastrar regras normativas para a zona ${context.zoneCode}.`],
      legalSourceSummary: 'Sem regra cadastrada',
      effectivePeriodLabel: 'Vigência não confirmada',
      decisionTrace: trace,
    };
  }

  const evaluations = candidates.map((rule) => ({
    rule,
    eval: evaluateNormativeRuleConditions(rule, context),
  }));

  const applicable = evaluations.filter((e) => e.eval.applicable);
  const applicableRuleIds = applicable.map((a) => a.rule.idRegra);

  if (applicable.length === 0) {
    const expiredOnly = evaluations.every(
      (e) => e.eval.validityCheck === 'expired' || e.eval.validityCheck === 'future',
    );
    const pendingItems = evaluations.flatMap((e) => e.eval.unsatisfiedConditions.slice(0, 2));
    trace.push(
      expiredOnly
        ? 'Todas as regras candidatas estão fora do período de vigência informado.'
        : 'Nenhuma regra satisfez integralmente as condições informadas para este lote.',
    );
    return {
      zoneCode: context.zoneCode,
      intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
      percentOfLot: Number(percentOfLot.toFixed(2)),
      status: expiredOnly ? 'not-effective' : 'requires-normative-validation',
      decisionLabel: REQUIRES_VALIDATION_LABEL,
      candidateRuleIds: candidates.map((r) => r.idRegra),
      applicableRuleIds: [],
      selectedRuleId: null,
      appliedRule: null,
      caBasico: null,
      caMaximo: null,
      taxaOcupacao: null,
      taxaPermeabilidade: null,
      gabaritoMax: null,
      alturaMax: null,
      afastamentos: emptySetbacks,
      potentialBasicM2: null,
      potentialMaxM2: null,
      satisfiedConditions: [],
      unverifiedConditions: [],
      exceptions: [],
      conflicts: [],
      pendingItems: Array.from(new Set(pendingItems)),
      legalSourceSummary: candidates.map(formatRuleLegalSource).join('; '),
      effectivePeriodLabel: 'Sem regra aplicável vigente',
      decisionTrace: trace,
    };
  }

  // Checa precedência explícita / conflitos entre múltiplas regras aplicáveis
  let resolved = applicable;
  const conflicts: string[] = [];

  if (applicable.length > 1) {
    trace.push(`${applicable.length} regras aplicáveis simultaneamente — verificando precedência jurídica explícita.`);
    const withExplicitRank = applicable.filter(
      (a) =>
        typeof a.rule.explicitPrecedenceRank === 'number' &&
        Number.isFinite(a.rule.explicitPrecedenceRank) &&
        Boolean(a.rule.precedenceLegalBasis?.trim()),
    );
    const specialWithExplicitRevoke = applicable.filter(
      (a) =>
        a.rule.ruleNature === 'special' &&
        a.rule.excecoes.some((ex) => ex.explicitlySupersedesGeneralRule && Boolean(ex.legalBasis?.trim())),
    );

    if (specialWithExplicitRevoke.length === 1 && applicable.every((a) => a === specialWithExplicitRevoke[0] || a.rule.ruleNature === 'general')) {
      resolved = [specialWithExplicitRevoke[0]];
      trace.push(
        `Precedência explícita aplicada pela regra especial ${resolved[0].rule.idRegra} com fundamento jurídico documentado.`,
      );
    } else if (withExplicitRank.length === applicable.length) {
      const sorted = [...withExplicitRank].sort(
        (a, b) => (b.rule.explicitPrecedenceRank ?? 0) - (a.rule.explicitPrecedenceRank ?? 0),
      );
      const topRank = sorted[0].rule.explicitPrecedenceRank;
      const tiedTop = sorted.filter((s) => s.rule.explicitPrecedenceRank === topRank);
      if (tiedTop.length === 1) {
        resolved = [tiedTop[0]];
        trace.push(
          `Precedência explícita aplicada: ${resolved[0].rule.idRegra} (rank ${topRank}; base: ${resolved[0].rule.precedenceLegalBasis}).`,
        );
      } else {
        resolved = tiedTop;
      }
    }

    if (resolved.length > 1) {
      const divergent = resolved.some((item, idx) =>
        resolved.slice(idx + 1).some((other) => isRuleParametersDivergent(item.rule, other.rule)),
      );
      if (divergent) {
        conflicts.push(
          `Conflito normativo entre regras aplicáveis sem precedência jurídica explícita: ${resolved.map((r) => r.rule.idRegra).join(', ')}.`,
        );
        trace.push(conflicts[0]);
      } else {
        trace.push('Regras aplicáveis apresentam parâmetros idênticos; conflito de valores não identificado.');
      }
    }
  }

  // Coleta exceções, condições e verifica revogação implícita
  const chosen = resolved[0];
  const hasConflict = conflicts.length > 0;
  const allUnverified = Array.from(new Set(chosen.eval.unverifiedConditions));
  const allSatisfied = Array.from(new Set(chosen.eval.satisfiedConditions));
  const allExceptions = Array.from(new Set(chosen.eval.triggeredExceptions));
  const pendingItems: string[] = [...chosen.eval.conflictNotes];

  if (hasConflict) {
    return {
      zoneCode: context.zoneCode,
      intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
      percentOfLot: Number(percentOfLot.toFixed(2)),
      status: 'conflict',
      decisionLabel: REQUIRES_VALIDATION_LABEL,
      candidateRuleIds: candidates.map((r) => r.idRegra),
      applicableRuleIds,
      selectedRuleId: null,
      appliedRule: null,
      caBasico: null,
      caMaximo: null,
      taxaOcupacao: null,
      taxaPermeabilidade: null,
      gabaritoMax: null,
      alturaMax: null,
      afastamentos: emptySetbacks,
      potentialBasicM2: null,
      potentialMaxM2: null,
      satisfiedConditions: allSatisfied,
      unverifiedConditions: allUnverified,
      exceptions: allExceptions,
      conflicts,
      pendingItems: [...pendingItems, 'Resolver conflito normativo com fundamento legal explícito.'],
      legalSourceSummary: resolved.map((r) => formatRuleLegalSource(r.rule)).join(' | '),
      effectivePeriodLabel: resolved.map((r) => formatEffectivePeriod(r.rule)).join(' | '),
      decisionTrace: trace,
    };
  }

  const rule = chosen.rule;
  const hasCoeffs = hasAnyIndexParams(rule);
  const validityUnconfirmed = chosen.eval.validityCheck === 'unconfirmed';
  const hasBlockingUnverifiedInNormative =
    mode === 'normative' &&
    (rule.statusValidacao !== 'official-verified' ||
      validityUnconfirmed ||
      Boolean(rule.isSimplifiedLegacyImport));

  // No Modo Normativo, não calcula com base em regra sem verificação/vigência confirmada ou sem coeficientes
  if (!hasCoeffs) {
    pendingItems.push(`CA básico e CA máximo ausentes na regra ${rule.idRegra}.`);
    trace.push(`Regra ${rule.idRegra} selecionada, porém sem coeficientes de aproveitamento.`);
    return {
      zoneCode: context.zoneCode,
      intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
      percentOfLot: Number(percentOfLot.toFixed(2)),
      status: 'missing-params',
      decisionLabel: REQUIRES_VALIDATION_LABEL,
      candidateRuleIds: candidates.map((r) => r.idRegra),
      applicableRuleIds,
      selectedRuleId: rule.idRegra,
      appliedRule: rule,
      caBasico: null,
      caMaximo: null,
      taxaOcupacao: rule.taxaOcupacao,
      taxaPermeabilidade: rule.taxaPermeabilidade,
      gabaritoMax: rule.gabaritoMax,
      alturaMax: rule.alturaMax,
      afastamentos: rule.afastamentos,
      potentialBasicM2: null,
      potentialMaxM2: null,
      satisfiedConditions: allSatisfied,
      unverifiedConditions: allUnverified,
      exceptions: allExceptions,
      conflicts: [],
      pendingItems,
      legalSourceSummary: formatRuleLegalSource(rule),
      effectivePeriodLabel: formatEffectivePeriod(rule),
      decisionTrace: trace,
    };
  }

  if (hasBlockingUnverifiedInNormative) {
    if (validityUnconfirmed) {
      pendingItems.push(`Confirmar período de vigência da regra ${rule.idRegra}.`);
    }
    if (rule.statusValidacao !== 'official-verified') {
      pendingItems.push(`Validar documentalmente a regra ${rule.idRegra} (status atual: ${rule.statusValidacao}).`);
    }
    if (rule.isSimplifiedLegacyImport) {
      pendingItems.push('Substituir importação simplificada legada pela matriz normativa condicional completa.');
    }
    trace.push(
      `Regra ${rule.idRegra} possui parâmetros, porém requer validação normativa antes de produzir cálculo oficial.`,
    );
    return {
      zoneCode: context.zoneCode,
      intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
      percentOfLot: Number(percentOfLot.toFixed(2)),
      status: 'requires-normative-validation',
      decisionLabel: REQUIRES_VALIDATION_LABEL,
      candidateRuleIds: candidates.map((r) => r.idRegra),
      applicableRuleIds,
      selectedRuleId: rule.idRegra,
      appliedRule: rule,
      caBasico: null,
      caMaximo: null,
      taxaOcupacao: rule.taxaOcupacao,
      taxaPermeabilidade: rule.taxaPermeabilidade,
      gabaritoMax: rule.gabaritoMax,
      alturaMax: rule.alturaMax,
      afastamentos: rule.afastamentos,
      potentialBasicM2: null,
      potentialMaxM2: null,
      satisfiedConditions: allSatisfied,
      unverifiedConditions: allUnverified,
      exceptions: allExceptions,
      conflicts: [],
      pendingItems: Array.from(new Set(pendingItems)),
      legalSourceSummary: formatRuleLegalSource(rule),
      effectivePeriodLabel: formatEffectivePeriod(rule),
      decisionTrace: trace,
    };
  }

  // Condições obrigatórias de uso/via não verificadas bloqueiam cálculo normativo
  const hasBlockingConditionGap =
    mode === 'normative' &&
    (Boolean(rule.categoriaUso && !context.useCategory) ||
      Boolean(rule.hierarquiaViaria && !context.roadHierarchy) ||
      Boolean(rule.condicoesEspaciais.zeiu && !context.zeiu) ||
      Boolean(rule.condicoesEspaciais.territorialScope && !context.territorialScope) ||
      chosen.eval.conflictNotes.length > 0);

  if (hasBlockingConditionGap) {
    trace.push(`Regra ${rule.idRegra} depende de condições ainda não verificadas para o lote.`);
    return {
      zoneCode: context.zoneCode,
      intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
      percentOfLot: Number(percentOfLot.toFixed(2)),
      status: 'requires-normative-validation',
      decisionLabel: REQUIRES_VALIDATION_LABEL,
      candidateRuleIds: candidates.map((r) => r.idRegra),
      applicableRuleIds,
      selectedRuleId: rule.idRegra,
      appliedRule: rule,
      caBasico: null,
      caMaximo: null,
      taxaOcupacao: rule.taxaOcupacao,
      taxaPermeabilidade: rule.taxaPermeabilidade,
      gabaritoMax: rule.gabaritoMax,
      alturaMax: rule.alturaMax,
      afastamentos: rule.afastamentos,
      potentialBasicM2: null,
      potentialMaxM2: null,
      satisfiedConditions: allSatisfied,
      unverifiedConditions: allUnverified,
      exceptions: allExceptions,
      conflicts: [],
      pendingItems: Array.from(new Set([...pendingItems, ...allUnverified])),
      legalSourceSummary: formatRuleLegalSource(rule),
      effectivePeriodLabel: formatEffectivePeriod(rule),
      decisionTrace: trace,
    };
  }

  const potentialBasicM2 =
    rule.caBasico !== null ? Number((intersectionAreaM2 * rule.caBasico).toFixed(2)) : null;
  const potentialMaxM2 =
    rule.caMaximo !== null ? Number((intersectionAreaM2 * rule.caMaximo).toFixed(2)) : null;

  const annex15Required = Boolean(rule.afastamentos?.requiresAnnex15);
  const allowsVerticalStepping = Boolean(rule.afastamentos?.allowsVerticalStepping);
  const annex15Lookup: Annex15LookupResult = lookupAnnex15Setback({
    table: annex15Table,
    heightM: consideredHeightM,
    ruleRequiresAnnex15: annex15Required,
    mode,
    over90mPolicyOverride,
  });

  if (annex15Required) {
    trace.push(`Anexo 15 exigido pela regra ${rule.idRegra}: ${annex15Lookup.decisionLabel}.`);
    if (annex15Lookup.status !== 'resolved') {
      pendingItems.push(annex15Lookup.reason);
    }
  }

  trace.push(
    `Regra ${rule.idRegra} aplicada: CA básico = ${rule.caBasico ?? 'n/d'}, CA máximo = ${rule.caMaximo ?? 'n/d'}. Potencial teórico máx.: ${potentialMaxM2 !== null ? `${potentialMaxM2.toFixed(2)} m²` : 'n/d'}.`,
  );

  return {
    zoneCode: context.zoneCode,
    intersectionAreaM2: Number(intersectionAreaM2.toFixed(2)),
    percentOfLot: Number(percentOfLot.toFixed(2)),
    status: 'calculated',
    decisionLabel:
      mode === 'simulation'
        ? 'Calculado (simulação hipotética)'
        : 'Calculado (regra verificada)',
    candidateRuleIds: candidates.map((r) => r.idRegra),
    applicableRuleIds,
    selectedRuleId: rule.idRegra,
    appliedRule: rule,
    caBasico: rule.caBasico,
    caMaximo: rule.caMaximo,
    taxaOcupacao: rule.taxaOcupacao,
    taxaPermeabilidade: rule.taxaPermeabilidade,
    gabaritoMax: rule.gabaritoMax,
    alturaMax: rule.alturaMax,
    afastamentos: rule.afastamentos,
    potentialBasicM2,
    potentialMaxM2,
    satisfiedConditions: allSatisfied,
    unverifiedConditions: allUnverified,
    exceptions: allExceptions,
    conflicts: [],
    pendingItems: Array.from(new Set(pendingItems)),
    legalSourceSummary: formatRuleLegalSource(rule),
    effectivePeriodLabel: formatEffectivePeriod(rule),
    decisionTrace: trace,
    annex15Required,
    allowsVerticalStepping,
    annex15Lookup,
  };
}

/**
 * Avalia todas as porções de zoneamento de um lote sem dupla contagem
 * e produz o relatório explicativo consolidado.
 */
export function evaluateLotNormativeRules(params: {
  lotId: string;
  lotAreaM2: number;
  portions: Array<{
    zoneCode: string;
    intersectionAreaM2: number;
    percentOfLot: number;
    zeiu?: string | null;
  }>;
  matrix: NormativeRulesMatrix;
  mode: UrbanParameterMode;
  useCategory?: string | null;
  roadHierarchy?: string | null;
  hasEnvironmentalRestriction?: boolean | null;
  hasHeritageRestriction?: boolean | null;
  territorialScope?: string | null;
  referenceDate?: string | null;
  // Fase 9.2.3 — Anexo 15 condicional e escalonamento vertical
  annex15Table?: Annex15SetbackTable | null;
  consideredHeightM?: number | null;
  over90mPolicyOverride?: Annex15Over90mPolicy | null;
}): LotNormativeEvaluation {
  const {
    lotId,
    lotAreaM2,
    portions,
    matrix,
    mode,
    useCategory = null,
    roadHierarchy = null,
    hasEnvironmentalRestriction = null,
    hasHeritageRestriction = null,
    territorialScope = null,
    referenceDate = null,
    annex15Table = null,
    consideredHeightM = null,
    over90mPolicyOverride = null,
  } = params;

  const portionResults = portions.map((p) =>
    evaluatePortionNormativeRules({
      context: {
        lotId,
        zoneCode: p.zoneCode,
        lotAreaM2,
        useCategory,
        roadHierarchy,
        zeiu: p.zeiu ?? null,
        hasEnvironmentalRestriction,
        hasHeritageRestriction,
        territorialScope,
        referenceDate,
      },
      intersectionAreaM2: p.intersectionAreaM2,
      percentOfLot: p.percentOfLot,
      rules: matrix.rules,
      mode,
      annex15Table,
      consideredHeightM,
      over90mPolicyOverride,
    }),
  );

  const hasConflict = portionResults.some((p) => p.status === 'conflict');
  const hasRequiresVal = portionResults.some(
    (p) => p.status === 'requires-normative-validation' || p.status === 'not-effective',
  );
  const hasMissing = portionResults.some((p) => p.status === 'missing-params');
  const allCalculated =
    portionResults.length > 0 && portionResults.every((p) => p.status === 'calculated');

  let overallStatus: NormativeEvaluationStatus = 'missing-params';
  if (hasConflict) overallStatus = 'conflict';
  else if (hasRequiresVal) overallStatus = 'requires-normative-validation';
  else if (hasMissing) overallStatus = 'missing-params';
  else if (allCalculated) overallStatus = 'calculated';

  const totalBasic = portionResults.reduce((s, p) => s + (p.potentialBasicM2 ?? 0), 0);
  const hasAnyBasic = portionResults.some((p) => p.potentialBasicM2 !== null);
  const totalMax = portionResults.reduce((s, p) => s + (p.potentialMaxM2 ?? 0), 0);
  const hasAnyMax = portionResults.some((p) => p.potentialMaxM2 !== null);

  const decisionReport: string[] = [
    `Lote ${lotId} (${lotAreaM2.toFixed(1)} m²) avaliado com matriz "${matrix.label}" (versão ${matrix.version}).`,
    `Uso considerado: ${useCategory || 'não informado'} · Via: ${roadHierarchy || 'não verificada'} · Data de referência: ${referenceDate || 'não informada'}.`,
    ...portionResults.flatMap((p) => p.decisionTrace),
  ];

  return {
    lotId,
    evaluatedAt: new Date().toISOString(),
    matrixVersion: matrix.version,
    parameterMode: mode,
    useCategoryConsidered: useCategory,
    roadHierarchyConsidered: roadHierarchy,
    referenceDateConsidered: referenceDate,
    overallStatus,
    overallDecisionLabel:
      overallStatus === 'calculated'
        ? mode === 'simulation'
          ? 'Calculado (simulação hipotética)'
          : 'Calculado (regras verificadas)'
        : REQUIRES_VALIDATION_LABEL,
    portions: portionResults,
    appliedParametersSummary: {
      weightedCaBasic:
        hasAnyBasic && lotAreaM2 > 0 ? Number((totalBasic / lotAreaM2).toFixed(4)) : null,
      weightedCaMax:
        hasAnyMax && lotAreaM2 > 0 ? Number((totalMax / lotAreaM2).toFixed(4)) : null,
      taxaOcupacaoValues: Array.from(
        new Set(portionResults.map((p) => p.taxaOcupacao).filter((v): v is number => v !== null)),
      ),
      taxaPermeabilidadeValues: Array.from(
        new Set(
          portionResults.map((p) => p.taxaPermeabilidade).filter((v): v is number => v !== null),
        ),
      ),
      gabaritoValues: Array.from(
        new Set(
          portionResults
            .map((p) => p.gabaritoMax)
            .filter((v): v is string | number => v !== null && v !== ''),
        ),
      ),
      alturaMaxValues: Array.from(
        new Set(portionResults.map((p) => p.alturaMax).filter((v): v is number => v !== null)),
      ),
      afastamentosList: portionResults.map((p) => p.afastamentos),
    },
    satisfiedConditions: Array.from(new Set(portionResults.flatMap((p) => p.satisfiedConditions))),
    unverifiedConditions: Array.from(
      new Set(portionResults.flatMap((p) => p.unverifiedConditions)),
    ),
    exceptions: Array.from(new Set(portionResults.flatMap((p) => p.exceptions))),
    conflicts: Array.from(new Set(portionResults.flatMap((p) => p.conflicts))),
    pendingItems: Array.from(new Set(portionResults.flatMap((p) => p.pendingItems))),
    legalSources: Array.from(new Set(portionResults.map((p) => p.legalSourceSummary))),
    decisionReport,
    consideredHeightM,
    annex15TableVersion: annex15Table?.version ?? null,
    annex15Lookup:
      portionResults.find((p) => p.annex15Required)?.annex15Lookup ??
      lookupAnnex15Setback({
        table: annex15Table,
        heightM: consideredHeightM,
        ruleRequiresAnnex15: false,
        mode,
        over90mPolicyOverride,
      }),
    verticalSteppingTiers: (() => {
      const steppingPortion = portionResults.find(
        (p) => p.annex15Required && p.allowsVerticalStepping,
      );
      if (!steppingPortion) return [];
      return computeVerticalSteppingTiers({
        table: annex15Table,
        targetHeightM: consideredHeightM,
        frontalSetbackM: steppingPortion.afastamentos?.frontal ?? null,
        ruleRequiresAnnex15: true,
        allowsVerticalStepping: true,
        mode,
        over90mPolicyOverride,
      });
    })(),
  };
}

/**
 * Gera saída preparatória para a futura volumetria/simulação 3D.
 * Nunca apresenta o volume como juridicamente permitido apenas com base no CA.
 */
export function buildPreliminaryVolumetryEnvelope(params: {
  lotId: string;
  landAreaM2: number;
  potentialMaxTheoreticalM2: number | null;
  evaluation: LotNormativeEvaluation;
  lotGeometryRef?: string | null;
  consideredHeightM?: number | null;
}): UrbanVolumetryEnvelopeOutput {
  const {
    lotId,
    landAreaM2,
    potentialMaxTheoreticalM2,
    evaluation,
    lotGeometryRef = null,
    consideredHeightM = evaluation.consideredHeightM ?? null,
  } = params;
  const toValues = evaluation.appliedParametersSummary.taxaOcupacaoValues;
  const tpValues = evaluation.appliedParametersSummary.taxaPermeabilidadeValues;
  const gabValues = evaluation.appliedParametersSummary.gabaritoValues;
  const altValues = evaluation.appliedParametersSummary.alturaMaxValues;
  const firstSetbacks =
    evaluation.appliedParametersSummary.afastamentosList.find(
      (a) => a.frontal != null || a.lateral != null || a.fundos != null || a.rawText != null,
    ) ?? {frontal: null, lateral: null, fundos: null, rawText: null};

  const taxaOcupacaoPct = toValues.length > 0 ? Math.min(...toValues) : null;
  const taxaPermeabilidadePct = tpValues.length > 0 ? Math.max(...tpValues) : null;
  const gabaritoMax = gabValues.length > 0 ? gabValues[0] : null;
  const alturaMaxM = altValues.length > 0 ? Math.min(...altValues) : null;
  const annex15Lookup = evaluation.annex15Lookup ?? null;
  const requiresAnnex15 = evaluation.portions.some((p) => Boolean(p.annex15Required));
  const verticalSteppingPermitted = evaluation.portions.some((p) =>
    Boolean(p.allowsVerticalStepping),
  );
  const verticalSteppingTiers: VerticalSteppingTier[] =
    evaluation.verticalSteppingTiers ?? [];

  const resolvedLateral =
    requiresAnnex15 && annex15Lookup?.lateralSetbackM != null
      ? annex15Lookup.lateralSetbackM
      : firstSetbacks.lateral;
  const resolvedRear =
    requiresAnnex15 && annex15Lookup?.rearSetbackM != null
      ? annex15Lookup.rearSetbackM
      : firstSetbacks.fundos;

  const missingGeometricConstraints: string[] = [];
  if (taxaOcupacaoPct === null) missingGeometricConstraints.push('Taxa de ocupação (TO)');
  if (taxaPermeabilidadePct === null) {
    missingGeometricConstraints.push('Taxa de permeabilidade (TP)');
  }
  if (gabaritoMax === null) missingGeometricConstraints.push('Gabarito máximo');
  if (alturaMaxM === null && consideredHeightM === null) {
    missingGeometricConstraints.push('Altura máxima / considerada (m)');
  }
  if (firstSetbacks.frontal == null) {
    missingGeometricConstraints.push('Afastamento frontal');
  }
  if (resolvedLateral == null && !firstSetbacks.rawText) {
    missingGeometricConstraints.push('Afastamento lateral');
  }
  if (resolvedRear == null && !firstSetbacks.rawText) {
    missingGeometricConstraints.push('Afastamento de fundos');
  }
  if (requiresAnnex15 && annex15Lookup?.status !== 'resolved') {
    missingGeometricConstraints.push(`Anexo 15 (${annex15Lookup?.decisionLabel || 'pendente'})`);
  }

  const envelopeComplete = missingGeometricConstraints.length === 0;

  return {
    lotId,
    status: !envelopeComplete
      ? requiresAnnex15 || consideredHeightM !== null
        ? 'incomplete-envelope'
        : 'insufficient-geometric-params'
      : 'preliminary-study-only',
    legalDisclaimer:
      'Estudo preliminar apenas: o potencial máximo teórico (CA) e o envelope geométrico não representam capacidade legalmente aprovada nem volume permitido sem validação integral das condicionantes normativas, viárias, ambientais, patrimoniais e de aprovação municipal.',
    canRepresentLegallyPermittedVolume: false,
    landAreaM2: Number(landAreaM2.toFixed(2)),
    potentialMaxTheoreticalM2,
    taxaOcupacaoPct,
    maxFootprintByToM2:
      taxaOcupacaoPct !== null && landAreaM2 > 0
        ? Number(((landAreaM2 * taxaOcupacaoPct) / 100).toFixed(2))
        : null,
    taxaPermeabilidadePct,
    minPermeableAreaM2:
      taxaPermeabilidadePct !== null && landAreaM2 > 0
        ? Number(((landAreaM2 * taxaPermeabilidadePct) / 100).toFixed(2))
        : null,
    gabaritoMax,
    alturaMaxM,
    afastamentos: {
      ...firstSetbacks,
      lateral: resolvedLateral ?? null,
      fundos: resolvedRear ?? null,
      requiresAnnex15,
      allowsVerticalStepping: verticalSteppingPermitted,
    },
    missingGeometricConstraints,
    ruleIdsReferenced: evaluation.portions
      .map((p) => p.selectedRuleId)
      .filter((id): id is string => Boolean(id)),
    consideredHeightM: consideredHeightM ?? alturaMaxM,
    lotGeometryRef,
    zonePortionBoundsSummary: evaluation.portions.map((p) => ({
      zoneCode: p.zoneCode,
      areaM2: p.intersectionAreaM2,
      percentOfLot: p.percentOfLot,
      requiresAnnex15: Boolean(p.annex15Required),
    })),
    annex15Applied: requiresAnnex15 && annex15Lookup?.status === 'resolved',
    annex15Setbacks: annex15Lookup,
    verticalSteppingPermitted,
    verticalSteppingTiers,
    envelopeCompleteForPreliminaryStudy: envelopeComplete,
  };
}

/**
 * Gera estrutura preparatória para o futuro módulo ReAC (Decreto nº 27.034/2026).
 * - Mantém potencial ordinário rigorosamente separado do potencial transferível.
 * - Não aplica coeficientes da ZEIU 1 automaticamente.
 * - Não emite certificados ou autorizações vinculantes.
 */
export function buildLotReacPreparation(params: {
  lotId: string;
  ordinaryPotentialMaxM2: number | null;
  ordinaryPotentialRemainingM2: number | null;
  hasZeiu1Reference?: boolean;
}): LotReacPreparation {
  const {
    lotId,
    ordinaryPotentialMaxM2,
    ordinaryPotentialRemainingM2,
    hasZeiu1Reference = false,
  } = params;

  return {
    lotId,
    roleCandidate: 'undetermined',
    ordinaryPotentialMaxM2,
    ordinaryPotentialRemainingM2,
    transferablePotentialM2: null,
    receivedPotentialM2: null,
    zeiu1CoefficientAutoApplied: false,
    status: 'pending-eligibility-verification',
    legalReferences: ['Decreto nº 27.034/2026 — Programa ReAC (verificação pendente)'],
    eligibilityConditions: [
      {
        id: 'reac-doc-check',
        description: 'Confirmar enquadramento formal do imóvel no Programa ReAC conforme regulamentação vigente.',
        legalReference: 'Decreto nº 27.034/2026',
        verified: null,
        note: hasZeiu1Reference
          ? 'Lote associado a ZEIU 1 na base espacial — coeficientes específicos não são aplicados automaticamente.'
          : null,
      },
      {
        id: 'reac-transfer-flow',
        description: 'Verificar elegibilidade como imóvel cedente ou receptor e limites de transferência.',
        legalReference: 'Decreto nº 27.034/2026',
        verified: null,
        note: null,
      },
    ],
    certificatePlaceholder: null,
    nonBindingDisclaimer:
      'Estrutura preparatória não vinculante: não emite certificados, autorizações ou cálculo de potencial transferível até implementação e validação regulatória do fluxo ReAC.',
  };
}

/**
 * Audita uma matriz normativa completa:
 * - Duplicidade de ID e de assinatura condicional.
 * - Conflitos entre regras com parâmetros divergentes sem precedência jurídica explícita.
 * - Lacunas de cobertura frente às 28 zonas oficiais de Vitória (HubGeoweb/58).
 * - Períodos de vigência não confirmados, referências legais ausentes e faixas inválidas.
 */
export function auditNormativeRulesMatrix(
  matrix: NormativeRulesMatrix,
  expectedZoneCodes: string[] = VITORIA_PDU_2018_PENDING_ZONES.map((z) => z.zoneCode),
): NormativeMatrixAuditReport {
  const issues: NormativeAuditIssue[] = [];
  const seenIds = new Map<string, number>();
  const seenSignatures = new Map<string, NormativeRule[]>();
  const rulesByZone = new Map<string, NormativeRule[]>();

  let verifiedRulesCount = 0;
  let pendingValidationRulesCount = 0;
  let requiresValidationRulesCount = 0;
  let supersededRulesCount = 0;
  let simulationRulesCount = 0;
  let simplifiedLegacyRulesCount = 0;
  let unconfirmedValidityCount = 0;

  for (const r of matrix.rules) {
    const idCount = (seenIds.get(r.idRegra) ?? 0) + 1;
    seenIds.set(r.idRegra, idCount);
    if (idCount === 2) {
      issues.push({
        id: `dup-id-${r.idRegra}`,
        severity: 'error',
        kind: 'duplicate-id',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `ID de regra duplicado: ${r.idRegra}.`,
      });
    }

    const zNorm = normText(r.zona);
    const list = rulesByZone.get(zNorm) ?? [];
    list.push(r);
    rulesByZone.set(zNorm, list);

    const signature = [
      zNorm,
      normText(r.categoriaUso),
      r.areaLoteMin ?? '',
      r.areaLoteMax ?? '',
      normText(r.hierarquiaViaria),
      normText(r.condicoesEspaciais.zeiu),
      normText(r.condicoesEspaciais.territorialScope),
    ].join('|');
    const sigRules = seenSignatures.get(signature) ?? [];
    sigRules.push(r);
    seenSignatures.set(signature, sigRules);

    if (r.statusValidacao === 'official-verified') verifiedRulesCount += 1;
    else if (r.statusValidacao === 'pending-document-validation') pendingValidationRulesCount += 1;
    else if (r.statusValidacao === 'requires-normative-validation') requiresValidationRulesCount += 1;
    else if (r.statusValidacao === 'superseded') supersededRulesCount += 1;
    else if (r.statusValidacao === 'simulation-hypothetical') simulationRulesCount += 1;

    if (r.isSimplifiedLegacyImport) {
      simplifiedLegacyRulesCount += 1;
      issues.push({
        id: `legacy-${r.idRegra}`,
        severity: 'warning',
        kind: 'simplified-legacy-import',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra} veio de importação simplificada e não deve ser tratada como norma completa.`,
      });
    }

    if (!r.referenciaLegal || !r.referenciaLegal.trim()) {
      issues.push({
        id: `noref-${r.idRegra}`,
        severity: 'warning',
        kind: 'missing-legal-ref',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra} sem referência legal preenchida.`,
      });
    }

    if (checkRuleValidityAtDate(r) === 'unconfirmed') {
      unconfirmedValidityCount += 1;
      issues.push({
        id: `val-${r.idRegra}`,
        severity: 'info',
        kind: 'unconfirmed-validity',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra} sem período de vigência confirmado.`,
      });
    }

    if (!hasAnyIndexParams(r)) {
      issues.push({
        id: `nopar-${r.idRegra}`,
        severity: 'info',
        kind: 'missing-params',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra} sem CA básico/máximo preenchido.`,
      });
    }

    if (r.caBasico !== null && r.caMaximo !== null && r.caBasico > r.caMaximo) {
      issues.push({
        id: `range-ca-${r.idRegra}`,
        severity: 'error',
        kind: 'invalid-range',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra}: CA básico (${r.caBasico}) maior que CA máximo (${r.caMaximo}).`,
      });
    }
    if (r.areaLoteMin !== null && r.areaLoteMax !== null && r.areaLoteMin > r.areaLoteMax) {
      issues.push({
        id: `range-area-${r.idRegra}`,
        severity: 'error',
        kind: 'invalid-range',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra}: área mínima (${r.areaLoteMin}) maior que área máxima (${r.areaLoteMax}).`,
      });
    }
    if (r.taxaOcupacao !== null && (r.taxaOcupacao < 0 || r.taxaOcupacao > 100)) {
      issues.push({
        id: `range-to-${r.idRegra}`,
        severity: 'error',
        kind: 'invalid-range',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra}: taxa de ocupação fora do intervalo 0–100%.`,
      });
    }
    if (
      r.taxaPermeabilidade !== null &&
      (r.taxaPermeabilidade < 0 || r.taxaPermeabilidade > 100)
    ) {
      issues.push({
        id: `range-tp-${r.idRegra}`,
        severity: 'error',
        kind: 'invalid-range',
        zoneCode: r.zona,
        ruleIds: [r.idRegra],
        message: `Regra ${r.idRegra}: taxa de permeabilidade fora do intervalo 0–100%.`,
      });
    }
  }

  let duplicateSignaturesCount = 0;
  let conflictsCount = 0;
  for (const [, groupRules] of seenSignatures.entries()) {
    if (groupRules.length > 1) {
      duplicateSignaturesCount += 1;
      const ids = groupRules.map((r) => r.idRegra);
      const hasDivergence = groupRules.some((r, idx) =>
        groupRules.slice(idx + 1).some((o) => isRuleParametersDivergent(r, o)),
      );
      const hasExplicitPrecedence = groupRules.every(
        (r) =>
          (typeof r.explicitPrecedenceRank === 'number' && Boolean(r.precedenceLegalBasis)) ||
          r.excecoes.some((ex) => ex.explicitlySupersedesGeneralRule && Boolean(ex.legalBasis)),
      );
      if (hasDivergence && !hasExplicitPrecedence) {
        conflictsCount += 1;
        issues.push({
          id: `conflict-${ids.join('-')}`,
          severity: 'error',
          kind: 'conflict',
          zoneCode: groupRules[0]?.zona ?? null,
          ruleIds: ids,
          message: `Conflito normativo entre ${ids.join(', ')} (mesmas condições, parâmetros divergentes e sem precedência jurídica explícita).`,
        });
      } else {
        issues.push({
          id: `dupsig-${ids.join('-')}`,
          severity: 'warning',
          kind: 'duplicate-signature',
          zoneCode: groupRules[0]?.zona ?? null,
          ruleIds: ids,
          message: `Assinatura condicional duplicada entre ${ids.join(', ')}.`,
        });
      }
    }
  }

  const missingZones = expectedZoneCodes.filter((code) => !rulesByZone.has(normText(code)));
  for (const mz of missingZones) {
    issues.push({
      id: `gap-${mz}`,
      severity: 'warning',
      kind: 'coverage-gap',
      zoneCode: mz,
      ruleIds: [],
      message: `Lacuna de cobertura: nenhuma regra cadastrada para a zona ${mz}.`,
    });
  }

  const zonesWithMultipleRulesCount = Array.from(rulesByZone.values()).filter(
    (list) => list.length > 1,
  ).length;

  const warnings: string[] = [];
  if (missingZones.length > 0) {
    warnings.push(`${missingZones.length} zona(s) sem nenhuma regra cadastrada.`);
  }
  if (conflictsCount > 0) {
    warnings.push(`${conflictsCount} conflito(s) normativo(s) sem precedência explícita.`);
  }
  if (unconfirmedValidityCount > 0) {
    warnings.push(`${unconfirmedValidityCount} regra(s) sem vigência confirmada.`);
  }
  if (simplifiedLegacyRulesCount > 0) {
    warnings.push(
      `${simplifiedLegacyRulesCount} regra(s) proveniente(s) de importação simplificada legada.`,
    );
  }

  return {
    auditedAt: new Date().toISOString(),
    matrixVersion: matrix.version,
    totalRules: matrix.rules.length,
    verifiedRulesCount,
    pendingValidationRulesCount,
    requiresValidationRulesCount,
    supersededRulesCount,
    simulationRulesCount,
    simplifiedLegacyRulesCount,
    zonesExpectedCount: expectedZoneCodes.length,
    zonesCoveredCount: expectedZoneCodes.length - missingZones.length,
    zonesWithMultipleRulesCount,
    missingZones,
    duplicateIdsCount: issues.filter((i) => i.kind === 'duplicate-id').length,
    duplicateSignaturesCount,
    conflictsCount,
    unconfirmedValidityCount,
    issues,
    warnings,
  };
}

/** Compara duas versões da matriz normativa. */
export function compareNormativeMatrices(
  base: NormativeRulesMatrix,
  next: NormativeRulesMatrix,
): NormativeMatrixComparison {
  const baseById = new Map(base.rules.map((r) => [r.idRegra, r]));
  const nextById = new Map(next.rules.map((r) => [r.idRegra, r]));

  const addedRuleIds: string[] = [];
  const removedRuleIds: string[] = [];
  const modifiedRuleIds: string[] = [];

  for (const [id, nextRule] of nextById.entries()) {
    const baseRule = baseById.get(id);
    if (!baseRule) {
      addedRuleIds.push(id);
    } else if (JSON.stringify(baseRule) !== JSON.stringify(nextRule)) {
      modifiedRuleIds.push(id);
    }
  }
  for (const id of baseById.keys()) {
    if (!nextById.has(id)) removedRuleIds.push(id);
  }

  const baseAudit = auditNormativeRulesMatrix(base);
  const nextAudit = auditNormativeRulesMatrix(next);

  return {
    baseVersion: base.version,
    nextVersion: next.version,
    addedRuleIds,
    removedRuleIds,
    modifiedRuleIds,
    coverageDeltaZones: nextAudit.zonesCoveredCount - baseAudit.zonesCoveredCount,
    conflictsDelta: nextAudit.conflictsCount - baseAudit.conflictsCount,
  };
}

function normalizeValidationStatus(
  raw: unknown,
  mode: UrbanParameterMode,
  hasCoeffs: boolean,
): NormativeRuleValidationStatus {
  const s = normText(typeof raw === 'string' ? raw : '');
  if (mode === 'simulation') return 'simulation-hypothetical';
  if (s === 'OFFICIAL-VERIFIED' || s === 'OFFICIAL_VERIFIED' || s === 'OFICIAL-VALIDADA') {
    return 'official-verified';
  }
  if (s === 'SUPERSEDED' || s === 'REVOGADA') return 'superseded';
  if (s === 'REQUIRES-NORMATIVE-VALIDATION' || s === 'REQUER-VALIDACAO') {
    return 'requires-normative-validation';
  }
  if (!hasCoeffs) return 'pending-document-validation';
  return 'requires-normative-validation';
}

function parseExceptions(raw: unknown): NormativeRuleException[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => {
        const o = item as Record<string, unknown>;
        return {
          id: cleanStr(o.id) ?? `EXC-${idx + 1}`,
          description: cleanStr(o.description) ?? 'Exceção sem descrição',
          legalBasis: cleanStr(o.legalBasis),
          requiresManualReview: Boolean(o.requiresManualReview ?? true),
          explicitlySupersedesGeneralRule: Boolean(o.explicitlySupersedesGeneralRule),
        };
      });
  }
  const text = cleanStr(raw);
  if (!text) return [];
  return text
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((desc, idx) => ({
      id: `EXC-${idx + 1}`,
      description: desc,
      legalBasis: null,
      requiresManualReview: true,
      explicitlySupersedesGeneralRule: false,
    }));
}

/**
 * Converte tabela simplificada legada (Fase 9.2) em matriz normativa.
 * Nunca trata registros simplificados como normas condicionais completas!
 */
export function convertLegacyParameterTableToNormativeMatrix(
  table: UrbanParameterTable,
): NormativeRulesMatrix {
  const rules: NormativeRule[] = table.zones.map((z) => ({
    idRegra: `LEGACY-${z.zoneCode.replace(/\s+/g, '-')}-${table.version}`,
    zona: z.zoneCode,
    nomeZona: z.zoneName,
    categoriaUso: null,
    areaLoteMin: null,
    areaLoteMax: null,
    hierarquiaViaria: null,
    condicoesEspaciais: {
      territorialScope: null,
      zeiu: z.zeiu ?? null,
      environmentalRestrictions: null,
      heritageRestrictions: null,
      specialConditions: z.restrictions ?? null,
    },
    caBasico: z.caBasico,
    caMaximo: z.caMaximo,
    taxaOcupacao: z.taxaOcupacao,
    taxaPermeabilidade: z.taxaPermeabilidade,
    gabaritoMax: z.gabaritoMax,
    alturaMax: null,
    afastamentos: {
      frontal: null,
      lateral: null,
      fundos: null,
      rawText: z.recuos ?? null,
    },
    excecoes: [],
    referenciaLegal: z.sourceLaw || 'Importação simplificada legada',
    artigo: null,
    anexo: null,
    tabela: z.officialTableUrl ?? null,
    dataInicioVigencia: z.effectiveDate ?? null,
    dataFimVigencia: null,
    statusValidacao:
      table.mode === 'simulation'
        ? 'simulation-hypothetical'
        : z.caBasico !== null || z.caMaximo !== null
          ? 'requires-normative-validation'
          : 'pending-document-validation',
    observacoes:
      'Convertido do formato simplificado legado (Fase 9.2). Não equivale a matriz normativa condicional completa.',
    isSimplifiedLegacyImport: true,
    ruleNature: 'general',
  }));

  return {
    schemaVersion: NORMATIVE_MATRIX_SCHEMA_VERSION,
    matrixId: `legacy-${Date.now()}`,
    label: `${table.label} (legado simplificado)`,
    version: table.version,
    mode: table.mode,
    sourceDescription: table.sourceDescription,
    referenceDocumentIds: [],
    loadedAt: table.loadedAt,
    isActivatedInNormativeMode: false,
    rules,
    warnings: [
      'Matriz originada de tabela simplificada legada — requer revisão antes de ativação no Modo Normativo.',
    ],
  };
}

/**
 * Importa matriz normativa completa a partir de CSV (delimitador ';' ou ',').
 * Não inventa valores para colunas vazias ou pendentes.
 */
export function parseNormativeMatrixCsvText(
  csvText: string,
  sourceLabel: string,
  mode: UrbanParameterMode = 'normative',
): NormativeRulesMatrix {
  const clean = csvText.replace(/^\uFEFF/, '').trim();
  const lines = clean.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (lines.length < 2) {
    throw new Error('CSV da matriz normativa vazio ou sem registros.');
  }
  const sep = lines[0].includes(';') ? ';' : ',';
  const headers = splitCsvLine(lines[0], sep).map((h) => h.replace(/^"|"$/g, '').toLowerCase());
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const zoneIdx = idx(['zona', 'zonecode', 'codigo_zona', 'sigla']);
  if (zoneIdx < 0) {
    throw new Error('Coluna obrigatória "zona" (ou "sigla") ausente no CSV da matriz normativa.');
  }

  const idIdx = idx(['idregra', 'id_regra', 'ruleid']);
  const nameIdx = idx(['nomezona', 'nome_zona', 'zonename']);
  const useIdx = idx(['categoriauso', 'categoria_uso', 'uso']);
  const minAreaIdx = idx(['arealotemin', 'area_lote_min']);
  const maxAreaIdx = idx(['arealotemax', 'area_lote_max']);
  const roadIdx = idx(['hierarquiaviaria', 'hierarquia_viaria', 'via']);
  const scopeIdx = idx(['territorialscope', 'escopo_territorial', 'localizacao']);
  const zeiuIdx = idx(['zeiu']);
  const envIdx = idx(['environmentalrestrictions', 'restricao_ambiental']);
  const herIdx = idx(['heritagerestrictions', 'restricao_patrimonial']);
  const specIdx = idx(['specialconditions', 'condicoes_especiais']);
  const caBasIdx = idx(['cabasico', 'ca_basico']);
  const caMaxIdx = idx(['camaximo', 'ca_maximo', 'ca_max']);
  const toIdx = idx(['taxaocupacao', 'taxa_ocupacao', 'to']);
  const tpIdx = idx(['taxapermeabilidade', 'taxa_permeabilidade', 'tp']);
  const gabIdx = idx(['gabaritomax', 'gabarito_max', 'gabarito']);
  const altIdx = idx(['alturamax', 'altura_max']);
  const frIdx = idx(['afastamentofrontal', 'afastamento_frontal', 'recuo_frontal']);
  const latIdx = idx(['afastamentolateral', 'afastamento_lateral', 'recuo_lateral']);
  const fdIdx = idx(['afastamentofundos', 'afastamento_fundos', 'recuo_fundos']);
  const excIdx = idx(['excecoes']);
  const refIdx = idx(['referencialegal', 'referencia_legal', 'fonte_legal']);
  const artIdx = idx(['artigo']);
  const anxIdx = idx(['anexo']);
  const tabIdx = idx(['tabela']);
  const iniIdx = idx(['datainiciovigencia', 'data_inicio_vigencia', 'vigencia_inicio']);
  const fimIdx = idx(['datafimvigencia', 'data_fim_vigencia', 'vigencia_fim']);
  const stIdx = idx(['statusvalidacao', 'status_validacao']);
  const natIdx = idx(['rulenature', 'natureza_regra']);
  const rankIdx = idx(['explicitprecedencerank', 'precedencia_rank']);
  const precBasisIdx = idx(['precedencelegalbasis', 'precedencia_base_legal']);
  const obsIdx = idx(['observacoes', 'obs']);

  const isLegacySimplified = idIdx < 0 && refIdx < 0 && anxIdx < 0;
  const rules: NormativeRule[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i], sep);
    const zona = cleanStr(cols[zoneIdx]);
    if (!zona) continue;
    const caBasico = caBasIdx >= 0 ? parseNullableNumber(cols[caBasIdx]) : null;
    const caMaximo = caMaxIdx >= 0 ? parseNullableNumber(cols[caMaxIdx]) : null;
    const hasCoeffs = caBasico !== null || caMaximo !== null;
    const idRegra =
      (idIdx >= 0 && cleanStr(cols[idIdx])) || `REG-${zona.replace(/\s+/g, '-')}-${i}`;
    const rawNat = natIdx >= 0 ? normText(cols[natIdx]) : '';

    rules.push({
      idRegra,
      zona,
      nomeZona: nameIdx >= 0 ? cleanStr(cols[nameIdx]) : null,
      categoriaUso: useIdx >= 0 ? cleanStr(cols[useIdx]) : null,
      areaLoteMin: minAreaIdx >= 0 ? parseNullableNumber(cols[minAreaIdx]) : null,
      areaLoteMax: maxAreaIdx >= 0 ? parseNullableNumber(cols[maxAreaIdx]) : null,
      hierarquiaViaria: roadIdx >= 0 ? cleanStr(cols[roadIdx]) : null,
      condicoesEspaciais: {
        territorialScope: scopeIdx >= 0 ? cleanStr(cols[scopeIdx]) : null,
        zeiu: zeiuIdx >= 0 ? cleanStr(cols[zeiuIdx]) : null,
        environmentalRestrictions: envIdx >= 0 ? cleanStr(cols[envIdx]) : null,
        heritageRestrictions: herIdx >= 0 ? cleanStr(cols[herIdx]) : null,
        specialConditions: specIdx >= 0 ? cleanStr(cols[specIdx]) : null,
      },
      caBasico,
      caMaximo,
      taxaOcupacao: toIdx >= 0 ? parseNullableNumber(cols[toIdx]) : null,
      taxaPermeabilidade: tpIdx >= 0 ? parseNullableNumber(cols[tpIdx]) : null,
      gabaritoMax: gabIdx >= 0 ? cleanStr(cols[gabIdx]) : null,
      alturaMax: altIdx >= 0 ? parseNullableNumber(cols[altIdx]) : null,
      afastamentos: {
        frontal: frIdx >= 0 ? cleanStr(cols[frIdx]) : null,
        lateral: latIdx >= 0 ? cleanStr(cols[latIdx]) : null,
        fundos: fdIdx >= 0 ? cleanStr(cols[fdIdx]) : null,
        rawText: null,
      },
      excecoes: excIdx >= 0 ? parseExceptions(cols[excIdx]) : [],
      referenciaLegal: refIdx >= 0 ? cleanStr(cols[refIdx]) : null,
      artigo: artIdx >= 0 ? cleanStr(cols[artIdx]) : null,
      anexo: anxIdx >= 0 ? cleanStr(cols[anxIdx]) : null,
      tabela: tabIdx >= 0 ? cleanStr(cols[tabIdx]) : null,
      dataInicioVigencia: iniIdx >= 0 ? cleanStr(cols[iniIdx]) : null,
      dataFimVigencia: fimIdx >= 0 ? cleanStr(cols[fimIdx]) : null,
      statusValidacao: normalizeValidationStatus(
        stIdx >= 0 ? cols[stIdx] : null,
        mode,
        hasCoeffs,
      ),
      observacoes: obsIdx >= 0 ? cleanStr(cols[obsIdx]) : null,
      isSimplifiedLegacyImport: isLegacySimplified,
      ruleNature: rawNat === 'SPECIAL' || rawNat === 'ESPECIAL' ? 'special' : 'general',
      explicitPrecedenceRank: rankIdx >= 0 ? parseNullableNumber(cols[rankIdx]) : null,
      precedenceLegalBasis: precBasisIdx >= 0 ? cleanStr(cols[precBasisIdx]) : null,
    });
  }

  if (rules.length === 0) {
    throw new Error('Nenhuma regra válida encontrada no arquivo CSV.');
  }

  return {
    schemaVersion: NORMATIVE_MATRIX_SCHEMA_VERSION,
    matrixId: `matrix-csv-${Date.now()}`,
    label: sourceLabel,
    version: `import-csv-${new Date().toISOString().slice(0, 10)}`,
    mode,
    sourceDescription: `Matriz normativa importada de ${sourceLabel} (pendente de revisão antes da ativação).`,
    referenceDocumentIds: VITORIA_NORMATIVE_DOCUMENTS_CATALOG.map((d) => d.id),
    loadedAt: new Date().toISOString(),
    isActivatedInNormativeMode: false,
    rules,
    warnings: isLegacySimplified
      ? [
          'O CSV parece simplificado (faltam colunas idRegra, referenciaLegal ou anexo). Registros marcados para validação normativa.',
        ]
      : [],
  };
}

/**
 * Importa matriz normativa JSON ({ rules: [...] } ou [...]).
 * Também reconhece formato legado ({ zones: [...] }) sem promovê-lo a norma completa.
 */
export function parseNormativeMatrixJsonText(
  jsonText: string,
  sourceLabel: string,
  mode: UrbanParameterMode = 'normative',
): NormativeRulesMatrix {
  const parsed = JSON.parse(jsonText) as Record<string, unknown> | unknown[];

  if (
    !Array.isArray(parsed) &&
    parsed &&
    Array.isArray(parsed.zones) &&
    !Array.isArray(parsed.rules)
  ) {
    const legacyZones = parsed.zones as Array<Record<string, unknown>>;
    const table: UrbanParameterTable = {
      mode,
      label: cleanStr(parsed.label) ?? sourceLabel,
      version: cleanStr(parsed.version) ?? 'legacy-json',
      sourceDescription: cleanStr(parsed.sourceDescription) ?? sourceLabel,
      loadedAt: new Date().toISOString(),
      zones: legacyZones.map((z) => ({
        zoneCode: String(z.zoneCode ?? '').trim(),
        zoneName: String(z.zoneName ?? z.zoneCode ?? '').trim(),
        zeiu: cleanStr(z.zeiu),
        caBasico: parseNullableNumber(z.caBasico),
        caMaximo: parseNullableNumber(z.caMaximo),
        taxaOcupacao: parseNullableNumber(z.taxaOcupacao),
        taxaPermeabilidade: parseNullableNumber(z.taxaPermeabilidade),
        gabaritoMax: cleanStr(z.gabaritoMax),
        recuos: cleanStr(z.recuos),
        restrictions: cleanStr(z.restrictions),
        sourceLaw: cleanStr(z.sourceLaw) ?? sourceLabel,
        officialTableUrl: cleanStr(z.officialTableUrl),
        effectiveDate: cleanStr(z.effectiveDate),
        version: cleanStr(z.version) ?? 'legacy-json',
        validationStatus:
          mode === 'simulation' ? 'simulation-hypothetical' : 'pending-official-params',
      })),
    };
    return convertLegacyParameterTableToNormativeMatrix(table);
  }

  const rawRules = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.rules)
      ? parsed.rules
      : Array.isArray(parsed?.regras)
        ? parsed.regras
        : null;

  if (!rawRules || rawRules.length === 0) {
    throw new Error(
      'JSON inválido: esperado objeto { rules: [...] } ou { regras: [...] } ou array de regras normativas.',
    );
  }

  const rules: NormativeRule[] = rawRules
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((r, idx): NormativeRule | null => {
      const zona = cleanStr(r.zona ?? r.zoneCode);
      if (!zona) return null;
      const caBasico = parseNullableNumber(r.caBasico);
      const caMaximo = parseNullableNumber(r.caMaximo);
      const hasCoeffs = caBasico !== null || caMaximo !== null;
      const condRaw = (r.condicoesEspaciais ?? {}) as Record<string, unknown>;
      const afRaw = (r.afastamentos ?? {}) as Record<string, unknown>;
      const rawAnnex15Flag = afRaw.requiresAnnex15 ?? r.exigeAnexo15 ?? r.requiresAnnex15;
      const rawSteppingFlag =
        afRaw.allowsVerticalStepping ?? r.permiteEscalonamento ?? r.allowsVerticalStepping;

      return {
        idRegra: cleanStr(r.idRegra) ?? `REG-${zona.replace(/\s+/g, '-')}-${idx + 1}`,
        zona,
        nomeZona: cleanStr(r.nomeZona),
        categoriaUso: cleanStr(r.categoriaUso),
        areaLoteMin: parseNullableNumber(r.areaLoteMin),
        areaLoteMax: parseNullableNumber(r.areaLoteMax),
        hierarquiaViaria: cleanStr(r.hierarquiaViaria),
        condicoesEspaciais: {
          territorialScope: cleanStr(condRaw.territorialScope),
          zeiu: cleanStr(condRaw.zeiu),
          environmentalRestrictions: cleanStr(condRaw.environmentalRestrictions),
          heritageRestrictions: cleanStr(condRaw.heritageRestrictions),
          specialConditions: cleanStr(condRaw.specialConditions),
        },
        caBasico,
        caMaximo,
        taxaOcupacao: parseNullableNumber(r.taxaOcupacao),
        taxaPermeabilidade: parseNullableNumber(r.taxaPermeabilidade),
        gabaritoMax:
          typeof r.gabaritoMax === 'number' && Number.isFinite(r.gabaritoMax)
            ? r.gabaritoMax
            : cleanStr(r.gabaritoMax),
        alturaMax: parseNullableNumber(r.alturaMax),
        afastamentos: {
          frontal:
            typeof afRaw.frontal === 'number' ? afRaw.frontal : cleanStr(afRaw.frontal),
          lateral:
            typeof afRaw.lateral === 'number' ? afRaw.lateral : cleanStr(afRaw.lateral),
          fundos: typeof afRaw.fundos === 'number' ? afRaw.fundos : cleanStr(afRaw.fundos),
          rawText: cleanStr(afRaw.rawText),
          requiresAnnex15: rawAnnex15Flag === true || rawAnnex15Flag === 'true' || rawAnnex15Flag === 'sim',
          allowsVerticalStepping:
            rawSteppingFlag === true || rawSteppingFlag === 'true' || rawSteppingFlag === 'sim',
          annex15Reference: cleanStr(afRaw.annex15Reference ?? r.referenciaAnexo15),
        },
        excecoes: parseExceptions(r.excecoes),
        referenciaLegal: cleanStr(r.referenciaLegal),
        artigo: cleanStr(r.artigo),
        anexo: cleanStr(r.anexo),
        tabela: cleanStr(r.tabela),
        dataInicioVigencia: cleanStr(r.dataInicioVigencia),
        dataFimVigencia: cleanStr(r.dataFimVigencia),
        statusValidacao: normalizeValidationStatus(r.statusValidacao, mode, hasCoeffs),
        observacoes: cleanStr(r.observacoes),
        isSimplifiedLegacyImport: Boolean(r.isSimplifiedLegacyImport),
        ruleNature: r.ruleNature === 'special' ? 'special' : 'general',
        explicitPrecedenceRank: parseNullableNumber(r.explicitPrecedenceRank),
        precedenceLegalBasis: cleanStr(r.precedenceLegalBasis),
      };
    })
    .filter((r): r is NormativeRule => r !== null);

  if (rules.length === 0) {
    throw new Error('Nenhuma regra normativa válida encontrada no JSON.');
  }

  const meta = Array.isArray(parsed) ? null : parsed;
  const rawDivergences = meta?.documentaryDivergences ?? meta?.divergencias;
  const documentaryDivergences: DocumentaryDivergenceRecord[] = Array.isArray(rawDivergences)
    ? rawDivergences
        .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
        .map((d, idx) => ({
          id: cleanStr(d.id) ?? `DIV-MAT-${idx + 1}`,
          documentRef: cleanStr(d.documentRef ?? d.documento) ?? sourceLabel,
          field: cleanStr(d.field ?? d.campo) ?? 'geral',
          jsonValue: cleanStr(d.jsonValue ?? d.valorJson),
          pdfValue: cleanStr(d.pdfValue ?? d.valorPdf),
          severity: d.severity === 'error' || d.severity === 'info' ? d.severity : 'warning',
          status: d.status === 'verified' || d.status === 'resolved' ? d.status : 'open',
          notes: cleanStr(d.notes ?? d.observacao ?? d.descricao) ?? 'Divergência registrada.',
        }))
    : [];

  return {
    schemaVersion: cleanStr(meta?.schemaVersion) ?? NORMATIVE_MATRIX_SCHEMA_VERSION,
    matrixId: cleanStr(meta?.matrixId) ?? `matrix-json-${Date.now()}`,
    label: cleanStr(meta?.label) ?? sourceLabel,
    version: cleanStr(meta?.version) ?? `import-json-${new Date().toISOString().slice(0, 10)}`,
    mode,
    sourceDescription:
      cleanStr(meta?.sourceDescription) ??
      `Matriz normativa importada de ${sourceLabel} (pendente de revisão antes da ativação).`,
    referenceDocumentIds: Array.isArray(meta?.referenceDocumentIds)
      ? (meta.referenceDocumentIds as string[]).map(String)
      : VITORIA_NORMATIVE_DOCUMENTS_CATALOG.map((d) => d.id),
    loadedAt: new Date().toISOString(),
    isActivatedInNormativeMode: false,
    rules,
    warnings: Array.isArray(meta?.warnings) ? (meta.warnings as string[]).map(String) : [],
    documentaryDivergences,
  };
}

export async function importNormativeMatrixFile(
  file: File,
  mode: UrbanParameterMode = 'normative',
): Promise<NormativeRulesMatrix> {
  const text = await file.text();
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) return parseNormativeMatrixJsonText(text, file.name, mode);
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseNormativeMatrixCsvText(text, file.name, mode);
  }
  throw new Error('Formato não suportado. Utilize arquivo CSV (.csv) ou JSON (.json).');
}

export function buildNormativeCsvTemplateText(): string {
  return [
    '# Modelo estrutural vazio da matriz normativa GeoVix (Fase 9.2.2).',
    '# Nenhum coeficiente oficial foi preenchido. Preencha apenas com dados verificados na legislação vigente.',
    NORMATIVE_CSV_TEMPLATE_HEADER,
  ].join('\n');
}

export function buildNormativeAuditJsonPayload(params: {
  matrix: NormativeRulesMatrix;
  audit: NormativeMatrixAuditReport;
  comparison?: NormativeMatrixComparison | null;
  projectName?: string;
}) {
  return {
    schema: 'geovix-phase922-normative-audit-v1',
    exportedAt: new Date().toISOString(),
    projectName: params.projectName ?? 'GeoVix',
    documentCatalog: VITORIA_NORMATIVE_DOCUMENTS_CATALOG,
    matrix: params.matrix,
    audit: params.audit,
    comparison: params.comparison ?? null,
    disclaimers: [
      'Documentos de 2018 não são presumidos como integralmente vigentes em 2026 sem confirmação documental.',
      'Regras especiais não revogam regras gerais automaticamente sem fundamento jurídico explícito.',
      'Estudos volumétricos 3D baseados nesta matriz têm caráter preliminar até validação das restrições geométricas.',
      'Estruturas ReAC (Decreto nº 27.034/2026) são preparatórias e não emitem certificados nem autorizações.',
    ],
  };
}
