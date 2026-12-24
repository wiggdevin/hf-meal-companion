"use client";

import Note from "@/components/genui/Note";
import type { DayTotals } from "@/components/SlotCardDetail";
import { mealNote } from "@/lib/today/meal-note";
import type { Macros } from "@/lib/types";

/** Focus meal card "In your day" summary note. */
export default function MealDayNote({ macros, day, eaten, slot }: {
  macros: Macros; day?: DayTotals; eaten: boolean; slot: string;
}) {
  const note = day ? mealNote(macros, day, eaten, slot) : null;
  return note ? <Note eyebrow={note.eyebrow} text={note.text} bare /> : null;
}
