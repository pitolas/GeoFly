import type {
  Annex15SetbackTable,
  NormativeDocumentCatalogItem,
  NormativeRule,
  NormativeRulesMatrix,
} from '../types/geoarch';
import {VITORIA_PDU_2018_PENDING_ZONES} from './urbanParameters';

export const NORMATIVE_MATRIX_SCHEMA_VERSION = 'geovix-normative-matrix-v1';
export const ANNEX15_SCHEMA_VERSION = 'geovix-annex15-setbacks-v1';

/**
 * Catálogo estrutural da base legal de referência de Vitória (ES).
 * Nenhum documento de 2018 é presumido como integralmente vigente em 2026
 * sem verificação documental explícita pela equipe técnica/jurídica.
 */
export const VITORIA_NORMATIVE_DOCUMENTS_CATALOG: NormativeDocumentCatalogItem[] = [
  {
    id: 'lei-9271-2018',
    title: 'Lei Municipal nº 9.271/2018 — Plano Diretor Urbano de Vitória (PDU)',
    shortReference: 'Lei nº 9.271/2018',
    category: 'lei-principal',
    publicationYear: 2018,
    officialScope: 'Diretrizes gerais de ordenamento territorial, uso e ocupação do solo.',
    effectiveness2026Status: 'verify-before-use',
    notes:
      'Não presumir vigência integral em 2026; conferir alterações legislativas posteriores e regulamentações.',
  },
  {
    id: 'anexo-9-indices',
    title: 'Anexo 9 — Índices de Controle Urbanístico',
    shortReference: 'Anexo 9 (PDU)',
    category: 'anexo',
    publicationYear: 2018,
    officialScope: 'CA básico, CA máximo, taxa de ocupação, taxa de permeabilidade e afastamentos.',
    effectiveness2026Status: 'verify-before-use',
    notes: 'Regras variam por zona, uso, faixa de área e condições específicas. Nenhum coeficiente pré-preenchido.',
  },
  {
    id: 'anexo-2-zoneamento-gabarito',
    title: 'Anexo 2 — Zoneamento, Gabarito e Alturas',
    shortReference: 'Anexo 2 (PDU)',
    category: 'anexo',
    publicationYear: 2018,
    officialScope: 'Delimitação das zonas, limites de gabarito e alturas máximas.',
    effectiveness2026Status: 'verify-before-use',
    notes: 'A camada HubGeoweb ID 58 traz siglas oficiais sem os parâmetros numéricos consolidados.',
  },
  {
    id: 'anexo-4-hierarquia-viaria',
    title: 'Anexo 4 — Hierarquia Viária',
    shortReference: 'Anexo 4 (PDU)',
    category: 'anexo',
    publicationYear: 2018,
    officialScope: 'Classificação das vias que condicionam uso, recuos ou índices urbanísticos.',
    effectiveness2026Status: 'verify-before-use',
    notes: 'Deve ser cruzado com cadastro viário oficial antes de aplicar regras dependentes de via.',
  },
  {
    id: 'anexos-10-11-12-especiais',
    title: 'Anexos 10, 11 e 12 — Regras Especiais',
    shortReference: 'Anexos 10–12 (PDU)',
    category: 'anexo',
    publicationYear: 2018,
    officialScope: 'Condicionantes especiais, exceções territoriais, ZEIU e restrições específicas.',
    effectiveness2026Status: 'verify-before-use',
    notes: 'Regras especiais não revogam regras gerais automaticamente sem fundamento jurídico explícito.',
  },
  {
    id: 'anexo-15-afastamentos',
    title: 'Anexo 15 — Tabela de Afastamentos Laterais e de Fundos',
    shortReference: 'Anexo 15 (PDU)',
    category: 'anexo',
    publicationYear: 2018,
    officialScope:
      'Faixas de afastamentos laterais e de fundos por altura da edificação e regra acima de 90 m (+0,30 m a cada 3,00 m).',
    effectiveness2026Status: 'verify-before-use',
    notes:
      'Aplicado somente quando a regra urbanística exigir explicitamente o Anexo 15. Nenhuma faixa pré-preenchida sem importação validada contra o PDF oficial.',
  },
  {
    id: 'decreto-27034-2026-reac',
    title: 'Decreto nº 27.034/2026 — Programa ReAC',
    shortReference: 'Decreto nº 27.034/2026',
    category: 'decreto-reac',
    publicationYear: 2026,
    officialScope: 'Estrutura regulatória para transferência de potencial construtivo no âmbito do ReAC.',
    effectiveness2026Status: 'pending-verification',
    notes:
      'Estrutura de dados preparatória. Não aplicar automaticamente coeficientes da ZEIU 1 a todos os imóveis e não emitir certificados.',
  },
  {
    id: 'alteracoes-posteriores',
    title: 'Alterações legislativas posteriores (quando verificadas)',
    shortReference: 'Alterações pós-2018',
    category: 'alteracao-posterior',
    publicationYear: null,
    officialScope: 'Emendas, revisões e decretos regulamentadores posteriores a 2018.',
    effectiveness2026Status: 'pending-verification',
    notes: 'Espaço reservado para cadastro auditável de alterações legislativas verificadas.',
  },
];

