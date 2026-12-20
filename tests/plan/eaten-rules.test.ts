import { describe, expect, it, vi } from "vitest";
import { SLOT_LABELS } from "@/lib/meals";
import { EATEN_ESTIMATE_NAME, EATEN_LOGGED_NAME, undescribedEatenSlots } from "@/lib/plan/eaten-estimate";
import { previewSkip } from "@/lib/plan/skip-preview";
import { authoritativeSlotTarget } from "@/lib/recipes/slot-target";
import { frozenEatenShare, resolveDay, scaledSlotTarget } from "@/lib/resolve";
import { countLogOnce } from "@/lib/today/count-log-once";
import { clearMeal } from "@/lib/today/meal-actions";
import type { ConsumedRecipeSnapshot, FoodComponent, Macros, SlotId, SlotOverride, Store } from "@/lib/types";
import { makeComp, makeLog, makePlanStore, mulberry32, restSlots, savedOverride, slotCard, slotKcal } from "./_store";

const DATE = "2026-10-04", DAY: Macros = { kcal: 1800, protein: 135, carbs: 180, fat: 60 };
const acct = (meals = 3) => makePlanStore(DAY, { meals });
const kcalAt = (s: Store, slot: SlotId) => slotKcal(s, DATE, slot);
const cardAt = (s: Store, slot: SlotId) => slotCard(s, DATE, slot);
const cKcal = (s: Store) => resolveDay(s, DATE).consumed.kcal;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function randomDay(seed: number) {
  const next = mulberry32(seed), store = acct(2 + Math.floor(next() * 5)), slots = restSlots(store, DATE);
  const itemOverrides: Partial<Record<SlotId, SlotOverride>> = {}, eaten: Partial<Record<SlotId, string>> = {};
  for (const slot of slots) {
    const roll = next();
    if (roll < 0.25) itemOverrides[slot] = savedOverride([makeComp("Saved", 100 + next() * 500)]);
    else if (roll < 0.35) itemOverrides[slot] = clearMeal(undefined, null);
    if (next() < 0.4) eaten[slot] = `${DATE}T12:00:00Z`;
  }
  const extras = Array.from({ length: Math.floor(next() * 4) }, (_, i) => makeLog(`e${i}`, DATE, 50 + next() * 400,
    next() < 0.6 ? slots[Math.floor(next() * slots.length)] : next() < 0.5 ? "snack" : undefined));
  store.days[DATE] = { date: DATE, itemOverrides, eaten, extras };
  return { store, slots };
}

