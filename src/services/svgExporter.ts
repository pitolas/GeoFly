import * as turf from '@turf/turf';
import type {Feature, Geometry, Position} from 'geojson';
import type {
  AccessibilityAnalysisResult,
  CoordinateSystem,
  DemSourceConfig,
  LineOfSightResult,
  SolarAnalysisSettings,
  SolarDailyTrajectoryResult,
  SolarPositionInfo,
  StudyAreaAnalysisResult,
  TopographicProfileResult,
  WalkingSpeedKmh,
} from '../types/geoarch';
import {
  ACCESSIBILITY_HIGHLIGHT_COLORS,
  RELIABILITY_STATUS_LABELS,
} from '../utils/accessibilityAnalysis';
import {formatCoordinates} from '../utils/crs';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function projectCoord(
  lng: number,
  lat: number,
  bbox: [number, number, number, number],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): [number, number] {
  const [minX, minY, maxX, maxY] = bbox;
  const midLatRad = (((minY + maxY) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));

  const spanX = Math.max(1e-6, (maxX - minX) * cosLat);
  const spanY = Math.max(1e-6, maxY - minY);

  const scale = Math.min((boxW - 32) / spanX, (boxH - 32) / spanY);
  const drawW = spanX * scale;
  const drawH = spanY * scale;
  const offsetX = boxX + (boxW - drawW) / 2;
  const offsetY = boxY + (boxH - drawH) / 2;

  const px = offsetX + (lng - minX) * cosLat * scale;
  const py = offsetY + (maxY - lat) * scale;
  return [Number(px.toFixed(2)), Number(py.toFixed(2))];
}

function ringToPath(
  ring: Position[],
  bbox: [number, number, number, number],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  close: boolean,
): string {
  if (ring.length === 0) return '';
  const cmds = ring.map((pt, idx) => {
    const [x, y] = projectCoord(pt[0], pt[1], bbox, boxX, boxY, boxW, boxH);
    return `${idx === 0 ? 'M' : 'L'}${x} ${y}`;
  });
  return close ? `${cmds.join(' ')} Z` : cmds.join(' ');
}

function geometryToSvgElements(
  feature: Feature<Geometry>,
  bbox: [number, number, number, number],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  fill: string,
  stroke: string,
  fillOpacity: number,
  strokeWidth: number,
): string {
  const g = feature.geometry;
  if (!g) return '';

  if (g.type === 'Polygon') {
    const d = g.coordinates
      .map((ring) => ringToPath(ring, bbox, boxX, boxY, boxW, boxH, true))
      .join(' ');
    return `<path d="${d}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeWidth}" fill-rule="evenodd" />`;
  }
  if (g.type === 'MultiPolygon') {
    const d = g.coordinates
      .flatMap((poly) => poly.map((ring) => ringToPath(ring, bbox, boxX, boxY, boxW, boxH, true)))
      .join(' ');
    return `<path d="${d}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeWidth}" fill-rule="evenodd" />`;
  }
  if (g.type === 'LineString') {
    const d = ringToPath(g.coordinates, bbox, boxX, boxY, boxW, boxH, false);
    return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`;
  }
  if (g.type === 'MultiLineString') {
    const d = g.coordinates
      .map((line) => ringToPath(line, bbox, boxX, boxY, boxW, boxH, false))
      .join(' ');
    return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`;
  }
  if (g.type === 'Point') {
    const [cx, cy] = projectCoord(
      g.coordinates[0],
      g.coordinates[1],
      bbox,
      boxX,
      boxY,
      boxW,
      boxH,
    );
    return `<circle cx="${cx}" cy="${cy}" r="3.2" fill="${fill}" stroke="#ffffff" stroke-width="0.9" />`;
  }
  return '';
}

function renderBarChartSection(
  title: string,
  rows: {label: string; valueText: string; ratio: number; color: string}[],
  x: number,
  y: number,
  w: number,
  emptyText: string,
): {svg: string; nextY: number} {
  let out = `<text x="${x}" y="${y}" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>`;
  let curY = y + 14;

  if (rows.length === 0) {
    out += `<rect x="${x}" y="${curY}" width="${w}" height="32" rx="4" fill="#f8fafc" stroke="#e2e8f0" />`;
    out += `<text x="${x + 12}" y="${curY + 20}" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#64748b">${escapeXml(emptyText)}</text>`;
    return {svg: out, nextY: curY + 52};
  }

  for (const row of rows.slice(0, 6)) {
    const barW = Math.max(4, Math.round(w * Math.min(1, Math.max(0, row.ratio))));
    out += `<text x="${x}" y="${curY + 11}" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">${escapeXml(row.label.slice(0, 38))}</text>`;
    out += `<text x="${x + w}" y="${curY + 11}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="11" fill="#0f172a">${escapeXml(row.valueText)}</text>`;
    out += `<rect x="${x}" y="${curY + 16}" width="${w}" height="7" rx="3" fill="#e2e8f0" />`;
    out += `<rect x="${x}" y="${curY + 16}" width="${barW}" height="7" rx="3" fill="${escapeXml(row.color)}" />`;
    curY += 32;
  }

  return {svg: out, nextY: curY + 16};
}

/**
 * Gera diagrama 100% vetorial SVG (sem imagens raster embutidas) da Área de Estudo e suas estatísticas.
 */
