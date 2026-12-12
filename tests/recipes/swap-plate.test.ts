/**
 * Phase 20 2a R6 (D11), Sol review BLOCK 1 and WARNs 4–5: the kosher plate layer and the ordering
 * of `swapCandidates`, with admission stubbed to an explicitly admitted set (the route test runs the
 * real admission, where a kosher account's foods without diet evidence are `unverified` and never
 * reach this layer). Every line and candidate reads deterministic catalog evidence — the revision's
 * description, ingredient text, tags and stored dairy rows — and never Jev.
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import type { CatalogRecipe, RecipeIngredient, RecipeNutrient } from "@/lib/recipe-catalog/types";
import type { AdmittedFact, CandidateFoods } from "@/lib/server/candidate-foods";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { ingredient, recipe } from "./fixture";

vi.mock("server-only", () => ({}));
const { swapCandidates } = await import("@/lib/server/recipe-swaps");

const USER = "user-a";
const TOKEN = { rulesVersion: 5, evidenceVersion: 2 };
const known = (value: number): RecipeNutrient => ({ value, status: "known", sourceRevisionId: 1 });
const line = (seq: number, name: string, grams: number, [protein, carbs, fat]: [number, number, number],
  extra: Partial<RecipeIngredient> = {}) => ingredient({ seq, name, grams, quantity: grams, foodRefId: null,
  catalogFoodRevisionId: null, ...extra,
  nutrition: { kcal: known(protein * 4 + carbs * 4 + fat * 9), protein: known(protein), carbs: known(carbs), fat: known(fat) } });

/** One catalog food: a revision row with its ingredient rows and SR Legacy source. */
type Catalog = { revision: number; food: number; name: string; ingredients?: string; srLegacy?: string;
  source?: string; dairy?: { level: string; source?: string } };
const CATALOG: Catalog[] = [
  { revision: 101, food: 11, name: "Oil, olive, salad or cooking", srLegacy: "171413" },
  { revision: 102, food: 12, name: "Oil, canola", srLegacy: "172336" },
  { revision: 103, food: 13, name: "Oil, sesame, salad or cooking", srLegacy: "171016" },
  { revision: 104, food: 14, name: "Oil, avocado", srLegacy: "173573" },
  { revision: 105, food: 15, name: "Butter, salted", srLegacy: "173410" },
  { revision: 106, food: 16, name: "Chicken, broilers or fryers, breast, meat only, cooked, roasted", srLegacy: "171477" },
  { revision: 107, food: 17, name: "Rice, white, long-grain, regular, cooked, unenriched, with salt", srLegacy: "168935" },
  { revision: 108, food: 18, name: "Garden oil blend", source: "off", ingredients: "sunflower oil, natural flavour" },
];

function tables(extra: Partial<Record<string, Row[]>> = {}) {
  return {
    account_rules_clock: [{ user_id: USER, rules_rev: 5 }],
    evidence_clock: [{ id: 1, evidence_rev: 2 }],
    food_refs: [] as Row[],
    catalog_foods: CATALOG.map((row) => ({ id: row.food, source: row.source ?? "fdc_sr_legacy",
      source_id: row.srLegacy ?? `off-${row.food}` })),
    catalog_food_revisions: CATALOG.map((row) => ({ id: row.revision, catalog_food_id: row.food, is_active: true,
      description: row.name, brand: null, category: null, prep_state: null, catalog_portions: [],
      catalog_ingredients: row.ingredients ? [{ seq: 1, name: row.ingredients, raw_text: row.ingredients, allergen_tags: [] }] : [],
      catalog_foods: { source: row.source ?? "fdc_sr_legacy", source_id: row.srLegacy ?? `off-${row.food}` } })),
    food_allergen_evidence: CATALOG.flatMap((row) => row.dairy ? [{ food_key: `catalog_revision:${row.revision}`,
      allergen: "dairy", level: row.dairy.level, label_complete: false, source: row.dairy.source ?? "label" }] : []),
    ...extra,
  } as Record<string, Row[]>;
}

const fact = (refId: string, catalog: Catalog | null, name: string, per100: [number, number, number]): AdmittedFact => ({
  refId, name, nutrition: { protein: per100[0], carbs: per100[1], fat: per100[2] },
  kind: catalog ? "catalog" : "user", catalogFoodId: catalog?.food ?? null, catalogRevisionId: catalog?.revision ?? null,
} as AdmittedFact);
const cat = (revision: number) => CATALOG.find((row) => row.revision === revision)!;

