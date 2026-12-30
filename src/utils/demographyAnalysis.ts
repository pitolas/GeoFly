import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  Polygon,
} from 'geojson';
import type {
  CensusTractFeature,
  DemographyAuditFilterMode,
  DemographyAuditSummary,
  DemographyClassBreak,
  DemographyClassificationResult,
  DemographyDisplayUnit,
  DemographyIsochroneBandEstimate,
  DemographyIsochroneResult,
  DemographyIsochroneScenarioResult,
  DemographyLoadProgress,
  DemographyStudyAreaBreakdown,
  DemographyStudyAreaResult,
  DemographyThematicConfig,
  DemographyThematicMetric,
  DemographyValueStatus,
  GeoLayer,
  IbgeMunicipalBenchmark,
  IsochroneCalculationResult,
  NeighborhoodComparisonEntry,
  NeighborhoodComparisonResult,
  NeighborhoodDemographyIndicator,
  NeighborhoodFeature,
  NeighborhoodOverlapDiagnostic,
  TractBoundaryContactDiagnostic,
  TractNeighborhoodCorrespondence,
  UnmatchedTractAudit,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {
  safePolygonDifference,
  safePolygonIntersection,
  safePolygonUnion,
} from './isochroneGeometry';

const MIN_INTERSECTION_AREA_M2 = 1.0;
const EXACT_CONTAINMENT_RATIO = 0.9999;
const MAJOR_BOUNDARY_THRESHOLD_RATIO = 0.995;

export function roundPercentHighPrecision(rawPct: number): number {
  if (!Number.isFinite(rawPct) || rawPct <= 0) return 0;
  const r4 = Number(rawPct.toFixed(4));
  if (r4 > 0) return r4;
  return Number(rawPct.toFixed(6));
}

export function formatIntersectionPercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  if (Math.abs(pct - 100) < 0.00005) return '100%';
  if (pct < 0.0001) return '< 0,0001%';
  if (pct < 0.1 || (pct > 100 && pct < 101)) {
    return `${pct.toFixed(4).replace('.', ',')}%`;
  }
  return `${pct.toFixed(2).replace('.', ',')}%`;
}

const THEMATIC_PALETTES: Record<DemographyThematicConfig['paletteId'], string[]> = {
  teal: ['#ccfbf1', '#5eead4', '#14b8a6', '#0f766e', '#115e59', '#134e4a', '#042f2e'],
  'amber-red': ['#fef3c7', '#fcd34d', '#f59e0b', '#ea580c', '#dc2626', '#991b1b', '#7f1d1d'],
  indigo: ['#e0e7ff', '#a5b4fc', '#6366f1', '#4f46e5', '#4338ca', '#3730a3', '#1e1b4b'],
  viridis: ['#fde725', '#90d743', '#35b779', '#21918c', '#31688e', '#443983', '#440154'],
};

