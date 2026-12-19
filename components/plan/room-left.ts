import type { Macros } from "@/lib/types";

export function roomLeftLine(target: Macros | undefined): string | undefined {
  if (!target) return undefined;
  const kcal = Math.round(target.kcal), protein = Math.round(target.protein);
  if (kcal < 1) return "Today’s calories are already planned or eaten.";
  return protein >= 1 ? `New ideas fit the room left for this meal: about ${kcal} kcal and ${protein} g protein.`
    : `New ideas fit the room left for this meal: about ${kcal} kcal.`;
}
