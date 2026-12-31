import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { expectAppliedToken, useTz } from "./_w4c1_helpers";

const mocks = vi.hoisted(() => ({
  addCups: vi.fn(), undoAddedCups: vi.fn(), drainWeighIns: vi.fn(), cancelPendingTargetRevision: vi.fn(),
  getDay: vi.fn(), loadStore: vi.fn(), restoreTargetRevisionOnline: vi.fn(), saveMorningWeight: vi.fn(),
  saveStore: vi.fn(), saveWeighIn: vi.fn(), syncProfileSettings: vi.fn(), updateDay: vi.fn(),
}));
vi.mock("@/lib/water-client", () => ({
  addCups: mocks.addCups, undoAddedCups: mocks.undoAddedCups,
  addCupsWithRev: async (date: string, cups: number) => ({ cups: await mocks.addCups(date, cups), rev: 7 }),
}));
vi.mock("@/lib/store", () => ({
  getDay: mocks.getDay, loadStore: mocks.loadStore, saveStore: mocks.saveStore, updateDay: mocks.updateDay,
}));
vi.mock("@/lib/targets/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/targets/client")>()),
  cancelPendingTargetRevision: mocks.cancelPendingTargetRevision,
  restoreTargetRevisionOnline: mocks.restoreTargetRevisionOnline,
}));
vi.mock("@/lib/today/water-and-weight", async (orig) => ({
  ...(await orig<typeof import("@/lib/today/water-and-weight")>()), saveMorningWeight: mocks.saveMorningWeight,
}));
vi.mock("@/lib/health/weigh-in-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/health/weigh-in-client")>()), drainWeighIns: mocks.drainWeighIns, saveWeighIn: mocks.saveWeighIn,
}));
vi.mock("@/lib/coach/apply-profile", () => ({
  targetBasis: vi.fn(() => "[]"), targetChoices: vi.fn(() => "[]"), targetPredecessorFor: vi.fn(() => undefined), syncProfileSettings: mocks.syncProfileSettings,
}));

import { applyLogWater, applyLogWeight, undoLogWater, undoLogWeight } from "@/lib/coach/apply-body";

