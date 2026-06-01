/**
 * TokenWatcher — periodically scans for expired tokens and kicks
 * any WebSocket connections that were authenticated with them.
 *
 * Also provides immediate kick for token revocation.
 */
import type { WebSocket } from "ws";
import type { CredentialStore } from "./credential-store.js";
import { getConnectionsByToken, removeConnection, broadcastToSession } from "../ws-handler.js";
import { sessionManager } from "../session-manager.js";

/** Default scan interval: 60 seconds */
const DEFAULT_INTERVAL_MS = 60_000;

export class TokenWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private credentialStore: CredentialStore,
    private intervalMs: number = DEFAULT_INTERVAL_MS,
  ) {}

  /** Start the background scanner */
  start(): void {
    // Run an immediate check on start
    this.check();
    this.timer = setInterval(() => this.check(), this.intervalMs);
  }

  /** Stop the background scanner */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Scan for expired tokens and kick their connections.
   * Called automatically by the interval, or manually.
   */
  check(): void {
    // Reload from disk to pick up any external changes
    this.credentialStore.reload();
    const expired = this.credentialStore.getExpiredTokens();
    for (const token of expired) {
      this.kickByToken(token.id, "token_expired", `Token "${token.label}" expired at ${token.expiresAt}`);
      this.credentialStore.markExpired(token.id);
    }
  }

  /**
   * Immediately kick all connections using a specific token.
   * Used by revoke command (doesn't wait for next scan cycle).
   */
  kickByToken(tokenId: string, reason: "token_expired" | "token_revoked" | "manual", message: string): void {
    const conns = getConnectionsByToken(tokenId);
    if (conns.length === 0) return;

    for (const conn of conns) {
      // 1. Send kick notification
      try {
        if (conn.ws.readyState === (conn.ws.constructor as any).OPEN) {
          conn.ws.send(JSON.stringify({
            type: "kicked",
            reason,
            message,
          }));
        }
      } catch {
        // Ignore send errors during kick
      }

      // 2. Release session lock if held
      if (conn.sessionId && conn.clientId) {
        if (sessionManager.getLockHolder(conn.sessionId) === conn.clientId) {
          sessionManager.releaseLock(conn.sessionId);

          // Notify other clients in the session
          broadcastToSession(conn.sessionId, {
            type: "lock_released",
            sessionId: conn.sessionId,
          });

          broadcastToSession(conn.sessionId, {
            type: "system",
            sessionId: conn.sessionId,
            content: `⚠️ Client "${conn.clientId}" disconnected (${reason.replace("_", " ")})`,
          });
        }

        // Leave session
        sessionManager.leaveSession(conn.sessionId, conn.clientId);
      }

      // 3. Close WebSocket (code 4003 = token expired/revoked)
      try {
        conn.ws.close(4003, reason);
      } catch {
        // Ignore close errors
      }

      // 4. Remove from registry
      removeConnection(conn.id);
    }
  }
}
