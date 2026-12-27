import "server-only";
import { acceptsProviderMode } from "@/lib/billing/config";
import type { MovementQuery, ProviderMovement } from "@/lib/billing/contracts";
import { chunks, counted, ledgerFailure, monthOf, movementsIn, saveMovements, storedRefs, written,
  type LedgerScope, type OwnedMovement, type Period, type StoredMovement } from "@/lib/server/billing/ledger";
import { syncSubscription, type SyncDeps } from "@/lib/server/billing/sync";

/**
 * Compares the stored money with the provider's own list, month by month, and adds what is missing. The provider
 * account may also sell other things: a payment of a customer who is not known here is left out. Fees, payouts and
 * adjustments that name no customer belong to the whole account, and they are kept.
 */

export type ReconcileState = "pending" | "matched" | "mismatched";
export type ReconcileReport = {
  periods: { periodStart: string; state: ReconcileState }[];
  /** Months that could not be read or written. The next run tries them again. */
  failed: number;
  /** The time was up before every month was done. */
  incomplete?: true;
};

/** How long after its end a month may still get a movement that belongs to it. */
export const CLOSING_MS = 2 * 60 * 60_000;
const ACCOUNT_KINDS: readonly ProviderMovement["kind"][] = ["fee", "payout", "adjustment"];

class OutOfTime extends Error {}
type Run = {
  deps: SyncDeps; scope: LedgerScope;
  /** Throws when the time is up. Called before each call to the provider. */
  tick(): void;
  customers: Map<string, string>;
  /** What came of looking at a subscription, once per run. Null: it failed. */
  synced: Map<string, string | null>;
};

async function allMovements({ deps, tick }: Run, query: MovementQuery): Promise<ProviderMovement[]> {
  // By reference: a movement that comes twice counts once.
  const all = new Map<string, ProviderMovement>();
  let cursor: string | undefined;
  for (;;) {
    tick();
    const { movements, nextCursor } = await deps.provider.movements(query, cursor);
    for (const m of movements) {
      if (!acceptsProviderMode(m.live, deps.env)) throw ledgerFailure("movement read", "other_mode");
      all.set(m.ref, m);
    }
    if (nextCursor === null) return [...all.values()];
    if (nextCursor === cursor) throw ledgerFailure("movement read", "same_page");
    cursor = nextCursor;
  }
}

async function findCustomers({ deps, scope, customers }: Run, movements: readonly ProviderMovement[]): Promise<void> {
  const refs = [...new Set(movements.flatMap((m) => m.customerRef ?? []))].filter((ref) => !customers.has(ref));
  for (const some of chunks(refs)) {
    const { rows } = counted<{ id: string; customer_ref: string }>(await deps.admin.from("billing_customers")
      .select("id, customer_ref", { count: "exact" }).eq("provider", scope.provider).in("customer_ref", some), "customer read");
    for (const row of rows) customers.set(row.customer_ref, row.id);
  }
}

/** Looks at a subscription again, as its missed event would have done. */
async function sync({ deps, scope, tick, synced }: Run, ref: string): Promise<void> {
  if (synced.has(ref)) return;
  tick();
  try {
    synced.set(ref, await syncSubscription(deps, scope.provider, ref));
  } catch (e) {
    console.error("billing reconciliation: a subscription could not be read", { error: e instanceof Error ? e.name : "unknown" });
    synced.set(ref, null);
  }
}

/**
 * Finds the movements that belong here. A new one first brings its subscription up to date, because its event may
 * have been missed. `unclear` counts those that may belong here but cannot be stored: a person or the next run has to look.
 */
async function claim(run: Run, movements: readonly ProviderMovement[]): Promise<{ owned: OwnedMovement[]; unclear: number }> {
  const known = await storedRefs(run.deps.admin, run.scope, movements.map((m) => m.ref));
  const fresh = movements.filter((m) => !known.has(m.ref));
  for (const m of fresh) if (m.subscriptionRef !== null) await sync(run, m.subscriptionRef);
  await findCustomers(run, movements);

  const owned: OwnedMovement[] = [];
  let unclear = 0;
  for (const movement of movements) {
    const { kind, customerRef, subscriptionRef, ref } = movement;
    const outcome = subscriptionRef === null || known.has(ref) ? undefined : run.synced.get(subscriptionRef);
    const customerId = customerRef === null ? undefined : run.customers.get(customerRef);
    if (outcome === null) unclear += 1;
    else if (customerId !== undefined) owned.push({ movement, customerId });
    else if (customerRef === null && subscriptionRef === null) {
      if (ACCOUNT_KINDS.includes(kind)) owned.push({ movement, customerId: null });
    } else if (known.has(ref) || (outcome !== undefined && outcome !== "not_ours")) unclear += 1;
  }
  return { owned, unclear };
}

/**
 * Notes on every movement which payout carried it. The payout's own row is written only after that, so a stored
 * payout means that its contents are known. False when they do not add up to the payout: the provider lists the
 * contents a little later, and never for a payout that was made by hand.
 */
async function recordPayout(run: Run, payoutRef: string): Promise<boolean> {
  const carried = await allMovements(run, { objectRef: payoutRef });
  const contents = carried.filter((m) => m.kind !== "payout");
  const total = contents.reduce((sum, m) => sum + m.netMinor, 0);
  if (contents.length === 0 || !carried.some((m) => m.kind === "payout" && m.netMinor + total === 0)) return false;
  const { owned, unclear } = await claim(run, contents);
  await saveMovements(run.deps.admin, run.scope, owned);
  return unclear === 0;
}

const netIn = (rows: readonly StoredMovement[], currency: string): number =>
  rows.reduce((sum, r) => (r.currency === currency ? sum + r.net_minor : sum), 0);

