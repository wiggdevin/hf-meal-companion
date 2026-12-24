// @vitest-environment jsdom
/** The Train calendar marks the days a program trains on, and an even spread for a week planned by hand. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import Training from "@/components/jados/Training";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { moveWorkouts } from "@/lib/training/move-client";
import { buildProgramFromTemplate, toggleProgramWeekday } from "@/lib/training/program-builder";
import { commitProgram } from "@/lib/training/program-client";
import type { RoutineSave } from "@/lib/training/routines-client";
import { SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";

const WEDNESDAY = "2027-03-10";
const server = {
  readRoutinesImpl: (async () => ({ state: "read", routines: [] })) as never,
  saveRoutineImpl: (async (_h: unknown, r: RoutineSave) => ({ state: "saved", routine: { ...r, rev: r.baseRev + 1 } })) as never,
};
const lit = () => [...document.querySelectorAll(".weekStrip .lit")].map((d) => d.textContent?.slice(-2)).join();
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
let h: AccountHandle;
beforeEach(() => { localStorage.clear(); unbindAccount(); h = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"); });
afterEach(cleanup);

it("marks the program's own weekdays in every week", async () => {
  const doc = buildProgramFromTemplate("hypertrophy-split", { today: WEDNESDAY, days: 4 });
  expect((await commitProgram(h, doc, server)).state).toBe("committed");
  render(<Training />); expect(lit()).toBe("11,13,15,16");
  press("Next training week"); expect(lit()).toBe("18,20,22,23");
});
it("follows a program whose days were moved", async () => {
  const doc = toggleProgramWeekday(buildProgramFromTemplate("strength-foundation", { today: WEDNESDAY, days: 3 }), 0);
  await commitProgram(h, doc, server); render(<Training />);
  expect(doc.schedule.weekdays).toEqual([1, 2, 4]); expect(lit()).toBe("10,12,16");
});
it("shows the week of a program that is added while the calendar is on the page, and keeps what was just saved here", async () => {
  await commitProgram(h, buildProgramFromTemplate("hypertrophy-split", { today: WEDNESDAY, days: 4 }), server); render(<Training />);
  const added = buildProgramFromTemplate("strength-foundation", { today: "2027-03-12", days: 3 });
  await act(async () => { await commitProgram(h, added, server); }); expect(lit()).toBe("12,15,17");
  expect([screen.getByLabelText("Plan name"), screen.getByLabelText("Start date")].map((f) => (f as HTMLInputElement).value)).toEqual([added.name, "2027-03-12"]);
  fireEvent.change(screen.getByLabelText("Plan name"), { target: { value: "My week" } }); press("Next training week"); press("Replace schedule");
  expect(screen.getByRole("status").textContent).toBe("Saved in Train on this device"); expect(lit()).toBe("19,21,23");
  press("Undo"); expect(screen.getByLabelText("Plan name")).toHaveProperty("value", added.name); expect(lit()).toBe("12,15,17");
});
it("spreads the days evenly for a week planned by hand, with a program or without, and while one is edited", async () => {
  await commitProgram(h, buildProgramFromTemplate("hypertrophy-split", { today: WEDNESDAY, days: 4 }), server);
  render(<Training />); press("3 days"); expect(lit()).toBe("10,12,14"); press("4 days"); expect(lit()).toBe("11,13,15,16");
  act(() => {
    writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: WEDNESDAY, count: 2, name: "My own week" }));
    window.dispatchEvent(new Event(SCHEDULE_CHANGED));
  });
  cleanup(); render(<Training />); expect(lit()).toBe("10,13");
});
it("marks where a workout was moved to, and keeps the move when only the name changes", async () => {
  writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: WEDNESDAY, count: 2, name: "My own week", moves: [{ from: WEDNESDAY, to: "2027-03-11" }] }));
  render(<Training />); expect(lit()).toBe("11,13");
  fireEvent.change(screen.getByLabelText("Plan name"), { target: { value: "Upper body" } }); press("Replace schedule");
  expect(screen.getByRole("status").textContent).toBe("Saved in Train on this device"); expect(lit()).toBe("11,13");
  const start = (value: string) => fireEvent.change(screen.getByLabelText("Start date"), { target: { value } });
  start("2027-03-09"); expect(lit()).toBe("09,12"); start(WEDNESDAY); expect(lit()).toBe("11,13");
  press("3 days"); expect(lit()).toBe("10,12,14"); press("Replace schedule"); expect(lit()).toBe("10,12,14");
  press("Undo"); expect(lit()).toBe("11,13"); cleanup();
  await commitProgram(h, buildProgramFromTemplate("strength-foundation", { today: WEDNESDAY, days: 3 }), server);
  expect(moveWorkouts(h, { moves: [{ from: WEDNESDAY, to: "2027-03-11" }] }, WEDNESDAY).state).toBe("moved"); render(<Training />); expect(lit()).toBe("11,12,15");
});
