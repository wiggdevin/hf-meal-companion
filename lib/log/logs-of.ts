/** Which meal a log of a day belongs to. */
import type { AccountHandle } from "@/lib/device/account";
import { readDeferred } from "@/lib/log/deferred-store";
import { getDay } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";
import type { LoggedFood, SlotId } from "@/lib/types";

/** A new card has no slot until the next sync; the mirrored row has it at once, or the record of a log that still waits. */
export const slotOf = async (h: AccountHandle, entry: LoggedFood) =>
  entry.slot ?? (await getRow(h, "log_entries", entry.id) as { slot?: unknown } | undefined)?.slot ?? (await readDeferred(h, entry.id))?.slot;

/** The logs of one meal. */
export async function logsOf(h: AccountHandle, date: string, slot: SlotId): Promise<LoggedFood[]> {
  const logs = getDay(date)?.extras ?? [], slots = await Promise.all(logs.map((e) => slotOf(h, e)));
  return logs.filter((_e, i) => slots[i] === slot);
}
