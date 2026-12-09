/** PR 304 reviewer regressions. Two fake devices, one fake server; real client apply,
 * undo, IndexedDB outbox, conflict settlement and pull projection. No external calls. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLogGut, undoLogGut } from "@/lib/coach/apply-gut";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allRows, allOps } from "@/lib/sync/idb";
import { getDay } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";

vi.mock("@/lib/sync/food-refs", () => ({
  loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }),
}));
const DAY = "2026-12-08";
let server: FakeSyncServer;
let h: AccountHandle;
let a: ReturnType<typeof device>;
let b: ReturnType<typeof device>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  h = await resetTestAccount();
  server = new FakeSyncServer();
  a = device(); b = device();
  await onDevice(a);
});
afterEach(() => vi.useRealTimers());

async function log(state: "good" | "iffy" | "flare") {
  const result = await applyLogGut({ kind: "log_gut", actionId: crypto.randomUUID(),
    flagged: [], date: DAY, state }, { tz: "UTC" });
  if (result.status !== "applied" || result.token.kind !== "log_gut") throw Error("apply failed");
  return result.token;
}
async function push() {
  vi.setSystemTime(Date.now() + 120000);
  await pushOutbox(h, { fetchFn: server.fetch });
}
async function drain() {
  for (let i = 0; i < 5 && (await allOps(h)).length; i++) await push();
  expect(await allOps(h)).toEqual([]);
}
const pull = () => pullChanges(h, undefined, { fetchFn: server.fetch });
async function id() {
  const rows = await allRows(h, "gut_log");
  expect(rows).toHaveLength(1);
  return rows[0].id as string;
}

describe("F-031 sync and Undo", () => {
  it("restores a check-in after Undo, once its tombstone has been pulled", async () => {
    const token = await log("good");
    const rowId = await id();
    await drain();
    await undoLogGut(token);
    await drain();
    expect(server.row("gut_log", rowId)?.deleted_at).toBeTruthy();
    await pull(); // normal sync, or a fresh phone that pulls the entire feed
    expect(await allRows(h, "gut_log")).toEqual([]);
    const revived = await log("flare");
    await drain();
    expect(server.row("gut_log", rowId)).toMatchObject({ state: "flare", deleted_at: null });
    // Known limit: the revive landed at a revision the token never wrote, so this Undo refuses.
    await expect(undoLogGut(revived)).rejects.toThrow(/changed since/);
  });

  it("projects a pulled gut check-in into another phone's day", async () => {
    await log("iffy");
    await drain();
    await onDevice(b);
    await pull();
    expect(await allRows(h, "gut_log")).toEqual([expect.objectContaining({ state: "iffy" })]);
    expect(getDay(DAY)?.gut).toBe("iffy");
  });

  it("projects a replacement check-in on a phone with an old check-in", async () => {
    await log("good");
    await drain();
    await onDevice(b);
    await pull();
    // B explicitly records the same state, so it has an old day.gut value.
    await log("good");
    await onDevice(a);
    const token = await log("flare");
    await drain();
    await onDevice(b);
    await pull();
    expect((await allRows(h, "gut_log"))[0].state).toBe("flare");
    expect(getDay(DAY)?.gut).toBe("flare");
    await onDevice(a);
    await undoLogGut(token);
    await drain();
    await onDevice(b);
    await pull();
    expect(getDay(DAY)?.gut).toBe("good");
  });

  it("reconciles the losing first tap's day with the winning server state", async () => {
    await log("good"); // A holds an offline create
    const rowId = await id();
    await onDevice(b);
    vi.setSystemTime(Date.now() + 120000);
    await log("flare");
    expect(await id()).toBe(rowId);
    await drain(); // newer B check-in reaches server first
    await onDevice(a);
    await drain(); // A's older create conflicts and rebases
    await pull();
    expect(server.row("gut_log", rowId)?.state).toBe("flare");
    expect(getDay(DAY)?.gut).toBe("flare");
  });

  // Adapted from the review repro, which expected Undo to put back Good: B never saw Good, and the
  // rebased tap landed at a revision its token never wrote, so Undo refuses (as water and food marks
  // do) instead of deleting the other phone's day.
  it("Undo after the first-tap conflict refuses, and leaves the day's row in place", async () => {
    await log("good");
    const rowId = await id();
    await drain();
    await onDevice(b); // has not yet pulled A's check-in
    vi.setSystemTime(Date.now() + 120000);
    const token = await log("flare");
    expect(await id()).toBe(rowId);
    await drain(); // same-id create conflict becomes a valid newer update
    expect(server.row("gut_log", rowId)?.state).toBe("flare");
    await expect(undoLogGut(token)).rejects.toThrow(/changed since/);
    await drain();
    expect(server.row("gut_log", rowId)).toMatchObject({ state: "flare" });
    expect(server.row("gut_log", rowId)?.deleted_at ?? null).toBeNull();
  });

  it("a stale other-device Undo must not delete a newer check-in", async () => {
    const first = await log("good");
    const rowId = await id();
    await drain();
    await onDevice(b);
    await pull();
    await log("flare");
    await drain();
    await onDevice(a); // A still has rev 1 Good, B committed rev 2 Flare.
    await undoLogGut(first).catch(() => undefined);
    await drain(); // generic conflict rebase must not make a stale Undo succeed
    // The fake server's row has no deleted_at key until a delete sets one.
    expect(server.row("gut_log", rowId)).toMatchObject({ state: "flare" });
    expect(server.row("gut_log", rowId)?.deleted_at ?? null).toBeNull();
    expect(getDay(DAY)?.gut).toBe("flare");
  });

  it("refuses an older Undo after Good → Iffy → Good", async () => {
    const first = await log("good");
    const rowId = await id();
    await drain();
    await log("iffy"); await drain();
    await log("good"); await drain();
    // The old action should not be able to remove the latest Good; refusal is acceptable.
    await undoLogGut(first).catch(() => undefined);
    await drain();
    expect(server.row("gut_log", rowId)?.deleted_at ?? null).toBeNull();
  });

  it("a stale Undo that puts back an older state does not overwrite a newer check-in", async () => {
    await log("good");
    const rowId = await id();
    await drain();
    const iffy = await log("iffy");
    await drain();
    await onDevice(b);
    await pull();
    vi.setSystemTime(Date.now() + 120000);
    await log("flare");
    await drain();
    await onDevice(a); // A still holds Iffy at rev 2; its Undo would put back Good
    vi.setSystemTime(Date.now() + 120000);
    await undoLogGut(iffy);
    await drain();
    expect(server.row("gut_log", rowId)).toMatchObject({ state: "flare" });
    expect(getDay(DAY)?.gut).toBe("flare");
  });

  it("a tap and its own Undo, both unsent, leave another phone's check-in alone", async () => {
    await onDevice(b);
    await log("good");
    const rowId = await id();
    await drain();
    await onDevice(a); // has not pulled B's Good
    vi.setSystemTime(Date.now() + 120000);
    const token = await log("flare");
    await undoLogGut(token);
    await drain();
    expect(server.row("gut_log", rowId)).toMatchObject({ state: "good" });
    expect(server.row("gut_log", rowId)?.deleted_at ?? null).toBeNull();
    expect(getDay(DAY)?.gut).toBe("good");
  });

  it("a tap on a phone that has not pulled another phone's Undo revives the row", async () => {
    await onDevice(b);
    const t = await log("good");
    const rowId = await id();
    await drain();
    await onDevice(a);
    await pull();
    await onDevice(b);
    await undoLogGut(t);
    await drain();
    await onDevice(a); // still holds Good at rev 1; the server holds a tombstone
    vi.setSystemTime(Date.now() + 120000);
    await log("iffy");
    await drain();
    await pull();
    expect(server.row("gut_log", rowId)).toMatchObject({ state: "iffy", deleted_at: null });
    expect(getDay(DAY)?.gut).toBe("iffy");
  });
});
