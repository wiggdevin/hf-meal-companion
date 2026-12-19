/** Maps Open Food Facts products to `RevisionDraft` (null != 0; rejects empty nutrition; scans ingredients). */
import type { OffNutriments, OffProduct } from "@/lib/catalog/off";
import { policyCategoriesFor } from "@/lib/catalog/category-map";
import { NUTRIENT_CODES, type NutrientCode } from "@/lib/nutrients/codes";

export type RevisionDraft = {
  description: string; brand: string | null; qualityClass: "crowd" | "label"; per100g: Record<NutrientCode, number | null>;
  portions: { description: string; gramWeight: number }[]; ingredients: { seq: number; name: string; allergenTags: string[] }[];
  ingredientsText: string | null; qualityFlags: string[]; category: string | null; policyCategories: string[]; sourceId: string; publishedAt: string;
};

export const emptyPer100g = () => Object.fromEntries(NUTRIENT_CODES.map((code) => [code, null])) as Record<NutrientCode, number | null>;
export const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const num = (v: number | string | undefined) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const parsed = typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

const OFF_DIRECT: [NutrientCode, string, number][] = [
  ["protein", "proteins_100g", 1], ["carbohydrate", "carbohydrates_100g", 1], ["fat_total", "fat_100g", 1], ["fiber_total", "fiber_100g", 1],
  ["sugars_total", "sugars_100g", 1], ["saturated_fat", "saturated-fat_100g", 1], ["cholesterol", "cholesterol_100g", 1000], ["potassium", "potassium_100g", 1000],
  ["calcium", "calcium_100g", 1000], ["iron", "iron_100g", 1000], ["magnesium", "magnesium_100g", 1000], ["zinc", "zinc_100g", 1000],
  ["vitamin_c", "vitamin-c_100g", 1000], ["vitamin_d", "vitamin-d_100g", 1_000_000], ["vitamin_b12", "vitamin-b12_100g", 1_000_000],
  ["folate_dfe", "folates_100g", 1_000_000], ["vitamin_a_rae", "vitamin-a_100g", 1_000_000],
];
const TAG_ALIASES: Record<string, string | readonly string[]> = {
  milk: "dairy", lactose: "dairy", barley: "gluten", rye: "gluten", "en:milk": "dairy", "en:gluten": "gluten",
  spelt: ["wheat", "gluten"], kamut: ["wheat", "gluten"], triticale: ["wheat", "gluten"], einkorn: ["wheat", "gluten"], farro: ["wheat", "gluten"],
  almond: "tree-nut", almonds: "tree-nut", cashew: "tree-nut", cashews: "tree-nut", walnut: "tree-nut", walnuts: "tree-nut",
  pecan: "tree-nut", pecans: "tree-nut", pistachio: "tree-nut", pistachios: "tree-nut", hazelnut: "tree-nut", hazelnuts: "tree-nut",
  filbert: "tree-nut", filberts: "tree-nut", macadamia: "tree-nut", macadamias: "tree-nut", "macadamia-nuts": "tree-nut",
  "brazil-nut": "tree-nut", "brazil-nuts": "tree-nut", "pine-nut": "tree-nut", "pine-nuts": "tree-nut",
};
const GLUTEN = /\b(gluten|wheat|barley|rye|spelt|semolina|farro|malt extract)\b/i;
const GLUTEN_OK = /\b(gluten[- ]free|rice noodles|corn tortilla|buckwheat|quinoa)\b/i;
const DAIRY = /\b(milk|whey|casein|caseinate|lactose|cheese|yogurt|cream|butterfat|ghee)\b/i;
const DAIRY_OK = /\b(almond milk|oat milk|soy milk|rice milk|coconut milk|coconut cream|peanut butter|almond butter|cashew butter|sunflower seed butter|cocoa butter|shea butter)\b/i;

function readNutriments(n: OffNutriments) {
  const per100g = emptyPer100g(), flags: string[] = [];
  for (const [code, key, factor] of OFF_DIRECT) { const v = num(n[key]); if (v !== null) per100g[code] = round4(v * factor); }
  const kcal = num(n["energy-kcal_100g"]), kj = num(n.energy_100g);
  if (kcal !== null) per100g.energy_kcal = round4(kcal);
  else if (kj !== null) { per100g.energy_kcal = round4(kj * 0.239); flags.push("off_energy_from_kj"); }
  const sodium = num(n.sodium_100g), salt = num(n.salt_100g);
  if (sodium !== null) per100g.sodium = round4(sodium * 1000);
  else if (salt !== null) { per100g.sodium = round4((salt / 2.5) * 1000); flags.push("sodium_from_salt"); }
  if (per100g.folate_dfe !== null) flags.push("folate_not_dfe");
  if (per100g.vitamin_a_rae !== null) flags.push("vitamin_a_not_rae");
  return { per100g, flags };
}

