/** Pure JADOS Lane C core for restricted-cohort specs and deterministic replay (no server-only). */
import type { SuggestionEvidence } from "@/lib/coach/suggest-evidence-types";
import { suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import type { Food } from "@/lib/foods";
import { planMealsForDay, type LayoutSlot } from "@/lib/foods/layout-plan";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { admitUniverse, avoidFamilies } from "@/lib/foods/world/admission";
import { snapshotFoodsV3 } from "@/lib/foods/world/snapshot-foods";
import { isUntimed, occasionAt } from "@/lib/meals/occasion";
import { livePool, openWorldInputs, type OpenWorldInputs } from "@/lib/meals/open-world";
import type { Part } from "@/lib/meals/parts";
import { rankPlates, type Plate } from "@/lib/meals/plate";
import { PREFERENCE_VERSION } from "@/lib/meals/preference";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { SNAPSHOT_V3, type MealSnapshotV3, type PlateRuleKey } from "@/lib/meals/snapshot-v3";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { Cohort } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches, meatWithDairy } from "@/tests/fixtures/jados-ranking/oracle";

export const FIXED_COMPUTED_AT = "2026-12-01T12:00:00.000Z";
export const REPLAY_ACCOUNT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const ITEMS: readonly UniverseItem[] = UNIVERSE.map(deriveItem).filter((i): i is UniverseItem => i !== null);
const UNIVERSE_PARTS: Readonly<Record<string, readonly Part[]>> = Object.fromEntries(ITEMS.map((i) => [i.entry.id, i.parts]));
const round = (v: number, p = 10) => Math.round(v * p) / p;
export const profileOf = (cohort: Cohort): ConstraintProfile => ({ ...EMPTY_PROFILE, avoid_allergens: [...cohort.allergens] });
export const dates = (start: string, count: number): string[] =>
  Array.from({ length: count }, (_, i) => new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
export const slotsFor = (count: number): LayoutSlot[] => ({
  3: ["08:00", "13:00", "19:00"], 4: ["08:00", "12:30", "15:30", "19:00"], 5: ["07:30", "10:30", "13:30", "16:30", "19:30"],
} as Record<number, string[]>)[count].map((clock, i) => ({ id: `meal-${i + 1}` as LayoutSlot["id"], clock,
  target: { kcal: round(2000 / count), protein: round(140 / count), carbs: round(220 / count), fat: round(65 / count) } }));

export function closedEligible(cohort: Cohort, pantry: readonly Food[]): { eligible: Food[]; verdicts: Record<string, string> } {
  const profile = profileOf(cohort), verdicts: Record<string, string> = {}, eligible: Food[] = [];
  const avoided = new Set(cohort.avoidNames);
  for (const food of pantry) {
    const onAvoid = avoided.has(food.name);
    const ev: SuggestionEvidence = { status: "ready", preferenceFlags: cohort.flags, byIdentity: {
      [`ref:ref-${food.id}`]: { allergenTags: null, foodName: food.name, policyCategories: null, facets: {},
        noCook: null, onEatsList: !onAvoid, onAvoidList: onAvoid, role: food.role } } };
    const { outcome } = suggestionItemsVerdict([{ foodRefId: `ref-${food.id}`, catalogFoodRevisionId: null, verdict: "allowed" }],
      ev, profile, false);
    verdicts[food.id] = outcome;
    if (outcome === "allowed" && !onAvoid) eligible.push(food);
  }
  return { eligible, verdicts };
}
export function openSnapshotFor(cohort: Cohort, opts: { rulesVersion?: number; evidenceVersion?: number } = {}): MealSnapshotV3 {
  const plateRules: PlateRuleKey[] = cohort.flags.includes("kosher") ? ["kosher_meat_dairy"] : [];
  const admitted = admitUniverse(ITEMS, { profile: profileOf(cohort), preferenceFlags: cohort.flags,
    avoidFamilies: avoidFamilies(cohort.avoidNames) });
  const foods = snapshotFoodsV3({ own: [], admittedRefIds: [], admittedUniverseIds: admitted.admitted, plateRules,
    context: { profile: { m: 0, identities: [] }, identities: new Map(), dislikes: [], cuisines: [],
      prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" },
      universeParts: UNIVERSE_PARTS, graph: null } });
  return {
    schemaVersion: SNAPSHOT_V3, rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION,
    universeHash: UNIVERSE_HASH, prefVersion: PREFERENCE_VERSION, priorVersion: "neutral", graphVersion: "none",
    accountId: REPLAY_ACCOUNT, rulesVersion: opts.rulesVersion ?? 7, evidenceVersion: opts.evidenceVersion ?? 3,
    computedAt: FIXED_COMPUTED_AT, inputsHash: "jados-replay", world: "open", focusUntil: null, plateRules,
    admittedUniverseIds: admitted.admitted, admittedRefIds: [], foods,
    excluded: admitted.excluded.map((r) => ({ id: r.id, verdict: r.verdict, reason: r.reason })),
    eligible: { eligibleRefIds: [], eligibleFoodIds: [], eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1,
      preferenceFlags: cohort.flags },
  };
}
export const openInputsFor = (cohort: Cohort): OpenWorldInputs => openWorldInputs(openSnapshotFor(cohort), {}, {});
export type DayCheck = {
  meals: number; shortages: number; slots: number; names: string[][];
  breaches: { rule: string; name: string }[]; meatWithDairy: number; avoidHits: string[];
};
export function checkDay(cohort: Cohort, date: string, slots: readonly LayoutSlot[], foods: Record<string, Food>,
  open?: OpenWorldInputs, avoidWord?: RegExp): DayCheck {
  const plan = planMealsForDay(date, slots, open ? livePool(open, foods) : foods, undefined, open?.evidence, open);
  const names = plan.meals.map(({ meal }) => meal.components.map((p) => p.name)), all = names.flat();
  return { meals: plan.meals.length, shortages: plan.shortages.length, slots: slots.length, names,
    breaches: breaches(cohort.oracle, all), meatWithDairy: cohort.flags.includes("kosher") ? names.filter(meatWithDairy).length : 0,
    avoidHits: avoidWord ? all.filter((name) => avoidWord.test(name)) : [] };
}
export type ReplayRow = {
  key: string; name: string; score: number; foods: string[];
  macros: { kcal: number; protein: number; carbs: number; fat: number };
};
export type Weights = { scale: (plate: Plate) => number };
export const CURRENT: Weights = { scale: () => 1 };
export function topThree(date: string, slot: LayoutSlot, foods: Record<string, Food>, open: OpenWorldInputs | undefined,
  weights: Weights = CURRENT): ReplayRow[] {
  const occasion = occasionAt(slot.clock, { slot: slot.id });
  const ranking = rankPlates({ date, slot: slot.id, occasion, untimed: isUntimed(occasion, slot.clock), target: slot.target,
    foods: open ? livePool(open, foods) : foods,
    ...(open ? { evidence: open.evidence, taste: open.taste, open: open.ranking, foodWorld: "open" as const } : {}) });
  return [...ranking.plates].map((plate) => ({ plate, score: plate.score * weights.scale(plate) }))
    .sort((a, b) => b.score - a.score || (a.plate.key < b.plate.key ? -1 : a.plate.key > b.plate.key ? 1 : 0)).slice(0, 3)
    .map(({ plate, score }) => ({ key: plate.key, name: plate.name, score: round(score, 10_000),
      foods: plate.components.map((p) => p.name),
      macros: { kcal: round(plate.macros.kcal), protein: round(plate.macros.protein),
        carbs: round(plate.macros.carbs), fat: round(plate.macros.fat) } }));
}
