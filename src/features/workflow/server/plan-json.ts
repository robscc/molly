import type { WorkflowStep } from "../protocol.js";

/** Allowed subagent types; anything else is coerced to "research". */
const SUBAGENT_TYPES = new Set(["research", "implement", "verify"]);
const STEP_ID_RE = /^S\d+$/;

export type PlanParseResult =
  | { ok: true; title: string; steps: WorkflowStep[]; warnings: string[] }
  | { ok: false; error: string };

/**
 * Extract a JSON object from a model response that may wrap it in markdown
 * fences or surrounding prose. Returns the parsed value or null.
 *
 * Strategy: prefer a ```json fenced block; otherwise take the substring from
 * the first "{" to the last "}" (handles leading/trailing chatter).
 */
export function extractJsonObject(text: string): unknown | null {
  if (!text) return null;

  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates: string[] = [];
  if (fence?.[1]) candidates.push(fence[1].trim());
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
  candidates.push(text.trim());

  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * Validate a parsed plan object against the workflow plan schema and normalize
 * it into WorkflowStep[]. On any hard failure returns `{ ok: false, error }`
 * with a specific, model-actionable message (used to re-prompt). Soft issues
 * (unknown subagentType, unknown dependency ids) are repaired and reported as
 * warnings rather than rejected.
 */
export function validatePlanObject(parsed: unknown): PlanParseResult {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "response was not a JSON object" };
  }
  const obj = parsed as { title?: unknown; steps?: unknown };

  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "Workflow";

  if (!Array.isArray(obj.steps)) {
    return { ok: false, error: '"steps" must be an array' };
  }
  if (obj.steps.length === 0) {
    return { ok: false, error: '"steps" must contain at least one step' };
  }

  const warnings: string[] = [];
  const seenIds = new Set<string>();
  const rawSteps: { id: string; title: string; subagentType: string; dependsOn: string[] }[] = [];

  for (let i = 0; i < obj.steps.length; i++) {
    const s = obj.steps[i] as Record<string, unknown>;
    if (!s || typeof s !== "object") {
      return { ok: false, error: `step at index ${i} is not an object` };
    }
    const id = s.id;
    if (typeof id !== "string" || !STEP_ID_RE.test(id)) {
      return { ok: false, error: `step at index ${i} has invalid id ${JSON.stringify(id)} (must be "S1","S2",…)` };
    }
    if (seenIds.has(id)) {
      return { ok: false, error: `duplicate step id "${id}"` };
    }
    seenIds.add(id);

    const stepTitle = typeof s.title === "string" && s.title.trim() ? s.title.trim() : "";
    if (!stepTitle) {
      return { ok: false, error: `step "${id}" is missing a non-empty title` };
    }

    let subagentType = typeof s.subagentType === "string" ? s.subagentType.trim().toLowerCase() : "";
    if (!SUBAGENT_TYPES.has(subagentType)) {
      warnings.push(`step "${id}" had invalid subagentType ${JSON.stringify(s.subagentType)}; defaulted to "research"`);
      subagentType = "research";
    }

    let dependsOn: string[] = [];
    if (Array.isArray(s.dependsOn)) {
      dependsOn = s.dependsOn.filter((d): d is string => typeof d === "string");
    } else if (s.dependsOn != null) {
      warnings.push(`step "${id}" had non-array dependsOn; ignored`);
    }

    rawSteps.push({ id, title: stepTitle, subagentType, dependsOn });
  }

  // Drop dependency ids that don't reference a known step (repair, not reject).
  for (const step of rawSteps) {
    const known = step.dependsOn.filter((d) => seenIds.has(d));
    if (known.length !== step.dependsOn.length) {
      const dropped = step.dependsOn.filter((d) => !seenIds.has(d));
      warnings.push(`step "${step.id}" referenced unknown dependencies ${JSON.stringify(dropped)}; dropped`);
    }
    step.dependsOn = known.filter((d) => d !== step.id); // never depend on self
  }

  const steps: WorkflowStep[] = rawSteps.map((s) => ({
    id: s.id,
    title: s.title,
    status: "pending",
    subagentType: s.subagentType,
    ...(s.dependsOn.length ? { dependsOn: s.dependsOn } : {}),
  }));

  return { ok: true, title, steps, warnings };
}

/** Convenience: extract JSON from raw text then validate. */
export function parsePlanFromText(text: string): PlanParseResult {
  const parsed = extractJsonObject(text);
  if (parsed === null) {
    return { ok: false, error: "no parseable JSON object found in the response" };
  }
  return validatePlanObject(parsed);
}
