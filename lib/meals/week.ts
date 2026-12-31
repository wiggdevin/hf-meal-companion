/** Plans several days together from the plates `rankPlates` allows: fewer repeats and a shorter shopping list than one day at a time. Pure. */
import type { Food } from "@/lib/foods";
import { aisleOf } from "@/lib/foods/aisle";
import type { CuisineRanking } from "@/lib/meals/cuisine";
import { layDay, pickDay, planDay, quickFit, rankDay, type DayPlan, type DaySlot, type QuickRanking, type RankedSlot } from "@/lib/meals/day";
import { clockMinutes, type OccasionOverrides } from "@/lib/meals/occasion";
import { FIT_FIRST, isDry, type FocusRanking, type OpenRanking, type Plate } from "@/lib/meals/plate";
import type { TasteValues } from "@/lib/meals/preference";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { searchWeek, weekCost, type WeekCost, type WeekMeal, type WeekProblem } from "@/lib/meals/week-search";
import { familyKey, weekKey } from "@/lib/shopping/week/foods";
import type { Macros, SlotId } from "@/lib/types";

/** A meal the week may not change: eaten, or set by the person. It counts for repeats, and its foods for the shopping. */
export type FixedMeal = { slot: SlotId; clock?: string | null; main: string | null; foods: readonly string[] };
export type WeekDay = {
  date: string; slots: readonly DaySlot[]; fixed?: readonly FixedMeal[];
  /** What this one day is ranked by, where it is not the same for the whole week. */
  foods?: WeekPlanInput["foods"]; focus?: FocusRanking; quick?: QuickRanking;
};
export type WeekPlanInput = {
  /** In date order. Each slot carries its own target, from the target revision in force on that date. */
  days: readonly WeekDay[];
  foods: readonly Food[] | Readonly<Record<string, Food>>;
  overrides?: OccasionOverrides; evidence?: MealEvidence | null; taste?: TasteValues; open?: OpenRanking; cuisine?: CuisineRanking;
  /** Names of foods at home that need no buying. */
  atHome?: readonly string[];
  /** Most meals in these days with the same main food. */
  maxPerMain?: number;
};
/** `cost` is this week, `dayByDay` the week that planning each day alone gives. */
export type WeekPlan = { days: (DayPlan & { date: string })[]; cost: WeekCost; dayByDay: WeekCost };

export const MAX_PER_MAIN = 3;
// Mains take turns by date, so a good one can stand at a third of the best on the day it is last. The week goes no lower.
const MAIN_FLOOR = 0.35;
// A plate without its vegetable scores 0.6 of the same plate with it, so a shorter list does not cost the vegetable.
const SIDE_FLOOR = 0.8;
const POINTS = 1000;

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

const hasProduce = (p: Plate) => p.rows.some((r) => r.part === "veg" || r.part === "fruit");

/** Gives up the fat, or the vegetable or fruit, that the day planner's own plate has. Only a breakfast or a snack can trade one for the other. */
export const poorer = (plate: Plate, usual: Plate, target: Macros) =>
  (isDry(plate.macros, target) && !isDry(usual.macros, target)) || (hasProduce(usual) && !hasProduce(plate));

/** The plates the week may use for a meal: never a miss where the day planner fits, never poorer than its plate, and none far below the best.
 * Fits and misses each have their own best: a miss that scores high says nothing about which fits are good enough. */
function optionsFor(ranked: readonly Plate[], usual: Plate, target: Macros, open: boolean): { plate: Plate; score: number }[] {
  const scored = ranked.map((plate) => ({ plate, score: plate.score - (open && plate.fits ? FIT_FIRST : 0) }))
    .filter(({ plate }) => (plate.fits || !usual.fits) && !poorer(plate, usual, target));
  const ofMain = new Map<string, number>(), best = new Map<boolean, number>();
  const mainOf = ({ fits, anchorKey }: Plate) => JSON.stringify([fits, anchorKey]);
  for (const { plate, score } of scored) {
    ofMain.set(mainOf(plate), Math.max(score, ofMain.get(mainOf(plate)) ?? 0));
    best.set(plate.fits, Math.max(score, best.get(plate.fits) ?? 0));
  }
  return scored.filter(({ plate, score }) => {
    const main = ofMain.get(mainOf(plate))!;
    return plate === usual || (main >= best.get(plate.fits)! * MAIN_FLOOR && score >= main * SIDE_FLOOR);
  });
}

/** Reads the names at home as the grocery list does: plain "Milk" also stands for "Milk, whole". */
function homeCheck(names: readonly string[]) {
  const full = new Set(names.map(weekKey)), families = new Set(names.map(familyKey));
  return (name: string) => {
    const key = weekKey(name), family = familyKey(name);
    return full.has(key) || full.has(family) || (key === family && families.has(key));
  };
}

function numbering() {
  const ids = new Map<string, number>();
  return { of: (key: string) => { const id = ids.get(key) ?? ids.size; ids.set(key, id); return id; }, ids };
}

