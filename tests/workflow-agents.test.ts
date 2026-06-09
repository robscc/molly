import { describe, it, expect } from "vitest";
import { WORKFLOW_AGENTS } from "../src/features/workflow/server/agents.js";

describe("WORKFLOW_AGENTS", () => {
  it("defines research, implement, verify", () => {
    expect(Object.keys(WORKFLOW_AGENTS).sort()).toEqual([
      "implement",
      "research",
      "verify",
    ]);
  });

  it("research is read-only (no Edit/Write)", () => {
    const tools = WORKFLOW_AGENTS.research.tools ?? [];
    expect(tools).not.toContain("Edit");
    expect(tools).not.toContain("Write");
  });

  it("verify is read-only (no Edit/Write)", () => {
    const tools = WORKFLOW_AGENTS.verify.tools ?? [];
    expect(tools).not.toContain("Edit");
    expect(tools).not.toContain("Write");
  });

  it("implement can edit and write", () => {
    const tools = WORKFLOW_AGENTS.implement.tools ?? [];
    expect(tools).toContain("Edit");
    expect(tools).toContain("Write");
  });

  it("all agents inherit the main model and have prompts", () => {
    for (const def of Object.values(WORKFLOW_AGENTS)) {
      expect(def.model).toBe("inherit");
      expect(def.prompt.length).toBeGreaterThan(20);
      expect(def.description.length).toBeGreaterThan(10);
    }
  });
});
