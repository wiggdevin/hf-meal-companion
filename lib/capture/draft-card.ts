import type { EditedItem } from "@/lib/capture-client";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/capture/label-food";
import type { ProposeResponse } from "@/lib/capture/types";
import type { LoggedFood, LoggedItem } from "@/lib/types";

/** Optimistic zero-macro card shown immediately on Save until the commit reply supplies snapshots. */
export function draftCard(
  draft: ProposeResponse, kept: EditedItem[], entryId: string, itemIds: string[], at: Date,
  note: string | undefined, labelSeq: number | null = null, title?: string,
): LoggedFood {
  const zero = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  const grams = Math.round(kept.reduce((sum, item) => sum + item.grams, 0) * 10) / 10;
  const name = title?.trim() || draft.labelFood?.name || (kept.length === 1 ? kept[0].label : `${kept.length} items`);
  const sent = kept.map((item) => item.seq === labelSeq
    ? { ...item, foodRefId: LABEL_FOOD_PLACEHOLDER_REF, qty: item.grams, unit: "g" } : item);
  const items: LoggedItem[] = sent.map((item, i) => ({
    id: itemIds[i], seq: i + 1, food_ref_id: item.foodRefId as string, grams: item.grams, qty: item.qty, unit: item.unit,
    snapshot: {}, foodId: `catalog:${item.catalogFoodRevisionId ?? 0}`, name: item.label, portionLabel: `${item.qty} ${item.unit}`, macros: zero,
  }));
  return {
    id: entryId, foodId: items[0]?.foodId ?? "capture", name,
    portionLabel: sent.length === 1 ? `${sent[0].qty} ${sent[0].unit}` : `${sent.length} items`,
    qty: 1, grams, macros: zero, ...(note?.trim() ? { note: note.trim() } : {}), items, at: at.toISOString(),
  };
}
