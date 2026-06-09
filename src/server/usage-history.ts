/**
 * Usage History — tracks per-query token usage over time.
 *
 * Stores the last N queries per session for trend visualization
 * in the admin dashboard.
 */

interface UsageEntry {
  timestamp: number;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  cost: number;
  model: string;
}

const MAX_HISTORY = 50;

/** In-memory usage history per session */
const historyMap = new Map<string, UsageEntry[]>();

/**
 * Record a usage entry for a session.
 */
export function recordUsage(
  sessionId: string,
  entry: Omit<UsageEntry, "timestamp">,
): void {
  let history = historyMap.get(sessionId);
  if (!history) {
    history = [];
    historyMap.set(sessionId, history);
  }
  history.push({ ...entry, timestamp: Date.now() });
  // Keep only the last N entries
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }
}

/**
 * Get usage history for a session.
 */
export function getUsageHistory(sessionId: string, limit = 20): UsageEntry[] {
  const history = historyMap.get(sessionId);
  if (!history) return [];
  return history.slice(-limit);
}

/**
 * Get aggregate stats across all sessions.
 */
export function getGlobalUsageStats(): {
  totalQueries: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheCreationTokens: number;
  totalCacheReadTokens: number;
  totalCost: number;
  sessionCount: number;
} {
  let totalQueries = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheCreationTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCost = 0;

  for (const history of historyMap.values()) {
    for (const entry of history) {
      totalQueries++;
      totalInputTokens += entry.inputTokens;
      totalOutputTokens += entry.outputTokens;
      totalCacheCreationTokens += entry.cacheCreationTokens;
      totalCacheReadTokens += entry.cacheReadTokens;
      totalCost += entry.cost;
    }
  }

  return {
    totalQueries,
    totalInputTokens,
    totalOutputTokens,
    totalCacheCreationTokens,
    totalCacheReadTokens,
    totalCost,
    sessionCount: historyMap.size,
  };
}
