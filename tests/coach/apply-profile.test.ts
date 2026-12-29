import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { Settings, TargetRevision } from "@/lib/types";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { defaultStore, __resetStoreCache, loadStore, saveStore, setOnScheduleEdit } from "@/lib/store";
import { resolveTargets } from "@/lib/targets";
import { targetRevisionOn } from "@/lib/targets/revision";
import { resolveAccountDay } from "@/lib/server/account-day";
import { resetTestAccount } from "@/tests/helpers/account";
import type { ProfileSettings } from "@/lib/sync/user-settings";
import { AccountChanged, type AccountHandle } from "@/lib/device/account";
import { deferred, expectAppliedToken, localNoon, stubLocalStorage, useTz } from "./_w4c1_helpers";

const mocks = vi.hoisted(() => ({
  mutateUserSettings: vi.fn(), latestWeighInKg: vi.fn(),
  persistTargetSet: vi.fn(), persistTarget: vi.fn(), restoreTarget: vi.fn(),
}));
vi.mock("@/lib/sync/outbox", () => ({ mutateUserSettings: mocks.mutateUserSettings, USER_SETTINGS_KEY: "settings" }));
vi.mock("@/lib/targets/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/targets/client")>()),
  persistDerivedTargetRevision: mocks.persistTarget,
  persistDerivedTargetRevisionSet: mocks.persistTargetSet,
  restoreTargetRevisionOnline: mocks.restoreTarget,
}));
vi.mock("@/lib/today/water-and-weight", () => ({ latestWeighInKg: mocks.latestWeighInKg }));

import { applySetTargets, applyUpdateProfile, targetPredecessorFor, undoSettingsAction } from "@/lib/coach/apply-profile";
const actualTargets = await vi.importActual<typeof import("@/lib/targets/client")>("@/lib/targets/client");

const DAYS = [1, 3, 4, 5];
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FULL = {
  sex: "female" as const, birthYear: 1992, heightCm: 165, weightKg: 58.1,
  activityLevel: "moderate" as const, goal: "maintain" as const, trainingWeekdays: DAYS,
};
const mkRev = (s: Settings, today: string, id: number, rev: number, src?: "manual"): TargetRevision => ({
  ...deriveTargetRevision({ settings: s, latestWeighInKg: null, today, trainingWeekdays: DAYS, ...(src ? { source: src } : {}) }),
  id: uid(id), revision: rev,
});
const restoresAs = (r: TargetRevision, rev = 99) => mocks.restoreTarget.mockImplementationOnce(
  async (_id: string, effectiveFrom: string) => ({
    ...r, revision: rev, effectiveFrom, inputs: { ...r.inputs, effectiveDate: effectiveFrom },
  }));
const sameNums = (r: TargetRevision) => ({ training: r.training, rest: r.rest, pins: r.pins, revision: 99 });
const getS = () => loadStore().settings;
const seed = (s: Partial<Settings>) => saveStore({ ...loadStore(), settings: { ...getS(), ...s } }, { silent: true });
const seedRev = (extra: Partial<Settings> = {}, today = "2026-09-18", id = 8, rev = 8, src?: "manual") => {
  const base = { ...getS(), ...FULL, ...extra };
  const approved = mkRev(base, today, id, rev, src);
  seed({ ...base, activeTargetProfile: approved });
  return { base, approved };
};
const pAct = (fields: Partial<Extract<CoachAction, { kind: "update_profile" }>>) =>
  ({ kind: "update_profile" as const, actionId: "profile", flagged: [], ...fields });
const tAct = (id: string, dayType: "training" | "rest" | "both", pins: { kcal?: number | null; proteinG?: number | null }) =>
  ({ kind: "set_targets" as const, actionId: id, flagged: [], dayType, ...pins });
