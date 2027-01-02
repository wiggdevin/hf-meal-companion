// Pure wire shapes and server-undoability rules; mirrors perform_coach_undo in SQL.
import { z } from "zod";

export const UNDO_INVERSE_MAX_BYTES = 32_000;
export type ReceiptKind = "log_meal" | "save_recipe" | "set_slot_meal";
export const RECEIPT_KINDS: readonly ReceiptKind[] = ["log_meal", "save_recipe", "set_slot_meal"];
export type SourceCheck = "match" | "mismatch" | "none";

export type CoachUndoCard =
  | {
    type: "receipt"; kind: ReceiptKind; title: string;
    lines: { name: string | null; grams: number | null }[];
    date: string; slot: string | null; messageId: string | null; sourceCheck: SourceCheck; complete: boolean;
  }
  | { type: "generic"; kind: string; title: "Coach change" }
  | {
    type: "taste"; kind: "confirm_taste_chips"; title: "Taste preferences added";
    added: { dislikes: string[]; cuisines: string[] }; complete: boolean;
  };

export type CoachUndoView = {
  id: string; actionId: string; kind: string; threadId: string | null; messageId: string | null;
  createdAt: string; expiresAt: string; undoneAt: string | null; expired: boolean; serverUndoable: boolean;
  /** Another phone can undo it, with `token`: what the phone that made the change left behind. A list has no token, a read by `actionId` does. */
  phoneUndoable?: boolean; token?: Record<string, unknown>;
  target?: { date: string; entryId: string }; card: CoachUndoCard;
};
export type CoachUndoResult = { undo: CoachUndoView; performed: "server" | "local" };
export type CoachUndoPage = { undos: CoachUndoView[]; next: string | null };

export const UNDO_ERRORS = {
  notFound: "not_found", alreadyUndone: "undo_already_undone", conflict: "undo_conflict",
  notSynced: "undo_not_synced", expired: "undo_expired", localOnly: "undo_local_only",
  receiptMismatch: "undo_receipt_mismatch", receiptInconsistent: "undo_receipt_inconsistent",
  sourceMismatch: "undo_source_mismatch", receiptRecord: "undo_receipt_record",
} as const;

const uuid = z.uuid();
export const recordUndoSchema = z.object({
  actionId: z.string().min(1).max(128), kind: z.string().min(1).max(64),
  token: z.record(z.string(), z.unknown()), threadId: uuid.optional(),
  source: z.object({ messageId: uuid, cardIndex: z.number().int().min(0).max(50) }).optional(),
  undone: z.boolean().optional(),
});
export type RecordUndoRequest = z.infer<typeof recordUndoSchema>;
export const performUndoSchema = z.object({ local: z.boolean().optional() });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isLocalDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isRev = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const LIST_KINDS = new Set(["add_to_avoid", "remove_from_avoid", "add_to_eats", "remove_from_eats"]);

// Strip non-JSON fields (e.g. test fetchImpl) before storing.
export const inverseOf = (token: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(JSON.stringify(token)) as Record<string, unknown>;

export function expectedRevOf(kind: string, inverse: Record<string, unknown>): number | null {
  // Offline-queued log_meal creates land at revision 1.
  if (kind === "log_meal") return isRev(inverse.baseRev) ? inverse.baseRev : inverse.baseRev === null ? 1 : null;
  if (kind === "save_recipe") return isRev(inverse.rev) ? inverse.rev : null;
  if (kind === "log_water") return isRev(inverse.afterRev) ? inverse.afterRev : null;
  return LIST_KINDS.has(kind) && isRev(inverse.markRev) ? inverse.markRev : null;
}

export function isServerUndoable(kind: string, inverse: Record<string, unknown>): boolean {
  switch (kind) {
    case "log_meal":
      // The planned meal that it took the place of comes back on the phone that has it (`backToPlan`).
      return inverse.instead === undefined && isLocalDate(inverse.date) && isString(inverse.entryId) && (isRev(inverse.baseRev) || inverse.baseRev === null);
    case "log_water":
      return isLocalDate(inverse.date) && typeof inverse.cups === "number" && Number.isSafeInteger(inverse.cups)
        && inverse.cups > 0 && isRev(inverse.after) && inverse.after >= inverse.cups && isRev(inverse.afterRev);
    case "skip_slot":
    case "restore_slot":
      return isLocalDate(inverse.date) && isString(inverse.slot) && "applied" in inverse && "previous" in inverse;
    case "save_recipe": return false;
    case "add_to_avoid":
    case "remove_from_avoid":
    case "add_to_eats":
    case "remove_from_eats": {
      if ((!isString(inverse.name) && !isString(inverse.nameNorm)) || !isRev(inverse.markRev)) return false;
      if (inverse.lifted !== undefined) return false; // more than the one mark the server can put back
      const previous = isRecord(inverse.previous) ? inverse.previous : null;
      return !(inverse.appliedNote !== undefined && previous?.status); // note restore is a phone-only second write
    }
    default: return false;
  }
}

/**
 * Kinds that any phone of the account can undo. They write only what is synced or on the server, and their Undo looks first if that changed since.
 * Not here: the training plan, which is on one phone alone, the usual meal times, which a phone sends and never reads back, and a kind that nobody checked for this yet.
 */
const ANY_PHONE = new Set([...LIST_KINDS,
  "set_slot_meal", "plan_meals", "add_slot_item", "remove_slot_item", "set_slot_item", "move_slot", "shift_schedule", "mark_eaten", "mark_not_eaten", "note_meal",
  "move_entry", "correct_amount", "log_gut", "log_workout", "save_recipe", "add_to_shopping_list", "change_shopping_list", "build_shopping_list", "change_kitchen", "set_shopping_focus", "set_reminder", "delete_reminder",
  "set_meal_count", "set_day_type", "routine_change",
]);
export const NOT_HERE_YET_REASON = "This change has not reached this phone yet. Try again in a moment, or undo it on the phone that made it.";
export function isPhoneUndoable(kind: string, inverse: Record<string, unknown>): boolean {
  // A log that still waited to be sent is on the phone that has it.
  if (kind === "delete_entry") return inverse.waiting === undefined;
  // The same for a weight, and for the targets that wait for it. A card of an older app does not say what it saw.
  if (kind === "log_weight") return inverse.sent === true && inverse.targetRequestId === undefined && typeof inverse.lb === "number" && isString(inverse.targets) && isString(inverse.choices);
  // A card of an older app does not say what it wrote, so nobody can see if that changed since.
  if (kind === "update_profile" || kind === "set_targets") return Array.isArray(inverse.fields) && Array.isArray(inverse.written) && isRecord(inverse.previous);
  return ANY_PHONE.has(kind) || (kind === "log_meal" && isRecord(inverse.instead));
}

export const receiptServerUndoable = (record: { undoneAt: string | null; expired: boolean }, card: CoachUndoCard) =>
  record.undoneAt === null && !record.expired && card.type === "receipt" && card.complete && card.sourceCheck === "match";
export const tasteServerUndoable = (record: { undoneAt: string | null; expired: boolean }, card: CoachUndoCard) =>
  record.undoneAt === null && !record.expired && card.type === "taste" && card.complete;
