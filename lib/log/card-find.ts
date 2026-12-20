import { removeExtra, updateExtra, upsertExtra } from "@/lib/store";
import type { LoggedFood, StoredDay } from "@/lib/types";

export function findCard(days: Record<string, StoredDay>, entryId: string, except?: string): { date: string; card: LoggedFood } | null {
  for (const [date, day] of Object.entries(days)) {
    if (date === except) continue;
    const card = day.extras?.find((extra) => extra.id === entryId);
    if (card) return { date, card };
  }
  return null;
}

export function cardFor(days: Record<string, StoredDay>, entryId: string, date: string): { date: string; card: LoggedFood } | null {
  const here = days[date]?.extras?.find((extra) => extra.id === entryId);
  return here ? { date, card: here } : findCard(days, entryId, date);
}

export function placeCard(found: { date: string; card: LoggedFood }, date: string, patch: Partial<LoggedFood>): void {
  if (found.date === date) { updateExtra(date, found.card.id, patch); return; }
  removeExtra(found.date, found.card.id);
  upsertExtra(date, { ...found.card, ...patch });
}
