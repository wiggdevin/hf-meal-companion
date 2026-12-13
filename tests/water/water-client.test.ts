import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, getLastError, getRow, putRow, wireOp } from "@/lib/sync/idb";
import { addCups, addCupsWithRev, getWater, readWaterSettings, setCups, setGoal, setWaterPrefs, undoAddedCups }
  from "@/lib/water-client";
import { applyResult } from "@/lib/sync/outbox";
import { putPulledRow, releasePullHolds } from "@/lib/sync/row-queue";
import type { ChangeRow } from "@/lib/sync/types";
import { lbToKg } from "@/lib/health/units";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";

let h: AccountHandle;

/** Flipped per test; read by the mocked write below (finding 66: a failed write must surface,
 *  not vanish as a silent unhandled rejection). */
const flags = vi.hoisted(() => ({ failWrite: false }));

vi.mock("@/lib/sync/idb", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/idb")>();
  return { ...actual,
    appendOpWithRow: vi.fn(async (...args: Parameters<typeof actual.appendOpWithRow>) => {
      if (flags.failWrite) throw new Error("QuotaExceededError");
      return actual.appendOpWithRow(...args);
    }) };
});

beforeEach(async () => {
  h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); flags.failWrite = false;
});

describe("water client", () => {
  it("adds a cup locally and never lets a subtraction go below zero", async () => {
    expect(await addCups("2026-09-19", 1)).toBe(1);
    expect(await addCups("2026-09-19", -3)).toBe(0);
    const ops = await allOps(h);
    expect(ops[0]).toMatchObject({ entity: "water_log", entity_id: "2026-09-19", kind: "create" });
  });

  it("takes back an add only while the day holds what it left: never twice, never over a correction", async () => {
    expect(await addCups("2026-09-19", 4)).toBe(4);
    expect(await addCups("2026-09-19", 2)).toBe(6);
    expect(await undoAddedCups("2026-09-19", 2, 6)).toBe(true);
    expect(await getRow(h, "water_log", "2026-09-19")).toMatchObject({ cups: 4 });
    expect(await undoAddedCups("2026-09-19", 2, 6)).toBe(false); // a second Undo
    expect(await addCups("2026-09-19", 2)).toBe(6);
    await setCups("2026-09-19", 4); // her own correction back to 4
    expect(await undoAddedCups("2026-09-19", 2, 6)).toBe(false);
    expect(await getRow(h, "water_log", "2026-09-19")).toMatchObject({ cups: 4 });
  });

  it("binds the row revision too: 6 → 5 → 6 since the add is not the row the add left", async () => {
    expect(await addCups("2026-09-19", 4)).toBe(4);
    const added = await addCupsWithRev("2026-09-19", 2);
    expect(added.cups).toBe(6);
    await setCups("2026-09-19", 5);
    await setCups("2026-09-19", 6);
    expect(await undoAddedCups("2026-09-19", 2, 6, added.rev!)).toBe(false);
    expect(await getRow(h, "water_log", "2026-09-19")).toMatchObject({ cups: 6 });
    const again = await addCupsWithRev("2026-09-19", 2);
    expect(await undoAddedCups("2026-09-19", 2, again.cups, again.rev!)).toBe(true);
  });

  it("surfaces a failed write instead of letting it vanish silently", async () => {
    flags.failWrite = true;
    await expect(addCups("2026-09-19", 1)).rejects.toThrow();
    expect(await getLastError(h)).not.toBeNull();
    expect(await getRow(h, "water_log", "2026-09-19")).toBeUndefined();
  });

  /** JG-013: a replayed coach card is one op on the server, so it answers `duplicate` and the day
   *  there stays 2. This phone goes back to the count it added to. One card on one phone adds once
   *  (tests/coach/replay-log.test.ts). */
  it("JG-013: a second device that replays an add shows the server's count once it answers duplicate", async () => {
    await putRow(h, "water_log", "2026-09-19", { local_date: "2026-09-19", cups: 2, rev: 1 });
    await addCupsWithRev("2026-09-19", 2, h, "aaaaaaaa-0000-4000-8000-0000000000f1");
    const [op] = await allOps(h);
    await applyResult(h, { op_id: op.op_id, status: "duplicate" }, op);
    expect(await allOps(h)).toEqual([]);
    expect(await getRow(h, "water_log", "2026-09-19")).toMatchObject({ cups: 2 });
  });

  it("JG-013: this phone's own add whose answer was lost keeps its count until its echo is read", async () => {
    const day = "2026-09-19";
    await putRow(h, "water_log", day, { local_date: day, cups: 2, rev: 1 });
    await addCupsWithRev(day, 2, h, "aaaaaaaa-0000-4000-8000-0000000000f2");
    const [op] = await allOps(h);
    // The pull that comes before every push finds the row as the server wrote it.
    const echo = { seq: 9, entity: "water_log", entity_key: day, op: "update", rev: 2,
      current: { local_date: day, cups: 4, rev: 2 } } as unknown as ChangeRow;
    expect(await putPulledRow(h, echo)).toBe("held");
    await applyResult(h, { op_id: op.op_id, status: "duplicate" }, op);
    expect(await allOps(h)).toEqual([]);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 4 });
    expect(await releasePullHolds(h, 12)).toBe(8); // the echo is read again
  });

  /** The day was set to 5 here, then a card added 2 that the server already had in an earlier count. */
  const setThenReplay = async () => {
    await putRow(h, "water_log", day, { local_date: day, cups: 4, rev: 1 });
    await setCups(day, 5);
    await addCupsWithRev(day, 2, h, "aaaaaaaa-0000-4000-8000-0000000000f4");
    const [set, add] = await allOps(h);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 7, rev: 3 });
    return { set, add };
  };
  const day = "2026-09-19";
  const row = (seq: number, cups: number, rev: number) => ({ seq, entity: "water_log", entity_key: day, op: "update",
    rev, current: { local_date: day, cups, rev } }) as unknown as ChangeRow;

  it("JG-013: the held echo of an earlier water edit does not stand for the replayed add", async () => {
    const { set, add } = await setThenReplay();
    expect(await putPulledRow(h, row(9, 5, 2))).toBe("held"); // the set landed, and its answer was lost
    await applyResult(h, { op_id: set.op_id, status: "duplicate" }, set);
    await applyResult(h, { op_id: add.op_id, status: "duplicate" }, add);
    expect(await allOps(h)).toEqual([]);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 5, rev: 2 });
    expect(await releasePullHolds(h, 12)).toBe(8);
    expect(await putPulledRow(h, row(9, 5, 2))).toBe("written");
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 5, rev: 2 });
  });

  it("JG-013: an answer that comes after another drain settled the add changes nothing", async () => {
    await putRow(h, "water_log", day, { local_date: day, cups: 2, rev: 1 });
    await addCupsWithRev(day, 2, h, "aaaaaaaa-0000-4000-8000-0000000000f6");
    const [add] = await allOps(h);
    await applyResult(h, { op_id: add.op_id, status: "duplicate" }, add);
    await addCups(day, 1);
    const [next] = await allOps(h);
    await applyResult(h, { op_id: next.op_id, status: "applied", rev: 2, seq: 2 }, next);
    await addCups(day, 1);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 4 });
    const later = [await allOps(h), await getRow(h, "water_log", day)];
    await applyResult(h, { op_id: add.op_id, status: "duplicate" }, add);
    expect([await allOps(h), await getRow(h, "water_log", day)]).toEqual(later);
  });

  it("JG-013: the add's own echo, held after the earlier edit's, keeps the count", async () => {
    const { set, add } = await setThenReplay();
    await putPulledRow(h, row(9, 5, 2));
    await putPulledRow(h, row(10, 7, 3));
    await applyResult(h, { op_id: set.op_id, status: "duplicate" }, set);
    await applyResult(h, { op_id: add.op_id, status: "duplicate" }, add);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 7, rev: 3 });
    expect(await releasePullHolds(h, 12)).toBe(8); // both are read again, from the first
  });

  it("JG-013: a revision held for an earlier add says nothing about a later one", async () => {
    const first = await setThenReplay();
    await putPulledRow(h, row(9, 5, 2));
    await putPulledRow(h, row(10, 7, 3));
    for (const op of [first.set, first.add]) await applyResult(h, { op_id: op.op_id, status: "duplicate" }, op);
    await releasePullHolds(h, 12);
    await putRow(h, "water_log", day, { local_date: day, cups: 1, rev: 1 }); // the day was started anew
    await addCupsWithRev(day, 2, h, "aaaaaaaa-0000-4000-8000-0000000000f5");
    const [add] = await allOps(h);
    await applyResult(h, { op_id: add.op_id, status: "duplicate" }, add);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 1, rev: 1 });
  });

  /** 2 cups, with a card from another phone already in them; the card is replayed here, then `then` runs
   *  before sync, and the replay answers `duplicate`. Answers the changes still to be sent. */
  const replayThen = async (then: () => Promise<unknown>) => {
    await putRow(h, "water_log", day, { local_date: day, cups: 2, rev: 1 });
    await addCupsWithRev(day, 2, h, "aaaaaaaa-0000-4000-8000-0000000000f6");
    const [card] = await allOps(h);
    await then();
    await applyResult(h, { op_id: card.op_id, status: "duplicate" }, card);
    return allOps(h);
  };

  it("JG-004: a tap behind a replayed card adds to the server's count, not to the card's", async () => {
    const [tap] = await replayThen(() => addCups(day, 1));
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 3, rev: 2 });
    // Another phone wrote the day meanwhile: the rebased op sends the same count.
    await applyResult(h, { op_id: tap.op_id, status: "conflict", current: { local_date: day, cups: 2, rev: 2 },
      current_rev: 2 } as never, tap);
    const sent = await allOps(h);
    expect(sent.map((op) => [op.payload.cups, op.base_rev])).toEqual([[3, 2]]);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 3 });
  });

  it("JG-004: every change behind a replayed card follows, and a count set to a number stays", async () => {
    const sent = await replayThen(async () => { await addCups(day, 1); await setCups(day, 6); await addCups(day, -1); });
    expect(sent.map((op) => [op.payload.cups, op.base_rev])).toEqual([[3, 1], [6, 2], [5, 3]]);
    expect(wireOp(sent[0])).not.toHaveProperty("added");
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 5, rev: 4 });
  });

  it("JG-004: a second replayed card behind the first goes back to the server's count too", async () => {
    const [second] = await replayThen(() => addCupsWithRev(day, 1, h, "aaaaaaaa-0000-4000-8000-0000000000f7"));
    await applyResult(h, { op_id: second.op_id, status: "duplicate" }, second);
    expect(await allOps(h)).toEqual([]);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 2, rev: 1 });
  });

  it("JG-013: a change made here since the replay is kept", async () => {
    const day = "2026-09-19";
    await putRow(h, "water_log", day, { local_date: day, cups: 2, rev: 1 });
    await addCupsWithRev(day, 2, h, "aaaaaaaa-0000-4000-8000-0000000000f3");
    const [op] = await allOps(h);
    await setCups(day, 7);
    await applyResult(h, { op_id: op.op_id, status: "duplicate" }, op);
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 7 });
    const [own] = await allOps(h);
    expect(own.payload).toMatchObject({ cups: 7 });
    await applyResult(h, { op_id: own.op_id, status: "duplicate" }, own); // not a card's add: only the op leaves
    expect(await getRow(h, "water_log", day)).toMatchObject({ cups: 7 });
  });

  it("sets an absolute count: two quick sets land on the last, never on their sum", async () => {
    await putRow(h, "water_log", "2026-09-19", { local_date: "2026-09-19", cups: 2, rev: 1 });
    // Both rendered from cups 2: as deltas these were +3 and +4 and stored 9 (audit b4b #4).
    const [first, second] = await Promise.all([setCups("2026-09-19", 5), setCups("2026-09-19", 6)]);
    expect([first, second]).toEqual([5, 6]);
    expect(await getRow(h, "water_log", "2026-09-19")).toMatchObject({ cups: 6, rev: 3 });
    expect((await allOps(h)).map((op) => op.base_rev)).toEqual([1, 2]);
    expect(await setCups("2026-09-19", 1)).toBe(1);
  });

  it("keeps the larger count when the local row is already ahead", async () => {
    await putRow(h, "water_log", "2026-09-19", { local_date: "2026-09-19", cups: 5, rev: 2 });
    expect(await addCups("2026-09-19", 1)).toBe(6);
    expect((await allOps(h))[0]).toMatchObject({ kind: "update", base_rev: 2 });
  });

  it("sends the whole settings row when she changes the goal", async () => {
    await putRow(h, "user_settings", "settings", { rev: 4, first_opened_at: "2026-09-01T00:00:00.000Z",
      training_kcal: 2400, rest_kcal: 2100, protein_g: 150, protein_locked: true,
      slot_times: { coffee: "06:30" }, shift_minutes: 0, water_goal_cups: 8,
      water_goal_cups_training: 8, water_goal_cups_rest: 7 });
    expect(await setGoal(10, "training-10")).toBe(10);
    const [op] = await allOps(h);
    expect(op).toMatchObject({ entity: "user_settings", entity_id: "settings", base_rev: 4 });
    expect(op.payload).toMatchObject({ training_kcal: 2400, protein_g: 150,
      water_goal_cups_training: 10, water_goal_cups_rest: 7 });
    const row = await getRow(h, "user_settings", "settings");
    expect(row).toMatchObject({ water_goal_cups_training: 10, water_goal_cups_rest: 7 });
  });

  it("edits the column that belongs to the viewed day's type", async () => {
    await putRow(h, "user_settings", "settings", { rev: 1, water_goal_cups: 8,
      water_goal_cups_training: 10, water_goal_cups_rest: 7 });
    expect(await setGoal(6, "rest")).toBe(6);
    const [op] = await allOps(h);
    expect(op.payload).toMatchObject({ water_goal_cups_training: 10, water_goal_cups_rest: 6 });
    expect(await getRow(h, "user_settings", "settings")).toMatchObject({
      water_goal_cups_training: 10, water_goal_cups_rest: 6 });
  });

  // T6 finding 4: a phone that upgrades from release A has only the legacy goal in IDB. Both
  // split goals must travel, or the untouched one lands on the server's default instead of hers.
  it("materializes both split goals from a legacy-only row before enqueueing", async () => {
    await putRow(h, "user_settings", "settings", { rev: 3, training_kcal: 2400,
      water_goal_cups: 10 });
    expect(await setGoal(6, "rest")).toBe(6);
    const [op] = await allOps(h);
    expect(op.kind).toBe("update");
    expect(op.payload).toMatchObject({ training_kcal: 2400, water_goal_cups: 10,
      water_goal_cups_training: 10, water_goal_cups_rest: 6 });
    expect(await getRow(h, "user_settings", "settings")).toMatchObject({ water_goal_cups: 10,
      water_goal_cups_training: 10, water_goal_cups_rest: 6 });
  });

  it("materializes both split goals on an empty IDB row, from 8", async () => {
    expect(await setGoal(6, "rest")).toBe(6);
    const [op] = await allOps(h);
    expect(op.kind).toBe("create");
    expect(op.payload).toMatchObject({ water_goal_cups: 8, water_goal_cups_training: 8,
      water_goal_cups_rest: 6 });
  });

  it("clamps a goal into the column's range", async () => {
    expect(await setGoal(99, "training-10")).toBe(30);
  });

  it("reads cups and the day's goal together: 8 cups with no weight, in ounces by default", async () => {
    expect(await getWater("2026-09-19", "training-10"))
      .toEqual({ cups: 0, goal: 8, unit: "oz", goalMode: "auto" });
    expect(await getWater("2026-09-19", "rest")).toEqual({ cups: 0, goal: 8, unit: "oz", goalMode: "auto" });
  });

  it("reads a hand-set rest goal on a rest day and the training goal on a training day", async () => {
    await putRow(h, "user_settings", "settings", { rev: 2, water_goal_cups: 8,
      water_goal_cups_training: 10, water_goal_cups_rest: 7 });
    expect(await getWater("2026-09-19", "training-10")).toMatchObject({ cups: 0, goal: 10, goalMode: "manual" });
    expect(await getWater("2026-09-19", "training-7-fasted")).toMatchObject({ goal: 10 });
    expect(await getWater("2026-09-19", "rest")).toMatchObject({ goal: 7 });
  });

  it("derives the goal from the weight when the account never set one: 215 lb is 128 oz", async () => {
    await putRow(h, "user_settings", "settings", { rev: 2, water_goal_cups: 8,
      water_goal_cups_training: 8, water_goal_cups_rest: 8, weight_kg: lbToKg(150) });
    // The caller's weight (the latest weigh-in) wins over the synced profile weight.
    expect(await getWater("2026-09-19", "rest", lbToKg(215))).toMatchObject({ goal: 16, goalMode: "auto" });
    // Without one, the profile weight answers: 150 lb is 88 oz, 11 cups.
    expect(await getWater("2026-09-19", "rest")).toMatchObject({ goal: 11 });
  });

  it("reads the unit and goal mode from diet_prefs.water", async () => {
    await putRow(h, "user_settings", "settings", { rev: 2, water_goal_cups_training: 10,
      water_goal_cups_rest: 10, weight_kg: lbToKg(215),
      diet_prefs: { flags: ["no_dairy"], water: { unit: "cups", goal: "auto" } } });
    expect(await getWater("2026-09-19", "rest")).toEqual({ cups: 0, goal: 16, unit: "cups", goalMode: "auto" });
  });

  it("changes the unit in one diet_prefs op that keeps the dietary flags", async () => {
    await putRow(h, "user_settings", "settings", { rev: 3, training_kcal: 2400,
      diet_prefs: { flags: ["no_dairy"], text: "Keep fibre gentle" } });
    expect(await setWaterPrefs({ unit: "ml" })).toEqual({ unit: "ml" });
    const [op] = await allOps(h);
    expect(op).toMatchObject({ entity: "user_settings", kind: "update", base_rev: 3 });
    expect(op.payload).toMatchObject({ training_kcal: 2400, diet_prefs: {
      flags: ["no_dairy"], text: "Keep fibre gentle", water: { unit: "ml" } } });
    expect((await readWaterSettings()).prefs).toEqual({ unit: "ml" });
  });

  it("puts the account in manual mode when a goal is set by hand", async () => {
    await putRow(h, "user_settings", "settings", { rev: 1, diet_prefs: { flags: [], water: { unit: "oz" } } });
    await setGoal(12, "rest");
    const [op] = await allOps(h);
    expect(op.payload).toMatchObject({ water_goal_cups_rest: 12,
      diet_prefs: { flags: [], water: { unit: "oz", goal: "manual" } } });
    expect(await getWater("2026-09-19", "rest", lbToKg(215))).toMatchObject({ goal: 12, goalMode: "manual" });
  });
});
