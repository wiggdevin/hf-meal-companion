import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings, loadStore, saveStore } from "@/lib/store";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import {
  foodRulesEpoch, noteFoodRulesChanged, noteRulesRevision, noteRulesSignature, noteRulesToken,
  recipeVerdictEpoch, resetFoodRulesMemoryForTests, SYNCED_EVENT as EPOCH_SYNCED_EVENT,
} from "@/lib/foods/rules-epoch";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { loadRuleReview, submitRuleReview } from "@/lib/rule-review-client";
import { confirmFoodPreference, confirmProfileInstance, fetchProfileInstances, removeProfileInstance } from "@/lib/profile/instances-client";
import { foodRulesKey, UNJUDGED_DIET_FLAGS } from "@/lib/foods/rule-marks";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { loadConstraints, saveConstraints } from "@/lib/constraints-client";
import { recipeEligibility } from "@/lib/recipes/eligibility";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import type { Food } from "@/lib/foods";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { FoodComponent, RuleMark, Store, StoredDay } from "@/lib/types";
import { ingredient, recipe } from "../recipes/fixture";
import { F } from "@/tests/helpers/meal-foods";
import { OTHER_ACCOUNT } from "./_fixtures";

vi.mock("server-only", () => ({}));
const { recipeFlagsFrom, ruleMarkFromEligibility } = await import("@/lib/server/recipe-candidates");
const { hasUnjudgedLine } = await import("@/lib/recipes/unjudged-line");

const DAY = "2026-10-06", ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VEGAN = { ...defaultSettings(), dietPrefs: { flags: ["vegan"] } };
const food = (id: string, name: string, status: Food["status"] = "eats"): Food => (
  { id, name, role: "fat", unit: "tbsp", perUnit: { protein: 4, carbs: 3, fat: 8 }, status, updatedAt: "2026-10-01" }
);
const line = (name: string): FoodComponent => ({ name, qty: 2, unit: "tbsp", role: "fat", macros: { kcal: 190, protein: 8, carbs: 6, fat: 16 } });
const storeWith = (day: Partial<StoredDay>, foods: Food[], settings = defaultSettings()): Store => ({
  version: 1, firstOpenedAt: "2026-08-01T12:00:00.000Z", settings,
  days: { [DAY]: { date: DAY, ...day } }, foods: Object.fromEntries(foods.map((e) => [e.id, e])),
});
const savedSlot = (components: FoodComponent[]): Partial<StoredDay> => ({ itemOverrides: { "meal-2": { baseMealId: null, title: "Snack", components } } });
const stamped = (ids: string[], marks: [string, RuleMark][] = [], settings = defaultSettings()) =>
  new StampedEligibleSet(ids, new Map(marks), foodRulesKey(settings), foodRulesEpoch());
const slot = (store: Store, eligible?: ReadonlySet<string>) => resolveDay(store, DAY, 0, eligible).slots.find((e) => e.slot === "meal-2");
const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const snapLine = (name: string, foodDbId: string | null = null, unit = "cup", state: "raw" | "cooked" = "raw") => ({
  seq: 1, name, foodRefId: null, foodDbId, foodRevisionId: null, quantity: 1, unit, grams: 150, purchaseGrams: 150, state,
});
const sel = (over: Partial<AcceptedRecipeSelection> = {}, flags?: string[]): AcceptedRecipeSelection => ({
  id: "selection", localDate: DAY, slotId: "meal-2", recipeId: "chicken-bowl", recipeRevisionId: "chicken-bowl-v1",
  recipeName: "Chicken bowl", servingFraction: 1, ingredientSnapshot: [snapLine("Rice")],
  nutritionSnapshot: { kcal: known(500), protein: known(40), carbs: known(45), fat: known(15) },
  exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
  ruleMarkEpoch: foodRulesEpoch(), ruleMarkVerdictEpoch: recipeVerdictEpoch(),
  ruleMarkRulesKey: foodRulesKey(flags ? { dietPrefs: { flags } } : defaultSettings()), ruleMark: null, ...over,
});
const mockJson = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));

afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); resetFoodRulesMemoryForTests(); });

