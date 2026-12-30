import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type {Feature, FeatureCollection, Geometry} from 'geojson';
import {
  consolidateAnnex9IndicesWithMatrix,
  parseAnnex9Table01JsonText,
  parseAnnex9Table02JsonText,
} from '../annex9IndicesEngine';
import {parseNormativeMatrixJsonText} from '../normativeRuleEngine';
import {
  auditTranscriptionToMatrixLinks,
  buildCalculationParameterCoverageReport,
  intersectLotGeometryWithZoning,
  prepareLotPreliminarySimulation,
} from '../normativeLotPreparation';

const MATRIX_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/geovix_matriz_normativa_anexo9_revisao_v01_97863189.json',
);
const T1_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/geovix_anexo9_tabela01_transcricao_preliminar_v01_4f9c6f4a.json',
);
const T2_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/geovix_anexo9_zeis_zol_transcricao_preliminar_v01_26202167.json',
);

function loadFixtures() {
  const matrix = parseNormativeMatrixJsonText(
    fs.readFileSync(MATRIX_PATH, 'utf8'),
    'geovix_matriz_normativa_anexo9_revisao_v01.json',
    'normative',
  );
  const table01 = parseAnnex9Table01JsonText(
    fs.readFileSync(T1_PATH, 'utf8'),
    'geovix_anexo9_tabela01_transcricao_preliminar_v01.json',
  );
  const table02 = parseAnnex9Table02JsonText(
    fs.readFileSync(T2_PATH, 'utf8'),
    'geovix_anexo9_zeis_zol_transcricao_preliminar_v01.json',
  );
  const consolidation = consolidateAnnex9IndicesWithMatrix({matrix, table01, table02});
  return {matrix, table01, table02, consolidation};
}

test('1. Auditoria 26×31 relaciona transcrições às regras, preserva 3 especiais e lista conflitos/lacunas/precedências', () => {
  const {matrix, consolidation} = loadFixtures();
  const audit = auditTranscriptionToMatrixLinks({matrix, consolidation});

  assert.equal(audit.isActivatedInNormativeMode, false);
  assert.equal(audit.totalTranscriptionRecords, 26);
  assert.equal(audit.totalMatrixRules, 31);
  assert.equal(audit.linkedRecordsCount, 26);
  assert.equal(audit.unmatchedRecordsCount, 0);
  assert.deepEqual(audit.preservedSpecialRuleIds.slice().sort(), [
    'REV-ZEIS1-TEMPLOS',
    'REV-ZOL1-TEMPLOS',
    'REV-ZOL2-JUCUTUQUARA-ATE200-SEM-PAULINO-MULLER',
  ]);
  assert.ok(audit.conflicts.length >= 4);
  assert.ok(audit.gaps.length >= 8);
  assert.ok(audit.unresolvedPrecedence.length >= 4);
  assert.equal(matrix.isActivatedInNormativeMode, false);
});

test('2. Interseção geométrica multi-zona calcula áreas efetivas sem dupla contagem e exige revisão da proporcionalidade', () => {
  const {matrix, consolidation} = loadFixtures();
  const lot: Feature<Geometry> = {
    type: 'Feature',
    properties: {inscricao: '01.01.001.0001'},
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
  };
  const zoning: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {sigla: 'ZOP 1'},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.311, -20.311],
              [-40.3095, -20.311],
              [-40.3095, -20.308],
              [-40.311, -20.308],
              [-40.311, -20.311],
            ],
          ],
        },
      },
      {
        type: 'Feature',
        properties: {sigla: 'ZOC 3'},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.3095, -20.311],
              [-40.308, -20.311],
              [-40.308, -20.308],
              [-40.3095, -20.308],
              [-40.3095, -20.311],
            ],
          ],
        },
      },
    ],
  };

  const inter = intersectLotGeometryWithZoning(lot, zoning);
  assert.equal(inter.portions.length, 2);
  assert.ok(inter.totalLotAreaM2 > 10000);
  const sumShare = inter.portions.reduce((a, p) => a + (p.sharePct ?? 0), 0);
  assert.ok(Math.abs(sumShare - 100) < 0.2);

  // Sem uso informado -> não presume maior CA, exige categoria de uso
  const simNoUse = prepareLotPreliminarySimulation({
    lotId: 'LOT-MZ',
    cadastralCode: '01.01.001.0001',
    totalLotAreaM2: inter.totalLotAreaM2,
    zonePortions: inter.portions,
    useScenario: null,
    matrix,
    consolidation,
  });
  assert.equal(simNoUse.analysisMode, 'technical-simulation');
  assert.equal(simNoUse.normativeValidationStatus, 'not-validated');
  assert.equal(simNoUse.hasMultipleZones, true);
  assert.equal(simNoUse.useRequiredMissing, true);
  assert.equal(simNoUse.estimatedMaxComputableAreaM2, null);
  assert.equal(simNoUse.residualPotentialM2, null);
  assert.equal(simNoUse.proportionalityStatus, 'not-authorized-missing-or-conflicting');
  assert.match(simNoUse.proportionalityNotice, /não se presume prevalência do maior CA/i);

  // Com uso misto/R4 -> ZOP 1 (2.25) + ZOC 3 (2.8), ponderação técnica proporcional marcada como condicional
  const simMisto = prepareLotPreliminarySimulation({
    lotId: 'LOT-MZ',
    cadastralCode: '01.01.001.0001',
    totalLotAreaM2: inter.totalLotAreaM2,
    zonePortions: inter.portions,
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });
  assert.equal(simMisto.calculationStatus, 'condicionado');
  assert.equal(simMisto.proportionalityStatus, 'conditional-requires-legal-review');
  assert.ok(simMisto.estimatedMaxComputableAreaM2 !== null);
  // Nunca usa o maior CA (2.8) para todo o lote
  const maxCaWholeLot = inter.totalLotAreaM2 * 2.8;
  assert.ok(simMisto.estimatedMaxComputableAreaM2! < maxCaWholeLot * 0.99);
  assert.equal(simMisto.residualPotentialM2, null);
  assert.equal(simMisto.residualPotentialStatus, 'unavailable-no-validated-computable-area');
});

