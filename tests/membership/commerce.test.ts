/** The monthly totals: how they add up, who may read them, and what they say on the migrated schema (local database only). */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { commerceSummary, memberCounts, moneyTotals, monthOf, settledIn, type StoredMovement } from "@/lib/server/billing/ledger";
import { resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { HAS_BRANCH, HAS_DB, adminClient, runSql } from "../helpers/supabase";

const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 24 * 60 * 60_000;
const [DEC, JAN, FEB] = ["2042-12-01", "2043-01-01", "2043-02-01"].map((d) => Date.parse(d));
const [LAST, MONTH] = [monthOf(DEC), monthOf(JAN)];
/** What the reader of this route accepts: these fields and no other. */
const minor = z.int().min(0), count = z.int().min(0), time = z.iso.datetime({ precision: 3 });
const ANSWER = z.strictObject({ version: z.literal(1), mode: z.enum(["test", "live"]), periodStart: time, periodEnd: time,
  currency: z.literal("USD"), activeSubscriptions: count, newSubscriptions: count, cancellations: count, grossMinor: minor, refundMinor: minor,
  disputeMinor: minor, feeMinor: minor, taxMinor: minor, settledMinor: z.int(), reconciled: z.boolean(), observedAt: time });

let n = 0;
const row = (kind: StoredMovement["kind"], gross: number, over: Partial<StoredMovement> = {}): StoredMovement => ({
  transaction_ref: `t${n += 1}`, kind, currency: "USD", gross_minor: gross, tax_minor: 0, source_ref: null, payout_ref: null,
  occurred_at: iso(JAN + DAY), fee_minor: 0, net_minor: gross + (over.fee_minor ?? 0), ...over });

describe("money totals", () => {
  const net = (t: ReturnType<typeof moneyTotals>) => t.grossMinor - t.refundMinor - t.disputeMinor - t.feeMinor;

  it("adds up mixed payments, refunds, disputes and fees, with money out as positive numbers", () => {
    const rows = [row("charge", 1080, { fee_minor: -61, tax_minor: 80 }), row("charge", 1080, { fee_minor: -61, tax_minor: 80 }),
      row("refund", -540, { tax_minor: -40 }), row("dispute", -1080, { fee_minor: -1500 }), row("fee", -7),
      row("payout", -500, { fee_minor: -3 }), row("adjustment", 9)];
    const totals = moneyTotals(rows);
    expect(totals).toEqual({ grossMinor: 2160, refundMinor: 540, disputeMinor: 1080, feeMinor: 1632, taxMinor: 120 });
    expect(net(totals)).toBe(2160 - 122 - 540 - 2580 - 7 - 3);
  });

  it("is all zero, and never minus zero, without a movement", () => {
    expect(moneyTotals([])).toEqual({ grossMinor: 0, refundMinor: 0, disputeMinor: 0, feeMinor: 0, taxMinor: 0 });
  });

  it.each<[string, StoredMovement[], object]>([
    ["a dispute won in a later month", [row("dispute", 1000, { fee_minor: 1500 })], { grossMinor: 2500, disputeMinor: 0, feeMinor: 0 }],
    ["a refund that failed later", [row("charge", 100), row("refund", 1000)], { grossMinor: 1100, refundMinor: 0 }],
    ["a payment that failed later", [row("charge", -1000)], { grossMinor: 0, refundMinor: 1000 }],
    ["tax given back for an earlier month", [row("refund", -540, { tax_minor: -40 })], { refundMinor: 540, taxMinor: 0 }],
  ])("keeps every number at zero or above and the net right for %s", (_, rows, expected) => {
    const totals = moneyTotals(rows);
    expect(totals).toMatchObject(expected);
    expect(net(totals)).toBe(rows.reduce((sum, r) => sum + r.net_minor, 0));
    expect(Object.values(totals).every((v) => v >= 0)).toBe(true);
  });

  it("settles a payment in the month of its payout, and takes it back when the payout fails later", () => {
    const carried = [row("charge", 1000, { fee_minor: -59, payout_ref: "po_1", occurred_at: iso(DEC + DAY) }),
      row("refund", -100, { payout_ref: "po_1", occurred_at: iso(DEC + DAY) })];
    const paid = row("payout", -5000, { payout_ref: "po_1", occurred_at: iso(DEC + 30 * DAY) });
    const back = row("payout", 5000, { payout_ref: "po_1", occurred_at: iso(JAN + DAY) });
    expect([settledIn(LAST, [...carried, paid]), settledIn(MONTH, [...carried, paid])]).toEqual([841, 0]);
    expect([settledIn(LAST, [back, ...carried, paid]), settledIn(MONTH, [back, ...carried, paid])]).toEqual([841, -841]);
    expect(settledIn(MONTH, [row("charge", 1000)])).toBe(0);
    // The months are read from the newest back, so the return can be stored before the payout itself.
    expect(settledIn(MONTH, [...carried, back])).toBe(-841);
  });

  it("settles less than nothing when the bank had to pay in", () => {
    expect(settledIn(MONTH, [row("refund", -300, { payout_ref: "po_2" }), row("payout", 300, { payout_ref: "po_2" })])).toBe(-300);
  });
});

describe("member counts", () => {
  const sub = (over: object = {}) => ({ subscription_ref: "s", state: "active", started_at: iso(DEC), ended_at: null, paid_through: iso(FEB), ...over });
  it("counts who is a member, who began and who ended, and leaves out who never paid", () => {
    const all = [sub(), sub({ state: "grace", started_at: iso(JAN) }), sub({ state: "suspended" }),
      sub({ state: "expired", ended_at: iso(JAN + 2 * DAY), paid_through: iso(JAN + 2 * DAY) }),
      sub({ state: "expired", started_at: iso(JAN), ended_at: iso(JAN + DAY), paid_through: null }), sub({ state: "pending", started_at: iso(JAN) }),
      sub({ state: "expired", ended_at: iso(FEB), paid_through: iso(FEB) })];
    expect(memberCounts(MONTH, FEB + DAY, all)).toEqual({ activeSubscriptions: 3, newSubscriptions: 1, cancellations: 1 });
    // Before the one of the third day ended, it still counts.
    expect(memberCounts(MONTH, JAN + DAY, all.slice(0, 4)).activeSubscriptions).toBe(3);
  });
});

const db = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: db.admin }));
const { GET } = await import("@/app/api/ops/v1/commerce/route");

