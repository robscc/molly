/**
 * WikiBacklinks — builds and queries reverse link index.
 *
 * Backlinks answer: "which pages link TO this page?"
 * Built from the forward links (WikiEntry.links) in the index.
 */
import { readFile } from "node:fs/promises";
import type { WikiEntry, BacklinkEntry, BacklinkMap, LinkSuggestion } from "./types.js";

/**
 * Extract context around a [[wikilink]] in text.
 * Returns ~50 chars before and after the link target.
 */
function extractLinkContext(body: string, linkTarget: string): string {
  // Find the [[link]] in the body
  const regex = new RegExp(
    `\\[\\[(${linkTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?:#[^\\]|]*)?(?:\\|[^\\]]+)?\\]\\]`,
    "gi",
  );
  const match = regex.exec(body);
  if (!match) return "";

  const start = Math.max(0, match.index - 50);
  const end = Math.min(body.length, match.index + match[0].length + 50);
  let context = body.slice(start, end).trim();

  // Clean up newlines for display
  context = context.replace(/\n+/g, " ").replace(/\s+/g, " ");

  if (start > 0) context = "..." + context;
  if (end < body.length) context = context + "...";

  return context;
}

/**
 * Build a backlink map from all wiki entries.
 *
 * For each entry, iterates its forward links and creates
 * reverse entries in the map.
 */
export function buildBacklinkMap(entries: WikiEntry[]): BacklinkMap {
  const backlinks: BacklinkMap = new Map();

  // Build title → entry map for resolution
  const titleMap = new Map<string, WikiEntry>();
  for (const entry of entries) {
    titleMap.set(entry.title.toLowerCase(), entry);
    // Also map basename without extension
    const basename = entry.relativePath
      .split("/")
      .pop()
      ?.replace(/\.md$/, "")
      .toLowerCase();
    if (basename && !titleMap.has(basename)) {
      titleMap.set(basename, entry);
    }
  }

  for (const entry of entries) {
    for (const link of entry.links) {
      const linkLower = link.toLowerCase();

      // Resolve link to a known entry
      const target = titleMap.get(linkLower);
      const targetKey = target ? target.title.toLowerCase() : linkLower;

      const existing = backlinks.get(targetKey) || [];
      existing.push({
        fromTitle: entry.title,
        fromPath: entry.relativePath,
        context: "", // Context requires reading file — lazy loaded
      });
      backlinks.set(targetKey, existing);
    }
  }

  return backlinks;
}

/**
 * Build backlink map with context (reads file contents).
 * Slower but provides context snippets.
 */
export async function buildBacklinkMapWithContext(
  entries: WikiEntry[],
): Promise<BacklinkMap> {
  const backlinks: BacklinkMap = new Map();

  // Build title → entry map
  const titleMap = new Map<string, WikiEntry>();
  for (const entry of entries) {
    titleMap.set(entry.title.toLowerCase(), entry);
    const basename = entry.relativePath
      .split("/")
      .pop()
      ?.replace(/\.md$/, "")
      .toLowerCase();
    if (basename && !titleMap.has(basename)) {
      titleMap.set(basename, entry);
    }
  }

  // Read file contents for context extraction
  const bodyCache = new Map<string, string>();
  for (const entry of entries) {
    if (entry.links.length === 0) continue;
    try {
      const content = await readFile(entry.path, "utf-8");
      // Strip frontmatter
      const bodyMatch = content.match(/^---[\s\S]*?---\s*([\s\S]*)$/);
      bodyCache.set(entry.path, bodyMatch ? bodyMatch[1] : content);
    } catch {
      // Skip files that can't be read
    }
  }

  for (const entry of entries) {
    const body = bodyCache.get(entry.path);
    if (!body) continue;

    for (const link of entry.links) {
      const linkLower = link.toLowerCase();
      const target = titleMap.get(linkLower);
      const targetKey = target ? target.title.toLowerCase() : linkLower;

      const context = extractLinkContext(body, link);
      const existing = backlinks.get(targetKey) || [];
      existing.push({
        fromTitle: entry.title,
        fromPath: entry.relativePath,
        context,
      });
      backlinks.set(targetKey, existing);
    }
  }

  return backlinks;
}

/**
 * Find orphan pages — entries with no incoming links (backlinks).
 */
export function findOrphanPages(
  entries: WikiEntry[],
  backlinks: BacklinkMap,
): WikiEntry[] {
  return entries.filter((entry) => {
    const key = entry.title.toLowerCase();
    const bl = backlinks.get(key);
    return !bl || bl.length === 0;
  });
}

/**
 * Find link suggestions — titles that appear in body text
 * but aren't already linked with [[wikilinks]].
 */
export async function findLinkSuggestions(
  entries: WikiEntry[],
): Promise<LinkSuggestion[]> {
  const suggestions: LinkSuggestion[] = [];

  // Build title list (lowercase)
  const allTitles = entries.map((e) => ({
    title: e.title,
    lower: e.title.toLowerCase(),
    path: e.relativePath,
  }));

  for (const entry of entries) {
    try {
      const content = await readFile(entry.path, "utf-8");
      // Strip frontmatter
      const bodyMatch = content.match(/^---[\s\S]*?---\s*([\s\S]*)$/);
      const body = bodyMatch ? bodyMatch[1] : content;

      // Get already-linked titles (lowercase)
      const linkedLower = new Set(entry.links.map((l) => l.toLowerCase()));

      for (const target of allTitles) {
        // Skip self
        if (target.path === entry.relativePath) continue;
        // Skip already linked
        if (linkedLower.has(target.lower)) continue;

        // Check if title appears in body (case-insensitive, whole word)
        const escaped = target.lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(`(?<!\\[\\[)\\b${escaped}\\b(?!\\]\\])`, "i");
        const match = regex.exec(body);
        if (match) {
          const ctxStart = Math.max(0, match.index - 30);
          const ctxEnd = Math.min(body.length, match.index + match[0].length + 30);
          let context = body.slice(ctxStart, ctxEnd).replace(/\n+/g, " ").trim();
          if (ctxStart > 0) context = "..." + context;
          if (ctxEnd < body.length) context = context + "...";

          suggestions.push({
            fromTitle: entry.title,
            fromPath: entry.relativePath,
            toTitle: target.title,
            toPath: target.path,
            context,
          });
        }
      }
    } catch {
      // Skip unreadable files
    }
  }

  return suggestions;
}
