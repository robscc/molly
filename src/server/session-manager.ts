import { join } from "node:path";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { readFile, writeFile, appendFile, readdir } from "node:fs/promises";
import { loadConfig } from "../config.js";
import { SessionMapper } from "../session/mapper.js";
import type { SessionState, SessionLock } from "./types.js";
import type { SessionInfo, HistoryMessage } from "../shared/protocol.js";

class SessionManager {
  private sessions = new Map<string, SessionState>();
  private mapper: SessionMapper;

  constructor() {
    const config = loadConfig();
    this.mapper = new SessionMapper(join(config.dataDir, "sessions", "mapping.json"));
  }

  async getOrCreateSession(conversationId: string): Promise<string> {
    const sessionId = await this.mapper.getOrCreate(conversationId);

    if (!this.sessions.has(sessionId)) {
      // Try to load existing history from disk
      const messageHistory = await this.loadHistoryFromDisk(sessionId);

      this.sessions.set(sessionId, {
        sessionId,
        conversationId,
        cwd: process.cwd(),
        connectedClients: new Set(),
        lastActivity: Date.now(),
        messageCount: messageHistory.length,
        messageHistory,
      });
    }

    return sessionId;
  }

  private async loadHistoryFromDisk(sessionId: string): Promise<HistoryMessage[]> {
    const config = loadConfig();
    const sessionDir = join(config.dataDir, "sessions", sessionId);
    const historyPath = join(sessionDir, "history.jsonl");

    if (existsSync(historyPath)) {
      try {
        const content = await readFile(historyPath, "utf-8");
        if (!content.trim()) return [];

        const messages: HistoryMessage[] = [];
        for (const line of content.trim().split("\n")) {
          if (!line) continue;
          try {
            const entry = JSON.parse(line) as HistoryMessage;
            if (entry.role && entry.content) {
              messages.push(entry);
            }
          } catch {
            // Skip malformed entries
          }
        }
        return messages;
      } catch {
        return [];
      }
    }

    // Fall back to SDK transcript.jsonl for sessions created without history.jsonl
    const transcriptPath = join(sessionDir, "transcript.jsonl");
    if (!existsSync(transcriptPath)) return [];

    try {
      return await this.parseTranscriptFile(transcriptPath);
    } catch {
      return [];
    }
  }

  private async parseTranscriptFile(transcriptPath: string): Promise<HistoryMessage[]> {
    const content = await readFile(transcriptPath, "utf-8");
    if (!content.trim()) return [];

    const messages: HistoryMessage[] = [];
    // Track last occurrence of each assistant message (deduplicate streaming chunks)
    const assistantById = new Map<string, { idx: number }>();

    for (const line of content.trim().split("\n")) {
      if (!line) continue;
      try {
        const entry = JSON.parse(line);
        if (entry.type === "user") {
          const text = ((entry.message?.content ?? []) as Array<{ type: string; text?: string }>)
            .filter((b) => b.type === "text")
            .map((b) => b.text ?? "")
            .join("");
          if (text) {
            messages.push({
              role: "user",
              content: text,
              timestamp: entry.timestamp ? new Date(entry.timestamp).getTime() : Date.now(),
            });
          }
        } else if (entry.type === "assistant" && !entry.isSidechain && entry.message?.id) {
          const msgId: string = entry.message.id;
          const text = ((entry.message?.content ?? []) as Array<{ type: string; text?: string }>)
            .filter((b) => b.type === "text")
            .map((b) => b.text ?? "")
            .join("");
          if (text) {
            const msg: HistoryMessage = {
              role: "assistant",
              content: text,
              timestamp: entry.timestamp ? new Date(entry.timestamp).getTime() : Date.now(),
            };
            if (assistantById.has(msgId)) {
              // Update in-place with the latest (most complete) version
              messages[assistantById.get(msgId)!.idx] = msg;
            } else {
              assistantById.set(msgId, { idx: messages.length });
              messages.push(msg);
            }
          }
        }
      } catch {
        // Skip malformed entries
      }
    }

    return messages;
  }

  async addUserMessage(sessionId: string, content: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    const message: HistoryMessage = {
      role: "user",
      content,
      timestamp: Date.now(),
    };

    session.messageHistory.push(message);
    session.messageCount++;
    session.lastActivity = Date.now();

    await this.persistMessage(sessionId, message);
  }

