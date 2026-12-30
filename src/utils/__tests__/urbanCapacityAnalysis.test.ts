import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, Geometry, Polygon} from 'geojson';
import {
  createInitialNormativeParameterTable,
  createInitialSimulationParameterTable,
  VITORIA_PDU_2018_PENDING_ZONES,
} from '../../constants/urbanParameters';
import {
  buildUrbanAuditJsonPayload,
  buildUrbanBlocksCsvContent,
  buildUrbanLotsCsvContent,
  buildUrbanLotsGeoJsonPayload,
  buildUrbanLotZoneCsvContent,
  buildUrbanNeighborhoodsCsvContent,
  buildUrbanParamsJsonPayload,
} from '../../services/exporters';
import {
  buildPublicPmvBuildingSourceInfo,
  decodeGeoPackageGeometryBlob,
  evaluateBuildingSourceInfo,
  importInstitutionalBuildingsFile,
  mergeWithPendingVitoriaZones,
  parseUrbanParametersCsvText,
  parseUrbanParametersJsonText,
  validateEnterpriseConnectionConfig,
} from '../../services/urbanCapacityLoader';
import type {
  NeighborhoodDemographyIndicator,
  UrbanCapacityScenario,
  UrbanParameterTable,
} from '../../types/geoarch';
import {
  buildLotZonePortionsGeoJson,
  buildUrbanCapacityThematicGeoJson,
  classifyUrbanCapacity,
  compareUrbanScenarios,
  computeStudyAreaCapacity,
  computeUrbanCapacityAnalysisAsync,
  extractParcelRecords,
} from '../urbanCapacityAnalysis';

function rect(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  props: Record<string, unknown> = {},
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: props,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

function makeSimTable(
  zones: Array<{code: string; name?: string; caB: number | null; caM: number | null}>,
  mode: 'normative' | 'simulation' = 'simulation',
): UrbanParameterTable {
  return {
    mode,
    label: mode === 'simulation' ? 'Simulação de Teste' : 'Normativa de Teste',
    version: 'test-1.0',
    sourceDescription: 'Unit test table',
    loadedAt: '2026-01-01T00:00:00.000Z',
    zones: zones.map((z) => ({
      zoneCode: z.code,
      zoneName: z.name ?? z.code,
      caBasico: z.caB,
      caMaximo: z.caM,
      taxaOcupacao: 60,
      taxaPermeabilidade: 20,
      gabaritoMax: 12,
      sourceLaw: mode === 'simulation' ? 'Simulação hipotética' : 'Lei Teste',
      version: 'test-1.0',
      validationStatus:
        mode === 'simulation'
          ? 'simulation-hypothetical'
          : z.caB === null && z.caM === null
            ? 'pending-official-params'
            : 'official-validated',
    })),
  };
}

const BASE_LNG = -40.31;
const BASE_LAT = -20.31;
const DLNG = 0.0002; // ~20.8m at -20.31
const DLAT = 0.0002; // ~22.2m

test('0. Catálogo inicial PDU 2018 mantém 28 zonas reais sem coeficientes inventados', () => {
  assert.equal(VITORIA_PDU_2018_PENDING_ZONES.length, 28);
  const norm = createInitialNormativeParameterTable();
  assert.equal(norm.mode, 'normative');
  for (const z of norm.zones) {
    assert.equal(z.caBasico, null);
    assert.equal(z.caMaximo, null);
    assert.equal(z.validationStatus, 'pending-official-params');
  }
  const sim = createInitialSimulationParameterTable();
  assert.equal(sim.mode, 'simulation');
  assert.equal(sim.zones.length, 28);
});

test('1. Lote com zona única calcula potencial básico e máximo exatamente', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 1,
    inscricaoImobiliaria: '01.01.001.0001',
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
    nome: 'Zona de Ocupação Controlada 1',
  });
  const area = turf.area(lot);
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.5, caM: 3.0}]),
    activeBuildingSource: null,
  });

  assert.equal(res.lots.length, 1);
  const l = res.lots[0];
  assert.equal(l.hasMultipleZones, false);
  assert.equal(l.status, 'simulation-valid');
  assert.ok(Math.abs((l.potentialBasicM2 ?? 0) - area * 1.5) < 1.0);
  assert.ok(Math.abs((l.potentialMaxM2 ?? 0) - area * 3.0) < 1.0);
  assert.equal(l.potentialRemainingM2, null); // sem área construída computável
});

