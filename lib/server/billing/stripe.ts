import "server-only";
import Stripe from "stripe";
import { acceptsProviderMode, type BillingEnv } from "@/lib/billing/config";
import type { BillingProvider, MovementQuery, ProviderMovement, ProviderPrice, ProviderSubscription } from "@/lib/billing/contracts";

/** Holds a code only. The provider's own text can name a person, so it never reaches a message or a log. */
export class BillingProviderError extends Error {
  constructor(public code: string) {
    super(`Billing provider: ${code}`);
    this.name = "BillingProviderError";
  }
}

/** `subscriptionRef`: what a completed checkout started, when the provider names it. */
export type CheckoutSession = { state: "open"; url: string } | { state: "completed"; subscriptionRef?: string } | { state: "expired" };

/** What the checkout needs on top of the shared contract: look at a session it opened, and close it. */
export interface CheckoutProvider extends BillingProvider {
  readCheckout(sessionRef: string): Promise<CheckoutSession>;
  /** Nobody can pay through the session afterwards. "completed" when somebody already did. */
  closeCheckout(sessionRef: string): Promise<"expired" | "completed">;
}

export type StripeProviderOptions = {
  client: Stripe;
  webhookSecret: string;
  /** Where people come back to. From the server's settings, never from a request. */
  origin: string;
  live: boolean;
};

/** The code while an earlier call with the same idempotency key is still running. The call can be sent again. */
export const KEY_IN_USE = "key_in_use";
/** The `objectRef` of a verified event whose object has no id. Matches nothing at the provider. */
export const NO_OBJECT = "none";
const MOVEMENTS_PER_PAGE = 20;

const KINDS: Record<string, ProviderMovement["kind"]> = {
  charge: "charge", charge_failure: "charge", refund: "refund", refund_failure: "refund",
  dispute: "dispute", dispute_reversal: "dispute", fee: "fee", payout: "payout", payout_reversal: "payout",
};

type Ref = string | { id: string } | null | undefined;
const idOf = (ref: Ref): string | null => (typeof ref === "string" ? ref : ref?.id ?? null);
const isoOf = (seconds: number): string => new Date(seconds * 1000).toISOString();
const secondsOf = (iso: string): number => {
  const seconds = Math.ceil(Date.parse(iso) / 1000);
  if (!Number.isFinite(seconds)) throw new BillingProviderError("invalid_period");
  return seconds;
};
const present = (ids: (string | null)[]): string[] => [...new Set(ids.filter((id): id is string => id !== null))];

function failure(e: unknown): BillingProviderError {
  if (e instanceof BillingProviderError) return e;
  if (!(e instanceof Stripe.errors.StripeError)) return new BillingProviderError("unexpected");
  if (e.statusCode === 409) return new BillingProviderError(KEY_IN_USE);
  const detail = String(e.code ?? e.type ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 60);
  return new BillingProviderError(["stripe", e.statusCode, detail].filter(Boolean).join("_"));
}
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (e) { throw failure(e); }
}

function checkoutSession(session: Stripe.Checkout.Session): CheckoutSession {
  if (session.status === "complete") {
    const subscriptionRef = idOf(session.subscription);
    return { state: "completed", ...(subscriptionRef ? { subscriptionRef } : {}) };
  }
  if (session.status === "expired") return { state: "expired" };
  if (session.status !== "open" || !session.url?.startsWith("https://")) throw new BillingProviderError("unreadable_session");
  return { state: "open", url: session.url };
}

/** The end of what is really paid. A failed renewal already moved the period on, so its start counts then. */
function paidThrough(sub: Stripe.Subscription, item: Stripe.SubscriptionItem): string | null {
  switch (sub.status) {
    case "active": case "trialing": return isoOf(item.current_period_end);
    case "past_due": return isoOf(item.current_period_start);
    case "canceled": return sub.ended_at === null ? null : isoOf(sub.ended_at);
    default: return null;
  }
}

function subscription(sub: Stripe.Response<Stripe.Subscription>): ProviderSubscription {
  const item = sub.items.data[0];
  const customerRef = idOf(sub.customer);
  const time = Date.parse(sub.lastResponse.headers.date ?? "");
  if (!item || !customerRef || !Number.isFinite(time)) throw new BillingProviderError("unreadable_subscription");
  return {
    ref: sub.id,
    customerRef,
    priceRef: item.price.id,
    checkoutRef: sub.metadata.checkout_ref || null,
    status: sub.status,
    paidThrough: paidThrough(sub, item),
    // The customer page may end a subscription through `cancel_at` instead of the flag.
    cancelAtPeriodEnd: sub.cancel_at_period_end || (sub.cancel_at !== null && sub.ended_at === null),
    startedAt: isoOf(sub.start_date),
    endedAt: sub.ended_at === null ? null : isoOf(sub.ended_at),
    providerTime: new Date(time).toISOString(),
    live: sub.livemode,
  };
}

