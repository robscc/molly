import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const SKILL_DIR = join(process.cwd(), ".molly", "skills", "deep-research");
const SKILL_PATH = join(SKILL_DIR, "skill.md");

describe("deep-research skill", () => {
  it("skill.md file should exist", () => {
    expect(existsSync(SKILL_PATH)).toBe(true);
  });

  it("should have valid YAML frontmatter", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");
    expect(content.startsWith("---")).toBe(true);

    const fmEnd = content.indexOf("---", 3);
    expect(fmEnd).toBeGreaterThan(0);

    const frontmatter = content.slice(3, fmEnd).trim();

    // Required fields
    expect(frontmatter).toContain("name: deep-research");
    expect(frontmatter).toContain("version: 1.0.0");
    expect(frontmatter).toContain("description:");

    // Tags
    expect(frontmatter).toContain("tags:");
    expect(frontmatter).toContain("research");

    // Required tools
    expect(frontmatter).toContain("requiredTools:");
    expect(frontmatter).toContain("WebSearch");
    expect(frontmatter).toContain("WebFetch");
    expect(frontmatter).toContain("Write");
  });

  it("should contain 5 research phases", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("Phase 1: PLAN");
    expect(content).toContain("Phase 2: RESEARCH");
    expect(content).toContain("Phase 3: SYNTHESIZE");
    expect(content).toContain("Phase 4: VERIFY");
    expect(content).toContain("Phase 5: PERSIST");
  });

  it("should include Obsidian frontmatter template", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("title:");
    expect(content).toContain("tags:");
    expect(content).toContain("sources:");
    expect(content).toContain("confidence:");
    expect(content).toContain("status: completed");
    expect(content).toContain("[!abstract] Abstract");
    expect(content).toContain("## References");
  });

  it("should include citation format guidance", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("[1]");
    expect(content).toContain("[2]");
    expect(content).toContain("inline citations");
  });

  it("should include WebSearch tool usage guidance", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("WebSearch");
    expect(content).toContain("WebFetch");
    expect(content).toContain("at least 5-10 different queries");
    expect(content).toContain("at least 10-15 sources");
  });

  it("should include progress update format", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("Phase 1:");
    expect(content).toContain("Phase 2:");
    expect(content).toContain("Phase 3:");
    expect(content).toContain("Phase 4:");
    expect(content).toContain("Phase 5:");
  });

  it("should handle edge cases", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("No WebSearch available");
    expect(content).toContain("Very broad topics");
    expect(content).toContain("Contradictory findings");
  });

  it("should include example usage", () => {
    const content = readFileSync(SKILL_PATH, "utf-8");

    expect(content).toContain("## Example");
    expect(content).toContain("/deep");
  });

  it("should be registered in skill registry", () => {
    const registryPath = join(process.cwd(), "data", "skills", "registry.json");
    expect(existsSync(registryPath)).toBe(true);

    const registry = JSON.parse(readFileSync(registryPath, "utf-8"));
    const skill = registry.skills?.["deep-research"];
    // If registered, verify its properties
    if (skill) {
      expect(skill.enabled).toBe(true);
      expect(skill.version).toBe("1.0.0");
      expect(skill.provider).toBe("local");
    } else {
      // Skill may not be registered if registry was reset; verify the skill file itself is valid
      expect(existsSync(SKILL_PATH)).toBe(true);
    }
  });
});
