import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildAnnex9IndicesConsolidationExportPayload,
  classifyAnnex9CellValue,
  consolidateAnnex9IndicesWithMatrix,
  parseAnnex9Table01JsonText,
  parseAnnex9Table02JsonText,
} from '../annex9IndicesEngine';
import {parseNormativeMatrixJsonText} from '../normativeRuleEngine';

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

test('1. classifyAnnex9CellValue distingue rigorosamente número, NA, ANEXO, ISENTO, texto condicional e nulo', () => {
  const num = classifyAnnex9CellValue(1.4);
  assert.equal(num.kind, 'numeric');
  assert.equal(num.numericValue, 1.4);
  assert.equal(num.isUniversalParameter, true);

  const numStrM = classifyAnnex9CellValue('8m');
  assert.equal(numStrM.kind, 'numeric');
  assert.equal(numStrM.numericValue, 8);
  assert.equal(numStrM.isUniversalParameter, true);

  // NA nunca pode virar 0
  const na = classifyAnnex9CellValue('NA');
  assert.equal(na.kind, 'na');
  assert.equal(na.numericValue, null);
  assert.notEqual(na.numericValue, 0);
  assert.equal(na.isUniversalParameter, false);

  const annex = classifyAnnex9CellValue('ANEXO 11');
  assert.equal(annex.kind, 'annex-ref');
  assert.equal(annex.annexRef, 'ANEXO 11');
  assert.equal(annex.numericValue, null);
  assert.equal(annex.isUniversalParameter, false);

  const exempt = classifyAnnex9CellValue('ISENTO');
  assert.equal(exempt.kind, 'exempt');
  assert.equal(exempt.numericValue, null);
  assert.equal(exempt.isUniversalParameter, true);

  const condHeight = classifyAnnex9CellValue('ISENTO ATÉ 5,60m (5)');
  assert.equal(condHeight.kind, 'conditional-text');
  assert.equal(condHeight.numericValue, null);
  assert.equal(condHeight.exemptUpToHeightM, 5.6);
  assert.deepEqual(condHeight.noteRefs, ['5']);
  assert.equal(condHeight.isUniversalParameter, false);

  const condNote = classifyAnnex9CellValue('3 (12)');
  assert.equal(condNote.kind, 'conditional-text');
  assert.equal(condNote.numericValue, null);
  assert.deepEqual(condNote.noteRefs, ['12']);
  assert.equal(condNote.isUniversalParameter, false);

  const nil = classifyAnnex9CellValue(null);
  assert.equal(nil.kind, 'null');
  assert.equal(nil.numericValue, null);
  assert.equal(nil.isUniversalParameter, false);
});

