/** Membership tables and functions on the migrated schema (local database only). */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { HAS_DB, pgEnvFromUrl, runSql } from "../helpers/supabase";
import { readDown, readMig } from "../migrations/_sql-read";

const FILE = "20270201090000_membership.sql";
const TABLES = ["billing_checkouts", "billing_customers", "billing_entitlements", "billing_events",
  "billing_reconciliation", "billing_subscriptions", "billing_transactions"];
const [T1, T2, T3] = ["2040-01-01T00:00:00Z", "2040-01-02T00:00:00Z", "2040-01-03T00:00:00Z"];
const UNTIL = "2040-02-01T00:00:00Z";
const users: string[] = [];
const refs: string[] = [];
const lit = (v: string | null) => (v === null ? "null" : `'${v}'`);
/** Runs as the server's own role, so a missing grant fails here. psql prints command tags; rows come last. */
const asServer = (sql: string) => runSql(`set role service_role; ${sql}`).split("\n").filter((l) => l !== "SET").join("\n");
const ref = () => { const r = `t-${randomUUID()}`; refs.push(r); return r; };

function member() {
  const [user, customerRef] = [randomUUID(), ref()];
  users.push(user);
  runSql(`insert into auth.users (id, email) values ('${user}', 'membership-${user}@example.test')`);
  asServer(`insert into public.billing_customers (account_id, provider, customer_ref, mode)
    values ('${user}', 'fake', '${customerRef}', 'test')`);
  return { user, customerRef, subscriptionRef: ref() };
}
type Member = ReturnType<typeof member>;
type State = { at?: string; state?: string; features?: string[]; until?: string | null; mode?: string;
  /** The stored revision the caller saw before it asked the provider. Defaults to the one stored now. */
  expected?: number; started?: string };
const revisionOf = (m: Member) => Number(runSql(`select coalesce(max(revision), 0) from public.billing_subscriptions
  where subscription_ref = '${m.subscriptionRef}'`));
const applySql = (m: Member, s: State = {}) => {
  const features = s.features ?? ["advanced_reports"];
  return `select status || ':' || revision from public.billing_apply_subscription(${s.expected ?? revisionOf(m)}, 'fake', '${s.mode ?? "test"}',
    '${m.customerRef}', '${m.subscriptionRef}', 'price_1', 'individual', '${s.state ?? "active"}', '${UNTIL}', false,
    '${s.started ?? T1}', null, null, null, '${s.at ?? T1}', array[${features.map(lit).join(",")}]::text[],
    ${lit(s.until === undefined ? UNTIL : s.until)})`;
};
const apply = (m: Member, s: State = {}) => asServer(applySql(m, s));
const access = (m: Member) => runSql(`select feature || ':' || (revoked_at is null) || ':' || revision
  from public.billing_entitlements where user_id = '${m.user}' order by 1`).split("\n").filter(Boolean);
const storedState = (m: Member) => runSql(`select state from public.billing_subscriptions where subscription_ref = '${m.subscriptionRef}'`);
const psql = (sql: string) => new Promise<string>((resolve, reject) => {
  const p = spawn("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
    { env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL!) } });
  let [out, err] = ["", ""];
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { err += d; });
  p.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err))));
});

afterEach(() => {
  if (!HAS_DB || refs.length === 0) return;
  const list = refs.map(lit).join(",");
  runSql(`delete from public.billing_transactions where transaction_ref in (${list});
    delete from public.billing_events where event_ref in (${list});
    delete from public.billing_subscriptions where subscription_ref in (${list});
    delete from public.billing_customers where customer_ref in (${list});
    ${users.length ? `delete from auth.users where id in (${users.map(lit).join(",")});` : ""}`);
  refs.length = 0;
  users.length = 0;
});

