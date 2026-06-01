/**
 * Authentication API routes.
 *
 * POST /api/auth/login     — Token exchange (whitelisted, validates root token in body)
 * GET  /api/auth/tokens    — List all tokens (requires full scope)
 * POST /api/auth/tokens    — Create a new token (requires full scope)
 * DELETE /api/auth/tokens/:id — Revoke a token (requires full scope)
 */
import type { Hono } from "hono";
import type { CredentialStore } from "../auth/credential-store.js";
import type { TokenWatcher } from "../auth/token-watcher.js";

export function registerAuthRoutes(app: Hono, credentialStore: CredentialStore, tokenWatcher: TokenWatcher) {
  // ─── Login (whitelisted, no middleware auth) ───

  app.post("/api/auth/login", async (c) => {
    try {
      const body = await c.req.json();
      const { token, label } = body;

      if (!token) {
        return c.json({ error: "token is required" }, 400);
      }

      // Validate the provided token
      const validated = credentialStore.validate(token);
      if (!validated) {
        return c.json({ error: "Invalid or expired token" }, 401);
      }

      // Only full-scope tokens can be used for login
      if (validated.scope !== "full") {
        return c.json({ error: "Login requires a full-scope token" }, 403);
      }

      // Create a new token for this client
      const newToken = credentialStore.createToken({
        scope: "full",
        label: label || "Remote CLI",
        expiresAt: null,
      });

      return c.json({
        success: true,
        token: newToken,
        scope: "full",
        message: "Authenticated. Save this token — it won't be shown again.",
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // ─── Token management (requires full scope via middleware) ───

  app.get("/api/auth/tokens", async (c) => {
    try {
      const tokens = credentialStore.listTokens().map((t) => ({
        id: t.id,
        prefix: t.prefix,
        scope: t.scope,
        label: t.label,
        createdAt: t.createdAt,
        expiresAt: t.expiresAt,
        lastUsed: t.lastUsed,
        revoked: t.revoked,
        // Note: full token is NOT exposed via API
      }));
      return c.json({ tokens });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.post("/api/auth/tokens", async (c) => {
    try {
      const body = await c.req.json();
      const { scope, label, expiresIn } = body;

      if (!scope || !["full", "bot", "readonly"].includes(scope)) {
        return c.json({ error: "Invalid scope. Use: full, bot, readonly" }, 400);
      }

      if (!label) {
        return c.json({ error: "label is required" }, 400);
      }

      // Parse expiresIn (e.g., "180d", "7d", "1y", "never")
      let expiresAt: string | null = null;
      if (expiresIn && expiresIn !== "never") {
        const match = expiresIn.match(/^(\d+)(d|y)$/);
        if (!match) {
          return c.json({ error: "Invalid expiresIn format. Use: 7d, 30d, 180d, 1y, never" }, 400);
        }
        const amount = parseInt(match[1], 10);
        const unit = match[2];
        const date = new Date();
        if (unit === "d") date.setDate(date.getDate() + amount);
        if (unit === "y") date.setFullYear(date.getFullYear() + amount);
        expiresAt = date.toISOString();
      }

      const token = credentialStore.createToken({
        scope,
        label,
        expiresAt,
      });

      return c.json({
        success: true,
        token,
        id: credentialStore.listTokens().at(-1)?.id,
        scope,
        label,
        expiresAt,
        message: "Token created. Save it now — it won't be shown again.",
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.delete("/api/auth/tokens/:id", async (c) => {
    try {
      const tokenId = c.req.param("id");
      const revoked = credentialStore.revokeToken(tokenId);
      if (!revoked) {
        return c.json({ error: "Token not found" }, 404);
      }
      // Immediately kick any active connections using this token
      tokenWatcher.kickByToken(tokenId, "token_revoked", "Token revoked by admin");
      return c.json({ success: true, message: `Token ${tokenId} revoked. Active connections kicked.` });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
