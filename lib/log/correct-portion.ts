/** Online-only in-place gram correction of one food of a synced entry, under its entry turn. */
import { accountFetch, accountJson, assertCurrent, isCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { MAX_CAPTURE_GRAMS } from "@/lib/capture/quantity";
import { findCard } from "@/lib/log/card-find";
import { logCommitRequestSchema, type LogCommitRequest, type LogCommitResponse } from "@/lib/log/contract";
import { isCompleteEntryRow, isCompleteItem, serverFields } from "@/lib/log/entry-row";
import { inEntryTurn } from "@/lib/log/entry-turn";
import { acquireCommitLock, isCommitting } from "@/lib/log/live-commits";
import { amountLabel, entryMass } from "@/lib/log/mass";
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
const METHODS: readonly unknown[] = ["search", "plan", "text", "barcode"];
export type NotSentReason = "offline" | "busy" | "note_waiting" | "not_synced" | "changed_here" | "unsupported" | "amount";
export type CorrectionOutcome =
  | { status: "corrected"; grams: number } | { status: "unchanged" } | { status: "changed_elsewhere"; grams: number | null }
  | { status: "removed" | "stale_food" | "refused" | "unconfirmed" } | { status: "not_sent"; reason: NotSentReason };
/** How an amount is written: "2 × slice". */
export type PortionWords = { qty: number; unit: string; portionId: number | null; wasEdited: boolean; label: string };
/** `foods` is how many foods the entry has: without it, one. `words` writes the new amount as Undo needs it: without them, in grams. */
export type ShownPortion = { entryId: string; date: string; item: LoggedItem; foods?: number; words?: PortionWords };

const same = (a: unknown, b: number) => typeof a === "number" && Math.abs(a - b) < 0.001;
const notSent = (reason: NotSentReason): CorrectionOutcome => ({ status: "not_sent", reason });
const mirrored = async (h: AccountHandle, entryId: string): Promise<Row | undefined> => {
  try { return (await getRow(h, "log_entries", entryId)) as Row | undefined; } catch (e) { rethrowAccountChanged(e); return undefined; }
};
const sameFood = (row: Row | undefined, { item: shown, foods = 1 }: Pick<ShownPortion, "item" | "foods">): Row | null => {
  const items = Array.isArray(row?.items) ? (row.items as Row[]) : [];
  const item = items.length === foods ? items.find((i) => i.id === shown.id) : undefined;
  return item && item.food_ref_id === shown.food_ref_id ? item : null;
};
const cardHolds = (card: LoggedFood, grams: number) =>
  typeof card.grams !== "number" || Math.abs(card.grams - grams) < 0.05 || (card.foodId === "meal" && card.grams === Math.round(grams));
const answersFor = (body: unknown, shown: ShownPortion): body is LogCommitResponse => {
  const a = body as Partial<LogCommitResponse> | null;
  return a?.status === "ok" && a.entry_id === shown.entryId && typeof a.rev === "number" && sameFood(a as Row, shown) !== null && (a.items ?? []).every(isCompleteItem);
};

export const correctableItem = (entry: LoggedFood): LoggedItem | null => {
  const item = entry.items?.length === 1 ? entry.items[0] : null;
  return item && canLogAgain(entry) && !entry.nutritionPartial && Object.keys(item.snapshot ?? {}).length > 0 ? item : null;
};

/** One food of an entry, as a correction needs it. Null when the entry cannot be corrected in place. */
export const correctableFood = (entry: LoggedFood, itemId: string): Required<Pick<ShownPortion, "item" | "foods">> | null => {
  const item = entry.items?.find((i) => i.id === itemId);
  return item && canLogAgain(entry) && !entry.nutritionPartial && Object.keys(item.snapshot ?? {}).length > 0 ? { item, foods: entry.items!.length } : null;
};

export function parseGrams(text: string): number | null {
  const clean = text.trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d)?$/.test(clean)) return null;
  const grams = Number(clean);
  return grams > 0 && grams <= MAX_CAPTURE_GRAMS ? grams : null;
}

