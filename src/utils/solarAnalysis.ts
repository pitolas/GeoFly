import * as SunCalc from 'suncalc';
import * as turf from '@turf/turf';
import type {Feature, Geometry, MultiPolygon, Polygon} from 'geojson';
import type {
  CameraState,
  GeoLayer,
  SolarAnalysisSettings,
  SolarBuildingShadowStats,
  SolarDailyTrajectoryResult,
  SolarDemShadowOverlay,
  SolarPointShadowCheck,
  SolarPositionInfo,
  SolarPreparedMetrics,
  SolarReferencePoint,
  SolarShadowClassification,
  SolarTrajectoryPoint,
  TerrainMeshGridData,
  ThreeVectorTuple,
} from '../types/geoarch';
import {
  inferDomainForLayer,
  resolveBuildingHeightInfo,
  type LocalMetricFrame,
} from './explodedCoordinates';
import {
  isLocalPointInStudyArea,
  sampleElevationFromTerrainMeshGrid,
} from './terrainMeshBuilder';

const DEG_TO_RAD = Math.PI / 180;

export const CARDINAL_16_LABELS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'L',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSO',
  'SO',
  'OSO',
  'O',
  'ONO',
  'NO',
  'NNO',
] as const;

export function formatMinutesToHHMM(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDurationMinutes(minutes: number | null): string | null {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return null;
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `${h}h ${String(m).padStart(2, '0')}min`;
}

export function azimuthToCardinalPt(azimuthNorthDeg: number): string {
  const norm = ((azimuthNorthDeg % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  return CARDINAL_16_LABELS[idx];
}

function getZonedDateParts(
  utcDate: Date,
  timeZone: string,
): {year: number; month: number; day: number; hour: number; minute: number; second: number} {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = fmt.formatToParts(utcDate);
    const read = (type: string) => {
      const val = parts.find((p) => p.type === type)?.value;
      return val ? Number.parseInt(val, 10) : 0;
    };
    const rawHour = read('hour');
    return {
      year: read('year'),
      month: read('month'),
      day: read('day'),
      hour: rawHour === 24 ? 0 : rawHour,
      minute: read('minute'),
      second: read('second'),
    };
  } catch {
    // Fallback seguro caso timeZone inválido seja passado: UTC-3 (Brasília/Vitória)
    const shifted = new Date(utcDate.getTime() - 3 * 3600_000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: shifted.getUTCSeconds(),
    };
  }
}

export function parseDateString(dateStr: string): {year: number; month: number; day: number} {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) {
    return {year: 2026, month: 12, day: 21};
  }
  const year = Math.max(1900, Math.min(2100, Number.parseInt(m[1], 10)));
  const month = Math.max(1, Math.min(12, Number.parseInt(m[2], 10)));
  const day = Math.max(1, Math.min(31, Number.parseInt(m[3], 10)));
  return {year, month, day};
}

/**
 * Converte data local (YYYY-MM-DD) + minutos locais no dia + fuso horário IANA
 * para o instante UTC exato, evitando qualquer erro de uso de UTC como hora local.
 */
export function localDateTimeToUtcDate(
  dateStr: string,
  timeMinutes: number,
  timeZone: string,
): Date {
  const {year, month, day} = parseDateString(dateStr);
  const clampedMin = Math.max(0, Math.min(1439, Math.round(timeMinutes)));
  const targetHour = Math.floor(clampedMin / 60);
  const targetMin = clampedMin % 60;

  const targetPseudoUtc = Date.UTC(year, month - 1, day, targetHour, targetMin, 0);
  let guessMs = targetPseudoUtc + 3 * 3600_000; // estimativa inicial para o Brasil (UTC-3)

  for (let pass = 0; pass < 3; pass += 1) {
    const zp = getZonedDateParts(new Date(guessMs), timeZone);
    const zonedPseudoUtc = Date.UTC(
      zp.year,
      zp.month - 1,
      zp.day,
      zp.hour,
      zp.minute,
      zp.second,
    );
    const diffMs = targetPseudoUtc - zonedPseudoUtc;
    if (Math.abs(diffMs) < 1000) break;
    guessMs += diffMs;
  }

  return new Date(guessMs);
}

export function formatDateInTimeZone(date: Date, timeZone: string): string {
  const p = getZonedDateParts(date, timeZone);
  return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}/${p.year}`;
}

export function formatTimeInTimeZone(
  date: Date | null | undefined,
  timeZone: string,
): {timeStr: string | null; minutes: number | null} {
  if (!date || Number.isNaN(date.getTime())) {
    return {timeStr: null, minutes: null};
  }
  const p = getZonedDateParts(date, timeZone);
  const minutes = p.hour * 60 + p.minute;
  return {
    timeStr: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`,
    minutes,
  };
}

