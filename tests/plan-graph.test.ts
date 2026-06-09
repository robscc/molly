import { describe, it, expect } from "vitest";
import { layerSteps } from "../src/features/workflow/server/plan-graph.js";
import type { WorkflowStep } from "../src/features/workflow/protocol.js";

function step(id: string, dependsOn?: string[]): WorkflowStep {
  return { id, title: id, status: "pending", dependsOn };
}

describe("layerSteps", () => {
  it("puts all independent steps in one parallel batch", () => {
    const batches = layerSteps([step("S1"), step("S2"), step("S3")]);
    expect(batches).toEqual([["S1", "S2", "S3"]]);
  });

  it("serializes a dependency chain", () => {
    const batches = layerSteps([
      step("S1"),
      step("S2", ["S1"]),
      step("S3", ["S2"]),
    ]);
    expect(batches).toEqual([["S1"], ["S2"], ["S3"]]);
  });

  it("layers a diamond dependency", () => {
    // S1 → (S2, S3) → S4
    const batches = layerSteps([
      step("S1"),
      step("S2", ["S1"]),
      step("S3", ["S1"]),
      step("S4", ["S2", "S3"]),
    ]);
    expect(batches).toEqual([["S1"], ["S2", "S3"], ["S4"]]);
  });

  it("preserves original order within a batch", () => {
    const batches = layerSteps([
      step("A"),
      step("B"),
      step("C", ["A"]),
      step("D"),
    ]);
    expect(batches[0]).toEqual(["A", "B", "D"]);
    expect(batches[1]).toEqual(["C"]);
  });

  it("detects a simple cycle", () => {
    expect(() =>
      layerSteps([step("S1", ["S2"]), step("S2", ["S1"])]),
    ).toThrow(/cycle/i);
  });

  it("detects a longer cycle", () => {
    expect(() =>
      layerSteps([
        step("S1", ["S3"]),
        step("S2", ["S1"]),
        step("S3", ["S2"]),
      ]),
    ).toThrow(/cycle/i);
  });

  it("throws on unknown dependency id", () => {
    expect(() => layerSteps([step("S1", ["S9"])])).toThrow(/unknown step/i);
  });

  it("throws on self-dependency", () => {
    expect(() => layerSteps([step("S1", ["S1"])])).toThrow(/itself/i);
  });

  it("handles empty input", () => {
    expect(layerSteps([])).toEqual([]);
  });
});
