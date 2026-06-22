/**
 * Centralized slash command registry.
 *
 * Single source of truth for autocomplete (InputPrompt),
 * execution (App.tsx), and documentation generation.
 * Adding a new command only requires updating this file.
 */

export interface SlashCommand {
  /** Command name without slash (e.g., "model", "deep") */
  cmd: string;
  /** Human-readable description for autocomplete panel */
  desc: string;
  /**
   * Whether this command is a "skill command" that passes through to the model
   * rather than being handled client-side. Skill commands are sent as-is to the server.
   */
  isSkillCommand?: boolean;
  /**
   * The skill name in the registry that this command depends on.
   * Used by the server to check if the skill is installed before forwarding.
   */
  skillName?: string;
  /** Subcommands (e.g., /wiki search, /skill install) */
  subcommands?: SubCommandDef[];
}

export interface SubCommandDef {
  /** Subcommand name (e.g., "search", "list") */
  name: string;
  /** Usage pattern after the subcommand (e.g., "<query>", "<path>") */
  usage?: string;
  /** Human-readable description */
  desc: string;
}

// ─── Wiki subcommands ───

export const WIKI_SUBCOMMANDS: SubCommandDef[] = [
  { name: "search", usage: "<query>", desc: "Search wiki entries" },
  { name: "list", desc: "List all wiki pages" },
  { name: "stats", desc: "Show wiki statistics" },
  { name: "index", desc: "Rebuild wiki index" },
  { name: "ingest", usage: "<path>", desc: "Compile single document to wiki" },
  { name: "build", desc: "Build wiki from all documents in vault" },
  { name: "graph", usage: "[title|tag:<tag>|--related]", desc: "Generate Mermaid link graph" },
  { name: "related", usage: "<title>", desc: "Find auto-discovered related pages" },
  { name: "discover", desc: "Run global association discovery scan" },
  { name: "backlinks", usage: "<title>", desc: "Show pages linking to a page" },
  { name: "orphans", desc: "Show pages with no incoming links" },
  { name: "history", usage: "[path]", desc: "Show git version history" },
  { name: "diff", usage: "<path> <hash1> [hash2]", desc: "Show diff between versions" },
];

// ─── Skill subcommands ───

export const SKILL_SUBCOMMANDS: SubCommandDef[] = [
  { name: "list", desc: "List installed skills" },
  { name: "install", usage: "<source>", desc: "Install a skill" },
  { name: "remove", usage: "<name>", desc: "Remove an installed skill" },
  { name: "enable", usage: "<name>", desc: "Enable a disabled skill" },
  { name: "disable", usage: "<name>", desc: "Disable an installed skill" },
  { name: "info", usage: "<name>", desc: "Show skill details" },
  { name: "update", usage: "<name>", desc: "Update a skill to latest version" },
];

// ─── System commands (handled client-side in App.tsx) ───

export const SYSTEM_COMMANDS: SlashCommand[] = [
  { cmd: "/model", desc: "Switch model (e.g., /model qwen3.7-max)" },
  { cmd: "/cd", desc: "Change agent working directory (e.g., /cd ../proj)" },
  { cmd: "/sessions", desc: "List available sessions" },
  { cmd: "/memory", desc: "View public memory" },
  { cmd: "/context", desc: "Show context usage breakdown" },
  { cmd: "/compact", desc: "Compact conversation context" },
  { cmd: "/tool-mode", desc: "Toggle tool display (compact/detail)" },
  { cmd: "/skill", desc: "Manage skills (list, install, remove, enable, disable)", subcommands: SKILL_SUBCOMMANDS },
  { cmd: "/wiki", desc: "Wiki commands (search, ingest, index, list, stats)", subcommands: WIKI_SUBCOMMANDS },
  { cmd: "/mcp", desc: "List MCP servers and connection status" },
  { cmd: "/paste", desc: "Paste image from clipboard" },
  { cmd: "/attach", desc: "Attach a local image file", subcommands: [{ name: "<path>", desc: "Path to image file" }] },
  { cmd: "/clear", desc: "Clear screen" },
  { cmd: "/dashboard", desc: "Open admin dashboard (or press Ctrl+P)" },
  { cmd: "/reconnect", desc: "Reconnect to server (use after connection failed)" },
  { cmd: "/help", desc: "Show help" },
  { cmd: "/stop-server", desc: "Stop server and exit" },
  { cmd: "/exit", desc: "Exit CLI (server keeps running)" },
];

// ─── Skill commands (passed through to the model as-is) ───
// These are sent to the server for the LLM to handle via skills.

export const SKILL_COMMANDS: SlashCommand[] = [
  { cmd: "/deep", desc: "Deep research on a topic (multi-source investigation)", isSkillCommand: true, skillName: "deep-research" },
];

/** All commands available for autocomplete */
export const ALL_COMMANDS: SlashCommand[] = [...SYSTEM_COMMANDS, ...SKILL_COMMANDS];

/**
 * Check if a command string (with leading slash) is a skill command
 * that should be passed through to the server.
 */
export function isSkillCommand(input: string): boolean {
  const cmd = input.trim().split(/\s+/)[0];
  return SKILL_COMMANDS.some((c) => c.cmd === cmd);
}

/**
 * Generate formatted help text for a command's subcommands.
 * Used by App.tsx to display subcommand help (e.g., /wiki, /skill).
 *
 * @param command - The parent command (e.g., "/wiki")
 * @param subcommands - Array of subcommand definitions
 * @returns Formatted help string with aligned columns
 */
export function generateSubcommandHelp(
  command: string,
  subcommands: SubCommandDef[],
): string {
  const lines = subcommands.map((sub) => {
    const usage = sub.usage ? ` ${sub.usage}` : "";
    return `${command} ${sub.name}${usage}`;
  });
  const maxLen = Math.max(...lines.map((l) => l.length));
  const header = `${command.slice(1)} commands:`;
  const body = subcommands
    .map((sub, i) => `  ${lines[i].padEnd(maxLen + 2)}${sub.desc}`)
    .join("\n");
  return `${header}\n${body}`;
}

/**
 * Find the subcommand definitions for a given parent command.
 */
export function getSubcommands(cmd: string): SubCommandDef[] | undefined {
  const full = ALL_COMMANDS.find((c) => c.cmd === cmd);
  return full?.subcommands;
}