test('2. Lote com múltiplos zoneamentos pondera por área sem dupla contagem', async () => {
  const midLng = BASE_LNG + DLNG / 2;
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 2,
    inscricaoImobiliaria: '01.01.001.0002',
  });
  const z1 = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, midLng, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const z2 = rect(midLng, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOR 2',
  });
  const lotArea = turf.area(lot);
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [z1, z2]},
    parameterTable: makeSimTable([
      {code: 'ZOC 1', caB: 1.0, caM: 2.0},
      {code: 'ZOR 2', caB: 2.0, caM: 4.0},
    ]),
    activeBuildingSource: null,
  });

  const l = res.lots[0];
  assert.equal(l.hasMultipleZones, true);
  assert.equal(l.zonePortions.length, 2);
  const sumPortions = l.zonePortions.reduce((s, p) => s + p.intersectionAreaM2, 0);
  assert.ok(Math.abs(sumPortions - lotArea) < 0.5);
  assert.ok(Math.abs((l.weightedCaMax ?? 0) - 3.0) < 0.05);
  assert.ok(Math.abs((l.potentialMaxM2 ?? 0) - lotArea * 3.0) < 2.0);
});

test('3. Lote parcialmente sem zoneamento reporta área descoberta', async () => {
  const midLng = BASE_LNG + DLNG / 2;
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 3,
    inscricaoImobiliaria: '01.01.001.0003',
  });
  const z1 = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, midLng, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [z1]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: null,
  });

  const l = res.lots[0];
  assert.ok(l.uncoveredAreaM2 > l.effectiveAreaM2 * 0.45);
  assert.equal(res.audit.lotsWithUncoveredZoningCount, 1);
  assert.ok(l.warnings.some((w) => /sem zoneamento/i.test(w)));
});

test('4. Sobreposição de zonas normaliza áreas sem dupla contagem e audita', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 4,
    inscricaoImobiliaria: '01.01.001.0004',
  });
  const z1 = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const z2 = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOE 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [z1, z2]},
    parameterTable: makeSimTable([
      {code: 'ZOC 1', caB: 1.0, caM: 2.0},
      {code: 'ZOE 1', caB: 1.0, caM: 4.0},
    ]),
    activeBuildingSource: null,
  });

  const l = res.lots[0];
  assert.equal(l.hasZoneOverlap, true);
  assert.equal(res.audit.lotsWithOverlappingZonesCount, 1);
  const sumPortions = l.zonePortions.reduce((s, p) => s + p.intersectionAreaM2, 0);
  assert.ok(sumPortions <= l.effectiveAreaM2 + 0.5);
  assert.ok(res.audit.overlaps.length >= 1);
});

test('5. Geometria inválida (auto-interseção) é detectada na auditoria', async () => {
  const bowtie: Feature<Polygon> = {
    type: 'Feature',
    properties: {OBJECTID: 5, inscricaoImobiliaria: '01.01.001.0005'},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [BASE_LNG, BASE_LAT],
          [BASE_LNG + DLNG, BASE_LAT + DLAT],
          [BASE_LNG + DLNG, BASE_LAT],
          [BASE_LNG, BASE_LAT + DLAT],
          [BASE_LNG, BASE_LAT],
        ],
      ],
    },
  };
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [bowtie]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: null,
  });

  assert.equal(res.lots[0].hasInvalidGeometry, true);
  assert.equal(res.audit.invalidLotGeometriesCount, 1);
});

test('6. Coeficientes ausentes mantêm potencial como não calculável / missing-params', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 6,
    inscricaoImobiliaria: '01.01.001.0006',
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: createInitialNormativeParameterTable(),
    activeBuildingSource: null,
  });

  assert.equal(res.lots[0].hasMissingParams, true);
  assert.equal(res.lots[0].status, 'missing-params');
  assert.equal(res.lots[0].potentialMaxM2, null);
  assert.equal(res.audit.missingParamsLotsCount, 1);
});

