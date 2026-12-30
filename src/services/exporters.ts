import type {FeatureCollection, Geometry} from 'geojson';
import type {
  AccessibilityAnalysisResult,
  Annex15AuditReport,
  Annex15SetbackTable,
  Annex15TableComparison,
  Annex9IndicesConsolidationPackage,
  CensusTractFeature,
  CoordinateSystem,
  DemSourceConfig,
  DemographyAuditSummary,
  DemographyIsochroneResult,
  DemographyStudyAreaResult,
  GeoArchProject,
  GeoLayer,
  IbgeMunicipalBenchmark,
  IbgeTractDatasetMetadata,
  IdentifiedFeature3D,
  IndicatorReliabilityStatus,
  IntervisibilityResult,
  IsochroneCalculationResult,
  IsochroneComparisonResult,
  LayerStyle,
  LineOfSightResult,
  NeighborhoodComparisonResult,
  NeighborhoodDemographyIndicator,
  NormativeMatrixAuditReport,
  NormativeMatrixComparison,
  NormativeRulesMatrix,
  SolarAnalysisSettings,
  SolarDailyTrajectoryResult,
  SolarPositionInfo,
  StudyAreaAnalysisResult,
  TopographicProfileResult,
  TractNeighborhoodCorrespondence,
  UrbanCapacityAnalysisResult,
  UrbanCapacityScenario,
  UrbanParameterTable,
  ViewshedResult,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {
  buildAnnex15AuditJsonPayload,
  buildAnnex15CsvExportText,
  buildAnnex15CsvTemplateText,
} from '../utils/annex15SetbackEngine';
import {
  buildNormativeAuditJsonPayload,
  buildNormativeCsvTemplateText,
} from '../utils/normativeRuleEngine';
import {buildAnnex9IndicesConsolidationExportPayload} from '../utils/annex9IndicesEngine';
import {RELIABILITY_STATUS_LABELS} from '../utils/accessibilityAnalysis';
import {computeFeatureMetrics} from '../utils/geoprocessing';
import {
  generateAccessibilitySvg,
  generateAreaAnalysisSvg,
  generateLosProfileSvg,
  generateSolarTrajectorySvg,
  generateTopographicProfileSvg,
} from './svgExporter';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportLayerGeoJson(layer: GeoLayer) {
  const payload = {
    ...layer.data,
    name: layer.name,
    crs_info: 'WGS 84 (EPSG:4326)',
    exported_at: new Date().toISOString(),
    source: layer.metadata.sourceName,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  const safeName = layer.name.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}.geojson`);
}

export function exportFeatureCollectionGeoJson(fc: FeatureCollection<Geometry>, filename: string) {
  const blob = new Blob([JSON.stringify(fc, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  triggerDownload(blob, filename.endsWith('.geojson') ? filename : `${filename}.geojson`);
}

export function exportLayerCsv(layer: GeoLayer) {
  const features = layer.data.features;
  const keySet = new Set<string>();
  for (const f of features) {
    if (f.properties) {
      for (const k of Object.keys(f.properties)) {
        keySet.add(k);
      }
    }
  }
  const propKeys = Array.from(keySet);
  const headers = [
    'indice',
    'geometria',
    'area_m2',
    'area_ha',
    'comprimento_ou_perimetro_m',
    'centroide_lat',
    'centroide_lon',
    ...propKeys,
  ];

  const escapeCsv = (val: unknown): string => {
    if (val === undefined || val === null) return '';
    const str = String(val);
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = features.map((f, idx) => {
    const m = computeFeatureMetrics(f);
    const baseCols = [
      idx + 1,
      m.geometryType,
      m.areaM2 !== null ? m.areaM2.toFixed(2) : '',
      m.areaHa !== null ? m.areaHa.toFixed(4) : '',
      m.perimeterM !== null
        ? m.perimeterM.toFixed(2)
        : m.lengthM !== null
          ? m.lengthM.toFixed(2)
          : '',
      m.centroid ? m.centroid[1].toFixed(6) : '',
      m.centroid ? m.centroid[0].toFixed(6) : '',
    ];
    const propCols = propKeys.map((k) => f.properties?.[k]);
    return [...baseCols, ...propCols].map(escapeCsv).join(';');
  });

  // BOM UTF-8 para compatibilidade com Excel no Windows 11
  const csvContent = `\uFEFF${headers.join(';')}\n${rows.join('\n')}`;
  const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8'});
  const safeName = layer.name.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_atributos.csv`);
}

export function exportProjectJson(project: GeoArchProject) {
  const blob = new Blob([JSON.stringify(project, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = project.name.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}.geovix.json`);
}

export function exportStyleJson(style: LayerStyle, layerName: string) {
  const blob = new Blob([JSON.stringify(style, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = layerName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_estilo.json`);
}

export function exportAnalysisCsv(analysis: StudyAreaAnalysisResult, projectName: string) {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const rows: (string | number)[][] = [
    ['secao', 'indicador', 'valor', 'unidade', 'observacao'],
    ['Resumo Territorial', 'Área total (m²)', analysis.territorialSummary.areaM2.toFixed(2), 'm²', ''],
    ['Resumo Territorial', 'Área total (hectares)', analysis.territorialSummary.areaHa.toFixed(4), 'ha', ''],
    ['Resumo Territorial', 'Área total (km²)', analysis.territorialSummary.areaKm2.toFixed(6), 'km²', ''],
    ['Resumo Territorial', 'Perímetro', analysis.territorialSummary.perimeterM.toFixed(2), 'm', ''],
    [
      'Resumo Territorial',
      'Centroide (Lat / Lon)',
      `${analysis.territorialSummary.centroid[1].toFixed(6)}, ${analysis.territorialSummary.centroid[0].toFixed(6)}`,
      'WGS84',
      '',
    ],
    [
      'Edificações',
      'Quantidade de edificações',
      analysis.buildings.status === 'ok' ? analysis.buildings.count : 'Sem dados',
      'unid.',
      analysis.buildings.note,
    ],
    [
      'Edificações',
      'Soma das áreas de implantação',
      analysis.buildings.status === 'ok' ? analysis.buildings.footprintSumM2.toFixed(2) : 'Sem dados',
      'm²',
      '',
    ],
    [
      'Edificações',
      'Área líquida ocupada (união)',
      analysis.buildings.status === 'ok' ? analysis.buildings.unionOccupiedM2.toFixed(2) : 'Sem dados',
      'm²',
      '',
    ],
    [
      'Edificações',
      'Percentual de ocupação por projeção',
      analysis.buildings.status === 'ok' && analysis.buildings.occupancyPercent !== null
        ? analysis.buildings.occupancyPercent.toFixed(2)
        : 'Sem dados',
      '%',
      '',
    ],
    [
      'Vegetação',
      'Área de cobertura verde',
      analysis.vegetation.status === 'ok' ? analysis.vegetation.greenAreaM2.toFixed(2) : 'Sem dados',
      'm²',
      analysis.vegetation.note,
    ],
    [
      'Vegetação',
      'Percentual de cobertura verde',
      analysis.vegetation.status === 'ok' && analysis.vegetation.greenCoveragePercent !== null
        ? analysis.vegetation.greenCoveragePercent.toFixed(2)
        : 'Sem dados',
      '%',
      '',
    ],
    [
      'Vegetação',
      'Árvores pontuais cadastradas',
      analysis.vegetation.status === 'ok' ? analysis.vegetation.treePointCount : 'Sem dados',
      'unid.',
      '',
    ],
    [
      'Mobilidade e Vias',
      'Extensão total de vias',
      analysis.mobility.status === 'ok' ? analysis.mobility.totalLengthM.toFixed(2) : 'Sem dados',
      'm',
      analysis.mobility.note,
    ],
    [
      'Equipamentos Públicos',
      'Total de equipamentos públicos',
      analysis.amenities.status === 'ok' ? analysis.amenities.totalCount : 'Sem dados',
      'unid.',
      analysis.amenities.note,
    ],
    [
      'Parcelamento — Lotes',
      'Quantidade de lotes',
      analysis.parcels.status === 'ok' ? analysis.parcels.count : 'Sem dados',
      'unid.',
      analysis.parcels.note,
    ],
    [
      'Parcelamento — Lotes',
      'Área total de lotes recortada',
      analysis.parcels.status === 'ok' ? analysis.parcels.totalAreaM2.toFixed(2) : 'Sem dados',
      'm²',
      '',
    ],
    [
      'Parcelamento — Quadras',
      'Quantidade de quadras',
      analysis.blocks.status === 'ok' ? analysis.blocks.count : 'Sem dados',
      'unid.',
      analysis.blocks.note,
    ],
  ];

  for (const srcSummary of analysis.bySource) {
    rows.push([
      `Comparativo por Fonte (${srcSummary.sourceLabel})`,
      'Edificações / Árvores / Equipamentos / Vias',
      `${srcSummary.buildingsCount} edif. / ${srcSummary.treeCount} árv. / ${srcSummary.amenitiesCount} equip.`,
      `${(srcSummary.roadLengthM / 1000).toFixed(2)} km vias`,
      `${srcSummary.layerCount} camadas`,
    ]);
  }

  for (const lu of analysis.landUse.categories) {
    rows.push([
      'Uso do Solo',
      lu.label,
      (lu.areaM2 ?? 0).toFixed(2),
      `m² (${lu.percent ?? 0}%)`,
      `${lu.count} feições`,
    ]);
  }
  if (analysis.landUse.status === 'ok') {
    rows.push([
      'Uso do Solo',
      'Área sem classificação cartográfica nos dados',
      analysis.landUse.unclassifiedAreaM2.toFixed(2),
      'm²',
      analysis.landUse.note,
    ]);
  }

  if (analysis.zoning?.status === 'ok') {
    rows.push([
      'Zoneamento Urbanístico (PDU 2018)',
      'Zonas distintas incidentes',
      analysis.zoning.distinctZonesCount,
      'zonas',
      analysis.zoning.serviceDescriptionNote,
    ]);
    rows.push([
      'Zoneamento Urbanístico (PDU 2018)',
      'Área coberta por zoneamento (união)',
      analysis.zoning.coveredAreaM2.toFixed(2),
      'm²',
      `${analysis.zoning.coveredAreaHa.toFixed(4)} ha (${analysis.zoning.coveredPercent.toFixed(2)}%)`,
    ]);
    rows.push([
      'Zoneamento Urbanístico (PDU 2018)',
      'Área sem cobertura válida',
      analysis.zoning.uncoveredAreaM2.toFixed(2),
      'm²',
      `${analysis.zoning.uncoveredAreaHa.toFixed(4)} ha (${analysis.zoning.uncoveredPercent.toFixed(2)}%)`,
    ]);
    for (const z of analysis.zoning.zones) {
      rows.push([
        'Zoneamento Urbanístico (PDU 2018)',
        z.nome ? `${z.sigla} — ${z.nome}` : z.sigla,
        z.areaM2.toFixed(2),
        'm²',
        `${z.areaHa.toFixed(4)} ha · ${z.percent.toFixed(2)}% · ano: ${z.years.join(', ') || 'n/d'}`,
      ]);
    }
  }

  if (analysis.parcelZoning?.status === 'ok') {
    rows.push([
      'Lotes × Zoneamento',
      'Lotes avaliados / com múltiplas zonas',
      `${analysis.parcelZoning.totalLotsEvaluated} / ${analysis.parcelZoning.lotsWithMultipleZonesCount}`,
      'lotes',
      analysis.parcelZoning.note,
    ]);
  }

  for (const rd of analysis.mobility.byClass) {
    rows.push([
      'Mobilidade e Vias (Detalhe)',
      rd.label,
      (rd.lengthM ?? 0).toFixed(2),
      `m (${rd.percent ?? 0}%)`,
      `${rd.count} trechos`,
    ]);
  }

  for (const am of analysis.amenities.byCategory) {
    rows.push([
      'Equipamentos Públicos (Detalhe)',
      am.label,
      am.count,
      `unid. (${am.percent ?? 0}%)`,
      '',
    ]);
  }

  for (const src of analysis.sourcesTrace) {
    rows.push([
      'Rastreabilidade de Fontes',
      src.layerName,
      src.clippedFeatureCount,
      'feições recortadas',
      `${src.sourceName} · ${src.loadedAt || 'Data não informada'}`,
    ]);
  }

  const csv = `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = projectName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_estatisticas_area.csv`);
}

export function exportClippedGeoJson(analysis: StudyAreaAnalysisResult, projectName: string) {
  const payload = {
    ...analysis.clippedFeatures,
    name: `${projectName} — Feições Recortadas`,
    study_area_summary: analysis.territorialSummary,
    sources: analysis.sourcesTrace,
    exported_at: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  const safeName = projectName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_recorte_area.geojson`);
}

export function exportAnalysisSvg(
  analysis: StudyAreaAnalysisResult,
  projectName: string,
  crs: CoordinateSystem,
) {
  const svgText = generateAreaAnalysisSvg(analysis, projectName, crs);
  const blob = new Blob([svgText], {type: 'image/svg+xml;charset=utf-8'});
  const safeName = projectName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_diagrama_area.svg`);
}

