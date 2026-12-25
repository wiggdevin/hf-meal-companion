/** The foods the person's own next days need, as one grocery checklist. Pure: no reads, no writes. */
import type { FoodRole } from "@/lib/foods";
import { aisleOf, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { baseFoodName, foldPlural } from "@/lib/foods/base-name";
import { isPlainTapWater, rawPurchaseName } from "@/lib/shopping/purchase-form";
import { boughtName } from "@/lib/shopping/quick-add";
import type { RuleMark, Settings } from "@/lib/types";

/** One food in one planned meal. `mealKey` names the meal, so a food used twice in it counts once. */
export type PlannedPart = {
  mealKey: string; name: string; qty: number; unit: string; role: FoodRole | null; mark: RuleMark | null;
  /** From a planned recipe the person's food rules block: nothing is bought for it. */
  dropped?: boolean;
};
export type LikedFood = { name: string; why: "starred" | "favorite" | "often" | "starter"; role: FoodRole | null; mark: RuleMark | null };
export type WeekFood = {
  key: string; name: string; aisle: Aisle; why: "plan" | LikedFood["why"];
  /** What the meals use, in words: "About 2.5 lb cooked". Null when no planned meal says how much. */
  amount: string | null; meals: number; mark: RuleMark | null; inKitchen: boolean; onList: boolean;
  /** Ticked when the list opens. Never for a food the app could not check, or one the person already has. */
  ticked: boolean;
};
export type WeekFoods = { foods: WeekFood[]; more: WeekFood[]; leftOut: number; from: "plan" | "likes" | "starters" | "none" };
export type WeekInput = {
  parts: readonly PlannedPart[]; liked: readonly LikedFood[]; avoid: readonly string[]; pantry: readonly string[];
  listed: readonly string[]; people: number; metric: boolean; overrides?: ReadonlyMap<string, Aisle>;
};

export const usesMetric = (s: Pick<Settings, "countryCode" | "weightUnit">) => (s.countryCode ? s.countryCode !== "US" : s.weightUnit === "kg");
export const MORE_MAX = 12;
/** A week of groceries from likes alone: enough to cook with, few enough to read. */
export const LIKES_MAX = 14;
const COOKED = /\b(?:cooked|roasted|baked|boiled|steamed|grilled|broiled|poached|braised|fried|saut[eé]ed|scrambled)\b/i;
/** Sold under this name: here the cooking word is part of the food. */
const SOLD_AS = /^(?:baked beans?|fried rice|grilled cheese|roasted (?:red )?peppers?|roasted seaweed)\b/i;
const OZ_G = 28.3495, FL_OZ_ML = 29.57;
const WORDS: Record<string, readonly [string, string]> = {
  cup: ["cup", "cups"], tbsp: ["tbsp", "tbsp"], tsp: ["tsp", "tsp"], pouch: ["pouch", "pouches"], can: ["can", "cans"],
};

const raw = (name: string) => { const n = boughtName(name) || name.trim(); return SOLD_AS.test(n) ? n : rawPurchaseName(n); };
/** Words that name the same egg or potato, not another one. */
const SIZE = /^(?:raw|fresh|small|medium|large|extra large|jumbo)$/;
/** One food to buy. "Milk, whole" and "Milk, oat" are two; cooked and raw rice are one, and so is any whole egg. */
export const weekKey = (name: string) => {
  const [food = "", ...kinds] = raw(name).split(",").map((part) => foldPlural(baseFoodName(part))).filter(Boolean);
  return [food, ...kinds.filter((k) => !SIZE.test(k) && !(food === "egg" && k === "whole"))].join(", ");
};
/** The food's family, as Avoid means it: avoiding "Milk, whole" leaves out every milk. */
export const familyKey = (name: string) => foldPlural(baseFoodName(raw(name)));
const shownName = (name: string) => { const n = raw(name); return n.charAt(0).toLocaleUpperCase() + n.slice(1); };

/** Rounds up to a step, and forgives 2 % of that step: 2.001 lb is 2 lb. */
const up = (value: number, step: number) => Number((Math.ceil(value / step - 0.02) * step).toFixed(1));

function unitText(unit: string, qty: number, metric: boolean): string | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (unit === "oz" || unit === "g") {
    const grams = unit === "oz" ? qty * OZ_G : qty;
    if (metric) return grams >= 1000 ? `${up(grams / 1000, 0.1)} kg` : `${up(grams, 10)} g`;
    return grams >= 16 * OZ_G ? `${up(grams / OZ_G / 16, 0.1)} lb` : `${up(grams / OZ_G, 1)} oz`;
  }
  if (unit === "ml") return qty >= 1000 ? `${up(qty / 1000, 0.1)} L` : metric ? `${up(qty, 10)} ml` : `${up(qty / FL_OZ_ML, 1)} fl oz`;
  if (unit === "whole") return String(up(qty, 1));
  const n = up(qty, unit === "can" || unit === "pouch" ? 1 : 0.5), word = WORDS[unit];
  return word ? `${n} ${n > 1 ? word[1] : word[0]}` : `${n} ${unit}`;
}
/** A weight as this person reads it in the shop: pounds and ounces, or grams and kilos. */
export const gramsText = (grams: number, metric: boolean) => unitText("g", grams, metric);
/** How much the meals use. A cooked amount says so, because the raw food weighs something else in the shop. */
export function amountText(parts: readonly Pick<PlannedPart, "name" | "qty" | "unit">[], people: number, metric: boolean): string | null {
  const byUnit = new Map<string, number>();
  for (const p of parts) {
    if (!(p.qty > 0) || !p.unit) continue;
    // Ounces and grams are one amount.
    const [unit, qty] = p.unit === "g" ? ["oz", p.qty / OZ_G] as const : [p.unit, p.qty] as const;
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + qty * people);
  }
  const words = [...byUnit].flatMap(([unit, qty]) => unitText(unit, qty, metric) ?? []);
  if (!words.length) return null;
  const measured = [...byUnit.keys()].some((u) => u !== "whole" && u !== "can" && u !== "pouch");
  return `About ${words.join(" + ")}${measured && parts.some((p) => COOKED.test(p.name)) ? " cooked" : ""}`;
}
/** The line's note: the list says in the shop what the checklist said about the amount. */
export const weekNote = (food: Pick<WeekFood, "amount" | "meals">): string | null =>
  [food.amount, food.meals > 0 ? `${food.meals} ${food.meals === 1 ? "meal" : "meals"}` : null].filter(Boolean).join(" · ") || null;

