"use client";
import { jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
export const ACCOUNT_DELETE_PATH = "/api/account/delete";
export const ACCOUNT_DELETE_ENABLED_PATH = "/api/account/delete/enabled";
export async function readAccountDeletionEnabled(
  h: AccountHandle, opts: { fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  try {
    const res = await accountFetch(h, ACCOUNT_DELETE_ENABLED_PATH,
      { cache: "no-store", credentials: "same-origin" }, { budget: "prefs", fetchImpl: opts.fetchImpl });
    if (res.status !== 200) return false;
    const body = await accountJson<unknown>(h, res);
    return typeof body === "object" && body !== null && (body as { enabled?: unknown }).enabled === true;
  } catch (e) {
    rethrowAccountChanged(e);
    return false;
  }
}
export type AccountDeleteOutcome =
  | "deleted"
  | "reauth_required"
  | "signed_out"
  | "not_enabled"
  | "rate_limited"
  | "failed";
export async function requestAccountDeletion(
  h: AccountHandle, opts: { fetchImpl?: typeof fetch } = {},
): Promise<AccountDeleteOutcome> {
  try {
    const res = await accountFetch(h, ACCOUNT_DELETE_PATH,
      jsonInit("POST", { confirm: "DELETE" }, { cache: "no-store", credentials: "same-origin" }),
      { budget: "accountDelete", fetchImpl: opts.fetchImpl });
    const body = await readBodyOrEmpty<{ status?: unknown; error?: unknown }>(h, res);
    if (res.status === 200) {
      return body?.status === "deleted" || body?.status === "already_gone" ? "deleted" : "failed";
    }
    const code = body?.error;
    if (res.status === 401) return code === "reauth_required" ? "reauth_required" : "signed_out";
    if (res.status === 404 && code === "not_enabled") return "not_enabled";
    if (res.status === 429) return "rate_limited";
    return "failed";
  } catch (e) {
    rethrowAccountChanged(e);
    return "failed";
  }
}
