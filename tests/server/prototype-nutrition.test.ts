import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/prototype/nutrition/route";
import { replayNutrition } from "@/lib/server/prototype-nutrition";
import { addIsoDays } from "@/lib/server/account-day";

const { claims, limit } = vi.hoisted(() => ({ claims: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims: claims } }) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limit }));
const user = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:57321");
  claims.mockResolvedValue({ data: { claims: { sub: user } }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it.each([["NODE_ENV", "production"], ["NEXT_PUBLIC_CRAFT_DEMO", ""], ["VERCEL_ENV", "preview"],
  ["NEXT_PUBLIC_SUPABASE_URL", "https://x.test"], ["SUPABASE_URL", "https://x.test"]])(
  "requires the local stack, refusing %s=%s", async (key, value) => {
    vi.stubEnv(key, value);
    const res = await GET(new Request("http://localhost/api/prototype/nutrition", { headers: { "x-smc-account": user } }));
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(limit).not.toHaveBeenCalled();
  });

it("excludes today, keeps unknown distinct from unmarked and replays without mutation", () => {
  const asOf = "2026-12-13";
  const dates = Array.from({ length: 57 }, (_, i) => addIsoDays(asOf, i - 56));
  const input = { asOf, seedKcal: 2000, bmrKcal: 1400, marksStartedOn: dates[0],
    weighIns: dates.map(date => ({ date, kg: 70 })),
    intake: dates.filter(d => d !== dates[55]).map(date => ({
      date, kcal: date === asOf ? 4000 : 2250, energyCoverage: 1, userMarkedComplete: date !== dates[54],
    })) };
  const before = structuredClone(input);
  const { current, partial, stale } = replayNutrition(input);
  expect(current).toMatchObject({ qualifiedDays: 26, weighInCount: 28, missingIntake: 1, kcal: 2250 });
  expect(partial).toMatchObject({ qualifiedDays: 14, weighInCount: 28, missingIntake: 14 });
  expect(stale).toMatchObject({ status: "held", qualifiedDays: 0, weighInCount: 0, missingIntake: 28 });
  expect(input).toEqual(before);
  expect(replayNutrition({ ...input, intake: [] }).current).toMatchObject({ missingIntake: 28, kcal: null });
});
