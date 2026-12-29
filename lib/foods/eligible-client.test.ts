import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { loadStore, saveStore } from "@/lib/store";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { eligibleLocalFoodIds, eligibleLocalMarks, loadEligibleLocalFoodIds } from "./eligible-client";
import { writeStoredPrefRefs } from "./pref-ref-store";
import { canHideFood, hideFood, unhideFood } from "./hide-client";
import { ruleMarkFromWire } from "./rule-mark-wire";
import { makeFood } from "@/tests/helpers/coloc/lib/foods/_harness";

const ref = (userRefId: string, catalogRefId?: string) =>
  ({ userRefId, catalogRefId, syncedAt: "2026-09-27", status: "eats" as const, note: null });
const refsFor = (ids: string[], cat?: string) =>
  Object.fromEntries(ids.map((id) => [id, ref(`u-${id}`, id === cat ? `c-${id}` : undefined)]));
const none = { eligibleRefIds: [] as string[], eligibleFoodIds: [] as string[], eligibleCatalogFoodIds: [] as number[] };
describe("eligible-client", () => {
  const m = (refId: string, verdict: "blocked" | "unknown", reason: string) => ({ refId, verdict, reason });
  afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });
  it("maps excluded refs onto local foods; blocked wins over unknown", () => {
    const foods = { pb: makeFood("pb"), oat: makeFood("oat"), safe: makeFood("safe"), gone: makeFood("gone", { status: "avoid" }) };
    const marks = eligibleLocalMarks(foods, refsFor(Object.keys(foods), "pb"), [
      m("c-pb", "unknown", "cannot be checked for peanut."), m("u-pb", "blocked", "has peanut, which your rules exclude."),
      m("u-oat", "unknown", "cannot be checked for gluten."), m("u-gone", "blocked", "is on your Avoid list.")], new Set(["safe"]));
    expect(Object.fromEntries(marks)).toEqual({ pb: { verdict: "blocked", reason: "has peanut, which your rules exclude." },
      oat: { verdict: "unknown", reason: "cannot be checked for gluten." } }); });
  it("allows only account-verified IDs and every mapped ref", () => {
    const foods = { safe: makeFood("safe"), mixed: makeFood("mixed"), unseen: makeFood("unseen"),
      avoided: makeFood("avoided", { status: "avoid" }) };
    expect([...eligibleLocalFoodIds(foods, refsFor(Object.keys(foods), "mixed"),
      { ...none, eligibleRefIds: ["u-safe", "u-mixed", "u-avoided"] })]).toEqual(["safe"]); });
  it.each([
    ["unsynced starter named like eligible", makeFood("starter:tofu-firm", { name: "Tofu" }), {}, none, []],
    ["starter after account-owned ref verified", makeFood("starter:tofu-firm"),
      { "starter:tofu-firm": ref("own-ref") }, { ...none, eligibleRefIds: ["own-ref"] }, ["starter:tofu-firm"]],
    ["catalog-linked row without refs", makeFood("food-own", { catalogFoodId: 42 }), {},
      { ...none, eligibleFoodIds: ["food-own"], eligibleCatalogFoodIds: [42] }, []],
  ])("%s", (_l, f, refs, allowed, exp) => expect([...eligibleLocalFoodIds({ [f.id]: f }, refs, allowed)]).toEqual(exp));
  it("says which record of a food its mark is about, also when the food has two", async () => {
    const acct = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), foods = { pb: makeFood("pb"), oat: makeFood("oat"), safe: makeFood("safe") };
    writeStoredPrefRefs(acct.userId, refsFor(Object.keys(foods), "pb"));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...none, eligibleRefIds: ["u-pb", "u-safe"], preferenceFlags: [], meals: null,
      excluded: [m("c-pb", "unknown", "cannot be checked for peanut."), m("u-oat", "blocked", "has gluten, which your rules exclude.")] })));
    const set = await loadEligibleLocalFoodIds(acct, foods);
    expect([[...set], Object.fromEntries(set.markedRefs)]).toEqual([["safe"], { pb: "c-pb", oat: "u-oat" }]);
  });
  it("gives pending historical rule review an actionable message", async () => {
    const acct = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(
      { error: "rule_review_required", message: "Review your existing food rules." }, { status: 409 })));
    await expect(loadEligibleLocalFoodIds(acct, {}))
      .rejects.toThrow("Review your existing food rules in Foods › Avoids before swapping meals.");
  });
});
describe("ruleMarkFromWire and hide-client", () => {
  const ID = "22222222-2222-4222-8222-222222222222";
  const rice = makeFood(ID, { name: "Rice", role: "carb", unit: "g", perUnit: { protein: 0, carbs: 1, fat: 0 },
    status: "neutral", note: "hurt on 9/12", updatedAt: "2026-10-01T00:00:00.000Z" });
  const blocked = { verdict: "blocked", reason: "Peanut sauce has peanut, which your rules exclude." };
  const unknown = { verdict: "unknown", reason: "Checking against your updated food rules." };
  const bad = [null, undefined, "blocked", {}, { verdict: "allowed", reason: "x" },
    { verdict: "blocked" }, { verdict: "unknown", reason: "  " }, { verdict: "blocked", reason: 3 }];
  beforeEach(async () => { await resetTestAccount(); globalThis.indexedDB = new IDBFactory();
    saveStore({ ...loadStore(), foods: { [ID]: rice } }); });
  it.each([
    ["keeps blocked/unknown verdicts, strips extras", [blocked, { ...unknown, extra: 1 }], [blocked, unknown]],
    ["reads null, absent and malformed marks as null", bad, bad.map(() => null)],
  ])("%s", (_l, input, exp) => expect(input.map(ruleMarkFromWire)).toEqual(exp));
  it("does nothing for a food with no synced row", async () => expect(
    [await canHideFood(rice), await hideFood(rice), Boolean(loadStore().foods[ID])]).toEqual([false, false, true]));
  it("queues delete/restore and updates store on hide then unhide", async () => {
    const h = accountHandle(); await putRow(h, "user_foods", ID, { id: ID, name: "Rice", rev: 3, deleted_at: null });
    expect([await canHideFood(rice), await hideFood(rice), loadStore().foods[ID]]).toEqual([true, true, undefined]);
    const hidden = await getRow(h, "user_foods", ID);
    expect([hidden?.rev, Boolean(hidden?.deleted_at), await unhideFood(rice)]).toEqual([4, true, true]);
    expect(loadStore().foods[ID]).toMatchObject({ name: "Rice", note: "hurt on 9/12", status: "neutral" });
    expect((await allOps(h)).map((o) => [o.entity, o.kind, o.base_rev]))
      .toEqual([["user_foods", "delete", 3], ["user_foods", "restore", 4]]);
  });
});
