/**
 * AssociationEngine — automatic knowledge association discovery.
 *
 * Discovers semantic, structural, and temporal relationships between
 * wiki pages without requiring explicit [[wikilinks]].
 *
 * Five signal types:
 *   1. TF-IDF semantic similarity  — content overlap via term frequency
 *   2. Tag Jaccard similarity      — shared tags
 *   3. Co-occurrence               — pages linked from same sources
 *   4. Temporal proximity          — created/modified around same time
 *   5. Hierarchy/coverage          — broader/narrower concept detection
 */
import type {
  WikiEntry,
  AssociationEdge,
  AssociationCluster,
  AssociationOptions,
  AssociationType,
  SignalBreakdown,
  RelatedPagesResult,
  DiscoveryResult,
  SessionIdentity,
} from "./types.js";
import { filterByPermission } from "./permission.js";
import type { WikiIndexer } from "./indexer.js";
import { tokenizeQuery } from "./retriever.js";

// ─── TF-IDF Engine ───

/**
 * Build a term-frequency map for a single document.
 */
function buildTermFrequency(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const token of tokens) {
    tf.set(token, (tf.get(token) || 0) + 1);
  }
  // Normalize by document length
  const total = tokens.length || 1;
  for (const [term, count] of tf) {
    tf.set(term, count / total);
  }
  return tf;
}

/**
 * Build an inverse-document-frequency map across all documents.
 */
function buildIDF(
  allTokens: Map<string, string[]>,
): Map<string, number> {
  const idf = new Map<string, number>();
  const N = allTokens.size;
  if (N === 0) return idf;

  // Count document frequency for each term
  const df = new Map<string, number>();
  for (const [, tokens] of allTokens) {
    const unique = new Set(tokens);
    for (const token of unique) {
      df.set(token, (df.get(token) || 0) + 1);
    }
  }

  // IDF = log(N / df) + 1 (smoothed)
  for (const [term, docFreq] of df) {
    idf.set(term, Math.log(N / docFreq) + 1);
  }

  return idf;
}

/**
 * Compute TF-IDF vector for a document.
 */
function buildTFIDFVector(
  tf: Map<string, number>,
  idf: Map<string, number>,
): Map<string, number> {
  const vector = new Map<string, number>();
  for (const [term, idfVal] of idf) {
    const tfVal = tf.get(term) || 0;
    if (tfVal > 0) {
      vector.set(term, tfVal * idfVal);
    }
  }
  return vector;
}

/**
 * Compute cosine similarity between two sparse vectors.
 */