describe("undescribed eaten slots and shell rules", () => {
  it("counts logs once, matches Plan shell, freezes unlogged eaten slots and excludes them from skips", () => {
    const store = acct();
    expect(restSlots(store, DATE)).toEqual(["meal-1", "meal-2", "meal-3"]);
    store.days[DATE] = { date: DATE, eaten: { "meal-2": `${DATE}T12:30:00Z` }, extras: [makeLog("lunch", DATE, 700, "meal-2")] };
    expect(cardAt(store, "meal-2")).toMatchObject({ eaten: true, macros: { kcal: 0 }, meal: { name: EATEN_LOGGED_NAME } });
    expect([kcalAt(store, "meal-1"), kcalAt(store, "meal-3")]).toEqual([expect.closeTo(550, 5), expect.closeTo(550, 5)]);
    expect([scaledSlotTarget(store, DATE, "rest", "meal-2"), frozenEatenShare(store, DATE, "rest", "meal-2")])
      .toEqual([undefined, undefined]);
    const day = resolveDay(store, DATE), viaPanel = acct();
    viaPanel.days[DATE] = { date: DATE, eaten: { "meal-2": `${DATE}T12:30:00Z` },
      itemOverrides: { "meal-2": savedOverride([], EATEN_LOGGED_NAME) }, extras: [makeLog("lunch", DATE, 700, "meal-2")] };
    expect([day.consumed.kcal, day.consumed.kcal + kcalAt(store, "meal-1")! + kcalAt(store, "meal-3")!,
      day.consumed]).toEqual([700, expect.closeTo(DAY.kcal, 5), resolveDay(viaPanel, DATE).consumed]);
    for (const s of ["meal-1", "meal-3"] as const) expect(kcalAt(store, s)).toBeCloseTo(kcalAt(viaPanel, s)!, 9);
    const dinner = acct(); dinner.days[DATE] = { date: DATE, eaten: { "meal-3": `${DATE}T19:00:00Z` } };
    expect(cardAt(dinner, "meal-3").macros.kcal).toBeCloseTo(600, 5);
    const preview = previewSkip(dinner, DATE, "meal-1"); if (!preview.ok) throw new Error(preview.reason);
    const lunch = preview.rows.find((r) => r.slot === "meal-2")!;
    expect([preview.rows.find((r) => r.slot === "meal-3"), preview.absorbedBy, lunch.kcalAfter - lunch.kcalBefore])
      .toEqual([expect.objectContaining({ state: "eaten", kcalBefore: 600, kcalAfter: 600 }),
        [SLOT_LABELS["meal-2"]], preview.freedKcal]);
    dinner.days[DATE]!.itemOverrides = { "meal-2": clearMeal(undefined, null),
      "meal-1": savedOverride([makeComp("Big breakfast", 1100, { macros: { kcal: 1100, protein: 50, carbs: 120, fat: 45 } })]) };
    dinner.days[DATE]!.extras = [makeLog("snack", DATE, 300, "snack")];
    expect([cardAt(dinner, "meal-3").macros.kcal, frozenEatenShare(dinner, DATE, "rest", "meal-3")?.kcal])
      .toEqual([expect.closeTo(600, 5), expect.closeTo(600, 5)]);
  });

  it("keeps totals, shares and eaten anchors invariant across 400 random days", () => {
    let sumChecked = 0, lockChecked = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const { store, slots } = randomDay(seed), day = resolveDay(store, DATE), stored = store.days[DATE]!;
      const open = slots.map((s) => kcalAt(store, s)).filter((v): v is number => v !== undefined);
      const savedUneaten = sum(day.slots.filter((s) => !s.eaten && kcalAt(store, s.slot) === undefined).map((s) => s.macros.kcal));
      const logs = sum((stored.extras ?? []).map((e) => e.macros.kcal));
      const eatenCards = sum(day.slots.filter((s) => s.eaten).map((s) => s.macros.kcal));
      expect(day.consumed.kcal).toBe(Math.round(eatenCards + logs));
      const spent = eatenCards + logs + savedUneaten;
      if (open.length && spent < DAY.kcal) { expect(spent + sum(open)).toBeCloseTo(DAY.kcal, 6); sumChecked += 1; }
      const eaten = slots.filter((s) => stored.eaten?.[s]), other = slots.find((s) => !stored.eaten?.[s]);
      if (eaten.length && other) {
        const before = eaten.map((s) => cardAt(store, s).macros);
        stored.itemOverrides = { ...stored.itemOverrides, [other]: clearMeal(undefined, null) };
        stored.extras = [...(stored.extras ?? []), makeLog("late", DATE, 640, other)];
        expect(eaten.map((s) => cardAt(store, s).macros)).toEqual(before);
        lockChecked += 1;
      }
    }
    expect([sumChecked > 150, lockChecked > 150]).toEqual([true, true]);
  });
  it("handles followPlan food/shells, slot logs over snapshots, countLogOnce and server target parity", async () => {
    const timed = (components: FoodComponent[], extras?: ReturnType<typeof makeLog>[]) => {
      const s = acct();
      s.days[DATE] = { date: DATE, eaten: { "meal-3": `${DATE}T19:30:00Z` },
        itemOverrides: { "meal-3": { baseMealId: "plan-dinner", components, followPlan: true, time: "19:30" } },
        ...(extras ? { extras } : {}) };
      return s;
    };
    const filled = timed([makeComp("Salmon", 450), makeComp("Rice", 250)]), dinner = cardAt(filled, "meal-3");
    const empty = timed([]), logged = timed([makeComp("Salmon", 450), makeComp("Rice", 250)], [makeLog("plate", DATE, 800, "meal-3")]);
    expect([undescribedEatenSlots(filled.days[DATE], ["meal-3"]).size, dinner.meal?.name === EATEN_ESTIMATE_NAME,
      dinner.components.map((c) => c.name), dinner.macros.kcal, cKcal(filled),
      frozenEatenShare(filled, DATE, "rest", "meal-3"), kcalAt(filled, "meal-1"), kcalAt(filled, "meal-2"),
      undescribedEatenSlots(empty.days[DATE], ["meal-3"]), cardAt(empty, "meal-3").meal?.name,
      cardAt(empty, "meal-3").macros.kcal, kcalAt(empty, "meal-1"),
      cardAt(logged, "meal-3").components, cardAt(logged, "meal-3").macros.kcal, cKcal(logged),
      kcalAt(logged, "meal-1"), kcalAt(logged, "meal-2")])
      .toEqual([0, false, ["Salmon", "Rice"], 700, 700, undefined, expect.closeTo(550, 6), expect.closeTo(550, 6),
        new Set(["meal-3"]), EATEN_ESTIMATE_NAME, expect.closeTo(600, 6), expect.closeTo(600, 6),
        [], 0, 800, expect.closeTo(500, 6), expect.closeTo(500, 6)]);
    for (let n = 0; n < 60; n += 1) {
      const s = timed(Array.from({ length: n % 4 }, (_, i) => makeComp(`F${i}`, 80 + ((n * 37 + i * 53) % 400))));
      const d = cardAt(s, "meal-3");
      expect([cKcal(s), d.macros.kcal + kcalAt(s, "meal-1")! + kcalAt(s, "meal-2")!])
        .toEqual([Math.round(d.macros.kcal), expect.closeTo(DAY.kcal, 6)]);
    }
    for (let n = 0; n < 30; n += 1) {
      const s = timed(Array.from({ length: (n % 4) + 1 }, (_, i) => makeComp(`F${i}`, 80 + ((n * 41 + i * 59) % 400))),
        [makeLog("plate", DATE, 800, "meal-3")]);
      expect([cardAt(s, "meal-3").macros.kcal, cKcal(s), kcalAt(s, "meal-1")! + kcalAt(s, "meal-2")!])
        .toEqual([0, 800, expect.closeTo(DAY.kcal - 800, 6)]);
    }
    const snapshot: ConsumedRecipeSnapshot = { baseMealId: "recipe:bowl", title: "Burrito bowl", components: [makeComp("Bowl", 700)] };
    const shell: SlotOverride = { baseMealId: "recipe:bowl", title: EATEN_LOGGED_NAME, components: [] }, snap = acct();
    snap.days[DATE] = { date: DATE, eaten: { "meal-3": `${DATE}T19:00:00Z` },
      consumedSlots: { "meal-3": snapshot }, extras: [makeLog("plate", DATE, 800, "meal-3")] };
    const saveOverride = vi.fn(async (o: SlotOverride) => { snap.days[DATE]!.itemOverrides = { "meal-3": o }; });
    const saveEaten = vi.fn(async () => {}), noop = vi.fn(async () => {});
    const pre = acct();
    pre.days[DATE] = { date: DATE, consumedSlots: { "meal-3": snapshot }, itemOverrides: { "meal-3": shell },
      extras: [makeLog("plate", DATE, 800, "meal-3")], eaten: { "meal-3": `${DATE}T19:05:00Z` } };
    const row = { item_overrides: { "meal-3": shell }, eaten_slots: { "meal-3": { eaten_at: `${DATE}T19:00:00Z`, consumed: snapshot } } };
    expect([await countLogOnce({ eaten: true, baseMealId: "recipe:bowl" }, { isCurrent: () => true, saveOverride, saveEaten }),
      saveOverride.mock.calls.length, saveEaten.mock.calls.length, cardAt(snap, "meal-3").meal?.name,
      cardAt(snap, "meal-3").macros.kcal, cKcal(snap), kcalAt(snap, "meal-1"),
      await countLogOnce({ eaten: true, baseMealId: "recipe:bowl", before: shell },
        { isCurrent: () => true, saveOverride: noop, saveEaten: vi.fn(async () => {}) }), noop.mock.calls.length,
      cardAt(pre, "meal-3").macros.kcal, cKcal(pre), kcalAt(pre, "meal-1"),
      authoritativeSlotTarget({ id: "p1", rev: 1, input_training_weekdays: [], training_macros: DAY, rest_macros: DAY },
        DATE, 3, "meal-1", row, [makeLog("plate", DATE, 800, "meal-3")])?.kcal])
      .toEqual(["counted", 1, 0, EATEN_LOGGED_NAME, 0, 800, expect.closeTo(500, 6), "already-eaten", 0,
        0, 800, expect.closeTo(500, 6), expect.closeTo(500, 6)]);
  });
});
