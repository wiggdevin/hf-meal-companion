// Builds Undo-list cards solely from immutable receipt rows (never from coach prose).
import { dayLabel, displayName, slotName } from "@/lib/coach/actions/copy";
import { RECEIPT_KINDS, type CoachUndoCard, type ReceiptKind, type SourceCheck } from "@/lib/coach/undo-types";

export type ReceiptRow = { id: string; action_id: string; kind: string; source: Record<string, unknown> | null; source_check: string; applied: Record<string, unknown> };
export type TasteReceiptRow = { action_id: string; added_dislikes: unknown; added_cuisines: unknown };
type Line = { name: string | null; grams: number | null };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => typeof v === "string" && v.length > 0 ? v : null;
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const isLocalDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const SOURCE_CHECKS = new Set<string>(["match", "mismatch", "none"]);

export const GENERIC_TITLE = "Coach change" as const;
export const genericCard = (kind: string): CoachUndoCard => ({ type: "generic", kind, title: GENERIC_TITLE });

export function tasteCard(receipt: TasteReceiptRow | null): CoachUndoCard {
  const keys = (v: unknown) => Array.isArray(v) && v.every((i) => typeof i === "string") ? v as string[] : null;
  const dislikes = keys(receipt?.added_dislikes);
  const cuisines = keys(receipt?.added_cuisines);
  return {
    type: "taste", kind: "confirm_taste_chips", title: "Taste preferences added",
    added: { dislikes: dislikes ?? [], cuisines: cuisines ?? [] }, complete: dislikes !== null && cuisines !== null,
  };
}

const mapLines = (raw: unknown, gramsOf: (r: Record<string, unknown>) => number | null): Line[] | null => {
  if (!Array.isArray(raw)) return null;
  const lines: Line[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return null;
    lines.push({ name: text(item.name), grams: gramsOf(item) });
  }
  return lines;
};

function body(kind: ReceiptKind, applied: Record<string, unknown>, createdDate: string) {
  if (kind === "log_meal") {
    const lines = mapLines(applied.items, (i) => num(i.grams));
    const slot = text(applied.slot);
    return lines && slot && isLocalDate(applied.date) ? { title: `Logged ${slotName(slot)} on ${dayLabel(applied.date)}`, lines, date: applied.date, slot } : null;
  }
  if (kind === "save_recipe") {
    const lines = mapLines(applied.items, (i) => num(i.grams));
    const name = text(applied.name);
    return lines && name ? { title: `Saved the recipe "${name}"`, lines, date: createdDate, slot: null } : null;
  }
  const slot = text(applied.slot);
  const after = applied.after;
  const lines = isRecord(after) ? mapLines(after.components, (c) => (c.unit === "g" ? num(c.qty) : null)) : null;
  if (!lines || !slot || !isLocalDate(applied.date) || !isRecord(after)) return null;
  const what = text(after.title) ?? lines.find((l) => l.name)?.name ?? "a meal";
  return { title: `Put ${displayName(what)} in ${slotName(slot)} on ${dayLabel(applied.date)}`, lines, date: applied.date, slot };
}

export function receiptCard(record: { kind: string; createdAt: string; sourceCheck: string | null }, receipt: ReceiptRow | null): CoachUndoCard {
  const createdDate = record.createdAt.slice(0, 10);
  const recordCheck: SourceCheck = SOURCE_CHECKS.has(record.sourceCheck ?? "") ? record.sourceCheck as SourceCheck : "none";
  if (!(RECEIPT_KINDS as readonly string[]).includes(record.kind)) return genericCard(record.kind);
  const kind = record.kind as ReceiptKind;
  const incomplete: CoachUndoCard = { type: "receipt", kind, title: GENERIC_TITLE, lines: [], date: createdDate, slot: null, messageId: null, sourceCheck: recordCheck, complete: false };
  if (!receipt || receipt.kind !== kind || !SOURCE_CHECKS.has(receipt.source_check) || !isRecord(receipt.applied)) return incomplete;
  const drawn = body(kind, receipt.applied, createdDate);
  if (!drawn) return incomplete;
  const sourceCheck = receipt.source_check as SourceCheck;
  const messageId = sourceCheck === "match" && isRecord(receipt.source) ? text(receipt.source.messageId) : null;
  return { type: "receipt", kind, ...drawn, messageId, sourceCheck, complete: true };
}
