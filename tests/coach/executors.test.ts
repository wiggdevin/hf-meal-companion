import { describe, expect, it, vi } from "vitest";
import { groundActions, type CoachActionInput } from "@/lib/coach/actions";
import { usualServing } from "@/lib/coach/actions/ground-kit";
import { makeExecutors } from "@/lib/coach/executors";
import { detectFoodPreference } from "@/lib/coach/food-preference-detect";
import { groundAndExpandActions } from "@/lib/coach/ground";
import { checkItem } from "@/lib/coach/policy";
import { portionBand } from "@/lib/coach/portion-bands";
import { TOOL_NAMES } from "@/lib/coach/registry";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { buildFoodPreferenceRule, foodNamedFacet, FOOD_PREFERENCE_PROFILE_ID, normalizeFoodName }
  from "@/lib/policy/profiles/food-preference-rule";
import { profileFacetOutcome } from "@/lib/policy/profiles/hard-rules";
import { facetsForFood } from "@/lib/policy/profiles/rank-context";
import { rankFoods } from "@/lib/policy/profiles/rank-foods";
import { isActiveHardRule, ruleId, type ProfileInstance, type RuleItem } from "@/lib/policy/profiles/types";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

const REF = (s: string) => `3f1b1a2c-0000-4000-8000-0000000000${s}`;
const mkPorts = () => ({
  dayTotals: vi.fn(async (_u: string, d: string) => ({ local_date: d, nutrients: [] })),
  weekTotals: vi.fn(async () => []), activeTargets: vi.fn(async () => ({ kcal_train: 2200 })),
  latestEstimate: vi.fn(async () => ({ status: "burn_in", tdeeKcal: null })),
  searchFoods: vi.fn(async (_u: string, q: string) => [{ foodRefId: REF("0a"), name: q, brand: null,
    kcalPer100g: 130, prefStatus: "eats" as const }]),
  getConstraints: vi.fn(async () => ({ avoid_allergens: ["gluten"] })),
  recentGut: vi.fn(async () => [{ local_date: "2026-09-10", state: "iffy", note: "raw onion" }]),
  dayPlan: vi.fn(async () => ({ slots: [] })), recipes: vi.fn(async () => []),
  compose: vi.fn(async () => ({ wish: "", slot: null, items: [], flagged: [], fitsTarget: false,
    totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, target: { kcal: 0, protein: 0, carbs: 0, fat: 0 } })),
  suggest: vi.fn(async () => []), dayEntries: vi.fn(async () => []), bodyDays: vi.fn(async () => ({ days: [] })), training: vi.fn(async () => ({ workouts: [], routines: [] })), shopping: vi.fn(async () => ({ list: null, pantry: [] })), newDraftId: () => "draft-1",
  lookup: vi.fn(async (_u: string, subject: string) => ({ ok: true as const, subject, resolvedName: subject,
    foodRefId: null, brand: null, answer: "", sources: [], webSearchQueries: 0,
    evidence: { level: "no_evidence" as const, labelComplete: false } })),
});

describe("makeExecutors", () => {
  it("matches registry, binds closure userId, applies defaults, drafts in memory, and passes allergenTags", async () => {
    const p = mkPorts(); const e = makeExecutors(p);
    expect(Object.keys(e).sort()).toEqual([...TOOL_NAMES].sort());
    await e.get_day("user-a", { date: "2026-09-11", userId: "user-b" });
    expect(p.dayTotals).toHaveBeenCalledWith("user-a", "2026-09-11");
    await e.suggest_options("user-a", { kind: "snack", count: 5, fitRemaining: true });
    expect(p.suggest).toHaveBeenCalledWith("user-a", { kind: "snack", count: 5, fitRemaining: true });
    await e.get_recent_gut_log("user-a", {}); expect(p.recentGut).toHaveBeenCalledWith("user-a", 14);
    await e.search_foods("user-a", { query: "rice" }); expect(p.searchFoods).toHaveBeenCalledWith("user-a", "rice", 5);
    const ok = await e.draft_log_entry("user-a", { slot: "meal-2", items: [{ name: "white rice", grams: 150 }] }) as
      { draft: { draftId: string; items: unknown[] }; dropped: string[] };
    expect(ok.draft.draftId).toBe("draft-1"); expect(ok.draft.items).toHaveLength(1); expect(ok.dropped).toEqual([]);
    expect(Object.keys(p)).not.toContain("commit");
    p.searchFoods = vi.fn(async () => []);
    expect(await e.draft_log_entry("user-a", { slot: "meal-1", items: [{ name: "unicorn steak", grams: 100 }] }))
      .toEqual({ draft: null, dropped: ["unicorn steak"] });
    const hits = await makeExecutors({ ...mkPorts(), searchFoods: vi.fn(async (_u: string, q: string) => [{
      foodRefId: REF("0c"), name: q, brand: null, kcalPer100g: null, prefStatus: null, allergenTags: ["dairy"], category: null,
    }]) }).search_foods("user-a", { query: "cheese" }) as { name: string; allergenTags: string[] | null }[];
    expect(hits[0]).toMatchObject({ name: "cheese", allergenTags: ["dairy"] });
  });
});

