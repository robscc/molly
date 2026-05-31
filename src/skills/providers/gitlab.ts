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

const GITLAB_API = "https://gitlab.com/api/v4";
const DEFAULT_OWNER = "anthropics";
const DEFAULT_REPO = "skills";

/**
 * Provider for GitLab repository skills.
 */
export class GitLabProvider implements SkillProvider {
  readonly id = "gitlab";
  readonly name = "GitLab";

  private config: ProviderConfig = {
    baseUrl: GITLAB_API,
    defaultOwner: DEFAULT_OWNER,
    defaultRepo: DEFAULT_REPO,
  };

  canHandle(source: ParsedSource): boolean {
    return source.provider === "gitlab";
  }

  async list(options?: ListOptions): Promise<SkillListItem[]> {
    const { owner, repo, path } = this.getDefaultParams();
    const projectPath = encodeURIComponent(`${owner}/${repo}`);

    try {
      const indexPath = path ? `${path}/skills.json` : "skills.json";
      const url = `${this.config.baseUrl}/projects/${projectPath}/repository/files/${encodeURIComponent(indexPath)}/raw?ref=main`;
      const content = await this.fetchWithAuth(url);
      const index = JSON.parse(content);

      let skills: SkillListItem[] = (index.skills || []).map((s: any) => ({
        ...s,
        source: `gitlab:${owner}/${repo}/${s.path || s.name}`,
      }));

      if (options?.tags?.length) {
        skills = skills.filter((s: SkillListItem) =>
          s.tags?.some((t) => options.tags!.includes(t))
        );
      }

      const offset = options?.offset || 0;
      const limit = options?.limit || skills.length;
      return skills.slice(offset, offset + limit);
    } catch {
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
    const projectPath = encodeURIComponent(`${owner}/${repo}`);

    // Try multiple possible file names
    const possiblePaths = [
      path ? `${path}/SKILL.md` : "SKILL.md",
      path ? `${path}/skill.md` : "skill.md",
      path ? `${path}/manifest.json` : "manifest.json",
    ];

    let lastError: Error | null = null;

    for (const filePath of possiblePaths) {
      try {
        const url = `${this.config.baseUrl}/projects/${projectPath}/repository/files/${encodeURIComponent(filePath)}/raw?ref=${branch}`;
        const content = await this.fetchWithAuth(url);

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
    const projectPath = encodeURIComponent(`${owner}/${repo}`);

    const manifest = await this.getManifest(source);

    // List files in directory
    const url = `${this.config.baseUrl}/projects/${projectPath}/repository/tree?path=${encodeURIComponent(path || "")}&ref=${targetBranch}&recursive=true`;
    const treeContent = await this.fetchWithAuth(url);
    const tree = JSON.parse(treeContent);

    const files: SkillFile[] = [];
    for (const item of tree) {
      if (item.type === "blob") {
        const fileUrl = `${this.config.baseUrl}/projects/${projectPath}/repository/files/${encodeURIComponent(item.path)}/raw?ref=${targetBranch}`;
        const content = await this.fetchWithAuth(fileUrl);
        const relativePath = path ? item.path.replace(`${path}/`, "") : item.path;
        files.push({ path: relativePath, content });
      }
    }

    const checksum = this.calculateChecksum(files);
    return { files, manifest, checksum };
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
      const url = `${this.config.baseUrl}/user`;
      await this.fetchWithAuth(url);
      return true;
    } catch {
      return false;
    }
  }

  private extractParams(source: ParsedSource) {
    const params = source.params;
    return {
      owner: params.owner || this.config.defaultOwner || DEFAULT_OWNER,
      repo: params.repo || this.config.defaultRepo || DEFAULT_REPO,
      path: params.path || "",
      branch: params.branch || "main",
    };
  }

  private getDefaultParams() {
    return {
      owner: this.config.defaultOwner || DEFAULT_OWNER,
      repo: this.config.defaultRepo || DEFAULT_REPO,
      path: "",
    };
  }

  private async fetchWithAuth(url: string): Promise<string> {
    const headers: Record<string, string> = {
      "User-Agent": "Molly-Skill-Manager",
    };

    if (this.config.auth?.token) {
      headers["PRIVATE-TOKEN"] = this.config.auth.token;
    }

    const response = await fetch(url, { headers });

    if (response.status === 401) {
      throw new AuthenticationRequiredError(this.id);
    }

    if (response.status === 404) {
      throw new ProviderError(this.id, `Not found: ${url}`);
    }

    if (!response.ok) {
      throw new ProviderError(this.id, `GitLab API error: ${response.status}`);
    }

    return await response.text();
  }

  private parseFrontmatter(content: string): SkillManifest | null {
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    if (!match) return null;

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
