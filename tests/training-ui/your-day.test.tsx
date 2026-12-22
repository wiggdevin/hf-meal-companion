// @vitest-environment jsdom
/** The joined-up day on Train: plan, food and sleep in one card, and the finish moment. Synthetic data only. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { account, macrosOf, saved } from "@/lib/rebalance/__fixtures__/days";
import { writeAccountItem } from "@/lib/device/account-storage";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { PROGRAM_DOC_KEY } from "@/lib/training/program-client";
import type { Store } from "@/lib/types";
import { body, finishedLift, h, openTrain, reopen, setUp, tap } from "./_harness";

const plans = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/lib/foods/eligible-client", async (original) => ({
  ...await original<typeof import("@/lib/foods/eligible-client")>(), loadEligibleLocalFoodIds: async () => new Set(["bean-stew"]) }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: async () => [] }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => ({ enabled: false, loading: false, unavailable: false, retry: () => undefined }) }));
vi.mock("@/lib/plan-day-client", async (original) => ({ ...await original<typeof import("@/lib/plan-day-client")>(), savePlanDay: plans.save }));

const TODAY = "2027-03-10"; // A Wednesday, 13:00 in New York.
setUp({ ny: true });
beforeEach(() => { plans.save.mockReset(); });
function food(training = 2200): void {
  const store = account(2000);
  Object.assign(store.settings.activeTargetProfile as object, { training: macrosOf(training) });
  store.foods = { "bean-stew": { id: "bean-stew", name: "Bean stew", role: "free", unit: "whole",
    perUnit: { protein: 35, carbs: 88, fat: 16 }, status: "eats", updatedAt: `${TODAY}T13:00:00.000Z` } } as unknown as Store["foods"];
  store.days[TODAY] = { eaten: { "meal-1": `${TODAY}T13:00:00.000Z`, "meal-2": `${TODAY}T17:00:00.000Z` }, itemOverrides: {
    "meal-1": saved(500, "Oat bowl"), "meal-2": saved(600, "Rice bowl"), "meal-3": saved(700, "Bean stew") } } as unknown as Store["days"][string];
  saveStore(store);
}
const program = (weekday: number) => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "t", name: "Strong", weeks: 4, equipment: "dumbbells",
  schedule: { start: "2027-03-08", count: 2, weekdays: [weekday] },
  days: [{ name: "Lower A", kind: "lift", focus: "Legs", routineId: null, exercises: ["Goblet squat"], guide: { sets: 3, reps: "8", restSeconds: 60 }, minutes: 35, weekday }] }));
const card = async () => { const c = await screen.findByRole("region", { name: "Your day" }); await waitFor(() => expect(c.isConnected && !c.hasAttribute("aria-busy")
  || screen.getByRole("region", { name: "Your day" }).textContent?.includes("kcal")).toBe(true)); return screen.getByRole("region", { name: "Your day" }); };

describe("your day", () => {
  it("joins the plan, the next meal and a short night, and offers training food on a rest-day target", async () => {
    food(); program(2); body.nights = { nights: [{ date: "2027-03-09", minutes: 320 }] };
    await openTrain(); const c = await card();
    expect(screen.getByRole("button", { name: "Start Lower A" }).className).toContain("btn-primary");
    expect(c.textContent).toContain("There's time for Lower A before Bean stew at 6:30 pm.");
    expect(c.textContent).toContain("900 kcal left"); await within(c).findByText("5 h 20 min");
    expect(c.textContent).toContain("Leave two reps in reserve on every set. Your food isn't cut for it.");
    expect(c.textContent).toContain("from 2,000 to 2,200 kcal"); expect(plans.save).not.toHaveBeenCalled();
    plans.save.mockRejectedValueOnce(new Error("offline")); await tap("Fuel today as a training day");
    await within(c).findByText("Couldn't save. Try again.");
    plans.save.mockImplementationOnce(async () => { const s = loadStore();
      saveStore({ ...s, days: { ...s.days, [TODAY]: { ...getDay(TODAY)!, dayTypeOverride: "training-10" } } }); });
    await act(async () => { fireEvent.click(within(c).getByRole("button", { name: "Fuel today as a training day" })); });
    await waitFor(() => expect(c.textContent).toContain("1,100 kcal left"));
    expect(plans.save).toHaveBeenLastCalledWith(TODAY, { dayTypeOverride: "training-10" }, { account: h });
    expect(screen.queryByRole("button", { name: "Fuel today as a training day" })).toBeNull();
  });
  it("on a day without a session it names the next one, offers nothing, and the breakdown is not called today's", async () => {
    food(); program(4); await openTrain(); const c = await card();
    expect(c.textContent).toContain("Rest day. Lower A is next, on Friday."); await within(c).findByText("No reading");
    expect(within(c).queryByRole("button")).toBeNull();
    expect(screen.getByText("Next session · Lower A")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start Lower A" }).className).toContain("btn-secondary");
  });
  it("without targets there is no card", async () => { program(2); await openTrain(); expect(screen.queryByRole("region", { name: "Your day" })).toBeNull(); });
});
describe("the finish", () => {
  it("shows what was done, then the food left; the next visit counts the session as done", async () => {
    food(); program(2); await finishedLift();
    const done = await screen.findByRole("region", { name: "Session finished" });
    expect(done.textContent).toMatch(/45min1set300 (kg|lb)lifted/); expect(done.textContent).toContain("Squat");
    await screen.findByText(/900 kcal left · /);
    await reopen(); food(); await act(async () => { window.dispatchEvent(new Event("focus")); });
    const c = await card(); expect(c.textContent).toContain("Training's done. Now eat: Bean stew");
    expect(screen.getByRole("button", { name: "Do Lower A again" }).className).toContain("btn-secondary");
  });
});
