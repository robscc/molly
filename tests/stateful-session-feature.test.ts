import { describe, it, expect, vi } from "vitest";
import { StatefulSessionFeature } from "../src/server/session-feature/stateful-session-feature.js";
import type { FeatureContext } from "../src/server/features/types.js";

// Minimal concrete subclass for testing the base lifecycle.
class TestFeature extends StatefulSessionFeature<{ steps: number }> {
  constructor() {
    super({ steps: 0 });
  }
  async start(_input: string, ctx: FeatureContext): Promise<void> {
    this.begin(ctx);
  }
  async pause(): Promise<void> {
    this.phase = "paused";
  }
  async resume(): Promise<void> {
    this.phase = "running";
  }
  async stop(): Promise<void> {
    this.reset();
  }
  // expose for assertions
  finishRun(p: "done" | "failed") {
    this.finish(p);
  }
}

function makeCtx(): FeatureContext {
  return {
    sessionId: "s1",
    conversationId: "c1",
    broadcast: vi.fn(),
  };
}

describe("StatefulSessionFeature", () => {
  it("starts idle", () => {
    const f = new TestFeature();
    expect(f.getPhase()).toBe("idle");
    expect(f.isActive()).toBe(false);
  });

  it("transitions to running on start", async () => {
    const f = new TestFeature();
    await f.start("task", makeCtx());
    expect(f.getPhase()).toBe("running");
    expect(f.isActive()).toBe(true);
  });

  it("enforces single-instance: cannot start while active", async () => {
    const f = new TestFeature();
    await f.start("task", makeCtx());
    await expect(f.start("task2", makeCtx())).rejects.toThrow(/already active/);
  });

  it("can start again after stop returns to idle", async () => {
    const f = new TestFeature();
    await f.start("task", makeCtx());
    await f.stop();
    expect(f.getPhase()).toBe("idle");
    await expect(f.start("task2", makeCtx())).resolves.toBeUndefined();
    expect(f.getPhase()).toBe("running");
  });

  it("pause/resume toggles phase and stays active", async () => {
    const f = new TestFeature();
    await f.start("task", makeCtx());
    await f.pause();
    expect(f.getPhase()).toBe("paused");
    expect(f.isActive()).toBe(true);
    await f.resume();
    expect(f.getPhase()).toBe("running");
  });

  it("cannot start while paused (still active)", async () => {
    const f = new TestFeature();
    await f.start("task", makeCtx());
    await f.pause();
    await expect(f.start("task2", makeCtx())).rejects.toThrow(/already active/);
  });

  it("finish moves to terminal phase and is not active", async () => {
    const f = new TestFeature();
    await f.start("task", makeCtx());
    f.finishRun("done");
    expect(f.getPhase()).toBe("done");
    expect(f.isActive()).toBe(false);
  });
});
