/**
 * WikiRetriever — multi-signal relevance scoring + permission filtering.
 *
 * Scoring signals (no vector DB needed):
 *   1. Tag match       — query keywords match document tags
 *   2. Title match     — query keywords appear in title
 *   3. Summary match   — query keywords appear in summary
 *   4. Wikilink graph  — documents linked from already-matched docs score higher
 *   5. Time decay      — more recently modified docs score higher
 *   6. Permission      — documents the session can't read are filtered out
 */
import type { WikiEntry, RetrievalResult, RetrievalOptions, SessionIdentity } from "./types.js";
import { filterByPermission } from "./permission.js";
import type { WikiIndexer } from "./indexer.js";

/** Tokenize a query string into keywords */
export function tokenizeQuery(query: string): string[] {
  const tokens: string[] = [];

  // Split into segments by whitespace first
  const segments = query.toLowerCase().split(/\s+/).filter(Boolean);

  for (const segment of segments) {
    // Check if segment contains Chinese characters
    const hasChinese = /[一-龥]/.test(segment);

    if (hasChinese) {
      // For Chinese text, use character n-grams (bigrams and trigrams)
      // This is a simple approach that works well for search without requiring a full NLP tokenizer
      const chars = segment.split("");

      // Add individual characters (unigrams)
      for (const char of chars) {
        if (/[一-龥]/.test(char)) {
          tokens.push(char);
        }
      }

      // Add bigrams (2-char combinations)
      for (let i = 0; i < chars.length - 1; i++) {
        const bigram = chars[i] + chars[i + 1];
        if (/[一-龥]{2}/.test(bigram)) {
          tokens.push(bigram);
        }
      }

      // Add trigrams (3-char combinations) for longer phrases
      for (let i = 0; i < chars.length - 2; i++) {
        const trigram = chars[i] + chars[i + 1] + chars[i + 2];
        if (/[一-龥]{3}/.test(trigram)) {
          tokens.push(trigram);
        }
      }
    } else {
      // For non-Chinese text, use standard word tokenization
      const cleaned = segment.replace(/[^\p{L}\p{N}-]/gu, " ");
      const words = cleaned.split(/\s+/).filter((t) => t.length >= 2);
      tokens.push(...words);
    }
  }

  // Deduplicate and return
  return [...new Set(tokens)];
}

/**
 * Score a single entry against query tokens.
 * Returns { score, matchedTerms }.
 */
export function scoreEntry(
  entry: WikiEntry,
  tokens: string[],
  now: number,
): { score: number; matchedTerms: string[] } {
  let score = 0;
  const matchedTerms: string[] = [];
  const titleLower = entry.title.toLowerCase();
  const summaryLower = entry.summary.toLowerCase();
  const tagsLower = entry.tags.map((t) => t.toLowerCase());

  // Track which fields matched to avoid double-counting
  const titleMatched = new Set<string>();
  const summaryMatched = new Set<string>();
  const tagMatched = new Set<string>();

  for (const token of tokens) {
    // Tag match (highest weight: 0.4)
    if (!tagMatched.has(token) && tagsLower.some((t) => t.includes(token) || token.includes(t))) {
      score += 0.4;
      matchedTerms.push(`tag:${token}`);
      tagMatched.add(token);
    }

    // Title match (weight: 0.3)
    if (!titleMatched.has(token) && titleLower.includes(token)) {
      score += 0.3;
      matchedTerms.push(`title:${token}`);
      titleMatched.add(token);
    }

    // Summary match (weight: 0.15)
    if (!summaryMatched.has(token) && summaryLower.includes(token)) {
      score += 0.15;
      matchedTerms.push(`summary:${token}`);
      summaryMatched.add(token);
    }
  }

  // Time decay: docs modified within last 7 days get a small boost
  // Only apply when there's a base score from keyword matches
  if (score > 0) {
    const daysSinceModified = (now - entry.modified) / (1000 * 60 * 60 * 24);
    if (daysSinceModified < 7) {
      score += 0.05 * (1 - daysSinceModified / 7);
    }
  }

  // Normalize: cap at 1.0
  return { score: Math.min(score, 1.0), matchedTerms };
}

/**
 * Boost scores for documents linked from already high-scoring documents.
 */
function applyWikilinkBoost(
  results: RetrievalResult[],
  allEntries: WikiEntry[],
  boost: number = 0.1,
): RetrievalResult[] {
  // Collect links from top-scoring results
  const linkedTitles = new Set<string>();
  for (const r of results) {
    if (r.score >= 0.3) {
      for (const link of r.entry.links) {
        linkedTitles.add(link.toLowerCase());
      }
    }
  }

  if (linkedTitles.size === 0) return results;

  // Boost entries whose title matches a linked target
  return results.map((r) => {
    if (linkedTitles.has(r.entry.title.toLowerCase()) && r.score < 0.3) {
      return {
        ...r,
        score: Math.min(r.score + boost, 1.0),
        matchedTerms: [...r.matchedTerms, "wikilink"],
      };
    }
    return r;
  });
}

/**
 * WikiRetriever — searches the wiki index for relevant entries.
 */
export class WikiRetriever {
  constructor(private indexer: WikiIndexer) {}

  /**
   * Retrieve the most relevant wiki entries for a query.
   *
   * @param query     - Natural language query (from user message)
   * @param identity  - Session identity for permission filtering
   * @param options   - Retrieval options (topK, minScore)
   */
  retrieve(
    query: string,
    identity: SessionIdentity,
    options?: RetrievalOptions,
  ): RetrievalResult[] {
    const topK = options?.topK ?? 5;
    const minScore = options?.minScore ?? 0.3;
    const now = Date.now();

    // 1. Tokenize query
    const tokens = tokenizeQuery(query);
    if (tokens.length === 0) return [];

    // 2. Get all entries
    const allEntries = this.indexer.getEntries();
    if (allEntries.length === 0) return [];

    // 3. Filter by permission first
    const accessible = filterByPermission(allEntries, identity);

    // 4. Score each entry
    let results: RetrievalResult[] = accessible
      .map((entry) => {
        const { score, matchedTerms } = scoreEntry(entry, tokens, now);
        return {
          entry,
          score,
          matchedTerms,
          snippet: entry.summary.slice(0, 300),
        };
      })
      .filter((r) => r.score >= minScore);

    // 5. Apply wikilink graph boost
    results = applyWikilinkBoost(results, accessible);

    // 6. Sort by score descending
    results.sort((a, b) => b.score - a.score);

    // 7. Return top-K
    return results.slice(0, topK);
  }

  /**
   * Search by tag only (for /wiki search tag:xxx).
   */
  searchByTag(tag: string, identity: SessionIdentity): RetrievalResult[] {
    const entries = this.indexer.findByTag(tag);
    const accessible = filterByPermission(entries, identity);
    return accessible.map((entry) => ({
      entry,
      score: 1.0,
      matchedTerms: [`tag:${tag}`],
      snippet: entry.summary.slice(0, 300),
    }));
  }

  /**
   * Search by title (for /wiki search).
   */
  searchByTitle(query: string, identity: SessionIdentity): RetrievalResult[] {
    const lower = query.toLowerCase();
    const entries = this.indexer.getEntries();
    const accessible = filterByPermission(entries, identity);

    return accessible
      .filter((e) => e.title.toLowerCase().includes(lower))
      .map((entry) => ({
        entry,
        score: 1.0,
        matchedTerms: [`title:${query}`],
        snippet: entry.summary.slice(0, 300),
      }));
  }
}
