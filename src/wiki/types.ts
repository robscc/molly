/**
 * WikiLLM type definitions.
 *
 * The Wiki system implements Karpathy's LLM Wiki pattern on top of
 * an Obsidian vault, with document-level access control.
 */

// ─── Permission Types ───

/** Document access level (least → most restrictive) */
export type PermissionLevel = "public" | "internal" | "restricted" | "private";

/** Permission configuration in document frontmatter */
export interface PermissionConfig {
  level: PermissionLevel;
  /** Roles or users who can read (for restricted level) */
  readers?: string[];
  /** Roles or users who can write */
  writers?: string[];
  /** Owner identifier */
  owner?: string;
}

/** Identity of the current session for permission checks */
export interface SessionIdentity {
  /** Channel source */
  channel: "cli" | "dingtalk" | "api";
  /** User identifier (DingTalk userId, CLI username, etc.) */
  userId?: string;
  /** Roles assigned to this session */
  roles: string[];
}

// ─── Wiki Entry Types ───

/** A single wiki page parsed from an Obsidian markdown file */
export interface WikiEntry {
  /** Absolute path to the file */
  path: string;
  /** Path relative to vault root */
  relativePath: string;
  /** Document title (from frontmatter or first H1) */
  title: string;
  /** Short summary (from frontmatter.abstract or first paragraph) */
  summary: string;
  /** Tags from frontmatter */
  tags: string[];
  /** Permission configuration */
  permission: PermissionConfig;
  /** [[wikilinks]] found in the document body */
  links: string[];
  /** Last modified timestamp (ms) */
  modified: number;
  /** SHA-256 checksum of file content */
  checksum: string;
  /** Document type hint from frontmatter */
  type?: string;
  /** Confidence score from frontmatter */
  confidence?: "high" | "medium" | "low";
  /** Source references from frontmatter */
  sources?: string[];
}

// ─── Retrieval Types ───

/** A single retrieval result */
export interface RetrievalResult {
  entry: WikiEntry;
  /** Relevance score 0-1 */
  score: number;
  /** Matched search terms/tags */
  matchedTerms: string[];
  /** Relevant content snippet (first ~300 chars) */
  snippet: string;
}

/** Options for retrieval */
export interface RetrievalOptions {
  /** Maximum results to return (default: 5) */
  topK?: number;
  /** Minimum relevance score (default: 0.3) */
  minScore?: number;
}

// ─── Index Types ───

/** Persisted index metadata */
export interface WikiIndexData {
  /** Vault path this index was built for */
  vaultPath: string;
  /** When the index was last fully rebuilt */
  lastFullScan: number;
  /** All indexed entries */
  entries: WikiEntry[];
}

// ─── Compiler Types ───

/** Result of compiling a raw document into wiki pages */
export interface CompileResult {
  /** Newly created wiki pages */
  created: string[];
  /** Updated wiki pages (appended content / new links) */
  updated: string[];
  /** Cross-links inserted into existing pages */
  newLinks: Array<{ from: string; to: string }>;
  /** Auto-discovered associations with existing wiki pages */
  discoveredAssociations: Array<{
    page: string;
    relatedTo: string;
    score: number;
    type: string;
    autoApplied: boolean;
  }>;
}

/** Wiki statistics */
export interface WikiStats {
  totalPages: number;
  totalPagesByDir: Record<string, number>;
  totalLinks: number;
  totalTags: number;
  uniqueTags: string[];
  lastIndexed: number;
  vaultPath: string;
}

// ─── Backlink Types ───

/** A single backlink entry — a page that links TO a target page */
export interface BacklinkEntry {
  /** Title of the page that contains the link */
  fromTitle: string;
  /** Relative path of the source page */
  fromPath: string;
  /** Text surrounding the [[wikilink]] (±50 chars) */
  context: string;
}

/** Map of target title (lowercase) → backlink entries */
export type BacklinkMap = Map<string, BacklinkEntry[]>;

/** A suggested link that could be created but doesn't exist yet */
export interface LinkSuggestion {
  /** Page where the link could be added */
  fromTitle: string;
  fromPath: string;
  /** Page that could be linked to */
  toTitle: string;
  toPath: string;
  /** The text in the body that matches the target title */
  context: string;
}

// ─── Graph Types ───

/** Options for generating a wiki graph */
export interface GraphOptions {
  /** Center page title for ego-graph */
  center?: string;
  /** Max hops from center (default: 2) */
  depth?: number;
  /** Filter by tag */
  tag?: string;
  /** Maximum nodes in graph (default: 30) */
  maxNodes?: number;
  /** Include auto-discovered association edges */
  related?: boolean;
  /** Minimum association score to include in graph (default: 0.5) */
  minAssociationScore?: number;
}

/** A node in the wiki graph */
export interface GraphNode {
  /** Unique node ID (index-based) */
  id: string;
  /** Page title */
  title: string;
  /** Relative path */
  path: string;
  /** Tags for coloring */
  tags: string[];
  /** Total link count (in + out) */
  linkCount: number;
}

