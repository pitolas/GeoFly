import JSZip from 'jszip';
import proj4 from 'proj4';
import shp from 'shpjs';
import type {Feature, FeatureCollection, Geometry, MultiPolygon, Polygon, Position} from 'geojson';
import {
  DEFAULT_BUILDING_FIELD_MAPPING,
  PMV_URBAN_CAPACITY_ENDPOINTS,
  VITORIA_PDU_2018_PENDING_ZONES,
} from '../constants/urbanParameters';
import type {
  BuildingEnterpriseConnectionConfig,
  BuildingFieldMapping,
  BuildingSourceDatasetInfo,
  UrbanCapacityLoadProgress,
  UrbanParameterMode,
  UrbanParameterTable,
  UrbanZoneParameter,
} from '../types/geoarch';
import {queryArcGisLayerWithPagination} from './vitoriaArcgis';

// Registra SIRGAS 2000 / UTM 24S e SIRGAS 2000 geográfico para reprojeção local
if (!proj4.defs('EPSG:31984')) {
  proj4.defs('EPSG:31984', '+proj=utm +zone=24 +south +ellps=GRS80 +units=m +no_defs +type=crs');
}
if (!proj4.defs('EPSG:4674')) {
  proj4.defs('EPSG:4674', '+proj=longlat +ellps=GRS80 +no_defs +type=crs');
}
if (!proj4.defs('EPSG:3857')) {
  proj4.defs(
    'EPSG:3857',
    '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs',
  );
}

export interface UrbanScopeBundle {
  scopeKey: string;
  fetchedAt: string;
  lots: FeatureCollection<Geometry>;
  blocks: FeatureCollection<Geometry>;
  buildingsPublic: FeatureCollection<Geometry>;
  zoning: FeatureCollection<Geometry>;
  neighborhoods: FeatureCollection<Geometry>;
  warnings: string[];
}

const URBAN_BUNDLE_CACHE = new Map<string, UrbanScopeBundle>();

export function clearUrbanBundleCache() {
  URBAN_BUNDLE_CACHE.clear();
}

function roundCoord(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function buildScopeBboxCacheKey(bbox: [number, number, number, number]): string {
  return bbox.map(roundCoord).join(',');
}

/**
 * Carrega em paralelo paginado (com cache por extensão e cancelamento via AbortSignal)
 * as camadas oficiais PMV necessárias para a Fase 9.2.
 */
export async function fetchPmvUrbanCapacityScopeBundle(params: {
  bbox: [number, number, number, number];
  studyFeature?: Feature<Geometry> | null;
  signal?: AbortSignal;
  onProgress?: (p: UrbanCapacityLoadProgress) => void;
  bypassCache?: boolean;
}): Promise<UrbanScopeBundle> {
  const {bbox, studyFeature = null, signal, onProgress, bypassCache = false} = params;
  const scopeKey = buildScopeBboxCacheKey(bbox);

  if (!bypassCache && URBAN_BUNDLE_CACHE.has(scopeKey)) {
    const cached = URBAN_BUNDLE_CACHE.get(scopeKey)!;
    onProgress?.({
      active: false,
      stage: 'Dados oficiais PMV carregados do cache local da sessão.',
      percent: 100,
    });
    return cached;
  }

  const warnings: string[] = [];
  const daBase = PMV_URBAN_CAPACITY_ENDPOINTS.dadosAbertosBase;
  const hgBase = PMV_URBAN_CAPACITY_ENDPOINTS.hubGeowebBase;

  const steps = [
    {
      label: 'Lotes oficiais (DadosAbertos ID 19)',
      serviceUrl: daBase,
      serviceId: 'DadosAbertos' as const,
      layerId: PMV_URBAN_CAPACITY_ENDPOINTS.layers.lots.layerId,
    },
    {
      label: 'Quadras oficiais (DadosAbertos ID 21)',
      serviceUrl: daBase,
      serviceId: 'DadosAbertos' as const,
      layerId: PMV_URBAN_CAPACITY_ENDPOINTS.layers.blocks.layerId,
    },
    {
      label: 'Edificações públicas (DadosAbertos ID 20)',
      serviceUrl: daBase,
      serviceId: 'DadosAbertos' as const,
      layerId: PMV_URBAN_CAPACITY_ENDPOINTS.layers.buildings.layerId,
    },
    {
      label: 'Zoneamento PDU 2018 (HubGeoweb ID 58)',
      serviceUrl: hgBase,
      serviceId: 'HubGeoweb' as const,
      layerId: PMV_URBAN_CAPACITY_ENDPOINTS.layers.zoningPdu2018.layerId,
    },
    {
      label: 'Bairros oficiais (DadosAbertos ID 5)',
      serviceUrl: daBase,
      serviceId: 'DadosAbertos' as const,
      layerId: PMV_URBAN_CAPACITY_ENDPOINTS.layers.neighborhoods.layerId,
    },
  ];

  const results: FeatureCollection<Geometry>[] = [];

  for (let i = 0; i < steps.length; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Carregamento cancelado pelo usuário.', 'AbortError');
    }
    const step = steps[i];
    const basePct = Math.round((i / steps.length) * 100);
    onProgress?.({
      active: true,
      stage: `Consultando ${step.label}...`,
      percent: basePct,
    });

    const res = await queryArcGisLayerWithPagination({
      serviceUrl: step.serviceUrl,
      serviceId: step.serviceId,
      layerId: step.layerId,
      bbox,
      studyFeature:
        studyFeature &&
        (studyFeature.geometry.type === 'Polygon' ||
          studyFeature.geometry.type === 'MultiPolygon')
          ? (studyFeature as Feature<Polygon | MultiPolygon>)
          : null,
      signal,
      onProgress: (p) => {
        const sub =
          p.totalCount && p.totalCount > 0 ? Math.min(1, p.fetchedCount / p.totalCount) : 0.4;
        onProgress?.({
          active: true,
          stage: `${step.label}: ${p.fetchedCount}${p.totalCount !== null ? `/${p.totalCount}` : ''} feições`,
          percent: Math.min(99, Math.round(((i + sub) / steps.length) * 100)),
        });
      },
    });

    if (res.truncatedByLimit) {
      warnings.push(
        `${step.label} atingiu o limite de paginação da consulta. Reduza a Área de Estudo para análise completa sem truncamento.`,
      );
    }
    results.push(res.data);
  }

  warnings.push(
    'Edificações públicas (DadosAbertos ID 20) não possuem área construída computável oficial nem número de pavimentos. O potencial remanescente permanecerá não calculável até que uma fonte institucional BDGIS com área computável seja carregada.',
  );

  const bundle: UrbanScopeBundle = {
    scopeKey,
    fetchedAt: new Date().toISOString(),
    lots: results[0],
    blocks: results[1],
    buildingsPublic: results[2],
    zoning: results[3],
    neighborhoods: results[4],
    warnings,
  };

  URBAN_BUNDLE_CACHE.set(scopeKey, bundle);
  onProgress?.({active: false, stage: 'Bases oficiais PMV carregadas.', percent: 100});
  return bundle;
}

