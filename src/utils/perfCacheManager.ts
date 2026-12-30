/**
 * Fase 9.2.8.2 — Gerenciador de Cache LRU com Orçamento de Memória e Telemetria de Desempenho.
 *
 * Princípios:
 * - Zero overhead quando o painel de desempenho está fechado (loop de FPS só roda sob demanda).
 * - Nunca fabrica métricas: valores indisponíveis são retornados como `null`.
 * - Não altera fórmulas, tolerâncias nem resultados numéricos dos motores geoespaciais.
 */

export interface LruCacheStats {
  name: string;
  entries: number;
  maxEntries: number;
  bytesUsed: number;
  maxBytes: number;
  hits: number;
  misses: number;
  evictions: number;
}

/**
 * Cache LRU real (get/has com refresh de recência) limitado simultaneamente
 * por quantidade máxima de entradas e orçamento máximo em bytes.
 */
export class ByteBudgetLruCache<V> {
  private readonly map = new Map<string, {value: V; bytes: number}>();
  private bytesUsed = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(
    public readonly name: string,
    public maxEntries: number,
    public maxBytes: number,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get currentBytes(): number {
    return this.bytesUsed;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    // Refresh recency (move para o final como mais recentemente usado)
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: V, bytes: number): void {
    const safeBytes = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
    const prev = this.map.get(key);
    if (prev) {
      this.bytesUsed = Math.max(0, this.bytesUsed - prev.bytes);
      this.map.delete(key);
    }

    // Não armazena item isolado maior que o orçamento total
    if (this.maxBytes > 0 && safeBytes > this.maxBytes) {
      this.evictions += 1;
      return;
    }

    this.map.set(key, {value, bytes: safeBytes});
    this.bytesUsed += safeBytes;

    while (
      this.map.size > 0 &&
      (this.map.size > this.maxEntries || (this.maxBytes > 0 && this.bytesUsed > this.maxBytes))
    ) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) {
        this.bytesUsed = Math.max(0, this.bytesUsed - oldest.bytes);
      }
      this.map.delete(oldestKey);
      this.evictions += 1;
    }
  }

  delete(key: string): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.bytesUsed = Math.max(0, this.bytesUsed - entry.bytes);
    return this.map.delete(key);
  }

  deleteByPrefix(prefix: string): number {
    let removed = 0;
    for (const [k, entry] of Array.from(this.map.entries())) {
      if (k.startsWith(prefix)) {
        this.bytesUsed = Math.max(0, this.bytesUsed - entry.bytes);
        this.map.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.map.clear();
    this.bytesUsed = 0;
  }

  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  getStats(): LruCacheStats {
    return {
      name: this.name,
      entries: this.map.size,
      maxEntries: this.maxEntries,
      bytesUsed: this.bytesUsed,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}

export interface PerfAlert {
  severity: 'info' | 'warning';
  code: string;
  message: string;
}

export interface PerfTelemetrySnapshot {
  approxFps: number | null;
  lastMdtLoadMs: number | null;
  lastMeshGenMs: number | null;
  lastViewUpdateMs: number | null;
  renderedVertices: number | null;
  renderedTriangles: number | null;
  cachedRasterBlocks: number;
  estimatedCacheBytes: number;
  caches: LruCacheStats[];
  jsHeapUsedBytes: number | null;
  jsHeapLimitBytes: number | null;
  activeTasks: number;
  cancelledTasks: number;
  alerts: PerfAlert[];
}

type CacheStatsProvider = () => LruCacheStats[];
type CacheClearHandler = () => void;

const cacheStatsProviders = new Set<CacheStatsProvider>();
const cacheClearHandlers = new Set<CacheClearHandler>();

export function registerPerfCacheProvider(
  provider: CacheStatsProvider,
  onClear?: CacheClearHandler,
): () => void {
  cacheStatsProviders.add(provider);
  if (onClear) cacheClearHandlers.add(onClear);
  return () => {
    cacheStatsProviders.delete(provider);
    if (onClear) cacheClearHandlers.delete(onClear);
  };
}

export function clearAllManagedPerfCaches(): void {
  for (const fn of cacheClearHandlers) {
    try {
      fn();
    } catch {
      // ignora erro isolado ao limpar cache
    }
  }
}

const state = {
  approxFps: null as number | null,
  lastMdtLoadMs: null as number | null,
  lastMeshGenMs: null as number | null,
  lastViewUpdateMs: null as number | null,
  renderedVertices: null as number | null,
  renderedTriangles: null as number | null,
  activeTasks: 0,
  cancelledTasks: 0,
};

export function recordMdtLoadDurationMs(ms: number): void {
  if (Number.isFinite(ms) && ms >= 0) {
    state.lastMdtLoadMs = Number(ms.toFixed(1));
  }
}

export function recordMeshGenDurationMs(ms: number): void {
  if (Number.isFinite(ms) && ms >= 0) {
    state.lastMeshGenMs = Number(ms.toFixed(1));
  }
}

export function recordViewUpdateDurationMs(ms: number): void {
  if (Number.isFinite(ms) && ms >= 0) {
    state.lastViewUpdateMs = Number(ms.toFixed(1));
  }
}

export function recordRenderedGeometryStats(
  vertices: number | null,
  triangles: number | null,
): void {
  state.renderedVertices =
    typeof vertices === 'number' && Number.isFinite(vertices) && vertices >= 0
      ? Math.round(vertices)
      : null;
  state.renderedTriangles =
    typeof triangles === 'number' && Number.isFinite(triangles) && triangles >= 0
      ? Math.round(triangles)
      : null;
}

export function beginPerfTask(): () => void {
  state.activeTasks += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    state.activeTasks = Math.max(0, state.activeTasks - 1);
  };
}

export function recordCancelledPerfTask(count = 1): void {
  if (Number.isFinite(count) && count > 0) {
    state.cancelledTasks += Math.floor(count);
  }
}

export function resetPerfTelemetry(): void {
  state.approxFps = null;
  state.lastMdtLoadMs = null;
  state.lastMeshGenMs = null;
  state.lastViewUpdateMs = null;
  state.renderedVertices = null;
  state.renderedTriangles = null;
  state.activeTasks = 0;
  state.cancelledTasks = 0;
}

let fpsRafId: number | null = null;
let fpsSubscriberCount = 0;

/**
 * Inicia o medidor leve de FPS apenas enquanto o painel estiver aberto.
 * Retorna função de parada obrigatória para garantir zero overhead quando recolhido.
 */
export function startFpsSampler(onFps?: (fps: number) => void): () => void {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return () => {};
  }
  fpsSubscriberCount += 1;
  let stopped = false;

  if (fpsRafId === null) {
    let frames = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      if (fpsSubscriberCount <= 0) {
        fpsRafId = null;
        return;
      }
      frames += 1;
      const elapsed = now - lastTs;
      if (elapsed >= 500) {
        const fps = Math.round((frames * 1000) / Math.max(1, elapsed));
        state.approxFps = fps;
        frames = 0;
        lastTs = now;
        onFps?.(fps);
      }
      fpsRafId = window.requestAnimationFrame(tick);
    };

    fpsRafId = window.requestAnimationFrame(tick);
  }

  return () => {
    if (stopped) return;
    stopped = true;
    fpsSubscriberCount = Math.max(0, fpsSubscriberCount - 1);
    if (fpsSubscriberCount === 0 && fpsRafId !== null) {
      window.cancelAnimationFrame(fpsRafId);
      fpsRafId = null;
    }
  };
}

