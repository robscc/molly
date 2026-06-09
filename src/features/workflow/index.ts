/**
 * Workflow feature — registration entry point.
 *
 * Importing this module registers the /workflow command. Import it once from the
 * client entry so the command is available (autocomplete + dispatch).
 *
 * Server-side routing/registration lives in ws-handler + features/registry.
 */

import { registerCommand } from "../../client/commands/registry.js";
import { workflowCommand } from "./client/command.js";

export * from "./protocol.js";

let registered = false;

/** Register the workflow feature's client command (idempotent). */
export function registerWorkflowFeature(): void {
  if (registered) return;
  registered = true;
  registerCommand(workflowCommand);
}
