import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as turf from '@turf/turf';
import {DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG} from '../../constants/basemaps';
import {
  buildDemographyAuditCsvContent,
  buildDemographyAuditJsonPayload,
  buildDemographyCsvContent,
  buildDemographyJsonPayload,
} from '../../services/exporters';
import {
  applyTabularJoinToCensusTracts,
  buildCensusTractsFromGeoJson,
  buildNeighborhoodFeaturesFromGeoJson,
  parseIbgeCensusTractsCsvText,
} from '../../services/ibgeCenso2022';
import type {IbgeTractDatasetMetadata, IsochroneCalculationResult} from '../../types/geoarch';
import {
  analyzeDemographyInIsochrones,
  analyzeDemographyInStudyArea,
  buildDemographyAuditMapFeatureCollection,
  buildDemographyThematicFeatureCollection,
  buildNeighborhoodComparison,
  buildNeighborhoodIndicators,
  buildPmvVsIbgeComparisonSummary,
  classifyDemographyIndicator,
  computeTractNeighborhoodCorrespondencesAsync,
  formatIntersectionPercent,
} from '../demographyAnalysis';

function makeRect(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  props: Record<string, unknown> = {},
) {
  return turf.polygon(
    [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
    props,
  );
}

test('parseIbgeCensusTractsCsvText preserva zeros à esquerda e trata sigilo X/.. como null (nunca 0)', () => {
  const csv = [
    '\uFEFFCD_SETOR;CD_MUN;v0001;v0002;v0007',
    '320530905000001;3205309;1200;450;410',
    '320530905000002;3205309;X;..;0',
    '320530905000003;3205309;0;15;-',
    '310620005000001;3106200;999;300;290', // outro município
  ].join('\n');

  const parsed = parseIbgeCensusTractsCsvText(csv, 'teste.csv', {
    filterMunicipalityCode: '3205309',
  });

  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.byTractId.get('320530905000001')?.population2022, 1200);
  assert.equal(parsed.byTractId.get('320530905000001')?.households2022, 450);

  // Sigilo estatístico deve ser null, nunca zero
  const suppressedRow = parsed.byTractId.get('320530905000002');
  assert.equal(suppressedRow?.population2022, null);
  assert.equal(suppressedRow?.households2022, 0); // v0002=.. fallback para v0007=0
  assert.ok(parsed.suppressedCellsCount >= 2);

  // Zero real é preservado como 0
  const zeroPopRow = parsed.byTractId.get('320530905000003');
  assert.equal(zeroPopRow?.population2022, 0);
  assert.equal(zeroPopRow?.households2022, 15);
});

