/**
 * Input box completion engine.
 *
 * Pure, synchronous logic that decides what to suggest based on the text the
 * user is currently typing. Used by InputPrompt to drive the suggestion
 * dropdown. Keeping this free of React/IO makes it unit-testable.
 *
 * Four kinds of completion, checked in priority order:
 *   1. mention    — an "@path" token anywhere in the input (file references)
 *   2. command    — a leading "/cmd" with no space yet
 *   3. subcommand — "/cmd <prefix>" where cmd defines subcommands
 *   4. arg        — "/cmd <sub?> <prefix>" where that slot expects a value
 *                   sourced from live data (models, skills, sessions)
 */

import type { SlashCommand } from "../shared/commands.js";

export type CompletionKind = "command" | "subcommand" | "arg" | "mention" | "path";

export interface CompletionItem {
  /** The string inserted when chosen (without surrounding context). */
  value: string;
  /** Display label in the dropdown (defaults to value). */
  label: string;
  /** Optional dimmed description shown after the label. */
  desc?: string;
  /**
   * When true, applying this item keeps the menu open and ends the input with
   * the value but no trailing space (e.g. a directory "src/" the user keeps
   * extending). When false/undefined, a trailing space is appended.
   */
  keepOpen?: boolean;
}

export interface CompletionResult {
  kind: CompletionKind;
  items: CompletionItem[];
  /** Produce the new full input string after the given item is chosen. */
  apply: (input: string, item: CompletionItem) => string;
}

/** Live data the engine needs. All synchronous — async work happens upstream. */
export interface CompletionData {
  commands: SlashCommand[];
  models: string[];
  skills: string[];
  sessions: string[];
  /**
   * Precomputed file-path matches for the current "@token". The component
   * fills this via an async readdir effect; the engine just hands them back.
   */
  mentionMatches: CompletionItem[];
  /**
   * Precomputed DIRECTORY matches for the current "/cd" argument. Filled by the
   * component via an async readdir effect (directories only); engine hands back.
   */
  pathMatches: CompletionItem[];
}

/** Subcommand value slots that should autocomplete from a live data source. */
export type ArgSource = "models" | "skills" | "sessions";

/**
 * Which command (optionally narrowed by subcommand) expects an arg value, and
 * where that value list comes from. Extend this table to add more arg sources.
 *
 * Key shape: "/cmd" for the first arg of a command, or "/cmd sub" for the arg
 * after a specific subcommand.
 */
const ARG_SOURCES: Record<string, ArgSource> = {
  "/model": "models",
  "/skill remove": "skills",
  "/skill enable": "skills",
  "/skill disable": "skills",
  "/skill info": "skills",
  "/skill update": "skills",
};

/**
 * The ARG_SOURCES lookup key for the token at the cursor, or undefined when the
 * cursor isn't in a first/second-word arg slot. Shared by {@link computeCompletions}
 * and {@link activeArgSource} so both agree on where arg slots live.
 */
function argKey(input: string): string | undefined {
  const parts = input.split(" ");
  const cmdName = parts[0].toLowerCase();
  const wordIndex = parts.length - 1; // 1 = first arg/sub, 2 = second, ...
  if (wordIndex === 1) return cmdName;
  if (wordIndex === 2) return `${cmdName} ${parts[1].toLowerCase()}`;
  return undefined;
}

/**
 * Which live data source (if any) feeds the arg slot at the cursor — regardless
 * of whether matching values currently exist.
 *
 * Unlike {@link computeCompletions}, this never returns null merely because the
 * data list is empty, so callers can use it to decide when to (re)fetch that
 * source. Example: refresh the skills list each time the cursor enters a
 * "/skill remove <…>" slot, since skills can change mid-session.
 */
export function activeArgSource(input: string): ArgSource | null {
  if (!input.startsWith("/")) return null;
  const key = argKey(input);
  return key ? (ARG_SOURCES[key] ?? null) : null;
}

/** Extract the whitespace-delimited token that ends at the cursor (= input end). */
function activeToken(input: string): { token: string; start: number } {
  const m = input.match(/(\S*)$/);
  const token = m ? m[1] : "";
  return { token, start: input.length - token.length };
}

