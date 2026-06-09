import { describe, it, expect, beforeEach } from "vitest";
import { workflowRegistry } from "../src/server/features/registry.js";

// listActive() backs the owner-level "all active workflows" dashboard view.
describe("WorkflowRegistry.listActive", () => {
  beforeEach(() => {
    // Clean any instances created by other tests/sessions.
    for (const s of ["sx1", "sx2", "sx3"]) workflowRegistry.remove(s);
  });

  it("returns [] when no workflows are active", () => {
    expect(workflowRegistry.listActive()).toEqual([]);
  });

  it("excludes idle (created-but-not-started) workflows", () => {
    // getOrCreate makes an instance but it's idle until start().
    workflowRegistry.getOrCreate("sx1");
    expect(workflowRegistry.listActive()).toEqual([]);
  });

  it("includes active workflows tagged with their sessionId", () => {
    const f = workflowRegistry.getOrCreate("sx2");
    // Force it active without a live LLM (mirror what begin() does).
    // @ts-expect-error private members for test
    f.phase = "running";
    // @ts-expect-error private state for test
    f.state = { workflowId: "wf-sx2", task: "analyze X", steps: [{ id: "S1", title: "t", status: "running" }] };

    const active = workflowRegistry.listActive();
    const mine = active.find((a) => a.sessionId === "sx2");
    expect(mine).toBeTruthy();
    expect(mine?.workflowId).toBe("wf-sx2");
    expect(mine?.task).toBe("analyze X");
    expect(mine?.phase).toBe("running");
    expect(mine?.steps).toHaveLength(1);

    workflowRegistry.remove("sx2");
  });

  it("lists multiple active workflows across sessions", () => {
    for (const [sid, wid] of [["sx2", "w2"], ["sx3", "w3"]] as const) {
      const f = workflowRegistry.getOrCreate(sid);
      // @ts-expect-error private
      f.phase = "running";
      // @ts-expect-error private
      f.state = { workflowId: wid, task: `task ${sid}`, steps: [] };
    }
    const active = workflowRegistry.listActive();
    const sids = active.map((a) => a.sessionId);
    expect(sids).toContain("sx2");
    expect(sids).toContain("sx3");
    workflowRegistry.remove("sx2");
    workflowRegistry.remove("sx3");
  });
});
