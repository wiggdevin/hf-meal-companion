/** Strip client-only `_` fields and validate mirrored `log_entries` rows before editing. */
const ITEM_FIELDS = ["id", "food_ref_id", "seq", "grams", "unit", "snapshot"] as const;

export function serverFields(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) if (!key.startsWith("_")) out[key] = value;
  return out;
}

export function isCompleteItem(item: unknown): boolean {
  if (item === null || typeof item !== "object") return false;
  const fields = item as Record<string, unknown>;
  return ITEM_FIELDS.every((field) =>
    field === "grams" && fields.grams === null
      ? typeof fields.qty === "number" && fields.qty > 0
      : fields[field] !== undefined && fields[field] !== null,
  );
}

/** A photo, a label or a voice note keeps its own record of the amounts, so a meal from one is not corrected in place. */
const CORRECTABLE: readonly unknown[] = ["search", "plan", "text", "barcode"];
export const loggedInWords = (row: { method?: unknown; media_ref?: unknown }): boolean => CORRECTABLE.includes(row.method) && (row.media_ref ?? null) === null;

/** A food that can be sent again as it is stored. */
export function canSendAgain(item: Record<string, unknown>): boolean {
  if (typeof item.food_revision_id !== "number") {
    const values = item.snapshot && typeof item.snapshot === "object" ? Object.values(item.snapshot) as { source?: unknown; basis?: unknown }[] : [];
    if (item.food_revision_id !== null || !values.length || !values.every((v) => v?.source === "user" && v.basis === "per_100g")) return false;
  }
  return (item.nutrition_partial ?? null) === null && (item.recipe_rev ?? null) === null;
}

export function isCompleteEntryRow(row: unknown): boolean {
  if (row === null || typeof row !== "object") return false;
  const entry = row as Record<string, unknown>;
  return !entry.deleted_at && typeof entry.rev === "number"
    && Array.isArray(entry.items) && entry.items.length > 0 && entry.items.every(isCompleteItem);
}
