import React, { useState, useEffect, useRef } from "react";
import { Box, Text, useInput } from "ink";
import { TextInput } from "./TextInput.js";
import { ALL_COMMANDS, type SlashCommand } from "../../shared/commands.js";
import { getRegisteredCommands } from "../commands/registry.js";
import { authFetch } from "../auth.js";
import { API_BASE } from "../commands/types.js";
import {
  computeCompletions,
  activeArgSource,
  type CompletionItem,
  type CompletionResult,
} from "../completion.js";
import { listPathCompletions, listDirCompletions } from "../file-complete.js";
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
  /** Available model names, used for `/model` argument autocomplete */
  availableModels?: string[];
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
  /** Per-session working directory; base for @ file and /cd directory completion. */
  cwd?: string;
}

/** How often to poll clipboard for new images (ms). Only active on macOS. */
const CLIPBOARD_POLL_INTERVAL = 3000;

/** Friendly footer label per completion kind. */
const KIND_LABEL: Record<CompletionResult["kind"], string> = {
  command: "commands",
  subcommand: "subcommands",
  arg: "values",
  mention: "files",
  path: "directories",
};

export function InputPrompt({ onSubmit, isDisabled, disabledReason, initialHistory, extraCommands, availableModels, attachments, onClearAttachments, onPaste, isProcessing, onInterrupt, cwd }: InputPromptProps) {
  const [value, setValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [tempInput, setTempInput] = useState("");
  const [clipboardImageHint, setClipboardImageHint] = useState(false);

  // Live data sources for argument completion. Sessions are fetched once;
  // skills are refreshed on demand (see below) since they change mid-session.
  const [skills, setSkills] = useState<string[]>([]);
  const [sessions, setSessions] = useState<string[]>([]);
  const fetchedDynamic = useRef(false);
  // Tracks whether the cursor was in a skills-arg slot on the previous render,
  // so we re-fetch only on the false→true edge (once per entry).
  const inSkillArgCtx = useRef(false);
  // Whether the user actively moved the completion selection (↑/↓) since the last
  // keystroke. Enter only APPLIES a completion when true; otherwise Enter submits
  // the input as typed (so "/cd path/" + Enter goes to that path instead of
  // drilling into the highlighted child). Tab always applies regardless.
  const menuNavigatedRef = useRef(false);

  // Async file-path matches for the current "@token".
  const [mentionMatches, setMentionMatches] = useState<CompletionItem[]>([]);
  // Async directory matches for the current "/cd <path>" argument.
  const [pathMatches, setPathMatches] = useState<CompletionItem[]>([]);

  const attachmentCount = attachments?.length ?? 0;

  // Merge built-in commands, registered feature commands, and any extras
  const baseCommands = [...ALL_COMMANDS, ...getRegisteredCommands()];
  const commands = extraCommands
    ? [...baseCommands, ...extraCommands]
    : baseCommands;

  // Use external history directly (derived from session messages in App)
  const history = initialHistory ?? [];

  // ─── Compute current completion context ───
  const completion = computeCompletions(value, {
    commands,
    models: availableModels ?? [],
    skills,
    sessions,
    mentionMatches,
    pathMatches,
  });
  const hasCompletions = !isDisabled && !!completion && completion.items.length > 0;
  const itemCount = completion?.items.length ?? 0;

  // Clamp selection if the item list shrank (e.g. the user typed more chars).
  useEffect(() => {
    if (selectedIndex >= itemCount) {
      setSelectedIndex(0);
    }
  }, [itemCount, selectedIndex]);

  // ─── Lazy fetch of sessions (first time the input is used) ───
  // Powers future session-arg completion. Sessions rarely change mid-session,
  // so once is enough. Skills are handled separately (refreshed on demand).
  useEffect(() => {
    if (fetchedDynamic.current) return;
    fetchedDynamic.current = true;
    (async () => {
      try {
        const res = await authFetch(`${API_BASE}/api/sessions`);
        if (res.ok) {
          const data = (await res.json()) as { sessions?: { conversationId: string }[] };
          setSessions((data.sessions ?? []).map((s) => s.conversationId));
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  // ─── Refresh skills when entering a skills-arg context ───
  // Skills can be installed/removed/enabled/disabled mid-session, so a list
  // cached once goes stale. Re-fetch each time the cursor enters a slot that
  // draws from skills (e.g. "/skill remove …"), firing on the false→true edge
  // so we fetch once per entry rather than on every keystroke.
  useEffect(() => {
    const inCtx = activeArgSource(value) === "skills";
    if (inCtx && !inSkillArgCtx.current) {
      (async () => {
        try {
          const res = await authFetch(`${API_BASE}/api/skills`);
          if (res.ok) {
            const data = (await res.json()) as { skills?: { name: string; enabled: boolean }[] };
            setSkills((data.skills ?? []).filter((s) => s.enabled).map((s) => s.name));
          }
        } catch {
          // Server may not expose skills; ignore.
        }
      })();
    }
    inSkillArgCtx.current = inCtx;
  }, [value]);

  // ─── Async @mention file lookup ───
  // Watch the active "@token" and list matching paths. Debounced lightly to
  // avoid a readdir on every keystroke.
  useEffect(() => {
    const m = value.match(/(\S*)$/);
    const token = m ? m[1] : "";
    if (!token.startsWith("@")) {
      if (mentionMatches.length > 0) setMentionMatches([]);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      const items = await listPathCompletions(token.slice(1), cwd);
      if (active) setMentionMatches(items);
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [value]);

  // ─── Async /cd directory lookup ───
  // When typing "/cd <path>", list matching DIRECTORIES resolved against the
  // session cwd so the argument autocompletes. Mirrors the @mention effect.
  useEffect(() => {
    if (!value.startsWith("/cd ")) {
      if (pathMatches.length > 0) setPathMatches([]);
      return;
    }
    const m = value.match(/(\S*)$/);
    const token = m ? m[1] : "";
    let active = true;
    const timer = setTimeout(async () => {
      const items = await listDirCompletions(token, cwd);
      if (active) setPathMatches(items);
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [value, cwd]);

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

  /** Apply the currently-selected completion item to the input. */
  const applySelected = () => {
    if (!completion || completion.items.length === 0) return;
    const item = completion.items[selectedIndex] ?? completion.items[0];
    setValue(completion.apply(value, item));
    setSelectedIndex(0);
    menuNavigatedRef.current = false;
  };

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

    // Handle history navigation (only when the completion menu is not showing)
    if (!hasCompletions) {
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

    // Handle completion menu navigation
    if (hasCompletions && completion) {
      if (key.upArrow) {
        menuNavigatedRef.current = true;
        setSelectedIndex((prev) =>
          prev > 0 ? prev - 1 : completion.items.length - 1
        );
      } else if (key.downArrow) {
        menuNavigatedRef.current = true;
        setSelectedIndex((prev) =>
          prev < completion.items.length - 1 ? prev + 1 : 0
        );
      } else if (key.tab) {
        applySelected();
      }
    }

    if (key.escape) {
      setValue("");
      setSelectedIndex(0);
      setHistoryIndex(-1);
      setTempInput("");
      setMentionMatches([]);
      setPathMatches([]);
      menuNavigatedRef.current = false;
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

    // Enter applies a completion ONLY if the user navigated the menu (↑/↓);
    // otherwise Enter submits the input as typed. Tab is the explicit "complete".
    if (menuNavigatedRef.current && completion && completion.items.length > 0) {
      const item = completion.items[selectedIndex] ?? completion.items[0];
      const applied = completion.apply(input, item);
      if (applied.trimEnd() !== input.trimEnd()) {
        setValue(applied);
        setSelectedIndex(0);
        menuNavigatedRef.current = false;
        return;
      }
    }

    // Reset history navigation (history is managed externally via initialHistory)
    setHistoryIndex(-1);
    setTempInput("");

    onSubmit(input);
    setValue("");
    setSelectedIndex(0);
    setMentionMatches([]);
    setPathMatches([]);
    menuNavigatedRef.current = false;
  };

  return (
    <Box flexDirection="column" marginTop={1}>
      {/* Completion suggestions (commands, subcommands, args, @files) */}
      {hasCompletions && completion && (
        <Box flexDirection="column" marginBottom={1} borderStyle="single" borderColor="gray" paddingX={1}>
          {completion.items.map((item, idx) => (
            <Box key={item.value}>
              <Text color={idx === selectedIndex ? "cyan" : "gray"}>
                {idx === selectedIndex ? "► " : "  "}
              </Text>
              <Text color={idx === selectedIndex ? "white" : "gray"} bold={idx === selectedIndex}>
                {item.label}
              </Text>
              {item.desc && (
                <Text color="gray" dimColor>
                  {" "}
                  — {item.desc}
                </Text>
              )}
            </Box>
          ))}
          <Box marginTop={1}>
            <Text dimColor italic>
              ↑↓ select · Tab complete · Enter submit ({KIND_LABEL[completion.kind]})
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
                menuNavigatedRef.current = false;
              }}
              onSubmit={handleSubmit}
              placeholder={
                attachmentCount > 0
                  ? "Type message (with image), Enter to send, Ctrl+J newline"
                  : "Type message... Ctrl+J newline, Enter send, / commands, @ files"
              }
            />
          </Box>
        </Box>
      )}
    </Box>
  );
}
