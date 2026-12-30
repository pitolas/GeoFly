import assert from 'node:assert/strict';
import test, {afterEach, beforeEach} from 'node:test';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:3000/',
});

const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});
g.HTMLElement = dom.window.HTMLElement;
g.HTMLInputElement = dom.window.HTMLInputElement;
g.HTMLSelectElement = dom.window.HTMLSelectElement;
g.HTMLButtonElement = dom.window.HTMLButtonElement;
g.HTMLAnchorElement = dom.window.HTMLAnchorElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Event = dom.window.Event;
g.MouseEvent = dom.window.MouseEvent;
g.CustomEvent = dom.window.CustomEvent;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
g.cancelAnimationFrame = (id: number) => clearTimeout(id);

import * as turf from '@turf/turf';
import React from 'react';
import {
  DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG,
  DEFAULT_SOURCE_PRIORITIES,
} from '../../constants/basemaps';
import {
  buildCensusTractsFromGeoJson,
  buildNeighborhoodFeaturesFromGeoJson,
} from '../../services/ibgeCenso2022';
import {
  analyzeDemographyInIsochrones,
  buildNeighborhoodComparison,
  buildNeighborhoodIndicators,
  classifyDemographyIndicator,
  computeTractNeighborhoodCorrespondencesAsync,
  extractNeighborhoodMetricValue,
} from '../../utils/demographyAnalysis';

const {cleanup, fireEvent, render, screen} = await import('@testing-library/react');
const {DemographyPanel} = await import('../DemographyPanel');
const {RightPanel} = await import('../RightPanel');

function makeRect(minLng: number, minLat: number, maxLng: number, maxLat: number, props: Record<string, unknown>) {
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

async function buildDemographyFixture() {
  const nbGeo = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.31, -20.31, {OBJECTID: 1, nome: 'Jardim Camburi'}),
      makeRect(-40.31, -20.32, -40.30, -20.31, {OBJECTID: 2, nome: 'Praia do Canto'}),
    ],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeo, {
    sourceName: 'PMV Oficial',
  });

  const tractsGeo = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.319, -20.319, -40.311, -20.311, {
        CD_SETOR: '320530905000001',
        v0001: 1500,
        v0002: 520,
      }),
      makeRect(-40.309, -20.319, -40.301, -20.311, {
        CD_SETOR: '320530905000002',
        v0001: 0,
        v0002: 10,
      }),
    ],
  };
  const {tracts} = buildCensusTractsFromGeoJson(tractsGeo, {sourceName: 'IBGE Teste'});
  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    tracts,
    neighborhoods,
  );
  const indicators = buildNeighborhoodIndicators(neighborhoods, correspondences);
  const classification = classifyDemographyIndicator(
    indicators.map((ind) => ({
      id: ind.neighborhoodId,
      value: extractNeighborhoodMetricValue(ind, 'population'),
    })),
    {...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG, enabled: true},
  );
  const comparison = buildNeighborhoodComparison(
    [neighborhoods[0].neighborhoodId, neighborhoods[1].neighborhoodId],
    indicators,
  );

  return {neighborhoods, tracts, correspondences, auditSummary, indicators, classification, comparison};
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
});

