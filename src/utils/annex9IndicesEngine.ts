import type {
  Annex9CellValue,
  Annex9IndicesConsolidationPackage,
  Annex9IndicesIncompatibility,
  Annex9IndicesParameterCounts,
  Annex9Table01Dataset,
  Annex9Table01Record,
  Annex9Table02Dataset,
  Annex9Table02Rule,
  Annex9ZoneCoverageEntry,
  Annex9ZoneCoverageStatus,
  NormativeRulesMatrix,
} from '../types/geoarch';
import {PHASE_924_VALIDITY_NOTICE} from '../constants/normativeBase';

function normalizeZoneKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}

function parseLocaleDecimal(raw: string): number | null {
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function extractAnnexRefsFromText(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(/\bANEXO\s+\d+(?:\s*,\s*\d+)*(?:\s*E\s*\d+)?/gi);
  if (!matches) return [];
  const set = new Set<string>();
  for (const m of matches) {
    set.add(m.replace(/\s+/g, ' ').trim().toUpperCase());
  }
  return Array.from(set);
}

function extractNoteRefsFromParens(text: string): string[] {
  const out = new Set<string>();
  const re = /\(([^)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const parts = match[1].split(/[,;\s]+/);
    for (const p of parts) {
      if (/^\d+$/.test(p)) out.add(p);
    }
  }
  return Array.from(out);
}

function parseNoteRefList(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim()).filter(Boolean);
  }
  const str = String(raw).trim();
  if (!str) return [];
  return str
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Classifica uma célula do Anexo 9 preservando rigorosamente a distinção entre:
 * número puro, NA (nunca convertido em 0), remissão a anexo (ANEXO 10/11/12),
 * isenção simples, texto condicional (ex.: "3 (12)", "ISENTO ATÉ 5,60m (5)") e nulo.
 */
export function classifyAnnex9CellValue(raw: unknown): Annex9CellValue {
  if (raw === null || raw === undefined) {
    return {
      kind: 'null',
      rawValue: null,
      numericValue: null,
      annexRef: null,
      exemptUpToHeightM: null,
      noteRefs: [],
      isUniversalParameter: false,
    };
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        kind: 'null',
        rawValue: null,
        numericValue: null,
        annexRef: null,
        exemptUpToHeightM: null,
        noteRefs: [],
        isUniversalParameter: false,
      };
    }
    return {
      kind: 'numeric',
      rawValue: raw,
      numericValue: raw,
      annexRef: null,
      exemptUpToHeightM: null,
      noteRefs: [],
      isUniversalParameter: true,
    };
  }

  const trimmed = String(raw).trim();
  if (!trimmed) {
    return {
      kind: 'null',
      rawValue: null,
      numericValue: null,
      annexRef: null,
      exemptUpToHeightM: null,
      noteRefs: [],
      isUniversalParameter: false,
    };
  }

  const upper = trimmed.toUpperCase().replace(/\s+/g, ' ');
  if (upper === 'NA' || upper === 'N/A' || upper === 'NÃO SE APLICA' || upper === 'NAO SE APLICA') {
    return {
      kind: 'na',
      rawValue: trimmed,
      numericValue: null,
      annexRef: null,
      exemptUpToHeightM: null,
      noteRefs: [],
      isUniversalParameter: false,
    };
  }

  if (/^ANEXO\s+\d+$/i.test(upper)) {
    return {
      kind: 'annex-ref',
      rawValue: trimmed,
      numericValue: null,
      annexRef: upper,
      exemptUpToHeightM: null,
      noteRefs: [],
      isUniversalParameter: false,
    };
  }

  if (upper === 'ISENTO') {
    return {
      kind: 'exempt',
      rawValue: trimmed,
      numericValue: null,
      annexRef: null,
      exemptUpToHeightM: null,
      noteRefs: [],
      isUniversalParameter: true,
    };
  }

  // Número puro com ou sem unidade simples "m" (sem observações entre parênteses)
  const plainNumericMatch = trimmed.match(/^(\d+(?:[.,]\d+)?)\s*m?$/i);
  if (plainNumericMatch) {
    const parsed = parseLocaleDecimal(plainNumericMatch[1]);
    if (parsed !== null) {
      return {
        kind: 'numeric',
        rawValue: trimmed,
        numericValue: parsed,
        annexRef: null,
        exemptUpToHeightM: null,
        noteRefs: [],
        isUniversalParameter: true,
      };
    }
  }

  // Texto condicional: preserva texto integral, extrai referências apenas para diagnóstico
  const exemptHeightMatch = upper.match(/ISENTO\s+AT[EÉ]\s+(\d+(?:[.,]\d+)?)\s*M?/i);
  const exemptUpToHeightM = exemptHeightMatch ? parseLocaleDecimal(exemptHeightMatch[1]) : null;
  const annexRefs = extractAnnexRefsFromText(upper);

  return {
    kind: 'conditional-text',
    rawValue: trimmed,
    numericValue: null,
    annexRef: annexRefs[0] ?? null,
    exemptUpToHeightM,
    noteRefs: extractNoteRefsFromParens(trimmed),
    isUniversalParameter: false,
  };
}

