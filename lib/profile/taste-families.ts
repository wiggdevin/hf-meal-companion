import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { chipFamily } from "@/lib/profile/taste-chips";

let cache: readonly string[] | null = null;
// Reads universe names only to propose chips; never generates or admits foods.
export function tasteFamilies(): readonly string[] {
  cache ??= Object.freeze([...new Set(UNIVERSE.flatMap((entry) => {
    const family = chipFamily(baseFoodName(dbFood(entry.id)?.name ?? ""));
    return family ? [family] : [];
  }))].sort());
  return cache;
}
