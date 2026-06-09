import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SessionMapper } from "../src/session/mapper.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("SessionMapper.rotate", () => {
  const testDir = join(process.cwd(), ".molly-mapper-test");
  const mapFile = join(testDir, "mapping.json");

  beforeEach(() => {
    if (existsSync(testDir)) rmSync(testDir, { recursive: true });
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  });

  it("assigns a fresh sessionId different from the previous one", async () => {
    const mapper = new SessionMapper(mapFile);
    const original = await mapper.getOrCreate("conv-1");
    const rotated = await mapper.rotate("conv-1");

    expect(rotated).toMatch(UUID_RE);
    expect(rotated).not.toBe(original);
    // Subsequent getOrCreate returns the rotated id (mapping was updated)
    expect(await mapper.getOrCreate("conv-1")).toBe(rotated);
  });

  it("persists the rotated id to disk so a fresh reader sees it", async () => {
    const mapper = new SessionMapper(mapFile);
    await mapper.getOrCreate("conv-2");
    const rotated = await mapper.rotate("conv-2");

    // A brand-new mapper instance (no in-memory cache) reads the new id.
    const fresh = new SessionMapper(mapFile);
    expect(await fresh.get("conv-2")).toBe(rotated);

    // And it's actually on disk.
    const onDisk = JSON.parse(readFileSync(mapFile, "utf-8"));
    expect(onDisk["conv-2"]).toBe(rotated);
  });

  it("rotate on an unknown conversation just creates a fresh mapping", async () => {
    const mapper = new SessionMapper(mapFile);
    const rotated = await mapper.rotate("never-seen");
    expect(rotated).toMatch(UUID_RE);
    expect(await mapper.get("never-seen")).toBe(rotated);
  });

  it("does not disturb other conversations' mappings", async () => {
    const mapper = new SessionMapper(mapFile);
    const a = await mapper.getOrCreate("conv-a");
    const b = await mapper.getOrCreate("conv-b");
    await mapper.rotate("conv-a");
    // conv-b is untouched
    expect(await mapper.get("conv-b")).toBe(b);
    expect(await mapper.get("conv-a")).not.toBe(a);
  });
});
