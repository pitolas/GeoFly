import * as turf from '@turf/turf';
import JSZip from 'jszip';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  MultiPolygon,
  Polygon,
} from 'geojson';
import {VITORIA_OFFICIAL_SERVICES} from '../constants/basemaps';
import type {
  CensusTractFeature,
  DiscoveredArcGisService,
  GeoLayer,
  IbgeMunicipalBenchmark,
  IbgeTractDatasetMetadata,
  NeighborhoodFeature,
} from '../types/geoarch';
import {validateAndNormalizeToWgs84} from '../utils/crs';
import {
  classifyArcGisError,
  discoverArcGisService,
  isAbortError,
  queryArcGisLayerWithPagination,
} from './vitoriaArcgis';

export const VITORIA_IBGE_MUNICIPALITY_CODE = '3205309';

export const IBGE_CENSO_2022_ENDPOINTS = {
  agregados4714Vitoria:
    'https://servicodados.ibge.gov.br/api/v3/agregados/4714/periodos/2022/variaveis/93|6318|614?localidades=N6[3205309]',
  agregados4712Vitoria:
    'https://servicodados.ibge.gov.br/api/v3/agregados/4712/periodos/2022/variaveis/381|5930?localidades=N6[3205309]',
  malhaMunicipioVitoria:
    'https://servicodados.ibge.gov.br/api/v3/malhas/municipios/3205309?formato=application/vnd.geo+json',
  preprocessedVitoriaSetoresGeoJson: '/data/ibge_censo2022_vitoria_setores.geojson',
  preprocessedVitoriaSetoresMetadata: '/data/ibge_censo2022_vitoria_metadata.json',
  ibgeFtpAgregadosBasicoZip:
    'https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/Agregados_por_Setor_csv/Agregados_por_setores_basico_BR_20260520.zip',
  ibgeFtpMalhaEsGpkg:
    'https://ftp.ibge.gov.br/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/malha_com_atributos/setores/gpkg/UF/ES/ES_setores_CD2022.gpkg',
  portalMalhasSetoresUrl:
    'https://www.ibge.gov.br/geociencias/organizacao-do-territorio/estrutura-territorial/26565-malhas-de-setores-censitarios-divisoes-intramunicipais.html',
  portalAgregadosSetoresUrl:
    'https://www.ibge.gov.br/estatisticas/sociais/trabalho/22827-censo-demografico-2022.html',
};

export interface ParsedIbgeAggregateRow {
  tractId: string;
  municipalityCode: string | null;
  population2022: number | null;
  households2022: number | null;
  occupiedHouseholds2022: number | null;
  raw: Record<string, string>;
}

export interface ParsedIbgeCsvResult {
  rows: ParsedIbgeAggregateRow[];
  byTractId: Map<string, ParsedIbgeAggregateRow>;
  detectedColumns: {
    tractIdCol: string | null;
    municipalityCol: string | null;
    populationCol: string | null;
    householdsCol: string | null;
    occupiedHouseholdsCol: string | null;
  };
  suppressedCellsCount: number;
  skippedRowsCount: number;
  sourceName: string;
  warnings: string[];
}

export function normalizeTextKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

/**
 * Normaliza código de setor censitário preservando zeros à esquerda.
 * Aceita códigos de 15 dígitos (Censo 2010/2022 sem dígito extra) ou 16 dígitos (Censo 2022 com sufixo),
 * removendo eventuais sufixos decimais `.0` gerados por planilhas ou letras finais como `P`.
 */
export function normalizeTractGeocode(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  let s = String(raw).trim();
  if (!s) return '';
  s = s.replace(/\.0+$/, '');
  // Remove letra final eventual em algumas tabelas (ex: 320530905000001P -> 320530905000001)
  if (/^\d{15,16}[A-Za-z]$/.test(s)) {
    s = s.slice(0, -1);
  }
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 13) return digits;
  return s;
}

/**
 * Converte valor numérico censitário tratando sigilo estatístico IBGE (`X`, `..`, `...`, `-`)
 * estritamente como null (nunca como zero!).
 */
export function parseCensusNumericValue(raw: unknown): {
  value: number | null;
  suppressed: boolean;
} {
  if (raw === undefined || raw === null) return {value: null, suppressed: false};
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0
      ? {value: raw, suppressed: false}
      : {value: null, suppressed: false};
  }
  const s = String(raw).trim();
  if (!s) return {value: null, suppressed: false};
  if (s === 'X' || s === 'x' || s === '..' || s === '...' || s === '-') {
    return {value: null, suppressed: true};
  }
  // Normaliza formato PT-BR ("1.234,5" ou "1234")
  let normalized = s.replace(/\s+/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+,\d+$/.test(normalized)) {
    normalized = normalized.replace(',', '.');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return {value: null, suppressed: false};
  return {value: num, suppressed: false};
}

