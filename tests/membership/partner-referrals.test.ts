/** The referral table and its functions on the migrated schema (local database only). */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { readDown, readMig } from "../migrations/_sql-read";

const FILE = "20270201090400_partner_referrals.sql";
const canary = `referral-${randomUUID()}`;
/** Runs as the server's own role, so a missing grant fails here. */
const asServer = (sql: string) => runSql(`set role service_role; ${sql}`).split("\n").filter((l) => l !== "SET").join("\n");
const mine = `(select id from public.billing_customers where customer_ref like '${canary}%')`;

function account(age = "1 hour") {
  const id = randomUUID();
  runSql(`insert into auth.users (id, email, created_at) values ('${id}', '${canary}-${id}@example.test', now() - interval '${age}')`);
  return id;
}
const customer = (user: string, mode = "live") => asServer(`insert into public.billing_customers (account_id, provider, customer_ref, mode)
  values ('${user}', 'fake', '${canary}-${user}', '${mode}') returning id`).split("\n")[0];
const refer = (user: string, partner = "north-studio", o: { rate?: number; until?: string; hold?: number } = {}) =>
  asServer(`select public.partner_note_referral('${user}', '${partner}', 'spring-paper', ${o.rate ?? 1000}, ${o.hold ?? 30}, ${o.until ?? "now() + interval '1 year'"})`);
const ref = (text?: string) => (text ? `'${canary}-${text}'` : "null");
const pay = (customerId: string, o: { ref?: string; kind?: string; status?: string; gross?: number; source?: string; charge?: string; mode?: string; at?: string } = {}) =>
  asServer(`insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, source_ref, charge_ref, currency,
    gross_minor, tax_minor, net_minor, occurred_at) values ('fake', '${canary}-${o.ref ?? randomUUID()}', '${customerId}', '${o.mode ?? "live"}',
    '${o.kind ?? "charge"}', '${o.status ?? "available"}', ${ref(o.source)}, ${ref(o.charge)}, 'USD', ${o.gross ?? 1100}, 100, 1000,
    ${o.at ?? "now() - interval '1 second'"}) on conflict (provider, transaction_ref) do nothing`);
type Found = { partner_ref: string; rate_bps: number; hold_days: number; movements: { kind: string; payment: number | null; gross_minor: number }[] };
const movements = (partner: string, mode = "live"): Found[] =>
  (JSON.parse(asServer(`select public.partner_movements('${mode}', now())`)) as Found[]).filter((r) => r.partner_ref === partner);
const row = (user: string) => runSql(`select partner_ref || ':' || rate_bps from public.partner_referrals where user_id = '${user}'`);
const name = () => `p${randomUUID()}`;

afterEach(() => {
  if (!HAS_DB) return;
  runSql(`delete from public.partner_referrals where customer_id in ${mine};
    delete from public.billing_transactions where customer_id in ${mine};
    update public.billing_customers set account_id = null where customer_ref like '${canary}%';
    delete from auth.users where email like '${canary}%';
    delete from public.billing_customers where customer_ref like '${canary}%';`);
});

