import { describe, expect, it } from "vitest";
import { resolveDay } from "@/lib/resolve";
import type { Food } from "@/lib/foods";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { similarRecipeOptions } from "./impact-ranking";
import { layoutMealsForDay, usableForGeneration } from "./layout-plan";
import { starterChoices, starterDefaultIds, starterFood } from "./starter";
import { EMPTY_RULES, makeFood, targetStore } from "@/tests/helpers/coloc/lib/foods/_harness";

const date = (off: number) => {
  const d = new Date("2026-10-01T12:00:00Z"); d.setUTCDate(d.getUTCDate() + off); return d.toISOString().slice(0, 10);
};
const setup = (flags: string[] = [], kcal = 2100) => {
  const store = targetStore(kcal);
  store.foods = Object.fromEntries(starterDefaultIds(starterChoices(flags, EMPTY_RULES))
    .map((id) => [starterFood(id, "eats").id, starterFood(id, "eats")]));
  return { store, eligible: new Set(Object.keys(store.foods)) };
};
const dayOf = (s: ReturnType<typeof setup>, off = 0) => resolveDay(s.store, date(off), 0, s.eligible);
const matrix = ([[], ["pescatarian"], ["vegetarian"], ["vegan"]] as string[][])
  .flatMap((flags) => [1800, 2100, 2800].map((kcal) => [flags[0] ?? "omnivore", kcal, flags] as const));
const gram = (id: string, role: Food["role"], perUnit: Food["perUnit"]) => makeFood(id, { role, unit: "g", perUnit });
const kcalOff = (slots: { macros: { kcal: number } }[], target: number) =>
  Math.abs(slots.reduce((s, sl) => s + sl.macros.kcal, 0) - target) / target;
