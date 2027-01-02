// LOG-15: a star or unstar tapped offline must not undo a later tap made on another phone.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listFavorites, setFavorite } from "@/lib/favorites-client";
import { allOps, getRow, outboxRow, putOp, putRow } from "@/lib/sync/idb";
import { applyResult } from "@/lib/sync/outbox";
import type { AccountHandle } from "@/lib/device/account";
import type { SyncOp } from "@/lib/sync/types";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import { freshSync, syncPass } from "@/tests/sync/_harness";

const REF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const T = (minute: number) => Date.parse("2041-05-01T10:00:00.000Z") + minute * 60_000;
let server: FakeSyncServer; let h: AccountHandle;

beforeEach(async () => {
  h = await freshSync({ fakeDate: true }); vi.setSystemTime(T(0));
  server = new FakeSyncServer(); await onDevice(device());
});
afterEach(() => { vi.useRealTimers(); });

const tap = async (on: boolean, minute: number) => { vi.setSystemTime(T(minute)); await setFavorite("food", REF, on, undefined, h); };
/** Another phone's tap, already on the server. */
const otherPhone = (kind: SyncOp["kind"], minute: number) => {
  vi.setSystemTime(T(minute));
  const at = new Date(T(minute)).toISOString(), row = server.row("favorites_foods", REF);
  expect(server.apply({
    op_id: crypto.randomUUID(), entity: "favorites_foods", entity_id: REF, kind, client_ts: at,
    base_rev: row ? Number(row.rev) : null,
    payload: kind === "create" ? { food_ref_id: REF, sort: 1, tap_at: at } : { tap_at: at },
  }).status).toBe("applied");
};
const reconnect = async () => { vi.setSystemTime(T(60)); await syncPass(h, server, 5); };
const state = async () => ({
  account: server.row("favorites_foods", REF) && !server.row("favorites_foods", REF)!.deleted_at ? "on" : "off",
  screen: (await listFavorites()).some((r) => r.id === REF) ? "on" : "off",
  queued: (await allOps(h)).length,
});
const starredEverywhere = async () => { await tap(true, 1); await syncPass(h, server, 2); };

