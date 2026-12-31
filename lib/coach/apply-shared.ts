"use client";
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

export { sameComponent };
export { dateInZone, instantAt } from "@/lib/zoned-time";
export type { PrefBefore } from "@/lib/coach/actions/food-lists";
export type { SlotItemEdit, SlotUndoState } from "@/lib/coach/actions/slot-items";
export type UndoToken = ActionUndoToken;
export type ApplyResult = { status: "applied"; token: UndoToken; notices?: string[]; nutritionUnchecked?: true } | { status: "failed"; reason: string; askConfirm?: true };
export type AlreadyDone = { status: "applied"; token?: undefined; notices: string[]; nutritionUnchecked?: undefined };
/** `note`: what Undo left as it is, when it took back the rest. */
export type UndoOutcome = void | { nutritionUnchecked?: true; already?: true; note?: string };
export type ApplyContext = {
  /** The logs that the same answer deleted before this action. */
  deleted?: readonly Extract<UndoToken, { kind: "delete_entry" }>[];
  tz: string; now?: Date; fetchImpl?: typeof fetch; fastPath?: boolean; onSettled?: (result: ApplyResult | AlreadyDone) => void;
  threadId?: string | null; source?: { messageId: string; cardIndex: number }; account?: AccountHandle;
  recheck?: () => Promise<void>; rules?: RulesStamp | null; confirmed?: boolean; /** What the card said is on Avoid when they confirmed. */ named?: readonly string[];
  /** The answer that the action came in, and if this phone tried the action before. */
  messageId?: string | null; again?: boolean;
};
/** `rules`: those that the change was made under. `null`: another phone made it and its record does not say. */
/** `elsewhere`: another phone made the change. `actionId`: the card that is taken back. */
export type UndoWriteContext = { account?: AccountHandle; rules?: RulesStamp | null; now?: Date; elsewhere?: true; actionId?: string };
export type ApplyActionContext = ApplyContext & { owner: string | null; rules: RulesStamp | null };
export type SlotContext = { baseMealId: string | null; components: FoodComponent[]; planned: FoodComponent[]; previous: SlotOverride | null };
export type DayFacts = { eligible: ReadonlySet<string>; recipes: readonly AcceptedRecipeSelection[] };

export const USED_BEFORE = "This card was used before, and it was saved then. Nothing was changed now.";
export const alreadyDone = (notices: readonly string[] = []): AlreadyDone => ({ status: "applied", notices: [...notices, USED_BEFORE] });
export const usedBefore = (r: ApplyResult | AlreadyDone) => r.status === "applied" && !!r.notices?.includes(USED_BEFORE);
export const round1 = (value: number) => Math.round(value * 10) / 10;
const partlySaved = new WeakSet<object>();
export const markPartlySaved = (error: Error): Error => { partlySaved.add(error); return error; };
export const isPartlySaved = (error: unknown) => error instanceof Error && partlySaved.has(error);

const cloneOverride = (o: SlotOverride | undefined): SlotOverride | null =>
  o ? { ...o, components: o.components.map((c) => ({ ...c, macros: { ...c.macros } })) } : null;
function plannedStore(store: Store, date: string, slot: SlotId): Store {
  const day = store.days[date] ?? { date }, itemOverrides = { ...(day.itemOverrides ?? {}) }, time = itemOverrides[slot]?.time;
  delete itemOverrides[slot];
  if (time) itemOverrides[slot] = { baseMealId: null, components: [], followPlan: true, time };
  return { ...store, days: { ...store.days, [date]: { ...day, itemOverrides } } };
}
export function slotContext(date: string, slot: SlotId, today?: DayFacts): SlotContext | null {
  const store = loadStore(), rows = (today?.recipes ?? []).filter((r) => r.slotId !== slot);
  const slotOf = (from: Store) => resolveDay(...todayResolveInputs(from, date, {
    eligibleFoodIds: today?.eligible, accepted: { date, rows }, recipeAccessEnabled: true, ruleReviewReady: store.settings.ruleReviewReady === true,
  }).args).slots.find((r) => r.slot === slot);
  const currentSlot = slotOf(store), plannedSlot = slotOf(plannedStore(store, date, slot));
  if (!currentSlot || !plannedSlot) return null;
  const previous = cloneOverride(store.days[date]?.itemOverrides?.[slot]);
  const planned = (!previous || previous.followPlan ? currentSlot : plannedSlot).components;
  return { baseMealId: currentSlot.meal?.id ?? null, components: componentsForSlot(planned, previous ?? undefined), planned, previous };
}
export const per100g = (item: Pick<GroundedActionItem, "kcalPer100g" | "proteinPer100g" | "carbsPer100g" | "fatPer100g">) =>
  ({ energy_kcal: item.kcalPer100g, protein: item.proteinPer100g, carbohydrate: item.carbsPer100g, fat_total: item.fatPer100g });
export const componentFor = (item: GroundedActionItem) => completeComponentFromCatalog(item.name, per100g(item), item.grams);
export const amountReason = (name: string, grams: unknown) =>
  typeof grams === "number" && Number.isFinite(grams) && grams > 0 && grams <= MAX_ITEM_GRAMS ? null
    : `${name} needs an amount above 0 g and up to ${MAX_ITEM_GRAMS} g, so nothing was saved.`;
export const incompleteReason = (name: string) => `${name} has incomplete nutrition in the food database, so nothing was saved. Try another match.`;
export const revisionRef = (revisionId: number | null) => ({ revision_id: revisionId });
export function componentsFor(items: readonly GroundedActionItem[]): { ok: true; components: FoodComponent[] } | { ok: false; reason: string } {
  const components: FoodComponent[] = [];
  for (const item of items) {
    const bad = amountReason(item.name, item.grams); if (bad) return { ok: false, reason: bad };
    const c = componentFor(item); if (!c) return { ok: false, reason: incompleteReason(item.name) };
    components.push(c);
  }
  return { ok: true, components };
}
const SLOT_LABELS: Record<string, string> = { "hot-chocolate": "Hot chocolate", "post-refuel": "Post-training refuel", "pouches-pre": "Pre-training carbs", snack: "Snack" };
export const mealName = (slot: SlotId | "snack") => (slot.startsWith("meal-") ? slot.replace("meal-", "Meal ") : SLOT_LABELS[slot] ?? "Coffee");
export const sum = (items: FoodComponent[]): FoodComponent["macros"] => items.reduce((t, i) => ({
  kcal: t.kcal + i.macros.kcal, protein: round1(t.protein + i.macros.protein), carbs: round1(t.carbs + i.macros.carbs), fat: round1(t.fat + i.macros.fat),
}), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
export const sameComponents = (a: FoodComponent[], b: FoodComponent[]) => a.length === b.length && a.every((c, i) => sameComponent(c, b[i]));
export function matchIndex(components: FoodComponent[], name: string): { index: number } | { reason: "missing" | "ambiguous" } {
  const needle = name.trim().toLocaleLowerCase(), find = (pred: (c: FoodComponent) => boolean) => components.flatMap((c, i) => (pred(c) ? [i] : []));
  const exact = find((c) => c.name.trim().toLocaleLowerCase() === needle);
  if (exact.length > 0) return exact.length === 1 ? { index: exact[0] } : { reason: "ambiguous" };
  const partial = find((c) => c.name.toLocaleLowerCase().includes(needle));
  return partial.length === 1 ? { index: partial[0] } : { reason: partial.length === 0 ? "missing" : "ambiguous" };
}
