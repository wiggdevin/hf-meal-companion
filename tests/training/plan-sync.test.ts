// @vitest-environment jsdom
/** The training plan on several phones of one account: the phone's own code against the real route over a Supabase stand-in. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { syncTrainingPlan } from "@/lib/training/plan-sync";
import { buildProgramFromTemplate, type ProgramDoc } from "@/lib/training/program-builder";
import { SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";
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
const moved = (doc: ProgramDoc): ProgramDoc => ({ ...doc, days: doc.days.map((d, i) => (i ? d : { ...d, weekday: 6 })) });

const MARCH = build("2027-03-10"), APRIL = build("2027-04-05", 4), MARCH_WEEK = weekOf(MARCH), HAND = { count: 2, start: "2027-03-01", name: "By hand" };
beforeEach(() => {
  getClaims.mockImplementation(async () => claimsOf(who)); setRateLimitStore(memoryRateLimitStore()); [rows, down, now, who, calls] = [[], false, 1_000_000, A, []];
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
  it("does not take an empty phone for a removed plan", async () => {
    put(MARCH, MARCH_WEEK); await sync(); localStorage.clear(); await sync(); expect([held(), rows[0].rev]).toEqual([[MARCH, MARCH_WEEK], 1]);
  });
  it("keeps the plan that was made later when both phones had one before", async () => {
    put(MARCH, MARCH_WEEK); await sync();
    phone("newer"); put(APRIL, weekOf(APRIL)); await sync(); expect(stored()).toEqual([[A, 2, APRIL, weekOf(APRIL)]]);
    phone("older"); put(null, HAND); await sync(); expect([held(), rows[0].rev]).toEqual([[APRIL, weekOf(APRIL)], 2]);
    phone("one"); await sync(); expect(held()).toEqual([APRIL, weekOf(APRIL)]);
  });
  it("orders two weeks without a program by their first day", async () => {
    put(null, { ...HAND, start: "2027-05-03" }); await sync(); phone("two"); put(null, HAND); await sync(); expect([held()[1].start, rows[0].rev]).toEqual(["2027-05-03", 1]);
    phone("three"); put(null, { ...HAND, start: "2027-06-07" }); await sync(); expect(rows[0]).toMatchObject({ rev: 2, week: { start: "2027-06-07" } });
    phone("four"); put(MARCH, MARCH_WEEK); await sync(); expect(held(), "a program is as old as its first day").toEqual([null, { ...HAND, start: "2027-06-07" }]);
  });
  it("puts a plan back into an account where another phone removed the old one", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(null, null); await sync(); phone("two"); put(null, HAND); await sync(); expect(rows[0]).toMatchObject({ rev: 3, program: null, week: HAND });
  });
});

describe("changes on two phones that did not see each other", () => {
  const both = async (onOne: () => void, onTwo: () => void) => {
    put(MARCH, MARCH_WEEK); await sync(); phone("two"); await sync(); phone("one"); onOne(); await sync(); phone("two"); onTwo(); await sync();
  };
  it("keeps the last change on this phone for the same program", async () => {
    await both(() => put(moved(MARCH), MARCH_WEEK), () => put(MARCH, { ...MARCH_WEEK, name: "Evenings" })); expect(stored()).toEqual([[A, 3, MARCH, { ...MARCH_WEEK, name: "Evenings" }]]);
  });
  it("keeps a program that was started later over a change to the old one", async () => {
    await both(() => put(APRIL, weekOf(APRIL)), () => put(moved(MARCH), MARCH_WEEK)); expect([held(), rows[0].rev]).toEqual([[APRIL, weekOf(APRIL)], 2]);
    rows = []; phones.clear(); localStorage.clear(); await both(() => put(APRIL, null), () => put(moved(MARCH), MARCH_WEEK)); expect([held(), rows[0].rev], "also without its week").toEqual([[APRIL, null], 2]);
  });
  it("lets a removal win over a change to the same plan, and not over a newer one", async () => {
    await both(() => put(moved(MARCH), MARCH_WEEK), () => put(MARCH, null)); expect(stored()).toEqual([[A, 3, MARCH, null]]);
    rows = []; phones.clear(); localStorage.clear(); await both(() => put(moved(MARCH), MARCH_WEEK), () => put(null, null)); expect(stored()).toEqual([[A, 3, null, null]]);
    rows = []; phones.clear(); localStorage.clear(); await both(() => put(APRIL, weekOf(APRIL)), () => put(null, null)); expect(held()).toEqual([APRIL, weekOf(APRIL)]);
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
  it("sends what the person changed while it was sending the one before", async () => {
    put(MARCH, MARCH_WEEK); await sync({ after: ({ method }) => { if (method === "POST") put(moved(MARCH), MARCH_WEEK); } }); expect(held()[0]).toEqual(moved(MARCH));
    await syncTrainingPlan(h, { fetchImpl: net(), now: () => now }); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
  });
  it("reads this phone after the answer, so a plan made in the meantime is not written over", async () => {
    put(MARCH, MARCH_WEEK); await sync(); phone("two"); await sync({ after: ({ method }) => { if (method === "GET") put(APRIL, weekOf(APRIL)); } }); expect(held()).toEqual([APRIL, weekOf(APRIL)]); expect(rows[0].rev).toBe(2);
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
    vi.spyOn(console, "error").mockImplementation(() => {}); rows[0].program = newer; expect(await methods(() => sync())).toBe("GET"); expect(held()).toEqual([null, null]);
    put(APRIL, null); expect(await methods(() => sync()), "a first meeting").toBe("GET"); expect(rows[0].program).toEqual(newer);
    phone("four"); rows[0].program = MARCH; await sync(); rows = [{ ...rows[0], rev: 2, program: newer }]; expect(await methods(() => sync())).toBe("GET"); expect(held()).toEqual([MARCH, MARCH_WEEK]);
    put(moved(MARCH), MARCH_WEEK); await sync(); expect(stored(), "until the person changes the plan here").toEqual([[A, 3, moved(MARCH), MARCH_WEEK]]);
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
  it("sends its plan again to an account that came back from an older copy", async () => {
    put(MARCH, MARCH_WEEK); await sync(); put(moved(MARCH), MARCH_WEEK); await sync(); rows = [{ ...rows[0], rev: 1, program: MARCH }]; await sync(); expect(stored()).toEqual([[A, 2, moved(MARCH), MARCH_WEEK]]);
    rows = []; await sync(); expect(stored()).toEqual([[A, 1, moved(MARCH), MARCH_WEEK]]);
  });
});
