import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import {JSDOM} from 'jsdom';
import {renderToStaticMarkup} from 'react-dom/server';
import {
  createInitialNormativeParameterTable,
  createInitialSimulationParameterTable,
  DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG,
} from '../../constants/urbanParameters';
import {UrbanCapacityPanel} from '../UrbanCapacityPanel';
import {RightPanel} from '../RightPanel';
import {
  DEFAULT_SOURCE_PRIORITIES,
  DEFAULT_LAYER_STYLE,
} from '../../constants/basemaps';
import {
  createInitialAnnex15SetbackTable,
  createInitialNormativeRulesMatrix,
  PHASE_923_PDF_PENDING_DIVERGENCES,
} from '../../constants/normativeBase';
import {
  auditAnnex15SetbackTable,
  compareAnnex15Tables,
  parseAnnex15JsonText,
} from '../../utils/annex15SetbackEngine';
import {
  auditNormativeRulesMatrix,
  buildLotReacPreparation,
  buildPreliminaryVolumetryEnvelope,
  compareNormativeMatrices,
  evaluateLotNormativeRules,
  parseNormativeMatrixJsonText,
} from '../../utils/normativeRuleEngine';
import {
  consolidateAnnex9IndicesWithMatrix,
  parseAnnex9Table01JsonText,
  parseAnnex9Table02JsonText,
} from '../../utils/annex9IndicesEngine';
import {
  auditTranscriptionToMatrixLinks,
  buildCalculationParameterCoverageReport,
  prepareLotPreliminarySimulation,
} from '../../utils/normativeLotPreparation';
import {
  ENVELOPE_DISCLAIMER,
  computeBuildableEnvelope3D,
  createDefaultEnvelopeParams,
  createEnvelopeScenario,
} from '../../utils/buildableEnvelope3D';
import type {UrbanCapacityAnalysisResult} from '../../types/geoarch';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
(globalThis as Record<string, unknown>).window = dom.window;
(globalThis as Record<string, unknown>).document = dom.window.document;

const mockResult: UrbanCapacityAnalysisResult = {
  lots: [
    {
      lotId: 'LOT-1',
      objectId: 1,
      cadastralCode: '04.02.045.0066',
      officialAreaM2: 300,
      geometricAreaM2: 300,
      effectiveAreaM2: 300,
      areaDivergencePct: 0,
      neighborhoodId: '1',
      neighborhoodName: 'Centro',
      crossesNeighborhoodBoundary: false,
      blockId: '10',
      blockCode: '045',
      zonePortions: [
        {
          zoneCode: 'ZOC 1',
          zoneName: 'Zona 1',
          intersectionAreaM2: 180,
          percentOfLot: 60,
          caBasico: 1.0,
          caMaximo: 2.0,
          potentialBasicM2: 180,
          potentialMaxM2: 360,
          sourceLaw: 'Simulação',
          validationStatus: 'simulation-hypothetical',
        },
        {
          zoneCode: 'ZOR 2',
          zoneName: 'Zona 2',
          intersectionAreaM2: 120,
          percentOfLot: 40,
          caBasico: 1.5,
          caMaximo: 3.0,
          potentialBasicM2: 180,
          potentialMaxM2: 360,
          sourceLaw: 'Simulação',
          validationStatus: 'simulation-hypothetical',
        },
      ],
      zoneCodesSummary: 'ZOC 1 (60%) / ZOR 2 (40%)',
      hasMultipleZones: true,
      hasZoneOverlap: false,
      zoneOverlapAreaM2: 0,
      uncoveredAreaM2: 0,
      uncoveredPct: 0,
      hasInvalidGeometry: false,
      weightedCaBasic: 1.2,
      weightedCaMax: 2.4,
      potentialBasicM2: 360,
      potentialMaxM2: 720,
      buildingSourceUsed: 'pmv-public',
      buildingCountMatched: 1,
      buildingFootprintAreaM2: 100,
      totalBuiltAreaM2: null,
      computableBuiltAreaM2: null,
      computableAreaSourceNote: 'Indisponível na fonte pública',
      potentialRemainingM2: null,
      utilizationPct: null,
      parameterMode: 'simulation',
      status: 'not-calculable',
      sourceLawSummary: 'Simulação hipotética',
      hasMissingParams: false,
      hasSpecialRestrictions: false,
      warnings: ['Sem área construída computável.'],
      geometry: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.31, -20.31],
              [-40.309, -20.31],
              [-40.309, -20.309],
              [-40.31, -20.309],
              [-40.31, -20.31],
            ],
          ],
        },
      },
      bbox: [-40.31, -20.31, -40.309, -20.309],
    },
  ],
  blocks: [],
  neighborhoods: [],
  audit: {
    computedAt: '2026-01-01T00:00:00.000Z',
    parameterMode: 'simulation',
    parameterTableLabel: 'Simulação',
    parameterTableVersion: 'sim-1',
    buildingSourceActive: 'pmv-public',
    buildingSourceLabel: 'Dados Abertos PMV',
    buildingDataRestricted: false,
    totalLotsAnalyzed: 1,
    validCalculationLotsCount: 1,
    missingParamsLotsCount: 0,
    multiZoneLotsCount: 1,
    lotsCrossingNeighborhoodCount: 0,
    lotsWithUncoveredZoningCount: 0,
    lotsWithOverlappingZonesCount: 0,
    invalidLotGeometriesCount: 0,
    invalidZoneGeometriesCount: 0,
    lotsWithAreaDivergenceCount: 0,
    residualSliversExcludedCount: 0,
    lotsWithComputableAreaCount: 0,
    lotsWithNegativeRemainingCount: 0,
    multiLotBuildingsCount: 0,
    sourceConflictsCount: 0,
    overlaps: [],
    multiLotBuildings: [],
    sourceConflicts: [],
    warnings: [],
  },
  totals: {
    lotCount: 1,
    totalLandAreaM2: 300,
    areaByZoneM2: {'ZOC 1': 180, 'ZOR 2': 120},
    potentialBasicM2: 360,
    potentialMaxM2: 720,
    computableBuiltAreaM2: null,
    potentialRemainingM2: null,
    weightedCaMax: 2.4,
  },
};

