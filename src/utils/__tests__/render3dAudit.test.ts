import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import proj4 from 'proj4';
import {sirgasUtm24SToWgs84, wgs84ToSirgasUtm24S} from '../crs';
import {
  ENVELOPE_ANTI_ZFIGHT_OFFSET_M,
  PLATFORM_SLAB_THICKNESS_M,
  buildDiagnostic3DSnapshot,
  computeEnvelopeExtrusionVisualMapping,
  computePlatformSlabVisualElevation,
  resolveEffectiveTerrainExaggeration,
  resolveEnvelopeVerticalBase,
} from '../render3dAudit';
import {Diagnostics3DPanel} from '../../components/Diagnostics3DPanel';
import type {
  BuildableEnvelopeResult,
  DemSourceConfig,
  LocalMdtLayerConfig,
  PlatformCutFillResult,
  Terrain3DSettings,
} from '../../types/geoarch';

const BASE_TERRAIN_SETTINGS: Terrain3DSettings = {
  enabled: true,
  exaggeration: 1.0,
  hillshadeEnabled: false,
  hillshadeExaggeration: 0.7,
  priorityMode: 'municipal-first',
  activeOpenSourceId: 'aws-terrarium',
  municipalMdtAvailable: false,
  municipalMdtUrl: '',
  municipalMdtEncoding: 'terrarium',
  customDemUrl: '',
  customDemEncoding: 'terrarium',
  explodedTerrainVisible: false,
  explodedTerrainOffsetY: 0,
  explodedTerrainExaggeration: 1,
};

const LOCAL_MDT_DEM: DemSourceConfig = {
  id: 'local-mdt-pmv-0143',
  name: 'MDT Local Importado — SQL_mnt_clip.tif',
  origin: 'vitoria-mdt-oficial',
  modelKind: 'MDT',
  encoding: 'terrarium',
  tileUrlTemplate: 'geovix-local-mdt-dem://pmv-0143/{z}/{x}/{y}',
  tileSize: 256,
  minZoom: 8,
  maxZoom: 18,
  nominalResolutionMeters: 1,
  verticalDatum: 'Não informado no GeoTIFF (não presumido)',
  attribution: 'GeoTIFF Local (SQL_mnt_clip.tif) · EPSG:31984',
  limitations: 'Processado localmente.',
  enabled: true,
  institutionalFormat: 'xyz-dem',
};

const EXTERNAL_AWS_DEM: DemSourceConfig = {
  id: 'aws-terrarium',
  name: 'Terrain Tiles (AWS Terrarium)',
  origin: 'open-terrarium',
  modelKind: 'DEM',
  encoding: 'terrarium',
  tileUrlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  tileSize: 256,
  minZoom: 0,
  maxZoom: 15,
  nominalResolutionMeters: 30,
  verticalDatum: 'EGM96',
  attribution: 'Mapzen/AWS',
  limitations: '',
  enabled: true,
  institutionalFormat: 'xyz-dem',
};

const LOCAL_MDT_LAYER: LocalMdtLayerConfig = {
  id: 'pmv-0143',
  visible: true,
  opacity: 0.75,
  palette: 'hypsometric',
  useAsTerrain3d: true,
  metadata: {
    id: 'pmv-0143',
    fileName: 'SQL_mnt_clip.tif',
    fileSizeBytes: 781_700_000,
    format: 'GeoTIFF',
    width: 1536,
    height: 1084,
    originalWidth: 17000,
    originalHeight: 12000,
    downsampledForMemory: true,
    bandCount: 1,
    dataType: 'Float32',
    horizontalEpsg: 'EPSG:31984',
    horizontalCrsLabel: 'SIRGAS 2000 / UTM zona 24S (EPSG:31984)',
    horizontalUnit: 'metros',
    verticalUnit: 'metros',
    verticalDatum: 'Não informado no GeoTIFF (não presumido como EGM96)',
    verticalDatumDeclared: false,
    resolutionX: 1,
    resolutionY: 1,
    bboxSource: [360000, 7750000, 377000, 7762000],
    bboxWgs84: [-40.38, -20.36, -40.22, -20.22],
    noDataValue: -9999,
    minElevationM: 0,
    maxElevationM: 310,
    validPixelCount: 1_650_000,
    noDataPixelCount: 15_024,
    importedAt: '2026-12-30T00:00:00.000Z',
    persistedInIndexedDb: true,
    warnings: [],
  },
};

function makeFakeEnvelope(heightM = 15, groundM = 0, mode: 'adjusted-to-tp' | 'raw-setbacks' = 'adjusted-to-tp'): BuildableEnvelopeResult {
  return {
    activeGeometryMode: mode,
    mapGeoJson: {
      envelopes: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [[[-40.31, -20.31], [-40.30, -20.31], [-40.30, -20.30], [-40.31, -20.30], [-40.31, -20.31]]],
            },
            properties: {
              _env_base_height_m: groundM,
              _env_height_m: groundM + heightM,
            },
          },
        ],
      },
    },
  } as unknown as BuildableEnvelopeResult;
}

