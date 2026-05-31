import { Hono } from "hono";
import { join } from "node:path";
import { loadConfig } from "../config.js";
import { sessionManager } from "./session-manager.js";
import { readPublicMemory } from "../memory/public.js";
import { summarizePool } from "../memory/summarize.js";
import { skillRegistry } from "../skills/registry.js";
import { installSkill, uninstallSkill, enableSkill, disableSkill, searchSkill } from "../skills/installer.js";
import { initializeProviders } from "../skills/providers/index.js";
import { WikiIndexer } from "../wiki/indexer.js";
import { WikiRetriever } from "../wiki/retriever.js";
import { WikiCompiler } from "../wiki/compiler.js";
import { resolveSessionIdentity, filterByPermission } from "../wiki/permission.js";
import type {
  SessionInfo,
  ServerConfig,
  MemoryInfo,
  SummarizeResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  GetSessionByAliasResponse,
  DeleteSessionByAliasResponse,
  ListSessionsResponse,
} from "../shared/protocol.js";

interface AppState {
  currentModel: string;
  availableModels: string[];
}

export function routes(app: Hono, state: AppState) {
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

  // Get public memory
  app.get("/api/memory", async (c) => {
    try {
      const config = loadConfig();
      const memory = await readPublicMemory(config.dataDir);
      const info: MemoryInfo = {
        content: memory || "",
        lastUpdated: null, // readPublicMemory returns string, no timestamp available
      };
      return c.json(info);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Trigger memory summarization
  app.post("/api/memory/summarize", async (c) => {
    try {
      await summarizePool();
      const response: SummarizeResponse = {
        success: true,
        message: "Memory summarized successfully",
      };
      return c.json(response);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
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

  // ─── Skill Management API ───

  // Initialize providers on first request
  let providersInitialized = false;
  async function ensureProviders() {
    if (!providersInitialized) {
      await initializeProviders();
      providersInitialized = true;
    }
  }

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

  // ─── Wiki API ───

  /** Shared indexer instance (lazy-initialized) */
  let wikiIndexer: WikiIndexer | null = null;
  let wikiLastScan = 0;
  const WIKI_RESCAN_INTERVAL = 60_000;

  async function getWikiIndexer(): Promise<WikiIndexer | null> {
    const config = loadConfig();
    if (!config.obsidian?.vaultPath) return null;

    const now = Date.now();
    if (!wikiIndexer || now - wikiLastScan > WIKI_RESCAN_INTERVAL) {
      wikiIndexer = new WikiIndexer();
      await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = now;
    }
    return wikiIndexer;
  }

  // Search wiki
  app.get("/api/wiki/search", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) {
        return c.json({ error: "Obsidian not configured" }, 400);
      }

      const query = c.req.query("q") || "";
      const tag = c.req.query("tag");
      const identity = resolveSessionIdentity("cli");
      const retriever = new WikiRetriever(indexer);

      let results;
      if (tag) {
        results = retriever.searchByTag(tag, identity);
      } else {
        results = retriever.retrieve(query, identity, { topK: 10, minScore: 0.2 });
      }

      return c.json({ results: results.map((r) => ({
        title: r.entry.title,
        path: r.entry.relativePath,
        tags: r.entry.tags,
        summary: r.snippet,
        score: r.score,
        matchedTerms: r.matchedTerms,
        permission: r.entry.permission.level,
      })) });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // List all wiki pages
  app.get("/api/wiki/list", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) {
        return c.json({ error: "Obsidian not configured" }, 400);
      }

      const identity = resolveSessionIdentity("cli");
      const entries = indexer.getEntries();
      const accessible = filterByPermission(entries, identity);

      return c.json({
        pages: accessible.map((e) => ({
          title: e.title,
          path: e.relativePath,
          tags: e.tags,
          modified: new Date(e.modified).toISOString(),
          permission: e.permission.level,
        })),
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Wiki stats
  app.get("/api/wiki/stats", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) {
        return c.json({ error: "Obsidian not configured" }, 400);
      }

      const config = loadConfig();
      const entries = indexer.getEntries();
      const tags = indexer.getAllTags();
      const totalLinks = entries.reduce((sum, e) => sum + e.links.length, 0);

      // Count by directory
      const byDir: Record<string, number> = {};
      for (const e of entries) {
        const dir = e.relativePath.split("/").slice(0, 2).join("/");
        byDir[dir] = (byDir[dir] || 0) + 1;
      }

      return c.json({
        vaultPath: config.obsidian!.vaultPath,
        totalPages: entries.length,
        pagesByDir: byDir,
        totalLinks,
        totalTags: tags.length,
        uniqueTags: tags.slice(0, 30),
        lastIndexed: new Date(wikiLastScan).toISOString(),
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Rebuild wiki index
  app.post("/api/wiki/index", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) {
        return c.json({ error: "Obsidian not configured" }, 400);
      }

      wikiIndexer = new WikiIndexer();
      const entries = await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = Date.now();

      return c.json({
        success: true,
        indexed: entries.length,
        tags: wikiIndexer.getAllTags().length,
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Compile raw document to wiki
  app.post("/api/wiki/ingest", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) {
        return c.json({ error: "Obsidian not configured" }, 400);
      }

      const body = await c.req.json();
      const { path } = body;
      if (!path) {
        return c.json({ error: "path is required" }, 400);
      }

      const compiler = new WikiCompiler(config.obsidian.vaultPath);
      const result = await compiler.compile(path);
      await compiler.updateIndex();

      // Refresh indexer
      wikiIndexer = new WikiIndexer();
      await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = Date.now();

      return c.json({
        success: true,
        created: result.created,
        updated: result.updated,
        newLinks: result.newLinks.length,
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // Build wiki from all documents in vault
  app.post("/api/wiki/build", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) {
        return c.json({ error: "Obsidian not configured" }, 400);
      }

      const startTime = Date.now();
      const compiler = new WikiCompiler(config.obsidian.vaultPath);
      const indexer = new WikiIndexer();

      // Scan vault for all markdown files
      await indexer.scan(config.obsidian.vaultPath);
      const entries = indexer.getEntries();

      // Filter to only raw documents (not already in Wiki/ directory)
      const rawDocs = entries.filter((e) => {
        const path = e.relativePath.toLowerCase();
        // Skip files already in Wiki directory
        if (path.startsWith("molly/wiki/") || path.startsWith("wiki/")) {
          return false;
        }
        // Skip system files
        if (path.startsWith(".obsidian/") || path.includes("node_modules")) {
          return false;
        }
        return true;
      });

      // Compile each document
      const allCreated: string[] = [];
      const allUpdated: string[] = [];
      let totalNewLinks = 0;

      for (const doc of rawDocs) {
        try {
          const result = await compiler.compile(doc.path);
          allCreated.push(...result.created);
          allUpdated.push(...result.updated);
          totalNewLinks += result.newLinks.length;
        } catch (err) {
          // Log error but continue with other files
          console.error(`Failed to compile ${doc.path}:`, err);
        }
      }

      // Update index and refresh
      await compiler.updateIndex();
      wikiIndexer = new WikiIndexer();
      await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = Date.now();

      const duration = Date.now() - startTime;

      return c.json({
        success: true,
        scanned: rawDocs.length,
        created: allCreated,
        updated: allUpdated,
        newLinks: totalNewLinks,
        duration,
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}

