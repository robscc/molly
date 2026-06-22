import { isSkillCommand } from "../../shared/commands.js";
import type { CommandContext } from "./types.js";
import { sysMessage, userMessage } from "./types.js";
import { dispatchCommand } from "./registry.js";
import {
  handleModel, handleSessions, handleMemory, handleContext,
  handleCompact, handleClear, handleHelp, handleToolMode,
  handleStopServer, handleExit, handleDashboard, handleReconnect,
} from "./system.js";
import { handleSkill } from "./skill.js";
import { handleWiki } from "./wiki.js";
import { handleMcp } from "./mcp.js";
import { handleCd } from "./cd.js";
import { handlePaste, handleAttach } from "./image.js";

/**
 * Route a slash command to its handler.
 * Called from App.tsx's handleSubmit when input starts with "/".
 *
 * Resolution order:
 *   1. Registered CommandModule (registry.ts) — new/feature commands.
 *   2. Legacy built-in switch below — existing commands.
 *   3. Skill command passthrough / unknown.
 */
export function handleCommand(ctx: CommandContext): void {
  const { command, dispatch, wsClient, state, input } = ctx;

  // 1. Registry-first: feature commands (e.g. /workflow) register here.
  if (dispatchCommand(ctx)) return;

  // 2. Legacy built-in commands.
  switch (command) {
    case "model":       return handleModel(ctx);
    case "cd":          return handleCd(ctx);
    case "sessions":    return handleSessions(ctx);
    case "memory":      return handleMemory(ctx);
    case "context":     return handleContext(ctx);
    case "compact":     return handleCompact(ctx);
    case "clear":       return handleClear(ctx);
    case "dashboard":   return handleDashboard(ctx);
    case "reconnect":   return handleReconnect(ctx);
    case "help":        return handleHelp(ctx);
    case "tool-mode":   return handleToolMode(ctx);
    case "stop-server": return handleStopServer(ctx);
    case "exit":        return handleExit();
    case "skill":       return handleSkill(ctx);
    case "wiki":        return handleWiki(ctx);
    case "mcp":         return handleMcp(ctx);
    case "paste":       return handlePaste(ctx);
    case "attach":      return handleAttach(ctx);

    // 3. Skill commands (e.g., /deep) — pass through to server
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
