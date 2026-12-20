import "./local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbRateLimitStore, enforceRateLimit, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { HAS_BRANCH, HAS_DB, ensureUser, type TestUser } from "./_admin-canary-helpers";
describe.skipIf(!HAS_BRANCH || !HAS_DB)("admin entry: lib/server/ratelimit (canary)", () => {
  let a: TestUser, b: TestUser; const run = crypto.randomUUID();
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]); setRateLimitStore(dbRateLimitStore()); resetRateLimits();
  });
  afterAll(() => { setRateLimitStore(null); resetRateLimits(); });
  it("B's exhausted window never refuses A", async () => {
    const key = (user: TestUser) => `canary:${run}:${user.id}`;
    await enforceRateLimit(key(b), 2, 60); await enforceRateLimit(key(b), 2, 60);
    await expect(enforceRateLimit(key(b), 2, 60)).rejects.toMatchObject({ status: 429 });
    await expect(enforceRateLimit(key(a), 2, 60)).resolves.toEqual(expect.any(Number));
  });
  it("a refused key is answered from memory but every allowed hit is counted by the database", async () => {
    const key = `canary:${run}:counted:${a.id}`;
    await enforceRateLimit(key, 3, 60); await enforceRateLimit(key, 3, 60); resetRateLimits();
    await enforceRateLimit(key, 3, 60);
    await expect(enforceRateLimit(key, 3, 60)).rejects.toMatchObject({ status: 429 });
  });
});
