import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { WikiIndexer } from "../src/wiki/indexer.js";
import { WikiRetriever, tokenizeQuery, scoreEntry } from "../src/wiki/retriever.js";
import type { SessionIdentity, WikiEntry } from "../src/wiki/types.js";

let testDir: string;
let vaultDir: string;

function setup() {
  testDir = join(process.cwd(), `.test-wiki-retriever-${Date.now()}`);
  vaultDir = join(testDir, "vault");
  mkdirSync(vaultDir, { recursive: true });
}

function cleanup() {
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
}

function note(relPath: string, content: string) {
  const fullPath = join(vaultDir, relPath);
  const dir = fullPath.substring(0, fullPath.lastIndexOf("/"));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
}

// ─── tokenizeQuery ───

describe("tokenizeQuery", () => {
  it("should split on spaces and lowercase", () => {
    expect(tokenizeQuery("Transformer Architecture")).toEqual(["transformer", "architecture"]);
  });

  it("should handle Chinese characters with n-grams", () => {
    const tokens = tokenizeQuery("AI芯片市场分析");
    // Should generate unigrams, bigrams, and trigrams for Chinese
    expect(tokens).toContain("芯");
    expect(tokens).toContain("片");
    expect(tokens).toContain("芯片");
    expect(tokens).toContain("市");
    expect(tokens).toContain("场");
    expect(tokens).toContain("市场");
    expect(tokens).toContain("分析");
    expect(tokens.length).toBeGreaterThan(5);
  });

  it("should handle pure Chinese query", () => {
    const tokens = tokenizeQuery("总结一下大模型账单");
    // Should generate character n-grams
    expect(tokens).toContain("总");
    expect(tokens).toContain("结");
    expect(tokens).toContain("总结");
    expect(tokens).toContain("大");
    expect(tokens).toContain("模");
    expect(tokens).toContain("大模型");
    expect(tokens).toContain("账");
    expect(tokens).toContain("单");
    expect(tokens).toContain("账单");
  });

  it("should drop single-char tokens for non-Chinese", () => {
    expect(tokenizeQuery("a big model")).toEqual(["big", "model"]);
  });

  it("should handle special characters", () => {
    const tokens = tokenizeQuery("what is GPT-4?");
    expect(tokens).toContain("what");
    expect(tokens).toContain("gpt-4");
  });

  it("should handle mixed Chinese and English", () => {
    const tokens = tokenizeQuery("AI芯片 market analysis");
    // Chinese part should generate n-grams
    expect(tokens).toContain("芯片");
    // English part should be tokenized normally
    expect(tokens).toContain("market");
    expect(tokens).toContain("analysis");
  });
});

// ─── scoreEntry ───

describe("scoreEntry", () => {
  const now = Date.now();

  function entry(overrides: Partial<WikiEntry> = {}): WikiEntry {
    return {
      path: "/test.md",
      relativePath: "test.md",
      title: "Test",
      summary: "Test summary",
      tags: [],
      permission: { level: "public" },
      links: [],
      modified: now - 1000 * 60 * 60, // 1 hour ago
      checksum: "abc",
      ...overrides,
    };
  }

  it("should score tag match highest", () => {
    const e = entry({ tags: ["transformer", "deep-learning"] });
    const { score, matchedTerms } = scoreEntry(e, ["transformer"], now);
    expect(score).toBeGreaterThanOrEqual(0.4);
    expect(matchedTerms).toContain("tag:transformer");
  });

  it("should score title match", () => {
    const e = entry({ title: "Transformer Architecture" });
    const { score, matchedTerms } = scoreEntry(e, ["transformer"], now);
    expect(score).toBeGreaterThanOrEqual(0.3);
    expect(matchedTerms).toContain("title:transformer");
  });

  it("should score summary match", () => {
    const e = entry({ summary: "The transformer model uses self-attention." });
    const { score } = scoreEntry(e, ["transformer"], now);
    expect(score).toBeGreaterThanOrEqual(0.15);
  });

  it("should combine multiple signal scores", () => {
    const e = entry({
      title: "Transformer",
      tags: ["transformer"],
      summary: "The transformer architecture",
    });
    const { score } = scoreEntry(e, ["transformer"], now);
    expect(score).toBeGreaterThanOrEqual(0.85); // 0.4 + 0.3 + 0.15
  });

  it("should give time decay boost for recent docs", () => {
    const recentEntry = entry({ modified: now - 1000 * 60 * 60 }); // 1 hour ago
    const oldEntry = entry({ modified: now - 1000 * 60 * 60 * 24 * 30 }); // 30 days ago

    const { score: recentScore } = scoreEntry(recentEntry, ["test"], now);
    const { score: oldScore } = scoreEntry(oldEntry, ["test"], now);

    // Recent entry gets a boost, old one doesn't
    expect(recentScore).toBeGreaterThanOrEqual(oldScore);
  });

  it("should return 0 score for no matches", () => {
    const e = entry({ title: "Cooking", tags: ["food"], summary: "Recipes" });
    const { score } = scoreEntry(e, ["transformer"], now);
    expect(score).toBe(0);
  });
});

