// @vitest-environment jsdom
/** JADOS 05a: no signal, two devices, and another account on the phone. Synthetic data only. */
import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { openLiveTrainingSession } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, OTHER_USER } from "@/tests/fixtures/jados-health/training";
import { begin, clock, db, h, held, net, opts, pickUp, record, routes, sync } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, chooseExercise, confirm, elapsed, figures, gone, lift, openTrain, reopen, sees, setUpScreen, signal, tap, wait,
} from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();
/** What the tablet does meanwhile. The phone is put down first: its app is closed. */
async function onTablet(work: () => Promise<void>): Promise<void> {
  await pickUp("tablet");
  await openLiveTrainingSession(h, opts());
  await work();
  await sync();
}

describe("no signal", () => {
  it("a lift starts, is recorded, survives a restart, and is sent when the signal is back", async () => {
    net.signal = "offline";
    await openTrain();
    await tap("Start lift");
    await chooseExercise("Squat");
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    await sees(/Last time can't be shown without a connection/);
    await sees(/Saved on this phone/);
    clock(1);
    await reopen();
    await sees("60 lb, 5 reps");
    expect(db.sessions(USER_ID)).toEqual([]);
    await signal("online");
    await sees("Saved to your account.");
    expect(db.sessions(USER_ID)).toMatchObject([{ status: "active", sets: [{ load: 60, reps: 5, done: true }] }]);
  });

  it("says when the phone is offline, and offers to send when only the server was out of reach", async () => {
    net.signal = "offline";
    await openTrain();
    await tap("Start lift");
    await sees("Saved on this phone. Not sent to your account yet.");
    const send = await button("Send now");
    net.signal = "online";
    act(() => send.click());
    await sees("Saved to your account.");
  });

  it("the start area and its reason are there when the account was never reached", async () => {
    net.signal = "offline";
    await openTrain();
    await button("Start lift");
    await sees("Earlier sessions can't be shown without a connection.");
  });

  it("an answer lost on its way does not make a second session", async () => {
    net.signal = "lost";
    await openTrain();
    await tap("Start lift");
    await button("Finish lift");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await signal("online");
    await sees("Saved to your account.");
    expect(db.sessions(USER_ID)).toHaveLength(1);
  });
});

describe("a session of another device", () => {
  it("shows here, goes on here and ends here", async () => {
    await pickUp("tablet");
    const { session } = await begin();
    await record(session.id, { type: "set_add", setId: crypto.randomUUID(), exercise: "Squat", fields: { reps: 5 } });
    await sync();
    clock(10);
    await reopen("phone");
    await button("Finish lift");
    expect(elapsed()).toBe("10:00");
    await button("Complete set 2");
    await tap("Complete set 2");
    await button("Complete set 3");
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ id: session.id, status: "finished" }]));
  });

  it("started while this phone had no signal: this one waits, and goes up once the other one is ended here", async () => {
    await pickUp("tablet");
    const { session: other } = await begin();
    await record(other.id, { type: "details", baseRev: 1, patch: { title: "Garage lift" } });
    await sync();
    await pickUp("phone");
    net.signal = "offline";
    await openTrain();
    await tap("Start lift");
    await button("Finish lift");
    const mine = (await held())[0].session.id;
    await signal("online");
    await sees("Waiting for another session to end");
    await sees(/Garage lift in progress/);
    await tap("Open it");
    await sees("Garage lift");
    await tap("Discard lift");
    await confirm("Discard");
    await waitFor(() => expect(db.sessions(USER_ID).find((r) => r.id === mine)?.status).toBe("active"));
    await gone("Waiting for another session to end");
    await sees("Saved to your account.");
    expect(db.sessions(USER_ID).find((r) => r.id === other.id)?.status).toBe("discarded");
  });

  it.each([["finish", "Your session was finished on your other device"],
    ["discard", "Your session was ended on your other device"]] as const)("a %s there is told here", async (type, words) => {
    await lift();
    await sees("Saved to your account.");
    const { id } = (await held())[0].session;
    clock(20);
    // The other device acts on the server while this screen stays open.
    const res = await routes.postOps(new Request(`http://app.test/api/training/sessions/${id}/ops`, { method: "POST",
      headers: { "content-type": "application/json", "x-smc-account": USER_ID }, body: JSON.stringify({ ops: [op({ type }, at(20))] }) }),
    { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    await wait(21);
    await sees(words);
    await button("Start lift");
    // The live form is gone from under the person, so the view goes to the line that says why.
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain(words);
    expect(document.activeElement?.textContent).not.toContain("Start lift");
    if (type === "finish") {
      await tap("See what was recorded");
      await button("Correct details");
    }
  });

  it("a set changed there first: its version stands, and the change made here is named", async () => {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    await button("Complete Set 1 of Squat");
    await sees("Saved to your account.");
    const { id, sets: [set] } = (await held())[0].session;
    await onTablet(async () => { await record(id, { type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } }); });
    net.signal = "offline";
    await reopen("phone");
    clock(1);
    await tap("Complete Set 1 of Squat");
    await gone("Not done");
    await signal("online");
    await sees("Not saved to your account: a completed set of Squat");
    await sees("Your other device changed the same thing first. Its version is kept.");
    await sees("60 lb, 9 reps");
    await tap("OK, hide: Not saved to your account: a completed set of Squat");
    await gone(/Not saved to your account/);
    await sees("Saved to your account.");
  });
});

describe("another account on this phone", () => {
  it("signing out takes the live session off the screen; the next account sees and sends nothing of it", async () => {
    await lift("Secret squat");
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    act(() => unbindAccount());
    await waitFor(() => expect(document.body.textContent).toBe(""));
    await act(async () => { await pickUp("phone", OTHER_USER); markAccountReady(h); });
    await button("Start lift");
    expect(document.body.textContent).not.toContain("Secret squat");
    expect(await held()).toEqual([]);
    await tap("Start lift");
    await screen.findByLabelText("Exercise");
    await waitFor(() => expect(db.sessions(OTHER_USER)).toHaveLength(1));
    expect(db.sessions(USER_ID)).toHaveLength(1);

    await reopen("phone", USER_ID);
    await sees("60 lb, 5 reps");
  });

  it("one sign-in that replaces another at once starts from nothing", async () => {
    await lift("Secret squat");
    act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); });
    await button("Start lift");
    expect(document.body.textContent).not.toContain("Secret squat");
  });

  it("an answer for the first account that arrives after the switch shows and stores nothing", async () => {
    await pickUp("tablet");
    const { session } = await begin();
    await record(session.id, { type: "details", baseRev: 1, patch: { title: "First account's lift" } });
    await sync();
    await pickUp("phone");
    net.inTransit = async () => { await act(async () => { await pickUp("phone", OTHER_USER); markAccountReady(h); }); };
    await openTrain();
    await button("Start lift");
    await sees("Finished sessions show here.");
    expect(document.body.textContent).not.toContain("First account's lift");
    expect(await held()).toEqual([]);
  });

  it("a tap that was under way when the account changed writes nothing for the next one", async () => {
    await lift();
    const complete = await button("Complete set 1");
    act(() => complete.click());
    await act(async () => { await pickUp("phone", OTHER_USER); markAccountReady(h); });
    await button("Start lift");
    expect(await held()).toEqual([]);
    expect(db.sessions(OTHER_USER)).toEqual([]);
  });
});
