/** Bundled USDA SR Legacy / label foods database and offline token/subsequence search. */
import raw from "./food-db.json";
import { foodKcalPerUnit, type Food } from "./foods";
import { buildPortions, type Portion } from "./foods/portions";
import { accountUnitGrams } from "./foods/unit-grams";
import { macroKcal } from "./scaling";
import type { LoggedFood, Macros } from "./types";
export type DbPortion = { label: string; grams: number; isDefault?: true };
export type DbFood = {
  id: string; name: string; category: string; sr: string; fdcId?: number; srCategory?: string | null;
  per100g: { kcal: number; protein: number; carbs: number; fat: number; fiber: number };
  portions: DbPortion[]; servingOnly?: true; perServing?: Macros;
};
export type SearchHit = {
  id: string; name: string; source: "db" | "mine"; score: number; kcalPer100g: number | null;
  per100g: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null } | null;
  portions: Portion[]; defaultPortion: Portion | null; servingOnly?: true; perServing?: Macros;
};
// Strip legacy static `flags`; policy verdicts come only from the account's own rules.
export const FOOD_DB: DbFood[] = (raw as (DbFood & { flags?: unknown })[]).map(({ flags: _legacy, ...food }) => { void _legacy; return food; });
const BY_ID = new Map(FOOD_DB.map((f) => [f.id, f]));
const GRAMS_PER_OZ = 28.35;
const LEGACY_UNIT_GRAMS: Record<string, number> = { oz: GRAMS_PER_OZ, cup: 240, tbsp: 15, tsp: 5, whole: 100, pouch: 99, can: 140, g: 1, ml: 1 };
const r1 = (n: number) => Math.round(n * 10) / 10;
export const dbFood = (id: string): DbFood | undefined => BY_ID.get(id);
function portionRank(label: string): number {
  const l = label.toLowerCase();
  let r = 0;
  if (/\b(medium|tbsp|tablespoon)\b/.test(l)) r -= 4;
  if (/\b(tsp|teaspoon)\b/.test(l)) r -= 3;
  if (/\b(large|small|slice|piece|each|unit|cup|oz|scoop|egg)\b/.test(l)) r -= 2;
  if (/^1 /.test(l)) r -= 1;
  if (/mashed|pureed|chopped|diced|sliced|shredded|yield|nlea|about|approx/.test(l)) r += 3;
  return r * 100 + Math.min(l.length, 60);
}
function ownPortions(food: DbFood): DbPortion[] {
  const ranked = food.portions.filter((p) => p.grams > 0).sort((a, b) => portionRank(a.label) - portionRank(b.label));
  const first = ranked.findIndex((p) => p.isDefault);
  if (first > 0) ranked.unshift(...ranked.splice(first, 1));
  return ranked.slice(0, 4).map((p) => ({ label: p.label, grams: p.grams }));
}
export function portionsFor(food: DbFood): DbPortion[] {
  const own = ownPortions(food), seen = new Set(own.map((p) => p.label.toLowerCase()));
  return [...own, ...[{ label: "1 oz", grams: GRAMS_PER_OZ }, { label: "100 g", grams: 100 }].filter((p) => !seen.has(p.label.toLowerCase()))];
}
const storedKcal = (food: DbFood): number | null => Number.isFinite(food.per100g.kcal) && food.per100g.kcal >= 0 ? food.per100g.kcal : null;
const kcalPer100gFor = (food: DbFood): number =>
  storedKcal(food) ?? macroKcal({ protein: food.per100g.protein, carbs: food.per100g.carbs, fat: food.per100g.fat });
