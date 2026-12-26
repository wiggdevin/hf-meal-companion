import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { featuresFor, isPaidTier, type PaidTier } from "@/lib/billing/catalog";
import { acceptsProviderMode, tierForPrice, type BillingEnv } from "@/lib/billing/config";
import type { ProviderEvent, ProviderMovement, ProviderSubscription } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";
import type { CheckoutProvider } from "@/lib/server/billing/stripe";
import { transition } from "@/lib/server/billing/transition";

/**
 * Turns payment events into access. An event only says what to look at: the state always comes from the
 * provider, read again now. So events may repeat, arrive in any order, get lost or overlap, and the stored
 * state still ends where the provider is.
 */

export type SyncDeps = {
  admin: SupabaseClient;
  provider: Pick<CheckoutProvider, "retrieve" | "cancel" | "movements" | "readCheckout">;
  env?: BillingEnv;
};
export type SyncEvent = ProviderEvent & { provider: string };

export type SyncOutcome =
  /** Written, the same as before, or older than what another run has stored. */
  | "applied" | "unchanged" | "stale"
  /** Written, but the price is not one that is sold now, so the known tier was kept. */
  | "applied_price_unknown"
  /** Not written: no tier is known for its price. */
  | "price_unknown"
  /** Not written: the first payment is still open. */
  | "not_paid_yet"
  /** Nothing of this server: another product, or the other provider mode. */
  | "not_ours" | "other_mode"
  /** Its account is gone, so the subscription was ended at the provider. */
  | "cancelled_no_account"
  | "checkout_expired" | "checkout_closed" | "no_movement" | "recorded" | "ignored";

type CustomerRow = { id: string; account_id: string | null };
type CheckoutRow = { user_id: string; tier: string; price_ref: string };
type StoredRow = { revision: number; tier: string; price_ref: string; payment_failed_at: string | null };
type MoneyRow = { kind: ProviderMovement["kind"]; source_ref: string | null; gross_minor: number; occurred_at: string };

const ATTEMPTS = 4;
const MAX_PAGES = 20;
/** A first charge can carry a time just before the start of its subscription. */
const START_SLACK_MS = 60 * 60_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Holds a code only: the database's message can quote the row. */
const failed = (step: string, code = "unknown") => new HttpError(500, "internal", `billing ${step} failed`, { cause: { code } });

type Listed = { data: unknown; error: { code?: string } | null; count: number | null };
/** Zero rows are believed only with the database's own count, because the client reports an empty 404 the same way. */
function listed<T>({ data, error, count }: Listed, step: string): T[] {
  if (error) throw failed(step, error.code);
  if (!Array.isArray(data) || count !== data.length) throw failed(step, "no_count");
  return data as T[];
}
const COUNTED = { count: "exact" } as const;

async function customerOf(admin: SupabaseClient, provider: string, customerRef: string): Promise<CustomerRow | null> {
  const found = await admin.from("billing_customers").select("id, account_id", COUNTED)
    .eq("provider", provider).eq("customer_ref", customerRef);
  return listed<CustomerRow>(found, "customer read")[0] ?? null;
}

/**
 * Names the account behind a provider customer. The first time, that is the account that opened the
 * checkout. No checkout row any more means that its account was deleted: the row goes with the account.
 */
async function linkCustomer(
  admin: SupabaseClient, provider: string, current: ProviderSubscription, checkout: CheckoutRow | null,
): Promise<CustomerRow> {
  const { data, error } = await admin.from("billing_customers").insert({
    account_id: checkout?.user_id ?? null, provider, customer_ref: current.customerRef, mode: current.live ? "live" : "test",
  }).select("id, account_id");
  const row = (data as CustomerRow[] | null)?.[0];
  if (row) return row;
  // Another run was first. If not, the account already has another customer, and a person has to look.
  const other = error?.code === "23505" ? await customerOf(admin, provider, current.customerRef) : null;
  if (!other) throw failed("customer link", error?.code);
  return other;
}

/** True while the newest payment for this subscription is refunded or disputed in full. Asks the provider only when money moved back. */
async function moneyIsBack({ admin, provider }: SyncDeps, customerId: string, current: ProviderSubscription): Promise<boolean> {
  const since = new Date(Date.parse(current.startedAt) - START_SLACK_MS).toISOString();
  const found = await admin.from("billing_transactions").select("kind, source_ref, gross_minor, occurred_at")
    .eq("customer_id", customerId).in("kind", ["charge", "refund", "dispute"]).gte("occurred_at", since)
    .order("occurred_at", { ascending: false }).limit(100);
  if (found.error || !found.data) throw failed("transaction read", found.error?.code);
  const rows = found.data as MoneyRow[];
  const paid = rows.find((row) => row.kind === "charge" && row.gross_minor > 0);
  if (!paid?.source_ref) return false;
  const paidAt = Date.parse(paid.occurred_at);
  if (!rows.some((row) => row.gross_minor < 0 && Date.parse(row.occurred_at) >= paidAt)) return false;
  const behind = (await allMovements(provider, paid.source_ref))
    .filter((m) => m.subscriptionRef === current.ref && m.status !== "failed" && ["charge", "refund", "dispute"].includes(m.kind));
  return behind.length > 0 && behind.reduce((sum, m) => sum + m.grossMinor, 0) <= 0;
}

