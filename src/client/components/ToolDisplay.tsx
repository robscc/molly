import React, { memo } from "react";
import { Box, Text } from "ink";
import type { Message, ToolDisplayMode } from "../types.js";
import { fileLink } from "../osc8.js";

interface ToolDisplayProps {
  message: Message;
  mode: ToolDisplayMode;
  /** Session working directory; relative paths resolve against this for links. */
  cwd?: string;
}

function formatInput(input: Record<string, unknown> | undefined): string {
  if (!input) return "";
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

function str(val: unknown): string {
  return val == null ? "" : String(val);
}

/** Render a file path as a clickable OSC 8 link; never throw during render. */
function link(path: string, cwd?: string): string {
  if (!path) return path;
  try {
    return fileLink(path, cwd || ".");
  } catch {
    return path;
  }
}

function getStatusIcon(toolOutput?: string, error?: string): string {
  if (error) return "❌";
  if (toolOutput?.startsWith("⏳")) return "⏳";
  if (toolOutput) return "✓";
  return "▶";
}

// ─── Compact mode: one-line summary ───

function CompactToolDisplay({ message, cwd }: { message: Message; cwd?: string }) {
  const { toolName, toolInput, toolOutput, error } = message;

  let summary = "";
  if (toolName === "Bash" && toolInput?.command) {
    summary = `$ ${str(toolInput.command).split("\n")[0]}`;
  } else if (toolName === "Edit" && toolInput?.file_path) {
    summary = `Edit ${link(str(toolInput.file_path), cwd)}`;
  } else if (toolName === "Write" && toolInput?.file_path) {
    summary = `Write ${link(str(toolInput.file_path), cwd)}`;
  } else if (toolName === "Read" && toolInput?.file_path) {
    summary = `Read ${link(str(toolInput.file_path), cwd)}`;
  } else if (toolName === "Grep" && toolInput?.pattern) {
    summary = `Grep "${str(toolInput.pattern)}"`;
  } else if (toolName === "Glob" && toolInput?.pattern) {
    summary = `Glob ${str(toolInput.pattern)}`;
  } else {
    summary = toolName || "Tool";
  }

  const statusIcon = getStatusIcon(toolOutput, error);
  const isRunning = toolOutput?.startsWith("⏳");

  return (
    <Box flexDirection="row">
      <Text color="magenta" dimColor>
        {statusIcon}
      </Text>
      <Text color="magenta"> {summary}</Text>
      {isRunning ? <Text color="yellow"> {toolOutput}</Text> : null}
    </Box>
  );
}

// ─── Detail mode: expanded view (nested inside bubble) ───

function DetailToolDisplay({ message, cwd }: { message: Message; cwd?: string }) {
  const { toolName, toolInput, toolOutput, error } = message;
  const isRunning = toolOutput?.startsWith("⏳");
  const statusIcon = getStatusIcon(toolOutput, error);

  return (
    <Box flexDirection="column">
      {/* Tool name + status */}
      <Box>
        <Text color="magenta" dimColor>
          {statusIcon}
        </Text>
        <Text color="magenta" bold>
          {" "}
          {str(toolName || "Tool")}
        </Text>
      </Box>

      {/* Input */}
      {toolName === "Bash" && toolInput?.command ? (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="cyan">$ {str(toolInput.command)}</Text>
        </Box>
      ) : null}

      {toolName === "Edit" ? (
        <Box flexDirection="column" paddingLeft={2}>
          {toolInput?.file_path ? <Text color="blue">📄 {link(str(toolInput.file_path), cwd)}</Text> : null}
          {toolInput?.old_string ? (
            <Text color="red">  - {str(toolInput.old_string).slice(0, 100)}{str(toolInput.old_string).length > 100 ? "..." : ""}</Text>
          ) : null}
          {toolInput?.new_string ? (
            <Text color="green">  + {str(toolInput.new_string).slice(0, 100)}{str(toolInput.new_string).length > 100 ? "..." : ""}</Text>
          ) : null}
        </Box>
      ) : null}

      {toolName === "Write" && toolInput?.file_path ? (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="blue">📄 {link(str(toolInput.file_path), cwd)}</Text>
          {toolInput?.content ? (
            <Text color="gray" dimColor>  ({str(toolInput.content).split("\n").length} lines)</Text>
          ) : null}
        </Box>
      ) : null}

      {toolName === "Read" ? (
        <Box flexDirection="column" paddingLeft={2}>
          {toolInput?.file_path ? <Text color="blue">📄 {link(str(toolInput.file_path), cwd)}</Text> : null}
          {toolInput?.limit ? (
            <Text color="gray" dimColor>  lines {str(toolInput.offset || "0")}-{str(Number(toolInput.offset || 0) + Number(toolInput.limit))}</Text>
          ) : null}
        </Box>
      ) : null}

      {(toolName === "Grep" || toolName === "Glob") ? (
        <Box flexDirection="column" paddingLeft={2}>
          {toolInput?.pattern ? <Text color="yellow">🔍 {str(toolInput.pattern)}</Text> : null}
          {toolInput?.path ? <Text color="gray" dimColor>  in {link(str(toolInput.path), cwd)}</Text> : null}
        </Box>
      ) : null}

      {/* Generic input */}
      {!["Bash", "Edit", "Write", "Read", "Grep", "Glob"].includes(toolName || "") && toolInput ? (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="gray" dimColor>
            {formatInput(toolInput).slice(0, 200)}
            {formatInput(toolInput).length > 200 ? "..." : ""}
          </Text>
        </Box>
      ) : null}

      {/* Output */}
      {toolOutput && !isRunning ? (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="gray" dimColor>
            {toolOutput.length > 300 ? `${toolOutput.slice(0, 300)}...` : toolOutput}
          </Text>
        </Box>
      ) : null}

      {isRunning ? (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="yellow">{toolOutput}</Text>
        </Box>
      ) : null}

      {/* Error */}
      {error ? (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="red">{error}</Text>
        </Box>
      ) : null}
    </Box>
  );
}

function ToolDisplayInner({ message, mode, cwd }: ToolDisplayProps) {
  if (mode === "compact") {
    return <CompactToolDisplay message={message} cwd={cwd} />;
  }
  return <DetailToolDisplay message={message} cwd={cwd} />;
}

/**
 * Only re-render when tool state actually changes (output, error, name, input, mode, cwd).
 * Prevents sibling tool updates from causing unnecessary re-renders.
 */
export const ToolDisplay = memo(ToolDisplayInner, (prev, next) => {
  return (
    prev.mode === next.mode &&
    prev.cwd === next.cwd &&
    prev.message.id === next.message.id &&
    prev.message.toolName === next.message.toolName &&
    prev.message.toolOutput === next.message.toolOutput &&
    prev.message.error === next.message.error &&
    prev.message.toolInput === next.message.toolInput
  );
});