test('7. Fonte pública PMV ID 20 (apenas cotaMDS/footprint) nunca estima área construída computável', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 7,
    inscricaoImobiliaria: '01.01.001.0007',
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const pubBuilding = rect(
    BASE_LNG + 0.00002,
    BASE_LAT + 0.00002,
    BASE_LNG + 0.00012,
    BASE_LAT + 0.00012,
    {OBJECTID: 700, cotaMDS: 85.11, 'SHAPE.STArea()': 120.5},
  );
  const pubSource = buildPublicPmvBuildingSourceInfo({
    type: 'FeatureCollection',
    features: [pubBuilding],
  });
  assert.equal(pubSource.hasReliableComputableArea, false);
  assert.equal(pubSource.qualityLevel, 'insufficient-for-remaining');

  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: pubSource,
  });

  assert.ok((res.lots[0].potentialMaxM2 ?? 0) > 0);
  assert.equal(res.lots[0].computableBuiltAreaM2, null);
  assert.equal(res.lots[0].potentialRemainingM2, null);
  assert.match(res.lots[0].computableAreaSourceNote, /cotaMDS|sem área construída/i);
});

test('8. Edificação institucional vinculada a múltiplos lotes gera diagnóstico multi-lote', async () => {
  const midLng = BASE_LNG + DLNG;
  const lot1 = rect(BASE_LNG, BASE_LAT, midLng, BASE_LAT + DLAT, {
    OBJECTID: 81,
    inscricaoImobiliaria: '01.01.001.0081',
  });
  const lot2 = rect(midLng, BASE_LAT, midLng + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 82,
    inscricaoImobiliaria: '01.01.001.0082',
  });
  const bldgSpanning = rect(
    BASE_LNG + DLNG * 0.5,
    BASE_LAT + DLAT * 0.2,
    midLng + DLNG * 0.5,
    BASE_LAT + DLAT * 0.8,
    {id_edif: 'ED-MULTI-1', area_computavel: 500},
  );
  const instSource = evaluateBuildingSourceInfo({
    id: 'bdgis-1',
    sourceType: 'bdgis-file',
    label: 'BDGIS Teste',
    connectionTypeLabel: 'Arquivo local',
    crs: 'EPSG:4326',
    authStatus: 'local-session-file',
    referenceDate: '2026-01-01',
    isRestrictedInstitutionalData: true,
    featureCollection: {type: 'FeatureCollection', features: [bldgSpanning]},
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.002, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot1, lot2]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: instSource,
  });

  assert.ok(res.audit.multiLotBuildingsCount >= 1);
  assert.equal(res.audit.multiLotBuildings[0].matchedLotIds.length, 2);
});

test('9. Potencial remanescente negativo é preservado e sinalizado', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 9,
    inscricaoImobiliaria: '01.01.001.0009',
  });
  const lotArea = turf.area(lot);
  const hugeBuilding = rect(
    BASE_LNG + 0.00001,
    BASE_LAT + 0.00001,
    BASE_LNG + DLNG - 0.00001,
    BASE_LAT + DLAT - 0.00001,
    {
      id_edif: 'ED-OVER',
      inscricao: '01.01.001.0009',
      area_computavel: Math.round(lotArea * 3.5),
    },
  );
  const instSource = evaluateBuildingSourceInfo({
    id: 'bdgis-over',
    sourceType: 'bdgis-file',
    label: 'BDGIS Overbuilt',
    connectionTypeLabel: 'Arquivo local',
    crs: 'EPSG:4326',
    authStatus: 'local-session-file',
    referenceDate: '2026-01-01',
    isRestrictedInstitutionalData: true,
    featureCollection: {type: 'FeatureCollection', features: [hugeBuilding]},
  });
  assert.equal(instSource.hasReliableComputableArea, true);
  assert.equal(instSource.hasCadastralLotKey, true);

  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: instSource,
  });

  const l = res.lots[0];
  assert.equal(l.status, 'negative');
  assert.ok((l.potentialRemainingM2 ?? 0) < 0);
  assert.equal(res.audit.lotsWithNegativeRemainingCount, 1);
  assert.ok((l.utilizationPct ?? 0) > 100);
});

