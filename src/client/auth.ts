/**
 * Client-side token discovery (ADC — Application Default Credentials pattern).
 *
 * Lookup priority:
 *   1. MOLLY_SERVER_TOKEN environment variable
 *   2. .molly/credentials.json (project-level, same machine as server)
 *   3. ~/.molly/credentials.json (user-level, set by `molly login`)
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

interface ClientCredentials {
  version: number;
  tokens: Array<{
    id: string;
    token: string;
    scope: string;
    label: string;
    expiresAt: string | null;
  }>;
}

/** Cached token (set on first discovery, reused by authFetch) */
let cachedToken: string | null = null;

/**
 * Discover a valid token using ADC lookup.
 * Returns the first full-scope token found, or null.
 * Caches the result for subsequent calls.
 */
export function discoverToken(): string | null {
  if (cachedToken) return cachedToken;

  // 1. Environment variable
  const envToken = process.env.MOLLY_SERVER_TOKEN;
  if (envToken) {
    cachedToken = envToken;
    return envToken;
  }

  // 2. Project-level credentials
  const projectCreds = join(process.cwd(), ".molly", "credentials.json");
  const token = readTokenFromFile(projectCreds);
  if (token) {
    cachedToken = token;
    return token;
  }

  // 3. User-level credentials (from molly login)
  const userCreds = join(homedir(), ".molly", "credentials.json");
  const userToken = readTokenFromFile(userCreds);
  if (userToken) {
    cachedToken = userToken;
    return userToken;
  }

  return null;
}

/**
 * Get the cached token (must call discoverToken first).
 */
export function getToken(): string | null {
  return cachedToken;
}

/**
 * Read the first valid full-scope token from a credentials file.
 * Note: client-side credentials.json stores full tokens (not hashed).
 */
function readTokenFromFile(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf-8");
    const data = JSON.parse(raw) as ClientCredentials;
    if (!data.tokens || !Array.isArray(data.tokens)) return null;

    // Find first non-expired, full-scope token
    const now = Date.now();
    for (const entry of data.tokens) {
      if (entry.scope !== "full") continue;
      if (entry.expiresAt && new Date(entry.expiresAt).getTime() < now) continue;
      if (entry.token) return entry.token;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Save a token to user-level credentials (used by `molly login`).
 */
export function saveUserToken(token: string, label: string = "Remote CLI"): void {
  const userDir = join(homedir(), ".molly");
  const filePath = join(userDir, "credentials.json");

  if (!existsSync(userDir)) {
    const { mkdirSync } = require("node:fs");
    mkdirSync(userDir, { recursive: true });
  }

  const data: ClientCredentials = {
    version: 1,
    tokens: [
      {
        id: `remote-${Date.now().toString(36)}`,
        token,
        scope: "full",
        label,
        expiresAt: null,
      },
    ],
  };

  const { writeFileSync } = require("node:fs");
  writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

/**
 * Authenticated fetch — automatically adds Bearer token to requests.
 * Uses the cached token from discoverToken().
 */
export async function authFetch(url: string, options?: RequestInit): Promise<Response> {
  const token = getToken();
  if (!token) {
    throw new Error("No authentication token available. Call discoverToken() first.");
  }

  const headers = new Headers(options?.headers);
  headers.set("Authorization", `Bearer ${token}`);

  return fetch(url, { ...options, headers });
}