test('UrbanCapacityPanel exibe sub-abas A–F, badge Normativo e aviso de 28 zonas pendentes', () => {
  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'lots',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 2, publicBuildings: 1},
      scopeLabel: 'Área de Estudo ativa',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: 'LOT-1',
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /Potencial Construtivo/);
  assert.match(html, /A\. Lotes/);
  assert.match(html, /B\. Quadras/);
  assert.match(html, /C\. Bairros/);
  assert.match(html, /D\. Área/);
  assert.match(html, /E\. Cenários/);
  assert.match(html, /F\. Parâm\.\/Aud\./);
  assert.match(html, /28\/28 zonas/);
  assert.match(html, /04\.02\.045\.0066/);
  assert.match(html, /Porções por zona/);
});

test('UrbanCapacityPanel aba F exibe Fontes de Edificações A, B e C e auditoria', () => {
  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'params-audit',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 2, publicBuildings: 1},
      scopeLabel: 'Área de Estudo ativa',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'simulation',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: null,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /Fontes de Edificações/);
  assert.match(html, /Fonte A — Dados Abertos PMV/);
  assert.match(html, /Fonte B — Arquivo institucional \(BDGIS\)/);
  assert.match(html, /Fonte C — BDGIS Institucional \(SQL Server\)/);
  assert.match(html, /Aguardando configuração institucional/);
  assert.match(html, /Conectar usando Windows/);
  assert.doesNotMatch(html, /type="password"/i);
  assert.match(html, /SIMULAÇÃO HIPOTÉTICA/);
  assert.match(html, /JSON Auditoria/);
  assert.match(html, /Matriz Normativa Condicional/);
  assert.match(html, /Decreto nº 27\.034\/2026/);
  assert.match(html, /annex15-setbacks-section/);
  assert.match(html, /Anexo 15 — Afastamentos por Altura/);
});

test('UrbanCapacityPanel exibe Área de Revisão antes de ativar nova matriz normativa', () => {
  const baseMatrix = createInitialNormativeRulesMatrix();
  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'params-audit',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 2, publicBuildings: 1},
      scopeLabel: 'Área de Estudo ativa',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: null,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      normativeMatrix: baseMatrix,
      matrixAuditReport: auditNormativeRulesMatrix(baseMatrix),
      pendingMatrixReview: {
        sourceFileName: 'revisao_teste.json',
        importedAt: '2026-12-23T00:00:00.000Z',
        matrix: baseMatrix,
        audit: auditNormativeRulesMatrix(baseMatrix),
        comparisonWithActive: compareNormativeMatrices(baseMatrix, baseMatrix),
        hasLegacySimplifiedEntries: true,
      },
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /normative-pending-review/);
  assert.match(html, /Ativar no Modo Normativo/);
  assert.match(html, /registros simplificados legados/i);
});

test('UrbanCapacityPanel exibe Área de Revisão do Anexo 15 antes de ativar nova tabela', () => {
  const baseAnnex15 = createInitialAnnex15SetbackTable();
  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'params-audit',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 2, publicBuildings: 1},
      scopeLabel: 'Área de Estudo ativa',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: null,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      annex15Table: baseAnnex15,
      annex15AuditReport: auditAnnex15SetbackTable(baseAnnex15),
      pendingAnnex15Review: {
        sourceFileName: 'geovix_anexo15_afastamentos_revisao_v01.json',
        importedAt: '2026-12-23T00:00:00.000Z',
        table: baseAnnex15,
        audit: auditAnnex15SetbackTable(baseAnnex15),
        comparisonWithActive: compareAnnex15Tables(baseAnnex15, baseAnnex15),
      },
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /annex15-pending-review/);
  assert.match(html, /Ativar Anexo 15/);
  assert.match(html, /geovix_anexo15_afastamentos_revisao_v01\.json/);
});

test('RightPanel exibe aba POTENCIAL CONSTRUTIVO e card de inspeção do lote com Regras Urbanísticas Aplicadas', () => {
  const baseMatrix = createInitialNormativeRulesMatrix();
  const lotEval = evaluateLotNormativeRules({
    lotId: 'LOT-1',
    lotAreaM2: 300,
    portions: mockResult.lots[0].zonePortions.map((zp) => ({
      zoneCode: zp.zoneCode,
      intersectionAreaM2: zp.intersectionAreaM2,
      percentOfLot: zp.percentOfLot,
    })),
    matrix: baseMatrix,
    mode: 'normative',
    referenceDate: '2026-12-23',
  });
  const enrichedResult: UrbanCapacityAnalysisResult = {
    ...mockResult,
    lots: [
      {
        ...mockResult.lots[0],
        normativeEvaluation: lotEval,
        volumetryPreparation: buildPreliminaryVolumetryEnvelope({
          lotId: 'LOT-1',
          landAreaM2: 300,
          potentialMaxTheoreticalM2: null,
          evaluation: lotEval,
        }),
        reacPreparation: buildLotReacPreparation({
          lotId: 'LOT-1',
          ordinaryPotentialMaxM2: null,
          ordinaryPotentialRemainingM2: null,
        }),
      },
    ],
  };
  const html = renderToStaticMarkup(
    React.createElement(RightPanel, {
      activeTab: 'inspect',
      onChangeTab: () => {},
      selectedLayer: {
        id: 'layer-1',
        name: 'Camada',
        kind: 'vector',
        groupId: 'user',
        visible: true,
        data: {type: 'FeatureCollection', features: []},
        style: {...DEFAULT_LAYER_STYLE},
        defaultStyle: {...DEFAULT_LAYER_STYLE},
        filter: {enabled: false, field: '', operator: '=', value: ''},
        metadata: {
          sourceName: 'PMV',
          serviceType: 'geojson',
          originalCrs: 'EPSG:4326',
          loadedAt: '2026-01-01',
        },
      },
      selectedFeature: {
        layerId: 'geovix-urban-lot',
        layerName: 'Lote — Potencial Construtivo',
        feature: {
          type: 'Feature',
          properties: {_urban_lot_id: 'LOT-1', codigo_lote: '04.02.045.0066'},
          geometry: mockResult.lots[0].geometry.geometry,
        },
        isBasemapFeature: false,
      },
      studyAreaAnalysis: null,
      studyAreaCoverage: null,
      sourcePriorities: {...DEFAULT_SOURCE_PRIORITIES},
      onChangeSourcePriorities: () => {},
      crs: 'EPSG:31984',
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
      accessibilityCriterion: 'centroid',
      onChangeAccessibilityCriterion: () => {},
      accessibilityActiveInterval: 10,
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
      isochroneVizMode: 'overlay',
      onChangeIsochroneVizMode: () => {},
      urbanAnalysisResult: enrichedResult,
      urbanNormativeTable: createInitialNormativeParameterTable(),
      urbanSimulationTable: createInitialSimulationParameterTable(),
      urbanThematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
    }),
  );

  assert.match(html, /POTENCIAL CONSTRUTIVO/);
  assert.match(html, /urban-lot-inspect-card/);
  assert.match(html, /urban-lot-applied-rules/);
  assert.match(html, /Regras Urbanísticas Aplicadas/);
  assert.match(html, /Requer validação normativa/);
  assert.match(html, /urban-lot-volumetry-envelope/);
  assert.match(html, /Destacar porções por zona/);
});

