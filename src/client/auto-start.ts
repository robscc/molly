import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const SERVER_URL = process.env.MOLLY_SERVER_URL || "http://localhost:7890";
const HEALTH_CHECK_INTERVAL = 1000;
const MAX_WAIT_TIME = 30000;

export type ServerStartStatus =
  | { type: "running" }
  | { type: "starting"; elapsed: number }
  | { type: "started" }
  | { type: "failed"; reason: string };

type StartStatusHandler = (status: ServerStartStatus) => void;

export async function ensureServerRunning(onStatus?: StartStatusHandler): Promise<void> {
  // Check if server is already running
  if (await isServerHealthy()) {
    console.log("Molly Server is already running");
    onStatus?.({ type: "running" });
    return;
  }

  console.log("Molly Server not running, starting...");
  onStatus?.({ type: "starting", elapsed: 0 });

  // Determine how to start the server
  const builtPath = resolve(process.cwd(), "dist/server/index.js");
  const sourcePath = resolve(process.cwd(), "src/server/index.ts");

  let command: string;
  let args: string[];

  if (existsSync(builtPath)) {
    // Production mode: use built binary
    command = "node";
    args = [builtPath];
  } else if (existsSync(sourcePath)) {
    // Development mode: use tsx to run TypeScript directly
    command = "npx";
    args = ["tsx", sourcePath];
  } else {
    onStatus?.({ type: "failed", reason: "Server not found" });
    throw new Error(
      `Server not found. Expected either:\n` +
      `  - Built: ${builtPath}\n` +
      `  - Source: ${sourcePath}\n` +
      `Run 'npm run build' or ensure source files exist.`
    );
  }

  const serverProcess = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    env: { ...process.env },
  });

  serverProcess.unref();

  // Wait for server to become healthy
  const startTime = Date.now();
  while (Date.now() - startTime < MAX_WAIT_TIME) {
    if (await isServerHealthy()) {
      console.log("Molly Server started successfully");
      onStatus?.({ type: "started" });
      return;
    }
    const elapsed = Date.now() - startTime;
    onStatus?.({ type: "starting", elapsed });
    await sleep(HEALTH_CHECK_INTERVAL);
  }

  onStatus?.({ type: "failed", reason: `Server failed to start within ${MAX_WAIT_TIME}ms` });
  throw new Error(`Server failed to start within ${MAX_WAIT_TIME}ms`);
}

async function isServerHealthy(): Promise<boolean> {
  try {
    const response = await fetch(`${SERVER_URL}/health`);
    return response.ok;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
