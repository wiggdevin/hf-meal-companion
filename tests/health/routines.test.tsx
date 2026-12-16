// @vitest-environment jsdom
/**
 * Saved lift routines with the real Routines, LiveLift, SessionView, store, client, device storage
 * and training session routes. AccountTraining wires <Routines /> in the Phase 2 integration seam;
 * here a thin host mirrors TrainingArea + AccountTraining so Routines, LiveLift and store.startRoutine
 * are exercised end-to-end. Synthetic data only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Routines from "@/components/training/Routines";
import RunForm from "@/components/training/RunForm";
import SessionView from "@/components/training/SessionView";
import { isLive } from "@/components/training/store";
import { useTrainingStore } from "@/components/training/useTrainingStore";
import Button from "@/components/ui/Button";
import { bindAccount, currentAccountOrNull, isAccountReady, markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { MAX_EXERCISES, readRoutines, routineProblem, saveRoutine, type Routine } from "@/lib/training/routines-client";
import { accountEpoch, subscribeSchedule } from "@/lib/training/schedule";
import * as sessionsClient from "@/lib/training/sessions-client";
import { recordTrainingOps, startTrainingSession } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { clock, db, h, held, net, pickUp } from "@/tests/fixtures/jados-health/training-devices";
import {
  button, confirm, gone, sees, setUpScreen, signal, tap, type,
} from "@/tests/fixtures/jados-health/training-screen";

vi.mock("@/lib/training/sessions-client", { spy: true });

const PATH = "/api/training/routines";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";
const PUSH: Routine = { id: ID, rev: 1, name: "Push day", exercises: ["Bench press", "Overhead press", "Dips"] };

type Call = { method: string; account: string; body: (Omit<Routine, "rev"> & { baseRev: number }) | null };
let calls: Call[];
/** What each account holds. */
let saved: Record<string, Routine[]>;
/** Stands between the server and the phone for the next answers. */
let between: ((res: Response, call: Call) => Response | Promise<Response>) | null;

/** Compare and set on `baseRev`; the same save again answers with what it made. */
function serve({ method, account, body }: Call): Response {
  const own = (saved[account] ??= []);
  if (method === "GET") return Response.json({ routines: own });
  const { id, baseRev, name, exercises } = body!;
  const now = own.find((r) => r.id === id);
  const next = { id, rev: baseRev + 1, name, exercises };
  if (JSON.stringify(now) === JSON.stringify(next)) return Response.json({ routine: now });
  if ((now?.rev ?? 0) !== baseRev) return Response.json({ error: "stale" }, { status: 409 });
  saved[account] = now ? own.map((r) => (r.id === id ? next : r)) : [...own, next];
  return Response.json({ routine: next });
}

const readyEpoch = () => (isAccountReady() ? accountEpoch() : undefined);

function AccountRoutinesHost({ handle }: { handle: AccountHandle }) {
  const { store, view } = useTrainingStore(handle, sessionsClient);
  const [chosen, setChosen] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const sessions = view.sessions ?? [];
  const open = sessions.filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  const shown = open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (view.sessions === null) return null;
  return <section aria-label="Training sessions">
    {shown !== null && <SessionView key={shown.session.id} store={store} held={shown}
      onFinished={() => setChosen(shown.session.id)} onDiscarded={() => setChosen(null)} onClose={() => setChosen(null)} />}
    {shown !== null && shown.sync === "synced" && <p>Saved to your account.</p>}
    {shown === null && logging && <RunForm store={store} tz={tz} onLogged={() => setLogging(false)} onCancel={() => setLogging(false)} />}
    {shown === null && !logging && <>
      <Button variant="primary" onClick={() => { void store.start("lift", tz, null); }}>Start lift</Button>
      <Button variant="secondary" onClick={() => setLogging(true)}>Log run</Button>
      <Routines store={store} tz={tz} />
    </>}
  </section>;
}

function RoutinesHost() {
  const epoch = useSyncExternalStore(subscribeSchedule, readyEpoch, () => undefined);
  const handle = epoch === undefined ? null : currentAccountOrNull();
  return handle === null ? null : <AccountRoutinesHost key={epoch} handle={handle} />;
}

