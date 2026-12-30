import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type {FeatureCollection, Geometry} from 'geojson';
import type {
  Annex15SetbackBand,
  Annex15SetbackTable,
  NormativeRule,
  NormativeRulesMatrix,
} from '../../types/geoarch';
import {
  ANNEX15_SCHEMA_VERSION,
  createInitialAnnex15SetbackTable,
  NORMATIVE_MATRIX_SCHEMA_VERSION,
  PHASE_923_PDF_PENDING_DIVERGENCES,
} from '../../constants/normativeBase';
import {createInitialNormativeParameterTable} from '../../constants/urbanParameters';
import {
  auditAnnex15SetbackTable,
  buildAnnex15AuditJsonPayload,
  buildAnnex15CsvExportText,
  buildAnnex15CsvTemplateText,
  compareAnnex15Tables,
  computeVerticalSteppingTiers,
  heightMatchesAnnex15Band,
  lookupAnnex15Setback,
  parseAnnex15CsvText,
  parseAnnex15JsonText,
} from '../annex15SetbackEngine';
import {
  auditNormativeRulesMatrix,
  buildPreliminaryVolumetryEnvelope,
  evaluateLotNormativeRules,
  parseNormativeMatrixJsonText,
} from '../normativeRuleEngine';
import {
  computeUrbanCapacityAnalysisAsync,
  extractParcelRecords,
} from '../urbanCapacityAnalysis';

function makeTestBand(overrides: Partial<Annex15SetbackBand> = {}): Annex15SetbackBand {
  return {
    id: 'B1',
    label: 'Até 12 m',
    minHeightExclusiveM: null,
    minHeightInclusive: false,
    maxHeightInclusiveM: 12,
    lateralSetbackM: 1.5,
    rearSetbackM: 3.0,
    sourceDocument: 'Teste sintético (não oficial)',
    sourceTable: 'Tabela sintética',
    validationStatus: 'official-verified',
    notes: null,
    ...overrides,
  };
}

function makeTestTable(overrides: Partial<Annex15SetbackTable> = {}): Annex15SetbackTable {
  return {
    schemaVersion: ANNEX15_SCHEMA_VERSION,
    tableId: 'synthetic-annex15-test',
    label: 'Tabela sintética para teste de motor',
    version: 'test-v1',
    mode: 'normative',
    sourceDocument: 'Documento sintético de teste',
    sourceTable: 'Tabela teste',
    dataInicioVigencia: '2026-01-01',
    dataFimVigencia: null,
    validationStatus: 'official-verified',
    isActivatedInNormativeMode: true,
    loadedAt: '2026-12-23T00:00:00.000Z',
    bands: [
      makeTestBand({id: 'B1', label: '0–12 m', minHeightExclusiveM: null, maxHeightInclusiveM: 12, lateralSetbackM: 1.5, rearSetbackM: 3.0}),
      makeTestBand({id: 'B2', label: '>12–30 m', minHeightExclusiveM: 12, maxHeightInclusiveM: 30, lateralSetbackM: 2.5, rearSetbackM: 4.0}),
      makeTestBand({id: 'B3', label: '>30–90 m', minHeightExclusiveM: 30, maxHeightInclusiveM: 90, lateralSetbackM: 4.0, rearSetbackM: 5.5}),
    ],
    over90mRule: {
      enabled: true,
      thresholdHeightM: 90,
      stepHeightM: 3.0,
      incrementSetbackM: 0.3,
      baseLateralSetbackAtThresholdM: 4.0,
      baseRearSetbackAtThresholdM: 5.5,
      incompleteIntervalPolicy: 'requires-validation',
      legalReference: 'Anexo 15 — teste sintético',
      notes: null,
    },
    divergences: [],
    warnings: [],
    ...overrides,
  };
}

