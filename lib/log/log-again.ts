/** Rebuild a previous entry as a new durable commit under today's rules. */
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry, type CommitResult } from "@/lib/log-commit-client";
import { titledWithPlaceholder } from "@/lib/log/card-items";
import { canLogAgain } from "@/lib/log/recent-meals";
import type { LoggedFood, SlotId } from "@/lib/types";

const SYNTHETIC_TITLE = "Logged meal";
export type RelogIds = { entryId: string; itemIds: readonly string[] };

export function logAgainRequest(entry: LoggedFood, at: Date, tz: string, slot?: SlotId, ids?: RelogIds) {
  if (!canLogAgain(entry)) return null;
  const entryId = ids?.entryId ?? crypto.randomUUID();
  const items = (entry.items ?? []).map((item, i) => ({ ...item, id: ids?.itemIds[i] ?? crypto.randomUUID(), seq: i + 1 }));
  const req = buildCommitRequest({
    entryId, eatenAt: at, tz: tz || "UTC", slot: slot ?? entry.slot ?? "snack",
    title: entry.name === SYNTHETIC_TITLE || titledWithPlaceholder(entry) ? undefined : entry.name,
    items: items.map((item) => ({ id: item.id, foodRefId: item.food_ref_id, revision: { revision_id: null }, grams: item.grams, qty: item.qty, unit: item.unit })),
  });
  const card: LoggedFood = {
    id: entryId, foodId: entry.foodId, name: entry.name, slot: req.slot, portionLabel: entry.portionLabel,
    qty: entry.qty, grams: entry.grams, macros: entry.macros, items, at: req.eaten_at,
  };
  return { req, card };
}

export async function logAgain(
  entry: LoggedFood, at: Date = new Date(), tz?: string, slot?: SlotId,
): Promise<{ result: CommitResult; date: string; card: LoggedFood } | null> {
  const built = logAgainRequest(entry, at, tz || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", slot);
  if (built === null) return null;
  const date = built.req.local_date;
  const result = await commitLogEntry(built.req, { optimistic: { date, entry: built.card }, timingPath: "meal-log" });
  return { result, date, card: built.card };
}
