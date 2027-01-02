/** Authoritative server read-back and mirror/card reconciliation for `log_entries`. */
import { assertCurrent, isCurrent, type AccountHandle } from "@/lib/device/account";
import { browserClient } from "@/lib/supabase/client";
import { withAccount } from "@/lib/device/account-supabase";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { isCompleteEntryRow, serverFields } from "@/lib/log/entry-row";
import { baseRevOf, claimForUser, clearPending, confirmEntry, countAttempt, deletedFor, isDeleted, markCapped, markNeedsReconcile, readPending, readyNow, recordFor, releasePending, retirePending } from "@/lib/log/pending";
import { finishPendingDeletes } from "@/lib/log/delete-entry";
import { isCommitting } from "@/lib/log/live-commits";
import { getDay, loadStore, removeExtra } from "@/lib/store";
import { cardFor, placeCard } from "@/lib/log/card-find";
import type { LoggedFood, LoggedItem } from "@/lib/types";
import { deleteRow, getRow, putRow } from "@/lib/sync/idb";
import { hasQueuedOp, ownWriteQueued, reconcileFromEntity } from "@/lib/log-commit-settle";
import { deriveMealTitle } from "@/lib/coach/meal-title";
import { titledWithPlaceholder, UNNAMED_ITEM } from "@/lib/log/card-items";
import { amountLabel, entryMass } from "@/lib/log/mass";
import { snapshotMacros } from "@/lib/plan/entry-macros";
import { loadPartialRecipeRefIds } from "@/lib/recipes-client";
import { rowNutritionPartial } from "@/lib/log/partial-mark";
import { cardFromRequest } from "@/lib/log/card-from-request";

export { cardFromRequest };
export type ReconcileOutcome = "settled" | "deleted" | "missing" | "unreadable";
type Answer = { data: unknown; error: { message: string } | null };
const LOGGED_SLOTS = new Set<NonNullable<LoggedFood["slot"]>>(["coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate", "snack"]);

const heldRev = (h: AccountHandle, entryId: string) =>
  getRow(h, "log_entries", entryId).then((r) => (typeof r?.rev === "number" ? r.rev : null), () => null);
export const storedRow = (data: Record<string, unknown>): Record<string, unknown> => ({
  ...serverFields(data),
  items: (Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : []).map((i) => ({ ...serverFields(i), snapshot: i.snapshot ?? {} })),
});
export const canPatchCard = (incoming: number | null, held: number | null, mirrorRev: number | null) =>
  incoming === null || (held ?? mirrorRev) === null || incoming >= (held ?? mirrorRev)!;

/** What a card says of a meal with these foods. */
export const mealOf = (items: LoggedItem[], entry: LoggedFood) => ({
  items: [...items].sort((a, b) => a.seq - b.seq), qty: 1, portionLabel: `${items.length} item${items.length === 1 ? "" : "s"}`,
  grams: Math.round(entryMass(items).grams), macros: snapshotMacros(items) ?? entry.macros,
});
export function entryPatchFromRow(entry: LoggedFood, row: Record<string, unknown>): Partial<LoggedFood> {
  const patch = reconcileFromEntity(entry, row);
  const rows = Array.isArray(row.items) ? (row.items as Record<string, unknown>[]) : [], only = patch.items?.length === 1;
  // An amount that was corrected is written in grams. The words and the macros of the card go along, also when Undo took it back since.
  const corrected = (patch.items ?? []).flatMap((item) => {
    const shown = entry.items?.find((i) => i.id === item.id), inGrams = item.unit === "g" && item.qty === item.grams;
    const fixed = inGrams && rows.find((r) => r?.id === item.id)?.was_edited === true;
    const takenBack = shown?.unit === "g" && shown.grams !== item.grams;
    const macros = item.grams != null && (fixed || takenBack) ? snapshotMacros([item]) : null;
    return macros ? [{ ...item, macros, portionLabel: amountLabel(item) }] : [];
  });
  if (corrected.length) patch.items = patch.items!.map((item) => corrected.find((c) => c.id === item.id) ?? item);
  if (only && corrected.length) { const [{ grams, qty, macros, portionLabel }] = corrected; Object.assign(patch, { grams, qty, macros, portionLabel }); }
  else if (corrected.some((c) => entry.items?.find((i) => i.id === c.id)?.grams !== c.grams)) Object.assign(patch, { grams: Math.round(entryMass(patch.items!).grams), macros: snapshotMacros(patch.items) ?? entry.macros });
  // Another phone took a food out of the meal, or put one back.
  const had = entry.items ?? [], has = patch.items ?? [];
  if (had.length > 0 && has.length > 0 && (entry.foodId === "meal" || had.length > 1 || has.length > 1) && (had.length !== has.length || has.some((i) => !had.some((h) => h.id === i.id)))) Object.assign(patch, mealOf(has, entry));
  if (typeof row.eaten_at === "string" && !Number.isNaN(Date.parse(row.eaten_at))) patch.at = row.eaten_at;
  const title = typeof row.title === "string" ? row.title.trim() : "";
  if (title) patch.name = title;
  else if (row.title === null) { const derived = deriveMealTitle((patch.items ?? entry.items ?? []).filter((i) => i.name !== UNNAMED_ITEM)); if (derived) patch.name = derived; else if (titledWithPlaceholder(entry)) patch.name = "Logged meal"; }
  if (typeof row.slot === "string" && LOGGED_SLOTS.has(row.slot as NonNullable<LoggedFood["slot"]>)) patch.slot = row.slot as NonNullable<LoggedFood["slot"]>;
  return patch;
}

