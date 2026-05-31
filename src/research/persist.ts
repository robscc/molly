import { existsSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Config } from "../config.js";

/** A source/reference found during research */
export interface ResearchSource {
  title: string;
  url: string;
  retrievedAt: string;
}

/** Research report metadata and content */
export interface ResearchReport {
  /** The research topic/query */
  topic: string;
  /** Tags for categorization */
  tags: string[];
  /** Report body in markdown (without frontmatter and references) */
  content: string;
  /** Cited sources */
  sources: ResearchSource[];
  /** Overall confidence: high, medium, low */
  confidence: "high" | "medium" | "low";
  /** Optional summary/abstract */
  abstract?: string;
  /** Optional aliases for Obsidian */
  aliases?: string[];
}

/** Result of persisting a report */
export interface PersistResult {
  /** Absolute path where the report was saved */
  filePath: string;
  /** Whether saved to Obsidian vault or fallback directory */
  savedTo: "obsidian" | "data-dir";
  /** Generated filename */
  filename: string;
}

/**
 * Sanitize a topic string into a safe filename component.
 * Removes/replaces characters that are invalid in filenames.
 */
export function sanitizeTopic(topic: string): string {
  return topic
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")  // Remove invalid chars
    .replace(/\s+/g, "_")                     // Spaces → underscores
    .replace(/_+/g, "_")                      // Collapse multiple underscores
    .replace(/^_|_$/g, "")                    // Trim leading/trailing underscores
    .slice(0, 80);                            // Max length
}

/**
 * Format a date as YYYY-MM-DD
 */
export function formatDate(date: Date): string {
  return date.toISOString().split("T")[0];
}

/**
 * Generate YAML frontmatter for an Obsidian research report.
 */
export function generateFrontmatter(report: ResearchReport, date: Date): string {
  const lines: string[] = [
    "---",
    `title: "${report.topic.replace(/"/g, '\\"')}"`,
    `date: ${date.toISOString()}`,
    `topic: "${report.topic.replace(/"/g, '\\"')}"`,
    `tags: [${report.tags.map((t) => `"${t}"`).join(", ")}]`,
    `sources: ${report.sources.length}`,
    `confidence: ${report.confidence}`,
    `status: completed`,
  ];

  if (report.aliases && report.aliases.length > 0) {
    lines.push(`aliases: [${report.aliases.map((a) => `"${a}"`).join(", ")}]`);
  }

  lines.push("---");
  return lines.join("\n");
}

/**
 * Generate the references section from sources.
 */
export function generateReferences(sources: ResearchSource[]): string {
  if (sources.length === 0) return "";

  const lines = sources.map(
    (s, i) => `[${i + 1}] [${s.title}](${s.url}) — Retrieved ${s.retrievedAt}`
  );

  return `\n---\n\n## References\n\n${lines.join("\n")}\n`;
}

/**
 * Build the complete markdown document from a research report.
 */
export function buildReportMarkdown(report: ResearchReport, date: Date): string {
  const parts: string[] = [];

  // Frontmatter
  parts.push(generateFrontmatter(report, date));
  parts.push("");

  // Title
  parts.push(`# ${report.topic}`);
  parts.push("");

  // Abstract (if provided)
  if (report.abstract) {
    parts.push("> [!abstract] Abstract");
    for (const line of report.abstract.split("\n")) {
      parts.push(`> ${line}`);
    }
    parts.push("");
  }

  // Body content
  parts.push(report.content.trim());
  parts.push("");

  // References
  parts.push(generateReferences(report.sources));

  return parts.join("\n");
}

/**
 * Persist a research report to disk.
 *
 * - If Obsidian vault is configured: saves to {vaultPath}/{researchDir}/
 * - Otherwise: saves to {dataDir}/research/
 *
 * @param report - The research report to save
 * @param config - Molly config (for obsidian settings and dataDir)
 * @param date - Optional date override (defaults to now)
 * @returns Information about where the report was saved
 */
export async function persistReport(
  report: ResearchReport,
  config: Config,
  date?: Date,
): Promise<PersistResult> {
  const now = date ?? new Date();
  const dateStr = formatDate(now);
  const safeTopic = sanitizeTopic(report.topic);
  const filename = `${dateStr}_${safeTopic}.md`;
  const content = buildReportMarkdown(report, now);

  // Determine target directory
  let targetDir: string;
  let savedTo: "obsidian" | "data-dir";

  if (config.obsidian?.vaultPath) {
    // Save to Obsidian vault
    targetDir = join(config.obsidian.vaultPath, config.obsidian.researchDir);
    savedTo = "obsidian";
  } else {
    // Fallback: save to data/research/
    targetDir = join(config.dataDir, "research");
    savedTo = "data-dir";
  }

  // Ensure directory exists
  if (!existsSync(targetDir)) {
    mkdirSync(targetDir, { recursive: true });
  }

  const filePath = join(targetDir, filename);
  await writeFile(filePath, content, "utf-8");

  return { filePath, savedTo, filename };
}
