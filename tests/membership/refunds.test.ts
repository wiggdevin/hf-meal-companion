/** Asking for the first payment back: the customer's own route and the reads for the operations API. The rule itself is SQL (refund-requests-db). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { refundRequestDays } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { BillingProviderError } from "@/lib/server/billing/stripe";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { makeFakeSupabase, type DbResult, type DbRow } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ admin: null as unknown, refundable: null as unknown, touched: [] as string[] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { ctx.touched.push("admin"); return ctx.admin; } }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { ctx.touched.push("provider"); if (!ctx.refundable) throw new BillingProviderError("key_missing"); return { refundable: ctx.refundable }; },
}));
const [{ requireUser }, { GET, POST }, { GET: LIST }, { GET: ONE }] = await Promise.all([
  import("@/lib/server/auth"), import("@/app/api/billing/refund/route"), import("@/app/api/ops/v1/refunds/route"),
  import("@/app/api/ops/v1/refunds/[ref]/route")]);

const [USER, OTHER] = ["6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11", "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22"];
const DAY = 24 * 60 * 60_000, KEY = "r".repeat(48);
const ID = "11111111-2222-4333-8444-555555555555";
let tables: Record<string, DbRow[]>;
let rpc: ReturnType<typeof vi.fn<(fn: string, args: DbRow) => DbResult>>;
let paidAt: string, held: boolean, open: DbRow[];
const PAYMENT = { chargeRef: "ch_one", amountMinor: 1250, currency: "USD" };
const refundable = vi.fn<(customerRef: string) => Promise<typeof PAYMENT | null>>();

beforeEach(() => {
  resetRateLimits();
  for (const [k, v] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "", REFUND_REQUEST_DAYS: "10", OPS_KEY_CASES: KEY })) vi.stubEnv(k, v);
  tables = { billing_refund_requests: [], billing_transactions: [] };
  [paidAt, held] = [new Date(Date.now() - 9 * DAY).toISOString(), true];
  open = [{ id: ID, charge_ref: "ch_one", amount_minor: 1250, currency: "USD", requested_at: "2027-03-01T10:00:00.123456+00:00", customer_ref: "cus_one" }];
  rpc = vi.fn((fn, args) => {
    if (fn === "billing_open_refunds") {
      const data = open.filter((r) => args.p_id === null || r.id === args.p_id);
      return { data, error: null, count: data.length };
    }
    const rows = held ? [{ charge_ref: "ch_one", amount_minor: 1250, currency: "USD", paid_at: paidAt, customer_ref: "cus_one" }] : [];
    if (fn === "billing_first_payment") return { data: rows, error: null, count: rows.length };
    const asks = rows.length > 0 && paidAt >= String(args.p_since);
    if (asks) tables.billing_refund_requests!.push({ user_id: args.p_user, provider: args.p_provider, charge_ref: "ch_one" });
    return { data: asks, error: null };
  });
  refundable.mockReset().mockResolvedValue(PAYMENT);
  Object.assign(ctx, { admin: makeFakeSupabase(tables, { rpc: (fn, args) => rpc(fn, args) }), refundable, touched: [] });
  vi.mocked(requireUser).mockReset().mockResolvedValue({ userId: USER, client: {} as SupabaseClient });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
const own = async (method: "GET" | "POST" = "GET") => {
  const req = new Request(`https://app.test/api/billing/refund?userId=${OTHER}`, { method, ...(method === "POST" ? { body: JSON.stringify({ userId: OTHER, chargeRef: "ch_theirs" }) } : {}) });
  const res = await (method === "GET" ? GET : POST)(req);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  return [res.status, await res.json()] as const;
};
const list = async (key = KEY) => {
  const res = await LIST(new Request("https://app.test/api/ops/v1/refunds", { headers: { authorization: `Bearer ${key}` } }));
  expect(res.headers.get("cache-control")).toBe("no-store");
  return [res.status, await res.json()] as const;
};
const NONE = { state: "none", amountMinor: null, currency: null };

it.each<[string | undefined, number | null]>([["1", 1], [" 30 ", 30], ["365", 365], [undefined, null], ["", null], ["0", null], ["366", null],
  ["-3", null], ["1.5", null], ["1e2", null], ["010", null], ["ten", null]])("REFUND_REQUEST_DAYS %j is %j", (value, days) => {
  expect(refundRequestDays({ MEMBERSHIP_ENABLED: "1", REFUND_REQUEST_DAYS: value })).toBe(days);
  expect(refundRequestDays({ REFUND_REQUEST_DAYS: value }), "membership is off").toBeNull();
});

describe("the customer's own route", () => {
  it("answers 404 before anything is read without a number of days", async () => {
    vi.stubEnv("REFUND_REQUEST_DAYS", "");
    for (const method of ["GET", "POST"] as const) expect(await own(method)).toEqual([404, expect.objectContaining({ error: "not_available" })]);
    expect([ctx.touched, vi.mocked(requireUser).mock.calls]).toEqual([[], []]);
  });

  it("asks a signed-out caller to sign in", async () => {
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized"));
    for (const method of ["GET", "POST"] as const) expect(await own(method)).toEqual([401, expect.objectContaining({ error: "unauthorized" })]);
    expect(ctx.touched).toEqual([]);
  });

  it("offers the payment, stores one request for the signed-in account, and then says so", async () => {
    expect(await own()).toEqual([200, { state: "available", amountMinor: 1250, currency: "USD" }]);
    expect(await own("POST")).toEqual([200, { ...NONE, state: "asked" }]);
    expect(await own()).toEqual([200, { ...NONE, state: "asked" }]);
    expect(rpc.mock.calls.map(([fn, args]) => [fn, args.p_user, args.p_provider, args.p_mode])).toEqual([
      ["billing_first_payment", USER, "stripe", "test"], ["billing_first_payment", USER, "stripe", "test"], ["billing_ask_refund", USER, "stripe", "test"]]);
    expect(refundable.mock.calls).toEqual([["cus_one"], ["cus_one"]]);
    const since = Date.now() - Date.parse(String(rpc.mock.calls[2]![1].p_since));
    expect(Math.abs(since - 10 * DAY)).toBeLessThan(60_000);
  });

  it.each<[string, DbRow[], string]>([
    ["all of it", [{ gross_minor: -1250 }], "refunded"],
    ["a part of it", [{ gross_minor: -100 }], "asked"],
    ["all of it, and the bank sent it back", [{ gross_minor: -1250 }, { gross_minor: 1250 }], "asked"],
    ["nothing, because the refund failed", [{ gross_minor: -1250, status: "failed" }], "asked"],
    ["something of the other mode", [{ gross_minor: -1250, mode: "live" }], "asked"],
  ])("says that it was refunded only when the money went back: %s", async (_, rows, state) => {
    tables.billing_refund_requests!.push({ user_id: USER, provider: "stripe", charge_ref: "ch_one" });
    const row = { provider: "stripe", mode: "test", charge_ref: "ch_one", status: "available" };
    tables.billing_transactions!.push({ ...row, kind: "charge", gross_minor: 1250 }, ...rows.map((r) => ({ ...row, kind: "refund", ...r })));
    expect(await own()).toEqual([200, { ...NONE, state }]);
    expect(ctx.touched).not.toContain("provider");
  });

  it.each([["nothing", null], ["another payment", { ...PAYMENT, chargeRef: "ch_two" }], ["another amount", { ...PAYMENT, amountMinor: 1249 }],
    ["another currency", { ...PAYMENT, currency: "CAD" }]])("offers and stores nothing when the provider names %s", async (_, found) => {
    refundable.mockResolvedValue(found);
    expect(await own()).toEqual([200, NONE]);
    expect(await own("POST")).toEqual([409, expect.objectContaining({ error: "not_refundable" })]);
    expect([tables.billing_refund_requests, rpc.mock.calls.filter(([fn]) => fn === "billing_ask_refund")]).toEqual([[], []]);
  });

  it("offers and stores nothing without the provider's answer", async () => {
    quiet();
    refundable.mockRejectedValue(new BillingProviderError("stripe_timeout"));
    for (const method of ["GET", "POST"] as const) expect(await own(method)).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
    ctx.refundable = null;
    expect((await own("POST"))[0]).toBe(502);
    expect(tables.billing_refund_requests).toEqual([]);
  });

  it("offers nothing after the days, and refuses to store a request", async () => {
    paidAt = new Date(Date.now() - 11 * DAY).toISOString();
    expect(await own()).toEqual([200, NONE]);
    expect(await own("POST")).toEqual([409, expect.objectContaining({ error: "not_refundable" })]);
    held = false;
    expect(await own()).toEqual([200, NONE]);
    expect(tables.billing_refund_requests).toEqual([]);
  });

  it("reports a failed read or write as an error, never as an answer about the payment", async () => {
    quiet();
    rpc.mockReturnValue({ data: null, error: { code: "57014" } });
    expect([(await own())[0], (await own("POST"))[0]]).toEqual([500, 500]);
    rpc.mockReturnValue({ data: null, error: null });
    expect([(await own())[0], (await own("POST"))[0]]).toEqual([500, 500]);
  });

  it("limits how often one account can ask", async () => {
    for (let i = 0; i < 10; i += 1) expect((await own("POST"))[0]).toBe(200);
    expect((await own("POST"))[0]).toBe(429);
  });
});

describe("GET /api/ops/v1/refunds", () => {
  it("lists the payment, the amount and the time, and nothing else", async () => {
    const [status, body] = await list();
    expect([status, body]).toEqual([200, { version: 1, observedAt: expect.stringMatching(/^\d{4}-.*Z$/), requests: [
      { ref: `refund_${ID.replaceAll("-", "")}`, reason: "first_payment", chargeRef: "ch_one", amountMinor: 1250, currency: "USD", requestedAt: "2027-03-01T10:00:00.123Z" }] }]);
  });

  it("needs its own key and a number of days", async () => {
    expect((await list("x".repeat(48)))[0]).toBe(401);
    vi.stubEnv("REFUND_REQUEST_DAYS", "");
    expect(await list()).toEqual([404, expect.objectContaining({ error: "not_available" })]);
    expect(ctx.touched).toEqual([]);
  });

  it("asks the provider nothing", async () => {
    ctx.refundable = null;
    expect((await list())[0]).toBe(200);
    open = [];
    expect(await list()).toEqual([200, expect.objectContaining({ requests: [] })]);
    expect(ctx.touched).not.toContain("provider");
  });

  it("reports a failed read as an error, never as an empty list", async () => {
    quiet();
    rpc.mockReturnValue({ data: null, error: { code: "57014" } });
    expect((await list())[0]).toBe(500);
  });
});

describe("GET /api/ops/v1/refunds/:ref", () => {
  const REF = `refund_${ID.replaceAll("-", "")}`;
  const read = async (ref = REF, key = KEY) => {
    const res = await ONE(new Request(`https://app.test/api/ops/v1/refunds/${ref}`, { headers: { authorization: `Bearer ${key}` } }), { params: Promise.resolve({ ref }) });
    expect(res.headers.get("cache-control")).toBe("no-store");
    return [res.status, await res.json()] as const;
  };
  const answer = (request: unknown) => [200, { version: 1, observedAt: expect.stringMatching(/^\d{4}-.*Z$/), request }];

  it("confirms the request with the provider and says nothing about the person", async () => {
    open = [{ ...open[0]!, id: ID.replace("1", "2"), charge_ref: "ch_two", customer_ref: "cus_two" }, open[0]!];
    expect(await read()).toEqual(answer({ ref: REF, reason: "first_payment", chargeRef: "ch_one", amountMinor: 1250, currency: "USD", requestedAt: "2027-03-01T10:00:00.123Z" }));
    expect(refundable.mock.calls).toEqual([["cus_one"]]);
  });

  it("answers null when it does not hold, by the rows or by the provider", async () => {
    refundable.mockResolvedValue(null);
    expect(await read()).toEqual(answer(null));
    refundable.mockResolvedValue({ ...PAYMENT, amountMinor: 1 });
    expect(await read()).toEqual(answer(null));
    refundable.mockClear();
    open = [];
    expect(await read()).toEqual(answer(null));
    expect(refundable).not.toHaveBeenCalled();
  });

  it("answers 502 without the provider and 500 without the rows, never null", async () => {
    quiet();
    refundable.mockRejectedValue(new BillingProviderError("stripe_timeout"));
    expect(await read()).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
    rpc.mockReturnValue({ data: null, error: { code: "57014" } });
    expect((await read())[0]).toBe(500);
  });

  it("needs its key, a number of days and a real reference", async () => {
    expect((await read(REF, "x".repeat(48)))[0]).toBe(401);
    for (const bad of ["refund_1", ID, `${REF}0`, REF.toUpperCase()]) expect((await read(bad))[0]).toBe(400);
    vi.stubEnv("REFUND_REQUEST_DAYS", "");
    expect(await read()).toEqual([404, expect.objectContaining({ error: "not_available" })]);
    expect(ctx.touched).toEqual([]);
  });
});
