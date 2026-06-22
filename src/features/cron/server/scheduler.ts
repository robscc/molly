/**
 * Cron scheduler — croner-backed timer registry.
 *
 * Holds one croner `Cron` instance per enabled job. Lifecycle mirrors
 * CoCopilotScheduler (start on server boot, stop on SIGINT), but instead of a
 * single interval it manages a Map keyed by jobId so jobs can be added,
 * rescheduled, and removed at runtime via the API.
 *
 * `protect: true` makes croner skip a firing if the previous run of the same
 * job is still in flight (no overlapping runs).
 */
import { Cron } from "croner";
import { loadConfig } from "../../../config.js";
import { listJobs } from "./store.js";
import { runCronJob } from "./runner.js";
import type { CronJob } from "../protocol.js";

class CronScheduler {
  private jobs = new Map<string, Cron>();

  /** Load persisted jobs and schedule all enabled ones. */
  async start(): Promise<void> {
    const config = loadConfig();
    const all = await listJobs(config.dataDir);
    for (const job of all) this.schedule(job);
    const active = this.jobs.size;
    if (active > 0) console.log(`⏰ Cron scheduler started (${active} active job(s))`);
  }

  /**
   * Create or replace the timer for a job. Removes any existing timer first so
   * an updated schedule/prompt takes effect. Disabled jobs are unscheduled.
   * Invalid cron expressions are caught and logged (never crash the server).
   */
  schedule(job: CronJob): void {
    this.unschedule(job.id);
    if (!job.enabled) return;
    const config = loadConfig();
    const timezone = job.timezone || config.cron?.timezone;
    try {
      const cron = new Cron(
        job.schedule,
        { protect: true, ...(timezone ? { timezone } : {}) },
        () => {
          void runCronJob(job);
        },
      );
      this.jobs.set(job.id, cron);
    } catch (err) {
      console.error(`[cron] Failed to schedule job ${job.id} ("${job.schedule}"):`, err);
    }
  }

  unschedule(jobId: string): void {
    const cron = this.jobs.get(jobId);
    if (cron) {
      cron.stop();
      this.jobs.delete(jobId);
    }
  }

  /** Next fire time (epoch ms) for a scheduled job, or null. */
  nextRun(jobId: string): number | null {
    const next = this.jobs.get(jobId)?.nextRun();
    return next ? next.getTime() : null;
  }

  stop(): void {
    for (const cron of this.jobs.values()) cron.stop();
    this.jobs.clear();
  }
}

export const cronScheduler = new CronScheduler();
