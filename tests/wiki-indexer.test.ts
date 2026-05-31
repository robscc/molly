import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  parseFrontmatter,
  extractWikilinks,
  extractSummary,
  parseFile,
  WikiIndexer,
} from "../src/wiki/indexer.js";

// ─── Test helpers ───

let testDir: string;
let vaultDir: string;

function setupVault() {
  testDir = join(process.cwd(), `.test-wiki-indexer-${Date.now()}`);
  vaultDir = join(testDir, "vault");
  mkdirSync(vaultDir, { recursive: true });
}

function cleanup() {
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
}

function writeNote(relPath: string, content: string) {
  const fullPath = join(vaultDir, relPath);
  const dir = fullPath.substring(0, fullPath.lastIndexOf("/"));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
}

// ─── parseFrontmatter tests ───

describe("parseFrontmatter", () => {
  it("should parse simple key-value pairs", () => {
    const content = `---
title: "Hello World"
date: 2026-05-31
draft: true
---

# Hello World`;

    const { frontmatter, body } = parseFrontmatter(content);
    expect(frontmatter.title).toBe("Hello World");
    expect(frontmatter.draft).toBe(true);
    expect(body).toBe("# Hello World");
  });

  it("should parse inline arrays", () => {
    const content = `---
tags: [research, AI, deep-learning]
---
Body`;

    const { frontmatter } = parseFrontmatter(content);
    expect(frontmatter.tags).toEqual(["research", "AI", "deep-learning"]);
  });

  it("should parse permission object", () => {
    const content = `---
title: "Secret Doc"
permission:
  level: restricted
  readers:
    - "@team-lead"
    - "user:zhangsan"
  writers:
    - "@admin"
---
Body`;

    const { frontmatter } = parseFrontmatter(content);
    const perm = frontmatter.permission as Record<string, unknown>;
    expect(perm.level).toBe("restricted");
    expect(perm.readers).toEqual(["@team-lead", "user:zhangsan"]);
    expect(perm.writers).toEqual(["@admin"]);
  });

  it("should return empty frontmatter for no frontmatter", () => {
    const content = "# Just a heading\n\nSome text";
    const { frontmatter, body } = parseFrontmatter(content);
    expect(Object.keys(frontmatter)).toHaveLength(0);
    expect(body).toContain("# Just a heading");
  });

  it("should handle quoted strings", () => {
    const content = `---
title: 'Single quoted'
desc: "Double quoted"
---`;
    const { frontmatter } = parseFrontmatter(content);
    expect(frontmatter.title).toBe("Single quoted");
    expect(frontmatter.desc).toBe("Double quoted");
  });
});

// ─── extractWikilinks tests ───

describe("extractWikilinks", () => {
  it("should extract simple wikilinks", () => {
    const links = extractWikilinks("See [[transformer]] and [[kubernetes]]");
    expect(links).toEqual(["transformer", "kubernetes"]);
  });

  it("should extract wikilinks with display text", () => {
    const links = extractWikilinks("Check [[transformer|Transformer架构]]");
    expect(links).toEqual(["transformer"]);
  });

  it("should extract wikilinks with section headers", () => {
    const links = extractWikilinks("See [[notes#Section 1]]");
    expect(links).toEqual(["notes"]);
  });

  it("should deduplicate links", () => {
    const links = extractWikilinks("[[a]] and [[a]] and [[b]]");
    expect(links).toEqual(["a", "b"]);
  });

  it("should return empty for no links", () => {
    expect(extractWikilinks("No links here")).toEqual([]);
  });
});

// ─── extractSummary tests ───

describe("extractSummary", () => {
  it("should extract first paragraph", () => {
    const body = "# Title\n\nThis is the first paragraph.\n\nSecond paragraph.";
    expect(extractSummary(body)).toBe("This is the first paragraph.");
  });

  it("should skip headings and code blocks", () => {
    const body = "# H1\n## H2\n```\ncode\n```\n\nActual content here.";
    expect(extractSummary(body)).toBe("Actual content here.");
  });

  it("should strip wikilinks to plain text", () => {
    const body = "Uses [[transformer]] architecture for [[NLP]] tasks.";
    expect(extractSummary(body)).toBe("Uses transformer architecture for NLP tasks.");
  });

  it("should truncate long text", () => {
    const body = "A".repeat(300);
    const summary = extractSummary(body, 100);
    expect(summary.length).toBeLessThanOrEqual(103); // 100 + "..."
    expect(summary.endsWith("...")).toBe(true);
  });
});

// ─── parseFile tests ───

