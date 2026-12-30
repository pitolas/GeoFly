import assert from 'node:assert/strict';
import test from 'node:test';
import * as turf from '@turf/turf';
import type {Feature, FeatureCollection, MultiPolygon, Polygon} from 'geojson';
import {
  buildIsochroneComparisonCsvContent,
  buildIsochroneComparisonGeoJsonPayload,
} from '../../services/exporters';
import {
  clearValhallaCache,
  compareWalkingSpeeds,
  fetchWalkingIsochrones,
  resetValhallaRateLimitState,
} from '../../services/valhalla';
import {computeLayerStats} from '../geoprocessing';
import {
  analyzeIsochroneReachAreas,
  AREA_NUMERIC_TOLERANCE_M2,
  buildIsochroneSpeedComparison,
  validateAndNormalizePolygon,
} from '../isochroneGeometry';

function makeBoxPoly(
  minLon: number,
  minLat: number,
  maxLon: number,
  maxLat: number,
  properties: Record<string, unknown> = {},
): Feature<Polygon> {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLon, minLat],
          [maxLon, minLat],
          [maxLon, maxLat],
          [minLon, maxLat],
          [minLon, minLat],
        ],
      ],
    },
  };
}

function makeNestedIsochrones(
  centerLon = -40.3128,
  centerLat = -20.3155,
  scale = 1,
): FeatureCollection<Polygon> {
  return {
    type: 'FeatureCollection',
    features: [
      makeBoxPoly(
        centerLon - 0.008 * scale,
        centerLat - 0.008 * scale,
        centerLon + 0.008 * scale,
        centerLat + 0.008 * scale,
        {contour: 15, metric: 'time', costing: 'pedestrian'},
      ),
      makeBoxPoly(
        centerLon - 0.005 * scale,
        centerLat - 0.005 * scale,
        centerLon + 0.005 * scale,
        centerLat + 0.005 * scale,
        {contour: 10, metric: 'time', costing: 'pedestrian'},
      ),
      makeBoxPoly(
        centerLon - 0.0025 * scale,
        centerLat - 0.0025 * scale,
        centerLon + 0.0025 * scale,
        centerLat + 0.0025 * scale,
        {contour: 5, metric: 'time', costing: 'pedestrian'},
      ),
    ],
  };
}

test('1. Auditoria de dupla contagem: computeLayerStats usa união geométrica em isócronas e mantém soma simples em outras camadas', () => {
  const isoFc = makeNestedIsochrones();
  const naiveSumM2 = isoFc.features.reduce((acc, f) => acc + turf.area(f), 0);
  const union15M2 = turf.area(isoFc.features[0]);

  const isoStats = computeLayerStats(isoFc, 'height', 'building:levels', 3.0, undefined, {
    isIsochroneLayer: true,
  });

  assert.equal(isoStats.isIsochroneAnalysis, true);
  assert.equal(isoStats.geometryValid, true);
  assert.ok(isoStats.reachableUnionAreaM2 !== null);
  assert.ok(
    Math.abs((isoStats.reachableUnionAreaM2 ?? 0) - union15M2) < AREA_NUMERIC_TOLERANCE_M2,
    'Área alcançável total deve coincidir com a união geométrica até 15 min, sem somar 5+10+15',
  );
  assert.ok(
    naiveSumM2 > (isoStats.reachableUnionAreaM2 ?? 0) * 1.4,
    'Soma ingênua infla artificialmente a área quando comparada à união geométrica real',
  );

  // Camada regular (ex: Lotes) deve preservar a soma das áreas individuais de cada feição
  const lotesFc: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [
      makeBoxPoly(-40.314, -20.316, -40.313, -20.315, {lote: 1}),
      makeBoxPoly(-40.313, -20.316, -40.312, -20.315, {lote: 2}),
    ],
  };
  const lotesExpectedM2 = turf.area(lotesFc.features[0]) + turf.area(lotesFc.features[1]);
  const lotesStats = computeLayerStats(lotesFc);
  assert.equal(lotesStats.isIsochroneAnalysis, false);
  assert.ok(Math.abs(lotesStats.totalAreaM2 - lotesExpectedM2) < 1.0);
});

