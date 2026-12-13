import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { MAX_CUPS } from "@/lib/today/water-gesture";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REQUEST_ID = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;
let mockClient: Record<string, unknown>;
const getClaims = vi.fn();

vi.mock("@/lib/supabase/server", async (orig) => ({
  ...(await orig<object>()),
  createRequestClient: () => mockClient,
}));

const { GET: getToday } = await import("@/app/api/today/route");
const { POST: postWater } = await import("@/app/api/today/water/route");

function makeClient(tables: Record<string, Row[]>, rpcImpl?: (name: string, args: Row) => Promise<unknown>) {
  const rpc = vi.fn(async (name: string, args: Row) => (rpcImpl ? rpcImpl(name, args) : { data: null, error: null }));
  const from = vi.fn((table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    const keep = (col: string, test: (v: unknown) => boolean) =>
      filters.push((row) => !(col in row) || test(row[col]));
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      limit: () => q,
      eq: (c: string, v: unknown) => { keep(c, (x) => x === v); return q; },
      is: (c: string, v: unknown) => { keep(c, (x) => x === v); return q; },
      in: (c: string, vs: unknown[]) => { keep(c, (x) => vs.includes(x)); return q; },
      gte: (c: string, v: string) => { keep(c, (x) => String(x) >= v); return q; },
      lte: (c: string, v: string) => { keep(c, (x) => String(x) <= v); return q; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: { data: Row[]; error: null }) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(res, rej),
    };
    return q;
  });
  return { auth: { getClaims }, from, rpc };
}

const headers = (account = USER_ID) => ({
  "content-type": "application/json",
  [ACCOUNT_HEADER]: account,
});

