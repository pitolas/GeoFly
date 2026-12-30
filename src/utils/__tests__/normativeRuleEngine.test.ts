import assert from 'node:assert/strict';
import test from 'node:test';
import type {FeatureCollection, Geometry} from 'geojson';
import {
  createInitialNormativeRulesMatrix,
  NORMATIVE_MATRIX_SCHEMA_VERSION,
  VITORIA_NORMATIVE_DOCUMENTS_CATALOG,
} from '../../constants/normativeBase';
import {
  createInitialNormativeParameterTable,
  VITORIA_PDU_2018_PENDING_ZONES,
} from '../../constants/urbanParameters';
import {buildBdgisSqlBuildingSourceInfo} from '../../services/bdgisInstitutionalClient';
import {
  buildPublicPmvBuildingSourceInfo,
  evaluateBuildingSourceInfo,
} from '../../services/urbanCapacityLoader';
import type {NormativeRule, NormativeRulesMatrix} from '../../types/geoarch';
import {
  auditNormativeRulesMatrix,
  buildLotReacPreparation,
  buildNormativeAuditJsonPayload,
  buildNormativeCsvTemplateText,
  buildPreliminaryVolumetryEnvelope,
  checkRuleValidityAtDate,
  compareNormativeMatrices,
  convertLegacyParameterTableToNormativeMatrix,
  evaluateLotNormativeRules,
  evaluatePortionNormativeRules,
  parseNormativeMatrixCsvText,
  parseNormativeMatrixJsonText,
} from '../normativeRuleEngine';
import {
  computeUrbanCapacityAnalysisAsync,
  extractParcelRecords,
} from '../urbanCapacityAnalysis';

function makeRule(overrides: Partial<NormativeRule> = {}): NormativeRule {
  return {
    idRegra: 'REG-TEST-1',
    zona: 'ZOC 1',
    nomeZona: 'Zona de Ocupação Controlada 1',
    categoriaUso: null,
    areaLoteMin: null,
    areaLoteMax: null,
    hierarquiaViaria: null,
    condicoesEspaciais: {
      territorialScope: null,
      zeiu: null,
      environmentalRestrictions: null,
      heritageRestrictions: null,
      specialConditions: null,
    },
    caBasico: 1.0,
    caMaximo: 2.0,
    taxaOcupacao: 60,
    taxaPermeabilidade: 20,
    gabaritoMax: '4 pavimentos',
    alturaMax: 15,
    afastamentos: {frontal: 3, lateral: 1.5, fundos: 3, rawText: null},
    excecoes: [],
    referenciaLegal: 'Lei Teste nº 000/2026 (fixture sintética)',
    artigo: 'Art. 1º',
    anexo: 'Anexo 9',
    tabela: null,
    dataInicioVigencia: '2026-01-01',
    dataFimVigencia: '2027-12-31',
    statusValidacao: 'official-verified',
    observacoes: 'Fixture exclusiva para teste unitário.',
    ruleNature: 'general',
    explicitPrecedenceRank: null,
    precedenceLegalBasis: null,
    ...overrides,
  };
}

function makeMatrix(rules: NormativeRule[], version = 'test-v1'): NormativeRulesMatrix {
  return {
    schemaVersion: NORMATIVE_MATRIX_SCHEMA_VERSION,
    matrixId: `test-${version}`,
    label: `Matriz Teste ${version}`,
    version,
    mode: 'normative',
    sourceDescription: 'Dados sintéticos apenas para testes automatizados.',
    referenceDocumentIds: VITORIA_NORMATIVE_DOCUMENTS_CATALOG.map((d) => d.id),
    loadedAt: '2026-12-23T00:00:00.000Z',
    isActivatedInNormativeMode: true,
    rules,
    warnings: [],
  };
}

