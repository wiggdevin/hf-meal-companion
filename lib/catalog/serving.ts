/** Serving-aware food line reader and per-account portion memo. */
import { currentAccountOrNull, onAccountGone } from "@/lib/device/account";
import { dbFood, FOOD_DB, portionsFor, type DbFood } from "@/lib/food-db";
import { foodKcalPerUnit, UNIT_LABELS, type Food } from "@/lib/foods";
import { kcalPer100Label, NO_NUTRITION_LABEL, unitGrams } from "@/lib/foods/display";
import { macroKcal } from "@/lib/scaling";

export type Portion = { id: string | null; label: string; grams: number; kcal: number | null };
export type Per100 = { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null };
export type Serving = { portions: Portion[]; defaultPortion: Portion | null; kcalPer100g: number | null; per100g: Per100 | null; per100Unit?: "g" | "ml" };
export type ServingRow = { offline: boolean; offlineFoodId?: string; offlineSource?: "db" | "mine" };

const NONE: Serving = { portions: [], defaultPortion: null, kcalPer100g: null, per100g: null };
const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const asPortion = (value: unknown): Portion | null => {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>, label = typeof r.label === "string" ? r.label.trim() : "", grams = finite(r.grams);
  if (!label || grams === null || grams <= 0) return null;
  return { id: typeof r.id === "string" ? r.id : typeof r.id === "number" ? String(r.id) : null, label, grams, kcal: finite(r.kcal) };
};
const asPer100 = (value: unknown): Per100 | null => {
  if (!value || typeof value !== "object" || !("kcal" in value)) return null;
  const r = value as Record<string, unknown>;
  return { kcal: finite(r.kcal), protein: finite(r.protein), carbs: finite(r.carbs), fat: finite(r.fat) };
};

export function servingOf(source: unknown): Serving {
  if (!source || typeof source !== "object") return NONE;
  const r = source as Record<string, unknown>;
  const list = Array.isArray(r.servingPortions) ? r.servingPortions : Array.isArray(r.portions) ? r.portions : [];
  const per100g = asPer100(r.simplePer100g) ?? asPer100(r.per100g);
  return { portions: list.map(asPortion).filter((p): p is Portion => p !== null), defaultPortion: asPortion(r.defaultPortion), kcalPer100g: finite(r.kcalPer100g) ?? per100g?.kcal ?? null, per100g };
}
export const kcalFor = (grams: number, kcalPer100g: number | null) => (kcalPer100g === null ? null : Math.round((grams * kcalPer100g) / 100));
export const formatGrams = (grams: number) => `${grams >= 10 ? Math.round(grams) : Math.round(grams * 10) / 10} g`;
export const shortLabel = (label: string) => label.trim().replace(/\btablespoons?\b/gi, "tbsp").replace(/\bteaspoons?\b/gi, "tsp");
export const labelHasGrams = (label: string) => /\d\s?(g|ml)\b/i.test(label);
export const portionName = (p: Pick<Portion, "label" | "grams">) => { const l = shortLabel(p.label); return p.grams > 0 && !labelHasGrams(l) ? `${l} (${formatGrams(p.grams)})` : l; };