function getTable01Cells(rec: Annex9Table01Record): Annex9CellValue[] {
  return [
    rec.caMinimo,
    rec.caResidencialR1R2R3,
    rec.caMistoR4,
    rec.caHotelAparthotel,
    rec.caNaoResidencial,
    rec.taxaOcupacaoMaximaPct,
    rec.taxaPermeabilidadeMinimaPct,
    rec.afastamentoFrontal,
    rec.afastamentoLateralFundos,
    rec.testadaMinimaM,
    rec.areaMinimaParcelamentoM2,
  ];
}

function getTable02Cells(rule: Annex9Table02Rule): Annex9CellValue[] {
  return [
    rule.caR1R2R3,
    rule.caMistoR4,
    rule.caNaoResidencial,
    rule.taxaOcupacaoPct,
    rule.taxaPermeabilidadePct,
  ];
}

function accumulateCellKinds(counts: Annex9IndicesParameterCounts, cells: Annex9CellValue[]): void {
  for (const c of cells) {
    counts.total += 1;
    switch (c.kind) {
      case 'numeric':
        counts.numeric += 1;
        break;
      case 'na':
        counts.na += 1;
        break;
      case 'annex-ref':
        counts.annexRef += 1;
        break;
      case 'exempt':
        counts.exempt += 1;
        break;
      case 'conditional-text':
        counts.conditionalText += 1;
        break;
      case 'null':
        counts.null += 1;
        break;
    }
  }
}