describe("favorite taps made on two phones (LOG-15)", () => {
  it("drops an offline star older than another phone's unstar", async () => {
    await tap(true, 1);
    otherPhone("create", 2); otherPhone("delete", 3);
    await reconnect();
    expect(await state()).toEqual({ account: "off", screen: "off", queued: 0 });
  });
  it("drops an offline unstar older than another phone's re-star", async () => {
    await starredEverywhere();
    await tap(false, 2);
    otherPhone("delete", 3); otherPhone("restore", 4);
    await reconnect();
    expect(await state()).toEqual({ account: "on", screen: "on", queued: 0 });
  });
  it("drops every older tap queued behind a stale one, even when its rev happens to match", async () => {
    await tap(true, 1); await tap(false, 2);
    otherPhone("create", 3);
    await reconnect();
    expect(await state()).toEqual({ account: "on", screen: "on", queued: 0 });
    expect(server.received).toHaveLength(1); // the queued unstar was dropped on the phone, never sent
  });
  it("keeps a tap newer than the other phone's, queued behind a stale one", async () => {
    await tap(true, 1); await tap(false, 2);
    otherPhone("create", 3); otherPhone("delete", 4);
    await tap(true, 5);
    await reconnect();
    expect(await state()).toEqual({ account: "on", screen: "on", queued: 0 });
  });
  it("applies a star tapped after the other phone's unstar, through the rebase that re-sends it", async () => {
    otherPhone("create", 1); otherPhone("delete", 2);
    await tap(true, 3);
    await reconnect();
    expect(await state()).toEqual({ account: "on", screen: "on", queued: 0 });
    expect(server.row("favorites_foods", REF)?.tapped_at).toBe(new Date(T(3)).toISOString());
  });
  it("records an unstar tapped on a star another phone already removed, so an older star stays off", async () => {
    await starredEverywhere();
    otherPhone("delete", 2);
    await tap(false, 5);
    await reconnect();
    expect(server.row("favorites_foods", REF)?.tapped_at).toBe(new Date(T(5)).toISOString());
  });
  describe("a star tapped off and on again while another phone took it off", () => {
    const passAt = async (minute: number) => { vi.setSystemTime(T(minute)); await syncPass(h, server, 1, 0); };
    beforeEach(async () => {
      await starredEverywhere();
      otherPhone("delete", 2);
      await tap(false, 3); await tap(true, 5);
      await passAt(6); // the unstar is answered "deleted", the star still waits
    });
    it("stays on screen while the star waits, and is on once it went out", async () => {
      expect(await state()).toEqual({ account: "off", screen: "on", queued: 1 });
      otherPhone("restore", 4);
      await passAt(7);
      expect(await state()).toEqual({ account: "on", screen: "on", queued: 0 });
    });
    it("still takes an unstar tapped while the star waits", async () => {
      await tap(false, 8);
      await reconnect();
      expect(await state()).toEqual({ account: "off", screen: "off", queued: 0 });
    });
  });
  it("stamps a star with when it was tapped, not when it was written", async () => {
    vi.setSystemTime(T(4));
    await setFavorite("food", REF, true, undefined, h, new Date(T(1)).toISOString());
    otherPhone("create", 2); otherPhone("delete", 3);
    await reconnect();
    expect(await state()).toEqual({ account: "off", screen: "off", queued: 0 });
  });
  it("never turns an unstar into a star when a sync removes the star while it is being saved", async () => {
    await starredEverywhere();
    const row = (await getRow(h, "favorites_foods", REF)) as Record<string, unknown>;
    const unstar = setFavorite("food", REF, false, { name: "Oats" }, h);
    await putRow(h, "favorites_foods", REF, { ...row, deleted_at: new Date(T(2)).toISOString() });
    expect(await unstar).toBe(false);
    expect(await allOps(h)).toEqual([]);
  });
  it("sends an op queued without a tap time exactly as before", async () => {
    await tap(true, 1);
    const [op] = await allOps(h);
    await putOp(h, { ...op, payload: { food_ref_id: REF, sort: 1 } });
    otherPhone("create", 2); otherPhone("delete", 3);
    await reconnect();
    expect(await state()).toEqual({ account: "on", screen: "on", queued: 0 });
  });
  it("adds no tap time to a rebased op that was queued without one, though the row on the phone has it", async () => {
    // One pass: the star is applied but not yet pulled back, so the phone's row still holds its tap time.
    await tap(true, 1); await syncPass(h, server, 1);
    await tap(false, 10);
    const [op] = await allOps(h);
    await putOp(h, { ...op, payload: {} });
    otherPhone("delete", 3); otherPhone("restore", 4);
    await reconnect();
    expect(await state()).toEqual({ account: "off", screen: "off", queued: 0 });
  });
  it("never drops an Avoid op, whatever the answer says about tap times", async () => {
    const at = new Date(T(1)).toISOString();
    const op = {
      op_id: crypto.randomUUID(), entity: "user_food_prefs" as const, entity_id: REF, kind: "update" as const,
      base_rev: 1, payload: { food_ref_id: REF, status: "avoid" }, client_ts: at,
    };
    await putOp(h, outboxRow(h, op, 1, T(1)));
    const [queued] = await allOps(h);
    await applyResult(h, {
      op_id: op.op_id, status: "conflict", entity: "user_food_prefs", current_rev: 2, stale_tap: true,
      current: { food_ref_id: REF, status: "eats", rev: 2, updated_at: new Date(T(0)).toISOString() },
    }, queued);
    expect((await allOps(h)).map((o) => [o.base_rev, o.payload.status])).toEqual([[2, "avoid"]]);
  });
});