test('2. Consolidação real Tabelas 01 (19) e 02 (7) com matriz de 31 regras preserva especiais e bloqueia ativação', () => {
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

  const pkg = consolidateAnnex9IndicesWithMatrix({matrix, table01, table02});

  // Sem ativação automática
  assert.equal(pkg.isActivatedInNormativeMode, false);
  assert.equal(pkg.table01?.ativarModoNormativo, false);
  assert.equal(pkg.table02?.ativarModoNormativo, false);

  // Contagens exatas de registros e cobertura
  assert.equal(table01.records.length, 19);
  assert.equal(table02.rules.length, 7);
  assert.equal(pkg.totalRecordsProcessed, 26);
  assert.equal(pkg.uniqueZonesCovered, 23);
  assert.equal(pkg.matrixTotalZones, 28);
  assert.deepEqual(pkg.zonesNotInMatrix, []);

  // Soma do diagnóstico de cobertura == 28
  const sum =
    pkg.coverageSummary.complete +
    pkg.coverageSummary.conditional +
    pkg.coverageSummary.partial +
    pkg.coverageSummary.unavailable;
  assert.equal(sum, 28);
  assert.equal(pkg.coverageSummary.unavailable, 5);

  const unavailableZones = pkg.coverageEntries
    .filter((e) => e.coverageStatus === 'unavailable')
    .map((e) => e.zona)
    .sort();
  assert.deepEqual(unavailableZones, ['VETO', 'ZPA 1', 'ZPA 2', 'ZPA 3', 'ZPT']);

  // Todas as 3 regras especiais preservadas sem substituição
  assert.deepEqual(pkg.preservedSpecialRuleIds.slice().sort(), [
    'REV-ZEIS1-TEMPLOS',
    'REV-ZOL1-TEMPLOS',
    'REV-ZOL2-JUCUTUQUARA-ATE200-SEM-PAULINO-MULLER',
  ]);
  // Matriz original intacta (valores numéricos permanecem nulos na matriz de revisão)
  for (const r of matrix.rules) {
    assert.equal(r.caBasico, null);
    assert.equal(r.caMaximo, null);
  }

  // Diferenciação de células
  assert.equal(pkg.parameterCounts.total, 19 * 11 + 7 * 5);
  assert.ok(pkg.parameterCounts.numeric > 100);
  assert.ok(pkg.parameterCounts.na > 0);
  assert.equal(pkg.parameterCounts.annexRef, 12); // ZOP 5 (2) + ZOE 1 (8) + ZOE 4 (2)
  assert.ok(pkg.parameterCounts.exempt > 0);
  assert.ok(pkg.parameterCounts.conditionalText > 0);
  assert.equal(pkg.parameterCounts.null, 1); // ZEIS 2 ca_nao_residencial

  // Incompatibilidades críticas e alertas obrigatórios detectados
  const ids = pkg.incompatibilities.map((i) => i.id);
  assert.ok(ids.includes('t1-zop4-to-conditional'));
  assert.ok(ids.includes('t1-zoc1-obs12-crossref'));
  assert.ok(ids.includes('t1-camin-vs-ca-na-ZOR 3'));
  assert.ok(ids.includes('t1-annex-ref-ZOE 1'));
  assert.ok(ids.includes('t1-annex-ref-ZOP 5'));
  assert.ok(ids.includes('t1-annex-ref-ZOE 4'));
  assert.ok(ids.includes('t2-null-ca-nres-ZEIS 2-na'));
  assert.ok(ids.includes('t2-zeis2-obs1-condition'));
  assert.ok(ids.includes('t2-missing-structural-fields'));

  // Export payload contém aviso de não homologação e isActivatedInNormativeMode: false
  const exported = buildAnnex9IndicesConsolidationExportPayload(pkg);
  assert.equal(exported.isActivatedInNormativeMode, false);
  assert.match(String(exported.validityWarning), /2026/);
  assert.match(String(exported.nonHomologationNotice), /não converte NA em zero/i);
});

test('3. Consolidação funciona apenas com Tabela 01 (Tabela 02 ausente) e detecta zona desconhecida ou duplicada', () => {
  const matrix = parseNormativeMatrixJsonText(
    fs.readFileSync(MATRIX_PATH, 'utf8'),
    'geovix_matriz_normativa_anexo9_revisao_v01.json',
    'normative',
  );
  const customT1 = parseAnnex9Table01JsonText(
    JSON.stringify({
      documento: 'Teste',
      tabela: 'Tabela 01',
      total_zonas: 2,
      registros: [
        {zona: 'ZOR 1', ca_minimo: 0.2, ca_residencial_r1_r2_r3: 1.2},
        {zona: 'ZOR 1', ca_minimo: 0.2, ca_residencial_r1_r2_r3: 1.2},
        {zona: 'Z-INEXISTENTE', ca_minimo: 'NA'},
      ],
    }),
    'custom.json',
  );
  const pkg = consolidateAnnex9IndicesWithMatrix({matrix, table01: customT1, table02: null});
  assert.equal(pkg.table02, null);
  assert.deepEqual(pkg.zonesNotInMatrix, ['Z-INEXISTENTE']);
  assert.ok(pkg.incompatibilities.some((i) => i.id === 't1-total-count-mismatch'));
  assert.ok(pkg.incompatibilities.some((i) => i.id === 't1-dup-ZOR 1'));
  assert.ok(pkg.incompatibilities.some((i) => i.id === 'matrix-missing-Z-INEXISTENTE'));
});
