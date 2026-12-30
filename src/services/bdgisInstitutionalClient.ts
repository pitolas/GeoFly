import type {FeatureCollection, Geometry} from 'geojson';
import type {
  BdgisAuthorizedLayerInfo,
  BdgisAuthSessionInfo,
  BdgisConnectionStatus,
  BdgisConnectorState,
  BdgisFieldMetadata,
  BdgisQueryResponse,
  BdgisSqlAccessModel,
  BuildingFieldMapping,
  BuildingSourceDatasetInfo,
} from '../types/geoarch';
import {
  autoSuggestBuildingFieldMapping,
  evaluateBuildingSourceInfo,
} from './urbanCapacityLoader';

/**
 * Lê exclusivamente a origem institucional explicitamente configurada pela TI no build.
 * Nenhuma URL interna real, credencial ou token é mantida no código-fonte.
 */
export function getConfiguredBdgisApiOrigin(): string | null {
  try {
    const raw = (import.meta as {env?: Record<string, string | undefined>})?.env
      ?.VITE_BDGIS_API_ORIGIN;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function createInitialBdgisConnectorState(
  configuredOrigin: string | null = getConfiguredBdgisApiOrigin(),
): BdgisConnectorState {
  const validated = configuredOrigin ? validateAuthorizedBdgisApiOrigin(configuredOrigin) : null;
  return {
    status: 'awaiting-institutional-config',
    apiOriginConfigured: Boolean(validated?.valid && validated.origin),
    apiOrigin: validated?.valid ? validated.origin : null,
    accessModel: 'delegated-windows-identity',
    session: null,
    authorizedLayers: [],
    selectedLayerId: null,
    lastUpdatedAt: null,
    lastQueriedCount: 0,
    errorMessage: validated && !validated.valid ? validated.error : null,
    warnings: [],
  };
}

function isBlockedGenericHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^fe80:/i.test(host) ||
    /^fc00:/i.test(host) ||
    /^fd[0-9a-f]{2}:/i.test(host)
  );
}

/**
 * Valida a origem da API institucional configurada pela TI.
 * Política estrita:
 * - Apenas HTTPS.
 * - Sem usuário/senha embutidos na URL, sem query ou fragmento.
 * - Bloqueia genericamente hosts privados, loopback e metadata.
 * - Se `allowlistOrigins` for informado, exige correspondência exata da origem.
 */
export function validateAuthorizedBdgisApiOrigin(
  rawOrigin: string | null | undefined,
  allowlistOrigins?: string[],
): {valid: boolean; origin: string | null; error: string | null} {
  if (!rawOrigin || !rawOrigin.trim()) {
    return {
      valid: false,
      origin: null,
      error: 'API institucional BDGIS ainda não configurada pela TI.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin.trim());
  } catch {
    return {
      valid: false,
      origin: null,
      error: 'Origem da API institucional BDGIS inválida.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      origin: null,
      error: 'A API institucional BDGIS deve utilizar HTTPS obrigatório.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      origin: null,
      error: 'Credenciais não podem ser incluídas na URL da API institucional.',
    };
  }

  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return {
      valid: false,
      origin: null,
      error: 'Informe apenas a origem HTTPS (sem caminho) para a API institucional.',
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      valid: false,
      origin: null,
      error: 'A origem da API institucional não deve conter parâmetros ou fragmentos.',
    };
  }

  if (isBlockedGenericHost(parsed.hostname)) {
    return {
      valid: false,
      origin: null,
      error:
        'Hosts privados, loopback ou locais não são liberados genericamente no navegador. Utilize apenas a origem HTTPS publicada e autorizada pela TI.',
    };
  }

  const normalizedOrigin = parsed.origin;

  if (allowlistOrigins && allowlistOrigins.length > 0) {
    const normalizedAllowlist = allowlistOrigins
      .map((o) => {
        try {
          return new URL(o.trim()).origin;
        } catch {
          return null;
        }
      })
      .filter((o): o is string => Boolean(o));

    if (!normalizedAllowlist.includes(normalizedOrigin)) {
      return {
        valid: false,
        origin: null,
        error: 'Origem fora da lista institucional explicitamente autorizada.',
      };
    }
  }

  return {valid: true, origin: normalizedOrigin, error: null};
}

