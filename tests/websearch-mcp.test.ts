import { describe, it, expect } from "vitest";

/**
 * Test: WebSearch MCP configuration logic
 *
 * We test the mcpServers building logic as a pure function.
 * The actual build-options.ts integrates this into the pipeline.
 */

// Extracted logic for building MCP servers map (mirrors build-options.ts)
function buildMcpServersConfig(apiToken?: string): Record<string, any> {
  const servers: Record<string, any> = {
    "dingtalk-docs": {
      command: "npx",
      args: ["-y", "@anthropic-ai/dingtalk-docs-mcp"],
      env: {
        DINGTALK_APP_KEY: "test-key",
        DINGTALK_APP_SECRET: "test-secret",
      },
    },
    // molly-tools is a programmatic MCP server, not a stdio server
  };

  if (apiToken) {
    servers["WebSearch"] = {
      type: "http",
      url: "https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp",
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
    };
  }

  return servers;
}

describe("WebSearch MCP — build-options integration", () => {
  it("should include WebSearch when API token is provided", () => {
    const servers = buildMcpServersConfig("sk-test-token-123");

    expect(servers["WebSearch"]).toBeDefined();
    expect(servers["WebSearch"].type).toBe("http");
    expect(servers["WebSearch"].url).toBe("https://dashscope.aliyuncs.com/api/v1/mcps/WebSearch/mcp");
    expect(servers["WebSearch"].headers).toEqual({ Authorization: "Bearer sk-test-token-123" });
  });

  it("should NOT include WebSearch when API token is absent", () => {
    const servers = buildMcpServersConfig();

    expect(servers["WebSearch"]).toBeUndefined();
    // dingtalk-docs should still be present
    expect(servers["dingtalk-docs"]).toBeDefined();
  });

  it("should NOT include WebSearch when API token is empty string", () => {
    const servers = buildMcpServersConfig("");

    expect(servers["WebSearch"]).toBeUndefined();
  });

  it("should always include base servers (dingtalk-docs)", () => {
    const withToken = buildMcpServersConfig("sk-token");
    const withoutToken = buildMcpServersConfig();

    expect(withToken["dingtalk-docs"]).toBeDefined();
    expect(withoutToken["dingtalk-docs"]).toBeDefined();
  });
});
