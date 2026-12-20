// Onboarding plan preview parity with Today's resolveDay, weekly variety, and first-read sync rows.
import { describe, expect, it } from "vitest";
import { dbFood } from "@/lib/food-db";
import { eligibleLocalFoodIds, StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { STARTERS, starterChoices, starterFillShortRoles, starterFood } from "@/lib/foods/starter";
import { starterFillOrder, starterPart } from "@/lib/foods/starter-variety";
import { partsOf } from "@/lib/meals/parts";
import { onboardingPlanPreview } from "@/lib/onboarding/plan-preview";
import { buildCompletedSettings } from "@/lib/profile/onboarding-state";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings, defaultStore, foodsFromSyncRows } from "@/lib/store";
import { settingsWithTargetRevision, targetRevisionOn } from "@/lib/targets/revision";
import { buildQueue } from "@/components/Onboarding/FallingFoodPile";
import { topPickChoices } from "@/components/Onboarding/FoodsTopPickChips";
import type { Food } from "@/lib/foods";
import type { Settings, TargetRevision } from "@/lib/types";
import { EMPTY_PROFILE, makeState } from "./_helpers";

const DATE = "2026-10-08";
const MACROS = { kcal: 1622, protein: 136, carbs: 157, fat: 50 };
const baseSettings = (): Settings => ({
  ...defaultStore().settings, onboardedAt: "2026-10-08T03:38:52Z", trainingWeekdays: [], mealsPerDay: null,
  activeTargetProfile: { revision: 1, training: MACROS, rest: MACROS, pins: { trainingKcal: null, restKcal: null, proteinG: null } },
} as Settings);
const pick = (ids: string[]) => ids.map((id) => starterFood(id, "eats"));
const PICKED = pick([
  "salmon-wild-sockeye-cooked", "egg-whole-large", "oatmeal-cooked", "white-rice-cooked",
  "broccoli-cooked", "olive-oil", "avocado",
]);
const REPORTED = pick([
  "chicken-breast-roasted", "turkey-breast-roasted", "white-rice-cooked", "brown-rice-cooked", "olive-oil", "avocado-oil",
]);
const VARIED_IDS = [
  "chicken-breast-roasted", "ground-beef-90-10-cooked", "salmon-wild-sockeye-cooked", "egg-whole-large",
  "white-rice-cooked", "brown-rice-cooked", "sweet-potato-baked", "potato-baked-with-skin", "oatmeal-cooked",
  "broccoli-cooked", "spinach-cooked", "green-beans-cooked", "avocado", "olive-oil", "almonds",
  "greek-yogurt-plain-nonfat", "banana", "blueberries",
];
const SYNC_IDS = [
  "chicken-breast-roasted", "turkey-breast-roasted", "ground-beef-90-10-cooked", "pork-tenderloin-roasted",
  "salmon-wild-sockeye-cooked", "white-rice-cooked", "brown-rice-cooked", "oatmeal-cooked",
  "potato-baked-with-skin", "broccoli-cooked", "olive-oil", "avocado",
];
const WEEK = ["2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11", "2026-10-12", "2026-10-13", "2026-10-14"];
const maleCand = (meals: number | null = null) => {
  const s = buildCompletedSettings(defaultSettings(), makeState([
    { type: "edit_body", key: "heightCm", value: "178" }, { type: "edit_body", key: "birthYear", value: "1990" },
    { type: "set_sex", value: "male" }, { type: "edit_weight", value: "185" },
  ]), new Date(2026, 9, 8, 9, 30));
  return meals === null ? s : { ...s, mealsPerDay: meals };
};
const femaleCand = () => buildCompletedSettings(defaultSettings(), makeState([
  { type: "edit_body", key: "heightCm", value: "170" }, { type: "edit_body", key: "birthYear", value: "1990" },
  { type: "edit_weight", value: "170" },
]), new Date(2026, 9, 8, 9, 30));
const savedSettings = (s: Settings): Settings => settingsWithTargetRevision(s, {
  ...(s.activeTargetProfile as TargetRevision), id: "11111111-1111-4111-8111-000000000001", revision: 1, effectiveFrom: DATE,
}, DATE);
const makeStore = (settings: Settings, foods: Food[] | Record<string, Food>) => {
  const st = defaultStore(); st.settings = { ...settings, ruleReviewReady: true };
  st.foods = Array.isArray(foods) ? Object.fromEntries(foods.map((f) => [f.id, f])) : foods;
  return st;
};
const slotPairs = (store: ReturnType<typeof defaultStore>, verified: Set<string>, nonEmpty = false) =>
  resolveDay(store, DATE, 0, verified).slots.filter((s) => s.meal && (!nonEmpty || s.components.length > 0))
    .map((s) => [s.time, s.meal!.name]);
