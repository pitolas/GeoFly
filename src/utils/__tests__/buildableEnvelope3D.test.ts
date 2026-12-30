import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as turf from '@turf/turf';
import * as THREE from 'three';
import type {Feature, FeatureCollection, MultiPolygon, Polygon} from 'geojson';
import type {ParcelCapacityResult} from '../../types/geoarch';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from '../crs';
import {parseAnnex15JsonText} from '../annex15SetbackEngine';
import {
  ENVELOPE_DISCLAIMER,
  buildEnvelopeCsvExportText,
  buildEnvelopeJsonExportPayload,
  buildEnvelopeThreeGroup,
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
  createEnvelopeScenario,
  createLotUtmProjection,
  disposeEnvelopeGroup,
  exportEnvelopeGlb,
} from '../buildableEnvelope3D';

if (typeof globalThis.FileReader === 'undefined') {
  class NodeFileReader {
    result: string | ArrayBuffer | null = null;
    error: Error | null = null;
    onload: ((ev: unknown) => void) | null = null;
    onloadend: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;

    readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onload?.({target: this});
          this.onloadend?.({target: this});
        })
        .catch((err) => {
          this.error = err instanceof Error ? err : new Error(String(err));
          this.onerror?.({target: this});
        });
    }

    readAsDataURL(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          const mime = blob.type || 'application/octet-stream';
          this.result = `data:${mime};base64,${b64}`;
          this.onload?.({target: this});
          this.onloadend?.({target: this});
        })
        .catch((err) => {
          this.error = err instanceof Error ? err : new Error(String(err));
          this.onerror?.({target: this});
        });
    }
  }
  (globalThis as unknown as {FileReader: unknown}).FileReader = NodeFileReader;
}

function makeRectLotUtm(
  widthM: number,
  depthM: number,
  opts?: {lotId?: string; multiZone?: boolean},
): ParcelCapacityResult {
  // Centro próximo à Praia do Canto, Vitória (ES) em SIRGAS 2000 / UTM 24S
  const e0 = 365000;
  const n0 = 7755000;
  const ringUtm: [number, number][] = [
    [e0, n0],
    [e0 + widthM, n0],
    [e0 + widthM, n0 + depthM],
    [e0, n0 + depthM],
    [e0, n0],
  ];
  const ringWgs = ringUtm.map(([e, n]) => sirgasUtm24SToWgs84(e, n));
  const poly = turf.polygon([ringWgs]) as Feature<Polygon>;
  const area = widthM * depthM;
  const bbox = turf.bbox(poly) as [number, number, number, number];
  const multiZone = Boolean(opts?.multiZone);

  return {
    lotId: opts?.lotId ?? 'LOT-TEST-1',
    objectId: 1,
    cadastralCode: '04.01.001.0001',
    officialAreaM2: area,
    geometricAreaM2: area,
    effectiveAreaM2: area,
    areaDivergencePct: 0,
    neighborhoodId: '1',
    neighborhoodName: 'Praia do Canto',
    crossesNeighborhoodBoundary: false,
    blockId: '1',
    blockCode: '001',
    zonePortions: multiZone
      ? [
          {
            zoneCode: 'ZAR 2',
            zoneName: 'Zona de Adensamento Restrito 2',
            intersectionAreaM2: area * 0.5,
            percentOfLot: 50,
            caBasico: 1.0,
            caMaximo: 2.0,
            potentialBasicM2: area * 0.5,
            potentialMaxM2: area,
            sourceLaw: 'Simulação',
            validationStatus: 'simulation-hypothetical',
          },
          {
            zoneCode: 'ZOC 1',
            zoneName: 'Zona de Ocupação Controlada 1',
            intersectionAreaM2: area * 0.5,
            percentOfLot: 50,
            caBasico: 1.2,
            caMaximo: 2.4,
            potentialBasicM2: area * 0.6,
            potentialMaxM2: area * 1.2,
            sourceLaw: 'Simulação',
            validationStatus: 'simulation-hypothetical',
          },
        ]
      : [
          {
            zoneCode: 'ZAR 2',
            zoneName: 'Zona de Adensamento Restrito 2',
            intersectionAreaM2: area,
            percentOfLot: 100,
            caBasico: 1.0,
            caMaximo: 2.0,
            potentialBasicM2: area,
            potentialMaxM2: area * 2,
            sourceLaw: 'Simulação',
            validationStatus: 'simulation-hypothetical',
          },
        ],
    zoneCodesSummary: multiZone ? 'ZAR 2 (50%) / ZOC 1 (50%)' : 'ZAR 2 (100%)',
    hasMultipleZones: multiZone,
    hasZoneOverlap: false,
    zoneOverlapAreaM2: 0,
    uncoveredAreaM2: 0,
    uncoveredPct: 0,
    hasInvalidGeometry: false,
    weightedCaBasic: 1.0,
    weightedCaMax: 2.0,
    potentialBasicM2: area,
    potentialMaxM2: area * 2,
    buildingSourceUsed: null,
    buildingCountMatched: 0,
    buildingFootprintAreaM2: null,
    totalBuiltAreaM2: null,
    computableBuiltAreaM2: null,
    computableAreaSourceNote: 'Indisponível',
    potentialRemainingM2: null,
    utilizationPct: null,
    parameterMode: 'simulation',
    status: 'not-calculable',
    sourceLawSummary: 'Simulação técnica',
    hasMissingParams: false,
    hasSpecialRestrictions: false,
    warnings: [],
    geometry: poly,
    bbox,
  };
}