describe("GET /api/today & POST /api/today/water", () => {
  beforeEach(() => {
    resetRateLimits();
    getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: USER_ID } }, error: null });
  });

  it("returns get_today shape over RLS without calling service-only RPCs", async () => {
    const date = "2026-10-10";
    const client = makeClient({
      user_settings: [{ user_id: USER_ID, time_zone: "UTC" }],
      target_profiles: [],
      daily_totals: [{ user_id: USER_ID, local_date: date, nutrient_code: "protein", amount: 25,
        items_with_value: 1, items_total: 1, coverage: 1 }],
      daily_energy: [{ user_id: USER_ID, local_date: date, amount: 220, items_with_value: 1,
        items_total: 1, coverage: 1, reported_items: 1, calculated_items: 0 }],
      water_log: [{ user_id: USER_ID, local_date: date, cups: 5, rev: 2 }],
      log_entries: [],
    });
    mockClient = client;

    const res = await getToday(new Request(`https://app.test/api/today?date=${date}`, { headers: headers() }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({
      date,
      zone: "UTC",
      status: "needs_profile",
      target: null,
      water: { cups: 5, rev: 2 },
      meals: [],
    });
    expect(body.totals.nutrients).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "energy_kcal", amount: 220 }),
      expect.objectContaining({ code: "protein", amount: 25 }),
    ]));
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("rejects malformed date and enforces account header", async () => {
    mockClient = makeClient({});
    expect((await getToday(new Request("https://app.test/api/today?date=2026-02-31", { headers: headers() }))).status)
      .toBe(400);
    expect((await getToday(new Request("https://app.test/api/today", { headers: headers(OTHER_ID) }))).status)
      .toBe(409);
  });

  it("logs water idempotently via apply_sync_op and maps conflict to 409", async () => {
    const seen = new Set<string>();
    const changeLog: Row[] = [];
    const client = makeClient({
      water_log: [{ user_id: USER_ID, local_date: "2026-10-10", cups: 3, rev: 1 }],
      change_log: changeLog,
    }, async (name, args) => {
      expect(name).toBe("apply_sync_op");
      expect(args.p_user_id).toBe(USER_ID);
      const op = args.p_op as {
        op_id: string;
        entity: string;
        entity_id: string;
        kind: string;
        base_rev: number;
        payload: { cups: number };
      };
      if (op.payload.cups === 9) return { data: { status: "conflict" }, error: null };
      if (seen.has(op.op_id)) return { data: { status: "duplicate" }, error: null };
      seen.add(op.op_id);
      changeLog.push({
        user_id: USER_ID,
        op_id: op.op_id,
        entity: op.entity,
        entity_key: op.entity_id,
        current: { local_date: op.entity_id, cups: op.payload.cups, rev: 2 },
      });
      return { data: { status: "applied", rev: 2 }, error: null };
    });
    mockClient = client;

    const req = (cups: number, requestId = REQUEST_ID, date = "2026-10-10") =>
      new Request("https://app.test/api/today/water", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ date, cups, requestId }),
      });
    const first = await postWater(req(6));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: "applied", requestId: REQUEST_ID, cups: 6, date: "2026-10-10" });

    const second = await postWater(req(6));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: "duplicate", requestId: REQUEST_ID, cups: 6, date: "2026-10-10" });

    const conflict = await postWater(req(9, "22222222-2222-4222-8222-222222222222"));
    expect(conflict.status).toBe(409);

    const overMax = await postWater(req(MAX_CUPS + 1));
    expect(overMax.status).toBe(400);
  });

  it("JG-007: returns 409 idempotency_conflict when reusing a requestId with different cups or date", async () => {
    const seen = new Set<string>();
    const changeLog: Row[] = [];
    const waterLog: Row[] = [{ user_id: USER_ID, local_date: "2026-10-10", cups: 3, rev: 1 }];
    mockClient = makeClient({
      water_log: waterLog,
      change_log: changeLog,
    }, async (name, args) => {
      expect(name).toBe("apply_sync_op");
      const op = args.p_op as {
        op_id: string;
        entity: string;
        entity_id: string;
        payload: { cups: number };
      };
      if (seen.has(op.op_id)) return { data: { status: "duplicate" }, error: null };
      seen.add(op.op_id);
      waterLog[0] = { user_id: USER_ID, local_date: op.entity_id, cups: op.payload.cups, rev: Number(waterLog[0].rev) + 1 };
      changeLog.push({
        user_id: USER_ID,
        op_id: op.op_id,
        entity: op.entity,
        entity_key: op.entity_id,
        current: { local_date: op.entity_id, cups: op.payload.cups, rev: waterLog[0].rev },
      });
      return { data: { status: "applied", rev: waterLog[0].rev }, error: null };
    });

    const send = (body: { date: string; cups: number; requestId: string }) =>
      postWater(new Request("https://app.test/api/today/water", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(body),
      }));

    expect((await send({ date: "2026-10-10", cups: 6, requestId: REQUEST_ID })).status).toBe(200);

    // Different cups with the same requestId -> 409 idempotency_conflict (never 200 echoing unsaved cups).
    const diffCups = await send({ date: "2026-10-10", cups: 8, requestId: REQUEST_ID });
    expect(diffCups.status).toBe(409);
    expect(await diffCups.json()).toMatchObject({ error: "idempotency_conflict" });

    // Different date with the same requestId -> 409 idempotency_conflict.
    const diffDate = await send({ date: "2026-10-11", cups: 6, requestId: REQUEST_ID });
    expect(diffDate.status).toBe(409);
    expect(await diffDate.json()).toMatchObject({ error: "idempotency_conflict" });

    // A later request updates cups to 10; retrying the original requestId with its original date/cups still succeeds.
    expect((await send({ date: "2026-10-10", cups: 10, requestId: "33333333-3333-4333-8333-333333333333" })).status).toBe(200);
    const sameAgain = await send({ date: "2026-10-10", cups: 6, requestId: REQUEST_ID });
    expect(sameAgain.status).toBe(200);
    expect(await sameAgain.json()).toEqual({ status: "duplicate", requestId: REQUEST_ID, cups: 6, date: "2026-10-10" });

    // If the recorded change_log row is missing/pruned, fail closed with 409 idempotency_conflict.
    changeLog.length = 0;
    const pruned = await send({ date: "2026-10-10", cups: 6, requestId: REQUEST_ID });
    expect(pruned.status).toBe(409);
    expect(await pruned.json()).toMatchObject({ error: "idempotency_conflict" });
  });
});
