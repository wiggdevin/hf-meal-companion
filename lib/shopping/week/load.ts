"use client";
/** Reads what the app already knows for the grocery flow: the day plans, the likes, the Avoid list and the kitchen. */
import { AccountChanged, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { listFavorites } from "@/lib/favorites-client";
import type { Food } from "@/lib/foods";
import { sameBaseName } from "@/lib/foods/base-name";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { avoidMark, componentRuleMark, currentEligibleView, openWorldOf } from "@/lib/foods/rule-marks";
import { loadTaste } from "@/lib/foods/taste-client";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { avoidedLine, localAvoids, type LocalAvoids } from "@/lib/recipes/local-avoid";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { resolveDay } from "@/lib/resolve";
import { listPantry } from "@/lib/shopping-client";
import { pantryAmountCounts } from "@/lib/shopping/focus";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { usesMetric, weekKey, type LikedFood, type PlannedPart } from "@/lib/shopping/week/foods";
import { loadStore } from "@/lib/store";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import type { ResolvedDay, RuleMark, Store } from "@/lib/types";

export type WeekKnown = {
  today: string; metric: boolean; liked: LikedFood[]; avoid: string[]; pantry: string[];
  /** The foods of the first `days` days of the person's own plan, today included. Read once per day. */
  parts: (days: number) => Promise<PlannedPart[]>;
};
export const WEEK_DAYS_MAX = 14;
const UNITS: Readonly<Record<string, string>> = {
  tablespoon: "tbsp", tablespoons: "tbsp", teaspoon: "tsp", teaspoons: "tsp", cups: "cup", ounce: "oz", ounces: "oz",
  gram: "g", grams: "g", milliliter: "ml", milliliters: "ml", cans: "can", pouches: "pouch", each: "whole", piece: "whole", pieces: "whole",
};
const unitOf = (unit: string) => { const u = unit.trim().toLowerCase(); return UNITS[u] ?? (u || "whole"); };

/** The parts of one day still to be eaten. A planned recipe gives its ingredients, with the recipe's own verdict. */
export function dayParts(day: ResolvedDay, recipes: readonly AcceptedRecipeSelection[], own: (name: string) => RuleMark | null,
  avoids?: LocalAvoids): PlannedPart[] {
  return day.slots.flatMap((slot): PlannedPart[] => {
    if (slot.eaten || !slot.meal) return [];
    const mealKey = `${day.date}:${slot.slot}`;
    const recipe = slot.meal.id.startsWith("recipe:")
      ? recipes.find((r) => r.localDate === day.date && r.slotId === slot.slot && `recipe:${r.recipeRevisionId}` === slot.meal!.id) : undefined;
    if (!recipe) {
      return slot.components.map((c, i) => ({ mealKey, name: c.name, qty: c.qty, unit: c.unit, role: c.role === "free" ? null : c.role,
        mark: slot.componentRuleMarks?.[i] ?? null }));
    }
    const whole = slot.ruleMark ?? null, dropped = whole?.verdict === "blocked";
    return recipe.ingredientSnapshot.map((line) => {
      const mark = own(line.name), avoided = avoids && avoidedLine([line], avoids) !== undefined ? avoidMark(line.name) : null;
      return { mealKey, name: line.name, qty: line.quantity, unit: unitOf(line.unit), role: null,
        mark: avoided ?? (mark?.verdict === "blocked" ? mark : whole), ...(dropped ? { dropped } : {}) };
    });
  });
}
const orElse = async <T,>(work: Promise<T>, fallback: T): Promise<T> => {
  try { return await work; } catch (cause) { if (cause instanceof AccountChanged) throw cause; return fallback; }
};
/** Lets the sheet draw and scroll between two days: building a day's meals is work for the phone. */
const breathe = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

async function starters(account: AccountHandle, store: Store): Promise<LikedFood[]> {
  const [{ loadConstraints }, { fetchProfileInstances }, { starterChoices, starterFood }] = await Promise.all([
    import("@/lib/constraints-client"), import("@/lib/profile/instances-client"), import("@/lib/foods/starter")]);
  const [constraints, profiles] = await Promise.all([loadConstraints({ account }), fetchProfileInstances(account)]);
  if (!constraints) return [];
  const flags = (store.settings.dietPrefs?.flags ?? []).filter((f): f is string => typeof f === "string");
  return starterChoices(flags, constraints.profile, profiles.instances).filter((s) => s.default)
    .map((s) => { const food = starterFood(s.id, "eats"); return { name: food.name, why: "starter" as const, role: food.role, mark: null }; });
}

/** Throws when the food rules or the planned recipes cannot be read: an unchecked food is never offered as fine. */
export async function readWeek(account: AccountHandle, today: string): Promise<WeekKnown> {
  const store = loadStore(), { foods, settings } = store, all = Object.values(foods);
  const [eligible, favorites, taste, pantry] = await Promise.all([
    loadEligibleLocalFoodIds(account, foods), orElse(listFavorites(), []), loadTaste({ account }), orElse(listPantry(), []),
  ]);
  assertCurrent(account);
  const view = currentEligibleView(foods, settings, eligible), open = openWorldOf(eligible);
  const admitted = open ? Object.values(open.foods) : undefined;
  const avoids = localAvoids(foods), markOf = (name: string) => componentRuleMark({ name }, foods, view, admitted);
  const roleOf = (name: string) => all.find((f) => f.status !== "avoid" && sameBaseName(f.name, name))?.role ?? null;
  // The rule check clears a whole family. Here the food itself must be the checked one: "Milk, oat" says nothing of "Milk, whole".
  const checked = new Set([...all.filter((f) => view?.ids.has(f.id)), ...(admitted ?? [])].map((f) => weekKey(f.name)));
  const likedMark = (name: string): RuleMark | null => markOf(name) ?? (checked.has(weekKey(name)) ? null
    : { verdict: "unknown", reason: `${name} could not be checked against your food rules yet.` });
  const like = (why: LikedFood["why"]) => (name: string): LikedFood => ({ name, why, role: roleOf(name), mark: likedMark(name) });
  const newest = (a: Food, b: Food) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name);
  const liked = [
    ...favorites.filter((r) => r.kind === "food" && r.name.trim()).map((r) => r.name).map(like("starred")),
    ...(taste.status === "ok" ? taste.items : []).map((r) => r.name).map(like("often")),
    ...all.filter((f) => f.status === "eats").sort(newest).map((f) => f.name).map(like("favorite")),
  ];
  const days = new Map<string, PlannedPart[]>();
  let recipes: Promise<AcceptedRecipeSelection[]> | null = null;
  const parts = async (count: number) => {
    const wanted = Math.min(WEEK_DAYS_MAX, Math.max(1, Math.round(count)));
    recipes ??= loadAcceptedRecipeSelections(today, addDays(today, WEEK_DAYS_MAX - 1)).catch((cause) => { recipes = null; throw cause; });
    const accepted = await recipes, out: PlannedPart[] = [];
    for (let i = 0; i < wanted; i++) {
      const date = addDays(today, i);
      if (!days.has(date)) {
        await breathe(); assertCurrent(account);
        const rows = accepted.filter((r) => r.localDate === date);
        const { args } = todayResolveInputs(store, date, { eligibleFoodIds: eligible, accepted: { date, rows },
          recipeAccessEnabled: true, ruleReviewReady: settings.ruleReviewReady === true });
        days.set(date, dayParts(resolveDay(...args), rows, markOf, avoids));
      }
      out.push(...days.get(date)!);
    }
    return out;
  };
  // Starters are safe only when the rules this phone holds are the ones the server checked.
  if (view && !liked.length && !(await parts(7)).length) liked.push(...await orElse(starters(account, store), []));
  return {
    today, parts, liked, avoid: [...avoids.families].filter((name): name is string => typeof name === "string"),
    metric: usesMetric(settings),
    pantry: pantry.filter((i) => pantryAmountCounts(i.confirmedGrams)).map((i) => i.name),
  };
}
