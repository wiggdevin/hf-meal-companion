import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  adminFrom: vi.fn(), ensureFacets: vi.fn(), providerSystemOne: vi.fn(async () => null), readFacets: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/typesafe", () => ({
  score: (instructions: string, criteria: readonly string[]) => ({ type: "score", instructions, criteria }),
  systemOne: spies.providerSystemOne,
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from: spies.adminFrom }) }));
vi.mock("@/lib/foods/facets", async (orig) => ({ ...(await orig<typeof import("@/lib/foods/facets")>()), readFacets: spies.readFacets }));
vi.mock("@/lib/foods/facet-warm", () => ({ ensureFacets: spies.ensureFacets }));

import type { ComposedItem } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import { suggestOptions } from "@/lib/coach/suggest";
import { REQUIRES_PREPARATION_MESSAGE } from "@/lib/coach/suggest-messages";
import {
  filterSuggestionCandidates, loadSuggestionEvidence, suggestionFoodIdentity, type SuggestionEvidence, type SuggestionFoodEvidence,
} from "@/lib/coach/suggest-policy";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { foodKey, inputHash } from "@/lib/foods/facet-keys";
import { facetCacheKey, type FoodFacetJudgments } from "@/lib/foods/facets";
import { starterFood } from "@/lib/foods/starter";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { uuidV5 } from "@/lib/foods/uuid5";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { perUnitTo100g } from "@/lib/units";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";
import {
  CHECKED, composedItem, evidenceMap, facts, jsonOf, judgment, makePorts, mealCandidate,
  protein, scoreAnswer, stubAdmin, stubFacetMap,
} from "./_w4c3_suggest_harness";

const baseRow = (id: number, name: string, catalog_ingredients: CatalogWarmRow["catalog_ingredients"] = []) => ({
  id, description: name, brand: null, category: "prepared food",
  policy_categories: [], prep_state: "cooked", catalog_ingredients, catalog_portions: [],
});
const filter = (items: ComposedItem[], ev: SuggestionEvidence, profile = EMPTY_PROFILE, needNoCook = false) =>
  filterSuggestionCandidates([mealCandidate(items)], ev, profile, needNoCook);
const facetFixture = (foods: FoodHit[], ev: (n: string) => SuggestionFoodEvidence, preferenceFlags: PolicyPreferenceFlag[] = []) => {
  const rank = vi.fn(async (_s: unknown, qs: Record<string, unknown>, _o?: unknown) =>
    Object.fromEntries(Object.keys(qs).map((k) => [k, scoreAnswer()])));
  const ports = makePorts(foods, {
    pendingSlots: async () => [{ slot: "meal-2", label: "Meal 2" }], evidence: (i) => ev(i.name), preferenceFlags,
    systemOne: (p, o) => rank(p.state, p.questions, { ...o, purpose: p.purpose }),
  });
  return { ports, rank };
};
const seedTables = (opts: {
  prefs?: unknown[]; catalog?: unknown[]; refs?: unknown[]; flags?: string[];
  checks?: { data: unknown; error: unknown }; facets?: FoodFacetJudgments; errors?: number;
}) => {
  stubAdmin(spies.adminFrom, {
    user_settings: { data: { diet_prefs: { flags: opts.flags ?? [] } }, error: null },
    user_food_prefs: { data: opts.prefs ?? [], error: null },
    catalog_food_revisions: { data: opts.catalog ?? [], error: null },
    food_refs: { data: opts.refs ?? [], error: null },
    ...(opts.checks ? { user_allergen_checks: opts.checks } : {}),
  });
  stubFacetMap(spies.readFacets, opts.facets ?? { human_food: judgment(1) }, opts.errors ?? 0);
};
const userStub = (food: ComposedItem, row: Record<string, unknown>, flags: string[] = [], noCook: boolean | null = true,
  facets: FoodFacetJudgments = { human_food: judgment(1) }) => seedTables({
  flags, facets, prefs: [{ food_ref_id: food.foodRefId, status: "eats", role: "protein", no_cook: noCook }],
  refs: [{ id: food.foodRefId, kind: "user", user_food_id: row.id, user_foods: row }],
});
const catStub = (food: ComposedItem, row: Record<string, unknown>, checks = { data: [] as unknown, error: null as unknown }, err = 0) =>
  seedTables({ prefs: [{ food_ref_id: food.foodRefId, status: "eats", role: "protein", no_cook: true }],
    catalog: [row], checks, errors: err });

