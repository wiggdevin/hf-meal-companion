/** POST /api/shopping/average: which rows count, whose state, and what it says when it cannot know. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { jsonReq, PERIOD_ID } from "./_s3_routes";

const m = vi.hoisted(() => ({ signedIn: true, snapshot: null as unknown, state: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: async () => {
  if (!m.signedIn) throw new HttpError(401, "unauthorized", "Sign in."); return { client: {}, userId: "u1" }; } }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: m.limit }));
vi.mock("@/lib/shopping/repository", async (orig) => ({ ...(await orig<object>()), getPeriod: async () => m.snapshot }));
vi.mock("@/lib/server/places", () => ({ usStateAt: m.state }));
import { POST } from "@/app/api/shopping/average/route";

const AT = { lat: 39.74, lon: -104.98 };
const line = (name: string, over: object = {}) => ({ id: name, periodId: PERIOD_ID, name, origin: "manual", identity: null, category: "manual", needGrams: null,
  confirmedStockGrams: null, buyGrams: null, packageGrams: null, sources: [], pinned: false, checked: false, note: null, revision: 1, storePlaceId: null, ...over });
const list = (over: object = {}) => ({ period: { id: PERIOD_ID, startDate: "2026-12-21", endDate: "2026-12-27", timezone: "UTC" }, purchaseWindows: [], readComplete: true,
  lines: [line("Eggs", { note: "About 14 · 7 meals" }), line("Chicken breast", { buyGrams: 907.184 }), line("Dragon fruit"), line("Butter", { checked: true }), line("Whole milk", { needGrams: 900, confirmedStockGrams: 900, buyGrams: 0 }), line("Cheddar cheese", { needGrams: 900, confirmedStockGrams: 2000 })], ...over });
const ask = async (body: unknown = { periodId: PERIOD_ID, at: AT }) => { const res = await POST(jsonReq(body)); return [res.status, await res.json()] as const; };
beforeEach(() => { m.signedIn = true; m.snapshot = list(); m.state.mockReset().mockResolvedValue("CO"); m.limit.mockReset().mockResolvedValue(undefined); });

describe("the average cost of a list", () => {
  it("adds the open rows at the state's level", async () => {
    const [status, body] = await ask(); expect([status, m.state.mock.calls]).toEqual([200, [[AT.lat, AT.lon]]]);
    expect(body).toMatchObject({ priced: 2, foods: 3, unpriced: ["Dragon fruit"], state: "Colorado", produceYear: null });
    // Two dozen eggs and two pounds of chicken breast: more than $5 and less than $50 in any year this file will see.
    expect(body.total).toBeGreaterThan(5); expect(body.total).toBeLessThan(50); expect(Number.isInteger(body.total)).toBe(true);
  });
  it("buys what the kitchen lacks and not what the meals need, and may not be kept by a cache", async () => {
    m.snapshot = list({ lines: [line("Ground beef", { needGrams: 4535.92, confirmedStockGrams: 4082.328 })] }); const one = (await ask({ periodId: PERIOD_ID, at: null }))[1].total;
    m.snapshot = list({ lines: [line("Ground beef", { buyGrams: 453.592 })] }); const res = await POST(jsonReq({ periodId: PERIOD_ID, at: null }));
    expect([(await res.json()).total, res.headers.get("cache-control")]).toEqual([one, "no-store"]); expect(one).toBeLessThan(15);
  });
  it("is the US average when no store is known, or the map does not answer", async () => {
    expect((await ask({ periodId: PERIOD_ID, at: null }))[1]).toMatchObject({ state: null, levelYear: null }); expect(m.state).not.toHaveBeenCalled();
    m.state.mockRejectedValue(new HttpError(503, "places_unavailable", "Busy.")); expect((await ask())[1]).toMatchObject({ state: null, levelYear: null, priced: 2 });
  });
  it("says nothing for another country, half a list, a stranger or a broken request", async () => {
    m.state.mockResolvedValue("outside"); expect(await ask()).toMatchObject([404, { error: "average_us_only" }]); m.state.mockResolvedValue("CO");
    m.snapshot = list({ readComplete: false }); expect(await ask()).toMatchObject([503, { error: "shopping_incomplete_read" }]);
    for (const bad of [{ periodId: "x", at: null }, { periodId: PERIOD_ID }, { periodId: PERIOD_ID, at: { lat: 91, lon: 0 } }, { periodId: PERIOD_ID, at: null, extra: 1 }]) expect((await ask(bad))[0]).toBe(400);
    m.limit.mockRejectedValue(new HttpError(429, "rate_limited", "Slow down.")); expect((await ask())[0]).toBe(429); expect(m.limit).toHaveBeenCalledWith("shopping-average:u1", 20, 600);
    m.signedIn = false; expect((await ask())[0]).toBe(401);
  });
});