test('10, 11 e 14. Agregações por quadra e bairro (com IBGE 2022) sem dupla contagem', async () => {
  const lot1 = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 101,
    inscricaoImobiliaria: '01.01.010.0001',
  });
  const lot2 = rect(BASE_LNG + DLNG, BASE_LAT, BASE_LNG + DLNG * 2, BASE_LAT + DLAT, {
    OBJECTID: 102,
    inscricaoImobiliaria: '01.01.010.0002',
  });
  const block = rect(BASE_LNG - 0.0001, BASE_LAT - 0.0001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    objectid: 1,
    quadra: '010',
  });
  const nb = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.002, BASE_LAT + 0.002, {
    OBJECTID: 1,
    codBairro: 1,
    nome: 'Centro',
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.002, BASE_LAT + 0.002, {
    sigla: 'ZOC 1',
  });

  const ibgeInd: NeighborhoodDemographyIndicator = {
    neighborhoodId: '1',
    neighborhoodName: 'Centro',
    officialCode: '1',
    referenceYear: 2022,
    areaM2: 1000000,
    areaHa: 100,
    areaKm2: 1,
    estimatedPopulation: 10000,
    populationStatus: 'official',
    estimatedHouseholds: 4200,
    householdsStatus: 'official',
    demographicDensityHabKm2: 10000,
    municipalSharePct: 3.1,
    associatedTractCount: 10,
    containedTractCount: 10,
    splitTractCount: 0,
    averageTractCoveragePct: 100,
    hasSplitTracts: false,
    officialPmvPopulation2022: 10000,
    officialPmvHouseholds2022: 4200,
    officialPmvPopulationSource: 'PMV',
    tractAggregatedPopulation2022: 10000,
    tractAggregatedHouseholds2022: 4200,
    pmvVsTractsDiffAbsolute: 0,
    pmvVsTractsDiffPercent: 0,
    isochroneReachPopulation: null,
    isochroneReachHouseholds: null,
    equipmentCount: null,
    sourceNeighborhood: 'PMV',
    sourceTracts: 'IBGE',
    aggregationMethodLabel: 'Exato',
    methodologicalLimitations: [],
    disaggregationHooks: {
      status: 'prepared-not-implemented',
      supportsResidentialBuildingWeighting: false,
      supportsResidentialLandUseMask: false,
      supportsHousingUnitWeighting: false,
      supportsOfficialNeighborhoodControlTotal: false,
      note: '',
    },
    phase92Prep: {
      status: 'prepared-not-implemented',
      neighborhoodId: '1',
      neighborhoodName: 'Centro',
      zoningIntersectionReady: true,
      parcelInventoryReady: true,
      buildingVolumetryReady: true,
      demographicDemandBaseline2022: {
        population2022: 10000,
        households2022: 4200,
        densityHabKm2: 10000,
      },
      note: '',
    },
  };

  const parcels = extractParcelRecords(
    {type: 'FeatureCollection', features: [lot1, lot2]},
    {type: 'FeatureCollection', features: [block]},
    {type: 'FeatureCollection', features: [nb]},
  );
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    neighborhoodsFc: {type: 'FeatureCollection', features: [nb]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: null,
    demographyIndicators: [ibgeInd],
  });

  assert.equal(res.blocks.length, 1);
  assert.equal(res.blocks[0].lotCount, 2);
  assert.ok(
    Math.abs((res.blocks[0].potentialMaxM2 ?? 0) - (res.totals.potentialMaxM2 ?? 0)) < 0.5,
  );
  assert.equal(res.neighborhoods.length, 1);
  assert.equal(res.neighborhoods[0].ibgeEstimatedPopulation2022, 10000);
  assert.equal(res.neighborhoods[0].ibgeHouseholds2022, 4200);
  assert.equal(res.neighborhoods[0].phase93DensificationReady.status, 'prepared-not-implemented');
  assert.ok((res.neighborhoods[0].populationPer1000m2PotentialMax ?? 0) > 0);
});

test('12. Área de Estudo distingue lotes inteiros vs recorte proporcional', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 12,
    inscricaoImobiliaria: '01.01.012.0001',
  });
  const studyHalf = rect(
    BASE_LNG - 0.0005,
    BASE_LAT - 0.0005,
    BASE_LNG + DLNG / 2,
    BASE_LAT + 0.0005,
  );
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]),
    activeBuildingSource: null,
  });

  const study = computeStudyAreaCapacity(studyHalf, res);
  assert.ok(study);
  assert.equal(study!.wholeLotsMode.lotCount, 1);
  assert.equal(study!.clippedProportionalMode.lotCount, 1);
  assert.ok(
    study!.clippedProportionalMode.clippedLandAreaM2 <
      study!.wholeLotsMode.totalLandAreaM2 * 0.55,
  );
  assert.ok(
    (study!.clippedProportionalMode.potentialMaxM2 ?? 0) <
      (study!.wholeLotsMode.potentialMaxM2 ?? 0) * 0.55,
  );
});

