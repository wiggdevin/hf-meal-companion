// @vitest-environment jsdom
/** What Train does with a workout or a program that someone chose under a post in Community. Synthetic data only. */
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { workoutOfProgram, type SharedWorkout } from "@/lib/social/workout";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { handToTrain, takeFromPost } from "@/lib/training/from-post";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { button, gone, h, held, openTrain, sees, setUp, tap } from "./_harness";

setUp({ ny: true, quiet: true });

const LEGS: SharedWorkout = { name: "Leg day", days: [{ name: "Leg day", exercises: ["Goblet squat", "Copenhagen plank"] }] };
/** A program whose owner put another exercise in. */
const doc = (today = "2026-12-14") => {
  const d = buildProgramFromTemplate("strength-foundation", { today, days: 2 });
  return { ...d, days: d.days.map((day, i) => (i === 0 ? { ...day, exercises: ["Copenhagen plank", ...day.exercises.slice(1)] } : day)) };
};
let saves: { exercises: string[] }[] = [];
beforeEach(() => {
  saves = [];
  const others = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("/api/training/routines")) return others(input, init);
    if ((init?.method ?? "GET") === "GET") return Response.json({ routines: [] });
    const routine = JSON.parse(String(init!.body)) as { exercises: string[] };
    saves = [...saves, routine];
    return Response.json({ routine: { ...routine, rev: 1 } });
  }) as typeof fetch;
});

describe("a workout from a post", () => {
  it("starts as a lift when Train opens, and only that once", async () => {
    handToTrain(h, LEGS); await openTrain(false);
    await waitFor(async () => expect(await held()).toHaveLength(1));
    const [{ session }] = await held();
    expect([session.kind, session.details.title, session.sets.map((s) => s.exercise)]).toEqual(["lift", "Leg day", LEGS.days[0].exercises]);
    cleanup(); await openTrain(false); await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(await held()).toHaveLength(1);
  });

  it("does not start any more when Train opens only later", async () => {
    handToTrain(h, LEGS, Date.now() - 61_000); await openTrain(false); await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(await held()).toHaveLength(0);
  });

  it("leaves an open session in its place and says so", async () => {
    await openTrain(); await tap("Start ride"); await button("Finish ride");
    cleanup(); handToTrain(h, LEGS); await openTrain(false);
    await sees("A session is open already. Finish or discard it, then start “Leg day” from the post again.");
    expect((await held()).map((s) => s.session.kind)).toEqual(["ride"]);
    expect(takeFromPost(h)).toBeNull();
  });

  it("says that it did not start when this phone cannot save it", async () => {
    handToTrain(h, LEGS);
    const real = IDBDatabase.prototype.transaction, failing = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, names, mode, options) {
      if (mode === "readwrite") throw new Error("storage failed");
      return real.call(this, names, mode, options);
    });
    await openTrain(false);
    await sees(/That didn't work/); failing.mockRestore();
    expect(await held()).toHaveLength(0);
  });
});

describe("a program from a post", () => {
  const open = async (workout: SharedWorkout) => {
    handToTrain(h, workout); await openTrain(false);
    return within(await screen.findByRole("dialog", { name: "Strength Foundation" }));
  };
  it("opens with the exercises of its author, from today on, and starts nothing by itself", async () => {
    const sheet = await open(workoutOfProgram(doc()));
    expect(sheet.getByText(/Copenhagen plank/)).toBeTruthy();
    expect([readActiveProgram(h), await held()]).toEqual([null, []]);
    fireEvent.click(sheet.getByRole("button", { name: "Start this program" }));
    await waitFor(() => expect(readActiveProgram(h)).not.toBeNull());
    const mine = readActiveProgram(h)!;
    expect(mine.days.map((d) => d.exercises)).toEqual(doc().days.map((d) => d.exercises));
    expect(mine.schedule.start).not.toBe("2026-12-14");
    expect(saves.map((s) => s.exercises)).toEqual(doc().days.map((d) => d.exercises));
  });

  it("keeps the exercises of its author when other days or equipment were only looked at", async () => {
    const sheet = await open(workoutOfProgram(doc()));
    const press = (name: string) => fireEvent.click(sheet.getByRole("button", { name })), plank = () => sheet.queryByText(/Copenhagen plank/) !== null;
    press("Dumbbells"); expect(plank()).toBe(true);
    press("3 days"); expect(plank()).toBe(false);
    press("2 days"); expect(plank()).toBe(true);
    press("Bodyweight"); expect(plank()).toBe(false);
    press("Dumbbells"); expect(plank()).toBe(true);
  });

  it("is as hard as the program of who sets it up, not as that of its author", async () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("mobility-recovery", { today: "2026-12-01", level: "new" })));
    const shared = workoutOfProgram({ ...doc(), level: "regular" });
    expect(JSON.stringify(shared)).not.toContain("regular");
    fireEvent.click((await open(shared)).getByRole("button", { name: "Start this program" }));
    await waitFor(() => expect(readActiveProgram(h)).toMatchObject({ templateId: "strength-foundation", level: "new" }));
  });

  it("says so when this version of the app does not know it", async () => {
    const shared = workoutOfProgram(doc());
    handToTrain(h, { ...shared, program: { ...shared.program!, templateId: "next-year" as never } }); await openTrain(false);
    await sees("This program is from a newer version of the app. Close the app and open it again.");
    await gone(/Strength Foundation · /);
  });
});
