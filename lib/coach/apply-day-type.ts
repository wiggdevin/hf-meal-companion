"use client";
/** Dates as rest days or training days, as the day type menu on Today sets them. The targets and the meal times of a date follow. */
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
const kcal = (n: number) => `${Math.round(n).toLocaleString("en-US")} kcal`, grams = (n: number) => `${Math.round(n)} g`;
const lockOf = (date: string) => loadStore().days[date]?.dayTypeOverride ?? null;
const typeOf = (date: string, override: DayType | null): DayType => targetDayType(date, override ?? undefined, loadStore().settings);
const named = (type: DayType) => (type === "rest" ? "rest day" : "training day");
const listed = (all: readonly string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
const them = (n: number) => (n === 1 ? "it" : "them");
class Moved extends Error {}
/** The day is looked at again right before the write: Today, or another phone, can have set it. */
const still = (want: DayType | null) => (day: StoredDay | undefined) => { if ((day?.dayTypeOverride ?? null) !== want) throw new Moved(); };

function targetsLine(date: string, before: DayType, after: DayType, one: boolean): string[] {
  const { settings } = loadStore(), now = resolveTargets(after, settings, date)?.macros, then = resolveTargets(before, settings, date)?.macros;
  if (!now || !then) return [];
  const same = (keys: readonly ("kcal" | "protein" | "carbs" | "fat")[]) => keys.every((k) => Math.round(now[k]) === Math.round(then[k]));
  if (same(["kcal", "protein", "carbs", "fat"])) return [`Your food targets stay ${kcal(now.kcal)}: they are the same on rest and training days.`];
  const food = one ? "Your food for that day" : `Your food on a ${named(after)}`;
  return same(["kcal", "protein"]) ? [`${food}: still ${kcal(now.kcal)} and ${grams(now.protein)} protein, with ${grams(now.carbs)} carbs and ${grams(now.fat)} fat.`]
    : [`${food}: ${kcal(now.kcal)} and ${grams(now.protein)} protein. ${one ? "It was" : `On a ${named(before)} it is`} ${kcal(then.kcal)}.`];
}

export async function applyDayType({ dates, dayAs, workouts = [] }: Action, account: AccountHandle): Promise<ApplyResult | AlreadyDone> {
  const one = dates.length === 1, done: Token["days"] = [], food = new Map<DayType, string[]>(), already: string[] = [], failed: string[] = [];
  let moved = false;
  for (const date of dates) {
    const previous = lockOf(date), before = typeOf(date, previous), choice = dayTypeChoices(before, date, previous !== null).find((c) => c.id === ID[dayAs])!;
    if (!dayTypeChoiceChanges(choice, before, previous !== null)) { already.push(date); continue; }
    try { await savePlanDay(date, dayTypeChoicePatch(choice), { account, guard: still(previous) }); }
    catch (e) { rethrowAccountChanged(e); moved ||= e instanceof Moved; failed.push(date); continue; }
    done.push({ date, previous, written: choice.dayType });
    const after = typeOf(date, choice.dayType);
    if (after !== before && !food.has(after)) food.set(after, targetsLine(date, before, after, one));
  }
  const days = (all: readonly string[]) => listed(all.map(dayLabel)), stays = workouts.filter((w) => !failed.includes(w.date)), n = stays.length;
  const planned = n ? [`${one ? stays[0].name : listed(stays.map((w) => `${w.name} (${dayLabel(w.date)})`))} ${n === 1 ? "is" : "are"} still on your training plan${one ? " for that day" : ""}. Ask me to move ${them(n)}, if you do not want ${them(n)} there.`] : [];
  if (!done.length && failed.length) {
    return { status: "failed", reason: moved ? `${one ? "That day" : days(failed)} changed just now, so I left ${them(failed.length)} alone. Look at ${them(failed.length)} and ask me again.` : "That did not save, so nothing changed. Try again." };
  }
  if (!done.length) {
    const type = named(typeOf(dates[0], lockOf(dates[0])));
    return { status: "applied", notices: [!one ? `These days are ${dayAs === "schedule" ? "on your schedule" : `${dayAs} days`} already. Nothing changed.`
      : dayAs === "schedule" ? `${dayLabel(dates[0])} follows your schedule already: it is a ${type}.` : `${dayLabel(dates[0])} is a ${type} already. Nothing changed.`, ...planned] };
  }
  return { status: "applied", token: { kind: "set_day_type", days: done }, notices: [
    ...(one && dayAs === "schedule" ? [`On your schedule it is a ${named(typeOf(dates[0], null))}.`] : []),
    ...(already.length > 3 ? [`${already.length} of the days were like that already.`] : already.length ? [`${days(already)} ${already.length === 1 ? "was" : "were"} like that already.`] : []),
    ...(failed.length ? [`${days(failed)} did not change. Look at ${them(failed.length)} and ask me again.`] : []),
    ...[...food.values()].flat(), ...planned,
  ] };
}

export async function undoDayType({ days }: Token, account: AccountHandle): Promise<UndoOutcome> {
  const open = days.filter((d) => lockOf(d.date) !== d.previous), left: string[] = [], failed: string[] = [];
  if (!open.length) return { already: true };
  for (const { date, previous, written } of open) {
    try { await savePlanDay(date, { dayTypeOverride: previous }, { account, guard: still(written) }); }
    catch (e) { rethrowAccountChanged(e); (e instanceof Moved ? left : failed).push(dayLabel(date)); }
  }
  // On another phone a change of one of the dates can still be on its way, so the card names what it did not take back.
  const same = days.filter((d) => !open.includes(d)).map((d) => dayLabel(d.date));
  const note = [...(left.length ? [`${listed(left)} changed since, so Undo left ${them(left.length)} alone.`] : []), ...(same.length ? [`${listed(same)} ${same.length === 1 ? "was" : "were"} back already.`] : [])].join(" ");
  if (failed.length) throw new Error(`${listed(failed)} did not go back. Try Undo again.${note && ` ${note}`}`);
  if (!note) return undefined;
  if (left.length && left.length === open.length) throw new Error(note);
  return { note };
}