test('2 & 3. Áreas cumulativas, faixas exclusivas (0-5, 5-10, 10-15) e união geométrica sem áreas negativas mesmo sem aninhamento estrito e com MultiPolygon', () => {
  // Caso proposital com MultiPolygon e ponta de 5 min ligeiramente fora da banda de 10 min
  const p5: Feature<MultiPolygon> = {
    type: 'Feature',
    properties: {contour: 5, costing: 'pedestrian'},
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-40.314, -20.316],
            [-40.312, -20.316],
            [-40.312, -20.314],
            [-40.314, -20.314],
            [-40.314, -20.316],
          ],
        ],
        [
          [
            [-40.311, -20.316],
            [-40.3105, -20.316],
            [-40.3105, -20.3155],
            [-40.311, -20.3155],
            [-40.311, -20.316],
          ],
        ],
      ],
    },
  };

  const p10 = makeBoxPoly(-40.315, -20.317, -40.3118, -20.3135, {contour: 10, costing: 'pedestrian'});
  const p15 = makeBoxPoly(-40.317, -20.319, -40.310, -20.312, {contour: 15, costing: 'pedestrian'});

  const analysis = analyzeIsochroneReachAreas({
    type: 'FeatureCollection',
    features: [p5, p10, p15],
  });

  assert.equal(analysis.geometryValid, true);
  assert.equal(analysis.validation.hasMultiPolygon, true);
  assert.equal(analysis.bands.length, 3);

  for (const band of analysis.bands) {
    assert.ok(band.cumulativeAreaM2 > 0);
    assert.ok(band.exclusiveAreaM2 >= 0, 'Faixa exclusiva nunca pode ser negativa');
  }

  // Soma das faixas exclusivas (0-5 + 5-10 + 10-15) deve igualar a área territorial total alcançável (união até 15 min)
  const sumExclusiveM2 = analysis.bands.reduce((acc, b) => acc + b.exclusiveAreaM2, 0);
  assert.ok(
    Math.abs(sumExclusiveM2 - analysis.totalReachableAreaM2) < 5.0,
    `Soma exclusiva (${sumExclusiveM2}) deve convergir com a união total (${analysis.totalReachableAreaM2})`,
  );

  // Conferir consistência das conversões m², ha e km²
  assert.ok(Math.abs(analysis.totalReachableAreaHa - analysis.totalReachableAreaM2 / 10_000) < 1e-6);
  assert.ok(
    Math.abs(analysis.totalReachableAreaKm2 - analysis.totalReachableAreaM2 / 1_000_000) < 1e-8,
  );
});

test('4. Validação e reparo geométrico: anel não fechado, orientação invertida, autointerseção e geometria irreparável', () => {
  // Anel não fechado + orientação horária (invertida para exterior RFC 7946)
  const unclosedCw: Feature<Polygon> = {
    type: 'Feature',
    properties: {contour: 5},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.314, -20.316],
          [-40.314, -20.314],
          [-40.312, -20.314],
          [-40.312, -20.316],
        ],
      ],
    },
  };
  const resUnclosed = validateAndNormalizePolygon(unclosedCw);
  assert.equal(resUnclosed.valid, true);
  assert.equal(resUnclosed.repaired, true);
  assert.ok(resUnclosed.areaM2 > 0);

  // Polígono em laço/borboleta (autointerseção detectada via kinks)
  const bowtie: Feature<Polygon> = {
    type: 'Feature',
    properties: {contour: 10},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-40.314, -20.316],
          [-40.312, -20.314],
          [-40.312, -20.316],
          [-40.314, -20.314],
          [-40.314, -20.316],
        ],
      ],
    },
  };
  const resBowtie = validateAndNormalizePolygon(bowtie);
  assert.equal(resBowtie.valid, true);
  assert.equal(resBowtie.hadSelfIntersection, true);
  assert.ok(resBowtie.areaM2 > 0);

  // Geometria irreparável (coordenadas NaN / vértices insuficientes) deve invalidar métricas
  const brokenFc: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {contour: 5, costing: 'pedestrian'},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-40.314, -20.316],
              [Number.NaN, -20.316],
              [-40.312, -20.314],
            ],
          ],
        },
      },
    ],
  };

  const brokenAnalysis = analyzeIsochroneReachAreas(brokenFc);
  assert.equal(brokenAnalysis.geometryValid, false);
  assert.equal(brokenAnalysis.totalReachableAreaM2, 0);

  const brokenStats = computeLayerStats(brokenFc, 'height', 'building:levels', 3.0, undefined, {
    isIsochroneLayer: true,
  });
  assert.equal(brokenStats.geometryValid, false);
  assert.equal(brokenStats.reachableUnionAreaM2, null);
});

