"use client";
/** One date as a rest day or a training day, as the day type menu on Today sets it. The targets and the meal times of that date follow. */
import type { CoachAction } from "@/lib/coach/actions";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { AlreadyDone, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { dayTypeChoiceChanges, dayTypeChoices } from "@/lib/plan-day";
import { dayTypeChoicePatch, savePlanDay } from "@/lib/plan-day-client";
import { loadStore } from "@/lib/store";
import { resolveTargets, targetDayType } from "@/lib/targets";
import type { DayType, StoredDay } from "@/lib/types";

type Action = Extract<CoachAction, { kind: "set_day_type" }>;
type Token = Extract<UndoToken, { kind: "set_day_type" }>;
const ID = { rest: "rest", training: "training", schedule: "clear" } as const;
const kcal = (n: number) => `${Math.round(n).toLocaleString("en-US")} kcal`;
const typeOf = (date: string, override: DayType | null): DayType => targetDayType(date, override ?? undefined, loadStore().settings);
const named = (type: DayType) => (type === "rest" ? "rest day" : "training day");
class Moved extends Error {}
/** The day is looked at again right before the write: Today, or another phone, can have set it. */
const still = (want: DayType | null) => (day: StoredDay | undefined) => { if ((day?.dayTypeOverride ?? null) !== want) throw new Moved(); };

function targetsLine(date: string, before: DayType, after: DayType): string[] {
  const { settings } = loadStore(), now = resolveTargets(after, settings, date)?.macros, then = resolveTargets(before, settings, date)?.macros;
  if (!now || !then) return [];
  return Math.round(now.kcal) === Math.round(then.kcal) && Math.round(now.protein) === Math.round(then.protein) ? [`Your food targets stay ${kcal(now.kcal)}: they are the same on rest and training days.`]
    : [`Your food for that day: ${kcal(now.kcal)} and ${Math.round(now.protein)} g protein. It was ${kcal(then.kcal)}.`];
}

export async function applyDayType({ date, dayAs, workout }: Action, account: AccountHandle): Promise<ApplyResult | AlreadyDone> {
  const previous = loadStore().days[date]?.dayTypeOverride ?? null, before = typeOf(date, previous);
  const choice = dayTypeChoices(before, date, previous !== null).find((c) => c.id === ID[dayAs])!;
  const planned = workout ? [`${workout} is still on your training plan for that day. Ask me to move it, if you do not want it there.`] : [];
  if (!dayTypeChoiceChanges(choice, before, previous !== null)) {
    return { status: "applied", notices: [dayAs === "schedule" ? `${dayLabel(date)} follows your schedule already: it is a ${named(before)}.` : `${dayLabel(date)} is a ${named(before)} already. Nothing changed.`, ...planned] };
  }
  try { await savePlanDay(date, dayTypeChoicePatch(choice), { account, guard: still(previous) }); }
  catch (e) {
    rethrowAccountChanged(e);
    return { status: "failed", reason: e instanceof Moved ? "That day changed just now, so I left it alone. Look at it and ask me again." : "That did not save, so nothing changed. Try again." };
  }
  const after = typeOf(date, choice.dayType), said = dayAs === "schedule" ? [`On your schedule it is a ${named(after)}.`] : [];
  return { status: "applied", token: { kind: "set_day_type", date, previous, written: choice.dayType }, notices: [...said, ...(after === before ? [] : targetsLine(date, before, after)), ...planned] };
}

export async function undoDayType({ date, previous, written }: Token, account: AccountHandle): Promise<UndoOutcome> {
  if ((loadStore().days[date]?.dayTypeOverride ?? null) === previous) return { already: true };
  try { await savePlanDay(date, { dayTypeOverride: previous }, { account, guard: still(written) }); }
  catch (e) { throw e instanceof Moved ? new Error(`${dayLabel(date)} changed since, so Undo left it alone.`) : e; }
}
