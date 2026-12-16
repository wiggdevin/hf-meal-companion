// @vitest-environment jsdom
/**
 * JADOS 05a / 06: weekly training volume & progression summary tests.
 * Verifies honest unknown energy (never invented calories), unit-safe lifting volume,
 * distance aggregation, and real progression trends.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import TrainingInsights from "@/components/training/TrainingInsights";
import { summarizeWeeklyTraining } from "@/lib/training/insights";
import type { TrainingSession, TrainingSet, TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";

afterEach(cleanup);

const NOW = new Date("2027-03-15T18:00:00.000Z");

function makeSet(overrides: Partial<TrainingSet>): TrainingSet {
  return {
    id: randomUUID(),
    exercise: "Squat",
    load: 100,
    unit: "kg",
    reps: 5,
    rpe: null,
    side: null,
    group: null,
    suggestion: null,
    bodyweight: false,
    done: true,
    doneAt: "2027-03-14T10:20:00.000Z",
    addedAt: "2027-03-14T10:15:00.000Z",
    removedAt: null,
    rev: 1,
    ...overrides,
  };
}

function makeLocal(overrides: Partial<TrainingSession>): LocalTrainingSession {
  const session: TrainingSession = {
    id: randomUUID(),
    kind: "lift",
    origin: "web",
    tz: "America/New_York",
    status: "finished",
    startedAt: "2027-03-14T10:00:00.000Z",
    endedAt: "2027-03-14T10:45:00.000Z",
    pauses: [],
    details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null },
    detailsRev: 1,
    sets: [],
    rest: null,
    history: [],
    rev: 1,
    ...overrides,
  };
  return { session, sync: "synced", conflicts: [], blocked: null, recorded: session };
}

describe("summarizeWeeklyTraining", () => {
  it("returns null when there are no completed sessions in the last 7 days", () => {
    const old: TrainingSummary = {
      id: randomUUID(),
      kind: "run",
      title: "Old run",
      startedAt: "2027-03-01T10:00:00.000Z",
      endedAt: "2027-03-01T10:30:00.000Z",
      tz: "UTC",
    };
    const live = makeLocal({ status: "active", endedAt: null });
    expect(summarizeWeeklyTraining({ sessions: [live], recent: [old] }, NOW)).toBeNull();
  });

  it("keeps unknown energy strictly null and never invents calories from duration", () => {
    const lift = makeLocal({
      kind: "lift",
      startedAt: "2027-03-14T10:00:00.000Z",
      endedAt: "2027-03-14T11:00:00.000Z",
      sets: [makeSet({ exercise: "Squat", load: 100, unit: "kg", reps: 5 })],
    });
    const run = makeLocal({
      kind: "run",
      startedAt: "2027-03-13T10:00:00.000Z",
      endedAt: "2027-03-13T10:30:00.000Z",
      details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: 5000 },
    });

    const summary = summarizeWeeklyTraining({ sessions: [lift, run], recent: [] }, NOW)!;
    expect(summary.totalSessions).toBe(2);
    expect(summary.counts).toEqual({ lift: 1, run: 1, ride: 0 });
    expect(summary.totalDistanceM).toBe(5000);
    expect(summary.totalActiveMinutes).toBe(90);
    expect(summary.recordedActiveKcal).toBeNull();
    expect(summary.activeKcalKnownCount).toBe(0);
    expect(summary.volumeKg).toBe(500);
  });

  it("computes progression trends across finished lifts and separates kg and lb honestly", () => {
    const prevLift = makeLocal({
      startedAt: "2027-03-10T10:00:00.000Z",
      endedAt: "2027-03-10T10:40:00.000Z",
      sets: [
        makeSet({ exercise: "Squat", load: 100, unit: "kg", reps: 5 }),
        makeSet({ exercise: "Bench press", load: 135, unit: "lb", reps: 8 }),
      ],
    });
    const latestLift = makeLocal({
      startedAt: "2027-03-14T10:00:00.000Z",
      endedAt: "2027-03-14T10:45:00.000Z",
      sets: [
        makeSet({ exercise: "Squat", load: 105, unit: "kg", reps: 5 }),
        makeSet({ exercise: "Bench press", load: 135, unit: "lb", reps: 10 }),
      ],
    });

    const summary = summarizeWeeklyTraining({ sessions: [prevLift, latestLift], recent: [] }, NOW)!;
    expect(summary.volumeKg).toBe(1025);
    expect(summary.volumeLb).toBe(2430);
    expect(summary.progression).toEqual([
      expect.objectContaining({ exercise: "Squat", latestBestLoad: 105, unit: "kg", loadDelta: 5, direction: "up" }),
      expect.objectContaining({ exercise: "Bench press", latestBestLoad: 135, unit: "lb", loadDelta: 0, repsDelta: 2, direction: "up" }),
    ]);
  });
});

describe("<TrainingInsights />", () => {
  it("renders weekly summary, distance, progression, and Unknown energy without inventing kcal", () => {
    const lift1 = makeLocal({
      startedAt: "2027-03-11T10:00:00.000Z",
      endedAt: "2027-03-11T10:45:00.000Z",
      sets: [makeSet({ exercise: "Deadlift", load: 140, unit: "kg", reps: 5 })],
    });
    const lift2 = makeLocal({
      startedAt: "2027-03-14T10:00:00.000Z",
      endedAt: "2027-03-14T10:45:00.000Z",
      sets: [makeSet({ exercise: "Deadlift", load: 145, unit: "kg", reps: 5 })],
    });
    const ride = makeLocal({
      kind: "ride",
      startedAt: "2027-03-15T08:00:00.000Z",
      endedAt: "2027-03-15T09:00:00.000Z",
      details: { title: "Morning ride", notes: null, rpe: 6, activeKcal: null, distanceM: 22_500 },
    });

    render(<TrainingInsights view={{ sessions: [lift1, lift2, ride], recent: [] }} unit="km" now={NOW} />);

    expect(screen.getByText("Weekly training")).toBeTruthy();
    expect(screen.getByText(/2 lifts · 1 ride/)).toBeTruthy();
    expect(screen.getByText("3 sessions")).toBeTruthy();
    expect(screen.getByText("22.5 km")).toBeTruthy();
    expect(screen.getByText("Deadlift")).toBeTruthy();
    expect(screen.getByText("145 kg (+5 kg)")).toBeTruthy();
    expect(screen.getByText("Up")).toBeTruthy();
    expect(screen.getByText("Unknown")).toBeTruthy();
    expect(screen.queryByText(/\b0 kcal/)).toBeNull();
  });

  it("shows recorded active energy with honest partial coverage count when only some sessions have kcal", () => {
    const runWithKcal = makeLocal({
      kind: "run",
      startedAt: "2027-03-14T08:00:00.000Z",
      endedAt: "2027-03-14T08:30:00.000Z",
      details: { title: null, notes: null, rpe: 7, activeKcal: 340, distanceM: 5000 },
    });
    const liftNoKcal = makeLocal({
      kind: "lift",
      startedAt: "2027-03-15T08:00:00.000Z",
      endedAt: "2027-03-15T08:40:00.000Z",
      details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null },
    });

    render(<TrainingInsights view={{ sessions: [runWithKcal, liftNoKcal], recent: [] }} unit="km" now={NOW} />);
    expect(screen.getByText("340 kcal (1 of 2)")).toBeTruthy();
  });

  it("renders nothing when there are no recent completed sessions", () => {
    const { container } = render(<TrainingInsights view={{ sessions: [], recent: [] }} unit="mi" now={NOW} />);
    expect(container.firstChild).toBeNull();
  });

  it("labels partial coverage honestly and calls summary-only durations 'Session time'", () => {
    const fullLift = makeLocal({
      kind: "lift",
      startedAt: "2027-03-14T10:00:00.000Z",
      endedAt: "2027-03-14T10:45:00.000Z",
      sets: [makeSet({ exercise: "Squat", load: 100, unit: "kg", reps: 5 })],
    });
    const fullRun = makeLocal({
      kind: "run",
      startedAt: "2027-03-14T08:00:00.000Z",
      endedAt: "2027-03-14T08:30:00.000Z",
      details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: 5000 },
    });
    const summaryLift: TrainingSummary = {
      id: randomUUID(),
      kind: "lift",
      title: "Earlier lift",
      startedAt: "2027-03-12T10:00:00.000Z",
      endedAt: "2027-03-12T11:00:00.000Z",
      tz: "UTC",
    };
    const summaryRun: TrainingSummary = {
      id: randomUUID(),
      kind: "run",
      title: "Earlier run",
      startedAt: "2027-03-11T10:00:00.000Z",
      endedAt: "2027-03-11T10:25:00.000Z",
      tz: "UTC",
    };

    render(
      <TrainingInsights
        view={{ sessions: [fullLift, fullRun], recent: [summaryLift, summaryRun] }}
        unit="km"
        now={NOW}
      />,
    );

    expect(screen.getByText("Session time")).toBeTruthy();
    expect(screen.queryByText("Active time")).toBeNull();
    expect(screen.getByText("500 kg (1 of 2 lifts)")).toBeTruthy();
    expect(screen.getByText("5 km (1 of 2)")).toBeTruthy();
  });
});
