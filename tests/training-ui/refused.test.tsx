// @vitest-environment jsdom
/**
 * JADOS 05a: everything the server can refuse and this phone can't read, in words and with a way on.
 * The `blocked` values come about as they do in use; the conflict codes are also checked one by one from
 * stored conflicts, because some need a rare race. Synthetic data only.
 */
import { act, screen, waitFor } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, putMeta } from "@/lib/sync/idb";
import type { RejectionCode } from "@/lib/training/session";
import { openLiveTrainingSession, TRAINING_SESSIONS_KEY } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op } from "@/tests/fixtures/jados-health/training";
import { begin, clock, db, h, held, net, opts, pickUp, record, sync } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, figures, gone, lift, openTrain, reopen, sees, setUpScreen, signal, tap,
} from "@/tests/fixtures/jados-health/training-screen";

setUpScreen();
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

const spoil = () => { db.sessions(USER_ID)[0].sets = [{ from: "another version" }]; };
type Stored = Record<string, unknown> & { queue: unknown[]; conflicts: unknown[] };
const change = async (patch: (entry: Stored) => Partial<Stored>) => {
  const [entry] = await getMeta(h, TRAINING_SESSIONS_KEY) as Stored[];
  await putMeta(h, TRAINING_SESSIONS_KEY, [{ ...entry, ...patch(entry) }]);
};
/** No code of the server ever reaches the person. */
const noCodes = () => expect(document.body.textContent).not.toMatch(/[a-z]_[a-z]/);
const startsAgain = async () => {
  await tap("Start lift");
  await button("Finish lift");
  await sees("Saved to your account.");
};

describe("a session that goes no further", () => {
  it("unreadable, held here: what was recorded stays on the screen, and a discard makes room", async () => {
    await lift();
    await sees("Saved to your account.");
    spoil();
    await figures("60", "5");
    await tap("Complete set 1");
    await sees("Your account holds a copy of this session that can't be read");
    await sees("60 lb, 5 reps");
    noCodes();
    await tap("Discard this session");
    await confirm("Discard");
    await waitFor(() => expect(db.sessions(USER_ID)[0].status).toBe("discarded"));
    await startsAgain();
  });

  it("unreadable, held by no one here: it can be discarded, and needs a connection for it", async () => {
    await pickUp("tablet");
    await begin();
    await sync();
    spoil();
    await reopen("phone");
    await sees("A session in your account can't be read");
    net.signal = "offline";
    await tap("Discard it");
    await confirm("Discard");
    await sees(/needs a connection/);
    net.signal = "online";
    await tap("Discard it");
    await confirm("Discard");
    await gone("A session in your account can't be read");
    expect(db.sessions(USER_ID)[0].status).toBe("discarded");
    await startsAgain();
  });

  it("ended and unreadable: the copy here can still be read, and is removed only after a question", async () => {
    await lift();
    await figures("60", "5");
    await tap("Complete set 1");
    await button("Complete set 2");
    await sees("Saved to your account.");
    const { id } = (await held())[0].session;
    net.signal = "offline";
    clock(20);
    await tap("Pause");
    await button("Resume");
    net.signal = "online";
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    clock(40);
    await record(id, { type: "finish" });
    await sync();
    spoil();
    await reopen("phone");
    await sees("This session ended and can't be read");
    await sees("60 lb, 5 reps");
    expect(screen.queryByRole("button", { name: /Finish|Complete|Correct|Close/ })).toBeNull();
    noCodes();
    await tap("Remove from this phone");
    await confirm("Cancel");
    expect(await held()).toHaveLength(1);
    await tap("Remove from this phone");
    await confirm("Remove");
    await startsAgain();
  });

  it("gone from the account", async () => {
    await lift();
    await sees("Saved to your account.");
    db.tables.training_sessions = [];
    clock(1);
    await tap("Complete set 1");
    await sees("This session is no longer in your account");
    noCodes();
    await tap("Remove from this phone");
    await confirm("Remove");
    await startsAgain();
  });

  it("another workout in its place", async () => {
    net.signal = "offline";
    await lift();
    await button("Complete set 1");
    clock(60);
    await tap("Finish lift");
    await confirm("Finish");
    await button("Correct details");
    db.insert("health_workouts", USER_ID, { user_id: USER_ID, modality: "strength", start_time: at(-200).toISOString(),
      end_time: at(-100).toISOString(), tz: "UTC", request_id: `training:${(await held())[0].session.id}` });
    await signal("online");
    await sees("Another workout is in the place of this session");
    noCodes();
    await tap("Remove from this phone");
    await confirm("Remove");
    await startsAgain();
  });

  it("stored in a form this version can't read: no figures are made up, and a new session can start beside it", async () => {
    await putMeta(h, TRAINING_SESSIONS_KEY, [{ id: randomUUID(), from: "another version" }]);
    await openTrain();
    await sees("A session on this phone can't be read");
    expect(document.body.textContent).not.toMatch(/1970|Dec 31|Jan 1/);
    await startsAgain();
    await tap("Remove from this phone");
    await confirm("Remove");
    await gone("A session on this phone can't be read");
    await button("Finish lift");
  });

  it("a reason this version doesn't know still gets a sentence and a way out", async () => {
    await begin();
    await sync();
    net.signal = "offline";
    await change(() => ({ blocked: "some_new_reason" }));
    await openTrain();
    await sees("This session can't be sent");
    noCodes();
    await button("Discard this session");
  });
});

