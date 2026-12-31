// @vitest-environment jsdom
/** "Next time" on a finished lift: example rule, match against saved day, and SessionReview action. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionReview from "@/components/training/SessionReview";
import type { TrainingStore } from "@/components/training/store";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { matchDay, nextTime, readNextTime, type RuleSet } from "@/lib/training/next-time";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { liveSets } from "@/lib/training/shared";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { begin, clock, db, held, record, setUpDevices, sync } from "@/tests/fixtures/jados-health/training-devices";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { ACCOUNT_B, deferred, jsonRes, lost, TZ_LA } from "./_body_fixtures";
import { btnDisabled, clickBtn, goneText, seesAll, setOnline, settled, teardownDomTest } from "./_body_harness";

const START = "2027-03-10T04:00:00.000Z";
const DATE = "2027-03-09";
const ADVICE = "Try 20 kg, 9 reps";
const ADVICE_8 = "Try 20 kg, 8 reps";

const set = (over: Partial<TrainingSet> = {}): TrainingSet => ({
  id: randomUUID(), exercise: "Row", done: true, doneAt: START, addedAt: START, removedAt: null,
  rev: 2, load: 20, unit: "kg", reps: 8, rpe: 7, side: null, group: null, suggestion: null, bodyweight: false, ...over,
});
const lift = (over: Partial<TrainingSession> = {}): TrainingSession => ({
  id: randomUUID(), kind: "lift", origin: "web", tz: TZ_LA, status: "finished", startedAt: START,
  endedAt: "2027-03-10T05:00:00.000Z", pauses: [],
  details: { title: null, notes: null, rpe: null, activeKcal: null, distanceM: null }, detailsRev: 1,
  sets: [set()], rest: null, history: [], rev: 4, ...over,
});
const dayOf = (sessions: TrainingSession[], accountId = TEST_USER, date = DATE) => ({
  accountId, date, day: { status: "needs_profile", targets: null, slots: [], complete: false },
  training: {
    unreadable: [] as unknown[],
    sessions: sessions.map(({ id, rev, detailsRev, kind, status, tz, startedAt, sets }) => (
      { id, rev, detailsRev, kind, status, tz, startedAt, sets: liveSets({ sets }) }
    )),
  },
});

describe("the example rule", () => {
  const one = (over: Partial<RuleSet>) => nextTime([set(over)])[0];
  it.each<[number, number, string]>([
    [7, 9, "one_more_rep"], [8, 9, "one_more_rep"], [8.5, 8, "same_again"], [9, 8, "same_again"], [10, 8, "same_again"],
  ])("8 reps at effort %s gives %s at the same load", (rpe, reps, why) => {
    expect(one({ rpe })).toMatchObject({ eligible: true, why, next: { load: 20, unit: "kg", reps }, last: { reps: 8, rpe } });
  });
  it.each<[string, Partial<RuleSet>]>([
    ["no_completed_set", { done: false }], ["no_load", { load: null, unit: null }],
    ["no_load", { load: 0 }], ["no_load", { load: -5 }], ["no_load", { unit: null }], ["no_reps", { reps: null }],
    ["reps_range", { reps: 0 }], ["reps_range", { reps: 100 }], ["no_effort", { rpe: null }],
  ])("says %s and gives no figures for %o", (why, over) => {
    expect(one(over)).toMatchObject({ eligible: false, why });
    expect(one(over)).not.toHaveProperty("next");
  });
  it("covers 1 to 99 reps, keeps unit, picks last completed set per exercise, and rejects missing effort", () => {
    expect(one({ reps: 1, unit: "lb" })).toMatchObject({ next: { reps: 2, unit: "lb" } });
    expect(one({ reps: 99, rpe: 9 })).toMatchObject({ next: { reps: 99 } });
    const sets = [
      set({ reps: 5 }), set({ exercise: "Squat", load: 80, rpe: 9 }),
      set({ exercise: " row ", reps: 6, doneAt: "2027-03-10T03:00:00.000Z" }),
      set({ reps: 11, removedAt: START }), set({ reps: 12, done: false }), set({ exercise: "Press", done: false }),
    ];
    const before = structuredClone(sets);
    expect(nextTime(sets)).toMatchObject([
      { exercise: "Row", next: { reps: 7 } }, { exercise: "Squat", next: { load: 80, reps: 8 } },
      { exercise: "Press", why: "no_completed_set", last: null },
    ]);
    expect(sets).toEqual(before);
    expect(nextTime([set(), set({ rpe: null })])).toMatchObject([{ eligible: false, why: "no_effort" }]);
  });
});

describe("the example rule for one side at a time and for bodyweight", () => {
  const left = (over: Partial<RuleSet> = {}) => set({ side: "left", ...over }), right = (over: Partial<RuleSet> = {}) => set({ side: "right", ...over });
  const body = (over: Partial<RuleSet> = {}) => set({ bodyweight: true, load: null, unit: null, ...over });
  it("lets the weaker side decide, whichever was done last", () => {
    expect(nextTime([left({ reps: 10 }), right({ reps: 8 })])).toMatchObject([{ weaker: true, last: { side: "right" }, next: { load: 20, reps: 9 } }]);
    expect(nextTime([left({ load: 15 }), right({ reps: 6 })])).toMatchObject([{ weaker: true, last: { side: "left" }, next: { load: 15, reps: 9 } }]);
    expect(nextTime([left(), right()])).toMatchObject([{ weaker: false, last: { side: "right" }, next: { reps: 9 } }]);
    expect(nextTime([left()])).toMatchObject([{ weaker: false, last: { side: "left" }, next: { reps: 9 } }]);
  });
  it("takes the effort of the second side for both, and the harder of two", () => {
    expect(nextTime([left({ reps: 6, rpe: null }), right()])).toMatchObject([{ last: { side: "left", rpe: null }, next: { reps: 7 }, why: "one_more_rep" }]);
    expect(nextTime([left({ rpe: 9.5 }), right({ rpe: 7 })])).toMatchObject([{ next: { reps: 8 }, why: "same_again" }]);
    expect(nextTime([left({ rpe: null }), right({ rpe: null })])).toMatchObject([{ eligible: false, why: "no_effort" }]);
  });
  it("compares no sides that were recorded in different ways", () => {
    for (const other of [right({ unit: "lb" }), right({ bodyweight: true, load: null, unit: null })]) {
      expect(nextTime([left(), other])).toMatchObject([{ eligible: false, why: "sides_differ", weaker: false }]);
    }
    expect(nextTime([left({ reps: null }), right()])).toMatchObject([{ eligible: false, why: "no_reps" }]);
  });
  it("gives bodyweight more reps, and something harder once every set reached the top", () => {
    expect(nextTime([body()])).toMatchObject([{ next: { load: null, unit: null, bodyweight: true, reps: 9 }, why: "one_more_rep" }]);
    expect(nextTime([body({ load: 0, unit: "kg", rpe: 9 })])).toMatchObject([{ next: { load: null, reps: 8 }, why: "same_again" }]);
    expect(nextTime([body({ load: 5, unit: "kg" })])).toMatchObject([{ next: { load: 5, unit: "kg", bodyweight: true, reps: 9 } }]);
    expect(nextTime([body({ load: -20, unit: "lb" })])).toMatchObject([{ next: { load: -20, reps: 9 } }]);
    expect(nextTime([body({ reps: 10 }), body({ reps: 11 })], 10)).toMatchObject([{ why: "harder", next: { reps: 10 } }]);
    expect(nextTime([body({ reps: 9 }), body({ reps: 10 })], 10)).toMatchObject([{ why: "one_more_rep", next: { reps: 11 } }]);
    expect(nextTime([body({ reps: 14 })])).toMatchObject([{ why: "one_more_rep" }]); expect(nextTime([body({ reps: 15 })])).toMatchObject([{ why: "harder" }]);
  });
});

describe("matching the saved day", () => {
  const seen = lift();
  const match = (body: unknown) => matchDay(body, seen, TEST_USER, DATE).state;
  const bad = (over: object) => {
    const body = dayOf([seen]);
    Object.assign(body.training.sessions[0], over);
    return body;
  };
  it("gives advice for the same owner, date, lift and revision, and treats absent/unreadable as missing", () => {
    expect(matchDay(dayOf([lift(), seen]), seen, TEST_USER, DATE))
      .toMatchObject({ state: "advice", advice: [{ next: { reps: 9 } }] });
    expect(match(dayOf([lift()]))).toBe("missing");
    expect(match({ ...dayOf([]), training: { sessions: [], unreadable: [{ id: seen.id, status: "finished", rev: 4 }] } }))
      .toBe("missing");
  });
  it.each<[string, string, unknown]>([
    ["changed", "newer revision", bad({ rev: 5 })], ["changed", "older revision", bad({ rev: 3 })],
    ["changed", "live lift", bad({ status: "active" })], ["changed", "run", bad({ kind: "run" })],
    ["changed", "different sets", bad({ sets: [set()] })],
    ["changed", "different set revision", bad({ sets: [{ ...seen.sets[0], rev: 3 }] })],
    ["failed", "another owner", dayOf([seen], ACCOUNT_B)],
    ["failed", "another date", dayOf([seen], TEST_USER, "2027-03-10")],
    ["failed", "nothing", null], ["failed", "no training", { accountId: TEST_USER, date: DATE }],
    ["failed", "a set that does not parse", bad({ sets: [{ id: "x" }] })],
    ["failed", "a figure as text", bad({ sets: [{ ...seen.sets[0], reps: "8" }] })],
  ])("classifies %s: %s", (state, _name, body) => { expect(match(body)).toBe(state); });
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
  const review = (s: TrainingSession, over: { readOnly?: boolean; synced?: boolean } = {}) =>
    <SessionReview store={store} session={s} readOnly={false} synced {...over} />;
  const btn = () => screen.queryByRole("button", { name: "Next time" });
  const ask = () => fireEvent.click(btn()!);
  const again = () => clickBtn("Try again");
  const holdRes = () => { const d = deferred<Response>(); answer = () => d.promise; return (r: Response) => d.resolve(r); };
  const newerOf = (s: TrainingSession) => ({ ...s, rev: 5, sets: [{ ...s.sets[0], rev: 3, rpe: 9 }] });
  const mount = (s = lift(), over?: { readOnly?: boolean; synced?: boolean }) => {
    answer = () => jsonRes(dayOf([s]));
    return { session: s, view: render(review(s, over)) };
  };
  const mountAsk = async (s = lift(), text: string | RegExp = ADVICE, over?: { readOnly?: boolean; synced?: boolean }) => {
    const ctx = mount(s, over);
    ask();
    await screen.findByText(text);
    return ctx;
  };

  beforeEach(async () => {
    setOnline(true);
    h = await resetTestAccount();
    store = { h, change, open, sync: resend } as unknown as TrainingStore;
    [change, open, resend].forEach((fn) => fn.mockClear());
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", account: new Headers(init?.headers).get("x-smc-account") });
      return url.startsWith("/api/training/day") ? answer() : jsonRes({ linked: null, candidates: [] });
    }));
  });
  afterEach(() => {
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(change).not.toHaveBeenCalled();
    teardownDomTest();
  });

  it("reads nothing until tapped, shows advice in production too, and omits ineligible sessions", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mount(lift({ sets: [set(), set({ exercise: "Pull-up", bodyweight: true, load: null, unit: null })] }));
    await settled();
    expect(reads()).toEqual([]);
    expect(btn()).not.toBeNull();
    ask();
    await screen.findByText(ADVICE);
    seesAll([/adds one rep at the same weight\./, "Try bodyweight, 9 reps", /adds one rep\.$/, "20 kg, 8 reps, effort 7"]);
    expect(reads()).toEqual([{ url: `/api/training/day?date=${DATE}`, method: "GET", account: TEST_USER }]);
  });
  it("says which side decided, and names the harder movement, by the most reps that the program asks for", async () => {
    const body = { bodyweight: true, load: null, unit: null, reps: 10 }, doc = buildProgramFromTemplate("strength-foundation", { today: "2027-03-08", equipment: "bodyweight" });
    writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc)); // Its days ask for 6 to 10 reps, and this first week for 6 to 8.
    const s = lift({ sets: [set({ side: "left", reps: 6 }), set({ side: "right" }), set({ exercise: "Push-up", ...body }), set({ exercise: "Pull-up", ...body })],
      details: { ...lift().details, title: doc.days[0].name } });
    mount(s); ask(); await screen.findByText("Try 20 kg, 7 reps");
    seesAll(["Weaker side: left, 20 kg, 6 reps, effort 7", "Try Diamond push-up, or add a little weight", "Try a harder version, or add a little weight"]);
    expect(screen.getAllByText("Every set reached 10 reps, so more reps stop helping.")).toHaveLength(2);
  });
  it.each<[string, TrainingSession, object]>([
    ["a run", lift({ kind: "run", sets: [] }), {}],
    ["a session closed to changes", lift(), { readOnly: true }],
    ["an unfinished lift", lift({ status: "paused", endedAt: null }), {}],
  ])("is not offered for %s", async (_name, s, over) => {
    render(review(s, over));
    await settled();
    expect(btn()).toBeNull();
  });

  it.each<[string, (s: TrainingSession) => Response, RegExp, boolean]>([
    ["changed", (s) => jsonRes(dayOf([{ ...s, rev: 5 }])), /different copy of this lift/, true],
    ["missing", () => jsonRes(dayOf([])), /can't be read in your account's saved day/, true],
    ["an unreadable plan", () => jsonRes({ error: "plan_unreadable" }, 409), /saved day couldn't be read/, false],
    ["refused", () => jsonRes({ error: "not_found" }, 404), /saved day couldn't be read/, false],
    ["unavailable", () => jsonRes({ error: "unavailable" }, 503), /saved day couldn't be read/, false],
    ["not JSON", () => new Response("<html>"), /saved day couldn't be read/, false],
    ["lost", lost, /saved day couldn't be read/, false],
  ])("a read that is %s says so, and a retry can succeed", async (_name, first, words, refreshes) => {
    const s = lift();
    answer = () => first(s);
    render(review(s));
    ask();
    await screen.findByText(words);
    goneText([/^Try 20 kg/]);
    answer = () => jsonRes(dayOf([s]));
    again();
    await screen.findByText(ADVICE);
    goneText([words]);
    expect(open.mock.calls).toEqual(refreshes ? [[s.id]] : []);
  });

  it("a copy changed elsewhere: retry fetches it, advice comes from the new copy once shown", async () => {
    const s = lift();
    const newer = newerOf(s);
    answer = () => jsonRes(dayOf([newer]));
    const { rerender } = render(review(s));
    ask();
    await screen.findByText(/different copy of this lift/);
    again();
    expect(open).toHaveBeenCalledWith(s.id);
    await waitFor(() => expect(reads()).toHaveLength(2));
    rerender(review(newer));
    await settled();
    goneText([/different copy of this lift/]);
    ask();
    await screen.findByText(ADVICE_8);
  });

  it("keeps the focus on Next time while it reads, asks once, and takes the focus back from Try again", async () => {
    const { session } = mount();
    let send = holdRes();
    btn()!.focus();
    ask();
    ask();
    expect([document.activeElement, btnDisabled(btn()!), btn()!.getAttribute("aria-busy")]).toEqual([btn(), false, "true"]);
    await waitFor(() => expect(reads()).toHaveLength(1));
    send(jsonRes({ error: "unavailable" }, 503));
    const retry = await screen.findByRole("button", { name: "Try again" });
    send = holdRes();
    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(btn());
    send(jsonRes(dayOf([session])));
    await screen.findByText(ADVICE);
    expect([document.activeElement, btn()!.hasAttribute("aria-busy")]).toEqual([btn(), false]);
  });

  it("handles sign-in mismatch, empty sets, offline retry, and unsent retry", async () => {
    answer = () => jsonRes({ error: "account_mismatch" }, 409);
    const v1 = render(review(lift()));
    ask();
    seesAll([/Reading your saved lift/]);
    await waitFor(() => goneText([/Reading your saved lift/]));
    expect(btnDisabled(btn()!)).toBe(false);
    goneText([/^Try 20 kg/]);
    v1.unmount();

    const v2 = await mountAsk(lift({ sets: [] }), "No sets were recorded in this lift");
    v2.view.unmount();

    calls = [];
    setOnline(false);
    const v3 = await mountAsk(lift(), "Next time needs a connection");
    expect(reads()).toEqual([]);
    const still = screen.getByRole("button", { name: "Try again" });
    still.focus();
    fireEvent.click(still);
    expect(document.activeElement?.textContent).toBe("Try again");
    setOnline(true);
    again();
    await screen.findByText(ADVICE);
    v3.view.unmount();

    calls = [];
    const { session, view } = await mountAsk(lift(), /isn't fully saved/, { synced: false });
    again();
    expect([resend.mock.calls.length, reads()]).toEqual([1, []]);
    view.rerender(review(session));
    goneText([/isn't fully saved/]);
    ask();
    await screen.findByText(ADVICE);
  });

  it.each<[string, (s: TrainingSession) => TrainingSession]>([
    ["revision", (s) => ({ ...s, rev: s.rev + 1 })], ["session", (s) => ({ ...s, id: randomUUID() })],
  ])("another %s drops the answer, and one that arrives late", async (_name, next) => {
    const { session, view } = await mountAsk();
    view.rerender(review(next(session)));
    goneText([ADVICE]);
    view.rerender(review(session));
    const send = holdRes();
    ask();
    await waitFor(() => expect(reads()).toHaveLength(2));
    view.rerender(review(next(session)));
    expect(btnDisabled(btn()!)).toBe(false);
    send(jsonRes(dayOf([session])));
    await settled();
    goneText([ADVICE]);
  });

  it("a late answer does not replace the one asked for after it", async () => {
    const s = lift();
    const newer = newerOf(s);
    const send = holdRes();
    const { rerender } = render(review(s));
    ask();
    await waitFor(() => expect(reads()).toHaveLength(1));
    rerender(review(newer));
    answer = () => jsonRes(dayOf([newer]));
    ask();
    await screen.findByText(ADVICE_8);
    send(jsonRes(dayOf([s])));
    await settled();
    seesAll([ADVICE_8]);
    goneText([ADVICE]);
  });

  it("another account leaves nothing: not shown advice, nor an answer on its way", async () => {
    const { session } = await mountAsk();
    const send = holdRes();
    ask();
    await waitFor(() => expect(reads()).toHaveLength(2));
    act(() => { unbindAccount(); bindAccount(ACCOUNT_B); });
    expect(btn()).toBeNull();
    send(jsonRes(dayOf([session])));
    await settled();
    goneText([ADVICE]);
    expect(btn()).toBeNull();
  });

  it("advice already shown goes when the account does, and the old handle reads nothing more", async () => {
    const { session } = await mountAsk();
    act(() => { unbindAccount(); });
    goneText([ADVICE]);
    await expect(readNextTime(h, session)).rejects.toThrow("account changed");
    expect(reads()).toHaveLength(1);
  });
});
