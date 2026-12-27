import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CommerceSummaryV1, ProviderMovement } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";

/** The stored money movements and the periods they are counted in. Amounts are signed minor units, as at the provider. */

/** One calendar month in UTC: `start` included, `end` excluded. */
export type Period = { start: string; end: string };
export function monthOf(at: number, shift = 0): Period {
  const date = new Date(at);
  const first = (months: number) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)).toISOString();
  return { start: first(shift), end: first(shift + 1) };
}

export type LedgerScope = { provider: string; mode: "test" | "live" };
export type StoredMovement = {
  transaction_ref: string; kind: ProviderMovement["kind"]; currency: string;
  gross_minor: number; fee_minor: number; tax_minor: number; net_minor: number;
  source_ref: string | null; payout_ref: string | null; occurred_at: string;
};
const COLUMNS = "transaction_ref, kind, currency, gross_minor, fee_minor, tax_minor, net_minor, source_ref, payout_ref, occurred_at";
const PAGE = 1000;
/** References in one request, so that its address stays short. */
const REFS = 100;

/** Holds a code only: the database's message can quote the row. */
export const ledgerFailure = (step: string, code = "unknown") =>
  new HttpError(500, "internal", `billing ${step} failed`, { cause: { code } });

type Listed = { data: unknown; error: { code?: string } | null; count: number | null };
/** Zero rows are believed only with the database's own count, because the client reports an empty 404 the same way. */
export function counted<T>({ data, error, count }: Listed, step: string): { rows: T[]; more: boolean } {
  if (error) throw ledgerFailure(step, error.code);
  if (!Array.isArray(data) || count === null || (data.length === 0 && count > 0)) throw ledgerFailure(step, "no_count");
  return { rows: data as T[], more: count > data.length };
}

/** Every row of a query, in pages, because the database cuts a long answer off without saying so. `page` sorts by `key`. */
async function everyRow<T>(step: string, key: keyof T, page: (after: string) => PromiseLike<Listed>): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const last = all.at(-1);
    const { rows, more } = counted<T>(await page(last ? String(last[key]) : ""), step);
    all.push(...rows);
    if (!more) return all;
  }
}

export const movementsIn = (admin: SupabaseClient, scope: LedgerScope, period: Period): Promise<StoredMovement[]> =>
  everyRow("transaction read", "transaction_ref", (after) => admin.from("billing_transactions").select(COLUMNS, { count: "exact" })
    .eq("provider", scope.provider).eq("mode", scope.mode).gte("occurred_at", period.start).lt("occurred_at", period.end)
    .gt("transaction_ref", after).order("transaction_ref").limit(PAGE));

/** A write that got no answer is no write: the client reports an empty 404 as a success with another status. */
export function written({ error, status }: { error: { code?: string } | null; status: number }, step: string): void {
  if (error || (status !== 200 && status !== 201)) throw ledgerFailure(step, error?.code ?? "not_written");
}

export function chunks<T>(items: readonly T[], size = REFS): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** Which of these movements are stored already. */
export async function storedRefs(admin: SupabaseClient, scope: LedgerScope, refs: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const some of chunks(refs)) {
    const { rows } = counted<{ transaction_ref: string }>(await admin.from("billing_transactions")
      .select("transaction_ref", { count: "exact" }).eq("provider", scope.provider).in("transaction_ref", some), "transaction read");
    for (const row of rows) found.add(row.transaction_ref);
  }
  return found;
}

export type OwnedMovement = { movement: ProviderMovement; customerId: string | null };

/**
 * Stores movements as the provider reports them now. A repeat changes nothing, and a row that is there follows
 * its movement from "pending" to "available". A movement without a payout leaves the stored payout as it is.
 */
export async function saveMovements(admin: SupabaseClient, scope: LedgerScope, owned: readonly OwnedMovement[]): Promise<void> {
  const row = ({ movement: m, customerId }: OwnedMovement) => ({
    provider: scope.provider, transaction_ref: m.ref, customer_id: customerId, mode: scope.mode,
    kind: m.kind, status: m.status, source_ref: m.sourceRef, charge_ref: m.chargeRef, currency: m.currency,
    gross_minor: m.grossMinor, fee_minor: m.feeMinor, tax_minor: m.taxMinor, net_minor: m.netMinor,
    occurred_at: m.occurredAt, available_at: m.availableAt, ...(m.payoutRef === null ? {} : { payout_ref: m.payoutRef }),
  });
  // Rows of one request share their columns, so those with and without a payout go separately.
  for (const same of [owned.filter((o) => o.movement.payoutRef === null), owned.filter((o) => o.movement.payoutRef !== null)]) {
    for (const some of chunks(same, PAGE)) {
      written(await admin.from("billing_transactions").upsert(some.map(row), { onConflict: "provider,transaction_ref" }), "transaction write");
    }
  }
}

type StoredSubscription = {
  subscription_ref: string; state: string; started_at: string; ended_at: string | null; paid_through: string | null;
};
const add = (amounts: readonly number[]): number => amounts.reduce((sum, amount) => sum + amount, 0);

/**
 * The totals of one month's movements. A refund, dispute, fee or tax is a positive number and never below zero. When
 * more of one came back than went out, a won dispute for a payment of an earlier month above all, the rest counts as
 * gross. So `gross - refund - dispute - fee` is always the net of the month.
 */
