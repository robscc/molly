/**
 * WikiIndexer — scans an Obsidian vault and builds an in-memory index
 * of all wiki entries with their metadata, permissions, and links.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { createHash } from "node:crypto";
import type { WikiEntry, WikiIndexData, PermissionConfig, PermissionLevel, BacklinkMap, BacklinkEntry } from "./types.js";
import { buildBacklinkMap } from "./backlinks.js";

/** Directories to skip when scanning */
const SKIP_DIRS = new Set([
  ".obsidian",
  ".trash",
  "node_modules",
  ".git",
  ".molly",
  ".vscode",
]);

/** File extensions to index */
const INDEX_EXTENSIONS = new Set([".md", ".markdown"]);

/**
 * Parse YAML frontmatter from markdown content.
 * Returns the frontmatter object and the remaining body.
 *
 * Supports: scalar values, inline arrays, block arrays, nested objects (1 level).
 */
export function parseFrontmatter(content: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { frontmatter: {}, body: content };
  }

  const yamlStr = match[1];
  const body = content.slice(match[0].length).trim();
  const frontmatter: Record<string, unknown> = {};

  const lines = yamlStr.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) { i++; continue; }

    const indent = line.search(/\S/);

    // Only process top-level keys (indent 0)
    if (indent > 0) { i++; continue; }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) { i++; continue; }

    const key = trimmed.slice(0, colonIdx).trim();
    let val = trimmed.slice(colonIdx + 1).trim();

    // Inline array: [a, b, c]
    if (val.startsWith("[") && val.endsWith("]")) {
      frontmatter[key] = val
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      i++;
      continue;
    }

    // Non-empty scalar value
    if (val !== "") {
      frontmatter[key] = parseScalar(val);
      i++;
      continue;
    }

    // Empty value — collect indented children
    i++;
    const childLines: string[] = [];
    while (i < lines.length) {
      const nextLine = lines[i];
      const nextTrimmed = nextLine.trim();
      if (nextTrimmed === "" || nextTrimmed.startsWith("#")) { i++; continue; }
      const nextIndent = nextLine.search(/\S/);
      if (nextIndent <= 0) break; // Back to top-level
      childLines.push(nextLine);
      i++;
    }

    if (childLines.length === 0) {
      frontmatter[key] = "";
      continue;
    }

    // Determine if children are array items (- x) or object keys (key: val)
    const firstChild = childLines[0].trim();
    if (firstChild.startsWith("- ")) {
      // Block array
      const arr: string[] = [];
      for (const cl of childLines) {
        const ct = cl.trim();
        if (ct.startsWith("- ")) {
          arr.push(ct.slice(2).trim().replace(/^["']|["']$/g, ""));
        }
      }
      frontmatter[key] = arr;
    } else {
      // Nested object (1 level deep)
      const obj: Record<string, unknown> = {};
      let objKey = "";
      let objArr: string[] | null = null;

      for (const cl of childLines) {
        const ct = cl.trim();
        const ci = cl.search(/\S/);

        // Deep nested array items (indent >= 4)
        if (ci >= 4 && objKey && ct.startsWith("- ")) {
          if (!objArr) objArr = [];
          objArr.push(ct.slice(2).trim().replace(/^["']|["']$/g, ""));
          obj[objKey] = objArr;
          continue;
        }

        // Flush previous array
        if (objArr) { objArr = null; objKey = ""; }

        // Nested key: value
        const cci = ct.indexOf(":");
        if (cci > 0) {
          const ck = ct.slice(0, cci).trim();
          const cv = ct.slice(cci + 1).trim();

          if (cv === "" || cv === "[]") {
            // Start of nested array
            objKey = ck;
            objArr = [];
            obj[ck] = objArr;
          } else if (cv.startsWith("[") && cv.endsWith("]")) {
            obj[ck] = cv.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
          } else {
            obj[ck] = parseScalar(cv);
          }
        }
      }
      frontmatter[key] = obj;
    }
  }

  return { frontmatter, body };
}

/** Parse a scalar YAML value (string, number, boolean) */
function parseScalar(val: string): string | number | boolean {
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    return val.slice(1, -1);
  }
  if (val === "true") return true;
  if (val === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(val)) return Number(val);
  return val;
}

/**
 * Extract [[wikilinks]] from markdown body.
 */
export function extractWikilinks(body: string): string[] {
  const links: string[] = [];
  const regex = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g;
  let match;
  while ((match = regex.exec(body)) !== null) {
    const link = match[1].trim();
    if (link && !links.includes(link)) {
      links.push(link);
    }
  }
  return links;
}

/**
 * Extract the first meaningful paragraph as summary.
 * Skips headings, empty lines, blockquotes, code blocks, and tables.
 */
export function extractSummary(body: string, maxLen: number = 200): string {
  const lines = body.split("\n");
  let inCodeBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();

    // Track code block state
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    if (!trimmed) continue;
    if (trimmed.startsWith("#")) continue;
    if (trimmed.startsWith(">")) continue;
    if (trimmed.startsWith("---")) continue;
    if (trimmed.startsWith("|")) continue;

    // Found a paragraph line
    const text = trimmed.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1");
    return text.length > maxLen ? text.slice(0, maxLen) + "..." : text;
  }
  return "";
}

/**
 * Compute SHA-256 checksum of content.
 */
function checksum(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/**
 * Parse permission config from frontmatter.
 */
function parsePermission(fm: Record<string, unknown>): PermissionConfig {
  const perm = fm.permission as Record<string, unknown> | undefined;

  if (!perm || typeof perm !== "object") {
    // Check for simple "permission: public" string
    if (typeof fm.permission === "string") {
      return { level: fm.permission as PermissionLevel };
    }
    return { level: "internal" }; // default
  }

  const level = (perm.level as PermissionLevel) || "internal";
  const readers = Array.isArray(perm.readers) ? perm.readers.map(String) : undefined;
  const writers = Array.isArray(perm.writers) ? perm.writers.map(String) : undefined;
  const owner = typeof perm.owner === "string" ? perm.owner : undefined;

  return { level, readers, writers, owner };
}

/**
 * Parse a single markdown file into a WikiEntry.
 */
export async function parseFile(
  filePath: string,
  vaultPath: string,
): Promise<WikiEntry | null> {
  try {
    const content = await readFile(filePath, "utf-8");
    const { frontmatter, body } = parseFrontmatter(content);
    const fileStat = await stat(filePath);

    const title =
      (frontmatter.title as string) ||
      body.match(/^#\s+(.+)$/m)?.[1] ||
      filePath.split("/").pop()?.replace(/\.md$/, "") ||
      "Untitled";

    const summary =
      (frontmatter.abstract as string) ||
      (frontmatter.summary as string) ||
      extractSummary(body);

    const tags = Array.isArray(frontmatter.tags)
      ? frontmatter.tags.map(String)
      : typeof frontmatter.tags === "string"
        ? frontmatter.tags.split(",").map((s: string) => s.trim())
        : [];

    return {
      path: filePath,
      relativePath: relative(vaultPath, filePath),
      title,
      summary,
      tags,
      permission: parsePermission(frontmatter),
      links: extractWikilinks(body),
      modified: fileStat.mtimeMs,
      checksum: checksum(content),
      type: frontmatter.type as string | undefined,
      confidence: frontmatter.confidence as "high" | "medium" | "low" | undefined,
      sources: Array.isArray(frontmatter.sources)
        ? frontmatter.sources.map(String)
        : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Recursively scan a directory for markdown files.
 */
async function scanDir(dir: string): Promise<string[]> {
  const files: string[] = [];

  if (!existsSync(dir)) return files;

  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith(".") && entry.name !== ".obsidian") continue;

    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      const subFiles = await scanDir(fullPath);
      files.push(...subFiles);
    } else if (entry.isFile() && INDEX_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      files.push(fullPath);
    }
  }

  return files;
}

/**
 * WikiIndexer — builds and maintains an index of all wiki entries.
 */
export class WikiIndexer {
  private entries: WikiEntry[] = [];
  private backlinks: BacklinkMap = new Map();
  private lastFullScan = 0;

  /** Get all indexed entries */
  getEntries(): WikiEntry[] {
    return [...this.entries];
  }

  /** Get index metadata */
  getIndexData(vaultPath: string): WikiIndexData {
    return {
      vaultPath,
      lastFullScan: this.lastFullScan,
      entries: this.entries,
    };
  }

  /**
   * Full scan: index all markdown files in the vault.
   */
  async scan(vaultPath: string): Promise<WikiEntry[]> {
    const files = await scanDir(vaultPath);
    const results: WikiEntry[] = [];

    for (const file of files) {
      const entry = await parseFile(file, vaultPath);
      if (entry) {
        results.push(entry);
      }
    }

    this.entries = results;
    this.backlinks = buildBacklinkMap(results);
    this.lastFullScan = Date.now();
    return results;
  }

  /**
   * Incremental scan: only re-parse files whose checksum has changed.
   */
  async incrementalScan(vaultPath: string): Promise<{
    added: WikiEntry[];
    updated: WikiEntry[];
    removed: string[];
  }> {
    const files = await scanDir(vaultPath);
    const existingMap = new Map(this.entries.map((e) => [e.path, e]));
    const newPaths = new Set(files);

    const added: WikiEntry[] = [];
    const updated: WikiEntry[] = [];
    const removed: string[] = [];

    // Find removed files
    for (const existing of this.entries) {
      if (!newPaths.has(existing.path)) {
        removed.push(existing.path);
      }
    }

    // Process current files
    for (const file of files) {
      const existing = existingMap.get(file);
      if (existing) {
        // Check if file changed via mtime first (fast)
        const fileStat = await stat(file);
        if (fileStat.mtimeMs === existing.modified) {
          continue; // Unchanged
        }
        // Re-parse and check checksum
        const entry = await parseFile(file, vaultPath);
        if (entry && entry.checksum !== existing.checksum) {
          updated.push(entry);
        }
      } else {
        // New file
        const entry = await parseFile(file, vaultPath);
        if (entry) {
          added.push(entry);
        }
      }
    }

    // Apply changes
    const remainingEntries = this.entries.filter((e) => !removed.includes(e.path));
    const updatedPaths = new Set(updated.map((e) => e.path));
    const finalEntries = remainingEntries.filter((e) => !updatedPaths.has(e.path));
    finalEntries.push(...updated, ...added);

    this.entries = finalEntries;
    this.backlinks = buildBacklinkMap(finalEntries);
    this.lastFullScan = Date.now();

    return { added, updated, removed };
  }

  /**
   * Get all unique tags across the index.
   */
  getAllTags(): string[] {
    const tags = new Set<string>();
    for (const entry of this.entries) {
      for (const tag of entry.tags) {
        tags.add(tag);
      }
    }
    return [...tags].sort();
  }

  /**
   * Find entries by tag.
   */
  findByTag(tag: string): WikiEntry[] {
    return this.entries.filter((e) => e.tags.includes(tag));
  }

  /**
   * Find an entry by title (case-insensitive).
   */
  findByTitle(title: string): WikiEntry | undefined {
    const lower = title.toLowerCase();
    return this.entries.find((e) => e.title.toLowerCase() === lower);
  }

  /**
   * Get backlinks for a given page title.
   */
  getBacklinks(title: string): BacklinkEntry[] {
    return this.backlinks.get(title.toLowerCase()) || [];
  }

  /**
   * Get the entire backlink map.
   */
  getBacklinkMap(): BacklinkMap {
    return this.backlinks;
  }

  /**
   * Get orphan pages (no incoming links).
   */
  getOrphanPages(): WikiEntry[] {
    return this.entries.filter((entry) => {
      const key = entry.title.toLowerCase();
      const bl = this.backlinks.get(key);
      return !bl || bl.length === 0;
    });
  }
}
