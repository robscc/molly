import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../src/config.js";
import {
  sanitizeTopic,
  formatDate,
  generateFrontmatter,
  generateReferences,
  buildReportMarkdown,
  persistReport,
  type ResearchReport,
} from "../src/research/persist.js";

// ─── Test Fixtures ───

const sampleReport: ResearchReport = {
  topic: "AI芯片市场竞争格局",
  tags: ["research", "AI", "semiconductor"],
  content: "## 市场概览\n\nAI芯片市场正在快速增长。\n\n## 主要玩家\n\n### NVIDIA\n\nBlackwell架构引领市场。[1]\n\n### AMD\n\nMI300系列紧随其后。[2]",
  sources: [
    { title: "NVIDIA 2026 Roadmap", url: "https://example.com/nvidia", retrievedAt: "2026-05-31" },
    { title: "AMD AI Strategy", url: "https://example.com/amd", retrievedAt: "2026-05-31" },
  ],
  confidence: "high",
  abstract: "本报告分析了2026年AI芯片市场的竞争格局。",
  aliases: ["AI芯片", "GPU市场"],
};

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    anthropicApiKey: "test",
    dingtalkAppKey: "dk",
    dingtalkAppSecret: "ds",
    model: "qwen3.7-max[1M]",
    availableModels: ["qwen3.7-max[1M]"],
    maxTurns: 200,
    dataDir: join(process.cwd(), ".test-data"),
    ...overrides,
  };
}

// ─── Tests ───

describe("sanitizeTopic", () => {
  it("should replace spaces with underscores", () => {
    expect(sanitizeTopic("hello world")).toBe("hello_world");
  });

  it("should remove invalid filename characters", () => {
    expect(sanitizeTopic('file<>:"/\\|?*name')).toBe("filename");
  });

  it("should collapse multiple underscores", () => {
    expect(sanitizeTopic("a   b   c")).toBe("a_b_c");
  });

  it("should trim leading/trailing underscores", () => {
    expect(sanitizeTopic("  hello  ")).toBe("hello");
  });

  it("should truncate to 80 chars", () => {
    const long = "a".repeat(100);
    expect(sanitizeTopic(long).length).toBe(80);
  });

  it("should handle Chinese characters", () => {
    expect(sanitizeTopic("AI芯片市场分析")).toBe("AI芯片市场分析");
  });

  it("should handle mixed content", () => {
    expect(sanitizeTopic("Rust async runtime 对比分析")).toBe("Rust_async_runtime_对比分析");
  });

  it("should handle empty string", () => {
    expect(sanitizeTopic("")).toBe("");
  });
});

describe("formatDate", () => {
  it("should format as YYYY-MM-DD", () => {
    const date = new Date("2026-05-31T14:30:00Z");
    expect(formatDate(date)).toBe("2026-05-31");
  });

  it("should handle month/day padding", () => {
    const date = new Date("2026-01-05T00:00:00Z");
    expect(formatDate(date)).toBe("2026-01-05");
  });
});

describe("generateFrontmatter", () => {
  it("should produce valid YAML frontmatter", () => {
    const date = new Date("2026-05-31T14:30:00Z");
    const fm = generateFrontmatter(sampleReport, date);

    expect(fm).toContain("---");
    expect(fm).toContain('title: "AI芯片市场竞争格局"');
    expect(fm).toContain("date: 2026-05-31T14:30:00.000Z");
    expect(fm).toContain('tags: ["research", "AI", "semiconductor"]');
    expect(fm).toContain("sources: 2");
    expect(fm).toContain("confidence: high");
    expect(fm).toContain("status: completed");
    expect(fm).toContain('aliases: ["AI芯片", "GPU市场"]');
  });

  it("should omit aliases when not provided", () => {
    const report = { ...sampleReport, aliases: undefined };
    const date = new Date("2026-05-31T00:00:00Z");
    const fm = generateFrontmatter(report, date);

    expect(fm).not.toContain("aliases:");
  });

  it("should escape double quotes in topic", () => {
    const report = { ...sampleReport, topic: 'Topic with "quotes"' };
    const date = new Date("2026-05-31T00:00:00Z");
    const fm = generateFrontmatter(report, date);

    expect(fm).toContain('title: "Topic with \\"quotes\\""');
  });
});

describe("generateReferences", () => {
  it("should generate numbered reference list", () => {
    const refs = generateReferences(sampleReport.sources);

    expect(refs).toContain("## References");
    expect(refs).toContain("[1] [NVIDIA 2026 Roadmap](https://example.com/nvidia) — Retrieved 2026-05-31");
    expect(refs).toContain("[2] [AMD AI Strategy](https://example.com/amd) — Retrieved 2026-05-31");
  });

  it("should return empty string for no sources", () => {
    expect(generateReferences([])).toBe("");
  });
});

