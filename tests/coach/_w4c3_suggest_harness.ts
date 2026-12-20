import { vi } from "vitest";
import type { GroundedActionItem } from "@/lib/coach/actions";
import type { ComposedItem, ComposedMeal } from "@/lib/coach/compose";
import type { FoodHit } from "@/lib/coach/executors";
import type { SuggestPorts } from "@/lib/coach/suggest";
import type { SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import { suggestionFoodIdentity, type SuggestionEvidence, type SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import type { FacetCacheKey, FoodFacetJudgments } from "@/lib/foods/facets";
import { facetCacheKey } from "@/lib/foods/facets";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

export const TARGET = { kcal: 480, protein: 50, carbs: 50, fat: 8 };
export const CHECKED = ["gluten", "dairy", "apple"];
export const JUDGED_AT = "2026-09-20T00:00:00Z";
export const DAIRY_GLUTEN = { avoid_allergens: ["dairy", "gluten"], avoid_food_ref_ids: [], banned_categories: [] };
export const judgment = (p: number) => ({ p, rubricVersion: 1, judgedAt: JUDGED_AT });
export const refId = (s: string | number) => `3f1b1a2c-0000-4000-8000-${String(s).padStart(12, "0")}`;
export const recipeRef = (suffix: string) => `3f1b1a2c-0000-4000-8000-0000000000${suffix}`;
export const recipeItem = (name: string, ref: string, verdict: GroundedActionItem["verdict"] = "allowed") => ({
  name, foodRefId: ref, catalogFoodRevisionId: 1, grams: 100,
  kcalPer100g: 150, proteinPer100g: 18, carbsPer100g: 8, fatPer100g: 5,
  macros: { kcal: 150, protein: 18, carbs: 8, fat: 5 }, verdict,
});

export const scoreAnswer = (score = 2, confidence = 1) => ({
  type: "score" as const, score, legend: { "0": "not", "1": "acceptable", "2": "natural" },
  probabilities: { "0": 0, "1": 0, "2": 1 }, confidence,
});

export type JevFn = (state: unknown, questions: Record<string, unknown>, callOptions?: { noRetry?: boolean }) =>
  Promise<Record<string, ReturnType<typeof scoreAnswer>> | null>;

export const jevAll = (scoreFor: (key: string, index: number) => number | ReturnType<typeof scoreAnswer> = () => 2): JevFn =>
  async (_state, questions) => Object.fromEntries(Object.keys(questions).map((key, idx) => {
    const val = scoreFor(key, idx);
    return [key, typeof val === "number" ? scoreAnswer(val) : val];
  }));

export const protein = (index: number, over: Partial<FoodHit> = {}): FoodHit => ({
  foodRefId: refId(index), name: `Protein ${index}`, brand: null,
  kcalPer100g: 240, proteinPer100g: 25, carbsPer100g: 25, fatPer100g: 4,
  prefStatus: "eats", catalogFoodRevisionId: index, allergenTags: [], checkedAllergens: CHECKED,
  category: [], portionGrams: 120, ...over,
});

export const facts = (over: Partial<SuggestionFoodEvidence> = {}): SuggestionFoodEvidence => ({
  allergenTags: [], checkedAllergens: CHECKED, policyCategories: [], facets: { human_food: judgment(1) },
  noCook: null, onEatsList: true, onAvoidList: false, role: "protein", ...over,
});

export const evidenceMap = (
  items: readonly ComposedItem[],
  resolve: (item: ComposedItem, index: number) => SuggestionFoodEvidence,
  preferenceFlags: PolicyPreferenceFlag[] = [],
): SuggestionEvidence => ({
  status: "ready", preferenceFlags,
  byIdentity: Object.fromEntries(items.map((item, idx) => [suggestionFoodIdentity(item), resolve(item, idx)])),
});

export function makePorts(
  foods: FoodHit[],
  opts: {
    profile?: SuggestPorts["profile"];
    target?: SuggestPorts["target"] | typeof TARGET;
    jev?: JevFn;
    evidence?: (item: ComposedItem, hit: FoodHit | undefined) => SuggestionFoodEvidence;
    preferenceFlags?: PolicyPreferenceFlag[];
    omitEvidence?: boolean;
  } & Partial<Omit<SuggestPorts, "target" | "profile" | "suggestionEvidence">> = {},
): SuggestPorts {
  const { profile, target, jev, evidence, preferenceFlags, omitEvidence, ...rest } = opts;
  const byName = new Map(foods.map((food) => [food.name.toLowerCase(), food]));
  const byRef = new Map(foods.map((food) => [food.foodRefId, food]));
  return {
    userId: "u1", profile: profile ?? TEST_PROFILE,
    target: typeof target === "function" ? target : async () => target ?? TARGET,
    eatsNames: async () => foods.map((food) => food.name),
    searchFoods: vi.fn(async (_u: string, q: string) => (byName.has(q.toLowerCase()) ? [byName.get(q.toLowerCase())!] : [])),
    systemOne: (p, callOpts) => (jev ?? jevAll())(p.state, p.questions, callOpts),
    ...(!omitEvidence ? {
      suggestionEvidence: async (_u, items) =>
        evidenceMap(items, (item) => (evidence ? evidence(item, byRef.get(item.foodRefId)) : facts()), preferenceFlags),
    } : {}),
    ...rest,
  };
}

export async function withVetoLive<T>(live: boolean, run: () => Promise<T>): Promise<T> {
  const original = process.env.SUGGEST_VETO_LIVE;
  if (live) process.env.SUGGEST_VETO_LIVE = "1";
  else delete process.env.SUGGEST_VETO_LIVE;
  try {
    return await run();
  } finally {
    if (original === undefined) delete process.env.SUGGEST_VETO_LIVE;
    else process.env.SUGGEST_VETO_LIVE = original;
  }
}

export async function withFakeTimers<T>(ms: number, start: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  try {
    const pending = start();
    await vi.advanceTimersByTimeAsync(ms);
    return await pending;
  } finally {
    vi.useRealTimers();
  }
}

export function slowSearch(foods: FoodHit[], slowCount: number): Pick<SuggestPorts, "eatsNames" | "searchFoods"> {
  const byName = new Map(foods.map((hit) => [hit.name, hit]));
  return {
    eatsNames: async () => [...foods.map((h) => h.name), ...Array.from({ length: slowCount }, (_, i) => `Slow ${i}`)],
    searchFoods: vi.fn(async (_u: string, q: string) => (byName.has(q) ? [byName.get(q)!] : new Promise<FoodHit[]>(() => {}))),
  };
}

export const composedItem = (index: number, name: string, over: Partial<ComposedItem> = {}): ComposedItem => ({
  name, foodRefId: refId(index), catalogFoodRevisionId: index, grams: 100,
  kcalPer100g: 240, proteinPer100g: 25, carbsPer100g: 25, fatPer100g: 4, macros: TARGET, verdict: "allowed", ...over,
});

export const mealCandidate = (items: ComposedItem[], meal: Partial<ComposedMeal> = {}): SuggestionCandidate => ({
  index: 0, fit: 1,
  meal: { wish: "mixed meal", slot: null, items, totals: TARGET, target: TARGET, flagged: [], fitsTarget: true, ...meal },
});

export function stubAdmin(
  adminFrom: ReturnType<typeof vi.fn>,
  tables: Record<string, { data: unknown; error: unknown }>,
) {
  adminFrom.mockImplementation((table: string) => {
    const res = tables[table] ?? { data: [], error: null };
    const query = {
      eq: vi.fn(), in: vi.fn(), order: vi.fn(), range: vi.fn(), maybeSingle: vi.fn(async () => res),
      then: (ok: (v: typeof res) => unknown, err: (r: unknown) => unknown) => Promise.resolve(res).then(ok, err),
    };
    for (const name of ["eq", "in", "order", "range"] as const) query[name].mockReturnValue(query);
    return { select: vi.fn(() => query) };
  });
}

export const stubFacetMap = (
  readFacets: ReturnType<typeof vi.fn>,
  facets: FoodFacetJudgments = { human_food: judgment(1) },
  errors = 0,
) => readFacets.mockImplementation(async (keys: FacetCacheKey[]) =>
  Object.assign(new Map(keys.map((key) => [facetCacheKey(key), facets])), { errors }));

export const jsonOf = <T = { cards?: unknown[]; message?: string; partial?: boolean }>(v: unknown): T =>
  JSON.parse(JSON.stringify(v)) as T;