/**
 * Converte ângulos solares astronômicos para vetor unitário 3D no referencial métrico do GeoVix:
 * +X = Leste | +Y = Elevação (Zênite) | -Z = Norte | +Z = Sul
 */
export function solarAnglesToThreeVector(
  azimuthNorthDeg: number,
  altitudeDeg: number,
): ThreeVectorTuple {
  const azRad = azimuthNorthDeg * DEG_TO_RAD;
  const altRad = altitudeDeg * DEG_TO_RAD;
  const cosAlt = Math.cos(altRad);
  const x = cosAlt * Math.sin(azRad);
  const y = Math.sin(altRad);
  const z = -cosAlt * Math.cos(azRad);
  return {
    x: Math.abs(x) < 1e-10 ? 0 : x,
    y: Math.abs(y) < 1e-10 ? 0 : y,
    z: Math.abs(z) < 1e-10 ? 0 : z,
  };
}

/**
 * Retorna o vetor unitário horizontal (plano XZ) da sombra projetada,
 * sempre oposto ao azimute solar quando o Sol está acima do horizonte.
 */
export function computeShadowDirectionThree(
  azimuthNorthDeg: number,
  altitudeDeg: number,
): {x: number; z: number} {
  if (altitudeDeg <= 0) {
    return {x: 0, z: 0};
  }
  const azRad = azimuthNorthDeg * DEG_TO_RAD;
  const sx = -Math.sin(azRad);
  const sz = Math.cos(azRad);
  const len = Math.hypot(sx, sz);
  if (len < 1e-9) return {x: 0, z: 0};
  return {
    x: Math.abs(sx / len) < 1e-10 ? 0 : sx / len,
    z: Math.abs(sz / len) < 1e-10 ? 0 : sz / len,
  };
}

/**
 * Calcula posição solar completa via SunCalc v2
 * (getPosition já retorna azimute em graus horários a partir do Norte e altitude aparente em graus).
 */
export function computeSolarPosition(
  date: Date,
  lat: number,
  lng: number,
  timeZone: string,
): SolarPositionInfo {
  const pos = SunCalc.getPosition(date, lat, lng);
  const azimuthNorthDeg = ((pos.azimuth % 360) + 360) % 360;
  const altitudeDeg = pos.altitude;
  const isAboveHorizon = altitudeDeg > 0;
  const sunVectorThree = solarAnglesToThreeVector(azimuthNorthDeg, altitudeDeg);
  const shadowVectorThree = computeShadowDirectionThree(azimuthNorthDeg, altitudeDeg);

  // Calcula nascer, pôr e meio-dia solar ancorando no meio-dia local da data em questão
  const zp = getZonedDateParts(date, timeZone);
  const dateStr = `${zp.year}-${String(zp.month).padStart(2, '0')}-${String(zp.day).padStart(2, '0')}`;
  const localNoonUtc = localDateTimeToUtcDate(dateStr, 720, timeZone);
  const times = SunCalc.getTimes(localNoonUtc, lat, lng);

  const sunriseFmt = formatTimeInTimeZone(times.sunrise, timeZone);
  const sunsetFmt = formatTimeInTimeZone(times.sunset, timeZone);
  const noonFmt = formatTimeInTimeZone(times.solarNoon, timeZone);

  let dayDurationMinutes: number | null = null;
  let polarCondition: SolarPositionInfo['polarCondition'] = 'normal';

  if (
    times.sunrise &&
    !Number.isNaN(times.sunrise.getTime()) &&
    times.sunset &&
    !Number.isNaN(times.sunset.getTime())
  ) {
    dayDurationMinutes = Math.max(
      0,
      (times.sunset.getTime() - times.sunrise.getTime()) / 60_000,
    );
  } else {
    const noonPos = SunCalc.getPosition(localNoonUtc, lat, lng);
    polarCondition = noonPos.altitude > 0 ? 'polar-day' : 'polar-night';
    dayDurationMinutes = polarCondition === 'polar-day' ? 1440 : 0;
  }

  const localFmt = formatTimeInTimeZone(date, timeZone);

  return {
    utcIso: date.toISOString(),
    localDateStr: formatDateInTimeZone(date, timeZone),
    localTimeStr: localFmt.timeStr ?? formatMinutesToHHMM(zp.hour * 60 + zp.minute),
    timeZone,
    lat,
    lng,
    azimuthNorthDeg,
    azimuthCardinal: azimuthToCardinalPt(azimuthNorthDeg),
    altitudeDeg,
    isAboveHorizon,
    sunVectorThree,
    shadowVectorThree,
    sunriseTimeStr: sunriseFmt.timeStr,
    sunsetTimeStr: sunsetFmt.timeStr,
    solarNoonTimeStr: noonFmt.timeStr,
    sunriseMinutes: sunriseFmt.minutes,
    sunsetMinutes: sunsetFmt.minutes,
    dayDurationMinutes,
    dayDurationStr: formatDurationMinutes(dayDurationMinutes),
    polarCondition,
  };
}

