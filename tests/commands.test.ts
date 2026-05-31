import { describe, it, expect } from "vitest";
import {
  ALL_COMMANDS,
  SYSTEM_COMMANDS,
  SKILL_COMMANDS,
  isSkillCommand,
} from "../src/shared/commands.js";

describe("Slash Commands Registry", () => {
  describe("ALL_COMMANDS", () => {
    it("should contain all system commands", () => {
      for (const cmd of SYSTEM_COMMANDS) {
        expect(ALL_COMMANDS).toContainEqual(cmd);
      }
    });

    it("should contain all skill commands", () => {
      for (const cmd of SKILL_COMMANDS) {
        expect(ALL_COMMANDS).toContainEqual(cmd);
      }
    });

    it("should have no duplicate command names", () => {
      const names = ALL_COMMANDS.map((c) => c.cmd);
      const unique = new Set(names);
      expect(unique.size).toBe(names.length);
    });

    it("all commands should start with /", () => {
      for (const cmd of ALL_COMMANDS) {
        expect(cmd.cmd.startsWith("/")).toBe(true);
      }
    });

    it("all commands should have a description", () => {
      for (const cmd of ALL_COMMANDS) {
        expect(cmd.desc.length).toBeGreaterThan(0);
      }
    });
  });

  describe("SYSTEM_COMMANDS", () => {
    it("should include core commands", () => {
      const names = SYSTEM_COMMANDS.map((c) => c.cmd);
      expect(names).toContain("/model");
      expect(names).toContain("/sessions");
      expect(names).toContain("/memory");
      expect(names).toContain("/clear");
      expect(names).toContain("/help");
      expect(names).toContain("/exit");
    });

    it("should NOT have isSkillCommand flag", () => {
      for (const cmd of SYSTEM_COMMANDS) {
        expect(cmd.isSkillCommand).not.toBe(true);
      }
    });
  });

  describe("SKILL_COMMANDS", () => {
    it("should include /deep command", () => {
      const deep = SKILL_COMMANDS.find((c) => c.cmd === "/deep");
      expect(deep).toBeDefined();
      expect(deep!.desc).toContain("research");
      expect(deep!.isSkillCommand).toBe(true);
    });

    it("all skill commands should have isSkillCommand flag", () => {
      for (const cmd of SKILL_COMMANDS) {
        expect(cmd.isSkillCommand).toBe(true);
      }
    });
  });

  describe("isSkillCommand", () => {
    it("should identify /deep as a skill command", () => {
      expect(isSkillCommand("/deep AI chips")).toBe(true);
      expect(isSkillCommand("/deep")).toBe(true);
    });

    it("should NOT identify system commands as skill commands", () => {
      expect(isSkillCommand("/model qwen")).toBe(false);
      expect(isSkillCommand("/sessions")).toBe(false);
      expect(isSkillCommand("/help")).toBe(false);
      expect(isSkillCommand("/clear")).toBe(false);
    });

    it("should handle unknown commands", () => {
      expect(isSkillCommand("/unknown-command")).toBe(false);
      expect(isSkillCommand("/foobar")).toBe(false);
    });

    it("should handle whitespace", () => {
      expect(isSkillCommand("  /deep topic  ")).toBe(true);
      expect(isSkillCommand("  /model  ")).toBe(false);
    });
  });
});