test('DemographyPanel exibe modos por bairro, setor, estudo, isócrona, gráfico comparativo e legenda Zero vs Sem dados', async () => {
  const fix = await buildDemographyFixture();
  const modesVisited: string[] = [];

  render(
    React.createElement(DemographyPanel, {
      neighborhoods: fix.neighborhoods,
      tracts: fix.tracts,
      correspondences: fix.correspondences,
      neighborhoodIndicators: fix.indicators,
      auditSummary: fix.auditSummary,
      ibgeBenchmark: null,
      neighborhoodSourceLabel: 'PMV Oficial',
      tractSourceLabel: 'IBGE 2022',
      tabularSourceLabel: null,
      warnings: [],
      loading: false,
      progress: null,
      error: null,
      activeMode: 'neighborhoods',
      onChangeMode: (m) => modesVisited.push(m),
      thematicConfig: {...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG, enabled: true},
      onUpdateThematicConfig: () => {},
      classification: fix.classification,
      selectedNeighborhoodId: fix.neighborhoods[0].neighborhoodId,
      onSelectNeighborhood: () => {},
      compareNeighborhoodIds: [
        fix.neighborhoods[0].neighborhoodId,
        fix.neighborhoods[1].neighborhoodId,
      ],
      onToggleCompareNeighborhood: () => {},
      onClearCompareNeighborhoods: () => {},
      comparisonResult: fix.comparison,
      filterTractsByNeighborhoodId: null,
      onChangeFilterTractsByNeighborhood: () => {},
      studyAreaDemography: null,
      hasStudyArea: false,
      isochroneDemography: null,
      hasIsochrones: false,
      availableProjectNeighborhoodLayers: [],
      onLoadOfficialVitoriaAndBenchmark: () => {},
      onUseProjectNeighborhoodLayer: () => {},
      onImportTractsGeometryFile: () => {},
      onImportTractsTabularFile: () => {},
      onLoadTractsFromUrl: () => {},
      onCancelLoading: () => {},
      onClearDemographyData: () => {},
      onLocateNeighborhood: () => {},
      onSetNeighborhoodAsStudyArea: () => {},
      onViewNeighborhoodTracts: () => {},
      onExportCsv: () => {},
      onExportJson: () => {},
    }),
  );

  // Confirma apresentação por bairro como unidade principal
  assert.ok(screen.getAllByText(/Jardim Camburi/i).length >= 1);
  assert.ok(screen.getAllByText(/Praia do Canto/i).length >= 1);

  // Gráfico comparativo SVG e legenda separando Zero (0)
  assert.ok(screen.getByText(/Comparativo de Bairros/i));
  assert.ok(screen.getByLabelText(/Gráfico comparativo de população por bairro/i));
  assert.ok(screen.getByText(/Valor Zero \(0\)/i));
  assert.ok(screen.getByText(/Sem dados \/ Sigilo/i));

  // Nota de preparação da Fase 9.2 sem calcular potencial construtivo
  assert.ok(screen.getByText(/Fase 9\.2/i));

  fireEvent.click(screen.getByRole('button', {name: /Por setor \(Técnico\)/i}));
  fireEvent.click(screen.getByRole('button', {name: /C\. Área de Estudo/i}));
  fireEvent.click(screen.getByRole('button', {name: /Por isócrona/i}));
  assert.deepEqual(modesVisited, ['tracts', 'study-area', 'isochrone']);
});

