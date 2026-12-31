// @vitest-environment jsdom
/**
 * Strength program generator, deterministic swaps, and per-account persistence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, closeAccount, unbindAccount } from "@/lib/device/account";
import { listAccountKeys, writeAccountItem } from "@/lib/device/account-storage";
import { defaultStore, resetStoreCache, saveStoreFor } from "@/lib/store";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import {
  allCatalogMovements, generateProgram as gen, movementsFor, readProgram as rd, saveProgram as sv, swapExercise as sw,
  type Equipment, type StrengthProgram,
} from "@/lib/training/strength-program";
import {
  ACCT_A as A, ACCT_B as B, expectTargetsAndScheduleUnchanged, mockStorageThrow, seedTargetsAndSchedule,
} from "./_training_fixtures";
const KEY = "strength-program";
const EXTRA = /\b(bench|barbell|cable|machine|rack|pull-?up|chin-?up|dip|box|step|chair|band|kettlebell|smith|wall|trx|ez-?bar|sled)\b/i;
const PRESCRIPTION = /\b(sets?|reps?|rpe|rir|rest|tempo|kg|lb|lbs|sec|min)\b|\d+\s*[x×]\s*\d+/i;
const [db2, bw2] = [() => gen(2, "dumbbells"), () => gen(2, "bodyweight")];
const d0 = (exercises: string[], base = db2(), name = "Full Body A"): StrengthProgram => ({
  ...base, days: [{ name, exercises }, base.days[1]],
});
const swaps = (p: StrengthProgram, d: number, e: number) =>
  Array.from({ length: 4 }, () => { p = sw(p, d, e); return p.days[d].exercises[e]; });
const checkClean = (ex: string, noDb = false) => {
  expect(ex).not.toMatch(EXTRA); expect(ex).not.toMatch(PRESCRIPTION);
  if (noDb) expect(ex).not.toMatch(/\b(dumbbell|goblet)\b/i);
};
beforeEach(() => { localStorage.clear(); unbindAccount(); resetStoreCache(); });
afterEach(() => { vi.restoreAllMocks(); });
describe("strength programs", () => {
  it("generates clean 2-day dumbbell plans and bodyweight plans/swaps free of extra gear or prescriptions", () => {
    const plan = db2();
    expect([plan.count, plan.equipment, plan.days.length, new Set(plan.days.map((d) => d.name)).size]).toEqual([2, "dumbbells", 2, 2]);
    expect(plan.days.flatMap((d) => d.exercises)).toContain("Dumbbell floor press");
    for (const day of plan.days) {
      expect(day.name.trim().length).toBeGreaterThan(0); expect(day.name).not.toMatch(PRESCRIPTION);
      expect([day.exercises.length, new Set(day.exercises.map((e) => e.toLowerCase())).size]).toEqual([4, 4]);
      for (const ex of day.exercises) checkClean(ex);
    }
    const bw = gen(4, "bodyweight");
    for (let d = 0; d < bw.days.length; d += 1) for (let e = 0; e < 4; e += 1) for (const ex of swaps(bw, d, e)) checkClean(ex, true);
  });
  it.each<[2 | 3 | 4, Equipment]>([
    [2, "dumbbells"], [3, "dumbbells"], [4, "dumbbells"], [2, "bodyweight"], [3, "bodyweight"], [4, "bodyweight"],
    [2, "gym"], [3, "gym"], [4, "gym"],
  ])("generates %i distinct full-body %s days with 4 unique movements each", (count, equipment) => {
    const [first, second] = [gen(count, equipment), gen(count, equipment)];
    expect(first).toEqual(second); expect(first).not.toBe(second);
    expect([first.count, first.equipment, first.days.length, new Set(first.days.map((d) => d.name)).size])
      .toEqual([count, equipment, count, count]);
    for (const day of first.days) expect([day.exercises.length, new Set(day.exercises).size]).toEqual([4, 4]);
  });
  it("rejects invalid gen args, cycles swaps immutably, prevents duplicates, and handles OOB/unknown data", () => {
    for (const args of [[1, "dumbbells"], [5, "dumbbells"], [2, "barbell"]] as const) {
      expect(() => gen(args[0] as never, args[1] as never)).toThrow(RangeError);
    }
    const [orig, snap] = [db2(), structuredClone(db2())];
    for (let i = 0; i < 4; i += 1) {
      const cycle = swaps(orig, 0, i);
      expect([cycle.length, new Set(cycle).size, cycle[3], cycle]).toEqual([4, 4, orig.days[0].exercises[i], swaps(orig, 0, i)]);
      expect(cycle[0]).not.toBe(orig.days[0].exercises[i]); for (const m of cycle) checkClean(m);
    }
    const swapped = sw(orig, 0, 1);
    expect(swapped).not.toBe(orig); expect(swapped.days).not.toBe(orig.days);
    expect(swapped.days[0]).not.toBe(orig.days[0]); expect(swapped.days[0].exercises).not.toBe(orig.days[0].exercises);
    expect([swapped.days[1], orig]).toEqual([orig.days[1], snap]);
    const next = sw(d0(["Goblet squat", "Dumbbell split squat", "Dumbbell floor press", "Dumbbell bent-over row"]), 0, 0);
    expect([next.days[0].exercises[0], new Set(next.days[0].exercises).size]).toEqual(["Dumbbell reverse lunge", 4]);
    const full = d0(["Goblet squat", "Dumbbell split squat", "Dumbbell reverse lunge", "Dumbbell front squat"]);
    expect(sw(full, 0, 0)).toEqual(full); expect(sw(full, 0, 0)).not.toBe(full);
    const bw = bw2();
    for (const [d, e] of [[-1, 0], [2, 0], [0, -1], [0, 4], [0.5, 0]]) {
      const r = sw(bw, d, e); expect(r).toEqual(bw); expect(r).not.toBe(bw);
    }
    expect(sw({ ...bw, equipment: "barbell" as never }, 0, 0).days).toEqual(bw.days);
    expect(sw(d0(["Barbell bench press", "Push-up", "Glute bridge", "Superman pull"], bw), 0, 0).days[0].exercises[0])
      .toBe("Barbell bench press");
  });
  it("swaps in a gym through its bars, machines and cables, then its dumbbells, and never to what is done without equipment", () => {
    const h = bindAccount(A), plan = gen(4, "gym"), all = (eq: Equipment) => Object.values(movementsFor(eq)).flat(), { pull } = movementsFor("gym"), { mobility } = movementsFor("bodyweight");
    expect(pull).toEqual(["Lat pulldown", "Seated cable row", "Barbell row", "Cable face pull", "Cable biceps curl", ...movementsFor("dumbbells").pull]);
    let p = plan; expect(pull.map(() => { p = sw(p, 0, 3); return p.days[0].exercises[3]; })).toEqual([...pull.slice(1), pull[0]]);
    expect(all("gym").filter((m) => all("bodyweight").includes(m))).toEqual(mobility); for (const eq of ["dumbbells", "bodyweight"] as const) expect(all(eq).filter((m) => EXTRA.test(m)), eq).toEqual([]);
    expect(allCatalogMovements("gym").slice(0, all("gym").length)).toEqual(all("gym")); expect(new Set(allCatalogMovements("gym"))).toEqual(new Set(allCatalogMovements())); expect(allCatalogMovements("later" as never)).toEqual(allCatalogMovements());
    const mixed = sw(sw(plan, 0, 0), 1, 1), [day, ...rest] = plan.days; expect([sv(h, mixed), rd(h)]).toEqual([true, mixed]);
    expect(sv(h, { ...plan, days: [{ ...day, exercises: ["Push-up", ...day.exercises.slice(1)] }, ...rest] }), "a push-up is in no list for a gym").toBe(false);
  });
  it("offers every movement of the gym before the first dumbbells, on whichever day the swap is made", () => {
    const pools = Object.values(movementsFor("gym")).slice(0, 4), weights = Object.values(movementsFor("dumbbells")).flat();
    for (const day of [0, 1, 2, 3]) pools.forEach((pool, at) => {
      let p = gen(4, "gym"); const seen = [p.days[day].exercises[at], ...pool.slice(1).map(() => { p = sw(p, day, at); return p.days[day].exercises[at]; })];
      expect(new Set(seen)).toEqual(new Set(pool)); expect(seen.map((m) => weights.includes(m)), `${day}: ${seen}`).toEqual(pool.map((m) => weights.includes(m)));
    });
  });
  const invalidPlans: [string, unknown][] = [
    ["null", null], ["bad equipment", { ...db2(), equipment: "barbell" }],
    ["extra gear", d0(["Goblet squat", "Dumbbell bench press", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"])],
    ["cross-eq db", d0(["Goblet squat", "Push-up", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"])],
    ["cross-eq bw", d0(["Goblet squat", "Push-up", "Glute bridge", "Superman pull"], bw2())],
    ["bad count", { ...db2(), count: 5 }], ["mismatched len", { ...db2(), count: 3 }],
    ["wrong move count", d0(["Goblet squat", "Dumbbell floor press", "Dumbbell Romanian deadlift"])],
    ["dup move", d0(["Goblet squat", " goblet  squat ", "Dumbbell Romanian deadlift", "Dumbbell bent-over row"])],
    ["blank day", d0(db2().days[0].exercises, db2(), "   ")],
    ["dup day", { ...db2(), days: [db2().days[0], { ...db2().days[1], name: "full body a" }] }],
    ["overlong day", d0(db2().days[0].exercises, db2(), "x".repeat(61))],
  ];
  it.each(invalidPlans)("rejects %s on save (preserving valid plan) and returns null on read", (_l, bad) => {
    const [a, saved] = [bindAccount(A), db2()];
    expect([sv(a, saved), sv(a, bad as StrengthProgram), rd(a)]).toEqual([true, false, saved]);
    writeAccountItem(a, KEY, JSON.stringify(bad)); expect(rd(a)).toBeNull();
  });
  it("handles preview/decline, malformed JSON, accepted swap reload, blocked storage, and account isolation", () => {
    const a = bindAccount(A); sw(db2(), 0, 0); sw(db2(), 1, 2);
    expect([localStorage.length, rd(a)]).toEqual([0, null]);
    writeAccountItem(a, KEY, "{not valid json"); expect(rd(a)).toBeNull();
    const orig = db2(); expect(sv(a, orig)).toBe(true);
    const seeded = seedTargetsAndSchedule(a, "2026-12-01", "2026-12-14", 2);
    expect([sw(orig, 0, 1).days[0].exercises[1] !== orig.days[0].exercises[1], gen(4, "bodyweight").equipment])
      .toEqual([true, "bodyweight"]);
    unbindAccount(); resetStoreCache(); const re = bindAccount(A);
    expect(rd(re)).toEqual(orig); expectTargetsAndScheduleUnchanged(re, seeded);
    localStorage.clear(); const a2 = bindAccount(A); saveStoreFor(a2, defaultStore());
    const sched = JSON.stringify({ start: "2026-12-14", count: 2, name: "Strength" });
    writeAccountItem(a2, SCHEDULE_KEY, sched);
    const [storeRaw, swapped] = [localStorage.getItem(`smc:u:${A}:store`), sw(db2(), 0, 0)];
    expect(sv(a2, swapped)).toBe(true); unbindAccount(); const re2 = bindAccount(A);
    expect([rd(re2), localStorage.getItem(`smc:u:${A}:store`), localStorage.getItem(`smc:u:${A}:${SCHEDULE_KEY}`)])
      .toEqual([swapped, storeRaw, sched]);
    mockStorageThrow("setItem", "QuotaExceededError"); expect([sv(re2, orig), rd(re2)]).toEqual([false, swapped]);
    vi.restoreAllMocks(); mockStorageThrow("getItem", "SecurityError"); expect(rd(re2)).toBeNull(); vi.restoreAllMocks();
    localStorage.clear(); const [accA, planA] = [bindAccount(A), db2()];
    expect([sv(accA, planA), listAccountKeys(A)]).toEqual([true, [`smc:u:${A}:${KEY}`]]);
    const [accB, planB] = [bindAccount(B), gen(3, "bodyweight")];
    expect([rd(accB), sv(accB, planB), listAccountKeys(B), rd(accB), rd(bindAccount(A))])
      .toEqual([null, true, [`smc:u:${B}:${KEY}`], planB, planA]);
    const other = gen(4, "bodyweight");
    expect([sv(accA, other), rd(accA), rd(accB)]).toEqual([false, null, null]);
    unbindAccount(); expect([sv(accB, other), rd(accB), rd(bindAccount(B))]).toEqual([false, null, planB]);
    const liveA = bindAccount(A); closeAccount();
    expect([sv(liveA, planB), rd(liveA)]).toEqual([false, null]);
    unbindAccount(); expect(rd(bindAccount(A))).toEqual(planA);
  });
});
