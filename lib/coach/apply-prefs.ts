"use client";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import type { FoodStatus } from "@/lib/foods";
import { normalizeFoodName } from "@/lib/foods/normalize";
import type { PrefBefore } from "@/lib/coach/actions/food-lists";
import { marksOf, nameOnAvoid, type HoldingMark } from "@/lib/coach/avoid-now";
import { currentPrefStatus, isLatestFoodMembershipIntent, raiseFoodMembershipIntent, readFoodMembership, readServerMembershipRev,
  reserveFoodMembershipIntent, saveFoodNoteForRef, setFoodMembership } from "@/lib/foods/prefs-client";
import { getFoods, setFoodNote, setFoodStatus } from "@/lib/store";
import type { ApplyContext, ApplyResult, UndoToken } from "@/lib/coach/apply-shared";
import { confirmMealComponentRole } from "@/lib/coach/role-confirm";
import { ASSISTANT_NAME } from "@/lib/brand";
import { todayIso } from "@/lib/settings/date";

type ListAction = Extract<CoachAction, { kind: "add_to_avoid" | "remove_from_avoid" | "add_to_eats" | "remove_from_eats" }>;
type ListToken = Extract<UndoToken, { kind: ListAction["kind"] }>;
type Lifted = NonNullable<ListToken["lifted"]>;
const listLabel = (status: "eats" | "avoid") => (status === "eats" ? "Favored" : "Avoid");
const statusFor = (kind: ListAction["kind"]): Exclude<FoodStatus, "neutral"> | null => kind === "add_to_avoid" ? "avoid" : kind === "add_to_eats" ? "eats" : null;
/** The list that this action takes the food off. A Favored mark takes it off Avoid. */
const listOf = (kind: ListAction["kind"]): "eats" | "avoid" | null => kind === "add_to_avoid" ? null : kind === "remove_from_eats" ? "eats" : "avoid";
const REPLACED = "A newer food choice replaced this action.";
const localIdFor = (name: string) => Object.values(getFoods()).find((f) => normalizeFoodName(f.name) === normalizeFoodName(name))?.id ?? null;
async function roleRowIsReady(h: AccountHandle, foodRefId: string): Promise<boolean> {
  const { getRow } = await import("@/lib/sync/idb");
  const row = await getRow(h, "user_food_prefs", foodRefId) as Record<string, unknown> | undefined;
  return row !== undefined && !row.deleted_at && (row.status === "eats" || row.status === "avoid");
}
/** The list that holds the food's own name now. The stored row of the ref can be missing, and the mark by name still there. */
function ownMark(h: AccountHandle, name: string, row: PrefBefore): PrefBefore {
  if (row) return row;
  const marked = readFoodMembership(h.userId, name), localId = localIdFor(name), local = localId ? getFoods()[localId]?.status : undefined;
  const status = marked ? marked.status : local === "eats" || local === "avoid" ? local : null;
  return status && { status, note: marked?.note ?? null };
}
function removalMismatch(action: ListAction, status: "eats" | "avoid" | null): string | null {
  if (action.kind !== "remove_from_eats" && action.kind !== "remove_from_avoid") return null;
  const list = action.kind === "remove_from_eats" ? "eats" : "avoid";
  if (status === list) return null;
  return status === null ? `${action.name} is not on your ${listLabel(list)} list, so nothing changed.`
    : `${action.name} is on your ${listLabel(status)} list, not ${listLabel(list)}, so nothing changed.`;
}
/** Takes other forms of the name off the list too: with "Eggs" still on Avoid, "Egg" would stay out of the plan. */
async function liftForms(h: AccountHandle, forms: readonly HoldingMark[]): Promise<Lifted> {
  const lifted: Lifted = [];
  for (const { name, ids, note } of forms) {
    const reserved = reserveFoodMembershipIntent(name, h);
    const intent = raiseFoodMembershipIntent(reserved, await readServerMembershipRev(h, name));
    await setFoodMembership(name, null, { note, account: h, intent });
    assertCurrent(h);
    if (!isLatestFoodMembershipIntent(intent)) continue; // A newer choice for that name stands.
    for (const id of ids) setFoodStatus(id, "neutral");
    lifted.push({ name, ids, note, rev: intent.rev });
  }
  return lifted;
}
const offTheList = (lifted: Lifted, list: "eats" | "avoid") => lifted.length === 0 ? {}
  : { notices: [`${lifted.map(({ name }) => `"${name}"`).join(" and ")} ${lifted.length === 1 ? "is" : "are"} off your ${listLabel(list)} list now.`] };

