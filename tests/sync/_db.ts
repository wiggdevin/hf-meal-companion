// Helpers for Supabase-backed DB integration tests in tests/sync/ ONLY (never imported by unit tests).
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import type { ChangeRow, OpResult, SyncOp } from "@/lib/sync/types";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { postJson, type OwnedOp } from "./_fixtures";
import "../helpers/supabase";

export type OpKind = "create" | "update" | "delete" | "restore";
export type RpcResult = Record<string, unknown> & { status: string };

export function enableTestSupabaseEnv(): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_TEST_URL;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_TEST_ANON_KEY;
}
/** requireUser reads sessions from Cookie headers only (Bearer tokens are ignored). */
export async function cookieHeaderFor(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getSession();
  const seed = new Request("https://app.test/seed");
  await createRequestClient(seed).auth.setSession({
    access_token: data.session!.access_token, refresh_token: data.session!.refresh_token,
  });
  return cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}
export async function applySyncOp(client: SupabaseClient, userId: string, op: SyncOp) {
  const { data, error } = await client.rpc("apply_sync_op", { p_user_id: userId, p_op: op });
  return { data: data as RpcResult | null, error };
}
export async function mustApplyOp(client: SupabaseClient, userId: string, op: SyncOp): Promise<OpResult> {
  const { data, error } = await applySyncOp(client, userId, op);
  if (error) throw new Error(error.message);
  return data as unknown as OpResult;
}
export async function rpcOp(
  client: SupabaseClient, userId: string, entity: string, entityId: string,
  kind: OpKind, baseRev: number | null, payload: Record<string, unknown> = {},
): Promise<RpcResult> {
  const { data, error } = await applySyncOp(client, userId, {
    op_id: crypto.randomUUID(), entity: entity as SyncOp["entity"], entity_id: entityId,
    kind, base_rev: baseRev, payload, client_ts: new Date().toISOString(),
  });
  if (error) throw error;
  return data!;
}
export async function syncChanges(client: SupabaseClient, userId: string, since: number, limit = 500): Promise<ChangeRow[]> {
  const { data, error } = await client.rpc("sync_changes", { p_user_id: userId, p_since: since, p_limit: limit });
  if (error) throw new Error(error.message);
  return (data ?? []) as ChangeRow[];
}
export const authHeaders = (cookie?: string): Record<string, string> =>
  cookie ? { cookie, ...accountHeaderFromCookie(cookie) } : {};
export const opsRequest = (ops: OwnedOp[], cookie?: string) =>
  postJson("https://app.test/api/sync/ops", { ops }, authHeaders(cookie));
export const changesRequest = (cookie?: string, since = 0) =>
  new Request(`https://app.test/api/sync/changes?since=${since}`, { headers: authHeaders(cookie) });
