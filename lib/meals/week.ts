/** Plans several days together from the plates `rankPlates` allows: fewer repeats and a shorter shopping list than one day at a time. Pure. */
import type { Food } from "@/lib/foods";
import { aisleOf } from "@/lib/foods/aisle";
import type { CuisineRanking } from "@/lib/meals/cuisine";
import { layDay, pickDay, planDay, rankDay, type DayPlan, type DaySlot, type RankedSlot } from "@/lib/meals/day";
import type { OccasionOverrides } from "@/lib/meals/occasion";
import { FIT_FIRST, type OpenRanking, type Plate } from "@/lib/meals/plate";
import type { TasteValues } from "@/lib/meals/preference";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { searchWeek, weekCost, type WeekCost, type WeekMeal, type WeekProblem } from "@/lib/meals/week-search";
import { familyKey, weekKey } from "@/lib/shopping/week/foods";

export type WeekDay = { date: string; slots: readonly DaySlot[] };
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
// The day planner counts a repeated main at half its score, so it takes another main down to half the best one. The week goes no lower.
const MAIN_FLOOR = 0.5;
// A plate without its vegetable scores 0.6 of the same plate with it, so a shorter list does not cost the vegetable.
const SIDE_FLOOR = 0.8;
const POINTS = 1000;

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** The plates the week may use for a meal: never a miss where the day planner fits, and none far below the best. */
function optionsFor(ranked: readonly Plate[], usual: Plate, open: boolean): { plate: Plate; score: number }[] {
  const scored = ranked.map((plate) => ({ plate, score: plate.score - (open && plate.fits ? FIT_FIRST : 0) }))
    .filter(({ plate }) => plate.fits || !usual.fits);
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

/** The week as numbers, with the plate behind every option. A slot with no plate at all is not in it. */
export function weekProblem(input: Omit<WeekPlanInput, "evidence"> & { evidence?: MealEvidence }) {
  const mains = numbering(), foods = numbering(), fresh: boolean[] = [], atHome: boolean[] = [];
  const isAtHome = homeCheck(input.atHome ?? []);
  const foodOf = (food: Food) => {
    const id = foods.of(weekKey(food.name));
    if (id === fresh.length) { fresh.push(aisleOf(food) === "produce"); atHome.push(isAtHome(food.name)); }
    return id;
  };
  const days: { date: string; ranked: RankedSlot[]; at: number[] }[] = [];
  const plates: Plate[][] = [], meals: WeekMeal[] = [], apart: [number, number][] = [];
  let before = new Map<string, number>(), beforeDay = Number.NaN;
  for (const { date, slots } of input.days) {
    const ranked = rankDay(date, slots, input.foods, input.overrides, input.evidence, input.taste, input.open, undefined, input.cuisine);
    const today = dayNumber(date), here = new Map<string, number>();
    const at = pickDay(ranked).map((usual, i) => {
      if (!usual) return -1;
      const index = meals.length, options = optionsFor(ranked[i].plates, usual, !!input.open), top = Math.max(...options.map((o) => o.score));
      plates.push(options.map((o) => o.plate));
      meals.push({ start: options.findIndex((o) => o.plate === usual), options: options.map(({ plate, score }) => ({
        main: plate.anchor ? mains.of(familyKey(plate.anchor.name)) : -1, foods: [...new Set(plate.rows.map((r) => foodOf(r.food)))],
        fits: plate.fits, loss: Math.round((top - score) * POINTS) })) });
      here.set(ranked[i].slot.id, index);
      return index;
    });
    at.forEach((index, i) => {
      if (index < 0) return;
      if (i > 0 && at[i - 1] >= 0) apart.push([at[i - 1], index]);
      const yesterday = today - beforeDay === 1 ? before.get(ranked[i].slot.id) : undefined;
      if (yesterday !== undefined) apart.push([yesterday, index]);
    });
    days.push({ date, ranked, at });
    before = here; beforeDay = today;
  }
  const problem: WeekProblem = { meals, apart, mains: mains.ids.size, maxPerMain: Math.max(1, Math.floor(input.maxPerMain ?? MAX_PER_MAIN)), fresh, atHome };
  return { problem, plates, days };
}

export function planWeek(input: WeekPlanInput): WeekPlan {
  const { evidence } = input;
  if (evidence === null) {
    const none: WeekCost = { repeats: 0, misses: 0, shopping: 0, unusedAtHome: 0, loss: 0 };
    return { days: input.days.map(({ date, slots }) => ({ date, ...planDay(date, slots, input.foods, input.overrides, null) })), cost: none, dayByDay: none };
  }
  const { problem, plates, days } = weekProblem({ ...input, evidence });
  const picks = searchWeek(problem);
  return {
    days: days.map(({ date, ranked, at }) => ({ date, ...layDay(ranked, at.map((i) => (i < 0 ? null : plates[i][picks[i]]))) })),
    cost: weekCost(problem, picks), dayByDay: weekCost(problem, problem.meals.map((m) => m.start)),
  };
}
