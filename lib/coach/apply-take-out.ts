"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { displayName } from "@/lib/coach/actions/copy";
import { ENTRY_NOT_HERE, entryHere, whyNotSaved } from "@/lib/coach/apply-amount";
import type { AlreadyDone, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import type { AccountHandle } from "@/lib/device/account";
import { UNNAMED_ITEM } from "@/lib/log/card-items";
import { asStored, correctableItems, correctPortions } from "@/lib/log/correct-portion";
import { reconcileFromServer } from "@/lib/log/reconcile";
import { getRow } from "@/lib/sync/idb";

type TakeOut = Extract<CoachAction, { kind: "remove_logged_food" }>;
type Token = Extract<UndoToken, { kind: "remove_logged_food" }>;
const OTHER_WAY = "Delete the meal and log it again.";
const TAKE_OUT = { unsupported: `I cannot take a food out of this meal. ${OTHER_WAY}`, removed: "This meal was removed, so there is nothing to take out.", stale_food: `The data of a food in this meal changed after you logged it, so I cannot take one out. ${OTHER_WAY}` };
const PUT_BACK = { unsupported: "I cannot put the food back into this meal. Log it on its own.", removed: "This meal was removed, so there is nothing to put the food back into.", stale_food: "The data of a food in this meal changed since, so I cannot put the food back. Log it on its own." };

export async function applyRemoveLoggedFood({ entryId, foods, title }: TakeOut, account: AccountHandle): Promise<ApplyResult | AlreadyDone> {
  const fail = (reason: string): ApplyResult => ({ status: "failed", reason });
  let found = entryHere(entryId);
  if (!found) return fail(ENTRY_NOT_HERE);
  if (navigator.onLine === false) return fail(whyNotSaved({ status: "not_sent", reason: "offline" }));
  const inIt = () => foods.flatMap(({ itemId }) => found?.items.find((item) => item.id === itemId) ?? []);
  // The server knows the meal better than this phone, when another phone changed it.
  if (inIt().length < foods.length) { await reconcileFromServer(account, entryId); found = entryHere(entryId); }
  if (!found) return fail(ENTRY_NOT_HERE);
  const { date, card, items } = found, out = inIt();
  // An earlier try was saved, and its answer got lost, or another phone did it. How the foods were stored is not known any more.
  const gone = foods.filter((food) => !out.some((item) => item.id === food.itemId)), notHere = `${gone.map((food) => displayName(food.name)).join(", ")} ${gone.length === 1 ? "is" : "are"} not in this meal any more.`;
  if (!out.length) return { status: "applied", notices: [`${notHere} Nothing was changed now.`] };
  if (out.length === items.length) return fail("There is no other food left in this meal. Ask me to delete it.");
  if (!out.every((item) => correctableItems(card).includes(item))) return fail(typeof card.rev === "number" ? TAKE_OUT.unsupported : whyNotSaved({ status: "not_sent", reason: "not_synced" }));
  const row = await getRow(account, "log_entries", entryId) as { items?: Record<string, unknown>[] } | undefined;
  const taken = out.flatMap((item) => {
    const kept = row?.items?.find((i) => i.id === item.id), { foodId, name, portionLabel, macros } = item;
    return kept ? [{ sent: asStored(kept), shown: { foodId, name: name === UNNAMED_ITEM ? foods.find((food) => food.itemId === item.id)!.name : name, portionLabel, macros } }] : [];
  });
  if (taken.length < out.length) return fail(whyNotSaved({ status: "not_sent", reason: "not_synced" }));
  const done = await correctPortions(account, { entryId, date, foods: items.length, changes: [], out, ...(title ? { title } : {}) });
  if (done.status !== "corrected") return fail(whyNotSaved(done, TAKE_OUT));
  return { status: "applied", ...(gone.length ? { notices: [notHere] } : {}), token: { kind: "remove_logged_food", date, entryId, foods: taken, ...(title ? { title } : {}), flags: card.flags ?? [] } };
}

export async function undoRemoveLoggedFood({ entryId, foods, title, flags }: Token, account: AccountHandle): Promise<UndoOutcome> {
  const found = entryHere(entryId);
  if (!found) throw new Error(ENTRY_NOT_HERE);
  const back = foods.filter(({ sent }) => !found.items.some((item) => item.id === sent.id));
  if (!back.length) return { already: true };
  const done = await correctPortions(account, { entryId, date: found.date, foods: found.items.length, changes: [], back, flags, ...(title ? { title: { was: title.now, now: title.was } } : {}) });
  if (done.status !== "corrected") throw new Error(whyNotSaved(done, PUT_BACK));
}
