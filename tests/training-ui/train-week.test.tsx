// @vitest-environment jsdom
/** The week on Train: go to any day, see what comes and how an exercise grows, and start a program with one tap. Synthetic data only. */
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { loadStore, saveStore } from "@/lib/store";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY, programDayOn, readActiveProgram } from "@/lib/training/active-program";
import { rememberTrainingPrefs } from "@/lib/training/device-prefs";
import { makeEndurancePlan, readEndurancePlan } from "@/lib/training/endurance-plan";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import type { TrainingView } from "@/components/training/store";
import { useCalendar } from "@/components/training/useCalendar";
import { trackSummary, type Track } from "@/lib/training/track";
import { liftPath } from "@/lib/training/week-calendar";
import { button, chooseExercise, confirm, db, FAILED, finishedLift, h, net, noBtn, openRow, openTrain, sees, setUp, tap, type, USER_ID, wait, waitWorkouts } from "./_harness";

setUp({ ny: true }); // Wednesday, 10 March 2027.
const EXERCISES = ["Goblet squat", "Dumbbell floor press"];
const program = (weekday = 2, start = "2027-03-08") => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "strength-foundation", name: "Strong", weeks: 4, equipment: "dumbbells",
  schedule: { start, count: 2, weekdays: [weekday] },
  days: [{ name: "Lower A", kind: "lift", focus: "Legs", routineId: null, exercises: EXERCISES, guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 60 }, minutes: 35, weekday }] }));
const runsPlan = (start: string) => writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan(start, "run", null)));
const runProgram = (start = "2027-03-08") => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "hybrid-run-lift", name: "Hybrid", weeks: 4, equipment: "dumbbells", schedule: { start, count: 2, weekdays: [2] },
  days: [{ name: "Easy Run", kind: "run", focus: "Aerobic run", routineId: null, exercises: ["Downward dog pedal"], guide: { mode: "interval", rounds: 1, workSeconds: 1800, restSeconds: 0 }, minutes: 30, weekday: 2 }] }));
const finishRun = async (name: string) => { await button("Finish run"); expect(screen.getByRole("heading", { name })).toBeTruthy(); await wait(30); await tap("Finish run"); await confirm("Finish"); await tap("Done"); };
beforeEach(() => {
  let saved: { id: string; rev: number; name: string; exercises: string[] }[] = []; const real = globalThis.fetch;
  vi.stubGlobal("fetch", (async (to: RequestInfo | URL, init?: RequestInit) => {
    if (String(to) !== "/api/training/routines") return real(to, init);
    if (!init?.method || init.method === "GET") return Response.json({ routines: saved });
    const b = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] }, routine = { id: b.id, rev: b.baseRev + 1, name: b.name, exercises: b.exercises };
    saved = [...saved.filter((r) => r.id !== b.id), routine]; return Response.json({ routine });
  }) as typeof fetch);
  return () => vi.unstubAllGlobals();
});
const week = () => screen.getByRole("region", { name: "Your week" }), all = () => screen.getByRole("region", { name: "Your program" });
const pick = (where: HTMLElement, name: string) => fireEvent.click(within(where).getByRole("button", { name }));
const day = (name: string) => screen.findByRole("article", { name });

