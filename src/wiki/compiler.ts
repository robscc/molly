/**
 * WikiCompiler — compiles raw documents into structured wiki pages.
 *
 * Operations:
 *   compile(rawPath)  — read a raw file, extract concepts, generate wiki pages
 *   updateIndex()     — regenerate INDEX.md from all wiki pages
 *   linkEntries()     — detect cross-references and insert [[wikilinks]]
 */
import { readFile, writeFile, readdir, stat } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { join, dirname, basename, extname, relative } from "node:path";
import { createHash } from "node:crypto";
import type { CompileResult } from "./types.js";
import { WikiIndexer } from "./indexer.js";
import { AssociationEngine } from "./association.js";
import { resolveSessionIdentity } from "./permission.js";

/**
 * Generate a wiki page template for a concept.
 */
export function generateConceptPage(
  title: string,
  summary: string,
  tags: string[],
  sourcePath: string,
  relatedConcepts: string[],
): string {
  const links = relatedConcepts.map((c) => `[[${c}]]`).join(", ");
  const tagStr = tags.map((t) => `"${t}"`).join(", ");
  const now = new Date().toISOString();

  return `---
title: "${title}"
date: ${now}
tags: [${tagStr}]
permission:
  level: internal
sources:
  - "${sourcePath}"
confidence: medium
---

# ${title}

${summary}

${relatedConcepts.length > 0 ? `## Related\n\n${links}\n` : ""}`;
}

/**
 * Generate or update the INDEX.md page.
 */
export function generateIndexPage(
  entries: Array<{ title: string; relativePath: string; tags: string[] }>,
): string {
  const now = new Date().toISOString();
  const byDir: Record<string, typeof entries> = {};

  for (const entry of entries) {
    const dir = dirname(entry.relativePath);
    if (!byDir[dir]) byDir[dir] = [];
    byDir[dir].push(entry);
  }

  let content = `---
title: "Wiki Index"
date: ${now}
tags: [index, meta]
permission:
  level: public
---

# Wiki Index

> Auto-generated index of all wiki pages. Last updated: ${now.split("T")[0]}

`;

  for (const [dir, pages] of Object.entries(byDir).sort()) {
    content += `## ${dir}\n\n`;
    for (const page of pages.sort((a, b) => a.title.localeCompare(b.title))) {
      const tags = page.tags.length > 0 ? ` _(${page.tags.join(", ")})_` : "";
      content += `- [[${page.relativePath}|${page.title}]]${tags}\n`;
    }
    content += "\n";
  }

  content += `---\n\n_Total: ${entries.length} pages_\n`;
  return content;
}

/**
 * Extract key concepts from raw text (simple keyword extraction).
 * In production, this would call the LLM for better extraction.
 */
