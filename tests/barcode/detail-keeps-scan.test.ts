// @vitest-environment jsdom
/** Opening a food's details must not write over what its barcode scan saved. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { offlineMatch, toCachedRevision } from "@/lib/barcode/client";
import { rememberScan, resolveOffline } from "@/lib/barcode/scan-cache";
import { cacheDetail, getFoodDetail } from "@/lib/catalog-client";
import { getRevision, putRevision } from "@/lib/db/catalog-cache";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import type { FoodDetail } from "@/lib/server/catalog";
import { BASE_MATCH, GTIN, jsonRes } from "./_helpers";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const detail = (policy?: unknown) => ({
  catalogFoodId: 12, revisionId: 34, description: "Apple & blueberry pouch", brand: "Ella's Kitchen", source: "off",
  catalogVersion: "off-1", per100g: {}, portions: [], kcalPer100g: 60, simplePer100g: null, servingPortions: [],
  defaultPortion: null, ...(policy ? { policy } : {}),
});
const scan = (policy = BASE_MATCH.policy) => rememberScan(GTIN, toCachedRevision({ ...BASE_MATCH, policy }, GTIN));
const open = (policy?: unknown) => getFoodDetail(12, { revisionId: 34,
  fetchImpl: vi.fn(async () => jsonRes(detail(policy))) as unknown as typeof fetch });
const offline = async () => { const row = await resolveOffline(GTIN); return row ? offlineMatch(row) : null; };

beforeEach(async () => {
  await closeAllAccountDbs();
  unbindAccount();
  globalThis.indexedDB = new IDBFactory();
  bindAccount(A);
});

describe("reading details over a saved scan", () => {
  it.each([["no verdict", undefined], ["an allowed verdict", { verdict: "allowed" }]])(
    "keeps a block, the barcode and the food reference when the details carry %s", async (_, policy) => {
      await scan();
      await open(policy);
      expect(await offline()).toMatchObject({ foodRefId: BASE_MATCH.foodRefId, allergenTags: ["apple"], policy: BASE_MATCH.policy });
    });

  it("takes a stricter verdict from the details", async () => {
    await scan({ verdict: "allowed" });
    await open({ verdict: "blocked", reason: "avoid_list" });
    expect((await offline())?.policy).toEqual({ verdict: "blocked", reason: "avoid_list" });
  });

  it("does not turn an outdated verdict back into allowed", async () => {
    await scan({ verdict: "allowed" });
    noteFoodRulesChanged();
    await open({ verdict: "allowed" });
    expect((await offline())?.policy).toEqual({ verdict: "unverified" });
  });

  it("does not write over a block saved while the details are being stored", async () => {
    const stored = cacheDetail(detail({ verdict: "allowed" }) as unknown as FoodDetail);
    const scanned = putRevision(toCachedRevision(BASE_MATCH, GTIN));
    await Promise.all([stored, scanned]);
    expect((await offline())?.policy).toEqual(BASE_MATCH.policy);
  });

  it("keeps the source line saved with the scan", async () => {
    await scan();
    await open({ verdict: "allowed" });
    expect((await offline())?.attribution).toBe(BASE_MATCH.attribution);
  });

  it("keeps the details just opened for an old scan when another product is scanned", async () => {
    const old = Date.now() - 31 * 86_400_000;
    await putRevision({ ...toCachedRevision(BASE_MATCH, GTIN, old), gtin14: GTIN });
    await open({ verdict: "allowed" });
    await rememberScan("00000000000017", toCachedRevision({ ...BASE_MATCH, revisionId: 99 }, "00000000000017"));
    expect(await getRevision(34)).toBeDefined();
    expect(await offline()).toBeNull();
  });

  it("gives a later scan of a rolled-back revision over an older one whose details were read", async () => {
    await putRevision(toCachedRevision(BASE_MATCH, GTIN, Date.now() - 60_000));
    await open({ verdict: "allowed" });
    await putRevision(toCachedRevision({ ...BASE_MATCH, revisionId: 33 }, GTIN));
    expect((await resolveOffline(GTIN))?.revision_id).toBe(33);
  });

  it("never clears out details that were read, however long ago", async () => {
    await putRevision(toCachedRevision(BASE_MATCH, GTIN, Date.now() - 31 * 86_400_000));
    await cacheDetail(detail() as unknown as FoodDetail, Date.now() - 31 * 86_400_000);
    await rememberScan("00000000000017", toCachedRevision({ ...BASE_MATCH, revisionId: 99 }, "00000000000017"));
    expect(await getRevision(34)).toBeDefined();
  });

  it("keeps one account's scan out of the other account after a switch", async () => {
    await scan();
    unbindAccount(); bindAccount(B);
    await open({ verdict: "allowed" });
    expect(await offline()).toBeNull();
    expect((await getRevision(34))?.food_ref_id).toBeUndefined();
    unbindAccount(); bindAccount(A);
    await open();
    expect((await offline())?.policy).toEqual(BASE_MATCH.policy);
  });
});