describe("action grounding, multi-day expansion, concentrates, and cooked oatmeal", () => {
  const powder = { foodRefId: REF("31"), name: "Beverages, nutritional shake mix, high protein, powder", brand: null,
    catalogFoodRevisionId: 7139, kcalPer100g: 392, proteinPer100g: 53.57, carbsPer100g: 20.38,
    fatPer100g: 10.71, prefStatus: null, portionGrams: 10, portionLabel: "1 tbsp" };
  const cookedOat = { foodRefId: REF("31"), name: "Oatmeal, cooked with water", brand: null, catalogFoodRevisionId: 31,
    kcalPer100g: 71, prefStatus: "eats" as const, allergenTags: [], category: [], portionGrams: null, portionLabel: null };
  const melon = { foodRefId: REF("11"), name: "Watermelon, raw", brand: null, catalogFoodRevisionId: 7,
    kcalPer100g: 30, proteinPer100g: 0.6, carbsPer100g: 7.6, fatPer100g: 0.2, prefStatus: "avoid" as const };
  const eggs = { foodRefId: REF("21"), name: "Eggs", brand: null, catalogFoodRevisionId: 7,
    kcalPer100g: 143, proteinPer100g: 13, carbsPer100g: 0.7, fatPer100g: 9.5, prefStatus: "eats" as const };
  const setMeal = (items: { name: string; grams?: number }[], from = "2026-09-22",
    slot: "meal-1" | "meal-2" | "meal-3" | "meal-4" | "meal-5" | "meal-6" = "meal-1", title = "Protein shake") =>
    [{ kind: "set_slot_meal" as const, from, slot, title, items }];

  it("passes non-food families through, grounds eats/avoid actions, and expands calendar ranges", async () => {
    const searchFoods = vi.fn();
    const inputs: CoachActionInput[] = [
      { kind: "shift_schedule", date: "2026-09-19", minutes: 30, scope: "remaining" },
      { kind: "log_water", date: "2026-09-19", ml: 480 }, { kind: "log_weight", date: "2026-09-19", kg: 58.1 },
      { kind: "update_profile", birthYear: 1992 }, { kind: "set_targets", dayType: "training", kcal: 2300 },
    ];
    expect(await groundActions("u1", inputs, TEST_PROFILE, { searchFoods, newActionId: () => "action-id" }))
      .toEqual({ clarifications: [], actions: inputs.map((i) => ({ ...i, actionId: "action-id", flagged: [] })) });
    expect(searchFoods).not.toHaveBeenCalled();
    const sameNameRefIds = vi.fn(async () => [REF("11"), REF("12"), REF("13")]);
    const eats = await groundActions("u1", [{ kind: "add_to_eats", name: "watermelon" }], TEST_PROFILE,
      { searchFoods: vi.fn(async () => [melon]), sameNameRefIds, newActionId: () => "action-id" });
    expect(eats.clarifications).toEqual([]);
    expect(eats.actions[0]).toMatchObject({ kind: "add_to_eats", name: "Watermelon, raw", foodRefId: REF("11"),
      alsoFoodRefIds: [REF("12"), REF("13")] });
    expect(sameNameRefIds).toHaveBeenCalledWith("u1", "Watermelon, raw");
    expect((await groundActions("u1", [{ kind: "remove_from_eats", name: "watermelon" }], TEST_PROFILE,
      { searchFoods: vi.fn(async () => [melon]), newActionId: () => "action-id" })).actions[0])
      .toMatchObject({ kind: "remove_from_eats", flagged: [] });

    const eggSearch = vi.fn(async () => [eggs]);
    const expand = (over: Record<string, unknown>) => groundAndExpandActions("u1",
      [{ kind: "set_slot_meal", from: "2026-09-20", slot: "meal-1", title: "Eggs", items: [{ name: "eggs", grams: 200 }], ...over }],
      TEST_PROFILE, { searchFoods: eggSearch, newActionId: () => "action-id" });
    const month = await expand({ through: "2026-10-20" });
    expect(month.clarifications).toEqual([]); expect(month.actions).toHaveLength(1);
    expect(month.actions[0]).toMatchObject({ kind: "set_slot_meal", from: "2026-09-20", through: "2026-10-20",
      dates: expect.arrayContaining(["2026-09-20", "2026-10-20"]) });
    expect(month.actions[0].kind === "set_slot_meal" && month.actions[0].dates).toHaveLength(31);
    expect(eggSearch).toHaveBeenCalledOnce();
    expect(await expand({ through: "2026-10-21", weekdays: [1] })).toEqual({ actions: [],
      clarifications: ["I can plan at most 31 calendar days at once. Shorten the range and try again."] });
    expect((await expand({ through: "2026-10-03", weekdays: [1, 2, 3, 4, 5] })).actions[0]).toMatchObject({
      dates: ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25",
        "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"] });
    expect((await expand({ through: "2026-09-26", weekdays: [3] })).actions[0], "one match is one day").toMatchObject({ date: "2026-09-23", from: "2026-09-23", through: "2026-09-23", dates: ["2026-09-23"] });
    expect((await expand({ from: "2026-10-31", through: "2026-11-02" })).actions[0])
      .toMatchObject({ dates: ["2026-10-31", "2026-11-01", "2026-11-02"] });
    expect((await expand({ from: "2026-12-31", through: "2027-01-02" })).actions[0])
      .toMatchObject({ dates: ["2026-12-31", "2027-01-01", "2027-01-02"] });
  });

  it("clarifies oversized concentrates, strips junk portion ids, and applies cooked oatmeal fallbacks", async () => {
    const eas = "Nutritional powder mix (EAS Whey Protein Powder)";
    for (const [hit, name, g, note] of [
      [powder, "Protein shake", 300, `300 g of ${powder.name} is 30 portions of 1 tbsp (10 g)`],
      [{ ...powder, name: eas, portionLabel: "1 tablespoon 21000" }, "Protein shake", 62,
        `62 g of ${eas} is 6 portions of 1 tablespoon (10 g)`],
      [{ ...powder, portionLabel: "90210" }, "Protein shake", 300, `300 g of ${powder.name} is 30 portions of 10 g`],
    ] as const) {
      expect(await groundActions("u1", setMeal([{ name, grams: g }]), TEST_PROFILE,
        { searchFoods: vi.fn(async () => [hit]), newActionId: () => "a" })).toEqual({
        actions: [], clarifications: [`${note} — how much of it, or which ingredients make the shake?`] });
    }
    expect((await groundActions("u1", setMeal([{ name: "protein powder", grams: 30 }]), TEST_PROFILE,
      { searchFoods: vi.fn(async () => [powder]), newActionId: () => "a" })).actions[0])
      .toMatchObject({ kind: "set_slot_meal", items: [{ grams: 30 }] });
    const rice = { ...powder, name: "Rice, white, cooked", kcalPer100g: 130, portionGrams: 12, portionLabel: "1 tbsp" };
    expect(await groundActions("u1", setMeal([{ name: "rice", grams: 160 }], "2026-09-22", "meal-2", "Rice"),
      TEST_PROFILE, { searchFoods: vi.fn(async () => [rice]), newActionId: () => "a" }))
      .toMatchObject({ clarifications: [], actions: [expect.anything()] });

    for (const name of ["Oatmeal, cooked", "Oatmeal, cooked with water", "Cooked oatmeal", "Oats, cooked",
      "Cereals, oats, regular and quick, unenriched, cooked with water (includes boiling and microwaving), without salt"]) {
      expect(portionBand(name, "starch").typical).toBe(235);
      expect(usualServing({ name, kcalPer100g: 71 })).toBe(235);
    }
    for (const name of ["Oats, rolled", "Oatmeal, dry", "Oatmeal, raw", "Oatmeal, uncooked",
      "Oatmeal, cooked and dry", "Oatmeal cookies, cooked", "Cooked oatmeal bar", "Instant oatmeal mix, cooked",
      "Cereals, oats, instant, prepared with water", "Oatmeal, cooked, raw", "Oatmeal, cooked, powder",
      "Oatmeal cake, cooked", "Oatmeal muffin, cooked", "Oatmeal dessert, cooked"]) {
      expect(portionBand(name, "starch").typical).toBe(50);
    }
    expect(portionBand("Oatmeal, cooked with milk", "starch").typical).toBe(250);
    expect(portionBand("Oatmeal, cooked with yogurt", "starch").typical).toBe(200);
    expect(portionBand("Oatmeal granola, cooked", "starch").typical).toBe(45);
    expect(usualServing({ name: cookedOat.name, kcalPer100g: 400 })).toBe(100);
    for (const [grams, portion, expected] of [[undefined, null, 235], [70, null, 70], [undefined, 180, 180]] as const) {
      const res = await groundActions("u", setMeal([{ name: "oatmeal", ...(grams ? { grams } : {}) }],
        "2026-11-15", "meal-1", "Oatmeal"), EMPTY_PROFILE, {
        searchFoods: vi.fn(async () => [{ ...cookedOat, portionGrams: portion }]), newActionId: () => "a" });
      expect(res.actions).toMatchObject([{ kind: "set_slot_meal", items: [{ grams: expected }] }]);
      expect(res.clarifications).toEqual([]);
    }
  });
});

