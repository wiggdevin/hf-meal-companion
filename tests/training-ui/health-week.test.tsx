// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import Workout, { useHistory } from "@/components/health-week/Workout";
import { markAccountReady } from "@/lib/device/account";
import type { WorkoutDay } from "@/lib/training/set-plan";
import { h, setUp, button, tap, openTrain, sets } from "./_harness";

setUp({ quiet: true });
const days: WorkoutDay[] = [{ weekday: 0, name: "Lift A", kind: "lift", minutes: 30, note: "Stay comfortable",
  exercises: [{ name: "Row", sets: 3, low: 8, high: 12, unit: "reps" }] }];

it("opens today's sets and keeps later weeks free of guessed loads", async () => {
  markAccountReady(h);
  function Reader() { return <Workout days={days} history={useHistory(h,"2027-03-01")} start="2027-03-01" today="2027-03-01" recovery="normal" />; }
  render(<Reader />);
  expect(screen.getAllByText("8–12 reps")).toHaveLength(2);
  expect(await screen.findByText(/No recent sets/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open Train" }).getAttribute("href")).toBe("/train");
  fireEvent.click(screen.getByRole("button", { name: "Wk 4" }));
  expect(screen.getByText("Review recovery")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Lift A/ }));
  expect(screen.getAllByText("8–12 reps")).toHaveLength(3);
  expect(screen.queryByText(/No recent sets/)).toBeNull();
});

async function imported(mode?: "rest" | "short" | "easy", sleep = 480, date = "2027-03-10", recent = false) {
  const { writeAccountItem } = await import("@/lib/device/account-storage");
  const { PROGRAM_DOC_KEY } = await import("@/lib/training/active-program");
  const start = recent ? "2027-02-22" : "2027-03-08";
  const targets = [{ name: "Goblet squat", sets: 3, low: 6, high: 8, unit: "reps" }, { name: "Dumbbell floor press", sets: 1, low: 10, high: 12, unit: "reps" },
    { name: "Plank", sets: 2, low: 20, high: 30, unit: "seconds" }];
  writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "hypertrophy-split", sourceTitle: "Imported routine",
    name: "Lift", weeks: 4, equipment: "dumbbells", schedule: { start, count: 2, weekdays: [2] },
    days: [{ name: "Lift A", kind: "lift", focus: "Legs", routineId: null, exercises: targets.map((x) => x.name),
      guide: { mode: "lift", sets: 3, reps: "8–12", restSeconds: 120, targets }, minutes: 30, weekday: 2 }] }));
  const fetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input) === "/api/health/routine?training=1") return Response.json({ snapshot: {
      name: "Lift", start, nights: [], adjustment: mode && { mode, date },
      days: [{ name: "Lift A", weekday: 2, kind: "lift", minutes: 30, exercises: targets }],
    } });
    if (String(input).startsWith("/api/health/daily?")) return Response.json({
      days: [{ local_date: "2027-03-10", morning: { minutes: sleep } }], sources: [],
    });
    if (recent && String(input) === "/api/training/sessions" && (!init?.method || init.method === "GET")) {
      const result = await (await fetch(input, init)).json();
      return Response.json({ ...result, recent: ["2027-02-24", "2027-03-03"].map((day) => ({
        id: day, title: "Lift A", kind: "lift", tz: "UTC", startedAt: day + "T13:00:00Z", endedAt: day + "T14:00:00Z",
        lifts: [{ exercise: "Goblet squat", sets: Array(3).fill({ load: 50, reps: 8, unit: "lb", rpe: 7, bodyweight: false, side: null }) }],
      })) });
    }
    return fetch(input, init);
  };
  await openTrain();
}

it("uses each movement's own targets in a live imported program and ignores yesterday's choice", async () => {
  await imported("rest", 480, "2027-03-09");
  await screen.findByText(/Follow your plan if you feel well/);
  await tap("Start Lift A");
  await button("Finish lift");
  expect(screen.getByText(/2 × 6–8 · rest 120 s/)).toBeTruthy();
  await tap("Start Dumbbell floor press");
  expect(screen.getByText(/1 × 10–12 · rest 120 s/)).toBeTruthy();
});

it("takes today off explicitly and removes the proposed start action", async () => {
  await imported("rest");
  expect(await screen.findByText(/Rest today. Your other days/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Start Lift A" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Lift anyway" })).toBeNull();
});

it.each(["short", "easy", undefined] as const)("reduces live set targets on a %s day or short sleep", async (mode) => {
  await imported(mode, mode ? 480 : 300);
  await screen.findByText(mode === "short" ? /Shorter session. Take/ : mode === "easy" ? /Light session/ : /Under six hours/);
  await tap("Start Lift A");
  await button("Finish lift");
  expect(await screen.findByText("Set 1 of 1 · 6 reps")).toBeTruthy();
  expect(screen.getByText(/1 × 6 · rest 120 s/)).toBeTruthy();
});

