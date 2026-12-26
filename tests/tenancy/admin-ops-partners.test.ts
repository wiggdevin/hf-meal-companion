/** Partner totals on the migrated schema (local database only): real rows in, only totals of ten or more accounts out. */
import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HAS_DB, LOCAL_READY, adminClient, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET } from "@/app/api/ops/v1/partners/route";
import { recordReferral } from "@/lib/server/business/referrals";

const KEY = "p".repeat(48), canary = `canary-${randomUUID()}`;
const [BIG, SMALL] = [`b${randomUUID()}`, `s${randomUUID()}`];
const YEAR = 365 * 24 * 60 * 60_000;
const terms = (partnerRef: string) => ({ partnerRef, agreementRef: "canary-paper", rateBps: 1000, holdDays: 1, validUntil: Date.now() + YEAR });

/** Accounts of one partner that came and paid three months ago; the first `refunded` of them got it back. */
function customers(partner: string, n: number, refunded = 0) {
  const tag = `${canary}-${randomUUID()}`, at = "now() - interval '3 months'";
  runSql(`insert into auth.users (id, email) select gen_random_uuid(), '${tag}-' || g || '@example.test' from generate_series(1, ${n}) g;
    create temp table p as select id, row_number() over (order by id) as g from auth.users where email like '${tag}%';
    insert into public.partner_referrals (user_id, partner_ref, agreement_ref, rate_bps, hold_days, valid_until, referred_at)
      select id, '${partner}', 'canary-paper', 1000, 1, now() + interval '1 year', ${at} from p;
    insert into public.billing_customers (account_id, provider, customer_ref, mode) select id, 'fake', '${canary}-' || id, 'live' from p;
    insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, charge_ref, currency, gross_minor, net_minor, occurred_at, available_at)
      select 'fake', '${canary}-' || gen_random_uuid(), c.id, 'live', k.kind, 'pending', 'ch-' || c.id, 'USD', k.gross, k.gross, ${at}, ${at}
      from public.billing_customers c join p on p.id = c.account_id
      join (values ('charge', 500), ('refund', -500)) k(kind, gross) on k.kind = 'charge' or p.g <= ${refunded};`);
}
function clear() {
  const mine = `(select id from public.billing_customers where customer_ref like '${canary}%')`;
  runSql(`delete from public.billing_transactions where customer_id in ${mine};
    update public.billing_customers set account_id = null where customer_ref like '${canary}%';
    delete from auth.users where email like '${canary}%';
    delete from public.partner_referrals where customer_id in ${mine};
    delete from public.billing_customers where customer_ref like '${canary}%';`);
}

describe.skipIf(!LOCAL_READY || !HAS_DB)("partner totals (canary)", () => {
  beforeAll(() => {
    routeAdmin.client = adminClient();
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "production"], ["OPS_KEY_PARTNERS", KEY],
      ["PARTNER_TERMS", JSON.stringify([terms(BIG), terms(SMALL)])]]) vi.stubEnv(k, v);
  });
  beforeEach(() => { resetRateLimits(); clear(); });
  afterAll(() => { clear(); vi.unstubAllEnvs(); });

  it("returns totals only, takes a refund back, and leaves a small partner out", async () => {
    customers(BIG, 13, 2); customers(SMALL, 9);
    const res = await GET(new Request("https://app.test/api/ops/v1/partners", { headers: { authorization: `Bearer ${KEY}` } }));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text).rows.filter((r: { agreementRef: string }) => r.agreementRef === "canary-paper"))
      .toEqual([{ partnerRef: BIG, agreementRef: "canary-paper", referrals: 13, customers: 11, pendingMinor: null, clearedMinor: 550 }]);
    const ids = runSql(`select id from auth.users where email like '${canary}%'`).split("\n");
    expect(ids).toHaveLength(22);
    for (const secret of [canary, SMALL, "@", ...ids]) expect(text).not.toContain(secret);
  });

  it("records one referral for the account it is given and no other", async () => {
    const [mine, other] = [randomUUID(), randomUUID()];
    for (const id of [mine, other]) runSql(`insert into auth.users (id, email, created_at) values ('${id}', '${canary}-${id}@example.test', now())`);
    await recordReferral({ partner: BIG, userId: mine }); await recordReferral({ partner: SMALL, userId: mine });
    await recordReferral({ partner: "nobody", userId: other });
    expect(runSql(`select user_id || ':' || partner_ref from public.partner_referrals where user_id in ('${mine}', '${other}')`)).toBe(`${mine}:${BIG}`);
  });
});