export const URBAN_USE_CATEGORIES: Array<{value: string; label: string}> = [
  {value: '', label: 'Não informado (avaliar apenas regras independentes de uso)'},
  {value: 'residencial-unifamiliar', label: 'Residencial unifamiliar'},
  {value: 'residencial-multifamiliar', label: 'Residencial multifamiliar'},
  {value: 'misto', label: 'Uso misto'},
  {value: 'comercial-servicos', label: 'Comercial / Serviços'},
  {value: 'industrial', label: 'Industrial'},
  {value: 'institucional', label: 'Institucional'},
  {value: 'especial', label: 'Uso especial'},
];

export const ROAD_HIERARCHY_OPTIONS: Array<{value: string; label: string}> = [
  {value: '', label: 'Não verificada'},
  {value: 'arterial', label: 'Via arterial'},
  {value: 'coletora', label: 'Via coletora'},
  {value: 'local', label: 'Via local'},
  {value: 'corredor-especial', label: 'Corredor especial'},
  {value: 'pedestres-ciclovia', label: 'Pedestres / ciclovia'},
];

export const NORMATIVE_CSV_TEMPLATE_HEADER = [
  'idRegra',
  'zona',
  'nomeZona',
  'categoriaUso',
  'areaLoteMin',
  'areaLoteMax',
  'hierarquiaViaria',
  'territorialScope',
  'zeiu',
  'environmentalRestrictions',
  'heritageRestrictions',
  'specialConditions',
  'caBasico',
  'caMaximo',
  'taxaOcupacao',
  'taxaPermeabilidade',
  'gabaritoMax',
  'alturaMax',
  'afastamentoFrontal',
  'afastamentoLateral',
  'afastamentoFundos',
  'excecoes',
  'referenciaLegal',
  'artigo',
  'anexo',
  'tabela',
  'dataInicioVigencia',
  'dataFimVigencia',
  'statusValidacao',
  'ruleNature',
  'explicitPrecedenceRank',
  'precedenceLegalBasis',
  'observacoes',
].join(';');

/**
 * Cria a matriz normativa inicial contendo exatamente as 28 zonas oficiais de HubGeoweb/58.
 * Todos os parâmetros numéricos e períodos de vigência iniciam nulos/pendentes —
 * nenhum valor oficial é inventado.
 */
