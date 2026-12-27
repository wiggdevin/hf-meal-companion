import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { disconnectCalendar } from "@/lib/server/google-calendar";
import { MEDIA_BUCKET } from "@/lib/server/media";
import { isMissingFunction, isMissingSchemaOrTable } from "@/lib/server/query-helpers";
import { membershipEnabled } from "@/lib/billing/config";
import { hasBillingTables, withBillingClosed } from "@/lib/server/billing/closure";
import { stripeProvider } from "@/lib/server/billing/stripe";

export const RECENT_SIGN_IN_SECONDS = 10 * 60;
const SOCIAL_MEDIA_BUCKET = "social-media";
const COACH_NOTES_BUCKET = "coach-notes";
const FOLDER_SEGMENT = /^[0-9A-Za-z-]+$/;
export type AccountDeleteResult = { status: "deleted" | "already_gone" };
const storageErr = (msg: string, cause?: unknown) => new HttpError(503, "storage_unavailable", msg, cause ? { cause } : undefined);
export function lastSignInAt(claims: { amr?: unknown } | null | undefined): number | null {
  const times = (Array.isArray(claims?.amr) ? (claims.amr as { timestamp?: unknown }[]) : [])
    .map((e) => e?.timestamp).filter((t): t is number => typeof t === "number" && Number.isFinite(t));
  return times.length ? Math.max(...times) : null;
}
export async function requireRecentSignIn(client: SupabaseClient, now: number = Date.now()): Promise<void> {
  const { data, error } = await client.auth.getClaims();
  const at = error ? null : lastSignInAt(data?.claims as { amr?: unknown } | undefined);
  if (at === null || now / 1000 - at > RECENT_SIGN_IN_SECONDS || at - now / 1000 > 60) {
    throw new HttpError(401, "reauth_required", "Confirm it is you with a sign-in code first.");
  }
}
async function listObjects(admin: SupabaseClient, bucket: string, prefix: string, depth = 0): Promise<string[]> {
  const { data, error } = await admin.storage.from(bucket).list(prefix, { limit: 1000, offset: 0 });
  if (error && bucket !== MEDIA_BUCKET && /bucket not found/i.test(error.message)) return [];
  if (error) throw storageErr("Could not reach your files. Try again.", error);
  const paths: string[] = [];
  for (const entry of data ?? []) {
    const path = `${prefix}/${entry.name}`;
    if (entry.id == null) {
      if (depth >= 3) throw storageErr("Could not remove your files. Try again.");
      paths.push(...await listObjects(admin, bucket, path, depth + 1));
    } else paths.push(path);
  }
  return paths;
}
async function removeBucketPrefix(admin: SupabaseClient, bucket: string, prefix: string): Promise<number> {
  let removed = 0;
  for (let pass = 0; pass < 50; pass += 1) {
    const paths = await listObjects(admin, bucket, prefix);
    if (paths.length === 0) return removed;
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await admin.storage.from(bucket).remove(paths.slice(i, i + 100));
      if (error) throw storageErr("Could not remove your files. Try again.", error);
    }
    removed += paths.length;
  }
  throw storageErr("Too many files to remove at once. Try again.");
}
async function querySocialId(query: () => PromiseLike<{ data: unknown; error: { code?: string } | null }>, field: string) {
  const { data, error } = await query();
  if (error && !isMissingSchemaOrTable(error)) throw storageErr("Could not reach your files. Try again.", error);
  const val = (data as Record<string, unknown> | null)?.[field];
  return typeof val === "string" ? val : null;
}
/** Never delete another account's social-media folder even if client-written social_accounts names it. */
async function readAccountSocialProfileIds(admin: SupabaseClient, userId: string): Promise<string[]> {
  const ids = new Set<string>();
  const client = admin as Partial<Pick<SupabaseClient, "schema" | "from">>;
  if (typeof client.schema === "function") {
    const id = await querySocialId(() => client.schema!("social").from("profiles").select("public_profile_id").eq("user_id", userId).maybeSingle(), "public_profile_id");
    if (id && FOLDER_SEGMENT.test(id)) ids.add(id);
  }
  if (typeof client.from === "function") {
    const id = await querySocialId(() => client.from!("social_accounts").select("public_profile_id").eq("user_id", userId).maybeSingle(), "public_profile_id");
    if (id && FOLDER_SEGMENT.test(id) && !ids.has(id)) {
      const owner = typeof client.schema === "function"
        ? await querySocialId(() => client.schema!("social").from("profiles").select("user_id").eq("public_profile_id", id).maybeSingle(), "user_id") : null;
      if (!owner || owner === userId) ids.add(id);
    }
  }
  return [...ids];
}
export async function removeAccountMedia(admin: SupabaseClient, userId: string): Promise<number> {
  let removed = await removeBucketPrefix(admin, MEDIA_BUCKET, userId);
  removed += await removeBucketPrefix(admin, COACH_NOTES_BUCKET, userId);
  for (const profileId of await readAccountSocialProfileIds(admin, userId)) removed += await removeBucketPrefix(admin, SOCIAL_MEDIA_BUCKET, profileId);
  return removed;
}
async function removeAccount(admin: SupabaseClient, userId: string): Promise<AccountDeleteResult> {
  await removeAccountMedia(admin, userId);
  // The row goes with the account in any case; this also takes back the permission at Google.
  await disconnectCalendar(admin, userId).catch(() => undefined);
  const { data, error } = await admin.rpc("delete_account", { p_user_id: userId });
  if (isMissingFunction(error)) throw new HttpError(503, "account_deletion_unavailable", "Account deletion is not available yet.", { cause: error });
  if (error) throw new HttpError(502, "account_delete_failed", "Could not delete your account. Try again.", { cause: error });
  const status = (data as { status?: unknown } | null)?.status;
  if (status !== "deleted" && status !== "already_gone") throw new HttpError(502, "account_delete_failed", "Could not delete your account. Try again.");
  // `delete_account` has removed the sign-in with everything else. This call only makes sure of it, so its failure must
  // not tell somebody whose account is gone that it is still there. Only codes are logged: a message can hold the id.
  const auth = await admin.auth.admin.deleteUser(userId).catch((error: unknown) => ({ error }));
  const authErr = auth.error as { status?: number; code?: string } | null;
  if (authErr && authErr.status !== 404 && authErr.code !== "user_not_found") {
    console.error("account delete: the sign-in could not be checked after the removal", { status: authErr.status, code: authErr.code });
  }
  return { status };
}
/** Nothing is removed until billing has ended, also with membership off: an account can have bought before that. */
export async function deleteAccount(admin: SupabaseClient, userId: string): Promise<AccountDeleteResult> {
  if (!membershipEnabled() && !await hasBillingTables(admin)) return removeAccount(admin, userId);
  return withBillingClosed({ admin, provider: stripeProvider }, userId, () => removeAccount(admin, userId));
}
