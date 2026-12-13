/**
 * JADOS 05a: a finished training session and the watch's own record of it. Nothing links the two: the
 * overlap rule of lib/health/workouts.ts (same modality, at least half of the shorter window) is all
 * there is, for the week summary and for Liquid alike. A case it misses is an `it.fails("JE-NNN …")`
 * that holds the expected behaviour, beside a passing twin that pins today's value.
 * Synthetic data only.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { applySessionOps, createSession } from "@/lib/server/training-sessions";
import { listWorkouts } from "@/lib/server/workouts";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, liquid, op, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

let db: TrainingDb;
beforeEach(() => { db = new TrainingDb(); });
const mine = () => db.client(USER_ID);

async function finished(ops: TrainingOp[] = [op({ type: "finish" }, at(60))], over: Partial<TrainingStart> = {}): Promise<string> {
  const s = start(over);
  await createSession(mine(), USER_ID, s, ops, at(600));
  return s.id;
}
const watch = (from: Date, to: Date, over: { activeKcal?: number; modality?: string; tz?: string } = {}) =>
  db.importWorkout(USER_ID, { vendorId: "FIXTURE-WK-05A", modality: "strength", activeKcal: 320,
    start: from.toISOString(), end: to.toISOString(), ...over });
const workoutsOn = (date: string) => listWorkouts(mine(), USER_ID, date, date);
/** The two places that count a day, side by side. */
async function dayOf(date = DAY) {
  const workouts = await workoutsOn(date);
  const { sessions, minutes, kcal } = summarizeWorkouts(workouts);
  const { exercise } = liquid(workouts, date);
  return { week: [sessions, minutes, kcal], liquid: [exercise.sessions, exercise.minutes, exercise.addedKcal] };
}
const ONCE = { week: [1, 60, 320], liquid: [1, 60, 320] };

describe("an import the overlap rule finds", () => {
  it("with the window of the session: sessions, minutes and energy count once, in the week and in Liquid", async () => {
    await finished();
    watch(at(0), at(60));
    expect(await dayOf()).toEqual(ONCE);
  });

  it("that arrived before the finish, or that the phone sends again with new figures", async () => {
    watch(at(0), at(60), { activeKcal: 250 });
    await finished();
    watch(at(0), at(60));
    watch(at(0), at(60));
    expect(db.workouts(USER_ID)).toHaveLength(2);
    expect(await dayOf()).toEqual(ONCE);
  });

  it("after the session was shortened by a correction, or with a window that is a little off", async () => {
    const id = await finished([op({ type: "finish" }, at(200))]);
    await applySessionOps(mine(), USER_ID, id,
      [op({ type: "details", baseRev: 1, patch: { endedAt: at(65).toISOString() } }, at(300))], at(300));
    watch(at(3), at(63));
    expect(await dayOf()).toEqual(ONCE);
  });

  it("the effort the person gave the session still earns its protein in Liquid", async () => {
    const protein = async (rpe: number) => {
      db = new TrainingDb();
      await finished([op({ type: "finish", baseRev: 1, details: { rpe } }, at(60))]);
      watch(at(0), at(60), { activeKcal: 250 });
      // 250 kcal is no heavy session by itself, and over a low usual activity it still adds food.
      const { exercise, delta } = liquid(await workoutsOn(DAY), DAY, 100);
      expect(exercise).toMatchObject({ sessions: 1, minutes: 60, addedKcal: 250 });
      return delta?.protein;
    };
    expect(await protein(5)).toBe(0);
    expect(await protein(9)).toBeGreaterThan(0);
  });
});

describe("an import the overlap rule misses", () => {
  // Trains one minute, waits two hours, trains an hour: the workout is the start plus the active time.
  const paused = () => finished([op({ type: "pause" }, at(1)), op({ type: "resume" }, at(121)), op({ type: "finish" }, at(180))]);
  it.fails("JE-013 the session's window moved off the import's by a long pause: one session", async () => {
    await paused();
    watch(at(121), at(180));
    expect((await dayOf()).week[0]).toBe(1);
  });
  it("pins today's value: a long pause leaves 2 sessions and 119 minutes", async () => {
    await paused();
    watch(at(121), at(180));
    const day = await dayOf();
    expect([day.week, day.liquid.slice(0, 2)]).toEqual([[2, 119, 320], [2, 119]]);
  });

  it.fails("JE-014 the watch called the lift something else: one session", async () => {
    await finished();
    watch(at(0), at(60), { modality: "hiit" });
    expect((await dayOf()).week[0]).toBe(1);
  });
  it("pins today's value: another modality leaves 2 sessions and 120 minutes, with the energy once", async () => {
    await finished();
    watch(at(0), at(60), { modality: "hiit" });
    expect(await dayOf()).toEqual({ week: [2, 120, 320], liquid: [2, 120, 320] });
  });

  const abroad = async () => {
    const from = new Date("2027-03-10T02:00:00.000Z");
    const to = new Date("2027-03-10T03:00:00.000Z");
    await finished([op({ type: "finish" }, to)], { tz: "UTC", startedAt: from.toISOString() });
    watch(from, to, { tz: "America/New_York" });
    return [(await dayOf("2027-03-09")).liquid[0], (await dayOf("2027-03-10")).liquid[0]];
  };
  it.fails("JE-015 the two records name different time zones and so different days: one session", async () => {
    expect((await abroad()).reduce((a, b) => (a as number) + (b as number))).toBe(1);
  });
  it("pins today's value: two zones leave one session on each of two days", async () => {
    expect(await abroad()).toEqual([1, 1]);
  });
});

describe("the energy of a hand log and its synced record", () => {
  const record = (source: string, activeKcal: number | null, from = 0, to = 60): Workout => ({ id: `${source}-${from}`,
    modality: "strength", title: null, start: at(from).toISOString(), end: at(to).toISOString(), tz: "America/New_York",
    activeKcal, distanceM: null, avgHrBpm: null, rpe: null, notes: null, source, rev: 1 });

  it.each([
    [320, 400, 320], [320, null, 320], [null, 400, 400],
  ])("synced %s, hand log %s: Liquid and the week both say %s", (synced, hand, expected) => {
    const both = [record("manual", hand), record("apple_healthkit", synced)];
    expect([liquid(both).exercise.addedKcal, summarizeWorkouts(both).kcal]).toEqual([expected, expected]);
  });

  it("with no figure at all, Liquid prices the hour once", () => {
    const once = liquid([record("manual", null)]).exercise;
    expect(liquid([record("manual", null), record("apple_healthkit", null)]).exercise)
      .toMatchObject({ sessions: 1, minutes: 60, addedKcal: once.addedKcal });
    expect(once.addedKcal).toBeGreaterThan(0);
  });

  it("a hand log over two synced halves shares its figure between them and is not counted twice", () => {
    const all = [record("manual", 400), record("apple_healthkit", null, 0, 30), record("apple_healthkit", null, 30, 60)];
    expect(summarizeWorkouts(all)).toMatchObject({ sessions: 2, minutes: 60, kcal: 400 });
    expect(liquid(all).exercise).toMatchObject({ sessions: 2, minutes: 60, addedKcal: 400 });
  });
});
