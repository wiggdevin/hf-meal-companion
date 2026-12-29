/** Recipe planning surfaces and accepted selections carry `ruleMark`; unreadable rules/snapshots fail closed. */
import { beforeEach, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { CatalogRecipe, RecipeCandidate } from "@/lib/recipe-catalog/types";
import { lineFor, stubClient } from "./_support";
import { ingredient, recipe } from "./fixture";

const m = vi.hoisted(() => ({ recipes: [] as unknown[], pinnedErr: null as Error | null,
  searchErr: null as Error | null, policyErr: null as Error | null, review: false }));
vi.mock("@/lib/recipe-catalog/repository", () => ({
  getPinnedRecipeRevisions: vi.fn(async () => { if (m.pinnedErr) throw m.pinnedErr; return m.recipes; }),
  getCatalogRecipe: vi.fn(async (_c: unknown, id: string) => {
    if (m.searchErr) throw m.searchErr; return (m.recipes as CatalogRecipe[]).find((r) => r.recipeId === id) ?? null; }),
  searchCatalog: vi.fn(async () => { if (m.searchErr) throw m.searchErr; return m.recipes; }),
}));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: m.review })) }));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: vi.fn(async () => {
  if (m.policyErr) throw m.policyErr; return { profile: EMPTY_PROFILE, rev: 1, instances: [] }; }) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
vi.mock("@/lib/server/allergen-evidence", () => ({ readAllergenEvidence: vi.fn(async () => new Map()),
  readAllergenChecks: vi.fn(async () => new Map()) }));
vi.mock("@/lib/foods/facets", () => ({ readFacets: vi.fn(async () => new Map()), facetCacheKey: () => "none" }));

const { acceptedSelectionRuleMark, acceptedSelectionRuleMarks, candidateRuleMark,
  loadMarkedRecipeCandidates, loadMarkedRecipeDetail, withRuleMark } = await import("@/lib/server/recipe-candidates");
const { HttpError } = await import("@/lib/server/auth");

const client = stubClient();
const pinned: CatalogRecipe = recipe({ revisionId: "rev" });
const eligible: RecipeCandidate = { ...pinned, eligibility: { status: "eligible", reasons: [] } };
const markFor = async (snap: unknown[] | undefined) =>
  (await acceptedSelectionRuleMarks(client, "account", [{ id: "s", recipeRevisionId: "rev", ingredientSnapshot: snap }])).get("s");
beforeEach(() => { m.recipes = [pinned]; m.pinnedErr = null; m.searchErr = null; m.policyErr = null; m.review = false; });

