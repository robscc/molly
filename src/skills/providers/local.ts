import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve, dirname, basename } from "node:path";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import type { SkillProvider, ProviderConfig } from "./types.js";
import type {
  ParsedSource,
  SkillManifest,
  SkillListItem,
  SkillFile,
  DownloadedSkill,
  ListOptions,
  SearchOptions,
} from "../types.js";
import { ProviderError, SkillNotFoundError } from "./types.js";
import { resolveDataDir } from "../../config.js";

/**
 * Provider for local filesystem skills.
 */
export class LocalProvider implements SkillProvider {
  readonly id = "local";
  readonly name = "Local Filesystem";

  private skillsDir: string;

  constructor(skillsDir?: string) {
    // Default to the skills directory under the runtime dataDir
    // (settings.json `dataDir` > MOLLY_DATA_DIR > ./data).
    this.skillsDir = resolve(skillsDir ?? join(resolveDataDir(), "skills"));
  }

  canHandle(source: ParsedSource): boolean {
    return source.provider === "local";
  }

  async list(options?: ListOptions): Promise<SkillListItem[]> {
    if (!existsSync(this.skillsDir)) {
      return [];
    }

    const entries = await readdir(this.skillsDir, { withFileTypes: true });
    const skills: SkillListItem[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const skillDir = join(this.skillsDir, entry.name);
      try {
        const manifest = await this.loadManifest(skillDir);
        if (manifest) {
          skills.push({
            ...manifest,
            source: `local:${entry.name}`,
          });
        }
      } catch {
        // Skip invalid skills
      }
    }

    // Apply filters
    let filtered = skills;
    if (options?.tags && options.tags.length > 0) {
      filtered = filtered.filter((s) =>
        s.tags?.some((t) => options.tags!.includes(t))
      );
    }

    // Apply pagination
    const offset = options?.offset || 0;
    const limit = options?.limit || filtered.length;
    return filtered.slice(offset, offset + limit);
  }

  async search(options: SearchOptions): Promise<SkillListItem[]> {
    const all = await this.list();
    const query = options.query.toLowerCase();

    return all.filter(
      (s) =>
        s.name.toLowerCase().includes(query) ||
        s.description.toLowerCase().includes(query) ||
        s.tags?.some((t) => t.toLowerCase().includes(query))
    );
  }

  async getManifest(source: ParsedSource): Promise<SkillManifest> {
    const skillPath = this.resolveSkillPath(source.params.path);
    const manifest = await this.loadManifest(skillPath);
    if (!manifest) {
      throw new SkillNotFoundError(this.id, source.params.path);
    }
    return manifest;
  }

  async download(source: ParsedSource, _version?: string): Promise<DownloadedSkill> {
    const skillPath = this.resolveSkillPath(source.params.path);
    const manifest = await this.loadManifest(skillPath);
    if (!manifest) {
      throw new SkillNotFoundError(this.id, source.params.path);
    }

    const files = await this.readDirectory(skillPath);
    const checksum = this.calculateChecksum(files);

    return {
      files,
      manifest,
      checksum,
    };
  }

  async checkUpdate(_installed: { source: string; version: string }): Promise<null> {
    // Local skills don't have updates
    return null;
  }

  async configure(config: ProviderConfig): Promise<void> {
    if (config.skillsDir) {
      this.skillsDir = resolve(config.skillsDir);
    }
  }

  async getConfig(): Promise<ProviderConfig> {
    return {
      skillsDir: this.skillsDir,
    };
  }

  async verify(): Promise<boolean> {
    return existsSync(this.skillsDir);
  }

  /**
   * Resolve skill path (could be a name or full path).
   */
  private resolveSkillPath(path: string): string {
    // If it's an absolute path, use it directly
    if (path.startsWith("/")) {
      return path;
    }

    // If it starts with ./ or ../, resolve relative to cwd
    if (path.startsWith("./") || path.startsWith("../")) {
      return resolve(path);
    }

    // Otherwise, assume it's a skill name in the skills directory
    return join(this.skillsDir, path);
  }

