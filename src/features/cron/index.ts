/**
 * Cron feature — client registration entry point.
 *
 * Importing this module registers the /cron command (autocomplete + dispatch).
 * Server-side scheduler/runner/routes live under server/.
 */
import { registerCommand } from "../../client/commands/registry.js";
import { cronCommand } from "./client/command.js";

export * from "./protocol.js";

let registered = false;

export function registerCronFeature(): void {
  if (registered) return;
  registered = true;
  registerCommand(cronCommand);
}
