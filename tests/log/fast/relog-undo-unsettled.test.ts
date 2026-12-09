/**
 * Re-log Undo never queues a delete at a later revision than the one its receipt recorded
 * (audit 2026-12-08 DATA-1). Undo's check reads rev 1; by the time the delete is aimed the server
 * holds rev 2 (another device's edit). Undo must refuse with a conflict, not say "Undone." and
 * queue the delete at rev 2. The database half is tests/log/relog-undo-revision-db.test.ts.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { allOps, putRow } from "@/lib/sync/idb";
import { loadStore, saveStore } from "@/lib/store";
import {
  UNDO_CONFLICT, entryFingerprint, undoRelog, type RelogBatch,
} from "@/lib/log/relog-batch";
import { entry, item, RICE } from "./relog-fixtures";

// Undo's own check selects `local_date` and sees rev 1; every later read sees rev 2.
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: TEST_USER } } }) },
  from: () => ({ select: (fields: string) => ({ eq: () => ({ maybeSingle: async () => ({
    data: { id: "x", rev: fields.includes("local_date") ? 1 : 2, local_date: "2026-12-08", deleted_at: null },
    error: null,
  }) }) }) }),
}) }));

it("Undo after another device's edit is a conflict, not a delete at the new revision", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const account = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  const date = "2026-12-08", id = crypto.randomUUID(), instant = `${date}T12:00:00Z`;
  const card = entry(id, instant, [item(RICE, 100)], { rev: undefined });
  saveStore({ ...loadStore(), days: { [date]: { date, extras: [card] } } });
  await putRow(account, "log_entries", id, { id, local_date: date, items: [] });
  const batch: RelogBatch = { opId: crypto.randomUUID(), account, at: instant, tz: "UTC",
    sources: [], warnings: [], nutritionUnchecked: false, receipts: [
      { date, entryId: id, state: "done", itemIds: [], sourceId: "original",
        name: card.name, fingerprint: entryFingerprint(card) }] };

  const out = await undoRelog(batch);

  expect(out.note).toBe(UNDO_CONFLICT);
  expect((await allOps(account)).filter(op => op.kind === "delete").map(op => ({base_rev: op.base_rev, exact_rev: op.exact_rev}))).not.toContainEqual({base_rev: 2, exact_rev: undefined});
});
