// Client → Server messages
export type ClientMessage =
  | { type: "join"; sessionId: string; clientId: string }
  | { type: "leave"; sessionId: string; clientId: string }
  | { type: "message"; sessionId: string; clientId: string; content: string; model?: string }
  | { type: "interrupt"; sessionId: string; clientId: string }
  | { type: "set_model"; model: string }
  | { type: "permission_response"; requestId: string; decision: "allow" | "deny" | "always" };

// Deep Research event types
export type ResearchPhaseName = "plan" | "research" | "synthesize" | "verify" | "persist";

export interface ResearchPhase {
  phase: ResearchPhaseName;
  /** Human-readable progress message */
  progress: string;
  /** Number of sources found so far (research phase) */
  sourceCount?: number;
}

export interface ResearchFinding {
  /** Subtopic being researched */
  subtopic: string;
  /** Number of sources found for this subtopic */
  sourceCount: number;
  /** Brief snippet or summary */
  snippet?: string;
}

// Server → Client messages
export type ServerMessage =
  | { type: "stream_delta"; sessionId: string; content: string }
  | { type: "stream_end"; sessionId: string; result: string }
  | { type: "system"; sessionId: string; content: string }
  | { type: "tool_start"; sessionId: string; toolId: string; toolName: string; toolInput?: Record<string, unknown> }
  | { type: "tool_end"; sessionId: string; toolId: string; toolName: string; toolOutput?: string; error?: boolean }
  | { type: "tool_progress"; sessionId: string; toolId: string; toolName: string; progress?: string }
  | { type: "user_message"; sessionId: string; content: string; clientId: string }
  | { type: "lock_acquired"; sessionId: string; clientId: string }
  | { type: "lock_released"; sessionId: string }
  | { type: "permission_request"; requestId: string; toolName: string; toolInput: Record<string, unknown> }
  | { type: "usage"; sessionId: string; inputTokens: number; outputTokens: number; cost: number }
  | { type: "error"; message: string }
  | { type: "kicked"; reason: "token_expired" | "token_revoked" | "manual"; message: string }
  | { type: "welcome"; clientId: string; serverVersion: string }
  | { type: "joined"; sessionId: string; conversationId: string; isSpectator: boolean }
  | { type: "config_update"; currentModel: string; availableModels: string[] }
  | { type: "session_history"; sessionId: string; messages: HistoryMessage[] }
  | { type: "research_phase"; sessionId: string; phase: ResearchPhase }
  | { type: "research_finding"; sessionId: string; finding: ResearchFinding };

export interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

// REST API types
export interface SessionInfo {
  sessionId: string;
  conversationId: string;
  lastActivity: number;
  messageCount: number;
  isLocked: boolean;
  lockHolder?: string;
}

export interface ServerConfig {
  currentModel: string;
  availableModels: string[];
  serverVersion: string;
}

export interface MemoryInfo {
  content: string;
  lastUpdated: number | null;
}

export interface SummarizeRequest {
  force?: boolean;
}

export interface SummarizeResponse {
  success: boolean;
  message: string;
  summaryLength?: number;
}

// ─── Context API types ─────────────────────────────────────────

export interface ContextCategory {
  name: string;
  label: string;
  tokens: number;
  items?: number;
  detail?: string;
}

export interface ContextBreakdown {
  model: string;
  contextWindow: number;
  categories: ContextCategory[];
  totalEstimated: number;
  usagePercent: number;
  suggestions: string[];
  lastUsage?: {
    inputTokens: number;
    outputTokens: number;
    cost: number;
  };
}

// Session Alias API types
export interface CreateSessionRequest {
  alias: string;
}

export interface CreateSessionResponse {
  success: boolean;
  alias: string;
  sessionId: string;
}

export interface GetSessionByAliasResponse {
  exists: boolean;
  session?: SessionInfo;
}

export interface DeleteSessionByAliasResponse {
  success: boolean;
}

export interface ListSessionsResponse {
  sessions: SessionInfo[];
}
