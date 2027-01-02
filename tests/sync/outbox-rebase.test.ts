// W011 slice 2 (A165, A138, A164, A168), A141/B091 (plan days), B014/A139/A077 (notes), A078 (re-star).
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, getRow, mealSnapshotEpoch, settleSnapshotForget, snapshotInputWrites } from "@/lib/sync/idb";
import { applyResult, enqueueWithRow } from "@/lib/sync/outbox";
import { listFavorites, setFavorite } from "@/lib/favorites-client";
import type { OpResult } from "@/lib/sync/types";
import { addCups, addCupsWithRev, setCups, undoAddedCups } from "@/lib/water-client";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveItemOverride, savePlanDay, saveSlotNote, saveSwap, toggleFloorDay } from "@/lib/plan-day-client";
import { addExtra, getDay } from "@/lib/store";
import { resetLiveCommits } from "@/lib/log/live-commits";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { device, onDevice } from "@/tests/helpers/sync-devices";
import type { AccountHandle } from "@/lib/device/account";
import { applyLogGut } from "@/lib/coach/apply-gut";
import { gutRowId } from "@/lib/sync/gut-days";
import type { SlotOverride } from "@/lib/types";
import { DAY, EMPTY_FOODS, EMPTY_PLAN_DAY, logNoteFixture, mockLogBrowserClient } from "./_fixtures";
import { applyElsewhere, freshSync, syncPass } from "./_harness";

let server: FakeSyncServer; let h: AccountHandle;
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => EMPTY_FOODS }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => mockLogBrowserClient((id) => server.row("log_entries", id)) }));

const reset = async () => {
  h = await freshSync({ fakeDate: true }); resetLiveCommits();
  server = new FakeSyncServer(); await onDevice(device());
};
const pass = (n = 1) => syncPass(h, server, n);
const elsewhere = (entity: "water_log" | "plan_days" | "log_entries" | "gut_log", key: string, c: Record<string, unknown>) =>
  applyElsewhere(server, entity, key, c);
const seedWater = async (c: number) => { server.seed("water_log", DAY, { local_date: DAY, cups: c }); await pass(); };
const cups = async () => Number((await getRow(h, "water_log", DAY))?.cups);
const note = logNoteFixture();
const FAVORITE_REF = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(reset);
afterEach(() => { vi.useRealTimers(); });

