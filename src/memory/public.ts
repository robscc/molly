import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";

export async function readPublicMemory(dataDir: string): Promise<string> {
  const memoryPath = join(dataDir, "memory", "public.md");
  if (!existsSync(memoryPath)) return "";
  return readFile(memoryPath, "utf-8");
}

export async function writePublicMemory(
  dataDir: string,
  content: string,
): Promise<void> {
  const memoryPath = join(dataDir, "memory", "public.md");
  const dir = dirname(memoryPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  await writeFile(memoryPath, content, "utf-8");
}
