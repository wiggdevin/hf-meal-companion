/**
 * One membership in the provider's sandbox, from purchase to end, against a local database:
 *
 *   STRIPE_SECRET_KEY=<test key> STRIPE_PRICE_INDIVIDUAL=<test price> \
 *   SUPABASE_TEST_URL=… SUPABASE_TEST_SERVICE_ROLE_KEY=… pnpm exec tsx scripts/business/billing-smoke.ts --mode sandbox
 *
 * It never runs by accident: without `--mode sandbox`, with a live key or with a database that is not on this
 * machine it stops before the first call. It ends what it made at the provider, also after a failure. In the
 * database the bookkeeping of the pretend customer stays, because the server's role may not delete it: use a
 * throwaway one.
 *
 * Not covered: the provider's own payment page (a script cannot fill it in, so the subscription is made through
 * the API, as that page would) and the provider's delivery of events to a public address.
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import type { BillingEnv } from "@/lib/billing/config";
import type { CheckoutProvider } from "@/lib/server/billing/stripe";
import { errMsg, projectRef, runCli, runReactServerChild } from "../_root-a-cli";

const CHILD = "--billing-smoke-react-server-child";
const FEATURE = "advanced_reports";
const TRIES = 20;
const TRY_MS = 3_000;

export type SmokeSettings = { key: string; priceRef: string; databaseUrl: string; databaseKey: string };

/** Everything that has to be right before the first call. Throws with a reason that quotes no key. */
export function smokeSettings(argv: readonly string[], env: Record<string, string | undefined>): SmokeSettings {
  if (argv.length !== 2 || argv[0] !== "--mode" || argv[1] !== "sandbox") throw new Error("refused: say --mode sandbox, and nothing else");
  if (env.VERCEL_ENV && env.VERCEL_ENV !== "development") throw new Error("refused: this runs on a developer's machine only");
  const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (/^[a-z]+_live_/i.test(key)) throw new Error("refused: STRIPE_SECRET_KEY is a live key");
  if (!/^[sr]k_test_[A-Za-z0-9]+$/.test(key)) throw new Error("refused: STRIPE_SECRET_KEY is not a test key");
  const priceRef = env.STRIPE_PRICE_INDIVIDUAL?.trim() ?? "";
  if (!/^price_[A-Za-z0-9_]+$/.test(priceRef)) throw new Error("refused: STRIPE_PRICE_INDIVIDUAL is not a price");
  const databaseUrl = env.SUPABASE_TEST_URL?.trim() ?? "";
  const databaseKey = env.SUPABASE_TEST_SERVICE_ROLE_KEY?.trim() ?? "";
  if (projectRef(databaseUrl) !== "local") throw new Error("refused: SUPABASE_TEST_URL is not a database on this machine");
  if (databaseKey === "") throw new Error("refused: SUPABASE_TEST_SERVICE_ROLE_KEY is missing");
  return { key, priceRef, databaseUrl, databaseKey };
}

export type SmokeDeps = {
  stripe: Stripe;
  provider: CheckoutProvider;
  /** The secret `provider` checks signatures with. Made for this run, because no event is delivered here. */
  webhookSecret: string;
  admin: SupabaseClient;
  priceRef: string;
  say: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
};

function expectThat(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`smoke failed: ${what}`);
}