export function generateAreaAnalysisSvg(
  analysis: StudyAreaAnalysisResult,
  projectName: string,
  crs: CoordinateSystem,
): string {
  const width = 1120;
  const height = 860;
  const mapX = 32;
  const mapY = 104;
  const mapW = 500;
  const mapH = 540;

  const rawBbox = turf.bbox(analysis.studyAreaFeature);
  const bbox: [number, number, number, number] = [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]];

  // Ordenar geometrias recortadas por camada temática para desenho vetorial limpo
  const vegPaths: string[] = [];
  const otherPolyPaths: string[] = [];
  const buildingPaths: string[] = [];
  const roadPaths: string[] = [];
  const pointPaths: string[] = [];

  for (const f of analysis.clippedFeatures.features) {
    const domain = String(f.properties?._dominio_analise ?? 'other');
    if (f.geometry.type === 'Point') {
      const col = domain === 'vegetation' ? '#15803d' : '#7c3aed';
      pointPaths.push(geometryToSvgElements(f, bbox, mapX, mapY, mapW, mapH, col, '#ffffff', 0.95, 1));
    } else if (f.geometry.type === 'LineString' || f.geometry.type === 'MultiLineString') {
      roadPaths.push(geometryToSvgElements(f, bbox, mapX, mapY, mapW, mapH, 'none', '#475569', 0, 1.3));
    } else if (domain === 'buildings') {
      buildingPaths.push(geometryToSvgElements(f, bbox, mapX, mapY, mapW, mapH, '#0f766e', '#134e4a', 0.8, 0.7));
    } else if (domain === 'vegetation') {
      vegPaths.push(geometryToSvgElements(f, bbox, mapX, mapY, mapW, mapH, '#22c55e', '#15803d', 0.45, 0.8));
    } else {
      otherPolyPaths.push(geometryToSvgElements(f, bbox, mapX, mapY, mapW, mapH, '#94a3b8', '#64748b', 0.25, 0.7));
    }
  }

  const studyBoundarySvg = geometryToSvgElements(
    analysis.studyAreaFeature,
    bbox,
    mapX,
    mapY,
    mapW,
    mapH,
    '#0ea5e9',
    '#0369a1',
    0.08,
    2.2,
  );

  // Gráficos vetoriais da coluna direita
  const chartX = 568;
  const chartW = 520;
  let curY = 236;

  const luMax = analysis.landUse.categories[0]?.areaM2 || 1;
  const luRes = renderBarChartSection(
    'Uso e Ocupação do Solo (m² e % da área)',
    analysis.landUse.status === 'ok'
      ? analysis.landUse.categories.map((c) => ({
          label: c.label,
          valueText: `${(c.areaM2 ?? 0).toLocaleString('pt-BR', {maximumFractionDigits: 0})} m² (${c.percent ?? 0}%)`,
          ratio: (c.areaM2 ?? 0) / luMax,
          color: c.color,
        }))
      : [],
    chartX,
    curY,
    chartW,
    'Sem dados de uso do solo classificados nas camadas carregadas.',
  );
  curY = luRes.nextY;

  const roadMax = analysis.mobility.byClass[0]?.lengthM || 1;
  const roadRes = renderBarChartSection(
    'Mobilidade e Hierarquia Viária (m)',
    analysis.mobility.status === 'ok'
      ? analysis.mobility.byClass.map((r) => ({
          label: r.label,
          valueText: `${(r.lengthM ?? 0).toLocaleString('pt-BR', {maximumFractionDigits: 0})} m (${r.percent ?? 0}%)`,
          ratio: (r.lengthM ?? 0) / roadMax,
          color: r.color,
        }))
      : [],
    chartX,
    curY,
    chartW,
    'Sem dados viários carregados dentro do perímetro.',
  );
  curY = roadRes.nextY;

  const amMax = analysis.amenities.byCategory[0]?.count || 1;
  const amRes = renderBarChartSection(
    'Equipamentos Públicos por Categoria',
    analysis.amenities.status === 'ok'
      ? analysis.amenities.byCategory.map((a) => ({
          label: a.label,
          valueText: `${a.count} unid.`,
          ratio: a.count / amMax,
          color: a.color,
        }))
      : [],
    chartX,
    curY,
    chartW,
    'Sem dados de equipamentos públicos na área delimitada.',
  );

  const summary = analysis.territorialSummary;
  const centroidLabel = formatCoordinates(summary.centroid[0], summary.centroid[1], crs);
  const sourcesSummary =
    analysis.sourcesTrace.length > 0
      ? analysis.sourcesTrace.map((s) => `${s.layerName} (${s.sourceName})`).join(' · ')
      : 'Nenhuma camada vetorial ativa';

  const occText =
    analysis.buildings.status === 'ok'
      ? `${analysis.buildings.count} unid. · ${analysis.buildings.occupancyPercent}%`
      : 'Sem dados';
  const vegText =
    analysis.vegetation.status === 'ok'
      ? `${analysis.vegetation.greenAreaM2.toLocaleString('pt-BR', {maximumFractionDigits: 0})} m² (${analysis.vegetation.greenCoveragePercent}%)`
      : 'Sem dados';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />

  <!-- Cabeçalho Técnico -->
  <rect x="0" y="0" width="${width}" height="78" fill="#0f172a" />
  <text x="32" y="34" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700" fill="#ffffff">GeoVix — Análise Espacial da Área</text>
  <text x="32" y="56" font-family="JetBrains Mono, monospace" font-size="11" fill="#94a3b8">Projeto: ${escapeXml(projectName)} · Gerado em ${escapeXml(new Date(summary.computedAt).toLocaleString('pt-BR'))} · Centroide: ${escapeXml(centroidLabel)}</text>

  <!-- Quadro Esquerdo: Diagrama Vetorial Recortado -->
  <rect x="${mapX}" y="${mapY}" width="${mapW}" height="${mapH}" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />
  <g id="camada-outras-areas">${otherPolyPaths.join('\n')}</g>
  <g id="camada-vegetacao">${vegPaths.join('\n')}</g>
  <g id="camada-vias">${roadPaths.join('\n')}</g>
  <g id="camada-edificacoes">${buildingPaths.join('\n')}</g>
  <g id="camada-pontos">${pointPaths.join('\n')}</g>
  <g id="perimetro-estudo">${studyBoundarySvg}</g>

  <!-- Seta Norte Vetorial -->
  <g transform="translate(${mapX + mapW - 36}, ${mapY + 26})">
    <circle cx="0" cy="0" r="14" fill="#ffffff" stroke="#cbd5e1" />
    <polygon points="0,-9 4,5 0,2 -4,5" fill="#0f172a" />
    <text x="0" y="-11" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8" font-weight="700" fill="#0f172a">N</text>
  </g>

  <!-- Legenda do Diagrama -->
  <g transform="translate(${mapX}, ${mapY + mapH + 18})">
    <rect x="0" y="0" width="12" height="12" fill="#0ea5e9" fill-opacity="0.15" stroke="#0369a1" stroke-width="1.5" />
    <text x="18" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Perímetro</text>

    <rect x="92" y="0" width="12" height="12" fill="#0f766e" fill-opacity="0.8" />
    <text x="110" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Edificações</text>

    <rect x="195" y="0" width="12" height="12" fill="#22c55e" fill-opacity="0.5" stroke="#15803d" />
    <text x="213" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Vegetação</text>

    <line x1="292" y1="6" x2="312" y2="6" stroke="#475569" stroke-width="2" />
    <text x="318" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Sistema Viário</text>

    <circle cx="418" cy="6" r="4" fill="#7c3aed" />
    <text x="428" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Equipamentos</text>
  </g>

  <!-- Quadro Direito: Indicadores Territoriais -->
  <rect x="${chartX}" y="104" width="${chartW}" height="106" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
  <text x="${chartX + 16}" y="128" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700" fill="#0f172a">Resumo Territorial da Área Delimitada</text>
  <text x="${chartX + 16}" y="150" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Área: ${summary.areaM2.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m² (${summary.areaHa.toFixed(3)} ha · ${summary.areaKm2.toFixed(4)} km²)</text>
  <text x="${chartX + 16}" y="168" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Perímetro: ${summary.perimeterM.toLocaleString('pt-BR', {maximumFractionDigits: 1})} m · Vias: ${analysis.mobility.status === 'ok' ? `${analysis.mobility.totalLengthKm.toFixed(2)} km` : 'Sem dados'}</text>
  <text x="${chartX + 16}" y="186" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Edificações (união): ${occText} · Cobertura verde: ${vegText}</text>

  <!-- Gráficos de Barras Vetoriais -->
  <g id="graficos-analise">
    ${luRes.svg}
    ${roadRes.svg}
    ${amRes.svg}
  </g>

  <!-- Rodapé de Fontes e Nota Metodológica -->
  <line x1="32" y1="${height - 62}" x2="${width - 32}" y2="${height - 62}" stroke="#e2e8f0" />
  <text x="32" y="${height - 42}" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#475569">Fontes analisadas: ${escapeXml(sourcesSummary.slice(0, 145))}</text>
  <text x="32" y="${height - 24}" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#64748b">Metodologia: Recorte espacial exato via Turf.js (interseção poligonal, divisão viária na fronteira e pontos internos/fronteira). Sem presunção para áreas não classificadas.</text>
</svg>`;
}

/**
 * Gera diagrama vetorial SVG 100% editável com síntese da Análise de Acessibilidade Territorial.
 */
export function generateAccessibilitySvg(
  analysis: AccessibilityAnalysisResult,
  projectName: string,
  crs: CoordinateSystem,
  activeSpeedKmh?: WalkingSpeedKmh,
): string {
  const width = 1120;
  const height = 880;
  const mapX = 32;
  const mapY = 104;
  const mapW = 500;
  const mapH = 540;

  const speed = activeSpeedKmh && analysis.scenarios[activeSpeedKmh]
    ? activeSpeedKmh
    : analysis.primarySpeedKmh;
  const sc = analysis.scenarios[speed] ?? Object.values(analysis.scenarios)[0];

  const bbox = analysis.unionBbox;
  const unionPath = geometryToSvgElements(
    analysis.union15MinFeature,
    bbox,
    mapX,
    mapY,
    mapW,
    mapH,
    '#0ea5e9',
    '#0369a1',
    0.1,
    2.0,
  );

  const equipPointsSvg = analysis.equipments
    .slice(0, 800)
    .map((eq) => {
      const col = ACCESSIBILITY_HIGHLIGHT_COLORS[eq.category];
      const ptFeat: Feature<Geometry> = eq.centroid
        ? {
            type: 'Feature',
            properties: {},
            geometry: {type: 'Point', coordinates: eq.centroid},
          }
        : eq.feature;
      return geometryToSvgElements(ptFeat, bbox, mapX, mapY, mapW, mapH, col, '#ffffff', 0.95, 1);
    })
    .join('\n');

  const originFeat: Feature<Geometry> = {
    type: 'Feature',
    properties: {},
    geometry: {type: 'Point', coordinates: analysis.origin},
  };
  const [ox, oy] = projectCoord(
    analysis.origin[0],
    analysis.origin[1],
    bbox,
    mapX,
    mapY,
    mapW,
    mapH,
  );
  const originSvg = `${geometryToSvgElements(originFeat, bbox, mapX, mapY, mapW, mapH, '#0f172a', '#ffffff', 1, 1.5)}<circle cx="${ox}" cy="${oy}" r="7" fill="none" stroke="#0f172a" stroke-width="1.5" />`;

  const chartX = 568;
  const chartW = 520;
  let curY = 236;

  const equipRows = sc
    ? [
        {
          label: 'Educação (até 15 min)',
          valueText:
            sc.educacao.status === 'source-unavailable'
              ? 'Fonte indisponível'
              : `${sc.educacao.cumulative[15]} unid.`,
          ratio: sc.educacao.cumulative[15],
          color: ACCESSIBILITY_HIGHLIGHT_COLORS.educacao,
        },
        {
          label: 'Saúde (até 15 min)',
          valueText:
            sc.saude.status === 'source-unavailable'
              ? 'Fonte indisponível'
              : `${sc.saude.cumulative[15]} unid.`,
          ratio: sc.saude.cumulative[15],
          color: ACCESSIBILITY_HIGHLIGHT_COLORS.saude,
        },
        {
          label: 'Assistência social (até 15 min)',
          valueText:
            sc.assistencia.status === 'source-unavailable'
              ? 'Fonte indisponível'
              : `${sc.assistencia.cumulative[15]} unid.`,
          ratio: sc.assistencia.cumulative[15],
          color: ACCESSIBILITY_HIGHLIGHT_COLORS.assistencia,
        },
        {
          label: 'Outros equipamentos (até 15 min)',
          valueText:
            sc.outrosEquipamentos.status === 'source-unavailable'
              ? 'Fonte indisponível'
              : `${sc.outrosEquipamentos.cumulative[15]} unid.`,
          ratio: sc.outrosEquipamentos.cumulative[15],
          color: ACCESSIBILITY_HIGHLIGHT_COLORS.outros_equipamentos,
        },
        {
          label: 'Pontos de ônibus (até 15 min)',
          valueText:
            sc.pontosOnibus.status === 'source-unavailable'
              ? 'Fonte indisponível'
              : `${sc.pontosOnibus.cumulative[15]} unid.`,
          ratio: sc.pontosOnibus.cumulative[15],
          color: ACCESSIBILITY_HIGHLIGHT_COLORS.pontos_onibus,
        },
      ]
    : [];

  const maxEquip = Math.max(1, ...equipRows.map((r) => r.ratio));
  const equipRes = renderBarChartSection(
    `Equipamentos Alcançados até 15 min (${speed.toFixed(1).replace('.', ',')} km/h)`,
    equipRows.map((r) => ({...r, ratio: r.ratio / maxEquip})),
    chartX,
    curY,
    chartW,
    'Sem equipamentos alcançados ou fontes indisponíveis.',
  );
  curY = equipRes.nextY;

  const bandRows = sc
    ? ([5, 10, 15] as const).map((m) => {
        const totalBand =
          sc.educacao.cumulative[m] +
          sc.saude.cumulative[m] +
          sc.assistencia.cumulative[m] +
          sc.outrosEquipamentos.cumulative[m] +
          sc.pontosOnibus.cumulative[m];
        return {
          label: `Até ${m} minutos (${sc.reachableAreaHa[m].toFixed(2)} ha)`,
          valueText: `${totalBand} equip. · ${sc.edificacoes.cumulative[m].count} edif.`,
          ratio: totalBand,
          color: m === 5 ? '#0f766e' : m === 10 ? '#0284c7' : '#d97706',
        };
      })
    : [];
  const maxBand = Math.max(1, ...bandRows.map((r) => r.ratio));
  const bandRes = renderBarChartSection(
    'Progressão Cumulativa por Faixa de Caminhada (5, 10, 15 min)',
    bandRows.map((r) => ({...r, ratio: r.ratio / maxBand})),
    chartX,
    curY,
    chartW,
    'Sem bandas de caminhada disponíveis.',
  );

  const originLabel = formatCoordinates(analysis.origin[0], analysis.origin[1], crs);
  const statusLabel = RELIABILITY_STATUS_LABELS[analysis.overallStatus];
  const criterionLabel =
    analysis.criterion === 'intersects'
      ? 'Interseção geométrica'
      : analysis.criterion === 'centroid'
        ? 'Centroide dentro'
        : 'Integralmente contida';
  const sourcesSummary = analysis.traceability
    .map((t) => `${t.layerName} (${t.status})`)
    .join(' · ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />

  <rect x="0" y="0" width="${width}" height="78" fill="#0f172a" />
  <text x="32" y="34" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700" fill="#ffffff">GeoVix — Acessibilidade Territorial (Isócronas)</text>
  <text x="32" y="56" font-family="JetBrains Mono, monospace" font-size="11" fill="#94a3b8">Projeto: ${escapeXml(projectName)} · Origem: ${escapeXml(originLabel)} · Critério: ${escapeXml(criterionLabel)} · Status: ${escapeXml(statusLabel)}</text>

  <rect x="${mapX}" y="${mapY}" width="${mapW}" height="${mapH}" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />
  <g id="isocrona-uniao-15min">${unionPath}</g>
  <g id="equipamentos-alcancados">${equipPointsSvg}</g>
  <g id="ponto-origem">${originSvg}</g>

  <g transform="translate(${mapX + mapW - 36}, ${mapY + 26})">
    <circle cx="0" cy="0" r="14" fill="#ffffff" stroke="#cbd5e1" />
    <polygon points="0,-9 4,5 0,2 -4,5" fill="#0f172a" />
    <text x="0" y="-11" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8" font-weight="700" fill="#0f172a">N</text>
  </g>

  <g transform="translate(${mapX}, ${mapY + mapH + 18})">
    <circle cx="6" cy="6" r="4.5" fill="${ACCESSIBILITY_HIGHLIGHT_COLORS.educacao}" />
    <text x="16" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Educação</text>
    <circle cx="88" cy="6" r="4.5" fill="${ACCESSIBILITY_HIGHLIGHT_COLORS.saude}" />
    <text x="98" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Saúde</text>
    <circle cx="152" cy="6" r="4.5" fill="${ACCESSIBILITY_HIGHLIGHT_COLORS.assistencia}" />
    <text x="162" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Assistência</text>
    <circle cx="242" cy="6" r="4.5" fill="${ACCESSIBILITY_HIGHLIGHT_COLORS.outros_equipamentos}" />
    <text x="252" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Outros</text>
    <circle cx="308" cy="6" r="4.5" fill="${ACCESSIBILITY_HIGHLIGHT_COLORS.pontos_onibus}" />
    <text x="318" y="10" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="#334155">Ônibus</text>
  </g>

  <rect x="${chartX}" y="104" width="${chartW}" height="106" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
  <text x="${chartX + 16}" y="128" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700" fill="#0f172a">Síntese Territorial (${speed.toFixed(1).replace('.', ',')} km/h)</text>
  <text x="${chartX + 16}" y="150" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Área alcançável 15 min: ${sc ? sc.reachableAreaHa[15].toFixed(2) : '0.00'} ha · Lotes: ${sc ? (sc.lotes.status === 'source-unavailable' ? 'Indisponível' : sc.lotes.cumulative[15].count) : '-'}</text>
  <text x="${chartX + 16}" y="168" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Edificações (implantação): ${sc ? (sc.edificacoes.status === 'source-unavailable' ? 'Indisponível' : `${sc.edificacoes.cumulative[15].count} unid. (${sc.edificacoes.cumulative[15].unionAreaHa.toFixed(2)} ha)`) : '-'}</text>
  <text x="${chartX + 16}" y="186" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Arborização: ${sc ? (sc.vegetacao.treesStatus === 'source-unavailable' ? 'Indisponível' : `${sc.vegetacao.cumulative[15].treePointCount} árv.`) : '-'} · Vias: ${sc ? (sc.mobilidade.roadsStatus === 'source-unavailable' ? 'Indisponível' : `${sc.mobilidade.cumulative[15].roadLengthKm.toFixed(2)} km`) : '-'}</text>

  <g id="graficos-acessibilidade">
    ${equipRes.svg}
    ${bandRes.svg}
  </g>

  <line x1="32" y1="${height - 84}" x2="${width - 32}" y2="${height - 84}" stroke="#e2e8f0" />
  <text x="32" y="${height - 64}" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#475569">Fontes consultadas: ${escapeXml(sourcesSummary.slice(0, 145))}</text>
  <text x="32" y="${height - 46}" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#64748b">População atendida (IBGE 2022): ${escapeXml(analysis.populationReadiness.status === 'not-available' ? 'Informação não disponível (aguardando grade/setores censitários para interpolação).' : '')}</text>
  <text x="32" y="${height - 28}" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#64748b">Limitações: Área de implantação ≠ área construída; interseção viária não garante caminhabilidade/calçadas; recorte geométrico exato sem dupla contagem.</text>
</svg>`;
}

