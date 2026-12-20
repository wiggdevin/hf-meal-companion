import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { saveEatenSlot } from "@/lib/plan-day-client";
import { getDay } from "@/lib/store";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, getRow } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));
type Mark = { eaten_at: string | null; changed_at: string };
const DAY = "2026-10-09";
let server: FakeSyncServer, h: AccountHandle;
const pass = async () => {
  vi.setSystemTime(Date.now() + 120_000);
  await pullChanges(h, undefined, { fetchFn: server.fetch });
  await pushOutbox(h, { fetchFn: server.fetch });
};
const elsewhere = (change: Record<string, unknown>) => {
  const row = server.row("plan_days", DAY)!;
  expect(server.apply({ op_id: crypto.randomUUID(), entity: "plan_days", entity_id: DAY, kind: "update",
    base_rev: Number(row.rev), payload: { ...row, ...change }, client_ts: new Date().toISOString() }).status).toBe("applied");
};
const serverMark = () => (server.row("plan_days", DAY)!.eaten_slots as Record<string, Mark>)["meal-1"];
const localMark = async () => ((await getRow(h, "plan_days", DAY)) as { eaten_slots: Record<string, Mark> }).eaten_slots["meal-1"];
async function tickThenUndo(undoStamp: (tick: string) => string) {
  const tick = new Date().toISOString();
  await saveEatenSlot(DAY, "meal-1", tick, tick); await pass();
  elsewhere({ swaps: { "meal-2": "oats" } });
  await saveEatenSlot(DAY, "meal-1", null, undoStamp(tick)); await pass(); await pass();
  expect(await allOps(h)).toEqual([]);
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  h = await resetTestAccount(); resetLiveCommits(); server = new FakeSyncServer(); await onDevice(device());
  server.seed("plan_days", DAY, { local_date: DAY, day_type_override: null, floor_day: false,
    swaps: {}, slot_notes: {}, item_overrides: {}, eaten_slots: {} });
  await pass();
});
afterEach(() => vi.useRealTimers());
describe("eaten mark stamps (audit L1-1)", () => {
  it("unticks on same/later-stamp Undo, bumps ties only, keeps normal/earlier stamps and respects later remote tick", async () => {
    await tickThenUndo((tick) => tick);
    expect([serverMark().eaten_at, Boolean(getDay(DAY)?.eaten?.["meal-1"]), server.row("plan_days", DAY)!.swaps])
      .toEqual([null, false, { "meal-2": "oats" }]);
    let undo = "";
    await tickThenUndo((tick) => (undo = new Date(Date.parse(tick) + 60_000).toISOString()));
    expect(serverMark()).toMatchObject({ eaten_at: null, changed_at: undo });
    expect(getDay(DAY)?.eaten?.["meal-1"]).toBeFalsy();

    const at = "2026-10-09T12:00:00.000Z", untick = "2026-10-09T12:05:00.000Z";
    await saveEatenSlot(DAY, "meal-1", at, at); await saveEatenSlot(DAY, "meal-1", null, at);
    const bumped = await localMark();
    expect([bumped.eaten_at, Date.parse(bumped.changed_at) > Date.parse(at)]).toEqual([null, true]);
    await saveEatenSlot(DAY, "meal-1", at, at); expect(await localMark()).toMatchObject({ eaten_at: at, changed_at: at });
    await saveEatenSlot(DAY, "meal-1", null, untick);
    expect(await localMark()).toMatchObject({ eaten_at: null, changed_at: untick });
    const ahead = "2026-10-09T13:00:00.000Z", corrected = "2026-10-09T12:01:00.000Z";
    await saveEatenSlot(DAY, "meal-1", ahead, ahead); await saveEatenSlot(DAY, "meal-1", null, corrected);
    expect(await localMark()).toMatchObject({ eaten_at: null, changed_at: corrected });
  });
  it("keeps a physically later remote tick after an ahead-clock tick and corrected-clock undo", async () => {
    const t0 = Date.now();
    vi.setSystemTime(t0 + 60 * 60_000); const skewed = new Date().toISOString(); await saveEatenSlot(DAY, "meal-1", skewed, skewed);
    vi.setSystemTime(t0 + 60_000); await saveEatenSlot(DAY, "meal-1", null, new Date().toISOString());
    vi.setSystemTime(t0 + 120_000); const remote = new Date().toISOString();
    elsewhere({ eaten_slots: { "meal-1": { eaten_at: remote, changed_at: remote } } });
    vi.setSystemTime(t0 + 61 * 60_000); await pass(); await pass(); await pass();
    expect([await allOps(h), serverMark()]).toEqual([[], { eaten_at: remote, changed_at: remote }]);
  });
});
