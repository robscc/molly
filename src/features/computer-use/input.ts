import { execSync, execFileSync } from "node:child_process";

export type MouseButton = "left" | "right" | "middle";
export type Modifier = "command" | "shift" | "control" | "option";

function hasCliclick(): boolean {
  try {
    execSync("which cliclick", { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

const USE_CLICLICK = process.platform === "darwin" && hasCliclick();

/** Run an AppleScript via osascript. */
function osa(lines: string): void {
  execFileSync("osascript", ["-e", lines], { stdio: "pipe" });
}

/** Escape a string for use inside an AppleScript double-quoted string. */
function escapeOsaString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function mouseMove(x: number, y: number): void {
  if (USE_CLICLICK) {
    execSync(`cliclick m:${x},${y}`, { stdio: "pipe" });
  } else {
    // AppleScript has no pure move; do a zero-button click to position the cursor
    osa(`tell application "System Events" to click at {${x}, ${y}}`);
  }
}

export function mouseClick(x: number, y: number, button: MouseButton = "left", count: number = 1): void {
  if (USE_CLICLICK) {
    const cmd = count === 2 ? "dc" : button === "right" ? "rc" : "c";
    execSync(`cliclick ${cmd}:${x},${y}`, { stdio: "pipe" });
  } else {
    const clickCmd = count === 2 ? "double click" : "click";
    osa(`tell application "System Events" to ${clickCmd} at {${x}, ${y}}`);
  }
}

export function mouseDrag(startX: number, startY: number, endX: number, endY: number): void {
  if (USE_CLICLICK) {
    execSync(`cliclick dd:${startX},${startY} du:${endX},${endY}`, { stdio: "pipe" });
  } else {
    osa(
      `tell application "System Events"\n` +
      `  key down {control}\n` +
      `  click at {${startX}, ${startY}}\n` +
      `  key up {control}\n` +
      `end tell`,
    );
  }
}

export function typeText(text: string): void {
  // cliclick t: only handles ASCII; fall back to osascript for non-ASCII (e.g. Chinese)
  const isAscii = /^[\x00-\x7F]*$/.test(text);
  if (USE_CLICLICK && isAscii) {
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        execSync(`cliclick t:${JSON.stringify(lines[i])}`, { stdio: "pipe" });
      }
      if (i < lines.length - 1) {
        execSync("cliclick kp:return", { stdio: "pipe" });
      }
    }
  } else if (isAscii) {
    // osascript keystroke works fine for ASCII
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        osa(`tell application "System Events" to keystroke "${escapeOsaString(lines[i])}"`);
      }
      if (i < lines.length - 1) {
        pressKeyOsa("return", []);
      }
    }
  } else {
    // Non-ASCII (e.g. Chinese): use clipboard paste to bypass IME interception.
    // Split on newlines and paste each line separately with Return in between.
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        // Write line to clipboard via pbcopy, then Cmd+V
        execFileSync("bash", ["-c", `printf '%s' ${JSON.stringify(lines[i])} | pbcopy`], { stdio: "pipe" });
        osa(`tell application "System Events" to keystroke "v" using {command down}`);
      }
      if (i < lines.length - 1) {
        pressKeyOsa("return", []);
      }
    }
  }
}

/** cliclick named special keys (subset that kp: accepts) */
const CLICLICK_SPECIAL_KEYS = new Set([
  "return", "enter", "tab", "space", "esc", "delete", "fwd-delete",
  "home", "end", "page-up", "page-down",
  "arrow-up", "arrow-down", "arrow-left", "arrow-right",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12",
]);

const CLICLICK_KEY_ALIASES: Record<string, string> = {
  enter: "return",
  backspace: "delete",
  escape: "esc",
  " ": "space",
  space: "space",
  up: "arrow-up",
  down: "arrow-down",
  left: "arrow-left",
  right: "arrow-right",
  pageup: "page-up",
  pagedown: "page-down",
};

/** AppleScript key codes for named keys. */
const OSA_KEY_CODES: Record<string, number> = {
  return: 36, enter: 36, tab: 48, space: 49,
  backspace: 51, delete: 51,
  escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126,
  home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97,
  f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};

const OSA_MODIFIER_MAP: Record<string, string> = {
  command: "command down",
  cmd: "command down",
  shift: "shift down",
  control: "control down",
  ctrl: "control down",
  option: "option down",
  alt: "option down",
};

function pressKeyOsa(key: string, modifiers: string[]): void {
  const normalKey = key.toLowerCase();
  const osaMods = modifiers
    .map((m) => OSA_MODIFIER_MAP[m.toLowerCase()] ?? `${m} down`)
    .join(", ");
  const modPart = osaMods ? ` using {${osaMods}}` : "";

  if (normalKey in OSA_KEY_CODES) {
    osa(`tell application "System Events" to key code ${OSA_KEY_CODES[normalKey]}${modPart}`);
  } else {
    // Single character or unrecognized — use keystroke
    osa(`tell application "System Events" to keystroke "${escapeOsaString(key)}"${modPart}`);
  }
}

export function pressKey(key: string, modifiers: string[] = []): void {
  const normalKey = key.toLowerCase();

  if (USE_CLICLICK && modifiers.length === 0) {
    // cliclick: no-modifier path — use kp: for named keys, t: for single chars
    const ckKey = CLICLICK_KEY_ALIASES[normalKey] ?? normalKey;
    if (CLICLICK_SPECIAL_KEYS.has(ckKey)) {
      execSync(`cliclick kp:${ckKey}`, { stdio: "pipe" });
      return;
    }
    if (ckKey.length === 1) {
      execSync(`cliclick t:${ckKey}`, { stdio: "pipe" });
      return;
    }
  }

  // Modifiers present, or cliclick can't handle this key — use osascript
  pressKeyOsa(key, modifiers);
}

export function scroll(x: number, y: number, direction: "up" | "down" | "left" | "right", amount: number = 3): void {
  const delta = direction === "down" || direction === "right" ? -amount : amount;
  if (USE_CLICLICK) {
    // cliclick doesn't support scroll natively; fall through to osascript
    osa(
      `tell application "System Events"\n` +
      `  scroll ${delta} at {${x}, ${y}}\n` +
      `end tell`,
    );
  } else {
    osa(
      `tell application "System Events"\n` +
      `  scroll ${delta} at {${x}, ${y}}\n` +
      `end tell`,
    );
  }
}