/** Reprojeta recursivamente uma geometria GeoJSON para EPSG:4326 usando proj4. */
function reprojectCoords(coords: unknown, fromCrs: string): unknown {
  if (!Array.isArray(coords)) return coords;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const [x, y] = proj4(fromCrs, 'EPSG:4326', [coords[0], coords[1]]);
    return coords.length > 2 ? [x, y, coords[2]] : [x, y];
  }
  return coords.map((item) => reprojectCoords(item, fromCrs));
}

function detectUtm31984Like(fc: FeatureCollection<Geometry>): boolean {
  for (const f of fc.features) {
    if (!f.geometry || !('coordinates' in f.geometry)) continue;
    let cur: unknown = (f.geometry as {coordinates?: unknown}).coordinates;
    while (Array.isArray(cur) && Array.isArray(cur[0])) {
      cur = cur[0];
    }
    if (Array.isArray(cur) && typeof cur[0] === 'number' && typeof cur[1] === 'number') {
      if (Math.abs(cur[0]) > 180 || Math.abs(cur[1]) > 90) return true;
    }
  }
  return false;
}

export function reprojectFeatureCollectionTo4326(
  fc: FeatureCollection<Geometry>,
  sourceEpsg: string | null,
): {data: FeatureCollection<Geometry>; crsLabel: string; reprojected: boolean} {
  const cleanCode = sourceEpsg ? sourceEpsg.toUpperCase().trim() : '';
  const needsUtmHeuristic = (!cleanCode || cleanCode === 'EPSG:4326') && detectUtm31984Like(fc);
  const effectiveSource = needsUtmHeuristic ? 'EPSG:31984' : cleanCode;

  if (
    !effectiveSource ||
    effectiveSource === 'EPSG:4326' ||
    effectiveSource === 'EPSG:4674' ||
    !proj4.defs(effectiveSource)
  ) {
    return {
      data: fc,
      crsLabel: effectiveSource || 'EPSG:4326',
      reprojected: false,
    };
  }

  return {
    data: {
      type: 'FeatureCollection',
      features: fc.features.map((f) => {
        if (!f.geometry || !('coordinates' in f.geometry)) return f;
        return {
          ...f,
          geometry: {
            ...f.geometry,
            coordinates: reprojectCoords(
              (f.geometry as {coordinates: unknown}).coordinates,
              effectiveSource,
            ),
          } as Geometry,
        };
      }),
    },
    crsLabel: `${effectiveSource} → EPSG:4326`,
    reprojected: true,
  };
}

/**
 * Decodificador WKB/GeoPackage (cabeçalho GP + ISO WKB little/big endian)
 * para suportar arquivos .gpkg exportados do QGIS / BDGIS no navegador.
 */
