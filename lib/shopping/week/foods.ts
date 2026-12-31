/** The foods the person's own next days need, as one grocery checklist. Pure: no reads, no writes. */
import type { FoodRole } from "@/lib/foods";
import { aisleOf, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { baseFoodName, foldPlural } from "@/lib/foods/base-name";
import { isPlainTapWater, rawPurchaseName } from "@/lib/shopping/purchase-form";
import { boughtName } from "@/lib/shopping/quick-add";
import { RECIPE_SLOT } from "@/lib/shopping/labels";
import { OFFERED_NAME } from "@/lib/shopping/name-key";
import type { IngredientIdentity, ShoppingLine, ShoppingSource } from "@/lib/shopping/types";
import type { RuleMark, Settings } from "@/lib/types";

/** One food in one planned meal. `mealKey` names the meal, so a food used twice in it counts once. */
export type PlannedPart = {
  mealKey: string; name: string; qty: number; unit: string; role: FoodRole | null; mark: RuleMark | null;
  /** From a planned recipe the person's food rules block: nothing is bought for it. */
  dropped?: boolean;
  /** The food's own record, where the food rules can read about it. */
  identity?: IngredientIdentity | null;
  /** What `qty` weighs. Absent when nobody knows: then it is not compared with the kitchen. */
  grams?: number;
  /** Weighed after cooking. Absent: its name says so. */
  cooked?: boolean;
  /** The meal or the recipe that asks for it. */
  of?: Pick<ShoppingSource, "localDate" | "slotId" | "recipeId" | "recipeRevisionId" | "ingredientSeq" | "ingredientName">;
};
export type LikedFood = {
  name: string; why: "starred" | "favorite" | "often" | "starter"; role: FoodRole | null; mark: RuleMark | null; identity?: IngredientIdentity | null;
};
/** One food at home. `grams` is null when the person did not say how much. An old look at the kitchen is not `fresh`. */
export type HomeStock = { name: string; grams: number | null; fresh: boolean; cooked: boolean };
export type WeekFood = {
  key: string; name: string; aisle: Aisle; why: "plan" | LikedFood["why"];
  /** What the meals use, in words: "About 2.5 lb cooked". Null when no planned meal says how much. */
  amount: string | null; meals: number; sources: ShoppingSource[]; mark: RuleMark | null; identity: IngredientIdentity; onList: boolean;
  /** At home, and not known to be too little for these meals. */
  inKitchen: boolean;
  /** What the kitchen has of it, in words: also when that is too little, or was seen too long ago. */
  kitchen: string | null;
  /** Ticked when the list opens. Never for a food the app could not check, or one the person already has. */
  ticked: boolean;
};
export type WeekFoods = { foods: WeekFood[]; more: WeekFood[]; leftOut: number; from: "plan" | "likes" | "starters" | "none" };
export type WeekInput = {
  parts: readonly PlannedPart[]; liked: readonly LikedFood[]; avoid: readonly string[]; pantry: readonly HomeStock[];
  listed: readonly string[]; people: number; metric: boolean; overrides?: ReadonlyMap<string, Aisle>;
};

export const usesMetric = (s: Pick<Settings, "countryCode" | "weightUnit">) => (s.countryCode ? s.countryCode !== "US" : s.weightUnit === "kg");
export const MORE_MAX = 12;
/** A week of groceries from likes alone: enough to cook with, few enough to read. */
export const LIKES_MAX = 14;
const COOKED = /\b(?:cooked|roasted|baked|boiled|steamed|grilled|broiled|poached|braised|fried|saut[eé]ed|scrambled)\b/i;
/** Sold under this name: here the cooking word is part of the food. */
const SOLD_AS = /^(?:baked beans?|fried rice|grilled cheese|roasted (?:red )?peppers?|roasted seaweed)\b/i;
export const OZ_G = 28.3495;
export const FL_OZ_ML = 29.57;
const WORDS: Record<string, readonly [string, string]> = {
  cup: ["cup", "cups"], tbsp: ["tbsp", "tbsp"], tsp: ["tsp", "tsp"], pouch: ["pouch", "pouches"], can: ["can", "cans"],
};

const UNITS: Readonly<Record<string, string>> = {
  tablespoon: "tbsp", tablespoons: "tbsp", teaspoon: "tsp", teaspoons: "tsp", cups: "cup", ounce: "oz", ounces: "oz",
  gram: "g", grams: "g", milliliter: "ml", milliliters: "ml", cans: "can", pouches: "pouch", each: "whole", piece: "whole", pieces: "whole",
};
/** A recipe's unit in the words of a planned part. */
export const unitOf = (unit: string) => { const u = unit.trim().toLowerCase(); return UNITS[u] ?? (u || "whole"); };
export const foodRecord = (foodRefId: string | null, foodDbId: string | null, catalogFoodRevisionId: number | null = null): IngredientIdentity | undefined =>
  (foodRefId || foodDbId ? { foodRefId, foodDbId, catalogFoodRevisionId, purchaseState: "as_purchased", variantKey: "as_purchased" } : undefined);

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
/** Plain "Milk" at home or on the list also stands for "Milk, whole", and the other way round. */
const standsFor = (held: { full: string; family: string }, key: string, family: string) => held.full === key || held.full === family || (key === family && held.family === key);
export const isShopFood = (held: string, name: string) => standsFor({ full: weekKey(held), family: familyKey(held) }, weekKey(name), familyKey(name));
const shownName = (name: string) => { const n = raw(name); return n.charAt(0).toLocaleUpperCase() + n.slice(1); };

/** Rounds up to a step, and forgives 2 % of that step: 2.001 lb is 2 lb. A little is one step, never nothing. */
const up = (value: number, step: number) => Number((Math.max(1, Math.ceil(value / step - 0.02)) * step).toFixed(1));

function unitText(unit: string, qty: number, metric: boolean): string | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (unit === "oz" || unit === "g") {
    const grams = unit === "oz" ? qty * OZ_G : qty;
    if (metric) return grams >= 1000 ? `${up(grams / 1000, 0.1)} kg` : `${up(grams, 10)} g`;
    const oz = up(grams / OZ_G, 1);
    return oz >= 16 ? `${up(grams / OZ_G / 16, 0.1)} lb` : `${oz} oz`;
  }
  if (unit === "ml") return qty >= 1000 ? `${up(qty / 1000, 0.1)} L` : metric ? `${up(qty, 10)} ml` : `${up(qty / FL_OZ_ML, 1)} fl oz`;
  if (unit === "whole") return String(up(qty, 1));
  const n = up(qty, unit === "can" || unit === "pouch" ? 1 : 0.5), word = WORDS[unit];
  return word ? `${n} ${n > 1 ? word[1] : word[0]}` : `${n} ${unit}`;
}
/** A weight as this person reads it in the shop: pounds and ounces, or grams and kilos. */
export const gramsText = (grams: number, metric: boolean) => unitText("g", grams, metric);
const COUNTED: ReadonlySet<string> = new Set(["whole", "can", "pouch"]);
export const isCooked = (part: Pick<PlannedPart, "name" | "cooked">) => part.cooked ?? COOKED.test(part.name);
type Amount = Pick<PlannedPart, "name" | "qty" | "unit" | "cooked">;
/** What these parts come to, for each unit. A cooked amount stands alone, because the raw food weighs something else in the shop. */
export function sumsOf(parts: readonly Amount[], people: number): ReadonlyMap<string, { unit: string; qty: number; cooked: boolean }> {
  const sums = new Map<string, { unit: string; qty: number; cooked: boolean }>();
  for (const p of parts) {
    if (!(p.qty > 0) || !p.unit) continue;
    // Ounces and grams are one amount.
    const [unit, qty] = p.unit === "g" ? ["oz", p.qty / OZ_G] as const : [p.unit, p.qty] as const;
    const cooked = !COUNTED.has(unit) && isCooked(p), key = `${cooked}:${unit}`;
    sums.set(key, { unit, cooked, qty: (sums.get(key)?.qty ?? 0) + qty * people });
  }
  return sums;
}
/** How much the meals use. A cooked amount says so. */
export function amountText(parts: readonly Amount[], people: number, metric: boolean): string | null {
  const words = [...sumsOf(parts, people).values()].flatMap(({ unit, qty, cooked }) => { const text = unitText(unit, qty, metric); return text ? [cooked ? `${text} cooked` : text] : []; });
  return words.length ? `About ${words.join(" + ")}` : null;
}
/** Raw rice weighs three to four times as much when it is cooked, and nothing people cook gains more. */
const COOKED_MOST = 4;
/** The kitchen's stock against what these meals use. Only a fresh amount counts, and only what is surely too little is bought again. */
function kitchenOf(stock: readonly HomeStock[], parts: readonly PlannedPart[], people: number, metric: boolean): Pick<WeekFood, "inKitchen" | "kitchen"> {
  const fresh = stock.filter((s) => s.fresh);
  if (!fresh.length) return { inKitchen: false, kitchen: stock.length ? "Check your kitchen" : null };
  const has = fresh.reduce((sum, s) => sum + (s.grams ?? 0), 0), open = fresh.some((s) => s.grams === null);
  // A food that no planned meal uses has no amount to compare with.
  if (!parts.length) return { inKitchen: true, kitchen: "In your kitchen" };
  const need = parts.every((p) => p.grams !== undefined) ? parts.reduce((sum, p) => sum + p.grams! * people, 0) : null;
  const alike = fresh.every((s) => parts.every((p) => isCooked(p) === s.cooked));
  if (need !== null && alike && has >= need) return { inKitchen: true, kitchen: "In your kitchen" };
  if (open) return { inKitchen: true, kitchen: "In your kitchen, check how much" };
  const text = `You have ${gramsText(has, metric) ?? "a little"}`;
  return need !== null && has * (alike ? 1 : COOKED_MOST) < need ? { inKitchen: false, kitchen: text } : { inKitchen: true, kitchen: `${text}, check if it is enough` };
}
/** The line's note: the list says in the shop what the checklist said about the amount. */
export const weekNote = (food: Pick<WeekFood, "amount" | "meals">): string | null =>
  [food.amount, food.meals > 0 ? `${food.meals} ${food.meals === 1 ? "meal" : "meals"}` : null].filter(Boolean).join(" · ") || null;
