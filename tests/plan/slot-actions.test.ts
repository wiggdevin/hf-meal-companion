import { describe, expect, it } from "vitest";
import { clearMeal as skipClear, isSkipped, restoreMeal } from "@/lib/plan/skip-override";
import { previewSkip } from "@/lib/plan/skip-preview";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings } from "@/lib/store";
import { addedMealTime, clearMeal, nextMealSlot, removeMeal, restoreAddedMeal } from "@/lib/today/meal-actions";
import type { FoodComponent, Macros, Store, StoredDay } from "@/lib/types";
import { makeComp, makePlanStore, restSlots, savedOverride, WHOLE_MILK, ZERO_MACROS } from "./_store";

const SKIP_DATE = "2026-10-03", ACT_DATE = "2026-09-27", MON = "2026-09-07";
const DAY: Macros = { kcal: 2400, protein: 180, carbs: 240, fat: 80 };
const rice: FoodComponent = { name: "Rice", qty: 100, unit: "g", role: "carb",
  macros: { kcal: 130, protein: 2, carbs: 28, fat: 0 } };
const actStore = (): Store => ({ version: 1, firstOpenedAt: ACT_DATE,
  settings: { ...defaultSettings(), mealsPerDay: 3 }, days: {}, foods: {} });
const monStore = (day?: Partial<StoredDay>): Store => ({ version: 1, firstOpenedAt: "2026-08-01T12:00:00.000Z",
  settings: defaultSettings(), days: day ? { [MON]: { date: MON, ...day } } : {}, foods: {} });
const monSlot = (store: Store, slot: string) => resolveDay(store, MON).slots.find((s) => s.slot === slot);
const actSlot = (store: Store, slot: string) => resolveDay(store, ACT_DATE).slots.find((s) => s.slot === slot);
const saved = (kcal: number) => savedOverride([makeComp("food", kcal, { unit: "g",
  macros: { kcal, protein: 30, carbs: 50, fat: 10 } })], "Saved");

