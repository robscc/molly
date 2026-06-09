import { describe, it, expect } from "vitest";
import {
  recordWorkflow,
  getWorkflowHistory,
  getWorkflowStats,
} from "../src/features/workflow/server/history.js";

describe("workflow history", () => {
  it("records and retrieves history per session", () => {
    const sid = "hist-test-1";
    recordWorkflow(sid, { workflowId: "w1", task: "a", outcome: "completed", modifiedDuringApproval: false, stepCount: 2, totalTokens: 100, durationMs: 5000 });
    recordWorkflow(sid, { workflowId: "w2", task: "b", outcome: "failed", modifiedDuringApproval: true, stepCount: 3, totalTokens: 200, durationMs: 8000 });
    const h = getWorkflowHistory(sid);
    expect(h).toHaveLength(2);
    expect(h[0].workflowId).toBe("w1");
  });

  it("computes completion and redirect rates", () => {
    const sid = "hist-test-2";
    recordWorkflow(sid, { workflowId: "w1", task: "a", outcome: "completed", modifiedDuringApproval: false, stepCount: 2, totalTokens: 100, durationMs: 4000 });
    recordWorkflow(sid, { workflowId: "w2", task: "b", outcome: "completed", modifiedDuringApproval: true, stepCount: 4, totalTokens: 200, durationMs: 6000 });
    recordWorkflow(sid, { workflowId: "w3", task: "c", outcome: "stopped", modifiedDuringApproval: false, stepCount: 1, totalTokens: 50, durationMs: 2000 });
    const stats = getWorkflowStats(sid);
    expect(stats.total).toBe(3);
    expect(stats.completed).toBe(2);
    expect(stats.completionRate).toBeCloseTo(2 / 3);
    expect(stats.redirectRate).toBeCloseTo(1 / 3);
    expect(stats.avgSteps).toBeCloseTo((2 + 4 + 1) / 3);
    expect(stats.avgDurationMs).toBeCloseTo((4000 + 6000 + 2000) / 3);
  });

  it("returns zeroed stats for an unknown session", () => {
    const stats = getWorkflowStats("nonexistent-session");
    expect(stats.total).toBe(0);
    expect(stats.completionRate).toBe(0);
    expect(stats.redirectRate).toBe(0);
  });
});
