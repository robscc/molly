/**
 * Cron overview — aggregated view powering the dashboard Cron tab and
 * `/cron status`. Mirrors co-copilot's buildOverview().
 */
import { loadConfig } from "../../../config.js";
import type { CronOverview } from "../protocol.js";
import { listJobs, listRuns, runStats } from "./store.js";
import { cronScheduler } from "./scheduler.js";

export async function buildCronOverview(): Promise<CronOverview> {
  const config = loadConfig();
  const dataDir = config.dataDir;

  const jobsRaw = await listJobs(dataDir);
  const jobs = jobsRaw.map((j) => ({ ...j, nextRunAt: cronScheduler.nextRun(j.id) }));
  const recentRuns = await listRuns(dataDir, { limit: 20 });
  const rs = await runStats(dataDir);

  return {
    jobs,
    recentRuns,
    stats: {
      totalJobs: jobsRaw.length,
      enabledJobs: jobsRaw.filter((j) => j.enabled).length,
      ...rs,
    },
    schedulerEnabled: config.cron?.enabled ?? false,
  };
}
