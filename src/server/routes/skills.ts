import type { Hono } from "hono";
import { skillRegistry } from "../../skills/registry.js";
import { installSkill, uninstallSkill, enableSkill, disableSkill, searchSkill } from "../../skills/installer.js";
import { initializeProviders } from "../../skills/providers/index.js";

let providersInitialized = false;
async function ensureProviders() {
  if (!providersInitialized) {
    await initializeProviders();
    providersInitialized = true;
  }
}

export function registerSkillRoutes(app: Hono) {
  // List all installed skills
  app.get("/api/skills", async (c) => {
    try {
      await ensureProviders();
      const skills = await skillRegistry.getAll();
      return c.json({ skills });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Search for skills
  app.get("/api/skills/search", async (c) => {
    try {
      await ensureProviders();
      const query = c.req.query("q") || "";
      const results = await searchSkill(query);
      return c.json({ results });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Install a skill
  app.post("/api/skills/install", async (c) => {
    try {
      await ensureProviders();
      const body = await c.req.json();
      const { source, version } = body;

      if (!source) {
        return c.json({ error: "Source is required" }, 400);
      }

      const installed = await installSkill(source, version);
      return c.json({
        success: true,
        name: installed.name,
        version: installed.version,
        provider: installed.provider,
      });
    } catch (err) {
      return c.json({ success: false, error: String(err) }, 400);
    }
  });

  // Remove a skill
  app.delete("/api/skills/:name", async (c) => {
    try {
      await ensureProviders();
      const name = c.req.param("name");
      await uninstallSkill(name);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: String(err) }, 400);
    }
  });

  // Enable a skill
  app.post("/api/skills/:name/enable", async (c) => {
    try {
      await ensureProviders();
      const name = c.req.param("name");
      await enableSkill(name);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: String(err) }, 400);
    }
  });

  // Disable a skill
  app.post("/api/skills/:name/disable", async (c) => {
    try {
      await ensureProviders();
      const name = c.req.param("name");
      await disableSkill(name);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: String(err) }, 400);
    }
  });

  // Get skill details
  app.get("/api/skills/:name", async (c) => {
    try {
      await ensureProviders();
      const name = c.req.param("name");
      const skill = await skillRegistry.get(name);
      if (!skill) {
        return c.json({ error: "Skill not found" }, 404);
      }
      return c.json(skill);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
