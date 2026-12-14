// @vitest-environment jsdom
/**
 * The endurance plan on the Train screen (the local demo only): the real screen, store, client, plan
 * module and device storage. Expected days come from the module, so its week can change.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EndurancePlan from "@/components/training/EndurancePlan";
import { createTrainingStore } from "@/components/training/store";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import {
  makeEndurancePlan, moveLongRun, readEndurancePlan, saveEndurancePlan, toggleEasier, type EndurancePlan as Plan,
} from "@/lib/training/endurance-plan";
import { dayText } from "@/lib/training/figures";
import * as client from "@/lib/training/sessions-client";
import { DAY } from "@/tests/fixtures/jados-health/training";
import { h, held } from "@/tests/fixtures/jados-health/training-devices";
import { button, gone, openTrain, reopen, sees, setUpScreen, signal, tap, type } from "@/tests/fixtures/jados-health/training-screen";

vi.mock("@/lib/training/endurance-plan", { spy: true });
vi.mock("@/lib/training/sessions-client", { spy: true });

const OTHER = "22222222-2222-4222-8222-222222222222";
/** Monday, after the day the tests run on (Wednesday 10 March 2027). */
const MONDAY = "2027-03-15";
const RUNS = makeEndurancePlan(MONDAY, "run", 330);
const RIDES = makeEndurancePlan(DAY, "ride", null);
const [, steady, long] = RUNS.sessions;
/** A free day, the day after the long run. */
const FREE = "2027-03-21";
const day = (date: string) => dayText(`${date}T12:00:00Z`, "UTC");

setUpScreen();
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.mocked(saveEndurancePlan).mockClear();
  vi.mocked(client.startTrainingSession).mockClear();
  return () => { vi.unstubAllEnvs(); };
});

const shown = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const panel = async () => document.getElementById((await button("Endurance plan")).getAttribute("aria-controls")!)!;
/** What the device holds for this screen's account and any other. */
const stored = () => JSON.stringify(Object.entries({ ...localStorage }).sort());
/** The week on the screen: each day with the name of its session. */
const week = async () => [...(await panel()).querySelectorAll("li")].map((row) =>
  [...row.querySelectorAll("span")].slice(0, 2).map((line) => line.textContent));
const inWeek = (plan: Plan, n: number, names: string[]) =>
  plan.sessions.slice(n * 3, n * 3 + 3).map(({ date }, i) => [day(date), names[i]]);
const effort = async (date: string, name: string) =>
  fireEvent.click(within(await screen.findByRole("group", { name: `Effort for ${day(date)}` })).getByRole("button", { name }));

async function openPlan() {
  await openTrain();
  await tap("Endurance plan");
}
/** A plan is on the device already, and the screen is opened on it. */
async function openSaved(...plans: Plan[]) {
  for (const plan of plans) saveEndurancePlan(h, plan);
  vi.mocked(saveEndurancePlan).mockClear();
  await openPlan();
}
async function pickStart(name: string) {
  await tap(/^Start date/);
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.click(sheet.getByRole("button", { name }));
  fireEvent.click(sheet.getByRole("button", { name: "Done" }));
}
const full = () => vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });

