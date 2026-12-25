"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { EatenPlate } from "@/lib/coach/actions/mark-eaten";
import type { ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { readPlannedDay } from "@/lib/coach/shown-day-client";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { SLOT_LABELS } from "@/lib/meals";
import { saveEatenSlot } from "@/lib/plan-day-client";
import { isLoggedShell } from "@/lib/plan/eaten-estimate";
import { slotState } from "@/lib/plan/override-state";
import { plannedRuleMark } from "@/lib/rule-mark";
import { getDay } from "@/lib/store";

type EatenAction = Extract<CoachAction, { kind: "mark_eaten" | "mark_not_eaten" }>;
type EatenToken = Extract<UndoToken, { kind: "mark_eaten" | "mark_not_eaten" }>;
/** Today asks for the same meals to be saved with their mark (`toggleEaten`). */
const PICKED = /^(suggested|recipe):/;
const kcalOf = (name: string, kcal: number) => `${name}, ${Math.round(kcal)} kcal.`;

export async function applyMarkEaten({ kind, date, slot }: EatenAction, account: AccountHandle): Promise<ApplyResult> {
  const fail = (reason: string): ApplyResult => ({ status: "failed", reason }), name = SLOT_LABELS[slot], eat = kind === "mark_eaten";
  const planned = await readPlannedDay(account, date).catch(() => null);
  const now = planned?.day.slots.find((s) => s.slot === slot), stored = getDay(date), override = stored?.itemOverrides?.[slot];
  if (!planned) return fail(`I could not read your plan just now, so I left ${name} as it is. Try again, or mark it on Today.`);
  if (!now?.meal) return fail(`No meal is planned for ${name} on ${dayLabel(date)}.`);
  const { meal, components } = now, plate: EatenPlate | undefined = PICKED.test(meal.id) && components.length ? { baseMealId: meal.id, title: meal.name, components } : undefined;
  if (now.eaten === eat) return fail(eat ? `${name} is marked as eaten already.` : `${name} is not marked as eaten.`);
  if (eat) {
    if (planned.recipes.some((r) => meal.id === `recipe:${r.recipeRevisionId}`)) return fail(`${name} is a recipe that you planned. Mark it on Today, where you say how much of it you ate.`);
    if (plannedRuleMark(now)) return fail(`${name} has a mark from your food rules. Look at it on Today, and mark it there if you ate it.`);
    const logged = stored?.extras?.filter((e) => e.slot === slot) ?? [];
    if (logged.length) return fail(`Your log has ${logged.map((e) => e.name).join(" and ")} for ${name} already. If you ate the planned meal too, mark it on Today.`);
  } else if (stored?.consumedSlots?.[slot] || isLoggedShell(override)) return fail(`${name} counts from what you logged, so I left it as it is. Change it on Today.`);
  const at = new Date().toISOString(), was = now.eatenAt ?? at;
  const saved = await saveEatenSlot(date, slot, eat ? at : null, at, plate);
  return { status: "applied", notices: [kcalOf(meal.name, now.macros.kcal)],
    token: { kind, date, slot, eatenAt: eat ? at : was, left: slotState(saved.itemOverrides?.[slot]), ...(plate && !eat ? { plate } : {}) } };
}

const sameTime = (a: string | undefined, b: string) => a !== undefined && Date.parse(a) === Date.parse(b);
export async function undoMarkEaten({ kind, date, slot, eatenAt, left, plate }: EatenToken, account: AccountHandle): Promise<UndoOutcome> {
  assertCurrent(account);
  const day = getDay(date), mark = day?.eaten?.[slot], at = new Date().toISOString();
  if (kind === "mark_eaten" ? !mark : sameTime(mark, eatenAt)) return { already: true };
  if (kind === "mark_eaten" ? !sameTime(mark, eatenAt) : !!mark || slotState(day?.itemOverrides?.[slot]) !== left) throw new Error(`${SLOT_LABELS[slot]} has changed since, so Undo left it alone.`);
  await saveEatenSlot(date, slot, kind === "mark_eaten" ? null : eatenAt, at, plate);
}
