/** Food -> plate parts and unit portion bands, cached by food signature. Pure. */
import type { Food } from "@/lib/foods";
import { portionBand, sidePartOf, type Part } from "@/lib/coach/portion-bands";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { EXTRA_FAMILIES } from "@/lib/meals/data/cuisine";
import { PAIRING_FAMILIES, type PairingFamily } from "@/lib/meals/data/pairings";
import { macroKcal } from "@/lib/scaling";

export type { Part };
export type UnitBand = { lo: number; hi: number; typical: number; grams: number | null };

const FAMILIES: readonly PairingFamily[] = [...PAIRING_FAMILIES, ...EXTRA_FAMILIES];
const SECOND_PROTEIN = new Set(["eggs", "greek yogurt", "cottage cheese", "smoked salmon"]);
const STARCHY_PROTEIN = new Set(["legumes", "dal"]);
const COOKED_PORRIDGE = /\b(?:oatmeal|porridge|congee|grits)\b.*\bcooked\b|\bcooked\b.*\b(?:oat|porridge)/;
const DENSITY: Record<Part, number> = { anchor: 1.6, protein: 1.5, starch: 1.3, veg: 0.35, fruit: 0.6, fat: 6 };
const [familyCache, partsCache, bandCache, keyCache] = [new Map<string, PairingFamily | null>(), new Map<string, Part[]>(), new Map<string, UnitBand | null>(), new Map<string, string>()];
const sig = (f: Food) => `${f.name}|${f.role}|${f.unit}|${f.perUnit.protein}|${f.perUnit.carbs}|${f.perUnit.fat}`;

function remember<T>(cache: Map<string, T>, key: string, make: () => T): T {
  if (cache.has(key)) return cache.get(key) as T;
  if (cache.size > 4000) cache.clear();
  const value = make(); cache.set(key, value); return value;
}

export const mealFamily = (name: string): PairingFamily | null =>
  remember(familyCache, name.toLowerCase(), () => FAMILIES.find((r) => r.match.test(name.toLowerCase())) ?? null);
const macroShare = (f: Food, grams: number) => { const kcal = macroKcal(f.perUnit); return kcal > 0 ? (4 * grams) / kcal : 0; };

export const partsOf = (food: Food): Part[] => remember(partsCache, sig(food), () => {
  const side = sidePartOf(food.name);
  const family = mealFamily(food.name);
  const produce = food.role !== "protein" && (side === "veg" || side === "fruit");
  const pShare = macroShare(food, food.perUnit.protein);
  if (food.role === "protein" || (!produce && (family ? pShare >= 0.18 : food.role === "carb" && pShare >= 0.25))) {
    const parts: Part[] = ["anchor"];
    if (family && SECOND_PROTEIN.has(family.key)) parts.push("protein");
    if ((family && STARCHY_PROTEIN.has(family.key)) || side === "starch" || macroShare(food, food.perUnit.carbs) >= 0.3) parts.push("starch");
    if (side === "veg") parts.push("veg");
    return parts;
  }
  if (food.role === "carb") return side === "starch" || side === "fruit" || side === "veg" ? [side] : side === "fat" && food.perUnit.fat > 0 ? ["fat"] : ["starch"];
  return ["fat"];
});

export function carriesPart(food: Food, part: Part): boolean {
  const { protein, carbs, fat } = food.perUnit;
  if (part === "anchor" || part === "protein") return protein > 0;
  return part === "starch" || part === "fruit" ? carbs > 0 : part === "fat" ? fat > 0 : macroKcal(food.perUnit) > 0;
}

/** Proteins that make the same kind of meal for the person who eats it. */
const PROTEIN_KIND: Readonly<Record<string, string>> = {
  tuna: "fish", salmon: "fish", "white fish": "fish", "smoked salmon": "fish", scallops: "shellfish", shrimp: "shellfish", crab: "shellfish",
  dal: "legumes", "greek yogurt": "yogurt", "cottage cheese": "yogurt",
};
export const proteinKind = (food: Pick<Food, "name">): string => {
  const family = mealFamily(food.name)?.key;
  return family ? PROTEIN_KIND[family] ?? family : foodKey(food);
};
export const gramsOf = (food: Food): number | null => accountUnitGrams(food);
export const unitBand = (food: Food, part: Part): UnitBand | null => remember(bandCache, `${sig(food)}|${part}`, () => {
  const band = part === "starch" && COOKED_PORRIDGE.test(food.name.toLowerCase()) ? { min: 120, typical: 240, max: 350, step: 10 } : portionBand(food.name, part);
  const grams = gramsOf(food);
  if (grams) return { lo: band.min / grams, hi: band.max / grams, typical: band.typical / grams, grams };
  const kcal = macroKcal(food.perUnit);
  if (!(kcal > 0)) return null;
  const per = DENSITY[part] / kcal;
  return { lo: band.min * per, hi: band.max * per, typical: band.typical * per, grams: null };
});

export const withinBand = (food: Food, part: Part, qty: number) => {
  const band = unitBand(food, part);
  return !!band && qty > 0 && qty <= band.hi + 1e-9 && qty >= band.lo * 0.8 - 1e-9;
};
export const displayName = (name: string) => name.split(",")[0].replace(/\s*\(.*?\)\s*/g, " ").trim().replace(/\s+/g, " ");
export const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const foodKey = (food: Pick<Food, "name">) => remember(keyCache, food.name, () => food.name.trim().toLowerCase().replace(/\s+/g, " "));
