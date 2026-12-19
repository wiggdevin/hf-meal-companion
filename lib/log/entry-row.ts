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

export function isCompleteEntryRow(row: unknown): boolean {
  if (row === null || typeof row !== "object") return false;
  const entry = row as Record<string, unknown>;
  return !entry.deleted_at && typeof entry.rev === "number"
    && Array.isArray(entry.items) && entry.items.length > 0 && entry.items.every(isCompleteItem);
}
