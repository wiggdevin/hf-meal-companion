// @vitest-environment jsdom
/** The joined-up day on Train: plan, food and sleep in one card, and the finish moment. Synthetic data only. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TrainingArea from "@/components/training/TrainingArea";
import { markAccountReady } from "@/lib/device/account";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { account, macrosOf, saved } from "@/lib/rebalance/__fixtures__/days";
import { writeAccountItem } from "@/lib/device/account-storage";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { makeEndurancePlan } from "@/lib/training/endurance-plan";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import type { Store } from "@/lib/types";
import { addSet, body, button, chooseExercise, clock, finishedLift, finishLift, h, openTrain, reopen, setUp, signal, tap, tapSession, type, wait } from "./_harness";

const plans = vi.hoisted(() => ({ save: vi.fn() }));
const rules = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock("@/lib/foods/eligible-client", async (original) => ({
  ...await original<typeof import("@/lib/foods/eligible-client")>(), loadEligibleLocalFoodIds: async () => rules.ids }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: async () => [] }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => ({ enabled: false, loading: false, unavailable: false, retry: () => undefined }) }));
vi.mock("@/lib/plan-day-client", async (original) => ({ ...await original<typeof import("@/lib/plan-day-client")>(), savePlanDay: plans.save }));

const TODAY = "2027-03-10"; // A Wednesday, 13:00 in New York.
setUp({ ny: true });
beforeEach(() => { plans.save.mockReset(); rules.ids = new Set(["bean-stew"]); });
function food(training = 2200): void {
  const store = account(2000);
  Object.assign(store.settings.activeTargetProfile as object, { training: macrosOf(training) });
  store.foods = { "bean-stew": { id: "bean-stew", name: "Bean stew", role: "free", unit: "whole",
    perUnit: { protein: 35, carbs: 88, fat: 16 }, status: "eats", updatedAt: `${TODAY}T13:00:00.000Z` } } as unknown as Store["foods"];
  store.days[TODAY] = { eaten: { "meal-1": `${TODAY}T13:00:00.000Z`, "meal-2": `${TODAY}T17:00:00.000Z` }, itemOverrides: {
    "meal-1": saved(500, "Oat bowl"), "meal-2": saved(600, "Rice bowl"), "meal-3": saved(700, "Bean stew") } } as unknown as Store["days"][string];
  saveStore(store);
}
const daily = (over: object = {}) => ({ date: TODAY, status: "off", recoveryState: "steady", baseline: macrosOf(2000), dynamic: null, delta: null, exercise: { addedKcal: 0 }, summary: "", ...over });
const offer = () => screen.queryByRole("button", { name: "Fuel today as a training day" });
const program = (weekday: number, exercises = ["Goblet squat"], templateId = "t") => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId, name: "Strong", weeks: 4, equipment: "dumbbells",
  schedule: { start: "2027-03-08", count: 2, weekdays: [weekday] },
  days: [{ name: "Lower A", kind: "lift", focus: "Legs", routineId: null, exercises, guide: { mode: "lift", sets: 3, reps: "8", restSeconds: 60 }, minutes: 35, weekday }] }));
const card = () => screen.findByRole("region", { name: "Your day" });
/** The food, the night and the day's adjustment are in. */
const settled = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 120)); }); };
const day = (name: string) => screen.findByRole("article", { name });