const lastCall = () => mocks.persistTargetSet.mock.calls.at(-1)?.[0];
const derivedS = () => lastCall()?.settings as Settings;
const withDate = (r: TargetRevision, id: number, rev: number, d: string) =>
  ({ ...r, id: uid(id), revision: rev, effectiveFrom: d, inputs: { ...r.inputs, effectiveDate: d } });

function serverDerives(revision: number) {
  const bodies: Array<Record<string, unknown> & { effectiveFrom: string }> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as {
      effectiveFrom: string; latestWeighInKg: number | null; trainingWeekdays: number[]; settings: Settings;
    };
    bodies.push(body);
    const rev = deriveTargetRevision({
      settings: { ...defaultStore().settings, ...body.settings, trainingWeekdays: body.trainingWeekdays },
      latestWeighInKg: body.latestWeighInKg, today: body.effectiveFrom, trainingWeekdays: body.trainingWeekdays, source: "manual",
    });
    return Response.json({ revision: { ...rev, id: uid(revision), revision } });
  });
  mocks.persistTargetSet.mockImplementationOnce((i, o) => actualTargets.persistDerivedTargetRevisionSet(i, o));
  return { fetchImpl, bodies };
}

let h: AccountHandle;
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.restoreTarget.mockReset();
  h = await resetTestAccount();
  mocks.mutateUserSettings.mockImplementation(async (_h, mutate) => mutate({ rev: 1 }).result);
  mocks.latestWeighInKg.mockReturnValue(null);
  mocks.persistTarget.mockImplementation(async (i) => ({ ...deriveTargetRevision(i), id: uid(1), revision: 2 }));
  mocks.persistTargetSet.mockImplementation(async (i, o) => {
    const revision = { ...deriveTargetRevision(i), id: uid(1), revision: 2 };
    return o?.predecessor
      ? { revision, predecessor: { ...deriveTargetRevision(o.predecessor.input), id: uid(0), revision: 1 } }
      : { revision };
  });
  stubLocalStorage();
  __resetStoreCache();
  saveStore(defaultStore(), { silent: true });
});

const localDayCases: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  ["undoes a profile update and re-enqueues the restored profile snapshot", async () => {
    const { approved } = seedRev({ weightKg: 55 });
    restoresAs(approved);
    const res = await applyUpdateProfile(pAct({ weightKg: 58.1 }), { now: localNoon("2026-09-19") });
    await undoSettingsAction(expectAppliedToken(res, "update_profile"));
    expect(getS()).toMatchObject({ weightKg: 55, activeTargetProfile: sameNums(approved) });
    expect(mocks.mutateUserSettings).toHaveBeenCalledTimes(2);
  }],
  ["sets the selected kcal pin without changing resolved protein", async () => {
    seedRev({}, "2026-09-19", 2, 1);
    const before = resolveTargets("training-10", getS())!.macros.protein;
    await applySetTargets(tAct("targets", "training", { kcal: 2300 }));
    expect(getS()).toMatchObject({ trainingKcal: 2300, restKcal: null });
    expect(resolveTargets("training-10", getS())!.macros.protein).toBe(before);
    expect(mocks.mutateUserSettings).toHaveBeenCalledOnce();
    expect(mocks.persistTargetSet).toHaveBeenCalledWith(
      expect.objectContaining({ source: "manual" }), expect.objectContaining({ fetchImpl: undefined }));
  }],
  ["treats null as an explicit pin clear and persists the cleared revision", async () => {
    seedRev({ trainingKcal: 2300, restKcal: 1900, proteinG: 140 }, "2026-09-18", 8, 8, "manual");
    const { fetchImpl, bodies } = serverDerives(9);
    const cleared = { trainingKcal: null, restKcal: null, proteinG: null };
    await applySetTargets(tAct("clear-targets", "both", { kcal: null, proteinG: null }), { fetchImpl });
    expect(getS()).toMatchObject(cleared);
    expect(lastCall()?.settings).toMatchObject(cleared);
    expect(bodies.at(-1)).toMatchObject({ operation: "derive", settings: cleared });
    const expected = deriveTargetRevision(lastCall()!);
    expect(resolveTargets("training-10", getS())!.macros).toEqual(expected.training);
    expect(resolveTargets("rest", getS())!.macros).toEqual(expected.rest);
  }],
  ["undo restores the prior Settings snapshot including activeTargetProfile", async () => {
    const { approved } = seedRev({ trainingKcal: 2100 });
    restoresAs(approved);
    const token = expectAppliedToken(await applySetTargets(tAct("targets-undo", "both", { kcal: 2300, proteinG: 140 })), "set_targets");
    seed({ heightCm: 180 });
    await undoSettingsAction(token);
    expect(getS()).toMatchObject({
      trainingKcal: 2100, restKcal: null, proteinG: null, activeTargetProfile: sameNums(approved), heightCm: 180,
    });
  }],
];

