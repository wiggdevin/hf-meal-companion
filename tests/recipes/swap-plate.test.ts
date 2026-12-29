/** Phase 20 2a R6 (D11), Sol BLOCK 1 / WARNs 4–5: kosher plate layer and ordering over admitted foods (route: swap-route.test.ts). */
import { expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import type { AdmittedFact, CandidateFoods } from "@/lib/server/candidate-foods";
import { swapCandidates } from "@/lib/server/recipe-swaps";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { macroLine } from "./_support";
import { recipe } from "./fixture";

const USER = "user-a"; const TOKEN = { rulesVersion: 5, evidenceVersion: 2 };
type Cat = { rev: number; food: number; name: string; ingredients?: string; sr?: string; source?: string };
const CAT: Cat[] = [
  { rev: 101, food: 11, name: "Oil, olive, salad or cooking", sr: "171413" },
  { rev: 102, food: 12, name: "Oil, canola", sr: "172336" },
  { rev: 103, food: 13, name: "Oil, sesame, salad or cooking", sr: "171016" },
  { rev: 104, food: 14, name: "Oil, avocado", sr: "173573" },
  { rev: 105, food: 15, name: "Butter, salted", sr: "173410" },
  { rev: 106, food: 16, name: "Chicken, broilers or fryers, breast, meat only, cooked, roasted", sr: "171477" },
  { rev: 107, food: 17, name: "Rice, white, long-grain, regular, cooked, unenriched, with salt", sr: "168935" },
  { rev: 108, food: 18, name: "Garden oil blend", source: "off", ingredients: "sunflower oil, natural flavour" },
];
const cat = (rev: number) => CAT.find((r) => r.rev === rev)!;
const tables = (extra: Partial<Record<string, Row[]>> = {}) => ({
  account_rules_clock: [{ user_id: USER, rules_rev: 5 }], evidence_clock: [{ id: 1, evidence_rev: 2 }],
  food_refs: [] as Row[], food_allergen_evidence: [] as Row[],
  catalog_foods: CAT.map((r) => ({ id: r.food, source: r.source ?? "fdc_sr_legacy", source_id: r.sr ?? `off-${r.food}` })),
  catalog_food_revisions: CAT.map((r) => ({
    id: r.rev, catalog_food_id: r.food, is_active: true, description: r.name, brand: null, category: null,
    prep_state: null, catalog_portions: [],
    catalog_ingredients: r.ingredients ? [{ seq: 1, name: r.ingredients, raw_text: r.ingredients, allergen_tags: [] }] : [],
    catalog_foods: { source: r.source ?? "fdc_sr_legacy", source_id: r.sr ?? `off-${r.food}` },
  })), ...extra,
}) as Record<string, Row[]>;
const fact = (refId: string, c: Cat | null, name: string, [p, cb, f]: [number, number, number]): AdmittedFact => ({
  refId, name, nutrition: { protein: p, carbs: cb, fat: f },
  kind: c ? "catalog" : "user", catalogFoodId: c?.food ?? null, catalogRevisionId: c?.rev ?? null,
} as AdmittedFact);
const FACTS = [fact("ref-canola", cat(102), "Canola oil", [0, 0, 100]), fact("ref-sesame", cat(103), "Sesame oil", [0, 0, 100]),
  fact("ref-avocado", cat(104), "Avocado oil", [0, 0, 100]), fact("ref-butter", cat(105), "Butter", [0.9, 0.1, 81]),
  fact("ref-olive", cat(101), "Olive oil (catalog)", [0, 0, 100])];
const TURKEY = fact("ref-turkey", null, "Turkey breast", [30, 0, 2]);
const admit = (flags: string[], facts: AdmittedFact[] = FACTS) => async (): Promise<CandidateFoods> => ({
  world: "open", token: TOKEN, admittedRefIds: facts.map((r) => r.refId), admittedUniverseIds: [],
  excluded: [], flags, admittedFacts: facts } as unknown as CandidateFoods);
const dish = (extra: RecipeIngredient[] = []): CatalogRecipe => recipe({ revisionId: "rev-1", ingredients: [
  macroLine(1, "Chicken breast", 200, [62, 0, 7], { foodDbId: "chicken-breast-roasted" }),
  macroLine(2, "Olive oil", 10, [0, 0, 10], { foodDbId: "olive-oil" }), ...extra] });
const ask = (d: CatalogRecipe, o: { flags?: string[]; facts?: AdmittedFact[]; graph?: SubstituteGraph | null;
  seq?: number; applied?: { seq: number; foodRefId: string }[]; db?: Partial<Record<string, Row[]>> } = {}) =>
  swapCandidates(fakeDb(tables(o.db)).client as unknown as SupabaseClient, USER, d.recipeId,
    { revisionId: "rev-1", seq: o.seq ?? 2, applied: o.applied ?? [] },
    { readRecipe: async () => d, admit: admit(o.flags ?? [], o.facts) as never, graph: () => o.graph ?? null });
const names = (a: { candidates: { name: string }[] }) => a.candidates.map((r) => r.name);

it("enforces kosher catalog/line/applied evidence, canonical graph order, self-exclusion, and 409 token move", async () => {
  const base = dish(); const rice = macroLine(3, "Rice, white", 150, [4, 42, 0.4], { foodDbId: "white-rice-cooked" });
  expect([names(await ask(base, { flags: ["kosher"] })), names(await ask(base)).includes("Butter"),
    names(await ask(dish([rice]), { flags: ["kosher"] })), names(await ask(dish([rice]))).includes("Avocado oil")])
    .toEqual([["Avocado oil"], true, [], true]);
  for (const source of ["label", "jev"]) {
    const db = { food_allergen_evidence: [{ food_key: "catalog_revision:101", allergen: "dairy",
      level: "listed", label_complete: false, source }] };
    expect((await ask(base, { flags: ["kosher"], seq: 1, facts: [TURKEY], db })).candidates).toEqual([]);
  }
  expect([names(await ask(base, { flags: ["kosher"], seq: 1, facts: [TURKEY] })),
    (await ask(base, { flags: ["kosher"], db: { catalog_foods: [] } })).candidates]).toEqual([["Turkey breast"], []]);
  const withDairy = { ...base, ingredients: [base.ingredients[0],
    { ...base.ingredients[1], allergenEvidence: { dairy: "present" as const } }] };
  const unproven = recipe({ revisionId: "rev-1", ingredients: [base.ingredients[0],
    { ...base.ingredients[1], foodDbId: undefined, name: "House sauce", allergenEvidence: { dairy: "absent" as const } }] });
  expect([(await ask(withDairy, { flags: ["kosher"], seq: 1, facts: [TURKEY] })).candidates,
    (await ask(unproven, { flags: ["kosher"], seq: 1, facts: [TURKEY] })).candidates]).toEqual([[], []]);
  const blend = names(await ask(base, { flags: ["kosher"], facts: [fact("ref-blend", cat(108), "Garden oil blend", [0, 0, 100]),
    ...FACTS] }));
  expect([blend.includes("Garden oil blend"), blend.includes("Avocado oil")]).toEqual([false, true]);
  const facts = [...FACTS, TURKEY];
  expect([names(await ask(base, { flags: ["kosher"], seq: 1, facts })).includes("Turkey breast"),
    names(await ask(base, { flags: ["kosher"], seq: 1, facts, applied: [{ seq: 2, foodRefId: "ref-butter" }] }))
      .includes("Turkey breast")]).toEqual([true, false]);

  const graph = { edges: [{ from: "olive-oil", to: "sesame-oil", sub: 0.9 },
    { from: "olive-oil", to: "canola-oil", sub: 0.5 }] } as unknown as SubstituteGraph;
  expect([names(await ask(base, { graph })).slice(0, 2), names(await ask(base)).slice(0, 2),
    names(await ask(base)).includes("Olive oil (catalog)")]).toEqual([["Sesame oil", "Canola oil"],
    ["Avocado oil", "Canola oil"], false]);
  const fake = fakeDb(tables()); fake.tables.account_rules_clock[0].rules_rev = 6;
  await expect(swapCandidates(fake.client as unknown as SupabaseClient, USER, base.recipeId,
    { revisionId: "rev-1", seq: 2, applied: [] }, { readRecipe: async () => base, admit: admit([]) as never, graph: () => null }))
    .rejects.toMatchObject({ status: 409, answer: { candidates: [], token: null, reason: "rules_changed" } });
});

it("does not offer a food that another line already is, after applied swaps", async () => {
  const canola = macroLine(3, "Canola oil", 10, [0, 0, 10], { foodRefId: "ref-canola", foodDbId: "canola-oil" });
  const three = dish([canola]);
  const offered = names(await ask(three));
  expect([offered.includes("Canola oil"), offered.includes("Avocado oil")]).toEqual([false, true]);
  const swapped = names(await ask(three, { applied: [{ seq: 3, foodRefId: "ref-avocado" }] }));
  expect([swapped.includes("Canola oil"), swapped.includes("Avocado oil")]).toEqual([true, false]);
});