function makeFakePlatform(elevM = 12.5): PlatformCutFillResult {
  return {
    platformElevationM: elevM,
    lotId: 'LOT-03030180143',
    cadastralCode: '03.03.018.0143',
  } as unknown as PlatformCutFillResult;
}

test('1. Transformação ida-e-volta EPSG:31984 ↔ EPSG:4326 mantém erro horizontal sub-milimétrico', () => {
  const e0 = 363450.25;
  const n0 = 7753120.75;
  const [lng, lat] = sirgasUtm24SToWgs84(e0, n0);
  const back = wgs84ToSirgasUtm24S(lng, lat);
  assert.ok(Math.abs(back.easting - e0) < 0.005, `erro E=${back.easting - e0}`);
  assert.ok(Math.abs(back.northing - n0) < 0.005, `erro N=${back.northing - n0}`);
  const projCheck = proj4('EPSG:4326', 'EPSG:31984', [lng, lat]) as [number, number];
  assert.ok(Math.hypot(projCheck[0] - e0, projCheck[1] - n0) < 0.005);
});

test('2. Exagero vertical 1×, 2× e 3× é apenas visual: alinha base da plataforma/envelope ao DEM sem distorcer altura do edifício nem valores numéricos', () => {
  for (const exag of [1, 2, 3]) {
    const eff = resolveEffectiveTerrainExaggeration({
      terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: true, exaggeration: exag},
      activeDemSource: LOCAL_MDT_DEM,
      viewMode: '3D',
    });
    assert.equal(eff, exag);

    const slab = computePlatformSlabVisualElevation(12.5, eff);
    assert.equal(slab.numericElevationM, 12.5);
    assert.equal(slab.visualTopM, 12.5 * exag);
    assert.ok(Math.abs(slab.visualBaseM - (12.5 * exag - PLATFORM_SLAB_THICKNESS_M)) < 1e-4);

    const ext = computeEnvelopeExtrusionVisualMapping({
      numericBaseM: 12.5,
      baseSource: 'platform',
      relativeFromM: 0,
      relativeToM: 15,
      effectiveExaggeration: eff,
      onPlatformSlab: true,
    });
    // Valores numéricos NUNCA mudam com o exagero visual
    assert.equal(ext.numericBaseM, 12.5);
    assert.equal(ext.numericRelativeHeightM, 15);
    assert.equal(ext.numericTopM, 27.5);
    // Visual: base acompanha plataforma exagerada + folga anti-z-fighting, altura relativa permanece 1× (15 m!)
    assert.ok(Math.abs(ext.visualBaseM - (12.5 * exag + ENVELOPE_ANTI_ZFIGHT_OFFSET_M)) < 1e-4);
    assert.ok(Math.abs((ext.visualTopM - ext.visualBaseM) - 15) < 1e-4);
  }

  // Em 3D-EXPLODED ou com terreno desligado, exagero efetivo do MapLibre é 1×
  assert.equal(
    resolveEffectiveTerrainExaggeration({
      terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: true, exaggeration: 3},
      activeDemSource: LOCAL_MDT_DEM,
      viewMode: '3D-EXPLODED',
    }),
    1,
  );
  assert.equal(
    resolveEffectiveTerrainExaggeration({
      terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: false, exaggeration: 3},
      activeDemSource: LOCAL_MDT_DEM,
      viewMode: '3D',
    }),
    1,
  );
});

test('3. Resolução da base vertical prioriza plataforma > manual > média MDT visual > zero', () => {
  assert.deepEqual(
    resolveEnvelopeVerticalBase({
      platformElevationM: 14.2,
      envelopeGroundElevationM: 5,
      lotMeanMdtElevationM: 11,
      terrainEnabled: true,
    }),
    {baseM: 14.2, source: 'platform'},
  );
  assert.deepEqual(
    resolveEnvelopeVerticalBase({
      platformElevationM: null,
      envelopeGroundElevationM: 5,
      lotMeanMdtElevationM: 11,
      terrainEnabled: true,
    }),
    {baseM: 5, source: 'manual-ground'},
  );
  assert.deepEqual(
    resolveEnvelopeVerticalBase({
      platformElevationM: null,
      envelopeGroundElevationM: 0,
      lotMeanMdtElevationM: 11.4,
      terrainEnabled: true,
    }),
    {baseM: 11.4, source: 'lot-mdt-mean-visual'},
  );
  assert.deepEqual(
    resolveEnvelopeVerticalBase({
      platformElevationM: null,
      envelopeGroundElevationM: 0,
      lotMeanMdtElevationM: 11.4,
      terrainEnabled: false,
    }),
    {baseM: 0, source: 'zero-default'},
  );
});