describe("profile and target actions", () => {
  it("derives activeTargetProfile after an update completes the profile", async () => {
    const { weightKg: _w, trainingWeekdays: _d, ...partial } = FULL;
    seed(partial);
    await applyUpdateProfile(pAct({ weightKg: 58.1 }), { now: localNoon("2026-09-19") });
    expect(getS().activeTargetProfile).toMatchObject({ training: { protein: 105 }, rest: { protein: 105 } });
    expect(mocks.mutateUserSettings).toHaveBeenCalledTimes(1);
  });

  it("does not derive targets while the profile is incomplete", async () => {
    await applyUpdateProfile(pAct({ heightCm: 165 }), { now: localNoon("2026-09-19") });
    expect(getS().heightCm).toBe(165);
    expect(getS().activeTargetProfile).toBeUndefined();
  });

  for (const [name, run] of localDayCases) it(name, run);

  it("undo restores the previous server revision before replacing the local cache", async () => {
    const { approved: prev } = seedRev({}, "2026-09-18", 9, 8);
    const restored = withDate(prev, 10, 10, "2026-09-20");
    mocks.restoreTarget.mockResolvedValueOnce(restored);
    const res = await applySetTargets(tAct("targets-server-undo", "training", { kcal: 2300 }), { now: localNoon("2026-09-19") });
    await undoSettingsAction(expectAppliedToken(res, "set_targets"), { now: localNoon("2026-09-20") });
    expect(mocks.restoreTarget).toHaveBeenCalledWith(prev.id, "2026-09-20", undefined, h);
    expect(getS().activeTargetProfile).toEqual(restored);
    expect(getS().trainingKcal).toBeNull();
  });

  it("creates a derived predecessor before the first profile revision so Undo has authority", async () => {
    seed({ ...FULL, weightKg: 57.4 });
    const token = expectAppliedToken(
      await applyUpdateProfile(pAct({ weightKg: 58.1 }), { now: localNoon("2026-09-19") }), "update_profile");
    expect(mocks.persistTargetSet).toHaveBeenCalledOnce();
    expect(mocks.persistTargetSet).toHaveBeenCalledWith(expect.any(Object), {
      fetchImpl: undefined, predecessor: expect.objectContaining({ operation: "derive" }), account: h,
      requestIds: [expect.any(String), expect.any(String)],
    });
    const prior = token.previous.activeTargetProfile!;
    expect(prior.id).toBe(uid(0));
    mocks.restoreTarget.mockResolvedValueOnce(withDate(prior as TargetRevision, 11, 3, "2026-09-20"));
    await undoSettingsAction(token, { now: localNoon("2026-09-20") });
    expect(mocks.restoreTarget).toHaveBeenCalledWith(uid(0), "2026-09-20", undefined, h);
  });

  it("does not publish a predecessor when the atomic first-write request fails", async () => {
    seed({ ...FULL, weightKg: 57.4 });
    mocks.persistTargetSet.mockRejectedValueOnce(new Error("targets unavailable"));
    await expect(applyUpdateProfile(pAct({ weightKg: 58.1 }), { now: localNoon("2026-09-19") }))
      .rejects.toThrow("targets unavailable");
    expect(getS().activeTargetProfile).toBeUndefined();
    expect(mocks.persistTarget).not.toHaveBeenCalled();
    expect(mocks.mutateUserSettings).not.toHaveBeenCalled();
  });

  it("marks update_profile manual when an existing pin remains in force", async () => {
    seed({ ...FULL, trainingKcal: 2200 });
    await applyUpdateProfile(pAct({ heightCm: 166 }), { now: localNoon("2026-09-19") });
    expect(mocks.persistTargetSet).toHaveBeenCalledWith(
      expect.objectContaining({ source: "manual", settings: expect.objectContaining({ trainingKcal: 2200 }) }), expect.any(Object));
  });

  it("uses the newest phone weigh-in for profile and target recomputes", async () => {
    seedRev();
    mocks.latestWeighInKg.mockReturnValue(57.25);
    await applySetTargets(tAct("latest-weight", "training", { kcal: 2300 }), { now: localNoon("2026-09-19") });
    expect(mocks.persistTargetSet).toHaveBeenLastCalledWith(
      expect.objectContaining({ latestWeighInKg: 57.25 }), expect.objectContaining({ fetchImpl: undefined }));
  });
});

