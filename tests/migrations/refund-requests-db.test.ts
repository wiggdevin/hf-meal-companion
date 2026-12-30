/** Refund requests (20270204090000) on a throwaway Postgres: the rule for the first payment, one request, and who may read it. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270204090000_refund_requests.sql", DOWN = "supabase/migrations/down/20270204090000_refund_requests.down.sql";
const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);`;
const OLD = "2027-01-01T00:00:00Z", PAID = "2027-03-01T00:00:00Z", SINCE = "2027-02-20T00:00:00Z";

describe.skipIf(!HAS_PG)("refund requests on Postgres", () => {
  let pg: TempPg;
  const server = (sql: string) => pg.must(sql, { role: "service_role" });
  const customer = (user: string, name: string, mode = "test") => pg.must(`insert into public.billing_customers
    (account_id, provider, customer_ref, mode) values ('${user}', 'stripe', 'cus_${name}', '${mode}')`);
  const subscription = (name: string, ref: string, { ends = true, ended = false } = {}) => pg.must(`insert into public.billing_subscriptions
    (customer_id, provider, mode, subscription_ref, price_ref, tier, state, cancel_at_end, started_at, ended_at, provider_updated_at)
    select id, 'stripe', mode, '${ref}', 'price_1', 'individual', '${ended ? "expired" : "active"}', ${ends}, '${PAID}',
      ${ended ? `'${PAID}'` : "null"}, '${PAID}' from public.billing_customers where customer_ref = 'cus_${name}'`);
  const movement = (name: string, ref: string, { kind = "charge", status = "available", gross = 999, charge = "ch_first", at = PAID } = {}) =>
    pg.must(`insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, currency,
      gross_minor, fee_minor, net_minor, charge_ref, occurred_at)
      select 'stripe', '${ref}', id, mode, '${kind}', '${status}', 'USD', ${gross}, 0, ${gross}, ${charge === "" ? "null" : `'${charge}'`}, '${at}'
      from public.billing_customers where customer_ref = 'cus_${name}'`);
  const paid = (user = A, name = "a", charge = "ch_first") => { customer(user, name); subscription(name, `sub_${name}`); movement(name, `txn_${name}`, { charge }); };
  const first = (user = A, mode = "test") => server(`select charge_ref || '|' || amount_minor || '|' || currency || '|' || customer_ref
    from public.billing_first_payment('${user}', 'stripe', '${mode}')`);
  const ask = (user = A, since = SINCE) => server(`select public.billing_ask_refund('${user}', 'stripe', 'test', '${since}')`);
  const open = () => server("select charge_ref || '|' || amount_minor || '|' || customer_ref from public.billing_open_refunds('stripe', 'test')");
  const stored = () => pg.must("select count(*) from public.billing_refund_requests");

  beforeAll(() => {
    pg = startTempPg("refunds-", { prelude: PRELUDE, files: ["20270201090000_membership.sql"] });
    pg.must("alter table public.billing_transactions add column charge_ref text");
    pg.mustApply(UP);
  });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must(`truncate public.billing_refund_requests, public.billing_transactions, public.billing_subscriptions,
    public.billing_customers cascade; delete from auth.users; insert into auth.users values ('${A}'), ('${B}')`));

  it("offers the first payment of a membership that is set to end or has ended", () => {
    paid();
    expect(first()).toBe("ch_first|999|USD|cus_a");
    pg.must(`update public.billing_subscriptions set state = 'expired', ended_at = '${PAID}', cancel_at_end = false`);
    expect(first(), "it has ended").toBe("ch_first|999|USD|cus_a");
    expect(first(B), "of another account").toBe("");
    expect(first(A, "live"), "of the other mode").toBe("");
  });

  it.each<[string, () => void]>([
    ["the membership goes on", () => pg.must("update public.billing_subscriptions set cancel_at_end = false")],
    ["a second membership goes on", () => subscription("a", "sub_more", { ends: false })],
    ["there is no membership", () => pg.must("delete from public.billing_subscriptions")],
    ["a second payment", () => movement("a", "txn_2", { charge: "ch_second" })],
    ["an earlier payment", () => movement("a", "txn_0", { charge: "ch_zero", at: OLD })],
    ["a part of it was given back", () => movement("a", "txn_r", { kind: "refund", gross: -100 })],
    ["a refund came without its customer", () => { movement("a", "txn_r", { kind: "refund", gross: -999 }); pg.must("update public.billing_transactions set customer_id = null where kind = 'refund'"); }],
    ["the payment is of the other mode", () => pg.must("update public.billing_transactions set mode = 'live'")],
    ["the payment is of another provider", () => pg.must("update public.billing_transactions set provider = 'other'")],
    ["the membership is of the other mode", () => pg.must("update public.billing_subscriptions set mode = 'live'")],
    ["it is disputed", () => movement("a", "txn_d", { kind: "dispute", gross: -999 })],
    ["it failed", () => pg.must("update public.billing_transactions set status = 'failed'")],
    ["it was free", () => pg.must("update public.billing_transactions set gross_minor = 0, net_minor = 0")],
    ["it was no card payment", () => pg.must("update public.billing_transactions set charge_ref = 'py_first'")],
    ["it has no payment reference", () => pg.must("update public.billing_transactions set charge_ref = null")],
  ])("offers nothing and drops an open request when %s", (_, change) => {
    paid();
    expect(ask()).toBe("t");
    expect(open()).toBe("ch_first|999|cus_a");
    change();
    expect([first(), open()]).toEqual(["", ""]);
    pg.must("delete from public.billing_refund_requests");
    expect([ask(), stored()]).toEqual(["f", "0"]);
  });

  it("stores one request for each account, however often it asks", () => {
    paid();
    paid(B, "b", "ch_other");
    expect([ask(), ask(), stored()]).toEqual(["t", "t", "1"]);
    expect(ask(A, "2027-04-01T00:00:00Z"), "the days are over, but it asked in time").toBe("t");
    expect([ask(B), open()]).toEqual(["t", "ch_first|999|cus_a\nch_other|999|cus_b"]);
  });

  it("refuses a payment that is older than the days", () => {
    paid();
    expect([ask(A, "2027-03-01T00:00:01Z"), stored()]).toEqual(["f", "0"]);
    expect(ask(A, PAID)).toBe("t");
  });

  it("comes back when the membership is cancelled again, and never for another payment", () => {
    paid();
    ask();
    pg.must("update public.billing_subscriptions set cancel_at_end = false");
    expect(open()).toBe("");
    pg.must("update public.billing_subscriptions set cancel_at_end = true");
    expect(open()).toBe("ch_first|999|cus_a");
    pg.must("update public.billing_transactions set charge_ref = 'ch_changed'");
    expect(open()).toBe("");
  });

  it("lists 500 at most, the oldest first, or the one that is asked for", () => {
    pg.must(`insert into auth.users select ('cccccccc-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 501) n;
      insert into public.billing_customers (account_id, provider, customer_ref, mode)
        select id, 'stripe', 'cus_' || right(id::text, 3), 'test' from auth.users where id::text like 'cccc%';
      insert into public.billing_subscriptions (customer_id, provider, mode, subscription_ref, price_ref, tier, state, cancel_at_end, started_at, provider_updated_at)
        select id, 'stripe', mode, 'sub_' || customer_ref, 'price_1', 'individual', 'active', true, '${PAID}', '${PAID}' from public.billing_customers;
      insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, currency, gross_minor, fee_minor, net_minor, charge_ref, occurred_at)
        select 'stripe', 'txn_' || customer_ref, id, 'test', 'charge', 'available', 'USD', 999, 0, 999, 'ch_' || right(customer_ref, 3), '${PAID}' from public.billing_customers;
      insert into public.billing_refund_requests (user_id, provider, charge_ref, requested_at)
        select account_id, 'stripe', 'ch_' || right(customer_ref, 3), '${PAID}'::timestamptz - right(customer_ref, 3)::int * interval '1 minute' from public.billing_customers`);
    const refs = open().split("\n").map((line) => line.slice(0, 6));
    expect([refs.length, refs[0], refs.at(-1)]).toEqual([500, "ch_501", "ch_002"]);
    const one = (id: string) => server(`select charge_ref from public.billing_open_refunds('stripe', 'test', ${id})`);
    expect(one("(select id from public.billing_refund_requests where charge_ref = 'ch_001')"), "also behind the 500").toBe("ch_001");
    expect(one("gen_random_uuid()")).toBe("");
  });

  it("goes with the account and is closed to everybody but the server", () => {
    paid();
    ask();
    for (const role of ["anon", "authenticated"]) {
      for (const sql of ["select * from public.billing_refund_requests", "select * from public.billing_open_refunds('stripe', 'test')",
        `select * from public.billing_first_payment('${A}', 'stripe', 'test')`, `select public.billing_ask_refund('${A}', 'stripe', 'test', '${SINCE}')`]) {
        expect(pg.sql(sql, { role }).err).toMatch(/permission denied/);
      }
    }
    expect(pg.sql("update public.billing_refund_requests set charge_ref = 'ch_x'", { role: "service_role" }).err).toMatch(/permission denied/);
    pg.must(`delete from auth.users where id = '${A}'`);
    expect([stored(), open()]).toEqual(["0", ""]);
  });

  it("goes down only without a request, unless the loss is accepted", () => {
    paid();
    ask();
    expect(pg.applyFile(DOWN).err).toMatch(/holds rows that cannot be rebuilt/);
    pg.must("alter database postgres set app.allow_down_data_loss = 'on'");
    pg.mustApply(DOWN);
    pg.must("alter database postgres reset app.allow_down_data_loss");
    expect(pg.must("select count(*) from pg_proc where proname in ('billing_first_payment', 'billing_ask_refund', 'billing_open_refunds')")).toBe("0");
    pg.mustApply(DOWN);
    pg.mustApply(UP);
  });
});
