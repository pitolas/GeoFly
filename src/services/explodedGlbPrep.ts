import type {
  Exploded3DSettings,
  ExplodedDiscConfig,
  GlbCoordinateMode,
  GlbExportPrepNode,
  GlbExportPrepPayload,
} from '../types/geoarch';
import {computeDiscTargetY, type LocalMetricFrame} from '../utils/explodedCoordinates';

export interface GlbExportPrepOptions {
  coordinateMode: GlbCoordinateMode;
  includeEmptyDiscs?: boolean;
}

/**
 * Estrutura preparada para exportação futura de modelos 3D em formato GLB/glTF (Fase 4).
 * Suporta escolha explícita entre coordenadas da vista explodida (em metros locais) ou coordenadas geográficas originais (UTM 24S / WGS84).
 * NOTA: Esta estrutura prepara o grafo de cena e metadados; a serialização binária .glb será conectada na etapa de exportação 3D completa.
 */
export function prepareGlbScenePayload(
  discs: ExplodedDiscConfig[],
  frame: LocalMetricFrame,
  settings: Exploded3DSettings,
  options: GlbExportPrepOptions,
): GlbExportPrepPayload {
  const ordered = [...discs].sort((a, b) => a.order - b.order);
  const filtered = options.includeEmptyDiscs ? ordered : ordered.filter((d) => d.hasData && d.visible);

  const nodes: GlbExportPrepNode[] = filtered.map((disc) => {
    const visualY = computeDiscTargetY(disc, ordered, settings);
    const positionMeters: [number, number, number] =
      options.coordinateMode === 'exploded-view'
        ? [0, Number(visualY.toFixed(3)), 0]
        : [
            Number(frame.originUtm.easting.toFixed(3)),
            0,
            Number(frame.originUtm.northing.toFixed(3)),
          ];

    return {
      discId: disc.id,
      name: disc.label,
      domain: disc.domain,
      coordinateMode: options.coordinateMode,
      positionMeters,
      featureCount: disc.featureCount,
      color: disc.color,
      opacity: disc.opacity,
      hasRealElevation: (disc.heightRealCount ?? 0) > 0,
    };
  });

  return {
    format: 'glb-prep-v1',
    status: 'prepared-not-exported',
    createdAt: new Date().toISOString(),
    coordinateMode: options.coordinateMode,
    crsOriginEpsg: 'EPSG:31984',
    originUtm: {...frame.originUtm},
    originWgs84: [...frame.originWgs84] as [number, number],
    nodes,
  };
}

/**
 * Exportação funcional da visualização 3D explodida atual para imagem PNG com legenda opcional.
 */
export function exportExplodedCanvasPng(
  canvas: HTMLCanvasElement,
  options: {
    projectName: string;
    studyAreaTitle: string;
    activeDiscCount: number;
    globalSeparation: number;
    isExploded: boolean;
  },
): void {
  const headerH = 58;
  const footerH = 30;

  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height + headerH + footerH;

  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('Não foi possível inicializar o contexto gráfico 2D para gerar o PNG.');
  }

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, out.width, headerH);

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`${options.projectName} — 3D Explodido`, 20, 28);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '400 11px "JetBrains Mono", monospace';
  ctx.fillText(
    `GeoVix · ${options.studyAreaTitle} · ${options.activeDiscCount} discos ativos · ${
      options.isExploded ? `Separação ${options.globalSeparation} m` : 'Empilhado'
    }`,
    20,
    46,
  );

  ctx.drawImage(canvas, 0, headerH);

  const fy = headerH + canvas.height;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, fy, out.width, footerH);
  ctx.fillStyle = '#475569';
  ctx.font = '400 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    `Exportado em ${new Date().toLocaleDateString('pt-BR')} · Projeção métrica local centrada na Área de Estudo (SIRGAS 2000 UTM 24S)`,
    20,
    fy + 19,
  );

  out.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = options.projectName.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_');
    a.download = `${safeName}_3d_explodido.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}