export function generateTopographicProfileSvg(
  profile: TopographicProfileResult,
  projectName: string,
): string {
  const width = 1120;
  const height = 580;
  const plotX = 88;
  const plotY = 128;
  const plotW = 980;
  const plotH = 276;

  const {stats, samples, source} = profile;
  const totalDist = Math.max(1, stats.totalDistanceMeters);
  const validSamples = samples.filter((s) => s.elevationMeters !== null);

  const rawMin = stats.minElevationMeters ?? 0;
  const rawMax = stats.maxElevationMeters ?? 10;
  const pad = Math.max(2, (rawMax - rawMin) * 0.14);
  const minY = Math.floor(rawMin - pad);
  const maxY = Math.ceil(rawMax + pad);
  const spanY = Math.max(1, maxY - minY);

  const mapX = (dist: number) => plotX + (dist / totalDist) * plotW;
  const mapY = (elev: number) => plotY + plotH - ((elev - minY) / spanY) * plotH;

  // Segmentos contínuos evitando inventar ligação sobre lacunas nulas
  const segments: Array<typeof samples> = [];
  let currentSeg: typeof samples = [];
  for (const s of samples) {
    if (s.elevationMeters !== null) {
      currentSeg.push(s);
    } else if (currentSeg.length > 0) {
      segments.push(currentSeg);
      currentSeg = [];
    }
  }
  if (currentSeg.length > 0) segments.push(currentSeg);

  const groundPathsSvg = segments
    .map((seg) => {
      if (seg.length === 0) return '';
      const linePts = seg
        .map((pt) => `${mapX(pt.distanceMeters).toFixed(2)},${mapY(pt.elevationMeters!).toFixed(2)}`)
        .join(' ');
      const firstX = mapX(seg[0].distanceMeters).toFixed(2);
      const lastX = mapX(seg[seg.length - 1].distanceMeters).toFixed(2);
      const baseY = (plotY + plotH).toFixed(2);
      const areaD = `M ${firstX},${baseY} L ${linePts.replace(/ /g, ' L ')} L ${lastX},${baseY} Z`;
      return `
        <path d="${areaD}" fill="url(#terrainCutFill)" opacity="0.88" />
        <polyline points="${linePts}" fill="none" stroke="#b45309" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />
      `;
    })
    .join('');

  // Interseções de edificações preparadas quando houver cota real informada
  const bldgSectionSvg = profile.buildingIntersectionPrep.segments
    .map((b) => {
      if (b.groundElevationM === null || b.roofElevationM === null) return '';
      const x1 = mapX(b.startDistanceM);
      const x2 = Math.max(x1 + 3, mapX(b.endDistanceM));
      const yBase = mapY(b.groundElevationM);
      const yTop = mapY(b.roofElevationM);
      const rectH = Math.max(2, yBase - yTop);
      return `<rect x="${x1.toFixed(1)}" y="${yTop.toFixed(1)}" width="${(x2 - x1).toFixed(1)}" height="${rectH.toFixed(1)}" fill="#0f766e" fill-opacity="0.35" stroke="#0f766e" stroke-width="1.2" />`;
    })
    .join('');

  const yTicks = 5;
  const gridYSvg = Array.from({length: yTicks + 1}, (_, idx) => {
    const val = minY + (spanY * idx) / yTicks;
    const py = mapY(val);
    return `
      <line x1="${plotX}" y1="${py.toFixed(1)}" x2="${plotX + plotW}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="4 4" />
      <text x="${plotX - 10}" y="${(py + 4).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="11" fill="#475569">${val.toFixed(1)} m</text>
    `;
  }).join('');

  const xTicks = 6;
  const gridXSvg = Array.from({length: xTicks + 1}, (_, idx) => {
    const dist = (totalDist * idx) / xTicks;
    const px = mapX(dist);
    const label = dist >= 1000 ? `${(dist / 1000).toFixed(2)} km` : `${Math.round(dist)} m`;
    return `
      <line x1="${px.toFixed(1)}" y1="${plotY}" x2="${px.toFixed(1)}" y2="${plotY + plotH}" stroke="#f1f5f9" />
      <text x="${px.toFixed(1)}" y="${plotY + plotH + 20}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" fill="#475569">${label}</text>
    `;
  }).join('');

  const fmtElev = (v: number | null) => (v !== null ? `${v.toFixed(1)} m` : 'Indisponível');
  const fmtPct = (v: number | null) => (v !== null ? `${v.toFixed(1)}%` : 'Indisponível');
  const distText =
    stats.totalDistanceMeters >= 1000
      ? `${(stats.totalDistanceMeters / 1000).toFixed(2)} km (${Math.round(stats.totalDistanceMeters)} m)`
      : `${stats.totalDistanceMeters.toFixed(1)} m`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="terrainCutFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#d97706" stop-opacity="0.45" />
      <stop offset="100%" stop-color="#fef3c7" stop-opacity="0.22" />
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />

  <rect x="0" y="0" width="${width}" height="82" fill="#0f172a" />
  <text x="32" y="34" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700" fill="#ffffff">GeoVix — Perfil Topográfico e Seção Transversal do Terreno</text>
  <text x="32" y="58" font-family="JetBrains Mono, monospace" font-size="11" fill="#cbd5e1">Projeto: ${escapeXml(projectName)} · Fonte: ${escapeXml(source.name)} (${escapeXml(source.modelKind)}) · Passo: ${profile.effectiveSampleIntervalMeters} m</text>

  <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />
  ${gridYSvg}
  ${gridXSvg}
  ${
    validSamples.length > 0
      ? `${groundPathsSvg}${bldgSectionSvg}`
      : `<text x="${plotX + plotW / 2}" y="${plotY + plotH / 2}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="15" font-weight="600" fill="#b91c1c">Altitude indisponível na fonte altimétrica para este traçado</text>`
  }
  <line x1="${plotX}" y1="${plotY + plotH}" x2="${plotX + plotW}" y2="${plotY + plotH}" stroke="#64748b" stroke-width="1.5" />

  <text x="${plotX + plotW / 2}" y="${plotY + plotH + 42}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="12" font-weight="600" fill="#334155">Distância acumulada ao longo do perfil</text>

  <rect x="32" y="458" width="${width - 64}" height="102" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
  <text x="48" y="482" font-family="JetBrains Mono, monospace" font-size="11.5" font-weight="700" fill="#0f172a">Extensão: ${escapeXml(distText)}  |  Mín: ${escapeXml(fmtElev(stats.minElevationMeters))}  |  Máx: ${escapeXml(fmtElev(stats.maxElevationMeters))}  |  Amplitude: ${escapeXml(fmtElev(stats.elevationRangeMeters))}</text>
  <text x="48" y="504" font-family="JetBrains Mono, monospace" font-size="11.5" fill="#334155">Subida acumulada: ${escapeXml(fmtElev(stats.totalAscentMeters))}  |  Descida acumulada: ${escapeXml(fmtElev(stats.totalDescentMeters))}  |  Declividade média: ${escapeXml(fmtPct(stats.avgSlopePct))}  |  Declividade máx.: ${escapeXml(fmtPct(stats.maxSlopePct))}</text>
  <text x="48" y="528" font-family="Plus Jakarta Sans, sans-serif" font-size="10.5" fill="#475569">SRC Horizontal: ${escapeXml(profile.crsHorizontal)} · Referência Vertical: ${escapeXml(profile.crsVertical)} · Resolução DEM aprox.: ${profile.effectiveResolutionMeters ? `${profile.effectiveResolutionMeters} m` : 'Indisponível'}</text>
  <text x="48" y="546" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#64748b">Atribuição e limitações: ${escapeXml(source.attribution)} — ${escapeXml(source.limitations.slice(0, 120))}</text>
</svg>`;
}

/**
 * Gera diagrama vetorial editável SVG da trajetória solar diária (carta polar estereográfica +
 * curva de elevação solar 0h–24h) com metadados completos da simulação.
 */
export function generateSolarTrajectorySvg(params: {
  projectName: string;
  solarSettings: SolarAnalysisSettings;
  position: SolarPositionInfo;
  trajectory: SolarDailyTrajectoryResult;
  activeDemSource: DemSourceConfig | null;
  referenceLabel: string;
}): string {
  const {projectName, solarSettings, position, trajectory, activeDemSource, referenceLabel} =
    params;

  const width = 1120;
  const height = 640;

  // 1. Carta polar à esquerda (centro cx=270, cy=325, R=185)
  const cx = 270;
  const cy = 325;
  const R = 185;
  const polarToXY = (azNorthDeg: number, altDeg: number): [number, number] => {
    const r = R * ((90 - Math.max(0, Math.min(90, altDeg))) / 90);
    const rad = (azNorthDeg * Math.PI) / 180;
    return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
  };

  const dayPoints = trajectory.points.filter((p) => p.isAboveHorizon);
  const polarArcPath =
    dayPoints.length >= 2
      ? dayPoints
          .map((p, idx) => {
            const [px, py] = polarToXY(p.azimuthNorthDeg, p.altitudeDeg);
            return `${idx === 0 ? 'M' : 'L'}${px.toFixed(2)},${py.toFixed(2)}`;
          })
          .join(' ')
      : '';

  const [sunPx, sunPy] = polarToXY(position.azimuthNorthDeg, Math.max(0, position.altitudeDeg));
  const [srPx, srPy] = trajectory.sunrisePoint
    ? polarToXY(trajectory.sunrisePoint.azimuthNorthDeg, 0)
    : [0, 0];
  const [ssPx, ssPy] = trajectory.sunsetPoint
    ? polarToXY(trajectory.sunsetPoint.azimuthNorthDeg, 0)
    : [0, 0];
  const [noonPx, noonPy] = trajectory.solarNoonPoint
    ? polarToXY(
        trajectory.solarNoonPoint.azimuthNorthDeg,
        Math.max(0, trajectory.solarNoonPoint.altitudeDeg),
      )
    : [0, 0];

  // Seta discreta de direção da sombra na carta polar quando o Sol está acima do horizonte
  const shadowEndX = cx + position.shadowVectorThree.x * 75;
  const shadowEndY = cy + position.shadowVectorThree.z * 75;

  // 2. Gráfico temporal de altura solar à direita (x=540..1070, y=130..440)
  const plotX = 550;
  const plotY = 135;
  const plotW = 520;
  const plotH = 305;
  const minAlt = -30;
  const maxAlt = 90;
  const mapTimeX = (min: number) => plotX + (min / 1440) * plotW;
  const mapAltY = (alt: number) =>
    plotY + ((maxAlt - Math.max(minAlt, Math.min(maxAlt, alt))) / (maxAlt - minAlt)) * plotH;

  const curvePts = trajectory.points
    .map((p) => `${mapTimeX(p.timeMinutes).toFixed(1)},${mapAltY(p.altitudeDeg).toFixed(1)}`)
    .join(' ');
  const horizonY = mapAltY(0);
  const curTimeX = mapTimeX(solarSettings.timeMinutes);
  const curAltY = mapAltY(position.altitudeDeg);

  const terrainDesc = activeDemSource
    ? `${activeDemSource.name} (${activeDemSource.modelKind}, ~${activeDemSource.nominalResolutionMeters} m)`
    : 'Superfície plana sem DEM/MDT';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
  <rect x="0" y="0" width="${width}" height="82" fill="#0f172a" />
  <text x="32" y="34" font-family="Plus Jakarta Sans, sans-serif" font-size="20" font-weight="700" fill="#ffffff">GeoVix — Análise Solar e Trajetória Aparente do Sol</text>
  <text x="32" y="58" font-family="JetBrains Mono, monospace" font-size="11" fill="#cbd5e1">Projeto: ${escapeXml(projectName)} · Data: ${escapeXml(position.localDateStr)} · Hora: ${escapeXml(position.localTimeStr)} (${escapeXml(position.timeZone)})</text>

  <!-- Carta Polar Azimutal -->
  <text x="${cx}" y="116" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700" fill="#0f172a">Carta Solar Azimutal (Projeção Polar Equidistante)</text>
  <circle cx="${cx}" cy="${cy}" r="${R}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5" />
  <circle cx="${cx}" cy="${cy}" r="${(R * 60 / 90).toFixed(1)}" fill="none" stroke="#cbd5e1" stroke-dasharray="4 4" />
  <circle cx="${cx}" cy="${cy}" r="${(R * 30 / 90).toFixed(1)}" fill="none" stroke="#cbd5e1" stroke-dasharray="4 4" />
  <line x1="${cx - R}" y1="${cy}" x2="${cx + R}" y2="${cy}" stroke="#cbd5e1" />
  <line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy + R}" stroke="#cbd5e1" />
  <text x="${cx}" y="${cy - R - 8}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#0f766e">N (0°)</text>
  <text x="${cx + R + 14}" y="${cy + 4}" text-anchor="start" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#475569">L (90°)</text>
  <text x="${cx}" y="${cy + R + 16}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#475569">S (180°)</text>
  <text x="${cx - R - 14}" y="${cy + 4}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#475569">O (270°)</text>
  <text x="${cx + 4}" y="${cy - (R * 60 / 90) + 12}" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#64748b">30°</text>
  <text x="${cx + 4}" y="${cy - (R * 30 / 90) + 12}" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#64748b">60°</text>

  ${polarArcPath ? `<path d="${polarArcPath}" fill="none" stroke="#f59e0b" stroke-width="3" stroke-linecap="round" />` : ''}
  ${trajectory.sunrisePoint ? `<circle cx="${srPx.toFixed(1)}" cy="${srPy.toFixed(1)}" r="5" fill="#fb923c" stroke="#ffffff" stroke-width="1.5" />` : ''}
  ${trajectory.sunsetPoint ? `<circle cx="${ssPx.toFixed(1)}" cy="${ssPy.toFixed(1)}" r="5" fill="#ea580c" stroke="#ffffff" stroke-width="1.5" />` : ''}
  ${trajectory.solarNoonPoint && trajectory.solarNoonPoint.isAboveHorizon ? `<circle cx="${noonPx.toFixed(1)}" cy="${noonPy.toFixed(1)}" r="4.5" fill="#eab308" stroke="#ffffff" stroke-width="1.5" />` : ''}
  ${
    position.isAboveHorizon
      ? `<line x1="${sunPx.toFixed(1)}" y1="${sunPy.toFixed(1)}" x2="${cx}" y2="${cy}" stroke="#f59e0b" stroke-width="1.6" stroke-dasharray="4 3" />
         <line x1="${cx}" y1="${cy}" x2="${shadowEndX.toFixed(1)}" y2="${shadowEndY.toFixed(1)}" stroke="#1e293b" stroke-width="2.2" />
         <circle cx="${sunPx.toFixed(1)}" cy="${sunPy.toFixed(1)}" r="7.5" fill="#facc15" stroke="#b45309" stroke-width="2" />`
      : `<circle cx="${sunPx.toFixed(1)}" cy="${sunPy.toFixed(1)}" r="6" fill="#64748b" stroke="#0f172a" stroke-width="1.5" />`
  }

  <!-- Curva Horária de Altura Solar -->
  <text x="${plotX + plotW / 2}" y="116" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700" fill="#0f172a">Altura Solar ao Longo do Dia (Hora Local)</text>
  <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />
  ${[-30, 0, 30, 60, 90]
    .map((alt) => {
      const y = mapAltY(alt);
      const isHor = alt === 0;
      return `<line x1="${plotX}" y1="${y.toFixed(1)}" x2="${plotX + plotW}" y2="${y.toFixed(1)}" stroke="${isHor ? '#0f172a' : '#e2e8f0'}" stroke-width="${isHor ? 1.5 : 1}" />
              <text x="${plotX - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10" fill="#475569">${alt}°</text>`;
    })
    .join('')}
  ${[0, 360, 720, 1080, 1440]
    .map((m) => {
      const x = mapTimeX(m);
      const lbl = `${String(m / 60).padStart(2, '0')}:00`;
      return `<line x1="${x.toFixed(1)}" y1="${plotY}" x2="${x.toFixed(1)}" y2="${plotY + plotH}" stroke="#e2e8f0" />
              <text x="${x.toFixed(1)}" y="${plotY + plotH + 16}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="#475569">${lbl}</text>`;
    })
    .join('')}
  <line x1="${plotX}" y1="${horizonY.toFixed(1)}" x2="${plotX + plotW}" y2="${horizonY.toFixed(1)}" stroke="#334155" stroke-width="1.5" />
  <polyline points="${curvePts}" fill="none" stroke="#d97706" stroke-width="2.5" stroke-linejoin="round" />
  <line x1="${curTimeX.toFixed(1)}" y1="${plotY}" x2="${curTimeX.toFixed(1)}" y2="${plotY + plotH}" stroke="#0f766e" stroke-dasharray="4 3" stroke-width="1.5" />
  <circle cx="${curTimeX.toFixed(1)}" cy="${curAltY.toFixed(1)}" r="6" fill="${position.isAboveHorizon ? '#facc15' : '#64748b'}" stroke="#0f172a" stroke-width="1.5" />

  <!-- Quadro de Metadados Técnicos -->
  <rect x="32" y="516" width="${width - 64}" height="106" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
  <text x="48" y="540" font-family="JetBrains Mono, monospace" font-size="11.5" font-weight="700" fill="#0f172a">Azimute (Norte): ${position.azimuthNorthDeg.toFixed(1)}° (${escapeXml(position.azimuthCardinal)})  |  Altura Solar: ${position.altitudeDeg.toFixed(1)}°  |  Nascer: ${escapeXml(position.sunriseTimeStr ?? 'N/A')}  |  Pôr: ${escapeXml(position.sunsetTimeStr ?? 'N/A')}  |  Duração: ${escapeXml(position.dayDurationStr ?? 'N/A')}</text>
  <text x="48" y="562" font-family="JetBrains Mono, monospace" font-size="11" fill="#334155">Coordenadas: ${position.lat.toFixed(5)}°, ${position.lng.toFixed(5)}° (${escapeXml(referenceLabel)})  |  Modo 3D: ${solarSettings.explodedSolarMode === 'geographic' ? 'Análise Geográfica' : 'Apresentação Explodida (ilustrativo)'}</text>
  <text x="48" y="584" font-family="Plus Jakarta Sans, sans-serif" font-size="10.5" fill="#475569">Fonte do terreno: ${escapeXml(terrainDesc)}  |  Motor astronômico: SunCalc (WGS84 / SIRGAS 2000 UTM 24S)</text>
  <text x="48" y="604" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#64748b">Limitações: edificações sem altura permanecem planas; radiação kWh/m² não estimada sem dados meteorológicos locais.</text>
