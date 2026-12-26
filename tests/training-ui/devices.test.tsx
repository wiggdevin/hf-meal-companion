// @vitest-environment jsdom
/** JADOS 05a: offline, multi-device, account switch, server refusals and unreadable copies. Synthetic data only. */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { putMeta } from "@/lib/sync/idb";
import type { RejectionCode } from "@/lib/training/session";
import { TRAINING_SESSIONS_KEY } from "@/lib/training/sessions-client";
import {
  addSet, at, begin, button, clock, confirm, db, discardHere, elapsed, figures, gone, h, held, lift, live, lose, net,
  noBtn, noCodes, op, openBehind, openLiftWithSet, openMore, openRow, openTrain, OTHER_USER, patchMeta, pickUp, record, removeHere, reopen,
  routes, SAVED, sees, setUp, signal, spoil, startsAgain, sync, tabletBegin, takenWorkout, tap, USER_ID, wait,
  waitDiscarded,
} from "./_harness";

setUp({ quiet: true });
const switchOther = () => act(async () => { await pickUp("phone", OTHER_USER); markAccountReady(h); });

describe("no signal and another device", () => {
  it("lift starts offline, survives restart, and syncs on reconnect", async () => {
    net.signal = "offline"; await lift(); await addSet();
    await sees(/Last time can't be shown without a connection/); await sees(/Saved on this phone/);
    clock(1); await reopen(); await sees("60 lb, 5 reps"); expect(db.sessions(USER_ID)).toEqual([]);
    await signal("online"); await sees(SAVED);
    expect(db.sessions(USER_ID)).toMatchObject([{ status: "active", sets: [{ load: 60, reps: 5, done: true }] }]);
  });
  it("says when offline and offers Send now when server is unreachable", async () => {
    net.signal = "offline"; await openTrain(); await tap("Start lift");
    await sees("Saved on this phone. Not sent to your account yet.");
    const send = await button("Send now"); net.signal = "online"; act(() => send.click()); await sees(SAVED);
  });
  it("shows start area and reason when account was never reached", async () => {
    net.signal = "offline"; await openTrain(); await button("Start lift"); await openRow("History");
    await sees("Earlier sessions can't be shown without a connection.");
  });
  it("lost response does not create a second session", async () => {
    net.signal = "lost"; await openTrain(); await tap("Start lift"); await button("Finish lift");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await signal("online"); await sees(SAVED); expect(db.sessions(USER_ID)).toHaveLength(1);
  });
  it("session started on another device continues and finishes here", async () => {
    const s = await tabletBegin();
    await record(s.id, { type: "set_add", setId: crypto.randomUUID(), exercise: "Squat", fields: { reps: 5 } });
    await sync(); clock(10); await reopen("phone"); await button("Finish lift"); expect(elapsed()).toBe("10:00");
    await button("Complete set 2"); await tap("Complete set 2"); await button("Complete set 3");
    await tap("Finish lift"); await confirm("Finish"); await button("Correct details");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ id: s.id, status: "finished" }]));
  });
  it("offline local session waits for remote session, then uploads once remote is discarded", async () => {
    const other = await tabletBegin("Garage lift");
    await pickUp("phone"); net.signal = "offline"; await openTrain(); await tap("Start lift"); await button("Finish lift");
    const mine = (await live()).id; await signal("online");
    await sees("Waiting for another session to end"); await sees(/Garage lift in progress/);
    await tap("Open it"); await sees("Garage lift"); await discardHere("Discard lift");
    await waitFor(() => expect(db.sessions(USER_ID).find((r) => r.id === mine)?.status).toBe("active"));
    await gone("Waiting for another session to end"); await sees(SAVED);
    expect(db.sessions(USER_ID).find((r) => r.id === other.id)?.status).toBe("discarded");
  });
  it.each([["finish", "Your session was finished on your other device"],
    ["discard", "Your session was ended on your other device"]] as const)("a %s there is told here", async (type, words) => {
    await lift(); await sees(SAVED); const { id } = await live(); clock(20);
    const req = new Request(`http://app.test/api/training/sessions/${id}/ops`, { method: "POST",
      headers: { "content-type": "application/json", "x-smc-account": USER_ID },
      body: JSON.stringify({ ops: [op({ type }, at(20))] }) });
    expect((await routes.postOps(req, { params: Promise.resolve({ id }) })).status).toBe(200);
    await wait(21); await sees(words); await button("Start lift");
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain(words);
    expect(document.activeElement?.textContent).not.toContain("Start lift");
    if (type === "finish") { await tap("See what was recorded"); await button("Correct details"); }
  });
  it("set changed there first keeps remote version and names local change", async () => {
    const { id, sets: [set] } = await openLiftWithSet();
    await pickUp("tablet"); await openBehind();
    await record(id, { type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } }); await sync();
    net.signal = "offline"; await reopen("phone"); clock(1);
    await tap("Complete Set 1 of Squat"); await gone("Not done"); await signal("online");
    const msg = "Not saved to your account: a completed set of Squat";
    await sees(msg); await sees("Your other device changed the same thing first. Its version is kept.");
    await sees("60 lb, 9 reps"); await tap(`OK, hide: ${msg}`); await gone(/Not saved to your account/); await sees(SAVED);
  });
});