test('13. Comparação de cenários preserva originais e calcula diferenças absolutas e %', async () => {
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 13,
    inscricaoImobiliaria: '01.01.013.0001',
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const parcels = extractParcelRecords({type: 'FeatureCollection', features: [lot]});
  const tBase = makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}], 'normative');
  const tSim = makeSimTable([{code: 'ZOC 1', caB: 1.5, caM: 3.0}], 'simulation');
  const rBase = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: tBase,
    activeBuildingSource: null,
  });
  const rSim = await computeUrbanCapacityAnalysisAsync({
    parcels,
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: tSim,
    activeBuildingSource: null,
  });
  const s1: UrbanCapacityScenario = {
    id: 's1',
    name: 'Normativo',
    mode: 'normative',
    createdAt: '2026-01-01',
    parameterTable: tBase,
    result: rBase,
    scopeLabel: 'Teste',
  };
  const s2: UrbanCapacityScenario = {
    id: 's2',
    name: 'Simulação +50%',
    mode: 'simulation',
    createdAt: '2026-01-01',
    parameterTable: tSim,
    result: rSim,
    scopeLabel: 'Teste',
  };

  const diff = compareUrbanScenarios(s1, s2);
  assert.ok(Math.abs((diff.diffPotentialMaxPct ?? 0) - 50) < 0.2);
  assert.ok(Math.abs((diff.diffPotentialBasicPct ?? 0) - 50) < 0.2);
});

