/**
 * Auto-generate slash command reference documentation from commands.ts.
 *
 * Outputs a markdown fragment that can be:
 *   - Pasted into CLAUDE.md
 *   - Included in other docs
 *   - Used as standalone reference
 *
 * Usage: npx tsx scripts/generate-command-docs.ts
 */

import {
  SYSTEM_COMMANDS,
  SKILL_COMMANDS,
  ALL_COMMANDS,
  type SlashCommand,
  type SubCommandDef,
} from "../src/shared/commands.js";

function renderSubcommandTable(cmd: string, subs: SubCommandDef[]): string {
  const rows = subs.map((sub) => {
    const usage = sub.usage ? ` ${sub.usage}` : "";
    return `| \`${cmd} ${sub.name}${usage}\` | ${sub.desc} |`;
  });
  return [
    "| Subcommand | Action |",
    "|------------|--------|",
    ...rows,
  ].join("\n");
}

function renderCommandTable(commands: SlashCommand[], header: string): string {
  const rows = commands.map((cmd) => {
    return `| \`${cmd.cmd}\` | ${cmd.desc} |`;
  });
  return [
    `### ${header}`,
    "",
    "| Command | Description |",
    "|---------|-------------|",
    ...rows,
  ].join("\n");
}

function generate(): string {
  const lines: string[] = [];

  lines.push("# Slash Command Reference");
  lines.push("");
  lines.push("> Auto-generated from `src/shared/commands.ts`. Do not edit manually.");
  lines.push(">");
  lines.push("> Run `npm run docs:commands` to regenerate.");
  lines.push("");

  // System commands
  lines.push(renderCommandTable(SYSTEM_COMMANDS, "System Commands"));
  lines.push("");

  // Skill commands (pass-through)
  lines.push(renderCommandTable(SKILL_COMMANDS, "Skill Commands (Pass-through)"));
  lines.push("");

  // Subcommand details
  lines.push("---");
  lines.push("");
  lines.push("## Subcommand Details");
  lines.push("");

  for (const cmd of ALL_COMMANDS) {
    if (cmd.subcommands && cmd.subcommands.length > 0) {
      lines.push(`### \`${cmd.cmd}\``);
      lines.push("");
      lines.push(cmd.desc);
      lines.push("");
      lines.push(renderSubcommandTable(cmd.cmd, cmd.subcommands));
      lines.push("");
    }
  }

  return lines.join("\n");
}

// ─── Main ─────────────────────────────────────────────────────────────

import * as fs from "node:fs";
import * as path from "node:path";

const OUTPUT = path.resolve(import.meta.dirname, "../docs/slash-commands.md");

function main() {
  console.log("📖 Generating slash command reference...");

  const docsDir = path.dirname(OUTPUT);
  if (!fs.existsSync(docsDir)) {
    fs.mkdirSync(docsDir, { recursive: true });
  }

  const markdown = generate();
  fs.writeFileSync(OUTPUT, markdown, "utf-8");

  console.log(`  ✓ Written to ${path.relative(process.cwd(), OUTPUT)}`);
  console.log(`  ${markdown.split("\n").length} lines, ${ALL_COMMANDS.length} commands`);
}

main();
