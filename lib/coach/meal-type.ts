import { clockLabel, clockMinutes, isUntimed, occasionAt, type Occasion } from "@/lib/meals/occasion";
import { templateFor } from "@/lib/meals/templates";

export { clockLabel, clockMinutes, isUntimed };
export type MealType = Occasion;
export type MealClockPorts = { slotClock?: (slot: string, signal?: AbortSignal) => Promise<string | null>; timeOfDay?: () => string };
export const mealTypeAt = (clock: string | null | undefined, kind: "meal" | "snack" | "recipe" = "meal"): MealType =>
  kind === "snack" ? "snack" : occasionAt(clock);
export const templateOf = templateFor;

/** Named slots never fall back to "now"; missing clock yields null. */
export async function resolveMealClock(
  slot: string | null | undefined, ports: MealClockPorts, signal?: AbortSignal,
): Promise<string | null> {
  try {
    return clockLabel(slot ? await ports.slotClock?.(slot, signal) : (ports.timeOfDay?.() ?? null));
  } catch { return null; }
}
