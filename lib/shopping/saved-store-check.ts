import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";

export const unknownStore = (): never => {
  throw new HttpError(422, "unknown_store", "That store is not one of your saved stores.");
};
export async function requireSavedStore(client: SupabaseClient, userId: string, placeId: string): Promise<void> {
  const res = await client.from("user_stores").select("place_id").eq("user_id", userId).eq("place_id", placeId).maybeSingle();
  if (res.error) throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", { cause: res.error });
  if (!res.data) unknownStore();
}
