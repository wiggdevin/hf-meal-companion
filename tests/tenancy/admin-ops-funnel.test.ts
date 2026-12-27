/** Campaign counts on the migrated schema (local database only): real rows in, only groups of ten or more out. */
import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readDown, readMig } from "../migrations/_sql-read";
import { HAS_DB, LOCAL_READY, adminClient, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET } from "@/app/api/ops/v1/funnel/route";
import { recordArrival } from "@/lib/server/business/attribution";

const FILE = "20270201090300_campaign_counts.sql", KEY = "f".repeat(48);
// A Monday long ago, so no other suite has an account or a payment in this week.
const WEEK = "2001-01-08", IN = "2001-01-10T12:00:00Z", LATER = "2001-01-15T00:00:00Z", BEFORE = "2001-01-07T23:59:59Z";
const canary = `canary-${randomUUID()}`;
const ref = () => `campaign_${randomUUID().replaceAll("-", "")}`;
const [BIG, SMALL] = [ref(), ref()];
const asServer = (sql: string) => runSql(`set role service_role; ${sql}`).split("\n").filter((l) => l !== "SET").join("\n");
const mine = `(select id from auth.users where email like '${canary}%')`;

/** Accounts of one campaign: the first `checkouts` of them opened a checkout, the first `paid` of them paid. */
function people(campaign: string | null, n: number, o: { at?: string; checkouts?: number; paid?: number; paidAt?: string; kind?: string;
  status?: string; mode?: string; confirmed?: boolean; session?: boolean } = {}) {
  const tag = `${canary}-${randomUUID()}`, at = o.at ?? IN;
  runSql(`insert into auth.users (id, email, created_at, email_confirmed_at) select gen_random_uuid(), '${tag}-' || g || '@example.test',
      '${at}', ${o.confirmed === false ? "null" : `'${at}'`} from generate_series(1, ${n}) g;
    create temp table p as select id, row_number() over (order by id) as g from auth.users where email like '${tag}%';
    ${campaign ? `insert into public.campaign_signups (user_id, campaign_ref) select id, '${campaign}' from p;` : ""}
    insert into public.billing_checkouts (user_id, tier, price_ref, request_key, session_ref, state, expires_at, created_at)
      select id, 'individual', '${canary}', gen_random_uuid(), ${o.session === false ? "null" : "gen_random_uuid()"}, 'expired', '${at}', '${at}'
      from p where g <= ${o.checkouts ?? 0};
    insert into public.billing_customers (account_id, provider, customer_ref, mode) select id, 'fake', '${canary}-' || id, '${o.mode ?? "live"}'
      from p where g <= ${o.paid ?? 0};
    insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, currency, gross_minor, net_minor, occurred_at)
      select 'fake', '${canary}-' || gen_random_uuid(), c.id, '${o.mode ?? "live"}', '${o.kind ?? "charge"}', '${o.status ?? "available"}', 'USD', 500, 500,
      '${o.paidAt ?? at}' from public.billing_customers c join p on p.id = c.account_id;`);
}
const visits = (week: string, campaign: string, n: number) => runSql(`insert into public.campaign_visits values ('${week}', '${campaign}', ${n})`);
function clear() {
  runSql(`delete from public.billing_transactions where transaction_ref like '${canary}%';
    delete from public.billing_customers where customer_ref like '${canary}%';
    delete from auth.users where email like '${canary}%'; delete from public.campaign_visits;`);
}
const funnel = async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2001-01-17T00:00:00Z") });
  try {
    const res = await GET(new Request("https://app.test/api/ops/v1/funnel", { headers: { authorization: `Bearer ${KEY}` } }));
    return { status: res.status, text: await res.text() };
  } finally { vi.useRealTimers(); }
};
const rows = async () => JSON.parse((await funnel()).text).rows;

