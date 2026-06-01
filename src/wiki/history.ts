/**
 * WikiHistory — Git-based version history for wiki pages.
 *
 * Provides:
 *   - File history (git log)
 *   - Diff between versions (git diff)
 *   - File content at a specific commit (git show)
 *   - Recent changes across the wiki directory
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { HistoryEntry, DiffResult, DiffHunk, DiffLine, RecentChange } from "./types.js";

const execFileAsync = promisify(execFile);

/**
 * Execute a git command in a directory.
 * Returns stdout on success, throws on error.
 */
async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024, // 10MB
    });
    return stdout;
  } catch (err: any) {
    if (err.code === "ENOENT") {
      throw new Error("git is not installed");
    }
    // git exits non-zero for many expected cases (no log, etc.)
    throw new Error(err.stderr?.trim() || err.message);
  }
}

/**
 * Check if a directory is inside a git repository.
 */
export async function isGitRepo(dir: string): Promise<boolean> {
  if (!existsSync(dir)) return false;
  try {
    await git(dir, ["rev-parse", "--git-dir"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parse git log output into HistoryEntry[].
 *
 * Expected format (from --format):
 *   HASH|AUTHOR|DATE|MESSAGE
 */
function parseLogOutput(output: string): HistoryEntry[] {
  const entries: HistoryEntry[] = [];
  const lines = output.trim().split("\n").filter(Boolean);

  for (const line of lines) {
    const parts = line.split("|");
    if (parts.length < 4) continue;

    const [commitHash, author, date, ...messageParts] = parts;
    const message = messageParts.join("|"); // Message may contain |

    entries.push({
      commitHash: commitHash.trim(),
      author: author.trim(),
      date: date.trim(),
      message: message.trim(),
    });
  }

  return entries;
}

/**
 * Parse git diff output into structured DiffResult.
 */
function parseDiffOutput(
  output: string,
  fromHash: string,
  toHash: string,
  filePath: string,
): DiffResult {
  const hunks: DiffHunk[] = [];
  const lines = output.split("\n");

  let currentHunk: DiffHunk | null = null;

  for (const line of lines) {
    if (line.startsWith("@@")) {
      // New hunk header
      if (currentHunk) {
        hunks.push(currentHunk);
      }
      currentHunk = { header: line, lines: [] };
    } else if (currentHunk) {
      if (line.startsWith("+")) {
        currentHunk.lines.push({ type: "add", content: line.slice(1) });
      } else if (line.startsWith("-")) {
        currentHunk.lines.push({ type: "delete", content: line.slice(1) });
      } else if (line.startsWith(" ")) {
        currentHunk.lines.push({ type: "context", content: line.slice(1) });
      } else if (line === "" && currentHunk.lines.length > 0) {
        // Empty context line
        currentHunk.lines.push({ type: "context", content: "" });
      }
    }
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  return { fromHash, toHash, filePath, hunks };
}

/**
 * WikiHistory — provides Git-based version history for wiki files.
 */
export class WikiHistory {
  constructor(private vaultPath: string) {}

  /**
   * Check if the vault is a git repository.
   */
  async isGitRepo(): Promise<boolean> {
    return isGitRepo(this.vaultPath);
  }

  /**
   * Get the git history for a specific file.
   *
   * @param relativePath - Path relative to vault root
   * @param limit - Maximum number of entries (default: 20)
   */
  async getFileHistory(
    relativePath: string,
    limit: number = 20,
  ): Promise<HistoryEntry[]> {
    if (!(await this.isGitRepo())) {
      throw new Error("Vault is not a git repository");
    }

    // Use --numstat to get diff stats
    const output = await git(this.vaultPath, [
      "log",
      `--max-count=${limit}`,
      "--format=%h|%an|%aI|%s",
      "--numstat",
      "--",
      relativePath,
    ]);

    const lines = output.trim().split("\n").filter(Boolean);
    const entries: HistoryEntry[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.includes("|")) {
        i++;
        continue;
      }

      const parts = line.split("|");
      if (parts.length < 4) {
        i++;
        continue;
      }

      const [commitHash, author, date, ...messageParts] = parts;
      const entry: HistoryEntry = {
        commitHash: commitHash.trim(),
        author: author.trim(),
        date: date.trim(),
        message: messageParts.join("|").trim(),
      };

      i++;

      // Next line may be numstat (insertions\tdeletions\tpath)
      if (i < lines.length && lines[i].includes("\t")) {
        const statParts = lines[i].split("\t");
        if (statParts.length >= 2) {
          const insertions = parseInt(statParts[0], 10);
          const deletions = parseInt(statParts[1], 10);
          if (!isNaN(insertions) && !isNaN(deletions)) {
            entry.diffStats = { insertions, deletions };
          }
        }
        i++;
      }

      // Skip blank lines
      while (i < lines.length && lines[i].trim() === "") i++;

      entries.push(entry);
    }

    return entries;
  }

  /**
   * Get the diff between two versions of a file.
   *
   * @param relativePath - Path relative to vault root
   * @param fromHash - Source commit hash
   * @param toHash - Target commit hash (default: working tree)
   */
  async getDiff(
    relativePath: string,
    fromHash: string,
    toHash?: string,
  ): Promise<DiffResult> {
    if (!(await this.isGitRepo())) {
      throw new Error("Vault is not a git repository");
    }

    const args = ["diff", "--unified=3"];
    if (toHash) {
      args.push(fromHash, toHash, "--", relativePath);
    } else {
      args.push(fromHash, "--", relativePath);
    }

    const output = await git(this.vaultPath, args);
    return parseDiffOutput(output, fromHash, toHash || "HEAD", relativePath);
  }

  /**
   * Get the content of a file at a specific commit.
   */
  async getFileAtCommit(
    relativePath: string,
    commitHash: string,
  ): Promise<string> {
    if (!(await this.isGitRepo())) {
      throw new Error("Vault is not a git repository");
    }

    return git(this.vaultPath, ["show", `${commitHash}:${relativePath}`]);
  }

  /**
   * Get recent changes across the wiki directory.
   *
   * @param limit - Maximum number of commits (default: 10)
   * @param wikiSubdir - Subdirectory to filter (e.g., "Molly/Wiki")
   */
  async getRecentChanges(
    limit: number = 10,
    wikiSubdir?: string,
  ): Promise<RecentChange[]> {
    if (!(await this.isGitRepo())) {
      throw new Error("Vault is not a git repository");
    }

    const args = [
      "log",
      `--max-count=${limit}`,
      "--format=%h|%an|%aI|%s",
      "--name-only",
    ];

    if (wikiSubdir) {
      args.push("--", wikiSubdir);
    }

    const output = await git(this.vaultPath, args);
    const lines = output.trim().split("\n");
    const changes: RecentChange[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.includes("|")) {
        i++;
        continue;
      }

      const parts = line.split("|");
      if (parts.length < 4) {
        i++;
        continue;
      }

      const [commitHash, author, date, ...messageParts] = parts;
      const entry: RecentChange = {
        commitHash: commitHash.trim(),
        author: author.trim(),
        date: date.trim(),
        message: messageParts.join("|").trim(),
        files: [],
      };

      i++;

      // Collect file names (one per line until blank line)
      while (i < lines.length && lines[i].trim() !== "") {
        const filePath = lines[i].trim();
        if (filePath) {
          entry.files.push(filePath);
        }
        i++;
      }

      // Skip blank lines
      while (i < lines.length && lines[i].trim() === "") i++;

      changes.push(entry);
    }

    return changes;
  }

  /**
   * Get the full git log for the wiki directory (all changes).
   */
  async getWikiLog(limit: number = 20): Promise<HistoryEntry[]> {
    return this.getFileHistory(".", limit);
  }
}
