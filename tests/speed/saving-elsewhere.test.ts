/** Cross-day pending announcements (savingElsewhere) and single-date filing for every commit. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savingElsewhere } from "@/lib/log/today-state";
import { confirmEntry, markDeleted, markInFlight, markNeedsReconcile, readPending } from "@/lib/log/pending";
import { retryPendingReconciles } from "@/lib/log/reconcile";
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry, committedEntry } from "@/lib/log-commit-client";
import { getDay, upsertExtra } from "@/lib/store";
import { enqueue } from "@/lib/sync/outbox";
import type { LogCommitRequest } from "@/lib/log/contract";
import type { AccountHandle } from "@/lib/device/account";
import {
  AT, DATE as TODAY, ENTRY, ENTRY_ID, ITEM_ID, REF_ID, YESTERDAY, downFetch, jsonFetch, readRepo,
} from "./_fixtures";
import { resetSpeedEnv } from "./_harness";

let h: AccountHandle;
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
}));

const REQ: LogCommitRequest = {
  entry_id: ENTRY_ID, eaten_at: "2026-11-01T23:50:00.000Z", tz: "UTC", local_date: YESTERDAY, slot: "meal-2", method: "search",
  items: [{ id: ITEM_ID, seq: 1, food_ref_id: REF_ID, qty: 1, unit: "g", grams: 100 }],
};
const enqCreate = (opId: string) => enqueue(h, {
  op_id: opId, entity: "log_entries", entity_id: ENTRY_ID, kind: "create", base_rev: null,
  payload: { ...REQ, id: ENTRY_ID } as unknown as Record<string, unknown>, client_ts: REQ.eaten_at,
});

beforeEach(async () => { h = await resetSpeedEnv({ flush: 20, muteWarn: true }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a meal still saving on another day", () => {
  it("is drawn on its own day and announced on the one she is looking at", async () => {
    await markInFlight(h, ENTRY_ID, h.userId, { request: REQ, baseRev: 0 });
    expect(await savingElsewhere(TODAY)).toEqual({ date: YESTERDAY, count: 1 });
    vi.stubGlobal("fetch", downFetch());
    await retryPendingReconciles(h);
    expect((getDay(YESTERDAY)?.extras ?? []).map((e) => e.id)).toEqual([ENTRY_ID]);
    expect(getDay(TODAY)?.extras ?? []).toHaveLength(0);
  });
  it("still knows the day after confirmEntry clears the request", async () => {
    await markInFlight(h, ENTRY_ID, h.userId, { request: REQ, baseRev: 0 });
    await confirmEntry(h, ENTRY_ID);
    await markNeedsReconcile(h, ENTRY_ID, h.userId);
    expect((await readPending(h))[0].request).toBeUndefined();
    expect(await savingElsewhere(TODAY)).toEqual({ date: YESTERDAY, count: 1 });
  });
  it.each([
    ["same day", YESTERDAY, async () => { await markInFlight(h, ENTRY_ID, h.userId, { request: REQ, baseRev: 0 }); }],
    ["note update only", TODAY, () => enqueue(h, {
      op_id: "44444444-4444-4444-8444-444444444444", entity: "log_entries", entity_id: ENTRY_ID, kind: "update",
      base_rev: 4, payload: { id: ENTRY_ID, local_date: YESTERDAY, note: "after the gym" }, client_ts: "2026-11-02T09:00:00.000Z",
    })],
    ["other account", TODAY, async () => {
      await markInFlight(h, ENTRY_ID, "user-b", { request: REQ, baseRev: 0 });
      await enqCreate("55555555-5555-4555-8555-555555555555");
    }],
    ["deleted meal", TODAY, async () => {
      await markInFlight(h, ENTRY_ID, h.userId, { request: REQ, baseRev: 0 });
      await enqCreate("66666666-6666-4666-8666-666666666666");
      await markDeleted(h, ENTRY_ID, { userId: h.userId });
    }],
  ])("says nothing for %s", async (_l, viewed, setup) => {
    await setup();
    expect(await savingElsewhere(viewed)).toBeNull();
  });
  it("is a line on Today that opens that day", () => {
    const page = readRepo("app/page.tsx");
    expect(page).toMatch(/savingElsewhere\(/);
    expect(page).toMatch(/selectDate\(elsewhere\.date\)/);
    expect(page).toMatch(/still saving/);
  });
});

describe("the date a logged card is filed on", () => {
  it("is the request's own, and sheet/page wire it consistently", async () => {
    const viewed = "2026-10-29";
    const req = buildCommitRequest({
      entryId: ENTRY_ID, eatenAt: AT, tz: "UTC", slot: "meal-2",
      items: [{ id: ITEM_ID, foodRefId: REF_ID, revision: { revision_id: null }, grams: 100, qty: 1, unit: "g" }],
    });
    await commitLogEntry(req, {
      fetchImpl: jsonFetch(200, { status: "ok", rev: 1 }), optimistic: { date: req.local_date, entry: ENTRY },
    });
    upsertExtra(req.local_date, committedEntry(req.local_date, ENTRY));
    expect(req.local_date).not.toBe(viewed);
    expect(getDay(viewed)?.extras ?? []).toHaveLength(0);
    expect(getDay(req.local_date)?.extras ?? []).toHaveLength(1);
    const sheet = readRepo("components/LogFoodSheet.tsx");
    expect(sheet).toMatch(/const filed = \w+\.local_date/);
    expect(sheet).toMatch(/optimistic: \{ date: filed/);
    expect(sheet).toMatch(/onAdd\(committedEntry\(filed, entry\), filed\)/);
    expect(sheet).not.toMatch(/localDateOf\(at\)/);
    const page = readRepo("app/page.tsx");
    expect(page).toMatch(/function logFood\(entry: LoggedFood, date\?: string[,)]/);
    expect(page).toMatch(/upsertExtra\(date \?\? viewedDate, entry\)/);
  });
});
