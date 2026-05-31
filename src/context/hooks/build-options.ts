import { join } from "node:path";
import { existsSync } from "node:fs";
import { createSdkMcpServer, type HookInput, type HookJSONOutput, type McpServerConfig } from "@anthropic-ai/claude-agent-sdk";
import type { ContextHook } from "../types.js";
import { createSendMessageTool } from "../../tools/dingtalk-message.js";
import { FileSessionStore } from "../../session/store.js";
import { SessionMapper } from "../../session/mapper.js";
import { appendToPool } from "../../memory/pool.js";
import { loadSkills, loadAllSkillContents } from "../../skills/loader.js";
import { initializeProviders } from "../../skills/providers/index.js";
import { seedBuiltins } from "../../skills/builtins.js";

const buildOptions: ContextHook = async (state) => {
  const { config, sendFn, conversationId, agentPrompt, publicMemory, modelOverride, wikiContext } = state;
  const model = modelOverride || config.model;

  // Initialize skill providers (idempotent)
  await initializeProviders();

  // Ensure built-in skills are always registered (idempotent — skips if already exists)
  await seedBuiltins();

  let systemPrompt = agentPrompt;
  if (publicMemory) {
    systemPrompt += `\n\n## Shared Memory\n${publicMemory}`;
  }
  if (wikiContext) {
    systemPrompt += wikiContext;
  }

  // Load enabled skills
  const skillPaths = await loadSkills();
  const skills = skillPaths.length > 0 ? skillPaths : ("all" as const);
  console.log(`\u{1F3AF} Passing ${Array.isArray(skills) ? skillPaths.length : "all"} skill(s) to SDK`);

  // Also inject skill content directly into system prompt for models that
  // don't support the SDK's skills option (e.g., non-Claude models via proxy)
  const skillContents = await loadAllSkillContents();
  if (skillContents.size > 0) {
    systemPrompt += "\n\n## Available Skills\n";
    for (const [name, content] of skillContents) {
      systemPrompt += `\n### Skill: ${name}\n${content}\n`;
    }
  }

  const mollyTools = createSdkMcpServer({
    name: "molly-tools",
    tools: [createSendMessageTool(sendFn)],
    alwaysLoad: true,
  });

  const sessionsDir = join(config.dataDir, "sessions");
  const sessionStore = new FileSessionStore(sessionsDir);
  const mapper = new SessionMapper(join(sessionsDir, "mapping.json"));
  const sessionId = await mapper.getOrCreate(conversationId);

  // Check if SDK session file exists in default location
  const sdkSessionsDir = join(process.env.HOME || "~", ".claude", "projects");
  const sanitizedCwd = process.cwd().replace(/[^a-zA-Z0-9]/g, "-");
  const sdkSessionPath = join(sdkSessionsDir, sanitizedCwd, `${sessionId}.jsonl`);
  const shouldResume = existsSync(sdkSessionPath);

  // Build MCP servers map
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

  // Add Aliyun Bailian WebSearch MCP (always available as default search)
  if (config.webSearch?.apiToken) {
    mcpServers["WebSearch"] = {
      type: "http",
      url: "https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp",
      headers: {
        "Authorization": `Bearer ${config.webSearch.apiToken}`,
      },
    };
  }

  return {
    ...state,
    sessionId,
    options: {
      model,
      systemPrompt,
      permissionMode: "bypassPermissions" as const,
      allowDangerouslySkipPermissions: true,
      tools: { type: "preset" as const, preset: "claude_code" as const },
      skills,
      mcpServers,
      maxTurns: config.maxTurns,
      sessionStore,
      includePartialMessages: true,
      ...(shouldResume
        ? { resume: sessionId }
        : { sessionId }),
      env: {
        ...process.env,
        ...(config.anthropicApiKey && { ANTHROPIC_API_KEY: config.anthropicApiKey }),
        ...(config.anthropicAuthToken && { ANTHROPIC_AUTH_TOKEN: config.anthropicAuthToken }),
        ...(config.anthropicBaseUrl && { ANTHROPIC_BASE_URL: config.anthropicBaseUrl }),
        ...(config.anthropicAuthHeader && { ANTHROPIC_AUTH_HEADER: config.anthropicAuthHeader }),
      },
      hooks: {
        Stop: [
          {
            hooks: [
              async (input: HookInput): Promise<HookJSONOutput> => {
                if (input.hook_event_name === "Stop") {
                  const stopInput = input as { last_assistant_message?: string };
                  if (stopInput.last_assistant_message) {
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
    },
  };
};

export default buildOptions;