describe.skipIf(!HAS_DB)("membership tables", () => {
  it("force RLS with no policy, and give no user role a table or function", () => {
    const names = TABLES.map(lit).join(",");
    expect(runSql(`select relname from pg_class where relnamespace = 'public'::regnamespace and relname in (${names})
      and relrowsecurity and relforcerowsecurity order by 1`).split("\n")).toEqual(TABLES);
    expect(runSql(`select count(*) from pg_policies where schemaname = 'public' and tablename in (${names})`)).toBe("0");
    expect(runSql(`select c.relname || r.role || p.priv from pg_class c cross join (values ('anon'), ('authenticated')) r(role)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.relnamespace = 'public'::regnamespace and c.relname in (${names}) and has_table_privilege(r.role, c.oid, p.priv)`)).toBe("");
    expect(runSql(`select p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ':'
      || has_function_privilege('authenticated', p.oid, 'execute') || ':' || has_function_privilege('service_role', p.oid, 'execute')
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'billing\\_%' order by 1`).split("\n"))
      .toEqual(["billing_apply_subscription:false:false:true", "billing_ask_refund:false:false:true",
        "billing_claim_events:false:false:true", "billing_first_payment:false:false:true", "billing_open_refunds:false:false:true"]);
  });

  it("let the server delete only what goes with an account, and truncate nothing", () => {
    const rights = runSql(`select c.relname || ':' || string_agg(p.priv, ',' order by p.priv) from pg_class c
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.relnamespace = 'public'::regnamespace and c.relname in (${TABLES.map(lit).join(",")})
      and has_table_privilege('service_role', c.oid, p.priv) group by c.relname order by c.relname`).split("\n");
    const deletable = ["billing_checkouts", "billing_entitlements"];
    expect(rights).toEqual(TABLES.map((t) => `${t}:${deletable.includes(t) ? "DELETE," : ""}INSERT,SELECT,UPDATE`));
  });

  it("allow one open checkout per account, and another once it is closed", () => {
    const m = member();
    const open = () => asServer(`insert into public.billing_checkouts (user_id, tier, price_ref, request_key, expires_at)
      values ('${m.user}', 'individual', 'price_1', '${randomUUID()}', '${UNTIL}')`);
    open();
    expect(open).toThrow(/billing_checkouts_one_open/);
    asServer(`update public.billing_checkouts set state = 'expired' where user_id = '${m.user}'`);
    open();
    expect(runSql(`select count(*) from public.billing_checkouts where user_id = '${m.user}'`)).toBe("2");
  });

  it("refuse access from a subscription that never ends", () => {
    const m = member();
    for (const until of [null, "infinity"]) {
      expect(() => asServer(`insert into public.billing_entitlements
        (user_id, feature, source_ref, mode, source_kind, valid_from, valid_until) values
        ('${m.user}', 'advanced_reports', '${randomUUID()}', 'test', 'subscription', '${T1}', ${lit(until)})`)).toThrow(/check constraint/);
    }
  });
});