function boxesOverlap(
  a: [number, number, number, number] | null,
  b: [number, number, number, number] | null,
): boolean {
  if (!a || !b) return true;
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function safeBbox(geom: Feature<Polygon | MultiPolygon>): [number, number, number, number] | null {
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

function safeAreaM2(geom: Feature<Polygon | MultiPolygon> | null): number {
  if (!geom) return 0;
  try {
    const a = turf.area(geom);
    return Number.isFinite(a) && a > 0 ? a : 0;
  } catch {
    return 0;
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Processamento demográfico cancelado pelo usuário.', 'AbortError');
  }
}

function safeCentroidCoords(geom: Feature<Polygon | MultiPolygon>): [number, number] | null {
  try {
    const c = turf.centroid(geom);
    const [lon, lat] = c.geometry.coordinates;
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  } catch {
    return null;
  }
}

function hasInvalidPolygonTopology(geom: Feature<Polygon | MultiPolygon>): boolean {
  if (safeAreaM2(geom) <= 0) return true;
  try {
    const kinks = turf.kinks(geom);
    return kinks.features.length > 0;
  } catch {
    return false;
  }
}

function computeNeighborhoodOverlaps(
  neighborhoods: NeighborhoodFeature[],
): NeighborhoodOverlapDiagnostic[] {
  const overlaps: NeighborhoodOverlapDiagnostic[] = [];
  for (let i = 0; i < neighborhoods.length; i += 1) {
    const a = neighborhoods[i];
    for (let j = i + 1; j < neighborhoods.length; j += 1) {
      const b = neighborhoods[j];
      if (!boxesOverlap(a.bbox, b.bbox)) continue;
      try {
        let interArea = 0;
        if (a.bbox && b.bbox) {
          const overlapBox: [number, number, number, number] = [
            Math.max(a.bbox[0], b.bbox[0]) - 0.00005,
            Math.max(a.bbox[1], b.bbox[1]) - 0.00005,
            Math.min(a.bbox[2], b.bbox[2]) + 0.00005,
            Math.min(a.bbox[3], b.bbox[3]) + 0.00005,
          ];
          const clipA = turf.bboxClip(a.geometry, overlapBox) as Feature<Polygon | MultiPolygon>;
          const clipB = turf.bboxClip(b.geometry, overlapBox) as Feature<Polygon | MultiPolygon>;
          if (safeAreaM2(clipA) >= 0.01 && safeAreaM2(clipB) >= 0.01) {
            const inter = safePolygonIntersection(clipA, clipB);
            interArea = safeAreaM2(inter);
          }
        } else {
          const inter = safePolygonIntersection(a.geometry, b.geometry);
          interArea = safeAreaM2(inter);
        }
        if (interArea >= 0.1) {
          overlaps.push({
            neighborhoodAId: a.neighborhoodId,
            neighborhoodAName: a.name,
            neighborhoodBId: b.neighborhoodId,
            neighborhoodBName: b.name,
            overlapAreaM2: Number(interArea.toFixed(2)),
          });
        }
      } catch {
        // ignora pares problemáticos na verificação diagnóstica
      }
    }
  }
  overlaps.sort((x, y) => y.overlapAreaM2 - x.overlapAreaM2);
  return overlaps;
}

/**
 * Executa o cruzamento espacial assíncrono em lotes entre setores censitários (IBGE)
 * e bairros oficiais (PMV), distinguindo contatos de fronteira sem área, interseções positivas,
 * sobreposições entre bairros, frações de borda/costa e conservação estrita dos totais.
 */
export async function computeTractNeighborhoodCorrespondencesAsync(
  tracts: CensusTractFeature[],
  neighborhoods: NeighborhoodFeature[],
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: DemographyLoadProgress) => void;
    chunkSize?: number;
    ibgeBenchmark?: IbgeMunicipalBenchmark | null;
  },
): Promise<{
  correspondences: TractNeighborhoodCorrespondence[];
  auditSummary: DemographyAuditSummary;
}> {
  const chunkSize = Math.max(5, options?.chunkSize ?? 20);
  const correspondences: TractNeighborhoodCorrespondence[] = [];
  const unmatchedTracts: UnmatchedTractAudit[] = [];
  const boundaryContacts: TractBoundaryContactDiagnostic[] = [];

  let tractsWithPopulationCount = 0;
  let tractsWithHouseholdsCount = 0;
  let totalCensusPopulation = 0;
  let totalAttributedPopulation = 0;
  let totalCensusHouseholds = 0;
  let totalAttributedHouseholds = 0;
  let containedTractsCount = 0;
  let splitTractsCount = 0;
  let unmatchedTractsCount = 0;
  let partialBoundaryDiscrepancyTractsCount = 0;
  let borderSliverTractsCount = 0;
  let unmatchedPopulation = 0;
  let unmatchedHouseholds = 0;
  let unattributedPopulationFromUnmatched = 0;
  let unattributedPopulationFromPartialBoundary = 0;
  let unattributedPopulationFromBorderSlivers = 0;
  let tractsExceeding100PctRawCount = 0;
  let maxRawCoveragePct = 0;
  let zeroAreaBoundaryContactsCount = 0;
  let excludedSliverContactsCount = 0;
  let invalidTractGeometriesCount = 0;
  let multipartTractsCount = 0;

  let invalidNeighborhoodGeometriesCount = 0;
  let multipartNeighborhoodsCount = 0;
  for (const nb of neighborhoods) {
    if (nb.geometry.geometry.type === 'MultiPolygon') multipartNeighborhoodsCount += 1;
    if (hasInvalidPolygonTopology(nb.geometry)) invalidNeighborhoodGeometriesCount += 1;
  }
  const neighborhoodOverlaps = computeNeighborhoodOverlaps(neighborhoods);

  options?.onProgress?.({
    active: true,
    stage: `Cruzando ${tracts.length} setores com ${neighborhoods.length} bairros...`,
    percent: 5,
  });

  for (let i = 0; i < tracts.length; i += 1) {
    throwIfAborted(options?.signal);
    const tract = tracts[i];

    if (tract.geometry.geometry.type === 'MultiPolygon') multipartTractsCount += 1;
    if (hasInvalidPolygonTopology(tract.geometry)) invalidTractGeometriesCount += 1;

    if (tract.population2022 !== null) {
      tractsWithPopulationCount += 1;
      totalCensusPopulation += tract.population2022;
    }
    if (tract.households2022 !== null) {
      tractsWithHouseholdsCount += 1;
      totalCensusHouseholds += tract.households2022;
    }

    const hits: Array<{
      neighborhood: NeighborhoodFeature;
      intersectionAreaM2: number;
    }> = [];

    const padBbox: [number, number, number, number] | null = tract.bbox
      ? [
          tract.bbox[0] - 0.0001,
          tract.bbox[1] - 0.0001,
          tract.bbox[2] + 0.0001,
          tract.bbox[3] + 0.0001,
        ]
      : null;
    const padBoxAreaM2 = padBbox ? safeAreaM2(turf.bboxPolygon(padBbox)) : 0;

    for (const nb of neighborhoods) {
      if (!boxesOverlap(tract.bbox, nb.bbox)) continue;

      let interGeom: Feature<Polygon | MultiPolygon> | null = null;
      let interArea = 0;

      if (padBbox && padBoxAreaM2 > 0) {
        try {
          const clippedNb = turf.bboxClip(nb.geometry, padBbox) as Feature<Polygon | MultiPolygon>;
          const clippedAreaM2 = safeAreaM2(clippedNb);
          if (clippedAreaM2 >= padBoxAreaM2 * 0.9999) {
            interArea = tract.areaM2;
            interGeom = tract.geometry;
          } else if (clippedAreaM2 > 0) {
            interGeom = safePolygonIntersection(tract.geometry, clippedNb);
            interArea = safeAreaM2(interGeom);
          }
        } catch {
          interGeom = safePolygonIntersection(tract.geometry, nb.geometry);
          interArea = safeAreaM2(interGeom);
        }
      } else {
        interGeom = safePolygonIntersection(tract.geometry, nb.geometry);
        interArea = safeAreaM2(interGeom);
      }

      if (interArea >= MIN_INTERSECTION_AREA_M2) {
        hits.push({
          neighborhood: nb,
          intersectionAreaM2: interArea,
        });
      } else {
        let isZeroAreaTouch = false;
        if (interGeom === null) {
          try {
            isZeroAreaTouch = turf.booleanIntersects(tract.geometry, nb.geometry);
          } catch {
            isZeroAreaTouch = false;
          }
        } else if (interArea <= 0) {
          isZeroAreaTouch = true;
        }

        if (isZeroAreaTouch || interGeom !== null) {
          const contactType = isZeroAreaTouch
            ? 'zero-area-boundary-touch'
            : 'sub-threshold-sliver';
          if (contactType === 'zero-area-boundary-touch') {
            zeroAreaBoundaryContactsCount += 1;
          } else {
            excludedSliverContactsCount += 1;
          }
          boundaryContacts.push({
            tractId: tract.tractId,
            neighborhoodId: nb.neighborhoodId,
            neighborhoodName: nb.name,
            contactAreaM2: isZeroAreaTouch ? 0 : Number(interArea.toFixed(4)),
            contactType,
          });
        }
      }
    }

    const ibgeHintRaw = tract.rawProperties?.NM_BAIRRO;
    const ibgeNeighborhoodHint =
      typeof ibgeHintRaw === 'string' && ibgeHintRaw.trim() ? ibgeHintRaw.trim() : null;

    if (hits.length === 0) {
      unmatchedTractsCount += 1;
      if (tract.population2022 !== null) {
        unmatchedPopulation += tract.population2022;
        unattributedPopulationFromUnmatched += tract.population2022;
      }
      if (tract.households2022 !== null) unmatchedHouseholds += tract.households2022;
      unmatchedTracts.push({
        tractId: tract.tractId,
        auditCategory: 'unmatched',
        population2022: tract.population2022,
        households2022: tract.households2022,
        tractAreaM2: tract.areaM2,
        coveredAreaM2: 0,
        uncoveredAreaM2: tract.areaM2,
        percentCovered: 0,
        percentUncovered: 100,
        unattributedPopulation: tract.population2022,
        unattributedHouseholds: tract.households2022,
        associatedNeighborhoods: [],
        ibgeNeighborhoodHint,
        centroid: safeCentroidCoords(tract.geometry),
        bbox: tract.bbox,
        reason:
          'Setor censitário sem interseção de área positiva com a malha oficial de bairros (fora do perímetro ou contato meramente limítrofe).',
      });
    } else {
      const totalHitAreaM2 = hits.reduce((acc, h) => acc + h.intersectionAreaM2, 0);
      const rawCoverageRatio = tract.areaM2 > 0 ? totalHitAreaM2 / tract.areaM2 : 0;
      const rawCoveragePct = roundPercentHighPrecision(rawCoverageRatio * 100);
      if (rawCoveragePct > maxRawCoveragePct) maxRawCoveragePct = rawCoveragePct;
      const exceeded100Raw = rawCoverageRatio > 1.000001;
      if (exceeded100Raw) tractsExceeding100PctRawCount += 1;

      if (hits.length === 1 && rawCoverageRatio >= EXACT_CONTAINMENT_RATIO) {
        const onlyHit = hits[0];
        containedTractsCount += 1;
        const popVal = tract.population2022;
        const domVal = tract.households2022;
        if (popVal !== null) totalAttributedPopulation += popVal;
        if (domVal !== null) totalAttributedHouseholds += domVal;

        correspondences.push({
          tractId: tract.tractId,
          neighborhoodId: onlyHit.neighborhood.neighborhoodId,
          neighborhoodName: onlyHit.neighborhood.name,
          tractAreaM2: tract.areaM2,
          intersectionAreaM2: Math.min(tract.areaM2, onlyHit.intersectionAreaM2),
          percentOfTractInNeighborhood: 100,
          rawPercentOfTract: rawCoveragePct,
          normalizedFromOverlap: exceeded100Raw,
          attributedPopulation: popVal,
          attributedHouseholds: domVal,
          allocationMethod: 'contained-100pct',
          isSplitTract: false,
          qualityNote: 'Setor integralmente contido no bairro (100% atribuído).',
        });
      } else {
        const isSplit = hits.length > 1;
        if (isSplit) {
          splitTractsCount += 1;
        }
        const normalizer = rawCoverageRatio > 1 ? 1 / rawCoverageRatio : 1;

        for (const hit of hits) {
          const rawWeight = tract.areaM2 > 0 ? hit.intersectionAreaM2 / tract.areaM2 : 0;
          const weight = rawWeight * normalizer;
          const pct = roundPercentHighPrecision(weight * 100);
          const rawPct = roundPercentHighPrecision(rawWeight * 100);
          const popVal = tract.population2022 !== null ? tract.population2022 * weight : null;
          const domVal = tract.households2022 !== null ? tract.households2022 * weight : null;

          if (popVal !== null) totalAttributedPopulation += popVal;
          if (domVal !== null) totalAttributedHouseholds += domVal;

          correspondences.push({
            tractId: tract.tractId,
            neighborhoodId: hit.neighborhood.neighborhoodId,
            neighborhoodName: hit.neighborhood.name,
            tractAreaM2: tract.areaM2,
            intersectionAreaM2: hit.intersectionAreaM2,
            percentOfTractInNeighborhood: pct,
            rawPercentOfTract: rawPct,
            normalizedFromOverlap: exceeded100Raw,
            attributedPopulation: popVal,
            attributedHouseholds: domVal,
            allocationMethod: 'area-weighted-intersection',
            isSplitTract: isSplit,
            qualityNote: isSplit
              ? `Setor dividido entre ${hits.length} bairros: estimativa proporcional por área (${formatIntersectionPercent(pct)}).`
              : `Cobertura parcial na malha de bairros (${formatIntersectionPercent(pct)}): fração externa não redistribuída.`,
          });
        }

        const effectiveCoveredRatio = Math.min(1, rawCoverageRatio);
        const uncoveredRatio = Math.max(0, 1 - effectiveCoveredRatio);
        if (uncoveredRatio > 1e-5) {
          const isMajorBoundary = rawCoverageRatio < MAJOR_BOUNDARY_THRESHOLD_RATIO;
          if (isMajorBoundary) {
            partialBoundaryDiscrepancyTractsCount += 1;
          } else {
            borderSliverTractsCount += 1;
          }

          const coveredAreaM2 = Math.min(tract.areaM2, totalHitAreaM2);
          const uncoveredAreaM2 = Math.max(0, tract.areaM2 - coveredAreaM2);
          const unattrPop =
            tract.population2022 !== null ? tract.population2022 * uncoveredRatio : null;
          const unattrDom =
            tract.households2022 !== null ? tract.households2022 * uncoveredRatio : null;

          if (unattrPop !== null) {
            unmatchedPopulation += unattrPop;
            if (isMajorBoundary) {
              unattributedPopulationFromPartialBoundary += unattrPop;
            } else {
              unattributedPopulationFromBorderSlivers += unattrPop;
            }
          }
          if (unattrDom !== null) {
            unmatchedHouseholds += unattrDom;
          }

          unmatchedTracts.push({
            tractId: tract.tractId,
            auditCategory: isMajorBoundary ? 'partial-boundary' : 'border-sliver',
            population2022: tract.population2022,
            households2022: tract.households2022,
            tractAreaM2: tract.areaM2,
            coveredAreaM2,
            uncoveredAreaM2,
            percentCovered: roundPercentHighPrecision(effectiveCoveredRatio * 100),
            percentUncovered: roundPercentHighPrecision(uncoveredRatio * 100),
            unattributedPopulation:
              unattrPop !== null ? Number(unattrPop.toFixed(2)) : null,
            unattributedHouseholds:
              unattrDom !== null ? Number(unattrDom.toFixed(2)) : null,
            associatedNeighborhoods: hits.map((h) => h.neighborhood.name),
            ibgeNeighborhoodHint,
            centroid: safeCentroidCoords(tract.geometry),
            bbox: tract.bbox,
            reason: isMajorBoundary
              ? 'Diferença geométrica relevante de borda/costa/mangue/aeroporto entre malha IBGE 2022 e malha terrestre de bairros PMV (fração externa mantida sem redistribuição).'
              : 'Microdiferença geométrica de limite/reprojeção (entre 99,5% e 99,99% coberto); fração residual não atribuída para preservar conservação exata.',
          });
        }
      }
    }

    if ((i + 1) % chunkSize === 0 || i === tracts.length - 1) {
      const pct = Math.min(98, Math.round(((i + 1) / Math.max(1, tracts.length)) * 90) + 8);
      options?.onProgress?.({
        active: true,
        stage: `Processados ${i + 1} de ${tracts.length} setores censitários...`,
        percent: pct,
      });
      await yieldToEventLoop();
    }
  }

  unmatchedTracts.sort(
    (a, b) =>
      (b.unattributedPopulation ?? -1) - (a.unattributedPopulation ?? -1) ||
      b.uncoveredAreaM2 - a.uncoveredAreaM2,
  );

  const totalCensusPopRounded = Number(totalCensusPopulation.toFixed(2));
  const totalAttrPopRounded = Number(totalAttributedPopulation.toFixed(2));
  const totalUnattrPopRounded = Number(unmatchedPopulation.toFixed(2));
  const exactConservationResidual = Number(
    (totalCensusPopulation - (totalAttributedPopulation + unmatchedPopulation)).toFixed(4),
  );

  const limitations: string[] = [
    'Censo Demográfico 2022 (IBGE): quando um setor censitário cruza limites de bairros da PMV, a partição usa ponderação proporcional por área positiva (estimativa preliminar sob hipótese intrassetor uniforme).',
    'Contatos limítrofes sem área positiva ou fragmentos inferiores a 1 m² são excluídos do rateio populacional e registrados apenas em diagnóstico.',
    'Setores ou frações de borda/costa sem bairro correspondente são mantidos na categoria explícita de população não atribuída, preservando População censitária = Atribuída + Não atribuída.',
    'Valores tabulares sigilosos do IBGE (X, .., -) permanecem nulos (Sem dados) sem coerção para zero.',
  ];

  const auditSummary: DemographyAuditSummary = {
    totalTractsLoaded: tracts.length,
    tractsWithPopulationCount,
    tractsWithHouseholdsCount,
    totalCensusPopulation: totalCensusPopRounded,
    totalAttributedPopulation: totalAttrPopRounded,
    populationConservationDiff: Number((totalAttributedPopulation - totalCensusPopulation).toFixed(2)),
    totalCensusHouseholds: Number(totalCensusHouseholds.toFixed(2)),
    totalAttributedHouseholds: Number(totalAttributedHouseholds.toFixed(2)),
    householdsConservationDiff: Number((totalAttributedHouseholds - totalCensusHouseholds).toFixed(2)),
    containedTractsCount,
    splitTractsCount,
    unmatchedTractsCount,
    partialBoundaryDiscrepancyTractsCount,
    borderSliverTractsCount,
    unmatchedPopulation: totalUnattrPopRounded,
    unmatchedHouseholds: Number(unmatchedHouseholds.toFixed(2)),
    unattributedPopulationFromUnmatched: Number(unattributedPopulationFromUnmatched.toFixed(2)),
    unattributedPopulationFromPartialBoundary: Number(
      unattributedPopulationFromPartialBoundary.toFixed(2),
    ),
    unattributedPopulationFromBorderSlivers: Number(
      unattributedPopulationFromBorderSlivers.toFixed(2),
    ),
    totalUnattributedPopulation: totalUnattrPopRounded,
    totalUnattributedHouseholds: Number(unmatchedHouseholds.toFixed(2)),
    exactConservationResidual,
    tractsExceeding100PctRawCount,
    maxRawCoveragePct,
    zeroAreaBoundaryContactsCount,
    excludedSliverContactsCount,
    boundaryContacts,
    invalidTractGeometriesCount,
    invalidNeighborhoodGeometriesCount,
    multipartTractsCount,
    multipartNeighborhoodsCount,
    neighborhoodOverlapsCount: neighborhoodOverlaps.length,
    neighborhoodOverlaps,
    unmatchedTracts,
    municipalOfficialBenchmarkPopulation2022: options?.ibgeBenchmark?.residentPopulation ?? null,
    municipalOfficialBenchmarkHouseholds2022: options?.ibgeBenchmark?.occupiedHouseholds ?? null,
    municipalBenchmarkSource: options?.ibgeBenchmark
      ? `IBGE Agregados v3 (Município ${options.ibgeBenchmark.municipalityCode})`
      : null,
    limitations,
  };

  options?.onProgress?.({
    active: false,
    stage: 'Cruzamento espacial concluído.',
    percent: 100,
  });

  return {correspondences, auditSummary};
}