describe("GET /api/ops/v1/commerce", () => {
  const KEY = "c".repeat(40), OTHER = "r".repeat(40);
  const get = (query = "", key: string | null = KEY) => GET(new Request(`https://app.test/api/ops/v1/commerce${query}`,
    { headers: key === null ? {} : { authorization: `Bearer ${key}` } }));
  /** Answers every table with these rows and notes which month was asked for. */
  let asked: string[] = [];
  const tables = (rows: Record<string, object[]>) => ({ from: (table: string) => {
    const data = rows[table] ?? [];
    const chain: Record<string, unknown> = { then: (done: (v: unknown) => void) => done({ data, error: null, count: data.length }) };
    for (const step of ["select", "gte", "lt", "gt", "or", "in", "order", "limit"]) chain[step] = () => chain;
    chain.eq = (column: string, value: string) => { if (column === "period_start") asked.push(value.slice(0, 7)); return chain; };
    return chain;
  } });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: JAN + 10 * DAY });
    resetRateLimits(); asked = []; db.admin.mockReset();
    db.admin.mockReturnValue(tables({ billing_reconciliation: [{ currency: "USD", state: "pending", expected_minor: 0, checked_at: iso(JAN + DAY) }] }));
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_COMMERCE", KEY], ["OPS_KEY_RELEASE", OTHER]]) vi.stubEnv(k, v);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); setRateLimitStore(null); });

  it("refuses a missing, wrong or other key, and is not there when switched off or in a preview, before any query", async () => {
    expect([(await get("", null)).status, (await get("", "x".repeat(40))).status, (await get("", OTHER)).status]).toEqual([401, 401, 403]);
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect((await get()).status).toBe(404);
    vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "preview");
    expect((await get()).status).toBe(404);
    expect(db.admin).not.toHaveBeenCalled();
  });

  it("gives exactly the agreed fields, with the mode of this server and the time of the last comparison", async () => {
    const res = await get(), body = await res.json();
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(ANSWER.parse(body)).toMatchObject({ mode: "live", periodStart: iso(JAN), periodEnd: iso(FEB), reconciled: false, observedAt: iso(JAN + DAY) });
    vi.stubEnv("VERCEL_ENV", "development");
    expect(await (await get()).json()).toMatchObject({ mode: "test" });
  });

  it("reports the month before once more in the first three days, and any earlier month on request", async () => {
    for (const at of [JAN, JAN + 3 * DAY - 1, JAN + 3 * DAY]) { vi.setSystemTime(at); await get(); }
    await get("?month=2042-11");
    expect(asked).toEqual(["2042-12", "2042-12", "2043-01", "2042-11"]);
    for (const bad of ["", "2043-02", "2043-1", "2043-13", "2043-01-01", "x"]) expect((await get(`?month=${bad}`)).status, bad).toBe(400);
  });

  it("answers 503 instead of zeros for a month that was never compared", async () => {
    db.admin.mockReturnValue(tables({}));
    const res = await get();
    expect([res.status, await res.json()]).toMatchObject([503, { error: "not_checked_yet" }]);
  });

  it("has a rate limit of its own", async () => {
    const hit = vi.fn(async (_key: string) => ({ allowed: false, remaining: 0, resetAt: Date.now() + 1000 }));
    setRateLimitStore({ hit });
    expect((await get()).status).toBe(429);
    expect(hit.mock.calls[0][0]).toContain("ops-commerce");
    expect(db.admin).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("the stored month", () => {
  const admin = HAS_BRANCH ? adminClient() : (null as unknown as SupabaseClient);
  let name = "", user = "", customer = "";
  beforeEach(() => {
    [name, user, customer] = [`fake-${randomUUID()}`, randomUUID(), randomUUID()];
    runSql(`insert into auth.users (id, email) values ('${user}', 'commerce-${user}@example.test');
      insert into public.billing_customers (id, account_id, provider, customer_ref, mode) values ('${customer}', '${user}', '${name}', 'cus_${user}', 'test')`);
  });
  afterEach(() => {
    runSql(`delete from public.billing_transactions where provider = '${name}'; delete from public.billing_subscriptions where provider = '${name}';
      delete from public.billing_customers where provider = '${name}'; delete from auth.users where id = '${user}';
      delete from public.billing_reconciliation where provider = '${name}'`);
  });
  const store = (rows: StoredMovement[], mode = "test") => rows.forEach((r) => runSql(`insert into public.billing_transactions
    (provider, transaction_ref, customer_id, mode, kind, status, currency, gross_minor, fee_minor, tax_minor, net_minor, occurred_at, payout_ref)
    values ('${name}', '${name}${r.transaction_ref}', '${customer}', '${mode}', '${r.kind}', 'available', '${r.currency}', ${r.gross_minor}, ${r.fee_minor},
      ${r.tax_minor}, ${r.net_minor}, '${r.occurred_at}', ${r.payout_ref === null ? "null" : `'${r.payout_ref}'`})`));
  const check = (expected: number, state = "matched", currency = "USD", mode = "test") => runSql(`insert into public.billing_reconciliation
    (provider, mode, period_start, period_end, currency, expected_minor, observed_minor, state, checked_at)
    values ('${name}', '${mode}', '${iso(JAN)}', '${iso(FEB)}', '${currency}', ${expected}, ${expected}, '${state}', '${iso(FEB + DAY)}')
    on conflict (provider, mode, period_start, period_end, currency) do update set expected_minor = excluded.expected_minor, state = excluded.state`);
  const read = (mode: "test" | "live" = "test") => commerceSummary(admin, { provider: name, mode }, MONTH, FEB + 2 * DAY);

  it("gives one mode's totals for a month, with a payout that carried money from the month before", async () => {
    store([row("charge", 700, { payout_ref: "po_1", occurred_at: iso(DEC + 30 * DAY) }), row("payout", -1641, { payout_ref: "po_1" }),
      row("charge", 1000, { fee_minor: -59, tax_minor: 80, payout_ref: "po_1", occurred_at: iso(JAN) }), row("charge", 9, { occurred_at: iso(FEB) })]);
    store([row("charge", 77777)], "live");
    runSql(`insert into public.billing_subscriptions (customer_id, provider, mode, subscription_ref, price_ref, tier, state, paid_through, started_at, provider_updated_at)
      values ('${customer}', '${name}', 'test', 'sub_${user}', 'price_1', 'individual', 'active', '${iso(FEB)}', '${iso(JAN)}', '${iso(JAN)}')`);
    expect(await read()).toBeNull();
    check(941 - 1641);
    const summary = await read();
    expect(ANSWER.parse(summary)).toEqual({ version: 1, mode: "test", periodStart: iso(JAN), periodEnd: iso(FEB), currency: "USD",
      activeSubscriptions: 1, newSubscriptions: 1, cancellations: 0, grossMinor: 1000, refundMinor: 0, disputeMinor: 0, feeMinor: 59, taxMinor: 80,
      settledMinor: 1641, reconciled: true, observedAt: iso(FEB + DAY) });
    expect(JSON.stringify(summary)).not.toMatch(new RegExp(`${user}|${customer}|cus_|sub_|po_`));
    // A comparison in test mode says nothing about live money.
    expect(await read("live")).toBeNull();
    check(77777, "matched", "USD", "live");
    expect(await read("live")).toMatchObject({ mode: "live", grossMinor: 77777, activeSubscriptions: 0, reconciled: true });
    expect(await read()).toEqual(summary);
  });

  it("is reconciled only when the month matched and nothing is left out of the totals", async () => {
    store([row("charge", 1000)]);
    const reconciled = async () => (await read())!.reconciled;
    for (const [expected, state, answer] of [[1000, "matched", true], [1000, "pending", false], [1000, "mismatched", false], [999, "matched", false]] as const) {
      check(expected, state);
      expect(await reconciled(), `${expected} ${state}`).toBe(answer);
    }
    // Held back and given free again: nothing is left out. Only one of the two: something is.
    store([row("adjustment", -50), row("adjustment", 50)]); check(1000);
    expect(await reconciled()).toBe(true);
    store([row("adjustment", 5)]); check(1005);
    expect(await reconciled()).toBe(false);
    store([row("adjustment", -5)]); check(1000);
    store([row("charge", 10, { currency: "EUR" })]); check(10, "matched", "EUR");
    expect(await read()).toMatchObject({ grossMinor: 1000, reconciled: false });
  });
});
