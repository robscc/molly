import React, { useState, useEffect, useRef } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import { ALL_COMMANDS, type SlashCommand } from "../../shared/commands.js";
import type { AttachedImage } from "../clipboard.js";
import { formatFileSize, clipboardHasImage } from "../clipboard.js";

interface InputPromptProps {
  onSubmit: (input: string) => void;
  isDisabled: boolean;
  /** When disabled, show this reason text instead of the input */
  disabledReason?: string;
  /** Input history from session messages (user messages), used for ↑/↓ navigation */
  initialHistory?: string[];
  /** Extra slash commands to add to autocomplete (e.g., dynamically loaded from skills) */
  extraCommands?: SlashCommand[];
  /** Attached images to show in the input area */
  attachments?: AttachedImage[];
  /** Called when user presses Escape to clear attachments */
  onClearAttachments?: () => void;
  /** Called when user triggers paste (Ctrl+V or auto-detect) */
  onPaste?: () => void;
  /** Whether a query is currently processing (used to enable interrupt via Escape) */
  isProcessing?: boolean;
  /** Called when user presses Escape or Ctrl+C during processing to interrupt the query */
  onInterrupt?: () => void;
}

/** How often to poll clipboard for new images (ms). Only active on macOS. */
const CLIPBOARD_POLL_INTERVAL = 3000;

export function InputPrompt({ onSubmit, isDisabled, disabledReason, initialHistory, extraCommands, attachments, onClearAttachments, onPaste, isProcessing, onInterrupt }: InputPromptProps) {
  const [value, setValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [tempInput, setTempInput] = useState("");
  const [clipboardImageHint, setClipboardImageHint] = useState(false);

  const attachmentCount = attachments?.length ?? 0;
  const lastPolledWithAttachments = useRef(attachmentCount);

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

  // ─── Clipboard polling ───
  // On macOS, periodically check if clipboard has an image.
  // Shows a hint so user knows they can Ctrl+V to paste.
  useEffect(() => {
    if (process.platform !== "darwin") return;

    let active = true;
    const poll = async () => {
      if (!active) return;
      // Don't poll if there are already attachments
      if (attachmentCount > 0) {
        setClipboardImageHint(false);
        return;
      }
      try {
        const has = await clipboardHasImage();
        if (active) setClipboardImageHint(has);
      } catch {
        // Silently ignore errors
      }
    };

    poll();
    const timer = setInterval(poll, CLIPBOARD_POLL_INTERVAL);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [attachmentCount]);

  // Clear clipboard hint when attachments are added
  useEffect(() => {
    if (attachmentCount > 0) {
      setClipboardImageHint(false);
    }
  }, [attachmentCount]);

  // Only handle keyboard when NOT disabled
  useInput((input, key) => {
    if (isDisabled) return;

    // Ctrl+V: paste image from clipboard
    if (key.ctrl && input.toLowerCase() === "v") {
      if (onPaste) {
        onPaste();
        setClipboardImageHint(false);
      }
      return;
    }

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
      if (onClearAttachments && attachments && attachments.length > 0) {
        onClearAttachments();
      }
    }
  }, { isActive: !isDisabled });

  // Handle Escape/Ctrl+C during processing to interrupt the current query
  useInput((_input, key) => {
    if (key.escape || (key.ctrl && _input.toLowerCase() === "c")) {
      if (onInterrupt) {
        onInterrupt();
      }
    }
  }, { isActive: !!isProcessing });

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

      {/* Clipboard image detected hint */}
      {clipboardImageHint && !isDisabled && attachmentCount === 0 && (
        <Box marginBottom={1} paddingX={1}>
          <Text color="green" bold>📋 </Text>
          <Text color="green">Image detected in clipboard — press </Text>
          <Text color="white" bold>Ctrl+V</Text>
          <Text color="green"> to attach</Text>
        </Box>
      )}

      {/* Attached images indicator */}
      {attachments && attachments.length > 0 && (
        <Box flexDirection="column" marginBottom={1} borderStyle="single" borderColor="yellow" paddingX={1}>
          <Text color="yellow" bold>📎 Attachments:</Text>
          {attachments.map((img, i) => (
            <Text key={i} color="yellow">
              {"  "}🖼️  {img.fileName} ({formatFileSize(img.size)})
            </Text>
          ))}
          <Text dimColor italic>
            Type your message and press Enter to send. Escape to clear attachments.
          </Text>
        </Box>
      )}

      {/* Input field or disabled indicator */}
      {isDisabled ? (
        <Box>
          <Text color="gray" dimColor italic>
            ⏳ {disabledReason || "Waiting..."}
          </Text>
          {isProcessing && (
            <Text color="yellow" dimColor italic>
              {" "}(press Esc to interrupt)
            </Text>
          )}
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
              placeholder={
                attachmentCount > 0
                  ? "Type your message (with image) and press Enter..."
                  : "Type your message... (/ for commands, Ctrl+V to paste image)"
              }
            />
          </Box>
        </Box>
      )}
    </Box>
  );
}