function collectAmenityPointsFromLayers(layers: GeoLayer[] | undefined): Array<[number, number]> {
  if (!layers || layers.length === 0) return [];
  const candidateLayers = layers.filter(
    (l) =>
      l.id === 'mun-equipamentos' ||
      (l.visible &&
        l.data.features.length > 0 &&
        /equipamento|amenity|servico/i.test(l.name)),
  );
  if (candidateLayers.length === 0) return [];

  const points: Array<[number, number]> = [];
  for (const layer of candidateLayers) {
    for (const f of layer.data.features) {
      if (!f.geometry) continue;
      if (f.geometry.type === 'Point') {
        const [lon, lat] = f.geometry.coordinates;
        if (Number.isFinite(lon) && Number.isFinite(lat)) points.push([lon, lat]);
      } else {
        try {
          const c = turf.centroid(f);
          const [lon, lat] = c.geometry.coordinates;
          if (Number.isFinite(lon) && Number.isFinite(lat)) points.push([lon, lat]);
        } catch {
          // ignora feição sem centroide válido
        }
      }
    }
  }
  return points;
}

/**
 * Consolida os indicadores demográficos por bairro oficial da PMV a partir das correspondências
 * setor×bairro (preferencial) ou da contagem oficial PMV por bairro quando setores ainda não foram importados.
 */
export function buildNeighborhoodIndicators(
  neighborhoods: NeighborhoodFeature[],
  correspondences: TractNeighborhoodCorrespondence[],
  options?: {
    layers?: GeoLayer[];
    isochronePopByNeighborhood?: Record<string, number>;
    isochroneHouseholdsByNeighborhood?: Record<string, number>;
    tractSourceLabel?: string | null;
  },
): NeighborhoodDemographyIndicator[] {
  const corrByNeighborhood = new Map<string, TractNeighborhoodCorrespondence[]>();
  for (const c of correspondences) {
    const arr = corrByNeighborhood.get(c.neighborhoodId) ?? [];
    arr.push(c);
    corrByNeighborhood.set(c.neighborhoodId, arr);
  }

  const amenityPoints = collectAmenityPointsFromLayers(options?.layers);
  const hasAmenitySource = Boolean(
    options?.layers?.some(
      (l) =>
        (l.id === 'mun-equipamentos' && l.isConnected && l.data.features.length > 0) ||
        (l.visible && l.data.features.length > 0 && /equipamento|amenity|servico/i.test(l.name)),
    ),
  );
  const zoningLoaded = Boolean(
    options?.layers?.some((l) => l.id === 'mun-zoneamento' && l.data.features.length > 0),
  );
  const parcelsLoaded = Boolean(
    options?.layers?.some((l) => l.id === 'mun-lotes' && l.data.features.length > 0),
  );
  const buildingsLoaded = Boolean(
    options?.layers?.some((l) => l.id === 'mun-edificacoes' && l.data.features.length > 0),
  );

  const hasAnyTractCorrespondences = correspondences.length > 0;

  // Primeiro passo: calcula população estimada/oficial bruta para depois calcular % municipal
  const interim = neighborhoods.map((nb) => {
    const corrs = corrByNeighborhood.get(nb.neighborhoodId) ?? [];
    let estimatedPopulation: number | null = null;
    let populationStatus: DemographyValueStatus = 'unavailable';
    let estimatedHouseholds: number | null = null;
    let householdsStatus: DemographyValueStatus = 'unavailable';
    let containedTractCount = 0;
    let splitTractCount = 0;
    let avgCoveragePct: number | null = null;
    let aggregationMethodLabel = 'Sem dados censitários vinculados';
    const limitations: string[] = [];

    let tractAggregatedPopulation2022: number | null = null;
    let tractAggregatedHouseholds2022: number | null = null;

    if (corrs.length > 0) {
      let popSum = 0;
      let popValidCount = 0;
      let domSum = 0;
      let domValidCount = 0;
      let pctSum = 0;

      for (const c of corrs) {
        if (c.allocationMethod === 'contained-100pct') containedTractCount += 1;
        if (c.isSplitTract || c.allocationMethod === 'area-weighted-intersection') {
          if (c.isSplitTract) splitTractCount += 1;
        }
        pctSum += c.percentOfTractInNeighborhood;
        if (c.attributedPopulation !== null) {
          popSum += c.attributedPopulation;
          popValidCount += 1;
        }
        if (c.attributedHouseholds !== null) {
          domSum += c.attributedHouseholds;
          domValidCount += 1;
        }
      }

      avgCoveragePct = Number((pctSum / corrs.length).toFixed(1));
      const usesAreaWeighting = corrs.some(
        (c) => c.allocationMethod === 'area-weighted-intersection',
      );

      if (popValidCount > 0) {
        tractAggregatedPopulation2022 = Number(popSum.toFixed(1));
        estimatedPopulation = tractAggregatedPopulation2022;
        populationStatus = 'estimated';
      }
      if (domValidCount > 0) {
        tractAggregatedHouseholds2022 = Number(domSum.toFixed(1));
        estimatedHouseholds = tractAggregatedHouseholds2022;
        householdsStatus = 'estimated';
      }

      if (usesAreaWeighting) {
        aggregationMethodLabel =
          'Estimativa preliminar ponderada por área sobre setores IBGE 2022 (contém setores divididos ou parciais)';
        limitations.push(
          'Inclui setores censitários divididos entre bairros por proporção geométrica de área (supõe densidade homogênea dentro do setor).',
        );
      } else {
        aggregationMethodLabel =
          'Agregação direta de setores censitários IBGE 2022 integralmente contidos (100%)';
      }

      if (popValidCount < corrs.length) {
        limitations.push(
          `${corrs.length - popValidCount} setor(es) associado(s) sem população divulgada ou sob sigilo estatístico IBGE.`,
        );
      }
    } else if (!hasAnyTractCorrespondences && nb.officialPmvPopulation2022 !== null) {
      estimatedPopulation = nb.officialPmvPopulation2022;
      populationStatus = 'official';
      if (nb.officialPmvHouseholds2022 !== null && nb.officialPmvHouseholds2022 !== undefined) {
        estimatedHouseholds = nb.officialPmvHouseholds2022;
        householdsStatus = 'official';
      }
      aggregationMethodLabel =
        nb.officialPmvPopulationSource ||
        'Dado oficial publicado pela PMV por bairro (HubGeoweb ID 44 — Censo 2022)';
      limitations.push(
        'Contagem populacional publicada pela PMV por bairro (setores censitários individuais ainda não carregados para desagregação espacial).',
      );
    } else if (hasAnyTractCorrespondences) {
      limitations.push('Nenhum setor censitário intersepta este bairro na malha carregada.');
    } else {
      limitations.push('Carregue os setores censitários (IBGE 2022) para calcular os indicadores.');
    }

    let equipmentCount: number | null = null;
    if (hasAmenitySource) {
      let eqHits = 0;
      const b = nb.bbox;
      for (const pt of amenityPoints) {
        if (b && (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3])) {
          continue;
        }
        try {
          if (turf.booleanPointInPolygon(turf.point(pt), nb.geometry)) {
            eqHits += 1;
          }
        } catch {
          // ignora ponto problemático
        }
      }
      equipmentCount = eqHits;
    }

    const density =
      estimatedPopulation !== null && nb.areaKm2 > 0
        ? Number((estimatedPopulation / nb.areaKm2).toFixed(1))
        : null;

    const isoPop =
      options?.isochronePopByNeighborhood &&
      options.isochronePopByNeighborhood[nb.neighborhoodId] !== undefined
        ? Number(options.isochronePopByNeighborhood[nb.neighborhoodId].toFixed(1))
        : null;
    const isoDom =
      options?.isochroneHouseholdsByNeighborhood &&
      options.isochroneHouseholdsByNeighborhood[nb.neighborhoodId] !== undefined
        ? Number(options.isochroneHouseholdsByNeighborhood[nb.neighborhoodId].toFixed(1))
        : null;

    return {
      nb,
      corrs,
      estimatedPopulation,
      populationStatus,
      estimatedHouseholds,
      householdsStatus,
      tractAggregatedPopulation2022,
      tractAggregatedHouseholds2022,
      density,
      containedTractCount,
      splitTractCount,
      avgCoveragePct,
      hasSplitTracts: splitTractCount > 0,
      equipmentCount,
      isoPop,
      isoDom,
      aggregationMethodLabel,
      limitations,
    };
  });

  const totalMunicipalPop = interim.reduce(
    (acc, item) => acc + (item.estimatedPopulation ?? 0),
    0,
  );

  return interim.map((item) => {
    const sharePct =
      item.estimatedPopulation !== null && totalMunicipalPop > 0
        ? Number(((item.estimatedPopulation / totalMunicipalPop) * 100).toFixed(2))
        : null;

    const pmvPop = item.nb.officialPmvPopulation2022;
    const tractPop = item.tractAggregatedPopulation2022;
    const pmvVsTractsDiffAbsolute =
      pmvPop !== null && tractPop !== null ? Number((tractPop - pmvPop).toFixed(1)) : null;
    const pmvVsTractsDiffPercent =
      pmvVsTractsDiffAbsolute !== null && pmvPop !== null && pmvPop > 0
        ? Number(((pmvVsTractsDiffAbsolute / pmvPop) * 100).toFixed(2))
        : null;

    return {
      neighborhoodId: item.nb.neighborhoodId,
      neighborhoodName: item.nb.name,
      officialCode: item.nb.officialCode,
      referenceYear: 2022,
      areaM2: item.nb.areaM2,
      areaHa: item.nb.areaHa,
      areaKm2: item.nb.areaKm2,
      estimatedPopulation: item.estimatedPopulation,
      populationStatus: item.populationStatus,
      estimatedHouseholds: item.estimatedHouseholds,
      householdsStatus: item.householdsStatus,
      demographicDensityHabKm2: item.density,
      municipalSharePct: sharePct,
      associatedTractCount: item.corrs.length,
      containedTractCount: item.containedTractCount,
      splitTractCount: item.splitTractCount,
      averageTractCoveragePct: item.avgCoveragePct,
      hasSplitTracts: item.hasSplitTracts,
      officialPmvPopulation2022: pmvPop,
      officialPmvHouseholds2022: item.nb.officialPmvHouseholds2022 ?? null,
      officialPmvPopulationSource:
        item.nb.officialPmvPopulationSource ??
        (pmvPop !== null ? item.nb.sourceName : null),
      tractAggregatedPopulation2022: tractPop,
      tractAggregatedHouseholds2022: item.tractAggregatedHouseholds2022,
      pmvVsTractsDiffAbsolute,
      pmvVsTractsDiffPercent,
      isochroneReachPopulation: item.isoPop,
      isochroneReachHouseholds: item.isoDom,
      equipmentCount: item.equipmentCount,
      sourceNeighborhood: item.nb.sourceName,
      sourceTracts:
        options?.tractSourceLabel ||
        (item.corrs.length > 0 ? 'Setores Censitários IBGE — Censo 2022' : 'Não importados'),
      aggregationMethodLabel: item.aggregationMethodLabel,
      methodologicalLimitations: item.limitations,
      disaggregationHooks: {
        status: 'prepared-not-implemented',
        supportsResidentialBuildingWeighting: buildingsLoaded,
        supportsResidentialLandUseMask: zoningLoaded,
        supportsHousingUnitWeighting: parcelsLoaded,
        supportsOfficialNeighborhoodControlTotal: pmvPop !== null,
        note: 'Estrutura preparada para desagregação dasimétrica futura por edificações residenciais, uso do solo ou controle oficial por bairro.',
      },
      phase92Prep: {
        status: 'prepared-not-implemented',
        neighborhoodId: item.nb.neighborhoodId,
        neighborhoodName: item.nb.name,
        zoningIntersectionReady: zoningLoaded,
        parcelInventoryReady: parcelsLoaded,
        buildingVolumetryReady: buildingsLoaded,
        demographicDemandBaseline2022: {
          population2022: item.estimatedPopulation,
          households2022: item.estimatedHouseholds,
          densityHabKm2: item.density,
        },
        note: 'Ganchos estruturais reservados para a Fase 9.2 (Capacidade Urbana e Potencial Construtivo), sem cálculo de coeficiente de aproveitamento ou potencial construtivo na Fase 9.1.',
      },
    };
  });
}

