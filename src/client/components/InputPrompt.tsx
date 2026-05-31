import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import { ALL_COMMANDS, type SlashCommand } from "../../shared/commands.js";

interface InputPromptProps {
  onSubmit: (input: string) => void;
  isDisabled: boolean;
  /** When disabled, show this reason text instead of the input */
  disabledReason?: string;
  /** Input history from session messages (user messages), used for ↑/↓ navigation */
  initialHistory?: string[];
  /** Extra slash commands to add to autocomplete (e.g., dynamically loaded from skills) */
  extraCommands?: SlashCommand[];
}

export function InputPrompt({ onSubmit, isDisabled, disabledReason, initialHistory, extraCommands }: InputPromptProps) {
  const [value, setValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [tempInput, setTempInput] = useState("");

  // Merge built-in commands with any extra commands passed in
  const commands = extraCommands
    ? [...ALL_COMMANDS, ...extraCommands]
    : ALL_COMMANDS;

  // Use external history directly (derived from session messages in App)
  const history = initialHistory ?? [];

  const isSlashMode = value.startsWith("/") && !value.includes(" ");
  const filteredCommands = isSlashMode
    ? commands.filter((c) => c.cmd.startsWith(value.toLowerCase()))
    : [];

  // Only handle keyboard when NOT disabled
  useInput((input, key) => {
    if (isDisabled) return;

    // Handle history navigation (only when not in slash command mode or when no slash commands match)
    if (!isSlashMode || filteredCommands.length === 0) {
      if (key.upArrow) {
        if (history.length > 0 && historyIndex < history.length - 1) {
          // Save current input when first pressing up
          if (historyIndex === -1) {
            setTempInput(value);
          }
          const newIndex = historyIndex + 1;
          setHistoryIndex(newIndex);
          setValue(history[history.length - 1 - newIndex]);
        }
      } else if (key.downArrow) {
        if (historyIndex > 0) {
          const newIndex = historyIndex - 1;
          setHistoryIndex(newIndex);
          setValue(history[history.length - 1 - newIndex]);
        } else if (historyIndex === 0) {
          // Return to the original input
          setHistoryIndex(-1);
          setValue(tempInput);
          setTempInput("");
        }
      }
    }

    // Handle slash command navigation
    if (isSlashMode && filteredCommands.length > 0) {
      if (key.upArrow) {
        setSelectedIndex((prev) =>
          prev > 0 ? prev - 1 : filteredCommands.length - 1
        );
      } else if (key.downArrow) {
        setSelectedIndex((prev) =>
          prev < filteredCommands.length - 1 ? prev + 1 : 0
        );
      } else if (key.tab) {
        setValue(filteredCommands[selectedIndex].cmd + " ");
      }
    }

    if (key.escape) {
      setValue("");
      setSelectedIndex(0);
      setHistoryIndex(-1);
      setTempInput("");
    }
  }, { isActive: !isDisabled });

  const handleSubmit = (input: string) => {
    if (!input.trim() || isDisabled) return;

    // Reset history navigation (history is managed externally via initialHistory)
    setHistoryIndex(-1);
    setTempInput("");

    if (isSlashMode && filteredCommands.length > 0) {
      const selected = filteredCommands[selectedIndex];
      const parts = input.split(" ");
      if (parts.length === 1) {
        onSubmit(selected.cmd);
      } else {
        onSubmit(input);
      }
      setValue("");
      setSelectedIndex(0);
      return;
    }

    onSubmit(input);
    setValue("");
    setSelectedIndex(0);
  };

  return (
    <Box flexDirection="column" marginTop={1}>
      {/* Slash command suggestions (only when active) */}
      {!isDisabled && isSlashMode && filteredCommands.length > 0 && (
        <Box flexDirection="column" marginBottom={1} borderStyle="single" borderColor="gray" paddingX={1}>
          {filteredCommands.map((cmd, idx) => (
            <Box key={cmd.cmd}>
              <Text color={idx === selectedIndex ? "cyan" : "gray"}>
                {idx === selectedIndex ? "► " : "  "}
              </Text>
              <Text color={idx === selectedIndex ? "white" : "gray"} bold={idx === selectedIndex}>
                {cmd.cmd}
              </Text>
              <Text color="gray" dimColor>
                {" "}
                — {cmd.desc}
              </Text>
            </Box>
          ))}
          <Box marginTop={1}>
            <Text dimColor italic>
              ↑↓ navigate, Tab complete, Enter submit
            </Text>
          </Box>
        </Box>
      )}

      {/* Input field or disabled indicator */}
      {isDisabled ? (
        <Box>
          <Text color="gray" dimColor italic>
            ⏳ {disabledReason || "Waiting..."}
          </Text>
        </Box>
      ) : (
        <Box>
          <Text color="blue" bold>
            You:
          </Text>
          <Box marginLeft={1}>
            <TextInput
              value={value}
              onChange={(v) => {
                setValue(v);
                setSelectedIndex(0);
              }}
              onSubmit={handleSubmit}
              placeholder="Type your message... (/ for commands)"
            />
          </Box>
        </Box>
      )}
    </Box>
  );
}
