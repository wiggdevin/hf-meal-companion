"use client";
/** A logged meal in place of the planned one: the slot counts from the log, as when it is logged from its card on Today. */
import type { TookPlace } from "@/lib/coach/actions/log-meal";
import type { AlreadyDone, ApplyResult, UndoToken, UndoWriteContext } from "@/lib/coach/apply-shared";
import { evidenceFor, writeSlot } from "@/lib/coach/plan-write";
import { readPlannedDay } from "@/lib/coach/shown-day-client";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { logsOf } from "@/lib/log/logs-of";
import { SLOT_LABELS } from "@/lib/meals";
import { slotListFor } from "@/lib/plan";
import { saveItemOverride, saveSlotAndMark } from "@/lib/plan-day-client";
import { slotState } from "@/lib/plan/override-state";
import { isSkipped } from "@/lib/plan/skip-override";
import { getDay, loadStore } from "@/lib/store";
import { COUNT_LOG_FAILURE, countLogOnce } from "@/lib/today/count-log-once";
import type { SlotId } from "@/lib/types";

type LogToken = Extract<UndoToken, { kind: "log_meal" }>;
type Logged = Extract<ApplyResult, { status: "applied" }> | AlreadyDone;
export async function inPlaceOfPlan(date: string, slot: SlotId, done: Logged, account: AccountHandle): Promise<Logged> {
  const { token } = done; if (token?.kind !== "log_meal") return done;
  const planned = await readPlannedDay(account, date).catch(() => null), meal = planned?.day.slots.find((s) => s.slot === slot)?.meal;
  const day = getDay(date), before = day?.itemOverrides?.[slot], eaten = day?.eaten?.[slot] !== undefined, at = new Date().toISOString();
  if (planned ? !meal : !before && !slotListFor("rest", loadStore().settings, date).includes(slot)) return done;
  if (isSkipped(before)) return done;
  // The mark comes with the slot, in one write.
  const outcome = await countLogOnce({ eaten, before, baseMealId: meal?.id ?? null }, { isCurrent: () => isCurrent(account), saveEaten: async () => {},
    saveOverride: (shell) => (eaten ? saveItemOverride(date, slot, shell) : saveSlotAndMark(date, slot, shell, at, at)) }, () => at);
  if (outcome === "stale") return done;
  const others = (await logsOf(account, date, slot)).filter((e) => e.id !== token.entryId);
  const both = others.length ? [`Your log has ${others.map((e) => e.name).join(" and ")} for ${SLOT_LABELS[slot]} too, and that counts as well. Delete it if you did not eat it.`] : [];
  if (outcome === "already-eaten") return both.length ? { ...done, token, notices: both } : done;
  if (outcome === "plan-kept") return { ...done, token, notices: [COUNT_LOG_FAILURE] };
  const instead: TookPlace = { slot, previous: before ?? null, left: slotState(getDay(date)?.itemOverrides?.[slot]), eatenAt: at, ...(others.length ? { beside: others.map((e) => e.id) } : {}) };
  return { ...done, token: { ...token, instead }, notices: [`${SLOT_LABELS[slot]} counts from this log now, not from the plan.`, ...both] };
}

/** For Undo: the meal comes back as it was, unless someone changed the slot since, or a later log stands for that meal too. */
export async function backToPlan({ date, entryId, instead }: LogToken & { instead: TookPlace }, account: AccountHandle, rules: UndoWriteContext["rules"]): Promise<void> {
  const { slot, previous, left, eatenAt, beside = [] } = instead;
  if (slotState(getDay(date)?.itemOverrides?.[slot]) !== left || (await logsOf(account, date, slot)).some((e) => e.id !== entryId && !beside.includes(e.id))) return;
  const marked = () => { const mark = getDay(date)?.eaten?.[slot]; return mark !== undefined && Date.parse(mark) === Date.parse(eatenAt); };
  await writeSlot({ account, date, slot, mode: "undo", evidence: evidenceFor(account, rules === undefined ? "unstamped" : rules), hidden: true, edit: () => (
    { shows: !previous || previous.followPlan ? "plan" : previous.components, recipe: previous,
      write: (opts) => (marked() ? saveSlotAndMark(date, slot, previous, null, new Date().toISOString(), opts) : saveItemOverride(date, slot, previous, opts)) }) });
}
