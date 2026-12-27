/** Stored money against the provider's own list, on the migrated schema (local database only). The provider is a fake. */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderMovement } from "@/lib/billing/contracts";
import { chunks, monthOf } from "@/lib/server/billing/ledger";
import { CLOSING_MS, reconcileBilling } from "@/lib/server/billing/reconcile";
import { handleBillingEvent, type SyncDeps } from "@/lib/server/billing/sync";
import { HAS_BRANCH, HAS_DB, adminClient, runSql } from "../helpers/supabase";
import { cronReq } from "../server/_helpers";

const DAY = 24 * 60 * 60_000;
const [JAN, FEB, MAR] = ["2041-01-01", "2041-02-01", "2041-03-01"].map((d) => Date.parse(d));
const iso = (ms: number) => new Date(ms).toISOString();
const PRICE = "price_reconcile1";

const routeCalls = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: routeCalls.admin }));

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["STRIPE_PRICE_INDIVIDUAL", PRICE]]) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); errors.mockRestore(); });

describe("periods", () => {
  it("are calendar months in UTC, across a year and a leap day", () => {
    expect(monthOf(Date.parse("2040-02-29T23:59:59.999Z"))).toEqual({ start: iso(Date.parse("2040-02-01")), end: iso(Date.parse("2040-03-01")) });
    expect(monthOf(JAN, -1)).toEqual({ start: "2040-12-01T00:00:00.000Z", end: "2041-01-01T00:00:00.000Z" });
    expect(monthOf(Date.parse("2041-03-31T12:00:00Z"), -1).start).toBe("2041-02-01T00:00:00.000Z");
  });
  it("splits long lists without losing one", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([])).toEqual([]);
  });
});