const DATE = "2026-09-19";
const PREV_ID = "00000000-0000-4000-8000-000000000001";
const KEPT = "Weight kept — log the right weight to replace it";
const RESTORED = {
  id: "00000000-0000-4000-8000-000000000002", revision: 3, source: "derived" as const, effectiveFrom: DATE,
  training: { kcal: 2100, protein: 120, carbs: 228, fat: 80 }, rest: { kcal: 1800, protein: 120, carbs: 153, fat: 80 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: { effectiveDate: DATE, weightKg: 57, weightSource: "weigh-in" as const,
    trainingWeekdays: [1, 3, 4, 5], activity: "moderate" as const, goal: "recomp" as const, formulaName: "profile-energy-v1" },
};
const water = (ml: number) => applyLogWater({ kind: "log_water", actionId: "water", flagged: [], date: DATE, ml });
const weight = async (actionId: string, opts: Parameters<typeof applyLogWeight>[1] = { tz: "UTC" }) =>
  expectAppliedToken(await applyLogWeight({ kind: "log_weight", actionId, flagged: [], date: DATE, kg: 58.1 }, opts), "log_weight");

let h: AccountHandle;
beforeEach(async () => {
  vi.clearAllMocks();
  h = await resetTestAccount();
  mocks.addCups.mockResolvedValue(2);
  mocks.drainWeighIns.mockResolvedValue({ posted: 0, pending: 0 });
  mocks.getDay.mockReturnValue({ date: DATE, weightLb: 125 });
  mocks.loadStore.mockReturnValue({ days: {}, settings: { activeTargetProfile: { id: PREV_ID } } });
  mocks.cancelPendingTargetRevision.mockResolvedValue(undefined);
  mocks.restoreTargetRevisionOnline.mockResolvedValue(RESTORED);
  mocks.saveMorningWeight.mockResolvedValue({ ok: true, previousTargetRevisionId: PREV_ID });
  mocks.saveWeighIn.mockResolvedValue(null);
});

describe("coach body logging", () => {
  it("logs ml as whole cups, refuses sips, and guards undo against changed or legacy counts", async () => {
    const token = expectAppliedToken(await water(480), "log_water");
    expect(mocks.addCups).toHaveBeenCalledWith(DATE, 2);
    expect(token).toMatchObject({ cups: 2, after: 2, afterRev: 7 });
    mocks.undoAddedCups.mockResolvedValueOnce(true);
    await undoLogWater(token);
    expect(mocks.undoAddedCups).toHaveBeenLastCalledWith(DATE, 2, 2, 7);

    mocks.undoAddedCups.mockResolvedValueOnce(false);
    await expect(undoLogWater({ kind: "log_water", date: DATE, cups: 2, after: 6 })).rejects.toThrow("Water has changed since");
    mocks.addCups.mockClear();
    mocks.undoAddedCups.mockClear();
    await expect(undoLogWater({ kind: "log_water", date: DATE, cups: 2 })).rejects.toThrow("Edit the count");
    expect(mocks.addCups).not.toHaveBeenCalled();
    expect(mocks.undoAddedCups).not.toHaveBeenCalled();
  });

  it.each([[500, 2], [120, 1], [150, 1], [600, 3], [1000, 4]])("logs %i ml as %i whole cups", async (ml, cups) => {
    const token = expectAppliedToken(await water(ml), "log_water");
    expect(mocks.addCups).toHaveBeenLastCalledWith(DATE, cups);
    expect(token.cups).toBe(cups);
  });

  it.each([20, 100, 119])("does not promote a %i ml sip to a whole cup", async (ml) => {
    mocks.addCups.mockClear();
    expect((await water(ml)).status).toBe("failed");
    expect(mocks.addCups).not.toHaveBeenCalled();
  });

  it("converts kg to lb and restores prior weight and target on undo", async () => {
    const token = await weight("weight", { tz: "America/Denver", now: new Date(`${DATE}T12:00:00`) });
    expect(mocks.saveMorningWeight).toHaveBeenCalledWith(DATE, expect.closeTo(128.09, 2), expect.any(Function),
      { tz: "America/Denver", fetchImpl: undefined, targetDate: DATE, detailed: true, predecessor: undefined, onReplaced: expect.any(Function) });
    await undoLogWeight(token, { now: new Date("2026-09-20T12:00:00") });
    expect(mocks.updateDay).toHaveBeenCalledWith(DATE, { weightLb: 125 });
    expect(mocks.saveWeighIn).toHaveBeenCalledWith(DATE, 125, { tz: "America/Denver", fetchImpl: expect.any(Function), account: h, over: [expect.closeTo(128.09, 2), 125] });
    expect(mocks.drainWeighIns).toHaveBeenCalledWith(h, { tz: "America/Denver", fetchImpl: undefined });
    expect(mocks.updateDay.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.drainWeighIns.mock.invocationCallOrder[0]);
    expect(mocks.restoreTargetRevisionOnline).toHaveBeenCalledWith(PREV_ID, "2026-09-20", undefined, h);
    expect(mocks.syncProfileSettings).toHaveBeenCalledWith(expect.objectContaining({
      trainingKcal: null, restKcal: null, proteinG: null, activeTargetProfile: RESTORED,
    }), h, ["trainingKcal", "restKcal", "proteinG"]);
    expect(mocks.saveStore.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.syncProfileSettings.mock.invocationCallOrder[0]);
    expect(mocks.saveStore).toHaveBeenCalledWith(
      expect.objectContaining({ settings: expect.objectContaining({ activeTargetProfile: RESTORED }) }));
  });

  it("keeps a meal logged and a setting changed while Undo puts the targets back", async () => {
    const token = await weight("weight");
    let store = { days: {}, settings: { activeTargetProfile: { id: PREV_ID }, shiftMinutes: 0 } };
    mocks.loadStore.mockImplementation(() => store);
    const lunch = { [DATE]: { date: DATE, eaten: { "meal-2": true } } };
    mocks.syncProfileSettings.mockImplementationOnce(async () => {
      store = { days: lunch, settings: { ...store.settings, shiftMinutes: 30 } };
    });
    await undoLogWeight(token);
    expect(mocks.saveStore).toHaveBeenCalledWith({ days: lunch, settings: expect.objectContaining({ shiftMinutes: 30, activeTargetProfile: RESTORED }) });
  });

  describe("on a Los Angeles device with an Auckland account", () => {
    const NOW = new Date("2026-10-06T06:30:00.000Z");
    useTz("America/Los_Angeles");
    it("dates the weight's target write and Undo restore by the device's local day", async () => {
      const token = await weight("travel-weight", { tz: "Pacific/Auckland", now: NOW });
      expect(mocks.saveMorningWeight).toHaveBeenCalledWith(
        DATE, expect.any(Number), expect.any(Function), expect.objectContaining({ targetDate: "2026-10-05" }));
      await undoLogWeight(token, { now: NOW });
      expect(mocks.restoreTargetRevisionOnline).toHaveBeenCalledWith(PREV_ID, "2026-10-05", undefined, h);
    });
  });

  it("handles first-write predecessor and queued partial target persistence", async () => {
    mocks.loadStore.mockReturnValue({ days: {}, settings: {
      sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60, activityLevel: "moderate", goal: "recomp",
      trainingWeekdays: [1, 3, 4, 5], trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true,
      rampOverride: null, slotTimes: {}, shiftMinutes: 0, changedAt: null,
    } });
    mocks.saveMorningWeight.mockResolvedValueOnce({ ok: true, previousTargetRevisionId: RESTORED.id });
    const first = await weight("first-weight", { tz: "America/Denver" });
    expect(mocks.saveStore).not.toHaveBeenCalled();
    expect((first as typeof first & { previousTargetRevisionId?: string }).previousTargetRevisionId).toBe(RESTORED.id);

    const requestId = "00000000-0000-4000-8000-000000000099";
    const message = "Weight saved; targets will refresh on the next sync";
    mocks.saveMorningWeight.mockResolvedValueOnce({
      ok: true, partial: "targets", message, previousTargetRevisionId: PREV_ID, targetRequestId: requestId,
    });
    const res = await applyLogWeight({ kind: "log_weight", actionId: "partial", flagged: [], date: DATE, kg: 58.1 },
      { tz: "America/Denver" });
    expect(res).toMatchObject({ status: "applied", ok: true, partial: "targets", message,
      token: { kind: "log_weight", date: DATE, targetRequestId: requestId } });
    await undoLogWeight(expectAppliedToken(res, "log_weight"));
    expect(mocks.cancelPendingTargetRevision).toHaveBeenCalledWith(requestId, h);
  });

  it.each([
    ["prior refused", { date: DATE, weightLb: 125 }, "That weight looks wrong.", 0, "saveWeighIn"],
    ["prior queued 500", { date: DATE, weightLb: 125 }, null, 1, "drainWeighIns"],
    ["new pending drain", undefined, null, 1, "noFetch"],
  ] as const)("keeps local weight when undo hits %s", async (_l, prevDay, saveRes, pending, check) => {
    const fetchImpl = vi.fn();
    mocks.getDay.mockReturnValueOnce(prevDay).mockReturnValue({ date: DATE, weightLb: 128.09 });
    if (saveRes) mocks.saveWeighIn.mockResolvedValueOnce(saveRes);
    if (pending) mocks.drainWeighIns.mockResolvedValueOnce({ posted: 0, pending });
    await expect(undoLogWeight(await weight(`w-${_l}`, { tz: "UTC", fetchImpl }))).rejects.toThrow(KEPT);
    if (check === "saveWeighIn") expect(mocks.saveWeighIn).toHaveBeenCalledWith(DATE, 125, { tz: "UTC", fetchImpl: expect.any(Function), account: h, over: [expect.closeTo(128.09, 2), 125] });
    else if (check === "drainWeighIns") expect(mocks.drainWeighIns).toHaveBeenCalledWith(h, { tz: "UTC", fetchImpl });
    else expect(fetchImpl).not.toHaveBeenCalled();
    expect(mocks.updateDay).not.toHaveBeenCalled();
    expect(mocks.getDay()).toEqual({ date: DATE, weightLb: 128.09 });
  });

  it("deletes a newly-created weight, fails honestly on 500, and skips DELETE on account switch", async () => {
    mocks.getDay.mockReturnValue(undefined);
    const okFetch = vi.fn(async () => new Response(null, { status: 204 }));
    await undoLogWeight(await weight("weight-new", { tz: "UTC", fetchImpl: okFetch }));
    expect(mocks.updateDay).toHaveBeenCalledWith(DATE, { weightLb: undefined });
    expect(mocks.drainWeighIns).toHaveBeenCalledTimes(1);
    expect(okFetch).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^/api/health/weigh-in\\?date=${DATE}&lb=128\\.08`)), expect.objectContaining({ method: "DELETE" }));
    expect(mocks.updateDay.mock.invocationCallOrder[0]).toBeGreaterThan(okFetch.mock.invocationCallOrder[0]);
    expect(mocks.saveWeighIn).not.toHaveBeenCalled();

    mocks.updateDay.mockClear();
    const failFetch = vi.fn(async () => new Response(null, { status: 500 }));
    await expect(undoLogWeight(await weight("weight-del-fail", { tz: "UTC", fetchImpl: failFetch }))).rejects.toThrow(KEPT);
    expect(failFetch).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^/api/health/weigh-in\\?date=${DATE}&lb=128\\.08`)), expect.objectContaining({ method: "DELETE" }));
    expect(mocks.updateDay).not.toHaveBeenCalled();

    const switchFetch = vi.fn(async () => new Response(null, { status: 204 }));
    const tok = await weight("weight-switch", { tz: "UTC", fetchImpl: switchFetch });
    mocks.drainWeighIns.mockImplementationOnce(async () => {
      bindAccount("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      return { posted: 0, pending: 0 };
    });
    await expect(undoLogWeight(tok)).rejects.toBeInstanceOf(AccountChanged);
    expect(switchFetch).not.toHaveBeenCalled();
    expect(mocks.updateDay).not.toHaveBeenCalled();
  });

  describe("after local midnight and floor refusal (W060)", () => {
    useTz("UTC", new Date("2026-10-05T23:59:59.000Z"));
    afterEach(() => vi.useRealTimers());

    it("projects landing day for post-midnight restore and surfaces floor refusal", async () => {
      const nextDay = { ...RESTORED, id: "00000000-0000-4000-8000-000000000099", revision: 50,
        effectiveFrom: "2026-10-06", inputs: { ...RESTORED.inputs, effectiveDate: "2026-10-06" } };
      mocks.loadStore.mockReturnValue({ days: {}, settings: {
        activeTargetProfile: { id: PREV_ID }, targetHistory: [nextDay], targetHistorySince: "2026-10-06",
      } });
      let resolveFn!: (v: typeof RESTORED) => void;
      mocks.restoreTargetRevisionOnline.mockImplementationOnce(() => new Promise((r) => { resolveFn = r; }));
      const undoPromise = undoLogWeight(await weight("midnight-weight"));
      await vi.waitFor(() => expect(mocks.restoreTargetRevisionOnline).toHaveBeenCalled());
      expect(mocks.restoreTargetRevisionOnline.mock.calls.at(-1)?.[1]).toBe("2026-10-05");
      vi.setSystemTime(new Date("2026-10-06T00:00:05.000Z"));
      resolveFn({ ...RESTORED, effectiveFrom: "2026-10-05", inputs: { ...RESTORED.inputs, effectiveDate: "2026-10-05" } });
      await undoPromise;
      expect(mocks.saveStore).toHaveBeenCalledWith(expect.objectContaining({
        settings: expect.objectContaining({ activeTargetProfile: expect.objectContaining({ id: nextDay.id }) }),
      }));

      const SENTENCE = "That is below your minimum of 1900 kcal a day. Choose 1900 or more.";
      const { TargetFloorError } = await import("@/lib/targets/refusal");
      const token = await weight("weight-floor-undo");
      mocks.restoreTargetRevisionOnline.mockRejectedValueOnce(new TargetFloorError("kcal", "rest", 1900, SENTENCE));
      await expect(undoLogWeight(token)).rejects.toThrow(`Couldn't undo this: ${SENTENCE}`);
    });
  });
});
