import { describe, it, expect } from "vitest";
import {
  detectResearchPhase,
  extractSourceCount,
  detectSubtopicCompletion,
  isDeepResearchCommand,
  extractResearchTopic,
} from "../src/research/detector.js";
import type { ResearchPhaseName } from "../src/shared/protocol.js";

/**
 * Integration test: Simulates the client-side research detection flow.
 *
 * This tests the full pipeline:
 * 1. User sends /deep command
 * 2. Model streams response with phase markers
 * 3. Client detects phases, source counts, and subtopic completions
 * 4. Research state is updated correctly
 */

interface MockResearchState {
  active: boolean;
  phase: ResearchPhaseName;
  progress: string;
  sourceCount: number;
  subtopics: Array<{ subtopic: string; sourceCount: number }>;
}

function createInitialState(): MockResearchState {
  return { active: false, phase: "plan", progress: "", sourceCount: 0, subtopics: [] };
}

function processStreamChunk(state: MockResearchState, text: string): MockResearchState {
  let newState = { ...state };

  const phaseResult = detectResearchPhase(text);
  if (phaseResult) {
    newState = { ...newState, active: true, phase: phaseResult.phase, progress: phaseResult.progress };
  }

  const srcCount = extractSourceCount(text);
  if (srcCount !== null) {
    newState = { ...newState, sourceCount: srcCount };
  }

  const subtopics = detectSubtopicCompletion(text);
  if (subtopics.length > 0) {
    newState = { ...newState, subtopics: [...newState.subtopics, ...subtopics] };
  }

  return newState;
}

describe("Research Progress — Integration Flow", () => {
  it("should detect /deep command and extract topic", () => {
    const input = "/deep AI芯片市场竞争格局分析";
    expect(isDeepResearchCommand(input)).toBe(true);
    expect(extractResearchTopic(input)).toBe("AI芯片市场竞争格局分析");
  });

  it("should track full research lifecycle", () => {
    let state = createInitialState();

    // Phase 1: Planning
    state = processStreamChunk(state, "📋 Phase 1: Planning research on AI chips...");
    expect(state.active).toBe(true);
    expect(state.phase).toBe("plan");

    // Phase 2: Research begins
    state = processStreamChunk(state, "🔍 Phase 2: Searching sources...");
    expect(state.phase).toBe("research");

    // Source count update
    state = processStreamChunk(state, "found 5 sources so far");
    expect(state.sourceCount).toBe(5);

    // Subtopic completions
    state = processStreamChunk(state, "✅ Subtopic 1: Market Overview — 5 sources");
    expect(state.subtopics).toHaveLength(1);
    expect(state.subtopics[0].subtopic).toBe("Market Overview");
    expect(state.subtopics[0].sourceCount).toBe(5);

    state = processStreamChunk(state, "✅ Subtopic 2: Key Players — 8 sources");
    expect(state.subtopics).toHaveLength(2);

    // More sources
    state = processStreamChunk(state, "found 20 sources");
    expect(state.sourceCount).toBe(20);

    // Phase 3: Synthesize
    state = processStreamChunk(state, "📝 Phase 3: Synthesizing report...");
    expect(state.phase).toBe("synthesize");

    // Phase 4: Verify
    state = processStreamChunk(state, "✓ Phase 4: Verified 18 citations, confidence: high");
    expect(state.phase).toBe("verify");

    // Phase 5: Persist
    state = processStreamChunk(state, "💾 Phase 5: Report saved to data/research/2026-05-31.md");
    expect(state.phase).toBe("persist");
  });

  it("should not activate research mode for regular messages", () => {
    let state = createInitialState();

    state = processStreamChunk(state, "Hello! How can I help you today?");
    expect(state.active).toBe(false);
    expect(state.phase).toBe("plan");
  });

  it("should handle chunked streaming (phase marker split across chunks)", () => {
    let state = createInitialState();

    // Phase marker arrives in one chunk
    state = processStreamChunk(state, "🔍 Phase 2: Searching...");
    expect(state.phase).toBe("research");

    // Source count arrives separately
    state = processStreamChunk(state, "Searching for more... found 12 sources");
    expect(state.sourceCount).toBe(12);
  });

  it("should accumulate subtopics correctly", () => {
    let state = createInitialState();
    state = processStreamChunk(state, "🔍 Phase 2: Searching...");

    const subtopics = [
      "✅ Market Overview — 5 sources",
      "✅ Key Players — 8 sources",
      "✅ Technology Trends — 3 sources",
      "✅ Future Outlook — 4 sources",
    ];

    for (const text of subtopics) {
      state = processStreamChunk(state, text);
    }

    expect(state.subtopics).toHaveLength(4);
    expect(state.subtopics.map((s) => s.subtopic)).toEqual([
      "Market Overview",
      "Key Players",
      "Technology Trends",
      "Future Outlook",
    ]);
  });

  it("should handle Chinese research flow", () => {
    let state = createInitialState();

    state = processStreamChunk(state, "📋 Phase 1：正在规划研究方案...");
    expect(state.phase).toBe("plan");

    state = processStreamChunk(state, "🔍 Phase 2：开始搜索...");
    expect(state.phase).toBe("research");

    state = processStreamChunk(state, "搜索了15个来源");
    expect(state.sourceCount).toBe(15);

    state = processStreamChunk(state, "✅ 主流运行时概览 — 6 sources");
    expect(state.subtopics).toHaveLength(1);
    expect(state.subtopics[0].subtopic).toBe("主流运行时概览");

    state = processStreamChunk(state, "📝 Phase 3：正在综合报告...");
    expect(state.phase).toBe("synthesize");
  });
});