describe("target writes in a US evening, when the local date is behind the UTC date", () => {
  useTz("America/Denver", new Date("2026-10-06T01:30:00.000Z"));
  it("runs with the local date behind the UTC date", () => {
    expect([new Date().getDate(), new Date().toISOString().slice(0, 10)]).toEqual([5, "2026-10-06"]);
  });
  for (const [name, run] of localDayCases) it(name, run);

  it("dates set_targets, Undo restore and update_profile by the local day", async () => {
    const { approved } = seedRev();
    restoresAs(approved);
    const res = await applySetTargets(tAct("evening", "training", { kcal: 2300 }));
    expect(lastCall()).toMatchObject({ today: "2026-10-05" });
    expect(getS().activeTargetProfile?.effectiveFrom).toBe("2026-10-05");
    await undoSettingsAction(expectAppliedToken(res, "set_targets"));
    expect(mocks.restoreTarget.mock.calls.at(-1)?.[1]).toBe("2026-10-05");
    seed(FULL);
    await applyUpdateProfile(pAct({ weightKg: 60 }));
    expect(lastCall()).toMatchObject({ today: "2026-10-05" });
    expect(getS().activeTargetProfile?.effectiveFrom).toBe("2026-10-05");
  });
});

describe("write and resolve agree: a Los Angeles device on an Auckland account", () => {
  const AUCKLAND = "Pacific/Auckland";
  useTz("America/Los_Angeles", new Date("2026-10-06T06:30:00.000Z"));
  const seedAk = () => seedRev({ timeZone: AUCKLAND } as Partial<Settings> & Pick<ProfileSettings, "timeZone">);

  it("dates a new pin by the device day and keeps it in force there, then Undo restores it", async () => {
    const { approved } = seedAk();
    const { fetchImpl, bodies } = serverDerives(9);
    const res = await applySetTargets(tAct("travel", "training", { kcal: 2300 }), { tz: AUCKLAND, fetchImpl });
    expect(bodies.at(-1)?.effectiveFrom).toBe("2026-10-05");
    expect(getS().activeTargetProfile).toMatchObject({ revision: 9, effectiveFrom: "2026-10-05", pins: { trainingKcal: 2300 } });
    expect(getS().trainingKcal).toBe(2300);
    expect(resolveTargets("training-10", getS())!.macros).toEqual(getS().activeTargetProfile?.training);
    restoresAs(approved);
    await undoSettingsAction(expectAppliedToken(res, "set_targets"), { tz: AUCKLAND });
    expect(mocks.restoreTarget.mock.calls.at(-1)?.[1]).toBe("2026-10-05");
    expect(getS().activeTargetProfile).toMatchObject({ revision: 99, effectiveFrom: "2026-10-05", pins: approved.pins });
  });

  it("dates the derived predecessor by device day, or captured day on a paired write", () => {
    const { base } = seedAk();
    expect(targetPredecessorFor(base, { tz: AUCKLAND })?.input.today).toBe("2026-10-05");
    expect(targetPredecessorFor(base, {})?.input.today).toBe("2026-10-05");
    expect(targetPredecessorFor(base, {}, "2026-10-04")?.input.today).toBe("2026-10-04");
  });
});

