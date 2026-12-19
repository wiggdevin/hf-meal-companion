/** GET/POST /api/training/routines over a strict Supabase stand-in (RLS/DDL in training-routines-db.test.ts). */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import {
  MAX_EXERCISE_NAME_LENGTH, MAX_ROUTINE_EXERCISES, MAX_ROUTINE_NAME_LENGTH, MAX_ROUTINE_REQUEST_BYTES, type TrainingRoutine,
} from "@/lib/server/training-routines";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, repeatUuid, type DbRow, type QueryState } from "./_helpers";

const [A, B] = [repeatUuid("a"), repeatUuid("b")];
let rows: DbRow[];
let failing: { code: string } | null;
let requests: QueryState[];
const getClaims = vi.fn();
const fake = () => makeFakeSupabase({ training_routines: rows }, { cap: 1000, auth: { getClaims }, onQuery: (s) => {
  requests.push(s);
  if (failing) return { data: null, error: { code: failing.code, message: "secret database detail" } };
  if (s.table !== "training_routines") return { data: null, error: { code: "PGRST205", message: `unknown table ${s.table}` } };
  const list = (Array.isArray(s.payload) ? s.payload : s.payload ? [s.payload] : []) as DbRow[];
  for (const item of list) {
    if (s.op === "insert" && rows.some((r) => r.user_id === item.user_id && r.id === item.id)) {
      return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
    }
    if ((s.op === "insert" || s.op === "update") && Array.isArray(item.exercises)) item.exercises = [...item.exercises];
  }
  return undefined;
} });
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => fake() }));
const { GET, POST } = await import("@/app/api/training/routines/route");

const URL_PATH = "https://app.test/api/training/routines";
const signedInAs = (user: string) => getClaims.mockResolvedValue(claimsOf(user));
const hdr = (u: string) => ({ [ACCOUNT_HEADER]: u });
const get = (h: Record<string, string> = hdr(A)) => GET(jsonReq(URL_PATH, undefined, { headers: h }));
const post = (b: unknown, h: Record<string, string> = hdr(A)) => POST(jsonReq(URL_PATH, b, { headers: h }));
const expectErr = async (res: Response, status: number, error: string) =>
  expect([(await expectJson(res, status)).error, res.headers.get("cache-control")]).toEqual([error, "no-store"]);