export function computeDailySolarTrajectory(
  dateStr: string,
  lat: number,
  lng: number,
  timeZone: string,
  stepMinutes = 15,
): SolarDailyTrajectoryResult {
  const step = Math.max(5, Math.min(60, Math.round(stepMinutes)));
  const points: SolarTrajectoryPoint[] = [];

  for (let min = 0; min <= 1440; min += step) {
    const clampedMin = Math.min(1439, min);
    const utc = localDateTimeToUtcDate(dateStr, clampedMin, timeZone);
    const pos = SunCalc.getPosition(utc, lat, lng);
    const azimuthNorthDeg = ((pos.azimuth % 360) + 360) % 360;
    const altitudeDeg = pos.altitude;
    points.push({
      timeMinutes: min,
      timeStr: min === 1440 ? '24:00' : formatMinutesToHHMM(clampedMin),
      azimuthNorthDeg,
      altitudeDeg,
      isAboveHorizon: altitudeDeg > 0,
      sunVectorThree: solarAnglesToThreeVector(azimuthNorthDeg, altitudeDeg),
    });
  }

  const localNoonUtc = localDateTimeToUtcDate(dateStr, 720, timeZone);
  const times = SunCalc.getTimes(localNoonUtc, lat, lng);

  const toEventPoint = (dt: Date | null | undefined): SolarTrajectoryPoint | null => {
    if (!dt || Number.isNaN(dt.getTime())) return null;
    const pos = SunCalc.getPosition(dt, lat, lng);
    const azimuthNorthDeg = ((pos.azimuth % 360) + 360) % 360;
    const altitudeDeg = pos.altitude;
    const fmt = formatTimeInTimeZone(dt, timeZone);
    return {
      timeMinutes: fmt.minutes ?? 0,
      timeStr: fmt.timeStr ?? '00:00',
      azimuthNorthDeg,
      altitudeDeg,
      isAboveHorizon: altitudeDeg >= -0.833,
      sunVectorThree: solarAnglesToThreeVector(azimuthNorthDeg, Math.max(0, altitudeDeg)),
    };
  };

  return {
    dateStr,
    timeZone,
    lat,
    lng,
    stepMinutes: step,
    points,
    sunrisePoint: toEventPoint(times.sunrise),
    sunsetPoint: toEventPoint(times.sunset),
    solarNoonPoint: toEventPoint(times.solarNoon),
  };
}

