#!/usr/bin/env node
/**
 * Molly data migration — one-time mover for the dataDir split.
 *
 * Historically runtime artifacts were scattered across the repo:
 *   - installed skills + registry under .molly/skills + ./data/skills
 *   - sessions / memory / uploads / … under ./data
 *
 * The runtime root is now a single configurable `dataDir` (settings.json
 * `dataDir` > MOLLY_DATA_DIR > ./data). This script moves the legacy locations
 * into the resolved dataDir and rewrites the skill registry paths.
 *
 * It is idempotent: already-migrated targets are skipped, so re-running is safe.
 *
 *   npm run migrate-data
 */
import { existsSync } from "node:fs";
import { cp, rm, mkdir, readdir, readFile, writeFile, rmdir } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { resolveDataDir } from "../config.js";

/** Runtime subdirectories that live under the dataDir root. */
const RUNTIME_SUBDIRS = [
  "sessions",
  "memory",
  "bills",
  "uploads",
  "workflow-transcripts",
  "co-copilot",
  "research",
];

type MoveResult = "moved" | "skipped" | "absent";

/**
 * Move a directory src → dst. Uses copy+remove (not rename) so it works across
 * filesystems (an external dataDir may be on a different volume → EXDEV).
 */
async function moveDir(src: string, dst: string): Promise<MoveResult> {
  if (!existsSync(src)) return "absent";
  if (resolve(src) === resolve(dst)) return "skipped";
  if (existsSync(dst)) return "skipped"; // already migrated — don't clobber
  await mkdir(dirname(dst), { recursive: true });
  await cp(src, dst, { recursive: true });
  await rm(src, { recursive: true, force: true });
  return "moved";
}

async function main() {
  const newDataDir = resolveDataDir();
  const legacyDataDir = resolve("./data");
  const legacySkillsDir = resolve(".molly", "skills");
  const newSkillsDir = join(newDataDir, "skills");

  console.log(`\n📦 Molly data migration`);
  console.log(`   → dataDir: ${newDataDir}`);
  if (newDataDir === legacyDataDir) {
    console.log(`   (dataDir is the default ./data — only skills will relocate)`);
  }
  console.log("");

  // ── 1. Runtime subdirs: ./data/* → {dataDir}/* (only when dataDir moved) ──
  if (newDataDir !== legacyDataDir) {
    for (const sub of RUNTIME_SUBDIRS) {
      const r = await moveDir(join(legacyDataDir, sub), join(newDataDir, sub));
      if (r !== "absent") console.log(`   [data] ${sub}: ${r}`);
    }
  }

  // ── 2. Skills: .molly/skills/* → {dataDir}/skills/* ──
  await mkdir(newSkillsDir, { recursive: true });
  if (existsSync(legacySkillsDir) && resolve(legacySkillsDir) !== resolve(newSkillsDir)) {
    for (const ent of await readdir(legacySkillsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const r = await moveDir(join(legacySkillsDir, ent.name), join(newSkillsDir, ent.name));
      if (r !== "absent") console.log(`   [skill] ${ent.name}: ${r}`);
    }
    // Drop the now-empty legacy dir (ignore if non-empty / busy).
    try {
      await rmdir(legacySkillsDir);
    } catch {
      /* not empty or already gone — leave it */
    }
  }

  // ── 3. Registry: rewrite skill paths → {dataDir}/skills/<name>, write to new location ──
  const legacyRegistry = join(legacyDataDir, "skills", "registry.json");
  const newRegistry = join(newSkillsDir, "registry.json");

  let reg: { skills: Record<string, any> } = { skills: {} };
  // Prefer an already-migrated registry if present, else the legacy one.
  const sourceRegistry = existsSync(newRegistry)
    ? newRegistry
    : existsSync(legacyRegistry)
      ? legacyRegistry
      : null;
  if (sourceRegistry) {
    try {
      reg = JSON.parse(await readFile(sourceRegistry, "utf-8"));
      if (!reg.skills) reg = { skills: {} };
    } catch {
      reg = { skills: {} };
    }
  }

  // Repoint every registered skill at the new skills dir.
  for (const [name, sk] of Object.entries(reg.skills)) {
    (sk as any).path = join(newSkillsDir, name);
  }

  // Auto-register any migrated skill dir that has a skill.md but no entry.
  const now = new Date().toISOString();
  for (const ent of await readdir(newSkillsDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    if (reg.skills[ent.name]) continue;
    if (!existsSync(join(newSkillsDir, ent.name, "skill.md"))) continue;
    reg.skills[ent.name] = {
      name: ent.name,
      version: "unknown",
      provider: "local",
      source: `local:${ent.name}`,
      path: join(newSkillsDir, ent.name),
      enabled: true,
      installedAt: now,
      updatedAt: now,
    };
    console.log(`   [skill] ${ent.name}: registered`);
  }

  await mkdir(newSkillsDir, { recursive: true });
  await writeFile(newRegistry, JSON.stringify(reg, null, 2), "utf-8");
  console.log(`\n   [registry] ${Object.keys(reg.skills).length} skill(s) → ${newRegistry}`);

  console.log(`\n✅ Migration complete.`);
  if (newDataDir !== legacyDataDir) {
    console.log(`   Old ./data runtime dirs were moved. routing.json + agents/ stay in ./data.`);
  }
  console.log("");
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
