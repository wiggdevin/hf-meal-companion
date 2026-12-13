/**
 * F-119 (owner decision 2026-12-08; review BLOCK 2): a Favored mark is cleared by the full policy,
 * not grounding's pre-check. A confirmed profile rule the food breaks is refused on the server;
 * unknown is not cleared; the user's own Avoid mark is a proposal they may confirm. Ported from the
 * review's repro. Synthetic data; no model, database or network call.
 */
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
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: mocks.evidence,
}));
vi.mock("@/lib/coach/role-advice", async (original) => ({
  ...(await original<typeof import("@/lib/coach/role-advice")>()),
  adviseMealComponentRole: vi.fn(async () => null),
}));
const admin = { from: () => ({ select: () => ({ eq: () => ({
  in: async () => ({ data: [], error: null }),
}) }) }) } as never;

const REF = "11111111-1111-4111-8111-111111111111";
const row = { foodRefId: REF, catalogFoodRevisionId: 1, verdict: "allowed" as const,
  kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 };
const pork: RuleItem = {
  id: ruleId("p", "pork"), profileId: "p", facet: "pork", strength: "never",
  hardBasis: "religious", evidenceStrength: null, confirmation: "confirmed", expiresAt: null,
};
const profile = (avoid: string[] = []): ConstraintProfile => ({
  avoid_allergens: [], avoid_food_ref_ids: avoid, banned_categories: [], conditions: [],
  profileRules: { items: [pork], asOf: new Date("2026-12-08T12:00:00Z") },
} as unknown as ConstraintProfile);

type Over = { onAvoidList?: boolean; onEatsList?: boolean; allergenEvidence?: Record<string, unknown> };
function evidenceFor(name: string, over: Over = {}): SuggestionEvidence {
  return { status: "ready", preferenceFlags: [], byIdentity: { ["ref:" + REF]: {
    allergenTags: [], allergenEvidence: over.allergenEvidence ?? {}, checkedAllergens: [], ingredientsText: null,
    foodName: name, foodBrand: null, policyCategories: [], facets: {}, noCook: null,
    onEatsList: over.onEatsList ?? false, onAvoidList: over.onAvoidList ?? false, role: null,
  } } } as SuggestionEvidence;
}

async function favored(name: string, account: ConstraintProfile): Promise<CoachAction[]> {
  const { actions } = await groundActions("synthetic-user", [{ kind: "add_to_eats", name }], account, {
    searchFoods: async () => [{ ...row, name, brand: null, prefStatus: null, allergenTags: [], category: [] }],
    sameNameRefIds: async () => [REF],
    newActionId: () => "favor-1",
  } as never);
  return actions;
}

beforeEach(() => { mocks.evidence.mockReset(); });

describe("a Favored mark is cleared by the full policy", () => {
  it("a food a confirmed profile rule blocks is refused on the server, with a reason", async () => {
    const actions = await favored("Pork bacon, cooked", profile());
    expect(actions[0]).toMatchObject({ kind: "add_to_eats", verdict: "allowed" }); // the pre-check alone
    mocks.evidence.mockResolvedValue(evidenceFor("Pork bacon, cooked"));
    const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, profile());
    expect(final.actions).toEqual([]);
    expect(final.recipeRefusals).toEqual(["I didn't mark Pork bacon, cooked Favored — it goes against your food rules."]);
  });

  it("a food the evidence cannot settle is not cleared: a proposal", async () => {
    const actions = await favored("House special", profile());
    mocks.evidence.mockResolvedValue(evidenceFor("House special"));
    const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, profile());
    expect(final.actions).toHaveLength(1);
    expect(final.actions[0]).toMatchObject({ verdict: "unverified" });
    expect(needsConfirmation(final.actions[0])).toBe(true);
  });

  const UNREAD = { status: "unavailable", preferenceFlags: [], byIdentity: {} };

  // The diet flags come with the evidence, so a Confirm could override one nobody read (review #1).
  it("evidence that could not be read gives no clearance and no Confirm, also for a food on Avoid", async () => {
    mocks.evidence.mockResolvedValue(UNREAD);
    for (const account of [profile(), profile([REF])]) {
      const actions = await favored("Rice, white, cooked", account);
      const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, account);
      expect(final.actions).toEqual([]);
      expect(final.recipeRefusals).toEqual(["I couldn't check Rice, white, cooked against your food rules, so I didn't mark it Favored. Try again in a moment."]);
    }
  });

  it("a hard rule the name already proves is refused, also with the evidence unread", async () => {
    mocks.evidence.mockResolvedValue(UNREAD);
    for (const account of [profile(), profile([REF])]) {
      const actions = await favored("Pork bacon, cooked", account);
      const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, account);
      expect(final.actions).toEqual([]);
      expect(final.recipeRefusals).toEqual(["I didn't mark Pork bacon, cooked Favored — it goes against your food rules."]);
    }
  });

  it("a block grounding found is not a Confirm when the food is not on Avoid", async () => {
    const [action] = await favored("Rice, white, cooked", profile());
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked"));
    const final = await applyGroundedActionPolicies(admin, "synthetic-user",
      [{ ...action, verdict: "blocked" } as CoachAction], profile());
    expect(final.actions).toEqual([]);
  });

  it("a food on the user's own Avoid list is a proposal they may confirm, not a refusal", async () => {
    const actions = await favored("Rice, white, cooked", profile([REF]));
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked", { onAvoidList: true }));
    const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, profile([REF]));
    expect(final.actions[0]).toMatchObject({ verdict: "blocked" });
    expect(needsConfirmation(final.actions[0])).toBe(true);
    expect(final.recipeRefusals).toEqual([]);
  });

  it("a cleared plain food still applies at once", async () => {
    const actions = await favored("Rice, white, cooked", profile());
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked"));
    const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, profile());
    expect(final.actions[0]).toMatchObject({ verdict: "allowed" });
    expect(needsConfirmation(final.actions[0])).toBe(false);
  });

  it("a confirmed Favored mark never clears a block: the policy still blocks the food", () => {
    const verdict = evaluatePolicy(profile(), { foodRefId: REF, foodName: "Pork bacon, cooked",
      allergenTags: [], category: [], onEatsList: true, onAvoidList: false, profileRules: profile().profileRules,
      facetAction: "exclude", facets: {} } as never);
    expect(verdict.verdict).toBe("blocked");
  });

  it("a held allergen is never cleared: a proposal, and a confirmed Favored mark leaves the hold", async () => {
    const held = { peanut: { level: "listed", labelComplete: false, held: true } };
    const account = { ...profile(), avoid_allergens: ["peanut"] } as ConstraintProfile;
    const actions = await favored("Rice, white, cooked", account);
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked", { allergenEvidence: held }));
    const final = await applyGroundedActionPolicies(admin, "synthetic-user", actions, account);
    expect(final.actions[0]).toMatchObject({ verdict: "unverified" });
    expect(needsConfirmation(final.actions[0])).toBe(true);
    // After Confirm the food is Favored; the next pass still holds it.
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked", { allergenEvidence: held, onEatsList: true }));
    const again = await applyGroundedActionPolicies(admin, "synthetic-user", await favored("Rice, white, cooked", account), account);
    expect(again.actions[0]).toMatchObject({ verdict: "unverified" });
  });
});