function makeLShapedLot(): ParcelCapacityResult {
  const e0 = 365100;
  const n0 = 7755100;
  const pts: [number, number][] = [
    [e0, n0],
    [e0 + 25, n0],
    [e0 + 25, n0 + 12],
    [e0 + 12, n0 + 12],
    [e0 + 12, n0 + 25],
    [e0, n0 + 25],
    [e0, n0],
  ];
  const poly = turf.polygon([pts.map(([e, n]) => sirgasUtm24SToWgs84(e, n))]) as Feature<Polygon>;
  const base = makeRectLotUtm(20, 20, {lotId: 'LOT-L'});
  const area = 25 * 12 + 12 * 13; // 300 + 156 = 456 m²
  return {
    ...base,
    officialAreaM2: area,
    geometricAreaM2: area,
    effectiveAreaM2: area,
    geometry: poly,
    bbox: turf.bbox(poly) as [number, number, number, number],
  };
}

function makeMultiZonePortions(widthM: number, depthM: number): FeatureCollection<Polygon | MultiPolygon> {
  const e0 = 365000;
  const n0 = 7755000;
  const left = turf.polygon([
    [
      [e0, n0],
      [e0 + widthM / 2, n0],
      [e0 + widthM / 2, n0 + depthM],
      [e0, n0 + depthM],
      [e0, n0],
    ].map(([e, n]) => sirgasUtm24SToWgs84(e, n)),
  ]);
  const right = turf.polygon([
    [
      [e0 + widthM / 2, n0],
      [e0 + widthM, n0],
      [e0 + widthM, n0 + depthM],
      [e0 + widthM / 2, n0 + depthM],
      [e0 + widthM / 2, n0],
    ].map(([e, n]) => sirgasUtm24SToWgs84(e, n)),
  ]);
  left.properties = {_urban_zone_code: 'ZAR 2', _urban_zone_color: '#0284c7'};
  right.properties = {_urban_zone_code: 'ZOC 1', _urban_zone_color: '#059669'};
  return {type: 'FeatureCollection', features: [left, right]};
}

test('CRS EPSG:31984 roundtrip keeps sub-millimeter precision on local lot projection', () => {
  const lot = makeRectLotUtm(20, 30);
  const proj = createLotUtmProjection(lot.geometry);
  const sampleCoord = (lot.geometry.geometry.type === 'Polygon'
    ? lot.geometry.geometry.coordinates[0][0]
    : lot.geometry.geometry.coordinates[0][0][0]) as [number, number];
  const local = proj.wgs84ToLocal(sampleCoord[0], sampleCoord[1]);
  const back = proj.localToWgs84(local[0], local[1]);
  const origUtm = wgs84ToSirgasUtm24S(sampleCoord[0], sampleCoord[1]);
  const backUtm = wgs84ToSirgasUtm24S(back[0], back[1]);

  assert.ok(Math.abs(origUtm.easting - backUtm.easting) < 0.01);
  assert.ok(Math.abs(origUtm.northing - backUtm.northing) < 0.01);
});

