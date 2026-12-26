/** Batch re-log with per-entry receipts, durable idempotency generations, and exact-revision Undo. */
import { accountHandle, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { uuidV5 } from "@/lib/foods/uuid5";
import { commitLogEntry, committedEntry, type CommitResult } from "@/lib/log-commit-client";
import { isDeleted, readServerEntry } from "@/lib/log/delete-entry";
import { logAgainRequest } from "@/lib/log/log-again";
import { outcomeFor } from "@/lib/log/outcome";
import { unlogEntry } from "@/lib/log/plan-again";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import { getDay, loadStore } from "@/lib/store";
import { allOps, getRow } from "@/lib/sync/idb";
import type { LoggedFood, SlotId } from "@/lib/types";

const [RELOG_NAMESPACE, MAX_GENERATION, CREATED_REV, LOGGED, MAX_LOGGED] = ["6f0d8c2a-3e41-4b7a-9c55-1d2e3f405162", 50, 1, "relog-logged", 60] as const;
export type ReceiptState = "pending" | "done" | "replayed" | "failed" | "skipped";
export type RelogReceipt = { sourceId: string; entryId: string; itemIds: string[]; name: string; date: string; state: ReceiptState; generation?: number; rev?: number; fingerprint?: string; message?: string; undone?: true };
export type RelogBatch = { opId: string; at: string; tz: string; slot?: SlotId; account: AccountHandle; durableKey?: string; sources: LoggedFood[]; receipts: RelogReceipt[]; warnings: string[]; nutritionUnchecked: boolean; note?: string };
export type RelogDeps = { commit?: typeof commitLogEntry; forget?: typeof unlogEntry; serverEntry?: typeof readServerEntry };

const [FAILED, CANNOT] = ["That did not log. Try again.", "This one cannot be logged again."] as const;
export const OTHER_ACCOUNT = "This was logged on another account. Sign back in to change it.";
export const CHANGED = "This meal changed after it was logged, so Undo would remove that change. Nothing was undone.";
export const UNDO_FAILED = "Undo did not finish. Try again.";
export const UNDO_CONFLICT = "This entry changed on another device; not undone.";
export const ALREADY = "Already logged.";
export const TOMBSTONED = "This was deleted after it logged. Tap again to log it.";

export const entryFingerprint = (entry: LoggedFood): string =>
  JSON.stringify([entry.name, entry.slot ?? null, entry.note ?? null, Date.parse(entry.at), (entry.items ?? []).map((i) => [i.food_ref_id.toLowerCase(), i.grams, i.qty, i.unit])]);

const cardOn = (date: string, id: string) => getDay(date)?.extras?.find((e) => e.id === id);
function findCard(id: string, near: string): { date: string; card: LoggedFood } | undefined {
  const here = cardOn(near, id);
  if (here) return { date: near, card: here };
  for (const [date, day] of Object.entries(loadStore().days ?? {})) {
    const card = day?.extras?.find((e) => e.id === id);
    if (card) return { date, card };
  }
  return undefined;
}

const genKey = (key: string, sourceId: string) => `relog-gen:${key}:${sourceId}`;
export const relogGeneration = (h: AccountHandle, key: string, sourceId: string) => {
  const n = Number(readAccountItem(h, genKey(key, sourceId)));
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_GENERATION) : 0;
};
export const spendRelogGeneration = (h: AccountHandle, key: string, sourceId: string, from: number) => {
  if (isCurrent(h)) writeAccountItem(h, genKey(key, sourceId), String(Math.min(Math.max(relogGeneration(h, key, sourceId), from + 1), MAX_GENERATION)));
};
const loggedIds = (h: AccountHandle) => (readAccountItem(h, LOGGED) ?? "").split(",");
/** Only a stored entry: one that a full phone could not store would read as deleted on the next tap, and log twice. */
async function rememberLogged(b: RelogBatch, receipts: RelogReceipt[]): Promise<void> {
  const ids: string[] = [];
  for (const r of b.durableKey ? receipts : []) {
    if (((r.state === "done" && !r.undone) || r.state === "replayed") && await getRow(b.account, "log_entries", r.entryId).catch(() => null)) ids.push(r.entryId);
  }
  if (b.durableKey && ids.length && isCurrent(b.account)) writeAccountItem(b.account, LOGGED, [...loggedIds(b.account).filter((id) => !ids.includes(id)), ...ids].slice(-MAX_LOGGED).join(","));
}
/** Also a delete that still waits to be sent: a pull can put the row and the card back until then. */
const deleting = async (h: AccountHandle, id: string) => (await isDeleted(h, id))
  || (await allOps(h).catch(() => [])).some((op) => op.kind === "delete" && op.entity_id === id);