/** A food that can be sent again as it is stored. */
function canSendAgain(item: Row): boolean {
  if (typeof item.food_revision_id !== "number") {
    const values = item.snapshot && typeof item.snapshot === "object" ? Object.values(item.snapshot) : [];
    if (item.food_revision_id !== null || !values.length || !values.every((v) => v?.source === "user" && v.basis === "per_100g")) return false;
  }
  return typeof item.grams === "number" && (item.nutrition_partial ?? null) === null && (item.recipe_rev ?? null) === null;
}
const itemOf = (item: Row, over: Row) => ({
  id: item.id, seq: item.seq, food_ref_id: item.food_ref_id, food_revision_id: item.food_revision_id, ...over, ...(typeof item.confidence === "number" ? { confidence: item.confidence } : {}),
});

function requestFrom(row: Row, shown: ShownPortion, grams: number): LogCommitRequest | null {
  const { words } = shown, item = sameFood(row, shown);
  if (!item || !isCompleteEntryRow(row) || row.local_date !== shown.date || !METHODS.includes(row.method) || (row.media_ref ?? null) !== null || !("note" in row)) return null;
  const items = row.items as Row[];
  if (!items.every(canSendAgain)) return null;
  const now = words ? { qty: words.qty, unit: words.unit, portion_id: words.portionId, was_edited: words.wasEdited } : { qty: grams, unit: "g", portion_id: null, was_edited: true };
  const request = {
    entry_id: shown.entryId, base_rev: row.rev, eaten_at: row.eaten_at, tz: row.tz, local_date: row.local_date, slot: row.slot, method: row.method,
    ...(row.title === undefined ? {} : { title: row.title }), ...(row.note === null ? {} : { note: row.note }),
    items: items.map((held) => itemOf(held, held === item ? { grams, ...now }
      : { grams: held.grams, qty: held.qty, unit: held.unit, portion_id: held.portion_id ?? null, was_edited: held.was_edited === true })),
  };
  return logCommitRequestSchema.safeParse(request).success ? (request as LogCommitRequest) : null;
}

export const canCorrect = async (h: AccountHandle, shown: ShownPortion) => {
  const row = await mirrored(h, shown.entryId);
  return row !== undefined && typeof shown.item.grams === "number" && requestFrom(row, shown, shown.item.grams) !== null;
};

async function patchCard(h: AccountHandle, shown: ShownPortion): Promise<void> {
  const row = await mirrored(h, shown.entryId);
  const item = sameFood(row, shown);
  if (!row || !item) return;
  const queued = await hasQueuedOp(h, shown.entryId);
  if (await isDeleted(h, shown.entryId)) return;
  assertCurrent(h);
  const found = findCard(loadStore().days, shown.entryId);
  if (!found || !canPatchCard(row.rev as number, found.card.rev ?? null, null) || ((shown.foods ?? 1) === 1 && same(item.grams, shown.item.grams ?? NaN) && cardHolds(found.card, item.grams as number))) return;
  const patch = entryPatchFromRow(found.card, row);
  if (queued !== false) { delete patch.note; delete patch.at; }
  const held = patch.items?.find((i) => i.id === shown.item.id);
  if (!held) return;
  const [portionLabel, macros] = [shown.words?.label ?? amountLabel(held), snapshotMacros([held]) ?? held.macros];
  if (patch.items!.length > 1) {
    const items = patch.items!.map((i) => (i === held ? { ...held, portionLabel, macros } : i)), all = snapshotMacros(items);
    updateExtra(found.date, shown.entryId, { ...patch, items, ...(all ? { macros: all } : {}), grams: Math.round(entryMass(items).grams) }); return;
  }
  updateExtra(found.date, shown.entryId, { ...patch, items: [{ ...held, portionLabel, macros }], portionLabel, macros, qty: held.qty, grams: held.grams ?? found.card.grams });
}

export const settleCardAmount = (h: AccountHandle, shown: ShownPortion) =>
  inEntryTurn(h, shown.entryId, async () => {
    const row = await mirrored(h, shown.entryId);
    assertCurrent(h);
    if (row && findCard(loadStore().days, shown.entryId)?.card.rev === row.rev) await patchCard(h, shown);
  });

