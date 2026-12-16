import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/nutrition/review/route";
import { replayNutrition } from "@/lib/server/nutrition-review";
import { addIsoDays } from "@/lib/server/account-day";
import { nutritionReviewSchema } from "@/lib/training/nutrition-review";

const { claims, limit, review } = vi.hoisted(() => ({
  claims: vi.fn(),
  limit: vi.fn(),
  review: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createRequestClient: () => ({ auth: { getClaims: claims } }),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limit }));
vi.mock("@/lib/server/nutrition-review", async (original) => ({
  ...(await original<typeof import("@/lib/server/nutrition-review")>()),
  nutritionReview: review,
}));

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("GET /api/nutrition/review", () => {
  beforeEach(() => {
    claims.mockResolvedValue({ data: { claims: { sub: USER } }, error: null });
    limit.mockResolvedValue(undefined);
    review.mockResolvedValue({
      date: "2026-12-13",
      target: null,
      current: null,
      partial: null,
      stale: null,
      proposal: null,
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("serves authenticated requests in production with rate limiting and no-store cache", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await GET(new Request("https://app.test/api/nutrition/review", {
      headers: { "x-smc-account": USER },
    }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(limit).toHaveBeenCalledWith(`nutrition:review:read:${USER}`, 30, 60);
    expect(review).toHaveBeenCalledTimes(1);
    expect(await res.json()).toMatchObject({ date: "2026-12-13", target: null, proposal: null });
  });

  it("rejects missing or mismatched account headers before rate limiting or reading", async () => {
    const missing = await GET(new Request("https://app.test/api/nutrition/review"));
    expect(missing.status).toBe(401);
    expect(missing.headers.get("Cache-Control")).toBe("no-store");

    const mismatch = await GET(new Request("https://app.test/api/nutrition/review", {
      headers: { "x-smc-account": OTHER },
    }));
    expect(mismatch.status).toBe(409);
    expect(mismatch.headers.get("Cache-Control")).toBe("no-store");
    expect(limit).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it("parses a negative tdeeLowKcal (e.g. -10) cleanly and returns HTTP 200 without throwing", async () => {
    const asOf = "2026-12-13";
    const dates = Array.from({ length: 57 }, (_, i) => addIsoDays(asOf, i - 56));
    const replayed = replayNutrition({
      asOf,
      seedKcal: 1800,
      bmrKcal: 1400,
      marksStartedOn: dates[0],
      weighIns: dates.map((date, i) => ({ date, kg: i < 42 ? 70 : 70 + (i - 41) * 0.5 })),
      intake: dates.map((date) => ({ date, kcal: 1800, energyCoverage: 1, userMarkedComplete: true })),
    });
    expect(replayed.current.low).not.toBeNull();
    expect(replayed.current.low as number).toBeLessThan(0);
    expect(() => nutritionReviewSchema.parse({
      date: asOf,
      target: null,
      current: replayed.current,
      partial: replayed.partial,
      stale: replayed.stale,
      proposal: null,
    })).not.toThrow();

    review.mockImplementation(async () => nutritionReviewSchema.parse({
      date: asOf,
      target: null,
      current: { ...replayed.current, low: -10 },
      partial: replayed.partial,
      stale: replayed.stale,
      proposal: null,
    }));

    const res = await GET(new Request("https://app.test/api/nutrition/review", {
      headers: { "x-smc-account": USER },
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      date: asOf,
      current: { low: -10 },
    });
  });
});

it("excludes today, keeps unknown distinct from unmarked and replays without mutation", () => {
  const asOf = "2026-12-13";
  const dates = Array.from({ length: 57 }, (_, i) => addIsoDays(asOf, i - 56));
  const input = {
    asOf,
    seedKcal: 2000,
    bmrKcal: 1400,
    marksStartedOn: dates[0],
    weighIns: dates.map((date) => ({ date, kg: 70 })),
    intake: dates.filter((d) => d !== dates[55]).map((date) => ({
      date,
      kcal: date === asOf ? 4000 : 2250,
      energyCoverage: 1,
      userMarkedComplete: date !== dates[54],
    })),
  };
  const before = structuredClone(input);
  const { current, partial, stale } = replayNutrition(input);
  expect(current).toMatchObject({ qualifiedDays: 26, weighInCount: 28, missingIntake: 1, kcal: 2250 });
  expect(partial).toMatchObject({ qualifiedDays: 14, weighInCount: 28, missingIntake: 14 });
  expect(stale).toMatchObject({ status: "held", qualifiedDays: 0, weighInCount: 0, missingIntake: 28 });
  expect(input).toEqual(before);
  expect(replayNutrition({ ...input, intake: [] }).current).toMatchObject({ missingIntake: 28, kcal: null });
});
