import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enforceRateLimit, resetRateLimits } from "./ratelimit";

const fill = async (key: string, n: number) => { for (let i = 0; i < n; i += 1) await enforceRateLimit(key, n, 60); };
describe("enforceRateLimit", () => {
  beforeEach(() => { vi.useFakeTimers(); resetRateLimits(); });
  afterEach(() => vi.useRealTimers());
  it("allows exactly the limit inside one window", async () => {
    await fill("mcp:t1", 3);
    await expect(enforceRateLimit("mcp:t1", 3, 60)).rejects.toMatchObject({ status: 429, code: "rate_limited" });
  });
  it("starts a fresh window once the old one expires", async () => {
    await fill("mcp:t1", 3);
    vi.advanceTimersByTime(60_000);
    await expect(enforceRateLimit("mcp:t1", 3, 60)).resolves.toEqual(expect.any(Number));
  });
  it("counts each key on its own", async () => {
    await fill("mcp:t1", 3);
    await expect(enforceRateLimit("mcp:t2", 3, 60)).resolves.toEqual(expect.any(Number));
  });
  it("says how long the caller must wait", async () => {
    await enforceRateLimit("mcp:t3", 1, 60);
    await expect(enforceRateLimit("mcp:t3", 1, 60)).rejects.toThrow(/60 s/);
  });
});