function makeRule(overrides: Partial<NormativeRule> = {}): NormativeRule {
  return {
    idRegra: 'R-TEST-A15',
    zona: 'ZOC 1',
    nomeZona: 'Zona de Ocupação Controlada 1',
    categoriaUso: null,
    areaLoteMin: null,
    areaLoteMax: null,
    hierarquiaViaria: null,
    condicoesEspaciais: {},
    caBasico: 1.0,
    caMaximo: 2.5,
    taxaOcupacao: 60,
    taxaPermeabilidade: 20,
    gabaritoMax: 'Livre',
    alturaMax: 45,
    afastamentos: {
      frontal: 5,
      lateral: null,
      fundos: null,
      rawText: null,
      requiresAnnex15: true,
      allowsVerticalStepping: true,
      annex15Reference: 'Anexo 15 (teste)',
    },
    excecoes: [],
    referenciaLegal: 'Lei sintética de teste',
    artigo: 'Art. 1',
    anexo: 'Anexo 9 / 15',
    tabela: null,
    dataInicioVigencia: '2026-01-01',
    dataFimVigencia: null,
    statusValidacao: 'official-verified',
    observacoes: null,
    ruleNature: 'general',
    explicitPrecedenceRank: null,
    precedenceLegalBasis: null,
    ...overrides,
  };
}

function makeMatrix(rules: NormativeRule[]): NormativeRulesMatrix {
  return {
    schemaVersion: NORMATIVE_MATRIX_SCHEMA_VERSION,
    matrixId: 'matrix-test-923',
    label: 'Matriz teste 9.2.3',
    version: 'test-923-v1',
    mode: 'normative',
    sourceDescription: 'Teste unitário',
    referenceDocumentIds: [],
    loadedAt: '2026-12-23T00:00:00.000Z',
    isActivatedInNormativeMode: true,
    rules,
    warnings: [],
  };
}

test('1. Tabela inicial Anexo 15 inicia vazia, sem valores inventados e com pendência documental', () => {
  const init = createInitialAnnex15SetbackTable();
  assert.equal(init.schemaVersion, ANNEX15_SCHEMA_VERSION);
  assert.equal(init.bands.length, 0);
  assert.equal(init.isActivatedInNormativeMode, false);
  assert.equal(init.over90mRule.baseLateralSetbackAtThresholdM, null);
  assert.equal(init.over90mRule.baseRearSetbackAtThresholdM, null);
  assert.equal(init.over90mRule.incompleteIntervalPolicy, 'requires-validation');
  assert.equal(init.validationStatus, 'pending-document-validation');
  assert.ok(init.divergences.some((d) => d.status === 'open'));
});

test('2. Limites exatos das faixas (mínimo exclusivo / máximo inclusivo) sem interpolação', () => {
  const table = makeTestTable();
  assert.equal(heightMatchesAnnex15Band(12, table.bands[0]), true);
  assert.equal(heightMatchesAnnex15Band(12, table.bands[1]), false);
  assert.equal(heightMatchesAnnex15Band(12.01, table.bands[1]), true);
  assert.equal(heightMatchesAnnex15Band(30, table.bands[1]), true);
  assert.equal(heightMatchesAnnex15Band(30, table.bands[2]), false);

  const at12 = lookupAnnex15Setback({table, heightM: 12, ruleRequiresAnnex15: true});
  assert.equal(at12.status, 'resolved');
  assert.equal(at12.matchedBandId, 'B1');
  assert.equal(at12.lateralSetbackM, 1.5);
  assert.equal(at12.rearSetbackM, 3.0);

  // Sem interpolação entre 12 m e 30 m: 12.1 m e 29.9 m retornam exatamente B2
  const at121 = lookupAnnex15Setback({table, heightM: 12.1, ruleRequiresAnnex15: true});
  const at299 = lookupAnnex15Setback({table, heightM: 29.9, ruleRequiresAnnex15: true});
  assert.equal(at121.lateralSetbackM, 2.5);
  assert.equal(at299.lateralSetbackM, 2.5);
  assert.equal(at121.rearSetbackM, 4.0);
});

