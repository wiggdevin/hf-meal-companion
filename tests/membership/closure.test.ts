/** Deleting an account ends what could still charge it first. The provider is a fake; the database is the local one. */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderSubscription } from "@/lib/billing/contracts";
import { deleteAccount } from "@/lib/server/account-delete";
import { HttpError } from "@/lib/server/auth";
import { startCheckout } from "@/lib/server/billing/checkout";
import { withBillingClosed } from "@/lib/server/billing/closure";
import { BillingProviderError, type CheckoutProvider } from "@/lib/server/billing/stripe";
import { syncSubscription } from "@/lib/server/billing/sync";
import { fakeCheckoutProvider } from "../helpers/checkout-fakes";
import { HAS_BRANCH, HAS_DB, adminClient, runSql } from "../helpers/supabase";
import { makeQueryBuilder } from "../server/_helpers";

const ctx = vi.hoisted(() => ({ provider: null as unknown }));
vi.mock("@/lib/server/billing/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { if (!ctx.provider) throw new Error("no key"); return ctx.provider; },
}));

const PRICE = "price_closure";
const DAY = 24 * 60 * 60_000;
const at = (ms: number) => new Date(Math.floor((Date.now() + ms) / 1000) * 1000).toISOString();
const offline = async () => { throw new BillingProviderError("stripe_timeout"); };
const refusal = (work: Promise<unknown>) => work.then(() => "no error", (e: unknown) => (e instanceof HttpError ? [e.status, e.code] : e));
const UNAVAILABLE = [502, "provider_unavailable"];

/** The checkout fake, plus subscriptions that can be read and ended. */
function fakeProvider() {
  const fake = fakeCheckoutProvider();
  const subs = new Map<string, ProviderSubscription>();
  const cancels: string[] = [];
  /** What each paid session started. */
  const started = new Map<string, string>();
  const read = (ref: string) => ({ ...subs.get(ref)!, providerTime: at(0) });
  const provider: CheckoutProvider = {
    ...fake.provider,
    readCheckout: async (ref) => {
      const session = await fake.provider.readCheckout(ref);
      return session.state === "completed" ? { ...session, subscriptionRef: started.get(ref) } : session;
    },
    retrieve: async (ref) => read(ref),
    cancel: async (ref, key) => {
      cancels.push(key);
      const sub = subs.get(ref)!;
      if (sub.endedAt === null) subs.set(ref, { ...sub, status: "canceled", endedAt: at(0), paidThrough: at(0) });
      return read(ref);
    },
    currentPayment: async () => null,
    movements: async () => ({ movements: [], nextCursor: null }),
  };
  const subscribe = (checkoutRef: string | null): ProviderSubscription => {
    const id = randomUUID().replaceAll("-", "");
    const sub: ProviderSubscription = { ref: `sub_${id}`, customerRef: `cus_${id}`, priceRef: PRICE, checkoutRef, status: "active",
      paidThrough: at(30 * DAY), cancelAtPeriodEnd: false, startedAt: at(-DAY), endedAt: null, providerTime: at(-DAY), live: false };
    subs.set(sub.ref, sub);
    return sub;
  };
  return { ...fake, provider, subs, cancels, started, subscribe };
}

