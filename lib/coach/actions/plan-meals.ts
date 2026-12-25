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
/** What stands beside the date and the meal, and is no title. */
const MONTH_DAY = "(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)(?:r?uary|ch|il|ust|ember|ober)?\\.?\\s\\d\\d?";
const WORD = `(?:${MONTH_DAY}|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|breakfast|lunch|dinner|today|tomorrow|tonight|and|on|for|at|T?\\d\\d?(?::\\d\\d)+)\\b`;
const LABELS = new RegExp(`^(?:${WORD}|\\W)*$`, "i"), LABELS_FIRST = new RegExp(`^(?:${WORD}|\\W)+`, "i"), LABELS_LAST = new RegExp(`(?:\\b${WORD}\\W*)+$`, "i");
/** A comma can stand in a name ("Rice, white, cooked"), so one ends a food only after its amount, or before the next one. */
const NEXT_FOOD = /;|(?<=\d\s*(?:g[mr]?|grams?)?)(?:\s*,|\s+(?:[/+&]|and)\s)|(?:,|\s(?:[/+&]|and)\s)(?=\s*\d+(?:\.\d+)?\s*(?:g[mr]?|grams?)\s)/i;
const AMOUNT_LAST = /^(.+?)[\s,–-]*\s(\d+(?:\.\d+)?)\s*(g[mr]?|grams?)?$/i, AMOUNT_FIRST = /^(\d+(?:\.\d+)?)\s*(g[mr]?|grams?)\s+(?:of\s+)?(.+)$/i;
/** "chicken 180 with rice" and "chicken 180/rice" are two foods with one amount too few. "90/10 beef" and "2% milk" are one food, and "Bowl 650 kcal" is a title. */
const TWO_FOODS = /\d\s*(?:g[mr]?|grams?)\b|(?<![\d/])\d{2,}(?:\s+(?!k?cal|min)|\s*[–-]\s*)[^\d\s]|\d(?:\s*[/+&•]\s*|\s+(?:with|and|plus)\s+)[^\d\s]/i;
/** "Eggs 12" is a count: a small number without a unit is not grams. */
const FEWEST = 20;
/** "2 eggs", "peanut butter 1 tbsp" and "eggs 2" are foods that could not be read, and no titles. "One-pan meal 2" is one. */
const COUNTED = /^\W*\d+(?:[.,/]\d+)?\s+\p{L}|(?<!\bmeal\s)\d\s*$|\d\s*(?:kg|oz|ounces?|lbs?|ml|l|tbsp|tsp|(?:cup|slice|piece|scoop|can|handful|serving)s?)\b|\bx\s?\d/iu;
export const placeOf = (m: { date: string; slot: string }) => `${slotName(m.slot).replace("meal", "Meal")} on ${dayLabel(m.date)}`;

/** A guess can be far off, so every food needs its grams. */
function readFood(text: string): Required<AskedMeal["items"][number]> | null {
  const said = text.replace(/[()=:~≈]/g, " ").replace(/[.\s]+$/, "").trim(), last = AMOUNT_LAST.exec(said), first = last ? null : AMOUNT_FIRST.exec(said);
  const [name, amount, unit] = last ? [last[1], last[2], last[3]] : first ? [first[3], first[1], first[2]] : ["", "0"], count = Number(amount);
  return foodName.safeParse(name.trim()).success && !TWO_FOODS.test(name) && count > 0 && count <= MAX_ITEM_GRAMS && (unit || count >= FEWEST) ? { name: name.trim(), grams: count } : null;
}
const trimmed = (c: string) => c.replace(/^[\s,;:.–-]+|[\s,;:/+&–-]+$/g, "");
function readFoods(text: string): Pick<AskedMeal, "title" | "items"> | null {
  // What stands before the first bar is still beside the meal. "Oats: oats 60 g" has its title there.
  const [head, ...rest] = text.replace(/\n/g, "|").replace(/^([^|]*)/, (h) => h.replace(LABELS_FIRST, "").replace(/^([^\d:;,]+):(?=\s*\p{L})/u, "$1|")).split("|");
  const cells = [head, ...rest].map(trimmed).filter(Boolean), foodsIn = (c: string) => c.split(NEXT_FOOD).map((f) => f.trim()).filter(Boolean).map(readFood);
  // What comes first is the title, but never a food: the food rules do not read a title.
  const named = cells.length > 1 && !COUNTED.test(cells[0]) && !TWO_FOODS.test(cells[0]), items = foodsIn(cells.slice(named ? 1 : 0).join(";")), read = items.filter((i) => i !== null);
  // "Chicken bowl 650 | chicken 180; rice 200" and "Pasta 650 | pasta 180": nobody knows what the first number is.
  const unclear = !named && /\d$/.test(cells[0] ?? "") && cells.slice(1).some((c) => foodsIn(c).length > 1), once = new Set(read.map((i) => i.name.toLowerCase()));
  if (unclear || once.size < read.length) return null;
  const title = (named && sanitizeMealTitle(cells[0])) || deriveMealTitle(read);
  return read.length > 0 && read.length === items.length && read.length <= MAX_FOODS && title ? { title, items: read } : null;
}