const pulledRows = () => {
  const foods = SYNC_IDS.map((id, i) => {
    const db = dbFood(id)!;
    return {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: db.name, catalog_food_id: null,
      per_100g: { protein: db.per100g.protein, carbohydrate: db.per100g.carbs, fat_total: db.per100g.fat, energy_kcal: db.per100g.kcal },
      deleted_at: null, note: null, updated_at: "2026-10-08T21:25:14Z",
    };
  });
  const refs = foods.map((row, i) => ({ id: `ref-${i}`, user_food_id: row.id }));
  const prefs = refs.map((ref) => ({
    food_ref_id: ref.id, status: "eats", role: null, no_cook: false, note: null, updated_at: "2026-10-08T21:25:14Z",
  }));
  return { foods, refs, prefs };
};

describe("onboardingPlanPreview", () => {
  it("matches Today's resolveDay, excludes avoided foods, and preserves unsaved candidates", () => {
    const preview = onboardingPlanPreview(baseSettings(), PICKED, DATE);
    expect(preview.meals.length).toBeGreaterThan(0);
    expect(preview.meals.map((m) => [m.time, m.name]))
      .toEqual(slotPairs(makeStore(baseSettings(), PICKED), new Set(PICKED.map((f) => f.id))));
    expect(preview.meals[0].time).toBe("08:00");
    const names = new Set(PICKED.map((f) => f.name));
    for (const m of preview.meals) for (const p of m.components) expect(names.has(p.name)).toBe(true);
    const avoided = PICKED.map((f, i) => (i === 0 ? { ...f, status: "avoid" as const } : f));
    expect(onboardingPlanPreview(baseSettings(), avoided, DATE).meals.flatMap((m) => m.components.map((p) => p.name)))
      .not.toContain(PICKED[0].name);

    const s = femaleCand(); const before = JSON.stringify(s);
    expect(typeof s.activeTargetProfile?.revision).not.toBe("number");
    const rep = onboardingPlanPreview(s, REPORTED, DATE);
    expect([rep.meals.length > 0, rep.emptySlots, JSON.stringify(s), targetRevisionOn(s, DATE)])
      .toEqual([true, 0, before, null]);
    const todayMeals = slotPairs(makeStore(savedSettings(s), REPORTED), new Set(REPORTED.map((f) => f.id)), true);
    expect(todayMeals.length).toBeGreaterThan(0);
    expect(rep.meals.map((m) => [m.time, m.name])).toEqual(todayMeals);
  });

  it("respects verified stamps, rule changes, revocations, unverified rows, and same-name picks", () => {
    const stamped = (ids: string[]) => new StampedEligibleSet(ids, new Map(), foodRulesKey(baseSettings()), foodRulesEpoch());
    const own = { ...starterFood("chicken-breast-roasted", "eats"), id: "own-chicken", name: "Home roasted chicken" };
    const account = defaultStore(); account.foods = { [own.id]: own };
    const preview = onboardingPlanPreview(baseSettings(), PICKED, DATE, { store: account, verified: stamped([own.id]) });
    expect(preview.meals.map((m) => [m.time, m.name]))
      .toEqual(slotPairs(makeStore(baseSettings(), [own, ...PICKED]), new Set([own.id, ...PICKED.map((f) => f.id)]), true));

    const other = new StampedEligibleSet([own.id], new Map(), foodRulesKey({ dietPrefs: { flags: ["vegan"] } } as never), foodRulesEpoch());
    for (const v of [other, null]) {
      expect(onboardingPlanPreview(baseSettings(), PICKED, DATE, { store: account, verified: v }).meals
        .flatMap((m) => m.components.map((p) => p.name))).not.toContain(own.name);
    }
    const revoked = new StampedEligibleSet([own.id], new Map(), foodRulesKey(baseSettings()), foodRulesEpoch() - 1);
    for (const v of [revoked, new Set([own.id])]) {
      expect(onboardingPlanPreview(baseSettings(), [], DATE, { store: account, verified: v }).meals).toEqual([]);
    }
    const same = defaultStore(); same.foods = { "own-salmon": { ...PICKED[0], id: "own-salmon", status: "avoid" } };
    expect(onboardingPlanPreview(baseSettings(), PICKED, DATE, { store: same, verified: stamped([]) }).meals.length).toBeGreaterThan(0);
  });
});

