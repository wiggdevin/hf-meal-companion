/**
 * GET /api/prototype/day: the saved plates of one date and that date's training sessions, for the
 * signed-in account, in local development only. The real route, `previewDay` and session store run
 * over a PostgREST stand-in that applies only the filters each request names, so a read that forgets
 * its account or its dates fails here. It has no RLS and no SQL: it does not prove those.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { previewDay } from "@/lib/server/preview-day";
import { prototypeDayAllowed, type PrototypeDay } from "@/lib/server/prototype-day";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { applySessionOps, createSession, listSessions } from "@/lib/server/training-sessions";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { op, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb, type DbRow } from "@/tests/fixtures/jados-health/training-db";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DATE = "2027-03-10";
const NOON = "2027-03-10T17:00:00.000Z"; // 12:00 in New York
const MACROS = { kcal: 2000, protein: 110, carbs: 210, fat: 80 };

const target = (user: string): DbRow => ({ id: `t-${user}`, user_id: user, rev: 4, effective_from: "2026-01-01",
  training_macros: MACROS, rest_macros: MACROS, target_source: "derived", input_weight_source: "manual",
  input_weight_kg: 70, input_training_weekdays: [1, 3], input_activity_level: "moderate", input_goal: "maintain",
  formula_name: "mifflin", kcal_train: 2000, kcal_rest: 2000, kcal_min: 1200, protein_g_min: 80, fat_g_min: 50,
  carb_g_min: 80, protein_g: 110, carb_g: 210, fat_g: 80, mode: "grams" });
const plan = (user: string, title: string, rev = 3): DbRow => ({ user_id: user, local_date: DATE, rev, floor_day: false,
  day_type_override: null, swaps: {}, slot_notes: {}, eaten_slots: {}, item_overrides: { "meal-1": { baseMealId: null,
    title, components: [{ name: title, qty: 1, unit: "whole", role: "protein",
      macros: { kcal: 300, protein: 30, carbs: 10, fat: 5 } }] } } });

let tables: Record<string, DbRow[]>;
let training: TrainingDb;
let failing: { table: string; code: string } | null;
let requests: { method: string; table: string; params: URLSearchParams }[];
const getClaims = vi.fn();

const value = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : String(v));
/** Any operator or logic parameter this does not know throws, so no filter is ignored in silence. */
function matches(row: DbRow, column: string, filter: string): boolean {
  const [, name, wanted] = /^(\w+)\.(.*)$/.exec(filter) ?? [];
  const held = row[column] ?? null;
  if (name === "is" && wanted === "null") return held === null;
  if (name === "in") return wanted.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(held));
  if (name === "eq") return held !== null && value(held) === value(wanted);
  if (name === "gte") return held !== null && value(held) >= value(wanted);
  if (name === "lt") return held !== null && value(held) < value(wanted);
  if (name === "lte") return held !== null && value(held) <= value(wanted);
  throw new Error(`no stand-in for ${column}=${filter}`);
}

function answer(url: URL, init?: RequestInit): Response {
  const table = url.pathname.split("/").at(-1)!;
  requests.push({ method: init?.method ?? "GET", table, params: url.searchParams });
  if (failing?.table === table) {
    return Response.json({ code: failing.code, message: "secret database detail" }, { status: 400 });
  }
  let rows = table === "training_sessions" ? training.tables.training_sessions : tables[table] ?? [];
  const reserved = ["select", "order", "limit", "offset"];
  for (const [column, filter] of url.searchParams) {
    if (!reserved.includes(column)) rows = rows.filter((row) => matches(row, column, filter));
  }
  for (const key of (url.searchParams.get("order") ?? "").split(",").filter(Boolean).reverse()) {
    const [column, way] = key.split(".");
    rows = [...rows].sort((a, b) => {
      const [x, y] = [value(a[column]), value(b[column])];
      return (x < y ? -1 : x > y ? 1 : 0) * (way === "desc" ? -1 : 1);
    });
  }
  const from = Number(url.searchParams.get("offset") ?? 0);
  rows = rows.slice(from, from + Math.min(1000, Number(url.searchParams.get("limit") ?? 1000)));
  const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
  return Response.json(single ? rows[0] ?? null : rows);
}

