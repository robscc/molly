/**
 * Async file-path completion for "@mention" tokens in the input box.
 *
 * Given the text after "@" (e.g. "src/cl"), lists matching entries in the
 * referenced directory, resolved against the process working directory — the
 * same base the rest of the client uses for relative paths (see App.tsx).
 *
 * Kept separate from completion.ts so that the core completion engine stays
 * pure and synchronous; this module owns all the filesystem IO.
 */

import { readdir } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import type { CompletionItem } from "./completion.js";

/** Max entries returned, to keep the dropdown manageable. */
const MAX_RESULTS = 20;

/**
 * List path completions for an "@mention" token.
 *
 * @param token  The text after "@" (no leading "@"). May be "", "src", "src/", "src/cl".
 * @returns Completion items whose `value` is the path WITHOUT the leading "@".
 *          Directories carry a trailing "/" and `keepOpen: true` so the menu
 *          stays open for further drilling.
 */
export async function listPathCompletions(
  token: string,
  baseCwd: string = process.cwd(),
): Promise<CompletionItem[]> {
  return listCompletions(token, baseCwd, false);
}

/**
 * List DIRECTORY completions for a "/cd" argument. Same drilling behavior as
 * {@link listPathCompletions} but excludes files, since cd only targets dirs.
 *
 * @param token   The path being typed after "/cd " (e.g. "", "src", "src/cl").
 * @param baseCwd Directory to resolve relative paths against (the session cwd).
 */
export async function listDirCompletions(
  token: string,
  baseCwd: string = process.cwd(),
): Promise<CompletionItem[]> {
  return listCompletions(token, baseCwd, true);
}

async function listCompletions(
  token: string,
  baseCwd: string,
  dirsOnly: boolean,
): Promise<CompletionItem[]> {
  // Split the token into the directory to scan and the basename prefix to match.
  // "src/cl" -> dir "src", prefix "cl";  "src/" -> dir "src", prefix "";
  // "src"    -> dir ".",  prefix "src";  ""     -> dir ".",  prefix "".
  const endsWithSlash = token.endsWith("/");
  const dirPart = endsWithSlash ? token : token.includes("/") ? dirname(token) : ".";
  const prefix = endsWithSlash ? "" : token.includes("/") ? basename(token) : token;

  const baseDir = resolve(baseCwd, dirPart);

  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(baseDir, { withFileTypes: true });
  } catch {
    // Directory doesn't exist (yet) — no completions.
    return [];
  }

  const lowerPrefix = prefix.toLowerCase();
  // Hide dotfiles unless the user explicitly typed a leading dot.
  const showHidden = prefix.startsWith(".");

  const matches = entries
    .filter((e) => {
      if (dirsOnly && !e.isDirectory()) return false;
      if (!e.name.toLowerCase().startsWith(lowerPrefix)) return false;
      if (!showHidden && e.name.startsWith(".")) return false;
      return true;
    })
    // Directories first, then alphabetical.
    .sort((a, b) => {
      const ad = a.isDirectory() ? 0 : 1;
      const bd = b.isDirectory() ? 0 : 1;
      if (ad !== bd) return ad - bd;
      return a.name.localeCompare(b.name);
    })
    .slice(0, MAX_RESULTS);

  // Reconstruct the path portion the user is building, relative to baseCwd.
  // Use the original dirPart so we preserve what they typed ("./", "src/", etc).
  const prefixDir = endsWithSlash
    ? token
    : token.includes("/")
      ? token.slice(0, token.length - prefix.length)
      : "";

  return matches.map((e) => {
    const isDir = e.isDirectory();
    const name = isDir ? `${e.name}/` : e.name;
    const value = prefixDir + name;
    return {
      value,
      label: name,
      desc: isDir ? "dir" : undefined,
      keepOpen: isDir,
    };
  });
}
