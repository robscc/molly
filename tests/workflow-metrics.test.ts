import { describe, it, expect } from "vitest";
import {
  foldStepMetrics,
  type StepMetricsAcc,
} from "../src/features/workflow/server/workflow-feature.js";

const fresh = (): StepMetricsAcc => ({ totalTokens: 0, toolUses: 0 });

describe("foldStepMetrics", () => {
  it("adds input+output tokens from a success result", () => {
    const acc = fresh();
    foldStepMetrics(acc, {
      type: "result",
      subtype: "success",
      usage: { input_tokens: 1200, output_tokens: 340 },
    });
    expect(acc.totalTokens).toBe(1540);
  });

  it("counts tool_use blocks and records the latest tool name", () => {
    const acc = fresh();
    foldStepMetrics(acc, {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "working" },
          { type: "tool_use", name: "Read" },
          { type: "tool_use", name: "Write" },
        ],
      },
    });
    expect(acc.toolUses).toBe(2);
    expect(acc.lastToolName).toBe("Write");
  });

  it("accumulates across a realistic step message sequence (regression for '0 tok')", () => {
    const acc = fresh();
    const sequence = [
      { type: "assistant", message: { content: [{ type: "text", text: "let me search" }] } },
      { type: "assistant", message: { content: [{ type: "tool_use", name: "Grep" }] } },
      { type: "assistant", message: { content: [{ type: "text", text: "found it" }] } },
      { type: "result", subtype: "success", result: "done", usage: { input_tokens: 800, output_tokens: 200 } },
    ];
    for (const m of sequence) foldStepMetrics(acc, m);
    expect(acc.totalTokens).toBe(1000);
    expect(acc.toolUses).toBe(1);
    expect(acc.lastToolName).toBe("Grep");
  });

  it("ignores non-success results and missing usage", () => {
    const acc = fresh();
    foldStepMetrics(acc, { type: "result", subtype: "error_during_execution" });
    foldStepMetrics(acc, { type: "result", subtype: "success" }); // no usage field
    expect(acc.totalTokens).toBe(0);
  });

  it("tolerates string or absent assistant content without counting tools", () => {
    const acc = fresh();
    foldStepMetrics(acc, { type: "assistant", message: { content: "plain string" } });
    foldStepMetrics(acc, { type: "assistant", message: {} });
    expect(acc.toolUses).toBe(0);
    expect(acc.lastToolName).toBeUndefined();
  });
});
