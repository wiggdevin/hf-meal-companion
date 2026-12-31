/** A list whose meals changed after it was made: what is new, what no meal needs now, and what is more or less. Pure. */
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { RECIPE_SLOT } from "@/lib/shopping/labels";
import { isPlainTapWater } from "@/lib/shopping/purchase-form";
import { withoutAmount } from "@/lib/shopping/quick-add";
import type { ShoppingLine, ShoppingSource } from "@/lib/shopping/types";
import { familyKey, isAppsRow, isShopFood, listNote, noteOf, sourcesOf, sumsOf, weekFoods, weekKey, type PlannedPart, type WeekInput } from "@/lib/shopping/week/foods";
import type { WeekPick } from "@/lib/shopping/week/save";

/** What the planned meals asked for when the person last said that the list is right: of each meal its foods, each with its amount.
 * `until`: the last day that was looked at. */
export type WeekMemory = { people: number; until: string; meals: Readonly<Record<string, Readonly<Record<string, string>>>> };
export type ListChanges = {
  add: WeekPick[]; off: ShoppingLine[];
  /** `by` is null for a row that needs nearly what it says. That goes along with the others, and is no reason to ask. */
  change: { row: ShoppingLine; note: string; sources: ShoppingSource[]; by: "More" | "Less" | null }[];
  /** New foods that nobody could check against the food rules. They do not go on the list by themselves. */
  check: string[];
};
/** There is something to tell the person. */
export const isChanged = ({ add, off, change, check }: ListChanges) => add.length + off.length + check.length > 0 || change.some((c) => c.by);
/** One meal that changes moves the amounts of the others of its day a little. Below this part of the row nobody buys another pack for it. */
const LITTLE = 0.15;
function moreOrLess(before: readonly ShoppingSource[], now: readonly ShoppingSource[]): "More" | "Less" | null {
  const sum = (sources: readonly ShoppingSource[]) => sumsOf(sources.flatMap((s) => (s.amount ? [{ name: "", ...s.amount }] : [])), 1), was = sum(before), is = sum(now);
  // Cups and ounces do not add up: the unit that moved the most says it.
  const most = [...new Set([...was.keys(), ...is.keys()])].map((unit) => {
    const [a, b] = [was.get(unit)?.qty ?? 0, is.get(unit)?.qty ?? 0];
    return (b - a) / Math.max(a, b);
  }).reduce((top, part) => (Math.abs(part) > Math.abs(top) ? part : top), 0);
  return Math.abs(most) <= LITTLE ? null : most > 0 ? "More" : "Less";
}

type Asked = Map<string, Map<string, PlannedPart[]>>;
/** For each meal its foods, as the list names them. What a food rule blocks is not bought, so no meal asks for it. */
function askedBy(parts: readonly PlannedPart[]): Asked {
  const out: Asked = new Map();
  for (const part of parts) {
    const key = isPlainTapWater(part.name) ? "" : weekKey(part.name), foods = out.get(part.mealKey) ?? new Map<string, PlannedPart[]>();
    if (key && !part.dropped && part.mark?.verdict !== "blocked") foods.set(key, [...(foods.get(key) ?? []), part]);
    out.set(part.mealKey, foods);
  }
  return out;
}
const amountOf = (parts: readonly PlannedPart[]) => parts.map((p) => `${p.qty} ${p.unit}${p.cooked ? " cooked" : ""}`).sort().join(" + ");
const dayOf = (meal: string) => meal.slice(0, 10);

/** No list looks further ahead than this, so what is older is over. */
const KEPT_DAYS = 30;
/** `before`: days that were looked at earlier, and that these parts say nothing about, stay as they were. */
export function rememberWeek(parts: readonly PlannedPart[], people: number, until: string, before: WeekMemory | null = null): WeekMemory {
  const days = new Set(parts.map((p) => dayOf(p.mealKey)));
  const later = Object.entries(before?.meals ?? {}).filter(([meal]) => dayOf(meal) > until || (!days.has(dayOf(meal)) && dayOf(meal) >= addDays(until, -KEPT_DAYS)));
  const now = [...askedBy(parts)].map(([meal, foods]) => [meal, Object.fromEntries([...foods].map(([key, its]) => [key, amountOf(its)]))] as const);
  return { people, until: before && before.until > until ? before.until : until, meals: Object.fromEntries([...later, ...now]) };
}

const mealOf = (s: ShoppingSource) => `${s.localDate}:${s.slotId}`;
const asksFor = (row: Pick<ShoppingLine, "sources">, meal: string) => row.sources.some((s) => s.slotId !== RECIPE_SLOT && mealOf(s) === meal);
/** How far the rows look ahead, for a list that this phone did not make. Null when no meal stands on them. */
export function rowsUntil(rows: readonly Pick<ShoppingLine, "origin" | "sources">[]): string | null {
  const days = rows.flatMap((r) => (r.origin === "manual" ? r.sources.flatMap((s) => (s.slotId === RECIPE_SLOT ? [] : [s.localDate])) : [])).sort();
  return days[days.length - 1] ?? null;
}

