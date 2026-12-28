/** The Stripe provider, with the real client over a scripted transport: no key and no network. */
import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { BillingProviderError, KEY_IN_USE, createStripeProvider, stripeProvider } from "@/lib/server/billing/stripe";

const SECRET = "whsec_fixture";
const T = 2_000_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const DATE = new Date((T + 50) * 1000);
type Call = { method: string; path: string; query: URLSearchParams; body: URLSearchParams; idempotencyKey: string | null };
type Reply = object | ((call: Call) => object);
const refusal = (status: number, code: string, message = "refused") => ({ status, error: { type: "invalid_request_error", code, message } });

function setup(replies: Record<string, Reply>, live = false) {
  const calls: Call[] = [];
  const transport = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const call: Call = { method: init!.method!, path: url.pathname.replace("/v1/", ""), query: url.searchParams,
      body: new URLSearchParams(String(init?.body ?? "")), idempotencyKey: new Headers(init?.headers).get("idempotency-key") };
    calls.push(call);
    const reply = replies[`${call.method} ${call.path}`];
    if (!reply) throw new Error(`unexpected ${call.method} ${call.path}`);
    const body = (typeof reply === "function" ? reply(call) : reply) as { status?: unknown };
    const status = "error" in body ? Number(body.status) : 200;
    return new Response(JSON.stringify(body), { status, headers: { date: DATE.toUTCString(), "content-type": "application/json" } });
  });
  const client = new Stripe("sk_test_fixture", { maxNetworkRetries: 0, telemetry: false,
    httpClient: Stripe.createFetchHttpClient(transport as unknown as typeof fetch) });
  const provider = createStripeProvider({ client, webhookSecret: SECRET, origin: "https://app.test", live });
  return { client, provider, calls };
}
const listOf = (data: object[], has_more = false) => ({ object: "list", data, has_more });
const codeOf = async (work: Promise<unknown>) => {
  const e = await work.then(() => { throw new Error("expected a failure"); }, (x: unknown) => x);
  expect(e).toBeInstanceOf(BillingProviderError);
  return (e as BillingProviderError).code;
};

