/**
 * A membership from the first click to its end, through the real routes, job, provider code and local database.
 * Only the provider's network is pretend. Then the same app with membership off and no membership tables.
 */
import "../tenancy/local-only";
import { createHmac, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPlanPrices } from "@/lib/server/billing/plan-price";
import { CLOSING_MS } from "@/lib/server/billing/reconcile";
import { hasPaidFeature, readMembership } from "@/lib/server/billing/entitlements";
import { readDown, readMig } from "../migrations/_sql-read";
import { HAS_DB, LOCAL_READY, adminClient, authReq, cronReq, resetRateLimits, runSql, setLocalPublicEnv, type LocalAccount }
  from "../tenancy/_admin-canary-helpers";
import { createAccountPool } from "../tenancy/_admin-helpers";
import { BUYER, DAY, fakeStripe, type FakeEvent } from "./fixtures/stripe";

const app = vi.hoisted(() => ({ admin: null as unknown, provider: null as unknown, asked: [] as string[],
  request: new Headers(), later: [] as (() => Promise<void>)[] }));
vi.mock("next/headers", () => ({ headers: async () => { app.asked.push("headers"); return app.request; } }));
vi.mock("@/lib/server/after-response", () => ({ afterResponse: (task: () => Promise<void>) => { app.later.push(task); } }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { app.asked.push("database"); return app.admin; } }));
vi.mock("@/lib/server/billing/stripe", async (original) => ({
  ...(await original<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { app.asked.push("provider"); return app.provider; },
}));
import { POST as deleteAccount } from "@/app/api/account/delete/route";
import { POST as checkout } from "@/app/api/billing/checkout/route";
import { GET as ownMembership } from "@/app/api/billing/membership/route";
import { POST as portal } from "@/app/api/billing/portal/route";
import { POST as webhook } from "@/app/api/billing/webhook/route";
import { GET as exportData } from "@/app/api/export/route";
import { POST as feedback } from "@/app/api/feedback/route";
import { POST as job } from "@/app/api/jobs/billing-events/route";
import { POST as reconcile } from "@/app/api/jobs/billing-reconcile/route";
import { GET as commerce } from "@/app/api/ops/v1/commerce/route";
import { POST as deliveryReport } from "@/app/api/ops/v1/events/delivery/route";
import { GET as report } from "@/app/api/reports/advanced/route";
import { GET as today } from "@/app/api/today/route";
import PricingPage from "@/app/pricing/page";

const FEATURE = "advanced_reports";
const PRICE = "price_journey";
const OPS_KEY = "c".repeat(40);
const EMAIL_SECRET = Buffer.alloc(32, 7).toString("base64");
const EMAIL = { RESEND_API_KEY: "re_journey", MEMBERSHIP_EMAIL_FROM: "App <app@example.test>", RESEND_WEBHOOK_SECRET: `whsec_${EMAIL_SECRET}` };
const FROM = { "x-real-ip": "10.0.0.7" };
const logged: unknown[][] = [];

beforeEach(() => {
  resetRateLimits();
  app.asked.length = 0;
  app.later.length = 0;
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  }
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** The paid page as the account itself opens it, now: the status, and the error code when it is refused. */
async function openReport(account: LocalAccount): Promise<string> {
  const res = await report(authReq(account, "/api/reports/advanced", { headers: FROM }));
  const body = await res.json() as { version?: number; error?: string };
  return `${res.status} ${body.error ?? `version ${body.version}`}`;
}
const [OPEN, CLOSED] = ["200 version 1", "403 membership_required"];

type Mail = { to: string[]; subject: string; text: string; tags: { name: string; value: string }[] };
/** A pretend email provider: it keeps what it is given, and everything else goes to the real network. */
function mailbox(real: typeof fetch) {
  const mails: Mail[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (String(input) !== "https://api.resend.com/emails") return real(input, init);
    mails.push(JSON.parse(String(init?.body)) as Mail);
    return Response.json({ id: `mail-${randomUUID()}` });
  });
  /** The provider's signed report about one of them. */
  const say = (type: string, mail: Mail) => {
    const body = JSON.stringify({ type, data: { to: mail.to, tags: mail.tags } });
    const [id, at] = [`msg_${randomUUID()}`, String(Math.floor(Date.now() / 1000))];
    const signature = createHmac("sha256", Buffer.from(EMAIL_SECRET, "base64")).update(`${id}.${at}.${body}`).digest("base64");
    return deliveryReport(new Request("https://app.test/api/ops/v1/events/delivery",
      { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": at, "svix-signature": `v1,${signature}` } }));
  };
  return { mails, say };
}

describe.skipIf(!LOCAL_READY || !HAS_DB)("a membership", () => {
  const pool = createAccountPool("journey");
  const used: ReturnType<typeof fakeStripe>[] = [];
  let admin: SupabaseClient;
  beforeAll(() => { setLocalPublicEnv(); admin = adminClient(); });
  beforeEach(() => {
    for (const [name, value] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development",
      STRIPE_PRICE_INDIVIDUAL: PRICE, CRON_SECRET: "journey-job", OPS_KEY_COMMERCE: OPS_KEY })) vi.stubEnv(name, value);
  });
  afterAll(() => pool.cleanup());
  // After each one, so that no money of an earlier person is in a month's totals. The server's own role may not delete it.
  afterEach(() => {
    const events = used.flatMap((stripe) => stripe.events.map((e) => `'${e.id}'`));
    const customers = used.flatMap((stripe) => stripe.events.map((e) => `'${String(e.data.object.customer)}'`));
    if (events.length === 0) return;
    const mine = `(select id from public.billing_customers where customer_ref in (${customers.join(",")}))`;
    runSql(`delete from public.billing_events where event_ref in (${events.join(",")});
      delete from public.billing_transactions where customer_id in ${mine};
      delete from public.billing_subscriptions where customer_id in ${mine};
      delete from public.billing_customers where id in ${mine};
      delete from public.billing_reconciliation where provider = 'stripe' and mode = 'test'`);
    used.length = 0;
  });

  /** A new account in front of a new provider. */
  async function person() {
    const stripe = fakeStripe(PRICE);
    used.push(stripe);
    Object.assign(app, { admin, provider: stripe.provider });
    const account = await pool.create("buyer");
    let sent = 0;
    const at = () => new Date(stripe.now * 1000);
    const me = {
      stripe, account,
      async buy(): Promise<{ status: number; url: string; error?: string }> {
        const res = await checkout(authReq(account, "/api/billing/checkout",
          { body: { tier: "individual", requestKey: randomUUID() }, headers: FROM }));
        return { status: res.status, ...await res.json() as { url: string } };
      },
      /** The address of the provider's billing page, as the settings card opens it. */
      async billingPage(): Promise<{ status: number; url: string; error?: string }> {
        const res = await portal(authReq(account, "/api/billing/portal", { method: "POST", headers: FROM }));
        return { status: res.status, ...await res.json() as { url: string } };
      },
      async leave(): Promise<[number, unknown]> {
        vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1");
        const res = await deleteAccount(authReq(account, "/api/account/delete", { body: { confirm: "DELETE" }, headers: FROM }));
        return [res.status, await res.json()];
      },
      /** The provider delivers these events, and the job works through them. */
      async deliver(events: readonly FakeEvent[]): Promise<void> {
        for (const event of events) {
          expect((await webhook(new Request("https://app.test/api/billing/webhook", stripe.signed(event)))).status).toBe(200);
        }
        await me.runJob();
      },
      async runJob(): Promise<void> {
        expect((await job(cronReq("/api/jobs/billing-events", "journey-job"))).status).toBe(200);
      },
      /** Delivers what happened since the last time. */
      async news(): Promise<void> {
        const events = stripe.events.slice(sent);
        sent = stripe.events.length;
        await me.deliver(events);
        expect(me.waiting()).toBe(0);
      },
      waiting: () => Number(runSql(`select count(*) from public.billing_events where processed_at is null
        and event_ref in (${stripe.events.map((e) => `'${e.id}'`).join(",")})`)),
      membership: () => readMembership(admin, account.id, at()),
      mayUse: () => hasPaidFeature(admin, account.id, FEATURE, at()),
      async purchase(): Promise<string> {
        const sub = stripe.pay((await me.buy()).url);
        await me.news();
        expect(await me.mayUse()).toBe(true);
        return sub;
      },
      /** Every billing row about this person. */
      rows: () => runSql(`with c as (select * from public.billing_customers where account_id = '${account.id}')
        select json_build_array((select json_agg(c) from c),
          (select json_agg(o order by o.id) from public.billing_checkouts o where o.user_id = '${account.id}'),
          (select json_agg(e order by e.feature, e.source_ref) from public.billing_entitlements e where e.user_id = '${account.id}'),
          (select json_agg(s order by s.id) from public.billing_subscriptions s where s.customer_id in (select id from c)),
          (select json_agg(t order by t.transaction_ref) from public.billing_transactions t where t.customer_id in (select id from c)))`),
    };
    return me;
  }

  it("is bought, gives access only once the payment is confirmed, and is not sold twice", async () => {
    const me = await person();
    const other = await pool.create("other");
    expect(await me.membership()).toMatchObject({ tier: "free", status: "free", features: [] });
    expect(await openReport(me.account)).toBe(CLOSED);

    const { status, url } = await me.buy();
    expect([status, url]).toEqual([200, expect.stringMatching(/^https:\/\/pay\.test\//)]);
    // Back from the payment page without having paid.
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["pending", false]);

    const sub = me.stripe.pay(url);
    // Paid, and the event is still on its way: no access yet, and no second purchase either.
    expect([(await me.membership()).status, await me.mayUse(), (await me.buy()).status]).toEqual(["pending", false, 409]);
    expect(await openReport(me.account)).toBe(CLOSED);

    await me.news();
    expect(await me.membership()).toEqual({ tier: "individual", status: "active", features: [FEATURE], cancelAtPeriodEnd: false,
      effectiveUntil: new Date(me.stripe.periodEnd(sub) * 1000).toISOString(), revision: expect.any(Number) });
    expect(await me.mayUse()).toBe(true);
    const own = await ownMembership(authReq(me.account, "/api/billing/membership", { headers: FROM }));
    expect([own.status, await own.json()]).toEqual([200, await me.membership()]);
    expect([await openReport(me.account), await openReport(other)]).toEqual([OPEN, CLOSED]);
    expect(await me.buy()).toMatchObject({ status: 409, error: "already_member" });
    expect(await hasPaidFeature(admin, other.id, FEATURE, new Date(me.stripe.now * 1000))).toBe(false);
  });

  it("costs what the public pricing page says; that page reads no table, and counts the visit after its answer", async () => {
    const me = await person();
    forgetPlanPrices();
    app.asked.length = 0;
    app.request = new Headers(FROM);
    const campaign = `campaign_${randomUUID().replaceAll("-", "")}`;
    const visits = () => runSql(`select coalesce(sum(visits), 0) from public.campaign_visits where campaign_ref = '${campaign}'`);
    const page = await PricingPage({ searchParams: Promise.resolve({ campaign }) });
    expect([page.props, app.asked]).toEqual([{ available: true, price: "$10.00 per month", chosen: false,
      back: `?plan=individual&campaign=${campaign}` }, ["headers", "provider"]]);
    expect([app.later.length, visits()]).toEqual([1, "0"]);
    try {
      await app.later[0]();
      expect([visits(), app.asked]).toEqual(["1", ["headers", "provider", "database"]]);
    } finally { runSql(`delete from public.campaign_visits where campaign_ref = '${campaign}'`); }
    await me.purchase();
    expect(runSql(`select t.kind || ':' || t.gross_minor || ':' || t.currency from public.billing_transactions t
      join public.billing_customers c on c.id = t.customer_id where c.account_id = '${me.account.id}'`)).toBe("charge:1000:USD");
  });

  it("ends with the account: nothing charges any more, and late events bring nothing back", async () => {
    for (const [name, value] of Object.entries(EMAIL)) vi.stubEnv(name, value);
    const me = await person();
    const { mails } = mailbox(globalThis.fetch);
    const sub = await me.purchase();
    expect(me.stripe.running()).toEqual([sub]);
    expect(await me.leave()).toEqual([200, { status: "deleted" }]);
    expect(me.stripe.running()).toEqual([]);

    // The books stay, without the person, and the access is gone.
    const books = () => runSql(`select json_build_array(c.account_id, s.state, (select count(*) from public.billing_transactions t where t.customer_id = c.id),
        (select count(*) from public.billing_entitlements e where e.source_ref = s.id),
        (select count(*) from public.billing_checkouts o where o.user_id = '${me.account.id}'))
      from public.billing_subscriptions s join public.billing_customers c on c.id = s.customer_id where s.subscription_ref = '${sub}'`);
    expect(JSON.parse(books())).toEqual([null, "expired", 1, 0, 0]);
    const before = books();
    await me.deliver(me.stripe.events);
    expect([me.waiting(), books(), me.stripe.running(), mails]).toEqual([0, before, [], []]);
  });

  it.each([["on", "1"], ["switched off since", ""]])(
    "ends a purchase whose events never came when the account goes, with membership %s", async (_name, membership) => {
      const me = await person();
      me.stripe.pay((await me.buy()).url);
      expect([await me.mayUse(), me.stripe.running().length]).toEqual([false, 1]);
      vi.stubEnv("MEMBERSHIP_ENABLED", membership);
      // While the provider cannot be asked, nothing is deleted.
      me.stripe.down = true;
      expect(await me.leave()).toEqual([502, expect.objectContaining({ error: "provider_unavailable" })]);
      expect([me.stripe.running().length, runSql(`select count(*) from auth.users where id = '${me.account.id}'`)]).toEqual([1, "1"]);
      me.stripe.down = false;
      expect(await me.leave()).toEqual([200, { status: "deleted" }]);
      expect([me.stripe.running(), runSql(`select count(*) from auth.users where id = '${me.account.id}'`)]).toEqual([[], "0"]);
    });

  it("does not change when every event comes again, in the other order", async () => {
    const me = await person();
    await me.purchase();
    const before = me.rows();
    expect(before).toContain("individual");
    me.stripe.pass(60);
    await me.deliver([...me.stripe.events].reverse());
    expect(me.rows()).toBe(before);
    // The same news under new event ids is worked through, and still adds no payment and no access.
    const again = me.stripe.events.map((e) => ({ ...e, id: `evt_${randomUUID().replaceAll("-", "")}` }));
    me.stripe.events.push(...again);
    const access = await me.membership();
    await me.news();
    expect(await me.membership()).toMatchObject({ ...access, revision: expect.any(Number) });
    expect(runSql(`select count(*) from public.billing_transactions t join public.billing_customers c on c.id = t.customer_id
      where c.account_id = '${me.account.id}'`)).toBe("1");
  });

  it("refuses an event that the provider did not sign, and stores nothing", async () => {
    const me = await person();
    me.stripe.pay((await me.buy()).url);
    for (const event of me.stripe.events) {
      const res = await webhook(new Request("https://app.test/api/billing/webhook", me.stripe.signed(event, "whsec_someone_else")));
      expect(res.status).toBe(400);
    }
    await me.runJob();
    expect([me.waiting(), await me.mayUse()]).toEqual([0, false]);
  });

  it("keeps the events while the provider cannot be reached, and gives access afterwards", async () => {
    const me = await person();
    me.stripe.pay((await me.buy()).url);
    me.stripe.down = true;
    await me.deliver(me.stripe.events);
    expect([me.waiting(), await me.mayUse()]).toEqual([me.stripe.events.length, false]);
    me.stripe.down = false;
    runSql(`update public.billing_events set retry_at = now() where processed_at is null
      and event_ref in (${me.stripe.events.map((e) => `'${e.id}'`).join(",")})`);
    await me.runJob();
    expect([me.waiting(), await me.mayUse()]).toEqual([0, true]);
  });

  it("survives a failed payment for seven days, and goes on when the payment works", async () => {
    const me = await person();
    const sub = await me.purchase();
    me.stripe.now = me.stripe.periodEnd(sub);
    me.stripe.renew(sub, false);
    await me.news();
    const grace = await me.membership();
    expect(grace).toMatchObject({ status: "grace", features: [FEATURE],
      effectiveUntil: new Date((me.stripe.now + 7 * DAY) * 1000).toISOString() });

    // Another failed try does not give more days, and the end comes without an event.
    me.stripe.pass(3 * DAY);
    me.stripe.retry(sub, false);
    await me.news();
    expect((await me.membership()).effectiveUntil).toBe(grace.effectiveUntil);
    expect(await me.mayUse()).toBe(true);
    me.stripe.pass(4 * DAY);
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["suspended", false]);

    me.stripe.retry(sub, true);
    await me.news();
    expect(await me.membership()).toMatchObject({ status: "active", features: [FEATURE] });
  });

  it("is cancelled on the billing page: access lasts as long as it is paid, ends without an event, and can be bought again", async () => {
    const me = await person();
    expect(await me.billingPage()).toMatchObject({ status: 409, error: "no_membership" });
    const sub = await me.purchase();
    me.stripe.pass(DAY);
    const page = await me.billingPage();
    expect(page.status).toBe(200);
    me.stripe.cancelOn(page.url);
    await me.news();
    expect(await me.membership()).toMatchObject({ status: "active", cancelAtPeriodEnd: true, features: [FEATURE] });
    expect(await openReport(me.account)).toBe(OPEN);
    me.stripe.now = me.stripe.periodEnd(sub) - 1;
    expect(await me.mayUse()).toBe(true);
    me.stripe.pass(1);
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["expired", false]);

    me.stripe.finish(sub);
    await me.news();
    expect(await openReport(me.account)).toBe(CLOSED);
    expect(await me.membership()).toMatchObject({ status: "expired", cancelAtPeriodEnd: false, features: [] });
    // The receipts stay within reach.
    expect(await me.billingPage()).toEqual({ status: 200, url: page.url });

    const again = await me.purchase();
    expect(again).not.toBe(sub);
    expect(await me.membership()).toMatchObject({ status: "active", features: [FEATURE] });
    expect(runSql(`select count(*) from public.billing_customers where account_id = '${me.account.id}'`)).toBe("1");
  });

  it("ends with a full refund, and the stored money is the provider's money", async () => {
    const me = await person();
    const sub = await me.purchase();
    me.stripe.pass(DAY);
    me.stripe.refund(sub);
    await me.news();
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["suspended", false]);
    expect(await openReport(me.account)).toBe(CLOSED);
    const stored = JSON.parse(runSql(`select json_agg(json_build_array(t.transaction_ref, t.gross_minor, -t.fee_minor, t.net_minor) order by 1)
      from public.billing_transactions t join public.billing_customers c on c.id = t.customer_id
      where c.account_id = '${me.account.id}'`)) as unknown[][];
    const theirs = [...me.stripe.movements.values()].map((m) => [m.id, m.amount, m.fee, m.net]);
    expect(theirs).toHaveLength(2);
    expect(stored.toSorted()).toEqual(theirs.toSorted());
  });

  it("is found by the reconciliation when every event got lost, and the month adds up", async () => {
    const me = await person();
    // In the month before this one, because only a month that has ended can match.
    const today = new Date();
    const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1);
    me.stripe.now = start / 1000 + 10 * DAY;
    // In its first hours a month still waits for late money.
    const over = Date.now() >= Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1) + CLOSING_MS;
    const done = [200, ["pending", over ? "matched" : "pending"]];
    const sub = me.stripe.pay((await me.buy()).url);
    me.stripe.pass(DAY);
    const run = async () => {
      const res = await reconcile(cronReq("/api/jobs/billing-reconcile", "journey-job"));
      return [res.status, (await res.json() as { periods: { state: string }[] }).periods.map((p) => p.state)];
    };
    const totals = async () => {
      const res = await commerce(new Request(`https://app.test/api/ops/v1/commerce?month=${new Date(start).toISOString().slice(0, 7)}`,
        { headers: { authorization: `Bearer ${OPS_KEY}`, ...FROM } }));
      return { status: res.status, ...await res.json() as object };
    };
    expect([await me.mayUse(), (await totals()).status]).toEqual([false, 503]);

    expect(await run()).toEqual(done);
    expect(await me.mayUse()).toBe(true);
    const paid = { status: 200, mode: "test", reconciled: over, activeSubscriptions: 1, newSubscriptions: 1, cancellations: 0,
      grossMinor: 1000, feeMinor: 50, refundMinor: 0, disputeMinor: 0, settledMinor: 0 };
    expect(await totals()).toMatchObject(paid);

    // The events arrive after all, and a second run follows: nothing is counted twice.
    await me.news();
    expect(await run()).toEqual(done);
    expect(await totals()).toMatchObject(paid);

    me.stripe.refund(sub);
    me.stripe.finish(sub);
    expect(await run()).toEqual(done);
    expect(await totals()).toMatchObject({ ...paid, refundMinor: 1000, activeSubscriptions: 0, cancellations: 1 });
    expect(JSON.stringify(await totals())).not.toMatch(/(sub|cus|txn|ch)_|@/);
  });

  it("tells the buyer once about each change, and stops after a complaint", async () => {
    for (const [name, value] of Object.entries(EMAIL)) vi.stubEnv(name, value);
    const me = await person();
    const { email } = (await me.account.client.auth.getUser()).data.user!;
    const { mails, say } = mailbox(globalThis.fetch);
    const mine = () => mails.filter((m) => m.to.includes(email!));
    // Bought a month ago, so that the renewal is now: emails go by the database's own clock.
    me.stripe.pass(-30 * DAY);
    const sub = await me.purchase();
    expect(mine()).toEqual([]);

    me.stripe.now = me.stripe.periodEnd(sub);
    me.stripe.renew(sub, false);
    await me.news();
    me.stripe.retry(sub, false);
    await me.news();
    await me.deliver(me.stripe.events);
    expect(mine().map((m) => m.subject)).toEqual([expect.stringMatching(/payment did not go through/)]);
    expect((await say("email.delivered", mine()[0])).status).toBe(200);

    me.stripe.retry(sub, true);
    me.stripe.cancelOn((await me.billingPage()).url);
    await me.news();
    expect(mine()).toHaveLength(2);
    expect(mine()[1].subject).toMatch(/will not renew/);
    expect((await say("email.complained", mine()[1])).status).toBe(200);

    me.stripe.finish(sub);
    await me.news();
    expect((await me.membership()).status).toBe("expired");
    expect(mine()).toHaveLength(2);
    expect(runSql(`select string_agg(template || ':' || state, ',' order by created_at) from public.email_deliveries
      where user_id = '${me.account.id}'`)).toBe("payment_failed:delivered,cancel_scheduled:complained,membership_ended:suppressed");
    const kept = runSql(`select json_build_array((select json_agg(d) from public.email_deliveries d where d.user_id = '${me.account.id}'),
      (select json_agg(s) from public.email_suppressions s))`);
    for (const place of [kept, JSON.stringify(logged)]) expect(place).not.toContain(email);
    runSql(`delete from public.email_suppressions where address_hash = encode(sha256('${email}'::bytea), 'hex')`);
  });

  it("keeps the buyer's name and address out of the tables and the logs, and tells the provider nothing about the account", async () => {
    const me = await person();
    const { email } = (await me.account.client.auth.getUser()).data.user!;
    const sub = await me.purchase();
    me.stripe.down = true;
    me.stripe.retry(sub, false);
    await me.deliver(me.stripe.events);
    expect((await me.buy()).status).toBe(409);
    const events = runSql(`select json_agg(e) from public.billing_events e
      where event_ref in (${me.stripe.events.map((e) => `'${e.id}'`).join(",")})`);
    expect(JSON.stringify(me.stripe.events)).toContain(BUYER.email);
    expect(logged.length).toBeGreaterThan(0);
    for (const kept of [me.rows(), events, JSON.stringify(logged)]) {
      for (const secret of [BUYER.name, BUYER.email, email!]) expect(kept).not.toContain(secret);
    }
    for (const secret of [email!, me.account.id]) expect(decodeURIComponent(me.stripe.requests.join("\n"))).not.toContain(secret);
  });
});