// ─── Association Types ───

/** Type of automatic association between two wiki pages */
export type AssociationType =
  | "semantic"      // TF-IDF content similarity
  | "tag-overlap"   // Jaccard tag similarity
  | "co-occur"      // Co-citation (linked from same pages)
  | "temporal"      // Time proximity
  | "hierarchy";    // Broader/narrower concept

/** Breakdown of individual signal scores */
export interface SignalBreakdown {
  semantic?: number;
  tagOverlap?: number;
  coOccur?: number;
  temporal?: number;
  hierarchy?: number;
}

/** An edge in the association graph — an automatically discovered relationship */
export interface AssociationEdge {
  /** Title of source page */
  source: string;
  /** Title of target page */
  target: string;
  /** Composite score 0-1 */
  score: number;
  /** Dominant association type (highest single signal) */
  type: AssociationType;
  /** Full signal breakdown */
  signals: SignalBreakdown;
  /** When this edge was discovered (ms timestamp) */
  discoveredAt: number;
}

/** A cluster of related pages discovered via community detection */
export interface AssociationCluster {
  /** Unique cluster ID */
  id: string;
  /** Auto-generated label from common tags */
  label: string;
  /** Page titles in this cluster */
  members: string[];
  /** Intra-cluster edge density (0-1) */
  density: number;
  /** Most common tags across cluster members */
  topTags: string[];
}

/** Result of finding related pages for a specific page */
export interface RelatedPagesResult {
  /** The page we're finding related pages for */
  title: string;
  /** Related pages sorted by score descending */
  related: Array<{
    title: string;
    path: string;
    score: number;
    type: AssociationType;
    signals: SignalBreakdown;
    tags: string[];
    summary: string;
  }>;
  /** Clusters this page belongs to */
  clusters: AssociationCluster[];
}

/** Result of a global discovery scan */
export interface DiscoveryResult {
  /** When this discovery was run */
  timestamp: number;
  /** Time window start (for --since filtering) */
  since?: number;
  /** Strong associations (score > 0.8) */
  strong: AssociationEdge[];
  /** All associations above minimum threshold */
  all: AssociationEdge[];
  /** Discovered knowledge clusters */
  clusters: AssociationCluster[];
  /** Orphan bridges — previously disconnected pages now linked */
  orphanBridges: AssociationEdge[];
  /** Suggested merge candidates (very high overlap) */
  mergeCandidates: Array<{ pageA: string; pageB: string; overlap: number }>;
  /** Summary stats */
  stats: {
    totalPages: number;
    totalAssociations: number;
    totalClusters: number;
    avgScore: number;
  };
}

/** Options for the association engine */
export interface AssociationOptions {
  /** Minimum score threshold (default: 0.3) */
  minScore?: number;
  /** Maximum related pages to return (default: 10) */
  topK?: number;
  /** Include temporal signal (default: true) */
  includeTemporal?: boolean;
  /** Time decay constant in days for temporal signal (default: 7) */
  temporalTau?: number;
  /** Minimum cluster density (default: 0.4) */
  clusterDensity?: number;
  /** Score threshold for strong associations (default: 0.8) */
  strongThreshold?: number;
  /** Overlap threshold for merge candidates (default: 0.75) */
  mergeThreshold?: number;
}

/** An edge in the wiki graph (with optional association data) */
export interface GraphEdge {
  from: string;
  to: string;
  /** Edge style: explicit wikilink, semantic, strong, temporal */
  style?: "explicit" | "semantic" | "strong" | "temporal";
  /** Association score (for auto-discovered edges) */
  score?: number;
}

/** Complete graph data with Mermaid output */
export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Pre-generated Mermaid diagram code */
  mermaid: string;
  stats: {
    nodes: number;
    edges: number;
    /** Number of disconnected components */
    components: number;
    /** Number of auto-discovered association edges */
    associationEdges?: number;
  };
}

// ─── History Types (Git-based) ───

/** A single git history entry for a wiki file */
export interface HistoryEntry {
  /** Short commit hash */
  commitHash: string;
  /** Author name */
  author: string;
  /** ISO 8601 timestamp */
  date: string;
  /** Commit message */
  message: string;
  /** Diff stats (insertions/deletions) */
  diffStats?: {
    insertions: number;
    deletions: number;
  };
}

/** A single line in a diff hunk */
export interface DiffLine {
  type: "add" | "delete" | "context";
  content: string;
}

/** A diff hunk */
export interface DiffHunk {
  /** Hunk header (e.g., @@ -1,5 +1,7 @@) */
  header: string;
  lines: DiffLine[];
}

/** Result of a git diff between two versions */
export interface DiffResult {
  fromHash: string;
  toHash: string;
  filePath: string;
  hunks: DiffHunk[];
}

/** A recent change entry with affected files */
export interface RecentChange extends HistoryEntry {
  /** Files changed in this commit (relative paths) */
  files: string[];
}