test('Área de Revisão da sub-aba F exibe 3 regras especiais do Anexo 9, 29 faixas do Anexo 15, regra > 90 m e pendência de PDFs', () => {
  const a9Raw = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'public/assets/aistudio/geovix_matriz_normativa_anexo9_revisao_v01_97863189.json',
    ),
    'utf8',
  );
  const a15Raw = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'public/assets/aistudio/geovix_anexo15_afastamentos_revisao_v01_a3d4b117.json',
    ),
    'utf8',
  );
  const baseMatrix = createInitialNormativeRulesMatrix();
  const baseAnnex15 = createInitialAnnex15SetbackTable();
  const reviewMatrix = {
    ...parseNormativeMatrixJsonText(a9Raw, 'geovix_matriz_normativa_anexo9_revisao_v01.json'),
    isActivatedInNormativeMode: false,
    documentaryDivergences: [PHASE_923_PDF_PENDING_DIVERGENCES.anexo9],
  };
  const reviewAnnex15 = {
    ...parseAnnex15JsonText(a15Raw, 'geovix_anexo15_afastamentos_revisao_v01.json'),
    isActivatedInNormativeMode: false,
    divergences: [PHASE_923_PDF_PENDING_DIVERGENCES.anexo15],
  };

  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'params-audit',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 0, blocks: 0, neighborhoods: 0, zoning: 0, publicBuildings: 0},
      scopeLabel: null,
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: false,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: null,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: null,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      normativeMatrix: baseMatrix,
      matrixAuditReport: auditNormativeRulesMatrix(baseMatrix),
      pendingMatrixReview: {
        sourceFileName: 'geovix_matriz_normativa_anexo9_revisao_v01.json',
        importedAt: '2026-12-23T00:00:00.000Z',
        matrix: reviewMatrix,
        audit: auditNormativeRulesMatrix(reviewMatrix),
        comparisonWithActive: compareNormativeMatrices(baseMatrix, reviewMatrix),
        hasLegacySimplifiedEntries: false,
      },
      annex15Table: baseAnnex15,
      annex15AuditReport: auditAnnex15SetbackTable(baseAnnex15),
      pendingAnnex15Review: {
        sourceFileName: 'geovix_anexo15_afastamentos_revisao_v01.json',
        importedAt: '2026-12-23T00:00:00.000Z',
        table: reviewAnnex15,
        audit: auditAnnex15SetbackTable(reviewAnnex15),
        comparisonWithActive: compareAnnex15Tables(baseAnnex15, reviewAnnex15),
      },
      onLoadBundledPhase923Reviews: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /load-bundled-phase923-btn/);
  assert.match(html, /normative-pending-special-rules/);
  assert.match(html, /REV-ZOL2-JUCUTUQUARA-ATE200-SEM-PAULINO-MULLER/);
  assert.match(html, /REV-ZOL1-TEMPLOS/);
  assert.match(html, /REV-ZEIS1-TEMPLOS/);
  assert.match(html, /31\/31 regras sem índices numéricos preenchidos/);
  assert.match(html, /normative-pending-divergences/);
  assert.match(html, /annex15-pending-preview/);
  assert.match(html, /A15-29/);
  assert.match(html, /11\.05/);
  assert.match(html, /12\.25/);
  assert.match(html, /annex15-pending-over90m/);
  assert.match(html, /requires-validation/);
  assert.match(html, /annex15-pending-divergences/);
});

test('Fase 9.2.4 exibe consolidação preliminar T1/T2 na sub-aba F com cobertura, NA, ANEXO 10/11/12, ZOP 4 e ZEIS/ZOL', () => {
  const matrix = parseNormativeMatrixJsonText(
    fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/geovix_matriz_normativa_anexo9_revisao_v01_97863189.json',
      ),
      'utf8',
    ),
    'geovix_matriz_normativa_anexo9_revisao_v01.json',
  );
  const table01 = parseAnnex9Table01JsonText(
    fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/geovix_anexo9_tabela01_transcricao_preliminar_v01_4f9c6f4a.json',
      ),
      'utf8',
    ),
    'geovix_anexo9_tabela01_transcricao_preliminar_v01.json',
  );
  const table02 = parseAnnex9Table02JsonText(
    fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/geovix_anexo9_zeis_zol_transcricao_preliminar_v01_26202167.json',
      ),
      'utf8',
    ),
    'geovix_anexo9_zeis_zol_transcricao_preliminar_v01.json',
  );
  const consolidation = consolidateAnnex9IndicesWithMatrix({matrix, table01, table02});

  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'params-audit',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 0, blocks: 0, neighborhoods: 0, zoning: 0, publicBuildings: 0},
      scopeLabel: null,
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: false,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: null,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: null,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      annex9Consolidation: consolidation,
      onLoadBundledPhase924Annex9: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /annex9-indices-review-section/);
  assert.match(html, /load-bundled-phase924-btn/);
  assert.match(html, /NÃO ATIVADA/);
  assert.match(html, /annex9-coverage-summary/);
  assert.match(html, /annex9-incompatibilities/);
  assert.match(html, /ZOP 4/);
  assert.match(html, /NÃO aplicar 30% universalmente/);
  assert.match(html, /annex9-table01-preview/);
  assert.match(html, /ANEXO 10/);
  assert.match(html, /ANEXO 11/);
  assert.match(html, /ANEXO 12/);
  assert.match(html, /annex9-table02-preview/);
  assert.match(html, /ZEIS 1/);
  assert.match(html, /ZEIS 2/);
  assert.match(html, /ZOL 1/);
  assert.match(html, /ZOL 2/);
  assert.match(html, /annex9-coverage-list/);
  assert.match(html, /23\/28 zonas/);
});

