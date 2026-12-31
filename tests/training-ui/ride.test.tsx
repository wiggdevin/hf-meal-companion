// @vitest-environment jsdom
/** First-class rides, endurance plan outlier preservation, and strength program launch. Synthetic data only. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { defaultStore } from "@/lib/store";
import { keepRunDraft, readRunDraft, rememberTrainingPrefs, type RunDraft } from "@/lib/training/device-prefs";
import { makeEndurancePlan, moveLongRun, readEndurancePlan, saveEndurancePlan, toggleEasier } from "@/lib/training/endurance-plan";
import { dayText } from "@/lib/training/figures";
import { generateProgram, readProgram, saveProgram, swapExercise } from "@/lib/training/strength-program";
import { openLane3Train, reopenLane3 } from "@/tests/fixtures/jados-health/training-lane3-host";
import {
  button, confirm, DAY, db, DIST, EFFORT, elapsed, elsewhere, h, held, inputVal, isDisabled, live, noBtn, OTHER_USER, recorded, SAVED,
  sees, setUp, signal, tap, type, USER_ID, wait,
} from "./_harness";

setUp();
const HINT = /use Routes on iPhone instead\. Choose one/;
const card = async (name: string) => (await screen.findByRole("heading", { name })).closest("section")!;
const openSavedProg = async (eq: "dumbbells" | "bodyweight") => {
  const plan = generateProgram(2, eq); expect(saveProgram(h, plan)).toBe(true); return plan;
};

describe("rides, endurance plan and strength program launch", () => {
  it("from a saved cycling day: paused, resumed, finished with figures, corrected and kept after reload", async () => {
    const plan = makeEndurancePlan(DAY, "ride", null); saveEndurancePlan(h, plan);
    await openLane3Train(); await tap("Endurance plan"); await tap("Cycling");
    await tap(`Start ride: easy ride, ${dayText(`${plan.sessions[0].date}T12:00:00Z`, "UTC")}`);
    await button("Finish ride"); await wait(10); expect(elapsed()).toBe("10:00");
    await tap("Pause"); await button("Resume"); await wait(15); expect(elapsed()).toBe("10:00");
    await tap("Resume"); await button("Pause"); await wait(35); expect(elapsed()).toBe("30:00");
    await tap("km"); type(DIST, "12.5"); type(EFFORT, "11"); expect(await isDisabled("Finish ride")).toBe(true);
    type(EFFORT, "6"); expect((await card("Easy ride")).textContent).not.toMatch(/\brun\b/i);
    await tap("Finish ride"); await sees("You can correct the ride afterwards, but not continue it.");
    await confirm("Finish"); await button("Correct details"); await sees(SAVED); await reopenLane3();
    const entries = await held(); expect(entries).toHaveLength(1);
    expect(entries[0].session).toMatchObject({ kind: "ride", status: "finished", sets: [],
      details: { title: "Easy ride", distanceM: 12500, rpe: 6 } });
    expect(entries[0].session.pauses).toMatchObject([{ endedAt: expect.any(String) }]);
    expect(db.sessions(USER_ID)).toMatchObject([{ kind: "ride", status: "finished" }]);
    await tap(/Easy ride.*Ride, .* 12\.5 km · 25 km\/h$/); await button("Correct details");
    expect(["Active time", "Paused", "Distance", "Average speed", "Effort"].map(recorded)).toEqual(["30 min", "5 min", "12.5 km", "25 km/h", "6 of 10"]);
    await tap("Correct details"); expect(inputVal(DIST)).toBe("12.5"); type(DIST, "13"); await tap("Save details");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ modality: "endurance", distance_m: 13000 }]));
    expect([(await live()).details.distanceM, readEndurancePlan(h, "ride")]).toEqual([13000, plan]);
  });
  it("from Train now with no signal: one live session, kept through a reload and sent later", async () => {
    await openLane3Train(); await sees(HINT); await signal("offline");
    const start = await button("Start ride"); start.click(); start.click();
    await button("Finish ride"); expect(await held()).toHaveLength(1);
    await wait(20); await reopenLane3(); await button("Finish ride"); expect(elapsed()).toBe("20:00");
    for (const n of ["Start ride", "Log ride", "Start lift"]) noBtn(n);
    await tap("Finish ride"); await confirm("Finish"); await button("Correct details");
    expect(db.sessions(USER_ID)).toEqual([]); await signal("online");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ kind: "ride", status: "finished" }]));
  });
  it("keeps the distance and the effort typed so far through a reload, and records them at the finish", async () => {
    await openLane3Train(); await tap("Start ride"); await sees(SAVED); await wait(10);
    await tap("km"); type(DIST, "12.5"); type(EFFORT, "6"); await reopenLane3(); await button("Finish ride");
    expect([inputVal(DIST), inputVal(EFFORT)]).toEqual(["12.5", "6"]);
    await tap("Finish ride"); await confirm("Finish"); await button("Correct details");
    expect((await live()).details).toMatchObject({ distanceM: 12500, rpe: 6 });
  });
  it("keeps what was typed on a ride with its account and that ride", () => {
    const typed: RunDraft = { unit: "km", distance: { text: "12.5", baseRev: 1, before: "", beforeUnit: "km" }, effort: { text: "6", baseRev: 1 } };
    keepRunDraft(h, "ride-1", typed); expect([readRunDraft(h, "ride-1"), readRunDraft(h, "ride-2")]).toEqual([typed, null]);
    const other = bindAccount(OTHER_USER); expect(readRunDraft(other, "ride-1")).toBeNull();
    keepRunDraft(h, "ride-1", { ...typed, effort: null }); expect(readRunDraft(bindAccount(USER_ID), "ride-1")).toEqual(typed); // The account that has left writes nothing.
  });
  it.each([["", false], [", also after a reload", true]])("never replaces an effort another device gave after this one was typed%s", async (_, reload) => {
    await openLane3Train(); await tap("Start ride"); await sees(SAVED);
    await wait(10); type(EFFORT, "4"); const s = await live();
    await elsewhere(s.id, { type: "details", opId: crypto.randomUUID(), at: new Date().toISOString(),
      baseRev: s.detailsRev, patch: { rpe: 8 } });
    if (reload) { await reopenLane3(); await sees(SAVED); }
    await tap("Finish ride"); await confirm("Finish");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ status: "finished", rpe: 8 }]));
  });
  it("after a reload a newer effort from another device shows, and what is typed over it is recorded", async () => {
    await openLane3Train(); await tap("Start ride"); await sees(SAVED); await wait(10); type(EFFORT, "4"); const s = await live();
    await elsewhere(s.id, { type: "details", opId: crypto.randomUUID(), at: new Date().toISOString(), baseRev: s.detailsRev, patch: { rpe: 8 } });
    await reopenLane3(); await waitFor(() => expect(inputVal(EFFORT)).toBe("8")); type(EFFORT, "5");
    await tap("Finish ride"); await confirm("Finish");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ status: "finished", rpe: 5 }]));
  });
  it("logged by hand: says ride throughout, gives the keyboard back, and is listed as a ride", async () => {
    await openLane3Train(); await tap("Log ride"); await sees("Log a ride"); await sees(HINT);
    await tap("Save ride"); await sees("Enter how long the ride took.");
    await tap("Cancel"); await waitFor(() => expect(document.activeElement?.textContent).toBe("Log ride"));
    await tap("Log ride"); await tap("mi"); type(DIST, "10"); type("Minutes", "40"); type(EFFORT, "5");
    await tap("Save ride");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ modality: "endurance", distance_m: 16093.44, rpe: 5 }]));
    expect(db.sessions(USER_ID)).toMatchObject([{ kind: "ride", status: "finished" }]); await button(/^Ride/);
  });
  it("shows the pace of a run in its review and in the list, also on a phone that has only the account's row, and none without a distance", async () => {
    const logRun = async (km: string, minutes: string, seconds: string) => {
      await tap("Log run"); await tap("km"); if (km) type(DIST, km); type("Minutes", minutes); type("Seconds", seconds); await tap("Save run"); await button("Log run");
    };
    await openLane3Train(); await logRun("50", "27", "30"); await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1));
    await tap(/^Run.* 50 km$/); await button("Correct details"); expect(recorded("Distance")).toBe("50 km"); expect(screen.queryByText("Average pace")).toBeNull(); // A slip: nobody runs that fast.
    await tap("Correct details"); type(DIST, "5"); await tap("Save details"); await waitFor(() => expect(recorded("Average pace")).toBe("5:30 per km"));
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 5000 }]));
    await reopenLane3("tablet"); rememberTrainingPrefs(h, { distanceUnit: "km" }); await button(/^Run.* 5 km · 5:30 per km$/);
    await logRun("", "30", "0"); await button(/^Run((?!km).)*$/);
  });
  it("keeps future paces, date changes and the ride plan through a logged run outlier and a cold start", async () => {
    await openLane3Train(); const plan = makeEndurancePlan("2027-03-08", "run", 360);
    const edited = toggleEasier(moveLongRun(plan, plan.sessions[2].id, "2027-03-14")!, plan.sessions[1].id);
    expect([edited.sessions[1].easier, edited.sessions[2].date, saveEndurancePlan(h, edited)]).toEqual([true, "2027-03-14", true]);
    const cycling = makeEndurancePlan("2027-03-11", "ride", null);
    const rides = toggleEasier(moveLongRun(cycling, cycling.sessions[2].id, "2027-03-17")!, cycling.sessions[2].id);
    expect(saveEndurancePlan(h, rides)).toBe(true);
    await tap("Log run"); await tap("km"); type(DIST, "1");
    const mins = within(screen.getByRole("group", { name: "Time it took" })).getByLabelText("Minutes");
    fireEvent.change(mins, { target: { value: "20" } }); await tap("Save run");
    await waitFor(() => expect(db.workouts(USER_ID)).toHaveLength(1)); expect(db.workouts(USER_ID)[0].distance_m).toBe(1000);
    await reopenLane3(); await tap("Endurance plan");
    expect(await screen.findByText(/Reference pace 6:00 per km/)).toBeDefined();
    await tap("Week 2"); expect(await screen.findByText("Your reference pace, 6:00 per km")).toBeDefined();
    await tap("Cycling"); await tap("Week 1");
    expect((await screen.findByText("Easier long ride")).closest("li")?.textContent).toContain("Wed, Mar 17");
    expect([readEndurancePlan(h, "run"), readEndurancePlan(h, "run")?.paceSecondsPerKm]).toEqual([edited, 360]);
    expect(readEndurancePlan(h, "ride")).toEqual(rides);
  });
  it("starts a saved dumbbell day offline and keeps its original movements across a plan edit and reload", async () => {
    await openLane3Train(); const account = defaultStore(); const trainingWeekdays = [1, 3, 4, 5];
    Object.assign(account.settings, { sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60,
      activityLevel: "moderate", goal: "recomp", trainingWeekdays });
    account.settings.activeTargetProfile = deriveTargetRevision({
      settings: account.settings, latestWeighInKg: 60, today: "2027-03-09", trainingWeekdays });
    const original = JSON.stringify(account); expect(writeAccountItem(h, "store", original)).toBe(true);
    const plan = await openSavedProg("dumbbells"); await reopenLane3(); await signal("offline"); await tap("Strength program");
    const [first] = plan.days; const swapped = swapExercise(plan, 0, 0);
    await tap("Change movements"); await tap(`Swap ${first.exercises[0]} in ${first.name}`);
    await button(`Swap ${swapped.days[0].exercises[0]} in ${first.name}`); await tap("Decline changes");
    expect([readProgram(h), readAccountItem(h, "store")]).toEqual([plan, original]);
    await tap(`Start ${first.name}`); await button("Finish lift"); expect(saveProgram(h, swapped)).toBe(true);
    await reopenLane3(); await button("Finish lift"); const entries = await held();
    expect([entries.length, entries[0].session.sets.map((s) => s.exercise)]).toEqual([1, first.exercises]);
    expect(readProgram(h)?.days[0].exercises).not.toEqual(first.exercises);
    expect(readAccountItem(h, "store")).toBe(original); noBtn("Strength program");
  });
  it("starts a bodyweight day with bodyweight seeded sets in order", async () => {
    await openLane3Train(); const plan = await openSavedProg("bodyweight");
    await tap("Strength program"); await tap(`Start ${plan.days[0].name}`); await button("Finish lift");
    await waitFor(async () => {
      const got = (await live()).sets.map((s) => ({
        exercise: s.exercise, bodyweight: s.bodyweight, done: s.done, load: s.load, reps: s.reps,
      }));
      expect(got).toEqual(plan.days[0].exercises.map((exercise) => (
        { exercise, bodyweight: true, done: false, load: null, reps: null }
      )));
    });
  });
  it("keeps an unsaved preview when the run form is cancelled", async () => {
    await openLane3Train(); await tap("Strength program"); await tap("2 days a week"); await tap("Preview plan");
    const plan = generateProgram(2, "dumbbells"); const [day] = plan.days;
    await tap(`Swap ${day.exercises[0]} in ${day.name}`); await tap("Log run"); noBtn("Save to this device");
    await tap("Cancel"); await button(`Swap ${swapExercise(plan, 0, 0).days[0].exercises[0]} in ${day.name}`);
    expect(readProgram(h)).toBeNull();
  });
});
