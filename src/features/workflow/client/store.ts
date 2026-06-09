import type { WorkflowPlan, WorkflowStep } from "../protocol.js";

/**
 * Client-side store for the session's single active workflow.
 *
 * Mirrors the server's one-workflow-per-session model. useServerMessages
 * updates it as workflow events arrive; the /workflow subcommands read the
 * active workflowId from it (so pause/resume/stop/inspect know their target).
 *
 * Kept as a module singleton (not React state) so command handlers — which run
 * outside the component tree — can read it synchronously.
 */
interface ClientWorkflow {
  workflowId: string;
  task: string;
  steps: WorkflowStep[];
  plan?: WorkflowPlan;
}

let active: ClientWorkflow | null = null;

export function setActiveWorkflow(wf: ClientWorkflow | null): void {
  active = wf;
}

export function getActiveWorkflow(): ClientWorkflow | null {
  return active;
}

export function getActiveWorkflowId(): string | undefined {
  return active?.workflowId;
}

export function updateActiveStep(step: WorkflowStep): void {
  if (!active) return;
  const idx = active.steps.findIndex((s) => s.id === step.id);
  if (idx >= 0) active.steps[idx] = { ...active.steps[idx], ...step };
  else active.steps.push(step);
}

export function clearActiveWorkflow(): void {
  active = null;
}
