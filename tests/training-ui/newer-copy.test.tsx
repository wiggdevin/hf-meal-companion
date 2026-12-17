// @vitest-environment jsdom
/**
 * JADOS 05a: another device, or the server, knows something newer than this screen, and what this phone
 * recorded has nowhere to go. Nothing is overwritten and nothing goes unseen. Synthetic data only.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openLiveTrainingSession, startTrainingSession } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, ZONE } from "@/tests/fixtures/jados-health/training";
import { clock, db, elsewhere, h, held, net, opts, record, sync } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, figures, gone, lift, openTrain, reopen, sees, setUpScreen, signal, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

const SAVED = "Saved to your account.";
const spoil = () => { db.sessions(USER_ID)[0].sets = [{ from: "another version" }]; };
const live = async () => (await held())[0].session;
const recorded = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
/** The phone's storage learns what the account holds, as another tab would do it; this screen does not. */
const behindTheScreen = async () => { await openLiveTrainingSession(h, opts()); };

describe("a change composed on an older copy", () => {
  async function openSet() {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    await button("Complete Set 1 of Squat");
    await sees(SAVED);
    const { id, sets: [set] } = await live();
    return { id, set };
  }
  const changedThere = async ({ id, set }: Awaited<ReturnType<typeof openSet>>) => {
    await elsewhere(id, op({ type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } }, at(0)));
    await behindTheScreen();
    clock(1);
  };
  const STALE = /This changed on your other device while you were editing/;

  it("completing a row records the figures it showed, or nothing", async () => {
    await changedThere(await openSet());
    await sees("60 lb, 5 reps");
    await tap("Complete Set 1 of Squat");
    await sees(STALE);
    await sees("60 lb, 9 reps");
    expect((await live()).sets).toMatchObject([{ reps: 9, done: false }]);
    await tap("Complete Set 1 of Squat");
    await gone("Not done");
    expect((await live()).sets).toMatchObject([{ reps: 9, done: true }]);
  });

  it("the refusal is there as well while the next exercise is being chosen", async () => {
    const before = await openSet();
    await tap("Next exercise");
    await screen.findByLabelText("Exercise");
    await changedThere(before);
    await tap("Complete Set 1 of Squat");
    await sees(STALE);
  });

  it("a distance typed before another device gave a newer one does not replace it", async () => {
    const { session } = await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts());
    await sync();
    await openTrain();
    await tap("km");
    type("Distance (optional)", "4");
    await elsewhere(session.id, op({ type: "details", baseRev: 1, patch: { distanceM: 6000 } }, at(5)));
    await wait(30);
    await waitFor(async () => expect((await live()).details.distanceM).toBe(6000));
    await act(async () => undefined);
    expect((screen.getByLabelText("Distance (optional)") as HTMLInputElement).value).toBe("4");
    await tap("Finish run");
    await confirm("Finish");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 6000 }]));
    await sees("Not saved to your account: the details given at the finish (4 km)");
    await sees(/Your other device changed the same thing first/);
    expect(recorded("Distance")).toBe("6 km");
  });

  it("a distance another device gave is in the field, and a finish leaves it as it is", async () => {
    const { session } = await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts());
    await record(session.id, { type: "details", baseRev: 1, patch: { distanceM: 6000 } });
    await sync();
    clock(30);
    await openTrain();
    await tap("km");
    expect((screen.getByLabelText("Distance (optional)") as HTMLInputElement).value).toBe("6");
    await tap("Finish run");
    await confirm("Finish");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 6000 }]));
    expect((await live()).history.at(-1)?.op).not.toHaveProperty("details");
  });
});

