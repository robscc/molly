import type { WebSocketClient } from "../ws-client.js";
import type { AttachedImage } from "../clipboard.js";
import type { ToolDisplayMode } from "../types.js";
import type { SlashCommand } from "../../shared/commands.js";
import { authFetch } from "../auth.js";

/** Action types that commands can dispatch (mirrors App.tsx Action union) */
export interface CommandActions {
  ADD_MESSAGE: { message: { id: string; role: string; content: string; timestamp: number; isError?: boolean; toolId?: string; toolName?: string; toolInput?: Record<string, unknown> } };
  UPDATE_MESSAGE: { id: string; content: string };
  CLEAR_MESSAGES: never;
  SET_PROCESSING: { isProcessing: boolean };
  SET_MODEL: { currentModel: string };
  SET_AVAILABLE_MODELS: { availableModels: string[] };
  SET_TOOL_MODE: { toolMode: ToolDisplayMode };
  SET_SESSION_INFO: { sessionAlias: string; sessionId: string; clientId: string; isSpectator: boolean };
  SET_USAGE: { inputTokens: number; outputTokens: number };
  SET_CONNECTION_STATUS: { connectionStatus: string };
  SET_RESEARCH_PHASE: { phase: string; progress: string };
  SET_RESEARCH_SOURCES: { sourceCount: number };
  ADD_RESEARCH_SUBTOPIC: { subtopic: { subtopic: string; sourceCount: number } };
  RESET_RESEARCH: never;
  UPDATE_TOOL_MESSAGE: { toolId: string; toolOutput: string };
  SET_DASHBOARD: { show: boolean };
}

/** Subset of state that commands need */
export interface CommandState {
  sessionId: string;
  sessionAlias: string;
  currentModel: string;
  availableModels: string[];
  toolMode: ToolDisplayMode;
  clientId: string;
  /** Per-session working directory (from the server `cwd` message). */
  cwd?: string;
  /** Whether the CLI is currently switched into the co-copilot session. */
  coCopilotMode?: boolean;
  /** Alias to return to when leaving the co-copilot session. */
  previousSessionAlias?: string | null;
}

/** Shared dependencies for all command handlers */
export interface CommandContext {
  /** Full input string (e.g., "/wiki search foo") */
  input: string;
  /** Parsed command name (without /) */
  command: string;
  /** Parsed arguments after command */
  args: string[];
  /** React dispatch (typed loosely to avoid circular imports) */
  dispatch: (action: { type: string; [key: string]: unknown }) => void;
  /** WebSocket client for sending messages and model changes */
  wsClient: WebSocketClient;
  /** Current app state */
  state: CommandState;
  /** Clipboard paste handler */
  handlePaste: () => void;
  /** Add an image attachment */
  addAttachment: (img: AttachedImage) => void;
  /** Clear all attachments */
  clearAttachments: () => void;
  /** Path to data directory */
  dataDir: string;
}

/** Helper: create a system message action */
export function sysMessage(content: string, isError?: boolean) {
  return {
    type: "ADD_MESSAGE" as const,
    message: {
      id: `sys-${Date.now()}`,
      role: "system" as const,
      content,
      timestamp: Date.now(),
      ...(isError ? { isError: true } : {}),
    },
  };
}

/** Helper: create a user message action */
export function userMessage(content: string) {
  return {
    type: "ADD_MESSAGE" as const,
    message: {
      id: `user-${Date.now()}`,
      role: "user" as const,
      content,
      timestamp: Date.now(),
    },
  };
}

/** Standard API base URL */
export const API_BASE = "http://localhost:7890";

/** Helper: fetch with error normalization and auth */
export async function apiFetch(url: string, options?: RequestInit): Promise<unknown> {
  const res = await authFetch(url, options);
  if (!res.ok) {
    throw new Error(`Server returned ${res.status}: ${res.statusText}`);
  }
  return res.json();
}

/** Helper: format fetch error with server-not-running hint */
export function formatFetchError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("Failed to fetch")
    ? "Server is not running. Please start the server with: npm run dev:server"
    : msg;
}

/**
 * A self-contained, registrable command (see commands/registry.ts).
 *
 * New commands implement this and call `registerCommand(module)` instead of
 * editing the switch in commands/index.ts and the static array in
 * shared/commands.ts. The module carries its own autocomplete/help metadata.
 */
export interface CommandModule {
  /** Primary command name without slash (e.g. "workflow"). */
  name: string;
  /** Optional aliases (e.g. ["wf"]). */
  aliases?: string[];
  /** Autocomplete + documentation metadata (single source of truth). */
  meta: SlashCommand;
  /** Execution entry point. */
  handle(ctx: CommandContext): void | Promise<void>;
}
