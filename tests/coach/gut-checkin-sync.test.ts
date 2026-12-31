import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLogGut, undoLogGut } from "@/lib/coach/apply-gut";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allRows, allOps } from "@/lib/sync/idb";
import { getDay } from "@/lib/store";
import { expectAppliedToken } from "@/tests/coach/_w4c1_helpers";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

const DAY = "2026-12-08";
let server: FakeSyncServer; let h: AccountHandle;
let a: ReturnType<typeof device>; let b: ReturnType<typeof device>;
const fresh = async (onB = false) => {
  h = await resetTestAccount(); server = new FakeSyncServer();
  a = device(); b = device(); await onDevice(onB ? b : a);
};
beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"] }); await fresh(); });
afterEach(() => vi.useRealTimers());

const tick = () => vi.setSystemTime(Date.now() + 120_000);
const log = async (state: "good" | "iffy" | "flare") => expectAppliedToken(await applyLogGut(
  { kind: "log_gut", actionId: crypto.randomUUID(), flagged: [], date: DAY, state }, { tz: "UTC" }), "log_gut");
const drain = async () => {
  for (let i = 0; i < 5 && (await allOps(h)).length; i++) { tick(); await pushOutbox(h, { fetchFn: server.fetch }); }
  expect(await allOps(h)).toEqual([]);
};
const pull = () => pullChanges(h, undefined, { fetchFn: server.fetch });
const id = async () => { const rows = await allRows(h, "gut_log"); expect(rows).toHaveLength(1); return rows[0].id as string; };
const expectAlive = (rowId: string, state: string) => {
  expect(server.row("gut_log", rowId)).toMatchObject({ state });
  expect(server.row("gut_log", rowId)?.deleted_at ?? null).toBeNull();
};

