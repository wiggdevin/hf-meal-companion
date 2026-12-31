// @vitest-environment jsdom
/** What Train does with a workout or a program that someone chose under a post in Community. Synthetic data only. */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { workoutOfProgram, type SharedWorkout } from "@/lib/social/workout";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import { handToTrain, readFromPost } from "@/lib/training/from-post";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { button, discardHere, gone, h, held, noBtn, noText, openTrain, seedSession, sees, setUp, tap } from "./_harness";

setUp({ ny: true, quiet: true });

const LEGS: SharedWorkout = { name: "Leg day", days: [{ name: "Leg day", exercises: ["Goblet squat", "Copenhagen plank"] }] };
/** A program whose owner put another exercise in. */
const doc = (today = "2026-12-14") => {
  const d = buildProgramFromTemplate("strength-foundation", { today, days: 2, equipment: "bodyweight", lengthMinutes: 45, level: "regular" });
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

const START = "Start this workout", again = async () => { cleanup(); await openTrain(false); };

describe("a workout from a post", () => {
  it("waits in Train with what it holds, and starts as a lift with one press", async () => {
    handToTrain(h, LEGS); await openTrain();
    await sees(/Goblet squat · Copenhagen plank/); expect(await held()).toHaveLength(0);
    await tap(START); await button("Finish lift");
    const [{ session }] = await held();
    expect([session.kind, session.details.title, session.sets.map((s) => s.exercise)]).toEqual(["lift", "Leg day", LEGS.days[0].exercises]);
    expect(readFromPost(h)).toBeNull();
    await again(); await button("Finish lift"); noText(/from the post/); expect(await held()).toHaveLength(1);
  });

  it("is still there after a reload, until it is put away, and not after a day", async () => {
    handToTrain(h, LEGS); await openTrain(); await button(START);
    await again(); await tap("Not now"); noBtn(START);
    await again(); noBtn(START);
    handToTrain(h, LEGS, Date.now() - 86_400_001); await again(); noBtn(START);
    writeAccountItem(h, "training-from-post", JSON.stringify({ workout: { name: "Leg day", days: [] }, at: Date.now() })); await again(); noBtn(START);
  });

  it("waits for the session that is open", async () => {
    await openTrain(); await tap("Start ride"); await button("Finish ride");
    handToTrain(h, LEGS); await again();
    await sees("“Leg day” from the post is here when this session is done"); noBtn(START); noBtn("Dismiss");
    await discardHere("Discard ride"); await tap(START); await button("Finish lift");
    expect((await held()).filter((s) => s.session.status === "active").map((s) => s.session.details.title)).toEqual(["Leg day"]);
  });

  it("stays when a session of another tab was in its way", async () => {
    handToTrain(h, LEGS); await openTrain(); const start = await button(START);
    const other = seedSession("lift"); fireEvent.click(start); await other;
    await sees("“Leg day” from the post is here when this session is done");
    expect((await held()).map((s) => s.session.details.title)).not.toContain("Leg day");
    expect(readFromPost(h)).toEqual(LEGS);
  });

  it("makes room for the form of a run, and gives the keyboard to the page when it is put away", async () => {
    handToTrain(h, LEGS); await openTrain(); await button(START);
    await tap("Log run"); await button("Save run"); noBtn(START);
    await tap("Cancel"); const away = await button("Not now"); away.focus(); fireEvent.click(away);
    expect(document.activeElement).toBe(await button("Start this program"));
  });

  it("is not lost when this phone cannot save its start", async () => {
    handToTrain(h, LEGS); await openTrain();
    const real = IDBDatabase.prototype.transaction, failing = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, names, mode, options) {
      if (mode === "readwrite") throw new Error("storage failed");
      return real.call(this, names, mode, options);
    });
    await tap(START); await sees(/That didn't work/); failing.mockRestore();
    expect(await held()).toHaveLength(0);
    await tap("Log run"); await tap("Cancel"); await button(START); noText(/That didn't work/);
    await tap(START); await button("Finish lift");
  });
});

describe("a program from a post", () => {
  const open = async (workout: SharedWorkout) => {
    handToTrain(h, workout); await openTrain(); await tap("Set up this program");
    return within(await screen.findByRole("dialog", { name: "Strength Foundation" }));
  };
  it("opens with the exercises of its author, from today on, and starts nothing by itself", async () => {
    const sheet = await open(workoutOfProgram(doc())!);
    expect(sheet.getByText(/Copenhagen plank/)).toBeTruthy();
    expect([readActiveProgram(h), await held()]).toEqual([null, []]);
    fireEvent.click(sheet.getByRole("button", { name: "Start this program" }));
    await waitFor(() => expect(readActiveProgram(h)).not.toBeNull());
    const mine = readActiveProgram(h)!;
    expect(mine.days.map((d) => d.exercises)).toEqual(doc().days.map((d) => d.exercises));
    expect(mine.schedule.start).not.toBe("2026-12-14");
    expect(saves.map((s) => s.exercises)).toEqual(doc().days.map((d) => d.exercises));
    expect(mine).toMatchObject({ equipment: "bodyweight", minutesPerSession: 45 });
    fireEvent.click(await sheet.findByRole("button", { name: "Done" }));
    await waitFor(() => expect(readFromPost(h)).toBeNull()); await gone("Set up this program");
  });

  it("stays when its sheet was only looked at, or when it was taken back there", async () => {
    const sheet = await open(workoutOfProgram(doc())!);
    fireEvent.click(sheet.getByRole("button", { name: "Start this program" }));
    fireEvent.click(await sheet.findByRole("button", { name: "Undo change" }));
    await waitFor(() => expect(readActiveProgram(h)).toBeNull());
    fireEvent.click(sheet.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); await button("Set up this program");
  });

  it("keeps the exercises of its author when other days or equipment were only looked at", async () => {
    const sheet = await open(workoutOfProgram(doc())!);
    const press = (name: string) => fireEvent.click(sheet.getByRole("button", { name })), plank = () => sheet.queryByText(/Copenhagen plank/) !== null;
    press("Bodyweight"); expect(plank()).toBe(true);
    press("3 days"); expect(plank()).toBe(false);
    press("2 days"); expect(plank()).toBe(true);
    press("Dumbbells"); expect(plank()).toBe(false);
    press("Bodyweight"); expect(plank()).toBe(true);
  });

  it("is as hard as suits who sets it up, on their own weekdays, and not as its author has it", async () => {
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(buildProgramFromTemplate("mobility-recovery", { today: "2026-12-01", days: 2, weekdays: [1, 5], level: "new" })));
    const shared = workoutOfProgram({ ...doc(), level: "regular" })!;
    expect(JSON.stringify(shared)).not.toContain("regular");
    fireEvent.click((await open(shared)).getByRole("button", { name: "Start this program" }));
    await waitFor(() => expect(readActiveProgram(h)).toMatchObject({ templateId: "strength-foundation", level: "new", schedule: { weekdays: [1, 5] } }));
  });

  it("says so when this version of the app does not know it", async () => {
    const shared = workoutOfProgram(doc())!;
    handToTrain(h, { ...shared, program: { ...shared.program!, templateId: "next-year" as never } }); await openTrain(); await tap("Set up this program");
    await sees("This program is from a newer version of the app. Close the app and open it again.");
    await gone(/Strength Foundation · /);
  });
});
