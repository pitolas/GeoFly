import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as turf from '@turf/turf';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import type {
  BuildableEnvelopeResult,
  ParcelCapacityResult,
} from '../../types/geoarch';
import {sirgasUtm24SToWgs84} from '../crs';
import {
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
} from '../buildableEnvelope3D';
import {
  SETBACK_AUDIT_TOLERANCE_M,
  buildSetbackAuditCsvText,
  buildSetbackAuditGeoJson,
  buildSetbackAuditJsonPayload,
  computeSetbackAudit,
  segmentToFootprintsClosestUtm,
  segmentToSegmentClosestUtm,
  suggestBoundaryClassificationsFromFronts,
} from '../setbackAudit';
import {SetbackAuditSection} from '../../components/SetbackAuditSection';

const E0 = 365000;
const N0 = 7755000;

function makePolyUtmWgs(ringUtm: [number, number][]): Feature<Polygon> {
  const closed = [...ringUtm, ringUtm[0]];
  return turf.polygon([closed.map(([e, n]) => sirgasUtm24SToWgs84(e, n))]) as Feature<Polygon>;
}

function makeLotFromRingUtm(
  ringUtm: [number, number][],
  opts?: {lotId?: string; cadastralCode?: string; zoneCode?: string},
): ParcelCapacityResult {
  const poly = makePolyUtmWgs(ringUtm);
  const area = turf.area(poly);
  const bbox = turf.bbox(poly) as [number, number, number, number];
  const zoneCode = opts?.zoneCode ?? 'ZOP 4';
  return {
    lotId: opts?.lotId ?? 'LOT-AUDIT-1',
    objectId: 1,
    cadastralCode: opts?.cadastralCode ?? '03.03.018.0143',
    officialAreaM2: area,
    geometricAreaM2: area,
    effectiveAreaM2: area,
    areaDivergencePct: 0,
    neighborhoodId: '1',
    neighborhoodName: 'Vitória',
    crossesNeighborhoodBoundary: false,
    blockId: '1',
    blockCode: '001',
    zonePortions: [
      {
        zoneCode,
        zoneName: zoneCode,
        effectiveAreaM2: area,
        percentOfLot: 100,
        caBasic: null,
        caMax: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceStatus: 'pending',
        notes: null,
      },
    ],
    zoneCodesSummary: zoneCode,
    dominantZoneCode: zoneCode,
    hasMultipleZones: false,
    uncoveredZoneAreaM2: 0,
    hasZoneOverlap: false,
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    builtAreaTotalM2: null,
    builtAreaComputableM2: null,
    builtAreaSource: 'unavailable',
    potentialRemainingM2: null,
    status: 'missing-params',
    issues: [],
    geometry: poly,
    bbox,
    centroid: turf.centroid(poly).geometry.coordinates as [number, number],
  } as unknown as ParcelCapacityResult;
}

function withCustomFootprint(
  base: BuildableEnvelopeResult,
  footprint: Feature<Polygon | MultiPolygon>,
  mode: 'raw-setbacks' | 'adjusted-to-tp' = 'raw-setbacks',
): BuildableEnvelopeResult {
  const fc = {type: 'FeatureCollection' as const, features: [footprint]};
  return {
    ...base,
    activeGeometryMode: mode,
    mapGeoJson: {
      ...base.mapGeoJson,
      envelopes: fc,
      rawSetbackEnvelopes: mode === 'raw-setbacks' ? fc : base.mapGeoJson.rawSetbackEnvelopes,
      adjustedEnvelopes: mode === 'adjusted-to-tp' ? fc : base.mapGeoJson.adjustedEnvelopes,
    },
  };
}

test('1. Primitiva exata segmento ↔ segmento detecta interseção, paralelismo e extremidades em EPSG:31984', () => {
  const cross = segmentToSegmentClosestUtm([0, 0], [10, 0], [5, -2], [5, 2]);
  assert.equal(cross.distance, 0);
  assert.deepEqual(cross.pOnAB, [5, 0]);

  const parallel = segmentToSegmentClosestUtm([0, 0], [10, 0], [2, 3], [8, 3]);
  assert.ok(Math.abs(parallel.distance - 3) < 1e-9);

  const overlap = segmentToSegmentClosestUtm([0, 0], [10, 0], [5, 0], [15, 0]);
  assert.equal(overlap.distance, 0);

  const polyWithHole = [
    {
      rings: [
        [[0, 0], [20, 0], [20, 20], [0, 20]] as [number, number][],
        [[5, 5], [15, 5], [15, 15], [5, 15]] as [number, number][],
      ],
    },
  ];
  const fromInsideHole = segmentToFootprintsClosestUtm([8, 10], [12, 10], polyWithHole);
  assert.ok(fromInsideHole);
  assert.ok(Math.abs(fromInsideHole.distance - 3) < 1e-9);
});