test('5, 6 & 7. Comparação entre velocidades (4,8 vs 3,0 km/h): mesma origem, denominador 3,0 km/h e detecção real de áreas não contidas (onlySlow > 0)', async () => {
  clearValhallaCache();
  resetValhallaRateLimitState();

  const origin: [number, number] = [-40.3128, -20.3155];

  // Cenário onde 3,0 km/h se desloca para leste em trecho não coberto por 4,8 km/h (nunca assumir 3,0 ⊆ 4,8)
  const fastFc: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [
      makeBoxPoly(-40.320, -20.320, -40.308, -20.310, {contour: 15, costing: 'pedestrian'}),
      makeBoxPoly(-40.317, -20.318, -40.310, -20.312, {contour: 10, costing: 'pedestrian'}),
      makeBoxPoly(-40.315, -20.317, -40.311, -20.314, {contour: 5, costing: 'pedestrian'}),
    ],
  };

  const slowFc: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [
      // Estende-se até -40.305 (> -40.308 de 4,8 km/h!), gerando área exclusiva de 3,0 km/h > 0
      makeBoxPoly(-40.317, -20.318, -40.305, -20.312, {contour: 15, costing: 'pedestrian'}),
      makeBoxPoly(-40.3155, -20.317, -40.309, -20.313, {contour: 10, costing: 'pedestrian'}),
      makeBoxPoly(-40.3145, -20.3165, -40.3115, -20.3145, {contour: 5, costing: 'pedestrian'}),
    ],
  };

  const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      costing_options?: {pedestrian?: {walking_speed?: number}};
    };
    const speed = body.costing_options?.pedestrian?.walking_speed;
    return new Response(JSON.stringify(speed === 3 ? slowFc : fastFc), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  }) as typeof fetch;

  const cmp = await compareWalkingSpeeds(
    {origin},
    {
      fetchFn: mockFetch,
      minIntervalMs: 0,
      env: {VITE_VALHALLA_ENV: 'development'},
    },
  );

  assert.equal(cmp.bandComparisons.length, 3);
  const b15 = cmp.bandComparisons.find((b) => b.contourMinutes === 15);
  assert.ok(b15);

  // Verificar fórmula exata da diferença % com 3,0 km/h como denominador
  const expectedDiffPct = ((b15.areaFastM2 - b15.areaSlowM2) / b15.areaSlowM2) * 100;
  assert.ok(b15.diffPercentRefSlow !== null);
  assert.ok(Math.abs((b15.diffPercentRefSlow ?? 0) - expectedDiffPct) < 1e-6);

  // Verificar detecção real de interseção e diferenças sem premissa cega de subconjunto
  assert.ok(b15.commonAreaM2 > 0);
  assert.ok(b15.onlyFastAreaM2 > 0);
  assert.ok(
    b15.onlySlowAreaM2 > 0,
    'Mesmo quando 3,0 km/h sai parcialmente da poligonal de 4,8 km/h, deve calcular área exclusiva de 3,0 km/h > 0',
  );

  // Verificar identidade: área(4,8) ≈ comum + somente 4,8 e área(3,0) ≈ comum + somente 3,0
  assert.ok(Math.abs(b15.commonAreaM2 + b15.onlyFastAreaM2 - b15.areaFastM2) < 5.0);
  assert.ok(Math.abs(b15.commonAreaM2 + b15.onlySlowAreaM2 - b15.areaSlowM2) < 5.0);

  // Verificar geração de diferença espacial nas três zonas (comum, somente_4_8, somente_3_0) para 15 min
  const zones15 = cmp.differenceFeatureCollection.features
    .filter((f) => Number(f.properties?.contour_minutes) === 15)
    .map((f) => f.properties?.diff_zone);
  assert.ok(zones15.includes('comum'));
  assert.ok(zones15.includes('somente_4_8'));
  assert.ok(zones15.includes('somente_3_0'));

  // Testar buildIsochroneSpeedComparison direto em fetchWalkingIsochrones + CSV / GeoJSON
  const directFast = await fetchWalkingIsochrones(
    {origin, walkingSpeedKmh: 4.8},
    {fetchFn: mockFetch, env: {VITE_VALHALLA_ENV: 'development'}},
  );
  const directSlow = await fetchWalkingIsochrones(
    {origin, walkingSpeedKmh: 3.0},
    {fetchFn: mockFetch, env: {VITE_VALHALLA_ENV: 'development'}},
  );
  const directCmp = buildIsochroneSpeedComparison(directFast, directSlow);

  const csv = buildIsochroneComparisonCsvContent(directCmp, 'GeoVix Teste');
  assert.match(csv, /Diferenca_Percentual_Ref_3_0_kmh/);
  assert.match(csv, /15 min/);

  const geojson = buildIsochroneComparisonGeoJsonPayload(directCmp, 'GeoVix Teste') as {
    type: string;
    comparison_metadata: {
      percent_reference_denominator: string;
      bands_comparison: unknown[];
    };
    features: Feature[];
  };
  assert.equal(geojson.type, 'FeatureCollection');
  assert.equal(geojson.comparison_metadata.percent_reference_denominator, '3,0 km/h');
  assert.equal(geojson.comparison_metadata.bands_comparison.length, 3);
  assert.ok(geojson.features.length >= 3);
});