const worse = (a: RuleMark | null, b: RuleMark | null) => (a?.verdict === "blocked" ? a : b?.verdict === "blocked" ? b : a ?? b);
const inAisleOrder = (rows: readonly WeekFood[]) => rows.map((r, i) => ({ r, i }))
  .sort((a, b) => aisleRank(a.r.aisle) - aisleRank(b.r.aisle) || a.i - b.i).map(({ r }) => r);

export function weekFoods(input: WeekInput): WeekFoods {
  /** Plain "Milk" at home or on the list also stands for "Milk, whole", and the other way round. */
  const holder = (names: readonly string[]) => {
    const full = new Set(names.map(weekKey)), families = new Set(names.map(familyKey));
    return (key: string, family: string) => full.has(key) || full.has(family) || (key === family && families.has(key));
  };
  const avoid = new Set(input.avoid.map(familyKey).filter(Boolean)), atHome = holder(input.pantry), listed = holder(input.listed);
  const leftOut = new Set<string>();
  /** The food's key, or null for tap water and for a food on Avoid, which is counted as left out. */
  const keyOf = (name: string) => {
    const key = isPlainTapWater(name) ? "" : weekKey(name);
    if (key && avoid.has(familyKey(name))) { leftOut.add(key); return null; }
    return key || null;
  };
  const row = (key: string, name: string, role: FoodRole | null, why: WeekFood["why"], mark: RuleMark | null, parts: readonly PlannedPart[]): WeekFood => {
    const family = familyKey(name), inKitchen = atHome(key, family), onList = listed(key, family);
    return {
      key, name: shownName(name), why, mark, inKitchen, onList, aisle: aisleOf({ name, bundledId: null, role }, input.overrides),
      amount: amountText(parts, input.people, input.metric), meals: new Set(parts.map((p) => p.mealKey)).size,
      ticked: mark === null && !inKitchen && !onList,
    };
  };

  const planned = new Map<string, PlannedPart[]>(), dropped = new Set<string>();
  for (const part of input.parts) {
    const key = keyOf(part.name);
    if (key && part.dropped) dropped.add(key);
    else if (key) planned.set(key, [...(planned.get(key) ?? []), part]);
  }
  const foods: WeekFood[] = [], blocked = new Set<string>();
  for (const [key, parts] of planned) {
    const mark = parts.reduce<RuleMark | null>((m, p) => worse(m, p.mark), null);
    if (mark?.verdict === "blocked") { leftOut.add(key); blocked.add(familyKey(parts[0].name)); }
    else foods.push(row(key, parts[0].name, parts[0].role, "plan", mark, parts));
  }
  const seen = new Set(planned.keys()), liked: WeekFood[] = [];
  for (const food of input.liked) {
    const key = keyOf(food.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (food.mark?.verdict === "blocked") leftOut.add(key);
    // Plain "Bread" may be the very bread the rules block. "Milk, oat" is not the blocked "Milk, whole".
    else if (!blocked.has(key)) liked.push(row(key, food.name, food.role, food.why, food.mark, []));
  }
  // Rice that only a blocked recipe needed is left out. Rice that another meal needs, or that the person likes, stays.
  for (const key of dropped) if (!seen.has(key)) leftOut.add(key);
  const offers = (rows: readonly WeekFood[]) => rows.filter((r) => !r.inKitchen && !r.onList)
    .slice(0, MORE_MAX).map((r) => ({ ...r, ticked: false }));
  const own = liked.filter((r) => r.why !== "starter");
  if (foods.length) return { foods: inAisleOrder(foods), more: offers(own), leftOut: leftOut.size, from: "plan" };
  const base = own.length ? own : liked;
  return { foods: inAisleOrder(base.slice(0, LIKES_MAX)), more: offers(base.slice(LIKES_MAX)), leftOut: leftOut.size,
    from: own.length ? "likes" : base.length ? "starters" : "none" };
}
