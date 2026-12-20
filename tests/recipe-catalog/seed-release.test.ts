import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { pilotSrLegacySource, reviewedPilotFoodDbIds } from "@/lib/recipe-catalog/pilot-sr-legacy";
import { pilotManifest, preflightPilotCatalog, seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";
import { appendRevision, planRepair, type Snapshot } from "@/scripts/repair-recipe-food-mapping";
import { runPilotWarm, warmOptions } from "@/scripts/warm-pilot-recipe-facets";
import { createFakeSupabase, type Row } from "./_fake_supabase";

const clientHolder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => clientHolder.client }));
import { resolveSeedTarget, runSeed } from "@/scripts/seed-recipe-catalog";

const PROD = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "secret-placeholder", SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst" };
const LOCAL = { SUPABASE_TEST_URL: "http://127.0.0.1:54321", SUPABASE_TEST_SERVICE_ROLE_KEY: "test-key" };
const seedDb = (initial: Row[] = [], failOnceAt?: string) => createFakeSupabase({
  failOnceAt,
  tables: { recipe_catalog: [...initial], recipe_catalog_revisions: [], recipe_catalog_items: [],
    recipe_catalog_steps: [], catalog_foods: [], catalog_food_revisions: [], food_refs: [] },
});
const repairSnap = (): Snapshot => ({
  roots: [{ id: "root", slug: "banana-yogurt-overnight-oats", source_revision: "original-pilot-v1",
    publication_state: "published", current_revision_id: "old" }],
  revisions: [{ id: "old", recipe_id: "root", rev: 1, name: "Oats", cuisine: null, dish_tags: [],
    active_minutes: 1, total_minutes: 2, effort: "none", servings: 2, yield_grams: null, yield_status: "unknown",
    min_serving_fraction: 0.5, max_serving_fraction: 2, nutrition_per_serving: {} }],
  items: [{ recipe_revision_id: "old", seq: 1, name: "Banana", food_ref_id: null, food_revision_id: null,
    food_db_id: "banana", quantity: 1, unit: "g", grams: 100, state: "raw", required: true,
    purchase_grams: 100, purchase_conversion_status: "known", nutrition: { kcal: 89 }, allergen_evidence: {} }],
  steps: [{ recipe_revision_id: "old", seq: 1, instruction: "Slice the banana." }],
  seals: new Set(), identities: new Map([["banana", { catalogFoodId: 10, revisionId: 20 }]]), refs: new Map([[10, "ref-10"]]),
});

beforeEach(() => { clientHolder.client = null; });

