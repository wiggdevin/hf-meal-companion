/** A log can stand for a planned meal (`loggedShell`). When the last log of that meal is gone, the plan has the meal again. */
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { isLoggedShell, type StoodFor } from "@/lib/plan/eaten-estimate";
import { followsPlan } from "@/lib/plan/tick-freeze";
import { saveItemOverride, saveSlotAndMark, type PlanWriteOpts } from "@/lib/plan-day-client";
import { getDay } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";
import type { LoggedFood, SlotId, SlotOverride, StoredDay } from "@/lib/types";

/** A new card has no slot until the next sync; the mirrored row has it at once. */
const slotOf = async (h: AccountHandle, entry: LoggedFood) =>
  entry.slot ?? (await getRow(h, "log_entries", entry.id) as { slot?: unknown } | undefined)?.slot;
/** The logs of one meal. */
export async function logsOf(h: AccountHandle, date: string, slot: SlotId): Promise<LoggedFood[]> {
  const logs = getDay(date)?.extras ?? [], slots = await Promise.all(logs.map((e) => slotOf(h, e)));
  return logs.filter((_e, i) => slots[i] === slot);
}

/** What a deletion of a log took from the plan: compare the day before it with the day after it. */
export const stoodForMeal = (before: StoredDay | undefined, after: StoredDay | undefined): StoodFor | undefined => {
  for (const [slot, shell] of Object.entries(before?.itemOverrides ?? {}) as [SlotId, SlotOverride][]) {
    const eatenAt = before?.eaten?.[slot];
    if (eatenAt && isLoggedShell(shell) && !isLoggedShell(after?.itemOverrides?.[slot])) return { slot, shell, eatenAt };
  }
};
/** For Undo of that deletion: the log is back, so the plan does not count next to it. A slot that changed since stays. */
export async function standInAgain(h: AccountHandle, date: string, { slot, shell, eatenAt }: StoodFor): Promise<void> {
  const open = () => { const day = getDay(date), now = day?.itemOverrides?.[slot]; return !day?.eaten?.[slot] && (!now || now.followPlan === true); };
  await saveSlotAndMark(date, slot, shell, eatenAt, new Date().toISOString(), { account: h, guard: () => { if (!open()) throw new Error("This meal changed since."); } });
}

/** True when the planned meal came back. It is not eaten then, so nothing counts for it. */
export async function planAgain(h: AccountHandle, date: string, slot: SlotId): Promise<boolean> {
  const stands = () => isLoggedShell(getDay(date)?.itemOverrides?.[slot]);
  if (!stands() || (await logsOf(h, date, slot)).length) return false;
  const day = getDay(date), plan = followsPlan(day?.itemOverrides?.[slot]);
  const opts: PlanWriteOpts = { account: h, guard: () => { if (!stands()) throw new Error("This meal changed since."); } };
  // A recipe that was eaten before the log took its place counts again, with its own mark.
  if (day?.consumedSlots?.[slot]) await saveItemOverride(date, slot, plan, opts);
  else await saveSlotAndMark(date, slot, plan, null, new Date().toISOString(), opts);
  return true;
}

/** After a log went. The log is gone whatever happens here, so a plan that cannot be saved only stays as it was. */
export async function mealAgain(h: AccountHandle, date: string, slot: unknown): Promise<boolean> {
  try { return typeof slot === "string" && await planAgain(h, date, slot as SlotId); }
  catch { console.warn("The planned meal did not come back after its log was deleted."); return false; }
}

/** The person takes a log off the day. `onChanged` runs when its card is gone, and again when the planned meal is back.
    A log that goes for another reason, such as a second copy of it, uses `forgetLoggedEntry`: its meal was eaten. */
export async function unlogEntry(date: string, entryId: string, h: AccountHandle = accountHandle(), onChanged: () => void = () => undefined): Promise<void> {
  const card = getDay(date)?.extras?.find((e) => e.id === entryId), slot = card && await slotOf(h, card).catch(() => undefined);
  let meal: Promise<void> | undefined;
  await forgetLoggedEntry(date, entryId, h, { onRemoved: () => { onChanged(); meal = mealAgain(h, date, slot).then((back) => { if (back) onChanged(); }); } });
  await meal;
}
