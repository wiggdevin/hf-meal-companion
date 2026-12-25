import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { expectJson, jsonReq } from "./_helpers";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn(), geocode: vi.fn(), stores: vi.fn(), rank: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
vi.mock("@/lib/server/places", () => ({ geocodePlace: mocks.geocode, nearbyStores: mocks.stores }));
vi.mock("@/lib/server/shopping-build-rank", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/shopping-build-rank")>()), rankShoppingCandidates: mocks.rank,
}));
const { POST: GEOCODE } = await import("@/app/api/shopping/places/geocode/route");
const { POST: STORES } = await import("@/app/api/shopping/places/stores/route");
const { POST: RANK } = await import("@/app/api/shopping/build/rank/route");
const userId = "00000000-0000-4000-8000-000000000001";
const post = (path: string, body: unknown) => jsonReq(`http://test/api/shopping/${path}`, body, { method: "POST" });
const GOOD_RANK = { candidates: [{ id: "a", name: "Eggs" }, { id: "b", name: "Spinach" }] };
const PLACE = { lat: 37.76, lon: -122.41, label: "Mission District, San Francisco" };
const STORE = { id: "node/1", name: "Rainbow Grocery", lat: 37.7695, lon: -122.4155, distanceM: 1050, full: true };
const RANK_PROV = { ai: true, source: "jev", purpose: "shopping-build-rank" };
const ROUTES = [
  ["geocode", GEOCODE, "places/geocode", { q: "94110", country: "US" }, `places-geocode:${userId}`, [10, 600], mocks.geocode],
  ["stores", STORES, "places/stores", { lat: 37.76, lon: -122.41 }, `places-stores:${userId}`, [20, 600], mocks.stores],
  ["rank", RANK, "build/rank", GOOD_RANK, `shopping-build-rank:${userId}`, [10, 60], mocks.rank],
] as const;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ userId, client: { fake: true } });
  mocks.limit.mockResolvedValue(undefined);
  mocks.geocode.mockResolvedValue(PLACE);
  mocks.stores.mockResolvedValue([STORE]);
  mocks.rank.mockResolvedValue({ order: ["b", "a"], provenance: RANK_PROV });
});
describe.each(ROUTES)("POST %s", (_name, fn, path, good, key, limit, work) => {
  it("guards auth, pilot, limiter, strict JSON, and body size before work", async () => {
    const call = (b: unknown) => fn(post(path, b));
    mocks.auth.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in."));
    expect((await call(good)).status).toBe(401);
    mocks.auth.mockRejectedValueOnce(new HttpError(404, "recipe_pilot_unavailable", "Not available."));
    expect((await expectJson(await call(good), 404)).error).toBe("recipe_pilot_unavailable");
    expect(mocks.limit).not.toHaveBeenCalled();
    mocks.auth.mockResolvedValue({ userId, client: { fake: true } });
    mocks.limit.mockRejectedValueOnce(new HttpError(429, "rate_limited", "Slow down."));
    expect((await call(good)).status).toBe(429);
    mocks.limit.mockRejectedValueOnce(new HttpError(503, "rate_limit_unavailable", "Busy."));
    expect((await call(good)).status).toBe(503);
    for (const bad of [{ ...good, budget: 80 }, "not json"]) expect((await call(bad)).status).toBe(400);
    expect([400, 413]).toContain((await call({ ...good, pad: "x".repeat(20_000) })).status);
    expect(work).not.toHaveBeenCalled();
    mocks.limit.mockClear();
    const res = await call(good);
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(mocks.limit).toHaveBeenCalledWith(key, ...limit);
  });
});
describe("route payloads", () => {
  const many = Array.from({ length: 31 }, (_, i) => ({ id: `c${i}`, name: `Food ${i}` }));
  it.each([
    [GEOCODE, "places/geocode", { q: " Mission District ", country: "US" }, PLACE, mocks.geocode, ["Mission District", "US"],
      [{ q: "94110" }, { q: "94110", country: "" }, { q: "94110", country: "USA" }, { q: "", country: "US" },
        { q: "   ", country: "US" }, { q: "x".repeat(121), country: "US" }, { q: 94110, country: "US" }]],
    [STORES, "places/stores", { lat: 37.76, lon: -122.41 }, { stores: [STORE] }, mocks.stores, [37.76, -122.41],
      [{ lat: 91, lon: 0 }, { lat: 0, lon: -181 }, { lat: "37.76", lon: -122.41 }, { lat: 37.76 }]],
    [RANK, "build/rank", GOOD_RANK, { order: ["b", "a"], provenance: RANK_PROV }, mocks.rank, [GOOD_RANK, userId],
      [{ candidates: [] }, { candidates: many }, { candidates: [{ id: "a", name: "Eggs" }, { id: "a", name: "Milk" }] },
        { candidates: [{ id: "", name: "Eggs" }] }, { candidates: [{ id: "a", name: "" }] },
        { candidates: [{ id: "x".repeat(121), name: "Eggs" }] }, { candidates: [{ id: "a", name: "x".repeat(161) }] },
        { candidates: [{ id: "a", name: "Eggs", source: "favorite" }] }]],
  ] as const)("route %# returns payload, rejects invalid bodies, and maps geocode 503",
    async (fn, path, good, out, work, args, bad) => {
      expect([await expectJson(await fn(post(path, good)), 200), work.mock.calls[0]]).toEqual([out, args]);
      work.mockClear();
      for (const body of bad) expect((await fn(post(path, body))).status, JSON.stringify(body)).toBe(400);
      expect(work).not.toHaveBeenCalled();
      if (fn !== GEOCODE) return;
      const message = "Store search isn't available right now. You can skip this step.";
      mocks.geocode.mockRejectedValue(new HttpError(503, "places_unavailable", message));
      expect(await expectJson(await GEOCODE(post("places/geocode", { q: "94110", country: "US" })), 503))
        .toEqual({ error: "places_unavailable", message });
    });
});
