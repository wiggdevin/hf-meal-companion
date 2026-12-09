/**
 * Audit L1-1: an Undo (or a second tap in the same minute) used to carry the tick's exact
 * `changed_at`. When another writer touched the day between the two pushes, the rebase's tie-break
 * (lib/sync/merge.ts, a tie goes to the server) kept the server's tick: the meal stayed eaten while
 * the toast said "marked not eaten". Today now stamps each tap from the clock at the tap, and a stamp
 * equal to the slot's current mark is moved 1 ms later. Any other stamp is written as given.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, getRow } from "@/lib/sync/idb";
import { saveEatenSlot } from "@/lib/plan-day-client";
import { getDay } from "@/lib/store";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";

vi.mock("@/lib/sync/food-refs", () => ({
  loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }),
}));

type Mark = { eaten_at: string | null; changed_at: string };
const DAY = "2026-10-09";
let server: FakeSyncServer;
let h: AccountHandle;

async function pass(): Promise<void> {
  vi.setSystemTime(Date.now() + 120_000);
  await pullChanges(h, undefined, { fetchFn: server.fetch });
  await pushOutbox(h, { fetchFn: server.fetch });
}

/** Another device edits the same day, so the next push from this phone meets a conflict. */
function elsewhere(change: Record<string, unknown>): void {
  const row = server.row("plan_days", DAY)!;
  const result = server.apply({ op_id: crypto.randomUUID(), entity: "plan_days", entity_id: DAY,
    kind: "update", base_rev: Number(row.rev), payload: { ...row, ...change },
    client_ts: new Date().toISOString() });
  expect(result.status).toBe("applied");
}

const serverMark = () => (server.row("plan_days", DAY)!.eaten_slots as Record<string, Mark>)["meal-1"];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  h = await resetTestAccount();
  resetLiveCommits();
  server = new FakeSyncServer();
  await onDevice(device());
  server.seed("plan_days", DAY, { local_date: DAY, day_type_override: null, floor_day: false,
    swaps: {}, slot_notes: {}, item_overrides: {}, eaten_slots: {} });
  await pass();
});

afterEach(() => { vi.useRealTimers(); });

async function tickThenUndo(undoStamp: (tick: string) => string): Promise<void> {
  const tick = new Date().toISOString();
  await saveEatenSlot(DAY, "meal-1", tick, tick);
  await pass();
  elsewhere({ swaps: { "meal-2": "oats" } });
  await saveEatenSlot(DAY, "meal-1", null, undoStamp(tick));
  await pass();
  await pass();
  expect(await allOps(h)).toEqual([]);
}

describe("Undo of a meal tick after another device touched the day", () => {
  it("an Undo carrying the tick's own stamp still unticks on the server and the phone", async () => {
    await tickThenUndo((tick) => tick);
    expect(serverMark().eaten_at).toBeNull();
    expect(getDay(DAY)?.eaten?.["meal-1"]).toBeFalsy();
    expect(server.row("plan_days", DAY)!.swaps).toEqual({ "meal-2": "oats" });
  });

  it("an Undo with a later stamp unticks and keeps that stamp unchanged", async () => {
    let undo = "";
    await tickThenUndo((tick) => (undo = new Date(Date.parse(tick) + 60_000).toISOString()));
    expect(serverMark()).toMatchObject({ eaten_at: null, changed_at: undo });
    expect(getDay(DAY)?.eaten?.["meal-1"]).toBeFalsy();
  });
});

describe("the eaten mark's stamp", () => {
  it("a same-stamp second tap is stamped strictly after the mark it replaces", async () => {
    const at = "2026-10-09T12:00:00.000Z";
    await saveEatenSlot(DAY, "meal-1", at, at);
    await saveEatenSlot(DAY, "meal-1", null, at);
    const mark = ((await getRow(h, "plan_days", DAY)) as { eaten_slots: Record<string, Mark> })
      .eaten_slots["meal-1"];
    expect(mark.eaten_at).toBeNull();
    expect(Date.parse(mark.changed_at)).toBeGreaterThan(Date.parse(at));
  });

  it("a normal tick then untick store exactly the stamps they were given", async () => {
    const tick = "2026-10-09T12:00:00.000Z";
    const untick = "2026-10-09T12:05:00.000Z";
    await saveEatenSlot(DAY, "meal-1", tick, tick);
    let mark = ((await getRow(h, "plan_days", DAY)) as { eaten_slots: Record<string, Mark> })
      .eaten_slots["meal-1"];
    expect(mark).toMatchObject({ eaten_at: tick, changed_at: tick });
    await saveEatenSlot(DAY, "meal-1", null, untick);
    mark = ((await getRow(h, "plan_days", DAY)) as { eaten_slots: Record<string, Mark> })
      .eaten_slots["meal-1"];
    expect(mark).toMatchObject({ eaten_at: null, changed_at: untick });
  });
});

describe("a device whose clock ran ahead (review of audit L1-1)", () => {
  it("keeps a physically later remote tick after an unsynced ahead-clock tick and corrected-clock undo", async () => {
    const realTime = Date.now();
    vi.setSystemTime(realTime + 60 * 60_000);
    const skewed = new Date().toISOString();
    await saveEatenSlot(DAY, "meal-1", skewed, skewed);
    vi.setSystemTime(realTime + 60_000);
    const corrected = new Date().toISOString();
    await saveEatenSlot(DAY, "meal-1", null, corrected);
    vi.setSystemTime(realTime + 120_000);
    const remote = new Date().toISOString();
    elsewhere({ eaten_slots: { "meal-1": { eaten_at: remote, changed_at: remote } } });
    // The first op's scheduled retry time was also ahead; wait until both ops are due.
    vi.setSystemTime(realTime + 61 * 60_000);
    await pass(); await pass(); await pass();
    expect(await allOps(h)).toEqual([]);
    expect(serverMark()).toEqual({ eaten_at: remote, changed_at: remote });
  });

  it("writes an earlier stamp unchanged rather than lifting it over the current mark", async () => {
    const ahead = "2026-10-09T13:00:00.000Z";
    const corrected = "2026-10-09T12:01:00.000Z";
    await saveEatenSlot(DAY, "meal-1", ahead, ahead);
    await saveEatenSlot(DAY, "meal-1", null, corrected);
    const mark = ((await getRow(h, "plan_days", DAY)) as { eaten_slots: Record<string, Mark> })
      .eaten_slots["meal-1"];
    expect(mark).toMatchObject({ eaten_at: null, changed_at: corrected });
  });
});
