import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogSearchEnabled, getFoodDetail, searchFoods, toRows } from "@/lib/catalog-client";
import { getRevision } from "@/lib/db/catalog-cache";
import type { AccountHandle } from "@/lib/device/account";
import { buildCommitRequest, liveStrip } from "@/lib/log-client";
import { commitLogEntry, pendingEntryIds } from "@/lib/log-commit-client";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";

let h: AccountHandle;
const BASE = {
  catalogFoodId: 41, revisionId: 910, description: "Chicken breast, roasted", brand: null,
  source: "fdc_sr_legacy", qualityClass: "analytical", qualityFlags: [], prepState: "roasted", prefStatus: "eats",
};
const DETAIL = {
  ...BASE, score: 0, category: "Poultry Products", catalogVersion: "2026-04", attribution: "USDA SR Legacy 2026-04",
  per100g: { energy_kcal: { amount: 165, unit: "kcal" }, protein: { amount: 31, unit: "g" },
    carbohydrate: { amount: 0, unit: "g" }, fat_total: { amount: 3.6, unit: "g" }, fiber_total: { amount: null, unit: "g" } },
  portions: [{ id: 3, description: "3 oz", gramWeight: 85, isDefault: true }], ingredients: [],
};
const router = (routes: Record<string, { status: number; body: unknown }>) => vi.fn(async (url: string) => {
  const k = Object.keys(routes).find((p) => String(url).startsWith(p));
  return new Response(k ? JSON.stringify(routes[k].body) : "{}",
    { status: k ? routes[k].status : 404, headers: k ? { "content-type": "application/json" } : undefined });
}) as unknown as typeof fetch;
beforeEach(async () => { h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); });
afterEach(() => vi.unstubAllEnvs());
describe("catalog flag and search -> detail -> cache -> commit", () => {
  it("enables only on literal 1, commits a cached food, and goes offline with no catalog", async () => {
    for (const [v, want] of [["", false], ["1", true], ["true", false]] as const) {
      vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH", v); expect(catalogSearchEnabled()).toBe(want);
    }
    const fetchImpl = router({
      "/api/foods/search": { status: 200, body: { hits: [{ ...BASE, score: 0.81 }], queryClass: "generic",
        autoResolve: null, catalogVersion: "2026-04" } },
      "/api/foods/41": { status: 200, body: DETAIL },
      "/api/log/commit": { status: 200, body: { status: "ok", entry_id: "e1", rev: 1, items: [],
        totals: { local_date: "2026-09-11", nutrients: [], micro_coverage_pct: 0 } } },
    });
    expect(toRows(await searchFoods("chicken breast", { fetchImpl }))[0])
      .toMatchObject({ sourceTile: "USDA", prefStatus: "eats", catalogFoodId: 41 });
    expect((await getFoodDetail(41, { fetchImpl })).kind).toBe("ok");
    const cached = await getRevision(910);
    expect([cached?.per_100g.protein, liveStrip(cached!, 140)]).toEqual([31, expect.objectContaining({ kcal: 231, protein: 43.4 })]);
    const req = buildCommitRequest({ entryId: "e1", eatenAt: new Date("2026-09-11T18:30:00.000Z"), tz: "UTC", slot: "meal-2",
      items: [{ id: "i1", foodRefId: "f1", revision: cached!, grams: 140, qty: 140, unit: "g" }] });
    expect([(await commitLogEntry(req, { fetchImpl })).status, (await allOps(h)).length, await pendingEntryIds()])
      .toEqual(["ok", 0, new Set(["e1"])]);
  });
  it("goes offline and blocks an unseen food with no catalog", async () => {
    const offline = router({ "/api/foods/search": { status: 503, body: { error: "no_catalog" } },
      "/api/foods/41": { status: 503, body: { error: "no_catalog" } } });
    const res = await searchFoods("banana", { fetchImpl: offline });
    expect([res, toRows(res).every((r) => r.offline), await getFoodDetail(41, { revisionId: 910, fetchImpl: offline })])
      .toEqual([expect.objectContaining({ kind: "offline", reason: "no_catalog" }), true, { kind: "blocked" }]);
  });
});