/**
 * Estima população e domicílios residentes dentro da Área de Estudo ativa,
 * priorizando interseção ponderada por área diretamente sobre setores censitários (IBGE 2022).
 */
export function analyzeDemographyInStudyArea(
  studyAreaGeom: Feature<Polygon | MultiPolygon>,
  tracts: CensusTractFeature[],
  neighborhoods: NeighborhoodFeature[],
  neighborhoodIndicators: NeighborhoodDemographyIndicator[],
): DemographyStudyAreaResult {
  const studyAreaM2 = safeAreaM2(studyAreaGeom);
  const studyBbox = safeBbox(studyAreaGeom);
  const indicatorMap = new Map(
    neighborhoodIndicators.map((ind) => [ind.neighborhoodId, ind]),
  );

  let tractPopSum = 0;
  let tractPopHits = 0;
  let tractDomSum = 0;
  let tractDomHits = 0;
  const intersectedTractIds: string[] = [];

  for (const t of tracts) {
    if (!boxesOverlap(studyBbox, t.bbox)) continue;
    const inter = safePolygonIntersection(studyAreaGeom, t.geometry);
    if (!inter) continue;
    const interArea = safeAreaM2(inter);
    if (interArea < MIN_INTERSECTION_AREA_M2 || t.areaM2 <= 0) continue;

    intersectedTractIds.push(t.tractId);
    const ratio = Math.min(1, interArea / t.areaM2);
    if (t.population2022 !== null) {
      tractPopSum += t.population2022 * ratio;
      tractPopHits += 1;
    }
    if (t.households2022 !== null) {
      tractDomSum += t.households2022 * ratio;
      tractDomHits += 1;
    }
  }

  const intersectedNeighborhoods: DemographyStudyAreaBreakdown[] = [];
  let nbPopFallbackSum = 0;
  let nbPopFallbackHits = 0;

  for (const nb of neighborhoods) {
    if (!boxesOverlap(studyBbox, nb.bbox)) continue;
    const inter = safePolygonIntersection(studyAreaGeom, nb.geometry);
    if (!inter) continue;
    const interArea = safeAreaM2(inter);
    if (interArea < MIN_INTERSECTION_AREA_M2) continue;

    const ind = indicatorMap.get(nb.neighborhoodId);
    const pctNb = nb.areaM2 > 0 ? Math.min(100, (interArea / nb.areaM2) * 100) : 0;
    const pctStudy = studyAreaM2 > 0 ? Math.min(100, (interArea / studyAreaM2) * 100) : 0;
    const nbRatio = nb.areaM2 > 0 ? Math.min(1, interArea / nb.areaM2) : 0;

    let popContrib: number | null = null;
    let domContrib: number | null = null;

    // Se há setores dentro deste recorte específico, calcula contribuição via setores∩(área∩bairro)
    if (tracts.length > 0) {
      const interBbox = safeBbox(inter);
      let localPop = 0;
      let localPopValid = 0;
      let localDom = 0;
      let localDomValid = 0;
      for (const t of tracts) {
        if (!boxesOverlap(interBbox, t.bbox)) continue;
        const tInter = safePolygonIntersection(inter, t.geometry);
        if (!tInter) continue;
        const tArea = safeAreaM2(tInter);
        if (tArea < MIN_INTERSECTION_AREA_M2 || t.areaM2 <= 0) continue;
        const r = Math.min(1, tArea / t.areaM2);
        if (t.population2022 !== null) {
          localPop += t.population2022 * r;
          localPopValid += 1;
        }
        if (t.households2022 !== null) {
          localDom += t.households2022 * r;
          localDomValid += 1;
        }
      }
      popContrib = localPopValid > 0 ? Number(localPop.toFixed(1)) : null;
      domContrib = localDomValid > 0 ? Number(localDom.toFixed(1)) : null;
    } else if (ind && ind.estimatedPopulation !== null) {
      popContrib = Number((ind.estimatedPopulation * nbRatio).toFixed(1));
      domContrib =
        ind.estimatedHouseholds !== null
          ? Number((ind.estimatedHouseholds * nbRatio).toFixed(1))
          : null;
    }

    if (ind && ind.estimatedPopulation !== null) {
      nbPopFallbackSum += ind.estimatedPopulation * nbRatio;
      nbPopFallbackHits += 1;
    }

    intersectedNeighborhoods.push({
      neighborhoodId: nb.neighborhoodId,
      neighborhoodName: nb.name,
      intersectionAreaM2: interArea,
      percentOfStudyArea: Number(pctStudy.toFixed(2)),
      percentOfNeighborhood: Number(pctNb.toFixed(2)),
      estimatedPopulationContribution: popContrib,
      estimatedHouseholdsContribution: domContrib,
    });
  }

  intersectedNeighborhoods.sort((a, b) => b.intersectionAreaM2 - a.intersectionAreaM2);

  const estimatedPopulationFromTracts =
    tractPopHits > 0 ? Number(tractPopSum.toFixed(1)) : null;
  const estimatedHouseholdsFromTracts =
    tractDomHits > 0 ? Number(tractDomSum.toFixed(1)) : null;
  const estimatedPopulationFromNeighborhoods =
    nbPopFallbackHits > 0 ? Number(nbPopFallbackSum.toFixed(1)) : null;

  const intersectedTractsCount = intersectedTractIds.length;
  const validTractsCount = tractPopHits;
  const suppressedOrNoDataTractsCount = Math.max(0, intersectedTractsCount - validTractsCount);

  let primaryEstimatedPopulation: number | null = null;
  let primaryEstimatedHouseholds: number | null = null;
  let primaryMethodLabel = 'Sem dados censitários disponíveis';
  let interpolationMethodLabel = 'Sem dados censitários carregados na área selecionada';
  let status: DemographyValueStatus = 'unavailable';
  const limitations: string[] = [];

  if (estimatedPopulationFromTracts !== null) {
    primaryEstimatedPopulation = estimatedPopulationFromTracts;
    primaryEstimatedHouseholds = estimatedHouseholdsFromTracts;
    primaryMethodLabel =
      'Estimativa ponderada por área diretamente sobre setores censitários (IBGE 2022)';
    interpolationMethodLabel =
      'Interpolação ponderada por área sobre setores censitários reais (IBGE 2022)';
    status = 'estimated';
    limitations.push(
      'Cálculo por interseção geométrica com os setores censitários do Censo 2022 sob hipótese de distribuição uniforme dentro de cada setor.',
    );
    if (suppressedOrNoDataTractsCount > 0) {
      limitations.push(
        `${suppressedOrNoDataTractsCount} setor(es) intersectado(s) sem população divulgada ou sob sigilo estatístico IBGE (mantidos fora da soma sem coerção para zero).`,
      );
    }
  } else if (tracts.length > 0 && intersectedTractsCount > 0) {
    interpolationMethodLabel =
      'Setores censitários intersectados sem população divulgada (sigilo/ausência IBGE)';
    primaryMethodLabel = interpolationMethodLabel;
    limitations.push(
      'Todos os setores censitários que intersectam esta área estão sem população divulgada ou sob sigilo estatístico IBGE.',
    );
  } else if (estimatedPopulationFromNeighborhoods !== null) {
    primaryEstimatedPopulation = estimatedPopulationFromNeighborhoods;
    primaryEstimatedHouseholds = null;
    primaryMethodLabel =
      'Estimativa preliminar ponderada por área sobre bairros oficiais PMV (setores não carregados)';
    interpolationMethodLabel =
      'Rateio proporcional por área sobre bairros PMV (setores censitários ainda não carregados)';
    status = 'estimated';
    limitations.push(
      'Setores censitários não carregados; a estimativa foi rateada proporcionalmente pela área intersectada de cada bairro PMV.',
    );
  } else {
    limitations.push(
      'Carregue os setores censitários do Censo 2022 ou a malha oficial de bairros com população para estimar a demanda residente.',
    );
  }

  return {
    computedAt: new Date().toISOString(),
    studyAreaM2,
    studyAreaHa: studyAreaM2 / 10_000,
    studyAreaKm2: studyAreaM2 / 1_000_000,
    estimatedPopulationFromTracts,
    estimatedHouseholdsFromTracts,
    estimatedPopulationFromNeighborhoods,
    primaryEstimatedPopulation,
    primaryEstimatedHouseholds,
    primaryMethodLabel,
    interpolationMethodLabel,
    intersectedTractsCount,
    validTractsCount,
    suppressedOrNoDataTractsCount,
    status,
    intersectedNeighborhoods,
    intersectedTractIds,
    limitations,
  };
}