function client() {
  const db = createClient("https://example.test", "fixture",
    { global: { fetch: async (url, init) => answer(new URL(String(url)), init) } });
  db.auth.getClaims = getClaims;
  return db;
}
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<object>()), createRequestClient: () => client() }));
const { GET } = await import("@/app/api/prototype/day/route");

const signedInAs = (user: string) => getClaims.mockResolvedValue({ data: { claims: { sub: user } }, error: null });
function get(query = `?date=${DATE}`, headers: Record<string, string> = { [ACCOUNT_HEADER]: A }) {
  return GET(new Request(`https://app.test/api/prototype/day${query}`, { headers }));
}
async function read(user = A, date = DATE): Promise<PrototypeDay> {
  signedInAs(user);
  const res = await get(`?date=${date}`, { [ACCOUNT_HEADER]: user });
  expect(res.status).toBe(200);
  return res.json() as Promise<PrototypeDay>;
}

/** Through the real store, so a row is exactly what the app saves. */
async function save(user: string, over: Partial<TrainingStart>, end: "finish" | "discard" | "pause" | null = "finish",
  ops: (when: Date) => TrainingOp[] = () => []): Promise<string> {
  const s = start({ startedAt: NOON, ...over });
  const later = new Date(Date.parse(s.startedAt) + 3_600_000);
  await createSession(training.client(user), user, s, [...ops(later), ...(end ? [op({ type: end }, later)] : [])], later);
  return s.id;
}
const ids = (body: PrototypeDay) => body.training.sessions.map((s) => s.id);

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", "nobody");
  setRateLimitStore(memoryRateLimitStore());
  training = new TrainingDb();
  tables = { user_settings: [A, B].map((user_id, i) => ({ user_id, rev: 9 + i, time_zone: "UTC", meals_per_day: 3 })),
    target_profiles: [target(A), target(B)], plan_days: [plan(A, "Plate of A"), plan(B, "Plate of B", 8)] };
  failing = null;
  requests = [];
  signedInAs(A);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setRateLimitStore(null);
  resetRateLimits();
});

