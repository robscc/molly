import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import type { SessionInfo } from "../../shared/protocol.js";

interface SessionSelectorProps {
  sessions: SessionInfo[];
  onSelect: (alias: string | null) => void;
  onCancel: () => void;
}

export function SessionSelector({ sessions, onSelect, onCancel }: SessionSelectorProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Sort sessions by lastActivity (most recent first)
  const sortedSessions = [...sessions].sort((a, b) => b.lastActivity - a.lastActivity);

  // Add "[New session]" option at the end
  const options = [
    ...sortedSessions.map((s) => ({ type: "session" as const, session: s })),
    { type: "new" as const },
  ];

  useInput((input, key) => {
    if (key.upArrow) {
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : options.length - 1));
    } else if (key.downArrow) {
      setSelectedIndex((prev) => (prev < options.length - 1 ? prev + 1 : 0));
    } else if (key.return) {
      const selected = options[selectedIndex];
      if (selected.type === "session") {
        onSelect(selected.session.conversationId);
      } else {
        onSelect(null); // Signal to create new session
      }
    } else if (key.escape) {
      onCancel();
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

  return (
    <Box flexDirection="column" padding={1} borderStyle="single" borderColor="cyan">
      <Box marginBottom={1}>
        <Text bold color="cyan">
          Select a session:
        </Text>
      </Box>

      <Box flexDirection="column">
        {options.map((option, index) => {
          const isSelected = index === selectedIndex;

          if (option.type === "session") {
            const session = option.session;
            const lastActive = formatRelativeTime(session.lastActivity);
            const lockIndicator = session.isLocked ? " [LOCKED]" : "";

            return (
              <Box key={session.sessionId}>
                <Text color={isSelected ? "yellow" : undefined}>
                  {isSelected ? "► " : "  "}
                </Text>
                <Text bold={isSelected} color={isSelected ? "yellow" : undefined}>
                  {session.conversationId}
                </Text>
                <Text dimColor>
                  {" "}
                  ({session.messageCount} msgs, {lastActive}){lockIndicator}
                </Text>
              </Box>
            );
          } else {
            return (
              <Box key="new">
                <Text color={isSelected ? "yellow" : undefined}>
                  {isSelected ? "► " : "  "}
                </Text>
                <Text bold={isSelected} color={isSelected ? "yellow" : "green"}>
                  [New session]
                </Text>
              </Box>
            );
          }
        })}
      </Box>

      <Box marginTop={1}>
        <Text dimColor>↑↓ navigate, Enter select, Esc cancel</Text>
      </Box>
    </Box>
  );
}