describe("your day", () => {
  it("joins the plan, the next meal and a short night, and offers training food on a rest-day target", async () => {
    food(); program(2); body.nights = { nights: [{ date: "2027-03-09", minutes: 320 }] }; body.dynamic = daily();
    await openTrain(); const c = await card();
    expect((await button("Start Lower A")).className).toContain("btn-primary");
    expect(c.textContent).toContain("There's time for Lower A before Bean stew at 6:30 pm.");
    await waitFor(() => expect(c.textContent).toContain("Leave two reps in reserve on every set."));
    await button("Fuel today as a training day"); expect(c.textContent).toContain("rest day: 2,000 kcal. A training day is 2,200"); expect(plans.save).not.toHaveBeenCalled();
    plans.save.mockRejectedValueOnce(new Error("offline")); await tap("Fuel today as a training day");
    await within(c).findByText("Couldn't save. Try again.");
    plans.save.mockImplementationOnce(async () => { const s = loadStore();
      saveStore({ ...s, days: { ...s.days, [TODAY]: { ...getDay(TODAY)!, dayTypeOverride: "training-10" } } }); });
    const press = within(c).getByRole("button", { name: "Fuel today as a training day" }); press.focus();
    fireEvent.click(press); fireEvent.click(press); await act(async () => undefined);
    await waitFor(() => expect(within(c).getByRole("status").textContent).toBe("Your food today is set for a training day: 2,200 kcal.")); expect(plans.save).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(c);
    expect(plans.save).toHaveBeenLastCalledWith(TODAY, { dayTypeOverride: "training-10" }, { account: h, guard: expect.any(Function) });
    const { guard } = plans.save.mock.lastCall![2] as { guard: (d: unknown) => void };
    expect(() => guard({ dayTypeOverride: "rest" })).toThrow(); expect(() => guard(undefined)).not.toThrow(); clock(24 * 60); expect(() => guard(undefined)).toThrow();
    expect(offer()).toBeNull();
  });
  it("does not read the day again when only the page around it is drawn again", async () => {
    food(); program(2); body.dynamic = daily(); const asked = vi.spyOn(globalThis, "fetch"), reads = () => asked.mock.calls.filter(([url]) => String(url).startsWith("/api/nutrition/dynamic?")).length;
    markAccountReady(h); const page = render(createElement(TrainingArea)); await button("Fuel today as a training day"); const before = reads(); expect(before).toBeGreaterThan(0);
    for (let n = 0; n < 3; n += 1) { page.rerender(createElement(TrainingArea)); await act(async () => undefined); }
    expect(reads()).toBe(before);
  });
  it.each<[string, unknown]>([["is unreadable", null], ["runs", daily({ status: "active", baseline: macrosOf(2000), dynamic: macrosOf(2180), delta: macrosOf(180), exercise: { addedKcal: 180 }, summary: "Your lift added 180." })],
    ["is on hold", daily({ status: "held" })], ["fails on the server", new Response(JSON.stringify({ error: "unavailable" }), { status: 503 })], ["answers for another day", daily({ date: "2027-03-09" })], ["is off for a target changed on another device", daily({ baseline: macrosOf(1800) })]])("offers no training food while the daily adjustment %s", async (_, answer) => {
    food(); program(2); body.dynamic = answer; await openTrain(); const c = await card(); await settled(); expect(offer()).toBeNull();
    expect(!!c.textContent?.includes("Your lift added 180. With today's adjustment: 1,080 kcal left.")).toBe((answer as { status?: string } | null)?.status === "active");
  });
  it.each([["an adjustment turned on", { status: "active" }], ["a target changed on another device", { baseline: macrosOf(1800) }]])("asks again at the tap: %s since then saves nothing", async (_, since) => {
    food(); program(2); body.dynamic = daily(); await openTrain(); await button("Fuel today as a training day"); body.dynamic = daily(since);
    await tap("Fuel today as a training day"); await waitFor(() => expect(offer()).toBeNull()); expect(plans.save).not.toHaveBeenCalled();
  });
  it("saves nothing at the tap when the server has switched the adjustment off, and says so", async () => {
    food(); program(2); body.dynamic = daily(); await openTrain(); await button("Fuel today as a training day");
    body.dynamic = new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
    await tap("Fuel today as a training day"); await waitFor(() => expect(offer()).toBeNull()); expect(plans.save).not.toHaveBeenCalled();
    expect(within(await card()).getByText("Couldn't confirm your food for today. Nothing was changed.")).toBeTruthy();
  });
  it("the offer can't be taken while its answer is being read again", async () => {
    food(); program(2); body.dynamic = daily(); await openTrain(); await button("Fuel today as a training day");
    await waitFor(() => expect(offer()).toHaveProperty("disabled", false));
    let answer: (v: unknown) => void = () => undefined; body.dynamic = new Promise((r) => { answer = r; });
    await act(async () => { window.dispatchEvent(new Event("body-changed")); }); await waitFor(() => expect(offer()).toHaveProperty("disabled", true));
    await act(async () => { answer(daily()); }); await waitFor(() => expect(offer()).toHaveProperty("disabled", false));
  });
  it("the week follows the active program, not the older training week", async () => {
    food(); writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: "2027-03-08", count: 3, name: "Upper body" })); program(4); await openTrain();
    await day("Today, Rest"); expect(screen.queryByRole("button", { name: "Start Upper body" })).toBeNull();
  });
  it("the week shows the days that were planned by hand after the program ended", async () => {
    food(); program(2); clock(30 * 24 * 60); writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: "2027-04-09", count: 3, name: "Upper body" }));
    await openTrain(); await day("Today, Upper body");
    // One first choice on the page: today's session, not the next program.
    expect([await button("Start Upper body"), await button("Start this program")].map((b) => b.classList.contains("btn-primary"))).toEqual([true, false]);
    await tap("Start Upper body"); await button("Finish lift"); expect(screen.getByRole("heading", { name: "Upper body" })).toBeTruthy();
  });
  it("offers nothing offline, and counts a night typed in by hand once it is saved", async () => {
    food(); program(2); body.dynamic = daily(); body.nights = { nights: [] }; await openTrain(); const c = await card(); await button("Fuel today as a training day"); expect(c.textContent).not.toContain("in reserve");
    body.nights = { nights: [{ date: "2027-03-09", minutes: null, manual: { minutes: 320 } }] };
    await act(async () => { window.dispatchEvent(new Event("body-changed")); }); await waitFor(() => expect(c.textContent).toContain("Leave two reps in reserve on every set."));
    await signal("offline"); await act(async () => { window.dispatchEvent(new Event("focus")); }); await waitFor(() => expect(offer()).toBeNull());
  });
  it("reads the same week of sleep as Sleep & recovery, so one stored copy serves both", async () => {
    food(); program(2); body.nights = { nights: [{ date: "2027-03-09", minutes: 450 }] }; await openTrain(); await card(); await settled();
    const { fetchSleepWeek } = await import("@/lib/health/workouts-client"); const { localDate } = await import("@/components/body/useLiquidBody");
    const offline = await fetchSleepWeek(h, localDate(), { fetchImpl: async () => { throw new TypeError("offline"); } });
    expect(offline.offline && offline.value?.[0]?.minutes).toBe(450);
  });
  it("names no meal the rules hold, and says where to look", async () => {
    food(); program(2); rules.ids = new Set(); await openTrain(); const c = await card();
    expect(c.textContent).toContain("Check your next meal on Today before you eat it."); expect(c.textContent).not.toMatch(/(before|Eat first|Next up is|Now eat:) ?Bean stew/); expect(c.querySelector("[data-rule-mark]")).not.toBeNull();
  });
  it("a day without a session names the next one and says nothing about food; the next one can be done today", async () => {
    food(); program(4); body.nights = { nights: [] }; await openTrain(); const rest = await day("Today, Rest"); await settled();
    expect(rest.textContent).toContain("Next: Lower A, Fri 12"); expect(screen.queryByRole("region", { name: "Your day" })).toBeNull();
    fireEvent.click(within(screen.getByRole("region", { name: "Your week" })).getByRole("button", { name: "Fri, 12, Lower A, planned" })); await day("Fri 12, Lower A"); expect((await button("Do it today")).className).toContain("btn-secondary");
    await tap("Do it today"); await button("Finish lift"); expect(screen.getByRole("heading", { name: "Lower A" })).toBeTruthy();
  });
  it("a run of the runs plan is today's training too, for the food and for a short night", async () => {
    food(); writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan(TODAY, "run", null))); body.nights = { nights: [{ date: "2027-03-09", minutes: 320 }] }; body.dynamic = daily();
    await openTrain(); await day("Today, Easy run"); const c = await card(); await button("Fuel today as a training day"); expect(c.textContent).toContain("There's time for Easy run before Bean stew at 6:30 pm.");
    expect(c.textContent).toContain("Keep the pace easy."); expect(c.textContent).not.toContain("nothing is planned");
  });
  it("without targets there is nothing about food", async () => { program(2); await openTrain(); await settled(); expect(screen.queryByRole("region", { name: "Your day" })).toBeNull(); });
});
describe("the finish", () => {
  it("shows what was done, then the food left; the next visit counts the session as done", async () => {
    food(); program(2, ["Squat"]); await finishedLift();
    const done = await screen.findByRole("region", { name: "Session finished" });
    expect(done.textContent).toMatch(/45min1set300 (kg|lb)lifted/); expect(done.textContent).toContain("Squat");
    await waitFor(() => expect(document.activeElement).toBe(within(done).getByRole("heading"))); expect(document.querySelector("[role=status]")).not.toBeNull();
    await screen.findByText(/900 kcal left · /);
    await reopen(); food(); await act(async () => { window.dispatchEvent(new Event("focus")); });
    const c = await card(); await waitFor(() => expect(c.textContent).toContain("Next up is Bean stew")); expect(document.activeElement).toBe(document.body);
    expect((await day("Today, Lower A")).textContent).toContain("Done"); expect((await button("See what you did")).className).toContain("btn-secondary");
  });
  it("compares a lift with the one before it, online as well", async () => {
    food(); await finishedLift(45, true); await tap("Close"); clock(60); await tap("Start lift"); await chooseExercise("Squat");
    await addSet("70"); await finishLift(90); await screen.findByRole("heading", { name: "Stronger on Squat" });
  });
  it("a breakfast hours late is named as not logged, never as what to eat now", async () => {
    food(); program(2, ["Squat"]); await finishedLift(); await reopen();
    const store = loadStore(); store.days[TODAY]!.itemOverrides = { ...store.days[TODAY]!.itemOverrides, "meal-1": saved(500, "Bean stew") }; store.days[TODAY]!.eaten = { "meal-2": `${TODAY}T17:00:00.000Z`, "meal-3": `${TODAY}T17:30:00.000Z` }; saveStore(store);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    const c = await card(); await waitFor(() => expect(c.textContent).toMatch(/Bean stew was planned for .* and isn't logged\./));
    expect(within(c).queryByRole("link", { name: "Open Today" })).toBeNull();
  });
  it("a run logged by hand gets the finish too, and today's open lift is what comes next", async () => {
    food(); program(2); await openTrain(); await tap("Log run"); type("Minutes", "30"); await tap("Save run");
    const done = await screen.findByRole("region", { name: "Session finished" });
    expect(done.textContent).toContain("30min"); expect(done.textContent).toContain("Next: Lower A, today."); await screen.findByText(/900 kcal left · /);
  });
  it("after a workout that was done early, the one after it comes next", async () => {
    food(); program(3); await openTrain(); fireEvent.click(await within(screen.getByRole("region", { name: "Your week" })).findByRole("button", { name: "Thu, 11, Lower A, planned" }));
    await tap("Do it today"); await button("Complete set 1"); await addSet(); await finishLift(45);
    expect((await screen.findByRole("region", { name: "Session finished" })).textContent).toContain("Next: Lower A, Thu 18.");
    // On its own day, with food for a training day, nothing says that nothing is planned.
    const store = loadStore(); store.days["2027-03-11"] = { ...store.days["2027-03-11"], eaten: {}, dayTypeOverride: "training-10" } as Store["days"][string]; saveStore(store);
    await tap("Done"); await wait(24 * 60); expect((await day("Today, Lower A")).textContent).toContain("Done on Wed 10"); await settled(); expect(document.body.textContent).not.toContain("nothing is planned");
  });
  it("names the adjustment only beside the target it is about, and reads a night saved meanwhile", async () => {
    const active = { status: "active", dynamic: macrosOf(2180), delta: macrosOf(180), exercise: { addedKcal: 180 }, summary: "Your lift added 180." };
    food(); program(2); body.nights = { nights: [] }; body.dynamic = daily({ ...active, baseline: macrosOf(2000) }); await finishedLift();
    await screen.findByText("Your lift added 180. With today's adjustment: 1,080 kcal left.");
    body.dynamic = daily({ ...active, baseline: macrosOf(1700) }); body.nights = { nights: [{ date: "2027-03-09", minutes: 320 }] };
    await act(async () => { window.dispatchEvent(new Event("body-changed")); });
    await screen.findByText(/You slept 5 h 20 min last night/); expect(screen.queryByText(/Your lift added/)).toBeNull();
  });
  it("opened from history the page stays where it was", async () => {
    food(); program(2); await finishedLift(); await reopen(); food(); await tapSession(/Lift.*Mar 10/);
    const done = await screen.findByRole("region", { name: "Session finished" }); expect(document.activeElement).not.toBe(within(done).getByRole("heading"));
  });
  it("at midnight the finish card gives way to the new day", async () => {
    food(); program(3); await finishedLift(); await screen.findByRole("region", { name: "Session finished" });
    clock(12 * 60); await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Session finished" })).toBeNull());
  });
  it("no session is called next once the program is over", async () => {
    food(); program(2); clock(27 * 24 * 60); await openTrain(); await screen.findByRole("heading", { name: "Strong is finished. What next?" });
    expect(screen.queryByRole("region", { name: "Your program" })).toBeNull(); expect(screen.queryByText(/^Next/)).toBeNull();
  });
  it("its last day still has its session, and the day after the card says that it is finished and offers the next one", async () => {
    food(); program(6, ["Squat"], "strength-foundation"); clock(25 * 24 * 60); await openTrain();
    await day("Today, Lower A"); await button("Start Lower A"); await screen.findByRole("heading", { name: "Strong" });
    clock(26 * 24 * 60); await act(async () => { window.dispatchEvent(new Event("focus")); });
    await screen.findByRole("heading", { name: "Strong is finished. What next?" }); expect((await button("Go again")).className).toContain("btn-primary");
    await tap("Hypertrophy Split"); await button("Start this program");
  });
});