const INTERVALS = ["day", "week", "month", "year"] as const;
function membershipPrice(price: Stripe.Price, live: boolean): ProviderPrice {
  const { recurring, unit_amount: amountMinor } = price;
  const interval = INTERVALS.find((known) => known === recurring?.interval);
  if (!interval || !price.active || price.livemode !== live || price.billing_scheme !== "per_unit" || price.transform_quantity
    || recurring?.usage_type !== "licensed" || amountMinor === null) throw new BillingProviderError("unreadable_price");
  return { amountMinor, currency: price.currency.toUpperCase(), interval, intervalCount: recurring.interval_count };
}

type EventObject = {
  id?: unknown; object?: unknown; subscription?: Ref;
  parent?: { subscription_details?: { subscription?: Ref } | null } | null;
};
/** A finished checkout and an invoice name their subscription, because that is what can be read again. */
function eventObjectRef(object: EventObject): string {
  const behind = object.object === "checkout.session" ? idOf(object.subscription)
    : object.object === "invoice" ? idOf(object.parent?.subscription_details?.subscription) : null;
  return behind ?? (typeof object.id === "string" && object.id !== "" ? object.id : NO_OBJECT);
}

/** Nothing is charged after the period that is paid now. An end that is set for later leaves a renewal before it. */
const endsWithPeriod = (sub: Stripe.Subscription): boolean => sub.ended_at !== null || sub.status === "canceled"
  || sub.status === "incomplete_expired" || sub.cancel_at_period_end
  || (sub.cancel_at !== null && sub.items.data.length > 0 && sub.items.data.every((item) => sub.cancel_at! <= item.current_period_end));

async function refundablePayment(stripe: Stripe, live: boolean, customer: string) {
  const subscriptions = new Set<string>();
  for await (const sub of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    if (sub.livemode !== live || !endsWithPeriod(sub)) return null;
    subscriptions.add(sub.id);
  }
  let only: Stripe.Charge | null = null;
  for await (const charge of stripe.charges.list({ customer, limit: 100 })) {
    if (charge.status === "failed") continue;
    if (only) return null;
    only = charge;
  }
  if (!only || only.status !== "succeeded" || only.livemode !== live || !only.paid || !only.captured || only.amount <= 0
    || only.amount_captured !== only.amount || only.amount_refunded !== 0 || only.refunded || only.disputed) return null;
  const intent = idOf(only.payment_intent);
  if (intent === null) return null;
  const { data: [paid] } = await stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: intent }, expand: ["data.invoice"], limit: 1 });
  const invoice = paid?.invoice;
  const sub = invoice && typeof invoice !== "string" && "total" in invoice ? idOf(invoice.parent?.subscription_details?.subscription) : null;
  if (sub === null || !subscriptions.has(sub)) return null;
  return { chargeRef: only.id, amountMinor: only.amount, currency: only.currency.toUpperCase() };
}

