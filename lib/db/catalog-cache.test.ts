import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { evictOlderThan, getByGtin, getRevision, putRevision, type CachedRevision } from "./catalog-cache";
import { accountHandle } from "@/lib/device/account";
import { CATALOG_STORE, openAccountDb } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";

const NOW = Date.parse("2026-09-20T00:00:00.000Z");
const OLD = "2026-08-01T00:00:00.000Z";
const put = (id: number, cached_at: string, extra: Partial<CachedRevision> = {}) => putRevision({
  revision_id: id, catalog_food_id: id * 10, description: "Chicken breast, roasted", brand: null,
  source: "fdc_sr_legacy", version_label: "2026-04",
  per_100g: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6, fiber_total: null },
  portions: [{ id: 1, description: "3 oz", gramWeight: 85, isDefault: true }], cached_at, ...extra,
});
beforeEach(async () => { await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); });
describe("catalog revision cache", () => {
  it("round-trips a revision keyed by revision_id", async () => {
    await put(7, "2026-09-11T10:00:00.000Z");
    expect(await getRevision(7)).toMatchObject({
      description: "Chicken breast, roasted", per_100g: { fiber_total: null }, portions: [{ gramWeight: 85 }],
    });
  });
  it("returns undefined for unseen revision", async () => expect(await getRevision(404)).toBeUndefined());
  it("overwrites an existing revision", async () => {
    await put(7, "2026-09-11T10:00:00.000Z");
    await put(7, "2026-09-12T10:00:00.000Z", { description: "Chicken breast, grilled" });
    expect(await getRevision(7)).toMatchObject({ description: "Chicken breast, grilled" });
  });
  it("returns newest revision for a GTIN with multiple rows", async () => {
    await put(500, "2026-07-01T00:00:00.000Z", { gtin14: "0123456789012" });
    await put(640, "2026-09-10T00:00:00.000Z", { gtin14: "0123456789012", description: "Corrected" });
    expect(await getByGtin("0123456789012")).toMatchObject({ revision_id: 640, description: "Corrected" });
  });
  it("saves a code as 14 digits, and finds one that was saved shorter before", async () => {
    await put(7, "2026-09-11T10:00:00.000Z", { gtin14: "036000291452" });
    expect((await getRevision(7))?.gtin14).toBe("00036000291452");
    await (await openAccountDb(accountHandle())).put(CATALOG_STORE, { ...(await getRevision(7))!, revision_id: 8, gtin14: "0036000291452" });
    for (const code of ["036000291452", "0036000291452", "00036000291452"]) expect((await getByGtin(code))?.revision_id).toBe(8);
    expect(await getByGtin("036000291453")).toBeUndefined(); // the check digit is wrong
  });
  it("evicts only barcode rows older than cut-off", async () => {
    await put(1, OLD, { gtin14: "00000000000001" });
    await put(2, "2026-09-18T00:00:00.000Z", { gtin14: "00000000000002" });
    expect([await evictOlderThan(30, NOW), await getRevision(1)]).toEqual([1, undefined]);
    expect(await getRevision(2)).toBeDefined();
  });
  it("never evicts rows cached from search (no gtin14)", async () => {
    await put(3, OLD);
    expect(await evictOlderThan(30, NOW)).toBe(0);
    expect(await getRevision(3)).toBeDefined();
  });
});
