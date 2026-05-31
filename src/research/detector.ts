import type { ResearchPhase, ResearchPhaseName } from "../shared/protocol.js";

/**
 * Detect research phase transitions from streaming text.
 *
 * The deep-research skill instructs the model to output specific phase markers.
 * This parser detects them and returns structured phase information.
 */

/** Phase marker patterns that the skill instructs the model to output */
const PHASE_MARKERS: Array<{ pattern: RegExp; phase: ResearchPhaseName; extractProgress: (match: RegExpMatchArray) => string }> = [
  {
    pattern: /📋\s*Phase\s*1[:：]/i,
    phase: "plan",
    extractProgress: (m) => `Planning research...`,
  },
  {
    pattern: /🔍\s*Phase\s*2[:：]/i,
    phase: "research",
    extractProgress: (m) => `Searching sources...`,
  },
  {
    pattern: /📝\s*Phase\s*3[:：]/i,
    phase: "synthesize",
    extractProgress: (m) => `Synthesizing report...`,
  },
  {
    pattern: /[✓✔]\s*Phase\s*4[:：]/i,
    phase: "verify",
    extractProgress: (m) => `Verifying citations...`,
  },
  {
    pattern: /💾\s*Phase\s*5[:：]/i,
    phase: "persist",
    extractProgress: (m) => `Saving report...`,
  },
];

/**
 * Check if a text chunk contains a research phase marker.
 * Returns the detected phase or null.
 */
export function detectResearchPhase(text: string): ResearchPhase | null {
  for (const marker of PHASE_MARKERS) {
    const match = text.match(marker.pattern);
    if (match) {
      // Try to extract more context after the marker
      const afterMarker = text.slice(match.index! + match[0].length).trim();
      const progress = afterMarker
        ? afterMarker.split("\n")[0].slice(0, 120)
        : marker.extractProgress(match);

      return {
        phase: marker.phase,
        progress,
      };
    }
  }
  return null;
}

/**
 * Extract source count from research progress text.
 * Matches patterns like "found 12 sources", "12 sources so far", "搜索了15个来源"
 */
export function extractSourceCount(text: string): number | null {
  const patterns = [
    /(?:found|搜索了?|找到)\s*(\d+)\s*(?:sources?|来源|条结果)/i,
    /(\d+)\s*(?:sources?(?:\s*so\s*far)?|个来源)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return parseInt(match[1], 10);
    }
  }
  return null;
}

/**
 * Detect subtopic completion in research output.
 * Matches patterns like:
 *   "✅ Subtopic 1: [title] — 5 sources"
 *   "✅ [title] — 4 sources"
 */
export function detectSubtopicCompletion(text: string): Array<{ subtopic: string; sourceCount: number }> {
  const results: Array<{ subtopic: string; sourceCount: number }> = [];
  const patterns = [
    /✅\s*(?:Subtopic\s*\d+[:：]\s*)?([^\n—-]+?)\s*—\s*(\d+)\s*(?:sources?|来源)/gi,
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      results.push({
        subtopic: match[1].trim(),
        sourceCount: parseInt(match[2], 10),
      });
    }
  }

  return results;
}

/**
 * Check if a user message is a /deep command.
 */
export function isDeepResearchCommand(input: string): boolean {
  return input.trim().startsWith("/deep ");
}

/**
 * Extract the research topic from a /deep command.
 */
export function extractResearchTopic(input: string): string {
  return input.trim().replace(/^\/deep\s+/, "").trim();
}