/** The server drops a deleted entry's id. A lost card alone proves nothing: the row of an entry that still exists stays. */
async function wasDeleted(h: AccountHandle, entryId: string, near: string): Promise<boolean> {
  if (await deleting(h, entryId)) return true;
  if (findCard(entryId, near)) return false;
  const row = await getRow(h, "log_entries", entryId).catch(() => ({ deleted_at: null }));
  return row ? Boolean(row.deleted_at) : loggedIds(h).includes(entryId);
}
const spendIfDurable = (b: RelogBatch, r: RelogReceipt) => { if (b.durableKey) spendRelogGeneration(b.account, b.durableKey, r.sourceId, r.generation ?? 0); };
const idNames = (base: string, sourceId: string, n: number) => ({ entry: `relog:${base}:${sourceId}${n > 0 ? `:${n}` : ""}`, item: (i: number) => `relog-item:${base}:${sourceId}:${i}${n > 0 ? `:${n}` : ""}` });
const createdRev = (r: RelogReceipt) => r.rev ?? CREATED_REV;
const replayed = (r: RelogReceipt, date?: string): RelogReceipt => ({ sourceId: r.sourceId, entryId: r.entryId, itemIds: r.itemIds, name: r.name, date: date ?? r.date, state: "replayed", message: ALREADY, ...(r.generation !== undefined ? { generation: r.generation } : {}) });

