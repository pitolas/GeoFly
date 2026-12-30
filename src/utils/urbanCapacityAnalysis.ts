import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, Geometry, MultiPolygon, Polygon} from 'geojson';
import type {
  Annex15Over90mPolicy,
  Annex15SetbackTable,
  BlockCapacityResult,
  BuildingMultiLotDiagnostic,
  BuildingSourceConflictDiagnostic,
  BuildingSourceDatasetInfo,
  NeighborhoodCapacityResult,
  NeighborhoodDemographyIndicator,
  NormativeRulesMatrix,
  ParcelCapacityResult,
  ParcelOverlapDiagnostic,
  ParcelRecord,
  ParcelZonePortion,
  StudyAreaCapacityResult,
  UrbanCapacityAnalysisResult,
  UrbanCapacityClassificationResult,
  UrbanCapacityLoadProgress,
  UrbanCapacityMetric,
  UrbanCapacityScenario,
  UrbanCapacityStatus,
  UrbanCapacityThematicConfig,
  UrbanParameterTable,
  UrbanScenarioComparison,
  UrbanZoneParameter,
} from '../types/geoarch';
import {computeJenksBreaks, getPaletteColors} from './demographyAnalysis';
import {
  buildLotReacPreparation,
  buildPreliminaryVolumetryEnvelope,
  evaluateLotNormativeRules,
} from './normativeRuleEngine';

const MIN_PORTION_AREA_M2 = 0.5;
const AREA_DIVERGENCE_WARNING_PCT = 10;

function safeBbox(geom: Feature<Polygon | MultiPolygon>): [number, number, number, number] | null {
  try {
    const b = turf.bbox(geom);
    return b.length === 4 && b.every(Number.isFinite) ? [b[0], b[1], b[2], b[3]] : null;
  } catch {
    return null;
  }
}