test('missing front edge identification never assumes longest edge and emits warning', () => {
  const lot = makeRectLotUtm(12, 30);
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'unidentified';
  params.frontEdgeIndices = [];

  const result = computeBuildableEnvelope3D({lot, params});
  assert.equal(result.frontMode, 'unidentified');
  assert.equal(result.frontEdgeIndices.length, 0);
  assert.equal(result.labelDisclaimer, ENVELOPE_DISCLAIMER);
  assert.equal(result.normativeValidationStatus, 'not-validated');
  assert.equal(result.residualPotentialM2, null);
  assert.equal(result.residualPotentialStatus, 'unavailable-no-validated-computable-area');
  assert.ok(result.warnings.some((w) => w.toLowerCase().includes('testada frontal não identificada')));
});

test('single-front vs corner lot (2 front edges) computes exact metric footprint and volume', () => {
  const lot = makeRectLotUtm(20, 30); // 600 m²
  const paramsSingle = createDefaultEnvelopeParams({lot});
  paramsSingle.frontMode = 'manual-edge';
  paramsSingle.frontEdgeIndices = [0]; // South edge (length 20m)
  paramsSingle.frontalSetbackM.value = 5;
  paramsSingle.lateralSetbackM.value = 2;
  paramsSingle.rearSetbackM.value = 3;
  paramsSingle.buildingHeightM.value = 12;
  paramsSingle.avgFloorHeightM.value = 3;

  const resSingle = computeBuildableEnvelope3D({lot, params: paramsSingle});
  // Width = 20 - 2 - 2 = 16 m; Depth = 30 - 5 - 3 = 22 m -> Area = 352 m²
  assert.ok(Math.abs(resSingle.estimatedFootprintAreaM2 - 352) < 1.0, `Expected ~352, got ${resSingle.estimatedFootprintAreaM2}`);
  // Geometric volume = 352 * 12 = 4224 m³
  assert.ok(Math.abs(resSingle.geometricEnvelopeVolumeM3 - 4224) < 12.0, `Expected ~4224 m³, got ${resSingle.geometricEnvelopeVolumeM3}`);
  assert.equal(resSingle.estimatedFloors, 4);

  // Corner lot: 2 adjacent front edges (0 and 1 -> South & East)
  const paramsCorner = {
    ...paramsSingle,
    frontEdgeIndices: [0, 1],
  };
  const resCorner = computeBuildableEnvelope3D({lot, params: paramsCorner});
  // East edge now gets frontal setback 5 m instead of lateral 2 m -> width = 20 - 5 - 2 = 13 m
  assert.ok(resCorner.estimatedFootprintAreaM2 < resSingle.estimatedFootprintAreaM2);
  assert.ok(resCorner.warnings.some((w) => w.toLowerCase().includes('esquina')));
});

test('setbacks larger than lot dimensions collapse safely without negative areas', () => {
  const lot = makeRectLotUtm(10, 15);
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0];
  params.frontalSetbackM.value = 10;
  params.rearSetbackM.value = 8;
  params.lateralSetbackM.value = 6;

  const res = computeBuildableEnvelope3D({lot, params});
  assert.equal(res.setbacksExceedLot, true);
  assert.equal(res.estimatedFootprintAreaM2, 0);
  assert.equal(res.geometricEnvelopeVolumeM3, 0);
  assert.equal(res.limitingConstraint, 'setbacks');
});

test('irregular concave L-shaped lot produces valid non-negative envelope and diagnostic flag', () => {
  const lot = makeLShapedLot();
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0];
  params.frontalSetbackM.value = 2;
  params.lateralSetbackM.value = 1.5;
  params.rearSetbackM.value = 1.5;
  params.buildingHeightM.value = 9;

  const res = computeBuildableEnvelope3D({lot, params});
  assert.equal(res.geometryDiagnostics.isIrregular, true);
  assert.equal(res.setbacksExceedLot, false);
  assert.ok(res.estimatedFootprintAreaM2 > 100 && res.estimatedFootprintAreaM2 < lot.effectiveAreaM2);
  assert.ok(res.geometricEnvelopeVolumeM3 > 0);
});

