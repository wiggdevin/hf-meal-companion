// @vitest-environment jsdom
/** JADOS 05a: live lift, rest/pause clocks, stale copies, unreadable account copies and orphans. Synthetic data only. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { addSet, at, button, chooseExercise, clock, confirm, db, discardHere, DIST, editSet, EFFORT, elapsed, figures, finishedLift, finishLift, gone, held, inputVal, lift, live, lose, net, noBtn, noText, onOther, openBehind, openLiftWithSet, openRow, openTrain, record, recorded, removeHere, reopen, restLeft, SAVED, seedRun, seedSession, sees, sets, setUp, signal, spoil, STALE, sync, tap, tapSession, type, USER_ID, wait, waitDiscarded } from "./_harness";

setUp({ quiet: true });
const liftRest = async () => { await lift(); await tap("Complete set 1"); await restLeft(); };
const offlineSet1 = async (min?: number) => {
  await lift(); await sees(SAVED); const { id } = await live();
  await signal("offline"); if (min) clock(min); await addSet(); return id;
};

describe("live lift, sets, rest and pause", () => {
  it("one tap starts a lift, shows it and sends it", async () => {
    await openTrain(); await tap("Start lift"); await button("Finish lift");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees(SAVED); expect((await live()).status).toBe("active");
  });
  it("with nothing recorded and no plan one program is one tap away, and a lift, a run or a ride under More", async () => {
    await openTrain(); await button("Log run");
    expect(screen.getAllByRole("button", { name: /^Start/ }).map((b) => b.textContent?.replace(/Done$/, ""))).toEqual(["Start this program", "Start lift", "Start run", "Start ride"]);
  });
  it("records set figures, starts rest and offers next number", async () => {
    await lift(); await figures("62.5", "5"); fireEvent.click(screen.getByRole("button", { name: "kg" }));
    await tap("Complete set 1"); await button("Complete set 2");
    expect(await restLeft()).toBe("1:30"); await sees("62.5 kg, 5 reps");
    expect(await sets()).toMatchObject([{ exercise: "Squat", load: 62.5, unit: "kg", reps: 5, rpe: null, done: true }]);
    clock(3); await tap("Complete set 2"); await button("Complete set 3");
    expect((await sets()).map((s) => [s.load, s.reps, s.done])).toEqual([[62.5, 5, true], [62.5, 5, true]]);
  });
  it("two taps within a second are one set", async () => {
    await lift(); const complete = await button("Complete set 1"); fireEvent.click(complete); fireEvent.click(complete);
    await button("Complete set 2"); await sync(); expect(await sets()).toHaveLength(1);
  });
  it("empty figure is unknown (not 0); unreadable figure disables tap", async () => {
    await lift(); type("Weight", "1,000"); await sees(/Enter a number from 0/);
    expect((await button("Complete set 1")).hasAttribute("disabled")).toBe(true);
    type("Weight", ""); await tap("Complete set 1"); await sees("load unknown, reps unknown");
    expect((await sets())[0]).toMatchObject({ load: null, unit: null, reps: null, rpe: null, done: true });
  });
  it.each([
    ["one-sided bodyweight sets count per side", "Split squat", async () => {
      await tap("Left"); await tap("Bodyweight"); type("Reps", "8");
      await tap("Complete set 1, left"); await button("Complete set 1, right");
      clock(1); await tap("Complete set 1, right"); await button("Complete set 2, left");
      const got = (await sets()).map((s) => [s.side, s.bodyweight, s.load, s.reps]);
      expect(got).toEqual([["left", true, null, 8], ["right", true, null, 8]]);
      expect(screen.getAllByText("bodyweight, 8 reps")).toHaveLength(2);
    }],
    ["assisted bodyweight is negative and read as help", "Pull-up", async () => {
      await tap("Assisted"); type("Weight of the help", "20"); await tap("Complete set 1");
      await sees(/^bodyweight with 20 lb of help/); expect((await sets())[0]).toMatchObject({ load: -20, bodyweight: true });
    }],
  ])("%s", async (_, ex, run) => { await lift(ex); await tap("Bodyweight, sides and rest"); await run(); });
  it("a set added for later stays open until its own tap", async () => {
    await lift(); await figures("60", "5"); await tap("Add for later");
    await sees("Not done"); noText("Rest left"); clock(1);
    await tap("Complete Set 1 of Squat"); await gone("Not done"); expect(await restLeft()).toBe("1:30");
  });
  it("reload in rest keeps set and real time left; unsaved figures survive reload", async () => {
    await lift(); await figures("72.5", "4"); await reopen(); await button("Complete set 1");
    expect([inputVal("Weight"), inputVal("Reps"), await sets()]).toEqual(["72.5", "4", []]);
    await addSet(); clock(0.75); await reopen(); await button("Complete set 2");
    expect([await restLeft(), elapsed(), inputVal("Weight")]).toEqual(["0:45", "0:45", "60"]);
  });
  it.each([
    ["locked past rest says rest is over", async () => {
      expect(await restLeft()).toBe("1:30"); await wait(20); expect(await restLeft()).toBe("0:00");
      expect([screen.getByText("Rest is over.").getAttribute("role"), elapsed()]).toEqual(["status", "20:00"]);
    }],
    ["+30 s adds time and Skip rest clears it", async () => {
      await wait(1); await tap("+30 s, add 30 seconds of rest");
      await waitFor(async () => expect(await restLeft()).toBe("1:00"));
      await tap("Skip rest"); await gone("Rest left"); expect((await live()).rest).toBeNull();
    }],
    ["both clocks stay outside live regions", () => {
      for (const timer of screen.getAllByRole("timer")) expect(timer.closest("[aria-live],[role=status],[role=alert]")).toBeNull();
    }],
  ])("%s", async (_, run) => { await liftRest(); await run(); });
  it("paused time is not active time across reload", async () => {
    await lift(); await wait(10); await tap("Pause"); await button("Resume");
    await wait(25); expect(elapsed()).toBe("10:00"); await sees("Resume the lift to record the next set.");
    await reopen(); expect(elapsed()).toBe("10:00");
    await tap("Resume"); await button("Pause"); await wait(30); expect(elapsed()).toBe("15:00");
  });
  it("correct/remove sets, switch exercises, discard with prompt, remember unit", async () => {
    await lift(); await tap("kg"); await addSet(); clock(2); await tap("Complete set 2"); await button("Complete set 3");
    await tap("Correct Set 1 of Squat"); await editSet("Reps", "6"); await sees("60 kg, 6 reps");
    await tap("Correct Set 2 of Squat"); await tap("Remove Set 2 of Squat"); await button("Complete set 2");
    expect((await sets()).map((s) => [s.reps, s.removedAt === null])).toEqual([[6, true], [5, false]]);
    await tap("Switch or add exercise"); await chooseExercise("Row"); await button("Complete set 1"); expect(inputVal("Weight")).toBe("");
    await tap("Open Squat"); await button("Complete set 2");
    await tap("Discard lift"); await confirm("Keep it"); expect((await live()).status).toBe("active");
    await discardHere("Discard lift"); await waitDiscarded(); expect(db.workouts(USER_ID)).toEqual([]);
    await tap("Start lift"); await chooseExercise("Row"); expect((await button("kg")).getAttribute("aria-pressed")).toBe("true");
  });
  it.each([["during the lift", false], ["after the finish", true]])("a weight added later takes the lift's unit, %s", async (_, finished) => {
    await lift(); type("Reps", "5"); await tap("Complete set 1"); await button("Complete set 2"); if (finished) await finishLift(30);
    await tap("Correct Set 1 of Squat"); await editSet("Weight", "135"); await sees("135 lb, 5 reps");
    expect((await held())[0].session.sets).toMatchObject([{ load: 135, unit: "lb", reps: 5 }]);
  });
  it("a weight added later takes the unit picked for the lift, though no weight has kept it yet", async () => {
    await lift(); await tap("kg"); type("Reps", "5"); await tap("Complete set 1"); await button("Complete set 2");
    await tap("Correct Set 1 of Squat"); await editSet("Weight", "100"); await sees("100 kg, 5 reps");
  });
  it("a weight added later takes the unit of its own exercise, not of the last one lifted", async () => {
    await lift(); await tap("kg"); await addSet("100"); clock(2); type("Weight", ""); await tap("Complete set 2"); await button("Complete set 3");
    clock(4); await tap("Switch or add exercise"); await chooseExercise("Row"); await tap("lb"); await addSet("45"); await tap("Open Squat");
    await tap("Correct Set 2 of Squat"); await editSet("Weight", "100", 2);
    await waitFor(async () => expect((await held())[0].session.sets[1]).toMatchObject({ exercise: "Squat", load: 100, unit: "kg" }));
  });
  it("last time fills only on tap; suggestion is never auto-recorded", async () => {
    await lift(); await addSet("80", "3"); await finishLift(30); await sees(SAVED);
    await tap("Close"); await tap("Start lift"); await chooseExercise(" squat ");
    const last = await screen.findByRole("region", { name: "Last time" });
    within(last).getByText("80 lb, 3 reps"); expect(inputVal("Weight")).toBe("");
    fireEvent.click(within(last).getByRole("button", { name: "Use these figures" }));
    expect(inputVal("Weight")).toBe("80");
    expect((await held()).find((e) => e.session.status === "active")?.session.sets).toEqual([]);
    await sees(SAVED); const { live: cur } = await openBehind();
    await record(cur!.session.id, { type: "set_add", setId: crypto.randomUUID(), exercise: "Squat",
      fields: { suggestion: { load: 70, unit: "kg", reps: 5 } } });
    await reopen(); await sees("Suggested, not done: 70 kg, 5 reps");
    clock(1); await tap("Complete Set 1 of Squat"); await gone("Not done");
    expect((await held()).find((e) => e.session.status === "active")?.session.sets[0]).toMatchObject({ done: true, load: null, reps: null });
    await sees("load unknown, reps unknown");
  });
});

describe("stale copies and newer remote state", () => {
  const staleSet = async (nextEx: boolean) => {
    const { id, sets: [set] } = await openLiftWithSet();
    if (nextEx) { await tap("Switch or add exercise"); await screen.findByLabelText("Exercise"); }
    await onOther(id, { type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } });
    await openBehind(); clock(1); await tap("Complete Set 1 of Squat"); await sees(STALE);
  };
  it("completing a stale row shows newer figures, then completes them; also while picking next exercise", async () => {
    await staleSet(false); await sees("60 lb, 9 reps");
    expect((await live()).sets).toMatchObject([{ reps: 9, done: false }]);
    await tap("Complete Set 1 of Squat"); await gone("Not done");
    expect((await live()).sets).toMatchObject([{ reps: 9, done: true }]);
  });
  it("refuses stale completion while next exercise is being chosen", () => staleSet(true));
  it("stale run distance does not overwrite newer remote distance; remote distance fills field untouched", async () => {
    const s = await seedSession("run"); await openTrain(); await tap("km"); type(DIST, "4");
    await onOther(s.id, { type: "details", baseRev: 1, patch: { distanceM: 6000 } }, 5);
    await wait(30); await waitFor(async () => expect((await live()).details.distanceM).toBe(6000));
    await act(async () => undefined); expect(inputVal(DIST)).toBe("4");
    await tap("Finish run"); await confirm("Finish");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 6000 }]));
    await sees("Not saved to your account: the details given at the finish (4 km)");
    await sees(/Your other device changed the same thing first/); expect(recorded("Distance")).toBe("6 km");
  });
  it("remote distance fills the field and finish omits details patch", async () => {
    await seedRun(); await openTrain(); clock(30); await tap("km"); expect(inputVal(DIST)).toBe("6");
    await tap("Finish run"); await confirm("Finish");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 6000 }]));
    expect((await live()).history.at(-1)?.op).not.toHaveProperty("details");
  });
  describe("unreadable account copy finished offline", () => {
    beforeEach(async () => {
      await lift(); await addSet(); await sees(SAVED); await signal("offline"); await finishLift(20);
      spoil(); net.signal = "online"; await reopen();
      await sees(/Your account holds a copy of this session that can't be read/);
    });
    it("shows local records, warns deletion, frees account on discard", async () => {
      await sees("Squat, set 1: 60 lb, 5 reps"); await tap("Discard this session");
      within(await screen.findByRole("dialog")).getByText(/recorded on this phone is deleted too/);
      await confirm("Discard"); await waitDiscarded(); await gone(/can't be read/); expect(await held()).toEqual([]);
      await tap("Start lift"); await button("Finish lift"); await sees(SAVED);
    });
    it("offline discard warns and keeps local figures", async () => {
      await signal("offline"); await discardHere();
      await sees(/needs a connection/); await sees("Squat, set 1: 60 lb, 5 reps"); expect(await held()).toHaveLength(1);
    });
  });
  it.each([
    ["unsent set shown before removal", () => offlineSet1(), async () => {
      await sees("This session is no longer in your account"); expect((await held())[0].conflicts).toHaveLength(2);
      await sees("Squat, set 1: 60 lb, 5 reps"); await sees("60 lb, 5 reps");
      noText(/^Not saved to your account/); await removeHere(); await button("Start lift");
    }],
    ["unsent run finish figures shown before removal", async () => {
      await seedSession("run"); await openTrain(); await signal("offline"); clock(30);
      await tap("km"); type(DIST, "4"); await tap("Finish run"); await confirm("Finish"); await button("Correct details");
    }, async () => { await sees(/This session is no longer in your account/); await sees("Distance: 4 km"); }],
  ])("%s", async (_, prep, check) => { await prep(); lose(); await signal("online"); await check(); });
  it("refused set names exercise when first entry was refused too", async () => {
    const id = await offlineSet1(); await onOther(id, { type: "discard" }); await signal("online");
    await sees(/Not saved to your account: a new set of Squat \(60 lb, 5 reps\)/);
    await sees(/Not saved to your account: a completed set of Squat/);
  });
  it("refused details correction names figures it carried", async () => {
    await finishedLift(45, true); const { id } = await live();
    await signal("offline"); await tap("Correct details");
    type(EFFORT, "7"); type("Active energy, kcal (optional)", "300"); await tap("Save details");
    await waitFor(() => expect(recorded("Effort")).toBe("7 of 10"));
    await onOther(id, { type: "details", baseRev: 1, patch: { rpe: 5 } }, 45); await signal("online");
    await sees("Not saved to your account: a correction to the session's details (effort 7, 300 kcal)");
  });
  it("finished session corrected elsewhere updates online and stays local offline", async () => {
    await finishedLift(45, true); const { id } = await live(); await tap("Close");
    await onOther(id, { type: "details", baseRev: 1, patch: { rpe: 8 } }, 45);
    await signal("offline"); await tapSession(/Lift.*Mar 10/); await button("Correct details");
    expect(recorded("Effort")).toBe("Unknown"); await tap("Close");
    net.signal = "online"; await tapSession(/Lift.*Mar 10/); await waitFor(() => expect(recorded("Effort")).toBe("8 of 10"));
  });
  it("a finished session renamed and moved on another device shows so in the list, asked for once", async () => {
    await finishedLift(45, true); const { id } = await live(); await tap("Close"); await openRow("History"); await button(/^Lift.*Mar 10/);
    await onOther(id, { type: "details", baseRev: 1, patch: { title: "Leg day", startedAt: at(-1440).toISOString(), endedAt: at(-1400).toISOString() } }, 45);
    net.requests.length = 0; await signal("online"); await button(/^Leg day.*Mar 9/); noBtn(/^Lift.*Mar 10/);
    await signal("online"); await waitFor(() => expect(net.requests.filter((r) => r === "GET /api/training/sessions").length).toBeGreaterThan(1));
    expect(net.requests.filter((r) => r.endsWith(id))).toHaveLength(1);
  });
  it("remote finish meeting queued sets tells user and links recorded view", async () => {
    const id = await offlineSet1(5); await onOther(id, { type: "finish" }, 5); await signal("online");
    await sees("Your session was finished on your other device");
    await tap("See what was recorded"); await sees("60 lb, 5 reps"); noBtn("See what was recorded");
  });
  it("local finish, discard, or removal never claims another device", async () => {
    const seen: string[] = []; const watch = new MutationObserver(() => { seen.push(document.body.textContent ?? ""); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await lift(); await sees(SAVED); clock(5); await tap("Finish lift"); await confirm("Finish");
    await sees(SAVED); await tap("Close"); await tap("Start lift"); await discardHere("Discard lift");
    // Queue the pause before the account loses the session: the discard's read may still be in flight (PR #356).
    await tap("Start lift"); await sees(SAVED); await signal("offline"); await tap("Pause"); await button("Resume");
    lose(); await signal("online"); await removeHere();
    await button("Start lift"); watch.disconnect(); expect(seen.length).toBeGreaterThan(5);
    expect(seen.filter((text) => text.includes("on your other device"))).toEqual([]);
  });
  it("account copy turned unreadable with nothing queued is told cleanly", async () => {
    await lift(); await sees(SAVED); spoil(); await wait(1);
    await sees("Your account holds a copy of this session that can't be read");
    noText(SAVED); noText("A session in your account can't be read");
    await discardHere(); await waitDiscarded(); await button("Start lift"); noText(/on your other device/);
  });
  it("unknown set id throws Set not found and leaves state intact", async () => {
    await lift();
    await expect(record((await live()).id, { type: "set_remove", setId: randomUUID(), baseRev: 1 })).rejects.toThrow("Set not found.");
    fireEvent.click(await button("Complete set 1")); await button("Complete set 2");
  });
});
