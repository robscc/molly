import type { Hono } from "hono";
import { loadConfig } from "../../config.js";
import { readPublicMemory } from "../../memory/public.js";
import { summarizePool } from "../../memory/summarize.js";
import type { MemoryInfo, SummarizeResponse } from "../../shared/protocol.js";

export function registerMemoryRoutes(app: Hono) {
  // Get public memory
  app.get("/api/memory", async (c) => {
    try {
      const config = loadConfig();
      const memory = await readPublicMemory(config.dataDir);
      const info: MemoryInfo = {
        content: memory || "",
        lastUpdated: null,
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
}