/** Everything the membership migrations add, by name. New ones are found by their number. */
const MIGRATIONS = readdirSync("supabase/migrations").filter((f) => /^\d{14}_.*\.sql$/.test(f) && f >= "20270201").sort();
const ADDED = new Set(MIGRATIONS.flatMap((file) =>
  [...readMig(file).matchAll(/^create (?:table|function) public\.(\w+)/gm)].map((m) => m[1])));

/** The database as it was before those migrations: the API answers as it does for a name it does not know. */
function withoutNewTables(real: typeof fetch) {
  const touched: string[] = [];
  const request = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const name = /^\/rest\/v1\/(?:rpc\/)?(\w+)/.exec(url.pathname)?.[1];
    if (name === undefined || !ADDED.has(name)) return real(input, init);
    touched.push(name);
    return Response.json({ code: url.pathname.includes("/rpc/") ? "PGRST202" : "PGRST205", message: `no ${name}` }, { status: 404 });
  };
  return { touched, request };
}

const find = (folder: string, file: string): string[] => {
  try {
    return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => path.basename(f) === file).map((f) => path.join(folder, f));
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return [];
    throw e;
  }
};
/** Found by folder, so that a later route or page is covered on the day it lands. */
const ROUTES = [
  ...["app/api/billing", "app/api/ops/v1"].flatMap((folder) => find(folder, "route.ts")),
  "app/api/reports/advanced/route.ts",
  ...find("app/api/jobs", "route.ts").filter((f) => f.startsWith("app/api/jobs/billing-")),
];
const PAGES = ["app/billing", "app/pricing", "app/refunds", "app/reports"].flatMap((folder) => find(folder, "page.tsx"));
const load = (file: string) => import(path.resolve(file)) as Promise<Record<string, unknown>>;