export function servingOfDbFood(food: DbFood): Serving {
  const kcalPer100g = food.per100g.kcal > 0 ? food.per100g.kcal : Math.round(macroKcal({ protein: food.per100g.protein, carbs: food.per100g.carbs, fat: food.per100g.fat }));
  const own = new Set(food.portions.filter((p) => p.grams > 0).map((p) => p.label.toLowerCase()));
  const real = portionsFor(food).filter((p) => own.has(p.label.toLowerCase())).map((p): Portion => ({ id: null, label: p.label, grams: p.grams, kcal: kcalFor(p.grams, kcalPer100g) }));
  return { portions: [...real, { id: null, label: "100 g", grams: 100, kcal: kcalPer100g }], defaultPortion: real[0] ?? null, kcalPer100g, per100g: { kcal: kcalPer100g, protein: food.per100g.protein, carbs: food.per100g.carbs, fat: food.per100g.fat } };
}
export function servingOfFood(food: Pick<Food, "name" | "unit" | "perUnit" | "kcalPerUnit" | "nutritionUnknown">): Serving {
  const perUnit = foodKcalPerUnit(food);
  if (!Number.isFinite(perUnit) || perUnit < 0 || (perUnit === 0 && food.nutritionUnknown)) return NONE;
  const grams = unitGrams(food);
  if (food.unit === "g" || food.unit === "ml") {
    const kcalPer100g = Math.round(perUnit * 100);
    return { ...NONE, kcalPer100g, per100Unit: food.unit, portions: [{ id: null, label: `100 ${food.unit}`, grams: 100, kcal: kcalPer100g }] };
  }
  const portion: Portion = { id: null, label: `1 ${UNIT_LABELS[food.unit]}`, grams: grams ?? 0, kcal: Math.round(perUnit) };
  return { ...NONE, defaultPortion: portion, portions: [portion], kcalPer100g: grams ? Math.round((perUnit * 100) / grams) : null };
}
export function servingLine(serving: Serving): string | null {
  const p = serving.defaultPortion;
  if (p) { const k = p.kcal ?? (p.grams > 0 ? kcalFor(p.grams, serving.kcalPer100g) : null); return k === null ? portionName(p) : `${portionName(p)} · ${k} kcal`; }
  return serving.kcalPer100g === null ? null : `100 ${serving.per100Unit ?? "g"} · ${Math.round(serving.kcalPer100g)} kcal`;
}
export function rowServing(row: ServingRow, mine: Record<string, Food> = {}): Serving {
  const sent = servingOf(row);
  if (sent.defaultPortion || sent.kcalPer100g !== null || !row.offline || !row.offlineFoodId) return sent;
  const own = row.offlineSource === "mine" ? mine[row.offlineFoodId] : undefined;
  const db = row.offlineSource === "mine" ? undefined : dbFood(row.offlineFoodId);
  return own ? servingOfFood(own) : db ? servingOfDbFood(db) : sent;
}
export function rowServingLine(row: ServingRow, mine: Record<string, Food> = {}): string | null {
  const own = row.offline && row.offlineSource === "mine" && row.offlineFoodId ? mine[row.offlineFoodId] : undefined;
  return own && kcalPer100Label(own) === NO_NUTRITION_LABEL ? NO_NUTRITION_LABEL : servingLine(rowServing(row, mine));
}
export const portionPill = (p: Pick<Portion, "label" | "grams" | "kcal">) =>
  [shortLabel(p.label), ...(p.grams > 0 && !labelHasGrams(p.label) ? [formatGrams(p.grams)] : []), ...(p.kcal !== null ? [`${p.kcal} kcal`] : [])].join(" · ");

const remembered = new Map<string, Pick<Portion, "label" | "grams">>();
let rememberedFor: string | null = null, byName: Map<string, DbFood> | null = null;
const key = (name: string) => name.trim().toLocaleLowerCase();
const memo = () => { const owner = currentAccountOrNull()?.userId ?? null; if (owner !== rememberedFor) { remembered.clear(); rememberedFor = owner; } return remembered; };
export const forgetPortions = () => { remembered.clear(); rememberedFor = null; };
onAccountGone(forgetPortions);
export const rememberPortion = (name: string, p: Pick<Portion, "label" | "grams"> | null) => { if (p && p.grams > 0 && !/^100 (g|ml)$/i.test(p.label)) memo().set(key(name), p); };
export const bundledFoodNamed = (name: string) => (byName ??= new Map(FOOD_DB.map((f) => [key(f.name), f]))).get(key(name));
export function portionForName(name: string, bundled: (n: string) => DbFood | undefined = bundledFoodNamed) {
  const known = memo().get(key(name));
  if (known) return known;
  const food = bundled(name);
  return food ? servingOfDbFood(food).defaultPortion : null;
}
