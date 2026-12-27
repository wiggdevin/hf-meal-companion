/** What a provider state means for access. Pure rules, no database. */
import { describe, expect, it } from "vitest";
import type { ProviderSubscription } from "@/lib/billing/contracts";
import { GRACE_MS, RENEWAL_SLACK_MS, transition } from "@/lib/server/billing/transition";

const [START, END] = ["2040-01-01T00:00:00.000Z", "2040-02-01T00:00:00.000Z"];
const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const HOUR = 60 * 60_000;
const sub = (over: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
  ref: "sub_1", customerRef: "cus_1", priceRef: "price_1", checkoutRef: null, status: "active", paidThrough: END,
  cancelAtPeriodEnd: false, startedAt: START, endedAt: null, providerTime: START, live: false, ...over,
});
const nothing = { paymentFailedAt: null, graceUntil: null, accessUntil: null };

describe("a running subscription", () => {
  it("gives access a little past the paid period, and exactly to its end when it will not renew", () => {
    for (const status of ["active", "trialing"]) {
      expect(transition(sub({ status }), null)).toEqual({ ...nothing, state: "active", accessUntil: plus(END, RENEWAL_SLACK_MS) });
    }
    expect(transition(sub({ cancelAtPeriodEnd: true }), null)).toEqual({ ...nothing, state: "active", accessUntil: END });
  });

  it("forgets an earlier failure once a payment went through", () => {
    expect(transition(sub(), START)).toMatchObject({ state: "active", paymentFailedAt: null, graceUntil: null });
  });

  it("gives no access while its payment went back", () => {
    expect(transition(sub(), null, true)).toEqual({ ...nothing, state: "suspended" });
    expect(transition(sub({ status: "past_due", paidThrough: START }), null, true)).toMatchObject({ state: "suspended", accessUntil: null });
  });
});

describe("a failed payment", () => {
  const failing = (at: string, over: Partial<ProviderSubscription> = {}) =>
    sub({ status: "past_due", paidThrough: END, providerTime: at, ...over });
  const failedAt = plus(END, HOUR);
  const graceUntil = plus(failedAt, GRACE_MS);

  it("starts one grace period that later tries do not extend", () => {
    const first = transition(failing(failedAt), null);
    expect(first).toEqual({ state: "grace", paymentFailedAt: failedAt, graceUntil, accessUntil: graceUntil });
    expect(transition(failing(plus(failedAt, 3 * 24 * HOUR)), first.paymentFailedAt)).toEqual(first);
  });

  it("reads a stored time in the database's own notation", () => {
    expect(transition(failing(plus(failedAt, HOUR)), failedAt.replace(".000Z", "+00:00")).paymentFailedAt).toBe(failedAt);
  });

  it("ends access at the end of the grace period, or when the provider gives up", () => {
    const over = { state: "suspended", paymentFailedAt: failedAt, graceUntil, accessUntil: null };
    expect(transition(failing(plus(graceUntil, -1000)), failedAt).state).toBe("grace");
    expect(transition(failing(graceUntil), failedAt)).toEqual(over);
    expect(transition(failing(plus(failedAt, HOUR), { status: "unpaid" }), failedAt)).toEqual(over);
  });

  it("starts a new grace period when a period was paid since the last failure", () => {
    const next = plus(END, 30 * 24 * HOUR);
    const state = transition(failing(plus(next, HOUR), { paidThrough: next }), failedAt);
    expect([state.state, state.paymentFailedAt]).toEqual(["grace", plus(next, HOUR)]);
  });
});

describe("no access", () => {
  it("for every other known state", () => {
    const states = { paused: "suspended", incomplete: "pending", canceled: "expired", incomplete_expired: "expired" };
    for (const [status, state] of Object.entries(states)) expect(transition(sub({ status }), null)).toEqual({ ...nothing, state });
  });

  it("once it ended, whatever the status says", () => {
    expect(transition(sub({ endedAt: START }), null)).toEqual({ ...nothing, state: "expired" });
  });

  it("is decided for no state that cannot be read", () => {
    expect(() => transition(sub({ status: "marker-value" }), null)).toThrow("unreadable status");
    expect(() => transition(sub({ status: "marker-value" }), null)).not.toThrow(/marker/);
    expect(() => transition(sub({ paidThrough: null }), null)).toThrow("unreadable period");
  });
});