type Run = { dates: string[]; slots: string[]; last: "dates" | "slots" };
/** Where a meal starts: its dates and meals with nothing but labels between them. "2026-12-28, 2026-12-29 meal-4" is the same meal on two days. */
type Head = { runs: Run[]; from: number; to: number };
function headsOf(text: string): Head[] {
  const heads: Head[] = [];
  for (const mark of text.matchAll(/\d{4}-\d\d-\d\d|\bmeal[\s-]?[1-6]\b/gi)) {
    const kind = /^\d/.test(mark[0]) ? "dates" : "slots", value = kind === "dates" ? mark[0] : `meal-${mark[0].slice(-1)}`, to = mark.index + mark[0].length;
    const head = heads.at(-1), gap = text.slice(head?.to ?? 0, mark.index), run = head?.runs.at(-1), known = run?.[kind].includes(value);
    if (head && run && LABELS.test(gap) && (known || !run[kind].length || !/[|\n]/.test(gap))) {
      if (!known && (!run[kind].length || run.last === kind)) Object.assign(run, { [kind]: [...run[kind], value], last: kind });
      else if (!known) head.runs = [...head.runs, { dates: [], slots: [], [kind]: [value], last: kind }];
      head.to = to;
    // "One-pan meal 2" and "Leftovers of meal-2" are titles, so a meal starts after a food, on a new line or, written "meal-2", after a bar or a title.
    } else if (!head || kind === "dates" || /;|\d\s*(?:g[mr]?|grams?)\b|(?:\n|\d)\W*$/i.test(gap) || (mark[0].includes("-") && (!run?.slots.length || /\|(?:\W*$|[^|]*\|)/.test(gap)))) heads.push({ runs: [{ dates: [], slots: [], [kind]: [value], last: kind }], from: mark.index, to });
  }
  return heads;
}
const isDate = (date: string) => { const at = Date.parse(`${date}T12:00:00Z`); return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === date; };
/** "Wed meal-1" after a meal on Tuesday is for a day that has no date here. */
const otherDay = (before: string, date: string): boolean => {
  const said = LABELS_LAST.exec(before)?.[0] ?? "", day = /\b(?:sun|mon|tue|wed|thu|fri|sat)/i.exec(said)?.[0], [month, , of] = new RegExp(`\\b${MONTH_DAY}`, "i").exec(said)?.[0].split(/(\s)/) ?? [], label = dayLabel(date).toLowerCase();
  return (day !== undefined && !label.startsWith(day.toLowerCase())) || (month !== undefined && !label.endsWith(` ${month.slice(0, 3).toLowerCase()} ${Number(of)}`));
};
/** "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180 g; white rice 200 g", and more meals of that date after it. */
function readMeals(text: string): (AskedMeal | LeftOut)[] {
  const heads = headsOf(text), which = (date?: string): LeftOut => ({ place: date && isDate(date) ? `a meal on ${dayLabel(date)}` : "one meal", why: WHICH });
  let dates: string[] = [];
  if (!heads.length) return text.trim() ? [which()] : [];
  return heads.flatMap(({ runs, to, from }, at): (AskedMeal | LeftOut)[] => {
    const next = heads[at + 1], body = next ? text.slice(to, next.from).replace(LABELS_LAST, "") : text.slice(to), own = runs.flatMap((r) => r.dates);
    if (!own.length && dates.some((d) => otherDay(text.slice(heads[at - 1]?.to, from), d))) return [which()];
    dates = own.length ? own : dates;
    // A date alone belongs to the meals after it, when they have no other date.
    const alone = !runs.some((r) => r.slots.length) && next !== undefined && !next.runs.some((r) => r.dates.length) && !/\d/.test(body);
    if (alone) return [];
    const foods = readFoods(body);
    return runs.flatMap((run) => (run.dates.length ? run.dates : dates.length ? dates : [""]).flatMap((date): (AskedMeal | LeftOut)[] => !run.slots.length || !isDate(date) ? [which(date)]
      : run.slots.map((slot) => { const place = { date, slot: slot as MealSlotId }; return foods ? { ...place, ...foods } : { place: placeOf(place), why: UNREAD }; })));
  });
}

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
    stringsDoc: ` — "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180 g; white rice 200 g" for each date, and grams for every food`,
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
