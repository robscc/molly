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

const CLAWHUB_API = "https://api.clawhub.ai";

/**
 * Provider for clawhub.ai skill marketplace.
 */
export class ClawhHubProvider implements SkillProvider {
  readonly id = "clawhub";
  readonly name = "clawhub.ai";

  private config: ProviderConfig = {
    baseUrl: CLAWHUB_API,
  };

  canHandle(source: ParsedSource): boolean {
    return source.provider === "clawhub";
  }

  async list(options?: ListOptions): Promise<SkillListItem[]> {
    const params = new URLSearchParams();
    if (options?.category) params.set("category", options.category);
    if (options?.tags?.length) params.set("tags", options.tags.join(","));
    if (options?.limit) params.set("limit", String(options.limit));
    if (options?.offset) params.set("offset", String(options.offset));

    const url = `${this.config.baseUrl}/skills?${params.toString()}`;
    const headers = this.getHeaders();

    const response = await fetch(url, { headers });

    if (response.status === 401) {
      throw new AuthenticationRequiredError(this.id);
    }

    if (!response.ok) {
      throw new ProviderError(this.id, `API error: ${response.status}`);
    }

    const data = await response.json();

    return (data.skills || []).map((s: any) => ({
      name: s.name,
      version: s.version,
      description: s.description,
      author: s.author,
      tags: s.tags || [],
      downloads: s.downloads,
      rating: s.rating,
      source: `clawhub:${s.name}`,
    }));
  }

  async search(options: SearchOptions): Promise<SkillListItem[]> {
    const params = new URLSearchParams({
      q: options.query,
    });
    if (options.limit) params.set("limit", String(options.limit));

    const url = `${this.config.baseUrl}/skills/search?${params.toString()}`;
    const headers = this.getHeaders();

    const response = await fetch(url, { headers });

    if (!response.ok) {
      throw new ProviderError(this.id, `Search failed: ${response.status}`);
    }

    const data = await response.json();

    return (data.results || []).map((s: any) => ({
      name: s.name,
      version: s.version,
      description: s.description,
      author: s.author,
      tags: s.tags || [],
      downloads: s.downloads,
      rating: s.rating,
      source: `clawhub:${s.name}`,
    }));
  }

  async getManifest(source: ParsedSource): Promise<SkillManifest> {
    const owner = source.params.owner;
    const name = source.params.name;
    if (!owner || !name) {
      throw new ProviderError(this.id, "Skill owner and name are required");
    }

    const url = `${this.config.baseUrl}/skills/${owner}/${name}/manifest`;
    const headers = this.getHeaders();

    const response = await fetch(url, { headers });

    if (response.status === 404) {
      throw new SkillNotFoundError(this.id, `${owner}/${name}`);
    }

    if (response.status === 401) {
      throw new AuthenticationRequiredError(this.id);
    }

    if (!response.ok) {
      throw new ProviderError(this.id, `Failed to get manifest: ${response.status}`);
    }

    return await response.json();
  }

  async download(source: ParsedSource, version?: string): Promise<DownloadedSkill> {
    const owner = source.params.owner;
    const name = source.params.name;
    if (!owner || !name) {
      throw new ProviderError(this.id, "Skill owner and name are required");
    }

    const params = new URLSearchParams();
    if (version) params.set("version", version);

    const url = `${this.config.baseUrl}/skills/${owner}/${name}/download?${params.toString()}`;
    const headers = this.getHeaders();

    const response = await fetch(url, { headers });

    if (response.status === 404) {
      throw new SkillNotFoundError(this.id, `${owner}/${name}`);
    }

    if (!response.ok) {
      throw new ProviderError(this.id, `Download failed: ${response.status}`);
    }

    // Response should be a tarball
    const buffer = await response.arrayBuffer();
    const files = await this.extractTarball(Buffer.from(buffer));

    // Get manifest
    const manifest = await this.getManifest(source);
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
      let owner = source.params.owner;
      let name = source.params.name || source.params.path;

      // Handle case where source is "clawhub:owner/name" format
      if (!owner && name && name.includes('/')) {
        const parts = name.split('/');
        owner = parts[0];
        name = parts[1];
      }

      if (!owner || !name) return null;

      const url = `${this.config.baseUrl}/skills/${owner}/${name}/versions`;
      const headers = this.getHeaders();

      const response = await fetch(url, { headers });
      if (!response.ok) return null;

      const versions = await response.json();
      if (!Array.isArray(versions) || versions.length === 0) return null;

      const latest = versions[0];
      if (latest.version !== installed.version) {
        return {
          name: `${owner}/${name}`,
          currentVersion: installed.version,
          latestVersion: latest.version,
          changelog: latest.changelog,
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
      const url = `${this.config.baseUrl}/health`;
      const headers = this.getHeaders();
      const response = await fetch(url, { headers });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Get request headers.
   */
  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "User-Agent": "Molly-Skill-Manager",
    };

    if (this.config.auth?.apiKey) {
      headers["Authorization"] = `Bearer ${this.config.auth.apiKey}`;
    }

    return headers;
  }

  /**
   * Extract tarball (simplified - assumes gzip + tar format).
   */
  private async extractTarball(buffer: Buffer): Promise<SkillFile[]> {
    // For now, assume the API returns a JSON response with files
    // In production, this would properly extract a .tar.gz file
    try {
      const text = buffer.toString("utf-8");
      const data = JSON.parse(text);

      if (data.files && Array.isArray(data.files)) {
        return data.files.map((f: any) => ({
          path: f.path,
          content: f.content,
        }));
      }
    } catch {
      // Not JSON, would need proper tarball extraction
    }

    // Fallback: return empty
    return [];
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