export interface PngExportOptions {
  title: string;
  includeHeader: boolean;
  scaleLabel: string;
  coordsLabel: string;
  credits: string;
}

export function exportMapCanvasToPng(canvas: HTMLCanvasElement, options: PngExportOptions) {
  const headerH = options.includeHeader ? 64 : 0;
  const footerH = options.includeHeader ? 34 : 0;

  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height + headerH + footerH;

  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('Não foi possível inicializar o contexto gráfico para exportação PNG.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);

  if (options.includeHeader) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, out.width, headerH);

    ctx.fillStyle = '#ffffff';
    ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(options.title || 'Mapa GeoVix', 24, 34);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '400 12px "JetBrains Mono", monospace';
    ctx.fillText(
      `GeoVix · Exportado em ${new Date().toLocaleDateString('pt-BR')} · ${options.coordsLabel}`,
      24,
      52,
    );
  }

  ctx.drawImage(canvas, 0, headerH);

  if (options.includeHeader) {
    const fy = headerH + canvas.height;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, fy, out.width, footerH);
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(0, fy);
    ctx.lineTo(out.width, fy);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillText(`Escala aprox.: ${options.scaleLabel}`, 24, fy + 21);

    ctx.fillStyle = '#64748b';
    ctx.font = '400 11px "Plus Jakarta Sans", sans-serif';
    const textWidth = ctx.measureText(options.credits).width;
    ctx.fillText(options.credits, Math.max(240, out.width - textWidth - 24), fy + 21);
  }

  out.toBlob((blob) => {
    if (blob) {
      const safeTitle = (options.title || 'mapa_geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
      triggerDownload(blob, `${safeTitle}.png`);
    }
  }, 'image/png');
}

export function exportIdentifiedFeaturesCsv(
  features: IdentifiedFeature3D[],
  projectName: string,
) {
  if (features.length === 0) return;

  const keySet = new Set<string>();
  for (const item of features) {
    for (const k of Object.keys(item.properties ?? {})) {
      if (!k.startsWith('_geoarch')) {
        keySet.add(k);
      }
    }
  }
  const propKeys = Array.from(keySet);

  const headers = [
    'camada_origem',
    'disco_3d',
    'fonte_dados',
    'id_feicao',
    'geometria',
    'recortada_area_estudo',
    'area_original_m2',
    'area_recortada_m2',
    'extensao_m',
    'centroide_lat',
    'centroide_lon',
    ...propKeys,
  ];

  const escapeCsv = (val: unknown): string => {
    if (val === undefined || val === null) return '';
    const str = String(val);
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = features.map((item) => {
    const baseCols = [
      item.layerName,
      item.discLabel,
      item.sourceLabel,
      item.featureId,
      item.originalFeature.geometry?.type ?? '',
      item.wasClipped ? 'Sim' : 'Não',
      item.originalAreaM2 !== null ? item.originalAreaM2.toFixed(2) : '',
      item.clippedAreaM2 !== null ? item.clippedAreaM2.toFixed(2) : '',
      item.lengthM !== null ? item.lengthM.toFixed(2) : '',
      item.centroidWgs84 ? item.centroidWgs84[1].toFixed(6) : '',
      item.centroidWgs84 ? item.centroidWgs84[0].toFixed(6) : '',
    ];
    const propCols = propKeys.map((k) => item.properties?.[k]);
    return [...baseCols, ...propCols].map(escapeCsv).join(';');
  });

  const csvContent = `\uFEFF${headers.join(';')}\n${rows.join('\n')}`;
  const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_feicoes_selecionadas_3d.csv`);
}

export function buildIsochroneGeoJsonPayload(
  result: IsochroneCalculationResult,
  projectName: string,
) {
  const originFeature = {
    type: 'Feature' as const,
    properties: {
      role: 'origin',
      nome: 'Ponto de origem da caminhada',
      origin_lon: result.origin[0],
      origin_lat: result.origin[1],
      walking_speed_kmh: result.walkingSpeedKmh,
      costing: result.costing,
      source_engine: result.sourceEngine,
      environment_mode: result.environmentMode,
      endpoint_url: result.endpointUrl,
      computed_at: result.computedAt,
    },
    geometry: {
      type: 'Point' as const,
      coordinates: result.origin,
    },
  };

  return {
    type: 'FeatureCollection' as const,
    name: `${projectName || 'GeoVix'} — Isócronas de Caminhada (${result.walkingSpeedKmh} km/h)`,
    crs_info: 'WGS 84 (EPSG:4326)',
    valhalla_metadata: {
      source_engine: result.sourceEngine,
      environment_mode: result.environmentMode,
      endpoint_url: result.endpointUrl,
      costing: result.costing,
      walking_speed_kmh: result.walkingSpeedKmh,
      contours_minutes: result.contoursMinutes,
      origin: {lon: result.origin[0], lat: result.origin[1]},
      computed_at: result.computedAt,
      cached: result.cached,
      fallback_used: result.fallbackUsed,
      reach_analysis: {
        geometry_valid: result.reachAnalysis.geometryValid,
        total_reachable_union_m2: Number(result.reachAnalysis.totalReachableAreaM2.toFixed(2)),
        total_reachable_union_ha: Number(result.reachAnalysis.totalReachableAreaHa.toFixed(4)),
        total_reachable_union_km2: Number(result.reachAnalysis.totalReachableAreaKm2.toFixed(6)),
        is_properly_nested: result.reachAnalysis.validation.isProperlyNested,
        warnings: result.reachAnalysis.validation.warnings,
        bands: result.reachAnalysis.bands.map((b) => ({
          contour_minutes: b.contourMinutes,
          range_label: b.rangeLabel,
          cumulative_area_m2: Number(b.cumulativeAreaM2.toFixed(2)),
          cumulative_area_ha: Number(b.cumulativeAreaHa.toFixed(4)),
          cumulative_area_km2: Number(b.cumulativeAreaKm2.toFixed(6)),
          exclusive_area_m2: Number(b.exclusiveAreaM2.toFixed(2)),
          exclusive_area_ha: Number(b.exclusiveAreaHa.toFixed(4)),
          exclusive_area_km2: Number(b.exclusiveAreaKm2.toFixed(6)),
        })),
      },
      bands_summary: result.bands.map((b) => ({
        contour_minutes: b.contourMinutes,
        area_m2: Number(b.areaM2.toFixed(2)),
        area_ha: Number(b.areaHa.toFixed(4)),
        exclusive_area_m2: Number(b.exclusiveAreaM2.toFixed(2)),
        exclusive_area_ha: Number(b.exclusiveAreaHa.toFixed(4)),
        perimeter_m: Number(b.perimeterM.toFixed(1)),
        total_reached_features: b.totalReachedFeatures,
        layers: b.layerHits.map((h) => ({
          layer_name: h.layerName,
          source_label: h.sourceLabel,
          feature_count: h.featureCount,
        })),
      })),
    },
    features: [...result.featureCollection.features, originFeature],
  };
}

export function exportIsochroneGeoJson(
  result: IsochroneCalculationResult,
  projectName: string,
) {
  const payload = buildIsochroneGeoJsonPayload(result, projectName);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  const speedSlug = String(result.walkingSpeedKmh).replace('.', '_');
  triggerDownload(blob, `${safeName}_isocronas_${speedSlug}kmh.geojson`);
}

export function buildIsochroneComparisonCsvContent(
  comparison: IsochroneComparisonResult,
  projectName: string,
): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return `"${s}"`;
  };

  const rows: Array<Array<string | number>> = [
    [
      'Projeto',
      'Origem_Lon',
      'Origem_Lat',
      'Motor_Valhalla',
      'Endpoint',
      'Calculado_Em',
      'Geometria_Valida',
      'Tempo_Min',
      'Area_4_8_kmh_m2',
      'Area_4_8_kmh_ha',
      'Area_4_8_kmh_km2',
      'Area_3_0_kmh_m2',
      'Area_3_0_kmh_ha',
      'Area_3_0_kmh_km2',
      'Faixa_Exclusiva_4_8_ha',
      'Faixa_Exclusiva_3_0_ha',
      'Diferenca_Absoluta_ha',
      'Diferenca_Percentual_Ref_3_0_kmh',
      'Area_Comum_ha',
      'Exclusiva_Somente_4_8_ha',
      'Exclusiva_Somente_3_0_ha',
    ],
  ];

  for (const band of comparison.bandComparisons) {
    rows.push([
      projectName || 'GeoVix',
      comparison.origin[0].toFixed(6),
      comparison.origin[1].toFixed(6),
      comparison.fastResult.sourceEngine,
      comparison.fastResult.endpointUrl,
      comparison.computedAt,
      band.geometryValid ? 'Sim' : 'Não',
      `${band.contourMinutes} min`,
      band.geometryValid ? band.areaFastM2.toFixed(2) : 'Inválida',
      band.geometryValid ? band.areaFastHa.toFixed(4) : 'Inválida',
      band.geometryValid ? band.areaFastKm2.toFixed(6) : 'Inválida',
      band.geometryValid ? band.areaSlowM2.toFixed(2) : 'Inválida',
      band.geometryValid ? band.areaSlowHa.toFixed(4) : 'Inválida',
      band.geometryValid ? band.areaSlowKm2.toFixed(6) : 'Inválida',
      band.geometryValid ? band.exclusiveFastBandHa.toFixed(4) : 'Inválida',
      band.geometryValid ? band.exclusiveSlowBandHa.toFixed(4) : 'Inválida',
      band.geometryValid ? band.diffAbsoluteHa.toFixed(4) : 'Inválida',
      band.geometryValid && band.diffPercentRefSlow !== null
        ? `${band.diffPercentRefSlow.toFixed(2)}%`
        : 'N/A',
      band.geometryValid ? band.commonAreaHa.toFixed(4) : 'Inválida',
      band.geometryValid ? band.onlyFastAreaHa.toFixed(4) : 'Inválida',
      band.geometryValid ? band.onlySlowAreaHa.toFixed(4) : 'Inválida',
    ]);
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportIsochroneComparisonCsv(
  comparison: IsochroneComparisonResult,
  projectName: string,
) {
  const csv = buildIsochroneComparisonCsvContent(comparison, projectName);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_comparacao_isocronas_4_8_vs_3_0.csv`);
}

export function buildIsochroneComparisonGeoJsonPayload(
  comparison: IsochroneComparisonResult,
  projectName: string,
) {
  const originFeature = {
    type: 'Feature' as const,
    properties: {
      role: 'isochrone_origin',
      origin_lon: Number(comparison.origin[0].toFixed(6)),
      origin_lat: Number(comparison.origin[1].toFixed(6)),
      computed_at: comparison.computedAt,
    },
    geometry: {
      type: 'Point' as const,
      coordinates: comparison.origin,
    },
  };

  return {
    type: 'FeatureCollection' as const,
    name: `${projectName || 'GeoVix'} — Comparação de Isócronas (4,8 vs 3,0 km/h)`,
    crs_info: 'WGS 84 (EPSG:4326)',
    comparison_metadata: {
      origin: {lon: comparison.origin[0], lat: comparison.origin[1]},
      computed_at: comparison.computedAt,
      source_engine: comparison.fastResult.sourceEngine,
      environment_mode: comparison.fastResult.environmentMode,
      endpoint_url: comparison.fastResult.endpointUrl,
      geometry_valid: comparison.geometryValid,
      validation_warnings: comparison.validationWarnings,
      percent_reference_denominator: '3,0 km/h',
      bands_comparison: comparison.bandComparisons.map((b) => ({
        contour_minutes: b.contourMinutes,
        area_4_8_m2: Number(b.areaFastM2.toFixed(2)),
        area_4_8_ha: Number(b.areaFastHa.toFixed(4)),
        area_3_0_m2: Number(b.areaSlowM2.toFixed(2)),
        area_3_0_ha: Number(b.areaSlowHa.toFixed(4)),
        diff_absolute_ha: Number(b.diffAbsoluteHa.toFixed(4)),
        diff_percent_ref_3_0:
          b.diffPercentRefSlow !== null ? Number(b.diffPercentRefSlow.toFixed(2)) : null,
        common_area_ha: Number(b.commonAreaHa.toFixed(4)),
        only_4_8_area_ha: Number(b.onlyFastAreaHa.toFixed(4)),
        only_3_0_area_ha: Number(b.onlySlowAreaHa.toFixed(4)),
        geometry_valid: b.geometryValid,
      })),
    },
    features: [
      ...comparison.overlayFeatureCollection.features,
      ...comparison.differenceFeatureCollection.features,
      originFeature,
    ],
  };
}

