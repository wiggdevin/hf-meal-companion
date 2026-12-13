"use client";

/**
 * What every coach-action apply needs: the undo token union, the result shape, the macro helpers
 * and the tz-aware clock. Split out of lib/coach/apply-client.ts by T6 §6 so the per-kind apply
 * modules (apply-log, apply-slot, apply-prefs) share one definition instead of three.
 */

import type { ActionUndoToken, GroundedActionItem } from "@/lib/coach/actions";
import { MAX_ITEM_GRAMS } from "@/lib/coach/actions/fields";
import type { AccountHandle } from "@/lib/device/account";
import { completeComponentFromCatalog } from "@/lib/plan/catalog-component";
import { componentsForSlot } from "@/lib/plan/slot-override";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { sameComponent } from "@/lib/coach/line-diff";
import { resolveDay } from "@/lib/resolve";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { loadStore } from "@/lib/store";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import type { FoodComponent, SlotId, SlotOverride, Store } from "@/lib/types";

export type SlotActionKind = "add_slot_item" | "remove_slot_item" | "set_slot_item";
export { sameComponent };
export type { PrefBefore } from "@/lib/coach/actions/food-lists";
export type { SlotItemEdit, SlotUndoState } from "@/lib/coach/actions/slot-items";

/** Every kind's undo token, each declared in its spec (lib/coach/actions/<kind>.ts). */
export type UndoToken = ActionUndoToken;

/**
 * `nutritionUnchecked`: the log commit landed but its partial check could not run (the server's
 * `nutrition_unchecked`), so the card says "Saved. Nutrition not fully checked." once. Said for
 * this apply only; the remembered result drops it (lib/coach/apply-client.ts `remember`).
 */
export type ApplyResult =
  | { status: "applied"; token: UndoToken; notices?: string[]; nutritionUnchecked?: true }
  /** `askConfirm`: nothing was written; the action needs the user's Confirm (F-119). */
  | { status: "failed"; reason: string; askConfirm?: true };

/**
 * JG-004: the card's write is there already and this phone no longer has its Undo. None is made
 * from what is stored now: it would take back what the person changed since.
 */
export type AlreadyDone = { status: "applied"; token?: undefined; notices: string[]; nutritionUnchecked?: undefined };
/** JG-012: said when a card's write was there before this tap, with no claim about what is there now. */
export const USED_BEFORE = "This card was used before, and it was saved then. Nothing was changed now.";
export const alreadyDone = (notices: readonly string[] = []): AlreadyDone =>
  ({ status: "applied", notices: [...notices, USED_BEFORE] });
/** An applied result that is no new success: nothing was written by this tap. */
export const usedBefore = (result: ApplyResult | AlreadyDone): boolean =>
  result.status === "applied" && !!result.notices?.includes(USED_BEFORE);

/**
 * What an Undo can report besides "done" (t23 #8). `nutritionUnchecked`: only an Undo that commits
 * a log entry again (delete_entry puts the entry back) can say this, with the same meaning as on
 * ApplyResult. `already`: this tap found the action already undone — by an earlier tap (this phone
 * or another device) or discovered so when the server record was read — rather than undoing it
 * fresh just now; the card says "This was already undone." instead of "Undone."
 */
export type UndoOutcome = void | { nutritionUnchecked?: true; already?: true };

export type ApplyContext = {
  tz: string; now?: Date; fetchImpl?: typeof fetch;
  /** The action came from the deterministic no-Gemini path, for outcome telemetry only. */
  fastPath?: boolean;
  onSettled?: (result: ApplyResult | AlreadyDone) => void;
  /** The coach thread the action came from; narrows the server's undo record lookup. */
  threadId?: string | null;
  /**
   * For a composed meal card's button: the saved message holding the card and the card's index in
   * its `composed` list, so the server can record an action whose id was minted at the tap.
   */
  source?: { messageId: string; cardIndex: number };
  /** Set by the dispatcher (JG-003): the account every write of this apply is for. */
  account?: AccountHandle;
  /** Set by the dispatcher (JG-002): the whole food check again, inside the write's own turn. */
  recheck?: () => Promise<void>;
  /** The stamp of the answer the action came from (see ApplyActionContext). */
  rules?: RulesStamp | null;
  /** The user tapped Confirm; required for a gated kind (lib/coach/actions/confirm.ts). */
  confirmed?: boolean;
};