async function openHost(): Promise<void> {
  markAccountReady(h);
  render(<RoutinesHost />);
  await screen.findByRole("region", { name: "Training sessions" });
}

async function reopenHost(device: "phone" | "tablet" = "phone", userId?: string): Promise<void> {
  cleanup();
  await pickUp(device, userId);
  await openHost();
}

setUpScreen();
beforeEach(() => {
  calls = [];
  saved = {};
  between = null;
  vi.mocked(startTrainingSession).mockClear();
  vi.mocked(recordTrainingOps).mockClear();
  const rest = globalThis.fetch; // the devices' own network, put there by setUpScreen
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== PATH) return rest(input, init);
    const call: Call = { method: init?.method ?? "GET", account: new Headers(init?.headers).get("x-smc-account") ?? "",
      body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const res = serve(call);
    return between ? between(res, call) : res;
  }) as typeof fetch;
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const lost = () => { throw new TypeError("Failed to fetch"); };
const posts = () => calls.filter((c) => c.method === "POST");
const online = (value: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const shown = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
/** An answer that waits until it is let through. */
const hold = () => {
  let go!: () => void;
  const gate = new Promise<void>((r) => { go = r; });
  between = async (res) => { await gate; return res; };
  return async () => { between = null; go(); await settled(); };
};
async function openRoutines(...routines: Routine[]) {
  if (routines.length > 0) saved[USER_ID] = routines;
  await openHost();
  await tap("Routines");
  await button("New routine");
}
const rowsOf = async () => (await held())[0].session.sets.map((s) => ({ exercise: s.exercise, done: s.done, load: s.load,
  unit: s.unit, reps: s.reps, rpe: s.rpe, suggestion: s.suggestion }));
const blank = (exercise: string) => ({ exercise, done: false, load: null, unit: null, reps: null, rpe: null, suggestion: null });

describe("what a routine may hold", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `Exercise ${i}`);
  it.each<[string, string, string[], "name" | number | null]>([
    ["a name and an exercise", " Push ", [" Row "], null], ["60 and 120 characters", "n".repeat(60), ["e".repeat(120)], null],
    ["12 exercises", "Push", many(MAX_EXERCISES), null], ["no name", "  ", ["Row"], "name"], ["61 characters", "n".repeat(61), ["Row"], "name"],
    ["no exercise", "Push", [], 0], ["a blank exercise", "Push", ["Row", " "], 1], ["121 characters", "Push", ["e".repeat(121)], 0],
    ["13 exercises", "Push", many(13), 12], ["the same exercise twice", "Push", ["Row", "Dips", " ROW"], 2],
    ["two spellings a lift counts as one", "Push", ["Bench press", "bench  press"], 1],
  ])("%s", (_what, name, exercises, at) => { expect(routineProblem({ name, exercises })?.at ?? null).toBe(at); });
});

describe("the answers of the account", () => {
  const SAVE = { id: ID, baseRev: 1, name: "Push day", exercises: ["Dips"] };
  const answer = (res: () => Response) => { between = () => res(); };

  it.each<[string, () => Response]>([
    ["no list", () => Response.json({})], ["not JSON", () => new Response("<html>")], ["an error", () => Response.json({}, { status: 503 })],
    ["one routine that can't be read", () => Response.json({ routines: [PUSH, { ...PUSH, exercises: [""] }] })],
    ["repeated exercise", () => Response.json({ routines: [{ ...PUSH, exercises: ["Bench press", "Bench  press"] }] })],
    ["a revision as text", () => Response.json({ routines: [{ ...PUSH, rev: "1" }] })], ["nothing at all", lost],
  ])("a list with %s is a failed read", async (_what, res) => {
    answer(res);
    expect(await readRoutines(h)).toEqual({ state: "failed" });
  });

  it.each<[string, () => Response, string]>([
    ["another routine", () => Response.json({ routine: { ...PUSH, id: OTHER } }), "failed"],
    ["a missing revision bump", () => Response.json({ routine: { ...PUSH, exercises: SAVE.exercises } }), "failed"],
    ["different exercises", () => Response.json({ routine: { ...PUSH, rev: 2 } }), "failed"],
    ["an older revision", () => Response.json({ routine: { ...PUSH, rev: 0 } }), "failed"], ["no routine", () => Response.json({}), "failed"],
    ["a refusal", () => Response.json({}, { status: 400 }), "failed"], ["a conflict", () => Response.json({}, { status: 409 }), "conflict"],
  ])("a save answered with %s is not a save", async (_what, res, state) => {
    answer(res);
    expect(await saveRoutine(h, SAVE)).toEqual({ state });
  });
});