describe("F-031 sync and Undo", () => {
  it("revives after Undo + pull (refusing rebased Undo) and projects across devices", async () => {
    const tok = await log("good"); const r = await id(); await drain(); await undoLogGut(tok); await drain();
    expect(server.row("gut_log", r)?.deleted_at).toBeTruthy();
    await pull(); expect(await allRows(h, "gut_log")).toEqual([]);
    const rev = await log("flare"); await drain();
    expect(server.row("gut_log", r)).toMatchObject({ state: "flare", deleted_at: null });
    await expect(undoLogGut(rev)).rejects.toThrow(/changed since/);
    await onDevice(b); await pull();
    expect(await allRows(h, "gut_log")).toEqual([expect.objectContaining({ state: "flare" })]);
    expect(getDay(DAY)?.gut).toBe("flare");
  });

  it("projects replacement and Undo onto another phone holding an older check-in", async () => {
    await log("good"); await drain(); await onDevice(b); await pull(); await log("good");
    await onDevice(a); const tok = await log("flare"); await drain();
    await onDevice(b); await pull();
    expect((await allRows(h, "gut_log"))[0].state).toBe("flare"); expect(getDay(DAY)?.gut).toBe("flare");
    await onDevice(a); await undoLogGut(tok); await drain();
    await onDevice(b); await pull(); expect(getDay(DAY)?.gut).toBe("good");
  });

  it("reconciles losing first-tap create and refuses Undo after first-tap rebase", async () => {
    await log("good"); const r = await id();
    await onDevice(b); tick(); await log("flare"); expect(await id()).toBe(r); await drain();
    await onDevice(a); await drain(); await pull();
    expect(server.row("gut_log", r)?.state).toBe("flare"); expect(getDay(DAY)?.gut).toBe("flare");

    await fresh(); await log("good"); const r2 = await id(); await drain();
    await onDevice(b); tick(); const tok = await log("flare"); expect(await id()).toBe(r2); await drain();
    expect(server.row("gut_log", r2)?.state).toBe("flare");
    await expect(undoLogGut(tok)).rejects.toThrow(/changed since/);
    await drain(); expectAlive(r2, "flare");
  });

  it("blocks stale Undo after remote update, Good->Iffy->Good, and stale restore Undo", async () => {
    const first = await log("good"); const r = await id(); await drain();
    await onDevice(b); await pull(); await log("flare"); await drain();
    await onDevice(a); await undoLogGut(first).catch(() => undefined); await drain();
    expectAlive(r, "flare"); expect(getDay(DAY)?.gut).toBe("flare");

    await fresh(); const old = await log("good"); const r2 = await id(); await drain();
    await log("iffy"); await drain(); await log("good"); await drain();
    await undoLogGut(old).catch(() => undefined); await drain();
    expect(server.row("gut_log", r2)?.deleted_at ?? null).toBeNull();

    await fresh(); await log("good"); const r3 = await id(); await drain();
    const iffy = await log("iffy"); await drain();
    await onDevice(b); await pull(); tick(); await log("flare"); await drain();
    await onDevice(a); tick(); await undoLogGut(iffy); await drain();
    expect(server.row("gut_log", r3)).toMatchObject({ state: "flare" }); expect(getDay(DAY)?.gut).toBe("flare");
  });

  it("preserves remote row across unsent tap+Undo and revives remote tombstone from stale phone", async () => {
    await onDevice(b); await log("good"); const r = await id(); await drain();
    await onDevice(a); tick(); const t = await log("flare"); await undoLogGut(t); await drain();
    expectAlive(r, "good"); expect(getDay(DAY)?.gut).toBe("good");

    await fresh(true); const t2 = await log("good"); const r2 = await id(); await drain();
    await onDevice(a); await pull(); await onDevice(b); await undoLogGut(t2); await drain();
    await onDevice(a); tick(); await log("iffy"); await drain(); await pull();
    expect(server.row("gut_log", r2)).toMatchObject({ state: "iffy", deleted_at: null });
    expect(getDay(DAY)?.gut).toBe("iffy");
  });

  it("keeps the state tapped again after an Undo here, not one another phone set and removed since", async () => {
    const tok = await log("good"); const r = await id(); await drain(); await undoLogGut(tok); await drain();
    await log("good"); expect((await allOps(h)).map((op) => op.kind)).toEqual(["restore"]);
    for (const [kind, payload] of [["restore", {}], ["update", { state: "iffy" }], ["delete", {}]] as const) {
      expect(server.apply({ op_id: crypto.randomUUID(), entity: "gut_log", entity_id: r, kind, payload,
        base_rev: Number(server.row("gut_log", r)?.rev), client_ts: new Date().toISOString() }).status).toBe("applied");
    }
    await drain(); expectAlive(r, "good"); expect(getDay(DAY)?.gut).toBe("good");
    await pull(); expect(await allRows(h, "gut_log")).toEqual([expect.objectContaining({ state: "good", deleted_at: null })]);
  });

  /** Taps on phone A that wait to be sent: good, Undo, flare on a new day, or good again on a day whose check-in A undid. */
  const waiting = {
    "after an Undo": { ready: async () => undefined, tap: async () => { await undoLogGut(await log("good")); await log("flare"); }, state: "flare", kinds: ["create", "delete", "restore", "update"] },
    "again after a sent Undo": { ready: async () => { const tok = await log("good"); await drain(); await undoLogGut(tok); await drain(); }, tap: () => log("good"), state: "good", kinds: ["restore"] },
  };
  it.each(Object.entries(waiting))("lets the later tap win for a check-in tapped %s, whichever phone made it", async (_name, { ready, tap, state, kinds }) => {
    const other = async () => { await onDevice(b); tick(); await log("iffy"); await drain(); await onDevice(a); tick(); };
    await ready(); await other();
    await tap(); expect((await allOps(h)).map((op) => op.kind)).toEqual(kinds);
    const r = await id(); await drain(); expectAlive(r, state); expect(getDay(DAY)?.gut).toBe(state);
    await pull(); expect(await allRows(h, "gut_log")).toEqual([expect.objectContaining({ state })]);

    await fresh(); await ready(); tick(); await tap(); await other();
    await drain(); expectAlive(r, "iffy"); expect(getDay(DAY)?.gut).toBe("iffy");
  });
});
