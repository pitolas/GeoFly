import type {
  BuildingFieldMapping,
  UrbanCapacityThematicConfig,
  UrbanParameterTable,
  UrbanZoneParameter,
} from '../types/geoarch';

/**
 * IDs oficiais confirmados diretamente nos metadados REST da Prefeitura de Vitória (ES)
 * em Opendata/DadosAbertos e Opendata/HubGeoweb (CRS nativo EPSG:31984 — SIRGAS 2000 / UTM 24S).
 */
export const PMV_URBAN_CAPACITY_ENDPOINTS = {
  dadosAbertosBase: 'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/DadosAbertos/MapServer',
  hubGeowebBase: 'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/HubGeoweb/MapServer',
  layers: {
    neighborhoods: {serviceId: 'DadosAbertos' as const, layerId: 5, name: 'Bairro'},
    lots: {serviceId: 'DadosAbertos' as const, layerId: 19, name: 'Parcelamento - Lote'},
    buildings: {serviceId: 'DadosAbertos' as const, layerId: 20, name: 'Edificações'},
    blocks: {serviceId: 'DadosAbertos' as const, layerId: 21, name: 'Parcelamento - Quadra'},
    zoningPdu2018: {
      serviceId: 'HubGeoweb' as const,
      layerId: 58,
      name: 'Zoneamento urbanístico - PDU 2018',
    },
    heightAndFloors: {
      serviceId: 'HubGeoweb' as const,
      layerId: 6,
      name: 'Altura e gabarito',
    },
    zeiu1Centro: {
      serviceId: 'HubGeoweb' as const,
      layerId: 73,
      name: 'Zona Especial ZEIU 1 - Centro',
    },
    buildingHeightByBlock: {
      serviceId: 'HubGeoweb' as const,
      layerId: 78,
      name: 'Altura de Edificação por Quadra',
    },
  },
} as const;

export const DEFAULT_BUILDING_FIELD_MAPPING: BuildingFieldMapping = {
  buildingIdField: 'OBJECTID',
  cadastralLotCodeField: '',
  footprintAreaField: 'SHAPE.STArea()',
  totalBuiltAreaField: '',
  computableAreaField: '',
  floorsField: '',
  useField: '',
  heightField: '',
  cotaMdsField: 'cotaMDS',
};

export const DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG: UrbanCapacityThematicConfig = {
  enabled: true,
  unit: 'lots',
  metric: 'potentialMax',
  classificationMethod: 'jenks',
  classCount: 5,
  paletteId: 'indigo',
  opacity: 0.72,
  zeroColor: '#e2e8f0',
  negativeColor: '#dc2626',
  noDataColor: '#cbd5e1',
  notCalculableColor: '#94a3b8',
};

const DOC_BASE = 'https://sistemas.vitoria.es.gov.br/docOficial/operacoes/exibirDocumento.cfm?cod=';

/**
 * As 28 siglas reais identificadas na camada oficial HubGeoweb/58 (PDU 2018).
 * O serviço REST NÃO disponibiliza atributos numéricos de CA, TO, TP ou gabarito.
 * Portanto, TODOS os índices iniciam explicitamente como `null` (pendentes de
 * importação CSV/JSON de tabela oficial validada ou preenchimento em modo simulação).
 */