/** JG-001: the search card's Favor button is judged by the same pass, when the search runs. */
describe("a Favor search carries the same clearance to its card", () => {
  async function favorOf(name: string, over: {
    account?: ConstraintProfile | Error; hit?: Partial<FoodHit>; intent?: string } = {}) {
    const account = over.account ?? profile();
    const hit = { ...row, name, brand: null, prefStatus: null, allergenTags: [], category: [], ...over.hit };
    const search = makeExecutors({
      searchFoods: async () => [hit],
      clearFavors: (userId: string, hits: FoodHit[], rules: unknown) =>
        withFavorClearance(userId, hits, rules as ConstraintProfile | null),
      getConstraints: async () => { if (account instanceof Error) throw account; return account; },
    } as unknown as ExecutorPorts).search_foods;
    const hits = await search("synthetic-user", { query: name, intent: over.intent ?? "eats" }) as FoodHit[];
    const block = hydrateFoodSearch("s", { query: name, intent: "eats" }, hits, profile());
    return block?.results[0].favor;
  }

  it("a food a confirmed profile rule blocks is refused, never confirmable", async () => {
    mocks.evidence.mockResolvedValue(evidenceFor("Pork bacon, cooked"));
    expect(await favorOf("Pork bacon, cooked")).toBe("refused");
  });

  it("a food on Avoid that a rule also blocks is refused: Confirm never overrides a rule", async () => {
    mocks.evidence.mockResolvedValue(evidenceFor("Pork bacon, cooked", { onAvoidList: true }));
    expect(await favorOf("Pork bacon, cooked", { account: profile([REF]), hit: { prefStatus: "avoid" } }))
      .toBe("refused");
  });

  it("a food on Avoid only asks for a confirm; with the evidence unread it is not cleared at all", async () => {
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked", { onAvoidList: true }));
    expect(await favorOf("Rice, white, cooked", { account: profile([REF]) })).toBe("avoid");
    mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
    expect(await favorOf("Rice, white, cooked", { hit: { prefStatus: "avoid" } })).toBeUndefined();
  });

  it("a hard rule stays refused when the evidence could not be read", async () => {
    mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
    expect(await favorOf("Pork bacon, cooked")).toBe("refused");
    expect(await favorOf("Pork bacon, cooked", { account: profile([REF]), hit: { prefStatus: "avoid" } }))
      .toBe("refused");
    expect(await favorOf("Trail mix", { hit: { allergenTags: ["peanut"] },
      account: { ...profile(), avoid_allergens: ["peanut"] } as ConstraintProfile })).toBe("refused");
  });

  it("with no clearance port wired, no row is cleared", async () => {
    const hit = { ...row, name: "Rice", brand: null, prefStatus: null } as FoodHit;
    const hits = await makeExecutors({ searchFoods: async () => [hit] } as unknown as ExecutorPorts)
      .search_foods("synthetic-user", { query: "rice", intent: "eats" }) as FoodHit[];
    expect(hits[0].favor).toBeUndefined();
  });

  it("evidence or rules that could not be read clear nothing", async () => {
    mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
    expect(await favorOf("Rice, white, cooked")).toBeUndefined();
    expect(await favorOf("Rice, white, cooked", { account: new Error("settings down") })).toBeUndefined();
  });

  it("a cleared food is one tap, and other searches read no evidence", async () => {
    mocks.evidence.mockResolvedValue(evidenceFor("Rice, white, cooked"));
    expect(await favorOf("Rice, white, cooked")).toBe("allowed");
    mocks.evidence.mockClear();
    expect(await favorOf("Rice, white, cooked", { intent: "browse" })).toBeUndefined();
    expect(mocks.evidence).not.toHaveBeenCalled();
  });
});
