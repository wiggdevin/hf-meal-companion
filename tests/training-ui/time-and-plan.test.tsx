// @vitest-environment jsdom
/** JADOS 05a: the planned day, and a session across a change of the clocks. Synthetic data only. */
import { screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { T0 } from "@/tests/fixtures/jados-health/training";
import { clock, db, h, held } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, elapsed, lift, openTrain, reopen, restLeft, sees, setUpScreen, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";

const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
setUpScreen();

const until = (iso: string) => (Date.parse(iso) - T0) / 60_000;
const recorded = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

describe("a day of the saved training week", () => {
  /** Today is 2027-03-10. The plan trains on day 0, 2 and 4 of each week. */
  const plan = (start: string) => writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start, count: 3, name: "Upper body" }));

  it("starts under its name with one tap", async () => {
    plan("2027-03-01"); // the third day of its second week
    await openTrain();
    await tap("Start Upper body");
    await sees("Upper body");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ title: "Upper body", kind: "lift" }]));
  });

  it("a plain lift stays one tap away, without the name", async () => {
    plan("2027-03-01");
    await openTrain();
    await tap("Start lift");
    await button("Finish lift");
    expect((await held())[0].session.details.title).toBeNull();
  });

  it.each([["a day between two training days", "2027-03-02"], ["a plan of four weeks that is over", "2027-01-25"],
    ["a plan that has not begun", "2027-03-11"]])("%s offers no plan", async (_, start) => {
    plan(start);
    await openTrain();
    await button("Start lift");
    expect(screen.queryByRole("button", { name: /Upper body/ })).toBeNull();
  });
});

describe("the clocks change during a session", () => {
  it("spring: an hour that does not exist is not training time", async () => {
    clock(until("2027-03-14T06:30:00Z")); // 1:30 AM, half an hour before the jump
    await lift();
    await wait(until("2027-03-14T07:30:00Z")); // 3:30 AM
    expect(elapsed()).toBe("1:00:00");
    await tap("Complete set 1");
    expect(await restLeft()).toBe("1:30");
    await reopen();
    expect([elapsed(), await restLeft()]).toEqual(["1:00:00", "1:30"]);
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    expect([recorded("Time"), recorded("Active time")]).toEqual(["1:30 AM to 3:30 AM", "1 h"]);
  });

  it("autumn: the hour that comes twice counts twice, and a rest across it keeps its length", async () => {
    clock(until("2027-11-07T05:59:30Z")); // 1:59:30 AM, the first time
    await lift();
    await tap("Complete set 1");
    await restLeft();
    await wait(until("2027-11-07T06:00:30Z")); // 1:00:30 AM, the second time
    expect([elapsed(), await restLeft()]).toEqual(["1:00", "0:30"]);
  });

  it("a run over the jump keeps its real length", async () => {
    clock(until("2027-03-14T16:00:00Z"));
    await openTrain();
    await tap("Log run");
    await button("Save run");
    type("Minutes", "45");
    type("Ended at", "03:15");
    await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    expect(db.workouts(USER_ID)[0]).toMatchObject({ start_time: "2027-03-14T06:30:00.000Z", end_time: "2027-03-14T07:15:00.000Z" });
  });
});