  async addAssistantMessage(sessionId: string, content: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    const message: HistoryMessage = {
      role: "assistant",
      content,
      timestamp: Date.now(),
    };

    session.messageHistory.push(message);
    session.messageCount++;
    session.lastActivity = Date.now();

    await this.persistMessage(sessionId, message);
  }

  private async persistMessage(sessionId: string, message: HistoryMessage): Promise<void> {
    const config = loadConfig();
    const sessionDir = join(config.dataDir, "sessions", sessionId);
    const historyPath = join(sessionDir, "history.jsonl");

    try {
      if (!existsSync(sessionDir)) {
        mkdirSync(sessionDir, { recursive: true });
      }
      await appendFile(historyPath, JSON.stringify(message) + "\n", "utf-8");
    } catch (err) {
      console.error("Failed to persist message:", err);
    }
  }

  getSession(sessionId: string): SessionState | undefined {
    return this.sessions.get(sessionId);
  }

  /** Get the working directory for a session (falls back to the server's cwd). */
  getCwd(sessionId: string): string {
    return this.sessions.get(sessionId)?.cwd ?? process.cwd();
  }

  /** Set the working directory for a session. No-op if the session is unknown. */
  setCwd(sessionId: string, cwd: string): void {
    const session = this.sessions.get(sessionId);
    if (session) session.cwd = cwd;
  }

  async listSessions(): Promise<SessionInfo[]> {
    // Get all mappings from disk
    const mappings = await this.mapper.getAll();
    const config = loadConfig();
    const sessionsDir = join(config.dataDir, "sessions");

    // Find all session directories that have transcript.jsonl or history.jsonl
    const diskSessionIds = await this.findDiskSessions(sessionsDir);

    const sessions: SessionInfo[] = [];
    const processedSessionIds = new Set<string>();

    for (const { sessionId, mtime } of diskSessionIds) {
      const alias = Object.entries(mappings).find(
        ([key, sid]) => {
          if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
            return false;
          }
          return sid === sessionId;
        }
      )?.[0];

      if (!alias) continue;

      const inMemorySession = this.sessions.get(sessionId);

      let messageCount = inMemorySession?.messageCount ?? 0;
      if (!inMemorySession) {
        try {
          const history = await this.loadHistoryFromDisk(sessionId);
          messageCount = history.length;
        } catch {
          // If we can't read history, messageCount stays 0
        }
      }

      sessions.push({
        sessionId,
        conversationId: alias,
        lastActivity: inMemorySession?.lastActivity ?? mtime,
        messageCount,
        isLocked: !!inMemorySession?.lock,
        lockHolder: inMemorySession?.lock?.holderClientId,
      });
      processedSessionIds.add(sessionId);
    }

    // Also include in-memory sessions that don't have disk files yet
    for (const [sessionId, inMemorySession] of this.sessions.entries()) {
      if (processedSessionIds.has(sessionId)) continue;

      const alias = Object.entries(mappings).find(
        ([key, sid]) => {
          if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
            return false;
          }
          return sid === sessionId;
        }
      )?.[0];

      if (!alias) continue;

