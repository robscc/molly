import { existsSync } from "node:fs";
import { marked } from "marked";
import TerminalRenderer from "marked-terminal";
import { highlight } from "cli-highlight";
import { resolveDisplayPath, fileLinkAbs } from "./osc8.js";

// Session cwd for the current render pass; set by renderMarkdown() right before
// each marked() call so the codespan renderer can resolve relative paths against
// the session's directory (not the client's own process.cwd()).
let linkCwd: string | undefined;

// Heuristic: does this inline-code token look like a file path worth linking?
// Either it contains a path separator, or it ends in a file extension whose
// first char is a letter (so version strings like "1.2.3" are not matched).
const FILE_EXT = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;
function looksLikePath(s: string): boolean {
  const t = s.trim();
  if (!t || /\s/.test(t) || t.includes("://")) return false;
  return t.includes("/") || FILE_EXT.test(t);
}

// Render an inline codespan, wrapping path-like content in an OSC 8 file link.
// The visible text keeps its backticks; only the link target is added. Done at
// the codespan level (before line-wrapping) so the link survives wrapped lines.
// The path is only linked if the file actually exists on disk (checked here at
// render time) — this avoids dead links and false positives from the heuristic.
function renderCodespan(text: string): string {
  const shown = `\`${text}\``;
  if (!looksLikePath(text)) return shown;
  try {
    const abs = resolveDisplayPath(text, linkCwd || ".");
    if (!existsSync(abs)) return shown;
    return fileLinkAbs(abs, shown);
  } catch {
    return shown;
  }
}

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
    codespan: (text: string) => renderCodespan(text),
  }),
});

/**
 * Render assistant markdown to a terminal string. Sets the active session cwd
 * so the codespan renderer can turn relative file paths into clickable OSC 8
 * links that resolve against the right directory.
 */
export function renderMarkdown(content: string | undefined, cwd?: string): string {
  linkCwd = cwd;
  return content ? (marked(content) as string) : "";
}