/**
 * Garante que qualquer requisição permaneça estritamente na origem autorizada.
 * Bloqueia desvios de caminho (`..`, `//`) e destinos externos.
 */
export function buildAuthorizedBdgisEndpointUrl(
  authorizedOrigin: string,
  endpointPath: string,
): string {
  const originCheck = validateAuthorizedBdgisApiOrigin(authorizedOrigin, [authorizedOrigin]);
  if (!originCheck.valid || !originCheck.origin) {
    throw new Error(originCheck.error || 'Origem institucional não autorizada.');
  }
  if (
    !endpointPath.startsWith('/api/v1/') ||
    endpointPath.includes('..') ||
    endpointPath.includes('\\')
  ) {
    throw new Error('Caminho de endpoint institucional inválido.');
  }
  const url = new URL(endpointPath, originCheck.origin);
  if (url.origin !== originCheck.origin) {
    throw new Error('Destino de requisição diverge da origem institucional autorizada.');
  }
  return url.toString();
}

export class BdgisInstitutionalError extends Error {
  readonly status: BdgisConnectionStatus;
  readonly httpStatus: number | null;

  constructor(
    message: string,
    status: BdgisConnectionStatus,
    httpStatus: number | null = null,
  ) {
    super(message);
    this.name = 'BdgisInstitutionalError';
    this.status = status;
    this.httpStatus = httpStatus;
  }
}

export interface BdgisClientOptions {
  apiOrigin: string | null;
  allowlistOrigins?: string[];
  fetchImpl?: typeof fetch;
}

const DEFAULT_MAX_PAGE_SIZE = 500;

/**
 * Cliente HTTP restrito para o conector institucional BDGIS (SQL Server via API intermediária).
 * - Nunca acessa o SQL Server diretamente.
 * - Nunca envia usuário/senha nem cabeçalhos de identidade forjados pelo cliente.
 * - Usa `credentials: 'include'` para integração Windows (Kerberos/Negotiate via proxy/IIS).
 * - Usa `redirect: 'error'` para impedir redirecionamento para origens não autorizadas.
 */
