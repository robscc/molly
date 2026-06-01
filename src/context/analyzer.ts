/**
 * Context Analyzer — estimates token usage breakdown by category.
 *
 * Inspired by Claude Code's `/context` command. Provides a diagnostic
 * view of how the context window is being consumed.
 *
 * Token estimation uses a mixed-language heuristic:
 *   ~1 token per 3 characters (blended CJK + Latin)
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig } from "../config.js";
import { readPublicMemory } from "../memory/public.js";
import { skillRegistry } from "../skills/registry.js";
import { loadAllSkillContents } from "../skills/loader.js";
import { sessionManager } from "../server/session-manager.js";

// ─── Types ─────────────────────────────────────────────────────

export interface ContextCategory {
  /** Category identifier */
  name: string;
  /** Human-readable label */
  label: string;
  /** Estimated token count */
  tokens: number;
  /** Number of items (skills, tools, etc.) */
  items?: number;
  /** Additional detail string */
  detail?: string;
}

export interface ContextBreakdown {
  /** Current model name */
  model: string;
  /** Model's context window in tokens */
  contextWindow: number;
  /** Per-category breakdown */
  categories: ContextCategory[];
  /** Total estimated tokens across all categories */
  totalEstimated: number;
  /** Usage percentage (0-100) */
  usagePercent: number;
  /** Actionable suggestions for reducing context */
  suggestions: string[];
  /** Cumulative actual usage from last SDK result (if available) */
  lastUsage?: {
    inputTokens: number;
    outputTokens: number;
    cost: number;
  };
}

// ─── Token estimation ──────────────────────────────────────────

/**
 * Estimate token count from text content.
 *
 * Uses a mixed-language heuristic (~3 chars per token) that works
 * reasonably well for content blending CJK and Latin scripts.
 * This is an approximation — actual tokenizer output varies by model.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3);
}

/**
 * Format token count for display (e.g., 1234 → "1.2k").
 */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

// ─── Model context windows ─────────────────────────────────────

const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  "claude-opus-4-6": 200_000,
  "claude-opus-4-5-20251101": 200_000,
  "claude-sonnet-4-6": 200_000,
  "claude-haiku-4-5": 200_000,
  "qwen3.7-max[1M]": 1_000_000,
  "qwen3.7-max": 131_072,
  "qwen3.6-plus": 131_072,
  "glm-5.1": 128_000,
  "deepseek-v4-pro": 128_000,
  "deepseek-v4-flash": 128_000,
};

const DEFAULT_CONTEXT_WINDOW = 200_000;

function getModelContextWindow(model: string): number {
  // Exact match
  if (MODEL_CONTEXT_WINDOWS[model]) return MODEL_CONTEXT_WINDOWS[model];
  // Partial match (e.g., "aliyun/qwen3.7-max[1M]" contains "qwen3.7-max[1M]")
  for (const [key, val] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
    if (model.includes(key)) return val;
  }
  // 1M context marker
  if (model.includes("1M")) return 1_000_000;
  return DEFAULT_CONTEXT_WINDOW;
}

// ─── Category analyzers ────────────────────────────────────────

async function getAgentPromptTokens(conversationId: string, config: ReturnType<typeof loadConfig>): Promise<{ tokens: number; agentName: string }> {
  const routingPath = join(config.dataDir, "routing.json");
  let agentName = "default";

  if (existsSync(routingPath)) {
    try {
      const content = await readFile(routingPath, "utf-8");
      const routing = JSON.parse(content);
      const rule = routing.rules?.find(
        (r: any) => r.match?.conversationId === conversationId
      );
      if (rule) agentName = rule.agent;
    } catch {
      // Fall through to default
    }
  }

  const agentPath = join(config.dataDir, "agents", `${agentName}.md`);
  if (!existsSync(agentPath)) {
    const fallback = join(config.dataDir, "agents", "default.md");
    if (existsSync(fallback)) {
      const content = await readFile(fallback, "utf-8");
      return { tokens: estimateTokens(content), agentName: "default" };
    }
    return { tokens: 0, agentName };
  }

  const content = await readFile(agentPath, "utf-8");
  return { tokens: estimateTokens(content), agentName };
}

async function getMemoryTokens(config: ReturnType<typeof loadConfig>): Promise<number> {
  const memory = await readPublicMemory(config.dataDir);
  return estimateTokens(memory || "");
}

