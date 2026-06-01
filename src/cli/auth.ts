#!/usr/bin/env node
/**
 * Molly Auth CLI — manage server authentication tokens.
 *
 * Usage:
 *   npm run auth show                     — Show current token info
 *   npm run auth list                     — List all tokens
 *   npm run auth create -- --scope bot --label "My Bot" [--expires 180d]
 *   npm run auth revoke <token-id>        — Revoke a token (kicks connections)
 *   npm run login -- <server-url>         — Login to remote server
 */
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { loadConfig } from "../config.js";
import { CredentialStore } from "../server/auth/credential-store.js";
import { TokenWatcher } from "../server/auth/token-watcher.js";

const API_BASE = process.env.MOLLY_SERVER_URL || "http://localhost:7890";

function parseArgs(args: string[]): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const key = args[i].slice(2);
      const val = args[i + 1] && !args[i + 1].startsWith("--") ? args[++i] : "true";
      flags[key] = val;
    } else {
      positional.push(args[i]);
    }
  }
  return { positional, flags };
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "never";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatExpiry(expiresAt: string | null): string {
  if (!expiresAt) return "never";
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff < 0) return `expired ${formatRelativeTime(expiresAt)}`;
  const days = Math.floor(diff / 86400000);
  if (days > 0) return `${days}d remaining`;
  const hours = Math.floor(diff / 3600000);
  return `${hours}h remaining`;
}

// ─── Commands ───

async function showToken() {
  const config = loadConfig();
  const credentialsPath = join(config.dataDir, "..", ".molly", "credentials.json");

  if (!existsSync(credentialsPath)) {
    console.log("No credentials file found. Start the server to generate an initial token.");
    return;
  }

  const raw = JSON.parse(readFileSync(credentialsPath, "utf-8"));
  const tokens = raw.tokens || [];

  if (tokens.length === 0) {
    console.log("No tokens in credentials file.");
    return;
  }

  // Show the first active full-scope token
  const active = tokens.find((t: any) => !t.revoked && t.scope === "full");
  if (!active) {
    console.log("No active full-scope tokens found.");
    return;
  }

  console.log(`Token:      ${active.token}`);
  console.log(`ID:         ${active.id}`);
  console.log(`Scope:      ${active.scope}`);
  console.log(`Label:      ${active.label}`);
  console.log(`Created:    ${active.createdAt}`);
  console.log(`Expires:    ${formatExpiry(active.expiresAt)}`);
  console.log(`Last Used:  ${active.lastUsed ? formatRelativeTime(active.lastUsed) : "never"}`);
  console.log(`\n⚠️  Keep this token secret. Protected by .molly/.gitignore`);
}

