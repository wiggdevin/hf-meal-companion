import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { MAX_CUPS } from "@/lib/today/water-gesture";
import { OTHER_ACCOUNT } from "./_fixtures";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQ_ID = "11111111-1111-4111-8111-111111111111";
type Row = Record<string, unknown>;
let mockClient: Record<string, unknown>;
const getClaims = vi.fn();
vi.mock("@/lib/supabase/server", async (o) => ({ ...(await o<object>()), createRequestClient: () => mockClient }));

const { GET: getToday } = await import("@/app/api/today/route");
const { POST: postWater } = await import("@/app/api/today/water/route");

function makeClient(tables: Record<string, Row[]>, rpcImpl?: (name: string, args: Row) => Promise<unknown>) {
  const rpc = vi.fn(async (name: string, args: Row) => (rpcImpl ? rpcImpl(name, args) : { data: null, error: null }));
  const from = vi.fn((table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    const keep = (c: string, test: (v: unknown) => boolean) => filters.push((r) => !(c in r) || test(r[c]));
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q,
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
const headers = (account = USER_ID) => ({ "content-type": "application/json", [ACCOUNT_HEADER]: account });
const sendWater = (cups: number, requestId = REQ_ID, date = "2026-10-10") =>
  postWater(new Request("https://app.test/api/today/water", {
    method: "POST", headers: headers(), body: JSON.stringify({ date, cups, requestId }),
  }));

describe("GET /api/today & POST /api/today/water", () => {
  beforeEach(() => { resetRateLimits(); getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: USER_ID } }, error: null }); });

  it("returns get_today shape over RLS without calling RPCs and enforces date/account checks", async () => {
    const date = "2026-10-10";
    const client = makeClient({
      user_settings: [{ user_id: USER_ID, time_zone: "UTC" }], target_profiles: [], log_entries: [],
      daily_totals: [{ user_id: USER_ID, local_date: date, nutrient_code: "protein", amount: 25, items_with_value: 1, items_total: 1, coverage: 1 }],
      daily_energy: [{ user_id: USER_ID, local_date: date, amount: 220, items_with_value: 1, items_total: 1, coverage: 1, reported_items: 1, calculated_items: 0 }],
      water_log: [{ user_id: USER_ID, local_date: date, cups: 5, rev: 2 }],
    });
    mockClient = client;
    const res = await getToday(new Request(`https://app.test/api/today?date=${date}`, { headers: headers() }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ date, zone: "UTC", status: "needs_profile", target: null, water: { cups: 5, rev: 2 }, meals: [] });
    expect(body.totals.nutrients).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "energy_kcal", amount: 220 }), expect.objectContaining({ code: "protein", amount: 25 }),
    ]));
    expect(client.rpc).not.toHaveBeenCalled();
    expect((await getToday(new Request("https://app.test/api/today?date=2026-02-31", { headers: headers() }))).status).toBe(400);
    expect((await getToday(new Request("https://app.test/api/today", { headers: headers(OTHER_ACCOUNT) }))).status).toBe(409);
  });

  it("logs water idempotently, rejects conflicts/over-max, and returns 409 idempotency_conflict on mismatched or pruned replay (JG-007)", async () => {
    const seen = new Set<string>();
    const changeLog: Row[] = [];
    const waterLog: Row[] = [{ user_id: USER_ID, local_date: "2026-10-10", cups: 3, rev: 1 }];
    mockClient = makeClient({ water_log: waterLog, change_log: changeLog }, async (name, args) => {
      expect(name).toBe("apply_sync_op");
      expect(args.p_user_id).toBe(USER_ID);
      const op = args.p_op as { op_id: string; entity: string; entity_id: string; payload: { cups: number } };
      if (op.payload.cups === 9) return { data: { status: "conflict" }, error: null };
      if (seen.has(op.op_id)) return { data: { status: "duplicate" }, error: null };
      seen.add(op.op_id);
      const nextRev = Number(waterLog[0].rev) + 1;
      waterLog[0] = { user_id: USER_ID, local_date: op.entity_id, cups: op.payload.cups, rev: nextRev };
      changeLog.push({ user_id: USER_ID, op_id: op.op_id, entity: op.entity, entity_key: op.entity_id,
        current: { local_date: op.entity_id, cups: op.payload.cups, rev: nextRev } });
      return { data: { status: "applied", rev: nextRev }, error: null };
    });
    const first = await sendWater(6);
    expect([first.status, await first.json()]).toEqual([200, { status: "applied", requestId: REQ_ID, cups: 6, date: "2026-10-10" }]);
    const second = await sendWater(6);
    expect([second.status, await second.json()]).toEqual([200, { status: "duplicate", requestId: REQ_ID, cups: 6, date: "2026-10-10" }]);
    expect((await sendWater(9, "22222222-2222-4222-8222-222222222222")).status).toBe(409);
    expect((await sendWater(MAX_CUPS + 1)).status).toBe(400);
    for (const [cups, date] of [[8, "2026-10-10"], [6, "2026-10-11"]] as const) {
      const r = await sendWater(cups, REQ_ID, date);
      expect(r.status).toBe(409); expect(await r.json()).toMatchObject({ error: "idempotency_conflict" });
    }
    expect((await sendWater(10, "33333333-3333-4333-8333-333333333333")).status).toBe(200);
    const replay = await sendWater(6);
    expect([replay.status, await replay.json()]).toEqual([200, { status: "duplicate", requestId: REQ_ID, cups: 6, date: "2026-10-10" }]);
    changeLog.length = 0;
    const pruned = await sendWater(6);
    expect(pruned.status).toBe(409); expect(await pruned.json()).toMatchObject({ error: "idempotency_conflict" });
  });
});