export function createBdgisInstitutionalClient(options: BdgisClientOptions) {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  const ensureOrigin = (): string => {
    const check = validateAuthorizedBdgisApiOrigin(
      options.apiOrigin,
      options.allowlistOrigins,
    );
    if (!check.valid || !check.origin) {
      throw new BdgisInstitutionalError(
        check.error || 'API institucional BDGIS aguardando configuração pela TI.',
        'awaiting-institutional-config',
      );
    }
    return check.origin;
  };

  const requestJson = async <T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> => {
    const origin = ensureOrigin();
    const url = buildAuthorizedBdgisEndpointUrl(origin, path);

    let response: Response;
    try {
      response = await fetchFn(url, {
        ...init,
        credentials: 'include',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          ...(init.body ? {'Content-Type': 'application/json'} : {}),
          ...(init.headers ?? {}),
        },
      });
    } catch {
      throw new BdgisInstitutionalError(
        'API institucional BDGIS indisponível ou bloqueada por política de rede/CORS.',
        'unavailable',
      );
    }

    if (response.url) {
      try {
        if (new URL(response.url).origin !== origin) {
          throw new BdgisInstitutionalError(
            'Resposta rejeitada: origem divergente da API institucional autorizada.',
            'unavailable',
          );
        }
      } catch (err) {
        if (err instanceof BdgisInstitutionalError) throw err;
      }
    }

    if (response.status === 401) {
      throw new BdgisInstitutionalError(
        'Autenticação Windows não realizada ou sessão institucional expirada.',
        'unauthenticated',
        401,
      );
    }
    if (response.status === 403) {
      throw new BdgisInstitutionalError(
        'Usuário autenticado sem permissão para acessar esta camada do BDGIS.',
        'unauthorized',
        403,
      );
    }
    if (!response.ok) {
      let detail = `Falha na API institucional (HTTP ${response.status}).`;
      try {
        const body = (await response.json()) as {detail?: string; message?: string};
        if (body?.detail) detail = body.detail;
        else if (body?.message) detail = body.message;
      } catch {
        // mantém mensagem genérica segura
      }
      throw new BdgisInstitutionalError(detail, 'unavailable', response.status);
    }

    return (await response.json()) as T;
  };

  return {
    async checkAuthStatus(signal?: AbortSignal): Promise<BdgisAuthSessionInfo> {
      const data = await requestJson<{
        authenticated?: boolean;
        userIdentity?: string | null;
        displayName?: string | null;
        permissions?: string[];
        accessModel?: BdgisSqlAccessModel;
        authScheme?: BdgisAuthSessionInfo['authScheme'];
        sessionExpiresAt?: string | null;
      }>('/api/v1/auth/me', {method: 'GET', signal});

      if (!data.authenticated) {
        throw new BdgisInstitutionalError(
          'Autenticação Windows não confirmada pelo serviço institucional.',
          'unauthenticated',
          401,
        );
      }

      return {
        authenticated: true,
        userIdentity: data.userIdentity ?? null,
        displayName: data.displayName ?? data.userIdentity ?? null,
        permissions: Array.isArray(data.permissions) ? data.permissions : [],
        accessModel:
          data.accessModel === 'read-only-service-account'
            ? 'read-only-service-account'
            : 'delegated-windows-identity',
        authScheme: data.authScheme ?? 'iis-windows-proxy',
        sessionExpiresAt: data.sessionExpiresAt ?? null,
      };
    },

    async listSources(
      signal?: AbortSignal,
    ): Promise<Array<{id: string; label: string; kind: string; readOnly: boolean}>> {
      const data = await requestJson<{
        sources?: Array<{id: string; label: string; kind: string; readOnly: boolean}>;
      }>('/api/v1/sources', {method: 'GET', signal});
      return Array.isArray(data.sources) ? data.sources : [];
    },

    async listAuthorizedLayers(signal?: AbortSignal): Promise<BdgisAuthorizedLayerInfo[]> {
      const data = await requestJson<{layers?: BdgisAuthorizedLayerInfo[]}>(
        '/api/v1/layers',
        {method: 'GET', signal},
      );
      return Array.isArray(data.layers) ? data.layers : [];
    },

    async getLayerSchema(
      layerId: string,
      signal?: AbortSignal,
    ): Promise<{layerId: string; updatedAt: string | null; fields: BdgisFieldMetadata[]}> {
      const safeId = encodeURIComponent(layerId.trim());
      if (!safeId) {
        throw new BdgisInstitutionalError('Identificador de camada inválido.', 'unavailable');
      }
      return requestJson(`/api/v1/layers/${safeId}/schema`, {method: 'GET', signal});
    },

    async queryBuildingsByStudyArea(params: {
      layerId: string;
      bbox: [number, number, number, number];
      page?: number;
      pageSize?: number;
      signal?: AbortSignal;
    }): Promise<BdgisQueryResponse> {
      const page = Math.max(1, Math.floor(params.page ?? 1));
      const pageSize = Math.max(
        1,
        Math.min(DEFAULT_MAX_PAGE_SIZE, Math.floor(params.pageSize ?? 250)),
      );
      const data = await requestJson<BdgisQueryResponse>(
        '/api/v1/buildings/query/spatial',
        {
          method: 'POST',
          signal: params.signal,
          body: JSON.stringify({
            layerId: params.layerId,
            bbox: params.bbox,
            page,
            pageSize,
          }),
        },
      );
      return normalizeBdgisQueryResponse(data, params.layerId, page, pageSize);
    },

    async queryBuildingsByCadastralCodes(params: {
      layerId: string;
      cadastralCodes: string[];
      page?: number;
      pageSize?: number;
      signal?: AbortSignal;
    }): Promise<BdgisQueryResponse> {
      const page = Math.max(1, Math.floor(params.page ?? 1));
      const pageSize = Math.max(
        1,
        Math.min(DEFAULT_MAX_PAGE_SIZE, Math.floor(params.pageSize ?? 250)),
      );
      const cleanedCodes = params.cadastralCodes
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 200);
      if (cleanedCodes.length === 0) {
        throw new BdgisInstitutionalError(
          'Informe ao menos uma inscrição cadastral válida.',
          'unavailable',
        );
      }
      const data = await requestJson<BdgisQueryResponse>(
        '/api/v1/buildings/query/cadastral',
        {
          method: 'POST',
          signal: params.signal,
          body: JSON.stringify({
            layerId: params.layerId,
            cadastralCodes: cleanedCodes,
            page,
            pageSize,
          }),
        },
      );
      return normalizeBdgisQueryResponse(data, params.layerId, page, pageSize);
    },

    async disconnect(): Promise<void> {
      try {
        await requestJson('/api/v1/auth/logout', {method: 'POST'});
      } catch {
        // Limpeza local de sessão sempre ocorre mesmo se o endpoint não responder
      }
    },
  };
}

