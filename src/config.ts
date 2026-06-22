import "dotenv/config";
import { resolve, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type {
  McpStdioServerConfig,
  McpSSEServerConfig,
  McpHttpServerConfig,
} from "@anthropic-ai/claude-agent-sdk";

/**
 * JSON-serializable MCP server config a user can declare in
 * .molly/settings.json. Mirrors the SDK / Claude Code `.mcp.json` shape
 * (stdio / http / sse) but is stored in Molly's own config — fully
 * independent from Claude's configuration.
 */
export type UserMcpServerConfig =
  | McpStdioServerConfig
  | McpSSEServerConfig
  | McpHttpServerConfig;

export type Config = {
  anthropicApiKey?: string;
  anthropicAuthToken?: string;
  anthropicBaseUrl?: string;
  anthropicAuthHeader?: string;
  dingtalkAppKey: string;
  dingtalkAppSecret: string;
  dingtalkCardTemplateId?: string;
  model: string;
  availableModels: string[];
  maxTurns: number;
  /**
   * Runtime/state root: sessions, memory, skills (+registry), uploads, bills,
   * workflow transcripts, co-copilot, research. User-configurable so runtime
   * artifacts can live outside the repo. Defaults to ./data.
   */
  dataDir: string;
  /**
   * Config root: routing.json and agents/*.md — repo-committed config the dev
   * edits. Stays in the project by default (./data) even when dataDir moves out.
   */
  configDir: string;
  langfuse?: {
    enabled: boolean;
    publicKey?: string;
    secretKey?: string;
    baseUrl?: string;
  };
  /** Web search configuration (Aliyun Bailian WebSearch MCP) */
  webSearch?: {
    apiToken?: string;
  };
  /** Obsidian vault integration */
  obsidian?: {
    vaultPath: string;
    researchDir: string;
    memoryDir: string;
    wikiDir: string;
    rawDir: string;
    syncMemory: boolean;
  };
  /** Custom environment variables injected into agent tool runtime (SDK env) */
  toolEnv?: Record<string, string>;
  /** User-defined MCP servers (stdio/http/sse), merged into the SDK mcpServers map. Independent from Claude's config. */
  mcpServers?: Record<string, UserMcpServerConfig>;
  /** Built-in Playwright MCP (browser automation). Enabled by default; disable via playwright.enabled=false. */
  playwright?: {
    enabled: boolean;
    /** false = headed (visible browser), true = headless. Defaults to false. */
    headless: boolean;
  };
  /** Co-Copilot mode: background analysis of the main session into structured experiences. */
  coCopilot?: {
    enabled: boolean;
    intervalMs: number;
    /** Extraction model; defaults to memory.summarizationModel / aliyun/qwen3.6-plus at call site. */
    model?: string;
    /** Main-session alias to analyze; empty = most-recently-active non-co-copilot session. */
    targetSession?: string;
    minNewTurns: number;
    summarizeOnPromote: boolean;
    /** Co-copilot-only skill names; empty = load all skills under .molly/co-copilot/skills. */
    skills?: string[];
    /** Co-copilot-only MCP servers (independent from the main session's set). */
    mcpServers?: Record<string, UserMcpServerConfig>;
  };
  /** Cron mode: scheduled headless agent runs in independent contexts. Jobs
   *  themselves live in ${dataDir}/cron/jobs.json; this is the master switch. */
  cron?: {
    enabled: boolean;
    /** Default IANA timezone for jobs that don't set their own. */
    timezone?: string;
  };
  /** Computer Use: desktop/browser automation via screenshot + mouse/keyboard control. */
  computerUse?: {
    enabled: boolean;
    /** "browser" = Playwright only (already built-in); "desktop" = native OS input; "both". Default "browser". */
    mode: "browser" | "desktop" | "both";
    /** Max screenshot width in pixels (downsized for token budget). Default 1280. */
    maxWidth: number;
    /** JPEG quality 0-100 for screenshot compression. Default 75. */
    screenshotQuality: number;
    /** When to pause and ask user to confirm an action. Default "dangerous". */
    requireConfirmation: "always" | "dangerous" | "never";
    /** Additional key-combo patterns to block (e.g. ["cmd+q", "ctrl+alt+delete"]). */
    blocklist: string[];
  };
};

type MollySettings = {
  /**
   * Runtime/state root override (sessions, memory, skills, uploads, …).
   * Absolute or relative to cwd. Empty string = unset (falls back to default).
   */
  dataDir?: string;
  /** Config root override (routing.json, agents/). Empty string = unset. */
  configDir?: string;
  model?: {
    default?: string;
    available?: string[];
    auth?: {
      token?: string;
      baseUrl?: string;
      authHeader?: string;
    };
  };
  dingtalk?: {
    appKey?: string;
    appSecret?: string;
    cardTemplateId?: string;
  };
  langfuse?: {
    enabled?: boolean;
    publicKey?: string;
    secretKey?: string;
    baseUrl?: string;
  };
  /** Web search configuration (Aliyun Bailian WebSearch MCP) */
  webSearch?: {
    apiToken?: string;
  };
  /** Obsidian vault integration */
  obsidian?: {
    vaultPath?: string;
    researchDir?: string;
    memoryDir?: string;
    wikiDir?: string;
    rawDir?: string;
    syncMemory?: boolean;
  };
  /** Custom environment variables injected into agent tool runtime (SDK env) */
  toolEnv?: Record<string, string>;
  /** User-defined MCP servers (stdio/http/sse). Parsed + validated into Config.mcpServers. */
  mcpServers?: Record<string, UserMcpServerConfig>;
  /** Built-in Playwright MCP toggle + mode. */
  playwright?: {
    enabled?: boolean;
    headless?: boolean;
  };
  /** Co-Copilot mode settings. */
  coCopilot?: {
    enabled?: boolean;
    intervalMs?: number;
    model?: string;
    targetSession?: string;
    minNewTurns?: number;
    summarizeOnPromote?: boolean;
    skills?: string[];
    mcpServers?: Record<string, UserMcpServerConfig>;
  };
  cron?: {
    enabled?: boolean;
    timezone?: string;
  };
  /** Computer Use settings. */
  computerUse?: {
    enabled?: boolean;
    mode?: "browser" | "desktop" | "both";
    maxWidth?: number;
    screenshotQuality?: number;
    requireConfirmation?: "always" | "dangerous" | "never";
    blocklist?: string[];
  };
};

function loadMollySettings(): MollySettings {
  const settingsPath = join(process.cwd(), ".molly", "settings.json");
  if (!existsSync(settingsPath)) {
    return {};
  }

  try {
    const content = readFileSync(settingsPath, "utf-8");
    return JSON.parse(content);
  } catch (error) {
    console.warn(`Failed to load .molly/settings.json: ${error}`);
    return {};
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/** Treat empty/whitespace-only strings as unset. */
function firstNonEmpty(...vals: Array<string | undefined>): string | undefined {
  for (const v of vals) {
    if (typeof v === "string" && v.trim() !== "") return v;
  }
  return undefined;
}

/**
 * Resolve the runtime/state root (dataDir) WITHOUT requiring auth config.
 * Priority: settings.dataDir > MOLLY_DATA_DIR > ./data.
 *
 * Exported so skill modules (registry/installer/providers) can locate the
 * skills directory without depending on a fully-loaded Config (which needs
 * auth + DingTalk credentials).
 */
export function resolveDataDir(): string {
  const settings = loadMollySettings();
  return resolve(
    firstNonEmpty(settings.dataDir, process.env.MOLLY_DATA_DIR) ?? "./data",
  );
}

/**
 * Resolve the config root (routing.json, agents/). Defaults to repo ./data.
 * Priority: settings.configDir > MOLLY_CONFIG_DIR > ./data.
 */
export function resolveConfigDir(): string {
  const settings = loadMollySettings();
  return resolve(
    firstNonEmpty(settings.configDir, process.env.MOLLY_CONFIG_DIR) ?? "./data",
  );
}

/**
 * Validate and normalize user-declared MCP servers from settings.json.
 * Accepts stdio (has `command`) or http/sse (`type` + `url`). Invalid
 * entries are warned about and skipped rather than crashing startup.
 */
function parseMcpServers(
  raw: unknown,
): Record<string, UserMcpServerConfig> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;

  const result: Record<string, UserMcpServerConfig> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      console.warn(`[mcp] Skipping server "${name}": config must be an object`);
      continue;
    }
    const cfg = { ...(value as Record<string, unknown>) };

    // Normalize transport-type aliases (case-insensitive). The SDK exposes
    // Streamable HTTP as the "http" transport, so accept the common MCP-spec
    // spellings (streamableHttp / streamable-http / http-stream) → "http".
    if (typeof cfg.type === "string") {
      const t = cfg.type.toLowerCase();
      if (t.includes("sse")) cfg.type = "sse";
      else if (t.includes("http")) cfg.type = "http";
      else if (t.includes("stdio")) cfg.type = "stdio";
    }

    // stdio transport: requires a non-empty `command`
    if (typeof cfg.command === "string" && cfg.command.length > 0) {
      result[name] = cfg as unknown as McpStdioServerConfig;
      continue;
    }

    // remote transport: requires type http|sse and a non-empty `url`
    if (
      (cfg.type === "http" || cfg.type === "sse") &&
      typeof cfg.url === "string" &&
      cfg.url.length > 0
    ) {
      result[name] = cfg as unknown as McpHttpServerConfig | McpSSEServerConfig;
      continue;
    }

    console.warn(
      `[mcp] Skipping server "${name}": need "command" (stdio) or "type":"http"|"sse" + "url" (remote). ` +
      `For Streamable HTTP use "type":"http".`,
    );
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

export function loadConfig(): Config {
  // Load .molly/settings.json first
  const settings = loadMollySettings();

  // Priority: .molly/settings.json > environment variables
  // Use !== undefined to properly handle empty strings and empty arrays
  const apiKey = settings.model?.auth?.token !== undefined
    ? settings.model.auth.token
    : process.env.ANTHROPIC_API_KEY;

  const authToken = settings.model?.auth?.token !== undefined
    ? settings.model.auth.token
    : process.env.ANTHROPIC_AUTH_TOKEN;

  if (!apiKey && !authToken) {
    throw new Error("Missing authentication: set token in .molly/settings.json or ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN environment variable");
  }

  const modelsEnv = process.env.MOLLY_AVAILABLE_MODELS;
  const availableModels = settings.model?.available !== undefined
    ? settings.model.available
    : (modelsEnv ? modelsEnv.split(",").map((m) => m.trim()).filter(Boolean) : ["qwen3.7-max[1M]", "qwen3.6-plus", "glm-5.1", "deepseek-v4-pro", "deepseek-v4-flash"]);

  const model = settings.model?.default !== undefined
    ? settings.model.default
    : (process.env.MOLLY_MODEL || availableModels[0] || "qwen3.7-max[1M]");

  const dingtalkAppKey = settings.dingtalk?.appKey !== undefined
    ? settings.dingtalk.appKey
    : process.env.DINGTALK_APP_KEY;

  const dingtalkAppSecret = settings.dingtalk?.appSecret !== undefined
    ? settings.dingtalk.appSecret
    : process.env.DINGTALK_APP_SECRET;

  if (!dingtalkAppKey) {
    throw new Error("Missing DingTalk configuration: set appKey in .molly/settings.json or DINGTALK_APP_KEY environment variable");
  }
  if (!dingtalkAppSecret) {
    throw new Error("Missing DingTalk configuration: set appSecret in .molly/settings.json or DINGTALK_APP_SECRET environment variable");
  }

  return {
    anthropicApiKey: apiKey,
    anthropicAuthToken: authToken,
    anthropicBaseUrl: settings.model?.auth?.baseUrl !== undefined
      ? settings.model.auth.baseUrl
      : process.env.ANTHROPIC_BASE_URL,
    anthropicAuthHeader: settings.model?.auth?.authHeader !== undefined
      ? settings.model.auth.authHeader
      : process.env.ANTHROPIC_AUTH_HEADER,
    dingtalkAppKey,
    dingtalkAppSecret,
    dingtalkCardTemplateId: settings.dingtalk?.cardTemplateId,
    model,
    availableModels,
    maxTurns: parseInt(process.env.MOLLY_MAX_TURNS || "200", 10),
    dataDir: resolveDataDir(),
    configDir: resolveConfigDir(),
    langfuse: settings.langfuse ? {
      enabled: settings.langfuse.enabled ?? false,
      publicKey: settings.langfuse.publicKey,
      secretKey: settings.langfuse.secretKey,
      baseUrl: settings.langfuse.baseUrl,
    } : undefined,
    webSearch: {
      apiToken: settings.webSearch?.apiToken ?? process.env.WEBSEARCH_API_TOKEN,
    },
    obsidian: settings.obsidian?.vaultPath ? {
      vaultPath: settings.obsidian.vaultPath,
      researchDir: settings.obsidian.researchDir ?? "Molly/Research",
      memoryDir: settings.obsidian.memoryDir ?? "Molly/Memory",
      wikiDir: settings.obsidian.wikiDir ?? "Molly/Wiki",
      rawDir: settings.obsidian.rawDir ?? "Molly/Raw",
      syncMemory: settings.obsidian.syncMemory ?? false,
    } : undefined,
    toolEnv: settings.toolEnv,
    mcpServers: parseMcpServers(settings.mcpServers),
    playwright: {
      enabled: settings.playwright?.enabled ?? true,
      headless: settings.playwright?.headless ?? false,
    },
    coCopilot: settings.coCopilot ? {
      enabled: settings.coCopilot.enabled ?? false,
      intervalMs: settings.coCopilot.intervalMs ?? 1_800_000,
      model: settings.coCopilot.model,
      targetSession: settings.coCopilot.targetSession,
      minNewTurns: settings.coCopilot.minNewTurns ?? 4,
      summarizeOnPromote: settings.coCopilot.summarizeOnPromote ?? true,
      skills: settings.coCopilot.skills,
      mcpServers: parseMcpServers(settings.coCopilot.mcpServers),
    } : undefined,
    cron: settings.cron ? {
      enabled: settings.cron.enabled ?? false,
      timezone: settings.cron.timezone,
    } : undefined,
    computerUse: settings.computerUse ? {
      enabled: settings.computerUse.enabled ?? false,
      mode: settings.computerUse.mode ?? "browser",
      maxWidth: settings.computerUse.maxWidth ?? 1280,
      screenshotQuality: settings.computerUse.screenshotQuality ?? 75,
      requireConfirmation: settings.computerUse.requireConfirmation ?? "dangerous",
      blocklist: settings.computerUse.blocklist ?? [],
    } : undefined,
  };
}
