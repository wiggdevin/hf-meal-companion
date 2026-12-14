/**
 * Correct the grams of one logged food, in place: the same entry and item, at the next revision.
 *
 * Local Craft demo only (`portionCorrectionOn`), and online only. The request goes through
 * `POST /api/log/commit` as an edit at the mirrored `base_rev`. It is never queued: the outbox
 * rebases a NOTE onto a moved entry, and an amount sent that way could land on one the user never
 * saw. An unclear answer is read back, and is reported as not confirmed when the read cannot say.
 *
 * The whole exchange holds the entry's turn (lib/log/entry-turn.ts), so a note saved right behind
 * it is built on the corrected row.
 */
import {
  accountFetch, accountJson, assertCurrent, isCurrent, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";
import { MAX_CAPTURE_GRAMS } from "@/lib/capture/quantity";
import { findCard } from "@/lib/log/card-find";
import { logCommitRequestSchema, type LogCommitRequest, type LogCommitResponse } from "@/lib/log/contract";
import { isCompleteEntryRow, isCompleteItem, serverFields } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { acquireCommitLock, isCommitting } from "@/lib/log/live-commits";
import { amountLabel } from "@/lib/log/mass";
import { isDeleted, recordFor } from "@/lib/log/pending";
import { hasQueuedOp } from "@/lib/log/queued-ops";
import { canLogAgain } from "@/lib/log/recent-meals";
import { canPatchCard, entryPatchFromRow, reconcileFromServer } from "@/lib/log/reconcile";
import { snapshotMacros } from "@/lib/plan/entry-macros";
import { loadStore, updateExtra } from "@/lib/store";
import { syncOnce } from "@/lib/sync/client";
import { deleteRow, getRow, putRow } from "@/lib/sync/idb";
import type { LoggedFood, LoggedItem } from "@/lib/types";

type Row = Record<string, unknown>;

/** Methods whose entry is fully described by its row: no draft, photo or label food behind it. */
const METHODS: readonly unknown[] = ["search", "plan", "text", "barcode"];

export type NotSentReason =
  "off" | "offline" | "busy" | "note_waiting" | "not_synced" | "changed_here" | "unsupported" | "amount";

export type CorrectionOutcome =
  | { status: "corrected"; grams: number }
  | { status: "unchanged" }
  /** The entry moved first: another device, or an earlier try of ours. `grams`: what it holds now, null when unread. */
  | { status: "changed_elsewhere"; grams: number | null }
  | { status: "removed" }
  | { status: "stale_food" }
  | { status: "refused" }
  /** Sent, with no answer that settles it. */
  | { status: "unconfirmed" }
  /** Nothing left this phone. */
  | { status: "not_sent"; reason: NotSentReason };

/** The amount the user was looking at when they pressed the button. */
export type ShownPortion = { entryId: string; date: string; item: LoggedItem };

/** Written out in full: Next inlines `NEXT_PUBLIC_*` only from the literal expression. */
export function portionCorrectionOn(): boolean {
  return process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_CRAFT_DEMO === "1";
}

/** The one known-mass food of a synced entry, or null when this entry is not that simple. */
export function correctableItem(entry: LoggedFood): LoggedItem | null {
  const item = entry.items?.length === 1 ? entry.items[0] : null;
  if (!item || !canLogAgain(entry) || entry.nutritionPartial) return null;
  return Object.keys(item.snapshot ?? {}).length > 0 ? item : null;
}

/** Typed grams: more than 0, at most one decimal (a comma counts), within the app's food limit. */
export function parseGrams(text: string): number | null {
  const clean = text.trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d)?$/.test(clean)) return null;
  const grams = Number(clean);
  return grams > 0 && grams <= MAX_CAPTURE_GRAMS ? grams : null;
}

const same = (a: unknown, b: number) => typeof a === "number" && Math.abs(a - b) < 0.001;
const notSent = (reason: NotSentReason): CorrectionOutcome => ({ status: "not_sent", reason });

async function mirrored(h: AccountHandle, entryId: string): Promise<Row | undefined> {
  try {
    return await getRow(h, "log_entries", entryId) as Row | undefined;
  } catch (e) { rethrowAccountChanged(e); return undefined; }
}

/** The row's only item, when it is still the food on screen. */
function sameFood(row: Row | undefined, shown: LoggedItem): Row | null {
  const items = Array.isArray(row?.items) ? row.items as Row[] : [];
  const item = items.length === 1 ? items[0] : null;
  return item && item.id === shown.id && item.food_ref_id === shown.food_ref_id ? item : null;
}