test('RightPanel aba Inspeção renderiza cartão do Bairro selecionado com as 5 ações rápidas', async () => {
  const fix = await buildDemographyFixture();
  const nb = fix.neighborhoods[0];
  const calls: string[] = [];

  render(
    React.createElement(RightPanel, {
      activeTab: 'inspect',
      onChangeTab: () => {},
      layers: [],
      selectedLayer: null,
      selectedFeature: {
        layerId: 'geovix-demo-neighborhoods',
        layerName: 'Bairro Oficial (PMV · IBGE 2022)',
        feature: {
          ...nb.geometry,
          properties: {
            ...(nb.geometry.properties ?? {}),
            _demo_unit: 'neighborhoods',
            _demo_id: nb.neighborhoodId,
            nome_bairro: nb.name,
          },
        },
      },
      studyAreaAnalysis: null,
      studyAreaCoverage: null,
      sourcePriorities: DEFAULT_SOURCE_PRIORITIES,
      onChangeSourcePriorities: () => {},
      crs: 'EPSG:4326',
      defaultFloorHeight: 3,
      stylePresets: [],
      onUpdateLayerStyle: () => {},
      onResetLayerStyle: () => {},
      onUpdateLayerFilter: () => {},
      onSaveStylePreset: () => {},
      onSetAsStudyArea: () => {},
      onCreateBufferFromFeature: () => {},
      onExportAnalysisCsv: () => {},
      onExportClippedGeoJson: () => {},
      onExportAnalysisSvg: () => {},
      onStartStudyAreaDraw: () => {},
      onRemoveStudyArea: () => {},
      onRemoveStatisticalAnalysis: () => {},
      onUpdateStudyCircleRadius: () => {},
      accessibilityAnalysis: null,
      accessibilityLoading: false,
      accessibilityProgress: null,
      accessibilityError: null,
      hasIsochrones: false,
      isochroneResult: null,
      isochroneComparison: null,
      accessibilitySelectedCategories: [],
      onChangeAccessibilityCategories: () => {},
      accessibilityCriterion: 'intersects',
      onChangeAccessibilityCriterion: () => {},
      accessibilityActiveInterval: 15,
      onChangeAccessibilityActiveInterval: () => {},
      accessibilityActiveSpeed: 4.8,
      onChangeAccessibilityActiveSpeed: () => {},
      accessibilityHighlightCategory: null,
      onShowAccessibilityEquipmentsOnMap: () => {},
      onHideAccessibilityEquipmentsOnMap: () => {},
      onRunAccessibilityAnalysis: () => {},
      onCancelAccessibilityAnalysis: () => {},
      onRemoveAccessibilityAnalysis: () => {},
      onInspectAccessibilityEquipment: () => {},
      onExportAccessibilityCsv: () => {},
      onExportAccessibilityGeoJson: () => {},
      onExportAccessibilitySvg: () => {},
      onExportAccessibilityPng: () => {},
      isochroneVizMode: 'single',
      onChangeIsochroneVizMode: () => {},
      demographyNeighborhoods: fix.neighborhoods,
      demographyNeighborhoodIndicators: fix.indicators,
      onLocateNeighborhood: (id) => calls.push(`locate:${id}`),
      onSetNeighborhoodAsStudyArea: (id) => calls.push(`study:${id}`),
      onCompareNeighborhoodFromInspect: (id) => calls.push(`compare:${id}`),
      onViewNeighborhoodTracts: (id) => calls.push(`tracts:${id}`),
      onExportDemographyCsv: () => calls.push('export'),
    }),
  );

  const card = screen.getByTestId('bairro-demography-inspect-card');
  assert.ok(card);

  fireEvent.click(screen.getByRole('button', {name: /Localizar bairro/i}));
  fireEvent.click(screen.getByRole('button', {name: /Definir bairro como Área de Estudo/i}));
  fireEvent.click(screen.getByRole('button', {name: /Comparar com outro bairro/i}));
  fireEvent.click(screen.getByRole('button', {name: /Visualizar setores do bairro/i}));
  fireEvent.click(screen.getByRole('button', {name: /Exportar indicadores/i}));

  assert.deepEqual(calls, [
    `locate:${nb.neighborhoodId}`,
    `study:${nb.neighborhoodId}`,
    `compare:${nb.neighborhoodId}`,
    `tracts:${nb.neighborhoodId}`,
    'export',
  ]);
});