function readCaseInsensitiveProp(
  props: Record<string, unknown>,
  candidates: string[],
): unknown {
  for (const c of candidates) {
    if (props[c] !== undefined && props[c] !== null && String(props[c]).trim() !== '') {
      return props[c];
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(props)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const c of candidates) {
    const val = lowerMap.get(c.toLowerCase());
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return undefined;
}

function safeBbox(geom: Feature<Geometry>): [number, number, number, number] | null {
  try {
    const b = turf.bbox(geom);
    if (b.length === 4 && b.every(Number.isFinite)) {
      return [b[0], b[1], b[2], b[3]];
    }
    return null;
  } catch {
    return null;
  }
}

function safeAreaM2(geom: Feature<Polygon | MultiPolygon>): number {
  try {
    const a = turf.area(geom);
    return Number.isFinite(a) && a > 0 ? a : 0;
  } catch {
    return 0;
  }
}

/**
 * Converte uma FeatureCollection poligonal de bairros oficiais da PMV em `NeighborhoodFeature[]`,
 * inspecionando dinamicamente campos reais (`nome`, `bairro`, `OBJECTID`, `codigo`, etc.).
 */
export function buildNeighborhoodFeaturesFromGeoJson(
  fc: FeatureCollection<Geometry>,
  options: {
    sourceName: string;
    serviceId?: string;
    layerId?: number;
    meshVersionOrYear?: string | null;
    declaredWkid?: number | null;
    officialPopulationByName?: Map<string, number>;
    officialHouseholdsByName?: Map<string, number>;
    officialPopulationSourceLabel?: string | null;
  },
): {
  neighborhoods: NeighborhoodFeature[];
  discardedNonPolygons: number;
} {
  const normalizedWgs = validateAndNormalizeToWgs84(fc, options.declaredWkid);
  const neighborhoods: NeighborhoodFeature[] = [];
  let discardedNonPolygons = normalizedWgs.discardedInvalidCount;

  const seenIds = new Set<string>();

  for (let i = 0; i < normalizedWgs.data.features.length; i += 1) {
    const f = normalizedWgs.data.features[i];
    if (
      !f.geometry ||
      (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')
    ) {
      discardedNonPolygons += 1;
      continue;
    }
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const rawName = readCaseInsensitiveProp(props, [
      'nome',
      'bairro',
      'nm_bairro',
      'nome_bairro',
      'no_bairro',
      'label',
      'name',
      'descricao',
    ]);
    const rawCode = readCaseInsensitiveProp(props, [
      'cd_bairro',
      'cod_bairro',
      'codBairro',
      'codigo',
      'cod',
      'id_bairro',
      'OBJECTID',
      'objectid',
      'FID',
    ]);

    const name = rawName ? String(rawName).trim() : `Bairro ${i + 1}`;
    const officialCode = rawCode !== undefined ? String(rawCode).trim() : null;
    let idCandidate = officialCode ? `bairro-${officialCode}` : `bairro-${normalizeTextKey(name)}`;
    if (seenIds.has(idCandidate)) {
      idCandidate = `${idCandidate}-${i + 1}`;
    }
    seenIds.add(idCandidate);

    const polyFeature = f as Feature<Polygon | MultiPolygon>;
    const areaM2 = safeAreaM2(polyFeature);
    if (areaM2 <= 1) {
      discardedNonPolygons += 1;
      continue;
    }

    const popDirect = parseCensusNumericValue(
      readCaseInsensitiveProp(props, ['pop_2022', 'populacao_2022', 'populacao', 'pop', 'total_pop']),
    );
    const domDirect = parseCensusNumericValue(
      readCaseInsensitiveProp(props, ['totalDomicilios', 'domicilios_2022', 'domicilios']),
    );
    const normName = normalizeTextKey(name);
    const officialPmvPopulation2022 =
      popDirect.value ?? options.officialPopulationByName?.get(normName) ?? null;
    const officialPmvHouseholds2022 =
      domDirect.value ?? options.officialHouseholdsByName?.get(normName) ?? null;

    neighborhoods.push({
      neighborhoodId: idCandidate,
      name,
      normalizedName: normName,
      officialCode,
      areaM2,
      areaHa: areaM2 / 10_000,
      areaKm2: areaM2 / 1_000_000,
      sourceName: options.sourceName,
      serviceId: options.serviceId,
      layerId: options.layerId,
      meshVersionOrYear: options.meshVersionOrYear ?? null,
      officialPmvPopulation2022,
      officialPmvHouseholds2022,
      officialPmvPopulationSource:
        officialPmvPopulation2022 !== null
          ? (options.officialPopulationSourceLabel ??
            (popDirect.value !== null ? options.sourceName : 'Camada complementar PMV'))
          : null,
      geometry: polyFeature,
      bbox: safeBbox(polyFeature),
      rawProperties: {...props},
    });
  }

  neighborhoods.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return {neighborhoods, discardedNonPolygons};
}

/**
 * Converte uma camada já carregada do GeoVix (ex.: `mun-bairros` ou arquivo oficial PMV) em bairros estruturados.
 */
export function extractNeighborhoodsFromLayer(layer: GeoLayer): NeighborhoodFeature[] {
  return buildNeighborhoodFeaturesFromGeoJson(layer.data, {
    sourceName: `${layer.name} (${layer.metadata.sourceName})`,
    serviceId: layer.metadata.serviceId,
    layerId: layer.metadata.arcgisLayerId,
    meshVersionOrYear: layer.metadata.serviceDescription ?? null,
  }).neighborhoods;
}

/**
 * Consulta dinamicamente a camada oficial de Bairros da Prefeitura de Vitória (ArcGIS REST),
 * preservando a identificação real dos campos e metadados do serviço.
 * Opcionalmente consulta também a camada de População por Bairro 2022 (PMV - HubGeoweb ID 44) como referência comparativa.
 */
export async function fetchOfficialVitoriaNeighborhoods(options?: {
  dadosAbertosUrl?: string;
  hubGeowebUrl?: string;
  discoveredServices?: Record<'DadosAbertos' | 'HubGeoweb', DiscoveredArcGisService>;
  signal?: AbortSignal;
}): Promise<{
  neighborhoods: NeighborhoodFeature[];
  featureCollection: FeatureCollection<Geometry>;
  sourceLabel: string;
  serviceId: string;
  layerId: number;
  serviceDescription: string | null;
  pmvPopulationLayerCount: number;
  warnings: string[];
}> {
  const warnings: string[] = [];
  const daUrl = options?.dadosAbertosUrl || VITORIA_OFFICIAL_SERVICES.DadosAbertos.url;
  const hubUrl = options?.hubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;

  let daService = options?.discoveredServices?.DadosAbertos;
  if (!daService || daService.layers.length === 0) {
    daService = await discoverArcGisService(
      'DadosAbertos',
      daUrl,
      VITORIA_OFFICIAL_SERVICES.DadosAbertos.name,
      options?.signal,
    );
  }

  // Descobre dinamicamente a camada oficial de Bairros (preferência: DadosAbertos layer "Bairros" / ID 5)
  const bairroCandidate =
    daService.layers.find((l) => /^bairros?$/i.test(l.name.trim())) ??
    daService.layers.find(
      (l) =>
        /bairro/i.test(l.name) &&
        !/popula|lote|quadra|regiao/i.test(l.name) &&
        l.geometryType.toLowerCase().includes('polygon'),
    ) ??
    daService.layers.find((l) => l.layerId === 5);

  let targetServiceId: 'DadosAbertos' | 'HubGeoweb' = 'DadosAbertos';
  let targetServiceUrl = daUrl;
  let targetLayerId = bairroCandidate?.layerId ?? 5;

  if (!bairroCandidate && daService.status === 'error') {
    // Tenta HubGeoweb ID 32 (Limites dos Bairros — Lei 8611/13) antes de falhar
    let hubService = options?.discoveredServices?.HubGeoweb;
    if (!hubService || hubService.layers.length === 0) {
      hubService = await discoverArcGisService(
        'HubGeoweb',
        hubUrl,
        VITORIA_OFFICIAL_SERVICES.HubGeoweb.name,
        options?.signal,
      );
    }
    const hubBairro =
      hubService.layers.find(
        (l) => /bairro/i.test(l.name) && l.geometryType.toLowerCase().includes('polygon'),
      ) ?? hubService.layers.find((l) => l.layerId === 32);

    if (hubBairro) {
      targetServiceId = 'HubGeoweb';
      targetServiceUrl = hubUrl;
      targetLayerId = hubBairro.layerId;
    }
  }

  const vitoriaMunicipalBbox: [number, number, number, number] = [-40.42, -20.38, -40.22, -20.22];

  let res;
  try {
    res = await queryArcGisLayerWithPagination({
      serviceId: targetServiceId,
      serviceUrl: targetServiceUrl,
      layerId: targetLayerId,
      bbox: vitoriaMunicipalBbox,
      signal: options?.signal,
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    const classified = classifyArcGisError(err, targetServiceUrl);
    throw new Error(classified.message);
  }

  // Opcional: consulta HubGeoweb ID 44 ("População por Bairro 2022 (PMV)") para comparação oficial sem misturar no cálculo dos setores
  const officialPopByName = new Map<string, number>();
  const officialHouseholdsByName = new Map<string, number>();
  let pmvPopulationLayerCount = 0;
  try {
    const popRes = await queryArcGisLayerWithPagination({
      serviceId: 'HubGeoweb',
      serviceUrl: hubUrl,
      layerId: 44,
      bbox: vitoriaMunicipalBbox,
      signal: options?.signal,
    });
    for (const f of popRes.data.features) {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const bName = readCaseInsensitiveProp(p, ['nome', 'bairro', 'nm_bairro', 'nome_bairro']);
      const popVal = parseCensusNumericValue(
        readCaseInsensitiveProp(p, [
          'pop_2022',
          'populacao_2022',
          'populacao',
          'pop2022',
          'total',
          'habitantes',
        ]),
      );
      const domVal = parseCensusNumericValue(
        readCaseInsensitiveProp(p, ['totalDomicilios', 'domicilios_2022', 'domicilios']),
      );
      if (bName) {
        const key = normalizeTextKey(String(bName));
        if (popVal.value !== null) {
          officialPopByName.set(key, popVal.value);
          pmvPopulationLayerCount += 1;
        }
        if (domVal.value !== null) {
          officialHouseholdsByName.set(key, domVal.value);
        }
      }
    }
  } catch {
    warnings.push(
      'Camada complementar de referência PMV (HubGeoweb ID 44 — População por Bairro 2022) não pôde ser consultada; indicadores seguirão com base direta no Censo IBGE 2022.',
    );
  }

  const sourceLabel = `Prefeitura de Vitória (${targetServiceId} · ID ${targetLayerId}: ${res.layerMeta.name})`;
  const meshVersionOrYear =
    res.layerMeta.copyrightText || res.layerMeta.description || 'Malha oficial PMV vigente';

  const built = buildNeighborhoodFeaturesFromGeoJson(res.data, {
    sourceName: sourceLabel,
    serviceId: targetServiceId,
    layerId: targetLayerId,
    meshVersionOrYear,
    declaredWkid: res.layerMeta.spatialReferenceWkid,
    officialPopulationByName: officialPopByName,
    officialHouseholdsByName,
    officialPopulationSourceLabel:
      pmvPopulationLayerCount > 0
        ? 'PMV HubGeoweb ID 44 (campos: populacao, totalDomicilios · Censo 2022)'
        : null,
  });

  if (built.discardedNonPolygons > 0) {
    warnings.push(
      `${built.discardedNonPolygons} registro(s) sem polígono válido na malha de bairros foram ignorados.`,
    );
  }

  return {
    neighborhoods: built.neighborhoods,
    featureCollection: res.data,
    sourceLabel,
    serviceId: targetServiceId,
    layerId: targetLayerId,
    serviceDescription: res.layerMeta.description || null,
    pmvPopulationLayerCount,
    warnings,
  };
}

/**
 * Consulta os totais municipais oficiais de Vitória (ES — código IBGE 3205309)
 * na API v3 de Dados Agregados do IBGE (Tabelas 4714 e 4712 — Censo 2022).
 */
export async function fetchIbgeMunicipalBenchmark2022(
  signal?: AbortSignal,
): Promise<IbgeMunicipalBenchmark> {
  let residentPopulation: number | null = null;
  let officialAreaKm2: number | null = null;
  let officialDensityHabKm2: number | null = null;
  let occupiedHouseholds: number | null = null;
  let averageResidentsPerHousehold: number | null = null;

  const errors: string[] = [];

  const readAgregadoVal = (payload: unknown, varId: string): number | null => {
    if (!Array.isArray(payload)) return null;
    for (const item of payload) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as {
        id?: string | number;
        resultados?: Array<{
          series?: Array<{
            localidade?: {id?: string};
            serie?: Record<string, string>;
          }>;
        }>;
      };
      if (String(obj.id) !== varId) continue;
      const serie = obj.resultados?.[0]?.series?.[0]?.serie;
      if (serie && serie['2022'] !== undefined) {
        const parsed = parseCensusNumericValue(serie['2022']);
        if (parsed.value !== null) return parsed.value;
      }
    }
    return null;
  };

  try {
    const res4714 = await fetch(IBGE_CENSO_2022_ENDPOINTS.agregados4714Vitoria, {signal});
    if (!res4714.ok) {
      errors.push(`Tabela 4714 HTTP ${res4714.status}`);
    } else {
      const json4714 = await res4714.json();
      residentPopulation = readAgregadoVal(json4714, '93');
      officialAreaKm2 = readAgregadoVal(json4714, '6318');
      officialDensityHabKm2 = readAgregadoVal(json4714, '614');
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    errors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    const res4712 = await fetch(IBGE_CENSO_2022_ENDPOINTS.agregados4712Vitoria, {signal});
    if (!res4712.ok) {
      errors.push(`Tabela 4712 HTTP ${res4712.status}`);
    } else {
      const json4712 = await res4712.json();
      occupiedHouseholds = readAgregadoVal(json4712, '381');
      averageResidentsPerHousehold = readAgregadoVal(json4712, '5930');
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    errors.push(err instanceof Error ? err.message : String(err));
  }

  if (residentPopulation === null && occupiedHouseholds === null) {
    throw new Error(
      `Não foi possível obter os totais oficiais do Censo 2022 na API de Agregados do IBGE (${errors.join('; ') || 'sem resposta'}).`,
    );
  }

  return {
    municipalityCode: '3205309',
    municipalityName: 'Vitória',
    referenceYear: 2022,
    residentPopulation,
    occupiedHouseholds,
    averageResidentsPerHousehold,
    officialAreaKm2,
    officialDensityHabKm2,
    fetchedAt: new Date().toISOString(),
    sourceUrls: [
      IBGE_CENSO_2022_ENDPOINTS.agregados4714Vitoria,
      IBGE_CENSO_2022_ENDPOINTS.agregados4712Vitoria,
    ],
    tableReferences: [
      'IBGE SIDRA / Agregados v3 — Tabela 4714 (População residente, área e densidade — Censo 2022)',
      'IBGE SIDRA / Agregados v3 — Tabela 4712 (Domicílios particulares permanentes ocupados — Censo 2022)',
    ],
    note:
      'Referência municipal oficial obtida via API IBGE (nível N6 Município 3205309). A API pública REST de Agregados e Malhas do IBGE não disponibiliza geometria e microdados no nível de setor censitário (N15/N16); para setores individuais, utilize a importação dos arquivos oficiais do IBGE (GeoJSON + CSV Agregados por Setores).',
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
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
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function detectCsvDelimiter(headerLine: string): string {
  const semi = (headerLine.match(/;/g) ?? []).length;
  const comma = (headerLine.match(/,/g) ?? []).length;
  const tab = (headerLine.match(/\t/g) ?? []).length;
  if (tab >= semi && tab >= comma && tab > 0) return '\t';
  if (semi >= comma) return ';';
  return ',';
}

function findCsvHeaderColumn(
  headers: string[],
  exactPatterns: RegExp[],
  fallbackPatterns: RegExp[] = [],
): string | null {
  for (const pat of exactPatterns) {
    const hit = headers.find((h) => pat.test(h.trim()));
    if (hit) return hit;
  }
  for (const pat of fallbackPatterns) {
    const hit = headers.find((h) => pat.test(h.trim()));
    if (hit) return hit;
  }
  return null;
}

/**
 * Faz parsing rigoroso dos arquivos CSV oficiais do IBGE ("Agregados por Setores Censitários — Censo 2022"),
 * preservando zeros à esquerda em `CD_SETOR`, detectando delimitador (`;` ou `,`) e tratando sigilo (`X`, `..`) como null.
 */
export function parseIbgeCensusTractsCsvText(
  rawText: string,
  sourceName = 'CSV IBGE Censo 2022',
  options?: {filterMunicipalityCode?: string | null},
): ParsedIbgeCsvResult {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('O arquivo tabular não possui cabeçalho e linhas de dados suficientes.');
  }

  const delimiter = detectCsvDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map((h) => h.trim().replace(/^"|"$/g, ''));

  const tractIdCol = findCsvHeaderColumn(
    headers,
    [/^cd_setor$/i, /^geocodigo$/i, /^cd_geocodi$/i, /^cod_setor$/i, /^id_setor$/i],
    [/setor/i, /geocod/i],
  );

  if (!tractIdCol) {
    throw new Error(
      'Coluna de geocódigo do setor censitário (ex.: CD_SETOR, CD_GEOCODI ou GEOCODIGO) não encontrada no CSV.',
    );
  }

  const municipalityCol = findCsvHeaderColumn(headers, [/^cd_mun$/i, /^cod_mun$/i, /^cd_geocmu$/i]);

  // No Censo 2022 IBGE Agregados por Setores Censitários:
  // v0001 = Total de pessoas; v0002 = Total de domicílios; v0007 = Domicílios particulares ocupados
  const populationCol = findCsvHeaderColumn(
    headers,
    [/^v0001$/i, /^pop_?2022$/i, /^populacao$/i, /^total_pessoas$/i, /^pessoas$/i],
    [/^v0*1$/i, /^pop/i],
  );

  const householdsCol = findCsvHeaderColumn(
    headers,
    [/^v0002$/i, /^domicilios_?2022$/i, /^total_domicilios$/i, /^domicilios$/i],
    [/^v0*2$/i, /domic/i],
  );

  const occupiedHouseholdsCol = findCsvHeaderColumn(
    headers,
    [/^v0007$/i, /^domicilios_ocupados$/i, /^dom_ocup$/i],
    [/^v0*7$/i],
  );

  const warnings: string[] = [];
  if (!populationCol) {
    warnings.push(
      'Coluna padrão de população (ex.: v0001 / populacao) não detectada automaticamente no arquivo tabular.',
    );
  }
  if (!householdsCol) {
    warnings.push(
      'Coluna padrão de domicílios (ex.: v0002 / domicilios) não detectada; será mantido como indisponível.',
    );
  }

  const idxTract = headers.indexOf(tractIdCol);
  const idxMun = municipalityCol ? headers.indexOf(municipalityCol) : -1;
  const idxPop = populationCol ? headers.indexOf(populationCol) : -1;
  const idxDom = householdsCol ? headers.indexOf(householdsCol) : -1;
  const idxDomOcc = occupiedHouseholdsCol ? headers.indexOf(occupiedHouseholdsCol) : -1;

  const rows: ParsedIbgeAggregateRow[] = [];
  const byTractId = new Map<string, ParsedIbgeAggregateRow>();
  let suppressedCellsCount = 0;
  let skippedRowsCount = 0;
  const filterMun = options?.filterMunicipalityCode?.trim() || null;

  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i], delimiter);
    const tractId = normalizeTractGeocode(cols[idxTract]);
    if (!tractId) {
      skippedRowsCount += 1;
      continue;
    }

    const munRaw = idxMun >= 0 ? String(cols[idxMun] ?? '').trim().replace(/\.0+$/, '') : '';
    const inferredMun = munRaw || (tractId.length >= 7 ? tractId.slice(0, 7) : null);

    if (filterMun && inferredMun && inferredMun !== filterMun) {
      continue;
    }

    const popParsed = idxPop >= 0 ? parseCensusNumericValue(cols[idxPop]) : {value: null, suppressed: false};
    const domParsed = idxDom >= 0 ? parseCensusNumericValue(cols[idxDom]) : {value: null, suppressed: false};
    const occParsed =
      idxDomOcc >= 0 ? parseCensusNumericValue(cols[idxDomOcc]) : {value: null, suppressed: false};

    if (popParsed.suppressed) suppressedCellsCount += 1;
    if (domParsed.suppressed) suppressedCellsCount += 1;

    const rawObj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      if (cols[c] !== undefined) rawObj[headers[c]] = cols[c].trim();
    }

    const entry: ParsedIbgeAggregateRow = {
      tractId,
      municipalityCode: inferredMun,
      population2022: popParsed.value,
      households2022: domParsed.value ?? occParsed.value,
      occupiedHouseholds2022: occParsed.value,
      raw: rawObj,
    };
    rows.push(entry);
    byTractId.set(tractId, entry);
  }

  return {
    rows,
    byTractId,
    detectedColumns: {
      tractIdCol,
      municipalityCol,
      populationCol,
      householdsCol,
      occupiedHouseholdsCol,
    },
    suppressedCellsCount,
    skippedRowsCount,
    sourceName,
    warnings,
  };
}

function decodeCsvBytesSmart(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', {fatal: false}).decode(bytes);
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('iso-8859-1').decode(bytes);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

/**
 * Lê arquivo tabular oficial do IBGE (.csv, .txt ou .zip contendo .csv),
 * detectando automaticamente codificação UTF-8 ou ISO-8859-1 / Windows-1252.
 */
export async function importIbgeTabularFile(
  file: File,
  options?: {filterMunicipalityCode?: string | null},
): Promise<ParsedIbgeCsvResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.zip')) {
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const csvEntry = Object.values(zip.files).find(
      (entry) => !entry.dir && /\.(csv|txt)$/i.test(entry.name),
    );
    if (!csvEntry) {
      throw new Error('Nenhum arquivo .csv ou .txt encontrado dentro do pacote ZIP.');
    }
    const bytes = await csvEntry.async('uint8array');
    const text = decodeCsvBytesSmart(bytes);
    return parseIbgeCensusTractsCsvText(text, `${file.name} (${csvEntry.name})`, options);
  }

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const text = decodeCsvBytesSmart(buf);
    return parseIbgeCensusTractsCsvText(text, file.name, options);
  }

  throw new Error(
    'Formato tabular não suportado. Utilize arquivos CSV (.csv, .txt) ou ZIP contendo CSV oficial do IBGE.',
  );
}

/**
 * Lê arquivo geoespacial de setores censitários (.geojson, .json ou .zip contendo .geojson/.json).
 * Orienta claramente caso o usuário tente enviar .gpkg ou .shp binário diretamente.
 */
export async function importCensusTractsGeometryFile(file: File): Promise<{
  data: FeatureCollection<Geometry>;
  sourceName: string;
  warnings: string[];
}> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.gpkg') || lower.endsWith('.shp')) {
    throw new Error(
      'Arquivos binários GPKG (.gpkg) e Shapefile (.shp) não possuem decodificador nativo no navegador sem GDAL. Converta a malha oficial do IBGE para GeoJSON (EPSG:4326 ou EPSG:31984) usando QGIS ou `ogr2ogr -f GeoJSON` e importe o .geojson resultante (compactado em .zip ou direto).',
    );
  }

  const warnings: string[] = [];
  let text = '';
  let sourceName = file.name;

  if (lower.endsWith('.zip')) {
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const geoEntry = Object.values(zip.files).find(
      (entry) => !entry.dir && /\.(geojson|json)$/i.test(entry.name),
    );
    if (!geoEntry) {
      const hasShpOrGpkg = Object.values(zip.files).some(
        (entry) => !entry.dir && /\.(shp|gpkg)$/i.test(entry.name),
      );
      if (hasShpOrGpkg) {
        throw new Error(
          'O pacote ZIP contém Shapefile/GeoPackage binário. Converta primeiro para GeoJSON no QGIS ou via GDAL (`ogr2ogr`) antes de importar no navegador.',
        );
      }
      throw new Error('Nenhum arquivo .geojson ou .json encontrado dentro do pacote ZIP.');
    }
    text = await geoEntry.async('text');
    sourceName = `${file.name} (${geoEntry.name})`;
  } else if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    text = await file.text();
  } else {
    throw new Error('Utilize arquivo GeoJSON (.geojson, .json) ou ZIP contendo GeoJSON.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Não foi possível interpretar o GeoJSON dos setores censitários.');
  }

  const obj = parsed as {type?: string; features?: Feature<Geometry>[]};
  if (obj?.type !== 'FeatureCollection' || !Array.isArray(obj.features)) {
    throw new Error('O arquivo deve ser um GeoJSON FeatureCollection válido.');
  }

  return {
    data: {type: 'FeatureCollection', features: obj.features},
    sourceName,
    warnings,
  };
}

