import { describe, it, expect } from "vitest";
import { computeCompletions, activeArgSource, type CompletionData, type CompletionItem } from "../src/client/completion.js";
import { SYSTEM_COMMANDS } from "../src/shared/commands.js";

/** Build CompletionData with sensible defaults; override per test. */
function makeData(overrides: Partial<CompletionData> = {}): CompletionData {
  return {
    commands: SYSTEM_COMMANDS,
    models: [],
    skills: [],
    sessions: [],
    mentionMatches: [],
    ...overrides,
  };
}

const mention = (value: string, keepOpen = false): CompletionItem => ({
  value,
  label: value,
  keepOpen,
});

describe("computeCompletions", () => {
  describe("command kind", () => {
    it("suggests top-level commands by prefix", () => {
      const r = computeCompletions("/wi", makeData());
      expect(r?.kind).toBe("command");
      expect(r?.items.map((i) => i.value)).toContain("/wiki");
    });

    it("appends a trailing space when a command is applied", () => {
      const r = computeCompletions("/wi", makeData())!;
      const wiki = r.items.find((i) => i.value === "/wiki")!;
      expect(r.apply("/wi", wiki)).toBe("/wiki ");
    });

    it("returns null for a non-matching command prefix", () => {
      const r = computeCompletions("/zzz", makeData());
      expect(r).toBeNull();
    });

    it("returns null for plain (non-slash) text", () => {
      expect(computeCompletions("hello world", makeData())).toBeNull();
    });
  });

  describe("subcommand kind", () => {
    it("suggests subcommands after the command + space + prefix", () => {
      const r = computeCompletions("/wiki s", makeData());
      expect(r?.kind).toBe("subcommand");
      const names = r?.items.map((i) => i.value);
      expect(names).toContain("search");
      expect(names).toContain("stats");
      expect(names).not.toContain("list"); // doesn't start with "s"
    });

    it("lists all subcommands right after the trailing space", () => {
      const r = computeCompletions("/wiki ", makeData());
      expect(r?.kind).toBe("subcommand");
      expect((r?.items.length ?? 0)).toBeGreaterThan(5);
    });

    it("applies a subcommand by replacing only the prefix token", () => {
      const r = computeCompletions("/wiki s", makeData())!;
      const search = r.items.find((i) => i.value === "search")!;
      expect(r.apply("/wiki s", search)).toBe("/wiki search ");
    });
  });

  describe("arg kind", () => {
    it("suggests models for /model (prefix match, alphabetical within tier)", () => {
      const data = makeData({ models: ["qwen3.7-max", "qwen3.6-plus", "glm-5.1"] });
      const r = computeCompletions("/model q", data);
      expect(r?.kind).toBe("arg");
      // Both start with "q" (same tier) → sorted alphabetically (6 before 7).
      expect(r?.items.map((i) => i.value)).toEqual(["qwen3.6-plus", "qwen3.7-max"]);
    });

    it("matches namespaced model names by substring (the memorable middle part)", () => {
      // Real model ids are namespaced; typing "qwen" should still find them.
      const data = makeData({
        models: ["aliyun/qwen3.7-max[1M]", "aliyun/qwen3.6-plus", "openai/glm-5.1"],
      });
      const r = computeCompletions("/model qwen", data);
      expect(r?.kind).toBe("arg");
      // Neither starts with "qwen" (both prefixed) → same tier → alphabetical.
      expect(r?.items.map((i) => i.value)).toEqual([
        "aliyun/qwen3.6-plus",
        "aliyun/qwen3.7-max[1M]",
      ]);
    });

    it("ranks prefix matches ahead of mid-string matches", () => {
      const data = makeData({ models: ["acme/plus", "plus-turbo"] });
      const r = computeCompletions("/model plus", data);
      // "plus-turbo" starts with the query → ranked first.
      expect(r?.items.map((i) => i.value)).toEqual(["plus-turbo", "acme/plus"]);
    });

    it("applies a model value by replacing the prefix", () => {
      const data = makeData({ models: ["qwen3.7-max"] });
      const r = computeCompletions("/model q", data)!;
      expect(r.apply("/model q", r.items[0])).toBe("/model qwen3.7-max ");
    });

    it("suggests skills for /skill remove <prefix>", () => {
      const data = makeData({ skills: ["deep-research", "github-skill", "deploy"] });
      const r = computeCompletions("/skill remove de", data);
      expect(r?.kind).toBe("arg");
      expect(r?.items.map((i) => i.value)).toEqual(["deep-research", "deploy"]);
    });

    it("does not offer arg completion for /skill list (no arg source)", () => {
      const data = makeData({ skills: ["deep-research"] });
      const r = computeCompletions("/skill list x", data);
      expect(r).toBeNull();
    });

    it("returns null when the data source is empty", () => {
      const r = computeCompletions("/model q", makeData({ models: [] }));
      expect(r).toBeNull();
    });
  });

  describe("mention kind", () => {
    it("returns precomputed mention matches for an @token", () => {
      const matches = [mention("src/", true), mention("src/client/", true)];
      const r = computeCompletions("look at @src", makeData({ mentionMatches: matches }));
      expect(r?.kind).toBe("mention");
      expect(r?.items).toBe(matches);
    });

    it("re-adds the @ and appends a space for a file (keepOpen false)", () => {
      const matches = [mention("src/agent.ts", false)];
      const r = computeCompletions("see @src/ag", makeData({ mentionMatches: matches }))!;
      expect(r.apply("see @src/ag", matches[0])).toBe("see @src/agent.ts ");
    });

    it("re-adds the @ with NO trailing space for a directory (keepOpen true)", () => {
      const matches = [mention("src/", true)];
      const r = computeCompletions("see @sr", makeData({ mentionMatches: matches }))!;
      expect(r.apply("see @sr", matches[0])).toBe("see @src/");
    });

    it("returns null for an @token with no matches", () => {
      const r = computeCompletions("@nope", makeData({ mentionMatches: [] }));
      expect(r).toBeNull();
    });

    it("prioritizes @mention over slash parsing when @ is the active token", () => {
      // Even though it starts with "/", the active token is the @mention.
      const matches = [mention("README.md")];
      const r = computeCompletions("/wiki @READ", makeData({ mentionMatches: matches }));
      expect(r?.kind).toBe("mention");
    });
  });

  describe("no completion", () => {
    it("returns null for a fully-typed command with trailing space and no subcommands", () => {
      // /clear has no subcommands and no arg source
      expect(computeCompletions("/clear ", makeData())).toBeNull();
    });

    it("returns null for an unknown command with args", () => {
      expect(computeCompletions("/bogus foo", makeData())).toBeNull();
    });
  });
});