describe("where it shows", () => {
  it("asks for nothing until it is opened, and shows in production builds too", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await openHost();
    await button("Routines");
    await settled();
    expect(calls).toEqual([]);
  });

  it("is away while a run is typed and while a lift is live", async () => {
    await openHost();
    await tap("Log run");
    expect(shown("Routines")).toBe(false);
    await tap("Cancel");
    await button("Routines");
    await tap("Start lift");
    await button("Finish lift");
    expect(shown("Routines")).toBe(false);
  });

  it("says when there are none, when they can't be read, and reads them on a second try", async () => {
    await openRoutines();
    await sees("No routines yet");
    between = lost;
    await reopenHost();
    await tap("Routines");
    await sees("Your routines couldn't be read");
    expect(shown("New routine")).toBe(false);
    between = null;
    saved[USER_ID] = [PUSH];
    await tap("Try again");
    await button("Start Push day");
  });

  it("offline it sends nothing and says so", async () => {
    online(false);
    await openHost();
    await tap("Routines");
    await sees("Your routines need a connection");
    expect(calls).toEqual([]);
  });
});

describe("save", () => {
  it("makes a routine with its exercises in order, and shows it after the app is opened again", async () => {
    await openRoutines();
    await tap("New routine");
    type("Routine name", " Pull day ");
    for (const [i, name] of ["Row", "Shrug", "Curl"].entries()) {
      if (i > 0) await tap("Add exercise");
      type(`Exercise ${i + 1}`, ` ${name} `);
    }
    await tap("Remove exercise 2");
    await tap("Save routine");
    await sees("Pull day is saved.");
    expect(posts()).toEqual([{ method: "POST", account: USER_ID,
      body: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), baseRev: 0, name: "Pull day", exercises: ["Row", "Curl"] } }]);
    expect(document.activeElement).toBe(await button("New routine"));
    await reopenHost();
    await tap("Routines");
    await button("Start Pull day");
    await sees("Row, Curl");
  });

  it("stops at the first thing that is wrong, and at 12 exercises", async () => {
    await openRoutines();
    await tap("New routine");
    await tap("Save routine");
    await sees("Enter a name.");
    type("Routine name", "Legs");
    type("Exercise 1", "Squat");
    await tap("Add exercise");
    type("Exercise 2", "squat");
    await sees("This exercise is in the routine already.");
    await tap("Save routine");
    expect(posts()).toEqual([]);
    for (let i = 2; i < MAX_EXERCISES; i += 1) await tap("Add exercise");
    expect((await button("Add exercise")).hasAttribute("disabled")).toBe(true);
  });

  it("sends the same save again after a lost answer, and the account has one routine", async () => {
    await openRoutines();
    await tap("New routine");
    type("Routine name", "Legs");
    type("Exercise 1", "Squat");
    between = lost;
    await tap("Save routine");
    await sees("We couldn't confirm that this was saved");
    expect([value("Routine name"), value("Exercise 1")]).toEqual(["Legs", "Squat"]);
    between = null;
    await tap("Save routine");
    await sees("Legs is saved.");
    expect(posts()).toHaveLength(2);
    expect(posts()[1]).toEqual(posts()[0]);
    expect(saved[USER_ID]).toHaveLength(1);
  });

  it("reads the list again when a save that may have arrived is left", async () => {
    await openRoutines();
    await tap("New routine");
    type("Routine name", "Legs");
    type("Exercise 1", "Squat");
    between = lost;
    await tap("Save routine");
    await sees("We couldn't confirm that this was saved");
    between = null;
    await tap("Cancel");
    await button("Start Legs");
  });

  it("offline it keeps what was typed and sends nothing", async () => {
    await openRoutines(PUSH);
    await tap("Edit Push day");
    type("Routine name", "Press day");
    const line = online(false);
    await tap("Save routine");
    await sees("Saving a routine needs a connection");
    expect([posts(), value("Routine name")]).toEqual([[], "Press day"]);
    line.mockReturnValue(true);
    await tap("Save routine");
    await sees("Press day is saved.");
  });

  it("two taps are one save, and nothing can be typed meanwhile", async () => {
    await openRoutines(PUSH);
    await tap("Edit Push day");
    const letThrough = hold();
    const save = await button("Save routine");
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.submit(save.closest("form")!);
    expect(save.closest("fieldset")!.disabled).toBe(true);
    await letThrough();
    await sees("Push day is saved.");
    expect(posts()).toHaveLength(1);
  });
});

