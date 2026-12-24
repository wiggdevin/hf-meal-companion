/** GET /api/training/day over a strict Supabase stand-in (no RLS/SQL; see training-day-db.test.ts). */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { previewDay } from "@/lib/server/preview-day";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import type { TrainingDay } from "@/lib/server/training-day";
import { applySessionOps, createSession, listSessions } from "@/lib/server/training-sessions";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { op, start } from "@/tests/fixtures/jados-health/training";
import { TrainingDb, type DbRow } from "@/tests/fixtures/jados-health/training-db";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, matchFilter, repeatUuid, type QueryState } from "./_helpers";

const [A, B, DATE, NOON] = [repeatUuid("a"), repeatUuid("b"), "2027-03-10", "2027-03-10T17:00:00.000Z"];
const MACROS = { kcal: 2000, protein: 110, carbs: 210, fat: 80 };
const target = (u: string): DbRow => ({ id: `t-${u}`, user_id: u, rev: 4, effective_from: "2026-01-01",
  training_macros: MACROS, rest_macros: MACROS, target_source: "derived", input_weight_source: "manual", input_weight_kg: 70,
  input_training_weekdays: [1, 3], input_activity_level: "moderate", input_goal: "maintain", formula_name: "mifflin",
  kcal_train: 2000, kcal_rest: 2000, kcal_min: 1200, protein_g_min: 80, fat_g_min: 50, carb_g_min: 80,
  protein_g: 110, carb_g: 210, fat_g: 80, mode: "grams" });
const plan = (u: string, title: string, rev = 3): DbRow => ({ user_id: u, local_date: DATE, rev, floor_day: false,
  day_type_override: null, swaps: {}, slot_notes: {}, eaten_slots: {}, item_overrides: { "meal-1": { baseMealId: null, title,
    components: [{ name: title, qty: 1, unit: "whole", role: "protein",
      macros: { kcal: 300, protein: 30, carbs: 10, fat: 5 } }] } } });
let tables: Record<string, DbRow[]>;
let training: TrainingDb;
let failing: { table: string; code: string } | null;
let requests: QueryState[];
const getClaims = vi.fn();
const norm = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : v);
const client = () => makeFakeSupabase(tables, { auth: { getClaims }, onQuery: (s) => {
  requests.push(s);
  if (failing?.table === s.table) return { data: null, error: { code: failing.code, message: "secret database detail" } };
  for (const f of s.filters) if (!["eq", "is", "in", "gte", "lt", "lte"].includes(f.op)) throw new Error(`no stand-in for ${f.op}`);
  if (s.table !== "training_sessions") return undefined;
  const rows = training.tables.training_sessions.filter((r) => s.filters.every((f) => {
    if (f.op === "eq") return r[f.col] != null && norm(r[f.col]) === norm(f.val);
    if (f.op === "gte") return r[f.col] != null && Number(norm(r[f.col])) >= Number(norm(f.val));
    return f.op === "lt" ? r[f.col] != null && Number(norm(r[f.col])) < Number(norm(f.val)) : matchFilter(r, f);
  })).sort((a, b) => Number(norm(a.started_at)) - Number(norm(b.started_at)));
  const [from, to] = s.range ?? [0, (s.limit ?? 1000) - 1];
  return { data: rows.slice(from, Math.min(to, from + 999) + 1), error: null };
} });
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => client() }));
const { GET } = await import("@/app/api/training/day/route");

const signedInAs = (user: string) => getClaims.mockResolvedValue(claimsOf(user));
const get = (q = `?date=${DATE}`, h: Record<string, string> = { [ACCOUNT_HEADER]: A }) =>
  GET(jsonReq(`https://app.test/api/training/day${q}`, undefined, { headers: h }));
