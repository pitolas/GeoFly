import type {ViewshedStats} from '../types/geoarch';

export const VIEWSHED_EARTH_RADIUS_M = 6_371_000;
export const VIEWSHED_MAX_GRID_SIDE = 181; // 181x181 = 32.761 células máx. para manter fluidez no navegador

export interface ViewshedKernelInput {
  cols: number;
  rows: number;
  minEasting: number;
  minNorthing: number;
  cellSizeMeters: number;
  observerEasting: number;
  observerNorthing: number;
  observerGroundElev: number;
  observerHeightM: number;
  targetHeightM: number;
  radiusMeters: number;
  azimuthStartDeg: number | null;
  azimuthEndDeg: number | null;
  minPitchDeg: number | null;
  maxPitchDeg: number | null;
  earthCurvatureAndRefraction: boolean;
  refractionCoefficient: number;
  clearanceToleranceMeters: number;
  /** Elevações em metros (NaN indica NoData ou fora do domínio). Tamanho = rows * cols (row 0 = Norte/topo). */
  elevations: Float32Array;
}

export interface ViewshedKernelOutput {
  cells: Uint8Array;
  stats: ViewshedStats;
}

/** Normaliza ângulo em graus para [0, 360). */
export function normalizeAzimuthDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

/** Verifica se o azimute (0°=Norte, sentido horário) pertence ao setor [start, end] (com suporte a wrap 350°..30°). */
export function isAzimuthInsideSector(
  azDeg: number,
  startDeg: number | null,
  endDeg: number | null,
): boolean {
  if (startDeg === null || endDeg === null) return true;
  if (!Number.isFinite(startDeg) || !Number.isFinite(endDeg)) return true;
  const s = normalizeAzimuthDeg(startDeg);
  const e = normalizeAzimuthDeg(endDeg);
  const a = normalizeAzimuthDeg(azDeg);
  if (Math.abs(s - e) < 1e-6) return true; // setor completo 360°
  if (s < e) {
    return a >= s && a <= e;
  }
  // Setor cruzando o Norte (0°)
  return a >= s || a <= e;
}

/**
 * Interpolação bilinear em grade regular (row 0 = Norte = maxNorthing).
 * Retorna NaN se qualquer vértice vizinho não tiver cobertura DEM válida.
 */
export function sampleBilinearElevationGrid(
  elevations: Float32Array,
  cols: number,
  rows: number,
  colFloat: number,
  rowFloat: number,
): number {
  const c0 = Math.floor(colFloat);
  const r0 = Math.floor(rowFloat);
  const c1 = Math.min(cols - 1, Math.max(0, c0 + 1));
  const r1 = Math.min(rows - 1, Math.max(0, r0 + 1));
  const cc0 = Math.min(cols - 1, Math.max(0, c0));
  const rr0 = Math.min(rows - 1, Math.max(0, r0));

  const fc = Math.max(0, Math.min(1, colFloat - c0));
  const fr = Math.max(0, Math.min(1, rowFloat - r0));

  const e00 = elevations[rr0 * cols + cc0];
  const e10 = elevations[rr0 * cols + c1];
  const e01 = elevations[r1 * cols + cc0];
  const e11 = elevations[r1 * cols + c1];

  if (
    !Number.isFinite(e00) ||
    !Number.isFinite(e10) ||
    !Number.isFinite(e01) ||
    !Number.isFinite(e11)
  ) {
    // Fallback para o vizinho mais próximo quando na borda de NoData, mas só se o próprio vizinho for válido
    const nearestC = Math.round(colFloat);
    const nearestR = Math.round(rowFloat);
    if (nearestC >= 0 && nearestC < cols && nearestR >= 0 && nearestR < rows) {
      const en = elevations[nearestR * cols + nearestC];
      return Number.isFinite(en) ? en : Number.NaN;
    }
    return Number.NaN;
  }

  const top = e00 * (1 - fc) + e10 * fc;
  const bottom = e01 * (1 - fc) + e11 * fc;
  return top * (1 - fr) + bottom * fr;
}

/**
 * Calcula a classificação raster de Viewshed sobre a grade métrica UTM.
 * Códigos de saída em `cells`:
 *  0 = fora do raio ou setor angular
 *  1 = visível
 *  2 = não visível (obstruído por relevo ou fora da janela vertical minPitch/maxPitch)
 *  3 = sem dados DEM (NoData no alvo ou lacuna crítica no raio que impede afirmar visibilidade)
 */
