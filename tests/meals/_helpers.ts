import type { Food } from "@/lib/foods";
import type { LayoutSlot } from "@/lib/foods/layout-plan";
import type { OpenWorldInputs } from "@/lib/meals/open-world";
import type { Meal } from "@/lib/types";
export const datesFrom = (start: string, count: number): string[] => {
  const base = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
};
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
}
export const nameFamily = (name: string): string => name.split(",")[0].trim().toLowerCase();
export const makeSlots = (clocks: readonly string[], target: LayoutSlot["target"]): LayoutSlot[] =>
  clocks.map((clock, i) => ({ id: `meal-${i + 1}` as LayoutSlot["id"], clock, target }));
export const FOUR_SLOTS = makeSlots(["08:00", "12:30", "15:30", "19:00"], { kcal: 500, protein: 35, carbs: 52.5, fat: 16.7 });
export const SIX_SLOTS = makeSlots(["07:30", "10:00", "12:30", "15:30", "18:30", "21:00"],
  { kcal: 400, protein: 26.7, carbs: 42, fat: 13.3 });
export function poolIdsOf(open: OpenWorldInputs, meals: readonly { meal: Pick<Meal, "components"> }[]): string[] {
  const byName = new Map(Object.entries(open.foods).map(([id, f]) => [f.name, id]));
  return meals.flatMap(({ meal }) => meal.components.map((p) => byName.get(p.name) ?? `?${p.name}`));
}
export const makeFood = (id: string, name: string, role: Food["role"], perUnit: Food["perUnit"],
  extra: Partial<Food> = {}): Food => ({ id, name, role, unit: "g", perUnit, status: "eats", updatedAt: "2026-10-01", ...extra });
