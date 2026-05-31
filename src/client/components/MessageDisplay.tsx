import React, { memo } from "react";
import { Box, Text, Transform, useStdout } from "ink";
import { marked } from "marked";
import TerminalRenderer from "marked-terminal";
import { highlight } from "cli-highlight";
import type { Message, ToolDisplayMode } from "../types.js";
import { ToolDisplay } from "./ToolDisplay.js";

// Configure marked with terminal renderer and syntax highlighting
marked.setOptions({
  renderer: new TerminalRenderer({
    code: (text: string, code: string) => {
      const lang = text || "";
      let highlighted: string;
      try {
        highlighted = lang ? highlight(code, { language: lang }) : highlight(code);
      } catch {
        highlighted = code;
      }
      return `\n${highlighted}\n`;
    },
    blockquote: (text: string) => `  ${text}`,
    heading: (text: string, level: number) => {
      const prefix = "#".repeat(level);
      return `\n${prefix} ${text}`;
    },
    list: (body: string, ordered: boolean) => `\n${body.trim()}`,
    listitem: (text: string) => `  • ${text}`,
    paragraph: (text: string) => text,
    strong: (text: string) => text,
    em: (text: string) => text,
    codespan: (text: string) => `\`${text}\``,
  }),
});

// ─── Filler line that grows with terminal width ───

function HRule({ color, char = "─", prefix = 0 }: { color: string; char?: string; prefix?: number }) {
  const { stdout } = useStdout();
  const cols = stdout?.columns || 80;
  const len = Math.max(1, cols - prefix - 1);
  return (
    <Box flexGrow={1}>
      <Text color={color} dimColor>
        {char.repeat(len)}
      </Text>
    </Box>
  );
}

// ─── MessageDisplay (system messages) ───

interface MessageDisplayProps {
  message: Message;
  toolMode?: ToolDisplayMode;
}

export const MessageDisplay = memo(function MessageDisplay({ message, toolMode = "compact" }: MessageDisplayProps) {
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
    return <ToolDisplay message={message} mode={toolMode} />;
  }

  if (message.role === "user") {
    return <Text>{message.content}</Text>;
  }

  // Assistant
  const renderedContent = message.content ? marked(message.content) : "";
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

export const MessageGroup = memo(function MessageGroup({ assistant, tools, toolMode }: MessageGroupProps) {
  const hasText = assistant?.content;
  const renderedContent = hasText ? marked(assistant!.content) : "";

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
        <HRule color="green" prefix={assistant?.isStreaming ? 18 : 10} />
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
                <ToolDisplay message={tool} mode={toolMode} />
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