describe("the week", () => {
  it("goes to the weeks before and after, and back to today", async () => {
    program(); await openTrain(); await day("Today, Lower A"); expect(within(week()).getByRole("heading", { level: 2 }).textContent).toBe("This week");
    expect(within(week()).queryByRole("button", { name: "Today" })).toBeNull();
    pick(week(), "Week after"); await day("Wed 17, Lower A"); expect(within(week()).getByRole("heading", { level: 2 }).textContent).toBe("Next week");
    expect(within(await day("Wed 17, Lower A")).queryByRole("button")).toBeNull(); // A week early it would not count for that day.
    pick(week(), "Today"); await day("Today, Lower A"); expect(document.activeElement).toBe(within(week()).getByRole("heading", { level: 2 })); expect((await button("Start Lower A")).className).toContain("btn-primary");
  });
  it("shows only one day to the keyboard and to a screen reader", async () => {
    program(); await openTrain(); await day("Today, Lower A");
    expect(screen.getAllByRole("article")).toHaveLength(1); expect([...document.querySelectorAll(".week-card[inert]")]).toHaveLength(6);
  });
  it("a day of the program that went by can still be done today", async () => {
    program(0); await openTrain(); await day("Today, Rest");
    fireEvent.click(await within(week()).findByRole("button", { name: "Mon, 8, Lower A, missed" })); const card = await day("Mon 8, Lower A");
    expect(card.textContent).toContain("Missed"); await tap("Do it today"); await button("Finish lift"); expect(screen.getByRole("heading", { name: "Lower A" })).toBeTruthy();
  });
  it("calls nothing missed on the last day of a full list, which may end in the middle of it", () => {
    program(2, "2027-02-08"); const rows = Array.from({ length: 20 }, (_, n) => ({ id: `r${n}`, kind: "run" as const, title: null, tz: "America/New_York", rev: 1, startedAt: `2027-02-${28 - n}T15:00:00Z`, endedAt: `2027-02-${28 - n}T15:30:00Z` }));
    const held = (recent: TrainingView["recent"], logFrom: string | null = "2027-01-28") => renderHook(() => useCalendar(h, { ...none, recent, workouts: [], logFrom }, "2027-03-10")).result.current, none: TrainingView = { sessions: [], unavailable: false, reached: true, unreadable: null, recent: [], ended: [], endedMeta: {} };
    const states = (recent: TrainingView["recent"]) => liftPath(held(recent), "Lower A", "Goblet squat").map((w) => w.state);
    rows[19] = { ...rows[19], startedAt: "2027-02-10T15:00:00Z", endedAt: "2027-02-10T15:30:00Z" };
    expect(states(rows)).toEqual(["unknown", "missed", "missed", "missed"]); expect(states(rows.slice(1))).toEqual(["missed", "missed", "missed", "missed"]);
    // The workout log is as good a witness: nothing is missed before it begins, or while it cannot be read.
    expect(held(rows, "2027-02-20").knownFrom).toBe("2027-02-20"); expect(held([], null).knownFrom).toBeNull();
  });
  it("a day that was chosen before it came goes with midnight", async () => {
    program(3); await openTrain(); fireEvent.click(await within(week()).findByRole("button", { name: "Thu, 11, Lower A, planned" })); await day("Thu 11, Lower A");
    await wait(24 * 60); await day("Today, Lower A"); await wait(48 * 60); await day("Today, Rest");
  });
  it("keeps the focus where the next workout is the last one", async () => {
    program(3, "2027-02-15"); await openTrain(); await day("Today, Rest"); pick(week(), "Week before"); fireEvent.click(await within(week()).findByRole("button", { name: "Thu, 4, Lower A, missed" }));
    const next = await within(week()).findByRole("button", { name: /^Next/ }); next.focus(); fireEvent.click(next);
    await day("Thu 11, Lower A"); expect(document.activeElement).toBe(within(week()).getByRole("heading", { level: 2 }));
  });
  it("a run is started under its name, so one made up later counts for its own day", async () => {
    writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan("2027-03-07", "run", null))); await openTrain();
    fireEvent.click(await within(week()).findByRole("button", { name: "Tue, 9, Steady run, missed" })); expect((await day("Tue 9, Steady run")).querySelector("svg, img, .art-mask")).toBeNull(); await tap("Do it today");
    await finishRun("Steady run"); await day("Today, Steady run");
    fireEvent.click(await within(week()).findByRole("button", { name: "Tue, 9, Steady run, done" })); expect((await day("Tue 9, Steady run")).textContent).toContain("Done on Wed 10");
  });
  it.each([["of a program", "Easy Run", () => runProgram()], ["of the runs plan", "Steady run", () => runsPlan("2027-02-15")]] as const)("a run day %s starts the timed run", async (_, name, plan) => {
    plan(); await openTrain(); const card = await day(`Today, ${name}`); expect(within(card).getAllByRole("button").map((b) => b.textContent)).toEqual(["Start run", "Log it"]);
    fireEvent.click(within(card).getByRole("button", { name: "Start run" })); await finishRun(name);
    await waitWorkouts(); expect(db.sessions(USER_ID)).toMatchObject([{ kind: "run", status: "finished", title: name }]); expect((await day(`Today, ${name}`)).textContent).toContain("Done");
  });
  it("a run of today that is over can be logged on its card", async () => {
    runProgram(); await openTrain(); await tap("Log it"); await button("Save run"); expect((await button("Today")).getAttribute("aria-pressed")).toBe("true"); type("Minutes", "30"); await tap("Save run"); await tap("Done");
    expect((await day("Today, Easy Run")).textContent).toContain("30 min"); expect(db.sessions(USER_ID)).toMatchObject([{ title: "Easy Run" }]);
  });
  it("a run that was missed weeks ago is logged for that day, ticks it off and stands there in the history", async () => {
    runProgram("2027-02-15"); await openTrain(); await day("Today, Easy Run"); for (let n = 0; n < 3; n++) pick(week(), "Week before");
    fireEvent.click(await within(week()).findByRole("button", { name: "Wed, 17, Easy Run, missed" })); expect(within(await day("Wed 17, Easy Run")).queryByRole("button", { name: "Do it today" })).toBeNull();
    await tap("Log this run"); await button("Date, 17 Feb 2027"); type("Minutes", "30"); type("Ended at", "18:30"); await button("Date, 17 Feb 2027"); await tap("Save run");
    const card = await day("Wed 17, Easy Run"); await waitFor(() => expect(card.textContent).toContain("Done")); expect(card.textContent).not.toContain("Done on"); await waitFor(() => expect(document.activeElement?.textContent).toBe("See what you did"));
    await waitWorkouts(); expect(db.workouts(USER_ID)).toMatchObject([{ start_time: "2027-02-17T23:00:00.000Z", end_time: "2027-02-17T23:30:00.000Z", title: "Easy Run" }]);
    expect(all().textContent).toContain("1 of 4 workouts done"); await within(all()).findByRole("button", { name: "Wed, 24, Easy Run, missed" }); await openRow("History"); await sees("Run, Wed, Feb 17, 6:00 PM");
  });
  it("with only a runs plan and nothing done, a run missed weeks ago can still be turned back to and logged", async () => {
    runsPlan("2027-02-15"); await openTrain(); await day("Today, Steady run"); for (let n = 0; n < 3; n++) pick(week(), "Week before");
    expect((within(week()).getByRole("button", { name: "Week before" }) as HTMLButtonElement).disabled).toBe(true); fireEvent.click(await within(week()).findByRole("button", { name: "Wed, 17, Steady run, missed" }));
    await tap("Log this run"); await button("Date, 17 Feb 2027"); type("Minutes", "30"); await tap("Save run"); expect((await day("Wed 17, Steady run")).textContent).toContain("30 min");
  });
  it("has nothing to log for a run that is still to come", async () => {
    runsPlan("2027-02-15"); await openTrain(); await day("Today, Steady run"); fireEvent.click(await within(week()).findByRole("button", { name: "Sat, 13, Long run, planned" }));
    expect(within(await day("Sat 13, Long run")).queryByRole("button")).toBeNull();
  });
  it("comes back to the day a session was opened from", async () => {
    program(0); await openTrain(); fireEvent.click(await within(week()).findByRole("button", { name: "Mon, 8, Lower A, missed" })); await tap("Do it today"); await button("Finish lift");
    await tap("Discard lift"); await tap("Discard"); await day("Mon 8, Lower A"); await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Do it today/));
  });
  it("says under the card why a start did nothing", async () => {
    program(); await openTrain(); await day("Today, Lower A"); const full = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await tap("Start Lower A"); expect(week().contains(await sees(FAILED))).toBe(true); full.mockRestore();
    await tap("Log run"); await tap("Cancel"); await day("Today, Lower A"); expect(screen.queryByText(FAILED)).toBeNull();
    await tap("Start Lower A"); await button("Finish lift"); expect(screen.queryByText(FAILED)).toBeNull();
  });
  it("opens an exercise over the weeks of the program, with what each one asks for", async () => {
    program(); await openTrain(); await day("Today, Lower A"); fireEvent.click(within(week()).getByRole("button", { name: /^Goblet squat/ }));
    const weeks = within(await screen.findByRole("list", { name: "Goblet squat, week by week" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(weeks).toHaveLength(4); expect(weeks[0]).toMatch(/^Today/); expect(weeks[0]).toContain("Plan 6–8"); expect(weeks[1]).toContain("Plan 8–10"); expect(weeks[2]).toMatch(/^Week 3/);
  });
});
describe("a workout changed by tapping", () => {
  // Full Body A on Monday (missed), B today and C on Friday, for four weeks.
  const doc = buildProgramFromTemplate("strength-foundation", { today: "2027-03-08", days: 3, weekdays: [0, 2, 4] }), B = doc.days[1], NEXT = "2027-03-17", FULL = () => { throw new DOMException("full", "QuotaExceededError"); };
  const on = (date: string) => programDayOn(readActiveProgram(h)!, date), exercises = (date: string) => on(date)?.exercises, names = (...dates: string[]) => dates.map((d) => on(d)?.name.at(-1) ?? "-").join("");
  const press = async (name: string | RegExp) => { const b = await button(name); b.focus(); fireEvent.click(b); return b; };
  const start = async (open = "Change workout") => { writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc)); await openTrain(); if (open) { await press(open); await screen.findByRole("list", { name: `Change ${B.name}` }); } };
  const said = (text: string | RegExp) => waitFor(() => expect(screen.getAllByRole("status").map((x) => x.textContent).join("|")).toMatch(text)), focusOn = (name: RegExp) => waitFor(() => expect(document.activeElement?.textContent).toMatch(name));
  const editor = () => screen.getByRole("list", { name: `Change ${B.name}` }), row = (name: RegExp) => within(editor()).getByRole("button", { name }), days = async () => { await press("Move to another day"); return within(await screen.findByRole("list", { name: /^Move Full Body/ })); };
  it("swaps an exercise for that day alone, shows it at once, and puts it back", async () => {
    await start(); fireEvent.click(row(/^Split squat/)); const swaps = await screen.findByRole("list", { name: "Swap Split squat for" });
    expect(within(swaps).getAllByRole("button").map((b) => b.textContent)).toEqual(["Goblet squat", "Reverse lunge", "Front squat"]); // The same muscles, with the equipment of the program.
    await press("Front squat"); await said("Swapped Split squat for Front squat, this day only."); await focusOn(/^Front squat/); expect(editor().contains(document.activeElement)).toBe(true);
    expect(exercises("2027-03-10")).toEqual(["Dumbbell front squat", ...B.exercises.slice(1)]); expect(exercises(NEXT)).toEqual(B.exercises);
    await press("Done"); await press("Change workout"); await screen.findByRole("list", { name: `Change ${B.name}` }); // The way back outlasts the list.
    await press("Undo"); await said("Undone"); await focusOn(/^Split squat/); expect(exercises("2027-03-10")).toEqual(B.exercises);
    await press("Done"); await waitFor(() => expect(screen.queryByRole("list", { name: `Change ${B.name}` })).toBeNull()); expect(document.activeElement?.textContent).toMatch(/^Change workout/); await within(week()).findByRole("button", { name: /^Split squat/ });
  });
  it("starts the workout as it was changed", async () => {
    await start(); fireEvent.click(row(/^Split squat/)); await press("Remove Split squat"); await said("Removed Split squat, this day only."); await focusOn(/^Arnold press/);
    await tap("Start Full Body B"); await button("Finish lift"); expect(screen.queryByText(B.exercises[0])).toBeNull(); expect(screen.getAllByText(B.exercises[1]).length).toBeGreaterThan(0);
  });
  it("adds one from the pictures, or by its name, for every week, and says what stops it", async () => {
    await start(); await press("Every week"); await press("Add an exercise"); const pictures = await screen.findByRole("group", { name: "Add an exercise" }); await waitFor(() => expect(document.activeElement).toBe(pictures));
    fireEvent.click(await button(/^Show all/)); const shown = within(pictures).getByRole("list").textContent; expect(shown).toContain("Weighted dead bug"); expect(shown).not.toMatch(/split squat|Push-up/i); // Not what it has, and nothing for other equipment.
    await chooseExercise("Dumbbell split squat"); expect((await screen.findByRole("alert")).textContent).toContain("Dumbbell split squat is in that workout already."); expect(pictures.isConnected).toBe(true);
    await chooseExercise("Farmer walk"); await said("Added Farmer walk, every week."); await focusOn(/^Farmer walk/); expect([exercises("2027-03-10")?.at(-1), exercises(NEXT)?.at(-1)]).toEqual(["Farmer walk", "Farmer walk"]);
    await press("Add an exercise"); type("Exercise", "plank"); expect(await button(/^Forearm plank/)).toBeTruthy(); await press("Back"); await focusOn(/^Add an exercise/); // A search finds all that the library has.
    fireEvent.click(row(/^Farmer walk/)); await sees(/^The library has no other one like this/);
  });
  it("says which weeks have an exercise that this day has not", async () => {
    await start(); fireEvent.click(row(/^Split squat/)); await press("Remove Split squat"); await said("this day only"); await press("Every week"); await press("Add an exercise"); await chooseExercise("dumbbell split squat");
    expect((await screen.findByRole("alert")).textContent).toContain("Split squat is in the other weeks already. Choose “Only this day” to add it here."); await press("Only this day"); await press("Use this exercise"); await said("Added Split squat, this day only."); expect(exercises("2027-03-10")).toHaveLength(B.exercises.length);
  });
  it("takes a second tap on the same thing for the same wish while the last change is on its way", async () => {
    const send = globalThis.fetch; let answer = (_: Response) => {}; vi.stubGlobal("fetch", ((to: RequestInfo | URL, init?: RequestInit) => String(to) === "/api/training/routines" ? new Promise<Response>((r) => { answer = r; }) : send(to, init)) as typeof fetch);
    await start(); await press("Every week"); fireEvent.click(row(/^Split squat/)); await press("Remove Split squat"); await said("every week"); await press("Only this day"); fireEvent.click(row(/^Arnold press/)); const swap = await button("Overhead press");
    fireEvent.click(swap); await said("Saving the last change first"); fireEvent.click(swap); await act(async () => { answer(Response.json({}, { status: 500 })); });
    await said("Swapped Arnold press for Overhead press, this day only."); expect(screen.queryByRole("alert")).toBeNull(); await press("Undo"); await said("Undone"); expect(exercises("2027-03-10")).toEqual(B.exercises.slice(1));
  });
  it("does not take out every week what only this day has", async () => {
    await start(); await press("Add an exercise"); await chooseExercise("Farmer walk"); await said("this day only"); await press("Every week"); fireEvent.click(row(/^Farmer walk/)); await press("Remove Farmer walk");
    expect((await screen.findByRole("alert")).textContent).toContain("Farmer walk is in this day only."); expect(exercises("2027-03-10")).toContain("Farmer walk");
  });
  it("shows a change for every week before its saved routine has followed, with Undo, and then says that it did not", async () => {
    const send = globalThis.fetch; for (const d of doc.days) await send("/api/training/routines", { method: "POST", body: JSON.stringify({ id: d.routineId, baseRev: 0, name: d.name, exercises: d.exercises }) });
    let answer = (_: Response) => {}; const slow = ((to: RequestInfo | URL, init?: RequestInit) => init?.body && String(to) === "/api/training/routines" ? new Promise<Response>((r) => { answer = r; }) : send(to, init)) as typeof fetch; await start(); vi.stubGlobal("fetch", slow);
    await press("Every week"); fireEvent.click(row(/^Split squat/)); await press("Goblet squat"); await said("Swapped Split squat for Goblet squat, every week."); await button("Undo"); expect(exercises(NEXT)?.[0]).toBe("Goblet squat");
    await act(async () => { answer(Response.json({}, { status: 500 })); }); await said("Its saved routine may still have the old exercises."); vi.stubGlobal("fetch", send);
    await press("Undo"); await said("Undone"); expect(exercises(NEXT)).toEqual(B.exercises);
    vi.stubGlobal("fetch", slow); await waitFor(() => expect(row(/^Split squat/)).toBeTruthy()); fireEvent.click(row(/^Split squat/)); await press("Remove Split squat"); await press("Undo"); await said("Saving the last change first"); // An Undo waits for its change to end.
    await act(async () => { answer(Response.json({}, { status: 500 })); }); await said("Undone"); expect(exercises(NEXT)).toEqual(B.exercises);
  });
  it("says before and after a move what happens to the workout that stands there", async () => {
    await start(); const list = await days(); expect(list.getAllByRole("listitem").map((x) => x.textContent)).toEqual(["Thu 11Free", "Fri 12Full Body C goes to today", "Sat 13Free", "Sun 14Free"]);
    await press(/^Fri 12/); await said("Full Body B is on Fri 12 now. Full Body C is on today."); expect(names("2027-03-10", "2027-03-12", NEXT, "2027-03-19")).toBe("CBBC");
    await day("Fri 12, Full Body B"); expect(document.activeElement).toBe(within(week()).getByRole("heading", { level: 2 })); expect(screen.queryByRole("list", { name: `Change ${B.name}` })).toBeNull();
    await press("Undo"); await day("Today, Full Body B"); expect(names("2027-03-10", "2027-03-12")).toBe("BC"); expect(document.activeElement).toBe(within(week()).getByRole("heading", { level: 2 }));
  });
  it("moves it in every week from the first one that is open, also from a later week", async () => {
    await start(""); pick(all(), "Wed, 17, Full Body B, planned"); await day("Wed 17, Full Body B"); await press("Change workout"); await press("Every week"); const list = await days();
    expect(list.getByRole("button", { name: /^Fridays/ }).textContent).toContain("Full Body C goes to Wednesdays"); await press(/^Thursdays/); await said("Full Body B is on Thursdays now, for 4 weeks."); await day("Thu 18, Full Body B");
    expect(names("2027-03-10", "2027-03-11", NEXT, "2027-03-18", "2027-04-01")).toBe("-B-BB");
  });
  it("names the workout of a weekday that begins next week, and says when no day is left", async () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-03-10", days: 3, weekdays: [0, 2, 6] }))); await openTrain(); await press("Change workout"); await press("Every week"); // A today, B on Sunday, C from Monday.
    expect((await days()).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["MondaysFull Body C goes to Wednesdays", "TuesdaysFree", "ThursdaysFree", "FridaysFree", "SaturdaysFree", "SundaysFull Body B goes to Wednesdays"]);
    await wait(4 * 24 * 60); await day("Today, Full Body B"); await press("Change workout"); await press("Move to another day"); await sees("No other day is left in this week."); await press("Every week"); await press(/^Mondays/); await said("Full Body B is on Mondays now, for 3 weeks. Full Body C changed days too.");
  });
  it("leaves a day that is done alone when every week moves, also from a later week", async () => {
    await start(""); await tap("Start Full Body B"); await button("Finish lift"); await wait(40); await tap("Finish lift"); await tap("Finish"); await tap("Done"); await button("See what you did");
    pick(all(), "Fri, 19, Full Body C, planned"); await day("Fri 19, Full Body C"); await press("Change workout"); await press("Every week"); await days(); await press(/^Wednesdays/); await said("Full Body C is on Wednesdays now, for 3 weeks."); expect(names("2027-03-10", "2027-03-12", NEXT, "2027-03-19")).toBe("BCCB");
  });
  it("can only move a workout that was missed this week, and leaves the days before that and one that is done alone", async () => {
    await start(""); fireEvent.click(await within(week()).findByRole("button", { name: "Mon, 8, Full Body A, missed" })); await press("Move workout"); const list = within(await screen.findByRole("list", { name: "Move Full Body A to" })); noBtn("Add an exercise");
    expect(list.getAllByRole("listitem").map((x) => x.textContent)).toEqual(["todayFull Body B is on that day", "Thu 11Free", "Fri 12Full Body C is on that day", "Sat 13Free", "Sun 14Free"]); expect(list.getAllByRole("button")).toHaveLength(3);
    await press(/^Thu 11/); await day("Thu 11, Full Body A"); pick(week(), "Today"); await tap("Start Full Body B"); await button("Finish lift"); await wait(40); await tap("Finish lift"); await tap("Finish"); await tap("Done"); await button("See what you did"); noBtn("Change workout"); cleanup();
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-03-01", days: 3, weekdays: [0, 2, 4] }))); await openTrain(); pick(week(), "Week before"); fireEvent.click(await within(week()).findByRole("button", { name: "Fri, 5, Full Body C, missed" })); await day("Fri 5, Full Body C"); noBtn("Move workout");
  });
  it("says when the phone could not store it, and changes nothing", async () => {
    await start(); const before = JSON.stringify(readActiveProgram(h)); fireEvent.click(row(/^Split squat/)); await screen.findByRole("list", { name: "Swap Split squat for" }); const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(FULL);
    await press("Front squat"); expect((await screen.findByRole("alert")).textContent).toContain("This phone could not store the change."); noBtn("Undo"); await days(); await press(/^Thu 11/); await sees(/could not store the change/); full.mockRestore();
    expect(JSON.stringify(readActiveProgram(h))).toBe(before); expect(editor().contains(row(/^Split squat/))).toBe(true);
  });
});
describe("workouts that were not done in Train", () => {
  const watch = (vendorId: string, start: string, minutes: number, modality = "strength") => db.importWorkout(USER_ID, { vendorId, modality, activeKcal: 200, start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString() });
  const said = (name: string) => within(week()).findByRole("button", { name });
  const history = async () => { await openRow("History"); return within((await screen.findByText("Recent sessions")).closest("section")!); };
  it("a watch's workout ticks off the lift of its day, and stands in the history with where it came from", async () => {
    program(0); const id = watch("w-1", "2027-03-09T03:30:00Z", 50); // Monday, half past ten in the evening.
    await openTrain(); fireEvent.click(await said("Mon, 8, Lower A, done")); const card = await day("Mon 8, Lower A");
    expect(card.textContent).toContain("50 min"); expect(card.textContent).toContain("From Apple Health. The exercises were not recorded"); expect(within(card).queryByRole("button")).toBeNull();
    expect(all().textContent).toContain("1 of 4 workouts done"); const list = await history(); expect(list.getByText("From Apple Health, Mon, Mar 8, 10:30 PM")).toBeTruthy(); expect(list.getByText("50 min")).toBeTruthy();
    expect(screen.getByText("1 session")).toBeTruthy(); expect(list.queryByRole("button", { name: /Strength/ })).toBeNull();
    db.tables.health_workouts.find((w) => w.id === id)!.deleted_at = "2027-03-10T18:00:00Z"; act(() => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); });
    await said("Mon, 8, Lower A, missed"); expect(list.queryByText(/From Apple Health/)).toBeNull();
  });
  it("says how far, how fast and at what heart rate a workout went, as far as the log knows", async () => {
    rememberTrainingPrefs(h, { distanceUnit: "km" }); const add = (id: string, start: string, row: Record<string, unknown>) => { const made = watch(id, start, 30, "endurance"); Object.assign(db.tables.health_workouts.find((w) => w.id === made)!, row); };
    add("r-1", "2027-03-09T15:00:00Z", { title: "Easy run", distance_m: 5000, avg_hr_bpm: 148.4 }); add("r-2", "2027-03-08T15:00:00Z", { distance_m: 6000 }); add("r-3", "2027-03-07T15:00:00Z", { title: "Dog walk", distance_m: 2000 });
    await openTrain(); const list = await history(); await list.findByText("5 km · 6:00 per km · 148 bpm on average");
    expect([/Mar 9/, /Mar 8/, /Mar 7/].map((day) => list.getByText(day).textContent)).toEqual(["From Apple Health, Tue, Mar 9, 10:00 AM 5 km · 6:00 per km · 148 bpm on average",
      "From Apple Health, Mon, Mar 8, 10:00 AM 6 km · 12 km/h", "From Apple Health, Sun, Mar 7, 10:00 AM 2 km"]);
  });
  it("a run imported from a file ticks off the run of its day at once, and stands in the history", async () => {
    writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan("2027-03-07", "run", null))); const real = globalThis.fetch;
    vi.stubGlobal("fetch", (async (to: RequestInfo | URL, init?: RequestInit) => { // What `save_workout_track` writes for a route of the recorder.
      if (String(to) !== "/api/training/tracks") return real(to, init); if (init?.method !== "POST") return Response.json({ tracks: [] });
      const track = JSON.parse(String(init.body)) as Track, summary = trackSummary(track, "0d5c7c1e-3a0b-4b8e-9d55-6a1f0f3f7b10"); expect(track.source).toBe("recorder");
      db.insert("health_workouts", USER_ID, { user_id: USER_ID, id: summary.workoutId, source_id: null, request_id: `workout-track:${track.id}`, modality: "endurance", title: track.sport === "run" ? "Run" : "Ride",
        start_time: track.start, end_time: track.end, tz: track.tz, distance_m: summary.distanceM }); return Response.json({ summary });
    }) as typeof fetch);
    await openTrain(); await said("Tue, 9, Steady run, missed"); await openRow("Runs and rides"); await tap("Private routes"); await button("Import route file");
    const points = Array.from({ length: 181 }, (_, i) => `<trkpt lat="0.5" lon="${0.5 + i * 30 / 111_194.93}"><time>${new Date(Date.UTC(2027, 2, 9, 12, 0, i * 10)).toISOString()}</time></trkpt>`).join("");
    fireEvent.change(screen.getByLabelText("Route file"), { target: { files: [new File([`<gpx><trk><type>running</type><trkseg>${points}</trkseg></trk></gpx>`], "run.gpx")] } });
    await screen.findByRole("heading", { name: "Preview route" }); await tap("Save"); await sees("Run route saved.");
    fireEvent.click(await said("Tue, 9, Steady run, done")); const card = await day("Tue 9, Steady run"); expect(card.textContent).toContain("30 min"); expect(card.textContent).toContain("Added by you");
    const list = await history(); expect(list.getByText("Added by you, Tue, Mar 9, 7:00 AM")).toBeTruthy(); expect(list.getAllByRole("listitem")).toHaveLength(1);
  });
  it("a session of Train and the watch's record of it are one workout", async () => {
    program(); await openTrain(); await tap("Start Lower A"); await button("Finish lift"); await wait(40); watch("w-2", "2027-03-10T18:00:00Z", 42); await tap("Finish lift"); await tap("Finish"); await tap("Done");
    await waitWorkouts(2); await act(async () => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); await new Promise((r) => setTimeout(r, 50)); });
    expect((await day("Today, Lower A")).textContent).not.toContain("From Apple Health"); await button("See what you did");
    const list = await history(); expect(list.getAllByRole("listitem")).toHaveLength(1); expect(screen.getByText("1 session")).toBeTruthy();
    Object.assign(db.workouts(USER_ID).find((w) => w.request_id)!, { start_time: "2027-03-10T12:00:00.000Z", end_time: "2027-03-10T12:40:00.000Z" }); // Its own row at another time, as another app can set it.
    await act(async () => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); await new Promise((r) => setTimeout(r, 50)); }); expect(list.getAllByRole("listitem")).toHaveLength(1);
  });
  it("today's lift can still be written down after the watch had it", async () => {
    program(); watch("w-3", "2027-03-10T13:00:00Z", 30); await openTrain(); const card = await day("Today, Lower A"); await waitFor(() => expect(card.textContent).toContain("Done"));
    await tap("Lift anyway"); await button("Finish lift"); expect(screen.getByRole("heading", { name: "Lower A" })).toBeTruthy();
  });
  it("keeps a long history short, with the rest one tap away", async () => {
    for (let n = 1; n <= 22; n++) watch(`d-${n}`, new Date(Date.parse("2027-03-10T15:00:00Z") - n * 86_400_000).toISOString(), 30, "recovery");
    await openTrain(); await openRow("History"); const rest = await button("2 earlier"); expect(rest.getAttribute("aria-expanded")).toBe("false"); fireEvent.click(rest); expect(rest.getAttribute("aria-expanded")).toBe("true");
  });
  it("goes by the stored copy without a connection, and calls nothing missed with none", async () => {
    program(0); watch("w-4", "2027-03-08T15:00:00Z", 50); await openTrain(); await said("Mon, 8, Lower A, done"); cleanup();
    net.signal = "offline"; await openTrain(); await said("Mon, 8, Lower A, done"); cleanup();
    localStorage.clear(); program(0); await openTrain(); await said("Mon, 8, Lower A, planned");
  });
  it("calls nothing missed while the workout log cannot be read, unless the account has none", async () => {
    program(0); const real = globalThis.fetch, log = { answer: () => Response.json({}, { status: 500 }) }; vi.stubGlobal("fetch", ((to: RequestInfo | URL, init?: RequestInit) => String(to).startsWith("/api/health/workouts?") ? Promise.resolve(log.answer()) : real(to, init)) as typeof fetch);
    await openTrain(); await openRow("History"); await screen.findByText("Finished sessions show here."); await said("Mon, 8, Lower A, planned"); cleanup();
    log.answer = () => Response.json({ error: "unavailable" }, { status: 503 }); await openTrain(); await said("Mon, 8, Lower A, missed");
  });
});
describe("the program", () => {
  it("has every week with what is new in it, and a date there opens that day", async () => {
    program(); await openTrain(); expect(within(all()).getAllByRole("heading", { level: 3 })).toHaveLength(4); expect(all().textContent).toContain("0 of 4 workouts done");
    pick(all(), "Wed, 31, Lower A, planned"); await day("Wed 31, Lower A"); expect(document.activeElement).toBe(within(week()).getByRole("heading", { level: 2 })); expect(within(week()).getByRole("heading", { level: 2 }).textContent).not.toBe("This week");
  });
  it("starts with one tap, asks nothing, and one more tap takes it back", async () => {
    await openTrain(); expect(screen.queryByRole("region", { name: "Your program" })).toBeNull();
    await openRow("Routines"); await openRow("Programs"); await screen.findByText(/No routines/i);
    const start = await button("Start this program"); start.focus(); fireEvent.click(start); await screen.findByText("Strength Foundation is your program now"); expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Start Full Body A/)); await button(/^Start Strength Foundation · Full Body A/);
    expect(readActiveProgram(h)?.name).toBe("Strength Foundation"); expect(within(all()).getByRole("heading", { level: 2 }).textContent).toBe("Strength Foundation");
    const back = await button("Undo"); back.focus(); fireEvent.click(back); await waitFor(() => expect(screen.queryByRole("region", { name: "Your program" })).toBeNull());
    expect(readActiveProgram(h)).toBeNull(); await button("Start this program"); await screen.findByText("Schedule and program restored. The 3 new routines stay in Routines."); expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Pick a program"));
  });
  it("says so when Undo could not bring back a routine that was replaced", async () => {
    const send = globalThis.fetch, own = (["new", "some"] as const).flatMap((level) => buildProgramFromTemplate("strength-foundation", { today: "2027-03-10", level }).days);
    for (const d of own) await send("/api/training/routines", { method: "POST", body: JSON.stringify({ id: d.routineId, baseRev: 0, name: d.name, exercises: ["My own lift"] }) });
    await openTrain(); await tap("Start this program"); await screen.findByText(/is your program now/);
    vi.stubGlobal("fetch", ((to: RequestInfo | URL, init?: RequestInit) => init?.body && String(to) === "/api/training/routines" ? Promise.resolve(Response.json({ error: "unavailable" }, { status: 503 })) : send(to, init)) as typeof fetch);
    await tap("Undo"); expect((await screen.findByText(/one replaced routine could not be reverted/)).closest("[data-tone]")?.getAttribute("data-tone")).toBe("attention");
  });
  it("goes again as it was: the same equipment on the same days", async () => {
    const over = { ...buildProgramFromTemplate("strength-foundation", { today: "2027-02-01", equipment: "bodyweight", days: 3, weekdays: [1, 3, 6], lengthMinutes: 25 }) };
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(over)); await openTrain(); await screen.findByText("Strength Foundation is finished. What next?"); await tap("Go again"); await screen.findByText(/is your program now/);
    expect(readActiveProgram(h)).toMatchObject({ equipment: "bodyweight", minutesPerSession: 25, schedule: { start: "2027-03-10", weekdays: [1, 3, 6] } });
    expect(readActiveProgram(h)?.days.map((d) => [d.name, d.weekday])).toEqual([["Full Body A", 3], ["Full Body B", 6], ["Full Body C", 1]]); // From a Wednesday on, Thursday comes first.
  });
  it("keeps the length of a session when the equipment is changed", async () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-02-01", equipment: "bodyweight", lengthMinutes: 25 }))); await openTrain(); await tap("Days and equipment");
    fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Dumbbells" })); fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Start this program/ }));
    await waitFor(() => expect(readActiveProgram(h)).toMatchObject({ equipment: "dumbbells", minutesPerSession: 25, schedule: { start: "2027-03-10" } }));
  });
  it("starts for a gym, and stays with the gym when it goes again", async () => {
    await openTrain(); await sees("3 days a week, 35 min each, dumbbells"); await tap("Days and equipment");
    fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Gym" })); fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Start this program/ }));
    await waitFor(() => expect(readActiveProgram(h)).toMatchObject({ equipment: "gym", days: [{ exercises: ["Back squat", "Bench press", "Barbell Romanian deadlift", "Lat pulldown"] }, {}, {}] }));
    cleanup(); writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-02-01", equipment: "gym" })));
    await openTrain(); await sees("3 days a week, 35 min each, gym"); await tap("Go again"); await screen.findByText(/is your program now/); expect(readActiveProgram(h)).toMatchObject({ equipment: "gym", schedule: { start: "2027-03-10" } });
  });
  it("does not take the bodyweight of a mobility program for the choice of the person", async () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("mobility-recovery", { today: "2027-02-01", weekdays: [1, 3, 6], days: 3 }))); await openTrain(); await tap("Strength Foundation"); await tap("Start this program"); await screen.findByText(/is your program now/);
    expect(readActiveProgram(h)).toMatchObject({ templateId: "strength-foundation", equipment: "dumbbells", schedule: { weekdays: [1, 3, 6] } });
  });
  it("opens on today again when another program starts", async () => {
    await openTrain(); await tap("Start this program"); await screen.findByText(/is your program now/); fireEvent.click(within(all()).getAllByRole("button", { name: /planned$/ }).at(-1)!); await within(week()).findByRole("button", { name: "Today" });
    await tap("Undo"); await tap("Hypertrophy Split"); await tap("Start this program"); await screen.findByText(/is your program now/); expect(within(week()).getByRole("heading", { level: 2 }).textContent).toBe("This week");
  });
  it("shows one calendar while nothing is planned, also to someone who trained before", async () => {
    await finishedLift(); await tap("Done"); await button("Start this program"); expect(screen.queryByRole("region", { name: "Your week" })).toBeNull(); expect(screen.getAllByRole("list", { name: "Days" })).toHaveLength(1); cleanup();
  });
  it("falls on the training days the person gave at the start, which count from Sunday", async () => {
    const store = loadStore(); saveStore({ ...store, settings: { ...store.settings, trainingWeekdays: [0, 2, 4] } }); expect(loadStore().settings.trainingWeekdays).toEqual([0, 2, 4]);
    await openTrain(); await tap("Start this program"); await screen.findByText(/is your program now/);
    expect(readActiveProgram(h)?.schedule.weekdays).toEqual([1, 3, 6]); // Tuesday, Thursday and Sunday, counted from Monday.
  });
  it("changes the days in one sheet, with nothing opening over it", async () => {
    await openTrain(); await tap("Days and equipment"); const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("group", { name: "Training days in the week" })).toBeTruthy(); expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
  it("is in the list under More too, where the one that runs is named", async () => {
    program(); await openTrain(); await openRow("Programs"); const list = await screen.findByRole("list", { name: "Program library" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5); expect(within(list).getByRole("button", { name: /^Strength Foundation/ }).textContent).toContain("Your program now");
    fireEvent.click(within(list).getByRole("button", { name: /^Mobility/ })); await act(async () => undefined); expect((await screen.findByRole("dialog")).textContent).toContain("Mobility & Recovery");
  });
});
describe("stopping a plan", () => {
  const ask = async (name: string) => { const it = await button(name); it.focus(); fireEvent.click(it); return within(await screen.findByRole("dialog")); };
  const answer = async (sheet: ReturnType<typeof within>, name: string) => { fireEvent.click(sheet.getByRole("button", { name })); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); };
  it("asks first and says what stays, then the program is gone, and Undo has it back", async () => {
    program(); await openTrain(); await day("Today, Lower A"); const sheet = await ask("Stop this program"); expect(sheet.getByText("Stop Strong?")).toBeTruthy();
    expect(sheet.getByText(/planned workouts go from Train and Today/).textContent).toContain("What you did stays in your history and records."); await answer(sheet, "Keep it"); expect(readActiveProgram(h)?.name).toBe("Strong");
    await answer(await ask("Stop this program"), "Stop program"); const said = await screen.findByText("Strong is stopped"); await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true)); expect(document.activeElement).not.toBe(document.body);
    expect([readActiveProgram(h), screen.queryByRole("region", { name: "Your week" }), screen.queryByRole("button", { name: "Stop this program" })]).toEqual([null, null, null]); await button("Start this program");
    await tap("Undo"); await day("Today, Lower A"); expect(readActiveProgram(h)?.name).toBe("Strong"); expect(screen.queryByText("Strong is stopped")).toBeNull();
  });
  it("keeps what was done, and the next program starts as it does for someone new", async () => {
    await finishedLift(45, true); await tap("Done"); program(); act(() => { window.dispatchEvent(new Event(PROGRAM_CHANGED)); }); await day("Today, Lower A");
    await answer(await ask("Stop this program"), "Stop program"); await tap("Dismiss"); expect(screen.queryByText("Strong is stopped")).toBeNull(); expect(db.sessions(USER_ID)).toHaveLength(1);
    await openRow("History"); expect(within((await screen.findByText("Recent sessions")).closest("section")!).getAllByRole("listitem")).toHaveLength(1);
    await tap("Start this program"); await screen.findByText("Strength Foundation is your program now"); await button("Stop this program");
  });
  it.each(["under the week", "in its sheet"])("takes back that a program was just added when it is stopped %s", async (where) => {
    await openTrain(); await tap("Start this program"); await screen.findByText("Strength Foundation is your program now"); if (where === "in its sheet") await openRow("Programs");
    const at = where === "in its sheet" ? (fireEvent.click(within(await screen.findByRole("list", { name: "Program library" })).getByRole("button", { name: /^Strength Foundation/ })), within(await screen.findByRole("dialog"))) : screen;
    fireEvent.click(await at.findByRole("button", { name: "Stop this program" })); const yes = await screen.findByRole("button", { name: "Stop program" });
    expect(yes.closest("dialog, body")).toBe(where === "in its sheet" ? document.querySelector("dialog") : document.body); // An open dialog lies over everything else.
    fireEvent.click(yes); await screen.findByText("Strength Foundation is stopped"); expect(readActiveProgram(h)).toBeNull(); expect(screen.queryByText("Strength Foundation is your program now")).toBeNull();
  });
  it("says so when Undo finds a full phone, and the program stays stopped", async () => {
    program(); await openTrain(); await answer(await ask("Stop this program"), "Stop program"); const undo = await button("Undo"); const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    fireEvent.click(undo); await sees(/It could not be brought back/); full.mockRestore(); expect(readActiveProgram(h)).toBeNull();
  });
  it("stops the program from its own sheet too, and no other program there", async () => {
    program(); await openTrain(); await openRow("Programs"); const list = within(await screen.findByRole("list", { name: "Program library" }));
    fireEvent.click(list.getByRole("button", { name: /^Mobility/ })); const other = await screen.findByRole("dialog"); expect(within(other).queryByRole("button", { name: "Stop this program" })).toBeNull(); fireEvent.click(within(other).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); fireEvent.click(list.getByRole("button", { name: /^Strength Foundation/ })); fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Stop this program" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop program" })); await waitFor(() => expect(readActiveProgram(h)).toBeNull());
  });
  it("stops the runs of an endurance plan the same way, and leaves the program", async () => {
    program(); writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan("2027-03-08", "run", null))); await openTrain(); await day("Today, Lower A");
    const sheet = await ask("Stop your running plan"); expect(sheet.getByText(/planned runs go from Train and Today/)).toBeTruthy(); await answer(sheet, "Stop plan"); await screen.findByText("Your running plan is stopped");
    expect([readEndurancePlan(h, "run"), readActiveProgram(h)?.name]).toEqual([null, "Strong"]); expect(screen.queryByRole("button", { name: "Stop your cycling plan" })).toBeNull();
    await tap("Undo"); await button("Stop your running plan"); expect(readEndurancePlan(h, "run")).not.toBeNull();
  });
  it("has nothing to stop without a plan", async () => { await openTrain(); await button("Start this program"); expect(screen.queryByRole("button", { name: /^Stop / })).toBeNull(); });
});
