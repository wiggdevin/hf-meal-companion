"use client";

/** The plan-slot half of a coach action: edit a slot, move a slot, and undo either. T6 §6. */

import type { CoachAction } from "@/lib/coach/actions";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { addComponent, removeComponent, replaceComponent }
  from "@/lib/plan/slot-override";
import { saveMealEdit } from "@/lib/plan-day-client";
import {
  amountReason, componentFor, componentsFor, incompleteReason, matchIndex, mealName, sameComponent, sameComponents,
  markPartlySaved, type ApplyContext, type ApplyResult, type SlotContext, type SlotItemEdit, type SlotUndoState, type UndoToken,
  type UndoWriteContext,
} from "@/lib/coach/apply-shared";
import { noteLineWrite, onlyLinesSince } from "@/lib/coach/line-chain";
import { evidenceFor, orRefused, Refused, writeSlot, type PlanEdit } from "@/lib/coach/plan-write";
import type { FoodComponent, SlotId, StoredDay } from "@/lib/types";
import { AccountChanged, accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";

type SlotItemAction = Extract<CoachAction,
  { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item" }>;
type SetSlotMealAction = Extract<CoachAction, { kind: "set_slot_meal" }>;

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The matched line at the asked grams (audit 2026-10-10 A158). It scales the line's OWN numbers and
 * keeps its food, name, role and food key: the action's catalog row is a fresh search for the
 * model's short word ("rice" found a dry row at 365 kcal/100 g for a cooked-rice line). A line
 * with no gram basis (cups, whole) has no own number to scale by grams, so it is refused rather
 * than given another food's nutrition (Sol review).
 */
function resizedLine(current: FoodComponent, grams: number): FoodComponent | null {
  if (current.unit !== "g" || !(current.qty > 0)) return null;
  const scale = grams / current.qty;
  const { macros } = current;
  return { ...current, qty: grams, macros: { kcal: Math.round(macros.kcal * scale),
    protein: round1(macros.protein * scale), carbs: round1(macros.carbs * scale),
    fat: round1(macros.fat * scale) } };
}

/** What an apply needs from the dispatcher; a direct call runs for the account bound now. */
type Ctx = Pick<ApplyContext, "account" | "recheck" | "rules">;

/** The id and dish name the write gave the slot, for Undo and for a rollback. */
const written = (saved: StoredDay | undefined, slot: SlotId): Pick<SlotUndoState, "mutationId" | "title"> => {
  const override = saved?.itemOverrides?.[slot];
  return override ? { mutationId: override.mutationId, title: override.title ?? null } : {};
};

/** The meal's lines with this one change, from what is on it now. `judged`: the turn's own verdict covers the line. */
function changedLines(action: SlotItemAction, lines: FoodComponent[]):
  { components: FoodComponent[]; edit: SlotItemEdit; judged: FoodComponent[] } {
  if (action.kind === "add_slot_item") {
    const badAmount = amountReason(action.item.name, action.item.grams);
    if (badAmount) throw new Refused(badAmount);
    const added = componentFor(action.item);
    if (!added) throw new Refused(incompleteReason(action.item.name));
    return { components: addComponent(lines, added), edit: { op: "add", component: added }, judged: [added] };
  }
  const match = matchIndex(lines, action.name);
  if (!("index" in match)) {
    throw new Refused(match.reason === "ambiguous" ? `More than one line matches ${action.name}.`
      : `Could not find a matching line for ${action.name}.`);
  }
  const { index } = match;
  const current = lines[index];
  if (action.kind === "remove_slot_item") {
    return { components: removeComponent(lines, index), edit: { op: "remove", index, component: current }, judged: [] };
  }
  const badAmount = amountReason(current.name, action.grams);
  if (badAmount) throw new Refused(badAmount);
  const changed = resizedLine(current, action.grams);
  if (!changed) {
    throw new Refused(`${current.name} is measured in ${current.unit}, not`
      + " grams, so I left it as it is. Change its amount on the meal card.");
  }
  // The turn judged the food the action names. That is this line only when the names are the same:
  // "rice" can find another rice than the one on the meal.
  const same = action.verdict === "allowed"
    && action.name.trim().toLocaleLowerCase() === current.name.trim().toLocaleLowerCase();
  return { components: replaceComponent(lines, index, changed),
    edit: { op: "set", index, before: current, after: changed }, judged: same ? [changed] : [] };
}

export function applySlot(action: SlotItemAction, ctx: Ctx = {}): Promise<ApplyResult> {
  return orRefused((async () => {
    const account = ctx.account ?? accountHandle();
    const { date, slot } = action;
    let token!: Omit<SlotUndoState, "mutationId" | "title"> & { edit: SlotItemEdit };
    const saved = await writeSlot({ account, date, slot, mode: "save", recheck: ctx.recheck, rules: ctx.rules, lines: true,
      evidence: evidenceFor(account, null), edit: (now) => {
        const { components, edit, judged } = changedLines(action, now.components);
        token = { date, slot, baseMealId: now.baseMealId, planned: now.planned, previous: now.previous,
          applied: components, edit };
        return { shows: components, judged, write: (opts) => saveMealEdit(date, slot, now.baseMealId,
          { planned: now.planned, components }, opts) };
      } });
    const write = written(saved, slot);
    noteLineWrite(account, token, { from: token.previous?.mutationId, to: write.mutationId });
    return { status: "applied", token: { kind: action.kind, ...token, ...write } };
  })());
}

/**
 * "Change my 4th meal to beef jerky and a Chobani yogurt" — the WHOLE slot becomes the named
 * items. The same `saveMealEdit` override path a hand edit uses, so Undo is the previous override.
 */
export async function applySetSlotMeal(
  action: SetSlotMealAction, ctx: Ctx = {},
): Promise<ApplyResult> {
  const dates = [...new Set(action.dates ?? [action.from ?? action.date].filter(
    (date): date is string => typeof date === "string"))];
  if (dates.length === 0 || dates.length > 31) {
    return { status: "failed", reason: "A meal series must contain between 1 and 31 dates." };
  }
  const lines = componentsFor(action.items);
  if (!lines.ok) return { status: "failed", reason: lines.reason };
  const components = lines.components;
  const title = action.title ? sanitizeMealTitle(action.title) : deriveMealTitle(action.items);
  if (!title) return { status: "failed", reason: "That meal needs a dish name." };
  // PR #248 review r4 #1: one date per await; each write only while the starting account is bound.
  const account = ctx.account ?? accountHandle();
  const { slot } = action;
  const done: SlotUndoState[] = [];
  try {
    for (const date of dates) {
      let token!: SlotUndoState;
      const saved = await writeSlot({ account, date, slot, mode: "save", recheck: ctx.recheck, rules: ctx.rules,
        evidence: evidenceFor(account, null), edit: (now) => {
          token = { date, slot, baseMealId: now.baseMealId, planned: now.planned, previous: now.previous,
            applied: components };
          return { shows: components, judged: components, write: (opts) => saveMealEdit(date, slot, now.baseMealId,
            { planned: now.planned, components, title }, opts) };
        } });
      done.push({ ...token, ...written(saved, slot) });
    }
  } catch (error) {
    if (error instanceof AccountChanged) throw error; // no rollback under another account
    // A date goes back only while it still holds this very write and its earlier foods still pass.
    const failures = await restoreDates(done, { account, rules: ctx.rules }, holdsWrite);
    if (failures.length === 0) throw error;
    const said = error instanceof Error ? error : new Error("That did not save.");
    said.message = `${said.message.replace(", so nothing was saved", "")} These dates were not put back: ${failures.map(({ date }) => date).join(", ")}.`;
    Object.defineProperty(said, "cause", { value: causeOf(failures), configurable: true });
    throw markPartlySaved(said);
  }
  return { status: "applied", token: { kind: "set_slot_meal", dates: done } };
}

export function applyMove(action: Extract<CoachAction, { kind: "move_slot" }>, ctx: Ctx = {})
  : Promise<ApplyResult> {
  return orRefused((async () => {
    const account = ctx.account ?? accountHandle();
    const { date, slot } = action;
    let token!: SlotUndoState;
    await writeSlot({ account, date, slot, mode: "save", evidence: evidenceFor(account, null), edit: (now) => {
      token = { date, slot, baseMealId: now.baseMealId, planned: now.planned, previous: now.previous };
      return { shows: "same", write: (opts) => saveMealEdit(date, slot, now.baseMealId,
        { planned: now.planned, time: action.time }, opts) };
    } });
    return { status: "applied", token: { kind: "move_slot", ...token, time: action.time } };
  })());
}

export async function undoMove(
  token: Extract<UndoToken, { kind: "move_slot" }>, ctx: UndoWriteContext = {},
): Promise<void> {
  await undoWrite(token, ctx, (now) => {
    // JG-024: only the time this action wrote goes back; a later time and a later meal are theirs.
    if (token.time !== undefined && now.previous?.time !== token.time) {
      throw new Refused(`${mealName(token.slot)} has another time since, so Undo left it alone.`);
    }
    return { shows: "same", write: (opts) => saveMealEdit(token.date, token.slot,
      now.previous ? now.previous.baseMealId : token.previous?.baseMealId ?? token.baseMealId,
      { planned: token.planned, time: token.previous?.time ?? null }, opts) };
  });
}

export async function undoSlot(
  token: Extract<UndoToken, { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item"
    | "set_slot_meal" }>, ctx: UndoWriteContext = {},
): Promise<void> {
  if (token.kind !== "set_slot_meal") {
    const account = ctx.account ?? accountHandle();
    let from: string | undefined;
    const saved = await undoWrite(token, { ...ctx, account }, (now) => {
      from = now.previous?.mutationId;
      return undoneLine(token, now, account);
    });
    noteLineWrite(account, token, { from, to: written(saved, token.slot).mutationId, undone: token.mutationId });
    return;
  }
  if (!("dates" in token)) {
    await undoWrite(token, ctx, (now) => undoneMeal(token, now, unchanged));
    return;
  }
  const failures = await restoreDates(token.dates, ctx, unchanged);
  if (failures.length === 0) return;
  if (token.dates.length === 1) throw failures[0].error; // its own sentence says why
  throw new Error(`Could not restore dates: ${failures.map(({ date }) => date).join(", ")}.`,
    { cause: causeOf(failures) });
}

/** One Undo write of one slot, worked out from what the slot holds when its turn comes. */
function undoWrite(
  token: Pick<SlotUndoState, "date" | "slot">, ctx: UndoWriteContext, edit: (now: SlotContext) => PlanEdit,
  evidence?: ReturnType<typeof evidenceFor>,
): Promise<StoredDay> {
  const account = ctx.account ?? accountHandle();
  return writeSlot({ account, date: token.date, slot: token.slot, mode: "undo",
    evidence: evidence ?? evidenceFor(account, ctx.rules ?? null), edit });
}

/** The slot holds the very write the token describes. */
const holdsWrite = (token: SlotUndoState, now: SlotContext): boolean => token.mutationId !== undefined
  ? now.previous?.mutationId === token.mutationId
  : token.applied !== undefined && sameComponents(now.components, token.applied);

/**
 * The meal is as the action left it: its write, or the same lines under the same name (a later
 * change that was itself undone). A token minted before `applied` existed cannot say, and restores
 * as it always did; one minted before `title` existed speaks for the lines only.
 */
const unchanged = (token: SlotUndoState, now: SlotContext): boolean => token.applied === undefined
  || (token.mutationId !== undefined && now.previous?.mutationId === token.mutationId)
  || (sameComponents(now.components, token.applied)
    && (token.title === undefined || token.title === (now.previous?.title ?? null)));

/**
 * A removed line goes back only into the meal it left (JG-024): the slot still has its own lines,
 * nobody has put the removed line back already, and one of those the removal left is among them or
 * only Dash's line edits changed the meal since (two removals can empty it).
 */
function mealIsAnother(token: SlotUndoState, line: FoodComponent, now: SlotContext, h: AccountHandle): boolean {
  const left = token.applied ?? [];
  const count = (lines: FoodComponent[]) => lines.filter((row) => row.name === line.name).length;
  return !now.previous || now.previous.followPlan === true || count(now.components) > count(left)
    || (!now.components.some((row) => left.some(({ name }) => name === row.name))
      && !onlyLinesSince(h, token, token.mutationId, now.previous.mutationId));
}

/**
 * Each card has its own Undo, in any order, so an undo inverts only its own line against the slot
 * as it is NOW. While the slot is as the action left it, the snapshot is restored (that keeps
 * "follow the plan").
 */
function undoneLine(
  token: Extract<UndoToken, { kind: "add_slot_item" | "remove_slot_item" | "set_slot_item" }>, now: SlotContext,
  h: AccountHandle,
): PlanEdit {
  // Two emptied meals look the same, so there the lines alone do not say it is this one.
  const blank = token.applied?.length === 0 && token.mutationId !== undefined
    && now.previous?.mutationId !== token.mutationId && !onlyLinesSince(h, token, token.mutationId, now.previous?.mutationId);
  if (!token.edit || (unchanged(token, now) && !blank)) return snapshot(token, false);
  const components = token.edit.op === "remove" && mealIsAnother(token, token.edit.component, now, h) ? null
    : invertEdit(now.components, token.edit);
  if (!components) {
    const name = token.edit.op === "set" ? token.edit.after.name : token.edit.component.name;
    throw new Refused(token.edit.op === "remove"
      ? `${mealName(token.slot)} has changed since ${name} was removed, so Undo left it alone.`
      : `${name} has changed since, so Undo left ${mealName(token.slot)} alone.`);
  }
  const followPlan = sameComponents(components, now.planned)
    && (token.previous === null || token.previous.followPlan === true)
    && now.previous?.title === undefined;
  return { shows: followPlan ? "plan" : components, write: (opts) => saveMealEdit(token.date, token.slot,
    now.baseMealId, { planned: now.planned, components: followPlan ? null : components }, opts) };
}

/** The current lines with one edit reversed, or null when the line it touched has changed. */
function invertEdit(components: FoodComponent[], edit: SlotItemEdit): FoodComponent[] | null {
  if (edit.op === "remove") {
    const at = Math.min(edit.index, components.length);
    return [...components.slice(0, at), edit.component, ...components.slice(at)];
  }
  const target = edit.op === "add" ? edit.component : edit.after;
  const preferred = edit.op === "set" ? edit.index : -1;
  const index = preferred >= 0 && preferred < components.length
    && sameComponent(components[preferred], target)
    ? preferred : components.findLastIndex((component) => sameComponent(component, target));
  if (index < 0) return null;
  return edit.op === "add" ? removeComponent(components, index)
    : replaceComponent(components, index, edit.before);
}

/** A whole-meal swap goes back only while `holds`: a later meal, line or name must survive. */
function undoneMeal(token: SlotUndoState, now: SlotContext, holds: typeof unchanged): PlanEdit {
  if (!holds(token, now)) throw new Refused(`${mealName(token.slot)} has changed since, so Undo left it alone.`);
  return snapshot(token, true);
}

/** What the slot held before the action, its own time left as it is now. */
function snapshot(token: SlotUndoState, restoreTitle: boolean): PlanEdit {
  const components = token.previous === null || token.previous.followPlan
    ? null : token.previous.components;
  return { shows: components ?? "plan", recipe: token.previous, write: (opts) => saveMealEdit(token.date,
    token.slot, token.previous?.baseMealId ?? token.baseMealId,
    { planned: token.planned, components,
      ...(restoreTitle ? { title: token.previous?.title ?? null } : {}) }, opts) };
}

type Failure = { date: string; error: unknown };

const causeOf = (failures: Failure[]): unknown => failures.length === 1 ? failures[0].error
  : new AggregateError(failures.map((failure) => failure.error), "Several restores failed.");

/** Puts each date back that may go back, newest first; the others are left alone and returned. */
async function restoreDates(
  tokens: SlotUndoState[], ctx: UndoWriteContext, holds: typeof unchanged,
): Promise<Failure[]> {
  const account = ctx.account ?? accountHandle();
  const evidence = evidenceFor(account, ctx.rules ?? null);
  const failures: Failure[] = [];
  for (const token of [...tokens].reverse()) {
    assertCurrent(account); // outside the try: an account change stops the loop, it is not a failure
    try { await undoWrite(token, { account }, (now) => undoneMeal(token, now, holds), evidence); }
    catch (error) { failures.push({ date: token.date, error }); }
  }
  return failures;
}
