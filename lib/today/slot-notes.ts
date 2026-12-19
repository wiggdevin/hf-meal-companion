/** Generator shortage/miss notes shown on untouched Today cards. Pure. */
import type { generatedNotesForDay } from "@/lib/resolve";
import type { ResolvedSlot, StoredDay } from "@/lib/types";

export type GeneratedNotes = NonNullable<ReturnType<typeof generatedNotesForDay>>;
export type SlotNote = { emptyReason: string | null; planMiss: string | null };
const NONE: SlotNote = { emptyReason: null, planMiss: null };

export function slotNote(slot: ResolvedSlot, day: StoredDay | undefined, notes: GeneratedNotes | null): SlotNote {
  if (!notes || slot.eaten || day?.consumedSlots?.[slot.slot]) return NONE;
  const override = day?.itemOverrides?.[slot.slot];
  if (slot.meal === null) {
    return override?.cleared ? NONE : { emptyReason: notes.shortages[slot.slot]?.reason ?? null, planMiss: null };
  }
  return !override || (override.followPlan === true && !override.title)
    ? { emptyReason: null, planMiss: notes.misses[slot.slot] ?? null } : NONE;
}

export const proteinShortfall = (notes: GeneratedNotes | null) =>
  notes && notes.proteins.required > notes.proteins.available ? notes.proteins : null;
