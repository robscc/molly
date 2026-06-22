import { askUserQuestion } from "../../server/ask-user-manager.js";
import type { ServerMessage } from "../../shared/protocol.js";

type OnServerMessage = (msg: ServerMessage) => void;

/** Key combos that are always blocked (system-critical). */
const HARD_BLOCKLIST = new Set([
  "cmd+shift+q",
  "ctrl+alt+delete",
  "ctrl+cmd+power",
]);

/** Key combos that trigger a confirmation prompt in "dangerous" mode. */
const SOFT_BLOCKLIST_PATTERNS = [
  /^cmd\+q$/i,               // Quit app
  /^cmd\+w$/i,               // Close window
  /^cmd\+option\+esc$/i,     // Force Quit dialog
  /^ctrl\+c$/i,              // SIGINT (could kill running process)
];

type RequireConfirmation = "always" | "dangerous" | "never";

export function isHardBlocked(key: string, modifiers: string[]): boolean {
  const combo = [...modifiers.map((m) => m.toLowerCase()), key.toLowerCase()].join("+");
  return HARD_BLOCKLIST.has(combo);
}

function isDangerousCombo(key: string, modifiers: string[]): boolean {
  const combo = [...modifiers.map((m) => m.toLowerCase()), key.toLowerCase()].join("+");
  return SOFT_BLOCKLIST_PATTERNS.some((p) => p.test(combo));
}

/** Returns true if the action should proceed (allowed). */
export async function guardAction(
  toolName: string,
  params: Record<string, unknown>,
  requireConfirmation: RequireConfirmation,
  extraBlocklist: string[],
  onServerMessage: OnServerMessage,
  sessionId: string,
): Promise<{ allowed: boolean; reason?: string }> {
  // Hard block for key combos
  if (toolName === "cu_key") {
    const key = String(params.key ?? "");
    const mods = Array.isArray(params.modifiers) ? (params.modifiers as string[]) : [];
    if (isHardBlocked(key, mods)) {
      return { allowed: false, reason: `Key combo is blocked: ${[...mods, key].join("+")}` };
    }
    // Check user-configured extra blocklist
    const combo = [...mods.map((m) => m.toLowerCase()), key.toLowerCase()].join("+");
    if (extraBlocklist.some((b) => b.toLowerCase() === combo)) {
      return { allowed: false, reason: `Key combo is on your blocklist: ${combo}` };
    }
    if (requireConfirmation === "dangerous" && isDangerousCombo(key, mods)) {
      return await askConfirmation(toolName, params, onServerMessage, sessionId);
    }
  }

  if (requireConfirmation === "always") {
    return await askConfirmation(toolName, params, onServerMessage, sessionId);
  }

  return { allowed: true };
}

async function askConfirmation(
  toolName: string,
  params: Record<string, unknown>,
  onServerMessage: OnServerMessage,
  sessionId: string,
): Promise<{ allowed: boolean; reason?: string }> {
  try {
    const summary = JSON.stringify(params, null, 2).slice(0, 200);
    const { answers } = await askUserQuestion(
      [
        {
          question: `Allow Computer Use action \`${toolName}\`?\n\`\`\`\n${summary}\n\`\`\``,
          header: "CU Confirm",
          options: [
            { label: "Allow", description: "Execute this action" },
            { label: "Deny", description: "Block this action" },
          ],
          multiSelect: false,
        },
      ],
      `cu-guard-${Date.now()}`,
      (req) => onServerMessage({ type: "ask_user_question", sessionId, request: req }),
      30_000,
    );
    const decision = Object.values(answers)[0];
    return decision === "Allow"
      ? { allowed: true }
      : { allowed: false, reason: "User denied the action" };
  } catch {
    return { allowed: false, reason: "Confirmation timed out — action blocked" };
  }
}
