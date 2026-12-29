/** t18 (2026-10-05): food-safety reads page past 1,000 rows and fail closed when a page errors. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { recipe } from "../recipes/fixture";
import { makeFakeSupabase, matchFilter, type DbRow } from "./_helpers";

vi.mock("server-only", () => ({}));
const systemOne = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/lib/ai/typesafe", async (o) => ({ ...(await o<typeof import("@/lib/ai/typesafe")>()), systemOne }));
vi.mock("@/lib/recipe-catalog/repository", () => ({
  getPinnedRecipeRevisions: vi.fn(), searchCatalog: vi.fn(async () => [recipe()]), getCatalogRecipe: vi.fn(async () => recipe()),
}));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/policy-profile", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/policy-profile")>()),
  readPolicyProfile: vi.fn(async () => ({ profile: EMPTY_PROFILE, rev: 1, instances: [] })),
}));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));

const state = vi.hoisted(() => ({
  tables: {} as Record<string, DbRow[]>, failFrom: {} as Record<string, number>,
  failAfter: {} as Record<string, number>, calls: {} as Record<string, number>, preview: null as DbRow | null, accepts: 0,
}));
const fake = () => makeFakeSupabase(state.tables, { cap: 1000, onQuery: (s) => {
  if (s.range && s.table in state.failAfter) {
    state.calls[s.table] = (state.calls[s.table] ?? 0) + 1;
    if (state.calls[s.table] > state.failAfter[s.table]) return { data: null, error: { message: "synthetic outage" } };
  }
  if (s.range && s.table in state.failFrom) {
    const gt = s.filters.find((f) => f.op === "gt"); const pre = s.filters.filter((f) => f !== gt);
    const before = gt
      ? (state.tables[s.table] ?? []).filter((r) => pre.every((f) => matchFilter(r, f)) && !matchFilter(r, gt)).length : 0;
    if (state.failFrom[s.table] === s.range[0] + before) {
      return { data: null, error: { message: `synthetic outage at ${s.range[0] + before}` } };
    }
  }
  if (s.mode === "maybeSingle") return { data: s.table === "recipe_plan_previews" ? state.preview : null, error: null };
  return s.op === "upsert" ? { data: null, error: null } : undefined;
}, rpc: async (name) => {
  if (name === "recipe_accept_preview") state.accepts += 1;
  return { data: name === "recipe_accept_preview" ? { periodId: null, selections: [] } : "ref-1", error: null };
} });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => fake() }));

const { fetchAllRows, IN_CHUNK_SIZE, PAGE_SIZE } = await import("@/lib/server/paged-read");
const { avoidedFoodDbIds, readAvoidList, readAvoidMarks } = await import("@/lib/server/avoid-list");
const { readAllergenChecks, readAllergenEvidence } = await import("@/lib/server/allergen-evidence");
const { loadShoppingRuleContext } = await import("@/lib/server/shopping-rule-marks");
const { loadMarkedRecipeDetail, loadRecipeCandidates, loadRecipeDetail } = await import("@/lib/server/recipe-candidates");
const { acceptPreview } = await import("@/lib/server/recipe-plan");
const { getPinnedRecipeRevisions, searchCatalog } = await import("@/lib/recipe-catalog/repository");
const { pilotRecipes } = await import("@/lib/recipe-catalog/pilot");
const { evidenceForItems } = await import("@/lib/server/log-evidence");
const { refIdsByCatalogFood, otherAvoidMarks } = await import("@/lib/server/catalog");
const { groundItem, labelFoodOf } = await import("@/lib/server/capture");
const { ensureFacets } = await import("@/lib/foods/facet-warm");
const { FACETS, facetRubricVersion } = await import("@/lib/foods/facets");
const { OCCASION_FACETS } = await import("@/lib/foods/facet-vocabulary");
const { inputHash, warmFoodCacheKey } = await import("@/lib/foods/facet-keys");
const { warmEatsFacets } = await import("@/lib/server/eats-facet-warm");
const { eatsForSuggestions } = await import("@/lib/server/coach-context");
const { eligibleFoods } = await import("@/lib/server/eligible-foods");

const USER = "account";
const pad = (n: number) => String(n).padStart(5, "0");
const seq = <T,>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i));
const mark = (name_norm: string) => ({ user_id: USER, name_norm, status: "avoid" as string | null });
const stewDetail = () => loadRecipeDetail(fake(), USER, "stew");
const reasons = (d: Awaited<ReturnType<typeof loadRecipeDetail>>) => d?.recipe.eligibility.reasons.map((r) => r.code);
const mute = (m: "info" | "warn" | "error") => vi.spyOn(console, m).mockImplementation(() => {});
const seedAvoid = (count: number, extra: string[] = []) => {
  const ids = seq(count, (i) => `aa-${pad(i)}`);
  state.tables.user_food_prefs = [...ids, ...extra].map((id) => ({ user_id: USER, food_ref_id: id, status: "avoid" }));
  state.tables.food_refs = ids.map((id) => ({ id, kind: "user", catalog_food_id: null, user_food_id: `uf-${id}` }));
  state.tables.user_foods = ids.map((id) => ({ id: `uf-${id}`, user_id: USER, name: `Food ${id}` }));
};
beforeEach(() => {
  systemOne.mockClear();
  Object.assign(state, { tables: {}, failFrom: {}, failAfter: {}, calls: {}, preview: null, accepts: 0 });
});

describe("fetchAllRows, Avoid list, and recipe policy", () => {
  it("fetchAllRows and readAvoidList read past 1,000 and fail on page 2", async () => {
    state.tables.t = seq(2500, (i) => ({ id: pad(i) }));
    const read = () => fetchAllRows<DbRow>((from, to) => fake().from("t").select("id").order("id").range(from, to));
    const all = await read(); expect([all.length, new Set(all.map((r) => r.id)).size]).toEqual([2500, 2500]);
    state.failFrom.t = PAGE_SIZE; await expect(read()).rejects.toThrow(/outage/);
    seedAvoid(1500); const avoid = await readAvoidList(fake(), USER);
    expect([avoid.refIds.length, avoid.names.length, avoid.refIds.includes("aa-01499")]).toEqual([1500, 1500, true]);
    expect((await loadShoppingRuleContext(fake(), USER, [])).avoid?.refIds.size).toBe(1500);
    state.failFrom.user_food_prefs = PAGE_SIZE; await expect(readAvoidList(fake(), USER)).rejects.toThrow();
    expect((await loadShoppingRuleContext(fake(), USER, [])).avoid).toBeNull();
  }, 20_000);
  it("blocks on the 1,201st entry, name-only marks, and fails closed on page 2", async () => {
    expect((await stewDetail())?.recipe.eligibility.status).not.toBe("blocked");
    seedAvoid(1200, ["beans"]); // "beans" sorts onto page 2 after "aa-*"
    const detail = await stewDetail();
    expect([detail?.recipe.eligibility.status, reasons(detail)?.includes("avoid_list")]).toEqual(["blocked", true]);
    state.failFrom.user_food_prefs = PAGE_SIZE;
    await expect(stewDetail()).rejects.toMatchObject({ status: 503 });
    const marked = await loadMarkedRecipeDetail(fake(), USER, "stew");
    expect([marked?.rulesFingerprint, marked?.recipe.ruleMark?.verdict]).toEqual([null, "unknown"]);
    state.tables = { food_membership_revisions: [mark("beans")] };
    state.failFrom = {};
    expect(reasons(await stewDetail())).toContain("avoid_list");
    state.failFrom.food_membership_revisions = 0;
    await expect(stewDetail()).rejects.toMatchObject({ status: 503 });
  }, 20_000);
  it("keeps a live mark when another mark is removed between pages", async () => {
    for (const [table, key] of [["food_membership_revisions", "name_norm"], ["user_food_prefs", "food_ref_id"]]) {
      const rows: DbRow[] = [...seq(PAGE_SIZE, (i) => `aa-${pad(i)}`), "beans"]
        .map((name) => ({ user_id: USER, [key]: name, status: "avoid" }));
      state.tables = { [table]: rows };
      const client = fake();
      const from = client.from.bind(client);
      let reads = 0;
      client.from = ((n: string) => { if (n === table && (reads += 1) === 2) rows[0].status = null; return from(n); }) as typeof from;
      const read = table === "user_food_prefs" ? (await readAvoidList(client, USER)).refIds : await readAvoidMarks(client, USER);
      expect([reads, read.includes("beans")]).toEqual([2, true]);
    }
  }, 20_000);
  it("matches alternate wording, catalog names, every recipe ingredient, and guards previews", async () => {
    const salad = pilotRecipes().find((i) => i.recipeId === "chicken-chickpea-spinach-salad")!;
    const plate = pilotRecipes().find((i) => i.recipeId === "lemon-chicken-rice-broccoli")!;
    expect(salad.ingredients[0].name).not.toBe(plate.ingredients[0].name);
    vi.mocked(searchCatalog).mockResolvedValue([plate]);
    expect((await loadRecipeCandidates(fake(), USER, { query: "chicken" })).candidates).toHaveLength(1);
    state.tables.food_membership_revisions = [mark(salad.ingredients[0].name)];
    expect((await loadRecipeCandidates(fake(), USER, { query: "chicken" })).candidates).toEqual([]);
    state.tables.food_membership_revisions = [mark("garbanzos")];
    state.tables.catalog_food_revisions = [{
      id: 1, catalog_food_id: 1, description: "Garbanzos, cooked", catalog_ingredients: [], catalog_portions: [],
    }];
    expect(reasons(await stewDetail())).toContain("avoid_list");
    for (const l of pilotRecipes().flatMap((i) => i.ingredients)) expect(avoidedFoodDbIds([l.name]), l.name).toContain(l.foodDbId);
    state.tables = {};
    const stew = recipe(); vi.mocked(getPinnedRecipeRevisions).mockResolvedValue([stew]);
    const accept = () => acceptPreview(fake(), USER, "preview", "request", true);
    const snap = stew.ingredients.map((l) => ({ ...l, foodRevisionId: l.catalogFoodRevisionId }));
    state.preview = { kind: "recipe", accepted_request_id: null, proof: {
      authorityDate: "2026-12-13", choices: [{ recipeRevisionId: stew.revisionId, ingredientSnapshot: snap }],
    } };
    await expect(accept()).resolves.toMatchObject({ selections: [] }); expect(state.accepts).toBe(1);
    state.tables.food_membership_revisions = [mark("beans")];
    await expect(accept()).rejects.toMatchObject({ status: 409, code: "stale_preview" });
    state.failFrom.food_membership_revisions = 0; await expect(accept()).rejects.toMatchObject({ status: 503 });
    expect(state.accepts).toBe(1); state.preview.accepted_request_id = "request";
    await expect(accept()).resolves.toMatchObject({ selections: [] }); expect(state.accepts).toBe(2);
  });
});

describe("allergen evidence, checks, log commit tags, and capture", () => {
  const ALLERGENS = ["milk", "egg", "peanut", "tree-nut", "soy", "wheat", "fish", "shellfish", "sesame", "crustacean"];
  const keys = seq(150, (i) => `catalog_revision:${pad(i)}`);
  it("reads 1,500 evidence/check rows and 1,200 ingredient rows past 1,000, failing on page 2", async () => {
    state.tables.food_allergen_evidence = keys.flatMap((food_key) =>
      ALLERGENS.map((allergen) => ({ food_key, allergen, level: "listed", label_complete: true })));
    const ev = await readAllergenEvidence(fake(), keys);
    expect([ev.size, ev.get(keys[149])?.sesame]).toEqual([150, { level: "listed", labelComplete: true }]);
    expect([...ev.values()].every((b) => Object.keys(b).length === 10)).toBe(true);
    state.failFrom.food_allergen_evidence = PAGE_SIZE;
    await expect(readAllergenEvidence(fake(), keys)).rejects.toThrow();
    state.tables.user_allergen_checks = keys.flatMap((food_key) =>
      ALLERGENS.map((allergen) => ({ user_id: USER, food_key, allergen })));
    const checks = await readAllergenChecks(fake(), USER, keys);
    expect([checks.failed, [...checks.values()].flat().length]).toEqual([false, 1500]);
    mute("warn"); state.failFrom.user_allergen_checks = PAGE_SIZE;
    const failed = await readAllergenChecks(fake(), USER, keys);
    expect([failed.failed, failed.size]).toEqual([true, 0]);
    const revs = seq(60, (i) => 10_000 + i);
    const items = revs.map((id) => ({ food_ref_id: `ref-${id}`, food_revision_id: id }));
    state.tables.catalog_ingredients = revs.flatMap((food_revision_id) => seq(20, (s) => ({
      food_revision_id, seq: 100 + s, allergen_tags: food_revision_id === 10_059 && s === 19 ? ["sesame"] : [],
    })));
    expect((await evidenceForItems(fake(), items as never, null)).at(-1)?.allergenTags).toEqual(["sesame"]);
    state.failFrom.catalog_ingredients = PAGE_SIZE;
    await expect(evidenceForItems(fake(), items as never, null)).rejects.toThrow();
  });
  it("grounded capture blocks on row 1,001 and never clears sesame when page 2 fails (t18 r4)", async () => {
    state.tables.catalog_ingredients = seq(1001, (i) => ({
      food_revision_id: 70, seq: i + 1, name: `Ingredient ${i + 1}`, raw_text: null, allergen_tags: i === 1000 ? ["sesame"] : [],
    }));
    const profile = { avoid_allergens: ["sesame"], avoid_food_ref_ids: [], banned_categories: [] };
    const item = { label: "Trail mix bar", grams: 40, qty: 1, unit: "bar", confidence: 0.9 };
    const label = { name: "Trail mix bar", servingGrams: 40, per100g: { energy_kcal: 200 },
      ingredientsText: "Rice flour, sunflower oil, salt." };
    const search = async () => ({ hits: [{ catalogFoodId: 7, revisionId: 70, description: "Trail mix bar", brand: null, score: 0.95 }],
      queryClass: "generic" as const, catalogVersion: "v1", autoResolve: null });
    const ground = (lbl: unknown = null) => groundItem(fake(), USER, item as never, lbl as never, profile as never, search as never);
    for (const lbl of [null, label]) {
      expect((await ground(lbl)).verdict).toMatchObject({ verdict: "blocked", reason: "allergen:sesame" });
    }
    state.failFrom.catalog_ingredients = PAGE_SIZE; mute("error"); const r = await ground(label);
    const exp = { allergen: "sesame", outcome: "unknown", text: "Check the label for sesame" };
    expect([r.verdict.verdict, r.verdict.allergens]).toEqual(["unverified", expect.arrayContaining([expect.objectContaining(exp)])]);
    const card = labelFoodOf(label as never, profile as never, r.storedEvidence,
      r.checkedAllergens, r.allergenTags, r.ingredientsUnread === true);
    expect(card?.allergenWarnings).toEqual([exp]);
    expect((await ground()).verdict.verdict).not.toBe("allowed");
  });
});

describe("facet warm cache check and Eats-list reads (t18 r5)", () => {
  const foods = seq(100, (i) => ({
    identity: { kind: "catalog_revision" as const, id: 500 + i }, name: `Food ${i}`,
    brand: "Plain brand", category: "prepared food", serving: "ready to eat", ingredientsText: "rice, water",
  }));
  const seedEats = (count: number, cached: boolean) => {
    const ids = seq(count, (i) => `ee-${pad(i)}`);
    state.tables.user_food_prefs = ids.map((id) => ({ user_id: USER, food_ref_id: id, status: "eats", role: null }));
    state.tables.food_refs = ids.map((id) => (
      { id, kind: "user", catalog_food_id: null, user_food_id: `uf-${id}`, user_foods: { name: `Eats ${id}` } }));
    state.tables.user_foods = ids.map((id) => ({ id: `uf-${id}`, user_id: USER, name: `Eats ${id}`, rev: 1, deleted_at: null }));
    state.tables.food_facets = cached ? ids.flatMap((id) => {
      const k = warmFoodCacheKey({ identity: { kind: "user_food", id: `uf-${id}`, rev: 1 }, name: `Eats ${id}` });
      return (["human_food", ...OCCASION_FACETS] as const).map((facet) => (
        { food_key: k.foodKey, input_hash: k.inputHash, facet, rubric_version: facetRubricVersion(facet) }));
    }) : [];
  };
  it("ensureFacets and Eats-list reads see all cached rows past 1,000 and fail closed on page 2", async () => {
    state.tables.food_facets = foods.flatMap((f) => {
      const h = inputHash({ name: f.name, brand: f.brand, description: f.category,
        preparation: f.serving, ingredientsText: f.ingredientsText });
      return FACETS.map((facet) => (
        { food_key: `catalog_revision:${f.identity.id}`, input_hash: h, facet, rubric_version: facetRubricVersion(facet) }));
    });
    expect(state.tables.food_facets.length).toBeGreaterThan(2 * PAGE_SIZE);
    mute("info");
    expect(await ensureFacets(foods, { admin: fake(), userId: USER }))
      .toMatchObject({ judged: 0, skipped: 100 * FACETS.length, errors: 0 });
    state.failFrom.food_facets = PAGE_SIZE;
    expect(await ensureFacets(foods, { admin: fake(), userId: USER }))
      .toMatchObject({ judged: 0, skipped: 0, errors: 1, batches: [] });
    for (const [cached, fault, exp] of [
      [true, {}, { foods: 1500, warmed: 0, skipped: 1500, errors: 0 }],
      [false, { from: true }, { foods: 0, warmed: 0, errors: 1 }],
      [true, { after: 3 }, { foods: 1500, warmed: 0, errors: 1 }],
    ] as const) {
      state.failFrom = {}; state.failAfter = {}; state.calls = {};
      seedEats(1500, cached);
      if ("from" in fault && fault.from) state.failFrom.user_food_prefs = PAGE_SIZE;
      if ("after" in fault && fault.after) state.failAfter.food_facets = fault.after;
      expect(await warmEatsFacets(fake(), USER)).toMatchObject(exp);
    }
    expect(systemOne).not.toHaveBeenCalled();
    state.failFrom = {}; state.failAfter = {};
    seedEats(1500, false);
    expect((await eatsForSuggestions(fake(), USER)).all).toHaveLength(1500);
    state.failFrom.user_food_prefs = PAGE_SIZE;
    await expect(eatsForSuggestions(fake(), USER)).rejects.toThrow();
    await expect(eligibleFoods(fake(), USER)).rejects.toThrow();
  }, 20_000);

  it("reads every own food mapped to a catalog product, and says so when a page fails", async () => {
    state.tables.user_foods = seq(1500, (i) => (
      { id: `uf-${pad(i)}`, catalog_food_id: 7, deleted_at: null, food_refs: { id: `own-${pad(i)}` } }));
    state.tables.food_refs = [{ id: "cat-ref", kind: "catalog", catalog_food_id: 7 }];
    const all = await refIdsByCatalogFood(fake(), [7]);
    expect([all.failed, all.byFood.get(7)?.length]).toEqual([false, 1501]);
    mute("error"); state.failFrom.user_foods = PAGE_SIZE;
    const part = await refIdsByCatalogFood(fake(), [7]);
    // The refs already read still carry their marks; the rest count as unread.
    expect([part.failed, part.byFood.get(7)?.length, part.byFood.get(7)?.slice(0, 2)])
      .toEqual([true, PAGE_SIZE + 1, ["cat-ref", "own-00000"]]);
  });

  it("keeps a pinned item's tags when its food ref cannot be read, so a saved draft still replays", async () => {
    state.tables.catalog_ingredients = [{ food_revision_id: 70, seq: 1, allergen_tags: ["sesame"] }];
    const client = makeFakeSupabase(state.tables, { onQuery: (s) => (
      s.table === "food_refs" ? { data: null, error: { message: "synthetic outage" } } : undefined) });
    mute("error"); mute("warn");
    const pinned = { food_ref_id: "cat-ref", food_revision_id: 70 };
    expect((await evidenceForItems(client, [pinned] as never, null))[0])
      .toMatchObject({ allergenTags: ["sesame"], onAvoidList: false, avoidUnread: true });
    // An unpinned item has no tags without its ref, so that failure still stops the read.
    await expect(evidenceForItems(client, [pinned, { food_ref_id: "other" }] as never, null)).rejects.toThrow();
  });

  it("reads Avoid marks on mapped own foods in chunks, and keeps the food evidence when that read fails", async () => {
    state.tables.user_foods = seq(1500, (i) => (
      { id: `uf-${pad(i)}`, catalog_food_id: 7, deleted_at: null, food_refs: { id: `own-${pad(i)}` } }));
    state.tables.food_refs = [{ id: "cat-ref", kind: "catalog", catalog_food_id: 7 }];
    state.tables.catalog_food_revisions = [{ id: 70, catalog_food_id: 7, is_active: true }];
    state.tables.catalog_ingredients = [{ food_revision_id: 70, seq: 1, allergen_tags: ["sesame"] }];
    state.tables.user_food_prefs = [{ user_id: USER, food_ref_id: "own-01499", status: "avoid" }];
    let down = false;
    // A long id list does not fit one request address.
    const client = makeFakeSupabase(state.tables, { cap: 1000, onQuery: (s) => {
      const ids = s.table === "user_food_prefs" ? s.filters.find((f) => f.op === "in")?.val as string[] | undefined : undefined;
      if (ids && (ids.length > IN_CHUNK_SIZE || (down && ids.includes("own-01499")))) {
        return { data: null, error: { message: "synthetic outage" } };
      }
      return undefined;
    }, rpc: async () => ({ data: "stew", error: null }) });
    const items = [{ food_ref_id: "cat-ref" }] as never;
    expect((await evidenceForItems(client, items, null))[0]).toMatchObject({ onAvoidList: true, allergenTags: ["sesame"] });
    expect(await otherAvoidMarks(client, USER, 7, "Stew")).toMatchObject({ avoid: true, unread: false });
    down = true;
    expect((await evidenceForItems(client, items, null))[0])
      .toMatchObject({ onAvoidList: false, avoidUnread: true, allergenTags: ["sesame"] });
    expect(await otherAvoidMarks(client, USER, 7, "Stew")).toMatchObject({ unread: true });
  });
});
