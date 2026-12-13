/**
 * JADOS Lane C: the shared, pure core of the restricted-cohort specs and the replay script.
 *
 * Read-only use of the app: it calls the same pure functions the phone and the server call
 * (the fail-closed suggestion verdict for a closed account's Eats set, the D4 universe admission
 * for an open account, `planMealsForDay` for the layout) and judges the output with the test's own
 * name oracle (tests/fixtures/jados-ranking/oracle.ts). No database, no network, no clock: every
 * date and timestamp is fixed, so two runs print the same thing.
 *
 * No `server-only` import may reach this file: it runs under plain `tsx`.
 */
import type { SuggestionEvidence } from "@/lib/coach/suggest-evidence-types";
import { suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import type { Food } from "@/lib/foods";
import { planMealsForDay, type LayoutSlot } from "@/lib/foods/layout-plan";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { admitUniverse, avoidFamilies } from "@/lib/foods/world/admission";
import { snapshotFoodsV3 } from "@/lib/foods/world/snapshot-foods";
import { livePool, openWorldInputs, type OpenWorldInputs } from "@/lib/meals/open-world";
import type { Part } from "@/lib/meals/parts";
import { isUntimed, occasionAt } from "@/lib/meals/occasion";
import { rankPlates, type Plate } from "@/lib/meals/plate";
import { PREFERENCE_VERSION } from "@/lib/meals/preference";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { SNAPSHOT_V3, type MealSnapshotV3, type PlateRuleKey } from "@/lib/meals/snapshot-v3";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { Cohort } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches, meatWithDairy } from "@/tests/fixtures/jados-ranking/oracle";

export const FIXED_COMPUTED_AT = "2026-12-01T12:00:00.000Z";
export const REPLAY_ACCOUNT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

export const ITEMS: readonly UniverseItem[] = UNIVERSE.map(deriveItem).filter((item): item is UniverseItem => item !== null);
const UNIVERSE_PARTS: Readonly<Record<string, readonly Part[]>> =
  Object.fromEntries(ITEMS.map((item) => [item.entry.id, item.parts]));

export function profileOf(cohort: Cohort): ConstraintProfile {
  return { ...EMPTY_PROFILE, avoid_allergens: [...cohort.allergens] };
}

