/** W107: pure `planDay` benchmark workload (Node or bundled Chromium). */
import type { Food } from "@/lib/foods";
import { FOOD_DB } from "@/lib/food-db";
import { inferFoodRole } from "@/lib/foods/role";
import { planDay, type DaySlot } from "@/lib/meals/day";
import { livePool } from "@/lib/meals/open-world";
import { sizePlateStats } from "@/lib/meals/size";
import { device, inputsFor, openSnapshot, overTheWire, type OwnFood } from "@/tests/helpers/open-snapshot";

const slotsOf = (clocks: string[], kcal: number, protein: number, carbs: number, fat: number): DaySlot[] =>
  clocks.map((clock, i) => ({ id: `meal-${i + 1}` as DaySlot["id"], clock, target: { kcal, protein, carbs, fat } }));
export const SLOT_SETS = {
  4: slotsOf(["08:00", "12:30", "15:30", "19:00"], 500, 35, 52.5, 16.7),
  6: slotsOf(["07:30", "10:00", "12:30", "15:30", "18:30", "21:00"], 400, 26.7, 42, 13.3), } as const;
export type SlotCount = keyof typeof SLOT_SETS;
export type CaseResult = { favored: number; slots: SlotCount; pool: number; prepareMs: number;
  bodyBytes: number; times: number[]; maxSizePlate: number; shortDays: number };
export type BenchOptions = { favored: number[]; slots: SlotCount[]; dates: number; warmup?: number };
const FAVORABLE = new Set(["protein", "dairy", "fat", "carb", "meal", "vegetable", "fruit"]);
const START = Date.parse("2026-10-06T00:00:00Z");
export function favoredFoods(count: number): OwnFood[] {
  const src = FOOD_DB.filter((f) => FAVORABLE.has(f.category));
  if (count > src.length) throw new Error(`at most ${src.length} Favored foods`);
  return src.slice(0, count).map((db, i) => {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, p = db.per100g;
    const food: Food = { id, name: db.name, role: inferFoodRole(db.name, p), unit: "g",
      perUnit: { protein: p.protein / 100, carbs: p.carbs / 100, fat: p.fat / 100 },
      kcalPerUnit: p.kcal / 100, status: "eats", updatedAt: "2026-10-01" };
    return { food, userRefId: `ref-${id}` }; }); }
export function runCase(favored: number, slots: SlotCount, dates: number, warmup = 5): CaseResult {
  const own = favoredFoods(favored), snap = openSnapshot({ favored: own });
  if (snap.admittedRefIds.length !== favored) throw new Error(`${snap.admittedRefIds.length} of ${favored} Favored foods admitted`);
  const body = JSON.stringify(snap), t0 = performance.now();
  const open = inputsFor(overTheWire(JSON.parse(body)), own), pool = livePool(open, device(own).foods);
  const prepareMs = performance.now() - t0, day = SLOT_SETS[slots];
  const dateOf = (i: number) => new Date(START + i * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < warmup; i += 1) planDay(dateOf(1000 + i), day, pool, undefined, open.evidence, open.taste, open.ranking);
  const times: number[] = []; let maxSizePlate = 0, shortDays = 0;
  for (let i = 0; i < dates; i += 1) {
    sizePlateStats.calls = 0; const s = performance.now();
    const plan = planDay(dateOf(i), day, pool, undefined, open.evidence, open.taste, open.ranking);
    times.push(performance.now() - s); maxSizePlate = Math.max(maxSizePlate, sizePlateStats.calls);
    if (plan.shortages.length) shortDays += 1; }
  return { favored, slots, pool: Object.keys(pool).length, prepareMs,
    bodyBytes: new TextEncoder().encode(body).length, times, maxSizePlate, shortDays }; }
export const runBench = (opts: BenchOptions): CaseResult[] =>
  opts.favored.flatMap((f) => opts.slots.map((s) => runCase(f, s, opts.dates, opts.warmup)));