test('cruzamento espacial conserva população entre setores contidos, setores divididos e audita não associados sem redistribuição', async () => {
  // Dois bairros contíguos: [0..0.01] x [0..0.01] e [0.01..0.02] x [0..0.01] (em Vitória)
  const nbGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.31, -20.31, {OBJECTID: 1, nome: 'Centro'}),
      makeRect(-40.31, -20.32, -40.30, -20.31, {OBJECTID: 2, nome: 'Praia do Suá'}),
    ],
  };

  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeoJson, {
    sourceName: 'PMV Oficial Teste',
  });
  assert.equal(neighborhoods.length, 2);

  // Setor 1: 100% contido em Centro (pop 1000, dom 400)
  // Setor 2: dividido igualmente 50/50 na divisa (-40.315 a -40.305) entre Centro e Praia do Suá (pop 600, dom 200)
  // Setor 3: parcialmente fora da malha (metade em Praia do Suá [-40.305..-40.30], metade fora [-40.30..-40.295]) (pop 400)
  // Setor 4: totalmente fora dos bairros (pop 250)
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.319, -20.319, -40.311, -20.311, {CD_SETOR: '320530905000001'}),
      makeRect(-40.315, -20.318, -40.305, -20.312, {CD_SETOR: '320530905000002'}),
      makeRect(-40.305, -20.318, -40.295, -20.312, {CD_SETOR: '320530905000003'}),
      makeRect(-40.29, -20.318, -40.285, -20.312, {CD_SETOR: '320530905000004'}),
    ],
  };

  const csv = [
    'CD_SETOR;v0001;v0002',
    '320530905000001;1000;400',
    '320530905000002;600;200',
    '320530905000003;400;100',
    '320530905000004;250;80',
  ].join('\n');
  const parsed = parseIbgeCensusTractsCsvText(csv, 'teste.csv', {
    filterMunicipalityCode: '3205309',
  });

  const builtTracts = buildCensusTractsFromGeoJson(tractsGeoJson, {
    sourceName: 'Setores Teste',
    tabularJoin: parsed,
    filterMunicipalityCode: '3205309',
  });
  assert.equal(builtTracts.tracts.length, 4);
  assert.equal(builtTracts.matchedTabularCount, 4);

  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    builtTracts.tracts,
    neighborhoods,
    {chunkSize: 2},
  );

  // Setor 1 contido, Setor 2 dividido entre 2 bairros, Setor 3 parcialmente fora da malha
  assert.equal(auditSummary.containedTractsCount, 1);
  assert.equal(auditSummary.splitTractsCount, 1);
  // Setor 4 totalmente sem correspondência + Setor 3 com divergência de borda (50% fora)
  assert.equal(auditSummary.unmatchedTractsCount, 1);
  assert.equal(auditSummary.partialBoundaryDiscrepancyTractsCount, 1);
  assert.equal(auditSummary.unmatchedTracts.length, 2);

  // Conservação estrita: totalCenso = 2250; atribuído = 1000 + 600 + ~200 = ~1800; não associado = ~450
  assert.equal(auditSummary.totalCensusPopulation, 2250);
  assert.ok(
    Math.abs(
      auditSummary.totalAttributedPopulation +
        auditSummary.unmatchedPopulation -
        auditSummary.totalCensusPopulation,
    ) <= 1.0,
    'População atribuída + população não associada deve conservar o total censitário sem redistribuição silenciosa',
  );

  const indicators = buildNeighborhoodIndicators(neighborhoods, correspondences);
  const centro = indicators.find((i) => i.neighborhoodName === 'Centro')!;
  const praia = indicators.find((i) => i.neighborhoodName === 'Praia do Suá')!;

  assert.ok(centro);
  assert.ok(praia);
  // Centro recebe 1000 + ~300 = ~1300; Praia do Suá recebe ~300 + ~200 = ~500
  assert.ok(Math.abs((centro.estimatedPopulation ?? 0) - 1300) < 15);
  assert.ok(Math.abs((praia.estimatedPopulation ?? 0) - 500) < 15);
  assert.equal(centro.populationStatus, 'estimated');
  assert.equal(centro.hasSplitTracts, true);
  assert.equal(centro.phase92Prep.status, 'prepared-not-implemented');
  assert.equal(centro.disaggregationHooks.status, 'prepared-not-implemented');
});

test('applyTabularJoinToCensusTracts reaplica tabela sem descartar geometrias existentes', () => {
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [makeRect(-40.32, -20.32, -40.31, -20.31, {CD_SETOR: '320530905000010'})],
  };
  const initial = buildCensusTractsFromGeoJson(tractsGeoJson, {
    sourceName: 'Malha sem tabela',
  });
  assert.equal(initial.tracts[0].population2022, null);
  assert.equal(initial.tracts[0].statisticalStatus, 'unavailable');

  const csv = 'CD_SETOR;v0001;v0002\n320530905000010;840;310';
  const parsed = parseIbgeCensusTractsCsvText(csv);
  const joined = applyTabularJoinToCensusTracts(initial.tracts, parsed);
  assert.equal(joined.matchedCount, 1);
  assert.equal(joined.tracts[0].population2022, 840);
  assert.equal(joined.tracts[0].households2022, 310);
  assert.equal(joined.tracts[0].statisticalStatus, 'official');
});

test('classificação temática separa rigorosamente Zero (0) de Sem dados / Sigilo em Jenks, Quantil, Intervalos Iguais e Manual', () => {
  const items = [
    {id: 'a', value: 100},
    {id: 'b', value: 250},
    {id: 'c', value: 600},
    {id: 'd', value: 1400},
    {id: 'e', value: 0},
    {id: 'f', value: null},
  ];

  for (const method of ['jenks', 'quantile', 'equal-interval', 'manual'] as const) {
    const res = classifyDemographyIndicator(items, {
      ...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG,
      classificationMethod: method,
      classCount: 3,
      manualBreaks: [0, 300, 800, 1500],
    });

    assert.equal(res.zeroCount, 1);
    assert.equal(res.noDataCount, 1);
    assert.equal(res.validNonZeroCount, 4);
    assert.equal(res.featureColors.e, DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG.zeroColor);
    assert.equal(res.featureColors.f, DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG.noDataColor);
    assert.notEqual(res.featureColors.e, res.featureColors.f);
    assert.ok(res.breaks.length >= 2);
  }
});

