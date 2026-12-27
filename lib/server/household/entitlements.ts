import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { featuresFor } from "@/lib/billing/catalog";
import { acceptsProviderMode, householdEnabled, householdPrice, type BillingEnv } from "@/lib/billing/config";
import type { Membership, PaidFeature } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";
import { RESUME_MS, startCheckout } from "@/lib/server/billing/checkout";
import { readMembership } from "@/lib/server/billing/entitlements";
import { planPrice } from "@/lib/server/billing/plan-price";
import type { CheckoutProvider } from "@/lib/server/billing/stripe";
import { mayView, type HouseholdResource } from "@/lib/server/household/grants";
import { HOUSEHOLD_SEATS, acceptInvitation, householdFailed, householdIdOf, inviteMember, readHousehold, startHousehold, type Invitation }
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

/** Call this first in a household route. */
export function assertHouseholdOn(): void {
  if (!householdEnabled()) throw new HttpError(404, "not_available", "The household plan is not available.");
}

const runs = ({ tier, status }: Membership) => tier === "household" && (status === "active" || status === "grace");

/** What the plan of this payer gives to every seat now. A feature the payer has from elsewhere is not passed on. */
async function seatFeatures(admin: SupabaseClient, payerId: string, now: Date, env: BillingEnv): Promise<readonly PaidFeature[]> {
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
  admin: SupabaseClient, userId: string, feature: PaidFeature, now: Date = new Date(), env: BillingEnv = process.env,
): Promise<boolean> {
  if (!householdEnabled(env) || !featuresFor("household").includes(feature)) return false;
  const payer = await payerOf(admin, userId);
  return payer !== null && payer !== userId && (await seatFeatures(admin, payer, now, env)).includes(feature);
}

