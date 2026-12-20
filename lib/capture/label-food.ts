import type { DraftEdits } from "@/lib/capture-client";
import type { ProposeResponse } from "@/lib/capture/types";
import type { LabelFoodWire } from "@/lib/log/contract";

/** Placeholder ref swapped by the server when minting a `save_label_as_food` ref. */
export const LABEL_FOOD_PLACEHOLDER_REF = "00000000-0000-4000-8000-000000000000";

export function labelItemSeq(
  draft: ProposeResponse, edits: DraftEdits, saveLabelAsFood: boolean | undefined,
): number | null {
  if (saveLabelAsFood !== true || draft.method !== "label" || !draft.labelFood) return null;
  const first = draft.items[0];
  if (!first) return null;
  const edit = edits[first.seq] ?? {};
  if (edit.removed === true || (edit.foodRefId !== undefined && edit.foodRefId !== first.foodRefId)) return null;
  return first.seq;
}

export const labelFoodBody = (label: NonNullable<ProposeResponse["labelFood"]>): LabelFoodWire => ({
  name: label.name, ...(label.brand ? { brand: label.brand } : {}),
  per100g: label.per100g, ...(label.ingredientsText ? { ingredientsText: label.ingredientsText } : {}),
  allergenTags: label.allergenTags,
});