test('análise por Área de Estudo e Isócronas evita dupla contagem em anéis 0-5, 5-10 e 10-15 min', async () => {
  const nbGeoJson = {
    type: 'FeatureCollection' as const,
    features: [makeRect(-40.32, -20.32, -40.30, -20.30, {OBJECTID: 1, nome: 'Jardim da Penha'})],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeoJson, {
    sourceName: 'PMV',
  });

  // Setor único cobrindo toda a região com 1000 hab e 400 domicílios
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.30, -20.30, {
        CD_SETOR: '320530905000099',
        v0001: 1000,
        v0002: 400,
      }),
    ],
  };
  const {tracts} = buildCensusTractsFromGeoJson(tractsGeoJson, {sourceName: 'Setores'});
  const {correspondences} = await computeTractNeighborhoodCorrespondencesAsync(
    tracts,
    neighborhoods,
  );
  const indicators = buildNeighborhoodIndicators(neighborhoods, correspondences);

  // Área de Estudo cobrindo 25% do setor (1/4 de área -> ~250 hab)
  const studyGeom = makeRect(-40.32, -20.32, -40.31, -20.31);
  const saResult = analyzeDemographyInStudyArea(studyGeom, tracts, neighborhoods, indicators);
  assert.ok(Math.abs((saResult.primaryEstimatedPopulation ?? 0) - 250) < 5);
  assert.equal(saResult.intersectedNeighborhoods.length, 1);

  // Isócronas concêntricas 5, 10, 15 min: 5 min dentro de 10 min dentro de 15 min
  const poly5 = makeRect(-40.315, -20.315, -40.311, -20.311, {contour: 5});
  const poly10 = makeRect(-40.317, -20.317, -40.309, -20.309, {contour: 10});
  const poly15 = makeRect(-40.319, -20.319, -40.307, -20.307, {contour: 15});

  const makeIso = (speedKmh: 4.8 | 3.0, features: typeof poly5[]): IsochroneCalculationResult => ({
    id: `iso-${speedKmh}`,
    origin: [-40.313, -20.313],
    walkingSpeedKmh: speedKmh,
    costing: 'pedestrian',
    contoursMinutes: [5, 10, 15],
    featureCollection: {type: 'FeatureCollection', features},
    bands: [],
    reachAnalysis: {
      geometryValid: true,
      validation: {
        valid: true,
        repaired: false,
        isProperlyNested: true,
        hasMultiPolygon: false,
        hasSelfIntersectionsRepaired: false,
        sumExclusiveMatchesUnion: true,
        warnings: [],
      },
      totalReachableAreaM2: 300_000,
      totalReachableAreaHa: 30,
      totalReachableAreaKm2: 0.3,
      naiveSumAuditM2: 600_000,
      bands: [],
    },
    sourceEngine: 'Valhalla Teste',
    environmentMode: 'development',
    endpointUrl: 'https://valhalla1.openstreetmap.de/isochrone',
    computedAt: new Date().toISOString(),
    cached: false,
    fallbackUsed: false,
    requestDurationMs: 10,
    requestPayload: {},
  });

  const iso48 = makeIso(4.8, [poly5, poly10, poly15]);
  const iso30 = makeIso(3.0, [poly5, poly10]);

  const isoRes = analyzeDemographyInIsochrones(
    {4.8: iso48, 3.0: iso30},
    tracts,
    neighborhoods,
    indicators,
  );
  assert.ok(isoRes);
  const sc48 = isoRes.scenarios[4.8]!;
  const b5 = sc48.bands.find((b) => b.contourMinutes === 5)!;
  const b10 = sc48.bands.find((b) => b.contourMinutes === 10)!;
  const b15 = sc48.bands.find((b) => b.contourMinutes === 15)!;

  // Soma das faixas exclusivas == população cumulativa de 15 min (sem dupla contagem!)
  const sumExclusive =
    (b5.exclusivePopulation ?? 0) +
    (b10.exclusivePopulation ?? 0) +
    (b15.exclusivePopulation ?? 0);
  assert.ok(Math.abs(sumExclusive - (b15.cumulativePopulation ?? 0)) <= 0.3);
  assert.ok((b15.cumulativePopulation ?? 0) <= 1000);
  assert.ok(isoRes.speedComparison !== null);
  assert.ok((isoRes.speedComparison?.diffPopulationAbsolute ?? 0) > 0);
});