const read = async (u = A, d = DATE) => {
  signedInAs(u);
  return expectJson<TrainingDay>(await get(`?date=${d}`, { [ACCOUNT_HEADER]: u }), 200);
};
const save = async (u: string, over: Partial<TrainingStart>, end: "finish" | "discard" | "pause" | null = "finish",
  ops: (w: Date) => TrainingOp[] = () => []) => {
  const s = start({ startedAt: NOON, ...over });
  const later = new Date(Date.parse(s.startedAt) + 3_600_000);
  await createSession(training.client(u), u, s, [...ops(later), ...(end ? [op({ type: end }, later)] : [])], later);
  return s.id;
};
const ids = (b: TrainingDay) => b.training.sessions.map((s) => s.id);
beforeEach(() => {
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", "nobody"); setRateLimitStore(memoryRateLimitStore()); training = new TrainingDb();
  tables = { user_settings: [A, B].map((user_id, i) => ({ user_id, rev: 9 + i, time_zone: "UTC", meals_per_day: 3 })),
    target_profiles: [target(A), target(B)], plan_days: [plan(A, "Plate of A"), plan(B, "Plate of B", 8)] };
  [failing, requests] = [null, []]; signedInAs(A);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("who may read", () => {
  it.each([
    ["no session", { sub: undefined }, { [ACCOUNT_HEADER]: A }, 401, "unauthorized"],
    ["no account header", { sub: A }, {}, 401, "account_header_required"],
    ["another account's header", { sub: B }, { [ACCOUNT_HEADER]: A }, 409, "account_mismatch"],
  ])("%s is refused before any read", async (_n, claims, headers, status, error) => {
    getClaims.mockResolvedValue({ data: { claims }, error: null });
    const res = await get(undefined, headers as Record<string, string>);
    expect([(await expectJson(res, status)).error, res.headers.get("cache-control")]).toEqual([error, "no-store"]);
    expect(requests).toEqual([]);
  });
  it("answers in production and scopes every query to the caller's user_id", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("VERCEL", "1"); vi.stubEnv("VERCEL_ENV", "production");
    const prod = await get();
    expect([prod.status, prod.headers.get("cache-control")]).toEqual([200, "no-store"]);
    requests = [];
    const [mine, theirs] = [await save(A, {}), await save(B, {})];
    const [a, b] = [await read(A), await read(B)];
    expect([a.accountId, ids(a), b.accountId, ids(b)]).toEqual([A, [mine], B, [theirs]]);
    expect([a.day.slots[0].name, b.day.slots[0].name, a.day.computedFrom.planRev, b.day.computedFrom.planRev])
      .toEqual(["Plate of A", "Plate of B", 3, 8]);
    for (const s of requests) {
      expect([s.op, s.filters.some((f) => f.op === "eq" && f.col === "user_id")], s.table).toEqual(["select", true]);
    }
  });
});

describe("the day and sessions", () => {
  it("matches previewDay, handles missing target profile, empty days, statuses, and zones", async () => {
    expect((await read()).training).toEqual({ sessions: [], unreadable: [] });
    const id = await save(A, { title: "Lower" });
    const res = await get(); const body = await res.json() as TrainingDay;
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.day).toEqual(JSON.parse(JSON.stringify(await previewDay(client(), A, DATE))));
    expect(body.day).toMatchObject({ status: "ready", targets: MACROS, computedFrom: { planRev: 3, settingsRev: 9, targetRev: 4 } });
    expect(body.training).toMatchObject({ sessions: [{ id, title: "Lower", status: "finished" }], unreadable: [] });
    tables = { plan_days: [] }; const bare = await read();
    expect(bare.day).toMatchObject({ status: "needs_profile", targets: null, complete: false,
      computedFrom: { planRev: null, settingsRev: null, targetRev: null } });
    for (const slot of bare.day.slots) expect(slot).toMatchObject({ state: "chosen_on_phone", name: null, kcal: null });
    expect(ids(bare)).toEqual([id]);
    training.tables.training_sessions = []; await save(A, {}, "discard");
    const [finished, live] = [await save(A, { startedAt: "2027-03-10T14:00:00.000Z" }), await save(A, {}, "pause")];
    expect((await read()).training.sessions.map((s) => [s.id, s.status, s.endedAt]))
      .toEqual([[finished, "finished", "2027-03-10T15:00:00.000Z"], [live, "paused", null]]);
    const rAt = new Date("2027-03-10T18:30:00Z");
    await applySessionOps(training.client(A), A, live, [op({ type: "resume" }, rAt)], rAt);
    expect((await read()).training.sessions.map((s) => s.status)).toEqual(["finished", "active"]);
    training.tables.training_sessions = []; const zoneIds: string[] = [];
    for (const [tz, ts] of [
      ["America/New_York", "2027-03-11T03:30:00.000Z"], ["America/New_York", "2027-03-10T03:30:00.000Z"],
      ["Pacific/Kiritimati", "2027-03-09T10:00:00.000Z"], ["Pacific/Kiritimati", "2027-03-10T10:00:00.000Z"],
      ["Etc/GMT+12", "2027-03-11T11:59:00.000Z"], ["UTC", "2027-03-10T23:30:00.000Z"],
    ]) zoneIds.push(await save(A, { tz, startedAt: ts }));
    expect(ids(await read())).toEqual([zoneIds[2], zoneIds[5], zoneIds[0], zoneIds[4]]);
    expect(ids(await read(A, "2027-03-11"))).not.toContain(zoneIds[5]);
  });
  it("finds old sessions, pages past 1,000, hides notes/history, names unreadable rows, and reloads", async () => {
    const old = await save(A, {});
    for (let i = 1; i <= 25; i += 1) await save(A, { startedAt: new Date(Date.parse(NOON) + i * 86_400_000).toISOString() });
    const { recent } = await listSessions(training.client(A), A); expect(recent.map((r) => r.id)).not.toContain(old);
    expect(recent[0].rev).toBe(training.tables.training_sessions.find((r) => r.id === recent[0].id)?.rev);
    expect(ids(await read())).toEqual([old]);
    const [sample] = training.tables.training_sessions;
    training.tables.training_sessions = Array.from({ length: 1001 }, () => ({ ...sample, id: randomUUID() }));
    expect(new Set(ids(await read())).size).toBe(1001);

    const [kept, removed] = [randomUUID(), randomUUID()]; training.tables.training_sessions = [];
    await save(A, {}, "finish", (w) => [op({ type: "set_add", setId: kept, exercise: "Squat" }, w),
      op({ type: "set_complete", setId: kept, baseRev: 1, actual: { reps: 5 } }, w),
      op({ type: "set_add", setId: removed, exercise: "Row" }, w), op({ type: "set_remove", setId: removed, baseRev: 1 }, w),
      op({ type: "details", baseRev: 1, patch: { notes: "priv" } }, w)]);
    const [session] = (await read()).training.sessions;
    expect(session).toMatchObject({ title: null, rpe: null, activeKcal: null, distanceM: null });
    expect(session.sets).toEqual([expect.objectContaining(
      { id: kept, rev: 2, exercise: "Squat", done: true, reps: 5, load: null, unit: null, rpe: null, suggestion: null })]);
    expect(JSON.stringify(session)).not.toMatch(/priv|history/);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [broken, zoneless, otherDay] = [await save(A, {}), await save(A, {}),
      await save(A, { startedAt: "2027-03-11T17:00:00.000Z" })];
    const row = (id: string) => training.tables.training_sessions.find((r) => r.id === id)!;
    [row(broken).sets, row(otherDay).sets, row(zoneless).tz] = [[{ id: "not a set" }], [{ id: "not a set" }], "Nowhere/Land"];
    const { sessions, unreadable } = (await read()).training;
    expect([sessions.map((s) => s.id), unreadable.map((u) => u.id).sort()]).toEqual([[session.id], [broken, zoneless].sort()]);
    expect(unreadable[0]).toEqual({ id: expect.any(String), status: "finished", rev: row(broken).rev });
    training.tables.training_sessions = []; const setId = randomUUID();
    const id = await save(A, {}, null, (w) => [op({ type: "set_add", setId, exercise: "Squat" }, w)]);
    const before = await read(); expect(await read()).toEqual(before);
    const when = new Date("2027-03-10T18:30:00Z");
    const done = [op({ type: "set_complete", setId, baseRev: 1, actual: { load: 80, unit: "kg", reps: 5 } }, when),
      op({ type: "finish" }, when)];
    await applySessionOps(training.client(A), A, id, done, when);
    const after = await read(); const [[was], [is]] = [before.training.sessions, after.training.sessions];
    expect([is.id, is.sets[0].id, is.status, is.rev > was.rev, after.day]).toEqual([was.id, setId, "finished", true, before.day]);
    expect(is.sets[0]).toMatchObject({ rev: was.sets[0].rev + 1, load: 80, unit: "kg", reps: 5, done: true });
    await applySessionOps(training.client(A), A, id, done, new Date("2027-03-10T18:40:00Z"));
    expect(await read()).toEqual(after);
  });
});

