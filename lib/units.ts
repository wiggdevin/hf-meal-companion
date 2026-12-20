/** Pure unit-to-gram conversion and per-100 g nutrient code mapping. */
import { FOOD_DB, type DbFood, type DbPortion } from "./food-db";
import type { Food, FoodUnit } from "./foods";
import type { NutrientCode } from "./nutrients/codes";
const DIMENSIONAL: Partial<Record<FoodUnit, number>> = { g: 1, oz: 28.3495 };
const KCAL_PER_G = { protein: 4, carbohydrate: 4, fat: 9 } as const;
const LIQUID_DENSITY: Readonly<Record<string, number>> = Object.freeze({
  ...Object.fromEntries([
    "olive oil", "extra virgin olive oil", "avocado oil", "coconut oil", "canola oil",
    "vegetable oil", "sesame oil", "sunflower oil", "peanut oil", "ghee",
  ].map((n) => [n, 0.92])),
  honey: 1.42, "maple syrup": 1.32, "syrup, maple": 1.32,
  ...Object.fromEntries([
    "milk", "whole milk", "milk, whole", "2% milk", "milk, 2%", "1% milk",
    "skim milk", "milk, skim", "nonfat milk", "low-fat milk",
  ].map((n) => [n, 1.03])),
  ...Object.fromEntries([
    "heavy cream", "almond milk", "almond milk, unsweetened", "milk, almond",
    "oat milk", "oat milk (barista style)", "soy milk", "soy milk, unsweetened",
    "coconut milk beverage", "water", "sparkling water", "coffee", "coffee, black",
    "coffee, brewed", "black coffee", "espresso", "tea", "tea, black", "tea, brewed",
    "black tea", "green tea", "chicken broth",
  ].map((n) => [n, 1.0])),
});
const NAME_TO_DB: Record<string, string> = {
  "chicken breast, cooked": "chicken-breast-roasted", "sirloin steak, cooked": "sirloin-steak-broiled",
  "ahi tuna, cooked": "tuna-yellowfin-cooked", "canned albacore, drained": "albacore-tuna-canned-in-water",
  "eggs, large": "egg-whole-large", "white potato, peeled & boiled": "potato-boiled-peeled",
  "sweet potato, peeled & cooked": "sweet-potato-baked", "butternut squash, roasted": "butternut-squash-baked",
  "banana, medium": "banana", "melon (cantaloupe)": "cantaloupe", "avocado mayo": "avocado-mayo-primal",
  "salmon, cooked": "salmon-atlantic-farmed-cooked", "canned salmon, drained": "canned-salmon-pink",
  "cod / white fish, cooked": "cod-cooked", "scallops, cooked": "scallops-raw",
  "sardines, canned": "sardines-canned-in-oil", "pork tenderloin, cooked": "pork-tenderloin-roasted",
  "lamb loin, cooked, trimmed": "lamb-chop-broiled", "egg whites": "egg-white", "pear, peeled, medium": "pear",
  "pumpkin purée": "pumpkin-canned", "cassava / yuca, cooked": "cassava-raw", "rice cake, plain": "rice-cake",
  "fruit pouch, pear or banana base": "fruit-pouch", "sunflower butter": "sunflower-seed-butter", "olives, ripe": "olives-black",
};
const DIRECT_GRAMS: Record<string, Partial<Record<FoodUnit, number>>> = {
  "mct oil": { tbsp: 14 }, "duck fat": { tbsp: 12.8 },
};
// Lazy init avoids the circular init order with lib/food-db.ts.
let byId: Map<string, DbFood> | null = null;
let byName: Map<string, DbFood> | null = null;
const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const round1 = (n: number) => Math.round(n * 10) / 10;
export const gramsPerMl = (name: string): number | null =>
  LIQUID_DENSITY[name.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
function dbRowForName(name: string): DbFood | null {
  byId ??= new Map(FOOD_DB.map((f) => [f.id, f]));
  byName ??= new Map(FOOD_DB.map((f) => [f.name.toLowerCase(), f]));
  const key = name.trim().toLowerCase();
  const aliased = NAME_TO_DB[key];
  return aliased ? byId.get(aliased) ?? null : byName.get(key) ?? byId.get(slugify(key)) ?? null;
}
const CUP_RE = /^(1|0?\.5)\s+cup\b/;
const TBSP_RE = /^1\s+(tbsp|tablespoon)\b/;
const TSP_RE = /^1\s+(tsp|teaspoon)\b/;
const PREP_RE = /mashed|pureed|puree|yield/;
const MEASURE_WORD = /^(cup|cups|tbsp|tablespoon|tsp|teaspoon|oz|ounce|g|gram|ml|nlea|fl)\b/;
const lowerPortions = (portions: DbPortion[]) => portions.map((p) => ({ label: p.label.toLowerCase().trim(), grams: p.grams }));
function cupGrams(portions: DbPortion[]): number | null {
  const rank = (l: string) => (/^1 cup$/.test(l) ? 0 : /cubes|pieces|chunks/.test(l) ? 1 : /diced|slices|sliced/.test(l) ? 2 : 3);
  const first = lowerPortions(portions).filter((p) => CUP_RE.test(p.label) && !PREP_RE.test(p.label))
    .sort((a, b) => rank(a.label) - rank(b.label))[0];
  return first ? (/^0?\.5/.test(first.label) ? first.grams * 2 : first.grams) : null;
}
function spoonGrams(portions: DbPortion[], unit: "tbsp" | "tsp"): number | null {
  const lower = lowerPortions(portions);
  const tbsp = lower.find((p) => TBSP_RE.test(p.label));
  const tsp = lower.find((p) => TSP_RE.test(p.label));
  const cup = cupGrams(portions);
  return unit === "tbsp"
    ? tbsp?.grams ?? (tsp ? tsp.grams * 3 : cup === null ? null : cup / 16)
    : tsp?.grams ?? (tbsp ? tbsp.grams / 3 : cup === null ? null : cup / 48);
}
function wholeGrams(name: string, portions: DbPortion[]): number | null {
  const lower = lowerPortions(portions);
  const n = name.toLowerCase();
  for (const size of ["medium", "large", "small"]) {
    if (!n.includes(size)) continue;
    const hit = lower.find((p) => new RegExp(`^1\\s+${size}\\b`).test(p.label));
    if (hit) return hit.grams;
  }
  return lower.find((p) => { const m = /^1\s+([a-z]+)/.exec(p.label); return m !== null && !MEASURE_WORD.test(m[1]); })?.grams ?? null;
}
export function gramsPerUnit(name: string, unit: FoodUnit): number | null {
  const fixed = DIMENSIONAL[unit];
  if (fixed !== undefined) return fixed;
  if (unit === "ml") return gramsPerMl(name);
  const direct = DIRECT_GRAMS[name.trim().toLowerCase()]?.[unit];
  if (direct !== undefined) return direct;
  const row = dbRowForName(name);
  if (!row) return null;
  if (unit === "cup") return cupGrams(row.portions);
  if (unit === "tbsp" || unit === "tsp") return spoonGrams(row.portions, unit);
  if (unit === "whole") return wholeGrams(name, row.portions);
  if (unit === "pouch" || unit === "can") {
    return row.portions.find((p) => new RegExp(`^1\\s+${unit}\\b`).test(p.label.toLowerCase().trim()))?.grams ?? null;
  }
  return null;
}
export function perUnitTo100g(
  perUnit: Food["perUnit"], gramsPerUnit: number, kcalPerUnit?: number,
): Partial<Record<NutrientCode, number>> {
  if (!(gramsPerUnit > 0)) throw new Error("gramsPerUnit must be greater than zero");
  const k = 100 / gramsPerUnit;
  const protein = round1(perUnit.protein * k);
  const carbohydrate = round1(perUnit.carbs * k);
  const fat_total = round1(perUnit.fat * k);
  const measured = typeof kcalPerUnit === "number" && Number.isFinite(kcalPerUnit) && kcalPerUnit >= 0;
  const energy_kcal = Math.round(measured ? kcalPerUnit * k
    : protein * KCAL_PER_G.protein + carbohydrate * KCAL_PER_G.carbohydrate + fat_total * KCAL_PER_G.fat);
  return { protein, carbohydrate, fat_total, energy_kcal };
}