describe("another account on this phone", () => {
  it("sign-out hides live session; next account sees and sends nothing of it", async () => {
    await lift("Secret squat"); await addSet(); act(() => unbindAccount());
    await waitFor(() => expect(document.body.textContent).toBe(""));
    await switchOther(); await button("More"); openMore(); await button("Start lift");
    expect(document.body.textContent).not.toContain("Secret squat"); expect(await held()).toEqual([]);
    await tap("Start lift"); await screen.findByLabelText("Exercise");
    await waitFor(() => expect(db.sessions(OTHER_USER)).toHaveLength(1)); expect(db.sessions(USER_ID)).toHaveLength(1);
    await reopen("phone", USER_ID); await sees("60 lb, 5 reps");
  });
  it("immediate account swap starts clean", async () => {
    await lift("Secret squat"); act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); });
    await button("More"); openMore(); await button("Start lift"); expect(document.body.textContent).not.toContain("Secret squat");
  });
  it("late response for previous account after switch shows and stores nothing", async () => {
    await tabletBegin("First account's lift"); await pickUp("phone"); net.inTransit = switchOther;
    await openTrain(); await waitFor(() => { openMore(); const row = screen.getByRole("button", { name: "History" }); if (row.getAttribute("aria-expanded") === "false") fireEvent.click(row); expect(screen.queryByText("Finished sessions show here.")).not.toBeNull(); });
    expect(document.body.textContent).not.toContain("First account's lift"); expect(await held()).toEqual([]);
  });
  it("in-flight tap during account switch writes nothing for next account", async () => {
    await lift(); const complete = await button("Complete set 1"); act(() => complete.click());
    await switchOther(); await button("More");
    expect(await held()).toEqual([]); expect(db.sessions(OTHER_USER)).toEqual([]);
  });
});