const FACTS = [
  fact("ref-canola", cat(102), "Canola oil", [0, 0, 100]),
  fact("ref-sesame", cat(103), "Sesame oil", [0, 0, 100]),
  fact("ref-avocado", cat(104), "Avocado oil", [0, 0, 100]),
  fact("ref-butter", cat(105), "Butter", [0.9, 0.1, 81]),
  fact("ref-olive", cat(101), "Olive oil (catalog)", [0, 0, 100]),
];

function admit(flags: string[], facts: AdmittedFact[] = FACTS) {
  return async (): Promise<CandidateFoods> => ({ world: "open", token: TOKEN, admittedRefIds: facts.map((row) => row.refId),
    admittedUniverseIds: [], excluded: [], flags, admittedFacts: facts } as unknown as CandidateFoods);
}

/** A pilot dish: every line names its bundled food-db id, as the shipped pilot recipes do. */
const pilotDish = (lines: RecipeIngredient[] = []): CatalogRecipe => recipe({ revisionId: "rev-1", ingredients: [
  line(1, "Chicken breast", 200, [62, 0, 7], { foodDbId: "chicken-breast-roasted" }),
  line(2, "Olive oil", 10, [0, 0, 10], { foodDbId: "olive-oil" }), ...lines] });
const RICE = line(3, "Rice, white", 150, [4, 42, 0.4], { foodDbId: "white-rice-cooked" });

async function ask(dish: CatalogRecipe, options: { flags?: string[]; facts?: AdmittedFact[]; graph?: SubstituteGraph | null;
  seq?: number; applied?: { seq: number; foodRefId: string }[]; db?: Partial<Record<string, Row[]>> } = {}) {
  const fake = fakeDb(tables(options.db));
  return swapCandidates(fake.client as unknown as SupabaseClient, USER, dish.recipeId,
    { revisionId: "rev-1", seq: options.seq ?? 2, applied: options.applied ?? [] },
    { readRecipe: async () => dish, admit: admit(options.flags ?? [], options.facts) as never,
      graph: () => options.graph === undefined ? null : options.graph });
}
const names = (answer: { candidates: { name: string }[] }) => answer.candidates.map((row) => row.name);

