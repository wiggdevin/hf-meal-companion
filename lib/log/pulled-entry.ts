/** Project a pulled `log_entries` row onto Today's `days` map (forward-only, moving across dates). */
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { rowNutritionPartial } from "@/lib/log/partial-mark";
import { canPatchCard, entryPatchFromRow } from "@/lib/log/reconcile";
import { findCard } from "@/lib/log/card-find";
import { entryMass } from "@/lib/log/mass";
import type { LoggedFood, StoredDay } from "@/lib/types";

type Days = Record<string, StoredDay>;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const rowDate = (row: Record<string, unknown>) =>
  typeof row.local_date === "string" && ISO_DATE.test(row.local_date) ? row.local_date : null;

const blankCard = (entryId: string, row: Record<string, unknown>): LoggedFood => {
  const items = Array.isArray(row.items) ? row.items.length : 0;
  return {
    id: entryId, foodId: "meal", name: "Logged meal", portionLabel: `${items} item${items === 1 ? "" : "s"}`,
    qty: 1, grams: 0, macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, items: [],
    at: typeof row.eaten_at === "string" ? row.eaten_at : new Date(0).toISOString(),
  };
};

const withExtras = (days: Days, date: string, extras: LoggedFood[]): Days =>
  ({ ...days, [date]: { ...(days[date] ?? { date }), extras } });

export function projectPulledEntry(
  days: Days, entryId: string, row: Record<string, unknown>, mirrorRev: number | null = null,
): Days {
  const date = rowDate(row);
  if (date === null || !isCompleteEntryRow(row)) return days;
  const held = findCard(days, entryId);
  const incoming = typeof row.rev === "number" ? row.rev : null;
  const heldRev = held && typeof held.card.rev === "number" ? held.card.rev : null;
  if (held && !canPatchCard(incoming, heldRev, mirrorRev)) return days;
  const base = held?.card ?? blankCard(entryId, row);
  const patch = entryPatchFromRow(base, row);
  const card: LoggedFood = { ...base, ...patch };
  if (card.foodId === "meal" && patch.grams === undefined) card.grams = Math.round(entryMass(card.items ?? []).grams);
  const partial = rowNutritionPartial(row, null);
  if (partial !== null) card.nutritionPartial = partial || undefined;
  if (typeof row.eaten_at === "string") card.at = row.eaten_at;
  const next = held && held.date !== date
    ? withExtras(days, held.date, (days[held.date]?.extras ?? []).filter((e) => e.id !== entryId))
    : days;
  const extras = next[date]?.extras ?? [];
  return withExtras(next, date, extras.some((e) => e.id === entryId)
    ? extras.map((e) => (e.id === entryId ? card : e))
    : [...extras, card]);
}
