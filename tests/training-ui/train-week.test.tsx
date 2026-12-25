// @vitest-environment jsdom
/** The week on Train: go to any day, see what comes and how an exercise grows, and start a program with one tap. Synthetic data only. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { loadStore, saveStore } from "@/lib/store";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { button, h, openRow, openTrain, setUp, tap } from "./_harness";

setUp({ ny: true }); // Wednesday, 10 March 2027.
const EXERCISES = ["Goblet squat", "Dumbbell floor press"];
const program = (weekday = 2, start = "2027-03-08") => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "strength-foundation", name: "Strong", weeks: 4, equipment: "dumbbells",
  schedule: { start, count: 2, weekdays: [weekday] },
  days: [{ name: "Lower A", kind: "lift", focus: "Legs", routineId: null, exercises: EXERCISES, guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 60 }, minutes: 35, weekday }] }));
beforeEach(() => {
  let saved: { id: string; rev: number; name: string; exercises: string[] }[] = []; const real = globalThis.fetch;
  vi.stubGlobal("fetch", (async (to: RequestInfo | URL, init?: RequestInit) => {
    if (String(to) !== "/api/training/routines") return real(to, init);
    if (!init?.method || init.method === "GET") return Response.json({ routines: saved });
    const b = JSON.parse(String(init.body)) as { id: string; baseRev: number; name: string; exercises: string[] }, routine = { id: b.id, rev: b.baseRev + 1, name: b.name, exercises: b.exercises };
    saved = [...saved, routine]; return Response.json({ routine });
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
    expect((await button("Do it today")).className).toContain("btn-secondary");
    pick(week(), "Today"); await day("Today, Lower A"); expect((await button("Start Lower A")).className).toContain("btn-primary");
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
  it("opens an exercise over the weeks of the program, with what each one asks for", async () => {
    program(); await openTrain(); await day("Today, Lower A"); fireEvent.click(within(week()).getByRole("button", { name: /^Goblet squat/ }));
    const weeks = within(await screen.findByRole("list", { name: "Goblet squat, week by week" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(weeks).toHaveLength(4); expect(weeks[0]).toMatch(/^Today/); expect(weeks[0]).toContain("Plan 6–8"); expect(weeks[1]).toContain("Plan 8–10"); expect(weeks[2]).toMatch(/^Week 3/);
  });
});
describe("the program", () => {
  it("has every week with what is new in it, and a date there opens that day", async () => {
    program(); await openTrain(); expect(within(all()).getAllByRole("heading", { level: 3 })).toHaveLength(4); expect(all().textContent).toContain("0 of 4 workouts done");
    pick(all(), "Wed, 31, Lower A, planned"); await day("Wed 31, Lower A"); expect(within(week()).getByRole("heading", { level: 2 }).textContent).not.toBe("This week");
  });
  it("starts with one tap, asks nothing, and one more tap takes it back", async () => {
    await openTrain(); expect(screen.queryByRole("region", { name: "Your program" })).toBeNull();
    await tap("Start this program"); await screen.findByText("Strength Foundation is your program now"); expect(screen.queryByRole("dialog")).toBeNull();
    expect(readActiveProgram(h)?.name).toBe("Strength Foundation"); expect(within(all()).getByRole("heading", { level: 2 }).textContent).toBe("Strength Foundation");
    await tap("Undo"); await waitFor(() => expect(screen.queryByRole("region", { name: "Your program" })).toBeNull()); expect(readActiveProgram(h)).toBeNull(); await button("Start this program");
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
