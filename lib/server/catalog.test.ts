import { describe, expect, it, vi } from "vitest";
import {
  attributionFor, clientIp, getFoodDetail, NoActiveCatalogVersion, searchFoods, withRetryAfter, type FoodSearchHit,
} from "./catalog";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import { allergenFacts } from "@/lib/coach/policy";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { EMPTY_RES, err, NULL_RES, ok, req, stubClient, withMutedError, type DbRes, type Row,
  type TableMap } from "@/tests/helpers/coloc/lib/server/_harness";

const VERSION = ok({ version_label: "fdc-2026-09" });
const RULES = ok({ ...TEST_PROFILE });
const PEANUT = ok({ avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [] });
const NO_PREF = ok({ user_food_prefs: [] });
const ROW = {
  catalog_food_id: 7, revision_id: 70, description: "Chicken, breast, roasted", brand: null,
  source: "fdc_sr_legacy", quality_class: "analytical", quality_flags: [], prep_state: "roasted",
  score: 0.8123, pref_status: "eats", category: "Poultry Products", policy_categories: [],
  f_lexical: 0.9, f_trigram: 0.62, f_brand: 0, f_prep: 1, f_prior: 0.5, f_quality: 1, f_eats: 1,
};
const REV = {
  id: 70, catalog_food_id: 7, description: "Chicken, breast, roasted", brand: null, category: "Poultry Products",
  prep_state: "roasted", quality_class: "analytical", quality_flags: [], catalog_foods: { source: "fdc_sr_legacy" },
  catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [{ seq: 1, name: "chicken", allergen_tags: [] }],
};
const OFF = { description: "Trail mix", category: "Snacks", prep_state: null, quality_class: "crowd",
  catalog_foods: { source: "off" } };
const R7 = ok([{ id: "ref-7", catalog_food_id: 7 }]);
const RC7 = ok([{ id: "ref-catalog-7", catalog_food_id: 7 }]);
const M7 = ok([{ catalog_food_id: 7, food_refs: [{ id: "ref-user-7" }] }]);
const E_ING = ok([{ food_revision_id: 70, allergen_tags: [] }]);
const R_DOWN = err({ message: "food_refs is down" });
const ALLOWED = { verdict: "allowed" };
const UNVER = { verdict: "unverified" };
const blk = (reason: string) => ({ verdict: "blocked", reason });
const avoid = (ids: string[]) => ok({ avoid_food_ref_ids: ids });
const srow = (over = {}) => ok([{ ...ROW, pref_status: null, ...over }]);
const ing = (rows: Row[]) => ok(rows.map((r) => ({ food_revision_id: 70, allergen_tags: [], ...r })));
const revOf = (over = {}) => ok({ ...REV, ...over });
const offOf = (over = {}) => revOf({ ...OFF, ...over });
const dIng = (rows: Row[]) => offOf({ catalog_ingredients: rows.map((r, i) => ({ seq: i + 1, allergen_tags: [], ...r })) });
type K = "version" | "rpc" | "revision" | "pref" | "ingredients" | "profile" | "refs" | "mapped" | "portions" | "nutrients";
type Opts = Partial<Record<K, unknown>>;
const clientWith = (o: Opts = {}) => {
  const IN_KEYS = ["food_refs", "user_foods", "catalog_portions", "catalog_food_nutrients"] as const;
  const inM: TableMap = { food_refs: (o.refs ?? EMPTY_RES) as DbRes, user_foods: (o.mapped ?? EMPTY_RES) as DbRes,
    catalog_portions: (o.portions ?? EMPTY_RES) as DbRes, catalog_food_nutrients: (o.nutrients ?? EMPTY_RES) as DbRes };
  const sM: TableMap = { catalog_versions: (o.version ?? VERSION) as DbRes,
    constraint_profiles: (o.profile ?? NULL_RES) as DbRes, food_refs: (o.pref ?? NULL_RES) as DbRes, user_settings: NULL_RES };
  return stubClient((t) => (IN_KEYS.includes(t as (typeof IN_KEYS)[number]) ? inM[t]
    : t === "user_dietary_profiles" ? EMPTY_RES : ((o.ingredients ?? EMPTY_RES) as DbRes)), {
    filterIn: true, single: (t) => sM[t] ?? ((o.revision ?? NULL_RES) as DbRes), rpc: vi.fn().mockResolvedValue(o.rpc ?? EMPTY_RES),
  });
};
const search = (o: Opts, input = { q: "chicken" } as Parameters<typeof searchFoods>[1]) =>
  searchFoods(clientWith(o) as never, input, "u1");
