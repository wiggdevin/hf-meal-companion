"use client";

import { TodayCookButton, acceptedForSlot } from "@/components/cook/CookButtons";
import type { TodayLive } from "@/lib/today/resolve-inputs";

/**
 * Cook under a Today meal card (Phase 20 2a R5): only for an accepted recipe meal on the viewed date,
 * keyed by date and selection id so an open Cook never carries onto another day or selection.
 */
export default function SlotCook({ live, date, slotId, mealId }: {
  live: Pick<TodayLive, "accepted" | "recipeAccessEnabled">; date: string; slotId: string; mealId: string | undefined;
}) {
  const rows = live.recipeAccessEnabled && live.accepted?.date === date ? live.accepted.rows : null;
  const selection = acceptedForSlot(rows, date, slotId, mealId);
  if (!rows || !selection) return null;
  return <TodayCookButton key={`${date}:${selection.id}`} rows={rows} selection={selection} />;
}