test('comparativo entre bairros, camada temática filtrada e exportação CSV/JSON funcionam sem inventar campos da Fase 9.2', async () => {
  const nbGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.31, -20.31, {OBJECTID: 1, nome: 'Bairro A'}),
      makeRect(-40.31, -20.32, -40.30, -20.31, {OBJECTID: 2, nome: 'Bairro B'}),
    ],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeoJson, {sourceName: 'PMV'});
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.319, -20.319, -40.311, -20.311, {CD_SETOR: '320530905000001', v0001: 800}),
      makeRect(-40.309, -20.319, -40.301, -20.311, {CD_SETOR: '320530905000002', v0001: 400}),
    ],
  };
  const {tracts} = buildCensusTractsFromGeoJson(tractsGeoJson, {sourceName: 'IBGE'});
  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    tracts,
    neighborhoods,
  );
  const indicators = buildNeighborhoodIndicators(neighborhoods, correspondences);

  const comp = buildNeighborhoodComparison(
    [neighborhoods[0].neighborhoodId, neighborhoods[1].neighborhoodId],
    indicators,
  );
  assert.ok(comp);
  assert.equal(comp.items.length, 2);
  assert.equal(comp.totals.populationSum, 1200);

  const cls = classifyDemographyIndicator(
    tracts.map((t) => ({id: t.tractId, value: t.population2022})),
    DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG,
  );
  const filteredFc = buildDemographyThematicFeatureCollection({
    displayUnit: 'tracts',
    neighborhoods,
    indicators,
    tracts,
    correspondences,
    classification: cls,
    metric: 'population',
    filterTractsByNeighborhoodId: neighborhoods[0].neighborhoodId,
  });
  assert.equal(filteredFc.features.length, 1);
  assert.equal(filteredFc.features[0].properties?.CD_SETOR, '320530905000001');

  const csv = buildDemographyCsvContent({
    projectName: 'Vitória Teste',
    indicators,
    auditSummary,
    ibgeBenchmark: null,
    comparison: comp,
    neighborhoodSourceLabel: 'PMV Oficial',
    tractSourceLabel: 'IBGE 2022',
    tabularSourceLabel: null,
  });
  assert.ok(csv.includes('Bairro A'));
  assert.ok(csv.includes('AUDITORIA_DE_CONSERVACAO_E_FONTES'));

  const json = buildDemographyJsonPayload({
    projectName: 'Vitória Teste',
    indicators,
    auditSummary,
    ibgeBenchmark: null,
    comparison: comp,
    neighborhoodSourceLabel: 'PMV Oficial',
    tractSourceLabel: 'IBGE 2022',
    tabularSourceLabel: null,
  });
  assert.equal(json.referenceYear, 2022);
  assert.equal(json.neighborhoodIndicators.length, 2);
  assert.equal(
    json.neighborhoodIndicators[0].phase92Prep.status,
    'prepared-not-implemented',
  );
});

