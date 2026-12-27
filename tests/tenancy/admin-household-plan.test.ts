/** A household plan from the purchase to its end, through the real routes, job and local database (canary). */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasSeatFeature, type HouseholdView } from "@/lib/server/household/entitlements";
import { readMembership } from "@/lib/server/billing/entitlements";
import { BUYER, DAY, fakeStripe } from "../membership/fixtures/stripe";
import { HAS_DB, LOCAL_READY, accountSnapshot, adminClient, authReq, cronReq, mustInsert, resetRateLimits, runSql, setLocalPublicEnv, type LocalAccount }
  from "./_admin-canary-helpers";
import { createAccountPool } from "./_admin-helpers";

const app = vi.hoisted(() => ({ admin: null as unknown, provider: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => app.admin }));
vi.mock("@/lib/server/billing/stripe", async (original) => ({
  ...(await original<typeof import("@/lib/server/billing/stripe")>()), stripeProvider: () => app.provider,
}));
import { POST as deleteAccount } from "@/app/api/account/delete/route";
import { GET as VIEW, POST as CHANGE } from "@/app/api/billing/household/route";
import { POST as portal } from "@/app/api/billing/portal/route";
import { POST as webhook } from "@/app/api/billing/webhook/route";
import { POST as job } from "@/app/api/jobs/billing-events/route";
import { GET as report } from "@/app/api/reports/advanced/route";

const PRICE = "price_household";
const FROM = { "x-real-ip": "10.0.0.8" };
type Answer = { status: number; url?: string; code?: string; error?: string; household?: HouseholdView };
type Payer = Extract<HouseholdView, { role: "payer" }>;