export function atwaterKcal(p: Record<NutrientCode, number | null>) {
  const { protein, carbohydrate, fat_total: fat, fiber_total: fiber } = p;
  if (protein === null || carbohydrate === null || fat === null) return { kcal: null, complete: false };
  return { kcal: Math.round(4 * protein + 4 * (fiber === null ? carbohydrate : Math.max(carbohydrate - fiber, 0)) + 9 * fat), complete: true };
}
export const energyFlags = (reported: number | null, calc: number | null) =>
  calc === null ? ["atwater_incomplete"] : reported !== null && Math.abs(calc - reported) / Math.max(reported, 1) > 0.1 ? ["energy_mismatch"] : [];
export const hasCoreNutrition = (p: Record<NutrientCode, number | null>) =>
  p.energy_kcal !== null || p.protein !== null || p.carbohydrate !== null || p.fat_total !== null;

export function splitIngredients(text: string | null): string[] {
  if (!text) return [];
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) { parts.push(current); current = ""; } else current += ch;
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean).slice(0, 60);
}

export const scanAllergens = (text: string) => [
  ...(GLUTEN.test(text) && !GLUTEN_OK.test(text) ? ["gluten"] : []),
  ...(DAIRY.test(text) && !DAIRY_OK.test(text) ? ["dairy"] : []),
  ...(/\bapple/i.test(text) ? ["apple"] : []),
];

export function mapAllergenTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const mapped = TAG_ALIASES[raw.includes(":") ? raw.slice(raw.indexOf(":") + 1) : raw] ?? (raw.includes(":") ? raw.slice(raw.indexOf(":") + 1) : raw);
    for (const one of Array.isArray(mapped) ? mapped : [mapped]) if (one && !out.includes(one)) out.push(one);
  }
  return out;
}

export function ingredientRows(ingredientsText: string | null, declaredTags: string[]) {
  const rows: RevisionDraft["ingredients"] = [], flags: string[] = [];
  if (declaredTags.length) { rows.push({ seq: 0, name: `Contains: ${declaredTags.join(", ")}`, allergenTags: declaredTags }); flags.push("allergens_from_tags"); }
  const textRows = splitIngredients(ingredientsText).map((name, i) => ({ seq: i + 1, name, allergenTags: scanAllergens(name) }));
  rows.push(...textRows);
  if (!declaredTags.length && textRows.length && !textRows.some((r) => r.allergenTags.length)) flags.push("allergens_text_unconfirmed");
  return { rows, flags };
}

export const deriveCategory = (text: string | null | undefined) => (text && /honey|sugar|syrup|agave|jam|jelly|preserve|marmalade/i.test(text) ? "simple_sugars" : null);
export const mapCategory = (tags: readonly string[] | undefined) => (tags?.length ? deriveCategory(tags.map((t) => (t.includes(":") ? t.slice(t.indexOf(":") + 1) : t)).join(" ")) : null);
export const draftPolicyCategories = (description: string, category: string | null) => policyCategoriesFor({ description, category });

export function finalizeRevisionDraft(base: Omit<RevisionDraft, "qualityFlags" | "policyCategories" | "sourceId">, extraFlags: string[]): RevisionDraft | { reject: string } {
  if (!hasCoreNutrition(base.per100g)) return { reject: "no_nutrition" };
  const atwater = atwaterKcal(base.per100g);
  base.per100g.energy_kcal_calc = atwater.kcal;
  const flags = [...extraFlags, ...(atwater.complete && base.per100g.fiber_total === null ? ["carb_basis_total"] : []), ...energyFlags(base.per100g.energy_kcal, atwater.kcal)];
  return { ...base, qualityFlags: [...new Set(flags)], policyCategories: draftPolicyCategories(base.description, base.category), sourceId: "" };
}

export function offToRevision(p: OffProduct, fetchedAt: string): RevisionDraft | { reject: string } {
  const { per100g, flags } = readNutriments(p.nutriments ?? {});
  const declared = mapAllergenTags([...(p.allergens_tags ?? []), ...(p.traces_tags ?? [])]);
  const withGluten = declared.includes("wheat") && !declared.includes("gluten") ? [...declared, "gluten"] : declared;
  const ingredientsText = p.ingredients_text?.trim() || null;
  const { rows, flags: rowFlags } = ingredientRows(ingredientsText, withGluten);
  const servingGrams = num(p.serving_quantity), brand = (p.brands ?? "").split(",")[0]?.trim() || null;
  return finalizeRevisionDraft({
    description: p.product_name?.trim() || brand || "Scanned product", brand, qualityClass: "crowd", per100g,
    portions: servingGrams !== null && servingGrams > 0 ? [{ description: p.serving_size?.trim() || `${servingGrams} g`, gramWeight: round4(servingGrams) }] : [],
    ingredients: rows, ingredientsText, category: mapCategory(p.categories_tags), publishedAt: fetchedAt,
  }, [...flags, ...rowFlags]);
}