/**
 * Converte FeatureCollection de setores censitários + tabela opcional de agregados IBGE em `CensusTractFeature[]`,
 * realizando o join por geocódigo oficial (`CD_SETOR`) e mantendo transparência sobre dados ausentes ou sigilosos.
 */
export function buildCensusTractsFromGeoJson(
  fc: FeatureCollection<Geometry>,
  options: {
    sourceName: string;
    tabularJoin?: ParsedIbgeCsvResult | null;
    filterMunicipalityCode?: string | null;
    declaredWkid?: number | null;
  },
): {
  tracts: CensusTractFeature[];
  matchedTabularCount: number;
  unmatchedGeometryCount: number;
  filteredOutOtherMunicipalities: number;
  warnings: string[];
} {
  const warnings: string[] = [];
  const norm = validateAndNormalizeToWgs84(fc, options.declaredWkid);
  if (norm.reprojected) {
    warnings.push(
      `Malha de setores reprojetada automaticamente de ${norm.detectedSourceCrs} para WGS84 (EPSG:4326).`,
    );
  }
  if (norm.discardedInvalidCount > 0) {
    warnings.push(`${norm.discardedInvalidCount} setor(es) com geometria inválida foram descartados.`);
  }

  const filterMun = options.filterMunicipalityCode?.trim() || null;
  const groupedByTractId = new Map<
    string,
    {
      tract: CensusTractFeature;
      polygonRings: Polygon['coordinates'][];
      matchedTabular: boolean;
      unmatchedTabular: boolean;
      partCount: number;
    }
  >();
  let matchedTabularCount = 0;
  let unmatchedGeometryCount = 0;
  let filteredOutOtherMunicipalities = 0;
  let dissolvedMultipartCount = 0;

  for (let i = 0; i < norm.data.features.length; i += 1) {
    const f = norm.data.features[i];
    if (
      !f.geometry ||
      (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')
    ) {
      continue;
    }

    const props = (f.properties ?? {}) as Record<string, unknown>;
    const rawTractId = readCaseInsensitiveProp(props, [
      'CD_SETOR',
      'cd_setor',
      'codIBGE',
      'cod_ibge',
      'CD_GEOCODI',
      'cd_geocodi',
      'GEOCODIGO',
      'geocodigo',
      'COD_SETOR',
      'id_setor',
      'setor',
    ]);
    const tractId = normalizeTractGeocode(rawTractId) || `setor-${i + 1}`;

    const rawMun = readCaseInsensitiveProp(props, [
      'CD_MUN',
      'cd_mun',
      'CD_GEOCMU',
      'cd_geocmu',
      'COD_MUN',
      'municipio_cod',
    ]);
    const munCode =
      (rawMun ? String(rawMun).trim().replace(/\.0+$/, '') : '') ||
      (tractId.length >= 7 && /^\d+/.test(tractId) ? tractId.slice(0, 7) : '');

    if (filterMun && munCode && munCode !== filterMun) {
      filteredOutOtherMunicipalities += 1;
      continue;
    }

    const polyGeom = f as Feature<Polygon | MultiPolygon>;
    const partAreaM2 = safeAreaM2(polyGeom);
    if (partAreaM2 <= 1) continue;

    const incomingRings: Polygon['coordinates'][] =
      polyGeom.geometry.type === 'Polygon'
        ? [polyGeom.geometry.coordinates]
        : polyGeom.geometry.coordinates;

    const existingGroup = groupedByTractId.get(tractId);
    if (existingGroup) {
      // Dissolve partes duplicadas com o mesmo CD_SETOR em MultiPolygon único sem duplicar população!
      existingGroup.polygonRings.push(...incomingRings);
      existingGroup.partCount += 1;
      if (existingGroup.partCount === 2) dissolvedMultipartCount += 1;
      continue;
    }

    const rawMunName = readCaseInsensitiveProp(props, ['NM_MUN', 'nm_mun', 'municipio']);
    const rawDist = readCaseInsensitiveProp(props, ['CD_DIST', 'cd_dist']);
    const rawSubdist = readCaseInsensitiveProp(props, ['CD_SUBDIST', 'cd_subdist']);
    const rawSit = readCaseInsensitiveProp(props, ['SITUACAO', 'situacao', 'TIPO', 'CD_SIT']);

    // Join com tabela oficial (se fornecida) ou leitura direta de atributos do GeoJSON
    let joinedRow = options.tabularJoin?.byTractId.get(tractId);
    if (!joinedRow && options.tabularJoin && tractId.length === 16) {
      joinedRow = options.tabularJoin.byTractId.get(tractId.slice(0, 15));
    }
    if (!joinedRow && options.tabularJoin && tractId.length === 15) {
      for (const candidate of options.tabularJoin.rows) {
        if (candidate.tractId.startsWith(tractId)) {
          joinedRow = candidate;
          break;
        }
      }
    }

    const inlinePop = parseCensusNumericValue(
      readCaseInsensitiveProp(props, [
        'v0001',
        'V0001',
        'populacao',
        'POPULACAO',
        'pop_2022',
        'POP2022',
        'pessoas',
        'totalPessoas',
      ]),
    );
    const inlineDom = parseCensusNumericValue(
      readCaseInsensitiveProp(props, [
        'v0002',
        'V0002',
        'domicilios',
        'DOMICILIOS',
        'dom_2022',
        'DOM2022',
      ]),
    );
    const inlineOccDom = parseCensusNumericValue(
      readCaseInsensitiveProp(props, ['v0007', 'V0007', 'dom_ocup', 'domicilios_ocupados']),
    );

    const population2022 = joinedRow ? joinedRow.population2022 : inlinePop.value;
    const households2022 = joinedRow ? joinedRow.households2022 : (inlineDom.value ?? inlineOccDom.value);
    const occupiedHouseholds2022 = joinedRow
      ? joinedRow.occupiedHouseholds2022
      : inlineOccDom.value;

    const matchedTabular = Boolean(options.tabularJoin && joinedRow);
    const unmatchedTabular = Boolean(options.tabularJoin && !joinedRow);
    if (matchedTabular) matchedTabularCount += 1;
    if (unmatchedTabular) unmatchedGeometryCount += 1;

    const statisticalStatus =
      population2022 !== null || households2022 !== null ? 'official' : 'unavailable';

    groupedByTractId.set(tractId, {
      polygonRings: [...incomingRings],
      matchedTabular,
      unmatchedTabular,
      partCount: 1,
      tract: {
        tractId,
        municipalityCode: munCode || filterMun || 'desconhecido',
        municipalityName: rawMunName ? String(rawMunName).trim() : null,
        districtCode: rawDist ? String(rawDist).trim() : null,
        subdistrictCode: rawSubdist ? String(rawSubdist).trim() : null,
        situation: rawSit ? String(rawSit).trim() : null,
        population2022,
        households2022,
        occupiedHouseholds2022,
        areaM2: partAreaM2,
        areaKm2: partAreaM2 / 1_000_000,
        sourceName: options.sourceName,
        referenceYear: 2022,
        geometry: polyGeom,
        bbox: safeBbox(polyGeom),
        rawProperties: {...props, ...(joinedRow?.raw ?? {})},
        statisticalStatus,
      },
    });
  }

  const tracts: CensusTractFeature[] = [];
  for (const grp of groupedByTractId.values()) {
    if (grp.partCount > 1) {
      const mergedFeature: Feature<MultiPolygon> = {
        type: 'Feature',
        properties: grp.tract.rawProperties,
        geometry: {
          type: 'MultiPolygon',
          coordinates: grp.polygonRings,
        },
      };
      const mergedArea = safeAreaM2(mergedFeature);
      tracts.push({
        ...grp.tract,
        areaM2: mergedArea,
        areaKm2: mergedArea / 1_000_000,
        geometry: mergedFeature,
        bbox: safeBbox(mergedFeature),
      });
    } else {
      tracts.push(grp.tract);
    }
  }

  if (dissolvedMultipartCount > 0) {
    warnings.push(
      `${dissolvedMultipartCount} setor(es) censitário(s) fragmentados em múltiplas partes com o mesmo CD_SETOR foram consolidados em MultiPolygon único para evitar dupla contagem populacional.`,
    );
  }
  if (options.tabularJoin && unmatchedGeometryCount > 0) {
    warnings.push(
      `${unmatchedGeometryCount} setor(es) da malha geométrica não encontraram correspondência por CD_SETOR na tabela importada.`,
    );
  }
  if (filteredOutOtherMunicipalities > 0) {
    warnings.push(
      `${filteredOutOtherMunicipalities} setor(es) de outros municípios foram filtrados fora de Vitória (3205309).`,
    );
  }

  return {
    tracts,
    matchedTabularCount,
    unmatchedGeometryCount,
    filteredOutOtherMunicipalities,
    warnings,
  };
}

/**
 * Reaplica uma nova tabela de agregados do Censo 2022 sobre setores censitários já carregados.
 */
export function applyTabularJoinToCensusTracts(
  tracts: CensusTractFeature[],
  tabularJoin: ParsedIbgeCsvResult,
): {
  tracts: CensusTractFeature[];
  matchedCount: number;
  unmatchedCount: number;
} {
  let matchedCount = 0;
  let unmatchedCount = 0;

  const updated = tracts.map((t) => {
    let row = tabularJoin.byTractId.get(t.tractId);
    if (!row && t.tractId.length === 16) {
      row = tabularJoin.byTractId.get(t.tractId.slice(0, 15));
    }
    if (!row) {
      unmatchedCount += 1;
      return t;
    }
    matchedCount += 1;
    return {
      ...t,
      population2022: row.population2022 ?? t.population2022,
      households2022: row.households2022 ?? t.households2022,
      occupiedHouseholds2022: row.occupiedHouseholds2022 ?? t.occupiedHouseholds2022,
      statisticalStatus:
        (row.population2022 ?? t.population2022) !== null ||
        (row.households2022 ?? t.households2022) !== null
          ? ('official' as const)
          : ('unavailable' as const),
      rawProperties: {...t.rawProperties, ...row.raw},
    };
  });

  return {tracts: updated, matchedCount, unmatchedCount};
}

/**
 * Sincronização remota ao vivo diretamente com as fontes oficiais online:
 * 1) Geometrias dos 680 setores censitários de Vitória (PMV HubGeoweb/MapServer/56 — campo codIBGE).
 * 2) Tabela oficial de agregados básicos do IBGE (FTP CORS-enabled: Agregados_por_setores_basico_BR_20260520.zip),
 *    descompactada no navegador e filtrada estritamente para CD_MUN = 3205309.
 */
export async function fetchLiveRemoteVitoriaCensusTracts2022(options?: {
  hubGeowebUrl?: string;
  signal?: AbortSignal;
}): Promise<{
  tracts: CensusTractFeature[];
  metadata: IbgeTractDatasetMetadata;
  tabularJoin: ParsedIbgeCsvResult;
  sourceLabel: string;
  tabularSourceLabel: string;
  warnings: string[];
}> {
  const hubUrl = options?.hubGeowebUrl || VITORIA_OFFICIAL_SERVICES.HubGeoweb.url;
  const vitoriaMunicipalBbox: [number, number, number, number] = [-40.42, -20.38, -40.22, -20.22];

  const [geoRes, zipResp] = await Promise.all([
    queryArcGisLayerWithPagination({
      serviceId: 'HubGeoweb',
      serviceUrl: hubUrl,
      layerId: 56,
      bbox: vitoriaMunicipalBbox,
      signal: options?.signal,
    }),
    fetch(IBGE_CENSO_2022_ENDPOINTS.ibgeFtpAgregadosBasicoZip, {signal: options?.signal}),
  ]);

  if (!zipResp.ok) {
    throw new Error(
      `Falha ao baixar agregados básicos oficiais do FTP IBGE (HTTP ${zipResp.status}).`,
    );
  }

  const zipBuf = await zipResp.arrayBuffer();
  const zip = await JSZip.loadAsync(zipBuf);
  const csvEntry = Object.values(zip.files).find(
    (entry) => !entry.dir && /\.csv$/i.test(entry.name),
  );
  if (!csvEntry) {
    throw new Error('Arquivo CSV de agregados não encontrado no pacote ZIP oficial do IBGE.');
  }
  const csvBytes = await csvEntry.async('uint8array');
  const csvText = decodeCsvBytesSmart(csvBytes);
  const tabularJoin = parseIbgeCensusTractsCsvText(
    csvText,
    'IBGE FTP — Agregados_por_setores_basico_BR_20260520.zip',
    {filterMunicipalityCode: VITORIA_IBGE_MUNICIPALITY_CODE},
  );

  const sourceLabel = `PMV HubGeoweb ID 56 (Malha Setores 2022) + IBGE FTP 2026-05-20`;
  const built = buildCensusTractsFromGeoJson(geoRes.data, {
    sourceName: sourceLabel,
    tabularJoin,
    filterMunicipalityCode: VITORIA_IBGE_MUNICIPALITY_CODE,
    declaredWkid: geoRes.layerMeta.spatialReferenceWkid,
  });

  const tractsWithPop = built.tracts.filter((t) => t.population2022 !== null).length;
  const totalPop = built.tracts.reduce((acc, t) => acc + (t.population2022 ?? 0), 0);
  const totalDom = built.tracts.reduce((acc, t) => acc + (t.households2022 ?? 0), 0);
  const totalOcc = built.tracts.reduce((acc, t) => acc + (t.occupiedHouseholds2022 ?? 0), 0);

  const metadata: IbgeTractDatasetMetadata = {
    schemaVersion: 'geovix-ibge-censo2022-live-v1',
    generatedAt: new Date().toISOString(),
    municipalityCode: VITORIA_IBGE_MUNICIPALITY_CODE,
    municipalityName: 'Vitória',
    referenceYear: 2022,
    sourceCrs: 'EPSG:31984 (SIRGAS 2000 UTM 24S) reprojetado para WGS84',
    loadOrigin: 'live-remote',
    sources: {
      geometryMesh: {
        label: 'PMV HubGeoweb ID 56 — Setor censitário 2022 (codIBGE)',
        versionDate: '2022',
        url: `${hubUrl}/56`,
      },
      statisticalAggregates: {
        label: 'IBGE FTP — Agregados_por_setores_basico_BR_20260520.zip',
        versionDate: '2026-05-20',
        url: IBGE_CENSO_2022_ENDPOINTS.ibgeFtpAgregadosBasicoZip,
      },
    },
    summary: {
      uniqueTractsCount: built.tracts.length,
      tractsWithPopulationCount: tractsWithPop,
      tractsSuppressedOrNullCount: built.tracts.length - tractsWithPop,
      totalPopulationV0001: totalPop,
      totalHouseholdsV0002: totalDom,
      totalOccupiedHouseholdsV0007: totalOcc,
    },
    variableDictionary: [
      {code: 'V0001', theme: 'Básico', description: 'Total de pessoas'},
      {code: 'V0002', theme: 'Básico', description: 'Total de Domicílios'},
      {code: 'V0007', theme: 'Básico', description: 'Total de Domicílios Particulares Ocupados'},
    ],
    processingNotes: [
      'Carga remota ao vivo via PMV HubGeoweb ID 56 + IBGE FTP (tabela básica 2026-05-20).',
    ],
  };

  return {
    tracts: built.tracts,
    metadata,
    tabularJoin,
    sourceLabel,
    tabularSourceLabel: tabularJoin.sourceName,
    warnings: [...tabularJoin.warnings, ...built.warnings],
  };
}

/**
 * Carregamento automático oficial dos setores censitários do IBGE Censo 2022 para Vitória (3205309).
 * Prioriza o pacote oficial pré-processado a partir do GeoPackage + CSV básico do IBGE (`public/data/`),
 * recorrendo automaticamente à sincronização remota ao vivo (PMV ID 56 + FTP IBGE) caso o snapshot local não responda.
 */
export async function fetchOfficialVitoriaCensusTracts2022(options?: {
  hubGeowebUrl?: string;
  preferLiveRemote?: boolean;
  signal?: AbortSignal;
}): Promise<{
  tracts: CensusTractFeature[];
  metadata: IbgeTractDatasetMetadata;
  sourceLabel: string;
  tabularSourceLabel: string;
  warnings: string[];
}> {
  if (options?.preferLiveRemote) {
    return fetchLiveRemoteVitoriaCensusTracts2022({
      hubGeowebUrl: options.hubGeowebUrl,
      signal: options.signal,
    });
  }

  try {
    const [geoRes, metaRes] = await Promise.all([
      fetch(IBGE_CENSO_2022_ENDPOINTS.preprocessedVitoriaSetoresGeoJson, {signal: options?.signal}),
      fetch(IBGE_CENSO_2022_ENDPOINTS.preprocessedVitoriaSetoresMetadata, {signal: options?.signal}),
    ]);

    if (!geoRes.ok) {
      throw new Error(`HTTP ${geoRes.status}`);
    }

    const geoJson = (await geoRes.json()) as FeatureCollection<Geometry>;
    if (!geoJson || geoJson.type !== 'FeatureCollection' || !Array.isArray(geoJson.features)) {
      throw new Error('GeoJSON oficial pré-processado inválido.');
    }

    let metadata: IbgeTractDatasetMetadata | null = null;
    if (metaRes.ok) {
      const parsedMeta = (await metaRes.json()) as IbgeTractDatasetMetadata;
      metadata = {...parsedMeta, loadOrigin: 'preprocessed-official'};
    }

    const sourceLabel =
      'IBGE Censo 2022 — Malha ES_setores_CD2022 (2024-11-13) + Agregados Básicos (2026-05-20)';
    const built = buildCensusTractsFromGeoJson(geoJson, {
      sourceName: sourceLabel,
      filterMunicipalityCode: VITORIA_IBGE_MUNICIPALITY_CODE,
    });

    const tractsWithPop = built.tracts.filter((t) => t.population2022 !== null).length;
    const totalPop = built.tracts.reduce((acc, t) => acc + (t.population2022 ?? 0), 0);
    const totalDom = built.tracts.reduce((acc, t) => acc + (t.households2022 ?? 0), 0);
    const totalOcc = built.tracts.reduce((acc, t) => acc + (t.occupiedHouseholds2022 ?? 0), 0);

    const finalMetadata: IbgeTractDatasetMetadata = metadata ?? {
      schemaVersion: 'geovix-ibge-censo2022-v1',
      generatedAt: new Date().toISOString(),
      municipalityCode: VITORIA_IBGE_MUNICIPALITY_CODE,
      municipalityName: 'Vitória',
      referenceYear: 2022,
      sourceCrs: 'EPSG:4674 (SIRGAS 2000)',
      loadOrigin: 'preprocessed-official',
      sources: {
        geometryMesh: {
          label: 'IBGE Malha ES_setores_CD2022.gpkg',
          versionDate: '2024-11-13',
          url: IBGE_CENSO_2022_ENDPOINTS.ibgeFtpMalhaEsGpkg,
        },
        statisticalAggregates: {
          label: 'IBGE Agregados_por_setores_basico_BR_20260520.zip',
          versionDate: '2026-05-20',
          url: IBGE_CENSO_2022_ENDPOINTS.ibgeFtpAgregadosBasicoZip,
        },
      },
      summary: {
        uniqueTractsCount: built.tracts.length,
        tractsWithPopulationCount: tractsWithPop,
        tractsSuppressedOrNullCount: built.tracts.length - tractsWithPop,
        totalPopulationV0001: totalPop,
        totalHouseholdsV0002: totalDom,
        totalOccupiedHouseholdsV0007: totalOcc,
      },
      variableDictionary: [],
      processingNotes: [],
    };

    return {
      tracts: built.tracts,
      metadata: finalMetadata,
      sourceLabel,
      tabularSourceLabel:
        'IBGE Agregados por Setores Censitários — Tabela Básica (revisão 2026-05-20)',
      warnings: built.warnings,
    };
  } catch (err) {
    if (isAbortError(err)) throw err;
    // Fallback automático para sincronização remota ao vivo (PMV ID 56 + IBGE FTP)
    const live = await fetchLiveRemoteVitoriaCensusTracts2022({
      hubGeowebUrl: options?.hubGeowebUrl,
      signal: options?.signal,
    });
    return {
      tracts: live.tracts,
      metadata: live.metadata,
      sourceLabel: live.sourceLabel,
      tabularSourceLabel: live.tabularSourceLabel,
      warnings: live.warnings,
    };
  }
}

/**
 * Carrega um GeoJSON remoto de setores censitários (ex.: URL institucional ou endpoint CORS-enabled).
 */
export async function fetchCensusTractsFromUrl(
  url: string,
  options?: {
    tabularJoin?: ParsedIbgeCsvResult | null;
    filterMunicipalityCode?: string | null;
    signal?: AbortSignal;
  },
) {
  const cleanUrl = url.trim();
  if (!cleanUrl) {
    throw new Error('Informe uma URL GeoJSON válida para os setores censitários.');
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    throw new Error('URL inválida para consulta de setores censitários.');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Somente URLs HTTP ou HTTPS são permitidas para consulta de setores.');
  }
  const res = await fetch(parsedUrl.toString(), {signal: options?.signal});
  if (!res.ok) {
    throw new Error(`Falha ao consultar endpoint de setores (HTTP ${res.status}).`);
  }
  const parsed = (await res.json()) as FeatureCollection<Geometry>;
  if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
    throw new Error('O endpoint não retornou um GeoJSON FeatureCollection válido.');
  }
  return buildCensusTractsFromGeoJson(parsed, {
    sourceName: `Endpoint externo (${cleanUrl})`,
    tabularJoin: options?.tabularJoin,
    filterMunicipalityCode: options?.filterMunicipalityCode ?? VITORIA_IBGE_MUNICIPALITY_CODE,
  });
}
