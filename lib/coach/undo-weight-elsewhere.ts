"use client";
/**
 * Undo of a weight that another phone logged. `undoLogWeight` rests on what its own phone holds, so this reads the weigh-ins from the
 * server first, and changes nothing when it cannot read them or when the weight is another one by now.
 */
import { MAX_DAILY_WINDOW_DAYS, TDEE_WINDOW_DAYS } from "@/lib/body-window";
import { followWeightsLeft, undoLogWeight, type WeightToken } from "@/lib/coach/apply-body";
import type { UndoOutcome } from "@/lib/coach/apply-shared";
import { NOT_READ_REASON } from "@/lib/coach/undo-newest";
import { readServerDays, weighInsOf } from "@/lib/coach/undone-weights";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { fetchDaily } from "@/lib/health-client";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { bodyMassSource } from "@/lib/health/daily";
import { lbToKg } from "@/lib/health/units";
import { readPendingWeighIns, WEIGHT_CHANGED } from "@/lib/health/weigh-in-client";
import { isoDaysBefore } from "@/lib/settings/date";
import { getDay, loadStore, updateDay } from "@/lib/store";
import { targetDayFor } from "@/lib/targets/revision";

export const WEIGHT_TOO_OLD_REASON = "This weight is for a day that is too long ago to undo here. Undo it on the phone that logged it.";

export async function undoWeightElsewhere(h: AccountHandle, token: WeightToken, now = new Date(), card?: string): Promise<UndoOutcome> {
  const { date, previousLb, fetchImpl } = token, lb = token.lb!, today = targetDayFor(now), last = date > today ? date : today;
  if (date <= isoDaysBefore(last, MAX_DAILY_WINDOW_DAYS)) throw new Error(WEIGHT_TOO_OLD_REASON);
  const days = await readServerDays(h, last, fetchImpl);
  assertCurrent(h);
  if (!days) throw new Error(NOT_READ_REASON);
  const kgOfCard = lbToKg(lb), was = previousLb === null ? null : lbToKg(previousLb);
  // One that waits here is newer than the card. A first try at this Undo leaves the card's weight or the one from before it.
  if ((await readPendingWeighIns(h)).some(({ request: r }) => r.localDate === date && lbToKg(r.lb) !== kgOfCard && !(r.over && lbToKg(r.lb) === was))) throw new Error(WEIGHT_CHANGED);
  const row = days.find((d) => d.local_date === date), kg = row?.body_mass_kg ?? null, scale = kg !== null && bodyMassSource(row) !== "manual";
  // A scale hides the typed weight, so there only the write itself can tell.
  const back = !scale && kg !== kgOfCard;
  if (back && kg !== was) throw new Error(WEIGHT_CHANGED);
  // It was taken back already. A try that stopped halfway can have left the targets on it.
  const active = loadStore().settings.activeTargetProfile?.id;
  // Other targets than the card's can rest on it too: made from it again after another change, before the weight went back.
  if (back && (!token.previousTargetRevisionId || active !== token.made)) return active && await followWeightsLeft(h, active, weighInsOf(days), today, { fetchImpl }) ? undefined : { already: true };
  // From here on this phone stands where the one with the card stood. A copy with yet another weight is a newer one, and stops the Undo.
  const copy = getDay(date)?.weightLb, start = back ? previousLb ?? undefined : lb;
  if (copy === undefined || [kgOfCard, was].includes(lbToKg(copy))) updateDay(date, { weightLb: start });
  const left = weighInsOf(days).filter((d) => d.date !== date || scale);
  try { await undoLogWeight(token, { now, elsewhere: left, card }); } catch (e) {
    rethrowAccountChanged(e);
    // The server keeps the weight. This phone did not log it, so it holds no copy of its own.
    if (getDay(date)?.weightLb === start) updateDay(date, { weightLb: copy });
    throw e;
  }
  // The pages show the days that were read last. The Undo is done, so it does not wait for this.
  void fetchDaily(h, isoDaysBefore(today, TDEE_WINDOW_DAYS - 1), today, { fetchImpl }).then(() => globalThis.dispatchEvent?.(new Event(BODY_CHANGED_EVENT)), () => {});
}