test('2. Lote retangular: afastamento exatamente igual ao exigido (3,0 m frontal; 1,5 m laterais/fundos) resulta em Atende', () => {
  const lot = makeLotFromRingUtm([
    [E0, N0],
    [E0 + 20, N0],
    [E0 + 20, N0 + 30],
    [E0, N0 + 30],
  ]);
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0]; // sul = frontal (3,0 m)
  params.frontalSetbackM = {value: 3, provenance: 'manual-hypothetical', sourceRef: null};
  params.lateralSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.rearSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.occupancyRatePct = {value: 100, provenance: 'manual-hypothetical', sourceRef: null};
  params.permeabilityRatePct = {value: null, provenance: 'unavailable', sourceRef: null};
  params.applyAnnex15Setbacks = false;
  params.boundaryClassifications = {
    0: 'frontal',
    1: 'lateral',
    2: 'rear',
    3: 'lateral',
  };

  const env = computeBuildableEnvelope3D({lot, params});
  const audit = computeSetbackAudit({lot, envelopeResult: env, params});

  assert.equal(audit.crs, 'EPSG:31984');
  assert.equal(audit.summary.totalEdges, 4);
  assert.equal(audit.summary.verifiedCount, 4);
  assert.equal(audit.summary.compliantCount, 4);
  assert.equal(audit.summary.nonCompliantCount, 0);
  assert.equal(audit.summary.pendingClassificationCount, 0);

  const eFront = audit.edges.find((e) => e.edgeIndex === 0)!;
  const eRight = audit.edges.find((e) => e.edgeIndex === 1)!;
  const eRear = audit.edges.find((e) => e.edgeIndex === 2)!;
  assert.ok(Math.abs(eFront.measuredMinDistanceM - 3.0) <= SETBACK_AUDIT_TOLERANCE_M);
  assert.ok(Math.abs(eRight.measuredMinDistanceM - 1.5) <= SETBACK_AUDIT_TOLERANCE_M);
  assert.ok(Math.abs(eRear.measuredMinDistanceM - 1.5) <= SETBACK_AUDIT_TOLERANCE_M);
});

test('3. Lote triangular e lote côncavo (em L): mede segmentos reais sem depender de centroides ou bounding boxes', () => {
  // Lote triangular
  const triLot = makeLotFromRingUtm([
    [E0, N0],
    [E0 + 30, N0],
    [E0 + 15, N0 + 26],
  ]);
  const triParams = createDefaultEnvelopeParams({lot: triLot});
  triParams.frontMode = 'manual-edge';
  triParams.frontEdgeIndices = [0];
  triParams.frontalSetbackM = {value: 3, provenance: 'manual-hypothetical', sourceRef: null};
  triParams.lateralSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  triParams.rearSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  triParams.occupancyRatePct = {value: 100, provenance: 'manual-hypothetical', sourceRef: null};
  triParams.applyAnnex15Setbacks = false;
  triParams.boundaryClassifications = {0: 'frontal', 1: 'lateral', 2: 'lateral'};
  const triEnv = computeBuildableEnvelope3D({lot: triLot, params: triParams});
  const triAudit = computeSetbackAudit({lot: triLot, envelopeResult: triEnv, params: triParams});
  assert.equal(triAudit.summary.totalEdges, 3);
  assert.equal(triAudit.summary.verifiedCount, 3);
  assert.ok(triAudit.summary.minMeasuredDistanceM !== null && triAudit.summary.minMeasuredDistanceM >= 1.49);

  // Lote côncavo (em L) com implantação invadindo reentrância interna
  const lLot = makeLotFromRingUtm([
    [E0, N0],
    [E0 + 30, N0],
    [E0 + 30, N0 + 15],
    [E0 + 15, N0 + 15],
    [E0 + 15, N0 + 30],
    [E0, N0 + 30],
  ]);
  const lParams = createDefaultEnvelopeParams({lot: lLot});
  lParams.frontMode = 'manual-edge';
  lParams.frontEdgeIndices = [0];
  lParams.frontalSetbackM = {value: 3, provenance: 'manual-hypothetical', sourceRef: null};
  lParams.lateralSetbackM = {value: 2, provenance: 'manual-hypothetical', sourceRef: null};
  lParams.rearSetbackM = {value: 2, provenance: 'manual-hypothetical', sourceRef: null};
  lParams.boundaryClassifications = {
    0: 'frontal',
    1: 'lateral',
    2: 'lateral',
    3: 'lateral',
    4: 'rear',
    5: 'lateral',
  };
  const lEnvBase = computeBuildableEnvelope3D({lot: lLot, params: lParams});
  // Implantação hipotética cuja quina chega a 0,50 m do canto côncavo (15, 15) — abaixo de 2,0 m
  const concaveConflictFootprint = makePolyUtmWgs([
    [E0 + 4, N0 + 4],
    [E0 + 14.5, N0 + 4],
    [E0 + 14.5, N0 + 14.5],
    [E0 + 4, N0 + 14.5],
  ]);
  const lAudit = computeSetbackAudit({
    lot: lLot,
    envelopeResult: withCustomFootprint(lEnvBase, concaveConflictFootprint, 'raw-setbacks'),
    params: lParams,
  });
  assert.equal(lAudit.summary.totalEdges, 6);
  assert.ok(lAudit.summary.nonCompliantCount >= 2);
  const edgeInner = lAudit.edges.find((e) => e.edgeIndex === 3)!;
  assert.ok(edgeInner.measuredMinDistanceM < 1.0, `Esperado < 1,0 m no trecho interno, obtido ${edgeInner.measuredMinDistanceM}`);
  assert.equal(edgeInner.status, 'non-compliant');
});

