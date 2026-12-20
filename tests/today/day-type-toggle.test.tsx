import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import DayTypeChip from "@/components/DayTypeChip";
import DayTypeMenu from "@/components/DayTypeMenu";
import { dayTypeFor } from "@/lib/plan";
import {
  createChoiceGate, dayTypeChipName, dayTypeChoiceChanges, dayTypeChoices, dayTypeLabel,
  dayTypeNowNote, nextChoiceAction, type DayTypeChoice,
} from "@/lib/plan-day";
import { dayTypeChoicePatch, savePlanDay, saveSlotNote, saveSwap, toggleFloorDay } from "@/lib/plan-day-client";
import { getDay, updateDay } from "@/lib/store";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { enqueue, enqueueWithRow } from "@/lib/sync/outbox";
import { resolveTargets } from "@/lib/targets";
import type { DayType, Settings, StoredDay } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";

let h: AccountHandle;
const MON = "2026-09-07", TUE = "2026-09-08", WED = "2026-09-09";
const D = { legacy: "2026-10-05", create: "2026-10-06", mirror: "2026-10-07", keep: "2026-10-08",
  boundary: "2026-10-09", fail: "2026-10-10", noLock: "2026-10-11", floor: "2026-10-12", swap: "2026-10-13", note: "2026-10-14" };