export function exportIsochroneComparisonGeoJson(
  comparison: IsochroneComparisonResult,
  projectName: string,
) {
  const payload = buildIsochroneComparisonGeoJsonPayload(comparison, projectName);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_comparacao_isocronas_4_8_vs_3_0.geojson`);
}

function formatMetricOrStatus(
  status: IndicatorReliabilityStatus,
  value: string | number,
): string | number {
  if (status === 'source-unavailable' || status === 'not-available') {
    return RELIABILITY_STATUS_LABELS[status];
  }
  return value;
}

export function buildAccessibilityCsvContent(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
): string {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const rows: Array<Array<string | number>> = [
    [
      'Projeto',
      'Velocidade_km_h',
      'Secao_Indicador',
      'Faixa_ou_Banda',
      'Valor',
      'Unidade',
      'Status_Confiabilidade',
      'Observacao',
    ],
  ];

  for (const speedKey of [4.8, 3.0] as const) {
    const sc = analysis.scenarios[speedKey];
    if (!sc) continue;
    const spLabel = `${speedKey.toFixed(1).replace('.', ',')} km/h`;

    for (const min of [5, 10, 15] as const) {
      const bandLabel = `Até ${min} min (cumulativa)`;
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Área alcançável',
        bandLabel,
        sc.reachableAreaHa[min].toFixed(2),
        'ha',
        'Calculado e validado',
        '',
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Educação',
        bandLabel,
        formatMetricOrStatus(sc.educacao.status, sc.educacao.cumulative[min]),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.educacao.status],
        sc.educacao.statusNote,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Saúde',
        bandLabel,
        formatMetricOrStatus(sc.saude.status, sc.saude.cumulative[min]),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.saude.status],
        sc.saude.statusNote,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Assistência social',
        bandLabel,
        formatMetricOrStatus(sc.assistencia.status, sc.assistencia.cumulative[min]),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.assistencia.status],
        sc.assistencia.statusNote,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Outros equipamentos públicos',
        bandLabel,
        formatMetricOrStatus(sc.outrosEquipamentos.status, sc.outrosEquipamentos.cumulative[min]),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.outrosEquipamentos.status],
        sc.outrosEquipamentos.statusNote,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Pontos de ônibus',
        bandLabel,
        formatMetricOrStatus(sc.pontosOnibus.status, sc.pontosOnibus.cumulative[min]),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.pontosOnibus.status],
        sc.pontosOnibus.statusNote,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Edificações — Quantidade',
        bandLabel,
        formatMetricOrStatus(sc.edificacoes.status, sc.edificacoes.cumulative[min].count),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.edificacoes.status],
        sc.edificacoes.areaLabel,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Edificações — Área de implantação (união)',
        bandLabel,
        formatMetricOrStatus(
          sc.edificacoes.status,
          sc.edificacoes.cumulative[min].unionAreaM2.toFixed(2),
        ),
        'm²',
        RELIABILITY_STATUS_LABELS[sc.edificacoes.status],
        sc.edificacoes.areaLabel,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Lotes — Quantidade',
        bandLabel,
        formatMetricOrStatus(sc.lotes.status, sc.lotes.cumulative[min].count),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.lotes.status],
        sc.lotes.statusNote,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Lotes — Área recortada (união)',
        bandLabel,
        formatMetricOrStatus(sc.lotes.status, sc.lotes.cumulative[min].unionAreaM2.toFixed(2)),
        'm²',
        RELIABILITY_STATUS_LABELS[sc.lotes.status],
        '',
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Quadras — Quantidade',
        bandLabel,
        formatMetricOrStatus(sc.quadras.status, sc.quadras.cumulative[min].count),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.quadras.status],
        '',
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Arborização — Árvores pontuais',
        bandLabel,
        formatMetricOrStatus(sc.vegetacao.treesStatus, sc.vegetacao.cumulative[min].treePointCount),
        'unid.',
        RELIABILITY_STATUS_LABELS[sc.vegetacao.treesStatus],
        '',
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Áreas verdes — Área recortada (união)',
        bandLabel,
        formatMetricOrStatus(
          sc.vegetacao.greenAreasStatus,
          sc.vegetacao.cumulative[min].greenAreaUnionHa.toFixed(3),
        ),
        'ha',
        RELIABILITY_STATUS_LABELS[sc.vegetacao.greenAreasStatus],
        '',
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Sistema viário — Extensão recortada',
        bandLabel,
        formatMetricOrStatus(
          sc.mobilidade.roadsStatus,
          sc.mobilidade.cumulative[min].roadLengthKm.toFixed(3),
        ),
        'km',
        RELIABILITY_STATUS_LABELS[sc.mobilidade.roadsStatus],
        sc.mobilidade.walkabilityWarning,
      ]);
      rows.push([
        projectName || 'GeoVix',
        spLabel,
        'Ciclovias — Extensão recortada',
        bandLabel,
        formatMetricOrStatus(
          sc.mobilidade.roadsStatus,
          sc.mobilidade.cumulative[min].cyclewayLengthKm.toFixed(3),
        ),
        'km',
        RELIABILITY_STATUS_LABELS[sc.mobilidade.roadsStatus],
        '',
      ]);
    }
  }

  if (analysis.comparisonByBand) {
    for (const band of analysis.comparisonByBand) {
      for (const row of band.categories) {
        rows.push([
          projectName || 'GeoVix',
          '4,8 vs 3,0 km/h',
          `Comparativo — ${row.label}`,
          `${band.contourMinutes} min`,
          `4,8=${row.countFast} | 3,0=${row.countSlow} | Ambos=${row.inBoth} | Só 4,8=${row.onlyFast} | Só 3,0=${row.onlySlow}`,
          row.diffPercentRefSlow !== null ? `${row.diffPercentRefSlow.toFixed(1)}% (ref. 3,0)` : 'N/A',
          RELIABILITY_STATUS_LABELS[row.status],
          `Dif. absoluta: ${row.diffAbsolute}`,
        ]);
      }
    }
  }

  rows.push([
    projectName || 'GeoVix',
    '-',
    'População Atendida (IBGE 2022)',
    'Geral',
    RELIABILITY_STATUS_LABELS[analysis.populationReadiness.status],
    'hab.',
    RELIABILITY_STATUS_LABELS[analysis.populationReadiness.status],
    analysis.populationReadiness.note,
  ]);

  for (const tr of analysis.traceability) {
    rows.push([
      projectName || 'GeoVix',
      '-',
      `Rastreabilidade · ${tr.layerName}`,
      tr.sourceLabel,
      tr.retainedCount,
      'feições',
      tr.status,
      `${tr.queriedAt}${tr.errorMessage ? ` · ${tr.errorMessage}` : ''}`,
    ]);
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportAccessibilityCsv(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
) {
  const csv = buildAccessibilityCsvContent(analysis, projectName);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_acessibilidade_territorial.csv`);
}

export function buildAccessibilityGeoJsonPayload(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
) {
  const unionFeature = {
    type: 'Feature' as const,
    geometry: analysis.union15MinFeature.geometry,
    properties: {
      role: 'isochrone_union_15min',
      computed_at: analysis.computedAt,
      criterion: analysis.criterion,
      origin_lon: analysis.origin[0],
      origin_lat: analysis.origin[1],
    },
  };

  const equipFeatures = analysis.equipments.map((eq) => ({
    type: 'Feature' as const,
    geometry: eq.feature.geometry,
    properties: {
      ...eq.properties,
      stable_id: eq.stableId,
      nome_exibicao: eq.name,
      categoria_acessibilidade: eq.category,
      subtipo_acessibilidade: eq.subtype,
      fonte_origem: eq.sourceLabel,
      camada_origem: eq.layerName,
      tempo_min_4_8_kmh: eq.minTimeFast,
      tempo_min_3_0_kmh: eq.minTimeSlow,
      faixa_exclusiva_4_8_kmh: eq.exclusiveBandFast,
      faixa_exclusiva_3_0_kmh: eq.exclusiveBandSlow,
    },
  }));

  return {
    type: 'FeatureCollection' as const,
    name: `${projectName || 'GeoVix'} — Acessibilidade Territorial (Equipamentos Alcançados)`,
    crs_info: 'WGS 84 (EPSG:4326)',
    accessibility_metadata: {
      computed_at: analysis.computedAt,
      origin: {lon: analysis.origin[0], lat: analysis.origin[1]},
      source_engine: analysis.sourceEngine,
      endpoint_url: analysis.endpointUrl,
      criterion: analysis.criterion,
      overall_status: analysis.overallStatus,
      deduplication: analysis.deduplicationNotes,
      population_readiness: analysis.populationReadiness,
      traceability: analysis.traceability,
      limitations: analysis.limitations,
    },
    features: [unionFeature, ...equipFeatures],
  };
}

export function exportAccessibilityGeoJson(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
) {
  const payload = buildAccessibilityGeoJsonPayload(analysis, projectName);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_acessibilidade_alcancados.geojson`);
}

export function exportAccessibilitySvg(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
  crs: CoordinateSystem,
  activeSpeedKmh?: WalkingSpeedKmh,
) {
  const svg = generateAccessibilitySvg(analysis, projectName, crs, activeSpeedKmh);
  const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_acessibilidade_territorial.svg`);
}

export function buildTopographicProfileCsvContent(
  profile: TopographicProfileResult,
  projectName: string,
): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const rows: unknown[][] = [
    [
      'projeto',
      'indice_amostra',
      'distancia_m',
      'passo_trecho_m',
      'longitude',
      'latitude',
      'utm_leste_m',
      'utm_norte_m',
      'altitude_m',
      'declividade_trecho_pct',
      'fonte_altimetrica',
      'tipo_modelo',
      'resolucao_aprox_m',
      'referencia_vertical',
      'crs_horizontal',
      'data_consulta',
    ],
  ];

  for (const s of profile.samples) {
    rows.push([
      projectName || 'GeoVix',
      s.index,
      s.distanceMeters,
      s.segmentDistanceMeters,
      s.lng.toFixed(6),
      s.lat.toFixed(6),
      s.utmEasting.toFixed(2),
      s.utmNorthing.toFixed(2),
      s.elevationMeters !== null ? s.elevationMeters.toFixed(1) : 'Indisponível',
      s.segmentSlopePct !== null ? s.segmentSlopePct.toFixed(1) : '',
      s.sourceName,
      s.modelKind,
      s.resolutionMeters ?? 'Indisponível',
      profile.crsVertical,
      profile.crsHorizontal,
      profile.createdAt,
    ]);
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportTopographicProfileCsv(
  profile: TopographicProfileResult,
  projectName: string,
) {
  const csv = buildTopographicProfileCsvContent(profile, projectName);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_perfil_topografico.csv`);
}

export function buildTopographicProfileGeoJsonPayload(
  profile: TopographicProfileResult,
  projectName: string,
) {
  const lineFeature = {
    type: 'Feature' as const,
    geometry: {
      type: 'LineString' as const,
      coordinates: profile.coordinates,
    },
    properties: {
      role: 'topographic_profile_line',
      profile_id: profile.id,
      project_name: projectName || 'GeoVix',
      total_distance_m: profile.stats.totalDistanceMeters,
      min_elevation_m: profile.stats.minElevationMeters,
      max_elevation_m: profile.stats.maxElevationMeters,
      total_ascent_m: profile.stats.totalAscentMeters,
      total_descent_m: profile.stats.totalDescentMeters,
      avg_slope_pct: profile.stats.avgSlopePct,
      max_slope_pct: profile.stats.maxSlopePct,
      sample_interval_m: profile.effectiveSampleIntervalMeters,
      dem_source: profile.source.name,
      model_kind: profile.source.modelKind,
      resolution_m: profile.effectiveResolutionMeters,
      vertical_datum: profile.crsVertical,
      horizontal_crs: profile.crsHorizontal,
      queried_at: profile.createdAt,
    },
  };

  const sampleFeatures = profile.samples.map((s) => ({
    type: 'Feature' as const,
    geometry: {
      type: 'Point' as const,
      coordinates:
        s.elevationMeters !== null ? [s.lng, s.lat, s.elevationMeters] : [s.lng, s.lat],
    },
    properties: {
      role: 'topographic_profile_sample',
      sample_index: s.index,
      distance_m: s.distanceMeters,
      utm_easting_m: s.utmEasting,
      utm_northing_m: s.utmNorthing,
      elevation_m: s.elevationMeters,
      segment_slope_pct: s.segmentSlopePct,
      dem_source: s.sourceName,
      model_kind: s.modelKind,
      resolution_m: s.resolutionMeters,
    },
  }));

  return {
    type: 'FeatureCollection' as const,
    name: `${projectName || 'GeoVix'} — Perfil Topográfico`,
    topographic_metadata: {
      created_at: profile.createdAt,
      source: profile.source,
      effective_resolution_m: profile.effectiveResolutionMeters,
      horizontal_crs: profile.crsHorizontal,
      vertical_crs: profile.crsVertical,
      elevation_status: profile.elevationStatus,
      stats: profile.stats,
      methodology:
        'Amostragem geodésica em distância acumulada com interpolação bilinear em tiles DEM Terrarium/Terrain-RGB, preservando valores reais sem suavização artificial ou invenção em áreas indisponíveis.',
    },
    features: [lineFeature, ...sampleFeatures],
  };
}

export function exportTopographicProfileGeoJson(
  profile: TopographicProfileResult,
  projectName: string,
) {
  const payload = buildTopographicProfileGeoJsonPayload(profile, projectName);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_perfil_topografico.geojson`);
}