test('4. Lote de esquina com múltiplas frentes, divisas não classificadas, encostada na divisa e afastamento insuficiente', () => {
  const lot = makeLotFromRingUtm([
    [E0, N0],
    [E0 + 25, N0],
    [E0 + 25, N0 + 25],
    [E0, N0 + 25],
  ]);
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0, 1]; // esquina: duas testadas frontais
  params.frontalSetbackM = {value: 3, provenance: 'manual-hypothetical', sourceRef: null};
  params.lateralSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.rearSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.occupancyRatePct = {value: 100, provenance: 'manual-hypothetical', sourceRef: null};
  params.applyAnnex15Setbacks = false;

  // Sem classificar 2 e 3: devem permanecer 'unclassified' / 'pending-classification'
  const envBase = computeBuildableEnvelope3D({lot, params});
  const partialAudit = computeSetbackAudit({lot, envelopeResult: envBase, params});
  assert.equal(partialAudit.hasMultipleFronts, true);
  assert.equal(partialAudit.isCornerLike, true);
  assert.equal(partialAudit.summary.verifiedCount, 2);
  assert.equal(partialAudit.summary.pendingClassificationCount, 2);

  // Implantação encostada na divisa oeste (0 m) e a 1,20 m da sul (< 3,0 m exigido)
  const conflictParams = {
    ...params,
    boundaryClassifications: {0: 'frontal', 1: 'frontal', 2: 'lateral', 3: 'lateral'} as const,
  };
  const badFootprint = makePolyUtmWgs([
    [E0, N0 + 1.2], // encosta em x=E0 (oeste), 1,2 m de y=N0 (sul)
    [E0 + 20, N0 + 1.2], // 5 m de leste
    [E0 + 20, N0 + 23.5], // 1,5 m exato de norte
    [E0, N0 + 23.5],
  ]);
  const badAudit = computeSetbackAudit({
    lot,
    envelopeResult: withCustomFootprint(envBase, badFootprint, 'raw-setbacks'),
    params: conflictParams,
  });

  const eSouth = badAudit.edges.find((e) => e.edgeIndex === 0)!;
  const eEast = badAudit.edges.find((e) => e.edgeIndex === 1)!;
  const eNorth = badAudit.edges.find((e) => e.edgeIndex === 2)!;
  const eWest = badAudit.edges.find((e) => e.edgeIndex === 3)!;

  assert.equal(eSouth.status, 'non-compliant');
  assert.ok(Math.abs(eSouth.measuredMinDistanceM - 1.2) < 0.02);
  assert.ok((eSouth.deltaM ?? 0) < -1.7);

  assert.equal(eEast.status, 'compliant');
  assert.ok(Math.abs(eEast.measuredMinDistanceM - 5.0) < 0.02);

  assert.equal(eNorth.status, 'compliant');
  assert.ok(Math.abs(eNorth.measuredMinDistanceM - 1.5) < 0.02);

  assert.equal(eWest.status, 'non-compliant');
  assert.equal(eWest.isTouchingOrOutside, true);
  assert.ok(eWest.measuredMinDistanceM <= SETBACK_AUDIT_TOLERANCE_M);
  assert.ok(badAudit.summary.touchingCount >= 1);

  // Helper explícito de sugestão classifica frentes e restantes sem sobrescrever frentes
  const suggested = suggestBoundaryClassificationsFromFronts(badAudit.edges, [0]);
  assert.equal(suggested[0], 'frontal');
  assert.equal(suggested[2], 'rear');
  assert.equal(suggested[1], 'lateral');
  assert.equal(suggested[3], 'lateral');
});