describe("deferred server responses crossing local midnight (round 3 regression)", () => {
  useTz("UTC");
  afterEach(() => vi.useRealTimers());

  function seedFuture() {
    const base = { ...getS(), ...FULL };
    const [current, nextDay] = [mkRev(base, "2026-09-18", 8, 8), mkRev(base, "2026-10-06", 9, 9)];
    seed({ ...base, activeTargetProfile: current, targetHistory: [current, nextDay], targetHistorySince: current.effectiveFrom });
    return { current, nextDay };
  }

  it.each(["set_targets", "undo"] as const)("%s landing after midnight projects the landing day", async (mode) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T23:59:59.000Z") });
    const { current, nextDay } = seedFuture();
    const wait = mode === "set_targets" ? deferred<{ revision: TargetRevision }>() : deferred<TargetRevision>();
    if (mode === "set_targets") mocks.persistTargetSet.mockImplementationOnce(() => wait.promise);
    else mocks.restoreTarget.mockImplementationOnce(() => wait.promise);
    const pending = mode === "set_targets"
      ? applySetTargets(tAct("midnight", "training", { kcal: 2300 }))
      : undoSettingsAction({ kind: "set_targets", previous: { ...getS(), activeTargetProfile: current }, fields: ["activeTargetProfile"] });
    await vi.waitFor(() => expect(mode === "set_targets" ? mocks.persistTargetSet : mocks.restoreTarget).toHaveBeenCalled());
    expect(mode === "set_targets" ? lastCall()?.today : mocks.restoreTarget.mock.calls.at(-1)?.[1]).toBe("2026-10-05");
    vi.setSystemTime(new Date("2026-10-06T00:00:05.000Z"));
    if (mode === "set_targets") {
      (wait as ReturnType<typeof deferred<{ revision: TargetRevision }>>).resolve({ revision: withDate(nextDay, 10, 10, "2026-10-05") });
    } else (wait as ReturnType<typeof deferred<TargetRevision>>).resolve(withDate(current, 11, 11, "2026-10-05"));
    await pending;
    expect(getS().activeTargetProfile?.id).toBe(nextDay.id);
    expect(getS().activeTargetProfile).toEqual(targetRevisionOn(getS(), "2026-10-06"));
  });
});