function estimateDemographyInsidePolygon(
  regionGeom: Feature<Polygon | MultiPolygon> | null,
  tracts: CensusTractFeature[],
  neighborhoods: NeighborhoodFeature[],
  indicatorMap: Map<string, NeighborhoodDemographyIndicator>,
): {
  pop: number | null;
  households: number | null;
  intersectedTractIds: string[];
  validTractIds: string[];
  suppressedTractIds: string[];
} {
  if (!regionGeom) {
    return {
      pop: null,
      households: null,
      intersectedTractIds: [],
      validTractIds: [],
      suppressedTractIds: [],
    };
  }
  const regionBbox = safeBbox(regionGeom);

  if (tracts.length > 0) {
    let popSum = 0;
    let popValid = 0;
    let domSum = 0;
    let domValid = 0;
    const intersectedTractIds: string[] = [];
    const validTractIds: string[] = [];
    const suppressedTractIds: string[] = [];

    for (const t of tracts) {
      if (!boxesOverlap(regionBbox, t.bbox)) continue;
      const inter = safePolygonIntersection(regionGeom, t.geometry);
      if (!inter) continue;
      const interArea = safeAreaM2(inter);
      if (interArea < MIN_INTERSECTION_AREA_M2 || t.areaM2 <= 0) continue;
      intersectedTractIds.push(t.tractId);
      const ratio = Math.min(1, interArea / t.areaM2);
      if (t.population2022 !== null) {
        popSum += t.population2022 * ratio;
        popValid += 1;
        validTractIds.push(t.tractId);
      } else {
        suppressedTractIds.push(t.tractId);
      }
      if (t.households2022 !== null) {
        domSum += t.households2022 * ratio;
        domValid += 1;
      }
    }

    return {
      pop: popValid > 0 ? popSum : null,
      households: domValid > 0 ? domSum : null,
      intersectedTractIds,
      validTractIds,
      suppressedTractIds,
    };
  }

  let popSum = 0;
  let popValid = 0;
  let domSum = 0;
  let domValid = 0;
  for (const nb of neighborhoods) {
    const ind = indicatorMap.get(nb.neighborhoodId);
    if (!ind || ind.estimatedPopulation === null) continue;
    if (!boxesOverlap(regionBbox, nb.bbox)) continue;
    const inter = safePolygonIntersection(regionGeom, nb.geometry);
    if (!inter) continue;
    const interArea = safeAreaM2(inter);
    if (interArea < MIN_INTERSECTION_AREA_M2 || nb.areaM2 <= 0) continue;
    const ratio = Math.min(1, interArea / nb.areaM2);
    popSum += ind.estimatedPopulation * ratio;
    popValid += 1;
    if (ind.estimatedHouseholds !== null) {
      domSum += ind.estimatedHouseholds * ratio;
      domValid += 1;
    }
  }

  return {
    pop: popValid > 0 ? popSum : null,
    households: domValid > 0 ? domSum : null,
    intersectedTractIds: [],
    validTractIds: [],
    suppressedTractIds: [],
  };
}

function getIsochroneContourFeatures(
  iso: IsochroneCalculationResult,
  maxMinutes: 5 | 10 | 15,
): Feature<Polygon | MultiPolygon>[] {
  return iso.featureCollection.features.filter((f) => {
    const c = Number(f.properties?.contour ?? f.properties?.contour_minutes);
    return Number.isFinite(c) && c <= maxMinutes;
  });
}

function computeSingleIsochroneScenarioDemography(
  iso: IsochroneCalculationResult,
  tracts: CensusTractFeature[],
  neighborhoods: NeighborhoodFeature[],
  indicatorMap: Map<string, NeighborhoodDemographyIndicator>,
): DemographyIsochroneScenarioResult {
  const f5 = getIsochroneContourFeatures(iso, 5);
  const f10 = getIsochroneContourFeatures(iso, 10);
  const f15 = getIsochroneContourFeatures(iso, 15);

  const cum5 = f5.length > 0 ? safePolygonUnion(f5) : null;
  const cum10 = f10.length > 0 ? safePolygonUnion(f10) : cum5;
  const cum15 = f15.length > 0 ? safePolygonUnion(f15) : cum10;

  // Anéis estritamente disjuntos: 0-5 = cum5; 5-10 = cum10 \ cum5; 10-15 = cum15 \ cum10
  const ring0to5 = cum5;
  const ring5to10 = cum10 ? safePolygonDifference(cum10, cum5) : null;
  const ring10to15 = cum15 ? safePolygonDifference(cum15, cum10) : null;

  const est0to5 = estimateDemographyInsidePolygon(ring0to5, tracts, neighborhoods, indicatorMap);
  const est5to10 = estimateDemographyInsidePolygon(ring5to10, tracts, neighborhoods, indicatorMap);
  const est10to15 = estimateDemographyInsidePolygon(ring10to15, tracts, neighborhoods, indicatorMap);

  const areaCum5M2 = safeAreaM2(cum5);
  const areaCum10M2 = safeAreaM2(cum10);
  const areaCum15M2 = safeAreaM2(cum15);

  const excArea5M2 = safeAreaM2(ring0to5);
  const excArea10M2 = safeAreaM2(ring5to10);
  const excArea15M2 = safeAreaM2(ring10to15);

  const sumOpt = (vals: Array<number | null>): number | null => {
    const valid = vals.filter((v): v is number => v !== null);
    if (valid.length === 0) return null;
    return Number(valid.reduce((a, b) => a + b, 0).toFixed(1));
  };

  const cumPop5 = est0to5.pop !== null ? Number(est0to5.pop.toFixed(1)) : null;
  const cumPop10 = sumOpt([est0to5.pop, est5to10.pop]);
  const cumPop15 = sumOpt([est0to5.pop, est5to10.pop, est10to15.pop]);

  const cumDom5 = est0to5.households !== null ? Number(est0to5.households.toFixed(1)) : null;
  const cumDom10 = sumOpt([est0to5.households, est5to10.households]);
  const cumDom15 = sumOpt([est0to5.households, est5to10.households, est10to15.households]);

  const bands: DemographyIsochroneBandEstimate[] = [
    {
      contourMinutes: 5,
      cumulativeLabel: 'Até 5 min',
      exclusiveLabel: '0–5 min',
      cumulativeAreaHa: areaCum5M2 / 10_000,
      exclusiveAreaHa: excArea5M2 / 10_000,
      cumulativePopulation: cumPop5,
      cumulativeHouseholds: cumDom5,
      exclusivePopulation: cumPop5,
      exclusiveHouseholds: cumDom5,
    },
    {
      contourMinutes: 10,
      cumulativeLabel: 'Até 10 min',
      exclusiveLabel: '5–10 min',
      cumulativeAreaHa: areaCum10M2 / 10_000,
      exclusiveAreaHa: excArea10M2 / 10_000,
      cumulativePopulation: cumPop10,
      cumulativeHouseholds: cumDom10,
      exclusivePopulation: est5to10.pop !== null ? Number(est5to10.pop.toFixed(1)) : null,
      exclusiveHouseholds:
        est5to10.households !== null ? Number(est5to10.households.toFixed(1)) : null,
    },
    {
      contourMinutes: 15,
      cumulativeLabel: 'Até 15 min',
      exclusiveLabel: '10–15 min',
      cumulativeAreaHa: areaCum15M2 / 10_000,
      exclusiveAreaHa: excArea15M2 / 10_000,
      cumulativePopulation: cumPop15,
      cumulativeHouseholds: cumDom15,
      exclusivePopulation: est10to15.pop !== null ? Number(est10to15.pop.toFixed(1)) : null,
      exclusiveHouseholds:
        est10to15.households !== null ? Number(est10to15.households.toFixed(1)) : null,
    },
  ];

  // Quebra da isócrona de 15 min por bairro sem dupla contagem
  const intersectedNeighborhoods: DemographyIsochroneScenarioResult['intersectedNeighborhoods'] = [];
  const neighborhoodIsochronePopMap: Record<string, number> = {};

  if (cum15) {
    const cum15Bbox = safeBbox(cum15);
    for (const nb of neighborhoods) {
      if (!boxesOverlap(cum15Bbox, nb.bbox)) continue;
      const inter = safePolygonIntersection(cum15, nb.geometry);
      if (!inter) continue;
      const interArea = safeAreaM2(inter);
      if (interArea < MIN_INTERSECTION_AREA_M2) continue;

      const estNb = estimateDemographyInsidePolygon(inter, tracts, [nb], indicatorMap);
      const pop15 = estNb.pop !== null ? Number(estNb.pop.toFixed(1)) : null;
      if (pop15 !== null) {
        neighborhoodIsochronePopMap[nb.neighborhoodId] = pop15;
      }
      intersectedNeighborhoods.push({
        neighborhoodId: nb.neighborhoodId,
        neighborhoodName: nb.name,
        intersectionArea15MinHa: Number((interArea / 10_000).toFixed(2)),
        estimatedPopulation15Min: pop15,
      });
    }
    intersectedNeighborhoods.sort(
      (a, b) => (b.estimatedPopulation15Min ?? 0) - (a.estimatedPopulation15Min ?? 0),
    );
  }

  const allIntersectedTracts = new Set<string>([
    ...est0to5.intersectedTractIds,
    ...est5to10.intersectedTractIds,
    ...est10to15.intersectedTractIds,
  ]);
  const allValidTracts = new Set<string>([
    ...est0to5.validTractIds,
    ...est5to10.validTractIds,
    ...est10to15.validTractIds,
  ]);
  const allSuppressedTracts = new Set<string>([
    ...est0to5.suppressedTractIds,
    ...est5to10.suppressedTractIds,
    ...est10to15.suppressedTractIds,
  ]);

  const intersectedTractsCount = allIntersectedTracts.size;
  const validTractsCount = allValidTracts.size;
  const suppressedOrNoDataTractsCount = allSuppressedTracts.size;

  const hasPop = cumPop15 !== null;
  let interpolationMethodLabel = 'Sem base demográfica carregada para a isócrona';
  if (tracts.length > 0 && hasPop) {
    interpolationMethodLabel =
      'Interpolação ponderada por área sobre setores censitários reais (IBGE 2022) por anéis disjuntos';
  } else if (tracts.length > 0 && intersectedTractsCount > 0) {
    interpolationMethodLabel =
      'Setores censitários alcançados sem população divulgada (sigilo/ausência IBGE)';
  } else if (tracts.length === 0 && hasPop) {
    interpolationMethodLabel =
      'Rateio proporcional por área sobre bairros PMV (setores censitários ainda não carregados)';
  }

  const limitations: string[] = [
    'Faixas exclusivas (0–5, 5–10 e 10–15 min) obtidas por diferença geométrica booleana (A₁₀ \\ A₅ e A₁₅ \\ A₁₀), evitando dupla contagem entre contornos concêntricos.',
  ];
  if (tracts.length === 0 && neighborhoods.length > 0) {
    limitations.push(
      'Setores censitários não carregados: cálculo realizado por rateio proporcional na malha de bairros PMV.',
    );
  }
  if (suppressedOrNoDataTractsCount > 0) {
    limitations.push(
      `${suppressedOrNoDataTractsCount} setor(es) alcançado(s) sem população divulgada ou sob sigilo IBGE (mantidos como nulos).`,
    );
  }

  return {
    speedKmh: iso.walkingSpeedKmh,
    totalArea15MinHa: areaCum15M2 / 10_000,
    totalPopulation15Min: cumPop15,
    totalHouseholds15Min: cumDom15,
    interpolationMethodLabel,
    intersectedTractsCount,
    validTractsCount,
    suppressedOrNoDataTractsCount,
    status: hasPop ? 'estimated' : 'unavailable',
    bands,
    intersectedNeighborhoods,
    neighborhoodIsochronePopMap,
    limitations,
  };
}