</svg>`;
}

export function generateLosProfileSvg(
  los: LineOfSightResult,
  projectName = 'GeoVix',
): string {
  const width = 1080;
  const height = 560;
  const plotX = 78;
  const plotY = 104;
  const plotW = 940;
  const plotH = 290;

  const validTerrain = los.samples
    .map((s) => s.terrainElevationMeters)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const sightValues = los.samples
    .map((s) => s.sightlineElevationMeters)
    .filter((v) => Number.isFinite(v));

  const allVals = [...validTerrain, ...sightValues];
  const minRaw = allVals.length > 0 ? Math.min(...allVals) : 0;
  const maxRaw = allVals.length > 0 ? Math.max(...allVals) : 50;
  const pad = Math.max(4, (maxRaw - minRaw) * 0.14);
  const yMin = minRaw - pad;
  const yMax = maxRaw + pad;
  const ySpan = Math.max(1, yMax - yMin);
  const maxDist = Math.max(1, los.horizontalDistanceMeters);

  const mapX = (d: number) => plotX + (d / maxDist) * plotW;
  const mapY = (z: number) => plotY + ((yMax - z) / ySpan) * plotH;

  // Polígono e linha do terreno
  const terrainSegs: string[] = [];
  const fillPaths: string[] = [];
  let curPts: Array<[number, number]> = [];
  const flushTerrain = () => {
    if (curPts.length >= 2) {
      const lineCmds = curPts
        .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
        .join(' ');
      terrainSegs.push(`<path d="${lineCmds}" fill="none" stroke="#92400e" stroke-width="2.4" />`);
      const baseY = plotY + plotH;
      const areaCmds = `${lineCmds} L${curPts[curPts.length - 1][0].toFixed(1)},${baseY} L${curPts[0][0].toFixed(1)},${baseY} Z`;
      fillPaths.push(`<path d="${areaCmds}" fill="#fde68a" fill-opacity="0.45" />`);
    }
    curPts = [];
  };
  for (const s of los.samples) {
    if (s.terrainElevationMeters === null) {
      flushTerrain();
    } else {
      curPts.push([mapX(s.distanceMeters), mapY(s.terrainElevationMeters)]);
    }
  }
  flushTerrain();

  // Raio da linha de visada (verde até a 1ª obstrução, vermelho após)
  const obsDist = los.firstObstruction?.distanceFromObserverMeters ?? null;
  const raySamples = los.samples.filter((s) => Number.isFinite(s.sightlineElevationMeters));
  let rayVisibleSvg = '';
  let rayObstructedSvg = '';
  if (raySamples.length >= 2) {
    if (los.status === 'indeterminate') {
      const pts = raySamples
        .map((s) => `${mapX(s.distanceMeters).toFixed(1)},${mapY(s.sightlineElevationMeters).toFixed(1)}`)
        .join(' ');
      rayObstructedSvg = `<polyline points="${pts}" fill="none" stroke="#64748b" stroke-width="2.4" stroke-dasharray="6 4" />`;
    } else if (obsDist !== null) {
      const visPts = raySamples
        .filter((s) => s.distanceMeters <= obsDist + 0.01)
        .map((s) => `${mapX(s.distanceMeters).toFixed(1)},${mapY(s.sightlineElevationMeters).toFixed(1)}`)
        .join(' ');
      const obsPts = raySamples
        .filter((s) => s.distanceMeters >= obsDist - 0.01)
        .map((s) => `${mapX(s.distanceMeters).toFixed(1)},${mapY(s.sightlineElevationMeters).toFixed(1)}`)
        .join(' ');
      if (visPts) {
        rayVisibleSvg = `<polyline points="${visPts}" fill="none" stroke="#16a34a" stroke-width="2.6" />`;
      }
      if (obsPts) {
        rayObstructedSvg = `<polyline points="${obsPts}" fill="none" stroke="#dc2626" stroke-width="2.6" stroke-dasharray="5 3" />`;
      }
    } else {
      const pts = raySamples
        .map((s) => `${mapX(s.distanceMeters).toFixed(1)},${mapY(s.sightlineElevationMeters).toFixed(1)}`)
        .join(' ');
      rayVisibleSvg = `<polyline points="${pts}" fill="none" stroke="#16a34a" stroke-width="2.6" />`;
    }
  }

  let obsMarkerSvg = '';
  if (los.firstObstruction) {
    const ox = mapX(los.firstObstruction.distanceFromObserverMeters);
    const oyTerrain = mapY(los.firstObstruction.terrainElevationMeters);
    const oyRay = mapY(los.firstObstruction.sightlineElevationMeters);
    obsMarkerSvg = `
      <line x1="${ox.toFixed(1)}" y1="${oyTerrain.toFixed(1)}" x2="${ox.toFixed(1)}" y2="${oyRay.toFixed(1)}" stroke="#f59e0b" stroke-width="2.5" />
      <circle cx="${ox.toFixed(1)}" cy="${oyRay.toFixed(1)}" r="6" fill="#dc2626" stroke="#fde047" stroke-width="2.2" />
      <text x="${Math.min(plotX + plotW - 150, ox + 8).toFixed(1)}" y="${Math.max(plotY + 18, oyTerrain - 8).toFixed(1)}" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" fill="#b91c1c">1ª Obstrução (${los.firstObstruction.distanceFromObserverMeters.toFixed(1)} m)</text>
    `;
  }

  const statusText =
    los.status === 'visible'
      ? 'VISÍVEL'
      : los.status === 'obstructed'
        ? 'OBSTRUÍDA'
        : 'INDETERMINADA';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
  <rect x="0" y="0" width="${width}" height="74" fill="#0f172a" />
  <text x="32" y="32" font-family="Plus Jakarta Sans, sans-serif" font-size="18" font-weight="700" fill="#ffffff">GeoVix — Perfil da Linha de Visada (${escapeXml(statusText)})</text>
  <text x="32" y="54" font-family="JetBrains Mono, monospace" font-size="11" fill="#cbd5e1">Projeto: ${escapeXml(projectName)} · Extensão: ${los.horizontalDistanceMeters.toFixed(1)} m · Obs: +${los.observerHeightM.toFixed(2)} m · Alvo: +${los.targetHeightM.toFixed(2)} m</text>

  <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />
  ${[0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const z = yMin + f * ySpan;
      const y = mapY(z);
      return `<line x1="${plotX}" y1="${y.toFixed(1)}" x2="${plotX + plotW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" />
              <text x="${plotX - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10" fill="#475569">${z.toFixed(0)} m</text>`;
    })
    .join('')}
  ${[0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const d = f * maxDist;
      const x = mapX(d);
      return `<line x1="${x.toFixed(1)}" y1="${plotY}" x2="${x.toFixed(1)}" y2="${plotY + plotH}" stroke="#e2e8f0" />
              <text x="${x.toFixed(1)}" y="${plotY + plotH + 18}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="#475569">${d.toFixed(0)} m</text>`;
    })
    .join('')}

  ${fillPaths.join('\n  ')}
  ${terrainSegs.join('\n  ')}
  ${rayVisibleSvg}
  ${rayObstructedSvg}
  ${obsMarkerSvg}

  <rect x="32" y="432" width="${width - 64}" height="106" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
  <text x="48" y="456" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#0f172a">Situação: ${escapeXml(statusText)}  |  Obs. solo: ${los.observerGroundElevationMeters?.toFixed(2) ?? 'N/D'} m  |  Alvo solo: ${los.targetGroundElevationMeters?.toFixed(2) ?? 'N/D'} m  |  Folga mín.: ${los.minClearanceMeters !== null ? `${los.minClearanceMeters.toFixed(2)} m` : 'N/D'}</text>
  <text x="48" y="478" font-family="Plus Jakarta Sans, sans-serif" font-size="10.5" fill="#334155">${escapeXml(los.statusReason)}</text>
  <text x="48" y="499" font-family="Plus Jakarta Sans, sans-serif" font-size="10.5" fill="#475569">Fonte DEM: ${escapeXml(los.demSource.name)} (${escapeXml(los.demSource.modelKind)}, res. aprox. ${los.effectiveResolutionMeters ?? los.demSource.nominalResolutionMeters} m)  |  Curvatura/Refração: ${los.earthCurvatureAndRefraction ? 'Ativa' : 'Desativada'}</text>
  <text x="48" y="520" font-family="Plus Jakarta Sans, sans-serif" font-size="10" fill="#64748b">Limitações: análise sobre relevo nu do DEM/MDT; edificações 2D sem volumetria 3D não produzem oclusão.</text>
</svg>`;
}