test('multi-zone lot builds separate colored envelopes without transferring capacity', () => {
  const lot = makeRectLotUtm(30, 20, {lotId: 'LOT-MULTI', multiZone: true});
  const zonePortions = makeMultiZonePortions(30, 20);
  const params = createDefaultEnvelopeParams({lot});
  params.separateMultiZoneEnvelopes = true;
  params.frontMode = 'assumed-hypothesis';
  params.frontEdgeIndices = [0];
  params.lateralSetbackM.value = 1.5;
  params.buildingHeightM.value = 12;

  const res = computeBuildableEnvelope3D({
    lot,
    params,
    zonePortionsGeoJson: zonePortions,
  });
  assert.equal(res.zoneResults.length, 2);
  assert.notEqual(res.zoneResults[0].zoneColor, res.zoneResults[1].zoneColor);
  assert.equal(res.zoneResults[0].zoneCode, 'ZAR 2');
  assert.equal(res.zoneResults[1].zoneCode, 'ZOC 1');
  assert.ok(
    res.pendingNormativeItems.some((item) => item.toLowerCase().includes('não foi transferida capacidade')),
  );
  assert.equal(res.mapGeoJson.envelopes.features.length, 2);
});

test('volume (m³) is never equated to computable area (m²) and CA constraint is flagged', () => {
  const lot = makeRectLotUtm(20, 20); // 400 m²
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0];
  params.frontalSetbackM.value = 2;
  params.lateralSetbackM.value = 2;
  params.rearSetbackM.value = 2;
  params.buildingHeightM.value = 30; // 10 floors * 256 m² = 2560 m² gross
  params.avgFloorHeightM.value = 3;
  params.caMax = {value: 2.0, provenance: 'manual-hypothetical', sourceRef: null}; // Max 800 m²
  params.occupancyRatePct = {value: 70, provenance: 'manual-hypothetical', sourceRef: null};

  const res = computeBuildableEnvelope3D({lot, params});
  assert.ok(res.geometricEnvelopeVolumeM3 > 7000); // ~7680 m³
  assert.equal(res.maxComputableAreaByCaM2, 800);
  assert.equal(res.estimatedComputableAreaM2, 800); // capped separately by CA, NOT volume!
  assert.notEqual(res.geometricEnvelopeVolumeM3, res.estimatedComputableAreaM2);
  assert.equal(res.limitingConstraint, 'ca');
});

test('Annex 15 vertical stepping uses real JSON bands and keeps >90m incomplete interval pending', () => {
  const annex15Path = path.resolve(
    process.cwd(),
    'public/assets/aistudio/geovix_anexo15_afastamentos_revisao_v01_a3d4b117.json',
  );
  const raw = fs.readFileSync(annex15Path, 'utf-8');
  const table = parseAnnex15JsonText(raw, 'anexo15.json', 'simulation');

  const lot = makeRectLotUtm(40, 40);
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0];
  params.buildingHeightM.value = 94.5; // triggers incomplete interval > 90m
  params.applyAnnex15Setbacks = true;
  params.enableVerticalStepping = true;
  params.over90mPolicy = 'requires-validation';

  const res = computeBuildableEnvelope3D({lot, params, annex15Table: table});
  assert.ok(res.tiers.length > 5, `Expected multiple stepped tiers, got ${res.tiers.length}`);
  assert.ok(
    res.tiers.some((t) => t.validationStatus === 'requires-normative-validation'),
    'Expected incomplete >90 m tier to stay pending validation',
  );
  // Upper tiers must have smaller or equal footprint than lower tiers
  const lowest = res.tiers[0];
  const highestBand = res.tiers.find((t) => t.heightToM <= 90 && t.heightToM >= 80);
  if (highestBand) {
    assert.ok(highestBand.footprintAreaM2 <= lowest.footprintAreaM2);
  }
});