describe("water taps, echoes & holds (A138, A164, A168)", () => {
  it("keeps a newer tap across in-flight push answer and concurrent settle (A138)", async () => {
    await seedWater(4); await addCups(DAY, 1);
    server.duringPush = async () => { await addCups(DAY, 1); };
    await pass(); expect(await cups()).toBe(6);
    await addCups(DAY, 1); await pass(2); expect([server.row("water_log", DAY)?.cups, await allOps(h)]).toEqual([7, []]);

    await reset(); await seedWater(4); await addCups(DAY, 1);
    const [op] = await allOps(h); const applied = server.apply(op) as Extract<OpResult, { status: "applied" }>;
    await Promise.all([applyResult(h, applied, op), addCups(DAY, 1)]);
    expect(await cups()).toBe(6); await pass(); expect(server.row("water_log", DAY)?.cups).toBe(6);
  });
  it.each([["a minus", () => addCups(DAY, -1)], ["a lower typed count", () => setCups(DAY, 6)]])(
    "keeps %s made while the merged count waits to be sent", async (_name, lower) => {
      await seedWater(4); await addCups(DAY, 1); elsewhere("water_log", DAY, { cups: 7 });
      await pushOutbox(h, { fetchFn: server.fetch }); expect(await cups()).toBe(7);
      await lower(); expect((await allOps(h)).map((op) => op.base_rev)).toEqual([2, 3]);
      await pass(3); expect([await cups(), server.row("water_log", DAY)?.cups, await allOps(h)]).toEqual([6, 6, []]);
    });
  it("still merges a count another phone raised after the minus, and refuses an undo of merged water", async () => {
    await seedWater(4); await addCups(DAY, 1); elsewhere("water_log", DAY, { cups: 7 });
    await pushOutbox(h, { fetchFn: server.fetch }); await addCups(DAY, -1);
    elsewhere("water_log", DAY, { cups: 9 });
    await pass(4); expect([await cups(), server.row("water_log", DAY)?.cups, await allOps(h)]).toEqual([9, 9, []]);

    await reset(); await seedWater(4); const added = await addCupsWithRev(DAY, 1, h);
    elsewhere("water_log", DAY, { cups: 5 }); await pushOutbox(h, { fetchFn: server.fetch });
    expect(await undoAddedCups(DAY, 1, added.cups, added.rev ?? undefined, h)).toBe(false);
    await pass(3); expect([await cups(), server.row("water_log", DAY)?.cups]).toEqual([5, 5]);
  });
  it("never rolls back past a queued tap on a pulled echo (A164)", async () => {
    await seedWater(3); await addCups(DAY, 1); await pass(); await addCups(DAY, 1);
    server.nextPush = "down"; await pass(); expect(await cups()).toBe(5);
    await addCups(DAY, 1); await pass(2); expect(server.row("water_log", DAY)?.cups).toBe(6);
  });
  it("re-reads held changes after duplicate settle, including after a failed pull (A168)", async () => {
    server.seed("plan_days", DAY, EMPTY_PLAN_DAY(DAY));
    await pass(); await savePlanDay(DAY, { floorDay: true }); server.nextPush = "lost"; await pass();
    elsewhere("plan_days", DAY, { swaps: { "meal-1": "oats" } }); await pass(2);
    expect([await allOps(h), getDay(DAY)?.swaps?.["meal-1"]]).toEqual([[], "oats"]);
    expect(await getRow(h, "plan_days", DAY)).toMatchObject({ rev: 3, floor_day: true, swaps: { "meal-1": "oats" } });

    await seedWater(3); await addCups(DAY, 1); server.nextPush = "lost"; await pass();
    elsewhere("water_log", DAY, { cups: 9 }); await pass();
    server.nextPull = "down"; await expect(pullChanges(h, undefined, { fetchFn: server.fetch })).rejects.toThrow();
    await pass(); expect(await getRow(h, "water_log", DAY)).toMatchObject({ rev: 3, cups: 9 });
  });
});