describe("who may read", () => {
  it.each([
    ["no session", { sub: undefined }, { [ACCOUNT_HEADER]: A }, 401, "unauthorized"],
    ["no account header", { sub: A }, {}, 401, "account_header_required"],
    ["another account's header", { sub: B }, { [ACCOUNT_HEADER]: A }, 409, "account_mismatch"],
  ])("%s is refused before any read", async (_name, claims, headers, status, error) => {
    getClaims.mockResolvedValue({ data: { claims }, error: null });
    const res = await get(undefined, headers as Record<string, string>);
    expect([res.status, (await res.json()).error]).toEqual([status, error]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(requests).toEqual([]);
  });

  it.each([["production", "", ""], ["test", "", ""], ["development", "1", ""], ["development", "", "preview"]])(
    "a signed-in caller gets 404 and no read under NODE_ENV=%s VERCEL=%s VERCEL_ENV=%s", async (node, vercel, env) => {
      vi.stubEnv("NODE_ENV", node);
      vi.stubEnv("VERCEL", vercel);
      vi.stubEnv("VERCEL_ENV", env);
      const res = await get();
      expect([res.status, (await res.json()).error]).toEqual([404, "not_found"]);
      expect(requests).toEqual([]);
    });

  it("an unset NODE_ENV is not development", () => {
    expect(prototypeDayAllowed({})).toBe(false);
    expect(prototypeDayAllowed({ NODE_ENV: "development" })).toBe(true);
  });

  it("each account gets its own plates, revisions and sessions, by the query and not only by RLS", async () => {
    const [mine, theirs] = [await save(A, {}), await save(B, {})];
    const [a, b] = [await read(A), await read(B)];
    expect([a.accountId, ids(a), b.accountId, ids(b)]).toEqual([A, [mine], B, [theirs]]);
    expect([a.day.slots[0].name, b.day.slots[0].name]).toEqual(["Plate of A", "Plate of B"]);
    expect([a.day.computedFrom.planRev, b.day.computedFrom.planRev]).toEqual([3, 8]);
    for (const { method, table, params } of requests) {
      expect(method).toBe("GET");
      expect(params.get("user_id"), table).toMatch(/^eq\./);
    }
  });
});

describe("the day", () => {
  it("is previewDay's own answer, with the sessions beside it", async () => {
    const id = await save(A, { title: "Lower" });
    const res = await get();
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json() as PrototypeDay;
    expect(body.day).toEqual(JSON.parse(JSON.stringify(await previewDay(client(), A, DATE))));
    expect(body.day).toMatchObject({ status: "ready", targets: MACROS,
      computedFrom: { planRev: 3, settingsRev: 9, targetRev: 4 } });
    expect(body.training).toMatchObject({ sessions: [{ id, title: "Lower", status: "finished" }], unreadable: [] });
  });

  it("without a target revision says needs_profile, invents no target and still shows the sessions", async () => {
    tables = { plan_days: [] };
    const id = await save(A, {});
    const body = await read();
    expect(body.day).toMatchObject({ status: "needs_profile", targets: null, complete: false,
      computedFrom: { planRev: null, settingsRev: null, targetRev: null } });
    for (const slot of body.day.slots) expect(slot).toMatchObject({ state: "chosen_on_phone", name: null, kcal: null });
    expect(ids(body)).toEqual([id]);
  });

  it("a day with nothing on it is empty lists", async () => {
    expect((await read()).training).toEqual({ sessions: [], unreadable: [] });
  });
});

describe("which sessions", () => {
  it("live, paused and finished ones count, a discarded one does not", async () => {
    await save(A, {}, "discard");
    const finished = await save(A, { startedAt: "2027-03-10T14:00:00.000Z" });
    const live = await save(A, {}, "pause");
    expect((await read()).training.sessions.map((s) => [s.id, s.status, s.endedAt]))
      .toEqual([[finished, "finished", "2027-03-10T15:00:00.000Z"], [live, "paused", null]]);
    await applySessionOps(training.client(A), A, live,
      [op({ type: "resume" }, new Date("2027-03-10T18:30:00Z"))], new Date("2027-03-10T18:30:00Z"));
    expect((await read()).training.sessions.map((s) => s.status)).toEqual(["finished", "active"]);
  });

  it("the date is the start's, in the session's own zone", async () => {
    const at = (tz: string, startedAt: string) => save(A, { tz, startedAt });
    const lateNewYork = await at("America/New_York", "2027-03-11T03:30:00.000Z"); // 22:30 on the 10th
    await at("America/New_York", "2027-03-10T03:30:00.000Z"); // 22:30 on the 9th
    const earlyKiritimati = await at("Pacific/Kiritimati", "2027-03-09T10:00:00.000Z"); // 00:00 on the 10th, UTC+14
    await at("Pacific/Kiritimati", "2027-03-10T10:00:00.000Z"); // 00:00 on the 11th
    const lastUtc12 = await at("Etc/GMT+12", "2027-03-11T11:59:00.000Z"); // 23:59 on the 10th, UTC-12
    const pastMidnight = await at("UTC", "2027-03-10T23:30:00.000Z"); // ends on the 11th
    expect(ids(await read())).toEqual([earlyKiritimati, pastMidnight, lateNewYork, lastUtc12]);
    expect(ids(await read(A, "2027-03-11"))).not.toContain(pastMidnight);
  });

  it("a session older than the newest twenty is still found on its date", async () => {
    const old = await save(A, {});
    for (let i = 1; i <= 25; i += 1) await save(A, { startedAt: new Date(Date.parse(NOON) + i * 86_400_000).toISOString() });
    expect((await listSessions(training.client(A), A)).recent.map((r) => r.id)).not.toContain(old);
    expect(ids(await read())).toEqual([old]);
  });

  it("reads past the API's 1,000-row page", async () => {
    await save(A, {});
    const [row] = training.tables.training_sessions;
    training.tables.training_sessions = Array.from({ length: 1001 }, () => ({ ...row, id: randomUUID() }));
    expect(new Set(ids(await read())).size).toBe(1001);
  });

  it("keeps what was not given as null, and leaves out removed sets, notes and history", async () => {
    const [kept, removed] = [randomUUID(), randomUUID()];
    await save(A, {}, "finish", (when) => [
      op({ type: "set_add", setId: kept, exercise: "Squat" }, when),
      op({ type: "set_complete", setId: kept, baseRev: 1, actual: { reps: 5 } }, when),
      op({ type: "set_add", setId: removed, exercise: "Row" }, when),
      op({ type: "set_remove", setId: removed, baseRev: 1 }, when),
      op({ type: "details", baseRev: 1, patch: { notes: "private note" } }, when)]);
    const [session] = (await read()).training.sessions;
    expect(session).toMatchObject({ title: null, rpe: null, activeKcal: null, distanceM: null });
    expect(session.sets).toEqual([expect.objectContaining(
      { id: kept, rev: 2, exercise: "Squat", done: true, reps: 5, load: null, unit: null, rpe: null, suggestion: null })]);
    expect(JSON.stringify(session)).not.toMatch(/private note|history/);
  });

  it("names a row it cannot read instead of dropping it, and one whose zone is unknown too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [good, broken, zoneless] = [await save(A, {}), await save(A, {}), await save(A, {})];
    const otherDay = await save(A, { startedAt: "2027-03-11T17:00:00.000Z" });
    const row = (id: string) => training.tables.training_sessions.find((r) => r.id === id)!;
    row(broken).sets = [{ id: "not a set" }];
    row(otherDay).sets = [{ id: "not a set" }];
    row(zoneless).tz = "Nowhere/Land";
    const { sessions, unreadable } = (await read()).training;
    expect(sessions.map((s) => s.id)).toEqual([good]);
    expect(unreadable.map((u) => u.id).sort()).toEqual([broken, zoneless].sort());
    expect(unreadable[0]).toEqual({ id: expect.any(String), status: "finished", rev: row(broken).rev });
  });
});