/** What the server takes. */
const UNIT_MAX = 40;
/** Which meal asks for how much, exactly. None when a part does not say its meal: half of it would read as all of it. */
export const sourcesOf = (parts: readonly PlannedPart[], people: number): ShoppingSource[] => (parts.every((p) => p.of) ? parts.map((p) => ({
  ...p.of!, batchId: null, requiredGrams: null, ...(p.qty > 0 && p.unit ? { amount: { qty: p.qty * people, unit: p.unit.slice(0, UNIT_MAX), ...(isCooked(p) ? { cooked: true as const } : {}) } } : {}),
})) : []);
/** The note of a row, from the meals that it is for. Null when one of them does not say how much. */
export function noteOf(sources: readonly ShoppingSource[], metric: boolean): string | null {
  const parts = sources.flatMap((s) => (s.amount ? [{ name: "", ...s.amount }] : []));
  if (!parts.length || parts.length < sources.length) return null;
  return weekNote({ amount: amountText(parts, 1, metric), meals: new Set(sources.map((s) => (s.slotId === RECIPE_SLOT ? s.recipeId : `${s.localDate}:${s.slotId}`))).size });
}
/** The app wrote what this row says about its amount: from meals, or not at all. A row that says the person's own words, or an amount of a plan, is not the app's to change. */
export function isAppsRow(row: Pick<ShoppingLine, "origin" | "note" | "needGrams" | "buyGrams" | "sources">): boolean {
  const own = row.note?.trim() ? row.note : null;
  return row.origin === "manual" && row.needGrams === null && row.buyGrams === null
    && (row.sources.length ? own !== null && [true, false].some((m) => noteOf(row.sources, m) === own) : own === null);
}
/** The note that a food takes to the list. From its meals where they are known, so that the app knows its own note again. */
export const listNote = (food: Pick<WeekFood, "amount" | "meals" | "sources">, metric: boolean) => noteOf(food.sources, metric) ?? weekNote(food);