describe("make a plan", () => {
  it("previews four weeks of runs from the chosen day and pace, moves and eases them, and keeps them after a reload", async () => {
    await openPlan();
    const before = stored();
    await pickStart("Monday 15 March 2027");
    type("Pace minutes", "5");
    type("Pace seconds", "30");
    await tap("Preview plan");
    expect(await week()).toEqual(inWeek(RUNS, 0, ["Easy run", "Steady run", "Long run"]));
    await sees("Your reference pace, 5:30 per km");
    await sees("Reference pace 5:30 per km, entered by you. A single activity never changes it.");
    await tap("Week 4");
    expect(await week()).toEqual(inWeek(RUNS, 3, ["Easy run", "Steady run", "Long run"]));
    await tap("Week 1");

    await tap("Move long run");
    await tap(day(FREE));
    await effort(steady.date, "Easier");
    await effort(steady.date, "Easier"); // a second tap leaves it easier
    await gone("Your reference pace, 5:30 per km");
    const edited = toggleEasier(moveLongRun(RUNS, long.id, FREE)!, steady.id);
    expect(await week()).toEqual(inWeek(edited, 0, ["Easy run", "Easier steady run", "Long run"]));
    expect([stored(), vi.mocked(saveEndurancePlan).mock.calls, shown(/^Start run/)]).toEqual([before, [], false]);

    await tap("Save to this device");
    await sees("Saved to this device.");
    expect(saveEndurancePlan).toHaveBeenCalledTimes(1);
    expect(readEndurancePlan(h, "run")).toEqual(edited);
    await reopen();
    await signal("offline");
    await tap("Endurance plan");
    expect(await week()).toEqual(inWeek(edited, 0, ["Easy run", "Easier steady run", "Long run"]));
    expect(shown("Preview plan")).toBe(false);
  });

  it("starts today with no pace when nothing is entered, and can be declined", async () => {
    await openPlan();
    const before = stored();
    await tap("Preview plan");
    expect(await week()).toEqual(inWeek(makeEndurancePlan(DAY, "run", null), 0, ["Easy run", "Steady run", "Long run"]));
    await sees("Steady effort you can hold");
    await sees("No reference pace entered. Steady runs go by effort.");
    await tap("Decline plan");
    await sees("Nothing was saved.");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Plan 4 weeks of running" }));
    expect([stored(), vi.mocked(saveEndurancePlan).mock.calls]).toEqual([before, []]);
  });

  it.each([["5", "60", /whole numbers/], ["5:30", "", /whole numbers/], ["", "30", /Enter the minutes/], ["0", "0", /above 0:00/]])(
    "refuses a pace of %s and %s, and goes on once it is corrected", async (minutes, seconds, message) => {
      await openPlan();
      type("Pace minutes", minutes);
      type("Pace seconds", seconds);
      await tap("Preview plan");
      await sees(message);
      expect(screen.getByLabelText("Pace minutes").getAttribute("aria-invalid")).toBe("true");
      expect(shown("Save to this device")).toBe(false);
      type("Pace minutes", "59");
      await gone(message);
      type("Pace seconds", "59");
      await tap("Preview plan");
      await sees("Your reference pace, 59:59 per km");
    });
});

