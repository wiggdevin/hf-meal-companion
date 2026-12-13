"use client";

/** The log half of a coach action: commit an entry, and undo it. T6 §6. */

import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import { resolveDay } from "@/lib/resolve";
import { addExtra, loadStore, removeExtra } from "@/lib/store";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { allOps, getRow } from "@/lib/sync/idb";
import { priorEntry, replayedEntry, replayId, showStoredEntry, type Row } from "@/lib/coach/replay";
import { enqueue } from "@/lib/sync/outbox";
import type { FoodComponent, LoggedFood } from "@/lib/types";
import {
  alreadyDone, componentsFor, dateInZone, instantAt, revisionRef, round1, sum,
  type AlreadyDone, type ApplyContext, type ApplyResult, type UndoToken,
} from "@/lib/coach/apply-shared";

type LogAction = Extract<CoachAction, { kind: "log_meal" }>;

const REMOVED: ApplyResult = { status: "failed",
  reason: "You removed this meal after it was logged. Ask for it again to log it." };
const UNREAD: ApplyResult = { status: "failed",
  reason: "Could not check if this meal is still in your log. Try again." };

function localExtra(action: LogAction, entryId: string,
  itemIds: string[], eatenAt: Date, title: string, components: FoodComponent[]): LoggedFood {
  const grams = round1(action.items.reduce((total, item) => total + item.grams, 0));
  const count = action.items.length;
  return {
    id: entryId, foodId: "meal", name: title, slot: action.slot, qty: 1, grams,
    portionLabel: `${count} item${count === 1 ? "" : "s"}`,
    macros: sum(components), flags: action.flagged.length ? action.flagged : undefined,
    note: action.note?.trim() || undefined, at: eatenAt.toISOString(),
    items: action.items.map((item, index) => ({
      id: itemIds[index], seq: index + 1, food_ref_id: item.foodRefId,
      grams: item.grams, qty: item.grams, unit: "g", snapshot: {}, foodId: item.foodRefId,
      name: item.name, portionLabel: `${item.grams} g`, macros: components[index].macros,
    })),
  };
}

/**
 * When the meal happened, in THEIR timezone (T6 §3). `at` wins over everything: it is the time the user
 * said. A snack is an extra, not a slot, so it has no planned time and lands now.
 */
function eatenAtFor(action: LogAction, ctx: ApplyContext): Date | null {
  const now = ctx.now ?? new Date();
  if (action.at) return instantAt(action.date, action.at, ctx.tz);
  let time: string | undefined;
  if (action.slot !== "snack") {
    try {
      time = resolveDay(loadStore(), action.date).slots
        .find((slot) => slot.slot === action.slot)?.time;
    } catch { /* The today fallback below is still valid when a plan cannot be read. */ }
  }
  if (time) return instantAt(action.date, time, ctx.tz);
  if (dateInZone(now, ctx.tz) === action.date) return now;
  // A past date with no planned time still needs one instant; midday is the honest default.
  return action.slot === "snack" ? instantAt(action.date, "12:00", ctx.tz) : null;
}