test('dissolução por CD_SETOR evita dupla contagem em setores multipartes e compara PMV Publicada × Setores IBGE', async () => {
  // Simula um setor censitário dividido em 2 feições GeoJSON com mesmo CD_SETOR e mesmo v0001=500
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.315, -20.315, {CD_SETOR: '320530905000050', v0001: 500, v0002: 200}),
      makeRect(-40.315, -20.315, -40.31, -20.31, {CD_SETOR: '320530905000050', v0001: 500, v0002: 200}),
    ],
  };

  const built = buildCensusTractsFromGeoJson(tractsGeoJson, {
    sourceName: 'Teste Multipart',
    filterMunicipalityCode: '3205309',
  });
  assert.equal(built.tracts.length, 1);
  assert.equal(built.tracts[0].population2022, 500);
  assert.equal(built.tracts[0].households2022, 200);

  const nbGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.325, -20.325, -40.305, -20.305, {
        OBJECTID: 10,
        nome: 'Bairro Teste PMV',
        populacao: 540,
        totalDomicilios: 210,
      }),
    ],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeoJson, {sourceName: 'PMV ID 44'});

  // Sem setores: usa dado publicado PMV e mantém populationStatus === 'official'
  const pmvOnlyIndicators = buildNeighborhoodIndicators(neighborhoods, []);
  assert.equal(pmvOnlyIndicators[0].populationStatus, 'official');
  assert.equal(pmvOnlyIndicators[0].estimatedPopulation, 540);
  assert.equal(pmvOnlyIndicators[0].officialPmvPopulation2022, 540);

  // Com setores: consolidação espacial é marcada como 'estimated' (nunca 'official'), mantendo PMV separado
  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    built.tracts,
    neighborhoods,
  );
  const joinedIndicators = buildNeighborhoodIndicators(neighborhoods, correspondences);
  assert.equal(joinedIndicators[0].populationStatus, 'estimated');
  assert.equal(joinedIndicators[0].tractAggregatedPopulation2022, 500);
  assert.equal(joinedIndicators[0].officialPmvPopulation2022, 540);
  assert.equal(joinedIndicators[0].pmvVsTractsDiffAbsolute, -40);
  assert.ok(Math.abs((joinedIndicators[0].pmvVsTractsDiffPercent ?? 0) - (-7.4074)) < 0.01);

  const pmvSummary = buildPmvVsIbgeComparisonSummary(joinedIndicators, auditSummary);
  assert.ok(pmvSummary);
  assert.equal(pmvSummary.neighborhoodsWithPmvCount, 1);
  assert.equal(pmvSummary.neighborhoodsWithTractsCount, 1);
  assert.equal(pmvSummary.totalPmvPopulation, 540);
  assert.equal(pmvSummary.totalTractAggregatedInNeighborhoods, 500);
  assert.equal(pmvSummary.pmvVsNeighborhoodAggDiffAbsolute, -40);
});