const slot1 = [{ id: "meal-1" as const, target: { kcal: 500, protein: 35, carbs: 50, fat: 15 } }];
const protName = (sl: { components: { role: string; name: string }[] }) => sl.components.find((c) => c.role === "protein")?.name;
describe("account meal layout generation", () => {
  it.each(matrix)("%s %d kcal over 14 dates", (_l, kcal, flags) => {
    const [s, count] = [setup(flags, kcal), kcal <= 1800 ? 3 : kcal <= 2600 ? 4 : 5];
    const floor = 140 * (flags.length > 0 && flags[0] !== "pescatarian" ? 0.9 : 0.95);
    for (let n = 0; n < 14; n++) {
      const { slots } = dayOf(s, n); const prots = slots.map(protName);
      expect([slots.length, slots.every((sl) => sl.meal !== null), prots.every((nm, i) => nm !== undefined && nm !== prots[i + 1]),
        kcalOff(slots, kcal) <= 0.05, slots.reduce((sum, sl) => sum + sl.macros.protein, 0) >= floor,
        slots.every((sl) => sl.components.every((c) => ["oz", "cup", "tbsp", "whole"].includes(c.unit) && c.qty > 0))])
        .toEqual([count, true, true, true, true, true]); }
  });
  it.each([
    ["avoids avoided foods", () => {
      const s = setup(["vegan"]); for (const f of Object.values(s.store.foods)) if (f.role === "protein") f.status = "avoid"; return s; }],
    ["waits for ruleReviewReady", () => { const s = setup(); s.store.settings.ruleReviewReady = false; return s; }],
  ])("%s", (_n, build) => expect(dayOf(build()).slots.every((sl) => sl.meal === null)).toBe(true));
  it.each([
    ["names only foods with positive portions when protein covers carb target", () => {
      const foods = { lentils: makeFood("Lentils", { unit: "cup", perUnit: { protein: 18, carbs: 40, fat: 1 } }),
        quinoa: makeFood("Quinoa", { role: "carb", unit: "cup", perUnit: { protein: 8, carbs: 39, fat: 4 } }),
        oil: makeFood("Avocado oil", { role: "fat", unit: "tbsp", perUnit: { protein: 0, carbs: 0, fat: 14 } }) };
      const [{ meal }] = layoutMealsForDay("2026-09-29", [{ id: "meal-1", target: { kcal: 360, protein: 20, carbs: 12, fat: 12 } }], foods);
      const words = meal.name.replace(/^Lentils/, "").split(/ with | and /).filter(Boolean);
      expect([meal.components.every((p) => p.qty > 0), meal.name.startsWith("Lentils"),
        words.every((w) => meal.components.some((p) => p.name.toLowerCase().startsWith(w.toLowerCase())))]).toEqual([true, true, true]); }],
    ["drops a previously selected Eat when server eligibility revokes it", () => {
      const s = setup(); expect(dayOf(s).slots.every((sl) => sl.meal)).toBe(true);
      const unsafe = Object.entries(s.store.foods).find(([, f]) => f.role === "protein")![0]; s.eligible.delete(unsafe);
      expect([dayOf(s).slots.flatMap((sl) => sl.components).some((p) => p.name === s.store.foods[unsafe].name),
        s.store.foods[unsafe].status, resolveDay(s.store, date(0)).slots.every((sl) => sl.meal === null)])
        .toEqual([false, "eats", true]); }],
    ["sizes other meals around an eaten recipe snapshot", () => {
      const [s, d] = [setup(), date(3)]; const [first, ...rest] = dayOf(s, 3).slots;
      const recipe = { name: "Big recipe bowl", qty: 1, unit: "whole" as const, role: "free" as const,
        macros: { kcal: 1200, protein: 60, carbs: 120, fat: 50 } };
      s.store.days[d] = { date: d, eaten: { [first.slot]: "2026-10-04T12:00:00Z" },
        consumedSlots: { [first.slot]: { baseMealId: "recipe:bowl", title: recipe.name, components: [recipe] } } };
      const after = dayOf(s, 3);
      expect([after.slots[0].macros.kcal, after.slots.length - 1, kcalOff(after.slots, 2100) < 0.08,
        after.slots[1].macros.kcal < rest[0].macros.kcal]).toEqual([1200, rest.length, true, true]); }],
    ["keeps an eaten generated meal fixed while count and target change", () => {
      const [s, d] = [setup(), date(2)]; const first = dayOf(s, 2).slots[0];
      s.store.days[d] = { date: d, eaten: { [first.slot]: "2026-10-03T12:00:00Z" },
        itemOverrides: { [first.slot]: { baseMealId: first.meal!.id, title: first.meal!.name, components: first.components } } };
      s.store.settings.mealsPerDay = 3;
      s.store.settings.activeTargetProfile!.rest.kcal = s.store.settings.activeTargetProfile!.training.kcal = 2250;
      const ch = dayOf(s, 2);
      expect([ch.slots.length, ch.slots.find((sl) => sl.slot === first.slot)?.macros, ch.consumed.kcal,
        new Set(ch.slots.map(protName)).size, kcalOff(ch.slots, 2250) <= 0.05])
        .toEqual([3, first.macros, Math.round(first.macros.kcal), 3, true]); }],
    ["fills a dated added meal, then keeps an explicitly cleared card empty", () => {
      const [s, d] = [setup(), date(3)];
      const ov = { baseMealId: null, components: [], added: true, time: "20:15" };
      s.store.days[d] = { date: d, itemOverrides: { "meal-5": { ...ov, followPlan: true } } };
      const added = dayOf(s, 3);
      expect(added.slots).toHaveLength(5);
      expect(added.slots.find((sl) => sl.slot === "meal-5"))
        .toMatchObject({ time: "20:15", meal: expect.objectContaining({ id: expect.stringContaining("suggested:") }) });
      s.store.days[d].itemOverrides!["meal-5"] = { ...ov, cleared: true };
      const cl = dayOf(s, 3);
      expect([cl.slots.find((sl) => sl.slot === "meal-5")?.meal, cl.slots.filter((sl) => sl.meal).length]).toEqual([null, 4]); }],
    ["accepts only finite, non-negative nutrition with the role's own macro", () => expect([
      gram("Eggs", "protein", { protein: 0.13, carbs: 0.01, fat: 0.1 }), gram("Mystery", "protein", { protein: 0, carbs: 0, fat: 0 }),
      gram("Bad", "carb", { protein: 0, carbs: Number.NaN, fat: 0 }), gram("Zero fat", "fat", { protein: 0, carbs: 0.1, fat: 0 }),
      gram("Neg", "carb", { protein: -1, carbs: 0.2, fat: 0 }),
    ].map(usableForGeneration)).toEqual([true, false, false, false, false])],
    ["never picks an unusable food, builds nothing rather than a broken plate", () => {
      const foods = { eggs: gram("Eggs", "protein", { protein: 0.13, carbs: 0.01, fat: 0.1 }),
        zeroFat: gram("Zero fat", "fat", { protein: 0, carbs: 0.1, fat: 0 }) };
      const withOats = { ...foods, oats: gram("Oats", "carb", { protein: 0.13, carbs: 0.67, fat: 0.07 }) };
      const [plate] = layoutMealsForDay("2026-10-04", slot1,
        { ...withOats, butter: gram("Butter", "fat", { protein: 0.01, carbs: 0, fat: 0.81 }) });
      expect([layoutMealsForDay("2026-10-04", slot1, foods),
        layoutMealsForDay("2026-10-04", slot1, withOats)[0].meal.components.map((p) => p.name).includes("Zero fat"),
        plate.meal.components.map((p) => p.name).includes("Zero fat"),
        plate.meal.components.every((p) => Number.isFinite(p.macros.kcal))]).toEqual([[], false, false, true]); }],
    ["ranks similar dishes only after the policy gate and excludes original", () => {
      const recipes = pilotRecipes(); const orig = recipes.find((r) => r.recipeId === "egg-spinach-toast-plates")!;
      const ranked = similarRecipeOptions(orig, recipes.map((r): RecipeCandidate => ({ ...r, eligibility: {
        status: r.recipeId === "lemon-chicken-rice-broccoli" ? "blocked" : "eligible", reasons: [] } })), orig.recipeId);
      expect([ranked.length, ranked.every((r) => r.eligibility.status === "eligible" && r.recipeId !== orig.recipeId),
        ranked[0].cuisine]).toEqual([3, true, "American"]); }],
  ])("%s", (_n, fn) => { fn(); });
});
