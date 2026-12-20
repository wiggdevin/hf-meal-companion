import { beforeEach, describe, expect, it, vi } from "vitest";
import { groundActions, type CoachAction } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { withFavorClearance } from "@/lib/coach/eats-clearance";
import { makeExecutors, type ExecutorPorts, type FoodHit } from "@/lib/coach/executors";
import { hydrateFoodSearch } from "@/lib/coach/blocks/hydrate-food-search";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { ruleId, type RuleItem } from "@/lib/policy/profiles/types";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { applyGroundedActionPolicies } from "@/lib/server/coach-role-advice";

const mocks = vi.hoisted(() => ({ evidence: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: mocks.evidence,
}));
vi.mock("@/lib/coach/role-advice", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/role-advice")>()), adviseMealComponentRole: vi.fn(async () => null),
}));
const admin = { from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) }) } as never;
const REF = "11111111-1111-4111-8111-111111111111";
const row = { foodRefId: REF, catalogFoodRevisionId: 1, verdict: "allowed" as const,
  kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 };
const pork: RuleItem = { id: ruleId("p", "pork"), profileId: "p", facet: "pork", strength: "never",
  hardBasis: "religious", evidenceStrength: null, confirmation: "confirmed", expiresAt: null };
const profile = (avoid: string[] = []): ConstraintProfile => ({ avoid_allergens: [], avoid_food_ref_ids: avoid,
  banned_categories: [], conditions: [], profileRules: { items: [pork], asOf: new Date("2026-12-08T12:00:00Z") },
} as unknown as ConstraintProfile);
const UNREAD: SuggestionEvidence = { status: "unavailable", preferenceFlags: [], byIdentity: {} };
const ev = (foodName: string, over: { onAvoidList?: boolean; onEatsList?: boolean;
  allergenEvidence?: Record<string, unknown> } = {}): SuggestionEvidence => ({
  status: "ready", preferenceFlags: [], byIdentity: { [`ref:${REF}`]: { allergenTags: [], allergenEvidence: {},
    checkedAllergens: [], ingredientsText: null, foodName, foodBrand: null, policyCategories: [], facets: {},
    noCook: null, onEatsList: false, onAvoidList: false, role: null, ...over } },
} as SuggestionEvidence);
const favored = async (name: string, account: ConstraintProfile) => (await groundActions("synthetic-user",
  [{ kind: "add_to_eats", name }], account, { sameNameRefIds: async () => [REF], newActionId: () => "favor-1",
    searchFoods: async () => [{ ...row, name, brand: null, prefStatus: null, allergenTags: [], category: [] }] } as never)).actions;
const applyEv = async (name: string, account: ConstraintProfile, mockEv: SuggestionEvidence, over?: Partial<CoachAction>) => {
  const actions = await favored(name, account);
  mocks.evidence.mockResolvedValue(mockEv);
  return applyGroundedActionPolicies(admin, "synthetic-user", over ? [{ ...actions[0], ...over } as CoachAction] : actions, account);
};
beforeEach(() => { mocks.evidence.mockReset(); });