let fake: ReturnType<typeof fakeProvider>;
beforeEach(() => {
  fake = fakeProvider();
  ctx.provider = fake.provider;
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["STRIPE_PRICE_INDIVIDUAL", PRICE]]) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("without a database", () => {
  const removal = () => ({
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) },
    rpc: vi.fn(async () => ({ data: { status: "deleted" }, error: null })),
    auth: { admin: { deleteUser: vi.fn(async () => ({ data: null, error: null })) } },
  });

  const answering = (answer: (table: string) => object) => {
    const tables: string[] = [];
    const from = (table: string) => makeQueryBuilder((q) => { tables.push(q.table); return answer(q.table) as never; }, table);
    const admin = { ...removal(), from };
    return { admin: admin as unknown as SupabaseClient, rpc: admin.rpc, tables };
  };

  it.each([["the switch off", "MEMBERSHIP_ENABLED", ""], ["a preview", "VERCEL_ENV", "preview"]])(
    "with %s an account that never bought is deleted without the provider", async (_, name, value) => {
      vi.stubEnv(name, value);
      ctx.provider = null;
      const { admin, rpc, tables } = answering((t) => ({ data: t.startsWith("billing_") ? [] : null, error: null, count: 0 }));
      expect(await deleteAccount(admin, "u")).toEqual({ status: "deleted" });
      expect(tables.filter((t) => t.startsWith("billing_"))).toEqual(["billing_checkouts", "billing_customers"]);
      expect(rpc).toHaveBeenCalledTimes(1);
    });

  it.each(["42P01", "PGRST205"])("with the switch off, missing tables (%s) do not stop a deletion", async (code) => {
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    ctx.provider = null;
    const { admin } = answering(() => ({ data: null, error: { code, message: "no such table" }, count: null }));
    expect(await deleteAccount(admin, "u")).toEqual({ status: "deleted" });
  });

  it.each([["fails", { data: null, error: { code: "57014", message: "timeout" }, count: null }], ["has no count", { data: [], error: null, count: null }]])(
    "with the switch off, a billing read that %s deletes nothing", async (_, answer) => {
      vi.stubEnv("MEMBERSHIP_ENABLED", "");
      const { admin, rpc } = answering(() => answer);
      expect(await refusal(deleteAccount(admin, "u"))).toEqual([500, "internal"]);
      expect(rpc).not.toHaveBeenCalled();
    });

  it("does not take an empty answer without a count for 'nothing to end'", async () => {
    const admin = { ...removal(), from: (t: string) => makeQueryBuilder(() => ({ data: [], error: null, count: null }) as never, t) };
    expect(await refusal(deleteAccount(admin as unknown as SupabaseClient, "u"))).toEqual([500, "internal"]);
    expect(admin.rpc).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("on the migrated schema", () => {
  let admin: SupabaseClient;
  let user: string;
  const made: string[] = [];
  const customers: string[] = [];
  beforeEach(async () => {
    admin = adminClient();
    const { data, error } = await admin.auth.admin.createUser({ email: `closure-${randomUUID()}@meal-companion.test`, password: randomUUID(), email_confirm: true });
    if (error || !data.user) throw error ?? new Error("no user");
    made.push(user = data.user.id);
  });
  afterAll(() => {
    const list = (values: string[]) => values.map((v) => `'${v}'`).join(",");
    if (customers.length > 0) {
      runSql(`delete from public.billing_subscriptions where customer_id in (select id from public.billing_customers where customer_ref in (${list(customers)}));
        delete from public.billing_customers where customer_ref in (${list(customers)})`);
    }
    if (made.length > 0) runSql(`delete from auth.users where id in (${list(made)})`);
  });

  const deps = () => ({ admin, provider: () => fake.provider });
  const exists = () => runSql(`select count(*) from auth.users where id = '${user}'`) === "1";
  const checkouts = () => runSql(`select coalesce(string_agg(state || ':' || (session_ref like 'closing_%'), ',' order by created_at), '')
    from public.billing_checkouts where user_id = '${user}'`);
  const stored = (ref: string) => runSql(`select s.state || ':' || (s.ended_at is not null) || ':' || coalesce(c.account_id::text, 'nobody')
    from public.billing_subscriptions s join public.billing_customers c on c.id = s.customer_id where s.subscription_ref = '${ref}'`);
  const buy = () => startCheckout({ admin, provider: fake.provider, now: () => new Date(), wait: async () => undefined },
    { userId: user, tier: "individual", priceRef: PRICE, requestKey: randomUUID() });
  /** Opens a checkout and pays for it. The server has not heard of the payment yet. */
  async function pay(): Promise<ProviderSubscription> {
    await buy();
    const session = fake.sessions.at(-1)!;
    session.state = "completed";
    const sub = fake.subscribe(session.input.checkoutRef);
    fake.started.set(session.ref, sub.ref);
    customers.push(sub.customerRef);
    return sub;
  }
  async function member(): Promise<ProviderSubscription> {
    const sub = await pay();
    expect(await syncSubscription({ admin, provider: fake.provider }, "stripe", sub.ref)).toBe("applied");
    return sub;
  }

  it("ends a running subscription, deletes the account and keeps the bookkeeping without its owner", async () => {
    const sub = await member();
    expect(stored(sub.ref)).toBe(`active:false:${user}`);
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect(fake.subs.get(sub.ref)!.endedAt).not.toBeNull();
    expect([exists(), checkouts(), stored(sub.ref)]).toEqual([false, "", "expired:true:nobody"]);
    // A repeat finds nothing to end.
    expect(await deleteAccount(admin, user)).toEqual({ status: "already_gone" });
    expect(fake.cancels).toHaveLength(1);
  });

  it("deletes an account that never paid without the provider", async () => {
    ctx.provider = null;
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect(exists()).toBe(false);
  });

  it("deletes nothing while the provider does not answer, and a repeat finishes", async () => {
    const sub = await member();
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    const cancel = vi.spyOn(fake.provider, "cancel").mockImplementation(offline);
    const remove = vi.fn();
    const error: unknown = await withBillingClosed(deps(), user, remove).catch((e: unknown) => e);
    expect([(error as HttpError).status, (error as HttpError).code]).toEqual(UNAVAILABLE);
    expect(remove).not.toHaveBeenCalled();
    expect([exists(), checkouts(), stored(sub.ref)]).toEqual([true, "completed:false", `active:false:${user}`]);
    const said = JSON.stringify([error, (error as Error).message, String((error as Error).cause), logs.map((l) => l.mock.calls)]);
    for (const secret of [user, sub.ref, sub.customerRef]) expect(said).not.toContain(secret);
    cancel.mockRestore();
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect(stored(sub.ref)).toBe("expired:true:nobody");
  });

  it("finishes after the answer to a cancellation got lost", async () => {
    const sub = await member();
    const { cancel } = fake.provider;
    vi.spyOn(fake.provider, "cancel").mockImplementationOnce(async (ref, key) => { await cancel(ref, key); return offline(); });
    expect(await refusal(deleteAccount(admin, user))).toEqual(UNAVAILABLE);
    expect(exists()).toBe(true);
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect(stored(sub.ref)).toBe("expired:true:nobody");
    // A new key each time, or the provider would repeat its first answer.
    expect(new Set(fake.cancels).size).toBe(2);
  });

  it("does not believe a cancellation that ended nothing", async () => {
    const sub = await member();
    vi.spyOn(fake.provider, "cancel").mockImplementation((ref) => fake.provider.retrieve(ref));
    expect(await refusal(deleteAccount(admin, user))).toEqual(UNAVAILABLE);
    expect([exists(), stored(sub.ref)]).toEqual([true, `active:false:${user}`]);
  });

  it("closes an open checkout first, and deletes nothing when that fails", async () => {
    await buy();
    const close = vi.spyOn(fake.provider, "closeCheckout").mockImplementation(offline);
    expect(await refusal(deleteAccount(admin, user))).toEqual(UNAVAILABLE);
    expect([exists(), checkouts(), fake.openSessions().length]).toEqual([true, "open:false", 1]);
    close.mockRestore();
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect([exists(), fake.openSessions()]).toEqual([false, []]);
  });

  it.each(["active", "incomplete"])("ends a paid checkout whose payment event never came (%s)", async (status) => {
    const sub = await pay();
    fake.subs.set(sub.ref, { ...sub, status });
    expect([checkouts(), stored(sub.ref)]).toEqual(["open:false", ""]);
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect([exists(), fake.subs.get(sub.ref)!.endedAt === null, stored(sub.ref)]).toEqual([false, false, "expired:true:nobody"]);
    expect(fake.cancels).toHaveLength(1);
  });

  it("deletes nothing while the provider does not name or not end the subscription of a paid checkout", async () => {
    const sub = await pay();
    const [session] = fake.started.keys();
    fake.started.clear();
    expect(await refusal(deleteAccount(admin, user))).toEqual(UNAVAILABLE);
    fake.started.set(session, sub.ref);
    const cancel = vi.spyOn(fake.provider, "cancel").mockImplementation(offline);
    expect(await refusal(deleteAccount(admin, user))).toEqual(UNAVAILABLE);
    expect([exists(), checkouts(), stored(sub.ref)]).toEqual([true, "open:false", ""]);
    cancel.mockRestore();
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect(stored(sub.ref)).toBe("expired:true:nobody");
  });

  it("with the switch off, still ends what an account bought before", async () => {
    const sub = await member();
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    vi.stubEnv("STRIPE_PRICE_INDIVIDUAL", "");
    const cancel = vi.spyOn(fake.provider, "cancel").mockImplementation(offline);
    expect([await refusal(deleteAccount(admin, user)), exists()]).toEqual([UNAVAILABLE, true]);
    cancel.mockRestore();
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect([exists(), stored(sub.ref)]).toEqual([false, "expired:true:nobody"]);
  });

  it("with the switch off, still closes an open checkout", async () => {
    await buy();
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
    expect([exists(), fake.openSessions()]).toEqual([false, []]);
  });

  it("leaves no payable session of a checkout that is being opened at that moment", async () => {
    const { checkout } = fake.provider;
    vi.spyOn(fake.provider, "checkout").mockImplementationOnce(async (input) => {
      const session = await checkout(input);
      await deleteAccount(admin, user);
      return session;
    });
    expect(await refusal(buy())).toEqual(UNAVAILABLE);
    expect([exists(), fake.sessions.length, fake.openSessions()]).toEqual([false, 1, []]);
  });

  it("lets nobody open a checkout while the account is removed, and again once a removal has failed", async () => {
    const removal = withBillingClosed(deps(), user, async () => {
      expect(checkouts()).toBe("open:true");
      expect(await refusal(buy())).toEqual(UNAVAILABLE);
      throw new HttpError(503, "storage_unavailable", "down");
    });
    expect(await refusal(removal)).toEqual([503, "storage_unavailable"]);
    expect([fake.sessions, checkouts()]).toEqual([[], ""]);
    await buy();
    expect(checkouts()).toBe("open:false");
  });

  it("keeps the seal of a second deletion when the first one fails", async () => {
    const gate = () => Promise.withResolvers<void>();
    const [firstRuns, secondRuns, stopFirst, endSecond] = [gate(), gate(), gate(), gate()];
    const first = withBillingClosed(deps(), user, async () => { firstRuns.resolve(); await stopFirst.promise; throw new HttpError(503, "down", "down"); });
    await firstRuns.promise;
    const second = withBillingClosed(deps(), user, async () => { secondRuns.resolve(); await endSecond.promise; return "done"; });
    await secondRuns.promise;
    stopFirst.resolve();
    expect(await refusal(first)).toEqual([503, "down"]);
    expect([checkouts(), await refusal(buy())]).toEqual(["open:true", UNAVAILABLE]);
    endSecond.resolve();
    expect(await second).toBe("done");
    // The seal of a removal that never came back does not stop the next one.
    expect(await deleteAccount(admin, user)).toEqual({ status: "deleted" });
  });

  it("two deletions at once both finish and leave nothing that charges", async () => {
    const sub = await member();
    const answers = await Promise.all([deleteAccount(admin, user), deleteAccount(admin, user)]);
    expect(answers.map((a) => a.status).sort()).toEqual(["already_gone", "deleted"]);
    expect([exists(), stored(sub.ref)]).toEqual([false, "expired:true:nobody"]);
  });

  it("refuses to leave a live subscription behind that this server cannot end, and ignores a test one in production", async () => {
    const sub = await member();
    const remove = vi.fn(async () => "removed");
    const production = { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "production" };
    expect(await withBillingClosed({ ...deps(), env: production }, user, remove)).toBe("removed");
    runSql(`delete from public.billing_checkouts where user_id = '${user}';
      update public.billing_subscriptions set mode = 'live' where subscription_ref = '${sub.ref}'`);
    remove.mockClear();
    expect(await refusal(withBillingClosed(deps(), user, remove))).toEqual(UNAVAILABLE);
    expect([remove.mock.calls, fake.cancels]).toEqual([[], []]);
  });
});