describe("the kosher plate layer reads deterministic catalog evidence (BLOCK 1)", () => {
  it("withholds butter beside catalog chicken and offers the plant oils", async () => {
    const kosher = await ask(pilotDish(), { flags: ["kosher"] });
    expect(names(kosher)).not.toContain("Butter");
    // The whole-food classifier proves "Oil, avocado" plant oil; the canola and sesame SR rows it does
    // not class stay unproven and are withheld too.
    expect(names(kosher)).toEqual(["Avocado oil"]);
    expect(names(await ask(pilotDish()))).toContain("Butter");
  });

  it("a line's stored dairy evidence on its catalog revision withholds a meat swap", async () => {
    // "Olive oil" reads absent by name; its revision carries a stored dairy row (a deterministic label).
    const db = { food_allergen_evidence: [{ food_key: "catalog_revision:101", allergen: "dairy", level: "listed",
      label_complete: false, source: "label" }] };
    const facts = [fact("ref-turkey", null, "Turkey breast", [30, 0, 2])];
    const meat = await ask(pilotDish(), { flags: ["kosher"], seq: 1, facts, db });
    expect(meat.candidates).toEqual([]);
    expect(names(await ask(pilotDish(), { flags: ["kosher"], seq: 1, facts }))).toEqual(["Turkey breast"]);
  });

  it("a Jev-only stored row is a hold: the plate is unproven and offers nothing", async () => {
    const db = { food_allergen_evidence: [{ food_key: "catalog_revision:101", allergen: "dairy", level: "listed",
      label_complete: false, source: "jev" }] };
    expect((await ask(pilotDish(), { flags: ["kosher"], seq: 1, db,
      facts: [fact("ref-turkey", null, "Turkey breast", [30, 0, 2])] })).candidates).toEqual([]);
  });

  it("reads a pilot line as recipe eligibility does: the SR row \"with salt\" clears nothing", async () => {
    // wholeFoodNameFor refuses the salted rice row, so the plate is unproven, exactly as eligibility reads it.
    expect((await ask(pilotDish([RICE]), { flags: ["kosher"] })).candidates).toEqual([]);
    expect(names(await ask(pilotDish([RICE])))).toContain("Avocado oil");
  });

  it("the recipe line's own stored dairy evidence only escalates", async () => {
    const dish = pilotDish();
    const oil = { ...dish.ingredients[1], allergenEvidence: { dairy: "present" as const } };
    const withDairy = { ...dish, ingredients: [dish.ingredients[0], oil] };
    expect((await ask(withDairy, { flags: ["kosher"], seq: 1,
      facts: [fact("ref-turkey", null, "Turkey breast", [30, 0, 2])] })).candidates).toEqual([]);
    const cleared = { ...dish.ingredients[1], foodDbId: undefined, allergenEvidence: { dairy: "absent" as const } };
    const unproven = recipe({ revisionId: "rev-1", ingredients: [dish.ingredients[0], { ...cleared, name: "House sauce" }] });
    // "absent" on an unnamed line clears nothing: the plate stays unproven.
    expect((await ask(unproven, { flags: ["kosher"], seq: 1,
      facts: [fact("ref-turkey", null, "Turkey breast", [30, 0, 2])] })).candidates).toEqual([]);
  });

  it("a pilot line whose catalog identity does not resolve is unknown, so the plate is withheld", async () => {
    const db = { catalog_foods: [] as Row[] };
    expect((await ask(pilotDish(), { flags: ["kosher"], db })).candidates).toEqual([]);
  });

  it("a packaged catalog candidate without a dairy-free label is unproven and withheld", async () => {
    const blend = fact("ref-blend", cat(108), "Garden oil blend", [0, 0, 100]);
    const answer = await ask(pilotDish(), { flags: ["kosher"], facts: [blend, ...FACTS] });
    expect(names(answer)).not.toContain("Garden oil blend");
    expect(names(answer)).toContain("Avocado oil");
  });

  it("checks with every swap applied: butter on the oil withholds a meat swap for the chicken", async () => {
    const facts = [...FACTS, fact("ref-turkey", null, "Turkey breast", [30, 0, 2])];
    expect(names(await ask(pilotDish(), { flags: ["kosher"], seq: 1, facts }))).toContain("Turkey breast");
    expect(names(await ask(pilotDish(), { flags: ["kosher"], seq: 1, facts,
      applied: [{ seq: 2, foodRefId: "ref-butter" }] }))).not.toContain("Turkey breast");
  });
});

describe("one canonical identity orders and excludes (WARN 5)", () => {
  const graph: SubstituteGraph = { edges: [
    { from: "olive-oil", to: "sesame-oil", sub: 0.9 },
    { from: "olive-oil", to: "canola-oil", sub: 0.5 },
  ] } as unknown as SubstituteGraph;

  it("orders by the graph through the catalog food's SR Legacy key, before macro closeness", async () => {
    // All four oils tie on macros (100 g fat), so name order alone would be Avocado, Butter, Canola, Sesame.
    expect(names(await ask(pilotDish(), { graph })).slice(0, 2)).toEqual(["Sesame oil", "Canola oil"]);
    expect(names(await ask(pilotDish(), { graph: null })).slice(0, 2)).toEqual(["Avocado oil", "Canola oil"]);
  });

  it("never offers the line's own food under another ref (same catalog food as the pilot line)", async () => {
    expect(names(await ask(pilotDish()))).not.toContain("Olive oil (catalog)");
  });
});

describe("a rules token that moves during the evidence read offers nothing", () => {
  it("answers 409 rules_changed", async () => {
    const fake = fakeDb(tables());
    fake.tables.account_rules_clock[0].rules_rev = 6;
    const dish = pilotDish();
    await expect(swapCandidates(fake.client as unknown as SupabaseClient, USER, dish.recipeId,
      { revisionId: "rev-1", seq: 2, applied: [] }, { readRecipe: async () => dish, admit: admit([]) as never, graph: () => null }))
      .rejects.toMatchObject({ status: 409, answer: { candidates: [], token: null, reason: "rules_changed" } });
  });
});
