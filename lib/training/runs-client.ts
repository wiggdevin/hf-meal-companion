// Changes the plan of runs or rides that this phone holds, and takes that back.
import type { AccountHandle } from "@/lib/device/account";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { clearEndurancePlan, enduranceName, makeEndurancePlan, readEndurancePlan, saveEndurancePlan, type EndurancePlan, type Sport } from "@/lib/training/endurance-plan";
import { NOT_STORED } from "@/lib/training/moves";
import { checkRuns, SEEN_AHEAD, type NamedRun, type RunsAsk, type RunsView } from "@/lib/training/run-changes";

export type RunsReceipt = { sport: Sport; before: EndurancePlan | null; after: EndurancePlan | null };
export type RunsResult = { state: "changed"; receipt: RunsReceipt } | { state: "refused"; reason: string };
const CHANGED = "Your plan changed since then, so nothing changed now. Ask again.", STAYS = "Your plan changed since then, so it stays as it is.";

export const viewOf = ({ start, sport, paceSecondsPerKm, sessions }: EndurancePlan): RunsView =>
  ({ start, pace: paceSecondsPerKm, days: sessions.map((s) => ({ date: s.date, workout: enduranceName({ kind: s.kind, easier: false }, sport), easier: s.easier })) });
const put = (h: AccountHandle, sport: Sport, plan: EndurancePlan | null) => (plan ? saveEndurancePlan(h, plan) : clearEndurancePlan(h, sport));
const on = (list: readonly NamedRun[], date: string) => list.some((x) => x.date === date);

/** `told`: what the person was told of each day. Another run there means that this is not the plan that they spoke of. `was`: the plan that stops or is replaced. */
export function changeRuns(h: AccountHandle, ask: RunsAsk, told: readonly NamedRun[], today: string, was?: string): RunsResult {
  const before = readEndurancePlan(h, ask.sport), done = checkRuns(before && viewOf(before), ask, today);
  if ("reason" in done) return { state: "refused", reason: done.reason };
  const { easier, planned, pace } = done, seen = before?.sessions.some((s) => s.date >= today && s.date <= shiftCalendarDay(today, SEEN_AHEAD)) ? before.start : undefined;
  if (ask.stop ? was !== undefined && was !== before?.start : ask.start !== undefined && was !== seen) return { state: "refused", reason: CHANGED };
  if (told.some((t) => ![...easier, ...planned].some((d) => d.date === t.date && d.workout === t.workout))) return { state: "refused", reason: CHANGED };
  const base = ask.stop ? null : ask.start === undefined ? before : makeEndurancePlan(ask.start, ask.sport, null);
  const after = base && { ...base, paceSecondsPerKm: pace, sessions: base.sessions.map((s) => ({ ...s, easier: on(easier, s.date) || (s.easier && !on(planned, s.date)) })) };
  return put(h, ask.sport, after) ? { state: "changed", receipt: { sport: ask.sport, before, after } } : { state: "refused", reason: NOT_STORED };
}

const days = (plan: EndurancePlan | null) => plan && JSON.stringify([plan.start, plan.sessions.map((s) => `${s.id} ${s.date}`).sort()]);
/** A plan that was replaced or stopped comes back only while the one that took its place is as it was made. In a plan that stayed, only what this
 *  changed goes back: a run that moved to another day since then stays there. */
export function undoRuns(h: AccountHandle, { sport, before, after }: RunsReceipt): { ok: boolean; reason?: string } {
  const now = readEndurancePlan(h, sport), refused = { ok: false, reason: STAYS }, stored = (ok: boolean) => (ok ? { ok } : { ok, reason: NOT_STORED });
  if (days(before) !== days(after)) return JSON.stringify(now) === JSON.stringify(after) ? stored(put(h, sport, before)) : refused;
  if (!now || !before || !after || now.start !== after.start) return refused;
  const easierIn = (plan: EndurancePlan, id: string) => plan.sessions.find((s) => s.id === id)?.easier, paced = before.paceSecondsPerKm !== after.paceSecondsPerKm;
  const mine = now.sessions.filter((s) => easierIn(before, s.id) !== easierIn(after, s.id));
  if (mine.some((s) => s.easier !== easierIn(after, s.id)) || (paced && now.paceSecondsPerKm !== after.paceSecondsPerKm)) return refused;
  return stored(put(h, sport, { ...now, paceSecondsPerKm: paced ? before.paceSecondsPerKm : now.paceSecondsPerKm, sessions: now.sessions.map((s) => (mine.includes(s) ? { ...s, easier: !s.easier } : s)) }));
}
