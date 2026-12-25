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
/** What stands beside the date and the meal, and is no title. "Lunch meat" and "sun dried tomatoes" are foods. */
const MONTH = "(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)(?:r?uary|ch|il|ust|ember|ober)?\\.?", NR = "\\d\\d?(?:st|nd|rd|th)?", WEEKDAY = "(?:mon|tues?|wed(?:s|nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?";
const FOOD_AFTER = "(?![\\s-](?:dried|meat|sausages?|rolls?|cereals?|bars?|burritos?|sandwich(?:es)?|potato(?:es)?|butter)\\b)";
const WORD = `(?:${MONTH}\\s${NR}|${NR}\\s${MONTH}|${WEEKDAY}|breakfast|lunch|dinner|today|tomorrow|tonight|next\\sday|day\\s\\d\\d?|and|on|for|from|at|T?\\d\\d?(?::\\d\\d)+)\\b${FOOD_AFTER}`;
const LABELS = new RegExp(`^(?:${WORD}|\\W)*$`, "i"), LABELS_FIRST = new RegExp(`^(?:${WORD}|\\W)+`, "i"), LABELS_LAST = new RegExp(`(?:\\b${WORD}\\W*)+$`, "i");
/** A comma can stand in a name ("Rice, white, cooked"), so one ends a food only after its amount, or before the next one. */
const NEXT_FOOD = /;|(?<=\d\s*(?:g[mr]?|grams?)?)(?:\s*,|\s+(?:[/+&]|and)\s)|(?:,|\s(?:[/+&]|and)\s)(?=\s*\d+(?:\.\d+)?\s*(?:g[mr]?|grams?)\s)/i;
const AMOUNT_LAST = /^(.+?)[\s,–-]*\s(\d+(?:\.\d+)?)\s*(g[mr]?|grams?)?$/i, AMOUNT_FIRST = /^(\d+(?:\.\d+)?)\s*(g[mr]?|grams?)\s+(?:of\s+)?(.+)$/i;
/** "chicken 180 with rice", "chicken 180/rice" and "olive oil 5 rice" are two foods with one amount too few. "90/10 beef" and "2% milk" are one food, and "Bowl 650 kcal" is a title. */
const TWO_FOODS = /\d\s*(?:g[mr]?|grams?)\b|(?<![\d/])\d{2,}(?:\s+(?!k?cal|min)|\s*[–-]\s*)[^\d\s]|\p{L}\s\d\s+\p{L}|\d(?:\s*[/+&•]\s*|\s+(?:with|and|plus)\s+)[^\d\s]/iu;
/** "Eggs 12" is a count: a small number without a unit is not grams. */
const FEWEST = 20;
/** "2 eggs", "peanut butter 1 tbsp" and "eggs 2" are foods that could not be read, and no titles. "One-pan meal 2" is one. */
const COUNTED = /^\W*\d+(?:[.,/]\d+)?\s+\p{L}|(?<!\bmeal\s)\d\s*$|\d\s*(?:kg|oz|ounces?|lbs?|ml|l|tbsp|tsp|(?:cup|slice|piece|scoop|can|handful|serving)s?)\b|\bx\s?\d/iu;
/** "protein 45 g" is a number about the meal, "Wed 30" a day, and "from meal-2" another meal. */
const NO_FOOD = new RegExp(`^(?:protein|carbs?|carbohydrates?|fat|fib(?:er|re)|energy|k?cal(?:ories)?|${WORD})$|\\bmeal[\\s-]?[1-6]\\b|\\d{4}-\\d\\d`, "i");
export const placeOf = (m: { date: string; slot: string }) => `${slotName(m.slot).replace("meal", "Meal")} on ${dayLabel(m.date)}`;