/** Buys, confirms, repeats, cancels and compares. Throws at the first thing that is not as it should be. */
export async function runSmoke(deps: SmokeDeps): Promise<void> {
  // Here and not above: these files load only with the server's module settings.
  const [{ startCheckout }, { handleBillingEvent }, { readMembership }] = await Promise.all([
    import("@/lib/server/billing/checkout"), import("@/lib/server/billing/sync"), import("@/lib/server/billing/entitlements")]);
  const { stripe, provider, admin, priceRef, say } = deps;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }));
  const env: BillingEnv = { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development", STRIPE_PRICE_INDIVIDUAL: priceRef };
  const run = randomUUID();
  // A minute early, because the two clocks may differ.
  const startedAt = Math.floor(Date.now() / 1000) - 60;

  const price = await stripe.prices.retrieve(priceRef);
  expectThat(!price.livemode, "the price is a live one");
  expectThat(price.active && price.type === "recurring", "the price is not an active, recurring one");

  let userId: string | null = null;
  let customer: string | null = null;
  let sessionRef: string | null = null;
  const handled = new Set<string>();

  const rowsOf = async (table: string, column: string, value: string): Promise<Record<string, unknown>[]> => {
    const { data, error } = await admin.from(table).select("*").eq(column, value);
    if (error) throw new Error(`smoke failed: could not read ${table} (${error.code})`);
    return data as Record<string, unknown>[];
  };
  const membership = () => readMembership(admin, userId!, new Date(), env);
  /** The provider's own events about this customer, signed here and read back as the webhook reads them. */
  async function events(): Promise<Stripe.Event[]> {
    const all: Stripe.Event[] = [];
    for await (const event of stripe.events.list({ created: { gte: startedAt }, limit: 100 })) all.push(event);
    return all.filter((event) => JSON.stringify(event.data.object).includes(customer!)).reverse();
  }
  async function handle(event: Stripe.Event): Promise<void> {
    const payload = JSON.stringify(event);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: deps.webhookSecret });
    await handleBillingEvent({ admin, provider, env }, { provider: "stripe", ...provider.verifyEvent(Buffer.from(payload), signature) });
  }
  /** Works through new events until `done`. An event that cannot be handled yet is tried again, as the job does. */
  async function until(done: () => Promise<boolean>, what: string): Promise<void> {
    let last = "";
    for (let i = 0; i < TRIES; i += 1) {
      for (const event of await events()) {
        if (handled.has(event.id)) continue;
        try { await handle(event); handled.add(event.id); } catch (e) { last = `; last error: ${errMsg(e)}`; }
      }
      if (await done()) return;
      await wait(TRY_MS);
    }
    throw new Error(`smoke failed: ${what}${last}`);
  }

  let failure: unknown = null;
  try {
    const made = await admin.auth.admin.createUser({ email: `billing-smoke-${run}@example.test`, email_confirm: true });
    if (made.error || !made.data.user) throw new Error("smoke failed: could not make a local account");
    userId = made.data.user.id;
    expectThat((await membership()).status === "free", "a new account is not free");

    await startCheckout({ admin, provider, env, now: () => new Date() }, { userId, tier: "individual", priceRef, requestKey: run });
    const [checkout] = await rowsOf("billing_checkouts", "user_id", userId);
    sessionRef = checkout.session_ref as string;
    expectThat((await provider.readCheckout(sessionRef)).state === "open", "the payment page is not open");
    const pending = await membership();
    expectThat(pending.status === "pending" && pending.features.length === 0, "an open checkout already gives access");
    say("ok  checkout: the payment page is open and gives no access");

    // What the page does when somebody pays with the provider's test card. The page itself is closed first.
    await provider.closeCheckout(sessionRef);
    customer = (await stripe.customers.create({ payment_method: "pm_card_visa",
      invoice_settings: { default_payment_method: "pm_card_visa" } })).id;
    const subscription = await stripe.subscriptions.create({ customer, items: [{ price: priceRef }],
      metadata: { checkout_ref: checkout.id as string } });
    const customerRow = async () => (await rowsOf("billing_customers", "account_id", userId!))[0]?.id as string | undefined;
    const money = async () => {
      const id = await customerRow();
      return id === undefined ? [] : rowsOf("billing_transactions", "customer_id", id);
    };
    await until(async () => (await money()).length > 0 && (await membership()).status === "active", "the payment gave no access in time");
    const active = await membership();
    expectThat(active.tier === "individual" && active.features.includes(FEATURE), "the paid feature is missing");
    say("ok  activation: the payment gives the paid feature");

    // Without the revision: it also counts a newer time from the provider.
    const state = async () => JSON.stringify([{ ...await membership(), revision: 0 }, await money(),
      (await rowsOf("billing_subscriptions", "subscription_ref", subscription.id)).length]);
    const before = await state();
    for (const event of await events()) await handle(event);
    expectThat(await state() === before, "a repeated event changed something");
    say("ok  repeat: the same events again change nothing");

    await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
    await until(async () => (await membership()).cancelAtPeriodEnd, "the cancellation did not arrive in time");
    expectThat((await membership()).features.includes(FEATURE), "a cancellation took away what is paid for");
    await provider.cancel(subscription.id, `billing-smoke-${run}`);
    await until(async () => (await membership()).status === "expired", "the end did not arrive in time");
    expectThat((await membership()).features.length === 0, "an ended membership still gives access");
    say("ok  cancellation: access lasts until the end, and not longer");

    await compare(provider, subscription.id, await money());
    say("ok  reconciliation: the stored money is the provider's money");
  } catch (e) {
    failure = e;
  }

  const left: string[] = [];
  const tidy = async (what: string, work: () => Promise<unknown>) => { try { await work(); } catch { left.push(what); } };
  if (sessionRef !== null) await tidy(`payment page ${sessionRef}`, () => provider.closeCheckout(sessionRef!));
  // Deleting the customer also ends its subscriptions at once.
  if (customer !== null) await tidy(`customer ${customer}`, () => stripe.customers.del(customer!));
  if (userId !== null) {
    await tidy(`local account ${userId}`, async () => {
      const { error } = await admin.auth.admin.deleteUser(userId!);
      if (error) throw error;
    });
  }
  if (left.length > 0) say(`left behind, remove by hand: ${left.join(", ")}`);
  if (failure !== null) throw failure;
  expectThat(left.length === 0, "not everything could be removed");
}

/** Reads the subscription's payment at the provider again and compares each movement with its stored row. */
async function compare(provider: CheckoutProvider, subscriptionRef: string, stored: Record<string, unknown>[]): Promise<void> {
  const payment = await provider.currentPayment(subscriptionRef);
  expectThat(payment !== null, "the provider knows no payment");
  const line = (ref: unknown, ...amounts: unknown[]) => [ref, ...amounts.map(Number)].join(":");
  const theirs: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await provider.movements({ objectRef: payment }, cursor);
    theirs.push(...page.movements.map((m) => line(m.ref, m.grossMinor, m.feeMinor, m.taxMinor, m.netMinor)));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  const ours = stored.map((r) => line(r.transaction_ref, r.gross_minor, r.fee_minor, r.tax_minor, r.net_minor));
  expectThat(theirs.length > 0 && theirs.sort().join() === ours.sort().join(), "the stored money differs from the provider's");
}

async function main(settings: SmokeSettings): Promise<void> {
  const { createStripeProvider } = await import("@/lib/server/billing/stripe");
  const stripe = new Stripe(settings.key, { timeout: 15_000, maxNetworkRetries: 2, telemetry: false });
  const webhookSecret = `whsec_${randomUUID()}`;
  await runSmoke({
    stripe, webhookSecret, priceRef: settings.priceRef, say: (line) => console.log(line),
    provider: createStripeProvider({ client: stripe, webhookSecret, origin: "http://localhost:3000", live: false }),
    admin: createClient(settings.databaseUrl, settings.databaseKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  });
  console.log("sandbox smoke passed");
}

runCli(import.meta.url, async (argv) => {
  const child = argv[0] === CHILD;
  const settings = smokeSettings(child ? argv.slice(1) : argv, process.env);
  if (child) await main(settings);
  else runReactServerChild(import.meta.url, CHILD, argv);
});
