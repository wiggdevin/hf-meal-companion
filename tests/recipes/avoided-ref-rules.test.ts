/** A ref in the rules' avoid_food_ref_ids blocks a recipe line of that food, whichever ref the line carries. */
import { expect, it, vi } from "vitest";
import { loadProfile } from "@/lib/policy/constraints";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { stubClient } from "./_support";
import { ingredient, recipe } from "./fixture";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const state = vi.hoisted(() => ({ avoid: {} as Record<string, string[]>, line: null as string | null }));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getPinnedRecipeRevisions: vi.fn(), searchCatalog: vi.fn(),
  getCatalogRecipe: vi.fn(async () => recipe({ ingredients: [
    { ...ingredient({ seq: 1, name: "firm tofu", foodDbId: "tofu-firm" }), foodRefId: state.line,
      catalogFoodRevisionId: state.line ? 7 : null }] })) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: vi.fn(async (_client: unknown, userId: string) =>
  ({ profile: loadProfile({ avoid_food_ref_ids: state.avoid[userId] }), rev: 1, instances: [] })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => stubClient() }));
const { loadRecipeDetail } = await import("@/lib/server/recipe-candidates");

const foods = [{ id: "own-a", user_id: A, name: "Firm tofu, cubed" }, { id: "own-b", user_id: B, name: "Firm tofu, cubed" }];
const db = () => fakeDb({
  user_foods: foods,
  catalog_food_revisions: [{ id: 7, catalog_food_id: 5, is_active: true, description: "Tofu, firm", brand: null, category: null,
    prep_state: null, policy_categories: [], catalog_ingredients: [], catalog_portions: [], catalog_foods: { source: "fdc_fndds" } }],
  food_refs: [{ id: "ref-catalog", kind: "catalog", catalog_food_id: 5, user_food_id: null },
    ...foods.map((f) => ({ id: `ref-${f.id}`, kind: "user", catalog_food_id: null, user_food_id: f.id }))],
});
const status = async (userId: string) => (await loadRecipeDetail(db().client, userId, "stew"))?.recipe.eligibility?.status;

it.each<[string, string | null, string[], string]>([
  ["the line's own ref", "ref-catalog", ["ref-catalog"], "blocked"],
  ["the catalog ref when the line has none", null, ["ref-catalog"], "blocked"],
  ["the account's own food of the same name", "ref-catalog", ["ref-own-a"], "blocked"],
  ["another account's private food", "ref-catalog", ["ref-own-b"], "eligible"],
  ["nothing", "ref-catalog", [], "eligible"],
])("avoiding %s, and a second account without the rule", async (_case, line, avoid, expected) => {
  Object.assign(state, { line, avoid: { [A]: avoid, [B]: [] } });
  expect([await status(A), await status(B)]).toEqual([expected, "eligible"]);
});

it("a failed read of the avoided name gives no answer", async () => {
  const { client } = db();
  const from = client.from.bind(client);
  (client as unknown as { from: unknown }).from = (table: string) => table === "user_foods"
    ? stubClient(() => ({ data: null, error: { message: "down", code: "XX000" } })).from(table) : from(table);
  Object.assign(state, { line: "ref-catalog", avoid: { [A]: ["ref-own-a"], [B]: [] } });
  await expect(loadRecipeDetail(client, A, "stew")).rejects.toMatchObject({ status: 503, code: "recipe_policy_unavailable" });
  expect((await loadRecipeDetail(client, B, "stew"))?.recipe.eligibility?.status).toBe("eligible");
});
