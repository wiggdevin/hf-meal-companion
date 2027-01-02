import type { ComposedMeal } from "@/lib/coach/compose";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";

/** A direct change needs normal model grounding, even if intent classification also noticed a request for ideas. */
export const asksToSwap = (text: string) => /\b(?:swap|replace|switch|change|substitute|put|save|make (?:my|this|that))\b/i.test(text)
  && /\b(?:meals?|breakfast|lunch|dinner|supper|snack|slot|recipe|quick|faster)\b/i.test(text);

/** Copy the complete checked plate, never a subset. These are ordinary ungrounded action
 * arguments, not food IDs or a permission to write. Grounding and the policy pass still run. */
export function quickSwapData(meal: Pick<ComposedMeal, "wish" | "slot" | "items" | "flagged" | "leftOut" | "incomplete" | "prepMinutes" | "refusals">,
  args: { kind?: string; slot?: string; maxMinutes?: number }, date: string) {
  if (args.kind !== "meal" || !args.slot || !/^meal-[1-6]$/.test(args.slot) || meal.slot !== args.slot ||
      args.maxMinutes === undefined || meal.prepMinutes === undefined || !Number.isFinite(meal.prepMinutes) || meal.prepMinutes < 0 || meal.prepMinutes > args.maxMinutes ||
      meal.flagged.length || meal.leftOut?.length || meal.incomplete || meal.refusals?.length ||
      !meal.items.length || meal.items.length > 8 || meal.items.some(i => i.verdict !== "allowed" || !i.foodRefId ||
        !i.name.trim() || i.name.length > 120 || !Number.isFinite(i.grams) || i.grams <= 0 || i.grams > 2000 ||
        [i.kcalPer100g, i.proteinPer100g, i.carbsPer100g, i.fatPer100g].some(n => n === null || !Number.isFinite(n) || n < 0))) return {};
  const items = meal.items.map(({ name, grams }) => ({ name, grams }));
  const title = sanitizeMealTitle(meal.wish) || deriveMealTitle(items);
  return title ? { prepMinutes: meal.prepMinutes, swap: { kind: "set_slot_meal", from: date, slot: args.slot, title, items } } : {};
}