test('4. Cota negativa é clampada visualmente em z ≥ 0 com alerta explícito, mantendo valor numérico intacto', () => {
  const slab = computePlatformSlabVisualElevation(-1.5, 2);
  assert.equal(slab.numericElevationM, -1.5);
  assert.equal(slab.clampedNegativeElevation, true);
  assert.equal(slab.visualBaseM, 0);
  assert.equal(slab.visualTopM, 0.05);

  const snap = buildDiagnostic3DSnapshot({
    viewMode: '3D',
    terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: true, exaggeration: 2},
    activeDemSource: LOCAL_MDT_DEM,
    terrainDiagnostics: null,
    preferredLocalMdtLayer: LOCAL_MDT_LAYER,
    hasNativeMdtHandle: true,
    buildableEnvelopeResult: makeFakeEnvelope(15, 0),
    buildableEnvelopeVisible: true,
    envelopeGroundElevationM: 0,
    lotMeanMdtElevationM: 12.4,
    platformCutFillResult: makeFakePlatform(-1.5),
    slopeModelResult: null,
  });
  assert.ok(snap.alerts.some((a) => a.code === 'NEGATIVE_PLATFORM_CLAMPED'));
  assert.equal(snap.platformElevationM, -1.5);
  assert.equal(snap.envelopeTopAltitudeM, 13.5);
});

test('5. Diagnóstico 3D detecta handle nativo ausente (pós-refresh), datum não declarado, NoData visual e mistura de fontes', () => {
  const snapMissing = buildDiagnostic3DSnapshot({
    viewMode: '3D',
    terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: true, exaggeration: 2},
    activeDemSource: LOCAL_MDT_DEM,
    terrainDiagnostics: null,
    preferredLocalMdtLayer: LOCAL_MDT_LAYER,
    hasNativeMdtHandle: false,
    buildableEnvelopeResult: makeFakeEnvelope(15, 0, 'raw-setbacks'),
    buildableEnvelopeVisible: true,
    envelopeGroundElevationM: 0,
    lotMeanMdtElevationM: 12.4,
    platformCutFillResult: makeFakePlatform(12.5),
    slopeModelResult: null,
  });
  assert.equal(snapMissing.nativeHandleStatus, 'missing-reattach');
  assert.ok(snapMissing.alerts.some((a) => a.code === 'NATIVE_HANDLE_MISSING'));
  assert.ok(snapMissing.alerts.some((a) => a.code === 'VERTICAL_DATUM_UNDECLARED'));
  assert.ok(snapMissing.alerts.some((a) => a.code === 'NODATA_VISUAL_FILL'));
  assert.ok(snapMissing.alerts.some((a) => a.code === 'VISUAL_EXAGGERATION_ACTIVE'));
  assert.ok(snapMissing.originalResolutionText?.includes('17.000'));
  assert.ok(snapMissing.visualResolutionText?.includes('1.536'));
  assert.equal(snapMissing.envelopeHeightM, 15);
  assert.equal(snapMissing.envelopeTopAltitudeM, 27.5);

  // Mistura MDT local (plataforma) + AWS Terrarium (terreno 3D)
  const snapMixed = buildDiagnostic3DSnapshot({
    viewMode: '3D',
    terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: true, exaggeration: 1},
    activeDemSource: EXTERNAL_AWS_DEM,
    terrainDiagnostics: null,
    preferredLocalMdtLayer: LOCAL_MDT_LAYER,
    hasNativeMdtHandle: true,
    buildableEnvelopeResult: makeFakeEnvelope(15, 0),
    buildableEnvelopeVisible: true,
    envelopeGroundElevationM: 0,
    lotMeanMdtElevationM: null,
    platformCutFillResult: makeFakePlatform(12.5),
    slopeModelResult: null,
  });
  assert.ok(snapMixed.alerts.some((a) => a.code === 'MIXED_ELEVATION_SOURCES'));
});

test('6. Painel Diagnóstico 3D renderiza fechado por padrão e aberto exibe dados reais ou Indisponível (nunca fictício)', () => {
  const emptySnap = buildDiagnostic3DSnapshot({
    viewMode: '2D',
    terrainSettings: {...BASE_TERRAIN_SETTINGS, enabled: false},
    activeDemSource: null,
    terrainDiagnostics: null,
    preferredLocalMdtLayer: null,
    hasNativeMdtHandle: false,
    buildableEnvelopeResult: null,
    buildableEnvelopeVisible: false,
    envelopeGroundElevationM: 0,
    lotMeanMdtElevationM: null,
    platformCutFillResult: null,
    slopeModelResult: null,
  });

  const closedHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {snapshot: emptySnap, defaultOpen: false}),
  );
  assert.ok(closedHtml.includes('Diagnóstico 3D'));
  assert.equal(closedHtml.includes('diagnostics-3d-body'), false);

  const openHtml = renderToStaticMarkup(
    React.createElement(Diagnostics3DPanel, {snapshot: emptySnap, defaultOpen: true}),
  );
  assert.ok(openHtml.includes('diagnostics-3d-body'));
  assert.ok(openHtml.includes('Indisponível'));
  assert.equal(openHtml.includes('NaN'), false);
});
