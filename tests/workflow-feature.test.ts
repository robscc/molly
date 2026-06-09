import { describe, it, expect, vi } from "vitest";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkflowFeature } from "../src/features/workflow/server/workflow-feature.js";
import type { WorkflowStep } from "../src/features/workflow/protocol.js";
import type { FeatureContext } from "../src/server/features/types.js";

// Expose private internals for testing without a live LLM.
// (Plan parsing/validation is covered separately in plan-json.test.ts.)
class TestableWorkflow extends WorkflowFeature {
  setWorkflow(id: string, task: string) {
    // @ts-expect-error access private state for test
    this.state = { workflowId: id, task, steps: [] };
  }
  // Simulate an active run with a ctx + fake query handle.
  fakeActivate(ctx: FeatureContext, query: { interrupt: () => Promise<void> }) {
    // @ts-expect-error private base members
    this.phase = "running";
    // @ts-expect-error
    this.ctx = ctx;
    // @ts-expect-error
    this.query = query;
  }
  setCtx(ctx: FeatureContext) {
    // @ts-expect-error private
    this.ctx = ctx;
  }
  setRunningStep(stepId: string) {
    // @ts-expect-error private
    this.state.steps = [{ id: stepId, title: stepId, status: "running" }];
  }
  setStepQuery(stepId: string, handle: { interrupt: () => Promise<void> }) {
    // @ts-expect-error private
    this.stepQueries.set(stepId, handle);
  }
  setTranscriptFile(stepId: string, file: string) {
    // @ts-expect-error private
    this.stepTranscriptFile.set(stepId, file);
  }
}

describe("WorkflowFeature", () => {
  it("respondToPlan returns false for a mismatched workflowId", () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    expect(wf.respondToPlan("other", "approve")).toBe(false);
  });

  it("stop() interrupts the query, emits a stopped done, and resets to idle", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    const interrupt = vi.fn().mockResolvedValue(undefined);
    const broadcast = vi.fn();
    const ctx: FeatureContext = { sessionId: "s1", conversationId: "c1", broadcast };
    wf.fakeActivate(ctx, { interrupt });

    await wf.stop();

    // interrupted the in-flight query
    expect(interrupt).toHaveBeenCalledOnce();
    // emitted a workflow_done with a "stopped" summary
    const doneMsg = broadcast.mock.calls
      .map((c) => c[0])
      .find((m) => m.type === "workflow_done");
    expect(doneMsg).toBeTruthy();
    expect(doneMsg.summary).toMatch(/停止/);
    // returned to idle
    expect(wf.getPhase()).toBe("idle");
    expect(wf.isActive()).toBe(false);
  });
  it("stopStep interrupts the step's query and marks it killed", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    const broadcast = vi.fn();
    wf.setCtx({ sessionId: "s1", conversationId: "c1", broadcast });
    wf.setRunningStep("S1");
    const interrupt = vi.fn().mockResolvedValue(undefined);
    wf.setStepQuery("S1", { interrupt });

    await wf.stopStep("S1");

    expect(interrupt).toHaveBeenCalledOnce();
    const stepMsg = broadcast.mock.calls.map((c) => c[0]).find((m) => m.type === "workflow_step" && m.step.id === "S1");
    expect(stepMsg.step.status).toBe("killed");
  });

  it("stopStep is a no-op for a step that is not running", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    const broadcast = vi.fn();
    wf.setCtx({ sessionId: "s1", conversationId: "c1", broadcast });
    // step exists but is already completed
    // @ts-expect-error private
    wf.state.steps = [{ id: "S1", title: "S1", status: "completed" }];
    const interrupt = vi.fn().mockResolvedValue(undefined);
    wf.setStepQuery("S1", { interrupt });

    await wf.stopStep("S1");

    expect(interrupt).not.toHaveBeenCalled();
  });

  it("inspectStep reads the transcript file and broadcasts it", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    const broadcast = vi.fn();
    wf.setCtx({ sessionId: "s1", conversationId: "c1", broadcast });

    const file = join(tmpdir(), `wf-test-transcript-${Date.now()}.jsonl`);
    writeFileSync(
      file,
      [
        JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "step one" }] }, timestamp: 1000 }),
        JSON.stringify({ type: "user", message: { role: "user", content: "go" }, timestamp: 1001 }),
      ].join("\n"),
    );
    wf.setTranscriptFile("S1", file);

    await wf.inspectStep("S1");
    rmSync(file, { force: true });

    const t = broadcast.mock.calls.map((c) => c[0]).find((m) => m.type === "workflow_step_transcript");
    expect(t).toBeTruthy();
    expect(t.stepId).toBe("S1");
    expect(t.messages.length).toBeGreaterThanOrEqual(1);
    expect(t.messages.some((mm: { content: string }) => mm.content.includes("step one"))).toBe(true);
  });

  it("inspectStep with no transcript file broadcasts an empty transcript", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    const broadcast = vi.fn();
    wf.setCtx({ sessionId: "s1", conversationId: "c1", broadcast });
    await wf.inspectStep("S99");
    const t = broadcast.mock.calls.map((c) => c[0]).find((m) => m.type === "workflow_step_transcript");
    expect(t).toBeTruthy();
    expect(t.messages).toEqual([]);
  });

  it("pause interrupts, resets running steps to pending, and marks paused", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    const broadcast = vi.fn();
    const ctx: FeatureContext = { sessionId: "s1", conversationId: "c1", broadcast };
    const interrupt = vi.fn().mockResolvedValue(undefined);
    wf.fakeActivate(ctx, { interrupt });
    // Two running steps + one completed.
    // @ts-expect-error private state
    wf.state.steps = [
      { id: "S1", title: "a", status: "running", taskId: "t1", metrics: { totalTokens: 5, toolUses: 1, durationMs: 10 } },
      { id: "S2", title: "b", status: "running", taskId: "t2" },
      { id: "S3", title: "c", status: "completed" },
    ];

    await wf.pause();

    expect(interrupt).toHaveBeenCalledOnce();
    expect(wf.getPhase()).toBe("paused");
    // @ts-expect-error private state
    const steps = wf.state.steps;
    expect(steps.find((s: WorkflowStep) => s.id === "S1").status).toBe("pending");
    expect(steps.find((s: WorkflowStep) => s.id === "S1").metrics).toBeUndefined();
    expect(steps.find((s: WorkflowStep) => s.id === "S2").status).toBe("pending");
    // completed step untouched
    expect(steps.find((s: WorkflowStep) => s.id === "S3").status).toBe("completed");
  });

  it("pause is a no-op when not running", async () => {
    const wf = new TestableWorkflow();
    wf.setWorkflow("w1", "task");
    // phase is idle by default
    await wf.pause();
    expect(wf.getPhase()).toBe("idle");
  });
});