  /**
   * Load manifest from skill directory.
   */
  private async loadManifest(skillDir: string): Promise<SkillManifest | null> {
    const fallbackName = basename(skillDir);

    // Try skill.md first
    const skillMdPath = join(skillDir, "skill.md");
    if (existsSync(skillMdPath)) {
      const content = await readFile(skillMdPath, "utf-8");
      const manifest = this.parseFrontmatter(content, fallbackName);
      if (manifest) {
        return manifest;
      }
    }

    // Try manifest.json
    const manifestJsonPath = join(skillDir, "manifest.json");
    if (existsSync(manifestJsonPath)) {
      const content = await readFile(manifestJsonPath, "utf-8");
      try {
        const manifest = JSON.parse(content) as SkillManifest;
        if (!manifest.name) {
          manifest.name = fallbackName;
        }
        if (!manifest.version) {
          manifest.version = "1.0.0";
        }
        if (!manifest.description) {
          manifest.description = "";
        }
        return manifest;
      } catch {
        // Invalid JSON
      }
    }

    return null;
  }

  /**
   * Parse YAML frontmatter from markdown.
   */
  private parseFrontmatter(content: string, fallbackName: string): SkillManifest | null {
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    if (!match) {
      return null;
    }

    const frontmatter = match[1];
    const manifest: Partial<SkillManifest> = {
      name: fallbackName,
      version: "1.0.0",
      description: "",
    };

    // Parse YAML line by line, handling multiline values
    const lines = frontmatter.split("\n");
    let currentKey: string | null = null;
    let multilineValue: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const indent = line.search(/\S/);

      // Skip empty lines
      if (line.trim() === "") continue;

      // Check if this is a continuation of a multiline value
      if (currentKey && indent > 0) {
        multilineValue.push(line.trim());
        continue;
      }

      // If we were collecting a multiline value, save it
      if (currentKey && multilineValue.length > 0) {
        manifest[currentKey as keyof SkillManifest] = multilineValue.join(" ") as any;
        multilineValue = [];
        currentKey = null;
      }

      // Parse new key-value pair
      const colonIndex = line.indexOf(":");
      if (colonIndex === -1) continue;

      const key = line.slice(0, colonIndex).trim();
      let value = line.slice(colonIndex + 1).trim();

      // Check for multiline indicator (>)
      if (value === ">" || value === "|") {
        currentKey = key;
        multilineValue = [];
        continue;
      }

      // Check for quoted string
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      // Handle array syntax
      if (key === "tags" || key === "dependencies" || key === "requiredTools") {
        const arrayMatch = value.match(/^\[(.*)\]$/);
        if (arrayMatch) {
          manifest[key] = arrayMatch[1]
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean) as any;
        }
        continue;
      }

      manifest[key as keyof SkillManifest] = value as any;
    }

    // Save any remaining multiline value
    if (currentKey && multilineValue.length > 0) {
      manifest[currentKey as keyof SkillManifest] = multilineValue.join(" ") as any;
    }

    return manifest as SkillManifest;
  }

  /**
   * Read all files in a directory.
   */
  private async readDirectory(dir: string): Promise<SkillFile[]> {
    const files: SkillFile[] = [];
    const entries = await readdir(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isFile()) {
        const content = await readFile(fullPath, "utf-8");
        files.push({
          path: entry.name,
          content,
        });
      } else if (entry.isDirectory()) {
        const subFiles = await this.readDirectory(fullPath);
        for (const subFile of subFiles) {
          files.push({
            path: join(entry.name, subFile.path),
            content: subFile.content,
          });
        }
      }
    }

    return files;
  }

  /**
   * Calculate checksum for files.
   */
  private calculateChecksum(files: SkillFile[]): string {
    const hash = createHash("sha256");
    const sorted = files.sort((a, b) => a.path.localeCompare(b.path));
    for (const file of sorted) {
      hash.update(file.path);
      hash.update(typeof file.content === "string" ? file.content : file.content);
    }
    return hash.digest("hex");
  }
}
