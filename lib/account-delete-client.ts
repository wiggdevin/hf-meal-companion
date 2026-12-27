"use client";
import { jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import type { Membership } from "@/lib/billing/contracts";
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
export const ACCOUNT_DELETE_PATH = "/api/account/delete";
export const ACCOUNT_DELETE_ENABLED_PATH = "/api/account/delete/enabled";
export async function readAccountDeletionEnabled(
  h: AccountHandle, opts: { fetchImpl?: typeof fetch } = {},
): Promise<{ enabled: boolean; membership: boolean }> {
  const off = { enabled: false, membership: false };
  try {
    const res = await accountFetch(h, ACCOUNT_DELETE_ENABLED_PATH,
      { cache: "no-store", credentials: "same-origin" }, { budget: "prefs", fetchImpl: opts.fetchImpl });
    if (res.status !== 200) return off;
    const body = await accountJson<{ enabled?: unknown; membership?: unknown } | null>(h, res);
    return body?.enabled === true ? { enabled: true, membership: body.membership === true } : off;
  } catch (e) {
    rethrowAccountChanged(e);
    return off;
  }
}
/**
 * Whether the account has a membership of its own that a deletion would end. "unknown": the state could not be read, or
 * a checkout is open and may have been paid. A seat that somebody else pays for is not a membership of its own.
 */
export async function readRunningMembership(
  h: AccountHandle, opts: { fetchImpl?: typeof fetch } = {},
): Promise<boolean | "unknown"> {
  try {
    const res = await accountFetch(h, "/api/billing/membership", { cache: "no-store" }, { budget: "prefs", fetchImpl: opts.fetchImpl });
    if (res.status === 404) return false;
    if (!res.ok) return "unknown";
    const { status, tier } = await accountJson<Membership>(h, res);
    switch (status) {
      case "free": case "expired": return false;
      case "active": case "grace": case "suspended": return true;
      case "pending": return tier === "free" ? "unknown" : true;
      default: return "unknown";
    }
  } catch (e) {
    rethrowAccountChanged(e);
    return "unknown";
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