const stale = (p: DbRow, h?: Record<string, string>) => post(p, h).then((r) => expectErr(r, 409, "stale"));
const ok = async <T,>(res: Response) => { expect(res.headers.get("cache-control")).toBe("no-store"); return expectJson<T>(res, 200); };
const listAs = async (u = A) => { signedInAs(u); return (await ok<{ routines: TrainingRoutine[] }>(await get(hdr(u)))).routines; };
const saveAs = async (u: string, p: DbRow) => {
  signedInAs(u); return (await ok<{ routine: TrainingRoutine }>(await post(p, hdr(u)))).routine;
};
const rt = (id: string, baseRev: number, name: string, exercises: string[]) => ({ id, baseRev, name, exercises });
const valid = () => rt(randomUUID(), 0, "Full Body", ["Squat", "Bench Press"]);
const inv = (patch: DbRow) => ({ ...valid(), ...patch });
beforeEach(() => { setRateLimitStore(memoryRateLimitStore()); [rows, failing, requests] = [[], null, []]; signedInAs(A); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("auth, CRUD, CAS, paging, and isolation", () => {
  it.each([
    ["no session", { sub: undefined }, { [ACCOUNT_HEADER]: A }, 401, "unauthorized"],
    ["no account header", { sub: A }, {}, 401, "account_header_required"],
    ["another account's header", { sub: B }, { [ACCOUNT_HEADER]: A }, 409, "account_mismatch"],
  ])("GET and POST refuse %s before any DB access", async (_label, claims, headers, status, error) => {
    getClaims.mockResolvedValue({ data: { claims }, error: null });
    await expectErr(await get(headers as Record<string, string>), status, error);
    await expectErr(await post(rt(randomUUID(), 0, "Push", ["Bench Press"]), headers as Record<string, string>), status, error);
    expect(requests).toEqual([]);
  });
  it("answers in production and handles create, replay, CAS, conflicts, isolation, and 1,005-row paging", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("VERCEL", "1"); vi.stubEnv("VERCEL_ENV", "production");
    const [g, p] = [await get(), await post(rt(randomUUID(), 0, "Push", ["Bench Press"]))];
    expect([g.status, g.headers.get("cache-control"), p.status, p.headers.get("cache-control")])
      .toEqual([200, "no-store", 200, "no-store"]);
    [rows, requests] = [[], []];
    expect(await listAs(A)).toEqual([]);
    const upperId = randomUUID().toUpperCase();
    const id = upperId.toLowerCase();
    const created = await saveAs(A, rt(upperId, 0, "  Upper A  ", ["  Bench Press ", "  Barbell Row  "]));
    expect([created, Object.keys(created).sort()]).toEqual([
      { id, rev: 1, name: "Upper A", exercises: ["Bench Press", "Barbell Row"] }, ["exercises", "id", "name", "rev"],
    ]);
    expect(await saveAs(A, rt(upperId, 0, "  Upper A  ", [" Bench Press", "Barbell Row "]))).toEqual(created);
    expect(await listAs(A)).toEqual([created]);
    await stale(rt(id, 0, "Upper B", ["Bench Press", "Barbell Row"]));
    await stale(rt(id, 0, "Upper A", ["Barbell Row", "Bench Press"]));
    const edited = await saveAs(A, rt(id, 1, "Push Heavy", ["Bench Press", "Overhead Press", "Dip"]));
    expect(edited).toEqual({ id, rev: 2, name: "Push Heavy", exercises: ["Bench Press", "Overhead Press", "Dip"] });
    expect(await saveAs(A, rt(id, 1, "Push Heavy", ["Bench Press", "Overhead Press", "Dip"]))).toEqual(edited);
    expect([await listAs(A), rows.length]).toEqual([[edited], 1]);
    await stale(rt(id, 1, "Pull", ["Row"]));
    await saveAs(A, rt(id, 2, "Upper A", ["Bench Press", "Barbell Row"]));
    for (const body of [
      rt(id, 0, "Upper A", ["Bench Press", "Barbell Row"]), rt(id, 9, "Pull", ["Row"]), rt(randomUUID(), 1, "Ghost", ["Squat"]),
    ]) await stale(body);
    expect(await listAs(B)).toEqual([]);
    signedInAs(B);
    await stale(rt(id, 3, "Hijacked", ["Deadlift"]), { [ACCOUNT_HEADER]: B });
    const bRoutine = await saveAs(B, rt(id, 0, "B Lower", ["Squat"]));
    expect([bRoutine, await listAs(B), (await listAs(A))[0].name])
      .toEqual([{ id, rev: 1, name: "B Lower", exercises: ["Squat"] }, [bRoutine], "Upper A"]);
    for (const s of requests) {
      if (s.op !== "insert") expect(s.filters.some((f) => f.op === "eq" && f.col === "user_id"), `${s.op} ${s.table}`).toBe(true);
    }
    rows = Array.from({ length: 1005 }, (_, i) => {
      const ts = new Date(Date.parse("2026-12-01T00:00:00.000Z") + i * 1000).toISOString();
      return { user_id: A, id: randomUUID(), name: `Routine ${i}`, exercises: ["Squat"], rev: 1, created_at: ts, updated_at: ts };
    });
    const list = await listAs(A);
    expect([list.length, list[0].name, list[1004].name]).toEqual([1005, "Routine 0", "Routine 1004"]);
  });
});

describe("validation, limits and errors", () => {
  it("accepts boundary lengths after trimming (60-char name, 12 exercises of 120 chars)", async () => {
    const exercises = Array.from({ length: MAX_ROUTINE_EXERCISES }, (_, i) => `  ${`E${i}_`.padEnd(MAX_EXERCISE_NAME_LENGTH, "x")}  `);
    const saved = await saveAs(A, rt(randomUUID(), 0, `  ${"N".repeat(MAX_ROUTINE_NAME_LENGTH)}  `, exercises));
    expect([saved.name.length, saved.exercises.length, saved.exercises.every((e) => e.length === MAX_EXERCISE_NAME_LENGTH)])
      .toEqual([MAX_ROUTINE_NAME_LENGTH, MAX_ROUTINE_EXERCISES, true]);
  });
  it.each([
    ["malformed JSON", "{bad json"], ["non-object JSON", "[]"], ["extra field", inv({ extra: true })],
    ["invalid UUID", inv({ id: "not-a-uuid" })], ["neg baseRev", inv({ baseRev: -1 })], ["frac baseRev", inv({ baseRev: 1.5 })],
    ["string baseRev", inv({ baseRev: "0" })], ["overflow baseRev", inv({ baseRev: 2_147_483_647 })],
    ["empty name", inv({ name: "" })], ["blank name", inv({ name: "   \t\n  " })], ["name >60", inv({ name: "a".repeat(61) })],
    ["NUL name", inv({ name: "Push\0Day" })], ["surrogate", inv({ name: "Push\uD800Day" })],
    ["empty ex", inv({ exercises: [] })], ["blank ex", inv({ exercises: ["Squat", " "] })],
    [">12 ex", inv({ exercises: Array.from({ length: 13 }, (_, i) => `Exercise ${i}`) })],
    ["ex >120", inv({ exercises: ["x".repeat(121)] })], ["NUL ex", inv({ exercises: ["Row\0Bar"] })],
    ["dup exact", inv({ exercises: ["Squat", "Squat"] })], ["dup case", inv({ exercises: ["Bench", "bench"] })],
    ["dup trim", inv({ exercises: ["  Row ", "ROW"] })], ["dup spaces", inv({ exercises: ["Bench  Press", "bench press"] })],
  ])("rejects %s with 400 bad_request and no DB calls", async (_label, payload) => {
    await expectErr(await post(payload), 400, "bad_request");
    expect(requests).toEqual([]);
  });
  it("rejects 413 oversized bodies, 409 unreadable rows, and enforces 60/min POST + 120/min GET limits", async () => {
    await expectErr(await post(JSON.stringify(inv({ name: "a".repeat(MAX_ROUTINE_REQUEST_BYTES + 100) }))), 413, "too_large");
    await expectErr(await post(JSON.stringify(valid()),
      { [ACCOUNT_HEADER]: A, "content-length": String(MAX_ROUTINE_REQUEST_BYTES + 1) }), 413, "too_large");
    expect(requests).toEqual([]); vi.spyOn(console, "error").mockImplementation(() => {});
    const ts = "2026-12-01T00:00:00.000Z";
    rows.push({ user_id: A, id: randomUUID(), name: "Broken", exercises: [], rev: 1, created_at: ts, updated_at: ts });
    await expectErr(await get(), 409, "routine_unreadable"); rows.pop();
    setRateLimitStore(memoryRateLimitStore()); resetRateLimits();
    for (let i = 0; i < 60; i += 1) expect((await post("{bad")).status).toBe(400);
    const postLim = await post(valid()); expect([postLim.status, postLim.headers.get("cache-control")]).toEqual([429, "no-store"]);
    for (let i = 0; i < 120; i += 1) expect((await get()).status).toBe(200);
    const getLim = await get(); expect([getLim.status, getLim.headers.get("cache-control")]).toEqual([429, "no-store"]);
  });
  it("maps DB errors without leaking details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const errs = [["PGRST205", 503, "unavailable"], ["42P01", 503, "unavailable"], ["XX000", 500, "internal"]] as const;
    for (const [code, status, error] of errs) {
      failing = { code };
      for (const res of [await get(), await post(valid())]) {
        const text = await res.text();
        expect([res.status, JSON.parse(text).error, res.headers.get("cache-control")]).toEqual([status, error, "no-store"]);
        expect(text).not.toContain("secret database detail");
      }
    }
  });
});
