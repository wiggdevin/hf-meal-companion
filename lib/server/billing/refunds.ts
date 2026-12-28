import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsProviderMode, refundRequestDays, type BillingEnv } from "@/lib/billing/config";
import type { BillingProvider, RefundOffer } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";
import { chunks, counted, ledgerFailure } from "@/lib/server/billing/ledger";

/**
 * A customer asks for the first payment back. The rule is `billing_first_payment` in the database. Nothing here
 * moves money: the holder of the cases key reads the open requests, and the owner's own process decides.
 */

const PROVIDER = "stripe";
const DAY_MS = 24 * 60 * 60_000;
/** Subscriptions asked about at the same time. */
const AT_ONCE = 10;
const NONE: RefundOffer = { state: "none", amountMinor: null, currency: null };

type Deps = { admin: SupabaseClient; env?: BillingEnv; now?: number };
type FirstPayment = { charge_ref: string; amount_minor: number; currency: string; paid_at: string; running: string[] };
type OpenRow = { id: string; charge_ref: string; amount_minor: number; currency: string; requested_at: string; running: string[] };

const modeOf = (env?: BillingEnv) => (acceptsProviderMode(true, env) ? "live" : "test");

/** The number of days, or 404: without one there is no button and no list, and nothing is read. */
export function assertRefundsOn(env?: BillingEnv): number {
  const days = refundRequestDays(env);
  if (days === null) throw new HttpError(404, "not_available", "Refund requests are not available.");
  return days;
}
const since = (days: number, now = Date.now()) => new Date(now - days * DAY_MS).toISOString();

/** What the signed-in account may see. `userId` must come from the session, because the read uses the service role. */
export async function refundOffer({ admin, env, now }: Deps, userId: string): Promise<RefundOffer> {
  const days = assertRefundsOn(env);
  const { rows: [asked] } = counted<{ provider: string; charge_ref: string }>(await admin.from("billing_refund_requests")
    .select("provider, charge_ref", { count: "exact" }).eq("user_id", userId), "refund request read");
  if (asked) {
    const { rows } = counted<{ transaction_ref: string }>(await admin.from("billing_transactions")
      .select("transaction_ref", { count: "exact" }).eq("provider", asked.provider).eq("charge_ref", asked.charge_ref).eq("kind", "refund"), "transaction read");
    return { ...NONE, state: rows.length > 0 ? "refunded" : "asked" };
  }
  const { rows: [payment] } = counted<FirstPayment>(await admin.rpc("billing_first_payment",
    { p_user: userId, p_provider: PROVIDER, p_mode: modeOf(env) }, { count: "exact" }), "first payment read");
  if (!payment || Date.parse(payment.paid_at) < Date.parse(since(days, now))) return NONE;
  return { state: "available", amountMinor: payment.amount_minor, currency: payment.currency };
}

/** Asks once. A repeat finds the same request. The database checks the rule and stores the request in one step. */
export async function askRefund({ admin, env, now }: Deps, userId: string): Promise<void> {
  const days = assertRefundsOn(env);
  const { data, error } = await admin.rpc("billing_ask_refund",
    { p_user: userId, p_provider: PROVIDER, p_mode: modeOf(env), p_since: since(days, now) });
  if (error || typeof data !== "boolean") throw ledgerFailure("refund request", error?.code ?? "no_answer");
  if (!data) throw new HttpError(409, "not_refundable", "This payment cannot be refunded here. Write to support.");
}

export type OpenRefund = {
  ref: string; reason: "first_payment"; chargeRef: string; amountMinor: number; currency: string; requestedAt: string;
};

/**
 * The requests that can be granted now, without anything about the person. The stored state follows the provider's
 * events, so somebody may have resumed the membership a moment ago: the provider is asked about each one. Without
 * its answer there is no list, because a request that is missing from the list is taken as withdrawn.
 */
export async function openRefunds({ admin, env, provider }: Deps & { provider: () => Pick<BillingProvider, "retrieve"> }): Promise<OpenRefund[]> {
  assertRefundsOn(env);
  const { rows } = counted<OpenRow>(await admin.rpc("billing_open_refunds",
    { p_provider: PROVIDER, p_mode: modeOf(env) }, { count: "exact" }), "refund request read");
  const open: OpenRefund[] = [];
  for (const some of chunks(rows, AT_ONCE)) {
    const ending = await Promise.all(some.map((row) => allEnding(row.running, provider)));
    open.push(...some.filter((_, i) => ending[i]).map((row) => ({
      ref: `refund_${row.id.replaceAll("-", "")}`, reason: "first_payment" as const, chargeRef: row.charge_ref,
      amountMinor: row.amount_minor, currency: row.currency, requestedAt: new Date(row.requested_at).toISOString(),
    })));
  }
  return open;
}

async function allEnding(running: readonly string[], provider: () => Pick<BillingProvider, "retrieve">): Promise<boolean> {
  try {
    const found = await Promise.all(running.map((ref) => provider().retrieve(ref)));
    return found.every((s) => s.endedAt !== null || s.cancelAtPeriodEnd);
  } catch (cause) {
    throw new HttpError(502, "provider_unavailable", "Billing is not available right now. Try again.", { cause });
  }
}
