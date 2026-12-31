// @vitest-environment jsdom
/** The workout row on the home page asks only for what is still open, by the same calendar as Train. Synthetic data only. */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import TrainRow from "@/components/jados/TrainRow";
import { markAccountReady } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { makeEndurancePlan } from "@/lib/training/endurance-plan";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import { startTrainingSession } from "@/lib/training/sessions-client";
import { makeWorkoutRow } from "@/tests/health/_training_fixtures";
import { clock, h, net, opts, pickUp, record, setUp, sync, ZONE } from "./_harness";

const phone = vi.hoisted(() => ({ broken: false }));
vi.mock("@/lib/training/sessions-client", async (original) => {
  const real = await original<typeof import("@/lib/training/sessions-client")>();
  return { ...real, localTrainingSessions: async (...on: Parameters<typeof real.localTrainingSessions>) => { if (phone.broken) throw new Error("lost"); return real.localTrainingSessions(...on); } };
});
const WED = "2027-03-10", THU = "2027-03-11", DAY = 24 * 60;
setUp({ ny: true });
const program = (weekday: number) => writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify({ id: "p", templateId: "t", name: "Strong", weeks: 4, equipment: "dumbbells",
  schedule: { start: "2027-03-08", count: 2, weekdays: [weekday] },
  days: [{ name: "Lower A", kind: "lift", focus: "Legs", routineId: null, exercises: ["Goblet squat"], guide: { mode: "lift", sets: 3, reps: "6–10", restSeconds: 60 }, minutes: 35, weekday }] }));
/** One lift from start to finish, on whichever phone is in the hand, and sent to the account. */
async function lifted(title: string, from = 0) {
  clock(from); const { session } = await startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE, title }, opts());
  clock(from + 40); await record(session.id, { type: "finish" }); await sync();
}
/** `minutes` is a workout of that date in the log, from one o'clock on. */
const logged = (date: string, minutes: number, over: Parameters<typeof makeWorkoutRow>[0]) => makeWorkoutRow({ start: `${date}T18:00:00.000Z`, end: new Date(Date.parse(`${date}T18:00:00Z`) + minutes * 60_000).toISOString(), tz: ZONE, source: "apple_healthkit", ...over });
const show = (date: string, minutes?: number, over = {}) => { markAccountReady(h); net.requests = [];
  render(createElement(TrainRow, { date, training: minutes === undefined ? undefined : { minutes, workouts: [logged(date, minutes, over)] } })); };
const says = (text: string) => waitFor(() => expect(screen.getByRole("link").textContent).toBe(`Train${text}›`));
const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 50)); });

describe("the workout row on the home page", () => {
  it("asks for the workout of the day, and says when it was done early", async () => {
    program(3); show(THU); await says("Lower AAbout 35 min"); cleanup();
    await lifted("Lower A"); clock(DAY); show(THU); await says("Lower ADone Wed"); await settled();
    expect(net.requests).toEqual([]); // This phone knows it, so the account is not asked.
  });
  it("knows of a workout that was done early on another phone", async () => {
    await pickUp("tablet"); await lifted("Lower A"); await pickUp("phone");
    program(3); clock(DAY); show(THU); await says("Lower ADone Wed"); expect(net.requests).toEqual(["GET /api/training/sessions"]);
  });
  it("still asks when another workout was done, and without a connection", async () => {
    program(3); await lifted("Arms"); clock(DAY); show(THU); await settled(); await says("Lower AAbout 35 min"); cleanup();
    net.signal = "offline"; show(THU); await settled(); await says("Lower AAbout 35 min");
  });
  it("keeps the minutes of today's training, and says done where there are none", async () => {
    program(2); await lifted("Lower A"); show(WED, 40); await says("Lower A40 min today"); cleanup(); show(WED); await says("Lower ADone");
  });
  it("gives an open workout no minutes of another one", async () => {
    program(2); writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan("2027-03-08", "run", null)));
    show(WED, 40, { modality: "recovery" }); await settled(); await says("Lower AAbout 35 min"); cleanup();
    await lifted("Arms"); show(WED, 40); await settled(); await says("Lower AAbout 35 min"); cleanup();
    await lifted("Lower A", 60); show(WED, 80); await says("Steady runOpen");
  });
  it("ticks off the workout that a watch recorded or that was logged by hand", async () => {
    program(2); show(WED, 40); await says("Lower A40 min today"); cleanup(); show(WED, 40, { source: "manual" }); await says("Lower A40 min today"); cleanup();
    writeAccountItem(h, PROGRAM_DOC_KEY, "null"); writeAccountItem(h, "endurance-plan:run", JSON.stringify(makeEndurancePlan("2027-03-08", "run", null)));
    show(WED, 30, { modality: "endurance", distanceM: 5000 }); await says("Steady run30 min today"); cleanup();
    show(WED, 30, { modality: "endurance", distanceM: 2000 }); await settled(); await says("Steady runOpen"); cleanup(); // A walk.
    show(WED, 40); await settled(); await says("Steady runOpen");
  });
  it("keeps what it knew when the phone cannot be read again", async () => {
    program(3); await lifted("Lower A"); clock(DAY); show(THU); await says("Lower ADone Wed"); net.signal = "offline";
    phone.broken = true; act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); await settled(); await says("Lower ADone Wed"); phone.broken = false;
  });
  it("reads again after a sync", async () => {
    program(3); clock(DAY); show(THU); await says("Lower AAbout 35 min"); await lifted("Lower A", DAY);
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); await says("Lower ADone");
  });
  it("shows a planned run too, and a week planned by hand", async () => {
    const plan = makeEndurancePlan(WED, "run", null), first = plan.sessions[0]; writeAccountItem(h, "endurance-plan:run", JSON.stringify(plan));
    show(first.date); await waitFor(() => expect(screen.getByRole("link").textContent).toMatch(/^Train.* runOpen›$/)); cleanup();
    localStorage.clear(); await pickUp("phone"); writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: WED, count: 3, name: "Gym" })); show(WED); await says("GymOpen");
  });
  it("shows nothing and asks nobody when nothing is planned", async () => {
    program(3); show(WED); await settled(); expect(screen.queryByRole("link")).toBeNull(); expect(net.requests).toEqual([]);
  });
});
