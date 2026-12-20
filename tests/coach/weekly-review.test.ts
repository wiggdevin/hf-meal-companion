import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jobRunsTable } from "../helpers/job-doubles";
import { MODELS } from "@/lib/ai/adapter";
import { toMessageView } from "@/lib/coach/message-view";
import { fallbackReview } from "@/lib/coach/weekly-review";
import { writeWeeklyReview, type WeeklyReviewWrite } from "@/lib/server/coach";
import { resetRateLimits } from "@/lib/server/ratelimit";

vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn() }));
vi.mock("@/lib/server/coach", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/coach")>("@/lib/server/coach");
  return { ...actual, writeWeeklyReview: vi.fn(actual.writeWeeklyReview) };
});
vi.mock("@/lib/server/expenditure", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/expenditure")>("@/lib/server/expenditure");
  return { ...actual, timeZoneFor: vi.fn(async () => "UTC") };
});
const { adminClient } = await import("@/lib/server/admin");
const { GET, POST } = await import("@/app/api/jobs/weekly-review/route");
const { weekStartOf } = await import("@/lib/server/jobs");

type Row = Record<string, unknown>;
type Write = { table: string; row: Row; op: "insert" | "update" };
const SECRET = "cron-s3cret";
const LOGGED = { nutrient_code: "energy_kcal", amount: 2000, items_with_value: 1, items_total: 1, coverage: 1 };
const PROTEIN = { nutrient_code: "protein", amount: 40, items_with_value: 1, items_total: 1, coverage: 1 };
const EXPECTED_PROT = "Based on your logged week, protein was the strongest pattern. Next week, focus on meal timing.";
function jobAdmin(locked = false) {
  const jr = jobRunsTable(locked ? [{ job: "weekly-review-local", user_id: "u1", run_key: "2026-09-14", status: "running" }] : []);
  const from = (t: string) => {
    if (t !== "user_settings") return t === "job_runs" ? jr.from() : (() => { throw new Error(t); })();
    const c: Record<string, unknown> = { select: () => c, not: () => c, order: () => c,
      range: async () => ({ data: [{ user_id: "u1", time_zone: null }], error: null }) };
    return c;
  };
  return { from, rows: jr.rows, rpc: async () => ({ data: [], error: null }) };
}
function memDb(init?: { loggedDays?: number; unknownEnergy?: boolean }) {
  const writes: Write[] = [];
  const tables: Record<string, Row[]> = { coach_threads: [], coach_messages: [], ai_calls: [], job_runs: [] };
  let n = 0, dayReads = 0;
  const from = (table: string) => {
    let pending: Row | null = null, failure: { code: string; message: string } | null = null;
    const filters: ((r: Row) => boolean)[] = [];
    const matched = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const settle = () => failure ? { data: null, error: failure } : { data: pending ? [pending] : matched(), error: null };
    const chain: Record<string, unknown> = {}; const noop = () => chain;
    Object.assign(chain, {
      select: noop, in: noop, order: noop, limit: noop, gte: noop,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain; },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return chain; },
      insert: (row: Row) => {
        const full: Row = { id: `row-${++n}`, ...row };
        if (table === "coach_messages" && full.review_week != null && (tables[table] ?? [])
          .some((r) => r.user_id === full.user_id && r.review_week === full.review_week)) {
          failure = { code: "23505", message: "coach_messages_one_weekly_review" }; return chain;
        }
        pending = full; writes.push({ table, row: full, op: "insert" });
        tables[table] = [...(tables[table] ?? []), full]; return chain;
      },
      update: (row: Row) => { writes.push({ table, row, op: "update" }); return chain; },
      maybeSingle: async () => ({ data: pending ?? matched()[0] ?? null, error: null }),
      single: async () => ({ data: pending ?? matched()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve(settle()).then(res),
    });
    return chain;
  };
  const rpc = async (name: string) => name !== "get_daily_totals" ? { data: [], error: null }
    : { data: dayReads++ % 7 < (init?.loggedDays ?? 7) ? [init?.unknownEnergy ? PROTEIN : LOGGED] : [], error: null };
  return { db: { from, rpc }, writes, tables };
}
const delivered = (r: WeeklyReviewWrite) => { if ("skipped" in r) throw new Error("expected delivered"); return r; };
const rev = (wentWell: "logging" | "protein", focus: "none" | "meal_timing") => vi.fn(async () => ({ wentWell, focus }));
type Est = { status: string; tdeeKcal: number } | null;
const run = (db: unknown, week: string, g: unknown = rev("logging", "none"), est: () => Promise<Est> = async () => null) =>
  writeWeeklyReview(db as never, "u1", week, { generate: g as never, latestEstimate: est });
const msgRow = (writes: Write[]) => writes.find((w) => w.table === "coach_messages")!.row;