async function readBack(h: AccountHandle, shown: ShownPortion, base: number, grams: number, otherwise: CorrectionOutcome): Promise<CorrectionOutcome> {
  if ((await reconcileFromServer(h, shown.entryId, h.userId)) === "deleted" || (await isDeleted(h, shown.entryId))) return { status: "removed" };
  await patchCard(h, shown);
  const row = await mirrored(h, shown.entryId);
  if (typeof row?.rev !== "number" || row.rev <= base) return otherwise;
  const item = sameFood(row, shown);
  return item && same(item.grams, grams) && otherwise.status !== "changed_elsewhere"
    ? { status: "corrected", grams } : { status: "changed_elsewhere", grams: typeof item?.grams === "number" ? item.grams : null };
}

async function submitCorrection(h: AccountHandle, shown: ShownPortion, row: Row, request: LogCommitRequest, grams: number): Promise<CorrectionOutcome> {
  const unclear = () => readBack(h, shown, row.rev as number, grams, { status: "unconfirmed" });
  let [status, body]: [number, unknown] = [0, null];
  try {
    const res = await accountFetch(h, "/api/log/commit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) }, { budget: "commit" });
    status = res.status;
    body = await accountJson<unknown>(h, res).catch((e) => { rethrowAccountChanged(e); return null; });
  } catch (e) { rethrowAccountChanged(e); return unclear(); }
  if (status >= 500 || status === 408) return unclear();
  if (status >= 200 && status < 300) {
    if (answersFor(body, shown) && body.replayed !== true) {
      const held = await mirrored(h, body.entry_id);
      if (!(typeof held?.rev === "number" && held.rev >= body.rev) && !(await isDeleted(h, body.entry_id))) {
        try {
          await putRow(h, "log_entries", body.entry_id, { ...serverFields(row), rev: body.rev, items: body.items });
          if (await isDeleted(h, body.entry_id)) await deleteRow(h, "log_entries", body.entry_id);
        } catch (e) { rethrowAccountChanged(e); console.warn("Could not store the corrected entry."); }
      }
    }
    return unclear();
  }
  const refusal = (body as { status?: unknown } | null)?.status;
  if (refusal === "conflict") return readBack(h, shown, row.rev as number, grams, { status: "changed_elsewhere", grams: null });
  if (refusal === "deleted" || refusal === "gone") { await reconcileFromServer(h, shown.entryId, h.userId); return { status: "removed" }; }
  return { status: refusal === "stale_revision" ? "stale_food" : "refused" };
}

export async function correctPortion(h: AccountHandle, shown: ShownPortion, grams: number): Promise<CorrectionOutcome> {
  if (parseGrams(String(grams)) === null) return notSent("amount");
  if (same(shown.item.grams, grams)) return { status: "unchanged" };
  assertCurrent(h);
  if (navigator.onLine === false) return notSent("offline");
  for (let pass = 0; pass < 2; pass += 1) {
    if ((await hasQueuedOp(h, shown.entryId)) === false && !(await recordFor(h, shown.entryId))) break;
    try { await syncOnce(h); } catch (e) { rethrowAccountChanged(e); return notSent("note_waiting"); }
  }
  if ((await hasQueuedOp(h, shown.entryId)) !== false) return notSent("note_waiting");
  try {
    return await inEntryTurn(h, shown.entryId, async () => {
      if (await isCommitting(shown.entryId)) return notSent("busy");
      const release = await acquireCommitLock(shown.entryId);
      if (release === null) return notSent("busy");
      try {
        if (await isDeleted(h, shown.entryId)) return { status: "removed" };
        if ((await hasQueuedOp(h, shown.entryId)) !== false) return notSent("note_waiting");
        if (await recordFor(h, shown.entryId)) return notSent("not_synced");
        const row = await mirrored(h, shown.entryId);
        if (!row) return notSent("not_synced");
        const item = sameFood(row, shown);
        if (!item || !same(item.grams, shown.item.grams ?? NaN)) { await patchCard(h, shown); return notSent("changed_here"); }
        const request = requestFrom(row, shown, grams);
        if (!request) return notSent("unsupported");
        return navigator.onLine === false ? notSent("offline") : await submitCorrection(h, shown, row, request, grams);
      } finally { release(); }
    });
  } catch (e) {
    rethrowAccountChanged(e);
    if (!isCurrent(h)) throw e;
    console.warn("Could not finish the correction.");
    return { status: "unconfirmed" };
  }
}