const hit = async (o: Opts, input = { q: "chicken" }) => (await search(o, input)).hits[0];
const detail = (o: Opts, id = 7) => getFoodDetail(clientWith(o) as never, id, "u1");
const VEG = "Vegetables and Vegetable Products";
describe("attributionFor", () => {
  it.each([
    ["off", "2026-09-01", "Data from Open Food Facts (ODbL)"],
    ["fdc_sr_legacy", "fdc-2026-09", "USDA FoodData Central — SR Legacy (fdc-2026-09)"],
  ] as const)("formats %s", (s, v, exp) => expect(attributionFor(s, v)).toBe(exp));
});
describe("clientIp", () => {
  it.each([
    ["trusts only x-real-ip, never x-forwarded-for (scale S2)", { "x-real-ip": "1.2.3.4" }, "1.2.3.4"],
    ["falls back to unknown when header is absent", {}, "unknown"],
  ])("%s", (_l, headers, exp) => {
    expect(clientIp(req("/x", { headers }))).toBe(exp);
    if ("x-real-ip" in headers) expect(clientIp(req("/x", { headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" } }))).toBe("unknown");
  });
});
describe("withRetryAfter", () => {
  it("copies status and body and adds the header", async () => {
    const res = withRetryAfter(new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }), 60);
    expect([res.status, res.headers.get("retry-after"), await res.json()]).toEqual([429, "60", { error: "rate_limited" }]);
  });
});
describe("searchFoods", () => {
  it("503s when no catalog version is active", async () => {
    await expect(search({ version: NULL_RES })).rejects.toBeInstanceOf(NoActiveCatalogVersion);
  });
  it("passes the parsed query, brand, prep and a clamped limit to the RPC", async () => {
    const c = clientWith({ rpc: ok([ROW]) });
    await searchFoods(c as never, { q: "chicken thigh roasted brand:Kirkland", limit: 99 }, "u1");
    expect(c.rpc).toHaveBeenCalledWith("catalog_search",
      { p_q: "chicken thigh", p_brand: "Kirkland", p_prep: "roasted", p_limit: 25 });
  });
  it("maps RPC rows onto the wire shape and reports the query class and version", async () => {
    expect(await search({ rpc: ok([ROW]) })).toMatchObject({
      catalogVersion: "fdc-2026-09", queryClass: "generic",
      hits: [{ catalogFoodId: 7, revisionId: 70, description: "Chicken, breast, roasted", brand: null,
        source: "fdc_sr_legacy", qualityClass: "analytical", qualityFlags: [], prepState: "roasted",
        score: 0.8123, prefStatus: "eats", policyCategories: [], policy: ALLOWED, kcalPer100g: null,
        per100g: { kcal: null, protein: null, carbs: null, fat: null },
        portions: [{ id: null, label: "100 g", grams: 100, kcal: null }], defaultPortion: null }],
    });
  });
  it("carries real portions and the simplified per-100 g panel through to the search hit", async () => {
    const h = await hit({ rpc: ok([ROW]), portions: ok([
      { food_revision_id: 70, id: 5, description: "3 oz", gram_weight: 85, is_default: true, seq: 1 },
      { food_revision_id: 70, id: 6, description: "1 breast", gram_weight: 172, is_default: false, seq: 2 },
    ]), nutrients: ok([["energy_kcal", 165], ["protein", 31], ["carbohydrate", 0], ["fat_total", 3.6]]
      .map(([nutrient_code, amount_per_100g]) => ({ food_revision_id: 70, nutrient_code, amount_per_100g }))) });
    expect(h).toMatchObject({ kcalPer100g: 165, per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
      defaultPortion: { id: "5", label: "3 oz", grams: 85, kcal: 140 },
      portions: [{ id: "5", label: "3 oz", grams: 85, kcal: 140 },
        { id: "6", label: "1 breast", grams: 172, kcal: 284 }, { id: null, label: "100 g", grams: 100, kcal: 165 }] });
  });
  const EAT = ok([ROW]);
  it.each<[string, Opts, Row, Row?, string?]>([
    ["stored allergen tag", { rpc: EAT, ingredients: ing([{ allergen_tags: ["dairy"] }]), profile: RULES }, blk("allergen:dairy")],
    ["raw_text missing from tags (#4)", { rpc: EAT, ingredients: ing([{ seq: 1,
      raw_text: "Apple juice concentrate, water" }]), profile: RULES }, blk("allergen:apple")],
    ["parsed name, no raw_text (r7 #5)", { rpc: EAT, ingredients: ing([{ seq: 1, name: "peanut" }]), profile: PEANUT },
      blk("allergen:peanut")],
    ["parsed name + row raw_text (r1 #3)", { rpc: EAT, profile: PEANUT,
      ingredients: ing([{ seq: 1, name: "water", raw_text: "Water, rice, salt." }, { seq: 2, name: "peanut" }]) },
    blk("allergen:peanut")],
    ["later row split raw_text (r1 #2)", { rpc: EAT, profile: PEANUT,
      ingredients: ing([{ seq: 1, raw_text: "Water, rice, salt." }, { seq: 2, raw_text: "Peanut oil." }]) }, blk("allergen:peanut")],
    ["unverified, no ing, not eaten", { rpc: srow() }, UNVER],
    ["banned policy_categories (T1 r2)", { rpc: srow({ policy_categories: ["onion_garlic"] }), ingredients: E_ING,
      profile: RULES }, blk("category:onion_garlic"), { policyCategories: ["onion_garlic"] }, "onion"],
    ["alias row kept with mark", { rpc: srow({ description: "Garlic, raw", policy_categories: null, category: VEG }),
      ingredients: E_ING, profile: RULES }, blk("category:onion_garlic"), undefined, "garlic"],
    ["category switched off", { rpc: srow({ policy_categories: ["onion_garlic"] }), ingredients: E_ING,
      profile: ok({ banned_categories: ["simple_sugars"] }) }, ALLOWED, undefined, "onion"],
    ["derives categories when NULL", { rpc: srow({ catalog_food_id: 8, revision_id: 80, description: "Onions, raw",
      category: VEG, policy_categories: null }), ingredients: ok([{ food_revision_id: 80, allergen_tags: [] }]),
    profile: RULES }, blk("category:onion_garlic"), { policyCategories: ["onion_garlic"] }, "onion"],
    ["derives with provider category", { rpc: srow({ catalog_food_id: 9, revision_id: 90, description: "Honey",
      category: "Beverages", policy_categories: null }), ingredients: ok([{ food_revision_id: 90, allergen_tags: [] }]) },
    ALLOWED, { policyCategories: null }, "honey drink"],
    ["trusts annotated-clean []", { rpc: srow({ policy_categories: [] }), ingredients: E_ING },
      ALLOWED, { policyCategories: [] }],
    ["marked Avoid (T1)", { rpc: srow({ pref_status: "avoid" }) }, blk("avoid_list"), { prefStatus: "avoid" }, "onion"],
    ["coach avoid_food_ref_ids", { rpc: srow(), ingredients: E_ING, refs: R7, profile: avoid(["ref-7"]) }, blk("avoid_list")],
    ["allergen before coach avoid", { rpc: srow(), ingredients: ing([{ allergen_tags: ["dairy"] }]), refs: R7,
      profile: ok({ ...TEST_PROFILE, avoid_food_ref_ids: ["ref-7"] }) }, blk("allergen:dairy")],
    ["coach listed own food ref", { rpc: srow(), ingredients: E_ING, refs: RC7, mapped: M7, profile: avoid(["ref-user-7"]) },
      blk("avoid_list")],
    ["coach listed even when Eats", { rpc: EAT, ingredients: E_ING, refs: RC7, profile: avoid(["ref-catalog-7"]) },
      blk("avoid_list"), { prefStatus: "eats" }],
    ["ref not on avoid list", { rpc: EAT, ingredients: E_ING, refs: R7, profile: avoid(["ref-other"]) }, ALLOWED],
    ["hit she eats stays allowed", { rpc: EAT, ingredients: E_ING }, ALLOWED],
  ])("policy: %s", async (_l, opts, policy, extra, q = "chicken") => {
    const out = await search(opts, { q });
    expect(out.hits).toHaveLength(1);
    expect(out.hits[0].policy).toMatchObject(policy);
    if (extra) expect(out.hits[0]).toMatchObject(extra);
  });
  it("rounds a 6-dp RPC score to 4 dp on the wire", async () => {
    expect((await hit({ rpc: ok([{ ...ROW, score: 0.812345 }]) })).score).toBe(0.8123);
  });
  it.each([
    ["no auto-resolve on single hit", [ROW], null],
    ["auto-resolve with margin on top two", [{ ...ROW, score: 0.95 }, { ...ROW, revision_id: 71, score: 0.5 }],
      { revisionId: 70, score: 0.95, margin: 0.45 }],
  ])("%s", async (_l, rows, exp) => expect((await search({ rpc: ok(rows) })).autoResolve).toEqual(exp));
  it("turns an RPC error into a 500 without the SQL text", async () => {
    const c = clientWith({ rpc: err({ message: 'relation "x" does not exist' }) });
    await expect(searchFoods(c as never, { q: "chicken" }, "u1")).rejects.toMatchObject({ status: 500, code: "search_failed" });
    await expect(searchFoods(c as never, { q: "chicken" }, "u1")).rejects.not.toThrow(/relation/);
  });
  it("routes a misspelled discovery term to the SQL trigram and synonym search unchanged", async () => {
    const c = clientWith({ rpc: EMPTY_RES });
    await searchFoods(c as never, { q: "brocoli" }, "u1");
    expect(c.rpc).toHaveBeenCalledWith("catalog_search", { p_q: "brocoli", p_brand: null, p_prep: null, p_limit: 25 });
  });
  it.each([
    ["keeps mapped ref when catalog_food_id read fails", { rpc: srow(), ingredients: E_ING, refs: R_DOWN,
      mapped: M7, profile: avoid(["ref-user-7"]) }, blk("avoid_list")],
    ["degrades to no ref when food_refs read fails", { rpc: srow(), ingredients: ing([{ allergen_tags: ["dairy"] }]),
      refs: err({ message: 'relation "food_refs" does not exist' }),
      profile: ok({ ...TEST_PROFILE, avoid_food_ref_ids: ["ref-catalog-7"] }) }, blk("allergen:dairy")],
  ])("%s", async (_l, opts, policy) => withMutedError(async (logged) => {
    const out = await search(opts);
    expect(out.hits).toHaveLength(1);
    expect(out.hits[0].policy).toMatchObject(policy);
    expect(logged).toHaveBeenCalled();
  }));
  it("ignores a mapped food she has deleted", async () => {
    const c = clientWith({ rpc: srow(), ingredients: E_ING, refs: RC7, mapped: EMPTY_RES, profile: avoid(["ref-user-7"]) });
    expect((await searchFoods(c as never, { q: "chicken" }, "u1")).hits[0].policy).toEqual(ALLOWED);
    const uf = c.from.mock.results.find((_r, i) => c.from.mock.calls[i][0] === "user_foods")?.value as Row;
    expect(uf.is).toHaveBeenCalledWith("deleted_at", null);
  });
  it("blocks only the listed hit when the page holds two", async () => {
    const out = await search({
      rpc: ok([{ ...ROW, pref_status: null },
        { ...ROW, catalog_food_id: 8, revision_id: 80, description: "Turkey breast, roasted", pref_status: null }]),
      ingredients: ok([{ food_revision_id: 70, allergen_tags: [] }, { food_revision_id: 80, allergen_tags: [] }]),
      refs: ok([{ id: "ref-catalog-7", catalog_food_id: 7 }, { id: "ref-catalog-8", catalog_food_id: 8 }]),
      profile: avoid(["ref-catalog-8"]),
    }, { q: "poultry" });
    expect(out.hits).toMatchObject([{ catalogFoodId: 7, policy: ALLOWED }, { catalogFoodId: 8, policy: blk("avoid_list") }]);
  });
});
describe("getFoodDetail", () => {
  it("404s on an unknown or inactive catalog food", async () => {
    await expect(detail({}, 404)).rejects.toMatchObject({ status: 404, code: "not_found" });
  });
  it("503s when no catalog version is active", async () => {
    await expect(detail({ version: NULL_RES })).rejects.toBeInstanceOf(NoActiveCatalogVersion);
  });
  it("assembles per-100 g values, portions, ingredients and the attribution", async () => {
    const d = await detail({ revision: revOf({
      catalog_food_nutrients: [{ nutrient_code: "protein", amount_per_100g: 31, catalog_nutrients: { unit: "g" } },
        { nutrient_code: "vitamin_d", amount_per_100g: null, catalog_nutrients: { unit: "µg" } }],
      catalog_portions: [{ id: 5, description: "3 oz", gram_weight: 85, is_default: true, seq: 1 }],
    }), pref: ok({ user_food_prefs: [{ status: "avoid" }] }) });
    expect(d).toMatchObject({
      per100g: { protein: { amount: 31, unit: "g" }, vitamin_d: { amount: null, unit: "µg" } },
      portions: [{ id: 5, description: "3 oz", gramWeight: 85, isDefault: true }],
      kcalPer100g: null, simplePer100g: { kcal: null, protein: 31, carbs: null, fat: null },
      defaultPortion: { id: "5", label: "3 oz", grams: 85, kcal: null },
      servingPortions: [{ id: "5", label: "3 oz", grams: 85, kcal: null }, { id: null, label: "100 g", grams: 100, kcal: null }],
      ingredients: [{ seq: 1, name: "chicken", allergenTags: [] }],
      attribution: "USDA FoodData Central — SR Legacy (fdc-2026-09)", prefStatus: "avoid", policy: blk("avoid_list"), score: 0,
    });
  });
  it.each<[string, Opts, Row, Row?]>([
    ["r4 #10: parsed name, no raw_text", { revision: dIng([{ name: "peanut" }]), profile: PEANUT, pref: NO_PREF },
      blk("allergen:peanut"), { ingredientsText: "peanut" }],
    ["sol #2 r1: split raw_text", { revision: dIng([{ name: "water", raw_text: "Water, rice, salt." },
      { name: "peanut oil", raw_text: "Peanut oil." }]), profile: PEANUT, pref: NO_PREF }, blk("allergen:peanut")],
    ["sol r2: name + seq-1 raw_text", { revision: dIng([{ name: "water", raw_text: "Water, rice, salt." }, { name: "peanut" }]),
      profile: PEANUT, pref: NO_PREF }, blk("allergen:peanut"), { ingredientsText: "Water, rice, salt." }],
    ["T9 §4: coach avoid list", { revision: revOf(), pref: NO_PREF, refs: R7, profile: avoid(["ref-7"]) },
      blk("avoid_list"), { prefStatus: null }],
    ["T9 §4: coach own food ref", { revision: revOf(), pref: NO_PREF, refs: RC7, mapped: M7, profile: avoid(["ref-user-7"]) },
      blk("avoid_list")],
    ["T9 §4: coach even when Eats", { revision: revOf(), pref: ok({ user_food_prefs: [{ status: "eats" }] }), refs: RC7,
      profile: avoid(["ref-catalog-7"]) }, blk("avoid_list"), { prefStatus: "eats" }],
    ["unverified, no ing, not eaten", { revision: revOf({ catalog_ingredients: [] }) }, UNVER],
  ])("policy: %s", async (_l, opts, policy, extra) => {
    const d = await detail(opts);
    expect(d.policy).toMatchObject(policy);
    if (extra) expect(d).toMatchObject(extra);
  });
  it("sol #1 fixer pass: mapCatalogFoodHit catches split label seq-2 raw_text", async () => {
    const d = await detail({ revision: dIng([{ name: "water", raw_text: "Water, rice, salt." },
      { name: "flavoring", raw_text: "Contains peanut oil." }]), profile: PEANUT, pref: NO_PREF });
    const mapped = mapCatalogFoodHit({ ...d, policy: ALLOWED } as unknown as FoodSearchHit,
      d, "3f1b1a2c-0000-4000-8000-0000000000f2");
    expect(mapped.allergenTags).toBeNull();
    expect(evaluatePolicy({ avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [] },
      { foodRefId: mapped.foodRefId, allergenTags: mapped.allergenTags ?? null, ...allergenFacts(mapped),
        foodName: mapped.name, category: mapped.category ?? null, onEatsList: false, onAvoidList: false }))
      .toMatchObject(blk("allergen:peanut"));
  });
  it("never gives whole-food clearance to a branded/OFF revision with no ingredients or brand (F2)", async () => {
    const d = await detail({ revision: offOf({ description: "Chicken breast", category: "Poultry Products",
      catalog_ingredients: [] }), profile: ok({ avoid_allergens: ["dairy"], avoid_food_ref_ids: [], banned_categories: [] }),
    pref: NO_PREF });
    expect(d.policy).toMatchObject(UNVER);
    expect(d.policy.allergens).toContainEqual(expect.objectContaining({
      allergen: "dairy", outcome: "unknown", text: "Check the label for dairy" }));
  });
  it("keeps a detail's mapped ref when only the catalog-ref read fails (T9 §4)", async () => withMutedError(async (logged) => {
    expect((await detail({ revision: revOf(), pref: NO_PREF, refs: R_DOWN, mapped: M7, profile: avoid(["ref-user-7"]) })).policy)
      .toMatchObject(blk("avoid_list"));
    expect(logged).toHaveBeenCalled();
  }));
  it.each([["the catalog reference", { refs: R_DOWN }, "ref-catalog-7"], ["the mapped own food", { refs: RC7, mapped: R_DOWN }, "ref-user-7"]])(
    "leaves a detail not verified when %s cannot be read and may be on Avoid", async (_l, reads, ref) => withMutedError(async () => {
      const policyWith = async (profile: DbRes) => (await detail({ revision: revOf(), pref: NO_PREF, ...reads, profile })).policy;
      expect([await policyWith(avoid([ref])), await policyWith(avoid([]))]).toMatchObject([UNVER, ALLOWED]);
    }));
  it("fails a detail closed when the whole food_refs table is unreadable (T9 §4)", async () => withMutedError(async () => {
    await expect(detail({ revision: revOf(), pref: R_DOWN, refs: R_DOWN, profile: avoid(["ref-catalog-7"]) }))
      .rejects.toMatchObject({ status: 500, code: "detail_failed" });
  }));
  it.each([
    ["derives when NULL", 8, 71, null, RULES, ["onion_garlic"], blk("category:onion_garlic")],
    ["trusts annotated-clean []", 10, 73, [], undefined, [], ALLOWED],
    ["keeps stored array", 9, 72, ["beans"], RULES, ["beans"], blk("category:beans")],
  ])("policy categories: %s", async (_l, foodId, id, cats, profile, expCats, policy) => {
    const d = await detail({ revision: revOf({ id, catalog_food_id: foodId, description: "Onions, raw", category: VEG,
      policy_categories: cats, prep_state: "raw", catalog_ingredients: [{ seq: 1, name: "onion", allergen_tags: [] }] }),
    profile }, foodId);
    expect(d.policyCategories).toEqual(expCats);
    expect(d.policy).toMatchObject(policy);
  });
  it("turns a pref-read error into a 500 without the underlying message", async () => {
    const c = clientWith({ revision: revOf({ catalog_ingredients: [] }), pref: err({ message: "boom" }) });
    await expect(getFoodDetail(c as never, 7, "u1")).rejects.toMatchObject({ status: 500, code: "detail_failed" });
    await expect(getFoodDetail(c as never, 7, "u1")).rejects.not.toThrow(/boom/);
  });
});
describe("getFoodDetail's policy reads", () => {
  it("asks for her mark, her profile and the refs together", async () => {
    const asked = new Set<string>(); let open = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    const settle = async (t: string) => {
      if (t !== "catalog_versions" && t !== "catalog_food_revisions") {
        asked.add(t);
        if (["constraint_profiles", "food_refs", "user_foods"].every((k) => asked.has(k))) open();
        await gate;
      }
      return t === "catalog_versions" ? VERSION : t === "catalog_food_revisions" ? revOf()
        : t === "constraint_profiles" ? avoid([]) : EMPTY_RES;
    };
    const c = stubClient(settle, {
      single: settle, rpc: vi.fn(async (n: string) => (n === "food_name_norm" ? ok("chicken") : NULL_RES)),
    });
    expect((await getFoodDetail(c as never, 7, "u1")).catalogFoodId).toBe(7);
  }, 2000);
});
