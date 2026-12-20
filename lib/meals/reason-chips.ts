/** Display chips explaining why an open-world suggestion appeared (never a safety verdict). */
import type { Meal } from "@/lib/types";

export type MealReasonChip = NonNullable<Meal["reasons"]>[number];
export const REASON_CHIPS: readonly MealReasonChip[] = ["eaten_often", "on_list"];
export const REASON_CHIP_COPY: Readonly<Record<MealReasonChip, string>> = {
  eaten_often: "You eat this often",
  on_list: "Favorite",
};

export function shownReasonChips(reasons: readonly unknown[] | null | undefined): MealReasonChip[] {
  if (!reasons?.length) return [];
  const held = new Set(reasons);
  return REASON_CHIPS.filter((chip) => held.has(chip));
}