test('diagnóstico de área de estudo e isócronas contabiliza setores válidos vs sigilosos (null) e metadados no export', async () => {
  const nbGeoJson = {
    type: 'FeatureCollection' as const,
    features: [makeRect(-40.32, -20.32, -40.30, -20.30, {OBJECTID: 1, nome: 'Centro'})],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeoJson, {sourceName: 'PMV'});
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.319, -20.319, -40.311, -20.311, {CD_SETOR: '320530905000001', v0001: 600, v0002: 250}),
      makeRect(-40.311, -20.319, -40.302, -20.311, {CD_SETOR: '320530905000002', v0001: 'X', v0002: 'X'}),
    ],
  };
  const {tracts} = buildCensusTractsFromGeoJson(tractsGeoJson, {sourceName: 'IBGE'});
  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    tracts,
    neighborhoods,
  );
  const indicators = buildNeighborhoodIndicators(neighborhoods, correspondences);

  const studyGeom = makeRect(-40.32, -20.32, -40.30, -20.30);
  const sa = analyzeDemographyInStudyArea(studyGeom, tracts, neighborhoods, indicators);
  assert.equal(sa.intersectedTractsCount, 2);
  assert.equal(sa.validTractsCount, 1);
  assert.equal(sa.suppressedOrNoDataTractsCount, 1);
  assert.ok(sa.interpolationMethodLabel.includes('setores censitários reais'));

  const iso5 = makeRect(-40.32, -20.32, -40.30, -20.30, {contour: 5});
  const isoRes = analyzeDemographyInIsochrones(
    {
      4.8: {
        id: 'iso-suppressed',
        origin: [-40.31, -20.315],
        walkingSpeedKmh: 4.8,
        costing: 'pedestrian',
        contoursMinutes: [5, 10, 15],
        featureCollection: {type: 'FeatureCollection', features: [iso5]},
        bands: [],
        reachAnalysis: {
          geometryValid: true,
          validation: {
            valid: true,
            repaired: false,
            isProperlyNested: true,
            hasMultiPolygon: false,
            hasSelfIntersectionsRepaired: false,
            sumExclusiveMatchesUnion: true,
            warnings: [],
          },
          totalReachableAreaM2: 1000,
          totalReachableAreaHa: 0.1,
          totalReachableAreaKm2: 0.001,
          naiveSumAuditM2: 1000,
          bands: [],
        },
        sourceEngine: 'Valhalla Teste',
        environmentMode: 'development',
        endpointUrl: 'https://valhalla1.openstreetmap.de/isochrone',
        computedAt: new Date().toISOString(),
        cached: false,
        fallbackUsed: false,
        requestDurationMs: 5,
        requestPayload: {},
      },
    },
    tracts,
    neighborhoods,
    indicators,
  );
  assert.ok(isoRes);
  const sc48 = isoRes.scenarios[4.8]!;
  assert.equal(sc48.intersectedTractsCount, 2);
  assert.equal(sc48.validTractsCount, 1);
  assert.equal(sc48.suppressedOrNoDataTractsCount, 1);
  assert.ok(sc48.interpolationMethodLabel.includes('anéis disjuntos'));

  const csv = buildDemographyCsvContent({
    projectName: 'Vitória Real',
    indicators,
    auditSummary,
    ibgeBenchmark: null,
    studyAreaDemography: sa,
    isochroneDemography: isoRes,
    neighborhoodSourceLabel: 'PMV',
    tractSourceLabel: 'IBGE',
    tabularSourceLabel: 'IBGE Tabular',
  });
  assert.ok(csv.includes('populacao_publicada_pmv_2022'));
  assert.ok(csv.includes('diferenca_setores_vs_pmv_hab'));
  assert.ok(csv.includes('Setores_Sem_Dado_Ou_Sigilo'));

  const json = buildDemographyJsonPayload({
    projectName: 'Vitória Real',
    indicators,
    auditSummary,
    ibgeBenchmark: null,
    datasetMetadata: {
      schemaVersion: 'geovix-ibge-censo2022-v1',
      generatedAt: '2026-05-20T00:00:00Z',
      municipalityCode: '3205309',
      municipalityName: 'Vitória',
      referenceYear: 2022,
      sourceCrs: 'EPSG:4674',
      loadOrigin: 'preprocessed-official',
      sources: {
        geometryMesh: {label: 'ES_setores_CD2022.gpkg', versionDate: '2024-11-13', url: 'https://geoftp.ibge.gov.br'},
        statisticalAggregates: {label: 'Agregados_por_setores_basico_BR_20260520.zip', versionDate: '2026-05-20', url: 'https://ftp.ibge.gov.br'},
      },
      summary: {
        uniqueTractsCount: 2,
        tractsWithPopulationCount: 1,
        tractsSuppressedOrNullCount: 1,
        totalPopulationV0001: 600,
        totalHouseholdsV0002: 250,
        totalOccupiedHouseholdsV0007: 230,
      },
      variableDictionary: [{code: 'V0001', theme: 'Básico', description: 'Total de pessoas'}],
      processingNotes: [],
    },
    studyAreaDemography: sa,
    isochroneDemography: isoRes,
    neighborhoodSourceLabel: 'PMV',
    tractSourceLabel: 'IBGE',
    tabularSourceLabel: 'IBGE Tabular',
  });
  assert.equal(json.provenance.ibgeTractDatasetMetadata?.schemaVersion, 'geovix-ibge-censo2022-v1');
});

