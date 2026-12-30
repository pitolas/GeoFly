import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {JSDOM} from 'jsdom';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import type {Feature, Polygon} from 'geojson';
import type {
  LotBoundaryCategory,
  ParcelCapacityResult,
  SetbackAuditResult,
} from '../../types/geoarch';
import {
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
} from '../buildableEnvelope3D';
import {computeSetbackAudit} from '../setbackAudit';
import {
  DEFAULT_SETBACK_AUDIT_LABEL_MODE,
  SETBACK_AUDIT_LABEL_MODE_OPTIONS,
  buildSetbackAuditPopupElement,
  computeSmartSetbackAuditLabels,
  formatSetbackLabelPair,
  screenBoxesOverlap,
  type ScreenBox,
} from '../setbackAuditLabels';
import {SetbackAuditSection} from '../../components/SetbackAuditSection';

const ORIGIN_E = 363000;
const ORIGIN_N = 7753000;

function utmToWgs(e: number, n: number): [number, number] {
  return proj4('EPSG:31984', 'EPSG:4326', [e, n]) as [number, number];
}

/**
 * Simula o lote cadastral 03.03.018.0143 (ZOP 4 — 9.938,2 m²) com 22 divisas,
 * sendo DIV-16 a DIV-22 pequenos segmentos frontais consecutivos em curva/quebra
 * (cenário crítico de sobreposição relatado na Fase 9.2.7.3.1).
 */
function buildLot03030180143With22Edges(): {
  lot: ParcelCapacityResult;
  frontIndices: number[];
  classifications: Record<number, LotBoundaryCategory>;
  audit: SetbackAuditResult;
} {
  const ringUtm: [number, number][] = [];
  // 15 segmentos laterais/fundos formando 3 lados amplos (~100 m × 100 m)
  // Leste (5 segmentos)
  for (let i = 0; i < 5; i++) ringUtm.push([ORIGIN_E + 100, ORIGIN_N + i * 20]);
  // Norte (5 segmentos)
  for (let i = 0; i < 5; i++) ringUtm.push([ORIGIN_E + 100 - i * 20, ORIGIN_N + 100]);
  // Oeste (5 segmentos)
  for (let i = 0; i < 5; i++) ringUtm.push([ORIGIN_E, ORIGIN_N + 100 - i * 20]);
  // Sul frontal (7 segmentos curtos: índices 15..21 => DIV-16..DIV-22)
  const frontBreakX = [0, 12, 26, 40, 56, 70, 85];
  for (let i = 0; i < frontBreakX.length; i++) {
    const slightCurveY = i % 2 === 0 ? 0 : 1.8;
    ringUtm.push([ORIGIN_E + frontBreakX[i], ORIGIN_N + slightCurveY]);
  }
  const closed = [...ringUtm, ringUtm[0]];
  const poly: Feature<Polygon> = turf.polygon([closed.map(([e, n]) => utmToWgs(e, n))]);
  const area = turf.area(poly);
  const bbox = turf.bbox(poly) as [number, number, number, number];

  const lot = {
    lotId: 'LOT-03030180143',
    objectId: 143,
    cadastralCode: '03.03.018.0143',
    officialAreaM2: 9938.2,
    geometricAreaM2: area,
    effectiveAreaM2: 9938.2,
    areaDivergencePct: 0,
    neighborhoodId: '1',
    neighborhoodName: 'Vitória',
    crossesNeighborhoodBoundary: false,
    blockId: '18',
    blockCode: '018',
    zonePortions: [
      {
        zoneCode: 'ZOP 4',
        zoneName: 'ZOP 4',
        effectiveAreaM2: 9938.2,
        percentOfLot: 100,
        caBasic: null,
        caMax: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceStatus: 'pending',
        notes: null,
      },
    ],
    zoneCodesSummary: 'ZOP 4',
    dominantZoneCode: 'ZOP 4',
    hasMultipleZones: false,
    uncoveredZoneAreaM2: 0,
    hasZoneOverlap: false,
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    builtAreaSource: 'unavailable',
    potentialRemainingM2: null,
    status: 'missing-params',
    issues: [],
    centroid: turf.centroid(poly).geometry.coordinates as [number, number],
    bbox,
    geometry: poly,
  } as unknown as ParcelCapacityResult;

  const frontIndices = [15, 16, 17, 18, 19, 20, 21]; // DIV-16..DIV-22
  const classifications: Record<number, LotBoundaryCategory> = {};
  for (let i = 0; i < 5; i++) classifications[i] = 'lateral';
  for (let i = 5; i < 10; i++) classifications[i] = 'rear';
  for (let i = 10; i < 15; i++) classifications[i] = 'lateral';
  for (const idx of frontIndices) classifications[idx] = 'frontal';

  const baseParams = createDefaultEnvelopeParams({lotSim: null, lot});
  const params = {
    ...baseParams,
    frontMode: 'manual-edge' as const,
    frontEdgeIndices: frontIndices,
    boundaryClassifications: classifications,
    frontalSetbackM: {...baseParams.frontalSetbackM, value: 3.0, provenance: 'manual-hypothetical' as const},
    lateralSetbackM: {...baseParams.lateralSetbackM, value: 1.5, provenance: 'manual-hypothetical' as const},
    rearSetbackM: {...baseParams.rearSetbackM, value: 1.5, provenance: 'manual-hypothetical' as const},
    occupancyRatePct: {...baseParams.occupancyRatePct, value: 60, provenance: 'manual-hypothetical' as const},
    permeabilityRatePct: {...baseParams.permeabilityRatePct, value: 10, provenance: 'manual-hypothetical' as const},
    buildingHeightM: {...baseParams.buildingHeightM, value: 15, provenance: 'manual-hypothetical' as const},
    activeGeometryMode: 'adjusted-to-tp' as const,
  };

  const env = computeBuildableEnvelope3D({
    lot,
    params,
    zonePortionsGeoJson: null,
    annex15Table: null,
  });

  const audit = computeSetbackAudit({
    lot,
    envelopeResult: env,
    params,
  });

  return {lot, frontIndices, classifications, audit};
}

