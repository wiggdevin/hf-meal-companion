/** From payment events to access, on the migrated schema (local database only). The provider is a fake. */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderMovement, ProviderSubscription } from "@/lib/billing/contracts";
import { hasPaidFeature, readMembership } from "@/lib/server/billing/entitlements";
import { handleBillingEvent, type SyncDeps } from "@/lib/server/billing/sync";
import { GRACE_MS, RENEWAL_SLACK_MS } from "@/lib/server/billing/transition";
import { HAS_BRANCH, HAS_DB, adminClient, runSql } from "../helpers/supabase";
import { makeQueryBuilder } from "../server/_helpers";

const DAY = 24 * 60 * 60_000;
const T0 = Date.parse("2040-01-01T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const [END1, END2] = [T0 + 31 * DAY, T0 + 60 * DAY];
const PRICE = "price_sync1";
const FEATURE = "advanced_reports";

type State = {
  ref: string; customerRef: string; now: number; cancels: string[];
  sessions: Map<string, "open" | "completed" | "expired">; money: Map<string, ProviderMovement[]>;
  sub: Omit<ProviderSubscription, "providerTime">;
  /** The payment of the newest invoice. Null while that one is not paid. */
  current: string | null;
  /** Runs once, after the provider answered and before the caller has the answer. */
  afterRead: (() => Promise<unknown>) | null;
  pay(charge: string, at: number, amount?: number): string;
  /** Money that goes back (or returns) for a charge. The object of its own names only its own movement. */
  moves(kind: "refund" | "dispute", charge: string, object: string, at: number, amount: number): string;
  movement(kind: ProviderMovement["kind"], source: string, at: number, gross: number, chargeRef: string): ProviderMovement;
  provider: SyncDeps["provider"];
};
/** The provider: one subscription and its money, as they are now. Tests change them and then send events. */
function world(checkoutRef: string | null): State {
  const id = randomUUID().replaceAll("-", "");
  const [ref, customerRef] = [`sub_${id}`, `cus_${id}`];
  const w: State = {
    ref, customerRef, now: T0, cancels: [] as string[], sessions: new Map(), money: new Map(),
    sub: { ref, customerRef, checkoutRef, priceRef: PRICE, status: "active", paidThrough: iso(END1), cancelAtPeriodEnd: false,
      startedAt: iso(T0), endedAt: null, live: false },
    afterRead: null, current: null,
    pay(charge, at, amount = 1000) {
      w.current = charge;
      w.money.set(charge, [w.movement("charge", charge, at, amount, charge)]);
      return charge;
    },
    moves(kind, charge, object, at, amount) {
      const m = w.movement(kind, object, at, amount, charge);
      w.money.get(charge)!.push(m);
      w.money.set(object, [...(w.money.get(object) ?? []), m]);
      return object;
    },
    movement: (kind, source, at, gross, chargeRef) => ({
      ref: `txn_${randomUUID()}`, kind, status: "available", customerRef, subscriptionRef: ref, sourceRef: source, chargeRef,
      grossMinor: gross, feeMinor: 0, taxMinor: 0, netMinor: gross, currency: "USD", occurredAt: iso(at), availableAt: iso(at),
      payoutRef: null, live: false,
    }),
    provider: {
      async retrieve() {
        const answer = { ...w.sub, providerTime: iso(w.now) };
        const hook = w.afterRead;
        w.afterRead = null;
        await hook?.();
        return answer;
      },
      async cancel(_ref, key) {
        w.cancels.push(key);
        Object.assign(w.sub, { status: "canceled", endedAt: iso(w.now), paidThrough: iso(w.now) });
        return { ...w.sub, providerTime: iso(w.now) };
      },
      currentPayment: async () => w.current,
      movements: async (query) => ({ movements: w.money.get((query as { objectRef: string }).objectRef) ?? [], nextCursor: null }),
      readCheckout: async (session) => {
        const state = w.sessions.get(session)!;
        return state === "open" ? { state, url: "https://pay.test/" } : { state };
      },
    },
  };
  return w;
}
const event = (objectRef: string, over: { live?: boolean; type?: string } = {}) => ({
  provider: "fake", ref: `evt_${randomUUID()}`, type: over.type ?? "any", objectRef, createdAt: iso(T0), live: over.live ?? false,
});

beforeEach(() => {
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["STRIPE_PRICE_INDIVIDUAL", PRICE]]) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("without a database", () => {
  const noDb = { from: () => { throw new Error("queried"); }, rpc: () => { throw new Error("queried"); } } as unknown as SupabaseClient;
  const answers = (answer: (table: string, op: string) => object) =>
    ({ from: (t: string) => makeQueryBuilder((q) => answer(q.table, q.op) as never, t) }) as unknown as SupabaseClient;

  it("gives nobody a paid feature and reads nothing with membership off or in a preview", async () => {
    for (const [k, v] of [["MEMBERSHIP_ENABLED", ""], ["VERCEL_ENV", "preview"]]) {
      vi.stubEnv("MEMBERSHIP_ENABLED", "1"); vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv(k, v);
      expect(await readMembership(noDb, "u")).toMatchObject({ tier: "free", status: "free", features: [] });
      expect(await hasPaidFeature(noDb, "u", FEATURE)).toBe(false);
    }
  });

  it("finishes events of the other mode, or about nothing it knows, without a query", async () => {
    const w = world(null);
    const send = (objectRef: string, live = false) => handleBillingEvent({ admin: noDb, provider: w.provider }, event(objectRef, { live }));
    expect(await send(w.ref, true)).toBe("other_mode");
    for (const other of ["in_1", "po_1", "none", "marker"]) expect(await send(other)).toBe("ignored");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await send(w.ref)).toBe("other_mode");
  });

  it("never cancels because a read came back empty by mistake", async () => {
    const w = world(randomUUID());
    // What the client reports for an empty 404: no rows, no error, and no count.
    const admin = answers(() => ({ data: [], error: null, count: null }));
    await expect(handleBillingEvent({ admin, provider: w.provider }, event(w.ref))).rejects.toThrow("billing subscription read failed");
    expect(w.cancels).toEqual([]);
  });

  /** The database around one write: a customer of account "a", no stored subscription, and the answers given to the write. */
  function answering(writes: object[], over: Record<string, object[]> = {}, moneyStatus = 201) {
    const tables: Record<string, object[]> = { billing_customers: [{ id: "c", account_id: "a" }], billing_subscriptions: [], ...over };
    const rpc = vi.fn(async () => writes.shift());
    const admin = answers((table, op) => (op === "upsert" ? { data: null, error: null, status: moneyStatus }
      : { data: tables[table] ?? [], error: null, count: (tables[table] ?? []).length }));
    return { admin: Object.assign(admin, { rpc }) as unknown as SupabaseClient, rpc };
  }
  const applied = (status: string) => ({ data: [{ status }], error: null });
  const moved = { data: null, error: { code: "40001", message: "moved" } };

  it("does not finish an event as stale when the last tries were conflicts", async () => {
    const w = world(null);
    const { admin, rpc } = answering([applied("stale"), moved, moved, moved]);
    await expect(handleBillingEvent({ admin, provider: w.provider }, event(w.ref))).rejects.toThrow("billing subscription write failed");
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it("writes nothing when the checkout belongs to another account than the customer", async () => {
    const w = world(randomUUID());
    const { admin, rpc } = answering([], { billing_checkouts: [{ user_id: "b", tier: "individual", price_ref: PRICE }] });
    await expect(handleBillingEvent({ admin, provider: w.provider }, event(w.ref))).rejects.toThrow("billing customer link failed");
    expect([rpc.mock.calls, w.cancels]).toEqual([[], []]);
  });

  it("does not take an empty 404 for a written payment", async () => {
    const w = world(null);
    const charge = w.pay("ch_1", T0);
    const { admin, rpc } = answering([applied("applied")], {}, 204);
    await expect(handleBillingEvent({ admin, provider: w.provider }, event(charge))).rejects.toThrow("billing transaction write failed");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("throws on a failed read, with the code and not the message, and never allows", async () => {
    const admin = answers(() => ({ data: null, error: { code: "08006", message: "marker-row" } }));
    const failures = [hasPaidFeature(admin, "u", FEATURE), readMembership(admin, "u"),
      handleBillingEvent({ admin, provider: world(null).provider }, event("sub_1"))];
    for (const failure of failures) {
      const e = await failure.then(() => null, (x: Error) => x);
      expect(e).toBeInstanceOf(Error);
      expect(`${e!.message} ${JSON.stringify(e!.cause)}`).not.toMatch(/marker/);
    }
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("payment events and access", () => {
  const admin = HAS_BRANCH ? adminClient() : (null as unknown as SupabaseClient);
  const users: string[] = [];
  const worlds: State[] = [];

  /** An account with an open checkout, and the provider's side of the purchase. */
  function buyer(over: { price?: string } = {}) {
    const [user, checkout] = [randomUUID(), randomUUID()];
    users.push(user);
    runSql(`insert into auth.users (id, email) values ('${user}', 'sync-${user}@example.test');
      insert into public.billing_checkouts (id, user_id, tier, price_ref, request_key, session_ref, expires_at, created_at)
      values ('${checkout}', '${user}', 'individual', '${over.price ?? PRICE}', '${checkout}', 'cs_${checkout}', '2100-01-01', '${iso(T0)}')`);
    const w = world(checkout);
    worlds.push(w);
    return { user, checkout, w };
  }
  const send = (w: State, objectRef = w.ref, type?: string) =>
    handleBillingEvent({ admin, provider: w.provider }, event(objectRef, { type }));
  const at = (user: string, ms: number) => readMembership(admin, user, new Date(ms));
  const allowed = (user: string, ms: number) => hasPaidFeature(admin, user, FEATURE, new Date(ms));
  const checkoutState = (id: string) => runSql(`select state from public.billing_checkouts where id = '${id}'`);
  /** Every billing row of one customer, to prove that nothing changed. */
  const rows = (w: State) => runSql(`select json_build_array(
    (select json_agg(s) from public.billing_subscriptions s where subscription_ref = '${w.ref}'),
    (select json_agg(e order by feature) from public.billing_entitlements e join public.billing_subscriptions s
      on s.id = e.source_ref where s.subscription_ref = '${w.ref}'),
    (select json_agg(c) from public.billing_customers c where customer_ref = '${w.customerRef}'),
    (select json_agg(t order by transaction_ref) from public.billing_transactions t join public.billing_customers c
      on c.id = t.customer_id where c.customer_ref = '${w.customerRef}'))`);

  afterEach(() => {
    const list = (values: string[]) => values.map((v) => `'${v}'`).join(",");
    if (worlds.length > 0) {
      const ours = `(select id from public.billing_customers where customer_ref in (${list(worlds.map((w) => w.customerRef))}))`;
      runSql(`delete from public.billing_transactions where customer_id in ${ours};
        delete from public.billing_subscriptions where customer_id in ${ours};
        delete from public.billing_customers where id in ${ours}`);
    }
    if (users.length > 0) runSql(`delete from auth.users where id in (${list(users)})`);
    users.length = 0; worlds.length = 0;
  });

  it("a payment gives access, and the same event again changes nothing", async () => {
    const { user, checkout, w } = buyer();
    expect([(await at(user, T0)).status, await allowed(user, T0)]).toEqual(["pending", false]);

    expect(await send(w)).toBe("applied");
    expect(await at(user, T0)).toEqual({ tier: "individual", status: "active", effectiveUntil: iso(END1),
      cancelAtPeriodEnd: false, features: [FEATURE], revision: 1 });
    expect([await allowed(user, T0), checkoutState(checkout)]).toEqual([true, "completed"]);

    const before = rows(w);
    expect([await send(w), await send(w)]).toEqual(["unchanged", "unchanged"]);
    expect(rows(w)).toBe(before);
  });

  it("gives access to the buyer only", async () => {
    const [a, b] = [buyer(), buyer()];
    await send(a.w);
    expect([await allowed(a.user, T0), await allowed(b.user, T0), checkoutState(b.checkout)]).toEqual([true, false, "open"]);
  });

  it("two runs at once store one subscription", async () => {
    const { user, w } = buyer();
    const outcomes = await Promise.all([send(w), send(w), send(w)]);
    expect(outcomes.sort()).toEqual(["applied", "unchanged", "unchanged"]);
    expect([(await at(user, T0)).revision, await allowed(user, T0)]).toEqual([1, true]);
  });

  it("ends in the same place whatever the order and number of events", async () => {
    const ends = [];
    for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 2, 0, 3, 1, 3, 0]]) {
      const { user, w } = buyer();
      const charge = w.pay(`ch_${randomUUID()}`, T0);
      const events = [w.ref, charge, w.moves("refund", charge, `re_${randomUUID()}`, T0 + DAY, -1000), charge];
      w.now = T0 + 2 * DAY;
      for (const n of order) await send(w, events[n]);
      const { revision, ...membership } = await at(user, w.now);
      expect(revision).toBeGreaterThan(0);
      ends.push(membership);
    }
    expect(ends[0]).toMatchObject({ status: "suspended", features: [] });
    expect([ends[1], ends[2]]).toEqual([ends[0], ends[0]]);
  });

  it("never lets an older answer replace a newer one", async () => {
    const { user, w } = buyer();
    w.now = T0 + DAY;
    await send(w);
    const before = rows(w);
    w.now = T0;
    Object.assign(w.sub, { status: "canceled", endedAt: iso(T0) });
    expect(await send(w)).toBe("stale");
    expect([rows(w), await allowed(user, T0 + DAY)]).toEqual([before, true]);
  });

  it("a slow run that read the old state reads again instead of writing it", async () => {
    const { user, w } = buyer();
    await send(w);
    // The slow run has its "active" answer. Meanwhile the subscription ends and another run stores that, in the same second.
    w.afterRead = async () => {
      Object.assign(w.sub, { status: "canceled", endedAt: iso(T0), paidThrough: iso(T0) });
      expect(await send(w)).toBe("applied");
    };
    expect(await send(w)).toBe("unchanged");
    expect([(await at(user, T0)).status, await allowed(user, T0)]).toEqual(["expired", false]);
  });

  it("renews, and closes nobody out while the renewal is a little late", async () => {
    const { user, w } = buyer();
    await send(w);
    expect([await allowed(user, END1 + RENEWAL_SLACK_MS - 1), await allowed(user, END1 + RENEWAL_SLACK_MS)]).toEqual([true, false]);
    expect((await at(user, END1 + RENEWAL_SLACK_MS)).status).toBe("suspended");
    w.now = END1; w.sub.paidThrough = iso(END2);
    expect(await send(w)).toBe("applied");
    expect((await at(user, END1 + 2 * DAY))).toMatchObject({ status: "active", effectiveUntil: iso(END2) });
  });

  it("a failed renewal gives one grace period that ends by itself, and a payment ends it early", async () => {
    const { user, w } = buyer();
    await send(w);
    Object.assign(w.sub, { status: "past_due", paidThrough: iso(END1) });
    w.now = END1 + DAY;
    await send(w);
    const until = END1 + DAY + GRACE_MS;
    expect(await at(user, w.now)).toMatchObject({ status: "grace", effectiveUntil: iso(until), features: [FEATURE] });
    w.now += 2 * DAY;
    expect(await send(w)).toBe("applied"); // Seen later, with the same end.
    expect((await at(user, w.now)).effectiveUntil).toBe(iso(until));
    expect(await at(user, until)).toMatchObject({ status: "suspended", features: [] });

    Object.assign(w.sub, { status: "active", paidThrough: iso(END2) });
    await send(w);
    expect(await at(user, until)).toMatchObject({ status: "active", effectiveUntil: iso(END2), features: [FEATURE] });
  });

  it("a cancellation keeps what was paid for, and ends without another event", async () => {
    const { user, w } = buyer();
    w.sub.cancelAtPeriodEnd = true;
    await send(w);
    expect(await at(user, END1 - 1)).toMatchObject({ status: "active", cancelAtPeriodEnd: true, features: [FEATURE] });
    expect(await at(user, END1)).toMatchObject({ status: "expired", cancelAtPeriodEnd: false, features: [], effectiveUntil: iso(END1) });
    Object.assign(w.sub, { status: "canceled", endedAt: iso(END1) });
    w.now = END1;
    await send(w);
    expect(await at(user, END1)).toMatchObject({ status: "expired", features: [], effectiveUntil: iso(END1) });
  });

  it("a full refund ends access for good, a later event does not bring it back, and the next payment does", async () => {
    const { user, w } = buyer();
    const charge = w.pay(`ch_${randomUUID()}`, T0);
    await send(w, charge);
    expect(await allowed(user, T0)).toBe(true);

    w.now = T0 + DAY;
    await send(w, w.moves("refund", charge, `re_${randomUUID()}`, w.now, -400));
    expect(await allowed(user, w.now)).toBe(true); // Only a part.
    await send(w, w.moves("refund", charge, `re_${randomUUID()}`, w.now, -600));
    expect(await at(user, w.now)).toMatchObject({ status: "suspended", features: [] });
    w.now += DAY;
    await send(w);
    expect(await allowed(user, w.now)).toBe(false);

    w.now = END1; w.sub.paidThrough = iso(END2);
    await send(w, w.pay(`ch_${randomUUID()}`, END1));
    expect(await allowed(user, END1)).toBe(true);
    // A refund of the older period does not touch what is paid now.
    await send(w, w.moves("refund", charge, `re_${randomUUID()}`, END1 + DAY, -1));
    expect(await allowed(user, END1 + DAY)).toBe(true);
  });

  it("a paid renewal gives access before its payment is recorded, although the last period was refunded", async () => {
    const { user, w } = buyer();
    const charge = w.pay(`ch_${randomUUID()}`, T0);
    await send(w, charge);
    await send(w, w.moves("refund", charge, `re_${randomUUID()}`, T0 + DAY, -1000));
    expect(await allowed(user, T0 + DAY)).toBe(false);

    w.now = END1; w.sub.paidThrough = iso(END2);
    w.current = null; // The new invoice has no payment yet.
    await send(w);
    expect(await allowed(user, END1)).toBe(true);
    w.current = `ch_${randomUUID()}`; // Paid, and its movement does not exist yet.
    await send(w);
    expect(await allowed(user, END1)).toBe(true);
    w.moves("refund", w.pay(w.current, END1), `re_${randomUUID()}`, END1, -1000);
    await send(w);
    expect(await allowed(user, END1)).toBe(false);
  });

  it("a part refund that is recorded before its payment does not stop access, and a full one does once both are there", async () => {
    const { user, w } = buyer();
    const charge = w.pay(`ch_${randomUUID()}`, T0);
    const payment = w.money.get(charge)!.pop()!; // Its movement does not exist yet.
    await send(w, w.moves("refund", charge, `re_${randomUUID()}`, T0, -400));
    expect(await allowed(user, T0)).toBe(true);
    await send(w, w.moves("refund", charge, `re_${randomUUID()}`, T0, -600));
    expect(await allowed(user, T0)).toBe(true);
    w.money.get(charge)!.push(payment);
    await send(w, charge, "charge.updated");
    expect(await allowed(user, T0)).toBe(false);
  });

  it("a dispute stops access while it is open, and a won one gives it back", async () => {
    const { user, w } = buyer();
    const charge = w.pay(`ch_${randomUUID()}`, T0);
    await send(w, charge);
    const dispute = `du_${randomUUID()}`;
    await send(w, w.moves("dispute", charge, dispute, T0 + DAY, -1000));
    expect((await at(user, T0 + DAY)).status).toBe("suspended");
    await send(w, w.moves("dispute", charge, dispute, T0 + 9 * DAY, 1000));
    expect((await at(user, T0 + 9 * DAY)).status).toBe("active");
  });

  it("keeps each movement once, also when the payment is reported before its subscription", async () => {
    const { user, w } = buyer();
    const charge = w.pay(`ch_${randomUUID()}`, T0);
    await send(w, charge);
    const before = rows(w);
    expect([JSON.parse(before)[3].length, await allowed(user, T0)]).toEqual([1, true]);
    w.money.get(charge)![0].status = "pending"; // An older copy.
    await send(w, charge);
    expect(rows(w)).toBe(before);
  });

  it("tries a payment again until its movement exists, so that a later dispute still stops access", async () => {
    const { user, w } = buyer();
    await send(w);
    const charge = `ch_${randomUUID()}`;
    await expect(send(w, charge, "charge.succeeded")).rejects.toThrow("billing movement read failed");
    expect(await send(w, charge, "charge.failed")).toBe("no_movement");
    expect(JSON.parse(rows(w))[3]).toBeNull();

    w.pay(charge, T0);
    expect(await send(w, charge, "charge.succeeded")).toBe("unchanged");
    expect(JSON.parse(rows(w))[3]).toHaveLength(1);
    await send(w, w.moves("dispute", charge, `du_${randomUUID()}`, T0 + DAY, -1000), "charge.dispute.funds_withdrawn");
    expect(await at(user, T0 + DAY)).toMatchObject({ status: "suspended", features: [] });
  });

  it("waits while the first payment is open, and lets the account try again", async () => {
    const { user, checkout, w } = buyer();
    w.sub.status = "incomplete";
    expect(await send(w)).toBe("not_paid_yet");
    expect([JSON.parse(rows(w))[0], (await at(user, T0)).status, checkoutState(checkout)]).toEqual([null, "pending", "open"]);
    w.sub.status = "active";
    expect(await send(w)).toBe("applied");
  });

  const deleteAccount = (user: string) =>
    expect(runSql(`set role service_role; select public.delete_account('${user}') ->> 'status'`)).toContain("deleted");

  it("ends a subscription whose known customer has no account any more, and leaves no access", async () => {
    const { user, w } = buyer();
    await send(w);
    deleteAccount(user);
    expect(await send(w)).toBe("cancelled_no_account");
    expect(w.cancels).toEqual([`no-account-${w.ref}`]);
    const [subscriptions, access, customers] = JSON.parse(rows(w));
    expect([subscriptions[0].state, access, customers[0].account_id]).toEqual(["expired", null, null]);
    expect(await send(w)).toBe("unchanged");
    expect(w.cancels).toHaveLength(1);
  });

  it("ends nothing and writes nothing when neither the customer nor the checkout is here", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { user, w } = buyer();
    deleteAccount(user);
    expect([await send(w), await send(w, w.pay(`ch_${randomUUID()}`, T0))]).toEqual(["owner_unknown", "owner_unknown"]);
    expect([w.cancels, JSON.parse(rows(w))]).toEqual([[], [null, null, null, null]]);
    expect(errors).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/sub_|cus_|-/);
  });

  it("leaves alone what this server did not sell", async () => {
    const w = world(null);
    worlds.push(w);
    expect([await send(w), await send(w, w.pay(`ch_${randomUUID()}`, T0))]).toEqual(["not_ours", "not_ours"]);
    w.sub.checkoutRef = "not-one-of-our-ids";
    expect([await send(w), w.cancels, JSON.parse(rows(w))]).toEqual(["not_ours", [], [null, null, null, null]]);
  });

  it("a test purchase gives no access on a live server", async () => {
    const { user, w } = buyer();
    await send(w);
    const stored = rows(w);
    vi.stubEnv("VERCEL_ENV", "production");
    expect([await allowed(user, T0), (await at(user, T0)).features]).toEqual([false, []]);
    // A live event that leads to a test object writes nothing either.
    expect(await handleBillingEvent({ admin, provider: w.provider }, event(w.ref, { live: true }))).toBe("other_mode");
    expect(rows(w)).toBe(stored);
  });

  it("keeps the tier when its price is changed or no longer sold, and says so", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { user, w } = buyer();
    await send(w);
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "price_new");
    expect(await send(w)).toBe("unchanged");
    expect(errors).not.toHaveBeenCalled();
    w.sub.priceRef = "price_marker"; w.now += DAY;
    expect(await send(w)).toBe("applied_price_unknown");
    expect(await at(user, w.now)).toMatchObject({ tier: "individual", status: "active", features: [FEATURE] });
    expect(errors).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/marker|sub_|cus_/);
  });

  it("marks an unpaid checkout expired, and is done with one that is failed or gone", async () => {
    const { checkout, w } = buyer();
    const session = `cs_${checkout}`;
    w.sessions.set(session, "open");
    expect([await send(w, session), checkoutState(checkout)]).toEqual(["ignored", "open"]);
    w.sessions.set(session, "expired");
    expect([await send(w, session), checkoutState(checkout)]).toEqual(["checkout_expired", "expired"]);
    runSql(`update public.billing_checkouts set state = 'failed' where id = '${checkout}'`);
    expect([await send(w, session), checkoutState(checkout)]).toEqual(["checkout_closed", "failed"]);
    expect(await send(w, "cs_gone")).toBe("checkout_closed");
  });

  it("does not guess when an account pays through a second customer", async () => {
    const { user, w } = buyer();
    await send(w);
    const second = world(w.sub.checkoutRef);
    worlds.push(second);
    await expect(send(second)).rejects.toThrow("billing customer link failed");
    expect([second.cancels, JSON.parse(rows(second))[2], await allowed(user, T0)]).toEqual([[], null, true]);
  });
});
