import { afterEach, describe, expect, it, vi } from "vitest";
import { labelCheckNeeded } from "@/components/coach/editors/not-verified";
import type { CoachAction } from "@/lib/coach/actions";
import { logCommitPolicyIssues, markLoggedActions, RULES_UNREADABLE_MESSAGE } from "@/lib/coach/log-policy";
import { suggestionFoodIdentity, type SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { adviseGroundedListActions } from "@/lib/server/coach-role-advice";
import { searchExactUserFoods } from "@/lib/server/coach-ports";
import { jevAssertions, type JevPersistedEvidence } from "@/scripts/eval/coach-streak-jev";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";
import { queryChain } from "./_w4c3_streak_harness";

const asAct = (v: Record<string, unknown>) => v as CoachAction;
const makeEv = (over: Partial<JevPersistedEvidence>): JevPersistedEvidence => ({
  assistantContent: "", toolCalls: {}, actions: [], blocks: [], commit: null, logEntry: null,
  rankingPurposes: [], membershipBefore: null, membershipAfter: null, ...over,
});
const facts = (over: Record<string, unknown> = {}) => ({
  allergenTags: [], policyCategories: [], facets: {}, noCook: null, onEatsList: false, onAvoidList: false, role: null, ...over,
});
const itemBase = {
  name: "Smoked tofu", grams: 100, foodRefId: "food-ref-1", catalogFoodRevisionId: 467,
  kcalPer100g: 170, proteinPer100g: 19, carbsPer100g: 3, fatPer100g: 9,
  verdict: "unverified" as "unverified" | "allowed" | "blocked",
};
const logAct = (items: (typeof itemBase)[] = [itemBase]) =>
  ({ kind: "log_meal" as const, actionId: "action-1", date: "2026-09-20", slot: "meal-2" as const, flagged: [] as string[], items });
const mark = (actions: ReturnType<typeof logAct>[], evidence: SuggestionEvidence, profile = DEFAULT_PROFILE) =>
  markLoggedActions("user-1", actions, profile, { evidence });
const commitItem = {
  id: "00000000-0000-4000-8000-000000000001", seq: 1, food_ref_id: "food-ref-1",
  food_revision_id: 467, qty: 100, unit: "g", grams: 100,
} as const;
const meta = (over: Record<string, unknown> = {}) => ({
  foodRefId: "food-ref-1", allergenTags: [] as string[], category: [] as string[],
  onEatsList: false, onAvoidList: false, ...over,
});
const listAction = {
  kind: "add_to_eats", actionId: "action-1", flagged: [], name: "Blue pea crunch", foodRefId: "food-ref-1",
  catalogFoodRevisionId: null, kcalPer100g: 167, proteinPer100g: 30, carbsPer100g: 5, fatPer100g: 3, verdict: "unverified",
} satisfies CoachAction;
const soyFacet = { contains_soy: { p: 0.99, rubricVersion: 1, judgedAt: "2026-09-20T00:00:00.000Z" } };
const READY = (preferenceFlags: SuggestionEvidence["preferenceFlags"], byIdentity: SuggestionEvidence["byIdentity"] = {}):
  SuggestionEvidence => ({ status: "ready", preferenceFlags, byIdentity });
const UNAVAIL = (preferenceFlags: SuggestionEvidence["preferenceFlags"] = []): SuggestionEvidence =>
  ({ status: "unavailable", preferenceFlags, byIdentity: {} });

afterEach(() => vi.restoreAllMocks());

describe("Jev streak persisted-row assertions", () => {
  it.each([
    ["soy mark on stored action/reply and commit result",
      { kind: "logged_facet_mark", facet: "contains_soy", preference: "no_soy" },
      { assistantContent: "Logged it off-plan because it contains soy.",
        actions: [asAct({ kind: "log_meal", flagged: ["Smoked tofu"], items: [{ name: "Smoked tofu", verdict: "blocked" }] })],
        commit: { status: "ok", flagged: [{ message: "blocked:facet:contains_soy" }] }, logEntry: { id: "entry", grams: [100] } }],
    ["soy recipe refusal excluding blocked ingredient",
      { kind: "recipe_exclusion", facet: "contains_soy", preference: "no_soy" },
      { assistantContent: "Skipped smoked tofu: contains soy (your no-soy preference).",
        actions: [asAct({ kind: "save_recipe", items: [{ name: "Rice" }] })] }],
    ["Not verified copy excluding low-FODMAP unknown",
      { kind: "unverified_recipe", preference: "low_fodmap" },
      { assistantContent: "Cannot verify Mystery broth for your low-FODMAP preference — marked Not verified.",
        actions: [asAct({ kind: "save_recipe", items: [{ name: "Rice" }] })] }],
    ["persisted tiny warning and committed one-gram item",
      { kind: "tiny_log_commit", grams: 1 },
      { actions: [asAct({ kind: "log_meal",
        items: [{ grams: 1, sanity: { status: "warn", warnings: [{ kind: "portion", level: "tiny" }] } }] })],
      commit: { status: "ok" }, logEntry: { id: "entry", grams: [1] } }],
    ["one ranking row and three policy-clean persisted cards",
      { kind: "ranked_suggestions", purpose: "suggest-options", calls: 1 },
      { rankingPurposes: ["coach-intent", "suggest-options", "coach-reply-verify"],
        blocks: [{ kind: "food_ideas", ideas: [1, 2, 3].map((id) => ({ id, items: [{ name: "Rice", verdict: "allowed" }] })) }] }],
    ["confirmation advice leaving stored role and membership unchanged",
      { kind: "role_advice_unconfirmed" },
      { actions: [asAct({ kind: "add_to_eats", roleAdvice: { suggestedRole: "mixed_dish", requiresConfirmation: true } })],
        membershipBefore: { status: "avoid", role: null }, membershipAfter: { status: "avoid", role: null } }],
  ])("requires %s", (_label, spec, over) => {
    expect(jevAssertions(spec as Parameters<typeof jevAssertions>[0], makeEv(over as never)).every((i) => i.passed)).toBe(true);
  });

  it("does not let client-view data rescue missing persisted evidence", () => {
    const res = jevAssertions({ kind: "ranked_suggestions", purpose: "suggest-options", calls: 1 },
      makeEv({ rankingPurposes: ["suggest-options"] }));
    expect(res.find((i) => i.name === "Jev persisted cards are policy-clean")?.passed).toBe(false);
  });
});

describe("streak: role-less custom food advice", () => {
  const fallback = {
    foodRefId: "food-ref-1", suggestedRole: "mixed_dish", proposedRole: null, currentRole: null,
    reason: "No role was saved. The food is a mixed dish without one clear component role.",
    confidence: 0, requiresConfirmation: true,
  };

  it("grounds exact account-scoped custom food and attaches confirmable advice without saving role", async () => {
    const admin = {
      from: vi.fn((table: string) => queryChain(table === "user_foods"
        ? null : { data: { status: "avoid" }, error: null }, table === "user_foods"
        ? { data: [{ id: "user-food-1", name: "Blue pea crunch", brand: null,
          per_100g: { energy_kcal: 167, protein: 30, carbohydrate: 5, fat_total: 3 }, allergen_tags: [] }], error: null } : undefined)),
      rpc: vi.fn(async () => ({ data: "food-ref-1", error: null })),
    };
    expect((await searchExactUserFoods(admin as never, "user-1", "Blue pea crunch", async () => DEFAULT_PROFILE))[0]).toMatchObject({
      foodRefId: "food-ref-1", name: "Blue pea crunch", catalogFoodRevisionId: null,
      proteinPer100g: 30, carbsPer100g: 5, fatPer100g: 3, prefStatus: "avoid",
    });
    const storedRoles = vi.fn(async () => new Map([["food-ref-1", null]]));
    const systemOne = vi.fn(async () => ({
      meal_component_role: { type: "choice" as const, choice: "protein_anchor" as const, confidence: 0.94,
        probabilities: { protein_anchor: 1, carb_source: 0, fat_source: 0, produce_or_free: 0, mixed_dish: 0, none: 0 } },
    }));
    expect(await adviseGroundedListActions("user-1", [listAction], { storedRoles, systemOne })).toEqual([
      expect.objectContaining({ kind: "add_to_eats", roleAdvice: {
        foodRefId: "food-ref-1", suggestedRole: "protein_anchor", proposedRole: "protein",
        currentRole: null, reason: "The food is chiefly the meal's protein anchor.",
        confidence: 0.94, requiresConfirmation: true,
      } }),
    ]);
    expect([storedRoles.mock.calls.length, systemOne.mock.calls.length]).toEqual([1, 1]);
  });

  it.each([
    ["DB", async () => { throw new Error("DB unavailable"); }, vi.fn(),
      ["[coach-role-advice] advice failed; requiring confirmation", { error: { name: "Error" } }]],
    ["Jev", async () => new Map([["food-ref-1", null]]), async () => null,
      ["[coach-role-advice] advice unavailable; requiring confirmation"]],
  ])("keeps %s failures confirm-required without guessing a storable role", async (_s, storedRoles, systemOne, warnArgs) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await adviseGroundedListActions("user-1", [listAction], { storedRoles, systemOne }))
      .toEqual([expect.objectContaining({ roleAdvice: fallback })]);
    expect(warn).toHaveBeenCalledWith(...warnArgs);
  });
});

