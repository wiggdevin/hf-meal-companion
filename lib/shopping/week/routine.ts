import { averageAnswer } from "@/lib/shopping/average/answer";
import { familyKey, listNote, weekFoods, type PlannedPart } from "@/lib/shopping/week/foods";
import type { WeekKnown } from "@/lib/shopping/week/load";

/** Only planned quantities for one eater. Don't top up an empty plan with favorites.
 * A partial ingredient list could pass for a complete meal, so omit a meal with a held part. */
export function routineBasket(parts: readonly PlannedPart[], week: Pick<WeekKnown, "pantry" | "avoid" | "metric">) {
  const avoid = new Set(week.avoid.map(familyKey).filter(Boolean));
  const held = new Set(parts.filter((p) => p.dropped || p.mark !== null || avoid.has(familyKey(p.name))).map((p) => p.mealKey));
  const cleared = parts.filter((p) => !held.has(p.mealKey));
  const { foods, leftOut } = weekFoods({ parts: cleared, avoid: week.avoid, pantry: week.pantry,
    metric: week.metric, listed: [], liked: [], people: 1 });
  const needed = foods.filter((f) => !f.inKitchen);
  const average = averageAnswer(needed.map((food) => ({
    name: food.name, note: listNote(food, true), grams: null, offered: true,
  })), null);
  return { foods, cleared, needed: needed.length, average, partial: held.size > 0 || leftOut > 0 };
}