export function exportTopographicProfileSvg(
  profile: TopographicProfileResult,
  projectName: string,
) {
  const svg = generateTopographicProfileSvg(profile, projectName);
  const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_perfil_topografico.svg`);
}

export async function exportTopographicProfilePng(
  profile: TopographicProfileResult,
  projectName: string,
): Promise<void> {
  const svg = generateTopographicProfileSvg(profile, projectName);
  const svgBlob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Falha ao rasterizar gráfico SVG para PNG.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 1120;
    canvas.height = 580;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexto 2D indisponível para gerar PNG do perfil.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar arquivo PNG.'))),
        'image/png',
      );
    });
    const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
    triggerDownload(pngBlob, `${safeName}_perfil_topografico.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function buildTopographicProfileReportText(
  profile: TopographicProfileResult,
  projectName: string,
): string {
  const fmt = (v: number | null, suffix = ' m') =>
    v !== null ? `${v.toFixed(1)}${suffix}` : 'Indisponível';
  const {stats, source} = profile;
  return [
    'GEOVIX — RELATÓRIO ESTATÍSTICO ALTIMÉTRICO E PERFIL TOPOGRÁFICO',
    '====================================================================',
    `Projeto: ${projectName || 'GeoVix'}`,
    `Data da consulta: ${new Date(profile.createdAt).toLocaleString('pt-BR')}`,
    `ID do perfil: ${profile.id}`,
    '',
    '1. METODOLOGIA E FONTE ALTIMÉTRICA',
    `Fonte utilizada: ${source.name} (${source.origin})`,
    `Tipo de modelo: ${source.modelKind} (${source.modelKind === 'MDT' ? 'Modelo Digital do Terreno — terreno nu' : 'Modelo Digital de Elevação/Superfície'})`,
    `Resolução horizontal aproximada: ${profile.effectiveResolutionMeters ? `${profile.effectiveResolutionMeters} m` : 'Indisponível'}`,
    `SRC Horizontal: ${profile.crsHorizontal}`,
    `Referência Vertical (Datum): ${profile.crsVertical}`,
    `Espaçamento amostral efetivo: ${profile.effectiveSampleIntervalMeters} m (solicitado: ${profile.sampleIntervalMeters} m)`,
    `Atribuição: ${source.attribution}`,
    `Limitações: ${source.limitations}`,
    '',
    '2. ESTATÍSTICAS ALTIMÉTRICAS DO TRAÇADO',
    `Extensão horizontal total: ${stats.totalDistanceMeters.toFixed(1)} m (${(stats.totalDistanceMeters / 1000).toFixed(3)} km)`,
    `Amostras válidas / ausentes: ${stats.validSampleCount} / ${stats.missingSampleCount}`,
    `Altitude mínima: ${fmt(stats.minElevationMeters)}`,
    `Altitude máxima: ${fmt(stats.maxElevationMeters)}`,
    `Amplitude altimétrica: ${fmt(stats.elevationRangeMeters)}`,
    `Desnível acumulado de subida: ${fmt(stats.totalAscentMeters)}`,
    `Desnível acumulado de descida: ${fmt(stats.totalDescentMeters)}`,
    `Declividade média entre amostras: ${fmt(stats.avgSlopePct, '%')}`,
    `Declividade máxima observada: ${fmt(stats.maxSlopePct, '%')}`,
    '',
    '3. SEÇÃO TRANSVERSAL E INTERSEÇÃO COM EDIFICAÇÕES',
    `Status: ${profile.buildingIntersectionPrep.status}`,
    `Nota: ${profile.buildingIntersectionPrep.note}`,
    '',
    '4. OBSERVAÇÕES TÉCNICAS',
    '- Exagero visual do relevo em 3D não altera os valores altimétricos reportados neste documento.',
    '- Pontos sem cobertura DEM permanecem sinalizados como Indisponível sem preenchimento fictício.',
    '',
  ].join('\n');
}

export function exportTopographicProfileReport(
  profile: TopographicProfileResult,
  projectName: string,
) {
  const text = buildTopographicProfileReportText(profile, projectName);
  const blob = new Blob([text], {type: 'text/plain;charset=utf-8'});
  const safeName = (projectName || 'geovix').toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_relatorio_altimetrico.txt`);
}

export function buildSolarPositionsCsvContent(params: {
  projectName: string;
  solarSettings: SolarAnalysisSettings;
  activePosition: SolarPositionInfo;
  positionsTable: SolarPositionInfo[];
  activeDemSource: DemSourceConfig | null;
  referenceLabel: string;
}): string {
  const {
    projectName,
    solarSettings,
    activePosition,
    positionsTable,
    activeDemSource,
    referenceLabel,
  } = params;

  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const terrainDesc = activeDemSource
    ? `${activeDemSource.name} (${activeDemSource.modelKind})`
    : 'Superfície plana sem DEM/MDT';

  const modeDesc =
    solarSettings.explodedSolarMode === 'geographic'
      ? 'Análise Geográfica'
      : 'Apresentação Explodida (ilustrativa)';

  const rows: unknown[][] = [
    ['# Parametro_Simulacao', 'Valor'],
    ['Projeto', projectName || 'GeoVix'],
    ['Data_Local', activePosition.localDateStr],
    ['Horario_Selecionado_Local', activePosition.localTimeStr],
    ['Fuso_Horario', activePosition.timeZone],
    ['Latitude_WGS84', activePosition.lat.toFixed(6)],
    ['Longitude_WGS84', activePosition.lng.toFixed(6)],
    ['Referencia_Espacial', referenceLabel],
    ['Azimute_Selecionado_Norte_Graus', activePosition.azimuthNorthDeg.toFixed(2)],
    ['Altura_Solar_Selecionada_Graus', activePosition.altitudeDeg.toFixed(2)],
    ['Nascer_do_Sol_Local', activePosition.sunriseTimeStr ?? 'Indisponível'],
    ['Por_do_Sol_Local', activePosition.sunsetTimeStr ?? 'Indisponível'],
    ['Duracao_do_Dia', activePosition.dayDurationStr ?? 'Indisponível'],
    ['Fonte_Terreno', terrainDesc],
    ['Modo_Cena_3D', modeDesc],
    ['Limitacoes', 'Edificações sem altura permanecem planas; kWh/m2 não calculado sem dados meteorológicos locais.'],
    [],
    [
      'data_local',
      'hora_local',
      'fuso_horario',
      'instante_utc',
      'latitude',
      'longitude',
      'azimute_norte_graus',
      'direcao_cardeal',
      'altura_solar_graus',
      'acima_do_horizonte',
      'vetor_three_leste_x',
      'vetor_three_elevacao_y',
      'vetor_three_norte_neg_z',
      'sombra_xz_x',
      'sombra_xz_z',
    ],
  ];

  for (const row of positionsTable) {
    rows.push([
      row.localDateStr,
      row.localTimeStr,
      row.timeZone,
      row.utcIso,
      row.lat.toFixed(6),
      row.lng.toFixed(6),
      row.azimuthNorthDeg.toFixed(2),
      row.azimuthCardinal,
      row.altitudeDeg.toFixed(2),
      row.isAboveHorizon ? 'Sim' : 'Não',
      row.sunVectorThree.x.toFixed(4),
      row.sunVectorThree.y.toFixed(4),
      row.sunVectorThree.z.toFixed(4),
      row.shadowVectorThree.x.toFixed(4),
      row.shadowVectorThree.z.toFixed(4),
    ]);
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportSolarPositionsCsv(params: {
  projectName: string;
  solarSettings: SolarAnalysisSettings;
  activePosition: SolarPositionInfo;
  positionsTable: SolarPositionInfo[];
  activeDemSource: DemSourceConfig | null;
  referenceLabel: string;
}) {
  const csv = buildSolarPositionsCsvContent(params);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (params.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_analise_solar_${params.solarSettings.dateStr}.csv`);
}

