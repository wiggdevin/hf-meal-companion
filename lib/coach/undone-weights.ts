"use client";
/**
 * JG-024: a weigh-in card keeps the id of the targets from before it. When the weigh-in that made those targets is taken back,
 * this list leads on to the targets from before that one, as removing a link from a chain does.
 */
import type { TargetProfile } from "@/lib/api-types";
import { MAX_DAILY_WINDOW_DAYS } from "@/lib/body-window";
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { fetchDaily } from "@/lib/health-client";
import { withinBudget } from "@/lib/fetch-with-deadline";
import type { DailyHealthRow } from "@/lib/health/contract";
import { bodyMassSource } from "@/lib/health/daily";
import { kgToTypedLb, lbToKg } from "@/lib/health/units";
import { isOwnTarget, targetSourceFor } from "@/lib/profile/derive";
import { isoDaysBefore } from "@/lib/settings/date";
import { loadStore } from "@/lib/store";
import { allRows, getMeta, putMeta } from "@/lib/sync/idb";
import { persistDerivedTargetRevisionSet } from "@/lib/targets/client";
import { targetRevisionFromProfile } from "@/lib/targets/revision";
import type { TargetRevision } from "@/lib/types";

const KEY = "undone_weights", KEPT = 50;
/** `lb` is the weight that made the targets. A restored copy has none: it always leads on to its original. */
type Link = { before: string; lb?: number };
const read = (h: AccountHandle) => getMeta<Record<string, Link>>(h, KEY).then((v) => v ?? {}, (): Record<string, Link> => ({}));

/** `guess`: these targets rest on the weight that was taken back, but maybe another weigh-in with the same weight made them. A link that is there stays. */
export async function leadOn(h: AccountHandle, links: Record<string, Link>, guess?: string, to?: Link): Promise<void> {
  const had = await read(h), seen = new Set<string>();
  let at = guess;
  while (at && had[at] && had[at].lb === undefined && !seen.has(at)) { seen.add(at); at = had[at].before; }
  const kept = { ...had, ...(at && to && !had[at] && at !== to.before ? { [at]: to } : {}), ...links };
  await putMeta(h, KEY, Object.fromEntries(Object.entries(kept).slice(-KEPT))).catch(() => undefined);
}
/** The targets to restore instead of `id`. `isNewest` tells that the newest weigh-in left on the phone has this weight. */
export async function targetsBefore(h: AccountHandle, id: string, isNewest: (lb: number) => boolean): Promise<string> {
  const links = await read(h), seen = new Set<string>();
  let at = id;
  for (let link = links[at]; link && !seen.has(at) && !(link.lb !== undefined && isNewest(link.lb)); link = links[at]) { seen.add(at); at = link.before; }
  return at;
}

/** A weigh-in that this phone may not hold: one of a scale or of another phone. */
export type WeighIn = { date: string; weightLb?: number; scale?: true };
export const weighInsOf = (days: readonly DailyHealthRow[]): WeighIn[] => days.flatMap((d) => (d.body_mass_kg === null ? [] : [{ date: d.local_date, weightLb: kgToTypedLb(d.body_mass_kg), ...(bodyMassSource(d) === "manual" ? {} : { scale: true as const }) }]));
const firstDay = (last: string) => isoDaysBefore(last, MAX_DAILY_WINDOW_DAYS - 1);
/** The days that the server has, or null when this phone cannot read them in time. It also puts this phone's own copies right. */
export const readServerDays = (h: AccountHandle, last: string, fetchImpl?: typeof fetch): Promise<DailyHealthRow[] | null> =>
  withinBudget(fetchDaily(h, firstDay(last), last, { fetchImpl, cache: false }).then((r) => r.response?.days ?? null), "undo", null);

/**
 * The links are only on the phone that took a weigh-in back. When another phone did that, the targets with this `id` can rest on a weight that
 * is gone. Then this gives the weight that they should rest on, null for the one of the profile. It is undefined when they are fine.
 * `back`: they are from before the card. A weight for an earlier day that was logged after the card made no targets, so it counts here.
 */
export async function weightInstead(h: AccountHandle, id: string, left: readonly WeighIn[], today: string, back = false): Promise<number | null | undefined> {
  const { activeTargetProfile, targetHistory } = loadStore().settings, from = firstDay(today);
  const rows = (await allRows(h, "target_profiles").catch((e) => { rethrowAccountChanged(e); return []; })).map((r) => targetRevisionFromProfile(r as TargetProfile));
  const all = [...rows, ...(targetHistory ?? []), activeTargetProfile].filter((r): r is TargetRevision => !!r?.inputs && "effectiveFrom" in r && !isOwnTarget(r));
  const own = all.find((r) => r.id === id), had = left.filter((d) => d.date <= today && d.weightLb !== undefined);
  // A scale hides the typed weight of its day, so this phone's copy of that one can be gone on the server.
  const days = had.filter((d) => d.scale || !had.some((s) => s.scale && s.date === d.date));
  // A weigh-in from before the days that were read cannot be looked up, but the targets of that time tell of it.
  const older = all.filter((r) => r.inputs.weightSource === "weigh-in" && r.effectiveFrom < from).sort((a, b) => b.revision - a.revision);
  if (!own) return undefined;
  const same = (kg: number) => Math.abs(kg - own.inputs.weightKg) < 0.001, weighed = own.inputs.weightSource === "weigh-in";
  const newestOf = (list: readonly WeighIn[]) => list.reduce<WeighIn | undefined>((a, d) => (a && a.date >= d.date ? a : d), undefined);
  const its = weighed ? newestOf(days.filter((d) => same(lbToKg(d.weightLb!)))) : undefined, typed = back ? newestOf(days.filter((d) => !d.scale)) : undefined;
  if (typed && !same(lbToKg(typed.weightLb!)) && !(its && its.date >= typed.date)) return lbToKg(typed.weightLb!);
  if (!weighed || its || older.some((r) => same(r.inputs.weightKg))) return undefined;
  const newest = newestOf(days);
  return newest ? lbToKg(newest.weightLb!) : older[0]?.inputs.weightKg ?? null;
}
/** The server makes the targets from this weight, as after a new weigh-in. They do not wait for a connection: a newer weight can come in between. */
export const targetsOfWeight = async (h: AccountHandle, latestWeighInKg: number | null, today: string, fetchImpl?: typeof fetch): Promise<TargetRevision> => {
  const { settings } = loadStore();
  return (await persistDerivedTargetRevisionSet({ settings, latestWeighInKg, today, trainingWeekdays: settings.trainingWeekdays ?? [], source: targetSourceFor(settings) },
    { fetchImpl, account: h, guarded: true })).revision;
};