describe("Favored marks and search cards cleared by full policy", () => {
  const PORK_MSG = "I didn't mark Pork bacon, cooked Favored — it goes against your food rules.";
  const UNREAD_MSG = "I couldn't check Rice, white, cooked against your food rules, so I didn't mark it Favored. Try again in a moment.";

  it("refuses rule violations/unread evidence, gates Avoid/unsettled/held allergens, and allows plain foods", async () => {
    const pre = await favored("Pork bacon, cooked", profile());
    expect(pre[0]).toMatchObject({ kind: "add_to_eats", verdict: "allowed" });
    mocks.evidence.mockResolvedValue(ev("Pork bacon, cooked"));
    expect(await applyGroundedActionPolicies(admin, "synthetic-user", pre, profile()))
      .toMatchObject({ actions: [], recipeRefusals: [PORK_MSG] });
    for (const acc of [profile(), profile([REF])]) {
      expect(await applyEv("Rice, white, cooked", acc, UNREAD)).toMatchObject({ actions: [], recipeRefusals: [UNREAD_MSG] });
      expect(await applyEv("Pork bacon, cooked", acc, UNREAD)).toMatchObject({ actions: [], recipeRefusals: [PORK_MSG] });
    }
    expect((await applyEv("Rice, white, cooked", profile(), ev("Rice, white, cooked"), { verdict: "blocked" })).actions).toEqual([]);

    const house = await applyEv("House special", profile(), ev("House special"));
    expect(house.actions[0]).toMatchObject({ verdict: "unverified" }); expect(needsConfirmation(house.actions[0])).toBe(true);
    const avoid = await applyEv("Rice, white, cooked", profile([REF]), ev("Rice, white, cooked", { onAvoidList: true }));
    expect(avoid.actions[0]).toMatchObject({ verdict: "blocked" }); expect(needsConfirmation(avoid.actions[0])).toBe(true);
    expect(avoid.recipeRefusals).toEqual([]);
    const plain = await applyEv("Rice, white, cooked", profile(), ev("Rice, white, cooked"));
    expect(plain.actions[0]).toMatchObject({ verdict: "allowed" }); expect(needsConfirmation(plain.actions[0])).toBe(false);
    expect(evaluatePolicy(profile(), { foodRefId: REF, foodName: "Pork bacon, cooked", allergenTags: [], category: [],
      onEatsList: true, onAvoidList: false, profileRules: profile().profileRules,
      facetAction: "exclude", facets: {} } as never).verdict).toBe("blocked");

    const held = { peanut: { level: "listed", labelComplete: false, held: true } };
    const acc = { ...profile(), avoid_allergens: ["peanut"] } as ConstraintProfile;
    const first = await applyEv("Rice, white, cooked", acc, ev("Rice, white, cooked", { allergenEvidence: held }));
    expect(first.actions[0]).toMatchObject({ verdict: "unverified" }); expect(needsConfirmation(first.actions[0])).toBe(true);
    expect((await applyEv("Rice, white, cooked", acc,
      ev("Rice, white, cooked", { allergenEvidence: held, onEatsList: true }))).actions[0]).toMatchObject({ verdict: "unverified" });
  });

  it("carries clearance onto search cards, skips non-eats searches, and leaves unwired rows alone", async () => {
    const favorOf = async (name: string, mockEv: SuggestionEvidence, over: {
      account?: ConstraintProfile | Error; hit?: Partial<FoodHit>; intent?: string } = {}) => {
      mocks.evidence.mockResolvedValue(mockEv);
      const account = over.account ?? profile();
      const hit = { ...row, name, brand: null, prefStatus: null, allergenTags: [], category: [], ...over.hit };
      const hits = await makeExecutors({
        searchFoods: async () => [hit],
        clearFavors: (uid: string, list: FoodHit[], rules: unknown) => withFavorClearance(uid, list, rules as ConstraintProfile | null),
        getConstraints: async () => { if (account instanceof Error) throw account; return account; },
      } as unknown as ExecutorPorts).search_foods("synthetic-user", { query: name, intent: over.intent ?? "eats" }) as FoodHit[];
      return hydrateFoodSearch("s", { query: name, intent: "eats" }, hits, profile())?.results[0].favor;
    };
    const cases: [string, SuggestionEvidence, { account?: ConstraintProfile | Error; hit?: Partial<FoodHit> }, unknown][] = [
      ["Pork bacon, cooked", ev("Pork bacon, cooked"), {}, "refused"],
      ["Pork bacon, cooked", ev("Pork bacon, cooked", { onAvoidList: true }),
        { account: profile([REF]), hit: { prefStatus: "avoid" } }, "refused"],
      ["Rice, white, cooked", ev("Rice, white, cooked", { onAvoidList: true }), { account: profile([REF]) }, "avoid"],
      ["Rice, white, cooked", UNREAD, { hit: { prefStatus: "avoid" } }, undefined],
      ["Pork bacon, cooked", UNREAD, {}, "refused"],
      ["Pork bacon, cooked", UNREAD, { account: profile([REF]), hit: { prefStatus: "avoid" } }, "refused"],
      ["Trail mix", UNREAD, { hit: { allergenTags: ["peanut"] },
        account: { ...profile(), avoid_allergens: ["peanut"] } as ConstraintProfile }, "refused"],
      ["Rice, white, cooked", UNREAD, {}, undefined],
      ["Rice, white, cooked", UNREAD, { account: new Error("settings down") }, undefined],
      ["Rice, white, cooked", ev("Rice, white, cooked"), {}, "allowed"],
    ];
    for (const [name, mockEv, over, expected] of cases) expect(await favorOf(name, mockEv, over)).toBe(expected);
    const bare = { ...row, name: "Rice", brand: null, prefStatus: null } as FoodHit;
    expect((await makeExecutors({ searchFoods: async () => [bare] } as unknown as ExecutorPorts)
      .search_foods("synthetic-user", { query: "rice", intent: "eats" }) as FoodHit[])[0].favor).toBeUndefined();
    mocks.evidence.mockClear();
    expect(await favorOf("Rice, white, cooked", ev("Rice, white, cooked"), { intent: "browse" })).toBeUndefined();
    expect(mocks.evidence).not.toHaveBeenCalled();
  });
});
