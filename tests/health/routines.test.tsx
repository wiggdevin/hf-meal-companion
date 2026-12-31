// @vitest-environment jsdom
/** Saved lift routines exercised end-to-end with Routines, LiveLift, SessionView, store, and device storage. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Routines from "@/components/training/Routines";
import RunForm from "@/components/training/RunForm";
import SessionView from "@/components/training/SessionView";
import { isLive } from "@/components/training/store";
import { useTrainingStore } from "@/components/training/useTrainingStore";
import Button from "@/components/ui/Button";
import {
  bindAccount, currentAccountOrNull, isAccountReady, markAccountReady, unbindAccount, type AccountHandle,
} from "@/lib/device/account";
import { MAX_EXERCISES, readRoutines, routineProblem, saveRoutine, type Routine } from "@/lib/training/routines-client";
import { accountEpoch, subscribeSchedule } from "@/lib/training/schedule";
import * as sessionsClient from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { clock, db, h, held, net, pickUp } from "@/tests/fixtures/jados-health/training-devices";
import { button, confirm, gone, sees, setUpScreen, signal, tap, type } from "@/tests/fixtures/jados-health/training-screen";
import { ACCOUNT_B, createFetchStub, jsonRes, lost } from "./_body_fixtures";
import { btnDisabled, goneText, holdSettled, setOnline, settled } from "./_body_harness";

vi.mock("@/lib/training/sessions-client", { spy: true });

const PATH = "/api/training/routines";
const ID = "33333333-3333-4333-8333-333333333333";
const PUSH: Routine = { id: ID, rev: 1, name: "Push day", exercises: ["Bench press", "Overhead press", "Dips"] };
type SaveBody = Omit<Routine, "rev"> & { baseRev: number };

let saved: Record<string, Routine[]>;
const stub = createFetchStub<SaveBody>(PATH, ({ method, account, body, url }) => {
  const own = (saved[account] ??= []);
  if (method === "GET") return jsonRes({ routines: own });
  if (method === "DELETE") {
    const asked = new URL(url, "http://localhost").searchParams, row = own.find((r) => r.id === asked.get("id"));
    if (row && String(row.rev) !== asked.get("rev")) return jsonRes({ error: "stale" }, 409);
    saved[account] = own.filter((r) => r !== row); return jsonRes({ deleted: true });
  }
  const { id, baseRev, name, exercises } = body!;
  const now = own.find((r) => r.id === id);
  const next = { id, rev: baseRev + 1, name, exercises };
  if (JSON.stringify(now) === JSON.stringify(next)) return jsonRes({ routine: now });
  if ((now?.rev ?? 0) !== baseRev) return jsonRes({ error: "stale" }, 409);
  saved[account] = now ? own.map((r) => (r.id === id ? next : r)) : [...own, next];
  return jsonRes({ routine: next });
});

function AccountRoutinesHost({ handle }: { handle: AccountHandle }) {
  const { store, view } = useTrainingStore(handle, sessionsClient);
  const [chosen, setChosen] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const open = (view.sessions ?? []).filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  const shown = open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (view.sessions === null) return null;
  return <section aria-label="Training sessions">
    {shown !== null ? <>
      <SessionView key={shown.session.id} store={store} held={shown}
        onFinished={() => setChosen(shown.session.id)} onDiscarded={() => setChosen(null)} onClose={() => setChosen(null)} />
      {shown.sync === "synced" && <p>Saved to your account.</p>}
    </> : logging ? <RunForm store={store} tz={tz} onLogged={() => setLogging(false)} onCancel={() => setLogging(false)} /> : <>
      <Button variant="primary" onClick={() => { void store.start("lift", tz, null); }}>Start lift</Button>
      <Button variant="secondary" onClick={() => setLogging(true)}>Log run</Button>
      <Routines store={store} tz={tz} />
    </>}
  </section>;
}
function RoutinesHost() {
  const epoch = useSyncExternalStore(subscribeSchedule, () => (isAccountReady() ? accountEpoch() : undefined), () => undefined);
  const handle = epoch === undefined ? null : currentAccountOrNull();
  return handle === null ? null : <AccountRoutinesHost key={epoch} handle={handle} />;
}

setUpScreen();
beforeEach(() => {
  saved = {};
  stub.reset();
  setOnline(true);
  vi.mocked(sessionsClient.startTrainingSession).mockClear();
  vi.mocked(sessionsClient.recordTrainingOps).mockClear();
  globalThis.fetch = stub.wrap(globalThis.fetch);
});
afterEach(() => { setOnline(true); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const posts = () => stub.calls.filter((c) => c.method === "POST");
const val = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const isShown = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const openHost = async () => {
  markAccountReady(h);
  render(<RoutinesHost />);
  await screen.findByRole("region", { name: "Training sessions" });
};
const reopenRoutines = async (device: "phone" | "tablet" = "phone", userId?: string) => {
  cleanup();
  await pickUp(device, userId);
  await openHost();
  await tap("Routines");
};
const openRoutines = async (...routines: Routine[]) => {
  if (routines.length > 0) saved[USER_ID] = routines;
  await openHost();
  await tap("Routines");
  await button("New routine");
};
const openNew = async () => { await openRoutines(); await tap("New routine"); };
const openEditPush = async () => { await openRoutines(PUSH); await tap("Edit Push day"); };
const saveSee = async (msg: string) => { await tap("Save routine"); await sees(msg); };
const openLostLegs = async () => {
  await openNew();
  type("Routine name", "Legs");
  type("Exercise 1", "Squat");
  stub.intercept = (call, runServe) => { if (call.method === "POST") runServe(); return lost(); };
  await saveSee("We couldn't confirm that this was saved");
};
const rowsOf = async () => ((await held()).find((s) => isLive(s.session)) ?? (await held())[0]).session.sets.map(
  ({ exercise, done, load, unit, reps, rpe, suggestion }) => ({ exercise, done, load, unit, reps, rpe, suggestion }),
);
const blank = (exercise: string) => ({ exercise, done: false, load: null, unit: null, reps: null, rpe: null, suggestion: null });

describe("what a routine may hold", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `Exercise ${i}`);
  it.each<[string, string, string[], "name" | number | null]>([
    ["valid", " Push ", [" Row "], null], ["60/120 chars", "n".repeat(60), ["e".repeat(120)], null],
    ["12 exercises", "Push", many(MAX_EXERCISES), null], ["no name", "  ", ["Row"], "name"],
    ["61 chars", "n".repeat(61), ["Row"], "name"], ["no exercise", "Push", [], 0],
    ["blank", "Push", ["Row", " "], 1], ["121 chars", "Push", ["e".repeat(121)], 0],
    ["13 exercises", "Push", many(13), 12], ["duplicate", "Push", ["Row", "Dips", " ROW"], 2],
    ["two spellings", "Push", ["Bench press", "bench  press"], 1],
  ])("%s", (_what, name, exercises, at) => { expect(routineProblem({ name, exercises })?.at ?? null).toBe(at); });
});

describe("the answers of the account", () => {
  const SAVE = { id: ID, baseRev: 1, name: "Push day", exercises: ["Dips"] };
  it.each<[string, () => Response]>([
    ["no list", () => jsonRes({})], ["not JSON", () => new Response("<html>")], ["an error", () => jsonRes({}, 503)],
    ["unreadable row", () => jsonRes({ routines: [PUSH, { ...PUSH, exercises: [""] }] })],
    ["repeated exercise", () => jsonRes({ routines: [{ ...PUSH, exercises: ["Bench press", "Bench  press"] }] })],
    ["revision as text", () => jsonRes({ routines: [{ ...PUSH, rev: "1" }] })], ["nothing at all", lost],
  ])("a list with %s is a failed read", async (_what, res) => {
    stub.intercept = () => res();
    expect(await readRoutines(h)).toEqual({ state: "failed" });
  });
  it.each<[string, () => Response, string]>([
    ["another routine", () => jsonRes({ routine: { ...PUSH, id: ACCOUNT_B } }), "failed"],
    ["no revision bump", () => jsonRes({ routine: { ...PUSH, exercises: SAVE.exercises } }), "failed"],
    ["different exercises", () => jsonRes({ routine: { ...PUSH, rev: 2 } }), "failed"],
    ["older revision", () => jsonRes({ routine: { ...PUSH, rev: 0 } }), "failed"],
    ["no routine", () => jsonRes({}), "failed"], ["refusal", () => jsonRes({}, 400), "failed"],
    ["conflict", () => jsonRes({}, 409), "conflict"],
  ])("a save answered with %s is not a save", async (_what, res, state) => {
    stub.intercept = () => res();
    expect(await saveRoutine(h, SAVE)).toEqual({ state });
  });
});

describe("where it shows", () => {
  it("asks nothing until opened (incl. production), handles empty/error/retry/offline, hides during run/lift", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await openHost(); await button("Routines"); await settled();
    expect(stub.calls).toEqual([]);
    await tap("Routines"); await sees("No routines yet");
    stub.intercept = lost;
    await reopenRoutines(); await sees("Your routines couldn't be read");
    expect(isShown("New routine")).toBe(false);
    stub.intercept = null; saved[USER_ID] = [PUSH];
    await tap("Try again"); await button("Start Push day");
    cleanup();
    setOnline(false); stub.reset();
    await openHost(); await tap("Routines"); await sees("Your routines need a connection");
    expect(stub.calls).toEqual([]);
    await tap("Log run"); expect(isShown("Routines")).toBe(false);
    await tap("Cancel"); await button("Routines");
    await tap("Start lift"); await button("Finish lift");
    expect(isShown("Routines")).toBe(false);
  });
});

describe("save", () => {
  it("makes a routine with exercises in order, and shows it after reopening", async () => {
    await openNew();
    type("Routine name", " Pull day ");
    for (const [i, name] of ["Row", "Shrug", "Curl"].entries()) {
      if (i > 0) await tap("Add exercise");
      type(`Exercise ${i + 1}`, ` ${name} `);
    }
    await tap("Remove exercise 2");
    await saveSee("Pull day is saved.");
    expect(posts().map(({ method, account, body }) => ({ method, account, body }))).toEqual([{
      method: "POST", account: USER_ID,
      body: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), baseRev: 0, name: "Pull day", exercises: ["Row", "Curl"] },
    }]);
    const fresh = await button("New routine"); await waitFor(() => expect(document.activeElement).toBe(fresh));
    await reopenRoutines();
    await button("Start Pull day");
    await sees("Row, Curl");
  });
  it("stops at the first thing wrong, and at 12 exercises", async () => {
    await openNew();
    await saveSee("Enter a name.");
    type("Routine name", "Legs");
    type("Exercise 1", "Squat");
    await tap("Add exercise");
    type("Exercise 2", "squat");
    await sees("This exercise is in the routine already.");
    await tap("Save routine");
    expect(posts()).toEqual([]);
    for (let i = 2; i < MAX_EXERCISES; i += 1) await tap("Add exercise");
    expect(btnDisabled(await button("Add exercise"))).toBe(true);
  });
  it("replays the same save after a lost answer, and reads list when cancelled", async () => {
    await openLostLegs();
    expect([val("Routine name"), val("Exercise 1")]).toEqual(["Legs", "Squat"]);
    stub.intercept = null;
    await saveSee("Legs is saved.");
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body).toEqual(posts()[0].body);
    expect([posts()[1].method, posts()[1].account]).toEqual([posts()[0].method, posts()[0].account]);
    expect(saved[USER_ID]).toHaveLength(1);
    cleanup();
    saved = {};
    stub.reset();
    await openLostLegs();
    stub.intercept = null;
    await tap("Cancel");
    await button("Start Legs");
  });
  it("handles offline edit and double-tap dedupe", async () => {
    await openEditPush();
    type("Routine name", "Press day");
    setOnline(false);
    await saveSee("Saving a routine needs a connection");
    expect([posts(), val("Routine name")]).toEqual([[], "Press day"]);
    setOnline(true);
    const letThrough = holdSettled(stub, () => true, { eager: true });
    const save = await button("Save routine");
    fireEvent.click(save); fireEvent.click(save); fireEvent.submit(save.closest("form")!);
    expect(save.closest("fieldset")!.disabled).toBe(true);
    await letThrough();
    await sees("Press day is saved.");
    expect(posts()).toHaveLength(1);
  });
});

describe("another copy in the account", () => {
  const NEWER: Routine = { ...PUSH, rev: 4, name: "Push B", exercises: ["Incline press"] };
  const conflict = async (now: Routine[]) => {
    await openEditPush();
    type("Routine name", "Mine");
    saved[USER_ID] = now;
    await saveSee("Your account holds a different copy of this routine");
  };
  it("overwrites nothing, retries load error, loads saved copy, saves from it, and reports gone", async () => {
    await conflict([NEWER]);
    expect(saved[USER_ID]).toEqual([NEWER]);
    expect(btnDisabled(await button("Save routine"))).toBe(true);
    stub.intercept = lost;
    await tap("Load the saved copy");
    await sees("The saved copy couldn't be loaded");
    expect(val("Routine name")).toBe("Mine");
    stub.intercept = null;
    await tap("Load the saved copy");
    await waitFor(() => expect(val("Routine name")).toBe("Push B"));
    expect([val("Exercise 1"), posts().length]).toEqual(["Incline press", 1]);
    type("Routine name", "Push C");
    await saveSee("Push C is saved.");
    expect(posts()[1].body).toEqual({ id: ID, baseRev: 4, name: "Push C", exercises: ["Incline press"] });
    cleanup();
    await conflict([]);
    await tap("Load the saved copy");
    await sees("That routine is no longer in your account.");
    await sees("No routines yet");
  });
});

describe("delete", () => {
  const LEGS: Routine = { id: ACCOUNT_B, rev: 2, name: "Legs", exercises: ["Squat"] };
  const open = async (...routines: Routine[]) => { await openRoutines(...routines); await tap(`Edit ${routines[0].name}`); };
  const remove = async (yes = "Delete routine") => { fireEvent.click(await button("Delete routine")); await confirm(yes); };
  const asked = () => stub.calls.filter((c) => c.method === "DELETE").map((c) => c.url);
  it("asks first, then the routine is gone from the list and the account, and logged lifts stay", async () => {
    await open(PUSH, LEGS); fireEvent.click(await button("Delete routine")); expect((await screen.findByRole("dialog")).textContent).toContain("Lifts you did with it stay in your history."); await confirm("Keep it"); expect(asked()).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); await remove(); await sees("The routine is deleted."); await button("Start Legs"); expect(isShown("Start Push day")).toBe(false);
    expect([asked(), saved[USER_ID]]).toEqual([[`${PATH}?id=${ID}&rev=1`], [LEGS]]); await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
  it("is not offered for one that was never saved", async () => { await openNew(); expect(isShown("Delete routine")).toBe(false); });
  it("says that it is still there offline, and that nobody knows after a lost answer, which can be asked for again", async () => {
    await open(PUSH); setOnline(false); await remove(); await sees("Deleting a routine needs a connection"); expect([asked(), saved[USER_ID]]).toEqual([[], [PUSH]]); setOnline(true);
    stub.intercept = (call, runServe) => { if (call.method === "DELETE") runServe(); return lost(); }; await remove(); await sees("We couldn't confirm that this was deleted"); expect(saved[USER_ID]).toEqual([]);
    stub.intercept = null; await remove(); await sees("The routine is deleted."); await sees("No routines yet");
  });
  it("deletes no newer copy that the person has not seen", async () => {
    await open(PUSH); const newer = { ...PUSH, rev: 2, name: "Push B" }; saved[USER_ID] = [newer]; await remove(); await sees("Your account holds a different copy of this routine"); expect(saved[USER_ID]).toEqual([newer]);
    await tap("Load the saved copy"); await waitFor(() => expect(val("Routine name")).toBe("Push B")); await remove(); await sees("The routine is deleted."); expect(saved[USER_ID]).toEqual([]);
  });
});

describe("where the keyboard is left", () => {
  const focused = () => document.activeElement as HTMLElement;
  /** A tap the way a keyboard makes it: on the control that has the focus. */
  const press = async (name: string) => { const it = await button(name); act(() => it.focus()); expect(document.activeElement).toBe(it); fireEvent.click(it); };
  /** jsdom leaves the focus on a control that a form turned off. A browser drops it to the page. */
  const dropAsBrowsersDo = () => {
    expect(focused().matches(":disabled")).toBe(true);
    const gone = document.body.appendChild(document.createElement("button")); act(() => { gone.focus(); gone.remove(); });
    expect(focused()).toBe(document.body);
  };
  const focusOn = async (role: "button" | "heading", name: string) => {
    const it = await screen.findByRole(role, { name }); await waitFor(() => expect(focused()).toBe(it));
  };

  it("stays with the list while it is read again after an unconfirmed save is cancelled", async () => {
    await openLostLegs(); stub.intercept = null;
    const letThrough = holdSettled(stub, () => true, { eager: true });
    await press("Cancel"); await sees("Reading your routines…");
    await waitFor(() => expect(focused().textContent).toBe("Reading your routines…"));
    await letThrough(); const start = await button("Start Legs");
    expect(focused().contains(start)).toBe(true); expect(focused()).not.toBe(document.body);
  });
  it("stays with the list when a failed read is tried again", async () => {
    stub.intercept = lost; await openHost(); await tap("Routines"); await sees("Your routines couldn't be read");
    stub.intercept = null; saved[USER_ID] = [PUSH];
    await press("Try again"); const start = await button("Start Push day");
    expect(focused().contains(start)).toBe(true); expect(focused()).not.toBe(document.body);
  });
  it("comes back to Save after a save that failed", async () => {
    await openEditPush();
    const letThrough = holdSettled(stub, () => true, { answer: () => jsonRes({}, 503) });
    await press("Save routine"); dropAsBrowsersDo(); await letThrough();
    await sees("We couldn't confirm that this was saved"); await focusOn("button", "Save routine");
  });
  it("goes to the conflict, then to the top of the copy that replaced the form", async () => {
    await openEditPush(); type("Routine name", "Mine"); saved[USER_ID] = [{ ...PUSH, rev: 4, name: "Push B" }];
    let letThrough = holdSettled(stub, () => true, { eager: true });
    await press("Save routine"); dropAsBrowsersDo(); await letThrough();
    const load = await button("Load the saved copy");
    await waitFor(() => expect(focused()).not.toBe(document.body)); expect(focused().contains(load)).toBe(true);
    letThrough = holdSettled(stub, () => true, { eager: true });
    await press("Load the saved copy"); await letThrough();
    await waitFor(() => expect(val("Routine name")).toBe("Push B")); await focusOn("heading", "Edit routine");
  });
  it("goes to what went wrong, not back into a text field, when Enter there sent the form", async () => {
    await openEditPush(); const letThrough = holdSettled(stub, () => true, { answer: () => jsonRes({}, 503) });
    const field = screen.getByLabelText("Routine name"); act(() => field.focus()); fireEvent.submit(field.closest("form")!);
    dropAsBrowsersDo(); await letThrough(); const said = await sees("We couldn't confirm that this was saved");
    await waitFor(() => expect(focused()).not.toBe(document.body)); expect(focused()).not.toBe(field); expect(focused().contains(said)).toBe(true);
  });
  it.each([["failed", 503], ["worked", null]] as const)("leaves someone who moved on where they are, after a save that %s", async (_what, status) => {
    await openEditPush();
    const letThrough = holdSettled(stub, () => true, status === null ? { eager: true } : { answer: () => jsonRes({}, status) });
    await press("Save routine"); dropAsBrowsersDo();
    const elsewhere = await button("Log run"); act(() => elsewhere.focus()); await letThrough();
    await sees(status === null ? "Push day is saved." : "We couldn't confirm that this was saved"); await settled();
    expect(focused()).toBe(elsewhere);
  });
});

