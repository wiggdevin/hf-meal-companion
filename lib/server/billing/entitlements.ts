import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PLANS, isPaidTier } from "@/lib/billing/catalog";
import { acceptsProviderMode, membershipEnabled, type BillingEnv } from "@/lib/billing/config";
import type { Membership, PaidFeature } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";
import type { SubscriptionState } from "@/lib/server/billing/transition";

/**
 * What an account has paid for. Access comes only from `billing_entitlements`: the row's mode is the mode of
 * this server, it is not revoked, and now lies in [valid_from, valid_until). With membership off, or in a
 * preview, nothing is read and nobody has a paid feature. A failed read throws; it never means "allowed".
 */

type EntitlementRow = {
  feature: PaidFeature; source_ref: string; mode: string;
  valid_from: string; valid_until: string | null; revoked_at: string | null;
};
type SubscriptionRow = {
  id: string; mode: string; tier: string; state: SubscriptionState; paid_through: string | null;
  cancel_at_end: boolean; started_at: string; grace_until: string | null; ended_at: string | null; revision: number;
};

const FREE: Membership = {
  tier: "free", status: "free", effectiveUntil: null, cancelAtPeriodEnd: false, features: PLANS.free.features, revision: 0,
};

/** Keeps the database's code and drops its message, which can quote the row. */
function rowsFrom<T>(result: { data: unknown; error: { code?: string } | null }, step: string): T[] {
  if (result.error || !Array.isArray(result.data)) {
    throw new HttpError(500, "internal", `membership ${step} failed`, { cause: { code: result.error?.code ?? "no_rows" } });
  }
  return result.data as T[];
}

const iso = (at: string | null): string | null => (at === null ? null : new Date(at).toISOString());

async function openEntitlements(
  admin: SupabaseClient, userId: string, now: Date, env: BillingEnv, feature?: PaidFeature,
): Promise<EntitlementRow[]> {
  const query = admin.from("billing_entitlements")
    .select("feature, source_ref, mode, valid_from, valid_until, revoked_at").eq("user_id", userId);
  const rows = rowsFrom<EntitlementRow>(await (feature ? query.eq("feature", feature) : query), "access read");
  const at = now.getTime();
  return rows.filter((row) => acceptsProviderMode(row.mode === "live", env) && row.revoked_at === null
    && Date.parse(row.valid_from) <= at && (row.valid_until === null || at < Date.parse(row.valid_until)));
}

/** Whether the account may use one paid feature now. The check for a server route; one query. */
export async function hasPaidFeature(
  admin: SupabaseClient, userId: string, feature: PaidFeature, now: Date = new Date(), env: BillingEnv = process.env,
): Promise<boolean> {
  if (!membershipEnabled(env)) return false;
  return (await openEntitlements(admin, userId, now, env, feature)).length > 0;
}

/** The stored state, or what it has become if its access ran out and no event has said so. */
function statusNow(row: SubscriptionRow, hasAccess: boolean): SubscriptionState {
  if (hasAccess || (row.state !== "active" && row.state !== "grace")) return row.state;
  return row.cancel_at_end ? "expired" : "suspended";
}

function endOf(row: SubscriptionRow, status: SubscriptionState): string | null {
  switch (status) {
    case "active": return iso(row.paid_through);
    case "grace": return iso(row.grace_until);
    case "expired": return iso(row.ended_at ?? row.paid_through);
    default: return null;
  }
}

/**
 * The account's own membership, safe to send to it: no provider reference, price or other account.
 *
 * - `status` is "active" or "grace" only while a subscription gives access, so `features` and `status` agree.
 * - `effectiveUntil`: the end of the paid period, the end of the grace period, or when it ended.
 * - "pending": no running subscription, and a checkout is open. It says nothing about whether somebody paid.
 * - A feature granted without a subscription is in `features` and leaves `tier` and `status` as they are.
 */
export async function readMembership(
  admin: SupabaseClient, userId: string, now: Date = new Date(), env: BillingEnv = process.env,
): Promise<Membership> {
  if (!membershipEnabled(env)) return FREE;
  const open = await openEntitlements(admin, userId, now, env);
  const features = [...new Set(open.map((row) => row.feature))].sort();

  const [customer] = rowsFrom<{ id: string }>(
    await admin.from("billing_customers").select("id").eq("account_id", userId), "customer read");
  const stored = customer ? rowsFrom<SubscriptionRow>(await admin.from("billing_subscriptions")
    .select("id, mode, tier, state, paid_through, cancel_at_end, started_at, grace_until, ended_at, revision")
    .eq("customer_id", customer.id), "subscription read") : [];
  // The one that gives access, else one that still runs, else the newest.
  const ranked = stored.filter((row) => acceptsProviderMode(row.mode === "live", env)).map((row) => {
    const hasAccess = open.some((e) => e.source_ref === row.id);
    const status = statusNow(row, hasAccess);
    return { row, status, rank: hasAccess ? 2 : status === "expired" ? 0 : 1 };
  }).sort((a, b) => b.rank - a.rank || Date.parse(b.row.started_at) - Date.parse(a.row.started_at));
  const best = ranked[0];

  if (!best || best.rank === 0) {
    const waiting = rowsFrom<{ id: string }>(await admin.from("billing_checkouts").select("id")
      .eq("user_id", userId).eq("state", "open").not("session_ref", "is", null).gt("expires_at", now.toISOString()), "checkout read");
    if (waiting.length > 0) return { ...FREE, status: "pending", features, revision: best?.row.revision ?? 0 };
  }
  if (!best) return { ...FREE, features };
  return {
    tier: isPaidTier(best.row.tier) ? best.row.tier : "free",
    status: best.status,
    effectiveUntil: endOf(best.row, best.status),
    cancelAtPeriodEnd: best.row.cancel_at_end && best.status !== "expired",
    features,
    revision: best.row.revision,
  };
}
