import type { Hono } from "hono";
import { loadConfig } from "../../config.js";
import { getMcpStatus } from "../mcp-status.js";

/** Unified MCP server view returned by GET /api/mcp. */
export interface McpServerView {
  name: string;
  source: "builtin" | "user";
  transport: "stdio" | "http" | "sse" | "sdk";
  /** command (stdio) or url (http/sse); omitted for in-process (sdk). */
  target?: string;
  /** Live connection status from the last query's init message, if any. */
  status?: string;
  /** Number of tools the server contributed, from the last query. */
  toolCount?: number;
}

export interface McpView {
  servers: McpServerView[];
  /** false until a query has run in this session (no live status yet). */
  hasLiveStatus: boolean;
  timestamp: number | null;
}

/**
 * Build the unified MCP server list for a session: every server the agent
 * uses (built-in + user-defined from .molly/settings.json), enriched with
 * live status + per-server tool counts captured from the SDK init message.
 * Shared by GET /api/mcp and the dashboard MCP tab.
 */
export function buildMcpView(sessionId: string): McpView {
  const config = loadConfig();
  const map = new Map<string, McpServerView>();

  // Built-in servers (mirror build-options.ts). molly-tools is always present;
  // WebSearch only when an API token is configured.
  map.set("molly-tools", {
    name: "molly-tools",
    source: "builtin",
    transport: "sdk",
  });
  if (config.webSearch?.apiToken) {
    map.set("WebSearch", {
      name: "WebSearch",
      source: "builtin",
      transport: "http",
      target: "https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp",
    });
  }
  if (config.playwright?.enabled) {
    map.set("playwright", {
      name: "playwright",
      source: "builtin",
      transport: "stdio",
      target: `npx -y @playwright/mcp@latest${config.playwright.headless ? " --headless" : ""}`,
    });
  }

  // User-defined servers from .molly/settings.json (may override built-ins).
  for (const [name, cfg] of Object.entries(config.mcpServers ?? {})) {
    const raw = cfg as Record<string, unknown>;
    const transport: McpServerView["transport"] =
      typeof raw.command === "string"
        ? "stdio"
        : raw.type === "sse"
          ? "sse"
          : "http";
    const target =
      transport === "stdio"
        ? [raw.command, ...((raw.args as string[]) ?? [])].join(" ")
        : (raw.url as string);
    map.set(name, { name, source: "user", transport, target });
  }

  // Enrich with live status + tool counts from the last query.
  const live = getMcpStatus(sessionId);
  if (live) {
    for (const s of live.servers) {
      const existing = map.get(s.name);
      if (existing) {
        existing.status = s.status;
        existing.toolCount = s.toolCount;
      } else {
        map.set(s.name, {
          name: s.name,
          source: "user",
          transport: "stdio",
          status: s.status,
          toolCount: s.toolCount,
        });
      }
    }
  }

  return {
    servers: Array.from(map.values()),
    hasLiveStatus: live !== null,
    timestamp: live?.timestamp ?? null,
  };
}

/**
 * MCP API — lists every MCP server the agent uses (built-in + user-defined
 * from .molly/settings.json), enriched with live status + per-server tool
 * counts captured from the SDK init message. Powers /mcp and the dashboard.
 */
export function registerMcpRoutes(app: Hono) {
  app.get("/api/mcp", (c) => {
    try {
      const sessionId = c.req.query("sessionId") || "";
      return c.json(buildMcpView(sessionId));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}

