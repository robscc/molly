import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  generateConceptPage,
  generateIndexPage,
  extractConcepts,
  sanitizeFilename,
  WikiCompiler,
} from "../src/wiki/compiler.js";

let testDir: string;
let vaultDir: string;

function setup() {
  testDir = join(process.cwd(), `.test-wiki-compiler-${Date.now()}`);
  vaultDir = join(testDir, "vault");
  mkdirSync(vaultDir, { recursive: true });
}

function cleanup() {
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
}

function writeFile(relPath: string, content: string) {
  const fullPath = join(vaultDir, relPath);
  const dir = fullPath.substring(0, fullPath.lastIndexOf("/"));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
}

// ─── generateConceptPage ───

describe("generateConceptPage", () => {
  it("should generate valid markdown with frontmatter", () => {
    const page = generateConceptPage(
      "Self-Attention",
      "Self-attention is a mechanism where each position attends to all positions.",
      ["deep-learning", "attention"],
      "raw-paper.pdf",
      ["transformer", "multi-head-attention"],
    );

    expect(page).toContain("---");
    expect(page).toContain('title: "Self-Attention"');
    expect(page).toContain('"deep-learning"');
    expect(page).toContain('sources:');
    expect(page).toContain('"raw-paper.pdf"');
    expect(page).toContain("# Self-Attention");
    expect(page).toContain("[[transformer]]");
    expect(page).toContain("[[multi-head-attention]]");
  });

  it("should work without related concepts", () => {
    const page = generateConceptPage("Concept", "Summary", ["tag"], "source", []);
    expect(page).not.toContain("## Related");
    expect(page).toContain("# Concept");
  });
});

// ─── generateIndexPage ───

describe("generateIndexPage", () => {
  it("should group entries by directory", () => {
    const entries = [
      { title: "Alpha", relativePath: "Wiki/concepts/alpha.md", tags: ["test"] },
      { title: "Beta", relativePath: "Wiki/concepts/beta.md", tags: [] },
      { title: "ProjectX", relativePath: "Wiki/projects/projectx.md", tags: ["project"] },
    ];

    const index = generateIndexPage(entries);
    expect(index).toContain("## Wiki/concepts");
    expect(index).toContain("## Wiki/projects");
    expect(index).toContain("[[Wiki/concepts/alpha.md|Alpha]]");
    expect(index).toContain("[[Wiki/projects/projectx.md|ProjectX]]");
    expect(index).toContain("_Total: 3 pages_");
  });

  it("should show tags inline", () => {
    const entries = [
      { title: "Doc", relativePath: "Wiki/doc.md", tags: ["ai", "research"] },
    ];
    const index = generateIndexPage(entries);
    expect(index).toContain("_(ai, research)_");
  });
});

// ─── extractConcepts ───

describe("extractConcepts", () => {
  it("should extract bold text as concepts", () => {
    const text = "The **transformer** architecture uses **self-attention**.";
    const concepts = extractConcepts(text);
    expect(concepts.map((c) => c.term)).toContain("transformer");
    expect(concepts.map((c) => c.term)).toContain("self-attention");
  });

  it("should extract backtick text as concepts", () => {
    const text = "Use `docker compose` to start the `kubernetes` cluster.";
    const concepts = extractConcepts(text);
    expect(concepts.map((c) => c.term)).toContain("docker compose");
    expect(concepts.map((c) => c.term)).toContain("kubernetes");
  });

  it("should include surrounding context", () => {
    const text = "The **transformer** uses attention mechanisms for NLP tasks.";
    const concepts = extractConcepts(text);
    expect(concepts[0].context).toContain("attention");
  });

  it("should deduplicate by lowercase term", () => {
    const text = "The **Transformer** and **transformer** are the same.";
    const concepts = extractConcepts(text);
    const transformerCount = concepts.filter((c) => c.term.toLowerCase() === "transformer").length;
    expect(transformerCount).toBe(1);
  });

  it("should skip very short terms (1 char)", () => {
    const concepts = extractConcepts("Use **a** and **x** variables.");
    // Single-char bold text is excluded by regex {2,50}
    expect(concepts.filter((c) => c.term.length < 2)).toHaveLength(0);
  });
});

// ─── sanitizeFilename ───