export function moneyTotals(rows: readonly StoredMovement[]) {
  const of = (kind: StoredMovement["kind"], field: "gross_minor" | "tax_minor") => add(rows.filter((r) => r.kind === kind).map((r) => r[field]));
  const out = {
    refundMinor: 0 - of("refund", "gross_minor"),
    disputeMinor: 0 - of("dispute", "gross_minor"),
    feeMinor: 0 - of("fee", "gross_minor") - add(rows.map((r) => r.fee_minor)),
  };
  let grossMinor = of("charge", "gross_minor");
  for (const key of ["refundMinor", "disputeMinor", "feeMinor"] as const) {
    if (out[key] >= 0) continue;
    grossMinor -= out[key];
    out[key] = 0;
  }
  // Payments that failed after the month in which they were made.
  if (grossMinor < 0) {
    out.refundMinor -= grossMinor;
    grossMinor = 0;
  }
  return { grossMinor, ...out, taxMinor: Math.max(0, of("charge", "tax_minor") + of("refund", "tax_minor")) };
}

/**
 * What reached the bank in the period: the part of each payout that is stored here, whatever month it was earned in.
 * Money that leaves the balance is a payout. Money that comes into it is a payout that came back, or one that the
 * bank had to pay for because more was refunded than earned: both take away. The sign alone decides, because the
 * other movement of the same payout may not be stored yet.
 */
export function settledIn(period: Period, rows: readonly StoredMovement[]): number {
  const [start, end] = [Date.parse(period.start), Date.parse(period.end)];
  const within = rows.filter((r) => r.kind === "payout" && Date.parse(r.occurred_at) >= start && Date.parse(r.occurred_at) < end);
  return add(within.map((payout) => {
    const carried = add(rows.filter((r) => r.kind !== "payout" && r.payout_ref !== null && r.payout_ref === payout.payout_ref).map((r) => r.net_minor));
    return payout.gross_minor < 0 ? carried : 0 - Math.abs(carried);
  }));
}

/**
 * Members at the end of the period or now, and those who began or ended in it. One who never paid is none. Past states
 * are not stored: for an earlier month, a subscription that has not ended counts by its state of today.
 */
export function memberCounts(period: Period, now: number, all: readonly StoredSubscription[]) {
  const [start, end] = [Date.parse(period.start), Date.parse(period.end)];
  const at = Math.min(end, now);
  const within = (time: string | null) => time !== null && Date.parse(time) >= start && Date.parse(time) < end;
  const paid = all.filter((s) => s.state !== "pending" && (s.ended_at === null || s.paid_through !== null));
  return {
    activeSubscriptions: paid.filter((s) => Date.parse(s.started_at) < at
      && (s.ended_at === null ? s.state === "active" || s.state === "grace" : Date.parse(s.ended_at) >= at)).length,
    newSubscriptions: paid.filter((s) => within(s.started_at)).length,
    cancellations: paid.filter((s) => within(s.ended_at)).length,
  };
}

/** The totals of a month, or null when it was never compared with the provider. Holds nothing about one account. */
export async function commerceSummary(
  admin: SupabaseClient, scope: LedgerScope, period: Period, now: number,
): Promise<CommerceSummaryV1 | null> {
  // The comparison first: money that is stored after it then shows as a difference and not as a checked amount.
  const checks = counted<{ currency: string; state: string; expected_minor: number; checked_at: string | null }>(
    await admin.from("billing_reconciliation").select("currency, state, expected_minor, checked_at", { count: "exact" })
      .eq("provider", scope.provider).eq("mode", scope.mode).eq("period_start", period.start).eq("period_end", period.end), "reconciliation read").rows;
  const check = checks.find((c) => c.currency === "USD");
  if (!check || check.checked_at === null) return null;

  const all = await movementsIn(admin, scope, period);
  const rows = all.filter((r) => r.currency === "USD");
  const payouts = [...new Set(rows.flatMap((r) => (r.kind === "payout" && r.payout_ref !== null ? [r.payout_ref] : [])))];
  const carried: StoredMovement[] = [];
  for (const some of chunks(payouts)) {
    carried.push(...await everyRow<StoredMovement>("transaction read", "transaction_ref", (after) => admin.from("billing_transactions")
      .select(COLUMNS, { count: "exact" }).eq("provider", scope.provider).eq("mode", scope.mode).eq("currency", "USD")
      .in("payout_ref", some).gt("transaction_ref", after).order("transaction_ref").limit(PAGE)));
  }
  const subscriptions = await everyRow<StoredSubscription>("subscription read", "subscription_ref", (after) =>
    admin.from("billing_subscriptions").select("subscription_ref, state, started_at, ended_at, paid_through", { count: "exact" })
      .eq("provider", scope.provider).eq("mode", scope.mode).lt("started_at", period.end)
      .or(`ended_at.is.null,ended_at.gte.${period.start}`)
      .gt("subscription_ref", after).order("subscription_ref").limit(PAGE));

  return {
    version: 1, mode: scope.mode, periodStart: period.start, periodEnd: period.end, currency: "USD",
    ...memberCounts(period, now, subscriptions), ...moneyTotals(rows), settledMinor: settledIn(period, carried),
    // Only a month that has ended can match. Another currency or an adjustment is in none of the totals.
    reconciled: checks.every((c) => c.state === "matched") && rows.length === all.length
      && add(rows.map((r) => r.net_minor)) === check.expected_minor
      && add(rows.filter((r) => r.kind === "adjustment").map((r) => r.gross_minor)) === 0,
    observedAt: new Date(check.checked_at).toISOString(),
  };
}
