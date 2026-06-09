/**
 * Prompt fragments for the workflow feature's planning phase.
 */

/**
 * Planning prompt for models that don't drive plan-mode / ExitPlanMode (e.g.
 * Qwen). Instead of relying on the SDK plan-mode protocol, we ask the model to
 * emit a single JSON plan object that the server parses and validates. No tools,
 * no exploration — just the plan.
 *
 * `errorFeedback` is set on retries to tell the model exactly what was wrong
 * with its previous JSON so it can correct it.
 */
export function buildJsonPlanPrompt(params: { task: string; errorFeedback?: string }): string {
  const retry = params.errorFeedback
    ? `\nYour previous response was rejected: ${params.errorFeedback}\nReturn corrected JSON only.\n`
    : "";
  return `Decompose the following task into an ordered, executable plan.

Task:
${params.task}

Respond with a SINGLE JSON object and NOTHING else — no prose, no markdown code fences, no explanation before or after. The JSON MUST match this exact shape:

{
  "title": "<short plan title>",
  "steps": [
    {
      "id": "S1",
      "title": "<short step title>",
      "subagentType": "research" | "implement" | "verify",
      "dependsOn": ["<ids of steps that must finish first>"]
    }
  ]
}

Rules:
- "id" must be "S1", "S2", "S3", … (capital S followed by a number), unique per step.
- "subagentType" is exactly one of: "research" (gather info / read-only), "implement" (make changes), "verify" (run tests / checks).
- "dependsOn" lists earlier step ids; use [] for steps with no dependencies. Steps with no dependencies can run in parallel.
- Keep parallelism reasonable (≤ 5 steps with no dependencies at any layer).
- At least one step. Do not include a step that depends on itself or forms a cycle.
${retry}`;
}

/**
 * Prompt for executing a SINGLE plan step as its own plain query (server-side
 * orchestration; no Task subagents). The model gets the overall task, this
 * step's goal, and a digest of results from prerequisite steps, and must
 * produce the step's output directly.
 *
 * subagentType shapes the instruction:
 *  - research → gather and report findings (read-only)
 *  - implement → make the change / produce the artifact (e.g. write a file)
 *  - verify → check the prior work and report problems
 */
export function buildStepPrompt(params: {
  task: string;
  step: { id: string; title: string; subagentType?: string };
  priorResults: { id: string; title: string; output: string }[];
}): string {
  const role = params.step.subagentType ?? "research";
  const roleLine =
    role === "implement"
      ? "Carry out this step. If it involves producing a document or file, actually create it (use your tools)."
      : role === "verify"
        ? "Verify the prior work for this step. Report any problems concretely; if all good, say so."
        : "Research this step and report your findings concisely and concretely.";

  const prior = params.priorResults.length
    ? `\nResults from prerequisite steps (use them):\n${params.priorResults
        .map((r) => `### ${r.id} — ${r.title}\n${r.output.slice(0, 4000)}`)
        .join("\n\n")}\n`
    : "";

  return `You are executing ONE step of a larger workflow.

Overall task:
${params.task}

Current step (${params.step.id}, type=${role}):
${params.step.title}

${roleLine}
${prior}
Produce only this step's result. Be focused and concrete — do not attempt the other steps.`;
}