      sessions.push({
        sessionId: inMemorySession.sessionId,
        conversationId: alias,
        lastActivity: inMemorySession.lastActivity,
        messageCount: inMemorySession.messageCount,
        isLocked: !!inMemorySession.lock,
        lockHolder: inMemorySession.lock?.holderClientId,
      });
    }

    return sessions;
  }

  private async findDiskSessions(sessionsDir: string): Promise<Array<{ sessionId: string; mtime: number }>> {
    if (!existsSync(sessionsDir)) return [];

    const entries = await readdir(sessionsDir, { withFileTypes: true });
    const sessions: Array<{ sessionId: string; mtime: number }> = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const transcriptPath = join(sessionsDir, entry.name, "transcript.jsonl");
      const historyPath = join(sessionsDir, entry.name, "history.jsonl");

      if (existsSync(transcriptPath)) {
        const { mtimeMs } = statSync(transcriptPath);
        sessions.push({ sessionId: entry.name, mtime: mtimeMs });
      } else if (existsSync(historyPath)) {
        const { mtimeMs } = statSync(historyPath);
        sessions.push({ sessionId: entry.name, mtime: mtimeMs });
      }
    }

    return sessions;
  }

  deleteSession(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  joinSession(sessionId: string, clientId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    session.connectedClients.add(clientId);
    return true;
  }

  leaveSession(sessionId: string, clientId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.connectedClients.delete(clientId);

    // If lock holder leaves, release the lock
    if (session.lock?.holderClientId === clientId) {
      session.lock = undefined;
    }
  }

  acquireLock(sessionId: string, clientId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    // If already locked by someone else, fail
    if (session.lock && session.lock.holderClientId !== clientId) {
      return false;
    }

    // Acquire or refresh lock
    session.lock = {
      holderClientId: clientId,
      acquiredAt: Date.now(),
    };

    return true;
  }

  releaseLock(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.lock = undefined;
  }

  isLocked(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    return !!session?.lock;
  }

  getLockHolder(sessionId: string): string | undefined {
    const session = this.sessions.get(sessionId);
    return session?.lock?.holderClientId;
  }

  getConnectedClients(sessionId: string): Set<string> {
    const session = this.sessions.get(sessionId);
    return session?.connectedClients ?? new Set();
  }

  updateActivity(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastActivity = Date.now();
      session.messageCount++;
    }
  }

  async getSessionHistory(sessionId: string): Promise<HistoryMessage[]> {
    const session = this.sessions.get(sessionId);
    if (!session) return [];

    return session.messageHistory;
  }

  async getSessionByAlias(alias: string): Promise<SessionInfo | undefined> {
    const sessionId = await this.mapper.get(alias);
    if (!sessionId) return undefined;

    const session = this.sessions.get(sessionId);
    if (!session) return undefined;

    return {
      sessionId: session.sessionId,
      conversationId: session.conversationId,
      lastActivity: session.lastActivity,
      messageCount: session.messageCount,
      isLocked: !!session.lock,
      lockHolder: session.lock?.holderClientId,
    };
  }

  async createSession(alias: string): Promise<{ alias: string; sessionId: string }> {
    const sessionId = await this.mapper.getOrCreate(alias);

    if (!this.sessions.has(sessionId)) {
      // Try to load existing history from disk
      const messageHistory = await this.loadHistoryFromDisk(sessionId);

      this.sessions.set(sessionId, {
        sessionId,
        conversationId: alias,
        cwd: process.cwd(),
        connectedClients: new Set(),
        lastActivity: Date.now(),
        messageCount: messageHistory.length,
        messageHistory,
      });
    }

    return { alias, sessionId };
  }

  async deleteSessionByAlias(alias: string): Promise<boolean> {
    const sessionId = await this.mapper.get(alias);
    if (!sessionId) return false;

    // Delete from mapper
    await this.mapper.delete(alias);

    // Delete from memory
    this.sessions.delete(sessionId);

    // Note: We don't delete the actual session files here
    // to avoid accidental data loss. A separate cleanup command
    // could be added later if needed.

    return true;
  }

  async cleanup(): Promise<void> {
    this.sessions.clear();
  }

  /**
   * Reset a conversation to a fresh SDK session. Rotates the conversationId →
   * sessionId mapping to a new UUID so the next query starts clean instead of
   * resuming the old transcript (which may contain content the model/gateway
   * can't replay, e.g. an image block from a prior Read). Clears in-memory
   * history for the old session. Returns the new sessionId.
   *
   * `conversationId` is the alias the client joined with. Old transcript files
   * are left on disk (no data loss); they're simply no longer resumed.
   */
  async resetSession(conversationId: string): Promise<string> {
    const oldSessionId = await this.mapper.get(conversationId);
    const newSessionId = await this.mapper.rotate(conversationId);

    // Drop stale in-memory state for the old session id.
    if (oldSessionId) this.sessions.delete(oldSessionId);

    // Seed a fresh, empty in-memory session for the new id.
    this.sessions.set(newSessionId, {
      sessionId: newSessionId,
      conversationId,
      cwd: process.cwd(),
      connectedClients: new Set(),
      lastActivity: Date.now(),
      messageCount: 0,
      messageHistory: [],
    });

    return newSessionId;
  }
}

export const sessionManager = new SessionManager();
