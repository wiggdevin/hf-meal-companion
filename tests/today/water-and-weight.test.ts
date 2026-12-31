import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyRead, deleteMorningWeight, headerPillLb, latestWeighInKg, readWater, saveMorningWeight,
  TARGETS_PARTIAL_MESSAGE, waterLineFor, type DatedWater,
} from "@/lib/today/water-and-weight";
import { clampPending, createWaterScrub, SCRUB_HOLD_MS, SCRUB_SLOP_PX, scrubSteps, type ScrubClock } from "@/lib/today/water-scrub";
import { createSaveGuard, parseWeightInput, WEIGHT_INVALID_MESSAGE, WEIGHT_RANGE_MESSAGE } from "@/lib/today/weight-input";
import { lbToKg } from "@/lib/health/units";
import { HEALTH_DAILY_CACHE_NAME } from "@/lib/health-client";
import { defaultSettings, getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { putRow } from "@/lib/sync/idb";
import { TargetFloorError, TargetRevisionQueuedError } from "@/lib/targets/client";
import { resetTestAccount } from "@/tests/helpers/account";
import { bindAccount, type AccountHandle } from "@/lib/device/account";
import { OTHER_ACCOUNT } from "./_fixtures";

let h: AccountHandle;
const BASE_SETTINGS = {
  sex: "female" as const, birthYear: 1996, heightCm: 165, weightKg: 60,
  activityLevel: "moderate" as const, goal: "recomp" as const, trainingWeekdays: [1, 3, 4, 5],
};
const rev = (id: string, revision: number, effectiveFrom: string, extra: object = {}) => ({
  id: `00000000-0000-4000-8000-${id}`, revision, source: "derived" as const, effectiveFrom,
  training: { kcal: 2016, protein: 154, carbs: 190, fat: 71 }, rest: { kcal: 1864, protein: 154, carbs: 152, fat: 71 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: { effectiveDate: effectiveFrom, weightKg: 60, weightSource: "weigh-in" as const, trainingWeekdays: [1, 3, 4, 5],
    activity: "moderate" as const, goal: "recomp" as const, goalRateBpWeek: 0, formulaName: "profile-energy-v1" }, ...extra,
});
const resetProfile = (extra: object = {}) => saveStore({ ...loadStore(), settings: { ...defaultSettings(), ...BASE_SETTINGS, ...extra }, days: {} });
const jsonRes = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const okWeight = (kg = 77.1107029) => async () => jsonRes({ kg, sampleId: "s" });

function stubLocalStorage() {
  const cells = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => cells.get(k) ?? null, setItem: (k: string, v: string) => void cells.set(k, String(v)),
    removeItem: (k: string) => void cells.delete(k), clear: () => cells.clear(),
    key: (i: number) => [...cells.keys()][i] ?? null, get length() { return cells.size; },
  } as Storage;
}

beforeEach(async () => {
  h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); stubLocalStorage();
  saveStore({ ...loadStore(), settings: defaultSettings(), days: {} });
});