export function decodeGeoPackageGeometryBlob(blob: Uint8Array): Geometry | null {
  if (!blob || blob.byteLength < 8) return null;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  let offset = 0;

  // Cabeçalho GeoPackage Binary ("GP")
  if (blob[0] === 0x47 && blob[1] === 0x50) {
    const flags = blob[3];
    const isEmpty = (flags & 0x10) !== 0;
    if (isEmpty) return null;
    const envelopeIndicator = (flags >> 1) & 0x07;
    const envelopeBytes =
      envelopeIndicator === 1
        ? 32
        : envelopeIndicator === 2 || envelopeIndicator === 3
          ? 48
          : envelopeIndicator === 4
            ? 64
            : 0;
    offset = 8 + envelopeBytes;
  }

  if (offset + 5 > blob.byteLength) return null;

  const readWkb = (): Geometry | null => {
    if (offset + 5 > blob.byteLength) return null;
    const littleEndian = view.getUint8(offset) === 1;
    offset += 1;
    const rawType = view.getUint32(offset, littleEndian);
    offset += 4;

    const hasZ = (rawType >= 1000 && rawType < 2000) || (rawType >= 3000 && rawType < 4000) || (rawType & 0x80000000) !== 0;
    const hasM = (rawType >= 2000 && rawType < 4000) || (rawType & 0x40000000) !== 0;
    const hasSridFlag = (rawType & 0x20000000) !== 0;
    if (hasSridFlag) offset += 4;

    const baseType = (rawType & 0x0000ffff) % 1000;
    const readCoord = (): Position => {
      const x = view.getFloat64(offset, littleEndian);
      offset += 8;
      const y = view.getFloat64(offset, littleEndian);
      offset += 8;
      if (hasZ) offset += 8;
      if (hasM) offset += 8;
      return [x, y];
    };

    const readLinearRing = (): Position[] => {
      const numPts = view.getUint32(offset, littleEndian);
      offset += 4;
      const ring: Position[] = [];
      for (let i = 0; i < numPts; i += 1) {
        if (offset + 16 > blob.byteLength) break;
        ring.push(readCoord());
      }
      return ring;
    };

    if (baseType === 1) {
      return {type: 'Point', coordinates: readCoord()};
    }
    if (baseType === 2) {
      return {type: 'LineString', coordinates: readLinearRing()};
    }
    if (baseType === 3) {
      const numRings = view.getUint32(offset, littleEndian);
      offset += 4;
      const rings: Position[][] = [];
      for (let r = 0; r < numRings; r += 1) rings.push(readLinearRing());
      return {type: 'Polygon', coordinates: rings};
    }
    if (baseType === 6) {
      const numPolys = view.getUint32(offset, littleEndian);
      offset += 4;
      const polys: Position[][][] = [];
      for (let p = 0; p < numPolys; p += 1) {
        const sub = readWkb();
        if (sub && sub.type === 'Polygon') {
          polys.push((sub as Polygon).coordinates);
        }
      }
      return {type: 'MultiPolygon', coordinates: polys};
    }
    if (baseType === 5) {
      const numLines = view.getUint32(offset, littleEndian);
      offset += 4;
      const lines: Position[][] = [];
      for (let l = 0; l < numLines; l += 1) {
        const sub = readWkb();
        if (sub && sub.type === 'LineString') lines.push(sub.coordinates);
      }
      return {type: 'MultiLineString', coordinates: lines};
    }
    if (baseType === 4) {
      const numPts = view.getUint32(offset, littleEndian);
      offset += 4;
      const pts: Position[] = [];
      for (let p = 0; p < numPts; p += 1) {
        const sub = readWkb();
        if (sub && sub.type === 'Point') pts.push(sub.coordinates);
      }
      return {type: 'MultiPoint', coordinates: pts};
    }
    return null;
  };

  try {
    return readWkb();
  } catch {
    return null;
  }
}

