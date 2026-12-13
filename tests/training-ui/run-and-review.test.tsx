// @vitest-environment jsdom
/** JADOS 05a: a run logged by hand, and what a finished session shows and lets a person correct. Synthetic data only. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { clock, db, held, net } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, figures, lift, openTrain, reopen, sees, setUpScreen, signal, tap, type,
} from "@/tests/fixtures/jados-health/training-screen";

// T0 is 2027-03-10 13:00 in New York.
const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
setUpScreen();

/** The value next to a label in the list of what was recorded. */
const recorded = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
const openRunForm = async () => { await openTrain(); await tap("Log run"); await button("Save run"); };

describe("a run logged by hand", () => {
  it("earlier today: distance in its unit, the length typed, the end given", async () => {
    await openRunForm();
    await tap("km");
    type("Distance (optional)", "5,2");
    type("Minutes", "28");
    type("Seconds", "30");
    type("Ended at", "09:15");
    await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    expect(db.workouts(USER_ID)[0]).toMatchObject({ modality: "endurance", distance_m: 5200, rpe: null, active_kcal: null,
      start_time: "2027-03-10T13:46:30.000Z", end_time: "2027-03-10T14:15:00.000Z", tz: "America/New_York" });
    await tap(/Run.*Mar 10/);
    await waitFor(() => expect(recorded("Distance")).toBe("5.2 km"));
    expect([recorded("Active time"), recorded("Effort"), recorded("Active energy")]).toEqual(["28 min 30 s", "Unknown", "Unknown"]);
  });

  it("miles are stored as the distance they are, and the unit is remembered", async () => {
    await openRunForm();
    await tap("mi");
    type("Distance (optional)", "3.1");
    type("Minutes", "30");
    await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    expect(db.workouts(USER_ID)[0].distance_m).toBe(4988.97);
    await reopen();
    await tap("Log run");
    expect((await button("mi")).getAttribute("aria-pressed")).toBe("true");
  });

  it("with only a length: the distance stays unknown", async () => {
    await openRunForm();
    type("Minutes", "30");
    await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    expect(db.workouts(USER_ID)[0].distance_m).toBeNull();
    await tap(/Run.*Mar 10/);
    await waitFor(() => expect(recorded("Distance")).toBe("Unknown"));
  });

  it("yesterday evening", async () => {
    await openRunForm();
    type("Hours", "1");
    await tap("Yesterday");
    type("Ended at", "19:00");
    await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    expect(db.workouts(USER_ID)[0]).toMatchObject({ start_time: "2027-03-09T23:00:00.000Z", end_time: "2027-03-10T00:00:00.000Z" });
  });

  it("no length, a time that has not come, and more than a day are refused in words; nothing is stored", async () => {
    await openRunForm();
    await tap("Save run");
    await sees("Enter how long the run took.");
    type("Minutes", "30");
    type("Ended at", "23:00");
    await tap("Save run");
    await sees("That end time has not come yet.");
    type("Hours", "24");
    await tap("Save run");
    await sees("A run can be one day at most.");
    expect(await held()).toEqual([]);
  });

  it("with no signal it is kept, marked, and sent later", async () => {
    await openTrain();
    await signal("offline");
    await tap("Log run");
    type("Minutes", "30");
    await tap("Save run");
    await sees("Not sent yet");
    expect(db.sessions(USER_ID)).toEqual([]);
    await signal("online");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("Not sent yet")).toBeNull());
  });
});

describe("a finished lift", () => {
  async function finished() {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(45);
    await tap("Finish lift");
    await sees(/1 set is done/);
    await confirm("Finish");
    await button("Correct details");
  }

  it("shows what was recorded; what nobody gave reads Unknown", async () => {
    await finished();
    expect(["Active time", "Sets done", "Effort", "Active energy"].map(recorded)).toEqual(["45 min", "1", "Unknown", "Unknown"]);
    await sees("60 lb, 5 reps");
    expect(screen.queryByText(/\b0 kcal/)).toBeNull();
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ modality: "strength", active_kcal: null, rpe: null }]));
  });

  it("a correction of the details is stored, and only what was changed is sent", async () => {
    await finished();
    await tap("Correct details");
    type("Effort, 1 to 10 (optional)", "7");
    type("Ended at", "13:40");
    await tap("Save details");
    await waitFor(() => expect(recorded("Effort")).toBe("7 of 10"));
    expect(recorded("Active time")).toBe("40 min");
    await waitFor(() => expect(db.workouts(USER_ID)[0]).toMatchObject({ rpe: 7, end_time: "2027-03-10T18:40:00.000Z" }));
    const { session } = (await held())[0];
    expect(session.history.at(-1)?.op).toMatchObject({ type: "details", patch: { rpe: 7, endedAt: "2027-03-10T18:40:00.000Z" } });
    expect(Object.keys((session.history.at(-1)?.op as { patch: object }).patch)).toEqual(["rpe", "endedAt"]);
  });

  it("an end before the start is refused in words", async () => {
    await finished();
    await tap("Correct details");
    type("Ended at", "12:00");
    await tap("Save details");
    await sees(/The end has to be after the start/);
    expect(recorded("Active time")).toBe("45 min");
  });

  it("a set can be corrected after the finish", async () => {
    await finished();
    await tap("Correct Set 1 of Squat");
    const row = (await button("Remove Set 1 of Squat")).closest("li") as HTMLElement;
    fireEvent.change(within(row).getByLabelText("Weight"), { target: { value: "65" } });
    fireEvent.click(within(row).getByRole("button", { name: "Save set" }));
    await sees("65 lb, 5 reps");
    await waitFor(() => expect(db.sessions(USER_ID)[0].sets).toMatchObject([{ load: 65 }]));
  });

  it("is listed after a restart and opens again; without a connection it says why it can't", async () => {
    await finished();
    await sees("Saved to your account.");
    await reopen("tablet");
    await button(/Lift.*Mar 10/);
    await signal("offline");
    await tap(/Lift.*Mar 10/);
    await sees(/can't be opened without a connection/);
    await signal("online");
    await tap(/Lift.*Mar 10/);
    await sees("60 lb, 5 reps");
    await tap("Close");
    await button("Start lift");
    expect(net.requests.some((r) => /^GET \/api\/training\/sessions\/.+/.test(r))).toBe(true);
  });
});

it("a lift left open for more than a day asks when it really ended", async () => {
  await lift();
  await tap("Complete set 1");
  await button("Complete set 2");
  clock(60 * 30);
  await reopen();
  await sees(/open for more than a day/);
  expect(screen.queryByRole("button", { name: "Finish lift" })).toBeNull();
  type("Time it ended", "14:00");
  await tap("Finish at this time");
  await button("Correct details");
  expect(recorded("Active time")).toBe("1 h");
});