describe("skip preview, per-date meal actions and edited slot resolution", () => {
  it("computes skip previews, refuses invalid skips, restores overrides and classifies skipped state", () => {
    const store = makePlanStore(DAY), slots = restSlots(store, SKIP_DATE), n = slots.length;
    const open = previewSkip(store, SKIP_DATE, slots.at(-1)!);
    if (!open.ok) throw new Error(open.reason);
    expect([open.freedKcal, open.absorbedBy.length]).toEqual([Math.round(DAY.kcal / n), n - 1]);
    expect(open.rows.find((r) => r.slot === slots.at(-1))).toMatchObject({ state: "skipped", kcalAfter: 0 });
    expect(open.rows.find((r) => r.slot === slots[0]))
      .toMatchObject({ kcalBefore: Math.round(DAY.kcal / n), kcalAfter: Math.round(DAY.kcal / (n - 1)) });
    const [first, second, ...rest] = slots;
    store.days[SKIP_DATE] = { date: SKIP_DATE, itemOverrides: { [first]: saved(600), [second]: saved(900) } };
    const fromSaved = previewSkip(store, SKIP_DATE, second);
    if (!fromSaved.ok) throw new Error(fromSaved.reason);
    expect(fromSaved.freedKcal).toBe(900);
    expect(fromSaved.rows.find((r) => r.slot === first)).toMatchObject({ state: "planned", kcalBefore: 600, kcalAfter: 600 });
    expect(fromSaved.rows.find((r) => r.slot === rest[0])).toMatchObject({
      kcalBefore: Math.round((DAY.kcal - 1500) / rest.length), kcalAfter: Math.round((DAY.kcal - 600) / rest.length) });
    store.days[SKIP_DATE] = { date: SKIP_DATE, itemOverrides: Object.fromEntries(slots.map((id) => [id, saved(400)])) };
    const none = previewSkip(store, SKIP_DATE, slots[0]);
    expect(none.ok && none.absorbedBy).toEqual([]);
    store.days[SKIP_DATE] = { date: SKIP_DATE, eaten: { [slots[0]]: `${SKIP_DATE}T08:00:00Z` },
      itemOverrides: { [slots[1]]: skipClear(undefined, null) } };
    for (const s of [slots[0], slots[1], "meal-6" as const]) expect(previewSkip(store, SKIP_DATE, s)).toMatchObject({ ok: false });
    store.settings = { ...store.settings, activeTargetProfile: undefined } as Store["settings"];
    expect(previewSkip(store, SKIP_DATE, slots[2])).toMatchObject({ ok: false });
    expect([restoreMeal(skipClear(undefined, "m1")),
      restoreMeal(skipClear({ baseMealId: "m1", components: [], time: "19:30" }, "m1")),
      restoreMeal(skipClear({ baseMealId: null, components: [], added: true, followPlan: true, time: "21:00" }, null)),
      restoreMeal(removeMeal(saved(500), null))]).toEqual([null,
      { baseMealId: "m1", components: [], followPlan: true, time: "19:30" },
      { baseMealId: null, components: [], followPlan: true, time: "21:00", added: true }, saved(500)]);
    expect([isSkipped(skipClear(undefined, null)), isSkipped(removeMeal(undefined, null)),
      isSkipped(saved(300)), isSkipped(undefined)]).toEqual([true, true, false, false]);
  });

  it("clears, removes per date, keeps eaten snapshots under stale removal and adds/reopens extras", () => {
    const before = { baseMealId: "mine", components: [rice], title: "My rice", time: "13:15" };
    const cleared = clearMeal(before, "mine"), s = actStore();
    expect(cleared).toEqual({ baseMealId: "mine", components: [], time: "13:15", cleared: true });
    s.days[ACT_DATE] = { date: ACT_DATE, itemOverrides: { "meal-2": cleared } };
    expect(actSlot(s, "meal-2")).toMatchObject({ meal: null, components: [], time: "13:15" });
    expect(before).toMatchObject({ title: "My rice", components: [rice] });
    const removed = removeMeal({ baseMealId: "mine", components: [rice], title: "My rice" }, "mine");
    s.days[ACT_DATE] = { date: ACT_DATE, itemOverrides: { "meal-1": removed } };
    expect([Boolean(actSlot(s, "meal-1")), resolveDay(s, "2026-09-28").slots.some((x) => x.slot === "meal-1")])
      .toEqual([false, true]);
    s.days[ACT_DATE] = { date: ACT_DATE,
      eaten: { "meal-1": `${ACT_DATE}T12:00:00Z`, "meal-4": `${ACT_DATE}T15:00:00Z`, coffee: `${ACT_DATE}T08:00:00Z` },
      itemOverrides: { "meal-1": removed, "meal-4": removeMeal({ ...removed, added: true, time: "15:00" }, "mine"),
        coffee: removed } };
    const resolved = resolveDay(s, ACT_DATE);
    for (const id of ["meal-1", "meal-4", "coffee"]) {
      expect(resolved.slots.find((x) => x.slot === id)).toMatchObject({ eaten: true, macros: rice.macros });
    }
    expect([resolved.consumed.kcal, s.days[ACT_DATE].itemOverrides?.["meal-1"]?.components]).toEqual([390, [rice]]);
    const add = actStore();
    expect([nextMealSlot(add, ACT_DATE, "rest"), addedMealTime(resolveDay(add, ACT_DATE).slots)]).toEqual(["meal-4", "21:00"]);
    add.days[ACT_DATE] = { date: ACT_DATE, itemOverrides: {
      "meal-4": { baseMealId: null, components: [], added: true, time: "21:00" },
      "meal-5": { baseMealId: "mine", components: [rice], title: "Mine", added: true, removed: true, time: "21:20" } } };
    const reopened = restoreAddedMeal(add.days[ACT_DATE].itemOverrides?.["meal-5"], "21:30");
    expect([nextMealSlot(add, ACT_DATE, "rest"), addedMealTime(resolveDay(add, ACT_DATE).slots), reopened])
      .toEqual(["meal-5", "21:30", expect.objectContaining({ title: "Mine", components: [rice], added: true, time: "21:20" })]);
    add.days[ACT_DATE].itemOverrides!["meal-5"] = reopened;
    add.days[ACT_DATE].itemOverrides!["meal-6"] = { baseMealId: null, components: [], added: true };
    const fresh = actStore(), freshOv = restoreAddedMeal(undefined, "21:00"), clearedAdded = clearMeal(freshOv, null);
    fresh.days[ACT_DATE] = { date: ACT_DATE, itemOverrides: { "meal-4": clearedAdded } };
    expect([nextMealSlot(add, ACT_DATE, "rest"), freshOv, clearedAdded, actSlot(fresh, "meal-4")?.meal]).toEqual([
      null, { baseMealId: null, components: [], added: true, followPlan: true, time: "21:00" },
      expect.objectContaining({ added: true, cleared: true, components: [] }), null]);
  });

  it("applies override title/components/macros without resizing sibling slots or day targets", () => {
    expect(monSlot(monStore(), "coffee")).toBeUndefined();
    expect(monSlot(monStore({ itemOverrides: { coffee: { baseMealId: null, components: [WHOLE_MILK] } } }), "coffee")?.components)
      .toEqual([WHOLE_MILK]);
    const edited = monStore({ itemOverrides: { coffee: {
      baseMealId: "coffee-latte", components: [WHOLE_MILK], title: "Vanilla latte" } } });
    expect(monSlot(edited, "coffee")).toMatchObject({ meal: { name: "Vanilla latte" }, macros: WHOLE_MILK.macros });
    const before = resolveDay(monStore(), MON), after = resolveDay(edited, MON);
    expect(after.targets).toEqual(before.targets);
    for (const slot of before.slots) {
      if (slot.slot === "coffee") continue;
      expect(after.slots.find((x) => x.slot === slot.slot)).toMatchObject({ components: slot.components, macros: slot.macros });
    }
    expect(monSlot(monStore({ itemOverrides: { coffee: { baseMealId: "coffee-latte", components: [] } } }), "coffee"))
      .toMatchObject({ components: [], macros: ZERO_MACROS });
    expect(monSlot(monStore({ itemOverrides: { "meal-4": { baseMealId: null, components: [], added: true, cleared: true } } }),
      "meal-4")).toMatchObject({ meal: null, components: [] });
  });
});