export function parseAnnex9Table01JsonText(
  jsonText: string,
  sourceFileName: string,
): Annex9Table01Dataset {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.registros)) {
    throw new Error(
      'JSON da Tabela 01 do Anexo 9 inválido: esperado objeto com array "registros".',
    );
  }

  const legenda: Record<string, string> = {};
  if (parsed.legenda && typeof parsed.legenda === 'object' && !Array.isArray(parsed.legenda)) {
    for (const [k, v] of Object.entries(parsed.legenda as Record<string, unknown>)) {
      legenda[k] = String(v ?? '');
    }
  }

  const records: Annex9Table01Record[] = parsed.registros
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const zona = String(item.zona ?? '').trim();
      const remissoes =
        item.remissoes_e_condicoes !== null && item.remissoes_e_condicoes !== undefined
          ? String(item.remissoes_e_condicoes).trim()
          : null;
      const rec: Annex9Table01Record = {
        zona,
        caMinimo: classifyAnnex9CellValue(item.ca_minimo),
        caResidencialR1R2R3: classifyAnnex9CellValue(item.ca_residencial_r1_r2_r3),
        caMistoR4: classifyAnnex9CellValue(item.ca_misto_r4),
        caHotelAparthotel: classifyAnnex9CellValue(item.ca_hotel_aparthotel),
        caNaoResidencial: classifyAnnex9CellValue(item.ca_nao_residencial),
        taxaOcupacaoMaximaPct: classifyAnnex9CellValue(item.taxa_ocupacao_maxima_pct),
        taxaPermeabilidadeMinimaPct: classifyAnnex9CellValue(item.taxa_permeabilidade_minima_pct),
        afastamentoFrontal: classifyAnnex9CellValue(item.afastamento_frontal),
        afastamentoLateralFundos: classifyAnnex9CellValue(item.afastamento_lateral_fundos),
        testadaMinimaM: classifyAnnex9CellValue(item.testada_minima_m),
        areaMinimaParcelamentoM2: classifyAnnex9CellValue(item.area_minima_parcelamento_m2),
        referenciasObservacoes: parseNoteRefList(item.referencias_observacoes),
        remissoesECondicoes: remissoes || null,
        annexRefs: [],
        fonte: String(item.fonte ?? 'PDU Vitória, Anexo 9, Tabela 01, Folha 01'),
        status: String(item.status ?? 'transcricao_da_tabela_pendente_validacao_vigencia'),
        ativarModoNormativo: false,
        hasCriticalConditionalAlert: false,
      };

      const annexSet = new Set<string>(extractAnnexRefsFromText(remissoes));
      for (const c of getTable01Cells(rec)) {
        if (c.annexRef) annexSet.add(c.annexRef);
        if (c.exemptUpToHeightM !== null) annexSet.add('ANEXO 15');
      }
      rec.annexRefs = Array.from(annexSet);

      const remLower = (remissoes ?? '').toLowerCase();
      rec.hasCriticalConditionalAlert =
        remLower.includes('não aplicar') ||
        remLower.includes('nao aplicar') ||
        remLower.includes('cone') ||
        remLower.includes('refere-se a zoc 2') ||
        remLower.includes('células mescladas') ||
        remLower.includes('celulas mescladas');

      return rec;
    })
    .filter((r) => Boolean(r.zona));

  return {
    sourceFileName,
    documento: String(parsed.documento ?? 'PDU Vitória — Anexo 9'),
    tabela: String(parsed.tabela ?? 'Tabela 01'),
    folha: String(parsed.folha ?? 'Folha 01'),
    fontePdf: parsed.fonte_pdf ? String(parsed.fonte_pdf) : null,
    totalZonasInformado:
      typeof parsed.total_zonas === 'number' && Number.isFinite(parsed.total_zonas)
        ? parsed.total_zonas
        : null,
    validacao: parsed.validacao ? String(parsed.validacao) : null,
    legenda,
    alertas: Array.isArray(parsed.alertas) ? parsed.alertas.map((a) => String(a)) : [],
    ativarModoNormativo: false,
    records,
  };
}

export function parseAnnex9Table02JsonText(
  jsonText: string,
  sourceFileName: string,
): Annex9Table02Dataset {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.regras)) {
    throw new Error(
      'JSON da Tabela 02 (ZEIS/ZOL) do Anexo 9 inválido: esperado objeto com array "regras".',
    );
  }

  const rules: Annex9Table02Rule[] = parsed.regras
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      zona: String(item.zona ?? '').trim(),
      faixaLote: String(item.faixa_lote ?? 'na').trim(),
      areaMinExclusivaM2:
        typeof item.area_min_exclusiva_m2 === 'number' &&
        Number.isFinite(item.area_min_exclusiva_m2)
          ? item.area_min_exclusiva_m2
          : null,
      areaMaxInclusivaM2:
        typeof item.area_max_inclusiva_m2 === 'number' &&
        Number.isFinite(item.area_max_inclusiva_m2)
          ? item.area_max_inclusiva_m2
          : null,
      caR1R2R3: classifyAnnex9CellValue(item.ca_r1_r2_r3),
      caMistoR4: classifyAnnex9CellValue(item.ca_misto_r4),
      caNaoResidencial: classifyAnnex9CellValue(item.ca_nao_residencial),
      taxaOcupacaoPct: classifyAnnex9CellValue(item.taxa_ocupacao_pct),
      taxaPermeabilidadePct: classifyAnnex9CellValue(item.taxa_permeabilidade_pct),
      fonte: String(item.fonte ?? 'Anexo 9, Tabela 02, Folha 01'),
      status: String(item.status ?? 'transcricao_preliminar_pendente_conferencia_visual_e_vigencia'),
      ativarModoNormativo: false as const,
    }))
    .filter((r) => Boolean(r.zona));

  return {
    sourceFileName,
    tipo: String(parsed.tipo ?? 'transcricao_auxiliar_nao_importar_diretamente'),
    fonte: String(parsed.fonte ?? 'Anexo 9 Tabela 02 Folha 01'),
    observacoes: Array.isArray(parsed.observacoes)
      ? parsed.observacoes.map((o) => String(o))
      : [],
    ativarModoNormativo: false,
    rules,
  };
}

