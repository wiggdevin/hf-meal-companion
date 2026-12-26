/** The sandbox script, without a sandbox: what it refuses, and its whole run against the pretend provider. */
import "../tenancy/local-only";
import { afterEach, describe, expect, it } from "vitest";
import { runSmoke, smokeSettings } from "@/scripts/business/billing-smoke";
import { HAS_BRANCH, HAS_DB, adminClient, runSql } from "../helpers/supabase";
import { fakeStripe } from "./fixtures/stripe";

const PRICE = "price_smoke";
const SANDBOX = ["--mode", "sandbox"];
const good = { STRIPE_SECRET_KEY: "sk_test_fixture1", STRIPE_PRICE_INDIVIDUAL: PRICE,
  SUPABASE_TEST_URL: "http://127.0.0.1:54321", SUPABASE_TEST_SERVICE_ROLE_KEY: "local" };

describe("the sandbox script", () => {
  it("starts only when it is told to use the sandbox", () => {
    expect(smokeSettings(SANDBOX, good)).toEqual({ key: good.STRIPE_SECRET_KEY, priceRef: PRICE,
      databaseUrl: good.SUPABASE_TEST_URL, databaseKey: "local" });
    for (const argv of [[], ["--mode"], ["--mode", "live"], ["sandbox"], [...SANDBOX, "--production"], ["--mode", "live", ...SANDBOX]]) {
      expect(() => smokeSettings(argv, good), argv.join(" ")).toThrow("refused: say --mode sandbox");
    }
  });

  it.each([
    ["a live secret key", { STRIPE_SECRET_KEY: "sk_live_marker1" }, "is a live key"],
    ["a live restricted key", { STRIPE_SECRET_KEY: " rk_live_marker1" }, "is a live key"],
    ["no key", { STRIPE_SECRET_KEY: undefined }, "is not a test key"],
    ["another kind of key", { STRIPE_SECRET_KEY: "pk_test_marker1" }, "is not a test key"],
    ["no price", { STRIPE_PRICE_INDIVIDUAL: "" }, "is not a price"],
    ["a hosted database", { SUPABASE_TEST_URL: "https://abcdefghijklmnopqrst.supabase.co" }, "is not a database on this machine"],
    ["no database", { SUPABASE_TEST_URL: undefined }, "is not a database on this machine"],
    ["no database key", { SUPABASE_TEST_SERVICE_ROLE_KEY: "" }, "is missing"],
    ["a deployment", { VERCEL_ENV: "production" }, "developer's machine only"],
  ])("refuses %s, and does not repeat the value", (_name, change, reason) => {
    let message = "";
    try { smokeSettings(SANDBOX, { ...good, ...change }); } catch (e) { message = (e as Error).message; }
    expect(message).toContain(reason);
    expect(message).not.toContain("marker1");
  });

  it("writes nothing when the provider says that the price is a live one", async () => {
    const stripe = fakeStripe(PRICE);
    stripe.client.prices.retrieve = (async () => ({ livemode: true, active: true, type: "recurring" })) as never;
    const admin = new Proxy({}, { get: () => { throw new Error("asked the database"); } }) as never;
    await expect(runSmoke({ stripe: stripe.client, provider: stripe.provider, webhookSecret: stripe.webhookSecret, admin,
      priceRef: PRICE, say: () => undefined })).rejects.toThrow("the price is a live one");
    expect(stripe.requests).toEqual([]);
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("the sandbox script on the migrated schema", () => {
  let stripe: ReturnType<typeof fakeStripe>;
  const customers = () => stripe.events.map((e) => `'${String(e.data.object.customer)}'`).join(",");
  afterEach(() => {
    const mine = `(select id from public.billing_customers where customer_ref in (${customers()}))`;
    runSql(`delete from public.billing_transactions where customer_id in ${mine};
      delete from public.billing_subscriptions where customer_id in ${mine};
      delete from public.billing_customers where id in ${mine}`);
  });
  const run = (say: (line: string) => void = () => undefined) => runSmoke({ stripe: stripe.client, provider: stripe.provider,
    webhookSecret: stripe.webhookSecret, admin: adminClient(), priceRef: PRICE, say, wait: async () => undefined });
  const accounts = () => runSql("select count(*) from auth.users where email like 'billing-smoke-%'");
  /** Every subscription it made has ended, and nobody can pay on its page any more. */
  const allEnded = () => {
    const last = (type: string) => stripe.events.filter((e) => e.type === type).length;
    expect([last("customer.subscription.created"), last("customer.subscription.deleted"), last("checkout.session.expired")]).toEqual([1, 1, 1]);
  };

  it("passes every step and removes what it made", async () => {
    stripe = fakeStripe(PRICE);
    const before = accounts();
    const lines: string[] = [];
    await run((line) => lines.push(line));
    expect(lines.map((l) => l.split(":")[0])).toEqual(["ok  checkout", "ok  activation", "ok  repeat", "ok  cancellation", "ok  reconciliation"]);
    allEnded();
    expect(accounts()).toBe(before);
  });

  it("fails when the provider's money is not what was stored, and still removes what it made", async () => {
    stripe = fakeStripe(PRICE);
    const before = accounts();
    await expect(run((line) => {
      if (line.startsWith("ok  cancellation")) for (const m of stripe.movements.values()) m.amount += 1;
    })).rejects.toThrow("the stored money differs from the provider's");
    allEnded();
    expect(accounts()).toBe(before);
  });
});
