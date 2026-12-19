import "server-only";

export type CatalogServing = { id: string | number; description: string; gramWeight: number; isDefault: boolean };
export type TypicalServingSuggestion = { portionId: string; label: string; grams: number };

/** Return the catalog's default portion as a display suggestion (never auto-applied). */
export function typicalServingSuggestion(portions: readonly CatalogServing[]): TypicalServingSuggestion | null {
  const p = portions.find((c) => c.isDefault && c.description.trim().length > 0 && Number.isFinite(c.gramWeight) && c.gramWeight > 0);
  return p ? { portionId: String(p.id), label: p.description, grams: p.gramWeight } : null;
}
