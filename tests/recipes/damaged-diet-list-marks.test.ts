/** A damaged list of diet choices hides no other block on a recipe, and no recipe reads as cleared under it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { stubClient } from "./_support";
import { ingredient, recipe } from "./fixture";

const state = vi.hoisted(() => ({ flags: [] as unknown, avoid: [] as string[] }));
const dish = (id: string, name: string, foodDbId: string) => recipe({ recipeId: id, revisionId: `${id}-v1`,
  ingredients: [ingredient({ seq: 1, name, foodDbId, foodRefId: null, catalogFoodRevisionId: null })] });
const TOFU = dish("tofu", "firm tofu", "tofu-firm"), CHICKEN = dish("chicken", "chicken breast", "chicken-breast-roasted");
const RICE = dish("rice", "brown rice", "brown-rice-cooked");
vi.mock("@/lib/recipe-catalog/repository", () => ({ searchCatalog: vi.fn(async () => [TOFU, CHICKEN, RICE]),
  getCatalogRecipe: vi.fn(async (_c, id: string) => [TOFU, CHICKEN, RICE].find((r) => r.recipeId === id)),
  getPinnedRecipeRevisions: vi.fn(async () => [TOFU, CHICKEN, RICE]) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({ profile: EMPTY_PROFILE, rev: 1, instances: [] })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => stubClient() }));
const fake = () => stubClient((t) => ({ data: t === "food_membership_revisions" ? state.avoid.map((name_norm) => ({ name_norm })) : [] }),
  undefined, (t) => ({ data: t === "user_settings" ? { diet_prefs: { flags: state.flags }, rev: 1 } : null }));
const server = await import("@/lib/server/recipe-candidates");
beforeEach(() => { state.flags = ["vegetarian", "vegetariann"]; state.avoid = ["firm tofu"]; });

describe("recipes under a damaged list of diet choices", () => {
  it("keeps the Avoid block and the block of a readable choice, and clears nothing", async () => {
    const found = await server.loadMarkedRecipeCandidates(fake(), "account", { query: "", limit: 10 });
    const marks = Object.fromEntries(found.candidates.map((r) => [r.recipeId, r.ruleMark?.verdict]));
    // Listed with no mark reads as cleared, which is not the same as left out.
    const shown = (id: string) => (id in marks ? marks[id] ?? "no mark" : "left out");
    for (const id of ["tofu", "chicken"]) expect(["left out", "blocked"]).toContain(shown(id));
    expect(["left out", "unknown"]).toContain(shown("rice"));
    expect([found.rulesFingerprint, found.preferenceFlags]).toEqual([null, undefined]);
    for (const [id, verdict] of [["tofu", "blocked"], ["chicken", "blocked"], ["rice", "unknown"]]) {
      const detail = await server.loadMarkedRecipeDetail(fake(), "account", id);
      expect([detail?.recipe.ruleMark?.verdict, detail?.rulesFingerprint]).toEqual([verdict, null]);
    }
    const accepted = await server.acceptedSelectionRuleMarks(fake(), "account",
      [TOFU, CHICKEN, RICE].map((r) => ({ id: r.recipeId, recipeRevisionId: r.revisionId })));
    expect([...accepted].map(([id, mark]) => [id, mark?.verdict])).toEqual([["tofu", "blocked"], ["chicken", "blocked"], ["rice", "unknown"]]);
  });
  it("lists what no readable rule touches as not checked, and still leaves out an avoided food", async () => {
    state.flags = ["vegetariann"];
    const found = await server.loadMarkedRecipeCandidates(fake(), "account", { query: "", limit: 10 });
    expect(Object.fromEntries(found.candidates.map((r) => [r.recipeId, r.ruleMark?.verdict])))
      .toEqual({ chicken: "unknown", rice: "unknown" });
    expect(found.noResultReasons[0]).toContain("could not be checked");
  });
  it("gives nothing to the reads that save a recipe", async () => {
    await expect(server.loadRecipeDetail(fake(), "account", "rice")).rejects.toMatchObject({ status: 503 });
    await expect(server.loadRecipeCandidates(fake(), "account", { query: "", limit: 10 })).rejects.toMatchObject({ status: 503 });
  });
});
