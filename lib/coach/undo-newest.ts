"use client";
/** Undo on a phone that did not make the change: the newest data first. */
import type { UndoToken } from "@/lib/coach/apply-shared";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { syncOnce } from "@/lib/sync/client";
import { getRow } from "@/lib/sync/idb";

export const NOT_READ_REASON = "I could not read your newest data, so Undo changed nothing. Connect and try again.";
export const NOT_HERE_YET_REASON = "This change has not reached this phone yet. Try again in a moment, or undo it on the phone that made it.";

export async function readNewest(h: AccountHandle, token: UndoToken): Promise<void> {
  const read = await syncOnce(h).then(({ pull }) => !pull.hasMore && !pull.projectionError, (e: unknown) => { rethrowAccountChanged(e); return false; });
  assertCurrent(h);
  if (!read) throw new Error(NOT_READ_REASON);
  // Its Undo deletes the recipe by its id, so it would also say "done" for one that is not here.
  if (token.kind === "save_recipe" && !await getRow(h, "recipes", token.recipeId)) throw new Error(NOT_HERE_YET_REASON);
}
