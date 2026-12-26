// The coach looks up workouts, the sets of a lift and saved routines, for the signed-in person only.
import { describe, expect, it } from "vitest";
import { makeExecutors } from "@/lib/coach/executors";
import { lookupTool } from "@/lib/coach/registry";
import { defaultPorts } from "@/lib/server/coach-ports";
import { trainingDays } from "@/lib/server/coach-training";
import { makeFakeDb, type Row } from "./_w4c1_db";

const NOW = "2026-09-18T18:20:00.000Z", TODAY = "2026-09-18", RANGE = { from: "2026-09-10", to: TODAY };
const uuid = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`;
const set = (n: number, exercise: string, load: number | null, reps: number | null, over: Row = {}): Row => ({ id: uuid(n), exercise, load, unit: load === null ? null : "kg", reps, rpe: null, side: null,
  group: null, suggestion: null, bodyweight: false, done: true, doneAt: "2026-09-16T17:10:00.000Z", addedAt: "2026-09-16T17:00:00.000Z", removedAt: null, rev: 1, ...over });
const session = (n: number, user_id: string, started_at: string, ended_at: string | null, sets: Row[], over: Row = {}): Row => ({ id: uuid(n), user_id, kind: "lift", origin: "web", tz: "UTC",
  status: ended_at ? "finished" : "active", started_at, ended_at, title: null, notes: "left knee hurt", rpe: null, active_kcal: null, distance_m: null, details_rev: 1, pauses: [], sets, rest: null, history: [], rev: 1, ...over });
const workout = (id: string, user_id: string, start_time: string, end_time: string, over: Row = {}): Row => ({ id, user_id, source_id: "watch", request_id: null, modality: "endurance", title: null, start_time, end_time, tz: "UTC",
  active_kcal: null, distance_m: null, avg_hr_bpm: null, rpe: null, notes: null, rev: 1, vendor_workout_id: id, created_at: start_time, deleted_at: null, health_sources: { kind: "apple_healthkit" }, ...over });
/** The workout row that a finished session stores. */
const finished = (n: number, start: string, end: string) => workout(`f${n}`, "a", start, end, { source_id: null, request_id: `training:${uuid(n)}`, modality: "strength", vendor_workout_id: null, health_sources: null });
const PUSH = session(1, "a", "2026-09-16T17:00:00.000Z", "2026-09-16T18:00:00.000Z", [
  set(11, "Bench press", 60, 8), set(12, "Bench press", 60, 8), set(13, "Bench press", 62.5, 6, { rpe: 9 }), set(14, "Bench press", 65, 5, { done: false, doneAt: null }),
  set(15, "Pull up", null, 10, { bodyweight: true }), set(16, "Squat", 200, 1, { removedAt: "2026-09-16T17:30:00.000Z" })], { title: "Push day" });
const tables = (over: Record<string, Row[]> = {}): Record<string, Row[]> => ({
  health_workouts: [
    workout("w1", "a", "2026-09-16T17:00:00.000Z", "2026-09-16T18:00:00.000Z", { source_id: null, request_id: `training:${uuid(1)}`, modality: "strength", vendor_workout_id: null, health_sources: null, rpe: 7 }),
    workout("w2", "a", "2026-09-17T06:00:00.000Z", "2026-09-17T06:40:00.000Z", { active_kcal: 410.4, distance_m: 7030, avg_hr_bpm: 151.6, notes: "asthma inhaler" }),
    workout("w3", "b", "2026-09-17T06:00:00.000Z", "2026-09-17T07:00:00.000Z", { title: "Private ride" }),
  ],
  training_sessions: [session(2, "a", "2026-09-18T18:00:00.000Z", null, [set(21, "Squat", 80, 5)]), PUSH, session(3, "b", "2026-09-16T17:00:00.000Z", "2026-09-16T18:00:00.000Z", [set(31, "Private lift", 99, 9)])],
  training_import_links: [], user_settings: [{ user_id: "a", weight_unit: "kg" }, { user_id: "b", weight_unit: "lb" }],
  training_routines: [{ id: uuid(5), user_id: "a", rev: 1, name: "Full body · Day A", exercises: ["Squat", "Bench press"] }, { id: uuid(6), user_id: "b", rev: 1, name: "Private routine", exercises: ["Row"] }], ...over,
});
const read = (range = RANGE, over?: Record<string, Row[]>) => trainingDays(makeFakeDb({ tables: tables(over) }).client, "a", range, new Date(NOW));

describe("get_training", () => {
  it("lists each workout once, newest first, with the sets that were done, and the saved routines", async () => {
    expect(await read()).toEqual({
      workouts: [
        { date: "2026-09-18", kind: "Lift", minutes: 20, in_progress: true, exercises: [{ exercise: "Squat", sets: "80 kg, 5 reps" }] },
        { date: "2026-09-17", kind: "Cardio", minutes: 40, active_kcal_estimate: 410, distance: "7.03 km", average_heart_rate: 152 },
        { date: "2026-09-16", kind: "Lift", title: "Push day", minutes: 60, effort_of_10: 7, exercises: [
          { exercise: "Bench press", sets: "2 x 60 kg, 8 reps; 62.5 kg, 6 reps, effort 9" }, { exercise: "Pull up", sets: "bodyweight, 10 reps" }] },
      ],
      routines: [{ name: "Full body · Day A", exercises: ["Squat", "Bench press"] }],
    });
  });
  const LIFT = [finished(1, "2026-09-16T17:00:00.000Z", "2026-09-16T18:00:00.000Z")];
  const link = (workout_id: string, status: string): Row => ({ user_id: "a", session_id: uuid(1), workout_id, status });
  const watch = (id: string, from: string, to: string, over: Row = {}) => workout(id, "a", `2026-09-16T${from}:00.000Z`, `2026-09-16T${to}:00.000Z`, { modality: "strength", ...over });
  const told = async (health_workouts: Row[], training_import_links: Row[] = []) =>
    (await read(RANGE, { health_workouts, training_import_links, training_sessions: [PUSH] })).workouts.map((w) => [w.kind, w.date, w.minutes, (w.exercises as unknown[] | undefined)?.length ?? 0]);
  it("knows the workout of a session by its id, never by its time", async () => {
    expect(await told([{ ...LIFT[0], start_time: "2026-09-15T12:00:00.000Z", end_time: "2026-09-15T13:00:00.000Z" }]), "moved to another day").toEqual([["Lift", "2026-09-15", 60, 2]]);
    expect(await told([...LIFT, watch("w9", "17:40", "18:40")], [link("w9", "linked")]), "a linked import that barely overlaps").toEqual([["Lift", "2026-09-16", 60, 2]]);
    expect(await told([...LIFT, watch("w9", "17:02", "17:58")]), "an import of the same workout").toEqual([["Lift", "2026-09-16", 56, 2]]);
    expect(await told([...LIFT, watch("w9", "17:02", "17:58")], [link("w9", "unlinked")]), "an import the person unlinked").toEqual([["Strength", "2026-09-16", 56, 0], ["Lift", "2026-09-16", 60, 2]]);
    expect(await told([...LIFT, watch("w9", "17:05", "17:20", { modality: "endurance" })]), "a warm-up inside the lift").toEqual([["Cardio", "2026-09-16", 15, 0], ["Lift", "2026-09-16", 60, 2]]);
    expect(await told([]), "a deleted workout").toEqual([]);
    expect(await told([...LIFT, watch("w8", "17:00", "17:20"), watch("w9", "17:25", "18:00")]), "two synced parts of one lift").toEqual([["Lift", "2026-09-16", 35, 2], ["Strength", "2026-09-16", 20, 0]]);
  });
  it("puts a workout on the day of its own time zone", async () => {
    const late = { tz: "America/Los_Angeles" }, at = ["2026-09-18T05:30:00.000Z", "2026-09-18T06:10:00.000Z"] as const; // 10:30 PM on the 17th there.
    const rows = { health_workouts: [workout("w1", "a", ...at, late)], training_sessions: [session(2, "a", at[0], null, [], late)] };
    const day = (d: string) => read({ from: d, to: d }, rows).then((r) => r.workouts.map((w) => [w.date, w.in_progress ?? false]));
    expect(await day("2026-09-17")).toEqual([["2026-09-17", false], ["2026-09-17", true]]);
    expect(await day("2026-09-18")).toEqual([]);
  });
  it("gives distance in miles unless the account is in kilograms", async () => {
    expect(await read({ from: "2026-09-17", to: "2026-09-17" }, { user_settings: [] })).toMatchObject({ workouts: [{ distance: "4.37 mi" }] });
  });
  it("reads only the person who asked, and never their notes", async () => {
    expect(JSON.stringify(await read())).not.toMatch(/Private|knee|asthma/);
  });
  it("says when lifts were left out or could not be read, and refuses a bad range or a failed read", async () => {
    const at = (n: number) => [`2026-09-15T${String(n % 24).padStart(2, "0")}:00:00.000Z`, `2026-09-15T${String(n % 24).padStart(2, "0")}:30:00.000Z`] as const;
    const lifts = (n: number, sets: (i: number) => Row[] = (i) => [set(500 + i, "Squat", 50 + i, 5)]) => ({
      training_sessions: Array.from({ length: n }, (_, i) => session(100 + i, "a", ...at(i), sets(i))), health_workouts: Array.from({ length: n }, (_, i) => finished(100 + i, ...at(i))) });
    const most = await read(RANGE, lifts(23)), sets = (r: typeof most) => r.workouts.filter((w) => (w.exercises as unknown[] | undefined)?.length).length;
    expect([most.workouts.length, sets(most), most.sets_of_older_lifts_left_out]).toEqual([23, 20, true]);
    expect(await read(RANGE, lifts(20))).not.toHaveProperty("sets_of_older_lifts_left_out");
    const long = await read(RANGE, lifts(6, (i) => Array.from({ length: 200 }, (_, k) => set(1000 + i * 200 + k, `${"Long exercise name ".repeat(5)}${k}`, k, 5))));
    expect(JSON.stringify(long).length).toBeLessThan(60_000); expect(long).toMatchObject({ sets_of_older_lifts_left_out: true, workouts: [{ exercises: expect.anything() }, {}, {}, {}, {}, { exercises: [] }] });
    const busy = Array.from({ length: 61 }, (_, i) => workout(`many${i}`, "a", ...at(i)));
    expect(await read(RANGE, { health_workouts: busy, training_sessions: [] })).toMatchObject({ older_workouts_left_out: true });
    const routines = Array.from({ length: 32 }, (_, i) => ({ id: uuid(600 + i), user_id: "a", rev: 1, name: i === 0 ? " Day A" : `Day ${i}`, exercises: ["Squat"] }));
    const listed = await read(RANGE, { training_routines: routines });
    expect([listed.routines.length, listed.routines_left_out, listed.routines_that_could_not_be_read]).toEqual([30, 1, 1]);
    expect(await read(RANGE, { training_sessions: [{ ...PUSH, sets: "broken" }] })).toMatchObject({ sessions_that_could_not_be_read: 1 });
    await expect(read({ from: "2026-08-01", to: TODAY })).rejects.toMatchObject({ code: "bad_range" });
    for (const table of ["health_workouts", "training_import_links", "training_sessions", "training_routines", "user_settings"]) {
      const { client } = makeFakeDb({ tables: tables(), readErrors: { [table]: { message: "down" } } });
      await expect(trainingDays(client, "a", RANGE, new Date(NOW)), table).rejects.toBeTruthy();
    }
  });
  it("is a read tool the coach can call three times in a turn", async () => {
    expect(lookupTool("get_training")).toMatchObject({ effect: "read", maxCallsPerTurn: 3 });
    const { client } = makeFakeDb({ tables: tables() });
    const executors = makeExecutors(defaultPorts(client, client, () => "id", { tz: "UTC", date: TODAY, now: NOW }));
    expect(await executors.get_training("a", { from: "2026-09-17", to: "2026-09-17" })).toMatchObject({ workouts: [{ kind: "Cardio" }] });
  });
});
