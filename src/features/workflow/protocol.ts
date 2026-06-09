/**
 * Workflow feature — protocol & data model.
 *
 * Self-contained types for the Dynamic Workflow feature (see
 * docs/dynamic-workflow.md §3.3). For this milestone the workflow messages are
 * added flat to the shared protocol (src/shared/protocol.ts); P2 (architecture
 * plan §5.3) will move them behind a feature envelope.
 */

/** Live runtime metrics for a single subagent (from SDKTaskProgressMessage). */
export interface SubagentMetrics {
  /** Tokens used so far. */
  totalTokens: number;
  /** Tool invocations so far. */
  toolUses: number;
  /** Elapsed time in ms. */
  durationMs: number;
  /** Current/most-recent tool the subagent is using ("what it's doing now"). */
  lastToolName?: string;
}

export type WorkflowStepStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "killed"
  | "paused"
  | "skipped";

/** One step of a workflow, executed by a subagent. */
export interface WorkflowStep {
  /** Step id, may be hierarchical (e.g. "S1", "S2.1"). */
  id: string;
  /** Step title. */
  title: string;
  status: WorkflowStepStatus;
  /** Subagent type used for this step (e.g. "research"). */
  subagentType?: string;
  // ── Parallel orchestration ──
  /** Ids of steps this one depends on; empty/absent = no deps, can run in parallel. */
  dependsOn?: string[];
  /** Optional grouping label; steps in the same group run in parallel. */
  parallelGroup?: string;
  // ── Real-time attribution & observability ──
  /** SDK task_id, used to attribute streaming messages/tool events to this step. */
  taskId?: string;
  /** SDK subagent agent_id (for transcript drill-down). */
  agentId?: string;
  /** Whether this step has been moved to a background task. */
  isBackground?: boolean;
  /** Live metrics. */
  metrics?: SubagentMetrics;
  /** Progress/result summary. */
  detail?: string;
  /** Failure reason (when status is "failed"). */
  error?: string;
}

/** A workflow plan presented to the user for approval. */
export interface WorkflowPlan {
  workflowId: string;
  /** Original task. */
  task: string;
  steps: WorkflowStep[];
  /** Short rationale shown to the user ("why this decomposition"). */
  rationale?: string;
  /**
   * Execution batches derived from steps' dependsOn (topological layering).
   * e.g. [["S1","S2"], ["S3"]] = S1/S2 in parallel, then S3.
   */
  batches?: string[][];
}

/** The user's decision on a proposed plan. */
export type PlanDecision = "approve" | "modify" | "cancel";

/** Response payload for a plan-approval request. */
export interface PlanApprovalResponse {
  decision: PlanDecision;
  /** When decision is "modify", the user's natural-language change request. */
  feedback?: string;
}

// ── Feature event shapes (strongly typed; P2 moves these behind an envelope) ──

/** Server → client workflow events. */
export type WorkflowServerEvent =
  | { kind: "plan"; plan: WorkflowPlan }
  | { kind: "step"; step: WorkflowStep }
  | { kind: "step_output"; stepId: string; delta: string }
  | { kind: "step_transcript"; stepId: string; messages: { role: string; content: string; timestamp: number }[] }
  | { kind: "done"; summary: string };

/** Client → server workflow events. */
export type WorkflowClientEvent =
  | { kind: "plan_response"; decision: PlanDecision; feedback?: string }
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "stop"; stepId?: string }
  | { kind: "inspect"; stepId: string }
  | { kind: "status" };
