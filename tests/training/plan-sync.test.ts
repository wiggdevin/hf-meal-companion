// @vitest-environment jsdom
/** The training plan on several phones of one account: the phone's own code against the real route over a Supabase stand-in. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { dropPlan, keepPlan, keptPlans, keptPlansNow, planName, subscribeKeptPlans, switchPlan } from "@/lib/training/other-plan";
import { syncTrainingPlan } from "@/lib/training/plan-sync";
import { buildProgramFromTemplate, type ProgramDoc } from "@/lib/training/program-builder";
import { raceProgram } from "@/lib/training/race-plan";
import { SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";
import { stopPlan } from "@/lib/training/stop-plan";
import { readTrainingPlan } from "@/lib/coach/training-plan-client";
import { claimsOf, makeFakeSupabase, repeatUuid, type DbRow } from "@/tests/server/_helpers";

const [A, B] = [repeatUuid("a"), repeatUuid("b")], SAVED = "training-plan-saved";
let rows: DbRow[], down: boolean, now: number, h: AccountHandle, who: string;
const getClaims = vi.fn();
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => makeFakeSupabase({ training_plans: rows }, { auth: { getClaims }, onQuery: (s) => {
  if (down) return { data: null, error: { code: "PGRST205", message: "no such table" } };
  return s.op === "insert" && rows.some((r) => r.user_id === (s.payload as DbRow).user_id) ? { data: null, error: { code: "23505", message: "duplicate" } } : undefined;
} }) }));
const route = await import("@/app/api/training/plan/route");

type Call = { method: string; body?: { baseRev: number; program: ProgramDoc | null; week: { name: string } | null } };
let calls: Call[] = [];
/** The network: `before` and `after` run around the route's answer. */
const net = (hooks: { before?: (c: Call) => void; after?: (c: Call) => void } = {}) => (async (url: string, init: RequestInit = {}) => {
  const call: Call = { method: init.method ?? "GET", ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) };
  calls = [...calls, call]; hooks.before?.(call);
  const answer = await (call.method === "POST" ? route.POST : route.GET)(new Request(`https://app.test${url}`, { method: call.method, headers: init.headers, ...(init.body ? { body: init.body } : {}) }));
  hooks.after?.(call); return answer;
}) as typeof fetch;
const sync = (hooks?: Parameters<typeof net>[0]) => { now += 61_000; return syncTrainingPlan(h, { fetchImpl: net(hooks), now: () => now }); };
const methods = async (work: () => Promise<unknown>) => { calls = []; await work(); return calls.map((c) => c.method).join(" "); };