/**
 * Calcula população e domicílios alcançáveis nas isócronas (5, 10 e 15 min) para 4,8 e/ou 3,0 km/h,
 * com faixas exclusivas disjuntas e comparativo entre velocidades.
 */
export function analyzeDemographyInIsochrones(
  scenariosInput: Partial<Record<WalkingSpeedKmh, IsochroneCalculationResult>>,
  tracts: CensusTractFeature[],
  neighborhoods: NeighborhoodFeature[],
  neighborhoodIndicators: NeighborhoodDemographyIndicator[],
): DemographyIsochroneResult | null {
  const available = Object.values(scenariosInput).filter(
    (s): s is IsochroneCalculationResult => Boolean(s),
  );
  if (available.length === 0) return null;

  const indicatorMap = new Map(
    neighborhoodIndicators.map((ind) => [ind.neighborhoodId, ind]),
  );

  const scenarios: Partial<Record<WalkingSpeedKmh, DemographyIsochroneScenarioResult>> = {};
  for (const iso of available) {
    scenarios[iso.walkingSpeedKmh] = computeSingleIsochroneScenarioDemography(
      iso,
      tracts,
      neighborhoods,
      indicatorMap,
    );
  }

  const fast = scenarios[4.8];
  const slow = scenarios[3.0];

  let speedComparison: DemographyIsochroneResult['speedComparison'] = null;
  if (fast && slow) {
    const fastPop = fast.totalPopulation15Min;
    const slowPop = slow.totalPopulation15Min;
    const diffPop =
      fastPop !== null && slowPop !== null ? Number((fastPop - slowPop).toFixed(1)) : null;
    const diffPct =
      diffPop !== null && slowPop !== null && slowPop > 0
        ? Number(((diffPop / slowPop) * 100).toFixed(2))
        : null;

    speedComparison = {
      fastPopulation15Min: fastPop,
      slowPopulation15Min: slowPop,
      diffPopulationAbsolute: diffPop,
      diffPopulationPercentRefSlow: diffPct,
      fastHouseholds15Min: fast.totalHouseholds15Min,
      slowHouseholds15Min: slow.totalHouseholds15Min,
    };
  }

  const origin = available[0].origin;
  const limitations = [
    'Estimativas de alcance populacional utilizam ponderação por área sobre os setores censitários (IBGE 2022) dentro da área efetiva da isócrona.',
  ];
  if (tracts.length === 0) {
    limitations.push(
      'Setores censitários não importados; utilizando rateio de área sobre a malha de bairros (quando disponível).',
    );
  }

  return {
    computedAt: new Date().toISOString(),
    origin,
    scenarios,
    speedComparison,
    limitations,
  };
}

function interpolateHexColor(c1: string, c2: string, t: number): string {
  const parse = (hex: string) => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(c1);
  const [r2, g2, b2] = parse(c2);
  const lerp = (a: number, b: number) =>
    Math.max(0, Math.min(255, Math.round(a + (b - a) * t)))
      .toString(16)
      .padStart(2, '0');
  return `#${lerp(r1, r2)}${lerp(g1, g2)}${lerp(b1, b2)}`;
}