export function exportSolarTrajectorySvg(params: {
  projectName: string;
  solarSettings: SolarAnalysisSettings;
  position: SolarPositionInfo;
  trajectory: SolarDailyTrajectoryResult;
  activeDemSource: DemSourceConfig | null;
  referenceLabel: string;
}) {
  const svg = generateSolarTrajectorySvg(params);
  const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
  const safeName = (params.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_trajetoria_solar_${params.solarSettings.dateStr}.svg`);
}

export function exportSolarScenePng(
  canvas: HTMLCanvasElement,
  options: {
    projectName: string;
    position: SolarPositionInfo;
    solarSettings: SolarAnalysisSettings;
    activeDemSource: DemSourceConfig | null;
    sceneLabel: string;
  },
): void {
  const headerH = 62;
  const footerH = 34;

  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height + headerH + footerH;

  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D indisponível para gerar PNG da análise solar.');
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, out.width, headerH);

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    `${options.projectName || 'GeoVix'} — Análise Solar (${options.sceneLabel})`,
    20,
    28,
  );

  ctx.fillStyle = '#fde68a';
  ctx.font = '500 11px "JetBrains Mono", monospace';
  ctx.fillText(
    `${options.position.localDateStr} ${options.position.localTimeStr} (${options.position.timeZone}) · Azimute ${options.position.azimuthNorthDeg.toFixed(1)}° (${options.position.azimuthCardinal}) · Altura ${options.position.altitudeDeg.toFixed(1)}°`,
    20,
    48,
  );

  ctx.drawImage(canvas, 0, headerH);

  const fy = headerH + canvas.height;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, fy, out.width, footerH);
  ctx.fillStyle = '#475569';
  ctx.font = '400 11px "Plus Jakarta Sans", sans-serif';
  const demLabel = options.activeDemSource
    ? `${options.activeDemSource.name} (${options.activeDemSource.modelKind})`
    : 'Sem DEM/MDT';
  const modeLabel =
    options.solarSettings.explodedSolarMode === 'geographic'
      ? 'Análise Geográfica'
      : 'Apresentação Explodida (não geográfica)';
  ctx.fillText(
    `Fonte terreno: ${demLabel} · Modo: ${modeLabel} · SunCalc · Coordenadas: ${options.position.lat.toFixed(5)}°, ${options.position.lng.toFixed(5)}°`,
    20,
    fy + 21,
  );

  out.toBlob((blob) => {
    if (!blob) return;
    const safeName = (options.projectName || 'geovix')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, '_');
    const timeSlug = options.position.localTimeStr.replace(':', 'h');
    triggerDownload(
      blob,
      `${safeName}_solar_${options.solarSettings.dateStr}_${timeSlug}.png`,
    );
  }, 'image/png');
}

// ============================================================
// FASE 7 — EXPORTAÇÕES DE ANÁLISE DE VISIBILIDADE
// ============================================================

export function buildVisibilityGeoJsonPayload(opts: {
  losResult: LineOfSightResult | null;
  viewshedResult: ViewshedResult | null;
  intervisibilityResult: IntervisibilityResult | null;
}): FeatureCollection<Geometry> {
  const features: FeatureCollection<Geometry>['features'] = [];

  if (opts.losResult) {
    const los = opts.losResult;
    features.push({
      type: 'Feature',
      properties: {
        tipo: 'los_observador',
        altura_sobre_terreno_m: los.observerHeightM,
        cota_terreno_m: los.observerGroundElevationMeters,
        cota_olho_m: los.observerEyeElevationMeters,
      },
      geometry: {type: 'Point', coordinates: los.observer},
    });
    features.push({
      type: 'Feature',
      properties: {
        tipo: 'los_alvo',
        altura_sobre_terreno_m: los.targetHeightM,
        cota_terreno_m: los.targetGroundElevationMeters,
        cota_alvo_m: los.targetPointElevationMeters,
      },
      geometry: {type: 'Point', coordinates: los.target},
    });
    for (const seg of los.segments) {
      if (seg.coordinates.length < 2) continue;
      features.push({
        type: 'Feature',
        properties: {
          tipo: seg.indeterminate
            ? 'los_trecho_indeterminado'
            : seg.visible
              ? 'los_trecho_visivel'
              : 'los_trecho_obstruido',
          visivel: seg.visible,
          distancia_inicio_m: seg.startDistanceMeters,
          distancia_fim_m: seg.endDistanceMeters,
          comprimento_m: seg.lengthMeters,
          status_geral: los.status,
        },
        geometry: {type: 'LineString', coordinates: seg.coordinates},
      });
    }
    if (los.firstObstruction) {
      features.push({
        type: 'Feature',
        properties: {
          tipo: 'los_primeira_obstrucao',
          distancia_observador_m: los.firstObstruction.distanceFromObserverMeters,
          cota_terreno_m: los.firstObstruction.terrainElevationMeters,
          cota_linha_visada_m: los.firstObstruction.sightlineElevationMeters,
          interferencia_vertical_m: los.firstObstruction.verticalInterferenceMeters,
        },
        geometry: {
          type: 'Point',
          coordinates: [los.firstObstruction.lng, los.firstObstruction.lat],
        },
      });
    }
  }

  if (opts.viewshedResult) {
    const vs = opts.viewshedResult;
    features.push({
      type: 'Feature',
      properties: {
        tipo: 'viewshed_observador',
        raio_m: vs.radiusMeters,
        cota_terreno_m: vs.observerGroundElevationMeters,
        area_visivel_m2: vs.stats.visibleAreaM2,
        percentual_visivel_valido: vs.stats.visibilityPercentOfEvaluated,
      },
      geometry: {type: 'Point', coordinates: vs.observer},
    });
    if (vs.domainRingWgs84.length >= 4) {
      features.push({
        type: 'Feature',
        properties: {
          tipo: 'viewshed_dominio',
          raio_m: vs.radiusMeters,
        },
        geometry: {type: 'Polygon', coordinates: [vs.domainRingWgs84]},
      });
    }
    for (const poly of vs.visiblePolygonsGeoJson.features) {
      features.push({
        ...poly,
        properties: {
          ...(poly.properties ?? {}),
          tipo: 'viewshed_area_visivel',
        },
      });
    }
  }

  if (opts.intervisibilityResult) {
    for (const pt of opts.intervisibilityResult.points) {
      features.push({
        type: 'Feature',
        properties: {
          tipo: 'intervis_ponto',
          id: pt.id,
          rotulo: pt.label,
          altura_m: pt.heightM,
        },
        geometry: {type: 'Point', coordinates: [pt.lng, pt.lat]},
      });
    }
    for (const pair of opts.intervisibilityResult.pairs) {
      features.push({
        type: 'Feature',
        properties: {
          tipo: 'intervis_par',
          de: pair.fromLabel,
          para: pair.toLabel,
          distancia_m: pair.distanceMeters,
          status_a_para_b: pair.aToBStatus,
          status_b_para_a: pair.bToAStatus,
          visivel_mutuamente: pair.mutualVisible,
          simetria_consistente: pair.symmetryConsistent,
        },
        geometry: {
          type: 'LineString',
          coordinates: pair.aToBResult.samples.map((s) => [s.lng, s.lat]),
        },
      });
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

export function exportVisibilityGeoJson(opts: {
  projectName: string;
  losResult: LineOfSightResult | null;
  viewshedResult: ViewshedResult | null;
  intervisibilityResult: IntervisibilityResult | null;
}) {
  const fc = buildVisibilityGeoJsonPayload(opts);
  const safeName = (opts.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  exportFeatureCollectionGeoJson(fc, `${safeName}_visibilidade.geojson`);
}

export function buildVisibilityCsvContent(opts: {
  projectName: string;
  losResult: LineOfSightResult | null;
  viewshedResult: ViewshedResult | null;
  intervisibilityResult: IntervisibilityResult | null;
}): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const rows: unknown[][] = [
    ['# Relatorio_Visibilidade_GeoVix', opts.projectName || 'GeoVix'],
    ['Gerado_Em', new Date().toISOString()],
    [],
  ];

  if (opts.losResult) {
    const los = opts.losResult;
    rows.push(['## LINHA_DE_VISADA']);
    rows.push(['Status', los.status]);
    rows.push(['Motivo', los.statusReason]);
    rows.push(['Distancia_Horizontal_m', los.horizontalDistanceMeters.toFixed(2)]);
    rows.push(['Cota_Observador_Terreno_m', los.observerGroundElevationMeters ?? 'Indisponivel']);
    rows.push(['Cota_Alvo_Terreno_m', los.targetGroundElevationMeters ?? 'Indisponivel']);
    rows.push(['Folga_Minima_m', los.minClearanceMeters ?? 'Indisponivel']);
    rows.push(['Fonte_DEM', `${los.demSource.name} (${los.demSource.modelKind})`]);
    rows.push([
      'indice',
      'distancia_m',
      'latitude',
      'longitude',
      'cota_terreno_m',
      'cota_linha_visada_m',
      'folga_m',
      'obstruido',
      'sem_dados_dem',
    ]);
    for (const s of los.samples) {
      rows.push([
        s.index + 1,
        s.distanceMeters.toFixed(2),
        s.lat.toFixed(6),
        s.lng.toFixed(6),
        s.terrainElevationMeters !== null ? s.terrainElevationMeters.toFixed(2) : '',
        s.sightlineElevationMeters.toFixed(2),
        s.clearanceMeters !== null ? s.clearanceMeters.toFixed(2) : '',
        s.obstructed ? 'Sim' : 'Não',
        s.noData ? 'Sim' : 'Não',
      ]);
    }
    rows.push([]);
  }

  if (opts.viewshedResult) {
    const vs = opts.viewshedResult;
    rows.push(['## VIEWSHED_AREA_VISIVEL']);
    rows.push(['Observador_Lat', vs.observer[1].toFixed(6)]);
    rows.push(['Observador_Lng', vs.observer[0].toFixed(6)]);
    rows.push(['Raio_m', vs.radiusMeters]);
    rows.push(['Resolucao_Grade_Analise_m', vs.effectiveAnalysisResolutionMeters]);
    rows.push(['Resolucao_Efetiva_DEM_m', vs.sourceEffectiveResolutionMeters ?? 'Indisponivel']);
    rows.push(['Area_Total_Dominio_m2', vs.stats.totalAnalyzedAreaM2.toFixed(1)]);
    rows.push(['Area_Avaliada_Valida_m2', vs.stats.evaluatedValidAreaM2.toFixed(1)]);
    rows.push(['Area_Visivel_m2', vs.stats.visibleAreaM2.toFixed(1)]);
    rows.push(['Area_Nao_Visivel_m2', vs.stats.notVisibleAreaM2.toFixed(1)]);
    rows.push(['Area_NoData_m2', vs.stats.noDataAreaM2.toFixed(1)]);
    rows.push([
      'Percentual_Visivel_Sobre_Area_Valida',
      vs.stats.visibilityPercentOfEvaluated !== null
        ? `${vs.stats.visibilityPercentOfEvaluated.toFixed(2)}%`
        : 'Indisponivel',
    ]);
    rows.push(['Modo_Execucao', vs.executionMode]);
    rows.push([]);
  }

  if (opts.intervisibilityResult) {
    const iv = opts.intervisibilityResult;
    rows.push(['## INTERVISIBILIDADE']);
    rows.push(['Ponto_De', 'Ponto_Para', 'Distancia_m', 'Status_A_B', 'Status_B_A', 'Visivel_Mutuo', 'Simetria']);
    for (const p of iv.pairs) {
      rows.push([
        p.fromLabel,
        p.toLabel,
        p.distanceMeters.toFixed(2),
        p.aToBStatus,
        p.bToAStatus,
        p.mutualVisible ? 'Sim' : 'Não',
        p.symmetryConsistent ? 'Consistente' : p.symmetryNote,
      ]);
    }
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportVisibilityCsv(opts: {
  projectName: string;
  losResult: LineOfSightResult | null;
  viewshedResult: ViewshedResult | null;
  intervisibilityResult: IntervisibilityResult | null;
}) {
  const csv = buildVisibilityCsvContent(opts);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (opts.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_visibilidade.csv`);
}