describe("another copy in the account", () => {
  const NEWER: Routine = { ...PUSH, rev: 4, name: "Push B", exercises: ["Incline press"] };
  const conflict = async (now: Routine[]) => {
    await openRoutines(PUSH);
    await tap("Edit Push day");
    type("Routine name", "Mine");
    saved[USER_ID] = now;
    await tap("Save routine");
    await sees("Your account holds a different copy of this routine");
  };

  it("overwrites nothing, loads the saved copy, and the next save goes on from that", async () => {
    await conflict([NEWER]);
    expect(saved[USER_ID]).toEqual([NEWER]);
    expect((await button("Save routine")).hasAttribute("disabled")).toBe(true);
    await tap("Load the saved copy");
    await waitFor(() => expect(value("Routine name")).toBe("Push B"));
    expect(value("Exercise 1")).toBe("Incline press");
    expect(posts()).toHaveLength(1);
    type("Routine name", "Push C");
    await tap("Save routine");
    await sees("Push C is saved.");
    expect(posts()[1].body).toEqual({ id: ID, baseRev: 4, name: "Push C", exercises: ["Incline press"] });
  });

  it("keeps what was typed when the saved copy can't be read, and can try again", async () => {
    await conflict([NEWER]);
    between = lost;
    await tap("Load the saved copy");
    await sees("The saved copy couldn't be loaded");
    expect(value("Routine name")).toBe("Mine");
    between = null;
    await tap("Load the saved copy");
    await waitFor(() => expect(value("Routine name")).toBe("Push B"));
  });

  it("says when the routine is gone", async () => {
    await conflict([]);
    await tap("Load the saved copy");
    await sees("That routine is no longer in your account.");
    await sees("No routines yet");
  });
});