test('1. Matriz inicial cobre exatamente as 28 zonas oficiais sem inventar coeficientes nem vigência', () => {
  const matrix = createInitialNormativeRulesMatrix();
  assert.equal(matrix.rules.length, 28);
  assert.equal(VITORIA_PDU_2018_PENDING_ZONES.length, 28);
  for (const r of matrix.rules) {
    assert.equal(r.caBasico, null);
    assert.equal(r.caMaximo, null);
    assert.equal(r.taxaOcupacao, null);
    assert.equal(r.taxaPermeabilidade, null);
    assert.equal(r.gabaritoMax, null);
    assert.equal(r.alturaMax, null);
    assert.equal(r.dataInicioVigencia, null);
    assert.equal(r.statusValidacao, 'pending-document-validation');
  }
  const audit = auditNormativeRulesMatrix(matrix);
  assert.equal(audit.zonesCoveredCount, 28);
  assert.equal(audit.missingZones.length, 0);
  assert.equal(audit.unconfirmedValidityCount, 28);
});

test('2. Múltiplas regras na mesma zona diferenciadas por categoria de uso', () => {
  const rules = [
    makeRule({idRegra: 'ZOC1-RES', categoriaUso: 'residencial-multifamiliar', caBasico: 1.0, caMaximo: 2.0}),
    makeRule({idRegra: 'ZOC1-COM', categoriaUso: 'comercial-servicos', caBasico: 1.2, caMaximo: 2.8}),
  ];
  const res = evaluatePortionNormativeRules({
    context: {
      lotId: 'L1',
      zoneCode: 'ZOC 1',
      lotAreaM2: 400,
      useCategory: 'comercial-servicos',
      referenceDate: '2026-06-01',
    },
    intersectionAreaM2: 400,
    percentOfLot: 100,
    rules,
    mode: 'normative',
  });
  assert.equal(res.status, 'calculated');
  assert.equal(res.selectedRuleId, 'ZOC1-COM');
  assert.equal(res.caMaximo, 2.8);
  assert.equal(res.potentialMaxM2, 1120);
});

test('3. Seleção condicional por faixas de área do lote (areaLoteMin / areaLoteMax)', () => {
  const rules = [
    makeRule({idRegra: 'ZOC1-PEQ', areaLoteMin: 0, areaLoteMax: 300, caBasico: 1.0, caMaximo: 1.5}),
    makeRule({idRegra: 'ZOC1-GRD', areaLoteMin: 300.01, areaLoteMax: 2000, caBasico: 1.5, caMaximo: 3.0}),
  ];
  const small = evaluatePortionNormativeRules({
    context: {lotId: 'L-PEQ', zoneCode: 'ZOC 1', lotAreaM2: 250, referenceDate: '2026-06-01'},
    intersectionAreaM2: 250,
    percentOfLot: 100,
    rules,
    mode: 'normative',
  });
  const large = evaluatePortionNormativeRules({
    context: {lotId: 'L-GRD', zoneCode: 'ZOC 1', lotAreaM2: 600, referenceDate: '2026-06-01'},
    intersectionAreaM2: 600,
    percentOfLot: 100,
    rules,
    mode: 'normative',
  });
  assert.equal(small.selectedRuleId, 'ZOC1-PEQ');
  assert.equal(small.potentialMaxM2, 375);
  assert.equal(large.selectedRuleId, 'ZOC1-GRD');
  assert.equal(large.potentialMaxM2, 1800);
});

test('4. Condições de hierarquia viária bloqueiam cálculo normativo quando não verificadas', () => {
  const rules = [makeRule({idRegra: 'ZAR1-ART', zona: 'ZAR 1', hierarquiaViaria: 'arterial'})];
  const unverified = evaluatePortionNormativeRules({
    context: {lotId: 'L1', zoneCode: 'ZAR 1', lotAreaM2: 500, referenceDate: '2026-06-01'},
    intersectionAreaM2: 500,
    percentOfLot: 100,
    rules,
    mode: 'normative',
  });
  assert.equal(unverified.status, 'requires-normative-validation');
  assert.equal(unverified.decisionLabel, 'Requer validação normativa');
  assert.equal(unverified.potentialMaxM2, null);

  const ok = evaluatePortionNormativeRules({
    context: {
      lotId: 'L1',
      zoneCode: 'ZAR 1',
      lotAreaM2: 500,
      roadHierarchy: 'arterial',
      referenceDate: '2026-06-01',
    },
    intersectionAreaM2: 500,
    percentOfLot: 100,
    rules,
    mode: 'normative',
  });
  assert.equal(ok.status, 'calculated');
  assert.equal(ok.potentialMaxM2, 1000);
});