/**
 * Projeção planar determinística simulando zoom, bearing (rotação) e pitch (inclinação) em pixels.
 */
function makeCameraProjector(opts: {
  zoom: number;
  bearingDeg?: number;
  pitchDeg?: number;
  centerE?: number;
  centerN?: number;
  width?: number;
  height?: number;
}) {
  const {
    zoom,
    bearingDeg = 0,
    pitchDeg = 0,
    centerE = ORIGIN_E + 50,
    centerN = ORIGIN_N + 50,
    width = 1000,
    height = 700,
  } = opts;
  // Escala aproximada em pixels/metro em Vitória (-20.3° lat)
  const pxPerMeter = (Math.pow(2, zoom) * 512) / (40075016.686 * Math.cos((-20.3 * Math.PI) / 180));
  const rad = (bearingDeg * Math.PI) / 180;
  const cosB = Math.cos(rad);
  const sinB = Math.sin(rad);
  const pitchScale = Math.max(0.25, Math.cos((pitchDeg * Math.PI) / 180));

  return (lngLat: [number, number]) => {
    const [e, n] = proj4('EPSG:4326', 'EPSG:31984', lngLat) as [number, number];
    const dx = (e - centerE) * pxPerMeter;
    const dy = -(n - centerN) * pxPerMeter;
    const rx = dx * cosB - dy * sinB;
    const ry = (dx * sinB + dy * cosB) * pitchScale;
    return {
      x: width / 2 + rx,
      y: height / 2 + ry,
    };
  };
}

test('1. Modo padrão é "selected" e opções expõem os 4 controles obrigatórios', () => {
  assert.equal(DEFAULT_SETBACK_AUDIT_LABEL_MODE, 'selected');
  assert.deepEqual(
    SETBACK_AUDIT_LABEL_MODE_OPTIONS.map((o) => o.label),
    ['Ocultar rótulos', 'Somente selecionados', 'Conflitos', 'Todos'],
  );
});

