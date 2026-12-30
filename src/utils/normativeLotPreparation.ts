import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, Geometry, MultiPolygon, Polygon} from 'geojson';
import type {
  Annex9CellValue,
  Annex9IndicesConsolidationPackage,
  Annex9Table01Record,
  Annex9Table02Rule,
  LotPreliminarySimulationResult,
  LotPreliminaryZoneTrace,
  LotSimulationCalcStatus,
  LotZonePortionInput,
  NormativeCalcCoverageZoneItem,
  NormativeCalculationParameterCoverage,
  NormativeLotUseScenario,
  NormativeMatrixLinkAudit,
  NormativeRulesMatrix,
  NormativeTranscriptionLinkDiagnostic,
} from '../types/geoarch';
import {PHASE_924_VALIDITY_NOTICE} from '../constants/normativeBase';

export const NORMATIVE_LOT_USE_SCENARIO_OPTIONS: Array<{
  value: NormativeLotUseScenario;
  label: string;
}> = [
  {value: 'residencial-r1-r2-r3', label: 'Residencial (R1 / R2 / R3)'},
  {value: 'misto-r4', label: 'Misto / R4'},
  {value: 'hotel-aparthotel', label: 'Hotel / Apart-hotel'},
  {value: 'nao-residencial', label: 'Não residencial'},
];

function normZone(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}

function toPolyFeature(
  f: Feature<Geometry> | null | undefined,
): Feature<Polygon | MultiPolygon> | null {
  if (!f?.geometry) return null;
  if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon') return null;
  return f as Feature<Polygon | MultiPolygon>;
}

/**
 * Intersecta a geometria de um lote com os polígonos de zoneamento oficiais.
 * - Descarta contatos de área nula (< 0,01 m²).
 * - Se houver sobreposição entre polígonos de zona, normaliza proporcionalmente
 *   para evitar dupla contagem sem presumir prevalência jurídica.
 */
export function intersectLotGeometryWithZoning(
  lotFeature: Feature<Geometry>,
  zoningFc: FeatureCollection<Geometry>,
): {
  totalLotAreaM2: number;
  portions: LotZonePortionInput[];
  hasOverlapBetweenZones: boolean;
  overlapAreaM2: number;
  uncoveredAreaM2: number;
} {
  const lotPoly = toPolyFeature(lotFeature);
  if (!lotPoly) {
    return {
      totalLotAreaM2: 0,
      portions: [],
      hasOverlapBetweenZones: false,
      overlapAreaM2: 0,
      uncoveredAreaM2: 0,
    };
  }

  let totalLotAreaM2 = 0;
  try {
    totalLotAreaM2 = turf.area(lotPoly);
  } catch {
    totalLotAreaM2 = 0;
  }
  if (!Number.isFinite(totalLotAreaM2) || totalLotAreaM2 <= 0) {
    return {
      totalLotAreaM2: 0,
      portions: [],
      hasOverlapBetweenZones: false,
      overlapAreaM2: 0,
      uncoveredAreaM2: 0,
    };
  }

  const areaByZone = new Map<string, {label: string; area: number}>();
  for (let i = 0; i < zoningFc.features.length; i += 1) {
    const zf = zoningFc.features[i];
    const zPoly = toPolyFeature(zf);
    if (!zPoly) continue;
    let inter: Feature<Polygon | MultiPolygon> | null = null;
    try {
      inter = turf.intersect(turf.featureCollection([lotPoly, zPoly]));
    } catch {
      inter = null;
    }
    if (!inter) continue;
    const area = turf.area(inter);
    if (!Number.isFinite(area) || area < 0.01) continue;
    const props = (zf.properties ?? {}) as Record<string, unknown>;
    const label = String(props.sigla ?? props.zoneCode ?? props.zona ?? `ZONA-${i + 1}`).trim();
    const key = normZone(label);
    const prev = areaByZone.get(key);
    areaByZone.set(key, {label: prev?.label ?? label, area: (prev?.area ?? 0) + area});
  }

  const rawSum = Array.from(areaByZone.values()).reduce((acc, v) => acc + v.area, 0);
  const hasOverlapBetweenZones = rawSum > totalLotAreaM2 * 1.005;
  const overlapAreaM2 = hasOverlapBetweenZones ? rawSum - totalLotAreaM2 : 0;
  const scaleFactor = hasOverlapBetweenZones && rawSum > 0 ? totalLotAreaM2 / rawSum : 1;

  const portions: LotZonePortionInput[] = Array.from(areaByZone.values())
    .map((entry) => {
      const effectiveAreaM2 = entry.area * scaleFactor;
      return {
        zoneCode: entry.label,
        effectiveAreaM2,
        sharePct: totalLotAreaM2 > 0 ? (effectiveAreaM2 / totalLotAreaM2) * 100 : 0,
      };
    })
    .sort((a, b) => b.effectiveAreaM2 - a.effectiveAreaM2);

  const effectiveSum = portions.reduce((acc, p) => acc + p.effectiveAreaM2, 0);
  const uncoveredAreaM2 = Math.max(0, totalLotAreaM2 - effectiveSum);

  return {
    totalLotAreaM2,
    portions,
    hasOverlapBetweenZones,
    overlapAreaM2,
    uncoveredAreaM2,
  };
}