test('5. Regra especial NÃO revoga regra geral automaticamente sem fundamento jurídico explícito', () => {
  const rulesNoBasis = [
    makeRule({idRegra: 'ZOC1-GERAL', ruleNature: 'general', caMaximo: 2.0}),
    makeRule({idRegra: 'ZOC1-ESP', ruleNature: 'special', caMaximo: 1.5, excecoes: []}),
  ];
  const conflictRes = evaluatePortionNormativeRules({
    context: {lotId: 'L1', zoneCode: 'ZOC 1', lotAreaM2: 400, referenceDate: '2026-06-01'},
    intersectionAreaM2: 400,
    percentOfLot: 100,
    rules: rulesNoBasis,
    mode: 'normative',
  });
  assert.equal(conflictRes.status, 'conflict');
  assert.equal(conflictRes.decisionLabel, 'Requer validação normativa');
  assert.equal(conflictRes.potentialMaxM2, null);

  const rulesExplicit = [
    makeRule({idRegra: 'ZOC1-GERAL', ruleNature: 'general', caMaximo: 2.0}),
    makeRule({
      idRegra: 'ZOC1-ESP',
      ruleNature: 'special',
      caMaximo: 1.5,
      excecoes: [
        {
          id: 'EX-1',
          description: 'Derrogação expressa prevista em lei específica.',
          legalBasis: 'Art. 42, § 2º (exemplo sintético)',
          requiresManualReview: false,
          explicitlySupersedesGeneralRule: true,
        },
      ],
    }),
  ];
  const resolvedRes = evaluatePortionNormativeRules({
    context: {lotId: 'L1', zoneCode: 'ZOC 1', lotAreaM2: 400, referenceDate: '2026-06-01'},
    intersectionAreaM2: 400,
    percentOfLot: 100,
    rules: rulesExplicit,
    mode: 'normative',
  });
  assert.equal(resolvedRes.status, 'calculated');
  assert.equal(resolvedRes.selectedRuleId, 'ZOC1-ESP');
  assert.equal(resolvedRes.potentialMaxM2, 600);
});

test('6. Lotes com múltiplos zoneamentos calculam por porções sem dupla contagem', () => {
  const matrix = makeMatrix([
    makeRule({idRegra: 'R-ZOC1', zona: 'ZOC 1', caBasico: 1.0, caMaximo: 2.0}),
    makeRule({idRegra: 'R-ZOR2', zona: 'ZOR 2', caBasico: 1.5, caMaximo: 3.0}),
  ]);
  const evaluation = evaluateLotNormativeRules({
    lotId: 'LOT-MULTI',
    lotAreaM2: 1000,
    portions: [
      {zoneCode: 'ZOC 1', intersectionAreaM2: 600, percentOfLot: 60},
      {zoneCode: 'ZOR 2', intersectionAreaM2: 400, percentOfLot: 40},
    ],
    matrix,
    mode: 'normative',
    referenceDate: '2026-06-01',
  });
  assert.equal(evaluation.overallStatus, 'calculated');
  // 600 * 2.0 + 400 * 3.0 = 1200 + 1200 = 2400 (CA ponderado máx = 2.4)
  assert.equal(evaluation.appliedParametersSummary.weightedCaMax, 2.4);
  const sumMax = evaluation.portions.reduce((s, p) => s + (p.potentialMaxM2 ?? 0), 0);
  assert.equal(sumMax, 2400);
});

test('7. Regras sem vigência confirmada retornam "Requer validação normativa" no Modo Normativo', () => {
  const r = makeRule({dataInicioVigencia: null, dataFimVigencia: null});
  assert.equal(checkRuleValidityAtDate(r, '2026-12-23'), 'unconfirmed');
  const evalRes = evaluatePortionNormativeRules({
    context: {lotId: 'L1', zoneCode: 'ZOC 1', lotAreaM2: 300, referenceDate: '2026-12-23'},
    intersectionAreaM2: 300,
    percentOfLot: 100,
    rules: [r],
    mode: 'normative',
  });
  assert.equal(evalRes.status, 'requires-normative-validation');
  assert.equal(evalRes.decisionLabel, 'Requer validação normativa');
  assert.equal(evalRes.potentialMaxM2, null);
});

