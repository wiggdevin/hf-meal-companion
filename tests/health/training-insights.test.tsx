// @vitest-environment jsdom
/**
 * JADOS 05a / 06: weekly training volume & progression summary tests.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import TrainingInsights from "@/components/training/TrainingInsights";
import { summarizeWeeklyTraining as summarize } from "@/lib/training/insights";
import { makeLocalSession as loc, makeSet, makeSummary, makeWorkoutRow } from "./_training_fixtures";

afterEach(cleanup);
const NOW = new Date("2027-03-15T18:00:00.000Z");

describe("training insights", () => {
  it("returns null without completed sessions in the last 7 days", () => {
    const old = makeSummary({ title: "Old run", startedAt: "2027-03-01T10:00:00.000Z", endedAt: "2027-03-01T10:30:00.000Z" });
    expect(summarize({ sessions: [loc({ status: "active", endedAt: null })], recent: [old] }, NOW)).toBeNull();
  });
  it("keeps unknown energy null and separates kg/lb progression trends", () => {
    const lift = loc({ endedAt: "2027-03-14T11:00:00.000Z", sets: [makeSet()] });
    const run = loc({ kind: "run", startedAt: "2027-03-13T10:00:00.000Z", endedAt: "2027-03-13T10:30:00.000Z",
      details: { distanceM: 5000 } });
    expect(summarize({ sessions: [lift, run], recent: [] }, NOW)).toMatchObject({
      totalSessions: 2, counts: { lift: 1, run: 1, ride: 0 }, totalDistanceM: 5000,
      totalActiveMinutes: 90, recordedActiveKcal: null, activeKcalKnownCount: 0, volumeKg: 500,
    });
    const prev = loc({ startedAt: "2027-03-10T10:00:00.000Z", endedAt: "2027-03-10T10:40:00.000Z",
      sets: [makeSet(), makeSet({ exercise: "Bench press", load: 135, unit: "lb", reps: 8 })] });
    const latest = loc({ sets: [makeSet({ load: 105 }), makeSet({ exercise: "Bench press", load: 135, unit: "lb", reps: 10 })] });
    const prog = summarize({ sessions: [prev, latest], recent: [] }, NOW)!;
    expect([prog.volumeKg, prog.volumeLb, prog.progression]).toEqual([1025, 2430, [
      expect.objectContaining({ exercise: "Squat", latestBestLoad: 105, unit: "kg", loadDelta: 5, direction: "up" }),
      expect.objectContaining({ exercise: "Bench press", latestBestLoad: 135, unit: "lb", loadDelta: 0, repsDelta: 2, direction: "up" }),
    ]]);
  });
  it("counts a set for each side once", () => {
    const sided = (["left", "right", "left", "right"] as const).map((side) => makeSet({ exercise: "Split squat", load: null, unit: null, side }));
    expect(summarize({ sessions: [loc({ sets: [...sided, makeSet({ load: null, unit: null })] })], recent: [] }, NOW)).toMatchObject({ completedSets: 3, volumeKg: null });
  });
  it("adds the workouts of the log, and says for how many a figure is known", () => {
    const at = (day: number, over: object) => makeWorkoutRow({ start: `2027-03-${day}T10:00:00.000Z`, end: `2027-03-${day}T10:30:00.000Z`, activeKcal: null, ...over });
    const logged = [at(13, { modality: "endurance", distanceM: 5000 }), at(12, { modality: "endurance", title: "Easy run", activeKcal: 300 }), at(11, { modality: "recovery" }), at(10, {}), at(1, {})];
    expect(summarize({ sessions: [], recent: [], logged }, NOW)).toMatchObject({ totalSessions: 4, counts: { lift: 1, run: 1, ride: 0 }, otherCount: 2, totalDistanceM: 5000, distanceCount: 1, distanceKindCount: 2,
      totalActiveMinutes: 120, recordedActiveKcal: 300, activeKcalKnownCount: 1, volumeKg: null, completedSets: null });
    render(<TrainingInsights view={{ sessions: [], recent: [] }} logged={logged} unit="km" now={NOW} />);
    for (const text of [/1 lift · 1 run · 2 other/, "4 sessions", "120 min", "5 km (1 of 2)", "300 kcal (1 of 4)"]) expect(screen.getByText(text)).toBeTruthy();
  });
  it("compares no lift across one that was done on another device or whose saved copy may be old", () => {
    const at = (day: number, load: number) => ({ ...loc({ startedAt: `2027-03-${day}T10:00:00.000Z`, endedAt: `2027-03-${day}T10:40:00.000Z`, sets: [makeSet({ load })] }), sync: "synced" as const });
    const [first, last] = [at(10, 60), at(14, 70)]; const listed = [first, last].map(({ session: s }) => makeSummary({ id: s.id, kind: "lift", startedAt: s.startedAt, endedAt: s.endedAt, rev: s.rev }));
    const delta = (...recent: ReturnType<typeof makeSummary>[]) => summarize({ sessions: [first, last], recent }, NOW)!.progression.map((p) => p.loadDelta);
    const other = (day: number) => makeSummary({ kind: "lift", startedAt: `2027-03-${day}T10:00:00.000Z`, endedAt: `2027-03-${day}T10:40:00.000Z` });
    expect([delta(...listed), delta(other(12), ...listed), delta(other(15), ...listed), delta({ ...listed[0], rev: 9 }, listed[1]), delta()]).toEqual([[10], [], [10], [], []]);
  });
  it("renders summary, progression, Unknown energy, partial coverage, summary-only time, and hides when empty", () => {
    const empty = render(<TrainingInsights view={{ sessions: [], recent: [] }} unit="mi" now={NOW} />);
    expect(empty.container.firstChild).toBeNull(); empty.unmount();
    const l1 = loc({ startedAt: "2027-03-11T10:00:00.000Z", endedAt: "2027-03-11T10:45:00.000Z",
      sets: [makeSet({ exercise: "Deadlift", load: 140 })] });
    const ride = loc({ kind: "ride", startedAt: "2027-03-15T08:00:00.000Z", endedAt: "2027-03-15T09:00:00.000Z",
      details: { title: "Morning ride", rpe: 6, distanceM: 22_500 } });
    const main = render(<TrainingInsights view={{
      sessions: [l1, loc({ sets: [makeSet({ exercise: "Deadlift", load: 145 })] }), ride], recent: [],
    }} unit="km" now={NOW} />);
    for (const text of ["Weekly training", /2 lifts · 1 ride/, "3 sessions", "22.5 km", "Deadlift", "145 kg (+5 kg)", "Up", "Unknown"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.queryByText(/\b0 kcal/)).toBeNull(); main.unmount();
    const rKcal = loc({ kind: "run", startedAt: "2027-03-14T08:00:00.000Z", endedAt: "2027-03-14T08:30:00.000Z",
      details: { rpe: 7, activeKcal: 340, distanceM: 5000 } });
    const lNo = loc({ startedAt: "2027-03-15T08:00:00.000Z", endedAt: "2027-03-15T08:40:00.000Z" });
    const part = render(<TrainingInsights view={{ sessions: [rKcal, lNo], recent: [] }} unit="km" now={NOW} />);
    expect(screen.getByText("340 kcal (1 of 2)")).toBeTruthy(); part.unmount();

    const sumRun = makeSummary({ title: "Earlier run", startedAt: "2027-03-11T10:00:00.000Z", endedAt: "2027-03-11T10:25:00.000Z" });
    render(<TrainingInsights view={{
      sessions: [loc({ sets: [makeSet()] }), loc({ kind: "run", startedAt: "2027-03-14T08:00:00.000Z",
        endedAt: "2027-03-14T08:30:00.000Z", details: { distanceM: 5000 } })],
      recent: [makeSummary({ kind: "lift", title: "Earlier lift", endedAt: "2027-03-12T11:00:00.000Z" }), sumRun],
    }} unit="km" now={NOW} />);
    expect([Boolean(screen.getByText("Session time")), screen.queryByText("Active time"),
      Boolean(screen.getByText("500 kg (1 of 2 lifts)")), Boolean(screen.getByText("5 km (1 of 2)"))])
      .toEqual([true, null, true, true]);
  });
});