test('DemographyPanel exibe Diagnóstico IBGE 2022 (Completa/Parcial/Não carregada), dicionário e Comparativo PMV × Setores sem rotular estimativa como Oficial PMV', async () => {
  const nbGeo = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.32, -20.32, -40.31, -20.31, {
        OBJECTID: 1,
        nome: 'Jardim Camburi',
        populacao: 1600,
        totalDomicilios: 550,
      }),
    ],
  };
  const {neighborhoods} = buildNeighborhoodFeaturesFromGeoJson(nbGeo, {
    sourceName: 'PMV HubGeoweb ID 44',
  });
  const tractsGeo = {
    type: 'FeatureCollection' as const,
    features: [
      makeRect(-40.319, -20.319, -40.311, -20.311, {
        CD_SETOR: '320530905000001',
        v0001: 1500,
        v0002: 520,
      }),
    ],
  };
  const {tracts} = buildCensusTractsFromGeoJson(tractsGeo, {sourceName: 'IBGE 2022'});
  const {correspondences, auditSummary} = await computeTractNeighborhoodCorrespondencesAsync(
    tracts,
    neighborhoods,
  );
  const indicators = buildNeighborhoodIndicators(neighborhoods, correspondences);

  const baseProps = {
    neighborhoodIndicators: indicators,
    auditSummary,
    ibgeBenchmark: null,
    datasetMetadata: {
      schemaVersion: 'geovix-ibge-censo2022-v1',
      generatedAt: '2026-05-20T00:00:00Z',
      municipalityCode: '3205309',
      municipalityName: 'Vitória',
      referenceYear: 2022 as const,
      sourceCrs: 'EPSG:4674',
      loadOrigin: 'preprocessed-official' as const,
      sources: {
        geometryMesh: {
          label: 'IBGE ES_setores_CD2022.gpkg',
          versionDate: '2024-11-13',
          url: 'https://geoftp.ibge.gov.br',
        },
        statisticalAggregates: {
          label: 'IBGE Agregados_por_setores_basico_BR_20260520.zip',
          versionDate: '2026-05-20',
          url: 'https://ftp.ibge.gov.br',
        },
      },
      summary: {
        uniqueTractsCount: 1,
        tractsWithPopulationCount: 1,
        tractsSuppressedOrNullCount: 0,
        totalPopulationV0001: 1500,
        totalHouseholdsV0002: 520,
        totalOccupiedHouseholdsV0007: 490,
      },
      variableDictionary: [
        {code: 'V0001', theme: 'Básico', description: 'Total de pessoas'},
      ],
      processingNotes: [],
    },
    neighborhoodSourceLabel: 'PMV ID 44',
    tractSourceLabel: 'IBGE 2022',
    tabularSourceLabel: 'IBGE CSV',
    warnings: [],
    loading: false,
    progress: null,
    error: null,
    activeMode: 'neighborhoods' as const,
    onChangeMode: () => {},
    thematicConfig: {...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG, enabled: true},
    onUpdateThematicConfig: () => {},
    classification: null,
    selectedNeighborhoodId: neighborhoods[0].neighborhoodId,
    onSelectNeighborhood: () => {},
    compareNeighborhoodIds: [],
    onToggleCompareNeighborhood: () => {},
    onClearCompareNeighborhoods: () => {},
    comparisonResult: null,
    filterTractsByNeighborhoodId: null,
    onChangeFilterTractsByNeighborhood: () => {},
    studyAreaDemography: null,
    hasStudyArea: false,
    isochroneDemography: null,
    hasIsochrones: true,
    availableProjectNeighborhoodLayers: [],
    onLoadOfficialVitoriaAndBenchmark: () => {},
    onUseProjectNeighborhoodLayer: () => {},
    onImportTractsGeometryFile: () => {},
    onImportTractsTabularFile: () => {},
    onLoadTractsFromUrl: () => {},
    onCancelLoading: () => {},
    onClearDemographyData: () => {},
    onLocateNeighborhood: () => {},
    onSetNeighborhoodAsStudyArea: () => {},
    onViewNeighborhoodTracts: () => {},
    onExportCsv: () => {},
    onExportJson: () => {},
  };

  // 1. Estado Completa
  const {rerender} = render(
    React.createElement(DemographyPanel, {
      ...baseProps,
      neighborhoods,
      tracts,
      correspondences,
    }),
  );

  const diag = screen.getByTestId('ibge-integration-diagnostics');
  assert.ok(diag.textContent?.includes('Completa'));
  assert.ok(diag.textContent?.includes('v.2024-11-13'));
  assert.ok(diag.textContent?.includes('v.2026-05-20'));

  // Abre dicionário oficial de variáveis
  fireEvent.click(screen.getByRole('button', {name: /Ver dicionário oficial IBGE/i}));
  assert.ok(screen.getByText('V0001'));
  assert.ok(screen.getByText('Total de pessoas'));

  // Comparativo PMV Publicada × Setores IBGE visível e estimativa espacial NÃO marcada como Oficial PMV
  const pmvComp = screen.getByTestId('pmv-vs-ibge-comparison');
  assert.ok(pmvComp.textContent?.includes('PMV Publicada × Setores IBGE'));
  assert.equal(screen.queryByText(/^Oficial PMV$/), null);

  const iso5 = makeRect(-40.32, -20.32, -40.31, -20.31, {contour: 5});
  const isoDemography = analyzeDemographyInIsochrones(
    {
      4.8: {
        id: 'iso-ui-test',
        origin: [-40.315, -20.315],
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

  // 2. Estado Parcial (somente bairros, 0 setores) + aviso explícito no modo isócrona
  rerender(
    React.createElement(DemographyPanel, {
      ...baseProps,
      neighborhoods,
      tracts: [],
      correspondences: [],
      auditSummary: null,
      activeMode: 'isochrone',
      isochroneDemography: isoDemography,
    }),
  );
  assert.ok(screen.getByTestId('ibge-integration-diagnostics').textContent?.includes('Parcial'));
  assert.ok(screen.getByText(/Setores censitários IBGE 2022 ainda não carregados/i));

  // 3. Estado Não carregada (0 bairros, 0 setores)
  rerender(
    React.createElement(DemographyPanel, {
      ...baseProps,
      neighborhoods: [],
      tracts: [],
      correspondences: [],
      neighborhoodIndicators: [],
      auditSummary: null,
      datasetMetadata: null,
      selectedNeighborhoodId: null,
    }),
  );
  assert.ok(screen.getByTestId('ibge-integration-diagnostics').textContent?.includes('Não carregada'));
});

test('DemographyPanel exibe auditoria exata, percentuais de alta precisão (0,02%) no Modo B, filtros de mapa e exportação de auditoria', async () => {
  const fix = await buildDemographyFixture();
  const calls: string[] = [];
  const auditModes: string[] = [];

  // Ajusta uma correspondência para 0.0234% para garantir que NÃO vire 0,0%
  const customCorrespondences = [
    ...fix.correspondences,
    {
      tractId: fix.tracts[0].tractId,
      neighborhoodId: fix.neighborhoods[1].neighborhoodId,
      neighborhoodName: fix.neighborhoods[1].name,
      tractAreaM2: fix.tracts[0].areaM2,
      intersectionAreaM2: 185.2,
      percentOfTractInNeighborhood: 0.0234,
      rawPercentOfTract: 0.0234,
      normalizedFromOverlap: false,
      attributedPopulation: 0.35,
      attributedHouseholds: 0.12,
      allocationMethod: 'area-weighted-intersection' as const,
      isSplitTract: true,
      qualityNote: 'Interseção pequena de teste',
    },
  ];

  const {rerender} = render(
    React.createElement(DemographyPanel, {
      neighborhoods: fix.neighborhoods,
      tracts: fix.tracts,
      correspondences: customCorrespondences,
      neighborhoodIndicators: fix.indicators,
      auditSummary: {
        ...fix.auditSummary,
        unattributedPopulationFromUnmatched: 0,
        unattributedPopulationFromPartialBoundary: 120.45,
        unattributedPopulationFromBorderSlivers: 4.15,
        totalUnattributedPopulation: 124.6,
        totalUnattributedHouseholds: 42.3,
        exactConservationResidual: 0,
        borderSliverTractsCount: 1,
        zeroAreaBoundaryContactsCount: 5,
        excludedSliverContactsCount: 12,
        tractsExceeding100PctRawCount: 2,
        maxRawCoveragePct: 100.0203,
        neighborhoodOverlapsCount: 1,
        unmatchedTracts: [
          {
            tractId: '320530910130031',
            auditCategory: 'partial-boundary',
            tractAreaM2: 50000,
            coveredAreaM2: 21375,
            uncoveredAreaM2: 28625,
            percentCovered: 42.75,
            percentUncovered: 57.25,
            population2022: 749,
            households2022: 300,
            unattributedPopulation: 428.79,
            unattributedHouseholds: 171.75,
            associatedNeighborhoods: ['MARIA ORTIZ'],
            ibgeNeighborhoodHint: 'Maria Ortiz',
            reason: 'Divergência costeira',
          },
        ],
      },
      ibgeBenchmark: null,
      neighborhoodSourceLabel: 'PMV',
      tractSourceLabel: 'IBGE 2022',
      tabularSourceLabel: null,
      warnings: [],
      loading: false,
      progress: null,
      error: null,
      activeMode: 'neighborhoods',
      onChangeMode: () => {},
      thematicConfig: {...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG, enabled: true},
      onUpdateThematicConfig: () => {},
      classification: fix.classification,
      selectedNeighborhoodId: null,
      onSelectNeighborhood: () => {},
      compareNeighborhoodIds: [],
      onToggleCompareNeighborhood: () => {},
      onClearCompareNeighborhoods: () => {},
      comparisonResult: null,
      filterTractsByNeighborhoodId: null,
      onChangeFilterTractsByNeighborhood: () => {},
      studyAreaDemography: null,
      hasStudyArea: false,
      isochroneDemography: null,
      hasIsochrones: false,
      availableProjectNeighborhoodLayers: [],
      onLoadOfficialVitoriaAndBenchmark: () => {},
      onUseProjectNeighborhoodLayer: () => {},
      onImportTractsGeometryFile: () => {},
      onImportTractsTabularFile: () => {},
      onLoadTractsFromUrl: () => {},
      onCancelLoading: () => {},
      onClearDemographyData: () => {},
      onLocateNeighborhood: () => {},
      onSetNeighborhoodAsStudyArea: () => {},
      onViewNeighborhoodTracts: () => {},
      onExportCsv: () => {},
      onExportJson: () => {},
      auditFilterMode: 'none',
      onChangeAuditFilterMode: (m) => auditModes.push(m),
      onLocateTract: (id) => calls.push(`locate:${id}`),
      onExportAuditCsv: () => calls.push('audit-csv'),
      onExportAuditJson: () => calls.push('audit-json'),
    }),
  );

  fireEvent.click(screen.getByRole('button', {name: /Ver auditoria/i}));
  const details = screen.getByTestId('demography-audit-details');
  assert.ok(details.textContent?.includes('320530910130031'));
  assert.ok(details.textContent?.includes('42,75%'));
  assert.ok(details.textContent?.includes('100,0203%'));

  fireEvent.click(screen.getByRole('button', {name: /Borda\/costa/i}));
  fireEvent.click(screen.getByRole('button', {name: /Localizar/i}));
  fireEvent.click(screen.getByRole('button', {name: /Auditoria CSV/i}));
  fireEvent.click(screen.getByRole('button', {name: /Auditoria JSON/i}));

  assert.deepEqual(auditModes, ['partial-boundary']);
  assert.deepEqual(calls, ['locate:320530910130031', 'audit-csv', 'audit-json']);

  // Modo B (Por setor) exibe 0,0234% e nunca 0,0%
  rerender(
    React.createElement(DemographyPanel, {
      neighborhoods: fix.neighborhoods,
      tracts: fix.tracts,
      correspondences: customCorrespondences,
      neighborhoodIndicators: fix.indicators,
      auditSummary: fix.auditSummary,
      ibgeBenchmark: null,
      neighborhoodSourceLabel: 'PMV',
      tractSourceLabel: 'IBGE 2022',
      tabularSourceLabel: null,
      warnings: [],
      loading: false,
      progress: null,
      error: null,
      activeMode: 'tracts',
      onChangeMode: () => {},
      thematicConfig: {...DEFAULT_DEMOGRAPHY_THEMATIC_CONFIG, enabled: true},
      onUpdateThematicConfig: () => {},
      classification: fix.classification,
      selectedNeighborhoodId: null,
      onSelectNeighborhood: () => {},
      compareNeighborhoodIds: [],
      onToggleCompareNeighborhood: () => {},
      onClearCompareNeighborhoods: () => {},
      comparisonResult: null,
      filterTractsByNeighborhoodId: null,
      onChangeFilterTractsByNeighborhood: () => {},
      studyAreaDemography: null,
      hasStudyArea: false,
      isochroneDemography: null,
      hasIsochrones: false,
      availableProjectNeighborhoodLayers: [],
      onLoadOfficialVitoriaAndBenchmark: () => {},
      onUseProjectNeighborhoodLayer: () => {},
      onImportTractsGeometryFile: () => {},
      onImportTractsTabularFile: () => {},
      onLoadTractsFromUrl: () => {},
      onCancelLoading: () => {},
      onClearDemographyData: () => {},
      onLocateNeighborhood: () => {},
      onSetNeighborhoodAsStudyArea: () => {},
      onViewNeighborhoodTracts: () => {},
      onExportCsv: () => {},
      onExportJson: () => {},
    }),
  );

  assert.ok(screen.getByText(/0,0234%/));
});