/**
 * Diagnóstico de correspondência entre os 26 registros preliminares (T1 + T2)
 * e as 31 regras estruturadas da matriz existente (incluindo as 3 especiais).
 * Não converte transcrições em regras homologadas.
 */
export function auditTranscriptionToMatrixLinks(params: {
  matrix: NormativeRulesMatrix;
  consolidation: Annex9IndicesConsolidationPackage | null;
}): NormativeMatrixLinkAudit {
  const {matrix, consolidation} = params;
  const entries: NormativeTranscriptionLinkDiagnostic[] = [];
  const conflicts: string[] = [];
  const duplicates: string[] = [];
  const gaps: string[] = [];
  const unresolvedPrecedence: string[] = [];
  const preservedSpecialRuleIds: string[] = [];

  const matrixByZone = new Map<string, {ruleIds: string[]; specialIds: string[]}>();
  const seenRuleIds = new Set<string>();

  for (const rule of matrix.rules) {
    if (seenRuleIds.has(rule.idRegra)) {
      duplicates.push(`ID de regra duplicado na matriz: ${rule.idRegra}`);
    }
    seenRuleIds.add(rule.idRegra);

    const key = normZone(rule.zona);
    const bucket = matrixByZone.get(key) ?? {ruleIds: [], specialIds: []};
    bucket.ruleIds.push(rule.idRegra);
    if (rule.ruleNature === 'special') {
      bucket.specialIds.push(rule.idRegra);
      preservedSpecialRuleIds.push(rule.idRegra);
    }
    matrixByZone.set(key, bucket);
  }

  const seenT1Zones = new Set<string>();
  const coveredZones = new Set<string>();

  if (consolidation?.table01) {
    for (const rec of consolidation.table01.records) {
      const key = normZone(rec.zona);
      coveredZones.add(key);
      if (seenT1Zones.has(key)) {
        duplicates.push(`Zona duplicada na Tabela 01: ${rec.zona}`);
      }
      seenT1Zones.add(key);

      const m = matrixByZone.get(key);
      const notes: string[] = [];
      if (rec.remissoesECondicoes) notes.push(rec.remissoesECondicoes);

      if (!m) {
        entries.push({
          recordId: `T1-${rec.zona}`,
          sourceTable: 'tabela01',
          zona: rec.zona,
          faixaLote: null,
          matchedMatrixRuleIds: [],
          preservedSpecialRuleIds: [],
          relationStatus: 'unmatched',
          notes: [...notes, 'Zona não encontrada na matriz normativa estruturada.'],
          validityPending: true,
        });
        gaps.push(`Zona ${rec.zona} (Tabela 01) sem regra correspondente na matriz.`);
        continue;
      }

      if (rec.annexRefs.some((a) => /^ANEXO\s+(10|11|12)$/.test(a))) {
        gaps.push(
          `${rec.zona}: depende de remissão a ${rec.annexRefs
            .filter((a) => /^ANEXO\s+(10|11|12)$/.test(a))
            .join(', ')} (conteúdo ainda não transcrito).`,
        );
      }

      entries.push({
        recordId: `T1-${rec.zona}`,
        sourceTable: 'tabela01',
        zona: rec.zona,
        faixaLote: null,
        matchedMatrixRuleIds: m.ruleIds,
        preservedSpecialRuleIds: m.specialIds,
        relationStatus: m.specialIds.length > 0 ? 'linked-with-special' : 'linked-base',
        notes,
        validityPending: true,
      });
    }
  }

  if (consolidation?.table02) {
    for (const rule of consolidation.table02.rules) {
      const key = normZone(rule.zona);
      coveredZones.add(key);
      if (seenT1Zones.has(key)) {
        conflicts.push(`Sobreposição entre Tabela 01 e Tabela 02 na zona ${rule.zona}.`);
      }

      const m = matrixByZone.get(key);
      const notes: string[] = [
        'Tabela 02 sem ca_minimo, ca_hotel_aparthotel, afastamentos, parcelamento nem notas 2–7.',
      ];
      if (rule.caNaoResidencial.kind === 'null') {
        notes.push('ca_nao_residencial nulo (não determinado pela transcrição).');
        gaps.push(`${rule.zona} (${rule.faixaLote}): ca_nao_residencial ausente.`);
      }
      if (m && m.specialIds.length > 0) {
        notes.push(
          `Regra(s) especial(is) preservada(s) sem substituição: ${m.specialIds.join(', ')}.`,
        );
        unresolvedPrecedence.push(
          `${rule.zona} (${rule.faixaLote}): precedência entre regra geral da Tabela 02 e regra(s) especial(is) (${m.specialIds.join(', ')}) pendente de confirmação jurídica.`,
        );
      }

      entries.push({
        recordId: `T2-${rule.zona}-${rule.faixaLote}`,
        sourceTable: 'tabela02',
        zona: rule.zona,
        faixaLote: rule.faixaLote,
        matchedMatrixRuleIds: m?.ruleIds ?? [],
        preservedSpecialRuleIds: m?.specialIds ?? [],
        relationStatus: !m
          ? 'unmatched'
          : m.specialIds.length > 0
            ? 'linked-with-special'
            : 'partial-missing-fields',
        notes,
        validityPending: true,
      });
    }

    gaps.push(
      'Tabela 02 (ZEIS/ZOL): faltam afastamentos, ca_minimo, ca_hotel_aparthotel, testada/área mínima de parcelamento e notas 2–7.',
    );
  }

  // Zonas da matriz sem correspondência em T1 ou T2
  for (const [key] of matrixByZone.entries()) {
    if (!coveredZones.has(key)) {
      gaps.push(`Zona ${key} da matriz não possui registro na Tabela 01 nem na Tabela 02.`);
    }
  }

  // Conflitos já detectados na consolidação (ZOP 4, ZOC 1, ZOR 3, etc.)
  if (consolidation) {
    for (const inc of consolidation.incompatibilities) {
      if (inc.severity === 'critical' || inc.severity === 'warning') {
        conflicts.push(inc.description);
      }
    }
  }

  unresolvedPrecedence.push(
    'Proporcionalidade em lotes com múltiplos zoneamentos: não há autorização jurídica universal pré-configurada; cada caso exige revisão normativa.',
  );
  unresolvedPrecedence.push(
    'Vigência em 2026 da Lei nº 9.271/2018 e alterações legislativas posteriores permanecem pendentes de conferência.',
  );

  const linkedRecordsCount = entries.filter((e) => e.relationStatus !== 'unmatched').length;
  const unmatchedRecordsCount = entries.length - linkedRecordsCount;

  return {
    generatedAt: new Date().toISOString(),
    isActivatedInNormativeMode: false,
    totalTranscriptionRecords: entries.length,
    totalMatrixRules: matrix.rules.length,
    linkedRecordsCount,
    unmatchedRecordsCount,
    preservedSpecialRuleIds: Array.from(new Set(preservedSpecialRuleIds)),
    conflicts: Array.from(new Set(conflicts)),
    duplicates: Array.from(new Set(duplicates)),
    gaps: Array.from(new Set(gaps)),
    unresolvedPrecedence: Array.from(new Set(unresolvedPrecedence)),
    entries,
  };
}