test('Fase 9.2.5 exibe diagnóstico normativo por imóvel na aba A. Lotes e cobertura para cálculo 26×31 na aba F', () => {
  const matrix = parseNormativeMatrixJsonText(
    fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/geovix_matriz_normativa_anexo9_revisao_v01_97863189.json',
      ),
      'utf8',
    ),
    'geovix_matriz_normativa_anexo9_revisao_v01.json',
  );
  const table01 = parseAnnex9Table01JsonText(
    fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/geovix_anexo9_tabela01_transcricao_preliminar_v01_4f9c6f4a.json',
      ),
      'utf8',
    ),
    'geovix_anexo9_tabela01_transcricao_preliminar_v01.json',
  );
  const table02 = parseAnnex9Table02JsonText(
    fs.readFileSync(
      path.resolve(
        process.cwd(),
        'public/assets/aistudio/geovix_anexo9_zeis_zol_transcricao_preliminar_v01_26202167.json',
      ),
      'utf8',
    ),
    'geovix_anexo9_zeis_zol_transcricao_preliminar_v01.json',
  );
  const consolidation = consolidateAnnex9IndicesWithMatrix({matrix, table01, table02});
  const linkAudit = auditTranscriptionToMatrixLinks({matrix, consolidation});
  const coverageReport = buildCalculationParameterCoverageReport(consolidation);
  const lotSim = prepareLotPreliminarySimulation({
    lotId: 'LOT-1',
    cadastralCode: '04.02.045.0066',
    totalLotAreaM2: 300,
    zonePortions: [
      {zoneCode: 'ZOP 1', effectiveAreaM2: 180},
      {zoneCode: 'ZOC 3', effectiveAreaM2: 120},
    ],
    useScenario: 'misto-r4',
    matrix,
    consolidation,
  });

  const baseProps = {
    onChangeSubTab: () => {},
    scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 2, publicBuildings: 0},
    scopeLabel: 'Área teste',
    loading: false,
    progress: null,
    error: null,
    hasStudyArea: true,
    onLoadPmvScope: () => {},
    onCancelLoad: () => {},
    parameterMode: 'normative' as const,
    onChangeParameterMode: () => {},
    normativeTable: createInitialNormativeParameterTable(),
    simulationTable: createInitialSimulationParameterTable(),
    onImportParamsFile: () => {},
    onUpdateSimulationZone: () => {},
    analysisResult: mockResult,
    studyAreaCapacity: null,
    onCalculate: () => {},
    calculating: false,
    selectedLotId: 'LOT-1',
    onLocateLot: () => {},
    highlightedLotZonesId: null,
    onHighlightLotZones: () => {},
    scenarios: [],
    onSaveScenario: () => {},
    onDeleteScenario: () => {},
    thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
    onUpdateThematicConfig: () => {},
    classification: null,
    publicBuildingSource: null,
    institutionalBuildingSource: null,
    activeBuildingSourceType: 'pmv-public' as const,
    onSelectActiveBuildingSource: () => {},
    onImportInstitutionalFile: () => {},
    onUpdateBuildingMapping: () => {},
    onRemoveInstitutionalData: () => {},
    enterpriseConfig: {
      serviceUrl: '',
      portalUrl: '',
      authMode: 'institutional-backend-proxy' as const,
    },
    enterpriseValidationMessage: null,
    enterpriseValidationOk: false,
    onUpdateEnterpriseConfig: () => {},
    onValidateEnterpriseConfig: () => {},
    onExportLotsCsv: () => {},
    onExportBlocksCsv: () => {},
    onExportNeighborhoodsCsv: () => {},
    onExportLotZoneCsv: () => {},
    onExportLotsGeoJson: () => {},
    onExportParamsJson: () => {},
    onExportAuditJson: () => {},
  };

  const lotsHtml = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      ...baseProps,
      activeSubTab: 'lots',
      lotUseScenario: 'misto-r4',
      onChangeLotUseScenario: () => {},
      selectedLotPreliminarySim: lotSim,
    }),
  );
  assert.match(lotsHtml, /lot-normative-diagnostic-panel/);
  assert.match(lotsHtml, /Simulação Técnica/);
  assert.match(lotsHtml, /Normativo: Não validado/);
  assert.match(lotsHtml, /lot-use-scenario-select/);
  assert.match(lotsHtml, /lot-sim-calc-status/);
  assert.match(lotsHtml, /Bloqueado \(sem área comput\. validada\)/);
  assert.match(lotsHtml, /lot-normative-traceability/);
  assert.match(lotsHtml, /não se presume prevalência do maior CA/i);

  const paramsHtml = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      ...baseProps,
      activeSubTab: 'params-audit',
      matrixLinkAudit: linkAudit,
      calcCoverageReport: coverageReport,
    }),
  );
  assert.match(paramsHtml, /normative-calc-coverage-report/);
  assert.match(paramsHtml, /26\/26/);
  assert.match(paramsHtml, /31 regras/);
  assert.match(paramsHtml, /Precedências não resolvidas/);
  assert.match(paramsHtml, /Lacunas identificadas/);
});