/** `mayView` while the household is paid for: the question for a route that shows something another member shared. */
export async function mayViewShared(
  admin: SupabaseClient, viewerId: string, ownerId: string, resource: HouseholdResource,
  now: Date = new Date(), env: BillingEnv = process.env,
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
  /** Somebody else pays. Who that is and who else has a seat is not said. `ownPlan`: the account pays for one of its own too. */
  | { role: "member"; active: boolean; ownPlan: boolean };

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
    const active = payer !== undefined && (await seatFeatures(admin, payer.userId, now, process.env)).length > 0;
    return { role: "member", active, ownPlan: await hasOwnPlan(admin, userId) };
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

type Listed<T> = { data: T[] | null; error: { code?: string } | null; count: number | null };
/** Zero rows are believed only with the database's own count, because the client reports an empty 404 the same way. */
function listed<T>({ data, error, count }: Listed<T>, step: string): T[] {
  if (error || !Array.isArray(data) || count !== data.length) throw householdFailed(step, error);
  return data;
}
const COUNTED = { count: "exact" } as const;

/** Somebody with a seat in another household cannot start one, so the plan would be paid for nothing. */
async function assertMayBuy(admin: SupabaseClient, userId: string): Promise<void> {
  const [seat] = listed(await admin.from("household_members").select("household_id", COUNTED).eq("user_id", userId), "seat read");
  if (!seat) return;
  const [household] = listed(await admin.from("households").select("organizer_id", COUNTED).eq("id", seat.household_id), "payer read");
  if (household && household.organizer_id !== userId) {
    throw new HttpError(409, "already_in_household", "You have a seat in a household. Leave it before you buy your own plan.");
  }
}

/**
 * Whether the account has a household plan that has not ended. Asks the subscriptions themselves: `readMembership`
 * names only one of several, and calls a plan expired once its access ran out, though it may still be charged.
 */
async function hasOwnPlan(admin: SupabaseClient, userId: string, env: BillingEnv = process.env): Promise<boolean> {
  const [customer] = listed(await admin.from("billing_customers").select("id", COUNTED).eq("account_id", userId), "customer read");
  if (!customer) return false;
  const plans = listed(await admin.from("billing_subscriptions").select("mode", COUNTED)
    .eq("customer_id", customer.id).eq("tier", "household").neq("state", "expired"), "subscription read");
  return plans.some((row) => acceptsProviderMode(row.mode === "live", env));
}

const ownPlan = (message: string) => new HttpError(409, "own_household_plan", message);

type OpenCheckout = { id: string; session_ref: string | null; created_at: string; expires_at: string };
async function openCheckout(admin: SupabaseClient, userId: string): Promise<OpenCheckout | undefined> {
  // The database allows one open checkout for each account.
  return listed<OpenCheckout>(await admin.from("billing_checkouts").select("id, session_ref, created_at, expires_at", COUNTED)
    .eq("user_id", userId).eq("tier", "household").eq("state", "open"), "checkout read")[0];
}

/** Makes sure nobody can still pay through a session, and keeps that answer. "completed": somebody already did. */
async function closeSession(admin: SupabaseClient, provider: CheckoutProvider, id: string, sessionRef: string): Promise<"expired" | "completed"> {
  const ended = await provider.closeCheckout(sessionRef);
  if (ended === "expired") {
    const { error } = await admin.from("billing_checkouts").update({ state: "expired" }).eq("id", id).eq("state", "open");
    // The page is closed either way. The next request asks again.
    if (error) console.warn("household: a closed checkout was not stored", { code: error.code });
  }
  return ended;
}

/**
 * Somebody who pays for a household plan, or is about to, cannot take a seat in another household: with a seat
 * elsewhere they could not give out their own. The checkout is read before the plan, because a payment stores the
 * plan first and closes the checkout second: the other way round, one that lands in between would be missed.
 */
export async function assertMayJoin(
  admin: SupabaseClient, userId: string, provider: () => CheckoutProvider, now: Date = new Date(),
): Promise<void> {
  const checkout = await openCheckout(admin, userId);
  if (checkout?.session_ref) {
    if (Date.parse(checkout.expires_at) > now.getTime()) {
      throw ownPlan("You started to buy a household plan. That payment page has to close first, at most a day after you opened it.");
    }
    // Past its end and still open here: the news of a payment can be late, so the provider says how it ended.
    let ended: "expired" | "completed";
    try {
      ended = await closeSession(admin, provider(), checkout.id, checkout.session_ref);
    } catch (cause) {
      throw new HttpError(502, "provider_unavailable", "Joining is not possible right now. Try again.", { cause });
    }
    if (ended === "completed") throw ownPlan("You paid for a household plan of your own. It will show here soon.");
  } else if (checkout && now.getTime() - Date.parse(checkout.created_at) <= RESUME_MS) {
    // Nobody has the address of this payment page yet, and after this time nobody gets it any more.
    throw ownPlan("You started to buy a household plan a moment ago. Try again in an hour.");
  }
  if (await hasOwnPlan(admin, userId)) {
    throw ownPlan("You have a household plan of your own. It has to end before you can join another household.");
  }
}

/**
 * Takes a seat. Buying and joining each write first and then look for the other, so of the two at the same moment
 * at least one is taken back. A check that fails takes the seat back too; the invitation is used up then.
 */
export async function joinHousehold(admin: SupabaseClient, userId: string, code: string, provider: () => CheckoutProvider): Promise<void> {
  await assertMayJoin(admin, userId, provider);
  await acceptInvitation(admin, userId, code);
  const joined = await householdIdOf(admin, userId);
  try {
    await assertMayJoin(admin, userId, provider);
  } catch (refused) {
    // Only this seat. The check can take seconds, and meanwhile the account can have left and started its own household.
    const { error } = joined === null ? { error: null } : await admin.from("household_members").delete().eq("user_id", userId).eq("household_id", joined);
    // The account page shows a seat beside an own plan, so the person can still leave.
    if (error) console.warn("household: a refused seat was not taken back", { code: error.code });
    throw refused;
  }
}

/** The address of the payment page for the plan. Nobody gets it who took a seat elsewhere in the meantime. */
export async function buyPlan(admin: SupabaseClient, userId: string, requestKey: string, provider: () => CheckoutProvider): Promise<{ url: string }> {
  const priceRef = householdPrice();
  if (priceRef === null) throw new HttpError(404, "not_available", "The household plan is not available.");
  await assertMayBuy(admin, userId);
  const shop = provider();
  const { url } = await startCheckout({ admin, provider: shop, now: () => new Date() }, { userId, tier: "household", priceRef, requestKey });
  try {
    await assertMayBuy(admin, userId);
  } catch (refused) {
    // After a failed read the page stays open: another tab of the same person may be paying on it, and a repeat gives it again.
    if (!(refused instanceof HttpError && refused.code === "already_in_household")) throw refused;
    // With a seat elsewhere nobody should pay. A page that stays open only holds back joining until it ends.
    await openCheckout(admin, userId).then((row) => row?.session_ref ? closeSession(admin, shop, row.id, row.session_ref) : null)
      .catch(() => console.warn("household: the payment page of a refused purchase was not closed"));
    throw refused;
  }
  return { url };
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