/** The edit, from the stored row alone; null when the row holds something an edit would lose. */
function requestFrom(row: Row, shown: ShownPortion, grams: number): LogCommitRequest | null {
  const item = sameFood(row, shown.item);
  if (!item || !isCompleteEntryRow(row) || row.local_date !== shown.date) return null;
  if (!METHODS.includes(row.method) || (row.media_ref ?? null) !== null || !("note" in row)) return null;
  // Starter foods such as Banana resolve to account foods. They carry a per-100 g
  // user snapshot and a null catalog revision. Never unpin a catalog food.
  if (typeof item.food_revision_id !== "number") {
    if (item.food_revision_id !== null || !item.snapshot || typeof item.snapshot !== "object") return null;
    const values = Object.values(item.snapshot);
    if (!values.length || !values.every(v => v?.source === "user" && v.basis === "per_100g")) return null;
  }
  if ((item.nutrition_partial ?? null) !== null || (item.recipe_rev ?? null) !== null) return null;
  const request = {
    entry_id: shown.entryId, base_rev: row.rev,
    eaten_at: row.eaten_at, tz: row.tz, local_date: row.local_date, slot: row.slot, method: row.method,
    ...(row.title === undefined ? {} : { title: row.title }),
    ...(row.note === null ? {} : { note: row.note }),
    items: [{
      id: item.id, seq: item.seq, food_ref_id: item.food_ref_id,
      food_revision_id: item.food_revision_id,
      // A grams-only amount, as the Log sheet stores one: the old "2 slices" is no longer true.
      grams, qty: grams, unit: "g", portion_id: null,
      was_edited: true,
      ...(typeof item.confidence === "number" ? { confidence: item.confidence } : {}),
    }],
  };
  return logCommitRequestSchema.safeParse(request).success ? request as LogCommitRequest : null;
}

/** May this entry be offered the control? The stored row decides, not the card. */
export async function canCorrect(h: AccountHandle, shown: ShownPortion): Promise<boolean> {
  if (!portionCorrectionOn()) return false;
  const row = await mirrored(h, shown.entryId);
  return row !== undefined && typeof shown.item.grams === "number"
    && requestFrom(row, shown, shown.item.grams) !== null;
}

/** Send what is already queued for this entry. Outside the turn: a drain must not wait on us. */
async function settleFirst(h: AccountHandle, entryId: string): Promise<CorrectionOutcome | null> {
  // Twice at most: the first call may join a pass that began before the note was queued.
  for (let pass = 0; pass < 2; pass += 1) {
    if (await hasQueuedOp(h, entryId) === false && !await recordFor(h, entryId)) return null;
    try { await syncOnce(h); } catch (e) { rethrowAccountChanged(e); return notSent("note_waiting"); }
  }
  return await hasQueuedOp(h, entryId) === false ? null : notSent("note_waiting");
}

/** Does the card's own amount say these grams? A logged meal keeps its total to the whole gram. */
function cardHolds(card: LoggedFood, grams: number): boolean {
  if (typeof card.grams !== "number") return true;
  return Math.abs(card.grams - grams) < 0.05 || (card.foodId === "meal" && card.grams === Math.round(grams));
}

/** The card in the store follows the mirror, words included: the shared patch keeps "100 g". */
async function patchCard(h: AccountHandle, shown: ShownPortion): Promise<void> {
  const row = await mirrored(h, shown.entryId);
  const item = sameFood(row, shown.item);
  if (!row || !item) return;
  const queued = await hasQueuedOp(h, shown.entryId);
  if (await isDeleted(h, shown.entryId)) return;
  assertCurrent(h);
  const found = findCard(loadStore().days, shown.entryId);
  if (!found || !canPatchCard(row.rev as number, found.card.rev ?? null, null)) return;
  // The item and the card's own amount both agree already: the words are the ones it was logged with.
  if (same(item.grams, shown.item.grams ?? NaN) && cardHolds(found.card, item.grams as number)) return;
  const patch = entryPatchFromRow(found.card, row);
  // A note still waiting to go out is the user's, and newer than the row's.
  if (queued !== false) { delete patch.note; delete patch.at; }
  const [held] = patch.items ?? [];
  if (!held) return;
  const portionLabel = amountLabel(held);
  const macros = snapshotMacros([held]) ?? held.macros;
  updateExtra(found.date, shown.entryId, {
    ...patch, items: [{ ...held, portionLabel, macros }],
    portionLabel, macros, qty: held.qty, grams: held.grams ?? found.card.grams,
  });
}

/**
 * An unclear correction can land later, through an ordinary sync. That moves the item's grams and
 * the calories, and leaves the card's own amount and words; opening the entry brings those up too.
 */
export async function settleCardAmount(h: AccountHandle, shown: ShownPortion): Promise<void> {
  if (!portionCorrectionOn()) return;
  await inEntryTurn(h, shown.entryId, async () => {
    const row = await mirrored(h, shown.entryId);
    assertCurrent(h);
    // The same revision only: a newer row is the sync's to bring in, its note included.
    if (row && findCard(loadStore().days, shown.entryId)?.card.rev === row.rev) await patchCard(h, shown);
  });
}

/** The answer's own items, stored before the read-back, so a failed read still leaves them. */
async function storeAnswer(h: AccountHandle, row: Row, answer: LogCommitResponse): Promise<void> {
  const entryId = answer.entry_id;
  const held = await mirrored(h, entryId);
  if (typeof held?.rev === "number" && held.rev >= answer.rev) return;
  if (await isDeleted(h, entryId)) return;
  try {
    await putRow(h, "log_entries", entryId, { ...serverFields(row), rev: answer.rev, items: answer.items });
    // A delete tapped while that write was open has the last word.
    if (await isDeleted(h, entryId)) await deleteRow(h, "log_entries", entryId);
  } catch (e) { rethrowAccountChanged(e); console.warn("Could not store the corrected entry."); }
}

