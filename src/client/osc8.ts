import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// OSC 8 hyperlink: ESC ] 8 ; params ; URI BEL  text  ESC ] 8 ; ; BEL
// BEL (\x07) terminator is the widely-supported form (matches `terminal-link`).
const OSC8_OPEN = "\x1b]8;;";
const BEL = "\x07";

/** Wrap `text` in an OSC 8 hyperlink pointing at `uri`. */
export function osc8(uri: string, text: string): string {
  return `${OSC8_OPEN}${uri}${BEL}${text}${OSC8_OPEN}${BEL}`;
}

/**
 * Resolve a path as it appears in tool output to an absolute path.
 *
 * Absolute paths pass through unchanged; `~` is expanded to the home dir;
 * relative paths resolve against the *session* cwd — NOT the client's own
 * process.cwd(), which is Molly's install directory and would make every
 * relative path wrongly point inside the Molly repo.
 */
export function resolveDisplayPath(path: string, cwd: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  if (isAbsolute(path)) return path;
  return resolve(cwd || process.cwd(), path);
}

/** Build an OSC 8 link from an already-absolute path. */
export function fileLinkAbs(absPath: string, displayText?: string): string {
  return osc8(pathToFileURL(absPath).href, displayText ?? absPath);
}

/**
 * Turn a file path into a clickable OSC 8 link. The visible text stays the
 * original path string; the link target is a `file://` URI built from the
 * resolved absolute path, so the terminal opens the correct file regardless
 * of where it was displayed relative to.
 */
export function fileLink(path: string, cwd: string, displayText?: string): string {
  return fileLinkAbs(resolveDisplayPath(path, cwd), displayText ?? path);
}
