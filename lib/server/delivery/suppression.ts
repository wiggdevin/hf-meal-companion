import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";

/** The addresses that get no more email. Only a hash is stored, and no address is ever logged. */

export type SuppressionReason = "bounce" | "complaint";

const failed = (step: string, code = "unknown") => new HttpError(500, "internal", `email suppression ${step} failed`, { cause: { code } });

/** One plain address and nothing else: no display name, list or line break. */
export const isPlainAddress = (value: string): boolean => value.length <= 320 && /^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(value);

export const addressHash = (address: string): string =>
  createHash("sha256").update(address.trim().toLowerCase()).digest("hex");

/** Whether nothing may be sent to this address. Throws when it cannot tell, so that nothing is sent then either. */
export async function isSuppressed(admin: SupabaseClient, address: string): Promise<boolean> {
  const { data, error, count } = await admin.from("email_suppressions").select("address_hash", { count: "exact" })
    .eq("address_hash", addressHash(address));
  if (error) throw failed("read", error.code);
  // Zero rows are believed only with the database's own count, because the client reports an empty 404 the same way.
  if (!Array.isArray(data) || count !== data.length) throw failed("read", "no_count");
  return data.length > 0;
}

/** Stops all email to an address. Safe to repeat. A complaint replaces a bounce, never the other way round. */
export async function suppress(admin: SupabaseClient, address: string, reason: SuppressionReason): Promise<void> {
  const { error, status } = await admin.from("email_suppressions").upsert(
    { address_hash: addressHash(address), reason }, { onConflict: "address_hash", ignoreDuplicates: reason === "bounce" });
  if (error || (status !== 200 && status !== 201)) throw failed("write", error?.code ?? "not_written");
}