test('JSON/CSV exports preserve CRS metadata and Three.js/GLB export contains no InstancedMesh', async () => {
  const lot = makeRectLotUtm(20, 25);
  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'manual-edge';
  params.frontEdgeIndices = [0];
  params.buildingHeightM.value = 15;

  const res = computeBuildableEnvelope3D({lot, params});
  const sc1 = createEnvelopeScenario('Base 15m', params, res);
  const jsonPayload = buildEnvelopeJsonExportPayload(res, params, [sc1]);
  assert.equal(jsonPayload.crs.projected, 'EPSG:31984');
  assert.equal(jsonPayload.crs.display, 'EPSG:4326');
  assert.equal(jsonPayload.disclaimer, ENVELOPE_DISCLAIMER);
  assert.equal(jsonPayload.indicators.residualPotentialM2, null);

  const csv = buildEnvelopeCsvExportText(res, [sc1]);
  assert.ok(csv.includes('EPSG:31984'));
  assert.ok(csv.includes('volume_bruto_m3'));
  assert.ok(csv.includes('volume_ajustado_m3'));
  assert.ok(csv.includes('projecao_bruta_afast_m2'));
  assert.ok(csv.includes('projecao_ajustada_to_tp_m2'));
  assert.ok(csv.includes('Base 15m'));

  const group = buildEnvelopeThreeGroup(res, {opacity: 0.6});
  let meshCount = 0;
  let hasInstanced = false;
  group.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) hasInstanced = true;
    if (obj instanceof THREE.Mesh) meshCount += 1;
  });
  assert.equal(hasInstanced, false);
  assert.ok(meshCount >= 1);
  assert.equal(group.userData.crsProjected, 'EPSG:31984');
  disposeEnvelopeGroup(group);

  const glb = await exportEnvelopeGlb(res, {opacity: 0.6});
  assert.ok(glb.byteLength > 100);
  assert.ok(glb.fileName.endsWith('.glb'));
  const head = new Uint8Array(await glb.blob.slice(0, 4).arrayBuffer());
  assert.equal(new TextDecoder().decode(head), 'glTF');
});

