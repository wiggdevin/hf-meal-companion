import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsProviderMode, refundRequestDays, type BillingEnv } from "@/lib/billing/config";
import type { BillingProvider, RefundOffer } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";
import { counted, ledgerFailure } from "@/lib/server/billing/ledger";

/**
 * A customer asks for the first payment back. The rule is `billing_first_payment` in the database. Its rows follow the
 * provider's events and can be some minutes old, so the provider has to agree before a request is offered, stored or
 * confirmed. Nothing here moves money: the holder of the cases key reads the requests, and the owner's own process decides.
 */

const PROVIDER = "stripe";
const DAY_MS = 24 * 60 * 60_000;
const NONE: RefundOffer = { state: "none", amountMinor: null, currency: null };

type Provider = () => Pick<BillingProvider, "refundable">;
type Deps = { admin: SupabaseClient; provider: Provider; env?: BillingEnv; now?: number };
type Payment = { charge_ref: string; amount_minor: number; currency: string; customer_ref: string };
type FirstPayment = Payment & { paid_at: string };
type OpenRow = Payment & { id: string; requested_at: string };

const modeOf = (env?: BillingEnv) => (acceptsProviderMode(true, env) ? "live" : "test");

/** The number of days, or 404: without one there is no button and no list, and nothing is read. */
export function assertRefundsOn(env?: BillingEnv): number {
  const days = refundRequestDays(env);
  if (days === null) throw new HttpError(404, "not_available", "Refund requests are not available.");
  return days;
}
const since = (days: number, now = Date.now()) => new Date(now - days * DAY_MS).toISOString();

/** Whether the provider names the same payment and the same money. Without its answer nothing is said about the payment. */
async function agreed(provider: Provider, payment: Payment): Promise<boolean> {
  try {
    const found = await provider().refundable(payment.customer_ref);
    return found?.chargeRef === payment.charge_ref && found.amountMinor === payment.amount_minor && found.currency === payment.currency;
  } catch (cause) {
    throw new HttpError(502, "provider_unavailable", "Billing is not available right now. Try again.", { cause });
  }
}

/** What the signed-in account may see. `userId` must come from the session, because the read uses the service role. */
export async function refundOffer({ admin, provider, env, now }: Deps, userId: string): Promise<RefundOffer> {
  const days = assertRefundsOn(env), mode = modeOf(env);
  const { rows: [asked] } = counted<{ provider: string; charge_ref: string }>(await admin.from("billing_refund_requests")
    .select("provider, charge_ref", { count: "exact" }).eq("user_id", userId), "refund request read");
  if (asked) {
    const { rows } = counted<{ gross_minor: number }>(await admin.from("billing_transactions").select("gross_minor", { count: "exact" })
      .eq("provider", asked.provider).eq("mode", mode).eq("charge_ref", asked.charge_ref).in("kind", ["charge", "refund"]).neq("status", "failed"),
    "transaction read");
    // A part of it, or a refund that the bank sent back, is not the payment back.
    const back = rows.some((row) => row.gross_minor < 0) && rows.reduce((sum, row) => sum + row.gross_minor, 0) <= 0;
    return { ...NONE, state: back ? "refunded" : "asked" };
  }
  const { rows: [payment] } = counted<FirstPayment>(await admin.rpc("billing_first_payment",
    { p_user: userId, p_provider: PROVIDER, p_mode: mode }, { count: "exact" }), "first payment read");
  if (!payment || Date.parse(payment.paid_at) < Date.parse(since(days, now)) || !await agreed(provider, payment)) return NONE;
  return { state: "available", amountMinor: payment.amount_minor, currency: payment.currency };
}

/** Asks once. A repeat finds the same request. The database checks its rule again and stores the request in one step. */
export async function askRefund(deps: Deps, userId: string): Promise<void> {
  const { admin, env, now } = deps, days = assertRefundsOn(env), { state } = await refundOffer(deps, userId);
  if (state === "asked" || state === "refunded") return;
  const { data, error } = state === "none" ? { data: false, error: null } : await admin.rpc("billing_ask_refund",
    { p_user: userId, p_provider: PROVIDER, p_mode: modeOf(env), p_since: since(days, now) });
  if (error || typeof data !== "boolean") throw ledgerFailure("refund request", error?.code ?? "no_answer");
  if (!data) throw new HttpError(409, "not_refundable", "This payment cannot be refunded here. Write to support.");
}

export type OpenRefund = {
  ref: string; reason: "first_payment"; chargeRef: string; amountMinor: number; currency: string; requestedAt: string;
};
const openRefund = (row: OpenRow): OpenRefund => ({
  ref: `refund_${row.id.replaceAll("-", "")}`, reason: "first_payment", chargeRef: row.charge_ref,
  amountMinor: row.amount_minor, currency: row.currency, requestedAt: new Date(row.requested_at).toISOString(),
});
async function openRows({ admin, env }: Pick<Deps, "admin" | "env">, id: string | null): Promise<OpenRow[]> {
  assertRefundsOn(env);
  return counted<OpenRow>(await admin.rpc("billing_open_refunds",
    { p_provider: PROVIDER, p_mode: modeOf(env), p_id: id }, { count: "exact" }), "refund request read").rows;
}

/**
 * The requests that hold by the stored rows, without anything about the person. The list asks the provider nothing, so
 * one customer it cannot answer for does not hide the others. `confirmedRefund` has to agree before money goes back.
 */
export const openRefunds = async (deps: Pick<Deps, "admin" | "env">): Promise<OpenRefund[]> => (await openRows(deps, null)).map(openRefund);

/** The id behind a reference, or null when it is not one. */
export function refundIdOf(ref: string): string | null {
  const [, ...parts] = /^refund_([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(ref) ?? [];
  return parts.length > 0 ? parts.join("-") : null;
}

/** One request, when it holds by the stored rows and by the provider now. Null when it does not. */
export async function confirmedRefund(deps: Deps, id: string): Promise<OpenRefund | null> {
  const [row] = await openRows(deps, id);
  return row && await agreed(deps.provider, row) ? openRefund(row) : null;
}