describe("change a plan", () => {
  it("offers only the days of the session's own week, and says what is on a day that is taken", async () => {
    await openSaved(RUNS);
    await tap("Change plan");
    await tap("Week 2");
    await tap("Move long run");
    const [, taken, second] = RUNS.sessions.slice(3);
    const days = within(await screen.findByRole("group", { name: "Day of the long run" })).getAllByRole("button");
    expect(days).toHaveLength(7);
    expect(days[0].getAttribute("aria-label")).toBe(`${day("2027-03-22")}, has your easy run`);
    expect(days[6].getAttribute("aria-label")).toBe(day("2027-03-28"));
    await tap(`${day(taken.date)}, has your steady run`);
    await sees(`${day(taken.date)} already has your steady run. Choose another day.`);
    expect(await week()).toEqual(inWeek(RUNS, 1, ["Easy run", "Steady run", "Long run"]));
    vi.mocked(moveLongRun).mockReturnValueOnce(null);
    await tap(day("2027-03-28"));
    await sees(`Your long run can't move to ${day("2027-03-28")}. Choose another day in its week.`);
    await tap(day("2027-03-28"));
    await gone(/can't move/);
    expect(await week()).toEqual(inWeek(moveLongRun(RUNS, second.id, "2027-03-28")!, 1, ["Easy run", "Steady run", "Long run"]));
  });

  it("declined, the saved plan is as it was, and nothing was written", async () => {
    await openSaved(RUNS);
    const before = stored();
    await tap("Change plan");
    await effort(long.date, "Easier");
    expect(await week()).toEqual(inWeek(RUNS, 0, ["Easy run", "Steady run", "Easier long run"]));
    await effort(steady.date, "Easier");
    await effort(steady.date, "As planned");
    await tap("Decline changes");
    await sees("Your saved plan is unchanged.");
    expect(await week()).toEqual(inWeek(RUNS, 0, ["Easy run", "Steady run", "Long run"]));
    await tap("New plan");
    expect((screen.getByLabelText("Pace seconds") as HTMLInputElement).value).toBe("30");
    await tap("Keep saved plan");
    expect([stored(), vi.mocked(saveEndurancePlan).mock.calls]).toEqual([before, []]);
  });

  it("a save the device refuses keeps the draft and the saved plan, and can be tried again", async () => {
    await openSaved(RUNS);
    await tap("Change plan");
    await effort(long.date, "Easier");
    const storage = full();
    await tap("Save to this device");
    await sees("This plan couldn't be saved on this device");
    storage.mockRestore();
    expect([readEndurancePlan(h, "run"), shown(/^Start run/)]).toEqual([RUNS, false]);
    expect(await week()).toEqual(inWeek(RUNS, 0, ["Easy run", "Steady run", "Easier long run"]));
    await tap("Save to this device");
    await sees("Saved to this device.");
    await gone("This plan couldn't be saved on this device");
    expect(readEndurancePlan(h, "run")).toEqual(toggleEasier(RUNS, long.id));
  });

  it("opens on the week of today", async () => {
    const begun = makeEndurancePlan("2027-03-01", "run", null);
    await openSaved(begun);
    expect(await week()).toEqual(inWeek(begun, 1, ["Easy run", "Steady run", "Long run"]));
  });
});

describe("rides", () => {
  it("have a plan of their own with no pace, start as rides, and leave the run plan as it was", async () => {
    await openSaved(RUNS);
    await tap("Cycling");
    expect(screen.queryByLabelText("Pace minutes")).toBeNull();
    await tap("Preview plan");
    expect(await week()).toEqual(inWeek(RIDES, 0, ["Easy ride", "Steady ride", "Long ride"]));
    await tap("Save to this device");
    await sees("Saved to this device.");
    await within(await panel()).findByText(/use Start ride in Craft Routes instead\. Choose one/);
    expect([shown(/^Start run/), shown(`Start ride: easy ride, ${day(RIDES.sessions[0].date)}`)]).toEqual([false, true]);
    expect([readEndurancePlan(h, "run"), readEndurancePlan(h, "ride")]).toEqual([RUNS, RIDES]);
    expect([await held(), vi.mocked(client.startTrainingSession).mock.calls]).toEqual([[], []]);
  });

  it("a look at the other sport keeps what isn't saved, and says so", async () => {
    await openSaved(RUNS, RIDES);
    await tap("Change plan");
    await tap("Cycling");
    expect(screen.queryByText(/isn't saved yet/)).toBeNull(); // nothing was changed so far
    await tap("Running");
    await effort(long.date, "Easier");
    await tap("Cycling");
    await sees("Your running plan isn't saved yet. Switch back to save or decline it.");
    expect(await week()).toEqual(inWeek(RIDES, 0, ["Easy ride", "Steady ride", "Long ride"]));
    await tap("Running");
    expect(await week()).toEqual(inWeek(RUNS, 0, ["Easy run", "Steady run", "Easier long run"]));
    expect(saveEndurancePlan).not.toHaveBeenCalled();
  });
});

describe("start a run", () => {
  it("starts the run that was tapped, once, with its name, and leaves the plan alone", async () => {
    const plan = toggleEasier(RUNS, long.id);
    await openSaved(plan);
    const start = await button(`Start run: easier long run, ${day(long.date)}`);
    fireEvent.click(start);
    fireEvent.click(start);
    await screen.findByLabelText(/^Distance/);
    const entries = await held();
    expect(entries).toHaveLength(1);
    expect(entries[0].session).toMatchObject({ kind: "run", status: "active", tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      sets: [], details: { title: "Easier long run", distanceM: null } });
    expect(client.startTrainingSession).toHaveBeenCalledTimes(1);
    expect(saveEndurancePlan).not.toHaveBeenCalled();
    expect(readEndurancePlan(h, "run")).toEqual(plan);
    await sees("Saved to your account.");
  });

  it("says when the run could not be started, and can be tapped again", async () => {
    await openSaved(RUNS);
    vi.mocked(client.startTrainingSession).mockRejectedValueOnce(new Error("no storage"));
    const name = `Start run: steady run, ${day(steady.date)}`;
    await tap(name);
    await sees("That didn't work. Nothing was changed. Try again.");
    expect(await held()).toEqual([]);
    await tap(name);
    await screen.findByLabelText(/^Distance/);
    await sees("Saved to your account.");
  });
});

describe("another account", () => {
  it("sees nothing of the plan or the draft, and neither account is written to", async () => {
    await openSaved(RUNS);
    const before = stored();
    await tap("Change plan");
    await effort(long.date, "Easier");
    const save = await button("Save to this device");
    await act(async () => { unbindAccount(); bindAccount(OTHER); });
    fireEvent.click(save);
    expect(shown("Save to this device")).toBe(false);
    expect([stored(), vi.mocked(saveEndurancePlan).mock.calls]).toEqual([before, []]);
    await reopen("tablet", OTHER);
    await tap("Endurance plan");
    await button("Preview plan");
    expect(shown(/^Start run/)).toBe(false);
    await reopen();
    await tap("Endurance plan");
    expect(await week()).toEqual(inWeek(RUNS, 0, ["Easy run", "Steady run", "Long run"]));
  });

  it("goes by itself when its account has gone, also inside a screen that stays", async () => {
    saveEndurancePlan(h, RUNS);
    render(<EndurancePlan store={createTrainingStore(h, client)} tz="UTC" />);
    await tap("Endurance plan");
    await act(async () => { unbindAccount(); });
    expect(document.body.textContent).toBe("");
  });
});