describe("pilot seed release guard", () => {
  it("validates exact confirmed ref, origin, dry-run, and missing credentials", async () => {
    const args = ["--production", "--write", "--confirm-project-ref=abcdefghijklmnopqrst"];
    expect(resolveSeedTarget(args, PROD)).toMatchObject({ mode: "production" });
    expect(resolveSeedTarget(args, PROD)).not.toHaveProperty("key");
    for (const [a, e, rx] of [
      [args.slice(0, 2), PROD, /exact/], [[...args, args[2]], PROD, /exact/],
      [args, { ...PROD, SUPABASE_URL: "https://differentprojectref.supabase.co" }, /exact/],
      [args, { ...PROD, SUPABASE_URL: "http://abcdefghijklmnopqrst.supabase.co" }, /exact/],
      [["--write"], { ...LOCAL, SUPABASE_TEST_URL: PROD.SUPABASE_URL }, /loopback/],
    ] as const) expect(() => resolveSeedTarget([...a], e)).toThrow(rx);
    expect(pilotManifest()).toMatchObject({ recipes: 24, ingredientLines: 119, foodDbIds: 30 });
    const fake = seedDb();
    clientHolder.client = fake.client;
    expect(await runSeed([], LOCAL)).toContain("No database request made");
    expect(await runSeed(["--dry-run"], LOCAL)).toContain(`${pilotRecipes().length} to create`);
    await expect(runSeed(["--production", "--dry-run", args[2]], { ...PROD, SUPABASE_SERVICE_ROLE_KEY: undefined }))
      .rejects.toThrow(/service key is missing/);
    expect([fake.writes, fake.tables.recipe_catalog]).toEqual([[], []]);
  });

  it("skips published/withdrawn, blocks partial drafts, diagnoses failures, seeds once, and pins USDA identity", async () => {
    const [a, b] = pilotRecipes();
    const kept = seedDb([
      { id: "published-id", slug: a.recipeId, publication_state: "published", author: "Earlier author" },
      { id: "withdrawn-id", slug: b.recipeId, publication_state: "withdrawn", withdrawal_reason: "Rights" },
    ]);
    const originals = structuredClone(kept.tables.recipe_catalog);
    expect(await preflightPilotCatalog(kept.client)).toMatchObject({ toCreate: pilotRecipes().length - 2, skipped: 2 });
    expect([kept.tables.recipe_catalog, kept.writes]).toEqual([originals, []]);

    const partial = seedDb([{ id: "partial-id", slug: a.recipeId, publication_state: "draft",
      author: a.source.author, source_url: a.source.sourceUrl, rights_kind: a.source.rightsKind,
      rights_record: a.source.rightsRecord, source_revision: a.source.sourceRevision, kitchen_tested: a.source.kitchenTested }]);
    await expect(preflightPilotCatalog(partial.client)).rejects.toThrow(/provenance matches, 0 revisions, 0\/6 items, 0\/3 steps/);
    await expect(seedPilotCatalog(partial.client)).rejects.toThrow(/Unpublished pilot draft/);
    expect(partial.writes).toEqual([]);

    const fail = seedDb([], "recipe_catalog_steps:insert");
    await expect(seedPilotCatalog(fail.client)).rejects.toThrow(/Could not create pilot steps/);
    expect([fail.tables.recipe_catalog[0].publication_state, fail.tables.recipe_catalog_revisions.length,
      fail.tables.recipe_catalog_items.length]).toEqual(["draft", 1, 6]);
    const failWrites = fail.writes.length;
    await expect(seedPilotCatalog(fail.client)).rejects.toThrow(/1 revisions, 6\/6 items, 0\/3 steps/);
    expect(fail.writes).toHaveLength(failWrites);

    const fresh = seedDb();
    fresh.tables.catalog_foods.push({ id: 100, source: "fdc_sr_legacy", source_id: "173944" },
      { id: 101, source: "fdc_foundation", source_id: "different" });
    fresh.tables.catalog_food_revisions.push(
      { id: 200, catalog_food_id: 100, description: "Bananas, raw", is_active: true },
      { id: 201, catalog_food_id: 101, description: "Bananas, raw", is_active: true },
    );
    fresh.tables.food_refs.push({ id: "ref-100", kind: "catalog", catalog_food_id: 100 });
    const m = pilotManifest();
    expect(await seedPilotCatalog(fresh.client)).toEqual({ created: m.recipes, skipped: 0 });
    expect([fresh.tables.recipe_catalog_revisions.length, fresh.tables.recipe_catalog_items.length,
      fresh.tables.recipe_catalog_steps.length]).toEqual([m.recipes, m.ingredientLines, m.steps]);
    expect(fresh.tables.recipe_catalog.every((r) => r.publication_state === "published")).toBe(true);
    const bananas = fresh.tables.recipe_catalog_items.filter((r) => r.food_db_id === "banana");
    expect([bananas.length > 0, bananas.every((r) => r.food_revision_id === 200 && r.food_ref_id === "ref-100")]).toEqual([true, true]);
    const firstWrites = fresh.writes.length;
    expect(await seedPilotCatalog(fresh.client)).toEqual({ created: 0, skipped: m.recipes });
    expect(fresh.writes).toHaveLength(firstWrites);
  });
});