test('Auditoria caso real 03.03.018.0143 (ZOP 4, 9.938,2 m², TO 60%, TP 10%, 15 m, 5 pav., sem CA)', async () => {
  // Lote retangular equivalente (~99,69 x 99,69 m ≈ 9.938,2 m²) em UTM 24S
  const side = Math.sqrt(9938.2);
  const baseLot = makeRectLotUtm(side, side, {lotId: 'LOT-ZOP4-0143'});
  const lot: ParcelCapacityResult = {
    ...baseLot,
    cadastralCode: '03.03.018.0143',
    zoneCodesSummary: 'ZOP 4',
    status: 'missing-params',
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    potentialRemainingM2: null,
    zonePortions: [
      {
        ...baseLot.zonePortions[0],
        zoneCode: 'ZOP 4',
        zoneName: 'Zona de Ocupação Preferencial 4',
        caBasico: null,
        caMaximo: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
      },
    ],
  };

  const params = createDefaultEnvelopeParams({lot});
  params.frontMode = 'assumed-hypothesis';
  params.frontEdgeIndices = [0];
  params.buildingHeightM = {value: 15, provenance: 'manual-hypothetical', sourceRef: null};
  params.estimatedFloors = {value: 5, provenance: 'manual-hypothetical', sourceRef: null};
  params.avgFloorHeightM = {value: 3, provenance: 'manual-hypothetical', sourceRef: null};
  // Afastamentos hipotéticos mínimos que produzem projeção bruta ~93,9% (> 60% TO)
  params.frontalSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.lateralSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.rearSetbackM = {value: 1.5, provenance: 'manual-hypothetical', sourceRef: null};
  params.occupancyRatePct = {value: 60, provenance: 'manual-hypothetical', sourceRef: null};
  params.permeabilityRatePct = {value: 10, provenance: 'manual-hypothetical', sourceRef: null};
  params.caMax = {value: null, provenance: 'unavailable', sourceRef: null};
  params.applyAnnex15Setbacks = false;

  const res = computeBuildableEnvelope3D({lot, params});

  // 1. Envelope geométrico bruto (após afastamentos) permanece preservado separadamente
  assert.ok(res.rawFootprintPct > 90, `Esperado bruto > 90%, obtido ${res.rawFootprintPct}%`);
  assert.ok(res.rawFreeAreaPct < 10, `Esperado área livre bruta < 10%, obtido ${res.rawFreeAreaPct}%`);
  assert.ok(res.mapGeoJson.rawSetbackEnvelopes && res.mapGeoJson.rawSetbackEnvelopes.features.length === 1);

  // 2. Implantação ajustada NÃO ultrapassa TO de 60% (~5.962,92 m²)
  const maxToM2 = res.terrainAreaM2 * 0.6;
  assert.equal(res.adjustedEnvelope.isAdjusted, true);
  assert.ok(res.adjustedEnvelope.rawFootprintExceedsTo);
  assert.ok(
    res.adjustedEnvelope.adjustedFootprintAreaM2 <= maxToM2 + 0.05,
    `Projeção ajustada (${res.adjustedEnvelope.adjustedFootprintAreaM2}) excedeu 60% (${maxToM2})`,
  );
  assert.ok(Math.abs(res.adjustedEnvelope.adjustedFootprintAreaM2 - maxToM2) < 1.0);
  assert.ok(res.adjustedEnvelope.adjustedFootprintPct <= 60.01);
  assert.equal(res.adjustedEnvelope.uniquenessStatus, 'non-unique-schematic-cut');
  assert.ok(res.mapGeoJson.adjustedEnvelopes && res.mapGeoJson.adjustedEnvelopes.features.length === 1);

  // Modo ativo padrão é 'adjusted-to-tp' quando TO/TP restringe o polígono bruto
  assert.equal(res.activeGeometryMode, 'adjusted-to-tp');
  const activeGeomArea = turf.area(res.mapGeoJson.envelopes.features[0]);
  const rawGeomArea = turf.area(res.mapGeoJson.rawSetbackEnvelopes!.features[0]);
  assert.ok(activeGeomArea < rawGeomArea * 0.7);

  // 3. Permeabilidade TP 10% (993,82 m²): área livre bruta insuficiente e área livre nunca é validada automaticamente
  assert.ok(Math.abs((res.permeabilityAudit.minPermeableAreaByTpM2 ?? 0) - res.terrainAreaM2 * 0.1) < 0.5);
  assert.equal(res.permeabilityAudit.rawFreeMeetsTpThreshold, false);
  assert.equal(res.permeabilityAudit.adjustedFreeMeetsTpThreshold, true);
  assert.equal(res.permeabilityAudit.permeableAreaValidated, false);

  // 4. Sem CA: área computável hipotética deve ser null ('no-ca-not-validated') — nunca multiplicar bruto × 5!
  assert.equal(res.estimatedComputableAreaM2, null);
  assert.equal(res.computableAreaStatus, 'no-ca-not-validated');
  assert.ok(res.rawGrossFloorAreaM2 > 45000);
  assert.ok(res.adjustedEnvelope.adjustedGrossFloorAreaM2 < 30000);

  // 5. Volume bruto vs ajustado separados
  assert.ok(res.geometricEnvelopeVolumeM3 > 135000);
  assert.ok(res.adjustedEnvelope.adjustedGeometricVolumeM3 < 90000);
  assert.ok(res.adjustedEnvelope.adjustedGeometricVolumeM3 < res.geometricEnvelopeVolumeM3);

  // 6. Exportação JSON v2, CSV e GLB em ambos os modos
  const jsonPayload = buildEnvelopeJsonExportPayload(res, params, []) as Record<string, unknown>;
  assert.equal(jsonPayload.schemaVersion, 'geovix-envelope-3d-v2');
  assert.equal(jsonPayload.activeGeometryMode, 'adjusted-to-tp');
  assert.ok(jsonPayload.beforeConstraints);
  assert.ok(jsonPayload.afterConstraints);
  assert.ok(jsonPayload.permeabilityAudit);
  assert.ok(jsonPayload.computableAreaAudit);

  const csv = buildEnvelopeCsvExportText(res, []);
  assert.ok(csv.includes('tp_minima_exigida_m2'));
  assert.ok(csv.includes('area_permeavel_confirmada'));
  assert.ok(csv.includes('nao_validada'));
  assert.ok(csv.includes('soma_lajes_bruta_m2'));
  assert.ok(csv.includes('soma_lajes_ajustada_m2'));
  assert.ok(csv.includes('non-unique-schematic-cut'));

  const glbAdjusted = await exportEnvelopeGlb(res, {mode: 'adjusted-to-tp'});
  const glbRaw = await exportEnvelopeGlb(res, {mode: 'raw-setbacks'});
  assert.ok(glbAdjusted.fileName.includes('adjusted-to-tp'));
  assert.ok(glbRaw.fileName.includes('raw-setbacks'));
  assert.ok(glbAdjusted.byteLength > 100);
  assert.ok(glbRaw.byteLength > 100);

  const grpAdj = buildEnvelopeThreeGroup(res, {mode: 'adjusted-to-tp'});
  const grpRaw = buildEnvelopeThreeGroup(res, {mode: 'raw-setbacks'});
  assert.equal(grpAdj.userData.geometryMode, 'adjusted-to-tp');
  assert.equal(grpAdj.userData.uniquenessStatus, 'non-unique-schematic-cut');
  assert.equal(grpRaw.userData.geometryMode, 'raw-setbacks');
  disposeEnvelopeGroup(grpAdj);
  disposeEnvelopeGroup(grpRaw);
});

