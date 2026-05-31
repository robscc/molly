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
import { ProviderError, SkillNotFoundError } from "./types.js";

const SKILLSH_API = "https://api.github.com";
const DEFAULT_OWNER = "vercel-labs";
const DEFAULT_REPO = "skills";

/**
 * Provider for skill.sh marketplace.
 * Note: skill.sh uses GitHub repositories as the backend, so this provider
 * actually uses GitHub's API to search and download skills.
 */
export class SkillShProvider implements SkillProvider {
  readonly id = "skillsh";
  readonly name = "skill.sh";

  private config: ProviderConfig = {
    baseUrl: SKILLSH_API,
    defaultOwner: DEFAULT_OWNER,
    defaultRepo: DEFAULT_REPO,
  };

  canHandle(source: ParsedSource): boolean {
    return source.provider === "skillsh";
  }

  async list(options?: ListOptions): Promise<SkillListItem[]> {
    const owner = this.config.defaultOwner || DEFAULT_OWNER;
    const repo = this.config.defaultRepo || DEFAULT_REPO;

    try {
      // Try to read skills.json index from GitHub
      const indexPath = "skills.json";
      const indexContent = await this.fetchFile(owner, repo, indexPath, "main");
      const index = JSON.parse(indexContent);

      let skills: SkillListItem[] = (index.skills || []).map((s: any) => ({
        ...s,
        source: `skillsh:${owner}/${repo}/${s.path || s.name}`,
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
    const owner = source.params.owner;
    const repo = source.params.repo;
    const name = source.params.name;

    if (!owner || !repo || !name) {
      throw new ProviderError(this.id, "Skill owner, repo, and name are required");
    }

    // Try multiple possible paths and branches
    const possiblePaths = [
      `skills/${name}/SKILL.md`,
      `skills/${name}/skill.md`,
      `${name}/SKILL.md`,
      `${name}/skill.md`,
    ];
    const possibleBranches = ["main", "master"];

    let lastError: Error | null = null;

    for (const branch of possibleBranches) {
      for (const path of possiblePaths) {
        const skillMdUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`;

        try {
          // Use minimal headers for raw.githubusercontent.com
          const response = await this.fetchWithTimeout(skillMdUrl, {
            headers: { "User-Agent": "Molly-Skill-Manager" }
          }, 10000);

          if (response.status === 404) {
            lastError = new SkillNotFoundError(this.id, name);
            continue;
          }

          if (!response.ok) {
            lastError = new ProviderError(this.id, `Failed to get skill: ${response.status}`);
            continue;
          }

          const content = await response.text();
          return this.parseSkillMd(content, name);
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));
          continue;
        }
      }
    }

    // All attempts failed
    if (lastError instanceof SkillNotFoundError || lastError instanceof ProviderError) {
      throw lastError;
    }
    throw new ProviderError(this.id, `Failed to fetch skill ${name}: ${lastError?.message || "Unknown error"}`);
  }

  /**
   * Fetch with timeout support
   */
  private async fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs: number = 10000): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private parseSkillMd(content: string, fallbackName: string): SkillManifest {
    const manifest: Partial<SkillManifest> = {
      name: fallbackName,
      version: "1.0.0",
      description: "",
    };

    // Parse frontmatter
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
    if (frontmatterMatch) {
      const frontmatter = frontmatterMatch[1];
      const lines = frontmatter.split("\n");
      for (const line of lines) {
        const colonIndex = line.indexOf(":");
        if (colonIndex === -1) continue;
        const key = line.slice(0, colonIndex).trim();
        const value = line.slice(colonIndex + 1).trim();
        if (key === "name") manifest.name = value;
        if (key === "version") manifest.version = value;
        if (key === "description") manifest.description = value;
      }
    }

    // Parse description from first heading if not in frontmatter
    if (!manifest.description) {
      const lines = content.split("\n");
      for (const line of lines) {
        if (line.startsWith("# ")) {
          manifest.description = line.substring(2).trim();
          break;
        }
      }
    }

    return manifest as SkillManifest;
  }

  async download(source: ParsedSource, version?: string): Promise<DownloadedSkill> {
    const owner = source.params.owner;
    const repo = source.params.repo;
    const name = source.params.name;

    if (!owner || !repo || !name) {
      throw new ProviderError(this.id, "Skill owner, repo, and name are required");
    }

    // Try multiple possible paths
    const possiblePaths = [
      `skills/${name}`,
      `${name}`,
    ];

    let skillDir: string | null = null;
    let files: any[] | null = null;
    let branch = "main";

    // Try to find the skill directory
    for (const possiblePath of possiblePaths) {
      const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${possiblePath}?ref=${branch}`;
      const response = await this.fetchWithTimeout(apiUrl, { headers: this.getHeaders() }, 10000);

      if (response.status === 404) {
        continue;
      }

      if (!response.ok) {
        throw new ProviderError(this.id, `GitHub API error: ${response.status} ${response.statusText}`);
      }

      const contentType = response.headers.get("content-type");
      if (!contentType || !contentType.includes("application/json")) {
        throw new ProviderError(this.id, `Invalid response from GitHub API: expected JSON, got ${contentType}`);
      }

      try {
        const data = await response.json();
        if (Array.isArray(data)) {
          skillDir = possiblePath;
          files = data;
          break;
        }
      } catch (error) {
        throw new ProviderError(this.id, `Failed to parse GitHub API response: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (!skillDir || !files) {
      throw new SkillNotFoundError(this.id, name);
    }

    // Download all files
    const skillFiles: SkillFile[] = [];
    for (const file of files) {
      if (file.type === "file" && file.download_url) {
        const fileResponse = await this.fetchWithTimeout(file.download_url, { headers: this.getHeaders() }, 10000);
        if (fileResponse.ok) {
          const content = await fileResponse.text();
          // Remove the skill directory prefix from the path
          skillFiles.push({
            path: file.path.replace(`${skillDir}/`, ""),
            content,
          });
        }
      }
    }

    const manifest = await this.getManifest(source);
    const checksum = this.calculateChecksum(skillFiles);

    return { files: skillFiles, manifest, checksum };
  }

  async checkUpdate(installed: { source: string; version: string }): Promise<UpdateInfo | null> {
    try {
      const { parseSource } = await import("../source-parser.js");
      const source = parseSource(installed.source);
      let owner = source.params.owner;
      let repo = source.params.repo;
      let name = source.params.name || source.params.path;

      // Handle case where source is "skillsh:owner/repo/name" format (shorthand)
      if (!owner && !repo && name && name.includes('/')) {
        const parts = name.split('/');
        if (parts.length >= 3) {
          owner = parts[0];
          repo = parts[1];
          name = parts[2];
        }
      }

      if (!owner || !repo || !name) return null;

      const manifest = await this.getManifest({
        provider: 'skillsh',
        params: { owner, repo, name },
        raw: `skillsh:${owner}/${repo}/${name}`
      });

      if (manifest.version !== installed.version) {
        return {
          name: `${owner}/${repo}/${name}`,
          currentVersion: installed.version,
          latestVersion: manifest.version,
        };
      }
    } catch {
      // Ignore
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
      const url = `${this.config.baseUrl}/v1/health`;
      const response = await fetch(url, { headers: this.getHeaders() });
      return response.ok;
    } catch {
      return false;
    }
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "User-Agent": "Molly-Skill-Manager",
      "Accept": "application/json",
    };
    if (this.config.auth?.apiKey) {
      headers["Authorization"] = `Bearer ${this.config.auth.apiKey}`;
    } else if (this.config.auth?.token) {
      headers["Authorization"] = `token ${this.config.auth.token}`;
    }
    return headers;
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

    if (response.status === 404) {
      throw new ProviderError(this.id, `File not found: ${owner}/${repo}/${path}`);
    }

    if (!response.ok) {
      throw new ProviderError(this.id, `GitHub API error: ${response.status} ${response.statusText}`);
    }

    return await response.text();
  }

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