export function exportLosProfileSvg(losResult: LineOfSightResult, projectName: string) {
  const svg = generateLosProfileSvg(losResult, projectName);
  const blob = new Blob([svg], {type: 'image/svg+xml;charset=utf-8'});
  const safeName = (projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_linha_visada.svg`);
}

export function exportVisibilityPng(
  canvas: HTMLCanvasElement,
  options: {
    projectName: string;
    subtitle: string;
    demSourceLabel: string;
  },
): void {
  const headerH = 58;
  const footerH = 32;
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height + headerH + footerH;
  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D indisponível para gerar PNG de visibilidade.');
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, out.width, headerH);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`${options.projectName || 'GeoVix'} — Análise de Visibilidade`, 20, 26);
  ctx.fillStyle = '#86efac';
  ctx.font = '500 11px "JetBrains Mono", monospace';
  ctx.fillText(options.subtitle, 20, 46);

  ctx.drawImage(canvas, 0, headerH);

  const fy = headerH + canvas.height;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, fy, out.width, footerH);
  ctx.fillStyle = '#475569';
  ctx.font = '400 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    `Fonte altimétrica: ${options.demSourceLabel} · SIRGAS 2000 UTM 24S / WGS84 · Relevo nu`,
    20,
    fy + 20,
  );

  out.toBlob((blob) => {
    if (!blob) return;
    const safeName = (options.projectName || 'geovix')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/gi, '_');
    triggerDownload(blob, `${safeName}_visibilidade.png`);
  }, 'image/png');
}

export function prepareGdalViewshedGeoTiffSpec(viewshed: ViewshedResult): {
  status: 'prepared-not-implemented';
  message: string;
  gdalPreview: ViewshedResult['gdalPreparedSpec'];
} {
  return {
    status: 'prepared-not-implemented',
    message:
      'Exportação GeoTIFF raster preparada para integração futura com backend institucional GDAL (gdal_viewshed). Nesta versão no navegador, utilize GeoJSON, CSV ou PNG.',
    gdalPreview: viewshed.gdalPreparedSpec,
  };
}

export interface DemographyExportPayloadInput {
  projectName: string;
  indicators: NeighborhoodDemographyIndicator[];
  auditSummary: DemographyAuditSummary | null;
  ibgeBenchmark: IbgeMunicipalBenchmark | null;
  datasetMetadata?: IbgeTractDatasetMetadata | null;
  comparison?: NeighborhoodComparisonResult | null;
  studyAreaDemography?: DemographyStudyAreaResult | null;
  isochroneDemography?: DemographyIsochroneResult | null;
  neighborhoodSourceLabel: string | null;
  tractSourceLabel: string | null;
  tabularSourceLabel: string | null;
}

export function buildDemographyCsvContent(input: DemographyExportPayloadInput): string {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const statusPt = (st: NeighborhoodDemographyIndicator['populationStatus']) =>
    st === 'official' ? 'Oficial PMV' : st === 'estimated' ? 'Estimado' : 'Sem dados';

  const rows: unknown[][] = [
    ['# GeoVix GIS 3D — Indicadores Demográficos por Bairro (Censo IBGE 2022)', input.projectName || 'GeoVix'],
    ['Gerado_Em', new Date().toISOString()],
    ['Ano_Referencia', 2022],
    ['Fonte_Bairros', input.neighborhoodSourceLabel || 'Não informada'],
    ['Fonte_Setores_Geometria', input.tractSourceLabel || 'Não importada'],
    ['Fonte_Tabela_IBGE', input.tabularSourceLabel || 'Atributos do GeoJSON / N/D'],
    [],
    ['## INDICADORES_POR_BAIRRO'],
    [
      'bairro',
      'codigo_oficial',
      'ano_referencia',
      'populacao_2022',
      'status_populacao',
      'domicilios_2022',
      'status_domicilios',
      'area_km2',
      'area_ha',
      'densidade_hab_km2',
      'participacao_municipal_pct',
      'setores_associados',
      'setores_contidos_100pct',
      'setores_divididos',
      'cobertura_media_setores_pct',
      'populacao_publicada_pmv_2022',
      'domicilios_publicados_pmv_2022',
      'fonte_pmv_publicada',
      'populacao_agregada_setores_ibge_2022',
      'diferenca_setores_vs_pmv_hab',
      'diferenca_setores_vs_pmv_pct',
      'populacao_alcancavel_isocrona_15min',
      'equipamentos_publicos_qtd',
      'metodo_agregacao',
      'limitacoes_metodologicas',
    ],
  ];

  for (const ind of input.indicators) {
    rows.push([
      ind.neighborhoodName,
      ind.officialCode ?? '',
      ind.referenceYear,
      ind.estimatedPopulation !== null ? ind.estimatedPopulation.toFixed(1) : 'Sem dados',
      statusPt(ind.populationStatus),
      ind.estimatedHouseholds !== null ? ind.estimatedHouseholds.toFixed(1) : 'Sem dados',
      statusPt(ind.householdsStatus),
      ind.areaKm2.toFixed(4),
      ind.areaHa.toFixed(2),
      ind.demographicDensityHabKm2 !== null ? ind.demographicDensityHabKm2.toFixed(1) : 'Sem dados',
      ind.municipalSharePct !== null ? ind.municipalSharePct.toFixed(2) : 'Sem dados',
      ind.associatedTractCount,
      ind.containedTractCount,
      ind.splitTractCount,
      ind.averageTractCoveragePct !== null ? ind.averageTractCoveragePct.toFixed(1) : '',
      ind.officialPmvPopulation2022 !== null ? ind.officialPmvPopulation2022 : 'Indisponível',
      ind.officialPmvHouseholds2022 !== null ? ind.officialPmvHouseholds2022 : 'Indisponível',
      ind.officialPmvPopulationSource ?? '',
      ind.tractAggregatedPopulation2022 !== null
        ? ind.tractAggregatedPopulation2022.toFixed(1)
        : 'Não calculado',
      ind.pmvVsTractsDiffAbsolute !== null ? ind.pmvVsTractsDiffAbsolute.toFixed(1) : '',
      ind.pmvVsTractsDiffPercent !== null ? `${ind.pmvVsTractsDiffPercent.toFixed(2)}%` : '',
      ind.isochroneReachPopulation !== null ? ind.isochroneReachPopulation.toFixed(1) : '',
      ind.equipmentCount !== null ? ind.equipmentCount : 'Indisponível',
      ind.aggregationMethodLabel,
      ind.methodologicalLimitations.join(' | '),
    ]);
  }

  if (input.auditSummary) {
    const a = input.auditSummary;
    rows.push([]);
    rows.push(['## AUDITORIA_DE_CONSERVACAO_E_FONTES']);
    rows.push(['Setores_Carregados', a.totalTractsLoaded]);
    rows.push(['Setores_Com_Populacao', a.tractsWithPopulationCount]);
    rows.push(['Setores_Contidos_100pct', a.containedTractsCount]);
    rows.push(['Setores_Divididos', a.splitTractsCount]);
    rows.push(['Setores_Sem_Correspondencia', a.unmatchedTractsCount]);
    rows.push(['Setores_Com_Divergencia_Parcial_Borda', a.partialBoundaryDiscrepancyTractsCount]);
    rows.push(['Setores_Com_Microdiferenca_Limite', a.borderSliverTractsCount]);
    rows.push(['Populacao_Total_Censo_Setores', a.totalCensusPopulation.toFixed(2)]);
    rows.push(['Populacao_Total_Atribuida_Bairros', a.totalAttributedPopulation.toFixed(2)]);
    rows.push(['Populacao_Nao_Atribuida_Total', a.totalUnattributedPopulation.toFixed(2)]);
    rows.push(['Populacao_Nao_Atribuida_Sem_Correspondencia', a.unattributedPopulationFromUnmatched.toFixed(2)]);
    rows.push(['Populacao_Nao_Atribuida_Borda_Costa', a.unattributedPopulationFromPartialBoundary.toFixed(2)]);
    rows.push(['Populacao_Nao_Atribuida_Microdiferencas', a.unattributedPopulationFromBorderSlivers.toFixed(2)]);
    rows.push(['Residuo_Conservacao_Exata', a.exactConservationResidual.toFixed(4)]);
    rows.push(['Contatos_Fronteira_Area_Nula_Excluidos', a.zeroAreaBoundaryContactsCount]);
    rows.push(['Fragmentos_Sub_1m2_Excluidos', a.excludedSliverContactsCount]);
    rows.push(['Setores_Soma_Bruta_Maior_100pct_Normalizados', a.tractsExceeding100PctRawCount]);
    rows.push(['Sobreposicoes_Entre_Bairros_Qtd', a.neighborhoodOverlapsCount]);
    rows.push(['Geometrias_Invalidas_Setores_Bairros', `${a.invalidTractGeometriesCount} / ${a.invalidNeighborhoodGeometriesCount}`]);
    rows.push(['Multipartes_Setores_Bairros', `${a.multipartTractsCount} / ${a.multipartNeighborhoodsCount}`]);
    rows.push(['Domicilios_Total_Censo_Setores', a.totalCensusHouseholds.toFixed(2)]);
    rows.push(['Domicilios_Total_Atribuido_Bairros', a.totalAttributedHouseholds.toFixed(2)]);
    rows.push(['Domicilios_Nao_Atribuidos_Total', a.totalUnattributedHouseholds.toFixed(2)]);
    if (a.municipalOfficialBenchmarkPopulation2022 !== null) {
      rows.push([
        'Referencia_Oficial_IBGE_Municipio_3205309_Pop',
        a.municipalOfficialBenchmarkPopulation2022,
      ]);
    }
  }

  if (input.studyAreaDemography) {
    const sa = input.studyAreaDemography;
    rows.push([]);
    rows.push(['## DEMOGRAFIA_AREA_DE_ESTUDO']);
    rows.push(['Area_Estudo_ha', sa.studyAreaHa.toFixed(2)]);
    rows.push([
      'Populacao_Estimada',
      sa.primaryEstimatedPopulation !== null ? sa.primaryEstimatedPopulation.toFixed(1) : 'Sem dados',
    ]);
    rows.push([
      'Domicilios_Estimados',
      sa.primaryEstimatedHouseholds !== null ? sa.primaryEstimatedHouseholds.toFixed(1) : 'Sem dados',
    ]);
    rows.push(['Metodo', sa.interpolationMethodLabel || sa.primaryMethodLabel]);
    rows.push(['Setores_Intersectados', sa.intersectedTractsCount]);
    rows.push(['Setores_Sem_Dado_Ou_Sigilo', sa.suppressedOrNoDataTractsCount]);
    rows.push(['Bairros_Intersectados', sa.intersectedNeighborhoods.length]);
  }

  if (input.isochroneDemography) {
    rows.push([]);
    rows.push(['## DEMOGRAFIA_POR_ISOCRONA']);
    rows.push([
      'Velocidade_km_h',
      'Faixa',
      'Area_Cumulativa_ha',
      'Area_Exclusiva_ha',
      'Populacao_Cumulativa',
      'Populacao_Exclusiva',
      'Domicilios_Cumulativos',
      'Domicilios_Exclusivos',
      'Metodo_Interpolacao',
      'Setores_Sem_Dado_Ou_Sigilo',
    ]);
    for (const sp of [4.8, 3.0] as const) {
      const sc = input.isochroneDemography.scenarios[sp];
      if (!sc) continue;
      for (const b of sc.bands) {
        rows.push([
          `${sp.toFixed(1).replace('.', ',')} km/h`,
          b.cumulativeLabel,
          b.cumulativeAreaHa.toFixed(2),
          b.exclusiveAreaHa.toFixed(2),
          b.cumulativePopulation !== null ? b.cumulativePopulation.toFixed(1) : 'Sem dados',
          b.exclusivePopulation !== null ? b.exclusivePopulation.toFixed(1) : 'Sem dados',
          b.cumulativeHouseholds !== null ? b.cumulativeHouseholds.toFixed(1) : 'Sem dados',
          b.exclusiveHouseholds !== null ? b.exclusiveHouseholds.toFixed(1) : 'Sem dados',
          sc.interpolationMethodLabel,
          sc.suppressedOrNoDataTractsCount,
        ]);
      }
    }
  }

  if (input.comparison && input.comparison.items.length > 0) {
    rows.push([]);
    rows.push(['## COMPARATIVO_DE_BAIRROS']);
    rows.push(['Bairros_Comparados', input.comparison.items.map((i) => i.neighborhoodName).join(' vs ')]);
    rows.push([
      'Soma_Populacao',
      input.comparison.totals.populationSum !== null
        ? input.comparison.totals.populationSum.toFixed(1)
        : 'Sem dados',
    ]);
    rows.push([
      'Densidade_Ponderada_hab_km2',
      input.comparison.totals.weightedDensityHabKm2 !== null
        ? input.comparison.totals.weightedDensityHabKm2.toFixed(1)
        : 'Sem dados',
    ]);
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportDemographyCsv(input: DemographyExportPayloadInput) {
  const csv = buildDemographyCsvContent(input);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (input.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_demografia_bairros_ibge2022.csv`);
}

export function buildDemographyJsonPayload(input: DemographyExportPayloadInput) {
  return {
    module: 'GeoVix GIS 3D — Fase 9.1 / 9.1.1 Inteligência Demográfica e Territorial',
    referenceYear: 2022,
    exportedAt: new Date().toISOString(),
    projectName: input.projectName || 'GeoVix',
    provenance: {
      neighborhoodsSource: input.neighborhoodSourceLabel,
      tractsGeometrySource: input.tractSourceLabel,
      tractsTabularSource: input.tabularSourceLabel,
      ibgeMunicipalBenchmark: input.ibgeBenchmark,
      ibgeTractDatasetMetadata: input.datasetMetadata ?? null,
    },
    auditSummary: input.auditSummary,
    neighborhoodIndicators: input.indicators,
    comparison: input.comparison ?? null,
    studyAreaDemography: input.studyAreaDemography ?? null,
    isochroneDemography: input.isochroneDemography ?? null,
  };
}

export function exportDemographyJson(input: DemographyExportPayloadInput) {
  const payload = buildDemographyJsonPayload(input);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = (input.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_demografia_ibge2022.json`);
}

export interface DemographyAuditReportInput {
  projectName: string;
  tracts: CensusTractFeature[];
  correspondences: TractNeighborhoodCorrespondence[];
  auditSummary: DemographyAuditSummary;
  neighborhoodSourceLabel: string | null;
  tractSourceLabel: string | null;
}

export function buildDemographyAuditCsvContent(input: DemographyAuditReportInput): string {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return s.includes(';') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const a = input.auditSummary;
  const tractMap = new Map(input.tracts.map((t) => [t.tractId, t]));

  const rows: unknown[][] = [
    ['# GeoVix GIS 3D — Relatório de Auditoria Espacial Setor × Bairro (IBGE 2022)', input.projectName || 'GeoVix'],
    ['Gerado_Em', new Date().toISOString()],
    ['Fonte_Bairros', input.neighborhoodSourceLabel || 'Não informada'],
    ['Fonte_Setores', input.tractSourceLabel || 'Não informada'],
    [],
    ['## RESUMO_CONSERVACAO_E_TOPOLOGIA'],
    ['Setores_Carregados', a.totalTractsLoaded],
    ['Populacao_Censitaria_Total', a.totalCensusPopulation.toFixed(2)],
    ['Populacao_Atribuida_Bairros', a.totalAttributedPopulation.toFixed(2)],
    ['Populacao_Nao_Atribuida_Total', a.totalUnattributedPopulation.toFixed(2)],
    ['Populacao_Nao_Atribuida_Sem_Correspondencia', a.unattributedPopulationFromUnmatched.toFixed(2)],
    ['Populacao_Nao_Atribuida_Borda_Costa', a.unattributedPopulationFromPartialBoundary.toFixed(2)],
    ['Populacao_Nao_Atribuida_Microdiferencas', a.unattributedPopulationFromBorderSlivers.toFixed(2)],
    ['Residuo_Conservacao_Censo_Menos_Atribuida_Mais_NaoAtribuida', a.exactConservationResidual.toFixed(4)],
    ['Setores_Contidos_100pct', a.containedTractsCount],
    ['Setores_Divididos', a.splitTractsCount],
    ['Setores_Sem_Correspondencia', a.unmatchedTractsCount],
    ['Setores_Divergencia_Borda_Costa', a.partialBoundaryDiscrepancyTractsCount],
    ['Setores_Microdiferenca_Limite', a.borderSliverTractsCount],
    ['Contatos_Area_Nula_Excluidos', a.zeroAreaBoundaryContactsCount],
    ['Fragmentos_Sub_1m2_Excluidos', a.excludedSliverContactsCount],
    ['Setores_Soma_Bruta_Maior_100pct', a.tractsExceeding100PctRawCount],
    ['Maior_Cobertura_Bruta_Pct', a.maxRawCoveragePct.toFixed(4)],
    ['Sobreposicoes_Entre_Bairros_Qtd', a.neighborhoodOverlapsCount],
    ['Geometrias_Invalidas_Setores', a.invalidTractGeometriesCount],
    ['Geometrias_Invalidas_Bairros', a.invalidNeighborhoodGeometriesCount],
    ['Multipartes_Setores', a.multipartTractsCount],
    ['Multipartes_Bairros', a.multipartNeighborhoodsCount],
    [],
    ['## REGISTROS_SETOR_BAIRRO_E_NAO_ATRIBUIDO'],
    [
      'geocodigo',
      'bairro',
      'categoria_auditoria',
      'area_setor_m2',
      'area_intersecao_m2',
      'area_nao_atribuida_m2',
      'percentual_intersecao',
      'percentual_bruto_antes_normalizacao',
      'percentual_nao_atribuido',
      'populacao_censitaria_setor',
      'populacao_atribuida',
      'populacao_nao_atribuida',
      'domicilios_atribuidos',
      'domicilios_nao_atribuidos',
      'observacao',
    ],
  ];

  for (const c of input.correspondences) {
    const t = tractMap.get(c.tractId);
    rows.push([
      c.tractId,
      c.neighborhoodName,
      c.allocationMethod === 'contained-100pct' ? 'contido_100pct' : 'dividido_ou_parcial',
      c.tractAreaM2.toFixed(2),
      c.intersectionAreaM2.toFixed(2),
      '0.00',
      c.percentOfTractInNeighborhood.toFixed(4),
      (c.rawPercentOfTract ?? c.percentOfTractInNeighborhood).toFixed(4),
      '0.0000',
      t?.population2022 ?? 'Sem dados',
      c.attributedPopulation !== null ? c.attributedPopulation.toFixed(2) : 'Sem dados',
      '0.00',
      c.attributedHouseholds !== null ? c.attributedHouseholds.toFixed(2) : 'Sem dados',
      '0.00',
      c.qualityNote,
    ]);
  }

  for (const u of a.unmatchedTracts) {
    rows.push([
      u.tractId,
      u.associatedNeighborhoods.length > 0
        ? `NAO_ATRIBUIDO_EXTERNO (${u.associatedNeighborhoods.join(' | ')})`
        : 'SEM_CORRESPONDENCIA_PMV',
      u.auditCategory,
      u.tractAreaM2.toFixed(2),
      '0.00',
      u.uncoveredAreaM2.toFixed(2),
      '0.0000',
      u.percentCovered.toFixed(4),
      u.percentUncovered.toFixed(4),
      u.population2022 ?? 'Sem dados',
      '0.00',
      u.unattributedPopulation !== null ? u.unattributedPopulation.toFixed(2) : 'Sem dados',
      '0.00',
      u.unattributedHouseholds !== null ? u.unattributedHouseholds.toFixed(2) : 'Sem dados',
      u.reason,
    ]);
  }

  if (a.neighborhoodOverlaps.length > 0) {
    rows.push([]);
    rows.push(['## SOBREPOSICOES_ENTRE_BAIRROS_PMV']);
    rows.push(['bairro_a', 'bairro_b', 'area_sobreposicao_m2']);
    for (const ov of a.neighborhoodOverlaps) {
      rows.push([ov.neighborhoodAName, ov.neighborhoodBName, ov.overlapAreaM2.toFixed(2)]);
    }
  }

  return `\uFEFF${rows.map((r) => r.map(esc).join(';')).join('\n')}`;
}

export function exportDemographyAuditCsv(input: DemographyAuditReportInput) {
  const csv = buildDemographyAuditCsvContent(input);
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const safeName = (input.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_auditoria_espacial_setor_bairro.csv`);
}