async function parseGeoPackageBuffer(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<{data: FeatureCollection<Geometry>; sourceEpsg: string | null; warnings: string[]}> {
  const warnings: string[] = [];
  const initSqlJsModule = (await import('sql.js')).default;
  const isBrowser = typeof window !== 'undefined';

  let SQL;
  if (isBrowser) {
    const wasmMod = await import('sql.js/dist/sql-wasm.wasm?url');
    const wasmUrl = wasmMod.default;
    SQL = await initSqlJsModule({
      locateFile: () => wasmUrl,
    });
  } else {
    SQL = await initSqlJsModule();
  }

  const db = new SQL.Database(new Uint8Array(buffer));
  try {
    const gcRes = db.exec(
      'SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns LIMIT 20',
    );
    if (!gcRes.length || !gcRes[0].values.length) {
      throw new Error(
        `O arquivo GeoPackage "${fileName}" não contém tabela de geometria vetorial em gpkg_geometry_columns.`,
      );
    }

    if (gcRes[0].values.length > 1) {
      warnings.push(
        `O GeoPackage possui ${gcRes[0].values.length} camadas vetoriais; carregando a primeira (${String(gcRes[0].values[0][0])}).`,
      );
    }

    const tableName = String(gcRes[0].values[0][0]);
    const geomCol = String(gcRes[0].values[0][1]);
    const srsId = gcRes[0].values[0][2] !== null ? Number(gcRes[0].values[0][2]) : null;
    const safeTable = `"${tableName.replace(/"/g, '""')}"`;

    const queryRes = db.exec(`SELECT * FROM ${safeTable}`);
    if (!queryRes.length) {
      return {
        data: {type: 'FeatureCollection', features: []},
        sourceEpsg: srsId ? `EPSG:${srsId}` : null,
        warnings,
      };
    }

    const cols = queryRes[0].columns;
    const geomIdx = cols.findIndex((c) => c.toLowerCase() === geomCol.toLowerCase());
    if (geomIdx < 0) {
      throw new Error(`Coluna geométrica "${geomCol}" não encontrada na tabela "${tableName}".`);
    }

    const features: Feature<Geometry>[] = [];
    for (const row of queryRes[0].values) {
      const rawGeom = row[geomIdx];
      if (!(rawGeom instanceof Uint8Array)) continue;
      const geom = decodeGeoPackageGeometryBlob(rawGeom);
      if (!geom) continue;
      const props: Record<string, unknown> = {};
      for (let i = 0; i < cols.length; i += 1) {
        if (i === geomIdx) continue;
        props[cols[i]] = row[i];
      }
      features.push({type: 'Feature', properties: props, geometry: geom});
    }

    return {
      data: {type: 'FeatureCollection', features},
      sourceEpsg: srsId ? `EPSG:${srsId}` : null,
      warnings,
    };
  } finally {
    db.close();
  }
}

export function extractAvailableFields(fc: FeatureCollection<Geometry>): string[] {
  const keys = new Set<string>();
  const limit = Math.min(fc.features.length, 50);
  for (let i = 0; i < limit; i += 1) {
    const props = fc.features[i].properties;
    if (props && typeof props === 'object') {
      for (const k of Object.keys(props)) keys.add(k);
    }
  }
  return Array.from(keys);
}

/**
 * Sugere mapeamento de campos somente para correspondências inequívocas.
 * Nunca assume `areaConstruidaTotal` ou `SHAPE.STArea()` como área computável!
 */
export function autoSuggestBuildingFieldMapping(fields: string[]): BuildingFieldMapping {
  const findFirst = (patterns: RegExp[]): string => {
    for (const pat of patterns) {
      const hit = fields.find((f) => pat.test(f));
      if (hit) return hit;
    }
    return '';
  };

  return {
    buildingIdField:
      findFirst([/^id_edif/i, /^cod_edif/i, /^objectid$/i, /^fid$/i, /^id$/i]) || fields[0] || '',
    cadastralLotCodeField: findFirst([
      /inscricao.*imob/i,
      /inscricao.*lote/i,
      /^inscricao$/i,
      /insc_imob/i,
      /cod.*lote/i,
      /cd_lote/i,
      /sql|sequencial/i,
    ]),
    footprintAreaField: findFirst([
      /area.*implant/i,
      /area.*projec/i,
      /footprint/i,
      /^SHAPE\.STArea\(\)$/i,
      /^shape_area$/i,
    ]),
    totalBuiltAreaField: findFirst([
      /area.*constr.*total/i,
      /area_construida$/i,
      /area_constr$/i,
      /at_constr/i,
    ]),
    computableAreaField: findFirst([
      /area.*comput/i,
      /a_comput/i,
      /area_constr_comp/i,
    ]),
    floorsField: findFirst([/num.*pav/i, /n_pav/i, /pavimento/i, /floors/i, /andares/i]),
    useField: findFirst([/^uso$/i, /uso_pred/i, /tipologia/i, /categoria_uso/i]),
    heightField: findFirst([/^altura$/i, /alt_edif/i, /height/i]),
    cotaMdsField: findFirst([/cotamds/i, /cota_mds/i]),
  };
}

export function evaluateBuildingSourceInfo(params: {
  id: string;
  sourceType: BuildingSourceDatasetInfo['sourceType'];
  label: string;
  connectionTypeLabel: string;
  crs: string;
  authStatus: BuildingSourceDatasetInfo['authStatus'];
  referenceDate: string | null;
  isRestrictedInstitutionalData: boolean;
  featureCollection: FeatureCollection<Geometry>;
  mapping?: BuildingFieldMapping;
  warnings?: string[];
}): BuildingSourceDatasetInfo {
  const fields = extractAvailableFields(params.featureCollection);
  const mapping = params.mapping ?? autoSuggestBuildingFieldMapping(fields);

  const hasComputable = Boolean(mapping.computableAreaField && fields.includes(mapping.computableAreaField));
  const hasTotalBuilt = Boolean(mapping.totalBuiltAreaField && fields.includes(mapping.totalBuiltAreaField));
  const hasFootprint = Boolean(mapping.footprintAreaField && fields.includes(mapping.footprintAreaField));
  const hasCadastralKey = Boolean(
    mapping.cadastralLotCodeField && fields.includes(mapping.cadastralLotCodeField),
  );

  const missingRequiredFields: string[] = [];
  if (!hasCadastralKey) missingRequiredFields.push('Código cadastral do lote (vínculo estável)');
  if (!hasComputable) missingRequiredFields.push('Área construída computável (m²)');
  if (!hasTotalBuilt) missingRequiredFields.push('Área construída total (m²)');

  let qualityLevel: BuildingSourceDatasetInfo['qualityLevel'] = 'insufficient-for-remaining';
  let qualityNote =
    'Fonte sem área construída computável mapeada. Apenas o potencial teórico é calculável; o potencial remanescente permanece como não calculável.';
  if (hasComputable && hasCadastralKey) {
    qualityLevel = 'high';
    qualityNote =
      'Fonte apta para cálculo do potencial construtivo remanescente (área computável e vínculo cadastral presentes).';
  } else if (hasComputable || hasTotalBuilt) {
    qualityLevel = 'partial';
    qualityNote = hasComputable
      ? 'Área computável presente, porém sem vínculo cadastral explícito (associação geométrica exigirá revisão).'
      : 'Possui área construída total, mas não área computável específica. Não substitua área computável automaticamente sem validação urbanística.';
  }

  return {
    id: params.id,
    sourceType: params.sourceType,
    label: params.label,
    connectionTypeLabel: params.connectionTypeLabel,
    featureCount: params.featureCollection.features.length,
    crs: params.crs,
    availableFields: fields,
    missingRequiredFields,
    referenceDate: params.referenceDate,
    authStatus: params.authStatus,
    hasReliableComputableArea: hasComputable,
    hasTotalBuiltArea: hasTotalBuilt,
    hasFootprintArea: hasFootprint,
    hasCadastralLotKey: hasCadastralKey,
    qualityLevel,
    qualityNote,
    isRestrictedInstitutionalData: params.isRestrictedInstitutionalData,
    mapping,
    warnings: params.warnings ?? [],
    featureCollection: params.featureCollection,
  };
}

export function buildPublicPmvBuildingSourceInfo(
  fc: FeatureCollection<Geometry>,
  loadedAt?: string | null,
): BuildingSourceDatasetInfo {
  const fields = extractAvailableFields(fc);
  const mapping: BuildingFieldMapping = {
    ...DEFAULT_BUILDING_FIELD_MAPPING,
    buildingIdField: fields.includes('OBJECTID') ? 'OBJECTID' : fields[0] || '',
    footprintAreaField: fields.includes('SHAPE.STArea()') ? 'SHAPE.STArea()' : '',
    cotaMdsField: fields.includes('cotaMDS') ? 'cotaMDS' : '',
  };
  return evaluateBuildingSourceInfo({
    id: 'source-pmv-public',
    sourceType: 'pmv-public',
    label: 'Dados Abertos PMV — Edificações (ID 20)',
    connectionTypeLabel: 'ArcGIS REST Público (somente leitura)',
    crs: 'EPSG:31984 → EPSG:4326',
    authStatus: 'public-no-auth',
    referenceDate: loadedAt ? loadedAt.slice(0, 10) : null,
    isRestrictedInstitutionalData: false,
    featureCollection: fc,
    mapping,
    warnings: [
      'A camada pública ID 20 contém projeção horizontal (SHAPE.STArea()) e cota absoluta de topo (cotaMDS), sem área construída computável, total ou número de pavimentos.',
    ],
  });
}

/**
 * Importa arquivo institucional exportado do BDGIS:
 * - GeoJSON (.geojson, .json ou .zip contendo .geojson)
 * - Shapefile compactado em .zip (.shp + .dbf + .prj + .shx)
 * - GeoPackage (.gpkg) via decodificador SQLite/WKB em memória
 * - Rejeita File Geodatabase (.gdb) com instruções claras de conversão
 */
export async function importInstitutionalBuildingsFile(
  file: File,
): Promise<BuildingSourceDatasetInfo> {
  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const warnings: string[] = [
    'Dados institucionais importados permanecem exclusivamente em memória na sessão atual (não são gravados em armazenamento local compartilhado nem enviados a serviços externos).',
  ];

  if (lower.endsWith('.gdb') || lower.includes('.gdb.')) {
    throw new Error(
      'File Geodatabase (.gdb) não possui decodificador confiável nativo no navegador. Converta no QGIS ou via GDAL (`ogr2ogr -f GPKG edificacoes_bdgis.gpkg entrada.gdb`) ou exporte como Shapefile (.zip) / GeoJSON (.geojson) e importe novamente.',
    );
  }

  const buffer = await file.arrayBuffer();

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const text = new TextDecoder('utf-8').decode(buffer);
    const parsed = JSON.parse(text) as FeatureCollection<Geometry>;
    if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
      throw new Error('GeoJSON inválido: esperado objeto FeatureCollection com array "features".');
    }
    const reproj = reprojectFeatureCollectionTo4326(parsed, null);
    if (reproj.reprojected) {
      warnings.push(`Geometrias reprojetadas automaticamente de ${reproj.crsLabel}.`);
    }
    return evaluateBuildingSourceInfo({
      id: `bdgis-file-${Date.now()}`,
      sourceType: 'bdgis-file',
      label: `BDGIS (Arquivo) — ${baseName}`,
      connectionTypeLabel: 'Importação local GeoJSON (sessão)',
      crs: reproj.crsLabel,
      authStatus: 'local-session-file',
      referenceDate: new Date().toISOString().slice(0, 10),
      isRestrictedInstitutionalData: true,
      featureCollection: reproj.data,
      warnings,
    });
  }

  if (lower.endsWith('.gpkg')) {
    const gpkgRes = await parseGeoPackageBuffer(buffer, file.name);
    const reproj = reprojectFeatureCollectionTo4326(gpkgRes.data, gpkgRes.sourceEpsg);
    warnings.push(...gpkgRes.warnings);
    if (reproj.reprojected) {
      warnings.push(`Geometrias GeoPackage reprojetadas automaticamente de ${reproj.crsLabel}.`);
    }
    return evaluateBuildingSourceInfo({
      id: `bdgis-file-${Date.now()}`,
      sourceType: 'bdgis-file',
      label: `BDGIS (GeoPackage) — ${baseName}`,
      connectionTypeLabel: 'Importação local GPKG (sessão)',
      crs: reproj.crsLabel,
      authStatus: 'local-session-file',
      referenceDate: new Date().toISOString().slice(0, 10),
      isRestrictedInstitutionalData: true,
      featureCollection: reproj.data,
      warnings,
    });
  }

  if (lower.endsWith('.zip')) {
    const zip = await JSZip.loadAsync(buffer);
    const entries = Object.values(zip.files).filter((e) => !e.dir);

    const hasGdb = entries.some((e) => /\.gdbtable$/i.test(e.name) || /\.gdb\//i.test(e.name));
    if (hasGdb) {
      throw new Error(
        'O ZIP contém uma File Geodatabase (.gdb), formato proprietário sem suporte direto confiável no navegador. Converta no QGIS ou com `ogr2ogr -f GPKG saida.gpkg entrada.gdb` para GeoPackage (.gpkg), Shapefile (.zip) ou GeoJSON.',
      );
    }

    const geoEntry = entries.find((e) => /\.(geojson|json)$/i.test(e.name));
    if (geoEntry) {
      const text = await geoEntry.async('text');
      const parsed = JSON.parse(text) as FeatureCollection<Geometry>;
      const reproj = reprojectFeatureCollectionTo4326(parsed, null);
      if (reproj.reprojected) {
        warnings.push(`Geometrias reprojetadas de ${reproj.crsLabel}.`);
      }
      return evaluateBuildingSourceInfo({
        id: `bdgis-file-${Date.now()}`,
        sourceType: 'bdgis-file',
        label: `BDGIS (ZIP/GeoJSON) — ${baseName}`,
        connectionTypeLabel: 'Importação local ZIP/GeoJSON (sessão)',
        crs: reproj.crsLabel,
        authStatus: 'local-session-file',
        referenceDate: new Date().toISOString().slice(0, 10),
        isRestrictedInstitutionalData: true,
        featureCollection: reproj.data,
        warnings,
      });
    }

    const hasShp = entries.some((e) => /\.shp$/i.test(e.name));
    const hasDbf = entries.some((e) => /\.dbf$/i.test(e.name));
    const hasPrj = entries.some((e) => /\.prj$/i.test(e.name));
    if (hasShp) {
      if (!hasDbf) {
        warnings.push(
          'Arquivo .dbf ausente no ZIP do Shapefile — os atributos cadastrais podem não estar disponíveis.',
        );
      }
      if (!hasPrj) {
        warnings.push(
          'Arquivo .prj ausente no ZIP do Shapefile — assumindo EPSG:31984 se as coordenadas estiverem em UTM, caso contrário EPSG:4326.',
        );
      }
      const shpOut = await shp(buffer);
      const rawFc = Array.isArray(shpOut)
        ? (shpOut[0] as FeatureCollection<Geometry>)
        : (shpOut as FeatureCollection<Geometry>);
      if (Array.isArray(shpOut) && shpOut.length > 1) {
        warnings.push(
          `O ZIP contém ${shpOut.length} Shapefiles; carregando o primeiro conjunto (${rawFc.features.length} feições).`,
        );
      }
      const reproj = reprojectFeatureCollectionTo4326(rawFc, hasPrj ? 'EPSG:4326' : null);
      if (reproj.reprojected) {
        warnings.push(`Geometrias Shapefile reprojetadas de ${reproj.crsLabel}.`);
      }
      return evaluateBuildingSourceInfo({
        id: `bdgis-file-${Date.now()}`,
        sourceType: 'bdgis-file',
        label: `BDGIS (Shapefile) — ${baseName}`,
        connectionTypeLabel: 'Importação local Shapefile ZIP (sessão)',
        crs: hasPrj ? 'PRJ → EPSG:4326' : reproj.crsLabel,
        authStatus: 'local-session-file',
        referenceDate: new Date().toISOString().slice(0, 10),
        isRestrictedInstitutionalData: true,
        featureCollection: reproj.data,
        warnings,
      });
    }
  }

  throw new Error(
    'Formato não suportado para importação BDGIS. Utilize Shapefile (.zip), GeoPackage (.gpkg) ou GeoJSON (.geojson/.json).',
  );
}

