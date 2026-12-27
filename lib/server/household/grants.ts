import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { membershipEnabled } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { assertMembershipOn } from "@/lib/server/billing/access";
import { householdFailed, householdIdOf, notMember } from "@/lib/server/household/members";

/**
 * What one member lets another see. Each grant is one owner, one viewer and one kind of thing, given by the
 * owner alone and for reading only. Health data, messages and spending are not kinds: the database refuses them.
 * A grant exists only while both are members, so nothing here has to check that a second time.
 */

export const HOUSEHOLD_RESOURCES = ["meal_plan", "shopping_list"] as const;
export type HouseholdResource = (typeof HOUSEHOLD_RESOURCES)[number];
export type GrantList = {
  given: { viewerId: string; resource: HouseholdResource }[];
  received: { ownerId: string; resource: HouseholdResource }[];
};

export const isHouseholdResource = (value: unknown): value is HouseholdResource =>
  HOUSEHOLD_RESOURCES.some((resource) => resource === value);

/** `ownerId` is the signed-in account: nobody else, the organizer included, can share something of theirs. */
export async function grantAccess(
  admin: SupabaseClient, ownerId: string, viewerId: string, resource: HouseholdResource,
): Promise<void> {
  assertMembershipOn();
  if (!isHouseholdResource(resource) || ownerId === viewerId) {
    throw new HttpError(400, "invalid_request", "That cannot be shared.");
  }
  const household = await householdIdOf(admin, ownerId);
  if (!household) throw notMember();
  const { error } = await admin.from("household_grants").upsert(
    { household_id: household, owner_id: ownerId, viewer_id: viewerId, resource },
    { onConflict: "owner_id,viewer_id,resource", ignoreDuplicates: true });
  if (error?.code === "23503") throw new HttpError(404, "not_member", "That person is not in your household.");
  if (error) throw householdFailed("grant", error);
}

/**
 * Whether `viewerId` may read this of `ownerId` now. Ask on every request and keep no answer. False while
 * membership is off, without a query. A failed read throws; it never means "allowed". It says nothing about
 * an account's own things.
 */
export async function mayView(
  admin: SupabaseClient, viewerId: string, ownerId: string, resource: HouseholdResource,
): Promise<boolean> {
  if (!membershipEnabled() || !isHouseholdResource(resource)) return false;
  const { data, error } = await admin.from("household_grants").select("resource")
    .eq("viewer_id", viewerId).eq("owner_id", ownerId).eq("resource", resource).maybeSingle();
  if (error) throw householdFailed("access read", error);
  return data !== null;
}

/** What the account shares and what is shared with it. Nobody sees a grant between two others. */
export async function listGrants(admin: SupabaseClient, userId: string): Promise<GrantList> {
  assertMembershipOn();
  const rows = (side: "owner_id" | "viewer_id") => admin.from("household_grants")
    .select("owner_id, viewer_id, resource").eq(side, userId).order("granted_at");
  const [given, received] = await Promise.all([rows("owner_id"), rows("viewer_id")]);
  if (given.error || received.error) throw householdFailed("grant list", given.error ?? received.error);
  return {
    given: given.data.map((g) => ({ viewerId: g.viewer_id, resource: g.resource })),
    received: received.data.map((g) => ({ ownerId: g.owner_id, resource: g.resource })),
  };
}
