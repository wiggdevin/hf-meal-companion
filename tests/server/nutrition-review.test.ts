import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/nutrition/review/route";
import { replayNutrition } from "@/lib/server/nutrition-review";
import { addIsoDays } from "@/lib/server/account-day";
import { nutritionReviewSchema } from "@/lib/training/nutrition-review";
import { claimsOf, expectJson, jsonReq, repeatUuid } from "./_helpers";
const { claims, limit, review } = vi.hoisted(() => ({ claims: vi.fn(), limit: vi.fn(), review: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims: claims } }) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limit }));
vi.mock("@/lib/server/nutrition-review", async (o) => ({
  ...(await o<typeof import("@/lib/server/nutrition-review")>()), nutritionReview: review }));
const USER = repeatUuid("a"), OTHER = repeatUuid("b"), AS_OF = "2026-12-13";
const DATES = Array.from({ length: 57 }, (_, i) => addIsoDays(AS_OF, i - 56));
const get = (account?: string) => GET(jsonReq("https://app.test/api/nutrition/review", undefined, { account }));
describe("GET /api/nutrition/review", () => {
  beforeEach(() => { claims.mockResolvedValue(claimsOf(USER)); limit.mockResolvedValue(undefined);
    review.mockResolvedValue({ date: AS_OF, target: null, current: null, partial: null, stale: null, proposal: null }); });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
  it("serves authenticated requests in production with rate limiting and no-store cache", async () => {
    vi.stubEnv("NODE_ENV", "production"); const res = await get(USER);
    expect(await expectJson(res, 200)).toMatchObject({ date: AS_OF, target: null, proposal: null });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(limit).toHaveBeenCalledWith(`nutrition:review:read:${USER}`, 30, 60); expect(review).toHaveBeenCalledTimes(1); });
  it("rejects missing or mismatched account headers before rate limiting or reading", async () => {
    for (const [account, status] of [[undefined, 401], [OTHER, 409]] as const) {
      const res = await get(account); expect(res.status).toBe(status); expect(res.headers.get("Cache-Control")).toBe("no-store"); }
    expect(limit).not.toHaveBeenCalled(); expect(review).not.toHaveBeenCalled(); });
  it("parses a negative tdeeLowKcal (e.g. -10) cleanly and returns HTTP 200 without throwing", async () => {
    const { current, partial, stale } = replayNutrition({ asOf: AS_OF, seedKcal: 1800, bmrKcal: 1400, marksStartedOn: DATES[0],
      weighIns: DATES.map((date, i) => ({ date, kg: i < 42 ? 70 : 70 + (i - 41) * 0.5 })),
      intake: DATES.map((date) => ({ date, kcal: 1800, energyCoverage: 1, userMarkedComplete: true })) });
    expect(current.low).not.toBeNull(); expect(current.low as number).toBeLessThan(0);
    const body = { date: AS_OF, target: null, current, partial, stale, proposal: null };
    expect(() => nutritionReviewSchema.parse(body)).not.toThrow();
    review.mockImplementation(async () => nutritionReviewSchema.parse({ ...body, current: { ...current, low: -10 } }));
    expect(await expectJson(await get(USER), 200)).toMatchObject({ date: AS_OF, current: { low: -10 } }); });
});
it("excludes today, keeps unknown distinct from unmarked and replays without mutation", () => {
  const input = { asOf: AS_OF, seedKcal: 2000, bmrKcal: 1400, marksStartedOn: DATES[0],
    weighIns: DATES.map((date) => ({ date, kg: 70 })),
    intake: DATES.filter((d) => d !== DATES[55]).map((date) => ({
      date, kcal: date === AS_OF ? 4000 : 2250, energyCoverage: 1, userMarkedComplete: date !== DATES[54] })) };
  const before = structuredClone(input), { current, partial, stale } = replayNutrition(input);
  expect(current).toMatchObject({ qualifiedDays: 26, weighInCount: 28, missingIntake: 1, kcal: 2250 });
  expect(partial).toMatchObject({ qualifiedDays: 14, weighInCount: 28, missingIntake: 14 });
  expect(stale).toMatchObject({ status: "held", qualifiedDays: 0, weighInCount: 0, missingIntake: 28 });
  expect(input).toEqual(before);
  expect(replayNutrition({ ...input, intake: [] }).current).toMatchObject({ missingIntake: 28, kcal: null }); });
