"use client";

// Removes undone logged meals from legacy day.extras and clears local IDB mirrors after server Undo.
import type { UndoToken } from "@/lib/coach/apply-shared";
import type { CoachUndoView } from "@/lib/coach/undo-types";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { mealAgain } from "@/lib/log/plan-again";
import { getDay, removeExtra } from "@/lib/store";
import { deleteRow } from "@/lib/sync/idb";

const dropMirror = (h: AccountHandle, entity: "log_entries" | "recipes", id: string) =>
  deleteRow(h, entity, id).catch(rethrowAccountChanged);

export async function projectServerUndo(h: AccountHandle, record: CoachUndoView, token: UndoToken | null): Promise<void> {
  if (token?.kind === "save_recipe") await dropMirror(h, "recipes", token.recipeId);
  if (record.kind !== "log_meal") return;
  const target = record.target ?? (token?.kind === "log_meal" ? { date: token.date, entryId: token.entryId } : undefined);
  if (!target) return;
  assertCurrent(h);
  const card = getDay(target.date)?.extras?.find((e) => e.id === target.entryId);
  if (card) { removeExtra(target.date, target.entryId); await mealAgain(h, target.date, card.slot); }
  await dropMirror(h, "log_entries", target.entryId);
}
