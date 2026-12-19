/** Skip/restore override helpers for a single date slot. Pure. */
import { clearMeal } from "@/lib/today/meal-actions";
import type { SlotOverride } from "@/lib/types";

export { clearMeal };

export const isSkipped = (override: SlotOverride | undefined) =>
  !!override && (override.cleared === true || override.removed === true);

export function restoreMeal(previous: SlotOverride | undefined): SlotOverride | null {
  if (!previous) return null;
  if (previous.removed) {
    const lifted = { ...previous };
    delete lifted.removed;
    return lifted.cleared ? restoreMeal(lifted) : lifted;
  }
  if (!previous.cleared) return previous;
  if (!previous.added && !previous.time) return null;
  return {
    baseMealId: previous.baseMealId, components: [], followPlan: true,
    ...(previous.time ? { time: previous.time } : {}), ...(previous.added ? { added: true } : {}),
  };
}

export function restoreMealMarked(previous: SlotOverride | undefined, mutationId: string = crypto.randomUUID()): SlotOverride {
  const restored = restoreMeal(previous) ?? { baseMealId: previous?.baseMealId ?? null, components: [], followPlan: true };
  return { ...restored, mutationId };
}
