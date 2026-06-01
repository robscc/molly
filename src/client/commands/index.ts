import { isSkillCommand } from "../../shared/commands.js";
import type { CommandContext } from "./types.js";
import { sysMessage, userMessage } from "./types.js";
import {
  handleModel, handleSessions, handleMemory, handleContext,
  handleCompact, handleClear, handleHelp, handleToolMode,
  handleStopServer, handleExit, handleDashboard,
} from "./system.js";
import { handleSkill } from "./skill.js";
import { handleWiki } from "./wiki.js";
import { handlePaste, handleAttach } from "./image.js";

/**
 * Route a slash command to its handler.
 * Called from App.tsx's handleSubmit when input starts with "/".
 */
export function handleCommand(ctx: CommandContext): void {
  const { command, args, dispatch, wsClient, state, input } = ctx;

  switch (command) {
    case "model":       return handleModel(ctx);
    case "sessions":    return handleSessions(ctx);
    case "memory":      return handleMemory(ctx);
    case "context":     return handleContext(ctx);
    case "compact":     return handleCompact(ctx);
    case "clear":       return handleClear(ctx);
    case "dashboard":   return handleDashboard(ctx);
    case "help":        return handleHelp(ctx);
    case "tool-mode":   return handleToolMode(ctx);
    case "stop-server": return handleStopServer(ctx);
    case "exit":        return handleExit();
    case "skill":       return handleSkill(ctx);
    case "wiki":        return handleWiki(ctx);
    case "paste":       return handlePaste(ctx);
    case "attach":      return handleAttach(ctx);

    // Skill commands (e.g., /deep) — pass through to server
    case "deep":
    default:
      if (isSkillCommand(input)) {
        dispatch(userMessage(input));
        dispatch({ type: "SET_PROCESSING", isProcessing: true });
        wsClient.sendMessage(state.sessionId, input, state.currentModel);
      } else {
        dispatch(sysMessage(`Unknown command: /${command}`));
      }
  }
}