test('3. Alturas superiores a 90 m: múltiplos exatos e políticas explícitas para fração incompleta', () => {
  const table = makeTestTable();

  // Múltiplo exato: 96 m = 90 + 2×3 -> +0,60 m
  const at96 = lookupAnnex15Setback({table, heightM: 96, ruleRequiresAnnex15: true});
  assert.equal(at96.status, 'resolved');
  assert.equal(at96.usedOver90mFormula, true);
  assert.equal(at96.lateralSetbackM, 4.6);
  assert.equal(at96.rearSetbackM, 6.1);
  assert.equal(at96.over90mDetails?.appliedSteps, 2);

  // Fração incompleta: 91.5 m -> requires-validation por padrão
  const reqVal = lookupAnnex15Setback({table, heightM: 91.5, ruleRequiresAnnex15: true});
  assert.equal(reqVal.status, 'requires-normative-validation');
  assert.equal(reqVal.lateralSetbackM, null);
  assert.equal(reqVal.rearSetbackM, null);
  assert.equal(reqVal.over90mDetails?.remainderM, 1.5);

  // Política ceil -> 1 bloco -> +0,30 m
  const ceilRes = lookupAnnex15Setback({
    table,
    heightM: 91.5,
    ruleRequiresAnnex15: true,
    over90mPolicyOverride: 'ceil',
  });
  assert.equal(ceilRes.status, 'resolved');
  assert.equal(ceilRes.lateralSetbackM, 4.3);
  assert.equal(ceilRes.rearSetbackM, 5.8);

  // Política floor -> 0 blocos -> +0,00 m
  const floorRes = lookupAnnex15Setback({
    table,
    heightM: 91.5,
    ruleRequiresAnnex15: true,
    over90mPolicyOverride: 'floor',
  });
  assert.equal(floorRes.status, 'resolved');
  assert.equal(floorRes.lateralSetbackM, 4.0);
  assert.equal(floorRes.rearSetbackM, 5.5);
});

test('4. Escalonamento vertical prepara trechos alinhados às faixas apenas quando permitido', () => {
  const table = makeTestTable();
  const tiers = computeVerticalSteppingTiers({
    table,
    targetHeightM: 96,
    frontalSetbackM: 5,
    ruleRequiresAnnex15: true,
    allowsVerticalStepping: true,
  });
  assert.equal(tiers.length, 5); // 0–12, 12–30, 30–90, 90–93, 93–96
  assert.equal(tiers[0].heightToM, 12);
  assert.equal(tiers[0].lateralSetbackM, 1.5);
  assert.equal(tiers[2].heightToM, 90);
  assert.equal(tiers[2].lateralSetbackM, 4.0);
  assert.equal(tiers[4].heightToM, 96);
  assert.equal(tiers[4].lateralSetbackM, 4.6);

  const blocked = computeVerticalSteppingTiers({
    table,
    targetHeightM: 45,
    ruleRequiresAnnex15: true,
    allowsVerticalStepping: false,
  });
  assert.equal(blocked.length, 0);
});

test('5. Aplicabilidade condicional: não aplica Anexo 15 quando regra não exige ou altura falta', () => {
  const table = makeTestTable();
  const notReq = lookupAnnex15Setback({
    table,
    heightM: 45,
    ruleRequiresAnnex15: false,
  });
  assert.equal(notReq.status, 'not-applicable');
  assert.equal(notReq.lateralSetbackM, null);

  const noHeight = lookupAnnex15Setback({
    table,
    heightM: null,
    ruleRequiresAnnex15: true,
  });
  assert.equal(noHeight.status, 'missing-height');
  assert.equal(noHeight.lateralSetbackM, null);
});

