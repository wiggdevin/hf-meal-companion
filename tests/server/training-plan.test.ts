/** GET/POST /api/training/plan over a strict Supabase stand-in (RLS and the table itself in training-plan-db.test.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { MAX_PLAN_REQUEST_BYTES, trainingPlanSaveSchema, type StoredTrainingPlan } from "@/lib/server/training-plan";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY } from "@/lib/training/program-library";
import { raceProgram } from "@/lib/training/race-plan";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, repeatUuid, type DbRow, type QueryState } from "./_helpers";

const [A, B] = [repeatUuid("a"), repeatUuid("b")];
let rows: DbRow[], failing: { code: string } | null, requests: QueryState[];
const getClaims = vi.fn();
const fake = () => makeFakeSupabase({ training_plans: rows }, { auth: { getClaims }, onQuery: (s) => {
  requests.push(s);
  if (failing) return { data: null, error: { code: failing.code, message: "secret database detail" } };
  if (s.table !== "training_plans") return { data: null, error: { code: "PGRST205", message: `unknown table ${s.table}` } };
  const taken = s.op === "insert" && rows.some((r) => r.user_id === (s.payload as DbRow).user_id);
  return taken ? { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } } : undefined;
} });
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => fake() }));
const { GET, POST } = await import("@/app/api/training/plan/route");

const URL_PATH = "https://app.test/api/training/plan";
const signedInAs = (user: string) => getClaims.mockResolvedValue(claimsOf(user));
const get = (user = A) => { signedInAs(user); return GET(jsonReq(URL_PATH, undefined, { headers: { [ACCOUNT_HEADER]: user } })); };
const post = (body: unknown, user = A) => { signedInAs(user); return POST(jsonReq(URL_PATH, body, { headers: { [ACCOUNT_HEADER]: user } })); };
const ok = async (res: Response) => {
  expect(res.headers.get("cache-control")).toBe("no-store");
  return (await expectJson<{ plan: StoredTrainingPlan | null }>(res, 200)).plan;
};
const refused = async (res: Response, status: number, error: string) =>
  expect([(await expectJson(res, status)).error, res.headers.get("cache-control")]).toEqual([error, "no-store"]);

const program = JSON.parse(JSON.stringify(buildProgramFromTemplate("strength-foundation", { today: "2027-03-10", days: 3 }))) as DbRow;
const week = { start: "2027-03-10", count: 3, name: "Strength" };
const plan = (baseRev: number, patch: DbRow = {}) => ({ baseRev, program, week, ...patch });
beforeEach(() => { setRateLimitStore(memoryRateLimitStore()); [rows, failing, requests] = [[], null, []]; });
afterEach(() => { vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("the plan an account keeps", () => {
  it("is none at first, then the one saved, then the next, then a removed one", async () => {
    expect(await ok(await get())).toBeNull();
    expect(await ok(await post(plan(0)))).toEqual({ rev: 1, program, week });
    expect(await ok(await get())).toEqual({ rev: 1, program, week });
    const moved = { ...week, start: "2027-03-17" };
    expect(await ok(await post(plan(1, { week: moved })))).toEqual({ rev: 2, program, week: moved });
    expect(await ok(await post(plan(2, { program: null, week: null })))).toEqual({ rev: 3, program: null, week: null });
    expect(await ok(await get())).toEqual({ rev: 3, program: null, week: null });
    const swapped = { ...week, moves: [{ from: "2027-03-10", to: "2027-03-11" }] };
    expect(await ok(await post(plan(3, { week: swapped })))).toEqual({ rev: 4, program, week: swapped });
    expect(await ok(await get())).toEqual({ rev: 4, program, week: swapped });
    expect(rows).toHaveLength(1);
  });
  it("gives a repeat its first answer, however the database ordered the keys, and refuses anything else on an old revision", async () => {
    await post(plan(0));
    rows[0].program = Object.fromEntries(Object.entries(program).reverse());
    expect(await ok(await post(plan(0)))).toEqual({ rev: 1, program, week });
    await refused(await post(plan(0, { week: null })), 409, "stale");
    await post(plan(1, { week: null }));
    expect(await ok(await post(plan(1, { week: null })))).toEqual({ rev: 2, program, week: null });
    await refused(await post(plan(1)), 409, "stale");
    await refused(await post(plan(7)), 409, "stale");
    expect(await ok(await get())).toEqual({ rev: 2, program, week: null });
  });
  it("keeps two accounts apart", async () => {
    await post(plan(0));
    expect(await ok(await get(B))).toBeNull();
    await refused(await post(plan(1, { week: null }), B), 409, "stale");
    expect(await ok(await post(plan(0, { program: null }), B))).toEqual({ rev: 1, program: null, week });
    expect(await ok(await get())).toEqual({ rev: 1, program, week });
    for (const s of requests) {
      if (s.op === "insert") expect([A, B]).toContain((s.payload as DbRow).user_id);
      else expect(s.filters.some((f) => f.op === "eq" && f.col === "user_id"), s.op).toBe(true);
    }
  });
  it.each([
    ["no session", { sub: undefined }, { [ACCOUNT_HEADER]: A }, 401, "unauthorized"],
    ["no account header", { sub: A }, {}, 401, "account_header_required"],
    ["another account's header", { sub: B }, { [ACCOUNT_HEADER]: A }, 409, "account_mismatch"],
  ])("refuses %s before it reads or writes", async (_label, claims, headers, status, error) => {
    getClaims.mockResolvedValue({ data: { claims }, error: null });
    await refused(await GET(jsonReq(URL_PATH, undefined, { headers: headers as Record<string, string> })), status, error);
    await refused(await POST(jsonReq(URL_PATH, plan(0), { headers: headers as Record<string, string> })), status, error);
    expect(requests).toEqual([]);
  });
});

describe("what it does not take", () => {
  it.each([
    ["no program field", { baseRev: 0, week }], ["no week field", { baseRev: 0, program }], ["an extra field", plan(0, { extra: true })],
    ["a negative revision", plan(-1)], ["a revision past the column", plan(2_147_483_647)],
    ["a program the phone could not read", plan(0, { program: { ...program, days: [] } })], ["a program as text", plan(0, { program: "{}" })],
    ["a week that is no date", plan(0, { week: { ...week, start: "2027-02-30" } })], ["a five-day week", plan(0, { week: { ...week, count: 5 } })],
    ["a move to no date", plan(0, { week: { ...week, moves: [{ from: "2027-03-10", to: "tomorrow" }] } })],
    ["more in a move than a move holds", plan(0, { week: { ...week, moves: [{ from: "2027-03-10", to: "2027-03-11", note: "x" }] } })],
    ["more in the week than a week holds", plan(0, { week: { ...week, note: "x" } })],
    ["a cut emoji in the week's name", plan(0, { week: { ...week, name: "Legs \ud83e" } })],
    ["a NUL deep in the program", plan(0, { program: { ...program, days: [{ ...(program.days as DbRow[])[0], exercises: ["Squat\0"] }] } })],
    ["a cut emoji in a key", plan(0, { program: { ...program, "\ud83e": 1 } })],
    ["a program that starts on no date", plan(0, { program: { ...program, schedule: { ...(program.schedule as DbRow), start: "2027-02-30" } } })],
    ["a day without a weekday", plan(0, { program: { ...program, days: [{ ...(program.days as DbRow[])[0], weekday: undefined }] } })],
    ["an exercise that is no text", plan(0, { program: { ...program, days: [{ ...(program.days as DbRow[])[0], exercises: [{ name: "Squat" }] }] } })],
    ["a number that takes 300 digits to store", plan(0, { program: { ...program, minutesPerSession: 1e300 } })],
  ])("%s", async (_label, body) => {
    await refused(await post(body), 400, "bad_request");
    expect(requests).toEqual([]);
  });
  it("but every program that the builder makes", async () => {
    for (const template of PROGRAM_LIBRARY) for (const equipment of template.equipment) for (const days of [2, 3, 4] as const) {
      const made = JSON.parse(JSON.stringify(buildProgramFromTemplate(template.id, { today: "2027-03-10", days, equipment }))) as DbRow;
      expect(trainingPlanSaveSchema.safeParse(plan(0, { program: made })).success, `${template.id} ${equipment} ${days}`).toBe(true);
    }
  });
  it("but the longest race plan, held back and with every run moved, in less than the limit", async () => {
    const race = raceProgram({ race: "marathon", date: "2027-09-05", weekly: 50_000, longest: 20_000, runs: 4, lifts: 2, unit: "mi" }, { start: "2027-03-08", weeks: 26 }, buildProgramFromTemplate("hybrid-run-lift", { today: "2027-03-08" }));
    const moves = race.race!.dates.map(({ date }) => ({ from: date, to: shiftCalendarDay(date, 400) })), made = JSON.parse(JSON.stringify({ ...race, moves, race: { ...race.race!, held: { week: 1, why: "long", before: race.race!.dates } } })) as DbRow, body = plan(0, { program: made });
    expect(JSON.stringify(body).length).toBeLessThan(MAX_PLAN_REQUEST_BYTES * 0.75); expect(await ok(await post(body))).toEqual({ rev: 1, program: made, week }); expect(await ok(await get())).toEqual({ rev: 1, program: made, week });
  });
  it("a program nested so deep that reading it would fail", async () => {
    const body = JSON.stringify(plan(0, { program: { ...program, note: "NOTE" } })).replace('"NOTE"', "[".repeat(5_000) + "]".repeat(5_000));
    getClaims.mockResolvedValue(claimsOf(A)); await refused(await POST(new Request(URL_PATH, { method: "POST", headers: { [ACCOUNT_HEADER]: A, "content-type": "application/json" }, body })), 400, "bad_request");
    expect(requests).toEqual([]);
  });
  it("a body over the limit", async () => {
    await refused(await post(plan(0, { program: { ...program, note: "x".repeat(MAX_PLAN_REQUEST_BYTES) } })), 413, "too_large");
    expect(requests).toEqual([]);
  });
  it("more than 60 writes or 120 reads a minute", async () => {
    for (let i = 0; i < 60; i += 1) expect((await post("{bad")).status).toBe(400);
    expect((await post(plan(0))).status).toBe(429);
    for (let i = 0; i < 120; i += 1) expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(429);
  });
});

it("says that it is not available until the table is there, and never shows a database message or a stored plan", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [code, status, error] of [["PGRST205", 503, "unavailable"], ["42P01", 503, "unavailable"], ["XX000", 500, "internal"]] as const) {
    failing = { code };
    for (const res of [await get(), await post(plan(0)), await post(plan(3))]) {
      const text = await res.text();
      expect([res.status, JSON.parse(text).error]).toEqual([status, error]);
      expect(text).not.toContain("secret database detail");
    }
  }
});

it("says when it can't read what is stored, without showing it, and lets a phone save over it by its revision", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {}), unreadable = { rev: 4, program: null, week: null, unreadable: true };
  rows = [{ user_id: A, rev: 4, program: { name: "Private name" }, week: null }];
  expect(await ok(await get())).toEqual(unreadable); expect(JSON.stringify(logged.mock.calls)).not.toContain("Private name");
  await refused(await post(plan(3, { program: null, week: null })), 409, "stale"); expect(rows[0].rev).toBe(4);
  expect(await ok(await post(plan(4)))).toEqual({ rev: 5, program, week });
});