test('Fase 9.2.6: sub-aba E. Cenários exibe Envelope Edificável 3D, selo obrigatório e distinção m² vs m³', () => {
  const lot = mockResult.lots[0];
  const envParams = createDefaultEnvelopeParams({lot});
  envParams.frontMode = 'manual-edge';
  envParams.frontEdgeIndices = [0];
  envParams.buildingHeightM = {
    value: 15,
    provenance: 'manual-hypothetical',
    sourceRef: null,
  };
  envParams.caMax = {
    value: 2.0,
    provenance: 'documented',
    sourceRef: 'Anexo 9 (preliminar)',
  };
  const envResult = computeBuildableEnvelope3D({lot, params: envParams});
  const envScenario = createEnvelopeScenario('Base 15 m', envParams, envResult);

  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'scenarios',
      onChangeSubTab: () => {},
      scopeLoadedCount: {
        lots: 1,
        blocks: 1,
        neighborhoods: 1,
        zoning: 2,
        publicBuildings: 1,
      },
      scopeLabel: 'Área de Estudo',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'simulation',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: lot.lotId,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG,
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
        layerId: 0,
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      envelopeSelectedLot: lot,
      envelopeParams: envParams,
      onUpdateEnvelopeParams: () => {},
      envelopeResult: envResult,
      envelopeVisible: true,
      onToggleEnvelopeVisible: () => {},
      pickingEnvelopeFrontEdge: false,
      onTogglePickingEnvelopeFrontEdge: () => {},
      onToggleEnvelopeFrontEdgeIndex: () => {},
      onFocusEnvelopeCameraPreset: () => {},
      envelopeScenarios: [envScenario],
      onSaveEnvelopeScenario: () => {},
      onDeleteEnvelopeScenario: () => {},
      onExportEnvelopeJson: () => {},
      onExportEnvelopeCsv: () => {},
      onExportEnvelopeGlb: () => {},
      onExportEnvelopePng: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /envelope-3d-section/);
  assert.match(html, new RegExp(ENVELOPE_DISCLAIMER));
  assert.match(html, /Documentado\*/);
  assert.match(html, /Hipotético/);
  assert.match(html, /envelope-indicators-panel/);
  assert.match(html, /Volume geométrico \(m³\)/);
  assert.match(html, /Área computável hipotética \(m²\)/);
  assert.match(html, /envelope-limiting-constraint/);
  assert.match(html, /GLB 3D/);
  assert.match(html, /PNG Mapa/);
  assert.match(html, /Base 15 m/);
});

test('Fase 9.2.7: BuildableEnvelope3DSection exibe MDT do lote, aviso de terreno inclinado e 4 altitudes distintas', () => {
  const lot = mockResult.lots[0];
  const envParams = {
    ...createDefaultEnvelopeParams(),
    groundElevationM: 12.5,
    buildingHeightM: {
      value: 20,
      provenance: 'manual-hypothetical' as const,
      sourceRef: null,
    },
  };
  const envResult = computeBuildableEnvelope3D({lot, params: envParams});
  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'scenarios',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 1, publicBuildings: 0},
      scopeLabel: 'Área de teste',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'simulation',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: lot.lotId,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG,
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
        layerId: 0,
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      envelopeSelectedLot: lot,
      envelopeParams: envParams,
      onUpdateEnvelopeParams: () => {},
      envelopeResult: envResult,
      envelopeVisible: true,
      onToggleEnvelopeVisible: () => {},
      pickingEnvelopeFrontEdge: false,
      onTogglePickingEnvelopeFrontEdge: () => {},
      onToggleEnvelopeFrontEdgeIndex: () => {},
      onFocusEnvelopeCameraPreset: () => {},
      envelopeScenarios: [],
      onSaveEnvelopeScenario: () => {},
      onDeleteEnvelopeScenario: () => {},
      onExportEnvelopeJson: () => {},
      onExportEnvelopeCsv: () => {},
      onExportEnvelopeGlb: () => {},
      onExportEnvelopePng: () => {},
      lotMdtStats: {
        sourceLayerId: 'mdt-1',
        sourceName: 'mdt_vitoria_pmv.tif',
        sourceEpsg: 'EPSG:31984',
        verticalDatum: 'Não declarado no GeoTIFF',
        covered: true,
        partialCoverage: false,
        coveragePct: 100,
        sampleCount: 49,
        noDataSampleCount: 0,
        minElevationM: 10.2,
        maxElevationM: 15.8,
        meanElevationM: 12.5,
        amplitudeM: 5.6,
        estimatedSlopePct: 14.2,
        estimatedSlopeDeg: 8.1,
        isSlopedTerrain: true,
        spatialResolutionM: 1.0,
        accuracyNote: 'Resolução espacial NÃO equivale à acurácia altimétrica.',
        profileSamples: [
          {distanceM: 0, elevationM: 10.2, lng: -40.31, lat: -20.31},
          {distanceM: 30, elevationM: 15.8, lng: -40.3103, lat: -20.31},
        ],
        warnings: [],
      },
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /envelope-mdt-terrain-panel/);
  assert.match(html, /envelope-sloped-terrain-warning/);
  assert.match(html, /1\. Altitude do MDT no lote/);
  assert.match(html, /2\. Cota de implantação simulada/);
  assert.match(html, /3\. Altura relativa da edificação/);
  assert.match(html, /4\. Altitude absoluta do topo/);
  assert.match(html, /32,50 m/);
  assert.match(html, /NÃO equivale à acurácia altimétrica/);
});