/**
 * Relatório de cobertura dos parâmetros necessários ao cálculo preliminar (28 zonas)
 * para exibição na aba F. Parâm./Aud.
 */
export function buildCalculationParameterCoverageReport(
  consolidation: Annex9IndicesConsolidationPackage | null,
): NormativeCalculationParameterCoverage {
  const summary: Record<LotSimulationCalcStatus, number> = {
    calculavel: 0,
    condicionado: 0,
    incompleto: 0,
    indisponivel: 0,
  };

  if (!consolidation) {
    return {
      totalZones: 0,
      summary,
      zones: [],
      validityPendingNotice: PHASE_924_VALIDITY_NOTICE,
    };
  }

  const t1Map = new Map<string, Annex9Table01Record>();
  for (const r of consolidation.table01?.records ?? []) {
    t1Map.set(normZone(r.zona), r);
  }
  const t2Map = new Map<string, Annex9Table02Rule[]>();
  for (const r of consolidation.table02?.rules ?? []) {
    const k = normZone(r.zona);
    const list = t2Map.get(k) ?? [];
    list.push(r);
    t2Map.set(k, list);
  }

  const zones: NormativeCalcCoverageZoneItem[] = consolidation.coverageEntries.map((entry) => {
    const key = normZone(entry.zona);
    const t1 = t1Map.get(key) ?? null;
    const t2List = t2Map.get(key) ?? [];

    let hasCaByUse = false;
    let hasTo = false;
    let hasTp = false;
    let hasSetbacks = false;
    let calcStatus: LotSimulationCalcStatus;
    const reasons = [...entry.reasons];

    if (t1) {
      hasCaByUse =
        t1.caResidencialR1R2R3.kind === 'numeric' ||
        t1.caMistoR4.kind === 'numeric' ||
        t1.caHotelAparthotel.kind === 'numeric' ||
        t1.caNaoResidencial.kind === 'numeric';
      hasTo = t1.taxaOcupacaoMaximaPct.kind === 'numeric';
      hasTp = t1.taxaPermeabilidadeMinimaPct.kind === 'numeric';
      hasSetbacks =
        t1.afastamentoFrontal.kind !== 'null' &&
        t1.afastamentoFrontal.kind !== 'annex-ref' &&
        t1.afastamentoLateralFundos.kind !== 'null' &&
        t1.afastamentoLateralFundos.kind !== 'annex-ref';

      if (key === 'ZOE 1') {
        calcStatus = 'indisponivel';
        reasons.push('Todos os índices remetem ao ANEXO 11 (não transcrito).');
      } else if (key === 'ZOP 4' || key === 'ZOP 5' || key === 'ZOE 4' || entry.coverageStatus === 'conditional') {
        calcStatus = 'condicionado';
      } else if (!hasCaByUse || !hasTo || !hasTp || entry.coverageStatus === 'partial') {
        calcStatus = 'incompleto';
      } else {
        calcStatus = 'calculavel';
      }
    } else if (t2List.length > 0) {
      hasCaByUse = t2List.some(
        (r) =>
          r.caR1R2R3.kind === 'numeric' ||
          r.caMistoR4.kind === 'numeric' ||
          r.caNaoResidencial.kind === 'numeric',
      );
      hasTo = t2List.some((r) => r.taxaOcupacaoPct.kind === 'numeric');
      hasTp = t2List.some((r) => r.taxaPermeabilidadePct.kind === 'numeric');
      hasSetbacks = false;
      calcStatus =
        entry.preservedSpecialRuleIds.length > 0 || key === 'ZEIS 2'
          ? 'condicionado'
          : 'incompleto';
      reasons.push('Afastamentos ausentes na transcrição da Tabela 02.');
    } else {
      calcStatus = 'indisponivel';
    }

    summary[calcStatus] += 1;
    return {
      zona: entry.zona,
      calcStatus,
      sourceTables: entry.sourceTables,
      hasCaByUse,
      hasTo,
      hasTp,
      hasSetbacks,
      preservedSpecialRuleIds: entry.preservedSpecialRuleIds,
      reasons,
    };
  });

  return {
    totalZones: zones.length,
    summary,
    zones,
    validityPendingNotice: PHASE_924_VALIDITY_NOTICE,
  };
}

