import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  Experience,
  ExperienceInput,
  ExperienceKind,
  ExperienceStatus,
} from "../protocol.js";

const KINDS: ExperienceKind[] = ["error", "knowledge", "topic", "todo"];
const STATUSES: ExperienceStatus[] = [
  "pending",
  "active",
  "promoted",
  "dismissed",
  "done",
];

function storePath(dataDir: string): string {
  return join(dataDir, "co-copilot", "experiences.jsonl");
}

function ensureDir(dataDir: string): void {
  const dir = join(dataDir, "co-copilot");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

export async function readAll(dataDir: string): Promise<Experience[]> {
  const path = storePath(dataDir);
  if (!existsSync(path)) return [];
  const content = await readFile(path, "utf-8");
  const out: Experience[] = [];
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as Experience);
    } catch {
      // skip corrupt line
    }
  }
  return out;
}

async function writeAll(dataDir: string, list: Experience[]): Promise<void> {
  ensureDir(dataDir);
  const body = list.map((e) => JSON.stringify(e)).join("\n");
  await writeFile(storePath(dataDir), body + (body ? "\n" : ""), "utf-8");
}

/** Normalize a title for dedup: lowercase, strip punctuation/whitespace. */
function normalizeTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

/**
 * Append new experiences, skipping any whose (kind, normalized title) already
 * exists among non-dismissed entries. Returns the persisted experiences.
 */
export async function addMany(
  dataDir: string,
  items: ExperienceInput[],
): Promise<{ added: number; experiences: Experience[] }> {
  const existing = await readAll(dataDir);
  const seen = new Set(
    existing
      .filter((e) => e.status !== "dismissed")
      .map((e) => `${e.kind}::${normalizeTitle(e.title)}`),
  );

  const now = Date.now();
  const fresh: Experience[] = [];
  for (const item of items) {
    if (!item.title?.trim()) continue;
    const key = `${item.kind}::${normalizeTitle(item.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push({
      ...item,
      id: randomUUID(),
      status: item.status ?? "pending",
      tags: item.tags ?? [],
      confidence: item.confidence ?? 0.5,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (fresh.length > 0) {
    await writeAll(dataDir, [...existing, ...fresh]);
  }
  return { added: fresh.length, experiences: fresh };
}

/** Result of resolving an id-or-prefix to a single experience. */
export type ResolveResult =
  | { ok: true; experience: Experience }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "ambiguous"; matches: Experience[] };

/**
 * Resolve a full id or a short prefix to a single experience. Exact id wins;
 * otherwise a unique prefix match is accepted. Mirrors `/co-copilot review <id>`
 * so the 8-char ids shown in the UI work for promote/dismiss too.
 */
export async function resolve(
  dataDir: string,
  idOrPrefix: string,
): Promise<ResolveResult> {
  const all = await readAll(dataDir);
  const exact = all.find((e) => e.id === idOrPrefix);
  if (exact) return { ok: true, experience: exact };
  const matches = all.filter((e) => e.id.startsWith(idOrPrefix));
  if (matches.length === 0) return { ok: false, reason: "not-found" };
  if (matches.length > 1) return { ok: false, reason: "ambiguous", matches };
  return { ok: true, experience: matches[0] };
}

export async function update(
  dataDir: string,
  id: string,
  patch: Partial<Omit<Experience, "id" | "createdAt">>,
): Promise<Experience | undefined> {
  const list = await readAll(dataDir);
  const idx = list.findIndex((e) => e.id === id);
  if (idx < 0) return undefined;
  const next: Experience = { ...list[idx], ...patch, updatedAt: Date.now() };
  list[idx] = next;
  await writeAll(dataDir, list);
  return next;
}

export async function list(
  dataDir: string,
  filter?: { kind?: ExperienceKind; status?: ExperienceStatus },
): Promise<Experience[]> {
  let out = await readAll(dataDir);
  if (filter?.kind) out = out.filter((e) => e.kind === filter.kind);
  if (filter?.status) out = out.filter((e) => e.status === filter.status);
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function search(
  dataDir: string,
  query: string,
  kind?: ExperienceKind,
): Promise<Experience[]> {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  return (await readAll(dataDir)).filter((e) => {
    if (kind && e.kind !== kind) return false;
    if (e.status === "dismissed") return false;
    const hay = [e.title, e.body, e.question, e.key, e.value, ...(e.tags ?? [])]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

export async function counts(dataDir: string): Promise<{
  byKind: Record<ExperienceKind, number>;
  byStatus: Record<ExperienceStatus, number>;
}> {
  const all = await readAll(dataDir);
  const byKind = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<
    ExperienceKind,
    number
  >;
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<
    ExperienceStatus,
    number
  >;
  for (const e of all) {
    if (byKind[e.kind] !== undefined) byKind[e.kind]++;
    if (byStatus[e.status] !== undefined) byStatus[e.status]++;
  }
  return { byKind, byStatus };
}