describe("checkout", () => {
  const input = { checkoutRef: "row-1", priceRef: "price_a", idempotencyKey: "checkout-row-1" };
  const session = { id: "cs_test_1", object: "checkout.session", status: "open", url: "https://pay.test/1" };

  it("sends the same request for the same input: our id, the price and our own return pages", async () => {
    const { provider, calls } = setup({ "POST checkout/sessions": session });
    for (let i = 0; i < 2; i += 1) expect(await provider.checkout(input)).toEqual({ sessionRef: "cs_test_1", url: "https://pay.test/1" });
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0].idempotencyKey).toBe("checkout-row-1");
    expect(Object.fromEntries(calls[0].body)).toEqual({
      mode: "subscription", "line_items[0][price]": "price_a", "line_items[0][quantity]": "1", client_reference_id: "row-1",
      "metadata[checkout_ref]": "row-1", "subscription_data[metadata][checkout_ref]": "row-1",
      success_url: "https://app.test/billing/return", cancel_url: "https://app.test/pricing",
    });
    await provider.checkout({ ...input, customerRef: "cus_1" });
    expect(calls[2].body.get("customer")).toBe("cus_1");
  });

  it("refuses an answer without a usable address", async () => {
    for (const bad of [{ ...session, url: null }, { ...session, url: "http://pay.test" }, { ...session, id: "cs_1),x" }]) {
      expect(await codeOf(setup({ "POST checkout/sessions": bad }).provider.checkout(input))).toBe("unreadable_session");
    }
  });

  it("says when the first call with the same key is still running", async () => {
    const { provider } = setup({ "POST checkout/sessions": refusal(409, "idempotency_key_in_use") });
    expect(await codeOf(provider.checkout(input))).toBe(KEY_IN_USE);
  });

  it("reads what became of a session, and closes one", async () => {
    const at = (status: string, url: string | null = null) => setup({
      "GET checkout/sessions/cs_1": { ...session, status, url },
      "POST checkout/sessions/cs_1/expire": status === "open" ? { ...session, status: "expired" } : refusal(400, "not_open"),
    }).provider;
    expect(await at("open", "https://pay.test/1").readCheckout("cs_1")).toEqual({ state: "open", url: "https://pay.test/1" });
    expect(await at("complete").readCheckout("cs_1")).toEqual({ state: "completed" });
    const paid = setup({ "GET checkout/sessions/cs_1": { ...session, status: "complete", url: null, subscription: "sub_1" } }).provider;
    expect(await paid.readCheckout("cs_1")).toEqual({ state: "completed", subscriptionRef: "sub_1" });
    expect(await at("open", "https://pay.test/1").closeCheckout("cs_1")).toBe("expired");
    expect(await at("complete").closeCheckout("cs_1")).toBe("completed");
    expect(await at("expired").closeCheckout("cs_1")).toBe("expired");
  });

  it("takes a test session for closed on a live server, and nothing the other way round", async () => {
    const live = setup({}, true);
    expect(await live.provider.closeCheckout("cs_test_1")).toBe("expired");
    expect(live.calls).toEqual([]);
    const test = setup({ "POST checkout/sessions/cs_live_1/expire": refusal(404, "resource_missing"), "GET checkout/sessions/cs_live_1": refusal(404, "resource_missing") });
    expect(await codeOf(test.provider.closeCheckout("cs_live_1"))).toBe("stripe_404_resource_missing");
  });

  it("never says closed for a session that is still open", async () => {
    const { provider } = setup({ "GET checkout/sessions/cs_1": session, "POST checkout/sessions/cs_1/expire": refusal(500, "api_error") });
    expect(await codeOf(provider.closeCheckout("cs_1"))).toBe("stripe_500_api_error");
  });

  it("keeps the provider's words out of the error", async () => {
    const { provider } = setup({ "POST checkout/sessions": refusal(400, "email_invalid", "marker-person@example.test") });
    const e = await provider.checkout(input).catch((x: unknown) => x) as Error;
    expect(e.message).toBe("Billing provider: stripe_400_email_invalid");
    expect(JSON.stringify([e, e.stack, e.cause])).not.toContain("marker-person");
  });
});

describe("prices", () => {
  const price = { id: "price_a", object: "price", active: true, livemode: false, billing_scheme: "per_unit", transform_quantity: null,
    currency: "usd", unit_amount: 123_456, recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } };
  const read = (o: object = {}) => setup({ "GET prices/price_a": { ...price, ...o } }).provider.price("price_a");

  it("reads the amount, currency and interval", async () => {
    expect(await read()).toEqual({ amountMinor: 123_456, currency: "USD", interval: "month", intervalCount: 3 });
  });

  it.each([{ active: false }, { livemode: true }, { recurring: null }, { unit_amount: null }, { billing_scheme: "tiered" },
    { transform_quantity: { divide_by: 10, round: "up" } }, { recurring: { ...price.recurring, usage_type: "metered" } }, { recurring: { ...price.recurring, interval: "decade" } },
  ])("refuses a price that does not say what a member pays: %j", async (change) => {
    expect(await codeOf(read(change))).toBe("unreadable_price");
  });
});

