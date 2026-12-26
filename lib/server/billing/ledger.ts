import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderMovement } from "@/lib/billing/contracts";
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

/** Every stored movement of a period, in pages, because the database cuts a long answer off without saying so. */
export async function movementsIn(admin: SupabaseClient, scope: LedgerScope, period: Period): Promise<StoredMovement[]> {
  const all: StoredMovement[] = [];
  for (;;) {
    const page = counted<StoredMovement>(await admin.from("billing_transactions").select(COLUMNS, { count: "exact" })
      .eq("provider", scope.provider).eq("mode", scope.mode).gte("occurred_at", period.start).lt("occurred_at", period.end)
      .gt("transaction_ref", all.at(-1)?.transaction_ref ?? "").order("transaction_ref").limit(PAGE), "transaction read");
    all.push(...page.rows);
    if (!page.more) return all;
  }
}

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
    kind: m.kind, status: m.status, source_ref: m.sourceRef, currency: m.currency,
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
