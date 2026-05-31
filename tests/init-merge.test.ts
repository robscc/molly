import { describe, it, expect } from "vitest";
import { deepMerge, maskValue } from "../src/cli/init.js";

describe("deepMerge", () => {
  it("preserves target values when source has empty strings", () => {
    const target = {
      model: {
        auth: { token: "my-secret-token", baseUrl: "https://api.example.com" },
        default: "qwen3.7-max[1M]",
      },
    };
    const source = {
      model: {
        auth: { token: "", baseUrl: "" },
        default: "",
      },
    };
    const result = deepMerge(target, source);
    expect(result.model.auth.token).toBe("my-secret-token");
    expect(result.model.auth.baseUrl).toBe("https://api.example.com");
    expect(result.model.default).toBe("qwen3.7-max[1M]");
  });

  it("overrides target when source has non-empty values", () => {
    const target = {
      model: {
        auth: { token: "old-token" },
        default: "old-model",
      },
    };
    const source = {
      model: {
        auth: { token: "new-token" },
        default: "new-model",
      },
    };
    const result = deepMerge(target, source);
    expect(result.model.auth.token).toBe("new-token");
    expect(result.model.default).toBe("new-model");
  });

  it("fills in missing target keys from source", () => {
    const target = {
      model: { auth: { token: "my-token" } },
    };
    const source = {
      model: { auth: { token: "", baseUrl: "", authHeader: "" } },
    };
    const result = deepMerge(target, source);
    expect(result.model.auth.token).toBe("my-token");
    expect(result.model.auth.baseUrl).toBe("");
    expect(result.model.auth.authHeader).toBe("");
  });

  it("preserves target arrays when source array is empty", () => {
    const target = {
      model: { available: ["model-a", "model-b", "model-c"] },
    };
    const source = {
      model: { available: [] },
    };
    const result = deepMerge(target, source);
    expect(result.model.available).toEqual(["model-a", "model-b", "model-c"]);
  });

  it("replaces target array when source array is non-empty", () => {
    const target = {
      model: { available: ["old-a", "old-b"] },
    };
    const source = {
      model: { available: ["new-a", "new-b", "new-c"] },
    };
    const result = deepMerge(target, source);
    expect(result.model.available).toEqual(["new-a", "new-b", "new-c"]);
  });

  it("preserves existing boolean=false when source is false", () => {
    const target = {
      langfuse: { enabled: false, publicKey: "pk_123" },
    };
    const source = {
      langfuse: { enabled: false, publicKey: "" },
    };
    const result = deepMerge(target, source);
    expect(result.langfuse.enabled).toBe(false);
    expect(result.langfuse.publicKey).toBe("pk_123");
  });

  it("overrides boolean when source is true", () => {
    const target = {
      langfuse: { enabled: false },
    };
    const source = {
      langfuse: { enabled: true },
    };
    const result = deepMerge(target, source);
    expect(result.langfuse.enabled).toBe(true);
  });

  it("handles deeply nested objects", () => {
    const target = {
      a: {
        b: {
          c: {
            d: "deep-value",
            e: "keep-me",
          },
        },
      },
    };
    const source = {
      a: {
        b: {
          c: {
            d: "",
            f: "new-field",
          },
        },
      },
    };
    const result = deepMerge(target, source);
    expect(result.a.b.c.d).toBe("deep-value");
    expect(result.a.b.c.e).toBe("keep-me");
    expect(result.a.b.c.f).toBe("new-field");
  });

  it("creates nested objects when target is missing them", () => {
    const target = {};
    const source = {
      obsidian: {
        vaultPath: "/path/to/vault",
        researchDir: "Research",
      },
    };
    const result = deepMerge(target, source);
    expect(result.obsidian.vaultPath).toBe("/path/to/vault");
    expect(result.obsidian.researchDir).toBe("Research");
  });

  it("preserves extra keys in target that are not in source", () => {
    const target = {
      model: { auth: { token: "abc" } },
      customSection: { foo: "bar" },
      dingtalk: { appKey: "dk_123" },
    };
    const source = {
      model: { auth: { token: "" } },
      dingtalk: { appKey: "", appSecret: "" },
    };
    const result = deepMerge(target, source);
    expect(result.customSection).toEqual({ foo: "bar" });
    expect(result.model.auth.token).toBe("abc");
    expect(result.dingtalk.appKey).toBe("dk_123");
    expect(result.dingtalk.appSecret).toBe("");
  });

  it("handles realistic init merge scenario", () => {
    // User has a fully configured settings.json
    const existing = {
      model: {
        default: "qwen3.7-max[1M]",
        available: ["qwen3.7-max[1M]", "qwen3.6-plus"],
        auth: {
          token: "sk-sp-secret123",
          baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic",
          authHeader: "",
        },
      },
      dingtalk: {
        appKey: "ding123",
        appSecret: "secret456",
      },
      langfuse: {
        enabled: true,
        publicKey: "pk_live_abc",
        secretKey: "sk_live_xyz",
        baseUrl: "https://langfuse.example.com",
      },
      github: {
        token: "ghp_pat123",
      },
      webSearch: {
        braveApiKey: "BSA-api-key-789",
      },
      obsidian: {
        vaultPath: "/Users/me/ObsidianVault",
        researchDir: "Molly/Research",
        memoryDir: "Molly/Memory",
        syncMemory: false,
      },
    };

    // Template has empty values for secrets
    const template = {
      model: {
        default: "aliyun/qwen3.7-max[1M]",
        available: ["aliyun/qwen3.7-max[1M]"],
        auth: { token: "", baseUrl: "", authHeader: "" },
      },
      dingtalk: { appKey: "", appSecret: "" },
      langfuse: { enabled: false, publicKey: "", secretKey: "", baseUrl: "" },
      github: { token: "" },
      webSearch: { braveApiKey: "" },
      obsidian: { vaultPath: "", researchDir: "Molly/Research", memoryDir: "Molly/Memory", syncMemory: false },
    };

    const result = deepMerge(template, existing);

    // All existing values should be preserved
    expect(result.model.auth.token).toBe("sk-sp-secret123");
    expect(result.model.auth.baseUrl).toBe("https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic");
    expect(result.model.default).toBe("qwen3.7-max[1M]");
    expect(result.model.available).toEqual(["qwen3.7-max[1M]", "qwen3.6-plus"]);
    expect(result.dingtalk.appKey).toBe("ding123");
    expect(result.dingtalk.appSecret).toBe("secret456");
    expect(result.langfuse.enabled).toBe(true);
    expect(result.langfuse.publicKey).toBe("pk_live_abc");
    expect(result.langfuse.secretKey).toBe("sk_live_xyz");
    expect(result.github.token).toBe("ghp_pat123");
    expect(result.webSearch.braveApiKey).toBe("BSA-api-key-789");
    expect(result.obsidian.vaultPath).toBe("/Users/me/ObsidianVault");
  });
});

describe("maskValue", () => {
  it("returns '(未设置)' for empty string", () => {
    expect(maskValue("")).toBe("(未设置)");
  });

  it("returns '***' for short values", () => {
    expect(maskValue("abc")).toBe("***");
    expect(maskValue("123456")).toBe("***");
  });

  it("masks long values showing first N chars", () => {
    expect(maskValue("sk-sp-D.HXMXE.RWhD.MEUCIE")).toBe("sk-sp-***");
    expect(maskValue("ghp_1234567890abcdef")).toBe("ghp_12***");
  });

  it("respects custom showChars parameter", () => {
    expect(maskValue("abcdefghij", 3)).toBe("abc***");
    expect(maskValue("abcdefghij", 8)).toBe("abcdefgh***");
  });
});
