import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface Watermark {
  /** Index into the main session's message history already analyzed. */
  lastIndex: number;
  /** Epoch ms of the last analysis run for this session. */
  lastRunAt: number;
}

type WatermarkFile = Record<string, Watermark>;

function filePath(dataDir: string): string {
  return join(dataDir, "co-copilot", "watermarks.json");
}

async function readFileSafe(dataDir: string): Promise<WatermarkFile> {
  const path = filePath(dataDir);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(await readFile(path, "utf-8")) as WatermarkFile;
  } catch {
    return {};
  }
}

export async function getWatermark(
  dataDir: string,
  sessionId: string,
): Promise<Watermark> {
  const all = await readFileSafe(dataDir);
  return all[sessionId] ?? { lastIndex: 0, lastRunAt: 0 };
}

export async function setWatermark(
  dataDir: string,
  sessionId: string,
  mark: Watermark,
): Promise<void> {
  const dir = join(dataDir, "co-copilot");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const all = await readFileSafe(dataDir);
  all[sessionId] = mark;
  await writeFile(filePath(dataDir), JSON.stringify(all, null, 2), "utf-8");
}

/** Most recent analysis time across all tracked sessions, or null. */
export async function lastAnalysisAt(dataDir: string): Promise<number | null> {
  const all = await readFileSafe(dataDir);
  const times = Object.values(all)
    .map((w) => w.lastRunAt)
    .filter((t) => t > 0);
  return times.length ? Math.max(...times) : null;
}
