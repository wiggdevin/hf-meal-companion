import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { recipeSearchFromWish } from "@/lib/coach/recipe-query";
import { FOOD_DB } from "@/lib/food-db";
import { catalogWarmFood } from "@/lib/foods/catalog-ingredients";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { pilotSrLegacySource, reviewedPilotFoodDbIds } from "@/lib/recipe-catalog/pilot-sr-legacy";
import { dishSearchTerms } from "@/lib/recipe-catalog/query";
import { searchCatalog } from "@/lib/recipe-catalog/repository";
import { RECIPE_MACROS } from "@/lib/recipe-catalog/types";
import { summarizeExclusions } from "@/lib/recipes/candidates";
import { recipeEligibility } from "@/lib/recipes/eligibility";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { resolvePilotCatalogRevisions } from "@/lib/server/recipe-pilot-identity";
import { formatRow, readOnlyClient, reasonCodes, reportRows, type Row } from "@/scripts/recipe-coverage";
import { createFakeSupabase } from "./_fake_supabase";

const recipes = pilotRecipes();
const eggToast = recipes.find((r) => r.recipeId === "egg-spinach-toast-plates")!;
const bread = recipes.find((r) => r.ingredients.some((i) => i.foodDbId === "whole-wheat-bread"))!;
const rule = (kind: "cuisine" | "ingredient" | "guidance", text: string | null) => ({ id: crypto.randomUUID(), kind, text });
const USER = "11111111-1111-4111-8111-111111111111";
const PROD = { NODE_ENV: "production", SUPABASE_URL: "https://db.example",
  NEXT_PUBLIC_SUPABASE_URL: undefined, RECIPE_PLANNING_USER_IDS: undefined };

function pageDb(count: number, superseded = 0) {
  const ranges: Record<string, [number, number][]> = {};
  const revs = Array.from({ length: count }, (_, r) => Array.from({ length: superseded + 1 }, (_, v) => ({
    id: `rev-${r}-${v}`, recipe_id: `recipe-${r}`, name: `Dish ${String(r).padStart(2, "0")}`,
    cuisine: null, dish_tags: [], active_minutes: 10, total_minutes: 10, effort: "minimal",
    servings: 1, yield_grams: null, yield_status: "unknown", min_serving_fraction: 0.5,
    max_serving_fraction: 2, nutrition_per_serving: {},
  }))).flat();
  const roots = Array.from({ length: count }, (_, r) => ({
    id: `recipe-${r}`, current_revision_id: `rev-${r}-${superseded}`, publication_state: "published",
    slug: `recipe-${r}`, author: "Meal Companion", source_url: null, rights_kind: "original",
    rights_record: "test", source_revision: "v1", kitchen_tested: false, withdrawal_reason: null,
  }));
  const { client } = createFakeSupabase({
    tables: { recipe_catalog_revisions: revs, recipe_catalog: roots },
    rangeLog: ranges,
    dynamic: (tbl, ids) => tbl === "recipe_catalog_items"
      ? (ids ?? []).map((id) => ({ recipe_revision_id: id, seq: 1, name: "Beans", food_ref_id: null,
        food_revision_id: null, food_db_id: "beans", quantity: 1, unit: "g", grams: 1, state: "raw",
        required: true, purchase_grams: 1, purchase_conversion_status: "known", nutrition: {}, allergen_evidence: {} }))
      : tbl === "recipe_catalog_steps" ? (ids ?? []).map((id) => ({ recipe_revision_id: id, seq: 1, instruction: "Serve." })) : null,
  });
  return { client, ranges };
}