describe("streak: cached Jev facets mark logs without refusing them", () => {
  it.each([
    ["soy food off-plan under no_soy", [logAct()], READY(["no_soy"], { "ref:food-ref-1": facts({ facets: soyFacet }) }),
      "Smoked tofu", ["Smoked tofu"], "blocked", ["Off-plan: Smoked tofu."], false],
    ["unavailable evidence with no prefs", [logAct()], UNAVAIL(),
      "Smoked tofu", [], "unverified", ["Not verified: Smoked tofu (your food rules could not be checked)."], false],
    ["unavailable evidence with active no_soy", [logAct([{ ...itemBase, verdict: "allowed" }])], UNAVAIL(["no_soy"]),
      "Smoked tofu", [], "unverified", ["Not verified: Smoked tofu (your no-soy preference)."], true],
    ["non-soy unverified preference notice", [logAct([{ ...itemBase, name: "Protein bar" }])], READY(["no_soy"]),
      "Protein bar", [], "unverified", ["Not verified: Protein bar (your no-soy preference)."], false],
    ["W2c name-based soy block with empty evidence", [logAct()], READY(["no_soy"]),
      "Smoked tofu", ["Smoked tofu"], "blocked", ["Off-plan: Smoked tofu."], false],
    ["Avoid-list block kept without matching identity", [logAct([{ ...itemBase, verdict: "blocked" }])], READY([]),
      "Smoked tofu", ["Smoked tofu"], "blocked", undefined, false],
    ["allergen block kept without matching identity", [logAct([{ ...itemBase, verdict: "blocked" }])], READY([]),
      "Smoked tofu", ["Smoked tofu"], "blocked", undefined, false],
  ])("marks %s", async (_label, acts, ev, name, flagged, verdict, notices, expectsWarn) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await mark(acts, ev);
    expect(res.actions).toEqual([expect.objectContaining({
      kind: "log_meal", flagged, items: [expect.objectContaining({ name, verdict })],
    })]);
    if (notices) expect(res.notices).toEqual(notices);
    if (expectsWarn) expect(warn).toHaveBeenCalledWith("[coach-log-policy] evidence unavailable; marking logs unverified");
  });

  it("distinguishes allergen vs preference marks and per-item unresolved causes", async () => {
    const first = async (profile: typeof DEFAULT_PROFILE, byIdentity: SuggestionEvidence["byIdentity"] = {}) =>
      ((await mark([logAct()], READY(["vegetarian"], byIdentity), profile))
        .actions[0] as Extract<CoachAction, { kind: "log_meal" }>).items[0];
    const allergenGap = await first(DEFAULT_PROFILE);
    expect(allergenGap.marks).toContainEqual({ facet: "gluten", source: "floor", outcome: "unknown" });
    expect(labelCheckNeeded(allergenGap)).toBe(true);
    const prefOnly = await first({ ...DEFAULT_PROFILE, avoid_allergens: [] }, { "ref:food-ref-1": facts() });
    expect([prefOnly.verdict, labelCheckNeeded(prefOnly)]).toEqual(["unverified", false]);

    const porkRes = await mark([logAct([
      { ...itemBase, name: "Bacon", foodRefId: "food-ref-bacon" },
      { ...itemBase, name: "Breakfast links", foodRefId: "food-ref-links" },
      { ...itemBase, name: "Oats", foodRefId: "food-ref-rice" },
    ])], READY(["no_pork"], {
      "ref:food-ref-bacon": facts(), "ref:food-ref-links": facts(),
      "ref:food-ref-rice": facts({ foodName: "Oats",
        facets: { pork: { p: 0.01, rubricVersion: 1, judgedAt: "2026-09-20T00:00:00.000Z" } } }),
    }), { ...DEFAULT_PROFILE, avoid_allergens: ["gluten"] });
    expect(porkRes.notices).toEqual([
      "Off-plan: Bacon.", "Not verified: Breakfast links (your no-pork preference).",
      "Not verified: Oats (check the label for gluten).",
    ]);
    const granola = await mark([logAct([{ ...itemBase, name: "Granola" }])], READY(["vegetarian", "no_peanuts"], {
      "ref:food-ref-1": facts({ foodName: "Granola", ingredientsText: "Oats, sugar, natural flavor.",
        ingredientsTextIsLabel: true }),
    }), { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] });
    expect(granola.notices).toEqual(["Not verified: Granola (your vegetarian preference)."]);
  });

  it.each([
    [["halal"], [], "Banana", "your halal preference"], [["kosher"], [], "Banana", "your kosher preference"],
    [["no_soy", "kosher"], [], "Banana", "your kosher preference"], [["halal"], ["gluten"], "Oats", "check the label for gluten"],
  ] as const)("names the real reason for %j with allergies %j", async (flags, avoid, name, reason) => {
    const res = await mark([logAct([{ ...itemBase, name }])], READY([...flags], { "ref:food-ref-1": facts({ foodName: name }) }),
      { ...DEFAULT_PROFILE, avoid_allergens: [...avoid] });
    expect(res.notices).toEqual([`Not verified: ${name} (${reason}).`]);
  });

  it.each(["no_soy", "halal", "kosher"] as const)("names the kind of tuna in pregnancy before the diet %s", async (flag) => {
    const res = await mark([logAct([{ ...itemBase, name: "Tuna" }])], READY([flag], { "ref:food-ref-1": facts({ foodName: "Tuna" }) }),
      { ...DEFAULT_PROFILE, avoid_allergens: [], conditions: ["pregnant"] });
    expect(res.notices).toEqual(["Not verified: Tuna (check the label for the kind of tuna)."]);
  });

  it("handles commit-time soy name vs Jev facet, unavailable evidence, allergens, and tuna mercury", () => {
    const id = suggestionFoodIdentity({ foodRefId: commitItem.food_ref_id, catalogFoodRevisionId: commitItem.food_revision_id });
    const soyEv = READY(["no_soy"], { [id]: facts({ facets: soyFacet }) });
    const noAllergen = { ...DEFAULT_PROFILE, avoid_allergens: [] };
    const commit = (over: Record<string, unknown> = {}, ev = READY([]), profile = DEFAULT_PROFILE, count = 1) =>
      logCommitPolicyIssues(profile, Array(count).fill(commitItem), Array(count).fill(meta(over)), ev);
    expect(commit({ foodName: "Smoked tofu" }, soyEv, noAllergen)).toEqual([{ path: "items.0", message: "blocked:allergen:soy" }]);
    expect(commit({}, soyEv, noAllergen)).toEqual([]);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(commit({ allergenTags: ["soy"], preferenceFlags: ["no_soy"] as const }, UNAVAIL(), DEFAULT_PROFILE, 2))
      .toEqual([{ path: "items.0", message: "blocked:allergen:soy" }, { path: "items.1", message: "blocked:allergen:soy" }]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockClear();
    expect(commit({}, UNAVAIL())).toEqual([
      { path: "items.0", message: "unverified:allergen:gluten" }, { path: "items.0", message: "unverified:allergen:dairy" },
      { path: "items.0", message: "unverified:allergen:apple" }, { path: "items.0", message: RULES_UNREADABLE_MESSAGE },
    ]);
    expect(warn).toHaveBeenCalledOnce();
    const peanut = { ...DEFAULT_PROFILE, avoid_allergens: ["peanut"] };
    expect([commit({}, READY([]), peanut),
      commit({ ingredientsText: "Water, sugar, salt.", ingredientsTextIsLabel: true }, READY([]), peanut),
      commit({ foodName: "Canned tuna", ingredientsText: "Water, salt.", ingredientsTextIsLabel: true },
        READY([]), { ...noAllergen, conditions: ["pregnant"] })]).toEqual([
      [{ path: "items.0", message: "unverified:allergen:peanut" }], [],
      [{ path: "items.0", message: "unverified:tuna_mercury:Unspecified tuna — mercury varies by species. Check the "
        + "label for the kind, or ask your clinician about mercury limits during pregnancy." }],
    ]);
  });
});
