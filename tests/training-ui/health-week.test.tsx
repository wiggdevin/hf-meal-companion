// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import Workout, { useHistory } from "@/components/health-week/Workout";
import { markAccountReady } from "@/lib/device/account";
import type { WorkoutDay } from "@/lib/training/set-plan";
import { h, setUp } from "./_harness";

setUp({ quiet: true });
const days: WorkoutDay[] = [{ weekday: 0, name: "Lift A", kind: "lift", minutes: 30, note: "Stay comfortable",
  exercises: [{ name: "Row", sets: 3, low: 8, high: 12, unit: "reps" }] }];

it("opens today's sets and keeps later weeks free of guessed loads", async () => {
  markAccountReady(h);
  function Reader() { return <Workout days={days} history={useHistory(h,"2027-03-01")} start="2027-03-01" today="2027-03-01" recovery="normal" />; }
  render(<Reader />);
  expect(screen.getAllByText("8–12 reps")).toHaveLength(2);
  expect(await screen.findByText(/No recent sets/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open Train" }).getAttribute("href")).toBe("/train");
  fireEvent.click(screen.getByRole("button", { name: "Wk 4" }));
  expect(screen.getByText("Review recovery")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Lift A/ }));
  expect(screen.getAllByText("8–12 reps")).toHaveLength(3);
  expect(screen.queryByText(/No recent sets/)).toBeNull();
});

it("uses each movement's own targets in a live imported program", async () => {
  const { writeAccountItem } = await import("@/lib/device/account-storage");
  const { PROGRAM_DOC_KEY } = await import("@/lib/training/active-program");
  const { openTrain, button, tap } = await import("./_harness");
  const targets = [{ name: "Goblet squat", sets: 3, low: 6, high: 8, unit: "reps" }, { name: "Dumbbell floor press", sets: 1, low: 10, high: 12, unit: "reps" }];
  writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "hypertrophy-split", sourceTitle: "Imported routine",
    name: "Lift", weeks: 4, equipment: "dumbbells", schedule: { start: "2027-03-08", count: 2, weekdays: [2] },
    days: [{ name: "Lift A", kind: "lift", focus: "Legs", routineId: null, exercises: targets.map((x) => x.name),
      guide: { mode: "lift", sets: 3, reps: "8–12", restSeconds: 120, targets }, minutes: 30, weekday: 2 }] }));
  await openTrain();
  await tap("Start Lift A");
  await button("Finish lift");
  expect(screen.getByText(/2 × 6–8 · rest 120 s/)).toBeTruthy();
  await tap("Start Dumbbell floor press");
  expect(screen.getByText(/1 × 10–12 · rest 120 s/)).toBeTruthy();
});
