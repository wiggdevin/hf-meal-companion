// W011 review: a note saved between rebaseLogNoteOnce reading the queue and replacing it is folded in, not stranded.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allOps } from "@/lib/sync/idb";
import { saveExtraNote } from "@/lib/log-note-client";
import { addExtra } from "@/lib/store";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";
import { DAY, EMPTY_FOODS, logNoteFixture, mockLogBrowserClient } from "./_fixtures";
import { applyElsewhere, freshSync, syncPass } from "./_harness";

const hook = vi.hoisted(() => ({ afterRebaseRead: null as null | (() => Promise<void>) }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/idb")>();
  return { ...actual, allOps: async (...args: Parameters<typeof actual.allOps>) => {
    const ops = await actual.allOps(...args); const run = hook.afterRebaseRead;
    if (run && String(new Error().stack).includes("rebaseLogNoteOnce")) { hook.afterRebaseRead = null; await run(); }
    return ops;
  } };
});
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => EMPTY_FOODS }));
let server: FakeSyncServer; let h: AccountHandle;
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => mockLogBrowserClient((id) => server.row("log_entries", id)) }));

const { entryId, item, entry, card } = logNoteFixture(undefined, DAY, 90);
beforeEach(async () => {
  h = await freshSync({ fakeDate: true }); resetLiveCommits();
  server = new FakeSyncServer(); await onDevice(device());
});
afterEach(() => { hook.afterRebaseRead = null; vi.useRealTimers(); });

describe("a note saved while the drain rebases the one before it", () => {
  it("is folded into the rebase, never left behind it on the folded op's items", async () => {
    server.seed("log_entries", entryId, entry); addExtra(DAY, card); await syncPass(h, server);
    await saveExtraNote(DAY, entryId, "felt fine"); await saveExtraNote(DAY, entryId, "felt fine, then good");
    applyElsewhere(server, "log_entries", entryId, { items: [{ ...item, grams: 200 }] });
    hook.afterRebaseRead = () => saveExtraNote(DAY, entryId, "felt fine, then good, slept well");
    await syncPass(h, server, 4);
    expect([await allOps(h), server.row("log_entries", entryId)])
      .toMatchObject([[], { note: "felt fine, then good, slept well", items: [{ grams: 200 }] }]);
  });
});
