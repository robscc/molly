import React, { memo } from "react";
import { Box, Text, Transform, useStdout } from "ink";
import type { Message, ToolDisplayMode } from "../types.js";
import { ToolDisplay } from "./ToolDisplay.js";
import { renderMarkdown } from "../markdown.js";

// ─── Filler line that grows with terminal width ───

function HRule({ color, char = "─", prefix = 0 }: { color: string; char?: string; prefix?: number }) {
  const { stdout } = useStdout();
  // -1 ensures we never reach the terminal edge and trigger line wrap. The
  // truncate-end wrap is a backstop: even if `prefix` under-counts the label
  // width, Ink truncates rather than letting the row wrap to a 2nd physical
  // line (which would ghost on terminal shrink, since Ink's eraseLines only
  // clears the logical line count).
  const cols = stdout?.columns ?? 80;
  const len = Math.max(1, cols - prefix - 1);
  return (
    <Text color={color} dimColor wrap="truncate-end">
      {char.repeat(len)}
    </Text>
  );
}

// ─── MessageDisplay (system messages) ───

interface MessageDisplayProps {
  message: Message;
  toolMode?: ToolDisplayMode;
  /** Session cwd, threaded to ToolDisplay so relative paths link correctly. */
  cwd?: string;
}

export const MessageDisplay = memo(function MessageDisplay({ message, toolMode = "compact", cwd }: MessageDisplayProps) {
  if (message.role === "system") {
    return (
      <Box flexDirection="column" marginTop={1} marginBottom={1}>
        {message.isError ? (
          <Text color="red" bold>
            ✗ {message.content}
          </Text>
        ) : (
          <Text color="yellow" dimColor italic>
            ⚙ {message.content}
          </Text>
        )}
      </Box>
    );
  }

  if (message.role === "tool") {
    return <ToolDisplay message={message} mode={toolMode} cwd={cwd} />;
  }

  if (message.role === "user") {
    return <Text>{message.content}</Text>;
  }

  // Assistant
  const renderedContent = renderMarkdown(message.content, cwd);
  if (message.error) {
    return <Text color="red">{message.error}</Text>;
  }
  return (
    <Transform transform={(text) => text}>
      <Text>{renderedContent || ""}</Text>
    </Transform>
  );
});

// ─── MessageGroup: Molly + tools in one bubble ───

interface MessageGroupProps {
  assistant?: Message;
  tools: Message[];
  toolMode: ToolDisplayMode;
  /** Session cwd, threaded to ToolDisplay so relative paths link correctly. */
  cwd?: string;
  /**
   * Cap the visible body to the last N lines. Set ONLY for the live (streaming)
   * group so Ink's managed region never exceeds the terminal height — otherwise
   * each repaint of a too-tall frame leaks the overflow (the "🤖 Molly" header)
   * into scrollback. Finalized groups render in <Static> uncapped (written once).
   */
  maxLines?: number;
}

/**
 * Custom comparator for MessageGroup.
 * Only re-render when:
 *   - assistant content, isStreaming, or error changes
 *   - any tool's toolOutput or error changes
 *   - tools array length changes
 *   - toolMode changes
 */
function messageGroupAreEqual(prev: MessageGroupProps, next: MessageGroupProps): boolean {
  if (prev.toolMode !== next.toolMode) return false;
  if (prev.cwd !== next.cwd) return false;
  if (prev.maxLines !== next.maxLines) return false;

  // Compare assistant
  const pa = prev.assistant;
  const na = next.assistant;
  if (pa?.content !== na?.content) return false;
  if (pa?.isStreaming !== na?.isStreaming) return false;
  if (pa?.error !== na?.error) return false;

  // Compare tools
  if (prev.tools.length !== next.tools.length) return false;
  for (let i = 0; i < prev.tools.length; i++) {
    if (prev.tools[i].id !== next.tools[i].id) return false;
    if (prev.tools[i].toolOutput !== next.tools[i].toolOutput) return false;
    if (prev.tools[i].error !== next.tools[i].error) return false;
    if (prev.tools[i].toolName !== next.tools[i].toolName) return false;
  }

  return true;
}

export const MessageGroup = memo(function MessageGroup({ assistant, tools, toolMode, cwd, maxLines }: MessageGroupProps) {
  const hasText = assistant?.content;
  const fullContent = hasText ? renderMarkdown(assistant!.content, cwd) : "";
  // Cap the live group's body so the managed region fits the terminal (see
  // maxLines doc). Keep the tail — that's where new streamed text lands.
  let renderedContent = fullContent;
  let scrolledLines = 0;
  if (maxLines && maxLines > 0 && fullContent) {
    const lines = fullContent.split("\n");
    if (lines.length > maxLines) {
      scrolledLines = lines.length - maxLines;
      renderedContent = lines.slice(scrolledLines).join("\n");
    }
  }

  return (
    <Box flexDirection="column" marginBottom={1}>
      {/* Header */}
      <Box>
        <Text color="green" bold>
          🤖 Molly
        </Text>
        {assistant?.isStreaming && (
          <Text color="green" dimColor>
            {" "}
            typing
          </Text>
        )}
        <Text color="green" dimColor>
          {" "}
        </Text>
        {maxLines === undefined && <HRule color="green" prefix={assistant?.isStreaming ? 18 : 10} />}
      </Box>

      {/* Body */}
      <Box flexDirection="column" paddingLeft={1}>
        {assistant?.error ? (
          <Box>
            <Text color="green" dimColor>
              │{" "}
            </Text>
            <Text color="red">
              ❌ {assistant.error}
            </Text>
          </Box>
        ) : hasText ? (
          <Box>
            <Text color="green" dimColor>
              │{" "}
            </Text>
            <Box flexDirection="column" flexGrow={1}>
              {scrolledLines > 0 && (
                <Text color="green" dimColor italic>
                  ⋮ {scrolledLines} 行已上滚(完成后完整显示)
                </Text>
              )}
              <Transform transform={(text) => text}>
                <Text>{renderedContent}</Text>
              </Transform>
            </Box>
          </Box>
        ) : null}

        {/* Tools */}
        {tools.map((tool, idx) => {
          const isLast = idx === tools.length - 1;
          const connector = isLast ? "└" : "├";
          return (
            <Box key={tool.id} flexDirection="column">
              <Box>
                <Text color="green" dimColor>
                  {connector}{" "}
                </Text>
                <ToolDisplay message={tool} mode={toolMode} cwd={cwd} />
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}, messageGroupAreEqual);

// ─── UserBubble ───

interface UserBubbleProps {
  message: Message;
}

/**
 * UserBubble never changes once rendered — memo prevents all re-renders.
 */
export const UserBubble = memo(function UserBubble({ message }: UserBubbleProps) {
  return (
    <Box flexDirection="column" marginBottom={1}>
      {/* Header */}
      <Box>
        <Text color="cyan" bold>
          👤 You
        </Text>
        <Text color="cyan" dimColor>
          {" "}
        </Text>
        <HRule color="cyan" prefix={7} />
      </Box>

      {/* Body */}
      <Box paddingLeft={1}>
        <Text color="cyan" dimColor>
          │{" "}
        </Text>
        <Text>{message.content}</Text>
      </Box>
    </Box>
  );
}, (prev, next) => prev.message.id === next.message.id);
