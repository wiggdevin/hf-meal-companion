import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_HEADER, bindAccount, unbindAccount } from "@/lib/device/account";
import { markAllergenChecked } from "@/lib/foods/allergen-check-client";
import { markFoodLabelChecked } from "@/lib/foods/label-check-client";
import { FOOD_PREF_REFS_KEY } from "@/lib/foods/prefs-client";
import { expectCommitTimeout, failingFetch, installMemoryStorage, jsonFetch, sentRequest, USER_ID } from "./_client_helpers";

const BOUND = { allergenKeys: ["sesame"], expectedRevisions: { [USER_ID]: 410 } };
const LBOUND = { allergenKeys: ["gluten"], expectedRevisions: { "ref-catalog-1": 410 } };
const seed = (id: string, refs: { userRefId?: string; catalogRefId?: string }) =>
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [USER_ID]: { [id]: refs } }));
afterEach(() => { unbindAccount(); });

describe("markAllergenChecked and markFoodLabelChecked", () => {
  beforeEach(() => { installMemoryStorage(); bindAccount(USER_ID); });

  it("posts bound account header, allergen keys, and expected revision for barcode and label checks", async () => {
    bindAccount("user-a");
    const f = jsonFetch(200, { foodKeys: ["k1"], allergens: ["sesame"] });
    expect(await markAllergenChecked([USER_ID], true, { fetchImpl: f, ...BOUND })).toBe(true);
    expect([sentRequest(f).url, sentRequest(f).headers.get(ACCOUNT_HEADER), sentRequest(f).body])
      .toEqual(["/api/foods/allergen-check", "user-a", { foodRefIds: [USER_ID], checked: true, ...BOUND }]);
    const f2 = jsonFetch(200, { foodKeys: ["catalog_revision:410"], allergens: ["gluten"] });
    await markAllergenChecked([USER_ID], true, { fetchImpl: f2, allergenKeys: ["gluten"], expectedRevisions: { [USER_ID]: 410 } });
    expect(sentRequest(f2).body.allergenKeys).toEqual(["gluten"]);

    bindAccount(USER_ID); seed("white-rice", { userRefId: "ref-user-1", catalogRefId: "ref-catalog-1" });
    const lf = jsonFetch(200, { foodKeys: ["k1"], allergens: ["dairy", "sesame"] });
    expect(await markFoodLabelChecked("white-rice", true, { fetchImpl: lf, ...LBOUND })).toEqual(["dairy", "sesame"]);
    const lr = sentRequest(lf);
    expect([lr.url, lr.init.method, lr.headers.get(ACCOUNT_HEADER), lr.body])
      .toEqual(["/api/foods/allergen-check", "POST", USER_ID, { foodRefIds: ["ref-catalog-1"], checked: true, ...LBOUND }]);
  });

  it.each([
    ["prefers catalog ref", "white-rice", { userRefId: "ref-user-1", catalogRefId: "ref-catalog-1" }, ["ref-catalog-1"], LBOUND],
    ["falls back to user ref", "my-custom-soup", { userRefId: "ref-user-2" }, ["ref-user-2"], LBOUND],
    ["sends exact allergenKeys", "white-rice", { catalogRefId: "ref-catalog-1" }, ["ref-catalog-1"],
      { allergenKeys: ["gluten", "dairy"], expectedRevisions: { "ref-catalog-1": 410 } }],
    ["uses explicit foodRefId", "white-rice", { catalogRefId: "ref-catalog-NEW" }, ["ref-catalog-BOUND"],
      { allergenKeys: ["gluten"], foodRefId: "ref-catalog-BOUND", expectedRevisions: { "ref-catalog-BOUND": 5 } }],
  ])("label check %s", async (_l, foodId, cached, ids, opts) => {
    seed(foodId, cached); const f = jsonFetch(200, { foodKeys: ["k1"], allergens: ["gluten"] });
    await markFoodLabelChecked(foodId, true, { fetchImpl: f, ...opts });
    expect(sentRequest(f).body).toEqual({ foodRefIds: ids, checked: true, allergenKeys: opts.allergenKeys,
      expectedRevisions: opts.expectedRevisions });
  });

  it("returns false/null on errors, refuses unbound/missing/null refs without sending, and honors deadline", async () => {
    for (const mk of [() => jsonFetch(200, { foodKeys: [], allergens: ["sesame"] }),
      () => jsonFetch(429, { error: "x" }), () => jsonFetch(422, { error: "revision_required" }),
      () => failingFetch(new TypeError("offline"))]) {
      expect(await markAllergenChecked([USER_ID], true, { fetchImpl: mk(), ...BOUND })).toBe(false);
    }
    seed("white-rice", { userRefId: "ref-user-1", catalogRefId: "ref-catalog-1" });
    for (const mk of [() => jsonFetch(200, { foodKeys: [], stale: ["ref-catalog-1"], allergens: ["gluten"] }),
      () => jsonFetch(422, { error: "revision_required" }), () => jsonFetch(200, { foodKeys: [], allergens: ["gluten"] }),
      () => jsonFetch(429, { error: "x" }), () => failingFetch(new TypeError("offline"))]) {
      expect(await markFoodLabelChecked("white-rice", true, { fetchImpl: mk(), ...LBOUND })).toBeNull();
    }
    const f = jsonFetch(200, { foodKeys: ["k1"], allergens: [] }); unbindAccount();
    expect(await markAllergenChecked([USER_ID], true, { fetchImpl: f, ...BOUND })).toBe(false);
    expect(await markFoodLabelChecked("white-rice", true, { fetchImpl: f, ...LBOUND })).toBeNull();
    bindAccount(USER_ID);
    expect(await markFoodLabelChecked("unknown-food", true, { fetchImpl: f, ...LBOUND })).toBeNull();
    expect(await markFoodLabelChecked("white-rice", true, { fetchImpl: f, ...LBOUND, foodRefId: null })).toBeNull();
    expect(f).not.toHaveBeenCalled();
    await expectCommitTimeout((fetchImpl) => markAllergenChecked([USER_ID], true, { fetchImpl, ...BOUND }), false);
    await expectCommitTimeout((fetchImpl) => markFoodLabelChecked("white-rice", true, { fetchImpl, ...LBOUND }), null);
  });
});
