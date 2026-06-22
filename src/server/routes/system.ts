import type { Hono } from "hono";
import { loadConfig } from "../../config.js";
import { analyzeContext } from "../../context/analyzer.js";
import { sessionManager } from "../session-manager.js";
import type { ServerConfig, ContextBreakdown } from "../../shared/protocol.js";

interface AppState {
  currentModel: string;
  availableModels: string[];
}

export function registerSystemRoutes(app: Hono, state: AppState) {
  // Health check
  app.get("/health", (c) => {
    return c.json({ status: "ok", timestamp: Date.now() });
  });

  // Get server config
  app.get("/api/config", (c) => {
    const config: ServerConfig = {
      currentModel: state.currentModel,
      availableModels: state.availableModels,
      serverVersion: "0.2.0",
    };
    return c.json(config);
  });

  // Update current model
  app.post("/api/config/model", async (c) => {
    try {
      const body = await c.req.json();
      const { model } = body;

      if (!state.availableModels.includes(model)) {
        return c.json({ error: "Invalid model" }, 400);
      }

      state.currentModel = model;
      return c.json({ success: true, currentModel: model });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Shutdown server
  app.post("/api/shutdown", (c) => {
    console.log("Shutdown requested via API");
    setTimeout(() => process.exit(0), 100);
    return c.json({ success: true, message: "Server shutting down" });
  });

  // Get context breakdown for a session
  app.get("/api/context", async (c) => {
    try {
      const sessionId = c.req.query("sessionId") || "";
      const conversationId = c.req.query("conversationId") || "";
      const model = c.req.query("model") || state.currentModel;

      const breakdown: ContextBreakdown = await analyzeContext(
        sessionId,
        conversationId,
        model,
        sessionManager.getCwd(sessionId),
      );
      return c.json(breakdown);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
