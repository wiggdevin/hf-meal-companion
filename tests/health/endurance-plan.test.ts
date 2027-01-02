// @vitest-environment jsdom
/**
 * Four-week endurance plan builder, moves, easier toggle, and per-sport/account persistence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { listAccountKeys, writeAccountItem } from "@/lib/device/account-storage";
import { resetStoreCache } from "@/lib/store";
import {
  makeEndurancePlan as mk, moveLongRun as mv, readEndurancePlan as rd,
  saveEndurancePlan as sv, toggleEasier as ez, type EndurancePlan, type EnduranceSession, type Sport,
} from "@/lib/training/endurance-plan";
import {
  ACCT_A as A, ACCT_B as B, expectTargetsAndScheduleUnchanged, mockStorageThrow, seedTargetsAndSchedule,
} from "./_training_fixtures";
const [RUN_KEY, RIDE_KEY] = ["endurance-plan:run", "endurance-plan:ride"];
const sorted = (xs: string[]) => [...xs].sort((a, b) => a.localeCompare(b));
const kd = (p: EndurancePlan, from = 0, to = 3) => p.sessions.slice(from, to).map((s) => `${s.kind}:${s.date}`);
const run = (s = "2026-04-06", pace: number | null = 300) => mk(s, "run", pace);
const ride = (s = "2026-04-06", pace: number | null = null) => mk(s, "ride", pace);
const ps = (i: number, patch: Partial<EnduranceSession> | Record<string, unknown>, b = run()) => ({
  ...b, sessions: b.sessions.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
});
beforeEach(() => { localStorage.clear(); unbindAccount(); resetStoreCache(); });
afterEach(() => { vi.restoreAllMocks(); });
describe("endurance plans", () => {
  it("builds 4 deterministic weeks (offsets 0, 2, 5) with unique IDs, sorted dates, and valid pace bounds", () => {
    const [first, second] = [run("2026-04-06", 315), run("2026-04-06", 315)];
    expect(first).toEqual(second); expect(first).not.toBe(second);
    expect(first).toMatchObject({ start: "2026-04-06", sport: "run", paceSecondsPerKm: 315 });
    expect(first.sessions).toEqual([
      ["w1", "easy", "2026-04-06"], ["w1", "steady", "2026-04-08"], ["w1", "long", "2026-04-11"],
      ["w2", "easy", "2026-04-13"], ["w2", "steady", "2026-04-15"], ["w2", "long", "2026-04-18"],
      ["w3", "easy", "2026-04-20"], ["w3", "steady", "2026-04-22"], ["w3", "long", "2026-04-25"],
      ["w4", "easy", "2026-04-27"], ["w4", "steady", "2026-04-29"], ["w4", "long", "2026-05-02"],
    ].map(([w, kind, date]) => ({ id: `run-${w}-${kind}`, date, kind, easier: false })));
    const [ids, dates] = [first.sessions.map((s) => s.id), first.sessions.map((s) => s.date)];
    expect([new Set(ids).size, new Set(dates).size, dates, localStorage.length]).toEqual([12, 12, sorted(dates), 0]);
    expect([null, 1, 3599].map((p) => run("2026-04-06", p).paceSecondsPerKm)).toEqual([null, 1, 3599]);
    const [rNull, rPace] = [ride(), ride("2026-04-06", 300)];
    expect([rNull.sport, rNull.paceSecondsPerKm, rPace.paceSecondsPerKm, rNull.sessions.map((s) => s.id)])
      .toEqual(["ride", null, null, rPace.sessions.map((s) => s.id)]);
  });
  it.each([
    ["spring-forward", "2026-03-06", 300,
      ["2026-03-06", "2026-03-08", "2026-03-11", "2026-03-13", "2026-03-15", "2026-03-18",
        "2026-03-20", "2026-03-22", "2026-03-25", "2026-03-27", "2026-03-29", "2026-04-01"],
      [["2026-03-07", ["easy:2026-03-06", "long:2026-03-07", "steady:2026-03-08"]],
        ["2026-03-12", ["easy:2026-03-06", "steady:2026-03-08", "long:2026-03-12"]]] as const, "2026-03-13"],
    ["fall-back", "2026-10-30", 330,
      ["2026-10-30", "2026-11-01", "2026-11-04", "2026-11-06", "2026-11-08", "2026-11-11",
        "2026-11-13", "2026-11-15", "2026-11-18", "2026-11-20", "2026-11-22", "2026-11-25"],
      [["2026-11-02", ["easy:2026-10-30", "steady:2026-11-01", "long:2026-11-02"]]] as const, "2026-11-06"],
  ])("handles US %s DST dates and moves across it", (_n, start, pace, expected, moves, rejected) => {
    let plan = run(start, pace); expect(plan.sessions.map((s) => s.date)).toEqual(expected);
    for (const [target, order] of moves) { plan = mv(plan, "run-w1-long", target)!; expect(kd(plan)).toEqual(order); }
    expect(mv(run(start, pace), "run-w1-long", rejected)).toBeNull();
  });
  it("handles leap-year February, year rollover, moving within block, and invalid moves without mutating", () => {
    const leap = ride("2024-02-26");
    expect(leap.sessions.slice(0, 4).map((s) => s.date)).toEqual(["2024-02-26", "2024-02-28", "2024-03-02", "2024-03-04"]);
    expect(mv(leap, "ride-w1-long", "2024-02-29")?.sessions[2]).toMatchObject({ id: "ride-w1-long", date: "2024-02-29" });
    expect(run("2026-12-28").sessions.slice(0, 3).map((s) => s.date)).toEqual(["2026-12-28", "2026-12-30", "2027-01-02"]);
    const [base, snap] = [ez(run("2026-04-06", 295), "run-w2-long"), structuredClone(ez(run("2026-04-06", 295), "run-w2-long"))];
    for (const d of ["2026-04-14", "2026-04-16", "2026-04-17", "2026-04-18", "2026-04-19"]) {
      const m = mv(base, "run-w2-long", d)!; expect(m).not.toBe(base);
      const dates = m.sessions.map((s) => s.date);
      expect([m.paceSecondsPerKm, m.sessions.find((s) => s.id === "run-w2-long"), dates])
        .toEqual([295, { id: "run-w2-long", date: d, kind: "long", easier: true }, sorted(dates)]);
    }
    expect(kd(mv(base, "run-w2-long", "2026-04-14")!, 3, 6))
      .toEqual(["easy:2026-04-13", "long:2026-04-14", "steady:2026-04-15"]);
    const movedRide = mv(ride(), "ride-w4-long", "2026-05-03");
    expect([base, movedRide?.paceSecondsPerKm, movedRide?.sessions.find((s) => s.id === "ride-w4-long")?.date])
      .toEqual([snap, null, "2026-05-03"]);
    const [plan, pSnap] = [run(), structuredClone(run())];
    const bad: [string, string][] = [["run-w1-long", "2026-04-06"], ["run-w1-long", "2026-04-08"],
      ["run-w1-long", "2026-04-05"], ["run-w1-long", "2026-04-13"], ["run-w1-long", "2026-04-14"], ["run-w2-long", "2026-04-12"],
      ["run-w2-long", "2026-04-20"], ["run-w4-long", "2026-05-04"], ["run-w1-easy", "2026-04-07"], ["run-w1-steady", "2026-04-09"],
      ["does-not-exist", "2026-04-07"], ["run-w1-long", "2026-02-29"], ["run-w1-long", "not-a-date"]];
    for (const [id, d] of bad) expect(mv(plan, id, d)).toBeNull();
    expect([mv({ ...plan, start: "bad-date" }, "run-w1-long", "2026-04-07"), plan]).toEqual([null, pSnap]);
  });
  it("toggles easier on steady/long only, ignores easy/unknown ids, and never mutates input or pace", () => {
    const [plan, snap] = [run("2026-04-06", 305), structuredClone(run("2026-04-06", 305))];
    const e1 = ez(plan, "run-w1-steady"); expect(e1).not.toBe(plan); expect(e1.sessions).not.toBe(plan.sessions);
    const [e2, off] = [ez(e1, "run-w3-long"), ez(ez(e1, "run-w3-long"), "run-w1-steady")];
    expect([e1.paceSecondsPerKm, e1.sessions.filter((s) => s.easier).map((s) => s.id), e2.sessions.filter((s) => s.easier).length,
      off.paceSecondsPerKm, off.sessions.filter((s) => s.easier).map((s) => s.id)])
      .toEqual([305, ["run-w1-steady"], 2, 305, ["run-w3-long"]]);
    const [igEasy, igMiss] = [ez(plan, "run-w1-easy"), ez(plan, "unknown-id")];
    expect([igEasy, igMiss, ez(mv(e2, "run-w1-long", "2026-04-12")!, "run-w1-long").paceSecondsPerKm, plan])
      .toEqual([plan, plan, 305, snap]);
    expect(igEasy).not.toBe(plan); expect(igEasy.sessions[0]).not.toBe(plan.sessions[0]); expect(igMiss).not.toBe(plan);
  });
  it("persists run/ride across reload without touching targets or schedule, and isolates/guards handles & storage", () => {
    const a = bindAccount(A); const seeded = seedTargetsAndSchedule(a, "2026-04-01", "2026-04-06", 3);
    const runPlan = ez(mv(run("2026-04-06", 310), "run-w1-long", "2026-04-12")!, "run-w1-steady");
    const ridePlan = ez(mv(ride("2026-04-13"), "ride-w2-long", "2026-04-21")!, "ride-w2-long");
    expect([sv(a, runPlan), rd(a, "ride"), sv(a, ridePlan)]).toEqual([true, null, true]);
    unbindAccount(); resetStoreCache(); const re = bindAccount(A);
    expect([rd(re, "run"), rd(re, "run")?.paceSecondsPerKm, rd(re, "ride"), rd(re, "ride")?.paceSecondsPerKm])
      .toEqual([runPlan, 310, ridePlan, null]);
    expectTargetsAndScheduleUnchanged(re, seeded);
    localStorage.clear(); const [a2, runA, rideA] = [bindAccount(A), run(), ride()];
    expect([sv(a2, runA), sv(a2, rideA), listAccountKeys(A).sort()])
      .toEqual([true, true, [`smc:u:${A}:${RIDE_KEY}`, `smc:u:${A}:${RUN_KEY}`]]);
    const [b, runB] = [bindAccount(B), run("2026-05-04", 270)];
    expect([rd(b, "run"), rd(b, "ride"), sv(b, runB), listAccountKeys(B), rd(b, "run"), rd(b, "ride")])
      .toEqual([null, null, true, [`smc:u:${B}:${RUN_KEY}`], runB, null]);
    const stale = run("2026-05-04", 260);
    expect([sv(a2, stale), rd(a2, "run"), rd(bindAccount(A), "run"), rd(bindAccount(A), "ride")])
      .toEqual([false, null, runA, rideA]);
    const b2 = bindAccount(B); closeAccount();
    expect([sv(b2, runA), rd(b2, "run")]).toEqual([false, null]);
    unbindAccount(); expect([sv(b2, runA), rd(b2, "run"), rd(bindAccount(B), "run")]).toEqual([false, null, runB]);
    const c = bindAccount(A); mockStorageThrow("setItem", "QuotaExceededError");
    expect([sv(c, stale), rd(c, "run")]).toEqual([false, runA]);
    vi.restoreAllMocks(); mockStorageThrow("getItem", "SecurityError"); expect(rd(c, "run")).toBeNull();
  });
  const invalidStored: [string, unknown][] = [
    ["null", null], ["array", []], ["bad start", { ...run(), start: "2026-02-29" }],
    ["bad sport", { ...run(), sport: "swim" }], ["pace 0", { ...run(), paceSecondsPerKm: 0 }],
    ["pace 3600", { ...run(), paceSecondsPerKm: 3600 }], ["pace float", { ...run(), paceSecondsPerKm: 300.5 }],
    ["pace string", { ...run(), paceSecondsPerKm: "300" }], ["ride pace", { ...ride(), paceSecondsPerKm: 300 }],
    ["missing session", { ...run(), sessions: run().sessions.slice(0, 11) }],
    ["dup id", ps(1, { id: run().sessions[0].id })], ["blank id", ps(0, { id: "   " })],
    ["untrimmed id", ps(0, { id: " run-w1-easy " })], ["dup date", ps(2, { date: run().sessions[0].date })],
    ["out of window", ps(11, { date: "2026-05-04" })], ["easy easier", ps(0, { easier: true })],
    ["five long", ps(1, { kind: "long" })], ["non-bool easier", ps(1, { easier: "yes" })],
    ["bad kind", ps(1, { kind: "tempo" })],
  ];
  it("throws RangeError on invalid makeEndurancePlan inputs and rejects malformed/cross-sport storage", () => {
    for (const [s, sp, p] of [
      ["", "run", 300], ["2026-02-29", "run", 300], ["2026-13-01", "run", 300], ["2026/04/06", "run", 300],
      ["2026-04-06", "swim", null], ["2026-04-06", "run", 0], ["2026-04-06", "run", -5],
      ["2026-04-06", "run", 3600], ["2026-04-06", "run", 300.5], ["2026-04-06", "run", Number.NaN],
      ["2026-04-06", "run", Number.POSITIVE_INFINITY], ["2026-04-06", "run", "300"],
    ] as [string, Sport, number | null][]) expect(() => mk(s, sp, p)).toThrow(RangeError);
    const a = bindAccount(A); writeAccountItem(a, RUN_KEY, "{not-json"); expect(rd(a, "run")).toBeNull();
    writeAccountItem(a, RUN_KEY, JSON.stringify(ride())); writeAccountItem(a, RIDE_KEY, JSON.stringify(run()));
    expect([rd(a, "run"), rd(a, "ride"), rd(a, "swim" as Sport)]).toEqual([null, null, null]);
  });
  it("keeps each run on the day that the person moved it to, in another week too", () => {
    const a = bindAccount(A);
    for (const moved of [ps(0, { date: "2026-04-07" }), ps(1, { date: "2026-04-09" }), ps(5, { date: "2026-04-12" })] as EndurancePlan[]) {
      expect(sv(a, moved)).toBe(true); expect(rd(a, "run")).toEqual({ ...moved, sessions: [...moved.sessions].sort((x, y) => x.date.localeCompare(y.date)) });
    }
  });
  it.each(invalidStored)("rejects %s on save (preserving valid plans) and returns null on read", (_l, bad) => {
    const [a, r, ri] = [bindAccount(A), run(), ride()];
    expect([sv(a, r), sv(a, ri), sv(a, bad as EndurancePlan), rd(a, "run"), rd(a, "ride")]).toEqual([true, true, false, r, ri]);
    writeAccountItem(a, RUN_KEY, JSON.stringify(bad)); writeAccountItem(a, RIDE_KEY, JSON.stringify(bad));
    expect([rd(a, "run"), rd(a, "ride")]).toEqual([null, null]);
  });
});