/** Ask the server what the entry holds now, bring the phone up to it, and judge by that alone. */
async function readBack(
  h: AccountHandle, shown: ShownPortion, base: number, grams: number, otherwise: CorrectionOutcome,
): Promise<CorrectionOutcome> {
  const read = await reconcileFromServer(h, shown.entryId, h.userId);
  if (read === "deleted" || await isDeleted(h, shown.entryId)) return { status: "removed" };
  await patchCard(h, shown);
  const row = await mirrored(h, shown.entryId);
  if (typeof row?.rev !== "number" || row.rev <= base) return otherwise;
  const item = sameFood(row, shown.item);
  if (item && same(item.grams, grams) && otherwise.status !== "changed_elsewhere") {
    return { status: "corrected", grams };
  }
  return { status: "changed_elsewhere", grams: typeof item?.grams === "number" ? item.grams : null };
}

/** Is this 2xx the stored entry, holding this one food? */
function answersFor(body: unknown, shown: ShownPortion): body is LogCommitResponse {
  const answer = body as Partial<LogCommitResponse> | null;
  return answer?.status === "ok" && answer.entry_id === shown.entryId && typeof answer.rev === "number"
    && sameFood(answer as Row, shown.item) !== null && (answer.items ?? []).every(isCompleteItem);
}

async function submitCorrection(
  h: AccountHandle, shown: ShownPortion, row: Row, request: LogCommitRequest, grams: number,
): Promise<CorrectionOutcome> {
  const base = row.rev as number;
  const unclear = () => readBack(h, shown, base, grams, { status: "unconfirmed" });
  let status: number;
  let body: unknown;
  try {
    const res = await accountFetch(h, "/api/log/commit", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request),
    }, { budget: "commit" });
    status = res.status;
    body = await accountJson<unknown>(h, res).catch((e) => { rethrowAccountChanged(e); return null; });
  } catch (e) {
    rethrowAccountChanged(e);
    // A dropped connection or a timeout: the server may or may not have it.
    return unclear();
  }
  if (status >= 500 || status === 408) return unclear();
  if (status >= 200 && status < 300) {
    // A replay answers with whatever an earlier try stored, so only the read-back speaks for it.
    if (answersFor(body, shown) && body.replayed !== true) await storeAnswer(h, row, body);
    return unclear();
  }
  const refusal = (body as { status?: unknown } | null)?.status;
  if (refusal === "conflict") {
    return readBack(h, shown, base, grams, { status: "changed_elsewhere", grams: null });
  }
  if (refusal === "deleted" || refusal === "gone") {
    await reconcileFromServer(h, shown.entryId, h.userId);
    return { status: "removed" };
  }
  return { status: refusal === "stale_revision" ? "stale_food" : "refused" };
}

async function inTurn(h: AccountHandle, shown: ShownPortion, grams: number): Promise<CorrectionOutcome> {
  if (await isCommitting(shown.entryId)) return notSent("busy");
  const release = await acquireCommitLock(shown.entryId);
  if (release === null) return notSent("busy");
  try {
    if (await isDeleted(h, shown.entryId)) return { status: "removed" };
    if (await hasQueuedOp(h, shown.entryId) !== false) return notSent("note_waiting");
    if (await recordFor(h, shown.entryId)) return notSent("not_synced");
    const row = await mirrored(h, shown.entryId);
    if (!row) return notSent("not_synced");
    const item = sameFood(row, shown.item);
    if (!item || !same(item.grams, shown.item.grams ?? NaN)) {
      await patchCard(h, shown);
      return notSent("changed_here");
    }
    const request = requestFrom(row, shown, grams);
    if (!request) return notSent("unsupported");
    if (navigator.onLine === false) return notSent("offline");
    return await submitCorrection(h, shown, row, request, grams);
  } finally { release(); }
}

/** Throws `AccountChanged` when the account leaves meanwhile; every other end is an outcome. */
export async function correctPortion(
  h: AccountHandle, shown: ShownPortion, grams: number,
): Promise<CorrectionOutcome> {
  if (!portionCorrectionOn()) return notSent("off");
  if (parseGrams(String(grams)) === null) return notSent("amount");
  if (same(shown.item.grams, grams)) return { status: "unchanged" };
  assertCurrent(h);
  if (navigator.onLine === false) return notSent("offline");
  const blocked = await settleFirst(h, shown.entryId);
  if (blocked) return blocked;
  try {
    return await inEntryTurn(h, shown.entryId, () => inTurn(h, shown, grams));
  } catch (e) {
    rethrowAccountChanged(e);
    if (!isCurrent(h)) throw e;
    // Only the turn itself or this phone's storage can still throw here.
    console.warn("Could not finish the correction.");
    return { status: "unconfirmed" };
  }
}