describe("plan preview variety, pick surfaces, and pulled sync rows", () => {
  const foods = pick(VARIED_IDS);
  const names = new Map(foods.map((f) => [f.name, f]));
  const partOf = (food: Food | undefined) => (food ? partsOf(food)[0] : undefined);
  const choices = starterChoices([], EMPTY_PROFILE as never);
  const parts = (ids: readonly string[]) => new Set(ids.map((id) => starterPart(STARTERS.find((x) => x.id === id)!)));

  it.each([3, 5])("is varied and balanced over a week (%i meals a day)", (meals) => {
    const starches = new Set<string>(); let mains = 0; let mainsWithVeg = 0;
    for (const date of WEEK) {
      const preview = onboardingPlanPreview(maleCand(meals), foods, date);
      expect([preview.emptySlots, preview.meals.length]).toEqual([0, meals]);
      const anchors = new Set<string>(); let dayFat = 0;
      for (const m of preview.meals) {
        const ps = m.components.map((p) => partOf(names.get(p.name)));
        for (const p of m.components) if (partOf(names.get(p.name)) === "starch") starches.add(p.name);
        anchors.add(m.components[0].name); if (ps.includes("fat")) dayFat += 1;
        if (m.time >= "11:00" && m.time < "21:00" && !ps.includes("fruit")) { mains += 1; if (ps.includes("veg")) mainsWithVeg += 1; }
      }
      expect(anchors.size).toBeGreaterThanOrEqual(Math.min(meals, 4)); expect(dayFat).toBeGreaterThan(0);
    }
    expect(starches.size).toBeGreaterThanOrEqual(3);
    expect(mains).toBeGreaterThan(0); expect(mainsWithVeg / mains).toBeGreaterThanOrEqual(0.6);
  });

  it("excludes avoided foods across the week and offers every plate part across pick surfaces", () => {
    const avoided = foods.map((f) => (f.name === "Salmon, wild sockeye, cooked" ? { ...f, status: "avoid" as const } : f));
    for (const date of WEEK) {
      for (const m of onboardingPlanPreview(maleCand(4), avoided, date).meals) {
        for (const p of m.components) { expect(names.has(p.name)).toBe(true); expect(p.name).not.toBe("Salmon, wild sockeye, cooked"); }
      }
    }
    const deck = buildQueue(choices);
    expect(deck.length).toBeLessThanOrEqual(14);
    expect([...parts(deck.map((i) => i.id))].sort()).toEqual(["anchor", "fat", "fruit", "starch", "veg"]);
    const proteins = deck.filter((i) => i.role === "protein").map((i) => i.id);
    expect(proteins.length).toBeGreaterThanOrEqual(5);
    expect(proteins).toContain("salmon-wild-sockeye-cooked");
    expect(proteins).not.toContain("turkey-breast-roasted");
    const topParts = parts(topPickChoices(choices).map((i) => i.id));
    for (const part of ["anchor", "starch", "veg", "fruit", "fat"]) expect(topParts.has(part as never)).toBe(true);

    const added = starterFillShortRoles(choices, {}, { protein: 5 }, new Set(), starterFillOrder);
    expect([...parts(added.filter((id) => STARTERS.find((x) => x.id === id)!.role === "carb"))].sort()).toEqual(["starch", "veg"]);
    expect(added).toContain("olive-oil"); expect(added).not.toContain("avocado-oil");
    expect(added.filter((id) => STARTERS.find((x) => x.id === id)!.role === "protein")).toHaveLength(5);
    const carbs = starterFillShortRoles(choices, { "white-rice-cooked": "eats" }, 2, new Set(), starterFillOrder)
      .filter((id) => STARTERS.find((x) => x.id === id)!.role === "carb");
    expect([carbs.length, starterPart(STARTERS.find((x) => x.id === carbs[0])!)]).toEqual([1, "veg"]);
  });

  it("normalizes catalog links on pulled rows and plans Today's preview meals on first read", () => {
    const { foods: rows, prefs, refs } = pulledRows();
    const local = foodsFromSyncRows(rows, prefs, refs);
    for (const f of Object.values(local)) expect(f.catalogFoodId).toBeUndefined();
    expect(Object.values(foodsFromSyncRows([{ ...rows[0], catalog_food_id: 1234 }], prefs, refs))[0].catalogFoodId).toBe(1234);
    const missing = { ...rows[0] } as Record<string, unknown>; delete missing.catalog_food_id;
    expect(Object.values(foodsFromSyncRows([missing], prefs, refs))[0].catalogFoodId).toBeUndefined();
    for (const v of ["", "  ", "abc", 1.5, true, {}]) {
      expect(Object.values(foodsFromSyncRows([{ ...rows[0], catalog_food_id: v }], prefs, refs))[0].catalogFoodId).toBeUndefined();
    }
    for (const v of [0, "0", 1234]) {
      const m = foodsFromSyncRows([{ ...rows[0], catalog_food_id: v }], prefs, refs);
      if (v !== 1234) expect(Object.values(m)[0].catalogFoodId).toBe(0);
      expect(eligibleLocalFoodIds(m, {}, { eligibleRefIds: [], eligibleFoodIds: [rows[0].id], eligibleCatalogFoodIds: [] }).size).toBe(0);
    }
    const cache = Object.fromEntries(SYNC_IDS.map((id, i) => [`starter:${id}`, { userRefId: `ref-${i}` }]));
    const proof = { eligibleRefIds: refs.map((r) => r.id), eligibleFoodIds: rows.map((r) => r.id), eligibleCatalogFoodIds: [] };
    expect(eligibleLocalFoodIds(local, cache as never, proof).size).toBe(SYNC_IDS.length);

    const settings = { ...maleCand(), mealsPerDay: 5 };
    const preview = onboardingPlanPreview(settings, pick(SYNC_IDS), DATE);
    expect(preview.emptySlots).toBe(0);
    const meals = slotPairs(makeStore(savedSettings(settings), local), eligibleLocalFoodIds(local, {}, proof), true);
    expect(meals).toHaveLength(5);
    expect(meals).toEqual(preview.meals.map((m) => [m.time, m.name]));
  });
});
