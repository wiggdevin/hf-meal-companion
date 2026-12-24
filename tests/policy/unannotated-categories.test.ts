/** A catalog row whose policy_categories is NULL was never annotated: it proves nothing about a category rule. */
import { expect, it, vi } from "vitest";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { stubClient } from "@/tests/recipes/_support";
import { ingredient, recipe } from "@/tests/recipes/fixture";

const REF = "aaaaaaaa-0000-4000-8000-000000000001";
const state = vi.hoisted(() => ({ description: "", stored: null as string[] | null, banned: [] as string[] }));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getPinnedRecipeRevisions: vi.fn(), searchCatalog: vi.fn(),
  getCatalogRecipe: vi.fn(async () => recipe({ ingredients: [ingredient({ seq: 1, name: "topping", catalogFoodRevisionId: 7 })] })) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({ profile: loadProfile({ banned_categories: state.banned }), rev: 1, instances: [] })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => client() }));
const { loadRecipeDetail } = await import("@/lib/server/recipe-candidates");

const client = () => stubClient((table) => ({ data: table === "catalog_food_revisions" ? [{
  id: 7, catalog_food_id: 5, description: state.description, brand: null, category: null, prep_state: null,
  policy_categories: state.stored, catalog_ingredients: [], catalog_portions: [], catalog_foods: { source: "fdc_fndds" },
}] : table === "food_refs" ? [{ id: REF, kind: "catalog", user_food_id: null, catalog_food_id: 5, user_foods: null }] : [] }));
const item = { foodRefId: REF, catalogFoodRevisionId: 7 };
const suggested = async (flags: PolicyPreferenceFlag[] = []) => {
  const profile = loadProfile({ banned_categories: state.banned });
  const evidence = await loadSuggestionEvidence("synthetic-user", [item], { needsNoCook: false, client: client() });
  return evaluatePolicy(profile, suggestionPolicyEvidence(REF, evidence.byIdentity[`ref:${REF}`], flags, profile)).verdict;
};
const inRecipe = async () => (await loadRecipeDetail(client(), "synthetic-user", "stew"))?.recipe.eligibility?.status;

it.each<[string, string[] | null, string[], string, string]>([
  ["Gummy Bears", null, ["simple_sugars"], "unverified", "unknown"], // never annotated and nothing derived
  ["Gummy Bears", [], ["simple_sugars"], "allowed", "eligible"], // annotated, nothing banned
  ["Gummy Bears", null, [], "allowed", "eligible"], // no category rule
  ["Onions, raw", null, ["onion_garlic"], "blocked", "blocked"], // never annotated, the map names it
])("%s, stored %j, banned %j: suggestion %s, recipe %s", async (description, stored, banned, food, dish) => {
  Object.assign(state, { description, stored, banned });
  expect([await suggested(), await inRecipe()]).toEqual([food, dish]);
});

it("low FODMAP needs an annotated row too", async () => {
  Object.assign(state, { description: "Chicken breast, raw", stored: null, banned: [] });
  expect([await suggested(["low_fodmap"]), await suggested()]).toEqual(["unverified", "allowed"]);
  state.stored = [];
  expect(await suggested(["low_fodmap"])).toBe("allowed");
});
