/**
 * Phase 20 2a R6 (D11): POST /api/recipes/[id]/swaps. The real D4 admission (`candidateFoods`) runs
 * over the in-memory PostgREST double; only access, the rate limit, the recipe read and the coach's
 * evidence cache are faked. Negatives first: a blocked or unverified food never appears, 409/503 offer
 * nothing, and the kosher dish rule withholds butter beside chicken and everything when evidence is
 * unknown.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import type { CatalogRecipe, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables, type WorldOptions } from "@/tests/helpers/world-fixtures";
import { ingredient, recipe } from "./fixture";

const RECIPE_ID = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({ client: null as unknown, recipe: null as unknown, evidence: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: vi.fn(async () => ({ userId: A, client: mocks.client })) }));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getCatalogRecipe: vi.fn(async () => mocks.recipe) }));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async () => mocks.evidence,
}));

const { POST } = await import("@/app/api/recipes/[id]/swaps/route");

const known = (value: number): RecipeNutrient => ({ value, status: "known", sourceRevisionId: 1 });
const line = (seq: number, name: string, grams: number, [protein, carbs, fat]: [number, number, number],
  foodRefId: string | null = null) => ingredient({ seq, name, grams, quantity: grams, foodRefId,
  nutrition: { kcal: known(protein * 4 + carbs * 4 + fat * 9), protein: known(protein), carbs: known(carbs), fat: known(fat) } });
const chickenDish = (extra: ReturnType<typeof line>[] = []): CatalogRecipe => recipe({
  recipeId: RECIPE_ID, revisionId: "rev-1", name: "Chicken and rice",
  ingredients: [line(1, "Chicken breast", 200, [62, 0, 7], "ref-chicken"), line(2, "Olive oil", 10, [0, 0, 10]),
    line(3, "Rice, white", 150, [4, 42, 0.4]), ...extra] });

/** The account's foods beyond the fixture's: each an Eats ref with name evidence unless `unverified`. */
function tables(options: WorldOptions, foods: { id: string; name: string; per100: [number, number, number];
  unverified?: boolean }[]) {
  const base = worldTables(options);
  const evidence = eatsEvidence();
  for (const food of foods) {
    const own = { id: food.id, user_id: A, name: food.name,
      per_100g: { protein: food.per100[0], carbohydrate: food.per100[1], fat_total: food.per100[2] } };
    base.user_foods.push(own);
    base.food_refs.push({ id: `ref-${food.id}`, kind: "user", catalog_food_id: null, user_food_id: food.id, user_foods: own });
    base.user_food_prefs.push({ user_id: A, food_ref_id: `ref-${food.id}`, status: "eats", role: "fat" });
    if (!food.unverified) {
      (evidence.byIdentity as Record<string, unknown>)[`ref:ref-${food.id}`] = {
        ...evidence.byIdentity["ref:ref-bread"], foodName: food.name };
    }
  }
  mocks.evidence = evidence;
  return base;
}

const FATS = [
  { id: "butter", name: "Butter", per100: [0.9, 0.1, 81] as [number, number, number] },
  { id: "avocado-oil", name: "Avocado oil", per100: [0, 0, 100] as [number, number, number] },
  { id: "peanut-oil", name: "Peanut oil", per100: [0, 0, 100] as [number, number, number] },
  { id: "coconut-oil", name: "Coconut oil", per100: [0, 0, 99] as [number, number, number], unverified: true },
];

function setup(options: WorldOptions = {}, dish = chickenDish()) {
  const fake = fakeDb(tables(options, FATS) as Record<string, Row[]>);
  mocks.client = fake.client;
  mocks.recipe = dish;
  return fake;
}