/** Typed on the codes of the state machine: a new one does not compile until it has its words here. */
const WORDS: Record<RejectionCode | "unreadable_ended" | "session_not_found" | "unsupported" | "malformed" | "a_new_code", RegExp> = {
  stale: /changed the same thing first/, session_closed: /already ended or been discarded/,
  already_finished: /already been finished/, not_found: /removed on your other device/,
  invalid: /don't fit this session/, no_active_time: /no active time/, too_long: /longer than a day/,
  session_full: /no room for more changes/, workout_window: /edited on its own/, workout_taken: /Another workout is in the place/,
  unreadable_ended: /ended, and your account can't read it/, session_not_found: /no longer in your account/,
  unsupported: /doesn't know this change/, malformed: /can't read it/, a_new_code: /didn't accept it/,
};

describe("a change that was refused", () => {
  it.each(Object.entries(WORDS))("%s: says what was not saved and why, and goes when it was read", async (code, words) => {
    const { session } = await begin();
    const setId = randomUUID();
    await record(session.id, { type: "set_add", setId, exercise: "Squat" });
    await sync();
    const refused = op({ type: "set_update", setId, baseRev: 1, patch: { reps: 6 } }, at(0));
    await change(() => ({ conflicts: [{ op: refused, code }] }));
    await openTrain();
    const title = "Not saved to your account: a correction to a set of Squat (6 reps)";
    await sees(title);
    await sees(words);
    noCodes();
    await tap(`OK, hide: ${title}`);
    await gone(title);
    expect((await held())[0].conflicts).toEqual([]);
  });

  it("a change only an older version knew is kept as a message; the rest of the session goes on", async () => {
    await begin();
    await sync();
    await change((e) => ({ queue: [...e.queue, { opId: randomUUID(), at: at(0).toISOString(), type: "link_import" }] }));
    await openTrain();
    await sees(/doesn't know this change/);
    noCodes();
    await button("Finish lift");
  });

  it("one of a session that is not on the screen is told as well, with its name", async () => {
    const { session } = await begin();
    await sync();
    await pickUp("tablet");
    await openLiveTrainingSession(h, opts());
    await record(session.id, { type: "discard" });
    await sync();
    await pickUp("phone");
    await record(session.id, { type: "pause" });
    await openTrain();
    await sees(/Not saved to your account: a pause \(Lift, started/);
    await button("Start lift");
  });

  it("a finish the account refuses leaves the session open, and it can be discarded", async () => {
    await lift();
    await sees("Saved to your account.");
    db.insert("health_workouts", USER_ID, { user_id: USER_ID, modality: "strength", start_time: at(-200).toISOString(),
      end_time: at(-100).toISOString(), tz: "UTC", request_id: `training:${(await held())[0].session.id}` });
    clock(60);
    await tap("Finish lift");
    await confirm("Finish");
    await sees("Not saved to your account: finishing the session");
    await tap("Discard lift");
    await confirm("Discard");
    await waitFor(() => expect(db.sessions(USER_ID)[0].status).toBe("discarded"));
  });
});

it("a change this phone refuses at once is said, and nothing is stored", async () => {
  await lift();
  await act(async () => undefined);
  await tap("Finish lift"); // no time has passed
  await confirm("Finish");
  await sees("This session has no active time yet. Resume it, or discard it.");
  expect((await held())[0].session.status).toBe("active");
});
