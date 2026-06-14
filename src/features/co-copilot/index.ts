/**
 * Co-Copilot feature — client registration entry point.
 *
 * Importing this module registers the /co-copilot command (autocomplete +
 * dispatch). Server-side analysis/scheduler/routes live under server/.
 */
import { registerCommand } from "../../client/commands/registry.js";
import { coCopilotCommand } from "./client/command.js";

export * from "./protocol.js";

let registered = false;

export function registerCoCopilotFeature(): void {
  if (registered) return;
  registered = true;
  registerCommand(coCopilotCommand);
}
