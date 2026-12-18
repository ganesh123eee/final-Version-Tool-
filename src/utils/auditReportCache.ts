import type { LifecycleReportSummary } from './auditLifecycle';

interface CachedSummaryEntry {
  versionKey: string;
  summary: LifecycleReportSummary;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 60;
const COMPLETED_TTL_MS = 15 * 60_000; // 15 minutes for completed immutable records
const ACTIVE_TTL_MS = 60_000; // 1 minute for in-progress records

const summaryCache = new Map<string, CachedSummaryEntry>();

export function getCachedAuditLifecycleSummary(
  cacheKey: string,
  versionKey: string
): LifecycleReportSummary | null {
  const entry = summaryCache.get(cacheKey);
  if (!entry) return null;
  if (entry.versionKey !== versionKey || entry.expiresAt <= Date.now()) {
    summaryCache.delete(cacheKey);
    return null;
  }
  return entry.summary;
}

export function setCachedAuditLifecycleSummary(
  cacheKey: string,
  versionKey: string,
  summary: LifecycleReportSummary,
  isCompleted: boolean
): void {
  if (summaryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = summaryCache.keys().next().value;
    if (oldestKey) summaryCache.delete(oldestKey);
  }
  summaryCache.set(cacheKey, {
    versionKey,
    summary,
    expiresAt: Date.now() + (isCompleted ? COMPLETED_TTL_MS : ACTIVE_TTL_MS)
  });
}

export function invalidateAuditLifecycleCache(entityId?: string): void {
  if (!entityId) {
    summaryCache.clear();
    return;
  }
  for (const key of Array.from(summaryCache.keys())) {
    if (key.includes(entityId)) {
      summaryCache.delete(key);
    }
  }
}
