// @vitest-environment jsdom
/**
 * The endurance plan UI: real component, store, client, plan module and device storage.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EndurancePlan from "@/components/training/EndurancePlan";
import { createTrainingStore } from "@/components/training/store";
import { unbindAccount } from "@/lib/device/account";
import {
  makeEndurancePlan as mk, moveLongRun, readEndurancePlan as rd,
  saveEndurancePlan as sv, toggleEasier as ez, type EndurancePlan as Plan,
} from "@/lib/training/endurance-plan";
import { dayText } from "@/lib/training/figures";
import { moveWorkouts } from "@/lib/training/move-client";
import * as client from "@/lib/training/sessions-client";
import { DAY } from "@/tests/fixtures/jados-health/training";
import { h, held } from "@/tests/fixtures/jados-health/training-devices";
import { button, gone, sees, setUpScreen, tap, type, wait } from "@/tests/fixtures/jados-health/training-screen";
import { planScreen } from "./_training_ui_harness";
vi.mock("@/lib/training/endurance-plan", { spy: true });
vi.mock("@/lib/training/sessions-client", { spy: true });
const [FREE, RUNS, RIDES] = ["2027-03-21", mk("2027-03-15", "run", 330), mk(DAY, "ride", null)];
const [, steady, long] = RUNS.sessions;
const day = (date: string) => dayText(`${date}T12:00:00Z`, "UTC");
const ui = planScreen("Endurance plan");
setUpScreen();
beforeEach(() => { vi.mocked(sv).mockClear(); vi.mocked(client.startTrainingSession).mockClear(); });
const week = async () => [...(await ui.panel()).querySelectorAll("li")].map((r) =>
  [...r.querySelectorAll("span")].slice(0, 2).map((l) => l.textContent));
const inWeek = (p: Plan, n: number, names: string[]) => p.sessions.slice(n * 3, n * 3 + 3).map(({ date }, i) => [day(date), names[i]]);
const expectWeek = async (p: Plan, n: number, names: string[]) => expect(await week()).toEqual(inWeek(p, n, names));
const effort = async (date: string, name: string) =>
  fireEvent.click(within(await screen.findByRole("group", { name: `Effort for ${day(date)}` })).getByRole("button", { name }));
async function openSaved(...plans: Plan[]) { for (const p of plans) sv(h, p); vi.mocked(sv).mockClear(); await ui.open(); }
async function pickStart(name: string) {
  await tap(/^Start date/);
  const sheet = within(await screen.findByRole("dialog"));
  fireEvent.click(sheet.getByRole("button", { name })); fireEvent.click(sheet.getByRole("button", { name: "Done" }));
}
const [E3, EL3, ES3] = [["Easy run", "Steady run", "Long run"], ["Easy run", "Steady run", "Easier long run"],
  ["Easy run", "Easier steady run", "Long run"]];
const R3 = ["Easy ride", "Steady ride", "Long ride"];
describe("endurance plan UI", () => {
  it("previews 4 weeks of runs, moves/eases them, persists offline, and leaves drafts unsaved until Save", async () => {
    await ui.open(); const before = ui.stored();
    await pickStart("Monday 15 March 2027"); type("Pace minutes", "5"); type("Pace seconds", "30");
    await tap("Preview plan"); await expectWeek(RUNS, 0, E3);
    await ui.seesAll("Your reference pace, 5:30 per km",
      "Reference pace 5:30 per km, entered by you. A single activity never changes it.");
    await tap("Week 4"); await expectWeek(RUNS, 3, E3);
    await ui.taps("Week 1", "Move long run", day(FREE));
    await effort(steady.date, "Easier"); await effort(steady.date, "Easier");
    await gone("Your reference pace, 5:30 per km");
    const edited = ez(moveLongRun(RUNS, long.id, FREE)!, steady.id);
    await expectWeek(edited, 0, ES3);
    expect([ui.stored(), vi.mocked(sv).mock.calls, ui.shown(/^Start run/)]).toEqual([before, [], false]);
    await ui.saveAndSee(); expect([vi.mocked(sv).mock.calls.length, rd(h, "run")]).toEqual([1, edited]);
    await ui.reopenOffline(); await expectWeek(edited, 0, ES3); expect(ui.shown("Preview plan")).toBe(false);
  });
  it("stops the saved plan after a question, leaves the other sport, and Undo has it back", async () => {
    await openSaved(RUNS, RIDES); await tap("Stop your running plan"); await tap("Keep it"); expect(rd(h, "run")).toEqual(RUNS);
    await tap("Stop your running plan"); await tap("Stop plan"); await sees("Your running plan is stopped"); await button("Preview plan"); expect([rd(h, "run"), rd(h, "ride")]).toEqual([null, RIDES]);
    await tap("Undo"); await expectWeek(RUNS, 0, E3); expect(rd(h, "run")).toEqual(RUNS); await gone("Your running plan is stopped");
  });
  it("shows a run where the coach moved it, and keeps it there on the next save", async () => {
    await openSaved(RUNS); act(() => { moveWorkouts(h, { moves: [{ from: long.date, to: FREE, workout: "Long run" }] }, RUNS.start); });
    const moved = moveLongRun(RUNS, long.id, FREE)!; await expectWeek(moved, 0, E3); await ui.taps("Change plan"); await ui.saveAndSee(); expect(rd(h, "run")).toEqual(moved);
  });
  it("starts today with no pace when blank, and can be declined without writes", async () => {
    await ui.open(); const before = ui.stored(); await tap("Preview plan");
    await expectWeek(mk(DAY, "run", null), 0, E3);
    await ui.seesAll("Steady effort you can hold", "No reference pace entered. Steady runs go by effort.");
    await tap("Decline plan"); await sees("Nothing was saved.");
    expect([document.activeElement, ui.stored(), vi.mocked(sv).mock.calls])
      .toEqual([screen.getByRole("heading", { name: "Plan 4 weeks of running" }), before, []]);
  });
  it.each([["5", "60", /whole numbers/], ["5:30", "", /whole numbers/], ["", "30", /Enter the minutes/], ["0", "0", /above 0:00/]])(
    "refuses a pace of %s and %s until corrected", async (m, s, msg) => {
      await ui.open(); type("Pace minutes", m); type("Pace seconds", s);
      await tap("Preview plan"); await sees(msg);
      expect([screen.getByLabelText("Pace minutes").getAttribute("aria-invalid"), ui.shown("Save to this device")])
        .toEqual(["true", false]);
      type("Pace minutes", "59"); await gone(msg); type("Pace seconds", "59");
      await tap("Preview plan"); await sees("Your reference pace, 59:59 per km");
    });
  it("limits moves to the session's week and guards taken days", async () => {
    await openSaved(RUNS); await ui.taps("Change plan", "Week 2", "Move long run");
    const [, taken, second] = RUNS.sessions.slice(3);
    const days = within(await screen.findByRole("group", { name: "Day of the long run" })).getAllByRole("button");
    expect([days.length, days[0].getAttribute("aria-label"), days[6].getAttribute("aria-label")])
      .toEqual([7, `${day("2027-03-22")}, has your easy run`, day("2027-03-28")]);
    await tap(`${day(taken.date)}, has your steady run`);
    await sees(`${day(taken.date)} already has your steady run. Choose another day.`);
    await expectWeek(RUNS, 1, E3);
    vi.mocked(moveLongRun).mockReturnValueOnce(null); await tap(day("2027-03-28"));
    await sees(`Your long run can't move to ${day("2027-03-28")}. Choose another day in its week.`);
    await tap(day("2027-03-28")); await gone(/can't move/);
    await expectWeek(moveLongRun(RUNS, second.id, "2027-03-28")!, 1, E3);
  });
  it("declined changes leave saved plan untouched, and a refused save keeps draft for retry", async () => {
    await openSaved(RUNS); const before = ui.stored();
    await tap("Change plan"); await effort(long.date, "Easier"); await expectWeek(RUNS, 0, EL3);
    await effort(steady.date, "Easier"); await effort(steady.date, "As planned");
    await tap("Decline changes"); await sees("Your saved plan is unchanged."); await expectWeek(RUNS, 0, E3);
    await tap("New plan"); expect((screen.getByLabelText("Pace seconds") as HTMLInputElement).value).toBe("30");
    await tap("Keep saved plan"); expect([ui.stored(), vi.mocked(sv).mock.calls]).toEqual([before, []]);
    await tap("Change plan"); await effort(long.date, "Easier");
    await ui.quotaRetry("This plan couldn't be saved on this device", async () => {
      expect([rd(h, "run"), ui.shown(/^Start run/)]).toEqual([RUNS, false]); await expectWeek(RUNS, 0, EL3);
    });
    expect(rd(h, "run")).toEqual(ez(RUNS, long.id));
  });
  it("opens on the week of today", async () => {
    const begun = mk("2027-03-01", "run", null); await openSaved(begun); await expectWeek(begun, 1, E3);
  });
  it("moves on with the day while it stays open: the start, and the week it shows", async () => {
    const begun = mk("2027-03-01", "run", null); await openSaved(begun); await expectWeek(begun, 1, E3);
    await wait(7 * 24 * 60); await expectWeek(begun, 2, E3);
    await tap("Cycling"); await wait(8 * 24 * 60); await tap("Preview plan"); await expectWeek(mk("2027-03-18", "ride", null), 0, R3);
  });
  it("creates cycling plan with no pace and leaves run plan intact", async () => {
    await openSaved(RUNS); await tap("Cycling"); expect(screen.queryByLabelText("Pace minutes")).toBeNull();
    await tap("Preview plan"); await expectWeek(RIDES, 0, R3); await ui.saveAndSee();
    await within(await ui.panel()).findByText(/use Routes on iPhone instead\. Choose one/);
    expect([ui.shown(/^Start run/), ui.shown(`Start ride: easy ride, ${day(RIDES.sessions[0].date)}`),
      rd(h, "run"), rd(h, "ride"), await held(), vi.mocked(client.startTrainingSession).mock.calls])
      .toEqual([false, true, RUNS, RIDES, [], []]);
  });
  it("switching to the other sport keeps unsaved edits and warns", async () => {
    await openSaved(RUNS, RIDES); await ui.taps("Change plan", "Cycling");
    expect(screen.queryByText(/isn't saved yet/)).toBeNull();
    await tap("Running"); await effort(long.date, "Easier"); await tap("Cycling");
    await sees("Your running plan isn't saved yet. Switch back to save or decline it.");
    await expectWeek(RIDES, 0, R3); await tap("Running"); await expectWeek(RUNS, 0, EL3);
    expect(sv).not.toHaveBeenCalled();
  });
  it("starts a tapped run once and leaves the plan alone", async () => {
    const plan = ez(RUNS, long.id); await openSaved(plan);
    const start = await button(`Start run: easier long run, ${day(long.date)}`);
    fireEvent.click(start); fireEvent.click(start); await screen.findByLabelText(/^Distance/);
    const entries = await held();
    expect([entries.length, entries[0].session, vi.mocked(client.startTrainingSession).mock.calls.length,
      vi.mocked(sv).mock.calls, rd(h, "run")]).toEqual([1, expect.objectContaining({
      kind: "run", status: "active", tz: Intl.DateTimeFormat().resolvedOptions().timeZone, sets: [],
      details: expect.objectContaining({ title: "Easier long run", distanceM: null }),
    }), 1, [], plan]);
    await sees("Saved to your account.");
  });
  it("says when the run could not be started, and can be tapped again", async () => {
    await openSaved(RUNS);
    await ui.startRetry(client.startTrainingSession, `Start run: steady run, ${day(steady.date)}`,
      () => screen.findByLabelText(/^Distance/));
  });
  it("hides plan and draft from another account", async () => {
    await openSaved(RUNS);
    await ui.checkAccountIsolation(sv, async () => { await tap("Change plan"); await effort(long.date, "Easier"); },
      async () => { expect(ui.shown(/^Start run/)).toBe(false); }, () => expectWeek(RUNS, 0, E3));
  });
  it("goes by itself when its account has gone, also inside a screen that stays", async () => {
    sv(h, RUNS); render(<EndurancePlan store={createTrainingStore(h, client)} tz="UTC" />);
    await tap("Endurance plan"); await act(async () => { unbindAccount(); }); expect(document.body.textContent).toBe("");
  });
});
