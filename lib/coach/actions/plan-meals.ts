// plan_meals: a different meal on each of several dates, behind one Confirm and one Undo. `set_slot_meal` puts the same meal on them.
import { z } from "zod";
import { dayLabel, itemLine, leftOut, slotName, type LeftOut } from "@/lib/coach/actions/copy";
import { foodName, grams, groundedActionItemSchema, groundedBaseSchema, LOCAL_DATE, localDate, MAX_ITEM_GRAMS, type GroundedActionItem, type GroundedBase } from "@/lib/coach/actions/fields";
import { flagged, groundItems } from "@/lib/coach/actions/ground-kit";
import type { SlotUndoState } from "@/lib/coach/actions/slot-items";
import type { ActionSpec, GroundKit } from "@/lib/coach/actions/spec";
import type { FoodHit } from "@/lib/coach/executors";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { MEAL_SLOT_IDS, type MealSlotId } from "@/lib/coach/types";
import { shiftCalendarDate } from "@/lib/dates/range";
import { catalogNutritionGaps } from "@/lib/plan/catalog-component";

/** Three meals a day for a week. */
const MAX_MEALS = 21, MAX_STRINGS = 8, MAX_FOODS = 8, DAYS_AHEAD = 30, AT_ONCE = 7;
type Meal<Item> = { date: string; slot: MealSlotId; title: string; items: Item[] };
type AskedMeal = Meal<{ name: string; grams?: number }>;
type WeekMeal = Meal<GroundedActionItem>;
type Types = {
  /** `left` has the meals that could not be read. */
  kind: "plan_meals"; input: { kind: "plan_meals"; meals: AskedMeal[]; left?: LeftOut[] };
  action: GroundedBase & { kind: "plan_meals"; meals: WeekMeal[] };
  token: { kind: "plan_meals"; dates: SlotUndoState[] };
};

const UNREAD = "I could not read its foods in grams", WHICH = "I could not read which day and which meal it is for";
const DATE = /\d{4}-\d\d-\d\d/, SLOT = /\bmeal[\s-]?([1-6])\b/i;
/** What stands beside the date and the meal, and is no title. */
const LABEL = /^\W*(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|breakfast|lunch|dinner)?\W*$/i;
/** A comma can stand in a name ("Rice, white, cooked"), so one ends a food only after its amount, or before the next one. */
const NEXT_FOOD = /;|(?<=\d\s*(?:g|grams?)?)(?:\s*,|\s+(?:[/+&]|and)\s)|(?:,|\s(?:[/+&]|and)\s)(?=\s*\d+(?:\.\d+)?\s*(?:g|grams?)\s)/i;
const AMOUNT_LAST = /^(.+?)[\s,–-]*\s(\d+(?:\.\d+)?)\s*(?:g|grams?)?$/i, AMOUNT_FIRST = /^(\d+(?:\.\d+)?)\s*(?:g|grams?)\s+(?:of\s+)?(.+)$/i;
/** "2 eggs" and "steak 6 oz" are no grams, and a guess can be far off. */
const OTHER_AMOUNT = /^\d+(?:\.\d+)?\s+\D|\d\s*(?:oz|ounces?|lbs?|kg|ml|cups?|tbsp|tsp|slices?|pieces?)\b/i, GRAMS = /\d\s*(?:g|grams?)\b/i;
const placeOf = (m: { date: string; slot: string }) => `${slotName(m.slot).replace("meal", "Meal")} on ${dayLabel(m.date)}`;

function readFood(text: string): AskedMeal["items"][number] | null {
  const said = text.replace(/[()=:]/g, " ").trim(), last = AMOUNT_LAST.exec(said), first = last ? null : AMOUNT_FIRST.exec(said);
  if (!last && !first && OTHER_AMOUNT.test(said)) return null;
  const name = (last?.[1] ?? first?.[2] ?? said).trim(), amount = Number(last?.[2] ?? first?.[1] ?? 0);
  return foodName.safeParse(name).success && !GRAMS.test(name) && amount <= MAX_ITEM_GRAMS ? { name, ...(amount > 0 ? { grams: amount } : {}) } : null;
}
/** A new meal starts at its date or, for a second meal of that date, at its slot. */
const NEXT_MEAL = /(?<!\bmeal[\s-]?[1-6]\W*)(?=\d{4}-\d\d-\d\d)|(?<!\d{4}-\d\d-\d\d\W*)(?=\bmeal[\s-]?[1-6]\b)/i;
const isDate = (date: string) => { const at = Date.parse(`${date}T12:00:00Z`); return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === date; };
/** "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180; white rice 200", and more meals of that date after it. */
function readMeals(text: string): (AskedMeal | LeftOut)[] {
  let date = "";
  return text.split(NEXT_MEAL).flatMap((part): (AskedMeal | LeftOut)[] => {
    date = DATE.exec(part)?.[0] ?? date;
    const slot = SLOT.exec(part)?.[1], parts = part.split("|").map((p) => p.replace(DATE, " ").replace(SLOT, " ").replace(/^[\s,;:.-]+|[\s,;/+&-]+$/g, "")).filter((p) => !LABEL.test(p));
    if (!slot && !parts.length) return [];
    if (!slot || !isDate(date)) return [{ place: isDate(date) ? `a meal on ${dayLabel(date)}` : "one meal", why: WHICH }];
    const place = { date, slot: `meal-${slot}` as MealSlotId }, named = parts.length > 1;
    const foods = parts.slice(named ? 1 : 0).join(";").split(NEXT_FOOD).map((f) => f.trim()).filter(Boolean), items = foods.map(readFood).filter((f) => f !== null);
    const title = (named && sanitizeMealTitle(parts[0])) || deriveMealTitle(items);
    // One part with no amount in it is the name of a dish, and no list of foods.
    const clear = items.length > 0 && items.length === foods.length && items.length <= MAX_FOODS && (named || items.some((i) => i.grams));
    return [clear && title ? { ...place, title, items } : { place: placeOf(place), why: UNREAD }];
  });
}

/** Meals of an answer that are each for one date are one plan when the dates differ, so they get one preview and one tap. */
export function joinMeals<A extends { kind: string }>(actions: readonly A[], today: string): A[] {
  const mealsOf = (action: A): AskedMeal[] | null => {
    const a = action as { kind: string; meals?: AskedMeal[]; from?: string; through?: string } & Partial<AskedMeal>;
    if (a.kind === "plan_meals") return a.meals ?? null;
    const oneDay = a.kind === "set_slot_meal" && a.from !== undefined && a.from >= today && (a.through ?? a.from) === a.from;
    return oneDay && a.title && a.items && MEAL_SLOT_IDS.some((s) => s === a.slot) ? [{ date: a.from!, slot: a.slot!, title: a.title, items: a.items }] : null;
  };
  const parts = actions.filter(mealsOf), meals = parts.flatMap((p) => mealsOf(p) ?? []), left = parts.flatMap((p) => (p as { left?: LeftOut[] }).left ?? []);
  if (parts.length < 2 || new Set(meals.map((m) => m.date)).size < 2 || meals.length > MAX_MEALS) return [...actions];
  const plan = { kind: "plan_meals", meals, ...(left.length ? { left } : {}) } as unknown as A;
  return actions.flatMap((a) => (a === parts[0] ? [plan] : parts.includes(a) ? [] : [a]));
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
    stringsDoc: ` — "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180; white rice 200" for each date, in grams`,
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
