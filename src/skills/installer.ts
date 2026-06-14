import { writeFile, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { resolveDataDir } from "../config.js";
import { parseSource } from "./source-parser.js";
import { providerRegistry } from "./providers/index.js";
import { skillRegistry } from "./registry.js";
import { resolveDependencies } from "./resolver.js";
import type { InstalledSkill, ProviderId, SkillListItem } from "./types.js";
import { ProviderError, SkillNotFoundError } from "./providers/types.js";

/** Skills install directory under the runtime dataDir (resolved lazily). */
function installDir(): string {
  return join(resolveDataDir(), "skills");
}

/**
 * Default repositories to search for skills.
 * Can be overridden in .molly/settings.json
 */
const DEFAULT_REPOS = [
  { provider: "skillsh" as ProviderId, owner: "vercel-labs", repo: "skills" },
  { provider: "github" as ProviderId, owner: "anthropics", repo: "claude-code" },
];

/**
 * Search for a skill by name across default repositories.
 */
export async function searchSkill(query: string): Promise<SkillListItem[]> {
  const results: SkillListItem[] = [];

  for (const repo of DEFAULT_REPOS) {
    try {
      const provider = providerRegistry.get(repo.provider);
      if (!provider || !provider.search) continue;

      const matches = await provider.search({ query, limit: 10 });
      results.push(...matches);
    } catch {
      // Skip failed providers
    }
  }

  return results;
}

/**
 * Install a skill from a source or by name.
 * If source is just a name (no : prefix), search for it first.
 */
export async function installSkill(source: string, version?: string): Promise<InstalledSkill> {
  // Check if it's a simple name (no provider prefix)
  const isSimpleName = !source.includes(":") && !source.includes("/");

  let resolvedSource = source;

  if (isSimpleName) {
    // Search for the skill
    const matches = await searchSkill(source);

    if (matches.length === 0) {
      throw new SkillNotFoundError("unknown", source);
    }

    if (matches.length === 1) {
      // Auto-install the only match
      resolvedSource = matches[0].source;
    } else {
      // Multiple matches - return the list for user to choose
      const matchList = matches.map((m, i) => `${i + 1}. ${m.source} - ${m.description}`).join("\n");
      throw new ProviderError("unknown", `Multiple matches found for "${source}":\n${matchList}\n\nPlease specify the full source.`);
    }
  }

  const parsed = parseSource(resolvedSource);
  const provider = providerRegistry.getForSource(parsed);

  // Get manifest
  const manifest = await provider.getManifest(parsed);

  // Check if already installed
  const existing = await skillRegistry.get(manifest.name);
  if (existing && existing.version === manifest.version) {
    throw new ProviderError(parsed.provider, `Skill ${manifest.name} v${manifest.version} is already installed`);
  }

  // Resolve dependencies
  if (manifest.dependencies && manifest.dependencies.length > 0) {
    await resolveDependencies(manifest.dependencies);
  }

  // Download skill
  const downloaded = await provider.download(parsed, version);

  // Install to local directory
  const installPath = join(installDir(), manifest.name);
  await installFiles(installPath, downloaded.files);

  // Register in registry
  const installed: InstalledSkill = {
    name: manifest.name,
    version: manifest.version,
    provider: parsed.provider,
    source: parsed.raw,
    path: installPath,
    enabled: true,
    installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    checksum: downloaded.checksum,
  };

  await skillRegistry.register(installed);

  return installed;
}

/**
 * Uninstall a skill.
 */
export async function uninstallSkill(name: string): Promise<void> {
  const skill = await skillRegistry.get(name);
  if (!skill) {
    throw new ProviderError("unknown", `Skill not installed: ${name}`);
  }

  // Remove files
  if (existsSync(skill.path)) {
    await rm(skill.path, { recursive: true, force: true });
  }

  // Unregister
  await skillRegistry.unregister(name);
}

/**
 * Update a skill to the latest version.
 */
export async function updateSkill(name: string): Promise<InstalledSkill> {
  const skill = await skillRegistry.get(name);
  if (!skill) {
    throw new ProviderError("unknown", `Skill not installed: ${name}`);
  }

  const parsed = parseSource(skill.source);
  const provider = providerRegistry.getForSource(parsed);

  // Check for updates
  if (provider.checkUpdate) {
    const update = await provider.checkUpdate({
      source: skill.source,
      version: skill.version,
    });

    if (!update) {
      throw new ProviderError(parsed.provider, `No updates available for ${name}`);
    }

    // Reinstall with new version
    return await installSkill(skill.source, update.latestVersion);
  }

  throw new ProviderError(parsed.provider, `Provider ${parsed.provider} does not support updates`);
}

/**
 * Update all skills.
 */
export async function updateAllSkills(): Promise<{ updated: string[]; failed: string[] }> {
  const skills = await skillRegistry.getAll();
  const updated: string[] = [];
  const failed: string[] = [];

  for (const skill of skills) {
    try {
      await updateSkill(skill.name);
      updated.push(skill.name);
    } catch {
      failed.push(skill.name);
    }
  }

  return { updated, failed };
}

/**
 * Enable a skill.
 */
export async function enableSkill(name: string): Promise<void> {
  const skill = await skillRegistry.get(name);
  if (!skill) {
    throw new ProviderError("unknown", `Skill not installed: ${name}`);
  }
  await skillRegistry.enable(name);
}

/**
 * Disable a skill.
 */
export async function disableSkill(name: string): Promise<void> {
  const skill = await skillRegistry.get(name);
  if (!skill) {
    throw new ProviderError("unknown", `Skill not installed: ${name}`);
  }
  await skillRegistry.disable(name);
}

/**
 * Install files to a directory.
 */
async function installFiles(
  targetDir: string,
  files: Array<{ path: string; content: string | Buffer }>
): Promise<void> {
  // Create directory
  if (!existsSync(targetDir)) {
    await mkdir(targetDir, { recursive: true });
  }

  // Write files
  for (const file of files) {
    const filePath = join(targetDir, file.path);
    const fileDir = dirname(filePath);

    if (!existsSync(fileDir)) {
      await mkdir(fileDir, { recursive: true });
    }

    await writeFile(filePath, file.content);
  }
}