test('Fase 9.2.7.2: BuildableEnvelope3DSection exibe estatísticas nativas 1 m, Horn 3×3, multizona e perfil topográfico nativo', () => {
  const lot = mockResult.lots[0];
  const envParams = {...createDefaultEnvelopeParams({lot}), groundElevationM: 12.0};
  const html = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'scenarios',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 1, publicBuildings: 0},
      scopeLabel: 'Área de teste',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: mockResult,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: lot.lotId,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
        layerId: 0,
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      envelopeSelectedLot: lot,
      envelopeParams: envParams,
      onUpdateEnvelopeParams: () => {},
      nativeZonalStats: {
        lotId: lot.lotId,
        sourceLayerId: 'mdt-pmv',
        sourceName: 'SQL_mnt_clip.tif',
        sourceEpsg: 'EPSG:31984',
        verticalDatum: 'Não informado no GeoTIFF (não presumido como EGM96)',
        verticalDatumDeclared: false,
        analysisMode: 'native-geotiff',
        isNativeResolution: true,
        nativeResolutionM: 1,
        analysisResolutionM: 1,
        inclusionCriterion: 'pixel-center',
        lotAreaM2: 300,
        sampledAreaM2: 298,
        outsideRasterAreaM2: 0,
        coveragePct: 99.3,
        outsideRasterPct: 0,
        covered: true,
        partialCoverage: false,
        totalLotCenterPixels: 300,
        validPixelCount: 298,
        noDataPixelCount: 2,
        overlapPixelCount: 4,
        minElevationM: 10.0,
        maxElevationM: 14.5,
        meanElevationM: 12.2,
        amplitudeM: 4.5,
        stdDevM: 1.32,
        slopeMethod: 'horn-3x3',
        slopeValidCellCount: 280,
        slopeSkippedBoundaryCount: 18,
        slopeMinPct: 8.5,
        slopeMeanPct: 12.4,
        slopeMaxPct: 18.1,
        slopeMinDeg: 4.9,
        slopeMeanDeg: 7.1,
        slopeMaxDeg: 10.3,
        slopeClasses: [
          {id: 'plano', label: 'Plano (0–3%)', minPct: 0, maxPct: 3, pixelCount: 0, percent: 0, areaM2: 0},
          {id: 'suave', label: 'Suave ond. (3–8%)', minPct: 3, maxPct: 8, pixelCount: 0, percent: 0, areaM2: 0},
          {id: 'ondulado', label: 'Ondulado (8–20%)', minPct: 8, maxPct: 20, pixelCount: 280, percent: 100, areaM2: 280},
          {id: 'forte', label: 'Forte ond. (20–45%)', minPct: 20, maxPct: 45, pixelCount: 0, percent: 0, areaM2: 0},
          {id: 'montanhoso', label: 'Montanhoso (45–75%)', minPct: 45, maxPct: 75, pixelCount: 0, percent: 0, areaM2: 0},
          {id: 'escarpado', label: 'Escarpado (>75%)', minPct: 75, maxPct: null, pixelCount: 0, percent: 0, areaM2: 0},
        ],
        isSlopedTerrain: true,
        zonePortionStats: [
          {
            zoneCode: 'ZOC 1',
            zoneName: 'ZOC 1',
            geometricAreaM2: 180,
            validPixelCount: 178,
            noDataPixelCount: 2,
            sampledAreaM2: 178,
            minElevationM: 10,
            maxElevationM: 12.8,
            meanElevationM: 11.4,
            stdDevM: 0.9,
            slopeMeanPct: 11.8,
            slopeMaxPct: 15.2,
          },
          {
            zoneCode: 'ZUR 2',
            zoneName: 'ZUR 2',
            geometricAreaM2: 120,
            validPixelCount: 120,
            noDataPixelCount: 0,
            sampledAreaM2: 120,
            minElevationM: 12.6,
            maxElevationM: 14.5,
            meanElevationM: 13.4,
            stdDevM: 0.6,
            slopeMeanPct: 13.2,
            slopeMaxPct: 18.1,
          },
        ],
        geometryIssues: [],
        accuracyNote: 'Critério: centro da célula. Resolução espacial de 1,00 m NÃO equivale à acurácia altimétrica.',
        warnings: ['2 pixel(is) NoData descartados das estatísticas.'],
        computedAt: '2026-12-24T10:00:00.000Z',
      },
      nativeTransectProfile: {
        id: 't-1',
        label: 'Transecto teste',
        sourceName: 'SQL_mnt_clip.tif',
        sourceEpsg: 'EPSG:31984',
        verticalDatum: 'Não informado',
        analysisMode: 'native-geotiff',
        resolutionM: 1,
        spacingM: 1,
        totalHorizontalDistM: 20,
        totalDist3dM: null,
        validCount: 18,
        noDataCount: 2,
        outsideCount: 0,
        gapInterpolationEnabled: false,
        points: [
          {index: 0, horizontalDistM: 0, dist3dM: 0, lng: -40.31, lat: -20.31, xUtm: 364000, yUtm: 7755000, elevationM: 10, isInterpolated: false, status: 'valid'},
          {index: 1, horizontalDistM: 10, dist3dM: null, lng: -40.3101, lat: -20.31, xUtm: 364010, yUtm: 7755000, elevationM: null, isInterpolated: false, status: 'nodata'},
          {index: 2, horizontalDistM: 20, dist3dM: null, lng: -40.3102, lat: -20.31, xUtm: 364020, yUtm: 7755000, elevationM: 14, isInterpolated: false, status: 'valid'},
        ],
        warnings: [],
        computedAt: '2026-12-24T10:00:00.000Z',
      },
      onGenerateLotTransect: () => {},
      onExportTransectCsv: () => {},
      onExportTransectGeoJson: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(html, /Nativo 1,0 m/);
  assert.match(html, /envelope-native-stddev/);
  assert.match(html, /1,32/);
  assert.match(html, /envelope-horn-slope-panel/);
  assert.match(html, /Horn 3×3/);
  assert.match(html, /Ondulado \(8–20%\)/);
  assert.match(html, /envelope-multizone-mdt-table/);
  assert.match(html, /4 px sobrep\./);
  assert.match(html, /envelope-native-transect-svg/);
  assert.match(html, /Incompleta \(lacuna\)/);
  assert.match(html, /Critério: centro da célula/);
});