describe("subscriptions", () => {
  const sub = (o: object = {}) => ({
    id: "sub_1", object: "subscription", customer: "cus_1", status: "active", livemode: false, start_date: T - 100, ended_at: null,
    cancel_at: null, cancel_at_period_end: false, metadata: { checkout_ref: "row-1" },
    items: listOf([{ id: "si_1", price: { id: "price_a" }, current_period_start: T, current_period_end: T + 1000 }]), ...o,
  });
  const read = (o: object = {}) => setup({ "GET subscriptions/sub_1": sub(o) }).provider.retrieve("sub_1");

  it("reads one, with the provider's own time", async () => {
    expect(await read()).toEqual({
      ref: "sub_1", customerRef: "cus_1", priceRef: "price_a", checkoutRef: "row-1", status: "active", paidThrough: iso(T + 1000),
      cancelAtPeriodEnd: false, startedAt: iso(T - 100), endedAt: null, providerTime: DATE.toISOString(), live: false,
    });
    expect((await read({ metadata: {} })).checkoutRef).toBeNull();
  });

  it.each([["trialing", iso(T + 1000)], ["past_due", iso(T)], ["unpaid", null], ["incomplete", null], ["paused", null]])(
    "counts only paid time while it is %s", async (status, paidThrough) => {
      expect((await read({ status })).paidThrough).toBe(paidThrough);
    });

  it("reads both ways of ending at the end of the period, and an ended one", async () => {
    expect((await read({ cancel_at_period_end: true })).cancelAtPeriodEnd).toBe(true);
    expect((await read({ cancel_at: T + 1000 })).cancelAtPeriodEnd).toBe(true);
    expect(await read({ status: "canceled", ended_at: T + 5, cancel_at: T + 5 }))
      .toMatchObject({ endedAt: iso(T + 5), paidThrough: iso(T + 5), cancelAtPeriodEnd: false });
  });

  it("cancels once, and returns one that has already ended as it is", async () => {
    let ended = false;
    const { provider, calls } = setup({
      "GET subscriptions/sub_1": () => sub(ended ? { status: "canceled", ended_at: T + 5 } : {}),
      "DELETE subscriptions/sub_1": () => { ended = true; return sub({ status: "canceled", ended_at: T + 5 }); },
    });
    const done = await provider.cancel("sub_1", "close-1");
    expect(done).toMatchObject({ status: "canceled", endedAt: iso(T + 5) });
    expect(await provider.cancel("sub_1", "close-1")).toEqual(done);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.idempotencyKey)).toEqual(["close-1"]);
  });

  it("does not report a cancel that failed as done, unless another caller ended it", async () => {
    let ended = false;
    const { provider } = setup({
      "GET subscriptions/sub_1": () => sub(ended ? { status: "canceled", ended_at: T + 5 } : {}),
      "DELETE subscriptions/sub_1": () => refusal(404, "resource_missing"),
    });
    expect(await codeOf(provider.cancel("sub_1", "k"))).toBe("stripe_404_resource_missing");
    const racing = provider.cancel("sub_1", "k");
    await Promise.resolve();
    ended = true;
    expect((await racing).endedAt).toBe(iso(T + 5));
  });

  it("opens the customer page with our own return address", async () => {
    const { provider, calls } = setup({ "POST billing_portal/sessions": { url: "https://pay.test/portal" } });
    expect(await provider.portal("cus_1")).toEqual({ url: "https://pay.test/portal" });
    expect(Object.fromEntries(calls[0].body)).toEqual({ customer: "cus_1", return_url: "https://app.test/settings" });
  });
});

describe("the current payment", () => {
  const of = (payment: object | null, latest: string | null = "in_1") => setup({
    "GET subscriptions/sub_1": { id: "sub_1", object: "subscription", latest_invoice: latest },
    "GET invoice_payments": listOf(payment === null ? [] : [{ id: "inpay_1", object: "invoice_payment", payment }]),
  });

  it("is the charge that paid the newest invoice", async () => {
    const { provider, calls } = of({ type: "payment_intent", payment_intent: { id: "pi_1", object: "payment_intent", latest_charge: "ch_1" } });
    expect(await provider.currentPayment("sub_1")).toBe("ch_1");
    expect([calls[1].query.get("invoice"), calls[1].query.get("status")]).toEqual(["in_1", "paid"]);
    expect(await of({ type: "charge", charge: "ch_2" }).provider.currentPayment("sub_1")).toBe("ch_2");
  });

  it("is null while there is no invoice or no successful payment", async () => {
    expect(await of(null).provider.currentPayment("sub_1")).toBeNull();
    expect(await of(null, null).provider.currentPayment("sub_1")).toBeNull();
  });
});

