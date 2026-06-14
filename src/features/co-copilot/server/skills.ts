import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Config } from "../../../config.js";

/**
 * Load the co-copilot's dedicated skill set from `.molly/co-copilot/skills/`.
 * Each skill is a subdirectory containing `skill.md` (same shape as the main
 * skills, but a separate, profile-scoped location). Optionally filtered by
 * `config.coCopilot.skills` (directory names). Does NOT read the global skill
 * registry, so the main session's skills stay isolated.
 */
export async function loadCoCopilotSkills(
  config: Config,
): Promise<{ paths: string[]; contents: Map<string, string> }> {
  const dir = join(process.cwd(), ".molly", "co-copilot", "skills");
  const paths: string[] = [];
  const contents = new Map<string, string>();
  if (!existsSync(dir)) return { paths, contents };

  const filter = config.coCopilot?.skills;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (filter && filter.length > 0 && !filter.includes(ent.name)) continue;
    const skillMd = join(dir, ent.name, "skill.md");
    if (!existsSync(skillMd)) continue;
    paths.push(join(dir, ent.name));
    try {
      contents.set(ent.name, await readFile(skillMd, "utf-8"));
    } catch {
      // skip unreadable skill
    }
  }
  return { paths, contents };
}