// ─── WikiRetriever ───

describe("WikiRetriever", () => {
  beforeEach(setup);
  afterEach(cleanup);

  const owner: SessionIdentity = { channel: "cli", roles: ["owner"] };
  const engineer: SessionIdentity = { channel: "dingtalk", userId: "zhangsan", roles: ["engineer"] };

  it("should retrieve relevant entries by tag", async () => {
    note("concepts/transformer.md", `---
title: "Transformer"
tags: [deep-learning, attention, NLP]
permission:
  level: public
---
Transformer uses self-attention mechanism.`);

    note("concepts/cnn.md", `---
title: "CNN"
tags: [deep-learning, vision]
permission:
  level: public
---
Convolutional neural networks for image processing.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    const results = retriever.retrieve("transformer attention", owner);
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].entry.title).toBe("Transformer");
  });

  it("should filter by permission", async () => {
    note("public.md", `---
title: "Public Doc"
tags: [general]
permission:
  level: public
---
Public content.`);

    note("secret.md", `---
title: "Secret Doc"
tags: [general]
permission:
  level: private
  owner: admin
---
Secret content.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    // Engineer should not see private doc
    const results = retriever.retrieve("general content", engineer);
    const titles = results.map((r) => r.entry.title);
    expect(titles).toContain("Public Doc");
    expect(titles).not.toContain("Secret Doc");

    // Owner should see both
    const ownerResults = retriever.retrieve("general content", owner);
    const ownerTitles = ownerResults.map((r) => r.entry.title);
    expect(ownerTitles).toContain("Public Doc");
    expect(ownerTitles).toContain("Secret Doc");
  });

  it("should respect minScore threshold", async () => {
    note("relevant.md", `---
title: "Transformer"
tags: [transformer]
permission:
  level: public
---
Transformer architecture.`);

    note("irrelevant.md", `---
title: "Cooking Recipes"
tags: [food]
permission:
  level: public
---
How to cook pasta.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    const results = retriever.retrieve("transformer", owner, { minScore: 0.3 });
    const titles = results.map((r) => r.entry.title);
    expect(titles).toContain("Transformer");
    expect(titles).not.toContain("Cooking Recipes");
  });

  it("should limit to topK results", async () => {
    for (let i = 0; i < 10; i++) {
      note(`doc-${i}.md`, `---
title: "Document ${i}"
tags: [test]
permission:
  level: public
---
Test document number ${i}.`);
    }

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    const results = retriever.retrieve("test document", owner, { topK: 3 });
    expect(results.length).toBeLessThanOrEqual(3);
  });

  it("should boost wikilink-connected documents", async () => {
    note("transformer.md", `---
title: "Transformer"
tags: [transformer, architecture]
permission:
  level: public
---
Transformer uses [[self-attention]].`);

    note("self-attention.md", `---
title: "Self-Attention"
tags: [attention]
permission:
  level: public
---
Self-attention mechanism explanation.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    // Search for "transformer" — self-attention should get a boost via wikilink
    const results = retriever.retrieve("transformer", owner, { minScore: 0.1 });
    const titles = results.map((r) => r.entry.title);
    // Transformer should be first
    expect(titles[0]).toBe("Transformer");
    // Self-attention should appear (boosted via wikilink)
    if (results.length > 1) {
      expect(titles).toContain("Self-Attention");
    }
  });

  it("should return empty for no matching tokens", async () => {
    note("doc.md", `---
title: "Test"
tags: [test]
permission:
  level: public
---
Content.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    const results = retriever.retrieve("a", owner); // "a" is too short
    expect(results).toEqual([]);
  });

  it("searchByTag should return exact tag matches", async () => {
    note("a.md", `---
title: "A"
tags: [research, AI]
permission:
  level: public
---
Content A.`);

    note("b.md", `---
title: "B"
tags: [cooking]
permission:
  level: public
---
Content B.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    const results = retriever.searchByTag("research", owner);
    expect(results.length).toBe(1);
    expect(results[0].entry.title).toBe("A");
  });

  it("searchByTitle should find title matches", async () => {
    note("a.md", `---
title: "Transformer Architecture"
permission:
  level: public
---
Content.`);

    note("b.md", `---
title: "Cooking Guide"
permission:
  level: public
---
Content.`);

    const indexer = new WikiIndexer();
    await indexer.scan(vaultDir);
    const retriever = new WikiRetriever(indexer);

    const results = retriever.searchByTitle("transformer", owner);
    expect(results.length).toBe(1);
    expect(results[0].entry.title).toBe("Transformer Architecture");
  });
});