describe("GET|POST /api/jobs/billing-reconcile", () => {
  const url = "https://app.test/api/jobs/billing-reconcile";
  it("switched off or in a preview tells the schedule so and everybody else 404, and answers 401 without the job secret, before any query", async () => {
    const { GET, POST } = await import("@/app/api/jobs/billing-reconcile/route");
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const both = async (secret?: string) => [(await GET(cronReq(url, "GET", secret))).status, (await POST(cronReq(url, "POST", secret))).status];
    expect([await both(), await both("wrong")]).toEqual([[401, 401], [401, 401]]);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect([await both("cron-secret"), await both(), await both("wrong")]).toEqual([[200, 200], [404, 404], [404, 404]]);
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect([await both("cron-secret"), await both(), await both("wrong")]).toEqual([[200, 200], [404, 404], [404, 404]]);
    expect(await (await GET(cronReq(url, "GET", "cron-secret"))).json()).toEqual({ on: false });
    expect(routeCalls.admin).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("reconciling a month", () => {
  const admin = HAS_BRANCH ? adminClient() : (null as unknown as SupabaseClient);
  /** A name of its own for each test, so that no other test's customers or money are in the list. */
  let name = "", users: string[] = [], n = 0;
  beforeEach(() => { name = `fake-${randomUUID()}`; users = []; n = 0; });
  afterEach(() => {
    runSql(`delete from public.billing_transactions where provider = '${name}';
      delete from public.billing_subscriptions where provider = '${name}';
      delete from public.billing_customers where provider = '${name}';
      delete from public.billing_reconciliation where provider = '${name}';
      ${users.map((u) => `delete from auth.users where id = '${u}';`).join("")}`);
  });

  /** The provider account: movements in the order of their time, two on a page, and what each payout carried. */
  function account() {
    const list: ProviderMovement[] = [];
    const carried = new Map<string, string[]>();
    const owners = new Map<string, { customerRef: string; checkoutRef: string | null }>();
    const add = (kind: ProviderMovement["kind"], at: number, gross: number, over: Partial<ProviderMovement> = {}): ProviderMovement => {
      const [feeMinor, ref] = [over.feeMinor ?? 0, `txn_${name}_${String(n += 1).padStart(4, "0")}`];
      const m: ProviderMovement = { ref, kind, status: "pending", customerRef: null, subscriptionRef: null, sourceRef: `src_${ref}`, chargeRef: null, grossMinor: gross,
        taxMinor: 0, currency: "USD", occurredAt: iso(at), availableAt: iso(at + 2 * DAY), payoutRef: null, live: false, ...over,
        feeMinor, netMinor: gross + feeMinor };
      list.push(m);
      return m;
    };
    const provider = {
      movements: vi.fn(async (query: { objectRef: string } | { from: string; to: string }, cursor?: string) => {
        const found = "objectRef" in query
          ? list.filter((m) => carried.get(query.objectRef)?.includes(m.ref) || m.sourceRef === query.objectRef)
            .map((m) => (query.objectRef.startsWith("po_") ? { ...m, status: "available" as const, payoutRef: query.objectRef } : m))
          : list.filter((m) => m.occurredAt >= query.from && m.occurredAt < query.to);
        const from = Number(cursor ?? 0);
        return { movements: found.slice(from, from + 2), nextCursor: from + 2 < found.length ? String(from + 2) : null };
      }),
      retrieve: vi.fn(async (ref: string) => {
        const owner = owners.get(ref);
        if (!owner) throw new Error("marker detail");
        return { ref, ...owner, priceRef: PRICE, status: "active", paidThrough: iso(MAR + 30 * DAY), cancelAtPeriodEnd: false,
          startedAt: iso(JAN), endedAt: null, providerTime: iso(JAN + DAY), live: false };
      }),
      currentPayment: async () => null,
      cancel: async () => { throw new Error("cancelled"); },
      readCheckout: async () => ({ state: "completed" as const }),
    };
    return {
      list, provider: provider as unknown as SyncDeps["provider"], calls: provider, owners, add,
      /** Pays out these movements. `listed` false: the provider does not say yet what it carried. */
      payOut(at: number, what: ProviderMovement[], listed = true) {
        const po = `po_${name}_${n}`;
        const row = add("payout", at, -what.reduce((sum, m) => sum + m.netMinor, 0), { sourceRef: po, payoutRef: po });
        const show = () => { carried.set(po, [...what.map((m) => m.ref), row.ref]); };
        if (listed) show();
        return { po, row, show };
      },
    };
  }
  type Account = ReturnType<typeof account>;
  /** A customer who is known here, or only an open checkout when the first event was missed. */
  function buyer(world: Account, known = true) {
    const [user, checkout, tail] = [randomUUID(), randomUUID(), randomUUID().replaceAll("-", "")];
    const [customerRef, subscriptionRef] = [`cus_${tail}`, `sub_${tail}`];
    users.push(user);
    runSql(`insert into auth.users (id, email) values ('${user}', 'reconcile-${user}@example.test');
      insert into public.billing_checkouts (id, user_id, tier, price_ref, request_key, expires_at)
        values ('${checkout}', '${user}', 'individual', '${PRICE}', '${checkout}', '2100-01-01');
      ${known ? `insert into public.billing_customers (account_id, provider, customer_ref, mode, created_at)
        values ('${user}', '${name}', '${customerRef}', 'test', '${iso(JAN)}');` : ""}`);
    world.owners.set(subscriptionRef, { customerRef, checkoutRef: checkout });
    return { user, customerRef, subscriptionRef };
  }
  const run = (world: Account, at: number, deadline = Infinity) =>
    reconcileBilling({ admin, provider: world.provider }, { provider: name, deadline, now: () => at });
  const stateOf = async (world: Account, at: number, month = JAN) =>
    (await run(world, at)).periods.find((p) => p.periodStart === iso(month))?.state;
  const rows = () => runSql(`select transaction_ref, customer_id is not null, kind, status, gross_minor, fee_minor, net_minor, coalesce(payout_ref, '-')
    from public.billing_transactions where provider = '${name}' order by 1`).split("\n").filter(Boolean).map((line) => line.split("|"));
  const result = (month = JAN) => runSql(`select state, expected_minor, observed_minor from public.billing_reconciliation
    where provider = '${name}' and period_start = '${iso(month)}' and currency = 'USD'`);

  it("stores payments, refunds, disputes and fees that no event brought, and a repeat changes nothing", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world), mine = { customerRef, subscriptionRef };
    world.add("charge", JAN + DAY, 1000, { ...mine, feeMinor: -59, taxMinor: 80 });
    world.add("charge", JAN + 2 * DAY, 1000, { ...mine, feeMinor: -59 });
    world.add("refund", JAN + 3 * DAY, -400, mine);
    world.add("dispute", JAN + 4 * DAY, -1000, { ...mine, feeMinor: -1500 });
    world.add("fee", JAN + 5 * DAY, -7);
    expect(await stateOf(world, FEB + CLOSING_MS)).toBe("matched");
    const stored = rows();
    expect(stored.map((r) => [r[1], r[2], r[6]])).toEqual([["t", "charge", "941"], ["t", "charge", "941"], ["t", "refund", "-400"],
      ["t", "dispute", "-2500"], ["f", "fee", "-7"]]);
    expect(result()).toBe("matched|-1025|-1025");
    // Twice more, both at the same time.
    await Promise.all([run(world, FEB + DAY), run(world, FEB + DAY)]);
    expect([rows(), result()]).toEqual([stored, "matched|-1025|-1025"]);
  });

  it("changes nothing that a payment event stored, and an event after it adds nothing", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world);
    const charge = world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef, feeMinor: -59, sourceRef: "ch_reconcile1" });
    const event = { provider: name, ref: "evt_1", type: "charge.succeeded", objectRef: "ch_reconcile1", createdAt: iso(JAN), live: false };
    expect(await handleBillingEvent({ admin, provider: world.provider }, event)).toBe("applied");
    charge.status = "available";
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    expect(rows()).toEqual([[charge.ref, "t", "charge", "available", "1000", "-59", "941", "-"]]);
    await handleBillingEvent({ admin, provider: world.provider }, event);
    expect(rows()).toHaveLength(1);
  });

  it("stores which charge a refund belongs to, and adds it to a row that was stored without", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world);
    world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef, sourceRef: "ch_back1", chargeRef: "ch_back1" });
    world.add("refund", JAN + 2 * DAY, -400, { customerRef, subscriptionRef, sourceRef: "re_back1", chargeRef: "ch_back1" });
    const refs = () => runSql(`select kind || ':' || coalesce(charge_ref, 'none') from public.billing_transactions where provider = '${name}' order by 1`);
    await handleBillingEvent({ admin, provider: world.provider },
      { provider: name, ref: "evt_2", type: "charge.refunded", objectRef: "re_back1", createdAt: iso(JAN), live: false });
    expect(refs()).toBe("refund:ch_back1");
    runSql(`update public.billing_transactions set charge_ref = null where provider = '${name}'`);
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    expect(refs()).toBe("charge:ch_back1\nrefund:ch_back1");
  });

  it("gives access for a first payment whose events were all missed", async () => {
    const world = account(), { user, customerRef, subscriptionRef } = buyer(world, false);
    world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef });
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    expect(runSql(`select count(*) from public.billing_entitlements where user_id = '${user}' and revoked_at is null`)).toBe("1");
    expect(rows().map((r) => r[1])).toEqual(["t"]);
  });

  it("leaves out what the same provider account sold elsewhere", async () => {
    const world = account();
    world.owners.set("sub_other", { customerRef: "cus_other", checkoutRef: null });
    world.add("charge", JAN + DAY, 5000, { customerRef: "cus_other", subscriptionRef: "sub_other" });
    world.add("charge", JAN + DAY, 6000, { customerRef: "cus_once" });
    world.add("refund", JAN + DAY, -6000);
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    expect([rows(), result()]).toEqual([[], "matched|0|0"]);
  });

  it("does not match while a payment cannot be tied to anybody, and says so without details", async () => {
    const world = account();
    world.owners.set("sub_lost", { customerRef: "cus_lost", checkoutRef: randomUUID() });
    world.add("charge", JAN + DAY, 1000, { customerRef: "cus_lost", subscriptionRef: "sub_lost" });
    world.add("charge", JAN + DAY, 1000, { customerRef: "cus_marker", subscriptionRef: "sub_marker" });
    expect(await stateOf(world, FEB + DAY)).toBe("mismatched");
    expect(rows()).toEqual([]);
    expect(errors).toHaveBeenCalled();
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/marker|lost/);
  });

  it("waits for a late payout, then notes it on everything it carried, also from the month before", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world), mine = { customerRef, subscriptionRef };
    const first = world.add("charge", JAN + 30 * DAY, 1000, { ...mine, feeMinor: -59 });
    const other = world.add("charge", JAN + 30 * DAY, 300, { customerRef: "cus_other" });
    const second = world.add("charge", FEB + DAY, 1000, { ...mine, feeMinor: -59 });
    expect(await stateOf(world, FEB + 2 * DAY)).toBe("matched");
    expect(rows().map((r) => r[7])).toEqual(["-", "-"]);

    const { po, row, show } = world.payOut(FEB + 3 * DAY, [first, other, second], false);
    expect(await stateOf(world, MAR + DAY, FEB)).toBe("mismatched");
    expect(rows().some((r) => r[0] === row.ref)).toBe(false);
    show();
    expect(await stateOf(world, MAR + DAY, FEB)).toBe("matched");
    // The next reading of the month has no payout on the payments. It must not take the stored one away.
    await run(world, MAR + 2 * DAY);
    expect(rows().map((r) => [r[0], r[3], r[7]])).toEqual([[first.ref, "available", po], [second.ref, expect.any(String), po], [row.ref, expect.any(String), po]]);
  });

  it("is pending while the month runs and shortly after, and goes back to a month that never matched", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world);
    world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef });
    expect(await stateOf(world, JAN + 2 * DAY)).toBe("pending");
    expect(await stateOf(world, FEB + CLOSING_MS - 1)).toBe("pending");
    const months = async (at: number) => (await run(world, at)).periods.map((p) => `${p.periodStart.slice(0, 7)} ${p.state}`);
    expect(await months(Date.parse("2041-05-10"))).toEqual(["2041-05 pending", "2041-04 matched", "2041-03 matched", "2041-02 matched", "2041-01 matched"]);
    expect(await months(Date.parse("2041-05-11"))).toEqual(["2041-05 pending", "2041-04 matched"]);
  });

  it("finds a stored movement that the provider does not have, and corrects a wrong amount", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world);
    const charge = world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef });
    await run(world, FEB + DAY);
    runSql(`update public.billing_transactions set gross_minor = 9, net_minor = 9 where transaction_ref = '${charge.ref}'`);
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    world.list.length = 0;
    expect(await stateOf(world, FEB + DAY)).toBe("mismatched");
    expect(result()).toBe("mismatched|1000|0");
  });

  it("keeps the earlier result when the time is up or the provider fails, and goes on with the other month", async () => {
    const world = account();
    await run(world, FEB + DAY);
    const before = runSql(`select * from public.billing_reconciliation where provider = '${name}' order by period_start`);
    expect(await run(world, FEB + DAY, FEB)).toEqual({ periods: [], failed: 0, incomplete: true });
    expect(runSql(`select * from public.billing_reconciliation where provider = '${name}' order by period_start`)).toBe(before);
    world.calls.movements.mockRejectedValueOnce(new Error("marker detail"));
    expect(await run(world, FEB + DAY)).toEqual({ periods: [{ periodStart: iso(JAN), state: "matched" }], failed: 1 });
    expect(JSON.stringify(errors.mock.calls)).not.toContain("marker");
  });

  it("compares live money apart from test money", async () => {
    const world = account();
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    const modes = () => runSql(`select mode, state from public.billing_reconciliation where provider = '${name}' and period_start = '${iso(JAN)}' order by 1`);
    expect(modes()).toBe("test|matched");
    vi.stubEnv("VERCEL_ENV", "production");
    world.add("fee", JAN + DAY, -5, { live: true });
    expect(await stateOf(world, FEB)).toBe("pending");
    expect(modes()).toBe("live|pending\ntest|matched");
  });

  it("does not take an empty 404 for saved payout contents, and reads them again later", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world);
    const charge = world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef });
    await run(world, FEB + DAY);
    const { po, row } = world.payOut(JAN + 5 * DAY, [charge]);
    // Loses only the write that names the payout on the payment.
    const lossy = new Proxy(admin, { get: (target, key) => key !== "from" ? Reflect.get(target, key) : (table: string) => {
      const real = target.from(table);
      return new Proxy(real, { get: (t, k) => {
        const value = Reflect.get(t, k);
        if (k !== "upsert") return typeof value === "function" ? value.bind(t) : value;
        return (rows: { transaction_ref?: string; payout_ref?: string }[], options: object) =>
          rows.some((r) => r.transaction_ref === charge.ref && r.payout_ref)
            ? Promise.resolve({ data: null, error: null, status: 404 }) : real.upsert(rows as never, options);
      } });
    } });
    const report = await reconcileBilling({ admin: lossy, provider: world.provider }, { provider: name, deadline: Infinity, now: () => FEB + DAY });
    expect(report.failed).toBe(1);
    expect(rows().map((r) => r[0])).toEqual([charge.ref]);
    expect(await stateOf(world, FEB + DAY)).toBe("matched");
    expect(rows().map((r) => [r[0], r[7]])).toEqual([[charge.ref, po], [row.ref, po]]);
  });

  it("opens a matched month again when a movement came into it later", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world), MAY = Date.parse("2041-05-10");
    const months = async () => (await run(world, MAY)).periods.map((p) => p.periodStart.slice(0, 7));
    await months();
    expect(await months()).toEqual(["2041-05", "2041-04"]);
    world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef, sourceRef: "ch_late1" });
    await handleBillingEvent({ admin, provider: world.provider },
      { provider: name, ref: "evt_1", type: "charge.succeeded", objectRef: "ch_late1", createdAt: iso(JAN), live: false });
    expect(await months()).toEqual(["2041-05", "2041-04", "2041-01"]);
    expect(result()).toBe("matched|1000|1000");
    expect(await months()).toEqual(["2041-05", "2041-04"]);
  });

  it("does not forget an open month from before the first customer", async () => {
    const world = account(), { customerRef, subscriptionRef } = buyer(world, false), owner = world.owners.get(subscriptionRef)!;
    world.add("charge", JAN + DAY, 1000, { customerRef, subscriptionRef });
    // The provider cannot be asked about the subscription yet, so nobody is known.
    world.owners.delete(subscriptionRef);
    expect(await stateOf(world, FEB + DAY)).toBe("mismatched");
    world.owners.set(subscriptionRef, owner);
    runSql(`insert into public.billing_customers (account_id, provider, customer_ref, mode, created_at)
      select user_id, '${name}', '${customerRef}', 'test', '${iso(FEB + 5 * DAY)}' from public.billing_checkouts where id = '${owner.checkoutRef}'`);
    expect(await stateOf(world, MAR + DAY)).toBe("matched");
    expect(result()).toBe("matched|1000|1000");
  });

  it("refuses movements of the other provider mode", async () => {
    const world = account();
    world.add("fee", JAN + DAY, -5, { live: true });
    expect(await run(world, FEB + DAY)).toMatchObject({ failed: 1, periods: [{ periodStart: iso(FEB) }] });
    expect(rows()).toEqual([]);
  });

  it("reads more stored rows than one answer holds", async () => {
    const world = account(), { customerRef } = buyer(world);
    runSql(`insert into public.billing_transactions (provider, transaction_ref, customer_id, mode, kind, status, currency, gross_minor, net_minor, occurred_at)
      select '${name}', 'bulk_' || lpad(i::text, 5, '0'), c.id, 'test', 'charge', 'available', 'USD', 1, 1, '${iso(JAN + DAY)}'
      from generate_series(1, 2100) i, public.billing_customers c where c.customer_ref = '${customerRef}'`);
    await run(world, FEB + DAY);
    expect(result()).toBe("mismatched|2100|0");
  });
});
