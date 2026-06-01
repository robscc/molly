/**
 * HTTP authentication middleware for Hono.
 *
 * Extracts Bearer token from Authorization header or query param,
 * validates against CredentialStore, checks scope permissions.
 */
import type { Context, Next } from "hono";
import type { CredentialStore } from "./credential-store.js";
import type { Scope, ValidatedToken } from "./types.js";

/** Paths that don't require authentication */
const AUTH_WHITELIST: Array<{ method: string; path: string }> = [
  { method: "GET", path: "/health" },
  { method: "POST", path: "/api/auth/login" },
];

/** Scope → allowed operations */
const SCOPE_RULES: Record<Scope, { get: boolean; mutate: boolean | string[]; ws: boolean }> = {
  full: { get: true, mutate: true, ws: true },
  bot: {
    get: true,
    mutate: ["/api/sessions", "/api/memory"],
    ws: true,
  },
  readonly: { get: true, mutate: false, ws: true },
};

function isWhitelisted(method: string, path: string): boolean {
  return AUTH_WHITELIST.some(
    (r) => r.method === method && (r.path === path || path.startsWith(r.path + "/")),
  );
}

function hasScope(scope: Scope, method: string, path: string): boolean {
  const rules = SCOPE_RULES[scope];
  if (!rules) return false;

  // GET requests
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return rules.get;
  }

  // Mutation requests (POST, PUT, DELETE, PATCH)
  if (rules.mutate === true) return true;
  if (rules.mutate === false) return false;
  if (Array.isArray(rules.mutate)) {
    return rules.mutate.some((prefix) => path.startsWith(prefix));
  }
  return false;
}

/** Extract token from request (Authorization header > query param) */
function extractToken(c: Context): string | null {
  // 1. Authorization: Bearer <token>
  const authHeader = c.req.header("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }

  // 2. Query parameter ?token=
  const queryToken = c.req.query("token");
  if (queryToken) return queryToken;

  return null;
}

export interface AuthContext {
  tokenId: string;
  scope: Scope;
  label: string;
}

/**
 * Create Hono authentication middleware.
 *
 * Usage:
 *   app.use("/api/*", authMiddleware(credentialStore));
 */
export function authMiddleware(credentialStore: CredentialStore) {
  return async (c: Context, next: Next) => {
    const method = c.req.method;
    const path = new URL(c.req.url).pathname;

    // 1. Skip whitelisted paths
    if (isWhitelisted(method, path)) {
      return next();
    }

    // 2. Extract token
    const token = extractToken(c);
    if (!token) {
      return c.json(
        { error: "Unauthorized", hint: "Add header: Authorization: Bearer <token>\nRun: npm run auth show" },
        401,
      );
    }

    // 3. Validate token
    const validated: ValidatedToken | null = credentialStore.validate(token);
    if (!validated) {
      // Check if it's expired vs invalid
      const allTokens = credentialStore.listTokens();
      const existing = allTokens.find((t) => t.token === token);

      if (existing?.revoked) {
        return c.json({ error: "Unauthorized", hint: "Token has been revoked. Run: npm run auth create" }, 401);
      }
      if (existing?.expiresAt && new Date(existing.expiresAt).getTime() < Date.now()) {
        return c.json({ error: "Token expired", hint: `Token expired at ${existing.expiresAt}. Run: npm run auth create` }, 401);
      }
      return c.json({ error: "Unauthorized", hint: "Invalid token. Run: npm run auth show" }, 401);
    }

    // 4. Check scope
    if (!hasScope(validated.scope, method, path)) {
      return c.json(
        { error: "Forbidden", message: `Scope "${validated.scope}" cannot ${method} ${path}`, required: "full" },
        403,
      );
    }

    // 5. Update last used & inject auth context
    credentialStore.touchLastUsed(validated.id);
    c.set("auth", { tokenId: validated.id, scope: validated.scope, label: validated.label } satisfies AuthContext);

    return next();
  };
}
