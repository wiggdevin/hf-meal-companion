// @vitest-environment jsdom
/** The week on Train: go to any day, see what comes and how an exercise grows, and start a program with one tap. Synthetic data only. */
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { loadStore, saveStore } from "@/lib/store";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { makeEndurancePlan } from "@/lib/training/endurance-plan";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import type { TrainingView } from "@/components/training/store";
import { useCalendar } from "@/components/training/useCalendar";
import { liftPath } from "@/lib/training/week-calendar";
import { button, confirm, db, FAILED, finishedLift, h, net, openRow, openTrain, sees, setUp, tap, type, USER_ID, wait, waitWorkouts } from "./_harness";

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
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-02-01", equipment: "bodyweight", lengthMinutes: 25 }))); await openTrain(); await tap("Change days");
    fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Dumbbells" })); fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Start this program/ }));
    await waitFor(() => expect(readActiveProgram(h)).toMatchObject({ equipment: "dumbbells", minutesPerSession: 25, schedule: { start: "2027-03-10" } }));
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
    await openTrain(); await tap("Change days"); const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("group", { name: "Training days in the week" })).toBeTruthy(); expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
  it("is in the list under More too, where the one that runs is named", async () => {
    program(); await openTrain(); await openRow("Programs"); const list = await screen.findByRole("list", { name: "Program library" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5); expect(within(list).getByRole("button", { name: /^Strength Foundation/ }).textContent).toContain("Your program now");
    fireEvent.click(within(list).getByRole("button", { name: /^Mobility/ })); await act(async () => undefined); expect((await screen.findByRole("dialog")).textContent).toContain("Mobility & Recovery");
  });
});
