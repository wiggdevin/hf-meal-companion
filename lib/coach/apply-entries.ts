"use client";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { withAccount } from "@/lib/device/account-supabase";
import type { CoachAction } from "@/lib/coach/actions";
import { deferredKey, editDeferred, readDeferred, type DeferredEdits, type DeferredPickedCommit } from "@/lib/log/deferred-store";
import { isCompleteEntryRow, serverFields } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { standInAgain, stoodForMeal, unlogEntry } from "@/lib/log/plan-again";
import { joinCommit } from "@/lib/log/live-commits";
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { announceLog } from "@/lib/log/pending";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import { addExtra, getDay, loadStore, updateExtra } from "@/lib/store";
import { allOps, getRow, putMeta, type QueuePrecondition } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { isWaitingSave, latestQueued, retryStaleRead, unchangedSince } from "@/lib/sync/row-queue";
import { browserClient } from "@/lib/supabase/client";
import type { LoggedFood, LoggedItem, SlotId } from "@/lib/types";
import { instantAt, revisionRef, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";

const SLOTS: readonly string[] = ["coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate", "snack"];
type StoredItem = { portionId?: number | null; wasEdited?: boolean };
type EntryWire = { slot: SlotId | "snack"; title?: string | null; items: Map<string, StoredItem> };

function dateOf(entryId: string): { date: string; entry: LoggedFood } | null {
  for (const [date, day] of Object.entries(loadStore().days)) {
    const entry = day.extras?.find((extra) => extra.id === entryId);
    if (entry) return { date, entry };
  }
  return null;
}
function perUnitOf(snapshot: LoggedItem["snapshot"]): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const [code, v] of Object.entries(snapshot ?? {})) {
    const exact = v?.basis === "per_unit" ? v.per_unit : undefined;
    if (typeof exact === "number" && Number.isFinite(exact) && exact >= 0) out[code] = exact;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
const originals = (entry: LoggedFood, wire: EntryWire) => ({
  slot: wire.slot, eatenAt: entry.at, ...(wire.title !== undefined ? { title: wire.title } : {}),
  items: (entry.items ?? []).map((item) => {
    const base = { foodRefId: item.food_ref_id, name: item.name, qty: item.qty, unit: item.unit, ...(wire.items.get(item.id) ?? {}) };
    const rev = (item as { food_revision_id?: unknown }).food_revision_id;
    return item.grams === null
      ? { ...base, grams: null, revisionId: null, perUnit: perUnitOf(item.snapshot) }
      : { ...base, grams: item.grams, revisionId: typeof rev === "number" ? rev : null };
  }),
});
const asSlot = (v: unknown) => (typeof v === "string" && SLOTS.includes(v) ? (v as SlotId | "snack") : null);
const titleOf = (row: Record<string, unknown>) =>
  typeof row.title === "string" ? (row.title.trim() ? row.title : null) : row.title === null ? null : undefined;
const storedItems = (row: Record<string, unknown>): Map<string, StoredItem> =>
  new Map((Array.isArray(row.items) ? (row.items as Record<string, unknown>[]) : []).flatMap((item) =>
    typeof item?.id !== "string" ? [] : [[item.id, {
      ...(typeof item.portion_id === "number" || item.portion_id === null ? { portionId: item.portion_id } : {}),
      ...(typeof item.was_edited === "boolean" ? { wasEdited: item.was_edited } : {}),
    }]]));

/** Read slot, title and item portions from queued ops or mirror BEFORE deletion removes them. */
async function wireOfEntry(h: AccountHandle, entryId: string, entry: LoggedFood): Promise<EntryWire> {
  const rows: Record<string, unknown>[] = [];
  const read = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { rethrowAccountChanged(e); } };
  await read(async () => {
    const q = (await allOps(h)).filter((op) => op.entity === "log_entries" && op.entity_id === entryId && (op.kind === "create" || op.kind === "update")).sort((a, b) => b.seq - a.seq)[0];
    if (q?.payload && typeof q.payload === "object") rows.push(q.payload as Record<string, unknown>);
  });
  await read(async () => {
    const row = await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined;
    if (row) rows.push(row);
  });
  return {
    slot: rows.map((r) => asSlot(r.slot)).find((v) => v !== null) ?? "snack",
    title: rows.length > 0 ? rows.map(titleOf).find((v) => v !== undefined) : entry.name,
    items: rows.map(storedItems).find((m) => m.size > 0) ?? new Map<string, StoredItem>(),
  };
}

/** The waiting record, unless the server has the entry: a record can outlive the send, and the row is right then. */
async function stillWaiting(h: AccountHandle, entryId: string): Promise<DeferredPickedCommit | undefined> {
  const held = await readDeferred(h, entryId);
  if (!held || held.done) return undefined;
  return typeof (await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined)?.rev === "number" ? undefined : held;
}