async function allMovements(provider: SyncDeps["provider"], objectRef: string): Promise<ProviderMovement[]> {
  const all: ProviderMovement[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { movements, nextCursor } = await provider.movements({ objectRef }, cursor);
    all.push(...movements);
    if (nextCursor === null) return all;
    cursor = nextCursor;
  }
  throw failed("movement read", "too_many_pages");
}

/**
 * Reads one subscription at the provider and stores its state together with the access it gives.
 * Safe to repeat and to overlap: a run that was overtaken reads everything again.
 */
export async function syncSubscription(
  deps: SyncDeps, providerName: string, subscriptionRef: string, signal?: AbortSignal,
): Promise<SyncOutcome> {
  const { admin, provider, env } = deps;
  let cancelled = false;
  let last: "stale" | "conflict" = "conflict";
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    signal?.throwIfAborted();
    // The stored revision before the provider, so that a write in between is noticed.
    const stored = listed<StoredRow>(await admin.from("billing_subscriptions")
      .select("revision, tier, price_ref, payment_failed_at", COUNTED).eq("subscription_ref", subscriptionRef), "subscription read")[0];
    let current = await provider.retrieve(subscriptionRef);
    if (!acceptsProviderMode(current.live, env)) return "other_mode";

    let customer = await customerOf(admin, providerName, current.customerRef);
    // Our own checkouts carry their id. Without one and without a known customer it was sold somewhere else.
    const checkoutRef = current.checkoutRef !== null && UUID.test(current.checkoutRef) ? current.checkoutRef : null;
    if (!customer && !checkoutRef) return "not_ours";
    const checkout = checkoutRef && !stored ? listed<CheckoutRow>(await admin.from("billing_checkouts")
      .select("user_id, tier, price_ref", COUNTED).eq("id", checkoutRef), "checkout read")[0] ?? null : null;
    // The person is still on the payment page. The account may not count as a member yet.
    if (!stored && checkout && current.status === "incomplete" && current.endedAt === null) return "not_paid_yet";
    signal?.throwIfAborted();
    customer ??= await linkCustomer(admin, providerName, current, checkout);

    if (customer.account_id === null && current.endedAt === null) {
      signal?.throwIfAborted();
      current = await provider.cancel(subscriptionRef, `no-account-${subscriptionRef}`);
      cancelled = true;
    }

    // A changed or withdrawn price never takes a running membership away: the last known tier stays.
    const samePrice = [stored, checkout].find((row) => row?.price_ref === current.priceRef)?.tier;
    const sold: PaidTier | null = isPaidTier(samePrice) ? samePrice : tierForPrice(current.priceRef, env);
    const tier = sold ?? stored?.tier ?? checkout?.tier;
    if (sold === null) console.error("billing: a subscription has a price that is not sold", { kept: tier ?? "none" });
    if (!isPaidTier(tier)) return cancelled ? "cancelled_no_account" : "price_unknown";

    const failedAt = stored?.payment_failed_at ?? null;
    let next = transition(current, failedAt);
    if (next.accessUntil !== null && await moneyIsBack(deps, customer.id, current)) next = transition(current, failedAt, true);

    signal?.throwIfAborted();
    const { data, error } = await admin.rpc("billing_apply_subscription", {
      p_expected_revision: stored?.revision ?? 0, p_provider: providerName, p_mode: current.live ? "live" : "test",
      p_customer_ref: current.customerRef, p_subscription_ref: current.ref, p_price_ref: current.priceRef,
      p_tier: tier, p_state: next.state, p_paid_through: current.paidThrough, p_cancel_at_end: current.cancelAtPeriodEnd,
      p_started_at: current.startedAt, p_payment_failed_at: next.paymentFailedAt, p_grace_until: next.graceUntil,
      p_ended_at: current.endedAt, p_provider_updated_at: current.providerTime,
      p_features: next.accessUntil === null ? [] : [...featuresFor(tier)], p_access_until: next.accessUntil,
    });
    if (error?.code === "40001") continue; // The customer got its account just now.
    const status = (data as { status: string }[] | null)?.[0]?.status;
    if (error || !status) throw failed("subscription write", error?.code);
    if (status === "stale" || status === "conflict") { last = status; continue; }

    if (checkoutRef) await completeCheckout(admin, checkoutRef);
    if (cancelled) return "cancelled_no_account";
    if (sold === null) return "applied_price_unknown";
    return status === "applied" ? "applied" : "unchanged";
  }
  // Every fresh read was older than what is stored: the stored state is the newer one.
  if (last === "stale") return "stale";
  throw failed("subscription write", "conflict");
}