describe("settings changed while the target request is in flight", () => {
  const EDIT = { shiftMinutes: 30, slotTimes: { "meal-1": "07:15" }, proteinLocked: false, mealsPerDay: 5 } as Partial<Settings>;
  const OTHER = "22222222-2222-4222-8222-222222222222";
  afterEach(() => setOnScheduleEdit(null));
  /** Starts one write, holds its request, and hands back what is needed to land it. */
  async function held(run: "pin" | "profile" | "undo") {
    const { approved } = seedRev({ shiftMinutes: 0, slotTimes: {}, proteinLocked: true, mealsPerDay: 4 }, "2026-09-18");
    const wait = deferred<void>();
    if (run === "undo") mocks.restoreTarget.mockImplementationOnce(async () => { await wait.promise; return { ...approved, revision: 9 }; });
    else mocks.persistTargetSet.mockImplementationOnce(async (i) => {
      const revision = { ...deriveTargetRevision(i), id: uid(9), revision: 9 }; await wait.promise; return { revision };
    });
    const ctx = { now: localNoon("2026-09-19") };
    const pending: Promise<unknown> = run === "pin" ? applySetTargets(tAct("held", "training", { kcal: 2300 }), ctx)
      : run === "profile" ? applyUpdateProfile(pAct({ trainingWeekdays: [2, 4] }), ctx)
        : undoSettingsAction({ kind: "set_targets", previous: getS(), fields: ["activeTargetProfile", "trainingKcal"] }, ctx);
    await vi.waitFor(() => expect(run === "undo" ? mocks.restoreTarget : mocks.persistTargetSet).toHaveBeenCalled());
    return { pending, land: () => wait.resolve() };
  }

  it.each([
    ["pin", { trainingKcal: 2300, activeTargetProfile: { revision: 9 } }],
    ["profile", { trainingWeekdays: [2, 4], activeTargetProfile: { revision: 9 } }],
    ["undo", { trainingKcal: null, activeTargetProfile: { revision: 9 } }],
  ] as const)("%s keeps a meal time, day shift, meal count and protein unlock", async (run, landed) => {
    const { pending, land } = await held(run);
    saveStore({ ...loadStore(), settings: { ...getS(), ...EDIT } });
    const resent = vi.fn(); setOnScheduleEdit(resent);
    land(); await pending;
    expect(getS()).toMatchObject({ ...EDIT, ...landed });
    // Putting the old schedule back would count as a new edit and be sent to the server.
    expect(resent).not.toHaveBeenCalled();
  });

  it.each(["pin", "profile", "undo"] as const)("%s never lands on the account signed in meanwhile", async (run) => {
    const { pending, land } = await held(run);
    await resetTestAccount(OTHER);
    saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, ...EDIT } }, { silent: true });
    const other = getS();
    land();
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    expect(getS()).toEqual(other);
    expect(mocks.mutateUserSettings).not.toHaveBeenCalled();
  });
});

describe("t24b: account zone versus device zone", () => {
  const now = new Date("2026-10-06T05:30:00Z");
  it.each([
    [{ purpose: "t", storedZone: "Pacific/Auckland", clientDay: "2026-10-05", now },
      { date: "2026-10-05", zone: null, source: "client_day" }],
    [{ purpose: "t", storedZone: "Pacific/Auckland", now }, { date: "2026-10-06", zone: "Pacific/Auckland", source: "account_zone" }],
    [{ purpose: "activeProfile", now }, { date: "2026-10-06", zone: "UTC", source: "utc_last_resort" }],
  ])("resolves %j to %j", (input, expected) => expect(resolveAccountDay(input)).toEqual(expected));

  it("prefers request_zone and account_zone over utc_last_resort", () => {
    expect(resolveAccountDay({ purpose: "activeProfile", requestZone: "Pacific/Auckland", now }).source).toBe("request_zone");
    expect(resolveAccountDay({ purpose: "activeProfile", storedZone: "Pacific/Auckland", now }).source).toBe("account_zone");
  });
});