describe("parseFile", () => {
  beforeEach(setupVault);
  afterEach(cleanup);

  it("should parse a complete wiki entry", async () => {
    writeNote("concepts/transformer.md", `---
title: "Transformer"
tags: [deep-learning, architecture, attention]
permission:
  level: public
abstract: "Transformer是基于自注意力机制的神经网络架构"
confidence: high
---

# Transformer

Transformer uses [[self-attention]] mechanism.

See also [[multi-head-attention]].`);

    const entry = await parseFile(
      join(vaultDir, "concepts/transformer.md"),
      vaultDir,
    );

    expect(entry).not.toBeNull();
    expect(entry!.title).toBe("Transformer");
    expect(entry!.tags).toEqual(["deep-learning", "architecture", "attention"]);
    expect(entry!.permission.level).toBe("public");
    expect(entry!.summary).toBe("Transformer是基于自注意力机制的神经网络架构");
    expect(entry!.links).toEqual(["self-attention", "multi-head-attention"]);
    expect(entry!.relativePath).toBe("concepts/transformer.md");
    expect(entry!.confidence).toBe("high");
    expect(entry!.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it("should use filename as title when no title in frontmatter", async () => {
    writeNote("my-note.md", "# My Note\n\nContent here");
    const entry = await parseFile(join(vaultDir, "my-note.md"), vaultDir);
    expect(entry!.title).toBe("My Note");
  });

  it("should default permission to internal", async () => {
    writeNote("test.md", "---\ntitle: Test\n---\nBody");
    const entry = await parseFile(join(vaultDir, "test.md"), vaultDir);
    expect(entry!.permission.level).toBe("internal");
  });

  it("should return null for non-existent file", async () => {
    const entry = await parseFile(join(vaultDir, "nonexistent.md"), vaultDir);
    expect(entry).toBeNull();
  });
});

// ─── WikiIndexer tests ───

describe("WikiIndexer", () => {
  beforeEach(setupVault);
  afterEach(cleanup);

  it("should scan vault and index all markdown files", async () => {
    writeNote("concepts/transformer.md", `---
title: "Transformer"
tags: [deep-learning]
permission:
  level: public
---
Transformer architecture.`);

    writeNote("projects/model-compression.md", `---
title: "模型压缩"
tags: [optimization, deployment]
permission:
  level: internal
---
Compression techniques for [[transformer]] models.`);

    writeNote("daily/2026-05-31.md", "# Daily Note\n\nToday's thoughts.");

    const indexer = new WikiIndexer();
    const entries = await indexer.scan(vaultDir);

    expect(entries.length).toBe(3);

    const titles = entries.map((e) => e.title).sort();
    expect(titles).toEqual(["Daily Note", "Transformer", "模型压缩"]);
  });

  it("should skip .obsidian and hidden directories", async () => {
    writeNote(".obsidian/config.json", "{}");
    writeNote(".hidden/secret.md", "---\ntitle: Secret\n---");
    writeNote("real-note.md", "---\ntitle: Real\n---\nContent");

    const indexer = new WikiIndexer();
    const entries = await indexer.scan(vaultDir);

    expect(entries.length).toBe(1);
    expect(entries[0].title).toBe("Real");
  });

  it("should handle empty vault", async () => {
    const indexer = new WikiIndexer();
    const entries = await indexer.scan(vaultDir);
    expect(entries).toEqual([]);
  });

  it("should detect incremental changes", async () => {
    writeNote("note.md", "---\ntitle: Original\n---\nContent");

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);

    // Modify the file
    writeNote("note.md", "---\ntitle: Updated\n---\nNew content");

    // Need to update mtime
    const { utimesSync } = await import("node:fs");
    utimesSync(join(vaultDir, "note.md"), new Date(), new Date());

    const changes = await indexer.incrementalScan(vaultDir);
    expect(changes.updated.length).toBe(1);
    expect(changes.updated[0].title).toBe("Updated");
  });

  it("should detect removed files in incremental scan", async () => {
    writeNote("keep.md", "---\ntitle: Keep\n---\nContent");
    writeNote("remove.md", "---\ntitle: Remove\n---\nContent");

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    expect(indexer.getEntries().length).toBe(2);

    // Remove a file
    rmSync(join(vaultDir, "remove.md"));

    const changes = await indexer.incrementalScan(vaultDir);
    expect(changes.removed.length).toBe(1);
    expect(indexer.getEntries().length).toBe(1);
  });

  it("should find entries by tag", async () => {
    writeNote("a.md", "---\ntitle: A\ntags: [x, y]\n---");
    writeNote("b.md", "---\ntitle: B\ntags: [y, z]\n---");

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);

    const yEntries = indexer.findByTag("y");
    expect(yEntries.length).toBe(2);

    const zEntries = indexer.findByTag("z");
    expect(zEntries.length).toBe(1);
    expect(zEntries[0].title).toBe("B");
  });

  it("should get all unique tags", async () => {
    writeNote("a.md", "---\ntitle: A\ntags: [alpha, beta]\n---");
    writeNote("b.md", "---\ntitle: B\ntags: [beta, gamma]\n---");

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);

    expect(indexer.getAllTags()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("should find entry by title (case-insensitive)", async () => {
    writeNote("note.md", "---\ntitle: My Document\n---");

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);

    expect(indexer.findByTitle("my document")).toBeDefined();
    expect(indexer.findByTitle("MY DOCUMENT")).toBeDefined();
    expect(indexer.findByTitle("nonexistent")).toBeUndefined();
  });
});
