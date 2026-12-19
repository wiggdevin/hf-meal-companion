import type { ComposedMeal } from "@/lib/coach/compose";

export type ComposedButtons = { kinds: ("log_meal" | "set_slot_meal" | "save_recipe")[]; slots: string[] };

/** Mirrors SQL `record_coach_undo` (migration 20261210090300); empty cards offer no buttons. */
export function composedButtons(
  meal: Pick<ComposedMeal, "slot" | "pendingSlots"> & { items?: readonly unknown[] },
): ComposedButtons {
  if (!meal.items?.length) return { kinds: [], slots: [] };
  const offered = meal.pendingSlots ?? [];
  const first = meal.slot ?? offered[0]?.slot ?? null;
  const slots = first === null ? [] : [...new Set([first, ...(offered.length > 1 ? offered.map((r) => r.slot) : [])])];
  return { kinds: slots.length > 0 ? ["log_meal", "set_slot_meal", "save_recipe"] : ["log_meal", "save_recipe"], slots };
}
