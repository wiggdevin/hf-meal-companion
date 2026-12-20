import type { FoodHit } from "@/lib/coach/executors";
import type { ComposePorts } from "@/lib/coach/compose";
import { headOf, hitVerdict, isEatsRow, usableHit } from "@/lib/coach/compose-item";
import { macroSources, roleOf, type Role } from "@/lib/coach/compose-size";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { classifyWholeFood } from "@/lib/policy/whole-foods";

export const COMPLEMENT_TRIES = 8;
export const EATS_ROW_SEARCH = 3;
const CARB_CLASSES = new Set(["grain", "oats", "potato", "corn", "legume", "fruit"]);
const FAT_CLASSES = new Set(["plant oil", "tree nuts", "peanuts", "seeds", "sesame"]);
const FAT_FRUIT = /^(?:avocados?|coconuts?)\b/i;

export function fillsRole(name: string, need: "fat" | "carbs"): boolean {
  const label = classifyWholeFood({ foodName: name })?.label;
  if (label === undefined) return false;
  if (label === "fruit") return need === "fat" ? FAT_FRUIT.test(name) : !FAT_FRUIT.test(name);
  return (need === "fat" ? FAT_CLASSES : CARB_CLASSES).has(label);
}

export const complementOrder = (eats: string[], need: "fat" | "carbs") =>
  [...eats.filter((n) => fillsRole(n, need)), ...eats.filter((n) => !fillsRole(n, need))];

/** Picks one Eats-list food for the missing macro without doubling any already-covered macro. */
export async function pickComplement(
  userId: string, need: "fat" | "carbs", eats: string[], used: Set<string>, covered: Set<Role>,
  profile: ConstraintProfile, ports: ComposePorts, allowedOnly = false,
): Promise<FoodHit | null> {
  const role: Role = need === "fat" ? "fat" : "carb";
  const usedHeads = new Set([...used].map(headOf));
  for (const name of complementOrder(eats, need).slice(0, COMPLEMENT_TRIES)) {
    if (used.has(name.toLowerCase()) || usedHeads.has(headOf(name))) continue;
    const [hit] = (await ports.searchFoods(userId, name, allowedOnly ? EATS_ROW_SEARCH : 1))
      .filter((row) => usableHit(row) && (!allowedOnly || isEatsRow(row, name)));
    if (!hit || used.has(hit.name.toLowerCase()) || usedHeads.has(headOf(hit.name))) continue;
    if (roleOf(hit) !== role || [...macroSources(hit)].some((m) => m !== role && covered.has(m))) continue;
    const verdict = hitVerdict(hit, profile, null);
    if (verdict !== "blocked" && (!allowedOnly || verdict === "allowed")) return hit;
  }
  return null;
}