export function computeSolarPositionsTable(
  settings: Pick<SolarAnalysisSettings, 'dateStr' | 'timeZone'>,
  lat: number,
  lng: number,
  stepMinutes = 30,
): SolarPositionInfo[] {
  const rows: SolarPositionInfo[] = [];
  const step = Math.max(10, Math.min(60, Math.round(stepMinutes)));
  for (let m = 0; m < 1440; m += step) {
    const dt = localDateTimeToUtcDate(settings.dateStr, m, settings.timeZone);
    rows.push(computeSolarPosition(dt, lat, lng, settings.timeZone));
  }
  return rows;
}

export function resolveSolarReferencePoint(
  studyFeature: Feature<Geometry> | null | undefined,
  camera: Pick<CameraState, 'lat' | 'lng'>,
): SolarReferencePoint {
  if (
    studyFeature &&
    studyFeature.geometry &&
    (studyFeature.geometry.type === 'Polygon' ||
      studyFeature.geometry.type === 'MultiPolygon')
  ) {
    try {
      const c = turf.centroid(studyFeature as Feature<Polygon | MultiPolygon>);
      const [lng, lat] = c.geometry.coordinates;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
          lat,
          lng,
          source: 'study-area-centroid',
          label: 'Centroide da Área de Estudo',
        };
      }
    } catch {
      // fallback para câmera abaixo
    }
  }
  return {
    lat: camera.lat,
    lng: camera.lng,
    source: 'map-camera',
    label: 'Centro da câmera do mapa (sem Área de Estudo ativa)',
  };
}

export function evaluateBuildingShadowCoverage(
  layers: GeoLayer[],
  studyFeature?: Feature<Geometry> | null,
  terrainMeshData?: TerrainMeshGridData | null,
): SolarBuildingShadowStats {
  const buildingLayers = layers.filter(
    (l) =>
      l.visible &&
      l.kind !== 'wms' &&
      (l.kind !== 'municipal-slot' || l.isConnected) &&
      inferDomainForLayer(l) === 'buildings' &&
      l.data.features.length > 0,
  );

  let totalBuildings = 0;
  let withRegisteredHeight = 0;
  let withEstimatedLevelsHeight = 0;
  let withoutHeight = 0;

  let studyPoly: Feature<Polygon | MultiPolygon> | null = null;
  if (
    studyFeature &&
    studyFeature.geometry &&
    (studyFeature.geometry.type === 'Polygon' ||
      studyFeature.geometry.type === 'MultiPolygon')
  ) {
    studyPoly = studyFeature as Feature<Polygon | MultiPolygon>;
  }

  for (const layer of buildingLayers) {
    for (const feat of layer.data.features) {
      if (
        !feat.geometry ||
        (feat.geometry.type !== 'Polygon' && feat.geometry.type !== 'MultiPolygon')
      ) {
        continue;
      }

      if (studyPoly) {
        try {
          if (!turf.booleanIntersects(feat, studyPoly)) continue;
        } catch {
          // se erro topológico pontual, mantém contagem conservadora
        }
      }

      totalBuildings += 1;
      const hInfo = resolveBuildingHeightInfo(feat.properties, layer.style, {
        feature: feat,
        terrainMeshData,
      });
      if (hInfo.source === 'registered') {
        withRegisteredHeight += 1;
      } else if (hInfo.source === 'estimated') {
        withEstimatedLevelsHeight += 1;
      } else {
        withoutHeight += 1;
      }
    }
  }

  const withReliableHeight = withRegisteredHeight + withEstimatedLevelsHeight;
  const hasSufficientHeights = totalBuildings > 0 && withReliableHeight > 0;

  let note: string;
  if (totalBuildings === 0) {
    note =
      'Nenhuma camada de edificações carregada na área ativa; sombras refletem apenas o terreno real (DEM/MDT) e demais objetos 3D com altura.';
  } else if (withReliableHeight === 0) {
    note = `Todas as ${totalBuildings} edificações na área não possuem altura utilizável (ou cotaMDS sem DEM/inconsistente). Edificações permanecem planas sem extrusão fictícia.`;
  } else if (withoutHeight > 0) {
    note = `${withReliableHeight} de ${totalBuildings} edificações possuem altura utilizável (${withRegisteredHeight} por cota/altura registrada, ${withEstimatedLevelsHeight} estimadas por cotaMDS/DEM ou pavimentos); ${withoutHeight} sem altura válida permanecem planas.`;
  } else {
    note = `Todas as ${totalBuildings} edificações possuem altura utilizável (${withRegisteredHeight} registradas, ${withEstimatedLevelsHeight} estimadas por cotaMDS/DEM ou pavimentos) e projetam sombra 3D real.`;
  }

  return {
    totalBuildings,
    withRegisteredHeight,
    withEstimatedLevelsHeight,
    withReliableHeight,
    withoutHeight,
    hasSufficientHeights,
    note,
    futureReadinessNote:
      'Volumetria cotaMDS - DEM já integrada às sombras 3D; preparada para refinamento por MDT LiDAR oficial e modelos 3D (GLB).',
  };
}