function boxesOverlap(
  a: [number, number, number, number] | null,
  b: [number, number, number, number] | null,
): boolean {
  if (!a || !b) return true;
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function safeAreaM2(geom: Feature<Polygon | MultiPolygon> | null): number {
  if (!geom) return 0;
  try {
    const a = turf.area(geom);
    return Number.isFinite(a) && a > 0 ? a : 0;
  } catch {
    return 0;
  }
}

function hasInvalidTopology(geom: Feature<Polygon | MultiPolygon>): boolean {
  try {
    const k = turf.kinks(geom);
    return k.features.length > 0;
  } catch {
    return true;
  }
}

function safeIntersectPoly(
  a: Feature<Polygon | MultiPolygon>,
  b: Feature<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon> | null {
  try {
    const res = turf.intersect(turf.featureCollection([a, b]));
    if (!res) return null;
    if (res.geometry.type === 'Polygon' || res.geometry.type === 'MultiPolygon') {
      return res as Feature<Polygon | MultiPolygon>;
    }
    return null;
  } catch {
    return null;
  }
}

function safeUnionPoly(
  a: Feature<Polygon | MultiPolygon>,
  b: Feature<Polygon | MultiPolygon>,
): Feature<Polygon | MultiPolygon> | null {
  try {
    const res = turf.union(turf.featureCollection([a, b]));
    if (!res) return a;
    if (res.geometry.type === 'Polygon' || res.geometry.type === 'MultiPolygon') {
      return res as Feature<Polygon | MultiPolygon>;
    }
    return a;
  } catch {
    return a;
  }
}

function parseFiniteNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    const norm = s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s;
    const n = Number(norm);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function toPolyFeature(f: Feature<Geometry>): Feature<Polygon | MultiPolygon> | null {
  if (!f || !f.geometry) return null;
  if (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon') return null;
  return f as Feature<Polygon | MultiPolygon>;
}

/**
 * Extrai lotes preservando identificador original (`inscricaoImobiliaria` separado de `OBJECTID`).
 */
export function extractParcelRecords(
  lotsFc: FeatureCollection<Geometry>,
  blocksFc?: FeatureCollection<Geometry> | null,
  neighborhoodsFc?: FeatureCollection<Geometry> | null,
): ParcelRecord[] {
  const blocks = (blocksFc?.features ?? [])
    .map((f, idx) => {
      const poly = toPolyFeature(f);
      if (!poly) return null;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const code = String(
        p.quadra ?? p.numQuadraTexto ?? p.numQuadra ?? p.objectid ?? p.OBJECTID ?? idx + 1,
      ).trim();
      return {
        id: String(p.objectid ?? p.OBJECTID ?? code),
        code,
        geom: poly,
        bbox: safeBbox(poly),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const nbs = (neighborhoodsFc?.features ?? [])
    .map((f, idx) => {
      const poly = toPolyFeature(f);
      if (!poly) return null;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const name = String(p.nome ?? p.nome_bairro ?? p.NOME ?? `Bairro ${idx + 1}`).trim();
      const id = String(p.codBairro ?? p.OBJECTID ?? p.objectid ?? name);
      return {id, name, geom: poly, bbox: safeBbox(poly)};
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const records: ParcelRecord[] = [];
  for (let i = 0; i < lotsFc.features.length; i += 1) {
    const poly = toPolyFeature(lotsFc.features[i]);
    if (!poly) continue;
    const props = (lotsFc.features[i].properties ?? {}) as Record<string, unknown>;
    const objectId =
      props.OBJECTID !== undefined
        ? (props.OBJECTID as string | number)
        : props.objectid !== undefined
          ? (props.objectid as string | number)
          : null;
    const cadastralRaw =
      props.inscricaoImobiliaria ?? props.insc_imob ?? props.codigo_lote ?? props.cod_lote ?? null;
    const cadastralCode =
      cadastralRaw !== null && String(cadastralRaw).trim() !== ''
        ? String(cadastralRaw).trim()
        : null;
    const lotId = cadastralCode || (objectId !== null ? `OID-${objectId}` : `LOTE-${i + 1}`);
    const officialAreaM2 =
      parseFiniteNum(props['SHAPE.STArea()']) ??
      parseFiniteNum(props.areaOficial) ??
      parseFiniteNum(props.area_lote) ??
      parseFiniteNum(props.areaM2);
    const geometricAreaM2 = safeAreaM2(poly);
    const bbox = safeBbox(poly);

    let center: Feature<any> | null = null;
    try {
      center = turf.pointOnFeature(poly);
    } catch {
      center = null;
    }

    let matchedBlock: (typeof blocks)[number] | null = null;
    if (center) {
      for (const b of blocks) {
        if (!boxesOverlap(bbox, b.bbox)) continue;
        try {
          if (turf.booleanPointInPolygon(center, b.geom)) {
            matchedBlock = b;
            break;
          }
        } catch {
          // ignora polígono inválido
        }
      }
    }

    let matchedNb: (typeof nbs)[number] | null = null;
    if (center) {
      for (const nb of nbs) {
        if (!boxesOverlap(bbox, nb.bbox)) continue;
        try {
          if (turf.booleanPointInPolygon(center, nb.geom)) {
            matchedNb = nb;
            break;
          }
        } catch {
          // ignora
        }
      }
    }

    records.push({
      lotId,
      objectId,
      cadastralCode,
      officialAreaM2,
      geometricAreaM2,
      neighborhoodId: matchedNb?.id ?? null,
      neighborhoodName: matchedNb?.name ?? null,
      blockId: matchedBlock?.id ?? null,
      blockCode: matchedBlock?.code ?? null,
      geometry: poly,
      bbox,
      rawProperties: props,
    });
  }

  return records;
}

/**
 * Detecta conflitos entre base pública e base institucional sem mesclar registros automaticamente.
 */
export function detectBuildingSourceConflicts(
  publicSource: BuildingSourceDatasetInfo | null,
  institutionalSource: BuildingSourceDatasetInfo | null,
): BuildingSourceConflictDiagnostic[] {
  if (!publicSource || !institutionalSource) return [];
  if (!institutionalSource.hasCadastralLotKey) return [];
  if (!publicSource.hasCadastralLotKey) return [];

  const pubCounts = new Map<string, number>();
  for (const f of publicSource.featureCollection.features) {
    const code = normalizeCode(f.properties?.[publicSource.mapping.cadastralLotCodeField]);
    if (code) pubCounts.set(code, (pubCounts.get(code) ?? 0) + 1);
  }
  const instCounts = new Map<string, number>();
  for (const f of institutionalSource.featureCollection.features) {
    const code = normalizeCode(f.properties?.[institutionalSource.mapping.cadastralLotCodeField]);
    if (code) instCounts.set(code, (instCounts.get(code) ?? 0) + 1);
  }

  const conflicts: BuildingSourceConflictDiagnostic[] = [];
  for (const [code, iCount] of instCounts.entries()) {
    const pCount = pubCounts.get(code) ?? 0;
    if (pCount > 0 && pCount !== iCount) {
      conflicts.push({
        cadastralLotCode: code,
        publicCount: pCount,
        institutionalCount: iCount,
        reason: `Divergência de contagem de edificações para o lote ${code} (Público: ${pCount}, Institucional: ${iCount}). Fontes mantidas separadas sem mescla automática.`,
      });
    }
  }
  return conflicts;
}

function classifyStatus(params: {
  parameterMode: UrbanParameterTable['mode'];
  hasMissingParams: boolean;
  potentialMaxM2: number | null;
  potentialRemainingM2: number | null;
  hasComputable: boolean;
}): UrbanCapacityStatus {
  if (params.potentialRemainingM2 !== null && params.potentialRemainingM2 < -0.01) {
    return 'negative';
  }
  if (params.hasMissingParams || params.potentialMaxM2 === null) {
    return 'missing-params';
  }
  if (Math.abs(params.potentialMaxM2) < 0.01) {
    return 'zero';
  }
  if (!params.hasComputable && params.parameterMode === 'normative') {
    return 'normative-valid';
  }
  return params.parameterMode === 'simulation' ? 'simulation-valid' : 'normative-valid';
}

export interface ComputeUrbanCapacityParams {
  parcels: ParcelRecord[];
  zoningFc: FeatureCollection<Geometry>;
  neighborhoodsFc?: FeatureCollection<Geometry> | null;
  parameterTable: UrbanParameterTable;
  activeBuildingSource: BuildingSourceDatasetInfo | null;
  secondaryPublicBuildingSource?: BuildingSourceDatasetInfo | null;
  demographyIndicators?: NeighborhoodDemographyIndicator[];
  includePortionGeometries?: boolean;
  // Fase 9.2.2 — integração opcional com motor de regras condicionais
  normativeRulesMatrix?: NormativeRulesMatrix | null;
  useCategory?: string | null;
  roadHierarchy?: string | null;
  normativeReferenceDate?: string | null;
  // Fase 9.2.3 — Anexo 15 condicional e escalonamento vertical
  annex15Table?: Annex15SetbackTable | null;
  consideredHeightM?: number | null;
  over90mPolicyOverride?: Annex15Over90mPolicy | null;
  signal?: AbortSignal;
  onProgress?: (p: UrbanCapacityLoadProgress) => void;
  chunkSize?: number;
}

/**
 * Executa o cálculo completo de capacidade urbanística e potencial construtivo:
 * - Interseção exata lote × zoneamento (múltiplas zonas, sobreposições sem dupla contagem, áreas sem zona).
 * - Associação de edificações somente com atributos confiáveis (nunca estima área computável de cotaMDS).
 * - Agregações sem dupla contagem por quadra e bairro (com integração IBGE 2022).
 * - Quando `normativeRulesMatrix` é informada, avalia regras condicionais (uso, área, via, vigência,
 *   conflitos e exceções) e anexa saídas preparatórias de volumetria 3D preliminar e ReAC.
 */
export async function computeUrbanCapacityAnalysisAsync(
  params: ComputeUrbanCapacityParams,
): Promise<UrbanCapacityAnalysisResult> {
  const {
    parcels,
    zoningFc,
    neighborhoodsFc = null,
    parameterTable,
    activeBuildingSource,
    secondaryPublicBuildingSource = null,
    demographyIndicators = [],
    includePortionGeometries = false,
    normativeRulesMatrix = null,
    useCategory = null,
    roadHierarchy = null,
    normativeReferenceDate = null,
    annex15Table = null,
    consideredHeightM = null,
    over90mPolicyOverride = null,
    signal,
    onProgress,
    chunkSize = 40,
  } = params;

  const zoneParamMap = new Map<string, UrbanZoneParameter>();
  for (const z of parameterTable.zones) {
    zoneParamMap.set(normalizeCode(z.zoneCode), z);
  }

  // Pré-processa zonas
  let invalidZoneGeometriesCount = 0;
  const zones = zoningFc.features
    .map((f, idx) => {
      const poly = toPolyFeature(f);
      if (!poly) return null;
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const code = String(props.sigla ?? props.zoneCode ?? props.zona ?? `ZONA-${idx + 1}`).trim();
      const name = String(props.nome ?? props.zoneName ?? code).trim();
      if (hasInvalidTopology(poly)) invalidZoneGeometriesCount += 1;
      return {code, normCode: normalizeCode(code), name, geom: poly, bbox: safeBbox(poly)};
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Pré-processa bairros para detectar lotes que atravessam limites
  const nbGeoms = (neighborhoodsFc?.features ?? [])
    .map((f, idx) => {
      const poly = toPolyFeature(f);
      if (!poly) return null;
      const props = (f.properties ?? {}) as Record<string, unknown>;
      return {
        id: String(props.codBairro ?? props.OBJECTID ?? idx + 1),
        name: String(props.nome ?? props.nome_bairro ?? `Bairro ${idx + 1}`).trim(),
        geom: poly,
        bbox: safeBbox(poly),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Indexa edificações por código cadastral (quando disponível) e espacialmente
  const bldgFeatures = activeBuildingSource?.featureCollection.features ?? [];
  const bldgMapping = activeBuildingSource?.mapping;
  const bldgByCadCode = new Map<string, Feature<Geometry>[]>();
  const bldgGeoIndex: Array<{
    id: string;
    feature: Feature<Geometry>;
    poly: Feature<Polygon | MultiPolygon> | null;
    center: Feature<any> | null;
    bbox: [number, number, number, number] | null;
    cadCode: string;
    footprintM2: number | null;
    totalBuiltM2: number | null;
    computableM2: number | null;
  }> = [];

  if (activeBuildingSource && bldgMapping) {
    for (let i = 0; i < bldgFeatures.length; i += 1) {
      const f = bldgFeatures[i];
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const id = String(
        (bldgMapping.buildingIdField && props[bldgMapping.buildingIdField]) ??
          props.OBJECTID ??
          i + 1,
      );
      const cadCode = bldgMapping.cadastralLotCodeField
        ? normalizeCode(props[bldgMapping.cadastralLotCodeField])
        : '';
      const poly = toPolyFeature(f);
      let center: Feature<any> | null = null;
      try {
        center = poly ? turf.pointOnFeature(poly) : turf.centroid(f);
      } catch {
        center = null;
      }
      const bbox = poly ? safeBbox(poly) : null;
      const footprintM2 =
        bldgMapping.footprintAreaField && activeBuildingSource.hasFootprintArea
          ? parseFiniteNum(props[bldgMapping.footprintAreaField])
          : poly
            ? safeAreaM2(poly)
            : null;
      const totalBuiltM2 =
        bldgMapping.totalBuiltAreaField && activeBuildingSource.hasTotalBuiltArea
          ? parseFiniteNum(props[bldgMapping.totalBuiltAreaField])
          : null;
      const computableM2 =
        bldgMapping.computableAreaField && activeBuildingSource.hasReliableComputableArea
          ? parseFiniteNum(props[bldgMapping.computableAreaField])
          : null;

      if (cadCode) {
        const list = bldgByCadCode.get(cadCode) ?? [];
        list.push(f);
        bldgByCadCode.set(cadCode, list);
      }
      bldgGeoIndex.push({
        id,
        feature: f,
        poly,
        center,
        bbox,
        cadCode,
        footprintM2,
        totalBuiltM2,
        computableM2,
      });
    }
  }

  // Rastreia edificações associadas a múltiplos lotes
  const bldgToLots = new Map<string, {matchedLots: Set<string>; computableM2: number | null}>();

  const lots: ParcelCapacityResult[] = [];
  const overlaps: ParcelOverlapDiagnostic[] = [];
  let residualSliversExcludedCount = 0;
  let invalidLotGeometriesCount = 0;
  let lotsWithAreaDivergenceCount = 0;
  let lotsCrossingNeighborhoodCount = 0;
  let lotsWithUncoveredZoningCount = 0;
  let lotsWithOverlappingZonesCount = 0;
  let lotsWithComputableAreaCount = 0;
  let lotsWithNegativeRemainingCount = 0;

  for (let i = 0; i < parcels.length; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Cálculo urbanístico cancelado.', 'AbortError');
    }
    if (i > 0 && i % chunkSize === 0) {
      onProgress?.({
        active: true,
        stage: `Calculando potencial construtivo (${i}/${parcels.length} lotes)...`,
        percent: Math.round((i / parcels.length) * 100),
      });
      await yieldFrame();
    }

    const lot = parcels[i];
    const lotWarnings: string[] = [];
    const lotInvalid = hasInvalidTopology(lot.geometry);
    if (lotInvalid) {
      invalidLotGeometriesCount += 1;
      lotWarnings.push('Geometria do lote contém autointerseções (verificar topologia).');
    }

    const effectiveAreaM2 = lot.geometricAreaM2 > 0 ? lot.geometricAreaM2 : (lot.officialAreaM2 ?? 0);
    let areaDivergencePct: number | null = null;
    if (lot.officialAreaM2 && lot.officialAreaM2 > 0 && lot.geometricAreaM2 > 0) {
      areaDivergencePct =
        ((lot.geometricAreaM2 - lot.officialAreaM2) / lot.officialAreaM2) * 100;
      if (Math.abs(areaDivergencePct) > AREA_DIVERGENCE_WARNING_PCT) {
        lotsWithAreaDivergenceCount += 1;
        lotWarnings.push(
          `Divergência de ${areaDivergencePct.toFixed(1)}% entre área geométrica (${lot.geometricAreaM2.toFixed(1)} m²) e oficial (${lot.officialAreaM2.toFixed(1)} m²).`,
        );
      }
    }

    // Verifica travessia de limites de bairro
    let crossesNeighborhoodBoundary = false;
    let nbHitCount = 0;
    for (const nb of nbGeoms) {
      if (!boxesOverlap(lot.bbox, nb.bbox)) continue;
      const inter = safeIntersectPoly(lot.geometry, nb.geom);
      if (inter && safeAreaM2(inter) >= MIN_PORTION_AREA_M2) {
        nbHitCount += 1;
        if (nbHitCount >= 2) {
          crossesNeighborhoodBoundary = true;
          break;
        }
      }
    }
    if (crossesNeighborhoodBoundary) {
      lotsCrossingNeighborhoodCount += 1;
      lotWarnings.push(
        `Lote atravessa limites de mais de um bairro; agregado integralmente em "${lot.neighborhoodName ?? 'Indefinido'}" para evitar dupla contagem.`,
      );
    }

    // Interseção lote × zoneamento com detecção de sobreposição sem dupla contagem
    const rawZoneHits: Array<{
      code: string;
      normCode: string;
      name: string;
      geom: Feature<Polygon | MultiPolygon>;
      areaM2: number;
    }> = [];
    let sumRawZoneArea = 0;
    let coveredUnion: Feature<Polygon | MultiPolygon> | null = null;

    for (const z of zones) {
      if (!boxesOverlap(lot.bbox, z.bbox)) continue;
      const inter = safeIntersectPoly(lot.geometry, z.geom);
      if (!inter) continue;
      const areaM2 = safeAreaM2(inter);
      if (areaM2 < MIN_PORTION_AREA_M2) {
        if (areaM2 > 0) residualSliversExcludedCount += 1;
        continue;
      }
      rawZoneHits.push({
        code: z.code,
        normCode: z.normCode,
        name: z.name,
        geom: inter,
        areaM2,
      });
      sumRawZoneArea += areaM2;
      coveredUnion = coveredUnion ? safeUnionPoly(coveredUnion, inter) : inter;
    }

    const coveredUnionArea = coveredUnion ? Math.min(effectiveAreaM2, safeAreaM2(coveredUnion)) : 0;
    const rawOverlapArea = Math.max(0, sumRawZoneArea - coveredUnionArea);
    const hasZoneOverlap = rawOverlapArea > MIN_PORTION_AREA_M2;
    if (hasZoneOverlap) {
      lotsWithOverlappingZonesCount += 1;
      overlaps.push({
        lotId: lot.lotId,
        cadastralCode: lot.cadastralCode,
        zonesInvolved: rawZoneHits.map((h) => h.code),
        overlapAreaM2: Number(rawOverlapArea.toFixed(2)),
      });
      lotWarnings.push(
        `Sobreposição de ${rawOverlapArea.toFixed(1)} m² entre zonas incidentes (${rawZoneHits.map((h) => h.code).join(', ')}). Áreas normalizadas para evitar dupla contagem.`,
      );
    }

    // Normaliza porções em caso de sobreposição de zonas para não duplicar área
    const normalizer =
      hasZoneOverlap && sumRawZoneArea > 0 ? coveredUnionArea / sumRawZoneArea : 1;

    const uncoveredAreaM2 = Math.max(0, effectiveAreaM2 - coveredUnionArea);
    const uncoveredPct = effectiveAreaM2 > 0 ? (uncoveredAreaM2 / effectiveAreaM2) * 100 : 0;
    if (uncoveredAreaM2 > MIN_PORTION_AREA_M2) {
      lotsWithUncoveredZoningCount += 1;
      lotWarnings.push(
        `${uncoveredAreaM2.toFixed(1)} m² (${uncoveredPct.toFixed(1)}%) do lote sem cobertura de zoneamento.`,
      );
    }

    const portionsByCode = new Map<string, ParcelZonePortion>();
    let hasMissingParams = rawZoneHits.length === 0 || uncoveredAreaM2 > MIN_PORTION_AREA_M2;
    let hasSpecialRestrictions = false;
    const lawSet = new Set<string>();

    for (const h of rawZoneHits) {
      const effectivePortionArea = h.areaM2 * normalizer;
      const param = zoneParamMap.get(h.normCode);
      const caBasico = param?.caBasico ?? null;
      const caMaximo = param?.caMaximo ?? null;
      const sourceLaw = param?.sourceLaw ?? 'Parâmetros ausentes para esta zona';
      const valStatus = param?.validationStatus ?? 'pending-official-params';
      lawSet.add(sourceLaw);
      if (param?.zeiu || param?.restrictions) hasSpecialRestrictions = true;
      if (caBasico === null && caMaximo === null) {
        hasMissingParams = true;
      }

      const prev = portionsByCode.get(h.normCode);
      if (prev) {
        prev.intersectionAreaM2 += effectivePortionArea;
        prev.percentOfLot = effectiveAreaM2 > 0 ? (prev.intersectionAreaM2 / effectiveAreaM2) * 100 : 0;
        prev.potentialBasicM2 =
          caBasico !== null ? prev.intersectionAreaM2 * caBasico : prev.potentialBasicM2;
        prev.potentialMaxM2 =
          caMaximo !== null ? prev.intersectionAreaM2 * caMaximo : prev.potentialMaxM2;
      } else {
        portionsByCode.set(h.normCode, {
          zoneCode: h.code,
          zoneName: param?.zoneName ?? h.name,
          intersectionAreaM2: effectivePortionArea,
          percentOfLot: effectiveAreaM2 > 0 ? (effectivePortionArea / effectiveAreaM2) * 100 : 0,
          caBasico,
          caMaximo,
          potentialBasicM2: caBasico !== null ? effectivePortionArea * caBasico : null,
          potentialMaxM2: caMaximo !== null ? effectivePortionArea * caMaximo : null,
          sourceLaw,
          validationStatus: valStatus,
          ...(includePortionGeometries ? {geometry: h.geom} : {}),
        });
      }
    }

    // Fase 9.2.2: quando a matriz normativa condicional é fornecida, avalia regras por porção
    let normativeEvaluation = normativeRulesMatrix
      ? evaluateLotNormativeRules({
          lotId: lot.lotId,
          lotAreaM2: effectiveAreaM2,
          portions: Array.from(portionsByCode.values()).map((p) => ({
            zoneCode: p.zoneCode,
            intersectionAreaM2: p.intersectionAreaM2,
            percentOfLot: p.percentOfLot,
            zeiu: zoneParamMap.get(normalizeCode(p.zoneCode))?.zeiu ?? null,
          })),
          matrix: normativeRulesMatrix,
          mode: parameterTable.mode,
          useCategory,
          roadHierarchy,
          referenceDate: normativeReferenceDate,
          annex15Table,
          consideredHeightM,
          over90mPolicyOverride,
        })
      : undefined;

    if (normativeEvaluation && parameterTable.mode === 'normative') {
      hasMissingParams =
        rawZoneHits.length === 0 ||
        uncoveredAreaM2 > MIN_PORTION_AREA_M2 ||
        normativeEvaluation.overallStatus !== 'calculated';
      if (normativeEvaluation.conflicts.length > 0) {
        lotWarnings.push(...normativeEvaluation.conflicts);
      }
      if (normativeEvaluation.overallStatus !== 'calculated') {
        lotWarnings.push(`Requer validação normativa (${normativeEvaluation.overallStatus}).`);
      }
      lawSet.clear();
      for (const src of normativeEvaluation.legalSources) lawSet.add(src);
    }

    const zonePortions = Array.from(portionsByCode.values()).map((p) => {
      const rulePortion = normativeEvaluation?.portions.find(
        (rp) => normalizeCode(rp.zoneCode) === normalizeCode(p.zoneCode),
      );
      if (rulePortion && parameterTable.mode === 'normative') {
        const mappedStatus: ParcelZonePortion['validationStatus'] =
          rulePortion.status === 'calculated'
            ? 'official-validated'
            : 'pending-official-params';
        return {
          ...p,
          caBasico: rulePortion.caBasico,
          caMaximo: rulePortion.caMaximo,
          potentialBasicM2: rulePortion.potentialBasicM2,
          potentialMaxM2: rulePortion.potentialMaxM2,
          sourceLaw: rulePortion.legalSourceSummary,
          validationStatus: mappedStatus,
          ruleId: rulePortion.selectedRuleId,
          normativeDecisionStatus: rulePortion.status,
          legalReference: rulePortion.legalSourceSummary,
          effectivePeriodLabel: rulePortion.effectivePeriodLabel,
          intersectionAreaM2: Number(p.intersectionAreaM2.toFixed(2)),
          percentOfLot: Number(p.percentOfLot.toFixed(2)),
        };
      }
      return {
        ...p,
        intersectionAreaM2: Number(p.intersectionAreaM2.toFixed(2)),
        percentOfLot: Number(p.percentOfLot.toFixed(2)),
        potentialBasicM2:
          p.potentialBasicM2 !== null ? Number(p.potentialBasicM2.toFixed(2)) : null,
        potentialMaxM2:
          p.potentialMaxM2 !== null ? Number(p.potentialMaxM2.toFixed(2)) : null,
        ...(rulePortion
          ? {
              ruleId: rulePortion.selectedRuleId,
              normativeDecisionStatus: rulePortion.status,
              legalReference: rulePortion.legalSourceSummary,
              effectivePeriodLabel: rulePortion.effectivePeriodLabel,
            }
          : {}),
      };
    });

    const hasAnyBasic = zonePortions.some((p) => p.potentialBasicM2 !== null);
    const hasAnyMax = zonePortions.some((p) => p.potentialMaxM2 !== null);
    const allPortionsHaveBasic =
      zonePortions.length > 0 && zonePortions.every((p) => p.potentialBasicM2 !== null);
    const allPortionsHaveMax =
      zonePortions.length > 0 && zonePortions.every((p) => p.potentialMaxM2 !== null);

    const potentialBasicM2 =
      allPortionsHaveBasic && uncoveredAreaM2 <= MIN_PORTION_AREA_M2
        ? Number(zonePortions.reduce((s, p) => s + (p.potentialBasicM2 ?? 0), 0).toFixed(2))
        : hasAnyBasic
          ? Number(zonePortions.reduce((s, p) => s + (p.potentialBasicM2 ?? 0), 0).toFixed(2))
          : null;
    const potentialMaxM2 =
      allPortionsHaveMax && uncoveredAreaM2 <= MIN_PORTION_AREA_M2
        ? Number(zonePortions.reduce((s, p) => s + (p.potentialMaxM2 ?? 0), 0).toFixed(2))
        : hasAnyMax
          ? Number(zonePortions.reduce((s, p) => s + (p.potentialMaxM2 ?? 0), 0).toFixed(2))
          : null;

    if (uncoveredAreaM2 > MIN_PORTION_AREA_M2) {
      lotWarnings.push(
        `Área sem zoneamento: ${uncoveredAreaM2.toFixed(1)} m² (${uncoveredPct.toFixed(1)}% do lote).`,
      );
    }
    if (hasAnyMax && (!allPortionsHaveMax || uncoveredAreaM2 > MIN_PORTION_AREA_M2)) {
      lotWarnings.push(
        'Cálculo parcial: nem toda a área do lote possui coeficiente de aproveitamento definido.',
      );
    }
    if (hasSpecialRestrictions) {
      lotWarnings.push(
        'Zona sujeita a diretrizes especiais (ex.: ZEIU ou restrições específicas). Potencial teórico não equivale a direito construtivo assegurado.',
      );
    }
    if (parameterTable.mode === 'simulation' && hasAnyMax) {
      lotWarnings.push('Resultado calculado em modo SIMULAÇÃO (parâmetros hipotéticos).');
    }

    const weightedCaBasic =
      potentialBasicM2 !== null && effectiveAreaM2 > 0
        ? Number((potentialBasicM2 / effectiveAreaM2).toFixed(4))
        : null;
    const weightedCaMax =
      potentialMaxM2 !== null && effectiveAreaM2 > 0
        ? Number((potentialMaxM2 / effectiveAreaM2).toFixed(4))
        : null;

    // Associação de edificações ao lote
    const matchedBldgs: typeof bldgGeoIndex = [];
    const lotCadNorm = lot.cadastralCode ? normalizeCode(lot.cadastralCode) : '';
    if (activeBuildingSource && bldgMapping) {
      if (activeBuildingSource.hasCadastralLotKey && lotCadNorm) {
        const byKey = bldgGeoIndex.filter((b) => b.cadCode === lotCadNorm);
        matchedBldgs.push(...byKey);
      } else {
        // Somente associação espacial auditável quando não existe chave cadastral
        for (const b of bldgGeoIndex) {
          if (b.bbox && !boxesOverlap(lot.bbox, b.bbox)) continue;
          if (!b.center) continue;
          try {
            if (turf.booleanPointInPolygon(b.center, lot.geometry)) {
              matchedBldgs.push(b);
            } else if (b.poly) {
              const inter = safeIntersectPoly(lot.geometry, b.poly);
              if (inter && safeAreaM2(inter) >= 1) {
                matchedBldgs.push(b);
              }
            }
          } catch {
            // ignora geometria inválida
          }
        }
      }
    }

    for (const mb of matchedBldgs) {
      const entry = bldgToLots.get(mb.id) ?? {
        matchedLots: new Set<string>(),
        computableM2: mb.computableM2,
      };
      entry.matchedLots.add(lot.lotId);
      bldgToLots.set(mb.id, entry);
    }

    let footprintSum = 0;
    let hasFootprintVal = false;
    let totalBuiltSum = 0;
    let hasTotalBuiltVal = false;
    let computableSum = 0;
    let hasComputableVal = false;

    for (const mb of matchedBldgs) {
      if (mb.footprintM2 !== null) {
        footprintSum += mb.footprintM2;
        hasFootprintVal = true;
      }
      if (mb.totalBuiltM2 !== null) {
        totalBuiltSum += mb.totalBuiltM2;
        hasTotalBuiltVal = true;
      }
      if (mb.computableM2 !== null) {
        computableSum += mb.computableM2;
        hasComputableVal = true;
      }
    }

    const reliableComputable =
      activeBuildingSource?.hasReliableComputableArea && hasComputableVal
        ? Number(computableSum.toFixed(2))
        : null;

    if (reliableComputable !== null) {
      lotsWithComputableAreaCount += 1;
    }

    const potentialRemainingM2 =
      potentialMaxM2 !== null && reliableComputable !== null
        ? Number((potentialMaxM2 - reliableComputable).toFixed(2))
        : null;

    if (potentialRemainingM2 !== null && potentialRemainingM2 < 0) {
      lotsWithNegativeRemainingCount += 1;
      lotWarnings.push(
        `Potencial remanescente negativo (${potentialRemainingM2.toFixed(2)} m²): área construída computável existente excede o potencial máximo teórico.`,
      );
    }

    const utilizationPct =
      potentialMaxM2 !== null && potentialMaxM2 > 0 && reliableComputable !== null
        ? Number(((reliableComputable / potentialMaxM2) * 100).toFixed(2))
        : null;

    const computableAreaSourceNote = !activeBuildingSource
      ? 'Nenhuma fonte de edificações selecionada.'
      : activeBuildingSource.hasReliableComputableArea
        ? reliableComputable !== null
          ? `Área computável lida da fonte "${activeBuildingSource.label}".`
          : 'Fonte possui campo de área computável, mas sem registro associado a este lote.'
        : 'Fonte sem área construída computável confiável (cotaMDS e área de implantação não são convertidas em área construída).';

    lots.push({
      lotId: lot.lotId,
      objectId: lot.objectId,
      cadastralCode: lot.cadastralCode,
      officialAreaM2: lot.officialAreaM2,
      geometricAreaM2: Number(lot.geometricAreaM2.toFixed(2)),
      effectiveAreaM2: Number(effectiveAreaM2.toFixed(2)),
      areaDivergencePct: areaDivergencePct !== null ? Number(areaDivergencePct.toFixed(2)) : null,
      neighborhoodId: lot.neighborhoodId,
      neighborhoodName: lot.neighborhoodName,
      crossesNeighborhoodBoundary,
      blockId: lot.blockId,
      blockCode: lot.blockCode,
      zonePortions,
      zoneCodesSummary:
        zonePortions.length > 0
          ? zonePortions.map((p) => p.zoneCode).join(' + ')
          : 'Sem zoneamento',
      hasMultipleZones: zonePortions.length > 1,
      hasZoneOverlap,
      zoneOverlapAreaM2: Number(rawOverlapArea.toFixed(2)),
      uncoveredAreaM2: Number(uncoveredAreaM2.toFixed(2)),
      uncoveredPct: Number(uncoveredPct.toFixed(2)),
      hasInvalidGeometry: lotInvalid,
      weightedCaBasic,
      weightedCaMax,
      potentialBasicM2,
      potentialMaxM2,
      buildingSourceUsed: activeBuildingSource?.sourceType ?? null,
      buildingCountMatched: matchedBldgs.length,
      buildingFootprintAreaM2: hasFootprintVal ? Number(footprintSum.toFixed(2)) : null,
      totalBuiltAreaM2: hasTotalBuiltVal ? Number(totalBuiltSum.toFixed(2)) : null,
      computableBuiltAreaM2: reliableComputable,
      computableAreaSourceNote,
      potentialRemainingM2,
      utilizationPct,
      parameterMode: parameterTable.mode,
      status: classifyStatus({
        parameterMode: parameterTable.mode,
        hasMissingParams,
        potentialMaxM2,
        potentialRemainingM2,
        hasComputable: reliableComputable !== null,
      }),
      sourceLawSummary: Array.from(lawSet).join('; ') || 'Pendente',
      hasMissingParams,
      hasSpecialRestrictions,
      warnings: lotWarnings,
      geometry: lot.geometry,
      bbox: lot.bbox,
      ...(normativeEvaluation
        ? {
            normativeEvaluation,
            volumetryPreparation: buildPreliminaryVolumetryEnvelope({
              lotId: lot.lotId,
              landAreaM2: effectiveAreaM2,
              potentialMaxTheoreticalM2: potentialMaxM2,
              evaluation: normativeEvaluation,
              lotGeometryRef: `lot:${lot.lotId}`,
              consideredHeightM,
            }),
            reacPreparation: buildLotReacPreparation({
              lotId: lot.lotId,
              ordinaryPotentialMaxM2: potentialMaxM2,
              ordinaryPotentialRemainingM2: potentialRemainingM2,
              hasZeiu1Reference: zonePortions.some((zp) =>
                String(zoneParamMap.get(normalizeCode(zp.zoneCode))?.zeiu ?? '')
                  .toUpperCase()
                  .includes('ZEIU 1'),
              ),
            }),
          }
        : {}),
    });
  }

  // Diagnostica edificações associadas a múltiplos lotes
  const multiLotBuildings: BuildingMultiLotDiagnostic[] = [];
  for (const [buildingId, info] of bldgToLots.entries()) {
    if (info.matchedLots.size > 1) {
      multiLotBuildings.push({
        buildingId,
        sourceType: activeBuildingSource?.sourceType ?? 'pmv-public',
        matchedLotIds: Array.from(info.matchedLots),
        computableAreaM2: info.computableM2,
        note: 'Edificação cruza múltiplos lotes; verificar se há remembramento cadastral antes de consolidar potencial remanescente.',
      });
    }
  }

  const sourceConflicts = detectBuildingSourceConflicts(
    secondaryPublicBuildingSource,
    activeBuildingSource?.sourceType !== 'pmv-public' ? activeBuildingSource : null,
  );

  // Agregação por Quadra (sem dupla contagem)
  const blockMap = new Map<string, ParcelCapacityResult[]>();
  for (const l of lots) {
    const key = l.blockCode || 'SEM-QUADRA';
    const arr = blockMap.get(key) ?? [];
    arr.push(l);
    blockMap.set(key, arr);
  }
  const blocks: BlockCapacityResult[] = Array.from(blockMap.entries()).map(([blockCode, list]) => {
    const agg = aggregateLotsList(list, parameterTable.mode);
    return {
      blockId: list[0]?.blockId ?? blockCode,
      blockCode,
      neighborhoodName: list[0]?.neighborhoodName ?? null,
      ...agg,
    };
  });

  // Agregação por Bairro (integrada com IBGE 2022)
  const nbDemoMap = new Map<string, NeighborhoodDemographyIndicator>();
  for (const ind of demographyIndicators) {
    nbDemoMap.set(normalizeCode(ind.neighborhoodName), ind);
    nbDemoMap.set(normalizeCode(ind.neighborhoodId), ind);
    if (ind.officialCode) nbDemoMap.set(normalizeCode(ind.officialCode), ind);
  }

  const nbMap = new Map<string, ParcelCapacityResult[]>();
  for (const l of lots) {
    const key = l.neighborhoodName || 'SEM-BAIRRO';
    const arr = nbMap.get(key) ?? [];
    arr.push(l);
    nbMap.set(key, arr);
  }

  const neighborhoods: NeighborhoodCapacityResult[] = Array.from(nbMap.entries()).map(
    ([nbName, list]) => {
      const agg = aggregateLotsList(list, parameterTable.mode);
      const demo =
        nbDemoMap.get(normalizeCode(nbName)) ??
        (list[0]?.neighborhoodId ? nbDemoMap.get(normalizeCode(list[0].neighborhoodId)) : undefined);
      const pop = demo?.estimatedPopulation ?? null;
      const dom = demo?.estimatedHouseholds ?? null;
      const dens = demo?.demographicDensityHabKm2 ?? null;
      const popPer1k =
        pop !== null && agg.potentialMaxM2 !== null && agg.potentialMaxM2 > 0
          ? Number(((pop / agg.potentialMaxM2) * 1000).toFixed(3))
          : null;
      const potPerRes =
        pop !== null && pop > 0 && agg.potentialMaxM2 !== null
          ? Number((agg.potentialMaxM2 / pop).toFixed(2))
          : null;

      return {
        neighborhoodId: list[0]?.neighborhoodId ?? nbName,
        neighborhoodName: nbName,
        ...agg,
        ibgeEstimatedPopulation2022: pop,
        ibgeHouseholds2022: dom,
        ibgeDensityHabKm2: dens,
        populationPer1000m2PotentialMax: popPer1k,
        potentialMaxPerResidentM2: potPerRes,
        phase93DensificationReady: {
          status: 'prepared-not-implemented',
          requiresResidentialShareParam: true,
          requiresAvgUnitAreaParam: true,
          requiresAvgResidentsPerHouseholdParam: true,
        },
      };
    },
  );

  const globalAgg = aggregateLotsList(lots, parameterTable.mode);
  const validCalculationLotsCount = lots.filter(
    (l) => !l.hasMissingParams && l.potentialMaxM2 !== null,
  ).length;
  const missingParamsLotsCount = lots.filter((l) => l.hasMissingParams).length;
  const multiZoneLotsCount = lots.filter((l) => l.hasMultipleZones).length;

  const warnings: string[] = [];
  if (parameterTable.mode === 'simulation') {
    warnings.push(
      'Análise executada em MODO SIMULAÇÃO (coeficientes hipotéticos definidos pelo usuário). Não constitui parâmetro oficial nem direito construtivo.',
    );
  }
  if (missingParamsLotsCount > 0) {
    warnings.push(
      `${missingParamsLotsCount} de ${lots.length} lote(s) possuem parâmetros urbanísticos ausentes ou área sem zoneamento.`,
    );
  }
  if (!activeBuildingSource?.hasReliableComputableArea) {
    warnings.push(
      'Área construída computável indisponível na fonte ativa de edificações; o potencial remanescente está mantido como não calculável.',
    );
  }
  if (multiLotBuildings.length > 0) {
    warnings.push(
      `${multiLotBuildings.length} edificação(ões) cruzam mais de um lote (verifique a auditoria de remembramento).`,
    );
  }
  if (sourceConflicts.length > 0) {
    warnings.push(
      `${sourceConflicts.length} conflito(s) de contagem entre base pública e institucional detectados (sem mescla automática).`,
    );
  }

  onProgress?.({active: false, stage: 'Análise urbanística concluída.', percent: 100});

  return {
    lots,
    blocks,
    neighborhoods,
    audit: {
      computedAt: new Date().toISOString(),
      parameterMode: parameterTable.mode,
      parameterTableLabel: parameterTable.label,
      parameterTableVersion: parameterTable.version,
      buildingSourceActive: activeBuildingSource?.sourceType ?? 'pmv-public',
      buildingSourceLabel: activeBuildingSource?.label ?? 'Nenhuma fonte de edificações',
      buildingDataRestricted: Boolean(activeBuildingSource?.isRestrictedInstitutionalData),
      totalLotsAnalyzed: lots.length,
      validCalculationLotsCount,
      missingParamsLotsCount,
      multiZoneLotsCount,
      lotsCrossingNeighborhoodCount,
      lotsWithUncoveredZoningCount,
      lotsWithOverlappingZonesCount,
      invalidLotGeometriesCount,
      invalidZoneGeometriesCount,
      lotsWithAreaDivergenceCount,
      residualSliversExcludedCount,
      lotsWithComputableAreaCount,
      lotsWithNegativeRemainingCount,
      multiLotBuildingsCount: multiLotBuildings.length,
      sourceConflictsCount: sourceConflicts.length,
      overlaps,
      multiLotBuildings,
      sourceConflicts,
      warnings,
    },
    totals: {
      lotCount: lots.length,
      totalLandAreaM2: globalAgg.totalLandAreaM2,
      areaByZoneM2: globalAgg.areaByZoneM2,
      potentialBasicM2: globalAgg.potentialBasicM2,
      potentialMaxM2: globalAgg.potentialMaxM2,
      computableBuiltAreaM2: globalAgg.computableBuiltAreaM2,
      potentialRemainingM2: globalAgg.potentialRemainingM2,
      weightedCaMax: globalAgg.weightedCaMax,
    },
  };
}

function aggregateLotsList(list: ParcelCapacityResult[], mode: UrbanParameterTable['mode']) {
  const areaByZoneM2: Record<string, number> = {};
  let totalLandAreaM2 = 0;
  let sumBasic = 0;
  let hasBasic = false;
  let sumMax = 0;
  let hasMax = false;
  let sumComp = 0;
  let hasComp = false;
  let sumRem = 0;
  let hasRem = false;
  let validLotsCount = 0;
  let missingParamsLotsCount = 0;
  let multiZoneLotsCount = 0;

  for (const l of list) {
    totalLandAreaM2 += l.effectiveAreaM2;
    for (const zp of l.zonePortions) {
      areaByZoneM2[zp.zoneCode] = Number(
        ((areaByZoneM2[zp.zoneCode] ?? 0) + zp.intersectionAreaM2).toFixed(2),
      );
    }
    if (l.potentialBasicM2 !== null) {
      sumBasic += l.potentialBasicM2;
      hasBasic = true;
    }
    if (l.potentialMaxM2 !== null) {
      sumMax += l.potentialMaxM2;
      hasMax = true;
    }
    if (l.computableBuiltAreaM2 !== null) {
      sumComp += l.computableBuiltAreaM2;
      hasComp = true;
    }
    if (l.potentialRemainingM2 !== null) {
      sumRem += l.potentialRemainingM2;
      hasRem = true;
    }
    if (!l.hasMissingParams && l.potentialMaxM2 !== null) validLotsCount += 1;
    if (l.hasMissingParams) missingParamsLotsCount += 1;
    if (l.hasMultipleZones) multiZoneLotsCount += 1;
  }

  const potentialBasicM2 = hasBasic ? Number(sumBasic.toFixed(2)) : null;
  const potentialMaxM2 = hasMax ? Number(sumMax.toFixed(2)) : null;
  const computableBuiltAreaM2 = hasComp ? Number(sumComp.toFixed(2)) : null;
  const potentialRemainingM2 = hasRem ? Number(sumRem.toFixed(2)) : null;
  const weightedCaMax =
    potentialMaxM2 !== null && totalLandAreaM2 > 0
      ? Number((potentialMaxM2 / totalLandAreaM2).toFixed(4))
      : null;
  const utilizationPct =
    potentialMaxM2 !== null && potentialMaxM2 > 0 && computableBuiltAreaM2 !== null
      ? Number(((computableBuiltAreaM2 / potentialMaxM2) * 100).toFixed(2))
      : null;

  return {
    lotCount: list.length,
    totalLandAreaM2: Number(totalLandAreaM2.toFixed(2)),
    areaByZoneM2,
    potentialBasicM2,
    potentialMaxM2,
    computableBuiltAreaM2,
    potentialRemainingM2,
    weightedCaMax,
    utilizationPct,
    validLotsCount,
    validLotsPct: list.length > 0 ? Number(((validLotsCount / list.length) * 100).toFixed(1)) : 0,
    missingParamsLotsCount,
    multiZoneLotsCount,
    status: classifyStatus({
      parameterMode: mode,
      hasMissingParams: missingParamsLotsCount > 0 && !hasMax,
      potentialMaxM2,
      potentialRemainingM2,
      hasComputable: hasComp,
    }),
  };
}

/**
 * Calcula potencial na Área de Estudo diferenciando rigorosamente:
 * - Lotes inteiros que intersectam a Área de Estudo.
 * - Recorte proporcional à fração de área de cada lote contida na Área de Estudo.
 */
export function computeStudyAreaCapacity(
  studyFeature: Feature<Geometry>,
  analysis: UrbanCapacityAnalysisResult,
): StudyAreaCapacityResult | null {
  const studyPoly = toPolyFeature(studyFeature);
  if (!studyPoly) return null;
  const studyAreaM2 = safeAreaM2(studyPoly);
  const studyBbox = safeBbox(studyPoly);

  const wholeLots: ParcelCapacityResult[] = [];
  let clippedLandAreaM2 = 0;
  let clippedBasic = 0;
  let hasBasic = false;
  let clippedMax = 0;
  let hasMax = false;
  let clippedComp = 0;
  let hasComp = false;
  let clippedRem = 0;
  let hasRem = false;

  for (const lot of analysis.lots) {
    if (!boxesOverlap(studyBbox, lot.bbox)) continue;
    const inter = safeIntersectPoly(studyPoly, lot.geometry);
    if (!inter) continue;
    const interArea = safeAreaM2(inter);
    if (interArea < MIN_PORTION_AREA_M2) continue;

    wholeLots.push(lot);
    const ratio = lot.effectiveAreaM2 > 0 ? Math.min(1, interArea / lot.effectiveAreaM2) : 0;
    clippedLandAreaM2 += interArea;
    if (lot.potentialBasicM2 !== null) {
      clippedBasic += lot.potentialBasicM2 * ratio;
      hasBasic = true;
    }
    if (lot.potentialMaxM2 !== null) {
      clippedMax += lot.potentialMaxM2 * ratio;
      hasMax = true;
    }
    if (lot.computableBuiltAreaM2 !== null) {
      clippedComp += lot.computableBuiltAreaM2 * ratio;
      hasComp = true;
    }
    if (lot.potentialRemainingM2 !== null) {
      clippedRem += lot.potentialRemainingM2 * ratio;
      hasRem = true;
    }
  }

  const wholeAgg = aggregateLotsList(wholeLots, analysis.audit.parameterMode);
  const warnings: string[] = [];
  if (wholeLots.length > 0 && clippedLandAreaM2 < wholeAgg.totalLandAreaM2 * 0.99) {
    warnings.push(
      'Há lotes parcialmente cortados pela Área de Estudo: o modo "Lotes inteiros" inclui toda a área cadastral; o modo "Recorte proporcional" pondera somente a fração interna.',
    );
  }

  return {
    computedAt: new Date().toISOString(),
    studyAreaM2: Number(studyAreaM2.toFixed(2)),
    wholeLotsMode: {
      lotCount: wholeAgg.lotCount,
      totalLandAreaM2: wholeAgg.totalLandAreaM2,
      potentialBasicM2: wholeAgg.potentialBasicM2,
      potentialMaxM2: wholeAgg.potentialMaxM2,
      computableBuiltAreaM2: wholeAgg.computableBuiltAreaM2,
      potentialRemainingM2: wholeAgg.potentialRemainingM2,
      validLotsPct: wholeAgg.validLotsPct,
      missingParamsLotsCount: wholeAgg.missingParamsLotsCount,
      multiZoneLotsCount: wholeAgg.multiZoneLotsCount,
      areaByZoneM2: wholeAgg.areaByZoneM2,
    },
    clippedProportionalMode: {
      lotCount: wholeLots.length,
      clippedLandAreaM2: Number(clippedLandAreaM2.toFixed(2)),
      potentialBasicM2: hasBasic ? Number(clippedBasic.toFixed(2)) : null,
      potentialMaxM2: hasMax ? Number(clippedMax.toFixed(2)) : null,
      computableBuiltAreaM2: hasComp ? Number(clippedComp.toFixed(2)) : null,
      potentialRemainingM2: hasRem ? Number(clippedRem.toFixed(2)) : null,
    },
    warnings,
  };
}

export function compareUrbanScenarios(
  base: UrbanCapacityScenario,
  compare: UrbanCapacityScenario,
): UrbanScenarioComparison {
  const diffOpt = (a: number | null, b: number | null) =>
    a !== null && b !== null ? Number((b - a).toFixed(2)) : null;
  const pctOpt = (a: number | null, b: number | null) =>
    a !== null && b !== null && Math.abs(a) > 0.001
      ? Number((((b - a) / a) * 100).toFixed(2))
      : null;

  return {
    baseScenarioId: base.id,
    compareScenarioId: compare.id,
    baseName: base.name,
    compareName: compare.name,
    diffLandAreaM2: Number(
      (compare.result.totals.totalLandAreaM2 - base.result.totals.totalLandAreaM2).toFixed(2),
    ),
    diffPotentialBasicM2: diffOpt(
      base.result.totals.potentialBasicM2,
      compare.result.totals.potentialBasicM2,
    ),
    diffPotentialBasicPct: pctOpt(
      base.result.totals.potentialBasicM2,
      compare.result.totals.potentialBasicM2,
    ),
    diffPotentialMaxM2: diffOpt(
      base.result.totals.potentialMaxM2,
      compare.result.totals.potentialMaxM2,
    ),
    diffPotentialMaxPct: pctOpt(
      base.result.totals.potentialMaxM2,
      compare.result.totals.potentialMaxM2,
    ),
    diffPotentialRemainingM2: diffOpt(
      base.result.totals.potentialRemainingM2,
      compare.result.totals.potentialRemainingM2,
    ),
    diffPotentialRemainingPct: pctOpt(
      base.result.totals.potentialRemainingM2,
      compare.result.totals.potentialRemainingM2,
    ),
    diffMissingParamsLots:
      compare.result.audit.missingParamsLotsCount - base.result.audit.missingParamsLotsCount,
  };
}

function getMetricValue(
  item: {
    potentialMaxM2: number | null;
    potentialBasicM2: number | null;
    potentialRemainingM2: number | null;
    weightedCaMax: number | null;
    computableBuiltAreaM2: number | null;
    utilizationPct: number | null;
    missingParamsLotsCount?: number;
    hasMissingParams?: boolean;
  },
  metric: UrbanCapacityMetric,
): number | null {
  switch (metric) {
    case 'potentialMax':
      return item.potentialMaxM2;
    case 'potentialBasic':
      return item.potentialBasicM2;
    case 'potentialRemaining':
      return item.potentialRemainingM2;
    case 'weightedCa':
      return item.weightedCaMax;
    case 'computableArea':
      return item.computableBuiltAreaM2;
    case 'utilizationPct':
      return item.utilizationPct;
    case 'missingParamsCount':
      return item.missingParamsLotsCount !== undefined
        ? item.missingParamsLotsCount
        : item.hasMissingParams
          ? 1
          : 0;
  }
}

export function getUrbanMetricUnitLabel(metric: UrbanCapacityMetric): string {
  switch (metric) {
    case 'potentialMax':
    case 'potentialBasic':
    case 'potentialRemaining':
    case 'computableArea':
      return 'm²';
    case 'weightedCa':
      return 'CA';
    case 'utilizationPct':
      return '%';
    case 'missingParamsCount':
      return 'lote(s)';
  }
}

export function classifyUrbanCapacity(
  analysis: UrbanCapacityAnalysisResult,
  config: UrbanCapacityThematicConfig,
): UrbanCapacityClassificationResult {
  const unitLabel = getUrbanMetricUnitLabel(config.metric);
  const featureColors: Record<string, string> = {};
  const isSimulation = analysis.audit.parameterMode === 'simulation';

  const items: Array<{id: string; value: number | null; notCalc: boolean}> =
    config.unit === 'lots'
      ? analysis.lots.map((l) => ({
          id: l.lotId,
          value: getMetricValue(l, config.metric),
          notCalc:
            (config.metric === 'potentialRemaining' ||
              config.metric === 'computableArea' ||
              config.metric === 'utilizationPct') &&
            l.computableBuiltAreaM2 === null,
        }))
      : config.unit === 'blocks'
        ? analysis.blocks.map((b) => ({
            id: b.blockCode,
            value: getMetricValue(b, config.metric),
            notCalc:
              (config.metric === 'potentialRemaining' ||
                config.metric === 'computableArea' ||
                config.metric === 'utilizationPct') &&
              b.computableBuiltAreaM2 === null,
          }))
        : analysis.neighborhoods.map((n) => ({
            id: n.neighborhoodName,
            value: getMetricValue(n, config.metric),
            notCalc:
              (config.metric === 'potentialRemaining' ||
                config.metric === 'computableArea' ||
                config.metric === 'utilizationPct') &&
              n.computableBuiltAreaM2 === null,
          }));

  const positive: Array<{id: string; value: number}> = [];
  let zeroCount = 0;
  let negativeCount = 0;
  let noDataCount = 0;
  let notCalculableCount = 0;

  for (const it of items) {
    if (it.notCalc) {
      featureColors[it.id] = config.notCalculableColor;
      notCalculableCount += 1;
    } else if (it.value === null || !Number.isFinite(it.value)) {
      featureColors[it.id] = config.noDataColor;
      noDataCount += 1;
    } else if (it.value < 0) {
      featureColors[it.id] = config.negativeColor;
      negativeCount += 1;
    } else if (it.value === 0) {
      featureColors[it.id] = config.zeroColor;
      zeroCount += 1;
    } else {
      positive.push({id: it.id, value: it.value});
    }
  }

  if (positive.length === 0) {
    return {
      unit: config.unit,
      metric: config.metric,
      method: config.classificationMethod,
      unitLabel,
      isSimulation,
      breaks: [],
      zeroCount,
      negativeCount,
      noDataCount,
      notCalculableCount,
      validCount: 0,
      featureColors,
    };
  }

  const sorted = positive.map((p) => p.value).sort((a, b) => a - b);
  const k = Math.max(2, Math.min(7, config.classCount, new Set(sorted).size || 1));
  let boundaries: number[] = [];

  if (sorted[0] === sorted[sorted.length - 1]) {
    boundaries = [sorted[0], sorted[sorted.length - 1]];
  } else if (config.classificationMethod === 'equal-interval') {
    const step = (sorted[sorted.length - 1] - sorted[0]) / k;
    for (let i = 0; i <= k; i += 1) boundaries.push(sorted[0] + step * i);
  } else if (config.classificationMethod === 'quantile') {
    for (let i = 0; i <= k; i += 1) {
      const idx = Math.min(sorted.length - 1, Math.floor((i / k) * (sorted.length - 1)));
      boundaries.push(sorted[idx]);
    }
    boundaries = Array.from(new Set(boundaries));
    if (boundaries.length === 1) boundaries.push(sorted[sorted.length - 1]);
  } else {
    boundaries = computeJenksBreaks(sorted, k);
  }

  const numBreaks = Math.max(1, boundaries.length - 1);
  const colors = getPaletteColors(config.paletteId, numBreaks);
  const counts = Array(numBreaks).fill(0);

  for (const p of positive) {
    let bIdx = numBreaks - 1;
    for (let i = 0; i < numBreaks; i += 1) {
      if (p.value <= boundaries[i + 1] || i === numBreaks - 1) {
        bIdx = i;
        break;
      }
    }
    counts[bIdx] += 1;
    featureColors[p.id] = colors[bIdx];
  }

  const breaks = Array.from({length: numBreaks}, (_, i) => ({
    index: i,
    min: boundaries[i],
    max: boundaries[i + 1],
    color: colors[i],
    label: `${boundaries[i].toLocaleString('pt-BR', {maximumFractionDigits: config.metric === 'weightedCa' ? 2 : 0})} – ${boundaries[i + 1].toLocaleString('pt-BR', {maximumFractionDigits: config.metric === 'weightedCa' ? 2 : 0})} ${unitLabel}`,
    count: counts[i],
  }));

  return {
    unit: config.unit,
    metric: config.metric,
    method: config.classificationMethod,
    unitLabel,
    isSimulation,
    breaks,
    zeroCount,
    negativeCount,
    noDataCount,
    notCalculableCount,
    validCount: positive.length,
    featureColors,
  };
}

export function buildUrbanCapacityThematicGeoJson(params: {
  analysis: UrbanCapacityAnalysisResult;
  classification: UrbanCapacityClassificationResult;
  selectedLotId?: string | null;
}): FeatureCollection<Polygon | MultiPolygon> {
  const {analysis, classification, selectedLotId = null} = params;
  const features: Feature<Polygon | MultiPolygon>[] = [];

  for (const lot of analysis.lots) {
    const colorKey =
      classification.unit === 'lots'
        ? lot.lotId
        : classification.unit === 'blocks'
          ? lot.blockCode || 'SEM-QUADRA'
          : lot.neighborhoodName || 'SEM-BAIRRO';
    const color = classification.featureColors[colorKey] ?? '#cbd5e1';

    features.push({
      type: 'Feature',
      geometry: lot.geometry.geometry,
      properties: {
        _geoarch_urban_lot: true,
        _urban_lot_id: lot.lotId,
        _urban_color: color,
        _urban_is_highlighted: selectedLotId === lot.lotId,
        _urban_mode: lot.parameterMode,
        _urban_status: lot.status,
        codigo_lote: lot.cadastralCode ?? lot.lotId,
        objectid: lot.objectId,
        bairro: lot.neighborhoodName ?? 'Sem bairro',
        quadra: lot.blockCode ?? 'Sem quadra',
        area_terreno_m2: lot.effectiveAreaM2,
        zonas: lot.zoneCodesSummary,
        ca_medio_max: lot.weightedCaMax,
        potencial_basico_m2: lot.potentialBasicM2,
        potencial_maximo_m2: lot.potentialMaxM2,
        area_computavel_m2: lot.computableBuiltAreaM2,
        potencial_remanescente_m2: lot.potentialRemainingM2,
        fonte_normativa: lot.sourceLawSummary,
      },
    });
  }

  return {type: 'FeatureCollection', features};
}

/**
 * Gera feições das porções do lote em cada zona para destaque visual no mapa.
 */
export function buildLotZonePortionsGeoJson(
  lot: ParcelCapacityResult | null,
  zoningFc: FeatureCollection<Geometry>,
): FeatureCollection<Polygon | MultiPolygon> | null {
  if (!lot) return null;
  const palette = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2'];
  const features: Feature<Polygon | MultiPolygon>[] = [];

  for (let i = 0; i < zoningFc.features.length; i += 1) {
    const zf = toPolyFeature(zoningFc.features[i]);
    if (!zf) continue;
    const zBbox = safeBbox(zf);
    if (!boxesOverlap(lot.bbox, zBbox)) continue;
    const inter = safeIntersectPoly(lot.geometry, zf);
    if (!inter || safeAreaM2(inter) < MIN_PORTION_AREA_M2) continue;
    const p = (zoningFc.features[i].properties ?? {}) as Record<string, unknown>;
    const code = String(p.sigla ?? p.zoneCode ?? `ZONA-${i + 1}`);
    const match = lot.zonePortions.find((zp) => normalizeCode(zp.zoneCode) === normalizeCode(code));
    features.push({
      type: 'Feature',
      geometry: inter.geometry,
      properties: {
        _urban_zone_code: code,
        _urban_zone_color: palette[features.length % palette.length],
        _urban_zone_area_m2: Number(safeAreaM2(inter).toFixed(2)),
        _urban_zone_pct: match?.percentOfLot ?? 0,
      },
    });
  }

  return features.length > 0 ? {type: 'FeatureCollection', features} : null;
}
