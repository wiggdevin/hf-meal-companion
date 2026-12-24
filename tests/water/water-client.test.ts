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
const flags = vi.hoisted(() => ({ failWrite: false }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/idb")>();
  return { ...actual, appendOpWithRow: vi.fn(async (...args: Parameters<typeof actual.appendOpWithRow>) => {
    if (flags.failWrite) throw new Error("QuotaExceededError");
    return actual.appendOpWithRow(...args);
  }) };
});

const DAY = "2026-09-19";
const id = (n: number) => `aaaaaaaa-0000-4000-8000-0000000000f${n}`;
const fresh = async () => { globalThis.indexedDB = new IDBFactory(); h = await resetTestAccount(); flags.failWrite = false; };
const seedW = (cups: number, rev = 1) => putRow(h, "water_log", DAY, { local_date: DAY, cups, rev });
const seedS = (data: Record<string, unknown>) => putRow(h, "user_settings", "settings", data);
const wRow = () => getRow(h, "water_log", DAY);
const ops = () => allOps(h);
const card = (n: number, cups = 2) => addCupsWithRev(DAY, cups, h, id(n));
const dup = (op: Parameters<typeof applyResult>[2]) => applyResult(h, { op_id: op.op_id, status: "duplicate" }, op);
const echo = (seq: number, cups: number, rev: number) =>
  ({ seq, entity: "water_log", entity_key: DAY, op: "update", rev, current: { local_date: DAY, cups, rev } }) as unknown as ChangeRow;
const setThenReplay = async () => {
  await seedW(4); await setCups(DAY, 5); await card(4);
  const [set, add] = await ops(); expect(await wRow()).toMatchObject({ cups: 7, rev: 3 }); return { set, add };
};
const replayThen = async (then: () => Promise<unknown>) => {
  await fresh(); await seedW(2); await card(6);
  const [c] = await ops(); await then(); await dup(c); return ops();
};

beforeEach(fresh);