/** Each phone has its own storage; one of them is in the hand. */
const phones = new Map<string, [string, string][]>(); let inHand = "";
function phone(name: string) {
  phones.set(inHand, Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
  localStorage.clear(); for (const [k, v] of phones.get(name) ?? []) localStorage.setItem(k, v);
  inHand = name;
}
const build = (day: string, days: 2 | 3 | 4 = 3) => buildProgramFromTemplate("strength-foundation", { today: day, days });
const weekOf = (doc: ProgramDoc, over: object = {}) => ({ start: doc.schedule.start, count: doc.schedule.count, name: doc.name, ...over });
const put = (program: object | null, week: object | null) => { for (const [key, v] of [[PROGRAM_DOC_KEY, program], [SCHEDULE_KEY, week]] as const) if (v) writeAccountItem(h, key, JSON.stringify(v)); else removeAccountItem(h, key); };
const held = () => [PROGRAM_DOC_KEY, SCHEDULE_KEY].map((k) => JSON.parse(readAccountItem(h, k) ?? "null"));
const stored = () => rows.map((r) => [r.user_id, r.rev, r.program, r.week]);
const again = () => { rows = []; localStorage.clear(); phones.clear(); inHand = "one"; };
/** The names of the plans that gave way and are kept on this phone. */
const kept = () => keptPlans(h).map(planName);
const moved = (doc: ProgramDoc): ProgramDoc => ({ ...doc, days: doc.days.map((d, i) => (i ? d : { ...d, weekday: 6 })) });

const MARCH = build("2027-03-10"), APRIL = build("2027-04-05", 4), MARCH_WEEK = weekOf(MARCH), HAND = { count: 2, start: "2027-03-01", name: "By hand" };
beforeEach(() => {
  getClaims.mockImplementation(async () => claimsOf(who)); setRateLimitStore(memoryRateLimitStore()); [rows, down, now, who, calls] = [[], false, Date.parse("2027-04-10T12:00:00Z"), A, []];
  phones.clear(); inHand = "one"; localStorage.clear(); unbindAccount(); h = bindAccount(A);
});
afterEach(() => { vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("one account on several phones", () => {
  it("brings a plan to a phone that has none, tells the page, and later its changes and its removal both ways", async () => {
    put(MARCH, MARCH_WEEK); await sync(); expect(stored()).toEqual([[A, 1, MARCH, MARCH_WEEK]]);
    phone("two"); const told = vi.fn(); for (const e of [PROGRAM_CHANGED, SCHEDULE_CHANGED]) window.addEventListener(e, told);
    await sync(); for (const e of [PROGRAM_CHANGED, SCHEDULE_CHANGED]) window.removeEventListener(e, told); expect([held(), told.mock.calls.length]).toEqual([[MARCH, MARCH_WEEK], 2]);
    put(moved(MARCH), MARCH_WEEK); await sync(); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
    phone("one"); await sync(); expect(held()).toEqual([moved(MARCH), MARCH_WEEK]);
    put(null, null); await sync(); expect(stored()).toEqual([[A, 3, null, null]]); phone("two"); await sync(); expect(held()).toEqual([null, null]);
    phone("three"); await sync(); expect([held(), rows[0].rev]).toEqual([[null, null], 3]);
  });
  it("brings a race plan to the other phone, with the distance of every date", async () => {
    const race = raceProgram({ race: "marathon", date: "2027-09-19", weekly: 40_000, longest: 16_000, runs: 4, lifts: 2, unit: "km" }, { start: "2027-04-12", weeks: 23 }, build("2027-04-10", 4)), week = weekOf(race);
    put(race, week); await sync(); expect(stored()).toEqual([[A, 1, race, week]]); phone("two"); put(MARCH, MARCH_WEEK); await sync(); expect([held(), kept()]).toEqual([[race, week], ["Strength Foundation"]]);
  });
  it("brings the workouts that were moved in a week made by hand, also when the account had the week without them", async () => {
    const swapped = { ...HAND, moves: [{ from: "2027-03-01", to: "2027-03-02" }] };
    put(null, swapped); await sync(); expect(stored()).toEqual([[A, 1, null, swapped]]); phone("two"); await sync(); expect(held()).toEqual([null, swapped]);
    rows = [{ ...rows[0], week: HAND }]; await sync(); expect(stored()).toEqual([[A, 2, null, swapped]]); phone("one"); await sync(); expect([held(), kept(), rows[0].rev]).toEqual([[null, swapped], [], 2]);
  });
  it("does not take an empty phone for a removed plan", async () => {
    put(MARCH, MARCH_WEEK); await sync(); localStorage.clear(); await sync(); expect([held(), rows[0].rev]).toEqual([[MARCH, MARCH_WEEK], 1]);
  });
  it("leaves the plan of the account in use when both phones had one before, and keeps the other one where it was", async () => {
    put(MARCH, MARCH_WEEK); await sync();
    phone("two"); put(APRIL, weekOf(APRIL)); await sync(); expect([stored(), held()], "also when the other one was made later").toEqual([[[A, 1, MARCH, MARCH_WEEK]], [MARCH, MARCH_WEEK]]); expect(keptPlans(h).map((p) => [p.program, p.week].map((x) => JSON.parse(x!)))).toEqual([[APRIL, weekOf(APRIL)]]);
    phone("one"); await sync(); expect([held(), kept()], "nothing changes on the phone in daily use").toEqual([[MARCH, MARCH_WEEK], []]);
    phone("two"); expect(switchPlan(h, keptPlans(h)[0])).toBe(true); await sync(); phone("one"); await sync(); expect([held(), rows[0].rev], "until the person picks the other one").toEqual([[APRIL, weekOf(APRIL)], 2]);
  });
  it("does the same for a week made by hand, for a program without its week, and for a day far ahead", async () => {
    const FAR = build("2028-04-01"), same = { ...MARCH, name: "Same day" };
    for (const [first, second] of [[[MARCH, MARCH_WEEK], [null, { ...HAND, start: "2027-05-03" }]], [[null, HAND], [APRIL, null]], [[null, HAND], [null, { ...HAND, name: "Mine", start: "2027-05-03" }]], [[MARCH, null], [same, null]], [[MARCH, null], [FAR, null]]] as [[object | null, object | null], [object | null, object | null]][]) {
      again(); put(...first); await sync(); phone("two"); put(...second); await sync(); expect([held(), rows[0].rev]).toEqual([first, 1]);
      expect(keptPlans(h).map((p) => [p.program, p.week].map((x) => JSON.parse(x ?? "null")))).toEqual([second]); await sync(); expect(kept(), "once").toHaveLength(1);
    }
  });
  it("puts a plan back into an account where another phone removed the old one", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(null, null); await sync(); phone("two"); put(null, HAND); await sync(); expect(rows[0]).toMatchObject({ rev: 3, program: null, week: HAND });
  });
});

describe("a program that was stopped", () => {
  const started = async () => { put(MARCH, MARCH_WEEK); await sync(); phone("two"); await sync(); phone("one"); };
  it("goes from every phone and from the coach, and no phone with the old one brings it back", async () => {
    await started(); expect(readTrainingPlan(h, "2027-03-12")?.workouts).not.toEqual([]); expect(stopPlan(h, "program")).not.toBeNull(); expect([held(), readTrainingPlan(h, "2027-03-12")]).toEqual([[null, null], { days: [], workouts: [] }]);
    await sync(); await sync(); expect([held(), stored()]).toEqual([[null, null], [[A, 2, null, null]]]);
    phone("two"); expect(held()).toEqual([MARCH, MARCH_WEEK]); await sync(); expect([held(), kept(), rows[0].rev]).toEqual([[null, null], [], 2]);
    put(APRIL, weekOf(APRIL)); await sync(); phone("one"); await sync(); expect(held()).toEqual([APRIL, weekOf(APRIL)]);
  });
  it("comes back everywhere with Undo, also after the stop was sent", async () => {
    await started(); const undo = stopPlan(h, "program")!; await sync(); phone("two"); await sync(); phone("one"); expect(undo()).toBe(true); expect(held()).toEqual([MARCH, MARCH_WEEK]);
    await sync(); phone("two"); await sync(); expect([held(), rows[0].rev]).toEqual([[MARCH, MARCH_WEEK], 3]);
  });
  it("leaves a week that was planned by hand, and Undo writes over no newer plan", async () => {
    put(MARCH, HAND); expect(stopPlan(h, "program")!()).toBe(true); expect(held()).toEqual([MARCH, HAND]);
    const undo = stopPlan(h, "program")!; expect(held()).toEqual([null, HAND]); put(APRIL, weekOf(APRIL)); expect([undo(), held()]).toEqual([false, [APRIL, weekOf(APRIL)]]);
    put(null, HAND); expect(stopPlan(h, "program")).toBeNull();
  });
  it("is not stopped on a full phone, or for an account that has gone", async () => {
    put(MARCH, HAND); const full = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => undefined); expect([stopPlan(h, "program"), held()]).toEqual([null, [MARCH, HAND]]); full.mockRestore();
    const old = h; h = bindAccount(B); expect(stopPlan(old, "program")).toBeNull();
  });
});

describe("changes on two phones that did not see each other", () => {
  const both = async (onOne: () => void, onTwo: () => void) => {
    put(MARCH, MARCH_WEEK); await sync(); phone("two"); await sync(); phone("one"); onOne(); await sync(); phone("two"); onTwo(); await sync();
  };
  it("keeps the change on this phone in use, and the other one beside it", async () => {
    await both(() => put(moved(MARCH), { ...MARCH_WEEK, name: "Mornings" }), () => put(MARCH, { ...MARCH_WEEK, name: "Evenings" })); expect(stored()).toEqual([[A, 3, MARCH, { ...MARCH_WEEK, name: "Evenings" }]]); expect(keptPlans(h)).toHaveLength(1);
    again(); await both(() => put(APRIL, weekOf(APRIL)), () => put(moved(MARCH), MARCH_WEEK)); expect([held(), rows[0].rev, kept()]).toEqual([[moved(MARCH), MARCH_WEEK], 3, [APRIL.name]]);
    phone("one"); await sync(); expect([held(), kept()]).toEqual([[moved(MARCH), MARCH_WEEK], []]);
  });
  it("lets a removal stay, and keeps what the other phone changed", async () => {
    await both(() => put(APRIL, weekOf(APRIL)), () => put(null, null)); expect(stored()).toEqual([[A, 3, null, null]]); expect(kept()).toEqual([APRIL.name]);
    again(); await both(() => put(null, null), () => put(moved(MARCH), MARCH_WEEK)); expect([stored(), kept()], "nothing is no plan to keep").toEqual([[[A, 3, moved(MARCH), MARCH_WEEK]], []]);
  });
  it("only notes the new state when both made the same change", async () => {
    await both(() => put(moved(MARCH), MARCH_WEEK), () => put(moved(MARCH), MARCH_WEEK)); expect(rows[0].rev).toBe(2); expect(JSON.parse(readAccountItem(h, SAVED)!).rev).toBe(2);
  });
  it("looks again when the other phone was faster by a moment", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(moved(MARCH), MARCH_WEEK); let raced = false;
    expect(await methods(() => sync({ before: ({ method }) => { if (method === "POST" && !raced) { raced = true; rows = [{ ...rows[0], rev: 2, week: null }]; } } }))).toBe("GET POST GET POST");
    expect(stored()).toEqual([[A, 3, moved(MARCH), MARCH_WEEK]]);
    put(MARCH, null); expect(await methods(() => sync({ before: ({ method }) => { if (method === "POST") rows = [{ ...rows[0], rev: Number(rows[0].rev) + 1 }]; } })), "and then stops").toBe("GET POST GET POST");
    expect(held()).toEqual([MARCH, null]);
  });
});

