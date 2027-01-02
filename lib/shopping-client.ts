"use client";
import type { IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow, ShoppingSource } from "@/lib/shopping/types";
import { AccountChanged, accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { defaultShoppingDraft, type ShoppingDraft, type ShoppingLinePatch, type ShoppingPreviewInput } from "@/lib/shopping/contracts";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import { identityKey } from "@/lib/shopping/aggregate";
import { namesOtherFood } from "@/lib/shopping/name-key";
import type { ShoppingPreviewResult } from "@/lib/shopping/preview-contract";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { withRuleMark, withRuleMarks } from "@/lib/shopping/rule-mark-wire";
import { refreshShoppingFocus } from "@/lib/shopping/focus-client";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { dayEditsSaved } from "@/lib/sync/day-edits";
import { SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { httpUserError, jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import { localDate } from "@/lib/recipes-hub/put-in-meal";
export type ShoppingSnapshot = {
  period: ShoppingPeriod | null; lines: ShoppingLine[];
  purchaseWindows?: ShoppingPurchaseWindow[]; readComplete?: boolean;
  /** The stores on a list that somebody else shares: they are not saved stores of this person. */ stores?: SavedStore[];
};
export class ShoppingStaleRevision extends Error {
  constructor() { super("Shopping changed elsewhere."); this.name = "ShoppingStaleRevision"; }
}
export class ShoppingRequestFailed extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "ShoppingRequestFailed"; }
}
export const shoppingAnswerStatus = (error: unknown): number | null =>
  error instanceof ShoppingStaleRevision ? 409 : error instanceof ShoppingRequestFailed ? error.status : null;
/** The row or its list is no longer there. An account without Shopping also gets a 404, and that is not the same. */
export const shoppingGone = (error: unknown): boolean =>
  error instanceof ShoppingRequestFailed && error.status === 404 && error.message !== SHOPPING_COMING_SOON;
export const shoppingRefused = (error: unknown): boolean => {
  const status = shoppingAnswerStatus(error);
  return status !== null && status >= 400 && status < 500;
};
const PASSTHROUGH_CODES = new Set([
  "needs_profile", "target_changes_in_period", "bad_period", "bad_coverage", "slot_unavailable",
  "recipe_policy_requires_review", "infeasible_plan", "recipe_plan_unavailable",
  "shopping_unavailable", "preview_unavailable", "not_your_list", "store_limit",
]);
async function shoppingRequest<T>(
  path: string, init: RequestInit = {}, budget: "search" | "prefs" | "commit" = "prefs", account?: AccountHandle,
): Promise<T> {
  const h = account ?? accountHandle();
  const res = await accountFetch(h, path, { cache: "no-store", ...init }, { budget });
  if (!res.ok) {
    const body = await readBodyOrEmpty<{ error?: unknown; message?: unknown }>(h, res);
    const code = typeof body?.error === "string" ? body.error : "";
    const message = typeof body?.message === "string" ? body.message : "";
    if (code === "stale_revision" || code === "stale_preview" || code === "pantry_identity_exists") throw new ShoppingStaleRevision();
    const fail = (text: string) => new ShoppingRequestFailed(text, res.status);
    if (code === "rule_review_required") throw fail("Confirm your food rules at the top of the planner, then preview again.");
    if (PASSTHROUGH_CODES.has(code) && message) throw fail(message);
    if (code === "recipe_pilot_unavailable") throw fail(SHOPPING_COMING_SOON);
    if (res.status === 409) throw fail("Shopping changed elsewhere. Refresh and preview again.");
    throw fail(httpUserError(res, "Shopping", "Shopping couldn't update right now. Try again.", { code, message }));
  }
  return accountJson<T>(h, res);
}
const markSnapshot = (s: ShoppingSnapshot): ShoppingSnapshot => ({ ...s, lines: withRuleMarks(s.lines) });
const periodPath = (periodId: string) => `/api/shopping/periods/${encodeURIComponent(periodId)}`;
export async function listShoppingPeriods(startDate?: string, endDate?: string, account?: AccountHandle): Promise<ShoppingPeriod[]> {
  const params = new URLSearchParams();
  if (startDate) params.set("start", startDate);
  if (endDate) params.set("end", endDate);
  return (await shoppingRequest<{ periods: ShoppingPeriod[] }>(
    `/api/shopping/periods${params.size ? `?${params}` : ""}`, {}, "search", account)).periods;
}
function previewDraft(draft: ShoppingDraft): Omit<ShoppingDraft, "title"> {
  const { title: _title, mealPeople, ...rest } = draft;
  void _title;
  const cleaned = normalizeMealPeople(mealPeople);
  return cleaned ? { ...rest, mealPeople: cleaned } : rest;
}
export async function previewShopping(input: ShoppingPreviewInput, period: ShoppingPeriod | null, account?: AccountHandle): Promise<ShoppingPreviewResult> {
  const h = account ?? accountHandle();
  if (!await dayEditsSaved(h, input.draft.startDate, input.draft.endDate)) {
    throw new Error("Your last change to these days hasn’t saved yet. Check your connection and try again.");
  }
  const result = await shoppingRequest<ShoppingPreviewResult>("/api/shopping/preview", jsonInit("POST", {
    ...(period ? { periodId: period.id, expectedRevision: period.revision } : {}),
    draft: previewDraft(input.draft), basket: input.basket, today: localDate(),
    ...(input.excludeRecipeIds?.length ? { excludeRecipeIds: input.excludeRecipeIds } : {}),
  }), "commit", h);
  return { ...result, lines: withRuleMarks(result.lines) };
}
export const acceptShopping = async (previewId: string, requestId: string, account?: AccountHandle): Promise<ShoppingSnapshot> =>
  markSnapshot(await shoppingRequest<ShoppingSnapshot>("/api/shopping/accept", jsonInit("POST", { previewId, requestId }), "commit", account));
export const getShoppingPeriod = async (periodId: string, account?: AccountHandle): Promise<ShoppingSnapshot> =>
  markSnapshot(await shoppingRequest<ShoppingSnapshot>(`${periodPath(periodId)}?partial=1`, {}, "search", account));
export async function patchShoppingPurchaseWindow(
  window: ShoppingPurchaseWindow, patch: Partial<Pick<ShoppingPurchaseWindow, "checked" | "note">>, account?: AccountHandle,
): Promise<ShoppingPurchaseWindow> {
  return (await shoppingRequest<{ purchaseWindow: ShoppingPurchaseWindow }>(
    `${periodPath(window.periodId)}/purchase-windows/${encodeURIComponent(window.id)}`,
    jsonInit("PATCH", { expectedRevision: window.revision, requestId: crypto.randomUUID(), patch }), "commit", account)).purchaseWindow;
}
export async function createShoppingPeriod(draft: ShoppingDraft, requestId = crypto.randomUUID(), account?: AccountHandle): Promise<ShoppingPeriod> {
  return (await shoppingRequest<{ period: ShoppingPeriod }>("/api/shopping/periods", jsonInit("POST", { period: draft, requestId }), "commit", account)).period;
}
export async function patchShoppingLine(line: ShoppingLine, change: ShoppingLinePatch, account?: AccountHandle): Promise<ShoppingLine> {
  // Another name is another food, and it is the person's own: the record of the first one would answer for it at the food rules.
  const renamed = change.name !== undefined && line.origin === "manual" && namesOtherFood(line.name, change.name) && (line.identity !== null || line.purchaseConversionStatus === "estimated");
  const patch = renamed ? { ...change, identity: null, purchaseConversionStatus: "unknown" } : change;
  return withRuleMark((await shoppingRequest<{ line: ShoppingLine }>(
    `${periodPath(line.periodId)}/lines/${encodeURIComponent(line.id)}`,
    jsonInit("PATCH", { expectedRevision: line.revision, requestId: crypto.randomUUID(), patch }), "commit", account)).line);
}
/** `suggested`: the app proposed it. The taste history counts only foods the person added themselves.
 * `sources`: the recipe that it is for.
 * `identity`: the food's record, so that the food rules read about the food itself on the list, not about its name. */
export type ManualLineExtra = { note?: string | null; storePlaceId?: string | null; suggested?: boolean; identity?: IngredientIdentity | null; sources?: ShoppingSource[] };
export async function addManualShoppingLine(
  periodId: string, name: string, requestId: string, account?: AccountHandle, extra?: ManualLineExtra,
): Promise<ShoppingLine> {
  return (await postManualLine(periodId, name, requestId, account, extra)).line;
}
async function postManualLine(
  periodId: string, name: string, requestId: string, account?: AccountHandle, extra: ManualLineExtra = {},
): Promise<{ line: ShoppingLine; created: boolean }> {
  const line: Omit<ShoppingLine, "id" | "periodId" | "revision"> = {
    origin: "manual", name, identity: extra.identity ?? null, category: "manual", needGrams: null,
    confirmedStockGrams: null, buyGrams: null, packageGrams: null,
    purchaseConversionStatus: extra.suggested ? "estimated" : "unknown", sources: extra.sources ?? [], pinned: false, checked: false,
    note: extra.note ?? null, ...(extra.storePlaceId ? { storePlaceId: extra.storePlaceId } : {}),
  };
  const result = await shoppingRequest<{ line: ShoppingLine; created?: boolean }>(
    `${periodPath(periodId)}/lines`, jsonInit("POST", { requestId, line }), "commit", account);
  return { line: withRuleMark(result.line), created: result.created === true };
}
/** Puts a line back that was removed. The same `requestId` puts it back once. */
export const restoreShoppingLine = async (periodId: string, line: Omit<ShoppingLine, "id" | "periodId" | "revision">, requestId: string, account?: AccountHandle): Promise<ShoppingLine> =>
  withRuleMark((await shoppingRequest<{ line: ShoppingLine }>(`${periodPath(periodId)}/lines`, jsonInit("POST", { requestId, line }), "commit", account)).line);
export async function deleteShoppingLine(line: ShoppingLine, account?: AccountHandle): Promise<void> {
  await shoppingRequest<{ deleted: true }>(`${periodPath(line.periodId)}/lines/${encodeURIComponent(line.id)}`,
    jsonInit("DELETE", { expectedRevision: line.revision, requestId: crypto.randomUUID() }), "commit", account);
}
async function putPantry(
  h: AccountHandle, held: Pick<PantryItem, "id" | "revision" | "bought"> | null | undefined,
  item: { name: string; identity: PantryItem["identity"]; confirmedGrams: number | null }, requestId: string = crypto.randomUUID(),
): Promise<PantryItem> {
  // A food that only a list knows gets a row of its own now.
  const row = held?.bought ? undefined : held;
  const result = await shoppingRequest<{ item: PantryItem }>("/api/shopping/pantry",
    jsonInit("PUT", { requestId, expectedRevision: row?.revision ?? null, item: { ...(row ? { id: row.id } : {}), ...item } }), "commit", h);
  void refreshShoppingFocus(h, true);
  return withRuleMark(result.item);
}
/** Foods as the person typed them. The server reads the amounts, and a food that is there already takes the new one. */
export async function addTypedPantry(typed: readonly string[], h: AccountHandle = accountHandle(), requestId: string = crypto.randomUUID()): Promise<{ items: PantryItem[]; failed: { name: string; message: string }[] }> {
  const { items, failed } = await shoppingRequest<{ items: PantryItem[]; failed: { name: string; message: string }[] }>("/api/shopping/pantry",
    jsonInit("POST", { requestId, typed }), "commit", h);
  void refreshShoppingFocus(h, true);
  return { items: withRuleMarks(items), failed };
}
export async function removePantryItem(item: PantryItem, h: AccountHandle = accountHandle()): Promise<void> {
  await shoppingRequest<{ deleted: true }>(`/api/shopping/pantry/${encodeURIComponent(item.id)}`,
    jsonInit("DELETE", { expectedRevision: item.bought ? null : item.revision, requestId: crypto.randomUUID() }), "commit", h);
  void refreshShoppingFocus(h, true);
}
export async function listPantry(account?: AccountHandle): Promise<PantryItem[]> {
  return withRuleMarks((await shoppingRequest<{ items: PantryItem[] }>("/api/shopping/pantry", {}, "search", account)).items);
}
/** A row as it was before a change: over the row `now`, or as a new one when it is gone. The same `requestId` never makes two. */
export const restorePantryItem = ({ name, identity, confirmedGrams }: Pick<PantryItem, "name" | "identity" | "confirmedGrams">, now: PantryItem | null, h: AccountHandle, requestId?: string): Promise<PantryItem> =>
  putPantry(h, now, { name, identity, confirmedGrams }, requestId);
export const reconfirmPantryItem = (item: PantryItem): Promise<PantryItem> =>
  // Of a food that seemed to be used up, nobody said how much is left.
  putPantry(accountHandle(), item, { name: item.name, identity: item.identity, confirmedGrams: item.unsure ? null : item.confirmedGrams });
export function updatePantryGrams(item: PantryItem, confirmedGrams: number | null): Promise<PantryItem> {
  if (confirmedGrams !== null && (!Number.isFinite(confirmedGrams) || confirmedGrams < 0)) throw new Error("Enter a valid amount in grams.");
  return putPantry(accountHandle(), item, { name: item.name, identity: item.identity, confirmedGrams });
}
/** `shown` is the pantry on the screen: its revision lets the server refuse an amount that another device has changed since. */
export async function confirmPantryForLine(line: ShoppingLine, grams: number, shown: readonly PantryItem[]): Promise<PantryItem> {
  if (!line.identity || !Number.isFinite(grams) || grams < 0) throw new Error("Choose a mapped ingredient and a valid amount.");
  const h = accountHandle();
  const existing = shown.find((item) => identityKey(item.identity) === identityKey(line.identity!));
  return putPantry(h, existing, { name: line.name, identity: line.identity, confirmedGrams: grams });
}
export async function addToCurrentShoppingList(
  names: readonly string[], today: string, timezone: string,
  requestIds: readonly string[] = names.map(() => crypto.randomUUID()),
  account: AccountHandle = accountHandle(),
): Promise<{ lines: ShoppingLine[]; created: Map<string, string>; failed: string[]; uncertain: string[] }> {
  const periods = await listShoppingPeriods(today, today, account);
  const period = currentShoppingPeriod(periods, today)
    ?? await createShoppingPeriod(defaultShoppingDraft(today, timezone), crypto.randomUUID(), account);
  const results = await Promise.allSettled(names.map((name, index) =>
    postManualLine(period.id, name, requestIds[index] ?? crypto.randomUUID(), account)));
  if (results.some((r) => r.status === "rejected" && r.reason instanceof AccountChanged)) throw new AccountChanged();
  return {
    lines: results.flatMap((r) => (r.status === "fulfilled" ? [r.value.line] : [])),
    created: new Map(results.flatMap((r, i) => (r.status === "fulfilled" && r.value.created ? [[r.value.line.id, names[i]]] : []))),
    failed: names.filter((_, i) => results[i].status === "rejected"),
    uncertain: names.filter((_, i) => results[i].status === "rejected" && !shoppingRefused((results[i] as PromiseRejectedResult).reason)),
  };
}
