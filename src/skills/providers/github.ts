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
  UpdateInfo,
} from "../types.js";
import { ProviderError, SkillNotFoundError, AuthenticationRequiredError } from "./types.js";

const GITHUB_API = "https://api.github.com";
const DEFAULT_OWNER = "anthropics";
const DEFAULT_REPO = "skills";

/**
 * Provider for GitHub repository skills.
 */
export class GitHubProvider implements SkillProvider {
  readonly id = "github";
  readonly name = "GitHub";

  private config: ProviderConfig = {
    baseUrl: GITHUB_API,
    defaultOwner: DEFAULT_OWNER,
    defaultRepo: DEFAULT_REPO,
  };

  canHandle(source: ParsedSource): boolean {
    return source.provider === "github";
  }

  async list(options?: ListOptions): Promise<SkillListItem[]> {
    const { owner, repo, path } = this.getDefaultParams();

    try {
      // Try to read skills.json index
      const indexPath = path ? `${path}/skills.json` : "skills.json";
      const indexContent = await this.fetchFile(owner, repo, indexPath, "main");
      const index = JSON.parse(indexContent);

      let skills: SkillListItem[] = (index.skills || []).map((s: any) => ({
        ...s,
        source: `github:${owner}/${repo}/${s.path || s.name}`,
      }));

      // Apply filters
      if (options?.tags && options.tags.length > 0) {
        skills = skills.filter((s: SkillListItem) =>
          s.tags?.some((t) => options.tags!.includes(t))
        );
      }

      if (options?.category) {
        skills = skills.filter((s: SkillListItem) =>
          s.tags?.includes(options.category!)
        );
      }

      // Apply pagination
      const offset = options?.offset || 0;
      const limit = options?.limit || skills.length;
      return skills.slice(offset, offset + limit);
    } catch (error) {
      // If index doesn't exist, return empty list
      return [];
    }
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
    const { owner, repo, path, branch } = this.extractParams(source);

    // Try multiple possible file names and paths
    const possiblePaths = [
      path ? `${path}/SKILL.md` : "SKILL.md",
      path ? `${path}/skill.md` : "skill.md",
      path ? `${path}/manifest.json` : "manifest.json",
    ];

    let lastError: Error | null = null;

    for (const filePath of possiblePaths) {
      try {
        const content = await this.fetchFile(owner, repo, filePath, branch);

        if (filePath.endsWith(".json")) {
          const manifest = JSON.parse(content) as SkillManifest;
          if (!manifest.name) {
            manifest.name = path?.split("/").pop() || repo;
          }
          return manifest;
        } else {
          const manifest = this.parseFrontmatter(content);
          if (manifest) {
            if (!manifest.name) {
              manifest.name = path?.split("/").pop() || repo;
            }
            return manifest;
          }
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        continue;
      }
    }

    // All attempts failed
    if (lastError) {
      throw lastError;
    }
    throw new SkillNotFoundError(this.id, source.raw);
  }

  async download(source: ParsedSource, version?: string): Promise<DownloadedSkill> {
    const { owner, repo, path, branch } = this.extractParams(source);
    const targetBranch = version || branch;

    // Get manifest first
    const manifest = await this.getManifest(source);

    // Download all files in the skill directory
    const files = await this.fetchDirectory(owner, repo, path, targetBranch);
    const checksum = this.calculateChecksum(files);

    return {
      files,
      manifest,
      checksum,
    };
  }

  async checkUpdate(installed: { source: string; version: string }): Promise<UpdateInfo | null> {
    try {
      const { parseSource } = await import("../source-parser.js");
      const source = parseSource(installed.source);
      const manifest = await this.getManifest(source);

      if (manifest.version !== installed.version) {
        return {
          name: manifest.name,
          currentVersion: installed.version,
          latestVersion: manifest.version,
        };
      }
    } catch {
      // Ignore errors
    }
    return null;
  }

  async configure(config: ProviderConfig): Promise<void> {
    this.config = { ...this.config, ...config };
  }

  async getConfig(): Promise<ProviderConfig> {
    return { ...this.config };
  }

  async verify(): Promise<boolean> {
    try {
      const url = `${this.config.baseUrl}/user`;
      const headers: Record<string, string> = {
        "User-Agent": "Molly-Skill-Manager",
      };
      if (this.config.auth?.token) {
        headers["Authorization"] = `token ${this.config.auth.token}`;
      }

      const response = await fetch(url, { headers });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Extract params from parsed source.
   */
  private extractParams(source: ParsedSource) {
    const params = source.params;
    return {
      owner: params.owner || this.config.defaultOwner || DEFAULT_OWNER,
      repo: params.repo || this.config.defaultRepo || DEFAULT_REPO,
      path: params.path || "",
      branch: params.branch || "main",
    };
  }

  /**
   * Get default params from config.
   */
  private getDefaultParams() {
    return {
      owner: this.config.defaultOwner || DEFAULT_OWNER,
      repo: this.config.defaultRepo || DEFAULT_REPO,
      path: "",
    };
  }

  /**
   * Fetch a file from GitHub.
   */
  private async fetchFile(owner: string, repo: string, path: string, ref: string): Promise<string> {
    const url = `${this.config.baseUrl}/repos/${owner}/${repo}/contents/${path}?ref=${ref}`;
    const headers: Record<string, string> = {
      "User-Agent": "Molly-Skill-Manager",
      "Accept": "application/vnd.github.v3.raw",
    };

    if (this.config.auth?.token) {
      headers["Authorization"] = `token ${this.config.auth.token}`;
    }

    const response = await fetch(url, { headers });

    if (response.status === 401) {
      throw new AuthenticationRequiredError(this.id);
    }

    if (response.status === 404) {
      throw new ProviderError(this.id, `File not found: ${owner}/${repo}/${path}`);
    }

    if (!response.ok) {
      throw new ProviderError(this.id, `GitHub API error: ${response.status} ${response.statusText}`);
    }

    return await response.text();
  }

  /**
   * Fetch a directory from GitHub.
   */
  private async fetchDirectory(
    owner: string,
    repo: string,
    path: string,
    ref: string
  ): Promise<SkillFile[]> {
    const url = `${this.config.baseUrl}/repos/${owner}/${repo}/contents/${path}?ref=${ref}`;
    const headers: Record<string, string> = {
      "User-Agent": "Molly-Skill-Manager",
    };

    if (this.config.auth?.token) {
      headers["Authorization"] = `token ${this.config.auth.token}`;
    }

    const response = await fetch(url, { headers });

    if (!response.ok) {
      throw new ProviderError(this.id, `Failed to fetch directory: ${path}`);
    }

    const entries = await response.json();
    const files: SkillFile[] = [];

    for (const entry of entries) {
      if (entry.type === "file") {
        const fileResponse = await fetch(entry.download_url, { headers });
        const content = await fileResponse.text();
        const relativePath = path ? entry.path.replace(`${path}/`, "") : entry.path;
        files.push({ path: relativePath, content });
      } else if (entry.type === "dir") {
        const relativePath = path ? entry.path.replace(`${path}/`, "") : entry.path;
        const subFiles = await this.fetchDirectory(owner, repo, entry.path, ref);
        for (const subFile of subFiles) {
          files.push({
            path: `${relativePath}/${subFile.path}`,
            content: subFile.content,
          });
        }
      }
    }

    return files;
  }

  /**
   * Parse YAML frontmatter from markdown.
   */
  private parseFrontmatter(content: string): SkillManifest | null {
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    if (!match) {
      return null;
    }

    const frontmatter = match[1];
    const manifest: Partial<SkillManifest> = {};

    const lines = frontmatter.split("\n");
    for (const line of lines) {
      const colonIndex = line.indexOf(":");
      if (colonIndex === -1) continue;

      const key = line.slice(0, colonIndex).trim();
      const value = line.slice(colonIndex + 1).trim();

      switch (key) {
        case "name":
        case "version":
        case "description":
        case "author":
          manifest[key] = value;
          break;
        case "tags":
        case "dependencies":
        case "requiredTools":
          const arrayMatch = value.match(/^\[(.*)\]$/);
          if (arrayMatch) {
            manifest[key] = arrayMatch[1]
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
          }
          break;
      }
    }

    return manifest as SkillManifest;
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
