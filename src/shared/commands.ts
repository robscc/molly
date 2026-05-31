/**
 * Centralized slash command registry.
 *
 * Single source of truth for both autocomplete (InputPrompt)
 * and execution (App.tsx). Adding a new command only requires
 * updating this file.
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
}

// ─── System commands (handled client-side in App.tsx) ───

export const SYSTEM_COMMANDS: SlashCommand[] = [
  { cmd: "/model", desc: "Switch model (e.g., /model qwen3.7-max)" },
  { cmd: "/sessions", desc: "List available sessions" },
  { cmd: "/memory", desc: "View public memory" },
  { cmd: "/compact", desc: "Compact conversation context" },
  { cmd: "/tool-mode", desc: "Toggle tool display (compact/detail)" },
  { cmd: "/skill", desc: "Manage skills (list, install, remove, enable, disable)" },
  { cmd: "/wiki", desc: "Wiki commands (search, ingest, index, list, stats)" },
  { cmd: "/clear", desc: "Clear screen" },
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