describe("start", () => {
  const startPush = async (double = false) => {
    await openRoutines(PUSH);
    const start = await button("Start Push day");
    fireEvent.click(start);
    if (double) fireEvent.click(start);
    await button("Finish lift");
  };
  it("writes title and one blank set per exercise in order, in one write", async () => {
    await startPush(true);
    expect(await held()).toHaveLength(1);
    expect((await held())[0].session).toMatchObject({ kind: "lift", status: "active", details: { title: "Push day" } });
    expect(await rowsOf()).toEqual(PUSH.exercises.map(blank));
    expect(sessionsClient.startTrainingSession).toHaveBeenCalledTimes(1);
    expect(sessionsClient.recordTrainingOps).not.toHaveBeenCalled();
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees("Saved to your account.");
    expect(db.sessions(USER_ID)[0].sets).toMatchObject(PUSH.exercises.map((exercise) => ({ exercise, done: false, reps: null })));
    await button("Start Overhead press");
    await button("Start Dips");
    expect(isShown("Complete set 2")).toBe(false);
    const firstId = (await held())[0].session.sets[0].id;
    type("Weight", "20");
    type("Reps", "8");
    await tap("Complete set 1");
    await waitFor(() => expect(db.sessions(USER_ID)[0].sets).toMatchObject([
      { id: firstId, exercise: "Bench press", done: true, load: 20, reps: 8 },
      { exercise: "Overhead press", done: false }, { exercise: "Dips", done: false },
    ]));
    expect(db.sessions(USER_ID)[0].sets).toHaveLength(3);
    await button("Complete set 2");
  });
  it("works offline once the list is read, and goes up once", async () => {
    await openRoutines(PUSH);
    await signal("offline");
    await tap("Start Push day");
    await button("Finish lift");
    const entries = await held();
    expect([entries.length, entries[0].sync !== "synced", db.sessions(USER_ID).length]).toEqual([1, true, 0]);
    expect(await rowsOf()).toEqual(PUSH.exercises.map(blank));
    net.requests.length = 0;
    await signal("online");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees("Saved to your account.");
    expect(net.requests.filter((r) => r === "POST /api/training/sessions")).toHaveLength(1);
    expect(db.sessions(USER_ID)[0].sets).toHaveLength(3);
  });
  it("an edit changes the next lift and not the one that was started", async () => {
    await startPush();
    clock(30);
    await tap("Finish lift");
    await confirm("Finish");
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ status: "finished" }]));
    const before = structuredClone(db.sessions(USER_ID)[0]);
    expect(before.sets).toMatchObject(PUSH.exercises.map((exercise) => ({ exercise })));
    await reopenRoutines();
    await tap("Edit Push day");
    type("Exercise 1", "Incline press");
    await tap("Remove exercise 3");
    await saveSee("Push day is saved.");
    expect(posts()[0].body).toEqual({ id: ID, baseRev: 1, name: "Push day", exercises: ["Incline press", "Overhead press"] });
    await tap("Start Push day");
    await button("Start Overhead press");
    await button("Complete set 1");
    expect((await rowsOf()).map((s) => s.exercise)).toEqual(["Incline press", "Overhead press"]);
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(2));
    expect(db.sessions(USER_ID).find((row) => row.id === before.id)).toEqual(before);
  });
  it("usual start stays blank", async () => {
    await openRoutines(PUSH); await tap("Start lift"); await button("Finish lift");
    expect([(await held())[0].session.details.title, (await held())[0].session.sets]).toEqual([null, []]);
    await screen.findByLabelText("Exercise");
  });
  it("makes no second live session", async () => {
    await openRoutines(PUSH);
    await sessionsClient.startTrainingSession(h, { kind: "lift", origin: "web", tz: "UTC" }, { now: () => new Date() });
    await tap("Start Push day"); await button("Finish lift");
    const entries = await held();
    expect([entries.length, entries[0].session.sets]).toEqual([1, []]);
  });
});

describe("another account", () => {
  it("shows only its own routines, including when first account answers late", async () => {
    saved = { [USER_ID]: [PUSH], [ACCOUNT_B]: [{ ...PUSH, id: ACCOUNT_B, name: "Swim day" }] };
    await openHost();
    const letThrough = holdSettled(stub, () => true, { eager: true });
    await tap("Routines");
    await act(async () => { unbindAccount(); bindAccount(ACCOUNT_B); });
    await letThrough();
    goneText(["Push day"]);
    await reopenRoutines("tablet", ACCOUNT_B);
    await button("Start Swim day");
    goneText(["Push day"]);
    expect(stub.calls.map((c) => c.account)).toEqual([USER_ID, ACCOUNT_B]);
  });
  it("takes an open form away with the account, and account_mismatch keeps form usable", async () => {
    await openEditPush();
    stub.intercept = () => jsonRes({ error: "account_mismatch" }, 409);
    await saveSee("We couldn't confirm that this was saved");
    expect(btnDisabled(await button("Save routine"))).toBe(false);
    await act(async () => { unbindAccount(); });
    await gone("Edit routine");
    expect(screen.queryByDisplayValue("Push day")).toBeNull();
  });
});