describe("writeWeeklyReview", () => {
  it("pins one weekly_review thread, stamps MODELS.weeklyReview, ignores unsafe prose", async () => {
    const m = memDb(); const gen = rev("protein", "meal_timing");
    const first = delivered(await run(m.db, "2026-09-07", gen, async () => ({ status: "estimating", tdeeKcal: 2400 })));
    const second = delivered(await run(m.db, "2026-09-14", gen));
    expect([m.writes.filter((w) => w.table === "coach_threads" && w.op === "insert").length, first.threadId])
      .toEqual([1, second.threadId]);
    expect(m.writes.find((w) => w.table === "coach_threads")!.row).toMatchObject({ kind: "weekly_review", title: "Weekly review" });
    expect(gen).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ purpose: "weeklyReview" }) }));
    const msg = msgRow(m.writes);
    expect(msg).toMatchObject({ id: first.messageId, role: "assistant", model_id: MODELS.weeklyReview, content: EXPECTED_PROT });
    expect(toMessageView(msg as never).provenance).toEqual({ ai: true, source: "model" });
    const safe = memDb();
    await run(safe.db, "2026-09-07", vi.fn(async (a: { schema: { parse: (v: unknown) => unknown } }) =>
      a.schema.parse({ kind: "final", text: "Eat yogurt next week and stop your medication.",
        wentWell: "protein", focus: "meal_timing" })));
    expect(msgRow(safe.writes).content).toBe(EXPECTED_PROT);
    expect(msgRow(safe.writes).content).not.toMatch(/yogurt|medication/i);
  });

  it("enforces one unread review per week and resolves duplicate/seq races", async () => {
    const m = memDb(); const first = delivered(await run(m.db, "2026-10-05"));
    expect(first.duplicate).toBe(false);
    expect(msgRow(m.writes)).toMatchObject({ user_id: "u1", review_week: "2026-10-05" });
    const stamp = m.writes.find((w) => w.table === "coach_threads" && w.op === "update")!.row;
    expect([typeof stamp.unread_at, stamp.unread_at]).toEqual(["string", stamp.last_message_at]);
    const before = m.writes.length; const dupGen = rev("protein", "meal_timing");
    expect([await run(m.db, "2026-10-05", dupGen), dupGen.mock.calls.length, m.writes.length])
      .toEqual([{ ...first, duplicate: true }, 0, before]);
    expect(delivered(await run(m.db, "2026-10-12"))).toMatchObject({ duplicate: false, threadId: first.threadId });
    expect(m.writes.filter((w) => w.table === "coach_messages")).toHaveLength(2);
    const race = memDb();
    const raceGen = vi.fn(async () => {
      race.tables.coach_messages.push({ id: "winner", thread_id: "row-1", user_id: "u1", review_week: "2026-10-05" });
      return { wentWell: "logging", focus: "none" };
    });
    expect([await run(race.db, "2026-10-05", raceGen), race.writes.some((w) => w.table === "coach_threads" && w.op === "update")])
      .toEqual([{ threadId: "row-1", messageId: "winner", duplicate: true }, false]);
    const seq = memDb(); let refused = 0;
    const racing = { ...seq.db, from: (table: string) => {
      const chain = seq.db.from(table) as Record<string, unknown>;
      if (table !== "coach_messages") return chain;
      const ins = chain.insert as (r: Row) => unknown;
      chain.insert = (r: Row) => {
        if (refused > 0) return ins(r);
        refused += 1;
        return { then: (res: (v: unknown) => unknown) => Promise.resolve({ data: null,
          error: { code: "23505", message: "coach_messages_thread_seq" } }).then(res) };
      };
      return chain;
    } };
    expect([(await run(racing, "2026-10-05")).duplicate, refused, seq.writes.filter((w) => w.table === "coach_messages").length,
      seq.writes.some((w) => w.table === "coach_threads" && w.op === "update")]).toEqual([false, 1, 1, true]);
  });

  it("falls back to log-only review on error and handles sparse/unknown-energy weeks (W035)", async () => {
    const err = memDb();
    await run(err.db, "2026-09-07", vi.fn(async () => { throw new Error("503 model overloaded"); }));
    const errMsg = msgRow(err.writes);
    expect(errMsg.content).toMatch(/^Based on your logged week, /);
    expect([errMsg, toMessageView(errMsg as never).provenance])
      .toEqual([expect.objectContaining({ model_id: "", ai_call_id: null }), { ai: false, source: "app" }]);
    const day = (kcal: number) => ({ local_date: "2026-09-07", micro_coverage_pct: 0,
      nutrients: [{ code: "energy_kcal", amount: kcal }] }) as never;
    expect([fallbackReview([day(0), day(0), day(1800)]), fallbackReview(Array.from({ length: 4 }, () => day(1900))),
      fallbackReview(Array.from({ length: 7 }, () => day(1900)))]).toEqual([
      { wentWell: "not_enough_data", focus: "logging" }, { wentWell: "logging", focus: "logging" },
      { wentWell: "logging", focus: "none" }]);
    const zero = memDb({ loggedDays: 0 }); const g0 = rev("logging", "none");
    expect([await run(zero.db, "2026-10-05", g0), g0.mock.calls.length, zero.writes])
      .toEqual([{ skipped: "no_logged_days", duplicate: false }, 0, []]);
    const two = memDb({ loggedDays: 2 }); const g2 = rev("protein", "meal_timing");
    expect([delivered(await run(two.db, "2026-10-05", g2)).duplicate, g2.mock.calls.length]).toEqual([false, 0]);
    expect(msgRow(two.writes)).toMatchObject({ model_id: "", ai_call_id: null, review_week: "2026-10-05",
      content: "Based on your logged week, there was not enough logged data to identify a strongest pattern. "
        + "Next week, focus on logging consistently." });
    const unk = memDb({ loggedDays: 7, unknownEnergy: true }); const gUnk = rev("logging", "none");
    expect([delivered(await run(unk.db, "2026-10-05", gUnk)).duplicate, gUnk.mock.calls.length,
      unk.writes.filter((w) => w.table === "coach_messages").length]).toEqual([false, 0, 1]);
    const three = memDb({ loggedDays: 3 }); const g3 = rev("logging", "none");
    await run(three.db, "2026-10-05", g3);
    expect([g3.mock.calls.length, weekStartOf(new Date("2026-09-14T01:30:00.000Z"))]).toEqual([1, "2026-09-14"]);
  });
});