/** After the subscription, never before: an account with neither could buy a second one. A row that is failed or gone stays so. */
async function completeCheckout(admin: SupabaseClient, checkoutRef: string): Promise<void> {
  const { error } = await admin.from("billing_checkouts").update({ state: "completed" }).eq("id", checkoutRef).eq("state", "open");
  if (error) throw failed("checkout update", error.code);
}

/** A checkout nobody paid. Lets the account start another one. */
async function syncCheckout({ admin, provider }: SyncDeps, sessionRef: string): Promise<SyncOutcome> {
  const open = listed<{ id: string }>(await admin.from("billing_checkouts").select("id", COUNTED)
    .eq("session_ref", sessionRef).eq("state", "open"), "checkout read");
  if (open.length === 0) return "checkout_closed";
  if ((await provider.readCheckout(sessionRef)).state !== "expired") return "ignored";
  const { error } = await admin.from("billing_checkouts").update({ state: "expired" }).eq("session_ref", sessionRef).eq("state", "open");
  if (error) throw failed("checkout update", error.code);
  return "checkout_expired";
}

/**
 * Keeps the money movements of known customers, then looks again at the subscriptions they paid for. A row
 * that is there stays as it is, so an overlapping older read cannot undo what the reconciliation wrote.
 */
async function syncMoney(deps: SyncDeps, event: SyncEvent, signal?: AbortSignal): Promise<SyncOutcome> {
  const movements = await allMovements(deps.provider, event.objectRef);
  if (movements.length === 0) {
    // The provider can report a payment up to an hour before its movement exists. A failed one never gets any.
    if (event.type === "charge.succeeded") throw failed("movement read", "not_there_yet");
    return "no_movement";
  }
  if (movements.some((m) => m.live !== event.live)) return "other_mode";
  const subscriptions = [...new Set(movements.flatMap((m) => m.subscriptionRef ?? []))];
  const customers = new Map<string, string>();
  const findCustomers = async () => {
    for (const ref of new Set(movements.flatMap((m) => m.customerRef ?? []))) {
      const row = await customerOf(deps.admin, event.provider, ref);
      if (row) customers.set(ref, row.id);
    }
  };

  await findCustomers();
  if (customers.size === 0 && subscriptions.length > 0) {
    // The first payment can be reported before its subscription, which is what names the customer.
    for (const ref of subscriptions) {
      if (await syncSubscription(deps, event.provider, ref, signal) === "not_paid_yet") throw failed("movement read", "not_paid_yet");
    }
    await findCustomers();
  }
  const rows = movements.flatMap((m) => {
    const customerId = m.customerRef === null ? undefined : customers.get(m.customerRef);
    return customerId === undefined ? [] : [{
      provider: event.provider, transaction_ref: m.ref, customer_id: customerId, mode: m.live ? "live" : "test",
      kind: m.kind, status: m.status, source_ref: m.sourceRef, currency: m.currency,
      gross_minor: m.grossMinor, fee_minor: m.feeMinor, tax_minor: m.taxMinor, net_minor: m.netMinor,
      occurred_at: m.occurredAt, available_at: m.availableAt, payout_ref: m.payoutRef,
    }];
  });
  if (rows.length === 0) return "not_ours";
  signal?.throwIfAborted();
  const { error } = await deps.admin.from("billing_transactions")
    .upsert(rows, { onConflict: "provider,transaction_ref", ignoreDuplicates: true });
  if (error) throw failed("transaction write", error.code);

  let outcome: SyncOutcome = "recorded";
  for (const ref of subscriptions) outcome = await syncSubscription(deps, event.provider, ref, signal);
  return outcome;
}

/**
 * The handler of the billing job: one stored event in, a short outcome code out. Throws to be tried again.
 *
 * The provider has to send: `checkout.session.completed` and `.expired`, `customer.subscription.*`,
 * `invoice.paid` and `.payment_failed`, `charge.succeeded`, `charge.updated`, `charge.refunded`,
 * `refund.updated` and `charge.dispute.*`. Without `charge.succeeded` a refund or a dispute cannot be tied to a payment.
 */
export async function handleBillingEvent(deps: SyncDeps, event: SyncEvent, signal?: AbortSignal): Promise<SyncOutcome> {
  if (!acceptsProviderMode(event.live, deps.env)) return "other_mode";
  const ref = event.objectRef;
  if (ref.startsWith("sub_")) return syncSubscription(deps, event.provider, ref, signal);
  if (ref.startsWith("cs_")) return syncCheckout(deps, ref);
  if (/^(ch|py|re|pyr|dp|du)_/.test(ref)) return syncMoney(deps, event, signal);
  return "ignored";
}