describe("food preference detection, soft rules, facets, and ranking", () => {
  const NOW = new Date("2026-09-24T00:00:00.000Z");
  const prefRule = (foodName: string, strength: "avoid" | "prefer", confirmed = true): RuleItem => ({
    ...buildFoodPreferenceRule({ foodName, strength, confirmedAt: NOW.toISOString() }),
    ...(confirmed ? { confirmation: "confirmed" as const } : {}),
  });
  const inst = (rule: RuleItem): ProfileInstance => ({
    profileId: FOOD_PREFERENCE_PROFILE_ID, source: "user_stated", confirmedAt: NOW.toISOString(), rules: [rule], options: {},
  });

  it("detects preferences, enforces soft normalized rules, matches facets, ranks without blocking", () => {
    for (const [text, expected] of [
      ["I hate cilantro, it ruins everything.", { foodName: "cilantro", strength: "avoid" }],
      ["I love salmon for dinner.", { foodName: "salmon", strength: "prefer" }],
      ["I don't like broccoli", { foodName: "broccoli", strength: "avoid" }],
      ["I can't stand mushrooms", { foodName: "mushrooms", strength: "avoid" }],
      ["I hate cilantro but I love salmon", { foodName: "cilantro", strength: "avoid" }],
      ["What should I eat for lunch today?", null],
    ] as const) expect(detectFoodPreference(text)).toEqual(expected);
    expect(prefRule("Cilantro", "avoid", false)).toMatchObject({ strength: "avoid", hardBasis: null,
      facet: "food_named:cilantro", profileId: FOOD_PREFERENCE_PROFILE_ID, confirmation: "unconfirmed" });
    expect(normalizeFoodName("  Cilantro  ")).toBe("cilantro");
    expect(foodNamedFacet("Cilantro")).toBe("food_named:cilantro");
    expect(isActiveHardRule(prefRule("cilantro", "avoid"), NOW)).toBe(false);
    expect(profileFacetOutcome("food_named:salmon", { foodName: "Grilled salmon fillet" })).toBe("present");
    expect(profileFacetOutcome("food_named:salmon", { foodName: "Salmonella test kit" })).toBe("unknown");
    expect(profileFacetOutcome("food_named:salmon", { foodName: "Chicken breast" })).toBe("unknown");
    expect(profileFacetOutcome("food_named:cilantro",
      { foodName: "Salsa verde", ingredientsText: "tomatillo, onion, cilantro, lime" })).toBe("present");
    const avoid = prefRule("cilantro", "avoid");
    expect(rankFoods([inst(avoid)], facetsForFood([inst(avoid)], { foodName: "Cilantro lime rice" }))).toEqual({
      score: -5, reasons: [{ profileId: FOOD_PREFERENCE_PROFILE_ID, facet: "food_named:cilantro", strength: "avoid", weight: -5 }] });
    const prefer = prefRule("salmon", "prefer");
    expect(rankFoods([inst(prefer)], facetsForFood([inst(prefer)], { foodName: "Grilled salmon" })).score).toBeGreaterThan(0);
    const draft = prefRule("cilantro", "avoid", false);
    expect(rankFoods([inst(draft)], facetsForFood([inst(draft)], { foodName: "Cilantro lime rice" })))
      .toEqual({ score: 0, reasons: [] });
    expect(checkItem({ foodRefId: null, name: "Cilantro lime rice", grams: 200, allergenTags: [], category: [],
      onEatsList: true, onAvoidList: false }, TEST_PROFILE).verdict).not.toBe("blocked");
    const explicit = inst({ id: ruleId(FOOD_PREFERENCE_PROFILE_ID, "food_named:salmon"),
      profileId: FOOD_PREFERENCE_PROFILE_ID, facet: "food_named:salmon", strength: "prefer",
      hardBasis: null, evidenceStrength: "user_rule", confirmation: "confirmed", expiresAt: null });
    expect(facetsForFood([explicit], { foodName: "Grilled salmon" })).toEqual({ "food_named:salmon": "present" });
  });
});
