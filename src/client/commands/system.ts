import { ALL_COMMANDS } from "../../shared/commands.js";
import { authFetch } from "../auth.js";
import type { CommandContext } from "./types.js";
import { sysMessage, API_BASE, formatFetchError } from "./types.js";

/** /model [name] */
export function handleModel(ctx: CommandContext) {
  const { args, dispatch, wsClient, state } = ctx;
  if (args[0]) {
    wsClient.setModel(args[0]);
  } else {
    dispatch(sysMessage(
      `Current model: ${state.currentModel}\nAvailable: ${state.availableModels.join(", ")}`,
    ));
  }
}

/** /sessions */
export function handleSessions(ctx: CommandContext) {
  const { dispatch } = ctx;
  authFetch(`${API_BASE}/api/sessions`)
    .then((r) => r.json())
    .then((data: any) => {
      const list = data.sessions.map((s: any) =>
        `  ${s.sessionId} (${new Date(s.lastActivity).toLocaleString()}) [${s.messageCount} msgs]${s.isLocked ? " [LOCKED]" : ""}`,
      ).join("\n");
      dispatch(sysMessage(`Sessions:\n${list || "  (none)"}`));
    })
    .catch((err) => dispatch(sysMessage(`Failed to list sessions: ${err.message}`)));
}

/** /memory */
export function handleMemory(ctx: CommandContext) {
  const { dispatch } = ctx;
  authFetch(`${API_BASE}/api/memory`)
    .then((r) => r.json())
    .then((data: any) => {
      dispatch(sysMessage(
        data.content ? `## Public Memory\n\n${data.content}` : "Public memory is empty.",
      ));
    })
    .catch((err) => dispatch(sysMessage(`Failed to read memory: ${err.message}`)));
}

/** /context */
export function handleContext(ctx: CommandContext) {
  const { dispatch, state } = ctx;
  const params = new URLSearchParams({
    sessionId: state.sessionId,
    conversationId: state.sessionAlias,
    model: state.currentModel,
  });
  authFetch(`${API_BASE}/api/context?${params}`)
    .then((r) => r.json())
    .then((data: any) => {
      if (data.error) {
        dispatch(sysMessage(`Context error: ${data.error}`));
        return;
      }

      const { model, contextWindow, categories, totalEstimated, usagePercent, suggestions, lastUsage } = data;
      const windowStr = contextWindow >= 1_000_000
        ? `${(contextWindow / 1_000_000).toFixed(0)}M`
        : `${(contextWindow / 1_000).toFixed(0)}k`;
      const totalStr = totalEstimated >= 1_000
        ? `${(totalEstimated / 1_000).toFixed(1)}k`
        : String(totalEstimated);

      const barLen = 30;
      const filled = Math.round((usagePercent / 100) * barLen);
      const bar = "█".repeat(filled) + "░".repeat(barLen - filled);
      const barColor = usagePercent > 80 ? "🔴" : usagePercent > 50 ? "🟡" : "🟢";

      const maxLabelLen = Math.max(...categories.map((c: any) => c.label.length));
      const catLines = categories.map((c: any) => {
        const label = c.label.padEnd(maxLabelLen);
        const tokens = c.tokens >= 1_000 ? `${(c.tokens / 1_000).toFixed(1)}k` : String(c.tokens);
        const pct = totalEstimated > 0 ? ((c.tokens / totalEstimated) * 100).toFixed(1) : "0.0";
        const itemInfo = c.items !== undefined ? ` (${c.items} items)` : "";
        return `  ${label}  ${tokens.padStart(8)} tokens  (${pct.padStart(5)}%)${itemInfo}`;
      }).join("\n");

      const suggestionLines = suggestions.map((s: string) => `  • ${s}`).join("\n");

      let usageLine = "";
      if (lastUsage && lastUsage.inputTokens > 0) {
        const inputStr = lastUsage.inputTokens >= 1_000 ? `${(lastUsage.inputTokens / 1_000).toFixed(1)}k` : String(lastUsage.inputTokens);
        const outputStr = lastUsage.outputTokens >= 1_000 ? `${(lastUsage.outputTokens / 1_000).toFixed(1)}k` : String(lastUsage.outputTokens);
        usageLine = `\n\nActual usage (last query):\n  Input: ${inputStr} tokens → Output: ${outputStr} tokens`;
      }

      dispatch(sysMessage([
        `Context Usage`, ``,
        `${barColor} ${model} · ${totalStr}/${windowStr} tokens (${usagePercent.toFixed(1)}%)`,
        `[${bar}]`, ``,
        catLines,
        `───────────────────────────────────────────────`,
        `Total estimated: ${totalStr} tokens (${usagePercent.toFixed(1)}% of ${windowStr})`,
        usageLine, ``,
        `Suggestions:`, suggestionLines,
      ].join("\n")));
    })
    .catch((err) => dispatch(sysMessage(`Failed to get context: ${formatFetchError(err)}`)));
}

/** /compact */
export function handleCompact(ctx: CommandContext) {
  ctx.dispatch(sysMessage("Context compaction is handled automatically by the SDK."));
}

/** /clear — clear the visible transcript AND reset the server session so the
 *  next message starts a fresh SDK session (does not resume the old transcript). */
export function handleClear(ctx: CommandContext) {
  ctx.dispatch({ type: "CLEAR_MESSAGES" });
  ctx.wsClient.resetSession(ctx.state.sessionId);
  ctx.dispatch(sysMessage("Context cleared. Started a fresh session."));
}

/** /dashboard — toggle the admin dashboard panel */
export function handleDashboard(ctx: CommandContext) {
  ctx.dispatch({ type: "SET_DASHBOARD", show: true });
}

/** /help */
export function handleHelp(ctx: CommandContext) {
  const helpText = ALL_COMMANDS.map((c) => {
    const padded = (c.cmd + " ").padEnd(20);
    const marker = c.isSkillCommand ? " ⚡" : "";
    return `  ${padded} ${c.desc}${marker}`;
  }).join("\n");
  ctx.dispatch(sysMessage(`Commands:\n${helpText}\n\n  ⚡ = skill command (processed by AI)`));
}

/** /tool-mode [mode] */
export function handleToolMode(ctx: CommandContext) {
  const { args, dispatch, state } = ctx;
  const mode = args[0];
  if (!mode) {
    dispatch(sysMessage(`Current tool mode: ${state.toolMode}\nAvailable: compact, detail`));
  } else if (mode === "compact" || mode === "detail") {
    dispatch({ type: "SET_TOOL_MODE", toolMode: mode });
    dispatch(sysMessage(`Tool display mode set to: ${mode}`));
  } else {
    dispatch(sysMessage(`Invalid tool mode: ${mode}. Use 'compact' or 'detail'.`));
  }
}

/** /stop-server */
export function handleStopServer(ctx: CommandContext) {
  const { dispatch } = ctx;
  authFetch(`${API_BASE}/api/shutdown`, { method: "POST" })
    .then(() => {
      dispatch(sysMessage("Server shutdown requested"));
      setTimeout(() => process.exit(0), 500);
    })
    .catch((err) => dispatch(sysMessage(`Failed to stop server: ${err.message}`)));
}

/** /reconnect — reset reconnect counter and re-establish connection */
export function handleReconnect(ctx: CommandContext) {
  const { dispatch, wsClient } = ctx;
  dispatch(sysMessage("Reconnecting to server..."));
  wsClient.reconnect();
}

/** /exit */
export function handleExit() {
  process.exit(0);
}