test('Lote SEM PARÂM. (03.03.018.0143, ZOP 4, 9.938,2 m²) exibe botões independentes em A. Lotes e avisos claros em E. Cenários', () => {
  const baseLot = mockResult.lots[0];
  const zop4Lot = {
    ...baseLot,
    lotId: 'LOT-ZOP4-0143',
    cadastralCode: '03.03.018.0143',
    effectiveAreaM2: 9938.2,
    geometricAreaM2: 9938.2,
    zoneCodesSummary: 'ZOP 4',
    hasMultipleZones: false,
    status: 'missing-params' as const,
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    potentialRemainingM2: null,
    zonePortions: [
      {
        zoneCode: 'ZOP 4',
        zoneName: 'Zona de Ocupação Preferencial 4',
        intersectionAreaM2: 9938.2,
        percentOfLot: 100,
        caBasico: null,
        caMaximo: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceLaw: 'Lei 9.271/2018 (pendente)',
        validationStatus: 'pending-official-params' as const,
        geometry: baseLot.geometry,
      },
    ],
  };

  const zop4Result = {
    ...mockResult,
    lots: [zop4Lot],
  };

  const lotsHtml = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'lots',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 1, publicBuildings: 0},
      scopeLabel: 'Área de Estudo Independente',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: zop4Result,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: zop4Lot.lotId,
      onLocateLot: () => {},
      onAnalyzeLotTerrain: () => {},
      onSimulateLotEnvelope: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
        layerId: 0,
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(lotsHtml, /03\.03\.018\.0143/);
  assert.match(lotsHtml, /Sem parâm\./);
  assert.match(lotsHtml, /Analisar terreno deste lote/);
  assert.match(lotsHtml, /Simular envelope 3D deste lote/);
  assert.match(lotsHtml, /lot-analyze-terrain-btn-LOT-ZOP4-0143/);
  assert.match(lotsHtml, /lot-simulate-envelope-btn-LOT-ZOP4-0143/);
  assert.doesNotMatch(lotsHtml, /lot-analyze-terrain-btn-LOT-ZOP4-0143[^>]*disabled/);
  assert.doesNotMatch(lotsHtml, /lot-simulate-envelope-btn-LOT-ZOP4-0143[^>]*disabled/);

  const scenariosHtml = renderToStaticMarkup(
    React.createElement(UrbanCapacityPanel, {
      activeSubTab: 'scenarios',
      onChangeSubTab: () => {},
      scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 1, publicBuildings: 0},
      scopeLabel: 'Área de Estudo Independente',
      loading: false,
      progress: null,
      error: null,
      hasStudyArea: true,
      onLoadPmvScope: () => {},
      onCancelLoad: () => {},
      parameterMode: 'normative',
      onChangeParameterMode: () => {},
      normativeTable: createInitialNormativeParameterTable(),
      simulationTable: createInitialSimulationParameterTable(),
      onImportParamsFile: () => {},
      onUpdateSimulationZone: () => {},
      analysisResult: zop4Result,
      studyAreaCapacity: null,
      onCalculate: () => {},
      calculating: false,
      selectedLotId: zop4Lot.lotId,
      onLocateLot: () => {},
      highlightedLotZonesId: null,
      onHighlightLotZones: () => {},
      scenarios: [],
      onSaveScenario: () => {},
      onDeleteScenario: () => {},
      thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
      onUpdateThematicConfig: () => {},
      classification: null,
      publicBuildingSource: null,
      institutionalBuildingSource: null,
      activeBuildingSourceType: 'pmv-public',
      onSelectActiveBuildingSource: () => {},
      onImportInstitutionalFile: () => {},
      onUpdateBuildingMapping: () => {},
      onRemoveInstitutionalData: () => {},
      enterpriseConfig: {
        serviceUrl: '',
        portalUrl: '',
        authMode: 'institutional-backend-proxy',
        layerId: 0,
      },
      enterpriseValidationMessage: null,
      enterpriseValidationOk: false,
      onUpdateEnterpriseConfig: () => {},
      onValidateEnterpriseConfig: () => {},
      envelopeSelectedLot: zop4Lot,
      envelopeParams: createDefaultEnvelopeParams({lot: zop4Lot}),
      onUpdateEnvelopeParams: () => {},
      onExportLotsCsv: () => {},
      onExportBlocksCsv: () => {},
      onExportNeighborhoodsCsv: () => {},
      onExportLotZoneCsv: () => {},
      onExportLotsGeoJson: () => {},
      onExportParamsJson: () => {},
      onExportAuditJson: () => {},
    }),
  );

  assert.match(scenariosHtml, /envelope-lot-missing-params-badge/);
  assert.match(scenariosHtml, /envelope-no-mdt-notice/);
  assert.match(scenariosHtml, /envelope-missing-params-manual-notice/);
  assert.match(scenariosHtml, /envelope-disclaimer-badge/);
});

