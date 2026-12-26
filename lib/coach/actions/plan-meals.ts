// plan_meals: a different meal on each of several dates, behind one Confirm and one Undo. `set_slot_meal` puts the same meal on them.
import { z } from "zod";
import { dayLabel, itemLine, leftOut, slotName, type LeftOut } from "@/lib/coach/actions/copy";
import { foodName, grams, groundedActionItemSchema, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedActionItem, type GroundedBase } from "@/lib/coach/actions/fields";
import { flagged, groundItems } from "@/lib/coach/actions/ground-kit";
import { DAYS_AHEAD, MAX_FOODS, placeOf, readMeals, type AskedMeal } from "@/lib/coach/actions/plan-lines";
import type { SlotUndoState } from "@/lib/coach/actions/slot-items";
import type { ActionSpec, GroundKit } from "@/lib/coach/actions/spec";
import type { FoodHit } from "@/lib/coach/executors";
import { MEAL_SLOT_IDS } from "@/lib/coach/types";
import { shiftCalendarDate } from "@/lib/dates/range";
import { catalogNutritionGaps } from "@/lib/plan/catalog-component";

/** Three meals a day for a week. */
const MAX_MEALS = 21, MAX_STRINGS = 8, AT_ONCE = 7;
type WeekMeal = Omit<AskedMeal, "items"> & { items: GroundedActionItem[] };
type Types = {
  /** `left` has the meals that could not be read. */
  kind: "plan_meals"; input: { kind: "plan_meals"; meals: AskedMeal[]; left?: LeftOut[] };
  action: GroundedBase & { kind: "plan_meals"; meals: WeekMeal[] };
  token: { kind: "plan_meals"; dates: SlotUndoState[] };
};

/** Meals of an answer that are each for one date are one plan when the dates differ, so they get one preview and one tap. */
export function joinMeals<A extends { kind: string }>(actions: readonly A[], today: string): A[] {
  const mealsOf = (action: A): AskedMeal[] | null => {
    const a = action as { kind: string; meals?: AskedMeal[]; from?: string; through?: string; weekdays?: number[] } & Partial<AskedMeal>;
    if (a.kind === "plan_meals") return a.meals ?? null;
    // A plan holds 30 days. One day by itself can be further away, so it stays by itself.
    const oneDay = a.kind === "set_slot_meal" && a.from !== undefined && a.from >= today && a.from <= shiftCalendarDate(today, DAYS_AHEAD) && (a.through ?? a.from) === a.from && !a.weekdays?.length;
    return oneDay && a.title && a.items && MEAL_SLOT_IDS.some((s) => s === a.slot) ? [{ date: a.from!, slot: a.slot!, title: a.title, items: a.items }] : null;
  };
  const parts = actions.filter(mealsOf), meals = parts.flatMap((p) => mealsOf(p) ?? []), left = parts.flatMap((p) => (p as { left?: LeftOut[] }).left ?? []);
  const twice = new Set(meals.map((m) => `${m.date} ${m.slot}`)).size < meals.length;
  if (parts.length < 2 || new Set(meals.map((m) => m.date)).size < 2 || twice || meals.length > MAX_MEALS) return [...actions];
  const plan = { kind: "plan_meals", meals, ...(left.length ? { left } : {}) } as unknown as A;
  return actions.flatMap((a) => (a === parts[0] ? [plan] : parts.includes(a) ? [] : [a]));
}

const LINES: ReadonlySet<string> = new Set(["add_slot_item", "remove_slot_item", "set_slot_item"]);
/** Meals of one answer for more days that `joinMeals` could not make one plan of: each is a part of a series, so each waits for its own tap. A change of one food counts as
 *  a day too, and is saved at once itself. A plan never changes a day that is over or a meal that they had (`eaten`: the slots of today), so here such a part is left out and named. */
export function markSeries<A extends { kind: string }>(actions: readonly A[], today: string, eaten: readonly string[] = []): { actions: A[]; said: string[] } {
  type Read = { date?: string; from?: string; dates?: string[]; meals?: { date: string }[]; slot: string };
  const datesOf = (action: A): string[] => {
    const a = action as unknown as Read;
    return a.meals?.map((m) => m.date) ?? (action.kind === "set_slot_meal" || LINES.has(action.kind) ? a.dates ?? [a.from ?? a.date].filter((d) => d !== undefined) : []);
  };
  const several = (list: readonly A[]) => new Set(list.flatMap(datesOf)).size > 1, left = new Map<A, LeftOut>();
  if (!several(actions)) return { actions: [...actions], said: [] };
  for (const a of actions) {
    const [date, ...more] = datesOf(a), { slot } = a as unknown as Read, why = date < today ? "that day is over" : date === today && eaten.includes(slot) ? "you had it already" : null;
    if (a.kind === "set_slot_meal" && !more.length && why) left.set(a, { place: placeOf({ date, slot }), why });
  }
  const open = actions.filter((a) => !left.has(a));
  return { actions: several(open) ? open.map((a) => (a.kind === "set_slot_meal" ? { ...a, series: true } : a)) : open, said: leftOut([...left.values()]) };
}

