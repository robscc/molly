/**
 * Cron feature — self-contained domain types shared by client + server.
 *
 * A cron job runs an agent prompt on a cron schedule, in its OWN independent
 * context (separate conversation/session) with its OWN SDK hook scheme (no
 * shared-memory write-back, non-interactive AskUserQuestion). Each firing is
 * recorded as a CronRun so the dashboard can show execution detail.
 */

/** Profile tag that swaps in the cron context/hook scheme in build-options. */
export const CRON_PROFILE = "cron" as const;

/** Prefix for cron conversation aliases: `__cron:<jobId>__` (persistent) or
 *  `__cron:<jobId>:<runId>__` (fresh). Keeps cron sessions out of the user's
 *  interactive session list. */
export const CRON_SESSION_PREFIX = "__cron:";

/**
 * How a job's context is reused across firings:
 *  - fresh      : every run gets a brand-new conversation (stateless, isolated)
 *  - persistent : the job keeps one ongoing conversation (resumes prior runs)
 */
export type CronContextMode = "fresh" | "persistent";

export type CronRunStatus = "running" | "success" | "error";

export interface CronUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
}

export interface CronJob {
  id: string;
  /** Human-friendly label (defaults to the prompt's first line). */
  name: string;
  /** Standard 5-field cron expression (validated via croner). */
  schedule: string;
  /** The agent prompt (or slash command) executed on each firing. */
  prompt: string;
  enabled: boolean;
  contextMode: CronContextMode;
  /** Optional model override; falls back to the server default. */
  model?: string;
  /** Optional IANA timezone (e.g. "Asia/Shanghai"); falls back to config. */
  timezone?: string;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
  lastStatus?: CronRunStatus;
}

/** Shape accepted by create (server fills id/timestamps/defaults). */
export type CronJobInput = {
  name?: string;
  schedule: string;
  prompt: string;
  enabled?: boolean;
  contextMode?: CronContextMode;
  model?: string;
  timezone?: string;
};

/** Fields a PATCH may change. */
export type CronJobPatch = Partial<
  Pick<
    CronJob,
    "name" | "schedule" | "prompt" | "enabled" | "contextMode" | "model" | "timezone"
  >
>;

export interface CronRun {
  id: string;
  jobId: string;
  jobName: string;
  /** Which independent context this run executed in. */
  conversationId: string;
  startedAt: number;
  finishedAt?: number;
  status: CronRunStatus;
  /** Final assistant result (capped). */
  output?: string;
  /** Error text when status === "error". */
  error?: string;
  usage?: CronUsage;
  durationMs?: number;
}

export interface CronStats {
  totalJobs: number;
  enabledJobs: number;
  totalRuns: number;
  successRuns: number;
  errorRuns: number;
  lastRunAt: number | null;
}

/** Aggregated view powering the dashboard tab + `/cron status`. */
export interface CronOverview {
  jobs: Array<CronJob & { nextRunAt: number | null }>;
  recentRuns: CronRun[];
  stats: CronStats;
  schedulerEnabled: boolean;
}
