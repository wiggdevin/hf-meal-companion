/** Online-only in-place gram correction of foods of a synced entry, under its entry turn. */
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
/** The food as the card shows it, and its new amount: in grams, or in `words` as Undo needs it. */
export type AmountChange = { item: LoggedItem; grams: number; words?: PortionWords };
/** `foods` is how many foods the entry has. The ones that do not change are sent again as they are. */
export type ShownAmounts = { entryId: string; date: string; foods: number; changes: AmountChange[] };
export type ShownPortion = { entryId: string; date: string; item: LoggedItem };
const onlyFood = ({ entryId, date, item }: ShownPortion, grams: number): ShownAmounts => ({ entryId, date, foods: 1, changes: [{ item, grams }] });

const same = (a: unknown, b: number) => typeof a === "number" && Math.abs(a - b) < 0.001;
const notSent = (reason: NotSentReason): CorrectionOutcome => ({ status: "not_sent", reason });
const mirrored = async (h: AccountHandle, entryId: string): Promise<Row | undefined> => {
  try { return (await getRow(h, "log_entries", entryId)) as Row | undefined; } catch (e) { rethrowAccountChanged(e); return undefined; }
};
/** The foods to change as the row holds them, in the order of the changes. Null when the row has other foods. */
const sameFoods = (row: Row | undefined, { foods, changes }: ShownAmounts): Row[] | null => {
  const items = Array.isArray(row?.items) ? (row.items as Row[]) : [];
  const held = items.length === foods ? changes.flatMap(({ item }) => items.filter((i) => i.id === item.id && i.food_ref_id === item.food_ref_id)) : [];
  return held.length === changes.length ? held : null;
};
const hold = (held: Row[], shown: ShownAmounts, amount: (c: AmountChange) => number | null) => held.every((item, i) => same(item.grams, amount(shown.changes[i]) ?? NaN));
const cardHolds = (card: LoggedFood, grams: number) =>
  typeof card.grams !== "number" || Math.abs(card.grams - grams) < 0.05 || (card.foodId === "meal" && card.grams === Math.round(grams));
const answersFor = (body: unknown, shown: ShownAmounts): body is LogCommitResponse => {
  const a = body as Partial<LogCommitResponse> | null;
  return a?.status === "ok" && a.entry_id === shown.entryId && typeof a.rev === "number" && sameFoods(a as Row, shown) !== null && (a.items ?? []).every(isCompleteItem);
};

/** The foods of an entry whose amount can be corrected in place. */
export const correctableItems = (entry: LoggedFood): LoggedItem[] =>
  (canLogAgain(entry) && !entry.nutritionPartial ? entry.items ?? [] : []).filter((item) => Object.keys(item.snapshot ?? {}).length > 0);
export const correctableItem = (entry: LoggedFood): LoggedItem | null => (entry.items?.length === 1 ? correctableItems(entry)[0] ?? null : null);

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
  return (item.nutrition_partial ?? null) === null && (item.recipe_rev ?? null) === null;
}
const amountOf = ({ grams, words }: AmountChange) =>
  ({ grams, ...(words ? { qty: words.qty, unit: words.unit, portion_id: words.portionId, was_edited: words.wasEdited } : { qty: grams, unit: "g", portion_id: null, was_edited: true }) });

function requestFrom(row: Row, shown: ShownAmounts): LogCommitRequest | null {
  const held = sameFoods(row, shown);
  if (!held || !isCompleteEntryRow(row) || row.local_date !== shown.date || !METHODS.includes(row.method) || (row.media_ref ?? null) !== null || !("note" in row)) return null;
  const items = row.items as Row[];
  if (!items.every(canSendAgain)) return null;
  const request = {
    entry_id: shown.entryId, base_rev: row.rev, eaten_at: row.eaten_at, tz: row.tz, local_date: row.local_date, slot: row.slot, method: row.method,
    ...(row.title === undefined ? {} : { title: row.title }), ...(row.note === null ? {} : { note: row.note }),
    items: items.map((item) => ({
      id: item.id, seq: item.seq, food_ref_id: item.food_ref_id, food_revision_id: item.food_revision_id,
      ...(held.includes(item) ? amountOf(shown.changes[held.indexOf(item)]) : { grams: item.grams, qty: item.qty, unit: item.unit, portion_id: item.portion_id ?? null, was_edited: item.was_edited === true }),
      ...(typeof item.confidence === "number" ? { confidence: item.confidence } : {}),
    })),
  };
  return logCommitRequestSchema.safeParse(request).success ? (request as LogCommitRequest) : null;
}

export const canCorrect = async (h: AccountHandle, shown: ShownPortion) => {
  const row = await mirrored(h, shown.entryId);
  return row !== undefined && typeof shown.item.grams === "number" && requestFrom(row, onlyFood(shown, shown.item.grams)) !== null;
};

