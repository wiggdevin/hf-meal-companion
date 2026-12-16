// @vitest-environment jsdom
/** First-class rides: timed live, logged by hand, corrected via DetailsForm, and kept apart from runs. Synthetic data only. */
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { makeEndurancePlan, readEndurancePlan, saveEndurancePlan } from "@/lib/training/endurance-plan";
import { dayText } from "@/lib/training/figures";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { DAY } from "@/tests/fixtures/jados-health/training";
import { db, elsewhere, h, held } from "@/tests/fixtures/jados-health/training-devices";
import { openLane3Train, reopenLane3 } from "@/tests/fixtures/jados-health/training-lane3-host";
import {
  button, confirm, elapsed, sees, setUpScreen, signal, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();

const HINT = /use Routes on iPhone instead\. Choose one/;
const EFFORT = "Effort, 1 to 10 (optional)";
const DISTANCE = "Distance (optional)";
const recorded = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
/** The card of the session that is open. The planner, hidden behind it, has words of its own. */
const card = async (name: string) => (await screen.findByRole("heading", { name })).closest("section")!;

describe("a live ride", () => {
  it("from a saved cycling day: paused, resumed and finished with its figures, and still a ride after a reload", async () => {
    const plan = makeEndurancePlan(DAY, "ride", null);
    saveEndurancePlan(h, plan);
    await openLane3Train();
    await tap("Endurance plan");
    await tap("Cycling");
    const [easy] = plan.sessions;
    await tap(`Start ride: easy ride, ${dayText(`${easy.date}T12:00:00Z`, "UTC")}`);
    await button("Finish ride");
    await wait(10);
    expect(elapsed()).toBe("10:00");
    await tap("Pause");
    await button("Resume");
    await wait(15);
    expect(elapsed()).toBe("10:00");
    await tap("Resume");
    await button("Pause");
    await wait(35);
    expect(elapsed()).toBe("30:00");
    await tap("km");
    type(DISTANCE, "12.5");
    type(EFFORT, "11");
    expect((await button("Finish ride") as HTMLButtonElement).disabled).toBe(true);
    type(EFFORT, "6");
    expect((await card("Easy ride")).textContent).not.toMatch(/\brun\b/i);
    await tap("Finish ride");
    await sees("You can correct the ride afterwards, but not continue it.");
    await confirm("Finish");
    await button("Correct details");
    await sees("Saved to your account.");

    await reopenLane3();
    const entries = await held();
    expect(entries).toHaveLength(1);
    expect(entries[0].session).toMatchObject({ kind: "ride", status: "finished", sets: [],
      details: { title: "Easy ride", distanceM: 12500, rpe: 6 } });
    expect(entries[0].session.pauses).toMatchObject([{ endedAt: expect.any(String) }]);
    expect(db.sessions(USER_ID)).toMatchObject([{ kind: "ride", status: "finished" }]);
    await tap(/Easy ride.*Ride, /);
    await button("Correct details");
    expect(["Active time", "Paused", "Distance", "Effort"].map(recorded)).toEqual(["30 min", "5 min", "12.5 km", "6 of 10"]);
    await tap("Correct details");
    expect((screen.getByLabelText(DISTANCE) as HTMLInputElement).value).toBe("12.5");
    type(DISTANCE, "13");
    await tap("Save details");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ modality: "endurance", distance_m: 13000 }]));
    expect((await held())[0].session.details.distanceM).toBe(13000);
    expect(readEndurancePlan(h, "ride")).toEqual(plan);
  });

  it("from Train now with no signal: one live session, kept through a reload and sent later", async () => {
    await openLane3Train();
    await sees(HINT);
    await signal("offline");
    const start = await button("Start ride");
    start.click();
    start.click();
    await button("Finish ride");
    expect(await held()).toHaveLength(1);
    await wait(20);
    await reopenLane3();
    await button("Finish ride");
    expect(elapsed()).toBe("20:00");
    expect(["Start ride", "Log ride", "Start lift"].map((name) => screen.queryByRole("button", { name }))).toEqual([null, null, null]);
    await tap("Finish ride");
    await confirm("Finish");
    await button("Correct details");
    expect(db.sessions(USER_ID)).toEqual([]);
    await signal("online");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ kind: "ride", status: "finished" }]));
  });

  it("never replaces an effort another device gave after this one was typed", async () => {
    await openLane3Train();
    await tap("Start ride");
    await sees("Saved to your account.");
    await wait(10);
    type(EFFORT, "4");
    const { session } = (await held())[0];
    await elsewhere(session.id, { type: "details", opId: crypto.randomUUID(), at: new Date().toISOString(),
      baseRev: session.detailsRev, patch: { rpe: 8 } });
    await tap("Finish ride");
    await confirm("Finish");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ status: "finished", rpe: 8 }]));
  });
});

describe("a ride logged by hand", () => {
  it("says ride throughout, gives the keyboard back, and is listed as a ride", async () => {
    await openLane3Train();
    await tap("Log ride");
    await sees("Log a ride");
    await sees(HINT);
    await tap("Save ride");
    await sees("Enter how long the ride took.");
    await tap("Cancel");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Log ride"));
    await tap("Log ride");
    await tap("mi");
    type(DISTANCE, "10");
    type("Minutes", "40");
    type(EFFORT, "5");
    await tap("Save ride");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ modality: "endurance", distance_m: 16093.44, rpe: 5 }]));
    expect(db.sessions(USER_ID)).toMatchObject([{ kind: "ride", status: "finished" }]);
    await button(/^Ride/);
  });
});