export const VITORIA_PDU_2018_PENDING_ZONES: UrbanZoneParameter[] = [
  {sigla: 'VETO', nome: 'VETO', zeiu: null, cod: null},
  {sigla: 'ZAR 1', nome: 'ZONA DE VIA ARTERIAL 1', zeiu: null, cod: '14658'},
  {sigla: 'ZAR 2', nome: 'ZONA DE VIA ARTERIAL 2', zeiu: null, cod: '14659'},
  {sigla: 'ZEIS 1', nome: 'ZONA ESPECIAL DE INTERESSE SOCIAL 1', zeiu: null, cod: '14660'},
  {sigla: 'ZEIS 2', nome: 'ZONA ESPECIAL DE INTERESSE SOCIAL 2', zeiu: null, cod: '14661'},
  {sigla: 'ZI', nome: 'ZONA INDUSTRIAL', zeiu: null, cod: '14662'},
  {sigla: 'ZOC 1', nome: 'ZONA DE OCUPACAO CONTROLADA 1', zeiu: 'ZEIU 2', cod: '14663'},
  {sigla: 'ZOC 2', nome: 'ZONA DE OCUPACAO CONTROLADA 2', zeiu: null, cod: '14664'},
  {sigla: 'ZOC 3', nome: 'ZONA DE OCUPACAO CONTROLADA 3', zeiu: null, cod: '14665'},
  {sigla: 'ZOE 1', nome: 'ZONA DE OCUPACAO ESPECIAL 1', zeiu: null, cod: '14666'},
  {sigla: 'ZOE 2', nome: 'ZONA DE OCUPACAO ESPECIAL 2', zeiu: null, cod: '14667'},
  {sigla: 'ZOE 3', nome: 'ZONA DE OCUPACAO ESPECIAL 3', zeiu: null, cod: '14668'},
  {sigla: 'ZOE 4', nome: 'ZONA DE OCUPACAO ESPECIAL 4', zeiu: 'ZEIU 1', cod: '14669'},
  {sigla: 'ZOE 5', nome: 'ZONA DE OCUPACAO ESPECIAL 5', zeiu: null, cod: '14670'},
  {sigla: 'ZOL 1', nome: 'ZONA DE OCUPACAO LIMITADA 1', zeiu: null, cod: '14671'},
  {sigla: 'ZOL 2', nome: 'ZONA DE OCUPACAO LIMITADA 2', zeiu: null, cod: '14672'},
  {sigla: 'ZOP 1', nome: 'ZONA DE OCUPACAO PREFERENCIAL 1', zeiu: null, cod: '14673'},
  {sigla: 'ZOP 2', nome: 'ZONA DE OCUPACAO PREFERENCIAL 2', zeiu: null, cod: '14674'},
  {sigla: 'ZOP 3', nome: 'ZONA DE OCUPACAO PREFERENCIAL 3', zeiu: null, cod: '14675'},
  {sigla: 'ZOP 4', nome: 'ZONA DE OCUPACAO PREFERENCIAL 4', zeiu: null, cod: '14676'},
  {sigla: 'ZOP 5', nome: 'ZONA DE OCUPACAO PREFERENCIAL 5', zeiu: 'ZEIU 1', cod: '14677'},
  {sigla: 'ZOR 1', nome: 'ZONA DE OCUPACAO RESTRITA 1', zeiu: null, cod: '14678'},
  {sigla: 'ZOR 2', nome: 'ZONA DE OCUPACAO RESTRITA 2', zeiu: null, cod: '14679'},
  {sigla: 'ZOR 3', nome: 'ZONA DE OCUPACAO RESTRITA 3', zeiu: null, cod: '14680'},
  {sigla: 'ZPA 1', nome: 'ZONA DE PROTECAO AMBIENTAL 1', zeiu: null, cod: '15065'},
  {sigla: 'ZPA 2', nome: 'ZONA DE PROTECAO AMBIENTAL 2', zeiu: null, cod: '15065'},
  {sigla: 'ZPA 3', nome: 'ZONA DE PROTECAO AMBIENTAL 3', zeiu: 'ZEIU 2', cod: '15065'},
  {sigla: 'ZPT', nome: 'ZONA DO PARQUE TECNOLOGICO', zeiu: null, cod: '14681'},
].map((z) => ({
  zoneCode: z.sigla,
  zoneName: z.nome,
  zeiu: z.zeiu,
  caBasico: null,
  caMaximo: null,
  taxaOcupacao: null,
  taxaPermeabilidade: null,
  gabaritoMax: null,
  recuos: null,
  restrictions: z.zeiu ? `Sujeita às diretrizes especiais de ${z.zeiu}.` : null,
  sourceLaw: 'PDU 2018 — HubGeoweb ID 58 (índices pendentes)',
  officialTableUrl: z.cod ? `${DOC_BASE}${z.cod}` : null,
  effectiveDate: null,
  version: '2018-rest-pending',
  validationStatus: 'pending-official-params' as const,
}));

export function createInitialNormativeParameterTable(): UrbanParameterTable {
  return {
    mode: 'normative',
    label: 'PDU Vitória 2018 (Parâmetros oficiais pendentes)',
    version: 'pdu-2018-pending',
    sourceDescription:
      'Esquema extraído diretamente de HubGeoweb/MapServer/58. Os coeficientes numéricos (CA básico, CA máximo, TO, TP, gabarito) não constam no REST e devem ser importados via CSV/JSON oficial validado.',
    loadedAt: new Date().toISOString(),
    zones: VITORIA_PDU_2018_PENDING_ZONES.map((z) => ({...z})),
  };
}

export function createInitialSimulationParameterTable(
  base?: UrbanParameterTable,
): UrbanParameterTable {
  const source = base ?? createInitialNormativeParameterTable();
  return {
    mode: 'simulation',
    label: 'Simulação hipotética (usuário)',
    version: 'sim-v1',
    sourceDescription:
      'Tabela editável de simulação. Valores definidos pelo usuário são estritamente hipotéticos e não alteram a tabela normativa oficial.',
    loadedAt: new Date().toISOString(),
    zones: source.zones.map((z) => ({
      ...z,
      validationStatus:
        z.caBasico !== null || z.caMaximo !== null
          ? 'simulation-hypothetical'
          : 'pending-official-params',
    })),
  };
}