/** The same food on six days is looked up once. */
function remembering(kit: GroundKit): GroundKit {
  const held = new Map<string, Promise<FoodHit[]>>();
  const searchFoods: GroundKit["ports"]["searchFoods"] = (userId, query, limit) => {
    const key = `${limit}:${query.toLowerCase()}`, found = held.get(key) ?? kit.ports.searchFoods(userId, query, limit);
    held.set(key, found); return found;
  };
  return { ...kit, ports: { ...kit.ports, searchFoods } };
}
const complete = (i: GroundedActionItem) => !catalogNutritionGaps({ energy_kcal: i.kcalPer100g, protein: i.proteinPer100g, carbohydrate: i.carbsPer100g, fat_total: i.fatPer100g }).length;
async function groundMeal(meal: AskedMeal, kit: GroundKit): Promise<WeekMeal | LeftOut> {
  const found = await Promise.all(meal.items.map(async (item) => { const f = await groundItems(kit, [item]); return "items" in f && complete(f.items[0]) ? f.items[0] : null; }));
  const missing = meal.items.filter((_, i) => !found[i]).map((i) => i.name), items = found.filter((i) => i !== null);
  return missing.length ? { place: placeOf(meal), why: `I found no clear match with full nutrition facts for ${missing.join(", ")}` } : { ...meal, items };
}

const kcalOf = (meal: WeekMeal) => Math.round(meal.items.reduce((sum, i) => sum + (i.kcalPer100g ?? 0) * i.grams / 100, 0));
export const countMeals = (n: number) => (n === 1 ? "1 meal" : `${n} meals`);
/** A week loses only the meals with a food that `bad` picks, and says which. */
export function withoutMeals(action: Types["action"], bad: GroundedActionItem["verdict"], why: (names: string) => string): { action: Types["action"][]; said: string[] } {
  const names = (m: WeekMeal) => [...new Set(m.items.filter((i) => i.verdict === bad).map((i) => i.name))].join(", ");
  const meals = action.meals.filter((m) => !names(m)), out = action.meals.filter((m) => names(m)).map((m) => ({ place: placeOf(m), why: why(names(m)) }));
  return { action: meals.length ? [{ ...action, meals, flagged: flagged(meals.flatMap((m) => m.items)) }] : [], said: leftOut(out) };
}

const mealOf = <T extends z.ZodType>(item: T) => ({ slot: z.enum(MEAL_SLOT_IDS), title: z.string().min(1).max(40), items: z.array(item).min(1).max(MAX_FOODS) });
export const planMeals: ActionSpec<Types> = {
  kind: "plan_meals",
  input: z.object({ kind: z.literal("plan_meals"), meals: z.array(z.object({ date: localDate(), ...mealOf(z.object({ name: foodName, grams: grams.optional() })) })).max(MAX_MEALS), left: z.array(z.object({ place: z.string(), why: z.string() })).optional() })
    .refine((a) => a.meals.length + (a.left?.length ?? 0) > 0, "one meal or more"),
  wire: {
    named: [], stringsRest: { field: "meals", max: MAX_STRINGS }, fields: { meals: z.array(z.string().max(2000)).max(MAX_STRINGS) },
    stringsDoc: ` — "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180 g; white rice 200 g" for each meal, on a line of its own, and grams for every food`,
    // The date and the slot of the action itself are not read: the model has to write some there.
    candidate: ({ kind, meals }) => {
      const read = (Array.isArray(meals) ? meals : []).flatMap((m) => readMeals(String(m))), open = read.filter((r) => "items" in r);
      const left = [...read.filter((r) => "why" in r), ...open.slice(MAX_MEALS).map((m) => ({ place: placeOf(m), why: `I can plan ${MAX_MEALS} meals at once` }))];
      return { kind, meals: open.slice(0, MAX_MEALS), ...(left.length ? { left } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("plan_meals"), meals: z.array(z.object({ date: z.string().regex(LOCAL_DATE), ...mealOf(groundedActionItemSchema) })).min(1).max(MAX_MEALS) }),
  ground: async ({ meals, left = [] }, plain) => {
    const kit = remembering(plain), today = kit.ports.training?.today, last = today && shiftCalendarDate(today, DAYS_AHEAD);
    const refusal = (m: AskedMeal, i: number) => today && m.date < today ? "that day is over" : last && m.date > last ? `I can plan ${DAYS_AHEAD} days ahead`
      : meals.findIndex((x) => x.date === m.date && x.slot === m.slot) < i ? "it got two meals, so I kept the first one" : null;
    const open = meals.filter((m, i) => !refusal(m, i)), done: (WeekMeal | LeftOut)[] = [];
    for (let i = 0; i < open.length; i += AT_ONCE) done.push(...await Promise.all(open.slice(i, i + AT_ONCE).map((m) => groundMeal(m, kit))));
    const kept = done.filter((m) => "items" in m).sort((a, b) => `${a.date} ${a.slot}`.localeCompare(`${b.date} ${b.slot}`));
    const clarifications = leftOut([...left, ...meals.flatMap((m, i) => { const why = refusal(m, i); return why ? [{ place: placeOf(m), why }] : []; }), ...done.filter((m) => "why" in m)]);
    return { clarifications, ...(kept.length ? { action: (actionId) => ({ kind: "plan_meals", meals: kept, actionId, flagged: flagged(kept.flatMap((m) => m.items)) }) } : {}) };
  },
  history: (a) => ` ${a.meals.map((m) => `${m.date} ${m.slot} → ${m.title}: ${m.items.map(itemLine).join(", ")}`).join("; ")}`,
  card: {
    title: (a) => `Planned ${countMeals(a.meals.length)}`, pending: (a) => `Planning ${countMeals(a.meals.length)}`,
    lines: (a) => a.meals.map((m) => ({ name: `${dayLabel(m.date)}, ${slotName(m.slot)}: ${m.title}`, detail: `${kcalOf(m)} kcal · ${m.items.map(itemLine).join(", ")}`, grams: null })),
  },
};
