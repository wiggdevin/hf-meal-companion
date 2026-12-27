import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { assertMembershipOn } from "@/lib/server/billing/access";
import type { HouseholdResource } from "@/lib/server/household/grants";
import { householdFailed, householdIdOf, notMember, notOrganizer } from "@/lib/server/household/members";

/**
 * Everything that ends access. Each one counts from the next read, because access is never cached. Ending a
 * membership ends every grant to and from that member in the same transaction. Account deletion does the same
 * in the database and needs no call here.
 */

/** The owner takes back one thing, or everything they share with this person. Fine to repeat. */
export async function revokeAccess(
  admin: SupabaseClient, ownerId: string, viewerId: string, resource?: HouseholdResource,
): Promise<void> {
  assertMembershipOn();
  const query = admin.from("household_grants").delete().eq("owner_id", ownerId).eq("viewer_id", viewerId);
  const { error } = await (resource === undefined ? query : query.eq("resource", resource));
  if (error) throw householdFailed("revoke", error);
}

/** "closed": the organizer left, so the household ended for everybody. */
export async function leaveHousehold(admin: SupabaseClient, userId: string): Promise<"left" | "closed"> {
  assertMembershipOn();
  const { data, error } = await admin.rpc("household_leave", { p_user_id: userId });
  if (error) throw householdFailed("leave", error);
  if (data !== "left" && data !== "closed") throw notMember();
  return data;
}

/** The organizer removes another member. Every open invitation is withdrawn with it. */
export async function removeMember(admin: SupabaseClient, organizerId: string, memberId: string): Promise<void> {
  assertMembershipOn();
  const { data, error } = await admin.rpc("household_remove", { p_organizer_id: organizerId, p_member_id: memberId });
  if (error) throw householdFailed("remove", error);
  if (data !== true) throw new HttpError(404, "not_member", "That person is not in a household you started.");
}

/** Fine to repeat: an invitation that is gone cannot be used either way. */
export async function withdrawInvitation(admin: SupabaseClient, organizerId: string, invitationId: string): Promise<void> {
  assertMembershipOn();
  const id = await householdIdOf(admin, organizerId);
  if (!id) throw notMember();
  const { data, error } = await admin.from("households").select("id").eq("id", id).eq("organizer_id", organizerId).maybeSingle();
  if (error) throw householdFailed("read", error);
  if (!data) throw notOrganizer();
  const gone = await admin.from("household_invitations").delete().eq("id", invitationId).eq("household_id", id);
  if (gone.error) throw householdFailed("withdraw", gone.error);
}
