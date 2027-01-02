"use client";
/** Undo on a phone that did not make the change: the newest data first. */
import type { UndoToken } from "@/lib/coach/apply-shared";
import { UNDO_PHONE_ONLY_REASON } from "@/lib/coach/undo-client";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { readFoodMembership } from "@/lib/foods/prefs-client";
import { slotState } from "@/lib/plan/override-state";
import { getDay } from "@/lib/store";
import { syncOnce } from "@/lib/sync/client";
import { getRow } from "@/lib/sync/idb";

export const NOT_READ_REASON = "I could not read your newest data, so Undo changed nothing. Connect and try again.";
export const NOT_HERE_YET_REASON = "This change has not reached this phone yet. Try again in a moment, or undo it on the phone that made it.";
/** Nothing was there to take back. This phone cannot tell a change that is on its way from one that was undone already. */
export const NOTHING_HERE_REASON = "This phone shows nothing to take back. It was undone already, or it is still on its way. If it shows up here later, try Undo again.";

export async function readNewest(h: AccountHandle, token: UndoToken): Promise<void> {
  const read = await syncOnce(h).then(({ pull }) => !pull.hasMore && !pull.projectionError, (e: unknown) => { rethrowAccountChanged(e); return false; });
  assertCurrent(h);
  if (!read) throw new Error(NOT_READ_REASON);
  // Its Undo deletes the recipe by its id, so it would also say "done" for one that is not here.
  if (token.kind === "save_recipe" && !await getRow(h, "recipes", token.recipeId)) throw new Error(NOT_HERE_YET_REASON);
  // The log is sent at once and the slot that counts from it a moment later. Without the slot, Undo would take the log alone and the planned meal would never come back.
  if (token.kind === "log_meal" && token.instead) {
    const { slot, previous } = token.instead, day = getDay(token.date);
    if (day?.extras?.some((e) => e.id === token.entryId) && slotState(day.itemOverrides?.[slot]) === slotState(previous)) throw new Error(NOT_HERE_YET_REASON);
  }
  // Its Undo looks if a mark changed since, and one that has not come here looks like one that nobody changed.
  if (token.kind === "add_to_avoid" || token.kind === "remove_from_avoid" || token.kind === "add_to_eats" || token.kind === "remove_from_eats") {
    const { name, markRev, lifted = [], ownKept } = token;
    if (!name || (!ownKept && markRev === undefined)) throw new Error(UNDO_PHONE_ONLY_REASON);
    const wrote = [...lifted, ...(ownKept ? [] : [{ name, rev: markRev! }])];
    if (wrote.some((mark) => (readFoodMembership(h.userId, mark.name)?.rev ?? -1) < mark.rev)) throw new Error(NOT_HERE_YET_REASON);
  }
}
