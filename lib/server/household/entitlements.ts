import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { featuresFor } from "@/lib/billing/catalog";
import { membershipEnabled, type BillingEnv } from "@/lib/billing/config";
import type { Membership, PaidFeature } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";
import { readMembership } from "@/lib/server/billing/entitlements";
import { planPrice } from "@/lib/server/billing/plan-price";
import { mayView, type HouseholdResource } from "@/lib/server/household/grants";
import { HOUSEHOLD_SEATS, householdFailed, householdIdOf, inviteMember, readHousehold, startHousehold, type Invitation }
  from "@/lib/server/household/members";

/**
 * What a seat in a paid household is worth. Nothing about it is stored: each request looks up the household the
 * account is in now, who pays for it, and what that person's membership gives now. So a removed seat, a closed
 * household, a refund, a dispute and an ended plan all count from the next request, for everybody it covered.
 *
 * - A seat opens the paid features and nothing else. It shows nobody's data to anybody.
 * - The person who started the household pays for it. There is no handover: a new payer starts a new household.
 * - A failed read throws; it never means "allowed".
 */

export type HouseholdEnv = BillingEnv & { HOUSEHOLD_PLAN_ENABLED?: string };

/** The households' own switch, on top of the membership switch. Off unless exactly "1": no sale, no seat, no query. */
export const householdEnabled = (env: HouseholdEnv = process.env): boolean =>
  env.HOUSEHOLD_PLAN_ENABLED === "1" && membershipEnabled(env);

/** Call this first in a household route. */
export function assertHouseholdOn(): void {
  if (!householdEnabled()) throw new HttpError(404, "not_available", "The household plan is not available.");
}

/** The price the server charges for the plan, or null when it cannot be sold: switched off, no valid price, or the price of the other plan. */
export function householdPrice(env: HouseholdEnv = process.env): string | null {
  const ref = env.STRIPE_PRICE_HOUSEHOLD?.trim() ?? "";
  if (!householdEnabled(env) || !/^price_[A-Za-z0-9_]+$/.test(ref) || ref === env.STRIPE_PRICE_INDIVIDUAL?.trim()) return null;
  return ref;
}

const runs = ({ tier, status }: Membership) => tier === "household" && (status === "active" || status === "grace");

/** What the plan of this payer gives to every seat now. A feature the payer has from elsewhere is not passed on. */
async function seatFeatures(admin: SupabaseClient, payerId: string, now: Date, env: HouseholdEnv): Promise<readonly PaidFeature[]> {
  const membership = await readMembership(admin, payerId, now, env);
  return runs(membership) ? featuresFor("household").filter((feature) => membership.features.includes(feature)) : [];
}

/** Who pays for the household the account is in now, or null. */
async function payerOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  const id = await householdIdOf(admin, userId);
  if (!id) return null;
  const { data, error } = await admin.from("households").select("organizer_id").eq("id", id).maybeSingle();
  if (error) throw householdFailed("payer read", error);
  return data?.organizer_id ?? null;
}

/** Whether a seat gives the account this feature now. Says nothing about what the account pays for itself. */
export async function hasSeatFeature(
  admin: SupabaseClient, userId: string, feature: PaidFeature, now: Date = new Date(), env: HouseholdEnv = process.env,
): Promise<boolean> {
  if (!householdEnabled(env) || !featuresFor("household").includes(feature)) return false;
  const payer = await payerOf(admin, userId);
  return payer !== null && payer !== userId && (await seatFeatures(admin, payer, now, env)).includes(feature);
}

/** `mayView` while the household is paid for: the question for a route that shows something another member shared. */
export async function mayViewShared(
  admin: SupabaseClient, viewerId: string, ownerId: string, resource: HouseholdResource,
  now: Date = new Date(), env: HouseholdEnv = process.env,
): Promise<boolean> {
  if (!householdEnabled(env) || !await mayView(admin, viewerId, ownerId, resource)) return false;
  const payer = await payerOf(admin, viewerId);
  return payer !== null && (await seatFeatures(admin, payer, now, env)).includes("shared_planning");
}

export type HouseholdView =
  /** Not in a household, or the payer of one. `offer`: the plan can be bought now. `price`: what it costs, when that could be read. */
  | { role: "none"; offer: boolean; price: string | null; otherPlan: boolean }
  | { role: "payer"; active: boolean; offer: boolean; price: string | null; seats: { used: number; total: number };
      members: { id: string; name: string | null; joinedAt: string }[]; invitations: { id: string; expiresAt: string }[] }
  /** Somebody else pays. Who that is and who else has a seat is not said. */
  | { role: "member"; active: boolean };

/** Enough of an address for the payer to know whom they invited. An address changed since then is not given away. */
export const maskedAddress = (email: string): string => email.replace(/^(.)(?:.*(.))?@/, (_all, first: string, last = "") => `${first}…${last}@`);

async function nameOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  return error || !data.user.email ? null : maskedAddress(data.user.email);
}

/** What the account may know about its household. The payer sees who has a seat and how many are used, never what they do. */
export async function ownHousehold(admin: SupabaseClient, userId: string, now: Date = new Date()): Promise<HouseholdView> {
  assertHouseholdOn();
  const household = await readHousehold(admin, userId, now);
  if (household && !household.isOrganizer) {
    const payer = household.members.find((m) => m.isOrganizer);
    return { role: "member", active: payer !== undefined && (await seatFeatures(admin, payer.userId, now, process.env)).length > 0 };
  }
  const membership = await readMembership(admin, userId, now);
  const active = runs(membership), priceRef = householdPrice();
  const free = membership.status === "free" || membership.status === "expired" || (membership.status === "pending" && membership.tier === "free");
  const offer = free && priceRef !== null;
  const price = offer ? await planPrice(priceRef) : null;
  if (!household && !active) return { role: "none", offer, price, otherPlan: !free && priceRef !== null };
  const others = (household?.members ?? []).filter((m) => !m.isOrganizer);
  const invitations = household?.invitations ?? [];
  return {
    role: "payer", active, offer, price, invitations,
    seats: { used: 1 + others.length + invitations.length, total: HOUSEHOLD_SEATS },
    members: await Promise.all(others.map(async (m) => ({ id: m.userId, name: await nameOf(admin, m.userId), joinedAt: m.joinedAt }))),
  };
}

/** Somebody with a seat in another household cannot start one, so the plan would be paid for nothing. */
export async function assertMayBuy(admin: SupabaseClient, userId: string): Promise<void> {
  const payer = await payerOf(admin, userId);
  if (payer !== null && payer !== userId) {
    throw new HttpError(409, "already_in_household", "You have a seat in a household. Leave it before you buy your own plan.");
  }
}

/** Gives out one seat of a plan that runs now. The first invitation starts the household. */
export async function inviteToSeat(admin: SupabaseClient, payerId: string, email: string): Promise<Invitation> {
  assertHouseholdOn();
  if (!runs(await readMembership(admin, payerId))) {
    throw new HttpError(403, "membership_required", "This needs a household plan that is running.");
  }
  await startHousehold(admin, payerId).catch((e: unknown) => {
    // Started before. Whether it is theirs, `inviteMember` checks.
    if (!(e instanceof HttpError && e.code === "already_in_household")) throw e;
  });
  return inviteMember(admin, payerId, email);
}
