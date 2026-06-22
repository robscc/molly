import { WebSocket } from "ws";
import { randomUUID } from "node:crypto";
import { resolve, join } from "node:path";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { sessionManager } from "./session-manager.js";
import { queryExecutor } from "./query-executor.js";
import { respondToQuestion } from "./ask-user-manager.js";
import { workflowRegistry } from "./features/registry.js";
import type { ClientMessage, ServerMessage } from "../shared/protocol.js";

interface AppState {
  currentModel: string;
  availableModels: string[];
  /** Runtime dataDir (config.dataDir) sent to clients so they resolve the same uploads path. */
  dataDir: string;
}

/** Auth context passed from WebSocket verifyClient */
export interface WsAuth {
  tokenId: string;
  scope: string;
}

interface ClientConnection {
  id: string;
  ws: WebSocket;
  clientId: string;
  sessionId?: string;
  isSpectator: boolean;
  tokenId?: string;
  tokenScope?: string;
}

const connections = new Map<string, ClientConnection>();

// ─── Connection Registry (used by TokenWatcher) ───

/** Get all connections associated with a given token ID */
export function getConnectionsByToken(tokenId: string): ClientConnection[] {
  return [...connections.values()].filter((c) => c.tokenId === tokenId);
}

/** Remove a connection from the registry */
export function removeConnection(connectionId: string): void {
  connections.delete(connectionId);
}

/** Broadcast a message to all clients in a session */
export function broadcastToSession(sessionId: string, message: ServerMessage): void {
  for (const conn of connections.values()) {
    if (conn.sessionId === sessionId) {
      sendToClient(conn, message);
    }
  }
}

/** Send a message to a specific connection */
function sendToClient(connection: ClientConnection, message: ServerMessage) {
  if (connection.ws.readyState === WebSocket.OPEN) {
    connection.ws.send(JSON.stringify(message));
  }
}

