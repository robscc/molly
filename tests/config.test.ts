import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";

// We need to mock the settings.json loading since loadConfig reads from .molly/settings.json
// Strategy: create a temp directory, set cwd-like behavior via module re-import

describe("Config — Obsidian & WebSearch extension", () => {
  const testDir = join(process.cwd(), ".molly-test");
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Create temp test directory
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true });
    }
    mkdirSync(testDir, { recursive: true });
    // Clear env vars that might interfere
    delete process.env.WEBSEARCH_API_TOKEN;
  });

  afterEach(() => {
    // Clean up
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true });
    }
    // Restore env
    process.env = { ...originalEnv };
    // Clear module cache so loadConfig re-reads settings
    vi.resetModules();
  });

  it("should parse obsidian config from settings.json", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      obsidian: {
        vaultPath: "/Users/test/MyVault",
        researchDir: "Research/Deep",
        memoryDir: "Memory/Notes",
        syncMemory: true,
      },
    };

    writeFileSync(join(testDir, "settings.json"), JSON.stringify(settings));

    // Mock the path resolution
    const originalCwd = process.cwd;
    vi.spyOn(process, "cwd").mockReturnValue(testDir);

    // Dynamic import to get fresh module
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    // loadConfig reads from .molly/settings.json, but we put it directly in testDir
    // We need to create .molly subdirectory
    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    const config = loadConfig();

    expect(config.obsidian).toBeDefined();
    expect(config.obsidian!.vaultPath).toBe("/Users/test/MyVault");
    expect(config.obsidian!.researchDir).toBe("Research/Deep");
    expect(config.obsidian!.memoryDir).toBe("Memory/Notes");
    expect(config.obsidian!.syncMemory).toBe(true);
  });

  it("should apply defaults for partial obsidian config", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      obsidian: {
        vaultPath: "/Users/test/MyVault",
        // researchDir, memoryDir, syncMemory omitted — should get defaults
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();

    expect(config.obsidian).toBeDefined();
    expect(config.obsidian!.vaultPath).toBe("/Users/test/MyVault");
    expect(config.obsidian!.researchDir).toBe("Molly/Research");
    expect(config.obsidian!.memoryDir).toBe("Molly/Memory");
    expect(config.obsidian!.syncMemory).toBe(false);
  });

  it("should return undefined obsidian when vaultPath is not set", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      // No obsidian config at all
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.obsidian).toBeUndefined();
  });

  it("should load webSearch apiToken from settings", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      webSearch: {
        apiToken: "sk-test-token-123",
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.webSearch.apiToken).toBe("sk-test-token-123");
  });

  it("should fallback webSearch apiToken to env var", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    process.env.WEBSEARCH_API_TOKEN = "sk-env-token-456";

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.webSearch.apiToken).toBe("sk-env-token-456");
  });

  it("should prefer settings over env for webSearch apiToken", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      webSearch: {
        apiToken: "sk-settings-token",
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    process.env.WEBSEARCH_API_TOKEN = "sk-env-token";

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.webSearch.apiToken).toBe("sk-settings-token");
  });

  it("should load toolEnv from settings.json", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      toolEnv: {
        CUSTOM_API_KEY: "custom-value",
        DATABASE_URL: "postgres://localhost/test",
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.toolEnv).toBeDefined();
    expect(config.toolEnv!.CUSTOM_API_KEY).toBe("custom-value");
    expect(config.toolEnv!.DATABASE_URL).toBe("postgres://localhost/test");
  });

  it("should return undefined toolEnv when not configured", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.toolEnv).toBeUndefined();
  });

  it("should parse valid mcpServers (stdio + http) from settings.json", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      mcpServers: {
        filesystem: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/data"],
        },
        remote: {
          type: "http",
          url: "https://example.com/mcp",
          headers: { Authorization: "Bearer x" },
        },
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.mcpServers).toBeDefined();
    expect(Object.keys(config.mcpServers!)).toHaveLength(2);
    expect(config.mcpServers!.filesystem).toMatchObject({ command: "npx" });
    expect(config.mcpServers!.remote).toMatchObject({
      type: "http",
      url: "https://example.com/mcp",
    });
  });

  it("should accept stdio config without explicit type (command only)", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      mcpServers: {
        local: { command: "node", args: ["server.js"] },
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.mcpServers).toBeDefined();
    expect(config.mcpServers!.local).toMatchObject({ command: "node" });
  });

  it("should skip invalid mcpServers entries", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      mcpServers: {
        good: { command: "node", args: ["server.js"] },
        httpNoUrl: { type: "http" }, // missing url
        empty: {}, // neither command nor url
        unknownType: { type: "websocket", url: "ws://x" }, // not http/sse, no command
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.mcpServers).toBeDefined();
    expect(Object.keys(config.mcpServers!)).toEqual(["good"]);
  });

  it("should normalize streamableHttp type alias to http", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
      mcpServers: {
        dingdoc: {
          type: "streamableHttp",
          url: "https://example.com/mcp",
          headers: { Authorization: "Bearer x" },
        },
        dashed: { type: "streamable-http", url: "https://example.com/2" },
      },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.mcpServers).toBeDefined();
    expect(Object.keys(config.mcpServers!)).toHaveLength(2);
    expect((config.mcpServers!.dingdoc as { type: string }).type).toBe("http");
    expect((config.mcpServers!.dashed as { type: string }).type).toBe("http");
  });

  it("should return undefined mcpServers when not configured", async () => {
    const settings = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]"],
        auth: { token: "test-token", baseUrl: "http://test", authHeader: "" },
      },
      dingtalk: { appKey: "dk", appSecret: "ds" },
    };

    const mollyDir = join(testDir, ".molly");
    mkdirSync(mollyDir, { recursive: true });
    writeFileSync(join(mollyDir, "settings.json"), JSON.stringify(settings));

    vi.spyOn(process, "cwd").mockReturnValue(testDir);
    vi.resetModules();
    const { loadConfig } = await import("../src/config.js");

    const config = loadConfig();
    expect(config.mcpServers).toBeUndefined();
  });
});
