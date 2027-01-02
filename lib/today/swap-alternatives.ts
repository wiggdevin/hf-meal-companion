/** Builds Swap alternatives from saved meals/recipes, recent logs, and ranked generated plates. */
import { componentFor, type Food } from "@/lib/foods";
import type { FoodPrefRefCache } from "@/lib/foods/prefs-client";
import { focusOf, mealEvidenceOf, openWorldOf } from "@/lib/foods/rule-marks";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { isUntimed, occasionAt, type Occasion } from "@/lib/meals/occasion";
import { livePool, plateChips, type MealReasonChip } from "@/lib/meals/open-world";
import { foodKey, proteinKind } from "@/lib/meals/parts";
import { bestPerAnchor, rankPlates } from "@/lib/meals/plate";
import { tellApart } from "@/lib/meals/plate-name";
import { fitsTarget } from "@/lib/meals/size";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { plateMinutes } from "@/lib/plan/prep-minutes";
import { sumComponents } from "@/lib/plan/slot-override";
import type { RecipeRow } from "@/lib/recipes-client";
import type { FoodComponent, Macros, SlotId } from "@/lib/types";

export type SavedMealRow = { id: string; name: string; items?: Record<string, unknown>[] };
export type SwapAlternative = {
  id: string; name: string; source: "Your foods" | "Your recipe" | "Saved meal" | "Your usual" | "Recent meal";
  components: FoodComponent[]; macros: Macros; proteinKey: string; foodIds: string[]; reasons?: MealReasonChip[];
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const withinTarget = (kcal: number, target: Macros) => target.kcal > 0 && kcal > 0 && Math.abs(kcal - target.kcal) <= target.kcal * 0.1;
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const foodsKey = (cs: readonly FoodComponent[]) => cs.map((p) => norm(p.name)).sort().join("|");
const visibleKey = (row: SwapAlternative) => [row.source, norm(row.name), ...(["kcal", "protein", "carbs", "fat"] as const).map((k) => Math.round(row.macros[k]))].join("|");

function refFoods(foods: Record<string, Food>, refs: FoodPrefRefCache): Map<string, Food> {
  const byRef = new Map<string, Food>();
  for (const food of Object.values(foods)) {
    if (food.status !== "eats") continue;
    if (refs[food.id]?.userRefId) byRef.set(refs[food.id]!.userRefId!, food);
    if (refs[food.id]?.catalogRefId) byRef.set(refs[food.id]!.catalogRefId!, food);
  }
  return byRef;
}

// Keep protein fixed across calorie scaling; scale only carb and fat lines to hit target kcal.
function savedAlternative(id: string, name: string, source: SwapAlternative["source"], items: Record<string, unknown>[], servings: number, target: Macros, foods: Map<string, Food>): SwapAlternative | null {
  if (!items.length || !Number.isFinite(servings) || servings <= 0) return null;
  const ingredients: { food: Food; grams: number; perUnit: number }[] = [];
  for (const item of items) {
    const food = typeof item.food_ref_id === "string" ? foods.get(item.food_ref_id) : undefined;
    const grams = Number(item.grams) / servings;
    const perUnit = food ? accountUnitGrams(food) : null;
    if (!food || !perUnit || !Number.isFinite(grams) || grams <= 0) return null;
    ingredients.push({ food, grams, perUnit });
  }
  const fixedKcal = sumComponents(ingredients.filter((x) => x.food.role === "protein").map((x) => componentFor(x.food, round2(x.grams / x.perUnit)))).kcal;
  const scalableKcal = sumComponents(ingredients.filter((x) => x.food.role !== "protein").map((x) => componentFor(x.food, x.grams / x.perUnit))).kcal;
  if (fixedKcal + scalableKcal <= 0) return null;
  const ratio = scalableKcal > 0 ? Math.min(2.5, Math.max(0.4, (target.kcal - fixedKcal) / scalableKcal)) : 1;
  const components = ingredients.map(({ food, grams, perUnit }) => componentFor(food, round2(food.role === "protein" ? grams / perUnit : (grams * ratio) / perUnit)));
  const macros = sumComponents(components);
  if (!withinTarget(macros.kcal, target)) return null;
  return { id, name, source, components, macros, foodIds: ingredients.map((x) => x.food.id), proteinKey: ingredients.find((x) => x.food.role === "protein")?.food.id ?? id };
}

export function recentSwapAlternatives(input: { target: Macros; foods: Record<string, Food>; refs?: FoodPrefRefCache; recent: { id: string; name: string; items: Record<string, unknown>[] }[]; currentComponents?: readonly FoodComponent[]; limit?: number }): SwapAlternative[] {
  const refs = refFoods(input.foods, input.refs ?? {});
  const current = input.currentComponents?.length ? foodsKey(input.currentComponents) : null;
  const seen = new Set<string>();
  const out: SwapAlternative[] = [];
  for (const row of input.recent) {
    const opt = savedAlternative(`logged:${row.id}`, row.name, "Recent meal", row.items, 1, input.target, refs);
    const key = opt && foodsKey(opt.components);
    if (opt && key && key !== current && !seen.has(key)) { seen.add(key); out.push(opt); }
  }
  return out.sort((a, b) => Number(fitsTarget(b.macros, input.target)) - Number(fitsTarget(a.macros, input.target))).slice(0, input.limit ?? 6);
}

export function swapAlternatives(input: {
  slot: SlotId; target: Macros; foods: Record<string, Food>; refs?: FoodPrefRefCache; recipes?: RecipeRow[]; savedMeals?: SavedMealRow[]; currentMealId?: string;
  savedSlots?: Readonly<Record<string, SlotId>>; currentComponents?: readonly FoodComponent[]; clock?: string | null; occasion?: Occasion; date?: string;
  evidence?: MealEvidence | null; eligible?: ReadonlySet<string>; quickFirst?: boolean;
}): SwapAlternative[] {
  const { slot, target, foods } = input;
  const evidence = input.evidence !== undefined ? input.evidence : mealEvidenceOf(input.eligible);
  const refs = refFoods(foods, input.refs ?? {});
  const saved = [
    ...(input.recipes ?? []).map((r) => savedAlternative(`recipe:${r.id}`, r.name, "Your recipe", r.items, Number(r.servings), target, refs)),
    ...(input.savedMeals ?? []).map((r) => savedAlternative(`saved:${r.id}`, r.name, input.savedSlots?.[r.id] === slot ? "Your usual" : "Saved meal", r.items ?? [], 1, target, refs)),
  ].filter((r): r is SwapAlternative => r !== null).sort((a, b) => Number(b.source === "Your usual") - Number(a.source === "Your usual"));
  const occasion = input.occasion ?? occasionAt(input.clock, { slot });
  const open = openWorldOf(input.eligible);
  const focus = input.date ? focusOf(input.eligible, input.date) : undefined;
  const { plates } = target.kcal > 0 && evidence !== null ? rankPlates({
    date: input.date ?? "2026-01-01", slot, occasion, untimed: !input.occasion && isUntimed(occasion, input.clock), target,
    foods: open ? livePool(open, foods) : foods, ...(evidence ? { evidence } : {}), ...(open ? { taste: open.taste, open: open.ranking } : {}), ...(focus ? { focus } : {}),
  }) : { plates: [] };
  // A fast side for the same protein can be below the usual shortlist. Rank
  // it before picking one dish per protein, leaving ordinary swaps unchanged.
  if (input.quickFirst) {
    const quick = new Set(plates.filter(p => plateMinutes(p.rows.map(r => r.food)) <= 20));
    plates.sort((a, b) => Number(quick.has(b)) - Number(quick.has(a)));
  }
  const firsts = bestPerAnchor(plates);
  // One title, one row. Two main foods can make a dish of one name (90/10 and 80/20 mince), so the second one says which it is.
  // Whole eggs with egg whites are eggs, whichever leads the plate.
  const dishes = new Map<string, Food | null>();
  const titleOf = (p: (typeof plates)[number]): string | null => {
    const first = dishes.get(p.name), other = !!first && !!p.anchor && proteinKind(p.anchor) !== "eggs" && foodKey(first) !== p.anchorKey;
    const mark = other ? tellApart(p.anchor!.name, first.name) : "", title = mark ? `${p.name} (${mark})` : p.name;
    if (dishes.has(title)) return null;
    dishes.set(title, p.anchor ?? null); return title;
  };
  const composed: SwapAlternative[] = [...firsts, ...plates.filter((p) => !firsts.includes(p))].slice(0, 40)
    .flatMap((p) => {
      const name = withinTarget(p.macros.kcal, target) ? titleOf(p) : null, reasons = open ? plateChips(p, open.chips) : [];
      return name === null ? [] : { id: `plate:${p.key}`, name, source: "Your foods", components: p.components, macros: p.macros, proteinKey: p.anchor?.id ?? `plate:${p.key}`, foodIds: p.rows.map((r) => r.food.id), ...(reasons.length ? { reasons } : {}) };
    });
  const current = input.currentComponents?.length ? foodsKey(input.currentComponents) : null;
  const fits = (r: SwapAlternative) => fitsTarget(r.macros, target);
  const candidates = [...saved.filter(fits), ...composed, ...saved.filter((r) => !fits(r))].filter((r) => r.id !== input.currentMealId && (current === null || foodsKey(r.components) !== current));
  const result: SwapAlternative[] = [];
  const [ids, proteins, visible] = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (const distinctProtein of [true, false]) {
    for (const row of candidates) {
      if (result.length >= 8) return result;
      const key = visibleKey(row);
      if (ids.has(row.id) || visible.has(key) || (distinctProtein && proteins.has(row.proteinKey))) continue;
      result.push(row); ids.add(row.id); proteins.add(row.proteinKey); visible.add(key);
    }
  }
  return result;
}
