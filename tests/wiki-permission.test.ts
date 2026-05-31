import { describe, it, expect } from "vitest";
import {
  matchesSpec,
  canRead,
  canWrite,
  filterByPermission,
  resolveSessionIdentity,
} from "../src/wiki/permission.js";
import type { PermissionConfig, SessionIdentity, WikiEntry } from "../src/wiki/types.js";

function makeEntry(overrides: Partial<WikiEntry> = {}): WikiEntry {
  return {
    path: "/vault/test.md",
    relativePath: "test.md",
    title: "Test",
    summary: "Test summary",
    tags: [],
    permission: { level: "internal" },
    links: [],
    modified: Date.now(),
    checksum: "abc",
    ...overrides,
  };
}

// ─── matchesSpec ───

describe("matchesSpec", () => {
  const identity: SessionIdentity = {
    channel: "dingtalk",
    userId: "zhangsan",
    roles: ["engineer", "team-lead"],
  };

  it("should match wildcard *", () => {
    expect(matchesSpec("*", identity)).toBe(true);
  });

  it("should match @role prefix", () => {
    expect(matchesSpec("@engineer", identity)).toBe(true);
    expect(matchesSpec("@team-lead", identity)).toBe(true);
    expect(matchesSpec("@admin", identity)).toBe(false);
  });

  it("should match user: prefix", () => {
    expect(matchesSpec("user:zhangsan", identity)).toBe(true);
    expect(matchesSpec("user:lisi", identity)).toBe(false);
  });

  it("should fallback to role matching for plain strings", () => {
    expect(matchesSpec("engineer", identity)).toBe(true);
    expect(matchesSpec("unknown", identity)).toBe(false);
  });
});

// ─── canRead ───

describe("canRead", () => {
  const owner: SessionIdentity = { channel: "cli", roles: ["owner"] };
  const engineer: SessionIdentity = { channel: "dingtalk", userId: "zhangsan", roles: ["engineer"] };
  const lead: SessionIdentity = { channel: "dingtalk", userId: "lisi", roles: ["team-lead"] };
  const anon: SessionIdentity = { channel: "api", roles: ["api-user"] };

  it("public: anyone can read", () => {
    const perm: PermissionConfig = { level: "public" };
    expect(canRead(perm, owner)).toBe(true);
    expect(canRead(perm, engineer)).toBe(true);
    expect(canRead(perm, anon)).toBe(true);
  });

  it("internal: any authenticated session can read", () => {
    const perm: PermissionConfig = { level: "internal" };
    expect(canRead(perm, owner)).toBe(true);
    expect(canRead(perm, engineer)).toBe(true);
    expect(canRead(perm, anon)).toBe(true);
  });

  it("private: only owner can read", () => {
    const perm: PermissionConfig = { level: "private", owner: "zhangsan" };
    expect(canRead(perm, owner)).toBe(true); // owner role
    expect(canRead(perm, engineer)).toBe(true); // zhangsan = owner
    expect(canRead(perm, lead)).toBe(false);
    expect(canRead(perm, anon)).toBe(false);
  });

  it("restricted: only listed readers + owner", () => {
    const perm: PermissionConfig = {
      level: "restricted",
      readers: ["@team-lead", "user:zhangsan"],
    };
    expect(canRead(perm, owner)).toBe(true);  // owner role always reads
    expect(canRead(perm, lead)).toBe(true);    // has @team-lead
    expect(canRead(perm, engineer)).toBe(true); // user:zhangsan
    expect(canRead(perm, anon)).toBe(false);
  });

  it("restricted with no readers: only owner", () => {
    const perm: PermissionConfig = { level: "restricted", readers: [] };
    expect(canRead(perm, owner)).toBe(true);
    expect(canRead(perm, engineer)).toBe(false);
  });

  it("restricted: owner field can read", () => {
    const perm: PermissionConfig = {
      level: "restricted",
      readers: ["@admin"],
      owner: "zhangsan",
    };
    expect(canRead(perm, engineer)).toBe(true); // zhangsan is owner
    expect(canRead(perm, lead)).toBe(false);    // no match
  });
});

