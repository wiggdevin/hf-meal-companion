"use client";

import { UiNote } from "@/components/coach/blocks/ui";
import type { DayTotals } from "@/components/SlotCardDetail";
import { mealNote } from "@/lib/today/meal-note";
import type { Macros } from "@/lib/types";

/** The focus meal card's "In your day" line (lib/today/meal-note.ts), bare on the card's tray. */
export default function MealDayNote({ macros, day, eaten, slot }: {
  macros: Macros; day?: DayTotals; eaten: boolean; slot: string;
}) {
  const note = day ? mealNote(macros, day, eaten, slot) : null;
  return note ? <UiNote node={note} bare /> : null;
}
