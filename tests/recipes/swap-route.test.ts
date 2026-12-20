/** Phase 20 2a R6 (D11): POST /api/recipes/[id]/swaps with real admission and build trace. Plate layer: swap-plate.test.ts. */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables, type WorldOptions } from "@/tests/helpers/world-fixtures";
import { macroLine, postJson } from "./_support";
import { recipe } from "./fixture";

const RECIPE_ID = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({ client: null as unknown, recipe: null as unknown, evidence: null as unknown }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: vi.fn(async () => ({ userId: A, client: mocks.client })) }));
vi.mock("@/lib/recipe-catalog/repository", () => ({ getCatalogRecipe: vi.fn(async () => mocks.recipe) }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => mocks.evidence }));
vi.mock("@/lib/dev/freshness", () => ({ readFreshness: () => null }));
const { POST } = await import("@/app/api/recipes/[id]/swaps/route");

const dish = () => recipe({ recipeId: RECIPE_ID, revisionId: "rev-1", name: "Chicken and rice", ingredients: [
  macroLine(1, "Chicken breast", 200, [62, 0, 7], { foodRefId: "ref-chicken" }),
  macroLine(2, "Olive oil", 10, [0, 0, 10]), macroLine(3, "Rice, white", 150, [4, 42, 0.4])] });
const FATS: [string, string, [number, number, number], boolean?][] = [
  ["butter", "Butter", [0.9, 0.1, 81]], ["avocado-oil", "Avocado oil", [0, 0, 100]],
  ["peanut-oil", "Peanut oil", [0, 0, 100]], ["coconut-oil", "Coconut oil", [0, 0, 99], true]];
function setup(options: WorldOptions = {}) {
  const base = worldTables(options); const evidence = { ...eatsEvidence(), preferenceFlags: options.flags ?? [] };
  for (const [id, name, [p, c, f], unverified] of FATS) {
    const own = { id, user_id: A, name, per_100g: { protein: p, carbohydrate: c, fat_total: f } };
    base.user_foods.push(own);
    base.food_refs.push({ id: `ref-${id}`, kind: "user", catalog_food_id: null, user_food_id: id, user_foods: own });
    base.user_food_prefs.push({ user_id: A, food_ref_id: `ref-${id}`, status: "eats", role: "fat" });
    if (!unverified) (evidence.byIdentity as Record<string, unknown>)[`ref:ref-${id}`] = {
      ...evidence.byIdentity["ref:ref-bread"], foodName: name };
  }
  mocks.evidence = evidence; const fake = fakeDb(base as Record<string, Row[]>);
  mocks.client = fake.client; mocks.recipe = dish(); return fake;
}
const post = (body: unknown) => postJson(POST, `http://x/api/recipes/${RECIPE_ID}/swaps`, body, RECIPE_ID);
const names = (b: { candidates: { name: string }[] }) => b.candidates.map((r) => r.name);
beforeEach(() => { vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*"); });

describe("POST /api/recipes/[id]/swaps", () => {
  it("enforces admission, main-macro matching, revision/applied checks, 409/503/400, kosher, and build trace", async () => {
    setup({ allergens: ["peanuts"] });
    const r = await post({ revisionId: "rev-1", seq: 2, applied: [] });
    expect([r.status, names(r.body).includes("Peanut oil"), names(r.body).includes("Coconut oil")]).toEqual([200, false, false]);
    expect(names(r.body)).toEqual(expect.arrayContaining(["Avocado oil", "Butter"]));

    setup();
    expect(names((await post({ revisionId: "rev-1", seq: 1, applied: [] })).body)).toEqual([]);
    const fats = await post({ revisionId: "rev-1", seq: 2, applied: [] });
    expect(names(fats.body)).not.toContain("Bread, whole-wheat");
    expect(fats.body.candidates[0]).toMatchObject({ perGram: { fat: 1, protein: 0, carbs: 0, kcal: 9 },
      token: { rulesVersion: 5, evidenceVersion: 2 } });
    expect((await post({ revisionId: "rev-0", seq: 2, applied: [] })).body)
      .toEqual({ candidates: [], token: null, reason: "revision_changed" });
    expect((await post({ revisionId: "rev-1", seq: 3, applied: [{ seq: 2, foodRefId: "ref-coconut-oil" }] })).body)
      .toMatchObject({ candidates: [], reason: "swap_not_admitted" });
    expect((await post({ revisionId: "rev-1", seq: 3, applied: [{ seq: 2, foodRefId: "ref-butter" },
      { seq: 2, foodRefId: "ref-avocado-oil" }] })).status).toBe(400);

    setup({ review: true });
    expect(await post({ revisionId: "rev-1", seq: 2, applied: [] }))
      .toEqual({ status: 409, body: { candidates: [], token: null, reason: "rule_review_required" } });
    const fake = setup(); const from = fake.client.from.bind(fake.client);
    (fake.client as unknown as { from: unknown }).from = (t: string) => {
      if (t === "constraint_profiles") throw new HttpError(503, "admission_unavailable", "down"); return from(t);
    };
    expect(await post({ revisionId: "rev-1", seq: 2, applied: [] }))
      .toMatchObject({ status: 503, body: { candidates: [], reason: "admission_unavailable" } });
    const moving = setup(); let reads = 0; const read = moving.client.from.bind(moving.client);
    (moving.client as unknown as { from: unknown }).from = (t: string) => {
      if (t === "account_rules_clock" && ++reads === 3) moving.tables.account_rules_clock[0].rules_rev = 6; return read(t);
    };
    expect(await post({ revisionId: "rev-1", seq: 2, applied: [] }))
      .toEqual({ status: 409, body: { candidates: [], token: null, reason: "rules_changed" } });

    setup({ flags: ["kosher"] });
    const k = await post({ revisionId: "rev-1", seq: 2, applied: [] });
    expect([k.status, names(k.body)]).toEqual([200, []]);
    setup();
    expect(names((await post({ revisionId: "rev-1", seq: 2, applied: [] })).body))
      .toEqual(expect.arrayContaining(["Avocado oil", "Butter"]));
    const { default: config } = await import("@/next.config");
    expect(config.outputFileTracingIncludes?.["/api/recipes/[id]/swaps"] ?? [])
      .toContain("./lib/foods/universe/artifacts/substitute-graph.json");
    expect(existsSync("lib/foods/universe/artifacts/substitute-graph.json")).toBe(true);
  });
});