test('6. Importação/exportação JSON e CSV (com aliases PT-BR) e revisão pendente antes da ativação', () => {
  const jsonText = JSON.stringify({
    versao: 'anexo15-rev-v01',
    documentoFonte: 'Anexo 15 revisão v01',
    faixas: [
      {
        codigo: 'F1',
        descricao: 'Até 10 m',
        alturaMin: null,
        alturaMaxInclusiva: 10,
        afastamentoLateral: 1.5,
        afastamentoFundos: 2.5,
        statusValidacao: 'pending-document-validation',
      },
      {
        codigo: 'F2',
        descricao: '>10 a 20 m',
        alturaMinExclusiva: 10,
        alturaMaxInclusiva: 20,
        afastamentoLateral: 2.0,
        afastamentoFundos: 3.0,
        statusValidacao: 'pending-document-validation',
      },
    ],
    divergencias: [
      {
        campo: 'faixa_F1',
        valorJson: '1,50 m',
        valorPdf: 'conferir',
        observacao: 'Pendente de confronto com PDF.',
      },
    ],
  });

  const imported = parseAnnex15JsonText(jsonText, 'anexo15_revisao.json', 'normative');
  assert.equal(imported.isActivatedInNormativeMode, false);
  assert.equal(imported.bands.length, 2);
  assert.equal(imported.divergences.length, 1);

  const csvOut = buildAnnex15CsvExportText(imported);
  const reimported = parseAnnex15CsvText(csvOut, 'roundtrip.csv', 'normative');
  assert.equal(reimported.bands.length, 2);
  assert.equal(reimported.bands[1].lateralSetbackM, 2.0);
  assert.equal(reimported.isActivatedInNormativeMode, false);

  const tmpl = buildAnnex15CsvTemplateText();
  assert.match(tmpl, /minHeightExclusiveM/);
  assert.match(tmpl, /maxHeightInclusiveM/);

  const audit = auditAnnex15SetbackTable(imported);
  const cmp = compareAnnex15Tables(createInitialAnnex15SetbackTable(), imported);
  assert.equal(cmp.addedBandIds.length, 2);
  const auditPayload = buildAnnex15AuditJsonPayload({table: imported, audit, comparison: cmp});
  assert.match(auditPayload.nonHomologationNotice, /não constitui homologação jurídica/i);

  // Também confirma suporte a aliases PT-BR na matriz normativa (regras / exigeAnexo15 / divergencias)
  const matrixJson = parseNormativeMatrixJsonText(
    JSON.stringify({
      regras: [
        {
          idRegra: 'A9-1',
          zona: 'ZOC 1',
          exigeAnexo15: true,
          permiteEscalonamento: true,
          caBasico: 1.0,
          caMaximo: 2.0,
        },
      ],
      divergencias: [{campo: 'caMaximo', observacao: 'Conferir PDF do Anexo 9.'}],
    }),
    'anexo9_revisao.json',
    'normative',
  );
  assert.equal(matrixJson.isActivatedInNormativeMode, false);
  assert.equal(matrixJson.rules[0].afastamentos.requiresAnnex15, true);
  assert.equal(matrixJson.rules[0].afastamentos.allowsVerticalStepping, true);
  assert.equal(matrixJson.documentaryDivergences?.length, 1);
});

test('7. Auditoria do Anexo 15 detecta sobreposição, lacuna, inversão, negativo e valores ausentes', () => {
  const bad = makeTestTable({
    bands: [
      makeTestBand({id: 'B1', minHeightExclusiveM: 0, maxHeightInclusiveM: 12, lateralSetbackM: -1}),
      makeTestBand({id: 'B2', minHeightExclusiveM: 10, maxHeightInclusiveM: 20, lateralSetbackM: null}),
      makeTestBand({id: 'B3', minHeightExclusiveM: 30, maxHeightInclusiveM: 25, lateralSetbackM: 2}),
    ],
  });
  const audit = auditAnnex15SetbackTable(bad);
  assert.ok(audit.overlappingPairsCount >= 1);
  assert.ok(audit.gapsCount >= 1);
  assert.equal(audit.missingSetbacksCount, 1);
  assert.ok(audit.issues.some((i) => i.kind === 'negative-setback'));
  assert.ok(audit.issues.some((i) => i.kind === 'inverted-range'));
});

test('8. Regras pendentes retornam "Requer validação normativa" e Modo Simulação permanece separado', () => {
  const pendingTable = makeTestTable({
    validationStatus: 'pending-document-validation',
    isActivatedInNormativeMode: false,
    bands: [makeTestBand({validationStatus: 'pending-document-validation'})],
  });
  const normLookup = lookupAnnex15Setback({
    table: pendingTable,
    heightM: 10,
    ruleRequiresAnnex15: true,
    mode: 'normative',
  });
  assert.equal(normLookup.status, 'requires-normative-validation');
  assert.equal(normLookup.decisionLabel, 'Requer validação normativa');

  const simLookup = lookupAnnex15Setback({
    table: {...pendingTable, mode: 'simulation'},
    heightM: 10,
    ruleRequiresAnnex15: true,
    mode: 'simulation',
  });
  assert.equal(simLookup.status, 'resolved');
});

