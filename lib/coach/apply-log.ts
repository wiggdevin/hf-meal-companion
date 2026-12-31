"use client";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import { resolveDay } from "@/lib/resolve";
import { addExtra, loadStore, removeExtra } from "@/lib/store";
import { isCompleteEntryRow } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { mealAgain, standInAgain } from "@/lib/log/plan-again";
import { allOps, getRow } from "@/lib/sync/idb";
import { priorEntry, replayedEntry, replayId, showStoredEntry, type Row } from "@/lib/coach/replay";
import { enqueue } from "@/lib/sync/outbox";
import type { FoodComponent, LoggedFood } from "@/lib/types";
import { alreadyDone, componentsFor, dateInZone, instantAt, revisionRef, round1, sum, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoToken } from "@/lib/coach/apply-shared";

type LogAction = Extract<CoachAction, { kind: "log_meal" }>;
const REMOVED: ApplyResult = { status: "failed", reason: "You removed this meal after it was logged. Ask for it again to log it." };
const UNREAD: ApplyResult = { status: "failed", reason: "Could not check if this meal is still in your log. Try again." };
const THEIRS = "You changed this meal since, so Undo left it alone.";
const localExtra = (action: LogAction, entryId: string, itemIds: string[], eatenAt: Date, title: string, components: FoodComponent[]): LoggedFood => ({
  id: entryId, foodId: "meal", name: title, slot: action.slot, qty: 1, grams: round1(action.items.reduce((t, i) => t + i.grams, 0)),
  portionLabel: `${action.items.length} item${action.items.length === 1 ? "" : "s"}`,
  macros: sum(components), flags: action.flagged.length ? action.flagged : undefined, note: action.note?.trim() || undefined, at: eatenAt.toISOString(),
  items: action.items.map((item, i) => ({
    id: itemIds[i], seq: i + 1, food_ref_id: item.foodRefId, grams: item.grams, qty: item.grams,
    unit: "g", snapshot: {}, foodId: item.foodRefId, name: item.name, portionLabel: `${item.grams} g`, macros: components[i].macros,
  })),
});
function eatenAtFor(action: LogAction, ctx: ApplyContext): Date | null {
  const now = ctx.now ?? new Date();
  if (action.at) return instantAt(action.date, action.at, ctx.tz);
  let time: string | undefined;
  if (action.slot !== "snack") { try { time = resolveDay(loadStore(), action.date).slots.find((s) => s.slot === action.slot)?.time; } catch { /* fallback */ } }
  if (time ??= action.askedAt) return instantAt(action.date, time, ctx.tz);
  return dateInZone(now, ctx.tz) === action.date ? now : action.slot === "snack" ? instantAt(action.date, "12:00", ctx.tz) : null;
}

async function saveLog(action: LogAction, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const h = ctx.account ?? accountHandle(), title = action.title ? sanitizeMealTitle(action.title) : deriveMealTitle(action.items);
  if (!title) return { status: "failed", reason: "That meal needs a dish name." };
  const eatenAt = eatenAtFor(action, ctx);
  if (!eatenAt) return { status: "failed", reason: `No planned time was found for ${action.slot}.` };
  const lines = componentsFor(action.items);
  if (!lines.ok) return { status: "failed", reason: lines.reason };
  const entryId = await replayId(h, action), itemIds = await Promise.all(action.items.map((_, i) => replayId(h, action, `item:${i}`)));
  const card = localExtra(action, entryId, itemIds, eatenAt, title, lines.components);
  const already = (row: Row): ApplyResult | AlreadyDone => {
    showStoredEntry(h, action.date, card, row);
    return row.rev !== 1 ? alreadyDone() : { status: "applied", token: { kind: "log_meal", entryId, date: action.date, baseRev: 1, eatenAt: eatenAt.toISOString() } };
  };
  const prior = await priorEntry(h, entryId);
  if (prior) return prior === "removed" ? REMOVED : already(prior);
  const request = { ...buildCommitRequest({
    entryId, eatenAt, tz: ctx.tz, slot: action.slot, note: action.note, title, method: "text",
    items: action.items.map((item, i) => ({ id: itemIds[i], foodRefId: item.foodRefId, revision: revisionRef(item.catalogFoodRevisionId), grams: item.grams, qty: item.grams, unit: "g", portionId: null })),
  }), local_date: action.date };
  const result = await commitLogEntry(request, { fetchImpl: ctx.fetchImpl, account: h });
  if (["discarded", "deleted", "gone"].includes(result.status)) return REMOVED;
  if (result.status === "ok" && result.replayed) { const stored = await replayedEntry(h, entryId); return stored === "removed" ? REMOVED : stored ? already(stored) : UNREAD; }
  if (result.status !== "ok" && result.status !== "queued") return { status: "failed", reason: `The meal did not save (${result.status.replace(/_/g, " ")}).` };
  assertCurrent(h);
  if (!loadStore().days?.[action.date]?.extras?.some((e) => e.id === entryId)) addExtra(action.date, card);
  return {
    status: "applied", token: { kind: "log_meal", date: action.date, entryId, baseRev: result.status === "ok" ? result.rev : null, eatenAt: eatenAt.toISOString() },
    ...(commitNutritionUnchecked(result) ? { nutritionUnchecked: true as const } : {}),
  };
}
/** When the same answer deleted a wrong log of this meal, this one stands for the plan now, as that one did. */
export async function applyLog(action: LogAction, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const done = await saveLog(action, ctx), was = ctx.deleted?.find((d) => d.date === action.date && d.stoodFor?.slot === action.slot)?.stoodFor;
  // The log is saved, so a slot that changed since only stays as it is.
  if (done.status === "applied" && was) await standInAgain(ctx.account ?? accountHandle(), action.date, was).catch(rethrowAccountChanged);
  return done;
}
const entryOps = async (h: AccountHandle, entryId: string) => (await allOps(h)).filter((op) => op.entity === "log_entries" && op.entity_id === entryId);
export async function assertNoQueuedEdit(h: AccountHandle, entryId: string): Promise<void> {
  if ((await entryOps(h, entryId)).some((op) => op.kind === "update")) throw new Error(THEIRS);
}
async function madeRev(h: AccountHandle, entryId: string, known: number | null): Promise<number> {
  const made = known ?? 1, ops = await entryOps(h, entryId), row = await getRow(h, "log_entries", entryId) as Row | undefined;
  if (ops.some((op) => op.kind === "update") || (typeof row?.rev === "number" && row.rev > made)) throw new Error(THEIRS);
  if (known === null && !ops.some((op) => op.kind === "create") && !isCompleteEntryRow(row)) throw new Error("That meal is not ready to undo yet.");
  return made;
}
/** `first` runs once it is sure that the log can be taken back. */
export async function undoLog(token: Extract<UndoToken, { kind: "log_meal" }>, first?: () => Promise<void>): Promise<void> {
  const h = accountHandle();
  await inEntryTurn(h, token.entryId, async () => {
    const baseRev = await madeRev(h, token.entryId, token.baseRev);
    await first?.();
    await enqueue(h, { op_id: crypto.randomUUID(), entity: "log_entries", entity_id: token.entryId, kind: "delete", base_rev: baseRev, payload: {}, client_ts: new Date().toISOString(), exact_rev: true });
    assertCurrent(h); const slot = loadStore().days?.[token.date]?.extras?.find((e) => e.id === token.entryId)?.slot;
    removeExtra(token.date, token.entryId); await mealAgain(h, token.date, slot);
  });
}
