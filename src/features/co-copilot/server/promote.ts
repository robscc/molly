import { loadConfig } from "../../../config.js";
import { appendToPool } from "../../../memory/pool.js";
import { summarizePool } from "../../../memory/summarize.js";
import { CO_COPILOT_ALIAS, type Experience } from "../protocol.js";
import { resolve, update } from "./experience-store.js";

/** Render an experience as a memory bullet for the summarizer to merge. */
function formatForMemory(e: Experience): string {
  const lines: string[] = [`### ${e.title}`];
  if (e.body) lines.push(e.body);
  if (e.kind === "error") {
    if (e.rootCause) lines.push(`根因: ${e.rootCause}`);
    if (e.fix) lines.push(`修复/规避: ${e.fix}`);
  }
  if (e.kind === "knowledge") {
    if (e.question) lines.push(`原始问题: ${e.question}`);
    if (e.key) lines.push(`${e.key} = ${e.value ?? ""}`);
  }
  if (e.kind === "topic" && e.rationale) lines.push(`深挖理由: ${e.rationale}`);
  if (e.tags?.length) lines.push(`标签: ${e.tags.join(", ")}`);
  return lines.join("\n");
}

/**
 * Approve an experience into shared public memory. Routes through the memory
 * pool → summarizePool() so it merges + dedups into public.md (with built-in
 * sanitization) instead of clobbering the file directly.
 */
export async function promoteExperience(
  id: string,
): Promise<{ ok: boolean; reason?: string }> {
  const config = loadConfig();
  const r = await resolve(config.dataDir, id);
  if (!r.ok) return { ok: false, reason: r.reason };
  const e = r.experience;
  if (e.status === "promoted") return { ok: true };

  await appendToPool(config.dataDir, CO_COPILOT_ALIAS, formatForMemory(e));
  if (config.coCopilot?.summarizeOnPromote ?? true) {
    await summarizePool();
  }
  await update(config.dataDir, e.id, { status: "promoted" });
  return { ok: true };
}

export async function dismissExperience(
  id: string,
): Promise<{ ok: boolean; reason?: string }> {
  const config = loadConfig();
  const r = await resolve(config.dataDir, id);
  if (!r.ok) return { ok: false, reason: r.reason };
  await update(config.dataDir, r.experience.id, { status: "dismissed" });
  return { ok: true };
}
