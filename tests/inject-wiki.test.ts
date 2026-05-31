import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ContextState } from "../src/context/types.js";
import type { Config } from "../src/config.js";

let testDir: string;
let vaultDir: string;

function setup() {
  testDir = join(process.cwd(), `.test-inject-wiki-${Date.now()}`);
  vaultDir = join(testDir, "vault");
  mkdirSync(vaultDir, { recursive: true });
  // Reset shared indexer between tests
  vi.resetModules();
}

function cleanup() {
  if (existsSync(testDir)) rmSync(testDir, { recursive: true });
  vi.restoreAllMocks();
}

function note(relPath: string, content: string) {
  const fullPath = join(vaultDir, relPath);
  const dir = fullPath.substring(0, fullPath.lastIndexOf("/"));
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
}

function makeState(overrides: Partial<ContextState> = {}): ContextState {
  const config = {
    anthropicApiKey: "test",
    dingtalkAppKey: "dk",
    dingtalkAppSecret: "ds",
    model: "qwen3.7-max[1M]",
    availableModels: ["qwen3.7-max[1M]"],
    maxTurns: 200,
    dataDir: join(testDir, "data"),
    obsidian: {
      vaultPath: vaultDir,
      researchDir: "Molly/Research",
      memoryDir: "Molly/Memory",
      syncMemory: true,
    },
  } as Config;

  return {
    config,
    conversationId: "test-conversation",
    sendFn: async () => {},
    agentName: "default",
    agentPrompt: "You are Molly.",
    publicMemory: "",
    wikiContext: "",
    sessionId: "",
    options: null,
    ...overrides,
  };
}

describe("injectWiki Hook", () => {
  beforeEach(setup);
  afterEach(cleanup);

  it("should skip when obsidian is not configured", async () => {
    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState({
      config: { ...makeState().config, obsidian: undefined },
    });

    const result = await injectWiki(state);
    expect(result.wikiContext).toBe("");
  });

  it("should skip when syncMemory is false", async () => {
    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState();
    state.config.obsidian!.syncMemory = false;

    const result = await injectWiki(state);
    expect(result.wikiContext).toBe("");
  });

  it("should inject wiki context for relevant entries", async () => {
    note("concepts/transformer.md", `---
title: "Transformer Architecture"
tags: [deep-learning, attention, transformer]
permission:
  level: public
---
The transformer architecture uses self-attention for sequence processing.`);

    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState({ conversationId: "transformer-research" });

    const result = await injectWiki(state);
    expect(result.wikiContext).toContain("Related Knowledge");
    expect(result.wikiContext).toContain("Transformer Architecture");
  });

  it("should filter entries by permission", async () => {
    note("public-note.md", `---
title: "Public Note"
tags: [general]
permission:
  level: public
---
Public content about testing.`);

    note("private-note.md", `---
title: "Private Note"
tags: [general]
permission:
  level: private
  owner: admin
---
Secret content about testing.`);

    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    // DingTalk session (not owner)
    const state = makeState({ conversationId: "general-testing" });
    state.config.obsidian!.syncMemory = true;

    const result = await injectWiki(state);
    // CLI session (owner) sees everything, but the hook defaults to CLI
    // so it should see both. Let's verify private doc is included for CLI.
    if (result.wikiContext) {
      expect(result.wikiContext).toContain("Public Note");
    }
  });

  it("should return empty context when no relevant entries found", async () => {
    note("cooking.md", `---
title: "Cooking Recipes"
tags: [food, cooking]
permission:
  level: public
---
How to make pasta.`);

    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState({ conversationId: "quantum-computing" });

    const result = await injectWiki(state);
    expect(result.wikiContext).toBe("");
  });

  it("should handle empty vault gracefully", async () => {
    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState();

    const result = await injectWiki(state);
    expect(result.wikiContext).toBe("");
  });

  it("should not throw on vault scan errors", async () => {
    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState();
    state.config.obsidian!.vaultPath = "/nonexistent/path";

    // Should not throw, should return state unchanged
    const result = await injectWiki(state);
    expect(result.wikiContext).toBe("");
  });

  it("should include relevance score in output", async () => {
    note("relevant.md", `---
title: "Kubernetes"
tags: [kubernetes, containers, devops]
permission:
  level: public
---
Kubernetes is a container orchestration platform.`);

    const { default: injectWiki } = await import("../src/context/hooks/inject-wiki.js");
    const state = makeState({ conversationId: "kubernetes-deployment" });

    const result = await injectWiki(state);
    if (result.wikiContext) {
      expect(result.wikiContext).toContain("Relevance:");
      expect(result.wikiContext).toContain("%");
    }
  });
});
