"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { EatenPlate, SeenMeal } from "@/lib/coach/actions/mark-eaten";
import { NOT_MARKED } from "@/lib/coach/actions/shared";
import type { AlreadyDone, ApplyContext, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { shownAs } from "@/lib/coach/shown-day";
import { readPlannedDay, seenMeal } from "@/lib/coach/shown-day-client";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { logsOf } from "@/lib/log/logs-of";
import { SLOT_LABELS } from "@/lib/meals";
import { saveEatenSlot } from "@/lib/plan-day-client";
import { isLoggedShell } from "@/lib/plan/eaten-estimate";
import { slotState } from "@/lib/plan/override-state";
import { plannedRuleMark } from "@/lib/rule-mark";
import { getDay } from "@/lib/store";
import type { ResolvedDay } from "@/lib/types";

type EatenAction = Extract<CoachAction, { kind: "mark_eaten" | "mark_not_eaten" }>;
type EatenToken = Extract<UndoToken, { kind: "mark_eaten" | "mark_not_eaten" }>;
/** Today asks for the same meals to be saved with their mark (`toggleEaten`). */
const PICKED = /^(suggested|recipe):/;
const sameMeal = (slot: ResolvedDay["slots"][number], was: SeenMeal) => { const is = shownAs(slot); return is.title === was.title && is.kcal === was.kcal; };
const said = (name: string, kcal: number) => `${name} (${Math.round(kcal)} kcal)`;

/** All marks of an answer (`messageId`) are of the meals that were there before the first one. */
export async function applyMarkEaten({ kind, date, slot, was: told }: EatenAction, account: AccountHandle, { messageId, again }: Pick<ApplyContext, "messageId" | "again"> = {}): Promise<ApplyResult | AlreadyDone> {
  const fail = (reason: string): ApplyResult => ({ status: "failed", reason }), name = SLOT_LABELS[slot], eat = kind === "mark_eaten";
  const seen = () => messageId ? seenMeal(account, date, slot, messageId) : undefined, lost = again && !told && !seen();
  const planned = await readPlannedDay(account, date, messageId ?? undefined).catch(() => null), logged = await logsOf(account, date, slot);
  const now = planned?.day.slots.find((s) => s.slot === slot), stored = getDay(date), override = stored?.itemOverrides?.[slot];
  if (!planned) return fail(`I could not read your plan just now, so I left ${name} as it is. Try again, or mark it on Today.`);
  if (!now?.meal) return fail(`No meal is planned for ${name} on ${dayLabel(date)}.`);
  // It is as they asked: the mark of an earlier try can have been saved with its answer lost.
  if (now.eaten === eat) return { status: "applied", notices: [`${name} was ${eat ? "marked as eaten already" : "not marked as eaten"}.`] };
  if (eat && lost) return fail(`I cannot tell any more which meal you had for ${name}. If it was ${said(now.meal.name, now.macros.kcal)}, mark it on Today.`);
  const mine = told ? [seen(), seenMeal(account, date, slot, null), now].find((s) => s && sameMeal(s, told)) : seen() ?? now;
  if (!mine?.meal) return fail(`${name} was ${said(told!.title, told!.kcal)} when you told me, and it is ${said(now.meal.name, now.macros.kcal)} now. If you ate it, mark it on Today.`);
  const { meal, components } = mine, plate: EatenPlate | undefined = PICKED.test(meal.id) && components.length ? { baseMealId: meal.id, title: meal.name, components } : undefined;
  if (eat) {
    if (planned.recipes.some((r) => meal.id === `recipe:${r.recipeRevisionId}`)) return fail(NOT_MARKED.recipe(name));
    if (plannedRuleMark(mine)) return fail(NOT_MARKED.rules(name));
    if (logged.length) return fail(NOT_MARKED.logged(name, logged.map((e) => e.name)));
  } else if (stored?.consumedSlots?.[slot] || isLoggedShell(override)) return fail(`${name} counts from what you logged, so I left it as it is. Change it on Today.`);
  const at = new Date().toISOString(), was = now.eatenAt ?? at;
  const saved = await saveEatenSlot(date, slot, eat ? at : null, at, plate);
  return { status: "applied", notices: [`${meal.name}, ${Math.round(mine.macros.kcal)} kcal.`],
    token: { kind, date, slot, eatenAt: eat ? at : was, left: slotState(saved.itemOverrides?.[slot]), ...(eat ? {} : { logged: logged.map((e) => e.id), ...(plate ? { plate } : {}) }) } };
}

const sameTime = (a: string | undefined, b: string) => a !== undefined && Date.parse(a) === Date.parse(b);
export async function undoMarkEaten({ kind, date, slot, eatenAt, left, logged, plate }: EatenToken, account: AccountHandle): Promise<UndoOutcome> {
  assertCurrent(account);
  const logs = kind === "mark_not_eaten" ? await logsOf(account, date, slot) : [];
  const day = getDay(date), mark = day?.eaten?.[slot], at = new Date().toISOString();
  if (kind === "mark_eaten" ? !mark : sameTime(mark, eatenAt)) return { already: true };
  if (kind === "mark_eaten" ? !sameTime(mark, eatenAt) : !!mark || slotState(day?.itemOverrides?.[slot]) !== left) throw new Error(`${SLOT_LABELS[slot]} has changed since, so Undo left it alone.`);
  const since = logs.find((e) => !logged?.includes(e.id));
  if (since) throw new Error(`Your log has ${since.name} for ${SLOT_LABELS[slot]} now, so Undo left it alone.`);
  await saveEatenSlot(date, slot, kind === "mark_eaten" ? null : eatenAt, at, plate);
}
