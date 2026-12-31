// @vitest-environment jsdom
/** JADOS 05a: clock/DST changes, focus, saved week, watch-import linking, manual runs and session review. Synthetic data only. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { getSessionImportLink, linkSessionImport } from "@/lib/server/training-import-links";
import { listWorkouts } from "@/lib/server/workouts";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import { addSet, at, button, clock, confirm, DAY, db, discardHere, DIST, editSet, EFFORT, elapsed, finishedLift, finishLift, h, held, inputVal, lift, liquid, live, net, noBtn, noText, onOther, openRow, openTrain, OTHER_USER, record, recorded, reopen, restLeft, runForm, SAVED, seedSession, sees, setUp, signal, tap, tapSession, type, until, USER_ID, wait, waitWorkouts } from "./_harness";

setUp({ ny: true });

describe("clock set back, DST and focus", () => {
  it("rest is never longer than set, and active time never runs backwards", async () => {
    await lift(); await wait(10); await tap("Complete set 1");
    expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);
    await wait(5); expect([elapsed(), await restLeft()]).toEqual(["10:00", "1:30"]);
    await wait(7); expect(elapsed()).toBe("10:00"); await wait(12); expect(elapsed()).toBe("12:00");
  });
  it("adds 30 seconds of rest to what is shown", async () => {
    await lift(); await wait(10); await tap("Complete set 1"); await restLeft();
    await wait(5); await tap("+30 s, add 30 seconds of rest");
    await waitFor(async () => expect(await restLeft()).toBe("2:00"));
    expect((await live()).rest).toMatchObject({ seconds: 120 });
  });
  it("a later start given on another device still shows as less time", async () => {
    await lift(); await sees(SAVED); await wait(10); expect(elapsed()).toBe("10:00");
    await onOther((await live()).id, { type: "details", baseRev: 1, patch: { startedAt: at(4).toISOString() } }, 10);
    await wait(10); await waitFor(() => expect(elapsed()).toBe("6:00"));
  });
  it("spring: an hour that does not exist is not training time", async () => {
    clock(until("2027-03-14T06:30:00Z")); await lift();
    await wait(until("2027-03-14T07:30:00Z")); expect(elapsed()).toBe("1:00:00");
    await tap("Complete set 1"); expect(await restLeft()).toBe("1:30");
    await reopen(); expect([elapsed(), await restLeft()]).toEqual(["1:00:00", "1:30"]);
    await finishLift(until("2027-03-14T07:30:00Z"));
    expect([recorded("Time"), recorded("Active time")]).toEqual(["1:30 AM to 3:30 AM", "1 h"]);
  });
  it("autumn: the hour that comes twice counts twice, and a rest across it keeps its length", async () => {
    clock(until("2027-11-07T05:59:30Z")); await lift(); await tap("Complete set 1"); await restLeft();
    await wait(until("2027-11-07T06:00:30Z")); expect([elapsed(), await restLeft()]).toEqual(["1:00", "0:30"]);
  });
  it("focus enters the run form on open, returns on close, on save after its finish, never on first visit", async () => {
    await openTrain(); await button("Log run"); expect(document.activeElement).toBe(document.body);
    await tap("Log run"); const heading = await screen.findByRole("heading", { name: "Log a run" });
    await waitFor(() => expect(heading.contains(document.activeElement)).toBe(true));
    await tap("Cancel"); await waitFor(() => expect(document.activeElement?.textContent).toBe("Log run"));
    await tap("Log run"); await button("Save run"); type("Minutes", "30"); await tap("Save run");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("That's in the bank"));
    await tap("Done"); await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Start this program/));
  });
});

describe("saved training week", () => {
  const plan = (start: string) => writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start, count: 3, name: "Upper body" }));
  it("starts a saved week day under its name, keeping plain Start lift unnamed", async () => {
    plan("2027-03-01"); await openTrain(); await tap("Start Upper body"); await sees("Upper body");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ title: "Upper body", kind: "lift" }]));
    await discardHere("Discard lift"); await tap("Start lift"); await button("Finish lift");
    expect((await held()).find((e) => e.session.status === "active")?.session.details.title).toBeNull();
  });
  it.each([["between training days", "2027-03-02"], ["finished 4-week plan", "2027-01-25"], ["not begun", "2027-03-11"]])(
    "%s offers no plan", async (_, start) => { plan(start); await openTrain(); await button("Start lift"); noBtn(/^(Start|Do) .*Upper body/); expect(screen.queryByRole("article", { name: "Today, Upper body" })).toBeNull(); });
});

describe("manual runs (including DST jump and double hour)", () => {
  it.each([
    ["spring jump keeps real length", "2027-03-14T16:00:00Z", null, [], [["Minutes", "45"], ["Ended at", "03:15"]],
      { start_time: "2027-03-14T06:30:00.000Z", end_time: "2027-03-14T07:15:00.000Z" }, null],
    ["double hour default offer", "2027-11-07T06:30:20Z", "01:30", [], [["Minutes", "10"]],
      { end_time: "2027-11-07T06:30:00.000Z" }, null],
    ["double hour last occurrence", "2027-11-07T06:30:20Z", "01:30", [], [["Minutes", "10"], ["Ended at", "01:15"]],
      { end_time: "2027-11-07T06:15:00.000Z" }, null],
    ["double hour first occurrence", "2027-11-07T06:30:20Z", "01:30", [], [["Minutes", "10"], ["Ended at", "01:45"]],
      { end_time: "2027-11-07T05:45:00.000Z" }, null],
    ["earlier today with distance/length/end", null, null, ["km"],
      [[DIST, "5,2"], ["Minutes", "28"], ["Seconds", "30"], ["Ended at", "09:15"]],
      { modality: "endurance", distance_m: 5200, rpe: null, active_kcal: null,
        start_time: "2027-03-10T13:46:30.000Z", end_time: "2027-03-10T14:15:00.000Z", tz: "America/New_York" },
      ["5.2 km", "28 min 30 s", "Unknown", "Unknown"]],
    ["miles stored accurately and unit remembered", null, null, ["mi"], [[DIST, "3.1"], ["Minutes", "30"]],
      { distance_m: 4988.97 }, null],
    ["only length keeps distance unknown", null, null, [], [["Minutes", "30"]], { distance_m: null }, ["Unknown"]],
    ["yesterday evening", null, null, ["Yesterday"], [["Hours", "1"], ["Ended at", "19:00"]],
      { start_time: "2027-03-09T23:00:00.000Z", end_time: "2027-03-10T00:00:00.000Z" }, null],
  ] as const)("%s", async (_, atIso, defEnd, taps, fields, expected, review) => {
    if (atIso) clock(until(atIso));
    await runForm(); if (defEnd) expect(inputVal("Ended at")).toBe(defEnd);
    for (const btn of taps) await tap(btn); for (const [label, val] of fields) type(label, val);
    await tap("Save run"); await waitWorkouts(); expect(db.workouts(USER_ID)[0]).toMatchObject(expected);
    if (review) {
      await waitFor(() => expect(recorded("Distance")).toBe(review[0]));
      if (review.length > 1) expect(["Active time", "Effort", "Active energy"].map(recorded)).toEqual(review.slice(1));
    }
    if ((taps as readonly string[]).includes("mi")) {
      await reopen(); await tap("Log run"); expect((await button("mi")).getAttribute("aria-pressed")).toBe("true");
    }
  });
  it.each([
    ["Yesterday stays the day that was picked", ["Yesterday"], "19:00", "Date, 9 Mar 2027", "2027-03-10T00:00:00.000Z"],
    ["the day it was opened on is Yesterday from then on", [], "", "Yesterday", "2027-03-11T04:50:00.000Z"],
    ["a time typed then is of the new day", [], "00:05", "Yesterday", "2027-03-11T05:05:00.000Z"],
    ["Today can be picked again", ["", "Today"], "00:05", "Today", "2027-03-11T05:05:00.000Z"],
  ])("a form that stays open past midnight: %s", async (_, taps, ended, shown, stored) => {
    clock(until("2027-03-11T04:50:00Z")); await runForm(); if (taps[0]) await tap(taps[0]);
    clock(until("2027-03-11T05:10:00Z")); act(() => { window.dispatchEvent(new Event("focus")); }); if (taps[1]) await tap(taps[1]);
    if (shown.startsWith("Date")) { await button(shown); expect(["Today", "Yesterday"].map((n) => screen.getByRole("button", { name: n }).getAttribute("aria-pressed"))).toEqual(["false", "false"]); }
    else expect(screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent)).toContain(shown);
    type("Minutes", "5"); if (ended) type("Ended at", ended); await tap("Save run"); await waitWorkouts();
    expect(db.workouts(USER_ID)[0]).toMatchObject({ end_time: stored });
  });
  it.each([["run", "Wed, Feb 10, 9:15 PM", 0], ["ride", "Mon, Feb 8, 6:30 PM", 1]] as const)("takes a %s of any of the last 30 days, and shows it on its own day", async (kind, when, back) => {
    const day = back ? "Monday 8 February 2027" : "Wednesday 10 February 2027", ended = back ? "19:00" : "21:45", open = async () => { await tap(/^Date, /); return within(await screen.findByRole("dialog")); };
    await openTrain(); await tap(`Log ${kind}`); await button(`Save ${kind}`); type("Minutes", "30"); type("Ended at", ended);
    const sheet = await open(), off = (name: string) => (sheet.getByRole("button", { name }) as HTMLButtonElement).disabled;
    expect([off("Thursday 11 March 2027"), off("Wednesday 10 March 2027, today"), off("Next month")]).toEqual([true, false, true]);
    fireEvent.click(sheet.getByRole("button", { name: "Previous month" })); await sheet.findByRole("button", { name: day });
    expect([off("Sunday 7 February 2027"), off("Monday 8 February 2027"), off("Previous month")]).toEqual([true, false, true]);
    fireEvent.click(sheet.getByRole("button", { name: day })); fireEvent.click(sheet.getByRole("button", { name: "Done" })); await button(back ? "Date, 8 Feb 2027" : "Date, 10 Feb 2027");
    await tap(`Save ${kind}`); await waitWorkouts(); const end = back ? "2027-02-09T00:00:00.000Z" : "2027-02-11T02:45:00.000Z";
    expect(db.workouts(USER_ID)[0]).toMatchObject({ end_time: end, start_time: new Date(Date.parse(end) - 30 * 60_000).toISOString(), tz: "America/New_York" });
    await openRow("History"); await sees(`${kind === "run" ? "Run" : "Ride"}, ${when}`); await waitFor(() => noText("Not sent yet")); await reopen("tablet"); await tapSession(new RegExp(when)); await button("Correct details"); expect(recorded("Active time")).toBe("30 min");
  });
  it("a run on a treadmill says so where it was logged and where it was timed, also after a reload", async () => {
    await runForm(); type("Minutes", "30"); await tap("On a treadmill"); await tap("Save run"); await waitFor(() => expect(recorded("Notes")).toBe("On a treadmill")); await waitWorkouts();
    expect(db.workouts(USER_ID)).toMatchObject([{ notes: "On a treadmill", title: null }]); await tap("Done");
    await tap("Start run"); await tap("km"); type(DIST, "5"); await tap("On a treadmill"); await sees(SAVED); await wait(25); await reopen();
    expect((await button("On a treadmill")).getAttribute("aria-pressed")).toBe("true"); expect(inputVal(DIST)).toBe("5");
    await tap("Finish run"); await confirm("Finish"); await waitWorkouts(2); expect(db.sessions(USER_ID).at(-1)).toMatchObject({ kind: "run", status: "finished", notes: "On a treadmill", distance_m: 5000 });
    await tap("Done"); await tap("Start run"); await tap("On a treadmill"); await tap("On a treadmill"); await wait(40); await tap("Finish run"); await confirm("Finish"); await waitWorkouts(3); expect(db.sessions(USER_ID).at(-1)).toMatchObject({ notes: null });
    await tap("Done"); await tap("Log ride"); await button("Save ride"); noBtn("On a treadmill");
  });
  it("refuses no length, future time, and >1 day in words without storing", async () => {
    await runForm(); await tap("Save run"); await sees("Enter how long the run took.");
    type("Minutes", "30"); type("Ended at", "23:00"); await tap("Save run"); await sees("That end time has not come yet.");
    type("Hours", "24"); await tap("Save run"); await sees("A run can be one day at most."); expect(await held()).toEqual([]);
  });
  it("keeps offline run, marks it, and sends later", async () => {
    await openTrain(); await signal("offline"); await tap("Log run"); type("Minutes", "30");
    await tap("Save run"); await tap("Done"); await openRow("History"); await sees("Not sent yet"); expect(db.sessions(USER_ID)).toEqual([]);
    await signal("online"); await waitWorkouts(); await waitFor(() => noText("Not sent yet"));
  });
});

describe("finished lift review and watch-import linking", () => {
  const imp = (user: string, vendorId: string, modality: "hiit" | "endurance" | "recovery", kcal: number, s: number, e: number) =>
    db.importWorkout(user, { vendorId, modality, activeKcal: kcal,
      start: at(s).toISOString(), end: at(e).toISOString(), tz: "America/New_York" });
  it("a correction in the hour that comes twice stays in the hour it was in", async () => {
    clock(until("2027-11-07T04:30:00Z")); await lift(); await tap("Complete set 1"); await finishLift(until("2027-11-07T05:20:00Z"));
    await tap("Correct details"); type("Ended at", "01:25"); clock(until("2027-11-07T15:00:00Z")); await tap("Save details");
    await waitFor(() => expect(recorded("Active time")).toBe("55 min"));
  });
  it.each(["Correct details", "Finish at this time"])("an end that only fits the second of the two hours is taken there: %s", async (way) => {
    clock(until("2027-11-07T05:50:00Z")); await lift(); clock(until("2027-11-07T05:52:00Z")); await tap("Complete set 1"); await button("Complete set 2");
    if (way === "Correct details") {
      await finishLift(until("2027-11-07T05:55:00Z")); clock(until("2027-11-07T15:00:00Z")); await tap(way); type("Ended at", "01:25"); await tap("Save details");
    } else { await wait(until("2027-11-08T06:30:00Z")); await sees(/open for more than a day/); type("Time it ended", "01:25"); await tap(way); }
    await waitFor(() => expect(recorded("Active time")).toBe("35 min"));
  });
  it("a lift left open since that hour offers its last set's own moment", async () => {
    clock(until("2027-11-07T04:30:00Z")); await lift(); clock(until("2027-11-07T05:20:00Z")); await tap("Complete set 1"); await button("Complete set 2");
    await wait(until("2027-11-08T06:00:00Z")); await sees(/open for more than a day/); expect(inputVal("Time it ended")).toBe("01:20");
    await tap("Finish at this time"); await button("Correct details"); expect(recorded("Active time")).toBe("50 min");
  });
  it.each([
    ["shows recorded figures with unknown values honest", async () => {
      expect(["Active time", "Sets done", "Effort", "Active energy"].map(recorded)).toEqual(["45 min", "1", "Unknown", "Unknown"]);
      await sees("60 lb, 5 reps"); noText(/\b0 kcal/);
      await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ modality: "strength", active_kcal: null, rpe: null }]));
    }],
    ["stores details correction and sends only changed fields", async () => {
      await tap("Correct details"); type(EFFORT, "7"); type("Ended at", "13:40"); await tap("Save details");
      await waitFor(() => expect(recorded("Effort")).toBe("7 of 10")); expect(recorded("Active time")).toBe("40 min");
      await waitFor(() => expect(db.workouts(USER_ID)[0]).toMatchObject({ rpe: 7, end_time: "2027-03-10T18:40:00.000Z" }));
      const lastOp = (await live()).history.at(-1)?.op as { type: string; patch: object };
      expect(lastOp).toMatchObject({ type: "details", patch: { rpe: 7, endedAt: "2027-03-10T18:40:00.000Z" } });
      expect(Object.keys(lastOp.patch)).toEqual(["rpe", "endedAt"]);
    }],
    ["refuses an end before the start in words", async () => {
      await tap("Correct details"); type("Ended at", "12:00"); await tap("Save details");
      await sees(/The end has to be after the start/); expect(recorded("Active time")).toBe("45 min");
    }],
    ["lets a set be corrected after finish", async () => {
      await tap("Correct Set 1 of Squat"); await editSet("Weight", "65"); await sees("65 lb, 5 reps");
      await waitFor(() => expect(db.sessions(USER_ID)[0].sets).toMatchObject([{ load: 65 }]));
    }],
    ["lists after restart and explains offline open failure", async () => {
      await sees(SAVED); await reopen("tablet"); await openRow("History"); await button(/Lift.*Mar 10/);
      await signal("offline"); await tapSession(/Lift.*Mar 10/); await sees(/can't be opened without a connection/);
      await signal("online"); await tapSession(/Lift.*Mar 10/); await sees("60 lb, 5 reps"); await tap("Close");
      await button("Start lift"); expect(net.requests.some((r) => /^GET \/api\/training\/sessions\/.+/.test(r))).toBe(true);
    }],
  ])("%s", async (_, run) => { await lift(); await addSet(); await finishLift(45, /1 set is done/); await run(); });
  it("a lift left open for more than a day asks when it really ended", async () => {
    await lift(); await tap("Complete set 1"); await button("Complete set 2");
    clock(60 * 30); await reopen(); await sees(/open for more than a day/); noBtn("Finish lift");
    type("Time it ended", "14:00"); await tap("Finish at this time"); await button("Correct details");
    expect(recorded("Active time")).toBe("1 h");
  });
  it("a lift left open offers the time of the set done last, whatever its place in the plan", async () => {
    await seedSession("lift", () => ["Squat", "Row"].map((exercise) => ({ type: "set_add" as const, setId: crypto.randomUUID(), exercise, at: at(0).toISOString() })));
    const { id, sets: [squat, row] } = await live(); const done = (s: typeof squat, min: number) => record(id, { type: "set_complete", setId: s.id, baseRev: s.rev, at: at(min).toISOString() });
    clock(20); await done(row, 20); clock(40); await done(squat, 40);
    clock(60 * 30); await openTrain(); await sees(/open for more than a day/); expect(inputVal("Time it ended")).toBe("13:40");
  });
  it("lists same-account unlinked imports within a day; link counts once and unlink brings it back", async () => {
    imp(USER_ID, "WK-WATCH-1", "hiit", 310, 0, 50); imp(USER_ID, "WK-TOO-FAR", "endurance", 400, -48 * 60, -47 * 60);
    imp(OTHER_USER, "WK-OTHER", "recovery", 150, 0, 30); await finishedLift(45, true);
    await waitFor(() => expect(db.sessions(USER_ID)[0]?.status).toBe("finished"));
    const count = () => listWorkouts(db.client(USER_ID), USER_ID, DAY, DAY);
    expect(summarizeWorkouts(await count()).sessions).toBe(2);
    await tap("Link a watch workout"); await sees("Intervals · 50 min"); await sees("1:00 PM");
    noText(/Cardio/); noText(/Mobility/); await tap("Link Intervals, 50 min, 1:00 PM");
    await sees("Linked watch workout"); await button("Unlink"); const linked = await count();
    expect(summarizeWorkouts(linked)).toMatchObject({ sessions: 1, minutes: 50, kcal: 310 });
    expect(liquid(linked, DAY).exercise).toMatchObject({ sessions: 1, minutes: 50, addedKcal: 310 });
    await reopen("tablet"); await tapSession(/Lift.*Mar 10/); await sees("Linked watch workout");
    await tap("Unlink"); await button("Link a watch workout"); expect(summarizeWorkouts(await count()).sessions).toBe(2);
    await tap("Link a watch workout"); await sees("Intervals · 50 min");
  });
  it("names the average heart rate of a watch workout, and of the one that is linked", async () => {
    const id = imp(USER_ID, "WK-HEART", "endurance", 310, 0, 50); db.workouts(USER_ID).find((w) => w.id === id)!.avg_hr_bpm = 131.6;
    await finishedLift(45, true); await tap("Link a watch workout"); await sees("Cardio · 50 min · 132 bpm on average");
    await tap("Link Cardio, 50 min, 1:00 PM"); await sees("Linked watch workout"); await sees("Cardio · 50 min · 132 bpm on average");
  });
  it("a list of watch workouts that arrives after the link does not take the link away again", async () => {
    imp(USER_ID, "WK-SLOW", "hiit", 310, 0, 50); await finishedLift(45, true);
    await tap("Link a watch workout"); await sees("Intervals · 50 min"); await tap("Link a watch workout"); await waitFor(() => noBtn(/^Link Intervals/));
    let answer = () => {}; net.inTransit = () => new Promise<void>((resolve) => { answer = resolve; });
    await tap("Link a watch workout"); await tap("Link Intervals, 50 min, 1:00 PM"); await sees("Linked watch workout");
    answer(); await act(() => new Promise((r) => setTimeout(r, 50))); await sees("Linked watch workout"); noBtn("Link a watch workout");
  });
  it("a list that arrives after a refused link still shows what another device linked", async () => {
    imp(USER_ID, "WK-ONE", "hiit", 310, 0, 50); imp(USER_ID, "WK-TWO", "endurance", 200, 0, 40); await finishedLift(45, true);
    await waitFor(() => expect(db.sessions(USER_ID)[0]?.status).toBe("finished"));
    await tap("Link a watch workout"); await sees("Intervals · 50 min"); await tap("Link a watch workout"); await waitFor(() => noBtn(/^Link Intervals/));
    const id = String(db.sessions(USER_ID)[0].id), theirs = db.client(USER_ID), { candidates } = await getSessionImportLink(theirs, USER_ID, id);
    await linkSessionImport(theirs, USER_ID, id, candidates.find((c) => c.modality === "hiit")!.id, "11111111-1111-4111-8111-111111111111");
    let answer = () => {}; net.inTransit = () => new Promise<void>((resolve) => { answer = resolve; });
    await tap("Link a watch workout"); await tap(/^Link Cardio/); await sees(/already linked/); answer(); await sees("Linked watch workout"); await button("Unlink");
  });
  it("offline import-link says it needs a connection and never queues anything", async () => {
    imp(USER_ID, "WK-OFFLINE", "hiit", 310, 0, 50); await finishedLift(45, true); await button("Link a watch workout");
    await signal("offline"); await tap("Link a watch workout"); await sees(/needs a connection/i);
    noBtn(/^Link (?!a watch)/); await waitFor(async () => expect((await held())[0].sync).toBe("synced"));
  });
});
