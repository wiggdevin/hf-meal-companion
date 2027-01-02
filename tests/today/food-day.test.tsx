// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { emptySnapshot } from "@/lib/health-week/schema";
import { allOps } from "@/lib/sync/idb";
import { __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { foodDay, compareProfile } from "@/lib/today/food-day";
import { readFoodDay } from "@/lib/today/read-food-day";
import { resolveDay } from "@/lib/resolve";
import type { TargetInputs } from "@/lib/types";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { workoutOnDate } from "@/lib/health-week/workout-edits";
import QuickPlan from "@/components/today/QuickPlan";

const mocks = vi.hoisted(() => ({ plan: vi.fn(), routine: vi.fn(), daily: vi.fn() }));
vi.mock("@/lib/device/account", async o => ({ ...await o<typeof import("@/lib/device/account")>(), accountFetch: mocks.plan }));
vi.mock("@/components/today/QuickSwap", () => { throw new Error("offline"); });
vi.mock("@/components/training/useToday", () => ({ useToday: () => "2027-01-04" }));
vi.mock("@/lib/health-week/client", () => ({ readRoutine: mocks.routine, ROUTINE_CHANGED: "jados:routine-updated" }));
vi.mock("@/lib/health-client", () => ({ fetchDaily: mocks.daily }));

const mon = "2027-01-04", tue = "2027-01-05";
const week = { name: "Lift", count: 3 as const, start: mon };
const inputs: TargetInputs = { goal: "maintain", activity: "moderate", weightKg: 70, weightSource: "trend",
  trainingWeekdays: [1, 3, 5], effectiveDate: mon, goalRateBpWeek: 0, formulaName: "Test" };
let account: AccountHandle;
beforeEach(async () => {
  vi.resetAllMocks(); localStorage.clear(); __resetStoreCache(); account = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory(); markAccountReady(account);
  const store = makeReadyStore([F.eggs, F.chicken, F.tuna, F.rice, F.oliveOil, F.toast, F.almonds, F.oats]);
  store.settings = { ...store.settings, goal: "maintain", trainingWeekdays: [1, 3, 5], activityLevel: "moderate", weightKg: 73,
    activeTargetProfile: { ...store.settings.activeTargetProfile!, effectiveFrom: mon, inputs, training: { kcal: 2200, protein: 130, carbs: 260, fat: 71 } } };
  saveStore(store);
  mocks.plan.mockImplementation(async () => Response.json({ plan: { week, program: null } }));
  mocks.routine.mockResolvedValue({ rev: 1, snapshot: emptySnapshot(mon) });
  mocks.daily.mockResolvedValue({ response: { days: [] } });
});
afterEach(() => { cleanup(); unbindAccount(); });

it("separates recurring nutrition weekdays from actual workouts and saved recovery choices", () => {
  const moved = { ...week, moves: [{ from: mon, to: tue }] };
  expect(foodDay(mon, null, null, moved)).toMatchObject({ expected: "rest", workout: null, trainingDays: [1, 3, 5] });
  expect(foodDay(tue, null, null, moved)).toMatchObject({ expected: "training", workout: "Lift" });
  const s = emptySnapshot(mon);
  s.adjustment = { date: tue, mode: "rest" };
  expect(foodDay(tue, s, null, moved).expected).toBe("rest");
  expect(foodDay(mon, s, null, week).expected).toBe("training");
  expect(foodDay("2027-02-01", s, null, week).expected).toBeNull();
});
it("compares only verifiable inputs without treating trend weight or weekday order as conflicts", async () => {
  const { settings } = loadStore(), active = settings.activeTargetProfile!;
  expect(compareProfile(settings, active, [5, 1, 3]).differences).toEqual([]);
  const edited = { ...settings, trainingWeekdays: [1, 3], goal: "gain_muscle" as const };
  expect(compareProfile(edited, active, [1, 4]).differences.map(row => row.label))
    .toEqual(["Goal", "Profile training days", "Workout days"]);
  expect(compareProfile(edited, null, [0]).differences).toEqual([]);
  expect(await allOps(account)).toEqual([]);
});
it("checks imported nights with recovery data and drops an unsupported workout suggestion on a failed read", async () => {
  const snapshot = emptySnapshot(mon);
  snapshot.nights.push({ date: mon, sleep: 330, readiness: 58, hrv: 24, pulse: 60, source: "manual" });
  mocks.routine.mockResolvedValue({ rev: 2, snapshot });
  expect(await readFoodDay(account, mon, mon)).toMatchObject({ reliable: true, ease: true, workout: "Lift" });
  expect(mocks.daily).toHaveBeenCalledWith(account, "2026-12-06", mon, { cache: false, recovery: true });
  mocks.plan.mockRejectedValueOnce(new Error("offline"));
  expect(await readFoodDay(account, mon, mon)).toMatchObject({ reliable: false, expected: null });
  expect(await allOps(account)).toEqual([]);
});
it("shows a rest-day switch without saving, then changes real meals and restores the prior targets on demand", async () => {
  const snapshot = emptySnapshot(mon);
  snapshot.adjustment = { date: mon, mode: "rest" };
  mocks.routine.mockResolvedValue({ rev: 2, snapshot });
  const before = loadStore().settings.activeTargetProfile;
  const current = () => resolveDay(loadStore(), mon, 0, new Set(Object.keys(loadStore().foods)));
  const oldPlan = current();
  render(<QuickPlan date={mon} />);
  const use = await screen.findByRole("button", { name: "Use rest-day meals" });
  expect(current().targets?.kcal).toBe(2200);
  expect(await allOps(account)).toEqual([]);
  fireEvent.click(use);
  const undo = await screen.findByRole("button", { name: /Undo day change/ });
  expect(current().targets?.kcal).toBe(1800);
  expect(current().slots).not.toEqual(oldPlan.slots);
  expect((await allOps(account)).at(-1)?.payload).toMatchObject({ day_type_override: "rest" });
  fireEvent.click(undo);
  await screen.findByText("Previous meal plan restored.");
  expect(current().targets?.kcal).toBe(2200);
  expect(current().slots).toEqual(oldPlan.slots);
  expect(loadStore().settings.activeTargetProfile).toEqual(before);
  const writes = await allOps(account);
  expect(writes.every(w => w.entity === "plan_days")).toBe(true);
  expect(writes.at(-1)?.payload).toMatchObject({ day_type_override: null });
});
it("identifies only the conflicting values and lets the person keep the saved revision without a write", async () => {
  const store = loadStore();
  saveStore({ ...store, settings: { ...store.settings, goal: "lose_fat" } });
  render(<QuickPlan date={mon} />);
  fireEvent.click(await screen.findByText("Review differences in your nutrition targets"));
  expect(screen.getByText("Currently saved · lose fat")).toBeTruthy();
  expect(screen.getByText("Review body & targets").getAttribute("href")).toBe("/settings#goals");
  fireEvent.click(screen.getByRole("button", { name: "Keep my targets for this visit" }));
  expect(screen.getByText(/Targets kept/)).toBeTruthy();
  expect(await allOps(account)).toEqual([]);
});
it("can move from a rest schedule to a training meal plan and undo from the menu", async () => {
  const store = loadStore(), target = store.settings.activeTargetProfile!;
  saveStore({ ...store, settings: { ...store.settings, activeTargetProfile: {
    ...target, inputs: { ...inputs, trainingWeekdays: [3, 5] },
  } } });
  render(<QuickPlan date={mon} />);
  await screen.findByRole("button", { name: "Use training-day meals" });
  fireEvent.click(screen.getByRole("button", { name: /Day type: rest day/ }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /Training day/ }));
  const undo = await screen.findByRole("button", { name: "Undo day change" });
  expect(loadStore().days[mon].dayTypeOverride).toBe("training-10");
  fireEvent.click(undo);
  await screen.findByText("Previous meal plan restored.");
  expect(loadStore().days[mon].dayTypeOverride).toBeUndefined();
});

