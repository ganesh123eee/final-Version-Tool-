export interface PerfEntry {
  kind: 'page' | 'api' | 'action' | 'query';
  name: string;
  durationMs: number;
  meta?: Record<string, any>;
  timestamp: string;
}

const MAX_PERF_ENTRIES = 100;

function pushEntry(entry: PerfEntry) {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (!Array.isArray(w.__ASSESSPRO_PERF__)) {
    w.__ASSESSPRO_PERF__ = [];
  }
  w.__ASSESSPRO_PERF__.push(entry);
  if (w.__ASSESSPRO_PERF__.length > MAX_PERF_ENTRIES) {
    w.__ASSESSPRO_PERF__.shift();
  }
}

export function startPerfTimer(
  kind: PerfEntry['kind'],
  name: string,
  meta?: Record<string, any>
): (extraMeta?: Record<string, any>) => number {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return (extraMeta?: Record<string, any>) => {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const durationMs = Math.round((t1 - t0) * 10) / 10;
    const mergedMeta = meta || extraMeta ? { ...(meta || {}), ...(extraMeta || {}) } : undefined;
    pushEntry({
      kind,
      name,
      durationMs,
      meta: mergedMeta,
      timestamp: new Date().toISOString()
    });
    if (durationMs >= 250 || kind === 'page' || kind === 'action') {
      const detail = mergedMeta ? ` ${JSON.stringify(mergedMeta)}` : '';
      console.info(`[Perf:${kind}] ${name} took ${(durationMs / 1000).toFixed(3)}s (${durationMs}ms)${detail}`);
    }
    return durationMs;
  };
}

export async function measureAsync<T>(
  kind: PerfEntry['kind'],
  name: string,
  fn: () => Promise<T>,
  meta?: Record<string, any>
): Promise<T> {
  const end = startPerfTimer(kind, name, meta);
  try {
    const res = await fn();
    end();
    return res;
  } catch (err) {
    end({ error: true });
    throw err;
  }
}

export function getPerfEntries(): PerfEntry[] {
  if (typeof window === 'undefined') return [];
  return ((window as any).__ASSESSPRO_PERF__ || []) as PerfEntry[];
}
