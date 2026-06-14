import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { createSdkMcpServer, type Options, type HookInput, type HookJSONOutput, type McpServerConfig } from "@anthropic-ai/claude-agent-sdk";
import type { Config } from "./config.js";
import { createSendMessageTool, type SendMessageFn } from "./tools/dingtalk-message.js";
import { FileSessionStore } from "./session/store.js";
import { resolveAgentName, loadAgentPrompt } from "./context/resolve-agent.js";
import { readPublicMemory } from "./memory/public.js";
import { appendToPool } from "./memory/pool.js";

/**
 * Load custom tool environment variables from molly.config.json.
 */
function loadToolEnvFromPipelineConfig(): Record<string, string> {
  try {
    const configPath = join(process.cwd(), "molly.config.json");
    if (!existsSync(configPath)) return {};
    const content = readFileSync(configPath, "utf-8");
    const config = JSON.parse(content);
    return config.toolEnv ?? {};
  } catch {
    return {};
  }
}

export type BuildOptionsParams = {
  config: Config;
  sendFn: SendMessageFn;
  sessionId?: string;
  systemPrompt?: string;
  conversationId?: string;
};

export async function buildAgentOptions(params: BuildOptionsParams): Promise<Options> {
  const { config, sendFn, sessionId, systemPrompt, conversationId } = params;

  let prompt = systemPrompt;
  if (!prompt && conversationId) {
    const agentName = await resolveAgentName(config.configDir, conversationId);
    prompt = await loadAgentPrompt(config.configDir, agentName);
  }
  if (!prompt) {
    prompt = await loadAgentPrompt(config.configDir, "default");
  }

  const publicMemory = await readPublicMemory(config.dataDir);
  if (publicMemory) {
    prompt += `\n\n## Shared Memory\n${publicMemory}`;
  }

  const mollyTools = createSdkMcpServer({
    name: "molly-tools",
    tools: [createSendMessageTool(sendFn)],
    alwaysLoad: true,
  });

  const sessionStore = new FileSessionStore(join(config.dataDir, "sessions"));

  // Load custom tool env from molly.config.json (highest priority)
  const pipelineToolEnv = loadToolEnvFromPipelineConfig();

  // Built-in MCP servers + user-defined servers from .molly/settings.json.
  // "molly-tools" is reserved (in-process instance) and cannot be overridden.
  const mcpServers: Record<string, McpServerConfig> = {
    "dingtalk-docs": {
      command: "npx",
      args: ["-y", "@anthropic-ai/dingtalk-docs-mcp"],
      env: {
        DINGTALK_APP_KEY: config.dingtalkAppKey,
        DINGTALK_APP_SECRET: config.dingtalkAppSecret,
      },
    },
    "molly-tools": mollyTools,
  };
  for (const [name, serverCfg] of Object.entries(config.mcpServers ?? {})) {
    if (name === "molly-tools") continue;
    mcpServers[name] = serverCfg;
  }

  const options: Options = {
    model: config.model,
    systemPrompt: prompt,
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    tools: { type: "preset", preset: "claude_code" },
    skills: "all",
    mcpServers,
    maxTurns: config.maxTurns,
    sessionStore,
    env: {
      ...process.env,
      ...(config.anthropicApiKey && { ANTHROPIC_API_KEY: config.anthropicApiKey }),
      ...(config.anthropicAuthToken && { ANTHROPIC_AUTH_TOKEN: config.anthropicAuthToken }),
      ...(config.anthropicBaseUrl && { ANTHROPIC_BASE_URL: config.anthropicBaseUrl }),
      ...(config.anthropicAuthHeader && { ANTHROPIC_AUTH_HEADER: config.anthropicAuthHeader }),
      ...(config.toolEnv),
      ...pipelineToolEnv,
    },
    hooks: {
      Stop: [
        {
          hooks: [
            async (input: HookInput): Promise<HookJSONOutput> => {
              if (input.hook_event_name === "Stop") {
                const stopInput = input as { last_assistant_message?: string };
                if (stopInput.last_assistant_message && sessionId) {
                  appendToPool(config.dataDir, sessionId, stopInput.last_assistant_message).catch(
                    (err) => console.error("Failed to write to memory pool:", err),
                  );
                }
              }
              return {};
            },
          ],
        },
      ],
    },
  };

  if (sessionId) {
    const existingEntries = await sessionStore.load({ projectKey: "molly", sessionId });
    if (existingEntries !== null && existingEntries.length > 0) {
      options.resume = sessionId;
    }
  }

  return options;
}