export async function applyLog(action: LogAction, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const h = ctx.account ?? accountHandle();
  const title = action.title ? sanitizeMealTitle(action.title) : deriveMealTitle(action.items);
  if (!title) return { status: "failed", reason: "That meal needs a dish name." };
  const eatenAt = eatenAtFor(action, ctx);
  if (!eatenAt) return { status: "failed", reason: `No planned time was found for ${action.slot}.` };
  // Checked before the commit: a card summing an unknown nutrient as zero would read as measured.
  const lines = componentsFor(action.items);
  if (!lines.ok) return { status: "failed", reason: lines.reason };

  const entryId = await replayId(h, action);
  const itemIds = await Promise.all(action.items.map((_, index) => replayId(h, action, `item:${index}`)));
  const card = localExtra(action, entryId, itemIds, eatenAt, title, lines.components);
  /** The entry exists already: show it as it is stored, and write nothing. Only one still as the
   *  card logged it (a new entry is revision 1) gets its Undo back. */
  const already = (row: Row): ApplyResult | AlreadyDone => {
    showStoredEntry(h, action.date, card, row);
    return row.rev !== 1 ? alreadyDone() : { status: "applied", token: { kind: "log_meal", entryId,
      date: action.date, baseRev: 1, eatenAt: eatenAt.toISOString() } };
  };
  const prior = await priorEntry(h, entryId);
  if (prior) return prior === "removed" ? REMOVED : already(prior);

  const request = { ...buildCommitRequest({
    entryId, eatenAt, tz: ctx.tz, slot: action.slot, note: action.note,
    title, method: "text",
    items: action.items.map((item, index) => ({
      id: itemIds[index], foodRefId: item.foodRefId,
      revision: revisionRef(item.catalogFoodRevisionId), grams: item.grams,
      qty: item.grams, unit: "g", portionId: null,
    })),
  }), local_date: action.date };
  const result = await commitLogEntry(request, { fetchImpl: ctx.fetchImpl, account: h });
  if (["discarded", "deleted", "gone"].includes(result.status)) return REMOVED;
  if (result.status === "ok" && result.replayed) {
    const stored = await replayedEntry(h, entryId);
    return stored === "removed" ? REMOVED : stored ? already(stored) : UNREAD;
  }
  if (result.status !== "ok" && result.status !== "queued") {
    return { status: "failed", reason: `The meal did not save (${result.status.replace(/_/g, " ")}).` };
  }
  // The save hook fires; Today sees the accepted meal immediately. A pull may already have put this
  // entry's server card on the day: that card is newer than ours, and one entry is never two cards.
  assertCurrent(h);
  const shown = loadStore().days?.[action.date]?.extras?.some((extra) => extra.id === entryId);
  if (!shown) addExtra(action.date, card);
  const baseRev = result.status === "ok" ? result.rev : null;
  return { status: "applied",
    token: { kind: "log_meal", date: action.date, entryId, baseRev, eatenAt: eatenAt.toISOString() },
    ...(commitNutritionUnchecked(result) ? { nutritionUnchecked: true as const } : {}) };
}

const THEIRS = "You changed this meal since, so Undo left it alone.";
const entryOps = async (h: AccountHandle, entryId: string) =>
  (await allOps(h)).filter((op) => op.entity === "log_entries" && op.entity_id === entryId);

/** JG-020: an edit still waiting to send makes the meal theirs. The server has not seen it, so ask here first. */
export async function assertNoQueuedEdit(h: AccountHandle, entryId: string): Promise<void> {
  if ((await entryOps(h, entryId)).some((op) => op.kind === "update")) throw new Error(THEIRS);
}

/**
 * The revision an Undo deletes: the one this action made, never a later one (JG-004). An edit the
 * person made since, still waiting to send or already mirrored, makes the meal theirs.
 */
async function madeRev(h: AccountHandle, entryId: string, known: number | null): Promise<number> {
  const made = known ?? 1; // a queued entry is created at revision 1
  const ops = await entryOps(h, entryId);
  const row = await getRow(h, "log_entries", entryId) as Row | undefined;
  if (ops.some((op) => op.kind === "update") || (typeof row?.rev === "number" && row.rev > made)) {
    throw new Error(THEIRS);
  }
  // The same bar the note path uses: a revision beside items that name no food is not a base.
  if (known === null && !ops.some((op) => op.kind === "create") && !isCompleteEntryRow(row)) {
    throw new Error("That meal is not ready to undo yet.");
  }
  return made;
}

export async function undoLog(token: Extract<UndoToken, { kind: "log_meal" }>): Promise<void> {
  const h = accountHandle();
  await inEntryTurn(h, token.entryId, async () => {
    const clientTs = new Date().toISOString();
    const baseRev = await madeRev(h, token.entryId, token.baseRev);
    await enqueue(h, {
      op_id: crypto.randomUUID(), entity: "log_entries", entity_id: token.entryId,
      kind: "delete", base_rev: baseRev, payload: {}, client_ts: clientTs,
      // JG-020: refused at that revision, it is dropped and the meal comes back, never aimed at a later one.
      exact_rev: true,
    });
    assertCurrent(h);
    removeExtra(token.date, token.entryId);
  });
}