export function createInitialNormativeRulesMatrix(): NormativeRulesMatrix {
  const rules: NormativeRule[] = VITORIA_PDU_2018_PENDING_ZONES.map((z) => ({
    idRegra: `PEND-${z.zoneCode.replace(/\s+/g, '-')}-BASE`,
    zona: z.zoneCode,
    nomeZona: z.zoneName,
    categoriaUso: null,
    areaLoteMin: null,
    areaLoteMax: null,
    hierarquiaViaria: null,
    condicoesEspaciais: {
      territorialScope: null,
      zeiu: z.zeiu ?? null,
      environmentalRestrictions: z.zoneCode.startsWith('ZPA')
        ? 'Zona de proteção ambiental — verificar condicionantes ambientais específicas.'
        : null,
      heritageRestrictions: null,
      specialConditions: z.zeiu
        ? `Sujeita às regras especiais de ${z.zeiu} (não aplicadas automaticamente).`
        : null,
    },
    caBasico: null,
    caMaximo: null,
    taxaOcupacao: null,
    taxaPermeabilidade: null,
    gabaritoMax: null,
    alturaMax: null,
    afastamentos: {
      frontal: null,
      lateral: null,
      fundos: null,
      rawText: null,
    },
    excecoes: [],
    referenciaLegal: 'Lei Municipal nº 9.271/2018 (PDU) — revisão de vigência pendente',
    artigo: null,
    anexo: 'Anexos 2, 4, 9, 10–12 (pendente de importação validada)',
    tabela: z.officialTableUrl ?? null,
    dataInicioVigencia: null,
    dataFimVigencia: null,
    statusValidacao: 'pending-document-validation',
    observacoes:
      'Registro estrutural pendente. Nenhum índice oficial foi preenchido automaticamente.',
    ruleNature: 'general',
    explicitPrecedenceRank: null,
    precedenceLegalBasis: null,
  }));

  return {
    schemaVersion: NORMATIVE_MATRIX_SCHEMA_VERSION,
    matrixId: 'pdu-vitoria-base-pending',
    label: 'Matriz Normativa PDU Vitória (28 zonas — pendente de validação)',
    version: 'pdu-2018-matrix-pending-v1',
    mode: 'normative',
    sourceDescription:
      'Esquema versionado das 28 siglas de HubGeoweb/58 pronto para receber regras condicionais oficiais (Anexos 2, 4, 9, 10–12 e Decreto nº 27.034/2026).',
    referenceDocumentIds: VITORIA_NORMATIVE_DOCUMENTS_CATALOG.map((d) => d.id),
    loadedAt: new Date().toISOString(),
    isActivatedInNormativeMode: true,
    rules,
    warnings: [
      'Nenhuma regra oficial possui índices numéricos preenchidos ou vigência em 2026 confirmada.',
      'Não presumir que textos de 2018 estejam integralmente vigentes sem validação jurídica/documental.',
    ],
  };
}

export const ANNEX15_CSV_TEMPLATE_HEADER = [
  'id',
  'label',
  'minHeightExclusiveM',
  'minHeightInclusive',
  'maxHeightInclusiveM',
  'lateralSetbackM',
  'rearSetbackM',
  'sourceDocument',
  'sourceTable',
  'validationStatus',
  'notes',
].join(';');

export const ANNEX15_OVER90M_POLICY_OPTIONS: Array<{
  value: 'requires-validation' | 'ceil' | 'floor';
  label: string;
}> = [
  {
    value: 'requires-validation',
    label: 'Requer validação normativa (intervalo incompleto)',
  },
  {
    value: 'ceil',
    label: 'Arredondar p/ cima — fração conta como novo bloco de 3,00 m',
  },
  {
    value: 'floor',
    label: 'Truncar — somente blocos completos de 3,00 m',
  },
];

/**
 * Cria a tabela auxiliar inicial do Anexo 15 estritamente vazia/pendente.
 * Nenhum valor de afastamento é inventado ou pré-preenchido sem os JSONs/PDFs oficiais.
 */