export async function applyDeleteEntry(action: Extract<CoachAction, { kind: "delete_entry" }>, ctx: ApplyContext): Promise<ApplyResult> {
  const h = ctx.account ?? accountHandle(), found = dateOf(action.entryId);
  if (!found) return { status: "failed", reason: "That entry is not on this phone." };
  const wire = await wireOfEntry(h, action.entryId, found.entry);
  const stoodFor = wire.slot === "snack" ? undefined : stoodForMeal(getDay(found.date), wire.slot);
  let waiting: DeferredPickedCommit | undefined;
  try { waiting = await stillWaiting(h, action.entryId); } catch (e) { rethrowAccountChanged(e); }
  await unlogEntry(found.date, action.entryId, h);
  return { status: "applied", token: { kind: "delete_entry", date: found.date, entry: { ...found.entry, tz: ctx.tz }, ...originals(found.entry, wire), ...(stoodFor ? { stoodFor } : {}), ...(waiting ? { waiting } : {}) } };
}
/** A new entry and item ids: a send that was under way may still deliver the old ones, and their delete is kept. */
async function waitAgain(h: AccountHandle, date: string, entry: LoggedFood, held: DeferredPickedCommit): Promise<void> {
  if (held.userId !== h.userId) throw new Error("That entry cannot be put back.");
  const entryId = crypto.randomUUID(), ids = new Map<string, string>();
  const fresh = (id: string) => ids.get(id) ?? ids.set(id, crypto.randomUUID()).get(id)!;
  const card = (c: LoggedFood): LoggedFood => ({ ...c, ...(c.items ? { items: c.items.map((i) => ({ ...i, id: fresh(i.id) })) } : {}) });
  const picks = held.picks.map((p) => (p.source === "catalog" ? { ...p, itemId: fresh(p.itemId), card: card(p.card) } : p));
  const back = { ...card(entry), id: entryId };
  await putMeta(h, deferredKey(entryId), { ...held, entryId, picks, card: back, sending: undefined, attempts: 0, nextAttemptAt: 0 });
  assertCurrent(h); addExtra(date, back); announceLog();
}
export async function undoDeleteEntry(token: Extract<UndoToken, { kind: "delete_entry" }>): Promise<UndoOutcome> {
  const h = accountHandle(), entry = token.entry;
  if (token.waiting) {
    await waitAgain(h, token.date, entry, token.waiting);
    if (token.stoodFor) await standInAgain(h, token.date, token.stoodFor).catch(rethrowAccountChanged);
    return;
  }
  if (token.items.length === 0) throw new Error("That entry cannot be put back.");
  const entryId = crypto.randomUUID(), itemIds = token.items.map(() => crypto.randomUUID());
  const request = { ...buildCommitRequest({
    entryId, eatenAt: new Date(token.eatenAt), tz: entry.tz ?? "UTC", slot: token.slot,
    note: entry.note, method: "text", ...(token.title !== undefined ? { title: token.title } : {}),
    items: token.items.map((item, i) => ({
      id: itemIds[i], foodRefId: item.foodRefId, portionId: item.portionId ?? null,
      ...(item.wasEdited !== undefined ? { wasEdited: item.wasEdited } : {}),
      ...(item.grams === null
        ? { revision: { revision_id: null }, grams: null, qty: item.qty ?? 1, unit: item.unit ?? "each", ...(item.perUnit ? { perUnit: item.perUnit } : {}) }
        : { revision: revisionRef(item.revisionId), grams: item.grams, qty: item.qty ?? item.grams, unit: item.unit ?? "g" }),
    })),
  }), local_date: token.date };
  const result = await commitLogEntry(request, { account: h });
  if (result.status !== "ok" && result.status !== "queued") throw new Error("That entry did not come back.");
  assertCurrent(h);
  addExtra(token.date, { ...entry, id: entryId, at: token.eatenAt, items: (entry.items ?? []).map((item, i) => ({ ...item, id: itemIds[i] })) });
  // The log is back already: a second try would log it twice.
  if (token.stoodFor) await standInAgain(h, token.date, token.stoodFor).catch(rethrowAccountChanged);
  return commitNutritionUnchecked(result) ? { nutritionUnchecked: true } : undefined;
}