test('3. Categorias de uso mantêm coeficientes separados e nunca convertem NA ou null em zero', () => {
  const {matrix, consolidation} = loadFixtures();
  // ZOC 3: R1-3 = 1.2, misto-r4 = 2.8, nao-residencial = 1.4
  const res = prepareLotPreliminarySimulation({
    lotId: 'L-R',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOC 3', effectiveAreaM2: 1000}],
    useScenario: 'residencial-r1-r2-r3',
    matrix,
    consolidation,
  });
  const misto = prepareLotPreliminarySimulation({
    lotId: 'L-M',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOC 3', effectiveAreaM2: 1000}],
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });
  const nres = prepareLotPreliminarySimulation({
    lotId: 'L-NR',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOC 3', effectiveAreaM2: 1000}],
    useScenario: 'nao-residencial',
    matrix,
    consolidation,
  });
  assert.equal(res.estimatedMaxComputableAreaM2, 1200);
  assert.equal(misto.estimatedMaxComputableAreaM2, 2800);
  assert.equal(nres.estimatedMaxComputableAreaM2, 1400);

  // ZEIS 2 não residencial é null -> incompleto (não vira 0)
  const zeis2Nr = prepareLotPreliminarySimulation({
    lotId: 'L-ZEIS2',
    cadastralCode: null,
    totalLotAreaM2: 500,
    zonePortions: [{zoneCode: 'ZEIS 2', effectiveAreaM2: 500}],
    useScenario: 'nao-residencial',
    matrix,
    consolidation,
  });
  assert.equal(zeis2Nr.calculationStatus, 'incompleto');
  assert.equal(zeis2Nr.estimatedMaxComputableAreaM2, null);
  assert.notEqual(zeis2Nr.estimatedMaxComputableAreaM2, 0);

  // ZEIS 2 misto -> 2.4 condicionado à obs. 1 (multifamiliar)
  const zeis2Misto = prepareLotPreliminarySimulation({
    lotId: 'L-ZEIS2-M',
    cadastralCode: null,
    totalLotAreaM2: 500,
    zonePortions: [{zoneCode: 'ZEIS 2', effectiveAreaM2: 500}],
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });
  assert.equal(zeis2Misto.calculationStatus, 'condicionado');
  assert.equal(zeis2Misto.estimatedMaxComputableAreaM2, 1200);
  assert.ok(zeis2Misto.zoneTraces[0].specificConditions.some((s) => /multifamiliar/i.test(s)));
});

test('4. Alertas críticos preservados (ZOP 4, ZOE 1, ZOP 5, ZOE 4) e zonas sem dados (ZPA 1 / VETO) retornam indisponível', () => {
  const {matrix, consolidation} = loadFixtures();

  const zop4 = prepareLotPreliminarySimulation({
    lotId: 'L-ZOP4',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOP 4', effectiveAreaM2: 1000}],
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });
  assert.equal(zop4.calculationStatus, 'condicionado');
  assert.equal(zop4.estimatedMaxProjectionM2, null); // Bloqueia TO 30% universal
  assert.ok(zop4.zoneTraces[0].unappliedReasons.some((r) => /obs\. 18/i.test(r)));

  const zoe1 = prepareLotPreliminarySimulation({
    lotId: 'L-ZOE1',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOE 1', effectiveAreaM2: 1000}],
    useScenario: 'nao-residencial',
    matrix,
    consolidation,
  });
  assert.equal(zoe1.calculationStatus, 'indisponivel');
  assert.equal(zoe1.estimatedMaxComputableAreaM2, null);
  assert.ok(zoe1.pendingDocumentaryRestrictions.some((r) => /ANEXO 11/i.test(r)));

  const zop5 = prepareLotPreliminarySimulation({
    lotId: 'L-ZOP5',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOP 5', effectiveAreaM2: 1000}],
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });
  assert.equal(zop5.estimatedMaxProjectionM2, null);
  assert.equal(zop5.estimatedMinPermeableAreaM2, null); // TP = NA
  assert.ok(zop5.pendingDocumentaryRestrictions.some((r) => /ANEXO 10/i.test(r)));

  const zoe4 = prepareLotPreliminarySimulation({
    lotId: 'L-ZOE4',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZOE 4', effectiveAreaM2: 1000}],
    useScenario: 'nao-residencial',
    matrix,
    consolidation,
  });
  assert.equal(zoe4.estimatedMaxProjectionM2, null);
  assert.ok(zoe4.pendingDocumentaryRestrictions.some((r) => /ANEXO 12/i.test(r)));

  const zpa1 = prepareLotPreliminarySimulation({
    lotId: 'L-ZPA1',
    cadastralCode: null,
    totalLotAreaM2: 1000,
    zonePortions: [{zoneCode: 'ZPA 1', effectiveAreaM2: 1000}],
    useScenario: 'residencial-r1-r2-r3',
    matrix,
    consolidation,
  });
  assert.equal(zpa1.calculationStatus, 'indisponivel');
  assert.equal(zpa1.estimatedMaxComputableAreaM2, null);
  assert.equal(zpa1.estimatedMaxProjectionM2, null);
  assert.equal(zpa1.estimatedMinPermeableAreaM2, null);
});

