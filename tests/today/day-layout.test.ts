import { afterEach, describe, expect, it } from "vitest";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { focusOf, foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { foodKey } from "@/lib/meals/parts";
import { rankPlates } from "@/lib/meals/plate";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { plateMinutes, QUICK_MINUTES } from "@/lib/plan/prep-minutes";
import { generatedProteinAvailabilityForDay, generatedShortagesForDay, resolveDay } from "@/lib/resolve";
import { forgetShoppingFocus, holdShoppingFocus } from "@/lib/shopping/focus-client";
import { swapAlternatives } from "@/lib/today/swap-alternatives";
import type { Food } from "@/lib/foods";
import type { FoodComponent, LoggedFood, ResolvedDay, SlotId, Store } from "@/lib/types";
import { eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "./_fixtures";

const DATE = "2026-10-04", ACCOUNT = "00000000-0000-4000-8000-0000000000c1";
const FOCUS_FOODS = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.chicken, F.tofu, F.banana, F.rice, F.broccoli, F.oliveOil];
const QUICK_FOODS = [...FOCUS_FOODS, F.bread, F.tomato, F.lentils];
const OCCASION_FOODS = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil];
const stampedFor = (store: Store, foods: Food[], accountId?: string) =>
  new StampedEligibleSet(foods.map((f) => f.id), new Map(), foodRulesKey(store.settings), foodRulesEpoch(), undefined, Date.now(), accountId);
const anchorOf = (components: FoodComponent[]) => components.find((p) => p.role === "protein")?.name;
const everythingBut = (...names: string[]) => FOCUS_FOODS.map(foodKey).filter((k) => !names.includes(k)).map((key) => ({ key, from: DATE, to: DATE }));
afterEach(() => forgetShoppingFocus());

