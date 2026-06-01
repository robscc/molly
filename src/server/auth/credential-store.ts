/**
 * CredentialStore — manages server authentication tokens.
 *
 * Tokens are generated as `sk-ml-<40 hex chars>` and stored in full
 * in .molly/credentials.json (protected by .gitignore).
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { TokenEntry, Scope, CredentialData, ValidatedToken } from "./types.js";

/** Generate a random token ID */
function generateId(): string {
  return randomBytes(4).toString("hex");
}

/** Generate a random token: sk-ml-<40 hex chars> */
function generateToken(): string {
  return `sk-ml-${randomBytes(20).toString("hex")}`;
}

/** Create display prefix: "sk-ml-9f8a...0f9a" */
function tokenPrefix(token: string): string {
  return `${token.slice(0, 10)}...${token.slice(-4)}`;
}

export class CredentialStore {
  private data: CredentialData;
  private filePath: string;

  private constructor(filePath: string, data: CredentialData) {
    this.filePath = filePath;
    this.data = data;
  }

  /**
   * Load or create credential store.
   * If file doesn't exist, creates it with an initial root token.
   * Returns the store and the initial token (if newly created, null otherwise).
   */
  static loadOrCreate(filePath: string): { store: CredentialStore; initialToken: string | null } {
    if (existsSync(filePath)) {
      try {
        const raw = readFileSync(filePath, "utf-8");
        const data = JSON.parse(raw) as CredentialData;
        if (!data.version || !Array.isArray(data.tokens)) {
          throw new Error("Invalid credentials.json format");
        }
        return { store: new CredentialStore(filePath, data), initialToken: null };
      } catch (err) {
        console.warn(`⚠️ Failed to load credentials.json, creating new: ${err}`);
      }
    }

    // Create new with initial root token
    const token = generateToken();
    const now = new Date().toISOString();
    const entry: TokenEntry = {
      id: generateId(),
      prefix: tokenPrefix(token),
      token,
      createdAt: now,
      expiresAt: null,
      lastUsed: null,
      scope: "full",
      label: "Root (auto-generated)",
      revoked: false,
    };

    const data: CredentialData = {
      version: 1,
      tokens: [entry],
      server: { issuedBy: "molly-server", createdAt: now },
    };

    // Ensure directory exists
    const dir = dirname(filePath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    const store = new CredentialStore(filePath, data);
    store.save();
    return { store, initialToken: token };
  }

  /** Persist to disk */
  private save(): void {
    writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), "utf-8");
  }

  /** Reload from disk (used by TokenWatcher before scanning) */
  reload(): void {
    if (existsSync(this.filePath)) {
      try {
        const raw = readFileSync(this.filePath, "utf-8");
        const data = JSON.parse(raw) as CredentialData;
        if (data.version && Array.isArray(data.tokens)) {
          this.data = data;
        }
      } catch {
        // Keep existing data on reload failure
      }
    }
  }

  /**
   * Validate a token string. Returns the validated token info or null.
   * Checks: existence, not revoked, not expired.
   */
  validate(token: string): ValidatedToken | null {
    if (!token) return null;
    const entry = this.data.tokens.find((t) => t.token === token);
    if (!entry) return null;
    if (entry.revoked) return null;
    if (entry.expiresAt && new Date(entry.expiresAt).getTime() < Date.now()) return null;
    return { id: entry.id, scope: entry.scope, label: entry.label };
  }

  /** Update lastUsed timestamp for a token */
  touchLastUsed(tokenId: string): void {
    const entry = this.data.tokens.find((t) => t.id === tokenId);
    if (entry) {
      entry.lastUsed = new Date().toISOString();
      this.save();
    }
  }

  /**
   * Create a new token.
   * Returns the full token string.
   */
  createToken(opts: {
    scope: Scope;
    label: string;
    expiresAt?: string | null;
  }): string {
    const token = generateToken();
    const entry: TokenEntry = {
      id: generateId(),
      prefix: tokenPrefix(token),
      token,
      createdAt: new Date().toISOString(),
      expiresAt: opts.expiresAt ?? null,
      lastUsed: null,
      scope: opts.scope,
      label: opts.label,
      revoked: false,
    };
    this.data.tokens.push(entry);
    this.save();
    return token;
  }

  /** Revoke a token by ID. Returns true if found. */
  revokeToken(tokenId: string): boolean {
    const entry = this.data.tokens.find((t) => t.id === tokenId);
    if (!entry) return false;
    entry.revoked = true;
    this.save();
    return true;
  }

  /** Get all expired (non-revoked) tokens */
  getExpiredTokens(): TokenEntry[] {
    const now = Date.now();
    return this.data.tokens.filter(
      (t) => !t.revoked && t.expiresAt && new Date(t.expiresAt).getTime() < now,
    );
  }

  /** Mark a token as expired (sets revoked flag) */
  markExpired(tokenId: string): void {
    const entry = this.data.tokens.find((t) => t.id === tokenId);
    if (entry) {
      entry.revoked = true;
      this.save();
    }
  }

  /** List all tokens (without hashes) */
  listTokens(): TokenEntry[] {
    return [...this.data.tokens];
  }

  /** Find a token entry by ID */
  getToken(tokenId: string): TokenEntry | undefined {
    return this.data.tokens.find((t) => t.id === tokenId);
  }

  /** Delete a token entry by ID */
  deleteToken(tokenId: string): boolean {
    const idx = this.data.tokens.findIndex((t) => t.id === tokenId);
    if (idx === -1) return false;
    this.data.tokens.splice(idx, 1);
    this.save();
    return true;
  }
}
