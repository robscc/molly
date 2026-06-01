import React from "react";
import { render } from "ink";
import { randomUUID } from "node:crypto";
import { ensureServerRunning } from "./auto-start.js";
import { WebSocketClient } from "./ws-client.js";
import { SessionManager } from "./SessionManager.js";
import { discoverToken, authFetch } from "./auth.js";
import type { SessionInfo } from "../shared/protocol.js";

const SERVER_URL = process.env.MOLLY_SERVER_URL || "ws://localhost:7890";
const HTTP_URL = SERVER_URL.replace(/^ws/, "http");

interface ParsedArgs {
  sessionAlias?: string;
  list: boolean;
}

function parseArgs(): ParsedArgs {
  const args = process.argv.slice(2);
  let sessionAlias: string | undefined;
  let list = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--list" || args[i] === "-l") {
      list = true;
    } else if (args[i] === "--session" && args[i + 1]) {
      sessionAlias = args[i + 1];
      i++;
    } else if (args[i].startsWith("--session=")) {
      sessionAlias = args[i].substring("--session=".length);
    }
  }

  return { sessionAlias, list };
}

function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (minutes > 0) return `${minutes}m ago`;
  return `${seconds}s ago`;
}

async function listSessions(): Promise<void> {
  await ensureServerRunning();

  // Discover token before making API calls
  const token = discoverToken();
  if (!token) {
    console.error(
      "❌ No authentication token found.\n" +
      "   Run 'npm run auth show' on the server machine to get a token,\n" +
      "   or set MOLLY_SERVER_TOKEN environment variable."
    );
    process.exit(1);
  }

  try {
    const response = await authFetch(`${HTTP_URL}/api/sessions`);
    if (!response.ok) {
      throw new Error(`Failed to fetch sessions: ${response.statusText}`);
    }

    const data = await response.json();
    const sessions: SessionInfo[] = data.sessions || [];

    if (sessions.length === 0) {
      console.log("\nNo sessions found.\n");
      console.log("Create a new session with:");
      console.log("  npm run dev:cli -- --session <alias>\n");
      return;
    }

    console.log("\nSession alias         Messages  Last active");
    console.log("─────────────────────────────────────────────");

    // Sort by lastActivity (most recent first)
    sessions.sort((a, b) => b.lastActivity - a.lastActivity);

    for (const session of sessions) {
      const alias = session.conversationId.padEnd(20);
      const messages = String(session.messageCount).padEnd(8);
      const lastActive = formatRelativeTime(session.lastActivity);
      const lockIndicator = session.isLocked ? " [LOCKED]" : "";
      console.log(`${alias}${messages}${lastActive}${lockIndicator}`);
    }

    console.log();
  } catch (err) {
    console.error("Error:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

async function main() {
  try {
    const args = parseArgs();

    // Handle --list flag
    if (args.list) {
      await listSessions();
      process.exit(0);
    }

    // Ensure server is running
    await ensureServerRunning();

    // Generate unique client ID
    const clientId = randomUUID();

    // Discover authentication token
    const token = discoverToken();
    if (!token) {
      console.error(
        "❌ No authentication token found.\n" +
        "   Run 'npm run auth show' on the server machine to get a token,\n" +
        "   or set MOLLY_SERVER_TOKEN environment variable."
      );
      process.exit(1);
    }

    // Connect to server with token
    const wsClient = new WebSocketClient(SERVER_URL, clientId, token);
    await wsClient.connect();

    // Render session manager (handles selection and joining)
    render(
      <SessionManager
        wsClient={wsClient}
        clientId={clientId}
        initialSessionAlias={args.sessionAlias}
        httpUrl={HTTP_URL}
      />
    );
  } catch (err) {
    console.error("Failed to start client:", err);
    process.exit(1);
  }
}

main();