const WORDS: Record<RejectionCode | "unreadable_ended" | "session_not_found" | "unsupported" | "malformed" | "a_new_code", RegExp> = {
  stale: /changed the same thing first/, session_closed: /already ended or been discarded/,
  already_finished: /already been finished/, not_found: /removed on your other device/,
  invalid: /don't fit this session/, no_active_time: /no active time/, too_long: /longer than a day/,
  session_full: /no room for more changes/, workout_window: /edited on its own/, workout_taken: /Another workout is in the place/,
  unreadable_ended: /ended, and your account can't read it/, session_not_found: /no longer in your account/,
  unsupported: /doesn't know this change/, malformed: /can't read it/, a_new_code: /didn't accept it/,
};
describe("refusals and unreadable sessions", () => {
  it.each([
    ["unreadable, held here", async () => {
      await lift(); await sees(SAVED); spoil(); await figures("60", "5"); await tap("Complete set 1");
    },
      "Your account holds a copy of this session that can't be read",
      async () => { await sees("60 lb, 5 reps"); noCodes(); await discardHere(); await waitDiscarded(); }],
    ["unreadable, held by no one here", async () => { await tabletBegin(); spoil(); await reopen("phone"); },
      "A session in your account can't be read", async () => {
        net.signal = "offline"; await discardHere("Discard it"); await sees(/needs a connection/);
        net.signal = "online"; await discardHere("Discard it"); await gone("A session in your account can't be read");
        expect(db.sessions(USER_ID)[0].status).toBe("discarded");
      }],
    ["ended and unreadable", async () => {
      await lift(); await addSet(); await sees(SAVED); const { id } = await live();
      net.signal = "offline"; clock(20); await tap("Pause"); await button("Resume");
      net.signal = "online"; await pickUp("tablet"); await openBehind(); clock(40);
      await record(id, { type: "finish" }); await sync(); spoil(); await reopen("phone");
    }, "This session ended and can't be read", async () => {
      await sees("60 lb, 5 reps"); noBtn(/Finish|Complete|Correct|Close/); noCodes();
      await tap("Remove from this phone"); await confirm("Cancel"); expect(await held()).toHaveLength(1); await removeHere();
    }],
    ["gone from the account", async () => { await lift(); await sees(SAVED); lose(); clock(1); await tap("Complete set 1"); },
      "This session is no longer in your account", async () => { noCodes(); await removeHere(); }],
    ["another workout in its place", async () => {
      net.signal = "offline"; await lift(); await button("Complete set 1"); clock(60);
      await tap("Finish lift"); await confirm("Finish"); await button("Correct details"); await takenWorkout(); await signal("online");
    }, "Another workout is in the place of this session", async () => { noCodes(); await removeHere(); }],
  ] as const)("%s", async (_, setup, msg, actFn) => { await setup(); await sees(msg); await actFn(); await startsAgain(); });
  it("unreadable local format invents no figures and allows a new session beside it", async () => {
    await putMeta(h, TRAINING_SESSIONS_KEY, [{ id: randomUUID(), from: "another version" }]);
    await openTrain(); await sees("A session on this phone can't be read");
    expect(document.body.textContent).not.toMatch(/1970|Dec 31|Jan 1/);
    await startsAgain(); await removeHere(); await gone("A session on this phone can't be read"); await button("Finish lift");
  });
  it("unknown blocked reason still gets a sentence and a way out", async () => {
    await begin(); await sync(); net.signal = "offline"; await patchMeta(() => ({ blocked: "some_new_reason" }));
    await openTrain(); await sees("This session can't be sent"); noCodes(); await button("Discard this session");
  });
  it.each(Object.entries(WORDS))("refused op %s explains and dismisses cleanly", async (code, words) => {
    const { session } = await begin(); const setId = randomUUID();
    await record(session.id, { type: "set_add", setId, exercise: "Squat" }); await sync();
    const refused = op({ type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }, at(0));
    await patchMeta(() => ({ conflicts: [{ op: refused, code }] })); await openTrain();
    const title = "Not saved to your account: a correction to a set of Squat (6 reps)";
    await sees(title); await sees(words); noCodes(); await tap(`OK, hide: ${title}`); await gone(title);
    expect((await held())[0].conflicts).toEqual([]);
  });
  it("unknown older op type is kept as message while session continues", async () => {
    await begin(); await sync();
    await patchMeta((e) => ({ queue: [...e.queue, { opId: randomUUID(), at: at(0).toISOString(), type: "link_import" }] }));
    await openTrain(); await sees(/doesn't know this change/); noCodes(); await button("Finish lift");
  });
  it("refused op on off-screen session is reported with its name", async () => {
    const { session } = await begin(); await sync();
    await pickUp("tablet"); await openBehind(); await record(session.id, { type: "discard" }); await sync();
    await pickUp("phone"); await record(session.id, { type: "pause" }); await openTrain();
    await sees(/Not saved to your account: a pause \(Lift, started/); await button("Start lift");
  });
  it("refused finish leaves session open and discardable", async () => {
    await lift(); await sees(SAVED); await takenWorkout(); clock(60);
    await tap("Finish lift"); await confirm("Finish"); await sees("Not saved to your account: finishing the session");
    await discardHere("Discard lift"); await waitDiscarded();
  });
  it("immediate local refusal says why and stores nothing", async () => {
    await lift(); await act(async () => undefined); await tap("Finish lift"); await confirm("Finish");
    await sees("This session has no active time yet. Resume it, or discard it."); expect((await live()).status).toBe("active");
  });
});
