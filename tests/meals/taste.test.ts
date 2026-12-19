import { describe, expect, it } from "vitest";
import { M_DAILY_CAP, mixedDishItems, tasteProfile, tasteWindowStart, type EatenItem } from "@/lib/meals/taste";
import { familyIdentity, identityOf, universeById, universeByName, universeBySrCode } from "@/lib/meals/taste-identity";
const TODAY = "2026-10-06", banana = universeById("banana")!, dal = familyIdentity("Mom's dal")!;
const at = (localDate: string, slot: string, identity = banana, extra: Partial<EatenItem> = {}): EatenItem =>
  ({ localDate, slot, source: "log", identity, grams: 100, ...extra });
const run = (keys: string[], items: EatenItem[], choices: Parameters<typeof tasteProfile>[0]["choices"] = []) =>
  tasteProfile({ today: TODAY, admitted: new Set(keys), choices, items });
describe("taste identities and pure profile (D5)", () => {
  it("maps identities, collapses episodes, caps M, gates admission/mass, keeps window/half-life/mixed-dish/order", () => {
    const collapsed = run(["u:banana"], [at(TODAY, "meal-1", banana, { source: "recipe" }),
      at(TODAY, "meal-1"), at(TODAY, "meal-1", banana, { source: "tick" })]);
    const capped = run(["u:banana"], ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"].map((s) => at(TODAY, s)));
    const items = [at(TODAY, "meal-1", dal), at(TODAY, "meal-2")];
    const choices = [{ localDate: TODAY, kind: "shopping_manual" as const, identity: banana }];
    const held = run([dal.key], items, choices), start = tasteWindowStart(TODAY);
    const win = run(["u:banana"], [at("2026-08-22", "meal-1"), at(start, "meal-1"),
      at("2026-04-09", "meal-1"), at("2026-10-07", "meal-1")]);
    const dish = { localDate: TODAY, slot: "meal-3", identity: familyIdentity("Lasagna with meat")!, grams: 300 };
    const expanded = mixedDishItems(dish, [{ identity: banana, gramsPerGram: 0.2 }]);
    const order = [at(TODAY, "meal-1"), at("2026-10-01", "meal-2", dal), at(TODAY, "meal-1", dal, { source: "tick" })];
    expect([universeById("banana"), universeBySrCode(173944)?.key, universeByName("  bananas,   RAW ")?.key,
      identityOf({ name: "Bananas, ripe" }), identityOf({ name: "   " }), collapsed.episodes, collapsed.identities[0],
      capped.episodes, capped.m, run(["u:banana", dal.key], items, choices).identities.find((r) => r.key === dal.key)?.h,
      held.identities.map((r) => r.key), held.episodes,
      run(["u:banana", "u:lemon", dal.key], [at(TODAY, "meal-1", banana, { grams: 9.9 }),
        at(TODAY, "meal-2", universeById("lemon")!), at(TODAY, "meal-3", dal, { grams: null })]).identities.map((r) => r.key),
      start, win.identities[0].days180, win.identities[0].h, mixedDishItems(dish, undefined), expanded,
      run(["u:banana"], expanded).identities[0], run(["u:banana", dal.key], [...order].reverse())]).toEqual([
      { key: "u:banana", name: "Banana", match: "universe" }, "u:banana", "u:banana",
      { key: "f:bananas", name: "Bananas, ripe", match: "family" }, null, 1,
      expect.objectContaining({ key: "u:banana", h: 1, days180: 1, episodes: 1, provenance: expect.objectContaining({
        collapsed: 2, sources: { log: 1, recipe: 1, tick: 1, mixed_dish: 0 } }) }),
      M_DAILY_CAP, M_DAILY_CAP, 0.5, [dal.key], 1, [dal.key], "2026-04-10", 2,
      Math.round((0.5 + 0.5 ** (179 / 45)) * 10_000) / 10_000, [{ ...dish, source: "mixed_dish" }],
      [{ ...dish, identity: banana, grams: 60, estimated: true, source: "mixed_dish" }],
      expect.objectContaining({ h: 0.5, provenance: expect.objectContaining({ estimated: true }) }), run(["u:banana", dal.key], order)]);
  });
});
