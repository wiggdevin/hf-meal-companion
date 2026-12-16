// @vitest-environment jsdom
/**
 * "Next time" on a finished lift: the example rule, the match against the account's saved day, and the
 * action on the real SessionReview. Synthetic data only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionReview from "@/components/training/SessionReview";
import type { TrainingStore } from "@/components/training/store";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { matchDay, nextTime, readNextTime, type RuleSet } from "@/lib/training/next-time";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { liveSets } from "@/lib/training/shared";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { begin, clock, db, held, record, setUpDevices, sync } from "@/tests/fixtures/jados-health/training-devices";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const OTHER = "22222222-2222-4222-8222-222222222222";
const START = "2027-03-10T04:00:00.000Z"; // 20:00 on the 9th in Los Angeles
const DATE = "2027-03-09";

const set = (over: Partial<TrainingSet> = {}): TrainingSet => ({ id: randomUUID(), exercise: "Row", done: true, doneAt: START,
  addedAt: START, removedAt: null, rev: 2, load: 20, unit: "kg", reps: 8, rpe: 7, side: null, group: null,
  suggestion: null, bodyweight: false, ...over });
const lift = (over: Partial<TrainingSession> = {}): TrainingSession => ({ id: randomUUID(), kind: "lift", origin: "web",
  tz: "America/Los_Angeles", status: "finished", startedAt: START, endedAt: "2027-03-10T05:00:00.000Z", pauses: [],
  details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null }, detailsRev: 1,
  sets: [set()], rest: null, history: [], rev: 4, ...over });
/** The fields the server's projection sends (lib/server/training-day.ts) that this feature may read. */
const dayOf = (sessions: TrainingSession[], accountId = TEST_USER, date = DATE) => ({ accountId, date,
  day: { status: "needs_profile", targets: null, slots: [], complete: false },
  training: { unreadable: [] as unknown[], sessions: sessions.map((s) => ({ id: s.id, rev: s.rev, detailsRev: s.detailsRev,
    kind: s.kind, status: s.status, tz: s.tz, startedAt: s.startedAt, sets: liveSets(s) })) } });

describe("the example rule", () => {
  const one = (over: Partial<RuleSet>) => nextTime([set(over)])[0];

  it.each([[7, 9, "one_more_rep"], [8, 9, "one_more_rep"], [8.5, 8, "same_again"], [9, 8, "same_again"], [10, 8, "same_again"]])(
    "8 reps at effort %s gives %s at the same load", (rpe, reps, why) => {
      expect(one({ rpe })).toMatchObject({ eligible: true, why, next: { load: 20, unit: "kg", reps }, last: { reps: 8, rpe } });
    });

  it.each<[string, Partial<RuleSet>]>([
    ["no_completed_set", { done: false }], ["one_sided", { side: "left" }], ["bodyweight", { bodyweight: true }],
    ["bodyweight", { bodyweight: true, load: null, unit: null }], ["no_load", { load: null, unit: null }], ["no_load", { load: 0 }],
    ["no_load", { load: -5 }], ["no_load", { unit: null }], ["no_reps", { reps: null }], ["reps_range", { reps: 0 }],
    ["reps_range", { reps: 100 }], ["no_effort", { rpe: null }],
  ])("says %s and gives no figures for %o", (why, over) => {
    expect(one(over)).toMatchObject({ eligible: false, why });
    expect(one(over)).not.toHaveProperty("next");
  });

  it("covers 1 to 99 reps and keeps the unit", () => {
    expect(one({ reps: 1, unit: "lb" })).toMatchObject({ next: { reps: 2, unit: "lb" } });
    expect(one({ reps: 99, rpe: 9 })).toMatchObject({ next: { reps: 99 } });
  });

  it("takes the last completed, nonremoved set in session order, per exercise whatever its spelling", () => {
    const sets = [set({ reps: 5 }), set({ exercise: "Squat", load: 80, rpe: 9 }), set({ exercise: " row ", reps: 6, doneAt: "2027-03-10T03:00:00.000Z" }),
      set({ reps: 11, removedAt: START }), set({ reps: 12, done: false }), set({ exercise: "Press", done: false })];
    const before = structuredClone(sets);
    expect(nextTime(sets)).toMatchObject([{ exercise: "Row", next: { reps: 7 } }, { exercise: "Squat", next: { load: 80, reps: 8 } },
      { exercise: "Press", why: "no_completed_set", last: null }]);
    expect(sets).toEqual(before);
  });

  it("does not fall back to an earlier set when the last completed one has no effort", () => {
    expect(nextTime([set(), set({ rpe: null })])).toMatchObject([{ eligible: false, why: "no_effort" }]);
  });
});

