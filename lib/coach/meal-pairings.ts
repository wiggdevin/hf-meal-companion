import { splitWish } from "@/lib/coach/wish-negation";
import type { MealType } from "@/lib/coach/meal-type";
import { PAIRING_FAMILIES, GENERIC_SIDES, type PairingFamily, type Sides } from "@/lib/meals/data/pairings";

export { PAIRING_FAMILIES, GENERIC_SIDES, type PairingFamily, type Sides };

export function pairingFamily(name: string): PairingFamily | null {
  const lower = name.toLowerCase();
  return PAIRING_FAMILIES.find((family) => family.match.test(lower)) ?? null;
}

export function familyKey(name: string): string {
  const lower = name.toLowerCase();
  const matched = pairingFamily(lower)?.match.exec(lower)?.[0].split(/\s+/)[0];
  const head = matched ?? lower.split(",")[0].trim().replace(/\s+/g, " ");
  return head.replace(/(?<=[a-z]{3})(?<![su])(?:es|s)$/, "");
}

export function sidesFor(name: string, template: "breakfast" | "main" | "snack"): Sides {
  const family = pairingFamily(name);
  return family?.[template] ?? (template === "snack" ? family?.breakfast : undefined) ?? GENERIC_SIDES[template];
}

export function anchorSuitability(
  name: string, type: MealType, wish: string | null | undefined, untimed = false,
): 0 | 1 | 2 {
  const family = pairingFamily(name);
  const words = splitWish(wish).positive;
  if (family && words && family.match.test(words)) return 2;
  if (!family) return 1;
  if (untimed) return family.never.length === 0 ? 2 : 1;
  if (family.never.includes(type)) return 0;
  return family.usual.includes(type) || type === "other" ? 2 : 1;
}

const keywordCache = new Map<string, RegExp>();
export function namesSide(name: string, word: string): boolean {
  let pattern = keywordCache.get(word);
  if (!pattern) {
    pattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
    keywordCache.set(word, pattern);
  }
  return pattern.test(name);
}

export const pairingRank = (name: string, words: readonly string[]) =>
  words.findIndex((word) => namesSide(name, word));
