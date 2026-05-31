import React, { useState, useEffect, memo } from "react";
import { Box, Text } from "ink";

interface ThinkingIndicatorProps {
  isThinking: boolean;
  toolName?: string;
}

/**
 * Simple animated dots that re-renders only itself,
 * not the entire component tree. Updates every 400ms.
 */
const Dots = memo(function Dots() {
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setFrame((f) => (f + 1) % 4);
    }, 400);
    return () => clearInterval(timer);
  }, []);

  const dots = ".".repeat(frame) + " ".repeat(3 - frame);
  return <Text>{dots}</Text>;
});

export function ThinkingIndicator({ isThinking, toolName }: ThinkingIndicatorProps) {
  if (!isThinking && !toolName) return null;

  if (toolName) {
    return (
      <Box marginBottom={1}>
        <Text color="magenta">●</Text>
        <Text color="magenta" bold>
          {" "}Executing {toolName}
        </Text>
        <Dots />
      </Box>
    );
  }

  return (
    <Box marginBottom={1}>
      <Text color="green">●</Text>
      <Text color="green" dimColor>
        {" "}Thinking
      </Text>
      <Dots />
    </Box>
  );
}