describe.skipIf(!LOCAL_READY || !HAS_DB)("a household plan (canary)", () => {
  const pool = createAccountPool("household-plan");
  const used: ReturnType<typeof fakeStripe>[] = [];
  let admin: SupabaseClient;
  beforeAll(() => { setLocalPublicEnv(); admin = adminClient(); });
  beforeEach(() => {
    resetRateLimits();
    for (const [name, value] of Object.entries({ MEMBERSHIP_ENABLED: "1", HOUSEHOLD_PLAN_ENABLED: "1", VERCEL_ENV: "development",
      STRIPE_PRICE_HOUSEHOLD: PRICE, STRIPE_PRICE_INDIVIDUAL: "price_one", CRON_SECRET: "household-job", ACCOUNT_DELETION_ENABLED: "1" })) vi.stubEnv(name, value);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterAll(async () => {
    vi.unstubAllEnvs(); vi.restoreAllMocks();
    await pool.cleanup();
    // The bookkeeping outlives the accounts, and the server's own role may not delete it.
    const all = used.flatMap((s) => s.events);
    if (all.length === 0) return;
    const mine = `(select id from public.billing_customers where customer_ref in (${all.map((e) => `'${String(e.data.object.customer)}'`).join(",")}))`;
    runSql(`delete from public.billing_events where event_ref in (${all.map((e) => `'${e.id}'`).join(",")});
      delete from public.billing_transactions where customer_id in ${mine};
      delete from public.billing_subscriptions where customer_id in ${mine};
      delete from public.billing_customers where id in ${mine}`);
  });

  const change = async (who: LocalAccount, body: object): Promise<Answer> => {
    const res = await CHANGE(authReq(who, "/api/billing/household", { body, headers: FROM }));
    return { status: res.status, ...await res.json() as object };
  };
  const view = async (who: LocalAccount) =>
    await (await VIEW(authReq(who, "/api/billing/household", { headers: FROM }))).json() as HouseholdView;
  /** The paid page, as the account itself opens it now. */
  const opens = async (who: LocalAccount) => (await report(authReq(who, "/api/reports/advanced", { headers: FROM }))).status === 200;
  const buy = (who: LocalAccount) => change(who, { action: "buy", requestKey: randomUUID() });
  const emailOf = async (who: LocalAccount) => (await admin.auth.admin.getUserById(who.id)).data.user!.email!;
  const invite = async (payer: LocalAccount, who: LocalAccount) => (await change(payer, { action: "invite", email: await emailOf(who) })).code!;

  /** The provider of one payer, who has bought the plan. */
  async function plan(payer: LocalAccount) {
    const stripe = fakeStripe(PRICE);
    used.push(stripe);
    Object.assign(app, { admin, provider: stripe.provider });
    let sent = 0;
    const news = async () => {
      app.provider = stripe.provider;
      for (const event of stripe.events.slice(sent)) {
        expect((await webhook(new Request("https://app.test/api/billing/webhook", stripe.signed(event)))).status).toBe(200);
      }
      sent = stripe.events.length;
      expect((await job(cronReq("/api/jobs/billing-events", "household-job"))).status).toBe(200);
    };
    const { status, url } = await buy(payer);
    expect(status).toBe(200);
    const sub = stripe.pay(url!);
    await news();
    return { stripe, sub, news };
  }
  async function home(...names: string[]) {
    const [payer, ...seats] = await Promise.all(["payer", ...names].map((n) => pool.create(n)));
    const bought = await plan(payer);
    for (const who of seats) expect((await change(who, { action: "accept", code: await invite(payer, who) })).status).toBe(200);
    return { payer, seats, ...bought };
  }

  it("is bought, gives seats paid access and nothing else, and says little to either side", async () => {
    const { payer, seats: [b], stripe } = await home("b");
    const stranger = await pool.create("stranger");
    await mustInsert("plan_days", { user_id: b.id, local_date: "2040-03-01" }, admin);
    const before = accountSnapshot(b.id);
    expect([await opens(payer), await opens(b), await opens(stranger)]).toEqual([true, true, false]);

    expect(await view(b)).toEqual({ role: "member", active: true, ownPlan: false });
    const seen = await view(payer) as Payer;
    expect(seen).toMatchObject({ role: "payer", active: true, offer: false, seats: { used: 2, total: 6 }, invitations: [] });
    expect(seen.members).toEqual([{ id: b.id, name: expect.stringMatching(/^.….@/), joinedAt: expect.any(String) }]);
    expect(JSON.stringify(seen)).not.toContain(await emailOf(b));
    for (const [who, whose] of [[payer, b], [b, payer]] as const) {
      expect((await who.client.from("plan_days").select("local_date").eq("user_id", whose.id)).data).toEqual([]);
    }
    expect(accountSnapshot(b.id)).toEqual(before);
    // The provider learns neither who the accounts are nor who has a seat.
    const told = decodeURIComponent(stripe.requests.join("\n"));
    for (const who of [payer, b]) for (const secret of [who.id, await emailOf(who)]) expect(told).not.toContain(secret);
    expect(JSON.stringify(seen)).not.toContain(BUYER.email);
  });

  it("cannot be bought or used while its own switch is off, and takes no price, seat count or account from the request", async () => {
    const [a, b] = await Promise.all([pool.create("a"), pool.create("b")]);
    const stripe = fakeStripe(PRICE);
    Object.assign(app, { admin, provider: stripe.provider });
    vi.stubEnv("HOUSEHOLD_PLAN_ENABLED", "");
    expect(await buy(a)).toMatchObject({ status: 404, error: "not_available" });
    vi.stubEnv("HOUSEHOLD_PLAN_ENABLED", "1");
    vi.stubEnv("STRIPE_PRICE_HOUSEHOLD", "");
    expect(await buy(a)).toMatchObject({ status: 404, error: "not_available" });
    expect(await view(a)).toEqual({ role: "none", offer: false, price: null, otherPlan: false });
    vi.stubEnv("STRIPE_PRICE_HOUSEHOLD", PRICE);
    for (const extra of [{ priceRef: "price_x" }, { seats: 50 }, { userId: b.id }]) {
      expect((await change(a, { action: "buy", requestKey: randomUUID(), ...extra })).status).toBe(400);
    }
    expect(await change(a, { action: "invite", email: await emailOf(b) })).toMatchObject({ status: 403, error: "membership_required" });
    expect(stripe.requests).toEqual([]);
  });

  it("two people accept the last seat at the same moment: one gets it", async () => {
    const { payer, seats } = await home("b", "c", "d", "e");
    const [x, y] = await Promise.all([pool.create("x"), pool.create("y")]);
    const first = await invite(payer, x);
    // All six are taken now, one by the open invitation.
    expect(await change(payer, { action: "invite", email: await emailOf(y) })).toMatchObject({ status: 409, error: "household_full" });
    // One invitation too many, as if two had been made at once.
    const { id } = (await admin.from("households").select("id").eq("organizer_id", payer.id).single()).data!;
    const { createHash } = await import("node:crypto");
    const second = "second-invitation";
    await mustInsert("household_invitations", { household_id: id, expires_at: new Date(Date.now() + DAY * 1000).toISOString(),
      secret_hash: createHash("sha256").update(`${second}\n${(await emailOf(y)).toLowerCase()}`).digest("hex") }, admin);

    const both = await Promise.all([change(x, { action: "accept", code: first }), change(y, { action: "accept", code: second })]);
    expect(both.map((r) => r.error ?? r.status).sort()).toEqual([200, "household_full"]);
    expect([await opens(x), await opens(y)].sort()).toEqual([false, true]);
    expect((await view(payer) as Payer).members).toHaveLength(seats.length + 1);
  });

  it("invitations at the same moment never give out more than the seats", async () => {
    const { payer } = await home("b");
    const made = await Promise.all(Array.from({ length: 8 }, (_, i) => change(payer, { action: "invite", email: `guest-${i}@example.test` })));
    expect(made.filter((r) => r.status === 200)).toHaveLength(4);
    expect((await view(payer) as Payer).seats).toEqual({ used: 6, total: 6 });
  });

  it("an invitation works for its own address only, and only the payer manages seats", async () => {
    const { payer, seats: [b, c] } = await home("b", "c");
    const [d, e] = await Promise.all([pool.create("d"), pool.create("e")]);
    const code = await invite(payer, d);
    expect(await change(e, { action: "accept", code })).toMatchObject({ status: 404, error: "invite_unusable" });
    expect((await change(b, { action: "remove", memberId: c.id })).status).toBe(404);
    expect((await change(b, { action: "invite", email: await emailOf(e) })).status).toBe(403);
    const { invitations: [open] } = await view(payer) as Payer;
    expect((await change(b, { action: "withdraw", invitationId: open.id })).status).toBe(403);
    expect((await change(payer, { action: "withdraw", invitationId: open.id })).status).toBe(200);
    expect(await change(d, { action: "accept", code })).toMatchObject({ status: 404, error: "invite_unusable" });
    expect([await opens(c), await opens(d), await opens(e)]).toEqual([true, false, false]);
  });

  it("a removed or leaving member loses the seat at once, and an own membership stays", async () => {
    const { payer, seats: [b, c, d] } = await home("b", "c", "d");
    await mustInsert("billing_entitlements", { user_id: d.id, feature: "advanced_reports", source_ref: randomUUID(), mode: "test",
      source_kind: "grant", valid_from: "2020-01-01T00:00:00Z" }, admin);
    expect((await change(payer, { action: "remove", memberId: b.id })).status).toBe(200);
    expect(await change(c, { action: "leave" })).toMatchObject({ status: 200, household: { role: "none" } });
    expect((await change(payer, { action: "remove", memberId: d.id })).status).toBe(200);
    expect([await opens(payer), await opens(b), await opens(c), await opens(d)]).toEqual([true, false, false, true]);
  });

  it("a full refund ends every seat, and a cancelled plan ends with its paid time", async () => {
    const one = await home("b", "c");
    one.stripe.refund(one.sub);
    await one.news();
    for (const who of [one.payer, ...one.seats]) expect(await opens(who)).toBe(false);
    expect(await view(one.seats[0])).toEqual({ role: "member", active: false, ownPlan: false });
    expect(await change(one.payer, { action: "invite", email: "guest@example.test" })).toMatchObject({ status: 403 });

    const two = await home("b");
    const seat = (now: number) => hasSeatFeature(admin, two.seats[0].id, "advanced_reports", new Date(now * 1000));
    const page = await portal(authReq(two.payer, "/api/billing/portal", { body: {}, headers: FROM }));
    two.stripe.cancelOn((await page.json() as { url: string }).url);
    await two.news();
    const end = two.stripe.periodEnd(two.sub);
    // The end needs no event.
    expect([await opens(two.seats[0]), await seat(end - 1), await seat(end)]).toEqual([true, true, false]);
    two.stripe.finish(two.sub);
    await two.news();
    expect([await opens(two.payer), await opens(two.seats[0])]).toEqual([false, false]);
    // The seats are still there, so the household goes on when it is paid for again.
    expect(await view(two.payer)).toMatchObject({ role: "payer", active: false, offer: true });
    two.stripe.pay((await buy(two.payer)).url!);
    await two.news();
    expect(await opens(two.seats[0])).toBe(true);
  });

  it("another person takes over the payments: the old seats end, and the new plan counts for its own", async () => {
    const { payer: a, seats: [b, c] } = await home("b", "c");
    // Whoever has a seat cannot pay for a second household at the same time.
    expect(await buy(b)).toMatchObject({ status: 409, error: "already_in_household" });
    expect((await change(a, { action: "leave" })).status).toBe(200);
    // The old payer still pays for a plan of their own, and nobody else is covered by it.
    expect([await opens(a), await opens(b), await opens(c)]).toEqual([true, false, false]);
    const next = await plan(b);
    expect((await change(c, { action: "accept", code: await invite(b, c) })).status).toBe(200);
    expect([await opens(b), await opens(c)]).toEqual([true, true]);
    next.stripe.refund(next.sub);
    await next.news();
    expect([await opens(a), await opens(b), await opens(c)]).toEqual([true, false, false]);
  });

  it("somebody with an own household plan, or its checkout open, takes no seat elsewhere", async () => {
    const [{ payer: a }, { payer: b, sub, news, stripe }] = [await home(), await home()];
    const c = await pool.create("c");
    const joins = async (who: LocalAccount) => change(who, { action: "accept", code: await invite(a, who) });
    // B has invited nobody yet, so B is in no household.
    expect(await joins(b)).toMatchObject({ status: 409, error: "own_household_plan" });
    expect(await view(b)).toMatchObject({ role: "payer", active: true });
    stripe.refund(sub);
    await news();
    expect(await joins(b)).toMatchObject({ status: 409, error: "own_household_plan" });
    stripe.finish(sub);
    await news();
    expect((await joins(b)).status).toBe(200);

    expect((await buy(c)).status).toBe(200);
    expect(await joins(c)).toMatchObject({ status: 409, error: "own_household_plan" });
    runSql(`update public.billing_checkouts set state = 'expired' where user_id = '${c.id}'`);
    expect((await joins(c)).status).toBe(200);
  });

  it("an own plan stops joining until it has ended, whatever its access says and whatever else runs", async () => {
    const [{ payer: a }, { payer: b, sub, news, stripe }] = [await home(), await home()];
    const joins = async () => change(b, { action: "accept", code: await invite(a, b) });
    const mine = `(select id from public.billing_customers where account_id = '${b.id}')`;
    // Cancelled, its paid time is over, and the provider has not said yet that it ended.
    runSql(`update public.billing_subscriptions set cancel_at_end = true where customer_id = ${mine};
      update public.billing_entitlements set valid_until = now() where user_id = '${b.id}'`);
    expect(await joins()).toMatchObject({ status: 409, error: "own_household_plan" });
    // A paused household plan behind a single plan that runs.
    runSql(`update public.billing_subscriptions set state = 'suspended', cancel_at_end = false where customer_id = ${mine};
      with single as (insert into public.billing_subscriptions (customer_id, provider, mode, subscription_ref, price_ref, tier, state, started_at, provider_updated_at)
        select id, provider, mode, 'sub_single_' || id, 'price_one', 'individual', 'active', now(), now() from public.billing_customers where account_id = '${b.id}' returning id)
      insert into public.billing_entitlements (user_id, feature, source_ref, mode, source_kind, valid_from, valid_until)
        select '${b.id}', 'advanced_reports', id, 'test', 'subscription', now() - interval '1 day', now() + interval '1 day' from single`);
    expect((await readMembership(admin, b.id)).tier).toBe("individual");
    expect(await joins()).toMatchObject({ status: 409, error: "own_household_plan" });
    stripe.finish(sub);
    await news();
    expect((await joins()).status).toBe(200);
  });

  it("a payment page past its end: the provider says whether it was paid, and no answer means no seat", async () => {
    const { payer: a } = await home();
    const [b, c, d] = await Promise.all(["b", "c", "d"].map((n) => pool.create(n)));
    const joins = async (who: LocalAccount) => change(who, { action: "accept", code: await invite(a, who) });
    const stripe = fakeStripe(PRICE);
    app.provider = stripe.provider;
    const late = (who: LocalAccount) => runSql(`update public.billing_checkouts set created_at = now() - interval '26 hours',
      expires_at = now() - interval '1 hour' where user_id = '${who.id}'`);
    const stateOf = (who: LocalAccount) => runSql(`select state from public.billing_checkouts where user_id = '${who.id}'`);
    // Paid, and no event has come.
    stripe.pay((await buy(b)).url!);
    late(b);
    expect(await joins(b)).toMatchObject({ status: 409, error: "own_household_plan" });
    stripe.down = true;
    expect(await joins(b)).toMatchObject({ status: 502, error: "provider_unavailable" });
    stripe.down = false;
    expect(await view(b)).toMatchObject({ role: "none" });
    // Never paid.
    expect((await buy(c)).status).toBe(200);
    late(c);
    expect((await joins(c)).status).toBe(200);
    // The answer is kept, so nobody has to ask again.
    expect(stateOf(c)).toBe("expired");
    // The page was never opened, so there is nothing to ask.
    expect((await buy(d)).status).toBe(200);
    const opened = (minutes: number) => runSql(`update public.billing_checkouts set session_ref = null,
      created_at = now() - interval '${minutes} minutes' where user_id = '${d.id}'`);
    stripe.down = true;
    opened(44);
    expect(await joins(d)).toMatchObject({ status: 409, error: "own_household_plan" });
    opened(46);
    expect((await joins(d)).status).toBe(200);
  });

  it("buying and joining at the same moment never give both", async () => {
    const { payer: a } = await home("z");
    const [b, c] = await Promise.all([pool.create("b"), pool.create("c")]);
    const stripe = fakeStripe(PRICE);
    app.provider = stripe.provider;
    const code = await invite(a, b);
    // B's own checkout appears right after the seat was given.
    const accepting = Object.create(admin) as SupabaseClient;
    accepting.rpc = (async (name: string, args: object) => {
      const answer = await admin.rpc(name, args);
      if (name === "household_accept") {
        await mustInsert("billing_checkouts", { user_id: b.id, tier: "household", price_ref: PRICE, request_key: randomUUID(),
          session_ref: `cs_test_${randomUUID()}`, expires_at: new Date(Date.now() + DAY * 1000).toISOString() }, admin);
      }
      return answer;
    }) as unknown as SupabaseClient["rpc"];
    app.admin = accepting;
    expect(await change(b, { action: "accept", code })).toMatchObject({ status: 409, error: "own_household_plan" });
    app.admin = admin;
    expect([await view(b), await opens(b)]).toMatchObject([{ role: "none" }, false]);

    // C gets a seat while the payment page is being opened.
    const open = stripe.provider.checkout.bind(stripe.provider);
    stripe.provider.checkout = async (request) => {
      const session = await open(request);
      runSql(`insert into public.household_members (household_id, user_id) select id, '${c.id}' from public.households where organizer_id = '${a.id}'`);
      return session;
    };
    // D's payment page is open in another tab, and the second look at the seat fails: that page stays.
    const d = await pool.create("d");
    const keep = stripe.provider.checkout;
    stripe.provider.checkout = open;
    const { url } = await buy(d);
    let looks = 0;
    const failing = Object.create(admin) as SupabaseClient;
    failing.from = ((table: string) => {
      if (table === "household_members" && (looks += 1) === 2) throw new Error("down");
      return admin.from(table);
    }) as unknown as SupabaseClient["from"];
    app.admin = failing;
    expect((await buy(d)).status).toBe(500);
    app.admin = admin;
    expect(await buy(d)).toMatchObject({ status: 200, url });
    stripe.provider.checkout = keep;

    const refused = await buy(c);
    expect(refused).toMatchObject({ status: 409, error: "already_in_household" });
    expect(refused.url).toBeUndefined();
    expect(runSql(`select state from public.billing_checkouts where user_id = '${c.id}'`)).toBe("expired");
    expect(await opens(c)).toBe(true);
  });

  it("somebody with a seat whose own plan becomes a household plan is told so, and keeps both", async () => {
    const [{ seats: [b] }, { payer: c }] = [await home("b"), await home()];
    // As after a change at the provider: the subscription is there, and the seat is too.
    runSql(`update public.billing_customers set account_id = null where account_id = '${b.id}';
      update public.billing_customers set account_id = '${b.id}' where account_id = '${c.id}'`);
    expect(await view(b)).toEqual({ role: "member", active: true, ownPlan: true });
    expect(await opens(b)).toBe(true);
  });

  /** A payer with one seat, and a provider that changes the price of the plan and sends an event. */
  async function switching() {
    const at = await home("b");
    const read = at.stripe.provider.retrieve.bind(at.stripe.provider);
    const sells = async (priceRef: string) => {
      at.stripe.provider.retrieve = async (ref) => ({ ...await read(ref), priceRef });
      at.stripe.retry(at.sub, true);
      await at.news();
    };
    return { ...at, sells };
  }

  it("a change from the single plan to this one at the provider opens the seats, and the way back closes them", async () => {
    const { payer, seats: [b], sells } = await switching();
    await sells("price_one");
    expect([await opens(payer), await opens(b)]).toEqual([true, false]);
    await sells(PRICE);
    expect([await opens(payer), await opens(b)]).toEqual([true, true]);
  });

  it("a change to this plan while it is switched off counts from the first event after it is on", async () => {
    const { payer, seats: [b], sells } = await switching();
    await sells("price_one");
    vi.stubEnv("HOUSEHOLD_PLAN_ENABLED", "");
    await sells(PRICE);
    vi.stubEnv("HOUSEHOLD_PLAN_ENABLED", "1");
    // The price was not known, so the single plan stayed.
    expect([await opens(payer), await opens(b)]).toEqual([true, false]);
    await sells(PRICE);
    expect([await opens(payer), await opens(b)]).toEqual([true, true]);
  });

  it("deleting the payer's account ends every seat", async () => {
    const { payer, seats: [b] } = await home("b");
    expect((await deleteAccount(authReq(payer, "/api/account/delete", { body: { confirm: "DELETE" }, headers: FROM }))).status).toBe(200);
    expect([await opens(b), await view(b)]).toMatchObject([false, { role: "none" }]);
  });
});