async function listTokens() {
  // Call the API
  try {
    const { discoverToken } = await import("../client/auth.js");
    const token = discoverToken();
    if (!token) {
      console.error("No token found for authentication.");
      process.exit(1);
    }

    const res = await fetch(`${API_BASE}/api/auth/tokens`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json() as any;
    if (!res.ok) {
      console.error(`Error: ${data.error}`);
      process.exit(1);
    }

    const tokens = data.tokens || [];
    if (tokens.length === 0) {
      console.log("No tokens found.");
      return;
    }

    console.log(`ID            Scope      Label                    Expires              Last Used`);
    console.log(`─────────────────────────────────────────────────────────────────────────────────────`);
    for (const t of tokens) {
      const id = t.id.padEnd(12);
      const scope = t.scope.padEnd(9);
      const label = (t.label || "").slice(0, 24).padEnd(24);
      const expires = formatExpiry(t.expiresAt).padEnd(18);
      const used = t.lastUsed ? formatRelativeTime(t.lastUsed) : "never";
      const revoked = t.revoked ? " [REVOKED]" : "";
      console.log(`${id}  ${scope}  ${label}  ${expires}  ${used}${revoked}`);
    }
  } catch (err) {
    // Fallback: read directly from file
    console.log("Could not reach server, reading from file directly...\n");
    const config = loadConfig();
    const credentialsPath = join(config.dataDir, "..", ".molly", "credentials.json");
    if (!existsSync(credentialsPath)) {
      console.log("No credentials file found.");
      return;
    }
    const raw = JSON.parse(readFileSync(credentialsPath, "utf-8"));
    const tokens = raw.tokens || [];
    for (const t of tokens) {
      const revoked = t.revoked ? " [REVOKED]" : "";
      console.log(`  ${t.id}  ${t.scope.padEnd(9)} ${t.label}  ${t.prefix}${revoked}`);
    }
  }
}

async function createToken(flags: Record<string, string>) {
  const scope = flags.scope || "full";
  const label = flags.label || "CLI Token";
  const expiresIn = flags.expires || null;

  if (!["full", "bot", "readonly"].includes(scope)) {
    console.error(`Invalid scope: ${scope}. Use: full, bot, readonly`);
    process.exit(1);
  }

  try {
    const { discoverToken } = await import("../client/auth.js");
    const token = discoverToken();
    if (!token) {
      console.error("No token found for authentication.");
      process.exit(1);
    }

    const body: Record<string, string> = { scope, label };
    if (expiresIn) body.expiresIn = expiresIn;

    const res = await fetch(`${API_BASE}/api/auth/tokens`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await res.json() as any;
    if (!res.ok) {
      console.error(`Error: ${data.error}`);
      process.exit(1);
    }

    console.log(`✅ Token created!`);
    console.log(`\n   ${data.token}\n`);
    console.log(`   ID:      ${data.id}`);
    console.log(`   Scope:   ${data.scope}`);
    console.log(`   Label:   ${data.label}`);
    console.log(`   Expires: ${data.expiresAt || "never"}`);
    console.log(`\n   ⚠️  Save this token now — it won't be shown again!`);
  } catch (err) {
    console.error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

async function revokeToken(tokenId: string) {
  try {
    const { discoverToken } = await import("../client/auth.js");
    const token = discoverToken();
    if (!token) {
      console.error("No token found for authentication.");
      process.exit(1);
    }

    const res = await fetch(`${API_BASE}/api/auth/tokens/${tokenId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json() as any;
    if (!res.ok) {
      console.error(`Error: ${data.error}`);
      process.exit(1);
    }

    console.log(`✅ Token ${tokenId} revoked. Active connections using this token have been kicked.`);
  } catch (err) {
    console.error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

async function loginToServer(serverUrl: string) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const question = (q: string) => new Promise<string>((resolve) => rl.question(q, resolve));

  try {
    console.log(`🔐 Logging in to ${serverUrl}\n`);
    const token = await question("Enter server token: ");
    rl.close();

    if (!token.trim()) {
      console.error("Token cannot be empty.");
      process.exit(1);
    }

    const res = await fetch(`${serverUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token.trim(), label: `Remote CLI (${process.env.USER || "user"})` }),
    });
    const data = await res.json() as any;
    if (!res.ok) {
      console.error(`❌ Login failed: ${data.error}`);
      process.exit(1);
    }

    // Save to user-level credentials
    const { saveUserToken } = await import("../client/auth.js");
    saveUserToken(data.token, `Remote: ${serverUrl}`);

    console.log(`\n✅ Authenticated! Token saved to ~/.molly/credentials.json`);
    console.log(`   You can now connect to ${serverUrl} without entering a token.`);
  } catch (err) {
    rl.close();
    console.error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

// ─── Main ───

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const rest = args.slice(1);
  const { positional, flags } = parseArgs(rest);

  switch (command) {
    case "show":
      return showToken();
    case "list":
      return listTokens();
    case "create":
      return createToken(flags);
    case "revoke":
      if (!positional[0]) {
        console.error("Usage: npm run auth revoke <token-id>");
        process.exit(1);
      }
      return revokeToken(positional[0]);
    case "login":
      if (!positional[0]) {
        console.error("Usage: npm run login -- <server-url>");
        process.exit(1);
      }
      return loginToServer(positional[0]);
    default:
      console.log(`Molly Auth CLI

Usage:
  npm run auth show                          Show current token info
  npm run auth list                          List all tokens
  npm run auth create -- --scope <scope>     Create a new token
                     --label <label>
                     [--expires <duration>]
  npm run auth revoke <token-id>             Revoke a token (kicks connections)
  npm run login -- <server-url>              Login to a remote server

Scopes: full, bot, readonly
Expires: 7d, 30d, 180d, 1y, never (default for full scope)
`);
  }
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
