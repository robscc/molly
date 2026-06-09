import type { AgentDefinition } from "@anthropic-ai/claude-agent-sdk";

/**
 * Subagent definitions for the workflow execution phase.
 *
 * The main agent dispatches each step to one of these via the Task tool
 * (subagent_type = "research" | "implement" | "verify"). Each runs in its own
 * isolated context (see docs/dynamic-workflow.md §3.4). `model: "inherit"` keeps
 * subagents on the same model as the main agent.
 *
 * Tool access is scoped per role:
 * - research: read-only (must not modify files) — supports plan-mode safety.
 * - implement: full edit/exec.
 * - verify: run checks/tests, read only.
 */
export const WORKFLOW_AGENTS: Record<string, AgentDefinition> = {
  research: {
    description:
      "Gather information for a workflow step: read code, search the codebase/web, and summarize findings. Read-only — never modifies files.",
    prompt:
      "You are a research subagent in a larger workflow. Investigate exactly the task you are given: read relevant files, search as needed, and return a concise, well-structured summary of findings that the orchestrator can act on. Do NOT modify any files. Cite file paths and line numbers where relevant.",
    tools: ["Read", "Grep", "Glob", "WebSearch", "WebFetch", "Bash"],
    model: "inherit",
  },
  implement: {
    description:
      "Make code changes for a workflow step: edit/create files and run necessary commands to implement the described change.",
    prompt:
      "You are an implementation subagent in a larger workflow. Implement exactly the step you are given — no more, no less. Make focused, correct edits. Prefer editing existing files. Keep each file's writes coherent so the change is left in a consistent state. Report what you changed (files + a one-line summary).",
    tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash"],
    model: "inherit",
  },
  verify: {
    description:
      "Verify a workflow step's result: run tests, type checks, or other validation and report pass/fail with details.",
    prompt:
      "You are a verification subagent in a larger workflow. Run the checks appropriate to the step (tests, type-check, lint, or a targeted manual check) and report a clear pass/fail with the key evidence. Do not make code changes; if you find a failure, describe it precisely so the orchestrator can decide next steps.",
    tools: ["Read", "Grep", "Glob", "Bash"],
    model: "inherit",
  },
};