async function post(body: unknown) {
  const res = await POST(new Request(`http://x/api/recipes/${RECIPE_ID}/swaps`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  { params: Promise.resolve({ id: RECIPE_ID }) });
  return { status: res.status, body: await res.json() };
}
const names = (body: { candidates: { name: string }[] }) => body.candidates.map((row) => row.name);

beforeEach(() => {
  vi.stubEnv("OPEN_WORLD_ENABLED", "1");
  vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
});

describe("only admitted foods are offered", () => {
  it("never offers a blocked or an unverified food", async () => {
    setup({ allergens: ["peanuts"] });
    const { status, body } = await post({ revisionId: "rev-1", seq: 2, applied: [] });
    expect(status).toBe(200);
    expect(names(body)).not.toContain("Peanut oil");
    expect(names(body)).not.toContain("Coconut oil");
    expect(names(body)).toEqual(expect.arrayContaining(["Avocado oil", "Butter"]));
  });

  it("offers only the line's main macro and never the line's own food", async () => {
    setup();
    const { body } = await post({ revisionId: "rev-1", seq: 1, applied: [] });
    expect(names(body)).toEqual([]);
    const fats = await post({ revisionId: "rev-1", seq: 2, applied: [] });
    expect(names(fats.body)).not.toContain("Bread, whole-wheat");
    expect(fats.body.candidates[0]).toMatchObject({ perGram: { fat: 1, protein: 0, carbs: 0, kcal: 9 },
      token: { rulesVersion: 5, evidenceVersion: 2 } });
  });

  it("a stale revision or an applied swap outside the admitted set offers nothing", async () => {
    setup();
    expect((await post({ revisionId: "rev-0", seq: 2, applied: [] })).body)
      .toEqual({ candidates: [], token: null, reason: "revision_changed" });
    expect((await post({ revisionId: "rev-1", seq: 3, applied: [{ seq: 2, foodRefId: "ref-coconut-oil" }] })).body)
      .toMatchObject({ candidates: [], reason: "swap_not_admitted" });
  });
});

describe("a rule read that fails or moves offers nothing (409 / 503)", () => {
  it("answers no candidates when a rule review is pending, a read fails, or the rules change", async () => {
    setup({ review: true });
    expect((await post({ revisionId: "rev-1", seq: 2, applied: [] })).body)
      .toEqual({ candidates: [], token: null, reason: "rule_review_required" });

    const fake = setup();
    const from = fake.client.from.bind(fake.client);
    (fake.client as unknown as { from: unknown }).from = (table: string) => {
      if (table === "constraint_profiles") throw new HttpError(503, "admission_unavailable", "down");
      return from(table);
    };
    expect((await post({ revisionId: "rev-1", seq: 2, applied: [] })).body)
      .toMatchObject({ candidates: [], reason: "admission_unavailable" });

    const moving = setup();
    let reads = 0;
    const read = moving.client.from.bind(moving.client);
    (moving.client as unknown as { from: unknown }).from = (table: string) => {
      if (table === "account_rules_clock" && ++reads === 3) moving.tables.account_rules_clock[0].rules_rev = 6;
      return read(table);
    };
    expect((await post({ revisionId: "rev-1", seq: 2, applied: [] })).body)
      .toEqual({ candidates: [], token: null, reason: "rules_changed" });
  });
});

describe("the kosher dish rule (checkPlateRules)", () => {
  it("withholds butter beside chicken for a kosher account; offers it without the rule", async () => {
    setup({ flags: ["kosher"] });
    const kosher = await post({ revisionId: "rev-1", seq: 2, applied: [] });
    expect(names(kosher.body)).not.toContain("Butter");
    expect(names(kosher.body)).toContain("Avocado oil");
    setup();
    expect(names((await post({ revisionId: "rev-1", seq: 2, applied: [] })).body)).toContain("Butter");
  });

  it("withholds every candidate when a line's meat or dairy evidence is unknown", async () => {
    setup({ flags: ["kosher"] }, chickenDish([line(4, "House sauce", 30, [1, 2, 3])]));
    expect((await post({ revisionId: "rev-1", seq: 2, applied: [] })).body.candidates).toEqual([]);
  });

  it("checks with every swap already applied: butter applied to the oil withholds chicken", async () => {
    const fake = setup({ flags: ["kosher"] });
    fake.tables.user_food_prefs.find((row) => row.food_ref_id === "ref-chicken")!.role = "protein";
    const dish = recipe({ recipeId: RECIPE_ID, revisionId: "rev-1", ingredients: [
      line(1, "Tofu", 200, [32, 4, 8]), line(2, "Olive oil", 10, [0, 0, 10]), line(3, "Rice, white", 150, [4, 42, 0.4])] });
    mocks.recipe = dish;
    const before = await post({ revisionId: "rev-1", seq: 1, applied: [] });
    expect(names(before.body)).toContain("Chicken breast, roasted");
    const after = await post({ revisionId: "rev-1", seq: 1, applied: [{ seq: 2, foodRefId: "ref-butter" }] });
    expect(names(after.body)).not.toContain("Chicken breast, roasted");
  });
});