function movementReader(stripe: Stripe, live: boolean) {
  type Behind = { chargeRef: string | null; customerRef: string | null; subscriptionRef: string | null; taxRate: number };

  async function behindCharge(charge: Stripe.Charge): Promise<Behind> {
    const [chargeRef, customerRef] = [charge.id, idOf(charge.customer)];
    const intent = idOf(charge.payment_intent);
    const payments = intent === null ? null : await stripe.invoicePayments.list({
      payment: { type: "payment_intent", payment_intent: intent }, expand: ["data.invoice"], limit: 1,
    });
    const invoice = payments?.data[0]?.invoice;
    if (!invoice || typeof invoice === "string" || !("total" in invoice)) return { chargeRef, customerRef, subscriptionRef: null, taxRate: 0 };
    const tax = (invoice.total_taxes ?? []).reduce((sum, t) => sum + t.amount, 0);
    return {
      chargeRef, customerRef,
      subscriptionRef: idOf(invoice.parent?.subscription_details?.subscription),
      taxRate: invoice.total > 0 ? tax / invoice.total : 0,
    };
  }

  function behind(source: Stripe.BalanceTransactionSource | null): Promise<Behind> | Behind {
    if (source?.object === "charge") return behindCharge(source);
    const charge = source?.object === "refund" || source?.object === "dispute" ? source.charge : null;
    if (charge === null) return { chargeRef: null, customerRef: null, subscriptionRef: null, taxRate: 0 };
    return typeof charge === "string" ? stripe.charges.retrieve(charge).then(behindCharge) : behindCharge(charge);
  }

  async function movement(tx: Stripe.BalanceTransaction, payoutRef: string | null): Promise<ProviderMovement> {
    const kind = KINDS[tx.reporting_category] ?? "adjustment";
    const { chargeRef, customerRef, subscriptionRef, taxRate } = await behind(typeof tx.source === "string" ? null : tx.source);
    const sourceRef = idOf(tx.source);
    return {
      ref: tx.id, kind, status: tx.status === "available" ? "available" : "pending",
      customerRef, subscriptionRef, sourceRef, chargeRef,
      grossMinor: tx.amount,
      feeMinor: 0 - tx.fee,
      // The share of this amount that is tax. A refund gives back the same share.
      taxMinor: kind === "charge" || kind === "refund" ? Math.round(tx.amount * taxRate) + 0 : 0,
      netMinor: tx.net,
      currency: tx.currency.toUpperCase(),
      occurredAt: isoOf(tx.created),
      availableAt: isoOf(tx.available_on),
      payoutRef: payoutRef ?? (kind === "payout" ? sourceRef : null),
      live,
    };
  }

  const byIds = async (ids: string[], payoutRef: string | null = null) =>
    Promise.all(ids.map(async (id) =>
      movement(await stripe.balanceTransactions.retrieve(id, { expand: ["source"] }), payoutRef)));

  async function page(params: Stripe.BalanceTransactionListParams, cursor: string | undefined, payoutRef: string | null = null) {
    const list = await stripe.balanceTransactions.list({
      ...params, limit: MOVEMENTS_PER_PAGE, expand: ["data.source"], ...(cursor ? { starting_after: cursor } : {}),
    });
    const movements = await Promise.all(list.data.map((tx) => movement(tx, payoutRef)));
    return { movements, nextCursor: list.has_more ? list.data.at(-1)?.id ?? null : null };
  }

  const refundIds = (refund: Stripe.Refund) => [idOf(refund.balance_transaction), idOf(refund.failure_balance_transaction)];
  const disputeIds = (dispute: Stripe.Dispute) => dispute.balance_transactions.map((tx) => tx.id);

  async function chargeIds(ref: string): Promise<(string | null)[]> {
    const ids = [idOf((await stripe.charges.retrieve(ref)).balance_transaction)];
    for await (const refund of stripe.refunds.list({ charge: ref, limit: 100 })) ids.push(...refundIds(refund));
    for await (const dispute of stripe.disputes.list({ charge: ref, limit: 100 })) ids.push(...disputeIds(dispute));
    return ids;
  }

  async function payout(ref: string, cursor: string | undefined) {
    const found = await stripe.payouts.retrieve(ref);
    // Only an automatic payout can list what it carried.
    if (!found.automatic) {
      const ids = present([idOf(found.balance_transaction), idOf(found.failure_balance_transaction)]);
      return { movements: await byIds(ids, ref), nextCursor: null };
    }
    const carried = await page({ payout: ref }, cursor, ref);
    const failed = carried.nextCursor === null ? idOf(found.failure_balance_transaction) : null;
    if (failed === null || carried.movements.some((m) => m.ref === failed)) return carried;
    return { movements: [...carried.movements, ...await byIds([failed], ref)], nextCursor: null };
  }

  return async (query: MovementQuery, cursor?: string) => {
    if (!("objectRef" in query)) return page({ created: { gte: secondsOf(query.from), lt: secondsOf(query.to) } }, cursor);
    const ref = query.objectRef;
    const all = async (ids: (string | null)[]) => ({ movements: await byIds(present(ids)), nextCursor: null });
    if (/^(ch|py)_/.test(ref)) return all(await chargeIds(ref));
    if (/^(re|pyr)_/.test(ref)) return all(refundIds(await stripe.refunds.retrieve(ref)));
    if (/^(dp|du)_/.test(ref)) return all(disputeIds(await stripe.disputes.retrieve(ref)));
    if (ref.startsWith("po_")) return payout(ref, cursor);
    return { movements: [], nextCursor: null };
  };
}