export function buildDemographyAuditJsonPayload(input: DemographyAuditReportInput) {
  const tractMap = new Map(input.tracts.map((t) => [t.tractId, t]));
  const a = input.auditSummary;
  return {
    module: 'GeoVix GIS 3D — Relatório de Auditoria Espacial Setor × Bairro (IBGE 2022)',
    generatedAt: new Date().toISOString(),
    projectName: input.projectName || 'GeoVix',
    sources: {
      neighborhoods: input.neighborhoodSourceLabel,
      tracts: input.tractSourceLabel,
    },
    conservation: {
      totalCensusPopulation: a.totalCensusPopulation,
      totalAttributedPopulation: a.totalAttributedPopulation,
      totalUnattributedPopulation: a.totalUnattributedPopulation,
      unattributedBreakdown: {
        unmatchedTracts: a.unattributedPopulationFromUnmatched,
        partialBoundary: a.unattributedPopulationFromPartialBoundary,
        borderSlivers: a.unattributedPopulationFromBorderSlivers,
      },
      exactConservationResidual: a.exactConservationResidual,
    },
    topologyDiagnostics: {
      zeroAreaBoundaryContactsCount: a.zeroAreaBoundaryContactsCount,
      excludedSliverContactsCount: a.excludedSliverContactsCount,
      tractsExceeding100PctRawCount: a.tractsExceeding100PctRawCount,
      maxRawCoveragePct: a.maxRawCoveragePct,
      invalidTractGeometriesCount: a.invalidTractGeometriesCount,
      invalidNeighborhoodGeometriesCount: a.invalidNeighborhoodGeometriesCount,
      multipartTractsCount: a.multipartTractsCount,
      multipartNeighborhoodsCount: a.multipartNeighborhoodsCount,
      neighborhoodOverlapsCount: a.neighborhoodOverlapsCount,
      neighborhoodOverlaps: a.neighborhoodOverlaps,
      excludedBoundaryContactsSample: a.boundaryContacts.slice(0, 200),
    },
    unattributedContributors: a.unmatchedTracts,
    correspondences: input.correspondences.map((c) => {
      const t = tractMap.get(c.tractId);
      return {
        geocodigo: c.tractId,
        bairro: c.neighborhoodName,
        neighborhoodId: c.neighborhoodId,
        areaSetorM2: Number(c.tractAreaM2.toFixed(2)),
        areaIntersecaoM2: Number(c.intersectionAreaM2.toFixed(2)),
        percentualIntersecao: c.percentOfTractInNeighborhood,
        percentualBrutoAntesNormalizacao: c.rawPercentOfTract ?? c.percentOfTractInNeighborhood,
        normalizadoDeSobreposicao: Boolean(c.normalizedFromOverlap),
        populacaoCensitariaSetor: t?.population2022 ?? null,
        populacaoAtribuida:
          c.attributedPopulation !== null ? Number(c.attributedPopulation.toFixed(2)) : null,
        domiciliosAtribuidos:
          c.attributedHouseholds !== null ? Number(c.attributedHouseholds.toFixed(2)) : null,
        metodo: c.allocationMethod,
      };
    }),
  };
}