describe("pilot corpus, identities & pagination", () => {
  it("contains 24 complete original recipes with estimated USDA-backed macros and key archetypes", () => {
    const known = new Set(FOOD_DB.map((row) => row.id));
    expect(recipes).toHaveLength(24);
    for (const r of recipes) {
      expect([r.source.rightsKind, r.source.kitchenTested]).toEqual(["original", false]);
      expect(r.source.rightsRecord).toMatch(/not kitchen-tested/i);
      expect([r.steps.length >= 3, r.ingredients.length >= 4, r.servings > 0]).toEqual([true, true, true]);
      for (const it of r.ingredients) {
        expect([known.has(it.foodDbId ?? ""), (it.grams ?? 0) > 0, it.foodRefId]).toEqual([true, true, null]);
        for (const k of RECIPE_MACROS) {
          expect(it.nutrition[k]).toMatchObject({ status: "estimated", sourceKey: `food-db:${it.foodDbId}` });
          expect(it.nutrition[k].value).toBeTypeOf("number");
        }
      }
      for (const k of RECIPE_MACROS) {
        expect([r.nutritionPerServing[k].status, typeof r.nutritionPerServing[k].value]).toEqual(["estimated", "number"]);
      }
    }
    expect(recipes.some((r) => /beef/i.test(r.name) && r.dishTags.includes("stew"))).toBe(true);
    expect(recipes.some((r) => r.dishTags.includes("stew") && r.dishTags.includes("vegetarian"))).toBe(true);
    const heatRe = /\b(heat|cook|boil|toast|bake|fry|roast)\b/i;
    expect(recipes.some((r) => r.effort === "none" && r.steps.every((s) => !heatRe.test(s.text)))).toBe(true);
    expect(recipes.some((r) => (r.totalMinutes ?? Infinity) <= 20)).toBe(true);
  });

  it("maps the 30 reviewed SR Legacy foods strictly by source key and active description", async () => {
    const used = new Set(recipes.flatMap((r) => r.ingredients.map((i) => i.foodDbId).filter((id): id is string => !!id)));
    expect(new Set(reviewedPilotFoodDbIds())).toEqual(used);
    const keys = [...used].map((id) => pilotSrLegacySource(id));
    expect([keys.every((k) => k?.source === "fdc_sr_legacy"), new Set(keys.map((k) => k?.sourceId)).size]).toEqual([true, 30]);
    expect([pilotSrLegacySource("rolled-oats-dry")?.sourceId, pilotSrLegacySource("water")?.sourceId,
      pilotSrLegacySource("unreviewed-food")]).toEqual(["173904", "174158", null]);

    const okLog: { table: string; filters: unknown[] }[] = [];
    const ok = createFakeSupabase({
      filterLog: okLog,
      tables: {
        catalog_foods: [{ id: 12, source: "fdc_sr_legacy", source_id: "173904" },
          { id: 13, source: "fdc_sr_legacy", source_id: "174158" }],
        catalog_food_revisions: [{ id: 101, catalog_food_id: 12, is_active: true,
          description: pilotSrLegacySource("rolled-oats-dry")!.description }],
      },
    });
    const mapped = await resolvePilotCatalogRevisions(ok.client, ["rolled-oats-dry", "water", "rolled-oats-dry"]);
    expect([mapped.get("rolled-oats-dry"), mapped.has("water")]).toEqual([{ catalogFoodId: 12, revisionId: 101 }, false]);
    expect(okLog).toEqual([
      { table: "catalog_foods", filters: [["eq", "source", "fdc_sr_legacy"], ["in", "source_id", ["173904", "174158"]]] },
      { table: "catalog_food_revisions", filters: [["eq", "is_active", true], ["in", "catalog_food_id", [12, 13]]] },
    ]);

    const emptyLog: { table: string; filters: unknown[] }[] = [];
    expect(await resolvePilotCatalogRevisions(createFakeSupabase({ filterLog: emptyLog }).client, ["unreviewed-food"]))
      .toEqual(new Map());
    expect(emptyLog).toEqual([]);
    const bad = createFakeSupabase({ tables: {
      catalog_foods: [{ id: 12, source: "fdc_sr_legacy", source_id: "173904" }],
      catalog_food_revisions: [{ id: 101, catalog_food_id: 12, is_active: true, description: "Different food" }],
    } });
    await expect(resolvePilotCatalogRevisions(bad.client, ["rolled-oats-dry"])).rejects.toThrow(/description differs/);
  });

  it("paginates current revisions only, allows 64, and fails explicitly at 65", async () => {
    const p2 = pageDb(26);
    const rows26 = await searchCatalog(p2.client, { query: "", limit: 3 });
    expect([rows26.length, rows26.at(-1)?.name, p2.ranges.recipe_catalog_revisions]).toEqual([26, "Dish 25", [[0, 24], [25, 49]]]);
    const oldRevs = await searchCatalog(pageDb(24, 3).client, { query: "" });
    expect([oldRevs.length, oldRevs.every((r) => r.revisionId.endsWith("-3"))]).toEqual([24, true]);
    await expect(searchCatalog(pageDb(64, 1).client, { query: "" })).resolves.toHaveLength(64);
    await expect(searchCatalog(pageDb(65).client, { query: "" })).rejects.toMatchObject({ status: 503, code: "recipe_catalog_cap" });
  });
});

