// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  makeEndurancePlan, moveLongRun, readEndurancePlan, saveEndurancePlan, toggleEasier,
} from "@/lib/training/endurance-plan";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { db, h } from "@/tests/fixtures/jados-health/training-devices";
import { button, openTrain, reopen, setUpScreen, tap, type } from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();
afterEach(() => { vi.unstubAllEnvs(); });

it("keeps future paces, date changes and the ride plan through a logged run outlier and a cold start", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  await openTrain();
  const plan = makeEndurancePlan("2027-03-08", "run", 360);
  const moved = moveLongRun(plan, plan.sessions[2].id, "2027-03-14")!;
  const edited = toggleEasier(moved, plan.sessions[1].id);
  expect(edited.sessions[1].easier).toBe(true);
  expect(edited.sessions[2].date).toBe("2027-03-14");
  expect(saveEndurancePlan(h, edited)).toBe(true);
  const cycling = makeEndurancePlan("2027-03-11", "ride", null);
  const rides = toggleEasier(moveLongRun(cycling, cycling.sessions[2].id, "2027-03-17")!, cycling.sessions[2].id);
  expect(saveEndurancePlan(h, rides)).toBe(true);

  // One unusually slow run, entered through the actual form, must never rebase the saved 6:00/km.
  await tap("Log run");
  await tap("km");
  type("Distance (optional)", "1");
  const duration = within(screen.getByRole("group", { name: "Time it took" }));
  fireEvent.change(duration.getByLabelText("Minutes"), { target: { value: "20" } });
  await tap("Save run");
  await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
  expect(db.workouts(USER_ID)[0].distance_m).toBe(1000);
  await reopen();
  await tap("Endurance plan");
  expect(await screen.findByText(/Reference pace 6:00 per km/)).toBeDefined();
  await tap("Week 2");
  expect(await screen.findByText("Your reference pace, 6:00 per km")).toBeDefined();
  await tap("Cycling");
  await tap("Week 1");
  const ride = await screen.findByText("Easier long ride");
  expect(ride.closest("li")?.textContent).toContain("Wed, Mar 17");
  expect(readEndurancePlan(h, "run")).toEqual(edited);
  expect(readEndurancePlan(h, "run")?.paceSecondsPerKm).toBe(360);
  expect(readEndurancePlan(h, "ride")).toEqual(rides);
});

it("keeps the planner out of the production Train screen", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  await openTrain();
  await button("Start lift");
  expect(screen.queryByRole("button", { name: "Endurance plan" })).toBeNull();
});
