/**
 * Dashboard API — aggregated metrics endpoint for the admin panel.
 *
 * Combines data from:
 *   1. Context Analyzer — token breakdown by category
 *   2. Wiki Stats — document count, links, tags
 *   3. Usage History — per-query token trends
 *   4. Wiki Retrieval Stats — hit rate metrics
 */
import type { Hono } from "hono";
import { loadConfig } from "../../config.js";
import { analyzeContext } from "../../context/analyzer.js";
import { WikiIndexer } from "../../wiki/indexer.js";
import { getRetrievalStats } from "../../wiki/retrieval-stats.js";
import { getUsageHistory, getGlobalUsageStats } from "../usage-history.js";
import { buildMcpView } from "./mcp.js";
import { getWorkflowHistory, getWorkflowStats } from "../../features/workflow/server/history.js";
import { workflowRegistry } from "../features/registry.js";
import { buildOverview as buildCoCopilotOverview } from "../../features/co-copilot/server/overview.js";
import { buildCronOverview } from "../../features/cron/server/overview.js";

interface AppState {
  currentModel: string;
  availableModels: string[];
}

/** Shared wiki indexer (reuses from wiki routes if available) */
let dashWikiIndexer: WikiIndexer | null = null;
let dashWikiLastScan = 0;
const WIKI_RESCAN_INTERVAL = 60_000;

async function getWikiIndexer(): Promise<WikiIndexer | null> {
  const config = loadConfig();
  if (!config.obsidian?.vaultPath) return null;

  const now = Date.now();
  if (!dashWikiIndexer || now - dashWikiLastScan > WIKI_RESCAN_INTERVAL) {
    dashWikiIndexer = new WikiIndexer();
    await dashWikiIndexer.scan(config.obsidian.vaultPath);
    dashWikiLastScan = now;
  }
  return dashWikiIndexer;
}

export function registerDashboardRoutes(app: Hono, state: AppState) {
  app.get("/api/dashboard", async (c) => {
    try {
      const sessionId = c.req.query("sessionId") || "";
      const conversationId = c.req.query("conversationId") || "";
      const model = c.req.query("model") || state.currentModel;

      // Gather all data in parallel
      const [contextData, wikiData, retrievalStats, usageHistory, globalStats, coCopilot, cron] =
        await Promise.all([
          // Context breakdown
          analyzeContext(sessionId, conversationId, model),
          // Wiki stats
          getWikiStats(),
          // Wiki retrieval hit rate
          Promise.resolve(getRetrievalStats()),
          // Usage history for current session
          Promise.resolve(getUsageHistory(sessionId, 20)),
          // Global usage stats
          Promise.resolve(getGlobalUsageStats()),
          // Co-copilot overview (experiences, todos, scheduler)
          buildCoCopilotOverview().catch(() => null),
          // Cron overview (jobs, recent runs, stats)
          buildCronOverview().catch(() => null),
        ]);

      const current = workflowRegistry.get(sessionId);
      // Owner-level (full scope) users see ALL active workflows globally, not
      // just their own session's. Other scopes see only their own.
      const auth = (c as unknown as { get: (k: string) => { scope?: string } | undefined }).get("auth");
      const isOwner = auth?.scope === "full";
      const workflow = {
        current: current && current.isActive() ? current.snapshot() : null,
        history: getWorkflowHistory(sessionId, 10),
        stats: getWorkflowStats(sessionId),
        ...(isOwner ? { global: workflowRegistry.listActive() } : {}),
      };

      return c.json({
        context: contextData,
        wiki: wikiData,
        retrieval: retrievalStats,
        usageHistory,
        globalStats,
        workflow,
        mcp: buildMcpView(sessionId),
        coCopilot,
        cron,
        timestamp: Date.now(),
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}

async function getWikiStats(): Promise<{
  enabled: boolean;
  totalPages: number;
  totalLinks: number;
  totalTags: number;
  uniqueTags: string[];
  pagesByDir: Record<string, number>;
  orphans: number;
  lastIndexed: string | null;
} | null> {
  try {
    const indexer = await getWikiIndexer();
    if (!indexer) return null;

    const entries = indexer.getEntries();
    const tags = indexer.getAllTags();
    const totalLinks = entries.reduce((sum, e) => sum + e.links.length, 0);

    const byDir: Record<string, number> = {};
    for (const e of entries) {
      const dir = e.relativePath.split("/").slice(0, 2).join("/");
      byDir[dir] = (byDir[dir] || 0) + 1;
    }

    // Count orphans (pages with no incoming links)
    const linkedTitles = new Set<string>();
    for (const e of entries) {
      for (const link of e.links) {
        linkedTitles.add(link.toLowerCase());
      }
    }
    const orphans = entries.filter(
      (e) => !linkedTitles.has(e.title.toLowerCase()),
    ).length;

    return {
      enabled: true,
      totalPages: entries.length,
      totalLinks,
      totalTags: tags.length,
      uniqueTags: tags.slice(0, 20),
      pagesByDir: byDir,
      orphans,
      lastIndexed: new Date(dashWikiLastScan).toISOString(),
    };
  } catch {
    return null;
  }
}