/**
 * Valida com segurança a URL de conexão institucional ArcGIS Enterprise / BDGIS.
 * Bloqueia esquemas inseguros (http/javascript/file) e hosts locais/privados.
 * Nunca armazena senhas, client secrets ou tokens permanentes.
 */
export function validateEnterpriseConnectionConfig(
  cfg: BuildingEnterpriseConnectionConfig,
): {valid: boolean; errors: string[]; status: BuildingSourceDatasetInfo['authStatus']} {
  const errors: string[] = [];
  const checkUrl = (raw: string, label: string) => {
    if (!raw.trim()) {
      errors.push(`Informe a URL ${label}.`);
      return;
    }
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'https:') {
        errors.push(`${label} deve utilizar protocolo seguro HTTPS.`);
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host === '169.254.169.254' ||
        host.endsWith('.local') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        errors.push(
          `${label} aponta para endereço local ou rede privada inacessível diretamente pelo navegador. Configure um proxy/backend institucional autorizado.`,
        );
      }
    } catch {
      errors.push(`${label} inválida.`);
    }
  };

  checkUrl(cfg.serviceUrl, 'do FeatureServer/MapServer BDGIS');
  if (cfg.authMode === 'oauth2-pkce') {
    checkUrl(cfg.portalUrl, 'do Portal ArcGIS Enterprise');
    if (!cfg.clientId?.trim()) {
      errors.push('Informe o Client ID público OAuth 2.0 (PKCE) registrado no ArcGIS Enterprise.');
    }
    return {
      valid: errors.length === 0,
      errors,
      status: errors.length === 0 ? 'awaiting-oauth' : 'not-configured',
    };
  }

  return {
    valid: errors.length === 0,
    errors,
    status: errors.length === 0 ? 'backend-required' : 'not-configured',
  };
}

function parseNullableNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || /^(-|n\/d|null|na|pendente|\.\.)$/i.test(s)) return null;
  const normalized = s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s.replace(/\.(?=\d{3}(?:,|$))/g, '').replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export function parseUrbanParametersCsvText(
  csvText: string,
  sourceLabel: string,
  mode: UrbanParameterMode = 'normative',
): UrbanParameterTable {
  const clean = csvText.replace(/^\uFEFF/, '').trim();
  const lines = clean.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (lines.length < 2) {
    throw new Error('CSV de parâmetros urbanísticos vazio ou sem linhas de dados.');
  }

  const sep = lines[0].includes(';') ? ';' : ',';
  const headers = lines[0]
    .split(sep)
    .map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());

  const idxOf = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const codeIdx = idxOf(['codigo_zona', 'zonecode', 'sigla', 'zona']);
  if (codeIdx < 0) {
    throw new Error(
      'Coluna obrigatória não encontrada no CSV (esperado: codigo_zona, sigla ou zona).',
    );
  }
  const nameIdx = idxOf(['nome_zona', 'zonename', 'nome']);
  const caBasIdx = idxOf(['ca_basico', 'cabasico', 'coef_basico']);
  const caMaxIdx = idxOf(['ca_maximo', 'camaximo', 'ca_max', 'coef_maximo']);
  const toIdx = idxOf(['taxa_ocupacao', 'taxaocupacao', 'to_max', 'to']);
  const tpIdx = idxOf(['taxa_permeabilidade', 'taxapermeabilidade', 'tp_min', 'tp']);
  const gabIdx = idxOf(['gabarito', 'altura_max']);
  const recIdx = idxOf(['recuos', 'afastamentos']);
  const restIdx = idxOf(['restricoes', 'condicoes', 'observacoes']);
  const lawIdx = idxOf(['fonte_legal', 'sourcelaw', 'legislacao']);
  const effIdx = idxOf(['data_vigencia', 'vigencia', 'effectivedate']);
  const verIdx = idxOf(['versao', 'version']);

  const zones: UrbanZoneParameter[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const zoneCode = cols[codeIdx]?.trim();
    if (!zoneCode) continue;

    const caBasico = caBasIdx >= 0 ? parseNullableNumber(cols[caBasIdx]) : null;
    const caMaximo = caMaxIdx >= 0 ? parseNullableNumber(cols[caMaxIdx]) : null;
    const law = lawIdx >= 0 && cols[lawIdx] ? cols[lawIdx] : sourceLabel;
    const hasCoeffs = caBasico !== null || caMaximo !== null;

    zones.push({
      zoneCode,
      zoneName: (nameIdx >= 0 && cols[nameIdx]) || zoneCode,
      caBasico,
      caMaximo,
      taxaOcupacao: toIdx >= 0 ? parseNullableNumber(cols[toIdx]) : null,
      taxaPermeabilidade: tpIdx >= 0 ? parseNullableNumber(cols[tpIdx]) : null,
      gabaritoMax: gabIdx >= 0 && cols[gabIdx] ? cols[gabIdx] : null,
      recuos: recIdx >= 0 && cols[recIdx] ? cols[recIdx] : null,
      restrictions: restIdx >= 0 && cols[restIdx] ? cols[restIdx] : null,
      sourceLaw: law,
      effectiveDate: effIdx >= 0 && cols[effIdx] ? cols[effIdx] : null,
      version: verIdx >= 0 && cols[verIdx] ? cols[verIdx] : 'importado',
      validationStatus: hasCoeffs
        ? mode === 'normative'
          ? 'official-validated'
          : 'simulation-hypothetical'
        : 'pending-official-params',
    });
  }

  return {
    mode,
    label: sourceLabel,
    version: zones[0]?.version || 'importado',
    sourceDescription: `Tabela ${mode === 'normative' ? 'normativa oficial validada' : 'de simulação'} importada de ${sourceLabel}.`,
    loadedAt: new Date().toISOString(),
    zones,
  };
}

