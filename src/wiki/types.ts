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
