"use client";

import { TodayCookButton, acceptedForSlot } from "@/components/cook/CookButtons";
import type { TodayLive } from "@/lib/today/resolve-inputs";

/** Cook trigger rendered under an accepted recipe meal card on Today. */
export default function SlotCook({ live, date, slotId, mealId }: {
  live: Pick<TodayLive, "accepted" | "recipeAccessEnabled">; date: string; slotId: string; mealId: string | undefined;
}) {
  const rows = live.recipeAccessEnabled && live.accepted?.date === date ? live.accepted.rows : null;
  const selection = acceptedForSlot(rows, date, slotId, mealId);
  return rows && selection ? <TodayCookButton key={`${date}:${selection.id}`} rows={rows} selection={selection} /> : null;
}