describe("a session that can't be read in the account, finished here without a connection", () => {
  beforeEach(async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    await sees(SAVED);
    await signal("offline");
    clock(20);
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    spoil();
    net.signal = "online";
    await reopen();
    await sees(/Your account holds a copy of this session that can't be read/);
  });

  it("shows what this phone recorded, says that it goes too, and frees the account", async () => {
    await sees("Squat, set 1: 60 lb, 5 reps");
    await tap("Discard this session");
    within(await screen.findByRole("dialog")).getByText(/recorded on this phone is deleted too/);
    await confirm("Discard");
    await waitFor(() => expect(db.sessions(USER_ID)[0].status).toBe("discarded"));
    await gone(/can't be read/);
    expect(await held()).toEqual([]);
    await tap("Start lift");
    await button("Finish lift");
    await sees(SAVED);
  });

  it("needs a connection, says so, and keeps the figures until it has one", async () => {
    await signal("offline");
    await tap("Discard this session");
    await confirm("Discard");
    await sees(/needs a connection/);
    await sees("Squat, set 1: 60 lb, 5 reps");
    expect(await held()).toHaveLength(1);
  });
});

describe("what was recorded here and has nowhere to go", () => {
  const lose = () => { db.tables.training_sessions = []; };

  it("a set that was never sent is shown with its exercise and figures before it can be removed", async () => {
    await lift();
    await sees(SAVED);
    await signal("offline");
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    lose();
    await signal("online");
    await sees("This session is no longer in your account");
    expect((await held())[0].conflicts).toHaveLength(2);
    await sees("Squat, set 1: 60 lb, 5 reps");
    await sees("60 lb, 5 reps"); // and in the session below, as it was recorded
    expect(screen.queryByText(/^Not saved to your account/)).toBeNull();
    await tap("Remove from this phone");
    await confirm("Remove");
    await button("Start lift");
  });

  it("so are the figures given at the finish of a run", async () => {
    await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts());
    await sync();
    await openTrain();
    await signal("offline");
    clock(30);
    await tap("km");
    type("Distance (optional)", "4");
    await tap("Finish run");
    await confirm("Finish");
    await button("Correct details");
    lose();
    await signal("online");
    await sees(/This session is no longer in your account/);
    await sees("Distance: 4 km");
  });

  it("a refused set whose first entry was refused as well is named by its exercise", async () => {
    await lift();
    await sees(SAVED);
    const { id } = await live();
    await signal("offline");
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    await elsewhere(id, op({ type: "discard" }, at(0)));
    await signal("online");
    await sees(/Not saved to your account: a new set of Squat \(60 lb, 5 reps\)/);
    await sees(/Not saved to your account: a completed set of Squat/);
  });

  it("a refused correction of the details says which figures it had", async () => {
    await lift();
    await sees(SAVED);
    const { id } = await live();
    clock(45);
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    await sees(SAVED);
    await signal("offline");
    await tap("Correct details");
    type("Effort, 1 to 10 (optional)", "7");
    type("Active energy, kcal (optional)", "300");
    await tap("Save details");
    await waitFor(() => expect(recorded("Effort")).toBe("7 of 10"));
    await elsewhere(id, op({ type: "details", baseRev: 1, patch: { rpe: 5 } }, at(45)));
    await signal("online");
    await sees("Not saved to your account: a correction to the session's details (effort 7, 300 kcal)");
  });
});

describe("another device moved on", () => {
  it("a finished session it corrected opens with the correction; without a connection, as it is here", async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    clock(45);
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    await sees(SAVED);
    const { id } = await live();
    await tap("Close");
    await elsewhere(id, op({ type: "details", baseRev: 1, patch: { rpe: 8 } }, at(45)));
    await signal("offline");
    await tap(/Lift.*Mar 10/);
    await button("Correct details");
    expect(recorded("Effort")).toBe("Unknown");
    await tap("Close");
    net.signal = "online";
    await tap(/Lift.*Mar 10/);
    await waitFor(() => expect(recorded("Effort")).toBe("8 of 10"));
  });

  it("a finish there that meets sets queued here is told, and what was recorded is one tap away", async () => {
    await lift();
    await sees(SAVED);
    const { id } = await live();
    await signal("offline");
    clock(5);
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    await elsewhere(id, op({ type: "finish" }, at(5)));
    await signal("online");
    await sees("Your session was finished on your other device");
    await tap("See what was recorded");
    await sees("60 lb, 5 reps");
    expect(screen.queryByRole("button", { name: "See what was recorded" })).toBeNull();
  });

  it("a finish, a discard or a removal made here is never told as one of another device", async () => {
    const seen: string[] = [];
    const watch = new MutationObserver(() => { seen.push(document.body.textContent ?? ""); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await lift();
    await sees(SAVED);
    clock(5);
    await tap("Finish lift");
    await confirm("Finish");
    await sees(SAVED);
    await tap("Close");
    await tap("Start lift");
    await tap("Discard lift");
    await confirm("Discard");
    await tap("Start lift");
    await sees(SAVED);
    // The pause waits on this phone before the account loses the session: a read the discard asked for
    // may still be on its way, and a session the account no longer lists with nothing left to send is
    // one that ended elsewhere.
    await signal("offline");
    await tap("Pause");
    await button("Resume");
    db.tables.training_sessions = [];
    await signal("online");
    await tap("Remove from this phone");
    await confirm("Remove");
    await button("Start lift");
    watch.disconnect();
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.filter((text) => text.includes("on your other device"))).toEqual([]);
  });

  it("an account copy that became unreadable is told, also with nothing left to send", async () => {
    await lift();
    await sees(SAVED);
    spoil();
    await wait(1);
    await sees("Your account holds a copy of this session that can't be read");
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.queryByText("A session in your account can't be read")).toBeNull();
    await tap("Discard this session");
    await confirm("Discard");
    await waitFor(() => expect(db.sessions(USER_ID)[0].status).toBe("discarded"));
    await button("Start lift");
    expect(screen.queryByText(/on your other device/)).toBeNull();
  });
});

it("a set id that means nothing here changes nothing", async () => {
  await lift();
  await expect(record((await live()).id, { type: "set_remove", setId: randomUUID(), baseRev: 1 })).rejects.toThrow("Set not found.");
  fireEvent.click(await button("Complete set 1"));
  await button("Complete set 2");
});
