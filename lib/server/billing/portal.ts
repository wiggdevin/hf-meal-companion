import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acceptsProviderMode, type BillingEnv } from "@/lib/billing/config";
import type { BillingProvider } from "@/lib/billing/contracts";
import { HttpError } from "@/lib/server/auth";

export type PortalDeps = { admin: SupabaseClient; provider: Pick<BillingProvider, "portal">; env?: BillingEnv };

const unavailable = (cause: unknown) =>
  new HttpError(502, "provider_unavailable", "Billing is not available right now. Try again.", { cause });

/**
 * Opens the provider's page where an account changes its card, gets its receipts or cancels.
 *
 * `userId` is the signed-in account. The customer is the one stored for it, so nobody can name another one.
 * The address is for that customer only and works for a short time: it is never stored or logged.
 */
export async function openPortal({ admin, provider, env }: PortalDeps, userId: string): Promise<{ url: string }> {
  const { data, error } = await admin.from("billing_customers").select("customer_ref, mode").eq("account_id", userId).maybeSingle();
  if (error) throw new HttpError(500, "internal", "portal customer read failed", { cause: { code: error.code ?? "unknown" } });
  if (!data) throw new HttpError(409, "no_membership", "This account has no membership to manage.");
  if (!acceptsProviderMode(data.mode === "live", env)) throw unavailable({ code: "customer_mode" });
  try {
    const { url } = await provider.portal(data.customer_ref as string);
    return { url };
  } catch (e) {
    throw unavailable(e);
  }
}