describe("when the network or the account changes in between", () => {
  it("sends a change that was made while it was offline, once", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(moved(MARCH), MARCH_WEEK); const off = () => { throw new TypeError("offline"); };
    await expect(sync({ before: off })).rejects.toThrow("offline"); expect(rows[0].rev).toBe(1); await sync(); await sync(); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
  });
  it("knows its own plan again when the first answer was lost, in whatever order the database gives the keys", async () => {
    put(MARCH, MARCH_WEEK); await expect(sync({ after: ({ method }) => { if (method === "POST") throw new TypeError("lost"); } })).rejects.toThrow("lost");
    rows = [{ ...rows[0], program: Object.fromEntries(Object.entries(MARCH).reverse()) }]; expect(await methods(() => sync())).toBe("GET"); expect(JSON.parse(readAccountItem(h, SAVED)!).rev).toBe(1);
  });
  it("does not lose the next change when the first answer was lost", async () => {
    put(MARCH, MARCH_WEEK); await expect(sync({ after: ({ method }) => { if (method === "POST") throw new TypeError("lost"); } })).rejects.toThrow("lost"); expect([rows[0].rev, readAccountItem(h, SAVED)]).toEqual([1, null]);
    put(moved(MARCH), MARCH_WEEK); await sync(); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
  });
  const lost = () => expect(sync({ after: ({ method }) => { if (method === "POST") throw new TypeError("lost"); } })).rejects.toThrow("lost");
  it("knows its own plan when the answer was lost, so an Undo stays", async () => {
    put(MARCH, MARCH_WEEK); await lost(); put(null, null); await sync(); expect([stored(), held(), kept()], "a first plan").toEqual([[[A, 2, null, null]], [null, null], []]);
    put(MARCH, MARCH_WEEK); await sync(); put(APRIL, weekOf(APRIL)); await lost(); put(MARCH, MARCH_WEEK); await sync(); expect([stored(), kept()], "one that took the place of another").toEqual([[[A, 5, MARCH, MARCH_WEEK]], []]);
    put(MARCH, { ...MARCH_WEEK, start: "2027-03-24" }); await lost(); put(MARCH, { ...MARCH_WEEK, start: "2027-03-17" }); await sync(); expect([rows[0].rev, rows[0].week, kept()]).toEqual([7, { ...MARCH_WEEK, start: "2027-03-17" }, []]);
  });
  it("takes the change of another phone for one, also when it sent something before", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(APRIL, null); await expect(sync({ before: ({ method }) => { if (method === "POST") throw new TypeError("offline"); } })).rejects.toThrow("offline"); put(MARCH, MARCH_WEEK);
    rows = [{ ...rows[0], rev: 2, program: moved(MARCH) }]; await sync(); expect(held()).toEqual([moved(MARCH), MARCH_WEEK]);
    rows = [{ ...rows[0], rev: 3, program: APRIL, week: null }]; await sync(); expect([held(), rows[0].rev], "the plan that was sent once, now from the other phone").toEqual([[APRIL, null], 3]);
    put(MARCH, null); await sync(); rows = [{ ...rows[0], rev: 5, program: APRIL }]; await sync(); expect([held(), rows[0].rev]).toEqual([[APRIL, null], 5]);
    rows = [{ ...rows[0], rev: 6, program: MARCH }]; await sync(); expect([held(), rows[0].rev], "and one that did arrive before").toEqual([[MARCH, null], 6]);
  });
  it("knows a plan that arrives after the phone gave up on it", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(APRIL, null); await expect(sync({ before: ({ method }) => { if (method === "POST") throw new TypeError("slow"); } })).rejects.toThrow("slow"); put(MARCH, MARCH_WEEK); await sync();
    rows = [{ ...rows[0], rev: 2, program: APRIL, week: null }]; await sync(); expect([stored(), held(), kept()]).toEqual([[[A, 3, MARCH, MARCH_WEEK]], [MARCH, MARCH_WEEK], []]);
  });
  it("takes a plan that never left this phone for the change of another one when it comes weeks later", async () => {
    const offline = () => expect(sync({ before: ({ method }) => { if (method === "POST") throw new TypeError("offline"); } })).rejects.toThrow("offline");
    put(MARCH, MARCH_WEEK); await sync(); put(APRIL, null); await offline(); put(MARCH, MARCH_WEEK); await sync(); now += 14 * 86_400_000;
    rows = [{ ...rows[0], rev: 2, program: APRIL, week: null }]; await sync(); expect([held(), rows[0].rev, kept()], "and keeps the one it had, because nobody can be sure").toEqual([[APRIL, null], 2, [MARCH.name]]);
  });
  it("loses no plan when the person took the change back long after its answer was lost", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(null, HAND); await lost(); put(MARCH, MARCH_WEEK); now += 20 * 60_000; await sync(); expect([held(), kept()]).toEqual([[null, HAND], [MARCH.name]]);
    expect(switchPlan(h, keptPlans(h)[0])).toBe(true); await sync(); await sync(); expect([stored(), kept()]).toEqual([[[A, 3, MARCH, MARCH_WEEK]], ["By hand"]]);
  });
  it("knows its first plan when the answer was lost, also the day after", async () => {
    put(MARCH, MARCH_WEEK); await lost(); put(moved(MARCH), MARCH_WEEK); now += 86_400_000; await sync(); expect([stored(), kept()]).toEqual([[[A, 2, moved(MARCH), MARCH_WEEK]], []]);
  });
  it("lets no slow answer hide the next change of another phone", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(moved(MARCH), MARCH_WEEK); now += 61_000; const run = (fetchImpl: typeof fetch) => syncTrainingPlan(h, { fetchImpl, now: () => now }), fast = net();
    const slow = (async (url: string, init?: RequestInit) => { const answer = await fast(url, init); if (init?.method === "POST") await new Promise((done) => setTimeout(done, 80)); return answer; }) as typeof fetch, first = run(slow);
    await vi.waitFor(() => expect(rows[0].rev).toBe(2)); put(APRIL, weekOf(APRIL)); await Promise.all([first, run(fast)]); expect(rows[0].rev).toBe(3);
    rows = [{ ...rows[0], rev: 4, program: MARCH, week: MARCH_WEEK }]; await sync(); expect([held(), rows[0].rev]).toEqual([[MARCH, MARCH_WEEK], 4]);
  });
  it("lets a second pass wait for the first one, so a late answer sets nothing back", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(APRIL, weekOf(APRIL)); let second: Promise<boolean> | undefined;
    const slow = net({ after: ({ method }) => { if (method === "POST" && !second) { put(MARCH, MARCH_WEEK); second = syncTrainingPlan(h, { fetchImpl: net(), now: () => now }); } } });
    now += 61_000; calls = []; await syncTrainingPlan(h, { fetchImpl: slow, now: () => now }); await second; expect(calls.map((c) => c.method).join(" ")).toBe("GET POST GET POST");
    expect([stored(), held(), JSON.parse(readAccountItem(h, SAVED)!).rev, kept()], "an Undo while the plan was on its way").toEqual([[[A, 3, MARCH, MARCH_WEEK]], [MARCH, MARCH_WEEK], 3, []]);
  });
  it("sends what the person changed while it was sending the one before", async () => {
    put(MARCH, MARCH_WEEK); await sync({ after: ({ method }) => { if (method === "POST") put(moved(MARCH), MARCH_WEEK); } }); expect(held()[0]).toEqual(moved(MARCH));
    await syncTrainingPlan(h, { fetchImpl: net(), now: () => now }); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
  });
  it("reads this phone after the answer, so a plan made in the meantime is not written over", async () => {
    put(MARCH, MARCH_WEEK); await sync(); phone("two"); await sync({ after: ({ method }) => { if (method === "GET") put(APRIL, weekOf(APRIL)); } }); expect([held(), kept(), rows[0].rev]).toEqual([[MARCH, MARCH_WEEK], [APRIL.name], 1]);
    put(moved(MARCH), MARCH_WEEK); await sync(); phone("one"); await sync({ after: ({ method }) => { if (method === "GET") put(APRIL, null); } }); expect([held(), rows[0].rev]).toEqual([[APRIL, null], 3]);
  });
  it("keeps two accounts on one phone apart, also when the account changes while it runs", async () => {
    put(MARCH, MARCH_WEEK); await sync(); unbindAccount(); who = B; h = bindAccount(B); await sync(); expect([held(), rows.length]).toEqual([[null, null], 1]);
    put(APRIL, weekOf(APRIL)); await sync(); expect(stored()).toEqual([[A, 1, MARCH, MARCH_WEEK], [B, 1, APRIL, weekOf(APRIL)]]);
    put(null, HAND); const mine = h; await expect(sync({ after: () => { unbindAccount(); who = A; h = bindAccount(A); } })).rejects.toBeInstanceOf(AccountChanged);
    expect(held()).toEqual([MARCH, MARCH_WEEK]); await expect(syncTrainingPlan(mine, { fetchImpl: net(), now: () => now })).rejects.toBeInstanceOf(AccountChanged); expect(rows.map((r) => r.rev)).toEqual([1, 1]);
  });
});