test('8. Auditoria detecta duplicidade, conflito, faixa inválida e lacunas nas 28 zonas', () => {
  const badMatrix = makeMatrix([
    makeRule({idRegra: 'DUP-1', zona: 'ZOC 1', caBasico: 1.0, caMaximo: 2.0}),
    makeRule({idRegra: 'DUP-1', zona: 'ZOC 1', caBasico: 1.0, caMaximo: 3.0}),
    makeRule({idRegra: 'BAD-RANGE', zona: 'ZOC 2', caBasico: 4.0, caMaximo: 2.0, taxaOcupacao: 120}),
  ]);
  const audit = auditNormativeRulesMatrix(badMatrix);
  assert.equal(audit.duplicateIdsCount, 1);
  assert.equal(audit.conflictsCount, 1);
  assert.equal(audit.zonesCoveredCount, 2);
  assert.equal(audit.missingZones.length, 26);
  assert.ok(audit.issues.some((i) => i.kind === 'invalid-range'));
});

test('9. Parâmetros ausentes e áreas computáveis indisponíveis não geram valores inventados', async () => {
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
              [-40.309, -20.31],
              [-40.309, -20.309],
              [-40.31, -20.309],
              [-40.31, -20.31],
            ],
          ],
        },
      },
    ],
  };
  const zoneFc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {sigla: 'ZOC 1', nome: 'ZOC 1'},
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
  const parcels = extractParcelRecords(lotFc, null, null);
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: zoneFc,
    parameterTable: createInitialNormativeParameterTable(),
    activeBuildingSource: buildPublicPmvBuildingSourceInfo({
      type: 'FeatureCollection',
      features: [],
    }),
    normativeRulesMatrix: createInitialNormativeRulesMatrix(),
    normativeReferenceDate: '2026-12-23',
  });
  assert.equal(res.lots.length, 1);
  assert.equal(res.lots[0].potentialMaxM2, null);
  assert.equal(res.lots[0].potentialRemainingM2, null);
  assert.equal(res.lots[0].normativeEvaluation?.overallDecisionLabel, 'Requer validação normativa');
  assert.equal(res.lots[0].volumetryPreparation?.canRepresentLegallyPermittedVolume, false);
  assert.equal(res.lots[0].reacPreparation?.zeiu1CoefficientAutoApplied, false);
  assert.equal(res.lots[0].reacPreparation?.transferablePotentialM2, null);
});

test('10. Importação/exportação CSV/JSON, modelo em branco e compatibilidade legada simplificada', () => {
  const tpl = buildNormativeCsvTemplateText();
  assert.match(tpl, /idRegra;zona;/);

  const csv = [
    'idRegra;zona;categoriaUso;caBasico;caMaximo;taxaOcupacao;taxaPermeabilidade;referenciaLegal;anexo;dataInicioVigencia;statusValidacao',
    'ZOC1-R1;ZOC 1;misto;1,0;2,5;60;20;Lei Teste;Anexo 9;2026-01-01;official-verified',
    'ZOC1-PEND;ZOC 1;industrial;;;;;Lei Teste;Anexo 9;;',
  ].join('\n');
  const fromCsv = parseNormativeMatrixCsvText(csv, 'matriz.csv', 'normative');
  assert.equal(fromCsv.rules.length, 2);
  assert.equal(fromCsv.isActivatedInNormativeMode, false);
  assert.equal(fromCsv.rules[0].caMaximo, 2.5);
  assert.equal(fromCsv.rules[1].caMaximo, null);

  const fromJson = parseNormativeMatrixJsonText(JSON.stringify(fromCsv), 'matriz.json', 'normative');
  assert.equal(fromJson.rules.length, 2);

  const legacyTable = createInitialNormativeParameterTable();
  const converted = convertLegacyParameterTableToNormativeMatrix(legacyTable);
  assert.equal(converted.rules.length, 28);
  assert.ok(converted.rules.every((r) => r.isSimplifiedLegacyImport === true));
  assert.equal(converted.isActivatedInNormativeMode, false);

  const auditPayload = buildNormativeAuditJsonPayload({
    matrix: fromCsv,
    audit: auditNormativeRulesMatrix(fromCsv),
    comparison: compareNormativeMatrices(converted, fromCsv),
    projectName: 'GeoVix',
  });
  assert.equal(auditPayload.schema, 'geovix-phase922-normative-audit-v1');
  assert.ok(auditPayload.documentCatalog.length >= 6);
});

