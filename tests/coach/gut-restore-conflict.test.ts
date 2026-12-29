import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLogGut, undoLogGut } from "@/lib/coach/apply-gut";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, allRows } from "@/lib/sync/idb";
import { expectAppliedToken } from "@/tests/coach/_w4c1_helpers";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

const DAY = "2026-12-08";
let server: FakeSyncServer; let h: AccountHandle;
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

const tick = () => vi.setSystemTime(Date.now() + 120_000);
const log = async (state: "good" | "iffy" | "flare") => expectAppliedToken(await applyLogGut(
  { kind: "log_gut", actionId: crypto.randomUUID(), flagged: [], date: DAY, state }, { tz: "UTC" }), "log_gut");
const drain = async () => {
  for (let i = 0; i < 6 && (await allOps(h)).length; i++) { tick(); await pushOutbox(h, { fetchFn: server.fetch }); }
  expect(await allOps(h)).toEqual([]);
};
const pull = () => pullChanges(h, undefined, { fetchFn: server.fetch });

describe("an offline check-in over a removed row (LOG-13)", () => {
  it("is kept when another phone restored and removed the row in between", async () => {
    h = await resetTestAccount(); server = new FakeSyncServer();
    const a = device(), b = device();
    await onDevice(a);
    const first = await log("good"); await drain(); await undoLogGut(first); await drain();
    await onDevice(b); await pull();
    await onDevice(a); tick(); await log("flare"); // offline: restore then update, both waiting
    expect((await allOps(h)).map((op) => op.kind)).toEqual(["restore", "update"]);
    await onDevice(b); tick(); const other = await log("iffy"); await drain();
    // The removal is another phone's Undo, aimed at the revision that phone now holds.
    await undoLogGut({ ...other, rev: Number((await allRows(h, "gut_log"))[0].rev) }); await drain();
    await onDevice(a); await drain(); await pull();

    // This phone ends showing what the server holds.
    const rows = await allRows(h, "gut_log");
    expect(rows).toHaveLength(1);
    const row = server.row("gut_log", rows[0].id as string);
    expect(row).toMatchObject({ state: "flare" });
    expect(row?.deleted_at ?? null).toBeNull();
    expect(rows[0]).toMatchObject({ state: "flare" });
    expect(((await allRows(h, "gut_log"))[0] as { deleted_at?: string | null }).deleted_at ?? null).toBeNull();
  });
});
