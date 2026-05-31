import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import type { SessionInfo } from "../../shared/protocol.js";

interface SessionConflictDialogProps {
  alias: string;
  session: SessionInfo;
  onSelect: (action: "rejoin" | "new" | "cancel") => void;
}

export function SessionConflictDialog({
  alias,
  session,
  onSelect,
}: SessionConflictDialogProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  const options = [
    { action: "rejoin" as const, label: "Rejoin existing session" },
    { action: "new" as const, label: `Create new (${alias}-2)` },
    { action: "cancel" as const, label: "Cancel" },
  ];

  useInput((input, key) => {
    if (key.upArrow) {
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : options.length - 1));
    } else if (key.downArrow) {
      setSelectedIndex((prev) => (prev < options.length - 1 ? prev + 1 : 0));
    } else if (key.return) {
      onSelect(options[selectedIndex].action);
    }
  });

  const formatRelativeTime = (timestamp: number): string => {
    const now = Date.now();
    const diff = now - timestamp;
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (days > 0) return `${days}d ago`;
    if (hours > 0) return `${hours}h ago`;
    if (minutes > 0) return `${minutes}m ago`;
    return `${seconds}s ago`;
  };

  const lastActive = formatRelativeTime(session.lastActivity);

  return (
    <Box flexDirection="column" padding={1} borderStyle="single" borderColor="yellow">
      <Box marginBottom={1}>
        <Text bold color="yellow">
          Session "{alias}" exists
        </Text>
      </Box>

      <Box flexDirection="column" marginBottom={1}>
        <Box>
          <Text dimColor>· </Text>
          <Text>{session.messageCount} messages</Text>
        </Box>
        <Box>
          <Text dimColor>· </Text>
          <Text>Last: {lastActive}</Text>
        </Box>
        {session.isLocked && (
          <Box>
            <Text dimColor>· </Text>
            <Text color="red">Currently in use</Text>
          </Box>
        )}
      </Box>

      <Box flexDirection="column">
        {options.map((option, index) => {
          const isSelected = index === selectedIndex;
          return (
            <Box key={option.action}>
              <Text color={isSelected ? "yellow" : undefined}>
                {isSelected ? "► " : "  "}
              </Text>
              <Text bold={isSelected} color={isSelected ? "yellow" : undefined}>
                {option.label}
              </Text>
            </Box>
          );
        })}
      </Box>

      <Box marginTop={1}>
        <Text dimColor>↑↓ navigate, Enter select</Text>
      </Box>
    </Box>
  );
}