async function completeRow(h: AccountHandle, entryId: string, entry: LoggedFood, moved: DeferredEdits):
  Promise<{ row: Record<string, unknown> | null; unchanged: QueuePrecondition }> {
  await joinCommit(entryId);
  const pending = latestQueued(await allOps(h), "log_entries", entryId);
  if (pending?.kind === "delete") throw new Error("This entry has been removed.");
  const mirrored = await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined;
  let row = pending ? { ...pending.payload, rev: (pending.base_rev ?? 0) + 1 } : mirrored;
  if (!row && !await editDeferred(h, entryId, moved) && entry.items?.some((item) => !item.food_ref_id.startsWith("local:"))) {
    const result = await withAccount(h, () => browserClient().from("log_entries").select("*, items:log_items(*)").eq("id", entryId).maybeSingle());
    if (result.error || !result.data) throw new Error("Could not load the entry to move it.");
    row = result.data as Record<string, unknown>;
  }
  if (row && !isCompleteEntryRow(row) && !isWaitingSave(pending)) throw new Error("The entry is not ready for editing.");
  return { row: row ?? null, unchanged: unchangedSince("log_entries", entryId, pending, mirrored?.rev) };
}
const entryHere = (date: string, entryId: string): LoggedFood => {
  const entry = getDay(date)?.extras?.find((extra) => extra.id === entryId);
  if (!entry) throw new Error("That entry is not on this phone.");
  return entry;
};
const MOVED_SINCE = "That meal has another time since, so Undo left it alone.";
/** `undo` marks an Undo of a coach move; `from` is the time that move set, when the receipt says it. */
async function queueMove(h: AccountHandle, entryId: string, date: string, patch: Record<string, unknown>, atIso: string, undo?: { from?: string }) {
  await inEntryTurn(h, entryId, () => retryStaleRead(async () => {
    const { row, unchanged } = await completeRow(h, entryId, entryHere(date, entryId), { at: atIso, ...(typeof patch.tz === "string" ? { tz: patch.tz } : {}) });
    if (!row) return;
    if (undo?.from && typeof row.eaten_at === "string" && Date.parse(row.eaten_at) !== Date.parse(undo.from)) throw new Error(MOVED_SINCE);
    const rev = row.rev as number, payload = { ...serverFields(row), id: entryId, ...patch };
    await enqueueWithRow(h, { ...payload, rev: rev + 1 }, {
      op_id: crypto.randomUUID(), entity: "log_entries", entity_id: entryId,
      kind: "update", base_rev: rev, payload, client_ts: new Date().toISOString(), ...(undo ? { undo: true as const } : {}),
      note_base: typeof row.note === "string" && row.note.trim() ? row.note.trim() : null,
      base_fields: Object.fromEntries(["eaten_at", "local_date", "tz"].map((f) => [f, row[f] ?? null])),
    }, Date.now(), unchanged);
  }));
  assertCurrent(h); updateExtra(date, entryId, { at: atIso });
}
export async function retime(h: AccountHandle, entryId: string, date: string, at: string, tz: string): Promise<void> {
  const eatenAt = instantAt(date, at, tz);
  if (!eatenAt) throw new Error(`${at} is not a time on ${date}.`);
  const iso = eatenAt.toISOString();
  await queueMove(h, entryId, date, { eaten_at: iso, local_date: date, tz }, iso);
}
/** The zone the entry is in now: of its waiting record, its queued write or its row, in that order. */
async function zoneOf(h: AccountHandle, entryId: string): Promise<string | undefined> {
  try {
    const held = await stillWaiting(h, entryId);
    if (held) return held.edits?.tz ?? held.tz;
    const tz = latestQueued(await allOps(h), "log_entries", entryId)?.payload.tz
      ?? (await getRow(h, "log_entries", entryId) as Record<string, unknown> | undefined)?.tz;
    return typeof tz === "string" ? tz : undefined;
  } catch (e) { rethrowAccountChanged(e); return undefined; }
}
export async function applyMoveEntry(action: Extract<CoachAction, { kind: "move_entry" }>, ctx: ApplyContext): Promise<ApplyResult> {
  const h = ctx.account ?? accountHandle(), found = dateOf(action.entryId);
  if (!found) return { status: "failed", reason: "That entry is not on this phone." };
  const previousTz = await zoneOf(h, action.entryId);
  await retime(h, action.entryId, found.date, action.at, ctx.tz);
  return { status: "applied", token: { kind: "move_entry", date: found.date, entryId: action.entryId, previousAt: found.entry.at,
    movedTo: entryHere(found.date, action.entryId).at, ...(previousTz ? { previousTz } : {}) } };
}
export async function undoMoveEntry(token: Extract<UndoToken, { kind: "move_entry" }>): Promise<void> {
  // An older receipt does not say which time the coach set.
  if (token.movedTo && Date.parse(entryHere(token.date, token.entryId).at) !== Date.parse(token.movedTo)) {
    throw new Error(MOVED_SINCE);
  }
  const zone = token.previousTz ? { tz: token.previousTz, local_date: token.date } : {};
  await queueMove(accountHandle(), token.entryId, token.date, { eaten_at: token.previousAt, ...zone }, new Date(token.previousAt).toISOString(), { from: token.movedTo });
}