describe("reload", () => {
  it("the same rows give the same answer; a change keeps the ids and moves the revision; a retry moves nothing", async () => {
    const setId = randomUUID();
    const id = await save(A, {}, null, (when) => [op({ type: "set_add", setId, exercise: "Squat" }, when)]);
    const before = await read();
    expect(await read()).toEqual(before);

    const when = new Date("2027-03-10T18:30:00Z");
    const done = [op({ type: "set_complete", setId, baseRev: 1, actual: { load: 80, unit: "kg", reps: 5 } }, when),
      op({ type: "finish" }, when)];
    await applySessionOps(training.client(A), A, id, done, when);
    const after = await read();
    const [[was], [is]] = [before.training.sessions, after.training.sessions];
    expect([is.id, is.sets[0].id, is.status]).toEqual([was.id, setId, "finished"]);
    expect(is.rev).toBeGreaterThan(was.rev);
    expect(is.sets[0]).toMatchObject({ rev: was.sets[0].rev + 1, load: 80, unit: "kg", reps: 5, done: true });
    expect(after.day).toEqual(before.day);

    await applySessionOps(training.client(A), A, id, done, new Date("2027-03-10T18:40:00Z"));
    expect(await read()).toEqual(after);
  });
});

describe("errors", () => {
  it.each(["", "?date=", "?date=today", "?date=2027-02-30", "?date=2027-3-1", "?date=0000-06-01", "?date=0001-01-01",
    "?date=9999-12-31"])("400 without a read for %s", async (query) => {
    const res = await get(query);
    expect([res.status, (await res.json()).error]).toEqual([400, "bad_request"]);
    expect(requests).toEqual([]);
  });

  it.each([
    ["training_sessions", "XX000", 500, "internal"], ["training_sessions", "PGRST205", 503, "unavailable"],
    ["plan_days", "XX000", 500, "internal"], ["target_profiles", "XX000", 500, "internal"],
    ["log_entries", "XX000", 500, "internal"],
  ])("a failed %s read (%s) fails the answer, never an empty day", async (table, code, status, error) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failing = { table, code };
    const res = await get();
    const text = await res.text();
    expect([res.status, JSON.parse(text).error]).toEqual([status, error]);
    expect(text).not.toContain("secret database detail");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("409 for a saved plan that cannot be read", async () => {
    tables.plan_days[0].item_overrides = "broken";
    const res = await get();
    expect([res.status, (await res.json()).error]).toEqual([409, "plan_unreadable"]);
  });

  it("429 past 120 reads a minute", async () => {
    for (let i = 0; i < 120; i += 1) await get("?date=");
    expect((await get()).status).toBe(429);
  });
});