describe("what it leaves alone", () => {
  it("asks once a minute when nothing changed, and at once after a change", async () => {
    const soon = () => syncTrainingPlan(h, { fetchImpl: net(), now: () => (now += 1_000) });
    expect(await methods(async () => { await sync(); await soon(); })).toBe("GET"); put(MARCH, MARCH_WEEK); expect(await methods(async () => { await soon(); await soon(); })).toBe("GET POST"); expect(await methods(() => sync())).toBe("GET");
  });
  it("sends no plan that this phone can't read, and takes none", async () => {
    put(MARCH, MARCH_WEEK); await sync(); const newer = { ...MARCH, weeks: 6 };
    for (const [program, week] of [[newer, MARCH_WEEK], [MARCH, { ...MARCH_WEEK, count: 7 }]]) { put(program, week); expect(await methods(() => sync())).toBe("GET"); } phone("two"); put(newer, null); await sync(); expect([held(), rows[0].rev]).toEqual([[newer, null], 1]);
    phone("three"); const answer = (async () => Response.json({ plan: { rev: 5, program: newer, week: null } })) as typeof fetch;
    await syncTrainingPlan(h, { fetchImpl: answer, now: () => (now += 61_000) }); expect(held(), "from a newer server").toEqual([null, null]);
  });
  /** A newer app wrote the plan: then the server says that it can't read it, or, when it is newer too, only this phone can't. */
  it.each(["the server", "only this phone"])("never writes over the plan of a newer app that %s can't read", async (whom) => {
    vi.spyOn(console, "error").mockImplementation(() => {}); const newer = { ...MARCH, weeks: 6 };
    const pass = async () => { now += 61_000; calls = []; const real = net();
      await syncTrainingPlan(h, { now: () => now, fetchImpl: (async (url: string, init?: RequestInit) => { const res = await real(url, init); if (whom === "the server" || init?.method === "POST") return res;
        const { rev, program, week } = rows[0]; return Response.json({ plan: { rev, program, week } }); }) as typeof fetch }); return calls.map((c) => c.method).join(" "); };
    put(MARCH, MARCH_WEEK); await sync(); rows = [{ ...rows[0], rev: 2, program: newer }];
    expect(await pass()).toBe("GET"); expect(held()).toEqual([MARCH, MARCH_WEEK]);
    put(moved(MARCH), MARCH_WEEK); expect([await pass(), await pass()], "a change on this phone").toEqual(["GET", "GET"]); expect([stored(), held(), kept()]).toEqual([[[A, 2, newer, MARCH_WEEK]], [moved(MARCH), MARCH_WEEK], []]);
    phone("two"); expect([await pass(), held()], "a phone without a plan").toEqual(["GET", [null, null]]); put(APRIL, null); expect(await pass()).toBe("GET"); expect(stored()).toEqual([[A, 2, newer, MARCH_WEEK]]);
    // The app is updated on both phones, and the plan can be read.
    rows = [{ ...rows[0], program: build("2027-04-12", 2) }]; await sync(); expect([held()[0].schedule.start, kept()]).toEqual(["2027-04-12", [APRIL.name]]);
    phone("one"); await sync(); expect([rows[0].rev, rows[0].program, kept().length], "its own change, and the other one beside it").toEqual([3, moved(MARCH), 1]);
  });
  it("does not take a plan that can't be read for the removal whose answer was lost", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); const newer = { ...MARCH, weeks: 6 }; put(MARCH, MARCH_WEEK); await sync(); put(null, null);
    await sync({ before: (c) => { if (c.method === "POST") throw new TypeError("offline"); } }).catch(() => {}); rows = [{ ...rows[0], rev: 2, program: newer }];
    expect(await methods(() => sync())).toBe("GET"); put(APRIL, null); expect(await methods(() => sync())).toBe("GET"); expect(stored()).toEqual([[A, 2, newer, MARCH_WEEK]]);
  });
  it("saves over its own revision when the server can't read that any more", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); put(MARCH, MARCH_WEEK); await sync(); rows = [{ ...rows[0], program: { broken: true } }]; expect(await methods(() => sync())).toBe("GET");
    put(moved(MARCH), MARCH_WEEK); await sync(); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
  });
  it("says whether the account holds the plan of this phone", async () => {
    put(MARCH, MARCH_WEEK); expect(await sync(), "sent").toBe(true); expect(await sync(), "the same").toBe(true); phone("two"); expect(await sync(), "taken").toBe(true);
    down = true; vi.spyOn(console, "error").mockImplementation(() => {}); expect([await sync(), await syncTrainingPlan(h, { fetchImpl: net(), now: () => now })], "no answer").toEqual([false, false]);
    down = false; rows = [{ ...rows[0], rev: 9, program: { ...MARCH, weeks: 6 } }]; expect(await sync(), "one of a newer app").toBe(false);
  });
  it("asks at once for the next account", async () => {
    await sync(); unbindAccount(); who = B; h = bindAccount(B); rows = [{ user_id: B, rev: 1, program: MARCH, week: null }]; await syncTrainingPlan(h, { fetchImpl: net(), now: () => now }); expect(held()).toEqual([MARCH, null]);
  });
  it("asks again after the clock of the phone went back", async () => {
    put(MARCH, MARCH_WEEK); await sync(); now -= 3_600_000; expect(await methods(() => syncTrainingPlan(h, { fetchImpl: net(), now: () => now }))).toBe("GET");
  });
  it("waits a minute before it asks again when the account can't store plans yet", async () => {
    down = true; put(MARCH, MARCH_WEEK); vi.spyOn(console, "error").mockImplementation(() => {}); expect(await methods(async () => { await sync(); await syncTrainingPlan(h, { fetchImpl: net(), now: () => now }); })).toBe("GET");
    down = false; await sync(); expect(rows).toHaveLength(1);
  });
  it("sends a name that was cut in the middle of an emoji, without the half character", async () => {
    put(null, { ...HAND, name: "Legs \ud83d", color: "x" }); await sync(); expect(rows[0].week).toEqual({ ...HAND, name: "Legs " }); expect(await methods(() => sync()), "and has nothing more to send").toBe("GET"); expect(rows[0].rev).toBe(1);
  });
  it("writes both or neither when the phone is nearly full", async () => {
    put(MARCH, MARCH_WEEK); await sync(); phone("two"); await sync(); phone("one"); put(APRIL, weekOf(APRIL)); await sync(); phone("two");
    const write = Storage.prototype.setItem; vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) { if (k.endsWith(PROGRAM_DOC_KEY) && v.includes("2027-04")) throw new DOMException("full", "QuotaExceededError"); write.call(this, k, v); });
    await sync(); expect(held()).toEqual([MARCH, MARCH_WEEK]); vi.restoreAllMocks(); await sync(); expect(held()).toEqual([APRIL, weekOf(APRIL)]);
  });
  it("replaces no plan that it can't keep", async () => {
    put(MARCH, MARCH_WEEK); await sync(); phone("two"); put(null, HAND);
    const write = Storage.prototype.setItem, full = () => vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) { if (k.endsWith("training-plan-other")) throw new DOMException("full", "QuotaExceededError"); write.call(this, k, v); });
    full(); await sync(); expect(held(), "here").toEqual([null, HAND]); vi.restoreAllMocks(); await sync(); expect([held(), kept()]).toEqual([[MARCH, MARCH_WEEK], ["By hand"]]);
    phone("one"); put(moved(MARCH), MARCH_WEEK); await sync(); phone("two"); put(APRIL, null); full(); await sync(); expect(rows[0].rev, "in the account").toBe(2); vi.restoreAllMocks(); await sync(); expect([rows[0].rev, kept()]).toEqual([3, [MARCH.name, "By hand"]]);
  });
  it("sends its plan again to an account that came back from an older copy", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(moved(MARCH), MARCH_WEEK); await sync(); rows = [{ ...rows[0], rev: 1, program: MARCH }]; await sync(); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
    rows = []; await sync(); expect(stored()).toEqual([[A, 1, moved(MARCH), MARCH_WEEK]]);
  });
});

