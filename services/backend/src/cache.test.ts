import { describe, expect, it } from "vitest";
import { cached, invalidate } from "./cache.js";

describe("cached", () => {
  it("shares one load between concurrent callers", async () => {
    let calls = 0;
    const load = async () => { calls++; return calls; };
    const [a, b] = await Promise.all([cached("t:a", 10_000, load), cached("t:a", 10_000, load)]);
    expect(a).toBe(1);
    expect(b).toBe(1);
    expect(calls).toBe(1);
  });

  it("reloads after invalidation", async () => {
    let calls = 0;
    const load = async () => ++calls;
    await cached("t:b", 10_000, load);
    invalidate("t:b");
    expect(await cached("t:b", 10_000, load)).toBe(2);
  });

  it("does not keep a failed load", async () => {
    await expect(cached("t:c", 10_000, async () => { throw new Error("rpc down"); })).rejects.toThrow("rpc down");
    expect(await cached("t:c", 10_000, async () => "ok")).toBe("ok");
  });
});
