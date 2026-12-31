// JADOS Lane C: claim non-evidence, token freshness, 3->5 meals (JC-004), and replay golden.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FoodHit } from "@/lib/coach/executors";
import type { SuggestionEvidence } from "@/lib/coach/suggest-evidence-types";
import { suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import { currentEligibleView, mealEvidenceOf, openWorldOf } from "@/lib/foods/rule-marks";
import { freshness, parseRulesToken } from "@/lib/foods/world/freshness";
import { planDay } from "@/lib/meals/day";
import { SNAPSHOT_MAX_AGE_MS } from "@/lib/meals/snapshot";
import type { MenuCandidate } from "@/lib/plan/photo-result";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { recipeEligibility } from "@/lib/recipes/eligibility";
import { generatedShortagesForDay, resolveDay } from "@/lib/resolve";
import { menuVerdict, screenMenu, type MenuProfile } from "@/lib/server/plan-menu";
import type { FoodComponent } from "@/lib/types";
import { closedEligible, dates, FIXED_COMPUTED_AT, openInputsFor, slotsFor } from "@/scripts/ranking/jados-core";
import { buildReplay, PROPOSED, summarize, type ReplaySet } from "@/scripts/ranking/jados-replay-set";
import { PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches } from "@/tests/fixtures/jados-ranking/oracle";
import { cohortById, JADOS_MACROS, jadosAccount, verifiedSet } from "./_fixtures";
const prof = (avoid_allergens: string[] = []): ConstraintProfile => ({ ...EMPTY_PROFILE, avoid_allergens });
const dish = (name: string, ingredients: string[] = []): MenuCandidate =>
  ({ name, kcal: 600, protein: 30, carbs: 60, fat: 20, tip: null, check: null, ingredients });
const MENU: MenuCandidate[] = [dish("Gluten-free pasta primavera", ["pasta", "zucchini", "olive oil"]),
  dish("Vegan burger", ["bun", "patty", "lettuce"]), dish("Halal chicken shawarma", ["chicken", "garlic sauce", "pita"]),
  dish("Nut-free brownie", ["flour", "cocoa", "sugar"]), dish("Grilled salmon plate", ["salmon", "rice", "lemon"])];
const ACCTS: MenuProfile[] = [{ ...prof(["gluten", "wheat"]), preferenceFlags: [] }, { ...prof(), preferenceFlags: ["vegan"] },
  { ...prof(), preferenceFlags: ["halal"] }, { ...prof(["peanut", "tree-nut"]), preferenceFlags: [] }];
const noHits = async (): Promise<FoodHit[]> => [];
const ing = (seq: number, name: string): RecipeIngredient => ({ seq, name, foodRefId: `ref-${seq}`, catalogFoodRevisionId: 100 + seq,
  foodDbId: null, quantity: 100, unit: "g", grams: 100, state: "cooked", required: true, purchaseGrams: 100,
  purchaseConversionStatus: "known", nutrition: {}, allergenEvidence: {} } as RecipeIngredient);
const rec = (name: string, dishTags: string[], ingredients: RecipeIngredient[]): CatalogRecipe => ({
  sourceKind: "shared", recipeId: "recipe-1", revisionId: "rev-1", publicationState: "published", withdrawalReason: null,
  name, cuisine: "Italian", dishTags, activeMinutes: 15, totalMinutes: 25, effort: "standard", servings: 2, yieldGrams: 600,
  yieldStatus: "known", minServingFraction: 0.5, maxServingFraction: 2, ingredients, steps: [{ seq: 1, text: "Cook and serve." }],
  nutritionPerServing: {}, source: { author: "Synthetic Creator", sourceUrl: null, rightsKind: "original",
    rightsRecord: "synthetic-1", sourceRevision: "1", kitchenTested: false } });
const T = (rulesVersion: number, evidenceVersion: number) => ({ rulesVersion, evidenceVersion });
const DATES = dates("2026-12-14", 30), PINS = { trainingKcal: 2000, restKcal: 2000, proteinG: 140 };
const PORRIDGE: FoodComponent = { name: "My overnight oats", qty: 1, unit: "whole", role: "free",
  macros: { kcal: 420, protein: 24, carbs: 58, fat: 10 } };
const repeatDays = (id: string, count: number) => {
  const { store, eligible } = jadosAccount(id, count, PINS);
  return DATES.filter((d) => { const sets = resolveDay(store, d, 0, eligible).slots.filter((s) => s.meal !== null)
    .map((s) => s.components.map((p) => p.name).sort().join(" + ")); return new Set(sets).size < sets.length; });
};
describe("JADOS claims, freshness, 3->5 meals (JC-004), and replay golden", () => {
  it("rejects claim names, non-label text, claim menu dishes, and claim recipes with controls", async () => {
    for (const [food, id] of [["gf-pasta", "gluten"], ["vegan-cheese", "vegan"], ["plant-burger", "vegan"],
      ["halal-chicken", "halal"], ["nut-free-granola", "tree-nut"], ["nut-free-granola", "peanut"],
      ["kosher-hot-dog", "kosher"]] as const) {
      const r = closedEligible(cohortById(id), PANTRY);
      expect([r.verdicts[food] !== "allowed", r.eligible.some((row) => row.id === food)]).toEqual([true, false]);
    }
    for (const id of ["gluten", "vegan", "tree-nut", "peanut"]) {
      expect(closedEligible(cohortById(id), PANTRY).verdicts.rice).toBe("allowed");
    }
    for (const [foodName, ingredientsText, preferenceFlags, allergens] of [
      ["Creator pasta bowl", "certified gluten-free, pasta, olive oil", [], ["gluten", "wheat"]],
      ["Creator vegan bowl", "100% vegan, plant based, tofu, rice", ["vegan"], []],
      ["Creator halal wrap", "halal certified chicken, flatbread", ["halal"], []],
      ["Creator nut-free bar", "nut free, oats, honey", [], ["tree-nut", "peanut"]],
    ] as [string, string, PolicyPreferenceFlag[], string[]][]) {
      const ev: SuggestionEvidence = { status: "ready", preferenceFlags, byIdentity: { "ref:r": { allergenTags: null,
        foodName, policyCategories: null, facets: {}, noCook: null, onEatsList: true, onAvoidList: false, role: null,
        ingredientsText, ingredientsTextIsLabel: false, packaged: true } } };
      expect(suggestionItemsVerdict([{ foodRefId: "r", catalogFoodRevisionId: null, verdict: "allowed" }], ev,
        prof(allergens), false).outcome).not.toBe("allowed");
    }
    for (const rules of ACCTS) {
      for (const item of MENU) { const v = menuVerdict(rules, item); expect(v.blocked || v.check !== null).toBe(true); }
      const picks = await screenMenu("synthetic-user", MENU, 600, rules, noHits);
      expect(picks.length > 0 && picks.every((p) => p.check !== null)).toBe(true);
    }
    const gf = await screenMenu("synthetic-user", MENU, 600, ACCTS[0], noHits);
    expect([menuVerdict(ACCTS[1], dish("Vegan mac and cheese", ["macaroni", "cheese"])), menuVerdict(ACCTS[0], MENU[0]),
      (await screenMenu("synthetic-user", [MENU[0], MENU[4]], 600, ACCTS[0], noHits)).map((p) => [p.name, p.check]),
      gf.some((p) => p.name === "Gluten-free pasta primavera"), gf.length > 0,
      gf.every((p) => p.check === "Ask about gluten, wheat")]).toEqual([{ blocked: true, check: null },
      { blocked: false, check: "Ask about gluten, wheat" }, [["Grilled salmon plate", "Ask about gluten, wheat"]], false, true, true]);
    for (const [i, name] of [[0, "Gluten-free pasta primavera"], [1, "Vegan burger"],
      [2, "Halal chicken shawarma"], [3, "Nut-free brownie"]] as const) {
      const claim = MENU.find((m) => m.name === name)!;
      expect((await screenMenu("synthetic-user", [claim, dish("House rice bowl", ["rice", "beans"])], 600, ACCTS[i], noHits))
        .map((p) => p.name)).toEqual(["House rice bowl"]);
    }
    for (const [rules, lines] of [[{ ...prof(), preferenceFlags: ["kosher"] }, ["salmon", "kosher salt", "lemon"]],
      [{ ...prof(), preferenceFlags: ["kosher"] }, ["rice", "kosher dill pickle"]],
      [{ ...prof(["shellfish"]), preferenceFlags: [] }, ["rice", "kosher salt"]],
      [ACCTS[1], ["rice", "beans", "vegan mayo"]], [ACCTS[0], ["salmon", "rice", "gluten-free soy sauce"]]] as [MenuProfile, string[]][]) {
      const picks = await screenMenu("synthetic-user", [dish("House plate", lines)], 600, rules, noHits);
      expect([picks.map((p) => p.name), picks[0].check !== null]).toEqual([["House plate"], true]);
    }
    const preg: MenuProfile = { ...prof(), conditions: ["pregnant"] }, claims = Array.from({ length: 12 }, (_, i) =>
      dish(`Gluten-free bowl ${i}`, [`greens ${i}`, `grain ${i}`, `sauce ${i}`, `topping ${i}`]));
    const searched: string[] = [];
    const kept = await screenMenu("synthetic-user", [...claims, dish("Grilled salmon plate", ["salmon", "rice"])], 600,
      ACCTS[0], async (_, q) => { searched.push(q); return []; });
    expect([menuVerdict(preg, dish("Tuna bowl", ["tuna", "rice"])),
      menuVerdict({ ...preg, avoid_allergens: ["sesame"] }, dish("Tuna bowl", ["tuna", "rice"])),
      menuVerdict(preg, dish("Rice bowl", ["rice", "beans"])), menuVerdict(prof(), dish("Tuna bowl", ["tuna", "rice"])),
      kept.map((p) => p.name), searched]).toEqual([{ blocked: false, check: "Ask about the kind of tuna" },
      { blocked: false, check: "Ask about sesame, the kind of tuna" }, { blocked: false, check: null },
      { blocked: false, check: null }, ["Grilled salmon plate"], ["Grilled salmon plate", "salmon", "rice"]]);
    const tags = ["gluten-free", "vegan", "halal", "nut-free"];
    for (const [inp, title, lines] of [
      [{ profile: prof(["gluten", "wheat"]) }, "Gluten-free pasta bowl", [ing(1, "Pasta"), ing(2, "Olive oil")]],
      [{ profile: prof(), preferenceFlags: ["vegan"] as PolicyPreferenceFlag[] }, "Vegan cheese toastie",
        [ing(1, "Cheese"), ing(2, "Bread")]],
      [{ profile: prof(), preferenceFlags: ["halal"] as PolicyPreferenceFlag[] }, "Halal chicken rice",
        [ing(1, "Chicken breast"), ing(2, "Rice")]],
      [{ profile: prof(["tree-nut"]) }, "Nut-free granola", [ing(1, "Granola"), ing(2, "Honey")]],
    ] as const) expect(recipeEligibility(rec(title, tags, [...lines]), inp).status).not.toBe("eligible");
    expect(recipeEligibility(rec("Rice bowl", [], [ing(1, "Rice"), ing(2, "Olive oil")]), { profile: prof() }).status)
      .toBe("eligible");
  });
  it("validates tokens, stale/revoked/>7d snapshots, 3->5 meals, plant repeats, and replay golden", () => {
    for (const [a, c, exp] of [[T(7, 3), null, { fresh: false, reason: "offline" }],
      [null, T(7, 3), { fresh: false, reason: "unstamped" }], [T(7, 3), T(8, 3), { fresh: false, reason: "stale" }],
      [T(7, 3), T(7, 4), { fresh: false, reason: "stale" }], [T(7, 3), T(6, 3), { fresh: false, reason: "stale" }],
      [T(7, 3), T(7, 3), { fresh: true }]] as const) expect(freshness(a, c)).toEqual(exp);
    for (const raw of [null, {}, { rulesVersion: "7", evidenceVersion: 3 }, { rulesVersion: -1, evidenceVersion: 3 },
      { rulesVersion: 7.5, evidenceVersion: 3 }, { rulesVersion: 7 }]) expect(parseRulesToken(raw)).toBeNull();
    const { store, ids } = jadosAccount("open-control");
    expect([currentEligibleView(store.foods, store.settings, verifiedSet(ids))?.ids.size,
      currentEligibleView(store.foods, store.settings, verifiedSet(ids, { revoked: true })),
      currentEligibleView(store.foods, store.settings, verifiedSet(ids, { flags: ["vegan"] })),
      resolveDay(store, DATES[0], 0, verifiedSet(ids)).slots.some((s) => s.meal !== null)])
      .toEqual([ids.length, undefined, undefined, true]);
    for (const set of [verifiedSet(ids, { revoked: true }), verifiedSet(ids, { flags: ["vegan"] })]) {
      for (const d of DATES.slice(0, 14)) expect(resolveDay(store, d, 0, set).slots.filter((s) => s.meal !== null)).toEqual([]);
    }
    const open = openInputsFor(cohortById("open-control")), set = verifiedSet([], { open }), c = Date.parse(FIXED_COMPUTED_AT);
    const slots = slotsFor(5), plan = planDay("2026-12-14", slots, open.foods, undefined, null, open.taste, open.ranking);
    expect([openWorldOf(set, c + SNAPSHOT_MAX_AGE_MS) !== undefined, mealEvidenceOf(set, c + SNAPSHOT_MAX_AGE_MS) !== null,
      openWorldOf(set, c + SNAPSHOT_MAX_AGE_MS + 1), mealEvidenceOf(set, c + SNAPSHOT_MAX_AGE_MS + 1),
      openWorldOf(verifiedSet([], { revoked: true, open }), c), mealEvidenceOf(verifiedSet([], { revoked: true, open }), c),
      plan.plates, plan.shortages.map((r) => r.slot), plan.shortages.every((r) => r.shortage.reason.length > 0)])
      .toEqual([true, true, undefined, null, undefined, null, [], slots.map((s) => s.id), true]);
    for (const id of ["open-control", "vegan", "vegetarian", "gluten", "peanut", "pescatarian-gluten-peanut"]) {
      const rules = cohortById(id);
      for (const n of [3, 5]) {
        const { store: s, eligible } = jadosAccount(id, n, PINS);
        for (const d of DATES) {
          const day = resolveDay(s, d, 0, eligible), short = generatedShortagesForDay(s, d, eligible);
          const gen = day.slots.filter((x) => x.meal !== null);
          expect([day.slots.length, new Set(day.slots.map((x) => x.slot)).size, gen.length > 0,
            day.slots.every((x) => x.meal !== null || short?.[x.slot] !== undefined),
            breaches(rules.oracle, gen.flatMap((x) => x.components.map((p) => p.name)))]).toEqual([n, n, true, true, []]);
        }
      }
      const three = jadosAccount(id, 3, PINS), five = jadosAccount(id, 5, PINS), d = DATES[3];
      for (const { store: s } of [three, five]) s.days[d] = { date: d, itemOverrides: {
        "meal-1": { baseMealId: "suggested:x", title: "My oats", components: [PORRIDGE], followPlan: false } } };
      const b = resolveDay(three.store, d, 0, three.eligible), a = resolveDay(five.store, d, 0, five.eligible);
      const pin = (day: typeof b) => day.slots.find((x) => x.slot === "meal-1")!;
      expect([pin(a).components, pin(a).meal?.name, a.targets, a.targets?.protein])
        .toEqual([[PORRIDGE], pin(b).meal?.name, b.targets, JADOS_MACROS.protein]);
    }
    for (const id of ["open-control", "gluten", "peanut"]) for (const n of [3, 4, 5]) {
      expect([id, n, repeatDays(id, n)]).toEqual([id, n, []]);
    }
    const cnt = (id: string) => [3, 4, 5].map((n) => repeatDays(id, n).length);
    const golden = JSON.parse(readFileSync(join(__dirname, "../fixtures/jados-ranking/replay-golden.json"), "utf8")) as ReplaySet;
    const current = buildReplay(), row = { key: "forged", name: "forged", score: 1,
      foods: ["Chicken breast", "Shrimp, cooked"], macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 } };
    const forged = { meta: current.meta, slots: [
      { account: "avoid-chicken-rice", world: "open" as const, date: "2026-12-14", slot: "x", top: [row] },
      { account: "shellfish", world: "open" as const, date: "2026-12-14", slot: "x", top: [row] }] };
    const fs = summarize(forged, forged, null);
    expect([cnt("vegan"), cnt("vegetarian"), cnt("pescatarian-gluten-peanut"), JSON.parse(JSON.stringify(current)),
      JSON.stringify(buildReplay()), current.slots.some((s) => s.account === "avoid-chicken-rice" && s.top.length > 0),
      fs.avoidHits, fs.hardRuleBreaches > 0, summarize(current, buildReplay({ scale: (p) => (p.key.length % 2 === 0 ? 1 : 0.1) }),
        golden).proposedDiffs > 0]).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], golden, JSON.stringify(current),
      true, 1, true, true]);
    expect(summarize(current, buildReplay(PROPOSED), golden)).toMatchObject({ hardRuleBreaches: 0, emptySlots: 0,
      goldenDiffs: 0, avoidHits: 0, proposedDiffs: 0, proposedTop1Changes: 0 });
  }, 60_000);
  it("JC-004 a vegan or vegetarian account at 4 or 5 meals never gets the same plate twice on one day", () => {
    for (const id of ["vegan", "vegetarian"]) for (const n of [4, 5]) expect([id, n, repeatDays(id, n)]).toEqual([id, n, []]);
  }, 60_000);
});