function cosineSimilarity(
  a: Map<string, number>,
  b: Map<string, number>,
): number {
  if (a.size === 0 || b.size === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (const [term, val] of a) {
    normA += val * val;
    const bVal = b.get(term);
    if (bVal !== undefined) {
      dotProduct += val * bVal;
    }
  }

  for (const [, val] of b) {
    normB += val * val;
  }

  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Tokenize document body for TF-IDF (reuses query tokenizer).
 * Strips frontmatter and wikilink syntax, then tokenizes.
 */
function tokenizeBody(body: string): string[] {
  // Strip wikilinks to plain text
  const clean = body.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g, "$1");
  // Strip markdown formatting
  const stripped = clean
    .replace(/^#+\s+/gm, "")       // headings → plain text
    .replace(/\*\*([^*]+)\*\*/g, "$1") // bold
    .replace(/\*([^*]+)\*/g, "$1")     // italic
    .replace(/`([^`]+)`/g, "$1")       // inline code
    .replace(/```[\s\S]*?```/g, "")    // code blocks
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // links
    .replace(/^[-*+]\s+/gm, "")      // list markers
    .replace(/^>\s+/gm, "")           // blockquotes
    .replace(/\|.*\|/g, "")           // tables
    .replace(/---/g, "");             // horizontal rules

  return tokenizeQuery(stripped);
}

// ─── Signal Calculators ───

/**
 * Signal 1: TF-IDF semantic similarity (weight: 0.35)
 */
function computeSemanticSimilarity(
  vectorA: Map<string, number>,
  vectorB: Map<string, number>,
): number {
  return cosineSimilarity(vectorA, vectorB);
}

/**
 * Signal 2: Tag Jaccard similarity (weight: 0.25)
 */
function computeTagOverlap(tagsA: string[], tagsB: string[]): number {
  if (tagsA.length === 0 || tagsB.length === 0) return 0;

  const setA = new Set(tagsA.map((t) => t.toLowerCase()));
  const setB = new Set(tagsB.map((t) => t.toLowerCase()));

  let intersection = 0;
  for (const tag of setA) {
    if (setB.has(tag)) intersection++;
  }

  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? intersection / union : 0;
}

/**
 * Signal 3: Co-occurrence score (weight: 0.20)
 * Two pages are related if they're linked from the same pages.
 */
function computeCoOccurrence(
  titleA: string,
  titleB: string,
  backlinkSets: Map<string, Set<string>>,
): number {
  const setA = backlinkSets.get(titleA.toLowerCase());
  const setB = backlinkSets.get(titleB.toLowerCase());

  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const page of setA) {
    if (setB.has(page)) intersection++;
  }

  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? intersection / union : 0;
}

/**
 * Signal 4: Temporal proximity (weight: 0.10)
 * Exponential decay based on modification time difference.
 */
function computeTemporalProximity(
  modifiedA: number,
  modifiedB: number,
  tauDays: number = 7,
): number {
  const tauMs = tauDays * 24 * 60 * 60 * 1000;
  const diffMs = Math.abs(modifiedA - modifiedB);
  return Math.exp(-diffMs / tauMs);
}

/**
 * Signal 5: Hierarchy/coverage detection (weight: 0.10)
 * Detects broader/narrower concept relationships.
 */
function computeHierarchy(
  entryA: WikiEntry,
  entryB: WikiEntry,
  bodyA: string,
  bodyB: string,
): number {
  // Check if A is a broader concept that encompasses B
  const titleBLower = entryB.title.toLowerCase();
  const bodyALower = bodyA.toLowerCase();

  // A mentions B's title
  if (!bodyALower.includes(titleBLower)) return 0;

  // A shares significant tags with B
  const sharedTags = entryA.tags.filter((t) =>
    entryB.tags.some((bt) => bt.toLowerCase() === t.toLowerCase()),
  );
  if (entryB.tags.length === 0) return 0;
  const tagCoverage = sharedTags.length / entryB.tags.length;

  // A is substantially larger than B (broader document)
  const sizeRatio = bodyA.length / (bodyB.length || 1);

  // A covers B if: mentions B's title + covers >50% of B's tags + A is >1.5x larger
  if (tagCoverage >= 0.5 && sizeRatio >= 1.5) {
    return Math.min(tagCoverage * 0.7 + Math.min(sizeRatio / 5, 0.3), 1.0);
  }

  // Partial coverage
  if (tagCoverage >= 0.3) {
    return tagCoverage * 0.4;
  }

  return 0;
}

// ─── Weight Configuration ───

const SIGNAL_WEIGHTS = {
  semantic: 0.35,
  tagOverlap: 0.25,
  coOccur: 0.20,
  temporal: 0.10,
  hierarchy: 0.10,
};

const SIGNAL_TO_TYPE: Record<keyof SignalBreakdown, AssociationType> = {
  semantic: "semantic",
  tagOverlap: "tag-overlap",
  coOccur: "co-occur",
  temporal: "temporal",
  hierarchy: "hierarchy",
};

/**
 * Compute composite score from signal breakdown.
 */
function compositeScore(signals: SignalBreakdown): number {
  let score = 0;
  for (const [key, weight] of Object.entries(SIGNAL_WEIGHTS)) {
    const val = signals[key as keyof SignalBreakdown];
    if (val !== undefined) {
      score += val * weight;
    }
  }
  return Math.min(score, 1.0);
}

/**
 * Determine the dominant association type from signal breakdown.
 */
function dominantType(signals: SignalBreakdown): AssociationType {
  let maxVal = 0;
  let maxType: AssociationType = "semantic";

  for (const [key, type] of Object.entries(SIGNAL_TO_TYPE)) {
    const val = signals[key as keyof SignalBreakdown] || 0;
    if (val > maxVal) {
      maxVal = val;
      maxType = type;
    }
  }

  return maxType;
}

// ─── Cluster Detection ───

/**
 * Find connected components using BFS, then filter by density.
 */
function detectClusters(
  entries: WikiEntry[],
  edges: AssociationEdge[],
  minDensity: number = 0.4,
): AssociationCluster[] {
  if (edges.length === 0) return [];

  // Build adjacency list (only for edges above cluster threshold)
  const adj = new Map<string, Set<string>>();
  const edgeSet = new Set<string>();

  for (const edge of edges) {
    if (edge.score < 0.5) continue;
    const key = `${edge.source}|${edge.target}`;
    edgeSet.add(key);

    if (!adj.has(edge.source)) adj.set(edge.source, new Set());
    if (!adj.has(edge.target)) adj.set(edge.target, new Set());
    adj.get(edge.source)!.add(edge.target);
    adj.get(edge.target)!.add(edge.source);
  }

  // BFS to find connected components
  const visited = new Set<string>();
  const components: string[][] = [];

  for (const node of adj.keys()) {
    if (visited.has(node)) continue;

    const component: string[] = [];
    const queue = [node];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      component.push(current);

      for (const neighbor of adj.get(current) || []) {
        if (!visited.has(neighbor)) queue.push(neighbor);
      }
    }

    if (component.length >= 2) {
      components.push(component);
    }
  }

  // Compute density for each component
  const clusters: AssociationCluster[] = [];

  for (const members of components) {
    const memberSet = new Set(members.map((m) => m.toLowerCase()));
    const n = members.length;
    const maxEdges = (n * (n - 1)) / 2;

    // Count internal edges
    let internalEdges = 0;
    for (const edge of edges) {
      if (
        memberSet.has(edge.source.toLowerCase()) &&
        memberSet.has(edge.target.toLowerCase()) &&
        edge.score >= 0.5
      ) {
        internalEdges++;
      }
    }

    const density = maxEdges > 0 ? internalEdges / maxEdges : 0;

    if (density < minDensity) continue;

    // Compute label from common tags
    const entryMap = new Map(entries.map((e) => [e.title.toLowerCase(), e]));
    const tagCounts = new Map<string, number>();
    for (const member of members) {
      const entry = entryMap.get(member.toLowerCase());
      if (entry) {
        for (const tag of entry.tags) {
          tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
        }
      }
    }

    const topTags = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([tag]) => tag);

    const label = topTags.length > 0 ? topTags.join(" + ") : "misc";

    clusters.push({
      id: `cluster-${clusters.length + 1}`,
      label,
      members,
      density: Math.round(density * 100) / 100,
      topTags,
    });
  }

  return clusters;
}

// ─── Source-Aware Pair Filtering ───

/**
 * Normalize a source/title string for comparison.
 * Strips extension, lowercases, trims whitespace/punctuation.
 */
function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/\.(md|markdown)$/, "")
    .replace(/[：:，,\s]+$/, "") // trailing Chinese/English punctuation
    .trim();
}

/**
 * Check if two entries should be skipped for association analysis.
 *
 * Skips:
 * 1. Same entry (self-association)
 * 2. Both compiled from same source document (siblings)
 * 3. One page IS the source of the other (parent-child)
 * 4. Near-duplicate titles (one is normalized substring of other)
 */
function shouldSkipPair(entryA: WikiEntry, entryB: WikiEntry): boolean {
  // 1. Self
  if (entryA.path === entryB.path) return true;

  const titleA = normalizeForCompare(entryA.title);
  const titleB = normalizeForCompare(entryB.title);

  // 4. Near-duplicate titles (e.g. "火山引擎" vs "火山引擎：")
  if (titleA === titleB) return true;
  // One title is a strict prefix of the other (after stripping trailing punctuation)
  if (
    titleA.length > 2 &&
    titleB.length > 2 &&
    (titleA.startsWith(titleB) || titleB.startsWith(titleA))
  ) {
    const longer = titleA.length > titleB.length ? titleA : titleB;
    const shorter = titleA.length > titleB.length ? titleB : titleA;
    // Only skip if the remaining suffix is very short (likely just punctuation)
    const suffix = longer.slice(shorter.length);
    if (suffix.replace(/[^一-龥a-zA-Z0-9]/g, "").length <= 1) {
      return true;
    }
  }

  // 2. Shared source (both compiled from same raw document)
  const sourcesA = (entryA.sources || []).map(normalizeForCompare);
  const sourcesB = (entryB.sources || []).map(normalizeForCompare);
  if (sourcesA.length > 0 && sourcesB.length > 0) {
    for (const sa of sourcesA) {
      if (sourcesB.includes(sa)) return true;
    }
  }

  // 3. Parent-child: one page's title matches the other's source
  if (sourcesA.length > 0 && sourcesA.includes(titleB)) return true;
  if (sourcesB.length > 0 && sourcesB.includes(titleA)) return true;

  return false;
}

// ─── Association Cache ───

/**
 * Cached association graph with TTL and incremental update support.
 */
class AssociationCache {
  private edges: AssociationEdge[] = [];
  private clusters: AssociationCluster[] = [];
  private lastBuilt = 0;
  private ttl = 5 * 60 * 1000; // 5 minutes
  private bodyCache = new Map<string, string>();
  private vectors = new Map<string, Map<string, number>>();

  /** Whether cache is valid */
  isValid(): boolean {
    return this.edges.length > 0 && Date.now() - this.lastBuilt < this.ttl;
  }

  /** Get cached edges */
  getEdges(): AssociationEdge[] {
    return this.edges;
  }

  /** Get cached clusters */
  getClusters(): AssociationCluster[] {
    return this.clusters;
  }

  /** Full rebuild of the association graph */
  build(
    entries: WikiEntry[],
    options: AssociationOptions = {},
  ): { edges: AssociationEdge[]; clusters: AssociationCluster[] } {
    const minScore = options.minScore ?? 0.3;
    const tauDays = options.temporalTau ?? 7;
    const clusterDensity = options.clusterDensity ?? 0.4;

    // Step 1: Tokenize all bodies and build TF-IDF vectors
    const allTokens = new Map<string, string[]>();
    this.bodyCache.clear();

    for (const entry of entries) {
      // Use summary + tags as body proxy (no file I/O needed)
      const bodyText = `${entry.summary} ${entry.tags.join(" ")} ${entry.title}`;
      this.bodyCache.set(entry.path, bodyText);
      allTokens.set(entry.title.toLowerCase(), tokenizeBody(bodyText));
    }

    const idf = buildIDF(allTokens);

    this.vectors.clear();
    for (const [title, tokens] of allTokens) {
      const tf = buildTermFrequency(tokens);
      this.vectors.set(title, buildTFIDFVector(tf, idf));
    }

    // Step 2: Build backlink sets for co-occurrence
    const backlinkSets = new Map<string, Set<string>>();
    for (const entry of entries) {
      for (const link of entry.links) {
        const key = link.toLowerCase();
        if (!backlinkSets.has(key)) backlinkSets.set(key, new Set());
        backlinkSets.get(key)!.add(entry.title.toLowerCase());
      }
    }

    // Step 3: Compute pairwise associations
    const edges: AssociationEdge[] = [];
    const now = Date.now();

    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const entryA = entries[i];
        const entryB = entries[j];

        // Skip source-derived pairs (same source, parent-child, near-duplicate)
        if (shouldSkipPair(entryA, entryB)) continue;

        const titleA = entryA.title.toLowerCase();
        const titleB = entryB.title.toLowerCase();

        // Skip if already explicitly linked
        if (
          entryA.links.some((l) => l.toLowerCase() === titleB) ||
          entryB.links.some((l) => l.toLowerCase() === titleA)
        ) {
          continue;
        }

        const signals: SignalBreakdown = {};

        // Semantic
        const vecA = this.vectors.get(titleA);
        const vecB = this.vectors.get(titleB);
        if (vecA && vecB) {
          const sem = computeSemanticSimilarity(vecA, vecB);
          if (sem > 0.1) signals.semantic = sem;
        }

        // Tag overlap
        const tagSim = computeTagOverlap(entryA.tags, entryB.tags);
        if (tagSim > 0) signals.tagOverlap = tagSim;

        // Co-occurrence
        const coOccur = computeCoOccurrence(
          entryA.title,
          entryB.title,
          backlinkSets,
        );
        if (coOccur > 0) signals.coOccur = coOccur;

        // Temporal
        const temporal = computeTemporalProximity(
          entryA.modified,
          entryB.modified,
          tauDays,
        );
        if (temporal > 0.3) signals.temporal = temporal;

        // Hierarchy (check both directions, take max)
        const bodyA = this.bodyCache.get(entryA.path) || "";
        const bodyB = this.bodyCache.get(entryB.path) || "";
        const hierAB = computeHierarchy(entryA, entryB, bodyA, bodyB);
        const hierBA = computeHierarchy(entryB, entryA, bodyB, bodyA);
        const hierarchy = Math.max(hierAB, hierBA);
        if (hierarchy > 0.2) signals.hierarchy = hierarchy;

        // Composite score
        const score = compositeScore(signals);
        if (score >= minScore) {
          edges.push({
            source: entryA.title,
            target: entryB.title,
            score: Math.round(score * 1000) / 1000,
            type: dominantType(signals),
            signals,
            discoveredAt: now,
          });
        }
      }
    }

    // Sort by score descending
    edges.sort((a, b) => b.score - a.score);

    // Step 4: Detect clusters
    const clusters = detectClusters(entries, edges, clusterDensity);

    this.edges = edges;
    this.clusters = clusters;
    this.lastBuilt = now;

    return { edges, clusters };
  }

  /** Incremental update — only recompute edges involving changed entries */
  incrementalUpdate(
    changedEntries: WikiEntry[],
    allEntries: WikiEntry[],
    options: AssociationOptions = {},
  ): void {
    if (!this.isValid()) {
      this.build(allEntries, options);
      return;
    }

    const changedTitles = new Set(
      changedEntries.map((e) => e.title.toLowerCase()),
    );

    // Remove old edges involving changed entries
    this.edges = this.edges.filter(
      (e) =>
        !changedTitles.has(e.source.toLowerCase()) &&
        !changedTitles.has(e.target.toLowerCase()),
    );

    // Rebuild with full set (the changed entries need new associations)
    this.build(allEntries, options);
  }
}

// ─── Public API ───

/**
 * AssociationEngine — main entry point for knowledge association discovery.
 */
export class AssociationEngine {
  private cache = new AssociationCache();

  constructor(private indexer: WikiIndexer) {}

  /**
   * Build or refresh the association graph.
   */
  buildGraph(
    identity: SessionIdentity,
    options: AssociationOptions = {},
  ): { edges: AssociationEdge[]; clusters: AssociationCluster[] } {
    const entries = this.indexer.getEntries();
    const accessible = filterByPermission(entries, identity);
    return this.cache.build(accessible, options);
  }

  /**
   * Get related pages for a specific page title.
   */
  findRelated(
    title: string,
    identity: SessionIdentity,
    options: AssociationOptions = {},
  ): RelatedPagesResult {
    const topK = options.topK ?? 10;
    const entries = this.indexer.getEntries();
    const accessible = filterByPermission(entries, identity);
    const entryMap = new Map(
      accessible.map((e) => [e.title.toLowerCase(), e]),
    );

    // Ensure graph is built
    if (!this.cache.isValid()) {
      this.cache.build(accessible, options);
    }

    const titleLower = title.toLowerCase();
    const edges = this.cache.getEdges();
    const clusters = this.cache.getClusters();

    // Find all edges involving this page
    const relatedEdges = edges
      .filter(
        (e) =>
          e.source.toLowerCase() === titleLower ||
          e.target.toLowerCase() === titleLower,
      )
      .slice(0, topK);

    // Map to result format
    const related = relatedEdges.map((edge) => {
      const isSource = edge.source.toLowerCase() === titleLower;
      const relatedTitle = isSource ? edge.target : edge.source;
      const entry = entryMap.get(relatedTitle.toLowerCase());

      return {
        title: relatedTitle,
        path: entry?.relativePath || "",
        score: edge.score,
        type: edge.type,
        signals: edge.signals,
        tags: entry?.tags || [],
        summary: entry?.summary || "",
      };
    });

    // Find clusters containing this page
    const pageClusters = clusters.filter((c) =>
      c.members.some((m) => m.toLowerCase() === titleLower),
    );

    return {
      title,
      related,
      clusters: pageClusters,
    };
  }

  /**
   * Run a global discovery scan — find all associations, clusters,
   * orphan bridges, and merge candidates.
   */
  discover(
    identity: SessionIdentity,
    options: AssociationOptions = {},
  ): DiscoveryResult {
    const entries = this.indexer.getEntries();
    const accessible = filterByPermission(entries, identity);
    const strongThreshold = options.strongThreshold ?? 0.8;
    const mergeThreshold = options.mergeThreshold ?? 0.75;

    // Ensure graph is built
    if (!this.cache.isValid()) {
      this.cache.build(accessible, options);
    }

    const allEdges = this.cache.getEdges();
    const clusters = this.cache.getClusters();
    const entryMap = new Map(
      accessible.map((e) => [e.title.toLowerCase(), e]),
    );

    // Strong associations
    const strong = allEdges.filter((e) => e.score >= strongThreshold);

    // Orphan bridges — associations connecting pages that have no explicit links
    const orphanTitles = new Set(
      this.indexer.getOrphanPages().map((e) => e.title.toLowerCase()),
    );
    const orphanBridges = allEdges.filter(
      (e) =>
        orphanTitles.has(e.source.toLowerCase()) ||
        orphanTitles.has(e.target.toLowerCase()),
    );

    // Merge candidates — very high tag + semantic overlap
    const mergeCandidates = allEdges
      .filter((e) => {
        const combined =
          (e.signals.semantic || 0) * 0.5 + (e.signals.tagOverlap || 0) * 0.5;
        return combined >= mergeThreshold;
      })
      .map((e) => ({
        pageA: e.source,
        pageB: e.target,
        overlap: Math.round(
          ((e.signals.semantic || 0) * 0.5 + (e.signals.tagOverlap || 0) * 0.5) *
            100,
        ) / 100,
      }));

    // Stats
    const avgScore =
      allEdges.length > 0
        ? allEdges.reduce((sum, e) => sum + e.score, 0) / allEdges.length
        : 0;

    return {
      timestamp: Date.now(),
      strong,
      all: allEdges,
      clusters,
      orphanBridges,
      mergeCandidates,
      stats: {
        totalPages: accessible.length,
        totalAssociations: allEdges.length,
        totalClusters: clusters.length,
        avgScore: Math.round(avgScore * 1000) / 1000,
      },
    };
  }

  /**
   * Get raw edges from the cache (for graph integration).
   */
  getEdges(): AssociationEdge[] {
    return this.cache.getEdges();
  }

  /**
   * Get clusters from the cache.
   */
  getClusters(): AssociationCluster[] {
    return this.cache.getClusters();
  }

  /**
   * Check if the cache is valid.
   */
  isCacheValid(): boolean {
    return this.cache.isValid();
  }

  /**
   * Invalidate the cache (force rebuild on next call).
   */
  invalidateCache(): void {
    this.cache = new AssociationCache();
  }
}

// ─── Type Icon Map (for display) ───

export const ASSOCIATION_ICONS: Record<AssociationType, string> = {
  semantic: "📝",
  "tag-overlap": "🏷",
  "co-occur": "🔗",
  temporal: "⏰",
  hierarchy: "🌳",
};

export const ASSOCIATION_LABELS: Record<AssociationType, string> = {
  semantic: "semantic",
  "tag-overlap": "tag-overlap",
  "co-occur": "co-occur",
  temporal: "temporal",
  hierarchy: "hierarchy",
};