// ─── canWrite ───

describe("canWrite", () => {
  const owner: SessionIdentity = { channel: "cli", roles: ["owner"] };
  const engineer: SessionIdentity = { channel: "dingtalk", userId: "zhangsan", roles: ["engineer"] };

  it("owner role can always write", () => {
    const perm: PermissionConfig = { level: "private" };
    expect(canWrite(perm, owner)).toBe(true);
  });

  it("document owner can write", () => {
    const perm: PermissionConfig = { level: "internal", owner: "zhangsan" };
    expect(canWrite(perm, engineer)).toBe(true);
  });

  it("explicit writers can write", () => {
    const perm: PermissionConfig = {
      level: "internal",
      writers: ["@engineer"],
    };
    expect(canWrite(perm, engineer)).toBe(true);
  });

  it("non-writer cannot write", () => {
    const perm: PermissionConfig = {
      level: "internal",
      writers: ["@admin"],
    };
    expect(canWrite(perm, engineer)).toBe(false);
  });

  it("no writers list: only owner can write", () => {
    const perm: PermissionConfig = { level: "internal" };
    expect(canWrite(perm, engineer)).toBe(false);
  });
});

// ─── filterByPermission ───

describe("filterByPermission", () => {
  const entries: WikiEntry[] = [
    makeEntry({ title: "Public", permission: { level: "public" } }),
    makeEntry({ title: "Internal", permission: { level: "internal" } }),
    makeEntry({ title: "Restricted", permission: { level: "restricted", readers: ["@team-lead"] } }),
    makeEntry({ title: "Private", permission: { level: "private", owner: "admin" } }),
  ];

  it("owner sees everything", () => {
    const identity: SessionIdentity = { channel: "cli", roles: ["owner"] };
    const filtered = filterByPermission(entries, identity);
    expect(filtered.map((e) => e.title)).toEqual(["Public", "Internal", "Restricted", "Private"]);
  });

  it("team-lead sees public + internal + restricted (matching)", () => {
    const identity: SessionIdentity = { channel: "dingtalk", userId: "lisi", roles: ["team-lead"] };
    const filtered = filterByPermission(entries, identity);
    expect(filtered.map((e) => e.title)).toEqual(["Public", "Internal", "Restricted"]);
  });

  it("engineer sees only public + internal", () => {
    const identity: SessionIdentity = { channel: "dingtalk", userId: "zhangsan", roles: ["engineer"] };
    const filtered = filterByPermission(entries, identity);
    expect(filtered.map((e) => e.title)).toEqual(["Public", "Internal"]);
  });
});

// ─── resolveSessionIdentity ───

describe("resolveSessionIdentity", () => {
  it("CLI session gets owner role", () => {
    const id = resolveSessionIdentity("cli");
    expect(id.roles).toContain("owner");
  });

  it("DingTalk session looks up role mapping", () => {
    const roleConfig = {
      "user:zhangsan": ["team-lead", "engineer"],
    };
    const id = resolveSessionIdentity("dingtalk", "zhangsan", roleConfig);
    expect(id.roles).toContain("team-lead");
    expect(id.roles).toContain("engineer");
  });

  it("DingTalk session with unknown user gets member default", () => {
    const id = resolveSessionIdentity("dingtalk", "unknown-user", {});
    expect(id.roles).toContain("member");
  });

  it("API session with no config gets api-user default", () => {
    const id = resolveSessionIdentity("api");
    expect(id.roles).toContain("api-user");
  });

  it("deduplicates roles", () => {
    const roleConfig = {
      "user:zhangsan": ["engineer", "engineer"],
    };
    const id = resolveSessionIdentity("dingtalk", "zhangsan", roleConfig);
    expect(id.roles.filter((r) => r === "engineer").length).toBe(1);
  });
});
