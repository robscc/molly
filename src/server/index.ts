import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { join } from "node:path";
import { loadConfig } from "../config.js";
import { routes } from "./routes/index.js";
import { handleWebSocket } from "./ws-handler.js";
import { sessionManager } from "./session-manager.js";
import { queryExecutor } from "./query-executor.js";
import { CredentialStore } from "./auth/credential-store.js";
import { authMiddleware } from "./auth/middleware.js";
import { TokenWatcher } from "./auth/token-watcher.js";
import { CoCopilotScheduler } from "../features/co-copilot/server/scheduler.js";
import { CO_COPILOT_ALIAS } from "../features/co-copilot/protocol.js";

const SERVER_VERSION = "0.2.0";
const PORT = parseInt(process.env.MOLLY_SERVER_PORT || "7890", 10);

// Check for --stop flag to stop running server
if (process.argv.includes("--stop")) {
  try {
    // /api/shutdown requires a full-scope token (it's an authenticated POST).
    // Discover one from the local credential store — the same file the server
    // loaded — so the stop request is authorized.
    let headers: Record<string, string> = {};
    try {
      const config = loadConfig();
      const credentialsPath = join(process.cwd(), ".molly", "credentials.json");
      const { store } = CredentialStore.loadOrCreate(credentialsPath);
      const now = Date.now();
      const tok = store
        .listTokens()
        .find(
          (t) =>
            !t.revoked &&
            t.scope === "full" &&
            (!t.expiresAt || new Date(t.expiresAt).getTime() > now),
        );
      if (tok) {
        headers = { Authorization: `Bearer ${tok.token}` };
      } else {
        console.warn("No valid full-scope token found; shutdown may be rejected.");
      }
    } catch {
      // Couldn't load credentials — fall through and try unauthenticated
      // (works only if auth is disabled).
    }
    const res = await fetch(`http://localhost:${PORT}/api/shutdown`, {
      method: "POST",
      headers,
    });
    if (res.ok) {
      console.log("Server stopped.");
    } else {
      console.error("Server responded with error:", res.status);
    }
  } catch {
    console.error("Server is not running or could not be reached.");
  }
  process.exit(0);
}

async function main() {
  const config = loadConfig();

  // Initialize server state
  const state = {
    currentModel: config.model,
    availableModels: config.availableModels,
    dataDir: config.dataDir,
  };

  // Initialize credential store
  const credentialsPath = join(process.cwd(), ".molly", "credentials.json");
  const { store: credentialStore, initialToken } = CredentialStore.loadOrCreate(credentialsPath);

  if (initialToken) {
    console.log(`\n🔑 Initial root token generated:`);
    console.log(`   ${initialToken}`);
    console.log(`   Save this token — it won't be shown again.\n`);
  }

  // Create Hono app
  const app = new Hono();

  // Create token expiration watcher (needed by auth routes for immediate kick)
  const tokenWatcher = new TokenWatcher(credentialStore);

  // Register auth middleware (before routes)
  app.use("/api/*", authMiddleware(credentialStore));

  // Register routes
  routes(app, state, credentialStore, tokenWatcher);

  // Create HTTP server
  const server = serve({
    fetch: app.fetch,
    port: PORT,
  }) as any;

  // Create WebSocket server with token validation
  const wss = new WebSocketServer({
    server,
    verifyClient: (info, callback) => {
      const url = new URL(info.req.url || "/", `http://localhost:${PORT}`);
      const token = url.searchParams.get("token");

      if (!token) {
        callback(false, 401, "Unauthorized");
        return;
      }

      const validated = credentialStore.validate(token);
      if (!validated) {
        callback(false, 401, "Unauthorized");
        return;
      }

      // Store validated token info on the request for ws-handler
      (info.req as any).__auth = { tokenId: validated.id, scope: validated.scope };
      callback(true);
    },
  });

  wss.on("connection", (ws, req) => {
    const auth = (req as any).__auth || null;
    handleWebSocket(ws, state, auth);
  });

  console.log(`Molly Server v${SERVER_VERSION} started on port ${PORT}`);
  console.log(`HTTP API: http://localhost:${PORT}`);
  console.log(`WebSocket: ws://localhost:${PORT}/ws`);

  // Start token expiration watcher (background interval)
  tokenWatcher.start();

  // Ensure the dedicated co-copilot session exists (joinable immediately).
  await sessionManager.createSession(CO_COPILOT_ALIAS);

  // Start the co-copilot background analyzer if enabled.
  let coCopilotScheduler: CoCopilotScheduler | null = null;
  if (config.coCopilot?.enabled) {
    coCopilotScheduler = new CoCopilotScheduler(config.coCopilot.intervalMs);
    coCopilotScheduler.start();
    console.log(
      `🤝 Co-Copilot analyzer started (every ${Math.round(config.coCopilot.intervalMs / 60000)}min)`,
    );
  }

  // Graceful shutdown
  process.on("SIGINT", async () => {
    console.log("\nShutting down server...");
    tokenWatcher.stop();
    coCopilotScheduler?.stop();
    wss.close();
    server.close();
    await sessionManager.cleanup();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
