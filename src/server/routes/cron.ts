/**
 * Cron HTTP routes — job CRUD + run history. Mirrors registerCoCopilotRoutes.
 *
 * Jobs live in ${dataDir}/cron/jobs.json (managed here at runtime), NOT in
 * settings.json. The scheduler is kept in sync on every mutation.
 */
import type { Hono } from "hono";
import { Cron } from "croner";
import { loadConfig } from "../../config.js";
import {
  listJobs,
  getJob,
  addJob,
  updateJob,
  removeJob,
  listRuns,
  readRuns,
} from "../../features/cron/server/store.js";
import { buildCronOverview } from "../../features/cron/server/overview.js";
import { runCronJob } from "../../features/cron/server/runner.js";
import { parseCronRequest } from "../../features/cron/server/nl-parse.js";
import { cronScheduler } from "../../features/cron/server/scheduler.js";
import type { CronContextMode, CronJobPatch } from "../../features/cron/protocol.js";

/** True if `expr` is a valid cron expression (croner throws on invalid). */
function isValidCron(expr: string): boolean {
  try {
    new Cron(expr, { paused: true }).stop();
    return true;
  } catch {
    return false;
  }
}

export function registerCronRoutes(app: Hono) {
  // Aggregated overview (jobs + next-run + recent runs + stats).
  app.get("/api/cron", async (c) => {
    try {
      return c.json(await buildCronOverview());
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Create a job → validate schedule, persist, schedule.
  app.post("/api/cron/jobs", async (c) => {
    try {
      const body = await c.req.json<{
        name?: string;
        schedule?: string;
        prompt?: string;
        enabled?: boolean;
        contextMode?: CronContextMode;
        model?: string;
        timezone?: string;
      }>();
      if (!body.schedule || !isValidCron(body.schedule)) {
        return c.json({ error: `invalid cron expression: ${body.schedule ?? ""}` }, 400);
      }
      if (!body.prompt?.trim()) {
        return c.json({ error: "missing prompt" }, 400);
      }
      const config = loadConfig();
      const job = await addJob(config.dataDir, {
        schedule: body.schedule,
        prompt: body.prompt,
        ...(body.name ? { name: body.name } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.contextMode ? { contextMode: body.contextMode } : {}),
        ...(body.model ? { model: body.model } : {}),
        ...(body.timezone ? { timezone: body.timezone } : {}),
      });
      cronScheduler.schedule(job);
      return c.json({ job, nextRunAt: cronScheduler.nextRun(job.id) });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Create a job from a natural-language request, e.g.
  // "每天早上9点发今日待办" → parse → validate → persist → schedule.
  app.post("/api/cron/nl", async (c) => {
    try {
      const { text } = await c.req.json<{ text?: string }>();
      if (!text?.trim()) return c.json({ error: "missing text" }, 400);
      const parsed = await parseCronRequest(text);
      if ("error" in parsed) return c.json({ error: parsed.error }, 400);
      if (!isValidCron(parsed.schedule)) {
        return c.json({ error: `解析出的 cron 表达式无效: ${parsed.schedule}` }, 400);
      }
      const config = loadConfig();
      const job = await addJob(config.dataDir, parsed);
      cronScheduler.schedule(job);
      return c.json({ job, parsed, nextRunAt: cronScheduler.nextRun(job.id) });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Update a job (id or short prefix) → re-validate, persist, reschedule.
  app.patch("/api/cron/jobs/:id", async (c) => {
    try {
      const config = loadConfig();
      const existing = await getJob(config.dataDir, c.req.param("id"));
      if (!existing) return c.json({ error: "job not found (or ambiguous id)" }, 404);
      const body = await c.req.json<CronJobPatch>();
      if (body.schedule !== undefined && !isValidCron(body.schedule)) {
        return c.json({ error: `invalid cron expression: ${body.schedule}` }, 400);
      }
      const updated = await updateJob(config.dataDir, existing.id, body);
      if (!updated) return c.json({ error: "job not found" }, 404);
      cronScheduler.schedule(updated);
      return c.json({ job: updated, nextRunAt: cronScheduler.nextRun(updated.id) });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Delete a job (id or short prefix) → unschedule + remove.
  app.delete("/api/cron/jobs/:id", async (c) => {
    try {
      const config = loadConfig();
      const existing = await getJob(config.dataDir, c.req.param("id"));
      if (!existing) return c.json({ error: "job not found (or ambiguous id)" }, 404);
      cronScheduler.unschedule(existing.id);
      await removeJob(config.dataDir, existing.id);
      return c.json({ ok: true, id: existing.id });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Run a job immediately (id or short prefix). Awaits the run and returns it.
  app.post("/api/cron/jobs/:id/run", async (c) => {
    try {
      const config = loadConfig();
      const job = await getJob(config.dataDir, c.req.param("id"));
      if (!job) return c.json({ error: "job not found (or ambiguous id)" }, 404);
      const run = await runCronJob(job);
      return c.json({ run });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Run history, optionally filtered by jobId.
  app.get("/api/cron/runs", async (c) => {
    try {
      const config = loadConfig();
      const jobId = c.req.query("jobId");
      const limit = Number(c.req.query("limit") ?? "30") || 30;
      const runs = await listRuns(config.dataDir, {
        ...(jobId ? { jobId } : {}),
        limit,
      });
      return c.json({ runs });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Single run detail (full output).
  app.get("/api/cron/runs/:runId", async (c) => {
    try {
      const config = loadConfig();
      const run = (await readRuns(config.dataDir)).find((r) => r.id === c.req.param("runId"));
      if (!run) return c.json({ error: "run not found" }, 404);
      return c.json({ run });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Jobs-only list (lightweight).
  app.get("/api/cron/jobs", async (c) => {
    try {
      const config = loadConfig();
      return c.json({ jobs: await listJobs(config.dataDir) });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
