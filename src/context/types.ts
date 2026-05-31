import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { Config } from "../config.js";
import type { SendMessageFn } from "../tools/dingtalk-message.js";

export type ContextState = {
  config: Config;
  conversationId: string;
  sendFn: SendMessageFn;
  modelOverride?: string;
  agentName: string;
  agentPrompt: string;
  publicMemory: string;
  /** Wiki context injected from Obsidian vault */
  wikiContext?: string;
  /** User's current message for context-aware wiki search */
  prompt?: string;
  sessionId: string;
  options: Options | null;
};

export type ContextHook = (state: ContextState) => Promise<ContextState>;

export type PipelineConfig = {
  hooks?: {
    baseConfig?: string | null;
    resolveAgent?: string | null;
    injectMemory?: string | null;
    injectWiki?: string | null;
    buildOptions?: string | null;
  };
};
