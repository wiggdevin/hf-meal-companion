/** W027: delete racing an offline commit's settle, pending retirement, and mirror revision order. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { commitLogEntry, forgetLoggedEntry } from "@/lib/log-commit-client";
import { reconcileMirror } from "@/lib/log-commit-settle";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { markDeleted, markInFlight, markNeedsReconcile, readPending, retirePending } from "@/lib/log/pending";
import type { LogCommitRequest, LogCommitResponse } from "@/lib/log/contract";
import { loadStore, saveStore } from "@/lib/store";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import type { AccountHandle } from "@/lib/device/account";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

const DATE = "2026-11-02", ENTRY_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const ITEM_ID = "bbbbbbbb-2222-4222-8222-222222222222", FOOD_REF = "cccccccc-3333-4333-8333-333333333333";
const race = { during: null as null | { nth: number; run: () => Promise<void> }, creates: 0, err: false };
vi.mock("@/lib/sync/outbox", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/outbox")>();
  return { ...actual, enqueue: async (...args: Parameters<typeof actual.enqueue>) => {
    const op = args[1];
    if (op.entity_id === ENTRY_ID && op.kind === "create" && ++race.creates === race.during?.nth) await race.during.run();
    return actual.enqueue(...args);
  } };
});
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
  from: () => ({ select: () => ({ eq: () => ({
    maybeSingle: async () => race.err ? { data: null, error: { message: "down" } } : { data: null, error: null },
  }) }) }),
}) }));

const REQ: LogCommitRequest = { entry_id: ENTRY_ID, eaten_at: "2026-11-02T17:00:00.000Z", tz: "UTC",
  local_date: DATE, slot: "meal-2", method: "search",
  items: [{ id: ITEM_ID, seq: 1, food_ref_id: FOOD_REF, qty: 1, unit: "g", grams: 100 }] };
const ENTRY: LoggedFood = { id: ENTRY_ID, foodId: FOOD_REF, name: "Greek yogurt", portionLabel: "100 g",
  qty: 1, grams: 100, macros: { kcal: 100, protein: 10, carbs: 5, fat: 2 }, at: REQ.eaten_at };
const ITEM = { id: ITEM_ID, entry_id: ENTRY_ID, seq: 1, food_ref_id: FOOD_REF, qty: 1, unit: "g",
  grams: 100, portion_id: null, food_revision_id: null, was_edited: false, confidence: null, snapshot: {} };
const ANS = { status: "ok", entry_id: ENTRY_ID, rev: 1, items: [ITEM],
  totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } } as unknown as LogCommitResponse;

let h: AccountHandle;
beforeEach(async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
  h = await resetTestAccount(); (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  saveStore({ ...loadStore(), days: {} }); resetLiveCommits();
  Object.assign(race, { during: null, creates: 0, err: false });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("delete-during-commit races & mirror revision order", () => {
  it("keeps offline delete race, preserves deleted pending records, and guards mirror revision order", async () => {
    race.during = { nth: 2, run: async () => { await forgetLoggedEntry(DATE, ENTRY_ID, h); } };
    const offline = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    expect([
      await commitLogEntry(REQ, { fetchImpl: offline, optimistic: { date: DATE, entry: ENTRY } }),
      (await allOps(h)).filter((o) => o.kind === "create").length,
      (await readPending(h)).map((r) => r.state),
    ]).toEqual([{ status: "discarded" }, 0, ["deleted"]]);

    const other = "dddddddd-4444-4444-8444-444444444444";
    await markDeleted(h, ENTRY_ID);
    const r1 = await retirePending(h, ENTRY_ID), s1 = (await readPending(h))[0].state;
    await markInFlight(h, other, h.userId, { request: { ...REQ, entry_id: other }, baseRev: 0 });
    const r2 = await retirePending(h, other), ids = (await readPending(h)).map((r) => r.entryId);
    await markDeleted(h, ENTRY_ID, { confirmed: true });
    await markNeedsReconcile(h, ENTRY_ID, h.userId);
    expect([r1, s1, r2, ids, (await readPending(h))[0].state])
      .toEqual([{ deleted: true }, "deleted", { deleted: false }, [ENTRY_ID], "deleted"]);

    race.err = true;
    await putRow(h, "log_entries", ENTRY_ID, { id: ENTRY_ID, rev: 3, local_date: DATE, note: "from the other phone", items: [ITEM] });
    await reconcileMirror(h, REQ, ANS, "attempt-1");
    expect(await getRow(h, "log_entries", ENTRY_ID)).toMatchObject({ rev: 3, note: "from the other phone" });
    await putRow(h, "log_entries", ENTRY_ID, { id: ENTRY_ID, rev: null, local_date: DATE, items: [] });
    await reconcileMirror(h, REQ, ANS, "attempt-1");
    expect(await getRow(h, "log_entries", ENTRY_ID)).toMatchObject({ rev: 1 });
  });
});
