import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import type { Macros } from "@/lib/types";

export function dayEaten(date: string): { eaten: Macros; targets: Macros | null } {
  const day = resolveDay(loadStore(), date);
  return { eaten: day.consumed, targets: day.targets };
}
