/** Maps eaten foods to universe ids or normalized name families for taste history. Pure. */
import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { UNIVERSE, universeEntry } from "@/lib/foods/universe/manifest";
import { byCode } from "@/lib/meals/parts";

export { componentFoodKey, FOOD_KEY_MAX, parseFoodKey, type ParsedFoodKey } from "@/lib/meals/food-key";

export type TasteMatch = "universe" | "family";
export type TasteIdentity = { key: string; name: string; match: TasteMatch };
type FoodFacts = { foodDbId?: string | null; srCode?: number | null; name?: string | null };

export const exactName = (name: string): string =>
  (name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const BY_FDC = new Map<number, string>();
const BY_NAME = new Map<string, string>();
for (const entry of [...UNIVERSE].sort((a, b) => byCode(a.id, b.id))) {
  if (!BY_FDC.has(entry.fdcId)) BY_FDC.set(entry.fdcId, entry.id);
  const row = dbFood(entry.id);
  for (const name of [row?.name, row?.sr]) {
    const key = name ? exactName(name) : "";
    if (key && !BY_NAME.has(key)) BY_NAME.set(key, entry.id);
  }
}

function universeIdentity(id: string | null | undefined): TasteIdentity | null {
  if (!id || !universeEntry(id)) return null;
  const row = dbFood(id);
  return row ? { key: `u:${id}`, name: row.name, match: "universe" } : null;
}

export const universeById = (id: string | null | undefined) => universeIdentity(id);
export const universeBySrCode = (fdcId: number | null | undefined) =>
  universeIdentity(typeof fdcId === "number" ? BY_FDC.get(fdcId) : undefined);
export const universeByName = (name: string | null | undefined) =>
  universeIdentity(name ? BY_NAME.get(exactName(name)) : undefined);

export function familyIdentity(name: string | null | undefined): TasteIdentity | null {
  const family = baseFoodName(name ?? "");
  return family ? { key: `f:${family}`, name: (name ?? "").trim(), match: "family" } : null;
}

export function identityOf(facts: FoodFacts): TasteIdentity | null {
  return universeById(facts.foodDbId) ?? universeBySrCode(facts.srCode)
    ?? universeByName(facts.name) ?? familyIdentity(facts.name);
}

export function countableIdentity(identity: TasteIdentity): boolean {
  return identity.match !== "universe" || universeEntry(identity.key.slice(2))?.countable !== false;
}