test('2. Lote 03.03.018.0143 (DIV-16..DIV-22 frontais): modo "selected" mostra apenas a selecionada e "hidden" oculta tudo', () => {
  const {audit} = buildLot03030180143With22Edges();
  assert.equal(audit.cadastralCode, '03.03.018.0143');
  assert.equal(audit.edges.length, 22);
  const frontalIds = audit.edges.filter((e) => e.category === 'frontal').map((e) => e.edgeId);
  assert.deepEqual(frontalIds, [
    'DIV-16',
    'DIV-17',
    'DIV-18',
    'DIV-19',
    'DIV-20',
    'DIV-21',
    'DIV-22',
  ]);

  const project = makeCameraProjector({zoom: 19});

  // hidden -> zero rótulos
  const hidden = computeSmartSetbackAuditLabels({
    auditResult: audit,
    labelMode: 'hidden',
    selectedEdgeIndex: 15,
    zoom: 19,
    project,
  });
  assert.equal(hidden.visibleCount, 0);
  assert.equal(hidden.labelCollection.features.length, 0);

  // selected -> exatamente 1 rótulo (DIV-16 com distância medida)
  const selected = computeSmartSetbackAuditLabels({
    auditResult: audit,
    labelMode: 'selected',
    selectedEdgeIndex: 15, // DIV-16
    zoom: 19,
    project,
  });
  assert.equal(selected.visibleCount, 1);
  const f = selected.labelCollection.features[0];
  assert.equal(f.properties?._audit_edge_id, 'DIV-16');
  assert.equal(f.properties?._audit_selected, true);
  assert.ok(String(f.properties?._audit_display_label).startsWith('DIV-16 · '));
});

test('3. Modo "all" garante zero sobreposição de caixas de tela em diferentes zooms, rotações e inclinações', () => {
  const {audit} = buildLot03030180143With22Edges();

  const cameraCases = [
    {zoom: 16, bearingDeg: 0, pitchDeg: 0},
    {zoom: 17.5, bearingDeg: 0, pitchDeg: 0},
    {zoom: 18.5, bearingDeg: 35, pitchDeg: 45},
    {zoom: 19.5, bearingDeg: 90, pitchDeg: 60},
    {zoom: 20.5, bearingDeg: 180, pitchDeg: 0},
  ];

  for (const cam of cameraCases) {
    const res = computeSmartSetbackAuditLabels({
      auditResult: audit,
      labelMode: 'all',
      selectedEdgeIndex: 18, // DIV-19
      zoom: cam.zoom,
      project: makeCameraProjector(cam),
      viewport: {width: 1000, height: 700},
    });
    const boxes = res.labelCollection.features.map(
      (feat) => feat.properties?._audit_screen_box as ScreenBox,
    );
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        assert.equal(
          screenBoxesOverlap(boxes[i], boxes[j]),
          false,
          `Sobreposição detectada em zoom=${cam.zoom} bearing=${cam.bearingDeg} pitch=${cam.pitchDeg} entre ${res.labelCollection.features[i].properties?._audit_edge_id} e ${res.labelCollection.features[j].properties?._audit_edge_id}`,
        );
      }
    }
    // A divisa selecionada sempre permanece visível
    assert.ok(
      res.labelCollection.features.some((feat) => feat.properties?._audit_edge_id === 'DIV-19'),
      `DIV-19 selecionada deveria estar visível em zoom=${cam.zoom}`,
    );
  }
});

test('4. Exibição simplificada oculta valores medidos em zoom baixo e preserva formato completo quando selecionada', () => {
  const {audit} = buildLot03030180143With22Edges();
  const sampleEdge = audit.edges[15];
  const pair = formatSetbackLabelPair(sampleEdge, audit.hasFootprint);
  assert.equal(pair.compact, 'DIV-16');
  assert.match(pair.full, /^DIV-16 · \d+,\d{2} m$/);

  const lowZoom = computeSmartSetbackAuditLabels({
    auditResult: audit,
    labelMode: 'all',
    selectedEdgeIndex: 15, // DIV-16 selecionada
    zoom: 16.0,
    project: makeCameraProjector({zoom: 16.0}),
    viewport: {width: 1000, height: 700},
  });

  for (const feat of lowZoom.labelCollection.features) {
    const text = String(feat.properties?._audit_display_label);
    if (feat.properties?._audit_edge_id === 'DIV-16') {
      assert.match(text, /^DIV-16 · /, 'divisa selecionada deve manter valor medido');
    } else {
      assert.equal(
        text.includes('·'),
        false,
        `divisa não selecionada em zoom baixo deveria ser compacta (${text})`,
      );
    }
  }
});

