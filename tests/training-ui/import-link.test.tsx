// @vitest-environment jsdom
/** JADOS 05a: linking and unlinking a watch-imported workout on a finished session's review. Synthetic data only. */
import { screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { listWorkouts } from "@/lib/server/workouts";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, liquid, OTHER_USER } from "@/tests/fixtures/jados-health/training";
import { clock, db, held } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, figures, lift, reopen, sees, setUpScreen, signal, tap,
} from "@/tests/fixtures/jados-health/training-screen";

// T0 is 2027-03-10 13:00 in New York.
const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
setUpScreen();

async function finishLift() {
  await lift();
  await figures("60", "5");
  await tap("Complete set 1");
  await button("Complete set 2");
  clock(45);
  await tap("Finish lift");
  await confirm("Finish");
  await button("Correct details");
  await waitFor(() => expect(db.sessions(USER_ID)[0]?.status).toBe("finished"));
  await sees("Saved to your account.");
}

describe("linking a watch workout from session review", () => {
  it("lists same-account unlinked imports within a day with time, type and minutes; link counts once and unlink brings it back", async () => {
    // Watch workout logged as Intervals (JE-014) at the same time; plus one 2 days away and one of another account.
    db.importWorkout(USER_ID, {
      vendorId: "WK-WATCH-1", modality: "hiit", activeKcal: 310,
      start: at(0).toISOString(), end: at(50).toISOString(), tz: "America/New_York",
    });
    db.importWorkout(USER_ID, {
      vendorId: "WK-TOO-FAR", modality: "endurance", activeKcal: 400,
      start: at(-48 * 60).toISOString(), end: at(-47 * 60).toISOString(), tz: "America/New_York",
    });
    db.importWorkout(OTHER_USER, {
      vendorId: "WK-OTHER", modality: "recovery", activeKcal: 150,
      start: at(0).toISOString(), end: at(30).toISOString(), tz: "America/New_York",
    });

    await finishLift();
    // Before linking, both count.
    expect(summarizeWorkouts(await listWorkouts(db.client(USER_ID), USER_ID, DAY, DAY)).sessions).toBe(2);

    await tap("Link a watch workout");
    await sees("Intervals · 50 min");
    await sees("1:00 PM");
    expect(screen.queryByText(/Cardio/)).toBeNull();
    expect(screen.queryByText(/Mobility/)).toBeNull();

    await tap("Link Intervals, 50 min, 1:00 PM");
    await sees("Linked watch workout");
    await button("Unlink");

    // Counts once in week summary and in Liquid.
    const linked = await listWorkouts(db.client(USER_ID), USER_ID, DAY, DAY);
    expect(summarizeWorkouts(linked)).toMatchObject({ sessions: 1, minutes: 50, kcal: 310 });
    expect(liquid(linked, DAY).exercise).toMatchObject({ sessions: 1, minutes: 50, addedKcal: 310 });

    // Reopen on another device: the linked watch workout and Unlink button stay shown.
    await reopen("tablet");
    await tap(/Lift.*Mar 10/);
    await sees("Linked watch workout");
    await tap("Unlink");
    await button("Link a watch workout");

    // Unlinking brings the import back and restores separate counts.
    const unlinked = await listWorkouts(db.client(USER_ID), USER_ID, DAY, DAY);
    expect(summarizeWorkouts(unlinked).sessions).toBe(2);
    await tap("Link a watch workout");
    await sees("Intervals · 50 min");
  });

  it("offline says it needs a connection and never queues anything", async () => {
    db.importWorkout(USER_ID, {
      vendorId: "WK-OFFLINE", modality: "hiit", activeKcal: 310,
      start: at(0).toISOString(), end: at(50).toISOString(), tz: "America/New_York",
    });
    await finishLift();
    await button("Link a watch workout");

    await signal("offline");
    await tap("Link a watch workout");
    await sees(/needs a connection/i);
    expect(screen.queryByRole("button", { name: /^Link (?!a watch)/ })).toBeNull();
    // Nothing queued on the device.
    await waitFor(async () => expect((await held())[0].sync).toBe("synced"));
  });
});