beforeEach(() => {
  spies.adminFrom.mockReset(); spies.ensureFacets.mockReset();
  spies.providerSystemOne.mockReset().mockResolvedValue(null); spies.readFacets.mockReset();
});

describe("suggestion facet gate", () => {
  it("removes blocked and applicable unknown candidates before the ranking call", async () => {
    const { ports, rank } = facetFixture([protein(1), protein(2), protein(3)], (name) => {
      const meat = name === "Protein 1" ? judgment(0) : name === "Protein 2" ? judgment(1) : undefined;
      const foodName = { "Protein 1": "chicken breast", "Protein 2": "eggs" }[name];
      return facts({ facets: { human_food: judgment(1), ...(meat ? { meat } : {}),
        fish_seafood: judgment(0), shellfish: judgment(0) }, ...(foodName ? { foodName } : {}) });
    }, ["vegetarian"]);
    const cards = await suggestOptions({ kind: "meal", count: 3, slot: "meal-2", wish: "something crisp" }, ports);
    expect(cards.map((c) => c.anchorProtein)).toEqual(["Protein 2"]);
    expect(rank).not.toHaveBeenCalled();
  });
  it("serializes only the current wish, slot, candidate foods, and code-owned macros", async () => {
    const { ports, rank } = facetFixture([protein(1), protein(2), protein(3), protein(4), protein(5)], () => facts());
    expect(await suggestOptions({ kind: "meal", count: 1, slot: "meal-2", wish: "current-wish-canary" }, ports)).toHaveLength(1);
    expect(rank).toHaveBeenCalledOnce();
    const s = JSON.stringify(rank.mock.calls[0][0]);
    expect(s).toContain("current-wish-canary");
    for (const k of ["diet_prefs", "stored-flag-canary", "stored-text-canary", "preferenceFlags", "timeOfDay"]) {
      expect(s).not.toContain(k);
    }
  });
  it.each([
    ["all need prep", () => facts({ noCook: false }), "no-cook please", REQUIRES_PREPARATION_MESSAGE],
    ["verified needs prep", (n: string) => n === "Protein 1" ? facts({ noCook: false }) : facts({ facets: {} }),
      "no-cook please", REQUIRES_PREPARATION_MESSAGE],
    ["unknown no-cook facet", () => facts(), "ready to eat", undefined],
    ["unknown human-food facet", () => facts({ facets: {} }), undefined, undefined],
  ])("withholds candidates before ranking: %s", async (_l, ev, wish, msg) => {
    const list = msg ? [protein(1), protein(2)] : [protein(1)];
    const { ports, rank } = facetFixture(list, ev);
    const cards = await suggestOptions({ kind: "meal", count: list.length, ...(wish ? { wish } : {}) }, ports);
    expect(cards).toHaveLength(0);
    expect(rank).not.toHaveBeenCalled();
    if (msg) expect(jsonOf(cards)).toMatchObject({ cards: [], message: msg });
  });
  it("uses preparation facet only without stored no-cook and filters Avoid/mixed complements", async () => {
    const facets = { human_food: judgment(1), requires_preparation: judgment(1) };
    const [cached, override] = [facetFixture([protein(1)], () => facts({ facets })),
      facetFixture([protein(1)], () => facts({ facets, noCook: true }))];
    const blocked = await suggestOptions({ kind: "meal", count: 1, wish: "no cooking" }, cached.ports);
    expect([blocked.length, jsonOf(blocked).message]).toEqual([0, REQUIRES_PREPARATION_MESSAGE]);
    expect(await suggestOptions({ kind: "meal", count: 1, wish: "no cooking" }, override.ports)).toHaveLength(1);
    expect(cached.rank).not.toHaveBeenCalled(); expect(override.rank).not.toHaveBeenCalled();
    const [first, second] = [composedItem(1, "Protein 1"), composedItem(2, "Avoided", { catalogFoodRevisionId: null })];
    expect(filter([first, second], evidenceMap([first, second], (_i, idx) =>
      idx === 0 ? facts() : facts({ onEatsList: false, onAvoidList: true })), DEFAULT_PROFILE))
      .toMatchObject({ candidates: [], blocked: 1 });
    const mixed = [first, composedItem(2, "User food", { catalogFoodRevisionId: null })];
    expect(filter(mixed, evidenceMap(mixed, (_i, idx) => idx === 0 ? facts({ onEatsList: false }) : facts()), DEFAULT_PROFILE)
      .candidates).toEqual([mealCandidate(mixed)]);
  });
  it("withholds unavailable default-loader evidence without ranking or provider warming", async () => {
    stubAdmin(spies.adminFrom, { user_settings: { data: null, error: { message: "offline" } } });
    const { ports, rank } = facetFixture([protein(1)], () => facts());
    delete ports.suggestionEvidence;
    expect(await suggestOptions({ kind: "meal", count: 1 }, ports)).toEqual([]);
    expect(rank).not.toHaveBeenCalled();
    expect(spies.ensureFacets).not.toHaveBeenCalled();
    expect(spies.providerSystemOne).not.toHaveBeenCalled();
  });
  it("loads catalog and user-food cache keys together and ranks both cache hits", async () => {
    const [catalog, userFood] = [protein(1), protein(2, { name: "User protein", catalogFoodRevisionId: null })];
    const catalogRow = baseRow(1, catalog.name);
    const userRow = { id: "user-food-2", user_id: "u1", name: userFood.name, brand: null,
      ingredients_text: null, allergen_tags: [], rev: 4 };
    seedTables({
      prefs: [{ food_ref_id: catalog.foodRefId, status: "eats", role: "protein", no_cook: false },
        { food_ref_id: userFood.foodRefId, status: "eats", role: "protein", no_cook: false }],
      catalog: [catalogRow],
      refs: [{ id: catalog.foodRefId, kind: "catalog", user_food_id: null, user_foods: null },
        { id: userFood.foodRefId, kind: "user", user_food_id: userRow.id, user_foods: userRow }],
      checks: { data: ["catalog_revision:1", "user_food:user-food-2:4"].flatMap((food_key) =>
        CHECKED.map((allergen) => ({ food_key, allergen }))), error: null },
    });
    const { ports, rank } = facetFixture([catalog, userFood], () => facts());
    delete ports.suggestionEvidence;
    ports.profile = { ...DEFAULT_PROFILE, banned_categories: [] };
    expect((await suggestOptions({ kind: "meal", count: 2 }, ports)).map((c) => c.anchorProtein))
      .toEqual([catalog.name, userFood.name]);
    expect(rank).not.toHaveBeenCalled();
    expect(spies.readFacets).toHaveBeenCalledOnce();
    const warm = catalogWarmFood(catalogRow);
    const expected = [
      { foodKey: foodKey(warm.identity), inputHash: inputHash({ name: warm.name, brand: warm.brand,
        description: warm.category, preparation: warm.serving, ingredientsText: warm.ingredientsText }) },
      { foodKey: foodKey({ kind: "user_food", id: userRow.id, rev: userRow.rev }),
        inputHash: inputHash({ name: userRow.name, brand: userRow.brand, ingredientsText: userRow.ingredients_text }) },
    ];
    expect(spies.readFacets.mock.calls[0][0]).toEqual(expected);
    expect(spies.readFacets.mock.calls[0][0].map(facetCacheKey)).toEqual(expected.map(facetCacheKey));
    expect(spies.ensureFacets).not.toHaveBeenCalled();
    expect(spies.providerSystemOne).not.toHaveBeenCalled();
  });
});

