import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import type { InstalledSkill, ProviderId } from "./types.js";

const REGISTRY_FILE = "data/skills/registry.json";

interface RegistryData {
  skills: Record<string, InstalledSkill>;
}

/**
 * Skill registry - manages installed skills.
 */
class SkillRegistry {
  private data: RegistryData = { skills: {} };
  private loaded = false;

  /**
   * Load registry from disk.
   */
  async load(): Promise<void> {
    if (this.loaded) return;

    if (!existsSync(REGISTRY_FILE)) {
      this.data = { skills: {} };
      this.loaded = true;
      return;
    }

    try {
      const content = await readFile(REGISTRY_FILE, "utf-8");
      this.data = JSON.parse(content);
      this.loaded = true;
    } catch {
      this.data = { skills: {} };
      this.loaded = true;
    }
  }

  /**
   * Save registry to disk.
   */
  async save(): Promise<void> {
    const dir = dirname(REGISTRY_FILE);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(REGISTRY_FILE, JSON.stringify(this.data, null, 2), "utf-8");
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
    await this.save();
  }
}

// Singleton instance
export const skillRegistry = new SkillRegistry();