describe.skipIf(!LOCAL_READY || !HAS_DB)("campaign counts (canary)", () => {
  beforeAll(() => {
    routeAdmin.client = adminClient();
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_FUNNEL", KEY]]) vi.stubEnv(k, v);
  });
  beforeEach(() => { resetRateLimits(); clear(); });
  afterAll(() => { clear(); vi.unstubAllEnvs(); });

  it("shows a count from ten on, null below, and leaves a small campaign out", async () => {
    visits(WEEK, BIG, 40); visits(WEEK, SMALL, 9); visits(WEEK, "none", 10);
    people(BIG, 12, { checkouts: 10, paid: 9 });
    people(SMALL, 9, { checkouts: 9, paid: 9 });
    people(null, 11);
    const { status, text } = await funnel();
    expect([status, JSON.parse(text).rows]).toEqual([200, [
      { campaignRef: BIG, visits: 40, signups: 12, checkouts: 10, paid: null },
      { campaignRef: null, visits: 10, signups: 11, checkouts: null, paid: null },
    ]]);
    for (const secret of [canary, SMALL, "@", ...runSql(`select id from ${mine} m`).split("\n")]) expect(text).not.toContain(secret);
  });

  it("counts only the week itself, from its first moment to before its last", async () => {
    visits("2001-01-01", BIG, 50); visits("2001-01-15", BIG, 50);
    people(BIG, 10, { at: `${WEEK}T00:00:00Z` });
    people(BIG, 10, { at: LATER, checkouts: 10, paid: 10 });
    people(BIG, 10, { at: BEFORE, checkouts: 10, paid: 10 });
    expect(await rows()).toEqual([{ campaignRef: BIG, visits: null, signups: 10, checkouts: null, paid: null }]);
  });

  it("counts an account once, at its first checkout and its first payment", async () => {
    people(BIG, 10, { at: BEFORE, checkouts: 10, paid: 10, paidAt: IN });
    const again = (at: string) => runSql(`insert into public.billing_checkouts (user_id, tier, price_ref, request_key, session_ref, state, expires_at, created_at)
        select id, 'individual', '${canary}', gen_random_uuid(), gen_random_uuid(), 'expired', '${at}', '${at}' from ${mine} m;
      insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, currency, gross_minor, net_minor, occurred_at)
        select 'fake', '${canary}-' || gen_random_uuid(), id, 'live', 'charge', 'available', 'USD', 500, 500, '${at}'
        from public.billing_customers where customer_ref like '${canary}%'`);
    again(IN);
    expect(await rows()).toEqual([{ campaignRef: BIG, visits: null, signups: null, checkouts: null, paid: 10 }]);
    again(BEFORE);
    expect(await rows()).toEqual([]);
  });

  it("leaves out unconfirmed accounts, checkouts that never opened, and money that is no payment", async () => {
    people(BIG, 10, { confirmed: false });
    people(BIG, 10, { at: BEFORE, checkouts: 10, session: false, paid: 10, paidAt: IN, kind: "refund" });
    people(BIG, 10, { at: BEFORE, paid: 10, paidAt: IN, status: "failed" });
    people(BIG, 10, { at: BEFORE, paid: 10, paidAt: IN, mode: "test" });
    expect(await rows()).toEqual([]);
  });

  it("forgets the campaign of a deleted account and does not count the account elsewhere", async () => {
    people(BIG, 10, { paid: 10 }); people(null, 9, { paid: 9 });
    const id = runSql(`select user_id from public.campaign_signups where campaign_ref = '${BIG}' limit 1`);
    expect(asServer(`select public.delete_account('${id}') ->> 'status'`)).toBe("deleted");
    expect(runSql(`select count(*) from public.campaign_signups where user_id = '${id}'`)).toBe("0");
    expect(await rows()).toEqual([]);
  });

  it("refuses a week that is not over, one that does not start on a Monday, and an unknown mode", () => {
    const ask = (week: string, mode = "'live'") => () => asServer(`select * from public.campaign_funnel(${week}, ${mode})`);
    const monday = "date_trunc('week', now() at time zone 'UTC')::date";
    for (const bad of [ask(monday), ask(`${monday} + 7`), ask("'2001-01-09'"), ask("null"), ask(`'${WEEK}'`, "'all'"), ask(`'${WEEK}'`, "null")]) {
      expect(bad).toThrow(/campaign_funnel_invalid/);
    }
    expect(ask(`${monday} - 7`)).not.toThrow();
  });

  it("adds visits up, and counts new campaigns past the 200th of a week as none", async () => {
    const arrive = (campaign: unknown, userId: string | null = null) => {
      resetRateLimits();
      return recordArrival({ headers: new Headers({ "x-real-ip": "203.0.113.5" }), campaign, userId });
    };
    const counted = () => runSql("select campaign_ref || ':' || visits from public.campaign_visits where visits > 1 or campaign_ref = 'none' order by 1").split("\n");
    await Promise.all([arrive(BIG), arrive(BIG), arrive(BIG), arrive(canary)]);
    expect(counted()).toEqual([`${BIG}:3`, "none:1"]);
    runSql(`insert into public.campaign_visits select date_trunc('week', now() at time zone 'UTC')::date, 'campaign_' || md5(g::text), 1 from generate_series(1, 199) g`);
    await arrive(SMALL); await arrive(BIG);
    expect(counted()).toEqual([`${BIG}:4`, "none:2"]);
  });

  it("keeps the first campaign of an account made today, and none for an older or unknown one", async () => {
    const arrive = (campaign: string, userId: string) => recordArrival({ headers: new Headers(), campaign, userId });
    const id = (age: string) => { const email = `${canary}-${randomUUID()}@example.test`;
      runSql(`insert into auth.users (id, email, created_at) values (gen_random_uuid(), '${email}', now() - interval '${age}')`);
      return runSql(`select id from auth.users where email = '${email}'`); };
    const [fresh, old] = [id("23 hours"), id("25 hours")];
    await arrive(BIG, fresh); await arrive(SMALL, fresh); await arrive(BIG, old); await arrive(BIG, randomUUID());
    expect(runSql("select user_id || ':' || campaign_ref from public.campaign_signups")).toBe(`${fresh}:${BIG}`);
  });

  it("gives no user role a table or a function, and stores no other form of reference", () => {
    expect(runSql(`select c.relname || r.role || p.priv from pg_class c cross join (values ('anon'), ('authenticated')) r(role)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.relnamespace = 'public'::regnamespace and c.relname in ('campaign_visits', 'campaign_signups')
      and (has_table_privilege(r.role, c.oid, p.priv) or not c.relforcerowsecurity)`)).toBe("");
    expect(runSql(`select p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ':'
      || has_function_privilege('authenticated', p.oid, 'execute') || ':' || has_function_privilege('service_role', p.oid, 'execute')
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'campaign\\_%' order by 1`).split("\n"))
      .toEqual(["campaign_count_visit:false:false:true", "campaign_funnel:false:false:true", "campaign_note_signup:false:false:true"]);
    expect(() => asServer(`select public.campaign_count_visit('${canary}')`)).toThrow(/check constraint/);
  });

  it("comes down only when empty or told to, and goes up again", () => {
    const strip = (sql: string) => sql.replace(/^set local .*$/gm, "");
    const [up, down] = [strip(readMig(FILE)), strip(readDown(FILE))];
    visits(WEEK, "none", 1);
    expect(() => runSql(`begin; ${down}; rollback;`)).toThrow(/campaign_visits holds rows that cannot be rebuilt/);
    const left = "select 'left:' || count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'campaign\\_%'";
    const out = runSql(`begin; set local app.allow_down_data_loss = 'on'; ${down}; ${left}; ${up}; ${left}; rollback;`);
    expect(out.split("\n").filter((l) => l.startsWith("left:"))).toEqual(["left:0", "left:2"]);
  });
});
