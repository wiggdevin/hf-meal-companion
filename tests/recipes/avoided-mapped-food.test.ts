/** An own food on Avoid also blocks the catalog product it is mapped to, whatever the two are called. */
import { expect, it, vi } from "vitest";
import { loadProfile } from "@/lib/policy/constraints";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { stubClient } from "./_support";
import { ingredient, recipe } from "./fixture";
import { makeQueryBuilder } from "@/tests/server/_helpers";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const state = vi.hoisted(() => ({ rules: {} as Record<string, string[]>, line: "ref-catalog" }));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getPinnedRecipeRevisions: vi.fn(), searchCatalog: vi.fn(),
  getCatalogRecipe: vi.fn(async () => recipe({ ingredients: [
    { ...ingredient({ seq: 1, name: "crunchy clusters" }), foodDbId: null, foodRefId: state.line,
      catalogFoodRevisionId: 7 }] })) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: vi.fn(async (_client: unknown, userId: string) =>
  ({ profile: loadProfile({ avoid_food_ref_ids: state.rules[userId] }), rev: 1, instances: [] })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => stubClient() }));
const { loadRecipeDetail, loadMarkedRecipeDetail } = await import("@/lib/server/recipe-candidates");

const own = { id: "own-a", user_id: A, name: "My breakfast crunch", catalog_food_id: 5 };
const db = (marked: boolean) => fakeDb({
  user_foods: [own],
  user_food_prefs: marked ? [{ user_id: A, food_ref_id: "ref-own-a", status: "avoid" }] : [],
  catalog_food_revisions: [{ id: 7, catalog_food_id: 5, is_active: true, description: "Peanut granola", brand: null,
    category: null, prep_state: null, policy_categories: [], catalog_ingredients: [], catalog_portions: [],
    catalog_foods: { source: "fdc_fndds" } }],
  food_refs: [{ id: "ref-catalog", kind: "catalog", catalog_food_id: 5, user_food_id: null },
    { id: "ref-own-a", kind: "user", catalog_food_id: null, user_food_id: "own-a" }],
});
const status = async (userId: string, marked: boolean) =>
  (await loadRecipeDetail(db(marked).client, userId, "stew"))?.recipe.eligibility?.status;

it.each<[string, boolean, string[]]>([
  ["marked Avoid", true, []],
  ["avoided by a rule", false, ["ref-own-a"]],
])("%s: blocked for that account only, across a switch", async (_case, marked, rules) => {
  Object.assign(state, { rules: { [A]: rules, [B]: [] } });
  expect([await status(A, marked), await status(B, marked), await status(A, marked)])
    .toEqual(["blocked", "eligible", "blocked"]);
});

it("keeps the block, and clears nothing, when the mapped products cannot be looked up", async () => {
  Object.assign(state, { rules: { [A]: [] } });
  const broken = () => {
    const { client } = db(true);
    const from = client.from.bind(client);
    (client as unknown as { from: unknown }).from = (table: string) => {
      const builder = from(table);
      if (table !== "food_refs") return builder;
      const select = builder.select.bind(builder);
      builder.select = ((columns: string) => columns === "id"
        ? makeQueryBuilder(() => ({ data: null, error: { message: "down", code: "XX000" } }), table)
        : select(columns)) as typeof builder.select;
      return builder;
    };
    return client;
  };
  const marked = await loadMarkedRecipeDetail(broken(), A, "stew");
  expect([marked?.recipe.ruleMark?.verdict, marked?.rulesFingerprint]).toEqual(["blocked", null]);
  await expect(loadRecipeDetail(broken(), A, "stew")).rejects.toMatchObject({ code: "recipe_policy_unavailable" });
});
