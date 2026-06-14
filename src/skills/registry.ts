import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { resolveDataDir } from "../config.js";
import type { InstalledSkill, ProviderId } from "./types.js";

/**
 * Path to the skills registry, resolved from the runtime dataDir
 * (settings.json `dataDir` > MOLLY_DATA_DIR > ./data). Resolved lazily on each
 * access so a settings/cwd change is always reflected.
 */
function registryFile(): string {
  return join(resolveDataDir(), "skills", "registry.json");
}

interface RegistryData {
  skills: Record<string, InstalledSkill>;
}

/**
 * Skill registry - manages installed skills.
 */
class SkillRegistry {
  private data: RegistryData = { skills: {} };
  private loaded = false;
  private lastMtimeMs = 0;

  /**
   * Load registry from disk, reloading whenever the file changed on disk.
   * registry.json can be written by external processes (e.g. plugin
   * installers writing entries directly), so a one-shot in-memory cache would
   * silently go stale. We re-read only when the file's mtime advances.
   */
  async load(): Promise<void> {
    const file = registryFile();
    if (!existsSync(file)) {
      this.data = { skills: {} };
      this.loaded = true;
      this.lastMtimeMs = 0;
      return;
    }

    let mtimeMs = 0;
    try {
      mtimeMs = (await stat(file)).mtimeMs;
    } catch {
      // stat failed; fall through to a read attempt
    }

    // Use the cache only when we've loaded before and the file is unchanged.
    if (this.loaded && mtimeMs === this.lastMtimeMs) return;

    try {
      const content = await readFile(file, "utf-8");
      this.data = JSON.parse(content);
      this.lastMtimeMs = mtimeMs;
      this.loaded = true;
    } catch {
      // A partial/concurrent write can yield invalid JSON. Keep whatever we
      // already had rather than wiping the in-memory registry.
      if (!this.loaded) {
        this.data = { skills: {} };
        this.loaded = true;
      }
    }
  }

  /**
   * Save registry to disk.
   */
  async save(): Promise<void> {
    const file = registryFile();
    const dir = dirname(file);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(file, JSON.stringify(this.data, null, 2), "utf-8");
    // Record our own write so the next load() doesn't mistake it for an
    // external change and reload needlessly.
    try {
      this.lastMtimeMs = (await stat(file)).mtimeMs;
    } catch {
      this.lastMtimeMs = 0;
    }
  }

  /**
   * Get all installed skills.
   */
  async getAll(): Promise<InstalledSkill[]> {
    await this.load();
    return Object.values(this.data.skills);
  }

  /**
   * Get skills by provider.
   */
  async getByProvider(provider: ProviderId): Promise<InstalledSkill[]> {
    await this.load();
    return Object.values(this.data.skills).filter((s) => s.provider === provider);
  }

  /**
   * Get a specific skill by name.
   */
  async get(name: string): Promise<InstalledSkill | undefined> {
    await this.load();
    return this.data.skills[name];
  }

  /**
   * Check if a skill is installed.
   */
  async has(name: string): Promise<boolean> {
    await this.load();
    return name in this.data.skills;
  }

  /**
   * Register a newly installed skill.
   */
  async register(skill: InstalledSkill): Promise<void> {
    await this.load();
    this.data.skills[skill.name] = skill;
    await this.save();
  }

  /**
   * Unregister a skill (remove from registry).
   */
  async unregister(name: string): Promise<void> {
    await this.load();
    delete this.data.skills[name];
    await this.save();
  }

  /**
   * Enable a skill.
   */
  async enable(name: string): Promise<void> {
    await this.load();
    const skill = this.data.skills[name];
    if (skill) {
      skill.enabled = true;
      await this.save();
    }
  }

  /**
   * Disable a skill.
   */
  async disable(name: string): Promise<void> {
    await this.load();
    const skill = this.data.skills[name];
    if (skill) {
      skill.enabled = false;
      await this.save();
    }
  }

  /**
   * Get enabled skills only.
   */
  async getEnabled(): Promise<InstalledSkill[]> {
    await this.load();
    return Object.values(this.data.skills).filter((s) => s.enabled);
  }

  /**
   * Update skill metadata.
   */
  async update(name: string, updates: Partial<InstalledSkill>): Promise<void> {
    await this.load();
    const skill = this.data.skills[name];
    if (skill) {
      Object.assign(skill, updates);
      await this.save();
    }
  }

  /**
   * Clear all entries.
   */
  async clear(): Promise<void> {
    this.data = { skills: {} };
    this.loaded = true;
    await this.save();
  }
}

// Singleton instance
export const skillRegistry = new SkillRegistry();