describe("activeArgSource", () => {
  it("reports 'skills' when entering the /skill remove arg slot", () => {
    expect(activeArgSource("/skill remove ")).toBe("skills");
    expect(activeArgSource("/skill remove de")).toBe("skills");
  });

  it("reports 'skills' for the other skill ops that need the list", () => {
    expect(activeArgSource("/skill enable ")).toBe("skills");
    expect(activeArgSource("/skill disable x")).toBe("skills");
    expect(activeArgSource("/skill info ")).toBe("skills");
    expect(activeArgSource("/skill update foo")).toBe("skills");
  });

  it("reports 'models' for the /model arg slot", () => {
    expect(activeArgSource("/model ")).toBe("models");
    expect(activeArgSource("/model qwen")).toBe("models");
  });

  it("returns null before an arg slot is reached", () => {
    expect(activeArgSource("/skill")).toBeNull(); // still typing the command
    expect(activeArgSource("/skill rem")).toBeNull(); // still on the subcommand word
  });

  it("returns null for slots with no live data source", () => {
    expect(activeArgSource("/skill list x")).toBeNull();
    expect(activeArgSource("/wiki search foo")).toBeNull();
  });

  it("returns null for non-slash input", () => {
    expect(activeArgSource("hello")).toBeNull();
    expect(activeArgSource("")).toBeNull();
  });

  it("is independent of whether the data list is currently populated", () => {
    // Unlike computeCompletions (which needs items), this only inspects the slot
    // — that's what lets callers use it to decide when to (re)fetch.
    expect(computeCompletions("/skill remove de", makeData({ skills: [] }))).toBeNull();
    expect(activeArgSource("/skill remove de")).toBe("skills");
  });
});
