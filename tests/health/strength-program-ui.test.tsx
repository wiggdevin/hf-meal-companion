// @vitest-environment jsdom
/**
 * The strength program on the Train screen (the local demo only): the real screen, store, client, program
 * module and device storage. Expected movements come from the module, so its exercise list can change.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StrengthProgram from "@/components/training/StrengthProgram";
import { createTrainingStore } from "@/components/training/store";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import * as client from "@/lib/training/sessions-client";
import { generateProgram, readProgram, saveProgram, swapExercise, type StrengthProgram as Plan } from "@/lib/training/strength-program";
import { h, held, net } from "@/tests/fixtures/jados-health/training-devices";
import { button, gone, openTrain, reopen, sees, setUpScreen, signal, tap } from "@/tests/fixtures/jados-health/training-screen";

vi.mock("@/lib/training/strength-program", { spy: true });
vi.mock("@/lib/training/sessions-client", { spy: true });

const OTHER = "22222222-2222-4222-8222-222222222222";

setUpScreen();
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:57321");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.mocked(saveProgram).mockClear();
  vi.mocked(client.startTrainingSession).mockClear();
  return () => { vi.unstubAllEnvs(); };
});

const shown = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const panel = async () => document.getElementById((await button("Strength program")).getAttribute("aria-controls")!)!;
/** What the device holds for this screen's account and any other. */
const stored = () => JSON.stringify(Object.entries({ ...localStorage }).sort());
/** The movements of the draft, day by day, as they are on the screen. */
const previewed = async () => [...(await panel()).querySelectorAll("h4")].map((day) =>
  ({ name: day.textContent, exercises: within(day.parentElement!).getAllByRole("listitem").map((row) => row.querySelector("span")!.textContent) }));
const swapFirst = ({ days: [day] }: Plan) => tap(`Swap ${day.exercises[0]} in ${day.name}`);

async function openProgram() {
  await openTrain();
  await tap("Strength program");
}
/** A program is on the device already, and the screen is opened on it. */
async function openSaved(plan: Plan) {
  saveProgram(h, plan);
  vi.mocked(saveProgram).mockClear();
  await openProgram();
  await button(`Start ${plan.days[0].name}`);
}

