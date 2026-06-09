import { describe, it, expect } from "vitest";
import { extractJsonObject, validatePlanObject, parsePlanFromText } from "../src/features/workflow/server/plan-json.js";

describe("extractJsonObject", () => {
  it("parses a bare JSON object", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
  });

  it("strips ```json fences", () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it("extracts JSON embedded in prose", () => {
    const text = 'Sure! Here is the plan:\n{"title":"x","steps":[]}\nHope that helps.';
    expect(extractJsonObject(text)).toEqual({ title: "x", steps: [] });
  });

  it("returns null when no JSON is present", () => {
    expect(extractJsonObject("no json here")).toBeNull();
  });
});

describe("validatePlanObject", () => {
  const goodStep = (id: string, deps: string[] = []) => ({
    id,
    title: `step ${id}`,
    subagentType: "research",
    dependsOn: deps,
  });

  it("accepts a well-formed plan", () => {
    const r = validatePlanObject({ title: "T", steps: [goodStep("S1"), goodStep("S2", ["S1"])] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.title).toBe("T");
      expect(r.steps).toHaveLength(2);
      expect(r.steps[1].dependsOn).toEqual(["S1"]);
      expect(r.warnings).toHaveLength(0);
    }
  });

  it("rejects non-object root", () => {
    expect(validatePlanObject([]).ok).toBe(false);
    expect(validatePlanObject("x").ok).toBe(false);
    expect(validatePlanObject(null).ok).toBe(false);
  });

  it("rejects empty or missing steps", () => {
    expect(validatePlanObject({ steps: [] }).ok).toBe(false);
    expect(validatePlanObject({ title: "x" }).ok).toBe(false);
  });

  it("rejects invalid step ids", () => {
    const r = validatePlanObject({ steps: [{ id: "foo", title: "t", subagentType: "research" }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/invalid id/i);
  });

  it("rejects duplicate ids", () => {
    const r = validatePlanObject({ steps: [goodStep("S1"), goodStep("S1")] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/duplicate/i);
  });

  it("rejects a step with no title", () => {
    const r = validatePlanObject({ steps: [{ id: "S1", subagentType: "research" }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/title/i);
  });

  it("defaults an unknown subagentType to research (warning, not rejection)", () => {
    const r = validatePlanObject({ steps: [{ id: "S1", title: "t", subagentType: "wizardry" }] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.steps[0].subagentType).toBe("research");
      expect(r.warnings.join(" ")).toMatch(/subagentType/);
    }
  });

  it("drops unknown dependency ids (repair, not rejection)", () => {
    const r = validatePlanObject({ steps: [goodStep("S1", ["S9"])] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.steps[0].dependsOn).toBeUndefined(); // S9 dropped -> empty -> omitted
      expect(r.warnings.join(" ")).toMatch(/unknown dependencies/);
    }
  });

  it("strips a self-dependency", () => {
    const r = validatePlanObject({ steps: [goodStep("S1", ["S1"])] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.steps[0].dependsOn).toBeUndefined();
  });

  it("tolerates a missing dependsOn field", () => {
    const r = validatePlanObject({ steps: [{ id: "S1", title: "t", subagentType: "verify" }] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.steps[0].subagentType).toBe("verify");
  });
});

describe("parsePlanFromText (end-to-end extract + validate)", () => {
  it("handles a realistic fenced model response", () => {
    const text = 'Here is the plan:\n```json\n{"title":"Analyze","steps":[{"id":"S1","title":"gather","subagentType":"research","dependsOn":[]},{"id":"S2","title":"synthesize","subagentType":"research","dependsOn":["S1"]}]}\n```';
    const r = parsePlanFromText(text);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.steps).toHaveLength(2);
  });

  it("fails clearly when the model returns prose only", () => {
    const r = parsePlanFromText("I think we should start by researching the market.");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no parseable JSON/i);
  });
});
