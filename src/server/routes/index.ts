import type { Hono } from "hono";
import { registerSystemRoutes } from "./system.js";
import { registerSessionRoutes } from "./sessions.js";
import { registerMemoryRoutes } from "./memory.js";
import { registerSkillRoutes } from "./skills.js";
import { registerWikiRoutes } from "./wiki.js";
import { registerMcpRoutes } from "./mcp.js";
import { registerAuthRoutes } from "./auth.js";
import { registerDashboardRoutes } from "./dashboard.js";
import { registerCoCopilotRoutes } from "./co-copilot.js";
import { registerCronRoutes } from "./cron.js";
import type { CredentialStore } from "../auth/credential-store.js";
import type { TokenWatcher } from "../auth/token-watcher.js";

export interface AppState {
  currentModel: string;
  availableModels: string[];
}

/**
 * Register all route groups on the Hono app.
 * Each module handles its own /api/* namespace.
 */
export function routes(app: Hono, state: AppState, credentialStore: CredentialStore, tokenWatcher: TokenWatcher) {
  registerSystemRoutes(app, state);
  registerSessionRoutes(app);
  registerMemoryRoutes(app);
  registerSkillRoutes(app);
  registerWikiRoutes(app);
  registerMcpRoutes(app);
  registerAuthRoutes(app, credentialStore, tokenWatcher);
  registerDashboardRoutes(app, state);
  registerCoCopilotRoutes(app);
  registerCronRoutes(app);
}
