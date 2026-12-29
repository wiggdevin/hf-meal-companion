import { labelEvidence, looksLikeCompleteList, textNames, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { FacetFoodIdentity } from "@/lib/foods/facet-keys";

export type FacetWarmFood = {
  identity: FacetFoodIdentity; name: string; brand?: string | null; ingredientsText?: string | null;
  category?: string | null; serving?: string | null; ownerUserId?: string | null;
  labelComplete?: boolean; allergenTags?: string[];
};
export type CatalogIngredientRow = { seq: number; name: string; raw_text?: string | null; allergen_tags?: string[] | null };
export type CatalogWarmRow = {
  id: number; description: string; brand: string | null; category: string | null; prep_state: string | null;
  catalog_ingredients: CatalogIngredientRow[];
  catalog_portions: { seq: number; description: string | null; is_default: boolean }[];
};
export type CompletenessText = { text: string | null; verbatim: boolean };

export function catalogIngredientsText(rows: readonly CatalogIngredientRow[]): string | null {
  return [...rows].sort((a, b) => a.seq - b.seq)
    .map((row) => row.raw_text?.trim() || row.name.trim()).filter(Boolean).join(", ") || null;
}

/** Seq 1's raw_text alone is verbatim when later rows carry no raw_text; joined fallbacks are never verbatim. */
export function completenessText(rows: readonly CatalogIngredientRow[]): CompletenessText {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);
  const verbatim = sorted[0]?.seq === 1 ? sorted[0].raw_text?.trim() : undefined;
  return verbatim && sorted.slice(1).every((row) => !row.raw_text?.trim())
    ? { text: verbatim, verbatim: true }
    : { text: catalogIngredientsText(sorted), verbatim: false };
}

/** "dairy" when only the label's own statement gives it, "Contains soy milk egg". A joined list is no label and adds nothing. */
export const statedTags = ({ text, verbatim }: CompletenessText): string[] =>
  verbatim && !textNames("dairy", text) && labelEvidence(["dairy"], text).dairy.level === "listed" ? ["dairy"] : [];

/** The same as evidence, for a reader whose tags must stay as they are: no tags at all means the food was not checked. */
export const statedEvidence = (list: CompletenessText, stored: Readonly<Record<string, StoredAllergenEvidence>> = {}) =>
  statedTags(list).length ? { ...stored, dairy: { level: "listed" as const, labelComplete: true } } : stored;

export function catalogWarmFood(row: CatalogWarmRow): FacetWarmFood {
  const portions = [...(row.catalog_portions ?? [])].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.seq - b.seq);
  const rows = row.catalog_ingredients ?? [];
  // Seq 0 is the declared-allergen line; only seq >= 1 can prove label completeness.
  const list = completenessText(rows.filter((ingredient) => ingredient.seq >= 1));
  return {
    identity: { kind: "catalog_revision", id: row.id }, name: row.description, brand: row.brand,
    ingredientsText: catalogIngredientsText(rows), category: row.category,
    serving: [row.prep_state, portions[0]?.description].filter(Boolean).join("; ") || null,
    labelComplete: looksLikeCompleteList(list.text, { verbatim: list.verbatim }),
    allergenTags: [...new Set([...rows.flatMap((ingredient) => ingredient.allergen_tags ?? []), ...statedTags(list)])],
  };
}