export function exportDemographyAuditJson(input: DemographyAuditReportInput) {
  const payload = buildDemographyAuditJsonPayload(input);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const safeName = (input.projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_');
  triggerDownload(blob, `${safeName}_auditoria_espacial_setor_bairro.json`);
}

// ============================================================
// FASE 9.2: EXPORTADORES DE CAPACIDADE URBANÍSTICA E BDGIS
// ============================================================

function urbanCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function urbanNumStr(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return value.toFixed(digits);
}

function safeUrbanFileBase(projectName?: string): string {
  return (projectName || 'geovix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '_')
    .replace(/^_+|_+$/g, '') || 'geovix';
}

export interface UrbanCapacityExportInput {
  projectName?: string;
  result: UrbanCapacityAnalysisResult;
  parameterTable: UrbanParameterTable;
  scenarios?: UrbanCapacityScenario[];
}

export function buildUrbanLotsCsvContent(input: UrbanCapacityExportInput): string {
  const a = input.result.audit;
  const header = [
    '# GeoVix Fase 9.2 — Potencial Construtivo por Lote',
    `# Modo: ${a.parameterMode === 'simulation' ? 'SIMULAÇÃO HIPOTÉTICA (não normativo)' : 'NORMATIVO'}`,
    `# Tabela de parâmetros: ${a.parameterTableLabel} (${a.parameterTableVersion})`,
    `# Fonte de edificações: ${a.buildingSourceLabel} (${a.buildingSourceActive})`,
    a.buildingDataRestricted
      ? '# AVISO DE RESTRIÇÃO: contém indicadores derivados de dados institucionais restritos (BDGIS) mantidos apenas em sessão.'
      : '# Fonte pública: Dados Abertos PMV (sem área construída computável).',
  ].join('\n');

  const cols = [
    'lot_id',
    'objectid',
    'inscricao_imobiliaria',
    'bairro',
    'cruza_limite_bairro',
    'quadra',
    'area_oficial_m2',
    'area_geometrica_m2',
    'area_efetiva_m2',
    'divergencia_area_pct',
    'zonas_incidentes',
    'multiplos_zoneamentos',
    'sobreposicao_zonas_m2',
    'area_sem_zoneamento_m2',
    'geometria_invalida',
    'ca_basico_ponderado',
    'ca_maximo_ponderado',
    'potencial_basico_m2',
    'potencial_maximo_m2',
    'fonte_edificacoes',
    'edificacoes_associadas',
    'area_projecao_m2',
    'area_construida_total_m2',
    'area_construida_computavel_m2',
    'potencial_remanescente_m2',
    'aproveitamento_pct',
    'modo_parametros',
    'status',
    'base_legal',
    'alertas',
  ];

  const rows = input.result.lots.map((l) =>
    [
      l.lotId,
      l.objectId ?? '',
      l.cadastralCode ?? '',
      l.neighborhoodName ?? '',
      l.crossesNeighborhoodBoundary ? 'sim' : 'nao',
      l.blockCode ?? '',
      urbanNumStr(l.officialAreaM2),
      urbanNumStr(l.geometricAreaM2),
      urbanNumStr(l.effectiveAreaM2),
      urbanNumStr(l.areaDivergencePct),
      l.zoneCodesSummary,
      l.hasMultipleZones ? 'sim' : 'nao',
      urbanNumStr(l.zoneOverlapAreaM2),
      urbanNumStr(l.uncoveredAreaM2),
      l.hasInvalidGeometry ? 'sim' : 'nao',
      urbanNumStr(l.weightedCaBasic, 4),
      urbanNumStr(l.weightedCaMax, 4),
      urbanNumStr(l.potentialBasicM2),
      urbanNumStr(l.potentialMaxM2),
      l.buildingSourceUsed ?? '',
      l.buildingCountMatched,
      urbanNumStr(l.buildingFootprintAreaM2),
      urbanNumStr(l.totalBuiltAreaM2),
      urbanNumStr(l.computableBuiltAreaM2),
      urbanNumStr(l.potentialRemainingM2),
      urbanNumStr(l.utilizationPct),
      l.parameterMode,
      l.status,
      l.sourceLawSummary,
      l.warnings.join(' | '),
    ]
      .map(urbanCsvCell)
      .join(','),
  );

  return `${header}\n${cols.join(',')}\n${rows.join('\n')}`;
}

export function exportUrbanLotsCsv(input: UrbanCapacityExportInput) {
  const csv = buildUrbanLotsCsvContent(input);
  const blob = new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'});
  triggerDownload(
    blob,
    `${safeUrbanFileBase(input.projectName)}_potencial_construtivo_lotes.csv`,
  );
}

export function buildUrbanBlocksCsvContent(input: UrbanCapacityExportInput): string {
  const a = input.result.audit;
  const header = [
    '# GeoVix Fase 9.2 — Potencial Construtivo por Quadra',
    `# Modo: ${a.parameterMode === 'simulation' ? 'SIMULAÇÃO HIPOTÉTICA' : 'NORMATIVO'} · Fonte edif.: ${a.buildingSourceLabel}`,
    a.buildingDataRestricted
      ? '# AVISO: dados institucionais restritos (BDGIS).'
      : '# Dados públicos (PMV).',
  ].join('\n');
  const cols = [
    'quadra_id',
    'codigo_quadra',
    'bairro',
    'qtd_lotes',
    'area_terrenos_m2',
    'potencial_basico_m2',
    'potencial_maximo_m2',
    'area_computavel_m2',
    'potencial_remanescente_m2',
    'ca_maximo_ponderado',
    'aproveitamento_pct',
    'lotes_validos',
    'lotes_validos_pct',
    'lotes_param_pendente',
    'lotes_multi_zona',
    'status',
  ];
  const rows = input.result.blocks.map((b) =>
    [
      b.blockId,
      b.blockCode,
      b.neighborhoodName ?? '',
      b.lotCount,
      urbanNumStr(b.totalLandAreaM2),
      urbanNumStr(b.potentialBasicM2),
      urbanNumStr(b.potentialMaxM2),
      urbanNumStr(b.computableBuiltAreaM2),
      urbanNumStr(b.potentialRemainingM2),
      urbanNumStr(b.weightedCaMax, 4),
      urbanNumStr(b.utilizationPct),
      b.validLotsCount,
      urbanNumStr(b.validLotsPct),
      b.missingParamsLotsCount,
      b.multiZoneLotsCount,
      b.status,
    ]
      .map(urbanCsvCell)
      .join(','),
  );
  return `${header}\n${cols.join(',')}\n${rows.join('\n')}`;
}

export function exportUrbanBlocksCsv(input: UrbanCapacityExportInput) {
  const csv = buildUrbanBlocksCsvContent(input);
  const blob = new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'});
  triggerDownload(
    blob,
    `${safeUrbanFileBase(input.projectName)}_potencial_construtivo_quadras.csv`,
  );
}

export function buildUrbanNeighborhoodsCsvContent(input: UrbanCapacityExportInput): string {
  const a = input.result.audit;
  const header = [
    '# GeoVix Fase 9.2 — Capacidade Urbanística por Bairro (+ Indicadores IBGE 2022)',
    `# Modo: ${a.parameterMode === 'simulation' ? 'SIMULAÇÃO HIPOTÉTICA' : 'NORMATIVO'} · Fonte edif.: ${a.buildingSourceLabel}`,
    '# Nota metodológica: potencial construtivo não é convertido automaticamente em população adicional.',
    a.buildingDataRestricted
      ? '# AVISO: contém indicadores derivados de dados institucionais restritos (BDGIS).'
      : '# Dados públicos (PMV + IBGE 2022).',
  ].join('\n');
  const cols = [
    'bairro_id',
    'bairro',
    'qtd_lotes',
    'area_terrenos_m2',
    'potencial_basico_m2',
    'potencial_maximo_m2',
    'area_computavel_m2',
    'potencial_remanescente_m2',
    'ca_maximo_ponderado',
    'aproveitamento_pct',
    'lotes_validos_pct',
    'ibge_populacao_2022',
    'ibge_domicilios_2022',
    'ibge_densidade_hab_km2',
    'hab_por_1000m2_potencial_max',
    'potencial_max_m2_por_hab',
    'status',
  ];
  const rows = input.result.neighborhoods.map((n) =>
    [
      n.neighborhoodId,
      n.neighborhoodName,
      n.lotCount,
      urbanNumStr(n.totalLandAreaM2),
      urbanNumStr(n.potentialBasicM2),
      urbanNumStr(n.potentialMaxM2),
      urbanNumStr(n.computableBuiltAreaM2),
      urbanNumStr(n.potentialRemainingM2),
      urbanNumStr(n.weightedCaMax, 4),
      urbanNumStr(n.utilizationPct),
      urbanNumStr(n.validLotsPct),
      urbanNumStr(n.ibgeEstimatedPopulation2022, 1),
      urbanNumStr(n.ibgeHouseholds2022, 1),
      urbanNumStr(n.ibgeDensityHabKm2, 1),
      urbanNumStr(n.populationPer1000m2PotentialMax, 2),
      urbanNumStr(n.potentialMaxPerResidentM2, 2),
      n.status,
    ]
      .map(urbanCsvCell)
      .join(','),
  );
  return `${header}\n${cols.join(',')}\n${rows.join('\n')}`;
}

export function exportUrbanNeighborhoodsCsv(input: UrbanCapacityExportInput) {
  const csv = buildUrbanNeighborhoodsCsvContent(input);
  const blob = new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'});
  triggerDownload(
    blob,
    `${safeUrbanFileBase(input.projectName)}_potencial_construtivo_bairros.csv`,
  );
}

export function buildUrbanLotZoneCsvContent(input: UrbanCapacityExportInput): string {
  const a = input.result.audit;
  const header = [
    '# GeoVix Fase 9.2 — Tabela de Interseção Lote × Zoneamento',
    `# Modo: ${a.parameterMode === 'simulation' ? 'SIMULAÇÃO HIPOTÉTICA' : 'NORMATIVO'} · Versão: ${a.parameterTableVersion}`,
  ].join('\n');
  const cols = [
    'lot_id',
    'inscricao_imobiliaria',
    'bairro',
    'zona_sigla',
    'zona_nome',
    'area_intersecao_m2',
    'percentual_lote',
    'ca_basico',
    'ca_maximo',
    'potencial_basico_porcao_m2',
    'potencial_maximo_porcao_m2',
    'base_legal',
    'status_validacao',
  ];
  const rows: string[] = [];
  for (const lot of input.result.lots) {
    for (const p of lot.zonePortions) {
      rows.push(
        [
          lot.lotId,
          lot.cadastralCode ?? '',
          lot.neighborhoodName ?? '',
          p.zoneCode,
          p.zoneName,
          urbanNumStr(p.intersectionAreaM2),
          urbanNumStr(p.percentOfLot, 3),
          urbanNumStr(p.caBasico, 4),
          urbanNumStr(p.caMaximo, 4),
          urbanNumStr(p.potentialBasicM2),
          urbanNumStr(p.potentialMaxM2),
          p.sourceLaw,
          p.validationStatus,
        ]
          .map(urbanCsvCell)
          .join(','),
      );
    }
  }
  return `${header}\n${cols.join(',')}\n${rows.join('\n')}`;
}

export function exportUrbanLotZoneCsv(input: UrbanCapacityExportInput) {
  const csv = buildUrbanLotZoneCsvContent(input);
  const blob = new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'});
  triggerDownload(
    blob,
    `${safeUrbanFileBase(input.projectName)}_intersecao_lote_zoneamento.csv`,
  );
}

export function buildUrbanLotsGeoJsonPayload(
  input: UrbanCapacityExportInput,
): FeatureCollection<Geometry> & {metadata: Record<string, unknown>} {
  const a = input.result.audit;
  return {
    type: 'FeatureCollection',
    metadata: {
      schema: 'geovix-phase92-urban-capacity-lots-v1',
      exportedAt: new Date().toISOString(),
      projectName: input.projectName ?? 'GeoVix',
      parameterMode: a.parameterMode,
      parameterTableLabel: a.parameterTableLabel,
      parameterTableVersion: a.parameterTableVersion,
      buildingSourceActive: a.buildingSourceActive,
      buildingSourceLabel: a.buildingSourceLabel,
      isRestrictedInstitutionalData: a.buildingDataRestricted,
      restrictionNotice: a.buildingDataRestricted
        ? 'Contém métricas derivadas de base institucional restrita (BDGIS). Respeite as normas de segurança e acesso.'
        : 'Base pública (PMV Dados Abertos / HubGeoweb).',
      warnings: a.warnings,
    },
    features: input.result.lots.map((l) => ({
      type: 'Feature',
      geometry: l.geometry.geometry,
      properties: {
        lotId: l.lotId,
        objectId: l.objectId,
        cadastralCode: l.cadastralCode,
        neighborhoodName: l.neighborhoodName,
        blockCode: l.blockCode,
        officialAreaM2: l.officialAreaM2,
        geometricAreaM2: Number(l.geometricAreaM2.toFixed(2)),
        effectiveAreaM2: Number(l.effectiveAreaM2.toFixed(2)),
        zoneCodesSummary: l.zoneCodesSummary,
        hasMultipleZones: l.hasMultipleZones,
        hasZoneOverlap: l.hasZoneOverlap,
        uncoveredAreaM2: Number(l.uncoveredAreaM2.toFixed(2)),
        weightedCaBasic: l.weightedCaBasic,
        weightedCaMax: l.weightedCaMax,
        potentialBasicM2: l.potentialBasicM2,
        potentialMaxM2: l.potentialMaxM2,
        computableBuiltAreaM2: l.computableBuiltAreaM2,
        potentialRemainingM2: l.potentialRemainingM2,
        utilizationPct: l.utilizationPct,
        parameterMode: l.parameterMode,
        status: l.status,
        sourceLawSummary: l.sourceLawSummary,
        buildingSourceUsed: l.buildingSourceUsed,
        warnings: l.warnings,
      },
    })),
  };
}

export function exportUrbanLotsGeoJson(input: UrbanCapacityExportInput) {
  const payload = buildUrbanLotsGeoJsonPayload(input);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(input.projectName)}_potencial_construtivo_lotes.geojson`,
  );
}

export function buildUrbanParamsJsonPayload(
  parameterTable: UrbanParameterTable,
  projectName?: string,
) {
  return {
    schema: 'geovix-phase92-urban-parameters-v1',
    exportedAt: new Date().toISOString(),
    projectName: projectName ?? 'GeoVix',
    mode: parameterTable.mode,
    label: parameterTable.label,
    version: parameterTable.version,
    sourceDescription: parameterTable.sourceDescription,
    loadedAt: parameterTable.loadedAt,
    zones: parameterTable.zones,
  };
}

export function exportUrbanParamsJson(
  parameterTable: UrbanParameterTable,
  projectName?: string,
) {
  const payload = buildUrbanParamsJsonPayload(parameterTable, projectName);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_parametros_urbanisticos_${parameterTable.mode}.json`,
  );
}

export function buildUrbanAuditJsonPayload(input: UrbanCapacityExportInput) {
  return {
    schema: 'geovix-phase92-urban-capacity-audit-v1',
    exportedAt: new Date().toISOString(),
    projectName: input.projectName ?? 'GeoVix',
    methodology: {
      multiZoneRule:
        'Interseção geométrica lote × zoneamento; potencial calculado por porção de zona sem dupla contagem.',
      overlapRule:
        'Quando zonas se sobrepõem sobre um lote, áreas são normalizadas proporcionalmente para não exceder a área do lote e registradas na auditoria.',
      computableAreaRule:
        'Área construída computável é aceita exclusivamente de atributos confiáveis (ex.: BDGIS institucional). cotaMDS e área de projeção × pavimentos presumidos jamais são utilizados.',
      ibgeRule:
        'Indicadores IBGE 2022 são vinculados por bairro apenas como linha de base demográfica; potencial construtivo não é convertido automaticamente em população adicional.',
    },
    restrictionNotice: input.result.audit.buildingDataRestricted
      ? 'Este relatório foi gerado com dados institucionais restritos (BDGIS) mantidos apenas em sessão local. Não contém geometrias brutas restritas, apenas métricas agregadas e diagnósticos.'
      : 'Gerado exclusivamente com dados públicos da Prefeitura de Vitória (DadosAbertos / HubGeoweb).',
    audit: input.result.audit,
    totals: input.result.totals,
    parameterTable: input.parameterTable,
    scenariosSummary: (input.scenarios ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      mode: s.mode,
      createdAt: s.createdAt,
      scopeLabel: s.scopeLabel,
      totals: s.result.totals,
    })),
  };
}

export function exportUrbanAuditJson(input: UrbanCapacityExportInput) {
  const payload = buildUrbanAuditJsonPayload(input);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(input.projectName)}_auditoria_capacidade_urbanistica.json`,
  );
}

// ===========================================================================
// FASE 9.2.2 — EXPORTAÇÃO DA MATRIZ NORMATIVA E AUDITORIA
// ===========================================================================

export function exportNormativeMatrixJson(
  matrix: NormativeRulesMatrix,
  projectName?: string,
) {
  const blob = new Blob([JSON.stringify(matrix, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_matriz_normativa_${matrix.version}.json`,
  );
}

export function exportNormativeAuditJson(params: {
  matrix: NormativeRulesMatrix;
  audit: NormativeMatrixAuditReport;
  comparison?: NormativeMatrixComparison | null;
  projectName?: string;
}) {
  const payload = buildNormativeAuditJsonPayload(params);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(params.projectName)}_auditoria_normativa_${params.matrix.version}.json`,
  );
}

export function exportNormativeCsvTemplate(projectName?: string) {
  const csv = buildNormativeCsvTemplateText();
  const blob = new Blob([`\uFEFF${csv}`], {
    type: 'text/csv;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_modelo_matriz_normativa_vitoria.csv`,
  );
}

// ===========================================================================
// FASE 9.2.3 — EXPORTAÇÃO DA TABELA ANEXO 15 (AFASTAMENTOS) E AUDITORIA
// ===========================================================================

export function exportAnnex15TableJson(
  table: Annex15SetbackTable,
  projectName?: string,
) {
  const blob = new Blob([JSON.stringify(table, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_anexo15_afastamentos_${table.version}.json`,
  );
}

export function exportAnnex15TableCsv(
  table: Annex15SetbackTable,
  projectName?: string,
) {
  const csv = buildAnnex15CsvExportText(table);
  const blob = new Blob([`\uFEFF${csv}`], {
    type: 'text/csv;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_anexo15_afastamentos_${table.version}.csv`,
  );
}

export function exportAnnex15CsvTemplate(projectName?: string) {
  const csv = buildAnnex15CsvTemplateText();
  const blob = new Blob([`\uFEFF${csv}`], {
    type: 'text/csv;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_modelo_anexo15_afastamentos.csv`,
  );
}

export function exportAnnex15AuditJson(params: {
  table: Annex15SetbackTable;
  audit: Annex15AuditReport;
  comparison?: Annex15TableComparison | null;
  projectName?: string;
}) {
  const payload = buildAnnex15AuditJsonPayload(params);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(params.projectName)}_auditoria_anexo15_${params.table.version}.json`,
  );
}

// ===========================================================================
// FASE 9.2.4 — EXPORTAÇÃO DO DIAGNÓSTICO DE CONSOLIDAÇÃO DO ANEXO 9
// ===========================================================================

export function exportAnnex9ConsolidationJson(
  pkg: Annex9IndicesConsolidationPackage,
  projectName?: string,
) {
  const payload = buildAnnex9IndicesConsolidationExportPayload(pkg);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${safeUrbanFileBase(projectName)}_consolidacao_anexo9_revisao_v01.json`,
  );
}
