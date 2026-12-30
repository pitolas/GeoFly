export type OriginValidationResult =
  | {ok: true; origin: [number, number]}
  | {ok: false; error: string};

const DECIMAL_COORD_REGEX = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/**
 * Valida formato decimal, presença de ambos os campos e limites geográficos WGS84
 * antes de aceitar coordenadas digitadas manualmente para a origem das isócronas.
 */
export function parseAndValidateWgs84Origin(
  latRaw: string,
  lonRaw: string,
): OriginValidationResult {
  const latStr = latRaw.trim();
  const lonStr = lonRaw.trim();

  if (!latStr || !lonStr) {
    return {
      ok: false,
      error: 'Informe ambos os campos: Latitude e Longitude em graus decimais.',
    };
  }

  if (!DECIMAL_COORD_REGEX.test(latStr) || !DECIMAL_COORD_REGEX.test(lonStr)) {
    return {
      ok: false,
      error:
        'Formato inválido. Informe coordenadas decimais com ponto (ex.: -20.315570 e -40.312880).',
    };
  }

  const lat = Number(latStr);
  const lon = Number(lonStr);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return {
      ok: false,
      error: 'Coordenadas inválidas: informe valores numéricos finitos.',
    };
  }

  if (lat < -90 || lat > 90) {
    return {
      ok: false,
      error: 'Latitude fora do intervalo permitido (-90 a 90).',
    };
  }

  if (lon < -180 || lon > 180) {
    return {
      ok: false,
      error: 'Longitude fora do intervalo permitido (-180 a 180).',
    };
  }

  return {ok: true, origin: [lon, lat]};
}

/**
 * Restaura a origem salva somente se houver uma tupla [lon, lat] explícita e válida.
 */
export function sanitizeSavedIsochroneOrigin(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const [lon, lat] = raw;
  if (
    typeof lon !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -180 ||
    lon > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return null;
  }
  return [lon, lat];
}
