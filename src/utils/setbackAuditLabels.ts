import type {Feature, FeatureCollection, Point} from 'geojson';
import type {
  SetbackAuditEdgeResult,
  SetbackAuditLabelMode,
  SetbackAuditResult,
} from '../types/geoarch';
import {
  getBoundaryCategoryLabel,
  getComplianceStatusLabel,
} from './setbackAudit';

/**
 * Fase 9.2.7.3.1 — Controle inteligente de rótulos e popup de inspeção da Auditoria de Afastamentos.
 *
 * Princípios:
 * - NÃO modifica nenhum cálculo métrico em EPSG:31984 nem geometrias do setbackAudit.ts.
 * - Aplica detecção de colisões em coordenadas de tela considerando zoom, rotação e inclinação.
 * - Prioriza a divisa selecionada e os conflitos sobre divisas conformes ou pendentes.
 * - Mantém 100% da tabela de auditoria intacta, independentemente do modo de rótulo no mapa.
 * - Renderização nativa MapLibre (WebGL symbol layers) — zero marcadores HTML permanentes.
 */

export const DEFAULT_SETBACK_AUDIT_LABEL_MODE: SetbackAuditLabelMode = 'selected';

export const SETBACK_AUDIT_LABEL_MODE_OPTIONS: Array<{
  id: SetbackAuditLabelMode;
  label: string;
  shortLabel: string;
  title: string;
}> = [
  {
    id: 'hidden',
    label: 'Ocultar rótulos',
    shortLabel: 'Ocultar',
    title: 'Ocultar todos os rótulos das divisas no mapa (mantém linhas e tabela)',
  },
  {
    id: 'selected',
    label: 'Somente selecionados',
    shortLabel: 'Selecionado',
    title: 'Exibir somente o rótulo da divisa selecionada (padrão sem poluição visual)',
  },
  {
    id: 'conflicts',
    label: 'Conflitos',
    shortLabel: 'Conflitos',
    title: 'Exibir rótulos das divisas com conflito (e da divisa selecionada), evitando colisões',
  },
  {
    id: 'all',
    label: 'Todos',
    shortLabel: 'Todos',
    title: 'Exibir rótulos de todas as divisas com detecção automática de colisões em tela',
  },
];

export interface ScreenBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SmartAuditLabelLayoutResult {
  labelCollection: FeatureCollection<Point>;
  totalCandidates: number;
  visibleCount: number;
  hiddenByCollisionCount: number;
  hiddenByModeCount: number;
}

