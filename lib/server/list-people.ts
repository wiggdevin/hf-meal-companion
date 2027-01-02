import "server-only";
/** Who shops from the lists of whom (`shopping_list_people`). One account owns the lists, the others are its guests.
 * It is read again on every request and never kept: somebody who was taken off sees nothing from the next read on.
 * `admin` is the service-role client. `userId` must come from the session, never from the request. */
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { maskedAddress } from "@/lib/server/household/entitlements";
import { isMissingFunction, isMissingTable } from "@/lib/server/query-helpers";
import { GUESTS_MAX, LIST_CODE, type ListPeople } from "@/lib/shopping/list-people";

type DbError = { code?: string } | null;
/** Keeps the database's code and drops its message, which can quote a row. */
const failed = (error: DbError) => new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", { cause: { code: error?.code ?? "unknown" } });
const said = (status: number, code: string, message: string) => new HttpError(status, code, message);
const hashOf = (code: string) => createHash("sha256").update(code).digest("hex");
/** One answer for unknown, used, ended and too old, so that nobody can find out which. */
const unusable = () => said(404, "link_unusable", "This link does not work any more. Ask for a new one.");

type Row = { user_id: string; owner_id: string; joined_at: string };
/** Before the migration is there, nobody shares a list. */
async function rowsOf(admin: SupabaseClient, userId: string): Promise<Row[]> {
  const { data, error } = await admin.from("shopping_list_people").select("user_id, owner_id, joined_at")
    .or(`user_id.eq.${userId},owner_id.eq.${userId}`).order("joined_at");
  if (isMissingTable(error)) return [];
  if (error) throw failed(error);
  return (data ?? []) as Row[];
}
/** Lists that ended before this day stay the owner's. One day earlier than the day in UTC: it can still be the day before where they are. */
const sinceOf = (row: Row) => new Date(Date.parse(row.joined_at) - 86_400_000).toISOString().slice(0, 10);
export type ListRole = {
  /** Set for a guest: whose lists they shop from, and from which day on. */ host: { ownerId: string; since: string } | null;
  /** Set for an owner with guests: from which day on the first of them sees the lists. */ sharedSince: string | null;
};
export async function listRole(userId: string): Promise<ListRole> {
  const rows = await rowsOf(adminClient(), userId), guest = rows.find((r) => r.user_id === userId), first = rows.find((r) => r.owner_id === userId);
  return { host: guest ? { ownerId: guest.owner_id, since: sinceOf(guest) } : null, sharedSince: first ? sinceOf(first) : null };
}

/** Enough of an address to know who it is. */
async function nameOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  return error || !data.user.email ? null : maskedAddress(data.user.email);
}
/** A guest sees whose list it is. Who else shops from it is not said. */
export async function readPeople(admin: SupabaseClient, userId: string): Promise<ListPeople> {
  const rows = await rowsOf(admin, userId), guest = rows.find((r) => r.user_id === userId);
  if (guest) return { role: "guest", host: await nameOf(admin, guest.owner_id) };
  const open = await admin.from("shopping_list_links").select("expires_at").eq("owner_id", userId).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (open.error && !isMissingTable(open.error)) throw failed(open.error);
  const link = open.data ? new Date(open.data.expires_at as string).toISOString() : null;
  if (!rows.length) return { role: "alone", link };
  return { role: "owner", link, people: await Promise.all(rows.map(async (r) => ({ id: r.user_id, name: await nameOf(admin, r.user_id), joinedAt: new Date(r.joined_at).toISOString() }))) };
}

/** The code is given out this once. */
export async function makeLink(admin: SupabaseClient, ownerId: string): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  const { data, error } = await admin.rpc("shopping_list_link", { p_owner_id: ownerId, p_secret_hash: hashOf(code), p_most: GUESTS_MAX });
  if (isMissingFunction(error)) throw said(409, "not_ready", "Sharing a list is not ready yet. Try again later.");
  if (error) throw failed(error);
  if (data === "guest") throw said(409, "is_guest", "You shop from somebody else’s list. Leave it first, then share your own.");
  if (data === "full") throw said(409, "list_full", `${GUESTS_MAX} people shop from your list already.`);
  if (data !== "made") throw failed(null);
  return code;
}
export async function endLink(admin: SupabaseClient, ownerId: string): Promise<void> {
  const { error } = await admin.from("shopping_list_links").delete().eq("owner_id", ownerId);
  if (error) throw failed(error);
}
export async function joinList(admin: SupabaseClient, userId: string, code: string): Promise<void> {
  if (!LIST_CODE.test(code)) throw unusable();
  const { data, error } = await admin.rpc("shopping_list_join", { p_user_id: userId, p_secret_hash: hashOf(code), p_most: GUESTS_MAX });
  // 23503: one of the two accounts is being deleted.
  if (isMissingFunction(error) || error?.code === "23503") throw unusable();
  if (error) throw failed(error);
  if (data === "own") throw said(409, "own_link", "This is your own link. Send it to the person you shop with.");
  if (data === "guest") throw said(409, "is_guest", "You shop from another list already. Leave it first, then open the link again.");
  if (data === "owner") throw said(409, "is_owner", "Others shop from your list. Take them off first, then open the link again.");
  if (data === "full") throw said(409, "list_full", "This list has no free place.");
  if (data !== "joined") throw unusable();
}
/** Fine to repeat. */
export async function leaveList(admin: SupabaseClient, userId: string): Promise<void> {
  const { error } = await admin.from("shopping_list_people").delete().eq("user_id", userId);
  if (error) throw failed(error);
}
/** The open link goes first: who has it is not known, and it must not bring anybody back. Fine to repeat. */
export async function takeOff(admin: SupabaseClient, ownerId: string, guestId: string): Promise<void> {
  await endLink(admin, ownerId);
  const { error } = await admin.from("shopping_list_people").delete().eq("owner_id", ownerId).eq("user_id", guestId);
  if (error) throw failed(error);
}