describe("boundaries, ingredient evidence, access gate & coverage harness", () => {
  it.each([
    ["find me a stew recipe please", ["stew"]],
    [recipeSearchFromWish("can you please search for amazing stew recipes that I can eat for dinner").search.query, ["stew"]],
    ["breakfast burrito", ["breakfast", "burrito"]],
    ["show me a recipe", []],
  ])("extracts dishSearchTerms(%j)", (input, expected) => expect(dishSearchTerms(input)).toEqual(expected));

  it("enforces Avoid aliases, custom rules, missing evidence, invalid rules, and catalog labels", async () => {
    expect(avoidFoodDbIds(["Bread, whole-wheat"])).toContain("whole-wheat-bread");
    expect([avoidFoodDbIds(["Bread"]).includes("whole-wheat-bread"), avoidFoodDbIds(["Bread"]).length > 1]).toEqual([true, true]);
    const item = bread.ingredients.find((i) => i.foodDbId === "whole-wheat-bread")!;
    const refId = crypto.randomUUID();
    const withRef = { ...bread, ingredients: bread.ingredients.map((i) =>
      i.seq === item.seq ? { ...i, foodRefId: refId, catalogFoodRevisionId: 1 } : i) };
    for (const [r, input] of [
      [bread, { explicitAvoidFoodDbIds: avoidFoodDbIds(["Bread, whole-wheat"]) }],
      [bread, { explicitAvoidNames: ["Whole wheat bread"] }],
      [withRef, { explicitAvoidFoodRefIds: [refId] }],
    ] as const) expect(recipeEligibility(r, { profile: EMPTY_PROFILE, ...input }).reasons.some((e) => e.code === "avoid_list")).toBe(true);

    const both = recipeEligibility(eggToast, { profile: { ...EMPTY_PROFILE, banned_categories: ["simple_sugars"] },
      explicitAvoidFoodDbIds: ["egg-hard-boiled"], preferenceFlags: ["vegetarian"] });
    expect(["avoid_list", "facet_evidence"].every((c) => both.reasons.some((r) => r.code === c))).toBe(true);
    expect(summarizeExclusions([{ revisionId: eggToast.revisionId, eligibility: both }])).toEqual([
      "Some recipes conflict with your Avoid list or food rules.",
      "Some ingredients need preference or restriction evidence before they can be recommended.",
    ]);
    const custom = recipeEligibility(eggToast, { profile: { ...EMPTY_PROFILE,
      custom_rules: [rule("cuisine", "American"), rule("ingredient", "egg"), rule("guidance", "gentle foods")] as never } });
    const eggRuleHit = custom.reasons.some((r) => r.code === "policy_block" && /matches your rule against egg/.test(r.message));
    expect([custom.status, custom.reasons.some((r) => r.code === "custom_cuisine"), eggRuleHit]).toEqual(["blocked", true, true]);
    for (const [r, rules, code] of [
      [{ ...recipes[0], cuisine: null }, [rule("cuisine", "American")], "cuisine_evidence"],
      [recipes[0], [rule("ingredient", "peanut")], "ingredient_evidence"],
      [recipes[0], [rule("ingredient", null)], "invalid_rule"],
    ] as const) {
      const v = recipeEligibility(r, { profile: { ...EMPTY_PROFILE, custom_rules: rules as never } });
      expect([v.status, v.reasons.some((x) => x.code === code)]).toEqual(["unknown", true]);
    }

    const r = recipes[0];
    const tom = r.ingredients.find((i) => i.foodDbId === "crushed-tomatoes-canned")!;
    const p = { ...EMPTY_PROFILE, custom_rules: [rule("ingredient", "peanut")] as never };
    const sauce = catalogWarmFood({ id: 41, description: "Tomato sauce", brand: null, category: "Sauces",
      prep_state: null, catalog_portions: [], catalog_ingredients: [{ seq: 1, name: "tomatoes", raw_text: "Tomatoes, peanuts" }] });
    expect(recipeEligibility(r, { profile: p, evidenceBySeq: {
      [tom.seq]: { ingredientsText: sauce.ingredientsText, ingredientsTextIsLabel: sauce.labelComplete === true },
    } })).toMatchObject({ status: "blocked", reasons: expect.arrayContaining([
      expect.objectContaining({ code: "policy_block", ingredientSeq: tom.seq })]) });
    const canned = catalogWarmFood({ id: 42, description: "Tomatoes, canned", brand: null, category: "Vegetables",
      prep_state: "canned", catalog_portions: [], catalog_ingredients: [] });
    expect([canned.ingredientsText, canned.labelComplete]).toEqual([null, false]);
    expect(recipeEligibility(r, { profile: p, evidenceBySeq: {
      [tom.seq]: { ingredientsText: null, ingredientsTextIsLabel: false },
    } })).toMatchObject({ status: "unknown", reasons: expect.arrayContaining([
      expect.objectContaining({ code: "ingredient_evidence", ingredientSeq: tom.seq })]) });
    const routes = await Promise.all([
      import("@/app/api/shopping/periods/route"),
      import("@/app/api/shopping/periods/[id]/lines/route"),
      import("@/app/api/shopping/pantry/route"),
    ]);
    expect([typeof routes[0].POST, typeof routes[1].POST, typeof routes[2].PUT]).toEqual(["function", "function", "function"]);
  });

  it.each([
    ["closed in prod", USER, PROD, false],
    ["listed UUID", USER, { ...PROD, RECIPE_PLANNING_USER_IDS: USER }, true],
    ["unlisted UUID", "22222222-2222-4222-8222-222222222222", { ...PROD, RECIPE_PLANNING_USER_IDS: USER }, false],
    ["wildcard", USER, { ...PROD, RECIPE_PLANNING_USER_IDS: "*" }, true],
    ["local non-prod", USER, { ...PROD, NODE_ENV: "development", SUPABASE_URL: "http://127.0.0.1:3105" }, true],
  ])("recipeAccessEnabled: %s", (_l, uid, env, exp) => expect(recipeAccessEnabled(uid, env)).toBe(exp));

  it("readOnlyClient blocks writes/auth/storage/functions and redacts account recipe names", () => {
    const client = readOnlyClient(createClient("http://127.0.0.1:1", "test-key", { auth: { persistSession: false } }));
    for (const target of [client, client.schema("public")]) {
      for (const m of ["insert", "upsert", "update", "delete"] as const) {
        expect(() => (target.from("recipe_catalog")[m] as (v?: unknown) => unknown)({}))
          .toThrow(`read-only harness: ${m} on recipe_catalog refused`);
      }
      expect(() => target.rpc("recipe_log_consumed")).toThrow("rpc refused");
      expect(typeof target.from("recipe_catalog").select("id").eq).toBe("function");
    }
    for (const [fn, msg] of [[() => client.storage, "storage refused"], [() => client.functions, "functions refused"],
      [() => client.auth, "auth refused"], [() => client.auth.admin, "auth refused"]] as const) expect(fn).toThrow(msg);
    const leaky: Row = { scenario: "query:salmon", profile: "account", count: 2, names: ["Secret salmon plate"], reasons: [] };
    expect(formatRow(leaky)).toBe("account    2  query:salmon");
    expect(JSON.stringify(reportRows([leaky]))).not.toContain("Secret");
    const empty: Row = { scenario: "query:beef", profile: "account", count: 0, reasons: reasonCodes([
      "Some recipes conflict with your Avoid list or food rules.",
      "Some ingredients need preference or restriction evidence before they can be recommended.",
    ]) };
    expect(formatRow(empty)).toBe("account    0  query:beef  (rules_conflict, evidence_missing)");
    const open: Row = { scenario: "query:salmon", profile: "no-rules", count: 1, names: ["Salmon plate"], reasons: [] };
    expect([formatRow(open).includes("[Salmon plate]"), reportRows([open])[0].names]).toEqual([true, ["Salmon plate"]]);
  });
});