export function extractConcepts(text: string): Array<{
  term: string;
  context: string;
}> {
  const concepts: Array<{ term: string; context: string }> = [];

  // Extract bold text (**term**) and backtick text (`term`) as concepts
  const boldRegex = /\*\*([^*]{2,50})\*\*/g;
  const codeRegex = /`([^`]{2,50})`/g;

  let match;
  while ((match = boldRegex.exec(text)) !== null) {
    const contextStart = Math.max(0, match.index - 50);
    const contextEnd = Math.min(text.length, match.index + match[0].length + 50);
    concepts.push({
      term: match[1].trim(),
      context: text.slice(contextStart, contextEnd).trim(),
    });
  }

  while ((match = codeRegex.exec(text)) !== null) {
    const contextStart = Math.max(0, match.index - 50);
    const contextEnd = Math.min(text.length, match.index + match[0].length + 50);
    concepts.push({
      term: match[1].trim(),
      context: text.slice(contextStart, contextEnd).trim(),
    });
  }

  // Deduplicate by term
  const seen = new Set<string>();
  return concepts.filter((c) => {
    const key = c.term.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Sanitize a string for use as a filename.
 */
export function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 80);
}

/**
 * WikiCompiler — compiles raw documents into wiki pages.
 */
export class WikiCompiler {
  constructor(
    private vaultPath: string,
    private wikiDir: string = "Molly/Wiki",
    private rawDir: string = "Molly/Raw",
  ) {}

  /**
   * Compile a raw document into wiki pages.
   *
   * Reads the raw file, extracts concepts, generates individual
   * concept pages, updates cross-links, and discovers associations
   * with existing wiki pages.
   */
  async compile(rawPath: string): Promise<CompileResult> {
    const created: string[] = [];
    const updated: string[] = [];
    const newLinks: Array<{ from: string; to: string }> = [];
    const discoveredAssociations: CompileResult["discoveredAssociations"] = [];

    // Read raw file
    if (!existsSync(rawPath)) {
      throw new Error(`Raw file not found: ${rawPath}`);
    }

    const content = await readFile(rawPath, "utf-8");
    const fileName = basename(rawPath, extname(rawPath));

    // Extract concepts
    const concepts = extractConcepts(content);

    // Get the first paragraph as summary
    const summary = content
      .split("\n\n")
      .find((p) => p.trim().length > 20 && !p.startsWith("#")) || content.slice(0, 200);

    // Ensure wiki directory exists
    const wikiPath = join(this.vaultPath, this.wikiDir);
    const conceptsDir = join(wikiPath, "concepts");
    if (!existsSync(conceptsDir)) {
      mkdirSync(conceptsDir, { recursive: true });
    }

    // Generate pages for each concept
    const conceptNames: string[] = [];
    for (const concept of concepts.slice(0, 10)) {
      const safeName = sanitizeFilename(concept.term);
      const pagePath = join(conceptsDir, `${safeName}.md`);
      const relPath = relative(this.vaultPath, pagePath);

      if (existsSync(pagePath)) {
        // Append source reference to existing page
        const existing = await readFile(pagePath, "utf-8");
        if (!existing.includes(fileName)) {
          const updatedContent = existing.replace(
            /sources:\n((?:\s+- .+\n)*)/,
            (match, sources) => `${match}  - "${fileName}"\n`,
          );
          await writeFile(pagePath, updatedContent, "utf-8");
          updated.push(relPath);
        }
      } else {
        // Create new concept page
        const relatedConcepts = concepts
          .filter((c) => c.term !== concept.term)
          .slice(0, 5)
          .map((c) => sanitizeFilename(c.term));

        const pageContent = generateConceptPage(
          concept.term,
          concept.context,
          ["auto-generated"],
          fileName,
          relatedConcepts,
        );

        await writeFile(pagePath, pageContent, "utf-8");
        created.push(relPath);
      }

      conceptNames.push(concept.term);
    }

    // Create a summary page for the raw document
    const summaryPath = join(wikiPath, `${sanitizeFilename(fileName)}.md`);
    if (!existsSync(summaryPath)) {
      const tagStr = concepts.slice(0, 5).map((c) => `"${sanitizeFilename(c.term)}"`).join(", ");
      const links = conceptNames.slice(0, 10).map((c) => `[[${sanitizeFilename(c)}]]`).join(", ");

      const summaryContent = `---
title: "${fileName}"
date: ${new Date().toISOString()}
tags: [${tagStr}]
permission:
  level: internal
sources:
  - "${fileName}"
confidence: medium
---

# ${fileName}

${summary}

## Key Concepts

