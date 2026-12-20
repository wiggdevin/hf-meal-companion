/** Review round 3: failed facet/check/evidence reads fail closed; marked loaders return unknown and strict loader rejects. */
import { beforeEach, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { stubClient } from "./_support";
import { recipe } from "./fixture";

const state = vi.hoisted(() => ({ fail: new Set<string>() }));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getPinnedRecipeRevisions: vi.fn(),
  searchCatalog: vi.fn(async () => [recipe()]), getCatalogRecipe: vi.fn(async () => recipe()) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({ profile: EMPTY_PROFILE, rev: 1, instances: [] })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
const fake = () => stubClient((t) => state.fail.has(t) ? { data: null, error: { message: "synthetic outage" } }
  : { data: t === "catalog_food_revisions" ? [1, 2].map((id) => ({ id, catalog_food_id: id, description: `Food ${id}`,
    brand: null, category: "legumes", prep_state: "cooked", policy_categories: [], catalog_ingredients: [],
    catalog_portions: [] })) : [] });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => fake() }));
const { loadMarkedRecipeCandidates, loadMarkedRecipeDetail, loadRecipeDetail } =
  await import("@/lib/server/recipe-candidates");
const { readAllergenChecks } = await import("@/lib/server/allergen-evidence");
beforeEach(() => { state.fail.clear(); });

it("reports failed allergen checks and fails closed on facet, check, or evidence outages", async () => {
  state.fail.add("user_allergen_checks");
  const bad = await readAllergenChecks(fake(), "account", ["catalog_revision:1"]);
  expect([bad.failed, bad.size]).toEqual([true, 0]);
  state.fail.clear();
  expect([(await readAllergenChecks(fake(), "account", ["catalog_revision:1"])).failed,
    (await readAllergenChecks(fake(), "account", [])).failed]).toEqual([false, false]);
  const ok = await loadMarkedRecipeDetail(fake(), "account", "stew");
  expect([ok?.rulesFingerprint, ok?.recipe.ruleMark]).toEqual([expect.any(String), null]);
  for (const t of ["food_facets", "user_allergen_checks", "food_allergen_evidence"]) {
    state.fail.clear(); state.fail.add(t);
    const d = await loadMarkedRecipeDetail(fake(), "account", "stew");
    const f = await loadMarkedRecipeCandidates(fake(), "account", { query: "", limit: 3 });
    expect([d?.rulesFingerprint, d?.recipe.ruleMark?.verdict, f.rulesFingerprint,
      f.candidates.map((r) => r.ruleMark?.verdict)]).toEqual([null, "unknown", null, ["unknown"]]);
    await expect(loadRecipeDetail(fake(), "account", "stew")).rejects.toBeTruthy();
  }
});