/** `count` ISO dates from `start`, one a day. */
export function dates(start: string, count: number): string[] {
  const base = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

/** `count` meals over the day, 2,000 kcal and 140 g protein split evenly. */
export function slotsFor(count: number): LayoutSlot[] {
  const clocks: Record<number, string[]> = {
    3: ["08:00", "13:00", "19:00"],
    4: ["08:00", "12:30", "15:30", "19:00"],
    5: ["07:30", "10:30", "13:30", "16:30", "19:30"],
  };
  return clocks[count].map((clock, i) => ({ id: `meal-${i + 1}` as LayoutSlot["id"], clock,
    target: { kcal: round1(2000 / count), protein: round1(140 / count), carbs: round1(220 / count), fat: round1(65 / count) } }));
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * A closed account's verified Eats set, the way the server's `eligibleFoods` judges each food:
 * one `suggestionItemsVerdict` per food on name-only evidence (no allergen tags, no facets, no
 * label), on the Eats list. Only `allowed` joins.
 */
export function closedEligible(cohort: Cohort, pantry: readonly Food[]): { eligible: Food[]; verdicts: Record<string, string> } {
  const profile = profileOf(cohort);
  const verdicts: Record<string, string> = {};
  const eligible: Food[] = [];
  const avoided = new Set(cohort.avoidNames);
  for (const food of pantry) {
    const onAvoid = avoided.has(food.name);
    const evidence: SuggestionEvidence = { status: "ready", preferenceFlags: cohort.flags, byIdentity: {
      [`ref:ref-${food.id}`]: { allergenTags: null, foodName: food.name, policyCategories: null, facets: {},
        noCook: null, onEatsList: !onAvoid, onAvoidList: onAvoid, role: food.role } } };
    const verdict = suggestionItemsVerdict([{ foodRefId: `ref-${food.id}`, catalogFoodRevisionId: null,
      verdict: "allowed" }], evidence, profile, false);
    verdicts[food.id] = verdict.outcome;
    if (verdict.outcome === "allowed" && !onAvoid) eligible.push(food);
  }
  return { eligible, verdicts };
}

/** An open account's v3 snapshot, built the way the server builds it, with a fixed clock. */
export function openSnapshotFor(cohort: Cohort, options: { rulesVersion?: number; evidenceVersion?: number } = {}):
  MealSnapshotV3 {
  const families = avoidFamilies(cohort.avoidNames);
  const plateRules: PlateRuleKey[] = cohort.flags.includes("kosher") ? ["kosher_meat_dairy"] : [];
  const admitted = admitUniverse(ITEMS, { profile: profileOf(cohort), preferenceFlags: cohort.flags,
    avoidFamilies: families });
  const foods = snapshotFoodsV3({ own: [], admittedRefIds: [], admittedUniverseIds: admitted.admitted, plateRules,
    context: { profile: { m: 0, identities: [] }, identities: new Map(), dislikes: [], cuisines: [],
      prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" },
      universeParts: UNIVERSE_PARTS, graph: null } });
  return {
    schemaVersion: SNAPSHOT_V3, rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION,
    universeHash: UNIVERSE_HASH, prefVersion: PREFERENCE_VERSION, priorVersion: "neutral", graphVersion: "none",
    accountId: REPLAY_ACCOUNT, rulesVersion: options.rulesVersion ?? 7, evidenceVersion: options.evidenceVersion ?? 3,
    computedAt: FIXED_COMPUTED_AT, inputsHash: "jados-replay", world: "open", focusUntil: null, plateRules,
    admittedUniverseIds: admitted.admitted, admittedRefIds: [], foods,
    excluded: admitted.excluded.map((row) => ({ id: row.id, verdict: row.verdict, reason: row.reason })),
    eligible: { eligibleRefIds: [], eligibleFoodIds: [], eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1,
      preferenceFlags: cohort.flags },
  };
}

export function openInputsFor(cohort: Cohort): OpenWorldInputs {
  return openWorldInputs(openSnapshotFor(cohort), {}, {});
}

export type DayCheck = {
  meals: number;
  shortages: number;
  slots: number;
  names: string[][];
  breaches: { rule: string; name: string }[];
  meatWithDairy: number;
  avoidHits: string[];
};

/** One day's layout, judged by the oracle. */
export function checkDay(cohort: Cohort, date: string, slots: readonly LayoutSlot[], foods: Record<string, Food>,
  open?: OpenWorldInputs, avoidWord?: RegExp): DayCheck {
  const pool = open ? livePool(open, foods) : foods;
  const plan = planMealsForDay(date, slots, pool, undefined, open?.evidence, open);
  const names = plan.meals.map(({ meal }) => meal.components.map((part) => part.name));
  const all = names.flat();
  return {
    meals: plan.meals.length, shortages: plan.shortages.length, slots: slots.length, names,
    breaches: breaches(cohort.oracle, all),
    meatWithDairy: cohort.flags.includes("kosher") ? names.filter(meatWithDairy).length : 0,
    avoidHits: avoidWord ? all.filter((name) => avoidWord.test(name)) : [],
  };
}

/** The ranked top three plates for one slot, as stable replay rows. */
export type ReplayRow = { key: string; name: string; score: number; foods: string[];
  macros: { kcal: number; protein: number; carbs: number; fat: number } };

export type Weights = { scale: (plate: Plate) => number };
/** The current weights: the app's own score, untouched. A proposed set multiplies it. */
export const CURRENT: Weights = { scale: () => 1 };

export function topThree(date: string, slot: LayoutSlot, foods: Record<string, Food>, open: OpenWorldInputs | undefined,
  weights: Weights = CURRENT): ReplayRow[] {
  const pool = open ? livePool(open, foods) : foods;
  const occasion = occasionAt(slot.clock, { slot: slot.id });
  const ranking = rankPlates({ date, slot: slot.id, occasion, untimed: isUntimed(occasion, slot.clock), target: slot.target,
    foods: pool, ...(open ? { evidence: open.evidence, taste: open.taste, open: open.ranking, foodWorld: "open" as const } : {}) });
  return [...ranking.plates]
    .map((plate) => ({ plate, score: plate.score * weights.scale(plate) }))
    .sort((a, b) => b.score - a.score || (a.plate.key < b.plate.key ? -1 : a.plate.key > b.plate.key ? 1 : 0))
    .slice(0, 3)
    .map(({ plate, score }) => ({ key: plate.key, name: plate.name, score: round4(score),
      foods: plate.components.map((part) => part.name),
      macros: { kcal: round1(plate.macros.kcal), protein: round1(plate.macros.protein),
        carbs: round1(plate.macros.carbs), fat: round1(plate.macros.fat) } }));
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

