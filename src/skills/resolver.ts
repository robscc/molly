import { parseSource } from "./source-parser.js";
import { providerRegistry } from "./providers/index.js";
import { skillRegistry } from "./registry.js";
import type { SkillManifest } from "./types.js";

/**
 * Resolve dependencies for a skill.
 */
export async function resolveDependencies(dependencies: string[]): Promise<void> {
  const resolved = new Set<string>();
  const visited = new Set<string>();

  async function resolve(dep: string): Promise<void> {
    if (visited.has(dep)) {
      return;
    }
    visited.add(dep);

    // Check if already installed
    const installed = await skillRegistry.get(dep);
    if (installed && installed.enabled) {
      return;
    }

    // Try to resolve from default provider
    const parsed = parseSource(dep);
    const provider = providerRegistry.getForSource(parsed);

    // Get manifest to check for transitive dependencies
    const manifest = await provider.getManifest(parsed);

    // Resolve transitive dependencies
    if (manifest.dependencies && manifest.dependencies.length > 0) {
      for (const transitiveDep of manifest.dependencies) {
        await resolve(transitiveDep);
      }
    }

    resolved.add(dep);
  }

  for (const dep of dependencies) {
    await resolve(dep);
  }
}

/**
 * Check if all dependencies are satisfied.
 */
export async function checkDependencies(dependencies: string[]): Promise<{
  satisfied: string[];
  missing: string[];
}> {
  const satisfied: string[] = [];
  const missing: string[] = [];

  for (const dep of dependencies) {
    const installed = await skillRegistry.get(dep);
    if (installed && installed.enabled) {
      satisfied.push(dep);
    } else {
      missing.push(dep);
    }
  }

  return { satisfied, missing };
}

/**
 * Get dependency tree for a skill.
 */
export async function getDependencyTree(
  source: string
): Promise<Map<string, string[]>> {
  const tree = new Map<string, string[]>();
  const visited = new Set<string>();

  async function traverse(skillSource: string): Promise<void> {
    if (visited.has(skillSource)) {
      return;
    }
    visited.add(skillSource);

    const parsed = parseSource(skillSource);
    const provider = providerRegistry.getForSource(parsed);
    const manifest = await provider.getManifest(parsed);

    const deps = manifest.dependencies || [];
    tree.set(manifest.name, deps);

    for (const dep of deps) {
      await traverse(dep);
    }
  }

  await traverse(source);
  return tree;
}

/**
 * Detect circular dependencies.
 */
export async function detectCircularDependencies(
  source: string
): Promise<string[][]> {
  const cycles: string[][] = [];
  const path: string[] = [];
  const visited = new Set<string>();
  const inStack = new Set<string>();

  async function dfs(skillSource: string): Promise<void> {
    if (inStack.has(skillSource)) {
      // Found a cycle
      const cycleStart = path.indexOf(skillSource);
      if (cycleStart !== -1) {
        cycles.push([...path.slice(cycleStart), skillSource]);
      }
      return;
    }

    if (visited.has(skillSource)) {
      return;
    }

    visited.add(skillSource);
    inStack.add(skillSource);
    path.push(skillSource);

    try {
      const parsed = parseSource(skillSource);
      const provider = providerRegistry.getForSource(parsed);
      const manifest = await provider.getManifest(parsed);

      for (const dep of manifest.dependencies || []) {
        await dfs(dep);
      }
    } finally {
      path.pop();
      inStack.delete(skillSource);
    }
  }

  await dfs(source);
  return cycles;
}