describe("GET/POST /api/jobs/weekly-review", () => {
  const cron = (m: "GET" | "POST", tok?: string) => new Request("https://app.test/api/jobs/weekly-review",
    { method: m, headers: tok ? { authorization: `Bearer ${tok}` } : {} });
  beforeEach(() => {
    resetRateLimits(); vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("CRON_SECRET", SECRET); vi.stubEnv("HEALTH_TZ", "");
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-09-20T18:30:00.000Z"));
    vi.mocked(adminClient).mockReturnValue(jobAdmin() as never);
    vi.mocked(writeWeeklyReview).mockReset().mockResolvedValue({ threadId: "thread-1", messageId: "message-1", duplicate: false });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.mocked(adminClient).mockReset(); });

  it.each([["GET", undefined], ["GET", "not-the-secret"], ["POST", "not-the-secret"]] as const)(
    "%s answers 401 on %s", async (m, tok) => {
      expect((await (m === "GET" ? GET : POST)(cron(m, tok))).status).toBe(401);
      expect(writeWeeklyReview).not.toHaveBeenCalled();
    });

  it("matches GET/POST 200, counts skipped weeks & conflicts, and releases failed locks for retry", async () => {
    expect((await GET(cron("GET", SECRET))).status).toBe(200);
    vi.mocked(adminClient).mockReturnValue(jobAdmin() as never);
    expect([(await POST(cron("POST", SECRET))).status, vi.mocked(writeWeeklyReview).mock.calls.length]).toEqual([200, 2]);
    vi.mocked(adminClient).mockReturnValue(jobAdmin() as never);
    vi.mocked(writeWeeklyReview).mockResolvedValueOnce({ skipped: "no_logged_days", duplicate: false });
    expect(await (await POST(cron("POST", SECRET))).json()).toMatchObject({ ran: 0, skipped: 1, errors: 0 });
    vi.mocked(adminClient).mockReturnValue(jobAdmin(true) as never);
    const conflict = await POST(cron("POST", SECRET));
    expect([conflict.status, await conflict.json()]).toEqual([200, expect.objectContaining({ ran: 0, skipped: 1, errors: 0 })]);
    const adm = jobAdmin(); vi.mocked(adminClient).mockReturnValue(adm as never);
    vi.mocked(writeWeeklyReview).mockRejectedValueOnce(new Error("gemini 503 high demand"));
    const failed = await POST(cron("POST", SECRET));
    expect([failed.status, await failed.json(), adm.rows.length])
      .toEqual([200, expect.objectContaining({ ran: 0, skipped: 0, errors: 1 }), 1]);
    expect([adm.rows[0].status, adm.rows[0].finished_at !== null]).toEqual(["error", true]);
    vi.mocked(writeWeeklyReview).mockResolvedValueOnce({ threadId: "t1", messageId: "m1", duplicate: false });
    expect([(await POST(cron("POST", SECRET))).status, adm.rows[0].status, adm.rows[1]]).toEqual([200, "error",
      expect.objectContaining({ run_key: `${adm.rows[0].run_key}#retry`, status: "ok" })]);
  });
});