const same = (m: ProviderMovement, row: StoredMovement | undefined): boolean => row !== undefined
  && row.kind === m.kind && row.currency === m.currency && row.gross_minor === m.grossMinor
  && row.fee_minor === m.feeMinor && row.tax_minor === m.taxMinor && row.net_minor === m.netMinor;

async function reconcileMonth(run: Run, period: Period, startedAt: number): Promise<ReconcileState> {
  const { admin } = run.deps;
  const { owned, unclear } = await claim(run, await allMovements(run, { from: period.start, to: period.end }));
  const payouts = owned.filter((o) => o.movement.kind === "payout");
  await saveMovements(admin, run.scope, owned.filter((o) => o.movement.kind !== "payout"));

  const done = await storedRefs(admin, run.scope, payouts.map((o) => o.movement.ref));
  for (const payout of payouts) {
    const { ref, sourceRef } = payout.movement;
    if (done.has(ref) || (sourceRef !== null && await recordPayout(run, sourceRef))) await saveMovements(admin, run.scope, [payout]);
  }

  const stored = new Map((await movementsIn(admin, run.scope, period)).map((row) => [row.transaction_ref, row]));
  const reported = new Set(owned.map((o) => o.movement.ref));
  const ended = startedAt >= Date.parse(period.end);
  // While the month runs, an event may have stored a movement after the list was read.
  const complete = unclear === 0 && owned.every((o) => same(o.movement, stored.get(o.movement.ref)))
    && (!ended || [...stored.keys()].every((ref) => reported.has(ref)));
  const state = !complete ? "mismatched" : startedAt < Date.parse(period.end) + CLOSING_MS ? "pending" : "matched";

  const rows = [...stored.values()];
  const currencies = new Set(["USD", ...rows.map((r) => r.currency), ...owned.map((o) => o.movement.currency)]);
  written(await admin.from("billing_reconciliation").upsert([...currencies].map((currency) => ({
    ...run.scope, period_start: period.start, period_end: period.end, currency, state, checked_at: new Date(startedAt).toISOString(),
    expected_minor: netIn(rows, currency),
    observed_minor: owned.reduce((sum, { movement: m }) => (m.currency === currency ? sum + m.netMinor : sum), 0),
  })), { onConflict: "provider,mode,period_start,period_end,currency" }), "reconciliation write");
  return state;
}

type Check = { period_start: string; currency: string; state: string; expected_minor: number };
/** False when a movement came into a matched month later, for example with a customer who was linked after it. */
async function stillMatches({ deps, scope }: Run, month: Period, checks: readonly Check[]): Promise<boolean> {
  if (checks.length === 0 || checks.some((c) => c.state !== "matched")) return false;
  const rows = await movementsIn(deps.admin, scope, month);
  return rows.every((r) => checks.some((c) => c.currency === r.currency))
    && checks.every((c) => netIn(rows, c.currency) === c.expected_minor);
}

/**
 * This month and the last one, and every earlier month that does not match, back to the first customer or to the
 * oldest month that is still open. The newest first.
 */
async function openMonths(run: Run, now: number): Promise<Period[]> {
  const { deps: { admin }, scope } = run;
  const first = counted<{ created_at: string }>(await admin.from("billing_customers").select("created_at", { count: "exact" })
    .eq("provider", scope.provider).eq("mode", scope.mode).order("created_at").limit(1), "customer read").rows[0];
  const oldest = counted<{ period_start: string }>(await admin.from("billing_reconciliation").select("period_start", { count: "exact" })
    .eq("provider", scope.provider).eq("mode", scope.mode).neq("state", "matched").order("period_start").limit(1), "reconciliation read").rows[0];
  const since = Math.min(Date.parse(monthOf(now, -1).start), ...[first?.created_at, oldest?.period_start].flatMap((t) => (t ? [Date.parse(t)] : [])));
  const checks = counted<Check>(await admin.from("billing_reconciliation")
    .select("period_start, currency, state, expected_minor", { count: "exact" }).eq("provider", scope.provider).eq("mode", scope.mode)
    .gte("period_start", monthOf(since).start), "reconciliation read").rows;
  const months: Period[] = [];
  for (let back = 0; ; back -= 1) {
    const month = monthOf(now, back);
    const start = Date.parse(month.start);
    if (Date.parse(month.end) <= since) return months;
    if (back >= -1 || !await stillMatches(run, month, checks.filter((c) => Date.parse(c.period_start) === start))) months.push(month);
  }
}

/** Safe to repeat and to overlap. `deadline` is in epoch ms; a month that was cut off keeps its earlier result. */
export async function reconcileBilling(
  deps: SyncDeps, options: { provider: string; deadline: number; now?: () => number },
): Promise<ReconcileReport> {
  const { provider, deadline, now = Date.now } = options;
  const run: Run = {
    deps, scope: { provider, mode: acceptsProviderMode(true, deps.env) ? "live" : "test" },
    tick: () => { if (now() >= deadline) throw new OutOfTime(); },
    customers: new Map(), synced: new Map(),
  };
  const report: ReconcileReport = { periods: [], failed: 0 };
  for (const period of await openMonths(run, now())) {
    try {
      report.periods.push({ periodStart: period.start, state: await reconcileMonth(run, period, now()) });
    } catch (e) {
      if (e instanceof OutOfTime) return { ...report, incomplete: true };
      // The name only: a provider's message can hold customer details.
      console.error("billing reconciliation failed for a month", { periodStart: period.start, error: e instanceof Error ? e.name : "unknown" });
      report.failed += 1;
    }
  }
  return report;
}
