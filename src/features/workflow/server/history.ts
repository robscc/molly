/**
 * Workflow History — records completed/terminated workflow runs per session,
 * for the dashboard Workflow tab (completion rate, redirect rate, durations).
 */

export interface WorkflowHistoryEntry {
  workflowId: string;
  task: string;
  /** Outcome of the run. */
  outcome: "completed" | "stopped" | "failed" | "cancelled";
  /** Whether the user requested changes during approval (a "redirect"). */
  modifiedDuringApproval: boolean;
  stepCount: number;
  totalTokens: number;
  durationMs: number;
  timestamp: number;
}

const MAX_HISTORY = 50;
const historyMap = new Map<string, WorkflowHistoryEntry[]>();

/** Record a finished workflow run. */
export function recordWorkflow(
  sessionId: string,
  entry: Omit<WorkflowHistoryEntry, "timestamp">,
): void {
  let history = historyMap.get(sessionId);
  if (!history) {
    history = [];
    historyMap.set(sessionId, history);
  }
  history.push({ ...entry, timestamp: Date.now() });
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }
}

/** Get workflow history for a session (most recent last). */
export function getWorkflowHistory(sessionId: string, limit = 20): WorkflowHistoryEntry[] {
  return (historyMap.get(sessionId) ?? []).slice(-limit);
}

/** Aggregate workflow metrics across a session's history. */
export function getWorkflowStats(sessionId: string): {
  total: number;
  completed: number;
  completionRate: number;
  redirectRate: number;
  avgDurationMs: number;
  avgSteps: number;
} {
  const history = historyMap.get(sessionId) ?? [];
  const total = history.length;
  if (total === 0) {
    return { total: 0, completed: 0, completionRate: 0, redirectRate: 0, avgDurationMs: 0, avgSteps: 0 };
  }
  const completed = history.filter((h) => h.outcome === "completed").length;
  const redirects = history.filter((h) => h.modifiedDuringApproval).length;
  const totalDuration = history.reduce((s, h) => s + h.durationMs, 0);
  const totalSteps = history.reduce((s, h) => s + h.stepCount, 0);
  return {
    total,
    completed,
    completionRate: completed / total,
    redirectRate: redirects / total,
    avgDurationMs: totalDuration / total,
    avgSteps: totalSteps / total,
  };
}