describe("money movements", () => {
  const charge = { id: "ch_1", object: "charge", customer: "cus_1", payment_intent: "pi_1", balance_transaction: "txn_1" };
  const refund = { id: "re_1", object: "refund", charge: "ch_1", balance_transaction: "txn_2", failure_balance_transaction: null };
  const dispute = { id: "du_1", object: "dispute", charge: "ch_1", balance_transactions: [{ id: "txn_3" }] };
  const tx = (id: string, category: string, amount: number, fee: number, source: object | null) => ({
    id, object: "balance_transaction", reporting_category: category, amount, fee, net: amount - fee, currency: "usd",
    created: T, available_on: T + 100, status: "available", source });
  const TX: Record<string, object> = {
    txn_1: tx("txn_1", "charge", 1080, 61, charge), txn_2: tx("txn_2", "refund", -540, 0, refund),
    txn_3: tx("txn_3", "dispute", -1080, 1500, dispute), txn_4: tx("txn_4", "payout", -1019, 0, { id: "po_1", object: "payout" }),
    txn_5: tx("txn_5", "something_new", 7, 0, null), txn_6: tx("txn_6", "payout_reversal", 1019, 0, { id: "po_1", object: "payout" }),
  };
  const invoice = { id: "in_1", object: "invoice", total: 1080, total_taxes: [{ amount: 80 }], parent: { subscription_details: { subscription: "sub_1" } } };
  const common: Record<string, Reply> = {
    ...Object.fromEntries(Object.entries(TX).map(([id, value]) => [`GET balance_transactions/${id}`, value])),
    "GET charges/ch_1": charge, "GET refunds/re_1": refund, "GET disputes/du_1": dispute,
    "GET refunds": listOf([refund]), "GET disputes": listOf([dispute]), "GET invoice_payments": listOf([{ id: "inpay_1", invoice }]),
  };

  it("gives a charge with its refund and dispute, signed, with customer, subscription and tax", async () => {
    const { movements, nextCursor } = await setup(common).provider.movements({ objectRef: "ch_1" });
    const shared = { chargeRef: "ch_1", customerRef: "cus_1", subscriptionRef: "sub_1", currency: "USD", occurredAt: iso(T), availableAt: iso(T + 100),
      status: "available", payoutRef: null, live: false };
    expect(nextCursor).toBeNull();
    expect(movements).toEqual([
      { ...shared, ref: "txn_1", kind: "charge", sourceRef: "ch_1", grossMinor: 1080, feeMinor: -61, taxMinor: 80, netMinor: 1019 },
      { ...shared, ref: "txn_2", kind: "refund", sourceRef: "re_1", grossMinor: -540, feeMinor: 0, taxMinor: -40, netMinor: -540 },
      { ...shared, ref: "txn_3", kind: "dispute", sourceRef: "du_1", grossMinor: -1080, feeMinor: -1500, taxMinor: 0, netMinor: -2580 },
    ]);
  });

  it.each([["re_1", ["txn_2"]], ["du_1", ["txn_3"]], ["sub_1", []], ["none", []]])("reads what stands behind %s", async (objectRef, refs) => {
    expect((await setup(common).provider.movements({ objectRef })).movements.map((m) => m.ref)).toEqual(refs);
  });

  it("reads a period page by page and drops no unknown kind", async () => {
    const { provider, calls } = setup({ ...common, "GET balance_transactions": (c: Call) =>
      (c.query.get("starting_after") ? listOf([TX.txn_5]) : listOf([TX.txn_4], true)) });
    const query = { from: iso(T), to: iso(T + 10) };
    const first = await provider.movements(query);
    expect(first).toMatchObject({ nextCursor: "txn_4", movements: [{ kind: "payout", payoutRef: "po_1", customerRef: null }] });
    const second = await provider.movements(query, first.nextCursor!);
    expect(second).toMatchObject({ nextCursor: null, movements: [{ ref: "txn_5", kind: "adjustment", sourceRef: null, chargeRef: null }] });
    expect([calls[0].query.get("created[gte]"), calls[0].query.get("created[lt]")]).toEqual([String(T), String(T + 10)]);
    expect(await codeOf(provider.movements({ from: "soon", to: "later" }))).toBe("invalid_period");
  });

  it("names the payout on everything it carried, and adds its failure", async () => {
    const payout = { id: "po_1", object: "payout", automatic: true, balance_transaction: "txn_4", failure_balance_transaction: "txn_6" };
    const at = (o: object) => setup({ ...common, "GET payouts/po_1": { ...payout, ...o },
      "GET balance_transactions": listOf([TX.txn_1, TX.txn_4]) }).provider.movements({ objectRef: "po_1" });
    const carried = (await at({})).movements;
    expect(carried.map((m) => [m.ref, m.payoutRef])).toEqual([["txn_1", "po_1"], ["txn_4", "po_1"], ["txn_6", "po_1"]]);
    expect((await at({ automatic: false })).movements.map((m) => m.ref)).toEqual(["txn_4", "txn_6"]);
  });
});