export function buildSolarPreparedMetrics(): SolarPreparedMetrics {
  return {
    insolationHours: {
      status: 'prepared-not-implemented',
      value: null,
      label: 'Horas de insolação direta',
      note: 'Estrutura preparada para integração por varredura temporal sobre malha DEM/edificações (em preparação).',
    },
    shadedAreaPct: {
      status: 'prepared-not-implemented',
      value: null,
      label: 'Percentual de área sombreada',
      note: 'Estrutura preparada para cálculo de fração sombreada sobre a Área de Estudo (calculado dinamicamente quando a malha DEM está ativa).',
    },
    solarRadiationKwhM2: {
      status: 'not-calculated-no-meteo',
      value: null,
      label: 'Radiação solar (kWh/m²)',
      note: 'Não calculada: requer dados meteorológicos/irradiância local medidos (não estimados sem base física).',
    },
  };
}

/**
 * Avalia geometricamente (sem depender de Three.js / ShadowMap) se um ponto (x, z)
 * recebe luz solar direta ou está sombreado pelo relevo DEM ao longo do raio solar.
 */
export function evaluateSolarShadowAtPoint(opts: {
  x: number;
  z: number;
  position: Pick<SolarPositionInfo, 'azimuthNorthDeg' | 'altitudeDeg' | 'isAboveHorizon'>;
  sampleElevation: (x: number, z: number) => number | null;
  maxDistanceMeters?: number;
  stepMeters?: number;
  maxTerrainElevationM?: number | null;
  minSampleX?: number;
  maxSampleX?: number;
  minSampleZ?: number;
  maxSampleZ?: number;
  exaggeration?: number;
  toleranceMeters?: number;
}): SolarPointShadowCheck {
  const {
    x,
    z,
    position,
    sampleElevation,
    maxDistanceMeters = 1200,
    stepMeters = 12,
    maxTerrainElevationM = null,
    minSampleX = -Infinity,
    maxSampleX = Infinity,
    minSampleZ = -Infinity,
    maxSampleZ = Infinity,
    exaggeration = 1.0,
    toleranceMeters = 0.25,
  } = opts;

  const groundElev = sampleElevation(x, z);
  if (groundElev === null || !Number.isFinite(groundElev)) {
    return {
      x,
      z,
      groundElevationM: null,
      status: 'indeterminate',
      blockingCrest: null,
    };
  }

  if (!position.isAboveHorizon || position.altitudeDeg <= 0) {
    return {
      x,
      z,
      groundElevationM: groundElev,
      status: 'shaded',
      blockingCrest: null,
    };
  }

  const azRad = position.azimuthNorthDeg * DEG_TO_RAD;
  const altRad = Math.min(89.5, Math.max(0.05, position.altitudeDeg)) * DEG_TO_RAD;
  // Vetor horizontal unitário em direção ao Sol (+X = Leste, -Z = Norte)
  const ux = Math.sin(azRad);
  const uz = -Math.cos(azRad);
  const tanAlt = Math.tan(altRad);
  const safeExag = Math.max(1, Math.min(5, Number.isFinite(exaggeration) ? exaggeration : 1));
  const effGround = groundElev * safeExag;
  const step = Math.max(2, stepMeters);
  const maxDist = Math.max(step, maxDistanceMeters);

  let checkedCount = 0;
  let noDataCount = 0;

  for (let d = step; d <= maxDist; d += step) {
    const sx = x + ux * d;
    const sz = z + uz * d;
    if (sx < minSampleX || sx > maxSampleX || sz < minSampleZ || sz > maxSampleZ) {
      break;
    }

    const rayElev = effGround + d * tanAlt;
    if (
      maxTerrainElevationM !== null &&
      Number.isFinite(maxTerrainElevationM) &&
      rayElev > maxTerrainElevationM * safeExag + toleranceMeters
    ) {
      break;
    }

    const elev = sampleElevation(sx, sz);
    checkedCount += 1;
    if (elev === null || !Number.isFinite(elev)) {
      noDataCount += 1;
      continue;
    }

    const effElev = elev * safeExag;
    if (effElev > rayElev + toleranceMeters) {
      return {
        x,
        z,
        groundElevationM: groundElev,
        status: 'shaded',
        blockingCrest: {
          x: sx,
          z: sz,
          distanceMeters: d,
          terrainElevationM: elev,
          rayElevationM: rayElev / safeExag,
          obstructionHeightM: (effElev - rayElev) / safeExag,
        },
      };
    }
  }

  if (checkedCount > 0 && noDataCount === checkedCount) {
    return {
      x,
      z,
      groundElevationM: groundElev,
      status: 'indeterminate',
      blockingCrest: null,
    };
  }

  return {
    x,
    z,
    groundElevationM: groundElev,
    status: 'lit',
    blockingCrest: null,
  };
}

