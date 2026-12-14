// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { defaultStore } from "@/lib/store";
import { generateProgram, readProgram, saveProgram, swapExercise } from "@/lib/training/strength-program";
import { h, held } from "@/tests/fixtures/jados-health/training-devices";
import { button, openTrain, reopen, setUpScreen, signal, tap, type } from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();
afterEach(() => { vi.unstubAllEnvs(); });

it("starts a saved dumbbell day offline and keeps its original movements across a plan edit and reload", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  await openTrain();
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
  await reopen();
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
  await reopen();
  await button("Finish lift");
  const entries = await held();
  expect(entries).toHaveLength(1);
  expect(entries[0].session.sets.map((set) => set.exercise)).toEqual(first.exercises);
  expect(readProgram(h)?.days[0].exercises).not.toEqual(first.exercises);
  expect(readAccountItem(h, "store")).toBe(original);
  expect(screen.queryByRole("button", { name: "Strength program" })).toBeNull();
});

it("opens a bodyweight day with optional weight and completes its first set in place", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  await openTrain();
  const plan = generateProgram(2, "bodyweight");
  expect(saveProgram(h, plan)).toBe(true);
  await tap("Strength program");
  await tap(`Start ${plan.days[0].name}`);
  await button("Finish lift");
  expect(screen.getByLabelText("Added weight (optional)")).toBeTruthy();
  type("Reps", "8");
  await tap("Complete set 1");
  await waitFor(async () => {
    const sets = (await held())[0].session.sets;
    expect(sets).toHaveLength(plan.days[0].exercises.length);
    expect(sets[0]).toMatchObject({ exercise: plan.days[0].exercises[0], done: true, reps: 8, bodyweight: true, load: null });
  });
});

it("keeps an unsaved preview when the run form is cancelled", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  await openTrain();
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

it.each([["production", "1"], ["development", ""]] as const)("hides programs outside the prototype (%s, %s)", async (mode, flag) => {
  vi.stubEnv("NODE_ENV", mode);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", flag);
  await openTrain();
  await button("Start lift");
  expect(screen.queryByRole("button", { name: "Strength program" })).toBeNull();
});