describe("events", () => {
  const { client, provider, calls } = setup({});
  const event = (object: object, type = "customer.subscription.updated") =>
    JSON.stringify({ id: "evt_1", object: "event", type, created: T, livemode: false, data: { object } });
  const sign = (payload: string, secret = SECRET, timestamp?: number) =>
    client.webhooks.generateTestHeaderString({ payload, secret, ...(timestamp ? { timestamp } : {}) });
  const verify = (payload: string, signature = sign(payload)) => provider.verifyEvent(new TextEncoder().encode(payload), signature);

  it("reduces a signed event to what can be read again, without a call", () => {
    expect(verify(event({ id: "sub_1", object: "subscription", customer_email: "marker" }))).toEqual({
      ref: "evt_1", type: "customer.subscription.updated", objectRef: "sub_1", createdAt: iso(T), live: false });
    expect(calls).toEqual([]);
  });

  it.each<[string, object, string]>([
    ["the subscription of a checkout", { id: "cs_1", object: "checkout.session", subscription: "sub_1" }, "sub_1"],
    ["a checkout without one", { id: "cs_1", object: "checkout.session", subscription: null }, "cs_1"],
    ["the subscription of an invoice", { id: "in_1", object: "invoice", parent: { subscription_details: { subscription: "sub_1" } } }, "sub_1"],
    ["an invoice without one", { id: "in_1", object: "invoice", parent: null }, "in_1"],
    ["a charge", { id: "ch_1", object: "charge" }, "ch_1"],
    ["an object without an id", { object: "balance" }, "none"],
  ])("names %s", (_, object, ref) => {
    expect(verify(event(object)).objectRef).toBe(ref);
  });

  it("refuses a changed body, another secret, an old signature and none", () => {
    const body = event({ id: "sub_1" });
    for (const [payload, signature] of [[body.replace("sub_1", "sub_2"), sign(body)], [body, sign(body, "whsec_other")],
      [body, sign(body, SECRET, Math.floor(Date.now() / 1000) - 3_600)], [body, ""]]) {
      expect(() => verify(payload, signature)).toThrow(new BillingProviderError("bad_event"));
    }
  });
});

describe("the provider from the server settings", () => {
  const env = { STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: SECRET };
  const live = { STRIPE_SECRET_KEY: "rk_live_fixture", STRIPE_WEBHOOK_SECRET: SECRET, VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "app.test" };

  it("takes a test key in development and a live key in production only", () => {
    expect(() => stripeProvider(env)).not.toThrow();
    expect(() => stripeProvider(live)).not.toThrow();
    for (const wrong of [{ ...live, VERCEL_ENV: "development" }, { ...env, VERCEL_ENV: "production" }, { ...env, VERCEL_ENV: "preview" }]) {
      expect(() => stripeProvider(wrong)).toThrow("key_mode");
    }
  });

  it("refuses missing settings", () => {
    expect(() => stripeProvider({})).toThrow("key_missing");
    expect(() => stripeProvider({ ...env, STRIPE_WEBHOOK_SECRET: "" })).toThrow("webhook_secret_missing");
    expect(() => stripeProvider({ ...live, VERCEL_PROJECT_PRODUCTION_URL: undefined })).toThrow("origin_missing");
  });
});

