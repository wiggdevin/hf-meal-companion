// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { defaultStore } from "@/lib/store";
import { generateProgram, readProgram, saveProgram, swapExercise } from "@/lib/training/strength-program";
import { h, held } from "@/tests/fixtures/jados-health/training-devices";
import { openLane3Train, reopenLane3 } from "@/tests/fixtures/jados-health/training-lane3-host";
import { button, setUpScreen, signal, tap } from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();

it("starts a saved dumbbell day offline and keeps its original movements across a plan edit and reload", async () => {
  await openLane3Train();
  const account = defaultStore();
  const trainingWeekdays = [1, 3, 4, 5];
  Object.assign(account.settings, { sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60,
    activityLevel: "moderate", goal: "recomp", trainingWeekdays });
  account.settings.activeTargetProfile = deriveTargetRevision({
    settings: account.settings, latestWeighInKg: 60, today: "2027-03-09", trainingWeekdays,
  });
  const original = JSON.stringify(account);
  expect(writeAccountItem(h, "store", original)).toBe(true);
  const plan = generateProgram(2, "dumbbells");
  expect(saveProgram(h, plan)).toBe(true);
  await reopenLane3();
  await signal("offline");
  await tap("Strength program");
  const [first] = plan.days;
  await tap("Change movements");
  await tap(`Swap ${first.exercises[0]} in ${first.name}`);
  await button(`Swap ${swapExercise(plan, 0, 0).days[0].exercises[0]} in ${first.name}`);
  await tap("Decline changes");
  expect(readProgram(h)).toEqual(plan);
  expect(readAccountItem(h, "store")).toBe(original);
  await tap(`Start ${first.name}`);
  await button("Finish lift");
  expect(saveProgram(h, swapExercise(plan, 0, 0))).toBe(true);
  await reopenLane3();
  await button("Finish lift");
  const entries = await held();
  expect(entries).toHaveLength(1);
  expect(entries[0].session.sets.map((set) => set.exercise)).toEqual(first.exercises);
  expect(readProgram(h)?.days[0].exercises).not.toEqual(first.exercises);
  expect(readAccountItem(h, "store")).toBe(original);
  expect(screen.queryByRole("button", { name: "Strength program" })).toBeNull();
});

it("starts a bodyweight day with bodyweight seeded sets in order", async () => {
  await openLane3Train();
  const plan = generateProgram(2, "bodyweight");
  expect(saveProgram(h, plan)).toBe(true);
  await tap("Strength program");
  await tap(`Start ${plan.days[0].name}`);
  await button("Finish lift");
  await waitFor(async () => {
    const sets = (await held())[0].session.sets;
    expect(sets).toHaveLength(plan.days[0].exercises.length);
    expect(sets.map((set) => ({ exercise: set.exercise, bodyweight: set.bodyweight, done: set.done, load: set.load, reps: set.reps })))
      .toEqual(plan.days[0].exercises.map((exercise) => ({ exercise, bodyweight: true, done: false, load: null, reps: null })));
  });
});

it("keeps an unsaved preview when the run form is cancelled", async () => {
  await openLane3Train();
  await tap("Strength program");
  await tap("2 days a week");
  await tap("Preview plan");
  const plan = generateProgram(2, "dumbbells");
  const [day] = plan.days;
  await tap(`Swap ${day.exercises[0]} in ${day.name}`);
  await tap("Log run");
  expect(screen.queryByRole("button", { name: "Save to this device" })).toBeNull();
  await tap("Cancel");
  await button(`Swap ${swapExercise(plan, 0, 0).days[0].exercises[0]} in ${day.name}`);
  expect(readProgram(h)).toBeNull();
});