it("keeps an offline account's day toggle usable and releases it to the calendar on sign-out", async () => {
  mocks.plan.mockRejectedValue(new Error("offline"));
  mocks.routine.mockRejectedValue(new Error("offline"));
  const visible = vi.fn();
  render(<QuickPlan date={mon} onToggleMounted={visible} />);
  await screen.findByText(/Couldn’t verify the full workout schedule/);
  expect(visible).toHaveBeenLastCalledWith(mon);
  fireEvent.click(screen.getByRole("button", { name: /Quick meal & recipe swaps/ }));
  await screen.findByText(/Reconnect and reload to check meal swaps/);
  fireEvent.click(screen.getByRole("button", { name: /Day type: training day/i }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /Rest day/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo day change" }));
  await screen.findByText("Previous meal plan restored.");
  act(() => { unbindAccount(); });
  expect(screen.queryByRole("button", { name: /Day type:/i })).toBeNull();
  expect(visible).toHaveBeenLastCalledWith("");
});

it("fills free dates of an edited template with Routine cardio and respects occupied weekdays", () => {
  const program = buildProgramFromTemplate("strength-foundation", { today: mon, weekdays: [0, 2], days: 2 });
  program.sourceTitle = "Custom strength";
  program.days[0].name = "Day A";
  const routine = emptySnapshot(mon);
  routine.days = [0, 1].map(weekday => ({ weekday, kind: "cardio", name: "Bike", minutes: 40, exercises: [], note: "Easy" }));
  expect(foodDay(mon, routine, program, null)).toMatchObject({ workout: "Day A", trainingDays: [1, 2, 3] });
  expect(foodDay(tue, routine, program, null)).toMatchObject({ workout: "Bike", expected: "training", trainingDays: [1, 2, 3] });
  expect(workoutOnDate(routine, tue, program)?.name).toBe("Bike");
  program.moves = [{ from: mon, to: "2027-01-07" }];
  expect(foodDay(mon, routine, program, null).expected).toBe("rest");
  expect(workoutOnDate(routine, mon, program)?.kind).toBe("rest");
});