async function getWikiTokens(config: ReturnType<typeof loadConfig>): Promise<number> {
  if (!config.obsidian?.vaultPath || !config.obsidian.syncMemory) return 0;

  // Wiki context is dynamic per-query — estimate from index size
  const indexPath = join(config.obsidian.vaultPath, "Molly", "Wiki", "INDEX.md");
  if (!existsSync(indexPath)) return 0;

  const content = await readFile(indexPath, "utf-8");
  // Typical injection is top-K results, not the full index
  // Estimate ~30% of index size as typical injection
  return Math.ceil(estimateTokens(content) * 0.3);
}

async function getSkillsTokens(): Promise<{ tokens: number; items: number; details: string[] }> {
  const contents = await loadAllSkillContents();
  let totalTokens = 0;
  const details: string[] = [];

  for (const [name, content] of contents) {
    const tokens = estimateTokens(content);
    totalTokens += tokens;
    details.push(`${name} (${formatTokens(tokens)})`);
  }

  return { tokens: totalTokens, items: contents.size, details };
}

async function getHistoryTokens(sessionId: string): Promise<{ tokens: number; messages: number }> {
  // Read SDK transcript for comprehensive history (includes tool results)
  const sdkSessionsDir = join(process.env.HOME || "~", ".claude", "projects");
  const sanitizedCwd = process.cwd().replace(/[^a-zA-Z0-9]/g, "-");
  const transcriptPath = join(sdkSessionsDir, sanitizedCwd, `${sessionId}.jsonl`);

  if (existsSync(transcriptPath)) {
    try {
      const content = await readFile(transcriptPath, "utf-8");
      let totalChars = 0;
      let messageCount = 0;

      for (const line of content.trim().split("\n")) {
        if (!line) continue;
        try {
          const entry = JSON.parse(line);
          if (entry.type === "user") {
            const blocks = entry.message?.content as Array<{ type: string; text?: string }> | undefined;
            if (Array.isArray(blocks)) {
              for (const b of blocks) {
                if (b.type === "text" && b.text) totalChars += b.text.length;
              }
            }
            messageCount++;
          } else if (entry.type === "assistant" && !entry.isSidechain) {
            const blocks = entry.message?.content as Array<{ type: string; text?: string; input?: unknown }> | undefined;
            if (Array.isArray(blocks)) {
              for (const b of blocks) {
                if (b.type === "text" && b.text) totalChars += b.text.length;
                // Tool use inputs — estimate their serialized size
                if (b.type === "tool_use" && b.input) {
                  totalChars += JSON.stringify(b.input).length;
                }
              }
            }
          } else if (entry.type === "tool_result") {
            // Tool results can be large — count but cap per-result
            const blocks = entry.content as Array<{ type: string; text?: string }> | undefined;
            if (Array.isArray(blocks)) {
              for (const b of blocks) {
                if (b.text) {
                  // Cap individual tool results at ~4k tokens worth of chars
                  totalChars += Math.min(b.text.length, 12_000);
                }
              }
            }
          }
        } catch {
          // Skip malformed entries
        }
      }

      return { tokens: estimateTokensFromChars(totalChars), messages: messageCount };
    } catch {
      // Fall through to session manager
    }
  }

  // Fallback: use session manager's in-memory history
  const session = sessionManager.getSession(sessionId);
  if (!session) return { tokens: 0, messages: 0 };

  const historyText = session.messageHistory.map((m) => m.content).join("\n");
  return {
    tokens: estimateTokens(historyText),
    messages: session.messageHistory.length,
  };
}

/** Token count from raw character count (same heuristic as estimateTokens) */
function estimateTokensFromChars(chars: number): number {
  return Math.ceil(chars / 3);
}

function getMcpToolTokens(config: ReturnType<typeof loadConfig>): { tokens: number; items: number; details: string[] } {
  const tools: Array<{ name: string; estimatedTokens: number }> = [
    // Built-in Claude Code preset tools (estimated)
    { name: "Claude Code tools", estimatedTokens: 12_000 },
    // Molly custom MCP tools
    { name: "Molly tools (send_message)", estimatedTokens: 300 },
  ];

  if (config.dingtalkAppKey) {
    tools.push({ name: "DingTalk Docs", estimatedTokens: 3_500 });
  }
  if (config.webSearch?.apiToken) {
    tools.push({ name: "WebSearch", estimatedTokens: 500 });
  }

  const totalTokens = tools.reduce((sum, t) => sum + t.estimatedTokens, 0);
  const details = tools.map((t) => `${t.name} (~${formatTokens(t.estimatedTokens)})`);

  return { tokens: totalTokens, items: tools.length, details };
}

