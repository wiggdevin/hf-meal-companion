import { describe, expect, it } from "vitest";
import { kindOf, loggedName, loggedOnly, sourceText, withLogged } from "@/lib/training/logged";
import { finishedSessions } from "@/lib/training/trained";
import type { Workout } from "@/lib/health/workouts";
import { makeLocalSession, makeWorkoutRow } from "@/tests/health/_training_fixtures";

const on = (from: string, minutes: number, over: Partial<Workout> = {}) => makeWorkoutRow({ id: `${from}-${over.source ?? "watch"}`, start: `2027-03-10T${from}:00.000Z`,
  end: new Date(Date.parse(`2027-03-10T${from}:00Z`) + minutes * 60_000).toISOString(), tz: "UTC", source: "apple_healthkit", ...over });
const run = (km: number | null, over: Partial<Workout> = {}) => on("10:00", 30, { modality: "endurance", distanceM: km === null ? null : km * 1000, ...over });

describe("what a workout of the log can count as", () => {
  it("goes by its kind and its name, and by its speed where it has no name", () => {
    expect(kindOf(on("10:00", 40))).toBe("lift"); expect([run(null), run(5), run(10)].map(kindOf)).toEqual([null, null, null]);
    expect([kindOf(run(2.5)), kindOf(run(14))]).toEqual([undefined, "ride"]); // 5 km an hour is a walk, and nobody runs 28.
    const named = (title: string, modality: Workout["modality"] = "endurance") => kindOf(run(2.5, { title, modality }));
    expect([named("Easy run"), named("Morning jog"), named("Recovery run", "recovery"), named("Track sprints", "hiit"), named("Spin class"), named("Bike to work")]).toEqual(["run", "run", "run", "run", "ride", "ride"]);
    expect([named("Swim"), named("Dog walk"), named("Rowing"), named("Yoga", "recovery"), named("Tennis", "other"), named("Circuits", "hiit")]).toEqual(Array(6).fill(undefined));
  });
  it("takes the sport that a name tells before a word that goes with many, and no other sport for a run", () => {
    const named = (title: string, modality: Workout["modality"] = "endurance", km: number | null = null) => kindOf(run(km, { title, modality }));
    expect([named("Treadmill walk"), named("Swim sprints", "hiit"), named("Bike sprints", "hiit"), named("Treadmill"), named("Half marathon")]).toEqual([undefined, undefined, "ride", "run", "run"]);
    expect([named("Soccer"), named("Kickboxing class"), named("Tennis with friends")]).toEqual([undefined, undefined, undefined]);
    expect([named("Cardio"), named("Zone 2"), named("Easy 5k"), named("Morning workout"), named("Riverside loop", "endurance", 5)]).toEqual([null, null, null, null, null]);
  });
  it("says where it came from, and nothing the log does not know", () => {
    expect([on("10:00", 5), on("10:00", 5, { source: "manual" }), on("10:00", 5, { source: "unknown" })].map(sourceText)).toEqual(["From Apple Health", "Added by you", "From another app"]);
    expect([loggedName(run(5)), loggedName(run(5, { title: "Parkrun" }))]).toEqual(["Cardio", "Parkrun"]);
  });
});
describe("every workout once", () => {
  const session = makeLocalSession({ startedAt: "2027-03-10T10:00:00.000Z", endedAt: "2027-03-10T10:45:00.000Z", tz: "UTC" }), trained = finishedSessions([session], []);
  const ids = (...w: Workout[]) => loggedOnly(w, trained).map((x) => x.id);
  it("leaves out what a session of Train stands behind", () => {
    const copy = on("10:00", 45, { id: "copy", source: "manual", sessionId: session.session.id }), linked = on("12:00", 45, { id: "linked", modality: "hiit", sessionId: session.session.id });
    expect(ids(copy, linked)).toEqual([]); expect(ids(on("10:05", 40, { id: "watch" }))).toEqual([]); // Not sent yet, so the account could not match it.
    expect(ids(copy, on("10:05", 40, { id: "watch" }))).toEqual([]); expect(ids(on("18:00", 40, { id: "evening" }))).toEqual(["evening"]);
  });
  it("keeps two that the person told apart", () => {
    const copy = on("10:00", 45, { id: "copy", source: "manual", sessionId: session.session.id, unlinkedWorkoutIds: ["watch"] });
    expect(ids(copy, on("10:05", 40, { id: "watch" }))).toEqual(["watch"]);
  });
  it("takes a hand log, or a second app, with the same workout for that workout", () => {
    expect(ids(run(5, { id: "hand", source: "manual" }), run(5, { id: "watch" }), run(5, { id: "app" }))).toEqual(["watch"]);
  });
  it("leaves a recording of a few minutes off the calendar, and gives a lift no distance", () => {
    expect(withLogged([], [on("10:00", 1), on("12:00", 4, { modality: "endurance" })])).toEqual([]);
    expect(withLogged([], [on("10:00", 5, { distanceM: 400 }), on("12:00", 30, { modality: "endurance", distanceM: 0 })]).map((t) => [t.kind, t.minutes, t.distanceM])).toEqual([["lift", 5, null], [null, 30, null]]);
  });
  it("puts a workout on the day it began, where it began", () => {
    const [late] = withLogged([], [on("16:00", 90, { tz: "Asia/Tokyo" })]); expect(late).toMatchObject({ date: "2027-03-11", kind: "lift", name: null, minutes: 90, lifts: null, logged: "From Apple Health" });
    expect(withLogged(trained, [on("08:00", 20), run(2)]).map((t) => t.date + t.endedAt.slice(11, 16))).toEqual(["2027-03-1008:20", "2027-03-1010:45"]);
  });
});
