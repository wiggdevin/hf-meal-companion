"use client";
/** A day has one typed weight. This phone keeps a copy of the one it logged, so that it shows offline. When another phone logs a newer one, or takes it back, the copy follows the server. */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { nextQuestion, storeIfNewest } from "@/lib/health/cached-read";
import type { DailyHealthRow } from "@/lib/health/contract";
import { bodyMassSource } from "@/lib/health/daily";
import { kgToTypedLb, lbToKg } from "@/lib/health/units";
import { readPendingWeighIns, weighInWrites } from "@/lib/health/weigh-in-client";
import { getDay, loadStore, updateDay } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";

type Days = readonly DailyHealthRow[];
/**
 * Call it when the days are asked for, and what it returns when they are there. `known` is the copy that this phone had stored.
 * It leaves a weight alone that waits to be sent, or that was written meanwhile: the answer can be older than that one.
 */
export function followServerWeights(h: AccountHandle): (days: Days, known: Days) => Promise<void> {
  const asked = nextQuestion(), writes = weighInWrites(), held = loadStore().days;
  if (!Object.values(held).some((d) => typeof d.weightLb === "number")) return async () => {};
  const waited = readPendingWeighIns(h).catch(() => null);
  return async (days, known) => {
    const [before, after] = [await waited, await readPendingWeighIns(h).catch(() => null)];
    if (!before || !after || !isCurrent(h) || writes !== weighInWrites()) return;
    const waiting = new Set([...before, ...after].map((e) => e.request.localDate));
    let changed = false;
    storeIfNewest(h, "phone_weights", asked, () => {
      for (const row of days) {
        const date = row.local_date, lb = getDay(date)?.weightLb;
        if (typeof lb !== "number" || lb !== held[date]?.weightLb || waiting.has(date)) continue;
        const kg = lbToKg(lb), typed = (day: DailyHealthRow | undefined) => (bodyMassSource(day) === "manual" ? day!.body_mass_kg : null);
        const now = typed(row);
        // Without a weight on the server, this one was taken back only when the server had it before. It can also be one that never got there.
        const gone = row.body_mass_kg === null && typed(known.find((d) => d.local_date === date)) === kg;
        if (now === null ? !gone : now === kg) continue;
        updateDay(date, { weightLb: now === null ? undefined : kgToTypedLb(now) }); changed = true;
      }
    });
    if (changed) globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  };
}