describe("body-fat provenance (step C) and goal rate (step D)", () => {
  const scanned = { ...FULL, bodyFatPct: 24, bodyFatSource: "dexa" as const, bodyFatMeasuredOn: "2026-09-01" };
  const losing = { ...FULL, goal: "lose_fat" as const, goalRateBpWeek: -25 };
  const now = new Date("2026-09-22T18:00:00Z");

  it("derives from Mifflin on bare value edit and restores scan label on Undo", async () => {
    seed(scanned);
    const res = await applyUpdateProfile(pAct({ bodyFatPct: 30 }), { now });
    expect(derivedS()).toMatchObject({ bodyFatPct: 30, bodyFatSource: null, bodyFatMeasuredOn: null });
    expect(getS()).toMatchObject({ bodyFatSource: null, bodyFatMeasuredOn: null });
    expect(expectAppliedToken(res, "update_profile").fields)
      .toEqual(expect.arrayContaining(["bodyFatPct", "bodyFatSource", "bodyFatMeasuredOn"]));
  });

  it("derives from the picked scan when the source arrives on its own", async () => {
    seed({ ...scanned, bodyFatSource: null, bodyFatMeasuredOn: null });
    await applyUpdateProfile(pAct({ bodyFatSource: "inbody", bodyFatMeasuredOn: "2026-09-10" }), { now });
    expect(derivedS()).toMatchObject({ bodyFatPct: 24, bodyFatSource: "inbody", bodyFatMeasuredOn: "2026-09-10" });
  });

  it.each([
    ["keeps confirmed rate on unrelated edit", losing, { weightKg: 57 }, { goal: "lose_fat", goalRateBpWeek: -25 }, null],
    ["never fills in unconfirmed rate", { ...losing, goalRateBpWeek: null }, { weightKg: 57 },
      { goal: "lose_fat", goalRateBpWeek: null }, 0],
  ])("%s", async (_label, initial, patch, expected, inputRate) => {
    seed(initial);
    await applyUpdateProfile(pAct(patch), { now });
    expect(derivedS()).toMatchObject(expected);
    if (inputRate !== null) expect(getS().activeTargetProfile?.inputs?.goalRateBpWeek).toBe(inputRate);
  });

  it("gives a changed goal its default rate and lets Undo bring the old one back", async () => {
    const { approved: prior } = seedRev({ goal: "lose_fat", goalRateBpWeek: -25 });
    restoresAs(prior);
    const res = await applyUpdateProfile(pAct({ goal: "gain_muscle" }), { now });
    expect(derivedS()).toMatchObject({ goal: "gain_muscle", goalRateBpWeek: 20 });
    expect(getS().activeTargetProfile?.inputs?.goalRateBpWeek).toBe(20);
    const token = expectAppliedToken(res, "update_profile");
    expect(token.fields).toEqual(expect.arrayContaining(["goal", "goalRateBpWeek"]));
    await undoSettingsAction(token, { now });
    expect(getS()).toMatchObject({ goal: "lose_fat", goalRateBpWeek: -25, activeTargetProfile: sameNums(prior) });
  });
});

describe("floor refusals on a target write (W060)", () => {
  const SENTENCE = "That is less than your minimum of 140 g of protein a day. Choose 140 g or more.";
  const floorError = async () => new (await import("@/lib/targets/refusal")).TargetFloorError("protein", "training", 140, SENTENCE);

  it.each([
    ["pin", () => applySetTargets(tAct("pin", "both", { proteinG: 60 })), true],
    ["profile change", () => applyUpdateProfile(pAct({ weightKg: 120 })), false],
  ])("lets a refused %s reach the caller and changes nothing", async (_label, run, checkNoMutate) => {
    seed(FULL);
    const before = getS();
    mocks.persistTargetSet.mockRejectedValueOnce(await floorError());
    await expect(run()).rejects.toThrow(SENTENCE);
    expect(getS()).toEqual(before);
    if (checkNoMutate) expect(mocks.mutateUserSettings).not.toHaveBeenCalled();
  });

  it("undo that the server refuses names the sentence and restores nothing", async () => {
    seed(FULL);
    const token = expectAppliedToken(await applySetTargets(tAct("pin", "both", { kcal: 2300 })), "set_targets");
    const withRev = { ...token, previous: { ...token.previous, activeTargetProfile: mkRev(getS(), "2026-09-18", 8, 8) } };
    const during = getS();
    mocks.restoreTarget.mockRejectedValueOnce(await floorError());
    await expect(undoSettingsAction(withRev)).rejects.toThrow(`Couldn't undo this: ${SENTENCE}`);
    expect(getS()).toEqual(during);
  });
});