describe("per-row queuing, folding, echoes & snapshot epoch (A165, WARN 3, A077)", () => {
  it("never lets a second note edit undo a remote move; sends one op per row oldest-first", async () => {
    server.seed("log_entries", note.entryId, note.entry); addExtra(DAY, note.card);
    await pass(); await saveExtraNote(DAY, note.entryId, "felt fine"); await saveExtraNote(DAY, note.entryId, "felt fine, then good");
    elsewhere("log_entries", note.entryId, { local_date: "2026-10-10", slot: "meal-1", eaten_at: "2026-10-10T12:00:00.000Z" });
    await pass(4); expect(await allOps(h)).toEqual([]);
    expect(server.row("log_entries", note.entryId)).toMatchObject({
      local_date: "2026-10-10", slot: "meal-1", eaten_at: "2026-10-10T12:00:00.000Z", note: "felt fine, then good",
    });
    await reset(); await seedWater(1); await addCups(DAY, 1); await addCups(DAY, 1);
    await pass(); expect(server.received.map((op) => op.base_rev)).toEqual([1]);
    await pass(); expect([server.received.map((op) => op.base_rev), server.row("water_log", DAY)?.cups]).toEqual([[1, 2], 3]);
  });
  it("folds queued gut_log and note edits into one rebase", async () => {
    const ID = "dddddddd-4444-4444-8444-444444444444";
    server.seed("gut_log", ID, { id: ID, local_date: DAY, state: "fine", note: null });
    await pass(); const row = (await getRow(h, "gut_log", ID))!;
    elsewhere("gut_log", ID, { note: "after the gym" });
    for (const [state, base_rev, rev] of [["iffy", 1, 2], ["flare", 2, 3]] as const) {
      vi.setSystemTime(Date.now() + 1_000);
      await enqueueWithRow(h, { ...row, state, rev }, { op_id: crypto.randomUUID(), entity: "gut_log",
        entity_id: ID, kind: "update", base_rev, payload: { id: ID, local_date: DAY, state }, client_ts: new Date().toISOString() });
    }
    await pass(); expect(await allOps(h)).toHaveLength(1);
    expect((await allOps(h))[0]).toMatchObject({ base_rev: 2, payload: { state: "flare", note: "after the gym" } });
    await pass(); expect([await allOps(h), server.row("gut_log", ID)]).toMatchObject([[], { state: "flare", note: "after the gym" }]);

    const f = logNoteFixture("abababab-7777-4777-8777-777777777777");
    server.seed("log_entries", f.entryId, f.entry); addExtra(DAY, f.card);
    await pass(); await saveExtraNote(DAY, f.entryId, "felt fine"); await saveExtraNote(DAY, f.entryId, "felt fine, then good");
    vi.setSystemTime(Date.now() + 1_000); elsewhere("log_entries", f.entryId, { note: "a bit heavy" });
    await pass(4); expect(await allOps(h)).toEqual([]);
    expect(String(server.row("log_entries", f.entryId)?.note).split("\n").sort()).toEqual(["a bit heavy", "felt fine, then good"]);
  });
  it.each([
    ["a star tapped off, on", null, [false, true]], ["a star tapped off, on, off", null, [false, true, false]],
    ["a removed star tapped on, off", "2026-10-01T00:00:00.000Z", [true, false]],
  ])("keeps the last tap on screen through the conflict of its own quick taps: %s", async (_name, deleted_at, taps) => {
    const REF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", shown = async () => (await listFavorites()).some((r) => r.id === REF);
    server.seed("favorites_foods", REF, { food_ref_id: REF, sort: 1, deleted_at }); if (!deleted_at) await pass(); // a phone keeps no row of a removed star
    for (const tap of taps) await setFavorite("food", REF, tap, undefined, h);
    const last = taps.at(-1), seen = [await shown()];
    for (let i = 0; i < 5; i += 1) { await pass(); seen[i + 1] = await shown(); }
    expect(seen).toEqual(Array(6).fill(last));
    expect([await allOps(h), server.row("favorites_foods", REF)?.deleted_at]).toEqual([[], last ? null : expect.any(String)]);
  });
  it("keeps a star off that another phone removed while this phone taps it off, on, off", async () => {
    const REF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", shown = async () => (await listFavorites()).some((r) => r.id === REF);
    server.seed("favorites_foods", REF, { food_ref_id: REF, sort: 1, deleted_at: null }); await pass();
    expect(server.apply({ op_id: crypto.randomUUID(), entity: "favorites_foods", entity_id: REF, kind: "delete",
      base_rev: Number(server.row("favorites_foods", REF)?.rev), payload: {}, client_ts: new Date().toISOString() }).status).toBe("applied");
    for (const tap of [false, true, false]) await setFavorite("food", REF, tap, undefined, h);
    await pushOutbox(h, { fetchFn: server.fetch }); // sent before the phone reads the other phone's change
    const seen = [await shown()];
    for (let i = 1; i < 5; i += 1) { await pass(); seen[i] = await shown(); }
    expect(seen).toEqual(Array(5).fill(false));
    await setFavorite("food", REF, true, undefined, h); await pass(3);
    expect([await shown(), await allOps(h), server.row("favorites_foods", REF)?.deleted_at]).toEqual([true, [], null]);
  });
  describe("a check-in tapped here while another phone changes the same day", () => {
    let ID: string;
    const there = (kind: "update" | "delete" | "restore", payload = {}) => expect(server.apply({ op_id: crypto.randomUUID(), entity: "gut_log", entity_id: ID, kind,
      base_rev: Number(server.row("gut_log", ID)?.rev), payload, client_ts: new Date().toISOString() }).status).toBe("applied");
    const tapFlare = async () => { vi.setSystemTime(Date.now() + 1_000);
      expect((await applyLogGut({ kind: "log_gut", date: DAY, state: "flare", actionId: "a", flagged: [] } as never, { tz: "UTC" })).status).toBe("applied"); };
    const send = async () => { vi.setSystemTime(Date.now() + 1_000); await pushOutbox(h, { fetchFn: server.fetch }); };
    const onBoth = async () => [await getRow(h, "gut_log", ID), server.row("gut_log", ID)].map((row) => (row && !row.deleted_at ? row.state : null));
    beforeEach(async () => {
      ID = await gutRowId(h.userId, DAY);
      server.seed("gut_log", ID, { id: ID, local_date: DAY, tz: "UTC", state: "iffy", note: null, deleted_at: null });
    });

    it("keeps it, however often the other phone restores and removes the day's check-in in between", async () => {
      there("delete"); await tapFlare(); const tappedAt = new Date().toISOString();
      for (let i = 0; i < 3; i += 1) {
        await send(); expect(await onBoth()).toEqual(["flare", null]);
        expect((await allOps(h)).map((op) => [op.kind, op.payload.state])).toEqual([["restore", undefined], ["update", "flare"]]);
        there("restore"); there("delete");
      }
      expect((await allOps(h))[1].client_ts).toBe(tappedAt);
      await pass(4); expect([await allOps(h), await onBoth(), getDay(DAY)?.gut]).toEqual([[], ["flare", "flare"], "flare"]);
      const sent = server.received.length; await pass(2); expect(server.received).toHaveLength(sent);
    });
    it("gives way to a later tap on the other phone, and does not bring that one back once it is removed", async () => {
      await tapFlare(); vi.setSystemTime(Date.now() + 1_000); there("update", { state: "good" });
      await send(); expect(await onBoth()).toEqual(["good", "good"]);
      there("delete"); await pass(4); expect([await allOps(h), await onBoth(), getDay(DAY)?.gut]).toEqual([[], [null, null], undefined]);

      await tapFlare(); await send(); there("restore"); vi.setSystemTime(Date.now() + 1_000); there("update", { state: "iffy" });
      await pass(4); expect([await allOps(h), await onBoth()]).toEqual([[], ["iffy", "iffy"]]);
    });
  });
  it("holds a pulled delete echo while a re-star is queued & bumps snapshot epoch on writes/holds", async () => {
    const [REF, ID] = ["eeeeeeee-5555-4555-8555-555555555555", "ffffffff-6666-4666-8666-666666666666"];
    await setFavorite("food", REF, true, { name: "Rice" }, h); await pass(2);
    await setFavorite("food", REF, false, undefined, h); await pushOutbox(h, { fetchFn: server.fetch });
    await setFavorite("food", REF, true, undefined, h); await pullChanges(h, undefined, { fetchFn: server.fetch });
    expect(await getRow(h, "favorites_foods", REF)).toMatchObject({ deleted_at: null });
    await setFavorite("food", REF, false, undefined, h); await pass(3);
    expect([await allOps(h), server.row("favorites_foods", REF)?.deleted_at]).toEqual([[], expect.any(String)]);
    expect((await listFavorites()).map((r) => r.id)).not.toContain(REF);

    server.seed("user_foods", ID, { id: ID, name: "Rice" });
    const before = snapshotInputWrites(h.userId);
    await pullChanges(h, undefined, { fetchFn: server.fetch });
    expect(snapshotInputWrites(h.userId)).toBeGreaterThan(before);
    await settleSnapshotForget(h); const epoch = await mealSnapshotEpoch(h);
    const row = (await getRow(h, "user_foods", ID))!;
    await enqueueWithRow(h, { ...row, name: "Brown rice" }, { op_id: crypto.randomUUID(), entity: "user_foods",
      entity_id: ID, kind: "update", base_rev: 1, payload: { id: ID, name: "Brown rice" }, client_ts: new Date().toISOString() });
    await settleSnapshotForget(h); const queued = await mealSnapshotEpoch(h); expect(queued).toBeGreaterThan(epoch);
    server.apply({ op_id: crypto.randomUUID(), entity: "user_foods", entity_id: ID, kind: "update",
      base_rev: 1, payload: { name: "White rice" }, client_ts: new Date().toISOString() });
    await pullChanges(h, undefined, { fetchFn: server.fetch }); await settleSnapshotForget(h);
    expect(await mealSnapshotEpoch(h)).toBeGreaterThan(queued);
  });
});

