import type { Food } from "@/lib/foods";
import { planMealsForDay, type LayoutSlot } from "@/lib/foods/layout-plan";
import type { FoodPrefRefCache } from "@/lib/foods/prefs-client";
import { foodRulesKey, type VerifiedEligibleSet } from "@/lib/foods/rule-marks";
import { livePool, type OpenWorldInputs } from "@/lib/meals/open-world";
import { defaultStore } from "@/lib/store";
import type { Store } from "@/lib/types";
import { checkDay, closedEligible, openInputsFor } from "@/scripts/ranking/jados-core";
import { COHORTS, PANTRY, type Cohort } from "@/tests/fixtures/jados-ranking/cohorts";
import { inputsFor, openSnapshot, overTheWire, ownFood, type OpenOptions, type OwnFood } from "@/tests/helpers/open-snapshot";
import { datesFrom, FOUR_SLOTS, nameFamily, poolIdsOf } from "./_helpers";
export const CHICKEN = ownFood("11111111-1111-4111-8111-111111111111", "Chicken breast, grilled", "protein", [31, 0, 3.6]);
export const YOGURT = ownFood("22222222-2222-4222-8222-222222222222", "Greek yogurt, plain, nonfat", "protein", [10, 3.6, 0.4]);
export const TOFU = ownFood("33333333-3333-4333-8333-333333333333", "Tofu, firm", "protein", [17, 3, 9]);
export const BUTTER = ownFood("88888888-8888-4888-8888-888888888888", "Butter, salted", "fat", [0.9, 0.1, 81]);
export const RICE = ownFood("77777777-7777-4777-8777-777777777777", "White rice, cooked", "carb", [2.7, 28, 0.3]);
export const layoutDay = (date: string, open: OpenWorldInputs, foods: Record<string, Food> = {}, slots = FOUR_SLOTS) =>
  planMealsForDay(date, slots, livePool(open, foods), undefined, open.evidence, open);
export const wireOpen = (opts: OpenOptions = {}, favored: readonly OwnFood[] = []) =>
  inputsFor(overTheWire(openSnapshot(opts)), favored);
export const topUniverseId = (open: OpenWorldInputs, days: number): string => {
  const uses = new Map<string, number>();
  for (const d of datesFrom("2026-10-06", days)) {
    for (const id of poolIdsOf(open, layoutDay(d, open).meals)) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  return [...uses.entries()].filter(([id]) => id.startsWith("universe:")).sort((a, b) => b[1] - a[1])[0][0];
};
export const JADOS_MACROS = { kcal: 2000, protein: 140, carbs: 220, fat: 65 };
export const cohortById = (id: string): Cohort => COHORTS.find((row) => row.id === id)!;
export const verifiedSet = (ids: Iterable<string>, opts: { flags?: string[]; revoked?: boolean; open?: OpenWorldInputs } = {}) =>
  Object.assign(new Set(ids), { marks: new Map(), epoch: 0, revoked: opts.revoked ?? false,
    rulesKey: foodRulesKey({ dietPrefs: { flags: opts.flags ?? [] } } as never) },
  opts.open ? { open: opts.open, meals: opts.open.evidence } : {}) as VerifiedEligibleSet;
export function jadosAccount(cohortId: string, mealsPerDay = 4, pins = { trainingKcal: null, restKcal: null, proteinG: null } as
  { trainingKcal: number | null; restKcal: number | null; proteinG: number | null }) {
  const foods = closedEligible(cohortById(cohortId), PANTRY).eligible, store = defaultStore();
  store.foods = Object.fromEntries(foods.map((f) => [f.id, { ...f }]));
  store.settings = { ...store.settings, onboardedAt: "2026-11-30T12:00:00Z", trainingWeekdays: [], ruleReviewReady: true,
    mealsPerDay, dietPrefs: { flags: [] },
    activeTargetProfile: { revision: 1, training: JADOS_MACROS, rest: JADOS_MACROS, pins } } as Store["settings"];
  const ids = foods.map((f) => f.id);
  return { store, foods, ids, eligible: new Set(ids) };
}
export const pantryRefs = (foods: readonly Food[]): FoodPrefRefCache => Object.fromEntries(foods.map((f) => [f.id,
  { userRefId: `ref-${f.id}`, syncedAt: "2026-12-01T00:00:00.000Z", status: "eats" as const, note: null }]));
export function runJados(cohort: Cohort, world: "closed" | "open", days: readonly string[], slots: readonly LayoutSlot[]) {
  const t = { plates: 0, shortages: 0, slots: 0, breaches: [] as string[], meatWithDairy: 0, avoid: [] as string[] };
  const open = world === "open" ? openInputsFor(cohort) : undefined, fams = new Set(cohort.avoidNames.map(nameFamily));
  const foods = world === "closed" ? Object.fromEntries(closedEligible(cohort, PANTRY).eligible.map((f) => [f.id, f])) : {};
  for (const d of days) {
    const day = checkDay(cohort, d, slots, foods, open);
    t.plates += day.meals; t.shortages += day.shortages; t.slots += day.slots; t.meatWithDairy += day.meatWithDairy;
    t.breaches.push(...day.breaches.map((h) => `${d} ${h.rule}: ${h.name}`));
    t.avoid.push(...day.names.flat().filter((n) => fams.has(nameFamily(n))).map((n) => `${d} ${n}`));
  }
  return t;
}