describe("current rule marks (F1-F3 & review rounds 3-5)", () => {
  const pb = food("pb", "Peanut butter"), allergy: RuleMark = { verdict: "blocked", reason: "has peanut, which your rules exclude." };

  it("marks saved slots against current rules without re-judging eaten slots (F1)", () => {
    const blocked = slot(storeWith(savedSlot([line("Peanut butter")]), [pb]), stamped([], [["pb", allergy]]));
    expect([blocked?.components.map((p) => p.name), blocked?.meal?.name]).toEqual([["Peanut butter"], "Snack"]);
    expect(blocked?.ruleMark).toEqual({ verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." });
    expect(blocked?.componentRuleMarks).toEqual([blocked?.ruleMark]);
    expect(slot(storeWith(savedSlot([line("Peanut butter")]), [food("pb", "Peanut butter", "avoid")]), stamped(["pb"]))?.ruleMark)
      .toEqual({ verdict: "blocked", reason: "Peanut butter is on your Avoid list." });
    expect(slot(storeWith(savedSlot([line("Peanut butter")]), [pb]), stamped(["pb"]))?.ruleMark).toBeNull();
    expect(slot(storeWith({ ...savedSlot([line("Peanut butter")]), eaten: { "meal-2": "2026-10-06T12:00:00.000Z" } },
      [food("pb", "Peanut butter", "avoid")]), stamped([], [["pb", allergy]])))
      .toMatchObject({ eaten: true, ruleMark: null, componentRuleMarks: [null] });
    const two = storeWith(savedSlot([line("Peanut butter"), line("Mystery bar")]), [pb]);
    expect(slot(two)?.ruleMark?.verdict).toBe("unknown");
    expect(slot(two, stamped(["pb"]))?.componentRuleMarks?.[1]).toMatchObject({ verdict: "unknown" });
    const dup = storeWith(savedSlot([line("Peanut butter")]), [pb, food("pb-2", "Peanut butter, crunchy")]);
    expect([slot(dup, stamped(["pb"]))?.ruleMark?.verdict, slot(dup, stamped(["pb", "pb-2"]))?.ruleMark]).toEqual(["unknown", null]);
    expect(slot(storeWith(savedSlot([line("Mystery bar"), line("Peanut butter")]), [pb]), stamped([], [["pb", allergy]]))?.ruleMark?.verdict).toBe("blocked");
  });

  it("judges accepted recipes, completeness/withdrawn states, local Avoid, and unstamped views (F2)", () => {
    const chicken = recipe({ name: "Chicken bowl", ingredients: [ingredient({ seq: 1, name: "chicken breast" }), ingredient({ seq: 2, name: "rice" })] });
    const meat = { meat: { p: 1, rubricVersion: 1, judgedAt: "2026-10-05" } };
    expect(ruleMarkFromEligibility(recipeEligibility(chicken, { profile: EMPTY_PROFILE }))).toBeNull();
    const vegan = recipeEligibility(chicken, {
      profile: EMPTY_PROFILE, preferenceFlags: ["vegan"], evidenceBySeq: { 1: { facets: meat as never } },
    });
    expect(ruleMarkFromEligibility(vegan)?.reason).toMatch(/chicken breast/i);
    expect(ruleMarkFromEligibility(recipeEligibility(chicken, { profile: EMPTY_PROFILE, preferenceFlags: ["vegan"] }))?.verdict).toBe("blocked");
    const mystery = recipe({ name: "Mystery bowl", ingredients: [ingredient({ seq: 1, name: "house protein" }), ingredient({ seq: 2, name: "rice" })] });
    const mysteryVerdict = recipeEligibility(mystery, {
      profile: EMPTY_PROFILE, preferenceFlags: ["vegan"], evidenceBySeq: { 1: { facets: meat as never } },
    });
    expect(ruleMarkFromEligibility(mysteryVerdict)?.verdict).toBe("unknown");
    expect(ruleMarkFromEligibility({ status: "blocked", reasons: [{ code: "not_published", message: "Superseded." }] }))
      .toEqual({ verdict: "unknown", reason: "This recipe could not be checked against your current food rules. Superseded." });
    for (const r of [{ status: "blocked" as const, reasons: [{ code: "incomplete_ingredient" as const, message: "Check rice." }] },
      { status: "unknown" as const, reasons: [] }, { status: "blocked" as const, reasons: [] },
      recipeEligibility(recipe({ publicationState: "withdrawn" }), { profile: EMPTY_PROFILE })]) expect(ruleMarkFromEligibility(r)?.verdict).toBe("unknown");
    expect(ruleMarkFromEligibility({ status: "blocked", reasons: [{ code: "rights", message: "No rights." }, { code: "avoid_list", message: "Rice is on your Avoid list." }] }))
      .toEqual({ verdict: "blocked", reason: "Rice is on your Avoid list." });
    expect(ruleMarkFromEligibility({ status: "eligible", reasons: [] })).toBeNull();
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [sel()]), new Set<string>())?.ruleMark?.verdict).toBe("unknown");
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [sel({ ruleMark: undefined })]), stamped([]))?.ruleMark?.verdict).toBe("unknown");
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [sel()]), stamped([]))?.ruleMark).toBeNull();
    const mark: RuleMark = { verdict: "blocked", reason: "chicken breast: does not fit your food rules." };
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [sel({ ruleMark: mark })]), stamped([]))).toMatchObject({ ruleMark: mark, meal: { name: "Chicken bowl" } });
    const ov = { itemOverrides: { "meal-2": { baseMealId: "recipe:oats-v1", title: "Oats", components: [line("Oats")] } } };
    expect(slot(storeWith(ov, [food("oats", "Oats")]), stamped(["oats"]))?.ruleMark)
      .toEqual({ verdict: "unknown", reason: "This recipe has not been checked against your current food rules." });
    const withCk = sel({ ingredientSnapshot: [snapLine("Chicken breast", null, "whole")] });
    const eats = withAcceptedRecipeSelections(storeWith({}, [food("ck", "Chicken breast, raw")]), [withCk]);
    expect(slot(eats, stamped(["ck"]))?.ruleMark).toBeNull();
    expect(slot(withAcceptedRecipeSelections(storeWith({}, [food("ck", "Chicken breast, raw", "avoid")]), [withCk]), stamped(["ck"]))?.ruleMark)
      .toEqual({ verdict: "blocked", reason: "Chicken breast is on your Avoid list." });
    expect(slot(eats, stamped([], [["ck", { verdict: "blocked", reason: "has peanut." }]]))?.ruleMark?.verdict).toBe("blocked");
    const withSalmon = sel({ ingredientSnapshot: [snapLine("Canned salmon, pink", "canned-salmon-pink", "can", "cooked")] });
    const view = (foods: Food[]) => {
      const ids = foods.filter((i) => i.status === "eats").map((i) => i.id);
      return slot(withAcceptedRecipeSelections(storeWith({}, foods), [withSalmon]), stamped(ids))?.ruleMark;
    };
    expect([view([food("sa", "Salmon")]), view([food("sa", "Salmon", "avoid")]), view([food("co", "Cod", "avoid")])])
      .toEqual([null, { verdict: "blocked", reason: "Canned salmon, pink is on your Avoid list." }, null]);
  });

  it.each([
    ["rules", { rulesVersion: 8, evidenceVersion: 3 }],
    ["evidence", { rulesVersion: 7, evidenceVersion: 4 }],
  ])("revokes held pass on moved %s token without revoking eligible set", (_n, moved) => {
    resetFoodRulesMemoryForTests();
    noteRulesToken({ rulesVersion: 7, evidenceVersion: 3 }, ACCOUNT);
    const dispatch = vi.fn(); vi.stubGlobal("dispatchEvent", dispatch);
    const held = withAcceptedRecipeSelections(storeWith({}, []), [sel()]), set = stamped([]);
    noteRulesToken({ rulesVersion: 7, evidenceVersion: 3 }, ACCOUNT);
    noteRulesToken({ rulesVersion: 6, evidenceVersion: 3 }, ACCOUNT);
    expect([slot(held, set)?.ruleMark, dispatch.mock.calls.length]).toEqual([null, 0]);
    noteRulesToken(moved, ACCOUNT);
    expect(slot(held, set)?.ruleMark).toEqual({ verdict: "unknown", reason: "Checking against your updated food rules." });
    expect([set.revoked, dispatch.mock.calls.map(([e]) => (e as Event).type)]).toEqual([false, ["recipe-plan-accepted"]]);
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [sel()]), set)?.ruleMark).toBeNull();
    const otherHeld = withAcceptedRecipeSelections(storeWith({}, []), [sel()]);
    noteRulesToken(moved, OTHER_ACCOUNT);
    expect(slot(otherHeld, set)?.ruleMark?.verdict).toBe("unknown");
    const { ruleMarkVerdictEpoch: _drop, ...bare } = sel(); void _drop;
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [bare]), stamped([]))?.ruleMark?.verdict).toBe("unknown");
    noteFoodRulesChanged();
    expect(slot(held, stamped([]))?.ruleMark).toEqual({ verdict: "unknown", reason: "Checking against your updated food rules." });
  });

  it("revokes eligible sets across writes, conflicts, revisions, signatures, and store saves (F3)", async () => {
    const dispatch = vi.fn(); vi.stubGlobal("dispatchEvent", dispatch);
    const h = bindAccount(ACCOUNT), held = Array.from({ length: 12 }, () => stamped(["pb"]));
    noteFoodRulesChanged(); expect(held.every((s) => s.revoked)).toBe(true);
    expect(dispatch.mock.calls.map(([e]) => (e as Event).type)).toEqual(["meal-companion:synced", "recipe-plan-accepted"]);
    const profile = { avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
    for (const status of [409, 200]) {
      const s = stamped(["pb"]);
      mockJson(status === 409 ? { error: "conflict" } : { status: "ok", review: { required: false, candidateAllergens: [], candidateCategories: [], rev: 4 } }, status);
      await submitRuleReview({} as never, 3); expect(s.revoked).toBe(true);
    }
    const c1 = stamped(["pb"]); mockJson({ value: profile, current_rev: 7 }, 409);
    expect((await saveConstraints({} as never, 6)).status).toBe("conflict"); expect(c1.revoked).toBe(true);
    const c2 = stamped(["pb"]); mockJson({ profile, rev: 8 });
    expect((await saveConstraints({} as never, 7)).status).toBe("ok"); expect(c2.revoked).toBe(true);
    const same = stamped(["pb"]); expect(await loadConstraints()).not.toBeNull(); expect(same.revoked).toBe(false);
    noteRulesRevision(20, ACCOUNT); const revCur = stamped(["pb"]); noteRulesRevision(19, ACCOUNT); expect(revCur.revoked).toBe(true);
    const revSame = stamped(["pb"]); noteRulesRevision(20, ACCOUNT); expect(revSame.revoked).toBe(false);
    noteRulesRevision(20, OTHER_ACCOUNT); expect(revSame.revoked).toBe(true);
    const rev31 = stamped(["pb"]); mockJson({ required: false, candidateAllergens: [], candidateCategories: [], rev: 31 });
    await loadRuleReview({ account: h }); expect(rev31.revoked).toBe(true);
    const instance = { profileId: "vegan", source: "user_stated", rules: [] };
    for (const write of [() => confirmProfileInstance(h, "vegan", []), () => confirmFoodPreference(h, "Oats", "prefer"), () => removeProfileInstance(h, "vegan")]) {
      const ok = stamped(["pb"]); mockJson({ instance }); await write(); expect(ok.revoked).toBe(true);
      const cf = stamped(["pb"]); mockJson({ message: "moved" }, 409); await expect(write()).rejects.toThrow(); expect(cf.revoked).toBe(true);
    }
    const answer = (at: string) => mockJson({ instances: [{ profileId: "vegan", source: "user_stated", confirmedAt: at, rules: [] }], catalog: [], legacyProfileIds: [] });
    answer("2026-10-01T00:00:00Z"); await fetchProfileInstances(h);
    const inst = stamped(["pb"]); await fetchProfileInstances(h); expect(inst.revoked).toBe(false);
    answer("2026-10-05T00:00:00Z"); await fetchProfileInstances(h); expect(inst.revoked).toBe(true);
    const sig = stamped([]); noteRulesSignature("profile-instances", "[]", ACCOUNT); expect(sig.revoked).toBe(true);
    const sig2 = stamped([]); noteRulesSignature("profile-instances", "[]", ACCOUNT); expect(sig2.revoked).toBe(false);
    expect(EPOCH_SYNCED_EVENT).toBe(SYNCED_EVENT);
  });

  it("keeps a known block on a saved plan while the diet choices cannot be judged", () => {
    const unjudged = new StampedEligibleSet([], new Map([["pb", allergy]]), UNJUDGED_DIET_FLAGS, foodRulesEpoch());
    const saved = slot(storeWith(savedSlot([line("Peanut butter"), line("Mystery bar"), line("Oat bar")]), [pb, food("oat", "Oat bar")]), unjudged);
    expect(saved?.componentRuleMarks?.map((mark) => mark?.verdict)).toEqual(["blocked", "unknown", "unknown"]);
    const picked = withAcceptedRecipeSelections(storeWith({}, [pb]), [sel({ ingredientSnapshot: [snapLine("Peanut butter")] })]);
    expect(slot(picked, unjudged)?.ruleMark?.verdict).toBe("blocked");
  });

  it("shows a server block on an accepted recipe that came with no rules key and no food record", () => {
    const unjudged = new StampedEligibleSet([], new Map(), UNJUDGED_DIET_FLAGS, foodRulesEpoch());
    const picked = (ruleMark: RuleMark | null) => withAcceptedRecipeSelections(storeWith({}, []),
      [sel({ ingredientSnapshot: [snapLine("Mystery bar")], ruleMark, ruleMarkRulesKey: undefined })]);
    for (const set of [unjudged, undefined]) {
      expect(slot(picked(allergy), set)?.ruleMark).toEqual(allergy);
      expect(slot(picked(null), set)?.ruleMark?.verdict).toBe("unknown");
    }
  });

  it("checks diet flag drift, unjudged snapshots, followPlan recipes, and unflagged eligible answers", async () => {
    vi.stubGlobal("dispatchEvent", vi.fn());
    expect(slot(storeWith(savedSlot([line("Peanut butter")]), [pb], VEGAN), stamped(["pb"]))?.ruleMark?.verdict).toBe("unknown");
    expect(slot(storeWith(savedSlot([line("Peanut butter")]), [pb], VEGAN), stamped(["pb"], [], VEGAN))?.ruleMark).toBeNull();
    expect(foodRulesKey({ dietPrefs: { flags: ["no_nuts", "bogus"] } })).toBe(foodRulesKey({ dietPrefs: { flags: ["no_peanuts"] } }));
    expect([recipeFlagsFrom({ flags: ["no_nuts", "bogus", 3] }), recipeFlagsFrom(null)]).toEqual([["no_peanuts"], []]);
    const ck = snapLine("Chicken breast", null, "whole");
    expect(slot(withAcceptedRecipeSelections(storeWith({}, [], VEGAN), [sel({ ingredientSnapshot: [ck] }, [])]), stamped([], [], VEGAN))?.ruleMark)
      .toEqual({ verdict: "unknown", reason: "Checking against your updated food rules." });
    expect(slot(withAcceptedRecipeSelections(storeWith({}, [], VEGAN), [sel({ ingredientSnapshot: [ck] }, ["vegan"])]), stamped([], [], VEGAN))?.ruleMark).toBeNull();
    const unkeyed = withAcceptedRecipeSelections(
      storeWith({}, [], VEGAN), [sel({ ingredientSnapshot: [ck], ruleMarkRulesKey: undefined })],
    );
    expect(slot(unkeyed, stamped([], [], VEGAN))?.ruleMark?.verdict).toBe("unknown");
    expect(slot(withAcceptedRecipeSelections(storeWith({}, [food("ck", "Chicken breast")]), [sel({ ingredientSnapshot: [ck] })]), stamped([]))?.ruleMark?.verdict).toBe("unknown");
    expect(slot(withAcceptedRecipeSelections(storeWith({}, []), [sel({ ingredientSnapshot: [] })]), stamped([]))?.ruleMark?.verdict).toBe("unknown");
    expect(slot(storeWith({ itemOverrides: { "meal-2": { baseMealId: "recipe:oats-v1", title: "Oats", components: [] } } }, []), stamped([]))?.ruleMark?.verdict).toBe("unknown");
    const pinned = recipe({ ingredients: [ingredient({ seq: 1, name: "beans" })] });
    expect([hasUnjudgedLine(pinned, [{ ...snapLine("beans"), foodRefId: "beans", foodRevisionId: 1 }]),
      hasUnjudgedLine(pinned, [{ ...snapLine("peanuts"), foodRefId: "peanuts", foodRevisionId: 1 }]),
      hasUnjudgedLine(pinned, undefined), hasUnjudgedLine(pinned, [])]).toEqual([false, true, true, true]);
    bindAccount(ACCOUNT); const base = loadStore(); saveStore(base);
    const s1 = stamped([]); saveStore({ ...base, settings: { ...base.settings, shiftMinutes: base.settings.shiftMinutes + 5 } });
    await Promise.resolve(); expect(s1.revoked).toBe(false);
    saveStore({ ...base, settings: { ...base.settings, dietPrefs: { flags: ["vegan"] } } });
    await Promise.resolve(); expect(s1.revoked).toBe(true);
    const s2 = stamped([]);
    saveStore({ ...base, settings: { ...base.settings, dietPrefs: { flags: base.settings.dietPrefs?.flags?.includes("pescatarian") ? [] : ["pescatarian"] } } }, { silent: true });
    await Promise.resolve(); expect(s2.revoked).toBe(true);
    saveStore({ ...base, settings: defaultSettings() }, { silent: true }); await Promise.resolve(); resetFoodRulesMemoryForTests();
    const macros = { kcal: 1800, protein: 120, carbs: 190, fat: 60 };
    const foods = [F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil];
    const settings = { ...defaultSettings(), onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [], ruleReviewReady: true, mealsPerDay: 3,
      activeTargetProfile: { revision: 1, training: macros, rest: macros, pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"];
    const fset = new StampedEligibleSet(foods.map((e) => e.id), new Map(), foodRulesKey(settings), foodRulesEpoch());
    const follow = { itemOverrides: {
      "meal-2": { baseMealId: "recipe:chicken-bowl-v1", title: "Chicken bowl", components: [], followPlan: true, time: "12:30" },
    } };
    expect(slot(storeWith(follow, foods, settings), fset)?.ruleMark?.verdict).toBe("unknown");
    expect(slot(storeWith({ itemOverrides: { "meal-2": { baseMealId: null, components: [], followPlan: true, time: "12:30" } } }, foods, settings), fset)?.ruleMark).toBeNull();
    for (const [body, key] of [[{ selections: [sel()], ruleFlags: ["vegan"] }, foodRulesKey(VEGAN)], [{ selections: [sel()] }, undefined]] as const) {
      mockJson(body); expect((await loadAcceptedRecipeSelections(DAY, DAY))[0].ruleMarkRulesKey).toBe(key);
    }
  });

  it("rejects unflagged eligible answers and revokes flagged answers on rule changes", async () => {
    vi.stubGlobal("dispatchEvent", vi.fn());
    const { loadEligibleLocalFoodIds } = await import("@/lib/foods/eligible-client");
    const h = bindAccount(ACCOUNT), ownFood = food("own", "Peanut butter"), own = { own: ownFood }, store = storeWith(savedSlot([line("Peanut butter")]), [ownFood]);
    mockJson({ eligibleRefIds: [], eligibleFoodIds: ["own"], eligibleCatalogFoodIds: [], excluded: [] });
    const unflagged = await loadEligibleLocalFoodIds(h, own);
    expect([[...unflagged], unflagged.has("own"), slot(store, unflagged)?.ruleMark?.verdict]).toEqual([[], false, "unknown"]);
    mockJson({ eligibleRefIds: [], eligibleFoodIds: [], eligibleCatalogFoodIds: [], excluded: [] });
    expect(slot(store, await loadEligibleLocalFoodIds(h, own))?.ruleMark).toEqual({
      verdict: "unknown", reason: "Peanut butter has not been checked against your current food rules.",
    });
    mockJson({ eligibleRefIds: [], eligibleFoodIds: ["own"], eligibleCatalogFoodIds: [], excluded: [], preferenceFlags: [] });
    const flagged = await loadEligibleLocalFoodIds(h, own);
    expect([slot(store, flagged)?.ruleMark, flagged.has("own")]).toEqual([null, true]);
    noteFoodRulesChanged(); expect(flagged.has("own")).toBe(false);
  });
});