export function parseUrbanParametersJsonText(
  jsonText: string,
  sourceLabel: string,
  mode: UrbanParameterMode = 'normative',
): UrbanParameterTable {
  const parsed = JSON.parse(jsonText) as Partial<UrbanParameterTable> | UrbanZoneParameter[];
  const rawZones = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.zones)
      ? parsed.zones
      : null;

  if (!rawZones || rawZones.length === 0) {
    throw new Error('JSON inválido: esperado array de zonas ou objeto { zones: [...] }.');
  }

  const zones: UrbanZoneParameter[] = rawZones.map((z) => {
    const caBasico =
      typeof z.caBasico === 'number' && Number.isFinite(z.caBasico)
        ? z.caBasico
        : parseNullableNumber(z.caBasico);
    const caMaximo =
      typeof z.caMaximo === 'number' && Number.isFinite(z.caMaximo)
        ? z.caMaximo
        : parseNullableNumber(z.caMaximo);
    const hasCoeffs = caBasico !== null || caMaximo !== null;
    return {
      zoneCode: String(z.zoneCode ?? '').trim(),
      zoneName: String(z.zoneName ?? z.zoneCode ?? '').trim(),
      zeiu: z.zeiu ?? null,
      caBasico,
      caMaximo,
      taxaOcupacao: parseNullableNumber(z.taxaOcupacao),
      taxaPermeabilidade: parseNullableNumber(z.taxaPermeabilidade),
      gabaritoMax: z.gabaritoMax ?? null,
      recuos: z.recuos ?? null,
      restrictions: z.restrictions ?? null,
      sourceLaw: z.sourceLaw || sourceLabel,
      officialTableUrl: z.officialTableUrl ?? null,
      effectiveDate: z.effectiveDate ?? null,
      version: z.version || 'importado',
      validationStatus: (hasCoeffs
        ? mode === 'normative'
          ? 'official-validated'
          : 'simulation-hypothetical'
        : 'pending-official-params') as UrbanZoneParameter['validationStatus'],
    };
  }).filter((z) => Boolean(z.zoneCode));

  const meta = Array.isArray(parsed) ? null : parsed;
  return {
    mode,
    label: meta?.label || sourceLabel,
    version: meta?.version || zones[0]?.version || 'importado',
    sourceDescription:
      meta?.sourceDescription || `Tabela importada de ${sourceLabel}.`,
    loadedAt: new Date().toISOString(),
    zones,
  };
}

export async function importUrbanParametersFile(
  file: File,
  mode: UrbanParameterMode = 'normative',
): Promise<UrbanParameterTable> {
  const text = await file.text();
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    return parseUrbanParametersJsonText(text, file.name, mode);
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseUrbanParametersCsvText(text, file.name, mode);
  }
  throw new Error('Utilize arquivo CSV (.csv) ou JSON (.json) de parâmetros urbanísticos.');
}

export function mergeWithPendingVitoriaZones(
  imported: UrbanParameterTable,
): UrbanParameterTable {
  const byKey = new Map(
    imported.zones.map((z) => [z.zoneCode.trim().toUpperCase(), z]),
  );
  const merged = VITORIA_PDU_2018_PENDING_ZONES.map((base) => {
    const hit = byKey.get(base.zoneCode.trim().toUpperCase());
    if (hit) {
      byKey.delete(base.zoneCode.trim().toUpperCase());
      return {
        ...base,
        ...hit,
        officialTableUrl: hit.officialTableUrl || base.officialTableUrl,
      };
    }
    return {...base};
  });
  for (const extra of byKey.values()) merged.push(extra);
  return {
    ...imported,
    zones: merged,
  };
}