function getDistinctNumericCasFromT1(rec: Annex9Table01Record): number[] {
  const vals = [
    rec.caResidencialR1R2R3,
    rec.caMistoR4,
    rec.caHotelAparthotel,
    rec.caNaoResidencial,
  ]
    .filter((c) => c.kind === 'numeric' && c.numericValue !== null)
    .map((c) => c.numericValue as number);
  return Array.from(new Set(vals));
}

function getDistinctNumericCasFromT2(rule: Annex9Table02Rule): number[] {
  const vals = [rule.caR1R2R3, rule.caMistoR4, rule.caNaoResidencial]
    .filter((c) => c.kind === 'numeric' && c.numericValue !== null)
    .map((c) => c.numericValue as number);
  return Array.from(new Set(vals));
}

function pickTable01CaCell(
  rec: Annex9Table01Record,
  useScenario: NormativeLotUseScenario,
): Annex9CellValue {
  switch (useScenario) {
    case 'residencial-r1-r2-r3':
      return rec.caResidencialR1R2R3;
    case 'misto-r4':
      return rec.caMistoR4;
    case 'hotel-aparthotel':
      return rec.caHotelAparthotel;
    case 'nao-residencial':
      return rec.caNaoResidencial;
  }
}

function pickTable02RuleByLotArea(
  rules: Annex9Table02Rule[],
  totalLotAreaM2: number,
): Annex9Table02Rule | null {
  if (rules.length === 0) return null;
  if (rules.length === 1) return rules[0];
  for (const r of rules) {
    const minOk =
      r.areaMinExclusivaM2 === null || totalLotAreaM2 > r.areaMinExclusivaM2;
    const maxOk =
      r.areaMaxInclusivaM2 === null || totalLotAreaM2 <= r.areaMaxInclusivaM2;
    if (minOk && maxOk) return r;
  }
  return null;
}

