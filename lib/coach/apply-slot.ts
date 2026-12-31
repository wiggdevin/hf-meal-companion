"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { isSeries } from "@/lib/coach/actions/set-slot-meal";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { addComponent, removeComponent, replaceComponent } from "@/lib/plan/slot-override";
import { saveMealEdit } from "@/lib/plan-day-client";
import { amountReason, componentFor, componentsFor, incompleteReason, matchIndex, mealName, round1, sameComponent, sameComponents,
  markPartlySaved, type ApplyContext, type ApplyResult, type SlotContext, type SlotItemEdit, type SlotUndoState, type UndoOutcome, type UndoToken,
  type UndoWriteContext } from "@/lib/coach/apply-shared";
import { noteLineWrite, onlyLinesSince } from "@/lib/coach/line-chain";
import { evidenceFor, openDates, orRefused, Refused, stillAhead, writeSlot, type PlanEdit } from "@/lib/coach/plan-write";
import type { FoodComponent, SlotId, StoredDay } from "@/lib/types";
import { AccountChanged, accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";

type SlotItemAction = Extract<CoachAction, { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item" }>;
type PlanMealsAction = Extract<CoachAction, { kind: "plan_meals" }>;
type SetSlotMealAction = Extract<CoachAction, { kind: "set_slot_meal" }>;
type Ctx = Partial<Pick<ApplyContext, "account" | "recheck" | "rules" | "tz" | "now">>;
type Failure = { date: string; error: unknown };
const datesOf = (failures: readonly Failure[]) => [...new Set(failures.map(({ date }) => date))].join(", ");

/** Scales the line's own numbers; refuses non-gram lines instead of substituting catalog macros. */
function resizedLine(current: FoodComponent, grams: number): FoodComponent | null {
  if (current.unit !== "g" || !(current.qty > 0)) return null;
  const s = grams / current.qty, m = current.macros;
  return { ...current, qty: grams, macros: { kcal: Math.round(m.kcal * s), protein: round1(m.protein * s), carbs: round1(m.carbs * s), fat: round1(m.fat * s) } };
}
const written = (saved: StoredDay | undefined, slot: SlotId): Pick<SlotUndoState, "mutationId" | "title"> => {
  const o = saved?.itemOverrides?.[slot];
  return o ? { mutationId: o.mutationId, title: o.title ?? null } : {};
};
const stateOf = (date: string, slot: SlotId, now: SlotContext, applied?: FoodComponent[]): SlotUndoState => ({
  date, slot, baseMealId: now.baseMealId, planned: now.planned, previous: now.previous, ...(applied ? { applied } : {}),
});

function changedLines(action: SlotItemAction, lines: FoodComponent[]):
  { components: FoodComponent[]; edit: SlotItemEdit; judged: FoodComponent[] } {
  if (action.kind === "add_slot_item") {
    const bad = amountReason(action.item.name, action.item.grams);
    if (bad) throw new Refused(bad);
    const added = componentFor(action.item);
    if (!added) throw new Refused(incompleteReason(action.item.name));
    return { components: addComponent(lines, added), edit: { op: "add", component: added }, judged: [added] };
  }
  const match = matchIndex(lines, action.name);
  if (!("index" in match)) throw new Refused(match.reason === "ambiguous" ? `More than one line matches ${action.name}.` : `Could not find a matching line for ${action.name}.`);
  const { index } = match, current = lines[index];
  if (action.kind === "remove_slot_item") return { components: removeComponent(lines, index), edit: { op: "remove", index, component: current }, judged: [] };
  const bad = amountReason(current.name, action.grams);
  if (bad) throw new Refused(bad);
  const changed = resizedLine(current, action.grams);
  if (!changed) throw new Refused(`${current.name} is measured in ${current.unit}, not grams, so I left it as it is. Change its amount on the meal card.`);
  const same = action.verdict === "allowed" && action.name.trim().toLocaleLowerCase() === current.name.trim().toLocaleLowerCase();
  return { components: replaceComponent(lines, index, changed), edit: { op: "set", index, before: current, after: changed }, judged: same ? [changed] : [] };
}

export const applySlot = (action: SlotItemAction, ctx: Ctx = {}): Promise<ApplyResult> => orRefused((async () => {
  const account = ctx.account ?? accountHandle(), { date, slot } = action;
  let token!: SlotUndoState & { edit: SlotItemEdit };
  const saved = await writeSlot({
    account, date, slot, mode: "save", recheck: ctx.recheck, rules: ctx.rules, lines: true, evidence: evidenceFor(account, null),
    edit: (now) => {
      const { components, edit, judged } = changedLines(action, now.components);
      token = { ...stateOf(date, slot, now, components), edit };
      return { shows: components, judged, write: (opts) => saveMealEdit(date, slot, now.baseMealId, { planned: now.planned, components }, opts) };
    },
  });
  const write = written(saved, slot);
  noteLineWrite(account, token, { from: token.previous?.mutationId, to: write.mutationId });
  return { status: "applied", token: { kind: action.kind, ...token, ...write } };
})());

export async function applySetSlotMeal(action: SetSlotMealAction, ctx: Ctx = {}): Promise<ApplyResult> {
  const asked = [...new Set(action.dates ?? [action.from ?? action.date].filter((d): d is string => typeof d === "string"))];
  if (asked.length === 0 || asked.length > 31) return { status: "failed", reason: "A meal series must contain between 1 and 31 dates." };
  const dates = !isSeries(action) ? asked : asked.filter((date) => stillAhead(date, action.slot, ctx)), left = asked.length - dates.length;
  if (!dates.length) return { status: "failed", reason: `These days are over, or you had ${mealName(action.slot)} already, so nothing changed. Ask for it again with new dates.` };
  const lines = componentsFor(action.items);
  if (!lines.ok) return { status: "failed", reason: lines.reason };
  const title = action.title ? sanitizeMealTitle(action.title) : deriveMealTitle(action.items);
  if (!title) return { status: "failed", reason: "That meal needs a dish name." };
  const done = await writeMeals(dates.map((date) => ({ date, slot: action.slot, title, components: lines.components })), ctx);
  const notices = left ? [`${dates.length} of ${asked.length} days changed. The others are over, or you had ${mealName(action.slot)} already.`] : [];
  return { status: "applied", token: { kind: "set_slot_meal", dates: done }, ...(notices.length ? { notices } : {}) };
}
export async function applyPlanMeals(action: PlanMealsAction, ctx: Ctx = {}): Promise<ApplyResult> {
  const open = action.meals.filter((m) => stillAhead(m.date, m.slot, ctx)), meals: NewMeal[] = [], all = action.meals.length;
  if (!open.length) return { status: "failed", reason: "These days are over, or you had these meals already, so nothing changed. Ask for new ones." };
  for (const { date, slot, title, items } of open) {
    const lines = componentsFor(items);
    if (!lines.ok) return { status: "failed", reason: lines.reason };
    meals.push({ date, slot, title, components: lines.components });
  }
  const dates = await writeMeals(meals, ctx);
  return { status: "applied", token: { kind: "plan_meals", dates }, ...(open.length < all ? { notices: [`${open.length} of ${all} meals are planned. The others are over, or you had them already.`] } : {}) };
}

export type NewMeal = { date: string; slot: SlotId; title: string; components: FoodComponent[] };
/** All of them, or none: when one cannot be saved, those before it get their old meals back. `still` throws inside a meal's write when it may not be saved any more. */
export async function writeMeals(meals: readonly NewMeal[], ctx: Ctx, still?: (meal: NewMeal, day: StoredDay | undefined) => void): Promise<SlotUndoState[]> {
  const account = ctx.account ?? accountHandle(), done: SlotUndoState[] = [];
  try {
    for (const meal of meals) {
      const { date, slot, title, components } = meal;
      let token!: SlotUndoState;
      const saved = await writeSlot({
        account, date, slot, mode: "save", recheck: ctx.recheck, rules: ctx.rules, evidence: evidenceFor(account, null),
        edit: (now) => {
          token = stateOf(date, slot, now, components);
          return { shows: components, judged: components, write: (opts) => saveMealEdit(date, slot, now.baseMealId, { planned: now.planned, components, title },
            { ...opts, guard: (day, patch) => { opts.guard?.(day, patch); still?.(meal, day); } }) };
        },
      });
      done.push({ ...token, ...written(saved, slot) });
    }
  } catch (error) {
    if (error instanceof AccountChanged) throw error;
    const failures = await restoreDates(done, { account, rules: ctx.rules }, holdsWrite);
    if (failures.length === 0) throw error;
    const said = error instanceof Error ? error : new Error("That did not save.");
    said.message = `${said.message.replace(", so nothing was saved", "")} These dates were not put back: ${datesOf(failures)}.`;
    Object.defineProperty(said, "cause", { value: causeOf(failures), configurable: true });
    throw markPartlySaved(said);
  }
  return done;
}

export const applyMove = (action: Extract<CoachAction, { kind: "move_slot" }>, ctx: Ctx = {}): Promise<ApplyResult> => orRefused((async () => {
  const account = ctx.account ?? accountHandle(), { date, slot } = action;
  let token!: SlotUndoState;
  await writeSlot({
    account, date, slot, mode: "save", evidence: evidenceFor(account, null),
    edit: (now) => {
      token = stateOf(date, slot, now);
      return { shows: "same", write: (opts) => saveMealEdit(date, slot, now.baseMealId, { planned: now.planned, time: action.time }, opts) };
    },
  });
  return { status: "applied", token: { kind: "move_slot", ...token, time: action.time } };
})());

export async function undoMove(token: Extract<UndoToken, { kind: "move_slot" }>, ctx: UndoWriteContext = {}): Promise<void> {
  await undoWrite(token, ctx, (now) => {
    if (token.time !== undefined && now.previous?.time !== token.time) throw new Refused(`${mealName(token.slot)} has another time since, so Undo left it alone.`);
    return { shows: "same", write: (opts) => saveMealEdit(token.date, token.slot,
      now.previous ? now.previous.baseMealId : token.previous?.baseMealId ?? token.baseMealId,
      { planned: token.planned, time: token.previous?.time ?? null }, opts) };
  });
}

export async function undoSlot(
  token: Extract<UndoToken, { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item" | "set_slot_meal" | "plan_meals" }>,
  ctx: UndoWriteContext = {},
): Promise<UndoOutcome> {
  if (token.kind !== "set_slot_meal" && token.kind !== "plan_meals") {
    const account = ctx.account ?? accountHandle();
    let from: string | undefined;
    const saved = await undoWrite(token, { ...ctx, account }, (now) => {
      if (asBefore(token, now)) throw new AsBefore();
      from = now.previous?.mutationId; return undoneLine(token, now, account);
    }).catch((error: unknown) => { if (error instanceof AsBefore) return null; throw error; });
    if (!saved) return { already: true };
    noteLineWrite(account, token, { from, to: written(saved, token.slot).mutationId, undone: token.mutationId });
    return;
  }
  if (!("dates" in token)) { await undoWrite(token, ctx, (now) => undoneMeal(token, now, unchanged)); return; }
  // An Undo can come late too. What they had, and what is over, keeps the meal that it was.
  const all = token.dates.length, open = openDates(token.dates, ctx);
  if (!open.length) throw new Refused("These days are over, or you had these meals already, so Undo left them alone.");
  const failures = await restoreDates(open, ctx, unchanged);
  if (failures.length === 0) return open.length < all ? { note: `${open.length} of ${all} meals are what they were before. The others are over, or you had them already.` } : undefined;
  if (token.dates.length === 1) throw failures[0].error;
  throw new Error(`Could not restore dates: ${datesOf(failures)}.`, { cause: causeOf(failures) });
}

const undoWrite = (
  token: Pick<SlotUndoState, "date" | "slot">, ctx: UndoWriteContext, edit: (now: SlotContext) => PlanEdit,
  evidence?: ReturnType<typeof evidenceFor>,
): Promise<StoredDay> => {
  const account = ctx.account ?? accountHandle();
  return writeSlot({ account, date: token.date, slot: token.slot, mode: "undo", evidence: evidence ?? evidenceFor(account, ctx.rules ?? null), edit });
};
const holdsWrite = (token: SlotUndoState, now: SlotContext) => token.mutationId !== undefined
  ? now.previous?.mutationId === token.mutationId : token.applied !== undefined && sameComponents(now.components, token.applied);
const unchanged = (token: SlotUndoState, now: SlotContext) => token.applied === undefined
  || (token.mutationId !== undefined && now.previous?.mutationId === token.mutationId)
  || (sameComponents(now.components, token.applied) && (token.title === undefined || token.title === (now.previous?.title ?? null)));

class AsBefore extends Refused {}
/** The meal has the foods that it had before the change, so there is nothing to take back. A second Undo would take a food that was there first. */
const asBefore = (token: SlotUndoState, now: SlotContext) => !unchanged(token, now)
  && sameComponents(now.components, token.previous && !token.previous.followPlan ? token.previous.components : token.planned);

function mealIsAnother(token: SlotUndoState, line: FoodComponent, now: SlotContext, h: AccountHandle): boolean {
  const left = token.applied ?? [];
  const count = (lines: FoodComponent[]) => lines.filter((row) => row.name === line.name).length;
  return !now.previous || now.previous.followPlan === true || count(now.components) > count(left)
    || (!now.components.some((row) => left.some(({ name }) => name === row.name))
      && !onlyLinesSince(h, token, token.mutationId, now.previous.mutationId));
}

function undoneLine(
  token: Extract<UndoToken, { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item" }>, now: SlotContext, h: AccountHandle,
): PlanEdit {
  const blank = token.applied?.length === 0 && token.mutationId !== undefined
    && now.previous?.mutationId !== token.mutationId && !onlyLinesSince(h, token, token.mutationId, now.previous?.mutationId);
  if (!token.edit || (unchanged(token, now) && !blank)) return snapshot(token, false);
  const components = token.edit.op === "remove" && mealIsAnother(token, token.edit.component, now, h) ? null
    : invertEdit(now.components, token.edit);
  if (!components) {
    const name = token.edit.op === "set" ? token.edit.after.name : token.edit.component.name;
    throw new Refused(token.edit.op === "remove" ? `${mealName(token.slot)} has changed since ${name} was removed, so Undo left it alone.` : `${name} has changed since, so Undo left ${mealName(token.slot)} alone.`);
  }
  const followPlan = sameComponents(components, now.planned) && (token.previous === null || token.previous.followPlan === true) && now.previous?.title === undefined;
  return { shows: followPlan ? "plan" : components, write: (opts) => saveMealEdit(token.date, token.slot, now.baseMealId, { planned: now.planned, components: followPlan ? null : components }, opts) };
}

function invertEdit(components: FoodComponent[], edit: SlotItemEdit): FoodComponent[] | null {
  if (edit.op === "remove") { const at = Math.min(edit.index, components.length); return [...components.slice(0, at), edit.component, ...components.slice(at)]; }
  const target = edit.op === "add" ? edit.component : edit.after, preferred = edit.op === "set" ? edit.index : -1;
  const index = preferred >= 0 && preferred < components.length && sameComponent(components[preferred], target)
    ? preferred : components.findLastIndex((c) => sameComponent(c, target));
  return index < 0 ? null : edit.op === "add" ? removeComponent(components, index) : replaceComponent(components, index, edit.before);
}

const undoneMeal = (token: SlotUndoState, now: SlotContext, holds: typeof unchanged): PlanEdit => {
  if (!holds(token, now)) throw new Refused(`${mealName(token.slot)} has changed since, so Undo left it alone.`);
  return snapshot(token, true);
};
const snapshot = (token: SlotUndoState, restoreTitle: boolean): PlanEdit => {
  const components = token.previous === null || token.previous.followPlan ? null : token.previous.components;
  return { shows: components ?? "plan", recipe: token.previous, write: (opts) => saveMealEdit(token.date, token.slot,
    token.previous?.baseMealId ?? token.baseMealId, { planned: token.planned, components, ...(restoreTitle ? { title: token.previous?.title ?? null } : {}) }, opts) };
};
const causeOf = (failures: Failure[]): unknown => failures.length === 1 ? failures[0].error : new AggregateError(failures.map((f) => f.error), "Several restores failed.");

async function restoreDates(tokens: SlotUndoState[], ctx: UndoWriteContext, holds: typeof unchanged): Promise<Failure[]> {
  const account = ctx.account ?? accountHandle(), evidence = evidenceFor(account, ctx.rules ?? null), failures: Failure[] = [];
  for (const token of [...tokens].reverse()) {
    assertCurrent(account); // stops loop on account switch instead of reporting as a per-date failure
    try { await undoWrite(token, { account }, (now) => undoneMeal(token, now, holds), evidence); }
    catch (error) { failures.push({ date: token.date, error }); }
  }
  return failures;
}
