/**
 * A pretend Stripe that remembers: customers, subscriptions, invoices, charges, refunds and events, behind the
 * real client and the real provider code. Only the network is replaced. A path it does not know is an error,
 * so a new call in the app has to be added here before a journey can pass.
 */
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { createStripeProvider } from "@/lib/server/billing/stripe";

type Obj = Record<string, unknown> & { id: string };
type Item = { price: { id: string }; current_period_start: number; current_period_end: number };
type Subscription = Obj & {
  customer: string; status: string; items: { data: Item[] }; metadata: Record<string, string>; latest_invoice: string;
  cancel_at_period_end: boolean; ended_at: number | null;
};
type Session = Obj & { status: string; url: string | null; customer: string | null; subscription: string | null; metadata: Record<string, string> };
type Payment = { invoice: string; intent: string; charge: string; status: "paid" | "open" };
type Movement = Obj & { amount: number; fee: number; net: number; created: number; source: string };
export type FakeEvent = Obj & { type: string; data: { object: Obj } };

/** What the provider knows about the buyer and this server must never keep, send or log. */
export const BUYER = { name: "Marker Person", email: "marker-person@example.test" };
export const DAY = 24 * 60 * 60;
const MONTH = 30 * DAY;
const AMOUNT = 1000;
const FEE = 50;

class Refused extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }

export function fakeStripe(priceRef: string) {
  const sessions = new Map<string, Session>();
  const customers = new Map<string, Obj>();
  const subscriptions = new Map<string, Subscription>();
  const invoices = new Map<string, Obj>();
  const charges = new Map<string, Obj>();
  const refunds = new Map<string, Obj>();
  const movements = new Map<string, Movement>();
  const payments: Payment[] = [];
  const events: FakeEvent[] = [];
  const answers = new Map<string, unknown>();
  const requests: string[] = [];
  const fake = { now: Math.floor(Date.now() / 1000), down: false };

  const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "")}`;
  const list = (data: unknown[]) => ({ object: "list", data, has_more: false });
  function get<T>(from: Map<string, T>, ref: string | null | undefined): T {
    const found = from.get(ref ?? "");
    if (!found) throw new Refused(404, "resource_missing");
    return found;
  }
  /** A copy, because an event shows its object as it was then. */
  const emit = (type: string, object: Obj) => {
    events.push(structuredClone({ id: id("evt"), object: "event", type, livemode: false, created: fake.now, data: { object } }));
  };
  const move = (category: string, source: string, amount: number, fee: number): string => {
    const ref = id("txn");
    movements.set(ref, { id: ref, object: "balance_transaction", reporting_category: category, status: "available", amount, fee,
      net: amount - fee, currency: "usd", created: fake.now, available_on: fake.now + 2 * DAY, source });
    return ref;
  };

  function bill(sub: Subscription): void {
    const invoice = id("in");
    invoices.set(invoice, { id: invoice, object: "invoice", customer: sub.customer, customer_email: BUYER.email, customer_name: BUYER.name,
      total: AMOUNT, total_taxes: [], status: "open", parent: { subscription_details: { subscription: sub.id } } });
    sub.latest_invoice = invoice;
  }
  /** One try to collect the newest invoice. */
  function collect(sub: Subscription, works: boolean): void {
    const [charge, intent] = [id("ch"), id("pi")];
    const invoice = get(invoices, sub.latest_invoice);
    charges.set(charge, { id: charge, object: "charge", customer: sub.customer, payment_intent: intent, amount: AMOUNT, currency: "usd",
      livemode: false, paid: works, captured: works, amount_captured: works ? AMOUNT : 0, amount_refunded: 0, refunded: false, disputed: false,
      status: works ? "succeeded" : "failed", billing_details: BUYER, balance_transaction: works ? move("charge", charge, AMOUNT, FEE) : null });
    payments.push({ invoice: invoice.id, intent, charge, status: works ? "paid" : "open" });
    invoice.status = works ? "paid" : "open";
    sub.status = works ? "active" : "past_due";
    emit(works ? "charge.succeeded" : "charge.failed", get(charges, charge));
    emit(works ? "invoice.paid" : "invoice.payment_failed", invoice);
  }
  function subscribe(customer: string, metadata: Record<string, string>): Subscription {
    const ref = id("sub");
    const sub: Subscription = { id: ref, object: "subscription", customer, status: "active", livemode: false, metadata, latest_invoice: "",
      items: { data: [{ price: { id: priceRef }, current_period_start: fake.now, current_period_end: fake.now + MONTH }] },
      start_date: fake.now, ended_at: null, cancel_at: null, cancel_at_period_end: false };
    subscriptions.set(ref, sub);
    bill(sub);
    // The payment is reported before the subscription it belongs to, as the real one may do.
    collect(sub, true);
    emit("customer.subscription.created", sub);
    return sub;
  }
  const newCustomer = (): string => {
    const ref = id("cus");
    customers.set(ref, { id: ref, object: "customer", ...BUYER });
    return ref;
  };
  function end(sub: Subscription): void {
    Object.assign(sub, { status: "canceled", ended_at: fake.now });
    emit("customer.subscription.deleted", sub);
  }

  const invoicePayment = (p: Payment) => ({ id: `inpay_${p.intent}`, status: p.status, invoice: get(invoices, p.invoice),
    payment: { type: "payment_intent", payment_intent: { id: p.intent, latest_charge: p.charge } } });
  const withSource = (tx: Movement) => ({ ...tx, source: charges.get(tx.source) ?? get(refunds, tx.source) });
  const flat = (body: URLSearchParams, name: string) => Object.fromEntries([...body].flatMap(([key, value]) =>
    (key.startsWith(`${name}[`) ? [[key.slice(name.length + 1, -1), value]] : [])));

  function answer(method: string, path: string, query: URLSearchParams, body: URLSearchParams): unknown {
    const [kind, ref, action] = path.replace("checkout/sessions", "sessions").split("/");
    switch (`${method} ${kind}${ref ? "/:id" : ""}${action ? `/${action}` : ""}`) {
      case "GET prices/:id":
        if (ref !== priceRef) throw new Refused(404, "resource_missing");
        return { id: ref, object: "price", active: true, livemode: false, type: "recurring", unit_amount: AMOUNT, currency: "usd",
          billing_scheme: "per_unit", transform_quantity: null, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };
      case "POST sessions": {
        if (body.get("line_items[0][price]") !== priceRef) throw new Refused(400, "resource_missing");
        const session: Session = { id: id("cs_test"), object: "checkout.session", status: "open", url: "https://pay.test/",
          customer: body.get("customer"), subscription: null, metadata: flat(body, "metadata") };
        session.url += session.id;
        sessions.set(session.id, session);
        return session;
      }
      case "GET sessions/:id": return get(sessions, ref);
      case "POST sessions/:id/expire": {
        const session = get(sessions, ref);
        if (session.status !== "open") throw new Refused(400, "not_open");
        Object.assign(session, { status: "expired", url: null });
        emit("checkout.session.expired", session);
        return session;
      }
      case "POST customers": return get(customers, newCustomer());
      case "DELETE customers/:id": {
        const { id: customer } = get(customers, ref);
        for (const sub of subscriptions.values()) if (sub.customer === customer && sub.ended_at === null) end(sub);
        return { id: customer, object: "customer", deleted: true };
      }
      case "POST billing_portal/:id":
        if (ref !== "sessions") throw new Refused(404, "resource_missing");
        return { id: id("bps"), object: "billing_portal.session", url: `https://billing.test/${get(customers, body.get("customer")).id}` };
      case "POST subscriptions":
        if (body.get("items[0][price]") !== priceRef) throw new Refused(400, "resource_missing");
        return subscribe(get(customers, body.get("customer")).id, flat(body, "metadata"));
      case "GET subscriptions": {
        if (query.get("status") !== "all") throw new Error("an ended subscription would be left out");
        return list([...subscriptions.values()].filter((s) => s.customer === query.get("customer")));
      }
      case "GET subscriptions/:id": return get(subscriptions, ref);
      case "POST subscriptions/:id": {
        const sub = get(subscriptions, ref);
        sub.cancel_at_period_end = body.get("cancel_at_period_end") === "true";
        emit("customer.subscription.updated", sub);
        return sub;
      }
      case "DELETE subscriptions/:id": {
        const sub = get(subscriptions, ref);
        if (sub.ended_at !== null) throw new Refused(404, "resource_missing");
        end(sub);
        return sub;
      }
      case "GET invoice_payments": {
        const [intent, invoice, status] = [query.get("payment[payment_intent]"), query.get("invoice"), query.get("status")];
        return list(payments.filter((p) => (intent === null || p.intent === intent) && (invoice === null || p.invoice === invoice)
          && (status === null || p.status === status)).map(invoicePayment));
      }
      case "GET charges": return list([...charges.values()].filter((c) => c.customer === query.get("customer")));
      case "GET charges/:id": return get(charges, ref);
      case "GET refunds": return list([...refunds.values()].filter((r) => r.charge === query.get("charge")));
      case "GET refunds/:id": return get(refunds, ref);
      case "GET disputes": return list([]);
      case "GET balance_transactions/:id": return withSource(get(movements, ref));
      case "GET balance_transactions":
        return list([...movements.values()].filter((m) => m.created >= Number(query.get("created[gte]") ?? 0)
          && m.created < Number(query.get("created[lt]") ?? Infinity)).map(withSource));
      case "GET events": return list(events.filter((e) => Number(e.created) >= Number(query.get("created[gte]") ?? 0)));
      default: throw new Error(`the pretend provider does not know ${method} ${path}`);
    }
  }

  const transport = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const [method, text] = [init?.method ?? "GET", String(init?.body ?? "")];
    requests.push(`${method} ${url.pathname}${url.search} ${text}`);
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body),
      { status, headers: { date: new Date(fake.now * 1000).toUTCString(), "content-type": "application/json" } });
    try {
      if (fake.down) throw new Refused(500, "api_error");
      const key = new Headers(init?.headers).get("idempotency-key");
      const known = key === null ? undefined : answers.get(key);
      if (known) return reply(200, known);
      const body = structuredClone(answer(method, url.pathname.replace("/v1/", ""), url.searchParams, new URLSearchParams(text)));
      if (key !== null) answers.set(key, body);
      return reply(200, body);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return reply(e.status, { error: { type: "invalid_request_error", code: e.code, message: `refused for ${BUYER.email}` } });
    }
  };
  const client = new Stripe("sk_test_fixture", { maxNetworkRetries: 0, telemetry: false,
    httpClient: Stripe.createFetchHttpClient(transport as unknown as typeof fetch) });
  const webhookSecret = `whsec_${randomUUID()}`;
  const latest = (sub: string): Payment => payments.findLast((p) => p.invoice === get(subscriptions, sub).latest_invoice)!;

  return Object.assign(fake, {
    client, webhookSecret, events, requests, movements,
    provider: createStripeProvider({ client, webhookSecret, origin: "https://app.test", live: false }),
    /** The headers and body the provider sends for an event. */
    signed(event: FakeEvent, secret = webhookSecret): RequestInit {
      const payload = JSON.stringify(event);
      return { method: "POST", body: payload, headers: { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload, secret }) } };
    },
    pass(seconds: number) { fake.now += seconds; },
    /** Somebody pays on the page behind `url`. Returns the new subscription. */
    pay(url: string): string {
      const session = [...sessions.values()].find((s) => s.url === url);
      if (session?.status !== "open") throw new Error("nobody can pay on this page");
      const sub = subscribe(session.customer ?? newCustomer(), session.metadata);
      Object.assign(session, { status: "complete", url: null, customer: sub.customer, subscription: sub.id });
      emit("checkout.session.completed", { ...session, customer_details: BUYER });
      return sub.id;
    },
    /** The next period begins and is charged. */
    renew(ref: string, works: boolean) {
      const sub = get(subscriptions, ref);
      const [item] = sub.items.data;
      Object.assign(item, { current_period_start: item.current_period_end, current_period_end: item.current_period_end + MONTH });
      bill(sub);
      collect(sub, works);
      emit("customer.subscription.updated", sub);
    },
    /** Another try for the open invoice. */
    retry(ref: string, works: boolean) {
      collect(get(subscriptions, ref), works);
      emit("customer.subscription.updated", get(subscriptions, ref));
    },
    refund(ref: string) {
      const { charge } = latest(ref);
      const refund = id("re");
      refunds.set(refund, { id: refund, object: "refund", charge, amount: AMOUNT, balance_transaction: move("refund", refund, -AMOUNT, 0) });
      Object.assign(get(charges, charge), { amount_refunded: AMOUNT, refunded: true });
      emit("refund.updated", get(refunds, refund));
      emit("charge.refunded", get(charges, charge));
    },
    /** Somebody cancels on the billing page behind `url`. */
    cancelOn(url: string) {
      const sub = [...subscriptions.values()].find((s) => s.ended_at === null && url === `https://billing.test/${s.customer}`);
      if (!sub) throw new Error("this page has nothing to cancel");
      sub.cancel_at_period_end = true;
      emit("customer.subscription.updated", sub);
    },
    /** The subscription ends now: the paid period is over, or the provider ended it. */
    finish: (ref: string) => end(get(subscriptions, ref)),
    /** The subscriptions that can still charge somebody. */
    running: () => [...subscriptions.values()].filter((s) => s.ended_at === null).map((s) => s.id),
    periodEnd: (ref: string): number => get(subscriptions, ref).items.data[0].current_period_end,
  });
}