export function evaluateSolarShadowAtSamples(opts: {
  samples: Array<{x: number; z: number; id?: string}>;
  meshData: TerrainMeshGridData;
  position: Pick<SolarPositionInfo, 'azimuthNorthDeg' | 'altitudeDeg' | 'isAboveHorizon'>;
  exaggeration?: number;
  stepMeters?: number;
}): Array<SolarPointShadowCheck & {id?: string}> {
  const {samples, meshData, position, exaggeration = 1.0, stepMeters} = opts;
  const bbox = meshData.bboxMeters;
  const diagM = bbox ? Math.hypot(bbox.width, bbox.depth) : 1000;
  const defaultStep = bbox
    ? Math.max(4, Math.min(20, Math.max(bbox.width, bbox.depth) / Math.max(12, meshData.cols)))
    : 12;

  return samples.map((s) => {
    const res = evaluateSolarShadowAtPoint({
      x: s.x,
      z: s.z,
      position,
      sampleElevation: (px, pz) => sampleElevationFromTerrainMeshGrid(meshData, px, pz),
      maxDistanceMeters: diagM * 1.15,
      stepMeters: stepMeters ?? defaultStep,
      maxTerrainElevationM: meshData.maxElevationMeters,
      minSampleX: bbox?.minX ?? -Infinity,
      maxSampleX: bbox?.maxX ?? Infinity,
      minSampleZ: bbox?.minZ ?? -Infinity,
      maxSampleZ: bbox?.maxZ ?? Infinity,
      exaggeration,
    });
    return s.id !== undefined ? {...res, id: s.id} : res;
  });
}

/**
 * Calcula grade raster de sombra geométrica projetada pelo terreno DEM dentro da Área de Estudo,
 * produzindo classificação por célula, fração sombreada (%) e imagem RGBA pronta para o MapLibre.
 */
