/**
 * Wiki Retrieval Stats — tracks wiki search hit rates.
 *
 * Records each wiki retrieval attempt and whether it found results,
 * providing hit rate metrics for the admin dashboard.
 */

interface RetrievalStats {
  totalQueries: number;
  hits: number;          // queries where results were found
  totalResults: number;  // total number of results across all queries
  avgResultsPerHit: number;
  hitRate: number;       // 0.0 - 1.0
  lastQueryTime: number;
  lastHitTime: number;
}

const stats: RetrievalStats = {
  totalQueries: 0,
  hits: 0,
  totalResults: 0,
  avgResultsPerHit: 0,
  hitRate: 0,
  lastQueryTime: 0,
  lastHitTime: 0,
};

/**
 * Record a wiki retrieval attempt.
 */
export function recordRetrieval(resultCount: number): void {
  stats.totalQueries++;
  stats.lastQueryTime = Date.now();

  if (resultCount > 0) {
    stats.hits++;
    stats.totalResults += resultCount;
    stats.avgResultsPerHit = stats.totalResults / stats.hits;
    stats.lastHitTime = Date.now();
  }

  stats.hitRate = stats.hits / stats.totalQueries;
}

/**
 * Get current retrieval stats.
 */
export function getRetrievalStats(): RetrievalStats {
  return { ...stats };
}