describe("with membership off", () => {
  const OFF: [string, Record<string, string>][] = [
    ["not set", { MEMBERSHIP_ENABLED: "", VERCEL_ENV: "production" }],
    ["set to something else", { MEMBERSHIP_ENABLED: "true", VERCEL_ENV: "production" }],
    ["on, but in a preview", { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "preview" }],
  ];
  /** Everything else is ready, so that only the switch can be what closes the door. */
  const READY = { ...EMAIL, STRIPE_PRICE_INDIVIDUAL: PRICE, CRON_SECRET: "journey-job", OPS_KEY_RELEASE: "r".repeat(40), OPS_KEY_COMMERCE: "c".repeat(40),
    OPS_KEY_FUNNEL: "f".repeat(40), OPS_KEY_CASES: "a".repeat(40), OPS_KEY_CASE_REPLY: "e".repeat(40) };
  const KEYS = [READY.CRON_SECRET, READY.OPS_KEY_RELEASE, READY.OPS_KEY_COMMERCE, READY.OPS_KEY_FUNNEL, READY.OPS_KEY_CASES, READY.OPS_KEY_CASE_REPLY];
  const network = vi.fn(async () => { throw new Error("asked the network"); });

  beforeEach(() => {
    network.mockClear();
    app.admin = new Proxy({}, { get: (_t, name) => { throw new Error(`asked the database: ${String(name)}`); } });
  });
  const set = (settings: Record<string, string>) => {
    for (const [name, value] of Object.entries({ ...READY, ...settings })) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", network);
  };

  it("knows the routes and tables it has to check", () => {
    expect(ROUTES).toEqual(expect.arrayContaining(["app/api/billing/checkout/route.ts", "app/api/billing/webhook/route.ts",
      "app/api/billing/portal/route.ts", "app/api/jobs/billing-events/route.ts", "app/api/jobs/billing-reconcile/route.ts",
      "app/api/ops/v1/releases/current/route.ts", "app/api/ops/v1/commerce/route.ts", "app/api/ops/v1/funnel/route.ts",
      "app/api/ops/v1/events/delivery/route.ts"]));
    expect(PAGES).toEqual(expect.arrayContaining(["app/billing/return/page.tsx", "app/pricing/page.tsx", "app/refunds/page.tsx",
      "app/reports/advanced/page.tsx"]));
    expect([...ADDED]).toEqual(expect.arrayContaining(["billing_customers", "billing_events", "billing_claim_events",
      "email_deliveries", "membership_claim_notice", "support_cases", "support_receive", "campaign_visits"]));
  });

  it.each(OFF)("every route answers 404, only the schedule hears that it is off, and none asks anything: %s", async (_name, settings) => {
    set(settings);
    for (const file of ROUTES) {
      const route = await load(file);
      const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) => typeof route[m] === "function");
      expect(methods, file).not.toEqual([]);
      for (const method of methods) {
        for (const key of KEYS) {
          const req = new Request(`https://app.test/${file}`, { method, ...(method === "GET" ? {} : { body: "{}" }),
            headers: { authorization: `Bearer ${key}`, "stripe-signature": "t=1,v1=x", "content-type": "application/json", ...FROM } });
          const res = await (route[method] as (r: Request, c: object) => Promise<Response>)(req, { params: Promise.resolve({}) });
          // The schedule runs also with the switch off, and that is no failed run.
          const scheduled = file.startsWith("app/api/jobs/") && key === READY.CRON_SECRET;
          expect(res.status, `${method} ${file}`).toBe(scheduled ? 200 : 404);
          if (scheduled) expect(await res.json(), file).toEqual({ on: false });
        }
      }
    }
    expect([app.asked, network.mock.calls]).toEqual([[], []]);
  });

  it.each(OFF)("every page is not found and asks nothing: %s", async (_name, settings) => {
    set(settings);
    for (const file of PAGES) {
      const page = (await load(file)).default as (props: object) => unknown;
      const shown = (async () => page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }))();
      await expect(shown, file).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    }
    expect([app.asked, app.later, network.mock.calls]).toEqual([[], [], []]);
  });
});