const worse = (a: RuleMark | null, b: RuleMark | null) => (a?.verdict === "blocked" ? a : b?.verdict === "blocked" ? b : a ?? b);
/** What the list line is checked by. A food with a mark keeps the record the mark came from. Without a record it goes on as only a name:
 * the rules read the name of a food that was fine, and the list keeps saying of any other that it was not checked. */
function lineIdentity(name: string, mark: RuleMark | null, from: readonly Pick<PlannedPart, "mark" | "identity">[]): IngredientIdentity {
  const own = mark ? from.find((f) => f.mark === mark)?.identity : (from.find((f) => f.identity?.foodRefId) ?? from.find((f) => f.identity))?.identity;
  return own && (own.foodRefId || !mark) ? own : { foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased",
    variantKey: `${mark ? "" : OFFERED_NAME}${name.trim().toLowerCase()}`.slice(0, 120) };
}
const inAisleOrder = (rows: readonly WeekFood[]) => rows.map((r, i) => ({ r, i }))
  .sort((a, b) => aisleRank(a.r.aisle) - aisleRank(b.r.aisle) || a.i - b.i).map(({ r }) => r);

export function weekFoods(input: WeekInput): WeekFoods {
  const holder = <T,>(rows: readonly T[], nameOf: (row: T) => string) => {
    const known = rows.map((row) => ({ row, full: weekKey(nameOf(row)), family: familyKey(nameOf(row)) }));
    return (key: string, family: string) => known.filter((r) => standsFor(r, key, family)).map((r) => r.row);
  };
  const avoid = new Set(input.avoid.map(familyKey).filter(Boolean)), atHome = holder(input.pantry, (s) => s.name), listed = holder(input.listed, (name) => name);
  const leftOut = new Set<string>();
  /** The food's key, or null for tap water and for a food on Avoid, which is counted as left out. */
  const keyOf = (name: string) => {
    const key = isPlainTapWater(name) ? "" : weekKey(name);
    if (key && avoid.has(familyKey(name))) { leftOut.add(key); return null; }
    return key || null;
  };
  const row = (key: string, name: string, role: FoodRole | null, why: WeekFood["why"], mark: RuleMark | null, parts: readonly PlannedPart[],
    from: readonly Pick<PlannedPart, "mark" | "identity">[] = parts): WeekFood => {
    const family = familyKey(name), onList = listed(key, family).length > 0, shown = shownName(name);
    const { inKitchen, kitchen } = kitchenOf(atHome(key, family), parts, input.people, input.metric);
    return {
      key, name: shown, why, mark, inKitchen, kitchen, onList, identity: lineIdentity(shown, mark, from),
      aisle: aisleOf({ name, bundledId: null, role }, input.overrides),
      amount: amountText(parts, input.people, input.metric), meals: new Set(parts.map((p) => p.mealKey)).size, sources: sourcesOf(parts, input.people),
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
    else if (!blocked.has(key)) liked.push(row(key, food.name, food.role, food.why, food.mark, [], [food]));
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