async function patchCard(h: AccountHandle, shown: ShownAmounts): Promise<void> {
  const row = await mirrored(h, shown.entryId);
  const held = sameFoods(row, shown);
  if (!row || !held) return;
  const queued = await hasQueuedOp(h, shown.entryId);
  if (await isDeleted(h, shown.entryId)) return;
  assertCurrent(h);
  const found = findCard(loadStore().days, shown.entryId);
  if (!found || !canPatchCard(row.rev as number, found.card.rev ?? null, null) || (hold(held, shown, (c) => c.item.grams) && cardHolds(found.card, entryMass(row.items as LoggedItem[]).grams))) return;
  const patch = entryPatchFromRow(found.card, row);
  if (queued !== false) { delete patch.note; delete patch.at; }
  const items = (patch.items ?? []).map((item) => {
    const change = shown.changes.find((c) => c.item.id === item.id);
    // After a refusal the row can hold another amount, and the words of the change do not fit that one.
    const label = change?.words && same(item.grams, change.grams) ? change.words.label : amountLabel(item);
    return change ? { ...item, portionLabel: label, macros: snapshotMacros([item]) ?? item.macros } : item;
  }), [only] = items;
  if (!only) return;
  if (items.length === 1) { updateExtra(found.date, shown.entryId, { ...patch, items, portionLabel: only.portionLabel, macros: only.macros, qty: only.qty, grams: only.grams ?? found.card.grams }); return; }
  updateExtra(found.date, shown.entryId, { ...patch, items, macros: snapshotMacros(items) ?? found.card.macros, grams: Math.round(entryMass(items).grams) });
}

export const settleCardAmount = (h: AccountHandle, shown: ShownPortion) =>
  inEntryTurn(h, shown.entryId, async () => {
    const row = await mirrored(h, shown.entryId);
    assertCurrent(h);
    if (row && findCard(loadStore().days, shown.entryId)?.card.rev === row.rev) await patchCard(h, onlyFood(shown, shown.item.grams ?? NaN));
  });

async function readBack(h: AccountHandle, shown: ShownAmounts, base: number, otherwise: CorrectionOutcome): Promise<CorrectionOutcome> {
  if ((await reconcileFromServer(h, shown.entryId, h.userId)) === "deleted" || (await isDeleted(h, shown.entryId))) return { status: "removed" };
  await patchCard(h, shown);
  const row = await mirrored(h, shown.entryId);
  if (typeof row?.rev !== "number" || row.rev <= base) return otherwise;
  const held = sameFoods(row, shown), first = held?.[0].grams;
  return held && hold(held, shown, (c) => c.grams) && otherwise.status !== "changed_elsewhere"
    ? { status: "corrected", grams: shown.changes[0].grams } : { status: "changed_elsewhere", grams: typeof first === "number" ? first : null };
}

async function submitCorrection(h: AccountHandle, shown: ShownAmounts, row: Row, request: LogCommitRequest): Promise<CorrectionOutcome> {
  const unclear = () => readBack(h, shown, row.rev as number, { status: "unconfirmed" });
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
  if (refusal === "conflict") return readBack(h, shown, row.rev as number, { status: "changed_elsewhere", grams: null });
  if (refusal === "deleted" || refusal === "gone") { await reconcileFromServer(h, shown.entryId, h.userId); return { status: "removed" }; }
  return { status: refusal === "stale_revision" ? "stale_food" : "refused" };
}

export const correctPortion = (h: AccountHandle, shown: ShownPortion, grams: number) => correctPortions(h, onlyFood(shown, grams));

/** All of the changes in one write, or none. */
export async function correctPortions(h: AccountHandle, asked: ShownAmounts): Promise<CorrectionOutcome> {
  // An old amount ("1 oz", 28.35 g) goes back as it was, with more decimals than a person can type.
  if (asked.changes.some((c) => (c.words ? !(c.grams > 0) : parseGrams(String(c.grams)) === null))) return notSent("amount");
  const shown = { ...asked, changes: asked.changes.filter((c) => !same(c.item.grams, c.grams)) };
  if (shown.changes.length === 0) return { status: "unchanged" };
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
        const held = sameFoods(row, shown);
        if (!held || !hold(held, shown, (c) => c.item.grams)) { await patchCard(h, shown); return notSent("changed_here"); }
        const request = requestFrom(row, shown);
        if (!request) return notSent("unsupported");
        return navigator.onLine === false ? notSent("offline") : await submitCorrection(h, shown, row, request);
      } finally { release(); }
    });
  } catch (e) {
    rethrowAccountChanged(e);
    if (!isCurrent(h)) throw e;
    console.warn("Could not finish the correction.");
    return { status: "unconfirmed" };
  }
}