function formatCellRaw(cell: Annex9CellValue): string {
  if (cell.kind === 'numeric') return String(cell.numericValue);
  if (cell.kind === 'na') return 'NA';
  if (cell.kind === 'annex-ref') return cell.annexRef ?? 'ANEXO';
  if (cell.kind === 'exempt') return 'ISENTO';
  if (cell.kind === 'null') return 'nulo';
  return String(cell.rawValue ?? 'condicional');
}

function worseStatus(
  a: LotSimulationCalcStatus,
  b: LotSimulationCalcStatus,
): LotSimulationCalcStatus {
  const rank: Record<LotSimulationCalcStatus, number> = {
    calculavel: 0,
    condicionado: 1,
    incompleto: 2,
    indisponivel: 3,
  };
  return rank[b] > rank[a] ? b : a;
}

/**
 * Executa a preparação do cálculo preliminar por lote em MODO DE SIMULAÇÃO TÉCNICA.
 * - NUNCA ativa parâmetros normativos pendentes.
 * - NUNCA calcula potencial residual sem área construída computável validada.
 * - NUNCA presume que o maior CA prevalece ou que a proporcionalidade multi-zona é homologada.
 * - Preserva integralmente as regras especiais de ZOL 2, ZOL 1 e ZEIS 1.
 */
