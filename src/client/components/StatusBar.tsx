import React from "react";
import { Box, Text } from "ink";
import type { ConnectionStatus } from "../ws-client.js";

interface StatusBarProps {
  model: string;
  isSpectator: boolean;
  inputTokens: number;
  outputTokens: number;
  totalCost: number;
  connectionStatus?: ConnectionStatus;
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

export function StatusBar({ model, isSpectator, inputTokens, outputTokens, totalCost, connectionStatus }: StatusBarProps) {
  const status = getStatusIndicator(connectionStatus);

  return (
    <Box flexDirection="column" borderStyle="single" borderColor="gray" paddingX={1}>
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
          {isSpectator && (
            <Text color="yellow" bold>
              {" "}
              [SPECTATOR]
            </Text>
          )}
        </Box>
        <Box>
          <Text color="green">
            Tokens: {inputTokens} → {outputTokens}
          </Text>
          <Text color="yellow"> | ${totalCost.toFixed(4)}</Text>
          <Text color="gray"> │ </Text>
          <Text color="gray" dimColor>Ctrl+P dashboard</Text>
        </Box>
      </Box>
    </Box>
  );
}