describe.skipIf(!HAS_DB)("partner referrals", () => {
  it("keeps the first partner of an account with the terms of that moment", () => {
    const user = account();
    refer(user, "north-studio", { rate: 1000 });
    refer(user, "other-studio", { rate: 9000 });
    refer(user, "north-studio", { rate: 9000 });
    expect(row(user)).toBe("north-studio:1000");
  });

  it("takes no older account, no customer, no unknown account and no agreement that is over", () => {
    const [old, member, late] = [account("25 hours"), account(), account()];
    customer(member);
    refer(old); refer(member); refer(randomUUID()); refer(late, "north-studio", { until: "now()" });
    expect([row(old), row(member), row(late)]).toEqual(["", "", ""]);
  });

  it("refuses a name that could be an address or a person, and terms out of range", () => {
    const user = account();
    for (const bad of ["Jane Doe", "a@b.example", "5551234567", "a".repeat(65)]) expect(() => refer(user, bad), bad).toThrow(/check constraint/);
    for (const bad of [{ rate: 10_001 }, { rate: -1 }, { hold: 0 }, { hold: 366 }]) expect(() => refer(user, "north-studio", bad)).toThrow(/check constraint/);
  });

  it("gives each payment once, with its refund, and nothing that is no payment, failed, or of the other mode", () => {
    const [user, partner] = [account(), name()];
    refer(user, partner);
    expect(movements(partner)).toMatchObject([{ rate_bps: 1000, hold_days: 30, movements: [] }]);
    const id = customer(user);
    pay(id, { ref: "one", source: "ch_1", charge: "ch_1" }); pay(id, { ref: "one", source: "ch_1", charge: "ch_1" });
    pay(id, { kind: "refund", gross: -500, source: "re", charge: "ch_1" }); pay(id, { source: "ch_2" }); // As stored before charge_ref was.
    pay(id, { kind: "dispute", gross: -400, source: "du", charge: "ch_2" }); pay(id, { kind: "refund", gross: -300, source: "re_old" });
    pay(id, { kind: "fee" }); pay(id, { status: "failed" }); pay(id, { mode: "test" }); pay(id, { at: "now() + interval '1 hour'" });
    const [found, ...more] = movements(partner);
    expect(more).toEqual([]);
    const all = found!.movements;
    expect(all.map((m) => `${m.kind}:${m.gross_minor}`).sort()).toEqual(["charge:1100", "charge:1100", "dispute:-400", "refund:-300", "refund:-500"]);
    const payment = (gross: number) => all.find((m) => m.gross_minor === gross)!.payment;
    const charges = all.filter((m) => m.kind === "charge").map((m) => m.payment);
    expect([new Set(charges).size, charges.includes(payment(-500)), charges.includes(payment(-400)), payment(-500) === payment(-400), payment(-300)])
      .toEqual([2, true, true, false, null]);
    expect(movements(partner, "test")).toMatchObject([{ movements: [] }]);
    const text = JSON.stringify(found);
    for (const secret of [user, id, canary]) expect(text).not.toContain(secret);
  });

  it("keeps a deleted customer's referral without the account, and drops that of somebody who never paid", () => {
    const [paid, free, partner] = [account(), account(), name()];
    refer(paid, partner); refer(free, partner);
    const id = customer(paid);
    pay(id);
    for (const user of [paid, free]) expect(asServer(`select public.delete_account('${user}') ->> 'status'`)).toBe("deleted");
    expect(runSql(`select coalesce(user_id::text, 'none') || ':' || customer_id from public.partner_referrals where partner_ref = '${partner}'`)).toBe(`none:${id}`);
    pay(id, { kind: "refund", gross: -1100 });
    expect(movements(partner).map((r) => r.movements.length)).toEqual([2]);
  });

  it("refuses a moment that has not come and an unknown mode", () => {
    for (const bad of ["'live', now() + interval '1 minute'", "'all', now()", "null, now()", "'live', null"]) {
      expect(() => asServer(`select public.partner_movements(${bad})`), bad).toThrow(/partner_movements_invalid/);
    }
  });

  it("gives no user role the table or a function", () => {
    expect(runSql(`select r.role || p.priv from pg_class c cross join (values ('anon'), ('authenticated')) r(role)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.oid = 'public.partner_referrals'::regclass and (has_table_privilege(r.role, c.oid, p.priv) or not c.relforcerowsecurity)`)).toBe("");
    expect(runSql(`select p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ':'
      || has_function_privilege('authenticated', p.oid, 'execute') || ':' || has_function_privilege('service_role', p.oid, 'execute')
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('partner_movements', 'partner_note_referral') order by 1`).split("\n"))
      .toEqual(["partner_movements:false:false:true", "partner_note_referral:false:false:true"]);
  });

  it("comes down only when empty or told to, and goes up again", () => {
    const strip = (sql: string) => sql.replace(/^set local .*$/gm, "");
    const [up, down] = [strip(readMig(FILE)), strip(readDown(FILE))];
    refer(account());
    expect(() => runSql(`begin; ${down}; rollback;`)).toThrow(/partner_referrals holds rows that cannot be rebuilt/);
    const left = "select 'left:' || count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like '%partner\\_%'";
    const out = runSql(`begin; set local app.allow_down_data_loss = 'on'; ${down}; ${left}; ${up}; ${left}; rollback;`);
    expect(out.split("\n").filter((l) => l.startsWith("left:"))).toEqual(["left:0", "left:3"]);
  });
});