export async function applyFoodListMark(action: ListAction, ctx?: ApplyContext): Promise<ApplyResult> {
  const h = accountHandle(), refId = action.foodRefId, status = statusFor(action.kind);
  let intent = reserveFoodMembershipIntent(action.name, h);
  const note = action.kind === "remove_from_eats" ? `removed from Favored by ${ASSISTANT_NAME} on ${todayIso()}`
    : action.kind === "remove_from_avoid" ? `removed from Avoid by ${ASSISTANT_NAME} on ${todayIso()}` : undefined;
  const previous = await currentPrefStatus(refId, h);
  intent = raiseFoodMembershipIntent(intent, await readServerMembershipRev(h, action.name));
  if (action.kind === "add_to_eats") await ctx?.recheck?.();
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return { status: "failed", reason: REPLACED };
  // An unconfirmed Favored mark never lifts an Avoid mark (F-119).
  if (action.kind === "add_to_eats" && ctx?.confirmed !== true && (previous?.status === "avoid" || nameOnAvoid(h, action.name))) {
    return { status: "failed", reason: `${action.name} is on your Avoid list now.`, askConfirm: true };
  }
  const before = ownMark(h, action.name, previous);
  const notOnList = removalMismatch(action, before?.status ?? null), from = listOf(action.kind);
  const forms = from === null ? [] : marksOf(h, action.name, from).filter((mark) => !mark.own);
  if (notOnList) {
    const lifted = await liftForms(h, forms);
    return lifted.length === 0 ? { status: "failed", reason: forms.length === 0 ? notOnList : REPLACED }
      : { status: "applied", token: { kind: action.kind, foodRefId: refId, refs: [], localId: null, name: action.name, previous: null, lifted, ownKept: true },
        ...offTheList(lifted, from!) };
  }
  if (note !== undefined && previous) await saveFoodNoteForRef(refId, note, h, undefined, previous.note);
  try { await setFoodMembership(action.name, status, { note: null, account: h, intent }); }
  catch (cause) { throw note !== undefined && previous ? new Error("Food note saved, but the list change did not finish. Try again.", { cause }) : cause; }
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return { status: "failed", reason: REPLACED };
  const localId = localIdFor(action.name), localFood = localId ? getFoods()[localId] : undefined;
  const localPrevious = localFood ? { status: localFood.status, note: localFood.note ?? null } : null;
  if (localId) setFoodStatus(localId, status ?? "neutral", note);
  if ((action.kind === "add_to_eats" || action.kind === "add_to_avoid") && action.roleAdvice?.foodRefId === refId
      && action.roleAdvice.requiresConfirmation === false && await roleRowIsReady(h, refId)) {
    assertCurrent(h); await confirmMealComponentRole(action.roleAdvice, { confirmed: true });
  }
  const lifted = await liftForms(h, forms);
  return { status: "applied", token: {
    kind: action.kind, foodRefId: refId, refs: [{ refId, previous }], localId, name: action.name,
    previous: before, localPrevious, markRev: intent.rev, ...(note !== undefined && previous ? { appliedNote: note } : {}),
    ...(lifted.length > 0 ? { lifted } : {}),
  }, ...offTheList(lifted, from ?? "avoid") };
}
export const applyAvoidMark = applyFoodListMark;
function assertAsLeft(h: AccountHandle, name: string, left: Exclude<FoodStatus, "neutral"> | null, rev: number | undefined): void {
  const now = readFoodMembership(h.userId, name);
  if (now && (now.status !== left || (typeof rev === "number" && now.rev !== rev && now.sentRev !== rev))) {
    throw new Error(`${name} has changed since, so Undo left it alone.`);
  }
}
export async function undoFoodListMark(token: ListToken): Promise<void> {
  const h = accountHandle(), name = token.name ?? (token.localId ? getFoods()[token.localId]?.name : undefined);
  if (!name) throw new Error("Cannot undo food membership without its name");
  const back = listOf(token.kind);
  // A form that is back already needs nothing: an Undo that stopped half-way can run again.
  const lifted = (token.lifted ?? []).filter((form) => readFoodMembership(h.userId, form.name)?.status !== back);
  for (const form of lifted) assertAsLeft(h, form.name, null, form.rev);
  if (!token.ownKept) assertAsLeft(h, name, statusFor(token.kind), token.markRev);
  for (const form of lifted) {
    await setFoodMembership(form.name, back, { note: form.note, account: h });
    assertCurrent(h);
    for (const id of form.ids) setFoodStatus(id, back ?? "neutral");
  }
  if (token.ownKept) return;
  await setFoodMembership(name, token.previous?.status ?? null, { note: null, account: h });
  assertCurrent(h);
  const localPrevious = token.localPrevious ?? (token.previous ? { status: token.previous.status, note: token.previous.note } : null);
  if (token.localId && localPrevious) setFoodStatus(token.localId, localPrevious.status);
  if (token.appliedNote !== undefined && token.previous?.status) {
    try { await saveFoodNoteForRef(token.foodRefId, token.previous.note, h, undefined, token.appliedNote); if (token.localId && localPrevious) setFoodNote(token.localId, localPrevious.note ?? ""); }
    catch (cause) { throw new Error("List change undone, but the earlier note could not be restored. Try again.", { cause }); }
  } else if (token.localId && localPrevious) setFoodNote(token.localId, localPrevious.note ?? "");
}
export const undoAvoidMark = undoFoodListMark;