/** What the dispatcher gives an Undo of this phone's token. */
export type UndoWriteContext = {
  account?: AccountHandle;
  /** The stamp the action was applied under; null when this phone no longer knows it. */
  rules?: RulesStamp | null;
};

/**
 * What the dispatcher needs on top (JG-003). `owner` is the user id of the account the action was
 * proposed to, captured when it was received — never read again at the tap. Null: not known, and
 * such an action is refused.
 *
 * `rules` is the stamp the server put on the answer the action came from (JG-002,
 * lib/foods/world/rules-stamp.ts). Null: the answer has none, and a plan or recipe write is refused.
 */
export type ApplyActionContext = ApplyContext & { owner: string | null; rules: RulesStamp | null };

export const round1 = (value: number) => Math.round(value * 10) / 10;

/** Errors of an apply that left some of its writes in place: a second run would write over them (JG-021). */
const partlySaved = new WeakSet<object>();
export const markPartlySaved = (error: Error): Error => { partlySaved.add(error); return error; };
export const isPartlySaved = (error: unknown): boolean => error instanceof Error && partlySaved.has(error);

export type SlotContext = {
  baseMealId: string | null;
  components: FoodComponent[];
  planned: FoodComponent[];
  previous: SlotOverride | null;
};

function cloneOverride(override: SlotOverride | undefined): SlotOverride | null {
  if (!override) return null;
  return { ...override, components: override.components.map((component) => ({
    ...component, macros: { ...component.macros },
  })) };
}

/** The day with the slot back on the plan. Its own time stays, for the plan sizes the meals by the clock. */
function plannedStore(store: Store, date: string, slot: SlotId): Store {
  const day = store.days[date] ?? { date };
  const itemOverrides = { ...(day.itemOverrides ?? {}) };
  const time = itemOverrides[slot]?.time;
  delete itemOverrides[slot];
  if (time) itemOverrides[slot] = { baseMealId: null, components: [], followPlan: true, time };
  return { ...store, days: { ...store.days, [date]: { ...day, itemOverrides } } };
}

/** What Today reads from the server to show a day: the verified foods and the accepted recipes. */
export type DayFacts = { eligible: ReadonlySet<string>; recipes: readonly AcceptedRecipeSelection[] };

/**
 * One slot of the day as Today resolves it (JG-022). Without `today` a meal the plan makes has no
 * lines here. The slot's own accepted recipe is left out: a write that meets one is refused before.
 */
export function slotContext(date: string, slot: SlotId, today?: DayFacts): SlotContext | null {
  const store = loadStore();
  const rows = (today?.recipes ?? []).filter((row) => row.slotId !== slot);
  const slotOf = (from: Store) => resolveDay(...todayResolveInputs(from, date, { eligibleFoodIds: today?.eligible,
    accepted: { date, rows }, recipeAccessEnabled: true, ruleReviewReady: store.settings.ruleReviewReady === true }).args)
    .slots.find((row) => row.slot === slot);
  const currentSlot = slotOf(store);
  const plannedSlot = slotOf(plannedStore(store, date, slot));
  if (!currentSlot || !plannedSlot) return null;
  const previous = cloneOverride(store.days[date]?.itemOverrides?.[slot]);
  const planned = (!previous || previous.followPlan ? currentSlot : plannedSlot).components;
  return { baseMealId: currentSlot.meal?.id ?? null, components: componentsForSlot(planned, previous ?? undefined),
    planned, previous };
}

