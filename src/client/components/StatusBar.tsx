import React from "react";
import { Text, useStdout } from "ink";
import stringWidth from "string-width";
import cliTruncate from "cli-truncate";
import type { ConnectionStatus } from "../ws-client.js";

interface StatusBarProps {
  model: string;
  isSpectator: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  connectionStatus?: ConnectionStatus;
  coCopilotMode?: boolean;
}

function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function getStatusParts(status?: ConnectionStatus): { sym: string; text: string } {
  if (!status) return { sym: "?", text: "unknown" };
  switch (status.type) {
    case "connected": return { sym: "✓", text: "connected" };
    case "connecting": return { sym: "⟳", text: "connecting" };
    case "reconnecting": return { sym: "⟳", text: `reconnecting (${status.attempt}/${status.maxAttempts})` };
    case "disconnected": return { sym: "✗", text: "disconnected" };
    case "failed": return { sym: "✗", text: `failed: ${status.reason}` };
    default: return { sym: "?", text: "unknown" };
  }
}

// ANSI color helpers — building one raw string lets us measure with string-width
// (wide-char aware) and truncate with cli-truncate, exactly like Ink does
// internally. JS .length is WRONG here: "返回主会话".length===5 but it occupies
// 10 terminal columns, which is what caused content to exceed the terminal,
// wrap to a second physical row, and leave ghosts on resize (Ink only erases
// the logical line count, not the wrapped physical rows).
const c = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  gray: "\x1b[90m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
};

export function StatusBar({
  model,
  isSpectator,
  inputTokens,
  outputTokens,
  cacheCreationTokens,
  cacheReadTokens,
  connectionStatus,
  coCopilotMode,
}: StatusBarProps) {
  const { stdout } = useStdout();
  const cols = stdout?.columns ?? 80;

  const { sym, text } = getStatusParts(connectionStatus);
  const stype = connectionStatus?.type ?? "unknown";
  const symCol = stype === "connected" ? c.green : stype === "disconnected" || stype === "failed" ? c.red : c.yellow;
  const pipe = coCopilotMode ? c.magenta : c.gray;
  const hasCache = cacheReadTokens > 0 || cacheCreationTokens > 0;

  const left =
    `${pipe}│${c.reset} ${symCol}${c.bold}${sym}${c.reset}${symCol} Server: ${text}${c.reset}` +
    ` ${c.gray}│${c.reset} ${c.cyan}${c.bold}Model:${c.reset} ${model || "(not set)"}` +
    (coCopilotMode ? ` ${c.magenta}${c.bold}🤝 CO-COPILOT${c.reset}` : "") +
    (isSpectator ? ` ${c.yellow}${c.bold}[SPECTATOR]${c.reset}` : "");

  const right =
    `${c.green}In ${fmtTok(inputTokens)}${c.reset} ${c.gray}→${c.reset} ${c.blue}Out ${fmtTok(outputTokens)}${c.reset}` +
    (hasCache
      ? ` ${c.gray}│${c.reset} ${c.cyan}Cache ${fmtTok(cacheReadTokens)}↓${c.reset}${c.gray}/${c.reset}${c.magenta}${fmtTok(cacheCreationTokens)}↑${c.reset}`
      : "") +
    ` ${c.gray}│${c.reset} ${c.gray}${c.dim}${coCopilotMode ? "Esc 返回主会话" : "Ctrl+P dashboard"}${c.reset} ${pipe}│${c.reset}`;

  // Measure with string-width (column-accurate). Reserve 1 col so we never reach
  // the terminal's right edge (some terminals auto-wrap when the cursor lands on
  // the final column). budget can go as low as 1 at tiny widths.
  const budget = Math.max(1, cols - 1);
  const leftW = stringWidth(left);
  const rightW = stringWidth(right);

  let line: string;
  if (leftW + 1 + rightW <= budget) {
    // Both fit: pad the gap to push `right` to the edge.
    const gap = budget - leftW - rightW;
    line = left + " ".repeat(gap) + right;
  } else if (leftW < budget) {
    // Only left fits: keep left, truncate right to remaining space.
    const rightTrunc = cliTruncate(right, budget - leftW, { position: "end" });
    line = left + rightTrunc;
  } else {
    // Even left overflows: truncate the whole thing.
    line = cliTruncate(left, budget, { position: "end" });
  }

  // Final guard: render in a Text whose content is column-bounded to < cols, so
  // Ink (which measures with string-width) never wraps it to a second row. One
  // physical row in == one physical row erased on resize == no ghosts.
  return <Text wrap="truncate-end">{line}</Text>;
}
