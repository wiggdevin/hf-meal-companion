// @vitest-environment jsdom
/**
 * JADOS 05a: what the verify review and the first run in a real browser found in the Train screens.
 * `disk.fail` refuses the next writes or reads of the training sessions. Synthetic data only.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { openLiveTrainingSession, startTrainingSession, TRAINING_SESSIONS_KEY } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, op, ZONE } from "@/tests/fixtures/jados-health/training";
import { clock, db, elsewhere, h, held, net, opts, record, sync } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, chooseExercise, confirm, elapsed, figures, gone, lift, openTrain, reopen, sees, setUpScreen, signal, tap, type, wait,
} from "@/tests/fixtures/jados-health/training-screen";

const disk = vi.hoisted(() => ({ fail: null as "read" | "write" | null }));
vi.mock("@/lib/sync/idb", async (original) => {
  const real = await original<typeof import("@/lib/sync/idb")>();
  const broken = (what: "read" | "write", key: string) => {
    if (key === "training_sessions" && disk.fail === what) throw new DOMException("no room", "QuotaExceededError");
  };
  const getMeta = (async (on: never, key: string) => { broken("read", key); return real.getMeta(on, key); }) as typeof real.getMeta;
  const putMeta: typeof real.putMeta = async (on, key, value) => { broken("write", key); return real.putMeta(on, key, value); };
  return { ...real, getMeta, putMeta };
});

setUpScreen();
beforeEach(() => { disk.fail = null; vi.spyOn(console, "error").mockImplementation(() => undefined); });

const SAVED = "Saved to your account.";
const HOUR = 60;
const STALE = /This changed on your other device while you were editing/;
const live = async () => (await held())[0].session;

describe("the questions before a session ends", () => {
  it.each([["Finish lift", "Finish this lift?"], ["Discard lift", "Discard this lift?"]])(
    "%s: the sheet is in no card, which would keep it under the cards after it", async (name, title) => {
      await lift();
      await tap(name);
      const sheet = await screen.findByRole("dialog", { name: title });
      expect(sheet.closest(".shell, .surface")).toBeNull();
    });
});

describe("a run left open for more than a day", () => {
  async function longRun() {
    const { session } = await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts());
    await record(session.id, { type: "details", baseRev: 1, patch: { distanceM: 6000 } });
    await sync();
    clock(25 * HOUR);
    await openTrain();
    await tap("km");
  }
  it("is not finished while its distance can't be read", async () => {
    await longRun();
    type("Time it ended", "14:00");
    type("Distance (optional)", "six");
    expect((await button("Finish at this time") as HTMLButtonElement).disabled).toBe(true);
    type("Distance (optional)", "7");
    await tap("Finish at this time");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ distance_m: 7000 }]));
  });

  it("ends at the time given, also when another device had a pause in it", async () => {
    await lift();
    await sees(SAVED);
    const { id } = await live();
    await signal("offline");
    clock(2 * HOUR);
    await elsewhere(id, op({ type: "pause" }, at(2 * HOUR)));
    clock(4 * HOUR);
    await elsewhere(id, op({ type: "resume" }, at(4 * HOUR)));
    clock(25 * HOUR);
    await record(id, { type: "pause" });
    await reopen();
    const { startedAt, tz } = await live();
    const end = new Date(Date.parse(startedAt) + HOUR * 60_000);
    type("Time it ended", end.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }));
    await tap("Finish at this time");
    await waitFor(async () => expect((await live()).status).toBe("finished"));
    await signal("online");
    await waitFor(() => expect(db.workouts(USER_ID)).toMatchObject([{ start_time: startedAt, end_time: end.toISOString() }]));
  });
});

describe("two changes that count up to the same number", () => {
  /** This phone made it 6 reps and the other device 9, each as the second version of the set. */
  async function nineThere(then: () => Promise<void> = async () => undefined) {
    await lift();
    await figures("60", "5");
    await tap("Add it for later");
    await waitFor(() => expect(db.sessions(USER_ID)[0].sets).toHaveLength(1));
    await sees(SAVED);
    const { id, sets: [set] } = await live();
    net.signal = "offline";
    await tap("Correct Set 1 of Squat");
    fireEvent.change(screen.getAllByLabelText("Reps")[0], { target: { value: "6" } });
    await tap("Save set");
    await sees("60 lb, 6 reps");
    await then();
    // The screen's own send and the read after it end here, offline: later they would show it the 9.
    await act(async () => { await sync(); await live(); });
    await elsewhere(id, op({ type: "set_update", setId: set.id, baseRev: 1, patch: { reps: 9 } }, at(0)));
    net.signal = "online";
    await sync();
    await openLiveTrainingSession(h, opts());
    expect((await live()).sets).toMatchObject([{ reps: 9, rev: 2 }]);
  }
  it("an open correction does not put the old figures back", async () => {
    await nineThere(async () => { await gone("Save set"); await tap("Correct Set 1 of Squat"); await button("Save set"); });
    fireEvent.change(screen.getAllByLabelText("Weight")[0], { target: { value: "70" } });
    await tap("Save set");
    await sees(STALE);
    expect((await live()).sets).toMatchObject([{ load: 60, reps: 9 }]);
  });
  it("completing the row never completes figures it did not show", async () => {
    await nineThere();
    await tap("Complete Set 1 of Squat");
    await sees(STALE);
    expect((await live()).sets).toMatchObject([{ reps: 9, done: false }]);
  });
});