describe("matching the saved day", () => {
  const seen = lift();
  const match = (body: unknown) => matchDay(body, seen, TEST_USER, DATE).state;
  const bad = (over: object) => { const body = dayOf([seen]); Object.assign(body.training.sessions[0], over); return body; };

  it("gives advice for the same owner, date, lift and revision, with no target revision needed", () => {
    expect(matchDay(dayOf([lift(), seen]), seen, TEST_USER, DATE)).toMatchObject({ state: "advice", advice: [{ next: { reps: 9 } }] });
  });
  it.each([["newer revision", { rev: 5 }], ["older revision", { rev: 3 }], ["live lift", { status: "active" }], ["run", { kind: "run" }],
    ["different sets", { sets: [set()] }], ["different set revision", { sets: [{ ...seen.sets[0], rev: 3 }] }]])(
    "a %s is a changed copy", (_name, over) => { expect(match(bad(over))).toBe("changed"); });
  it("a lift that is absent or unreadable there is missing", () => {
    expect(match(dayOf([lift()]))).toBe("missing");
    expect(match({ ...dayOf([]), training: { sessions: [], unreadable: [{ id: seen.id, status: "finished", rev: 4 }] } })).toBe("missing");
  });
  it.each([["another owner", dayOf([seen], OTHER)], ["another date", dayOf([seen], TEST_USER, "2027-03-10")], ["nothing", null],
    ["no training", { accountId: TEST_USER, date: DATE }], ["a set that does not parse", bad({ sets: [{ id: "x" }] })],
    ["a figure as text", bad({ sets: [{ ...seen.sets[0], reps: "8" }] })]])(
    "an answer with %s is a failed read", (_name, body) => { expect(match(body)).toBe("failed"); });
});

describe("the real client's copy", () => {
  setUpDevices();
  it("carries the server's revisions once synced, also after a correction", async () => {
    const { session } = await begin();
    const setId = randomUUID();
    await record(session.id, { type: "set_add", setId, exercise: "Row" });
    await record(session.id, { type: "set_complete", setId, baseRev: 1, actual: { load: 20, unit: "kg", reps: 8, rpe: 7 } });
    clock(30);
    await record(session.id, { type: "finish" });
    await sync();
    const advised = async () => {
      const [entry] = await held();
      expect(entry.sync).toBe("synced");
      const row = db.sessions(USER_ID)[0];
      const stored = { ...entry.session, rev: row.rev as number, status: row.status as "finished", sets: row.sets as TrainingSet[] };
      return matchDay(dayOf([stored], USER_ID, "2027-03-10"), entry.session, USER_ID, "2027-03-10");
    };
    expect(await advised()).toMatchObject({ state: "advice", advice: [{ next: { reps: 9 } }] });
    await record(session.id, { type: "set_update", setId, baseRev: 2, patch: { rpe: 9 } });
    await sync();
    expect(await advised()).toMatchObject({ state: "advice", advice: [{ next: { reps: 8 } }] });
  });
});

