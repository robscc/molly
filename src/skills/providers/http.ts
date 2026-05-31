import { createHash } from "node:crypto";
import type { SkillProvider, ProviderConfig } from "./types.js";
import type {
  ParsedSource,
  SkillManifest,
  SkillFile,
  DownloadedSkill,
} from "../types.js";
import { ProviderError } from "./types.js";

/**
 * Provider for direct HTTP/URL downloads.
 */
export class HttpProvider implements SkillProvider {
  readonly id = "http";
  readonly name = "HTTP/URL";

  private config: ProviderConfig = {};

  canHandle(source: ParsedSource): boolean {
    return source.provider === "http";
  }

  async getManifest(source: ParsedSource): Promise<SkillManifest> {
    const url = source.params.url;
    if (!url) {
      throw new ProviderError(this.id, "URL is required");
    }

    // Try to fetch skill.md from the same directory
    const skillMdUrl = this.resolveRelativeUrl(url, "skill.md");
    try {
      const response = await fetch(skillMdUrl, { headers: this.getHeaders() });
      if (response.ok) {
        const content = await response.text();
        const manifest = this.parseFrontmatter(content);
        if (manifest) {
          if (!manifest.name) {
            manifest.name = this.extractNameFromUrl(url);
          }
          return manifest;
        }
      }
    } catch {
      // Continue to fallback
    }

    // Fallback: return minimal manifest
    return {
      name: this.extractNameFromUrl(url),
      version: "1.0.0",
      description: `Downloaded from ${url}`,
    };
  }

  async download(source: ParsedSource, _version?: string): Promise<DownloadedSkill> {
    const url = source.params.url;
    if (!url) {
      throw new ProviderError(this.id, "URL is required");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 second timeout

    try {
      const response = await fetch(url, {
        headers: this.getHeaders(),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new ProviderError(this.id, `Download failed: ${response.status}`);
      }

      const buffer = await response.arrayBuffer();
      const files = await this.extractArchive(Buffer.from(buffer), url);
      const manifest = await this.getManifest(source);
      const checksum = this.calculateChecksum(files);

      return { files, manifest, checksum };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async configure(config: ProviderConfig): Promise<void> {
    this.config = { ...this.config, ...config };
  }

  async getConfig(): Promise<ProviderConfig> {
    return { ...this.config };
  }

  async verify(): Promise<boolean> {
    return true; // HTTP provider is always available
  }

  private getHeaders(): Record<string, string> {
    return {
      "User-Agent": "Molly-Skill-Manager",
    };
  }

  private resolveRelativeUrl(baseUrl: string, relativePath: string): string {
    const url = new URL(baseUrl);
    const pathParts = url.pathname.split("/");
    pathParts[pathParts.length - 1] = relativePath;
    url.pathname = pathParts.join("/");
    return url.toString();
  }

  private extractNameFromUrl(url: string): string {
    try {
      const pathname = new URL(url).pathname;
      const filename = pathname.split("/").pop() || "skill";
      return filename.replace(/\.(zip|tar\.gz|tgz)$/i, "");
    } catch {
      return "skill";
    }
  }

  private async extractArchive(buffer: Buffer, url: string): Promise<SkillFile[]> {
    // Check if it's a JSON file (for testing)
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
      // Not JSON, continue
    }

    // For zip/tar.gz, we'd need proper extraction libraries
    // For now, treat as a single file
    const filename = this.extractNameFromUrl(url);
    return [
      {
        path: filename,
        content: buffer,
      },
    ];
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
}
