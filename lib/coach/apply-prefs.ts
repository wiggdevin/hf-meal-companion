"use client";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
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
import { withinBudget } from "@/lib/fetch-with-deadline";
import { syncOnce } from "@/lib/sync/client";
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
/** The foods of this phone that a mark is on. A food made on another phone can have another id here. */
const idsHere = (ids: readonly string[], name: string) => (ids.some((id) => getFoods()[id]) ? ids
  : Object.values(getFoods()).filter((f) => normalizeFoodName(f.name) === normalizeFoodName(name)).map((f) => f.id));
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
async function liftForms(h: AccountHandle, forms: readonly HoldingMark[], list: "eats" | "avoid"): Promise<{ lifted: Lifted; off: string[]; left: string[] }> {
  const lifted: Lifted = [], off: string[] = [], left: string[] = [];
  for (const { name, ids, says, ...mark } of forms) {
    const reserved = reserveFoodMembershipIntent(name, h);
    const intent = raiseFoodMembershipIntent(reserved, await readServerMembershipRev(h, name));
    const now = readFoodMembership(h.userId, name), note = now ? now.note : mark.note;
    if (now && now.status !== list && (now.status !== null || ids.length === 0)) continue; // They took it off, or put it on the other list, since.
    // The food's own mark is written by now. An error here that failed the whole change would leave that one without Undo.
    try { await setFoodMembership(name, null, { note, account: h, intent }); } catch (error) { rethrowAccountChanged(error); left.push(...says); continue; }
    assertCurrent(h);
    if (!isLatestFoodMembershipIntent(intent)) continue; // A newer choice for that name stands.
    for (const id of ids) setFoodStatus(id, "neutral");
    lifted.push({ name, ids, note, rev: writtenRev(h, name, intent.rev) }); off.push(...says);
  }
  return { lifted, off, left };
}
/** The revision that the mark has now. When it was like that already, as on a Retry, nothing was written and it is not the one of the intent. */
const writtenRev = (h: AccountHandle, name: string, reserved: number) => readFoodMembership(h.userId, name)?.rev ?? reserved;
const are = (names: readonly string[]) => `${names.join(" and ")} ${names.length === 1 ? "is" : "are"}`;
function listNotices(off: readonly string[], left: readonly string[], list: "eats" | "avoid"): { notices?: string[] } {
  const notices = [...(off.length ? [`${are(off)} off your ${listLabel(list)} list now.`] : []),
    ...(left.length ? [`${are(left)} still on your ${listLabel(list)} list. Ask again to take ${left.length === 1 ? "it" : "them"} off.`] : [])];
  return notices.length ? { notices } : {};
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
  if (!isLatestFoodMembershipIntent(intent)) return { status: "failed", reason: REPLACED };
  // An unconfirmed Favored mark never lifts an Avoid mark (F-119).
  if (action.kind === "add_to_eats" && ctx?.confirmed !== true && (previous?.status === "avoid" || nameOnAvoid(h, action.name))) {
    return { status: "failed", reason: `${action.name} is on your Avoid list now.`, askConfirm: true };
  }
  // A mark can come in from another phone while the card waits. Then it asks again, with that name.
  const { named } = ctx ?? {}, unnamed = named && listOf(action.kind) === "avoid" ? marksOf(h, action.name, "avoid").flatMap(({ says }) => says).filter((one) => !named.includes(one)) : [];
  if (unnamed.length) return { status: "failed", reason: `${are(unnamed)} on your Avoid list now.`, askConfirm: true };
  const before = ownMark(h, action.name, previous);
  const notOnList = removalMismatch(action, before?.status ?? null), from = listOf(action.kind);
  const forms = from === null ? [] : marksOf(h, action.name, from).filter((mark) => !mark.own);
  if (notOnList) {
    const { lifted, off, left } = await liftForms(h, forms, from!);
    return lifted.length === 0 ? { status: "failed", reason: forms.length === 0 ? notOnList : left.length ? "That did not save. Try again." : REPLACED }
      : { status: "applied", token: { kind: action.kind, foodRefId: refId, refs: [], localId: null, name: action.name, previous: null, lifted, ownKept: true },
        ...listNotices(off, left, from!) };
  }
  if (note !== undefined && previous) await saveFoodNoteForRef(refId, note, h, undefined, previous.note);
  try { await setFoodMembership(action.name, status, { note: null, account: h, intent }); }
  catch (cause) { throw note !== undefined && previous ? new Error("Food note saved, but the list change did not finish. Try again.", { cause }) : cause; }
  assertCurrent(h);
  if (!isLatestFoodMembershipIntent(intent)) return { status: "failed", reason: REPLACED };
  const markRev = writtenRev(h, action.name, intent.rev);
  const localId = localIdFor(action.name), localFood = localId ? getFoods()[localId] : undefined;
  const localPrevious = localFood ? { status: localFood.status, note: localFood.note ?? null } : null;
  if (localId) setFoodStatus(localId, status ?? "neutral", note);
  if ((action.kind === "add_to_eats" || action.kind === "add_to_avoid") && action.roleAdvice?.foodRefId === refId
      && action.roleAdvice.requiresConfirmation === false && await roleRowIsReady(h, refId)) {
    assertCurrent(h); await confirmMealComponentRole(action.roleAdvice, { confirmed: true });
  }
  const { lifted, off, left } = await liftForms(h, forms, from ?? "avoid");
  return { status: "applied", token: {
    kind: action.kind, foodRefId: refId, refs: [{ refId, previous }], localId, name: action.name,
    previous: before, localPrevious, markRev, ...(note !== undefined && previous ? { appliedNote: note } : {}),
    ...(lifted.length > 0 ? { lifted } : {}),
  }, ...listNotices(off, left, from ?? "avoid") };
}
export const applyAvoidMark = applyFoodListMark;
function assertAsLeft(h: AccountHandle, name: string, left: Exclude<FoodStatus, "neutral"> | null, rev: number | undefined): void {
  const now = readFoodMembership(h.userId, name);
  if (now && (now.status !== left || (typeof rev === "number" && now.rev !== rev && now.sentRev !== rev))) {
    throw new Error(`${name} has changed since, so Undo left it alone.`);
  }
}
/** The coach's note took the place of theirs. A note that they wrote since stays. */
async function noteBack(h: AccountHandle, token: ListToken, name: string, was: NonNullable<PrefBefore>, ids: readonly string[]): Promise<void> {
  const save = () => saveFoodNoteForRef(token.foodRefId, was.note, h, undefined, token.appliedNote);
  // The removal and the new mark can reach the server while this runs: its row is gone for a moment, or is a newer one. After a pass it is the row to write on.
  try { await save().catch(async (error) => { rethrowAccountChanged(error); await withinBudget(syncOnce(h).catch(rethrowAccountChanged), "foods", undefined); assertCurrent(h); await save(); }); }
  catch (error) {
    rethrowAccountChanged(error);
    if (error instanceof Error && (error.cause as { code?: unknown } | undefined)?.code === "40001") return;
    throw new Error(`${name} is on your ${listLabel(was.status)} list again, but its note is not back yet. Check your connection, and try Undo again.`, { cause: error });
  }
  for (const id of ids) setFoodNote(id, (token.localPrevious ?? was).note ?? "");
}
export async function undoFoodListMark(token: ListToken): Promise<void> {
  const h = accountHandle(), name = token.name ?? (token.localId ? getFoods()[token.localId]?.name : undefined);
  if (!name) throw new Error("Cannot undo food membership without its name");
  const back = listOf(token.kind);
  // A form that is back already needs nothing: an Undo that stopped half-way can run again.
  const lifted = (token.lifted ?? []).filter((form) => readFoodMembership(h.userId, form.name)?.status !== back);
  for (const form of lifted) assertAsLeft(h, form.name, null, form.rev);
  // The coach wrote a note too, so there are two things to put back. An Undo that did only the first one runs again for the note.
  const noted = token.appliedNote !== undefined && token.previous?.status ? token.previous : null;
  const onlyNote = noted !== null && readFoodMembership(h.userId, name)?.status === noted.status;
  if (!token.ownKept && !onlyNote) assertAsLeft(h, name, statusFor(token.kind), token.markRev);
  for (const form of lifted) {
    await setFoodMembership(form.name, back, { note: form.note, account: h });
    assertCurrent(h);
    for (const id of idsHere(form.ids, form.name)) setFoodStatus(id, back ?? "neutral");
  }
  if (token.ownKept) return;
  // The note is kept with the mark on the server, so the mark has to be there first.
  if (!onlyNote) await setFoodMembership(name, token.previous?.status ?? null, { note: null, account: h, ...(noted ? { acknowledge: true } : {}) });
  assertCurrent(h);
  const ids = idsHere(token.localId ? [token.localId] : [], name), was = token.localPrevious ?? token.previous;
  for (const id of ids) setFoodStatus(id, was?.status ?? "neutral");
  if (noted) await noteBack(h, token, name, noted, ids);
  else if (was) for (const id of ids) setFoodNote(id, was.note ?? "");
}
export const undoAvoidMark = undoFoodListMark;