test('5. Caso real 03.03.018.0143 (ZOP 4, 9.938,2 m²): alternância bruto vs ajustado TO 60% e exportações CSV/JSON/GeoJSON', () => {
  const side = Math.sqrt(9938.2);
  const lot = makeLotFromRingUtm(
    [
      [E0, N0],
      [E0 + side, N0],
      [E0 + side, N0 + side],
      [E0, N0 + side],
    ],
    {lotId: 'LOT-ZOP4-0143', cadastralCode: '03.03.018.0143', zoneCode: 'ZOP 4'},
  );
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0];
  params.frontalSetbackM = {value: 3.0, provenance: 'manual-hypothetical', sourceRef: null};
  params.lateralSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.rearSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.occupancyRatePct = {value: 60, provenance: 'manual-hypothetical', sourceRef: null};
  params.permeabilityRatePct = {value: 10, provenance: 'manual-hypothetical', sourceRef: null};
  params.buildingHeightM = {value: 15, provenance: 'manual-hypothetical', sourceRef: null};
  params.applyAnnex15Setbacks = false;
  params.boundaryClassifications = {0: 'frontal', 1: 'lateral', 2: 'rear', 3: 'lateral'};

  const env = computeBuildableEnvelope3D({lot, params});
  const auditRaw = computeSetbackAudit({
    lot,
    envelopeResult: env,
    params,
    geometryMode: 'raw-setbacks',
  });
  const auditAdj = computeSetbackAudit({
    lot,
    envelopeResult: env,
    params,
    geometryMode: 'adjusted-to-tp',
  });

  assert.equal(auditRaw.geometryMode, 'raw-setbacks');
  assert.equal(auditAdj.geometryMode, 'adjusted-to-tp');
  assert.equal(auditRaw.summary.nonCompliantCount, 0);
  assert.equal(auditAdj.summary.nonCompliantCount, 0);
  // No corte ajustado para TO 60%, pelo menos uma divisa ganha folga maior do que no bruto
  const maxRaw = Math.max(...auditRaw.edges.map((e) => e.measuredMinDistanceM));
  const maxAdj = Math.max(...auditAdj.edges.map((e) => e.measuredMinDistanceM));
  assert.ok(maxAdj > maxRaw + 10, `Esperado folga maior no ajustado (${maxAdj}) vs bruto (${maxRaw})`);

  // Exportações CSV, JSON e GeoJSON
  const csv = buildSetbackAuditCsvText(auditAdj);
  assert.ok(csv.includes('EPSG:31984'));
  assert.ok(csv.includes('DIV-01'));
  assert.ok(csv.includes('03.03.018.0143'));
  assert.ok(csv.includes('not-validated'));

  const json = buildSetbackAuditJsonPayload(auditAdj);
  assert.equal(json.schemaVersion, 'geovix-setback-audit-v1');
  assert.equal(json.crs.calculation, 'EPSG:31984');
  assert.equal(json.normativeValidationStatus, 'not-validated');
  assert.equal(json.edges.length, 4);

  const geojson = buildSetbackAuditGeoJson(auditAdj);
  assert.equal(geojson.type, 'FeatureCollection');
  assert.equal(
    geojson.features.filter((f) => f.properties?.feature_role === 'cadastral_boundary').length,
    4,
  );
  assert.equal(
    geojson.features.filter((f) => f.properties?.feature_role === 'setback_measurement_line')
      .length,
    4,
  );
  assert.equal(
    geojson.features.filter((f) => f.properties?.feature_role === 'setback_measurement_label')
      .length,
    4,
  );

  // Renderização UI de SetbackAuditSection
  const html = renderToStaticMarkup(
    React.createElement(SetbackAuditSection, {
      active: true,
      onToggleActive: () => {},
      visibleOnMap: true,
      onToggleVisibleOnMap: () => {},
      auditResult: auditAdj,
      selectedEdgeIndex: 0,
      onSelectEdgeIndex: () => {},
      activeGeometryMode: 'adjusted-to-tp',
      onChangeGeometryMode: () => {},
      frontEdgeIndices: [0],
      onSetEdgeCategory: () => {},
      onApplyClassifications: () => {},
      onClearClassifications: () => {},
      onExportCsv: () => {},
      onExportJson: () => {},
      onExportGeoJson: () => {},
    }),
  );
  assert.match(html, /setback-audit-section/);
  assert.match(html, /setback-audit-legal-disclaimer/);
  assert.match(html, /setback-audit-summary/);
  assert.match(html, /setback-audit-table/);
  assert.match(html, /DIV-01/);
  assert.match(html, /setback-audit-selected-detail/);
  assert.match(html, /setback-audit-export-csv/);
  assert.match(html, /setback-audit-export-json/);
  assert.match(html, /setback-audit-export-geojson/);
});
