import type { Hono } from "hono";
import { loadConfig } from "../../config.js";
import { WikiIndexer } from "../../wiki/indexer.js";
import { WikiRetriever } from "../../wiki/retriever.js";
import { WikiCompiler } from "../../wiki/compiler.js";
import { WikiGraph } from "../../wiki/graph.js";
import { WikiHistory } from "../../wiki/history.js";
import { AssociationEngine } from "../../wiki/association.js";
import { findLinkSuggestions } from "../../wiki/backlinks.js";
import { resolveSessionIdentity, filterByPermission } from "../../wiki/permission.js";

/** Shared indexer state (lazy-initialized, auto-refreshes) */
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

export function registerWikiRoutes(app: Hono) {
  // ─── Core Wiki ───

  app.get("/api/wiki/search", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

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

  app.get("/api/wiki/list", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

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

  app.get("/api/wiki/stats", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const config = loadConfig();
      const entries = indexer.getEntries();
      const tags = indexer.getAllTags();
      const totalLinks = entries.reduce((sum, e) => sum + e.links.length, 0);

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

  app.post("/api/wiki/index", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) return c.json({ error: "Obsidian not configured" }, 400);

      wikiIndexer = new WikiIndexer();
      const entries = await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = Date.now();

      return c.json({ success: true, indexed: entries.length, tags: wikiIndexer.getAllTags().length });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.post("/api/wiki/ingest", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) return c.json({ error: "Obsidian not configured" }, 400);

      const body = await c.req.json();
      const { path } = body;
      if (!path) return c.json({ error: "path is required" }, 400);

      const compiler = new WikiCompiler(config.obsidian.vaultPath);
      const result = await compiler.compile(path);
      await compiler.updateIndex();

      wikiIndexer = new WikiIndexer();
      await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = Date.now();

      return c.json({
        success: true,
        created: result.created,
        updated: result.updated,
        newLinks: result.newLinks.length,
        discoveredAssociations: result.discoveredAssociations.map((d) => ({
          page: d.page,
          relatedTo: d.relatedTo,
          score: d.score,
          type: d.type,
          autoApplied: d.autoApplied,
        })),
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.post("/api/wiki/build", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) return c.json({ error: "Obsidian not configured" }, 400);

      const startTime = Date.now();
      const compiler = new WikiCompiler(config.obsidian.vaultPath);
      const indexer = new WikiIndexer();

      await indexer.scan(config.obsidian.vaultPath);
      const entries = indexer.getEntries();

      const rawDocs = entries.filter((e) => {
        const path = e.relativePath.toLowerCase();
        if (path.startsWith("molly/wiki/") || path.startsWith("wiki/")) return false;
        if (path.startsWith(".obsidian/") || path.includes("node_modules")) return false;
        return true;
      });

      const allCreated: string[] = [];
      const allUpdated: string[] = [];
      let totalNewLinks = 0;
      const allDiscovered: Array<{
        page: string;
        relatedTo: string;
        score: number;
        type: string;
        autoApplied: boolean;
      }> = [];

      for (const doc of rawDocs) {
        try {
          const result = await compiler.compile(doc.path);
          allCreated.push(...result.created);
          allUpdated.push(...result.updated);
          totalNewLinks += result.newLinks.length;
          allDiscovered.push(
            ...result.discoveredAssociations.map((d) => ({
              page: d.page,
              relatedTo: d.relatedTo,
              score: d.score,
              type: d.type,
              autoApplied: d.autoApplied,
            })),
          );
        } catch (err) {
          console.error(`Failed to compile ${doc.path}:`, err);
        }
      }

      await compiler.updateIndex();
      wikiIndexer = new WikiIndexer();
      await wikiIndexer.scan(config.obsidian.vaultPath);
      wikiLastScan = Date.now();

      return c.json({
        success: true,
        scanned: rawDocs.length,
        created: allCreated,
        updated: allUpdated,
        newLinks: totalNewLinks,
        discoveredAssociations: allDiscovered,
        duration: Date.now() - startTime,
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // ─── Graph ───

  app.get("/api/wiki/graph", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const graph = new WikiGraph(indexer);
      const options = {
        center: c.req.query("center") || undefined,
        depth: c.req.query("depth") ? parseInt(c.req.query("depth")!, 10) : undefined,
        tag: c.req.query("tag") || undefined,
        maxNodes: c.req.query("maxNodes") ? parseInt(c.req.query("maxNodes")!, 10) : undefined,
        related: c.req.query("related") === "true",
        minAssociationScore: c.req.query("minAssocScore")
          ? parseFloat(c.req.query("minAssocScore")!)
          : undefined,
      };

      // If related mode, attach AssociationEngine
      if (options.related) {
        const assocEngine = new AssociationEngine(indexer);
        const identity = resolveSessionIdentity("cli");
        assocEngine.buildGraph(identity);
        graph.setAssociationEngine(assocEngine);
      }

      return c.json(graph.generate(options));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // ─── Backlinks ───

  app.get("/api/wiki/backlinks", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const title = c.req.query("title");
      if (!title) return c.json({ error: "title parameter is required" }, 400);

      const backlinks = indexer.getBacklinks(title);
      return c.json({ title, backlinks, count: backlinks.length });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.get("/api/wiki/orphans", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const orphans = indexer.getOrphanPages();
      return c.json({
        pages: orphans.map((e) => ({
          title: e.title,
          path: e.relativePath,
          tags: e.tags,
          modified: new Date(e.modified).toISOString(),
          outgoingLinks: e.links.length,
        })),
        count: orphans.length,
      });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.get("/api/wiki/suggestions", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const suggestions = await findLinkSuggestions(indexer.getEntries());
      return c.json({ suggestions: suggestions.slice(0, 50), total: suggestions.length });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // ─── Association Discovery ───

  app.get("/api/wiki/related", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const title = c.req.query("title");
      if (!title) return c.json({ error: "title parameter is required" }, 400);

      const topK = c.req.query("topK") ? parseInt(c.req.query("topK")!, 10) : 10;
      const minScore = c.req.query("minScore") ? parseFloat(c.req.query("minScore")!) : 0.3;

      const assocEngine = new AssociationEngine(indexer);
      const identity = resolveSessionIdentity("cli");
      assocEngine.buildGraph(identity, { minScore });

      const result = assocEngine.findRelated(title, identity, { topK, minScore });

      return c.json(result);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.get("/api/wiki/discover", async (c) => {
    try {
      const indexer = await getWikiIndexer();
      if (!indexer) return c.json({ error: "Obsidian not configured" }, 400);

      const minScore = c.req.query("minScore") ? parseFloat(c.req.query("minScore")!) : 0.3;
      const strongThreshold = c.req.query("strongThreshold")
        ? parseFloat(c.req.query("strongThreshold")!)
        : 0.8;

      const assocEngine = new AssociationEngine(indexer);
      const identity = resolveSessionIdentity("cli");

      const result = assocEngine.discover(identity, {
        minScore,
        strongThreshold,
      });

      return c.json(result);
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  // ─── History (Git-based) ───

  app.get("/api/wiki/history", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) return c.json({ error: "Obsidian not configured" }, 400);

      const history = new WikiHistory(config.obsidian.vaultPath);
      const isRepo = await history.isGitRepo();
      if (!isRepo) {
        return c.json({ error: "Vault is not a git repository. Initialize with: git init", isGitRepo: false }, 400);
      }

      const path = c.req.query("path") || ".";
      const limit = c.req.query("limit") ? parseInt(c.req.query("limit")!, 10) : 20;

      return c.json({ entries: await history.getFileHistory(path, limit), isGitRepo: true, path });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.get("/api/wiki/diff", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) return c.json({ error: "Obsidian not configured" }, 400);

      const history = new WikiHistory(config.obsidian.vaultPath);
      if (!(await history.isGitRepo())) {
        return c.json({ error: "Vault is not a git repository" }, 400);
      }

      const path = c.req.query("path");
      const from = c.req.query("from");
      const to = c.req.query("to") || undefined;
      if (!path || !from) return c.json({ error: "path and from parameters are required" }, 400);

      return c.json(await history.getDiff(path, from, to));
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });

  app.get("/api/wiki/history/recent", async (c) => {
    try {
      const config = loadConfig();
      if (!config.obsidian?.vaultPath) return c.json({ error: "Obsidian not configured" }, 400);

      const history = new WikiHistory(config.obsidian.vaultPath);
      if (!(await history.isGitRepo())) {
        return c.json({ error: "Vault is not a git repository" }, 400);
      }

      const limit = c.req.query("limit") ? parseInt(c.req.query("limit")!, 10) : 10;
      const subdir = c.req.query("subdir") || "Molly/Wiki";

      return c.json({ changes: await history.getRecentChanges(limit, subdir) });
    } catch (err) {
      return c.json({ error: String(err) }, 500);
    }
  });
}
