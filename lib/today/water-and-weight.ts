"use client";
/** Today's water read hook (stale-day guarded) and local-first morning weigh-in save/delete. */
import { useEffect, useRef, useState } from "react";
import { AccountChanged, accountFetch, accountHandle, currentAccountOrNull, isCurrent, rethrowAccountChanged } from "@/lib/device/account";
import { bodyMassSource, pillWeightLb } from "@/lib/health/daily";
import { lbToKg } from "@/lib/health/units";
import { isWeightChanged, saveWeighIn, WEIGHT_CHANGED, type WeighInOptions } from "@/lib/health/weigh-in-client";
import { readCachedDaily } from "@/lib/health-client";
import { isOwnTarget, targetSourceFor } from "@/lib/profile/derive";
import { isProfileComplete } from "@/lib/profile/energy";
import { getDay, loadStore, saveStoreFor, updateDay } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { targetDayType } from "@/lib/targets";
import { isFinalRefusal, persistDerivedTargetRevisionSet, settingsWithTargetRevision, TargetRevisionQueuedError, type TargetPredecessor, type TargetRevisionSet } from "@/lib/targets/client";
import { targetDayFor, targetRevisionOn } from "@/lib/targets/revision";
import type { DayType, Settings, Store } from "@/lib/types";
import { getWater, type WaterRead } from "@/lib/water-client";
import { waterWeightKg } from "@/lib/water-goal";

export type WaterLine = WaterRead;
export type DatedWater = WaterLine & { date: string };
export const TARGETS_PARTIAL_MESSAGE = "Weight saved; targets will refresh on the next sync";
export const TARGETS_KEPT_MESSAGE = "Weight saved. Your own target was kept. You can change it in Settings, under Body & targets.";
export const ACCOUNT_CHANGED_REASON = "Signed in as someone else; that weight stays with the other account.";
export const readWater = async (date: string, dayType: DayType, weightKg?: number | null): Promise<DatedWater> => ({ date, ...(await getWater(date, dayType, weightKg)) });
export const applyRead = (next: DatedWater, liveDate: string, current: DatedWater | undefined) => (next.date === liveDate ? next : current);

export function waterGoalWeightKg(date: string, settings: Settings = loadStore().settings, days?: Store["days"]): number | null {
  let weighIn: number | null = null;
  try { weighIn = latestWeighInKg(date, settings, days); } catch { /* unreadable cache */ }
  return waterWeightKg(weighIn, targetRevisionOn(settings, date)?.inputs?.weightKg, settings.weightKg);
}

export function waterLineFor(read: DatedWater | undefined, viewedDate: string): WaterLine | undefined {
  if (!read || read.date !== viewedDate) return undefined;
  const { date: _d, ...line } = read;
  void _d; return line;
}

export function useWaterLine(viewedDate: string, mounted: boolean): { water: WaterLine | undefined; rereadWater: () => Promise<void> } {
  const [read, setRead] = useState<DatedWater | undefined>(undefined);
  const dayType = mounted && viewedDate ? targetDayType(viewedDate, getDay(viewedDate)?.dayTypeOverride, loadStore().settings) : null;
  const weightKg = mounted && viewedDate ? waterGoalWeightKg(viewedDate) : null;
  const liveDate = useRef(viewedDate);
  useEffect(() => {
    liveDate.current = viewedDate;
    if (!viewedDate || !dayType) return;
    let live = true;
    const run = () => { void readWater(viewedDate, dayType, weightKg).then((n) => { if (live) setRead((c) => applyRead(n, liveDate.current, c)); }).catch(() => {}); };
    run();
    window.addEventListener(SYNCED_EVENT, run);
    return () => { live = false; window.removeEventListener(SYNCED_EVENT, run); };
  }, [viewedDate, dayType, weightKg]);
  return {
    water: waterLineFor(read, viewedDate),
    rereadWater: async () => { if (dayType) { const n = await readWater(viewedDate, dayType, weightKg); setRead((c) => applyRead(n, liveDate.current, c)); } },
  };
}

export function headerPillLb(viewedDate: string, localLb: number | undefined): number | null {
  const day = readCachedDaily(currentAccountOrNull())?.response.days.find((d) => d.local_date === viewedDate);
  return pillWeightLb(day?.body_mass_kg, bodyMassSource(day), localLb);
}

export function latestWeighInKg(effectiveDate: string, settings: Settings = loadStore().settings, days: Store["days"] = loadStore().days): number | null {
  let latest: { date: string; kg: number; priority: number } | null = null;
  const consider = (date: string, kg: number, priority: number) => {
    if (date <= effectiveDate && Number.isFinite(kg) && kg > 0 && (!latest || date > latest.date || (date === latest.date && priority > latest.priority))) latest = { date, kg, priority };
  };
  for (const d of readCachedDaily(currentAccountOrNull())?.response.days ?? []) if (typeof d.body_mass_kg === "number") consider(d.local_date, d.body_mass_kg, bodyMassSource(d) === "manual" ? 0 : 2);
  for (const d of Object.values(days)) if (typeof d.weightLb === "number") consider(d.date, lbToKg(d.weightLb), 1);
  if (latest) return (latest as { kg: number }).kg;
  const inputs = targetRevisionOn(settings, effectiveDate)?.inputs;
  return inputs?.weightSource === "weigh-in" && inputs.effectiveDate <= effectiveDate ? inputs.weightKg : null;
}

type MorningWeightOptions = WeighInOptions & { writeTargets?: typeof persistDerivedTargetRevisionSet; targetDate?: string; skipTargets?: boolean; predecessor?: TargetPredecessor };
export type MorningWeightResult = { ok: false; reason: string } | { ok: true; previousTargetRevisionId: string | null }
  | { ok: true; partial: "targets"; message: string; previousTargetRevisionId: string | null; targetRequestId?: string; kept?: true };

