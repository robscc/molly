import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import chalk from "chalk";

interface TextInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  focus?: boolean;
  mask?: string;
  showCursor?: boolean;
}

/**
 * Enhanced multi-line TextInput with Emacs-style keyboard shortcuts.
 *
 * Key features:
 * - Alt/Option + Enter (or Shift+Enter): insert newline
 * - Multi-line display with proper cursor rendering
 * - Up/Down arrows: move between lines; bubble to parent at boundaries
 * - Ctrl+A/E: move to line start/end
 * - Ctrl+K/U: kill to line end/start
 * - Ctrl+W: delete word backward
 * - Ctrl+B/F: move cursor backward/forward
 * - Ctrl+D: delete character at cursor
 * - Paste multi-line text support
 */
export function TextInput({
  value,
  onChange,
  onSubmit,
  placeholder = "",
  focus = true,
  mask,
  showCursor = true,
}: TextInputProps) {
  const [cursorOffset, setCursorOffset] = useState(value.length);
  const [preferredColumn, setPreferredColumn] = useState<number | null>(null);
  const internalChangeRef = React.useRef(false);

  // Keep cursor in sync when value changes externally (e.g., history navigation)
  useEffect(() => {
    if (internalChangeRef.current) {
      internalChangeRef.current = false;
      return;
    }
    // External change: move cursor to end
    setCursorOffset(value.length);
    setPreferredColumn(null);
  }, [value]);

  // Helper: get line start/end positions for a given offset
  const getLineBounds = (text: string, offset: number) => {
    const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
    let lineEnd = text.indexOf("\n", offset);
    if (lineEnd === -1) lineEnd = text.length;
    return { lineStart, lineEnd };
  };

  // Helper: get current column position
  const getColumn = (text: string, offset: number) => {
    const { lineStart } = getLineBounds(text, offset);
    return offset - lineStart;
  };

  // Helper: get current line index
  const getCurrentLineIndex = (text: string, offset: number) => {
    let lineIndex = 0;
    for (let i = 0; i < offset && i < text.length; i++) {
      if (text[i] === "\n") lineIndex++;
    }
    return lineIndex;
  };

  // Helper: get total line count
  const getLineCount = (text: string) => {
    let count = 1;
    for (const ch of text) {
      if (ch === "\n") count++;
    }
    return count;
  };

  // Helper: get lines array
  const getLines = (text: string) => text.split("\n");

  // Helper: move cursor to a specific line at a column
  const moveToLine = (lines: string[], targetLineIndex: number, column: number) => {
    if (targetLineIndex < 0 || targetLineIndex >= lines.length) return -1;
    const targetLineLength = lines[targetLineIndex].length;
    const targetColumn = Math.min(column, targetLineLength);
    let offset = 0;
    for (let i = 0; i < targetLineIndex; i++) {
      offset += lines[i].length + 1; // +1 for \n
    }
    return offset + targetColumn;
  };

  // Insert a newline at the cursor and advance past it.
  const insertNewline = () => {
    const nextValue = value.slice(0, cursorOffset) + "\n" + value.slice(cursorOffset);
    internalChangeRef.current = true;
    onChange(nextValue);
    setCursorOffset(cursorOffset + 1);
    setPreferredColumn(null);
  };

  useInput(
    (input, key) => {
      // Let parent handlers deal with these keys
      if ((key.ctrl && input === "c") || key.tab || (key.shift && key.tab)) {
        return;
      }

      // Ctrl+J: universal newline. The terminal sends a raw linefeed (0x0a),
      // which Ink surfaces as input="\n" with key.return=false (its name is
      // "enter", not "return"). This needs no "Option as Meta" terminal setting,
      // unlike Opt/Shift+Enter which depend on the terminal emitting \x1b\r.
      if (input === "\n" && !key.meta && !key.ctrl) {
        insertNewline();
        return;
      }

      // Alt/Option + Enter or Shift+Enter: insert newline. Only fires when the
      // terminal is configured to send the meta/shift modifier with return.
      if (key.return && (key.meta || key.shift)) {
        insertNewline();
        return;
      }

      // Backslash at end-of-input followed by Enter: treat the trailing "\" as a
      // line-continuation, replacing it with a newline. Intuitive fallback for
      // terminals where no modifier+Enter combo reaches us.
      if (key.return && cursorOffset === value.length && value.endsWith("\\")) {
        const nextValue = value.slice(0, -1) + "\n";
        internalChangeRef.current = true;
        onChange(nextValue);
        setCursorOffset(nextValue.length);
        setPreferredColumn(null);
        return;
      }

      // Plain Enter: submit
      if (key.return) {
        onSubmit?.(value);
        return;
      }

      let nextValue = value;
      let nextCursor = cursorOffset;
      let updatePreferredColumn = true;

      // ── Line navigation (up/down arrows) ──
      // Only handle if not at boundary lines; otherwise bubble to parent

      if (key.upArrow) {
        const currentLine = getCurrentLineIndex(value, cursorOffset);
        if (currentLine === 0) {
          // At first line: let parent handle (history navigation)
          return;
        }
        const lines = getLines(value);
        const column = preferredColumn ?? getColumn(value, cursorOffset);
        nextCursor = moveToLine(lines, currentLine - 1, column);
        if (nextCursor === -1) nextCursor = cursorOffset;
        setPreferredColumn(column);
        updatePreferredColumn = false;
      } else if (key.downArrow) {
        const currentLine = getCurrentLineIndex(value, cursorOffset);
        const totalLines = getLineCount(value);
        if (currentLine >= totalLines - 1) {
          // At last line: let parent handle (history navigation)
          return;
        }
        const lines = getLines(value);
        const column = preferredColumn ?? getColumn(value, cursorOffset);
        nextCursor = moveToLine(lines, currentLine + 1, column);
        if (nextCursor === -1) nextCursor = cursorOffset;
        setPreferredColumn(column);
        updatePreferredColumn = false;
      }

      // ── Emacs keybindings ──

      else if (key.ctrl && input === "a") {
        // Ctrl+A: beginning of current line
        const { lineStart } = getLineBounds(value, cursorOffset);
        nextCursor = lineStart;
      } else if (key.ctrl && input === "e") {
        // Ctrl+E: end of current line
        const { lineEnd } = getLineBounds(value, cursorOffset);
        nextCursor = lineEnd;
      } else if (key.ctrl && input === "k") {
        // Ctrl+K: kill to end of current line
        const { lineEnd } = getLineBounds(value, cursorOffset);
        if (cursorOffset < lineEnd) {
          nextValue = value.slice(0, cursorOffset) + value.slice(lineEnd);
        } else if (cursorOffset < value.length) {
          // At end of line: delete the newline character (join with next line)
          nextValue = value.slice(0, cursorOffset) + value.slice(cursorOffset + 1);
        }
      } else if (key.ctrl && input === "u") {
        // Ctrl+U: kill to beginning of current line
        const { lineStart } = getLineBounds(value, cursorOffset);
        if (cursorOffset > lineStart) {
          nextValue = value.slice(0, lineStart) + value.slice(cursorOffset);
          nextCursor = lineStart;
        }
      } else if (key.ctrl && input === "w") {
        // Ctrl+W: delete word backward
        if (cursorOffset > 0) {
          let pos = cursorOffset - 1;
          while (pos > 0 && (value[pos - 1] === " " || value[pos - 1] === "\n")) pos--;
          while (pos > 0 && value[pos - 1] !== " " && value[pos - 1] !== "\n") pos--;
          nextValue = value.slice(0, pos) + value.slice(cursorOffset);
          nextCursor = pos;
        }
      } else if (key.ctrl && input === "b") {
        // Ctrl+B: backward one character
        nextCursor = Math.max(0, cursorOffset - 1);
      } else if (key.ctrl && input === "f") {
        // Ctrl+F: forward one character
        nextCursor = Math.min(value.length, cursorOffset + 1);
      } else if (key.ctrl && input === "d") {
        // Ctrl+D: delete character at cursor
        if (cursorOffset < value.length) {
          nextValue = value.slice(0, cursorOffset) + value.slice(cursorOffset + 1);
        }
      } else if (key.leftArrow) {
        nextCursor = cursorOffset - 1;
      } else if (key.rightArrow) {
        nextCursor = cursorOffset + 1;
      } else if (key.backspace || key.delete) {
        if (cursorOffset > 0) {
          nextValue = value.slice(0, cursorOffset - 1) + value.slice(cursorOffset);
          nextCursor = cursorOffset - 1;
        }
      } else if (input.length > 0 && !key.ctrl && !key.meta) {
        // Regular character input (including paste with newlines)
        // Filter control characters except newlines (\n = \x0a)
        const cleanInput = input.replace(/[\x00-\x09\x0b-\x1f]/g, "");
        if (cleanInput.length > 0) {
          nextValue = value.slice(0, cursorOffset) + cleanInput + value.slice(cursorOffset);
          nextCursor = cursorOffset + cleanInput.length;
        }
      }

      // Clamp cursor
      if (nextCursor < 0) nextCursor = 0;
      if (nextCursor > nextValue.length) nextCursor = nextValue.length;

      if (updatePreferredColumn) {
        setPreferredColumn(null);
      }

      setCursorOffset(nextCursor);

      if (nextValue !== value) {
        internalChangeRef.current = true;
        onChange(nextValue);
      }
    },
    { isActive: focus },
  );

  // ── Multi-line rendering ──

  const displayValue = mask ? mask.repeat(value.length) : value;
  const lines = getLines(displayValue);
  const linesCount = lines.length;

  // Find cursor line and column
  let cursorLine = 0;
  let cursorCol = cursorOffset;
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (offset + lines[i].length >= cursorOffset) {
      cursorLine = i;
      cursorCol = cursorOffset - offset;
      break;
    }
    offset += lines[i].length + 1;
  }

  // Render placeholder if empty
  if (displayValue.length === 0 && placeholder && showCursor && focus) {
    return (
      <Box>
        <Text>
          {chalk.inverse(placeholder[0])}
          {placeholder.length > 1 && chalk.grey(placeholder.slice(1))}
        </Text>
      </Box>
    );
  }

  // Render each line with cursor highlighting
  const renderedLines = lines.map((line, lineIndex) => {
    if (!showCursor || !focus) {
      return <Text key={lineIndex}>{line || " "}</Text>;
    }

    if (lineIndex === cursorLine) {
      // This line has the cursor
      if (line.length === 0) {
        // Empty line with cursor
        return <Text key={lineIndex}>{chalk.inverse(" ")}</Text>;
      }

      let rendered = "";
      for (let i = 0; i < line.length; i++) {
        if (i === cursorCol) {
          rendered += chalk.inverse(line[i]);
        } else {
          rendered += line[i];
        }
      }

      // Cursor at end of line
      if (cursorCol >= line.length) {
        rendered += chalk.inverse(" ");
      }

      return <Text key={lineIndex}>{rendered}</Text>;
    }

    // Regular line without cursor
    return <Text key={lineIndex}>{line || " "}</Text>;
  });

  return (
    <Box flexDirection="column">
      {renderedLines}
      {linesCount > 1 && (
        <Box marginTop={0}>
          <Text dimColor>
            {linesCount} lines • Ctrl+J / Alt+↵ newline • Enter send
          </Text>
        </Box>
      )}
    </Box>
  );
}
