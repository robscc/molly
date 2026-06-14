import { loadConfig } from "../../../config.js";
import type { CoCopilotOverview } from "../protocol.js";
import { counts, list } from "./experience-store.js";
import { lastAnalysisAt } from "./watermark.js";
import { pickMainSession } from "./analyzer.js";

/** Assemble the aggregated co-copilot view for the dashboard tab + status. */
export async function buildOverview(): Promise<CoCopilotOverview> {
  const config = loadConfig();
  const dataDir = config.dataDir;

  const { byKind, byStatus } = await counts(dataDir);
  const recent = (await list(dataDir)).slice(0, 10);
  const openTodos = (await list(dataDir, { kind: "todo" })).filter(
    (e) => e.status !== "done" && e.status !== "dismissed",
  );

  return {
    countsByKind: byKind,
    countsByStatus: byStatus,
    pending: byStatus.pending ?? 0,
    recent,
    openTodos,
    lastAnalysisAt: await lastAnalysisAt(dataDir),
    schedulerEnabled: config.coCopilot?.enabled ?? false,
    intervalMs: config.coCopilot?.intervalMs ?? 1_800_000,
    targetSession: await pickMainSession(),
  };
}