/**
 * Relaciona os registros das Tabelas 01 e 02 à matriz normativa existente
 * SEM substituir regras especiais, SEM converter NA em 0 e SEM ativar no Modo Normativo.
 */
export function consolidateAnnex9IndicesWithMatrix(params: {
  matrix: NormativeRulesMatrix;
  table01: Annex9Table01Dataset | null;
  table02: Annex9Table02Dataset | null;
}): Annex9IndicesConsolidationPackage {
  const {matrix, table01, table02} = params;
  const incompatibilities: Annex9IndicesIncompatibility[] = [];
  const alerts: string[] = [];

  if (table01) {
    alerts.push(...table01.alertas);
    if (
      table01.totalZonasInformado !== null &&
      table01.totalZonasInformado !== table01.records.length
    ) {
      incompatibilities.push({
        id: 't1-total-count-mismatch',
        severity: 'warning',
        zona: null,
        field: 'total_zonas',
        sourceTable: 'tabela01',
        description: `Tabela 01 declara total_zonas=${table01.totalZonasInformado}, mas contém ${table01.records.length} registros.`,
      });
    }
  }
  if (table02) {
    alerts.push(...table02.observacoes);
  }

  // Índice da matriz existente por zona normalizada
  const matrixByZone = new Map<string, {label: string; ruleIds: string[]; specialIds: string[]}>();
  const preservedSpecialRuleIds: string[] = [];

  for (const r of matrix.rules) {
    const key = normalizeZoneKey(r.zona);
    if (!matrixByZone.has(key)) {
      matrixByZone.set(key, {label: r.zona.trim(), ruleIds: [], specialIds: []});
    }
    const bucket = matrixByZone.get(key)!;
    bucket.ruleIds.push(r.idRegra);
    if (r.ruleNature === 'special') {
      bucket.specialIds.push(r.idRegra);
      preservedSpecialRuleIds.push(r.idRegra);
    }
  }

  // Indexa Tabela 01 e detecta duplicatas
  const t1ByZone = new Map<string, Annex9Table01Record>();
  if (table01) {
    for (const rec of table01.records) {
      const key = normalizeZoneKey(rec.zona);
      if (t1ByZone.has(key)) {
        incompatibilities.push({
          id: `t1-dup-${key}`,
          severity: 'warning',
          zona: rec.zona,
          field: 'zona',
          sourceTable: 'tabela01',
          description: `Zona ${rec.zona} aparece duplicada na Tabela 01; mantido o primeiro registro para revisão.`,
        });
      } else {
        t1ByZone.set(key, rec);
      }

      // Incompatibilidades e alertas específicos da Tabela 01
      const zKey = normalizeZoneKey(rec.zona);
      if (
        zKey === 'ZOP 4' &&
        rec.taxaOcupacaoMaximaPct.kind === 'numeric' &&
        rec.taxaOcupacaoMaximaPct.numericValue === 30
      ) {
        incompatibilities.push({
          id: 't1-zop4-to-conditional',
          severity: 'critical',
          zona: rec.zona,
          field: 'taxa_ocupacao_maxima_pct',
          sourceTable: 'tabela01',
          description:
            'ZOP 4 exibe TO-base 30% (obs. 4, 18), mas obs. 18 prevê 50% (residencial/misto) e até 60% em cones de visualização, além de adicional CA 0,5 (obs. 15). NÃO aplicar 30% universalmente.',
        });
      }

      if (
        zKey === 'ZOC 1' &&
        rec.afastamentoFrontal.noteRefs.includes('12') &&
        (rec.remissoesECondicoes ?? '').toLowerCase().includes('zoc 2')
      ) {
        incompatibilities.push({
          id: 't1-zoc1-obs12-crossref',
          severity: 'warning',
          zona: rec.zona,
          field: 'afastamento_frontal',
          sourceTable: 'tabela01',
          description:
            'ZOC 1 cita "3 (12)", mas a remissão indica que a obs. 12 refere-se à ZOC 2 (Jardim Camburi). Conferir célula mesclada no PDF original.',
        });
      }

      const allUseCasAreNa =
        rec.caResidencialR1R2R3.kind === 'na' &&
        rec.caMistoR4.kind === 'na' &&
        rec.caHotelAparthotel.kind === 'na' &&
        rec.caNaoResidencial.kind === 'na';
      if (allUseCasAreNa && rec.caMinimo.kind === 'numeric') {
        incompatibilities.push({
          id: `t1-camin-vs-ca-na-${zKey}`,
          severity: 'warning',
          zona: rec.zona,
          field: 'ca_minimo',
          sourceTable: 'tabela01',
          description: `${rec.zona} apresenta ca_minimo=${rec.caMinimo.numericValue}, mas todos os CAs por uso são "NA". Confirmar extensão de células mescladas no PDF.`,
        });
      }

      const cells = getTable01Cells(rec);
      const annexCells = cells.filter((c) => c.kind === 'annex-ref');
      if (annexCells.length > 0) {
        const refs = Array.from(new Set(annexCells.map((c) => c.annexRef).filter(Boolean)));
        incompatibilities.push({
          id: `t1-annex-ref-${zKey}`,
          severity: annexCells.length >= 6 ? 'critical' : 'warning',
          zona: rec.zona,
          field: null,
          sourceTable: 'tabela01',
          description: `${rec.zona} remete ${annexCells.length} parâmetro(s) a ${refs.join(', ')} (não são valores numéricos nesta tabela).`,
        });
      }
    }
  }

  // Indexa Tabela 02
  const t2ByZone = new Map<string, Annex9Table02Rule[]>();
  if (table02) {
    for (const rule of table02.rules) {
      const key = normalizeZoneKey(rule.zona);
      const list = t2ByZone.get(key) ?? [];
      list.push(rule);
      t2ByZone.set(key, list);

      if (rule.caNaoResidencial.kind === 'null') {
        incompatibilities.push({
          id: `t2-null-ca-nres-${key}-${rule.faixaLote}`,
          severity: 'warning',
          zona: rule.zona,
          field: 'ca_nao_residencial',
          sourceTable: 'tabela02',
          description: `${rule.zona} (faixa "${rule.faixaLote}") possui ca_nao_residencial nulo (não determinado pela transcrição).`,
        });
      }

      if (key === 'ZEIS 2') {
        incompatibilities.push({
          id: 't2-zeis2-obs1-condition',
          severity: 'info',
          zona: rule.zona,
          field: 'ca_misto_r4',
          sourceTable: 'tabela02',
          description:
            'ZEIS 2: CA de uso misto (2,4) condicionado a uso residencial multifamiliar conforme observação 1 da Tabela 02.',
        });
      }
    }

    incompatibilities.push({
      id: 't2-missing-structural-fields',
      severity: 'info',
      zona: null,
      field: 'afastamentos/ca_minimo/parcelamento',
      sourceTable: 'tabela02',
      description:
        'Tabela 02 (ZEIS/ZOL) não inclui ca_minimo, ca_hotel_aparthotel, afastamentos, testada mínima, área mínima de parcelamento nem notas 2 a 7 — manter como transcrição parcial até conferência visual.',
    });
  }

  // Checa zonas em T1/T2 ausentes da matriz existente
  const zonesNotInMatrix: string[] = [];
  const allIncomingKeys = new Set<string>([...t1ByZone.keys(), ...t2ByZone.keys()]);
  for (const key of allIncomingKeys) {
    if (!matrixByZone.has(key)) {
      const label = t1ByZone.get(key)?.zona ?? t2ByZone.get(key)?.[0]?.zona ?? key;
      zonesNotInMatrix.push(label);
      incompatibilities.push({
        id: `matrix-missing-${key}`,
        severity: 'warning',
        zona: label,
        field: 'zona',
        sourceTable: 'matrix-link',
        description: `Zona ${label} presente na transcrição do Anexo 9 não foi localizada na matriz normativa existente.`,
      });
    }
  }

  // Checa sobreposição de uma mesma zona entre Tabela 01 e Tabela 02
  for (const key of t1ByZone.keys()) {
    if (t2ByZone.has(key)) {
      incompatibilities.push({
        id: `overlap-t1-t2-${key}`,
        severity: 'critical',
        zona: t1ByZone.get(key)!.zona,
        field: 'zona',
        sourceTable: 'matrix-link',
        description: `Zona ${t1ByZone.get(key)!.zona} aparece simultaneamente na Tabela 01 e na Tabela 02 — reconciliação manual necessária.`,
      });
    }
  }

  // Contagem global de parâmetros
  const parameterCounts: Annex9IndicesParameterCounts = {
    numeric: 0,
    na: 0,
    annexRef: 0,
    exempt: 0,
    conditionalText: 0,
    null: 0,
    total: 0,
  };
  if (table01) {
    for (const r of table01.records) {
      accumulateCellKinds(parameterCounts, getTable01Cells(r));
    }
  }
  if (table02) {
    for (const rule of table02.rules) {
      accumulateCellKinds(parameterCounts, getTable02Cells(rule));
    }
  }

  // Diagnóstico de cobertura por zona da matriz
  const coverageEntries: Annex9ZoneCoverageEntry[] = [];
  const coverageSummary = {complete: 0, conditional: 0, partial: 0, unavailable: 0};
  const criticalOverrideNotes = new Set([
    '7',
    '9',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
  ]);

  for (const [key, matrixInfo] of matrixByZone.entries()) {
    const t1 = t1ByZone.get(key) ?? null;
    const t2List = t2ByZone.get(key) ?? [];
    const sourceTables: Array<'tabela01' | 'tabela02'> = [];
    if (t1) sourceTables.push('tabela01');
    if (t2List.length > 0) sourceTables.push('tabela02');

    const localCounts: Annex9IndicesParameterCounts = {
      numeric: 0,
      na: 0,
      annexRef: 0,
      exempt: 0,
      conditionalText: 0,
      null: 0,
      total: 0,
    };
    const annexSet = new Set<string>();
    const noteSet = new Set<string>();
    const reasons: string[] = [];

    if (t1) {
      accumulateCellKinds(localCounts, getTable01Cells(t1));
      t1.annexRefs.forEach((a) => annexSet.add(a));
      t1.referenciasObservacoes.forEach((n) => noteSet.add(n));
    }
    if (t2List.length > 0) {
      for (const r of t2List) {
        accumulateCellKinds(localCounts, getTable02Cells(r));
      }
      reasons.push(
        `Tabela 02 (${t2List.length} regra(s) por faixa de lote); ausentes ca_minimo, afastamentos, parcelamento e notas 2–7.`,
      );
      if (matrixInfo.specialIds.length > 0) {
        reasons.push(
          `Regra(s) especial(is) preservada(s) sem substituição: ${matrixInfo.specialIds.join(', ')}.`,
        );
      }
    }

    let coverageStatus: Annex9ZoneCoverageStatus;
    if (!t1 && t2List.length === 0) {
      coverageStatus = 'unavailable';
      reasons.push('Sem registro na Tabela 01 nem na Tabela 02 do Anexo 9.');
    } else if (t2List.length > 0 && !t1) {
      coverageStatus = 'partial';
      if (localCounts.null > 0) {
        reasons.push(`${localCounts.null} campo(s) nulo(s) (não determinado pela transcrição).`);
      }
    } else if (t1) {
      const hasExternalAnnexRef = localCounts.annexRef > 0;
      const hasCriticalNote = t1.referenciasObservacoes.some((n) => criticalOverrideNotes.has(n));
      const hasNull = localCounts.null > 0;
      const hasNa = localCounts.na > 0;

      if (hasExternalAnnexRef || hasCriticalNote || t1.hasCriticalConditionalAlert) {
        coverageStatus = 'conditional';
        if (hasExternalAnnexRef) {
          reasons.push(
            `Contém ${localCounts.annexRef} remissão(ões) a anexo externo (${Array.from(annexSet)
              .filter((a) => /^ANEXO\s+(10|11|12)$/.test(a))
              .join(', ')}).`,
          );
        }
        if (hasCriticalNote) {
          const matched = t1.referenciasObservacoes.filter((n) => criticalOverrideNotes.has(n));
          reasons.push(`Sujeita a observações condicionantes: obs. ${matched.join(', ')}.`);
        }
        if (hasNa) {
          reasons.push(`${localCounts.na} parâmetro(s) marcado(s) como NA.`);
        }
      } else if (hasNull || hasNa) {
        coverageStatus = 'partial';
        if (hasNull) reasons.push(`${localCounts.null} célula(s) nula(s).`);
        if (hasNa) reasons.push(`${localCounts.na} parâmetro(s) marcado(s) como NA.`);
      } else {
        coverageStatus = 'complete';
        reasons.push(
          'Todos os campos numéricos base da Tabela 01 preenchidos (pendente vigência e Anexo 13/15 quando aplicável).',
        );
      }
    } else {
      coverageStatus = 'unavailable';
    }

    coverageSummary[coverageStatus] += 1;
    coverageEntries.push({
      zona: matrixInfo.label,
      coverageStatus,
      sourceTables,
      matchedMatrixRuleIds: matrixInfo.ruleIds,
      preservedSpecialRuleIds: matrixInfo.specialIds,
      numericParametersCount: localCounts.numeric,
      naParametersCount: localCounts.na,
      nullParametersCount: localCounts.null,
      annexRefParametersCount: localCounts.annexRef,
      exemptParametersCount: localCounts.exempt,
      conditionalTextParametersCount: localCounts.conditionalText,
      annexRefs: Array.from(annexSet),
      noteRefs: Array.from(noteSet),
      reasons,
      validityPending: true,
    });
  }

  coverageEntries.sort((a, b) => a.zona.localeCompare(b.zona, 'pt-BR'));

  return {
    schemaVersion: 'geovix-anexo9-indices-review-v1',
    loadedAt: new Date().toISOString(),
    isActivatedInNormativeMode: false,
    validityWarning: PHASE_924_VALIDITY_NOTICE,
    nonHomologationNotice:
      'Este diagnóstico de consolidação é preliminar e informativo. Não substitui a matriz normativa ativa, não converte NA em zero, não transforma condições em parâmetros universais e não homologa vigência legislativa.',
    table01,
    table02,
    totalRecordsProcessed: (table01?.records.length ?? 0) + (table02?.rules.length ?? 0),
    uniqueZonesCovered: coverageEntries.filter((e) => e.sourceTables.length > 0).length,
    matrixTotalZones: matrixByZone.size,
    zonesNotInMatrix,
    preservedSpecialRuleIds,
    parameterCounts,
    coverageSummary,
    coverageEntries,
    incompatibilities,
    alerts: Array.from(new Set(alerts)),
  };
}