${links}
`;
      await writeFile(summaryPath, summaryContent, "utf-8");
      created.push(relative(this.vaultPath, summaryPath));
    }

    // ─── Auto-discover associations with existing wiki ───
    // Only finds associations between new pages and UNRELATED existing pages.
    // Skips source-derived pairs (same raw document, parent-child, near-duplicates).
    try {
      const indexer = new WikiIndexer();
      await indexer.scan(this.vaultPath);
      const assocEngine = new AssociationEngine(indexer);
      const identity = resolveSessionIdentity("cli");
      assocEngine.buildGraph(identity);

      // Collect source names for the newly created pages (to filter out siblings)
      const newPageSources = new Set<string>();
      for (const relPath of created) {
        const entry = indexer.getEntries().find((e) => e.relativePath === relPath);
        if (entry?.sources) {
          for (const s of entry.sources) newPageSources.add(s.toLowerCase());
        }
      }

      // Check each newly created page against existing wiki
      for (const relPath of created) {
        const entry = indexer.getEntries().find(
          (e) => e.relativePath === relPath,
        );
        if (!entry) continue;

        const related = assocEngine.findRelated(entry.title, identity, { topK: 5 });
        for (const rel of related.related) {
          // Defensive filter: skip if related page shares same source
          // (association engine already filters this, but double-check here)
          const relEntry = indexer.findByTitle(rel.title);
          if (relEntry?.sources) {
            const sharesSource = relEntry.sources.some(
              (s) => newPageSources.has(s.toLowerCase()),
            );
            if (sharesSource) continue;
          }

          const autoApplied = rel.score >= 0.7;

          discoveredAssociations.push({
            page: relPath,
            relatedTo: rel.title,
            score: rel.score,
            type: rel.type,
            autoApplied,
          });

          // Auto-apply strong associations: insert [[wikilink]] into new page
          if (autoApplied) {
            const fullPath = join(this.vaultPath, relPath);
            if (existsSync(fullPath)) {
              const pageContent = await readFile(fullPath, "utf-8");
              if (!pageContent.includes(`[[${rel.title}]]`)) {
                // Add to Related section or append
                const relatedSection = pageContent.indexOf("## Related");
                if (relatedSection !== -1) {
                  const insertPoint = pageContent.indexOf("\n", relatedSection) + 1;
                  const updatedContent =
                    pageContent.slice(0, insertPoint) +
                    `[[${rel.title}]], ` +
                    pageContent.slice(insertPoint);
                  await writeFile(fullPath, updatedContent, "utf-8");
                } else {
                  const updatedContent =
                    pageContent + `\n## Related\n\n[[${rel.title}]]\n`;
                  await writeFile(fullPath, updatedContent, "utf-8");
                }
                newLinks.push({ from: relPath, to: rel.path });
              }
            }
          }
        }
      }
    } catch {
      // Association discovery is non-critical — don't fail compilation
    }

    return { created, updated, newLinks, discoveredAssociations };
  }

  /**
   * Regenerate INDEX.md from all wiki pages.
   */
  async updateIndex(): Promise<void> {
    const wikiPath = join(this.vaultPath, this.wikiDir);
    if (!existsSync(wikiPath)) return;

    const entries: Array<{ title: string; relativePath: string; tags: string[] }> = [];

    // Scan all markdown files in wiki directory
    const scanDir = async (dir: string) => {
      if (!existsSync(dir)) return;
      const items = await readdir(dir, { withFileTypes: true });
      for (const item of items) {
        const fullPath = join(dir, item.name);
        if (item.isDirectory()) {
          await scanDir(fullPath);
        } else if (item.name.endsWith(".md") && item.name !== "INDEX.md") {
          const content = await readFile(fullPath, "utf-8");
          const titleMatch = content.match(/^title:\s*"?([^"\n]+)"?/m);
          const tagsMatch = content.match(/^tags:\s*\[([^\]]*)\]/m);

          entries.push({
            title: titleMatch?.[1] || item.name.replace(/\.md$/, ""),
            relativePath: relative(this.vaultPath, fullPath),
            tags: tagsMatch
              ? tagsMatch[1].split(",").map((t) => t.trim().replace(/^["']|["']$/g, "")).filter(Boolean)
              : [],
          });
        }
      }
    };

    await scanDir(wikiPath);

    // Generate and write INDEX.md
    const indexContent = generateIndexPage(entries);
    const indexPath = join(wikiPath, "INDEX.md");
    await writeFile(indexPath, indexContent, "utf-8");
  }

  /**
   * Scan wiki pages and insert cross-links where concepts are mentioned.
   */
  async linkEntries(): Promise<Array<{ from: string; to: string }>> {
    const wikiPath = join(this.vaultPath, this.wikiDir);
    if (!existsSync(wikiPath)) return [];

    // Collect all page titles
    const pages: Array<{ path: string; title: string }> = [];
    const scanDir = async (dir: string) => {
      if (!existsSync(dir)) return;
      const items = await readdir(dir, { withFileTypes: true });
      for (const item of items) {
        const fullPath = join(dir, item.name);
        if (item.isDirectory()) {
          await scanDir(fullPath);
        } else if (item.name.endsWith(".md") && item.name !== "INDEX.md") {
          const content = await readFile(fullPath, "utf-8");
          const titleMatch = content.match(/^title:\s*"?([^"\n]+)"?/m);
          if (titleMatch) {
            pages.push({ path: fullPath, title: titleMatch[1] });
          }
        }
      }
    };
    await scanDir(wikiPath);

    const newLinks: Array<{ from: string; to: string }> = [];
    const titleMap = new Map(pages.map((p) => [p.title.toLowerCase(), p]));

    // For each page, check if other page titles appear in the body
    for (const page of pages) {
      const content = await readFile(page.path, "utf-8");
      // Get body after frontmatter
      const bodyMatch = content.match(/^---[\s\S]*?---\s*([\s\S]*)$/);
      if (!bodyMatch) continue;
      const body = bodyMatch[1];

      for (const [titleLower, target] of titleMap) {
        if (target.path === page.path) continue; // Don't link to self

        const title = target.title;
        // Check if title appears in body but isn't already linked
        if (body.toLowerCase().includes(titleLower) && !body.includes(`[[${title}`)) {
          // Only link first occurrence
          const regex = new RegExp(`(?<!\\[\\[)\\b${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b(?!\\]\\])`, "i");
          if (regex.test(body)) {
            const newBody = body.replace(regex, `[[${title}]]`);
            const newContent = content.replace(body, newBody);
            await writeFile(page.path, newContent, "utf-8");
            newLinks.push({
              from: relative(this.vaultPath, page.path),
              to: relative(this.vaultPath, target.path),
            });
            break; // Only one link per page per pass
          }
        }
      }
    }

    return newLinks;
  }
}
