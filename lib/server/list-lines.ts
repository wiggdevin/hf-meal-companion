/** What is still to buy of a list, as the average prices read it. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { onList } from "@/lib/server/shared-list";
import type { AverageLine } from "@/lib/shopping/average/estimate";
import { dateIn } from "@/lib/shopping/focus";
import { getPeriod } from "@/lib/shopping/repository";
import { isOfferedLine } from "@/lib/shopping/rule-marks";
import { netGrams } from "@/lib/shopping/shared";
import { shopRows, stillToBuy } from "@/lib/shopping/week/rows";

export async function linesToBuy(client: SupabaseClient, userId: string, periodId: string): Promise<AverageLine[]> {
  const snapshot = await onList({ client, userId }, periodId, (at) => getPeriod(at.client, at.ownerId, periodId));
  if (!snapshot.readComplete) throw new HttpError(503, "shopping_incomplete_read", "Your full shopping list could not be read. Try again.");
  const { period } = snapshot, today = dateIn(new Date().toISOString(), period.timezone);
  return shopRows(period, snapshot.lines, snapshot.purchaseWindows ?? [], today).filter(stillToBuy)
    .map((line) => ({ name: line.name, grams: netGrams(line), note: line.note, offered: isOfferedLine(line) }));
}
