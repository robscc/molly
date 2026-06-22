/**
 * Cron store — persistence for jobs + run history.
 *
 * Mirrors the file-IO style of co-copilot's experience-store. Data lives under
 * `${dataDir}/cron/`:
 *   - jobs.json  : single JSON array of CronJob (mutable)
 *   - runs.jsonl : one CronRun per line (append + read-modify-write on update,
 *                  capped to the most recent MAX_RUNS)
 */
import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  CronJob,
  CronJobInput,
  CronJobPatch,
  CronRun,
  CronStats,
} from "../protocol.js";

/** Keep the most recent N runs on disk to bound file growth. */
const MAX_RUNS = 200;
/** Cap a run's stored output so a chatty job can't bloat the log. */
const OUTPUT_CAP = 2000;

function cronDir(dataDir: string): string {
  return join(dataDir, "cron");
}
function jobsPath(dataDir: string): string {
  return join(cronDir(dataDir), "jobs.json");
}
function runsPath(dataDir: string): string {
  return join(cronDir(dataDir), "runs.jsonl");
}
function ensureDir(dataDir: string): void {
  const dir = cronDir(dataDir);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

// ── Jobs ──────────────────────────────────────────────────────────────────

export async function listJobs(dataDir: string): Promise<CronJob[]> {
  const path = jobsPath(dataDir);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(await readFile(path, "utf-8"));
    return Array.isArray(parsed) ? (parsed as CronJob[]) : [];
  } catch {
    return [];
  }
}

async function writeJobs(dataDir: string, jobs: CronJob[]): Promise<void> {
  ensureDir(dataDir);
  await writeFile(jobsPath(dataDir), JSON.stringify(jobs, null, 2), "utf-8");
}

/** Resolve a full id or a unique short prefix to one job (8-char ids shown in
 *  the UI work for rm/enable/run). Returns undefined if none/ambiguous. */
export async function getJob(
  dataDir: string,
  idOrPrefix: string,
): Promise<CronJob | undefined> {
  const all = await listJobs(dataDir);
  const exact = all.find((j) => j.id === idOrPrefix);
  if (exact) return exact;
  const matches = all.filter((j) => j.id.startsWith(idOrPrefix));
  return matches.length === 1 ? matches[0] : undefined;
}

export async function addJob(
  dataDir: string,
  input: CronJobInput,
): Promise<CronJob> {
  const jobs = await listJobs(dataDir);
  const now = Date.now();
  const name =
    input.name?.trim() || input.prompt.split("\n")[0].slice(0, 60).trim() || "cron job";
  const job: CronJob = {
    id: randomUUID(),
    name,
    schedule: input.schedule,
    prompt: input.prompt,
    enabled: input.enabled ?? true,
    contextMode: input.contextMode ?? "fresh",
    ...(input.model ? { model: input.model } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    createdAt: now,
    updatedAt: now,
  };
  jobs.push(job);
  await writeJobs(dataDir, jobs);
  return job;
}

export async function updateJob(
  dataDir: string,
  id: string,
  patch: CronJobPatch & { lastRunAt?: number; lastStatus?: CronJob["lastStatus"] },
): Promise<CronJob | undefined> {
  const jobs = await listJobs(dataDir);
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx < 0) return undefined;
  const next: CronJob = { ...jobs[idx], ...patch, updatedAt: Date.now() };
  jobs[idx] = next;
  await writeJobs(dataDir, jobs);
  return next;
}

export async function removeJob(dataDir: string, id: string): Promise<boolean> {
  const jobs = await listJobs(dataDir);
  const next = jobs.filter((j) => j.id !== id);
  if (next.length === jobs.length) return false;
  await writeJobs(dataDir, next);
  return true;
}

// ── Runs ──────────────────────────────────────────────────────────────────

export async function readRuns(dataDir: string): Promise<CronRun[]> {
  const path = runsPath(dataDir);
  if (!existsSync(path)) return [];
  const content = await readFile(path, "utf-8");
  const out: CronRun[] = [];
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as CronRun);
    } catch {
      // skip corrupt line
    }
  }
  return out;
}

async function writeRuns(dataDir: string, runs: CronRun[]): Promise<void> {
  ensureDir(dataDir);
  const capped = runs.slice(-MAX_RUNS);
  const body = capped.map((r) => JSON.stringify(r)).join("\n");
  await writeFile(runsPath(dataDir), body + (body ? "\n" : ""), "utf-8");
}

export async function appendRun(dataDir: string, run: CronRun): Promise<void> {
  const runs = await readRuns(dataDir);
  runs.push(run);
  await writeRuns(dataDir, runs);
}

export async function updateRun(
  dataDir: string,
  id: string,
  patch: Partial<Omit<CronRun, "id" | "jobId">>,
): Promise<CronRun | undefined> {
  const runs = await readRuns(dataDir);
  const idx = runs.findIndex((r) => r.id === id);
  if (idx < 0) return undefined;
  if (typeof patch.output === "string" && patch.output.length > OUTPUT_CAP) {
    patch = { ...patch, output: patch.output.slice(0, OUTPUT_CAP) + "…" };
  }
  const next: CronRun = { ...runs[idx], ...patch };
  runs[idx] = next;
  await writeRuns(dataDir, runs);
  return next;
}

/** Most-recent-first run list, optionally filtered by job. */
export async function listRuns(
  dataDir: string,
  opts?: { jobId?: string; limit?: number },
): Promise<CronRun[]> {
  let runs = await readRuns(dataDir);
  if (opts?.jobId) runs = runs.filter((r) => r.jobId === opts.jobId);
  runs.sort((a, b) => b.startedAt - a.startedAt);
  return opts?.limit ? runs.slice(0, opts.limit) : runs;
}

export async function runStats(dataDir: string): Promise<Omit<CronStats, "totalJobs" | "enabledJobs">> {
  const runs = await readRuns(dataDir);
  let successRuns = 0;
  let errorRuns = 0;
  let lastRunAt: number | null = null;
  for (const r of runs) {
    if (r.status === "success") successRuns++;
    else if (r.status === "error") errorRuns++;
    if (lastRunAt === null || r.startedAt > lastRunAt) lastRunAt = r.startedAt;
  }
  return { totalRuns: runs.length, successRuns, errorRuns, lastRunAt };
}
