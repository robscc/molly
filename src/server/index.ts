import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { loadConfig } from "../config.js";
import { routes } from "./routes.js";
import { handleWebSocket } from "./ws-handler.js";
import { sessionManager } from "./session-manager.js";
import { queryExecutor } from "./query-executor.js";

const SERVER_VERSION = "0.2.0";
const PORT = parseInt(process.env.MOLLY_SERVER_PORT || "7890", 10);

// Check for --stop flag to stop running server
if (process.argv.includes("--stop")) {
  try {
    const res = await fetch(`http://localhost:${PORT}/api/shutdown`, { method: "POST" });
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
  };

  // Create Hono app
  const app = new Hono();
  routes(app, state);

  // Create HTTP server
  const server = serve({
    fetch: app.fetch,
    port: PORT,
  }) as any;

  // Create WebSocket server
  const wss = new WebSocketServer({ server });

  wss.on("connection", (ws) => {
    handleWebSocket(ws, state);
  });

  console.log(`Molly Server v${SERVER_VERSION} started on port ${PORT}`);
  console.log(`HTTP API: http://localhost:${PORT}`);
  console.log(`WebSocket: ws://localhost:${PORT}/ws`);

  // Graceful shutdown
  process.on("SIGINT", async () => {
    console.log("\nShutting down server...");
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
