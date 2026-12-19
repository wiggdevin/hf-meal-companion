/** A server tombstone retires the pending record even when removeExtra throws. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { commitLogEntry, pendingEntryIds, retryPendingReconciles } from "@/lib/log-commit-client";
import type { AccountHandle } from "@/lib/device/account";
import { DATE, DELETED_AT, ENTRY_ID, REQ, jsonFetch } from "./_fixtures";
import { resetSpeedEnv } from "./_harness";

let h: AccountHandle;
let serverRead: Record<string, unknown> | null = null;
let reads = 0;

vi.mock("@/lib/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/store")>()),
  removeExtra: () => { throw new Error("the store is gone"); },
}));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => { reads += 1; return { data: serverRead, error: null }; },
    }) }) }),
  }),
}));

beforeEach(async () => {
  h = await resetSpeedEnv({ muteWarn: true });
  serverRead = null;
  reads = 0;
});

describe("a tombstone", () => {
  it("retires the record even when clearing the card throws", async () => {
    await commitLogEntry(REQ, { fetchImpl: jsonFetch(200, { status: "ok", rev: 7 }) });
    expect(await pendingEntryIds()).toContain(ENTRY_ID);
    serverRead = { id: ENTRY_ID, rev: 8, local_date: DATE, deleted_at: DELETED_AT, items: [] };
    await retryPendingReconciles(h);
    expect(await pendingEntryIds()).not.toContain(ENTRY_ID);
    const after = reads;
    await retryPendingReconciles(h);
    await retryPendingReconciles(h);
    expect(reads).toBe(after);
  });
});
