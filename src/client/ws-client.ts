import { WebSocket } from "ws";
import type { ClientMessage, ServerMessage } from "../shared/protocol.js";

type MessageHandler = (message: ServerMessage) => void;
type StatusHandler = (status: ConnectionStatus) => void;

export type ConnectionStatus =
  | { type: "disconnected" }
  | { type: "connecting" }
  | { type: "connected" }
  | { type: "reconnecting"; attempt: number; maxAttempts: number }
  | { type: "failed"; reason: string };

export class WebSocketClient {
  private ws: WebSocket | null = null;
  private handlers = new Set<MessageHandler>();
  private statusHandlers = new Set<StatusHandler>();
  private messageBuffer: ServerMessage[] = [];
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectDelay = 1000;
  private status: ConnectionStatus = { type: "disconnected" };

  constructor(
    private url: string,
    private clientId: string,
    private token?: string,
  ) {}

  getStatus(): ConnectionStatus {
    return this.status;
  }

  private setStatus(status: ConnectionStatus) {
    this.status = status;
    this.statusHandlers.forEach((handler) => {
      try {
        handler(status);
      } catch (err) {
        console.error("Status handler error:", err);
      }
    });
  }

  async connect(): Promise<void> {
    this.setStatus({ type: "connecting" });

    // Append token as query parameter for WebSocket authentication
    let wsUrl = this.url;
    if (this.token) {
      const separator = wsUrl.includes("?") ? "&" : "?";
      wsUrl = `${wsUrl}${separator}token=${encodeURIComponent(this.token)}`;
    }

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(wsUrl);

      this.ws.on("open", () => {
        console.log("Connected to Molly Server");
        this.reconnectAttempts = 0;
        this.setStatus({ type: "connected" });
        resolve();
      });

      this.ws.on("message", (data) => {
        try {
          const message: ServerMessage = JSON.parse(data.toString());
          if (this.handlers.size === 0) {
            // Buffer messages until a handler is registered
            this.messageBuffer.push(message);
          } else {
            this.notifyHandlers(message);
          }
        } catch (err) {
          console.error("Failed to parse message:", err);
        }
      });

      this.ws.on("close", (code, reason) => {
        // Don't reconnect on auth failures (4001) or server kicks (4003)
        if (code === 4001 || code === 4003) {
          const reasonStr = reason?.toString() || "Connection rejected";
          console.error(`Connection closed by server (${code}): ${reasonStr}`);
          this.setStatus({ type: "failed", reason: `Server rejected connection: ${reasonStr}` });
          return;
        }

        if (this.reconnectAttempts === 0) {
          console.log("Disconnected from Molly Server");
        }
        this.attemptReconnect();
      });

      this.ws.on("error", (err) => {
        if (this.reconnectAttempts === 0) {
          // First failure — surface full error before reconnect loop starts
          this.setStatus({ type: "failed", reason: err.message });
          reject(err);
        }
        // During reconnect attempts, errors are expected (server may be down);
        // status bar already shows "reconnecting (N/M)", so suppress noisy stack traces.
      });
    });
  }

  private attemptReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.setStatus({ type: "failed", reason: "Max reconnect attempts reached" });
      return;
    }

    this.reconnectAttempts++;
    this.setStatus({
      type: "reconnecting",
      attempt: this.reconnectAttempts,
      maxAttempts: this.maxReconnectAttempts,
    });

    setTimeout(() => {
      this.connect().catch(() => {
        // Reconnect failed, will try again
      });
    }, this.reconnectDelay * this.reconnectAttempts);
  }

  send(message: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    } else {
      console.warn("WebSocket not connected, message not sent");
    }
  }

  join(sessionId: string) {
    this.send({
      type: "join",
      sessionId,
      clientId: this.clientId,
    });
  }

  leave(sessionId: string) {
    this.send({
      type: "leave",
      sessionId,
      clientId: this.clientId,
    });
  }

  sendMessage(sessionId: string, content: string, model?: string) {
    this.send({
      type: "message",
      sessionId,
      clientId: this.clientId,
      content,
      model,
    });
  }

  interrupt(sessionId: string) {
    this.send({
      type: "interrupt",
      sessionId,
      clientId: this.clientId,
    });
  }

  resetSession(sessionId: string) {
    this.send({
      type: "reset_session",
      sessionId,
      clientId: this.clientId,
    });
  }

  setModel(model: string) {
    this.send({
      type: "set_model",
      model,
    });
  }

  setCwd(sessionId: string, cwd: string) {
    this.send({
      type: "set_cwd",
      sessionId,
      clientId: this.clientId,
      cwd,
    });
  }

  sendUserQuestionResponse(
    requestId: string,
    answers: Record<string, string>,
    metadata?: Record<string, unknown>,
  ) {
    this.send({
      type: "user_question_response",
      requestId,
      answers,
      metadata,
    });
  }

  onMessage(handler: MessageHandler) {
    const isFirstHandler = this.handlers.size === 0;
    this.handlers.add(handler);

    // Replay buffered messages to the first handler
    if (isFirstHandler && this.messageBuffer.length > 0) {
      const buffered = this.messageBuffer;
      this.messageBuffer = [];
      for (const message of buffered) {
        this.notifyHandlers(message);
      }
    }
  }

  offMessage(handler: MessageHandler) {
    this.handlers.delete(handler);
  }

  onStatus(handler: StatusHandler) {
    this.statusHandlers.add(handler);
    // Immediately call with current status
    handler(this.status);
  }

  offStatus(handler: StatusHandler) {
    this.statusHandlers.delete(handler);
  }

  private notifyHandlers(message: ServerMessage) {
    for (const handler of this.handlers) {
      try {
        handler(message);
      } catch (err) {
        console.error("Handler error:", err);
      }
    }
  }

  /** Manually reconnect — resets attempt counter so all retries are available again. */
  reconnect() {
    this.ws?.close();
    this.ws = null;
    this.reconnectAttempts = 0;
    this.connect().catch(() => {});
  }

  close() {
    this.ws?.close();
    this.ws = null;
    this.setStatus({ type: "disconnected" });
  }
}
