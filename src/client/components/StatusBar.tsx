import React from "react";
import { Box, Text } from "ink";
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

/** Compact token count (e.g. 1.2k, 3.4M). */
function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function getStatusIndicator(status?: ConnectionStatus): { symbol: string; color: string; text: string } {
  if (!status) {
    return { symbol: "?", color: "gray", text: "unknown" };
  }

  switch (status.type) {
    case "connected":
      return { symbol: "✓", color: "green", text: "connected" };
    case "connecting":
      return { symbol: "⟳", color: "yellow", text: "connecting" };
    case "reconnecting":
      return { symbol: "⟳", color: "yellow", text: `reconnecting (${status.attempt}/${status.maxAttempts})` };
    case "disconnected":
      return { symbol: "✗", color: "red", text: "disconnected" };
    case "failed":
      return { symbol: "✗", color: "red", text: `failed: ${status.reason}` };
    default:
      return { symbol: "?", color: "gray", text: "unknown" };
  }
}

export function StatusBar({ model, isSpectator, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, connectionStatus, coCopilotMode }: StatusBarProps) {
  const status = getStatusIndicator(connectionStatus);
  const hasCache = cacheReadTokens > 0 || cacheCreationTokens > 0;

  return (
    <Box flexDirection="column" borderStyle="single" borderColor={coCopilotMode ? "magenta" : "gray"} paddingX={1}>
      <Box justifyContent="space-between">
        <Box>
          <Text color={status.color} bold>
            {status.symbol}
          </Text>
          <Text color={status.color}> Server: {status.text}</Text>
          <Text color="gray"> │ </Text>
          <Text color="cyan" bold>
            Model:
          </Text>
          <Text> {model || "(not set)"}</Text>
          {coCopilotMode && (
            <Text color="magenta" bold>
              {" "}
              🤝 CO-COPILOT
            </Text>
          )}
          {isSpectator && (
            <Text color="yellow" bold>
              {" "}
              [SPECTATOR]
            </Text>
          )}
        </Box>
        <Box>
          <Text color="green">In {fmtTok(inputTokens)}</Text>
          <Text color="gray"> → </Text>
          <Text color="blue">Out {fmtTok(outputTokens)}</Text>
          {hasCache && (
            <Text>
              <Text color="gray"> │ </Text>
              <Text color="cyan">Cache {fmtTok(cacheReadTokens)}↓</Text>
              <Text color="gray">/</Text>
              <Text color="magenta">{fmtTok(cacheCreationTokens)}↑</Text>
            </Text>
          )}
          <Text color="gray"> │ </Text>
          <Text color="gray" dimColor>{coCopilotMode ? "Esc 返回主会话" : "Ctrl+P dashboard"}</Text>
        </Box>
      </Box>
    </Box>
  );
}