describe("water line, morning weight, scrub, and input guards", () => {
  it("tags water reads by date, drops stale cross-day reads, and computes manual/auto/zero goals", async () => {
    expect(await readWater("2026-09-17", "training-10")).toEqual({ date: "2026-09-17", cups: 0, goal: 8, unit: "oz", goalMode: "auto" });
    await putRow(h, "water_log", "2026-09-17", { local_date: "2026-09-17", cups: 3 });
    await putRow(h, "water_log", "2026-09-18", { local_date: "2026-09-18", cups: 9 });
    const [wed, thu] = [readWater("2026-09-17", "training-10"), readWater("2026-09-18", "training-10")];
    let state: DatedWater | undefined = await thu; state = await wed;
    expect(waterLineFor(state, "2026-09-18")).toBeUndefined();
    expect(waterLineFor(await thu, "2026-09-18")).toEqual({ cups: 9, goal: 8, unit: "oz", goalMode: "auto" });
    expect([applyRead(await thu, "2026-09-17", await wed), applyRead(await thu, "2026-09-18", await wed), applyRead(await thu, "2026-09-17", undefined)])
      .toEqual([await wed, await thu, undefined]);
    expect(await readWater("2026-09-17", "rest", 97.52)).toMatchObject({ goal: 16, goalMode: "auto" });
    expect(await readWater("2026-09-17", "training-10", 97.52)).toMatchObject({ goal: 18 });
    await putRow(h, "user_settings", "settings", { water_goal_cups_training: 10, water_goal_cups_rest: 6 });
    expect(await readWater("2026-09-17", "training-10")).toMatchObject({ cups: 3, goal: 10, goalMode: "manual" });
    expect(await readWater("2026-09-17", "rest")).toMatchObject({ cups: 3, goal: 6 });
  });

  it("writes locally first, sends tz, reverts safely, isolates switches, derives targets, and reads/deletes weight", async () => {
    const stored = () => getDay("2026-09-17")?.weightLb, order: string[] = []; let body: unknown;
    expect(await saveMorningWeight("2026-09-17", 170, () => { order.push(`stored:${stored()}`); }, {
      tz: "America/Los_Angeles", fetchImpl: async (_u, init) => { order.push("posted"); body = JSON.parse(String(init?.body)); throw new TypeError("offline"); },
    })).toBeNull();
    expect([order, body]).toEqual([["stored:170", "posted"], { localDate: "2026-09-17", lb: 170, tz: "America/Los_Angeles" }]);
    const repaints = vi.fn();
    expect(await saveMorningWeight("2026-09-17", 10, repaints, { fetchImpl: async () => jsonRes({}, 422) })).toBe("Could not save that weight.");
    expect([stored(), repaints.mock.calls.length]).toEqual([170, 2]);
    saveStore({ ...loadStore(), days: {} });
    expect(await saveMorningWeight("2026-09-17", 10, () => {}, { fetchImpl: async () => jsonRes({}, 422) })).toBe("Could not save that weight.");
    expect(stored()).toBeUndefined();
    let releaseA!: () => void;
    const a = saveMorningWeight("2026-09-17", 10, () => {}, { fetchImpl: async () => { await new Promise<void>((r) => { releaseA = r; }); return jsonRes({}, 422); } });
    await Promise.resolve(); await saveMorningWeight("2026-09-17", 171, () => {}, { fetchImpl: okWeight(77.564) });
    releaseA(); await a; expect(stored()).toBe(171);
    resetProfile();
    const r2 = rev("000000000001", 2, "2026-09-19", { inputs: { ...rev("x", 1, "2026-09-19").inputs, weightKg: 77.111 } });
    const wt = vi.fn(async () => ({ revision: r2 }));
    await saveMorningWeight("2026-09-19", 170, () => {}, { fetchImpl: okWeight(), writeTargets: wt, targetDate: "2026-09-19" });
    expect(wt).toHaveBeenCalledWith(expect.objectContaining({ today: "2026-09-19", latestWeighInKg: 77.111, trainingWeekdays: [1, 3, 4, 5], source: "derived" }),
      expect.objectContaining({ fetchImpl: expect.any(Function), queueOnFailure: true }));
    expect(loadStore().settings.activeTargetProfile).toEqual(r2);
    resetProfile({ trainingKcal: 2200 });
    const pinWrite = vi.fn(async (i: { source: string; today: string }) => ({ revision: rev("000000000001", 1, i.today, { source: i.source }) }));
    await saveMorningWeight("2026-09-19", 170, () => {}, { fetchImpl: okWeight(), writeTargets: pinWrite as never, targetDate: "2026-09-19" });
    expect(pinWrite).toHaveBeenCalledWith(expect.objectContaining({ source: "manual", settings: expect.objectContaining({ trainingKcal: 2200 }) }), expect.any(Object));
    saveStore({ ...loadStore(), days: { "2026-09-18": { date: "2026-09-18", weightLb: 165 } } });
    const back = vi.fn(); await saveMorningWeight("2026-09-17", 170, () => {}, { fetchImpl: okWeight(), writeTargets: back, targetDate: "2026-09-19" });
    expect(back).not.toHaveBeenCalled();
    // The copy took the right weight over from another phone, and the targets still rest on the wrong one.
    saveStore({ ...loadStore(), days: { "2026-09-19": { date: "2026-09-19", weightLb: 170 } }, settings: { ...loadStore().settings, activeTargetProfile: { ...r2, inputs: { ...r2.inputs, weightKg: 85, weightSource: "weigh-in" } }, targetHistory: undefined } });
    const right = vi.fn(async () => ({ revision: rev("000000000002", 3, "2026-09-19", { inputs: { ...r2.inputs, weightKg: 77.111, weightSource: "weigh-in" } }) }));
    for (let i = 0; i < 2; i += 1) await saveMorningWeight("2026-09-19", 170, () => {}, { fetchImpl: okWeight(), writeTargets: right as never, targetDate: "2026-09-19" });
    expect(right).toHaveBeenCalledTimes(1);
    resetProfile(); const reqId = "00000000-0000-4000-8000-000000000099";
    expect(await saveMorningWeight("2026-09-19", 170, () => {}, { detailed: true, fetchImpl: okWeight(),
      writeTargets: vi.fn(async () => { throw new TargetRevisionQueuedError(reqId); }), targetDate: "2026-09-19" }))
      .toEqual({ ok: true, partial: "targets", message: TARGETS_PARTIAL_MESSAGE, previousTargetRevisionId: null, targetRequestId: reqId });
    const sentence = "That is less than your minimum of 150 g of protein a day. Choose 150 g or more.";
    const refusal = new TargetFloorError("protein", "training", 150, sentence), msg = `Weight saved. Your targets were not changed: ${sentence}`;
    resetProfile();
    expect(await saveMorningWeight("2026-09-19", 170, () => {}, { detailed: true, fetchImpl: okWeight(),
      writeTargets: vi.fn(async () => { throw refusal; }), targetDate: "2026-09-19" }))
      .toEqual({ ok: true, partial: "targets", message: msg, previousTargetRevisionId: null });
    const refusalOpts = {
      fetchImpl: okWeight(77.5),
      writeTargets: vi.fn(async () => { throw refusal; }),
      targetDate: "2026-09-19",
    };
    expect(await saveMorningWeight("2026-09-19", 171, () => {}, refusalOpts)).toBe(msg);
    const savedTz = process.env.TZ; process.env.TZ = "UTC"; vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T23:59:59.000Z") });
    try {
      const cur = rev("000000000008", 8, "2026-09-18"), next = rev("000000000009", 9, "2026-10-06");
      resetProfile({ activeTargetProfile: cur, targetHistory: [cur, next], targetHistorySince: cur.effectiveFrom });
      let resolveFn!: (v: { revision: typeof cur }) => void;
      const mid = vi.fn<(input: { today: string }) => Promise<{ revision: typeof cur }>>(() => new Promise((r) => { resolveFn = r; }));
      const p = saveMorningWeight("2026-10-05", 170, () => {}, { fetchImpl: okWeight(), writeTargets: mid as never });
      await vi.waitFor(() => expect(mid).toHaveBeenCalled()); expect(mid.mock.calls[0]?.[0]).toMatchObject({ today: "2026-10-05" });
      vi.setSystemTime(new Date("2026-10-06T00:00:05.000Z")); resolveFn({ revision: rev("000000000010", 10, "2026-10-05") }); await p;
      expect(loadStore().settings.activeTargetProfile?.id).toBe(next.id);
    } finally { vi.useRealTimers(); if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz; }
    let answer!: (r: Response) => void; const sw = vi.fn(), cb = vi.fn();
    const pending = saveMorningWeight("2026-09-17", 10, cb, { fetchImpl: () => new Promise<Response>((r) => { answer = r; }), writeTargets: sw, detailed: true });
    await vi.waitFor(() => expect(answer).toBeDefined()); bindAccount(OTHER_ACCOUNT);
    saveStore({ ...loadStore(), days: { "2026-09-17": { date: "2026-09-17", weightLb: 10, updatedAt: "2026-09-17T00:00:00.000Z" } } });
    cb.mockClear(); answer(jsonRes({ status: 422, message: "no" }, 422));
    await expect(pending).resolves.toMatchObject({ ok: false }); expect([stored(), sw.mock.calls.length, cb.mock.calls.length]).toEqual([10, 0, 0]);
    h = await resetTestAccount();
    saveStore({ ...loadStore(), days: { "2026-09-17": { date: "2026-09-17", weightLb: 170 }, "2026-09-21": { date: "2026-09-21", weightLb: 165 } } });
    localStorage.setItem(`smc:u:${h.userId}:${HEALTH_DAILY_CACHE_NAME}`, JSON.stringify({ fetchedAt: "2026-09-19T12:00:00.000Z",
      response: { days: [{ local_date: "2026-09-18", body_mass_kg: 76.5, steps: null, active_kcal: null, sleep_minutes: null,
        resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [],
        provenance: { body_mass: { kind: "health_auto_export", end: "2026-09-18T12:00:00.000Z" } },
      }], sources: [] } }));
    expect(latestWeighInKg("2026-09-19")).toBe(76.5); expect(latestWeighInKg("2026-09-17")).toBeCloseTo(77.111, 3);
    for (const status of [204, 404]) {
      const f = vi.fn(async () => new Response(null, { status }));
      await expect(deleteMorningWeight("2026-09-17", { fetchImpl: f })).resolves.toEqual({ ok: true });
      expect(f).toHaveBeenCalledWith("/api/health/weigh-in?date=2026-09-17", expect.objectContaining({ method: "DELETE" }));
    }
    const reason = "Weight kept — log the right weight to replace it";
    await expect(deleteMorningWeight("2026-09-17", { fetchImpl: async () => jsonRes({ error: "unavailable" }, 503) })).resolves.toEqual({ ok: false, reason });
    await expect(deleteMorningWeight("2026-09-17", { fetchImpl: async () => { throw new TypeError("offline"); } })).resolves.toEqual({ ok: false, reason });
    expect([headerPillLb("2026-09-17", undefined), headerPillLb("2026-09-17", 170)]).toEqual([null, 170]);
  });

  it("keeps meals, logs, pulled days and settings that change while the target request runs", async () => {
    const TODAY = "2026-09-19", landed = rev("000000000002", 2, TODAY);
    resetProfile();
    let release!: () => void;
    const slow = vi.fn(() => new Promise<{ revision: typeof landed }>((r) => { release = () => r({ revision: landed }); }));
    const start = () => saveMorningWeight(TODAY, 170, () => {}, { fetchImpl: okWeight(), writeTargets: slow, targetDate: TODAY });
    const run = start(); await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    const apple = { id: "e1", name: "Apple", macros: { kcal: 95, protein: 0, carbs: 25, fat: 0 }, at: `${TODAY}T10:00:00.000Z` };
    updateDay(TODAY, { eaten: { "meal-1": `${TODAY}T08:00:00.000Z` }, extras: [apple] as never });
    updateDay("2026-09-18", { weightLb: 169 });
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, shiftMinutes: 30 } });
    release(); expect(await run).toBeNull();
    expect(getDay(TODAY)).toMatchObject({ weightLb: 170, eaten: { "meal-1": `${TODAY}T08:00:00.000Z` }, extras: [apple] });
    expect(getDay("2026-09-18")).toMatchObject({ weightLb: 169 });
    expect(loadStore().settings).toMatchObject({ shiftMinutes: 30, activeTargetProfile: { id: landed.id } });

    // Another account signs in during the request: nothing of the first one lands there.
    resetProfile(); slow.mockClear();
    const switched = start(); await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    bindAccount(OTHER_ACCOUNT);
    saveStore({ ...loadStore(), days: { [TODAY]: { date: TODAY, extras: [apple] as never } } });
    const other = loadStore();
    release(); await switched;
    expect(loadStore()).toEqual(other);
  });

  it(`handles water scrub (${SCRUB_HOLD_MS} ms) and weight input/save-guard bounds`, () => {
    const rig = () => {
      let pending: (() => void) | null = null;
      const clock: ScrubClock = { setTimeout: (fn) => { pending = fn; return 1; }, clearTimeout: () => { pending = null; } };
      const ports = { onHold: vi.fn(), onStep: vi.fn(), onCommit: vi.fn(), onCancel: vi.fn() };
      return { ports, fire: () => { const fn = pending; pending = null; fn?.(); }, scrub: createWaterScrub(ports, clock) };
    };
    expect([scrubSteps(0), scrubSteps(10), scrubSteps(24), scrubSteps(48), scrubSteps(100), scrubSteps(150), scrubSteps(200), scrubSteps(-100)])
      .toEqual([0, 0, 1, 2, 8, 15, 24, -8]);
    expect([clampPending(-9, 3), clampPending(40, 3, 30), clampPending(5, 3)]).toEqual([-3, 27, 5]);
    const tap = rig(); tap.scrub.down(100, 50, 4); expect(tap.scrub.up()).toBe("tap"); expect(tap.ports.onHold).not.toHaveBeenCalled();
    const hold = rig(); hold.scrub.down(100, 50, 4); hold.fire(); hold.scrub.move(124, 52); hold.scrub.move(150, 70); hold.scrub.move(150, 70);
    expect([hold.ports.onStep.mock.calls.map(([n]) => n), hold.scrub.up()]).toEqual([[1, 3], "commit"]); expect(hold.ports.onCommit).toHaveBeenCalledExactlyOnceWith(3);
    const zero = rig(); zero.scrub.down(100, 50, 4); zero.fire(); zero.scrub.move(160, 50); zero.scrub.move(100, 50);
    expect(zero.scrub.up()).toBe("cancel"); expect(zero.ports.onCancel).toHaveBeenCalledOnce();
    const slop = rig(); slop.scrub.down(100, 50, 4); slop.scrub.move(100, 50 + SCRUB_SLOP_PX + 1); slop.fire();
    expect([slop.ports.onHold.mock.calls.length, slop.scrub.up()]).toEqual([0, "none"]);
    const esc = rig(); esc.scrub.down(100, 50, 4); esc.fire(); esc.scrub.move(200, 50); esc.scrub.cancel();
    expect([esc.ports.onCancel.mock.calls.length, esc.scrub.up(), esc.ports.onCommit.mock.calls.length]).toEqual([1, "none", 0]);
    expect([parseWeightInput("170"), parseWeightInput("169.5"), parseWeightInput("44.0925"), parseWeightInput("881.849")])
      .toEqual([{ valid: true, lb: 170 }, { valid: true, lb: 169.5 }, { valid: true, lb: 44.0925 }, { valid: true, lb: 881.849 }]);
    for (const bad of ["", "  ", "abc", "0", "-5"]) expect(parseWeightInput(bad)).toEqual({ valid: false, message: WEIGHT_INVALID_MESSAGE });
    for (const out of ["10", "1000", "44.0902", "881.8513"]) expect(parseWeightInput(out)).toEqual({ valid: false, message: WEIGHT_RANGE_MESSAGE });
    expect([lbToKg(44.0925), lbToKg(881.849), lbToKg(44.0902), lbToKg(881.8513)]).toEqual([20, 400, 19.999, 400.001]);
    const g = createSaveGuard(); expect([g.claim(), g.claim(), g.claim()]).toEqual([true, false, false]);
    g.release(); expect([g.claim(), g.claim()]).toEqual([true, false]);
  });
});