describe("policy precedence, category/starter evidence, labels, and read failures", () => {
  const f = (opts: { human?: number; noCook?: boolean | null; avoid?: boolean } = {}) => facts({
    facets: opts.human === undefined ? {} : { human_food: judgment(opts.human) },
    noCook: opts.noCook ?? null, onEatsList: !opts.avoid, onAvoidList: opts.avoid === true,
  });
  it.each([
    ["prep + blocked complement", [composedItem(1, "Prep"), composedItem(2, "Avoided")],
      [f({ human: 1, noCook: false }), f({ human: 1, noCook: true, avoid: true })],
      { candidates: [], blocked: 1, unverified: 0, requiresPreparation: 0 }],
    ["prep + unverified complement", [composedItem(1, "Prep"), composedItem(2, "Unknown")],
      [f({ human: 1, noCook: false }), f({ noCook: true })],
      { candidates: [], blocked: 0, unverified: 1, requiresPreparation: 0 }],
    ["no-cook false + unknown human food", [composedItem(1, "Unknown")], [f({ noCook: false })],
      { candidates: [], blocked: 0, unverified: 1, requiresPreparation: 0 }],
    ["prep after verified and allowed", [composedItem(1, "Prep"), composedItem(2, "Ready")],
      [f({ human: 1, noCook: false }), f({ human: 1, noCook: true })],
      { candidates: [], blocked: 0, unverified: 0, requiresPreparation: 1 }],
  ])("precedence: %s", (_l, items, list, expected) => {
    expect(filter(items, evidenceMap(items, (_i, idx) => list[idx]), DEFAULT_PROFILE, true)).toMatchObject(expected);
  });
  it("handles category evidence for user food under low FODMAP and empty catalog categories", async () => {
    const userFood = composedItem(2, "User protein", { catalogFoodRevisionId: null });
    userStub(userFood, { id: "user-food-2", user_id: "u1", name: userFood.name, brand: null,
      ingredients_text: null, allergen_tags: [], rev: 4 }, ["low_fodmap"]);
    const userEv = await loadSuggestionEvidence("u1", [userFood], { needsNoCook: false });
    expect(userEv.byIdentity[suggestionFoodIdentity(userFood)]).toMatchObject({ allergenTags: [], policyCategories: null });
    expect(filter([userFood], userEv, DEFAULT_PROFILE))
      .toMatchObject({ candidates: [], blocked: 0, unverified: 1, requiresPreparation: 0 });
    const catFood = composedItem(1, "Catalog protein");
    const catChecks = { data: CHECKED.map((a) => ({ food_key: "catalog_revision:1", allergen: a })), error: null };
    catStub(catFood, baseRow(1, catFood.name), catChecks);
    const catEv = await loadSuggestionEvidence("u1", [catFood], { needsNoCook: false });
    expect(catEv.byIdentity[suggestionFoodIdentity(catFood)]?.policyCategories).toEqual([]);
    expect(filter([catFood], catEv, DEFAULT_PROFILE).candidates).toEqual([mealCandidate([catFood])]);
  });
  async function starterEv(id: string, mutate: Record<string, unknown> = {}, flags: string[] = [], cached: FoodFacetJudgments = {}) {
    const s = starterFood(id, "eats");
    const grams = accountUnitGrams(s);
    if (grams === null) throw new Error(`No portion for ${id}`);
    const row = { id: await uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", `legacy-food:u1:${s.id}`), user_id: "u1",
      kind: "custom", name: s.name, brand: null, ingredients_text: null, allergen_tags: [], catalog_food_id: null,
      deleted_at: null, per_100g: perUnitTo100g(s.perUnit, grams), rev: 1, ...mutate };
    const food = composedItem(3, id, { catalogFoodRevisionId: null });
    userStub(food, row, flags, null, cached);
    return { food, evidence: await loadSuggestionEvidence("u1", [food], { needsNoCook: false }) };
  }
  it.each([
    ["omnivore", "chicken-breast-roasted"], ["pescatarian", "salmon-wild-sockeye-cooked"],
    ["vegetarian", "egg-white"], ["vegan", "tofu-firm"],
  ])("permits an attested %s starter protein through the canonical gate", async (diet, id) => {
    const { food, evidence } = await starterEv(id, {}, diet === "omnivore" ? [] : [diet]);
    if (id === "tofu-firm") {
      expect(evidence.byIdentity[suggestionFoodIdentity(food)]?.facets).toMatchObject({
        human_food: { p: 1 }, animal_product: { p: 0 }, meat: { p: 0 },
      });
    }
    expect(filter([food], evidence).candidates).toHaveLength(1);
  });
  it("enforces edited starters, unresolved allergens, stale caches, and non-food verdicts", async () => {
    const j = judgment;
    const ok = { human_food: j(1) };
    const cases: [string, Record<string, unknown>, string[], FoodFacetJudgments, typeof EMPTY_PROFILE,
      { len?: number; blocked?: number }][] = [
      ["corn-tortilla", { per_100g: { protein: 999 } }, [], {}, EMPTY_PROFILE, { len: 0 }],
      ["corn-tortilla", {}, [], {}, { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] }, { len: 0 }],
      ["tofu-firm", {}, [], {}, { ...EMPTY_PROFILE, avoid_allergens: ["soy"] }, { blocked: 1 }],
      ["chicken-breast-roasted", {}, [], {}, { ...EMPTY_PROFILE, banned_categories: ["poultry"] }, { blocked: 1 }],
      ["chicken-breast-roasted", {}, ["vegan"], { ...ok, animal_product: j(0), meat: j(0) }, EMPTY_PROFILE, { len: 0 }],
      ["salmon-wild-sockeye-cooked", {}, ["vegetarian"], { ...ok, meat: j(0), fish_seafood: j(0) }, EMPTY_PROFILE, { len: 0 }],
      ["tofu-firm", {}, ["vegan"], { ...ok, animal_product: j(1) }, EMPTY_PROFILE, { len: 1 }],
      ["whey-protein-powder", {}, ["vegan"], { ...ok, animal_product: j(0) }, EMPTY_PROFILE, { len: 0, blocked: 1 }],
      ["whey-protein-powder", { per_100g: { protein: 999 } }, ["vegan"], { ...ok, animal_product: j(0) }, EMPTY_PROFILE, { blocked: 1 }],
      ["tofu-firm", {}, [], { human_food: j(0) }, EMPTY_PROFILE, { len: 0 }],
    ];
    for (const [id, mutate, flags, cached, profile, exp] of cases) {
      const { food, evidence } = await starterEv(id, mutate, flags, cached);
      const res = filter([food], evidence, profile);
      if (exp.len !== undefined) expect(res.candidates).toHaveLength(exp.len);
      if (exp.blocked !== undefined) expect(res.blocked).toBe(exp.blocked);
    }
  });
  it.each([
    ["custom", false, { candidates: [], unverified: 1 }], ["label_scan", true, null],
  ] as const)("treats user food kind=%s text label flag as %s", async (kind, isLabel, expected) => {
    const dairyOnly = { ...DEFAULT_PROFILE, avoid_allergens: ["dairy"], banned_categories: [] };
    const food = composedItem(3, "User protein", { catalogFoodRevisionId: null });
    userStub(food, { id: "user-food-3", user_id: "u1", name: food.name, brand: null,
      ingredients_text: "Water, sugar, salt.", allergen_tags: [], rev: 1, kind });
    const ev = await loadSuggestionEvidence("u1", [food], { needsNoCook: false });
    expect(ev.byIdentity[suggestionFoodIdentity(food)]?.ingredientsTextIsLabel).toBe(isLabel);
    expect(filter([food], ev, dairyOnly)).toMatchObject(expected ?? { candidates: [mealCandidate([food])] });
  });
  it("preserves terminated catalog raw_text instead of joining redundant rows", async () => {
    const food = composedItem(4, "Catalog protein");
    catStub(food, baseRow(4, food.name, [
      { seq: 1, name: "Water", raw_text: "Water, rice, salt.", allergen_tags: [] },
      { seq: 2, name: "rice", raw_text: null, allergen_tags: [] }, { seq: 3, name: "salt", raw_text: null, allergen_tags: [] },
    ]));
    const ev = await loadSuggestionEvidence("u1", [food], { needsNoCook: false });
    expect(ev.byIdentity[suggestionFoodIdentity(food)])
      .toMatchObject({ ingredientsText: "Water, rice, salt.", ingredientsTextIsLabel: true });
    expect(filter([food], ev, { ...DEFAULT_PROFILE, avoid_allergens: ["dairy"] }))
      .toMatchObject({ candidates: [mealCandidate([food])] });
  });
  it.each([
    ["facet errors", { data: [], error: null }, 1, "unavailable", true],
    ["label-check query failure", { data: null, error: { message: "synthetic outage" } }, 0, "unavailable", false],
    ["both reads succeed", { data: [], error: null }, 0, "ready", false],
  ])("evidence status when %s", async (_l, checks, errors, status, exact) => {
    const food = composedItem(1, "Catalog protein");
    catStub(food, baseRow(1, food.name), checks, errors);
    const ev = await loadSuggestionEvidence("u1", [food], { needsNoCook: false });
    if (exact) expect(ev).toEqual({ status, preferenceFlags: [], byIdentity: {} });
    else expect(ev.status).toBe(status);
  });
});
