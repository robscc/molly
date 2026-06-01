import type { Hono } from "hono";
import { sessionManager } from "../session-manager.js";
import type {
  CreateSessionRequest,
  CreateSessionResponse,
  GetSessionByAliasResponse,
  DeleteSessionByAliasResponse,
} from "../../shared/protocol.js";

export function registerSessionRoutes(app: Hono) {
  // List all sessions
  app.get("/api/sessions", async (c) => {
    try {
      const sessions = await sessionManager.listSessions();
      return c.json({ sessions });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Get session details
  app.get("/api/sessions/:id", async (c) => {
    try {
      const sessionId = c.req.param("id");
      const session = sessionManager.getSession(sessionId);
      if (!session) {
        return c.json({ error: "Session not found" }, 404);
      }
      return c.json(session);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Delete session
  app.delete("/api/sessions/:id", async (c) => {
    try {
      const sessionId = c.req.param("id");
      const deleted = sessionManager.deleteSession(sessionId);
      if (!deleted) {
        return c.json({ error: "Session not found" }, 404);
      }
      return c.json({ success: true });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Get session by alias
  app.get("/api/sessions/by-alias/:alias", async (c) => {
    try {
      const alias = c.req.param("alias");
      const session = await sessionManager.getSessionByAlias(alias);
      const response: GetSessionByAliasResponse = {
        exists: !!session,
        session,
      };
      return c.json(response);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Create session with alias
  app.post("/api/sessions/create", async (c) => {
    try {
      const body: CreateSessionRequest = await c.req.json();
      const { alias } = body;

      if (!alias || typeof alias !== "string") {
        return c.json({ error: "Invalid alias" }, 400);
      }

      // Validate alias format (alphanumeric, hyphens, underscores only)
      if (!/^[a-zA-Z0-9_-]+$/.test(alias)) {
        return c.json({ error: "Alias must contain only letters, numbers, hyphens, and underscores" }, 400);
      }

      const result = await sessionManager.createSession(alias);
      const response: CreateSessionResponse = {
        success: true,
        alias: result.alias,
        sessionId: result.sessionId,
      };
      return c.json(response, 201);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Delete session by alias
  app.delete("/api/sessions/by-alias/:alias", async (c) => {
    try {
      const alias = c.req.param("alias");
      const deleted = await sessionManager.deleteSessionByAlias(alias);
      const response: DeleteSessionByAliasResponse = { success: deleted };

      if (!deleted) {
        return c.json({ ...response, error: "Session not found" }, 404);
      }

      return c.json(response);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