function readJsHeap(): {used: number | null; limit: number | null} {
  try {
    const perfAny =
      typeof performance !== 'undefined'
        ? (performance as unknown as {
            memory?: {usedJSHeapSize?: number; jsHeapSizeLimit?: number};
          })
        : null;
    const mem = perfAny?.memory;
    if (!mem) return {used: null, limit: null};
    return {
      used: typeof mem.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : null,
      limit: typeof mem.jsHeapSizeLimit === 'number' ? mem.jsHeapSizeLimit : null,
    };
  } catch {
    return {used: null, limit: null};
  }
}

export const PERF_CACHE_WARN_BYTES = 64 * 1024 * 1024; // 64 MB
export const PERF_LOW_FPS_WARN = 20;
export const PERF_SLOW_UPDATE_WARN_MS = 120;

export function getPerfTelemetrySnapshot(): PerfTelemetrySnapshot {
  const caches: LruCacheStats[] = [];
  for (const provider of cacheStatsProviders) {
    try {
      caches.push(...provider());
    } catch {
      // ignora provider com erro
    }
  }

  const cachedRasterBlocks = caches.reduce((sum, c) => sum + c.entries, 0);
  const estimatedCacheBytes = caches.reduce((sum, c) => sum + c.bytesUsed, 0);
  const heap = readJsHeap();

  const alerts: PerfAlert[] = [];
  if (estimatedCacheBytes >= PERF_CACHE_WARN_BYTES) {
    alerts.push({
      severity: 'warning',
      code: 'CACHE_MEMORY_HIGH',
      message: `Caches gerenciados acima de ${(estimatedCacheBytes / (1024 * 1024)).toFixed(1)} MB. Considere limpar caches ou remover MDTs não utilizados.`,
    });
  }
  if (heap.used !== null && heap.limit !== null && heap.limit > 0 && heap.used / heap.limit >= 0.8) {
    alerts.push({
      severity: 'warning',
      code: 'JS_HEAP_HIGH',
      message: `Uso de memória JS em ${Math.round((heap.used / heap.limit) * 100)}% do limite do navegador.`,
    });
  }
  if (state.approxFps !== null && state.approxFps > 0 && state.approxFps < PERF_LOW_FPS_WARN) {
    alerts.push({
      severity: 'warning',
      code: 'LOW_FPS',
      message: `FPS aproximado baixo (${state.approxFps} fps). Reduza camadas simultâneas ou o exagero/densidade em áreas extensas.`,
    });
  }
  if (state.lastViewUpdateMs !== null && state.lastViewUpdateMs >= PERF_SLOW_UPDATE_WARN_MS) {
    alerts.push({
      severity: 'info',
      code: 'SLOW_VIEW_UPDATE',
      message: `Última atualização de visualização levou ${state.lastViewUpdateMs.toFixed(1)} ms.`,
    });
  }

  return {
    approxFps: state.approxFps,
    lastMdtLoadMs: state.lastMdtLoadMs,
    lastMeshGenMs: state.lastMeshGenMs,
    lastViewUpdateMs: state.lastViewUpdateMs,
    renderedVertices: state.renderedVertices,
    renderedTriangles: state.renderedTriangles,
    cachedRasterBlocks,
    estimatedCacheBytes,
    caches,
    jsHeapUsedBytes: heap.used,
    jsHeapLimitBytes: heap.limit,
    activeTasks: state.activeTasks,
    cancelledTasks: state.cancelledTasks,
    alerts,
  };
}

export function formatBytesPtBr(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return 'Indisponível';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