export function getPaletteColors(
  paletteId: DemographyThematicConfig['paletteId'],
  count: number,
): string[] {
  const base = THEMATIC_PALETTES[paletteId] ?? THEMATIC_PALETTES.teal;
  const safeCount = Math.max(1, Math.min(9, count));
  if (safeCount === 1) return [base[Math.floor(base.length / 2)]];
  const out: string[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const pos = (i / (safeCount - 1)) * (base.length - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    if (idx >= base.length - 1) {
      out.push(base[base.length - 1]);
    } else {
      out.push(interpolateHexColor(base[idx], base[idx + 1], frac));
    }
  }
  return out;
}

/**
 * Algoritmo de quebras naturais de Fisher-Jenks (programação dinâmica exata).
 */
export function computeJenksBreaks(sortedValues: number[], classCount: number): number[] {
  const n = sortedValues.length;
  const k = Math.max(1, Math.min(classCount, n));
  if (n === 0) return [];
  if (k === 1) return [sortedValues[0], sortedValues[n - 1]];

  const lowerClassLimits: number[][] = Array.from({length: n + 1}, () =>
    Array(k + 1).fill(0),
  );
  const varianceCombinations: number[][] = Array.from({length: n + 1}, () =>
    Array(k + 1).fill(Infinity),
  );

  for (let i = 1; i <= k; i += 1) {
    lowerClassLimits[1][i] = 1;
    varianceCombinations[1][i] = 0;
  }

  for (let l = 2; l <= n; l += 1) {
    let sum = 0;
    let sumSq = 0;
    let w = 0;

    for (let m = 1; m <= l; m += 1) {
      const lowerIdx = l - m + 1;
      const val = sortedValues[lowerIdx - 1];
      w += 1;
      sum += val;
      sumSq += val * val;
      const variance = sumSq - (sum * sum) / w;
      const i4 = lowerIdx - 1;

      if (i4 !== 0) {
        for (let j = 2; j <= k; j += 1) {
          if (varianceCombinations[l][j] >= variance + varianceCombinations[i4][j - 1]) {
            lowerClassLimits[l][j] = lowerIdx;
            varianceCombinations[l][j] = variance + varianceCombinations[i4][j - 1];
          }
        }
      }
    }

    lowerClassLimits[l][1] = 1;
    varianceCombinations[l][1] = sumSq - (sum * sum) / w;
  }

  const classBoundaries = Array(k + 1).fill(0);
  classBoundaries[k] = sortedValues[n - 1];
  classBoundaries[0] = sortedValues[0];

  let kCursor = n;
  for (let countNum = k; countNum >= 2; countNum -= 1) {
    const id = Math.max(1, lowerClassLimits[kCursor][countNum] - 1);
    classBoundaries[countNum - 1] = sortedValues[id - 1];
    kCursor = lowerClassLimits[kCursor][countNum] - 1;
  }

  // Garante monotonicidade estrita caso haja empates nos valores
  const deduped: number[] = [classBoundaries[0]];
  for (let i = 1; i < classBoundaries.length; i += 1) {
    if (classBoundaries[i] > deduped[deduped.length - 1]) {
      deduped.push(classBoundaries[i]);
    }
  }
  if (deduped.length === 1) {
    deduped.push(sortedValues[n - 1]);
  }
  return deduped;
}

function formatBreakNumber(value: number, metric: DemographyThematicMetric): string {
  if (metric === 'density') {
    return value.toLocaleString('pt-BR', {maximumFractionDigits: 0});
  }
  return value.toLocaleString('pt-BR', {maximumFractionDigits: 0});
}

export function getMetricUnitLabel(metric: DemographyThematicMetric): string {
  switch (metric) {
    case 'population':
      return 'hab.';
    case 'population_pmv':
      return 'hab. (PMV 2022)';
    case 'density':
      return 'hab/km²';
    case 'households':
      return 'domicílios';
    case 'isochroneReachPopulation':
      return 'hab. alcançados';
  }
}

/**
 * Classifica indicadores demográficos para mapas temáticos coropléticos,
 * mantendo separação rigorosa entre `Sem dados` (null) e valor `0`.
 */
export function classifyDemographyIndicator(
  items: Array<{id: string; value: number | null | undefined}>,
  config: DemographyThematicConfig,
): DemographyClassificationResult {
  const unitLabel = getMetricUnitLabel(config.metric);
  const featureColors: Record<string, string> = {};
  const positiveItems: Array<{id: string; value: number}> = [];
  let zeroCount = 0;
  let noDataCount = 0;

  for (const item of items) {
    if (item.value === null || item.value === undefined || !Number.isFinite(item.value)) {
      featureColors[item.id] = config.noDataColor;
      noDataCount += 1;
    } else if (item.value <= 0) {
      featureColors[item.id] = config.zeroColor;
      zeroCount += 1;
    } else {
      positiveItems.push({id: item.id, value: item.value});
    }
  }

  if (positiveItems.length === 0) {
    return {
      metric: config.metric,
      method: config.classificationMethod,
      unitLabel,
      breaks: [],
      zeroColor: config.zeroColor,
      noDataColor: config.noDataColor,
      zeroCount,
      noDataCount,
      validNonZeroCount: 0,
      minValidValue: null,
      maxValidValue: null,
      featureColors,
    };
  }

  const sorted = [...positiveItems].map((p) => p.value).sort((a, b) => a - b);
  const minVal = sorted[0];
  const maxVal = sorted[sorted.length - 1];
  const uniqueCount = new Set(sorted).size;
  const targetClasses = Math.max(2, Math.min(7, config.classCount, uniqueCount || 1));

  let boundaries: number[] = [];

  if (minVal === maxVal || uniqueCount === 1) {
    boundaries = [minVal, maxVal];
  } else if (config.classificationMethod === 'manual' && config.manualBreaks.length >= 2) {
    const cleanManual = Array.from(
      new Set(
        config.manualBreaks
          .filter((v) => Number.isFinite(v) && v >= 0)
          .sort((a, b) => a - b),
      ),
    );
    if (cleanManual[0] > minVal) cleanManual.unshift(minVal);
    if (cleanManual[cleanManual.length - 1] < maxVal) cleanManual.push(maxVal);
    boundaries = cleanManual.length >= 2 ? cleanManual : [minVal, maxVal];
  } else if (config.classificationMethod === 'equal-interval') {
    const step = (maxVal - minVal) / targetClasses;
    boundaries = [minVal];
    for (let i = 1; i < targetClasses; i += 1) {
      boundaries.push(minVal + step * i);
    }
    boundaries.push(maxVal);
  } else if (config.classificationMethod === 'quantile') {
    boundaries = [minVal];
    for (let i = 1; i < targetClasses; i += 1) {
      const idx = Math.min(sorted.length - 1, Math.floor((i * sorted.length) / targetClasses));
      const candidate = sorted[idx];
      if (candidate > boundaries[boundaries.length - 1] && candidate < maxVal) {
        boundaries.push(candidate);
      }
    }
    boundaries.push(maxVal);
  } else {
    // Fisher-Jenks
    boundaries = computeJenksBreaks(sorted, targetClasses);
  }

  const classCountActual = Math.max(1, boundaries.length - 1);
  const palette = getPaletteColors(config.paletteId, classCountActual);

  const breaks: DemographyClassBreak[] = [];
  for (let i = 0; i < classCountActual; i += 1) {
    const bMin = boundaries[i];
    const bMax = boundaries[i + 1];
    breaks.push({
      index: i,
      min: bMin,
      max: bMax,
      color: palette[i],
      label:
        bMin === bMax
          ? `${formatBreakNumber(bMin, config.metric)} ${unitLabel}`
          : `${formatBreakNumber(bMin, config.metric)} – ${formatBreakNumber(bMax, config.metric)} ${unitLabel}`,
      count: 0,
    });
  }

  for (const item of positiveItems) {
    let assignedIdx = breaks.length - 1;
    for (let i = 0; i < breaks.length; i += 1) {
      const br = breaks[i];
      if (i === breaks.length - 1) {
        if (item.value >= br.min && item.value <= br.max + 1e-6) {
          assignedIdx = i;
          break;
        }
      } else if (item.value >= br.min && item.value < br.max) {
        assignedIdx = i;
        break;
      }
    }
    breaks[assignedIdx].count += 1;
    featureColors[item.id] = breaks[assignedIdx].color;
  }

  return {
    metric: config.metric,
    method: config.classificationMethod,
    unitLabel,
    breaks,
    zeroColor: config.zeroColor,
    noDataColor: config.noDataColor,
    zeroCount,
    noDataCount,
    validNonZeroCount: positiveItems.length,
    minValidValue: minVal,
    maxValidValue: maxVal,
    featureColors,
  };
}

export function extractNeighborhoodMetricValue(
  ind: NeighborhoodDemographyIndicator,
  metric: DemographyThematicMetric,
): number | null {
  switch (metric) {
    case 'population':
      return ind.estimatedPopulation;
    case 'population_pmv':
      return ind.officialPmvPopulation2022;
    case 'density':
      return ind.demographicDensityHabKm2;
    case 'households':
      return ind.estimatedHouseholds;
    case 'isochroneReachPopulation':
      return ind.isochroneReachPopulation;
  }
}

export function extractTractMetricValue(
  tract: CensusTractFeature,
  metric: DemographyThematicMetric,
): number | null {
  switch (metric) {
    case 'population':
    case 'population_pmv':
      return tract.population2022;
    case 'density':
      return tract.population2022 !== null && tract.areaKm2 > 0
        ? Number((tract.population2022 / tract.areaKm2).toFixed(1))
        : null;
    case 'households':
      return tract.households2022;
    case 'isochroneReachPopulation':
      return tract.population2022;
  }
}

export interface PmvVsIbgeNeighborhoodDiffRow {
  neighborhoodId: string;
  neighborhoodName: string;
  officialCode: string | null;
  pmvPopulation: number | null;
  tractPopulation: number | null;
  diffAbsolute: number | null;
  diffPercent: number | null;
  associatedTractCount: number;
  hasSplitTracts: boolean;
}

export interface PmvVsIbgeComparisonSummary {
  neighborhoodsWithPmvCount: number;
  neighborhoodsWithTractsCount: number;
  totalPmvPopulation: number | null;
  totalPmvHouseholds: number | null;
  totalTractAggregatedInNeighborhoods: number | null;
  totalRawCensusPopulation: number | null;
  unmatchedBorderPopulation: number;
  pmvVsNeighborhoodAggDiffAbsolute: number | null;
  pmvVsNeighborhoodAggDiffPercent: number | null;
  topDivergences: PmvVsIbgeNeighborhoodDiffRow[];
  allComparisons: PmvVsIbgeNeighborhoodDiffRow[];
}

/**
 * Consolida o comparativo explícito entre os totais publicados pela PMV (HubGeoweb ID 44)
 * e os valores agregados a partir dos setores censitários reais do IBGE (Censo 2022).
 */
export function buildPmvVsIbgeComparisonSummary(
  indicators: NeighborhoodDemographyIndicator[],
  auditSummary: DemographyAuditSummary | null,
): PmvVsIbgeComparisonSummary | null {
  if (indicators.length === 0) return null;

  let pmvCount = 0;
  let pmvSum = 0;
  let pmvDomCount = 0;
  let pmvDomSum = 0;
  let tractCount = 0;
  let tractSum = 0;

  const rows: PmvVsIbgeNeighborhoodDiffRow[] = [];

  for (const ind of indicators) {
    if (ind.officialPmvPopulation2022 !== null) {
      pmvCount += 1;
      pmvSum += ind.officialPmvPopulation2022;
    }
    if (ind.officialPmvHouseholds2022 !== null) {
      pmvDomCount += 1;
      pmvDomSum += ind.officialPmvHouseholds2022;
    }
    if (ind.tractAggregatedPopulation2022 !== null) {
      tractCount += 1;
      tractSum += ind.tractAggregatedPopulation2022;
    }

    if (ind.officialPmvPopulation2022 !== null || ind.tractAggregatedPopulation2022 !== null) {
      rows.push({
        neighborhoodId: ind.neighborhoodId,
        neighborhoodName: ind.neighborhoodName,
        officialCode: ind.officialCode,
        pmvPopulation: ind.officialPmvPopulation2022,
        tractPopulation: ind.tractAggregatedPopulation2022,
        diffAbsolute: ind.pmvVsTractsDiffAbsolute,
        diffPercent: ind.pmvVsTractsDiffPercent,
        associatedTractCount: ind.associatedTractCount,
        hasSplitTracts: ind.hasSplitTracts,
      });
    }
  }

  rows.sort(
    (a, b) => Math.abs(b.diffAbsolute ?? -1) - Math.abs(a.diffAbsolute ?? -1),
  );

  const totalPmvPopulation = pmvCount > 0 ? Number(pmvSum.toFixed(1)) : null;
  const totalPmvHouseholds = pmvDomCount > 0 ? Number(pmvDomSum.toFixed(1)) : null;
  const totalTractAggregatedInNeighborhoods =
    tractCount > 0 ? Number(tractSum.toFixed(1)) : null;

  const pmvVsNeighborhoodAggDiffAbsolute =
    totalPmvPopulation !== null && totalTractAggregatedInNeighborhoods !== null
      ? Number((totalTractAggregatedInNeighborhoods - totalPmvPopulation).toFixed(1))
      : null;

  const pmvVsNeighborhoodAggDiffPercent =
    pmvVsNeighborhoodAggDiffAbsolute !== null &&
    totalPmvPopulation !== null &&
    totalPmvPopulation > 0
      ? Number(((pmvVsNeighborhoodAggDiffAbsolute / totalPmvPopulation) * 100).toFixed(2))
      : null;

  return {
    neighborhoodsWithPmvCount: pmvCount,
    neighborhoodsWithTractsCount: tractCount,
    totalPmvPopulation,
    totalPmvHouseholds,
    totalTractAggregatedInNeighborhoods,
    totalRawCensusPopulation: auditSummary?.totalCensusPopulation ?? null,
    unmatchedBorderPopulation: auditSummary?.unmatchedPopulation ?? 0,
    pmvVsNeighborhoodAggDiffAbsolute,
    pmvVsNeighborhoodAggDiffPercent,
    topDivergences: rows.slice(0, 10),
    allComparisons: rows,
  };
}

/**
 * Monta o comparativo estruturado entre dois ou mais bairros selecionados.
 */
export function buildNeighborhoodComparison(
  neighborhoodIds: string[],
  indicators: NeighborhoodDemographyIndicator[],
): NeighborhoodComparisonResult | null {
  const uniqueIds = Array.from(new Set(neighborhoodIds));
  const indMap = new Map(indicators.map((i) => [i.neighborhoodId, i]));
  const items: NeighborhoodComparisonEntry[] = [];

  for (const id of uniqueIds) {
    const ind = indMap.get(id);
    if (!ind) continue;
    items.push({
      neighborhoodId: ind.neighborhoodId,
      neighborhoodName: ind.neighborhoodName,
      officialCode: ind.officialCode,
      estimatedPopulation: ind.estimatedPopulation,
      populationStatus: ind.populationStatus,
      estimatedHouseholds: ind.estimatedHouseholds,
      householdsStatus: ind.householdsStatus,
      areaKm2: ind.areaKm2,
      areaHa: ind.areaHa,
      demographicDensityHabKm2: ind.demographicDensityHabKm2,
      municipalSharePct: ind.municipalSharePct,
      associatedTractCount: ind.associatedTractCount,
      equipmentCount: ind.equipmentCount,
      isochroneReachPopulation: ind.isochroneReachPopulation,
      hasSplitTracts: ind.hasSplitTracts,
    });
  }

  if (items.length === 0) return null;

  const popValid = items
    .map((i) => i.estimatedPopulation)
    .filter((v): v is number => v !== null);
  const domValid = items
    .map((i) => i.estimatedHouseholds)
    .filter((v): v is number => v !== null);
  const eqValid = items
    .map((i) => i.equipmentCount)
    .filter((v): v is number => v !== null);

  const populationSum =
    popValid.length > 0 ? Number(popValid.reduce((a, b) => a + b, 0).toFixed(1)) : null;
  const householdsSum =
    domValid.length > 0 ? Number(domValid.reduce((a, b) => a + b, 0).toFixed(1)) : null;
  const areaKm2Sum = Number(items.reduce((a, b) => a + b.areaKm2, 0).toFixed(4));
  const weightedDensityHabKm2 =
    populationSum !== null && areaKm2Sum > 0
      ? Number((populationSum / areaKm2Sum).toFixed(1))
      : null;
  const equipmentCountSum =
    eqValid.length > 0 ? eqValid.reduce((a, b) => a + b, 0) : null;

  const limitations: string[] = [];
  if (items.some((i) => i.hasSplitTracts)) {
    limitations.push(
      'Pelo menos um bairro comparado inclui setores censitários divididos por ponderação proporcional de área.',
    );
  }
  if (items.some((i) => i.populationStatus === 'unavailable')) {
    limitations.push(
      'Um ou mais bairros selecionados não possuem população censitária associada e não entram na soma populacional.',
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    referenceYear: 2022,
    items,
    totals: {
      populationSum,
      householdsSum,
      areaKm2Sum,
      weightedDensityHabKm2,
      equipmentCountSum,
    },
    limitations,
  };
}

/**
 * Constrói o GeoJSON temático pronto para renderização coroplética no MapLibre e inspeção de clique,
 * suportando alternância instantânea entre Bairros e Setores Censitários (inclusive filtrados por bairro).
 */
export function buildDemographyThematicFeatureCollection(params: {
  displayUnit: DemographyDisplayUnit;
  neighborhoods: NeighborhoodFeature[];
  indicators: NeighborhoodDemographyIndicator[];
  tracts: CensusTractFeature[];
  correspondences: TractNeighborhoodCorrespondence[];
  classification: DemographyClassificationResult;
  metric: DemographyThematicMetric;
  highlightedBairroId?: string | null;
  filterTractsByNeighborhoodId?: string | null;
}): FeatureCollection<Polygon | MultiPolygon> {
  const {
    displayUnit,
    neighborhoods,
    indicators,
    tracts,
    correspondences,
    classification,
    metric,
    highlightedBairroId,
    filterTractsByNeighborhoodId,
  } = params;

  if (displayUnit === 'tracts') {
    let allowedTractIds: Set<string> | null = null;
    if (filterTractsByNeighborhoodId) {
      allowedTractIds = new Set(
        correspondences
          .filter((c) => c.neighborhoodId === filterTractsByNeighborhoodId)
          .map((c) => c.tractId),
      );
    }

    const features: Feature<Polygon | MultiPolygon>[] = [];
    for (const t of tracts) {
      if (allowedTractIds && !allowedTractIds.has(t.tractId)) continue;
      const val = extractTractMetricValue(t, metric);
      const color = classification.featureColors[t.tractId] ?? classification.noDataColor;
      const density =
        t.population2022 !== null && t.areaKm2 > 0
          ? Number((t.population2022 / t.areaKm2).toFixed(1))
          : null;

      features.push({
        type: 'Feature',
        geometry: t.geometry.geometry,
        properties: {
          ...t.rawProperties,
          _geoarch_demography_tract: true,
          _demo_unit: 'tracts',
          _demo_id: t.tractId,
          _demo_name: `Setor ${t.tractId}`,
          _demo_color: color,
          _demo_value: val,
          _demo_status: t.statisticalStatus,
          _demo_label:
            val !== null
              ? `${val.toLocaleString('pt-BR', {maximumFractionDigits: 1})} ${classification.unitLabel}`
              : 'Sem dados',
          _demo_population: t.population2022,
          _demo_households: t.households2022,
          _demo_density: density,
          _demo_area_km2: Number(t.areaKm2.toFixed(4)),
          _demo_is_highlighted: false,
          CD_SETOR: t.tractId,
          v0001_populacao_2022: t.population2022,
          v0002_domicilios_2022: t.households2022,
        },
      });
    }

    return {type: 'FeatureCollection', features};
  }

  const indMap = new Map(indicators.map((i) => [i.neighborhoodId, i]));
  const features: Feature<Polygon | MultiPolygon>[] = [];

  for (const nb of neighborhoods) {
    const ind = indMap.get(nb.neighborhoodId);
    const val = ind ? extractNeighborhoodMetricValue(ind, metric) : null;
    const color =
      classification.featureColors[nb.neighborhoodId] ?? classification.noDataColor;
    const isHighlighted = highlightedBairroId === nb.neighborhoodId;

    features.push({
      type: 'Feature',
      geometry: nb.geometry.geometry,
      properties: {
        ...nb.rawProperties,
        _geoarch_demography_bairro: true,
        _demo_unit: 'neighborhoods',
        _demo_id: nb.neighborhoodId,
        _demo_name: nb.name,
        _demo_color: color,
        _demo_value: val,
        _demo_status: ind?.populationStatus ?? 'unavailable',
        _demo_label:
          val !== null
            ? `${val.toLocaleString('pt-BR', {maximumFractionDigits: 1})} ${classification.unitLabel}`
            : 'Sem dados',
        _demo_population: ind?.estimatedPopulation ?? null,
        _demo_households: ind?.estimatedHouseholds ?? null,
        _demo_density: ind?.demographicDensityHabKm2 ?? null,
        _demo_area_km2: Number(nb.areaKm2.toFixed(4)),
        _demo_area_ha: Number(nb.areaHa.toFixed(2)),
        _demo_tract_count: ind?.associatedTractCount ?? 0,
        _demo_is_highlighted: isHighlighted,
        nome_bairro: nb.name,
        codigo_oficial: nb.officialCode,
        populacao_estimada_2022: ind?.estimatedPopulation ?? null,
        populacao_publicada_pmv_2022: ind?.officialPmvPopulation2022 ?? null,
        populacao_agregada_setores_2022: ind?.tractAggregatedPopulation2022 ?? null,
        diferenca_pmv_vs_setores_hab: ind?.pmvVsTractsDiffAbsolute ?? null,
        domicilios_estimados_2022: ind?.estimatedHouseholds ?? null,
        densidade_hab_km2: ind?.demographicDensityHabKm2 ?? null,
      },
    });
  }

  return {type: 'FeatureCollection', features};
}

/**
 * Gera a camada vetorial de auditoria espacial para destacar no mapa os setores
 * sem correspondência, de borda/costa, microdiferenças, divididos ou normalizados de >100%.
 */
export function buildDemographyAuditMapFeatureCollection(params: {
  filterMode: DemographyAuditFilterMode;
  tracts: CensusTractFeature[];
  correspondences: TractNeighborhoodCorrespondence[];
  auditSummary: DemographyAuditSummary | null;
}): FeatureCollection<Polygon | MultiPolygon> | null {
  const {filterMode, tracts, correspondences, auditSummary} = params;
  if (filterMode === 'none' || !auditSummary || tracts.length === 0) return null;

  const unmatchedMap = new Map(auditSummary.unmatchedTracts.map((u) => [u.tractId, u]));
  const corrByTract = new Map<string, TractNeighborhoodCorrespondence[]>();
  for (const c of correspondences) {
    const arr = corrByTract.get(c.tractId) ?? [];
    arr.push(c);
    corrByTract.set(c.tractId, arr);
  }

  const features: Feature<Polygon | MultiPolygon>[] = [];

  for (const t of tracts) {
    const unm = unmatchedMap.get(t.tractId);
    const corrs = corrByTract.get(t.tractId) ?? [];
    const isSplit = corrs.some((c) => c.isSplitTract);
    const hasNormalizedOverlap = corrs.some((c) => c.normalizedFromOverlap);

    let category:
      | 'unmatched'
      | 'partial-boundary'
      | 'border-sliver'
      | 'split'
      | 'overlaps-gt100'
      | null = null;

    if (unm?.auditCategory === 'unmatched') category = 'unmatched';
    else if (unm?.auditCategory === 'partial-boundary') category = 'partial-boundary';
    else if (unm?.auditCategory === 'border-sliver') category = 'border-sliver';
    else if (hasNormalizedOverlap) category = 'overlaps-gt100';
    else if (isSplit) category = 'split';

    if (!category) continue;

    const matches =
      (filterMode === 'all-divergences' &&
        (unm !== undefined || hasNormalizedOverlap)) ||
      (filterMode === 'unmatched' && unm?.auditCategory === 'unmatched') ||
      (filterMode === 'partial-boundary' && unm?.auditCategory === 'partial-boundary') ||
      (filterMode === 'border-sliver' && unm?.auditCategory === 'border-sliver') ||
      (filterMode === 'split' && isSplit) ||
      (filterMode === 'overlaps-gt100' && hasNormalizedOverlap);

    if (!matches) continue;

    const colorMap: Record<NonNullable<typeof category>, string> = {
      unmatched: '#dc2626',
      'partial-boundary': '#ea580c',
      'border-sliver': '#eab308',
      split: '#6366f1',
      'overlaps-gt100': '#a855f7',
    };
    const labelMap: Record<NonNullable<typeof category>, string> = {
      unmatched: 'Sem correspondência (0% nos bairros)',
      'partial-boundary': 'Divergência de borda / costa (< 99,5%)',
      'border-sliver': 'Microdiferença de limite (99,5%–99,99%)',
      split: 'Setor dividido entre bairros',
      'overlaps-gt100': 'Soma bruta > 100% normalizada',
    };

    const effectiveCategory =
      filterMode === 'split' && isSplit
        ? 'split'
        : filterMode === 'overlaps-gt100' && hasNormalizedOverlap
          ? 'overlaps-gt100'
          : category;

    features.push({
      type: 'Feature',
      geometry: t.geometry.geometry,
      properties: {
        ...t.rawProperties,
        _geoarch_demography_audit: true,
        _demo_unit: 'tracts',
        _demo_id: t.tractId,
        _demo_name: `Auditoria · Setor ${t.tractId}`,
        _demo_audit_category: effectiveCategory,
        _demo_audit_color: colorMap[effectiveCategory],
        _demo_audit_label: labelMap[effectiveCategory],
        CD_SETOR: t.tractId,
        populacao_censo_2022: t.population2022,
        populacao_nao_atribuida: unm?.unattributedPopulation ?? 0,
        cobertura_bairros_pct: unm ? unm.percentCovered : 100,
        externo_nao_atribuido_pct: unm ? unm.percentUncovered : 0,
        bairros_associados: corrs
          .map((c) => `${c.neighborhoodName} (${formatIntersectionPercent(c.percentOfTractInNeighborhood)})`)
          .join('; '),
      },
    });
  }

  return {type: 'FeatureCollection', features};
}