describe("the action on the review", () => {
  let h: AccountHandle;
  let store: TrainingStore;
  let answer: () => Response | Promise<Response>;
  let calls: { url: string; method: string; account: string | null }[];
  const change = vi.fn();
  const open = vi.fn(async () => null);
  const resend = vi.fn(async () => undefined);
  const reads = () => calls.filter((c) => c.url.startsWith("/api/training/day"));
  const online = (value: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);

  beforeEach(async () => {
    h = await resetTestAccount();
    store = { h, change, open, sync: resend } as unknown as TrainingStore;
    [change, open, resend].forEach((fn) => fn.mockClear());
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", account: new Headers(init?.headers).get("x-smc-account") });
      return url.startsWith("/api/training/day") ? answer() : Response.json({ linked: null, candidates: [] });
    }));
  });
  afterEach(() => {
    cleanup();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(change).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const review = (session: TrainingSession, over: { readOnly?: boolean; synced?: boolean } = {}) =>
    <SessionReview store={store} session={session} readOnly={false} synced {...over} />;
  const button = () => screen.queryByRole("button", { name: "Next time" });
  const ask = () => fireEvent.click(button()!);
  const again = () => fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  const settled = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  const ADVICE = "Try 20 kg, 9 reps";
  const held = () => { let send!: (r: Response) => void; answer = () => new Promise((r) => { send = r; }); return (r: Response) => send(r); };

  it("reads nothing until it is tapped, then shows the example, its reason and the unchanged record", async () => {
    const session = lift({ sets: [set(), set({ exercise: "Pull-up", bodyweight: true, load: null, unit: null })] });
    answer = () => Response.json(dayOf([session]));
    render(review(session));
    await settled();
    expect(reads()).toEqual([]);
    ask();
    await screen.findByText(ADVICE);
    expect(screen.getByText(/adds one rep at the same weight/)).toBeTruthy();
    expect(screen.getByText(/not bodyweight sets/)).toBeTruthy();
    expect(screen.getByText("20 kg, 8 reps, effort 7")).toBeTruthy();
    expect(reads()).toEqual([{ url: `/api/training/day?date=${DATE}`, method: "GET", account: TEST_USER }]);
  });

  it("is offered in production builds too", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const session = lift();
    answer = () => Response.json(dayOf([session]));
    render(review(session));
    expect(button()).not.toBeNull();
    ask();
    await screen.findByText(ADVICE);
  });

  it.each<[string, TrainingSession, object]>([
    ["a run", lift({ kind: "run", sets: [] }), {}],
    ["a session closed to changes", lift(), { readOnly: true }],
    ["an unfinished lift", lift({ status: "paused", endedAt: null }), {}],
  ])("is not offered for %s", async (_name, session, over) => {
    render(review(session, over));
    await settled();
    expect(button()).toBeNull();
  });

  it.each<[string, (s: TrainingSession) => Response, RegExp, boolean]>([
    ["changed", (s) => Response.json(dayOf([{ ...s, rev: 5 }])), /different copy of this lift/, true],
    ["missing", () => Response.json(dayOf([])), /can't be read in your account's saved day/, true],
    ["an unreadable plan", () => Response.json({ error: "plan_unreadable" }, { status: 409 }), /saved day couldn't be read/, false],
    ["refused", () => Response.json({ error: "not_found" }, { status: 404 }), /saved day couldn't be read/, false],
    ["unavailable", () => Response.json({ error: "unavailable" }, { status: 503 }), /saved day couldn't be read/, false],
    ["not JSON", () => new Response("<html>"), /saved day couldn't be read/, false],
    ["lost", () => { throw new TypeError("Failed to fetch"); }, /saved day couldn't be read/, false],
  ])("a read that is %s says so, and a retry can succeed", async (_name, first, words, refreshes) => {
    const session = lift();
    answer = () => first(session);
    render(review(session));
    ask();
    await screen.findByText(words);
    expect(screen.queryByText(/^Try 20 kg/)).toBeNull();
    answer = () => Response.json(dayOf([session]));
    again();
    await screen.findByText(ADVICE);
    expect(screen.queryByText(words)).toBeNull();
    expect(open.mock.calls).toEqual(refreshes ? [[session.id]] : []);
  });

  it("a copy changed elsewhere: the retry fetches it, and advice comes from the new copy once it is on the screen", async () => {
    const session = lift();
    const newer = { ...session, rev: 5, sets: [{ ...session.sets[0], rev: 3, rpe: 9 }] };
    answer = () => Response.json(dayOf([newer]));
    const { rerender } = render(review(session));
    ask();
    await screen.findByText(/different copy of this lift/);
    again();
    expect(open).toHaveBeenCalledWith(session.id);
    await waitFor(() => expect(reads()).toHaveLength(2));
    rerender(review(newer)); // what the store shows once the account has answered
    await settled();
    expect(screen.queryByText(/different copy of this lift/)).toBeNull();
    ask();
    await screen.findByText("Try 20 kg, 8 reps");
  });

  it("a sign-in the server sees first shows nothing and does not stay on reading", async () => {
    const session = lift();
    answer = () => Response.json({ error: "account_mismatch" }, { status: 409 });
    render(review(session));
    ask();
    expect(screen.getByText(/Reading your saved lift/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Reading your saved lift/)).toBeNull());
    expect((button() as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/^Try 20 kg/)).toBeNull();
  });

  it("a lift with no sets says so", async () => {
    const session = lift({ sets: [] });
    answer = () => Response.json(dayOf([session]));
    render(review(session));
    ask();
    await screen.findByText("No sets were recorded in this lift");
  });

  it("offline it asks nothing, and reads on a retry once back online", async () => {
    const session = lift();
    answer = () => Response.json(dayOf([session]));
    online(false);
    render(review(session));
    ask();
    await screen.findByText("Next time needs a connection");
    expect(reads()).toEqual([]);
    online(true);
    again();
    await screen.findByText(ADVICE);
  });

  it("an unsent lift asks nothing and sends what waits on a retry; once saved the line is gone", async () => {
    const session = lift();
    answer = () => Response.json(dayOf([session]));
    const { rerender } = render(review(session, { synced: false }));
    ask();
    await screen.findByText(/isn't fully saved/);
    again();
    expect(resend).toHaveBeenCalledTimes(1);
    expect(reads()).toEqual([]);
    rerender(review(session));
    expect(screen.queryByText(/isn't fully saved/)).toBeNull();
    ask();
    await screen.findByText(ADVICE);
  });

  it.each<[string, (s: TrainingSession) => TrainingSession]>([
    ["revision", (s) => ({ ...s, rev: s.rev + 1 })], ["session", (s) => ({ ...s, id: randomUUID() })]])(
    "another %s drops the answer, and one that arrives late", async (_name, next) => {
      const session = lift();
      answer = () => Response.json(dayOf([session]));
      const { rerender } = render(review(session));
      ask();
      await screen.findByText(ADVICE);
      rerender(review(next(session)));
      expect(screen.queryByText(ADVICE)).toBeNull();

      rerender(review(session));
      const send = held();
      ask();
      await waitFor(() => expect(reads()).toHaveLength(2));
      rerender(review(next(session)));
      expect((button() as HTMLButtonElement).disabled).toBe(false);
      send(Response.json(dayOf([session])));
      await settled();
      expect(screen.queryByText(ADVICE)).toBeNull();
    });

  it("a late answer does not replace the one asked for after it", async () => {
    const session = lift();
    const newer = { ...session, rev: 5, sets: [{ ...session.sets[0], rev: 3, rpe: 9 }] };
    const send = held();
    const { rerender } = render(review(session));
    ask();
    await waitFor(() => expect(reads()).toHaveLength(1));
    rerender(review(newer));
    answer = () => Response.json(dayOf([newer]));
    ask();
    await screen.findByText("Try 20 kg, 8 reps");
    send(Response.json(dayOf([session])));
    await settled();
    expect(screen.getByText("Try 20 kg, 8 reps")).toBeTruthy();
    expect(screen.queryByText(ADVICE)).toBeNull();
  });

  it("another account leaves nothing: not the shown advice, nor an answer on its way", async () => {
    const session = lift();
    answer = () => Response.json(dayOf([session]));
    render(review(session));
    ask();
    await screen.findByText(ADVICE);
    const send = held();
    ask();
    await waitFor(() => expect(reads()).toHaveLength(2));
    act(() => { unbindAccount(); bindAccount(OTHER); });
    expect(button()).toBeNull();
    send(Response.json(dayOf([session])));
    await settled();
    expect(screen.queryByText(ADVICE)).toBeNull();
    expect(button()).toBeNull();
  });

  it("advice already shown goes when the account does, and the old handle reads nothing more", async () => {
    const session = lift();
    answer = () => Response.json(dayOf([session]));
    render(review(session));
    ask();
    await screen.findByText(ADVICE);
    act(() => { unbindAccount(); });
    expect(screen.queryByText(ADVICE)).toBeNull();
    await expect(readNextTime(h, session)).rejects.toThrow("account changed");
    expect(reads()).toHaveLength(1);
  });
});
