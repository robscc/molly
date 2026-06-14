import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { Config } from "../config.js";
import type { SendMessageFn } from "../tools/dingtalk-message.js";
import type { ServerMessage } from "../shared/protocol.js";

export type ContextState = {
  config: Config;
  conversationId: string;
  sendFn: SendMessageFn;
  /** Callback to send messages to the client (for AskUserQuestion, etc.) */
  onServerMessage?: (message: ServerMessage) => void;
  modelOverride?: string;
  agentName: string;
  agentPrompt: string;
  publicMemory: string;
  /** Wiki context injected from Obsidian vault */
  wikiContext?: string;
  /** User's current message for context-aware wiki search */
  prompt?: string;
  /**
   * Workflow execution phase. When "executing", buildOptions grants the
   * workflow subagents. Absent = normal single-turn mode. (Planning is handled
   * by the WorkflowFeature via plain JSON-plan queries, not plan mode.)
   */
  workflowPhase?: "executing";
  /**
   * Agent profile. "co-copilot" swaps in the dedicated skill set + MCP subset
   * (its own tools) for the independent co-copilot session. Absent = main session.
   */
  profile?: "co-copilot";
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
