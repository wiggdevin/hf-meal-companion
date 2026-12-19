import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import type { RecipeMacroKey } from "@/lib/recipe-catalog/types";
import type { Macros } from "@/lib/types";

export type DayAfter = { after: Record<RecipeMacroKey, number | null>; targets: Macros | null };

export function dayEaten(date: string): { eaten: Macros; targets: Macros | null } {
  const day = resolveDay(loadStore(), date);
  return { eaten: day.consumed, targets: day.targets };
}
