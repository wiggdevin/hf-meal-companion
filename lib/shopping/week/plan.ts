"use client";
/** Plans the person's next days together, so their meals share foods. Nothing is saved here: the answer is a proposal. */
import type { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { plateLines, QUICK_PLATES } from "@/lib/foods/layout-plan";
import { cuisineRanking } from "@/lib/meals/cuisine";
import { layWeek, weekBuilder, type FixedMeal } from "@/lib/meals/week";
import { runWeekSearch, type WeekSearch } from "@/lib/meals/week-run";
import { weekCost } from "@/lib/meals/week-search";
import { dayPlanAsk, resolveDay } from "@/lib/resolve";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import type { FoodComponent, ResolvedDay, SlotId, Store } from "@/lib/types";

/** More days than a week make the wait long, and nobody knows what they will eat in ten days. */
export const PLAN_DAYS_MAX = 7;
const OFFLINE = "Connect to the internet to plan your week.";
export type ProposedMeal = { date: string; slot: SlotId; label: string; title: string; components: FoodComponent[]; was: string | null };
export type WeekProposal = {
  /** Every open meal of each day that changes. A day is saved whole: with one meal set, the app would plan the others of that day anew. */
  meals: ProposedMeal[];
  /** How many days the plan looked at. */
  days: number;
  /** The foods of all days the list is for, as they are now and with the proposal. */
  before: PlannedPart[]; after: PlannedPart[];
  /** Meals that repeat a main food too often or too close together. */
  repeats: { before: number; after: number };
  /** False when a meal, a target or a food rule is another one than the proposal was made for. */
  stands: () => Promise<boolean>;
};
export type ProposalInput = {
  /** The dates the list is for, in order. */
  dates: readonly string[];
  /** The store that a date is read from, with its accepted recipes. */
  storeOf: (date: string) => Store;
  eligible: StampedEligibleSet; atHome: readonly string[];
  /** False for a food that the food rules have not cleared: a meal with it cannot be saved, so it is not offered. */
  cleared: (name: string) => boolean;
  partsOf: (date: string, day: ResolvedDay) => PlannedPart[];
  /** Between two days: lets the screen draw, and throws when the account or the rules moved. */
  between: () => Promise<void>;
  stands: (asked: ReadonlyMap<string, string>) => Promise<boolean>;
  search?: WeekSearch;
};

/** The open meals of a day and their targets, to see later whether the day is still the same. */
export const askedOf = (store: Store, date: string, eligible: ReadonlySet<string>) => JSON.stringify(dayPlanAsk(store, date, eligible).slots);

/** True when the whole local day ends before the food rules may change: a saved meal stays, and is not planned again after that. */
export function endsBefore(date: string, boundary: number | null): boolean {
  if (boundary === null) return true;
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d + 1).getTime() <= boundary;
}

/** The main food of a set meal: its largest protein. A recipe has only its own name, so it has none. */
const mainOf = (lines: readonly FoodComponent[]) =>
  lines.filter((c) => c.role === "protein").reduce<FoodComponent | null>((top, c) => (top && top.macros.protein >= c.macros.protein ? top : c), null)?.name ?? null;

const sameLines = (a: readonly FoodComponent[], b: readonly FoodComponent[]) =>
  a.length === b.length && a.every((x, i) => x.name === b[i].name && x.qty === b[i].qty && x.unit === b[i].unit);

/** The day as it is once these meals are saved. */
function withMeals(store: Store, date: string, meals: readonly ProposedMeal[]): Store {
  const day = store.days[date] ?? { date }, itemOverrides = { ...day.itemOverrides };
  for (const { slot, title, components } of meals) {
    const { followPlan: _f, cleared: _c, removed: _r, ...prior } = itemOverrides[slot] ?? { baseMealId: null };
    void _f; void _c; void _r;
    itemOverrides[slot] = { ...prior, title, components };
  }
  return { ...store, days: { ...store.days, [date]: { ...day, itemOverrides } } };
}

/** Null when these days have no open meal that could be another one. */
export async function proposeWeek({ dates, storeOf, eligible, atHome, cleared, partsOf, between, stands, search = runWeekSearch }: ProposalInput): Promise<WeekProposal | null> {
  // A date that is not known is not the same as no date: a meal could be saved for a day that new rules cover.
  if (eligible.boundary === undefined) throw new Error(OFFLINE);
  const planned = dates.slice(0, PLAN_DAYS_MAX).filter((date) => endsBefore(date, eligible.boundary!));
  const asks = new Map(planned.map((date) => [date, dayPlanAsk(storeOf(date), date, eligible)] as const));
  const first = [...asks.values()].find((ask) => ask.slots.length);
  if (!first) return null;
  // Without what the app knows about foods together, the day planner suggests nothing either.
  if (first.evidence === null) throw new Error(OFFLINE);
  const pool = (foods: typeof first.eligibleFoods) => Object.values(foods).filter((f) => cleared(f.name));
  const week = weekBuilder({ foods: pool(first.eligibleFoods), evidence: first.evidence, taste: first.open?.taste, open: first.open?.ranking,
    cuisine: cuisineRanking(first.cuisines), atHome });
  const now = new Map<string, ResolvedDay>(), parts = new Map<string, PlannedPart[]>();
  for (const date of dates) {
    await between();
    const day = resolveDay(storeOf(date), date, 0, eligible), own = partsOf(date, day);
    now.set(date, day); parts.set(date, own);
    const ask = asks.get(date);
    if (!ask) continue;
    const open = new Set(ask.slots.map((s) => s.id));
    // An eaten meal needs no shopping, but its main food was on the plate.
    const fixed = day.slots.filter((s) => s.meal && !open.has(s.slot)).map((s): FixedMeal => ({ slot: s.slot, clock: s.time, main: mainOf(s.components),
      foods: own.filter((p) => p.mealKey === `${date}:${s.slot}` && !p.dropped).map((p) => p.name) }));
    week.add({ date, slots: ask.slots, fixed, foods: pool(ask.eligibleFoods), focus: ask.focus, quick: ask.quick ? QUICK_PLATES : undefined });
  }
  const built = week.done(), start = built.problem.meals.map((m) => m.start);
  if (!built.problem.meals.some((m) => m.options.length > 1)) return null;
  const picks = await search(built.problem);
  await between();
  const meals: ProposedMeal[] = [];
  for (const { date, plates } of layWeek(built, picks)) {
    const day = now.get(date)!.slots, rows = plates.map(({ slot, plate }): ProposedMeal => {
      const at = day.find((s) => s.slot === slot)!;
      return { date, slot, label: at.label, title: plate.name, components: plateLines(plate), was: at.meal?.name ?? null };
    });
    if (rows.some((r) => !sameLines(r.components, day.find((s) => s.slot === r.slot)!.components))) meals.push(...rows);
  }
  const changed = new Set(meals.map((m) => m.date)), after: PlannedPart[] = [];
  for (const date of dates) {
    if (changed.has(date)) await between();
    after.push(...(changed.has(date)
      ? partsOf(date, resolveDay(withMeals(storeOf(date), date, meals.filter((m) => m.date === date)), date, 0, eligible)) : parts.get(date)!));
  }
  const asked = new Map([...changed].map((date) => [date, JSON.stringify(asks.get(date)!.slots)]));
  return { meals, days: planned.length, before: dates.flatMap((date) => parts.get(date)!), after,
    repeats: { before: weekCost(built.problem, start).repeats, after: weekCost(built.problem, picks).repeats }, stands: () => stands(asked) };
}
