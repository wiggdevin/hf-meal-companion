import type { PlannedMeal } from "@/lib/coach/actions/spec";
import type { ShownDay } from "@/lib/coach/shown-day";
import type { DayContext } from "@/lib/server/day-context";
import type { SlotId } from "@/lib/types";

/** What the server and the phone of this turn say about a meal, for its Eaten mark. An open meal of the phone stands over a mark that the server still has. */
export function plannedMealOf(day: Pick<DayContext, "date" | "slots" | "entries">, shown: ShownDay | undefined, slot: SlotId): PlannedMeal {
  const seen = shown?.date === day.date, plate = seen ? shown.slots.find((s) => s.slot === slot) : undefined, held = day.slots.find((s) => s.slot === slot);
  const eaten = !plate && held?.state === "eaten";
  return { eaten, ...(!plate && !eaten && (seen || held?.skipped) ? { none: true as const } : {}), logged: day.entries.filter((e) => e.slot === slot).map((e) => e.name),
    ...(plate ? { plate: { title: plate.title, kcal: plate.macros[0], clear: plate.clear, ...(plate.recipe ? { recipe: true as const } : {}) } } : {}) };
}
