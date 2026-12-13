// @vitest-environment jsdom
/** JADOS 05a: a clock that is set back, the hour that comes twice, and where the keyboard is. Synthetic data only. */
import { screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, T0 } from "@/tests/fixtures/jados-health/training";
import { clock, db, elsewhere, held } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, elapsed, lift, openTrain, restLeft, sees, setUpScreen, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";

const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
setUpScreen();

describe("the clock of the phone is set back", () => {
  it("the rest is never longer than it was set to, and the active time never runs backwards", async () => {
    await lift();
    await wait(10);
    await tap("Complete set 1");
    expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);
    await wait(5);
    expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);
    await wait(7);
    expect(elapsed()).toBe("10:00");
    await wait(12);
    expect(elapsed()).toBe("12:00");
  });

  it("30 seconds more are added to what is shown", async () => {
    await lift();
    await wait(10);
    await tap("Complete set 1");
    await restLeft();
    await wait(5);
    await tap("+30 s, add 30 seconds of rest");
    await waitFor(async () => expect(await restLeft()).toBe("2:00"));
    expect((await held())[0].session.rest).toMatchObject({ seconds: 120 });
  });

  it("a later start given on another device still shows as less time", async () => {
    await lift();
    await sees("Saved to your account.");
    await wait(10);
    expect(elapsed()).toBe("10:00");
    const { id } = (await held())[0].session;
    await elsewhere(id, op({ type: "details", baseRev: 1, patch: { startedAt: at(4).toISOString() } }, at(10)));
    await wait(10);
    await waitFor(() => expect(elapsed()).toBe("6:00"));
  });
});

describe("a run logged in the hour that comes twice", () => {
  const until = (iso: string) => (Date.parse(iso) - T0) / 60_000;
  const SECOND_HALF_PAST_ONE = "2027-11-07T06:30:20Z";
  async function log(ended?: string) {
    clock(until(SECOND_HALF_PAST_ONE));
    await openTrain();
    await tap("Log run");
    await button("Save run");
    expect((screen.getByLabelText("Ended at") as HTMLInputElement).value).toBe("01:30");
    type("Minutes", "10");
    if (ended) type("Ended at", ended);
    await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    return db.workouts(USER_ID)[0].end_time;
  }

  it("the end it offers is the moment the form was opened", async () => {
    expect(await log()).toBe("2027-11-07T06:30:00.000Z");
  });
  it("a typed time is the last one that has been", async () => {
    expect(await log("01:15")).toBe("2027-11-07T06:15:00.000Z");
  });
  it("and the first one when the second has not come yet", async () => {
    expect(await log("01:45")).toBe("2027-11-07T05:45:00.000Z");
  });
});

describe("where the keyboard is", () => {
  it("goes into the run form when it opens and back to its button when it closes, never on a first visit", async () => {
    await openTrain();
    await button("Log run");
    expect(document.activeElement).toBe(document.body);
    await tap("Log run");
    const heading = await screen.findByRole("heading", { name: "Log a run" });
    await waitFor(() => expect(heading.contains(document.activeElement)).toBe(true));
    await tap("Cancel");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Log run"));
  });

  it("comes back as well after a run was saved", async () => {
    await openTrain();
    await tap("Log run");
    await button("Save run");
    type("Minutes", "30");
    await tap("Save run");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Log run"));
  });
});
