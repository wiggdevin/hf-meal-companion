// @vitest-environment jsdom
/**
 * The strength program UI: real component, store, client, program module and device storage.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StrengthProgram from "@/components/training/StrengthProgram";
import { createTrainingStore } from "@/components/training/store";
import { unbindAccount } from "@/lib/device/account";
import * as client from "@/lib/training/sessions-client";
import {
  generateProgram as gen, readProgram as rd, saveProgram as sv, swapExercise as sw, type StrengthProgram as Plan,
} from "@/lib/training/strength-program";
import { h, held, net } from "@/tests/fixtures/jados-health/training-devices";
import { reopenLane3 } from "@/tests/fixtures/jados-health/training-lane3-host";
import { button, sees, setUpScreen, tap } from "@/tests/fixtures/jados-health/training-screen";
import { planScreen } from "./_training_ui_harness";
vi.mock("@/lib/training/strength-program", { spy: true });
vi.mock("@/lib/training/sessions-client", { spy: true });
const ui = planScreen("Strength program");
setUpScreen();
beforeEach(() => { vi.mocked(sv).mockClear(); vi.mocked(client.startTrainingSession).mockClear(); });
const hasStart = async () => within(await ui.panel()).queryByRole("button", { name: /^Start / }) !== null;
const previewed = async () => [...(await ui.panel()).querySelectorAll("h4")].map((day) => ({
  name: day.textContent,
  exercises: within(day.parentElement!).getAllByRole("listitem").map((row) => row.querySelector("span")!.textContent),
}));
const swapFirst = ({ days: [day] }: Plan) => tap(`Swap ${day.exercises[0]} in ${day.name}`);
async function openSaved(plan: Plan) {
  sv(h, plan); vi.mocked(sv).mockClear(); await ui.open(); await button(`Start ${plan.days[0].name}`);
}
describe("strength program UI", () => {
  it.each([[2, "dumbbells", "Dumbbells only"], [3, "bodyweight", "Bodyweight only"], [4, "dumbbells", "Dumbbells only"], [3, "gym", "Gym"]] as const)(
    "%s days with %s: previewed without write, saved on tap, available offline after reopen", async (count, eq, label) => {
      const plan = gen(count, eq); await ui.open(); const before = ui.stored();
      await ui.taps(`${count} days a week`, label, "Preview plan"); await sees("Nothing is saved yet.");
      expect([await previewed(), await hasStart(), ui.stored(), vi.mocked(sv).mock.calls]).toEqual([plan.days, false, before, []]);
      await ui.saveAndSee(); expect(rd(h)).toEqual(plan); net.requests.length = 0; await ui.reopenOffline();
      for (const day of plan.days) await button(`Start ${day.name}`);
      await sees(plan.days[0].exercises.join(", ")); expect(ui.shown("Preview plan")).toBe(false);
    });
  it("declining a new program leaves nothing on the device and keeps choices", async () => {
    await ui.open(); const before = ui.stored();
    await ui.taps("4 days a week", "Preview plan", "Decline plan"); await sees("Nothing was saved.");
    expect([(await button("4 days a week")).getAttribute("aria-pressed"), document.activeElement,
      ui.stored(), vi.mocked(sv).mock.calls, rd(h)])
      .toEqual(["true", screen.getByRole("heading", { name: "Choose your week" }), before, [], null]);
  });
  it("swaps, declines, reports no alternatives, retries refused save, and persists on save", async () => {
    const [plan, swapped] = [gen(2, "dumbbells"), sw(gen(2, "dumbbells"), 0, 0)];
    expect(swapped.days[0].exercises[0]).not.toBe(plan.days[0].exercises[0]);
    await openSaved(plan); const before = ui.stored(); await tap("Change movements");
    vi.mocked(sw).mockImplementationOnce((same) => same); await swapFirst(plan);
    await sees(`There is no other movement for ${plan.days[0].exercises[0]}.`); expect(await previewed()).toEqual(plan.days);
    await swapFirst(plan); expect(await previewed()).toEqual(swapped.days);
    await sees(`${plan.days[0].exercises[0]} is now ${swapped.days[0].exercises[0]}.`);
    expect([rd(h), vi.mocked(sv).mock.calls]).toEqual([plan, []]);
    await tap("Decline changes"); await ui.seesAll("Your saved program is unchanged.", plan.days[0].exercises.join(", "));
    await ui.taps("New plan", "Bodyweight only", "Preview plan", "Decline changes");
    await sees(plan.days[0].exercises.join(", ")); await ui.taps("New plan", "Keep saved program");
    await button(`Start ${plan.days[0].name}`); expect([ui.stored(), vi.mocked(sv).mock.calls, rd(h)]).toEqual([before, [], plan]);
    await tap("Change movements"); await swapFirst(plan);
    await ui.quotaRetry("This program couldn't be saved on this device", async () => {
      expect([await previewed(), rd(h), await hasStart()]).toEqual([swapped.days, plan, false]);
    });
    expect([vi.mocked(sv).mock.calls.length, rd(h)]).toEqual([2, swapped]);
    await reopenLane3(); await tap("Strength program"); await sees(swapped.days[0].exercises.join(", "));
  });
  it.each([["dumbbells", false, /tap Next time in it/], ["bodyweight", true, /^Record reps and effort.*tap Next time in it/], ["gym", false, /^Record weight, reps and effort.*tap Next time in it/]] as const)(
    "with %s explains Next time and starts the tapped day once with its movements in order", async (eq, bodyweight, note) => {
      const plan = gen(3, eq); const day = plan.days[1]; await openSaved(plan); await sees(note);
      const start = await button(`Start ${day.name}`); fireEvent.click(start); fireEvent.click(start);
      await button("Finish lift"); const entries = await held();
      expect([entries.length, entries[0].session]).toEqual([1, expect.objectContaining({
        kind: "lift", status: "active", details: expect.objectContaining({ title: day.name }),
      })]);
      expect(entries[0].session.sets.map((s) => ({
        exercise: s.exercise, bodyweight: s.bodyweight, done: s.done, load: s.load, reps: s.reps,
      }))).toEqual(day.exercises.map((exercise) => ({ exercise, bodyweight, done: false, load: null, reps: null })));
      expect([vi.mocked(client.startTrainingSession).mock.calls.length, vi.mocked(sv).mock.calls]).toEqual([1, []]);
      await sees("Saved to your account.");
    });
  it("retries after start failure", async () => {
    const plan = gen(2, "dumbbells"); await openSaved(plan);
    await ui.startRetry(client.startTrainingSession, `Start ${plan.days[0].name}`, () => button("Finish lift"));
  });
  it("hides program and draft from another account", async () => {
    const plan = gen(2, "dumbbells"); await openSaved(plan);
    await ui.checkAccountIsolation(sv, async () => { await tap("Change movements"); await swapFirst(plan); },
      async () => { expect(await hasStart()).toBe(false); }, async () => { await sees(plan.days[0].exercises.join(", ")); });
  });
  it("goes by itself when its account has gone, also inside a screen that stays", async () => {
    sv(h, gen(2, "dumbbells")); render(<StrengthProgram store={createTrainingStore(h, client)} tz="UTC" />);
    await tap("Strength program"); await act(async () => { unbindAccount(); }); expect(document.body.textContent).toBe("");
  });
});
