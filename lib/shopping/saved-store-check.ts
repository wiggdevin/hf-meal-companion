import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";

/** 422: the store a line was pointed at is not one of the caller's saved stores (2a S8). */
export function unknownStore(): never {
  throw new HttpError(422, "unknown_store", "That store is not one of your saved stores.");
}

/**
 * Throws 422 unless `placeId` is one of this account's saved stores. A read under the caller's own
 * session (owner-read RLS), never the admin client; the composite key on `shopping_lines` is the
 * backstop for a store removed between this read and the write.
 */
export async function requireSavedStore(client: SupabaseClient, userId: string, placeId: string): Promise<void> {
  const result = await client.from("user_stores").select("place_id")
    .eq("user_id", userId).eq("place_id", placeId).maybeSingle();
  if (result.error) {
    throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.",
      { cause: result.error });
  }
  if (!result.data) unknownStore();
}
