"use client";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import type { FoodStatus } from "@/lib/foods";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import {
  currentPrefStatus, isLatestFoodMembershipIntent, raiseFoodMembershipIntent, readFoodMembership,
  readServerMembershipRev, reserveFoodMembershipIntent, saveFoodNoteForRef, setFoodMembership,
} from "@/lib/foods/prefs-client";
import { getFoods, setFoodNote, setFoodStatus } from "@/lib/store";
import type { ApplyContext, ApplyResult, UndoToken } from "@/lib/coach/apply-shared";
import { confirmMealComponentRole } from "@/lib/coach/role-advice";
import { ASSISTANT_NAME } from "@/lib/brand";
import { todayIso } from "@/lib/settings/date";

type ListAction = Extract<CoachAction, { kind: "add_to_avoid" | "remove_from_avoid" | "add_to_eats" | "remove_from_eats" }>;
const listLabel = (status: "eats" | "avoid") => (status === "eats" ? "Favored" : "Avoid");
const statusFor = (kind: ListAction["kind"]): Exclude<FoodStatus, "neutral"> | null => kind === "add_to_avoid" ? "avoid" : kind === "add_to_eats" ? "eats" : null;
const localIdFor = (name: string) => Object.values(getFoods()).find((f) => normalizeFoodName(f.name) === normalizeFoodName(name))?.id ?? null;
async function roleRowIsReady(h: AccountHandle, foodRefId: string): Promise<boolean> {
  const { getRow } = await import("@/lib/sync/idb");
  const row = await getRow(h, "user_food_prefs", foodRefId) as Record<string, unknown> | undefined;
  return row !== undefined && !row.deleted_at && (row.status === "eats" || row.status === "avoid");
}
function removalMismatch(action: ListAction, h: AccountHandle, refStatus: Exclude<FoodStatus, "neutral"> | null): string | null {
  if (action.kind !== "remove_from_eats" && action.kind !== "remove_from_avoid") return null;
  const list = action.kind === "remove_from_eats" ? "eats" : "avoid", marked = readFoodMembership(h.userId, action.name);
  const localId = localIdFor(action.name), local = localId ? getFoods()[localId]?.status : undefined;
  const status = refStatus ?? (marked !== undefined ? marked.status : local === "eats" || local === "avoid" ? local : null);
  if (status === list) return null;
  return status === null ? `${action.name} is not on your ${listLabel(list)} list, so nothing changed.`
    : `${action.name} is on your ${listLabel(status)} list, not ${listLabel(list)}, so nothing changed.`;
}

export async function applyFoodListMark(action: ListAction, ctx?: ApplyContext): Promise<ApplyResult> {
  const h = accountHandle(), refId = action.foodRefId, status = statusFor(action.kind);
  let intent = reserveFoodMembershipIntent(action.name, h);
  const note = action.kind === "remove_from_eats" ? `removed from Favored by ${ASSISTANT_NAME} on ${todayIso()}`
    : action.kind === "remove_from_avoid" ? `removed from Avoid by ${ASSISTANT_NAME} on ${todayIso()}` : undefined;
  const previous = await currentPrefStatus(refId, h);
  intent = raiseFoodMembershipIntent(intent, await readServerMembershipRev(h, action.name));
  if (action.kind === "add_to_eats") await ctx?.recheck?.();
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return { status: "failed", reason: "A newer food choice replaced this action." };
  // An unconfirmed Favored mark never lifts an Avoid mark (F-119).
  if (action.kind === "add_to_eats" && ctx?.confirmed !== true && (previous?.status === "avoid" || nameOnAvoid(h, action.name))) {
    return { status: "failed", reason: `${action.name} is on your Avoid list now.`, askConfirm: true };
  }
  const notOnList = removalMismatch(action, h, previous?.status ?? null);
  if (notOnList) return { status: "failed", reason: notOnList };
  if (note !== undefined && previous) await saveFoodNoteForRef(refId, note, h, undefined, previous.note);
  try { await setFoodMembership(action.name, status, { note: null, account: h, intent }); }
  catch (cause) { throw note !== undefined && previous ? new Error("Food note saved, but the list change did not finish. Try again.", { cause }) : cause; }
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return { status: "failed", reason: "A newer food choice replaced this action." };
  const localId = localIdFor(action.name), localFood = localId ? getFoods()[localId] : undefined;
  const localPrevious = localFood ? { status: localFood.status, note: localFood.note ?? null } : null;
  if (localId) setFoodStatus(localId, status ?? "neutral", note);
  if ((action.kind === "add_to_eats" || action.kind === "add_to_avoid") && action.roleAdvice?.foodRefId === refId
      && action.roleAdvice.requiresConfirmation === false && await roleRowIsReady(h, refId)) {
    assertCurrent(h); await confirmMealComponentRole(action.roleAdvice, { confirmed: true });
  }
  return { status: "applied", token: {
    kind: action.kind, foodRefId: refId, refs: [{ refId, previous }], localId, name: action.name,
    previous, localPrevious, markRev: intent.rev, ...(note !== undefined && previous ? { appliedNote: note } : {}),
  } };
}
export const applyAvoidMark = applyFoodListMark;
export async function undoFoodListMark(token: Extract<UndoToken, { kind: "add_to_avoid" | "remove_from_avoid" | "add_to_eats" | "remove_from_eats" }>): Promise<void> {
  const h = accountHandle(), name = token.name ?? (token.localId ? getFoods()[token.localId]?.name : undefined);
  if (!name) throw new Error("Cannot undo food membership without its name");
  const now = readFoodMembership(h.userId, name);
  if (now && (now.status !== statusFor(token.kind) || (typeof token.markRev === "number" && now.rev !== token.markRev && now.sentRev !== token.markRev))) {
    throw new Error(`${name} has changed since, so Undo left it alone.`);
  }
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