export function computeViewshedFromElevationsGrid(
  input: ViewshedKernelInput,
  onProgress?: (pct: number) => void,
  shouldAbort?: () => boolean,
): ViewshedKernelOutput {
  const {
    cols,
    rows,
    minEasting,
    minNorthing,
    cellSizeMeters,
    observerEasting,
    observerNorthing,
    observerGroundElev,
    observerHeightM,
    targetHeightM,
    radiusMeters,
    azimuthStartDeg,
    azimuthEndDeg,
    minPitchDeg,
    maxPitchDeg,
    earthCurvatureAndRefraction,
    refractionCoefficient,
    clearanceToleranceMeters,
    elevations,
  } = input;

  const totalCells = rows * cols;
  const cells = new Uint8Array(totalCells);
  const obsEyeElev = observerGroundElev + observerHeightM;
  const maxNorthing = minNorthing + (rows - 1) * cellSizeMeters;

  const obsColFloat = (observerEasting - minEasting) / cellSizeMeters;
  const obsRowFloat = (maxNorthing - observerNorthing) / cellSizeMeters;

  const stepMeters = Math.max(cellSizeMeters * 0.5, 2.0);
  const curvFactor = earthCurvatureAndRefraction
    ? (1 - refractionCoefficient) / (2 * VIEWSHED_EARTH_RADIUS_M)
    : 0;

  let cellsInDomain = 0;
  let visibleCells = 0;
  let notVisibleCells = 0;
  let noDataCells = 0;
  let outOfDomainCells = 0;

  const hasMinPitch = minPitchDeg !== null && Number.isFinite(minPitchDeg);
  const hasMaxPitch = maxPitchDeg !== null && Number.isFinite(maxPitchDeg);

  for (let r = 0; r < rows; r += 1) {
    if (shouldAbort && shouldAbort()) {
      throw new DOMException('Cálculo de viewshed cancelado.', 'AbortError');
    }

    const northing = maxNorthing - r * cellSizeMeters;
    const dN = northing - observerNorthing;

    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      const easting = minEasting + c * cellSizeMeters;
      const dE = easting - observerEasting;
      const dist = Math.hypot(dE, dN);

      if (dist > radiusMeters + cellSizeMeters * 0.25) {
        cells[idx] = 0;
        outOfDomainCells += 1;
        continue;
      }

      if (dist > 1e-3 && (azimuthStartDeg !== null || azimuthEndDeg !== null)) {
        const azRad = Math.atan2(dE, dN); // 0=Norte (+N), +90°=Leste (+E)
        const azDeg = normalizeAzimuthDeg((azRad * 180) / Math.PI);
        if (!isAzimuthInsideSector(azDeg, azimuthStartDeg, azimuthEndDeg)) {
          cells[idx] = 0;
          outOfDomainCells += 1;
          continue;
        }
      }

      cellsInDomain += 1;
      const tgtGround = elevations[idx];
      if (!Number.isFinite(tgtGround)) {
        cells[idx] = 3;
        noDataCells += 1;
        continue;
      }

      // Célula do próprio observador
      if (dist < Math.max(1.5, cellSizeMeters * 0.55)) {
        if (hasMinPitch || hasMaxPitch) {
          // Ângulo vertical no ponto zero é indefinido -> considera visível se faixa inclui 0°
          const zeroInPitch =
            (!hasMinPitch || 0 >= (minPitchDeg as number)) &&
            (!hasMaxPitch || 0 <= (maxPitchDeg as number));
          if (!zeroInPitch) {
            cells[idx] = 2;
            notVisibleCells += 1;
            continue;
          }
        }
        cells[idx] = 1;
        visibleCells += 1;
        continue;
      }

      const tgtEffectiveElev =
        tgtGround + targetHeightM - dist * dist * curvFactor;

      // Verifica limites de ângulo vertical (pitch em graus: + acima do horizonte, - abaixo)
      if (hasMinPitch || hasMaxPitch) {
        const pitchDeg = (Math.atan2(tgtEffectiveElev - obsEyeElev, dist) * 180) / Math.PI;
        if (
          (hasMinPitch && pitchDeg < (minPitchDeg as number)) ||
          (hasMaxPitch && pitchDeg > (maxPitchDeg as number))
        ) {
          cells[idx] = 2;
          notVisibleCells += 1;
          continue;
        }
      }

      const steps = Math.max(1, Math.floor(dist / stepMeters));
      let obstructed = false;
      let noDataSteps = 0;

      for (let s = 1; s < steps; s += 1) {
        const t = s / steps;
        const sampleDist = dist * t;
        const cF = obsColFloat + (c - obsColFloat) * t;
        const rF = obsRowFloat + (r - obsRowFloat) * t;
        const terrainRaw = sampleBilinearElevationGrid(elevations, cols, rows, cF, rF);
        if (!Number.isFinite(terrainRaw)) {
          noDataSteps += 1;
          continue;
        }
        const terrainEff = terrainRaw - sampleDist * sampleDist * curvFactor;
        const sightlineElev = obsEyeElev + t * (tgtEffectiveElev - obsEyeElev);
        if (terrainEff - sightlineElev > clearanceToleranceMeters) {
          obstructed = true;
          break;
        }
      }

      if (obstructed) {
        cells[idx] = 2;
        notVisibleCells += 1;
      } else if (steps > 3 && noDataSteps / (steps - 1) > 0.25) {
        // Lacuna significativa de DEM ao longo do raio impede garantir visibilidade sem inventar dado
        cells[idx] = 3;
        noDataCells += 1;
      } else {
        cells[idx] = 1;
        visibleCells += 1;
      }
    }

    if (onProgress && (r % 12 === 0 || r === rows - 1)) {
      onProgress(Math.round(((r + 1) / rows) * 100));
    }
  }

  const cellAreaM2 = cellSizeMeters * cellSizeMeters;
  const totalAnalyzedAreaM2 = cellsInDomain * cellAreaM2;
  const evaluatedValidCells = visibleCells + notVisibleCells;
  const evaluatedValidAreaM2 = evaluatedValidCells * cellAreaM2;
  const visibleAreaM2 = visibleCells * cellAreaM2;
  const notVisibleAreaM2 = notVisibleCells * cellAreaM2;
  const noDataAreaM2 = noDataCells * cellAreaM2;
  const visibilityPercentOfEvaluated =
    evaluatedValidCells > 0
      ? Number(((visibleCells / evaluatedValidCells) * 100).toFixed(2))
      : null;

  return {
    cells,
    stats: {
      totalGridCells: totalCells,
      cellsInDomain,
      visibleCells,
      notVisibleCells,
      noDataCells,
      outOfDomainCells,
      cellAreaM2,
      totalAnalyzedAreaM2,
      evaluatedValidAreaM2,
      visibleAreaM2,
      notVisibleAreaM2,
      noDataAreaM2,
      visibilityPercentOfEvaluated,
    },
  };
}
