import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { assertMembershipOn } from "@/lib/server/billing/access";

/**
 * Who belongs to a household. Belonging gives no access to anything of another member: that needs a grant
 * (`grants.ts`). Every function answers 404 before any query while membership is off, and reads the stored
 * membership again on every call, so a session from before a removal is worth nothing afterwards.
 *
 * `admin` is the service-role client. `userId` must come from the session, never from the request.
 */

export type Household = {
  id: string; isOrganizer: boolean;
  members: { userId: string; isOrganizer: boolean; joinedAt: string }[];
  /** Open invitations, for the organizer only. Whom they are for is not stored. */
  invitations: { id: string; expiresAt: string }[];
};
/** The secret is given out this once. Only the recipient named here can use it. */
export type Invitation = { id: string; secret: string; expiresAt: string };

/** The most people in one household, open invitations included. A caller may pass fewer seats, never more. */
export const HOUSEHOLD_SEATS = 6;
const seatsOf = (seats: number) => (Number.isInteger(seats) ? Math.max(0, Math.min(seats, HOUSEHOLD_SEATS)) : 0);

/** Keeps the database's code and drops its message, which can quote a row. */
export function householdFailed(step: string, error: { code?: string } | null): HttpError {
  if (error?.code === "22P02") return new HttpError(400, "invalid_request", "That does not match the expected shape.");
  return new HttpError(500, "internal", `household ${step} failed`, { cause: { code: error?.code ?? "unknown" } });
}
export const notMember = () => new HttpError(404, "not_member", "You are not in a household.");
export const notOrganizer = () => new HttpError(403, "not_organizer", "Only the person who started the household can do this.");
const alreadyMember = () => new HttpError(409, "already_in_household", "This account is in a household already.");
const full = () => new HttpError(409, "household_full", "This household has no free place.");
/** One answer for unknown, used, withdrawn, expired and somebody else's, so that nobody can find out which. */
const unusable = () => new HttpError(404, "invite_unusable", "This invitation cannot be used with this account.");

const normalized = (email: string) => email.trim().toLowerCase();
const hashOf = (secret: string, email: string) => createHash("sha256").update(`${secret}\n${normalized(email)}`).digest("hex");

/** The household the account is in now, or null. */
export async function householdIdOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  assertMembershipOn();
  const { data, error } = await admin.from("household_members").select("household_id").eq("user_id", userId).maybeSingle();
  if (error) throw householdFailed("read", error);
  return data?.household_id ?? null;
}

export async function startHousehold(admin: SupabaseClient, userId: string): Promise<{ id: string }> {
  assertMembershipOn();
  const { data, error } = await admin.rpc("household_create", { p_user_id: userId });
  if (error && error.code !== "23505") throw householdFailed("start", error);
  if (error || !data) throw alreadyMember();
  return { id: data as string };
}

/** The account's own household, or null. It names members by account id and shows nothing else about them. */
export async function readHousehold(admin: SupabaseClient, userId: string, now: Date = new Date()): Promise<Household | null> {
  assertMembershipOn();
  const id = await householdIdOf(admin, userId);
  if (!id) return null;
  const [household, members] = await Promise.all([
    admin.from("households").select("organizer_id").eq("id", id).maybeSingle(),
    admin.from("household_members").select("user_id, joined_at").eq("household_id", id).order("joined_at")]);
  if (household.error || members.error) throw householdFailed("read", household.error ?? members.error);
  // It ended, or the account left, between the reads.
  if (!household.data || !members.data.some((m) => m.user_id === userId)) return null;
  const organizer = household.data.organizer_id as string;
  const open = organizer !== userId ? { data: [], error: null } : await admin.from("household_invitations")
    .select("id, expires_at").eq("household_id", id).gt("expires_at", now.toISOString()).order("created_at");
  if (open.error) throw householdFailed("read", open.error);
  return {
    id, isOrganizer: organizer === userId,
    members: members.data.map((m) => ({
      userId: m.user_id, isOrganizer: m.user_id === organizer, joinedAt: new Date(m.joined_at).toISOString() })),
    invitations: open.data.map((i) => ({ id: i.id, expiresAt: new Date(i.expires_at).toISOString() })),
  };
}

/** Makes an invitation for one address. Nothing is sent, and the address is not stored. */
export async function inviteMember(
  admin: SupabaseClient, organizerId: string, recipientEmail: string, seats: number = HOUSEHOLD_SEATS,
): Promise<Invitation> {
  assertMembershipOn();
  if (!/^[^\s@]+@[^\s@]+$/.test(normalized(recipientEmail))) {
    throw new HttpError(400, "invalid_request", "Enter an email address.");
  }
  const secret = randomBytes(32).toString("base64url");
  const { data, error } = await admin.rpc("household_invite", {
    p_organizer_id: organizerId, p_secret_hash: hashOf(secret, recipientEmail), p_seats: seatsOf(seats) }).single();
  if (error) throw householdFailed("invite", error);
  const made = data as { status: string; invitation_id: string; expires_at: string };
  if (made.status === "not_organizer") throw notOrganizer();
  if (made.status === "full") throw full();
  if (made.status !== "invited") throw householdFailed("invite", null);
  return { id: made.invitation_id, secret, expiresAt: new Date(made.expires_at).toISOString() };
}

/** Joins with an invitation. The account's own confirmed address decides, never one the caller names. */
export async function acceptInvitation(
  admin: SupabaseClient, userId: string, secret: string, seats: number = HOUSEHOLD_SEATS,
): Promise<void> {
  assertMembershipOn();
  if (!secret) throw unusable();
  const account = await admin.auth.admin.getUserById(userId);
  // Deleted a moment ago, while its session still counts.
  if (account.error?.code === "user_not_found" || account.error?.status === 404) throw unusable();
  if (account.error) throw householdFailed("account read", account.error);
  const { email, email_confirmed_at: confirmed } = account.data.user;
  if (!email || !confirmed) throw unusable();
  const { data, error } = await admin.rpc("household_accept", {
    p_user_id: userId, p_secret_hash: hashOf(secret, email), p_seats: seatsOf(seats) });
  // 23505: joined another household at the same moment. 23503: the household or the account is being closed.
  if (error?.code === "23505") throw alreadyMember();
  if (error?.code === "23503") throw unusable();
  if (error) throw householdFailed("accept", error);
  if (data === "joined") return;
  if (data === "already_member") throw alreadyMember();
  if (data === "full") throw full();
  throw unusable();
}