test('dataset real pré-processado de Vitória (3205309) contém 680 setores únicos dissolvidos e soma exata 322.869 hab.', () => {
  const geoPath = path.resolve(process.cwd(), 'public/data/ibge_censo2022_vitoria_setores.geojson');
  const metaPath = path.resolve(process.cwd(), 'public/data/ibge_censo2022_vitoria_metadata.json');
  assert.ok(fs.existsSync(geoPath), 'Arquivo GeoJSON real pré-processado deve existir');
  assert.ok(fs.existsSync(metaPath), 'Arquivo metadata JSON real pré-processado deve existir');

  const geoJson = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
  const metadata = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as IbgeTractDatasetMetadata;

  const built = buildCensusTractsFromGeoJson(geoJson, {
    sourceName: 'Snapshot Oficial IBGE 2022 Vitória',
    filterMunicipalityCode: '3205309',
  });

  assert.equal(built.tracts.length, 680);
  const totalPop = built.tracts.reduce((sum, t) => sum + (t.population2022 ?? 0), 0);
  const totalDom = built.tracts.reduce((sum, t) => sum + (t.households2022 ?? 0), 0);
  const totalOcc = built.tracts.reduce((sum, t) => sum + (t.occupiedHouseholds2022 ?? 0), 0);
  const suppressedCount = built.tracts.filter((t) => t.population2022 === null).length;

  assert.equal(totalPop, 322869);
  assert.equal(totalDom, 148278);
  assert.equal(totalOcc, 128687);
  assert.equal(suppressedCount, 0);

  assert.equal(metadata.municipalityCode, '3205309');
  assert.equal(metadata.summary.uniqueTractsCount, 680);
  assert.equal(metadata.summary.totalPopulationV0001, 322869);
  assert.ok(metadata.variableDictionary.length >= 9);
});

test('formatIntersectionPercent evita arredondar interseções positivas pequenas para 0,0%', () => {
  assert.equal(formatIntersectionPercent(0), '0%');
  assert.equal(formatIntersectionPercent(100), '100%');
  assert.equal(formatIntersectionPercent(100.0203), '100,0203%');
  assert.equal(formatIntersectionPercent(42.75), '42,75%');
  assert.equal(formatIntersectionPercent(0.0234), '0,0234%');
  assert.equal(formatIntersectionPercent(0.0042), '0,0042%');
  assert.equal(formatIntersectionPercent(0.00004), '< 0,0001%');
  assert.notEqual(formatIntersectionPercent(0.02), '0,0%');
  assert.notEqual(formatIntersectionPercent(0.0042), '0,0%');
});