describe("plan_days merge (A141, B091, WARN 4), two-device notes (B014, A139, A077) & re-star (A078)", () => {
  const later = () => vi.setSystemTime(Date.now() + 60_000);
  const serverDay = () => server.row("plan_days", DAY)!;
  const leftovers = (title: string): SlotOverride => ({ baseMealId: null, title, followPlan: false,
    components: [{ name: title, qty: 1, unit: "whole", role: "free", macros: { kcal: 400, protein: 30, carbs: 40, fat: 12 } }] });
  const seedPair = async (entity: "plan_days" | "log_entries", id: string, row: Record<string, unknown>, init?: () => void) => {
    server.seed(entity, id, row); const [phone, tablet] = [device(), device()];
    for (const d of [phone, tablet]) { await onDevice(d); init?.(); await pass(); }
    return { phone, tablet };
  };
  const racePlan = async (pEdit: () => Promise<unknown>, tEdit: () => Promise<unknown>) => {
    await reset(); const pair = await seedPair("plan_days", DAY, EMPTY_PLAN_DAY(DAY));
    await onDevice(pair.phone); await pEdit(); later();
    await onDevice(pair.tablet); await tEdit(); await pass();
    await onDevice(pair.phone); await pass(2); return pair;
  };
  it("merges Floor Day + swaps, overrides, same-slot winner, slot notes, and sends delta+base_fields", async () => {
    const { tablet } = await racePlan(async () => { await toggleFloorDay(DAY); await saveSwap(DAY, "meal-1", "oats"); },
      () => saveSwap(DAY, "meal-2", "eggs"));
    const merged = { floorDay: true, swaps: { "meal-1": "oats", "meal-2": "eggs" } };
    expect([await allOps(h), Object.keys(serverDay().item_overrides as object).sort(), getDay(DAY)])
      .toMatchObject([[], ["meal-1", "meal-2"], merged]);
    expect(serverDay()).toMatchObject({ floor_day: true, swaps: merged.swaps });
    await onDevice(tablet); await pass(); expect(getDay(DAY)).toMatchObject(merged);

    await racePlan(() => saveItemOverride(DAY, "meal-1", leftovers("Leftover chili")),
      () => saveItemOverride(DAY, "meal-3", leftovers("Pad thai")));
    const ov = serverDay().item_overrides as Record<string, { title?: string }>;
    expect([ov["meal-1"]?.title, ov["meal-3"]?.title, getDay(DAY)?.itemOverrides?.["meal-3"]?.title])
      .toEqual(["Leftover chili", "Pad thai", "Pad thai"]);

    await racePlan(() => saveSwap(DAY, "meal-1", "oats"), () => saveSwap(DAY, "meal-1", "eggs"));
    expect([serverDay().swaps, getDay(DAY)?.swaps]).toEqual([{ "meal-1": "eggs" }, { "meal-1": "eggs" }]);

    await reset(); const pair = await seedPair("plan_days", DAY, EMPTY_PLAN_DAY(DAY));
    await onDevice(pair.phone); await saveSwap(DAY, "meal-1", "oats"); later();
    await onDevice(pair.tablet); await saveSwap(DAY, "meal-1", "eggs"); await pass(); later();
    await onDevice(pair.phone); await toggleFloorDay(DAY); await pass(2);
    expect(serverDay()).toMatchObject({ floor_day: true, swaps: { "meal-1": "eggs" } });

    await racePlan(() => saveSlotNote(DAY, "meal-2", "ate half"), () => saveSlotNote(DAY, "meal-2", "skipped the rice"));
    expect(serverDay().slot_notes).toEqual({ "meal-2": "ate half\nskipped the rice" });

    await reset(); const { phone } = await seedPair("plan_days", DAY, EMPTY_PLAN_DAY(DAY));
    await onDevice(phone); await toggleFloorDay(DAY);
    expect((await allOps(h))[0]).toMatchObject({ payload: { local_date: DAY, floor_day: true }, base_fields: { floor_day: false } });
  });
  it("keeps both phones' notes once each, rewrites whole, and keeps clears cleared", async () => {
    const serverNote = () => server.row("log_entries", note.entryId)?.note;
    const mirrorNote = async () => (await getRow(h, "log_entries", note.entryId))?.note;
    const cardNote = () => getDay(DAY)?.extras?.find((e) => e.id === note.entryId)?.note;
    const moved = () => elsewhere("log_entries", note.entryId, { eaten_at: "2026-10-09T18:30:00.000Z" });
    const seedNotes = () => seedPair("log_entries", note.entryId, note.entry, () => addExtra(DAY, note.card));

    const p1 = await seedNotes();
    await onDevice(p1.phone); await saveExtraNote(DAY, note.entryId, "felt fine");
    await onDevice(p1.tablet); await saveExtraNote(DAY, note.entryId, "a bit heavy"); await pass();
    expect(serverNote()).toBe("a bit heavy");
    await onDevice(p1.phone); await pass(); moved(); await pass(3);
    expect([await allOps(h), serverNote(), await mirrorNote(), cardNote()])
      .toEqual([[], "felt fine\na bit heavy", "felt fine\na bit heavy", "felt fine\na bit heavy"]);
    await onDevice(p1.tablet); await pass(); expect(await mirrorNote()).toBe("felt fine\na bit heavy");

    const noteCases = [
      ["felt fine, then good", "felt fine, then good", "felt fine, then good"],
      ["", null, undefined],
    ] as const;
    for (const [next, expSrv, expCard] of noteCases) {
      await reset(); const p = await seedNotes();
      await onDevice(p.phone); await saveExtraNote(DAY, note.entryId, "felt fine"); await pass();
      if (next) expect(serverNote()).toBe("felt fine");
      await saveExtraNote(DAY, note.entryId, next); moved(); await pass(2);
      expect([await allOps(h), serverNote(), cardNote()]).toEqual([[], expSrv, expCard]);
      if (next) expect(server.row("log_entries", note.entryId)?.eaten_at).toBe("2026-10-09T18:30:00.000Z");
      else { await onDevice(p.tablet); await pass(); expect(await mirrorNote()).toBeNull(); }
    }
  });
  it("re-aims a re-star create as restore and restores the server row", async () => {
    await setFavorite("food", FAVORITE_REF, true, { name: "Rice" }, h); await pass();
    await setFavorite("food", FAVORITE_REF, false, undefined, h); await pass(2);
    expect(await getRow(h, "favorites_foods", FAVORITE_REF)).toBeUndefined();
    expect(server.row("favorites_foods", FAVORITE_REF)?.deleted_at).toBeTruthy();
    expect(await setFavorite("food", FAVORITE_REF, true, { name: "Rice" }, h)).toBe(true); await pass();
    expect((await allOps(h))[0]).toMatchObject({ entity: "favorites_foods", entity_id: FAVORITE_REF, kind: "restore", base_rev: 2 });
    expect(await getRow(h, "favorites_foods", FAVORITE_REF)).toMatchObject({ deleted_at: null, rev: 2 });
    await pass(); expect(server.row("favorites_foods", FAVORITE_REF)).toMatchObject({ deleted_at: null, rev: 3 });
    expect([await allOps(h), (await listFavorites()).map((r) => r.id)]).toEqual([[], [FAVORITE_REF]]);
  });
});
