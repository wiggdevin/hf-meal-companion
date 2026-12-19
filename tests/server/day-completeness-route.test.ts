import { beforeEach, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { expectJson, jsonReq } from "./_helpers";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn(), judge: vi.fn() }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocks.auth }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
vi.mock("@/lib/server/day-completeness", () => ({ judgeDayCompleteness: mocks.judge }));
const { POST } = await import("@/app/api/today/day-completeness/route");
const GOOD = { isToday: true, localHour: 21, mealsEaten: 1, entryCount: 0, lastEntryHour: 8 };
const post = (body: unknown) => POST(jsonReq("http://test/api/today/day-completeness", body));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ userId: "u1", client: {} });
  mocks.limit.mockResolvedValue(undefined);
  mocks.judge.mockResolvedValue(true);
});
it("answers verdict for valid body, rate limited per account", async () => {
  expect(await expectJson(await post(GOOD), 200)).toEqual({ nudge: true });
  expect(mocks.limit).toHaveBeenCalledWith("today:day-completeness:u1", 30, 60);
  expect(mocks.judge).toHaveBeenCalledWith(GOOD, "u1");
});
it.each([
  ["signed-out request before limiter or Jev", "auth", 401, "unauthorized", true],
  ["limiter refusal", "limit", 429, "rate_limited", false],
] as const)("passes through %s", async (_l, key, status, code, skipLimit) => {
  mocks[key].mockRejectedValue(new HttpError(status, code, "Refused."));
  expect((await post(GOOD)).status).toBe(status);
  if (skipLimit) expect(mocks.limit).not.toHaveBeenCalled();
  expect(mocks.judge).not.toHaveBeenCalled();
});
it("rejects extra fields, out-of-range hour, and oversized bodies without reaching Jev", async () => {
  for (const p of [{ name: "Oats" }, { note: "hurt on 9/12" }, { conditions: ["x"] }, { localHour: 24 }]) {
    expect((await post({ ...GOOD, ...p })).status).toBe(400);
  }
  expect([400, 413]).toContain((await post({ ...GOOD, padding: "x".repeat(1000) })).status);
  expect(mocks.judge).not.toHaveBeenCalled();
});