describe("make a program", () => {
  it.each([[2, "dumbbells", "Dumbbells only"], [3, "bodyweight", "Bodyweight only"], [4, "dumbbells", "Dumbbells only"]] as const)(
    "%s days with %s: previewed without a write, saved on a tap, there after the app is opened again", async (count, equipment, label) => {
      const plan = generateProgram(count, equipment);
      await openProgram();
      const before = stored();
      await tap(`${count} days a week`);
      await tap(label);
      await tap("Preview plan");
      await sees("Nothing is saved yet.");
      expect(await previewed()).toEqual(plan.days);
      expect(within(await panel()).queryByRole("button", { name: /^Start / }) !== null).toBe(false);
      expect([stored(), vi.mocked(saveProgram).mock.calls]).toEqual([before, []]);
      await tap("Save to this device");
      await sees("Saved to this device.");
      expect(readProgram(h)).toEqual(plan);
      net.requests.length = 0;
      await reopen();
      await signal("offline");
      await tap("Strength program");
      for (const day of plan.days) await button(`Start ${day.name}`);
      await sees(plan.days[0].exercises.join(", "));
      expect(shown("Preview plan")).toBe(false);
    });

  it("declined, it leaves nothing on the device and keeps the choices", async () => {
    await openProgram();
    const before = stored();
    await tap("4 days a week");
    await tap("Preview plan");
    await tap("Decline plan");
    await sees("Nothing was saved.");
    expect((await button("4 days a week")).getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Choose your week" }));
    expect([stored(), vi.mocked(saveProgram).mock.calls, readProgram(h)]).toEqual([before, [], null]);
  });
});

describe("change a program", () => {
  const plan = generateProgram(2, "dumbbells");
  const swapped = swapExercise(plan, 0, 0);

  it("swaps one movement in the draft, writes only on save, and shows it after the app is opened again", async () => {
    expect(swapped.days[0].exercises[0]).not.toBe(plan.days[0].exercises[0]);
    await openSaved(plan);
    await tap("Change movements");
    await swapFirst(plan);
    expect(await previewed()).toEqual(swapped.days);
    await sees(`${plan.days[0].exercises[0]} is now ${swapped.days[0].exercises[0]}.`);
    expect([readProgram(h), vi.mocked(saveProgram).mock.calls]).toEqual([plan, []]);
    await tap("Save to this device");
    await sees("Saved to this device.");
    expect(saveProgram).toHaveBeenCalledTimes(1);
    await reopen();
    await tap("Strength program");
    await sees(swapped.days[0].exercises.join(", "));
    expect(readProgram(h)).toEqual(swapped);
  });

  it("declined, the saved program is as it was, and nothing was written", async () => {
    await openSaved(plan);
    const before = stored();
    await tap("Change movements");
    await swapFirst(plan);
    await tap("Decline changes");
    await sees("Your saved program is unchanged.");
    await sees(plan.days[0].exercises.join(", "));
    await tap("New plan");
    await tap("Bodyweight only");
    await tap("Preview plan");
    await tap("Decline changes");
    await sees(plan.days[0].exercises.join(", "));
    await tap("New plan");
    await tap("Keep saved program");
    await button(`Start ${plan.days[0].name}`);
    expect([stored(), vi.mocked(saveProgram).mock.calls, readProgram(h)]).toEqual([before, [], plan]);
  });

  it("says so when no other movement is left", async () => {
    await openSaved(plan);
    await tap("Change movements");
    vi.mocked(swapExercise).mockImplementationOnce((same) => same);
    await swapFirst(plan);
    await sees(`There is no other movement for ${plan.days[0].exercises[0]}.`);
    expect(await previewed()).toEqual(plan.days);
  });

  it("a save the device refuses keeps the draft and the saved program, and can be tried again", async () => {
    await openSaved(plan);
    await tap("Change movements");
    await swapFirst(plan);
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await tap("Save to this device");
    await sees("This program couldn't be saved on this device");
    full.mockRestore();
    expect(await previewed()).toEqual(swapped.days);
    expect([readProgram(h), within(await panel()).queryByRole("button", { name: /^Start / }) !== null]).toEqual([plan, false]);
    await tap("Save to this device");
    await sees("Saved to this device.");
    await gone("This program couldn't be saved on this device");
    expect(readProgram(h)).toEqual(swapped);
  });
});

describe("start a day", () => {
  it.each([["dumbbells", false], ["bodyweight", true]] as const)("with %s it starts the day that was tapped, once, with its name and its movements in order", async (equipment, bodyweight) => {
    const plan = generateProgram(3, equipment);
    const day = plan.days[1];
    await openSaved(plan);
    const start = await button(`Start ${day.name}`);
    fireEvent.click(start);
    fireEvent.click(start);
    await button("Finish lift");
    const entries = await held();
    expect(entries).toHaveLength(1);
    expect(entries[0].session).toMatchObject({ kind: "lift", status: "active", details: { title: day.name } });
    expect(entries[0].session.sets.map((set) => ({ exercise: set.exercise, bodyweight: set.bodyweight, done: set.done, load: set.load, reps: set.reps })))
      .toEqual(day.exercises.map((exercise) => ({ exercise, bodyweight, done: false, load: null, reps: null })));
    expect(client.startTrainingSession).toHaveBeenCalledTimes(1);
    expect(saveProgram).not.toHaveBeenCalled();
    await sees("Saved to your account.");
  });

  it("says when the lift could not be started, and can be tapped again", async () => {
    const plan = generateProgram(2, "dumbbells");
    await openSaved(plan);
    vi.mocked(client.startTrainingSession).mockRejectedValueOnce(new Error("no storage"));
    await tap(`Start ${plan.days[0].name}`);
    await sees("That didn't work. Nothing was changed. Try again.");
    expect(await held()).toEqual([]);
    await tap(`Start ${plan.days[0].name}`);
    await button("Finish lift");
    await sees("Saved to your account.");
  });

  it.each([["dumbbells", /tap Next time in it/], ["bodyweight", /examples for weighted sets only/]] as const)(
    "with %s it says what Next time can do after the lift", async (equipment, text) => {
      await openSaved(generateProgram(2, equipment));
      await sees(text);
    });
});

describe("another account", () => {
  it("sees nothing of the program or the draft, and neither account is written to", async () => {
    const plan = generateProgram(2, "dumbbells");
    await openSaved(plan);
    const before = stored();
    await tap("Change movements");
    await swapFirst(plan);
    const save = await button("Save to this device");
    await act(async () => { unbindAccount(); bindAccount(OTHER); });
    fireEvent.click(save);
    expect(shown("Save to this device")).toBe(false);
    expect([stored(), vi.mocked(saveProgram).mock.calls]).toEqual([before, []]);
    await reopen("tablet", OTHER);
    await tap("Strength program");
    await button("Preview plan");
    expect(within(await panel()).queryByRole("button", { name: /^Start / }) !== null).toBe(false);
    await reopen();
    await tap("Strength program");
    await sees(plan.days[0].exercises.join(", "));
  });

  it("goes by itself when its account has gone, also inside a screen that stays", async () => {
    saveProgram(h, generateProgram(2, "dumbbells"));
    render(<StrengthProgram store={createTrainingStore(h, client)} tz="UTC" />);
    await tap("Strength program");
    await act(async () => { unbindAccount(); });
    expect(document.body.textContent).toBe("");
  });
});
