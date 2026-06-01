import "dotenv/config";
import { resolve, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";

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
  dataDir: string;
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
};

type MollySettings = {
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
    dataDir: resolve(process.env.MOLLY_DATA_DIR || "./data"),
    langfuse: settings.langfuse ? {
      enabled: settings.langfuse.enabled ?? false,
      publicKey: settings.langfuse.publicKey !== undefined
        ? settings.langfuse.publicKey
        : process.env.LANGFUSE_PUBLIC_KEY,
      secretKey: settings.langfuse.secretKey !== undefined
        ? settings.langfuse.secretKey
        : process.env.LANGFUSE_SECRET_KEY,
      baseUrl: settings.langfuse.baseUrl !== undefined
        ? settings.langfuse.baseUrl
        : process.env.LANGFUSE_BASE_URL,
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
  };
}