describe("the plan that gave way", () => {
  const meet = async () => { put(MARCH, MARCH_WEEK); await sync(); phone("two"); put(null, HAND); await sync(); };
  it("takes the place of the one in use with a tap, also in the account, and a second tap takes it back", async () => {
    await meet(); const told = vi.fn(), stop = subscribeKeptPlans(told); expect(switchPlan(h, keptPlans(h)[0])).toBe(true); expect([held(), kept(), told.mock.calls.length > 0]).toEqual([[null, HAND], [MARCH.name], true]); stop();
    await sync(); expect(stored()).toEqual([[A, 2, null, HAND]]); expect(switchPlan(h, keptPlans(h)[0])).toBe(true); await sync(); expect([stored(), kept()]).toEqual([[[A, 3, MARCH, MARCH_WEEK]], ["By hand"]]);
    dropPlan(h, keptPlans(h)[0]); expect([kept(), keptPlansNow(), held()]).toEqual([[], null, [MARCH, MARCH_WEEK]]);
    expect(keepPlan(h, { program: null, week: JSON.stringify(HAND) })).toBe(true); switchPlan(h, keptPlans(h)[0]); put(APRIL, null); expect(kept(), "one that was in use is over").toEqual([MARCH.name]);
  });
  it("keeps the last three, and loses none in a switch", async () => {
    await meet(); for (const n of [1, 2, 3]) { put(null, { ...HAND, name: `Week ${n}` }); rows = [{ ...rows[0], rev: Number(rows[0].rev) + 1, week: { ...MARCH_WEEK, name: `Other ${n}` }, program: null }]; await sync(); }
    expect(kept()).toEqual(["Other 3", "Other 2", "Other 1"]); expect(switchPlan(h, keptPlans(h)[1])).toBe(true); expect([held()[1].name, kept()]).toEqual(["Other 2", ["Week 3", "Other 3", "Other 1"]]);
  });
  it("keeps each plan once, and none that this phone can't read", async () => {
    const plan = { program: null, week: JSON.stringify(HAND) }; keepPlan(h, plan); expect(keepPlan(h, { program: JSON.stringify({ ...MARCH, weeks: 6 }), week: null })).toBe(false); keepPlan(h, { program: null, week: JSON.stringify({ name: HAND.name, start: HAND.start, count: HAND.count }) }); expect(kept()).toEqual(["By hand"]);
    writeAccountItem(h, "training-plan-other", JSON.stringify([{ program: "{}", week: null }, { week: 3 }, plan])); expect(kept()).toEqual(["By hand"]); for (const bad of ["{", "{}"]) { writeAccountItem(h, "training-plan-other", bad); expect(kept()).toEqual([]); }
  });
  it("changes nothing when the phone is full, or belongs to another account now", async () => {
    await meet(); const before = [held(), kept()], write = Storage.prototype.setItem;
    for (const item of ["training-plan-other", SCHEDULE_KEY]) { vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) { if (k.endsWith(item)) throw new DOMException("full", "QuotaExceededError"); write.call(this, k, v); }); expect(switchPlan(h, keptPlans(h)[0]), item).toBe(false); vi.restoreAllMocks(); expect([held(), kept()], item).toEqual(before); }
    const plan = keptPlans(h)[0]; unbindAccount(); const old = h; h = bindAccount(B); expect(switchPlan(old, plan)).toBe(false); expect([held(), kept(), keptPlansNow()]).toEqual([[null, null], [], null]);
  });
});
