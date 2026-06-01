import { generateSubcommandHelp, SKILL_SUBCOMMANDS } from "../../shared/commands.js";
import { authFetch } from "../auth.js";
import type { CommandContext } from "./types.js";
import { sysMessage, API_BASE, formatFetchError } from "./types.js";

/** /skill [list|install|remove|enable|disable] [target] */
export function handleSkill(ctx: CommandContext) {
  const { args, dispatch } = ctx;
  const action = args[0];
  const target = args[1];

  if (!action || action === "list") {
    authFetch(`${API_BASE}/api/skills`)
      .then((r) => r.json())
      .then((data: any) => {
        const skills = data.skills || [];
        if (skills.length === 0) {
          dispatch(sysMessage("No skills installed.\n\nUse `/skill install <source>` to install a skill."));
        } else {
          const list = skills.map((s: any) =>
            `  ${s.enabled ? "✓" : "✗"} ${s.name} (v${s.version}) [${s.provider}]${s.enabled ? "" : " - disabled"}`,
          ).join("\n");
          dispatch(sysMessage(`Installed Skills:\n${list}\n\nUse \`/skill enable/disable <name>\` to toggle.`));
        }
      })
      .catch((err) => dispatch(sysMessage(`Failed to list skills: ${err.message}`)));
    return;
  }

  if (action === "install" && target) {
    authFetch(`${API_BASE}/api/skills/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: target }),
    })
      .then((r) => r.json())
      .then((data: any) => {
        if (data.success) {
          dispatch(sysMessage(`✓ Installed ${data.name} v${data.version}`));
        } else {
          dispatch(sysMessage(`✗ Failed to install: ${data.error}`, true));
        }
      })
      .catch((err) => dispatch(sysMessage(`Failed to install skill: ${err.message}`, true)));
    return;
  }

  if (action === "remove" && target) {
    authFetch(`${API_BASE}/api/skills/${target}`, { method: "DELETE" })
      .then((r) => r.json())
      .then((data: any) => {
        if (data.success) {
          dispatch(sysMessage(`✓ Removed ${target}`));
        } else {
          dispatch(sysMessage(`✗ Failed to remove: ${data.error}`, true));
        }
      })
      .catch((err) => dispatch(sysMessage(`Failed to remove skill: ${err.message}`, true)));
    return;
  }

  if ((action === "enable" || action === "disable") && target) {
    authFetch(`${API_BASE}/api/skills/${target}/${action}`, { method: "POST" })
      .then((r) => r.json())
      .then((data: any) => {
        if (data.success) {
          dispatch(sysMessage(`✓ ${action === "enable" ? "Enabled" : "Disabled"} ${target}`));
        } else {
          dispatch(sysMessage(`✗ Failed to ${action}: ${data.error}`, true));
        }
      })
      .catch((err) => dispatch(sysMessage(`Failed to ${action} skill: ${err.message}`, true)));
    return;
  }

  // Unknown subcommand — show help
  dispatch(sysMessage(
    generateSubcommandHelp("/skill", SKILL_SUBCOMMANDS) +
    `\n\nSources:\n  local:./path, github:owner/repo/path, gitlab:owner/repo/path,\n  clawhub:name, skillsh:name, https://url`,
  ));
}