describe("start", () => {
  it("writes the title and one blank, open set per exercise in order, in the one write of the start", async () => {
    await openRoutines(PUSH);
    const start = await button("Start Push day");
    fireEvent.click(start);
    fireEvent.click(start);
    await button("Finish lift");
    expect(await held()).toHaveLength(1);
    expect((await held())[0].session).toMatchObject({ kind: "lift", status: "active", details: { title: "Push day" } });
    expect(await rowsOf()).toEqual(PUSH.exercises.map(blank));
    expect(startTrainingSession).toHaveBeenCalledTimes(1);
    expect(recordTrainingOps).not.toHaveBeenCalled();
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees("Saved to your account.");
    expect(db.sessions(USER_ID)[0].sets).toMatchObject(PUSH.exercises.map((exercise) => ({ exercise, done: false, reps: null })));
    // The first fields fill the first exercise, without appending a second set.
    await button("Go on with Overhead press");
    await button("Go on with Dips");
    expect(shown("Complete set 2")).toBe(false);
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

  it("works without a connection once the list is read, and goes up once", async () => {
    await openRoutines(PUSH);
    await signal("offline");
    await tap("Start Push day");
    await button("Finish lift");
    const entries = await held();
    expect(entries).toHaveLength(1);
    expect(entries[0].sync).not.toBe("synced");
    expect(await rowsOf()).toEqual(PUSH.exercises.map(blank));
    expect(db.sessions(USER_ID)).toHaveLength(0);
    net.requests.length = 0;
    await signal("online");
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(1));
    await sees("Saved to your account.");
    expect(net.requests.filter((r) => r === "POST /api/training/sessions")).toHaveLength(1);
    expect(db.sessions(USER_ID)[0].sets).toHaveLength(3);
  });

  it("an edit changes the next lift and not the one that was started", async () => {
    await openRoutines(PUSH);
    await tap("Start Push day");
    await button("Finish lift");
    clock(30);
    await tap("Finish lift");
    await confirm("Finish");
    // A finished lift that was sent is kept by the account, not by the phone.
    await waitFor(() => expect(db.sessions(USER_ID)).toMatchObject([{ status: "finished" }]));
    const before = structuredClone(db.sessions(USER_ID)[0]);
    expect(before.sets).toMatchObject(PUSH.exercises.map((exercise) => ({ exercise })));
    await reopenHost();
    await tap("Routines");
    await tap("Edit Push day");
    type("Exercise 1", "Incline press");
    await tap("Remove exercise 3");
    await tap("Save routine");
    await sees("Push day is saved.");
    expect(posts()[0].body).toEqual({ id: ID, baseRev: 1, name: "Push day", exercises: ["Incline press", "Overhead press"] });
    await tap("Start Push day");
    await button("Go on with Overhead press");
    await button("Complete set 1");
    expect((await rowsOf()).map((set) => set.exercise)).toEqual(["Incline press", "Overhead press"]);
    await waitFor(() => expect(db.sessions(USER_ID)).toHaveLength(2));
    expect(db.sessions(USER_ID).find((row) => row.id === before.id)).toEqual(before);
  });

  it("the usual start still has no title and no sets", async () => {
    await openRoutines(PUSH);
    await tap("Start lift");
    await button("Finish lift");
    const { session } = (await held())[0];
    expect([session.details.title, session.sets]).toEqual([null, []]);
    await screen.findByLabelText("Exercise");
  });

  it("makes no second live session", async () => {
    await openRoutines(PUSH);
    // A lift begins behind this screen, as from another tab of the app.
    await startTrainingSession(h, { kind: "lift", origin: "web", tz: "UTC" }, { now: () => new Date() });
    await tap("Start Push day");
    await button("Finish lift");
    const entries = await held();
    expect(entries).toHaveLength(1);
    expect(entries[0].session.sets).toEqual([]);
  });
});

describe("another account", () => {
  it("shows only its own routines, also when an answer for the first one comes late", async () => {
    saved = { [USER_ID]: [PUSH], [OTHER]: [{ ...PUSH, id: OTHER, name: "Swim day" }] };
    await openHost();
    const letThrough = hold();
    await tap("Routines");
    await act(async () => { unbindAccount(); bindAccount(OTHER); });
    await letThrough();
    expect(screen.queryByText("Push day")).toBeNull();
    await reopenHost("tablet", OTHER);
    await tap("Routines");
    await button("Start Swim day");
    expect(screen.queryByText("Push day")).toBeNull();
    expect(calls.map((c) => c.account)).toEqual([USER_ID, OTHER]);
  });

  it("takes an open form away with the account", async () => {
    await openRoutines(PUSH);
    await tap("Edit Push day");
    await act(async () => { unbindAccount(); });
    await gone("Edit routine");
    expect(screen.queryByDisplayValue("Push day")).toBeNull();
  });

  it("a save the server takes for another account's leaves the form usable", async () => {
    await openRoutines(PUSH);
    await tap("Edit Push day");
    between = () => Response.json({ error: "account_mismatch" }, { status: 409 });
    await tap("Save routine");
    await sees("We couldn't confirm that this was saved");
    expect((await button("Save routine")).hasAttribute("disabled")).toBe(false);
  });
});
