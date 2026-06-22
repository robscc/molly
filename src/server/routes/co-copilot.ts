import type { Hono } from "hono";
import { loadConfig } from "../../config.js";
import { analyzeMainSession } from "../../features/co-copilot/server/analyzer.js";
import { buildOverview } from "../../features/co-copilot/server/overview.js";
import { list } from "../../features/co-copilot/server/experience-store.js";
import { promoteExperience, dismissExperience, completeTodo } from "../../features/co-copilot/server/promote.js";
import type { ExperienceKind, ExperienceStatus } from "../../features/co-copilot/protocol.js";

export function registerCoCopilotRoutes(app: Hono) {
  // Manual analysis trigger (force = ignore the min-new-turns threshold).
  app.post("/api/co-copilot/analyze", async (c) => {
    try {
      const result = await analyzeMainSession({ force: true });
      return c.json({ success: true, ...result });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Aggregated overview (counts, recent, open todos, scheduler status).
  app.get("/api/co-copilot", async (c) => {
    try {
      return c.json(await buildOverview());
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Filtered experience list (used by `/co-copilot review`).
  app.get("/api/co-copilot/experiences", async (c) => {
    try {
      const config = loadConfig();
      const kind = c.req.query("kind") as ExperienceKind | undefined;
      const status = c.req.query("status") as ExperienceStatus | undefined;
      const items = await list(config.dataDir, {
        ...(kind ? { kind } : {}),
        ...(status ? { status } : {}),
      });
      return c.json({ experiences: items });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Review → promote: route an approved experience into public.md.
  app.post("/api/co-copilot/promote", async (c) => {
    try {
      const { id } = await c.req.json<{ id?: string }>();
      if (!id) return c.json({ error: "missing id" }, 400);
      return c.json(await promoteExperience(id));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Review → dismiss an experience.
  app.post("/api/co-copilot/dismiss", async (c) => {
    try {
      const { id } = await c.req.json<{ id?: string }>();
      if (!id) return c.json({ error: "missing id" }, 400);
      return c.json(await dismissExperience(id));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Mark a todo as completed (status=done → drops out of openTodos).
  app.post("/api/co-copilot/done", async (c) => {
    try {
      const { id } = await c.req.json<{ id?: string }>();
      if (!id) return c.json({ error: "missing id" }, 400);
      return c.json(await completeTodo(id));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
