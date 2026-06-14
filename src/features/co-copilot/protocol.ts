/**
 * Co-Copilot feature — self-contained domain types shared by client + server.
 *
 * The co-copilot observes the user's MAIN session, distills it into structured
 * "experiences" (errors / knowledge / topics / todos), and exposes a dedicated
 * switchable session for reviewing + promoting them.
 */

/** Alias of the dedicated, independent co-copilot conversation/session. */
export const CO_COPILOT_ALIAS = "__co-copilot__";

export type ExperienceKind = "error" | "knowledge" | "topic" | "todo";

/**
 * Lifecycle:
 *  - pending   : freshly extracted, awaiting user review
 *  - active    : reviewed/kept but not promoted to public memory
 *  - promoted  : approved → routed into public.md (via pool→summarize)
 *  - dismissed : rejected, kept for dedup but hidden
 *  - done      : a todo that has been completed
 */
export type ExperienceStatus =
  | "pending"
  | "active"
  | "promoted"
  | "dismissed"
  | "done";

export interface Experience {
  id: string;
  kind: ExperienceKind;
  /** One-line summary; also the dedup + search key. */
  title: string;
  body: string;
  tags: string[];
  /** Extraction confidence 0..1. */
  confidence: number;
  status: ExperienceStatus;
  /** Provenance: the main session this was distilled from. */
  sourceSessionId: string;
  createdAt: number;
  updatedAt: number;
  // ── kind-specific optional fields ──
  /** error: root cause analysis */
  rootCause?: string;
  /** error: how it was fixed / avoided */
  fix?: string;
  /** knowledge: the user's original question (for "did I ask this before?") */
  question?: string;
  /** knowledge: a named parameter/coefficient key */
  key?: string;
  /** knowledge: the value for `key` */
  value?: string;
  /** topic: why this is worth exploring deeper */
  rationale?: string;
  /** todo: completion flag */
  done?: boolean;
}

/** Shape accepted by the extractor / manual add (server fills id/timestamps/status). */
export type ExperienceInput = Omit<
  Experience,
  "id" | "createdAt" | "updatedAt" | "status"
> & { status?: ExperienceStatus };

/** Aggregated view powering the dashboard tab + `/co-copilot status`. */
export interface CoCopilotOverview {
  countsByKind: Record<ExperienceKind, number>;
  countsByStatus: Record<ExperienceStatus, number>;
  pending: number;
  recent: Experience[];
  openTodos: Experience[];
  lastAnalysisAt: number | null;
  schedulerEnabled: boolean;
  intervalMs: number;
  targetSession: string | null;
}