export function createStripeProvider({ client: stripe, webhookSecret, origin, live }: StripeProviderOptions): CheckoutProvider {
  const retrieve = async (ref: string) => subscription(await stripe.subscriptions.retrieve(ref));
  const readCheckout = async (ref: string) => checkoutSession(await stripe.checkout.sessions.retrieve(ref));
  const movements = movementReader(stripe, live);

  return {
    checkout: ({ checkoutRef, priceRef, customerRef, idempotencyKey }) => guarded(async () => {
      // Built from the input alone, so a repeat with the same key is the same request.
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: priceRef, quantity: 1 }],
        ...(customerRef ? { customer: customerRef } : {}),
        client_reference_id: checkoutRef,
        metadata: { checkout_ref: checkoutRef },
        subscription_data: { metadata: { checkout_ref: checkoutRef } },
        success_url: `${origin}/billing/return`,
        cancel_url: `${origin}/pricing`,
      }, { idempotencyKey });
      if (!/^cs_[A-Za-z0-9_]+$/.test(session.id) || !session.url?.startsWith("https://")) {
        throw new BillingProviderError("unreadable_session");
      }
      return { sessionRef: session.id, url: session.url };
    }),
    readCheckout: (ref) => guarded(() => readCheckout(ref)),
    closeCheckout: (ref) => guarded(async () => {
      // A live key cannot read a test session, and nobody can be charged through one.
      if (live && ref.startsWith("cs_test_")) return "expired";
      try {
        await stripe.checkout.sessions.expire(ref);
        return "expired";
      } catch (e) {
        // Refused for a session that is no longer open: say which way it ended.
        const { state } = await readCheckout(ref);
        if (state === "open") throw e;
        return state;
      }
    }),
    price: (ref) => guarded(async () => membershipPrice(await stripe.prices.retrieve(ref), live)),
    portal: (customerRef) => guarded(async () => {
      const { url } = await stripe.billingPortal.sessions.create({ customer: customerRef, return_url: `${origin}/settings` });
      if (!url.startsWith("https://")) throw new BillingProviderError("unreadable_session");
      return { url };
    }),
    retrieve: (ref) => guarded(() => retrieve(ref)),
    cancel: (ref, idempotencyKey) => guarded(async () => {
      const before = await retrieve(ref);
      if (before.endedAt !== null) return before;
      let refused: unknown = null;
      try { await stripe.subscriptions.cancel(ref, {}, { idempotencyKey }); } catch (e) { refused = e; }
      // Read again: a repeated key answers with an old copy, and another caller may have ended it first.
      const after = await retrieve(ref);
      if (after.endedAt === null) throw refused ?? new BillingProviderError("not_cancelled");
      return after;
    }),
    currentPayment: (ref) => guarded(async () => {
      const invoice = idOf((await stripe.subscriptions.retrieve(ref)).latest_invoice);
      if (invoice === null) return null;
      const paid = await stripe.invoicePayments.list({ invoice, status: "paid", expand: ["data.payment.payment_intent"], limit: 1 });
      const payment = paid.data[0]?.payment;
      const intent = payment?.payment_intent;
      return idOf(typeof intent === "object" ? intent.latest_charge : payment?.charge);
    }),
    refundable: (customerRef) => guarded(() => refundablePayment(stripe, live, customerRef)),
    movements: (query, cursor) => guarded(() => movements(query, cursor)),
    verifyEvent(raw, signature) {
      try {
        const event = stripe.webhooks.constructEvent(Buffer.from(raw), signature, webhookSecret);
        return {
          ref: event.id, type: event.type, objectRef: eventObjectRef((event.data.object ?? {}) as EventObject),
          createdAt: isoOf(event.created), live: event.livemode,
        };
      } catch {
        throw new BillingProviderError("bad_event");
      }
    },
  };
}

type StripeEnv = BillingEnv & {
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
  PORT?: string;
};

function siteOrigin(env: StripeEnv): string {
  if (env.VERCEL_ENV !== "production") return `http://localhost:${env.PORT || 3000}`;
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ?? "";
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new BillingProviderError("origin_missing");
  return `https://${host}`;
}

/** The provider from the server's settings. Makes no call. Throws when one is missing or a key is for the other mode. */
export function stripeProvider(env: StripeEnv = process.env): CheckoutProvider {
  const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  const mode = /^[sr]k_(live|test)_[A-Za-z0-9]+$/.exec(key)?.[1];
  if (!mode) throw new BillingProviderError("key_missing");
  if (!webhookSecret.startsWith("whsec_")) throw new BillingProviderError("webhook_secret_missing");
  const live = mode === "live";
  if (!acceptsProviderMode(live, env)) throw new BillingProviderError("key_mode");
  const client = new Stripe(key, { timeout: 8_000, maxNetworkRetries: 1, telemetry: false });
  return createStripeProvider({ client, webhookSecret, origin: siteOrigin(env), live });
}
