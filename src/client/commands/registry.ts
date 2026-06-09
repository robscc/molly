import type { SlashCommand } from "../../shared/commands.js";
import type { CommandContext, CommandModule } from "./types.js";

/**
 * Client-side command registry.
 *
 * New commands (especially stateful feature commands like /workflow) register a
 * {@link CommandModule} here instead of adding a `case` to commands/index.ts and
 * a hand-written entry to shared/commands.ts. The module carries its own `meta`,
 * so autocomplete and help derive from the registry — a single source of truth.
 *
 * Existing commands can be migrated incrementally via an adapter (see
 * {@link adaptHandler}); until migrated they keep flowing through the legacy
 * switch in commands/index.ts. Both paths coexist.
 */

const registry = new Map<string, CommandModule>();

/** Register a command module under its name and any aliases. */
export function registerCommand(module: CommandModule): void {
  registry.set(module.name, module);
  module.aliases?.forEach((alias) => registry.set(alias, module));
}

/** Look up a command module by name or alias. */
export function getCommandModule(name: string): CommandModule | undefined {
  return registry.get(name);
}

/**
 * Dispatch a command to its registered module.
 * Returns true if a module handled it, false if no module is registered
 * (caller should fall back to the legacy switch / skill passthrough).
 */
export function dispatchCommand(ctx: CommandContext): boolean {
  const module = registry.get(ctx.command);
  if (!module) return false;
  void module.handle(ctx);
  return true;
}

/**
 * Metadata for all registered commands (deduped across aliases), for
 * autocomplete and help. Merge this with the static command list.
 */
export function getRegisteredCommands(): SlashCommand[] {
  const seen = new Set<CommandModule>();
  const metas: SlashCommand[] = [];
  for (const module of registry.values()) {
    if (seen.has(module)) continue;
    seen.add(module);
    metas.push(module.meta);
  }
  return metas;
}

/**
 * Wrap a legacy handler function into a {@link CommandModule}, so existing
 * commands can be registered without rewriting them.
 */
export function adaptHandler(
  name: string,
  meta: SlashCommand,
  handle: (ctx: CommandContext) => void | Promise<void>,
  aliases?: string[],
): CommandModule {
  return { name, meta, handle, aliases };
}
