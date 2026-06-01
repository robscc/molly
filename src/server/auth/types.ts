/**
 * Authentication types for Molly Server.
 *
 * Token format: sk-ml-<40 hex chars>
 * Storage: full token in .molly/credentials.json (protected by .gitignore)
 */

export type Scope = "full" | "bot" | "readonly";

/** A single token entry in credentials.json */
export interface TokenEntry {
  /** Unique identifier */
  id: string;
  /** Redacted prefix for display: "sk-ml-9f8a...0f9a" */
  prefix: string;
  /** Full token string */
  token: string;
  /** ISO 8601 creation timestamp */
  createdAt: string;
  /** ISO 8601 expiration timestamp, null = never expires */
  expiresAt: string | null;
  /** ISO 8601 last validation timestamp */
  lastUsed: string | null;
  /** Permission scope */
  scope: Scope;
  /** Human-readable label */
  label: string;
  /** Whether this token has been explicitly revoked */
  revoked: boolean;
}

/** Structure of .molly/credentials.json */
export interface CredentialData {
  version: number;
  tokens: TokenEntry[];
  server: {
    issuedBy: string;
    createdAt: string;
  };
}

/** Result of a successful token validation */
export interface ValidatedToken {
  id: string;
  scope: Scope;
  label: string;
}
