import { describe, it, expect, vi } from "vitest";
import { PendingRequests } from "../src/server/interaction/pending-request.js";

describe("PendingRequests", () => {
  it("request → respond resolves with the response", async () => {
    const pr = new PendingRequests<{ q: string }, { a: string }>("t");
    let captured = "";
    const p = pr.request({ q: "hi" }, (req) => {
      captured = req.requestId;
      expect(req.q).toBe("hi");
    });
    expect(pr.hasPending()).toBe(true);
    expect(pr.count()).toBe(1);
    const ok = pr.respond(captured, { a: "yo" });
    expect(ok).toBe(true);
    await expect(p).resolves.toEqual({ a: "yo" });
    expect(pr.hasPending()).toBe(false);
  });

  it("respond to unknown id returns false", () => {
    const pr = new PendingRequests<object, object>("t");
    expect(pr.respond("nope", {})).toBe(false);
  });

  it("times out and rejects", async () => {
    vi.useFakeTimers();
    const pr = new PendingRequests<object, object>("t", 1000);
    const p = pr.request({}, () => {});
    // attach rejection handler before advancing timers
    const assertion = expect(p).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
    expect(pr.hasPending()).toBe(false);
    vi.useRealTimers();
  });

  it("cancelAll rejects all pending", async () => {
    const pr = new PendingRequests<object, object>("t");
    const p1 = pr.request({}, () => {});
    const p2 = pr.request({}, () => {});
    expect(pr.count()).toBe(2);
    const a1 = expect(p1).rejects.toThrow(/bye/);
    const a2 = expect(p2).rejects.toThrow(/bye/);
    pr.cancelAll("bye");
    await a1;
    await a2;
    expect(pr.hasPending()).toBe(false);
  });

  it("generated ids use the prefix", async () => {
    const pr = new PendingRequests<object, object>("myprefix");
    let id = "";
    const p = pr.request({}, (req) => { id = req.requestId; });
    expect(id.startsWith("myprefix-")).toBe(true);
    pr.respond(id, {});
    await p;
  });
});