test('9. Envelope 3D incompleto nunca se apresenta como volume legalmente permitido', () => {
  const matrix = makeMatrix([
    makeRule({
      afastamentos: {
        frontal: null,
        lateral: null,
        fundos: null,
        requiresAnnex15: true,
        allowsVerticalStepping: true,
      },
    }),
  ]);
  const evaluation = evaluateLotNormativeRules({
    lotId: 'LOT-ENV',
    lotAreaM2: 500,
    portions: [{zoneCode: 'ZOC 1', intersectionAreaM2: 500, percentOfLot: 100}],
    matrix,
    mode: 'normative',
    referenceDate: '2026-06-01',
    annex15Table: createInitialAnnex15SetbackTable(),
    consideredHeightM: 45,
  });
  const env = buildPreliminaryVolumetryEnvelope({
    lotId: 'LOT-ENV',
    landAreaM2: 500,
    potentialMaxTheoreticalM2: 1250,
    evaluation,
    lotGeometryRef: 'lot:LOT-ENV',
    consideredHeightM: 45,
  });
  assert.equal(env.canRepresentLegallyPermittedVolume, false);
  assert.equal(env.status, 'incomplete-envelope');
  assert.equal(env.envelopeCompleteForPreliminaryStudy, false);
  assert.ok(env.missingGeometricConstraints.some((m) => m.includes('frontal')));
  assert.ok(env.missingGeometricConstraints.some((m) => m.includes('Anexo 15')));
});

test('10. Compatibilidade integral com computeUrbanCapacityAnalysisAsync e cálculo existente', async () => {
  const lotFc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {OBJECTID: 1, inscricaoImobiliaria: '01.01.001.0001'},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.31, -20.31],
              [-40.3095, -20.31],
              [-40.3095, -20.3095],
              [-40.31, -20.3095],
              [-40.31, -20.31],
            ],
          ],
        },
      },
    ],
  };
  const zoningFc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {sigla: 'ZOC 1', DESCRICAO: 'Zona de Ocupação Controlada 1'},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.32, -20.32],
              [-40.30, -20.32],
              [-40.30, -20.30],
              [-40.32, -20.30],
              [-40.32, -20.32],
            ],
          ],
        },
      },
    ],
  };
  const parcels = extractParcelRecords(lotFc);
  const result = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc,
    parameterTable: createInitialNormativeParameterTable(),
    activeBuildingSource: null,
    normativeRulesMatrix: makeMatrix([makeRule()]),
    normativeReferenceDate: '2026-06-01',
    annex15Table: makeTestTable(),
    consideredHeightM: 45,
  });

  assert.equal(result.lots.length, 1);
  assert.equal(result.lots[0].normativeEvaluation?.annex15Lookup?.lateralSetbackM, 4.0);
  assert.equal(result.lots[0].normativeEvaluation?.annex15Lookup?.rearSetbackM, 5.5);
  assert.equal(result.lots[0].volumetryPreparation?.canRepresentLegallyPermittedVolume, false);
  assert.equal(result.lots[0].volumetryPreparation?.verticalSteppingTiers?.length, 3);
});

test('11. Arquivo real Anexo 9 (31 regras, 28 zonas, 3 especiais) preserva nulos e bloqueia ativação automática', () => {
  const filePath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/geovix_matriz_normativa_anexo9_revisao_v01_97863189.json',
  );
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = parseNormativeMatrixJsonText(
    raw,
    'geovix_matriz_normativa_anexo9_revisao_v01.json',
    'normative',
  );
  const audit = auditNormativeRulesMatrix(parsed);

  assert.equal(parsed.isActivatedInNormativeMode, false);
  assert.equal(parsed.rules.length, 31);
  assert.equal(audit.zonesCoveredCount, 28);
  assert.equal(audit.conflictsCount, 0);
  assert.equal(audit.duplicateIdsCount, 0);

  // Nenhuma regra deve promover referências textuais de observações para campos numéricos
  for (const r of parsed.rules) {
    assert.equal(r.caBasico, null, `caBasico deveria permanecer nulo em ${r.idRegra}`);
    assert.equal(r.caMaximo, null, `caMaximo deveria permanecer nulo em ${r.idRegra}`);
    assert.equal(r.taxaOcupacao, null, `taxaOcupacao deveria permanecer nula em ${r.idRegra}`);
    assert.equal(
      r.taxaPermeabilidade,
      null,
      `taxaPermeabilidade deveria permanecer nula em ${r.idRegra}`,
    );
    assert.equal(r.statusValidacao, 'pending-document-validation');
  }

  // Três regras especiais preservadas sem generalização
  const specialIds = parsed.rules
    .filter((r) => r.ruleNature === 'special')
    .map((r) => r.idRegra)
    .sort();
  assert.deepEqual(specialIds, [
    'REV-ZEIS1-TEMPLOS',
    'REV-ZOL1-TEMPLOS',
    'REV-ZOL2-JUCUTUQUARA-ATE200-SEM-PAULINO-MULLER',
  ]);
  const zol2Special = parsed.rules.find(
    (r) => r.idRegra === 'REV-ZOL2-JUCUTUQUARA-ATE200-SEM-PAULINO-MULLER',
  );
  assert.equal(zol2Special?.areaLoteMax, 200);
  assert.equal(PHASE_923_PDF_PENDING_DIVERGENCES.anexo9.status, 'open');
});