// ─── Suggestions ───────────────────────────────────────────────

function buildSuggestions(categories: ContextCategory[]): string[] {
  const suggestions: string[] = [];
  const total = categories.reduce((sum, c) => sum + c.tokens, 0);

  for (const cat of categories) {
    if (total === 0) break;
    const pct = (cat.tokens / total) * 100;

    if (cat.name === "history" && pct > 50) {
      suggestions.push("Conversation history is consuming >50% of context. Consider /compact to summarize older turns.");
    }
    if (cat.name === "skills" && cat.items && cat.items > 10) {
      suggestions.push(`${cat.items} skills loaded. Use /skill disable to remove unused skills and free context.`);
    }
    if (cat.name === "memory" && cat.tokens > 5_000) {
      suggestions.push("Public memory is large. Consider summarizing or trimming stale entries.");
    }
    if (cat.name === "wiki" && cat.tokens > 3_000) {
      suggestions.push("Wiki injection is sizeable. Review wiki INDEX.md for overly broad entries.");
    }
  }

  const usagePct = total > 0 ? (total / DEFAULT_CONTEXT_WINDOW) * 100 : 0;
  if (usagePct > 80) {
    suggestions.push("Context is above 80% capacity. Quality may degrade — consider starting a new session or compacting.");
  }

  if (suggestions.length === 0) {
    suggestions.push("Context usage looks healthy. No immediate optimizations needed.");
  }

  return suggestions;
}

// ─── Main API ──────────────────────────────────────────────────

/**
 * Analyze the current context breakdown for a session.
 */
export async function analyzeContext(
  sessionId: string,
  conversationId: string,
  modelOverride?: string,
): Promise<ContextBreakdown> {
  const config = loadConfig();
  const model = modelOverride || config.model;
  const contextWindow = getModelContextWindow(model);

  // Gather all categories in parallel
  const [
    agentResult,
    memoryTokens,
    wikiTokens,
    skillsResult,
    historyResult,
    mcpResult,
  ] = await Promise.all([
    getAgentPromptTokens(conversationId, config),
    getMemoryTokens(config),
    getWikiTokens(config),
    getSkillsTokens(),
    sessionId ? getHistoryTokens(sessionId) : Promise.resolve({ tokens: 0, messages: 0 }),
    Promise.resolve(getMcpToolTokens(config)),
  ]);

  const categories: ContextCategory[] = [
    {
      name: "agent",
      label: "Agent prompt",
      tokens: agentResult.tokens,
      detail: agentResult.agentName,
    },
    {
      name: "memory",
      label: "Public memory",
      tokens: memoryTokens,
    },
    {
      name: "wiki",
      label: "Wiki context",
      tokens: wikiTokens,
      detail: config.obsidian?.syncMemory ? "enabled" : "disabled",
    },
    {
      name: "skills",
      label: "Skills",
      tokens: skillsResult.tokens,
      items: skillsResult.items,
      detail: skillsResult.details.join(", "),
    },
    {
      name: "tools",
      label: "System tools",
      tokens: mcpResult.tokens,
      items: mcpResult.items,
      detail: mcpResult.details.join(", "),
    },
    {
      name: "history",
      label: "Conversation history",
      tokens: historyResult.tokens,
      items: historyResult.messages,
      detail: `${historyResult.messages} messages`,
    },
  ];

  const totalEstimated = categories.reduce((sum, c) => sum + c.tokens, 0);
  const usagePercent = Math.min(100, (totalEstimated / contextWindow) * 100);
  const suggestions = buildSuggestions(categories);

  // Get last known actual usage from session
  const lastUsage = getSessionUsage(sessionId);

  return {
    model,
    contextWindow,
    categories,
    totalEstimated,
    usagePercent,
    suggestions,
    lastUsage: lastUsage ?? undefined,
  };
}

// ─── Session usage tracking ────────────────────────────────────

/** In-memory store of last known usage per session */
const sessionUsageMap = new Map<string, { inputTokens: number; outputTokens: number; cost: number }>();

/**
 * Record actual SDK usage for a session (called from query-executor on result).
 */
export function recordSessionUsage(
  sessionId: string,
  usage: { inputTokens: number; outputTokens: number; cost: number },
): void {
  sessionUsageMap.set(sessionId, usage);
}

/**
 * Get last recorded usage for a session.
 */
function getSessionUsage(sessionId: string): { inputTokens: number; outputTokens: number; cost: number } | null {
  return sessionUsageMap.get(sessionId) ?? null;
}