function fmtMetersPtBr(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val.toFixed(digits).replace('.', ',')} m`;
}

/**
 * Formata os rótulos compacto (`DIV-16`) e completo (`DIV-16 · 3,00 m`).
 */
export function formatSetbackLabelPair(
  edge: Pick<SetbackAuditEdgeResult, 'edgeId' | 'measuredMinDistanceM'>,
  hasFootprint: boolean,
): {compact: string; full: string} {
  const compact = edge.edgeId;
  const full = hasFootprint
    ? `${edge.edgeId} · ${fmtMetersPtBr(edge.measuredMinDistanceM, 2)}`
    : edge.edgeId;
  return {compact, full};
}

/**
 * Ponto âncora geográfico usado tanto pelo rótulo quanto pelo popup da divisa.
 */
export function getSetbackAuditEdgeAnchor(
  edge: SetbackAuditEdgeResult,
  hasFootprint: boolean,
): [number, number] {
  if (hasFootprint && !edge.isTouchingOrOutside) {
    return [
      (edge.closestBoundaryPointWgs84[0] + edge.closestFootprintPointWgs84[0]) / 2,
      (edge.closestBoundaryPointWgs84[1] + edge.closestFootprintPointWgs84[1]) / 2,
    ];
  }
  return [edge.midpointWgs84[0], edge.midpointWgs84[1]];
}

function getEdgePriority(edge: SetbackAuditEdgeResult, isSelected: boolean): number {
  if (isSelected) return 0;
  if (edge.status === 'non-compliant') return 1;
  if (edge.status === 'pending-classification') return 2;
  return 3;
}

function estimateLabelSizePx(text: string, isSelected: boolean): {w: number; h: number} {
  const charW = isSelected ? 7.0 : 6.1;
  const h = isSelected ? 20 : 17;
  const padX = isSelected ? 10 : 8;
  return {
    w: text.length * charW + padX,
    h,
  };
}

function makeScreenBox(
  cx: number,
  cy: number,
  w: number,
  h: number,
  paddingPx: number,
): ScreenBox {
  const hw = w / 2 + paddingPx;
  const hh = h / 2 + paddingPx;
  return {
    minX: cx - hw,
    minY: cy - hh,
    maxX: cx + hw,
    maxY: cy + hh,
  };
}

export function screenBoxesOverlap(a: ScreenBox, b: ScreenBox): boolean {
  return !(a.maxX <= b.minX || a.minX >= b.maxX || a.maxY <= b.minY || a.minY >= b.maxY);
}

// Deslocamentos radiais em pixels testados antes de simplificar ou ocultar um rótulo
const CANDIDATE_OFFSETS_PX: Array<[number, number]> = [
  [0, 0],
  [0, -20],
  [0, 20],
  [30, -14],
  [-30, -14],
  [30, 14],
  [-30, 14],
  [0, -38],
  [0, 38],
];

/**
 * Calcula a coleção GeoJSON de rótulos inteligentes sem sobreposição em coordenadas de tela.
 * Recalcula dinamicamente para qualquer zoom, bearing ou pitch via `project`.
 */
export function computeSmartSetbackAuditLabels(params: {
  auditResult: SetbackAuditResult;
  labelMode: SetbackAuditLabelMode;
  selectedEdgeIndex: number | null;
  zoom: number;
  project: (lngLat: [number, number]) => {x: number; y: number};
  viewport?: {width: number; height: number};
  collisionPaddingPx?: number;
}): SmartAuditLabelLayoutResult {
  const {
    auditResult,
    labelMode,
    selectedEdgeIndex,
    zoom,
    project,
    viewport,
    collisionPaddingPx = 4,
  } = params;

  const edges = auditResult.edges;
  if (edges.length === 0 || labelMode === 'hidden') {
    return {
      labelCollection: {type: 'FeatureCollection', features: []},
      totalCandidates: edges.length,
      visibleCount: 0,
      hiddenByCollisionCount: 0,
      hiddenByModeCount: edges.length,
    };
  }

  let hiddenByModeCount = 0;
  const filtered = edges.filter((edge) => {
    const isSelected = selectedEdgeIndex !== null && edge.edgeIndex === selectedEdgeIndex;
    if (isSelected) return true;
    if (labelMode === 'selected') {
      hiddenByModeCount += 1;
      return false;
    }
    if (labelMode === 'conflicts' && edge.status !== 'non-compliant') {
      hiddenByModeCount += 1;
      return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    return {
      labelCollection: {type: 'FeatureCollection', features: []},
      totalCandidates: edges.length,
      visibleCount: 0,
      hiddenByCollisionCount: 0,
      hiddenByModeCount,
    };
  }

  // Ordena por prioridade (selecionada > conflitos > pendentes > conformes) e comprimento desc.
  const ordered = [...filtered].sort((a, b) => {
    const aSel = selectedEdgeIndex !== null && a.edgeIndex === selectedEdgeIndex;
    const bSel = selectedEdgeIndex !== null && b.edgeIndex === selectedEdgeIndex;
    const pDiff = getEdgePriority(a, aSel) - getEdgePriority(b, bSel);
    if (pDiff !== 0) return pDiff;
    if (Math.abs(b.lengthM - a.lengthM) > 0.05) return b.lengthM - a.lengthM;
    return a.edgeIndex - b.edgeIndex;
  });

  const placedBoxes: ScreenBox[] = [];
  const features: Feature<Point>[] = [];
  let hiddenByCollisionCount = 0;

  for (const edge of ordered) {
    const isSelected = selectedEdgeIndex !== null && edge.edgeIndex === selectedEdgeIndex;
    const anchor = getSetbackAuditEdgeAnchor(edge, auditResult.hasFootprint);
    const pt = project(anchor);
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      hiddenByCollisionCount += 1;
      continue;
    }

    // Descarta fora da tela (exceto selecionada para manter consistência ao reentrar)
    if (viewport && !isSelected) {
      const margin = 80;
      if (
        pt.x < -margin ||
        pt.y < -margin ||
        pt.x > viewport.width + margin ||
        pt.y > viewport.height + margin
      ) {
        hiddenByCollisionCount += 1;
        continue;
      }
    }

    // Comprimento projetado em pixels (sensível a zoom, rotação e pitch)
    const pStart = project(edge.startWgs84);
    const pEnd = project(edge.endWgs84);
    const segPxLen = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);

    const {compact, full} = formatSetbackLabelPair(edge, auditResult.hasFootprint);

    // Exibição simplificada:
    // - Selecionada sempre prefere o texto completo (`DIV-16 · 3,00 m`)
    // - Em zoom menor (< 17.5) ou divisas visualmente muito curtas (< 68 px), oculta o valor
    const preferCompact = !isSelected && (zoom < 17.5 || segPxLen < 68);
    const textVariants = isSelected
      ? [full]
      : preferCompact || full === compact
        ? [compact]
        : [full, compact];

    const priority = getEdgePriority(edge, isSelected);
    const fontSizePx = isSelected ? 12 : 10.5;

    let placedText: string | null = null;
    let placedOffsetPx: [number, number] = [0, 0];
    let placedBox: ScreenBox | null = null;

    if (isSelected) {
      // A divisa selecionada sempre aparece sem ser eliminada por colisão
      const size = estimateLabelSizePx(full, true);
      placedText = full;
      placedOffsetPx = [0, 0];
      placedBox = makeScreenBox(pt.x, pt.y, size.w, size.h, collisionPaddingPx);
    } else {
      for (const candidateText of textVariants) {
        const size = estimateLabelSizePx(candidateText, false);
        for (const [ox, oy] of CANDIDATE_OFFSETS_PX) {
          const box = makeScreenBox(pt.x + ox, pt.y + oy, size.w, size.h, collisionPaddingPx);
          const collides = placedBoxes.some((existing) => screenBoxesOverlap(box, existing));
          if (!collides) {
            placedText = candidateText;
            placedOffsetPx = [ox, oy];
            placedBox = box;
            break;
          }
        }
        if (placedText !== null) break;
      }
    }

    if (!placedText || !placedBox) {
      hiddenByCollisionCount += 1;
      continue;
    }

    placedBoxes.push(placedBox);

    // Converte deslocamento de pixels para unidades `em` usadas pelo `text-offset` nativo do MapLibre
    const offsetEm: [number, number] = [
      Number((placedOffsetPx[0] / fontSizePx).toFixed(2)),
      Number((placedOffsetPx[1] / fontSizePx).toFixed(2)),
    ];

    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: anchor,
      },
      properties: {
        _audit_edge_index: edge.edgeIndex,
        _audit_edge_id: edge.edgeId,
        _audit_category: edge.category,
        _audit_status: edge.status,
        _audit_selected: isSelected,
        _audit_priority: priority,
        _audit_display_label: placedText,
        _audit_full_label: full,
        _audit_compact_label: compact,
        _audit_text_offset: offsetEm,
        _audit_screen_box: placedBox,
        _audit_measured_m: auditResult.hasFootprint ? edge.measuredMinDistanceM : null,
        _audit_required_m: edge.requiredSetbackM,
        _audit_seg_px_len: Number(segPxLen.toFixed(1)),
      },
    });
  }

  return {
    labelCollection: {
      type: 'FeatureCollection',
      features,
    },
    totalCandidates: edges.length,
    visibleCount: features.length,
    hiddenByCollisionCount,
    hiddenByModeCount,
  };
}

/**
 * Cria o conteúdo DOM do popup de inspeção da divisa usando exclusivamente textContent
 * (sem HTML injection).
 */
export function buildSetbackAuditPopupElement(
  edge: SetbackAuditEdgeResult,
  auditResult: Pick<SetbackAuditResult, 'hasFootprint' | 'toleranceM'>,
): HTMLDivElement {
  const root = document.createElement('div');
  root.className = 'geovix-audit-popup';
  root.setAttribute('data-testid', `setback-audit-popup-${edge.edgeId}`);
  root.style.fontFamily = 'ui-sans-serif, system-ui, -apple-system, sans-serif';
  root.style.fontSize = '11px';
  root.style.lineHeight = '1.35';
  root.style.minWidth = '208px';
  root.style.color = '#0f172a';

  // Cabeçalho com ID e badge de situação
  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';
  header.style.gap = '8px';
  header.style.marginBottom = '6px';
  header.style.paddingBottom = '5px';
  header.style.borderBottom = '1px solid #e2e8f0';

  const title = document.createElement('span');
  title.style.fontWeight = '700';
  title.style.fontFamily = 'ui-monospace, SFMono-Regular, monospace';
  title.textContent = edge.edgeId;

  const badge = document.createElement('span');
  badge.style.fontSize = '9.5px';
  badge.style.fontWeight = '600';
  badge.style.padding = '1px 6px';
  badge.style.borderRadius = '4px';
  if (edge.status === 'compliant') {
    badge.style.background = '#d1fae5';
    badge.style.color = '#065f46';
    badge.textContent = 'Atende';
  } else if (edge.status === 'non-compliant') {
    badge.style.background = '#ffe4e6';
    badge.style.color = '#9f1239';
    badge.textContent = 'Conflito';
  } else {
    badge.style.background = '#fef3c7';
    badge.style.color = '#92400e';
    badge.textContent = 'Pendente';
  }
  badge.title = getComplianceStatusLabel(edge.status);

  header.appendChild(title);
  header.appendChild(badge);
  root.appendChild(header);

  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = 'auto 1fr';
  grid.style.columnGap = '10px';
  grid.style.rowGap = '2.5px';

  const addRow = (label: string, value: string, valueColor?: string, mono = false) => {
    const lblEl = document.createElement('span');
    lblEl.style.color = '#64748b';
    lblEl.style.fontSize = '10px';
    lblEl.textContent = label;

    const valEl = document.createElement('span');
    valEl.style.textAlign = 'right';
    valEl.style.fontWeight = '600';
    valEl.style.fontSize = '10.5px';
    if (mono) valEl.style.fontFamily = 'ui-monospace, SFMono-Regular, monospace';
    if (valueColor) valEl.style.color = valueColor;
    valEl.textContent = value;

    grid.appendChild(lblEl);
    grid.appendChild(valEl);
  };

  addRow('Categoria', `${getBoundaryCategoryLabel(edge.category)} (${edge.cardinalLabel})`);
  addRow('Comprimento', fmtMetersPtBr(edge.lengthM, 2), undefined, true);
  addRow('Exigido', fmtMetersPtBr(edge.requiredSetbackM, 2), undefined, true);
  addRow(
    'Medido',
    auditResult.hasFootprint ? fmtMetersPtBr(edge.measuredMinDistanceM, 2) : '—',
    edge.status === 'non-compliant'
      ? '#be123c'
      : edge.status === 'compliant'
        ? '#047857'
        : '#334155',
    true,
  );
  const deltaText =
    edge.deltaM !== null
      ? `${edge.deltaM >= 0 ? '+' : ''}${fmtMetersPtBr(edge.deltaM, 2)}`
      : '—';
  const deltaColor =
    edge.deltaM === null
      ? '#64748b'
      : edge.deltaM < -auditResult.toleranceM
        ? '#be123c'
        : '#047857';
  addRow('Diferença (Δ)', deltaText, deltaColor, true);
  addRow('Situação', getComplianceStatusLabel(edge.status));

  root.appendChild(grid);

  const foot = document.createElement('div');
  foot.style.marginTop = '6px';
  foot.style.paddingTop = '4px';
  foot.style.borderTop = '1px solid #f1f5f9';
  foot.style.fontSize = '9px';
  foot.style.color = '#64748b';
  foot.textContent = 'Cálculo métrico em EPSG:31984 · simulação hipotética';
  root.appendChild(foot);

  return root;
}