describe("Today layout and resolver invariants", () => {
  it("applies shopping focus to resolveDay/swap and ignores other or anonymous accounts (W11)", () => {
    const store = makeReadyStore(FOCUS_FOODS), eligible = stampedFor(store, FOCUS_FOODS, ACCOUNT);
    const plain = resolveDay(store, DATE, 0, eligible).slots.map((s) => anchorOf(s.components));
    const plainKeys = plain.filter((n): n is string => Boolean(n)).map((n) => n.toLowerCase());
    holdShoppingFocus(ACCOUNT, { until: "2099-01-01T00:00:00.000Z", keys: everythingBut(...plainKeys) });
    expect(focusOf(eligible, DATE)).toBeDefined();
    const focused = resolveDay(store, DATE, 0, eligible).slots.map((s) => anchorOf(s.components));
    expect(focused.filter(Boolean).length).toBe(plain.filter(Boolean).length);
    for (const n of focused.filter(Boolean)) expect(plainKeys).not.toContain((n as string).toLowerCase());
    holdShoppingFocus(ACCOUNT, { until: null, keys: [] });
    expect(focusOf(eligible, DATE)).toBeUndefined();
    expect(resolveDay(store, DATE, 0, eligible).slots.map((s) => anchorOf(s.components))).toEqual(plain);
    const input = { slot: "meal-2" as SlotId, target: { kcal: 650, protein: 45, carbs: 70, fat: 20 }, foods: store.foods, clock: "12:30", date: DATE, eligible };
    const plainFirst = swapAlternatives(input)[0];
    holdShoppingFocus(ACCOUNT, { until: "2099-01-01T00:00:00.000Z", keys: everythingBut(foodKey(F.chicken), foodKey(F.tuna)) });
    const first = swapAlternatives(input)[0];
    expect(first.name).not.toBe(plainFirst.name); expect(first.name.toLowerCase()).not.toMatch(/chicken|tuna/);
    forgetShoppingFocus();
    holdShoppingFocus("someone-else", { until: "2099-01-01T00:00:00.000Z", keys: everythingBut() });
    expect([focusOf(stampedFor(store, FOCUS_FOODS, ACCOUNT), DATE), focusOf(stampedFor(store, FOCUS_FOODS), DATE)]).toEqual([undefined, undefined]);
  });

  it("uses slot clock, freezes authored meals, and reports shortage reasons (O1)", () => {
    const store = makeReadyStore(OCCASION_FOODS), eligible = new Set(OCCASION_FOODS.map((f) => f.id));
    const day = resolveDay(store, DATE, 0, eligible);
    expect(day.slots.map((s) => s.time)).toEqual(["08:00", "12:30", "18:30"]);
    expect(anchorOf(day.slots[0].components)).not.toBe(F.tuna.name);
    for (const s of day.slots) { const n = s.components.map((p) => p.name); expect(n.includes(F.tuna.name) && n.includes(F.banana.name)).toBe(false); }
    store.days[DATE] = { date: DATE, itemOverrides: { "meal-1": { baseMealId: null, components: [], followPlan: true, time: "19:30" } } };
    expect(resolveDay(store, DATE, 0, eligible).slots.find((s) => s.slot === "meal-1")!.components.map((p) => p.name)).toContain(F.broccoli.name);
    const porridge: FoodComponent = { name: "My porridge", qty: 1, unit: "whole", role: "free", macros: { kcal: 410, protein: 22, carbs: 60, fat: 9 } };
    store.days[DATE] = { date: DATE, itemOverrides: { "meal-1": { baseMealId: "suggested:x", title: "Grandma's porridge", components: [porridge], followPlan: false } } };
    const a = resolveDay(store, DATE, 0, eligible).slots.find((s) => s.slot === "meal-1")!;
    expect([a.meal?.name, a.components]).toEqual(["Grandma's porridge", [porridge]]);
    const sparse = makeReadyStore([F.eggs, F.tuna, F.oliveOil]), sIds = new Set([F.eggs, F.tuna, F.oliveOil].map((f) => f.id));
    expect(resolveDay(sparse, DATE, 0, sIds).slots.every((s) => s.meal === null)).toBe(true);
    expect(generatedShortagesForDay(sparse, DATE, sIds)).toEqual({
      "meal-1": { missing: ["starch", "fruit"], reason: "No breakfast starch or fruit fits yet — try another food" },
      "meal-2": { missing: ["starch"], reason: "No lunch starch fits yet — try another food" },
      "meal-3": { missing: ["starch"], reason: "No dinner starch fits yet — try another food" },
    });
    expect(generatedProteinAvailabilityForDay(sparse, DATE, sIds)).toEqual({ available: 2, required: 2 });
  });

  it("handles Quick meals (A061), ticked snapshots (A064), current-meal filtering (A065), and pre-epoch variety (A062)", () => {
    const store = makeReadyStore(QUICK_FOODS), eligible = stampedFor(store, QUICK_FOODS);
    const quickCount = (day: ResolvedDay) => {
      const byName = new Map(Object.values(store.foods).map((f) => [f.name.toLowerCase(), f]));
      return day.slots.filter((s) =>
        s.components.length > 0
        && plateMinutes(s.components.map((p) => byName.get(p.name.toLowerCase()) ?? { name: p.name })) <= QUICK_MINUTES,
      ).length;
    };
    let changed = 0, sample = "";
    for (let i = 0; i < 21; i += 1) {
      const date = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), plain = resolveDay(store, date, 0, eligible);
      store.days[date] = { date, floorDay: true }; const quick = resolveDay(store, date, 0, eligible);
      expect([quick.isFloorDay, quick.slots.map((s) => s.slot)]).toEqual([true, plain.slots.map((s) => s.slot)]);
      expect(quickCount(quick)).toBeGreaterThanOrEqual(quickCount(plain));
      const diff = plain.slots.filter((s, idx) => JSON.stringify(s.components) !== JSON.stringify(quick.slots[idx].components)).length;
      if (diff > 0) changed += 1; if (!sample && diff >= 2) sample = date;
      store.days[date] = { date, floorDay: false };
      expect(JSON.stringify(resolveDay(store, date, 0, eligible).slots)).toBe(JSON.stringify(plain.slots));
    }
    expect(changed).toBeGreaterThan(0);
    const [eaten, saved] = resolveDay(store, sample, 0, eligible).slots.filter((s) => s.components.length > 0);
    store.days[sample] = { date: sample, eaten: { [eaten.slot]: `${sample}T08:00:00.000Z` },
      itemOverrides: { [eaten.slot]: { baseMealId: eaten.meal?.id ?? null, components: eaten.components, title: eaten.meal?.name },
        [saved.slot]: { baseMealId: saved.meal?.id ?? null, components: saved.components, title: saved.meal?.name } } };
    const before = resolveDay(store, sample, 0, eligible);
    store.days[sample] = { ...store.days[sample], floorDay: true };
    const after = resolveDay(store, sample, 0, eligible);
    for (const id of [eaten.slot, saved.slot]) {
      const w = before.slots.find((s) => s.slot === id), n = after.slots.find((s) => s.slot === id);
      expect([n?.components, n?.meal?.name, n?.eaten]).toEqual([w?.components, w?.meal?.name, w?.eaten]);
    }
    const salmon: FoodComponent = { name: "Salmon", qty: 1, unit: "whole", role: "free", macros: { kcal: 450, protein: 40, carbs: 0, fat: 30 } };
    const plateLog: LoggedFood = { id: "log-1", foodId: "f", name: "Plate", portionLabel: "1 plate", qty: 1, grams: 300,
      macros: { kcal: 800, protein: 40, carbs: 100, fat: 20 }, at: `${DATE}T19:00:00Z`, slot: "meal-3" };
    const s1 = makeReadyStore([], [DATE, { eaten: { "meal-3": `${DATE}T19:30:00Z` },
      itemOverrides: { "meal-3": { baseMealId: "plan-dinner", components: [salmon], followPlan: true, time: "19:30" } }, extras: [plateLog] }],
    { kcal: 1800, protein: 135, carbs: 180, fat: 60 });
    expect(resolveDay(s1, DATE).slots.find((s) => s.slot === "meal-3")).toMatchObject({ eaten: true, meal: { name: EATEN_LOGGED_NAME }, components: [], macros: { kcal: 0 } });
    expect(resolveDay(s1, DATE).consumed.kcal).toBe(800);
    delete s1.days[DATE].extras;
    expect(resolveDay(s1, DATE).slots.find((s) => s.slot === "meal-3")?.components.map((p) => p.name)).toEqual(["Salmon"]);
    const swapList = Object.values(eats(F.chicken, F.tuna, F.lentils, F.tofu, F.rice, F.broccoli, F.oliveOil, F.avocado));
    const swapFoods = Object.fromEntries(swapList.map((f) => [f.id, f])) as Record<string, Food>;
    const base = { slot: "meal-2" as const, target: MAIN, foods: swapFoods, clock: "12:30", date: DATE }, all = swapAlternatives(base);
    expect(swapAlternatives({ ...base, currentComponents: [] })).toEqual(all);
    const filtered = swapAlternatives({ ...base, currentMealId: `suggested:${DATE}:meal-2`, currentComponents: all[0]!.components.map((p) => ({ ...p, qty: p.qty * 1.1 })) });
    expect(filtered.length).toBeGreaterThan(0); expect(filtered.map((r) => r.name)).not.toContain(all[0]!.name);
    const rotFoods = Object.values(eats(F.chicken, F.tuna, F.lentils, F.tofu, F.rice, F.broccoli, F.oliveOil));
    const scores = (date: string) => new Map(rankPlates({ date, slot: "meal-2", occasion: "lunch", target: MAIN, foods: rotFoods }).plates.map((p) => [p.key, p.score]));
    const best = new Map<string, number>();
    for (let d = 1; d <= 28; d += 1) for (const [k, sc] of scores(`2026-02-${String(d).padStart(2, "0")}`)) best.set(k, Math.max(best.get(k) ?? 0, sc));
    for (const date of ["2025-12-26", "2025-06-01", "2024-02-29"]) for (const [k, sc] of scores(date)) expect(sc, `${date} ${k}`).toBeLessThanOrEqual((best.get(k) ?? 0) + 1e-9);
  });
});
