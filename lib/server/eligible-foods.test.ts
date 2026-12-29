import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { ok, stubClient, type TableMap } from "@/tests/helpers/coloc/lib/server/_harness";

const mocks = vi.hoisted(() => ({ evidence: vi.fn(), profile: vi.fn(), review: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: mocks.profile }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: mocks.review }));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: mocks.evidence,
}));
import { eligibleFoods } from "./eligible-foods";

const own = { id: "own", kind: "user", catalog_food_id: null, user_food_id: "food-own",
  user_foods: { id: "food-own", user_id: "account", name: "Peanut butter" } };
const other = { id: "other", kind: "user", catalog_food_id: null, user_food_id: "food-other",
  user_foods: { id: "food-other", user_id: "another-account", name: "Someone else's secret" } };
const catalog = { id: "catalog", kind: "catalog", catalog_food_id: 42, user_food_id: null, user_foods: null };
const prefs = [own, other, catalog].map((r) => ({ food_ref_id: r.id, status: "eats" }));
const OWN = { user_food_prefs: ok([prefs[0]]), food_refs: ok([own]) };
const facts = (allowed: boolean) => ({ allergenTags: [], checkedAllergens: [], ingredientsText: null, policyCategories: [],
  facets: { human_food: { p: allowed ? 1 : 0, rubricVersion: 1, judgedAt: "2026-09-27" } },
  noCook: null, onEatsList: true, onAvoidList: false, role: "protein" });
const run = (tables: TableMap) => eligibleFoods(stubClient(tables, { filterStatus: true }) as unknown as SupabaseClient, "account");
const ev = (status: "ready" | "unavailable", byIdentity = {}, preferenceFlags: string[] = []) =>
  mocks.evidence.mockResolvedValue({ status, preferenceFlags, byIdentity });
const excl = (refId: string, verdict: string, reason: string, name: string) =>
  ({ refId, verdict, reason, name, mark: { verdict, reason: `${name} ${reason}` } });
beforeEach(() => {
  mocks.profile.mockReset(); mocks.evidence.mockReset(); mocks.review.mockReset();
  mocks.profile.mockResolvedValue({ profile: EMPTY_PROFILE, rev: 1, instances: [] });
  mocks.review.mockResolvedValue({ required: false, candidateAllergens: [], candidateCategories: [], rev: 1 });
});
describe("server food eligibility", () => {
  it("returns only account-owned refs with active revisions and allowed evidence", async () => {
    ev("ready", { "ref:own": facts(true), "ref:catalog": facts(false) });
    const res = await run({ user_food_prefs: ok(prefs), food_refs: ok([own, other, catalog]),
      catalog_food_revisions: ok([{ id: 7, catalog_food_id: 42, description: "Glue stick" }]) });
    expect(res).toEqual({ eligibleRefIds: ["own"], eligibleFoodIds: ["food-own"], eligibleCatalogFoodIds: [],
      rulesRevision: 1, preferenceFlags: [], excluded: [
        excl("other", "unknown", "could not be checked against your food rules.", "This food"),
        excl("catalog", "blocked", "is not recognised as a food.", "Glue stick") ] });
    expect(mocks.evidence.mock.calls[0][1]).toEqual([
      { foodRefId: "own", catalogFoodRevisionId: null, verdict: "allowed" },
      { foodRefId: "catalog", catalogFoodRevisionId: 7, verdict: "allowed" } ]);
  });
  it("fails closed when evidence is unavailable", async () => {
    ev("unavailable");
    expect(await run(OWN)).toMatchObject({ eligibleRefIds: [], excluded: [
      excl("own", "unknown", "could not be checked against your food rules right now.", "Peanut butter") ] });
  });
  it.each([
    ["no food on Eats", "ready", {}, ["vegan"], { eligibleRefIds: [], eligibleFoodIds: [],
      eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1, preferenceFlags: ["vegan"] }],
    ["uncheckable Eats food", "ready", { user_food_prefs: ok([prefs[1]]), food_refs: ok([other]) },
      ["vegan"], { preferenceFlags: ["vegan"], excluded: [expect.objectContaining({ refId: "other", verdict: "unknown" })] }],
    ["flags unreadable with no Eats food", "unavailable", {}, [], { preferenceFlags: undefined }],
  ] as const)("preferenceFlags: %s", async (_l, status, tables, flags, exp) => {
    ev(status, {}, [...flags]);
    const res = await run(tables);
    if ("preferenceFlags" in exp && exp.preferenceFlags === undefined) expect(res.preferenceFlags).toBeUndefined();
    else expect(res).toMatchObject(exp);
  });
  it("says why a current allergen rule excludes an Eats food saved before it (F1)", async () => {
    mocks.profile.mockResolvedValue({ profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] }, rev: 3, instances: [] });
    ev("ready", { "ref:own": { ...facts(true), allergenTags: ["peanut"], foodName: "Peanut butter" } });
    expect(await run(OWN)).toMatchObject({ eligibleRefIds: [], rulesRevision: 3, excluded: [
      excl("own", "blocked", "has peanut, which your rules exclude.", "Peanut butter") ] });
  });
  it("applies the account's latest blocked ref even when Eats still contains it", async () => {
    mocks.profile.mockResolvedValue({ profile: { ...EMPTY_PROFILE, avoid_food_ref_ids: ["own"] }, rev: 2, instances: [] });
    ev("ready", { "ref:own": facts(true) });
    expect((await run(OWN)).eligibleRefIds).toEqual([]);
  });
  it("requires server-side historical rule review before reading Eats", async () => {
    mocks.review.mockResolvedValue({ required: true, candidateAllergens: ["gluten"], candidateCategories: [], rev: 1 });
    const db = stubClient({}); const from = vi.spyOn(db, "from");
    await expect(eligibleFoods(db as unknown as SupabaseClient, "account"))
      .rejects.toMatchObject({ status: 409, code: "rule_review_required" });
    expect(from).not.toHaveBeenCalled(); expect(mocks.evidence).not.toHaveBeenCalled();
  });
});