export function createInitialAnnex15SetbackTable(): Annex15SetbackTable {
  return {
    schemaVersion: ANNEX15_SCHEMA_VERSION,
    tableId: 'pdu-vitoria-anexo15-pending',
    label: 'Anexo 15 — Afastamentos por Altura (pendente de importação documental)',
    version: 'anexo15-pending-v1',
    mode: 'normative',
    sourceDocument: 'Lei Municipal nº 9.271/2018 — Anexo 15 (confronto com PDF pendente)',
    sourceTable: null,
    dataInicioVigencia: null,
    dataFimVigencia: null,
    validationStatus: 'pending-document-validation',
    isActivatedInNormativeMode: false,
    loadedAt: new Date().toISOString(),
    bands: [],
    over90mRule: {
      enabled: true,
      thresholdHeightM: 90,
      stepHeightM: 3.0,
      incrementSetbackM: 0.3,
      baseLateralSetbackAtThresholdM: null,
      baseRearSetbackAtThresholdM: null,
      incompleteIntervalPolicy: 'requires-validation',
      legalReference: 'Anexo 15 — regra para edificações acima de 90 m (confirmar texto no PDF)',
      notes:
        'Acréscimo documental de 0,30 m a cada 3,00 m acima de 90 m. Interpretação de intervalos incompletos configurável e pendente de confirmação normativa.',
    },
    divergences: [
      {
        id: 'pending-pdf-confrontation-anexo15',
        documentRef: 'PDF original — Anexo 15 (Tabela 01, Folha 01)',
        field: 'confronto_pdf_anexo15',
        jsonValue: '29 faixas recebidas em geovix_anexo15_afastamentos_revisao_v01.json',
        pdfValue: null,
        severity: 'warning',
        status: 'open',
        notes:
          'PDF original do Anexo 15 não foi anexado/disponibilizado. Conferência documental e validação de vigência permanecem pendentes.',
      },
    ],
    warnings: [
      'Tabela do Anexo 15 sem faixas ativas no Modo Normativo. Revise o pacote importado na Área de Revisão antes de ativar.',
      'A aplicação do Anexo 15 ocorre somente quando a regra urbanística da zona/lote exigir explicitamente esta tabela.',
    ],
  };
}

export const PHASE_923_ANEXO9_ASSET_URL =
  '/assets/aistudio/geovix_matriz_normativa_anexo9_revisao_v01_97863189.json';
export const PHASE_923_ANEXO15_ASSET_URL =
  '/assets/aistudio/geovix_anexo15_afastamentos_revisao_v01_a3d4b117.json';

export const PHASE_923_PDF_PENDING_DIVERGENCES = {
  anexo9: {
    id: 'pending-pdf-confrontation-anexo9',
    documentRef: 'PDF original — Anexo 9 (Tabela 02, Folha 02)',
    field: 'confronto_pdf_anexo9',
    jsonValue: '31 regras em revisão (28 gerais + 3 especiais; índices numéricos nulos)',
    pdfValue: null,
    severity: 'warning' as const,
    status: 'open' as const,
    notes:
      'PDF original do Anexo 9 não foi disponibilizado para confronto. Valores mencionados nas observações 6 e 7 (ZOL 2, ZOL 1, ZEIS 1) permanecem apenas como referências documentais até conferência oficial.',
  },
  anexo15: {
    id: 'pending-pdf-confrontation-anexo15',
    documentRef: 'PDF original — Anexo 15 (Tabela 01, Folha 01)',
    field: 'confronto_pdf_anexo15',
    jsonValue: '29 faixas contínuas (até 90 m) + regra acima de 90 m (+0,30 m / 3,00 m)',
    pdfValue: null,
    severity: 'warning' as const,
    status: 'open' as const,
    notes:
      'PDF original do Anexo 15 não foi disponibilizado para confronto. Interpretação de frações incompletas de 3,00 m acima de 90 m e vigência permanecem pendentes de validação normativa.',
  },
};

export const PHASE_924_ANEXO9_TABELA01_ASSET_URL =
  '/assets/aistudio/geovix_anexo9_tabela01_transcricao_preliminar_v01_4f9c6f4a.json';
export const PHASE_924_ANEXO9_TABELA02_ASSET_URL =
  '/assets/aistudio/geovix_anexo9_zeis_zol_transcricao_preliminar_v01_26202167.json';

export const PHASE_924_VALIDITY_NOTICE =
  'Transcrição preliminar auxiliar (Lei Municipal nº 9.271/2018 — Anexo 9). Vigência em 2026 e alterações legislativas posteriores NÃO verificadas; não ativar automaticamente no Modo Normativo nem substituir regras especiais.';