describe("errors", () => {
  it.each(["", "?date=", "?date=today", "?date=2027-02-30", "?date=2027-3-1", "?date=0000-06-01", "?date=0001-01-01",
    "?date=9999-12-31"])("400 without a read for %s", async (q) => {
    expect([(await expectJson(await get(q), 400)).error, requests]).toEqual(["bad_request", []]);
  });
  it.each([
    ["training_sessions", "XX000", 500, "internal"], ["training_sessions", "PGRST205", 503, "unavailable"],
    ["plan_days", "XX000", 500, "internal"], ["target_profiles", "XX000", 500, "internal"], ["log_entries", "XX000", 500, "internal"],
  ])("a failed %s read (%s) fails the answer", async (table, code, status, error) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failing = { table, code };
    const res = await get();
    const text = await res.text();
    expect([res.status, JSON.parse(text).error, res.headers.get("cache-control")]).toEqual([status, error, "no-store"]);
    expect(text).not.toContain("secret database detail");
  });
  it("409 for an unreadable saved plan and 429 past 120 reads a minute", async () => {
    tables.plan_days[0].item_overrides = "broken";
    expect((await expectJson(await get(), 409)).error).toBe("plan_unreadable");
    for (let i = 0; i < 120; i += 1) await get("?date=");
    expect((await get()).status).toBe(429);
  });
});
