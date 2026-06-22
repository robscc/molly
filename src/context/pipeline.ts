import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { Config } from "../config.js";
import type { SendMessageFn } from "../tools/dingtalk-message.js";
import type { ServerMessage } from "../shared/protocol.js";
import type { ContextState, ContextHook, PipelineConfig } from "./types.js";

import defaultBaseConfig from "./hooks/base-config.js";
import defaultResolveAgent from "./hooks/resolve-agent.js";
import defaultInjectMemory from "./hooks/inject-memory.js";
import defaultInjectWiki from "./hooks/inject-wiki.js";
import defaultInjectTime from "./hooks/inject-time.js";
import defaultBuildOptions from "./hooks/build-options.js";

const STEP_NAMES = ["baseConfig", "resolveAgent", "injectMemory", "injectWiki", "injectTime", "buildOptions"] as const;

const DEFAULT_HOOKS: Record<string, ContextHook> = {
  baseConfig: defaultBaseConfig,
  resolveAgent: defaultResolveAgent,
  injectMemory: defaultInjectMemory,
  injectWiki: defaultInjectWiki,
  injectTime: defaultInjectTime,
  buildOptions: defaultBuildOptions,
};

async function loadPipelineConfig(): Promise<PipelineConfig> {
  const configPath = resolve("molly.config.json");
  if (!existsSync(configPath)) return {};
  const content = await readFile(configPath, "utf-8");
  return JSON.parse(content);
}

async function resolveHook(
  stepName: string,
  pipelineConfig: PipelineConfig,
): Promise<ContextHook> {
  const overridePath = pipelineConfig.hooks?.[stepName as keyof NonNullable<PipelineConfig["hooks"]>];
  if (overridePath) {
    const absPath = resolve(overridePath);
    const mod = await import(absPath);
    return mod.default as ContextHook;
  }
  return DEFAULT_HOOKS[stepName];
}

export async function runPipeline(params: {
  config: Config;
  conversationId: string;
  sendFn: SendMessageFn;
  onServerMessage?: (message: ServerMessage) => void;
  modelOverride?: string;
  prompt?: string;
  cwd?: string;
  workflowPhase?: "executing";
  profile?: "co-copilot" | "cron";
}): Promise<{ options: Options; sessionId: string }> {
  const pipelineConfig = await loadPipelineConfig();

  let state: ContextState = {
    config: params.config,
    conversationId: params.conversationId,
    sendFn: params.sendFn,
    onServerMessage: params.onServerMessage,
    modelOverride: params.modelOverride,
    prompt: params.prompt,
    cwd: params.cwd,
    workflowPhase: params.workflowPhase,
    profile: params.profile,
    agentName: "",
    agentPrompt: "",
    publicMemory: "",
    wikiContext: "",
    currentTime: "",
    sessionId: "",
    options: null,
  };

  for (const stepName of STEP_NAMES) {
    const hook = await resolveHook(stepName, pipelineConfig);
    state = await hook(state);
  }

  if (!state.options) {
    throw new Error("Pipeline did not produce Options (buildOptions hook missing?)");
  }

  return { options: state.options, sessionId: state.sessionId };
}
