import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

// Mock the registry to prevent cross-test pollution via shared singleton
vi.mock("../src/skills/registry.js", () => ({
  skillRegistry: {
    register: vi.fn().mockResolvedValue(undefined),
    has: vi.fn().mockResolvedValue(false),
    get: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue(undefined),
    save: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
    getEnabled: vi.fn().mockResolvedValue([]),
    getAll: vi.fn().mockResolvedValue([]),
    enable: vi.fn().mockResolvedValue(undefined),
    disable: vi.fn().mockResolvedValue(undefined),
    unregister: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("Built-in Skills — seedBuiltins", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = join(process.cwd(), `.test-builtin-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true });
    }
    vi.restoreAllMocks();
  });

  it("should seed deep-research skill to .molly/skills/", async () => {
    const { seedBuiltins } = await import("../src/skills/builtins.js");
    const { skillRegistry } = await import("../src/skills/registry.js");

    const seeded = await seedBuiltins(testDir);

    expect(seeded).toContain("deep-research");

    const skillFile = join(testDir, ".molly", "skills", "deep-research", "skill.md");
    expect(existsSync(skillFile)).toBe(true);

    const content = readFileSync(skillFile, "utf-8");
    expect(content).toContain("name: deep-research");
    expect(content).toContain("Phase 1: PLAN");
    expect(content).toContain("Phase 5: PERSIST");

    // Verify register was called
    expect(skillRegistry.register).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "deep-research",
        version: "1.0.0",
        provider: "local",
        source: "builtin:deep-research",
        enabled: true,
      }),
    );
  });

  it("should NOT overwrite existing skill when already registered", async () => {
    const skillDir = join(testDir, ".molly", "skills", "deep-research");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "skill.md"), "# My Custom Version", "utf-8");

    const { seedBuiltins } = await import("../src/skills/builtins.js");
    const { skillRegistry } = await import("../src/skills/registry.js");

    // Mock: skill is already in registry
    (skillRegistry.get as any).mockResolvedValueOnce({
      name: "deep-research",
      version: "1.0.0",
      enabled: true,
    });

    const seeded = await seedBuiltins(testDir);

    expect(seeded).toEqual([]);

    // Verify custom content was preserved
    const content = readFileSync(join(skillDir, "skill.md"), "utf-8");
    expect(content).toBe("# My Custom Version");

    // register should NOT be called when skill already in registry
    expect(skillRegistry.register).not.toHaveBeenCalled();
  });

  it("should re-register skill if directory exists but registry is empty", async () => {
    const skillDir = join(testDir, ".molly", "skills", "deep-research");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "skill.md"), "# Custom Content", "utf-8");

    const { seedBuiltins } = await import("../src/skills/builtins.js");
    const { skillRegistry } = await import("../src/skills/registry.js");

    // Mock: skill NOT in registry (get returns undefined)
    (skillRegistry.get as any).mockResolvedValueOnce(undefined);

    const seeded = await seedBuiltins(testDir);

    // Should register even though directory exists
    expect(seeded).toEqual(["deep-research"]);
    // Custom content preserved (directory existed, so no overwrite)
    const content = readFileSync(join(skillDir, "skill.md"), "utf-8");
    expect(content).toBe("# Custom Content");
  });

  it("should create .molly/skills/ directory if missing", async () => {
    const { seedBuiltins } = await import("../src/skills/builtins.js");

    expect(existsSync(join(testDir, ".molly", "skills"))).toBe(false);

    await seedBuiltins(testDir);

    expect(existsSync(join(testDir, ".molly", "skills", "deep-research", "skill.md"))).toBe(true);
  });

  it("BUILTIN_SKILLS should contain deep-research", async () => {
    const { BUILTIN_SKILLS } = await import("../src/skills/builtins.js");

    expect(BUILTIN_SKILLS.length).toBeGreaterThan(0);

    const deepResearch = BUILTIN_SKILLS.find((s) => s.name === "deep-research");
    expect(deepResearch).toBeDefined();
    expect(deepResearch!.version).toBe("1.0.0");
    expect(deepResearch!.content).toContain("name: deep-research");
  });

  it("should produce valid frontmatter in seeded skill.md", async () => {
    const { seedBuiltins } = await import("../src/skills/builtins.js");

    await seedBuiltins(testDir);

    const content = readFileSync(
      join(testDir, ".molly", "skills", "deep-research", "skill.md"),
      "utf-8",
    );

    expect(content.startsWith("---")).toBe(true);
    const fmEnd = content.indexOf("---", 3);
    expect(fmEnd).toBeGreaterThan(0);

    const frontmatter = content.slice(3, fmEnd);
    expect(frontmatter).toContain("name: deep-research");
    expect(frontmatter).toContain("version: 1.0.0");
    expect(frontmatter).toContain("tags:");
    expect(frontmatter).toContain("requiredTools:");
  });

  it("should be idempotent — calling twice seeds only once", async () => {
    const { seedBuiltins } = await import("../src/skills/builtins.js");
    const { skillRegistry } = await import("../src/skills/registry.js");

    const first = await seedBuiltins(testDir);
    expect(first).toEqual(["deep-research"]);

    // Second call: mock registry returning existing skill
    (skillRegistry.get as any).mockResolvedValueOnce({
      name: "deep-research",
      version: "1.0.0",
      enabled: true,
    });

    const second = await seedBuiltins(testDir);
    expect(second).toEqual([]);
  });

  it("should compute checksum for seeded skill", async () => {
    const { seedBuiltins } = await import("../src/skills/builtins.js");
    const { skillRegistry } = await import("../src/skills/registry.js");

    await seedBuiltins(testDir);

    expect(skillRegistry.register).toHaveBeenCalledWith(
      expect.objectContaining({
        checksum: expect.any(String),
      }),
    );

    // Verify checksum is a valid SHA-256 hex string (64 chars)
    const call = (skillRegistry.register as any).mock.calls[0][0];
    expect(call.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it("should set correct path in registry entry", async () => {
    const { seedBuiltins } = await import("../src/skills/builtins.js");
    const { skillRegistry } = await import("../src/skills/registry.js");

    await seedBuiltins(testDir);

    expect(skillRegistry.register).toHaveBeenCalledWith(
      expect.objectContaining({
        path: ".molly/skills/deep-research",
      }),
    );
  });
});
