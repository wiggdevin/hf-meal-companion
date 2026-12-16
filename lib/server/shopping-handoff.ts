import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import type { HandoffChannel, HandoffSessionRecord } from "@/lib/shopping/retailer-handoff";

type DbRow = Record<string, unknown>;

function toSession(row: DbRow): HandoffSessionRecord {
  const rawChannel = String(row.channel);
  const channel: HandoffChannel =
    rawChannel === "delivery" || rawChannel === "in_store" ? rawChannel : "pickup";
  return {
    id: String(row.id),
    userId: String(row.user_id),
    periodId: String(row.period_id),
    retailerKey: String(row.retailer_key),
    storePlaceId: typeof row.store_place_id === "string" ? row.store_place_id : null,
    channel,
    matchedCount: Number(row.matched_count),
    uncoveredCount: Number(row.uncovered_count),
    isOrderReceipt: false,
    createdAt: String(row.created_at),
  };
}

function handoffUnavailable(cause: unknown): never {
  throw new HttpError(
    503,
    "shopping_handoff_unavailable",
    "Retailer handoff is unavailable right now. Try again shortly.",
    { cause },
  );
}

export async function listHandoffSessions(
  client: SupabaseClient,
  userId: string,
  periodId?: string,
): Promise<HandoffSessionRecord[]> {
  let query = client
    .from("shopping_handoff_sessions")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(20);
  if (periodId) query = query.eq("period_id", periodId);
  const { data, error } = await query;
  if (error) handoffUnavailable(error);
  return (data ?? []).map((row) => toSession(row as DbRow));
}

export async function recordHandoffSession(
  client: SupabaseClient,
  input: {
    userId: string;
    periodId: string;
    retailerKey: string;
    storePlaceId: string | null;
    channel: HandoffChannel;
    matchedCount: number;
    uncoveredCount: number;
  },
): Promise<HandoffSessionRecord> {
  const { data, error } = await client
    .from("shopping_handoff_sessions")
    .insert({
      user_id: input.userId,
      period_id: input.periodId,
      retailer_key: input.retailerKey,
      store_place_id: input.storePlaceId,
      channel: input.channel,
      matched_count: input.matchedCount,
      uncovered_count: input.uncoveredCount,
      is_order_receipt: false,
    })
    .select("*")
    .single();
  if (error) handoffUnavailable(error);
  return toSession(data as DbRow);
}