describe("append-only pilot mapping repair & targeted facet warm", () => {
  it("plans missing/conflicting/pending revisions and appends or reuses without mutating old rows", async () => {
    const s = repairSnap();
    expect(planRepair(s)).toMatchObject({ repairs: [{ missing: 1 }], missingCatalog: [], missingRefs: [], alreadyMapped: 0 });
    Object.assign(s.items[0], { food_ref_id: "ref-10", food_revision_id: 20 });
    expect(planRepair(s)).toMatchObject({ repairs: [], alreadyMapped: 1 });
    s.items[0].food_revision_id = 999;
    expect(() => planRepair(s)).toThrow(/conflicting catalog revision/);

    const p = repairSnap();
    p.revisions.push({ ...p.revisions[0], id: "orphan", rev: 2 });
    expect(planRepair(p).repairs[0].pending).toMatchObject({ revision: { id: "orphan" }, hasItems: false, hasSteps: false });
    p.items.push({ ...p.items[0], recipe_revision_id: "orphan", food_ref_id: "ref-10", food_revision_id: 20 });
    expect(planRepair(p).repairs[0].pending).toMatchObject({ hasItems: true, hasSteps: false });
    p.items.at(-1)!.name = "Different banana";
    expect(() => planRepair(p)).toThrow(/inconsistent pending items/);
    p.items.at(-1)!.name = "Banana"; p.seals.add("orphan");
    expect(() => planRepair(p)).toThrow(/sealed or inconsistent pending revision/);

    const copy = repairSnap();
    const writes: { table: string; kind: string; body: unknown }[] = [];
    const copyDb = createFakeSupabase({
      tables: { recipe_catalog: [{ id: "root", current_revision_id: "old", publication_state: "published" }],
        recipe_catalog_revisions: [], recipe_catalog_items: [], recipe_catalog_steps: [] },
      onWrite: (table, kind, body) => writes.push({ table, kind, body }),
    });
    await appendRevision(copyDb.client, planRepair(copy).repairs[0], copy);
    expect(writes.map((w) => `${w.table}:${w.kind}`)).toEqual([
      "recipe_catalog_revisions:insert", "recipe_catalog_items:insert", "recipe_catalog_steps:insert", "recipe_catalog:update",
    ]);
    expect(writes[1].body).toEqual([expect.objectContaining({ recipe_revision_id: "id-1",
      food_db_id: "banana", food_ref_id: "ref-10", food_revision_id: 20, nutrition: { kcal: 89 } })]);
    expect([writes[3].body, copy.items[0].food_revision_id]).toEqual([{ current_revision_id: "id-1" }, null]);

    const reuse = repairSnap();
    reuse.revisions.push({ ...reuse.revisions[0], id: "orphan", rev: 2 });
    reuse.items.push({ ...reuse.items[0], recipe_revision_id: "orphan", food_ref_id: "ref-10", food_revision_id: 20 });
    reuse.steps.push({ ...reuse.steps[0], recipe_revision_id: "orphan" });
    const reuseDb = createFakeSupabase({
      tables: { recipe_catalog: [{ id: "root", current_revision_id: "old", publication_state: "published" }] },
    });
    await appendRevision(reuseDb.client, planRepair(reuse).repairs[0], reuse);
    expect(reuseDb.writes).toEqual(["recipe_catalog:update"]);
  });

  it("validates warm options and warms the 30 reviewed active revisions", async () => {
    expect(warmOptions([], LOCAL)).toMatchObject({ commit: false, target: { mode: "local" } });
    expect(() => warmOptions(["--commit"], LOCAL)).toThrow(/accounting/);
    expect(() => warmOptions(["--production", "--commit", "--user-id=00000000-0000-4000-8000-000000000001"],
      { ...PROD, SUPABASE_SERVICE_ROLE_KEY: "test-key" })).toThrow(/exact --confirm-project-ref/);
    const ids = reviewedPilotFoodDbIds();
    const foods = ids.map((id, i) => ({ id: i + 1, source: "fdc_sr_legacy", source_id: pilotSrLegacySource(id)!.sourceId }));
    const revisions = foods.map((r, i) => ({ id: r.id + 100, catalog_food_id: r.id, is_active: true,
      description: pilotSrLegacySource(ids[i])!.description }));
    const db = createFakeSupabase({ tables: { catalog_foods: foods, catalog_food_revisions: revisions } });
    const warm = vi.fn(async () => ({ foods: 30, judged: 0, skipped: 0, unknown: 30, writes: 0, errors: 0, retryableUnknown: 0 }));
    expect(await runPilotWarm([], LOCAL, { client: db.client, warm })).toMatchObject({ mapped: 30, missing: [], dryRun: true, writes: 0 });
    expect(warm).toHaveBeenCalledWith(revisions.map((r) => r.id), { admin: db.client, userId: undefined, dryRun: true });
  });
});
