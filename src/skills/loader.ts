import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { skillRegistry } from "./registry.js";
import type { InstalledSkill, SkillManifest } from "./types.js";

/**
 * Load skills for SDK options.
 */
export async function loadSkills(): Promise<string[]> {
  const enabled = await skillRegistry.getEnabled();
  const skillPaths: string[] = [];
  const loadedSkills: Array<{ name: string; version: string; provider: string }> = [];

  for (const skill of enabled) {
    const skillMdPath = join(skill.path, "skill.md");
    if (existsSync(skillMdPath)) {
      skillPaths.push(skill.path);
      loadedSkills.push({
        name: skill.name,
        version: skill.version || "unknown",
        provider: skill.provider,
      });
    }
  }

  if (loadedSkills.length > 0) {
    console.log(`📚 Loaded ${loadedSkills.length} skill(s):`);
    loadedSkills.forEach((skill) => {
      console.log(`  ✓ ${skill.name} (v${skill.version}) [${skill.provider}]`);
    });
  } else {
    console.log("📚 No skills loaded");
  }

  return skillPaths;
}

/**
 * Load skill content for a specific skill.
 */
export async function loadSkillContent(name: string): Promise<string | null> {
  const skill = await skillRegistry.get(name);
  if (!skill || !skill.enabled) {
    return null;
  }

  const skillMdPath = join(skill.path, "skill.md");
  if (!existsSync(skillMdPath)) {
    return null;
  }

  try {
    return await readFile(skillMdPath, "utf-8");
  } catch {
    return null;
  }
}

/**
 * Load all enabled skill contents.
 */
export async function loadAllSkillContents(): Promise<Map<string, string>> {
  const enabled = await skillRegistry.getEnabled();
  const contents = new Map<string, string>();

  for (const skill of enabled) {
    const content = await loadSkillContent(skill.name);
    if (content) {
      contents.set(skill.name, content);
    }
  }

  return contents;
}

/**
 * Get skill manifest from installed skill.
 */
export async function getInstalledManifest(name: string): Promise<SkillManifest | null> {
  const skill = await skillRegistry.get(name);
  if (!skill) {
    return null;
  }

  const skillMdPath = join(skill.path, "skill.md");
  if (!existsSync(skillMdPath)) {
    return null;
  }

  try {
    const content = await readFile(skillMdPath, "utf-8");
    return parseFrontmatter(content, name);
  } catch {
    return null;
  }
}

/**
 * Parse YAML frontmatter from markdown.
 */
function parseFrontmatter(content: string, fallbackName: string): SkillManifest | null {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return null;

  const frontmatter = match[1];
  const manifest: Partial<SkillManifest> = {
    name: fallbackName,
    version: "1.0.0",
    description: "",
  };

  // Parse YAML line by line, handling multiline values
  const lines = frontmatter.split("\n");
  let currentKey: string | null = null;
  let multilineValue: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.search(/\S/);

    // Skip empty lines
    if (line.trim() === "") continue;

    // Check if this is a continuation of a multiline value
    if (currentKey && indent > 0) {
      multilineValue.push(line.trim());
      continue;
    }

    // If we were collecting a multiline value, save it
    if (currentKey && multilineValue.length > 0) {
      manifest[currentKey as keyof SkillManifest] = multilineValue.join(" ") as any;
      multilineValue = [];
      currentKey = null;
    }

    // Parse new key-value pair
    const colonIndex = line.indexOf(":");
    if (colonIndex === -1) continue;

    const key = line.slice(0, colonIndex).trim();
    let value = line.slice(colonIndex + 1).trim();

    // Check for multiline indicator (>)
    if (value === ">" || value === "|") {
      currentKey = key;
      multilineValue = [];
      continue;
    }

    // Check for quoted string
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }

    // Handle array syntax
    if (key === "tags" || key === "dependencies" || key === "requiredTools") {
      const arrayMatch = value.match(/^\[(.*)\]$/);
      if (arrayMatch) {
        manifest[key] = arrayMatch[1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean) as any;
      }
      continue;
    }

    manifest[key as keyof SkillManifest] = value as any;
  }

  // Save any remaining multiline value
  if (currentKey && multilineValue.length > 0) {
    manifest[currentKey as keyof SkillManifest] = multilineValue.join(" ") as any;
  }

  return manifest as SkillManifest;
}