describe("buildReportMarkdown", () => {
  it("should assemble complete markdown document", () => {
    const date = new Date("2026-05-31T14:30:00Z");
    const md = buildReportMarkdown(sampleReport, date);

    // Should have frontmatter
    expect(md).toContain("---");
    expect(md).toContain("status: completed");

    // Should have title
    expect(md).toContain("# AI芯片市场竞争格局");

    // Should have abstract
    expect(md).toContain("> [!abstract] Abstract");
    expect(md).toContain("> 本报告分析了2026年AI芯片市场的竞争格局。");

    // Should have content
    expect(md).toContain("## 市场概览");
    expect(md).toContain("### NVIDIA");

    // Should have references
    expect(md).toContain("## References");
    expect(md).toContain("[1] [NVIDIA 2026 Roadmap]");
  });

  it("should work without abstract", () => {
    const report = { ...sampleReport, abstract: undefined };
    const date = new Date("2026-05-31T00:00:00Z");
    const md = buildReportMarkdown(report, date);

    expect(md).not.toContain("[!abstract]");
    expect(md).toContain("# AI芯片市场竞争格局");
  });
});

describe("persistReport", () => {
  const testDirs: string[] = [];

  afterEach(() => {
    for (const dir of testDirs) {
      if (existsSync(dir)) rmSync(dir, { recursive: true });
    }
    testDirs.length = 0;
  });

  it("should save to Obsidian vault when configured", async () => {
    const vaultDir = join(process.cwd(), ".test-vault");
    const researchDir = "Molly/Research";
    testDirs.push(vaultDir);

    const config = makeConfig({
      obsidian: {
        vaultPath: vaultDir,
        researchDir,
        memoryDir: "Molly/Memory",
        syncMemory: false,
      },
    });

    const date = new Date("2026-05-31T14:30:00Z");
    const result = await persistReport(sampleReport, config, date);

    expect(result.savedTo).toBe("obsidian");
    expect(result.filename).toBe("2026-05-31_AI芯片市场竞争格局.md");
    expect(result.filePath).toBe(join(vaultDir, researchDir, result.filename));
    expect(existsSync(result.filePath)).toBe(true);

    // Verify content
    const content = readFileSync(result.filePath, "utf-8");
    expect(content).toContain("---");
    expect(content).toContain("# AI芯片市场竞争格局");
    expect(content).toContain("## References");
  });

  it("should fallback to data/research/ when no Obsidian config", async () => {
    const dataDir = join(process.cwd(), ".test-data-research");
    testDirs.push(dataDir);

    const config = makeConfig({ dataDir });

    const date = new Date("2026-05-31T14:30:00Z");
    const result = await persistReport(sampleReport, config, date);

    expect(result.savedTo).toBe("data-dir");
    expect(result.filePath).toBe(join(dataDir, "research", result.filename));
    expect(existsSync(result.filePath)).toBe(true);
  });

  it("should create directories recursively", async () => {
    const vaultDir = join(process.cwd(), ".test-vault-nested");
    testDirs.push(vaultDir);

    const config = makeConfig({
      obsidian: {
        vaultPath: vaultDir,
        researchDir: "Deep/Nested/Research",
        memoryDir: "Molly/Memory",
        syncMemory: false,
      },
    });

    const date = new Date("2026-05-31T00:00:00Z");
    const result = await persistReport(sampleReport, config, date);

    expect(existsSync(result.filePath)).toBe(true);
    expect(result.savedTo).toBe("obsidian");
  });

  it("should generate correct filename format", async () => {
    const dataDir = join(process.cwd(), ".test-data-filename");
    testDirs.push(dataDir);

    const config = makeConfig({ dataDir });
    const date = new Date("2026-06-15T10:00:00Z");
    const result = await persistReport(sampleReport, config, date);

    expect(result.filename).toMatch(/^\d{4}-\d{2}-\d{2}_.+\.md$/);
  });

  it("should handle report with no sources", async () => {
    const dataDir = join(process.cwd(), ".test-data-nosrc");
    testDirs.push(dataDir);

    const config = makeConfig({ dataDir });
    const noSrcReport = { ...sampleReport, sources: [] };
    const date = new Date("2026-05-31T00:00:00Z");
    const result = await persistReport(noSrcReport, config, date);

    const content = readFileSync(result.filePath, "utf-8");
    expect(content).toContain("sources: 0");
    expect(content).not.toContain("## References");
  });

  it("should handle report with empty aliases", async () => {
    const dataDir = join(process.cwd(), ".test-data-noalias");
    testDirs.push(dataDir);

    const config = makeConfig({ dataDir });
    const noAliasReport = { ...sampleReport, aliases: undefined };
    const date = new Date("2026-05-31T00:00:00Z");
    const result = await persistReport(noAliasReport, config, date);

    const content = readFileSync(result.filePath, "utf-8");
    expect(content).not.toContain("aliases:");
  });

  it("should produce vault-ready markdown (valid Obsidian format)", async () => {
    const dataDir = join(process.cwd(), ".test-data-obsidian-fmt");
    testDirs.push(dataDir);

    const config = makeConfig({ dataDir });
    const date = new Date("2026-05-31T14:30:00Z");
    const result = await persistReport(sampleReport, config, date);

    const content = readFileSync(result.filePath, "utf-8");

    // Verify YAML frontmatter boundaries
    const fmStart = content.indexOf("---");
    const fmEnd = content.indexOf("---", fmStart + 3);
    expect(fmStart).toBe(0);
    expect(fmEnd).toBeGreaterThan(0);

    // Verify callout syntax
    expect(content).toContain("> [!abstract] Abstract");

    // Verify reference links are markdown links
    expect(content).toMatch(/\[1\] \[.+\]\(https?:\/\/.+\)/);
  });
});
