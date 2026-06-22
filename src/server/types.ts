import type { WebSocket } from "ws";
import type { HistoryMessage } from "../shared/protocol.js";

export interface ClientConnection {
  clientId: string;
  ws: WebSocket;
  sessionId?: string;
  isSpectator: boolean;
}

export interface SessionLock {
  holderClientId: string;
  acquiredAt: number;
}

export interface SessionState {
  sessionId: string;
  conversationId: string;
  /** Working directory the agent's tools run in for this session (per-session cwd). */
  cwd: string;
  lock?: SessionLock;
  connectedClients: Set<string>;
  lastActivity: number;
  messageCount: number;
  messageHistory: HistoryMessage[];
}

export interface ServerState {
  clients: Map<string, ClientConnection>;
  sessions: Map<string, SessionState>;
  currentModel: string;
}

export interface QueryExecutionContext {
  sessionId: string;
  conversationId: string;
  clientId: string;
  prompt: string;
  model?: string;
  /** Working directory for the agent's tools (per-session). Defaults to process.cwd(). */
  cwd?: string;
}