export function buildAnnex9IndicesConsolidationExportPayload(
  pkg: Annex9IndicesConsolidationPackage,
): Record<string, unknown> {
  return {
    schemaVersion: pkg.schemaVersion,
    exportedAt: new Date().toISOString(),
    isActivatedInNormativeMode: false,
    validityWarning: pkg.validityWarning,
    nonHomologationNotice: pkg.nonHomologationNotice,
    summary: {
      totalRecordsProcessed: pkg.totalRecordsProcessed,
      uniqueZonesCovered: pkg.uniqueZonesCovered,
      matrixTotalZones: pkg.matrixTotalZones,
      zonesNotInMatrix: pkg.zonesNotInMatrix,
      preservedSpecialRuleIds: pkg.preservedSpecialRuleIds,
      coverageSummary: pkg.coverageSummary,
      parameterCounts: pkg.parameterCounts,
      incompatibilitiesCount: pkg.incompatibilities.length,
    },
    incompatibilities: pkg.incompatibilities,
    coverageEntries: pkg.coverageEntries,
    table01Meta: pkg.table01
      ? {
          sourceFileName: pkg.table01.sourceFileName,
          documento: pkg.table01.documento,
          tabela: pkg.table01.tabela,
          folha: pkg.table01.folha,
          fontePdf: pkg.table01.fontePdf,
          validacao: pkg.table01.validacao,
          legenda: pkg.table01.legenda,
          recordsCount: pkg.table01.records.length,
        }
      : null,
    table02Meta: pkg.table02
      ? {
          sourceFileName: pkg.table02.sourceFileName,
          fonte: pkg.table02.fonte,
          observacoes: pkg.table02.observacoes,
          rulesCount: pkg.table02.rules.length,
        }
      : null,
    alerts: pkg.alerts,
  };
}