describe.skipIf(!HAS_DB)("account deletion", () => {
  it("keeps the bookkeeping without its owner, removes checkouts and access, and leaves others alone", () => {
    const [gone, stays] = [member(), member()];
    for (const m of [gone, stays]) {
      apply(m);
      const tx = ref();
      asServer(`insert into public.billing_checkouts (user_id, tier, price_ref, request_key, expires_at)
          values ('${m.user}', 'individual', 'price_1', '${randomUUID()}', '${UNTIL}');
        insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, currency,
          gross_minor, net_minor, occurred_at) select 'fake', '${tx}', id, 'test', 'charge', 'available', 'USD', 500, 500, '${T1}'
          from public.billing_customers where customer_ref = '${m.customerRef}'`);
    }
    const rows = (m: Member) => runSql(`select (select count(*) from public.billing_checkouts where user_id = '${m.user}')
      || ',' || (select count(*) from public.billing_entitlements where user_id = '${m.user}')
      || ',' || coalesce(c.account_id::text, 'none')
      || ',' || (select count(*) from public.billing_subscriptions where customer_id = c.id)
      || ',' || (select count(*) from public.billing_transactions where customer_id = c.id)
      from public.billing_customers c where c.customer_ref = '${m.customerRef}'`);
    expect(rows(gone)).toBe(`1,1,${gone.user},1,1`);

    expect(asServer(`select public.delete_account('${gone.user}') ->> 'status'`)).toBe("deleted");

    expect(rows(gone)).toBe("0,0,none,1,1");
    expect(rows(stays)).toBe(`1,1,${stays.user},1,1`);
    expect(runSql(`select count(*) from auth.users where id = '${gone.user}'`)).toBe("0");
    // A late event for the deleted account still updates the books and gives nobody access.
    expect(apply(gone, { at: T2, state: "expired", features: [] })).toBe("applied:2");
    expect(access(gone)).toEqual([]);
  });

  it("racing a subscription update ends with no access and no deadlock", async () => {
    const m = member();
    apply(m);
    const [first, second] = await Promise.all([
      psql(`begin; set local role service_role; select public.delete_account('${m.user}') ->> 'status'; select pg_sleep(0.5); commit;`),
      psql(`select pg_sleep(0.2); set role service_role; ${applySql(m, { at: T2 })}`),
    ]);
    expect([first, second]).toEqual(["deleted", "applied:2"]);
    expect(access(m)).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("billing_apply_subscription", () => {
  it("applies newer states, ignores repeats and older ones, and revokes then restores access", () => {
    const m = member();
    expect(apply(m, { at: T2 })).toBe("applied:1");
    expect(apply(m, { at: T2 })).toBe("unchanged:1");
    expect(apply(m, { at: T1, state: "expired", features: [] })).toBe("stale:1");
    expect([storedState(m), access(m)]).toEqual(["active", ["advanced_reports:true:1"]]);
    expect(apply(m, { at: T3, state: "suspended", features: [] })).toBe("applied:2");
    expect([storedState(m), access(m)]).toEqual(["suspended", ["advanced_reports:false:2"]]);
    expect(apply(m, { at: T3, features: ["advanced_reports", "adaptive_coaching"] })).toBe("applied:3");
    expect(access(m)).toEqual(["adaptive_coaching:true:1", "advanced_reports:true:3"]);
  });

  it("lets one of two callers with the same expected revision win, in either order", () => {
    for (const [first, second] of [["active", "suspended"], ["suspended", "active"]]) {
      const m = member();
      const s = (state: string) => ({ at: T2, state, expected: 1, features: state === "active" ? ["advanced_reports"] : [] });
      expect(apply(m, { state: "pending", features: [] })).toBe("applied:1");
      expect([apply(m, s(first)), apply(m, s(second)), storedState(m)]).toEqual(["applied:2", "conflict:2", first]);
      expect(access(m)).toEqual(first === "active" ? ["advanced_reports:true:1"] : []);
    }
  });

  it("lets one of two callers racing to write the first state win", async () => {
    const m = member();
    const [a, b] = await Promise.all([
      psql(`begin; set local role service_role; ${applySql(m, { expected: 0 })}; select pg_sleep(0.5); commit;`),
      psql(`select pg_sleep(0.2); set role service_role; ${applySql(m, { expected: 0, state: "suspended", features: [] })}`),
    ]);
    expect([a, b, storedState(m)]).toEqual(["applied:1", "conflict:1", "active"]);
  });

  it("answers a repeat after a crash with conflict, then unchanged once the caller has read again", () => {
    const m = member();
    expect(apply(m, { expected: 0 })).toBe("applied:1");
    expect([apply(m, { expected: 0 }), apply(m, { expected: 1 })]).toEqual(["conflict:1", "unchanged:1"]);
    expect(apply({ ...m, subscriptionRef: ref() }, { expected: 3 })).toBe("conflict:0");
  });

  it("raises the revision when only access changed, and keeps the first start and the customer's mode", () => {
    const m = member();
    apply(m, { started: T1 });
    expect(apply(m, { until: "2040-03-01T00:00:00Z", started: T3 })).toBe("applied:2");
    expect(access(m)).toEqual(["advanced_reports:true:2"]);
    expect(runSql(`select s.started_at = '${T1}'::timestamptz, e.mode from public.billing_subscriptions s
      join public.billing_entitlements e on e.source_ref = s.id where s.subscription_ref = '${m.subscriptionRef}'`)).toBe("t|test");
  });

  it("refuses the wrong mode, another customer's subscription, and access without an end or a paying state", () => {
    const [m, other] = [member(), member()];
    expect(() => apply(m, { mode: "live" })).toThrow(/billing_customer_unknown/);
    apply(m);
    expect(() => apply({ ...other, subscriptionRef: m.subscriptionRef })).toThrow(/billing_subscription_conflict/);
    for (const until of [null, "infinity"]) expect(() => apply(m, { at: T2, until })).toThrow(/billing_subscription_invalid/);
    expect(() => apply(m, { at: T2, state: "suspended" })).toThrow(/billing_subscription_invalid/);
    expect([access(m), access(other)]).toEqual([["advanced_reports:true:1"], []]);
  });
});

describe.skipIf(!HAS_DB)("billing_claim_events", () => {
  const event = (extra: { retry?: string; processed?: string } = {}) => {
    const r = ref();
    // Received long ago, so these come before anything another suite left behind.
    asServer(`insert into public.billing_events (provider, event_ref, event_type, object_ref, mode, occurred_at, received_at,
      retry_at, processed_at) values ('fake', '${r}', 'subscription.updated', 'sub_1', 'test', '${T1}', '2001-01-01',
      ${lit(extra.retry ?? null)}, ${lit(extra.processed ?? null)})`);
    return r;
  };
  const claimSql = "select event_ref || ':' || attempts from public.billing_claim_events(1, 60)";

  it("gives two callers at once different events", async () => {
    const mine = [event(), event()].map((r) => `${r}:1`).sort();
    const [a, b] = await Promise.all([
      psql(`begin; set local role service_role; ${claimSql}; select pg_sleep(0.5); commit;`),
      psql(`select pg_sleep(0.2); set role service_role; ${claimSql}`),
    ]);
    expect([a, b].sort()).toEqual(mine);
  });

  it("returns an event only after its lease or retry time, never once processed", () => {
    const due = event();
    event({ retry: "2100-01-01" });
    event({ processed: T1 });
    const claimed = () => asServer("select event_ref || ':' || attempts from public.billing_claim_events(100, 60)")
      .split("\n").filter((l) => refs.some((r) => l.startsWith(r)));
    expect(claimed()).toEqual([`${due}:1`]);
    expect(claimed()).toEqual([]);
    runSql(`update public.billing_events set lease_until = now() - interval '1 second' where event_ref = '${due}'`);
    expect(claimed()).toEqual([`${due}:2`]);
    expect(() => asServer("select * from public.billing_claim_events(0, 60)")).toThrow(/billing_claim_invalid/);
  });
});

describe.skipIf(!HAS_DB)("the down migration", () => {
  const strip = (sql: string) => sql.replace(/^set local .*$/gm, "");
  it("refuses while bookkeeping exists, then removes everything and lets the up run again", () => {
    const [up, down] = [strip(readMig(FILE)), strip(readDown(FILE))];
    member();
    const refused = (table: string, insert = "") => expect(() => runSql(`begin; ${insert} ${down}; rollback;`))
      .toThrow(new RegExp(`${table} holds rows that cannot be rebuilt`));
    refused("billing_customers");
    const empty = `delete from public.billing_transactions; delete from public.billing_events;
      delete from public.billing_subscriptions; delete from public.billing_customers;`;
    refused("billing_reconciliation", `${empty} insert into public.billing_reconciliation
      (provider, mode, period_start, period_end, currency, expected_minor) values ('fake', 'test', '${T1}', '${T2}', 'USD', 0);`);
    refused("billing_entitlements", `${empty} delete from public.billing_reconciliation; insert into public.billing_entitlements
      (user_id, feature, source_ref, mode, source_kind, valid_from)
      values ('${users[0]}', 'advanced_reports', '${randomUUID()}', 'test', 'grant', '${T1}');`)
    const left = `select 'left:' || count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
      and relname in (${TABLES.map(lit).join(",")})`;
    const out = runSql(`begin; set local app.allow_down_data_loss = 'on'; ${down}; ${left}; ${up}; ${left}; rollback;`);
    expect(out.split("\n").filter((l) => l.startsWith("left:"))).toEqual(["left:0", "left:7"]);
  });
});