export async function planRelog(entries: readonly LoggedFood[], opts: { at?: Date; tz?: string; slot?: SlotId; durableKey?: string; account?: AccountHandle } = {}): Promise<RelogBatch> {
  const [account, at, tz, key] = [opts.account ?? accountHandle(), opts.at ?? new Date(), opts.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", opts.durableKey];
  const base = key ? `${key}:${account.userId}` : crypto.randomUUID();
  const [receipts, generations]: [RelogReceipt[], number[]] = [[], []];
  for (const entry of entries) {
    let n = key ? relogGeneration(account, key, entry.id) : 0;
    let entryId = key ? await uuidV5(RELOG_NAMESPACE, idNames(base, entry.id, n).entry) : crypto.randomUUID();
    while (key && n < MAX_GENERATION && (await wasDeleted(account, entryId, at.toISOString().slice(0, 10)))) { spendRelogGeneration(account, key, entry.id, n); n += 1; entryId = await uuidV5(RELOG_NAMESPACE, idNames(base, entry.id, n).entry); }
    if (key && n > 0) {
      const back = await uuidV5(RELOG_NAMESPACE, idNames(base, entry.id, n - 1).entry);
      if (findCard(back, at.toISOString().slice(0, 10)) && !(await deleting(account, back))) { n -= 1; entryId = back; }
    }
    generations.push(n);
    const names = idNames(base, entry.id, n);
    const itemIds = await Promise.all((entry.items ?? []).map((_, i) => (key ? uuidV5(RELOG_NAMESPACE, names.item(i)) : Promise.resolve(crypto.randomUUID()))));
    const built = logAgainRequest(entry, at, tz, opts.slot, { entryId, itemIds });
    receipts.push({ sourceId: entry.id, entryId, itemIds, name: entry.name, date: built?.req.local_date ?? "", state: built ? "pending" : "skipped", message: built ? undefined : CANNOT, ...(key ? { generation: n } : {}) });
  }
  return { opId: key && generations.some((n) => n > 0) ? `${base}#${generations.join(".")}` : base, at: at.toISOString(), tz, slot: opts.slot, account, durableKey: key, sources: [...entries], receipts, warnings: [], nutritionUnchecked: false };
}

export async function runRelog(batch: RelogBatch, deps: RelogDeps = {}): Promise<RelogBatch> {
  const commit = deps.commit ?? commitLogEntry;
  if (!isCurrent(batch.account)) return { ...batch, note: OTHER_ACCOUNT };
  const warnings = [...batch.warnings];
  let nutritionUnchecked = batch.nutritionUnchecked;
  const receipts: RelogReceipt[] = [];
  let note: string | undefined;
  for (const r of batch.receipts) {
    if ((r.state !== "pending" && r.state !== "failed") || note) { receipts.push(r); continue; }
    if (!isCurrent(batch.account)) { note = OTHER_ACCOUNT; receipts.push(r); continue; }
    const existing = findCard(r.entryId, r.date);
    if (existing) { receipts.push(replayed(r, existing.date)); continue; }
    const source = batch.sources.find((e) => e.id === r.sourceId);
    const built = source && logAgainRequest(source, new Date(batch.at), batch.tz, batch.slot, { entryId: r.entryId, itemIds: r.itemIds });
    if (!built) { receipts.push({ ...r, state: "skipped", message: CANNOT }); continue; }
    let result: CommitResult;
    try { result = await commit(built.req, { optimistic: { date: built.req.local_date, entry: built.card }, account: batch.account, timingPath: "meal-log" }); }
    catch { receipts.push({ ...r, state: "failed", message: FAILED }); continue; }
    const outcome = outcomeFor(result);
    const card = cardOn(built.req.local_date, r.entryId);
    if (result.status === "owned_elsewhere" || (result.status === "ok" && result.replayed)) receipts.push(card || result.status === "ok" ? replayed(r) : { ...r, state: "failed", message: FAILED });
    else if (outcome.keep) {
      const landed = committedEntry(built.req.local_date, card ?? built.card);
      receipts.push({ ...r, state: "done", rev: landed.rev, fingerprint: entryFingerprint(landed), message: undefined });
      if (outcome.message && !warnings.includes(outcome.message)) warnings.push(outcome.message);
      nutritionUnchecked ||= commitNutritionUnchecked(result);
    } else if (result.status === "discarded") { spendIfDurable(batch, r); receipts.push({ ...r, state: "skipped", message: batch.durableKey ? TOMBSTONED : outcome.message ?? undefined }); }
    else receipts.push({ ...r, state: "failed", message: outcome.message ?? FAILED });
  }
  await rememberLogged(batch, receipts);
  return { ...batch, receipts, warnings, nutritionUnchecked, note };
}

type UndoCheck = "ok" | "gone" | "changed" | "unknown";
async function undoCheck(batch: RelogBatch, r: RelogReceipt, read: typeof readServerEntry): Promise<UndoCheck> {
  const local = findCard(r.entryId, r.date);
  if (local && (local.date !== r.date || (typeof local.card.rev === "number" && local.card.rev !== createdRev(r)) || entryFingerprint(local.card) !== r.fingerprint)) return "changed";
  if (!local && (await isDeleted(batch.account, r.entryId))) return "gone";
  const server = await read(batch.account, r.entryId);
  if (server === "gone") return "gone";
  if (server === "unreadable") return local !== undefined && r.rev === undefined && typeof local.card.rev !== "number" ? "ok" : "unknown";
  return server.rev !== createdRev(r) || (server.date !== null && server.date !== r.date) ? "changed" : "ok";
}

export async function undoRelog(batch: RelogBatch, deps: RelogDeps = {}): Promise<RelogBatch> {
  const [forget, read] = [deps.forget ?? unlogEntry, deps.serverEntry ?? readServerEntry];
  if (!isCurrent(batch.account)) return { ...batch, note: OTHER_ACCOUNT };
  const checks = new Map<RelogReceipt, UndoCheck>();
  for (const r of batch.receipts.filter((r) => r.state === "done" && !r.undone)) checks.set(r, await undoCheck(batch, r, read));
  if ([...checks.values()].includes("changed")) return { ...batch, note: CHANGED };
  if ([...checks.values()].includes("unknown")) return { ...batch, note: UNDO_FAILED };
  if (!isCurrent(batch.account)) return { ...batch, note: OTHER_ACCOUNT };
  const receipts: RelogReceipt[] = [];
  let note: string | undefined;
  for (const r of batch.receipts) {
    const check = checks.get(r);
    if (!check || note) { receipts.push(r); continue; }
    try {
      if (!isCurrent(batch.account)) throw new Error("account changed");
      if (check === "ok" && (await forget(r.date, r.entryId, batch.account, { expectRev: createdRev(r) })) === "conflict") { note = UNDO_CONFLICT; receipts.push(r); continue; }
      receipts.push({ ...r, undone: true });
      spendIfDurable(batch, r);
    } catch { note = isCurrent(batch.account) ? UNDO_FAILED : OTHER_ACCOUNT; receipts.push(r); }
  }
  return { ...batch, receipts, note };
}

export const spendGoneReceipts = (b: RelogBatch): boolean => {
  const gone = b.receipts.filter((r) => r.state === "done" && !r.undone && !findCard(r.entryId, r.date));
  for (const r of gone) spendIfDurable(b, r);
  return gone.length > 0;
};
export const undoRefused = (b: RelogBatch, entryId: string): RelogBatch | null =>
  !b.receipts.some((r) => r.entryId === entryId && r.undone) ? null : {
    ...b, note: UNDO_CONFLICT,
    receipts: b.receipts.map((r) => { if (r.entryId !== entryId) return r; const rest = { ...r }; delete rest.undone; return rest; }),
  };
export const canUndo = (b: RelogBatch) => b.receipts.some((r) => r.state === "done" && !r.undone);
export const canRetry = (b: RelogBatch) => b.receipts.some((r) => r.state === "failed");
export const fullyUndone = (b: RelogBatch) => b.receipts.some((r) => r.undone) && !canUndo(b) && !canRetry(b);
export const failedReasons = (b: RelogBatch) =>
  b.receipts.filter((r) => r.state === "failed" || (r.state === "skipped" && r.message)).map((r) => ({ name: r.name, message: r.message ?? FAILED }));

export function batchMessage(b: RelogBatch): string {
  const done = b.receipts.filter((r) => (r.state === "done" && !r.undone) || r.state === "replayed");
  const failed = b.receipts.filter((r) => r.state === "failed");
  if (fullyUndone(b)) return "Undone.";
  const names = (rs: RelogReceipt[]) => rs.map((r) => r.name).join(", ");
  if (failed.length > 0 && done.length === 0) return failed[0].message ?? FAILED;
  if (done.length === 0) return b.note ?? b.receipts.find((r) => r.message)?.message ?? "Nothing was logged.";
  if (failed.length > 0) return `Logged ${names(done)}. ${names(failed)} did not log.`;
  return done.every((r) => r.state === "replayed") ? ALREADY : done.length > 1 ? `Logged ${names(done)}.` : "Logged.";
}
