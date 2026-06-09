import { WorkflowFeature } from "../../features/workflow/server/workflow-feature.js";

/**
 * Per-session registry of stateful feature instances.
 *
 * Stateful features (e.g. WorkflowFeature) are session-scoped singletons:
 * one active instance per sessionId. This registry lazily creates and caches
 * them so client→server events route to the right instance.
 *
 * (P2 in the architecture plan will generalize this to a name→factory map and
 * envelope-based routing; for now WorkflowFeature is wired directly.)
 */
class WorkflowRegistry {
  private bySession = new Map<string, WorkflowFeature>();

  /** Get the existing workflow feature for a session, if any. */
  get(sessionId: string): WorkflowFeature | undefined {
    return this.bySession.get(sessionId);
  }

  /** Get or create the workflow feature for a session. */
  getOrCreate(sessionId: string): WorkflowFeature {
    let feature = this.bySession.get(sessionId);
    if (!feature) {
      feature = new WorkflowFeature();
      this.bySession.set(sessionId, feature);
    }
    return feature;
  }

  /** Drop a session's feature (e.g. on disconnect/cleanup). */
  remove(sessionId: string): void {
    this.bySession.delete(sessionId);
  }

  /**
   * Snapshots of every currently-active workflow across all sessions, each
   * tagged with its sessionId. Used by owner-level (full scope) dashboard
   * views to see global workflow activity, not just the caller's own session.
   */
  listActive(): Array<{ sessionId: string } & ReturnType<WorkflowFeature["snapshot"]>> {
    const out: Array<{ sessionId: string } & ReturnType<WorkflowFeature["snapshot"]>> = [];
    for (const [sessionId, feature] of this.bySession) {
      if (feature.isActive()) {
        out.push({ sessionId, ...feature.snapshot() });
      }
    }
    return out;
  }
}

export const workflowRegistry = new WorkflowRegistry();
