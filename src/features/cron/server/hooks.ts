/**
 * Cron — independent SDK hook scheme.
 *
 * This is deliberately separate from the interactive hooks built in
 * `src/context/hooks/build-options.ts`. A scheduled run is headless and
 * unattended, so it needs a DIFFERENT hook policy:
 *
 *  - NO memory Stop hook. Interactive sessions append the final assistant
 *    message to the shared memory pool on Stop; cron must NOT, or every
 *    scheduled run would pollute the user's long-term memory. The run result
 *    is captured by the runner into the cron run log instead.
 *
 *  - AskUserQuestion auto-denied. The interactive PreToolUse hook awaits a
 *    human answer over the WebSocket; with no client attached that would hang
 *    the run forever. Cron denies it so the agent continues without blocking.
 *
 * build-options imports buildCronHooks() and uses it in place of the
 * interactive hooks when state.profile === "cron".
 */
import type { HookInput, HookJSONOutput, Options } from "@anthropic-ai/claude-agent-sdk";

export function buildCronHooks(): Options["hooks"] {
  return {
    PreToolUse: [
      {
        matcher: "AskUserQuestion",
        hooks: [
          async (_input: HookInput): Promise<HookJSONOutput> => {
            return {
              hookSpecificOutput: {
                hookEventName: "PreToolUse",
                permissionDecision: "deny",
                permissionDecisionReason:
                  "Cron runs are non-interactive; AskUserQuestion is unavailable. Proceed with reasonable defaults.",
              },
            };
          },
        ],
      },
    ],
    // Intentionally NO Stop hook: cron must not write to the shared memory pool.
  };
}