describe("sanitizeFilename", () => {
  it("should lowercase and replace spaces with hyphens", () => {
    expect(sanitizeFilename("Hello World")).toBe("hello-world");
  });

  it("should remove invalid characters", () => {
    expect(sanitizeFilename('file<>:"/\\|?*name')).toBe("filename");
  });

  it("should collapse multiple hyphens", () => {
    expect(sanitizeFilename("a   b")).toBe("a-b");
  });

  it("should truncate to 80 chars", () => {
    const long = "a".repeat(100);
    expect(sanitizeFilename(long).length).toBeLessThanOrEqual(80);
  });

  it("should handle Chinese characters", () => {
    expect(sanitizeFilename("AI芯片分析")).toBe("ai芯片分析");
  });
});

// ─── WikiCompiler ───

describe("WikiCompiler", () => {
  beforeEach(setup);
  afterEach(cleanup);

  it("should compile a raw document into concept pages", async () => {
    writeFile("Molly/Raw/article.md", `# AI Chip Market

The **transformer** architecture has revolutionized AI chip design.
Modern chips use **self-attention** mechanisms with specialized hardware.
The **NVIDIA Blackwell** architecture leads the market.`);

    const compiler = new WikiCompiler(vaultDir);
    const result = await compiler.compile(join(vaultDir, "Molly/Raw/article.md"));

    expect(result.created.length).toBeGreaterThan(0);
    // Should create concept pages + summary page
    expect(result.created.some((p) => p.includes("transformer"))).toBe(true);
  });

  it("should throw for non-existent raw file", async () => {
    const compiler = new WikiCompiler(vaultDir);
    await expect(compiler.compile("/nonexistent.md")).rejects.toThrow("Raw file not found");
  });

  it("should create wiki directories if missing", async () => {
    writeFile("Molly/Raw/test.md", "Content with **concept** here.");

    const compiler = new WikiCompiler(vaultDir);
    await compiler.compile(join(vaultDir, "Molly/Raw/test.md"));

    expect(existsSync(join(vaultDir, "Molly/Wiki/concepts"))).toBe(true);
  });

  it("updateIndex should generate INDEX.md", async () => {
    writeFile("Molly/Wiki/concepts/transformer.md", `---
title: "Transformer"
tags: [deep-learning]
---
Content.`);

    writeFile("Molly/Wiki/projects/project-x.md", `---
title: "Project X"
tags: [project]
---
Content.`);

    const compiler = new WikiCompiler(vaultDir);
    await compiler.updateIndex();

    const indexPath = join(vaultDir, "Molly/Wiki/INDEX.md");
    expect(existsSync(indexPath)).toBe(true);

    const indexContent = readFileSync(indexPath, "utf-8");
    expect(indexContent).toContain("Wiki Index");
    expect(indexContent).toContain("Transformer");
    expect(indexContent).toContain("Project X");
  });

  it("linkEntries should insert wikilinks", async () => {
    writeFile("Molly/Wiki/concepts/transformer.md", `---
title: "Transformer"
tags: [architecture]
---
# Transformer

The transformer is a neural network architecture.`);

    writeFile("Molly/Wiki/concepts/attention.md", `---
title: "Attention"
tags: [mechanism]
---
# Attention

Attention is used in Transformer models for sequence processing.`);

    const compiler = new WikiCompiler(vaultDir);
    const links = await compiler.linkEntries();

    // attention.md mentions "Transformer" → should get a [[Transformer]] link
    const attentionContent = readFileSync(
      join(vaultDir, "Molly/Wiki/concepts/attention.md"),
      "utf-8",
    );
    expect(attentionContent).toContain("[[Transformer]]");
  });

  it("should not create duplicate links", async () => {
    writeFile("Molly/Wiki/a.md", `---
title: "Page A"
---
This mentions [[Page B]] already.`);

    writeFile("Molly/Wiki/b.md", `---
title: "Page B"
---
Content of page B.`);

    const compiler = new WikiCompiler(vaultDir);
    const links = await compiler.linkEntries();

    // Page A already has [[Page B]], so no new link should be added
    const aContent = readFileSync(join(vaultDir, "Molly/Wiki/a.md"), "utf-8");
    const linkCount = (aContent.match(/\[\[Page B\]\]/g) || []).length;
    expect(linkCount).toBe(1);
  });
});