function patchCardFromRow(h: AccountHandle, entryId: string, row: Record<string, unknown>, mirrorRev: number | null, keepNote: boolean, partialRefs: ReadonlySet<string> | null = null): void {
  assertCurrent(h);
  const date = typeof row.local_date === "string" ? row.local_date : null;
  if (!date) return;
  const found = cardFor(loadStore().days, entryId, date);
  if (!found || !canPatchCard(typeof row.rev === "number" ? row.rev : null, typeof found.card.rev === "number" ? found.card.rev : null, mirrorRev)) return;
  const patch = entryPatchFromRow(found.card, row);
  if (keepNote) { delete patch.note; delete patch.at; }
  const partial = rowNutritionPartial(row, partialRefs);
  if (partial !== null) patch.nutritionPartial = partial || undefined;
  placeCard(found, date, patch);
}

export async function reconcileFromServer(h: AccountHandle, entryId: string, userId: string | null = null): Promise<ReconcileOutcome> {
  let row: Record<string, unknown> | null = null;
  try {
    const read = withAccount(h, () => browserClient().from("log_entries").select("*, items:log_items(*)").eq("id", entryId).maybeSingle()) as Promise<Answer>;
    const current = await withinBudget<Answer>(read, "commit", { data: null, error: { message: "no answer within the budget" } });
    assertCurrent(h);
    if (current.error) throw new Error("Could not read committed entry.");
    row = (current.data ?? null) as Record<string, unknown> | null;
  } catch (e) {
    if (!isCurrent(h)) throw e;
    console.warn("Could not read the committed entry back for offline editing.");
    await markNeedsReconcile(h, entryId, userId);
    return "unreadable";
  }
  if (row === null) { await markNeedsReconcile(h, entryId, userId); return "missing"; }
  if (row.deleted_at) {
    await confirmEntry(h, entryId);
    await clearPending(h, entryId);
    await deleteRow(h, "log_entries", entryId).catch(() => undefined);
    try { assertCurrent(h); if (typeof row.local_date === "string") removeExtra(row.local_date, entryId); }
    catch { console.warn("Could not take a deleted entry off Today."); }
    return "deleted";
  }
  if (await isDeleted(h, entryId)) return "settled";
  if (typeof row.rev !== "number" || row.rev <= (await baseRevOf(h, entryId))) { await markNeedsReconcile(h, entryId, userId); return "missing"; }
  await confirmEntry(h, entryId);
  const stored = storedRow(row);
  if (!isCompleteEntryRow(stored)) { console.warn("The stored entry came back incomplete."); await markNeedsReconcile(h, entryId, userId); return "unreadable"; }
  const mirrorRev = await heldRev(h, entryId);
  if (mirrorRev !== null && typeof stored.rev === "number" && stored.rev < mirrorRev) { await retirePending(h, entryId); return "settled"; }
  try { await putRow(h, "log_entries", entryId, stored); } catch { await markNeedsReconcile(h, entryId, userId); return "unreadable"; }
  if ((await retirePending(h, entryId)).deleted) { await deleteRow(h, "log_entries", entryId).catch(() => undefined); return "settled"; }
  patchCardFromRow(h, entryId, stored, mirrorRev, await ownWriteQueued(h, entryId), await loadPartialRecipeRefIds(h));
  return "settled";
}

const REFUSED: readonly string[] = ["invalid", "stale_revision", "refused"];
/** `all`: the person asked for it, so nothing waits for its next try. Answers how many meals the server refused. */
export async function retryPendingReconciles(h: AccountHandle, now: () => number = Date.now, all = false): Promise<number> {
  const userId = h.userId;
  let refused = 0;
  if (!isCurrent(h)) return refused;
  if (all) await releasePending(h);
  for (const record of await readPending(h)) {
    if (record.state !== "in_flight" || (record.userId !== userId && record.userId !== null) || (await isCommitting(record.entryId))) continue;
    const row = await getRow(h, "log_entries", record.entryId).catch(() => undefined);
    if (isCompleteEntryRow(row) && ((row as Record<string, unknown>).rev as number) > (record.baseRev ?? 0)) await retirePending(h, record.entryId);
    else await markNeedsReconcile(h, record.entryId, userId);
  }
  await finishPendingDeletes(h, await deletedFor(h, userId), now());
  for (const record of await claimForUser(h, userId)) {
    if (!isCurrent(h)) return refused;
    if (!(await readyNow(h, record.entryId, userId, now()))) continue;
    const outcome = await reconcileFromServer(h, record.entryId, userId);
    if (outcome === "settled" || outcome === "deleted") continue;
    if (outcome === "missing") {
      const held = await recordFor(h, record.entryId);
      if (held && !held.confirmed && held.durable === false && held.state !== "deleted" && (await hasQueuedOp(h, record.entryId)) === false) {
        if (await countAttempt(h, held.entryId, now())) continue;
        if (held.request === undefined) { await markCapped(h, held.entryId); continue; }
        const date = held.request.local_date;
        const entry = getDay(date)?.extras?.find((extra) => extra.id === held.entryId) ?? cardFromRequest(held.request, held.card);
        const { commitLogEntry } = await import("@/lib/log-commit-client");
        const result = await commitLogEntry(held.request, { account: h, automatic: true, optimistic: { date, entry } }).catch(() => undefined);
        if (result && REFUSED.includes(result.status)) refused += 1;
        continue;
      }
    }
    await countAttempt(h, record.entryId, now());
  }
  return refused;
}
