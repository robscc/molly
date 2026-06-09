import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";

type Mapping = Record<string, string>;

export class SessionMapper {
  private mapping: Mapping | null = null;

  constructor(private mapFile: string) {}

  private async load(): Promise<Mapping> {
    if (this.mapping) return this.mapping;

    if (existsSync(this.mapFile)) {
      const content = await readFile(this.mapFile, "utf-8");
      this.mapping = JSON.parse(content);
    } else {
      this.mapping = {};
    }
    return this.mapping!;
  }

  private async save(): Promise<void> {
    const dir = dirname(this.mapFile);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    await writeFile(this.mapFile, JSON.stringify(this.mapping, null, 2), "utf-8");
  }

  async getOrCreate(conversationId: string): Promise<string> {
    const mapping = await this.load();
    if (mapping[conversationId]) {
      return mapping[conversationId];
    }
    const sessionId = randomUUID();
    mapping[conversationId] = sessionId;
    await this.save();
    return sessionId;
  }

  async get(conversationId: string): Promise<string | undefined> {
    const mapping = await this.load();
    return mapping[conversationId];
  }

  async getAll(): Promise<Mapping> {
    return await this.load();
  }

  async delete(conversationId: string): Promise<boolean> {
    const mapping = await this.load();
    if (!mapping[conversationId]) {
      return false;
    }
    delete mapping[conversationId];
    await this.save();
    return true;
  }

  /**
   * Assign a fresh sessionId to an existing conversation, returning the new id.
   * Used by "clear/reset" so the next query starts a brand-new SDK session
   * instead of resuming the old (possibly poisoned) transcript.
   */
  async rotate(conversationId: string): Promise<string> {
    const mapping = await this.load();
    const sessionId = randomUUID();
    mapping[conversationId] = sessionId;
    await this.save();
    return sessionId;
  }
}