function servingDataFor(food: DbFood) {
  const kcalPer100g = kcalPer100gFor(food);
  const { portions, defaultPortion } = buildPortions(ownPortions(food).map((p, i) => ({ id: null, label: p.label, grams: p.grams, isDefault: i === 0 })), kcalPer100g);
  return { kcalPer100g, per100g: { kcal: kcalPer100g, protein: food.per100g.protein, carbs: food.per100g.carbs, fat: food.per100g.fat }, portions, defaultPortion };
}
export function macrosForGrams(food: DbFood, grams: number): Macros {
  const k = grams / 100, protein = r1(food.per100g.protein * k), carbs = r1(food.per100g.carbs * k), fat = r1(food.per100g.fat * k);
  const stored = storedKcal(food);
  return { protein, carbs, fat, kcal: stored !== null ? Math.round(stored * k) : macroKcal({ protein, carbs, fat }) };
}
const ownServing = (food: DbFood, portion: DbPortion): void => {
  if (portion.label !== food.portions[0]?.label) {
    throw new Error(`${food.name} has no known weight; count it in "${food.portions[0]?.label}" (logPortionsFor)`);
  }
};
export const logPortionsFor = (food: DbFood): DbPortion[] => food.servingOnly ? [{ label: food.portions[0].label, grams: 0 }] : portionsFor(food);
export function macrosForPortion(food: DbFood, portion: DbPortion, qty: number): Macros {
  if (!food.servingOnly) return macrosForGrams(food, portion.grams * qty);
  ownServing(food, portion);
  const unit = food.perServing;
  if (!unit) throw new Error(`${food.name} carries no per-serving macros`);
  return { protein: r1(unit.protein * qty), carbs: r1(unit.carbs * qty), fat: r1(unit.fat * qty), kcal: Math.round(unit.kcal * qty) };
}
export function gramsForDbPortion(food: DbFood, portion: DbPortion, qty: number): number | null {
  if (!food.servingOnly) return Math.round(portion.grams * qty * 100) / 100;
  ownServing(food, portion);
  return null;
}
export const loggedFoodFor = (food: DbFood, portion: DbPortion, qty: number, extra: { id: string; at: string }): LoggedFood => ({
  id: extra.id, foodId: food.id, name: food.name, portionLabel: portion.label, qty,
  grams: gramsForDbPortion(food, portion, qty) ?? 0, macros: macrosForPortion(food, portion, qty), at: extra.at,
});
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9%/&' ]+/g, " ").split(/\s+/).filter(Boolean);
const subsequence = (q: string, word: string): boolean => {
  let i = 0; for (const ch of word) if (ch === q[i] && ++i === q.length) return true; return i === q.length;
};
const pluralForms = (q: string): string[] => [
  q, ...(q.endsWith("es") && q.length > 4 ? [q.slice(0, -2)] : []), ...(q.endsWith("s") && !q.endsWith("ss") && q.length > 2 ? [q.slice(0, -1)] : []),
];
const scoreTokenAgainst = (q: string, words: string[], joined: string): number =>
  words.some((w) => w === q) ? 10 : words.some((w) => w.startsWith(q)) ? 6
    : joined.includes(q) ? 4 : q.length >= 3 && words.some((w) => subsequence(q, w)) ? 2 : 0;
function scoreName(query: string[], name: string): number {
  const words = tokens(name), joined = words.join(" ");
  let score = 0;
  for (const q of query) {
    const best = Math.max(...pluralForms(q).map((form) => scoreTokenAgainst(form, words, joined)));
    if (best === 0) return 0;
    score += best;
  }
  return score * 100 - Math.min(joined.length, 80);
}
export function searchFoods(query: string, mine: Record<string, Food> = {}, limit = 12): SearchHit[] {
  const q = tokens(query);
  if (!q.length) return [];
  const hits: SearchHit[] = [];
  for (const f of Object.values(mine)) {
    if (f.status !== "eats") continue;
    const s = scoreName(q, f.name);
    if (s <= 0) continue;
    const db = mineAsDb(f);
    hits.push({ id: f.id, name: f.name, source: "mine", score: s + 50, ...servingDataFor(db), ...(db.servingOnly ? { servingOnly: true as const, perServing: db.perServing } : {}) });
  }
  for (const f of FOOD_DB) {
    const s = scoreName(q, f.name);
    if (s > 0) hits.push({ id: f.id, name: f.name, source: "db", score: s, ...servingDataFor(f) });
  }
  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
export function mineAsDb(f: Food): DbFood {
  const known = accountUnitGrams(f), grams = known ?? LEGACY_UNIT_GRAMS[f.unit] ?? 100, scale = 100 / grams;
  return {
    id: f.id, name: f.name, category: f.role, sr: "their list",
    per100g: { protein: f.perUnit.protein * scale, carbs: f.perUnit.carbs * scale, fat: f.perUnit.fat * scale, kcal: foodKcalPerUnit(f) * scale, fiber: 0 },
    portions: [{ label: `1 ${f.unit === "whole" ? "each" : f.unit}`, grams }],
    ...(known === null ? { servingOnly: true as const, perServing: { ...f.perUnit, kcal: foodKcalPerUnit(f) } } : {}),
  };
}
