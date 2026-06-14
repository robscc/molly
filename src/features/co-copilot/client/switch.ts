import type { WebSocketClient } from "../../../client/ws-client.js";
import { sysMessage } from "../../../client/commands/types.js";
import { CO_COPILOT_ALIAS } from "../protocol.js";

type Dispatch = (action: { type: string; [key: string]: unknown }) => void;

/**
 * Switch the CLI from the current (main) session into the dedicated co-copilot
 * session. Stashes the previous alias so the user can switch back. Reuses the
 * existing WS join/leave + session_history mechanics — the `joined` handler
 * adopts the new alias and `session_history` repopulates the transcript.
 */
export function enterCoCopilot(
  wsClient: WebSocketClient,
  dispatch: Dispatch,
  currentAlias: string,
  currentSessionId: string,
): void {
  dispatch({ type: "ENTER_COCOPILOT", previousAlias: currentAlias });
  dispatch({ type: "CLEAR_MESSAGES" });
  if (currentSessionId) wsClient.leave(currentSessionId);
  wsClient.join(CO_COPILOT_ALIAS);
  dispatch(
    sysMessage(
      `🤝 已进入 co-copilot 协同副驾(独立会话)。输入 /co-copilot exit 或按 Esc 返回「${currentAlias}」。`,
    ),
  );
}

/** Switch back from the co-copilot session to the stashed previous session. */
export function exitCoCopilot(
  wsClient: WebSocketClient,
  dispatch: Dispatch,
  previousAlias: string | null,
  currentSessionId: string,
): void {
  const target = previousAlias || "default";
  dispatch({ type: "EXIT_COCOPILOT" });
  dispatch({ type: "CLEAR_MESSAGES" });
  if (currentSessionId) wsClient.leave(currentSessionId);
  wsClient.join(target);
  dispatch(sysMessage(`↩ 已返回主会话「${target}」。`));
}