describe.skipIf(!LOCAL_READY || !HAS_DB)("with membership off and a database without its tables", () => {
  const pool = createAccountPool("journey-off");
  let old: ReturnType<typeof withoutNewTables>;
  let me: LocalAccount;
  beforeAll(async () => { setLocalPublicEnv(); me = await pool.create("person"); });
  beforeEach(() => {
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1");
    old = withoutNewTables(globalThis.fetch);
    vi.stubGlobal("fetch", old.request);
    app.admin = adminClient();
  });
  afterAll(() => pool.cleanup());

  it("the stand-in database really has no such table", async () => {
    const { error } = await (app.admin as SupabaseClient).from("billing_customers").select("id");
    expect([error?.code, old.touched]).toEqual(["PGRST205", ["billing_customers"]]);
  });

  it("the day, feedback, export and account deletion work as before, without the new tables", async () => {
    const get = (route: (r: Request) => Promise<Response>, url: string) => route(authReq(me, url, { headers: FROM }));
    expect((await get(today, "/api/today")).status).toBe(200);
    expect((await feedback(authReq(me, "/api/feedback", { body: { message: "journey", screen: "/" }, headers: FROM }))).status).toBe(201);
    for (const kind of ["meals", "weight"]) expect((await get(exportData, `/api/export?kind=${kind}&format=csv`)).status).toBe(200);
    expect(await readMembership(app.admin as SupabaseClient, me.id)).toMatchObject({ tier: "free", status: "free", features: [] });
    expect(await hasPaidFeature(app.admin as SupabaseClient, me.id, FEATURE)).toBe(false);
    expect(old.touched).toEqual([]);

    // Deletion may look for a subscription that still runs, because membership can be switched off after a
    // purchase. Without the tables it has to work all the same.
    const res = await deleteAccount(authReq(me, "/api/account/delete", { body: { confirm: "DELETE" }, headers: FROM }));
    expect([res.status, await res.json()]).toEqual([200, { status: "deleted" }]);
    expect(runSql(`select count(*) from auth.users where id = '${me.id}'`)).toBe("0");
    expect([...new Set(old.touched)].sort()).toEqual(["billing_checkouts", "billing_customers", "billing_subscriptions"]);
  });

  it("the database's own account deletion works once the tables are really gone", () => {
    const id = randomUUID();
    const down = MIGRATIONS.toReversed().map((file) => readDown(file).replace(/^set local .*$/gm, "")).join("\n");
    const out = runSql(`begin; set local lock_timeout = '10s'; set local app.allow_down_data_loss = 'on'; ${down};
      select 'left:' || count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
        and relname in (${[...ADDED].map((name) => `'${name}'`).join(",")});
      insert into auth.users (id, email) values ('${id}', 'journey-${id}@example.test');
      insert into public.feedback (user_id, message) values ('${id}', 'journey');
      select 'answer:' || (public.delete_account('${id}')->>'status');
      select 'rows:' || count(*) from public.feedback where user_id = '${id}';
      rollback;`);
    expect(out.split("\n").filter((l) => /^(left|answer|rows):/.test(l))).toEqual(["left:0", "answer:deleted", "rows:0"]);
  });
});