describe("the only payment that can go back", () => {
  const charge = { id: "ch_1", object: "charge", status: "succeeded", livemode: false, paid: true, captured: true, amount: 999, amount_captured: 999,
    amount_refunded: 0, refunded: false, disputed: false, currency: "usd", customer: "cus_1", payment_intent: "pi_1" };
  const sub = { id: "sub_1", object: "subscription", status: "active", livemode: false, ended_at: null, cancel_at: null as number | null, cancel_at_period_end: true,
    items: { data: [{ current_period_end: T }] } };
  const paidFor = (subscription: string | null) => listOf([{ id: "inpay_1", invoice: { id: "in_1", object: "invoice", total: 999, parent: { subscription_details: { subscription } } } }]);
  const ask = (charges: object[] = [charge], subs: object[] = [sub], payments: object = paidFor("sub_1")) => setup({
    "GET charges": listOf(charges), "GET subscriptions": listOf(subs), "GET invoice_payments": payments });

  it("is named with its own amount, after a look at every subscription", async () => {
    const { provider, calls } = ask([charge, { ...charge, id: "ch_0", status: "failed", paid: false }]);
    expect(await provider.refundable("cus_1")).toEqual({ chargeRef: "ch_1", amountMinor: 999, currency: "USD" });
    expect(calls.map((c) => [c.path, c.query.get("customer"), c.query.get("status")])).toEqual([
      ["subscriptions", "cus_1", "all"], ["charges", "cus_1", null], ["invoice_payments", null, null]]);
  });

  it.each<[string, object]>([["has ended", { cancel_at_period_end: false, ended_at: T }], ["was never paid", { cancel_at_period_end: false, status: "incomplete_expired" }],
    ["ends on a day in this period", { cancel_at_period_end: false, cancel_at: T }]])("counts a subscription that %s", async (_, change) => {
    expect(await ask([charge], [{ ...sub, ...change }]).provider.refundable("cus_1")).not.toBeNull();
  });

  it.each<[string, object[], object[], object?]>([
    ["there is no payment", [], [sub]],
    ["there are two", [charge, { ...charge, id: "ch_2" }], [sub]],
    ["a second one is on its way", [charge, { ...charge, id: "ch_2", status: "pending" }], [sub]],
    ["it is on its way", [{ ...charge, status: "pending" }], [sub]],
    ["a part of it was collected", [{ ...charge, amount_captured: 500 }], [sub]],
    ["it is only reserved", [{ ...charge, captured: false }], [sub]],
    ["a part of it went back", [{ ...charge, amount_refunded: 1 }], [sub]],
    ["it is disputed", [{ ...charge, disputed: true }], [sub]],
    ["it is of the other mode", [{ ...charge, livemode: true }], [sub]],
    ["the subscription goes on", [charge], [{ ...sub, cancel_at_period_end: false }]],
    ["a second subscription goes on", [charge], [sub, { ...sub, id: "sub_2", cancel_at_period_end: false }]],
    ["the subscription ends after another renewal", [charge], [{ ...sub, cancel_at_period_end: false, cancel_at: T + 1 }]],
    ["the subscription is of the other mode", [charge], [{ ...sub, livemode: true }]],
    ["there is no subscription", [charge], []],
    ["it paid for something else", [charge], [sub], paidFor(null)],
    ["it paid for the subscription of another customer", [charge], [sub], paidFor("sub_9")],
    ["it has no invoice", [charge], [sub], listOf([])],
    ["it has no payment intent", [{ ...charge, payment_intent: null }], [sub]],
  ])("is null when %s", async (_, charges, subs, payments) => {
    expect(await ask(charges, subs, payments).provider.refundable("cus_1")).toBeNull();
  });

  it("reads past the first page and reports a failure as one", async () => {
    const pages = setup({ "GET charges": (call) => call.query.get("starting_after") ? listOf([{ ...charge, id: "ch_2" }]) : listOf([charge], true), "GET subscriptions": listOf([sub]) });
    expect(await pages.provider.refundable("cus_1")).toBeNull();
    expect(await codeOf(setup({ "GET charges": refusal(500, "api_error"), "GET subscriptions": listOf([sub]) }).provider.refundable("cus_1"))).toMatch(/^stripe_500/);
  });
});