export type FollowInput = Pick<WeekInput, "parts" | "avoid" | "pantry" | "metric"> & {
  rows: readonly ShoppingLine[]; memory: WeekMemory | null; /** The meals that are eaten. */ eaten: ReadonlySet<string>;
  /** How many eat from a list that this phone did not make. */ people: number; today: string;
};
/** Only a meal that is another one than before moves the list. So a food that the person left out, or took off, does not come back with a meal that stayed. */
export function followWeek({ parts, avoid, pantry, metric, rows, memory, eaten, people: diners, today }: FollowInput): ListChanges {
  const own = rows.filter((r) => r.origin === "manual"), people = memory?.people ?? diners, until = memory?.until ?? rowsUntil(own) ?? "";
  // A row that stands on no meal is the person's own, also when it has no note.
  const open = own.filter((r) => !r.checked && r.sources.length > 0 && isAppsRow(r)), left = new Map(open.map((r) => [r.id, r.sources]));
  const avoided = new Set(avoid.map(familyKey)), now = askedBy(parts.filter((p) => !avoided.has(familyKey(p.name))));
  const planned = new Set(parts.flatMap((p) => (p.of?.recipeId ? [] : [dayOf(p.mealKey)])));
  const its = (key: string) => (row: ShoppingLine) => weekKey(row.name) === key, isOver = (meal: string) => dayOf(meal) < today || eaten.has(meal);
  /** `spare`: bought for a meal that does not need it any more. `stayed`: what the meals ask for that are the same as before. */
  const fresh = new Map<string, PlannedPart[]>(), spare = new Map<string, ShoppingSource[]>(), stayed = new Set<string>();
  for (const meal of new Set([...now.keys(), ...Object.keys(memory?.meals ?? {}), ...own.flatMap((r) => r.sources.map(mealOf))])) {
    if (isOver(meal) || dayOf(meal) > until || meal.endsWith(`:${RECIPE_SLOT}`)) continue;
    const asked = now.get(meal) ?? new Map<string, PlannedPart[]>(), listed = own.filter((r) => asksFor(r, meal)).map((r) => weekKey(r.name));
    // A day without one meal of the plan was not planned: the targets or the food rules are missing. That is no change of the meals.
    if (!asked.size && !planned.has(dayOf(meal))) continue;
    // Without a memory only the rows say what the meal was. It is another meal when it does not need one of them any more.
    const was = memory ? new Map(Object.entries(memory.meals[meal] ?? {})) : new Map(listed.map((key) => [key, null] as const));
    if (!memory && listed.every((key) => asked.has(key))) { for (const key of asked.keys()) stayed.add(key); continue; }
    for (const [key, amount] of was) {
      const parts = asked.get(key);
      if (parts && (amount === null || amount === amountOf(parts))) continue;
      for (const row of own.filter((r) => its(key)(r) && asksFor(r, meal))) {
        const held = left.get(row.id);
        if (held) left.set(row.id, [...held.filter((s) => mealOf(s) !== meal), ...(parts ? sourcesOf(parts, people) : [])]);
        else if (row.checked && !parts) spare.set(key, [...(spare.get(key) ?? []), ...row.sources.filter((s) => mealOf(s) === meal)]);
      }
    }
    // One that stands on the list for this meal was put there since, maybe by another phone.
    for (const [key, parts] of asked) if (!was.has(key) && !own.some((r) => its(key)(r) && asksFor(r, meal))) fresh.set(key, [...(fresh.get(key) ?? []), ...parts]);
  }
  const week = weekFoods({ parts, liked: [], avoid, pantry, listed: [], people, metric }).foods, add: WeekPick[] = [], check: string[] = [];
  for (const [key, parts] of fresh) {
    const food = week.find((f) => f.key === key), row = open.find(its(key)), sources = sourcesOf(parts, people), bought = spare.get(key);
    // It is bought already, for a meal that went. Or the person left it out for a meal that stayed.
    if (!food || (bought && moreOrLess(bought, sources) !== "More") || (stayed.has(key) && !own.some(its(key)))) continue;
    if (row) left.set(row.id, [...left.get(row.id)!, ...sources]);
    // What is at home is not bought, and in the person's own words it is on the list already.
    else if (food.inKitchen || own.some((r) => (!r.checked || !r.sources.length) && [r.name, withoutAmount(r.name)].some((name) => isShopFood(name, food.name)))) continue;
    else if (food.mark) check.push(food.name);
    else {
      const asPick = weekFoods({ parts, liked: [], avoid, pantry: [], listed: [], people, metric }).foods[0];
      add.push({ name: food.name, note: listNote(asPick, metric), suggested: true, identity: food.identity, sources });
    }
  }
  // A row that moves is for the meals to come: nobody shops for one that is eaten. That alone is not less.
  const toCome = (sources: readonly ShoppingSource[]) => sources.filter((s) => s.slotId === RECIPE_SLOT || !isOver(mealOf(s)));
  const moved = open.flatMap((row) => {
    const sources = left.get(row.id)!;
    return sources === row.sources ? [] : [{ row, sources: toCome(sources) }];
  });
  return {
    add, check, off: moved.flatMap(({ row, sources }) => (sources.length ? [] : [row])),
    change: moved.flatMap(({ row, sources }) => { const note = noteOf(sources, metric); return note ? [{ row, note, sources, by: moreOrLess(toCome(row.sources), sources) }] : []; }),
  };
}
