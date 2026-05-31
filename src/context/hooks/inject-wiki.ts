/**
 * injectWiki Hook — searches the Obsidian vault for relevant wiki entries
 * and injects them into the system prompt as context.
 *
 * This hook runs after injectMemory and before buildOptions.
 * It only activates when:
 *   1. config.obsidian is configured
 *   2. config.obsidian.syncMemory is true (wiki injection enabled)
 */
import type { ContextHook } from "../types.js";
import { WikiIndexer } from "../../wiki/indexer.js";
import { WikiRetriever } from "../../wiki/retriever.js";
import { resolveSessionIdentity } from "../../wiki/permission.js";
import type { SessionIdentity } from "../../wiki/types.js";

/** Shared indexer instance (lazy-initialized, reused across calls) */
let sharedIndexer: WikiIndexer | null = null;
let lastScanTime = 0;
const RESCAN_INTERVAL = 60_000; // Re-scan every 60 seconds

async function getIndexer(vaultPath: string): Promise<WikiIndexer> {
  const now = Date.now();

  if (!sharedIndexer || now - lastScanTime > RESCAN_INTERVAL) {
    sharedIndexer = new WikiIndexer();
    await sharedIndexer.scan(vaultPath);
    lastScanTime = now;
  } else {
    // Try incremental scan for efficiency
    await sharedIndexer.incrementalScan(vaultPath);
    lastScanTime = now;
  }

  return sharedIndexer;
}

/**
 * Build a search query from the user's message and conversation context.
 * Prioritizes the user's actual message for better relevance.
 */
function buildSearchQuery(state: { prompt?: string; conversationId: string; agentName: string }): string {
  const parts: string[] = [];

  // Use user's actual message as primary search query (most relevant)
  if (state.prompt) {
    // Remove slash commands and clean up
    const cleanPrompt = state.prompt.replace(/^\/\w+\s*/, "").trim();
    if (cleanPrompt) {
      parts.push(cleanPrompt);
    }
  }

  // Use conversation ID as fallback/supplement
  if (state.conversationId && parts.length === 0) {
    parts.push(state.conversationId.replace(/[-_]/g, " "));
  }

  // Use agent name as additional context if not default
  if (state.agentName && state.agentName !== "default") {
    parts.push(state.agentName);
  }

  return parts.join(" ");
}

/**
 * Resolve session identity from the current context.
 * For now, defaults to CLI/owner. Will be extended with
 * DingTalk user info when available.
 */
function getSessionIdentity(state: { config: any; conversationId: string }): SessionIdentity {
  // Check if this is a DingTalk session
  const isDingTalk = state.conversationId.startsWith("cid");
  const channel = isDingTalk ? "dingtalk" : "cli";

  // Load role config from obsidian.permissions.sessionRoles
  const roleConfig = state.config.obsidian?.permissions?.sessionRoles;

  return resolveSessionIdentity(channel, undefined, roleConfig);
}

/**
 * Format retrieval results into injectable context text.
 */
function formatWikiContext(results: Array<{ entry: any; score: number; snippet: string }>): string {
  if (results.length === 0) return "";

  const sections = results.map((r) => {
    const source = `[[${r.entry.relativePath}]]`;
    const tags = r.entry.tags.length > 0 ? ` (${r.entry.tags.join(", ")})` : "";
    return `### ${r.entry.title}${tags}\nSource: ${source} | Relevance: ${(r.score * 100).toFixed(0)}%\n\n${r.snippet}`;
  });

  return `\n\n## Related Knowledge (from Obsidian Wiki)\n\n${sections.join("\n\n---\n\n")}\n`;
}

const injectWiki: ContextHook = async (state) => {
  // Guard: only run if Obsidian is configured and wiki injection is enabled
  const obsidian = state.config.obsidian;
  if (!obsidian?.vaultPath || !obsidian.syncMemory) {
    return state;
  }

  try {
    const indexer = await getIndexer(obsidian.vaultPath);
    const retriever = new WikiRetriever(indexer);
    const identity = getSessionIdentity(state);
    const query = buildSearchQuery(state);

    const results = retriever.retrieve(query, identity, {
      topK: 5,
      minScore: 0.3,
    });

    if (results.length === 0) {
      return state;
    }

    const wikiContext = formatWikiContext(results);

    return {
      ...state,
      wikiContext,
    };
  } catch (err) {
    console.warn(`[injectWiki] Wiki search failed: ${err instanceof Error ? err.message : String(err)}`);
    return state; // Graceful degradation: continue without wiki context
  }
};

export default injectWiki;
