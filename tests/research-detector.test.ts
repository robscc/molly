import { describe, it, expect } from "vitest";
import {
  detectResearchPhase,
  extractSourceCount,
  detectSubtopicCompletion,
  isDeepResearchCommand,
  extractResearchTopic,
} from "../src/research/detector.js";

describe("detectResearchPhase", () => {
  it("should detect Phase 1 (plan)", () => {
    const result = detectResearchPhase("📋 Phase 1: Planning research on AI chips...");
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("plan");
    expect(result!.progress).toContain("Planning");
  });

  it("should detect Phase 2 (research)", () => {
    const result = detectResearchPhase("🔍 Phase 2: Searching sources...");
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("research");
  });

  it("should detect Phase 3 (synthesize)", () => {
    const result = detectResearchPhase("📝 Phase 3: Synthesizing report...");
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("synthesize");
  });

  it("should detect Phase 4 (verify)", () => {
    const result = detectResearchPhase("✓ Phase 4: Verified 18 citations");
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("verify");
    expect(result!.progress).toContain("Verified 18 citations");
  });

  it("should detect Phase 5 (persist)", () => {
    const result = detectResearchPhase("💾 Phase 5: Report saved to data/research/2026-05-31.md");
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("persist");
    expect(result!.progress).toContain("Report saved");
  });

  it("should return null for non-phase text", () => {
    expect(detectResearchPhase("Hello world")).toBeNull();
    expect(detectResearchPhase("## Market Overview")).toBeNull();
    expect(detectResearchPhase("The AI chip market is growing.")).toBeNull();
  });

  it("should handle Chinese phase markers", () => {
    const result = detectResearchPhase("📋 Phase 1：正在规划研究...");
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("plan");
  });

  it("should truncate long progress messages", () => {
    const longText = "📋 Phase 1: " + "A".repeat(200);
    const result = detectResearchPhase(longText);
    expect(result!.progress.length).toBeLessThanOrEqual(120);
  });

  it("should detect phase marker in multi-line text", () => {
    const text = "Some preamble text\n🔍 Phase 2: Searching...\nMore text after";
    const result = detectResearchPhase(text);
    expect(result).not.toBeNull();
    expect(result!.phase).toBe("research");
  });
});

describe("extractSourceCount", () => {
  it("should extract count from 'found N sources'", () => {
    expect(extractSourceCount("found 12 sources")).toBe(12);
    expect(extractSourceCount("found 1 source")).toBe(1);
  });

  it("should extract count from 'N sources so far'", () => {
    expect(extractSourceCount("15 sources so far")).toBe(15);
  });

  it("should extract count from Chinese text", () => {
    expect(extractSourceCount("搜索了20个来源")).toBe(20);
    expect(extractSourceCount("找到15条结果")).toBe(15);
  });

  it("should return null when no count found", () => {
    expect(extractSourceCount("searching for more info")).toBeNull();
    expect(extractSourceCount("no sources yet")).toBeNull();
  });
});

describe("detectSubtopicCompletion", () => {
  it("should detect subtopic with source count", () => {
    const results = detectSubtopicCompletion("✅ Subtopic 1: Market Overview — 5 sources");
    expect(results).toHaveLength(1);
    expect(results[0].subtopic).toBe("Market Overview");
    expect(results[0].sourceCount).toBe(5);
  });

  it("should detect multiple subtopics", () => {
    const text = "✅ Subtopic 1: AI Chips — 6 sources\n✅ Subtopic 2: Market Size — 4 sources";
    const results = detectSubtopicCompletion(text);
    expect(results).toHaveLength(2);
    expect(results[0].subtopic).toBe("AI Chips");
    expect(results[1].subtopic).toBe("Market Size");
  });

  it("should detect without 'Subtopic N' prefix", () => {
    const results = detectSubtopicCompletion("✅ Performance Benchmarks — 3 sources");
    expect(results).toHaveLength(1);
    expect(results[0].subtopic).toBe("Performance Benchmarks");
    expect(results[0].sourceCount).toBe(3);
  });

  it("should handle Chinese subtopics", () => {
    const results = detectSubtopicCompletion("✅ 主流运行时概览 — 6 sources");
    expect(results).toHaveLength(1);
    expect(results[0].subtopic).toBe("主流运行时概览");
  });

  it("should return empty array for no matches", () => {
    expect(detectSubtopicCompletion("just regular text")).toEqual([]);
  });
});

describe("isDeepResearchCommand", () => {
  it("should detect /deep command", () => {
    expect(isDeepResearchCommand("/deep AI chips")).toBe(true);
    expect(isDeepResearchCommand("  /deep topic  ")).toBe(true);
  });

  it("should reject non-deep commands", () => {
    expect(isDeepResearchCommand("/model qwen")).toBe(false);
    expect(isDeepResearchCommand("/sessions")).toBe(false);
    expect(isDeepResearchCommand("hello")).toBe(false);
    expect(isDeepResearchCommand("/deep")).toBe(false); // no space after
  });
});

describe("extractResearchTopic", () => {
  it("should extract topic from /deep command", () => {
    expect(extractResearchTopic("/deep AI芯片市场分析")).toBe("AI芯片市场分析");
    expect(extractResearchTopic("  /deep   Rust async runtime  ")).toBe("Rust async runtime");
  });

  it("should handle multi-word topics", () => {
    expect(extractResearchTopic("/deep 2026年新能源汽车市场趋势与竞争格局")).toBe("2026年新能源汽车市场趋势与竞争格局");
  });
});
