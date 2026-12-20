import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbResult, unavailable } from "@/lib/server/plan-shopping-shared";
import type { HandoffChannel, HandoffSessionRecord } from "@/lib/shopping/retailer-handoff";

type DbRow = Record<string, unknown>;
const fail = (cause: unknown): never => unavailable("shopping_handoff_unavailable", "Retailer handoff is unavailable right now. Try again shortly.", cause);
const toSession = (row: DbRow): HandoffSessionRecord => {
  const raw = String(row.channel);
  return {
    id: String(row.id), userId: String(row.user_id), periodId: String(row.period_id),
    retailerKey: String(row.retailer_key), storePlaceId: typeof row.store_place_id === "string" ? row.store_place_id : null,
    channel: raw === "delivery" || raw === "in_store" ? raw : "pickup",
    matchedCount: Number(row.matched_count), uncoveredCount: Number(row.uncovered_count),
    isOrderReceipt: false, createdAt: String(row.created_at),
  };
};
export async function listHandoffSessions(client: SupabaseClient, userId: string, periodId?: string): Promise<HandoffSessionRecord[]> {
  let query = client.from("shopping_handoff_sessions").select("*").eq("user_id", userId)
    .order("created_at", { ascending: false }).order("id", { ascending: true }).limit(20);
  if (periodId) query = query.eq("period_id", periodId);
  return ((await dbResult(query, fail)) ?? []).map((row) => toSession(row as DbRow));
}
export async function recordHandoffSession(client: SupabaseClient, input: {
  userId: string; periodId: string; retailerKey: string; storePlaceId: string | null;
  channel: HandoffChannel; matchedCount: number; uncoveredCount: number;
}): Promise<HandoffSessionRecord> {
  const data = await dbResult(client.from("shopping_handoff_sessions").insert({
    user_id: input.userId, period_id: input.periodId, retailer_key: input.retailerKey, store_place_id: input.storePlaceId,
    channel: input.channel, matched_count: input.matchedCount, uncovered_count: input.uncoveredCount, is_order_receipt: false,
  }).select("*").single(), fail);
  return toSession(data as DbRow);
}
