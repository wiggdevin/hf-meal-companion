/** Benchmarks `planWeek` against seven `planDay` runs on made-up weeks. `--turn <n>` pairs rules, targets, meal counts and dates another way.
 * `--problems <file>` writes the weeks as numbers, for another solver. */
import { writeFileSync } from "node:fs";
import type { Food } from "@/lib/foods";
import { pickDay, rankDay, type DaySlot } from "@/lib/meals/day";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { livePool } from "@/lib/meals/open-world";
import { planWeek, weekProblem, type WeekPlanInput } from "@/lib/meals/week";
import { searchWeek, weekCost, weekTotal, weekWeights, type WeekCost, type WeekProblem } from "@/lib/meals/week-search";
import { closedEligible, dates, openInputsFor } from "@/scripts/ranking/jados-core";
import { COHORTS, PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";

const CLOCKS: Record<number, string[]> = {
  3: ["08:00", "13:00", "19:00"], 4: ["08:00", "12:30", "15:30", "19:00"], 5: ["07:30", "10:30", "13:30", "16:30", "19:30"],
  6: ["07:30", "10:00", "12:30", "15:30", "18:30", "21:00"],
};
const TARGETS = [
  { kcal: 1600, protein: 110, carbs: 170, fat: 53 }, { kcal: 2000, protein: 140, carbs: 220, fat: 65 },
  { kcal: 2400, protein: 170, carbs: 260, fat: 75 }, { kcal: 2900, protein: 190, carbs: 340, fat: 86 },
];
const HOME = ["Rice", "Eggs", "Olive oil", "Oats, rolled", "Black beans", "Almonds", "Chicken breast", "Broccoli"];
const SMALL = new Set(["rice", "potato", "broccoli", "banana", "oats", "olive-oil", "lentils", "tofu", "chicken", "eggs", "yogurt", "almonds", "salmon"]);
type Case = { name: string; input: Omit<WeekPlanInput, "evidence"> & { evidence?: MealEvidence } };
type Row = { name: string; toBuy: [number, number]; day: WeekCost; week: WeekCost; total: [number, number]; ms: [number, number] };

/** 36 weeks: 12 rule cohorts with each pool size; meal counts, targets, dates and a stocked kitchen take turns.
 * Halal and kosher are left out: with no certified food in the made-up pools their weeks are empty. */
function weekCases(turn = 0): Case[] {
  return COHORTS.filter((c) => !/halal|kosher/.test(c.id)).flatMap((cohort, c) => ["small", "medium", "large"].map((pool, p): Case => {
    const n = c * 3 + p + turn, count = 3 + (c + p + turn) % 4, target = TARGETS[(c + 2 * p + turn * 3) % TARGETS.length], home = n % 2 === 1;
    const days = dates(`2026-1${n % 3}-0${1 + (n % 7)}`, 7).map((date, d) => ({ date, slots: CLOCKS[count].map((clock, i): DaySlot => {
      // Three days a week eat a tenth more, as a training day does; the protein stays.
      const more = d % 2 === 1 ? 1.1 : 1;
      return { id: `meal-${i + 1}` as DaySlot["id"], clock, target: { kcal: target.kcal * more / count, protein: target.protein / count,
        carbs: target.carbs * more * 1.02 / count, fat: target.fat * more / count } };
    }) }));
    const rest = { days, ...(home ? { atHome: HOME } : {}) };
    const name = `${cohort.id}/${pool}/${count} meals/${target.kcal}${home ? "/home" : ""}`;
    if (pool === "large") {
      const open = openInputsFor(cohort);
      return { name, input: { ...rest, foods: livePool(open, {}), evidence: open.evidence, taste: open.taste, open: open.ranking } };
    }
    const foods: Food[] = closedEligible(cohort, PANTRY).eligible.filter((f) => pool === "medium" || SMALL.has(f.id));
    return { name, input: { ...rest, foods } };
  }));
}

function timed<T>(work: () => T): [T, number] { const from = performance.now(), out = work(); return [out, performance.now() - from]; }
const at = (values: readonly number[], share: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))];
const show = (c: WeekCost) => [c.repeats, c.misses, c.shopping, c.unusedAtHome, c.loss].join("/");

const foodsToBuy = ({ meals, atHome }: WeekProblem, picks: readonly number[]) =>
  new Set(picks.flatMap((p, i) => meals[i].options[p].foods.filter((f) => !atHome[f]))).size;

function measure({ name, input }: Case): Row & { problem: unknown; weights: unknown } {
  // Once unmeasured: in the app the pairing and family caches are warm.
  planWeek(input);
  const { problem } = weekProblem(input), weights = weekWeights(problem);
  const [, dayMs] = timed(() => input.days.map((d) =>
    pickDay(rankDay(d.date, d.slots, input.foods, undefined, input.evidence, input.taste, input.open))));
  const [picks, searchMs] = timed(() => searchWeek(problem));
  const start = problem.meals.map((m) => m.start), day = weekCost(problem, start), week = weekCost(problem, picks);
  console.log(`${name.padEnd(56)} options ${String(problem.meals.reduce((s, m) => s + m.options.length, 0)).padStart(6)}  day ${show(day).padEnd(18)} week ${show(week).padEnd(18)} ${dayMs.toFixed(0)}+${searchMs.toFixed(0)} ms`);
  return { name, day, week, toBuy: [foodsToBuy(problem, start), foodsToBuy(problem, picks)], total: [weekTotal(day, weights), weekTotal(week, weights)], ms: [dayMs, searchMs], problem, weights };
}

const flag = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const rows = weekCases(Number(flag("--turn") ?? 0)).map(measure);
console.log("repeats/misses/shopping/unused at home/score points lost");
for (const k of ["repeats", "misses", "shopping", "unusedAtHome", "loss"] as const) {
  console.log(`${k.padEnd(14)} days ${rows.reduce((s, r) => s + r.day[k], 0)}  week ${rows.reduce((s, r) => s + r.week[k], 0)}`);
}
console.log(`different foods to buy: days ${rows.reduce((s, r) => s + r.toBuy[0], 0)}  week ${rows.reduce((s, r) => s + r.toBuy[1], 0)}`);
console.log(`better ${rows.filter((r) => r.total[1] < r.total[0]).length}, worse ${rows.filter((r) => r.total[1] > r.total[0]).length} of ${rows.length}`);
["seven days", "week search"].forEach((label, i) =>
  console.log(`${label}: median ${at(rows.map((r) => r.ms[i]), 0.5).toFixed(0)} ms, worst ${at(rows.map((r) => r.ms[i]), 1).toFixed(0)} ms`));
const file = flag("--problems");
if (file) writeFileSync(file, JSON.stringify(rows));