type BuiltDay = { date: string; ranked: RankedSlot[]; at: number[] };
export type BuiltWeek = { problem: WeekProblem; plates: Plate[][]; days: BuiltDay[] };
type BuildInput = Omit<WeekPlanInput, "days" | "evidence"> & { evidence?: MealEvidence };

/** Makes the week as numbers, one day at a time: ranking a day is work, and a screen can draw between two of them. */
export function weekBuilder(input: BuildInput): { add: (day: WeekDay) => void; done: () => BuiltWeek } {
  const mains = numbering(), foods = numbering(), same = numbering(), fresh: boolean[] = [], atHome: boolean[] = [];
  const isAtHome = homeCheck(input.atHome ?? []);
  const foodOf = (food: Pick<Food, "name"> & Partial<Food>) => {
    const id = foods.of(weekKey(food.name));
    if (id === fresh.length) { fresh.push(aisleOf(food) === "produce"); atHome.push(isAtHome(food.name)); }
    return id;
  };
  const mainOf = (name: string | null | undefined) => (name ? mains.of(familyKey(name)) : -1);
  const days: BuiltDay[] = [], plates: Plate[][] = [], meals: WeekMeal[] = [], apart: [number, number][] = [];
  let before = new Map<string, number>(), beforeDay = Number.NaN;

  const add = ({ date, slots, fixed = [], foods: own, focus, quick }: WeekDay) => {
    const ranked = rankDay(date, slots, own ?? input.foods, input.overrides, input.evidence, input.taste, input.open, focus, input.cuisine);
    const today = dayNumber(date), isQuick = quick && quickFit(quick);
    const at = pickDay(ranked, focus, quick).map((usual, i) => {
      if (!usual) return -1;
      // The day's own wishes come first: a quick day keeps quick plates, and no plate does less for the shopping focus.
      const allowed = ranked[i].plates.filter((p) => p === usual || ((!isQuick || isQuick(p)) && (p.coverage ?? 0) >= (usual.coverage ?? 0)));
      const index = meals.length, options = optionsFor(allowed, usual, ranked[i].slot.target, !!input.open), top = Math.max(...options.map((o) => o.score));
      plates.push(options.map((o) => o.plate));
      meals.push({ start: options.findIndex((o) => o.plate === usual), options: options.map(({ plate, score }) => ({
        main: mainOf(plate.anchor?.name), plate: same.of(plate.key), foods: [...new Set(plate.rows.map((r) => foodOf(r.food)))],
        fits: plate.fits, loss: Math.round((top - score) * POINTS) })) });
      return index;
    });
    const row = at.map((index, i) => ({ index, slot: ranked[i].slot.id, clock: ranked[i].slot.clock }));
    for (const { slot, clock, main, foods: names } of fixed) {
      row.push({ index: meals.length, slot, clock });
      plates.push([]);
      meals.push({ start: 0, options: [{ main: mainOf(main), plate: -1, foods: [...new Set(names.map((name) => foodOf({ name })))], fits: true, loss: 0 }] });
    }
    if (fixed.length) row.sort((a, b) => (clockMinutes(a.clock) ?? Infinity) - (clockMinutes(b.clock) ?? Infinity) || 0);
    const here = new Map<string, number>();
    row.forEach(({ index, slot }, i) => {
      if (index < 0) return;
      here.set(slot, index);
      for (const earlier of row.slice(0, i)) if (earlier.index >= 0) apart.push([earlier.index, index]);
      const yesterday = today - beforeDay === 1 ? before.get(slot) : undefined;
      if (yesterday !== undefined) apart.push([yesterday, index]);
    });
    days.push({ date, ranked, at });
    before = here; beforeDay = today;
  };
  const done = (): BuiltWeek => ({ plates, days, problem: {
    meals, apart, mains: mains.ids.size, maxPerMain: Math.max(1, Math.floor(input.maxPerMain ?? MAX_PER_MAIN)), fresh, atHome } });
  return { add, done };
}

/** The week as numbers, with the plate behind every option. A slot with no plate at all is not in it. */
export function weekProblem({ days, ...input }: BuildInput & Pick<WeekPlanInput, "days">): BuiltWeek {
  const week = weekBuilder(input);
  days.forEach(week.add);
  return week.done();
}

/** The plates behind the picked options, day by day. */
export const layWeek = ({ plates, days }: BuiltWeek, picks: readonly number[]): WeekPlan["days"] =>
  days.map(({ date, ranked, at }) => ({ date, ...layDay(ranked, at.map((i) => (i < 0 ? null : plates[i][picks[i]]))) }));

export function planWeek(input: WeekPlanInput): WeekPlan {
  const { evidence } = input;
  if (evidence === null) {
    const none: WeekCost = { repeats: 0, misses: 0, shopping: 0, unusedAtHome: 0, loss: 0 };
    return { days: input.days.map(({ date, slots }) => ({ date, ...planDay(date, slots, input.foods, input.overrides, null) })), cost: none, dayByDay: none };
  }
  const week = weekProblem({ ...input, evidence }), { problem } = week, picks = searchWeek(problem);
  return {
    days: layWeek(week, picks),
    cost: weekCost(problem, picks), dayByDay: weekCost(problem, problem.meals.map((m) => m.start)),
  };
}
