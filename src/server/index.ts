import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { join } from "node:path";
import { readFileSync, writeFileSync, unlinkSync, openSync } from "node:fs";
import { spawn } from "node:child_process";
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
import { cronScheduler } from "../features/cron/server/scheduler.js";

const SERVER_VERSION = "0.2.0";
const PORT = parseInt(process.env.MOLLY_SERVER_PORT || "7890", 10);

const PID_FILE = join(process.cwd(), ".molly", "server.pid");
const LOG_FILE = join(process.cwd(), ".molly", "server.log");

/** Read PID file; return undefined if missing or invalid. */
function readPid(): number | undefined {
  try {
    const n = parseInt(readFileSync(PID_FILE, "utf8").trim(), 10);
    return isNaN(n) ? undefined : n;
  } catch {
    return undefined;
  }
}

/** Return true if a process with this PID is alive. */
function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// ── --status: check whether the daemon is running ──────────────────────────
if (process.argv.includes("--status")) {
  const pid = readPid();
  if (pid && isAlive(pid)) {
    console.log(`Molly Server is running (PID ${pid})`);
  } else {
    console.log("Molly Server is not running");
  }
  process.exit(0);
}

// ── --daemon: re-spawn self detached and exit ──────────────────────────────
if (process.argv.includes("--daemon")) {
  const pid = readPid();
  if (pid && isAlive(pid)) {
    console.log(`Server already running (PID ${pid})`);
    process.exit(0);
  }

  // Re-spawn the same binary/script without --daemon.
  // Preserve process.execArgv so tsx's TypeScript loader flags are carried over
  // (e.g. --import tsx/esm), making the daemon behave identically to foreground.
  const scriptArgs = process.argv.slice(1).filter((a) => a !== "--daemon");
  const out = openSync(LOG_FILE, "a");
  const child = spawn(process.argv[0], [...process.execArgv, ...scriptArgs], {
    detached: true,
    stdio: ["ignore", out, out],
    env: process.env,
  });
  if (child.pid === undefined) {
    console.error("Failed to start daemon process");
    process.exit(1);
  }
  writeFileSync(PID_FILE, String(child.pid));
  child.unref();
  console.log(`Molly Server started as daemon (PID ${child.pid})`);
  console.log(`Logs: ${LOG_FILE}`);
  process.exit(0);
}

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
      try { unlinkSync(PID_FILE); } catch { /* PID file may not exist */ }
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

  // Start the cron scheduler if enabled (loads persisted jobs from disk).
  if (config.cron?.enabled) {
    await cronScheduler.start();
  }

  // Graceful shutdown
  process.on("SIGINT", async () => {
    console.log("\nShutting down server...");
    tokenWatcher.stop();
    coCopilotScheduler?.stop();
    cronScheduler.stop();
    wss.close();
    server.close();
    await sessionManager.cleanup();
    try { unlinkSync(PID_FILE); } catch { /* already gone */ }
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