export function prepareLotPreliminarySimulation(params: {
  lotId: string;
  cadastralCode: string | null;
  totalLotAreaM2: number;
  zonePortions: LotZonePortionInput[];
  useScenario: NormativeLotUseScenario | null;
  matrix: NormativeRulesMatrix;
  consolidation: Annex9IndicesConsolidationPackage | null;
}): LotPreliminarySimulationResult {
  const {
    lotId,
    cadastralCode,
    totalLotAreaM2,
    zonePortions,
    useScenario,
    matrix,
    consolidation,
  } = params;

  const specialByZone = new Map<string, string[]>();
  for (const r of matrix.rules) {
    if (r.ruleNature === 'special') {
      const k = normZone(r.zona);
      const list = specialByZone.get(k) ?? [];
      list.push(r.idRegra);
      specialByZone.set(k, list);
    }
  }

  const t1ByZone = new Map<string, Annex9Table01Record>();
  for (const r of consolidation?.table01?.records ?? []) {
    t1ByZone.set(normZone(r.zona), r);
  }
  const t2ByZone = new Map<string, Annex9Table02Rule[]>();
  for (const r of consolidation?.table02?.rules ?? []) {
    const k = normZone(r.zona);
    const list = t2ByZone.get(k) ?? [];
    list.push(r);
    t2ByZone.set(k, list);
  }

  const validPortions = zonePortions.filter(
    (p) => Number.isFinite(p.effectiveAreaM2) && p.effectiveAreaM2 > 0.01,
  );
  const hasMultipleZones = validPortions.length > 1;
  const pendingRestrictions = new Set<string>([PHASE_924_VALIDITY_NOTICE]);
  let useRequiredMissing = false;
  const zoneTraces: LotPreliminaryZoneTrace[] = [];

  for (const portion of validPortions) {
    const key = normZone(portion.zoneCode);
    const sharePct =
      portion.sharePct ??
      (totalLotAreaM2 > 0 ? (portion.effectiveAreaM2 / totalLotAreaM2) * 100 : 0);
    const specialIds = specialByZone.get(key) ?? [];
    const t1 = t1ByZone.get(key) ?? null;
    const t2List = t2ByZone.get(key) ?? [];

    const specificConditions: string[] = [];
    const unappliedReasons: string[] = [];
    let caApplied: number | null = null;
    let caRawStatus = 'indisponível';
    let toPctApplied: number | null = null;
    let toRawStatus = 'indisponível';
    let tpPctApplied: number | null = null;
    let tpRawStatus = 'indisponível';
    let sourceTable: 'tabela01' | 'tabela02' | 'unavailable' = 'unavailable';
    let selectedRuleOrFaixa = 'Sem registro T1/T2';
    let sourceDocument = 'Sem transcrição preliminar no Anexo 9';
    let status: LotSimulationCalcStatus = 'calculavel';

    if (specialIds.length > 0) {
      specificConditions.push(
        `Regra(s) especial(is) preservada(s) sem generalização: ${specialIds.join(', ')}.`,
      );
      pendingRestrictions.add(
        `${portion.zoneCode}: regra(s) especial(is) (${specialIds.join(', ')}) não generalizada(s) para todos os lotes.`,
      );
      if (key === 'ZOL 2' && totalLotAreaM2 <= 200) {
        specificConditions.push(
          'Lote <= 200 m² em ZOL 2: verificar manualmente localização (Bairro Jucutuquara, exceto Av. Paulino Müller) antes de aplicar regra especial.',
        );
      }
      status = worseStatus(status, 'condicionado');
    }

    if (t1) {
      sourceTable = 'tabela01';
      selectedRuleOrFaixa = `Tabela 01 — ${t1.zona}`;
      sourceDocument = t1.fonte;
      if (t1.remissoesECondicoes) specificConditions.push(t1.remissoesECondicoes);
      if (t1.referenciasObservacoes.length > 0) {
        specificConditions.push(`Observações: ${t1.referenciasObservacoes.join(', ')}.`);
      }

      // Alerta crítico ZOP 4: NÃO aplicar TO 30% universalmente
      if (key === 'ZOP 4') {
        toPctApplied = null;
        toRawStatus = '30% (obs. 4, 18 — bloqueado p/ uso universal)';
        unappliedReasons.push(
          'ZOP 4: TO-base 30% não aplicada universalmente — obs. 18 prevê 50% (residencial/misto) e até 60% em cones de visualização.',
        );
        pendingRestrictions.add('ZOP 4: resolver obs. 18 (TO 30%/50%/60%) e obs. 15 (adicional CA 0,5).');
        status = worseStatus(status, 'condicionado');
      } else if (t1.taxaOcupacaoMaximaPct.kind === 'numeric') {
        toPctApplied = t1.taxaOcupacaoMaximaPct.numericValue;
        toRawStatus = `${toPctApplied}%`;
      } else {
        toRawStatus = formatCellRaw(t1.taxaOcupacaoMaximaPct);
        unappliedReasons.push(`TO não aplicada (${toRawStatus}).`);
        status = worseStatus(status, t1.taxaOcupacaoMaximaPct.kind === 'annex-ref' ? 'condicionado' : 'incompleto');
      }

      if (t1.taxaPermeabilidadeMinimaPct.kind === 'numeric') {
        tpPctApplied = t1.taxaPermeabilidadeMinimaPct.numericValue;
        tpRawStatus = `${tpPctApplied}%`;
      } else {
        tpRawStatus = formatCellRaw(t1.taxaPermeabilidadeMinimaPct);
        unappliedReasons.push(`TP não aplicada (${tpRawStatus}).`);
        status = worseStatus(
          status,
          t1.taxaPermeabilidadeMinimaPct.kind === 'annex-ref' ? 'condicionado' : 'incompleto',
        );
      }

      if (key === 'ZOE 1') {
        unappliedReasons.push('ZOE 1: toda a linha remete ao ANEXO 11 (conteúdo não transcrito).');
        pendingRestrictions.add('ZOE 1: remissão integral ao ANEXO 11.');
        caRawStatus = 'ANEXO 11';
        status = 'indisponivel';
      } else {
        if (key === 'ZOP 5') pendingRestrictions.add('ZOP 5: TO e afastamento frontal remetem ao ANEXO 10.');
        if (key === 'ZOE 4') pendingRestrictions.add('ZOE 4: TO e afastamento frontal remetem ao ANEXO 12.');
        if (key === 'ZOC 1') pendingRestrictions.add('ZOC 1: conferir obs. 12 (texto refere-se à ZOC 2 Jardim Camburi).');
        if (key === 'ZOR 3') pendingRestrictions.add('ZOR 3: confirmar células mescladas (ca_minimo=0,2 com CAs NA).');

        const distinctCas = getDistinctNumericCasFromT1(t1);
        if (!useScenario) {
          if (distinctCas.length > 1) {
            useRequiredMissing = true;
            caRawStatus = `Uso necessário (${distinctCas.join(' / ')})`;
            unappliedReasons.push(
              'Categoria de uso pretendido obrigatória para selecionar o CA correto (não presumido maior CA).',
            );
            status = worseStatus(status, 'condicionado');
          } else if (distinctCas.length === 1 && key !== 'ZOR 3') {
            caApplied = distinctCas[0];
            caRawStatus = `${caApplied} (único numérico p/ usos aplicáveis)`;
            if (t1.referenciasObservacoes.length > 0) status = worseStatus(status, 'condicionado');
          } else {
            caRawStatus = 'NA / sem CA numérico';
            unappliedReasons.push('Sem CA numérico aplicável (valores NA não são convertidos para 0).');
            status = worseStatus(status, 'incompleto');
          }
        } else {
          const caCell = pickTable01CaCell(t1, useScenario);
          caRawStatus = formatCellRaw(caCell);
          if (caCell.kind === 'numeric' && caCell.numericValue !== null) {
            caApplied = caCell.numericValue;
            if (
              t1.referenciasObservacoes.some((n) =>
                ['7', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18'].includes(n),
              )
            ) {
              status = worseStatus(status, 'condicionado');
            }
          } else {
            unappliedReasons.push(
              `CA não aplicável para o uso "${useScenario}" (${caRawStatus}).`,
            );
            status = worseStatus(
              status,
              caCell.kind === 'annex-ref' ? 'condicionado' : 'incompleto',
            );
          }
        }
      }
    } else if (t2List.length > 0) {
      sourceTable = 'tabela02';
      const picked = pickTable02RuleByLotArea(t2List, totalLotAreaM2);
      if (!picked) {
        selectedRuleOrFaixa = 'Faixa de área não identificada';
        sourceDocument = t2List[0].fonte;
        unappliedReasons.push('Nenhuma faixa de área da Tabela 02 corresponde à área total do lote.');
        status = 'incompleto';
      } else {
        selectedRuleOrFaixa = `Tabela 02 — ${picked.zona} (${picked.faixaLote})`;
        sourceDocument = picked.fonte;
        specificConditions.push('Tabela 02 sem afastamentos, ca_minimo, parcelamento e notas 2–7.');

        if (key === 'ZEIS 2') {
          pendingRestrictions.add(
            'ZEIS 2: CA misto (2,4) condicionado a uso residencial multifamiliar (obs. 1) e ca_nao_residencial nulo.',
          );
          if (useScenario === 'misto-r4') {
            specificConditions.push(
              'Obs. 1: CA misto 2,4 condicionado a uso residencial multifamiliar.',
            );
            status = worseStatus(status, 'condicionado');
          }
        }

        if (picked.taxaOcupacaoPct.kind === 'numeric') {
          toPctApplied = picked.taxaOcupacaoPct.numericValue;
          toRawStatus = `${toPctApplied}%`;
        } else {
          toRawStatus = formatCellRaw(picked.taxaOcupacaoPct);
          unappliedReasons.push(`TO indisponível (${toRawStatus}).`);
          status = worseStatus(status, 'incompleto');
        }

        if (picked.taxaPermeabilidadePct.kind === 'numeric') {
          tpPctApplied = picked.taxaPermeabilidadePct.numericValue;
          tpRawStatus = `${tpPctApplied}%`;
        } else {
          tpRawStatus = formatCellRaw(picked.taxaPermeabilidadePct);
          unappliedReasons.push(`TP indisponível (${tpRawStatus}).`);
          status = worseStatus(status, 'incompleto');
        }

        const distinctCas = getDistinctNumericCasFromT2(picked);
        if (!useScenario) {
          if (distinctCas.length > 1) {
            useRequiredMissing = true;
            caRawStatus = `Uso necessário (${distinctCas.join(' / ')})`;
            unappliedReasons.push(
              'Categoria de uso pretendido obrigatória para selecionar o CA correto na Tabela 02.',
            );
            status = worseStatus(status, 'condicionado');
          } else if (distinctCas.length === 1) {
            caApplied = distinctCas[0];
            caRawStatus = `${caApplied} (comum às categorias numéricas da faixa)`;
            status = worseStatus(status, 'condicionado');
          } else {
            caRawStatus = 'nulo / NA';
            unappliedReasons.push('Sem CA numérico determinado na faixa da Tabela 02.');
            status = worseStatus(status, 'incompleto');
          }
        } else if (useScenario === 'hotel-aparthotel') {
          caRawStatus = 'ausente na Tabela 02';
          unappliedReasons.push('Tabela 02 (ZEIS/ZOL) não discrimina ca_hotel_aparthotel.');
          status = worseStatus(status, 'incompleto');
        } else {
          const cell =
            useScenario === 'residencial-r1-r2-r3'
              ? picked.caR1R2R3
              : useScenario === 'misto-r4'
                ? picked.caMistoR4
                : picked.caNaoResidencial;
          caRawStatus = formatCellRaw(cell);
          if (cell.kind === 'numeric' && cell.numericValue !== null) {
            caApplied = cell.numericValue;
            status = worseStatus(status, 'condicionado');
          } else {
            unappliedReasons.push(
              `CA não determinado para "${useScenario}" na faixa ${picked.faixaLote} (${caRawStatus}).`,
            );
            status = worseStatus(status, 'incompleto');
          }
        }
      }
    } else {
      status = 'indisponivel';
      unappliedReasons.push(
        `Zona ${portion.zoneCode} não consta na Tabela 01 nem na Tabela 02 do Anexo 9.`,
      );
      pendingRestrictions.add(`${portion.zoneCode}: sem índices nas Tabelas 01 e 02.`);
    }

    const estimatedComputableMaxM2 =
      caApplied !== null ? portion.effectiveAreaM2 * caApplied : null;
    const estimatedMaxProjectionM2 =
      toPctApplied !== null ? portion.effectiveAreaM2 * (toPctApplied / 100) : null;
    const estimatedMinPermeableM2 =
      tpPctApplied !== null ? portion.effectiveAreaM2 * (tpPctApplied / 100) : null;

    zoneTraces.push({
      zoneCode: portion.zoneCode,
      effectiveAreaM2: portion.effectiveAreaM2,
      sharePct,
      sourceTable,
      selectedRuleOrFaixa,
      useCategory: useScenario,
      caApplied,
      caRawStatus,
      toPctApplied,
      toRawStatus,
      tpPctApplied,
      tpRawStatus,
      estimatedComputableMaxM2,
      estimatedMaxProjectionM2,
      estimatedMinPermeableM2,
      sourceDocument,
      specificConditions,
      validityPending: true,
      calculationMethod: hasMultipleZones
        ? 'Simulação proporcional por porção efetiva (sujeita a validação jurídica da proporcionalidade)'
        : 'Simulação direta por área do lote × índice preliminar da faixa/uso',
      unappliedReasons,
      preservedSpecialRuleIds: specialIds,
      status,
    });
  }

  let calculationStatus: LotSimulationCalcStatus =
    zoneTraces.length === 0 ? 'indisponivel' : 'calculavel';
  for (const t of zoneTraces) {
    calculationStatus = worseStatus(calculationStatus, t.status);
  }
  if (hasMultipleZones && calculationStatus === 'calculavel') {
    calculationStatus = 'condicionado';
  }

  // Totais agregados SOMENTE quando todas as porções têm valor calculável (sem soma parcial silenciosa)
  const allComputableOk =
    zoneTraces.length > 0 && zoneTraces.every((t) => t.estimatedComputableMaxM2 !== null);
  const allProjectionOk =
    zoneTraces.length > 0 && zoneTraces.every((t) => t.estimatedMaxProjectionM2 !== null);
  const allPermeableOk =
    zoneTraces.length > 0 && zoneTraces.every((t) => t.estimatedMinPermeableM2 !== null);

  const estimatedMaxComputableAreaM2 = allComputableOk
    ? zoneTraces.reduce((acc, t) => acc + (t.estimatedComputableMaxM2 ?? 0), 0)
    : null;
  const estimatedMaxProjectionM2 = allProjectionOk
    ? zoneTraces.reduce((acc, t) => acc + (t.estimatedMaxProjectionM2 ?? 0), 0)
    : null;
  const estimatedMinPermeableAreaM2 = allPermeableOk
    ? zoneTraces.reduce((acc, t) => acc + (t.estimatedMinPermeableM2 ?? 0), 0)
    : null;

  const proportionalityStatus = !hasMultipleZones
    ? 'single-zone'
    : allComputableOk
      ? 'conditional-requires-legal-review'
      : 'not-authorized-missing-or-conflicting';

  const proportionalityNotice = !hasMultipleZones
    ? 'Lote inserido em zona única (sem ponderação multi-zona).'
    : 'Lote com múltiplos zoneamentos: não se presume prevalência do maior CA nem autorização jurídica universal da proporcionalidade. Valores agregados abaixo têm caráter exclusivamente de simulação técnica.';

  const applicableCoefficientsSummary =
    zoneTraces.length === 0
      ? 'Sem porções de zoneamento'
      : zoneTraces
          .map(
            (t) =>
              `${t.zoneCode} (${t.sharePct.toFixed(1)}%): CA=${t.caApplied ?? 'n/a'}, TO=${t.toPctApplied !== null ? `${t.toPctApplied}%` : 'n/a'}, TP=${t.tpPctApplied !== null ? `${t.tpPctApplied}%` : 'n/a'}`,
          )
          .join(' · ');

  return {
    lotId,
    cadastralCode,
    analysisMode: 'technical-simulation',
    normativeValidationStatus: 'not-validated',
    totalLotAreaM2,
    useScenario,
    useRequiredMissing,
    hasMultipleZones,
    proportionalityStatus,
    proportionalityNotice,
    zoneTraces,
    applicableCoefficientsSummary,
    estimatedMaxComputableAreaM2,
    estimatedMaxProjectionM2,
    estimatedMinPermeableAreaM2,
    residualPotentialStatus: 'unavailable-no-validated-computable-area',
    residualPotentialM2: null,
    calculationStatus,
    pendingDocumentaryRestrictions: Array.from(pendingRestrictions),
    validityWarning: PHASE_924_VALIDITY_NOTICE,
    methodologySummary:
      'Simulação técnica preliminar baseada nos índices transcritos do Anexo 9 (T1/T2) e na matriz em revisão. Não representa aprovação urbanística nem ativa regras pendentes no Modo Normativo. Potencial residual bloqueado por ausência de área construída computável validada.',
  };
}
