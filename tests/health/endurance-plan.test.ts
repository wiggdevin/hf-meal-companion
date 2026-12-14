// @vitest-environment jsdom
/**
 * Four-week endurance plan builder, long-session move, easier toggle, and per-sport/per-account
 * persistence (Runna row of docs/plans/2026-12-13-craft-spine.md). Synthetic accounts only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { listAccountKeys, readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { defaultStore, loadStore, resetStoreCache, saveStoreFor } from "@/lib/store";
import {
  makeEndurancePlan,
  moveLongRun,
  readEndurancePlan,
  saveEndurancePlan,
  toggleEasier,
  type EndurancePlan,
  type Sport,
} from "@/lib/training/endurance-plan";
import { SCHEDULE_KEY } from "@/lib/training/schedule";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RUN_KEY = "endurance-plan:run";
const RIDE_KEY = "endurance-plan:ride";

beforeEach(() => {
  localStorage.clear();
  unbindAccount();
  resetStoreCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("plan generation and calendar layout", () => {
  it("builds 4 weeks of easy/steady/long sessions on offsets 0, 2, 5 with stable unique IDs and sorted local dates", () => {
    const first = makeEndurancePlan("2026-04-06", "run", 315);
    const second = makeEndurancePlan("2026-04-06", "run", 315);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.start).toBe("2026-04-06");
    expect(first.sport).toBe("run");
    expect(first.paceSecondsPerKm).toBe(315);
    expect(first.sessions).toHaveLength(12);

    expect(first.sessions).toEqual([
      { id: "run-w1-easy", date: "2026-04-06", kind: "easy", easier: false },
      { id: "run-w1-steady", date: "2026-04-08", kind: "steady", easier: false },
      { id: "run-w1-long", date: "2026-04-11", kind: "long", easier: false },
      { id: "run-w2-easy", date: "2026-04-13", kind: "easy", easier: false },
      { id: "run-w2-steady", date: "2026-04-15", kind: "steady", easier: false },
      { id: "run-w2-long", date: "2026-04-18", kind: "long", easier: false },
      { id: "run-w3-easy", date: "2026-04-20", kind: "easy", easier: false },
      { id: "run-w3-steady", date: "2026-04-22", kind: "steady", easier: false },
      { id: "run-w3-long", date: "2026-04-25", kind: "long", easier: false },
      { id: "run-w4-easy", date: "2026-04-27", kind: "easy", easier: false },
      { id: "run-w4-steady", date: "2026-04-29", kind: "steady", easier: false },
      { id: "run-w4-long", date: "2026-05-02", kind: "long", easier: false },
    ]);

    const ids = first.sessions.map((s) => s.id);
    const dates = first.sessions.map((s) => s.date);
    expect(new Set(ids).size).toBe(12);
    expect(new Set(dates).size).toBe(12);
    expect(dates).toEqual([...dates].sort((a, b) => a.localeCompare(b)));
    expect(localStorage.length).toBe(0);
  });

  it("allows optional null run pace and whole-second bounds 1..3599, and keeps cycling pace null", () => {
    expect(makeEndurancePlan("2026-04-06", "run", null).paceSecondsPerKm).toBeNull();
    expect(makeEndurancePlan("2026-04-06", "run", 1).paceSecondsPerKm).toBe(1);
    expect(makeEndurancePlan("2026-04-06", "run", 3599).paceSecondsPerKm).toBe(3599);

    const rideNull = makeEndurancePlan("2026-04-06", "ride", null);
    const rideWithPace = makeEndurancePlan("2026-04-06", "ride", 300);
    expect(rideNull.sport).toBe("ride");
    expect(rideNull.paceSecondsPerKm).toBeNull();
    expect(rideWithPace.paceSecondsPerKm).toBeNull();
    expect(rideNull.sessions.map((s) => s.id)).toEqual(rideWithPace.sessions.map((s) => s.id));
  });
});

describe("DST, leap-year, and year-boundary calendar arithmetic", () => {
  it("keeps exact local calendar dates across US spring-forward DST (2026-03-08) and allows moves across it", () => {
    const plan = makeEndurancePlan("2026-03-06", "run", 300);
    expect(plan.sessions.map((s) => s.date)).toEqual([
      "2026-03-06", "2026-03-08", "2026-03-11",
      "2026-03-13", "2026-03-15", "2026-03-18",
      "2026-03-20", "2026-03-22", "2026-03-25",
      "2026-03-27", "2026-03-29", "2026-04-01",
    ]);

    // Move week-1 long run across spring-forward day to offset +1 (2026-03-07) and offset +6 (2026-03-12).
    const earlier = moveLongRun(plan, "run-w1-long", "2026-03-07");
    expect(earlier?.sessions.slice(0, 3).map((s) => `${s.kind}:${s.date}`)).toEqual([
      "easy:2026-03-06",
      "long:2026-03-07",
      "steady:2026-03-08",
    ]);

    const endOfBlock = moveLongRun(earlier!, "run-w1-long", "2026-03-12");
    expect(endOfBlock?.sessions.slice(0, 3).map((s) => `${s.kind}:${s.date}`)).toEqual([
      "easy:2026-03-06",
      "steady:2026-03-08",
      "long:2026-03-12",
    ]);

    // Offset +7 (2026-03-13) belongs to week 2 and is rejected.
    expect(moveLongRun(plan, "run-w1-long", "2026-03-13")).toBeNull();
  });

  it("keeps exact local calendar dates across US fall-back DST (2026-11-01) and allows moves across it", () => {
    const plan = makeEndurancePlan("2026-10-30", "run", 330);
    expect(plan.sessions.map((s) => s.date)).toEqual([
      "2026-10-30", "2026-11-01", "2026-11-04",
      "2026-11-06", "2026-11-08", "2026-11-11",
      "2026-11-13", "2026-11-15", "2026-11-18",
      "2026-11-20", "2026-11-22", "2026-11-25",
    ]);

    const moved = moveLongRun(plan, "run-w1-long", "2026-11-02");
    expect(moved?.sessions.slice(0, 3).map((s) => `${s.kind}:${s.date}`)).toEqual([
      "easy:2026-10-30",
      "steady:2026-11-01",
      "long:2026-11-02",
    ]);
    expect(moveLongRun(plan, "run-w1-long", "2026-11-06")).toBeNull();
  });

  it("handles leap-year February and year rollover accurately", () => {
    const leap = makeEndurancePlan("2024-02-26", "ride", null);
    expect(leap.sessions.slice(0, 4).map((s) => s.date)).toEqual([
      "2024-02-26", "2024-02-28", "2024-03-02", "2024-03-04",
    ]);
    expect(moveLongRun(leap, "ride-w1-long", "2024-02-29")?.sessions[2]).toMatchObject({
      id: "ride-w1-long",
      date: "2024-02-29",
    });

    const yearEnd = makeEndurancePlan("2026-12-28", "run", 300);
    expect(yearEnd.sessions.slice(0, 3).map((s) => s.date)).toEqual([
      "2026-12-28", "2026-12-30", "2027-01-02",
    ]);
  });
});

describe("moving long sessions and handling conflicts", () => {
  it("moves a long run or ride to any free date in its own 7-day block, re-sorts, preserves pace and easier, and never mutates input", () => {
    const base = toggleEasier(makeEndurancePlan("2026-04-06", "run", 295), "run-w2-long");
    const snapshot = structuredClone(base);

    // Week 2 block is 2026-04-13 (+0 easy) .. 2026-04-19 (+6). Free dates: 14, 16, 17, 18, 19.
    for (const freeDate of ["2026-04-14", "2026-04-16", "2026-04-17", "2026-04-18", "2026-04-19"]) {
      const moved = moveLongRun(base, "run-w2-long", freeDate);
      expect(moved).not.toBeNull();
      expect(moved).not.toBe(base);
      expect(moved!.paceSecondsPerKm).toBe(295);
      const longSession = moved!.sessions.find((s) => s.id === "run-w2-long");
      expect(longSession).toEqual({ id: "run-w2-long", date: freeDate, kind: "long", easier: true });
      const dates = moved!.sessions.map((s) => s.date);
      expect(dates).toEqual([...dates].sort((a, b) => a.localeCompare(b)));
    }

    // Moving to offset +1 places long between easy (+0) and steady (+2).
    const beforeSteady = moveLongRun(base, "run-w2-long", "2026-04-14")!;
    expect(beforeSteady.sessions.slice(3, 6).map((s) => `${s.kind}:${s.date}`)).toEqual([
      "easy:2026-04-13",
      "long:2026-04-14",
      "steady:2026-04-15",
    ]);

    // Input was never mutated.
    expect(base).toEqual(snapshot);

    // Long ride also moves within its 7-day block while keeping null pace.
    const ride = makeEndurancePlan("2026-04-06", "ride", null);
    const movedRide = moveLongRun(ride, "ride-w4-long", "2026-05-03");
    expect(movedRide?.paceSecondsPerKm).toBeNull();
    expect(movedRide?.sessions.find((s) => s.id === "ride-w4-long")?.date).toBe("2026-05-03");
  });

  it("returns null on date collision, out-of-block date, non-long session, unknown id, or invalid date without mutating input", () => {
    const plan = makeEndurancePlan("2026-04-06", "run", 300);
    const snapshot = structuredClone(plan);

    // Collisions with easy (+0) and steady (+2) in week 1.
    expect(moveLongRun(plan, "run-w1-long", "2026-04-06")).toBeNull();
    expect(moveLongRun(plan, "run-w1-long", "2026-04-08")).toBeNull();

    // Outside week 1's 7-day block (before start or into week 2).
    expect(moveLongRun(plan, "run-w1-long", "2026-04-05")).toBeNull();
    expect(moveLongRun(plan, "run-w1-long", "2026-04-13")).toBeNull();
    expect(moveLongRun(plan, "run-w1-long", "2026-04-14")).toBeNull();

    // Outside week 2's block (into week 1 or week 3).
    expect(moveLongRun(plan, "run-w2-long", "2026-04-12")).toBeNull();
    expect(moveLongRun(plan, "run-w2-long", "2026-04-20")).toBeNull();

    // Past end of week 4.
    expect(moveLongRun(plan, "run-w4-long", "2026-05-04")).toBeNull();

    // Non-long sessions cannot be moved.
    expect(moveLongRun(plan, "run-w1-easy", "2026-04-07")).toBeNull();
    expect(moveLongRun(plan, "run-w1-steady", "2026-04-09")).toBeNull();

    // Unknown id and invalid calendar dates.
    expect(moveLongRun(plan, "does-not-exist", "2026-04-07")).toBeNull();
    expect(moveLongRun(plan, "run-w1-long", "2026-02-29")).toBeNull();
    expect(moveLongRun(plan, "run-w1-long", "not-a-date")).toBeNull();
    expect(moveLongRun({ ...plan, start: "bad-date" }, "run-w1-long", "2026-04-07")).toBeNull();

    expect(plan).toEqual(snapshot);
  });
});

describe("toggling easier and preserving saved pace", () => {
  it("toggles only the selected steady or long session, leaves easy and unknown ids untouched, and never mutates input or pace", () => {
    const plan = makeEndurancePlan("2026-04-06", "run", 305);
    const snapshot = structuredClone(plan);

    const easierSteady = toggleEasier(plan, "run-w1-steady");
    expect(easierSteady).not.toBe(plan);
    expect(easierSteady.sessions).not.toBe(plan.sessions);
    expect(easierSteady.paceSecondsPerKm).toBe(305);
    expect(easierSteady.sessions.find((s) => s.id === "run-w1-steady")?.easier).toBe(true);
    expect(easierSteady.sessions.filter((s) => s.easier)).toHaveLength(1);

    const easierBoth = toggleEasier(easierSteady, "run-w3-long");
    expect(easierBoth.paceSecondsPerKm).toBe(305);
    expect(easierBoth.sessions.find((s) => s.id === "run-w3-long")?.easier).toBe(true);
    expect(easierBoth.sessions.filter((s) => s.easier)).toHaveLength(2);

    // Toggling again turns easier back off without altering pace.
    const backOff = toggleEasier(easierBoth, "run-w1-steady");
    expect(backOff.paceSecondsPerKm).toBe(305);
    expect(backOff.sessions.find((s) => s.id === "run-w1-steady")?.easier).toBe(false);
    expect(backOff.sessions.find((s) => s.id === "run-w3-long")?.easier).toBe(true);

    // Easy session and unknown id are ignored, returning a cloned plan with identical data.
    const ignoredEasy = toggleEasier(plan, "run-w1-easy");
    expect(ignoredEasy).toEqual(plan);
    expect(ignoredEasy).not.toBe(plan);
    expect(ignoredEasy.sessions[0]).not.toBe(plan.sessions[0]);

    const ignoredMissing = toggleEasier(plan, "unknown-id");
    expect(ignoredMissing).toEqual(plan);
    expect(ignoredMissing).not.toBe(plan);

    // Repeated moves + easier edits leave pace completely untouched.
    const edited = toggleEasier(moveLongRun(easierBoth, "run-w1-long", "2026-04-12")!, "run-w1-long");
    expect(edited.paceSecondsPerKm).toBe(305);
    expect(plan).toEqual(snapshot);
  });
});

describe("reload, separate run/ride plans, and isolation from targets and calendar", () => {
  it("persists run and ride plans separately across reload without mutating run pace, targets, or schedule", () => {
    const a = bindAccount(A);

    // Seed nutrition targets and separate training calendar to ensure endurance edits never touch them.
    const storeWithTargets = {
      ...defaultStore(),
      settings: {
        ...defaultStore().settings,
        activeTargetProfile: {
          id: "rev-1",
          rev: 1,
          effectiveFrom: "2026-04-01",
          trainingDays: [1, 4],
          rest: { kcal: 2100, protein: 160, carbs: 210, fat: 65 },
          training: { kcal: 2400, protein: 160, carbs: 285, fat: 65 },
        },
      },
    };
    saveStoreFor(a, storeWithTargets as never);
    const scheduleJson = JSON.stringify({ start: "2026-04-06", count: 3, name: "Strength" });
    writeAccountItem(a, SCHEDULE_KEY, scheduleJson);
    const rawStoreBefore = readAccountItem(a, "store");

    // Build, edit, and save a run plan.
    const runPlan = toggleEasier(
      moveLongRun(makeEndurancePlan("2026-04-06", "run", 310), "run-w1-long", "2026-04-12")!,
      "run-w1-steady",
    );
    expect(saveEndurancePlan(a, runPlan)).toBe(true);
    expect(readEndurancePlan(a, "ride")).toBeNull();

    // Add a separate cycling plan on a different start date and edit its long ride.
    const ridePlan = toggleEasier(
      moveLongRun(makeEndurancePlan("2026-04-13", "ride", null), "ride-w2-long", "2026-04-21")!,
      "ride-w2-long",
    );
    expect(saveEndurancePlan(a, ridePlan)).toBe(true);

    // Simulate reload: unbind and rebind the same account.
    unbindAccount();
    resetStoreCache();
    const reloaded = bindAccount(A);

    const loadedRun = readEndurancePlan(reloaded, "run");
    const loadedRide = readEndurancePlan(reloaded, "ride");
    expect(loadedRun).toEqual(runPlan);
    expect(loadedRun?.paceSecondsPerKm).toBe(310);
    expect(loadedRide).toEqual(ridePlan);
    expect(loadedRide?.paceSecondsPerKm).toBeNull();

    expect(readAccountItem(reloaded, "store")).toBe(rawStoreBefore);
    expect(loadStore().settings.activeTargetProfile).toEqual(storeWithTargets.settings.activeTargetProfile);
    expect(readAccountItem(reloaded, SCHEDULE_KEY)).toBe(scheduleJson);
  });
});

describe("invalid input and unknown storage validation", () => {
  it("throws RangeError in makeEndurancePlan on invalid start date, sport, or run pace", () => {
    expect(() => makeEndurancePlan("", "run", 300)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-02-29", "run", 300)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-13-01", "run", 300)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026/04/06", "run", 300)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "swim" as Sport, null)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", 0)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", -5)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", 3600)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", 300.5)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", Number.NaN)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => makeEndurancePlan("2026-04-06", "run", "300" as never)).toThrow(RangeError);
  });

  const validRun = () => makeEndurancePlan("2026-04-06", "run", 300);
  const validRide = () => makeEndurancePlan("2026-04-06", "ride", null);

  const invalidStored: [string, unknown][] = [
    ["null", null],
    ["array", []],
    ["invalid start date", { ...validRun(), start: "2026-02-29" }],
    ["unsupported sport", { ...validRun(), sport: "swim" }],
    ["run pace 0", { ...validRun(), paceSecondsPerKm: 0 }],
    ["run pace 3600", { ...validRun(), paceSecondsPerKm: 3600 }],
    ["run pace decimal", { ...validRun(), paceSecondsPerKm: 300.5 }],
    ["run pace string", { ...validRun(), paceSecondsPerKm: "300" }],
    ["ride with non-null pace", { ...validRide(), paceSecondsPerKm: 300 }],
    ["missing session", { ...validRun(), sessions: validRun().sessions.slice(0, 11) }],
    ["duplicate session id", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 1 ? { ...s, id: validRun().sessions[0].id } : s)),
    }],
    ["blank session id", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 0 ? { ...s, id: "   " } : s)),
    }],
    ["untrimmed session id", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 0 ? { ...s, id: " run-w1-easy " } : s)),
    }],
    ["duplicate session date", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 2 ? { ...s, date: validRun().sessions[0].date } : s)),
    }],
    ["session date outside 4-week window", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 11 ? { ...s, date: "2026-05-04" } : s)),
    }],
    ["easy session marked easier", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 0 ? { ...s, easier: true } : s)),
    }],
    ["easy session moved off +0 offset", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 0 ? { ...s, date: "2026-04-07" } : s)),
    }],
    ["steady session moved off +2 offset", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 1 ? { ...s, date: "2026-04-09" } : s)),
    }],
    ["two long sessions in the same 7-day block", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 5 ? { ...s, date: "2026-04-12" } : s)),
    }],
    ["non-boolean easier", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 1 ? { ...s, easier: "yes" } : s)),
    }],
    ["unknown session kind", {
      ...validRun(),
      sessions: validRun().sessions.map((s, i) => (i === 1 ? { ...s, kind: "tempo" } : s)),
    }],
  ];

  it.each(invalidStored)("saveEndurancePlan rejects %s without overwriting an existing valid plan", (_label, bad) => {
    const a = bindAccount(A);
    const savedRun = validRun();
    const savedRide = validRide();
    expect(saveEndurancePlan(a, savedRun)).toBe(true);
    expect(saveEndurancePlan(a, savedRide)).toBe(true);

    expect(saveEndurancePlan(a, bad as EndurancePlan)).toBe(false);
    expect(readEndurancePlan(a, "run")).toEqual(savedRun);
    expect(readEndurancePlan(a, "ride")).toEqual(savedRide);
  });

  it.each(invalidStored)("readEndurancePlan returns null when storage holds %s", (_label, bad) => {
    const a = bindAccount(A);
    writeAccountItem(a, RUN_KEY, JSON.stringify(bad));
    writeAccountItem(a, RIDE_KEY, JSON.stringify(bad));
    expect(readEndurancePlan(a, "run")).toBeNull();
    expect(readEndurancePlan(a, "ride")).toBeNull();
  });

  it("readEndurancePlan returns null on malformed JSON, cross-sport storage mismatch, or invalid sport", () => {
    const a = bindAccount(A);
    writeAccountItem(a, RUN_KEY, "{not-json");
    expect(readEndurancePlan(a, "run")).toBeNull();

    // Valid ride JSON written under the run key is rejected.
    writeAccountItem(a, RUN_KEY, JSON.stringify(validRide()));
    expect(readEndurancePlan(a, "run")).toBeNull();

    // Valid run JSON written under the ride key is rejected.
    writeAccountItem(a, RIDE_KEY, JSON.stringify(validRun()));
    expect(readEndurancePlan(a, "ride")).toBeNull();

    expect(readEndurancePlan(a, "swim" as Sport)).toBeNull();
  });
});

describe("account isolation, stale handles, and blocked storage", () => {
  it("isolates plans by account and sport under account-storage keys", () => {
    const a = bindAccount(A);
    const runA = makeEndurancePlan("2026-04-06", "run", 300);
    const rideA = makeEndurancePlan("2026-04-06", "ride", null);
    expect(saveEndurancePlan(a, runA)).toBe(true);
    expect(saveEndurancePlan(a, rideA)).toBe(true);
    expect(listAccountKeys(A).sort()).toEqual([
      `smc:u:${A}:${RIDE_KEY}`,
      `smc:u:${A}:${RUN_KEY}`,
    ]);

    const b = bindAccount(B);
    expect(readEndurancePlan(b, "run")).toBeNull();
    expect(readEndurancePlan(b, "ride")).toBeNull();

    const runB = makeEndurancePlan("2026-05-04", "run", 270);
    expect(saveEndurancePlan(b, runB)).toBe(true);
    expect(listAccountKeys(B)).toEqual([`smc:u:${B}:${RUN_KEY}`]);
    expect(readEndurancePlan(b, "run")).toEqual(runB);
    expect(readEndurancePlan(b, "ride")).toBeNull();

    const aAgain = bindAccount(A);
    expect(readEndurancePlan(aAgain, "run")).toEqual(runA);
    expect(readEndurancePlan(aAgain, "ride")).toEqual(rideA);
  });

  it("refuses reads and writes from stale or closing account handles", () => {
    const a = bindAccount(A);
    const originalA = makeEndurancePlan("2026-04-06", "run", 300);
    expect(saveEndurancePlan(a, originalA)).toBe(true);

    const b = bindAccount(B);
    const replacement = makeEndurancePlan("2026-05-04", "run", 260);

    // Stale handle A cannot overwrite A or leak into B.
    expect(saveEndurancePlan(a, replacement)).toBe(false);
    expect(readEndurancePlan(a, "run")).toBeNull();
    expect(readEndurancePlan(b, "run")).toBeNull();

    // Closing account refuses reads and writes.
    expect(saveEndurancePlan(b, replacement)).toBe(true);
    closeAccount();
    expect(saveEndurancePlan(b, originalA)).toBe(false);
    expect(readEndurancePlan(b, "run")).toBeNull();

    // Unbound handle refuses reads and writes.
    unbindAccount();
    expect(saveEndurancePlan(b, originalA)).toBe(false);
    expect(readEndurancePlan(b, "run")).toBeNull();

    // Saved data for both accounts remained untouched.
    expect(readEndurancePlan(bindAccount(A), "run")).toEqual(originalA);
    expect(readEndurancePlan(bindAccount(B), "run")).toEqual(replacement);
  });

  it("catches blocked or full localStorage without throwing", () => {
    const a = bindAccount(A);
    const plan = makeEndurancePlan("2026-04-06", "run", 300);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });
    expect(saveEndurancePlan(a, plan)).toBe(false);
    expect(readEndurancePlan(a, "run")).toBeNull();

    vi.restoreAllMocks();
    expect(saveEndurancePlan(a, plan)).toBe(true);

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("SecurityError", "SecurityError");
    });
    expect(readEndurancePlan(a, "run")).toBeNull();
  });
});