/** A guess can be far off, so every food needs its grams. */
function readFood(text: string): Required<AskedMeal["items"][number]> | null {
  const said = text.replace(/[()=:~≈]/g, " ").replace(/[.\s]+$/, "").trim(), last = AMOUNT_LAST.exec(said), first = last ? null : AMOUNT_FIRST.exec(said);
  const [name, amount, unit] = last ? [last[1], last[2], last[3]] : first ? [first[3], first[1], first[2]] : ["", "0"], count = Number(amount);
  return foodName.safeParse(name.trim()).success && !TWO_FOODS.test(name) && !NO_FOOD.test(name.trim()) && count > 0 && count <= MAX_ITEM_GRAMS && (unit || count >= FEWEST) ? { name: name.trim(), grams: count } : null;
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

type Kind = "dates" | "slots";
type Run = { dates: string[]; slots: string[]; last: Kind };
/** Where a meal starts: its dates and meals with nothing but labels between them. "2026-12-28, 2026-12-29 meal-4" is the same meal on two days. */
type Head = { runs: Run[]; from: number; to: number };
const MARK = /\d{4}-\d\d-\d\d|\bmeal[\s-]?[1-6]\b/gi, AMOUNT = /\d\s*(?:g[mr]?|grams?)\b/i, BREAK = /[|\n]/;
const isDate = (date: string) => { const at = Date.parse(`${date}T12:00:00Z`); return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === date; };
const lineBefore = (text: string, at: number) => text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
const allOf = (head: Head, kind: Kind) => head.runs.flatMap((r) => r[kind]);
const runOf = (kind: Kind, value: string): Run => ({ dates: [], slots: [], [kind]: [value], last: kind });
/** "Leftovers of 2026-12-28 meal-4" and "| from meal-2" name another meal. "from 2026-12-28 to 2026-12-31" at the start of a line does not. */
const REFERS = /\b(?:of|from|as|like|than)\W*$/i;
const refersTo = (text: string, at: number) => REFERS.test(text.slice(Math.max(0, at - 9), at)) && lineBefore(text, at).split(";").at(-1)!.replace(REFERS, "").trim() !== "";
/** "2026-12-28 - 2026-12-31" and "meal-1 to meal-3" are all of them. "Meal 2/Meal 4" is two meals. */
const RANGE = /^\s*(?:[–—~→…-]|\.{2,}|to|thru|through|until|till)\s*$/i;
function upTo(first: string, end: string, kind: Kind): string[] {
  if (kind === "slots") return MEAL_SLOT_IDS.filter((s) => s > first && s <= end);
  if (!isDate(first) || !isDate(end)) return [];
  const days = Array.from({ length: DAYS_AHEAD }, (_, i) => shiftCalendarDate(first, i + 1));
  return days.slice(0, days.indexOf(end) + 1);
}
function addMark(head: Head, kind: Kind, value: string, gap: string): void {
  const run = head.runs.at(-1)!, held = run[kind], before = held.at(-1) ?? "";
  if (run.last === kind && (RANGE.test(gap) || (kind === "dates" && gap.trim() === "/"))) {
    const more = upTo(before, value, kind);
    // From a later day to an earlier one, or to a day that is none: nobody knows which days are meant.
    run[kind] = more.length ? [...held, ...more] : [""];
  } else if (run.last === kind || !held.length) { run[kind] = [...new Set([...held, value])]; run.last = kind; }
  // "2026-12-28 meal-1, 2026-12-28 meal-4" says the same day twice.
  else if (held.length > 1 || before !== value) head.runs.push(runOf(kind, value));
}
function headsOf(text: string): Head[] {
  const groups: Head[] = []; let cited = -1;
  for (const mark of text.matchAll(MARK)) {
    const kind = /^\d/.test(mark[0]) ? "dates" : "slots", value = kind === "dates" ? mark[0] : `meal-${mark[0].slice(-1)}`, from = mark.index, to = from + mark[0].length;
    const joins = (gap: string) => LABELS.test(gap) && !BREAK.test(gap);
    if (refersTo(text, from) || (cited >= 0 && joins(text.slice(cited, from)))) { cited = to; continue; }
    const group = groups.at(-1), gap = text.slice(group?.to ?? 0, from), slots = group ? allOf(group, "slots") : [];
    if (group && (joins(gap) || RANGE.test(gap))) { addMark(group, kind, value, gap); group.to = to; }
    // "One-pan meal 2" is a title, so a meal starts after a food, on a new line or, written "meal-2", after a bar or a title.
    else if (!group || kind === "dates" || /;|\d\s*(?:g[mr]?|grams?)\b|(?:\n|\d)\W*$/i.test(gap) || (LABELS.test(gap) && (!slots.length || slots.includes(value)))
      || (mark[0].includes("-") && (!slots.length || /\|(?:\W*$|[^|]*\|)/.test(gap)))) groups.push({ runs: [runOf(kind, value)], from, to });
  }
  const heads: Head[] = [];
  for (const group of groups) {
    const head = heads.at(-1), runs = head && LABELS.test(text.slice(head.to, group.from)) ? withMore(text, head, group) : null;
    if (head && runs) Object.assign(head, { runs, to: group.to }); else heads.push(group);
  }
  return heads;
}
/** What can stand after a bar or on the next line and is no new meal: the date, the meal, or both once more. "2026-12-28 | meal-4 | Meal 4: Chili". */
function withMore(text: string, head: Head, next: Head): Run[] | null {
  const [dates, slots, days, meals] = [allOf(head, "dates"), allOf(head, "slots"), allOf(next, "dates"), allOf(next, "slots")];
  // "eggs 100 g on 2026-12-28", and the next line has another meal.
  if (AMOUNT.test(lineBefore(text, head.from)) && text.slice(head.to, next.from).includes("\n")) return null;
  if (!slots.length && !days.length) return [{ dates, slots: meals, last: "slots" }];
  if (!dates.length && !meals.length) return [{ dates: days, slots, last: "dates" }];
  if (!days.every((d) => dates.includes(d))) return null;
  return !slots.length && days.length === dates.length ? next.runs : meals.every((m) => slots.includes(m)) ? head.runs : null;
}
/** "Wed", "Mar 10", "tomorrow" or "Day 2" beside a meal, when the date that it would get is another day. */
const otherDay = (said: string, date: string): boolean => {
  const [weekday, month, nr] = dayLabel(date).toLowerCase().split(/\W+/);
  return (said.toLowerCase().replace(/t?\d\d?(?::\d\d)+/g, " ").match(/\d+|[a-z]+/g) ?? []).some((w) => /^(?:today|tomorrow|tonight|next|day)$/.test(w) || (/^\d/.test(w) ? Number(w) !== Number(nr)
    : /^(?:mon|tue|wed|thu|fri|sat|sun)/.test(w) ? !w.startsWith(weekday) : new RegExp(`^${MONTH}$`).test(w) && !w.startsWith(month)));
};
/** A meal without a date gets the one before it only when what stands between them can be no other day: "NYE", "12/30" and "the day after" can. */
function sameDay(text: string, before: Head, head: Head, dates: string[]): boolean {
  const between = text.slice(before.to, head.from), said = LABELS_LAST.exec(between)?.[0] ?? "", cells = text.slice(head.to).split(BREAK, 2);
  const labels = `${said} ${LABELS_FIRST.exec(cells[0])?.[0] ?? ""} ${LABELS.test(cells[1] ?? "") ? cells[1] : ""}`;
  if (dates.some((d) => otherDay(labels, d))) return false;
  const lines = between.slice(0, between.length - said.length).split("\n").map(trimmed), at = lines.findLastIndex(Boolean);
  // The rest of the line of the meal before it, or a word beside the date itself ("2026-12-28 Rest day").
  if (at < 0 || (at === 0 && between.includes("\n")) || !allOf(before, "slots").length) return true;
  const last = trimmed(lines[at].split(/[;|]/).at(-1)!.split(NEXT_FOOD).at(-1)!);
  return !last || readFood(last) !== null || (/\d/.test(last) && /\p{L}{3}/u.test(last) && !SOME_DAY.test(last));
}
const SOME_DAY = new RegExp(`day|week|month|later|\\b(?:${WEEKDAY}|${MONTH})\\b`, "i");
/** "2026-12-28 meal-4 | Chicken rice bowl | chicken breast 180 g; white rice 200 g", and more meals of that date after it. */
function readMeals(text: string): (AskedMeal | LeftOut)[] {
  const heads = headsOf(text), which = (date?: string): LeftOut => ({ place: date && isDate(date) ? `a meal on ${dayLabel(date)}` : "one meal", why: WHICH });
  if (!heads.length) return text.trim() ? [which()] : [];
  // "beef 150 g for 2026-12-28 meal-4": the places come after their foods, so the foods after a place are of the next one.
  const placesLast = AMOUNT.test(text.slice(0, heads[0].from)), noDate = !allOf(heads[0], "dates").length; let dates: string[] = [];
  return heads.flatMap((head, at): (AskedMeal | LeftOut)[] => {
    const next = heads[at + 1], body = next ? text.slice(head.to, next.from).replace(LABELS_LAST, "") : text.slice(head.to), own = allOf(head, "dates"), meals = allOf(head, "slots");
    if (own.length) dates = (noDate || !meals.length) && AMOUNT.test(lineBefore(text, head.from)) ? [] : own;
    else if (dates.length && !sameDay(text, heads[at - 1], head, dates)) dates = [];
    // A date alone belongs to the meals after it, when they have no other date.
    if (!meals.length && dates.length && next && !allOf(next, "dates").length && !/\d/.test(body)) return [];
    if (!meals.length || !dates.length) return own.length ? own.map(which) : [which()];
    const foods = placesLast ? null : readFoods(body);
    return head.runs.flatMap((run) => (run.dates.length ? run.dates : dates).flatMap((date): (AskedMeal | LeftOut)[] => !run.slots.length || !isDate(date) ? [which(date)]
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
