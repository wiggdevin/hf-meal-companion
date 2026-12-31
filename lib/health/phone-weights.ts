"use client";
/** A day has one typed weight. This phone keeps a copy of the one it logged, so that it shows offline. When another phone logs a newer one, or takes it back, the copy follows the server. */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { nextQuestion, storeIfNewest } from "@/lib/health/cached-read";
import type { DailyHealthRow } from "@/lib/health/contract";
import { bodyMassSource } from "@/lib/health/daily";
import { kgToTypedLb, lbToKg } from "@/lib/health/units";
import { noteSeenWeights, readPendingWeighIns, seenWeights, weighInWrites } from "@/lib/health/weigh-in-client";
import { getDay, loadStore, updateDay } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { dropTargetsOfWeight } from "@/lib/targets/client";

type Days = readonly DailyHealthRow[];
/**
 * Call it when the days are asked for, and what it returns when they are there. `known` is the copy that this phone had stored.
 * It leaves a weight alone that waits to be sent, or that was written meanwhile: the answer can be older than that one.
 * It also leaves one alone when the server still has what this phone last saw there: then the copy is the newer one, and it could not be queued.
 */
export function followServerWeights(h: AccountHandle): (days: Days, known: Days) => Promise<void> {
  const asked = nextQuestion(), writes = weighInWrites(), held = loadStore().days;
  if (!Object.values(held).some((d) => typeof d.weightLb === "number")) return async () => {};
  const waited = readPendingWeighIns(h).catch(() => null);
  return async (days, known) => {
    const [before, after] = [await waited, await readPendingWeighIns(h).catch(() => null)];
    if (!before || !after || !isCurrent(h) || writes !== weighInWrites()) return;
    const waiting = new Set([...before, ...after].map((e) => e.request.localDate));
    const gone: number[] = [];
    storeIfNewest(h, "phone_weights", asked, () => {
      const seen = seenWeights(h), heard: Record<string, number> = {};
      for (const row of days) {
        const date = row.local_date, lb = getDay(date)?.weightLb;
        if (typeof lb !== "number" || lb !== held[date]?.weightLb || waiting.has(date)) continue;
        const kg = lbToKg(lb), typed = (day: DailyHealthRow | undefined) => (bodyMassSource(day) === "manual" ? day!.body_mass_kg : null);
        const now = typed(row);
        if (now === kg) heard[date] = kg;
        // Without a weight on the server, this one was taken back only when the server had it before. It can also be one that never got there.
        const stays = now === null ? row.body_mass_kg !== null || (seen[date] ?? typed(known.find((d) => d.local_date === date))) !== kg : now === kg || now === seen[date];
        if (stays) continue;
        updateDay(date, { weightLb: now === null ? undefined : kgToTypedLb(now) }); gone.push(kg);
        if (now !== null) heard[date] = now;
      }
      if (Object.keys(heard).some((date) => heard[date] !== seen[date])) noteSeenWeights(h, heard);
    });
    if (!gone.length) return;
    const left = new Set(Object.values(loadStore().days).map((d) => (typeof d.weightLb === "number" ? lbToKg(d.weightLb) : null)));
    for (const kg of gone) if (!left.has(kg)) await dropTargetsOfWeight(h, kg).catch(() => {});
    globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  };
}