function toItems(values: string[], prefix: string): CompletionItem[] {
  const lower = prefix.toLowerCase();
  // Substring (not just prefix) match: argument values like model names are
  // often namespaced (e.g. "aliyun/qwen3.7-max[1M]"), so the user typically
  // types the memorable middle part ("qwen") rather than the leading segment.
  // Prefix matches are ranked ahead of mid-string matches.
  const matched = values.filter((v) => v.toLowerCase().includes(lower));
  matched.sort((a, b) => {
    const ap = a.toLowerCase().startsWith(lower) ? 0 : 1;
    const bp = b.toLowerCase().startsWith(lower) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return a.localeCompare(b);
  });
  return matched.map((v) => ({ value: v, label: v }));
}

/** Replace the trailing token of `input` with `replacement`. */
function replaceLastToken(input: string, replacement: string): string {
  const { start } = activeToken(input);
  return input.slice(0, start) + replacement;
}

export function computeCompletions(
  input: string,
  data: CompletionData,
): CompletionResult | null {
  // ── 1. @mention (highest priority; works mid-message) ──
  const { token } = activeToken(input);
  if (token.startsWith("@")) {
    if (data.mentionMatches.length === 0) return null;
    return {
      kind: "mention",
      items: data.mentionMatches,
      apply: (inp, item) => {
        // item.value is the path WITHOUT the leading "@"; re-add it.
        const replacement = "@" + item.value;
        const next = replaceLastToken(inp, replacement);
        return item.keepOpen ? next : next + " ";
      },
    };
  }

  // Everything below is slash-command driven.
  if (!input.startsWith("/")) return null;

  const parts = input.split(" ");
  const cmdName = parts[0].toLowerCase();
  const trailingSpace = input.endsWith(" ");

  // ── 2. command: "/cmd" still being typed (no space yet) ──
  if (parts.length === 1 && !trailingSpace) {
    const items = data.commands
      .filter((c) => c.cmd.startsWith(cmdName))
      .map((c) => ({ value: c.cmd, label: c.cmd, desc: c.desc }));
    if (items.length === 0) return null;
    return {
      kind: "command",
      // Commands always expect more (subcommand/arg), so keep a trailing space.
      apply: (_inp, item) => item.value + " ",
      items,
    };
  }

  const command = data.commands.find((c) => c.cmd === cmdName);
  if (!command) return null;

  // ── /cd <path>: directory completion (matches precomputed upstream) ──
  // Reuses the @mention apply shape (keepOpen for dirs so the user can drill in).
  if (cmdName === "/cd" && (parts.length > 1 || trailingSpace)) {
    if (data.pathMatches.length === 0) return null;
    return {
      kind: "path",
      items: data.pathMatches,
      apply: (inp, item) => {
        const next = replaceLastToken(inp, item.value);
        return item.keepOpen ? next : next + " ";
      },
    };
  }

  const subcommands = command.subcommands ?? [];

  // Determine where we are: typing the 2nd word, 3rd word, etc.
  // After split on " ", a trailing space yields a final "" element.
  // The "prefix" is the token currently being typed (last element).
  const prefix = parts[parts.length - 1];
  const wordIndex = parts.length - 1; // 1 = first arg/sub, 2 = second, ...

  // ── 3. subcommand: "/cmd <prefix>" where cmd has subcommands ──
  if (wordIndex === 1 && subcommands.length > 0) {
    // Only treat as subcommand completion if the first word isn't an arg slot.
    // (A command can't be both a subcommand parent and a direct-arg command.)
    const subItems = subcommands
      .filter((s) => s.name.startsWith(prefix.toLowerCase()))
      .map((s) => ({
        value: s.name,
        label: s.name,
        desc: s.usage ? `${s.usage} — ${s.desc}` : s.desc,
      }));
    if (subItems.length > 0) {
      return {
        kind: "subcommand",
        items: subItems,
        apply: (inp, item) => replaceLastToken(inp, item.value) + " ",
      };
    }
    // fall through: maybe this slot is also an arg source (rare), else null
  }

  // ── 4. arg: value sourced from live data ──
  // For word 1 the key is "/cmd"; for word 2 it's "/cmd <sub>" (see argKey).
  const key = argKey(input);
  const source = key ? ARG_SOURCES[key] : undefined;
  if (source) {
    const values =
      source === "models" ? data.models : source === "skills" ? data.skills : data.sessions;
    const items = toItems(values, prefix);
    if (items.length === 0) return null;
    return {
      kind: "arg",
      items,
      apply: (inp, item) => replaceLastToken(inp, item.value) + " ",
    };
  }

  return null;
}