test('11. Comparação de versões, preparação 3D preliminar e ReAC mantêm separação estrita', () => {
  const base = makeMatrix([makeRule({idRegra: 'R1', caMaximo: 2.0})], 'v1');
  const next = makeMatrix(
    [
      makeRule({idRegra: 'R1', caMaximo: 2.2}),
      makeRule({idRegra: 'R2', zona: 'ZOR 1', caMaximo: 1.8}),
    ],
    'v2',
  );
  const cmp = compareNormativeMatrices(base, next);
  assert.deepEqual(cmp.addedRuleIds, ['R2']);
  assert.deepEqual(cmp.modifiedRuleIds, ['R1']);
  assert.equal(cmp.coverageDeltaZones, 1);

  const lotEval = evaluateLotNormativeRules({
    lotId: 'LOT-3D',
    lotAreaM2: 500,
    portions: [{zoneCode: 'ZOC 1', intersectionAreaM2: 500, percentOfLot: 100}],
    matrix: base,
    mode: 'normative',
    referenceDate: '2026-06-01',
  });
  const vol = buildPreliminaryVolumetryEnvelope({
    lotId: 'LOT-3D',
    landAreaM2: 500,
    potentialMaxTheoreticalM2: 1000,
    evaluation: lotEval,
  });
  assert.equal(vol.status, 'preliminary-study-only');
  assert.equal(vol.canRepresentLegallyPermittedVolume, false);
  assert.equal(vol.maxFootprintByToM2, 300);
  assert.equal(vol.minPermeableAreaM2, 100);

  const reac = buildLotReacPreparation({
    lotId: 'LOT-3D',
    ordinaryPotentialMaxM2: 1000,
    ordinaryPotentialRemainingM2: 400,
    hasZeiu1Reference: true,
  });
  assert.equal(reac.ordinaryPotentialMaxM2, 1000);
  assert.equal(reac.transferablePotentialM2, null);
  assert.equal(reac.zeiu1CoefficientAutoApplied, false);
  assert.equal(reac.certificatePlaceholder, null);
});

test('12. Compatibilidade integral preservada com Fontes A, B e C', async () => {
  const sampleFc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          OBJECTID: 1,
          inscricao_lote: '01.01.001.0001',
          area_construida_total: 400,
          area_computavel: 320,
        },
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

  const srcA = buildPublicPmvBuildingSourceInfo(sampleFc);
  const srcB = evaluateBuildingSourceInfo({
    id: 'src-b',
    sourceType: 'bdgis-file',
    label: 'Fonte B',
    connectionTypeLabel: 'Arquivo local',
    crs: 'EPSG:4326',
    authStatus: 'local-session-file',
    referenceDate: '2026-12-23',
    isRestrictedInstitutionalData: true,
    featureCollection: sampleFc,
  });
  const srcC = buildBdgisSqlBuildingSourceInfo({
    layer: {
      id: 'edificacoes-sql',
      label: 'Edificações SQL',
      geometryType: 'Polygon',
      crs: 'EPSG:4326',
      updatedAt: '2026-12-23T00:00:00Z',
      rowLimit: 500,
      fields: [
        {name: 'OBJECTID', dataType: 'integer', nullable: false},
        {name: 'inscricao_lote', dataType: 'string', nullable: true},
        {name: 'area_construida_total', dataType: 'number', nullable: true},
        {name: 'area_computavel', dataType: 'number', nullable: true},
      ],
    },
    queryResponse: {
      layerId: 'edificacoes-sql',
      crs: 'EPSG:4326',
      page: 1,
      pageSize: 100,
      totalEstimate: 1,
      hasMore: false,
      updatedAt: '2026-12-23T00:00:00Z',
      warnings: [],
      featureCollection: sampleFc,
    },
  });

  assert.equal(srcA.hasReliableComputableArea, false);
  assert.equal(srcB.hasReliableComputableArea, true);
  assert.equal(srcC.hasReliableComputableArea, true);
});