test('15. Validação BDGIS (.geojson, .gdb, WKB GPKG, Enterprise HTTPS), importadores CSV/JSON, mapa temático e exportadores', async () => {
  // GeoJSON import
  const fc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      rect(BASE_LNG, BASE_LAT, BASE_LNG + 0.0001, BASE_LAT + 0.0001, {
        id_edif: 'E1',
        inscricao_lote: '01.01.015.0001',
        area_computavel: 250,
      }),
    ],
  };
  const geoFile = new File([JSON.stringify(fc)], 'edificacoes_bdgis.geojson', {
    type: 'application/geo+json',
  });
  const imported = await importInstitutionalBuildingsFile(geoFile);
  assert.equal(imported.isRestrictedInstitutionalData, true);
  assert.equal(imported.hasReliableComputableArea, true);
  assert.equal(imported.featureCount, 1);

  // .gdb rejection with ogr2ogr guidance
  const gdbFile = new File([new Uint8Array([1, 2, 3])], 'bdgis.gdb', {
    type: 'application/octet-stream',
  });
  await assert.rejects(
    () => importInstitutionalBuildingsFile(gdbFile),
    /ogr2ogr/i,
  );

  // GeoPackage WKB minimal Point (GP header + little-endian WKB Point)
  const gpkgBlob = new Uint8Array(8 + 21);
  gpkgBlob[0] = 0x47; // G
  gpkgBlob[1] = 0x50; // P
  gpkgBlob[2] = 0x00; // version
  gpkgBlob[3] = 0x00; // flags (no envelope)
  const dv = new DataView(gpkgBlob.buffer);
  dv.setInt32(4, 4326, true);
  dv.setUint8(8, 1); // little-endian
  dv.setUint32(9, 1, true); // Point
  dv.setFloat64(13, -40.31, true);
  dv.setFloat64(21, -20.31, true);
  const pt = decodeGeoPackageGeometryBlob(gpkgBlob);
  assert.ok(pt && pt.type === 'Point');

  // Enterprise URL validation (security)
  const badHttp = validateEnterpriseConnectionConfig({
    serviceUrl: 'http://gis.exemplo.gov.br/arcgis/rest/services/Edif/MapServer/0',
    portalUrl: '',
    authMode: 'oauth2-pkce',
  });
  assert.equal(badHttp.valid, false);
  const badLocal = validateEnterpriseConnectionConfig({
    serviceUrl: 'https://127.0.0.1/arcgis/rest/services/Edif/MapServer/0',
    portalUrl: '',
    authMode: 'institutional-backend-proxy',
  });
  assert.equal(badLocal.valid, false);
  const goodHttps = validateEnterpriseConnectionConfig({
    serviceUrl: 'https://enterprise.exemplo.gov.br/arcgis/rest/services/BDGIS/MapServer/0',
    portalUrl: 'https://enterprise.exemplo.gov.br/portal',
    authMode: 'institutional-backend-proxy',
  });
  assert.equal(goodHttps.valid, true);

  // CSV / JSON parameter import & merge
  const csvTable = parseUrbanParametersCsvText(
    'zoneCode,zoneName,caBasico,caMaximo,sourceLaw\nZOC 1,Zona 1,1.2,2.4,Lei Teste\n',
    'teste.csv',
    'normative',
  );
  assert.equal(csvTable.zones.length, 1);
  assert.equal(csvTable.zones[0].caMaximo, 2.4);
  const merged = mergeWithPendingVitoriaZones(csvTable);
  assert.equal(merged.zones.length, 28);
  assert.equal(
    merged.zones.find((z) => z.zoneCode === 'ZOC 1')?.caMaximo,
    2.4,
  );
  const jsonTable = parseUrbanParametersJsonText(
    JSON.stringify([{zoneCode: 'ZOR 2', caBasico: 1.0, caMaximo: 2.0}]),
    'teste.json',
    'simulation',
  );
  assert.equal(jsonTable.zones[0].zoneCode, 'ZOR 2');

  // Thematic classification + lot-zone highlight + exporters
  const lot = rect(BASE_LNG, BASE_LAT, BASE_LNG + DLNG, BASE_LAT + DLAT, {
    OBJECTID: 15,
    inscricaoImobiliaria: '01.01.015.0001',
  });
  const zone = rect(BASE_LNG - 0.001, BASE_LAT - 0.001, BASE_LNG + 0.001, BASE_LAT + 0.001, {
    sigla: 'ZOC 1',
  });
  const tSim = makeSimTable([{code: 'ZOC 1', caB: 1.0, caM: 2.0}]);
  const res = await computeUrbanCapacityAnalysisAsync({
    parcels: extractParcelRecords({type: 'FeatureCollection', features: [lot]}),
    zoningFc: {type: 'FeatureCollection', features: [zone]},
    parameterTable: tSim,
    activeBuildingSource: imported,
  });
  const cls = classifyUrbanCapacity(res, {
    enabled: true,
    unit: 'lots',
    metric: 'potentialMax',
    classificationMethod: 'jenks',
    classCount: 5,
    paletteId: 'indigo',
    opacity: 0.7,
    zeroColor: '#e2e8f0',
    negativeColor: '#dc2626',
    noDataColor: '#cbd5e1',
    notCalculableColor: '#fde68a',
  });
  const thematicFc = buildUrbanCapacityThematicGeoJson({
    analysis: res,
    classification: cls,
    selectedLotId: res.lots[0].lotId,
  });
  assert.equal(thematicFc.features.length, 1);
  assert.equal(thematicFc.features[0].properties?._urban_is_highlighted, true);

  const portionsFc = buildLotZonePortionsGeoJson(res.lots[0], {
    type: 'FeatureCollection',
    features: [zone],
  });
  assert.ok(portionsFc && portionsFc.features.length === 1);

  const expInput = {projectName: 'Vitoria Teste', result: res, parameterTable: tSim};
  assert.match(buildUrbanLotsCsvContent(expInput), /BDGIS/);
  assert.match(buildUrbanBlocksCsvContent(expInput), /codigo_quadra/);
  assert.match(buildUrbanNeighborhoodsCsvContent(expInput), /ibge_populacao_2022/);
  assert.match(buildUrbanLotZoneCsvContent(expInput), /area_intersecao_m2/);
  assert.equal(buildUrbanLotsGeoJsonPayload(expInput).metadata.isRestrictedInstitutionalData, true);
  assert.equal(buildUrbanParamsJsonPayload(tSim, 'Vitoria').zones.length, 1);
  assert.match(buildUrbanAuditJsonPayload(expInput).restrictionNotice, /BDGIS/);
});
