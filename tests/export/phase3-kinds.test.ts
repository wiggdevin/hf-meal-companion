import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor, uuid } from "../log/fixtures";
import { csvLines, expectJson, exportReq, syncOp } from "./_helpers";

vi.mock("server-only", () => ({}));
const { csvDocument } = await import("@/lib/export/csv");
const { decodeTextCursor, encodeTextCursor, FAVORITE_COLUMNS, favoriteRowValues,
  RECIPE_COLUMNS, recipeRowValues, WATER_COLUMNS, waterRowValues } = await import("@/lib/server/export");
const { GET } = await import("../../app/api/export/route");
const PER_100G = { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3, fiber_total: 0.4 };
const run = HAS_BRANCH ? describe : describe.skip, RECIPE = uuid(9001), DATE = "2099-12-31";
let favRefId = "";
describe("phase 3 export columns", () => {
  it("names columns in order, maps rows, guards formulas and round-trips text cursors", () => {
    expect([RECIPE_COLUMNS, FAVORITE_COLUMNS, WATER_COLUMNS]).toEqual([
      ["recipe_id", "name", "revision_rev", "created_at", "servings", "seq", "food_ref_id", "description", "grams",
        "energy_kcal", "protein_g", "carbohydrate_g", "fat_g", "fiber_g", "nutrition_coverage", "nutrition_complete"],
      ["kind", "id", "name", "sort", "added_at"],
      ["local_date", "cups", "goal", "goal_training_cups", "goal_rest_cups"]]);
    const vals = recipeRowValues({ recipe_id: "r1", name: "Rice tray", revision_rev: 2,
      created_at: "2026-09-19T10:00:00.000Z", servings: 4, seq: 1, food_ref_id: "ref", description: "Rice, white, cooked",
      grams: 400, energy_kcal: 130, protein_g: 2.7, carbohydrate_g: 28, fat_g: 0.3, fiber_g: null,
      nutrition_coverage: 0.5, nutrition_complete: false });
    expect([vals.at(0), vals.at(-3), ...vals.slice(-2)]).toEqual(["r1", null, 0.5, "false"]);
    const csv = csvDocument(FAVORITE_COLUMNS, [favoriteRowValues({ kind: "food", id: "f1", name: "=cmd|calc", sort: 1,
      added_at: "2026-09-19T10:00:00.000Z" })], ["Data from Open Food Facts, licensed under the Open Database License (ODbL)."]);
    expect([csv.includes("'=cmd|calc"), csv.includes("# Data from Open Food Facts")]).toEqual([true, true]);
    expect(waterRowValues({ local_date: "2026-09-19", cups: 5, goal: 8, goal_training_cups: 10, goal_rest_cups: 7 }))
      .toEqual(["2026-09-19", 5, 8, 10, 7]);
    expect(decodeTextCursor(encodeTextCursor("food:f1"))).toBe("food:f1");
    expect(() => decodeTextCursor("%%%")).toThrow();
  });
});
const kindSuite = (title: string, testName: string, query: string, cols: string[],
  seed: (admin: SupabaseClient, client: SupabaseClient, uid: string) => Promise<string>,
  cleanup: (admin: SupabaseClient) => Promise<void>) => run(title, () => {
  let cookieA = "", cookieB = "", prefix = "", admin: SupabaseClient;
  beforeAll(async () => {
    pointRequestClientAtBranch();
    const u = await createTestUsers();
    admin = u.admin;
    prefix = await seed(admin, u.a.client, u.a.userId);
    [cookieA, cookieB] = await Promise.all([sessionCookieFor(u.a.client), sessionCookieFor(u.b.client)]);
  });
  afterAll(() => cleanup(admin));
  beforeEach(resetRateLimits);
  it(testName, async () => {
    const res = await GET(exportReq(`${query}&format=csv`, cookieA));
    expect(res.status).toBe(200);
    const lines = await csvLines(res);
    expect([lines[0], lines.some((l) => l.startsWith(prefix))]).toEqual([cols.join(","), true]); // user a is shared
    expect((await expectJson(await GET(exportReq(`${query}&format=json`, cookieB)), 200)).rows).toEqual([]);
  });
});
kindSuite("GET /api/export?kind=recipes", "streams the recipe's revision items as CSV, and hides them from another user",
  "kind=recipes", RECIPE_COLUMNS, async (admin, client, uid) => {
    const rice = await seedCatalogFood(admin, uid,
      { sourceId: "p3-kinds-rice", description: "Rice, white, cooked", per100g: PER_100G });
    await syncOp(client, uid, "recipes", RECIPE, "create", null, { id: RECIPE, name: "Rice tray", servings: 4,
      items: [{ seq: 1, food_ref_id: rice.foodRefId, qty: 1, unit: "g", grams: 400, state: "cooked" }] });
    return `${RECIPE},Rice tray,1,`;
  }, async (admin) => {
    await admin.from("recipes").delete().eq("id", RECIPE);
    await admin.from("user_foods").delete().eq("id", RECIPE).eq("kind", "recipe");
    await dropCatalogFoods(admin, "p3-kinds-");
  });
kindSuite("GET /api/export?kind=favorites", "streams a starred food as CSV, and hides it from another user",
  "kind=favorites", FAVORITE_COLUMNS, async (admin, client, uid) => {
    const food = await seedCatalogFood(admin, uid, { sourceId: "p3-fav-rice", description: "White rice", per100g: PER_100G });
    favRefId = food.foodRefId;
    await syncOp(client, uid, "favorites_foods", favRefId, "create", null, { food_ref_id: favRefId, sort: 1 });
    return `food,${favRefId},White rice,1,`;
  }, async (admin) => {
    await admin.from("favorites_foods").delete().eq("food_ref_id", favRefId);
    await dropCatalogFoods(admin, "p3-fav-");
  });
kindSuite("GET /api/export?kind=water", "streams a day's cups with the goal as CSV, and hides it from another user",
  `kind=water&from=${DATE}&to=${DATE}`, WATER_COLUMNS, async (_admin, client, uid) => {
    await syncOp(client, uid, "water_log", DATE, "create", null, { cups: 5 });
    return `${DATE},5,`;
  }, async (admin) => { await admin.from("water_log").delete().eq("local_date", DATE); });