export function computeDemSolarShadowOverlay(opts: {
  meshData: TerrainMeshGridData | null | undefined;
  frame: LocalMetricFrame | null | undefined;
  position: Pick<SolarPositionInfo, 'azimuthNorthDeg' | 'altitudeDeg' | 'isAboveHorizon'>;
  exaggeration?: number;
  maxGridSize?: number;
}): SolarDemShadowOverlay | null {
  const {meshData, frame, position, exaggeration = 1.0, maxGridSize = 72} = opts;
  if (
    !meshData ||
    !frame ||
    !meshData.bboxMeters ||
    !meshData.gridElevations ||
    meshData.cols < 2 ||
    meshData.rows < 2 ||
    meshData.status === 'unavailable'
  ) {
    return null;
  }

  const bbox = meshData.bboxMeters;
  const maxDim = Math.max(bbox.width, bbox.depth, 1);
  const targetSpan = Math.max(24, Math.min(maxGridSize, Math.max(meshData.cols, meshData.rows) * 1.5));
  const cols = Math.max(16, Math.round((bbox.width / maxDim) * targetSpan));
  const rows = Math.max(16, Math.round((bbox.depth / maxDim) * targetSpan));

  const cellW = bbox.width / cols;
  const cellD = bbox.depth / rows;
  const stepMeters = Math.max(4, Math.min(18, Math.min(cellW, cellD) * 0.9));
  const maxDistanceMeters = Math.hypot(bbox.width, bbox.depth);

  const classifications = new Uint8Array(cols * rows);
  const rgba = new Uint8ClampedArray(cols * rows * 4);

  let validCellCount = 0;
  let shadedCellCount = 0;
  let litCellCount = 0;
  let indeterminateCellCount = 0;

  const sampleElev = (px: number, pz: number) =>
    sampleElevationFromTerrainMeshGrid(meshData, px, pz);

  for (let r = 0; r < rows; r += 1) {
    // r=0 corresponde ao limite Norte (minZ) -> canto superior da ImageSource do MapLibre
    const z = bbox.minZ + (r + 0.5) * cellD;
    for (let c = 0; c < cols; c += 1) {
      const x = bbox.minX + (c + 0.5) * cellW;
      const idx = r * cols + c;
      const off = idx * 4;

      if (!isLocalPointInStudyArea(x, z, frame.studyPolygonsLocal)) {
        classifications[idx] = 0;
        rgba[off] = 0;
        rgba[off + 1] = 0;
        rgba[off + 2] = 0;
        rgba[off + 3] = 0;
        continue;
      }

      const check = evaluateSolarShadowAtPoint({
        x,
        z,
        position,
        sampleElevation: sampleElev,
        maxDistanceMeters,
        stepMeters,
        maxTerrainElevationM: meshData.maxElevationMeters,
        minSampleX: bbox.minX,
        maxSampleX: bbox.maxX,
        minSampleZ: bbox.minZ,
        maxSampleZ: bbox.maxZ,
        exaggeration,
      });

      if (check.status === 'indeterminate') {
        classifications[idx] = 3;
        indeterminateCellCount += 1;
        rgba[off] = 100;
        rgba[off + 1] = 116;
        rgba[off + 2] = 139;
        rgba[off + 3] = 56;
      } else if (check.status === 'shaded') {
        classifications[idx] = 2;
        validCellCount += 1;
        shadedCellCount += 1;
        rgba[off] = 15;
        rgba[off + 1] = 23;
        rgba[off + 2] = 42;
        rgba[off + 3] = position.isAboveHorizon ? 136 : 168;
      } else {
        classifications[idx] = 1;
        validCellCount += 1;
        litCellCount += 1;
        rgba[off] = 0;
        rgba[off + 1] = 0;
        rgba[off + 2] = 0;
        rgba[off + 3] = 0;
      }
    }
  }

  const nw = frame.localToWgs84(bbox.minX, bbox.minZ);
  const ne = frame.localToWgs84(bbox.maxX, bbox.minZ);
  const se = frame.localToWgs84(bbox.maxX, bbox.maxZ);
  const sw = frame.localToWgs84(bbox.minX, bbox.maxZ);

  const shadedAreaPct =
    validCellCount > 0 ? Number(((shadedCellCount / validCellCount) * 100).toFixed(1)) : null;
  const litAreaPct =
    validCellCount > 0 ? Number(((litCellCount / validCellCount) * 100).toFixed(1)) : null;

  return {
    cols,
    rows,
    cornerCoordsWgs84: [nw, ne, se, sw],
    classifications,
    rgba,
    validCellCount,
    shadedCellCount,
    litCellCount,
    indeterminateCellCount,
    shadedAreaPct,
    litAreaPct,
  };
}

export function renderSolarShadowOverlayToDataUrl(
  overlay: SolarDemShadowOverlay | null,
): string | null {
  if (!overlay || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = overlay.cols;
  canvas.height = overlay.rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imgData = new ImageData(
    new Uint8ClampedArray(overlay.rgba),
    overlay.cols,
    overlay.rows,
  );
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}