test('Auditoria UI Envelope 3D (03.03.018.0143): painéis bruto/ajustado, não-unicidade, TP, CA ausente e alertas de cota MDT (abaixo/acima/corte-aterro)', () => {
  const baseLot = mockResult.lots[0];
  const zop4Lot = {
    ...baseLot,
    lotId: 'LOT-ZOP4-0143',
    cadastralCode: '03.03.018.0143',
    effectiveAreaM2: 9938.2,
    geometricAreaM2: 9938.2,
    zoneCodesSummary: 'ZOP 4',
    hasMultipleZones: false,
    status: 'missing-params' as const,
    weightedCaBasic: null,
    weightedCaMax: null,
    potentialBasicM2: null,
    potentialMaxM2: null,
    potentialRemainingM2: null,
    zonePortions: [
      {
        zoneCode: 'ZOP 4',
        zoneName: 'Zona de Ocupação Preferencial 4',
        intersectionAreaM2: 9938.2,
        percentOfLot: 100,
        caBasico: null,
        caMaximo: null,
        potentialBasicM2: null,
        potentialMaxM2: null,
        sourceLaw: 'Lei 9.271/2018 (pendente)',
        validationStatus: 'pending-official-params' as const,
        geometry: baseLot.geometry,
      },
    ],
  };

  const nativeStats = {
    lotId: zop4Lot.lotId,
    sourceLayerId: 'mdt-pmv',
    sourceName: 'SQL_mnt_clip.tif',
    sourceEpsg: 'EPSG:31984',
    verticalDatum: 'Não informado no GeoTIFF (não presumido como EGM96)',
    verticalDatumDeclared: false,
    analysisMode: 'native-geotiff' as const,
    isNativeResolution: true,
    nativeResolutionM: 1,
    analysisResolutionM: 1,
    inclusionCriterion: 'pixel-center' as const,
    lotAreaM2: 9938.2,
    sampledAreaM2: 9919,
    outsideRasterAreaM2: 0,
    coveragePct: 99.8,
    outsideRasterPct: 0,
    covered: true,
    partialCoverage: false,
    totalLotCenterPixels: 9938,
    validPixelCount: 9919,
    noDataPixelCount: 19,
    overlapPixelCount: 0,
    minElevationM: 1.59,
    meanElevationM: 2.84,
    maxElevationM: 4.78,
    amplitudeM: 3.19,
    stdDevM: 0.72,
    slopeMethod: 'horn-3x3' as const,
    slopeValidCellCount: 9800,
    slopeSkippedBoundaryCount: 119,
    slopeMinPct: 0.2,
    slopeMeanPct: 5.3,
    slopeMaxPct: 68.8,
    slopeMinDeg: 0.1,
    slopeMeanDeg: 3.0,
    slopeMaxDeg: 34.5,
    slopeClasses: [],
    isSlopedTerrain: true,
    zonePortionStats: [],
    geometryIssues: [],
    accuracyNote: 'Critério: centro da célula.',
    warnings: [],
    computedAt: '2026-12-25T00:00:00.000Z',
  };

  const buildResult = (groundElevationM: number) => {
    const params = {
      ...createDefaultEnvelopeParams({lot: zop4Lot}),
      groundElevationM,
      frontMode: 'assumed-hypothesis' as const,
      frontEdgeIndices: [0],
      buildingHeightM: {value: 15, provenance: 'manual-hypothetical' as const, sourceRef: null},
      estimatedFloors: {value: 5, provenance: 'manual-hypothetical' as const, sourceRef: null},
      avgFloorHeightM: {value: 3, provenance: 'manual-hypothetical' as const, sourceRef: null},
      frontalSetbackM: {value: 0.5, provenance: 'manual-hypothetical' as const, sourceRef: null},
      lateralSetbackM: {value: 0.5, provenance: 'manual-hypothetical' as const, sourceRef: null},
      rearSetbackM: {value: 0.5, provenance: 'manual-hypothetical' as const, sourceRef: null},
      occupancyRatePct: {value: 60, provenance: 'manual-hypothetical' as const, sourceRef: null},
      permeabilityRatePct: {value: 10, provenance: 'manual-hypothetical' as const, sourceRef: null},
      caMax: {value: null, provenance: 'unavailable' as const, sourceRef: null},
      applyAnnex15Setbacks: false,
    };
    const result = computeBuildableEnvelope3D({lot: zop4Lot, params});
    return renderToStaticMarkup(
      React.createElement(UrbanCapacityPanel, {
        activeSubTab: 'scenarios',
        onChangeSubTab: () => {},
        scopeLoadedCount: {lots: 1, blocks: 1, neighborhoods: 1, zoning: 1, publicBuildings: 0},
        scopeLabel: 'Área teste',
        loading: false,
        progress: null,
        error: null,
        hasStudyArea: true,
        onLoadPmvScope: () => {},
        onCancelLoad: () => {},
        parameterMode: 'normative',
        onChangeParameterMode: () => {},
        normativeTable: createInitialNormativeParameterTable(),
        simulationTable: createInitialSimulationParameterTable(),
        onImportParamsFile: () => {},
        onUpdateSimulationZone: () => {},
        analysisResult: {...mockResult, lots: [zop4Lot]},
        studyAreaCapacity: null,
        onCalculate: () => {},
        calculating: false,
        selectedLotId: zop4Lot.lotId,
        onLocateLot: () => {},
        highlightedLotZonesId: null,
        onHighlightLotZones: () => {},
        scenarios: [],
        onSaveScenario: () => {},
        onDeleteScenario: () => {},
        thematicConfig: {...DEFAULT_URBAN_CAPACITY_THEMATIC_CONFIG},
        onUpdateThematicConfig: () => {},
        classification: null,
        publicBuildingSource: null,
        institutionalBuildingSource: null,
        activeBuildingSourceType: 'pmv-public',
        onSelectActiveBuildingSource: () => {},
        onImportInstitutionalFile: () => {},
        onUpdateBuildingMapping: () => {},
        onRemoveInstitutionalData: () => {},
        enterpriseConfig: {
          serviceUrl: '',
          portalUrl: '',
          authMode: 'institutional-backend-proxy',
          layerId: 0,
        },
        enterpriseValidationMessage: null,
        enterpriseValidationOk: false,
        onUpdateEnterpriseConfig: () => {},
        onValidateEnterpriseConfig: () => {},
        envelopeSelectedLot: zop4Lot,
        envelopeParams: params,
        envelopeResult: result,
        onUpdateEnvelopeParams: () => {},
        nativeZonalStats: nativeStats,
        onExportLotsCsv: () => {},
        onExportBlocksCsv: () => {},
        onExportNeighborhoodsCsv: () => {},
        onExportLotZoneCsv: () => {},
        onExportLotsGeoJson: () => {},
        onExportParamsJson: () => {},
        onExportAuditJson: () => {},
      }),
    );
  };

  // Abaixo da cota mínima (0,00 m < 1,59 m)
  const htmlBelow = buildResult(0);
  assert.match(htmlBelow, /envelope-geometry-mode-toggle/);
  assert.match(htmlBelow, /envelope-raw-panel/);
  assert.match(htmlBelow, /envelope-adjusted-panel/);
  assert.match(htmlBelow, /envelope-non-uniqueness-warning/);
  assert.match(htmlBelow, /envelope-permeability-panel/);
  assert.match(htmlBelow, /Área livre ≠ área permeável garantida/);
  assert.match(htmlBelow, /envelope-computable-panel/);
  assert.match(htmlBelow, /Não validada \(CA ausente\)/);
  assert.match(htmlBelow, /envelope-implant-below-mdt-warning/);

  // Acima da cota máxima (6,00 m > 4,78 m)
  const htmlAbove = buildResult(6);
  assert.match(htmlAbove, /envelope-implant-above-mdt-warning/);

  // Intermediária cruzando a superfície do terreno (2,84 m entre 1,59 e 4,78 m)
  const htmlMixed = buildResult(2.84);
  assert.match(htmlMixed, /envelope-implant-mixed-mdt-warning/);
});