export function per100g(item: Pick<GroundedActionItem, "kcalPer100g" | "proteinPer100g" |
  "carbsPer100g" | "fatPer100g">): Record<string, number | null> {
  return {
    energy_kcal: item.kcalPer100g,
    protein: item.proteinPer100g,
    carbohydrate: item.carbsPer100g,
    fat_total: item.fatPer100g,
  };
}

/** The plan line for a grounded item, or null when its catalog row leaves a card number unknown. */
export function componentFor(item: GroundedActionItem): FoodComponent | null {
  return completeComponentFromCatalog(item.name, per100g(item), item.grams);
}

/**
 * Why an amount cannot be written, or null when it can: finite, above zero and at most
 * MAX_ITEM_GRAMS (the action schema's own bound). Every coach write checks it before it builds a
 * line, so a negative, NaN or infinite amount never becomes a 100 g line, a zero line or a
 * negative gram payload.
 */
export function amountReason(name: string, grams: unknown): string | null {
  return typeof grams === "number" && Number.isFinite(grams) && grams > 0 && grams <= MAX_ITEM_GRAMS ? null
    : `${name} needs an amount above 0 g and up to ${MAX_ITEM_GRAMS} g, so nothing was saved.`;
}

/** Every item's line, or the first item whose amount is invalid or nutrition incomplete (audit #20). */
export function componentsFor(items: readonly GroundedActionItem[]):
  { ok: true; components: FoodComponent[] } | { ok: false; reason: string } {
  const components: FoodComponent[] = [];
  for (const item of items) {
    const badAmount = amountReason(item.name, item.grams);
    if (badAmount) return { ok: false, reason: badAmount };
    const component = componentFor(item);
    if (!component) return { ok: false, reason: incompleteReason(item.name) };
    components.push(component);
  }
  return { ok: true, components };
}

export function incompleteReason(name: string): string {
  return `${name} has incomplete nutrition in the food database, so nothing was saved. Try another match.`;
}

export function revisionRef(revisionId: number | null): { revision_id: number | null } {
  return { revision_id: revisionId };
}

// The zone clock lives in a plain module: server code (lib/server/coach-attachments.ts, through
// lib/capture/draft-eaten-at.ts) must not import it from this "use client" file, where a server
// bundle gets a client-reference stub instead of the function.
export { dateInZone, instantAt } from "@/lib/zoned-time";

export function mealName(slot: SlotId | "snack"): string {
  if (slot.startsWith("meal-")) return slot.replace("meal-", "Meal ");
  if (slot === "hot-chocolate") return "Hot chocolate";
  if (slot === "post-refuel") return "Post-training refuel";
  if (slot === "pouches-pre") return "Pre-training carbs";
  if (slot === "snack") return "Snack";
  return "Coffee";
}

export function sum(items: FoodComponent[]): FoodComponent["macros"] {
  return items.reduce((total, item) => ({
    kcal: total.kcal + item.macros.kcal,
    protein: round1(total.protein + item.macros.protein),
    carbs: round1(total.carbs + item.macros.carbs),
    fat: round1(total.fat + item.macros.fat),
  }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
}

export function sameComponents(a: FoodComponent[], b: FoodComponent[]): boolean {
  return a.length === b.length && a.every((component, i) => sameComponent(component, b[i]));
}

export function matchIndex(components: FoodComponent[], name: string):
  { index: number } | { reason: "missing" | "ambiguous" } {
  const needle = name.trim().toLocaleLowerCase();
  const exact = components.flatMap((component, index) => (
    component.name.trim().toLocaleLowerCase() === needle ? [index] : []));
  if (exact.length === 1) return { index: exact[0] };
  if (exact.length > 1) return { reason: "ambiguous" };
  const partial = components.flatMap((component, index) => (
    component.name.toLocaleLowerCase().includes(needle) ? [index] : []));
  if (partial.length === 1) return { index: partial[0] };
  return { reason: partial.length === 0 ? "missing" : "ambiguous" };
}