const PINNED_OFF: Settings = {
  trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true, slotTimes: {}, shiftMinutes: 0, changedAt: null,
  activeTargetProfile: {
    revision: 1, source: "derived", effectiveFrom: MON,
    training: { kcal: 2200, protein: 135, carbs: 230, fat: 80 }, rest: { kcal: 1800, protein: 135, carbs: 130, fat: 80 },
    pins: { trainingKcal: null, restKcal: null, proteinG: null },
    inputs: { effectiveDate: MON, weightKg: 60, weightSource: "onboarding", trainingWeekdays: [1, 3, 4, 5],
      activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1" },
  },
};
const rowSeg = (markup: string, label: string) => markup.split("<button").find((p) => p.includes(`>${label}</span>`)) ?? "";
const choiceBy = (dt: DayType, date: string, locked: boolean, id: string) => dayTypeChoices(dt, date, locked).find((c) => c.id === id)!;
const menu = (dt: DayType, date: string, locked: boolean, error?: string, saving = false) =>
  renderToStaticMarkup(<DayTypeMenu date={date} dayType={dt} locked={locked} saving={saving} error={error} onChoose={() => {}} onClose={() => {}} />);

describe("day-type choice logic and markup", () => {
  it.each([
    ["training-10", MON, false, "training", "training-10"], ["rest", TUE, false, "rest", "training-10"],
    ["rest", MON, true, "rest", "training-10"], ["training-7-fasted", WED, false, "training", "training-7-fasted"],
  ] as const)("builds choices for %s %s locked=%s", (dt, date, locked, cur, train) => {
    const rows = dayTypeChoices(dt, date, locked);
    expect(rows.map((c) => c.label)).toEqual(["Training day", "Rest day", "Follow the schedule"]);
    expect([rows.filter((c) => c.current).map((c) => c.id), rows[0].dayType]).toEqual([[cur], train]);
  });

  it.each([
    ["training-10", MON, false, "training", false, "close"], ["rest", TUE, false, "rest", false, "close"],
    ["rest", MON, true, "rest", false, "close"], ["training-10", MON, false, "rest", true, "save"],
    ["rest", TUE, false, "training", true, "save"], ["rest", WED, true, "training", true, "save"],
    ["training-10", MON, false, "clear", false, "close"], ["rest", MON, true, "clear", true, "save"],
  ] as const)("evaluates change and action for %s %s %s", (dt, date, locked, id, changes, action) => {
    const c = choiceBy(dt, date, locked, id);
    expect(dayTypeChoiceChanges(c, dt, locked)).toBe(changes);
    expect([nextChoiceAction({ saving: false, dayType: dt, locked }, c), nextChoiceAction({ saving: true, dayType: dt, locked }, c)])
      .toEqual([action, "ignore"]);
  });

  it("formats copy, enforces single-flight gate, renders chip/menu states, and keeps protein fixed", async () => {
    expect([dayTypeNowNote("training-10", false), dayTypeNowNote("rest", true)])
      .toEqual(["Training day on the schedule", "Locked as a rest day — calories follow."]);
    expect([dayTypeLabel("rest", undefined), dayTypeLabel("training-10", undefined), dayTypeLabel("training-7-fasted", undefined),
      dayTypeLabel("training-10", "rest"), dayTypeLabel("rest", "training-10"), dayTypeLabel("rest", "training-7-fasted")])
      .toEqual(["Rest day", "Training day", "Training · fasted 7am", "Locked as a rest day", "Locked as a training day", "Locked as a training day"]);
    expect([dayTypeChipName("rest", true), dayTypeChipName("training-10", false), dayTypeChipName("training-7-fasted", false)])
      .toEqual(["Day type: rest day, locked. Change", "Day type: training day, on the schedule. Change",
        "Day type: fasted training day, on the schedule. Change"]);
    const makeChooser = (write: (c: DayTypeChoice) => Promise<void>) => {
      const gate = createChoiceGate();
      return async (c: DayTypeChoice) => {
        const a = nextChoiceAction({ saving: gate.saving(), dayType: "training-10", locked: false }, c);
        if (a !== "save") return a === "ignore" ? "ignored" : "closed";
        gate.claim(); try { await write(c); } finally { gate.release(); } return "saved";
      };
    };
    const writes: string[] = []; let settle!: () => void;
    const choose = makeChooser(async (c) => { writes.push(c.dayType ?? "clear"); await new Promise<void>((r) => { settle = r; }); });
    const [tr, re] = dayTypeChoices("training-10", MON, false), cl = choiceBy("rest", MON, true, "clear");
    const first = choose(re);
    expect(await Promise.all([choose(re), choose(tr), choose(cl)])).toEqual(["ignored", "ignored", "ignored"]);
    settle(); expect([await first, writes]).toEqual(["saved", ["rest"]]);
    const tries: string[] = [];
    const flaky = makeChooser(async (c) => { tries.push(c.id); if (tries.length === 1) throw new Error("offline"); });
    await expect(flaky(re)).rejects.toThrow("offline"); expect([await flaky(re), tries]).toEqual(["saved", ["rest", "rest"]]);
    const open = renderToStaticMarkup(<DayTypeChip dayType="training-10" override={undefined} open={false} onOpen={() => {}} />);
    expect(open).toContain('aria-label="Day type: training day, on the schedule. Change"');
    expect(open).toContain('aria-expanded="false"'); expect(open).toContain('aria-haspopup="menu"'); expect(open).toContain("Training day");
    const locked = renderToStaticMarkup(<DayTypeChip dayType="rest" override="rest" open onOpen={() => {}} />);
    expect(locked).toContain('aria-label="Day type: rest day, locked. Change"'); expect(locked).toContain('aria-expanded="true"');
    expect(locked).toContain("Locked as a rest day"); expect(locked).toMatch(/class="tap .*min-w-0|min-w-0.*class="tap /); expect(locked).toContain("truncate");
    const lockedRest = menu("rest", WED, true);
    expect(rowSeg(lockedRest, "Rest day")).toContain('aria-checked="true"'); expect(lockedRest.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(rowSeg(lockedRest, "Training day")).toContain("Usual slot times"); expect(lockedRest).not.toMatch(/Wednesday|fasted/);
    expect(lockedRest).toContain("Now: Locked as a rest day — calories follow.");
    const train = menu("training-10", MON, false);
    const failed = menu("training-10", MON, false, "Couldn't save. Try again.");
    const busy = menu("training-10", MON, false, undefined, true);
    expect(rowSeg(train, "Training day")).toContain("<svg");
    expect(rowSeg(train, "Rest day")).not.toContain("<svg");
    expect(rowSeg(train, "Follow the schedule")).not.toContain("<svg");
    expect(failed).toContain("Couldn&#x27;t save. Try again.");
    expect(busy).toContain('aria-busy="true"');
    for (const label of ["Training day", "Rest day", "Follow the schedule"]) {
      expect(rowSeg(train, label)).not.toContain('disabled=""'); expect(rowSeg(failed, label)).toContain('class="tap ');
      expect(rowSeg(busy, label)).toContain('disabled=""');
    }
    const restM = resolveTargets(choiceBy("training-10", MON, false, "rest").dayType ?? "rest", PINNED_OFF)!.macros;
    const trainM = resolveTargets("training-10", PINNED_OFF)!.macros, fastedM = resolveTargets("training-7-fasted", PINNED_OFF)!.macros;
    expect([restM.protein, fastedM.protein, restM]).toEqual([trainM.protein, restM.protein, PINNED_OFF.activeTargetProfile!.rest]);
    expect(restM.kcal).toBeLessThan(PINNED_OFF.activeTargetProfile!.training.kcal);
  });
});

describe("savePlanDay, today writes, and enqueueWithRow", () => {
  beforeEach(async () => { h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); });

  it("queues creates, minimal updates, null clears, failure rollback, today wrappers, and atomic mirror ops", async () => {
    await savePlanDay(D.legacy, { dayTypeOverride: "rest" }); expect(getDay(D.legacy)?.dayTypeOverride).toBe("rest");
    await savePlanDay(D.legacy, { dayTypeOverride: null }); expect(getDay(D.legacy)?.dayTypeOverride).toBeUndefined();
    h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory();
    await savePlanDay(D.create, { dayTypeOverride: "rest" });
    expect((await allOps(h))[0]).toMatchObject({ entity: "plan_days", entity_id: D.create, kind: "create",
      payload: { local_date: D.create, day_type_override: "rest", floor_day: false, swaps: {}, slot_notes: {}, item_overrides: {} } });
    expect((await getRow(h, "plan_days", D.create))?.day_type_override).toBe("rest");
    const edited = { coffee: { baseMealId: "coffee-latte", components: [{ name: "Whole milk", qty: 1, unit: "cup",
      role: "free", macros: { kcal: 168, protein: 8, carbs: 12, fat: 9 } }] } };
    await putRow(h, "plan_days", D.mirror, { local_date: D.mirror, floor_day: true, swaps: { lunch: "meal-9" },
      slot_notes: { breakfast: "half portion" }, item_overrides: edited, eaten_slots: {}, rev: 4 });
    await savePlanDay(D.mirror, { dayTypeOverride: "rest" });
    expect((await allOps(h)).at(-1)).toMatchObject({ kind: "update", base_rev: 4, payload: { local_date: D.mirror, day_type_override: "rest" },
      base_fields: { day_type_override: null } });
    expect(await getRow(h, "plan_days", D.mirror)).toMatchObject({ day_type_override: "rest", floor_day: true,
      swaps: { lunch: "meal-9" }, slot_notes: { breakfast: "half portion" }, item_overrides: edited });
    updateDay(D.keep, { floorDay: true, swaps: { "meal-2": "meal-3" }, notes: { "meal-1": "big one" }, dayTypeOverride: "training-10" });
    await savePlanDay(D.keep, { dayTypeOverride: "rest" });
    expect((await allOps(h)).at(-1)?.payload).toMatchObject({
      day_type_override: "rest", floor_day: true, swaps: { "meal-2": "meal-3" }, slot_notes: { "meal-1": "big one" },
    });
    await savePlanDay(D.keep, { dayTypeOverride: null });
    expect([(await allOps(h)).at(-1)?.payload, getDay(D.keep)?.dayTypeOverride]).toEqual([{ local_date: D.keep, day_type_override: null }, undefined]);
    const clear = choiceBy("rest", D.boundary, true, "clear"); expect(dayTypeChoicePatch(clear)).toStrictEqual({ dayTypeOverride: null });
    await savePlanDay(D.boundary, { dayTypeOverride: "rest" }); await savePlanDay(D.boundary, dayTypeChoicePatch(clear));
    expect((await getRow(h, "plan_days", D.boundary))?.day_type_override).toBeNull();
    await savePlanDay(D.noLock, { dayTypeOverride: "rest" }); await savePlanDay(D.noLock, { floorDay: true });
    expect((await allOps(h)).at(-1)?.payload).toEqual({ local_date: D.noLock, floor_day: true });
    expect(await getRow(h, "plan_days", D.noLock)).toMatchObject({ day_type_override: "rest", floor_day: true });
    await savePlanDay(WED, dayTypeChoicePatch(dayTypeChoices("rest", WED, true)[0]));
    expect(dayTypeFor(WED, getDay(WED)?.dayTypeOverride)).toBe("training-10");
    const saved: string[] = [], realWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { localStorage: { getItem: () => null, setItem: (_k: string, v: string) => saved.push(v) } };
    try { await expect(savePlanDay(D.fail, { floorDay: true, swaps: { "meal-2": () => "bad" } as unknown as StoredDay["swaps"] })).rejects.toThrow(); }
    finally { (globalThis as { window?: unknown }).window = realWin; }
    expect([saved.length, getDay(D.fail)]).toEqual([0, undefined]);
    await toggleFloorDay(D.floor); expect(getDay(D.floor)?.floorDay).toBe(true);
    await toggleFloorDay(D.floor); expect(getDay(D.floor)?.floorDay).toBe(false);
    updateDay(D.swap, { swaps: { "meal-1": "meal-4" } });
    await saveSwap(D.swap, "meal-2", "meal-9"); expect(getDay(D.swap)?.swaps).toEqual({ "meal-1": "meal-4", "meal-2": "meal-9" });
    await saveSwap(D.swap, "meal-2", null); expect(getDay(D.swap)?.swaps).toEqual({ "meal-1": "meal-4" });
    await saveSlotNote(D.note, "meal-1", "  half portion  "); expect(getDay(D.note)?.notes).toEqual({ "meal-1": "half portion" });
    await saveSlotNote(D.note, "meal-1", "   "); expect(getDay(D.note)?.notes).toEqual({});
    h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory();
    const mirrorOp = { op_id: "op-1", entity: "plan_days", entity_id: D.mirror, kind: "create", base_rev: null,
      payload: { local_date: D.mirror, day_type_override: "rest" }, client_ts: "2026-10-07T12:00:00.000Z" } as const;
    await expect(enqueueWithRow(h, { local_date: D.mirror, rev: 1 },
      { ...mirrorOp, op_id: "op-x", entity_id: D.create, payload: { local_date: D.create, day_type_override: "rest" } })).rejects.toThrow(/row key/);
    await expect(enqueueWithRow(h, { local_date: D.mirror, swaps: { lunch: () => "bad" } }, mirrorOp)).rejects.toThrow();
    expect([await allOps(h), await getRow(h, "plan_days", D.mirror)]).toEqual([[], undefined]);
    await enqueueWithRow(h, { ...mirrorOp.payload, rev: 1 }, mirrorOp);
    expect((await getRow(h, "plan_days", D.mirror))?.day_type_override).toBe("rest");
    await enqueue(h, { ...mirrorOp, op_id: "op-2", entity_id: D.create, payload: { local_date: D.create, day_type_override: null } });
    expect([(await allOps(h)).map((o) => o.op_id), await getRow(h, "plan_days", D.create)]).toEqual([["op-1", "op-2"], undefined]);
  });
});