it("keeps the weekly plan available but makes a rest choice explicit today", () => {
  render(<Workout days={days} history={[]} start="2027-03-01" today="2027-03-01" recovery="normal" mode="rest" />);
  expect(screen.getByText("Today · Rest")).toBeTruthy();
  expect(screen.queryByText("Row")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Wk 2" }));
  fireEvent.click(screen.getByRole("button", { name: /Lift A/ }));
  expect(screen.getAllByText("8–12 reps")).toHaveLength(3);
});

it("uses two real log rows for the current set and withdraws the suggestion when the refresh fails", async () => {
  await imported(undefined, 480, "2027-03-10", true);
  await tap("Start Lift A");
  await tap("lb");
  expect(await screen.findByText("Set 1 of 3 · 55 lb · 6 reps")).toBeTruthy();
  await tap("kg");
  expect(screen.queryByText(/Set 1 of 3 · 55 lb/)).toBeNull();
  expect(screen.getByText(/Your earlier sets used lb/)).toBeTruthy();
  await tap("lb");
  expect(screen.getByText("Set 1 of 3 · 55 lb · 6 reps")).toBeTruthy();
  const fetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => String(url) === "/api/health/routine?training=1" ? new Response("", { status: 503 }) : fetch(url, init);
  fireEvent.focus(window);
  expect(await screen.findByText(/Today’s adjustments are unavailable/)).toBeTruthy();
  expect(screen.queryByText(/Set 1 of 3 · 55 lb/)).toBeNull();
});

it("times a hold in seconds and logs a completed set without recording seconds as repetitions", async () => {
  await imported("easy");
  await screen.findByText(/Light session/);
  await tap("Start Lift A");
  await tap("Start Plank");
  expect(await screen.findByText("Set 1 of 1 · 20 seconds")).toBeTruthy();
  expect(screen.getByText("20 s hold")).toBeTruthy();
  expect(screen.queryByLabelText("Reps")).toBeNull();
  await tap("Start (5 s ready)");
  await tap("Next phase");
  expect(screen.getByText("HOLD")).toBeTruthy();
  await tap("Next phase");
  await tap("Complete set 1");
  await waitFor(async () => expect((await sets()).find(s => s.exercise === "Plank")).toMatchObject({ done: true, reps: null }));
});

it("waits to offer a workout while checking a day change and keeps a newer rest choice", async () => {
  await imported();
  await button("Start Lift A");
  const fetch = globalThis.fetch;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  globalThis.fetch = async (input, init) => {
    if (String(input) === "/api/health/routine?training=1") await pending;
    return fetch(input, init);
  };
  fireEvent.focus(window);
  await screen.findByText(/Checking today’s routine/);
  expect(screen.queryByRole("button", { name: "Start Lift A" })).toBeNull();
  globalThis.fetch = async (input, init) => String(input) === "/api/health/routine?training=1"
    ? Response.json({ snapshot: { name: "Lift", start: "2027-03-08", days: [], adjustment: { mode: "rest", date: "2027-03-10" } } })
    : fetch(input, init);
  fireEvent.focus(window);
  await screen.findByText(/Rest today. Your other days/);
  release();
  await waitFor(() => expect(screen.getByRole("article", { name: "Today, Rest" })).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Start Lift A" })).toBeNull();
});

it("honors today's pause in Train without changing the saved program",async()=>{
  const { pauseTraining } = await import("@/lib/health-week/training-pause");
  pauseTraining(h,"2027-03-10");
  await imported();
  expect(await screen.findByText(/Training suggestions are paused/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Start Lift A"})).toBeNull();
});

it("extends the running timer and lowers future targets after high effort, then reverses without changing a completed set",async()=>{
  const { live, inputVal } = await import("./_harness");
  await imported(undefined,480,"2027-03-10",true);
  await tap("Start Lift A");
  await tap("Complete set 1");
  await tap("1 more rep");
  await screen.findByText(/That set felt hard/);
  const first=(await sets()).find(x=>x.done);
  expect(first?.rpe).toBe(9);
  expect(inputVal("Reps")).toBe("6");
  await tap("Make remaining sets easier");
  await button("Undo lighter session");
  expect((await live()).rest?.seconds).toBe(150);
  expect(inputVal("Reps")).toBe("5");
  expect(screen.getByText(/2 × 5 · rest 150 s/)).toBeTruthy();
  expect(screen.queryByText(/55 lb · 6 reps/)).toBeNull();
  await tap("Undo lighter session");
  await button("Make remaining sets easier");
  expect((await live()).rest?.seconds).toBe(120);
  expect(inputVal("Reps")).toBe("6");
  expect(screen.getByText(/3 × 6–8 · rest 120 s/)).toBeTruthy();
  expect((await sets()).find(x=>x.done)).toEqual(first);
});

it("keeps typed edits and uses the lighter rest on the following set",async()=>{
  const { live, type, inputVal, clock } = await import("./_harness");
  await imported(undefined,480,"2027-03-10",true);
  await tap("Start Lift A");
  await tap("Make remaining sets easier");
  await button("Undo lighter session");
  clock(1);
  await tap("Complete set 1");
  await button("Complete set 2");
  expect((await live()).rest?.seconds).toBe(150);
  type("Reps","4");
  await tap("Undo lighter session");
  await button("Make remaining sets easier");
  expect(inputVal("Reps")).toBe("4");
  expect((await live()).rest?.seconds).toBe(150);
});

it("keeps undo across a reload in the same session and restores only the remaining original rest time",async()=>{
  const {live,reopen,inputVal,clock,type}=await import("./_harness");
  await imported(undefined,480,"2027-03-10",true);
  await tap("Start Lift A");
  await tap("Complete set 1");
  await tap("1 more rep");
  await tap("Make remaining sets easier");
  await button("Undo lighter session");
  clock(1);
  await reopen();
  await button("Undo lighter session");
  expect(inputVal("Reps")).toBe("5");
  type("Weight","35");
  await tap("Undo lighter session");
  await button("Make remaining sets easier");
  expect(inputVal("Reps")).toBe("6");
  expect(inputVal("Weight")).toBe("35");
  expect((await live()).rest?.seconds).toBe(60);
});