it("once the clock has caught up, a start corrected elsewhere shows as less time again", async () => {
  await lift();
  await sees(SAVED);
  await wait(10);
  await wait(5);
  expect(elapsed()).toBe("10:00");
  await wait(12);
  const { id } = await live();
  await elsewhere(id, op({ type: "details", baseRev: 1, patch: { startedAt: at(4).toISOString() } }, at(12)));
  await wait(12);
  await waitFor(() => expect(elapsed()).toBe("8:00"));
});

it("the number first shown, typed in the other unit, is a new distance", async () => {
  const { session } = await startTrainingSession(h, { kind: "run", origin: "web", tz: ZONE }, opts());
  await record(session.id, { type: "details", baseRev: 1, patch: { distanceM: 6000 } });
  await sync();
  await openTrain();
  await tap("km");
  type("Distance (optional)", "7");
  await tap("mi");
  type("Distance (optional)", "6");
  expect((screen.getByLabelText("Distance (optional)") as HTMLInputElement).value).toBe("6");
});

it("a discard the account took, with no room here to clear the copy, is not called a missing connection", async () => {
  await lift();
  await sees(SAVED);
  db.sessions(USER_ID)[0].sets = [{ from: "another version" }];
  await openLiveTrainingSession(h, opts());
  await reopen();
  await tap("Discard this session");
  disk.fail = "write";
  await confirm("Discard");
  await sees(/It is discarded in your account, but this phone could not remove its copy/);
  disk.fail = null;
});

it("a refused correction stored without its figures still shows", async () => {
  await lift();
  await sees(SAVED);
  const [entry] = await getMeta(h, TRAINING_SESSIONS_KEY) as object[];
  await putMeta(h, TRAINING_SESSIONS_KEY, [{ ...entry, conflicts: [{ code: "stale", op: { type: "details", opId: "1" } }] }]);
  await reopen();
  await sees("Not saved to your account: a correction to the session's details");
});

it("what waited is sent once the storage can be read again", async () => {
  await signal("offline");
  await lift();
  disk.fail = "read";
  net.signal = "online";
  net.requests.length = 0;
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await sees("This phone's storage can't be read");
  disk.fail = null;
  await tap("Try again");
  await sees(SAVED);
  expect(db.sessions(USER_ID)).toHaveLength(1);
});

it("the keyboard goes to the fields of the next set, and to the name of the next exercise", async () => {
  await openTrain();
  await tap("Start lift");
  await chooseExercise("Squat");
  await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Next: set 1"));
  await tap("Next exercise");
  await waitFor(() => expect(document.activeElement?.id).toBe("exercise-name"));
});