export function handleWebSocket(ws: WebSocket, state: AppState, auth: WsAuth | null) {
  const connectionId = randomUUID();
  const connection: ClientConnection = {
    id: connectionId,
    ws,
    clientId: "",
    isSpectator: false,
    tokenId: auth?.tokenId,
    tokenScope: auth?.scope,
  };

  connections.set(connectionId, connection);

  ws.on("message", async (data) => {
    try {
      const message: ClientMessage = JSON.parse(data.toString());

      // On join, set clientId from the client and send welcome
      if (message.type === "join" && !connection.clientId) {
        connection.clientId = message.clientId;
        sendToClient(connection, {
          type: "welcome",
          clientId: connection.clientId,
          serverVersion: "0.2.0",
        });
      }

      await handleMessage(connection, message, state);
    } catch (err) {
      sendToClient(connection, {
        type: "error",
        message: `Invalid message: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  ws.on("close", () => {
    cleanupConnection(connection);
    connections.delete(connectionId);
  });

  ws.on("error", (err) => {
    console.error(`WebSocket error for ${connectionId}:`, err);
    cleanupConnection(connection);
    connections.delete(connectionId);
  });
}

/** Clean up session state when a connection closes */
function cleanupConnection(connection: ClientConnection) {
  if (connection.sessionId && connection.clientId) {
    sessionManager.leaveSession(connection.sessionId, connection.clientId);

    // Release lock if this client held it
    if (sessionManager.getLockHolder(connection.sessionId) === connection.clientId) {
      sessionManager.releaseLock(connection.sessionId);
      broadcastToSession(connection.sessionId, {
        type: "lock_released",
        sessionId: connection.sessionId,
      });
    }
  }
}

async function handleMessage(
  connection: ClientConnection,
  message: ClientMessage,
  state: AppState
) {
  switch (message.type) {
    case "join": {
      const { sessionId } = message;
      const clientId = connection.clientId;

      // Auto-create session if it doesn't exist (using sessionId as conversationId)
      const actualSessionId = await sessionManager.getOrCreateSession(sessionId);
      connection.sessionId = actualSessionId;

      // Join the session
      sessionManager.joinSession(actualSessionId, clientId);

      // Check if another client is currently in an active conversation
      const isLocked = sessionManager.isLocked(actualSessionId);
      if (isLocked) {
        connection.isSpectator = true;
        const lockHolder = sessionManager.getLockHolder(actualSessionId);
        sendToClient(connection, {
          type: "system",
          sessionId: actualSessionId,
          content: `Session in use by ${lockHolder}, you are in spectator mode`,
        });
      } else {
        connection.isSpectator = false;
        sendToClient(connection, {
          type: "system",
          sessionId: actualSessionId,
          content: `Joined session: ${actualSessionId}`,
        });
      }

      // Send session history
      const history = await sessionManager.getSessionHistory(actualSessionId);
      if (history.length > 0) {
        sendToClient(connection, {
          type: "session_history",
          sessionId: actualSessionId,
          messages: history,
        });
      }

      // Tell client the actual sessionId and whether they are a spectator
      sendToClient(connection, {
        type: "joined",
        sessionId: actualSessionId,
        conversationId: sessionId,
        isSpectator: connection.isSpectator,
      });

      // Send server config to client
      sendToClient(connection, {
        type: "config_update",
        currentModel: state.currentModel,
        availableModels: state.availableModels,
        dataDir: state.dataDir,
      });

      // Send this session's current working directory (per-session cwd).
      sendToClient(connection, {
        type: "cwd",
        sessionId: actualSessionId,
        cwd: sessionManager.getCwd(actualSessionId),
      });
      break;
    }

    case "leave": {
      const { sessionId, clientId } = message;
      sessionManager.leaveSession(sessionId, clientId);
      connection.sessionId = undefined;
      connection.isSpectator = false;
      break;
    }

    case "message": {
      const { sessionId, clientId, content, model } = message;

      if (!connection.sessionId || connection.sessionId !== sessionId) {
        sendToClient(connection, {
          type: "error",
          message: "Not joined to this session",
        });
        return;
      }

      // Try to acquire lock - only held during active query
      if (sessionManager.isLocked(sessionId)) {
        sendToClient(connection, {
          type: "error",
          message: "Session is busy, another client is currently in conversation",
        });
        return;
      }

      const locked = sessionManager.acquireLock(sessionId, clientId);
      if (!locked) {
        sendToClient(connection, {
          type: "error",
          message: "Failed to acquire session lock",
        });
        return;
      }

      // Notify all clients that this client has the lock
      const clients = sessionManager.getConnectedClients(sessionId);
      for (const client of clients) {
        const conn = Array.from(connections.values()).find((c) => c.clientId === client);
        if (conn) {
          sendToClient(conn, {
            type: "lock_acquired",
            sessionId,
            clientId,
          });
          // Broadcast user message to all clients (so spectators see what was asked)
          sendToClient(conn, {
            type: "user_message",
            sessionId,
            content,
            clientId,
          });
        }
      }

      // Get session
      const session = sessionManager.getSession(sessionId);
      if (!session) {
        sessionManager.releaseLock(sessionId);
        sendToClient(connection, {
          type: "error",
          message: "Session not found",
        });
        return;
      }

      // Track user message in history
      await sessionManager.addUserMessage(sessionId, content);

      // Broadcast callback for query events
      const broadcastMessage = (msg: ServerMessage) => {
        broadcastToSession(sessionId, msg);
      };

      // Execute query
      try {
        await queryExecutor.execute(
          {
            sessionId,
            conversationId: session.conversationId,
            clientId,
            prompt: content,
            model: model || state.currentModel,
            cwd: sessionManager.getCwd(sessionId),
          },
          broadcastMessage
        );
      } finally {
        // Ensure lock is released even if queryExecutor fails
        if (sessionManager.getLockHolder(sessionId) === clientId) {
          sessionManager.releaseLock(sessionId);
          broadcastMessage({ type: "lock_released", sessionId });
        }
      }
      break;
    }

    case "interrupt": {
      const { clientId } = message;
      queryExecutor.interrupt(clientId);
      break;
    }

    case "reset_session": {
      // Start a fresh SDK session for this conversation so the next query does
      // NOT resume the old transcript. Fixes the case where a poisoned turn
      // (e.g. an image block from a prior Read) makes every subsequent request
      // fail — clearing the client view alone can't recover it.
      const sessionId = connection.sessionId;
      if (!sessionId) {
        sendToClient(connection, { type: "error", message: "Not joined to a session" });
        return;
      }
      if (sessionManager.isLocked(sessionId)) {
        sendToClient(connection, {
          type: "error",
          message: "Cannot reset while a query is in progress. Interrupt it first.",
        });
        return;
      }
      const current = sessionManager.getSession(sessionId);
      const conversationId = current?.conversationId;
      if (!conversationId) {
        sendToClient(connection, { type: "error", message: "Session not found" });
        return;
      }

      const newSessionId = await sessionManager.resetSession(conversationId);
      // Re-point this connection (and re-join) at the fresh session id.
      sessionManager.leaveSession(sessionId, connection.clientId);
      connection.sessionId = newSessionId;
      sessionManager.joinSession(newSessionId, connection.clientId);

      sendToClient(connection, {
        type: "session_reset",
        sessionId: newSessionId,
        conversationId,
      });
      break;
    }

    case "set_model": {
      const { model } = message;
      if (!state.availableModels.includes(model)) {
        sendToClient(connection, {
          type: "error",
          message: `Invalid model: ${model}`,
        });
        return;
      }
      state.currentModel = model;

      // Broadcast config update to all connected clients
      for (const conn of connections.values()) {
        sendToClient(conn, {
          type: "config_update",
          currentModel: state.currentModel,
          availableModels: state.availableModels,
          dataDir: state.dataDir,
        });
      }
      break;
    }

    case "set_cwd": {
      const sessionId = connection.sessionId;
      if (!sessionId) {
        sendToClient(connection, { type: "error", message: "Not joined to a session" });
        return;
      }
      // Expand a leading "~" to the home dir, then resolve relative to the
      // session's CURRENT cwd so "/cd ../foo" works from wherever it is.
      const raw = message.cwd.trim();
      const expanded = raw === "~" || raw.startsWith("~/")
        ? join(homedir(), raw.slice(1))
        : raw;
      const resolved = resolve(sessionManager.getCwd(sessionId), expanded);
      if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
        sendToClient(connection, {
          type: "error",
          message: `Not a directory: ${resolved}`,
        });
        return;
      }
      sessionManager.setCwd(sessionId, resolved);
      // cwd is per-session: notify only the clients in this session.
      broadcastToSession(sessionId, { type: "cwd", sessionId, cwd: resolved });
      break;
    }

    case "permission_response": {
      // TODO: Implement permission system
      break;
    }

    case "user_question_response": {
      const { requestId, answers, metadata } = message;
      const success = respondToQuestion(requestId, answers, metadata);
      if (!success) {
        sendToClient(connection, {
          type: "error",
          message: `Question request not found or already answered: ${requestId}`,
        });
      }
      break;
    }

    // ── Workflow feature (flat routing for now; P2 = envelope) ──
    case "workflow_start": {
      const { sessionId, task } = message;
      if (!connection.sessionId || connection.sessionId !== sessionId) {
        sendToClient(connection, { type: "error", message: "Not joined to this session" });
        return;
      }
      const session = sessionManager.getSession(sessionId);
      if (!session) {
        sendToClient(connection, { type: "error", message: "Session not found" });
        return;
      }
      const feature = workflowRegistry.getOrCreate(sessionId);
      if (feature.isActive()) {
        sendToClient(connection, {
          type: "system",
          sessionId,
          content: "已有一个进行中的工作流。请先 /workflow stop 或等待其完成。",
        });
        return;
      }
      const ctx = {
        sessionId,
        conversationId: session.conversationId,
        broadcast: (msg: ServerMessage) => broadcastToSession(sessionId, msg),
      };
      // Fire-and-forget: the run drives itself and broadcasts progress.
      feature.start(task, ctx).catch((err) => {
        broadcastToSession(sessionId, {
          type: "error",
          message: `工作流启动失败: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
      break;
    }

    case "workflow_plan_response": {
      const { workflowId, decision, feedback } = message;
      const sessionId = connection.sessionId;
      const feature = sessionId ? workflowRegistry.get(sessionId) : undefined;
      const ok = feature?.respondToPlan(workflowId, decision, feedback) ?? false;
      if (!ok) {
        sendToClient(connection, {
          type: "error",
          message: `No pending plan for workflow ${workflowId}`,
        });
      }
      break;
    }

    case "workflow_pause":
    case "workflow_resume":
    case "workflow_interrupt": {
      const sessionId = connection.sessionId;
      const feature = sessionId ? workflowRegistry.get(sessionId) : undefined;
      if (!feature) {
        sendToClient(connection, { type: "error", message: "No active workflow" });
        return;
      }
      if (message.type === "workflow_pause") await feature.pause();
      else if (message.type === "workflow_resume") await feature.resume();
      else await feature.stop();
      break;
    }

    case "workflow_step_control": {
      const sessionId = connection.sessionId;
      const feature = sessionId ? workflowRegistry.get(sessionId) : undefined;
      if (feature && message.action === "stop") {
        await feature.stopStep(message.stepId);
      }
      // "background" action lands in a later task.
      break;
    }

    case "workflow_inspect_step": {
      const sessionId = connection.sessionId;
      const feature = sessionId ? workflowRegistry.get(sessionId) : undefined;
      if (feature) await feature.inspectStep(message.stepId);
      break;
    }

    case "workflow_status": {
      // Status snapshot lands in a later refinement; no-op acknowledge for now.
      break;
    }
  }
}
