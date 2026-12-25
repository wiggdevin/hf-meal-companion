"use client";
/** A logged meal in place of the planned one: the slot counts from the log, as when it is logged from its card on Today. */
import type { TookPlace } from "@/lib/coach/actions/log-meal";
import type { AlreadyDone, ApplyResult, UndoWriteContext } from "@/lib/coach/apply-shared";
import { evidenceFor, writeSlot } from "@/lib/coach/plan-write";
import { readPlannedDay } from "@/lib/coach/shown-day-client";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { SLOT_LABELS } from "@/lib/meals";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { slotState } from "@/lib/plan/override-state";
import { isSkipped } from "@/lib/plan/skip-override";
import { getDay } from "@/lib/store";
import { COUNT_LOG_FAILURE, countLogOnce } from "@/lib/today/count-log-once";
import type { SlotId } from "@/lib/types";

type Logged = Extract<ApplyResult, { status: "applied" }> | AlreadyDone;
export async function inPlaceOfPlan(date: string, slot: SlotId, done: Logged, account: AccountHandle): Promise<Logged> {
  if (done.token?.kind !== "log_meal") return done;
  const planned = await readPlannedDay(account, date).catch(() => null), meal = planned?.day.slots.find((s) => s.slot === slot)?.meal;
  const day = getDay(date), before = day?.itemOverrides?.[slot], eaten = day?.eaten?.[slot] !== undefined, at = new Date().toISOString();
  if ((planned && !meal) || isSkipped(before)) return done;
  const outcome = await countLogOnce({ eaten, before, baseMealId: meal?.id ?? null }, {
    isCurrent: () => isCurrent(account), saveOverride: (shell) => saveItemOverride(date, slot, shell), saveEaten: (when) => saveEatenSlot(date, slot, when, when),
  }, () => at);
  if (outcome === "already-eaten" || outcome === "stale") return done;
  const said = outcome === "counted" ? `${SLOT_LABELS[slot]} counts from this log now, not from the plan.` : COUNT_LOG_FAILURE;
  const instead: TookPlace = { slot, previous: before ?? null, left: slotState(getDay(date)?.itemOverrides?.[slot]), eatenAt: at };
  return { ...done, token: { ...done.token, ...(outcome === "plan-kept" ? {} : { instead }) }, notices: [said] };
}

/** For Undo: the planned meal comes back, unless someone changed the slot since. */
export async function backToPlan(date: string, { slot, previous, left, eatenAt }: TookPlace, account: AccountHandle, rules: UndoWriteContext["rules"]): Promise<void> {
  if (slotState(getDay(date)?.itemOverrides?.[slot]) !== left) return;
  await writeSlot({ account, date, slot, mode: "undo", evidence: evidenceFor(account, rules ?? "unstamped"), hidden: true, edit: () => (
    { shows: !previous || previous.followPlan ? "plan" : previous.components, recipe: previous, write: (opts) => saveItemOverride(date, slot, previous, opts) }) });
  const mark = getDay(date)?.eaten?.[slot];
  if (mark && Date.parse(mark) === Date.parse(eatenAt)) await saveEatenSlot(date, slot, null, new Date().toISOString());
}
