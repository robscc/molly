import { existsSync, mkdirSync } from "node:fs";
import { appendFile, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

export async function appendToPool(
  dataDir: string,
  sessionId: string,
  content: string,
): Promise<void> {
  const poolDir = join(dataDir, "memory", "pool");
  if (!existsSync(poolDir)) {
    mkdirSync(poolDir, { recursive: true });
  }

  const entry = JSON.stringify({
    sessionId,
    timestamp: new Date().toISOString(),
    content,
  });

  const filename = `${Date.now()}.jsonl`;
  await appendFile(join(poolDir, filename), entry + "\n", "utf-8");
}

export async function readPool(dataDir: string): Promise<string[]> {
  const poolDir = join(dataDir, "memory", "pool");
  if (!existsSync(poolDir)) return [];

  const files = await readdir(poolDir);
  const entries: string[] = [];

  for (const file of files.sort()) {
    if (!file.endsWith(".jsonl")) continue;
    const content = await readFile(join(poolDir, file), "utf-8");
    for (const line of content.trim().split("\n")) {
      if (!line) continue;
      const parsed = JSON.parse(line);
      entries.push(parsed.content);
    }
  }

  return entries;
}

export async function clearPool(dataDir: string): Promise<void> {
  const poolDir = join(dataDir, "memory", "pool");
  if (!existsSync(poolDir)) return;

  const files = await readdir(poolDir);
  for (const file of files) {
    if (file.endsWith(".jsonl")) {
      await rm(join(poolDir, file));
    }
  }
}