it("marks candidates, accepted selections, broken snapshots, rule outages, and recipe failures fail-closed", async () => {
  const [first, second] = pinned.ingredients.map(lineFor);
  const hostileE = Object.defineProperty({ ...pinned }, "eligibility", { get() { throw new Error("bad"); } }) as RecipeCandidate;
  expect([candidateRuleMark(eligible), candidateRuleMark(eligible, [first, second])]).toEqual([null, null]);
  expect(withRuleMark(eligible)).toMatchObject({ ruleMark: null, eligibility: eligible.eligibility });
  expect(candidateRuleMark({ ...pinned, eligibility: { status: "blocked",
    reasons: [{ code: "avoid_list", message: "Peanuts are on your Avoid list." }] } }))
    .toEqual({ verdict: "blocked", reason: "Peanuts are on your Avoid list." });
  expect(candidateRuleMark({ ...pinned, eligibility: { status: "unknown",
    reasons: [{ code: "allergen_unknown", message: "Peanut could not be checked." }] } }))
    .toEqual({ verdict: "unknown", reason: "Peanut could not be checked." });
  expect([candidateRuleMark(eligible, [first, { ...second, name: "peanuts" }]), candidateRuleMark(hostileE)])
    .toEqual([expect.objectContaining({ verdict: "unknown" }), expect.objectContaining({ verdict: "unknown" })]);

  const sel = { id: "s", recipeRevisionId: "rev", ingredientSnapshot: [first, second] };
  expect([await acceptedSelectionRuleMark(client, "account", sel), await markFor(sel.ingredientSnapshot)])
    .toEqual([{ ruleMark: null, preferenceFlags: [] }, null]);
  m.recipes = [{ ...pinned, steps: [{ seq: 2, text: "Stir." }, { seq: 1, text: "Warm the pot." }] }];
  const marks = await acceptedSelectionRuleMarks(client, "account", [sel]);
  expect([marks.steps?.get("rev"), marks.steps?.has("other-rev")])
    .toEqual([[{ seq: 2, text: "Stir." }, { seq: 1, text: "Warm the pot." }], false]);
  m.recipes = [];
  expect((await acceptedSelectionRuleMark(client, "account", sel)).ruleMark).toMatchObject({ verdict: "unknown" });
  m.pinnedErr = new Error("down");
  expect((await acceptedSelectionRuleMark(client, "account", sel)).ruleMark).toMatchObject({ verdict: "unknown" });
  m.pinnedErr = null; m.recipes = [pinned];

  const badLine = Object.defineProperty({ seq: 1 }, "name", { get() { throw new Error("bad line"); } });
  for (const s of [[badLine], [first, { ...second, name: "peanuts" }], [first, { ...second, name: undefined }],
    [first, { ...second, foodRefId: 42 }], [first, { ...second, foodRevisionId: 999 }]]) {
    expect(await markFor(s)).toMatchObject({ verdict: "unknown" });
  }
  const broken = { ...pinned, ingredients: [...pinned.ingredients,
    { ...ingredient({ seq: 3, name: "x" }), name: undefined as unknown as string }] };
  m.recipes = [broken]; expect(await markFor(broken.ingredients.map(lineFor))).toMatchObject({ verdict: "unknown" });
  m.recipes = [Object.defineProperty({ ...pinned }, "ingredients", { get() { throw new Error("unreadable"); } })];
  expect(await markFor([first, second])).toMatchObject({ verdict: "unknown" });

  m.recipes = [pinned]; const q = { query: "", limit: 3 };
  const ok = await loadMarkedRecipeCandidates(client, "account", q);
  const okD = await loadMarkedRecipeDetail(client, "account", pinned.recipeId);
  expect([ok.candidates.map((r) => [r.revisionId, r.ruleMark]), ok.rulesFingerprint, ok.preferenceFlags,
    okD?.recipe.ruleMark, okD?.preferenceFlags]).toEqual([[["rev", null]], expect.any(String), [], null, []]);
  m.policyErr = new HttpError(500, "internal", "constraint read failed");
  const f = await loadMarkedRecipeCandidates(client, "account", q);
  const fD = await loadMarkedRecipeDetail(client, "account", pinned.recipeId);
  expect([f.candidates.map((r) => r.revisionId), f.candidates[0].ruleMark, f.candidates[0].eligibility.status,
    f.rulesFingerprint, "preferenceFlags" in f, fD?.recipe.ruleMark?.verdict, fD?.recipe.eligibility.status,
    fD?.rulesFingerprint]).toEqual([["rev"], { verdict: "unknown",
    reason: "This recipe could not be checked against your current food rules." }, "unknown", null, false,
    "unknown", "unknown", null]);
  expect(f.noResultReasons[0]).toMatch(/could not be checked/);
  m.policyErr = null; m.review = true;
  expect((await loadMarkedRecipeCandidates(client, "account", q)).candidates[0].ruleMark)
    .toEqual({ verdict: "unknown", reason: "Review your food rules in Foods › Avoids to check this recipe." });
  m.review = false; m.policyErr = new Error("down"); m.recipes = [{ ...pinned, steps: [] }];
  const inc = await loadMarkedRecipeDetail(client, "account", pinned.recipeId);
  expect(inc?.recipe.eligibility.reasons.map((r) => r.code))
    .toEqual(expect.arrayContaining(["incomplete_recipe", "rules_unavailable"]));
  expect(inc?.recipe.ruleMark?.verdict).toBe("unknown");
  m.searchErr = new Error("catalog down");
  await expect(loadMarkedRecipeCandidates(client, "account", q)).rejects.toThrow("catalog down");
  await expect(loadMarkedRecipeDetail(client, "account", pinned.recipeId)).rejects.toThrow("catalog down");
});
