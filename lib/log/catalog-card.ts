/** Optimistic card builder for a single catalog pick (scan or search). */
import type { CachedPortion, CachedRevision } from "@/lib/db/catalog-cache";
import { liveStrip, snapshotFor } from "@/lib/log-client";
import type { LoggedFood, LoggedItem } from "@/lib/types";

export const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

export const scanItemAmount = (edits: { grams: number; qty: number; portionId: number | null }) =>
  edits.portionId === null
    ? { grams: edits.grams, qty: edits.grams, unit: "g", portionId: null }
    : { grams: edits.grams, qty: edits.qty, unit: "portion", portionId: edits.portionId };

export function catalogCard(input: {
  revision: CachedRevision; entryId: string; itemId: string; foodRefId: string;
  grams: number; qty: number; portion: Pick<CachedPortion, "description"> | null;
  at: Date; flags?: string[];
}): LoggedFood {
  const { revision, entryId, itemId, foodRefId, grams, qty, portion, at } = input;
  const strip = liveStrip(revision, grams);
  const macros = { kcal: strip.kcal, protein: strip.protein, carbs: strip.carbs, fat: strip.fat };
  const portionLabel = portion ? `${fmt(qty)} × ${portion.description}` : `${fmt(grams)} g`;
  const item: LoggedItem = {
    id: itemId, seq: 1, food_ref_id: foodRefId, grams,
    qty: portion ? qty : grams, unit: portion ? "portion" : "g",
    snapshot: snapshotFor(revision, grams), foodId: `catalog:${revision.catalog_food_id}`,
    name: revision.description, portionLabel, macros,
  };
  return {
    id: entryId, foodId: item.foodId, name: revision.description, portionLabel,
    qty: item.qty, grams, macros, ...(input.flags?.length ? { flags: input.flags } : {}),
    items: [item], at: at.toISOString(),
  };
}