test('12. Arquivo real Anexo 15 (29 faixas snake_case + acima_90_m) é contínuo e exige validação normativa', () => {
  const filePath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/geovix_anexo15_afastamentos_revisao_v01_a3d4b117.json',
  );
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = parseAnnex15JsonText(
    raw,
    'geovix_anexo15_afastamentos_revisao_v01.json',
    'normative',
  );
  const audit = auditAnnex15SetbackTable(parsed);

  assert.equal(parsed.isActivatedInNormativeMode, false);
  assert.equal(parsed.validationStatus, 'pending-document-validation');
  assert.equal(parsed.sourceDocument, 'PDU Vitória — Anexo 15, Tabela 01, Folha 01');
  assert.equal(parsed.bands.length, 29);
  assert.equal(audit.overlappingPairsCount, 0);
  assert.equal(audit.gapsCount, 0);
  assert.equal(audit.missingSetbacksCount, 0);
  assert.equal(audit.over90mConfigured, true);

  // Primeira e última faixas
  assert.equal(parsed.bands[0].id, 'A15-1');
  assert.equal(parsed.bands[0].maxHeightInclusiveM, 6);
  assert.equal(parsed.bands[0].lateralSetbackM, 1.5);
  assert.equal(parsed.bands[0].rearSetbackM, 3);
  assert.equal(parsed.bands[28].id, 'A15-29');
  assert.equal(parsed.bands[28].minHeightExclusiveM, 87);
  assert.equal(parsed.bands[28].maxHeightInclusiveM, 90);
  assert.equal(parsed.bands[28].lateralSetbackM, 11.05);
  assert.equal(parsed.bands[28].rearSetbackM, 12.25);

  // Regra > 90 m e observações documentais preservadas
  assert.equal(parsed.over90mRule.thresholdHeightM, 90);
  assert.equal(parsed.over90mRule.baseLateralSetbackAtThresholdM, 11.05);
  assert.equal(parsed.over90mRule.baseRearSetbackAtThresholdM, 12.25);
  assert.equal(parsed.over90mRule.incrementSetbackM, 0.3);
  assert.equal(parsed.over90mRule.stepHeightM, 3);
  assert.equal(parsed.over90mRule.incompleteIntervalPolicy, 'requires-validation');
  assert.ok(parsed.warnings.length >= 4);

  // Em revisão (não ativada): Modo Normativo recusa aplicação direta
  const normLookup = lookupAnnex15Setback({
    table: parsed,
    heightM: 91.5,
    ruleRequiresAnnex15: true,
    mode: 'normative',
  });
  assert.equal(normLookup.status, 'requires-normative-validation');

  // Quando simulada explicitamente: fração incompleta (91.5 m) continua pendente; múltiplo exato (93 m) soma +0.30 m
  const simIncomplete = lookupAnnex15Setback({
    table: parsed,
    heightM: 91.5,
    ruleRequiresAnnex15: true,
    mode: 'simulation',
    over90mPolicyOverride: 'requires-validation',
  });
  assert.equal(simIncomplete.status, 'requires-normative-validation');
  assert.equal(simIncomplete.decisionLabel, 'Requer validação normativa (> 90 m)');
  assert.equal(simIncomplete.lateralSetbackM, null);
  assert.equal(simIncomplete.rearSetbackM, null);

  const simExact = lookupAnnex15Setback({
    table: parsed,
    heightM: 93,
    ruleRequiresAnnex15: true,
    mode: 'simulation',
  });
  assert.equal(simExact.status, 'resolved');
  assert.equal(simExact.lateralSetbackM, 11.35);
  assert.equal(simExact.rearSetbackM, 12.55);
  assert.equal(PHASE_923_PDF_PENDING_DIVERGENCES.anexo15.status, 'open');
});