export function saveMorningWeight(viewedDate: string, lb: number, onStored: () => void, opts: MorningWeightOptions & { detailed: true }): Promise<MorningWeightResult>;
export function saveMorningWeight(viewedDate: string, lb: number, onStored: () => void, opts?: MorningWeightOptions): Promise<string | null>;
export async function saveMorningWeight(viewedDate: string, lb: number, onStored: () => void, opts: MorningWeightOptions & { detailed?: boolean } = {}): Promise<string | null | MorningWeightResult> {
  const h = opts.account ?? accountHandle();
  const gone = () => (opts.detailed ? { ok: false as const, reason: ACCOUNT_CHANGED_REASON } : null);
  const targetDate = opts.targetDate ?? targetDayFor();
  const beforeEffectiveKg = latestWeighInKg(targetDate, loadStore().settings);
  const previous = getDay(viewedDate)?.weightLb;
  updateDay(viewedDate, { weightLb: lb }); onStored();
  let refused: string | null;
  try { refused = await saveWeighIn(viewedDate, lb, { ...opts, account: h }); } catch (e) { if (e instanceof AccountChanged) return gone(); throw e; }
  if (!isCurrent(h)) return gone();
  // Revert only while the slot still holds this call's value, so overlapping saves don't clobber each other.
  if (refused && getDay(viewedDate)?.weightLb === lb) { updateDay(viewedDate, { weightLb: previous }); onStored(); }
  if (refused) return opts.detailed ? { ok: false, reason: refused } : refused;
  const store = loadStore();
  const prevRevId = store.settings.activeTargetProfile?.id ?? null;
  const effectiveKg = latestWeighInKg(targetDate, store.settings);
  // The weight can be right already, taken over from another phone, while the targets still rest on the wrong one.
  const made = targetRevisionOn(store.settings, targetDate)?.inputs, stale = made?.weightSource === "weigh-in" && effectiveKg === lbToKg(lb) && Math.abs(made.weightKg - effectiveKg) >= 0.001;
  if (opts.skipTargets || !isProfileComplete(store.settings) || (beforeEffectiveKg !== null && effectiveKg === beforeEffectiveKg && !stale)) {
    return opts.detailed ? { ok: true, previousTargetRevisionId: null } : null; // No revision was written, so Undo has none to put back.
  }
  const inForce = targetRevisionOn(store.settings, targetDate), own = !!inForce && isOwnTarget(inForce);
  const kept = (targetRequestId?: string): MorningWeightResult | string => (opts.detailed
    ? { ok: true, partial: "targets", message: TARGETS_KEPT_MESSAGE, previousTargetRevisionId: null, kept: true, ...(targetRequestId ? { targetRequestId } : {}) }
    : TARGETS_KEPT_MESSAGE);
  try {
    const result: TargetRevisionSet & { replaced?: string | null; kept?: true } = await (opts.writeTargets ?? persistDerivedTargetRevisionSet)(
      { settings: store.settings, latestWeighInKg: effectiveKg, today: targetDate, trainingWeekdays: store.settings.trainingWeekdays ?? [], source: targetSourceFor(store.settings) },
      { fetchImpl: opts.fetchImpl ?? fetch, predecessor: opts.predecessor, queueOnFailure: true, account: h },
    );
    if (!isCurrent(h)) return gone();
    // Meals, logs and settings can change during the request, so the revision joins the store as it is now.
    const now = loadStore();
    saveStoreFor(h, { ...now, settings: settingsWithTargetRevision(now.settings, result.revision) }); onStored();
    if (result.kept) return kept();
    // Undo puts back what this write replaced, which can be newer than the cached target, or nothing.
    const replaced = result.replaced === undefined ? prevRevId ?? result.predecessor?.id ?? null : result.replaced;
    return opts.detailed ? { ok: true, previousTargetRevisionId: replaced } : null;
  } catch (error) {
    if (error instanceof AccountChanged || !isCurrent(h)) return gone();
    const targetRequestId = error instanceof TargetRevisionQueuedError ? error.requestId : undefined;
    // Not sent yet: the server keeps the person's own target when it is.
    if (own && !isFinalRefusal(error)) return kept(targetRequestId);
    const message = isFinalRefusal(error) ? `Weight saved. Your targets were not changed: ${error.message}` : TARGETS_PARTIAL_MESSAGE;
    return opts.detailed ? { ok: true, partial: "targets", message, previousTargetRevisionId: isFinalRefusal(error) ? null : prevRevId, ...(targetRequestId ? { targetRequestId } : {}) } : message;
  }
}

export type DeleteMorningWeightResult = { ok: true } | { ok: false; reason: string };
/** With `lb`, only that weight goes: a newer one from another phone stays. */
export async function deleteMorningWeight(viewedDate: string, opts: Pick<WeighInOptions, "fetchImpl" | "account"> & { lb?: number } = {}): Promise<DeleteMorningWeightResult> {
  const reason = "Weight kept — log the right weight to replace it", h = opts.account ?? accountHandle();
  try {
    const res = await accountFetch(h, `/api/health/weigh-in?date=${encodeURIComponent(viewedDate)}${opts.lb === undefined ? "" : `&lb=${opts.lb}`}`, { method: "DELETE" }, { budget: "commit", fetchImpl: opts.fetchImpl });
    if (await isWeightChanged(h, res)) return { ok: false, reason: WEIGHT_CHANGED };
    return res.ok || res.status === 404 ? { ok: true } : { ok: false, reason };
  } catch (e) { rethrowAccountChanged(e); return { ok: false, reason }; }
}
