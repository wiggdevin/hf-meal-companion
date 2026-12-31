import { describe, expect, it, vi } from "vitest";
import { sleepCreateSchema, workoutCreateSchema, type ManualSleep, type SleepNight } from "@/lib/health/workouts";
import { bodyDays } from "@/lib/server/coach-body";
import { createWorkout, updateWorkout } from "@/lib/server/workouts";
import { makeFakeSupabase, repeatUuid, type DbRow } from "../server/_helpers";
import { ACCT_A as USER_ID, ACCT_B as OTHER } from "./_training_fixtures";

const signedIn = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/auth", async (original) => ({ ...await original<object>(), requireUser: async () => ({ userId: USER_ID, client: signedIn.client }) }));

const INPUT = {
  modality: "strength" as const, title: "Upper A", start: "2026-09-15T17:00:00Z", end: "2026-09-15T17:45:00Z",
  tz: "UTC", activeKcal: 280, rpe: 7, notes: "Felt solid", requestId: "req-workout-1",
};
const ROW = {
  id: "w-1", source_id: null, modality: "strength", title: "Upper A",
  start_time: "2026-09-15T17:00:00.000Z", end_time: "2026-09-15T17:45:00.000Z",
  tz: "UTC", active_kcal: 280, distance_m: null, avg_hr_bpm: null, rpe: 7, notes: "Felt solid", rev: 1, health_sources: null,
};
function mockFrom(stored: typeof ROW, failAt?: number) {
  const inserted: Record<string, unknown>[] = [];
  let [updated, attempt] = [null as Record<string, unknown> | null, 0];
  const from = vi.fn(() => ({
    insert: (p: Record<string, unknown>) => {
      inserted.push(p);
      return { select: () => ({ single: async () => (++attempt === failAt
        ? { data: null, error: { code: "23505", message: "duplicate key value" } } : { data: stored, error: null }) }) };
    },
    select: (cols: string) => {
      const row = Object.fromEntries(Object.entries(stored).filter(([c]) => cols.replace(/\(.*?\)/g, "").split(", ").includes(c)));
      const f: Record<string, unknown> = {};
      const q = { eq: (c: string, v: unknown) => { f[c] = v; return q; }, is: () => q,
        maybeSingle: async () => {
          if (failAt) expect(f).toEqual({ user_id: USER_ID, request_id: "req-workout-1" });
          return { data: row, error: null };
        } };
      return q;
    },
    update: (p: Record<string, unknown>) => {
      updated = p;
      const q = { eq: () => q, is: () => q, select: () => ({ maybeSingle: async () => ({ data: { ...stored, ...p }, error: null }) }) };
      return q;
    },
  }));
  return { client: { from } as never, inserted, getUpdated: () => updated };
}

describe("workouts server", () => {
  it("persists request_id, replays on 23505, omits when absent, and enforces 1,440-minute update limit (JE-016)", async () => {
    const db = mockFrom(ROW, 2);
    const [first, replay] = [await createWorkout(db.client, USER_ID, INPUT), await createWorkout(db.client, USER_ID, INPUT)];
    const { requestId: _omit, ...withoutReqId } = INPUT;
    const db2 = mockFrom(ROW);
    const created2 = await createWorkout(db2.client, USER_ID, withoutReqId);
    expect([db.inserted[0], first, first.id, created2.id, "request_id" in db2.inserted[0]])
      .toEqual([expect.objectContaining({ user_id: USER_ID, request_id: "req-workout-1" }), replay, "w-1", "w-1", false]);
    expect([db.inserted[0].distance_m, workoutCreateSchema.parse({ ...INPUT, distanceM: 5000 }).distanceM, workoutCreateSchema.safeParse({ ...INPUT, distanceM: -1 }).success]).toEqual([null, 5000, false]);
    const run = mockFrom({ ...ROW, distance_m: 5000 } as never); expect((await createWorkout(run.client, USER_ID, { ...INPUT, distanceM: 5000 })).distanceM).toBe(5000); expect(run.inserted[0].distance_m).toBe(5000);
    const again = await createWorkout(mockFrom({ ...ROW, rev: 2, deleted_at: "2026-09-15T18:00:00Z" } as typeof ROW, 1).client, USER_ID, INPUT);
    expect([replay.removed, again]).toEqual([undefined, { ...replay, rev: 2, removed: true }]); // Saved, and removed since.
    const tooLong = mockFrom(ROW);
    await expect(updateWorkout(tooLong.client, USER_ID, ROW.id, { rev: 1, end: "2026-09-16T17:01:00.000Z" }))
      .rejects.toMatchObject({ status: 422, code: "invalid" });
    const exact = await updateWorkout(mockFrom(ROW).client, USER_ID, ROW.id, { rev: 1, end: "2026-09-16T17:00:00.000Z" });
    expect([tooLong.getUpdated(), exact.end]).toEqual([null, "2026-09-16T17:00:00.000Z"]);
  });
});