function normalizeBdgisQueryResponse(
  raw: BdgisQueryResponse,
  fallbackLayerId: string,
  page: number,
  pageSize: number,
): BdgisQueryResponse {
  const fc: FeatureCollection<Geometry> =
    raw?.featureCollection?.type === 'FeatureCollection' &&
    Array.isArray(raw.featureCollection.features)
      ? raw.featureCollection
      : {type: 'FeatureCollection', features: []};
  return {
    layerId: raw?.layerId || fallbackLayerId,
    crs: raw?.crs || 'EPSG:4326',
    page: typeof raw?.page === 'number' ? raw.page : page,
    pageSize: typeof raw?.pageSize === 'number' ? raw.pageSize : pageSize,
    totalEstimate:
      typeof raw?.totalEstimate === 'number' && Number.isFinite(raw.totalEstimate)
        ? raw.totalEstimate
        : null,
    hasMore: Boolean(raw?.hasMore),
    updatedAt: raw?.updatedAt ?? null,
    warnings: Array.isArray(raw?.warnings) ? raw.warnings : [],
    featureCollection: fc,
  };
}

/**
 * Converte o retorno da API institucional BDGIS em BuildingSourceDatasetInfo,
 * reutilizando exatamente a mesma lógica de avaliação e mapeamento da Fonte B.
 */
export function buildBdgisSqlBuildingSourceInfo(params: {
  layer: BdgisAuthorizedLayerInfo;
  queryResponse: BdgisQueryResponse;
  existingMapping?: BuildingFieldMapping;
}): BuildingSourceDatasetInfo {
  const fieldsFromSchema = params.layer.fields.map((f) => f.name);
  const samplePropsFields = new Set<string>(fieldsFromSchema);
  for (const feat of params.queryResponse.featureCollection.features.slice(0, 50)) {
    if (feat.properties) {
      for (const k of Object.keys(feat.properties)) {
        samplePropsFields.add(k);
      }
    }
  }
  const mapping =
    params.existingMapping ?? autoSuggestBuildingFieldMapping(Array.from(samplePropsFields));

  return evaluateBuildingSourceInfo({
    id: `source-bdgis-sql-${params.layer.id}`,
    sourceType: 'bdgis-enterprise',
    label: `BDGIS Institucional (SQL Server) — ${params.layer.label}`,
    connectionTypeLabel: 'API Institucional Autenticada (somente leitura · Windows Auth)',
    crs: params.queryResponse.crs || params.layer.crs || 'EPSG:4326',
    authStatus: 'connected-session',
    referenceDate: params.queryResponse.updatedAt ?? params.layer.updatedAt ?? null,
    isRestrictedInstitutionalData: true,
    featureCollection: params.queryResponse.featureCollection,
    mapping,
    warnings: [
      'Dados institucionais restritos mantidos exclusivamente na memória desta sessão (não são gravados em IndexedDB ou localStorage).',
      'Não há equivalência automática entre área construída total e área computável.',
      ...params.queryResponse.warnings,
    ],
  });
}

export function formatBdgisStatusLabel(status: BdgisConnectionStatus): string {
  switch (status) {
    case 'awaiting-institutional-config':
      return 'Aguardando configuração institucional';
    case 'connecting':
      return 'Verificando autenticação Windows...';
    case 'unavailable':
      return 'API institucional indisponível';
    case 'unauthenticated':
      return 'Autenticação Windows necessária';
    case 'unauthorized':
      return 'Acesso não autorizado';
    case 'connected':
      return 'Conectado (somente leitura)';
  }
}

export function formatBdgisAccessModelLabel(model: BdgisSqlAccessModel): string {
  return model === 'read-only-service-account'
    ? 'Modelo B — Conta de serviço somente leitura (RBAC na API)'
    : 'Modelo A — Delegação da identidade Windows do usuário';
}
