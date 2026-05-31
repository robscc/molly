import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile, appendFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { SessionStore, SessionKey, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

export class FileSessionStore implements SessionStore {
  constructor(private baseDir: string) {
    if (!existsSync(baseDir)) {
      mkdirSync(baseDir, { recursive: true });
    }
  }

  private getFilePath(key: SessionKey, ensureDir = false): string {
    const sessionDir = join(this.baseDir, key.sessionId);
    if (ensureDir && !existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }
    const filename = key.subpath ? `${key.subpath}.jsonl` : "transcript.jsonl";
    return join(sessionDir, filename);
  }

  async append(key: SessionKey, entries: SessionStoreEntry[]): Promise<void> {
    const filePath = this.getFilePath(key, true);
    const lines = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
    await appendFile(filePath, lines, "utf-8");
  }

  async load(key: SessionKey): Promise<SessionStoreEntry[] | null> {
    const filePath = this.getFilePath(key);
    if (!existsSync(filePath)) return null;

    const content = await readFile(filePath, "utf-8");
    if (!content.trim()) return null;

    return content
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as SessionStoreEntry);
  }

  async listSessions(
    _projectKey: string,
  ): Promise<Array<{ sessionId: string; mtime: number }>> {
    if (!existsSync(this.baseDir)) return [];

    const entries = await readdir(this.baseDir, { withFileTypes: true });
    const sessions: Array<{ sessionId: string; mtime: number }> = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const transcriptPath = join(this.baseDir, entry.name, "transcript.jsonl");
      if (existsSync(transcriptPath)) {
        const { mtimeMs } = await import("node:fs").then((fs) =>
          fs.statSync(transcriptPath),
        );
        sessions.push({ sessionId: entry.name, mtime: mtimeMs });
      }
    }

    return sessions;
  }

  async delete(key: SessionKey): Promise<void> {
    const sessionDir = join(this.baseDir, key.sessionId);
    if (existsSync(sessionDir)) {
      await rm(sessionDir, { recursive: true });
    }
  }

  async listSubkeys(key: {
    projectKey: string;
    sessionId: string;
  }): Promise<string[]> {
    const sessionDir = join(this.baseDir, key.sessionId);
    if (!existsSync(sessionDir)) return [];

    const files = await readdir(sessionDir);
    return files
      .filter((f) => f.endsWith(".jsonl") && f !== "transcript.jsonl")
      .map((f) => f.replace(".jsonl", ""));
  }
}
