import type { WorkflowStep } from "../protocol.js";

/**
 * Topologically layer workflow steps by their `dependsOn` edges into execution
 * batches. Steps within a batch have no mutual dependencies and may run in
 * parallel; batches run in order.
 *
 * e.g. S1, S2 (no deps), S3 depends on [S1, S2]  →  [["S1","S2"], ["S3"]]
 *
 * Uses Kahn's algorithm. Throws if the dependency graph has a cycle or refers
 * to an unknown step id (the plan must be reworked).
 */
export function layerSteps(steps: WorkflowStep[]): string[][] {
  const ids = new Set(steps.map((s) => s.id));

  // Validate dependency references up front.
  for (const step of steps) {
    for (const dep of step.dependsOn ?? []) {
      if (!ids.has(dep)) {
        throw new Error(
          `Step "${step.id}" depends on unknown step "${dep}"`,
        );
      }
      if (dep === step.id) {
        throw new Error(`Step "${step.id}" depends on itself`);
      }
    }
  }

  // Build in-degree and dependents map.
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>(); // dep -> [steps that depend on it]
  for (const step of steps) {
    indegree.set(step.id, (step.dependsOn ?? []).length);
  }
  for (const step of steps) {
    for (const dep of step.dependsOn ?? []) {
      const list = dependents.get(dep) ?? [];
      list.push(step.id);
      dependents.set(dep, list);
    }
  }

  const batches: string[][] = [];
  let frontier = steps.filter((s) => (indegree.get(s.id) ?? 0) === 0).map((s) => s.id);
  let resolved = 0;

  while (frontier.length > 0) {
    // Stable order within a batch: follow original step order.
    const batch = steps.filter((s) => frontier.includes(s.id)).map((s) => s.id);
    batches.push(batch);
    resolved += batch.length;

    const next: string[] = [];
    for (const id of batch) {
      for (const dependent of dependents.get(id) ?? []) {
        const deg = (indegree.get(dependent) ?? 0) - 1;
        indegree.set(dependent, deg);
        if (deg === 0) next.push(dependent);
      }
    }
    frontier = next;
  }

  if (resolved !== steps.length) {
    const stuck = steps.filter((s) => (indegree.get(s.id) ?? 0) > 0).map((s) => s.id);
    throw new Error(
      `Workflow plan has a dependency cycle involving: ${stuck.join(", ")}`,
    );
  }

  return batches;
}
