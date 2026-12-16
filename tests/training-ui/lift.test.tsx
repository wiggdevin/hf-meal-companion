// @vitest-environment jsdom
/** JADOS 05a, the live lift on the real client, storage and routes. Synthetic data only. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { clock, db, h, held, opts, record, sync } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, chooseExercise, confirm, elapsed, figures, gone, lift, openTrain, reopen, restLeft, sees, setUpScreen, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";
import { openLiveTrainingSession } from "@/lib/training/sessions-client";

setUpScreen();
const sets = async () => (await held())[0].session.sets;

describe("start", () => {
  it("one tap starts a lift, shows it and sends it", async () => {
    await openTrain();
    await tap("Start lift");
    await button("Finish lift");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees("Saved to your account.");
    expect((await held())[0].session.status).toBe("active");
  });

  it("with nothing recorded and no plan the start area is there, and no plan is offered", async () => {
    await openTrain();
    await button("Log run");
    expect(screen.getAllByRole("button", { name: /^Start/ }).map((b) => b.textContent)).toEqual(["Start lift", "Start ride"]);
  });
});

describe("one tap completes a set", () => {
  it("records the figures on the screen, starts the rest and offers the next number", async () => {
    await lift();
    await figures("62.5", "5");
    fireEvent.click(screen.getByRole("button", { name: "kg" }));
    await tap("Complete set 1");
    await button("Complete set 2");
    expect(await restLeft()).toBe("1:30");
    await sees("62.5 kg, 5 reps");
    expect(await sets()).toMatchObject([{ exercise: "Squat", load: 62.5, unit: "kg", reps: 5, rpe: null, done: true }]);
    // The same set again is one tap: its figures stand in the fields, the effort does not.
    clock(3);
    await tap("Complete set 2");
    await button("Complete set 3");
    expect((await sets()).map((s) => [s.load, s.reps, s.done])).toEqual([[62.5, 5, true], [62.5, 5, true]]);
  });

  it("two taps within a second are one set", async () => {
    await lift();
    const complete = await button("Complete set 1");
    fireEvent.click(complete);
    fireEvent.click(complete);
    await button("Complete set 2");
    await sync();
    expect(await sets()).toHaveLength(1);
  });

  it("a figure left empty is recorded as unknown, not as 0", async () => {
    await lift();
    await tap("Complete set 1");
    await sees("load unknown, reps unknown");
    expect((await sets())[0]).toMatchObject({ load: null, unit: null, reps: null, rpe: null, done: true });
  });

  it("a figure that can't be read stops the tap and says why", async () => {
    await lift();
    type("Weight", "1,000");
    await sees(/Enter a number from 0/);
    expect((await button("Complete set 1")).hasAttribute("disabled")).toBe(true);
  });

  it("one-sided sets are counted per side, and bodyweight is named", async () => {
    await lift("Split squat");
    await tap("Bodyweight, sides and rest");
    await tap("Left");
    await tap("Bodyweight");
    type("Reps", "8");
    await tap("Complete set 1, left");
    await button("Complete set 1, right");
    clock(1);
    await tap("Complete set 1, right");
    await button("Complete set 2, left");
    expect((await sets()).map((s) => [s.side, s.bodyweight, s.load, s.reps])).toEqual([["left", true, null, 8], ["right", true, null, 8]]);
    expect(screen.getAllByText("bodyweight, 8 reps")).toHaveLength(2);
  });

  it("help on a bodyweight set is stored below zero and read as help", async () => {
    await lift("Pull-up");
    await tap("Bodyweight, sides and rest");
    await tap("Assisted");
    type("Weight of the help", "20");
    await tap("Complete set 1");
    await sees(/^bodyweight with 20 lb of help/);
    expect((await sets())[0]).toMatchObject({ load: -20, bodyweight: true });
  });

  it("a set added for later is open until its own tap", async () => {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    await sees("Not done");
    expect(screen.queryByText("Rest left")).toBeNull();
    clock(1);
    await tap("Complete Set 1 of Squat");
    await gone("Not done");
    expect(await restLeft()).toBe("1:30");
  });
});

describe("rest and time come from stored instants", () => {
  it("a reload in the middle of a rest shows the same set number and the time that is really left", async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(0.75);
    await reopen();
    await button("Complete set 2");
    expect(await restLeft()).toBe("0:45");
    expect(elapsed()).toBe("0:45");
    expect((screen.getByLabelText("Weight") as HTMLInputElement).value).toBe("60");
  });

  it("figures typed but not recorded yet are still in the fields after a reload, and are no set", async () => {
    await lift();
    await figures("72.5", "4");
    await reopen();
    await button("Complete set 1");
    expect(["Weight", "Reps"].map((l) => (screen.getByLabelText(l) as HTMLInputElement).value)).toEqual(["72.5", "4"]);
    expect(await sets()).toEqual([]);
  });

  it("a phone locked past the end of the rest says the rest is over", async () => {
    await lift();
    await tap("Complete set 1");
    expect(await restLeft()).toBe("1:30");
    await wait(20);
    expect(await restLeft()).toBe("0:00");
    expect(screen.getByText("Rest is over.").getAttribute("role")).toBe("status");
    expect(elapsed()).toBe("20:00");
  });

  it("one tap adds time, one tap skips", async () => {
    await lift();
    await tap("Complete set 1");
    await restLeft();
    await wait(1);
    await tap("+30 s, add 30 seconds of rest");
    await waitFor(async () => expect(await restLeft()).toBe("1:00"));
    await tap("Skip rest");
    await gone("Rest left");
    expect((await held())[0].session.rest).toBeNull();
  });

  it("no running number is announced: both clocks are timers outside every live region", async () => {
    await lift();
    await tap("Complete set 1");
    await restLeft();
    for (const timer of screen.getAllByRole("timer")) {
      expect(timer.closest("[aria-live],[role=status],[role=alert]")).toBeNull();
    }
  });
});

describe("pause and resume", () => {
  it("paused time is not active time, also across a reload", async () => {
    await lift();
    await wait(10);
    await tap("Pause");
    await button("Resume");
    await wait(25);
    expect(elapsed()).toBe("10:00");
    await sees("Resume the lift to record the next set.");
    await reopen();
    expect(elapsed()).toBe("10:00");
    await tap("Resume");
    await button("Pause");
    await wait(30);
    expect(elapsed()).toBe("15:00");
  });
});

describe("correct and go on", () => {
  it("a set can be corrected and removed; the numbers follow", async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(2);
    await tap("Complete set 2");
    await button("Complete set 3");
    await tap("Correct Set 1 of Squat");
    const row = (await button("Remove Set 1 of Squat")).closest("li") as HTMLElement;
    fireEvent.change(within(row).getByLabelText("Reps"), { target: { value: "6" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save set" }));
    await sees("60 lb, 6 reps");
    await tap("Correct Set 2 of Squat");
    await tap("Remove Set 2 of Squat");
    await button("Complete set 2");
    expect((await sets()).map((s) => [s.reps, s.removedAt === null])).toEqual([[6, true], [5, false]]);
  });

  it("the next exercise starts empty, and the one before stays in reach", async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    await tap("Next exercise");
    await chooseExercise("Row");
    await button("Complete set 1");
    expect((screen.getByLabelText("Weight") as HTMLInputElement).value).toBe("");
    await tap("Go on with Squat");
    await button("Complete set 2");
  });

  it("a discard asks first, and then nothing of it is kept as a workout", async () => {
    await lift();
    clock(5);
    await tap("Discard lift");
    await confirm("Keep it");
    expect((await held())[0].session.status).toBe("active");
    await tap("Discard lift");
    await confirm("Discard");
    await button("Start lift");
    await waitFor(() => expect(db.sessions(USER_ID)[0].status).toBe("discarded"));
    expect(db.workouts(USER_ID)).toEqual([]);
  });

  it("the unit last used is there for the next lift", async () => {
    await lift();
    await tap("kg");
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(5);
    await tap("Discard lift");
    await confirm("Discard");
    await tap("Start lift");
    await chooseExercise("Row");
    expect((await button("kg")).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("last time and a suggestion", () => {
  it("last time is a record of its own; its figures enter the fields only on a tap", async () => {
    await lift();
    await figures("80", "3");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(30);
    await tap("Finish lift");
    await confirm("Finish");
    await sees("Saved to your account.");
    await tap("Close");
    await tap("Start lift");
    await chooseExercise(" squat ");
    const last = await screen.findByRole("region", { name: "Last time" });
    within(last).getByText("80 lb, 3 reps");
    expect((screen.getByLabelText("Weight") as HTMLInputElement).value).toBe("");
    fireEvent.click(within(last).getByRole("button", { name: "Use these figures" }));
    expect((screen.getByLabelText("Weight") as HTMLInputElement).value).toBe("80");
    expect((await held()).find((e) => e.session.status === "active")?.session.sets).toEqual([]);
  });

  it("a suggestion reads as one, and completing the set does not record it", async () => {
    await openTrain();
    await tap("Start lift");
    await sees("Saved to your account.");
    const { live } = await openLiveTrainingSession(h, opts());
    await record(live!.session.id, { type: "set_add", setId: crypto.randomUUID(), exercise: "Squat",
      fields: { suggestion: { load: 70, unit: "kg", reps: 5 } } });
    await reopen();
    await sees("Suggested, not done: 70 kg, 5 reps");
    clock(1);
    await tap("Complete Set 1 of Squat");
    await gone("Not done");
    expect((await sets())[0]).toMatchObject({ done: true, load: null, reps: null });
    await sees("load unknown, reps unknown");
  });
});
