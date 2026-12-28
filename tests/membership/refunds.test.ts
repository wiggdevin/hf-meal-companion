/** Asking for the first payment back: the customer's own route and the list for the operations API. The rule itself is SQL (refund-requests-db). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { refundRequestDays } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { BillingProviderError } from "@/lib/server/billing/stripe";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { makeFakeSupabase, type DbResult, type DbRow } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ admin: null as unknown, retrieve: null as unknown, touched: [] as string[] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { ctx.touched.push("admin"); return ctx.admin; } }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { ctx.touched.push("provider"); if (!ctx.retrieve) throw new BillingProviderError("key_missing"); return { retrieve: ctx.retrieve }; },
}));
const [{ requireUser }, { GET, POST }, { GET: LIST }] = await Promise.all([
  import("@/lib/server/auth"), import("@/app/api/billing/refund/route"), import("@/app/api/ops/v1/refunds/route")]);

const [USER, OTHER] = ["6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11", "7f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f22"];
const DAY = 24 * 60 * 60_000, KEY = "r".repeat(48);
const ID = "11111111-2222-4333-8444-555555555555";
let tables: Record<string, DbRow[]>;
let rpc: ReturnType<typeof vi.fn<(fn: string, args: DbRow) => DbResult>>;
let paidAt: string, held: boolean, open: DbRow[];
const retrieve = vi.fn<(ref: string) => Promise<{ endedAt: string | null; cancelAtPeriodEnd: boolean }>>();

beforeEach(() => {
  resetRateLimits();
  for (const [k, v] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "", REFUND_REQUEST_DAYS: "10", OPS_KEY_CASES: KEY })) vi.stubEnv(k, v);
  tables = { billing_refund_requests: [], billing_transactions: [] };
  [paidAt, held] = [new Date(Date.now() - 9 * DAY).toISOString(), true];
  open = [{ id: ID, charge_ref: "ch_one", amount_minor: 1250, currency: "USD", requested_at: "2027-03-01T10:00:00.123456+00:00", running: ["sub_one"] }];
  rpc = vi.fn((fn, args) => {
    if (fn === "billing_open_refunds") return { data: open, error: null, count: open.length };
    const rows = held ? [{ charge_ref: "ch_one", amount_minor: 1250, currency: "USD", paid_at: paidAt, running: ["sub_one"] }] : [];
    if (fn === "billing_first_payment") return { data: rows, error: null, count: rows.length };
    const asks = rows.length > 0 && paidAt >= String(args.p_since);
    if (asks) tables.billing_refund_requests!.push({ user_id: args.p_user, provider: args.p_provider, charge_ref: "ch_one" });
    return { data: asks, error: null };
  });
  retrieve.mockReset().mockResolvedValue({ endedAt: null, cancelAtPeriodEnd: true });
  Object.assign(ctx, { admin: makeFakeSupabase(tables, { rpc: (fn, args) => rpc(fn, args) }), retrieve, touched: [] });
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
      ["billing_first_payment", USER, "stripe", "test"], ["billing_ask_refund", USER, "stripe", "test"]]);
    const since = Date.now() - Date.parse(String(rpc.mock.calls[1]![1].p_since));
    expect(Math.abs(since - 10 * DAY)).toBeLessThan(60_000);
    tables.billing_transactions!.push({ provider: "stripe", charge_ref: "ch_one", kind: "refund", transaction_ref: "txn_r" });
    expect(await own()).toEqual([200, { ...NONE, state: "refunded" }]);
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

  it("leaves out a membership that the provider says goes on", async () => {
    const more = (n: number) => ({ ...open[0]!, id: ID.replace(/^1{8}/, String(n).padStart(8, "0")), charge_ref: `ch_${n}`, running: [`sub_${n}`] });
    open = [...Array.from({ length: 23 }, (_, n) => more(n)), { ...more(90), running: [] }, { ...more(91), running: ["sub_1", "sub_2", "sub_ended"] }];
    retrieve.mockImplementation(async (ref) => ref === "sub_ended" ? { endedAt: "2027-03-01T00:00:00.000Z", cancelAtPeriodEnd: false }
      : { endedAt: null, cancelAtPeriodEnd: ref !== "sub_0" && ref !== "sub_12" });
    const [, body] = await list();
    const refs = (body as { requests: { chargeRef: string }[] }).requests.map((r) => r.chargeRef);
    expect(refs).toEqual(open.map((r) => r.charge_ref).filter((ref) => ref !== "ch_0" && ref !== "ch_12"));
    expect(retrieve).toHaveBeenCalledTimes(26);
  });

  it("gives no list at all when the provider does not answer for one of them", async () => {
    quiet();
    open = [open[0]!, { ...open[0]!, id: ID.replace("1", "2"), charge_ref: "ch_two", running: ["sub_two"] }];
    retrieve.mockImplementation(async (ref) => { if (ref === "sub_two") throw new BillingProviderError("stripe_timeout"); return { endedAt: null, cancelAtPeriodEnd: true }; });
    expect(await list()).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
    ctx.retrieve = null;
    expect((await list())[0]).toBe(502);
  });

  it("needs no provider when there is nothing to ask it about", async () => {
    ctx.retrieve = null;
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