test('auditoria espacial exclui contatos de área nula/sub-1m², normaliza soma >100%, mantém conservação exata e gera CSV/JSON/camada de mapa', async () => {
  // Bairro A: [-40.320..-40.310], Bairro B (sobrepõe A em 0.0005°!): [-40.3105..-40.300]
  // Bairro C (apenas encosta pela fronteira em -40.300 sem área positiva): [-40.300..-40.290]
  const nbGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.31, -20.31, {OBJECTID: 1, nome: 'Bairro A'}),
      makeRect(-40.3105, -20.32, -40.30, -20.31, {OBJECTID: 2, nome: 'Bairro B'}),
      makeRect(-40.3, -20.32, -40.29, -20.31, {OBJECTID: 3, nome: 'Bairro C'}),
    ],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeoJson, {
    sourceName: 'PMV Sobreposição Teste',
  });

  // Setor 1: cruza a área de sobreposição A∩B -> soma bruta > 100% -> normalizado
  // Setor 2: totalmente em Bairro B até -40.300 (apenas toca Bairro C com área 0!)
  // Setor 3: parcialmente fora da malha (80% em Bairro A, 20% fora) -> partial-boundary
  // Setor 4: microdiferença de limite (99.7% em Bairro A, 0.3% fora) -> border-sliver
  // Setor 5: totalmente fora -> unmatched
  const tractsGeoJson = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.315, -20.318, -40.305, -20.312, {
        CD_SETOR: '320530905000101',
        v0001: 1000,
        v0002: 400,
      }),
      makeRect(-40.308, -20.318, -40.3, -20.312, {
        CD_SETOR: '320530905000102',
        v0001: 500,
        v0002: 200,
      }),
      makeRect(-40.322, -20.318, -40.312, -20.312, {
        CD_SETOR: '320530905000103',
        v0001: 400,
        v0002: 150,
      }),
      makeRect(-40.32003, -20.319, -40.31055, -20.311, {
        CD_SETOR: '320530905000104',
        v0001: 300,
        v0002: 100,
      }),
      makeRect(-40.285, -20.318, -40.28, -20.312, {
        CD_SETOR: '320530905000105',
        v0001: 120,
        v0002: 40,
      }),
    ],
  };
  const {tracts} = buildCensusTractsFromGeoJson(tractsGeoJson, {
    sourceName: 'IBGE Auditoria Teste',
    filterMunicipalityCode: '3205309',
  });

  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    tracts,
    neighborhoods,
  );

  // Conservação exata (sem perda silenciosa)
  assert.equal(auditSummary.totalCensusPopulation, 2320);
  assert.ok(
    Math.abs(auditSummary.exactConservationResidual) < 0.01,
    `Resíduo esperado ~0, obtido ${auditSummary.exactConservationResidual}`,
  );
  assert.ok(
    Math.abs(
      auditSummary.totalAttributedPopulation +
        auditSummary.totalUnattributedPopulation -
        auditSummary.totalCensusPopulation,
    ) < 0.01,
  );

  // Contato de fronteira com área nula (Setor 102 <-> Bairro C) excluído do rateio
  assert.ok(auditSummary.zeroAreaBoundaryContactsCount >= 1);
  assert.equal(
    correspondences.some(
      (c) => c.tractId === '320530905000102' && c.neighborhoodName === 'Bairro C',
    ),
    false,
  );

  // Sobreposição entre bairros detectada e soma bruta >100% normalizada no Setor 101
  assert.ok(auditSummary.neighborhoodOverlapsCount >= 1);
  assert.ok(auditSummary.tractsExceeding100PctRawCount >= 1);
  assert.ok(auditSummary.maxRawCoveragePct > 100);
  const corr101 = correspondences.filter((c) => c.tractId === '320530905000101');
  assert.ok(corr101.every((c) => c.normalizedFromOverlap));
  const sumPct101 = corr101.reduce((s, c) => s + c.percentOfTractInNeighborhood, 0);
  assert.ok(Math.abs(sumPct101 - 100) < 0.01);

  // Categorias de auditoria presentes
  assert.equal(auditSummary.unmatchedTractsCount, 1);
  assert.equal(auditSummary.partialBoundaryDiscrepancyTractsCount, 1);
  assert.equal(auditSummary.borderSliverTractsCount, 1);
  assert.ok(auditSummary.unattributedPopulationFromUnmatched === 120);
  assert.ok(auditSummary.unattributedPopulationFromPartialBoundary > 50);
  assert.ok(auditSummary.unattributedPopulationFromBorderSlivers > 0);
  assert.equal(auditSummary.invalidTractGeometriesCount, 0);
  assert.equal(auditSummary.invalidNeighborhoodGeometriesCount, 0);

  // Camada de mapa de auditoria
  const allDivFc = buildDemographyAuditMapFeatureCollection({
    filterMode: 'all-divergences',
    tracts,
    correspondences,
    auditSummary,
  });
  assert.ok(allDivFc && allDivFc.features.length >= 4);

  const overlapFc = buildDemographyAuditMapFeatureCollection({
    filterMode: 'overlaps-gt100',
    tracts,
    correspondences,
    auditSummary,
  });
  assert.ok(overlapFc && overlapFc.features.some((f) => f.properties?.CD_SETOR === '320530905000101'));

  const noneFc = buildDemographyAuditMapFeatureCollection({
    filterMode: 'none',
    tracts,
    correspondences,
    auditSummary,
  });
  assert.equal(noneFc, null);

  // Relatórios CSV & JSON de auditoria
  const auditCsv = buildDemographyAuditCsvContent({
    projectName: 'Vitória Auditoria',
    tracts,
    correspondences,
    auditSummary,
    neighborhoodSourceLabel: 'PMV',
    tractSourceLabel: 'IBGE 2022',
  });
  assert.ok(auditCsv.includes('RESUMO_CONSERVACAO_E_TOPOLOGIA'));
  assert.ok(auditCsv.includes('SOBREPOSICOES_ENTRE_BAIRROS_PMV'));
  assert.ok(auditCsv.includes('320530905000105'));

  const auditJson = buildDemographyAuditJsonPayload({
    projectName: 'Vitória Auditoria',
    tracts,
    correspondences,
    auditSummary,
    neighborhoodSourceLabel: 'PMV',
    tractSourceLabel: 'IBGE 2022',
  });
  assert.equal(auditJson.conservation.totalCensusPopulation, 2320);
  assert.ok(Math.abs(auditJson.conservation.exactConservationResidual) < 0.01);
  assert.ok(auditJson.topologyDiagnostics.neighborhoodOverlapsCount >= 1);
  assert.ok(auditJson.unattributedContributors.length === 3);
});