describe("a night typed by hand", () => {
  const NY = "America/New_York";
  /** A typed row that woke at 7 am in New York on `morning`, after `minutes`. */
  const row = (id: string, morning: string, minutes: number, over: DbRow = {}): DbRow => {
    const end = `${morning}T12:00:00.000Z`, start = new Date(Date.parse(end) - minutes * 60_000).toISOString();
    return { id: repeatUuid(id), user_id: USER_ID, local_date: start.slice(0, 10), start_time: start, end_time: end, duration_minutes: minutes, quality: null, notes: null,
      request_id: `req-${id}`, rev: 1, deleted_at: null, created_at: `${morning}T12:05:00.000Z`, updated_at: `${morning}T12:05:00.000Z`, ...over };
  };
  const open = async (rows: DbRow[], health_samples: DbRow[] = []) => {
    const db = makeFakeSupabase({ manual_sleep_logs: rows, health_samples, water_log: [], user_settings: [] }, {
      onQuery: (s) => {
        const sent = s.payload as DbRow | undefined;
        if (s.op !== "insert") return undefined;
        if (rows.some((r) => r.request_id === sent!.request_id)) return { data: null, error: { code: "23505", message: "duplicate key value" } };
        const at = new Date().toISOString(), saved = { id: crypto.randomUUID(), rev: 1, deleted_at: null, created_at: at, updated_at: at, ...sent };
        rows.push(saved); return { data: saved, error: null };
      } });
    signedIn.client = db;
    const [all, one] = [await import("@/app/api/health/sleep/route"), await import("@/app/api/health/sleep/[id]/route")];
    const ask = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: r.status === 204 ? null : await r.json() as { error?: string; sleep?: ManualSleep } }; };
    const send = (method: string, path: string, body?: unknown) => new Request(`http://x/api/health/sleep${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const to = (id: string) => ({ params: Promise.resolve({ id: id.length === 1 ? repeatUuid(id) : id }) });
    return {
      live: () => rows.filter((r) => !r.deleted_at).map((r) => r.id),
      post: (body: unknown) => ask(all.POST(send("POST", "", body))),
      change: (id: string, rev: number, minutes: number, quality: number | null = null) => ask(one.PATCH(send("PATCH", `/${id}`, { rev, minutes, quality, tz: NY }), to(id))),
      remove: (id: string, rev: number | string = 1) => ask(one.DELETE(send("DELETE", `/${id}?rev=${rev}`), to(id))),
      nights: async () => {
        const res = await all.GET(new Request(`http://x/api/health/sleep?from=2026-12-07&to=2026-12-10&tz=${NY}`));
        return Object.fromEntries((await res.json() as { nights: SleepNight[] }).nights.map((n) => [n.date, n]));
      },
      coach: async () => (await bodyDays(db, USER_ID, { from: "2026-12-08", to: "2026-12-10" }, { tz: NY, today: "2026-12-10" })).days,
    };
  };

  it("replaces the hours of its night and keeps the time it ended, for the screen and for the coach, and never adds a second entry", async () => {
    const rows = [row("a", "2026-12-09", 300, { quality: 2, notes: "guest room" }), row("b", "2026-12-10", 420)], app = await open(rows);
    const { status, body } = await app.change("a", 1, 570, 4);
    expect([status, body!.sleep]).toEqual([200, expect.objectContaining({ minutes: 570, quality: 4, notes: "guest room", end: "2026-12-09T12:00:00.000Z", start: "2026-12-09T02:30:00.000Z", localDate: "2026-12-08", rev: 2 })]);
    expect([app.live(), (await app.nights())["2026-12-08"].manual?.minutes]).toEqual([[rows[0].id, rows[1].id], 570]);
    expect(await app.coach()).toEqual([{ date: "2026-12-09", sleep: "9 h 30 min" }, { date: "2026-12-10", so_far: true, sleep: "7 h 0 min" }]);
    // The same change again, after its answer was lost: said to be saved, and written once.
    expect([(await app.change("a", 1, 570, 4)).status, rows[0].rev]).toEqual([200, 2]);
    expect(await app.change("a", 1, 480)).toMatchObject({ status: 409, body: { error: "stale" } });
    expect([(await app.change("a", 2, 0)).status, (await app.change("a", 2, 1441)).status, rows[0].duration_minutes]).toEqual([400, 400, 570]);
  });

  it("lets the last change of a night speak when another device typed it too", async () => {
    const rows = [row("a", "2026-12-09", 300), row("b", "2026-12-09", 480, { created_at: "2026-12-09T13:00:00.000Z", updated_at: "2026-12-09T13:00:00.000Z" })], app = await open(rows);
    expect((await app.nights())["2026-12-08"].manual?.minutes).toBe(480);
    await app.change("a", 1, 390); expect((await app.nights())["2026-12-08"].manual?.minutes).toBe(390);
  });

  it("takes a night away with the earlier saves under it, never the nights beside it or another person's, and once however often it is sent", async () => {
    const rows = [row("a", "2026-12-09", 300, { updated_at: "2026-12-09T12:01:00.000Z" }), row("b", "2026-12-09", 480), row("c", "2026-12-08", 450),
      row("d", "2026-12-10", 1440, { start_time: "2026-12-09T11:00:00.000Z", end_time: "2026-12-10T11:00:00.000Z" }), row("e", "2026-12-09", 480, { user_id: OTHER })], app = await open(rows);
    expect((await app.nights())["2026-12-08"].manual?.minutes).toBe(480);
    expect(await app.remove("b", 7)).toMatchObject({ status: 409 });
    expect([(await app.remove("b")).status, (await app.remove("b")).status]).toEqual([204, 204]);
    expect([app.live(), (await app.nights())["2026-12-08"].manual]).toEqual([["c", "d", "e"].map(repeatUuid), null]);
    expect((await app.coach()).map((d) => d.date)).toEqual(["2026-12-08", "2026-12-10"]);
    expect([await app.change("b", 2, 420), await app.change("e", 1, 420), await app.remove("e"), await app.remove("f")].map((r) => r.status)).toEqual([404, 404, 404, 404]);
    expect([(await app.remove("c", "x")).status, (await app.remove("not-an-id")).status, app.live().length]).toEqual([400, 400, 3]);
  });

  it("brings a removed night back once, and says so when a repeated log was removed since", async () => {
    const app = await open([]);
    const log = sleepCreateSchema.parse({ requestId: "tap", start: "2026-12-09T04:30:00.000Z", end: "2026-12-09T12:00:00.000Z", tz: NY, quality: 4, notes: "quiet" });
    const first = (await app.post(log)).body!.sleep!; await app.remove(first.id, first.rev);
    expect((await app.post(log)).body!.sleep).toEqual({ ...first, savedAt: expect.any(String), rev: 2, removed: true });
    const undo = { ...log, requestId: `undo:${first.id}` };
    const [back, again] = [(await app.post(undo)).body!.sleep!, (await app.post(undo)).body!.sleep!];
    expect([again, back.removed, app.live()]).toEqual([back, undefined, [back.id]]);
    expect((await app.nights())["2026-12-08"].manual).toMatchObject({ minutes: 450, quality: 4, notes: "quiet" });
  });

  it("says that a night is still open when only a nap was measured or typed for it", async () => {
    const slept = (start_time: string, end_time: string, value: number): DbRow => ({ id: start_time, user_id: USER_ID, type: "sleep_asleep", value, unit: "min", start_time, end_time, tz: NY,
      device_label: "ring", vendor_sample_id: null, health_sources: { kind: "oura" } });
    const app = await open([row("a", "2026-12-10", 40, { start_time: "2026-12-10T19:00:00.000Z", end_time: "2026-12-10T19:40:00.000Z", local_date: "2026-12-10" })],
      [slept("2026-12-08T03:30:00.000Z", "2026-12-08T11:30:00.000Z", 450), slept("2026-12-09T19:00:00.000Z", "2026-12-09T20:00:00.000Z", 55)]);
    const nights = await app.nights();
    expect(["2026-12-07", "2026-12-08", "2026-12-09"].map((d) => [nights[d].minutes, nights[d].manual?.minutes, nights[d].nap])).toEqual([[450, undefined, undefined], [55, undefined, true], [null, 40, true]]);
  });
});