describe("water client", () => {
  it("adds clamping at zero, surfaces failed writes, sets concurrently, and keeps larger rev", async () => {
    expect([await addCups(DAY, 1), await addCups(DAY, -3), (await ops())[0]])
      .toMatchObject([1, 0, { entity: "water_log", entity_id: DAY, kind: "create" }]);
    flags.failWrite = true; await expect(addCups(DAY, 1)).rejects.toThrow();
    expect(await getLastError(h)).not.toBeNull();
    await fresh(); await seedW(2);
    expect([await Promise.all([setCups(DAY, 5), setCups(DAY, 6)]), await wRow(), (await ops()).map((o) => o.base_rev)])
      .toMatchObject([[5, 6], { cups: 6, rev: 3 }, [1, 2]]);
    expect(await setCups(DAY, 1)).toBe(1);
    await seedW(5, 2); expect([await addCups(DAY, 1), (await ops()).at(-1)])
      .toMatchObject([6, { kind: "update", base_rev: 2 }]);
  });

  it("undoes an add only while the exact row and revision remain", async () => {
    expect([await addCups(DAY, 4), await addCups(DAY, 2), await undoAddedCups(DAY, 2, 6), await wRow(),
      await undoAddedCups(DAY, 2, 6)]).toMatchObject([4, 6, true, { cups: 4 }, false]);
    await addCups(DAY, 2); await setCups(DAY, 4); expect(await undoAddedCups(DAY, 2, 6)).toBe(false);
    const added = await addCupsWithRev(DAY, 2); expect(added.cups).toBe(6);
    await setCups(DAY, 5); await setCups(DAY, 6); expect(await undoAddedCups(DAY, 2, 6, added.rev!)).toBe(false);
    const again = await addCupsWithRev(DAY, 2); expect(await undoAddedCups(DAY, 2, again.cups, again.rev!)).toBe(true);
  });

  it("JG-013: handles duplicate replay, held own-add echo, and late duplicate after drain", async () => {
    await seedW(2); await card(1); await dup((await ops())[0]);
    expect([await ops(), await wRow()]).toEqual([[], expect.objectContaining({ cups: 2 })]);
    await fresh(); await seedW(2); await card(2); const [op] = await ops();
    expect(await putPulledRow(h, echo(9, 4, 2))).toBe("held"); await dup(op);
    expect([await ops(), await wRow(), await releasePullHolds(h, 12)])
      .toEqual([[], expect.objectContaining({ cups: 4 }), 8]);
    await fresh(); await seedW(2); await card(6); const [add] = await ops(); await dup(add); await addCups(DAY, 1);
    const [next] = await ops(); await applyResult(h, { op_id: next.op_id, status: "applied", rev: 2, seq: 2 }, next);
    await addCups(DAY, 1); const snap = await ops(); await dup(add);
    expect([await ops(), await wRow()]).toEqual([snap, expect.objectContaining({ cups: 4 })]);
  });

  it("JG-013: distinguishes an earlier edit's held echo from the add's own echo", async () => {
    const first = await setThenReplay(); expect(await putPulledRow(h, echo(9, 5, 2))).toBe("held");
    await dup(first.set); await dup(first.add);
    expect([await ops(), await wRow(), await releasePullHolds(h, 12), await putPulledRow(h, echo(9, 5, 2)), await wRow()])
      .toMatchObject([[], { cups: 5, rev: 2 }, 8, "written", { cups: 5, rev: 2 }]);
    await fresh(); const second = await setThenReplay();
    await putPulledRow(h, echo(9, 5, 2)); await putPulledRow(h, echo(10, 7, 3));
    await dup(second.set); await dup(second.add);
    expect([await wRow(), await releasePullHolds(h, 12)]).toMatchObject([{ cups: 7, rev: 3 }, 8]);
    await seedW(1); await card(5); await dup((await ops())[0]); expect(await wRow()).toMatchObject({ cups: 1, rev: 1 });
  });

  it("JG-004 / JG-013: rebases queued changes behind a replay, drops second replay, keeps local sets", async () => {
    const [tap] = await replayThen(() => addCups(DAY, 1)); expect(await wRow()).toMatchObject({ cups: 3, rev: 2 });
    await applyResult(h, { op_id: tap.op_id, status: "conflict", current: { local_date: DAY, cups: 2, rev: 2 },
      current_rev: 2 } as never, tap);
    expect([(await ops()).map((o) => [o.payload.cups, o.base_rev]), await wRow()])
      .toMatchObject([[[3, 2]], { cups: 3 }]);
    const sent = await replayThen(async () => { await addCups(DAY, 1); await setCups(DAY, 6); await addCups(DAY, -1); });
    expect([sent.map((o) => [o.payload.cups, o.base_rev]), "added" in wireOp(sent[0]), await wRow()])
      .toMatchObject([[[3, 1], [6, 2], [5, 3]], false, { cups: 5, rev: 4 }]);
    const [second] = await replayThen(() => card(7, 1)); await dup(second);
    expect([await ops(), await wRow()]).toEqual([[], expect.objectContaining({ cups: 2, rev: 1 })]);
    await fresh(); await seedW(2); await card(3); const [op] = await ops(); await setCups(DAY, 7); await dup(op);
    const [own] = await ops(); expect(own.payload).toMatchObject({ cups: 7 });
    await dup(own); expect(await wRow()).toMatchObject({ cups: 7 });
  });

  it("writes whole settings rows for split goals, materializes legacy/empty rows, and clamps", async () => {
    await seedS({ rev: 4, first_opened_at: "2026-09-01T00:00:00.000Z", training_kcal: 2400, rest_kcal: 2100,
      protein_g: 150, protein_locked: true, slot_times: { coffee: "06:30" }, shift_minutes: 0,
      water_goal_cups: 8, water_goal_cups_training: 8, water_goal_cups_rest: 7 });
    expect([await setGoal(10, "training-10"), (await ops())[0], await setGoal(6, "rest"),
      await getRow(h, "user_settings", "settings")]).toMatchObject([10, { entity: "user_settings", entity_id: "settings",
      base_rev: 4, payload: { training_kcal: 2400, protein_g: 150, water_goal_cups_training: 10, water_goal_cups_rest: 7 } },
      6, { water_goal_cups_training: 10, water_goal_cups_rest: 6 }]);
    await fresh(); await seedS({ rev: 3, training_kcal: 2400, water_goal_cups: 10 });
    expect([await setGoal(6, "rest"), (await ops())[0]]).toMatchObject([6, { kind: "update",
      payload: { training_kcal: 2400, water_goal_cups: 10, water_goal_cups_training: 10, water_goal_cups_rest: 6 } }]);
    await fresh(); vi.stubGlobal("fetch", async (url: string) => url.includes("/ops") ? new Response(null, { status: 503 }) : Response.json({ changes: [], next_cursor: 0, has_more: false }));
    expect([await setGoal(6, "rest"), (await ops())[0], await setGoal(99, "training-10")]).toMatchObject([6,
      { kind: "create", payload: { water_goal_cups: 8, water_goal_cups_training: 8, water_goal_cups_rest: 6 } }, 30]);
    vi.unstubAllGlobals();
  });

  it("reads auto/manual goals, weight precedence, and diet_prefs.water updates", async () => {
    expect([await getWater(DAY, "training-10"), await getWater(DAY, "rest")]).toEqual([
      { cups: 0, goal: 8, unit: "oz", goalMode: "auto" }, { cups: 0, goal: 8, unit: "oz", goalMode: "auto" }]);
    await seedS({ rev: 2, water_goal_cups: 8, water_goal_cups_training: 10, water_goal_cups_rest: 7 });
    expect([await getWater(DAY, "training-10"), await getWater(DAY, "training-7-fasted"), await getWater(DAY, "rest")])
      .toMatchObject([{ cups: 0, goal: 10, goalMode: "manual" }, { goal: 10 }, { goal: 7 }]);
    await seedS({ rev: 2, water_goal_cups: 8, water_goal_cups_training: 8, water_goal_cups_rest: 8, weight_kg: lbToKg(150) });
    expect([await getWater(DAY, "rest", lbToKg(215)), await getWater(DAY, "rest")])
      .toMatchObject([{ goal: 16, goalMode: "auto" }, { goal: 11 }]);
    await seedS({ rev: 2, water_goal_cups_training: 10, water_goal_cups_rest: 10, weight_kg: lbToKg(215),
      diet_prefs: { flags: ["no_dairy"], water: { unit: "cups", goal: "auto" } } });
    expect(await getWater(DAY, "rest")).toEqual({ cups: 0, goal: 16, unit: "cups", goalMode: "auto" });
    await seedS({ rev: 3, training_kcal: 2400, diet_prefs: { flags: ["no_dairy"], text: "Keep fibre gentle" } });
    expect([await setWaterPrefs({ unit: "ml" }), (await ops())[0], (await readWaterSettings()).prefs]).toMatchObject([
      { unit: "ml" }, { entity: "user_settings", kind: "update", base_rev: 3, payload: { training_kcal: 2400,
        diet_prefs: { flags: ["no_dairy"], text: "Keep fibre gentle", water: { unit: "ml" } } } }, { unit: "ml" }]);
    await fresh(); await seedS({ rev: 1, diet_prefs: { flags: [], water: { unit: "oz" } } }); await setGoal(12, "rest");
    expect([(await ops()).at(-1)?.payload, await getWater(DAY, "rest", lbToKg(215))]).toMatchObject([
      { water_goal_cups_rest: 12, diet_prefs: { flags: [], water: { unit: "oz", goal: "manual" } } },
      { goal: 12, goalMode: "manual" }]);
  });
});