test('5. Modo "conflicts" prioriza exclusivamente divisas não conformes (e selecionada) sem alterar os cálculos EPSG:31984', () => {
  const {audit} = buildLot03030180143With22Edges();
  // Marca artificialmente uma cópia visual para garantir teste determinístico de conflitos
  const auditWithConflicts: SetbackAuditResult = {
    ...audit,
    edges: audit.edges.map((e, i) =>
      i === 16 || i === 17
        ? {...e, status: 'non-compliant', deltaM: -0.8}
        : {...e, status: 'compliant', deltaM: 0.5},
    ),
  };

  const res = computeSmartSetbackAuditLabels({
    auditResult: auditWithConflicts,
    labelMode: 'conflicts',
    selectedEdgeIndex: 0, // DIV-01 (conforme, mas selecionada)
    zoom: 19.5,
    project: makeCameraProjector({zoom: 19.5}),
  });

  const ids = res.labelCollection.features.map((f) => f.properties?._audit_edge_id);
  assert.ok(ids.includes('DIV-01'), 'selecionada deve ser exibida');
  assert.ok(ids.includes('DIV-17') || ids.includes('DIV-18'), 'ao menos um conflito deve ser exibido');
  for (const f of res.labelCollection.features) {
    const isSel = Boolean(f.properties?._audit_selected);
    const isConflict = f.properties?._audit_status === 'non-compliant';
    assert.ok(isSel || isConflict, 'modo conflitos não deve exibir divisas conformes não selecionadas');
  }

  // Garante preservação dos valores originais em EPSG:31984
  assert.equal(audit.crs, 'EPSG:31984');
  assert.equal(audit.edges.length, 22);
});

test('6. Popup de inspeção individual exibe todos os campos obrigatórios de forma segura (DOM textContent)', () => {
  const {audit} = buildLot03030180143With22Edges();
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const prevDoc = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const edge = audit.edges[15]; // DIV-16
    const el = buildSetbackAuditPopupElement(edge, audit);
    const txt = el.textContent ?? '';
    assert.ok(txt.includes('DIV-16'));
    assert.ok(txt.includes('Categoria'));
    assert.ok(txt.includes('Frontal'));
    assert.ok(txt.includes('Comprimento'));
    assert.ok(txt.includes('Exigido'));
    assert.ok(txt.includes('Medido'));
    assert.ok(txt.includes('Diferença (Δ)'));
    assert.ok(txt.includes('Situação'));
    assert.ok(txt.includes('EPSG:31984'));
  } finally {
    globalThis.document = prevDoc;
  }
});

test('7. SetbackAuditSection renderiza os 4 botões de rótulos e preserva integralmente todas as 22 linhas da tabela', () => {
  const {audit, frontIndices} = buildLot03030180143With22Edges();
  const html = renderToStaticMarkup(
    React.createElement(SetbackAuditSection, {
      active: true,
      onToggleActive: () => {},
      visibleOnMap: true,
      onToggleVisibleOnMap: () => {},
      auditResult: audit,
      selectedEdgeIndex: 15,
      onSelectEdgeIndex: () => {},
      labelMode: 'selected',
      onChangeLabelMode: () => {},
      activeGeometryMode: 'adjusted-to-tp',
      onChangeGeometryMode: () => {},
      frontEdgeIndices: frontIndices,
      onSetEdgeCategory: () => {},
      onApplyClassifications: () => {},
      onClearClassifications: () => {},
    }),
  );

  assert.match(html, /setback-audit-label-mode-hidden/);
  assert.match(html, /setback-audit-label-mode-selected/);
  assert.match(html, /setback-audit-label-mode-conflicts/);
  assert.match(html, /setback-audit-label-mode-all/);
  assert.ok(html.includes('Ocultar rótulos'));
  assert.ok(html.includes('Somente selecionados'));
  assert.ok(html.includes('Conflitos'));
  assert.ok(html.includes('Todos'));

  // Todas as 22 divisas (incluindo DIV-16..DIV-22) permanecem na tabela
  for (let i = 1; i <= 22; i++) {
    const id = `DIV-${String(i).padStart(2, '0')}`;
    assert.ok(html.includes(`setback-audit-row-${id}`), `linha ${id} ausente na tabela`);
  }
});
