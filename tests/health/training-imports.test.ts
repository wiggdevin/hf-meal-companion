/**
 * JADOS 05a: a finished training session and the watch's own record of it. The overlap rule of
 * lib/health/workouts.ts (same modality, at least half of the shorter window) links close matches
 * automatically. Cases it misses (JE-013 long pause, JE-014 different workout type, JE-015 different
 * time zones) stay separate unless the person explicitly links them (`linkSessionImport`), after
 * which they count once everywhere (week summary, Liquid, daily adjustment) and unlinking brings
 * the import back. Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import {
  getSessionImportLink, linkSessionImport, unlinkSessionImport,
} from "@/lib/server/training-import-links";
import { applySessionOps, createSession } from "@/lib/server/training-sessions";
import { deleteWorkout, listWorkouts } from "@/lib/server/workouts";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, liquid, op, OTHER_USER, refusal, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";

let db: TrainingDb;
beforeEach(() => { db = new TrainingDb(); });
const mine = () => db.client(USER_ID);

async function finished(ops: TrainingOp[] = [op({ type: "finish" }, at(60))], over: Partial<TrainingStart> = {}): Promise<string> {
  const s = start(over);
  await createSession(mine(), USER_ID, s, ops, at(600));
  return s.id;
}
const watch = (from: Date, to: Date, over: { vendorId?: string; activeKcal?: number | null; modality?: string; tz?: string } = {}) =>
  db.importWorkout(USER_ID, { vendorId: over.vendorId ?? "FIXTURE-WK-05A", modality: "strength", activeKcal: 320,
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

describe("explicitly linked imports (JE-013, JE-014, JE-015)", () => {
  // Trains one minute, waits two hours, trains an hour: the workout is the start plus the active time.
  const paused = () => finished([op({ type: "pause" }, at(1)), op({ type: "resume" }, at(121)), op({ type: "finish" }, at(180))]);

  it("JE-013 a long pause moved the session off the import: explicit link counts once, unlink restores both", async () => {
    const sessionId = await paused();
    const workoutId = watch(at(121), at(180));
    expect(await linkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID()))
      .toMatchObject({ status: "applied", linked: { id: workoutId, minutes: 59 } });
    expect(await dayOf()).toEqual({ week: [1, 59, 320], liquid: [1, 59, 320] });

    await unlinkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID());
    const after = await dayOf();
    expect([after.week, after.liquid.slice(0, 2)]).toEqual([[2, 119, 320], [2, 119]]);
  });

  it("JE-014 the watch called the lift another workout type: explicit link counts once, unlink restores both", async () => {
    const sessionId = await finished();
    const workoutId = watch(at(0), at(60), { modality: "hiit" });
    await linkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID());
    expect(await dayOf()).toEqual(ONCE);

    await unlinkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID());
    expect(await dayOf()).toEqual({ week: [2, 120, 320], liquid: [2, 120, 320] });
  });

  it("JE-015 the two records name different time zones and days: explicit link counts once across both days", async () => {
    const from = new Date("2027-03-10T02:00:00.000Z");
    const to = new Date("2027-03-10T03:00:00.000Z");
    const sessionId = await finished([op({ type: "finish" }, to)], { tz: "UTC", startedAt: from.toISOString() });
    const workoutId = watch(from, to, { tz: "America/New_York" });

    await linkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID());
    const linkedDays = [(await dayOf("2027-03-09")).liquid[0], (await dayOf("2027-03-10")).liquid[0]];
    expect(linkedDays).toEqual([1, 0]);
    expect(summarizeWorkouts(await listWorkouts(mine(), USER_ID, "2027-03-09", "2027-03-10")))
      .toMatchObject({ sessions: 1, minutes: 60, kcal: 320 });

    await unlinkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID());
    expect([(await dayOf("2027-03-09")).liquid[0], (await dayOf("2027-03-10")).liquid[0]]).toEqual([1, 1]);
  });

  it("without an explicit link, missed cases still count both so nothing is merged silently", async () => {
    await paused();
    watch(at(121), at(180));
    const pausedDay = await dayOf();
    expect([pausedDay.week, pausedDay.liquid.slice(0, 2)]).toEqual([[2, 119, 320], [2, 119]]);

    db = new TrainingDb();
    await finished();
    watch(at(0), at(60), { modality: "hiit" });
    expect(await dayOf()).toEqual({ week: [2, 120, 320], liquid: [2, 120, 320] });

    db = new TrainingDb();
    const from = new Date("2027-03-10T02:00:00.000Z");
    const to = new Date("2027-03-10T03:00:00.000Z");
    await finished([op({ type: "finish" }, to)], { tz: "UTC", startedAt: from.toISOString() });
    watch(from, to, { tz: "America/New_York" });
    expect([(await dayOf("2027-03-09")).liquid[0], (await dayOf("2027-03-10")).liquid[0]]).toEqual([1, 1]);
  });

  it("a later re-import or an automatic overlap pass never undoes the person's link or unlink", async () => {
    // Direction 1: link survives a re-import with updated watch figures.
    const s1 = await finished();
    const w1 = watch(at(0), at(60), { modality: "hiit", activeKcal: 260 });
    await linkSessionImport(mine(), USER_ID, s1, w1, randomUUID());
    watch(at(0), at(65), { modality: "hiit", activeKcal: 340 });
    expect(await dayOf()).toEqual({ week: [1, 65, 340], liquid: [1, 65, 340] });

    // Direction 2: explicit unlink survives a re-import AND prevents the automatic overlap pass from re-merging.
    db = new TrainingDb();
    const s2 = await finished();
    const w2 = watch(at(0), at(60), { modality: "strength", activeKcal: 320 });
    expect(await dayOf()).toEqual(ONCE); // automatic overlap before explicit choice
    await unlinkSessionImport(mine(), USER_ID, s2, w2, randomUUID());
    watch(at(0), at(60), { modality: "strength", activeKcal: 350 }); // re-import arrives later
    expect((await dayOf()).week[0]).toBe(2);
    expect((await dayOf()).liquid[0]).toBe(2);
  });

  it("enforces same account, finished session, import-only, one-to-one linking and request-id idempotency", async () => {
    const live = start();
    await createSession(mine(), USER_ID, live, [], at(0));
    const importA = watch(at(0), at(60), { vendorId: "WK-A" });
    const importB = watch(at(70), at(120), { vendorId: "WK-B" });
    const otherImport = db.importWorkout(OTHER_USER, {
      vendorId: "WK-OTHER", modality: "strength", activeKcal: 200, start: at(0).toISOString(), end: at(60).toISOString(),
    });

    // Live session cannot link.
    expect(await refusal(linkSessionImport(mine(), USER_ID, live.id, importA, randomUUID())))
      .toEqual([409, "session_not_finished"]);

    // Finish session; now test manual workout and cross-account refusals.
    await applySessionOps(mine(), USER_ID, live.id, [op({ type: "finish" }, at(60))], at(60));
    const manualId = db.workouts(USER_ID).find((r) => r.source_id === null)?.id as string;
    expect(await refusal(linkSessionImport(mine(), USER_ID, live.id, manualId, randomUUID())))
      .toEqual([422, "not_an_import"]);
    expect(await refusal(linkSessionImport(mine(), USER_ID, live.id, otherImport, randomUUID())))
      .toEqual([404, "workout_not_found"]);
    expect(await refusal(linkSessionImport(db.client(OTHER_USER), OTHER_USER, live.id, importA, randomUUID())))
      .toEqual([404, "session_not_found"]);

    // Link with requestId; retry replays without doing anything twice even after a later unlink.
    const req1 = randomUUID();
    expect(await linkSessionImport(mine(), USER_ID, live.id, importA, req1))
      .toMatchObject({ status: "applied", linked: { id: importA } });
    expect(await linkSessionImport(mine(), USER_ID, live.id, importA, req1))
      .toMatchObject({ status: "replayed", linked: { id: importA } });
    expect(await refusal(linkSessionImport(mine(), USER_ID, live.id, importB, req1)))
      .toEqual([409, "idempotency_conflict"]);

    // One import links to one session, and one session links to one import.
    const secondSession = await finished([op({ type: "finish" }, at(120))], { startedAt: at(70).toISOString() });
    expect(await refusal(linkSessionImport(mine(), USER_ID, secondSession, importA, randomUUID())))
      .toEqual([409, "import_already_linked"]);
    expect(await refusal(linkSessionImport(mine(), USER_ID, live.id, importB, randomUUID())))
      .toEqual([409, "session_already_linked"]);

    // Unlink, then a late retry of req1 does not re-link it.
    await unlinkSessionImport(mine(), USER_ID, live.id, importA, randomUUID());
    expect(await linkSessionImport(mine(), USER_ID, live.id, importA, req1))
      .toMatchObject({ status: "replayed", linked: null });
  });

  it("carries the session's effort and energy fallback onto the linked import, and restores manual if the import is deleted", async () => {
    const sessionId = await finished([op({ type: "finish", baseRev: 1, details: { rpe: 9, activeKcal: 410 } }, at(60))]);
    const workoutId = watch(at(121), at(180), { modality: "strength", activeKcal: null });
    await linkSessionImport(mine(), USER_ID, sessionId, workoutId, randomUUID());
    const [w] = await workoutsOn(DAY);
    expect([w.id, w.rpe, w.activeKcal]).toEqual([workoutId, 9, 410]);

    await deleteWorkout(mine(), USER_ID, workoutId, w.rev);
    const afterDelete = await workoutsOn(DAY);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].source).toBe("manual");
  });

  it("lists only same-account unlinked imports within one day before or after the session", async () => {
    const s1 = await finished();
    const s2 = await finished([op({ type: "finish" }, at(120))], { startedAt: at(70).toISOString() });
    const nearBefore = watch(at(-20 * 60), at(-19 * 60), { vendorId: "WK-BEFORE" });
    const nearAfter = watch(at(20 * 60), at(21 * 60), { vendorId: "WK-AFTER" });
    const takenByS2 = watch(at(70), at(120), { vendorId: "WK-TAKEN" });
    watch(at(-30 * 60), at(-29 * 60), { vendorId: "WK-TOO-OLD" });
    watch(at(30 * 60), at(31 * 60), { vendorId: "WK-TOO-NEW" });
    db.importWorkout(OTHER_USER, {
      vendorId: "WK-OTHER", modality: "strength", activeKcal: 200, start: at(0).toISOString(), end: at(60).toISOString(),
    });
    await linkSessionImport(mine(), USER_ID, s2, takenByS2, randomUUID());

    const view = await getSessionImportLink(mine(), USER_ID, s1);
    expect(view.linked).toBeNull();
    expect(view.candidates.map((c) => c.id).sort()).toEqual([nearBefore, nearAfter].sort());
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