test('5. Regras especiais de ZOL 2, ZOL 1 e ZEIS 1 são preservadas e seleção condicional por área de lote funciona', () => {
  const {matrix, consolidation} = loadFixtures();

  const zeis1Small = prepareLotPreliminarySimulation({
    lotId: 'L-Z1-S',
    cadastralCode: null,
    totalLotAreaM2: 250,
    zonePortions: [{zoneCode: 'ZEIS 1', effectiveAreaM2: 250}],
    useScenario: 'residencial-r1-r2-r3',
    matrix,
    consolidation,
  });
  assert.equal(zeis1Small.estimatedMaxComputableAreaM2, 1000); // CA 4
  assert.equal(zeis1Small.estimatedMaxProjectionM2, 250); // TO 100%
  assert.equal(zeis1Small.calculationStatus, 'condicionado');
  assert.deepEqual(zeis1Small.zoneTraces[0].preservedSpecialRuleIds, ['REV-ZEIS1-TEMPLOS']);

  const zeis1Mid = prepareLotPreliminarySimulation({
    lotId: 'L-Z1-M',
    cadastralCode: null,
    totalLotAreaM2: 500,
    zonePortions: [{zoneCode: 'ZEIS 1', effectiveAreaM2: 500}],
    useScenario: 'residencial-r1-r2-r3',
    matrix,
    consolidation,
  });
  assert.equal(zeis1Mid.estimatedMaxComputableAreaM2, 1600); // CA 3.2
  assert.equal(zeis1Mid.estimatedMaxProjectionM2, 400); // TO 80%

  const zol1Big = prepareLotPreliminarySimulation({
    lotId: 'L-ZOL1-B',
    cadastralCode: null,
    totalLotAreaM2: 800,
    zonePortions: [{zoneCode: 'ZOL 1', effectiveAreaM2: 800}],
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });
  assert.equal(zol1Big.estimatedMaxComputableAreaM2, 800 * 2.4);
  assert.deepEqual(zol1Big.zoneTraces[0].preservedSpecialRuleIds, ['REV-ZOL1-TEMPLOS']);

  const zol2Small = prepareLotPreliminarySimulation({
    lotId: 'L-ZOL2-S',
    cadastralCode: null,
    totalLotAreaM2: 180,
    zonePortions: [{zoneCode: 'ZOL 2', effectiveAreaM2: 180}],
    useScenario: 'residencial-r1-r2-r3',
    matrix,
    consolidation,
  });
  assert.equal(zol2Small.calculationStatus, 'condicionado');
  assert.deepEqual(zol2Small.zoneTraces[0].preservedSpecialRuleIds, [
    'REV-ZOL2-JUCUTUQUARA-ATE200-SEM-PAULINO-MULLER',
  ]);
  assert.ok(
    zol2Small.zoneTraces[0].specificConditions.some((c) => /Jucutuquara/i.test(c)),
  );
});

test('6. Relatório de cobertura para cálculo contabiliza exatamente 28 zonas com status auditável', () => {
  const {consolidation} = loadFixtures();
  const report = buildCalculationParameterCoverageReport(consolidation);
  assert.equal(report.totalZones, 28);
  const sum =
    report.summary.calculavel +
    report.summary.condicionado +
    report.summary.incompleto +
    report.summary.indisponivel;
  assert.equal(sum, 28);
  // ZOE 1 + VETO + ZPA 1..3 + ZPT = 6 indisponíveis
  assert.equal(report.summary.indisponivel, 6);
  assert.equal(report.summary.calculavel, 3); // ZAR 2, ZOP 1, ZOP 3
  assert.equal(report.summary.condicionado, 16);
  assert.equal(report.summary.incompleto, 3); // ZOE 2, ZOE 3, ZOE 5
});
